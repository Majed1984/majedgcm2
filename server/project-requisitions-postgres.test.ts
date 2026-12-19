import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { createDisposablePostgresServer, runPrismaMigrateDeploy } from "./lib/pglite-tcp-server";
let pg: any, db: any, proc: ChildProcess, url: string;
const secret = "project-requisition-postgres-integration-secret-2026";
const users: Record<string, any> = {};
async function request(role: string, endpoint: string, body?: any, method = "POST", key?: string) {
  const u = users[role];
  return fetch(url + endpoint, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role }, secret)}`, ...(key ? { "Idempotency-Key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
beforeAll(async () => {
  pg = await createDisposablePostgresServer();
  expect((await runPrismaMigrateDeploy(pg.databaseUrl)).stdout).toContain("All migrations have been successfully applied");
  const require = createRequire(import.meta.url); const { PrismaClient } = require(path.join(process.cwd(), "server/generated/prisma-postgres")); db = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
  for (const role of ["Project Manager", "Fleet Manager", "Finance Manager"]) users[role] = await db.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@resourcepg.invalid`, name: role, passwordHash: "not-a-login-password", isActive: true } });
  const script = `import express from 'express';
    const {authenticateToken}=await import('./server/utils.ts');
    const {default:projects}=await import('./server/routes/projects.ts');
    const {default:fleet}=await import('./server/routes/fleet.ts');
    const app=express(); app.use(express.json()); app.use(authenticateToken); app.use('/projects',projects); app.use('/fleet',fleet);
    const server=app.listen(0,'127.0.0.1',()=>console.log('REQUEST_URL=http://127.0.0.1:'+server.address().port));
    process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`;
  let logs = "";
  proc = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: pg.databaseUrl, JWT_SECRET: secret }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Resource API startup timeout: " + logs)), 20000);
    proc.stdout!.on("data", chunk => { logs += chunk.toString(); const match = logs.match(/REQUEST_URL=(http:\/\/127\.0\.0\.1:\d+)/); if (match) { url = match[1]; clearTimeout(timeout); resolve(); } });
    proc.stderr!.on("data", chunk => { logs += chunk.toString(); });
    proc.once("exit", code => { clearTimeout(timeout); if (!url) reject(new Error("Resource API exited " + code + ": " + logs)); });
  });
}, 60000);
afterAll(async () => {
  if (proc && proc.exitCode === null) { const closed = new Promise<void>(r => proc.once("exit", () => r())); proc.kill("SIGTERM"); await Promise.race([closed, new Promise<void>(r => setTimeout(() => { proc.kill("SIGKILL"); r(); }, 3000))]); }
  if (db) await db.$disconnect(); if (pg) await pg.close();
});
describe("Project requisitions on embedded PostgreSQL TCP (not native production verification)", () => {
  it("routes all departments and serializes dispatch before posting approved project expense", async () => {
    const client = await db.client.create({ data: { code: "PG-REQ-CLIENT", name: "Client" } });
    const contract = await db.contract.create({ data: { code: "PG-REQ-CON", title: "Project contract", clientId: client.id, status: "ACTIVE", value: 10000 } });
    const project = await db.project.create({ data: { code: "PG-REQ-PROJECT", title: "Project", contractId: contract.id, clientId: client.id, status: "ACTIVE" } });
    await db.projectMembership.create({data:{userId:users["Project Manager"].id,projectId:project.id,assignedBy:"EXPLICIT_TEST_FIXTURE"}});
    const records: any[] = [];
    for (const kind of ["MANPOWER", "MATERIAL", "EQUIPMENT", "EQUIPMENT"]) {
      const response = await request("Project Manager", `/projects/${project.id}/requisitions`, { kind, title: `Project ${kind} request`, startDate: "2026-12-01", endDate: "2026-12-03", items: [{ description: kind === "MANPOWER" ? "Welder" : kind === "MATERIAL" ? "Rebar" : "Crane", quantity: 1 }] }, "POST", crypto.randomUUID());
      expect(response.status, await response.clone().text()).toBe(201); records.push(await response.json());
    }
    expect(await db.manpowerRequirement.count({ where: { project_id: project.id } })).toBe(1); expect(await db.siteMaterialRequisition.count({ where: { projectId: project.id } })).toBe(1);
    const equipmentRequests = records.filter(r => r.kind === "EQUIPMENT");
    expect((await request("Project Manager", `/fleet/requisitions/${equipmentRequests[0].id}/review`, { decision: "ACCEPTED", note: "Not allowed" })).status).toBe(403);
    for (const r of equipmentRequests) expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/review`, { decision: "ACCEPTED", note: "Asset suitability checked" })).status).toBe(200);
    const asset = await db.equipment.create({ data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), code: "PG-REQ-CRANE", name: "Crane", type: "Crane", dailyRate: 500 } });
    const allocations = await Promise.all(equipmentRequests.map(r => request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: asset.id, itemIndex: 0, dailyRate: 160 })));
    expect(allocations.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await db.equipmentAssignment.count({ where: { equipmentId: asset.id } })).toBe(1); expect(await db.projectEquipmentDispatch.count()).toBe(1);
    expect((await db.project.findUnique({ where: { id: project.id } })).actualCost).toBe(0);
    const logged = await request("Fleet Manager", "/fleet/usage", { equipmentId: asset.id, date: "2026-12-02", hoursUsed: 8 }); expect(logged.status).toBe(201); const usage: any = await logged.json(); expect(usage.cost).toBe(160);
    const approval = await request("Finance Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT"); expect(approval.status, await approval.clone().text()).toBe(200);
    expect((await db.project.findUnique({ where: { id: project.id } })).actualCost).toBe(160);
    expect((await request("Finance Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
    expect(await db.projectCost.count({ where: { sourceKey: `FLEET-USAGE-${usage.id}` } })).toBe(1);
    const tracked: any[] = await (await request("Project Manager", `/projects/${project.id}/requisitions`, undefined, "GET")).json(); const fulfilled = tracked.find(r => r.status === "DISPATCHED");
    expect(fulfilled.dispatches[0].projectDailyRate).toBe(160); expect(fulfilled.dispatches[0].estimatedCommitment).toBe(480); expect(fulfilled.dispatches[0].approvedActualCost).toBe(160);
  }, 60000);
});
