import { prisma, hasPermission, shouldMask } from "../utils";

function deletionPending(doc: { uploadMetadata?: string | null }): boolean {
  if (!doc.uploadMetadata) return false;
  try {
    const value = JSON.parse(doc.uploadMetadata);
    return Boolean(value && typeof value === "object" && !Array.isArray(value) && value.deletionPending === true);
  } catch {
    return false;
  }
}

export function deriveDocumentClassification(doc: { entityType?: string | null; name?: string | null }): string {
  const lowerType = typeof doc.entityType === "string" ? doc.entityType.trim().toLowerCase() : "";
  const lowerName = typeof doc.name === "string" ? doc.name.toLowerCase() : "";

  if (lowerType === "payroll" || lowerType === "payslip" || lowerName.includes("salary") || lowerName.includes("payslip") || lowerName.includes("payroll")) {
    return "PAYROLL";
  }
  if (lowerType === "finance" || lowerType === "financeinvoice" || lowerType === "invoice" || lowerName.includes("invoice") || lowerName.includes("financial")) {
    return "FINANCE";
  }
  if (
    (lowerType === "proposal" || lowerType === "contract" || lowerName.includes("proposal") || lowerName.includes("contract")) &&
    !["worker", "hremployee", "employee", "employeecontract", "workercontract", "workercertification"].includes(lowerType)
  ) {
    return "COMMERCIAL";
  }
  if (lowerType === "procurement" || lowerType === "purchaseorder" || lowerType === "vendorbill" || lowerName.includes("purchase order") || lowerName.includes("vendor bill")) {
    return "PROCUREMENT";
  }
  if (["hremployee", "employee", "employeecontract"].includes(lowerType)) {
    return "HR";
  }
  if (["project", "stage", "milestone", "subcontract", "variationorder", "amendment", "projectcontrol", "projectdlp", "projectrfi", "projectsnag"].includes(lowerType)) {
    return "PROJECT";
  }
  return "GENERAL";
}

export function checkDocumentAccess(
  role: string,
  doc: { entityType?: string | null; name?: string | null; classification?: string | null }
): { allowed: boolean; reason?: string } {
  const entityType = typeof doc.entityType === "string" ? doc.entityType.trim() : "";
  const lowerType = entityType.toLowerCase();
  const lowerName = typeof doc.name === "string" ? doc.name.toLowerCase() : "";
  const classification = typeof doc.classification === "string" ? doc.classification.trim().toUpperCase() : "";

  const isPayrollDoc =
    classification === "PAYROLL" ||
    lowerType === "payroll" ||
    lowerType === "payslip" ||
    lowerName.includes("salary") ||
    lowerName.includes("payslip") ||
    lowerName.includes("payroll");
  if (isPayrollDoc) {
    if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient salary/payroll clearance to access document.",
      };
    }
  }

  const isFinanceDoc =
    classification === "FINANCE" ||
    lowerType === "finance" ||
    lowerType === "financeinvoice" ||
    lowerType === "invoice" ||
    lowerName.includes("invoice") ||
    lowerName.includes("financial");
  if (isFinanceDoc) {
    if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient financial clearance to access document.",
      };
    }
  }

  const isProposalOrContractDoc =
    classification === "COMMERCIAL" ||
    lowerType === "proposal" ||
    lowerType === "contract" ||
    lowerName.includes("proposal") ||
    lowerName.includes("contract");
  if (isProposalOrContractDoc && !["worker", "hremployee", "employee", "employeecontract", "workercontract", "workercertification"].includes(lowerType)) {
    const mod = lowerType === "contract" || lowerName.includes("contract") ? "contracts" : "proposals";
    if (!hasPermission(role, mod, "view") || shouldMask(role, "finance_totals")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient commercial/financial clearance to access document.",
      };
    }
  }

  const isProcurementDoc =
    classification === "PROCUREMENT" ||
    lowerType === "procurement" ||
    lowerType === "purchaseorder" ||
    lowerType === "vendorbill" ||
    lowerName.includes("purchase order") ||
    lowerName.includes("vendor bill");
  if (isProcurementDoc) {
    if (!hasPermission(role, "procurement", "view") || shouldMask(role, "procurement_costs")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient procurement clearance to access document.",
      };
    }
  }

  if (["project", "stage", "milestone", "subcontract", "variationorder", "amendment", "projectcontrol", "projectdlp", "projectrfi", "projectsnag"].includes(lowerType)) {
    if (!hasPermission(role, "projects", "view") && !hasPermission(role, "documents", "view")) {
      return { allowed: false, reason: "Access denied: Insufficient project permission to access document." };
    }
    return { allowed: true };
  }

  // Explicit fail-closed allowlist for remaining ERP entity types
  const ENTITY_MODULE_MAP: Record<string, string> = {
    client: "crm",
    rfq: "rfqs",
    transaction: "transactions",
    equipment: "fleet",
    fleet: "fleet",
    equipmentassignment: "fleet",
    equipmentmaintenance: "fleet",
    material: "materials",
    inventory: "materials",
    warehouse: "materials",
    grn: "procurement",
    sitematerialrequisition: "procurement",
    manpower: "manpower",
    manpowerrequirement: "manpower",
    deploymentgroup: "manpower",
    grouptimesheet: "manpower",
    camp: "manpower",
    worker: "manpower",
    hremployee: "hr",
    employee: "hr",
    employeecontract: "hr",
    workercontract: "manpower",
    workercertification: "manpower",
    general: "documents",
    document: "documents",
    company: "documents",
  };

  if (!lowerType) {
    if (hasPermission(role, "documents", "view")) return { allowed: true };
    return { allowed: false, reason: "Access denied: Insufficient document clearance." };
  }

  const mappedModule = ENTITY_MODULE_MAP[lowerType];
  if (!mappedModule) {
    if (hasPermission(role, "admin", "view")) return { allowed: true };
    return { allowed: false, reason: `Access denied: Unrecognized document entity category '${entityType}'.` };
  }

  if (
    ["worker", "hremployee", "employee", "employeecontract", "workercontract", "workercertification"].includes(lowerType)
  ) {
    // Personnel domain checks are enforced strictly in personnelDocumentAccess()
    if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "documents", "view")) {
      return { allowed: false, reason: "Access denied: Insufficient HR or manpower clearance." };
    }
    return { allowed: true };
  }

  if (!hasPermission(role, mappedModule as any, "view") && !hasPermission(role, "documents", "view")) {
    return { allowed: false, reason: `Access denied: Insufficient ${mappedModule} permission to access document.` };
  }

  return { allowed: true };
}

