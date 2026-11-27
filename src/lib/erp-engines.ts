// Lazy accessor for prisma on Node.js server environments to allow isomorphic client-side RBAC usage
let _prisma: any = null;
async function getDb(client?: any) {
  if (client) return client;
  if (!_prisma && typeof window === "undefined") {
    try {
      const dbMod = await import("../../server/db");
      _prisma = dbMod.prisma;
    } catch {
      _prisma = null;
    }
  }
  return _prisma;
}

// ==========================================
// 1. AUTO CODE / NUMBERING ENGINE
// ==========================================

const PREFIX_MAP: Record<string, string> = {
  Client: "CL",
  Vendor: "V",
  Rfq: "RFQ",
  Proposal: "PROP",
  ProposalFollowUp: "FUP",
  Contract: "CON",
  Project: "PRJ",
  PRJ: "PRJ",
  Milestone: "MS",
  MS: "MS",
  Stage: "STG",
  STG: "STG",
  ProjectCost: "PCOST",
  PCOST: "PCOST",
  COST: "PCOST",
  BillingRequest: "BREQ",
  BREQ: "BREQ",
  ProjectAmendment: "PAMD",
  PAMD: "PAMD",
  ProjectDocument: "PDOC",
  PDOC: "PDOC",
  InvoiceReadyRecord: "IR",
  InvoiceReady: "IR",
  IR: "IR",
  InvoiceRequest: "REQ",
  FinanceInvoice: "INV",
  JournalEntry: "JV",
  JV: "JV",
  Payment: "PAYM",
  PurchaseOrder: "PO",
  PO: "PO",
  Grn: "GRN",
  Material: "MAT",
  MaterialMovement: "MOV",
  Equipment: "EQP",
  EquipmentAssignment: "ASN",
  EquipmentUsage: "USG",
  EquipmentMaintenance: "MNT",
  PayrollBatch: "BAT",
  Payslip: "SLP",
  TransactionHeader: "TXN",
  TXN: "TXN",
  Document: "DOC",
  AuditLog: "AUD"
};

const CANONICAL_RECORD_TYPE: Record<string, string> = {
  PRJ: "Project",
  MS: "Milestone",
  STG: "Stage",
  PCOST: "ProjectCost",
  COST: "ProjectCost",
  BREQ: "BillingRequest",
  PAMD: "ProjectAmendment",
  PDOC: "ProjectDocument",
  IR: "InvoiceReadyRecord",
  InvoiceReady: "InvoiceReadyRecord",
  JV: "JournalEntry",
  PO: "PurchaseOrder",
  TXN: "TransactionHeader"
};

export async function generateCode(recordType: string, _module: string, branchCode?: string, client?: any): Promise<string> {
  const canonicalType = CANONICAL_RECORD_TYPE[recordType] || recordType;
  const db = client || await getDb();
  if (!db) {
    const fallbackSeq = Math.floor(100000 + Math.random() * 900000);
    const prefix = PREFIX_MAP[canonicalType] || PREFIX_MAP[recordType] || canonicalType.slice(0, 3).toUpperCase();
    const year = new Date().getFullYear();
    return branchCode ? `${prefix}-${branchCode}-${year}-${fallbackSeq}` : `${prefix}-${year}-${fallbackSeq}`;
  }
  const prefix = PREFIX_MAP[canonicalType] || PREFIX_MAP[recordType] || canonicalType.slice(0, 3).toUpperCase();
  const year = new Date().getFullYear();

  let code = "";
  try {
    let numbering = await db.numberingSequence.upsert({
      where: { recordType: canonicalType },
      update: { sequence: { increment: 1 } },
      create: { recordType: canonicalType, prefix, year, sequence: 2000 }
    });

    if (numbering.sequence < 2000) {
      numbering = await db.numberingSequence.update({
        where: { recordType: canonicalType },
        data: { sequence: 2000 + numbering.sequence }
      });
    }

    const seqStr = String(numbering.sequence).padStart(6, "0");
    code = branchCode 
      ? `${prefix}-${branchCode}-${year}-${seqStr}`
      : `${prefix}-${year}-${seqStr}`;

    // Log audit event (skip for AuditLog to avoid infinite loops and skip if inside a child tx client)
    if (canonicalType !== "AuditLog" && !client) {
      logAudit(
        "auto_code_generated",
        "NumberingSequence",
        numbering.id,
        `Auto-generated code ${code} for type ${canonicalType}`,
        "SYSTEM"
      ).catch(() => {});
    }
  } catch (err) {
    const fallbackSeq = Math.floor(100000 + Math.random() * 900000);
    code = branchCode
      ? `${prefix}-${branchCode}-${year}-${fallbackSeq}`
      : `${prefix}-${year}-${fallbackSeq}`;
  }

  return code;
}

