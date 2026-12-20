// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'enterprise-project-cost-test-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('enterprise-project-cost');
});
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import projectsRouter from './routes/projects';
let server: Server, url: string, token: string, project: any, stage: any, seq = 0;
async function call(body: any, method = 'POST', suffix = '') {
  return fetch(`${url}/${project.id}/costs${suffix}`, { method, headers: { 'Content-Type': 'application/json', Authorization: token }, body: body === undefined ? undefined : JSON.stringify(body) });
}
beforeAll(async () => {
  const user = await prisma.user.create({ data: { email: 'cost-control@fixture.invalid', name: 'Project Manager', role: 'Project Manager', isActive: true, passwordHash: 'fixture' } });
  token = `Bearer ${jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, JWT_SECRET)}`;
  project = await prisma.project.create({ data: { code: 'COST-CONTROL', title: 'Baseline protection', status: 'ACTIVE', estimatedCost: 50000 } });
  await prisma.projectMembership.create({data:{userId:user.id,projectId:project.id,assignedBy:"EXPLICIT_TEST_FIXTURE"}});
  const milestone = await prisma.milestone.create({ data: { code: 'COST-MILESTONE', name: 'Civil', projectId: project.id } });
  stage = await prisma.stage.create({ data: { code: 'COST-STAGE', name: 'Foundations', milestoneId: milestone.id, estMaterials: 20000, estEquipment: 10000 } });
  await prisma.projectCost.create({ data: { code: 'DISPATCH-COMMITMENT', projectId: project.id, stageId: stage.id, category: 'Equipment', description: 'Dispatch estimate', estimatedCost: 3000, actualCost: 0, sourceModule: 'FLEET_COMMITMENT' } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(projectsRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
const cost = () => ({ stageId: stage.id, category: 'Materials', description: `Cost ${++seq}`, quantity: 2, unitCost: 100, isActual: true });
describe('enterprise project cost controls', () => {
  it('preserves project/stage budgets when commitments coexist with manual costs, and updates actual rollups on deletion', async () => {
    const response = await call(cost()); expect(response.status).toBe(201); const row: any = await response.json();
    expect(row).toMatchObject({ sourceModule: 'MANUAL', sourceKey: null, actualCost: 200 });
    expect(await prisma.project.findUnique({ where: { id: project.id } })).toMatchObject({ estimatedCost: 50000, actualCost: 200 });
    expect(await prisma.stage.findUnique({ where: { id: stage.id } })).toMatchObject({ estMaterials: 20000, estEquipment: 10000, actualCost: 200 });
    expect((await call(undefined, 'DELETE', `/${row.id}`)).status).toBe(200);
    expect(await prisma.project.findUnique({ where: { id: project.id } })).toMatchObject({ estimatedCost: 50000, actualCost: 0 });
    const generated = await prisma.projectCost.findUniqueOrThrow({ where: { code: 'DISPATCH-COMMITMENT' } });
    expect((await call(undefined, 'DELETE', `/${generated.id}`)).status).toBe(400);
  });
  it('rejects forged provenance, malformed amounts and zero or negative quantities', async () => {
    for (const bad of [{ sourceModule: 'FLEET' }, { sourceKey: 'other-record' }, { quantity: 0 }, { quantity: -1 }, { unitCost: -1 }, { unitCost: '12junk' }, { actualCost: 'Infinity' }, { actualCost: '' }, { estimatedCost: null }, { unitCost: 1e20 }]) expect((await call({ ...cost(), ...bad })).status).toBe(400);
  });
  it('rolls back both cost creation and deletion when a dependent rollup fails', async () => {
    const count = await prisma.projectCost.count();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER enterprise_cost_failure BEFORE UPDATE ON Stage BEGIN SELECT abs(-9223372036854775808) /* forced rollup failure */; END`);
    try { expect((await call(cost())).status).toBe(500); expect(await prisma.projectCost.count()).toBe(count); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER enterprise_cost_failure'); }
    const response = await call(cost()); const row: any = await response.json(); expect(response.status).toBe(201);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER enterprise_cost_delete_failure BEFORE UPDATE ON Stage BEGIN SELECT abs(-9223372036854775808) /* forced deletion rollup failure */; END`);
    try { expect((await call(undefined, 'DELETE', `/${row.id}`)).status).toBe(500); expect(await prisma.projectCost.findUnique({ where: { id: row.id } })).not.toBeNull(); expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).actualCost).toBe(200); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER enterprise_cost_delete_failure'); }
  });
});
