import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'hr-compensation-browser-test-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('hr-compensation-browser');
});
import express from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { Server } from 'node:http';
import puppeteer, { type Page } from 'puppeteer';
import { prisma, authenticateToken, notificationsRouter } from './utils';
import auth from './routes/auth';
import hr from './routes/hr-portal';
import payroll from './routes/payroll';
import dashboard from './routes/dashboard';
let server: Server, base: string, employee: any, contract: any, adjustment: any;
const password = 'BrowserCompensationPassword#2026';
async function replace(page: Page, selector: string, value: string) {
  await page.waitForSelector(selector, { visible: true });
  await page.$eval(selector, (element, text) => {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function click(page: Page, label: string) {
  await page.waitForFunction(expected => Array.from(document.querySelectorAll('button')).some(button => button.textContent?.trim() === expected && !button.matches(':disabled') && button.getClientRects().length), {}, label);
  for (const button of await page.$$('button')) if (await button.boundingBox() && await button.evaluate((element, expected) => element.textContent?.trim() === expected && !element.matches(':disabled'), label)) { await button.click(); return; }
  throw new Error(`Button missing: ${label}`);
}
const waitText = (page: Page, value: string) => page.waitForFunction(text => document.body.innerText.includes(text), {}, value);
beforeAll(async () => {
  await seedPayrollPolicyFixtures(prisma);
  await prisma.user.create({ data: { email: 'hr@compensation-browser.invalid', role: 'HR / Payroll', name: 'HR Browser Reviewer', isActive: true, passwordHash: await bcrypt.hash(password, 10) } });
  employee = await prisma.worker.create({ data: { ...gosiFixture(), code: 'HR-BROWSER-EMP', full_name: 'Browser Company Engineer', first_name: 'Browser', last_name: 'Engineer', personnelDomain: 'COMPANY_EMPLOYEE', employmentType: 'EMPLOYEE', base_salary: 6000, housing_allowance: 1000, transportation_allowance: 300, hireDate: new Date('2020-01-01') } });
  contract = await prisma.employeeContract.create({ data: { code: 'HR-BROWSER-CON', workerId: employee.id, startDate: new Date('2026-01-01'), basicSalary: 7000, housingAllowance: 1000, transportAllowance: 300 } });
  adjustment = await prisma.payrollAdjustment.create({ data: { code: 'HR-BROWSER-LEAVE', workerId: employee.id, adjustmentType: 'LEAVE_SALARY', amount: 100, reason: 'Paid leave review', effectiveDate: new Date('2026-12-01') } });
  const app = express(); app.use(express.json()); app.use('/api/auth', auth); app.use('/api', authenticateToken);
  app.use('/api/notifications', notificationsRouter); app.use('/api/hr', hr); app.use('/api/payroll', payroll); app.use('/api/dashboard', dashboard);
  app.use(express.static(path.resolve('dist/public'))); app.get(/.*/, (_req, res) => res.sendFile(path.resolve('dist/public/index.html')));
  server = await new Promise<Server>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('HR compensation review in the production browser bundle', () => {
  it('reconciles contract pay, resolves duplicate paid leave, and previews the reviewed salary source', async () => {
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
    try {
      const page = await browser.newPage(); await page.setViewport({ width: 1366, height: 900 }); page.setDefaultTimeout(15000);
      const errors: string[] = []; page.on('pageerror', error => errors.push(String(error)));
      await page.goto(`${base}/hr/contracts`);
      await replace(page, 'input[type="email"]', 'hr@compensation-browser.invalid'); await replace(page, 'input[type="password"]', password); await click(page, 'Sign In to ERP');
      await click(page, 'Review contract compensation or closure');
      await replace(page, `[aria-label="Approval reference ${contract.code}"]`, 'HR-UI-APPROVAL');
      await replace(page, `[aria-label="Compensation review note ${contract.code}"]`, 'Checked current signed contract');
      const applied = page.waitForResponse(response => response.url().endsWith(`/contracts/${contract.id}/apply-compensation`) && response.request().method() === 'POST');
      await click(page, 'Confirm HR decision'); expect((await applied).status()).toBe(200);
      expect(Number((await prisma.worker.findUniqueOrThrow({ where: { id: employee.id } })).base_salary)).toBe(7000);
      await page.goto(`${base}/hr/loans-adjustments`); await click(page, 'Resolve leave-salary adjustment');
      await replace(page, `[aria-label="Approval reference ${adjustment.code}"]`, 'HR-UI-LEAVE');
      await replace(page, `[aria-label="Compensation review note ${adjustment.code}"]`, 'Regular paid leave already included in monthly salary');
      const resolved = page.waitForResponse(response => response.url().endsWith(`/adjustments/${adjustment.id}/resolve`) && response.request().method() === 'POST');
      await click(page, 'Confirm HR decision'); expect((await resolved).status()).toBe(200);
      expect((await prisma.payrollAdjustment.findUniqueOrThrow({ where: { id: adjustment.id } })).status).toBe('CANCELLED');
      await page.goto(`${base}/payroll/company-monthly`); await replace(page, '[aria-label="Salary month"]', '2026-12');
      await page.waitForSelector('input[type="checkbox"]', { visible: true }); await click(page, 'Select loaded employees'); await click(page, 'Preview selected salaries');
      await waitText(page, 'Reviewed salary preview'); await page.click('summary'); await waitText(page, contract.code);
      expect(await page.$eval('section table tbody tr:first-child td:nth-child(2)', element => element.textContent?.trim())).toBe('7,000.00');
      expect(await page.$eval('section table tbody tr:first-child td:nth-child(4)', element => element.textContent?.trim())).toBe('0.00');
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  }, 120000);
});
