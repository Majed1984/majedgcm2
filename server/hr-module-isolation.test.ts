import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "hr-isolation-suite-secret-2026-at-least-32-characters";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("hr-module-isolation");
});
import express from "express";
import type { Server } from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import hrRouter from "./routes/hr-portal";

let server: Server;
let url: string;
const users: Record<string, any> = {};
let own: any, other: any, pending: any, manpower: any, legacy: any;
async function request(role: string, path: string, method = "GET", body?: any) {
  const user = users[role];
  return fetch(`${url}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET)}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}
beforeAll(async () => {
  for (const role of ["Viewer", "Supervisor", "Manpower Manager", "HR / Payroll", "Finance Manager", "Admin"]) {
    users[role] = await prisma.user.create({ data: { email: `${role.replace(/\W/g, "")}@hr.invalid`, name: role, role, passwordHash: "not-a-login-password", isActive: true } });
  }
  own = await prisma.worker.create({ data: { code: "HR-OWN", personnelDomain: "COMPANY_EMPLOYEE", first_name: "Own", last_name: "Employee", full_name: "Own Employee", userId: users.Viewer.id, base_salary: 4100, annualLeaveBalance: 21 } });
  // Matching an account email must not grant ownership of another/unlinked dossier.
  other = await prisma.worker.create({ data: { code: "HR-OTHER", personnelDomain: "COMPANY_EMPLOYEE", first_name: "Other", last_name: "Employee", full_name: "Other Employee", email: users.Supervisor.email, base_salary: 9200, annualLeaveBalance: 21 } });
  manpower = await prisma.worker.create({ data: { code: "MP-ONLY", first_name: "Hourly", last_name: "Worker", full_name: "Hourly Worker", personnelDomain: "MANPOWER_WORKER", employmentType: "FREELANCER", base_salary: 9800 } });
  legacy = await prisma.worker.create({ data: { code: "LEGACY-REVIEW", first_name: "Legacy", last_name: "Unclassified", full_name: "Legacy Unclassified", base_salary: 7700 } });
  pending = await prisma.leaveRequest.create({ data: { code: "HR-OTHER-LEAVE", workerId: other.id, leaveType: "ANNUAL", startDate: new Date("2027-02-01"), endDate: new Date("2027-02-02"), days: 2, paidSalary: 600 } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use("/api/hr", hrRouter);
  await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  url = `http://127.0.0.1:${(server.address() as any).port}/api/hr`;
});
afterAll(async () => { if (server) await new Promise<void>((resolve) => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });

describe("Independent HR module and employee identity boundaries", () => {
  it("shows an employee their own salary dossier but never another worker", async () => {
    const me = await request("Viewer", "/portal/me"); expect(me.status).toBe(200);
    const payload: any = await me.json(); expect(payload.worker.id).toBe(own.id); expect(Number(payload.worker.base_salary)).toBe(4100);
    expect((await request("Viewer", `/portal/me?workerId=${other.id}`)).status).toBe(403);
    const unlinked: any = await (await request("Supervisor", "/portal/me")).json(); expect(unlinked.linked).toBe(false);
  });
  it("keeps leave lists and submissions scoped to the explicit employee link", async () => {
    expect(await (await request("Viewer", "/leaves")).json()).toEqual([]);
    expect(await (await request("Supervisor", "/leaves")).json()).toEqual([]);
    expect((await request("Viewer", "/leaves", "POST", { workerId: other.id, startDate: "2027-03-01", endDate: "2027-03-02" })).status).toBe(403);
    const created = await request("Viewer", "/leaves", "POST", { startDate: "2027-03-01", endDate: "2027-03-02" });
    expect(created.status).toBe(201); expect((await created.json() as any).workerId).toBe(own.id);
    expect((await (await request("Viewer", "/leaves")).json() as any[]).map(x => x.workerId)).toEqual([own.id]);
  });
  it("denies manpower managers HR approval, contracts and statutory data", async () => {
    for (const path of ["/workers", "/contracts", "/loans", "/adjustments", "/gosi-report", "/gosi-report/csv", `/eosb/${other.id}`]) expect((await request("Manpower Manager", path)).status, path).toBe(403);
    expect((await request("Supervisor", "/workers")).status).toBe(403);
    expect((await request("Supervisor", "/contracts")).status).toBe(403);
    expect((await request("Manpower Manager", `/leaves/${pending.id}/review`, "PUT", { status: "APPROVED" })).status).toBe(403);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING");
  });
  it("lets HR review leave once and keeps finance statutory access independent", async () => {
    expect((await request("Finance Manager", "/workers")).status).toBe(200);
    expect((await request("Finance Manager", "/gosi-report")).status).toBe(200);
    expect((await request("Finance Manager", "/contracts")).status).toBe(403);
    const approved = await request("HR / Payroll", `/leaves/${pending.id}/review`, "PUT", { status: "APPROVED" }); expect(approved.status).toBe(200);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: other.id } })).annualLeaveBalance).toBe(19);
    expect((await request("HR / Payroll", `/leaves/${pending.id}/review`, "PUT", { status: "APPROVED" })).status).toBe(409);
  });
  it("blocks overlapping leave at intake and legacy approval without duplicate balance or deduction effects", async () => {
    const worker = await prisma.worker.create({ data: { code: 'LEAVE-OVERLAP', first_name: 'Leave', last_name: 'Fixture', full_name: 'Leave Fixture', personnelDomain: 'COMPANY_EMPLOYEE', base_salary: 6000, annualLeaveBalance: 21 } });
    const body = { workerId: worker.id, startDate: '2027-05-01', endDate: '2027-05-01', leaveType: 'ANNUAL' };
    const first = await request('HR / Payroll', '/leaves', 'POST', body); expect(first.status).toBe(201);
    const firstLeave: any = await first.json();
    expect((await request('HR / Payroll', '/leaves', 'POST', { ...body, startDate: '2027-05-01T12:00:00Z', endDate: '2027-05-02', leaveType: 'UNPAID' })).status).toBe(409);
    expect((await request('HR / Payroll', `/leaves/${firstLeave.id}/review`, 'PUT', { status: 'REJECTED' })).status).toBe(200);
    const replacement = await request('HR / Payroll', '/leaves', 'POST', body); expect(replacement.status).toBe(201);
    const replacementLeave: any = await replacement.json();
    expect((await request('HR / Payroll', `/leaves/${replacementLeave.id}/review`, 'PUT', { status: 'APPROVED' })).status).toBe(200);
    const legacy = await prisma.leaveRequest.create({ data: { code: 'LEAVE-OVERLAP-LEGACY', workerId: worker.id, leaveType: 'UNPAID', startDate: new Date('2027-05-01T16:00:00Z'), endDate: new Date('2027-05-01T18:00:00Z'), days: 1, paidSalary: 0 } });
    expect((await request('HR / Payroll', `/leaves/${legacy.id}/review`, 'PUT', { status: 'APPROVED' })).status).toBe(409);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: worker.id } })).annualLeaveBalance).toBe(20);
    expect(await prisma.payrollAdjustment.count({ where: { workerId: worker.id } })).toBe(0);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('PENDING');
    expect((await request('HR / Payroll', '/leaves', 'POST', { ...body, startDate: '2027-05-02', endDate: '2027-05-02' })).status).toBe(201);
  });
  it("requires an explicit provisioning password and prevents elevated portal roles", async () => {
    expect((await request("HR / Payroll", "/portal/provision-account", "POST", { workerId: other.id, email: "new@hr.invalid" })).status).toBe(400);
    expect((await request("Admin", "/portal/provision-account", "POST", { workerId: other.id, email: "new@hr.invalid", password: "Secure-Hr-Test-2026", portalRole: "Admin" })).status).toBe(403);
  });
  it("provisions a low-privilege employee identity with a hashed explicit password", async () => {
    const response = await request("HR / Payroll", "/portal/provision-account", "POST", {
      workerId: other.id, email: "provisioned@hr.invalid", password: "Secure-Hr-Test-2026", portalRole: "Viewer",
    });
    expect(response.status).toBe(201);
    const payload: any = await response.json();
    expect(payload.user.role).toBe("Viewer"); expect(payload.user.passwordHash).toBeUndefined();
    expect(payload.worker.userId).toBe(payload.user.id);
    const created = await prisma.user.findUniqueOrThrow({ where: { id: payload.user.id } });
    expect(created.passwordHash).not.toBe("Secure-Hr-Test-2026");
    expect((await request("HR / Payroll", "/portal/provision-account", "POST", {
      workerId: other.id, email: "another@hr.invalid", password: "Secure-Hr-Test-2026",
    })).status).toBe(409);
  });
  it("separates company registries, review queues and direct HR actions from manpower", async () => {
    const employees: any[] = await (await request("HR / Payroll", "/employees")).json();
    expect(employees.map(x => x.id)).toContain(own.id);
    expect(employees.map(x => x.id)).not.toContain(manpower.id);
    expect(employees.map(x => x.id)).not.toContain(legacy.id);
    const picker: any[] = await (await request("Finance Manager", "/workers")).json();
    expect(picker.map(x => x.id)).not.toContain(manpower.id);
    expect(picker.map(x => x.id)).not.toContain(legacy.id);
    expect((await request("Viewer", "/employees")).status).toBe(403);
    for (const worker of [manpower, legacy]) {
      expect((await request("HR / Payroll", `/employees/${worker.id}`, "PATCH", { job_title: "Engineer" })).status).toBe(404);
      expect((await request("HR / Payroll", `/employees/${worker.id}`, "DELETE")).status).toBe(404);
      expect((await request("HR / Payroll", `/portal/me?workerId=${worker.id}`)).status).toBe(200);
      expect((await (await request("HR / Payroll", `/portal/me?workerId=${worker.id}`)).json() as any).linked).toBe(false);
      expect((await request("HR / Payroll", "/leaves", "POST", { workerId: worker.id, startDate: "2027-03-01", endDate: "2027-03-02" })).status).toBe(404);
      expect((await request("HR / Payroll", "/contracts", "POST", { workerId: worker.id, basicSalary: 1000, startDate: "2027-01-01" })).status).toBe(404);
      expect((await request("HR / Payroll", "/portal/provision-account", "POST", { workerId: worker.id, email: "blocked@hr.invalid", password: "ExplicitPass2026" })).status).toBe(404);
    }
  });
  it("discloses incomplete statutory totals and blocks export until HR review is complete", async () => {
    const report: any = await (await request("HR / Payroll", "/gosi-report")).json();
    expect(report.summary.personnelDomain).toBe("COMPANY_EMPLOYEE");
    expect(report.summary.classificationReviewRequired).toBe(true);
    expect(report.summary.unclassifiedPersonnelCount).toBeGreaterThan(0);
    const exported = await request("HR / Payroll", "/gosi-report/csv");
    expect(exported.status).toBe(409);
    expect((await exported.json() as any).code).toBe("PERSONNEL_REVIEW_REQUIRED");
  });
  it("registers, edits and archives an employee without deleting HR history", async () => {
    const createdResponse = await request("HR / Payroll", "/employees", "POST", { first_name: "Company", last_name: "Engineer", job_title: "Site Engineer", base_salary: 6200, annualLeaveBalance: 24 });
    expect(createdResponse.status).toBe(201);
    const employee: any = await createdResponse.json();
    expect(employee.personnelDomain).toBe("COMPANY_EMPLOYEE"); expect(employee.employmentType).toBe("EMPLOYEE"); expect(employee.billing_eligibility).toBe(false);
    expect((await request("HR / Payroll", `/employees/${employee.id}`, "PATCH", { personnelDomain: "MANPOWER_WORKER" })).status).toBe(400);
    const updated: any = await (await request("HR / Payroll", `/employees/${employee.id}`, "PATCH", { job_title: "Senior Engineer", base_salary: 6800 })).json();
    expect(updated.job_title).toBe("Senior Engineer"); expect(Number(updated.base_salary)).toBe(6800);
    const historical = await prisma.leaveRequest.create({ data: { code: "ARCHIVE-HISTORY", workerId: employee.id, leaveType: "ANNUAL", startDate: new Date("2026-01-01"), endDate: new Date("2026-01-01"), days: 1, paidSalary: 200, status: "APPROVED" } });
    expect((await request("HR / Payroll", `/employees/${employee.id}`, "DELETE")).status).toBe(200);
    const stored = await prisma.worker.findUniqueOrThrow({ where: { id: employee.id } });
    expect(stored.status).toBe("ARCHIVED"); expect(stored.payroll_eligibility).toBe(false);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: historical.id } })).workerId).toBe(employee.id);
    expect((await request("HR / Payroll", "/leaves", "POST", { workerId: employee.id, startDate: "2027-03-01", endDate: "2027-03-02" })).status).toBe(409);
    expect((await prisma.auditLog.count({ where: { entityId: employee.id } }))).toBeGreaterThanOrEqual(3);
  });
  it("archives a linked employee and invalidates the portal's existing token", async () => {
    const employee: any = await (await request("HR / Payroll", "/employees", "POST", { first_name: "Departing", last_name: "Employee" })).json();
    const provisioned = await request("HR / Payroll", "/portal/provision-account", "POST", { workerId: employee.id, email: "departing@hr.invalid", password: "Explicit-Departure-2026", portalRole: "Viewer" });
    expect(provisioned.status).toBe(201); const account: any = (await provisioned.json() as any).user;
    const token = jwt.sign({ id: account.id, email: account.email, role: account.role }, JWT_SECRET);
    expect((await fetch(url + "/portal/me", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await request("HR / Payroll", `/employees/${employee.id}`, "DELETE")).status).toBe(200);
    expect((await fetch(url + "/portal/me", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: account.id } })).isActive).toBe(false);
  });
  it("does not disable privileged accounts when an employee archive is requested", async () => {
    const employee = await prisma.worker.create({ data: { code: "HR-PRIVILEGED-LINK", first_name: "Admin", last_name: "Employee", full_name: "Admin Employee", personnelDomain: "COMPANY_EMPLOYEE", userId: users.Admin.id } });
    expect((await request("HR / Payroll", `/employees/${employee.id}`, "DELETE")).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.Admin.id } })).isActive).toBe(true);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: employee.id } })).status).toBe("ACTIVE");
  });
  it("requires a reasoned HR review before classifying legacy records and never infers from employmentType", async () => {
    const review: any[] = await (await request("HR / Payroll", "/personnel-review")).json();
    expect(review.map(x => x.id)).toContain(legacy.id);
    expect((await request("Viewer", `/personnel-review/${legacy.id}/classify`, "POST", { personnelDomain: "COMPANY_EMPLOYEE", reason: "Company record verified" })).status).toBe(403);
    expect((await request("HR / Payroll", `/personnel-review/${legacy.id}/classify`, "POST", { personnelDomain: "COMPANY_EMPLOYEE" })).status).toBe(400);
    expect((await request("HR / Payroll", `/personnel-review/${legacy.id}/classify`, "POST", { personnelDomain: "INVALID", reason: "Review" })).status).toBe(400);
    const before = await prisma.worker.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(before.personnelDomain).toBeNull(); expect(before.employmentType).toBe("EMPLOYEE");
    const response = await request("HR / Payroll", `/personnel-review/${legacy.id}/classify`, "POST", { personnelDomain: "MANPOWER_WORKER", reason: "HR verified hourly contractor agreement" });
    expect(response.status).toBe(200);
    const after: any = await response.json(); expect(after.personnelDomain).toBe("MANPOWER_WORKER");
    expect(after.employmentType).toBe(before.employmentType); expect(Number(after.base_salary)).toBe(Number(before.base_salary));
    expect((await request("HR / Payroll", `/personnel-review/${legacy.id}/classify`, "POST", { personnelDomain: "COMPANY_EMPLOYEE", reason: "Change again" })).status).toBe(409);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: legacy.id } });
    expect(audit.details).toContain("HR verified hourly contractor agreement");
  });
  it("blocks classification when active obligations would cross registries", async () => {
    const record = await prisma.worker.create({ data: { code: "LEGACY-ACTIVE-HR", first_name: "Legacy", last_name: "Loan", full_name: "Legacy Loan" } });
    await prisma.workerLoan.create({ data: { code: "LEGACY-LOAN", workerId: record.id, loanType: "LOAN", principalAmount: 100, monthlyInstallment: 10, remainingBalance: 100, status: "ACTIVE" } });
    expect((await request("HR / Payroll", `/personnel-review/${record.id}/classify`, "POST", { personnelDomain: "MANPOWER_WORKER", reason: "Reviewed" })).status).toBe(409);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: record.id } })).personnelDomain).toBeNull();
    const record2 = await prisma.worker.create({ data: { code: "LEGACY-ACTIVE-MP", first_name: "Legacy", last_name: "Assigned", full_name: "Legacy Assigned" } });
    await prisma.workerAssignment.create({ data: { code: "LEGACY-ASSIGN", worker_id: record2.id, status: "ACTIVE", start_date: new Date() } });
    expect((await request("HR / Payroll", `/personnel-review/${record2.id}/classify`, "POST", { personnelDomain: "COMPANY_EMPLOYEE", reason: "Reviewed" })).status).toBe(409);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: record2.id } })).personnelDomain).toBeNull();
  });
  it("revokes a portal link and rejects existing tokens immediately", async () => {
    expect((await request("Viewer", "/portal/revoke-account", "POST", { workerId: own.id })).status).toBe(403);
    expect((await request("HR / Payroll", "/portal/revoke-account", "POST", { workerId: own.id })).status).toBe(200);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: own.id } })).userId).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.Viewer.id } })).isActive).toBe(false);
    expect((await request("Viewer", "/portal/me")).status).toBe(401);
  });
});

