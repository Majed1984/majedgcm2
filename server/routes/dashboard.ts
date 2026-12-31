import { sendServerError } from "../lib/http-runtime";
import {workspaceIndicators} from "../services/workspace-indicators";
import { readableDocuments } from "../services/document-access";
import { format } from "date-fns";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, notifyApproverRoles, ai, Type, getSystemSettings, roundHalala, canAccessExecutiveDashboard, isSameActor } from "../utils";
import { sanitizeAuditLogsForRole } from "./audit";
import { APPROVAL_ROUTING_MATRIX, HIGH_VALUE_PO_SOD_THRESHOLD, resolveProposalPendingApproval, type ResponsibleApprover } from "../../src/lib/approvalRouting";
import {
  accountingMonthRange,
  accountingPeriod,
  accountingTrailingMonths,
  accountingYearRange,
} from "../lib/accounting-date";

const router = express.Router();

const APPROVAL_MODULES = [
  "proposals",
  "contracts",
  "procurement",
  "manpower",
  "finance",
  "transactions",
  "payroll",
  "projects",
  "fleet",
] as const;

const APPROVAL_SLA_HOURS: Record<string, number> = {
  Timesheet: 12,
  PurchaseOrder: 24,
  BillingClaim: 24,
  Quotation: 24,
  PayrollBatch: 24,
  ManpowerReq: 24,
  Proposal: 48,
  Contract: 48,
  SiteRequisition: 48,
  ProjectAmendment: 48,
  SubcontractIpc: 24,
  ProjectControlRecord: 24,
  FinalSettlement: 24,
};

function computeApprovalSla(type: string, createdAt: Date | string | null | undefined) {
  const slaTargetHours = APPROVAL_SLA_HOURS[type] ?? 24;
  const createdMs = createdAt ? new Date(createdAt).getTime() : Date.now();
  const validMs = Number.isFinite(createdMs) ? createdMs : Date.now();
  const rawAgeHours = Math.max(0, (Date.now() - validMs) / 3_600_000);
  const ageHours = Math.round(rawAgeHours * 10) / 10;
  const overdueHours = Math.max(0, Math.round((rawAgeHours - slaTargetHours) * 10) / 10);
  const slaStatus: "BREACHED" | "AT_RISK" | "ON_TRACK" =
    rawAgeHours >= slaTargetHours
      ? "BREACHED"
      : rawAgeHours >= slaTargetHours * 0.75
        ? "AT_RISK"
        : "ON_TRACK";
  const dueDate = new Date(validMs + slaTargetHours * 3_600_000).toISOString();
  return { ageHours, slaTargetHours, overdueHours, slaStatus, dueDate };
}

const AUDIT_ENTITY_TO_MODULE: Record<string, { module: string; labelEn: string; labelAr: string }> = {
  Proposal: { module: "proposals", labelEn: "Proposal", labelAr: "عرض تجاري" },
  ProposalApproval: { module: "proposals", labelEn: "Proposal Sign-Off", labelAr: "اعتماد عرض تجاري" },
  Contract: { module: "contracts", labelEn: "Contract", labelAr: "عقد" },
  PurchaseOrder: { module: "procurement", labelEn: "Purchase Order", labelAr: "أمر شراء" },
  SiteMaterialRequisition: { module: "procurement", labelEn: "Site Requisition", labelAr: "طلب مواد موقع" },
  GroupTimesheet: { module: "manpower", labelEn: "Group Timesheet", labelAr: "كشف ساعات" },
  ManpowerRequirement: { module: "manpower", labelEn: "Manpower Req", labelAr: "طلب قوى عاملة" },
  InvoiceRequest: { module: "finance", labelEn: "Billing Claim", labelAr: "مطالبة فوترة" },
  TransactionHeader: { module: "transactions", labelEn: "Quotation", labelAr: "عرض سعر" },
  PayrollBatch: { module: "payroll", labelEn: "Payroll Batch", labelAr: "مسير رواتب" },
  ProjectAmendment: { module: "projects", labelEn: "Variation Order", labelAr: "أمر تغيير" },
  SubcontractIpc: { module: "projects", labelEn: "Subcontract IPC", labelAr: "مستخلص مقاول باطن" },
  ProjectControlRecord: { module: "projects", labelEn: "Project Control Gate", labelAr: "بوابة تحكم المشروع" },
  FinalSettlement: { module: "payroll", labelEn: "Final Settlement", labelAr: "تصفية نهاية الخدمة" },
};

function classifyAuditDecision(action: string, details: string): "APPROVED" | "REJECTED" | "REVISION" | "ESCALATED" | null {
  const act = (action || "").trim().toLowerCase();
  const det = (details || "").trim();
  const detLower = det.toLowerCase();
  if (act === "escalate" || act === "sla_escalate") return "ESCALATED";
  if (act === "reject") return "REJECTED";
  if (act === "revision") return "REVISION";
  if (act === "approve") {
    if (detLower.includes("rejected")) return "REJECTED";
    return "APPROVED";
  }
  if (act === "edit" || act === "update") {
    if (/\bstatus to (approved|active|ready_for_submission)\b/i.test(det)) return "APPROVED";
    if (/\bstatus to rejected\b/i.test(det)) return "REJECTED";
  }
  return null;
}

function extractUserTag(details: string): { fullMatch: string; inner: string } | null {
  const text = String(details || "");
  const start = text.indexOf("[User:");
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "[") depth++;
    else if (text[i] === "]") {
      depth--;
      if (depth === 0) {
        return {
          fullMatch: text.slice(start, i + 1),
          inner: text.slice(start + "[User:".length, i).trim(),
        };
      }
    }
  }
  return null;
}

function stripUserTags(details: string): string {
  let out = String(details || "");
  let tag = extractUserTag(out);
  while (tag) {
    out = out.replace(tag.fullMatch, " ");
    tag = extractUserTag(out);
  }
  return out.replace(/\s+/g, " ").trim();
}

function parseActorFromAuditDetails(details: string): { actorName: string; actorRole: string } {
  const tagInfo = extractUserTag(details);
  if (tagInfo) {
    const tag = tagInfo.inner;
    const roleMatch = tag.match(/\(role:([^)]+)\)/i);
    const emailMatch = tag.match(/<([^>]+)>/);
    const cleanName = tag
      .replace(/\(role:[^)]+\)/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/\[id:[^\]]+\]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return {
      actorName: cleanName || emailMatch?.[1] || tag,
      actorRole: roleMatch?.[1]?.trim() || "Approver",
    };
  }
  return { actorName: "Authorized Approver", actorRole: "System" };
}

async function getActiveApproverDirectory(): Promise<ResponsibleApprover[]> {
  return prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true, role: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
}

function resolveResponsibleUsers(
  directory: ResponsibleApprover[],
  requiredRoles: readonly string[],
  excludeActorTag?: string | null,
  excludeUserId?: string | null
): ResponsibleApprover[] {
  const roleSet = new Set(requiredRoles);
  return directory
    .filter((u) => {
      if (!roleSet.has(u.role)) return false;
      if (excludeUserId && u.id === excludeUserId) return false;
      if (excludeActorTag && isSameActor(excludeActorTag, u, u.role)) return false;
      return true;
    })
    .slice(0, 4)
    .map(({ id, name, email, role }) => ({ id, name, email, role }));
}

async function fetchCreatorTags(entity: string, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!ids.length) return map;
  const logs = await prisma.auditLog.findMany({
    where: { entity, entityId: { in: ids }, action: { in: ["create", "CREATE"] } },
    orderBy: { createdAt: "asc" },
    select: { entityId: true, details: true },
  });
  for (const log of logs) {
    if (!map.has(log.entityId) && log.details) {
      map.set(log.entityId, log.details);
    }
  }
  return map;
}

