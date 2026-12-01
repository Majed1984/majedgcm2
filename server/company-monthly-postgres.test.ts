import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import { createDisposablePostgresServer, runPrismaMigrateDeploy } from "./lib/pglite-tcp-server";
let pg: any, db: any, proc: ChildProcess, url: string;
const secret = "company-monthly-embedded-pg-integration-secret-2026";
const users: Record<string, any> = {};
async function request(role: string, endpoint: string, body: any, method = "POST") {
  const u = users[role];
  return fetch(url + endpoint, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role }, secret)}` }, body: JSON.stringify(body) });
}
beforeAll(async () => {
  pg = await createDisposablePostgresServer();
  const migration = await runPrismaMigrateDeploy(pg.databaseUrl);
  expect(migration.stdout).toContain("All migrations have been successfully applied");
  const require = createRequire(import.meta.url);
  const { PrismaClient } = require(path.join(process.cwd(), "server/generated/prisma-postgres"));
  db = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
  for (const role of ["HR / Payroll", "Finance Manager"]) users[role] = await db.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@monthlypg.invalid`, name: role, passwordHash: "not-a-login-password", isActive: true } });
  const script = `import express from 'express';
    const {authenticateToken}=await import('./server/utils.ts');
    const {AccountingAutomationService}=await import('./server/services/accounting-automation.service.ts');
    await AccountingAutomationService.ensureChartOfAccounts();
    const {default:router}=await import('./server/routes/payroll.ts');
    const app=express(); app.use(express.json()); app.use(authenticateToken); app.use(router);
    const server=app.listen(0,'127.0.0.1',()=>console.log('MONTHLY_URL=http://127.0.0.1:'+server.address().port));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`;
  let logs = "";
  proc = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: pg.databaseUrl, JWT_SECRET: secret }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Salary API startup timeout: " + logs)), 20000);
    proc.stdout!.on("data", chunk => { logs += chunk.toString(); const match = logs.match(/MONTHLY_URL=(http:\/\/127\.0\.0\.1:\d+)/); if (match) { url = match[1]; clearTimeout(timeout); resolve(); } });
    proc.stderr!.on("data", chunk => { logs += chunk.toString(); });
    proc.once("exit", code => { clearTimeout(timeout); if (!url) reject(new Error("Salary API exited " + code + ": " + logs)); });
  });
}, 60000);
afterAll(async () => {
  if (proc && proc.exitCode === null) { const closed = new Promise<void>(r => proc.once("exit", () => r())); proc.kill("SIGTERM"); await Promise.race([closed, new Promise<void>(r => setTimeout(() => { proc.kill("SIGKILL"); r(); }, 3000))]); }
  if (db) await db.$disconnect(); if (pg) await pg.close();
});
describe("Company salary lifecycle on embedded PostgreSQL TCP (not native production verification)", () => {
  it("serializes duplicate monthly claims, rejects and recompiles with durable provenance", async () => {
    const worker = await db.worker.create({ data: { code: "PG-MONTHLY-1", first_name: "Company", last_name: "Engineer", full_name: "Company Engineer", personnelDomain: "COMPANY_EMPLOYEE", base_salary: 6000, hireDate: new Date("2020-01-01") } });
    const input = { period: "2026-12", employeeIds: [worker.id] };
    const p: any = await (await request("HR / Payroll", "/company-monthly/preview", input)).json();
    const body = { ...input, previewToken: p.previewToken, acknowledgeReview: true, reviewNote: "HR reviewed full monthly salary and adjustments" };
    const responses = await Promise.all([request("HR / Payroll", "/company-monthly", body), request("HR / Payroll", "/company-monthly", body)]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    const batch: any = await responses.find(r => r.status === 201)!.json();
    expect(await db.companyPayrollSource.count({ where: { workerId: worker.id, activePeriod: "2026-12" } })).toBe(1);
    expect((await request("Finance Manager", `/batches/${batch.id}`, { status: "REJECTED" }, "PUT")).status).toBe(200);
    const refreshed: any = await (await request("HR / Payroll", "/company-monthly/preview", input)).json();
    const replacement = await request("HR / Payroll", "/company-monthly", { ...body, previewToken: refreshed.previewToken });
    expect(replacement.status).toBe(201); const next: any = await replacement.json();
    expect((await request("Finance Manager", `/batches/${next.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
    expect((await request("Finance Manager", `/batches/${next.id}/accrue`, {})).status).toBe(201);
    expect((await request("Finance Manager", `/batches/${next.id}`, { status: "PAID", paymentMethod: "WPS" }, "PUT")).status).toBe(200);
    expect((await db.payrollBatch.findUnique({ where: { id: next.id } })).paymentJournalEntryId).toBeTruthy();
    expect(await db.companyPayrollSource.count({ where: { workerId: worker.id } })).toBe(2);
    expect(await db.groupTimesheet.count()).toBe(0);
  }, 60000);
});
