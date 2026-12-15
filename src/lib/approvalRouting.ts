import { hasPermission, normalizeRole, type Role } from "./erp-engines";
import { translateTerm, type Language } from "./i18n";

export const HIGH_VALUE_PO_SOD_THRESHOLD = 50000;

export type ApprovalWorkflowKey =
  | "proposal"
  | "proposal_admin_slot"
  | "proposal_team_lead_slot"
  | "contract"
  | "purchase_order"
  | "site_requisition"
  | "timesheet"
  | "manpower_requirement"
  | "billing_claim"
  | "payroll_batch"
  | "quotation"
  | "project_control"
  | "project_amendment"
  | "subcontract_ipc"
  | "final_settlement"
  | "resource_review_manpower"
  | "resource_review_fleet"
  | "resource_review_procurement"
  | "resource_review_project";

export interface ApprovalWorkflowRule {
  key: ApprovalWorkflowKey;
  module: string;
  labelEn: string;
  labelAr: string;
  requiredRoles: Role[];
  primaryRoles: Role[];
  requiresMakerChecker: boolean;
}

export interface ResponsibleApprover {
  id?: string;
  name: string;
  email?: string;
  role: string;
}

export const APPROVAL_ROUTING_MATRIX: Record<ApprovalWorkflowKey, ApprovalWorkflowRule> = {
  proposal: {
    key: "proposal",
    module: "proposals",
    labelEn: "Commercial Proposal (Dual Sign-Off)",
    labelAr: "عرض تجاري (اعتماد مزدوج)",
    requiredRoles: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Team Lead"],
    primaryRoles: ["MD / Executive Director", "Admin", "Sales Manager", "Team Lead"],
    requiresMakerChecker: true,
  },
  proposal_admin_slot: {
    key: "proposal_admin_slot",
    module: "proposals",
    labelEn: "Proposal Executive / Admin Sign-Off",
    labelAr: "اعتماد الإدارة التنفيذية للعرض",
    requiredRoles: ["MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["MD / Executive Director", "Admin"],
    requiresMakerChecker: true,
  },
  proposal_team_lead_slot: {
    key: "proposal_team_lead_slot",
    module: "proposals",
    labelEn: "Proposal Technical / Sales Lead Sign-Off",
    labelAr: "اعتماد قائد الفريق / مدير المبيعات للعرض",
    requiredRoles: ["Team Lead", "Sales Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Team Lead", "Sales Manager"],
    requiresMakerChecker: true,
  },
  contract: {
    key: "contract",
    module: "contracts",
    labelEn: "Contract Legal & Executive Approval",
    labelAr: "اعتماد العقد القانوني والتنفيذي",
    requiredRoles: ["MD / Executive Director", "Admin", "System Admin", "Sales Manager"],
    primaryRoles: ["MD / Executive Director", "Admin", "Sales Manager"],
    requiresMakerChecker: true,
  },
  purchase_order: {
    key: "purchase_order",
    module: "procurement",
    labelEn: "Purchase Order Approval",
    labelAr: "اعتماد أمر الشراء",
    requiredRoles: ["Procurement Manager", "Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Procurement Manager", "Finance Manager", "MD / Executive Director"],
    requiresMakerChecker: false,
  },
  site_requisition: {
    key: "site_requisition",
    module: "procurement",
    labelEn: "Site Material Requisition Approval",
    labelAr: "اعتماد طلب مواد الموقع",
    requiredRoles: ["Procurement Manager", "Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Procurement Manager", "Finance Manager"],
    requiresMakerChecker: true,
  },
  timesheet: {
    key: "timesheet",
    module: "manpower",
    labelEn: "Group Timesheet Verification",
    labelAr: "اعتماد كشف ساعات القوى العاملة",
    requiredRoles: ["Manpower Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Manpower Manager", "MD / Executive Director", "Admin"],
    requiresMakerChecker: true,
  },
  manpower_requirement: {
    key: "manpower_requirement",
    module: "manpower",
    labelEn: "Manpower Requisition Approval",
    labelAr: "اعتماد طلب القوى العاملة",
    requiredRoles: ["Manpower Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Manpower Manager", "MD / Executive Director", "Admin"],
    requiresMakerChecker: true,
  },
  billing_claim: {
    key: "billing_claim",
    module: "finance",
    labelEn: "Milestone Billing Claim Approval",
    labelAr: "اعتماد مطالبة الفوترة والمستخلص",
    requiredRoles: ["Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Finance Manager", "MD / Executive Director"],
    requiresMakerChecker: true,
  },
  payroll_batch: {
    key: "payroll_batch",
    module: "payroll",
    labelEn: "Payroll Batch Approval",
    labelAr: "اعتماد مسير الرواتب",
    requiredRoles: ["Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Finance Manager", "MD / Executive Director"],
    requiresMakerChecker: true,
  },
  quotation: {
    key: "quotation",
    module: "transactions",
    labelEn: "Commercial Quotation Approval",
    labelAr: "اعتماد عرض السعر التجاري",
    requiredRoles: ["Sales Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Sales Manager", "MD / Executive Director", "Admin"],
    requiresMakerChecker: true,
  },
  project_control: {
    key: "project_control",
    module: "projects",
    labelEn: "Project Baseline / Variation Approval",
    labelAr: "اعتماد خط الأساس / أمر التغيير للمشروع",
    requiredRoles: ["MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["MD / Executive Director", "Admin"],
    requiresMakerChecker: true,
  },
  project_amendment: {
    key: "project_amendment",
    module: "projects",
    labelEn: "Project Variation Order (Amendment)",
    labelAr: "اعتماد أمر التغيير للمشروع",
    requiredRoles: ["Project Manager", "Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Project Manager", "Finance Manager", "MD / Executive Director"],
    requiresMakerChecker: true,
  },
  subcontract_ipc: {
    key: "subcontract_ipc",
    module: "projects",
    labelEn: "Subcontractor Progress Certificate (IPC)",
    labelAr: "اعتماد مستخلص مقاول الباطن",
    requiredRoles: ["Finance Manager", "Project Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Finance Manager", "Project Manager", "MD / Executive Director"],
    requiresMakerChecker: true,
  },
  final_settlement: {
    key: "final_settlement",
    module: "payroll",
    labelEn: "End-of-Service Final Settlement (EOSB)",
    labelAr: "اعتماد تصفية نهاية الخدمة",
    requiredRoles: ["Finance Manager", "HR / Payroll", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Finance Manager", "MD / Executive Director"],
    requiresMakerChecker: true,
  },
  resource_review_manpower: {
    key: "resource_review_manpower",
    module: "manpower",
    labelEn: "Manpower Department Review",
    labelAr: "مراجعة قسم القوى العاملة",
    requiredRoles: ["Manpower Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Manpower Manager", "MD / Executive Director"],
    requiresMakerChecker: false,
  },
  resource_review_fleet: {
    key: "resource_review_fleet",
    module: "fleet",
    labelEn: "Fleet Department Review",
    labelAr: "مراجعة قسم الأسطول والمعدات",
    requiredRoles: ["Fleet Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Fleet Manager", "MD / Executive Director"],
    requiresMakerChecker: false,
  },
  resource_review_procurement: {
    key: "resource_review_procurement",
    module: "procurement",
    labelEn: "Procurement Department Review",
    labelAr: "مراجعة قسم المشتريات",
    requiredRoles: ["Procurement Manager", "Finance Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Procurement Manager", "MD / Executive Director"],
    requiresMakerChecker: false,
  },
  resource_review_project: {
    key: "resource_review_project",
    module: "projects",
    labelEn: "Project Manager Review",
    labelAr: "مراجعة مدير المشروع",
    requiredRoles: ["Project Manager", "MD / Executive Director", "Admin", "System Admin"],
    primaryRoles: ["Project Manager", "MD / Executive Director"],
    requiresMakerChecker: false,
  },
};

export function getApprovalRule(key: ApprovalWorkflowKey): ApprovalWorkflowRule {
  return APPROVAL_ROUTING_MATRIX[key];
}

export function canRoleApproveWorkflow(role: string | null | undefined, key: ApprovalWorkflowKey): boolean {
  const canonical = normalizeRole(role);
  if (!canonical) return false;
  const rule = APPROVAL_ROUTING_MATRIX[key];
  return rule.requiredRoles.includes(canonical) || hasPermission(canonical, rule.module, "approve");
}

export function formatRequiredRoles(roles: readonly string[], language: Language = "en"): string {
  const unique = Array.from(new Set(roles.filter(Boolean)));
  if (language === "ar") {
    return unique.map((r) => translateTerm(r, "ar")).join(" • ");
  }
  return unique.join(" • ");
}

export function resolveProposalPendingApproval(
  approvals: Array<{ approvalRole?: string; approvalStatus?: string; approvedBy?: string | null }> | undefined
): {
  pendingSlots: Array<"Admin" | "Team Lead">;
  requiredRoles: Role[];
  primaryRoles: Role[];
  slotSummaryEn: string;
  slotSummaryAr: string;
} {
  const list = Array.isArray(approvals) ? approvals : [];
  const adminSlot = list.find((a) => a.approvalRole === "Admin");
  const tlSlot = list.find((a) => a.approvalRole === "Team Lead");

  const adminPending = !adminSlot || adminSlot.approvalStatus === "Pending";
  const tlPending = !tlSlot || tlSlot.approvalStatus === "Pending";

  const pendingSlots: Array<"Admin" | "Team Lead"> = [];
  if (adminPending) pendingSlots.push("Admin");
  if (tlPending) pendingSlots.push("Team Lead");

  if (adminPending && tlPending) {
    return {
      pendingSlots,
      requiredRoles: APPROVAL_ROUTING_MATRIX.proposal.requiredRoles,
      primaryRoles: ["MD / Executive Director", "Admin", "Team Lead", "Sales Manager"],
      slotSummaryEn: "Admin / Executive + Team Lead / Sales Manager",
      slotSummaryAr: "الإدارة التنفيذية + قائد الفريق / مدير المبيعات",
    };
  }
  if (adminPending) {
    return {
      pendingSlots,
      requiredRoles: APPROVAL_ROUTING_MATRIX.proposal_admin_slot.requiredRoles,
      primaryRoles: APPROVAL_ROUTING_MATRIX.proposal_admin_slot.primaryRoles,
      slotSummaryEn: "MD / Executive Director or Admin (Executive Slot)",
      slotSummaryAr: "المدير التنفيذي أو مدير النظام (اعتماد الإدارة)",
    };
  }
  if (tlPending) {
    return {
      pendingSlots,
      requiredRoles: APPROVAL_ROUTING_MATRIX.proposal_team_lead_slot.requiredRoles,
      primaryRoles: APPROVAL_ROUTING_MATRIX.proposal_team_lead_slot.primaryRoles,
      slotSummaryEn: "Team Lead or Sales Manager (Technical / Sales Slot)",
      slotSummaryAr: "قائد الفريق أو مدير المبيعات (الاعتماد الفني / التجاري)",
    };
  }
  return {
    pendingSlots: [],
    requiredRoles: [],
    primaryRoles: [],
    slotSummaryEn: "All approval slots signed",
    slotSummaryAr: "تم استكمال جميع الاعتمادات",
  };
}

export function resolveResourceReviewRule(
  destination?: string | null,
  fulfilmentMode?: string | null
): ApprovalWorkflowRule {
  const dest = String(destination || "").toUpperCase();
  const mode = String(fulfilmentMode || "").toUpperCase();
  if (mode === "PROJECT" || dest.includes("PROJECT")) return APPROVAL_ROUTING_MATRIX.resource_review_project;
  if (dest.includes("MANPOWER") || dest.includes("HR")) return APPROVAL_ROUTING_MATRIX.resource_review_manpower;
  if (dest.includes("FLEET") || dest.includes("EQUIPMENT")) return APPROVAL_ROUTING_MATRIX.resource_review_fleet;
  if (dest.includes("PROCUREMENT") || dest.includes("MATERIAL") || dest.includes("SUBCONTRACT")) {
    return APPROVAL_ROUTING_MATRIX.resource_review_procurement;
  }
  return APPROVAL_ROUTING_MATRIX.resource_review_project;
}

export function resolveNotificationTargetRoute(notif: {
  title?: string | null;
  message?: string | null;
  projectId?: string | null;
  proposalId?: string | null;
  contractId?: string | null;
  invoiceId?: string | null;
  poId?: string | null;
  purchaseOrderId?: string | null;
  rfqId?: string | null;
  clientId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}): string | null {
  if (notif.proposalId) return `/proposals/${notif.proposalId}`;
  if (notif.contractId) return `/contracts/${notif.contractId}`;
  if (notif.invoiceId) return `/finance/invoices/${notif.invoiceId}`;
  if (notif.poId || notif.purchaseOrderId) return `/procurement/pos/${notif.poId || notif.purchaseOrderId}`;
  if (notif.rfqId) return `/rfqs/${notif.rfqId}`;
  if (notif.clientId) return `/clients/${notif.clientId}`;
  if (notif.entityType && notif.entityId) {
    const et = notif.entityType.trim().toLowerCase();
    if (et === "proposal") return `/proposals/${notif.entityId}`;
    if (et === "contract") return `/contracts/${notif.entityId}`;
    if (et === "project") return `/projects/${notif.entityId}`;
    if (et === "invoice" || et === "financeinvoice") return `/finance/invoices/${notif.entityId}`;
    if (et === "purchaseorder" || et === "po") return `/procurement/pos/${notif.entityId}`;
    if (et === "rfq") return `/rfqs/${notif.entityId}`;
    if (et === "client") return `/clients/${notif.entityId}`;
  }
  if (notif.projectId) return `/projects/${notif.projectId}`;

  const text = `${notif.title || ""} ${notif.message || ""}`.toLowerCase();
  if (text.includes("sla") || text.includes("escalation") || text.includes("approval needed")) {
    return "/dashboard/my?tab=approvals";
  }
  if (text.includes("proposal")) return "/proposals";
  if (text.includes("contract")) return "/contracts";
  if (text.includes("purchase order") || /\bpo[-\s]/.test(text) || text.includes("requisition")) return "/procurement";
  if (text.includes("timesheet")) return "/manpower/group-timesheets";
  if (text.includes("manpower")) return "/manpower/requirements";
  if (text.includes("billing") || text.includes("invoice request") || text.includes("milestone claim")) return "/invoice-requests";
  if (text.includes("variation") || text.includes("amendment") || text.includes("subcontract") || text.includes("ipc")) return "/projects";
  if (text.includes("final settlement") || text.includes("eosb")) return "/manpower/final-settlements";
  if (text.includes("quotation") || text.includes("quote")) return "/transactions";
  if (text.includes("payroll")) return "/payroll";
  if (text.includes("resource review") || text.includes("site issue")) return "/resource-reviews";
  if (text.includes("rfq") || text.includes("enquiry")) return "/rfqs";
  return null;
}