// ==========================================
// 2. RBAC ENGINE
// ==========================================

export type Role =
  | "MD / Executive Director"
  | "Admin"
  | "Sales Manager"
  | "Salesperson"
  | "Team Lead"
  | "Project Manager"
  | "Supervisor"
  | "Manpower Manager"
  | "HR / Payroll"
  | "Fleet Manager"
  | "Procurement Manager"
  | "Finance Manager"
  | "Collector"
  | "Document Controller"
  | "Reports User"
  | "System Admin"
  | "Viewer";

export const ROLES: Role[] = [
  "MD / Executive Director",
  "Admin",
  "Sales Manager",
  "Salesperson",
  "Team Lead",
  "Project Manager",
  "Supervisor",
  "Manpower Manager",
  "HR / Payroll",
  "Fleet Manager",
  "Procurement Manager",
  "Finance Manager",
  "Collector",
  "Document Controller",
  "Reports User",
  "System Admin",
  "Viewer"
];

// Permissions map
// module -> actions allowed for roles
export interface PermissionRule {
  roles: Role[];
}

export const PERMISSIONS: Record<string, Record<string, Role[]>> = {
  crm: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    delete: ["MD / Executive Director", "Admin", "System Admin"]
  },
  rfqs: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Project Manager", "Team Lead", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"],
    delete: ["MD / Executive Director", "Admin", "System Admin"]
  },
  proposals: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"]
  },
  transactions: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"]
  },
  contracts: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Finance Manager", "Project Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin"]
  },
  projects: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead", "Supervisor", "Manpower Manager", "Fleet Manager", "Procurement Manager", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Project Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead"],
    approve: ["MD / Executive Director", "Admin", "System Admin"]
  },
  manpower: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "HR / Payroll", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "HR / Payroll"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "HR / Payroll"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll"]
  },
  payroll: {
    view: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll", "Finance Manager", "Reports User"],
    create: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"]
  },
  fleet: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin"]
  },
  procurement: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Finance Manager", "Project Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Project Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"]
  },
  materials: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager"]
  },
  finance: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Collector", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Collector"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"]
  },
  documents: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Document Controller", "Project Manager", "Sales Manager", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Document Controller", "Project Manager", "Sales Manager", "Finance Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Document Controller"],
    delete: ["MD / Executive Director", "Admin", "System Admin"]
  },
  reports: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Project Manager", "Sales Manager", "HR / Payroll", "Reports User", "Manpower Manager", "Fleet Manager", "Procurement Manager"]
  },
  admin: {
    view: ["MD / Executive Director", "Admin", "System Admin"],
    edit: ["MD / Executive Director", "Admin", "System Admin"]
  },
  dashboard: {
    view: ROLES
  },
  ai: {
    view: ROLES
  }
};

