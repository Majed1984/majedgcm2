import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'enquiry-classification-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('enquiry-classification');
});
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import router from './routes/rfqs';
let server: Server, url: string, token: string, viewerToken: string, clientId: string;
let sequence = 0;
async function request(method: string, path: string, data?: any, auth = token) {
  const response = await fetch(url + path, { method, headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
  return { status: response.status, data: await response.json() as any };
}
async function create(category: string, discipline?: string) {
  return request('POST', '/', { code: `CLASS-${++sequence}`, clientId, title: `Enquiry ${sequence}`, enquiryCategory: category, ...(discipline ? { projectDiscipline: discipline } : {}), type: 'OUTBOUND' });
}
beforeAll(async () => {
  for (const role of ['Admin', 'Viewer']) {
    const u = await prisma.user.create({ data: { name: role, email: `${role}@classification.invalid`, role, passwordHash: 'fixture', isActive: true } });
    const t = jwt.sign({ id: u.id, name: u.name, email: u.email, role }, JWT_SECRET);
    if (role === 'Admin') token = t; else viewerToken = t;
  }
  clientId = (await prisma.client.create({ data: { code: 'CLASS-CLIENT', name: 'Classification Client', status: 'ACTIVE' } })).id;
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(router);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('commercial enquiry classification', () => {
  it('persists all enquiry types independently from source direction and returns classification in detail', async () => {
    for (const category of ['MANPOWER', 'EQUIPMENT', 'MATERIAL', 'PROJECT']) {
      const result = await create(category, category === 'PROJECT' ? 'ELECTRICAL' : undefined);
      expect(result.status).toBe(200); expect(result.data.enquiryCategory).toBe(category); expect(result.data.type).toBe('OUTBOUND');
      const detail = await request('GET', `/${result.data.id}`); expect(detail.status).toBe(200); expect(detail.data.enquiryCategory).toBe(category);
    }
  });
  it('rejects invalid categories, missing project discipline and non-project disciplines', async () => {
    expect((await create('UNKNOWN')).status).toBe(400);
    expect((await create('PROJECT')).status).toBe(400);
    expect((await create('PROJECT', 'UNKNOWN')).status).toBe(400);
    expect((await create('MATERIAL', 'CIVIL')).status).toBe(400);
    expect((await request('POST', '/', { clientId, title: 'Missing category' })).status).toBe(400);
  });
  it('validates merged updates and clears discipline when changing away from project', async () => {
    const { data } = await create('PROJECT', 'CIVIL');
    expect((await request('PUT', `/${data.id}`, { title: 'Civil package' })).status).toBe(200);
    expect((await request('PUT', `/${data.id}`, { projectDiscipline: null })).status).toBe(400);
    const updated = await request('PUT', `/${data.id}`, { enquiryCategory: 'EQUIPMENT' });
    expect(updated.status).toBe(200); expect(updated.data.projectDiscipline).toBeNull();
    expect((await request('PUT', `/${data.id}`, { enquiryCategory: 'PROJECT' })).status).toBe(400);
  });
  it('filters before pagination and retains legacy unclassified records', async () => {
    const legacy = await prisma.rfq.create({ data: { code: 'CLASS-LEGACY', clientId, title: 'Historical enquiry' } });
    expect((await request('PUT', `/${legacy.id}`, { title: 'Historical corrected' })).status).toBe(200);
    const result = await request('GET', '/?enquiryCategory=PROJECT&projectDiscipline=ELECTRICAL&pageSize=1');
    expect(result.status).toBe(200); expect(result.data.total).toBe(1); expect(result.data.items[0].projectDiscipline).toBe('ELECTRICAL');
    expect((await request('GET', '/?enquiryCategory=INVALID')).status).toBe(400);
  });
  it('summarizes all matching rows across pages and counts only actual wins', async () => {
    for (let index = 0; index < 24; index++) await prisma.rfq.create({ data: {
      code: `MONITOR-${index}`, title: 'Monitoring fixture', clientId, enquiryCategory: 'MANPOWER',
      status: index < 10 ? 'Pending Review' : index < 16 ? 'On Sourcing' : index < 20 ? 'Ready for Submission' : 'Closed Won',
    } });
    for (const page of [1, 2]) {
      const result = await request('GET', `/?search=Monitoring%20fixture&pageSize=5&page=${page}`);
      expect(result.status).toBe(200); expect(result.data.items).toHaveLength(5);
      expect(result.data.summary).toEqual({ total: 24, pending: 10, sourcing: 6, won: 4 });
    }
    const filtered = await request('GET', '/?search=Monitoring%20fixture&status=Ready%20for%20Submission');
    expect(filtered.data.summary).toEqual({ total: 4, pending: 0, sourcing: 0, won: 0 });
    const bounds = await request('GET', '/?page=-5&pageSize=-2');
    expect(bounds.status).toBe(200); expect(bounds.data.page).toBe(1); expect(bounds.data.pageSize).toBe(1);
  });
  it('does not grant creation rights through classification fields', async () => {
    expect((await request('POST', '/', { clientId, title: 'Denied', enquiryCategory: 'MANPOWER' }, viewerToken)).status).toBe(403);
  });
});
