// Regression coverage for project financial and workflow invariants.
import { beforeAll, afterAll, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'project-study-isolated-fixture-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('project-study');
});
import express from 'express';

import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import projectsRouter from './routes/projects';
import stagesRouter from './routes/stages';
import invoicesRouter from './routes/invoice_requests';
import fleetRouter from './routes/fleet';
import materialsRouter from './routes/materials';
import { projectOperation } from './services/project-operation';
import { SiteRequisitionService } from './modules/procurement/site-requisition.service';
let server: any, url: string, token: string, sequence = 0;
const actors: Record<string, any> = {};
const tokens: Record<string, string> = {};
beforeAll(async () => {
  const user = await prisma.user.create({ data: { email: 'study@fixture.invalid', name: 'Study Admin', role: 'Admin', isActive: true, passwordHash: 'fixture' } });
  token = `Bearer ${jwt.sign({ id: user.id, email: user.email, role: user.role, name: user.name }, JWT_SECRET)}`;
  for(const role of ['Admin', 'Project Manager', 'Supervisor', 'Finance Manager']) { const u = await prisma.user.create({ data: { email: role.replace(/\W/g, '') + '@control.invalid', name: role, role, passwordHash: 'fixture', isActive: true } }); actors[role] = u; tokens[role] = `Bearer ${jwt.sign({ id: u.id, email: u.email, role: u.role, name: u.name }, JWT_SECRET)}`; }
  const app = express(); app.use(express.json()); app.use(authenticateToken);
  app.use('/projects', projectsRouter); app.use('/stages', stagesRouter); app.use('/invoice-requests', invoicesRouter); app.use('/fleet', fleetRouter); app.use('/materials', materialsRouter);
  server = await new Promise<any>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { if(server) await new Promise<void>(r => server.close(() => r())); await prisma.$disconnect(); fixture.cleanup(); });
async function call(path: string, body: any, method = 'PUT') {
  const r = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', Authorization: token }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() as any };
}
async function setup() {
  const n = ++sequence;
  const p = await prisma.project.create({ data: { code: `STUDY-P-${n}`, title: 'Study only', status: 'ACTIVE', estimatedCost: 50000, contractValue: 1000 } });
  const m = await prisma.milestone.create({ data: { code: `STUDY-M-${n}`, name: 'Work', projectId: p.id, weight: 100 } });
  const s = await prisma.stage.create({ data: { code: `STUDY-S-${n}`, name: 'Stage', milestoneId: m.id, estMaterials: 20000 } });
  for(const role of ['Project Manager', 'Supervisor']) await prisma.projectMembership.create({ data: { projectId: p.id, userId: actors[role].id, assignedBy: 'TEST' } });
  return { p, m, s };
}
it('prevents completion without commercial closeout and mutation after completion', async () => {
  const { p } = await setup();
  await prisma.invoiceRequest.create({ data: { code: 'STUDY-OPEN-BILL', projectId: p.id, amount: 100, status: 'PENDING' } });
  const completed = await call(`/projects/${p.id}`, { status: 'COMPLETED' });
  const scope = await call(`/projects/${p.id}/scopes`, { title: 'Added after completion', quantity: 1, contractValue: 50 }, 'POST');
  expect(completed.status).toBe(409);
  await prisma.project.update({ where: { id: p.id }, data: { status: 'COMPLETED' } });
  expect((await call(`/projects/${p.id}/scopes`, { title: 'Closed mutation', quantity: 1 }, 'POST')).status).toBe(409);
  expect(scope.status).toBe(201);
});
it('prevents approved budget replacement through stage line items', async () => {
  const { p, s } = await setup();
  const added = await call(`/stages/${s.id}/line-items`, { itemName: 'Estimate', quantity: 1, unitPrice: 100, category: 'MATERIALS', isActual: false }, 'POST');
  const after = await prisma.project.findUniqueOrThrow({ where: { id: p.id } });
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: s.id } });
  expect(added.status).toBe(201); expect(after.estimatedCost).toBe(50000); expect(stage.estMaterials).toBe(20000);
});
it('prevents direct actual cost mutation outside the cost ledger', async () => {
  const { p, s } = await setup();
  const edited = await call(`/stages/${s.id}`, { actMaterials: 999 });
  const parent = await prisma.project.findUniqueOrThrow({ where: { id: p.id } });
  expect(edited.status).toBe(400); expect(parent.actualCost).toBe(0);
});
it('prevents approval validation drift between stage routes', async () => {
  const { p, m, s } = await setup();
  const direct = await call(`/stages/${s.id}`, { approvedProgress: 150 });
  const nested = await call(`/projects/${p.id}/milestones/${m.id}/stages/${s.id}`, { approvedProgress: 150 });
  expect(direct.status).toBe(400); expect(nested.status).toBe(400); expect((await prisma.stage.findUniqueOrThrow({ where: { id: s.id } })).approvedProgress).toBe(0);
});
it('prevents progress rollup drift for stages without weights', async () => {
  const { p, m, s } = await setup();
  await call(`/stages/${s.id}`, { progress: 60 });
  const direct = await prisma.project.findUniqueOrThrow({ where: { id: p.id } });
  await call(`/projects/${p.id}/milestones/${m.id}/stages/${s.id}`, { progress: 60 });
  const nested = await prisma.project.findUniqueOrThrow({ where: { id: p.id } });
  expect(direct.progress).toBe(60); expect(nested.progress).toBe(60);
});
it('prevents generic billing accepting contradictory IPC financial fields', async () => {
  const { p } = await setup();
  const r = await call(`/projects/${p.id}/billing`, { amount: 300, requestType: 'PROGRESS_BILLING', cumulativeWorkVal: 10000, previousWorkVal: 0, currentWorkVal: 10000, retentionRate: 10, retentionDeducted: 0, netPayable: 1 }, 'POST');
  expect(r.status).toBe(400); expect(await prisma.invoiceRequest.count({ where: { projectId: p.id } })).toBe(0);
});
it('prevents project update accepting fields absent from its schema', async () => {
  const { p } = await setup();
  const notes = await call(`/projects/${p.id}`, { notes: 'Handover note' });
  const end = await call(`/projects/${p.id}`, { actualEndDate: '2026-12-01' });
  expect(notes.status).toBe(200); expect(end.status).toBe(200);
  expect((await call(`/projects/${p.id}`, { actualEndDate: "2026-02-30" })).status).toBe(400);
});

