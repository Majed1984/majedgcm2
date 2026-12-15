import { beforeAll, afterAll, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'proposal-reviewed-browser-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('proposal-reviewed-browser');
});
import express from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { Server } from 'node:http';
import puppeteer from 'puppeteer';
import { prisma, authenticateToken, notificationsRouter } from './utils';
import auth from './routes/auth';
import proposals from './routes/proposals';
import audit from './routes/audit';
import dashboard from './routes/dashboard';
let server: Server, base: string, proposal: any;
const password = 'BrowserApprovalPassword#2026';
beforeAll(async () => {
  await prisma.user.create({ data: { email: 'admin@reviewed-browser.invalid', role: 'Admin', name: 'Independent Reviewer', passwordHash: await bcrypt.hash(password, 10), isActive: true } });
  const client = await prisma.client.create({ data: { code: 'APR-UI-C', name: 'Reviewed scope client' } });
  const rfq = await prisma.rfq.create({ data: { code: 'APR-UI-R', title: 'Browser enquiry', clientId: client.id, status: 'Accepted' } });
  proposal = await prisma.proposal.create({ data: { code: 'APR-UI-P', title: 'Original commercial scope', rfqId: rfq.id, clientId: client.id, status: 'PENDING_APPROVAL', value: 1000, approvals: { create: [{ approvalRole: 'Admin' }, { approvalRole: 'Team Lead' }] } } });
  const app = express(); app.use(express.json()); app.use('/api/auth', auth); app.use('/api', authenticateToken);
  app.use('/api/proposals', proposals); app.use('/api/audit', audit); app.use('/api/dashboard', dashboard); app.use('/api/notifications', notificationsRouter);
  app.use(express.static(path.resolve('dist/public'))); app.get(/.*/, (_req, res) => res.sendFile(path.resolve('dist/public/index.html')));
  server = await new Promise<Server>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
it('rejects stale browser approval and permits a fresh review without approving both slots', async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage(); page.setDefaultTimeout(15000);
    const errors: string[] = []; page.on('pageerror', error => errors.push(String(error)));
    async function click(label: string) {
      await page.waitForFunction(text => Array.from(document.querySelectorAll('button')).some(b => b.textContent?.trim() === text && !b.matches(':disabled')), {}, label);
      for (const b of await page.$$('button')) if (await b.evaluate((e, text) => e.textContent?.trim() === text, label)) { await b.click(); return; }
    }
    await page.goto(`${base}/proposals/${proposal.id}/approval`);
    await page.waitForSelector('input[type="email"]');
    for (const [selector, value] of [['input[type="email"]', 'admin@reviewed-browser.invalid'], ['input[type="password"]', password]]) {
      await page.$eval(selector, (element, text) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, text);
        element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    }
    const login = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
    await click('Sign In to ERP'); expect((await login).status()).toBe(200);
    await page.waitForFunction(() => document.body.innerText.includes('Original commercial scope'));
    await prisma.proposal.update({ where: { id: proposal.id }, data: { title: 'Changed commercial scope', updatedAt: new Date(proposal.updatedAt.getTime() + 1000) } });
    const stale = page.waitForResponse(r => r.url().endsWith(`/proposals/${proposal.id}/approve`) && r.request().method() === 'POST');
    await click('Authorize & Sign Off'); expect((await stale).status()).toBe(409);
    expect(await prisma.proposalApproval.count({ where: { proposalId: proposal.id, approvalStatus: 'Approved' } })).toBe(0);
    await click('Refresh for review'); await page.waitForFunction(() => document.body.innerText.includes('Changed commercial scope'));
    const current = page.waitForResponse(r => r.url().endsWith(`/proposals/${proposal.id}/approve`) && r.request().method() === 'POST');
    await click('Authorize & Sign Off'); expect((await current).status()).toBe(200);
    expect(await prisma.proposalApproval.count({ where: { proposalId: proposal.id, approvalStatus: 'Approved' } })).toBe(1);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe('PENDING_APPROVAL');
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 90000);
