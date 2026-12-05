import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { createDisposablePostgresServer, runPrismaMigrateDeploy } from "./lib/pglite-tcp-server";
let pg: any, db: any, proc: ChildProcess, url: string;
const secret = "project-controls-postgres-integration-secret-2026";
const users: Record<string, any> = {};
async function request(role: string, endpoint: string, body?: any, method = "POST", key?: string) {
  const u = users[role];
  return fetch(url + endpoint, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role }, secret)}`, ...(key ? { "Idempotency-Key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
beforeAll(async () => {
  const nativeUrl = process.env.NATIVE_TEST_POSTGRES_URL;
  if(nativeUrl) { const t = new URL(nativeUrl); if(t.protocol !== 'postgresql:' || !['127.0.0.1', 'localhost'].includes(t.hostname) || !t.pathname.startsWith('/gcm_native_concurrency_')) throw new Error('Explicit disposable native loopback database required.'); pg = { databaseUrl: nativeUrl, close: async () => { } }; } else pg = await createDisposablePostgresServer();
  expect((await runPrismaMigrateDeploy(pg.databaseUrl)).stdout).toMatch(/All migrations have been successfully applied|No pending migrations/);
  const require = createRequire(import.meta.url); const { PrismaClient } = require(path.join(process.cwd(), "server/generated/prisma-postgres")); db = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
  for(const role of ["Project Manager", "Admin", "Finance Manager", "Manpower Manager"]) users[role] = await db.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@controlpg.invalid`, name: role, passwordHash: "not-a-login-password", isActive: true } });
  const script = `import express from 'express';
    const {authenticateToken}=await import('./server/utils.ts');
    const {default:api}=await import('./server/routes/api/index.ts');const {default:manpower}=await import('./server/routes/manpower.ts');
    const {default:projects}=await import('./server/routes/projects.ts');
    const {default:stages}=await import('./server/routes/stages.ts');const {default:fleet}=await import('./server/routes/fleet.ts');
    const app=express(); app.use(express.json()); app.use(authenticateToken); app.use(api); app.use('/manpower',manpower); app.use('/projects',projects); app.use('/stages',stages);app.use('/fleet',fleet);
    const server=app.listen(0,'127.0.0.1',()=>console.log('REQUEST_URL=http://127.0.0.1:'+server.address().port));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`;
  let logs = "";
  proc = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: pg.databaseUrl, JWT_SECRET: secret }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Resource API startup timeout: " + logs)), 20000);
    proc.stdout!.on("data", chunk => { logs += chunk.toString(); const match = logs.match(/REQUEST_URL=(http:\/\/127\.0\.0\.1:\d+)/); if(match) { url = match[1]; clearTimeout(timeout); resolve(); } });
    proc.stderr!.on("data", chunk => { logs += chunk.toString(); });
    proc.once("exit", code => { clearTimeout(timeout); if(!url) reject(new Error("Resource API exited " + code + ": " + logs)); });
  });
}, 60000);
afterAll(async () => {
  if(proc && proc.exitCode === null) { const closed = new Promise<void>(r => proc.once("exit", () => r())); proc.kill("SIGTERM"); await Promise.race([closed, new Promise<void>(r => setTimeout(() => { proc.kill("SIGKILL"); r(); }, 3000))]); }
  if(db) await db.$disconnect(); if(pg) await pg.close();
});