async function asRole(role: string, path: string, body?: any, method = 'POST', key?: string) {
  const r = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', Authorization: tokens[role], ...(key ? { 'Idempotency-Key': key } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, data: await r.json() as any };
}
it('versions budget approvals, denies self review and protects allocations', async () => {
  const { p, s } = await setup(); await prisma.stage.update({ where: { id: s.id }, data: { weight: 100 } });
  const proposed = await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'BASELINE', title: 'Original plan', description: 'Approved project budget proposal', amount: 60000 }, 'POST', 'baseline-test-0001');
  expect(proposed.status).toBe(201);
  const restricted = await asRole('Supervisor', `/projects/${p.id}/controls?kind=BASELINE`, undefined, 'GET');
  expect(restricted.status).toBe(200); expect(restricted.data.items[0].payload).toBe('{}'); expect(restricted.data.items[0].amount).toBeNull(); expect(restricted.data.items[0].canReview).toBe(false);

  expect((await asRole('Project Manager', `/projects/${p.id}/controls/${proposed.data.id}/review`, { decision: 'APPROVED', note: 'Own budget', version: 0 })).status).toBe(403);
  const approved = await asRole('Admin', `/projects/${p.id}/controls/${proposed.data.id}/review`, { decision: 'APPROVED', note: 'Checked plan', version: 0 }); expect(approved.status).toBe(200);
  expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).estimatedCost).toBe(60000);
  await prisma.project.update({ where: { id: p.id }, data: { status: 'PLANNED' } });
  expect((await asRole('Project Manager', `/projects/${p.id}`, { status: 'ACTIVE' }, 'PUT')).status).toBe(200);
  expect((await call(`/projects/${p.id}`, { estimatedCost: 1 })).status).toBe(409);
  expect((await call(`/stages/${s.id}`, { estMaterials: 1 })).status).toBe(409);
  const replay = await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'BASELINE', title: 'Original plan', description: 'Approved project budget proposal', amount: 60000 }, 'POST', 'baseline-test-0001'); expect(replay.data.id).toBe(proposed.data.id);
  const stale = await asRole('Admin', `/projects/${p.id}/controls/${proposed.data.id}/review`, { decision: 'APPROVED', note: 'Again', version: 0 }); expect(stale.status).toBe(409);
});
it('serializes cumulative claims, preserves replay and enforces all creation aliases', async () => {
  const { p } = await setup();
  const first = await asRole('Project Manager', `/projects/${p.id}/ipc`, { cumulativeWorkVal: 400, retentionRate: 10 }, 'POST', 'claim-test-0001'); expect(first.status).toBe(201); expect((await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: first.data.id } })).amount).toBe(360);
  const replay = await asRole('Project Manager', `/projects/${p.id}/ipc`, { retentionRate: 10, cumulativeWorkVal: 400 }, 'POST', 'claim-test-0001'); expect(replay.data.id).toBe(first.data.id);
  expect((await asRole('Project Manager', `/projects/${p.id}/ipc`, { cumulativeWorkVal: 600 })).status).toBe(409);
  expect((await asRole('Project Manager', '/invoice-requests', { projectId: p.id, amount: 100, requestType: 'PROGRESS_BILLING', netPayable: 1 })).status).toBe(400);
  const approval = await asRole('Finance Manager', `/invoice-requests/${first.data.id}/approve`, {}); expect(approval.status).toBe(200);
  const next = await asRole('Project Manager', `/projects/${p.id}/ipc`, { cumulativeWorkVal: 600, retentionRate: 10 }); expect(next.status).toBe(201); expect((await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: next.data.id } })).previousWorkVal).toBe(400); expect((await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: next.data.id } })).amount).toBe(180);
  expect((await asRole('Project Manager', `/projects/${p.id}/ipc`, { cumulativeWorkVal: 800, advanceDeducted: 999 })).status).toBe(409);
});
it('keeps control records scoped, rejects injection and detects schedule cycles', async () => {
  const { p, m, s } = await setup(); const b = await prisma.stage.create({ data: { code: 'DEPENDENT-STAGE', name: 'Next stage', milestoneId: m.id } });
  const dependency = await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'DEPENDENCY', title: 'After foundations', description: 'Site sequence', stageId: b.id, predecessorId: s.id }, 'POST', 'dependency-test-01'); expect(dependency.status).toBe(201);
  expect((await call(`/stages/${b.id}`, { progress: 1 })).status).toBe(409);
  expect((await call(`/stages/${s.id}`, { progress: 100 })).status).toBe(200);
  expect((await call(`/stages/${b.id}`, { progress: 1 })).status).toBe(200);
  expect((await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'DEPENDENCY', title: 'Cycle', description: 'Invalid cycle', stageId: s.id, predecessorId: b.id }, 'POST', 'dependency-test-02')).status).toBe(400);
  await prisma.stage.update({ where: { id: s.id }, data: { weight: 100 } });
  expect((await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'BASELINE', title: 'Injection', description: 'Invalid field', amount: 10, allocations: [{ stageId: s.id, actMaterials: 1000 }] }, 'POST', 'baseline-injection')).status).toBe(400);
  const other = await prisma.project.create({ data: { code: 'OTHER-CONTROLS', title: 'Unassigned' } });
  expect((await asRole('Project Manager', `/projects/${other.id}/controls`, undefined, 'GET')).status).toBe(404);
  expect((await asRole('Supervisor', `/projects/${p.id}/controls`, { kind: 'RISK', title: 'Not permitted', description: 'Read only' }, 'POST', 'supervisor-no-edit')).status).toBe(403);
});
it('requires reviewed handover and financial close before archive', async () => {
  const { p, m, s } = await setup();
  await prisma.stage.update({ where: { id: s.id }, data: { progress: 100, approvedProgress: 100, weight: 100 } }); await prisma.milestone.update({ where: { id: m.id }, data: { progress: 100, approvedProgress: 100 } }); await prisma.project.update({ where: { id: p.id }, data: { progress: 100 } });
  const handover = await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'HANDOVER', title: 'Site acceptance', description: 'Work and documents accepted', reference: 'PAC-TEST' }, 'POST', 'handover-test-01'); expect(handover.status).toBe(201);
  expect((await asRole('Admin', `/projects/${p.id}/controls/${handover.data.id}/review`, { decision: 'APPROVED', note: 'Evidence reviewed', version: 0 })).status).toBe(200);
  expect((await asRole('Admin', `/projects/${p.id}`, { status: 'COMPLETED' }, 'PUT')).status).toBe(200);
  expect((await asRole('Finance Manager', `/projects/${p.id}`, { status: 'ARCHIVED' }, 'PUT')).status).toBe(409);
  const close = await asRole('Finance Manager', `/projects/${p.id}/controls`, { kind: 'FINANCIAL_CLOSE', title: 'Final reconciliation', description: 'All obligations reconciled', reference: 'CLOSE-TEST' }, 'POST', 'close-test-01'); expect(close.status).toBe(201);
  expect((await asRole('Admin', `/projects/${p.id}/controls/${close.data.id}/review`, { decision: 'APPROVED', note: 'Reconciliation checked', version: 0 })).status).toBe(200);
  expect((await asRole('Finance Manager', `/projects/${p.id}`, { status: 'ARCHIVED' }, 'PUT')).status).toBe(200);
});

