import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "company-monthly-payroll-tests-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("company-monthly-payroll");
});
import express from "express";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import dashboardRouter from "./routes/dashboard";
import hrRouter from "./routes/hr-portal";
import payrollRouter from "./routes/payroll";
import { AccountingAutomationService } from "./services/accounting-automation.service";
let server: Server, url: string;
const users: Record<string, any> = {};
let seq = 0;
async function employee(data: any = {}) { return prisma.worker.create({ data: { ...gosiFixture(data.isSaudiNational ? "LEGACY" : "EXPAT"), code: `MONTHLY-${++seq}`, first_name: "Company", last_name: "Engineer", full_name: "Company Engineer", personnelDomain: "COMPANY_EMPLOYEE", employmentType: "EMPLOYEE", base_salary: 6000, housing_allowance: 1000, transportation_allowance: 300, hireDate: new Date("2020-01-01"), ...data } }); }
async function request(role: string, path: string, body?: any, method = "POST") {
  const user = users[role];
  return fetch(url + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, name: user.name, role }, JWT_SECRET)}` }, body: body ? JSON.stringify(body) : undefined });
}
async function reviewed(workerId: string, role = "HR / Payroll") {
  const response = await request(role, "/company-monthly/preview", { period: "2026-12", employeeIds: [workerId] });
  expect(response.status).toBe(200); return response.json() as Promise<any>;
}
const submission = (p: any) => ({ period: p.period, employeeIds: p.employeeIds, previewToken: p.previewToken, acknowledgeReview: true, reviewNote: "HR verified contractual monthly salary, leave and adjustments" });
beforeAll(async () => {
  await seedPayrollPolicyFixtures(prisma);
  await AccountingAutomationService.ensureChartOfAccounts();
  for (const role of ["HR / Payroll", "Finance Manager", "Manpower Manager", "Viewer", "Admin"]) users[role] = await prisma.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@monthly.invalid`, name: role, passwordHash: "not-a-password", isActive: true } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(payrollRouter); app.use("/hr", hrRouter); app.use("/dashboard", dashboardRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(r => server.close(() => r())); await prisma.$disconnect(); fixture.cleanup(); });
