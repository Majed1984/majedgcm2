import bcrypt from "bcryptjs";
/** Creates and seeds a NEW disposable SQLite database; never accepts a database URL. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient, Prisma } from '@prisma/client';
import { ROLES } from '../src/lib/erp-engines';
const root = process.cwd();
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gcm-all-role-sandbox-'));
const database = path.join(directory, 'fixture.db');
const schema = fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');
if (!/provider\s*=\s*"sqlite"/.test(schema)) throw new Error('Sandbox reseed requires the canonical SQLite development schema.');
const schemaPath = path.join(directory, 'schema.prisma');
fs.writeFileSync(schemaPath, schema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, 'url = env("DATABASE_URL")'));
const env = { ...process.env, NODE_ENV: 'test', AUTO_SEED: 'false', DATABASE_URL: `file:${database}` };
const run = (command: string, args: string[]) => execFileSync(command, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
fs.writeFileSync(path.join(directory, 'schema.log'), run(path.join(root, 'node_modules/.bin/prisma'), ['db', 'push', '--skip-generate', '--schema', schemaPath]));
fs.writeFileSync(path.join(directory, 'seed.log'), run(process.execPath, ['--import', 'tsx', 'prisma/seed.ts']));
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
try {
  const counts: Record<string, number> = {};
  for (const model of Prisma.dmmf.datamodel.models) counts[model.name] = await (db as any)[model.name.charAt(0).toLowerCase() + model.name.slice(1)].count();
  const users = await db.user.findMany({ select: { role: true, isActive: true, passwordHash: true } });
  const roles = [...new Set(users.filter(user => user.isActive).map(user => user.role))].sort();
  if (JSON.stringify(roles) !== JSON.stringify([...ROLES].sort())) throw new Error('Sandbox does not contain every canonical active role.');
  const credentialChecks = await Promise.all(users.map(user => bcrypt.compare('Password123!', user.passwordHash)));
  if (!credentialChecks.every(Boolean)) throw new Error('A seeded demo account credential failed verification.');
  const violations = await db.$queryRawUnsafe<any[]>('PRAGMA foreign_key_check');
  if (violations.length) throw new Error('Sandbox contains foreign-key violations.');
  const moduleModels: Record<string, string[]> = {
    'Administration & governance': ['User', 'SystemSetting', 'Notification', 'AuditLog', 'NumberingSequence'],
    'CRM & commercial': ['Client', 'Contact', 'Rfq', 'RfqMessage', 'Proposal', 'ProposalVersion', 'ProposalApproval', 'ProposalFollowUp', 'Contract', 'ContractScopeRoute'],
    'Quotation transactions': ['TransactionHeader', 'TransactionParty', 'TransactionLineItem', 'TransactionFinancialSummary', 'TransactionTerms', 'TransactionClientResponsibility', 'TransactionVersion'],
    'Projects & resource requests': ['Project', 'Milestone', 'Stage', 'StageCostLineItem', 'ProjectScope', 'ProjectCost', 'ProjectAmendment', 'ProjectDocument', 'ProjectAudit', 'ProjectRequisition', 'ProjectEquipmentDispatch', 'ProjectTimeEntry', 'ProjectMembership'],
    'Manpower & attendance': ['Worker', 'WorkerCertification', 'ManpowerRequirement', 'ManpowerRequirementLine', 'DeploymentGroup', 'DeploymentGroupWorker', 'WorkerAssignment', 'MobilizationRecord', 'Attendance', 'GroupTimesheet', 'GroupTimesheetWorker', 'PayrollReadyRecord', 'InvoiceReadyRecord'],
    'Company HR & self-service': ['LeaveRequest', 'WorkerLoan', 'PayrollAdjustment', 'EmployeeContract'],
    'Payroll & salary sources': ['PayrollBatch', 'PayrollBatchSource', 'Payslip', 'CompanyPayrollSource', 'PayrollPolicy', 'StatutoryPayrollClaim'],
    'Fleet': ['Equipment', 'EquipmentAssignment', 'EquipmentUsage', 'EquipmentMaintenance', 'EquipmentFuelLog'],
    'Procurement': ['PurchaseOrder', 'PoItem', 'Grn', 'SiteMaterialRequisition', 'SiteMaterialRequisitionItem', 'VendorBill', 'VendorBillItem'],
    'Materials & warehouses': ['Material', 'MaterialMovement', 'Warehouse', 'WarehouseStock', 'StockTransfer', 'StockAdjustment', 'CycleCount', 'CycleCountItem'],
    'Sales & delivery': ['PriceList', 'PriceListItem', 'ClientPriceOverride', 'SalesOrder', 'SalesOrderItem', 'DeliveryNote', 'DeliveryNoteItem'],
    'Point of sale': ['PosSession', 'PosSale', 'PosSaleItem', 'PosPayment'],
    'Finance & invoicing': ['InvoiceRequest', 'FinanceInvoice', 'FinanceInvoiceLine', 'Payment', 'Account', 'JournalEntry', 'JournalEntryLine', 'ContractBillingLedger'],
    'Treasury & fiscal controls': ['BankAccount', 'BankReconciliation', 'BankReconciliationLine', 'PostDatedCheque', 'CodShipment', 'FinancialAdjustment', 'CurrencyRate', 'FxSettlement', 'FiscalYear', 'AccountingPeriod', 'GlBudget', 'TaxCode'],
    'Documents': ['Document'],
    'Security & payment retry state': ['ConsumedDownloadToken', 'PaymentIdempotencyRecord', 'MfaCredential', 'MfaChallenge', 'FiscalDocument', 'FiscalSequence'],
  };
  const moduleCoverage = Object.entries(moduleModels).map(([module, models]) => ({ module, models: Object.fromEntries(models.map(name => [name, counts[name]])), expectedEmpty: module === 'Security & payment retry state' }));
  if (Object.values(moduleModels).flat().some(name => typeof counts[name] !== "number")) throw new Error("Module catalog contains an unknown model.");
  const covered = new Set(Object.values(moduleModels).flat());
  if (Object.keys(counts).some(name => !covered.has(name))) throw new Error('Module coverage catalog omits a Prisma model.');
  const result = { kind: 'disposable synthetic role sandbox', modelsChecked: Object.keys(counts).length, activeRoles: roles, verifiedDemoCredentials: credentialChecks.length, foreignKeyViolations: violations.length, moduleCoverage, counts, emptyModels: Object.keys(counts).filter(name => counts[name] === 0) };
  fs.writeFileSync(path.join(directory, 'coverage.json'), JSON.stringify(result, null, 2) + '\n');
  const output = path.resolve(root, '../outputs'); fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'Role-Seed-Coverage.json'), JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(path.join(output, 'Role-Test-Database.json'), JSON.stringify({ directory, database, coverage: path.join(directory, 'coverage.json'), contains: 'Synthetic fixtures only; do not deploy demo credentials.' }, null, 2) + '\n');
  console.log(JSON.stringify({ directory, database, modelsChecked: result.modelsChecked, activeRoles: roles.length, populatedModels: result.modelsChecked - result.emptyModels.length, emptyModels: result.emptyModels, foreignKeyViolations: 0 }));
} finally { await db.$disconnect(); }
