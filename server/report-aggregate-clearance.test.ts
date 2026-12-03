import { beforeAll, afterAll, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('report-aggregate-clearance');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { prisma, authenticateToken, JWT_SECRET, maskEntity, shouldMask } from './utils';
import sales from './routes/sales';
let server: Server, base: string;
const users: Record<string, any> = {};
beforeAll(async () => {
  for (const role of ['Salesperson', 'Finance Manager']) users[role] = await prisma.user.create({ data: { email: role.replace(/\W/g, '') + '@aggregate.invalid', role, name: role, passwordHash: 'fixture', isActive: true } });
  const client = await prisma.client.create({ data: { code: 'AGG-C', name: 'Aggregate clearance client' } });
  await prisma.salesOrder.create({ data: { code: 'AGG-S', clientId: client.id, status: 'CONFIRMED', salespersonName: 'Other salesperson', subtotal: 12000, commissionAmount: 600 } });
  const app = express(); app.use(authenticateToken); app.use(sales);
  server = await new Promise<Server>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
it('masks cross-salesperson commission aggregates while retaining authorized finance visibility', async () => {
  for (const role of ['Salesperson', 'Finance Manager']) {
    const u = users[role];
    const result = await fetch(base + '/commissions', { headers: { Authorization: `Bearer ${jwt.sign({ id: u.id, email: u.email, role }, JWT_SECRET)}` } });
    expect(result.status).toBe(200);
    const payload: any = await result.json();
    expect(payload.summary[0].orderCount).toBe(1);
    expect(payload.summary[0].totalSalesNet).toBe(role === 'Salesperson' ? 'Restricted' : 12000);
    expect(payload.summary[0].totalCommission).toBe(role === 'Salesperson' ? 'Restricted' : 600);
  }
});
it('applies clearance to derived financial and statutory-payroll fields in nested reports', () => {
  const finance = { periodDebit: 11, periodCredit: 12, debitBalance: 13, creditBalance: 14, totalOperatingExpenses: 15, totalSalesNet: 16, totalCommission: 17, annualAmount: 18, budgeted: 19, actual: 20, variance: 21 };
  const payroll = { gosiBase: 1000, totalGosi: 100, totalEmployeeGosi: 30, totalEmployerGosi: 70, totalPayableToGosi: 100, monthlyWageBase: 1000, fullTerminationAward: 500, resignationAward: 200, monthlyAccrualProvision: 50, paidSalary: 1000 };
  expect(shouldMask('Salesperson', 'finance_totals')).toBe(true);
  expect(Object.values(maskEntity({ rows: [finance, payroll] }, 'Salesperson').rows).flatMap(Object.values).every(v => v === 'Restricted')).toBe(true);
  expect(maskEntity({ rows: [finance, payroll] }, 'Finance Manager')).toEqual({ rows: [finance, payroll] });
});
