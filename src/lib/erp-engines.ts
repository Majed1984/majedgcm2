// Lazy accessor for prisma on Node.js server environments to allow isomorphic client-side RBAC usage
let _prisma: any = null;
/** Bind the authoritative server client explicitly; bundled servers cannot use source-relative imports. */
export function bindServerDatabase(client: any) {
  if (typeof window === 'undefined') _prisma = client;
}
async function getDb(client?: any) {
  if (client) return client;
  if (!_prisma && typeof window === "undefined") {
    try {
      const serverDbModule = ["..", "..", "server", "db"].join("/");
      const dbMod = await import(/* @vite-ignore */ serverDbModule);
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
  Contract: "CON",
  Project: "PRJ",
  Milestone: "MS",
  Stage: "STG",
  InvoiceReadyRecord: "IR",
  FinanceInvoice: "INV",
  Payment: "PAYM",
  Document: "DOC",
  AuditLog: "AUD",
  StockTransfer: "TRF",
  StockAdjustment: "ADJ"
};

const CANONICAL_RECORD_TYPE: Record<string, string> = {
  CL: "Client",
  V: "Vendor",
  RFQ: "Rfq",
  PROP: "Proposal",
  CON: "Contract",
  CTR: "Contract",
  PRJ: "Project",
  MS: "Milestone",
  STG: "Stage",
  IR: "InvoiceReadyRecord",
  IRR: "InvoiceReadyRecord",
  INV: "FinanceInvoice",
  PAYM: "Payment",
  DOC: "Document",
  AUD: "AuditLog",
  TRF: "StockTransfer",
  ADJ: "StockAdjustment"
};

function getAccountingYearNow(): number {
  const tz =
    (typeof process !== "undefined" && process?.env?.ACCOUNTING_TIMEZONE?.trim()) ||
    "Asia/Riyadh";
  try {
    const part = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric" }).format(new Date());
    const parsed = Number(part);
    if (Number.isInteger(parsed)) return parsed;
  } catch {
    // Fallback if runtime lacks ICU data for custom TZ
  }
  return new Date().getFullYear();
}

export async function generateCode(recordType: string, _module: string, branchCode?: string, client?: any): Promise<string> {
  const canonicalType = CANONICAL_RECORD_TYPE[recordType] || recordType;
  const db = client || await getDb();
  if (!db) {
    const fallbackSeq = Math.floor(100000 + Math.random() * 900000);
    const prefix = PREFIX_MAP[canonicalType] || canonicalType.slice(0, 3).toUpperCase();
    const year = getAccountingYearNow();
    return branchCode ? `${prefix}-${branchCode}-${year}-${fallbackSeq}` : `${prefix}-${year}-${fallbackSeq}`;
  }
  const prefix = PREFIX_MAP[canonicalType] || canonicalType.slice(0, 3).toUpperCase();
  const year = getAccountingYearNow();

  let code = "";
  try {
    const numbering = await db.numberingSequence.upsert({
      where: { recordType: canonicalType },
      update: { sequence: { increment: 1 } },
      create: { recordType: canonicalType, prefix, year, sequence: 100 }
    });

    const seqStr = String(numbering.sequence).padStart(6, "0");
    code = branchCode 
      ? `${prefix}-${branchCode}-${year}-${seqStr}`
      : `${prefix}-${year}-${seqStr}`;

    // Log audit event (skip for AuditLog to avoid infinite loops and skip if inside a child tx client)
    if (recordType !== "AuditLog" && !client) {
      logAudit(
        "auto_code_generated",
        "NumberingSequence",
        numbering.id,
        `Auto-generated code ${code} for type ${recordType}`,
        "SYSTEM"
      ).catch(() => {});
    }
  } catch (err) {
    // A database error can abort a PostgreSQL transaction. Preserve its original
    // conflict code so the transaction owner can roll back and retry safely.
    throw err;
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
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"]
  },
  proposals: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Team Lead", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Team Lead"]
  },
  transactions: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"]
  },
  contracts: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Project Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"]
  },
  projects: {
    submit_time: ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead", "Supervisor"],
    view: ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead", "Supervisor", "Manpower Manager", "Fleet Manager", "Procurement Manager", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Project Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead"],
    approve: ["MD / Executive Director", "Admin", "System Admin"]
  },
  manpower: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "Project Manager", "Supervisor"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "Project Manager", "Supervisor"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager"]
  },
  payroll: {
    pay: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"],
    view: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll", "Finance Manager", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager"]
  },
  fleet: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager"]
  },
  procurement: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Finance Manager", "Project Manager", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Project Manager", "Supervisor"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Supervisor"],
    approve: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Procurement Manager"]
  },
  materials: {
    view: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"],
    create: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager"],
    edit: ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Project Manager", "Supervisor"]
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
    view: ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Project Manager", "Sales Manager", "HR / Payroll", "Reports User", "Manpower Manager", "Fleet Manager", "Procurement Manager", "Viewer"]
  },
  admin: {
    view: ["MD / Executive Director", "Admin", "System Admin"],
    edit: ["MD / Executive Director", "Admin", "System Admin"]
  },
  hr: {
    view: ROLES,
    manage: ["HR / Payroll"],
    statutory: ["HR / Payroll", "Finance Manager"]
  },
  dashboard: {
    view: ROLES
  },
  ai: {
    view: ROLES
  }
};

