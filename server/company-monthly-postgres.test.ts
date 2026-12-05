import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import bcrypt from "bcryptjs";
import { totp } from "./services/mfa";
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
  const nativeUrl = process.env.NATIVE_TEST_POSTGRES_URL;
  if (nativeUrl) {
    const target = new URL(nativeUrl);
    if (target.protocol !== 'postgresql:' || !['127.0.0.1', 'localhost'].includes(target.hostname) || !target.pathname.startsWith('/gcm_native_concurrency_')) throw new Error('Native tests require an explicitly named disposable loopback database.');
    pg = { databaseUrl: nativeUrl, close: async () => {} };
  } else pg = await createDisposablePostgresServer();
  const migration = await runPrismaMigrateDeploy(pg.databaseUrl);
  // Native suites share an explicitly disposable database; another suite may have
  // already deployed the immutable migrations. Both Prisma success states are valid.
  expect(migration.stdout).toMatch(/All migrations have been successfully applied|No pending migrations/);
  const require = createRequire(import.meta.url);
  const { PrismaClient } = require(path.join(process.cwd(), "server/generated/prisma-postgres"));
  db = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
  await seedPayrollPolicyFixtures(db);
  for (const role of ["HR / Payroll", "Finance Manager", "Procurement Manager", "Admin", "Team Lead"]) users[role] = await db.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@monthlypg.invalid`, name: role, passwordHash: "not-a-login-password", isActive: true } });
  const script = `import express from 'express';
    const {authenticateToken}=await import('./server/utils.ts');
    const {AccountingAutomationService}=await import('./server/services/accounting-automation.service.ts');
    await AccountingAutomationService.ensureChartOfAccounts();
    const {default:router}=await import('./server/routes/payroll.ts');
    const {default:apiRouter}=await import('./server/routes/api/index.ts');
    const {default:proposals}=await import('./server/routes/proposals.ts');
    const {default:auth}=await import('./server/routes/auth.ts');
    const app=express(); app.use(express.json()); app.use("/auth",auth); app.use(authenticateToken); app.use(router); app.use(apiRouter); app.use("/proposals",proposals);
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
describe(process.env.NATIVE_TEST_POSTGRES_URL ? "Native PostgreSQL salary and procurement concurrency" : "Company salary and procurement lifecycle on embedded PostgreSQL TCP (not native production verification)", () => {
  async function reviewProposal(code: string) {
    const client = await db.client.create({ data: { code: code + '-C', name: 'Concurrent approval client' } });
    const rfq = await db.rfq.create({ data: { code: code + '-R', clientId: client.id, title: 'Concurrent enquiry', status: 'Accepted' } });
    return db.proposal.create({ data: { code, clientId: client.id, rfqId: rfq.id, title: 'Reviewed terms', value: 1000, status: 'PENDING_APPROVAL', approvals: { create: [{ approvalRole: 'Admin' }, { approvalRole: 'Team Lead' }] } } });
  }
  it('serializes distinct commercial decisions and reaches readiness after reviewing conflicts', async () => {
    const proposal = await reviewProposal('PG-APPROVAL-DISTINCT');
    const decisions = [{ role: 'Admin', approvalRole: 'Admin' }, { role: 'Team Lead', approvalRole: 'Team Lead' }];
    const results = await Promise.all(decisions.map(d => request(d.role, `/proposals/${proposal.id}/approve`, { status: 'Approved', approvalRole: d.approvalRole, expectedUpdatedAt: proposal.updatedAt.toISOString() })));
    expect(results.some(r => r.status === 200)).toBe(true);
    expect(results.every(r => [200, 409].includes(r.status))).toBe(true);
    for (let i = 0; i < results.length; i++) if (results[i].status === 409) {
      const fresh = await db.proposal.findUniqueOrThrow({ where: { id: proposal.id } });
      expect((await request(decisions[i].role, `/proposals/${proposal.id}/approve`, { status: 'Approved', approvalRole: decisions[i].approvalRole, expectedUpdatedAt: fresh.updatedAt.toISOString() })).status).toBe(200);
    }
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe('READY_FOR_SUBMISSION');
    const slots = await db.proposalApproval.findMany({ where: { proposalId: proposal.id } });
    expect(new Set(slots.map((s: any) => s.approvedBy)).size).toBe(2);
  }, 60000);
  it('prevents one administrator racing both commercial approval slots', async () => {
    const proposal = await reviewProposal('PG-APPROVAL-SAME');
    const results = await Promise.all(['Admin', 'Team Lead'].map(approvalRole => request('Admin', `/proposals/${proposal.id}/approve`, { status: 'Approved', approvalRole })));
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.every(r => [200, 403, 409].includes(r.status))).toBe(true);
    expect(await db.proposalApproval.count({ where: { proposalId: proposal.id, approvalStatus: 'Approved' } })).toBe(1);
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).not.toBe('READY_FOR_SUBMISSION');
  }, 60000);
  it('consumes an MFA challenge once across concurrent native database transactions',async()=>{
    const user=users['Finance Manager'],password='NativeMfaPassword#2026';
    await db.user.update({where:{id:user.id},data:{passwordHash:await bcrypt.hash(password,10)}});
    const headers={Authorization:`Bearer ${jwt.sign({id:user.id,email:user.email,role:user.role},secret)}`,'Content-Type':'application/json'};
    const setup:any=await(await fetch(url+'/auth/mfa/enroll',{method:'POST',headers,body:JSON.stringify({password})})).json();
    const counter=BigInt(Math.floor(Date.now()/30000));
    const enabled=await fetch(url+'/auth/mfa/confirm',{method:'POST',headers,body:JSON.stringify({code:totp(setup.secret,counter-1n)})});expect(enabled.status).toBe(200);
    const step:any=await(await fetch(url+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password})})).json();
    const attempts=await Promise.all([1,2].map(()=>fetch(url+'/auth/mfa/verify',{method:'POST',headers:{Authorization:`Bearer ${step.mfaToken}`,'Content-Type':'application/json'},body:JSON.stringify({code:totp(setup.secret,counter)})})));
    expect(attempts.map(r=>r.status).sort()).toEqual([200,401]);
    // Later salary tests use a different user fixture, not this MFA-enrolled session.
    const next=await db.user.create({data:{role:'Finance Manager',email:'finance-payroll@native.invalid',name:'Payroll Finance',passwordHash:'fixture',isActive:true}});users['Finance Manager']=next;
  },60000);
  it("serializes duplicate monthly claims, rejects and recompiles with durable provenance", async () => {
    const worker = await db.worker.create({ data: { ...gosiFixture(), code: "PG-MONTHLY-1", first_name: "Company", last_name: "Engineer", full_name: "Company Engineer", personnelDomain: "COMPANY_EMPLOYEE", base_salary: 6000, hireDate: new Date("2020-01-01") } });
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
    // Prove HR salary never created operational time for this company employee;
    // other native suites legitimately retain their own Manpower fixtures.
    expect(await db.groupTimesheet.count({where:{workers:{some:{worker_id:worker.id}}}})).toBe(0);
  }, 60000);

  it("serializes competing material approvals against the same stage without posting commitments as expenses", async () => {
    const project = await db.project.create({ data: { code: 'PG-BUDGET-P', title: 'Concurrent materials', status: 'ACTIVE' } });
    const milestone = await db.milestone.create({ data: { code: 'PG-BUDGET-M', projectId: project.id, name: 'Concurrent stage' } });
    const stage = await db.stage.create({ data: { code: 'PG-BUDGET-S', milestoneId: milestone.id, name: 'Material allocation', estMaterials: 1000 } });
    const requests = [];
    for (const code of ['PG-BUDGET-A', 'PG-BUDGET-B']) requests.push(await db.siteMaterialRequisition.create({ data: { code, projectId: project.id, stageId: stage.id, requestedBy: 'Independent site requester', status: 'PENDING_APPROVAL', items: { create: { description: 'Steel', quantity: 6, estimatedCost: 100 } } } }));
    const results = await Promise.all(requests.map(r => request('Procurement Manager', `/procurement/requisitions/${r.id}/approve`, {}, 'PATCH')));
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    expect(await db.siteMaterialRequisition.count({ where: { stageId: stage.id, status: 'APPROVED' } })).toBe(1);
    expect((await db.projectCost.aggregate({ where: { stageId: stage.id }, _sum: { estimatedCost: true, actualCost: true } }))._sum).toEqual({ estimatedCost: 600, actualCost: 0 });
    expect((await db.stage.findUniqueOrThrow({ where: { id: stage.id } })).actMaterials).toBe(0);
  }, 60000);
});
