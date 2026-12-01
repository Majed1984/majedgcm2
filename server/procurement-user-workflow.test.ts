import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'procurement-user-workflow-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('procurement-user-workflow');
});
import { prisma } from './utils';
import { SiteRequisitionService } from './modules/procurement/site-requisition.service';
let sequence = 0;
async function setup() {
  const n = ++sequence;
  const client = await prisma.client.create({ data: { code: `PROC-CLI-${n}`, name: 'Fixture project client' } });
  const project = await prisma.project.create({ data: { code: `PROC-PROJ-${n}`, title: 'Fixture project', clientId: client.id, status: 'ACTIVE' } });
  const req = await prisma.siteMaterialRequisition.create({ data: { code: `PROC-SMR-${n}`, projectId: project.id, requestedBy: 'Requester', status: 'APPROVED', items: { create: [{ description: 'Rebar', quantity: 10, estimatedCost: 20, unit: 'PCS' }] } } });
  return { project, req };
}
beforeAll(async () => { await prisma.$connect(); });
afterAll(async () => { await prisma.$disconnect(); fixture.cleanup(); });
describe('procurement user workflow integrity', () => {
  it('cancellation releases only this requisition provenance and preserves similarly named project costs', async () => {
    const one = await setup(), other = await setup();
    const own = await prisma.projectCost.create({ data: { code: 'PROC-OWN', projectId: one.project.id, category: 'Materials', description: 'SMR commitment', estimatedCost: 200, actualCost: 0, sourceModule: 'SMR', sourceKey: one.req.code } });
    const manual = await prisma.projectCost.create({ data: { code: 'PROC-MANUAL', projectId: one.project.id, category: 'Materials', description: `Manual cost mentioning ${one.req.code}`, estimatedCost: 0, actualCost: 75, sourceModule: 'MANUAL' } });
    const unrelated = await prisma.projectCost.create({ data: { code: 'PROC-UNRELATED', projectId: other.project.id, category: 'Materials', description: `Reference ${one.req.code}`, estimatedCost: 0, actualCost: 90, sourceModule: 'SMR', sourceKey: one.req.code } });
    const result = await new SiteRequisitionService().rejectOrCancelRequisition(one.req.id, 'CANCEL', 'No longer required');
    expect(result.releasedCommitmentCount).toBe(1);
    expect(await prisma.projectCost.findUnique({ where: { id: own.id } })).toBeNull();
    expect(await prisma.projectCost.findUnique({ where: { id: manual.id } })).not.toBeNull();
    expect(await prisma.projectCost.findUnique({ where: { id: unrelated.id } })).not.toBeNull();
  });
  it('retries purchase-order creation without duplicating orders or issuing to a different supplier', async () => {
    const { req } = await setup();
    const first = await SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: req.id, supplierName: 'Steel supplier' });
    const retry = await SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: req.id, supplierName: 'Steel supplier' });
    expect(retry.id).toBe(first.id); expect(first.items[0].requisitionItemId).toBeTruthy();
    expect(await prisma.purchaseOrder.count({ where: { requisitionId: req.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entity: 'PurchaseOrder', entityId: first.id, action: 'CREATE' } })).toBe(1);
    await expect(SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: req.id, supplierName: 'Different supplier' })).rejects.toThrow('different terms');
  });
  it('rolls back the order, lines and numbering if the requisition status update fails', async () => {
    const { req } = await setup();
    const numberingBefore = await prisma.numberingSequence.findMany({ orderBy: { recordType: 'asc' } });
    await prisma.$executeRawUnsafe(`CREATE TRIGGER procurement_fixture_failure BEFORE UPDATE ON "SiteMaterialRequisition" WHEN NEW.id = '${req.id}' AND NEW.status = 'PO_CREATED' BEGIN SELECT RAISE(ABORT, 'fixture status failure'); END`);
    try {
      await expect(SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: req.id, supplierName: 'Supplier' })).rejects.toThrow();
      expect(await prisma.purchaseOrder.count({ where: { requisitionId: req.id } })).toBe(0);
      expect((await prisma.siteMaterialRequisition.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('APPROVED');
      expect(await prisma.numberingSequence.findMany({ orderBy: { recordType: 'asc' } })).toEqual(numberingBefore);
    } finally { await prisma.$executeRawUnsafe('DROP TRIGGER procurement_fixture_failure'); }
    const retried = await SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: req.id, supplierName: 'Supplier' });
    expect(retried.items).toHaveLength(1);
  });
});