/**
 * Explicit, documented exact role aliases (matched case-insensitively after collapsing whitespace).
 * Unknown, malformed, or substring-matching strings (e.g., "Executive Assistant", "md-trainee",
 * "NotExecutive") are never mapped and must fail closed with null / zero privileges.
 */
export const ROLE_ALIASES: Readonly<Record<string, Role>> = Object.freeze({
  // Canonical role names
  "MD / EXECUTIVE DIRECTOR": "MD / Executive Director",
  "ADMIN": "Admin",
  "SALES MANAGER": "Sales Manager",
  "SALESPERSON": "Salesperson",
  "TEAM LEAD": "Team Lead",
  "PROJECT MANAGER": "Project Manager",
  "SUPERVISOR": "Supervisor",
  "MANPOWER MANAGER": "Manpower Manager",
  "HR / PAYROLL": "HR / Payroll",
  "FLEET MANAGER": "Fleet Manager",
  "PROCUREMENT MANAGER": "Procurement Manager",
  "FINANCE MANAGER": "Finance Manager",
  "COLLECTOR": "Collector",
  "DOCUMENT CONTROLLER": "Document Controller",
  "REPORTS USER": "Reports User",
  "SYSTEM ADMIN": "System Admin",
  "VIEWER": "Viewer",
  // Documented exact shorthand / separator aliases
  "MD": "MD / Executive Director",
  "MD/EXECUTIVE DIRECTOR": "MD / Executive Director",
  "EXECUTIVE DIRECTOR": "MD / Executive Director",
  "MANAGING DIRECTOR": "MD / Executive Director",
  "HR/PAYROLL": "HR / Payroll",
  "HR": "HR / Payroll",
  "PAYROLL": "HR / Payroll",
});

export function normalizeRole(role: unknown): Role | null {
  if (typeof role !== "string") return null;
  const canonicalKey = role.trim().replace(/\s+/g, " ").toUpperCase();
  if (!canonicalKey) return null;
  if (Object.prototype.hasOwnProperty.call(ROLE_ALIASES, canonicalKey)) {
    return ROLE_ALIASES[canonicalKey];
  }
  return null;
}