it('finds older projects across server pages and groups active and planning statuses', async () => {
  const older = await prisma.project.create({ data: { code: 'PAGING-OLDER', title: 'Older searchable project', status: 'IN_PROGRESS', createdAt: new Date('2020-01-01') } });
  await prisma.projectMembership.create({ data: { projectId: older.id, userId: actors['Project Manager'].id, assignedBy: 'FIXTURE' } });
  const rows = await prisma.project.createMany({ data: Array.from({ length: 105 }, (_, i) => ({ code: 'PAGING-' + i, title: 'Portfolio ' + i, status: i % 2 ? 'ACTIVE' : 'DRAFT' })) }); expect(rows.count).toBe(105);
  const response = await fetch(url + '/projects?pageSize=12&page=1&search=Older%20searchable&status=ACTIVE', { headers: { Authorization: token } }); const data: any = await response.json(); expect(data.total).toBe(1); expect(data.items[0].id).toBe(older.id);
  const page = await fetch(url + '/projects?page=9&pageSize=12', { headers: { Authorization: token } }); const pageData: any = await page.json(); expect(pageData.total).toBeGreaterThan(100); expect(pageData.items.length).toBeGreaterThan(0);
});
it('loads bounded histories with authoritative totals and keeps summary payloads small', async () => {
  const { p } = await setup(); await prisma.projectCost.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ code: 'HISTORY-COST-' + i, projectId: p.id, description: 'Cost ' + i, category: 'MATERIALS', actualCost: 1 })) });
  const first = await asRole('Admin', `/projects/${p.id}?workspace=costs&page=1`, undefined, 'GET'); expect(first.status).toBe(200); expect(first.data.costs).toHaveLength(50); expect(first.data._pagination.total).toBe(60);
  const second = await asRole('Admin', `/projects/${p.id}?workspace=costs&page=2`, undefined, 'GET'); expect(second.data.costs).toHaveLength(10); expect(new Set([...first.data.costs, ...second.data.costs].map((c: any) => c.id)).size).toBe(60);
  const summary = await asRole('Admin', `/projects/${p.id}?workspace=overview`, undefined, 'GET'); expect(summary.status).toBe(200); expect(summary.data.costs).toBeUndefined(); expect(summary.data._count.costs).toBe(60);
});
it('applies approved scope and stage allocation revisions atomically', async () => {
  const { p, s } = await setup(); await prisma.stage.update({ where: { id: s.id }, data: { weight: 100 } });
  const proposed = await asRole('Project Manager', `/projects/${p.id}/controls`, { kind: 'BASELINE', title: 'Revised allocation', description: 'Proposed scope and cost allocation', amount: 60000, allocations: [{ stageId: s.id, estMaterials: 30000 }], scopePlan: [{ title: 'Concrete work', quantity: 10, unit: 'm3', contractValue: 900 }] }, 'POST', 'scope-budget-revision'); expect(proposed.status).toBe(201);
  expect((await prisma.stage.findUniqueOrThrow({ where: { id: s.id } })).estMaterials).toBe(20000);
  const approved = await asRole('Admin', `/projects/${p.id}/controls/${proposed.data.id}/review`, { decision: 'APPROVED', version: 0, note: 'Commercial scope and cost allocation checked' }); expect(approved.status).toBe(200);
  expect((await prisma.stage.findUniqueOrThrow({ where: { id: s.id } })).estMaterials).toBe(30000); expect(await prisma.projectScope.count({ where: { projectId: p.id } })).toBe(1);
  expect((await call(`/projects/${p.id}/scopes`, { title: 'Unauthorized live scope', quantity: 1 }, 'POST')).status).toBe(409);
});
it('ends direct assignments without erasing history or changing salary eligibility', async () => {
  const { p } = await setup(); const worker = await prisma.worker.create({ data: { code: 'END-DIRECT-WORKER', first_name: 'Direct', last_name: 'Engineer', full_name: 'Direct Engineer', personnelDomain: 'COMPANY_EMPLOYEE', status: 'ACTIVE' } });
  const a = await prisma.workerAssignment.create({ data: { code: 'END-DIRECT-ASSIGNMENT', worker_id: worker.id, projectId: p.id, project_id: p.id, start_date: new Date('2026-01-01'), status: 'ACTIVE' } });
  const ended = await asRole('Project Manager', `/projects/${p.id}/personnel/${a.id}/end`, { endDate: '2026-11-01', note: 'Transfer to another project' }); expect(ended.status).toBe(200); expect(ended.data.status).toBe('ENDED'); expect(await prisma.workerAssignment.count({ where: { id: a.id } })).toBe(1);
  const after = await prisma.worker.findUniqueOrThrow({ where: { id: worker.id } }); expect(after.personnelDomain).toBe('COMPANY_EMPLOYEE');
});

