import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

const ENTITY_MODULE_MAP: Record<string, string> = {
  Client: "crm",
  Contact: "crm",
  Rfq: "rfqs",
  RfqMessage: "rfqs",
  RfqLineSourcing: "rfqs",
  Proposal: "proposals",
  ProposalApproval: "proposals",
  VendorQuoteBid: "proposals",
  Contract: "contracts",
  Project: "projects",
  ProjectRequisition: "projects",
  ProjectTimeEntry: "projects",
  Milestone: "projects",
  Stage: "projects",
  Amendment: "projects",
  ProjectAmendment: "projects",
  ProjectControlRecord: "projects",
  BoqItem: "projects",
  BoqMeasurement: "projects",
  Subcontract: "projects",
  SubcontractIpc: "projects",
  SubcontractBackcharge: "projects",
  ProjectWipRun: "projects",
  DailySiteReport: "projects",
  ProjectRfi: "projects",
  ProjectSnagItem: "projects",
  InvoiceRequest: "projects",
  ProjectCost: "projects",
  ProjectDocument: "projects",
  ProjectLocation: "projects",
  ProjectSector: "projects",
  ProjectCalendar: "projects",
  ScheduleBaseline: "projects",
  ScheduleImportBatch: "projects",
  ProjectActivity: "projects",
  ActivityDependency: "projects",
  ActivityBoqLink: "projects",
  BoqLocationAllocation: "projects",
  ProjectReadinessGate: "projects",
  ProgressMeasurementEntry: "projects",
  ProjectDelayEvent: "projects",
  ClaimQuantityReservation: "projects",
  ProjectCloseoutChecklist: "projects",
  Worker: "manpower",
  Timesheet: "manpower",
  GroupTimesheet: "manpower",
  ManpowerRequirement: "manpower",
  WorkerAssignment: "manpower",
  MobilizationRecord: "manpower",
  AccommodationCamp: "manpower",
  CampRoom: "manpower",
  CampBedAssignment: "manpower",
  WorkerCertification: "manpower",
  ManpowerVendorAccrual: "manpower",
  Payslip: "payroll",
  PayrollBatch: "payroll",
  PayrollReadyRecord: "payroll",
  WorkerAdvance: "payroll",
  WorkerDeduction: "payroll",
  FinalSettlement: "payroll",
  GosiRemittance: "payroll",
  Equipment: "fleet",
  EquipmentUsage: "fleet",
  EquipmentAssignment: "fleet",
  EquipmentMaintenance: "fleet",
  EquipmentFuelLog: "fleet",
  EquipmentInspection: "fleet",
  EquipmentTimesheet: "fleet",
  EquipmentPmPlan: "fleet",
  MaintenancePartIssue: "fleet",
  PurchaseOrder: "procurement",
  PurchaseOrderCharge: "procurement",
  PoItem: "procurement",
  Grn: "procurement",
  GrnItem: "procurement",
  GrnCharge: "procurement",
  VendorBill: "procurement",
  VendorInvoice: "procurement",
  PurchaseReturn: "procurement",
  PurchaseReturnItem: "procurement",
  VendorCreditBalance: "procurement",
  SiteMaterialRequisition: "procurement",
  Supplier: "procurement",
  Material: "materials",
  MaterialMovement: "materials",
  Warehouse: "materials",
  StockTransfer: "materials",
  StockInTransit: "materials",
  StockAdjustment: "materials",
  CycleCount: "materials",
  SalesOrder: "rfqs",
  DeliveryNote: "rfqs",
  SalesReturn: "rfqs",
  SalesReturnItem: "rfqs",
  PriceList: "rfqs",
  TransactionHeader: "proposals",
  QuoteMarginApproval: "rfqs",
  LeaveRequest: "payroll",
  WorkerLoan: "payroll",
  PayrollAdjustment: "payroll",
  EmployeeContract: "payroll",
  BankAccount: "finance",
  BankReconciliation: "finance",
  PostDatedCheque: "finance",
  CodShipment: "finance",
  FinancialAdjustment: "finance",
  CurrencyRate: "finance",
  FxSettlement: "finance",
  FiscalYear: "finance",
  AccountingPeriod: "finance",
  GlBudget: "finance",
  TaxCode: "finance",
  ContractBillingLedger: "finance",
  FinanceInvoice: "finance",
  Payment: "finance",
  InvoiceReadyRecord: "finance",
  JournalEntry: "finance",
  Account: "finance",
  Document: "documents",
  Report: "reports",
  User: "admin",
  SystemSettings: "admin",
  SystemSetting: "admin",
  SystemConfig: "admin",
  NumberingSequence: "admin",
};