export function normalizeRole(role: string): string | null {
  if (!role) return null;
  const upper = role.trim().toUpperCase();
  if (upper === "ADMIN") return "Admin";
  if (upper === "SYSTEM ADMIN") return "System Admin";
  if (upper.includes("MD") || upper.includes("EXECUTIVE")) return "MD / Executive Director";
  if (upper === "HR / PAYROLL" || upper === "HR/PAYROLL" || upper === "HR" || upper === "PAYROLL") return "HR / Payroll";
  if (upper === "FINANCE MANAGER") return "Finance Manager";
  if (upper === "FLEET MANAGER") return "Fleet Manager";
  if (upper === "PROCUREMENT MANAGER") return "Procurement Manager";
  if (upper === "MANPOWER MANAGER") return "Manpower Manager";
  if (upper === "REPORTS USER") return "Reports User";
  if (upper === "VIEWER") return "Viewer";
  
  const matched = ROLES.find(r => r.toUpperCase() === upper);
  return matched || null;
}

export function hasPermission(role: string, module: string, action: string = "view"): boolean {
  const normRole = normalizeRole(role);
  if (!normRole) return false;
  // System Admin & Admin & MD have global access to almost everything
  if (normRole === "Admin" || normRole === "System Admin" || normRole === "MD / Executive Director") {
    // Check if exceptions or if they just have true
    return true;
  }

  // Dashboard and AI copilot are accessible to all authentic roles
  if (module === "dashboard" || module === "ai") {
    return true;
  }

  const modRules = PERMISSIONS[module];
  if (!modRules) return false;

  const effAction = action === "read" ? "view" : action;
  const allowedRoles = modRules[effAction];
  if (!allowedRoles) return false;

  return allowedRoles.includes(normRole as Role);
}

/**
 * Validates that the requester/creator cannot approve their own request
 */
export function validateApprover(creatorId: string, approverId: string): boolean {
  if (!creatorId || !approverId) return true;
  return creatorId !== approverId;
}

// ==========================================
// 3. MASKING ENGINE
// ==========================================

export function shouldMask(
  role: string,
  sensitiveCategory: "finance_totals" | "payroll_salaries" | "procurement_costs" | "projects" | "fleet_rates"
): boolean {
  const normRole = normalizeRole(role);
  if (!normRole) return true;
  if (normRole === "Admin" || normRole === "System Admin" || normRole === "MD / Executive Director") {
    return false;
  }

  if (sensitiveCategory === "finance_totals") {
    // Only Sales Manager, Finance Manager can see financial contract/proposal gross values
    return !["Finance Manager", "Sales Manager"].includes(normRole);
  }

  if (sensitiveCategory === "payroll_salaries") {
    // Only HR/Payroll, Finance Manager can see salaries
    return !["HR / Payroll", "Finance Manager"].includes(normRole);
  }

  if (sensitiveCategory === "procurement_costs") {
    // Only Procurement Manager, Finance Manager, Project Manager can see buying costs
    return !["Procurement Manager", "Finance Manager", "Project Manager"].includes(normRole);
  }

  if (sensitiveCategory === "projects") {
    // Only Executive, Finance Manager, Project Manager can view project financial costs & contract values
    // Roles lacking financial clearance: Site Supervisor, Salesperson, Field Inspector, Document Controller, Viewer, etc.
    return !["Finance Manager", "Project Manager"].includes(normRole);
  }

  if (sensitiveCategory === "fleet_rates") {
    // Only Executive, Finance Manager, Fleet Manager can view equipment rental rates and repair costs
    // Non-managerial roles have these fields masked
    return !["Finance Manager", "Fleet Manager"].includes(normRole);
  }

  return true;
}

export function maskValue<T>(
  value: T,
  role: string,
  sensitiveCategory: "finance_totals" | "payroll_salaries" | "procurement_costs" | "projects" | "fleet_rates"
): T | string {
  const normRole = normalizeRole(role) || "";
  if (shouldMask(normRole, sensitiveCategory)) {
    return "Restricted";
  }
  return value;
}

// ==========================================
// 4. AUDIT ENGINE
// ==========================================

