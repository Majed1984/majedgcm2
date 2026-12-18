import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import "./test-env-setup";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { authenticateToken } from "./utils";
import payrollRouter from "./routes/payroll";

const JWT_SECRET = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

function signAuthHeader(user: { id: string; email: string; name: string; role: string }) {
  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: "1h" }
  );
  return `Bearer ${token}`;
}

async function snapshotPayrollDbState(batchId: string) {
  const [batch, payslips, journals, accounts, auditLogs] = await Promise.all([
    prisma.payrollBatch.findUnique({ where: { id: batchId } }),
    prisma.payslip.findMany({ where: { batchId }, orderBy: { id: "asc" } }),
    prisma.journalEntry.findMany({
      where: { referenceType: "PAYROLL_BATCH", referenceId: batchId },
      include: { lines: { orderBy: { id: "asc" } } },
    }),
    prisma.account.findMany({
      where: { code: { in: ["5010", "1010"] } },
      select: { code: true, balance: true },
      orderBy: { code: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { entity: "PayrollBatch", entityId: batchId },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return { batch, payslips, journals, accounts, auditLogs };
}

describe("Task 1: Payroll Action-Specific Authorization (Create / Edit / Approve & Disburse)", () => {
  let server: http.Server;
  let baseUrl: string;
  const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;

  let hrUser: any;
  let financeUser: any;
  let viewerUser: any;
  let adminUser: any;
  let sysAdminUser: any;
  let mdUser: any;
  let testWorker: any;
  let testClient: any;
  let testContract: any;
  let testReq: any;
  let createdExpenseAccountId: string | null = null;
  let createdCashAccountId: string | null = null;
  const createdBatchIds: string[] = [];
  const createdTimesheetIds: string[] = [];

  async function seedDraftBatch(label: string) {
    const code = `PAY-AUTH-${suffix}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const batch = await prisma.payrollBatch.create({
      data: {
        code,
        name: label,
        status: "DRAFT",
        totalAmount: 4500.0,
        createdBy: "HR / Payroll",
        payslips: {
          create: [
            {
              code: `SLP-AUTH-${suffix}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
              workerId: testWorker.id,
              regularHours: 160,
              overtimeHours: 10,
              basicSalary: 3200.0,
              overtimeSalary: 300.0,
              allowances: 1000.0,
              deductions: 0,
              netSalary: 4500.0,
              status: "PENDING",
            },
          ],
        },
      },
      include: { payslips: true },
    });
    createdBatchIds.push(batch.id);
    return batch;
  }

  beforeAll(async () => {
    await seedPayrollPolicyFixtures(prisma);
    const app = express();
    app.use(express.json());
    app.use("/api", (req, res, next) => authenticateToken(req, res, next));
    app.use("/api/payroll", payrollRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as any;
        baseUrl = `http://127.0.0.1:${address.port}/api/payroll`;
        resolve();
      });
    });

    // Ensure GL accounts 5010 & 1010 exist for PAID disbursement posting verification
    const existing5010 = await prisma.account.findUnique({ where: { code: "5010" } });
    if (!existing5010) {
      const acc = await prisma.account.create({
        data: {
          code: "5010",
          name: "Direct Operating & Labor Costs",
          nameAr: "تكاليف التشغيل والعمالة المباشرة",
          type: "EXPENSE",
          category: "COGS",
          balance: 0,
        },
      });
      createdExpenseAccountId = acc.id;
    }
    const existing1010 = await prisma.account.findUnique({ where: { code: "1010" } });
    if (!existing1010) {
      const acc = await prisma.account.create({
        data: {
          code: "1010",
          name: "Cash and Bank Balances",
          nameAr: "النقد والأرصدة البنكية",
          type: "ASSET",
          category: "CURRENT_ASSETS",
          balance: 100000,
        },
      });
      createdCashAccountId = acc.id;
    }

    const createRoleUser = (prefix: string, role: string) =>
      prisma.user.create({
        data: {
          email: `payauth.${prefix}.${suffix}@gcm.sa`,
          name: `Payroll Auth ${role}`,
          passwordHash: "hashed-test-only",
          role,
          isActive: true,
        },
      });

    [hrUser, financeUser, viewerUser, adminUser, sysAdminUser, mdUser] = await Promise.all([
      createRoleUser("hr", "HR / Payroll"),
      createRoleUser("fin", "Finance Manager"),
      createRoleUser("viewer", "Viewer"),
      createRoleUser("admin", "Admin"),
      createRoleUser("sysadmin", "System Admin"),
      createRoleUser("md", "MD / Executive Director"),
    ]);

    testWorker = await prisma.worker.create({
      data: {
        ...gosiFixture(),
        code: `WRK-PAUTH-${suffix}`,
        first_name: "Fahad",
        last_name: "Al-Ghamdi",
        full_name: "Fahad Al-Ghamdi",
        hourly_rate: 20,
        overtime_rate: 30,
        housing_allowance: 600,
        transportation_allowance: 400,
        status: "ACTIVE",
      },
    });

    testClient = await prisma.client.create({
      data: {
        code: `CL-PAUTH-${suffix}`,
        name: `Payroll Auth Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
      },
    });

    testContract = await prisma.contract.create({
      data: {
        code: `CNT-PAUTH-${suffix}`,
        clientId: testClient.id,
        title: `Payroll Auth Contract ${suffix}`,
        value: 100000,
        type: "Manpower",
        status: "ACTIVE",
      },
    });

    testReq = await prisma.manpowerRequirement.create({
      data: {
        code: `MR-PAUTH-${suffix}`,
        client_id: testClient.id,
        contract_id: testContract.id,
        request_title: `Payroll Auth Req ${suffix}`,
        request_date: new Date("2026-10-01T00:00:00Z"),
        required_start_date: new Date("2026-10-01T00:00:00Z"),
        requested_by: "Operations",
        status: "APPROVED",
      },
    });
  });

  async function seedApprovedTimesheet(tag: string) {
    const ts = await prisma.groupTimesheet.create({
      data: {
        code: `GT-PAUTH-${suffix}-${tag}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        manpower_requirement_id: testReq.id,
        client_id: testClient.id,
        contract_id: testContract.id,
        period_start: new Date("2026-10-01T00:00:00Z"),
        period_end: new Date("2026-10-31T00:00:00Z"),
        worker_count: 1,
        total_regular_hours: 160,
        total_overtime_hours: 10,
        total_approved_regular_hours: 160,
        total_approved_overtime_hours: 10,
        status: "APPROVED",
        approved_by: "Operations Manager",
        approved_at: new Date(),
        workers: {
          create: [
            {
              worker_id: testWorker.id,
              regular_hours: 160,
              overtime_hours: 10,
              approved_regular_hours: 160,
              approved_overtime_hours: 10,
            },
          ],
        },
      },
    });
    createdTimesheetIds.push(ts.id);
    return ts;
  }

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (createdBatchIds.length > 0) {
      await prisma.journalEntry.deleteMany({
        where: { referenceType: "PAYROLL_BATCH", referenceId: { in: createdBatchIds } },
      }).catch(() => {});
      await prisma.auditLog.deleteMany({
        where: { entity: "PayrollBatch", entityId: { in: createdBatchIds } },
      }).catch(() => {});
      await prisma.payrollBatchSource.deleteMany({
        where: { payrollBatchId: { in: createdBatchIds } },
      }).catch(() => {});
      await prisma.payslip.deleteMany({
        where: { batchId: { in: createdBatchIds } },
      }).catch(() => {});
      await prisma.payrollBatch.deleteMany({
        where: { id: { in: createdBatchIds } },
      }).catch(() => {});
    }
    if (createdTimesheetIds.length > 0) {
      await prisma.payrollReadyRecord.deleteMany({
        where: { group_timesheet_id: { in: createdTimesheetIds } },
      }).catch(() => {});
      await prisma.groupTimesheetWorker.deleteMany({
        where: { group_timesheet_id: { in: createdTimesheetIds } },
      }).catch(() => {});
      await prisma.groupTimesheet.deleteMany({
        where: { id: { in: createdTimesheetIds } },
      }).catch(() => {});
    }
    if (testReq) {
      await prisma.manpowerRequirement.delete({ where: { id: testReq.id } }).catch(() => {});
    }
    if (testContract) {
      await prisma.contract.delete({ where: { id: testContract.id } }).catch(() => {});
    }
    if (testClient) {
      await prisma.client.delete({ where: { id: testClient.id } }).catch(() => {});
    }
    if (testWorker) {
      await prisma.worker.delete({ where: { id: testWorker.id } }).catch(() => {});
    }
    const userIds = [hrUser, financeUser, viewerUser, adminUser, sysAdminUser, mdUser]
      .filter(Boolean)
      .map((u) => u.id);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    if (createdExpenseAccountId) {
      await prisma.account.delete({ where: { id: createdExpenseAccountId } }).catch(() => {});
    }
    if (createdCashAccountId) {
      await prisma.account.delete({ where: { id: createdCashAccountId } }).catch(() => {});
    }
  });

  it("1. Creation (POST /api/payroll/batches) requires payroll.create — allows HR/Admins, rejects Finance Manager & Viewer with 403 before DB mutation", async () => {
    const tsForHr = await seedApprovedTimesheet("HR");
    const tsForAdmin = await seedApprovedTimesheet("ADM");
    const beforeCount = await prisma.payrollBatch.count();

    // Finance Manager has payroll.approve=true but payroll.create=false -> MUST be 403
    const finRes = await fetch(`${baseUrl}/batches`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ name: `FM Forbidden Create ${suffix}`, timesheetIds: [tsForHr.id] }),
    });
    if (finRes.ok) {
      const stray = await finRes.json().catch(() => null);
      if (stray?.id) createdBatchIds.push(stray.id);
    }
    expect(finRes.status).toBe(403);

    // Viewer has payroll.create=false -> MUST be 403
    const viewerRes = await fetch(`${baseUrl}/batches`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(viewerUser),
      },
      body: JSON.stringify({ name: `Viewer Forbidden Create ${suffix}`, timesheetIds: [tsForHr.id] }),
    });
    if (viewerRes.ok) {
      const stray = await viewerRes.json().catch(() => null);
      if (stray?.id) createdBatchIds.push(stray.id);
    }
    expect(viewerRes.status).toBe(403);

    // Zero new batches persisted and approved timesheet untouched by rejected callers
    expect(await prisma.payrollBatch.count()).toBe(beforeCount);
    expect((await prisma.groupTimesheet.findUnique({ where: { id: tsForHr.id } }))?.status).toBe("APPROVED");

    // HR / Payroll has payroll.create=true -> MUST succeed (200)
    const hrRes = await fetch(`${baseUrl}/batches`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ name: `HR Authorized Create ${suffix}`, timesheetIds: [tsForHr.id] }),
    });
    expect(hrRes.status).toBe(200);
    const hrBatch = await hrRes.json();
    createdBatchIds.push(hrBatch.id);
    expect(hrBatch.status).toBe("DRAFT");

    // Admin has payroll.create=true -> MUST succeed (200)
    const adminRes = await fetch(`${baseUrl}/batches`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(adminUser),
      },
      body: JSON.stringify({ name: `Admin Authorized Create ${suffix}`, timesheetIds: [tsForAdmin.id] }),
    });
    expect(adminRes.status).toBe(200);
    const adminBatch = await adminRes.json();
    createdBatchIds.push(adminBatch.id);
    expect(adminBatch.status).toBe("DRAFT");
  });

  it("2. HR / Payroll (edit=true, approve=false) is rejected with 403 on DRAFT->APPROVED, DRAFT->REJECTED, APPROVED->PAID, and APPROVED->DRAFT with zero DB mutation", async () => {
    const draftBatch = await seedDraftBatch(`HR Blocked Approval ${suffix}`);
    const beforeDraft = await snapshotPayrollDbState(draftBatch.id);

    // Attempt DRAFT -> APPROVED as HR / Payroll -> MUST return 403
    const approveRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(approveRes.status).toBe(403);

    // Attempt DRAFT -> REJECTED as HR / Payroll -> MUST return 403
    const rejectRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ status: "REJECTED" }),
    });
    expect(rejectRes.status).toBe(403);

    // Attempt DRAFT -> PAID as HR / Payroll -> MUST return 403 (authorization before transition)
    const directPaidRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(directPaidRes.status).toBe(403);

    // Verify batch status, payslips, journals, account balances, and audit logs are completely unchanged
    const afterDraft = await snapshotPayrollDbState(draftBatch.id);
    expect(afterDraft.batch?.status).toBe("DRAFT");
    expect(afterDraft.batch?.name).toBe(beforeDraft.batch?.name);
    expect(afterDraft.payslips).toEqual(beforeDraft.payslips);
    expect(afterDraft.journals).toEqual([]);
    expect(afterDraft.accounts).toEqual(beforeDraft.accounts);
    expect(afterDraft.auditLogs.length).toBe(beforeDraft.auditLogs.length);

    // Now have Finance Manager legitimately approve the batch to APPROVED
    const fmApproveRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(fmApproveRes.status).toBe(200);
    const afterFmApprove = await snapshotPayrollDbState(draftBatch.id);
    expect(afterFmApprove.batch?.status).toBe("APPROVED");

    // Attempt APPROVED -> PAID as HR / Payroll -> MUST return 403
    const hrPayRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(hrPayRes.status).toBe(403);

    // Attempt APPROVED -> DRAFT revert as HR / Payroll -> MUST return 403
    const hrRevertRes = await fetch(`${baseUrl}/batches/${draftBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ status: "DRAFT" }),
    });
    expect(hrRevertRes.status).toBe(403);

    // Verify APPROVED batch, payslips, journals, balances, and audit logs remain untouched
    const afterHrAttempts = await snapshotPayrollDbState(draftBatch.id);
    expect(afterHrAttempts.batch?.status).toBe("APPROVED");
    expect(afterHrAttempts.payslips.map((p) => p.status)).toEqual(["PENDING"]);
    expect(afterHrAttempts.journals).toEqual([]);
    expect(afterHrAttempts.accounts).toEqual(afterFmApprove.accounts);
    expect(afterHrAttempts.auditLogs.length).toBe(afterFmApprove.auditLogs.length);
  });

  it("3. Ordinary edits require payroll.edit — allows HR / Payroll on DRAFT, rejects Finance Manager (edit=false) and Viewer with 403", async () => {
    const batch = await seedDraftBatch(`Original Draft Name ${suffix}`);
    const before = await snapshotPayrollDbState(batch.id);

    // Finance Manager (approve=true, edit=false) attempting ordinary draft edit -> MUST return 403
    const fmEditRes = await fetch(`${baseUrl}/batches/${batch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ name: "Unauthorized FM Rename", status: "DRAFT" }),
    });
    expect(fmEditRes.status).toBe(403);

    // Finance Manager attempting to smuggle name change alongside APPROVED -> MUST return 403
    const fmSmuggleRes = await fetch(`${baseUrl}/batches/${batch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ name: "Smuggled Name Change", status: "APPROVED" }),
    });
    expect(fmSmuggleRes.status).toBe(403);

    // Viewer attempting ordinary edit or approval -> MUST return 403
    const viewerEditRes = await fetch(`${baseUrl}/batches/${batch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(viewerUser),
      },
      body: JSON.stringify({ name: "Viewer Rename" }),
    });
    expect(viewerEditRes.status).toBe(403);

    const viewerApproveRes = await fetch(`${baseUrl}/batches/${batch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(viewerUser),
      },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(viewerApproveRes.status).toBe(403);

    const afterRejected = await snapshotPayrollDbState(batch.id);
    expect(afterRejected.batch?.name).toBe(before.batch?.name);
    expect(afterRejected.batch?.status).toBe("DRAFT");
    expect(afterRejected.journals).toEqual([]);
    expect(afterRejected.auditLogs.length).toBe(before.auditLogs.length);

    // HR / Payroll performing ordinary edit on DRAFT batch -> MUST succeed (200)
    const hrEditRes = await fetch(`${baseUrl}/batches/${batch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(hrUser),
      },
      body: JSON.stringify({ name: `HR Updated Draft Name ${suffix}`, status: "DRAFT" }),
    });
    expect(hrEditRes.status).toBe(200);
    const updated = await hrEditRes.json();
    expect(updated.name).toBe(`HR Updated Draft Name ${suffix}`);
    expect(updated.status).toBe("DRAFT");
  });

  it("4. Authorized transitions (Finance Manager, Admin, System Admin, MD / Executive Director) preserve transition rules, GL posting, payslip updates, and audit logs", async () => {
    // 4a. Finance Manager: DRAFT -> PAID directly must still fail transition check with 400
    const fmBatch = await seedDraftBatch(`FM Valid Flow ${suffix}`);
    const invalidTransitionRes = await fetch(`${baseUrl}/batches/${fmBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(invalidTransitionRes.status).toBe(400);
    expect((await prisma.payrollBatch.findUnique({ where: { id: fmBatch.id } }))?.status).toBe("DRAFT");

    // 4b. Finance Manager: DRAFT -> APPROVED -> PAID succeeds cleanly
    const fmApprove = await fetch(`${baseUrl}/batches/${fmBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(financeUser),
      },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(fmApprove.status).toBe(200);

    const selfPay = await fetch(`${baseUrl}/batches/${fmBatch.id}`,{
      method:"PUT",headers:{"Content-Type":"application/json",Authorization:signAuthHeader(financeUser)},
      body:JSON.stringify({status:"PAID",paymentMethod:"WPS"}),
    });
    expect(selfPay.status).toBe(403);
    const fmPay = await fetch(`${baseUrl}/batches/${fmBatch.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: signAuthHeader(adminUser),
      },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(fmPay.status).toBe(200);

    const fmState = await snapshotPayrollDbState(fmBatch.id);
    expect(fmState.batch?.status).toBe("PAID");
    expect(fmState.payslips.every((p) => p.status === "PAID" && p.paymentMethod === "WPS")).toBe(true);
    expect(fmState.journals.length).toBe(1);
    expect(fmState.journals[0].totalDebit).toBe(4500);
    expect(fmState.journals[0].totalCredit).toBe(4500);
    expect(fmState.auditLogs.length).toBeGreaterThanOrEqual(2);

    // 4c. Administrator roles (Admin, System Admin, MD / Executive Director) can approve and pay batches
    for (const [label, user] of [
      ["Admin", adminUser],
      ["System Admin", sysAdminUser],
      ["MD", mdUser],
    ] as const) {
      const b = await seedDraftBatch(`${label} Flow ${suffix}`);
      const r1 = await fetch(`${baseUrl}/batches/${b.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(user),
        },
        body: JSON.stringify({ status: "APPROVED" }),
      });
      expect(r1.status).toBe(200);

      const r2 = await fetch(`${baseUrl}/batches/${b.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(financeUser),
        },
        body: JSON.stringify({ status: "PAID", paymentMethod: "CASH" }),
      });
      expect(r2.status).toBe(200);

      const st = await snapshotPayrollDbState(b.id);
      expect(st.batch?.status).toBe("PAID");
      expect(st.payslips.every((p) => p.status === "PAID" && p.paymentMethod === "CASH")).toBe(true);
      expect(st.journals.length).toBe(1);
      expect(st.auditLogs.length).toBeGreaterThanOrEqual(2);
    }
  });
});