it('blocks legacy department entry points on completed projects while retaining source closeout', async () => {
  const { p } = await setup(); await prisma.project.update({ where: { id: p.id }, data: { status: 'COMPLETED' } });
  const equipment = await prisma.equipment.create({ data: { code: 'LEGACY-CLOSED-EQUIPMENT', name: 'Closed project equipment', type: 'Excavator', dailyRate: 100, status: 'AVAILABLE' } });
  const assignment = await asRole('Admin', '/fleet/assignments', { equipmentId: equipment.id, assignmentType: 'PROJECT', projectId: p.id, startDate: '2026-11-01', dailyRate: 100 }); expect(assignment.status).toBe(409);
  expect(await prisma.equipmentAssignment.count({ where: { projectId: p.id } })).toBe(0); expect((await prisma.equipment.findUniqueOrThrow({ where: { id: equipment.id } })).status).toBe('AVAILABLE');
  await expect(SiteRequisitionService.createRequisition({ projectId: p.id, requestedBy: 'Fixture', items: [{ description: 'No closed-project supply', quantity: 1, unit: 'PCS', estimatedCost: 1 }] })).rejects.toMatchObject({ httpStatus: 409 });
  expect(await prisma.siteMaterialRequisition.count({ where: { projectId: p.id } })).toBe(0);
  const material = await prisma.material.create({ data: { code: 'CLOSED-STOCK-ROLLBACK', name: 'Closed project stock', unit: 'PCS', quantity: 10, unitCost: 5 } });
  const issued = await asRole('Admin', `/materials/${material.id}/issue`, { quantity: 2, projectId: p.id }); expect(issued.status).toBe(409);
  expect((await prisma.material.findUniqueOrThrow({ where: { id: material.id } })).quantity).toBe(10); expect(await prisma.materialMovement.count({ where: { materialId: material.id } })).toBe(0);

  const client = await prisma.client.create({ data: { code: 'CLOSED-SOURCE-CLI', name: 'Source client' } }); const contract = await prisma.contract.create({ data: { code: 'CLOSED-SOURCE-CON', title: 'Source contract', clientId: client.id, status: 'ACTIVE', value: 1000 } });
  const data = { code: 'CLOSED-SOURCE-REQ', project_id: p.id, client_id: client.id, contract_id: contract.id, request_title: 'Historical supply', request_date: new Date(), required_start_date: new Date(), requested_by: 'Fixture', status: 'ACTIVE' };
  await expect(projectOperation(prisma, 'manpowerRequirement', 'create', { data })).rejects.toMatchObject({ httpStatus: 409 });
  const historical = await prisma.manpowerRequirement.create({ data });
  expect((await projectOperation(prisma, 'manpowerRequirement', 'update', { where: { id: historical.id }, data: { status: 'CLOSED' } })).status).toBe('CLOSED');
  const active = await setup(); const moved = await prisma.manpowerRequirement.create({ data: { ...data, code: 'ACTIVE-RETARGET-REQ', project_id: active.p.id } });
  await expect(projectOperation(prisma, 'manpowerRequirement', 'update', { where: { id: moved.id }, data: { project_id: { set: p.id } } })).rejects.toMatchObject({ httpStatus: 409 });
  expect((await prisma.manpowerRequirement.findUniqueOrThrow({ where: { id: moved.id } })).project_id).toBe(active.p.id);
  await prisma.project.update({ where: { id: p.id }, data: { status: 'ARCHIVED' } });
  await expect(projectOperation(prisma, 'manpowerRequirement', 'update', { where: { id: historical.id }, data: { status: 'CANCELLED' } })).rejects.toMatchObject({ httpStatus: 409 });

});