// Resolve personnel attachments by their actual record, not their client-supplied label.
export async function personnelDocumentAccess(role: string, doc: { entityType?: string | null; entityId?: string | null }, write = false) {
  const type = String(doc.entityType || "").trim().toLowerCase();
  const personnelType = ["worker", "hremployee", "employee", "workercontract", "employeecontract", "workercertification"].includes(type);
  let worker: any = doc.entityId ? await prisma.worker.findUnique({ where: { id: doc.entityId } }) : null;
  if (!worker && doc.entityId && type === "employeecontract") {
    worker = (await prisma.employeeContract.findUnique({ where: { id: doc.entityId }, include: { worker: true } }))?.worker;
  }
  if (!worker && doc.entityId && type === "workercertification") {
    worker = (await prisma.workerCertification.findUnique({ where: { id: doc.entityId }, include: { worker: true } }))?.worker;
  }
  if (!worker) {
    const genericAccess = write
      ? hasPermission(role, "documents", "create") || hasPermission(role, "projects", "edit") || hasPermission(role, "manpower", "create")
      : hasPermission(role, "documents", "view") || hasPermission(role, "projects", "view");
    return !personnelType && genericAccess && (role !== "HR / Payroll");
  }
  if (write && worker.status === "ARCHIVED") return false;
  if (worker.personnelDomain === "COMPANY_EMPLOYEE") return hasPermission(role, "hr", "manage");
  if (worker.personnelDomain === "MANPOWER_WORKER") return role !== "HR / Payroll" && hasPermission(role, "manpower", write ? "edit" : "view");
  // Legacy dossiers remain available only to HR review; no new attachments until classified.
  return !write && hasPermission(role, "hr", "manage");
}

export async function readableDocuments<T extends { entityType?: string | null; entityId?: string | null; name?: string | null; uploadMetadata?: string | null }>(role: string, docs: T[]): Promise<T[]> {
  const owners = new Map<string, Promise<boolean>>();
  const allowed = await Promise.all(docs.map(async doc => {
    if (deletionPending(doc) || !checkDocumentAccess(role, doc).allowed) return false;
    const key = JSON.stringify([doc.entityType, doc.entityId]);
    if (!owners.has(key)) owners.set(key, personnelDocumentAccess(role, doc));
    return owners.get(key)!;
  }));
  return docs.filter((_, index) => allowed[index]);
}
