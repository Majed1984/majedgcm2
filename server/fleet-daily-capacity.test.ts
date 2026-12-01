import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'fleet-capacity-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('fleet-daily-capacity');
});
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import fleetRouter from './routes/fleet';
let server: Server, url: string, token: string, sequence = 0;
async function request(path: string, body: any, method = 'POST') {
  const response = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json() as any };
}
async function asset() { const id = ++sequence; return prisma.equipment.create({ data: { code: `FLEET-CAP-${id}`, name: 'Fixture crane', type: 'Crane', dailyRate: 80, status: 'AVAILABLE' } }); }
beforeAll(async () => {
  const user = await prisma.user.create({ data: { name: 'Fleet capacity reviewer', email: 'fleet-capacity@fixture.invalid', role: 'Fleet Manager', passwordHash: 'fixture', isActive: true } });
  token = jwt.sign({ id: user.id, role: user.role, email: user.email, name: user.name }, JWT_SECRET);
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(fleetRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('Fleet Manager daily usage safeguards', () => {
  it('rejects partial/non-numeric hours and rates rather than silently parsing a prefix', async () => {
    const eq = await asset();
    for (const hoursUsed of ['8hours', 'Infinity', true, null, '']) expect((await request('/usage', { equipmentId: eq.id, hoursUsed, date: '2026-11-15' })).status).toBe(400);
    expect((await request('/usage', { equipmentId: eq.id, hoursUsed: 8, rate: '10SAR', date: '2026-11-15' })).status).toBe(400);
    const valid = await request('/usage', { equipmentId: eq.id, hoursUsed: '8.5', rate: '10.25', date: '2026-11-15' }); expect(valid.status).toBe(201);
    expect(valid.data.hoursUsed).toBe(8.5); expect(valid.data.cost).toBe(87.13);
    expect((await request(`/usage/${valid.data.id}`, { cost: '100SAR' }, 'PUT')).status).toBe(400);
    expect((await request(`/usage/${valid.data.id}`, { hoursUsed: '9hours' }, 'PUT')).status).toBe(400);
  });
  it('enforces combined asset/day capacity on creation and edits while rejection releases capacity', async () => {
    const eq = await asset();
    const first = await request('/usage', { equipmentId: eq.id, hoursUsed: 10, date: '2026-11-15T10:00:00Z' }); expect(first.status).toBe(201);
    const second = await request('/usage', { equipmentId: eq.id, hoursUsed: 12, date: '2026-11-16T00:30:00+03:00' }); expect(second.status).toBe(201);
    expect((await request('/usage', { equipmentId: eq.id, hoursUsed: 3, date: '2026-11-15T22:00:00Z' })).status).toBe(409);
    expect((await request(`/usage/${second.data.id}`, { hoursUsed: 15 }, 'PUT')).status).toBe(409);
    expect((await request(`/usage/${second.data.id}`, { status: 'REJECTED' }, 'PUT')).status).toBe(200);
    expect((await request('/usage', { equipmentId: eq.id, hoursUsed: 14, date: '2026-11-15T23:00:00Z' })).status).toBe(201);
    expect((await request('/usage', { equipmentId: eq.id, hoursUsed: 24, date: '2026-11-16T00:00:00Z' })).status).toBe(201);
  });
  it('blocks approval of legacy overlapping logs before posting project expenses', async () => {
    const eq = await asset();
    const project = await prisma.project.create({ data: { code: 'FLEET-CAP-PROJECT', title: 'Capacity project', status: 'ACTIVE' } });
    const one = await prisma.equipmentUsage.create({ data: { code: 'FLEET-CAP-LEGACY-1', equipmentId: eq.id, projectId: project.id, date: new Date('2026-11-15'), hoursUsed: 16, cost: 160, status: 'SUBMITTED' } });
    const two = await prisma.equipmentUsage.create({ data: { code: 'FLEET-CAP-LEGACY-2', equipmentId: eq.id, projectId: project.id, date: new Date('2026-11-15T12:00:00Z'), hoursUsed: 16, cost: 160, status: 'SUBMITTED' } });
    expect((await request(`/usage/${one.id}`, { status: 'APPROVED' }, 'PUT')).status).toBe(409);
    expect(await prisma.projectCost.count({ where: { projectId: project.id } })).toBe(0);
    expect((await prisma.equipmentUsage.findUniqueOrThrow({ where: { id: one.id } })).status).toBe('SUBMITTED');
    expect((await request(`/usage/${two.id}`, { status: 'REJECTED' }, 'PUT')).status).toBe(200);
    expect((await request(`/usage/${one.id}`, { status: 'APPROVED' }, 'PUT')).status).toBe(200);
    expect(await prisma.projectCost.count({ where: { projectId: project.id } })).toBe(1);
  });
  it('serializes competing usage submissions on the same equipment', async () => {
    const eq = await asset();
    const outcomes = await Promise.all([1, 2].map(() => request('/usage', { equipmentId: eq.id, hoursUsed: 16, date: '2026-11-15' })));
    expect(outcomes.map(result => result.status).sort()).toEqual([201, 409]);
    expect(await prisma.equipmentUsage.count({ where: { equipmentId: eq.id } })).toBe(1);
  });
});