it('keeps fleet fuel costs and their reversal consistent with project actual totals', async () => {
  const { p } = await setup(); const equipment = await prisma.equipment.create({ data: { code: 'FUEL-PROJECTION-EQ', name: 'Fuel projection fixture', type: 'Excavator', dailyRate: 100, status: 'AVAILABLE' } });
  const response = await asRole('Admin', '/fleet/fuel-logs', { equipmentId: equipment.id, projectId: p.id, logDate: '2026-11-01', liters: 5, unitPrice: 10 }); expect(response.status).toBe(201);
  expect((await asRole('Admin', `/fleet/fuel-logs/${response.data.id}/reverse`, {})).status).toBe(409);
  expect((await asRole('Finance Manager', `/fleet/fuel-logs/${response.data.id}/approve`, {})).status).toBe(200);
  expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(50);
  expect((await asRole('Admin', `/fleet/fuel-logs/${response.data.id}`, undefined, 'DELETE')).status).toBe(409);
  expect((await asRole('Admin', `/fleet/fuel-logs/${response.data.id}/reverse`, {})).status).toBe(200);
  expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(0); expect(await prisma.projectCost.count({ where: { projectId: p.id } })).toBe(0);
});

it('blocks financial close for direct supplier obligations and invalidates stale closeout before archive',async()=>{
 const {p}=await setup();await prisma.project.update({where:{id:p.id},data:{status:'COMPLETED',actualCost:100}});
 const po=await prisma.purchaseOrder.create({data:{code:'DIRECT-CLOSE-PO',projectId:p.id,supplierName:'Fixture supplier',totalAmount:100,status:'FULLY_RECEIVED'}});
 const bill=await prisma.vendorBill.create({data:{code:'DIRECT-CLOSE-BILL',vendorBillNo:'TEST-001',supplierName:'Fixture supplier',poId:po.id,projectId:p.id,totalAmount:100,subtotal:100,status:'PENDING_MATCH'}});
 const cost=await prisma.projectCost.create({data:{code:'DIRECT-CLOSE-COST',projectId:p.id,category:'MATERIALS',description:'Matched supplier source',sourceModule:'PROCUREMENT',actualCost:100}});
 const request=await asRole('Finance Manager',`/projects/${p.id}/controls`,{kind:'FINANCIAL_CLOSE',title:'Supplier closeout',description:'Reconcile source obligations',reference:'FIN-001'},'POST','supplier-close-001');expect(request.status).toBe(201);
 expect((await asRole('Admin',`/projects/${p.id}/controls/${request.data.id}/review`,{decision:'APPROVED',note:'Not yet paid',version:0})).status).toBe(409);
 await prisma.vendorBill.update({where:{id:bill.id},data:{status:'PAID',matchingStatus:'MATCHED'}});
 const line=await prisma.poItem.create({data:{poId:po.id,description:'Delivered line',quantity:2,receivedQuantity:2,unitPrice:50}});
 const partial=await prisma.vendorBillItem.create({data:{billId:bill.id,poItemId:line.id,quantityBilled:1,unitPrice:50,totalExVat:50}});
 expect((await asRole('Admin',`/projects/${p.id}/controls/${request.data.id}/review`,{decision:'APPROVED',note:'Remaining received quantity is not billed',version:0})).status).toBe(409);
 await prisma.vendorBillItem.update({where:{id:partial.id},data:{quantityBilled:2,totalExVat:100}});

 expect((await asRole('Admin',`/projects/${p.id}/controls/${request.data.id}/review`,{decision:'APPROVED',note:'Source settlement checked',version:0})).status).toBe(200);
 await prisma.projectCost.update({where:{id:cost.id},data:{actualCost:200}});await prisma.project.update({where:{id:p.id},data:{actualCost:200}});
 expect((await asRole('Finance Manager',`/projects/${p.id}`,{status:'ARCHIVED'},'PUT')).status).toBe(409);
 const revised=await asRole('Finance Manager',`/projects/${p.id}/controls`,{kind:'FINANCIAL_CLOSE',title:'Revised source closeout',description:'Source correction reviewed',reference:'FIN-002'},'POST','supplier-close-002');expect(revised.status).toBe(201);
 expect((await asRole('Admin',`/projects/${p.id}/controls/${revised.data.id}/review`,{decision:'APPROVED',note:'Revised source evidence checked',version:0})).status).toBe(200);
 expect((await asRole('Finance Manager',`/projects/${p.id}`,{status:'ARCHIVED'},'PUT')).status).toBe(200);
});

