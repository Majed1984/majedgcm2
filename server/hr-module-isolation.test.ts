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
let own: any, other: any, pending: any;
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
  own = await prisma.worker.create({ data: { code: "HR-OWN", first_name: "Own", last_name: "Employee", full_name: "Own Employee", userId: users.Viewer.id, base_salary: 4100, annualLeaveBalance: 21 } });
  // Matching an account email must not grant ownership of another/unlinked dossier.
  other = await prisma.worker.create({ data: { code: "HR-OTHER", first_name: "Other", last_name: "Employee", full_name: "Other Employee", email: users.Supervisor.email, base_salary: 9200, annualLeaveBalance: 21 } });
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
  it("revokes a portal link and rejects existing tokens immediately", async () => {
    expect((await request("Viewer", "/portal/revoke-account", "POST", { workerId: own.id })).status).toBe(403);
    expect((await request("HR / Payroll", "/portal/revoke-account", "POST", { workerId: own.id })).status).toBe(200);
    expect((await prisma.worker.findUniqueOrThrow({ where: { id: own.id } })).userId).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.Viewer.id } })).isActive).toBe(false);
    expect((await request("Viewer", "/portal/me")).status).toBe(401);
  });
});