it("recomputes tiered sick pay at approval and allocates deductions once per month", async () => {
  const employee = await prisma.worker.create({ data: {
    code:"HR-TIERS", personnelDomain:"COMPANY_EMPLOYEE", first_name:"Sick", last_name:"Pay",
    full_name:"Sick Pay", base_salary:3000, employmentType:"EMPLOYEE", status:"ACTIVE"
  } });
  const config = JSON.stringify({ payrollTieredSickLeaveEnabled:true, payrollSickPeriodStart:"2027-01-01", payrollSickPeriodEnd:"2027-12-31" });
  await prisma.systemSetting.upsert({where:{key:"global_settings"},create:{key:"global_settings",value:config},update:{value:config}});
  const submit = async (startDate:string,endDate:string) => {
    const result = await request("HR / Payroll","/leaves","POST",{workerId:employee.id,leaveType:"SICK",startDate,endDate});
    expect(result.status).toBe(201);
    return (await result.json() as any).id;
  };
  const approve = (id:string) => request("HR / Payroll", `/leaves/${id}/review`, "PUT", {status:"APPROVED"});
  const first = await submit("2027-01-01","2027-01-30");
  const second = await submit("2027-01-31","2027-02-02");
  expect((await approve(first)).status).toBe(200);
  expect((await approve(second)).status).toBe(200);
  expect((await approve(second)).status).toBe(409);
  expect((await prisma.leaveRequest.findUniqueOrThrow({where:{id:second}})).paidSalary).toBe(225);
  const amounts = await prisma.payrollAdjustment.findMany({where:{workerId:employee.id,adjustmentType:"DEDUCTION"},orderBy:{effectiveDate:"asc"}});
  expect(amounts.map(a=>a.amount)).toEqual([25,50]);
});
