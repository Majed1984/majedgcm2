import { vi, beforeAll, afterAll, it, expect } from 'vitest';
const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('historical-finance-reconciliation');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import finance from './routes/finance';
import treasury from './routes/treasury';
import { AccountingAutomationService } from './services/accounting-automation.service';
let server: any, url: string, token: string, client: any, contract: any;
async function request(path: string, body: any, method = 'POST') {
  const response = await fetch(url + path, { method, headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json() as any };
}
beforeAll(async () => {
  const user = await prisma.user.create({ data: { email: 'historical-finance@fixture.invalid', name: 'Fixture Admin', role: 'Admin', passwordHash: 'fixture', isActive: true } });
  token = 'Bearer ' + jwt.sign({ id: user.id, role: user.role, email: user.email }, JWT_SECRET);
  client = await prisma.client.create({ data: { code: 'RECON-C', name: 'Reconciliation client' } });
  contract = await prisma.contract.create({ data: { code: 'RECON-CON', title: 'Owned contract', clientId: client.id, value: 10000, status: 'ACTIVE' } });
  await AccountingAutomationService.ensureChartOfAccounts(prisma);
  const app = express(); app.use(express.json()); app.use(authenticateToken);
  app.use('/finance', finance); app.use('/treasury', treasury);
  server = await new Promise<any>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  url = 'http://127.0.0.1:' + server.address().port;
});
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });

it('rejects customer collections on credit notes without creating payments or journals', async () => {
  const note = await prisma.financeInvoice.create({ data: { code: 'RECON-CN', clientId: client.id, amount: 100, vatAmount: 15, grossAmount: 115, invoiceTypeCode: '381', isIssued: true, status: 'UNPAID' } });
  const journals = await prisma.journalEntry.count();
  const result = await request('/finance/invoices/' + note.id + '/payments', { idempotencyKey:'credit-note', amount: 10 });
  expect(result.status).toBe(400); expect(result.data.code).toBe('CANNOT_PAY_CREDIT_NOTE');
  expect(await prisma.payment.count({ where: { invoiceId: note.id } })).toBe(0);
  expect(await prisma.journalEntry.count()).toBe(journals);
});

it('prevents deactivating a control account carrying a balance and validates boolean input', async () => {
  const cash = await prisma.account.update({ where: { code: '1010' }, data: { balance: 100 } });
  const denied = await request('/finance/accounts/' + cash.id, { isActive: false }, 'PUT');
  expect(denied.status).toBe(400); expect(denied.data.code).toBe('CORE_ACCOUNT_NONZERO_BALANCE');
  expect((await prisma.account.findUniqueOrThrow({ where: { id: cash.id } })).isActive).toBe(true);
  expect((await request('/finance/accounts/' + cash.id, { isActive: 'false' }, 'PUT')).status).toBe(400);
});

it('gates direct progress/retention billing and honors explicit zero retention & serialized releases on projectless admin legacy path', async () => {
  const blockedIpc = await request('/treasury/contract-billing', { contractId: contract.id, entryType: 'IPC_PROGRESS', amount: 1000, retentionPct: 0 });
  expect(blockedIpc.status).toBe(409);
  expect(blockedIpc.data.code).toBe('USE_PROJECT_CLAIMS');

  const blockedRelease = await request('/treasury/contract-billing', { contractId: contract.id, entryType: 'RETENTION_RELEASE', amount: 75 });
  expect(blockedRelease.status).toBe(409);
  expect(blockedRelease.data.code).toBe('USE_PROJECT_CLAIMS');

  const legacyReason = 'Historical projectless contract reconciliation adjustment';
  const zero = await request('/treasury/contract-billing', { contractId: contract.id, entryType: 'IPC_PROGRESS', amount: 1000, retentionPct: 0, legacyReason });
  expect(zero.status).toBe(201); expect(zero.data.record.retentionHeld).toBe(0);
  const held = await request('/treasury/contract-billing', { contractId: contract.id, entryType: 'IPC_PROGRESS', amount: 1000, retentionPct: 10, legacyReason });
  expect(held.status).toBe(201); expect(held.data.record.retentionHeld).toBe(100);
  const results = await Promise.all([1, 2].map(() => request('/treasury/contract-billing', { contractId: contract.id, entryType: 'RETENTION_RELEASE', amount: 75, legacyReason })));
  expect(results.map(r => r.status).sort()).toEqual([201, 400]);
  expect(results.find(r => r.status === 400)?.data.code).toBe('RETENTION_RELEASE_EXCEEDS_HELD');
  const released = await prisma.contractBillingLedger.aggregate({ where: { contractId: contract.id, entryType: 'RETENTION_RELEASE' }, _sum: { amount: true } });
  expect(released._sum.amount).toBe(75);
});

it('requires a stable collection key and binds it to bank and date under concurrent retry', async () => {
  const inv = await prisma.financeInvoice.create({data:{code:'RETRY-AR',createdAt:new Date('2026-01-01'),clientId:client.id,amount:1000,vatAmount:150,grossAmount:1150,isIssued:true,status:'UNPAID'}});
  const ledger = await prisma.account.create({data:{code:'1099-TEST',name:'Dedicated bank',nameAr:'بنك',type:'ASSET',category:'CURRENT_ASSETS'}});
  const bank = await prisma.bankAccount.create({data:{code:'RETRY-B',bankName:'Bank',accountName:'First',accountNumber:'123',glAccountId:ledger.id}});
  const path='/finance/invoices/'+inv.id+'/payments';
  const payload={amount:100,paymentDate:'2026-04-12',bankAccountId:bank.id,reference:'Voucher 1'};
  expect((await request(path,payload)).data.code).toBe('PAYMENT_KEY_REQUIRED');
  const collect=(change={})=>request(path,{...payload,idempotencyKey:'same-transfer',...change});
  const pair=await Promise.all([collect(),collect()]);
  expect(pair.map(r=>r.status)).toEqual([200,200]);
  expect(pair.filter(r=>r.data.idempotentReplay)).toHaveLength(1);
  expect((await collect({bankAccountId:null})).status).toBe(409);
  expect((await collect({paymentDate:'2026-04-13'})).status).toBe(409);
  const payments=await prisma.payment.findMany({where:{invoiceId:inv.id}});
  expect(payments).toHaveLength(1);
  const entries=await prisma.journalEntry.findMany({where:{referenceType:'PAYMENT',referenceId:payments[0].id},include:{lines:true}});
  expect(entries).toHaveLength(1);
  expect(entries[0].lines.find(l=>l.accountId===ledger.id)?.debit).toBe(100);
  expect((await prisma.bankAccount.findUniqueOrThrow({where:{id:bank.id}})).currentBalance).toBe(100);
  const match=async (accountId:string) => {
    const recon=await request('/treasury/reconciliations',{bankAccountId:accountId,statementDate:'2026-04-13',statementBalance:100,lines:[{amount:100}]});
    expect(recon.status).toBe(201);
    return request('/treasury/reconciliations/'+recon.data.id+'/match-line',{lineId:recon.data.lines[0].id,journalEntryId:entries[0].id},'PUT');
  };
  const other=await prisma.bankAccount.create({data:{code:'RETRY-B2',bankName:'Bank',accountName:'Second',accountNumber:'456',glAccountId:ledger.id}});
  expect((await match(other.id)).status).toBe(400);
  expect((await match(bank.id)).status).toBe(200);
  expect((await collect({idempotencyKey:'another-transfer'})).status).toBe(200);
  expect(await prisma.payment.count({where:{invoiceId:inv.id}})).toBe(2);
});