describe(process.env.NATIVE_TEST_POSTGRES_URL ? 'Native PostgreSQL project control invariants' : 'Embedded PostgreSQL project control invariants (not native verification)', () => {
  it('serializes competing claims and validates nested progress consistently', async () => {
    const p = await db.project.create({ data: { code: 'CONTROL-PG', title: 'Native project controls', status: 'ACTIVE', contractValue: 1000, estimatedCost: 50000 } });
    await db.projectMembership.create({ data: { projectId: p.id, userId: users['Project Manager'].id, assignedBy: 'FIXTURE' } });
    const m = await db.milestone.create({ data: { code: 'CONTROL-PG-M', name: 'Work', projectId: p.id, weight: 100 } });
    const s = await db.stage.create({ data: { code: 'CONTROL-PG-S', name: 'Stage', milestoneId: m.id, weight: 100, estMaterials: 20000 } });
    const claims = await Promise.all(['control-pg-key-01', 'control-pg-key-02'].map(key => request('Project Manager', `/projects/${p.id}/ipc`, { cumulativeWorkVal: 500, retentionRate: 10 }, 'POST', key)));
    expect(claims.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await db.invoiceRequest.count({ where: { projectId: p.id } })).toBe(1);
    expect((await request('Admin', `/projects/${p.id}/milestones/${m.id}/stages/${s.id}`, { approvedProgress: 150 }, 'PUT')).status).toBe(400);
    expect((await request('Admin', `/stages/${s.id}`, { actMaterials: 999 }, 'PUT')).status).toBe(400);
    const line = await request('Admin', `/stages/${s.id}/line-items`, { itemName: 'Estimate', quantity: 1, unitPrice: 100, isActual: false }); expect(line.status).toBe(201);
    expect((await db.project.findUnique({ where: { id: p.id } })).estimatedCost).toBe(50000); expect((await db.stage.findUnique({ where: { id: s.id } })).estMaterials).toBe(20000);
  });
  it('rolls back the line and every total when stage projection fails', async () => {
    const p = await db.project.create({ data: { code: 'CONTROL-PG-ROLLBACK', title: 'Rollback', status: 'ACTIVE' } });
    const m = await db.milestone.create({ data: { code: 'CONTROL-PG-RM', name: 'Work', projectId: p.id } });
    const s = await db.stage.create({ data: { code: 'CONTROL-PG-RS', name: 'Stage', milestoneId: m.id } });
    await db.$executeRawUnsafe(`CREATE FUNCTION control_projection_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced projection failure'; END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER control_projection_failure BEFORE UPDATE ON "Stage" FOR EACH ROW EXECUTE FUNCTION control_projection_failure()`);
    try { expect((await request('Admin', `/stages/${s.id}/line-items`, { itemName: 'Actual', quantity: 1, unitPrice: 100, isActual: true })).status).toBe(500); expect(await db.stageCostLineItem.count({ where: { stageId: s.id } })).toBe(0); expect((await db.project.findUnique({ where: { id: p.id } })).actualCost).toBe(0); } finally { await db.$executeRawUnsafe('DROP TRIGGER control_projection_failure ON "Stage"'); await db.$executeRawUnsafe('DROP FUNCTION control_projection_failure()'); }
  });
  it('rejects legacy Fleet mobilization to a completed project on this provider', async () => {
    const p = await db.project.create({ data: { code: 'CONTROL-PG-CLOSED', title: 'Closed project', status: 'COMPLETED' } });
    const equipment = await db.equipment.create({ data: { code: 'CONTROL-PG-CLOSED-EQ', name: 'Available asset', type: 'Excavator', dailyRate: 100, status: 'AVAILABLE' } });
    const response = await request('Admin', '/fleet/assignments', { equipmentId: equipment.id, assignmentType: 'PROJECT', projectId: p.id, startDate: '2026-11-01' }); expect(response.status).toBe(409);
    expect(await db.equipmentAssignment.count({ where: { projectId: p.id } })).toBe(0); expect((await db.equipment.findUnique({ where: { id: equipment.id } })).status).toBe('AVAILABLE');
  });

});

