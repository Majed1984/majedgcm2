import manpowerRouter from "./routes/manpower";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group1-payroll-safety");
});
import express from "express";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET, logAudit } from "./utils";
import payrollRouter from "./routes/payroll";
import fleetRouter from "./routes/fleet";
import hrPortalRouter from "./routes/hr-portal";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { paymentIdentity, validSaudiIban } from "./services/payroll-identity";
import { backfillPayrollLegacyIdentities } from "../scripts/backfill-payroll-legacy-identities";

function makeValidSaudiIban(bankDigits: string, account18Digits: string): string {
  const bban = `${bankDigits}${account18Digits}`;
  const rearranged = `${bban}281000`;
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  const check = String(98 - rem).padStart(2, "0");
  const iban = `SA${check}${bban}`;
  if (!validSaudiIban(iban)) throw new Error(`Generated invalid IBAN: ${iban}`);
  return iban;
}

describe("Group 1 — Payroll legacy backfill, audit-log SoD fallback, multi-approver payer exclusion, and IBAN controls", () => {
  let server: Server;
  let baseUrl = "";
  let bankAccountId = "";

  const users: Record<string, { id: string; email: string; role: string; token: string }> = {};

  async function seedUser(key: string, email: string, role: string, name: string) {
    const u = await prisma.user.create({
      data: { email, role, name, passwordHash: "fixture-hash", isActive: true },
    });
    const token = `Bearer ${jwt.sign({ id: u.id, email: u.email, role: u.role, name: u.name }, JWT_SECRET, { expiresIn: "1h" })}`;
    users[key] = { id: u.id, email: u.email, role: u.role, token };
  }

  async function req(method: string, path: string, actorKey: string, body?: any) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: users[actorKey].token,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  }

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();
    const bankGl = await prisma.account.findFirstOrThrow({ where: { code: "1010" } });
    const bank = await prisma.bankAccount.create({
      data: {
        code: "BNK-G1-01",
        bankName: "Al Rajhi Bank",
        accountName: "Payroll Main SAR",
        accountNumber: "608010167519",
        iban: makeValidSaudiIban("80", "000000608010167519"),
        currency: "SAR",
        glAccountId: bankGl.id,
        openingBalance: 500000,
        currentBalance: 500000,
        isActive: true,
      },
    });
    bankAccountId = bank.id;

    // Seed distinct users who ALL HAVE the required permissions so 403s strictly prove SoD (not missing RBAC)
    await seedUser("hr1", "hr1@g1.invalid", "HR / Payroll", "HR Maker 1");
    await seedUser("hr2", "hr2@g1.invalid", "HR / Payroll", "HR Reviewer 2");
    await seedUser("fin1", "fin1@g1.invalid", "Finance Manager", "Finance Approver 1");
    await seedUser("fin2", "fin2@g1.invalid", "Finance Manager", "Finance ReReviewer 2");
    await seedUser("admin1", "admin1@g1.invalid", "Admin", "Admin Payer 3");
    await seedUser("fleet1", "fleet1@g1.invalid", "Fleet Manager", "Fleet Editor 1");
    await seedUser("fleet2", "fleet2@g1.invalid", "Fleet Manager", "Fleet Approver 2");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/manpower", manpowerRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("keeps worker banking changes pending and separate from employee files", async () => {
    const iban = makeValidSaudiIban("80", "000000608010111111");
    const path = "/manpower/workers";
    expect((await req("POST", path, "admin1", {iban:"SA123"})).status).toBe(400);
    const created = await req("POST", path, "admin1", {first_name:"Hourly", last_name:"Worker", iban, bank_name:"Bank A"});
    expect(created.status).toBe(201);
    const id = created.data.id;
    const read = () => prisma.worker.findUniqueOrThrow({where:{id}});
    expect(await read()).toMatchObject({iban:null,bank_name:null,pendingIban:iban});
    const review = (role:string) => req("POST", `/hr/workers/${id}/iban-approval`, role, {decision:"APPROVED"});
    expect((await review("admin1")).status).toBe(403);
    expect((await review("fin1")).status).toBe(200);
    expect(await read()).toMatchObject({iban,bank_name:"Bank A",pendingIban:null});
    expect((await req("PUT", path+"/"+id, "admin1", {bank_name:"Bank B"})).status).toBe(200);
    expect(await read()).toMatchObject({iban,bank_name:"Bank A",pendingIbanBankName:"Bank B"});
    expect((await review("fin1")).status).toBe(200);
    expect((await read()).bank_name).toBe("Bank B");
  });

  it("1a: backfills Payslip.paymentIdentityHash and PayrollBatch.paidByUserId so legacy APPROVED/PAID batches are unblocked for payment and WPS export", async () => {
    const iban1 = makeValidSaudiIban("80", "000000608010111111");
    const worker = await prisma.worker.create({
      data: {
        code: "WRK-G1-1A",
        first_name: "Legacy",
        last_name: "Worker",
        full_name: "Legacy Worker",
        iqama_number: "2000000101",
        iban: iban1,
        bank_name: "Al Rajhi Bank",
        base_salary: 5000,
        status: "ACTIVE",
        personnelDomain: "COMPANY_EMPLOYEE",
      },
    });

    const legacyApproved = await prisma.payrollBatch.create({
      data: {
        code: "PRB-G1-LEG-APP",
        name: "Legacy Approved Batch",
        status: "APPROVED",
        totalAmount: 5000,
        createdBy: "LEGACY_USER",
        createdByUserId: users.hr1.id,
        approvedByUserId: null,
        paidByUserId: null,
        payslips: {
          create: {
            code: "PS-G1-LEG-1",
            workerId: worker.id,
            regularHours: 160,
            overtimeHours: 0,
            basicSalary: 5000,
            overtimeSalary: 0,
            allowances: 0,
            deductions: 0,
            netSalary: 5000,
            status: "PENDING",
            paymentIdentityHash: null,
          },
        },
      },
      include: { payslips: true },
    });

    const legacyPaid = await prisma.payrollBatch.create({
      data: {
        code: "PRB-G1-LEG-PAID",
        name: "Legacy Paid Batch",
        status: "PAID",
        totalAmount: 5000,
        createdBy: "LEGACY_USER",
        createdByUserId: users.hr1.id,
        approvedByUserId: users.fin1.id,
        paidByUserId: null,
        payslips: {
          create: {
            code: "PS-G1-LEG-2",
            workerId: worker.id,
            regularHours: 160,
            overtimeHours: 0,
            basicSalary: 5000,
            overtimeSalary: 0,
            allowances: 0,
            deductions: 0,
            netSalary: 5000,
            status: "PAID",
            paymentIdentityHash: null,
          },
        },
      },
    });

    // Before backfill: payment is blocked (409) and WPS export fails validation (422)
    const payBefore = await req("PUT", `/payroll/batches/${legacyApproved.id}`, "admin1", {
      status: "PAID",
      bankAccountId,
    });
    expect(payBefore.status).toBe(409);
    expect(payBefore.data.code).toBe("PAYMENT_DETAILS_CHANGED");

    const wpsBefore = await req("GET", `/payroll/batches/${legacyApproved.id}/sif`, "fin1");
    expect(wpsBefore.status).toBe(422);

    // Run backfill script helper
    const rows: string[] = [];
    const preview = await backfillPayrollLegacyIdentities(prisma, false, row => rows.push(row));
    expect(preview.payslipsUpdated).toBe(0);
    expect(rows.some(row => row.includes("UNVERIFIED"))).toBe(true);
    await prisma.auditLog.createMany({ data: [
      { code: "LEG-APP-AUDIT", entity: "PayrollBatch", entityId: legacyApproved.id, action: "APPROVE", actorId: users.fin1.id },
      { code: "LEG-PAID-AUDIT", entity: "PayrollBatch", entityId: legacyPaid.id, action: "PAY", actorId: users.admin1.id },
    ] });
    const summary = await backfillPayrollLegacyIdentities(prisma, true);
    expect(summary.payslipsUpdated).toBeGreaterThanOrEqual(2);
    expect(summary.batchesUpdated).toBeGreaterThanOrEqual(2);
    expect(await prisma.auditLog.count({where:{actorId:"SYSTEM_PAYROLL_BACKFILL",action:"ACCEPT_CURRENT_IDENTITIES",entityId:legacyApproved.id}})).toBe(1);

    const paidAfter = await prisma.payrollBatch.findUniqueOrThrow({ where: { id: legacyPaid.id } });
    expect(paidAfter.paidByUserId).toBe(users.admin1.id);

    // After backfill: WPS export and payment succeed cleanly
    const wpsAfter = await req("GET", `/payroll/batches/${legacyApproved.id}/sif`, "fin1");
    expect(wpsAfter.status).toBe(200);
    expect(String(wpsAfter.data)).toContain(iban1);

    const payAfter = await req("PUT", `/payroll/batches/${legacyApproved.id}`, "admin1", {
      status: "PAID",
      bankAccountId,
    });
    expect(payAfter.status).toBe(200);
    expect(payAfter.data.status).toBe("PAID");
    expect(payAfter.data.paidByUserId).toBe(users.admin1.id);
  });

  it("1b: when PayrollBatch.createdByUserId or EquipmentUsage.submittedById is NULL, blocks approval by the last audit-log editor while allowing a different authorized approver", async () => {
    // 1) PayrollBatch with NULL createdByUserId + last editor fin1 in AuditLog
    const worker = await prisma.worker.create({
      data: {
        code: "WRK-G1-1B",
        first_name: "Audit",
        last_name: "Fallback",
        full_name: "Audit Fallback",
        iqama_number: "2000000102",
        iban: makeValidSaudiIban("10", "000000608010222222"),
        base_salary: 4000,
        status: "ACTIVE",
        personnelDomain: "COMPANY_EMPLOYEE",
      },
    });
    const batch = await prisma.payrollBatch.create({
      data: {
        code: "PRB-G1-1B",
        name: "Null Creator Batch",
        status: "DRAFT",
        totalAmount: 4000,
        createdBy: "LEGACY_IMPORT",
        createdByUserId: null,
        payslips: {
          create: {
            code: "PS-G1-1B",
            workerId: worker.id,
            regularHours: 160,
            overtimeHours: 0,
            basicSalary: 4000,
            overtimeSalary: 0,
            allowances: 0,
            deductions: 0,
            netSalary: 4000,
            status: "PENDING",
          },
        },
      },
    });
    await logAudit("UPDATE", "PayrollBatch", batch.id, "Edited draft batch before approval", users.fin1);

    // fin1 HAS payroll:approve, so 403 proves the last-editor SoD rule
    const selfApprove = await req("PUT", `/payroll/batches/${batch.id}`, "fin1", { status: "APPROVED" });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.code).toBe("SELF_APPROVAL_DENIED");

    // fin2 (different authorized approver) succeeds
    const otherApprove = await req("PUT", `/payroll/batches/${batch.id}`, "fin2", { status: "APPROVED" });
    expect(otherApprove.status).toBe(200);
    expect(otherApprove.data.status).toBe("APPROVED");

    // 2) EquipmentUsage with NULL submittedById + last editor fleet1 in AuditLog
    const proj = await prisma.project.create({
      data: { code: "PRJ-G1-1B", title: "Group 1 Fleet Project", status: "ACTIVE" },
    });
    const eq = await prisma.equipment.create({
      data: { code: "EQ-G1-1B", name: "Audit Crane", type: "Crane", dailyRate: 800, status: "AVAILABLE" },
    });
    const usage = await prisma.equipmentUsage.create({
      data: {
        code: "USG-G1-1B",
        equipmentId: eq.id,
        projectId: proj.id,
        date: new Date("2026-11-10"),
        hoursUsed: 8,
        cost: 800,
        status: "SUBMITTED",
        submittedById: null,
      },
    });
    await logAudit("UPDATE", "EquipmentUsage", usage.id, "Updated usage hours", users.fleet1);

    // fleet1 HAS fleet:approve, so 403 proves the last-editor SoD rule
    const selfUsageApprove = await req("PUT", `/fleet/usage/${usage.id}`, "fleet1", { status: "APPROVED" });
    expect(selfUsageApprove.status).toBe(403);
    expect(selfUsageApprove.data.code).toBe("USAGE_SELF_APPROVAL_DENIED");

    // fleet2 (different authorized approver) succeeds
    const otherUsageApprove = await req("PUT", `/fleet/usage/${usage.id}`, "fleet2", { status: "APPROVED" });
    expect(otherUsageApprove.status).toBe(200);
    expect(otherUsageApprove.data.status).toBe("APPROVED");
  });

  it("1c: accumulates every approver and re-reviewer on PayrollBatch; payer must differ from creator AND all of them", async () => {
    const ibanA = makeValidSaudiIban("20", "000000608010333333");
    const ibanB = makeValidSaudiIban("20", "000000608010444444");
    const worker = await prisma.worker.create({
      data: {
        code: "WRK-G1-1C",
        first_name: "Multi",
        last_name: "Reviewer",
        full_name: "Multi Reviewer",
        iqama_number: "2000000103",
        iban: ibanA,
        base_salary: 6000,
        status: "ACTIVE",
        personnelDomain: "COMPANY_EMPLOYEE",
      },
    });
    const batch = await prisma.payrollBatch.create({
      data: {
        code: "PRB-G1-1C",
        name: "Multi Approver Batch",
        status: "DRAFT",
        totalAmount: 6000,
        createdBy: users.hr1.email,
        createdByUserId: users.hr1.id,
        payslips: {
          create: {
            code: "PS-G1-1C",
            workerId: worker.id,
            regularHours: 160,
            overtimeHours: 0,
            basicSalary: 6000,
            overtimeSalary: 0,
            allowances: 0,
            deductions: 0,
            netSalary: 6000,
            status: "PENDING",
          },
        },
      },
    });

    // Step 1: fin1 approves
    const app1 = await req("PUT", `/payroll/batches/${batch.id}`, "fin1", { status: "APPROVED" });
    expect(app1.status).toBe(200);

    // Step 2: Worker IBAN changes -> fin2 re-reviews using current paymentReviewVersion
    await prisma.worker.update({ where: { id: worker.id }, data: { iban: ibanB } });
    const fetched = await req("GET", `/payroll/batches`, "fin2");
    expect(fetched.status).toBe(200);
    const batchList = Array.isArray(fetched.data) ? fetched.data : (fetched.data.items || []);
    const batchRow = batchList.find((b: any) => b.id === batch.id);
    expect(batchRow?.paymentReviewVersion).toBeTruthy();
    const recheck = await req("PUT", `/payroll/batches/${batch.id}`, "fin2", {
      status: "APPROVED",
      paymentReviewVersion: batchRow.paymentReviewVersion,
    });
    expect(recheck.status).toBe(200);

    const dbBatch = await prisma.payrollBatch.findUniqueOrThrow({ where: { id: batch.id } });
    const trackedApprovers = JSON.parse(dbBatch.approverUserIds || "[]");
    expect(trackedApprovers).toContain(users.fin1.id);
    expect(trackedApprovers).toContain(users.fin2.id);

    // Step 3: fin1 (original approver, HAS payroll:pay) MUST be blocked from paying!
    const payByFirstApprover = await req("PUT", `/payroll/batches/${batch.id}`, "fin1", {
      status: "PAID",
      bankAccountId,
    });
    expect(payByFirstApprover.status).toBe(403);
    expect(payByFirstApprover.data.code).toBe("PAYROLL_INDEPENDENT_PAYER");

    // Step 4: fin2 (re-reviewer, HAS payroll:pay) MUST also be blocked from paying!
    const payBySecondApprover = await req("PUT", `/payroll/batches/${batch.id}`, "fin2", {
      status: "PAID",
      bankAccountId,
    });
    expect(payBySecondApprover.status).toBe(403);
    expect(payBySecondApprover.data.code).toBe("PAYROLL_INDEPENDENT_PAYER");

    // Step 5: admin1 (independent payer, HAS payroll:pay) succeeds!
    const payByThirdParty = await req("PUT", `/payroll/batches/${batch.id}`, "admin1", {
      status: "PAID",
      bankAccountId,
    });
    expect(payByThirdParty.status).toBe(200);
    expect(payByThirdParty.data.status).toBe("PAID");
    expect(payByThirdParty.data.paidByUserId).toBe(users.admin1.id);
  });

  it("1d: validates Saudi IBAN with mod-97 on save, audits field-level before/after for IBAN/Iqama/salary, and requires a second approver for IBAN edits", async () => {
    const validIban1 = makeValidSaudiIban("80", "000000608010555555");
    const validIban2 = makeValidSaudiIban("10", "000000608010666666");
    // Flip check digits so mod-97 fails
    const badIban = `SA00${validIban1.slice(4)}`;
    expect(validSaudiIban(badIban)).toBe(false);

    // Reject invalid mod-97 IBAN on create
    const badCreate = await req("POST", "/hr/employees", "hr1", {
      first_name: "Bad",
      last_name: "Iban",
      iqama_number: "2000000201",
      iban: badIban,
      base_salary: 5000,
    });
    expect(badCreate.status).toBe(400);

    // Create valid employee
    const created = await req("POST", "/hr/employees", "hr1", {
      first_name: "Tariq",
      last_name: "Mansoor",
      iqama_number: "2000000202",
      iban: validIban1,
      bank_name: "Al Rajhi Bank",
      base_salary: 5000,
      housing_allowance: 1250,
    });
    expect(created.status).toBe(201);
    const empId = created.data.id;

    // Reject invalid mod-97 IBAN on update
    const badPatch = await req("PATCH", `/hr/employees/${empId}`, "hr1", { iban: badIban });
    expect(badPatch.status).toBe(400);

    // Edit iqama_number, base_salary, and iban -> salary/iqama apply + audit before/after; iban queues pending
    const patched = await req("PATCH", `/hr/employees/${empId}`, "hr1", {
      iqama_number: "2000000299",
      base_salary: 6500,
      iban: validIban2,
    });
    expect(patched.status).toBe(200);
    expect(patched.data.ibanApprovalPending).toBe(true);
    expect(patched.data.iban).toBe(validIban1); // Live IBAN unchanged until second approver approves
    expect(patched.data.pendingIban).toBe(validIban2);
    expect(patched.data.iqama_number).toBe("2000000299");
    expect(Number(patched.data.base_salary)).toBe(6500);

    // Verify field-level before/after audit log
    const editAudit = await prisma.auditLog.findFirst({
      where: { entity: "Worker", entityId: empId, action: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    expect(editAudit?.details).toContain(`iqama_number: "2000000202" -> "2000000299"`);
    expect(editAudit?.details).toContain(`base_salary: "5000" -> "6500"`);
    expect(editAudit?.details).toContain(`iban: "${validIban1}" -> pending "${validIban2}"`);

    // Same actor (hr1, HAS hr:manage) CANNOT self-approve IBAN edit -> 403 IBAN_SELF_APPROVAL_DENIED
    const selfIbanApprove = await req("POST", `/hr/employees/${empId}/iban-approval`, "hr1", {
      decision: "APPROVED",
    });
    expect(selfIbanApprove.status).toBe(403);
    expect(selfIbanApprove.data.code).toBe("IBAN_SELF_APPROVAL_DENIED");

    // Different authorized approver (hr2, HAS hr:manage) approves -> live IBAN updated + audited with before/after
    const secondIbanApprove = await req("POST", `/hr/employees/${empId}/iban-approval`, "hr2", {
      decision: "APPROVED",
      reason: "Verified bank letter",
    });
    expect(secondIbanApprove.status).toBe(200);
    expect(secondIbanApprove.data.iban).toBe(validIban2);
    expect(secondIbanApprove.data.pendingIban).toBeNull();
    expect(secondIbanApprove.data.pendingIbanRequestedById).toBeNull();

    const approveAudit = await prisma.auditLog.findFirst({
      where: { entity: "Worker", entityId: empId, action: "APPROVE" },
      orderBy: { createdAt: "desc" },
    });
    expect(approveAudit?.details).toContain(`iban: "${validIban1}" -> "${validIban2}"`);
  });
});