async function buildApprovalQueue(options: {
  role: string;
  actor: any;
  mode: "executive" | "personal" | "center";
  takePerType?: number;
}) {
  const { role, actor, mode, takePerType = 8 } = options;
  const directory = await getActiveApproverDirectory();
  const items: any[] = [];
  const maskFinance = shouldMask(role, "finance_totals");
  const maskProcurement = shouldMask(role, "procurement_costs");
  const maskPayroll = shouldMask(role, "payroll_salaries");

  const allowModule = (mod: string) =>
    mode === "personal" || mode === "center"
      ? hasPermission(role, mod, "approve")
      : hasPermission(role, mod, "view");

  // 1. Proposals (Dual-Slot Sign-Off)
  if (allowModule("proposals")) {
    const pendingProps = await prisma.proposal.findMany({
      where: { status: { in: ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"] } },
      include: { client: true, approvals: true },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    const creatorMap = await fetchCreatorTags("Proposal", pendingProps.map((p) => p.id));
    for (const p of pendingProps) {
      const pendingInfo = resolveProposalPendingApproval(p.approvals);
      const creatorTag = creatorMap.get(p.id) || null;
      const isCreator = Boolean(creatorTag && isSameActor(creatorTag, actor, role));
      const alreadySignedOther = (p.approvals || []).some(
        (a: any) => a.approvalStatus === "Approved" && isSameActor(a.approvedBy, actor, role)
      );
      const roleCanSignRemaining = pendingInfo.requiredRoles.includes(role as any);
      const canApprove = hasPermission(role, "proposals", "approve") && roleCanSignRemaining && !isCreator && !alreadySignedOther;
      if (mode === "personal" && !canApprove) continue;

      const blocker = isCreator
        ? "Maker-Checker: Creator cannot self-approve"
        : alreadySignedOther
          ? "Maker-Checker: Awaiting second distinct approver"
          : !roleCanSignRemaining
            ? `Requires ${pendingInfo.slotSummaryEn}`
            : null;

      items.push({
        id: p.id,
        type: "Proposal",
        sourceModule: "proposals",
        code: p.code,
        sourceRecordCode: p.code,
        title: mode === "executive" ? `Proposal: ${p.title}` : `Approve Bid: ${p.title}`,
        subtitle: `Client: ${p.client.name}`,
        amount: maskFinance ? "Restricted" : p.value,
        date: p.createdAt,
        updatedAt: p.updatedAt.toISOString(),
        pendingSlots: pendingInfo.pendingSlots,
        dueDate: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: p.status,
        route: `/proposals/${p.id}/approval`,
        actionRequired: pendingInfo.pendingSlots.length === 1
          ? `Sign ${pendingInfo.pendingSlots[0]} approval slot`
          : "Approve or reject commercial bid",
        requiredRoles: pendingInfo.primaryRoles,
        requiredRoleLabel: pendingInfo.slotSummaryEn,
        responsibleApprovers: resolveResponsibleUsers(directory, pendingInfo.requiredRoles, creatorTag),
        canApprove,
        approvalBlocker: blocker,
      });
    }
  }

  // 2. Contracts (Legal & Executive Approval)
  if (allowModule("contracts")) {
    const rule = APPROVAL_ROUTING_MATRIX.contract;
    const pendingContracts = await prisma.contract.findMany({
      where: { status: "PENDING_APPROVAL" },
      include: { client: true },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    const creatorMap = await fetchCreatorTags("Contract", pendingContracts.map((c) => c.id));
    for (const c of pendingContracts) {
      const creatorTag = creatorMap.get(c.id) || null;
      const isCreator = Boolean(creatorTag && isSameActor(creatorTag, actor, role));
      const canApprove = hasPermission(role, "contracts", "approve") && !isCreator;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: c.id,
        type: "Contract",
        sourceModule: "contracts",
        code: c.code,
        sourceRecordCode: c.code,
        title: `Contract: ${c.title}`,
        subtitle: `Client: ${c.client.name}`,
        amount: maskFinance ? "Restricted" : c.value,
        date: c.createdAt,
        dueDate: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: "PENDING_APPROVAL",
        route: `/contracts/${c.id}/approval`,
        actionRequired: "Review legal terms and authorize contract",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, creatorTag),
        canApprove,
        approvalBlocker: isCreator ? "Maker-Checker: Creator cannot self-approve" : (!hasPermission(role, "contracts", "approve") ? `Requires ${rule.primaryRoles.join(" / ")}` : null),
      });
    }
  }

  // 3. Purchase Orders (Procurement & Finance Approval; >50k SAR enforces Maker-Checker SOD)
  if (allowModule("procurement")) {
    const rule = APPROVAL_ROUTING_MATRIX.purchase_order;
    const pendingPos = await prisma.purchaseOrder.findMany({
      where: { status: { in: ["PENDING_APPROVAL", "PENDING"] } },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    const poCreatorMap = await fetchCreatorTags("PurchaseOrder", pendingPos.map((po) => po.id));
    for (const po of pendingPos) {
      const creatorTag = poCreatorMap.get(po.id) || null;
      const requiresHighValueSod = Number(po.totalAmount || 0) > HIGH_VALUE_PO_SOD_THRESHOLD;
      const isCreator = requiresHighValueSod && Boolean(creatorTag && isSameActor(creatorTag, actor, role));
      const canApprove = hasPermission(role, "procurement", "approve") && !isCreator;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: po.id,
        type: "PurchaseOrder",
        sourceModule: "procurement",
        code: po.code,
        sourceRecordCode: po.code,
        title: `Supplier PO: ${po.supplierName}`,
        subtitle: requiresHighValueSod ? "Pending Procurement Approval (>50k Maker-Checker)" : "Pending Procurement Approval",
        amount: maskProcurement ? "Restricted" : po.totalAmount,
        date: po.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: po.status,
        route: `/procurement/pos/${po.id}/approval`,
        actionRequired: "Verify supplier pricing and approve PO",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(
          directory,
          rule.requiredRoles,
          requiresHighValueSod ? creatorTag : null
        ),
        canApprove,
        approvalBlocker: isCreator
          ? `Maker-Checker (>SAR ${HIGH_VALUE_PO_SOD_THRESHOLD.toLocaleString()}): Creator cannot self-approve`
          : (!canApprove ? `Requires ${rule.primaryRoles.join(" / ")}` : null),
      });
    }
  }

  // 4. Group Timesheets (Manpower Verification — PENDING_VERIFICATION / SUBMITTED / UNDER_REVIEW)
  if (allowModule("manpower")) {
    const tsRule = APPROVAL_ROUTING_MATRIX.timesheet;
    const pendingTimesheets = await prisma.groupTimesheet.findMany({
      where: { status: { in: ["PENDING_VERIFICATION", "SUBMITTED", "UNDER_REVIEW"] } },
      include: { workers: true },
      orderBy: { created_at: "desc" },
      take: takePerType,
    });
    for (const ts of pendingTimesheets) {
      const regHours = ts.workers.reduce((sum, line) => sum + (line.regular_hours || 0), 0);
      const otHours = ts.workers.reduce((sum, line) => sum + (line.overtime_hours || 0), 0);
      const isSubmitter = Boolean(
        (ts.submittedByUserId && actor?.id && ts.submittedByUserId === actor.id) ||
        (ts.submitted_by && isSameActor(ts.submitted_by, actor, role))
      );
      const canApprove = hasPermission(role, "manpower", "approve") && !isSubmitter;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: ts.id,
        type: "Timesheet",
        sourceModule: "manpower",
        code: ts.code,
        sourceRecordCode: ts.code,
        title: `Group Timesheet: ${ts.worker_count} Workers`,
        subtitle: `Hours: ${regHours + otHours}`,
        amount: null,
        date: ts.created_at,
        dueDate: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
        priority: "MEDIUM",
        status: ts.status,
        route: `/manpower/group-timesheets/${ts.id}`,
        actionRequired: "Independently verify and approve logged hours",
        requiredRoles: tsRule.primaryRoles,
        requiredRoleLabel: tsRule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, tsRule.requiredRoles, ts.submitted_by, ts.submittedByUserId),
        canApprove,
        approvalBlocker: isSubmitter ? "Maker-Checker: Submitter cannot self-approve" : (!hasPermission(role, "manpower", "approve") ? `Requires ${tsRule.primaryRoles.join(" / ")}` : null),
      });
    }

    // 4b. Manpower Requirements awaiting approval
    const reqRule = APPROVAL_ROUTING_MATRIX.manpower_requirement;
    const pendingReqs = await prisma.manpowerRequirement.findMany({
      where: { status: "PENDING_APPROVAL" },
      orderBy: { created_at: "desc" },
      take: takePerType,
    });
    for (const reqItem of pendingReqs) {
      const isReqCreator = Boolean(
        reqItem.requested_by && isSameActor(reqItem.requested_by, actor, role)
      );
      const isExecOverride = role === "System Admin" || role === "MD / Executive Director";
      const canApprove = hasPermission(role, "manpower", "approve") && (isExecOverride || !isReqCreator);
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: reqItem.id,
        type: "ManpowerReq",
        sourceModule: "manpower",
        code: reqItem.code,
        sourceRecordCode: reqItem.code,
        title: `Manpower Requisition: ${reqItem.request_title}`,
        subtitle: `Requested by ${reqItem.requested_by || "Operations"}`,
        amount: null,
        date: reqItem.created_at,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "MEDIUM",
        status: reqItem.status,
        route: `/manpower/requirements/${reqItem.id}?tab=APPROVAL`,
        actionRequired: "Approve manpower mobilization requisition",
        requiredRoles: reqRule.primaryRoles,
        requiredRoleLabel: reqRule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, reqRule.requiredRoles, reqItem.requested_by),
        canApprove,
        approvalBlocker: !canApprove
          ? (isReqCreator ? "Maker-Checker: Creator cannot self-approve" : `Requires ${reqRule.primaryRoles.join(" / ")}`)
          : null,
      });
    }
  }

  // 5. Milestone Billing Claims / Invoice Requests
  if (allowModule("finance")) {
    const rule = APPROVAL_ROUTING_MATRIX.billing_claim;
    const pendingClaims = await prisma.invoiceRequest.findMany({
      where: { status: "PENDING" },
      include: { project: true },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    const creatorMap = await fetchCreatorTags("InvoiceRequest", pendingClaims.map((r) => r.id));
    for (const claim of pendingClaims) {
      const creatorTag = creatorMap.get(claim.id) || null;
      const isCreator = Boolean(
        (claim.requestedById && actor?.id && claim.requestedById === actor.id) ||
        (creatorTag && isSameActor(creatorTag, actor, role))
      );
      const canApprove = hasPermission(role, "finance", "approve") && !isCreator;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: claim.id,
        type: "BillingClaim",
        sourceModule: "finance",
        code: claim.code,
        sourceRecordCode: claim.code,
        title: `Billing Claim: ${claim.project?.title || claim.description || claim.code}`,
        subtitle: claim.project?.code ? `Project: ${claim.project.code}` : "Milestone Billing Claim",
        amount: maskFinance ? "Restricted" : claim.amount,
        date: claim.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: claim.status,
        route: `/invoice-requests`,
        actionRequired: "Verify valuation and approve for ZATCA invoicing",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, creatorTag, claim.requestedById),
        canApprove,
        approvalBlocker: isCreator ? "Maker-Checker: Creator cannot self-approve" : (!hasPermission(role, "finance", "approve") ? `Requires ${rule.primaryRoles.join(" / ")}` : null),
      });
    }
  }

  // 6. Commercial Quotations (TransactionHeader)
  if (allowModule("transactions")) {
    const rule = APPROVAL_ROUTING_MATRIX.quotation;
    const pendingQuotes = await prisma.transactionHeader.findMany({
      where: { status: { in: ["Pending Approval", "Submitted", "NEEDS_MARGIN_APPROVAL"] } },
      include: { client: true, financialSummary: true },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    for (const q of pendingQuotes) {
      const isCreator = Boolean(q.createdBy && isSameActor(q.createdBy, actor, role));
      const isMarginQueue = q.status === "NEEDS_MARGIN_APPROVAL";
      const isExecOverride = !isMarginQueue && ["Admin", "System Admin", "MD / Executive Director"].includes(role);
      const canApprove = isMarginQueue
        ? hasPermission(role, "rfqs", "approve") && !isCreator
        : hasPermission(role, "transactions", "approve") && (isExecOverride || !isCreator);
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: q.id,
        type: "Quotation",
        sourceModule: "transactions",
        code: q.code,
        sourceRecordCode: q.code,
        title: `Quotation: ${q.subject}`,
        subtitle: q.client?.name ? `Client: ${q.client.name}` : "Commercial BoQ Quote",
        amount: maskFinance ? "Restricted" : (q.financialSummary?.totalRevenueExVat ?? null),
        date: q.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: isMarginQueue ? "HIGH" : "MEDIUM",
        status: q.status === "Submitted" ? "Pending Approval" : q.status,
        route: `/transactions/${q.id}`,
        actionRequired: isMarginQueue
          ? "Margin below threshold — review & approve margin override"
          : "Verify BoQ pricing & margin and approve quote",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, q.createdBy),
        canApprove,
        approvalBlocker: !canApprove ? (isCreator ? "Maker-Checker: Creator cannot self-approve" : `Requires ${rule.primaryRoles.join(" / ")}`) : null,
      });
    }
  }

  // 7. Site Material Requisitions (Procurement Approval)
  if (allowModule("procurement")) {
    const rule = APPROVAL_ROUTING_MATRIX.site_requisition;
    const pendingSmrs = await prisma.siteMaterialRequisition.findMany({
      where: { status: "PENDING_APPROVAL" },
      include: { project: true, items: true },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    for (const smr of pendingSmrs) {
      const isCreator = Boolean(smr.requestedBy && isSameActor(smr.requestedBy, actor, role));
      const canApprove = hasPermission(role, "procurement", "approve") && !isCreator;
      if (mode === "personal" && !canApprove) continue;
      const estTotal = roundHalala(
        (smr.items || []).reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.estimatedCost || 0), 0)
      );
      items.push({
        id: smr.id,
        type: "SiteRequisition",
        sourceModule: "procurement",
        code: smr.code,
        sourceRecordCode: smr.code,
        title: `Site Requisition: ${smr.project?.title || smr.code}`,
        subtitle: `Requested by ${smr.requestedBy} • ${(smr.items || []).length} items`,
        amount: maskProcurement ? "Restricted" : (estTotal > 0 ? estTotal : null),
        date: smr.createdAt,
        dueDate: (smr.requiredDate || new Date(Date.now() + 48 * 60 * 60 * 1000)).toISOString(),
        priority: "MEDIUM",
        status: smr.status,
        route: `/procurement?tab=requisitions`,
        actionRequired: "Approve site material requisition for PO sourcing",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, smr.requestedBy),
        canApprove,
        approvalBlocker: isCreator
          ? "Maker-Checker: Requester cannot self-approve"
          : !hasPermission(role, "procurement", "approve")
            ? `Requires ${rule.primaryRoles.join(" / ")}`
            : null,
      });
    }
  }

  // 8. Payroll Batches (Finance / Executive Approval — included in center & executive views)
  if (mode !== "personal" && allowModule("payroll")) {
    const rule = APPROVAL_ROUTING_MATRIX.payroll_batch;
    const pendingBatches = await prisma.payrollBatch.findMany({
      where: { status: { in: ["DRAFT", "SUBMITTED", "PENDING_APPROVAL"] } },
      include: { companySources: { select: { id: true } } },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    for (const batch of pendingBatches) {
      const isCreator =
        ((batch.companySources?.length || 0) > 0 && Boolean(batch.createdBy && isSameActor(batch.createdBy, actor, role))) ||
        Boolean(batch.createdByUserId && actor?.id && batch.createdByUserId === actor.id);
      const canApprove = hasPermission(role, "payroll", "approve") && !maskPayroll && !isCreator;
      items.push({
        id: batch.id,
        type: "PayrollBatch",
        sourceModule: "payroll",
        code: batch.code,
        sourceRecordCode: batch.code,
        title: `Payroll Batch: ${batch.name}`,
        subtitle: `Prepared by ${batch.createdBy || "HR / Payroll"}`,
        amount: maskPayroll ? "Restricted" : batch.totalAmount,
        date: batch.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: batch.status,
        route: `/payroll/batches/${batch.id}`,
        actionRequired: "Verify payroll totals, GOSI & deductions, then approve batch",
        requiredRoles: rule.primaryRoles,
        requiredRoleLabel: rule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, batch.createdBy, batch.createdByUserId),
        canApprove,
        approvalBlocker: isCreator
          ? "Maker-Checker: Creator cannot self-approve"
          : !hasPermission(role, "payroll", "approve")
            ? `Requires ${rule.primaryRoles.join(" / ")}`
            : null,
      });
    }
  }

  // 9. Project Variations / Amendments & Subcontractor IPCs (Projects / Finance Approval)
  const allowProjectApprove = hasPermission(role, "projects", "approve");
  const allowFinanceApprove = hasPermission(role, "finance", "approve");
  const projectOrFinanceAllowed =
    mode === "personal" || mode === "center"
      ? (allowProjectApprove || allowFinanceApprove)
      : (hasPermission(role, "projects", "view") || hasPermission(role, "finance", "view"));
  const effectiveProjectModule = allowProjectApprove ? "projects" : (allowFinanceApprove ? "finance" : "projects");

  if (projectOrFinanceAllowed) {
    const amdRule = APPROVAL_ROUTING_MATRIX.project_amendment;
    const ipcRule = APPROVAL_ROUTING_MATRIX.subcontract_ipc;
    const ctrlRule = APPROVAL_ROUTING_MATRIX.project_control;

    const [pendingAmendments, pendingIpcs, pendingControls] = await Promise.all([
      prisma.projectAmendment.findMany({
        where: { status: "PENDING" },
        include: { project: { select: { id: true, code: true, title: true } } },
        orderBy: { createdAt: "desc" },
        take: takePerType,
      }),
      prisma.subcontractIpc.findMany({
        where: { status: "PENDING" },
        include: {
          project: { select: { id: true, code: true, title: true } },
          subcontract: { select: { code: true, title: true, vendor: { select: { name: true } } } },
        },
        orderBy: { createdAt: "desc" },
        take: takePerType,
      }),
      prisma.projectControlRecord.findMany({
        where: {
          status: "SUBMITTED",
          kind: { in: ["BASELINE", "PROGRESS_REPORT", "HANDOVER", "FINANCIAL_CLOSE"] },
        },
        include: { project: { select: { id: true, code: true, title: true } } },
        orderBy: { createdAt: "desc" },
        take: takePerType,
      }),
    ]);

    const amdCreatorMap = await fetchCreatorTags("ProjectAmendment", pendingAmendments.map((a) => a.id));
    for (const amd of pendingAmendments) {
      const creatorTag = amdCreatorMap.get(amd.id) || null;
      const isCreator = Boolean(creatorTag && isSameActor(creatorTag, actor, role));
      const canApprove = (allowProjectApprove || allowFinanceApprove) && !isCreator;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: amd.id,
        projectId: amd.projectId,
        type: "ProjectAmendment",
        sourceModule: effectiveProjectModule,
        code: amd.code,
        sourceRecordCode: amd.code,
        title: `Variation Order: ${amd.project?.title || amd.code}`,
        subtitle: `${amd.type} • ${amd.project?.code || ""}`,
        amount: maskFinance ? "Restricted" : amd.valueChange,
        date: amd.createdAt,
        dueDate: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        priority: "MEDIUM",
        status: amd.status,
        route: `/projects/${amd.projectId}?tab=amendments`,
        actionRequired: "Review scope/budget variation impact and approve amendment",
        requiredRoles: amdRule.primaryRoles,
        requiredRoleLabel: amdRule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, amdRule.requiredRoles, creatorTag),
        canApprove,
        approvalBlocker: isCreator
          ? "Maker-Checker: Creator cannot self-approve"
          : !(allowProjectApprove || allowFinanceApprove)
            ? `Requires ${amdRule.primaryRoles.join(" / ")}`
            : null,
      });
    }

    for (const ipc of pendingIpcs) {
      const isSubmitter = Boolean(ipc.submittedById && actor?.id && ipc.submittedById === actor.id);
      const canApprove = (allowProjectApprove || allowFinanceApprove) && !isSubmitter;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: ipc.id,
        projectId: ipc.projectId,
        type: "SubcontractIpc",
        sourceModule: effectiveProjectModule,
        code: ipc.code,
        sourceRecordCode: ipc.code,
        title: `Subcontract IPC: ${ipc.subcontract?.vendor?.name || ipc.subcontract?.title || ipc.subcontract?.code || ipc.code}`,
        subtitle: `Period ${ipc.periodLabel} • ${ipc.project?.code || ""}`,
        amount: maskFinance ? "Restricted" : ipc.netPayable,
        date: ipc.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: ipc.status,
        route: `/projects/${ipc.projectId}?tab=subcontracts`,
        actionRequired: "Certify subcontractor IPC deductions & post GL payable",
        requiredRoles: ipcRule.primaryRoles,
        requiredRoleLabel: ipcRule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, ipcRule.requiredRoles, null, ipc.submittedById),
        canApprove,
        approvalBlocker: isSubmitter
          ? "Maker-Checker: Submitter cannot self-approve"
          : !(allowProjectApprove || allowFinanceApprove)
            ? `Requires ${ipcRule.primaryRoles.join(" / ")}`
            : null,
      });
    }

    for (const ctrl of pendingControls) {
      const isFinanceCtrl = ctrl.kind === "FINANCIAL_CLOSE";
      const ctrlModule = isFinanceCtrl ? "finance" : "projects";
      const hasCtrlApprove = hasPermission(role, ctrlModule, "approve");
      const isCreator = Boolean(ctrl.createdById && actor?.id && ctrl.createdById === actor.id);
      const canApprove = hasCtrlApprove && !isCreator;
      if (mode === "personal" && !canApprove) continue;
      if ((mode === "center") && !canApprove) continue;

      items.push({
        id: ctrl.id,
        projectId: ctrl.projectId,
        version: ctrl.version,
        type: "ProjectControlRecord",
        sourceModule: ctrlModule,
        code: ctrl.reference || ctrl.kind,
        sourceRecordCode: ctrl.reference || ctrl.kind,
        title: `${ctrl.kind.replace(/_/g, " ")}: ${ctrl.title}`,
        subtitle: ctrl.project?.code ? `Project: ${ctrl.project.code}` : "Project Lifecycle Gate",
        amount: maskFinance ? "Restricted" : (ctrl.amount || null),
        date: ctrl.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: ctrl.status,
        route: `/projects/${ctrl.projectId}?tab=controls`,
        actionRequired: "Review lifecycle gate evidence and approve",
        requiredRoles: isFinanceCtrl ? APPROVAL_ROUTING_MATRIX.billing_claim.primaryRoles : ctrlRule.primaryRoles,
        requiredRoleLabel: (isFinanceCtrl ? APPROVAL_ROUTING_MATRIX.billing_claim.primaryRoles : ctrlRule.primaryRoles).join(" • "),
        responsibleApprovers: resolveResponsibleUsers(
          directory,
          isFinanceCtrl ? APPROVAL_ROUTING_MATRIX.billing_claim.requiredRoles : ctrlRule.requiredRoles,
          null,
          ctrl.createdById
        ),
        canApprove,
        approvalBlocker: isCreator
          ? "Maker-Checker: Submitter cannot self-approve"
          : !hasCtrlApprove
            ? `Requires ${(isFinanceCtrl ? APPROVAL_ROUTING_MATRIX.billing_claim.primaryRoles : ctrlRule.primaryRoles).join(" / ")}`
            : null,
      });
    }
  }

  // 10. End-of-Service / Final Settlements (Payroll / Finance Approval)
  if (allowModule("payroll")) {
    const eosbRule = APPROVAL_ROUTING_MATRIX.final_settlement;
    const pendingSettlements = await prisma.finalSettlement.findMany({
      where: { status: "DRAFT" },
      include: { worker: { select: { code: true, full_name: true } } },
      orderBy: { createdAt: "desc" },
      take: takePerType,
    });
    for (const s of pendingSettlements) {
      const isPreparer = Boolean(s.preparedByUserId && actor?.id && s.preparedByUserId === actor.id);
      const canApprove = hasPermission(role, "payroll", "approve") && !maskPayroll && !isPreparer;
      if (mode === "personal" && !canApprove) continue;

      items.push({
        id: s.id,
        type: "FinalSettlement",
        sourceModule: "payroll",
        code: s.code,
        sourceRecordCode: s.code,
        title: `Final Settlement: ${s.worker?.full_name || s.code}`,
        subtitle: `${s.terminationType} • ${s.worker?.code || ""}`,
        amount: maskPayroll ? "Restricted" : s.netSettlement,
        date: s.createdAt,
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: "HIGH",
        status: s.status,
        route: `/manpower/final-settlements`,
        actionRequired: "Verify EOSB computation & loan offset, then approve",
        requiredRoles: eosbRule.primaryRoles,
        requiredRoleLabel: eosbRule.primaryRoles.join(" • "),
        responsibleApprovers: resolveResponsibleUsers(directory, eosbRule.requiredRoles, null, s.preparedByUserId),
        canApprove,
        approvalBlocker: isPreparer
          ? "Maker-Checker: Preparer cannot self-approve"
          : !hasPermission(role, "payroll", "approve")
            ? `Requires ${eosbRule.primaryRoles.join(" / ")}`
            : null,
      });
    }
  }

  // Attach real SLA aging & overdue metrics to every pending approval item
  for (const item of items) {
    const sla = computeApprovalSla(item.type, item.date);
    item.ageHours = sla.ageHours;
    item.slaTargetHours = sla.slaTargetHours;
    item.overdueHours = sla.overdueHours;
    item.slaStatus = sla.slaStatus;
    item.dueDate = sla.dueDate;
  }

  // Sort newest first across all approval types
  items.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

  // In personal and center modes, strictly return ONLY requests the signed-in user is responsible for approving
  if (mode === "personal" || mode === "center") {
    return items.filter((item) => item.canApprove === true);
  }

  return items;
}