async function manpowerFixture(tag:string){
 const client=await db.client.create({data:{code:tag+'-CLI',name:'Provider fixture'}});
 const contract=await db.contract.create({data:{code:tag+'-CON',title:'Hourly source',clientId:client.id,status:'ACTIVE',value:10000}});
 const project=await db.project.create({data:{code:tag+'-P',title:'Manpower provider',status:'ACTIVE',clientId:client.id,contractId:contract.id,estimatedCost:5000}});
 const requirement=await db.manpowerRequirement.create({data:{code:tag+'-R',client_id:client.id,contract_id:contract.id,project_id:project.id,request_title:'Provider demand',request_date:new Date('2026-11-01'),required_start_date:new Date('2026-11-01'),requested_by:'Fixture',status:'ACTIVE'}});
 const line=await db.manpowerRequirementLine.create({data:{code:tag+'-L',manpower_requirement_id:requirement.id,trade:'Electrician',required_quantity:1,start_date:new Date('2026-11-01')}});
 const group=await db.deploymentGroup.create({data:{code:tag+'-G',name:'Provider crew',manpower_requirement_id:requirement.id,client_id:client.id,contract_id:contract.id,project_id:project.id,start_date:new Date('2026-11-01'),status:'ACTIVE',created_by:'Fixture'}});
 const worker=await db.worker.create({data:{code:tag+'-W',first_name:'Provider',last_name:'Worker',full_name:'Provider Worker',personnelDomain:'MANPOWER_WORKER',employmentType:'FREELANCER',hourly_rate:20,overtime_rate:30,allowanceEligible:false}});
 const assignment=await db.workerAssignment.create({data:{code:tag+'-AS',worker_id:worker.id,manpower_requirement_id:requirement.id,manpower_requirement_line_id:line.id,deployment_group_id:group.id,projectId:project.id,project_id:project.id,status:'ACTIVE',start_date:new Date('2026-11-01')}});
 await db.deploymentGroupWorker.create({data:{code:tag+'-MEM',worker_id:worker.id,worker_assignment_id:assignment.id,manpower_requirement_id:requirement.id,manpower_requirement_line_id:line.id,deployment_group_id:group.id,trade:'Electrician',start_date:new Date('2026-11-01'),status:'ACTIVE',client_regular_rate:30,client_overtime_rate:45,added_by:'Fixture'}});
 await db.attendance.create({data:{code:tag+'-ATT',manpower_requirement_id:requirement.id,deployment_group_id:group.id,worker_assignment_id:assignment.id,worker_id:worker.id,work_date:new Date('2026-11-10'),regular_hours:8,overtime_hours:0,created_by:'Fixture'}});
 return {project,requirement,group,worker};
}
it('serializes mixed Manpower aliases and independently approves exactly one projected source on PostgreSQL',async()=>{
 const f=await manpowerFixture('TIME-PG-RACE');const range={period_start:'2026-11-10',period_end:'2026-11-10'};
 const results=await Promise.all([request('Manpower Manager','/manpower/group-timesheets',{deployment_group_id:f.group.id,...range}),request('Manpower Manager','/manpower/requirements/'+f.requirement.id+'/timesheets',{deployment_group_id:f.group.id,...range}),request('Manpower Manager','/manpower/deployment-groups/'+f.group.id+'/generate-outputs',range)]);
 expect(results.map(r=>r.status).sort()).toEqual([200,200,201]);const bodies=await Promise.all(results.map(r=>r.json()));const ids=bodies.map((b:any)=>b.timesheet?.id||b.id);expect(new Set(ids).size).toBe(1);const id=ids[0];
 expect((await request('Manpower Manager','/manpower/group-timesheets/'+id+'/approve',{},'PUT')).status).toBe(403);
 expect((await request('Admin','/manpower/group-timesheets/'+id+'/approve',{},'PUT')).status).toBe(200);
 expect(await db.payrollReadyRecord.count({where:{group_timesheet_id:id}})).toBe(1);expect(await db.invoiceReadyRecord.count({where:{group_timesheet_id:id}})).toBe(1);expect((await db.project.findUniqueOrThrow({where:{id:f.project.id}})).actualCost).toBe(160);expect((await db.project.findUniqueOrThrow({where:{id:f.project.id}})).estimatedCost).toBe(5000);
 const overlap=await request('Manpower Manager','/manpower/requirements/'+f.requirement.id+'/timesheets',{deployment_group_id:f.group.id,period_start:'2026-11-01',period_end:'2026-11-30'});expect(overlap.status).toBe(409);
});
it('rolls back Manpower financial outputs when its PostgreSQL project projection fails',async()=>{
 const f=await manpowerFixture('TIME-PG-ROLLBACK');const gen=await request('Manpower Manager','/manpower/deployment-groups/'+f.group.id+'/generate-outputs',{period_start:'2026-11-10',period_end:'2026-11-10'});expect(gen.status).toBe(201);const body:any=await gen.json();const id=body.timesheet.id;
 await db.$executeRawUnsafe(`CREATE FUNCTION time_projection_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."actualCost" IS DISTINCT FROM OLD."actualCost" THEN RAISE EXCEPTION 'forced time projection failure'; END IF; RETURN NEW; END $$`);
 await db.$executeRawUnsafe(`CREATE TRIGGER time_projection_failure BEFORE UPDATE ON "Project" FOR EACH ROW EXECUTE FUNCTION time_projection_failure()`);
 try{expect((await request('Admin','/manpower/group-timesheets/'+id+'/approve',{},'PUT')).status).toBe(500);expect((await db.groupTimesheet.findUniqueOrThrow({where:{id}})).status).toBe('PENDING_VERIFICATION');expect(await db.payrollReadyRecord.count({where:{group_timesheet_id:id}})).toBe(0);expect(await db.invoiceReadyRecord.count({where:{group_timesheet_id:id}})).toBe(0);expect(await db.projectCost.count({where:{sourceKey:'MP-TS-'+id}})).toBe(0);}finally{await db.$executeRawUnsafe('DROP TRIGGER time_projection_failure ON "Project"');await db.$executeRawUnsafe('DROP FUNCTION time_projection_failure()');}
 expect((await request('Admin','/manpower/group-timesheets/'+id+'/approve',{},'PUT')).status).toBe(200);
});