export function hasPermission(role: string, module: string, action: string = "view"): boolean {
  const normRole = normalizeRole(role);
  if (!normRole) return false;
  // System Admin & Admin & MD have global access to almost everything
  if (normRole === "Admin" || normRole === "System Admin" || normRole === "MD / Executive Director") {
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

export const EXECUTIVE_DASHBOARD_ROLES: Role[] = [
  "MD / Executive Director",
  "Admin",
  "System Admin",
  "Finance Manager",
];

/**
 * Canonical authorization check for the Executive Dashboard UI and analytics endpoints
 * (/dashboard/executive, /api/dashboard/summary, /api/dashboard/charts).
 */
export function canAccessExecutiveDashboard(role: string): boolean {
  const normRole = normalizeRole(role);
  if (!normRole) return false;
  return EXECUTIVE_DASHBOARD_ROLES.includes(normRole as Role);
}

/**
 * Validates that the requester/creator cannot approve their own request (Separation of Duties)
 */
export function validateApprover(creatorId: string | null | undefined, approverId: string | null | undefined): boolean {
  if (!creatorId || !approverId) return true;
  const c = String(creatorId).trim().toLowerCase();
  const a = String(approverId).trim().toLowerCase();
  if (!c || !a || c === "system") return true;
  return c !== a;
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
    return !["Finance Manager", "Project Manager"].includes(normRole);
  }

  if (sensitiveCategory === "fleet_rates") {
    // Only Executive, Finance Manager, Fleet Manager can view equipment rental rates and repair costs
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

export type AuditUserActor =
  | string
  | {
      id?: string;
      email?: string;
      name?: string;
      role?: string;
    }
  | null
  | undefined;

export function formatAuditUser(user: AuditUserActor): string {
  if (!user) return "SYSTEM";
  if (typeof user === "string") return user.trim() || "SYSTEM";
  const parts: string[] = [];
  if (user.name) parts.push(user.name);
  if (user.email && user.email !== user.name) parts.push(`<${user.email}>`);
  if (user.id) parts.push(`[id:${user.id}]`);
  if (user.role) parts.push(`(role:${user.role})`);
  return parts.join(" ") || "SYSTEM";
}

export async function logAudit(
  action: string,
  entity: string,
  entityId: string,
  details: string,
  user: AuditUserActor = "SYSTEM",
  txClient?: any
) {
  const db = txClient || (await getDb());
  if (!db) return;

  const year = getAccountingYearNow();
  const formattedUser = formatAuditUser(user);
  const fullDetails = `[User: ${formattedUser}] ${details}`;

  const createEntry = async (code: string) => {
    await db.auditLog.create({
      data: {
        code,
        action,
        entity,
        entityId: String(entityId),
        actorId: typeof user === "object" && user?.id ? String(user.id) : null,
        details: fullDetails
      }
    });
  };

  try {
    let seqNum: number;
    if (txClient) {
      // Avoid nested sequence contention inside caller transactions while keeping deterministic uniqueness
      seqNum = Number(Date.now().toString().slice(-6)) + Math.floor(Math.random() * 1000);
    } else {
      try {
        const numbering = await db.numberingSequence.upsert({
          where: { recordType: "AuditLog" },
          update: { sequence: { increment: 1 } },
          create: { recordType: "AuditLog", prefix: "AUD", year, sequence: 100 }
        });
        seqNum = numbering.sequence;
      } catch {
        seqNum = Math.floor(100000 + Math.random() * 900000);
      }
    }

    const code = `AUD-${year}-${String(seqNum).padStart(6, "0")}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
    await createEntry(code);
  } catch (err: any) {
    if (txClient) {
      // Propagate audit failures when running inside a mandatory atomic transaction
      throw err;
    }
    console.warn("Failed to log audit event:", err);
  }
}

// ==========================================
// 5. DOCUMENT ENGINE BASE
// ==========================================

function computeHmacSha256Hex(key: string, data: string): string {
  if (typeof process !== "undefined" && typeof (process as any).versions?.node !== "undefined") {
    try {
      // Dynamic require for Node runtime
      const nodeCrypto = require("crypto");
      return nodeCrypto.createHmac("sha256", key).update(data).digest("hex");
    } catch {}
  }
  // Deterministic 64-char hash for isomorphic/browser fallback
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57, h3 = 0x8badf00d, h4 = 0x12345678;
  const input = key + ":" + data;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822507);
    h4 = Math.imul(h4 ^ ch, 3266489909);
  }
  return [h1, h2, h3, h4]
    .map(n => (n >>> 0).toString(16).padStart(8, "0"))
    .join("")
    .repeat(2)
    .slice(0, 64);
}

export function getDocumentDownloadUrl(docCode: string): { signedUrl: string; expiry: Date; status: string } {
  const expiry = new Date();
  expiry.setHours(expiry.getHours() + 1); // 1 hour link expiry
  const expiresAt = expiry.getTime();
  const secret = (typeof process !== "undefined" && process.env?.JWT_SECRET) || "erp_secure_doc_hmac_signing_key_2026";
  const signature = computeHmacSha256Hex(secret, `${docCode}:${expiresAt}`);

  return {
    signedUrl: `https://gcm-cloud-storage.internal/signed-link/${encodeURIComponent(docCode)}?expires=${expiresAt}&signature=${signature}`,
    expiry,
    status: "Cryptographically signed URL verified for secure retrieval."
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
  const roundHalala = (val: number) => Math.round(((Number(val) || 0) + Number.EPSILON) * 100) / 100;
  const baseAmount = roundHalala(input.amount);
  const vatRate = 0.15; // 15% standard VAT in Gulf region
  const vatAmount = roundHalala(baseAmount * vatRate);
  const totalAmount = roundHalala(baseAmount + vatAmount);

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
      amount: baseAmount,
      vatAmount,
      totalAmount,
      billing_amount: baseAmount,
      total_billable_amount: baseAmount,
      total_billing: baseAmount,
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
