import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'governance-dashboard-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('governance-dashboard-feedback');
});
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import dashboard from './routes/dashboard';
import reports from './routes/reports';
import { sanitizeAuditLogsForRole } from './routes/audit';
let server: Server, base: string;
const users: Record<string, any> = {};
async function get(role: string, path: string) {
  const u = users[role];
  return fetch(base + path, { headers: { Authorization: `Bearer ${jwt.sign({ id: u.id, name: u.name, email: u.email, role }, JWT_SECRET)}` } });
}
beforeAll(async () => {
  for (const role of ['Collector', 'Reports User']) users[role] = await prisma.user.create({ data: { role, name: role, email: `${role.replace(/\W/g, '')}@governance.invalid`, passwordHash: 'fixture', isActive: true } });
  const clients = await Promise.all([0, 1, 2].map(index => prisma.client.create({ data: { code: `GOV-CLI-${index}`, name: `Client ${index}` } })));
  for (const [index, client] of [clients[0], clients[0], clients[1], clients[2]].entries()) await prisma.financeInvoice.create({ data: { code: `GOV-INV-${index}`, clientId: client.id, amount: 12345, status: 'OVERDUE', isIssued: index < 3 } });
  await prisma.auditLog.create({ data: { code: 'GOV-PRIVATE-EXPORT', action: 'export_report', entity: 'Report', entityId: 'private', details: 'Another user export' } });
  const app = express(); app.use(authenticateToken); app.use('/dashboard', dashboard); app.use('/reports', reports);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('governance dashboard role feedback', () => {
  it('counts distinct overdue clients rather than invoices and avoids unmodeled reminder claims', async () => {
    const response = await get('Collector', '/dashboard/my'); expect(response.status).toBe(200); const data: any = await response.json();
    expect(data.kpis.find((item: any) => item.title === 'Overdue Invoices').value).toBe(3);
    expect(data.kpis.find((item: any) => item.title === 'Clients Overdue Balances').value).toBe(2);
    expect(data.kpis.some((item: any) => item.title === 'Collection Follow-ups Due')).toBe(false);
    expect(JSON.stringify(data.kpis)).not.toContain('12345');
  });
  it('does not claim nine authorized reports or personal ownership of global exports', async () => {
    const response = await get('Reports User', '/dashboard/my'); expect(response.status).toBe(200); const data: any = await response.json();
    expect(data.kpis.find((item: any) => item.title === 'Report Catalog').value).toBe('View');
    expect(data.kpis.find((item: any) => item.title === 'Export History').value).toBe('View');
    expect(data.kpis.some((item: any) => ['Available Reports', 'Recent Exports'].includes(item.title))).toBe(false);
    for (const type of ['payroll', 'finance', 'procurement']) expect((await get('Reports User', `/reports/${type}`)).status).toBe(403);
  });
  it('retains authorized project time/requisition audits with redaction and still filters unauthorized entities', () => {
    const records = [
      { entity: 'ProjectTimeEntry', entityId: 'time', details: 'Submitted project time; Cost: 12,345.00' },
      { entity: 'ProjectRequisition', entityId: 'request', details: 'Project requisition SAR 12,345.00' },
      { entity: 'User', entityId: 'user', details: 'Private administration' },
      { entity: 'UnknownEntity', entityId: 'unknown', details: 'Unknown audit' },
    ];
    const visible = sanitizeAuditLogsForRole(records, 'Viewer');
    expect(visible.map(item => item.entityId)).toEqual(['time', 'request']);
    expect(JSON.stringify(visible)).not.toContain('12,345');
    expect(sanitizeAuditLogsForRole(records, 'HR / Payroll')).toEqual([]);
  });

  it('does not expose structured HR salary snapshots or migration preimages to masked roles', () => {
    const logs = [{ entity: 'EmployeeContract', entityId: 'contract', details: JSON.stringify({ before: { base_salary: 6000 }, after: { base_salary: 7000 }, approvalReference: 'HR-PRIVATE' }) }, { entity: 'MigrationCacheSnapshot', entityId: 'M23-private', details: '{"actualCost":12345}' }];
    for (const role of ['Viewer', 'Reports User']) {
      const visible = sanitizeAuditLogsForRole(logs, role);
      expect(visible).toHaveLength(1); expect(visible[0].details).toBe('Restricted payroll audit details');
      expect(JSON.stringify(visible)).not.toMatch(/7000|6000|12345|HR-PRIVATE/);
    }
    expect(sanitizeAuditLogsForRole(logs, 'Admin')).toEqual(logs);
  });
});