export async function logAudit(
  action: string,
  entity: string,
  entityId: string,
  details: string,
  user: string = "SYSTEM"
) {
  try {
    const db = await getDb();
    if (!db) return;
    const year = new Date().getFullYear();
    let numbering;
    try {
      numbering = await db.numberingSequence.upsert({
        where: { recordType: "AuditLog" },
        update: { sequence: { increment: 1 } },
        create: { recordType: "AuditLog", prefix: "AUD", year, sequence: 100 }
      });
    } catch {
      numbering = { sequence: Math.floor(100000 + Math.random() * 900000) };
    }

    const code = `AUD-${year}-${String(numbering.sequence).padStart(6, "0")}`;

    try {
      await db.auditLog.create({
        data: {
          code,
          action,
          entity,
          entityId,
          details: `[User: ${user}] ${details}`
        }
      });
    } catch (e: any) {
      if (e?.code === "P2002") {
        // Retry with timestamp suffix to guarantee uniqueness
        const uniqueCode = `AUD-${year}-${Date.now().toString().slice(-6)}`;
        await db.auditLog.create({
          data: {
            code: uniqueCode,
            action,
            entity,
            entityId,
            details: `[User: ${user}] ${details}`
          }
        });
      }
    }
  } catch (err) {
    console.warn("Failed to log audit event:", err);
  }
}

// ==========================================
// 5. DOCUMENT ENGINE BASE
// ==========================================

export function getDocumentDownloadUrl(docCode: string): { signedUrl: string; expiry: Date; status: string } {
  const expiry = new Date();
  expiry.setHours(expiry.getHours() + 1); // 1 hour link expiry placeholder

  return {
    signedUrl: `https://gcm-cloud-storage.internal/signed-link/${docCode}?signature=sandbox_placeholder_token`,
    expiry,
    status: "Cloud storage pending production verification."
  };
}

// ==========================================
// 6. INVOICE-READY ENGINE BASE
// ==========================================

export interface CreateInvoiceReadyInput {
  sourceModule: string; // e.g. "timesheets", "milestones", "fleet"
  sourceType: string;   // e.g. "timesheet_approved", "milestone_completed"
  clientId: string;
  contractId: string;
  projectId?: string;
  milestoneId?: string;
  stageId?: string;
  description: string;
  amount: number;
  createdBy?: string;
}

export async function createInvoiceReadyRecord(input: CreateInvoiceReadyInput) {
  const db = await getDb();
  if (!db) throw new Error("Database not available in this context");
  const code = await generateCode("InvoiceReadyRecord", "finance");
  const vatRate = 0.15; // 15% standard VAT in Gulf region
  const vatAmount = parseFloat((input.amount * vatRate).toFixed(2));
  const totalAmount = parseFloat((input.amount + vatAmount).toFixed(2));

  const record = await db.invoiceReadyRecord.create({
    data: {
      code,
      sourceModule: input.sourceModule,
      sourceType: input.sourceType,
      source_module: (input.sourceModule || "PROJECTS").toUpperCase(),
      source_type: (input.sourceType || "MILESTONE").toUpperCase(),
      clientId: input.clientId,
      client_id: input.clientId,
      contractId: input.contractId,
      contract_id: input.contractId,
      projectId: input.projectId || null,
      project_id: input.projectId || null,
      milestoneId: input.milestoneId || null,
      stageId: input.stageId || null,
      description: input.description,
      amount: input.amount,
      vatAmount,
      totalAmount,
      billing_amount: input.amount,
      total_billing: input.amount,
      total_billable_hours: 0,
      status: "PENDING",
      createdBy: input.createdBy || "SYSTEM"
    }
  });

  await logAudit(
    "invoice-ready created",
    "InvoiceReadyRecord",
    record.id,
    `Invoice-ready record ${code} created from module ${input.sourceModule} (SR ${totalAmount})`,
    input.createdBy || "SYSTEM"
  );

  return record;
}