it('keeps retained and advance balances open while allowing capped retention settlement after site completion',async()=>{
 const {p}=await setup();await prisma.project.update({where:{id:p.id},data:{status:'COMPLETED'}});
 await prisma.invoiceRequest.create({data:{code:'CLOSE-HELD-RETENTION',projectId:p.id,amount:90,status:'INVOICED',requestType:'PROGRESS_BILLING',retentionDeducted:10}});
 await prisma.invoiceRequest.create({data:{code:'CLOSE-ADVANCE-BALANCE',projectId:p.id,amount:20,status:'INVOICED',requestType:'ADVANCE_PAYMENT'}});
 await prisma.invoiceReadyRecord.create({data:{code:'CLOSE-UNISSUED-SOURCE',projectId:p.id,amount:25,status:'PENDING'}});
 const response=await fetch(url+`/projects/${p.id}/workflow`,{headers:{Authorization:tokens['Finance Manager']}});const ready:any=await response.json();expect(response.status).toBe(200);
 for(const key of ['retention','advance','unissuedSources'])expect(ready.financialItems.find((i:any)=>i.key===key).count).toBe(1);
 await prisma.projectCloseoutChecklist.upsert({where:{projectId:p.id},update:{},create:{projectId:p.id,finalAcceptanceStatus:'APPROVED',contractVerified:true,punchListClosed:true,asBuiltDocsApproved:true}});
 const release=await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'RETENTION_RELEASE',amount:10,description:'Contract retention release'},'POST','retention-close-001');expect(release.status).toBe(201);
 expect((await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'RETENTION_RELEASE',amount:1},'POST','retention-close-002')).status).toBe(400);
 expect((await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'MANUAL',amount:1},'POST')).status).toBe(409);
 const closure=await asRole('Finance Manager',`/projects/${p.id}/controls`,{kind:'FINANCIAL_CLOSE',title:'Unsettled closeout',description:'Attempt with pending balances',reference:'OPEN-BALANCES'},'POST','unsettled-close-001');expect(closure.status).toBe(201);
 expect((await asRole('Admin',`/projects/${p.id}/controls/${closure.data.id}/review`,{decision:'APPROVED',note:'Balances still require settlement',version:0})).status).toBe(409);
 await prisma.project.update({where:{id:p.id},data:{status:'ARCHIVED'}});
 expect((await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'RETENTION_RELEASE',amount:1},'POST','retention-close-003')).status).toBe(409);
});

