import { describe, it, expect, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'material-cost-separation-test-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('material-cost-separation');
});
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { prisma } from './utils';
import { SiteRequisitionService } from './modules/procurement/site-requisition.service';
import { materialBudget, enrichMaterialBudgets } from './services/material-budget';
import { loadMigrationManifest } from '../scripts/verify-native-postgres-helpers';
afterAll(async () => { await prisma.$disconnect(); fixture.cleanup(); });

describe('Material commitments and incurred expenses', () => {
  it('reserves budget without actual cost, releases only billed quantities, and includes price variance once', async () => {
    const project = await prisma.project.create({ data: { code: 'MAT-P', title: 'Materials', status: 'ACTIVE' } });
    const milestone = await prisma.milestone.create({ data: { code: 'MAT-M', projectId: project.id, name: 'Site work' } });
    const stage = await prisma.stage.create({ data: { code: 'MAT-S', milestoneId: milestone.id, name: 'Materials stage', estMaterials: 1000 } });
    const service = new SiteRequisitionService();
    const request = await service.createRequisition({ projectId: project.id, stageId: stage.id, requestedBy: 'Site requester', items: [{ description: 'Rebar', quantity: 10, estimatedCost: 20 }] });
    await service.approveRequisition(request.id, { id: 'different-approver', name: 'Procurement reviewer' });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stage.id } })).actMaterials).toBe(0);
    expect((await prisma.projectCost.findFirstOrThrow({ where: { sourceModule: 'SMR', sourceKey: request.code } })).actualCost).toBe(0);
    expect(await materialBudget(prisma, stage.id)).toEqual({ materialActualCost: 0, materialCommitment: 200, materialBudgetExposure: 200 });
    const po = await SiteRequisitionService.createPurchaseOrderFromRequisition({ requisitionId: request.id, supplierName: 'Approved supplier' });
    await prisma.poItem.update({ where: { id: po.items[0].id }, data: { unitPrice: 24 } });
    const bill = await prisma.vendorBill.create({ data: { code: 'MAT-BILL', vendorBillNo: 'SUP-100', supplierName: 'Approved supplier', poId: po.id, projectId: project.id, subtotal: 120, totalAmount: 138, vatAmount: 18, status: 'APPROVED', matchingStatus: 'MATCHED', billItems: { create: { poItemId: po.items[0].id, quantityBilled: 5, unitPrice: 24, totalExVat: 120 } } } });
    await prisma.projectCost.create({ data: { code: 'MAT-ACTUAL', projectId: project.id, stageId: stage.id, category: 'Materials', description: 'Matched vendor bill', actualCost: 120, sourceModule: 'PROCUREMENT', sourceKey: `PROC-VB-${bill.id}` } });
    await prisma.vendorBill.create({ data: { code: 'MAT-PENDING', vendorBillNo: 'SUP-101', supplierName: 'Approved supplier', poId: po.id, status: 'PENDING_MATCH', billItems: { create: { poItemId: po.items[0].id, quantityBilled: 5, unitPrice: 24, totalExVat: 120 } } } });
    await prisma.projectCost.create({ data: { code: 'MAT-MANUAL-EST', projectId: project.id, stageId: stage.id, category: 'Materials', description: 'Manual planning estimate', estimatedCost: 900, actualCost: 0, sourceModule: 'MANUAL' } });
    expect(await materialBudget(prisma, stage.id)).toEqual({ materialActualCost: 120, materialCommitment: 100, materialBudgetExposure: 220 });
    const report: any = { milestones: [{ stages: [{ id: stage.id, actMaterials: 0 }] }] };
    await enrichMaterialBudgets(prisma, [report]); expect(report.milestones[0].stages[0].actMaterials).toBe(120);
    const over = await service.createRequisition({ projectId: project.id, stageId: stage.id, requestedBy: 'Site requester', items: [{ description: 'More rebar', quantity: 40, estimatedCost: 20 }] });
    await expect(service.approveRequisition(over.id, 'Another reviewer')).rejects.toThrow('Budget Exceeded');
    expect((await prisma.siteMaterialRequisition.findUniqueOrThrow({ where: { id: over.id } })).status).toBe('PENDING_APPROVAL');
  });

  it('M23 repairs only derived SMR expenses with audit preimages and preserves budgets and posted journals', async () => {
    const pg = new PGlite();
    try {
      const migrations = loadMigrationManifest().migrations;
      for (const migration of migrations.slice(0, 22)) await pg.exec(fs.readFileSync(path.join('prisma/migrations', migration.name, 'migration.sql'), 'utf8'));
      await pg.exec(`
        INSERT INTO "Project" (id,code,title,"updatedAt") VALUES ('p','P','Legacy',NOW());
        INSERT INTO "Milestone" (id,code,"projectId",name,"estimatedValue","estimatedCost","updatedAt") VALUES ('m','M','p','Milestone',0,0,NOW());
        INSERT INTO "Stage" (id,code,"milestoneId",name,"estimatedValue","estMaterials","actMaterials","actualCost","updatedAt") VALUES ('s','S','m','Stage',0,1000,250,250,NOW());
        INSERT INTO "SiteMaterialRequisition" (id,code,"projectId","stageId","requestedBy",status,"updatedAt") VALUES ('r','R','p','s','Requester','APPROVED',NOW());
        INSERT INTO "ProjectCost" (id,code,"projectId","stageId",category,description,"estimatedCost","actualCost","sourceModule","sourceKey","updatedAt") VALUES ('c','C','p','s','Materials','Budget Commitment for SMR R',200,200,'SMR','R',NOW()),('manual','MANUAL','p','s','Materials','Actual delivery',0,50,'MANUAL',NULL,NOW());
        INSERT INTO "JournalEntry" (id,code,description,"referenceType","referenceId","totalDebit","totalCredit") VALUES ('j','JV-UNTOUCHED','Posted financial record','TEST','test',350,350);
      `);
      const journals = (await pg.query('SELECT * FROM "JournalEntry" ORDER BY id')).rows;
      const finalSql = fs.readFileSync(path.join('prisma/migrations', migrations[22].name, 'migration.sql'), 'utf8');
      await pg.exec('UPDATE "Stage" SET "actMaterials"=999 WHERE id=\'s\'');
      await expect(pg.exec(finalSql)).rejects.toThrow('M23 requires reconciliation');
      expect((await pg.query('SELECT "actualCost" FROM "ProjectCost" WHERE id=\'c\'')).rows).toEqual([{ actualCost: 200 }]);
      expect((await pg.query("SELECT column_name FROM information_schema.columns WHERE table_name='Proposal' AND column_name='targetMargin'")).rows).toHaveLength(0);
      await pg.exec('UPDATE "Stage" SET "actMaterials"=250 WHERE id=\'s\'');
      await pg.exec(finalSql);
      expect((await pg.query('SELECT "actualCost" FROM "ProjectCost" WHERE id=\'c\'')).rows).toEqual([{ actualCost: 0 }]);
      expect((await pg.query('SELECT "actualCost" FROM "ProjectCost" WHERE id=\'manual\'')).rows).toEqual([{ actualCost: 50 }]);
      expect((await pg.query('SELECT "actMaterials", "actualCost", "estMaterials" FROM "Stage" WHERE id=\'s\'')).rows).toEqual([{ actMaterials: 50, actualCost: 50, estMaterials: 1000 }]);
      expect((await pg.query('SELECT "actualCost" FROM "Project" WHERE id=\'p\'')).rows).toEqual([{ actualCost: 50 }]);
      expect((await pg.query<{ details: string }>('SELECT details FROM "AuditLog" WHERE action=\'COMMITMENT_RECLASSIFIED\'')).rows[0].details).toContain('200');
      expect((await pg.query('SELECT * FROM "JournalEntry" ORDER BY id')).rows).toEqual(journals);
    } finally { await pg.close(); }
  }, 60000);
});