describe("Company monthly salaries independent of manpower", () => {
  it("denies manpower specialists and masked users; Finance can review but cannot prepare", async () => {
    for (const role of ["Viewer", "Manpower Manager"]) expect((await request(role, "/company-monthly/employees", undefined, "GET")).status).toBe(403);
    expect((await request("Finance Manager", "/company-monthly", {})).status).toBe(403);
    expect((await request("Finance Manager", "/sources", undefined, "GET")).status).toBe(200);

    expect((await request("Viewer", "/sources", undefined, "GET")).status).toBe(403);
  });
  it("compiles contractual monthly salary, due adjustments and loan installments without fabricated hours", async () => {
    const worker = await employee();
    const loan = await prisma.workerLoan.create({ data: { code: "MONTHLY-LOAN", workerId: worker.id, loanType: "LOAN", principalAmount: 500, remainingBalance: 500, monthlyInstallment: 250, status: "ACTIVE", issuedDate: new Date("2026-12-01") } });
    const futureLoan = await prisma.workerLoan.create({ data: { code: "MONTHLY-LOAN-NEXT", workerId: worker.id, loanType: "LOAN", principalAmount: 600, remainingBalance: 600, monthlyInstallment: 300, status: "ACTIVE", issuedDate: new Date("2027-01-01") } });
    for (const [type, value, date] of [["BONUS", 200, "2026-12-01"], ["DEDUCTION", 100, "2026-12-01"], ["BONUS", 999, "2027-01-01"]] as const) await prisma.payrollAdjustment.create({ data: { code: `ADJ-${type}-${value}`, workerId: worker.id, adjustmentType: type, amount: value, reason: "HR approved", effectiveDate: new Date(date) } });
    const p = await reviewed(worker.id); expect(p.rows[0].netSalary).toBe(7150);
    expect((await request("HR / Payroll", "/company-monthly", { ...submission(p), acknowledgeReview: false })).status).toBe(400);
    const result = await request("HR / Payroll", "/company-monthly", submission(p)); expect(result.status).toBe(201); const batch: any = await result.json();
    expect(batch.status).toBe("DRAFT"); expect(batch.totalAmount).toBe(7150);
    const slip = await prisma.payslip.findFirstOrThrow({ where: { batchId: batch.id } }); expect(slip.regularHours).toBe(0); expect(slip.basicSalary).toBe(6000); expect(slip.loanDeduction).toBe(250);
    expect(await prisma.groupTimesheet.count()).toBe(0);
    expect((await prisma.workerLoan.findUniqueOrThrow({ where: { id: loan.id } })).remainingBalance).toBe(250);
    expect((await prisma.workerLoan.findUniqueOrThrow({ where: { id: futureLoan.id } })).remainingBalance).toBe(600);
    expect((await prisma.payrollAdjustment.findFirstOrThrow({ where: { amount: 999 } })).status).toBe("PENDING");
    expect((await request("HR / Payroll", "/company-monthly", submission(p))).status).toBe(409);
    expect((await request("HR / Payroll", `/batches/${batch.id}`, { status: "APPROVED" }, "PUT")).status).toBe(403);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "PAID", paymentMethod: "WPS" }, "PUT")).status).toBe(409);
    expect((await request("Finance Manager", `/batches/${batch.id}/accrue`, {})).status).toBe(201);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "PAID", paymentMethod: "WPS" }, "PUT")).status).toBe(403);
    await prisma.worker.update({where:{id:slip.workerId},data:{iban:"SA0380000000608010167519"}});
    expect((await request("Admin", `/batches/${batch.id}`, { status:"PAID", paymentMethod:"WPS" }, "PUT")).status).toBe(409);
    const readReview = async () => {
      const batches = await (await request("Finance Manager", "/batches", undefined, "GET")).json();
      const current = batches.find((b:any)=>b.id===batch.id);
      expect(current.payslips[0].paymentIdentityHash).toBeUndefined();
      expect(current.paymentReviewVersion).toBeTruthy();
      return current.paymentReviewVersion;
    };
    const review = (paymentReviewVersion:string) => request("Finance Manager", `/batches/${batch.id}`, {status:"APPROVED",paymentReviewVersion}, "PUT");
    const old = await readReview();
    await prisma.worker.update({where:{id:slip.workerId},data:{full_name:"Updated name"}});
    expect((await review(old)).status).toBe(409);
    expect((await review(await readReview())).status).toBe(200);
    expect((await request("Admin", `/batches/${batch.id}`, { status: "PAID", paymentMethod: "WPS" }, "PUT")).status).toBe(200);
    expect((await prisma.payslip.findUniqueOrThrow({ where: { id: slip.id } })).status).toBe("PAID");
  });
  it("rejects non-company, unclassified, archived and stale salary selections", async () => {
    for (const data of [{ personnelDomain: "MANPOWER_WORKER" }, { personnelDomain: null }, { status: "ARCHIVED" }]) {
      const worker = await employee(data); expect((await request("HR / Payroll", "/company-monthly/preview", { period: "2026-12", employeeIds: [worker.id] })).status).toBe(400);
    }
    const worker = await employee(); const p = await reviewed(worker.id);
    await prisma.worker.update({ where: { id: worker.id }, data: { base_salary: 7000 } });
    expect((await request("HR / Payroll", "/company-monthly", submission(p))).status).toBe(409);
    expect(await prisma.companyPayrollSource.count({ where: { workerId: worker.id } })).toBe(0);
  });
  it("restores the exact loan and adjustments on rejection, releases the month and forbids reopening", async () => {
    const worker = await employee();
    const loan = await prisma.workerLoan.create({ data: { code: "REJECT-EXACT-LOAN", workerId: worker.id, loanType: "LOAN", principalAmount: 500, remainingBalance: 500, monthlyInstallment: 100, issuedDate: new Date("2026-12-01") } });
    const unrelated = await prisma.workerLoan.create({ data: { code: "UNRELATED-LOAN", workerId: worker.id, loanType: "LOAN", principalAmount: 900, remainingBalance: 700, recoveredAmount: 200, monthlyInstallment: 50, status: "PAUSED", issuedDate: new Date("2026-12-01") } });
    const p = await reviewed(worker.id); const batch: any = await (await request("HR / Payroll", "/company-monthly", submission(p))).json();
    expect((await prisma.workerLoan.findUniqueOrThrow({ where: { id: loan.id } })).remainingBalance).toBe(400);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "REJECTED" }, "PUT")).status).toBe(200);
    expect((await prisma.workerLoan.findUniqueOrThrow({ where: { id: loan.id } })).remainingBalance).toBe(500);
    expect((await prisma.workerLoan.findUniqueOrThrow({ where: { id: unrelated.id } })).recoveredAmount).toBe(200);
    expect((await prisma.companyPayrollSource.findFirstOrThrow({ where: { payrollBatchId: batch.id } })).activePeriod).toBeNull();
    expect((await request("HR / Payroll", `/batches/${batch.id}`, { status: "DRAFT" }, "PUT")).status).toBe(409);
    const retry = await reviewed(worker.id); expect((await request("HR / Payroll", "/company-monthly", submission(retry))).status).toBe(201);
  });
  it("prevents a preparer from self-approving even with administrator privileges", async () => {
    const worker = await employee(); const p = await reviewed(worker.id, "Admin"); const batch: any = await (await request("Admin", "/company-monthly", submission(p))).json();
    expect((await request("Admin", `/batches/${batch.id}`, { status: "APPROVED" }, "PUT")).status).toBe(403);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
  });
  it("allocates unpaid leave to each salary month and keeps normal paid leave inside monthly salary", async () => {
    const worker = await employee();
    const leaveResponse = await request("HR / Payroll", "/hr/leaves", { workerId: worker.id, leaveType: "UNPAID", startDate: "2026-12-31", endDate: "2027-01-01" });
    expect(leaveResponse.status).toBe(201); const leave: any = await leaveResponse.json();
    const approved = await request("HR / Payroll", `/hr/leaves/${leave.id}/review`, { status: "APPROVED" }, "PUT");
    expect(approved.status).toBe(200); const result: any = await approved.json();
    expect(result.payrollAdjustments.map((a: any) => a.effectiveDate.slice(0, 7))).toEqual(["2026-12", "2027-01"]);
    const stored = await prisma.payrollAdjustment.findMany({ where: { workerId: worker.id }, orderBy: { effectiveDate: "asc" } });
    expect(stored.map(a => a.amount)).toEqual([200, 200]);
    const december = await reviewed(worker.id); expect(december.rows[0].penaltyDeduction).toBe(200);
    const paidResponse = await request("HR / Payroll", "/hr/leaves", { workerId: worker.id, leaveType: "ANNUAL", startDate: "2026-12-10", endDate: "2026-12-11" });
    const paid: any = await paidResponse.json();
    const paidApproved: any = await (await request("HR / Payroll", `/hr/leaves/${paid.id}/review`, { status: "APPROVED" }, "PUT")).json();
    expect(paidApproved.payrollAdjustment).toBeNull();
    expect((await reviewed(worker.id)).rows[0].netSalary).toBe(7100);
  });
  it("prevents overlap between company monthly salary and historical hourly sources in both directions", async () => {
    const worker = await employee();
    const client = await prisma.client.create({ data: { code: "MONTHLY-OVERLAP-CLIENT", name: "Historical client" } });
    const contract = await prisma.contract.create({ data: { code: "MONTHLY-OVERLAP-CONTRACT", title: "Historical contract", clientId: client.id, value: 10000, status: "ACTIVE" } });
    const requirement = await prisma.manpowerRequirement.create({ data: { code: "MONTHLY-OVERLAP-REQ", client_id: client.id, contract_id: contract.id, request_title: "Historical requirement", request_date: new Date(), required_start_date: new Date(), requested_by: "Admin", status: "ACTIVE" } });
    const sheet = await prisma.groupTimesheet.create({ data: { code: "MONTHLY-OVERLAP-TS", manpower_requirement_id: requirement.id, client_id: client.id, contract_id: contract.id, period_start: new Date("2026-12-01"), period_end: new Date("2026-12-31"), status: "APPROVED", workers: { create: { worker_id: worker.id, approved_regular_hours: 160, approved_overtime_hours: 0 } } } });
    const blocked = await request("HR / Payroll", "/company-monthly/preview", { period: "2026-12", employeeIds: [worker.id] });
    expect(blocked.status).toBe(409); expect((await blocked.json() as any).code).toBe("OVERLAPPING_PAYROLL_SOURCE");
    await prisma.groupTimesheet.update({ where: { id: sheet.id }, data: { status: "DRAFT" } });
    const p = await reviewed(worker.id); expect((await request("HR / Payroll", "/company-monthly", submission(p))).status).toBe(201);
    await prisma.groupTimesheet.update({ where: { id: sheet.id }, data: { status: "APPROVED" } });
    const hourly = await request("HR / Payroll", "/batches", { timesheetIds: [sheet.id] });
    expect(hourly.status).toBe(400); const denial: any = await hourly.json();
    expect(denial.invalidTimesheets[0].reason).toBe("MONTHLY_SALARY_ALREADY_CLAIMED");
    expect((await prisma.groupTimesheet.findUniqueOrThrow({ where: { id: sheet.id } })).status).toBe("APPROVED");
  });
  it("puts HR classification and company salary approval into the correct action queues", async () => {
    const legacy = await employee({ personnelDomain: null });
    const hrQueue: any = await (await request("HR / Payroll", "/dashboard/tasks", undefined, "GET")).json();
    expect(hrQueue.tasks.some((t: any) => t.sourceRecordCode === legacy.code && t.route === "/hr/personnel-review")).toBe(true);
    const restricted: any = await (await request("Manpower Manager", "/dashboard/tasks", undefined, "GET")).json();
    expect(restricted.tasks.some((t: any) => t.sourceModule === "hr")).toBe(false);
    const worker = await employee(); const p = await reviewed(worker.id); const batch: any = await (await request("HR / Payroll", "/company-monthly", submission(p))).json();
    const financeQueue: any = await (await request("Finance Manager", "/dashboard/tasks", undefined, "GET")).json();
    expect(financeQueue.approvals.some((a: any) => a.id === batch.id && a.route === `/payroll/batches/${batch.id}`)).toBe(true);
    const ownQueue: any = await (await request("HR / Payroll", "/dashboard/tasks", undefined, "GET")).json();
    expect(ownQueue.approvals.some((a: any) => a.id === batch.id)).toBe(false);
  });
  it("blocks paid-leave double salary and competing requests for the same month", async () => {
    const worker = await employee();
    await prisma.payrollAdjustment.create({ data: { code: "MONTHLY-LEAVE", workerId: worker.id, adjustmentType: "LEAVE_SALARY", amount: 100, reason: "Review policy", effectiveDate: new Date("2026-12-01") } });
    const denied = await request("HR / Payroll", "/company-monthly/preview", { period: "2026-12", employeeIds: [worker.id] }); expect(denied.status).toBe(409); expect((await denied.json() as any).code).toBe("ADJUSTMENT_POLICY_REVIEW_REQUIRED");
    const concurrent = await employee(); const p = await reviewed(concurrent.id);
    const results = await Promise.all([request("HR / Payroll", "/company-monthly", submission(p)), request("HR / Payroll", "/company-monthly", submission(p))]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.companyPayrollSource.count({ where: { workerId: concurrent.id, activePeriod: "2026-12" } })).toBe(1);
  });

  it("requires explicit audited contract reconciliation and invalidates stale salary previews", async () => {
    const worker = await employee();
    const contract = await prisma.employeeContract.create({ data: { code: `COMP-${worker.code}`, workerId: worker.id, startDate: new Date('2026-01-01'), basicSalary: 7000, housingAllowance: 1000, transportAllowance: 300 } });
    const blocked = await request('HR / Payroll', '/company-monthly/preview', { period: '2026-12', employeeIds: [worker.id] });
    expect(blocked.status).toBe(409); expect((await blocked.json() as any).code).toBe('COMPENSATION_REVIEW_REQUIRED');
    const endpoint = `/hr/contracts/${contract.id}/apply-compensation`;
    const approval = { note: 'Reviewed signed employment terms', approvalReference: 'HR-DEC-2026-12', contractUpdatedAt: contract.updatedAt.toISOString() };
    expect((await request('Manpower Manager', endpoint, approval)).status).toBe(403);
    expect((await request('HR / Payroll', endpoint, {})).status).toBe(400);
    expect((await request('HR / Payroll', endpoint, { ...approval, contractUpdatedAt: 'stale' })).status).toBe(409);
    expect((await request('HR / Payroll', endpoint, approval)).status).toBe(200);
    const p = await reviewed(worker.id); expect(p.rows[0].basicSalary).toBe(7000); expect(p.rows[0].compensationSource.id).toBe(contract.id);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: contract.id, action: 'COMPENSATION_RECONCILED' } })).details).toContain('HR-DEC-2026-12');
    await prisma.employeeContract.update({ where: { id: contract.id }, data: { notes: 'Reviewed amendment', updatedAt: new Date(contract.updatedAt.getTime() + 1000) } });
    const stale = await request('HR / Payroll', '/company-monthly', submission(p)); expect(stale.status).toBe(409); expect((await stale.json() as any).code).toBe('SALARY_PREVIEW_STALE');
    await prisma.employeeContract.create({ data: { code: `COMP-OVERLAP-${worker.code}`, workerId: worker.id, startDate: new Date('2026-11-01'), basicSalary: 7000, housingAllowance: 1000, transportAllowance: 300 } });
    expect((await request('HR / Payroll', endpoint, approval)).status).toBe(409);
    expect((await request('HR / Payroll', '/company-monthly/preview', { period: '2026-12', employeeIds: [worker.id] })).status).toBe(409);
    const latestContract = await prisma.employeeContract.findUniqueOrThrow({ where: { id: contract.id } });
    const closure = { ...approval, contractUpdatedAt: latestContract.updatedAt.toISOString(), endDate: '2026-10-31' };
    expect((await request('Manpower Manager', `/hr/contracts/${contract.id}/close`, closure)).status).toBe(403);
    expect((await request('HR / Payroll', `/hr/contracts/${contract.id}/close`, { ...closure, endDate: '2026-02-31' })).status).toBe(400);
    expect((await request('HR / Payroll', `/hr/contracts/${contract.id}/close`, closure)).status).toBe(200);
    expect((await request('HR / Payroll', `/hr/contracts/${contract.id}/close`, closure)).status).toBe(409);
    expect((await reviewed(worker.id)).rows[0].basicSalary).toBe(7000);
    expect((await request('HR / Payroll', '/hr/contracts', { workerId: worker.id, startDate: '2026-12-01', basicSalary: 8000 })).status).toBe(409);
  });
  it("resolves paid-leave duplication or approved encashment with evidence and rejects replay or payroll claims", async () => {
    const worker = await employee();
    const make = (suffix: string) => prisma.payrollAdjustment.create({ data: { code: `LEAVE-${worker.code}-${suffix}`, workerId: worker.id, adjustmentType: 'LEAVE_SALARY', amount: 100, reason: 'Leave review', effectiveDate: new Date('2026-12-01') } });
    const regular = await make('REGULAR'); const reference = { note: 'Annual leave salary continues in monthly payroll', approvalReference: 'HR-LEAVE-100' };
    const endpoint = `/hr/adjustments/${regular.id}/resolve`;
    expect((await request('Manpower Manager', endpoint, { ...reference, decision: 'REGULAR_PAID_LEAVE' })).status).toBe(403);
    expect((await request('HR / Payroll', endpoint, { decision: 'REGULAR_PAID_LEAVE' })).status).toBe(400);
    expect((await request('HR / Payroll', endpoint, { ...reference, decision: 'REGULAR_PAID_LEAVE' })).status).toBe(200);
    expect((await reviewed(worker.id)).rows[0].leaveSalary).toBe(0);
    expect((await request('HR / Payroll', endpoint, { ...reference, decision: 'APPROVED_ENCASHMENT' })).status).toBe(409);
    const encashment = await make('ENCASH');
    expect((await request('HR / Payroll', `/hr/adjustments/${encashment.id}/resolve`, { ...reference, decision: 'APPROVED_ENCASHMENT' })).status).toBe(200);
    const p = await reviewed(worker.id); expect(p.rows[0].leaveSalary).toBe(100);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: encashment.id, action: 'RESOLVE' } })).details).toContain('LEAVE_SALARY');
    expect((await request('HR / Payroll', '/company-monthly', submission(p))).status).toBe(201);
    expect((await request('HR / Payroll', `/hr/adjustments/${encashment.id}/resolve`, { ...reference, decision: 'REGULAR_PAID_LEAVE' })).status).toBe(409);
  });

});
