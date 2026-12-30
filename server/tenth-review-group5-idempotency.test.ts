import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("tenth-review-group5-idempotency");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import treasuryRouter from "./routes/treasury";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { postJournalEntry } from "./services/journal-posting";

let server: any;
let baseUrl: string;

let financeMgr1Token: string;
let financeMgr2Token: string;
let financeMgr1Id: string;

let client: any;
let bankGlAccount: any;
let activeBank: any;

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
  return {
    status: res.status,
    data,
    replayedHeader: res.headers.get("idempotency-replayed"),
  };
}

beforeAll(async () => {
  await AccountingAutomationService.ensureChartOfAccounts(prisma);

  const fm1 = await prisma.user.create({
    data: { email: "g5-fm1@test.invalid", name: "G5 Finance Mgr 1", role: "Finance Manager", passwordHash: "x", isActive: true },
  });
  const fm2 = await prisma.user.create({
    data: { email: "g5-fm2@test.invalid", name: "G5 Finance Mgr 2", role: "Finance Manager", passwordHash: "x", isActive: true },
  });

  financeMgr1Id = fm1.id;
  financeMgr1Token = "Bearer " + jwt.sign({ id: fm1.id, role: fm1.role, email: fm1.email, name: fm1.name }, JWT_SECRET);
  financeMgr2Token = "Bearer " + jwt.sign({ id: fm2.id, role: fm2.role, email: fm2.email, name: fm2.name }, JWT_SECRET);

  client = await prisma.client.create({
    data: { code: "G5-CLI", name: "Group 5 Client" },
  });

  bankGlAccount = await prisma.account.create({
    data: {
      code: "1026",
      name: "Group 5 Treasury Operating Bank",
      nameAr: "حساب الخزينة التشغيلي",
      type: "ASSET",
      category: "CURRENT_ASSETS",
      isActive: true,
    },
  });

  activeBank = await prisma.bankAccount.create({
    data: {
      code: "BNK-G5-MAIN",
      bankName: "Al Rajhi Bank",
      accountName: "G5 Operating SAR",
      accountNumber: "SA9900001026",
      currency: "SAR",
      currentBalance: 100000,
      glAccountId: bankGlAccount.id,
      isActive: true,
    },
  });

  const app = express();
  app.use(express.json());
  app.use(authenticateToken);
  app.use("/treasury", treasuryRouter);

  server = await new Promise<any>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("Tenth Review Group 5 — Atomic Idempotency for Treasury Postings (M60)", () => {
  it("deduplicates POST /treasury/pdcs and PUT /treasury/pdcs/:id/transition, rejects mismatched payload/actor, and avoids double GL posting", async () => {
    const pdcCountBefore = await prisma.postDatedCheque.count();
    const jvCountBefore = await prisma.journalEntry.count();
    const key = "g5-pdc-create-001";

    const first = await api("/treasury/pdcs", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: {
        direction: "PAYABLE",
        chequeNumber: "CHQ-G5-001",
        bankName: "Al Rajhi Bank",
        bankAccountId: activeBank.id,
        partyName: "G5 Supplier LLC",
        amount: 4500,
        maturityDate: "2026-08-15",
      },
    });
    expect(first.status).toBe(201);
    expect(first.replayedHeader).toBeNull();
    expect(first.data.pdc?.id).toBeTruthy();
    expect(first.data.journalEntry?.id).toBeTruthy();

    // Replay with identical semantics but reordered JSON keys -> exact same PDC & JV, no duplicates
    const replay = await api("/treasury/pdcs", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: {
        maturityDate: "2026-08-15",
        amount: 4500,
        partyName: "G5 Supplier LLC",
        bankAccountId: activeBank.id,
        bankName: "Al Rajhi Bank",
        chequeNumber: "CHQ-G5-001",
        direction: "PAYABLE",
      },
    });
    expect(replay.status).toBe(201);
    expect(replay.replayedHeader).toBe("true");
    expect(replay.data.pdc.id).toBe(first.data.pdc.id);
    expect(replay.data.journalEntry.id).toBe(first.data.journalEntry.id);
    expect(await prisma.postDatedCheque.count()).toBe(pdcCountBefore + 1);
    expect(await prisma.journalEntry.count()).toBe(jvCountBefore + 1);

    // Same key with different payload -> 409
    const mismatch = await api("/treasury/pdcs", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: {
        direction: "PAYABLE",
        chequeNumber: "CHQ-G5-001",
        bankName: "Al Rajhi Bank",
        bankAccountId: activeBank.id,
        partyName: "G5 Supplier LLC",
        amount: 4600,
        maturityDate: "2026-08-15",
      },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // Same key from different user -> 409
    const otherUser = await api("/treasury/pdcs", financeMgr2Token, {
      headers: { "Idempotency-Key": key },
      body: {
        direction: "PAYABLE",
        chequeNumber: "CHQ-G5-001",
        bankName: "Al Rajhi Bank",
        bankAccountId: activeBank.id,
        partyName: "G5 Supplier LLC",
        amount: 4500,
        maturityDate: "2026-08-15",
      },
    });
    expect(otherUser.status).toBe(409);
    expect(otherUser.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // Clearing transition replay must not debit bank twice or return 409 on retry
    const bankBeforeClear = (await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance;
    const clearKey = "g5-pdc-clear-001";
    const clear1 = await api(`/treasury/pdcs/${first.data.pdc.id}/transition`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": clearKey },
      body: { status: "CLEARED" },
    });
    expect(clear1.status).toBe(200);
    expect(clear1.data.pdc.status).toBe("CLEARED");

    const clear2 = await api(`/treasury/pdcs/${first.data.pdc.id}/transition`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": clearKey },
      body: { status: "CLEARED" },
    });
    expect(clear2.status).toBe(200);
    expect(clear2.replayedHeader).toBe("true");
    expect(clear2.data.journalEntry.id).toBe(clear1.data.journalEntry.id);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance).toBe(
      bankBeforeClear - 4500
    );
  });

  it("deduplicates COD create, collect, and bank settlement without double GL or double bank credit", async () => {
    const codCountBefore = await prisma.codShipment.count();
    const createKey = "g5-cod-create-001";

    const created1 = await api("/treasury/cod", financeMgr1Token, {
      headers: { "Idempotency-Key": createKey },
      body: {
        customerName: "Riyadh Retail Co",
        courierName: "SMSA Express",
        trackingNumber: "SMSA-G5-777",
        codAmount: 2000,
      },
    });
    expect(created1.status).toBe(201);

    const created2 = await api("/treasury/cod", financeMgr1Token, {
      headers: { "Idempotency-Key": createKey },
      body: {
        customerName: "Riyadh Retail Co",
        courierName: "SMSA Express",
        trackingNumber: "SMSA-G5-777",
        codAmount: 2000,
      },
    });
    expect(created2.status).toBe(201);
    expect(created2.replayedHeader).toBe("true");
    expect(created2.data.id).toBe(created1.data.id);
    expect(await prisma.codShipment.count()).toBe(codCountBefore + 1);

    const codMismatch = await api("/treasury/cod", financeMgr1Token, {
      headers: { "Idempotency-Key": createKey },
      body: {
        customerName: "Riyadh Retail Co",
        courierName: "SMSA Express",
        trackingNumber: "SMSA-G5-777",
        codAmount: 2500,
      },
    });
    expect(codMismatch.status).toBe(409);
    expect(codMismatch.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // Collect replay
    const collectKey = "g5-cod-collect-001";
    const col1 = await api(`/treasury/cod/${created1.data.id}/collect`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": collectKey },
      body: {},
    });
    expect(col1.status).toBe(200);

    const col2 = await api(`/treasury/cod/${created1.data.id}/collect`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": collectKey },
      body: {},
    });
    expect(col2.status).toBe(200);
    expect(col2.replayedHeader).toBe("true");
    expect(col2.data.journalEntry.id).toBe(col1.data.journalEntry.id);

    // Settle replay -> bank balance increments ONLY ONCE by net (2000 - 50 = 1950)
    const bankBefore = (await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance;
    const settleKey = "g5-cod-settle-001";
    const set1 = await api(`/treasury/cod/${created1.data.id}/settle`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": settleKey },
      body: { bankAccountId: activeBank.id, courierFee: 50 },
    });
    expect(set1.status).toBe(200);

    const set2 = await api(`/treasury/cod/${created1.data.id}/settle`, financeMgr1Token, {
      method: "PUT",
      headers: { "Idempotency-Key": settleKey },
      body: { bankAccountId: activeBank.id, courierFee: 50 },
    });
    expect(set2.status).toBe(200);
    expect(set2.replayedHeader).toBe("true");
    expect(set2.data.journalEntry.id).toBe(set1.data.journalEntry.id);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance).toBe(
      bankBefore + 1950
    );
  });

  it("deduplicates POST /treasury/fx/settle under sequential replay and concurrent duplicate race", async () => {
    const fxBefore = await prisma.fxSettlement.count();
    const jvBefore = await prisma.journalEntry.count();
    const key = "g5-fx-settle-001";
    const payload = {
      direction: "RECEIVABLE",
      partyName: "Global Export Client",
      currencyCode: "USD",
      foreignAmount: 1000,
      bookingRate: 3.75,
      settlementRate: 3.78,
    };

    const fx1 = await api("/treasury/fx/settle", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: payload,
    });
    expect(fx1.status).toBe(201);
    expect(fx1.data.fxSettlement.fxGainLossSar).toBe(30);

    const fx2 = await api("/treasury/fx/settle", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: payload,
    });
    expect(fx2.status).toBe(201);
    expect(fx2.replayedHeader).toBe("true");
    expect(fx2.data.fxSettlement.id).toBe(fx1.data.fxSettlement.id);
    expect(fx2.data.journalEntry.id).toBe(fx1.data.journalEntry.id);
    expect(await prisma.fxSettlement.count()).toBe(fxBefore + 1);
    expect(await prisma.journalEntry.count()).toBe(jvBefore + 1);

    const fxMismatch = await api("/treasury/fx/settle", financeMgr1Token, {
      headers: { "Idempotency-Key": key },
      body: { ...payload, settlementRate: 3.80 },
    });
    expect(fxMismatch.status).toBe(409);
    expect(fxMismatch.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");

    // Concurrent duplicate requests with identical fresh key -> only 1 row created
    const raceKey = "g5-fx-race-002";
    const [r1, r2] = await Promise.all([
      api("/treasury/fx/settle", financeMgr1Token, { headers: { "Idempotency-Key": raceKey }, body: payload }),
      api("/treasury/fx/settle", financeMgr1Token, { headers: { "Idempotency-Key": raceKey }, body: payload }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.data.fxSettlement.id).toBe(r2.data.fxSettlement.id);
    expect(await prisma.fxSettlement.count()).toBe(fxBefore + 2);
  });

  it("replays POST /treasury/reconciliations/:id/finalize cleanly and rejects reusing key on a different reconciliation", async () => {
    // Post a balanced bank journal entry to serve as matched evidence
    const revAcc = await prisma.account.findUniqueOrThrow({ where: { code: "4010" } });
    const jv = await postJournalEntry(prisma, {
      code: "JV-G5-REC-1",
      entryDate: new Date("2026-06-10T10:00:00Z"),
      description: "Bank deposit evidence for G5 reconciliation",
      referenceType: "MANUAL_TEST",
      referenceId: "g5-recon-ev-1",
      lines: [
        { accountId: bankGlAccount.id, debit: 500, credit: 0, description: "Bank deposit" },
        { accountId: revAcc.id, debit: 0, credit: 500, description: "Revenue" },
      ],
    });

    const bankNow = await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } });
    const recon1 = await prisma.bankReconciliation.create({
      data: {
        code: "REC-G5-001",
        bankAccountId: activeBank.id,
        statementDate: new Date("2026-06-30T10:00:00Z"),
        statementBalance: bankNow.currentBalance,
        bookBalance: bankNow.currentBalance,
        difference: 0,
        status: "OPEN",
        lines: {
          create: [
            {
              transactionDate: new Date("2026-06-10T10:00:00Z"),
              description: "Matched bank deposit",
              amount: 500,
              isMatched: true,
              journalEntryId: jv.id,
            },
          ],
        },
      },
    });
    const recon2 = await prisma.bankReconciliation.create({
      data: {
        code: "REC-G5-002",
        bankAccountId: activeBank.id,
        statementDate: new Date("2026-07-31T10:00:00Z"),
        statementBalance: bankNow.currentBalance,
        bookBalance: bankNow.currentBalance,
        difference: 0,
        status: "OPEN",
      },
    });

    const finKey = "g5-recon-finalize-001";
    const first = await api(`/treasury/reconciliations/${recon1.id}/finalize`, financeMgr1Token, {
      headers: { "Idempotency-Key": finKey },
      body: {},
    });
    expect(first.status).toBe(200);
    expect(first.data.reconciliation.status).toBe("RECONCILED");

    // Retrying finalization with same Idempotency-Key returns original 200 instead of 409 "already finalized"
    const replay = await api(`/treasury/reconciliations/${recon1.id}/finalize`, financeMgr1Token, {
      headers: { "Idempotency-Key": finKey },
      body: {},
    });
    expect(replay.status).toBe(200);
    expect(replay.replayedHeader).toBe("true");
    expect(replay.data.reconciliation.id).toBe(recon1.id);
    expect(replay.data.reconciliation.status).toBe("RECONCILED");

    // Reusing same key for a different reconciliation id -> 409 payload/params mismatch
    const wrongTarget = await api(`/treasury/reconciliations/${recon2.id}/finalize`, financeMgr1Token, {
      headers: { "Idempotency-Key": finKey },
      body: {},
    });
    expect(wrongTarget.status).toBe(409);
    expect(wrongTarget.data.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");
  });

  it("stores contract-billing advance & approval idempotency in M60 IdempotencyRecord, rolls back on errors, and honors TTL expiry", async () => {
    const contract = await prisma.contract.create({
      data: { code: "G5-CON-001", title: "G5 Advance Contract", clientId: client.id, value: 80000, status: "ACTIVE" },
    });

    // Malformed key rejected with 400 INVALID_IDEMPOTENCY_KEY
    const badKey = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": "bad key with spaces!" },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 10000 },
    });
    expect(badKey.status).toBe(400);
    expect(badKey.data.code).toBe("INVALID_IDEMPOTENCY_KEY");

    // Failed business validation (over cap) must NOT persist an IdempotencyRecord
    const failKey = "g5-cbl-failed-validation";
    const overCap = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": failKey },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 90000 },
    });
    expect(overCap.status).toBe(400);
    expect(
      await prisma.idempotencyRecord.findUnique({
        where: { scope_key: { scope: "treasury:contract-billing", key: failKey } },
      })
    ).toBeNull();

    // Valid advance persists in M60 IdempotencyRecord (NOT PaymentIdempotencyRecord)
    const payIdemCountBefore = await prisma.paymentIdempotencyRecord.count();
    const advKey = "g5-cbl-adv-001";
    const created = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": advKey },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 20000 },
    });
    expect(created.status).toBe(201);
    expect(await prisma.paymentIdempotencyRecord.count()).toBe(payIdemCountBefore);

    const idemRow = await prisma.idempotencyRecord.findUnique({
      where: { scope_key: { scope: "treasury:contract-billing", key: advKey } },
    });
    expect(idemRow).toBeTruthy();
    expect(idemRow?.actorId).toBe(financeMgr1Id);
    expect(idemRow?.statusCode).toBe(201);

    // Replay returns idempotentReplay: true + header
    const advReplay = await api("/treasury/contract-billing", financeMgr1Token, {
      headers: { "Idempotency-Key": advKey },
      body: { contractId: contract.id, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 20000 },
    });
    expect(advReplay.status).toBe(201);
    expect(advReplay.replayedHeader).toBe("true");
    expect(advReplay.data.idempotentReplay).toBe(true);
    expect(advReplay.data.record.id).toBe(created.data.record.id);

    // Approve with Idempotency-Key: second retry replays 200 without double bank increment
    const bankBeforeApprove = (await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance;
    const approveKey = "g5-cbl-approve-001";
    const app1 = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, financeMgr2Token, {
      headers: { "Idempotency-Key": approveKey },
      body: { note: "Bank credit advice verified" },
    });
    expect(app1.status).toBe(200);
    expect(app1.data.record.status).toBe("POSTED");

    const app2 = await api(`/treasury/contract-billing/${created.data.record.id}/approve`, financeMgr2Token, {
      headers: { "Idempotency-Key": approveKey },
      body: { note: "Bank credit advice verified" },
    });
    expect(app2.status).toBe(200);
    expect(app2.replayedHeader).toBe("true");
    expect(app2.data.journalEntry.id).toBe(app1.data.journalEntry.id);
    // 20,000 + 15% VAT (3,000) = 23,000 added exactly once
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: activeBank.id } })).currentBalance).toBe(
      bankBeforeApprove + 23000
    );

    // Expired IdempotencyRecord is purged and replaced cleanly on subsequent request
    const expKey = "g5-cod-expired-key";
    await prisma.idempotencyRecord.create({
      data: {
        scope: "treasury:cod-create",
        key: expKey,
        actorId: financeMgr1Id,
        requestHash: "stale-hash-from-last-month",
        statusCode: 201,
        responseJson: JSON.stringify({ id: "stale" }),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const freshCod = await api("/treasury/cod", financeMgr1Token, {
      headers: { "Idempotency-Key": expKey },
      body: { customerName: "Expired Key Customer", courierName: "Aramex", codAmount: 350 },
    });
    expect(freshCod.status).toBe(201);
    expect(freshCod.replayedHeader).toBeNull();
    expect(freshCod.data.customerName).toBe("Expired Key Customer");
  });
});