it('transfers only eligible balances with independent Finance approval and retains an actionable settlement register after archive',async()=>{
 const {p}=await setup();await prisma.project.update({where:{id:p.id},data:{status:'COMPLETED'}});
 const client=await prisma.client.create({data:{code:'SETTLEMENT-CLIENT',name:'Settlement fixture'}});
 const claim=await prisma.invoiceRequest.create({data:{code:'TRANSFER-CLAIM',projectId:p.id,amount:90,retentionDeducted:10,requestType:'PROGRESS_BILLING',status:'INVOICED'}});
 const invoice=await prisma.financeInvoice.create({data:{code:'TRANSFER-INVOICE',clientId:client.id,requestId:claim.id,amount:90,status:'UNPAID'}});
 await prisma.payment.create({data:{code:'TRANSFER-PARTIAL-PAY',invoiceId:invoice.id,amount:40}});await prisma.financeInvoice.update({where:{id:invoice.id},data:{status:'PARTIAL'}});
 const body={kind:'FINANCIAL_CLOSE',title:'Approved settlement handoff',description:'Specified balances remain collectible; no writeoff',reference:'FIN-TRANSFER-001',closeoutPolicy:'TRANSFER_TO_SETTLEMENT',ownerId:actors['Finance Manager'].id,targetDate:'2099-12-31'};
 expect((await asRole('Project Manager',`/projects/${p.id}/controls`,body,'POST','transfer-pm-denied')).status).toBe(403);
 expect((await asRole('Finance Manager',`/projects/${p.id}/controls`,{...body,ownerId:null},'POST','transfer-no-owner')).status).toBe(400);
 const close=await asRole('Finance Manager',`/projects/${p.id}/controls`,body,'POST','transfer-close-001');expect(close.status).toBe(201);
 expect((await asRole('Finance Manager',`/projects/${p.id}/controls/${close.data.id}/review`,{decision:'APPROVED',note:'Self approval forbidden',version:0})).status).toBe(403);
 const source=await prisma.invoiceReadyRecord.create({data:{code:'TRANSFER-UNISSUED',projectId:p.id,amount:1}});
 expect((await asRole('Admin',`/projects/${p.id}/controls/${close.data.id}/review`,{decision:'APPROVED',note:'Unissued work cannot transfer',version:0})).status).toBe(409);
 await prisma.invoiceReadyRecord.update({where:{id:source.id},data:{status:'CANCELLED'}});
 expect((await asRole('Admin',`/projects/${p.id}/controls/${close.data.id}/review`,{decision:'APPROVED',note:'Reviewed owner, due date and all source balances',version:0})).status).toBe(200);
 const register=await prisma.projectControlRecord.findFirstOrThrow({where:{projectId:p.id,kind:'SETTLEMENT',status:'OPEN'}});expect(register.ownerId).toBe(actors['Finance Manager'].id);expect(JSON.parse(register.payload).snapshot.invoices[0].id).toBe(invoice.id);expect(JSON.parse(register.payload).snapshot.invoices[0].remainingAmount).toBe(50);
 expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:invoice.id}})).status).toBe('PARTIAL');expect((await prisma.invoiceRequest.findUniqueOrThrow({where:{id:claim.id}})).retentionDeducted).toBe(10);
 expect((await asRole('Finance Manager',`/projects/${p.id}`,{status:'ARCHIVED'},'PUT')).status).toBe(200);
 expect((await asRole('Finance Manager',`/projects/${p.id}/controls/${register.id}/review`,{decision:'RESOLVED',note:'Evidence alone is not settlement',version:0})).status).toBe(409);
 await prisma.projectCloseoutChecklist.upsert({where:{projectId:p.id},update:{},create:{projectId:p.id,finalAcceptanceStatus:'APPROVED',contractVerified:true,punchListClosed:true,asBuiltDocsApproved:true}});
 const release=await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'RETENTION_RELEASE',amount:10,description:'Transferred retained balance'},'POST','transfer-release-001');expect(release.status).toBe(201);
 expect((await asRole('Project Manager',`/projects/${p.id}/billing`,{requestType:'MANUAL',amount:1},'POST')).status).toBe(409);
 // Fixture-only settlement represents completed source-module transactions, not a register writeoff.
 await prisma.invoiceRequest.update({where:{id:release.data.id},data:{status:'INVOICED'}});await prisma.financeInvoice.update({where:{id:invoice.id},data:{status:'PAID'}});
 expect((await asRole('Project Manager',`/projects/${p.id}/controls/${register.id}/review`,{decision:'RESOLVED',note:'Not Finance',version:0})).status).toBe(403);
 expect((await asRole('Finance Manager',`/projects/${p.id}/controls/${register.id}/review`,{decision:'RESOLVED',note:'Source settlement confirmed under FIN-PAY-001',version:0})).status).toBe(200);
 expect((await prisma.projectControlRecord.findUniqueOrThrow({where:{id:register.id}})).status).toBe('RESOLVED');
});