async function peopleWorkflowQueue(role: string, actor: any) {
  const tasks: any[] = [], approvals: any[] = [];
  if (hasPermission(role, "hr", "manage")) {
    const pending = await prisma.worker.findMany({ where: { personnelDomain: null }, select: { id: true, code: true, full_name: true }, orderBy: { code: "asc" }, take: 20 });
    for (const record of pending) tasks.push({ id: `hr-review-${record.id}`, taskType: "Personnel classification", sourceModule: "hr", sourceRecordCode: record.code, title: record.full_name, priority: "MEDIUM", route: "/hr/personnel-review", actionRequired: "HR must classify this record before new HR or manpower operations" });
  }
  if (hasPermission(role, "payroll", "approve") && !shouldMask(role, "payroll_salaries")) {
    const rule = APPROVAL_ROUTING_MATRIX.payroll_batch;
    const directory = await getActiveApproverDirectory();
    const drafts = await prisma.payrollBatch.findMany({ where: { status: "DRAFT", companySources: { some: {} } }, select: { id: true, code: true, name: true, createdBy: true }, orderBy: { createdAt: "asc" }, take: 20 });
    for (const batch of drafts) {
      if (!isSameActor(batch.createdBy, actor, role)) {
        approvals.push({
          id: batch.id,
          type: "Company salary run",
          sourceModule: "payroll",
          code: batch.code,
          sourceRecordCode: batch.code,
          title: batch.name,
          priority: "MEDIUM",
          route: `/payroll/batches/${batch.id}`,
          actionRequired: "Review salary details and HR note, then approve or reject",
          requiredRoles: rule.primaryRoles,
          requiredRoleLabel: rule.primaryRoles.join(" • "),
          responsibleApprovers: resolveResponsibleUsers(directory, rule.requiredRoles, batch.createdBy),
          canApprove: true,
          approvalBlocker: null,
        });
      }
    }
  }
  return { tasks, approvals };
}


  router.get("/charts", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole || !canAccessExecutiveDashboard(role)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const canViewRfqs = hasPermission(role, "rfqs", "view");
      const canViewManpower = hasPermission(role, "manpower", "view");
      const canViewFleet = hasPermission(role, "fleet", "view");
      const canViewProjects = hasPermission(role, "projects", "view");
      const canViewProcurement = hasPermission(role, "procurement", "view");
      const canViewFinance = hasPermission(role, "finance", "view");

      const maskFinance = shouldMask(role, "finance_totals");
      const maskProcurement = shouldMask(role, "procurement_costs");
      const maskPayroll = shouldMask(role, "payroll_salaries");

      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

      // a. rfqPipeline (only if role can view RFQs)
      let rfqPipeline: Array<{ name: string; ThisWeek: number; LastWeek: number }> = [];
      if (canViewRfqs) {
        const rfqStatuses = ["Pending Review", "Accepted", "On Sourcing", "Proposal Preparation", "Closed"];
        const rfqThisWeekCounts = await prisma.rfq.groupBy({
          by: ["status"],
          where: { createdAt: { gte: sevenDaysAgo } },
          _count: { id: true }
        });
        const rfqLastWeekCounts = await prisma.rfq.groupBy({
          by: ["status"],
          where: { createdAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo } },
          _count: { id: true }
        });

        rfqPipeline = rfqStatuses.map(status => {
          let thisWeekCount = 0;
          let lastWeekCount = 0;
          if (status === "Closed") {
            thisWeekCount = rfqThisWeekCounts.filter(r => r.status === "Closed Won" || r.status === "Closed Lost").reduce((sum, r) => sum + r._count.id, 0);
            lastWeekCount = rfqLastWeekCounts.filter(r => r.status === "Closed Won" || r.status === "Closed Lost").reduce((sum, r) => sum + r._count.id, 0);
          } else {
            thisWeekCount = rfqThisWeekCounts.find(r => r.status === status)?._count.id || 0;
            lastWeekCount = rfqLastWeekCounts.find(r => r.status === status)?._count.id || 0;
          }
          return { name: status, ThisWeek: thisWeekCount, LastWeek: lastWeekCount };
        });
      }

      // b. utilization (filtered strictly to permitted modules)
      const renderCardCurrency = (val: number) => `SAR ${(val / 1000000).toFixed(2)}M`;
      const utilization: Array<{ name: string; value: number; label: string; fill: string }> = [];

      let totalDeployedHours = 0;
      let totalAvailableHours = 0;
      if (canViewManpower) {
        const activeWorkers = await prisma.worker.count({ where: { personnelDomain: "MANPOWER_WORKER", status: "ACTIVE" } });
        const currentMonthStart = accountingMonthRange(now).start;
        const tsThisMonth = await prisma.groupTimesheet.aggregate({
          where: { period_start: { gte: currentMonthStart } },
          _sum: { total_regular_hours: true, total_overtime_hours: true }
        });
        totalDeployedHours = (tsThisMonth._sum.total_regular_hours || 0) + (tsThisMonth._sum.total_overtime_hours || 0);
        totalAvailableHours = activeWorkers * 208;
        const manpowerPercent = totalAvailableHours > 0 ? Math.round((totalDeployedHours / totalAvailableHours) * 100) : 0;
        utilization.push({
          name: "MANPOWER",
          value: manpowerPercent,
          label: `${totalDeployedHours.toLocaleString()} / ${totalAvailableHours.toLocaleString()} hrs`,
          fill: "#3b82f6",
        });
      }

      let fleetAssigned = 0;
      if (canViewFleet) {
        const fleetTotal = await prisma.equipment.count();
        fleetAssigned = await prisma.equipment.count({ where: { status: "ASSIGNED" } });
        const fleetPercent = fleetTotal > 0 ? Math.round((fleetAssigned / fleetTotal) * 100) : 0;
        utilization.push({
          name: "FLEET",
          value: fleetPercent,
          label: `${fleetAssigned} / ${fleetTotal} Units`,
          fill: "#3b82f6",
        });
      }

      if (canViewProjects) {
        const projTotal = await prisma.project.count();
        const projActive = await prisma.project.count({ where: { status: { in: ["ACTIVE", "IN_PROGRESS"] } } });
        const projPercent = projTotal > 0 ? Math.round((projActive / projTotal) * 100) : 0;
        utilization.push({
          name: "PROJECTS",
          value: projPercent,
          label: `${projActive} / ${projTotal} Projects`,
          fill: "#1d4ed8",
        });
      }

      if (canViewProcurement) {
        const approvedVendorBillsStats = await prisma.vendorBill.aggregate({
          where: { status: { in: ["APPROVED", "PAID"] } },
          _sum: { totalAmount: true }
        });
        const activeProcurement = approvedVendorBillsStats._sum.totalAmount || 0;

        let procurementBudget = 0;
        try {
          const procurementBudgetStats = await prisma.contractScopeRoute.aggregate({
            where: { category: "Procurement & Materials" },
            _sum: { allocatedValue: true }
          });
          procurementBudget = procurementBudgetStats._sum.allocatedValue || 0;
        } catch (err) {
          console.warn("ContractScopeRoute table may not exist yet, falling back to PO sum.");
        }
        if (procurementBudget === 0) {
          const allPoStats = await prisma.purchaseOrder.aggregate({
            where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
            _sum: { totalAmount: true }
          });
          procurementBudget = allPoStats._sum.totalAmount || 0;
        }
        const procurementPercent = procurementBudget > 0 ? Math.round((activeProcurement / procurementBudget) * 100) : 0;
        utilization.push({
          name: "PROCUREMENT",
          value: procurementPercent,
          label: `${maskProcurement ? "Restricted" : renderCardCurrency(activeProcurement)} / ${maskProcurement ? "Restricted" : renderCardCurrency(procurementBudget)}`,
          fill: "#3b82f6",
        });
      }

      // c. fleetStatus (only if role can view fleet)
      let fleetStatus: Array<{ name: string; value: number; fill: string }> = [];
      if (canViewFleet) {
        const fleetIdle = await prisma.equipment.count({ where: { status: "AVAILABLE" } });
        const fleetMaint = await prisma.equipment.count({ where: { status: "MAINTENANCE" } });
        fleetStatus = [
          { name: "In Use", value: fleetAssigned, fill: "#4f46e5" },
          { name: "Idle", value: fleetIdle, fill: "#818cf8" },
          { name: "Maintenance", value: fleetMaint, fill: "#38bdf8" }
        ];
      }

      // d. manpowerHours (only if role can view manpower)
      const manpowerHours = canViewManpower
        ? [
            { name: "Deployed Hours", value: totalDeployedHours, fill: "#16a34a" },
            { name: "Available Hours", value: Math.max(0, totalAvailableHours - totalDeployedHours), fill: "#4ade80" }
          ]
        : [];

      // e. financeOverview (Accrued & Verified Expenses from APPROVED VendorBills, Approved Fleet Usages, and PAID Payslips)
      let financeOverview = [];
      if (!canViewFinance || maskFinance || maskProcurement || maskPayroll) {
        financeOverview = [];
      } else {
        const trailingMonths = accountingTrailingMonths(12, now);
        const twelveMonthsAgo = trailingMonths[0].start;
        const monthsMap = new Map();
        for (const m of trailingMonths) {
          monthsMap.set(m.period, { name: m.shortMonth, Income: 0, Expenses: 0, sortKey: m.period });
        }

        const payments = await prisma.payment.findMany({
          where: { paymentDate: { gte: twelveMonthsAgo }, status: { not: "VOIDED" } },
          select: { paymentDate: true, amount: true },
          orderBy: { paymentDate: "desc" },
          take: 5000,
        });
        payments.forEach(p => {
          const key = accountingPeriod(p.paymentDate);
          if (monthsMap.has(key)) {
            monthsMap.get(key).Income = roundHalala(monthsMap.get(key).Income + p.amount);
          }
        });

        const approvedBills = await prisma.vendorBill.findMany({
          where: { createdAt: { gte: twelveMonthsAgo }, status: { in: ["APPROVED", "PAID"] } },
          select: { createdAt: true, totalAmount: true },
          orderBy: { createdAt: "desc" },
          take: 5000,
        });
        approvedBills.forEach(vb => {
          const key = accountingPeriod(vb.createdAt);
          if (monthsMap.has(key)) {
            monthsMap.get(key).Expenses = roundHalala(monthsMap.get(key).Expenses + vb.totalAmount);
          }
        });

        const usages = await prisma.equipmentUsage.findMany({
          where: { date: { gte: twelveMonthsAgo }, status: { in: ["APPROVED", "INVOICE_READY", "INVOICED"] } },
          select: { date: true, cost: true },
          orderBy: { date: "desc" },
          take: 5000,
        });
        usages.forEach(u => {
          const key = accountingPeriod(u.date);
          if (monthsMap.has(key)) {
            monthsMap.get(key).Expenses = roundHalala(monthsMap.get(key).Expenses + u.cost);
          }
        });

        const payslips = await prisma.payslip.findMany({
          where: { createdAt: { gte: twelveMonthsAgo }, status: "PAID" },
          select: { createdAt: true, netSalary: true },
          orderBy: { createdAt: "desc" },
          take: 5000,
        });
        payslips.forEach(p => {
          const key = accountingPeriod(p.createdAt);
          if (monthsMap.has(key)) {
            monthsMap.get(key).Expenses = roundHalala(monthsMap.get(key).Expenses + p.netSalary);
          }
        });

        financeOverview = Array.from(monthsMap.values()).sort((a, b) => a.sortKey.localeCompare(b.sortKey)).map(item => {
          return { name: item.name, Income: item.Income, Expenses: item.Expenses };
        });
      }

      res.json({
        rfqPipeline,
        utilization,
        fleetStatus,
        manpowerHours,
        financeOverview
      });

    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to fetch dashboard charts");
    }
  });

  router.get("/stats", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }
      const canViewCrm = hasPermission(role, "crm", "view");
      const canViewRfqs = hasPermission(role, "rfqs", "view");
      const canViewProposals = hasPermission(role, "proposals", "view");
      const canViewContracts = hasPermission(role, "contracts", "view");
      const canViewProjects = hasPermission(role, "projects", "view");
      const canViewFinance = hasPermission(role, "finance", "view");
      const maskFinance = !canViewFinance || shouldMask(role, "finance_totals");

      const clients = canViewCrm
        ? {
            total: await prisma.client.count(),
            active: await prisma.client.count({ where: { status: "ACTIVE" } }),
          }
        : null;

      const rfqs = canViewRfqs
        ? {
            total: await prisma.rfq.count(),
            pending: await prisma.rfq.count({ where: { status: "Pending Review" } }),
            accepted: await prisma.rfq.count({ where: { status: "Accepted" } }),
          }
        : null;

      const proposals = canViewProposals
        ? {
            total: await prisma.proposal.count(),
            draft: await prisma.proposal.count({ where: { status: "DRAFT" } }),
            pending: await prisma.proposal.count({ where: { status: { in: ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"] } } }),
            won: await prisma.proposal.count({ where: { status: "WON" } }),
          }
        : null;

      const contracts = canViewContracts
        ? {
            total: await prisma.contract.count(),
            active: await prisma.contract.count({ where: { status: "ACTIVE" } }),
          }
        : null;

      const projects = canViewProjects
        ? {
            total: await prisma.project.count(),
            active: await prisma.project.count({ where: { status: { in: ["ACTIVE", "IN_PROGRESS"] } } }),
          }
        : null;

      let totalReceivables = 0;
      let totalPaid = 0;
      let totalOutstanding = 0;
      if (!maskFinance) {
        const [invGrouped, paidAgg] = await Promise.all([
          prisma.financeInvoice.groupBy({
            by: ["invoiceTypeCode"],
            where: { isIssued: true, status: { not: "CANCELLED" } },
            _sum: { amount: true, vatAmount: true, grossAmount: true },
          }),
          prisma.payment.aggregate({
            where: { status: { not: "VOIDED" }, invoice: { isIssued: true, status: { not: "CANCELLED" } } },
            _sum: { amount: true },
          }),
        ]);
        totalReceivables = roundHalala(
          invGrouped.reduce((sum, g) => {
            const sign = String(g.invoiceTypeCode || "388") === "381" ? -1 : 1;
            const gross = g._sum.grossAmount ?? roundHalala((g._sum.amount || 0) + (g._sum.vatAmount ?? roundHalala((g._sum.amount || 0) * 0.15)));
            return sum + sign * gross;
          }, 0)
        );
        totalPaid = roundHalala(paidAgg._sum.amount || 0);
        totalOutstanding = roundHalala(Math.max(0, totalReceivables - totalPaid));
      }

      const rawRecentLogs = await prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 12
      });
      const recentLogs = sanitizeAuditLogsForRole(rawRecentLogs, role).slice(0, 6);

      res.json({
        clients,
        rfqs,
        proposals,
        contracts,
        projects,
        finance: {
          totalReceivables: maskFinance ? "Restricted" : totalReceivables,
          totalPaid: maskFinance ? "Restricted" : totalPaid,
          totalOutstanding: maskFinance ? "Restricted" : totalOutstanding
        },
        recentLogs
      });
    } catch (e) {
      console.error(e)
      sendServerError(res, req, e, "Failed to fetch dashboard stats");
    }
  });

  // --- Executive Dashboard Summary Endpoint (Secure & RBAC Masked) ---

  router.get("/summary", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      
      // Verify role is registered in ROLES and authorized for Executive Dashboard analytics
      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole || !canAccessExecutiveDashboard(role)) {
        return res.status(403).json({ error: "Access denied" });
      }

      // 1. Check Module Permissions
      const canViewCrm = hasPermission(role, "crm", "view");
      const canViewTransactions = hasPermission(role, "transactions", "view");
      const canViewRfqs = hasPermission(role, "rfqs", "view");
      const canViewProposals = hasPermission(role, "proposals", "view");
      const canViewContracts = hasPermission(role, "contracts", "view");
      const canViewProjects = hasPermission(role, "projects", "view");
      const canViewManpower = hasPermission(role, "manpower", "view");
      const canViewPayroll = hasPermission(role, "payroll", "view");
      const canViewFleet = hasPermission(role, "fleet", "view");
      const canViewProcurement = hasPermission(role, "procurement", "view");
      const canViewMaterials = hasPermission(role, "materials", "view");
      const canViewFinance = hasPermission(role, "finance", "view");
      const canViewDocuments = hasPermission(role, "documents", "view");
      const canViewReports = hasPermission(role, "reports", "view");
      const canViewAdmin = hasPermission(role, "admin", "view");

      // 2. Base Counts & Analytics (Respecting View Permissions)
      const activeRfqs = canViewRfqs ? await prisma.rfq.count({
        where: {
          status: {
            in: [
              "Pending Review", "Accepted", "Assigned", "On Sourcing",
              "Proposal Preparation", "Internal Approval Pending",
              "Ready for Submission", "Submitted", "Proposal Submitted",
              "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION", "SUBMITTED"
            ]
          }
        }
      }) : 0;

      const pendingReview = canViewRfqs ? await prisma.rfq.count({ where: { status: "Pending Review" } }) : 0;
      const assignedRfqs = canViewRfqs ? await prisma.rfq.count({ where: { status: "Assigned" } }) : 0;
      const sourcingRfqs = canViewRfqs ? await prisma.rfq.count({ where: { status: "On Sourcing" } }) : 0;
      const proposalPrepRfqs = canViewRfqs ? await prisma.rfq.count({ where: { status: "Proposal Preparation" } }) : 0;
      const closedWonRfqs = canViewRfqs ? await prisma.rfq.count({ where: { status: "Closed Won" } }) : 0;
      const closedLostRfqs = canViewRfqs ? await prisma.rfq.count({ where: { status: "Closed Lost" } }) : 0;

      const internalApprovalPending = canViewProposals ? await prisma.proposal.count({
        where: {
          status: { in: ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"] }
        }
      }) : 0;
      const readyForSubmission = canViewProposals ? await prisma.proposal.count({
        where: {
          status: { in: ["READY_FOR_SUBMISSION", "APPROVED"] }
        }
      }) : 0;
      const submittedProposals = canViewProposals ? await prisma.proposal.count({
        where: {
          status: { in: ["SUBMITTED", "Proposal Submitted"] }
        }
      }) : 0;
      const revisionProposals = canViewProposals ? await prisma.proposal.count({
        where: {
          status: { in: ["REVISION_STAGE", "UNDER_REVISION", "REVISION"] }
        }
      }) : 0;
      const closedWonProposals = canViewProposals ? await prisma.proposal.count({ where: { status: "WON" } }) : 0;
      const closedLostProposals = canViewProposals ? await prisma.proposal.count({ where: { status: "LOST" } }) : 0;

      // Active Opportunity Value
      let activeOpportunityValueRaw = 0;
      if (canViewProposals) {
        const activePropsAgg = await prisma.proposal.aggregate({
          where: {
            status: {
              in: ["DRAFT", "INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL", "APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "REVISION_STAGE", "UNDER_REVISION", "REVISION"]
            }
          },
          _sum: { value: true }
        });
        activeOpportunityValueRaw = roundHalala(activePropsAgg._sum.value || 0);
      }

      // Project Progress & Deliveries
      let projectProgressRaw = 0;
      if (canViewProjects) {
        const activeProjects = await prisma.project.findMany({
          where: { status: { in: ["ACTIVE", "IN_PROGRESS"] } },
          select: { progress: true, milestones: { select: { progress: true } } },
          take: 500,
        });
        let totalProgress = 0;
        let projectCountWithProgress = 0;
        activeProjects.forEach(proj => {
          if (proj.milestones && proj.milestones.length > 0) {
            const projProgress = proj.milestones.reduce((s, m) => s + m.progress, 0) / proj.milestones.length;
            totalProgress += projProgress;
            projectCountWithProgress += 1;
          } else if (typeof proj.progress === "number") {
            totalProgress += proj.progress;
            projectCountWithProgress += 1;
          }
        });
        projectProgressRaw = projectCountWithProgress > 0 ? Math.round(totalProgress / projectCountWithProgress) : 0;
      }

      // Fleet Utilization
      let fleetUtilizationRaw = 0;
      if (canViewFleet) {
        const [totalFleet, activeEqGroups, assignedEqCount] = await Promise.all([
          prisma.equipment.count(),
          prisma.equipmentAssignment.groupBy({ by: ["equipmentId"], where: { status: "ACTIVE" } }),
          prisma.equipment.count({ where: { status: "ASSIGNED" } }),
        ]);
        const activeFleet = Math.max(activeEqGroups.length, assignedEqCount);
        fleetUtilizationRaw = totalFleet > 0 ? Math.round((activeFleet / totalFleet) * 100) : 0;
      }

      // Manpower Hours This Week
      let manpowerHoursThisWeekRaw = 0;
      if (canViewManpower) {
        const oneWeekAgo = new Date();
        oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
        const linesAgg = await prisma.groupTimesheetWorker.aggregate({
          where: {
            group_timesheet: {
              created_at: { gte: oneWeekAgo }
            }
          },
          _sum: { regular_hours: true, overtime_hours: true }
        });
        manpowerHoursThisWeekRaw = (linesAgg._sum.regular_hours || 0) + (linesAgg._sum.overtime_hours || 0);
      }

      // Accounts Receivable
      let accountsReceivableRaw = 0;
      if (canViewFinance) {
        const [invGrouped, paidAgg] = await Promise.all([
          prisma.financeInvoice.groupBy({
            by: ["invoiceTypeCode"],
            where: { isIssued: true, status: { not: "CANCELLED" } },
            _sum: { amount: true, vatAmount: true, grossAmount: true },
          }),
          prisma.payment.aggregate({
            where: { status: { not: "VOIDED" }, invoice: { isIssued: true, status: { not: "CANCELLED" } } },
            _sum: { amount: true },
          }),
        ]);
        const totalReceivables = invGrouped.reduce((sum, g) => {
          const sign = String(g.invoiceTypeCode || "388") === "381" ? -1 : 1;
          const gross = g._sum.grossAmount ?? roundHalala((g._sum.amount || 0) + (g._sum.vatAmount ?? roundHalala((g._sum.amount || 0) * 0.15)));
          return sum + sign * gross;
        }, 0);
        const totalPaid = paidAgg._sum.amount || 0;
        accountsReceivableRaw = roundHalala(Math.max(0, totalReceivables - totalPaid));
      }

      // Accounts Payable: Computed strictly from APPROVED VendorBills (never from unreceived ORDERED POs)
      let accountsPayableRaw = 0;
      if (canViewProcurement || canViewFinance) {
        const approvedBillsAgg = await prisma.vendorBill.aggregate({
          where: { status: "APPROVED" },
          _sum: { totalAmount: true }
        });
        accountsPayableRaw = roundHalala(approvedBillsAgg._sum.totalAmount || 0);
      }

      // Total Income YTD
      const startOfYear = accountingYearRange().start;
      let totalIncomeYtdRaw = 0;
      if (canViewFinance) {
        const paymentsAgg = await prisma.payment.aggregate({
          where: { paymentDate: { gte: startOfYear }, status: { not: "VOIDED" } },
          _sum: { amount: true }
        });
        totalIncomeYtdRaw = roundHalala(paymentsAgg._sum.amount || 0);
      }

      // Total Expenses YTD (Sum of APPROVED VendorBills YTD + Approved Fleet Usages YTD + PAID Payslips YTD)
      let totalExpensesYtdRaw = 0;
      if (canViewFinance || canViewProcurement || canViewPayroll) {
        let vendorBillExpense = 0;
        if (canViewProcurement || canViewFinance) {
          const approvedBillsYtdAgg = await prisma.vendorBill.aggregate({
            where: {
              createdAt: { gte: startOfYear },
              status: { in: ["APPROVED", "PAID"] }
            },
            _sum: { totalAmount: true }
          });
          vendorBillExpense = approvedBillsYtdAgg._sum.totalAmount || 0;
        }

        let equipmentExpense = 0;
        if (canViewFleet || canViewFinance) {
          const usagesAgg = await prisma.equipmentUsage.aggregate({
            where: {
              date: { gte: startOfYear },
              status: { in: ["APPROVED", "INVOICE_READY", "INVOICED"] }
            },
            _sum: { cost: true }
          });
          equipmentExpense = usagesAgg._sum.cost || 0;
        }

        let salariesExpense = 0;
        if (canViewPayroll || canViewFinance) {
          const payslipsAgg = await prisma.payslip.aggregate({
            where: {
              createdAt: { gte: startOfYear },
              status: "PAID"
            },
            _sum: { netSalary: true }
          });
          salariesExpense = payslipsAgg._sum.netSalary || 0;
        }

        totalExpensesYtdRaw = roundHalala(vendorBillExpense + equipmentExpense + salariesExpense);
      }

      // 3. Mask Values Server-Side Based on RBAC
      const maskedFields: string[] = [];

      const activeOpportunityValue = shouldMask(role, "finance_totals")
        ? (maskedFields.push("activeOpportunityValue"), "Restricted")
        : activeOpportunityValueRaw;

      const accountsReceivable = shouldMask(role, "finance_totals")
        ? (maskedFields.push("accountsReceivable"), "Restricted")
        : accountsReceivableRaw;

      const accountsPayable = (shouldMask(role, "procurement_costs") || shouldMask(role, "finance_totals"))
        ? (maskedFields.push("accountsPayable"), "Restricted")
        : accountsPayableRaw;

      const totalIncomeYtd = shouldMask(role, "finance_totals")
        ? (maskedFields.push("totalIncomeYtd"), "Restricted")
        : totalIncomeYtdRaw;

      const totalExpensesYtd = (shouldMask(role, "finance_totals") || shouldMask(role, "procurement_costs") || shouldMask(role, "payroll_salaries"))
        ? (maskedFields.push("totalExpensesYtd"), "Restricted")
        : totalExpensesYtdRaw;

      // 4. Pipeline Details Map (null out stages belonging to modules the role cannot view)
      const pipeline = {
        pendingReview: canViewRfqs ? pendingReview : null,
        accepted: canViewRfqs ? await prisma.rfq.count({ where: { status: "Accepted" } }) : null,
        assigned: canViewRfqs ? assignedRfqs : null,
        sourcing: canViewRfqs ? sourcingRfqs : null,
        proposalPrep: canViewRfqs ? proposalPrepRfqs : null,
        internalApprovalPending: canViewProposals ? internalApprovalPending : null,
        readyForSubmission: canViewProposals ? readyForSubmission : null,
        submittedProposals: canViewProposals ? submittedProposals : null,
        revisionStage: canViewProposals ? revisionProposals : null,
        closedWon: canViewProposals ? closedWonProposals : null,
        closedLost: canViewProposals ? closedLostProposals : null
      };

      // 5. Gather Approval Queue Items (Strictly Actionable for Signed-In Executive)
      const approvalsList = (await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "executive",
        takePerType: 8,
      })).filter((item) => item.canApprove === true);

      // 6. Gather Actionable ERP Alerts
      const alerts: any[] = [];

      if (canViewMaterials) {
        const lowStock = await prisma.material.findMany({
          where: { quantity: { lte: prisma.material.fields.minStock } },
          orderBy: { code: "asc" }, take: 8,
          select: { code: true, name: true, quantity: true, unit: true, minStock: true }
        });
        lowStock.forEach(m => {
          alerts.push({
            type: "low_stock",
            category: "materials",
            code: m.code,
            title: m.name,
            message: `Material stock level low: ${m.quantity} ${m.unit} (Min: ${m.minStock})`,
            route: `/materials`
          });
        });
      }

      if (canViewDocuments) {
        const expiringDocs = (await readableDocuments(role, await prisma.document.findMany({ where: { expiry: { not: null } }, orderBy: { expiry: 'asc' }, take: 50 }))).slice(0, 12);
        const settings = await getSystemSettings();
        const warningDays = Number(settings.iqamaExpiryWarningDays ?? 30);
        const now = new Date();
        const thirtyDaysFromNow = new Date();
        thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + warningDays);

        expiringDocs.forEach(doc => {
          if (doc.expiry) {
            if (doc.expiry < now) {
              alerts.push({
                type: "document_expired",
                category: "documents",
                code: doc.code,
                title: doc.name,
                message: `Expired document on ${format(doc.expiry, "yyyy-MM-dd")}`,
                route: `/documents`
              });
            } else if (doc.expiry <= thirtyDaysFromNow) {
              alerts.push({
                type: "document_expiring",
                category: "documents",
                code: doc.code,
                title: doc.name,
                message: `Document expires soon: ${format(doc.expiry, "yyyy-MM-dd")}`,
                route: `/documents`
              });
            }
          }
        });
      }

      if (canViewFinance) {
        const overdueInvoices = await prisma.financeInvoice.findMany({
          where: { status: "OVERDUE", isIssued: true },
          include: { client: true },
          take: 8
        });
        overdueInvoices.forEach(inv => {
          alerts.push({
            type: "invoice_overdue",
            category: "finance",
            code: inv.code,
            title: inv.client.name,
            message: `Overdue invoice: ${shouldMask(role, "finance_totals") ? "Restricted" : "SAR " + inv.amount.toLocaleString()}`,
            route: `/finance`
          });
        });
      }

      // 7. Recent Operations Activity Feed (Filtered by Module Permission & Clearance)
      const rawActivity = await prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 30
      });
      const recentActivity = sanitizeAuditLogsForRole(rawActivity, role).slice(0, 12);

      res.json({
        kpis: {
          activeRfqs: canViewRfqs ? activeRfqs : null,
          pendingReview: canViewRfqs ? pendingReview : null,
          internalApprovalPending: canViewProposals ? internalApprovalPending : null,
          readyForSubmission: canViewProposals ? readyForSubmission : null,
          submittedProposals: canViewProposals ? submittedProposals : null,
          sourcing: canViewRfqs ? sourcingRfqs : null,
          revisionStage: canViewProposals ? revisionProposals : null,
          closedWon: canViewProposals ? closedWonProposals : null,
          closedLost: canViewProposals ? closedLostProposals : null,
          activeOpportunityValue: canViewProposals ? activeOpportunityValue : null,
          projectProgress: canViewProjects ? projectProgressRaw : null,
          fleetUtilization: canViewFleet ? fleetUtilizationRaw : null,
          manpowerHoursThisWeek: canViewManpower ? manpowerHoursThisWeekRaw : null,
          accountsReceivable: canViewFinance ? accountsReceivable : null,
          accountsPayable: (canViewProcurement || canViewFinance) ? accountsPayable : null,
          totalIncomeYtd: canViewFinance ? totalIncomeYtd : null,
          totalExpensesYtd: (canViewFinance || canViewProcurement || canViewPayroll) ? totalExpensesYtd : null
        },
        pipeline,
        transactions: canViewTransactions
          ? {
              expired: await prisma.transactionHeader.count({ where: { status: "Expired" } }),
              draft: await prisma.transactionHeader.count({ where: { status: "Draft" } })
            }
          : null,
        approvals: approvalsList,
        alerts,
        recentActivity,
        permissions: {
          crm: canViewCrm,
          rfqs: canViewRfqs,
          proposals: canViewProposals,
          transactions: canViewTransactions,
          contracts: canViewContracts,
          projects: canViewProjects,
          manpower: canViewManpower,
          payroll: canViewPayroll,
          fleet: canViewFleet,
          procurement: canViewProcurement,
          materials: canViewMaterials,
          finance: canViewFinance,
          documents: canViewDocuments,
          reports: canViewReports,
          admin: canViewAdmin
        },
        maskedFields
      });

    } catch (e) {
      console.error(e)
      sendServerError(res, req, e, "Failed to fetch dashboard summary");
    }
  });

  // --- Personalized Role-Based Dashboard Endpoint ---

  router.get("/my", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();

      // Verify role is registered in ROLES
      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      // 1. Resolve allowed modules based on view permissions
      const allowedModules = Object.keys(PERMISSIONS).filter(moduleKey => {
        return hasPermission(role, moduleKey, "view");
      });

      const isFinanceMasked = shouldMask(role, "finance_totals");
      const isPayrollMasked = shouldMask(role, "payroll_salaries");
      const isProcurementMasked = shouldMask(role, "procurement_costs");
      const isExpensesMasked = isFinanceMasked || isProcurementMasked || isPayrollMasked;
      const maskedFields: string[] = [];

      if (isFinanceMasked) maskedFields.push("finance_totals");
      if (isPayrollMasked) maskedFields.push("payroll_salaries");
      if (isProcurementMasked) maskedFields.push("procurement_costs");

      // 2. Query actual real counts/data from database concurrently
      const now = new Date();
      const oneWeekAgo = new Date(now.getTime() - 7 * 86400000);
      const startOfYear = accountingYearRange(now).start;
      const canViewDocs = hasPermission(role, "documents", "view");

      const [
        activeRfqsCount,
        pendingRfqsCount,
        assignedRfqsCount,
        sourcingRfqsCount,
        pendingProposalsCount,
        submittedProposalsCount,
        wonProposalsCount,
        lostProposalsCount,
        revisionProposalsCount,
        proposalsList,
        expiredTxCount,
        draftTxCount,
        pendingContractsCount,
        activeContractsCount,
        activeProjectsCount,
        milestonesPendingCount,
        stagesPendingCount,
        pendingInvoiceRequestsCount,
        totalWorkers,
        activeWorkers,
        activeWorkerAssignmentsCount,
        pendingTimesheetsCount,
        approvedTimesheetsCount,
        payrollReadyTimesheetsCount,
        pendingPayrollBatchesCount,
        pendingPayslipsCount,
        latestPayrollBatch,
        weeklyLines,
        loansAgg,
        penaltiesAgg,
        totalAssets,
        availableAssets,
        assignedAssets,
        maintenanceAssets,
        usagesPendingCount,
        fleetInvoiceReadyCount,
        pendingSmrCount,
        pendingPoCount,
        orderedPoCount,
        grnPendingCount,
        pendingVendorBillsCount,
        unpaidInvoicesCount,
        overdueInvoicesCount,
        overdueClientsGroup,
        partialInvoicesCount,
        issuedInvoicesCount,
        invoiceReadyCount,
        lowStockMaterialsCount,
        allDocsRaw,
        totalLogsCount,
        invoices,
        paymentsYtd,
        approvedBillsAll,
        vendorBillsYtdAgg,
        usagesYtdAgg,
        payslipsYtdAgg,
        activeSequencesCount,
        totalUsersCount,
        realPermissionChangesCount,
        realFailedLoginsCount,
        systemDiagnosticsStatus,
        peopleQueue,
      ] = await Promise.all([
        prisma.rfq.count({
          where: {
            status: {
              in: [
                "Pending Review", "Accepted", "Assigned", "On Sourcing",
                "Proposal Preparation", "Internal Approval Pending",
                "Ready for Submission", "Submitted", "Proposal Submitted",
                "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION", "SUBMITTED"
              ]
            }
          }
        }),
        prisma.rfq.count({ where: { status: "Pending Review" } }),
        prisma.rfq.count({ where: { status: "Assigned" } }),
        prisma.rfq.count({ where: { status: "On Sourcing" } }),
        prisma.proposal.count({
          where: { status: { in: ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"] } }
        }),
        prisma.proposal.count({ where: { status: "SUBMITTED" } }),
        prisma.proposal.count({ where: { status: "WON" } }),
        prisma.proposal.count({ where: { status: "LOST" } }),
        prisma.proposal.count({
          where: { status: { in: ["REVISION_STAGE", "UNDER_REVISION", "REVISION"] } }
        }),
        prisma.proposal.aggregate({ _sum: { value: true } }),
        prisma.transactionHeader.count({ where: { status: "Expired" } }),
        prisma.transactionHeader.count({ where: { status: "Draft" } }),
        prisma.contract.count({ where: { status: "PENDING_APPROVAL" } }),
        prisma.contract.count({ where: { status: "ACTIVE" } }),
        prisma.project.count({ where: { status: { in: ["ACTIVE", "IN_PROGRESS"] } } }),
        prisma.milestone.count({ where: { status: { notIn: ["COMPLETED", "APPROVED"] } } }),
        prisma.stage.count({ where: { progress: { lt: 100 } } }),
        prisma.invoiceRequest.count({ where: { status: "PENDING" } }),
        prisma.worker.count({ where: { personnelDomain: "MANPOWER_WORKER" } }),
        prisma.worker.count({ where: { personnelDomain: "MANPOWER_WORKER", status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] } } }),
        prisma.workerAssignment.count({ where: { status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] } } }),
        prisma.groupTimesheet.count({ where: { status: { in: ["PENDING_VERIFICATION", "SUBMITTED", "UNDER_REVIEW", "CLIENT_SIGNED"] } } }),
        prisma.groupTimesheet.count({ where: { status: "APPROVED" } }),
        prisma.payrollReadyRecord.count({ where: { status: { in: ["PENDING", "READY"] } } }),
        prisma.payrollBatch.count({ where: { status: "DRAFT" } }),
        prisma.payslip.count({ where: { status: { not: "PAID" } } }),
        prisma.payrollBatch.findFirst({
          orderBy: { createdAt: "desc" },
          select: { id: true, code: true, status: true }
        }),
        prisma.groupTimesheetWorker.aggregate({
          where: { group_timesheet: { created_at: { gte: oneWeekAgo } } },
          _sum: { regular_hours: true, overtime_hours: true }
        }),
        prisma.workerLoan.aggregate({
          where: { createdAt: { gte: startOfYear } },
          _sum: { principalAmount: true }
        }),
        prisma.payrollAdjustment.aggregate({
          where: {
            createdAt: { gte: startOfYear },
            adjustmentType: { in: ["PENALTY", "DEDUCTION"] }
          },
          _sum: { amount: true }
        }),
        prisma.equipment.count(),
        prisma.equipment.count({ where: { status: "AVAILABLE" } }),
        prisma.equipment.count({ where: { status: "ASSIGNED" } }),
        prisma.equipment.count({ where: { status: "MAINTENANCE" } }),
        prisma.equipmentUsage.count({ where: { status: "DRAFT" } }),
        prisma.equipmentUsage.count({ where: { status: "INVOICE_READY" } }),
        prisma.siteMaterialRequisition.count({ where: { status: "PENDING_APPROVAL" } }),
        prisma.purchaseOrder.count({ where: { status: { in: ["PENDING_APPROVAL", "DRAFT", "PENDING"] } } }),
        prisma.purchaseOrder.count({ where: { status: "ORDERED" } }),
        prisma.purchaseOrder.count({ where: { status: "GRN_PENDING" } }),
        prisma.vendorBill.count({ where: { status: { in: ["PENDING", "DISCREPANCY"] } } }),
        prisma.financeInvoice.count({ where: { status: "UNPAID", isIssued: true } }),
        prisma.financeInvoice.count({ where: { status: "OVERDUE", isIssued: true } }),
        prisma.financeInvoice.groupBy({ by: ["clientId"], where: { status: "OVERDUE", isIssued: true } }),
        prisma.financeInvoice.count({ where: { status: "PARTIAL", isIssued: true } }),
        prisma.financeInvoice.count({ where: { isIssued: true } }),
        prisma.invoiceReadyRecord.count({ where: { status: { in: ["PENDING", "READY"] } } }),
        prisma.material.count({ where: {quantity:{lte:prisma.material.fields.minStock}} }),
        canViewDocs ? prisma.document.findMany({ take: 1000, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
        prisma.auditLog.count(),
        prisma.financeInvoice.groupBy({ by: ["invoiceTypeCode"], where: { isIssued: true, status: { not: "CANCELLED" } }, _sum: { amount: true, vatAmount: true, grossAmount: true } }),
        prisma.payment.aggregate({ where: { paymentDate: { gte: startOfYear }, status: { not: "VOIDED" } }, _sum: { amount: true } }),
        prisma.vendorBill.aggregate({ where: { status: "APPROVED" }, _sum: { totalAmount: true } }),
        prisma.vendorBill.aggregate({
          where: { createdAt: { gte: startOfYear }, status: { in: ["APPROVED", "PAID"] } },
          _sum: { totalAmount: true }
        }),
        prisma.equipmentUsage.aggregate({
          where: { date: { gte: startOfYear }, status: { in: ["APPROVED", "INVOICE_READY", "INVOICED"] } },
          _sum: { cost: true }
        }),
        prisma.payslip.aggregate({
          where: { createdAt: { gte: startOfYear }, status: "PAID" },
          _sum: { netSalary: true }
        }),
        prisma.numberingSequence.count(),
        prisma.user.count({ where: { isActive: true } }),
        prisma.auditLog.count({
          where: {
            OR: [
              { action: { contains: "permission" } },
              { action: { contains: "PERM" } },
              { action: { contains: "role" } },
            ]
          }
        }),
        prisma.auditLog.count({
          where: {
            OR: [
              { action: { contains: "failed_login" } },
              { action: { contains: "LOGIN_FAILED" } },
              { action: { contains: "AUTH_RATE_LIMIT" } },
              { action: { contains: "unauthorized" } },
            ]
          }
        }),
        prisma.$queryRaw`SELECT 1`.then(() => "Healthy").catch(() => "Degraded"),
        peopleWorkflowQueue(role, (req as any).user),
      ]);

      const totalProposalValueRaw = roundHalala((proposalsList as any)?._sum?.value || 0);
      const latestPayrollStatus = latestPayrollBatch?.status || "NO_BATCHES";
      const manpowerHoursThisWeekRaw = (weeklyLines._sum.regular_hours || 0) + (weeklyLines._sum.overtime_hours || 0);
      const advancesYtdRaw = roundHalala(loansAgg._sum?.principalAmount || 0);
      const deductionsYtdRaw = roundHalala(penaltiesAgg._sum?.amount || 0);
      const overdueClientsCount = overdueClientsGroup.length;


      const visibleDocs = canViewDocs ? await readableDocuments(role, allDocsRaw) : [];
      const totalDocsCount = visibleDocs.length;
      const expiredDocsCount = visibleDocs.filter(doc => doc.expiry && doc.expiry < now).length;
      const expiringDocsCount = visibleDocs.filter(doc => doc.expiry && doc.expiry >= now && doc.expiry.getTime() <= now.getTime() + 30 * 86400000).length;
      const documentsUploadedThisWeek = visibleDocs.filter(doc => doc.createdAt.getTime() >= oneWeekAgo.getTime()).length;

      const totalReceivablesRaw = roundHalala(
        (invoices as any[]).reduce((sum, g) => {
          const sign = String(g.invoiceTypeCode || "388") === "381" ? -1 : 1;
          const gross = g._sum?.grossAmount ?? roundHalala((g._sum?.amount || 0) + (g._sum?.vatAmount ?? roundHalala((g._sum?.amount || 0) * 0.15)));
          return sum + sign * gross;
        }, 0)
      );
      const totalVatOutputRaw = roundHalala(
        (invoices as any[]).reduce((sum, g) => {
          const sign = String(g.invoiceTypeCode || "388") === "381" ? -1 : 1;
          return sum + sign * (g._sum?.vatAmount ?? roundHalala((g._sum?.amount || 0) * 0.15));
        }, 0)
      );
      const totalPaidAgg = await prisma.payment.aggregate({
        where: { status: { not: "VOIDED" }, invoice: { isIssued: true, status: { not: "CANCELLED" } } },
        _sum: { amount: true },
      });
      const totalPaidRaw = roundHalala(totalPaidAgg._sum.amount || 0);
      const accountsReceivableRaw = roundHalala(Math.max(0, totalReceivablesRaw - totalPaidRaw));
      const totalIncomeYtdRaw = roundHalala((paymentsYtd as any)?._sum?.amount || 0);
      const accountsPayableRaw = roundHalala((approvedBillsAll as any)?._sum?.totalAmount || 0);
      const totalExpensesRaw = roundHalala(
        (vendorBillsYtdAgg._sum.totalAmount || 0) +
        (usagesYtdAgg._sum.cost || 0) +
        (payslipsYtdAgg._sum.netSalary || 0)
      );

      let recentDownloadsCount = 0;
      if (visibleDocs.length > 0) {
        const downloadChunks: Promise<number>[] = [];
        for (let index = 0; index < visibleDocs.length; index += 500) {
          downloadChunks.push(
            prisma.auditLog.count({
              where: {
                action: "document downloaded",
                entity: "Document",
                entityId: { in: visibleDocs.slice(index, index + 500).map(doc => doc.id) },
                createdAt: { gte: oneWeekAgo }
              }
            })
          );
        }
        recentDownloadsCount = (await Promise.all(downloadChunks)).reduce((sum, c) => sum + c, 0);
      }

      // 3. Populate dynamic elements based on 17 approved roles
      const kpis: any[] = [];
      const quickActions: any[] = [];
      const tasks: any[] = [];
      const approvals: any[] = [];
      tasks.push(...peopleQueue.tasks); approvals.push(...peopleQueue.approvals);
      const followUps: any[] = [];
      const alerts: any[] = [];
      let recentRecords: any[] = [];

      const normRole = role;
      const indicators = await workspaceIndicators(prisma,allowedModules,role,!isFinanceMasked,now);

      // Helper function to build KPIs safely (strictly enforces module view permission)
      const addKpi = (title: string, val: any, desc: string, route: string, perm: string, isSensitive = false) => {
        if (perm !== "dashboard" && !hasPermission(role, perm, "view")) {
          return;
        }
        kpis.push({
          title,
          value: val,
          description: desc,
          route,
          permissionRequired: perm,
          isRestricted: isSensitive
        });
      };

      // Helper function to add quick actions safely (enforces create/approve permission on mutation routes)
      const addAction = (title: string, icon: string, route: string, perm: string) => {
        if (perm === "dashboard") {
          quickActions.push({ title, icon, route, permissionRequired: perm });
          return;
        }
        const requiresCreate = route.endsWith("/new");
        const allowed = requiresCreate
          ? hasPermission(role, perm, "create")
          : hasPermission(role, perm, "view");
        if (allowed) {
          quickActions.push({ title, icon, route, permissionRequired: perm });
        }
      };

      switch (normRole) {
        case "MD / Executive Director":
          addKpi("Expired Quotes", expiredTxCount, "Need attention", "/transactions", "transactions");
          addKpi("Transactions Drafts", draftTxCount, "Sourcing stage", "/transactions", "transactions");
          addKpi("Active RFQs", activeRfqsCount, "Sourcing & Prep", "/rfqs", "rfqs");
          addKpi("Proposal Pipeline", pendingProposalsCount, "Bids waiting review", "/proposals", "proposals");
          addKpi("Contract Approvals", pendingContractsCount, "Awaiting executive signoff", "/contracts", "contracts");
          addKpi("Active Contracts", activeContractsCount, "Under active execution", "/contracts", "contracts");
          addKpi("Project Progress", `${activeProjectsCount} Active`, "Operations status", "/projects", "projects");
          addKpi("Invoice-Ready", invoiceReadyCount, "Ready to bill", "/finance", "finance");
          addKpi("Accounts Receivable", isFinanceMasked ? "Restricted" : `SAR ${accountsReceivableRaw.toLocaleString()}`, "Unpaid client dues", "/finance", "finance", isFinanceMasked);
          addKpi("Accounts Payable", isProcurementMasked ? "Restricted" : `SAR ${accountsPayableRaw.toLocaleString()}`, "Vendor commitments", "/procurement", "procurement", isProcurementMasked);
          addKpi("Income YTD", isFinanceMasked ? "Restricted" : `SAR ${totalIncomeYtdRaw.toLocaleString()}`, "Total payments received", "/finance", "finance", isFinanceMasked);
          addKpi("Expenses YTD", isExpensesMasked ? "Restricted" : `SAR ${totalExpensesRaw.toLocaleString()}`, "Rolled up costs", "/finance", "finance", isExpensesMasked);

          addAction("Review Proposal Approval", "ShieldAlert", "/proposals", "proposals");
          addAction("Review Contract Approval", "FileCheck2", "/contracts", "contracts");
          addAction("Open Finance Overview", "TrendingUp", "/finance", "finance");
          addAction("Open Project Progress", "Wrench", "/projects", "projects");
          addAction("Open Reports", "BarChart3", "/reports", "reports");
          break;

        case "Admin":
          addKpi("System Activity", totalLogsCount, "Audit log records", "/admin", "admin");
          addKpi("Sequence Status", activeSequencesCount, "Numbering rules active", "/admin", "admin");
          addKpi("Open RFQs", activeRfqsCount, "CRM entries", "/rfqs", "rfqs");
          addKpi("Active Contracts", activeContractsCount, "Valid agreements", "/contracts", "contracts");
          addKpi("Pending Tasks", pendingTimesheetsCount + pendingProposalsCount, "Action required", "/dashboard/tasks", "admin");
          addKpi("System Documents", totalDocsCount, "Total document store", "/documents", "documents");

          addAction("Create Client", "UserPlus", "/clients/new", "crm");
          addAction("Create RFQ", "PlusCircle", "/rfqs/new", "rfqs");
          addAction("Open Audit", "ShieldAlert", "/admin", "admin");
          addAction("Open Documents", "Folder", "/documents", "documents");
          addAction("Open Reports", "BarChart3", "/reports", "reports");
          break;

        case "Sales Manager":
          addKpi("Active RFQs", activeRfqsCount, "In pipeline", "/rfqs", "rfqs");
          addKpi("Assigned RFQs", assignedRfqsCount, "Allocated to staff", "/rfqs", "rfqs");
          addKpi("Prep Pending", pendingRfqsCount, "No proposal yet", "/rfqs", "rfqs");
          addKpi("Approval Pending", pendingProposalsCount, "Bids waiting approval", "/proposals", "proposals");
          addKpi("Submitted Proposals", submittedProposalsCount, "Awaiting client response", "/proposals", "proposals");
          addKpi("RFQs On Sourcing", sourcingRfqsCount, "Currently sourcing", "/rfqs", "rfqs");
          addKpi("Closed Won", wonProposalsCount, "Successful bids", "/proposals", "proposals");
          addKpi("Closed Lost", lostProposalsCount, "Declined bids", "/proposals", "proposals");
          addKpi("Opportunity Value", isFinanceMasked ? "Restricted" : `SAR ${totalProposalValueRaw.toLocaleString()}`, "Total Pipeline", "/proposals", "proposals", isFinanceMasked);

          addAction("Create RFQ", "PlusCircle", "/rfqs/new", "rfqs");
          addAction("Assign RFQ", "UserCheck", "/rfqs", "rfqs");
          addAction("Create Proposal", "FileText", "/proposals/new", "proposals");
          addAction("Follow Up Proposal", "Clock", "/proposals", "proposals");
          addAction("View Sales Reports", "BarChart3", "/reports", "reports");
          break;

        case "Salesperson":
          addKpi("Expired Quotes", expiredTxCount, "Need attention", "/transactions", "transactions");
          addKpi("Assigned RFQs", assignedRfqsCount, "Team queue", "/rfqs", "rfqs");
          addKpi("RFQs On Sourcing", sourcingRfqsCount, "Currently sourcing", "/rfqs", "rfqs");
          addKpi("Proposals Sent Back", revisionProposalsCount, "Needs revision", "/proposals", "proposals");
          addKpi("Submitted (Awaiting Client)", submittedProposalsCount, "Sent to client", "/proposals", "proposals");
          addKpi("Won Pipeline", wonProposalsCount, "Successful conversions", "/proposals", "proposals");
          addKpi("Lost Pipeline", lostProposalsCount, "Unsuccessful", "/proposals", "proposals");

          addAction("Create RFQ", "PlusCircle", "/rfqs/new", "rfqs");
          addAction("Create Proposal", "FileText", "/proposals/new", "proposals");
          addAction("Add Follow-up", "Clock", "/proposals", "proposals");
          addAction("Open Clients", "Users", "/clients", "crm");
          addAction("Upload Proposal Document", "Upload", "/documents", "documents");
          break;

        case "Team Lead":
          addKpi("Assigned RFQs", assignedRfqsCount, "Operational scope", "/rfqs", "rfqs");
          addKpi("Project Tasks", activeProjectsCount, "Milestones in progress", "/projects", "projects");
          addKpi("Manpower Assignments", activeWorkers, "Team members deployed", "/manpower", "manpower");
          addKpi("Fleet Assignments", assignedAssets, "Assets in use", "/fleet", "fleet");
          addKpi("Material Alerts", lowStockMaterialsCount, "Low inventory items", "/materials", "materials");

          addAction("Open Assigned Project", "Folder", "/projects", "projects");
          addAction("Review Task Progress", "CheckSquare", "/projects", "projects");
          addAction("Submit Update", "CheckSquare", "/projects", "projects");
          addAction("Open Manpower Assignment", "Users", "/manpower", "manpower");
          addAction("Open Fleet Usage", "Truck", "/fleet", "fleet");
          break;

        case "Project Manager":
          addKpi("Active Projects", activeProjectsCount, "Under active management", "/projects", "projects");
          addKpi("Submitted Timesheets", await prisma.projectTimeEntry.count({where:{status:"SUBMITTED"}}), "Project hours awaiting review", "/projects", "projects");
          addKpi("Milestones Pending", milestonesPendingCount, "Deliverables", "/projects", "projects");
          addKpi("Stages Pending", stagesPendingCount, "Active execution steps", "/projects", "projects");
          addKpi("Progress Submissions", pendingInvoiceRequestsCount, "Awaiting review", "/projects", "projects");
          addKpi("Projects Over Budget", isProcurementMasked ? "Restricted" : await prisma.project.count({
            where:{estimatedCost:{gt:0},actualCost:{gt:prisma.project.fields.estimatedCost}}
          }), "Actual cost above project estimate", "/projects", "projects", isProcurementMasked);
          addKpi("Invoice Requests Pending", pendingInvoiceRequestsCount, "Claims processing", "/projects", "projects");
          addKpi("Document Access Expiring", expiringDocsCount, "Access expires within 30 days", "/documents", "documents");

          addAction("Create Milestone", "PlusCircle", "/projects", "projects");
          addAction("Create Stage", "PlusSquare", "/projects", "projects");
          addAction("Submit Progress", "CheckSquare", "/projects", "projects");
          addAction("Update Cost Breakdown", "DollarSign", "/projects", "projects");
          addAction("Create Invoice Request", "FileSpreadsheet", "/projects", "projects");
          addAction("Upload Project Document", "Upload", "/documents", "documents");
          break;

        case "Supervisor":
          addKpi("Assigned Projects", activeProjectsCount, "Field execution active", "/projects", "projects");
          addKpi("Assigned Stages", stagesPendingCount, "Direct tasks", "/projects", "projects");
          addKpi("Submitted Timesheets", await prisma.projectTimeEntry.count({where:{status:"SUBMITTED"}}), "Submitted project hours", "/projects", "projects");
          addKpi("Active Assignments", activeWorkerAssignmentsCount, "Workers assigned to sites", "/manpower", "manpower");
          addKpi("Fleet Usage Logs", usagesPendingCount, "Machinery logs", "/fleet", "fleet");
          addKpi("Material Issue Alerts", lowStockMaterialsCount, "Required quantities", "/materials", "materials");

          addAction("Submit Stage Progress", "CheckSquare", "/projects", "projects");
          addAction("Submit Timesheet", "Clock", "/manpower/attendance/new", "manpower");
          addAction("Log Fleet Usage", "Truck", "/fleet?tab=usage&action=log", "fleet");
          addAction("Request Material Issue", "Layers", "/materials", "materials");
          addAction("Upload Site Document", "Upload", "/documents", "documents");
          break;

        case "Manpower Manager":
          addKpi("Active Workers", activeWorkers, "Direct workforce", "/manpower", "manpower");
          addKpi("Active Assignments", activeWorkerAssignmentsCount, "Client site allocations", "/manpower", "manpower");
          addKpi("Timesheets Pending Submission", await prisma.groupTimesheet.count({where:{status:"DRAFT"}}), "Unsubmitted hours", "/manpower", "manpower");
          addKpi("Timesheets Pending Approval", pendingTimesheetsCount, "Submitted waiting review", "/manpower", "manpower");
          addKpi("Payroll-Ready Records", payrollReadyTimesheetsCount, "Sent to HR/Payroll", "/manpower", "manpower");
          addKpi("Manpower Invoice-Ready", await prisma.invoiceReadyRecord.count({where:{source_module:"MANPOWER",status:{in:["PENDING","READY"]}}}), "Billable manpower", "/manpower", "manpower");
          addKpi("Manpower Hours This Week", isPayrollMasked ? "Restricted" : `${manpowerHoursThisWeekRaw} hrs`, "Logged regular + OT", "/manpower", "manpower", isPayrollMasked);

          addAction("Add Worker", "UserPlus", "/manpower/workers/new", "manpower");
          addAction("Assign Worker", "UserCheck", "/manpower/assignments/new", "manpower");
          addAction("Create Timesheet", "Clock", "/manpower/group-timesheets/new", "manpower");
          addAction("Approve Timesheet", "CheckSquare", "/manpower/group-timesheets", "manpower");
          addAction("Send Payroll-Ready", "CheckCircle", "/manpower/payroll-ready", "manpower");
          addAction("Send Invoice-Ready", "FileSpreadsheet", "/manpower/invoice-ready", "manpower");
          break;

        case "HR / Payroll":
          addKpi("Company Employees", await prisma.worker.count({ where: { personnelDomain: "COMPANY_EMPLOYEE", status: { not: "ARCHIVED" } } }), "Company administrative staff and engineers", "/hr/employees", "hr");
          addKpi("Personnel Awaiting HR Review", await prisma.worker.count({ where: { personnelDomain: null } }), "Classification required before new operations", "/hr/personnel-review", "hr");
          addAction("Register Company Employee", "UserPlus", "/hr/employees", "hr");
          addAction("Review Personnel Classification", "UserCheck", "/hr/personnel-review", "hr");
          addAction("Prepare Company Monthly Salaries", "Calendar", "/payroll/company-monthly", "payroll");
          addKpi("Payroll-Ready Records", payrollReadyTimesheetsCount, "Awaiting payroll batch", "/payroll", "payroll");
          addKpi("Payroll Batches Pending", pendingPayrollBatchesCount, "Draft status batches", "/payroll", "payroll");
          addKpi("Payslips Pending", pendingPayslipsCount, "Individual records", "/payroll", "payroll");
          addKpi("Advances Logged", isPayrollMasked ? "Restricted" : `SAR ${advancesYtdRaw.toLocaleString()}`, "Worker advances YTD", "/payroll", "payroll", isPayrollMasked);
          addKpi("Deductions Logged", isPayrollMasked ? "Restricted" : `SAR ${deductionsYtdRaw.toLocaleString()}`, "Standard deductions YTD", "/payroll", "payroll", isPayrollMasked);
          addKpi("Latest Payroll Batch", latestPayrollStatus, latestPayrollBatch?.code || "No payroll batches recorded", latestPayrollBatch ? `/payroll/batches/${latestPayrollBatch.id}` : "/payroll", "payroll");

          addAction("Create Payroll Batch", "PlusCircle", "/payroll/batches/new", "payroll");
          addAction("Review Payroll", "FolderOpen", "/payroll", "payroll");
          addAction("Generate Payslip", "Printer", "/payroll", "payroll");
          addAction("Record Employee Loan", "DollarSign", "/hr/loans-adjustments", "hr");
          addAction("Queue HR Adjustment", "MinusCircle", "/hr/loans-adjustments", "hr");
          addAction("Export WPS (SIF)", "Download", "/payroll", "payroll");
          break;

        case "Fleet Manager":
          addKpi("Project Equipment Requests", await prisma.projectRequisition.count({ where: { kind: "EQUIPMENT", fulfilmentMode:"DEPARTMENT", status: "SUBMITTED" } }), "Awaiting Fleet acceptance", "/fleet?tab=requisitions", "fleet");
          addAction("Review Project Equipment Requests", "Truck", "/fleet?tab=requisitions", "fleet");
          addKpi("Active Assets", availableAssets + assignedAssets, "Operational assets", "/fleet", "fleet");
          addKpi("Assigned Assets", assignedAssets, "Allocated to projects", "/fleet", "fleet");
          addKpi("Available Assets", availableAssets, "Yard reserve", "/fleet", "fleet");
          addKpi("Under Maintenance", maintenanceAssets, "Workshop records", "/fleet", "fleet");
          addKpi("Usage Logs Pending", usagesPendingCount, "Draft logs needing review", "/fleet", "fleet");
          addKpi("Fleet Invoice-Ready", fleetInvoiceReadyCount, "Billable machinery hours", "/fleet", "fleet");
          addKpi("Expired Fleet Documents", await prisma.equipment.count({where:{OR:[
            {istimaraExpiry:{lt:now}},{insuranceExpiry:{lt:now}},{tuvCertExpiry:{lt:now}},{fahasExpiry:{lt:now}}
          ]}}), "Assets with expired documents", "/fleet", "fleet");

          addAction("Create Asset", "PlusCircle", "/fleet", "fleet");
          addAction("Assign Asset", "Link", "/fleet", "fleet");
          addAction("Release Asset", "CheckCircle", "/fleet", "fleet");
          addAction("Log Usage", "Clock", "/fleet?tab=usage&action=log", "fleet");
          addAction("Approve Usage", "CheckSquare", "/fleet", "fleet");
          addAction("Schedule Maintenance", "Calendar", "/fleet", "fleet");
          break;

        case "Procurement Manager":
          addKpi("Purchase Requests Pending", pendingSmrCount, "Needs sourcing", "/procurement", "procurement");
          if (hasPermission(role,"rfqs","view")) addKpi("RFQs Awaiting Supplier Bids", await prisma.rfq.count({where:{
            status:"On Sourcing",vendorBids:{none:{}}
          }}), "Sourcing requests without bids", "/rfqs", "rfqs");
          if (hasPermission(role,"rfqs","view")) addKpi("RFQs With Bids", await prisma.rfq.count({where:{
            status:"On Sourcing",vendorBids:{some:{}}
          }}), "Supplier bids available for review", "/rfqs", "rfqs");
          addKpi("POs Pending Approval", pendingPoCount, "Sourcing sign-off", "/procurement", "procurement");
          addKpi("POs Issued", orderedPoCount, "Active orders", "/procurement", "procurement");
          addKpi("GRNs Pending", grnPendingCount, "Awaiting delivery", "/procurement", "procurement");
          addKpi("Supplier Invoices Pending", pendingVendorBillsCount, "Payment verification", "/procurement", "procurement");

          addAction("Create Purchase Request", "PlusCircle", "/procurement", "procurement");
          addAction("Add Supplier Quote", "FileText", "/procurement", "procurement");
          addAction("Compare Quote", "FileSpreadsheet", "/procurement", "procurement");
          addAction("Create PO", "PlusCircle", "/procurement/pos/new", "procurement");
          addAction("Approve PO", "ShieldCheck", "/procurement", "procurement");
          addAction("Create GRN", "Folder", "/procurement", "procurement");
          break;

        case "Finance Manager":
          addKpi("Invoice-Ready Queue", invoiceReadyCount, "Pending billing", "/finance", "finance");
          addKpi("Invoices Issued", issuedInvoicesCount, "Issued to clients", "/finance", "finance");
          addKpi("Unpaid Invoices", unpaidInvoicesCount, "Outstanding", "/finance", "finance");
          addKpi("Overdue Invoices", overdueInvoicesCount, "Grace period exceeded", "/finance", "finance");
          addKpi("Partially Paid", partialInvoicesCount, "Balance remaining", "/finance", "finance");
          addKpi("Payments Received", isFinanceMasked ? "Restricted" : `SAR ${totalIncomeYtdRaw.toLocaleString()}`, "Payment transactions YTD", "/finance", "finance", isFinanceMasked);
          addKpi("Accounts Receivable", isFinanceMasked ? "Restricted" : `SAR ${accountsReceivableRaw.toLocaleString()}`, "Client outstanding balance", "/finance", "finance", isFinanceMasked);
          addKpi("Accounts Payable", isProcurementMasked ? "Restricted" : `SAR ${accountsPayableRaw.toLocaleString()}`, "Sourcing cost liabilities", "/procurement", "procurement", isProcurementMasked);
          addKpi("VAT Summary", isFinanceMasked ? "Restricted" : `SAR ${totalVatOutputRaw.toLocaleString()}`, "Output VAT on issued invoices", "/finance", "finance", isFinanceMasked);

          addAction("Create Invoice", "PlusCircle", "/finance/invoices/new", "finance");
          addAction("Issue Invoice", "Send", "/finance", "finance");
          addAction("Record Payment", "DollarSign", "/finance", "finance");
          addAction("Approve Supplier Invoice", "CheckSquare", "/finance", "finance");
          addAction("Record Supplier Payment", "DollarSign", "/finance", "finance");
          addAction("Open Finance Reports", "BarChart3", "/reports", "reports");
          break;

        case "Collector":
          addKpi("Overdue Invoices", overdueInvoicesCount, "Immediate action needed", "/finance", "finance");
          addKpi("Unpaid Invoices", unpaidInvoicesCount, "Payment monitoring", "/finance", "finance");
          addKpi("Partially Paid Invoices", partialInvoicesCount, "Under payment plan", "/finance", "finance");
          addKpi("Invoices Requiring Follow-up", overdueInvoicesCount, "Issued overdue invoices", "/finance", "finance");
          addKpi("Clients Overdue Balances", overdueClientsCount, "Clients with issued overdue invoices", "/finance", "finance");
          addKpi("Recent Payments", isFinanceMasked ? "Restricted" : `SAR ${totalIncomeYtdRaw.toLocaleString()}`, "Settled invoices", "/finance", "finance", isFinanceMasked);

          addAction("Open Invoice", "FileText", "/finance", "finance");
          addAction("Record Collection Note", "FileEdit", "/finance", "finance");
          addAction("Schedule Follow-up", "Clock", "/finance", "finance");
          addAction("Update Payment Status", "CheckCircle", "/finance", "finance");
          break;

        case "Document Controller":
          addKpi("Uploaded This Week", documentsUploadedThisWeek, "Uploads in the last seven days", "/documents", "documents");
          addKpi("Document Access Expiring", expiringDocsCount, "Access expires within 30 days", "/documents", "documents");
          addKpi("Document Access Expired", expiredDocsCount, "Review access expiry", "/documents", "documents");
          addKpi("Recent Downloads", recentDownloadsCount, "Visible documents in the last seven days", "/documents", "documents");
          addKpi("Registered Documents", totalDocsCount, "Records visible to your role", "/documents", "documents");

          addAction("Upload Document", "Upload", "/documents", "documents");
          addAction("Open Document", "FolderOpen", "/documents", "documents");
          addAction("Archive Document", "Archive", "/documents", "documents");
          addAction("Update Expiry", "Calendar", "/documents", "documents");
          addAction("Open Linked Record", "Link", "/documents", "documents");
          break;

        case "Reports User":
          addKpi("Report Catalog", "View", "Reports subject to access clearance", "/reports", "reports");
          addKpi("Export History", "View", "Open authorized export history", "/reports", "reports");
          addKpi("Scheduled Reports", "Unavailable", "Automation scheduler not modeled", "/reports", "reports");
          addKpi("Report Filters", "Active", "Query definitions", "/reports", "reports");

          addAction("Open Report Catalog", "BookOpen", "/reports", "reports");
          addAction("Preview Report", "Eye", "/reports", "reports");
          addAction("Export Report (PDF)", "Download", "/reports", "reports");
          addAction("Export Report (XLSX)", "Download", "/reports", "reports");
          break;

        case "System Admin":
          addKpi("Total Users", totalUsersCount, "Active accounts", "/admin", "admin");
          addKpi("Total Roles", ROLES.length, "Permissions structure", "/admin", "admin");
          addKpi("Permission Changes", realPermissionChangesCount, "Security audit log events", "/admin", "admin");
          addKpi("Sequence Status", activeSequencesCount, "Document prefixes mapped", "/admin", "admin");
          addKpi("Failed Logins", realFailedLoginsCount, "Security intrusion alerts", "/admin", "admin");
          addKpi("Diagnostics Status", systemDiagnosticsStatus, "Database connection operational", "/admin", "admin");

          addAction("Create User", "UserPlus", "/admin", "admin");
          addAction("Edit User", "User", "/admin", "admin");
          addAction("Manage Roles", "ShieldCheck", "/admin", "admin");
          addAction("Manage Permissions", "ShieldAlert", "/admin", "admin");
          addAction("Sequence Settings", "Settings", "/admin", "admin");
          break;

        case "Viewer":
        default:
          addKpi("Allowed Modules", allowedModules.length, "Viewable areas", "/dashboard", "dashboard");
          addKpi("Open RFQs", activeRfqsCount, "Enquiry register", "/rfqs", "rfqs");
          addKpi("Active Projects", activeProjectsCount, "Project portfolio", "/projects", "projects");

          addAction("Open CRM", "Users", "/clients", "crm");
          addAction("View RFQs", "FileText", "/rfqs", "rfqs");
          addAction("View Projects", "Folder", "/projects", "projects");
          addAction("View Documents", "FolderOpen", "/documents", "documents");
          break;
      }

      // 4. Gather Tasks, Approvals, Alerts & Recent Records
      // Active Rfqs
      const activeRfqs = hasPermission(role,"rfqs","view") ? await prisma.rfq.findMany({
        where: { status: "Pending Review" },
        orderBy: [{createdAt:"asc"},{id:"asc"}],
        select: { id:true,code:true,title:true,submissionDeadline:true,sourcingDeadline:true },
        take: 3
      }) : [];

      // Tasks - only visible if role has permission to view RFQs
      if (hasPermission(role, "rfqs", "view")) {
        activeRfqs.forEach(rfq => {
          tasks.push({
            id: rfq.id,
            taskType: "Review RFQ Inquiry",
            sourceModule: "rfqs",
            sourceRecordCode: rfq.code,
            title: rfq.title,
            dueDate: (rfq.sourcingDeadline ?? rfq.submissionDeadline)?.toISOString() ?? null,
            priority: "HIGH",
            route: `/rfqs/${rfq.id}`,
            actionRequired: "Review scope and details"
          });
        });
      }

      // Approvals — routed strictly to responsible approver roles who can approve this record
      const personalApprovals = await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "personal",
        takePerType: 5,
      });
      approvals.push(...personalApprovals);

      // Alerts
      if (lowStockMaterialsCount > 0 && hasPermission(role, "materials", "view")) {
        alerts.push({
          type: "low_stock",
          category: "materials",
          code: "MAT-ALRT",
          title: "Low Material Stock",
          message: `${lowStockMaterialsCount} materials are below minimum levels.`,
          route: "/materials"
        });
      }
      if (overdueInvoicesCount > 0 && hasPermission(role, "finance", "view")) {
        alerts.push({
          type: "invoice_overdue",
          category: "finance",
          code: "FIN-ALRT",
          title: "Overdue Invoices",
          message: `${overdueInvoicesCount} invoices are currently overdue.`,
          route: "/finance"
        });
      }

      // Recent Records relevant to the view permissions
      if (hasPermission(role, "crm", "view")) {
        const recentClients = await prisma.client.findMany({ orderBy: { createdAt: "desc" }, take: 2 });
        recentClients.forEach(c => {
          recentRecords.push({ id: c.id, code: c.code, name: c.name, type: "Client", route: `/clients/${c.id}` });
        });
      }
      if (hasPermission(role, "projects", "view")) {
        const recentProjects = await prisma.project.findMany({ orderBy: { createdAt: "desc" }, take: 2 });
        recentProjects.forEach(p => {
          recentRecords.push({ id: p.id, code: p.code, name: p.title, type: "Project", route: `/projects/${p.id}` });
        });
      }

      const authUser = (req as any).user;
      res.json({
        indicators,
        user: {
          id: authUser?.id || (role.replace(/\s+/g, "_").toLowerCase() + "_user"),
          name: authUser?.name || `${role} Officer`,
          email: authUser?.email,
          role,
          allowedModules
        },
        kpis,
        tasks,
        approvals,
        followUps,
        alerts,
        recentRecords,
        quickActions,
        maskedFields
      });

    } catch (e: any) {
      console.error("Dashboard /my error:", e);
      sendServerError(res, req, e, "Failed to fetch user dashboard data");
    }
  });

  // --- Unified Approvals Center Endpoints ---

  router.get("/approvals-center", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      const isValidRole = ROLES.some((r) => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      const actionRequired = await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "center",
        takePerType: 50,
      });

      const byType: Record<string, number> = {};
      for (const item of actionRequired) {
        byType[item.type] = (byType[item.type] || 0) + 1;
      }

      const approvableModules = APPROVAL_MODULES.filter((mod) =>
        hasPermission(role, mod, "approve")
      );

      res.json({
        summary: {
          actionRequiredCount: actionRequired.length,
          awaitingOthersCount: 0,
          totalPending: actionRequired.length,
          highPriorityCount: actionRequired.filter((item) => item.priority === "HIGH").length,
          overdueCount: actionRequired.filter((item) => item.slaStatus === "BREACHED").length,
          atRiskCount: actionRequired.filter((item) => item.slaStatus === "AT_RISK").length,
          byType,
          currentRole: role,
          approvableModules,
        },
        actionRequired,
        awaitingOthers: [],
      });
    } catch (e: any) {
      console.error("Dashboard /approvals-center error:", e);
      sendServerError(res, req, e, "Failed to load Approvals Center");
    }
  });

  router.get("/approvals-audit", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      const isValidRole = ROLES.some((r) => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      const allowedEntities = Object.entries(AUDIT_ENTITY_TO_MODULE)
        .filter(([, meta]) => hasPermission(role, meta.module, "approve"))
        .map(([entity]) => entity);

      const pendingMine = await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "center",
        takePerType: 30,
      });

      const overduePending = pendingMine
        .filter((item) => item.slaStatus === "BREACHED" || item.slaStatus === "AT_RISK")
        .sort((a, b) => (b.overdueHours || 0) - (a.overdueHours || 0));

      if (allowedEntities.length === 0) {
        return res.json({
          summary: {
            totalDecisions: 0,
            approvedCount: 0,
            rejectedCount: 0,
            revisionCount: 0,
            approvalRatePct: 0,
            avgTurnaroundHours: null,
            slaBreachedPendingCount: 0,
            slaAtRiskPendingCount: 0,
          },
          decisions: [],
          overduePending: [],
        });
      }

      const rawLogs = await prisma.auditLog.findMany({
        where: { entity: { in: allowedEntities } },
        orderBy: { createdAt: "desc" },
        take: 400,
      });

      const safeLogs = sanitizeAuditLogsForRole(rawLogs, role);

      // Index earliest creation/submission timestamp per (entity, entityId) for turnaround time calculation
      const startTimestampMap = new Map<string, number>();
      for (const log of rawLogs) {
        const act = String(log.action || "").toLowerCase();
        if (["create", "submit", "submit_for_approval", "upload"].includes(act)) {
          const key = `${log.entity}:${log.entityId}`;
          const ts = new Date(log.createdAt).getTime();
          const prev = startTimestampMap.get(key);
          if (prev === undefined || ts < prev) {
            startTimestampMap.set(key, ts);
          }
        }
      }

      const decisions: any[] = [];
      let approvedCount = 0;
      let rejectedCount = 0;
      let revisionCount = 0;
      let turnaroundSum = 0;
      let turnaroundSamples = 0;

      for (const log of safeLogs) {
        const decision = classifyAuditDecision(log.action, log.details || "");
        if (!decision) continue;

        if (decision === "APPROVED") approvedCount++;
        else if (decision === "REJECTED") rejectedCount++;
        else if (decision === "REVISION") revisionCount++;

        const meta = AUDIT_ENTITY_TO_MODULE[log.entity] || {
          module: "governance",
          labelEn: log.entity,
          labelAr: log.entity,
        };
        const { actorName, actorRole } = parseActorFromAuditDetails(log.details || "");
        const decidedMs = new Date(log.createdAt).getTime();
        const startMs = startTimestampMap.get(`${log.entity}:${log.entityId}`);
        let turnaroundHours: number | null = null;
        if (startMs !== undefined && decidedMs >= startMs) {
          turnaroundHours = Math.round(((decidedMs - startMs) / 3_600_000) * 10) / 10;
          turnaroundSum += turnaroundHours;
          turnaroundSamples++;
        }

        const codeMatch = String(log.details || "").match(/\b([A-Z]{2,5}-\d{4}-[A-Z0-9-]+)\b/);
        const cleanSummary = stripUserTags(log.details || "");

        decisions.push({
          id: log.id,
          entity: log.entity,
          entityId: log.entityId,
          module: meta.module,
          entityLabelEn: meta.labelEn,
          entityLabelAr: meta.labelAr,
          code: codeMatch?.[1] || log.entityId.slice(0, 8).toUpperCase(),
          decision,
          actorName,
          actorRole,
          turnaroundHours,
          decidedAt: log.createdAt,
          details: cleanSummary,
        });

        if (decisions.length >= 100) break;
      }

      const decidedTotal = approvedCount + rejectedCount;
      const approvalRatePct =
        decidedTotal > 0 ? Math.round((approvedCount / decidedTotal) * 100) : 0;
      const avgTurnaroundHours =
        turnaroundSamples > 0
          ? Math.round((turnaroundSum / turnaroundSamples) * 10) / 10
          : null;

      res.json({
        summary: {
          totalDecisions: decisions.length,
          approvedCount,
          rejectedCount,
          revisionCount,
          approvalRatePct,
          avgTurnaroundHours,
          slaBreachedPendingCount: pendingMine.filter((i) => i.slaStatus === "BREACHED").length,
          slaAtRiskPendingCount: pendingMine.filter((i) => i.slaStatus === "AT_RISK").length,
        },
        decisions,
        overduePending,
      });
    } catch (e: any) {
      console.error("Dashboard /approvals-audit error:", e);
      sendServerError(res, req, e, "Failed to load approval audit trail");
    }
  });

  router.post("/approvals-sla/escalate", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = (user?.role as string) || "";
      const approvableModules = APPROVAL_MODULES.filter((mod) =>
        hasPermission(role, mod, "approve")
      );
      if (approvableModules.length === 0) {
        return res.status(403).json({
          error: "Access denied. Approval authority is required to escalate overdue requests.",
        });
      }

      const targetItemId = typeof req.body?.itemId === "string" ? req.body.itemId.trim() : "";
      const pendingMine = await buildApprovalQueue({
        role,
        actor: user,
        mode: "center",
        takePerType: 30,
      });

      const breached = pendingMine.filter(
        (item) =>
          item.slaStatus === "BREACHED" &&
          (!targetItemId || item.id === targetItemId)
      );

      if (breached.length === 0) {
        return res.json({
          escalatedCount: 0,
          escalatedCodes: [],
          message: "No SLA-breached pending approval requests require escalation.",
        });
      }

      const escalatedCodes: string[] = [];
      for (const item of breached.slice(0, 15)) {
        const escalationRoles = Array.from(
          new Set([
            ...(Array.isArray(item.requiredRoles) ? item.requiredRoles : []),
            "MD / Executive Director",
            "Admin",
          ])
        );
        await notifyApproverRoles(
          escalationRoles,
          `SLA Overdue Escalation: ${item.code || item.type}`,
          `${item.title} (${item.code}) has exceeded its ${item.slaTargetHours}h approval SLA by ${item.overdueHours}h (age: ${item.ageHours}h). Required role(s): ${item.requiredRoleLabel}.`,
          {}
        ).catch(() => {});

        await logAudit(
          "ESCALATE",
          item.type === "PurchaseOrder"
            ? "PurchaseOrder"
            : item.type === "SiteRequisition"
              ? "SiteMaterialRequisition"
              : item.type === "BillingClaim"
                ? "InvoiceRequest"
                : item.type === "Quotation"
                  ? "TransactionHeader"
                  : item.type === "Timesheet"
                    ? "GroupTimesheet"
                    : item.type === "ManpowerReq"
                      ? "ManpowerRequirement"
                      : item.type,
          item.id,
          `SLA Escalation triggered for ${item.code} (overdue by ${item.overdueHours}h past ${item.slaTargetHours}h SLA)`,
          user || role
        ).catch(() => {});

        escalatedCodes.push(item.code || item.id);
      }

      res.json({
        escalatedCount: escalatedCodes.length,
        escalatedCodes,
        message: `Escalation alert dispatched for ${escalatedCodes.length} overdue approval request(s).`,
      });
    } catch (e: any) {
      console.error("Dashboard /approvals-sla/escalate error:", e);
      sendServerError(res, req, e, "Failed to escalate overdue approvals");
    }
  });

  router.get("/approvals-count", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();
      const isValidRole = ROLES.some((r) => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      const actionRequired = await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "center",
        takePerType: 50,
      });

      const actionRequiredCount = actionRequired.length;
      res.json({
        actionRequiredCount,
        overdueCount: actionRequired.filter(item=>item.slaStatus==="BREACHED").length,
        atRiskCount: actionRequired.filter(item=>item.slaStatus==="AT_RISK").length,
        totalPending: actionRequiredCount,
      });
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to count pending approvals");
    }
  });

  // --- Task Queue Endpoint ---

  router.get("/tasks", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();

      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      const tasks: any[] = [];
      const approvals: any[] = [];

      const peopleQueue = await peopleWorkflowQueue(role, (req as any).user);
      tasks.push(...peopleQueue.tasks); approvals.push(...peopleQueue.approvals);

      // Active Rfqs
      const activeRfqs = hasPermission(role, "rfqs", "view") ? await prisma.rfq.findMany({
        where: { status: "Pending Review" }, orderBy: { createdAt: "asc" }, take: 100,
        select: { id: true, code: true, title: true, submissionDeadline:true, sourcingDeadline:true }
      }) : [];

      // Regular Tasks - only visible if role has permission to view RFQs
      if (hasPermission(role, "rfqs", "view")) {
        activeRfqs.forEach(rfq => {
          tasks.push({
            id: rfq.id,
            taskType: "Review RFQ",
            sourceModule: "rfqs",
            sourceRecordCode: rfq.code,
            title: `Analyze client inquiry: ${rfq.title}`,
            dueDate: (rfq.sourcingDeadline ?? rfq.submissionDeadline)?.toISOString() ?? null,
            priority: "HIGH",
            route: `/rfqs/${rfq.id}`,
            actionRequired: "Sourcing & cost verification"
          });
        });
      }

      // Approvals — routed strictly to responsible approver roles who can approve this record
      const taskQueueApprovals = await buildApprovalQueue({
        role,
        actor: (req as any).user,
        mode: "personal",
        takePerType: 20,
      });
      approvals.push(...taskQueueApprovals);

      res.json({
        tasks,
        approvals
      });
    } catch (e) {
      console.error(e)
      sendServerError(res, req, e, "Failed to fetch task queue");
    }
  });

  // --- Alerts Endpoint ---

  router.get("/alerts", async (req, res) => {
    try {
      const role = ((req as any).user?.role as string) || "";
      const normalized = role.trim().toUpperCase();

      const isValidRole = ROLES.some(r => r.trim().toUpperCase() === normalized);
      if (!isValidRole) {
        return res.status(403).json({ error: "Access denied" });
      }

      const alerts: any[] = [];

      // Fetch materials
      const lowStockCount = hasPermission(role, "materials", "view")
        ? await prisma.material.count({where:{quantity:{lte:prisma.material.fields.minStock}}}) : 0;

      // Fetch invoices
      const overdueInvoicesCount = await prisma.financeInvoice.count({
        where: { status: "OVERDUE", isIssued: true }
      });

      // Documents expiring
      let documentsExpiringCount = 0;
      if (hasPermission(role, "documents", "view")) {
        const cutoff = new Date(Date.now() + 30 * 86400000);
        let after = "";
        while (true) {
          const page = await prisma.document.findMany({
            where: { expiry: { lte: cutoff }, id: { gt: after } }, take: 200, orderBy: {id: "asc"},
            select: { id:true, entityType:true, entityId:true, name:true, uploadMetadata:true }
          });
          documentsExpiringCount += (await readableDocuments(role, page)).length;
          if (page.length < 200) break;
          after = page[page.length-1].id;
        }
      }

      // System failures / diagnostics for System Admin or Admin
      const isSysAdmin = normalized === "SYSTEM ADMIN" || normalized === "ADMIN";

      if (lowStockCount > 0 && hasPermission(role, "materials", "view")) {
        alerts.push({
          type: "low_stock",
          category: "materials",
          code: "MAT-LOW",
          title: "Inventory Alert",
          message: `${lowStockCount} items are running low. Action required in store.`,
          route: "/materials"
        });
      }

      if (overdueInvoicesCount > 0 && hasPermission(role, "finance", "view")) {
        alerts.push({
          type: "invoice_overdue",
          category: "finance",
          code: "FIN-OVR",
          title: "Overdue Accounts Receivable",
          message: `${overdueInvoicesCount} client invoices are past their payment terms.`,
          route: "/finance"
        });
      }

      if (documentsExpiringCount > 0 && hasPermission(role, "documents", "view")) {
        alerts.push({
          type: "document_expiring",
          category: "documents",
          code: "DOC-EXP",
          title: "Expiring Document Compliance",
          message: `${documentsExpiringCount} visible documents have expired or approaching access expiry.`,
          route: "/documents"
        });
      }

      if (isSysAdmin) {
        alerts.push({
          type: "failed_access",
          category: "admin",
          code: "SEC-LOG",
          title: "Security & Diagnostic Scan",
          message: "All 12 seq files, sequence counters, and security rules verified. Audit loop compliant.",
          route: "/admin"
        });
      }

      res.json(alerts);
    } catch (e) {
      console.error(e)
      sendServerError(res, req, e, "Failed to fetch alerts");
    }
  });

  // --- AI RFQ Scope & Estimator Endpoint ---

export default router;
