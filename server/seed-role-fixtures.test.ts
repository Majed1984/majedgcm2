import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('seed-role-fixtures');
});
import { PrismaClient, Prisma } from '@prisma/client';
import { ROLES } from '../src/lib/erp-engines';
const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
function reseed() {
  // Explicit runner-owned URL: never resolve a configured application database.
  if (!process.env.DATABASE_URL?.includes('gcm-seed-role-fixtures-')) throw new Error('Refusing non-fixture seed target.');
  execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', AUTO_SEED: 'false' }, encoding: 'utf8', stdio: 'pipe', timeout: 120000, maxBuffer: 16 * 1024 * 1024,
  });
}
beforeAll(async () => { await db.$connect(); });
afterAll(async () => { await db.$disconnect(); fixture.cleanup(); });
describe('reseeded role fixtures', () => {
  it('replaces a used project-time fixture and restores exactly the canonical 17 user roles', async () => {
    reseed();
    const roles = await db.user.findMany({ select: { role: true, isActive: true } });
    expect(roles).toHaveLength(ROLES.length); expect(roles.every(user => user.isActive)).toBe(true);
    expect(roles.map(user => user.role).sort()).toEqual([...ROLES].sort());
    const viewer = await db.user.findUniqueOrThrow({ where: { email: 'viewer@gcm.com' } });
    const employee = await db.worker.findUniqueOrThrow({ where: { userId: viewer.id }, include: { hrContracts: true } });
    expect(employee.personnelDomain).toBe('COMPANY_EMPLOYEE'); expect(employee.payroll_eligibility).toBe(true);
    expect(employee.hrContracts[0].basicSalary).toBe(Number(employee.base_salary));
    expect(await db.worker.count({ where: { personnelDomain: 'MANPOWER_WORKER' } })).toBeGreaterThan(0);
    const modelCounts: Record<string, number> = {};
    for (const model of Prisma.dmmf.datamodel.models) modelCounts[model.name] = await (db as any)[model.name.charAt(0).toLowerCase() + model.name.slice(1)].count();
    expect(Object.keys(modelCounts)).toHaveLength(Prisma.dmmf.datamodel.models.length);
    expect(Object.keys(modelCounts).filter(name => modelCounts[name] === 0).sort()).toEqual([
      'ConsumedDownloadToken',
      'FiscalDocument',
      'FiscalSequence',
      'GrnCharge',
      'GrnItem',
      'IdempotencyRecord',
      'JournalBalanceException',
      'MfaChallenge',
      'MfaCredential',
      'PaymentIdempotencyRecord',
      'PurchaseOrderCharge',
      'PurchaseReturn',
      'PurchaseReturnItem',
      'QuoteMarginApproval',
      'RfqLineSourcing',
      'SalesReturn',
      'SalesReturnItem',
      'StockInTransit',
      'VendorCreditBalance',
    ]);
    expect(await db.$queryRawUnsafe('PRAGMA foreign_key_check')).toEqual([]);
    const refresh = () => execFileSync(process.execPath, ['--import','tsx','prisma/seed-projects.ts'], {
      env: {...process.env,NODE_ENV:'test'}, stdio:'pipe', timeout:120000
    });
    const before = await db.contract.findMany({orderBy:{id:'asc'}});
    const shared = await db.project.findUniqueOrThrow({where:{code:'PRJ-DEMO-ROLE-WORKFLOW'}});
    refresh();
    expect(await db.contract.findMany({orderBy:{id:'asc'}})).toEqual(before);
    expect(await db.project.findUnique({where:{id:shared.id}})).toEqual(shared);
    expect(await db.project.count()).toBe(72);
    expect(await db.projectActivity.count()).toBe(1070);
    expect(await db.projectActivity.count({where:{activityType:"GROUP"}})).toBe(214);
    expect(await db.projectActivity.count({where:{activityType:"MILESTONE",durationDays:0}})).toBe(214);
    expect(await db.projectActivity.count({where:{totalFloatDays:{gt:0}}})).toBeGreaterThan(0);
    expect(await db.activityDependency.count()).toBe(998);
    expect(await db.projectActivity.count({where:{actualFinishDate:{not:null},OR:[{freeFloatDays:{not:0}},{totalFloatDays:{not:0}}]}})).toBe(0);
    const held=await db.scheduleBaseline.findMany({where:{project:{status:"ON_HOLD"}}});
    expect(held).toHaveLength(4);
    for (const b of held) expect(Date.parse(b.forecastFinishDate!)-Date.parse(b.plannedFinishDate!)).toBe(14*86400000);
    expect(await db.$queryRawUnsafe('SELECT r.id FROM SiteMaterialRequisition r JOIN Stage s ON r.stageId=s.id JOIN Milestone m ON m.id=s.milestoneId WHERE m.projectId<>r.projectId')).toEqual([]);
    const claim=await db.invoiceRequest.findUniqueOrThrow({where:{code:'PM-QTY-001'}});
    const reserved=await db.claimQuantityReservation.aggregate({where:{invoiceRequestId:claim.id},_sum:{reservedQty:true,reservedAmount:true}});
    expect(reserved._sum).toEqual({reservedQty:500,reservedAmount:100000});
    expect(claim.netPayable).toBe(90000);
    expect(claim.cumulativeWorkVal).toBe(0);
    const reviewer = await db.user.findFirstOrThrow({where:{role:"Finance Manager"}});
    const {assertProjectClaimApproval} = await import("./services/project-claims");
    await db.$transaction(tx=>assertProjectClaimApproval(tx,claim.id,reviewer));
    await db.project.update({where:{id:claim.projectId},data:{notes:'User edit'}});
    expect(refresh).toThrow(/edited portfolio/);
    expect((await db.project.findUniqueOrThrow({where:{id:claim.projectId}})).notes).toBe('User edit');
    const plantTime=await db.equipmentTimesheet.findUniqueOrThrow({where:{code:'ETS-DEMO-ENTERPRISE'}});
    expect(plantTime.status).toBe('DRAFT');expect(plantTime.projectCostId).toBeNull();expect(plantTime.journalEntryId).toBeNull();
    expect((await db.gosiRemittance.findUniqueOrThrow({where:{code:'GOSI-DEMO-ENTERPRISE'}})).status).toBe('DRAFT');
    const final=await db.finalSettlement.findUniqueOrThrow({where:{code:'FINAL-DEMO-ENTERPRISE'}});
    expect(final.status).toBe('DRAFT');expect(final.monthlyWageBase).toBe(8600);expect(final.leaveEncashment).toBe(6020);expect(final.journalEntryId).toBeNull();expect(final.netSettlement).toBeCloseTo(final.eosbAward+final.leaveEncashment-final.loanOffset,2);
    const plantPart=await db.material.findUniqueOrThrow({where:{code:'PART-DEMO-ENTERPRISE'}});expect(plantPart.quantity).toBe(4);
    expect((await db.warehouseStock.findFirstOrThrow({where:{materialId:plantPart.id}})).quantity).toBe(4);

    const source = await db.companyPayrollSource.findFirstOrThrow({ where: { workerId: employee.id }, include: { payrollBatch: { include: { payslips: true } } } });
    expect(source.payrollBatch.status).toBe('DRAFT'); expect(source.payrollBatch.totalAmount).toBe(JSON.parse(source.snapshot).netSalary);
    for (const code of ['JV-DEMO-REFUND', 'JV-DEMO-FX', 'JV-DEMO-LOAN', 'JV-DEMO-EQ-OPEN', 'JV-DEMO-EQ-DEP', 'JV-DEMO-PART-OPEN', 'JV-DEMO-PART-ISSUE', 'JV-DEMO-VENDOR-ACCRUAL']) {
      const journal = await db.journalEntry.findUniqueOrThrow({ where: { code }, include: { lines: true } });
      expect(journal.totalDebit).toBe(journal.totalCredit);
      expect(journal.lines.reduce((sum, line) => sum + line.debit, 0)).toBe(journal.totalDebit);
      expect(journal.lines.reduce((sum, line) => sum + line.credit, 0)).toBe(journal.totalCredit);
    }
    expect(await db.leaveRequest.count({ where: { workerId: employee.id } })).toBeGreaterThan(0);
    expect(await db.workerLoan.count({ where: { workerId: employee.id } })).toBeGreaterThan(0);
    expect(await db.payrollAdjustment.count({ where: { workerId: employee.id } })).toBeGreaterThan(0);
    expect((await db.rfq.groupBy({ by: ['enquiryCategory'] })).map(group => group.enquiryCategory).sort()).toEqual(['EQUIPMENT', 'MANPOWER', 'MATERIAL', 'PROJECT']);
    const baselineTimeCount = await db.projectTimeEntry.count(); expect(baselineTimeCount).toBeGreaterThan(0);
    const project = await db.project.findFirstOrThrow();
    const worker = await db.worker.findFirstOrThrow();
    const native = await db.groupTimesheet.findFirst();
    const assignment = await db.workerAssignment.create({ data: { code: 'RESEED-PROJECT-ASSIGNMENT', projectId: project.id, project_id: project.id, worker_id: worker.id, start_date: new Date('2026-11-01'), status: 'ACTIVE' } });
    await db.projectTimeEntry.create({ data: { code: 'RESEED-PROJECT-TIME', projectId: project.id, assignmentId: assignment.id, workerId: worker.id, workDate: new Date('2026-11-15'), regularHours: 8, submittedById: 'fixture-reviewer', submittedBy: 'Fixture reviewer', nativeTimesheetId: native?.id || null } });
    expect(await db.projectTimeEntry.count()).toBe(baselineTimeCount + 1);
    reseed();
    expect(await db.projectTimeEntry.count()).toBe(baselineTimeCount);
    expect(await db.workerAssignment.findUnique({ where: { id: assignment.id } })).toBeNull();
    expect((await db.user.findMany({ select: { role: true } })).map(user => user.role).sort()).toEqual([...ROLES].sort());
    expect(await db.project.count()).toBeGreaterThan(0); expect(await db.worker.count()).toBeGreaterThan(0);
  }, 240000);
});
