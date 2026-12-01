import { prisma, hasPermission, shouldMask } from "../utils";
import { deletionPending } from "./document-storage";

export function checkDocumentAccess(
  role: string,
  doc: { entityType?: string | null; name?: string | null }
): { allowed: boolean; reason?: string } {
  const entityType = typeof doc.entityType === "string" ? doc.entityType.trim() : "";
  const lowerType = entityType.toLowerCase();
  const lowerName = typeof doc.name === "string" ? doc.name.toLowerCase() : "";

  const isPayrollDoc =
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

  if (lowerType === "project" && !hasPermission(role, "projects", "view") && !hasPermission(role, "documents", "view")) {
    return { allowed: false, reason: "Access denied: Insufficient project permission to access document." };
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
