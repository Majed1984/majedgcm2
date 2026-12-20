import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'dashboard-workflow-fixture-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('dashboard-workflow-integrity');
});
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import dashboardRouter from './routes/dashboard';
import inventoryRouter from "./routes/inventory";
let server: Server, url: string; const users: Record<string, any> = {};
async function get(role: string, route: string) { const user = users[role]; const response = await fetch(url + route, { headers: { Authorization: `Bearer ${jwt.sign({ id: user.id, name: user.name, email: user.email, role }, JWT_SECRET)}` } }); expect(response.status, await response.clone().text()).toBe(200); return response.json() as Promise<any>; }
beforeAll(async () => {
  for (const role of ['MD / Executive Director', 'Document Controller', 'Finance Manager']) users[role] = await prisma.user.create({ data: { email: `${role.replace(/\W/g, '')}@dashboard.invalid`, name: role, role, passwordHash: 'fixture', isActive: true } });
  const equipment = await prisma.equipment.create({ data: { code: 'DASH-EQUIPMENT', name: 'Crane', type: 'Crane', dailyRate: 100, status: 'AVAILABLE' } });
  for (const [index, status] of ['DRAFT', 'SUBMITTED', 'REJECTED', 'APPROVED', 'INVOICE_READY', 'INVOICED'].entries()) await prisma.equipmentUsage.create({ data: { code: `DASH-USAGE-${index}`, equipmentId: equipment.id, date: new Date(), hoursUsed: 1, cost: (index + 1) * 10, status } });
  const po = await prisma.purchaseOrder.create({ data: { code: 'DASH-PO', supplierName: 'Supplier', status: 'APPROVED', totalAmount: 6000 } });
  for (const [index, status] of ['APPROVED', 'PAID', 'PENDING_MATCH'].entries()) await prisma.vendorBill.create({ data: { code: `DASH-BILL-${index}`, vendorBillNo: `DASH-BILL-${index}`, supplierName: 'Supplier', poId: po.id, totalAmount: (index + 1) * 1000, status } });
  const worker = await prisma.worker.create({ data: { code: 'PRIVATE-EMPLOYEE', first_name: 'Private', last_name: 'Employee', full_name: 'Private Employee', personnelDomain: 'COMPANY_EMPLOYEE' } });
  for (const [code, name, entityType, entityId, metadata] of [['PRIVATE-DOC', 'Private employee dossier', 'Worker', worker.id, null], ['PUBLIC-DOC', 'Project drawing', 'General', 'general', null], ['DELETING-DOC', 'Pending deletion document', 'General', 'general', JSON.stringify({ storageType: 'filesystem', deletionPending: true })]] as const) await prisma.document.create({ data: { code, name, entityType, entityId, expiry: new Date(Date.now() + 86400000), uploadMetadata: metadata } });
  const publicDoc = await prisma.document.findUniqueOrThrow({ where: { code: 'PUBLIC-DOC' } });
  const privateDoc = await prisma.document.findUniqueOrThrow({ where: { code: 'PRIVATE-DOC' } });
  for (const [index, doc, days] of [[0, publicDoc, 0], [1, privateDoc, 0], [2, publicDoc, 9]] as const) await prisma.auditLog.create({ data: { code: `DOC-DOWNLOAD-${index}`, action: 'document downloaded', entity: 'Document', entityId: doc.id, createdAt: new Date(Date.now() - days * 86400000) } });
  const app = express(); app.use(authenticateToken); app.use('/inventory',inventoryRouter); app.use(dashboardRouter); server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('dashboard workflow integrity', () => {
  it('counts only approved usage, retains paid bill expense and excludes paid bills from AP', async () => {
    const summary = await get('MD / Executive Director', '/summary'); expect(summary.kpis.totalExpensesYtd).toBe(3150); expect(summary.kpis.accountsPayable).toBe(1000);
    const charts = await get('MD / Executive Director', '/charts'); expect(charts.financeOverview.reduce((sum: number, month: any) => sum + month.Expenses, 0)).toBe(3150);
    const my = await get('MD / Executive Director', '/my'); expect(my.kpis.find((kpi: any) => kpi.title === 'Expenses YTD').value).toBe('SAR 3,150');
  });
  it('does not disclose personnel files or pending deletions through dashboard alerts or document counts', async () => {
    const summary = await get('Finance Manager', '/summary'); const text = JSON.stringify(summary); expect(text).not.toContain('Private employee dossier'); expect(text).not.toContain('Pending deletion document');
    const my = await get('Document Controller', '/my'); expect(my.kpis.find((kpi: any) => kpi.title === 'Registered Documents').value).toBe(1); expect(my.kpis.find((kpi: any) => kpi.title === 'Uploaded This Week').value).toBe(1); expect(my.kpis.some((kpi: any) => ['Pending Review', 'Missing Required'].includes(kpi.title))).toBe(false); expect(my.kpis.find((kpi: any) => kpi.title === 'Recent Downloads').value).toBe(1);
  });
});

it('limits actionable indicators to authorized modules and reports partial supplier delivery',async()=>{
  const po=await prisma.purchaseOrder.create({data:{code:'WATCH-PO',supplierName:'Test supplier',
    status:'PARTIALLY_RECEIVED',totalAmount:150,createdAt:new Date(Date.now()-35*86400000),
    items:{create:[{description:'Steel',quantity:3,unitPrice:50,receivedQuantity:1}]}}});
  const indicator=async()=> (await get('MD / Executive Director','/my')).indicators
    .find((row:any)=>row.label==='Open orders with unreceived quantities');
  expect(await indicator()).toMatchObject({value:1,attention:true});
  await prisma.poItem.updateMany({where:{poId:po.id},data:{receivedQuantity:3}});
  expect(await indicator()).toMatchObject({value:0,attention:false});
  const docs=await get('Document Controller','/my');
  expect(docs.indicators.some((r:any)=>r.route==='/payroll'||r.route==='/admin')).toBe(false);
});

it('distinguishes warehouse reservation shortfalls from global material drift',async()=>{
  const warehouse=await prisma.warehouse.create({data:{code:'WATCH-WH',name:'Stock review'}});
  const material=await prisma.material.create({data:{code:'WATCH-MAT',name:'Steel',unitCost:1,quantity:7}});
  await prisma.warehouseStock.create({data:{warehouseId:warehouse.id,materialId:material.id,quantity:5,reservedQuantity:6,updatedAt:new Date(0)}});
  const stock=async(q:string)=>(await get('MD / Executive Director','/inventory/stock'+q)).items.find((row:any)=>row.code===material.code);
  expect(await stock('')).toMatchObject({reservationShortfall:1,ledgerDifference:-2,availableQty:0,inactiveStock:true});
  expect(await stock('?warehouseId='+warehouse.id)).toMatchObject({ledgerDifference:null,reservationShortfall:1});
});

it('keeps the stored enquiry deadline stable across workspace and task refreshes',async()=>{
  const client=await prisma.client.create({data:{code:'WATCH-CLIENT',name:'Enquiry client'}});
  const submissionDeadline=new Date('2026-01-01T09:00:00Z');
  const item=await prisma.rfq.create({data:{clientId:client.id,code:'WATCH-RFQ',title:'Site crew',submissionDeadline}});
  for(const path of ['/my','/tasks']){
    const data=await get('MD / Executive Director',path);
    expect(data.tasks.find((t:any)=>t.id===item.id)?.dueDate).toBe(submissionDeadline.toISOString());
  }
});
