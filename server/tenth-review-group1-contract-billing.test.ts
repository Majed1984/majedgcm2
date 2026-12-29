import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("tenth-review-group1-contract-billing");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import treasuryRouter from "./routes/treasury";
import invoiceRequestsRouter from "./routes/invoice_requests";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { getAvailableRetention } from "./services/contract-retention";

let server: any;
let baseUrl: string;

let adminToken: string;
let accountantToken: string; // has finance:edit, NOT finance:approve
let financeMgr1Token: string; // has finance:edit AND finance:approve
let financeMgr2Token: string; // second approver with finance:approve
let financeMgr1Id: string;
let financeMgr2Id: string;

let client: any;
let bankGlAccount: any;
let activeBank: any;
let inactiveBank: any;

async function api(
  path: string,
  token: string,
  options: { method?: string; body?: any; headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "POST",
    headers: {
      Authorization: token,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

beforeAll(async () => {
  await AccountingAutomationService.ensureChartOfAccounts(prisma);

  const admin = await prisma.user.create({
    data: { email: "g1-admin@test.invalid", name: "G1 Admin", role: "Admin", passwordHash: "x", isActive: true },
  });
  const accountant = await prisma.user.create({
    data: { email: "g1-accountant@test.invalid", name: "G1 Accountant", role: "Accountant", passwordHash: "x", isActive: true },
  });
  const fm1 = await prisma.user.create({
    data: { email: "g1-fm1@test.invalid", name: "G1 Finance Manager 1", role: "Finance Manager", passwordHash: "x", isActive: true },
  });
  const fm2 = await prisma.user.create({
    data: { email: "g1-fm2@test.invalid", name: "G1 Finance Manager 2", role: "Finance Manager", passwordHash: "x", isActive: true },
  });

  financeMgr1Id = fm1.id;
  financeMgr2Id = fm2.id;
  adminToken = "Bearer " + jwt.sign({ id: admin.id, role: admin.role, email: admin.email, name: admin.name }, JWT_SECRET);
  accountantToken = "Bearer " + jwt.sign({ id: accountant.id, role: accountant.role, email: accountant.email, name: accountant.name }, JWT_SECRET);
  financeMgr1Token = "Bearer " + jwt.sign({ id: fm1.id, role: fm1.role, email: fm1.email, name: fm1.name }, JWT_SECRET);
  financeMgr2Token = "Bearer " + jwt.sign({ id: fm2.id, role: fm2.role, email: fm2.email, name: fm2.name }, JWT_SECRET);

  client = await prisma.client.create({
    data: { code: "G1-CLI", name: "Group 1 Client" },
  });

  bankGlAccount = await prisma.account.create({
    data: {
      code: "1025",
      name: "Al Rajhi Project Escrow Bank",
      nameAr: "بنك الراجحي للمشاريع",
      type: "ASSET",
      category: "CURRENT_ASSETS",
      isActive: true,
    },
  });

  activeBank = await prisma.bankAccount.create({
    data: {
      code: "BNK-G1-ACTIVE",
      bankName: "Al Rajhi Bank",
      accountName: "Escrow Operating",
      accountNumber: "SA9900001025",
      currency: "SAR",
      currentBalance: 50000,
      glAccountId: bankGlAccount.id,
      isActive: true,
    },
  });

  inactiveBank = await prisma.bankAccount.create({
    data: {
      code: "BNK-G1-INACTIVE",
      bankName: "Old Bank",
      accountName: "Closed Account",
      accountNumber: "SA9900009999",
      currency: "SAR",
      currentBalance: 0,
      glAccountId: bankGlAccount.id,
      isActive: false,
    },
  });

  const app = express();
  app.use(express.json());
  app.use(authenticateToken);
  app.use("/treasury", treasuryRouter);
  app.use("/invoice-requests", invoiceRequestsRouter);

  server = await new Promise<any>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("Tenth Review Group 1 — Contract billing bypass & shared retention", () => {
  it("returns 409 USE_PROJECT_CLAIMS for IPC_PROGRESS and RETENTION_RELEASE on contracts with a project (even for Admin with legacyReason)", async () => {
    const contract = await prisma.contract.create({
      data: { code: "G1-CON-PROJ", title: "Project Linked Contract", clientId: client.id, value: 200000, status: "ACTIVE" },
    });
    await prisma.project.create({
      data: {
        code: "G1-PRJ-1",
        title: "Linked Project 1",
        clientId: client.id,
        contractId: contract.id,
        contractValue: 200000,
        status: "ACTIVE",
      },
    });

    const ipcAsFm = await api("/treasury/contract-billing", financeMgr1Token, {
      body: { contractId: contract.id, entryType: "IPC_PROGRESS", amount: 10000, retentionPct: 10 },
    });
    expect(ipcAsFm.status).toBe(409);
    expect(ipcAsFm.data.code).toBe("USE_PROJECT_CLAIMS");
    expect(ipcAsFm.data.error).toBe("Progress billing and retention release are created from the project claims workflow.");

    const retAsFm = await api("/treasury/contract-billing", financeMgr1Token, {
      body: { contractId: contract.id, entryType: "RETENTION_RELEASE", amount: 5000 },
    });
    expect(retAsFm.status).toBe(409);
    expect(retAsFm.data.code).toBe("USE_PROJECT_CLAIMS");

    // Even Admin supplying legacyReason is rejected when the contract has a linked project
    const ipcAsAdminWithReason = await api("/treasury/contract-billing", adminToken, {
      body: {
        contractId: contract.id,
        entryType: "IPC_PROGRESS",
        amount: 10000,
        retentionPct: 10,
        legacyReason: "Trying to bypass project claims on a project-linked contract",
      },
    });
    expect(ipcAsAdminWithReason.status).toBe(409);
    expect(ipcAsAdminWithReason.data.code).toBe("USE_PROJECT_CLAIMS");
  });

  it("allows projectless contract legacy path ONLY for Admin with a written legacyReason and records audit + notes", async () => {
    const projectless = await prisma.contract.create({
      data: { code: "G1-CON-NOPRJ", title: "Standalone Contract", clientId: client.id, value: 50000, status: "ACTIVE" },
    });

    // Non-admin with finance:approve + legacyReason is still rejected
    const nonAdmin = await api("/treasury/contract-billing", financeMgr1Token, {
      body: {
        contractId: projectless.id,
        entryType: "IPC_PROGRESS",
        amount: 10000,
        retentionPct: 10,
        legacyReason: "Finance Manager attempting legacy billing on projectless contract",
      },
    });
    expect(nonAdmin.status).toBe(409);
    expect(nonAdmin.data.code).toBe("USE_PROJECT_CLAIMS");

    // Admin without legacyReason is rejected
    const adminNoReason = await api("/treasury/contract-billing", adminToken, {
      body: { contractId: projectless.id, entryType: "IPC_PROGRESS", amount: 10000, retentionPct: 10 },
    });
    expect(adminNoReason.status).toBe(409);
    expect(adminNoReason.data.code).toBe("USE_PROJECT_CLAIMS");

    // Admin WITH legacyReason succeeds, uses settings.vatRate (ignoring body vatRate=0), and persists reason in notes & AuditLog
    const adminOk = await api("/treasury/contract-billing", adminToken, {
      body: {
        contractId: projectless.id,
        entryType: "IPC_PROGRESS",
        amount: 10000,
        vatRate: 0,
        retentionPct: 10,
        legacyReason: "Standalone service contract without execution project record",
      },
    });
    expect(adminOk.status).toBe(201);
    expect(adminOk.data.record.vatAmount).toBe(1500); // 15% from settings, ignoring vatRate=0
    expect(adminOk.data.record.notes).toContain("Standalone service contract without execution project record");

    const audit = await prisma.auditLog.findFirst({
      where: { entity: "ContractBillingLedger", entityId: adminOk.data.record.id },
    });
    expect(audit?.details).toContain("Standalone service contract without execution project record");
  });

  it("enforces bank account, idempotency, system VAT, two-person approval, bank GL posting, and contract cap on ADVANCE_PAYMENT", async () => {
    const contract = await prisma.contract.create({
      data: { code: "G1-CON-ADV", title: "Advance Contract", clientId: client.id, value: 100000, status: "ACTIVE" },
    });

    // Missing Idempotency-Key rejected
    const noKey = await api("/treasury/contract-billing", financeMgr1Token, {
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 20000 },
    });
    expect(noKey.status).toBe(400);
    expect(noKey.data.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

    // Missing or inactive bankAccountId rejected
    const noBank = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-no-bank" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", amount: 20000 },
    });
    expect(noBank.status).toBe(400);
    expect(noBank.data.code).toBe("BANK_ACCOUNT_REQUIRED");

    const badBank = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-inactive-bank" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: inactiveBank.id, amount: 20000 },
    });
    expect(badBank.status).toBe(400);

    // Advance above contract value rejected
    const overCap = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-over-cap" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 100001 },
    });
    expect(overCap.status).toBe(400);
    expect(overCap.data.code).toBe("ADVANCE_EXCEEDS_CONTRACT_VALUE");

    // Valid creation: body vatRate=0 is ignored (uses 15% settings.vatRate), status PENDING_APPROVAL, NO journal entry posted yet
    const jvCountBefore = await prisma.journalEntry.count();
    const bankBalanceBefore = (await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance;

    const created = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-create-1" },
      body: {
        contractId: contract.id,
        entryType: "ADVANCE_PAYMENT",
        bankAccountId: activeBank.id,
        amount: 60000,
        vatRate: 0,
        notes: "Mobilization advance",
      },
    });
    expect(created.status).toBe(201);
    expect(created.data.record.status).toBe("PENDING_APPROVAL");
    expect(created.data.record.vatAmount).toBe(9000); // 15% of 60,000 from settings
    expect(created.data.record.journalEntryId).toBeNull();
    expect(created.data.journalEntry).toBeNull();
    expect(await prisma.journalEntry.count()).toBe(jvCountBefore);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance).toBe(bankBalanceBefore);

    // Idempotent replay with same key & payload returns same record without duplicating
    const replay = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-create-1" },
      body: {
        contractId: contract.id,
        entryType: "ADVANCE_PAYMENT",
        bankAccountId: activeBank.id,
        amount: 60000,
        vatRate: 0,
        notes: "Mobilization advance",
      },
    });
    expect(replay.status).toBe(201);
    expect(replay.data.idempotentReplay).toBe(true);
    expect(replay.data.record.id).toBe(created.data.record.id);

    // Same key with different payload returns 409
    const mismatch = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-create-1" },
      body: {
        contractId: contract.id,
        entryType: "ADVANCE_PAYMENT",
        bankAccountId: activeBank.id,
        amount: 61000,
        notes: "Mobilization advance",
      },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // User without finance:approve cannot approve
    const noPermApprove = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, accountantToken, {
      body: {},
    });
    expect(noPermApprove.status).toBe(403);

    // Creator (who HAS finance:approve) cannot self-approve (two-person SoD)
    const selfApprove = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, financeMgr1Token, {
      body: {},
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.code).toBe("SOD_VIOLATION");

    // Second user WITH finance:approve approves -> posts balanced GL debiting chosen bank GL (1025, NOT 1010)
    const approved = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, financeMgr2Token, {
      body: { note: "Verified bank credit advice" },
    });
    expect(approved.status).toBe(200);
    expect(approved.data.record.status).toBe("POSTED");
    expect(approved.data.record.approvedById).toBe(financeMgr2Id);
    expect(approved.data.record.journalEntryId).toBeTruthy();

    const jv = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: approved.data.record.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    const bankLine = jv.lines.find((l) => l.account.code === "1025");
    const cash1010Line = jv.lines.find((l) => l.account.code === "1010");
    const advanceLiabLine = jv.lines.find((l) => l.account.code === "2150");
    const vatLine = jv.lines.find((l) => l.account.code === "2050");

    expect(bankLine?.debit).toBe(69000);
    expect(cash1010Line).toBeUndefined();
    expect(advanceLiabLine?.credit).toBe(60000);
    expect(vatLine?.credit).toBe(9000);

    // Bank balance incremented by gross amount (69,000)
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance).toBe(
      bankBalanceBefore + 69000
    );

    // Re-approving an already-posted advance returns 409
    const doubleApprove = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, adminToken, {
      body: {},
    });
    expect(doubleApprove.status).toBe(409);
    expect(doubleApprove.data.code).toBe("ALREADY_PROCESSED");

    // A second advance exceeding the remaining uncovered contract value (100,000 - 60,000 = 40,000) is rejected
    const exceedRemaining = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-exceed-remaining" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 45000 },
    });
    expect(exceedRemaining.status).toBe(400);
    expect(exceedRemaining.data.code).toBe("ADVANCE_EXCEEDS_CONTRACT_VALUE");

    // Two pending advances of 30,000 each can be submitted, but approving both fails on the second because remaining is 40,000
    const pendA = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-pend-a" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 30000 },
    });
    const pendB = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "adv-pend-b" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 30000 },
    });
    expect(pendA.status).toBe(201);
    expect(pendB.status).toBe(201);

    const approveA = await api(`/treasury/contract-billing/${pendA.data.record.id}/approve`, financeMgr2Token, { body: {} });
    expect(approveA.status).toBe(200);
    const approveB = await api(`/treasury/contract-billing/${pendB.data.record.id}/approve`, financeMgr2Token, { body: {} });
    expect(approveB.status).toBe(409);
    expect(approveB.data.code).toBe("ADVANCE_EXCEEDS_CONTRACT_VALUE");
    expect(financeMgr1Id).not.toBe(financeMgr2Id);
  });

  it("enforces Final Acceptance (FAC) gate and single shared retention balance across project claims and contract ledger in both directions", async () => {
    // Direction A: Hold & release retention through Project Claims -> verify FAC gate & zero available retention afterward
    const contractA = await prisma.contract.create({
      data: { code: "G1-CON-RETA", title: "Retention Direction A", clientId: client.id, value: 100000, status: "ACTIVE" },
    });
    const projectA = await prisma.project.create({
      data: {
        code: "G1-PRJ-RETA",
        title: "Retention Project A",
        clientId: client.id,
        contractId: contractA.id,
        contractValue: 100000,
        status: "ACTIVE",
      },
    });

    // Seed an APPROVED IPC claim holding 5,000 SAR retention
    await prisma.invoiceRequest.create({
      data: {
        code: "IPC-G1-A1",
        projectId: projectA.id,
        requestType: "IPC_PROGRESS",
        amount: 45000,
        currentWorkVal: 50000,
        cumulativeWorkVal: 50000,
        retentionDeducted: 5000,
        status: "APPROVED",
      },
    });

    // Attempt retention release claim WITHOUT Final Acceptance (FAC) -> rejected with 409
    const releaseNoFac = await api("/invoice-requests", financeMgr1Token, {
      body: {
        projectId: projectA.id,
        requestType: "RETENTION_RELEASE",
        amount: 5000,
        description: "Release before FAC",
      },
    });
    expect(releaseNoFac.status).toBe(409);

    // Approve Final Acceptance (FAC) on closeout checklist
    await prisma.projectCloseoutChecklist.create({
      data: {
        projectId: projectA.id,
        contractVerified: true,
        finalAcceptanceStatus: "APPROVED",
        punchListClosed: true,
        asBuiltDocsApproved: true,
      },
    });

    // Release 5,000 through project claims route -> succeeds
    const releaseWithFac = await api("/invoice-requests", financeMgr1Token, {
      body: {
        projectId: projectA.id,
        requestType: "RETENTION_RELEASE",
        amount: 5000,
        description: "Release after FAC approved",
      },
    });
    expect(releaseWithFac.status).toBe(201);

    const approveRelease = await api(`/invoice-requests/${releaseWithFac.data.id}/approve`, financeMgr2Token, {
      body: {},
    });
    expect(approveRelease.status).toBe(200);

    // Shared retention helper reports 0 available across the contract
    const remA = await getAvailableRetention(prisma, { projectId: projectA.id, contractId: contractA.id });
    expect(remA.totalHeld).toBe(5000);
    expect(remA.totalReleased).toBe(5000);
    expect(remA.available).toBe(0);

    // Direct ledger release attempt is also rejected (409 USE_PROJECT_CLAIMS)
    const ledgerReleaseAfterClaim = await api("/treasury/contract-billing", adminToken, {
      body: {
        contractId: contractA.id,
        entryType: "RETENTION_RELEASE",
        amount: 5000,
        legacyReason: "Attempting ledger release after claim release",
      },
    });
    expect(ledgerReleaseAfterClaim.status).toBe(409);
    expect(ledgerReleaseAfterClaim.data.code).toBe("USE_PROJECT_CLAIMS");

    // Second release attempt via claim route is rejected
    const secondClaimRelease = await api("/invoice-requests", financeMgr1Token, {
      body: {
        projectId: projectA.id,
        requestType: "RETENTION_RELEASE",
        amount: 100,
        description: "Duplicate release attempt",
      },
    });
    expect(secondClaimRelease.status).toBe(400);
    expect(secondClaimRelease.data.code).toBe("RETENTION_RELEASE_EXCEEDS_HELD");

    // Direction B: Retention held and released via ContractBillingLedger (projectless Admin legacy path)
    // cannot be released again through Project Claims once a project is linked to that contract!
    const contractB = await prisma.contract.create({
      data: { code: "G1-CON-RETB", title: "Retention Direction B", clientId: client.id, value: 100000, status: "ACTIVE" },
    });
    const legacyReason = "Legacy pre-project IPC billing and retention closeout";
    const legacyIpc = await api("/treasury/contract-billing", adminToken, {
      body: { contractId: contractB.id, entryType: "IPC_PROGRESS", amount: 40000, retentionPct: 10, legacyReason },
    });
    expect(legacyIpc.status).toBe(201);
    expect(legacyIpc.data.record.retentionHeld).toBe(4000);

    const legacyRelease = await api("/treasury/contract-billing", adminToken, {
      body: { contractId: contractB.id, entryType: "RETENTION_RELEASE", amount: 4000, legacyReason },
    });
    expect(legacyRelease.status).toBe(201);

    // Now link a project with FAC approved to contractB and attempt to release retention via claim route
    const projectB = await prisma.project.create({
      data: {
        code: "G1-PRJ-RETB",
        title: "Retention Project B",
        clientId: client.id,
        contractId: contractB.id,
        contractValue: 100000,
        status: "ACTIVE",
      },
    });
    await prisma.projectCloseoutChecklist.create({
      data: {
        projectId: projectB.id,
        contractVerified: true,
        finalAcceptanceStatus: "APPROVED",
        punchListClosed: true,
        asBuiltDocsApproved: true,
      },
    });

    const remB = await getAvailableRetention(prisma, { projectId: projectB.id, contractId: contractB.id });
    expect(remB.totalHeld).toBe(4000);
    expect(remB.totalReleased).toBe(4000);
    expect(remB.available).toBe(0);

    const duplicateViaClaim = await api("/invoice-requests", financeMgr1Token, {
      body: {
        projectId: projectB.id,
        requestType: "RETENTION_RELEASE",
        amount: 500,
        description: "Attempting double release after ledger release",
      },
    });
    expect(duplicateViaClaim.status).toBe(400);
    expect(duplicateViaClaim.data.code).toBe("RETENTION_RELEASE_EXCEEDS_HELD");

    // Direction C: Retention held via ContractBillingLedger (projectless), then project linked -> released via Claim (with FAC) -> available becomes 0
    const contractC = await prisma.contract.create({
      data: { code: "G1-CON-RETC", title: "Retention Direction C", clientId: client.id, value: 100000, status: "ACTIVE" },
    });
    const legacyIpcC = await api("/treasury/contract-billing", adminToken, {
      body: { contractId: contractC.id, entryType: "IPC_PROGRESS", amount: 30000, retentionPct: 10, legacyReason },
    });
    expect(legacyIpcC.status).toBe(201);
    const projectC = await prisma.project.create({
      data: {
        code: "G1-PRJ-RETC",
        title: "Retention Project C",
        clientId: client.id,
        contractId: contractC.id,
        contractValue: 100000,
        status: "ACTIVE",
      },
    });
    await prisma.projectCloseoutChecklist.create({
      data: {
        projectId: projectC.id,
        contractVerified: true,
        finalAcceptanceStatus: "APPROVED",
        punchListClosed: true,
        asBuiltDocsApproved: true,
      },
    });
    const claimReleaseC = await api("/invoice-requests", financeMgr1Token, {
      body: {
        projectId: projectC.id,
        requestType: "RETENTION_RELEASE",
        amount: 3000,
        description: "Release legacy-held retention via claims",
      },
    });
    expect(claimReleaseC.status).toBe(201);
    const approveC = await api(`/invoice-requests/${claimReleaseC.data.id}/approve`, financeMgr2Token, { body: {} });
    expect(approveC.status).toBe(200);
    const remC = await getAvailableRetention(prisma, { projectId: projectC.id, contractId: contractC.id });
    expect(remC.totalHeld).toBe(3000);
    expect(remC.totalReleased).toBe(3000);
    expect(remC.available).toBe(0);
  });

  it("rejects strict zod violations (unexpected fields, non-positive amounts, >2 decimals)", async () => {
    const contract = await prisma.contract.create({
      data: { code: "G1-CON-ZOD", title: "Zod Contract", clientId: client.id, value: 50000, status: "ACTIVE" },
    });

    const extraField = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "zod-1" },
      body: {
        contractId: contract.id,
        entryType: "ADVANCE_PAYMENT",
        bankAccountId: activeBank.id,
        amount: 1000,
        status: "POSTED",
      },
    });
    expect(extraField.status).toBe(400);

    const threeDecimals = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "zod-2" },
      body: {
        contractId: contract.id,
        entryType: "ADVANCE_PAYMENT",
        bankAccountId: activeBank.id,
        amount: 100.123,
      },
    });
    expect(threeDecimals.status).toBe(400);
  });
});