export function sanitizeAuditLogsForRole(logs: any[], role: string): any[] {
  const isAdmin = hasPermission(role, "admin", "view");
  const maskFinance = shouldMask(role, "finance_totals");
  const maskPayroll = shouldMask(role, "payroll_salaries");
  const maskProcurement = shouldMask(role, "procurement_costs");
  const maskFleet = shouldMask(role, "fleet_rates");

  const redactMonetary = (text: string | null | undefined): string => {
    if (!text) return "";
    return text
      .replace(/(?:SAR|SR|\$)\s*-?[\d,]+(?:\.\d+)?/gi, "Restricted")
      .replace(/-?[\d,]+(?:\.\d+)?\s*(?:SAR|SR)/gi, "Restricted")
      .replace(/(?:Value|Amount|Cost|Salary|Net|Gross|VAT|Price|Total|Balance|Debit|Credit)\s*[:=]\s*-?[\d,]+(?:\.\d+)?/gi, (m) => {
        const sep = m.includes("=") ? "=" : ":";
        const label = m.split(sep)[0].trim();
        return `${label}${sep} Restricted`;
      })
      .replace(/"(value|amount|cost|salary|net|gross|vat|price|total|balance|debit|credit)"\s*:\s*-?[\d.]+/gi, '"$1":"Restricted"');
  };

  return logs
    .filter((log) => {
      if (isAdmin) return true;
      const mod = ENTITY_MODULE_MAP[log.entity];
      if (!mod) return false;
      return hasPermission(role, mod, "view");
    })
    .map((log) => {
      const mod = ENTITY_MODULE_MAP[log.entity] || "";
      const needsRedaction =
        (maskFinance && ["finance", "proposals", "contracts", "projects", "crm", "rfqs"].includes(mod)) ||
        (maskPayroll && ["payroll", "manpower"].includes(mod)) ||
        (maskProcurement && ["procurement", "materials", "projects"].includes(mod)) ||
        (maskFleet && mod === "fleet");

      if (!needsRedaction) return log;
      if (maskPayroll && ['payroll', 'manpower'].includes(mod)) return { ...log, details: 'Restricted payroll audit details' };
      return {
        ...log,
        details: redactMonetary(log.details),
      };
    });
}

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (
    !hasPermission(role, "admin", "view") &&
    !hasPermission(role, "manpower", "view") &&
    !hasPermission(role, "projects", "view") &&
    !hasPermission(role, "finance", "view") &&
    !hasPermission(role, "payroll", "view") &&
    !hasPermission(role, "procurement", "view") &&
    !hasPermission(role, "crm", "view") &&
    !hasPermission(role, "contracts", "view") &&
    !hasPermission(role, "proposals", "view") &&
    !hasPermission(role, "rfqs", "view") &&
    !hasPermission(role, "documents", "view") &&
    !hasPermission(role, "fleet", "view") &&
    !hasPermission(role, "materials", "view") &&
    !hasPermission(role, "reports", "view")
  ) {
    return res.status(403).json({ error: "Access denied" });
  }
  const { entity, entityId, search } = req.query;
  const isAdmin = hasPermission(role, "admin", "view");
  const allowedEntities = isAdmin
    ? null
    : Object.entries(ENTITY_MODULE_MAP)
        .filter(([, mod]) => hasPermission(role, mod, "view"))
        .map(([ent]) => ent);

  if (allowedEntities && allowedEntities.length === 0) {
    return res.json([]);
  }
  if (entity && allowedEntities && !allowedEntities.includes(String(entity))) {
    return res.json([]);
  }

  const where: any = {};
  if (entity) where.entity = String(entity);
  else if (allowedEntities) where.entity = { in: allowedEntities };
  if (entityId) where.entityId = String(entityId);
  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: search ? 400 : 150,
  });
  let sanitized = sanitizeAuditLogsForRole(logs, role);
  if (search) {
    const q = String(search).toLowerCase();
    sanitized = sanitized.filter((l) =>
      String(l.details || "").toLowerCase().includes(q) ||
      String(l.action || "").toLowerCase().includes(q) ||
      String(l.entity || "").toLowerCase().includes(q) ||
      String(l.code || "").toLowerCase().includes(q)
    );
  }
  res.json(sanitized.slice(0, 100));
});

export default router;
