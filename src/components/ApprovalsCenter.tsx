import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import {
  ShieldCheck,
  RefreshCw,
  Search,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  AlertTriangle,
  ChevronRight,
  Filter,
  History,
  Download,
  BellRing,
  Timer,
  TrendingUp,
} from "lucide-react";
import clsx from "clsx";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  SegmentedTabs,
  StatusBadge,
  ActionButton,
  ApprovalAuthorityBanner,
  ErrorPanel,
  EmptyState,
  ConfirmModal,
  Pagination,
  exportCsvSafe,
} from "./SharedComponents";
import { useLanguage, translateTerm } from "../lib/i18n";
import { formatSafe } from "../lib/dateUtils";

type ActiveTab = "pending" | "audit";

const TYPE_META: Record<string, { labelEn: string; labelAr: string; badgeClass: string }> = {
  Proposal: {
    labelEn: "Proposal",
    labelAr: "عرض تجاري",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200/80",
  },
  Contract: {
    labelEn: "Contract",
    labelAr: "عقد",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
  },
  PurchaseOrder: {
    labelEn: "Purchase Order",
    labelAr: "أمر شراء",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
  },
  SiteRequisition: {
    labelEn: "Site Requisition",
    labelAr: "طلب مواد موقع",
    badgeClass: "bg-orange-50 text-orange-700 border-orange-200/80",
  },
  Timesheet: {
    labelEn: "Group Timesheet",
    labelAr: "كشف ساعات",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200/80",
  },
  ManpowerReq: {
    labelEn: "Manpower Req",
    labelAr: "طلب قوى عاملة",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200/80",
  },
  BillingClaim: {
    labelEn: "Billing Claim",
    labelAr: "مطالبة فوترة",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
  },
  Quotation: {
    labelEn: "Quotation",
    labelAr: "عرض سعر",
    badgeClass: "bg-teal-50 text-teal-700 border-teal-200/80",
  },
  PayrollBatch: {
    labelEn: "Payroll Batch",
    labelAr: "مسير رواتب",
    badgeClass: "bg-violet-50 text-violet-700 border-violet-200/80",
  },
  ProjectAmendment: {
    labelEn: "Variation Order",
    labelAr: "أمر تغيير",
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
  },
  SubcontractIpc: {
    labelEn: "Subcontract IPC",
    labelAr: "مستخلص مقاول باطن",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200/80",
  },
  ProjectControlRecord: {
    labelEn: "Project Gate",
    labelAr: "بوابة تحكم",
    badgeClass: "bg-cyan-50 text-cyan-700 border-cyan-200/80",
  },
  FinalSettlement: {
    labelEn: "Final Settlement",
    labelAr: "تصفية نهاية خدمة",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
  },
};

function formatHours(hours: number | null | undefined, isRtl: boolean): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  if (hours >= 48) {
    const days = Math.round((hours / 24) * 10) / 10;
    return isRtl ? `${days} يوم` : `${days}d`;
  }
  return isRtl ? `${hours} س` : `${hours}h`;
}

export default function ApprovalsCenter({
  role,
  embedded = false,
  onCountChange,
}: {
  role: string;
  embedded?: boolean;
  onCountChange?: (count: number) => void;
}) {
  const { language, isRtl } = useLanguage();
  const [activeTab, setActiveTab] = useState<ActiveTab>("pending");

  const [data, setData] = useState<{
    summary: {
      actionRequiredCount: number;
      awaitingOthersCount: number;
      totalPending: number;
      highPriorityCount: number;
      overdueCount?: number;
      atRiskCount?: number;
      byType: Record<string, number>;
      currentRole: string;
      approvableModules: string[];
    };
    actionRequired: any[];
    awaitingOthers: any[];
  } | null>(null);

  const [auditData, setAuditData] = useState<{
    summary: {
      totalDecisions: number;
      approvedCount: number;
      rejectedCount: number;
      revisionCount: number;
      approvalRatePct: number;
      avgTurnaroundHours: number | null;
      slaBreachedPendingCount: number;
      slaAtRiskPendingCount: number;
    };
    decisions: any[];
    overduePending: any[];
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [slaOnlyOverdue, setSlaOnlyOverdue] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<string>("ALL");
  const [auditSearch, setAuditSearch] = useState("");
  const [escalating, setEscalating] = useState(false);
  const [escalationBanner, setEscalationBanner] = useState<string | null>(null);
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [pendingApproveItem, setPendingApproveItem] = useState<any | null>(null);
  const [rejectingKey, setRejectingKey] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectValidationError, setRejectValidationError] = useState<string | null>(null);
  const [auditPage, setAuditPage] = useState(1);

  const isRtlRef = useRef(isRtl);
  isRtlRef.current = isRtl;
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [centerRes, auditRes] = await Promise.all([
        axios.get("/api/dashboard/approvals-center"),
        axios.get("/api/dashboard/approvals-audit").catch(() => ({ data: null })),
      ]);
      setData(centerRes.data);
      if (typeof centerRes.data?.summary?.actionRequiredCount === "number") {
        onCountChangeRef.current?.(centerRes.data.summary.actionRequiredCount);
      }
      if (auditRes.data) setAuditData(auditRes.data);
    } catch (err: any) {
      setError(
        err?.response?.data?.error ||
          (isRtlRef.current ? "تعذر تحميل مركز الاعتمادات." : "Failed to load Approvals Center.")
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals, role]);

  const handleEscalate = async (itemId?: string) => {
    setEscalating(true);
    setEscalationBanner(null);
    try {
      const res = await axios.post("/api/dashboard/approvals-sla/escalate", itemId ? { itemId } : {});
      setEscalationBanner(
        res.data?.message ||
          (isRtl
            ? "تم إرسال تنبيه التصعيد للطلبات المتأخرة."
            : "SLA escalation alert dispatched.")
      );
      await loadApprovals();
      window.dispatchEvent(new Event("gcm:approvals-updated"));
    } catch (err: any) {
      setError(err?.response?.data?.error || "Failed to dispatch SLA escalation.");
    } finally {
      setEscalating(false);
    }
  };

  const resolveProposalSlotForRole = (item: any): "Admin" | "Team Lead" => {
    const slots: string[] = Array.isArray(item.pendingSlots) ? item.pendingSlots : ["Admin", "Team Lead"];
    const isAdminRole = ["Admin", "System Admin", "MD / Executive Director"].includes(role);
    if (isAdminRole && slots.includes("Admin")) return "Admin";
    if (slots.includes("Team Lead")) return "Team Lead";
    return "Admin";
  };

  const handleInlineDecision = async (item: any, decision: "APPROVE" | "REJECT", reason?: string) => {
    const key = `${item.type}-${item.id}`;
    if (decision === "REJECT" && !String(reason || "").trim()) {
      setRejectValidationError(
        isRtl ? "يرجى إدخال سبب الرفض قبل التأكيد." : "Please enter a rejection reason before confirming."
      );
      return;
    }
    setRejectValidationError(null);
    setProcessingKey(key);
    setError(null);
    setEscalationBanner(null);
    const trimmedReason = String(reason || "").trim();
    try {
      switch (item.type) {
        case "Proposal":
          await axios.post(`/api/proposals/${item.id}/approve`, {
            expectedUpdatedAt: item.updatedAt,
            approvalRole: resolveProposalSlotForRole(item),
            status: decision === "APPROVE" ? "Approved" : "Rejected",
            comments: decision === "APPROVE" ? `Approved via Approvals Center (${role})` : trimmedReason,
          });
          break;
        case "Contract":
          await axios.put(`/api/contracts/${item.id}`, {
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
            ...(decision === "REJECT" ? { rejectReason: trimmedReason } : {}),
          });
          break;
        case "PurchaseOrder":
          await axios.put(`/api/procurement/pos/${item.id}`, {
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
          });
          break;
        case "SiteRequisition":
          if (decision === "APPROVE") {
            await axios.patch(`/api/procurement/requisitions/${item.id}/approve`);
          } else {
            await axios.patch(`/api/procurement/requisitions/${item.id}/reject`, { reason: trimmedReason });
          }
          break;
        case "Timesheet":
          await axios.put(`/api/manpower/group-timesheets/${item.id}/approve`, {
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
            ...(decision === "REJECT" ? { comments: trimmedReason } : {}),
          });
          break;
        case "ManpowerReq":
          if (decision === "APPROVE") {
            await axios.post(`/api/manpower/requirements/${item.id}/approve`);
          } else {
            await axios.post(`/api/manpower/requirements/${item.id}/reject`, { rejection_reason: trimmedReason });
          }
          break;
        case "BillingClaim":
          if (decision === "APPROVE") {
            await axios.post(`/api/invoice-requests/${item.id}/approve`, {});
          } else {
            await axios.post(`/api/invoice-requests/${item.id}/reject`, { reason: trimmedReason });
          }
          break;
        case "Quotation":
          await axios.post(`/api/transactions/${item.id}/workflow`, {
            action: decision === "APPROVE" ? "APPROVE" : "REJECT",
            comments: decision === "APPROVE" ? `Approved via Approvals Center (${role})` : trimmedReason,
          });
          break;
        case "PayrollBatch":
          await axios.put(`/api/payroll/batches/${item.id}`, {
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
          });
          break;
        case "ProjectAmendment":
          await axios.post(`/api/projects/${item.projectId}/amendments/${item.id}/${decision === "APPROVE" ? "approve" : "reject"}`, {
            reason: trimmedReason || `Approved via Approvals Center (${role})`,
          });
          break;
        case "SubcontractIpc":
          if (decision !== "APPROVE") {
            throw new Error(isRtl ? "رفض مستخلص المقاول يتطلب المراجعة من صفحة المشروع." : "Subcontract IPC rejection must be handled inside the Project workspace.");
          }
          await axios.post(`/api/projects/${item.projectId}/subcontract-ipcs/${item.id}/approve`, {});
          break;
        case "ProjectControlRecord":
          await axios.post(`/api/projects/${item.projectId}/controls/${item.id}/review`, {
            decision: decision === "APPROVE" ? "APPROVED" : "REJECTED",
            note: decision === "APPROVE" ? `Approved via Approvals Center (${role})` : trimmedReason,
            version: item.version ?? 1,
          });
          break;
        case "FinalSettlement":
          if (decision !== "APPROVE") {
            throw new Error(isRtl ? "رفض التصفية يتم من شاشة تسوية نهاية الخدمة." : "Final settlement changes must be handled inside the Final Settlements screen.");
          }
          await axios.post(`/api/manpower/final-settlements/${item.id}/approve`, {});
          break;
        default:
          throw new Error(`Unsupported approval workflow type: ${item.type}`);
      }

      setRejectingKey(null);
      setRejectReason("");
      setEscalationBanner(
        decision === "APPROVE"
          ? isRtl
            ? `تم اعتماد الطلب ${item.code || ""} بنجاح.`
            : `Approved ${item.code || item.title} successfully.`
          : isRtl
            ? `تم رفض الطلب ${item.code || ""} وتسجيل السبب.`
            : `Rejected ${item.code || item.title} and logged audit reason.`
      );
      await loadApprovals();
      window.dispatchEvent(new Event("gcm:approvals-updated"));
    } catch (err: any) {
      setError(
        err?.response?.data?.error ||
          err?.message ||
          (isRtl ? "تعذر تنفيذ قرار الاعتماد." : "Failed to process approval decision.")
      );
    } finally {
      setProcessingKey(null);
    }
  };

  const summary = data?.summary || {
    actionRequiredCount: 0,
    awaitingOthersCount: 0,
    totalPending: 0,
    highPriorityCount: 0,
    overdueCount: 0,
    atRiskCount: 0,
    byType: {},
    currentRole: role,
    approvableModules: [],
  };

  const auditSummary = auditData?.summary || {
    totalDecisions: 0,
    approvedCount: 0,
    rejectedCount: 0,
    revisionCount: 0,
    approvalRatePct: 0,
    avgTurnaroundHours: null,
    slaBreachedPendingCount: summary.overdueCount || 0,
    slaAtRiskPendingCount: summary.atRiskCount || 0,
  };

  // Strictly show ONLY approval requests where the signed-in user is the responsible approver
  const myApprovals = useMemo(() => {
    return (data?.actionRequired || []).filter((item) => item.canApprove === true);
  }, [data]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return myApprovals.filter((item) => {
      if (typeFilter !== "ALL" && item.type !== typeFilter) return false;
      if (slaOnlyOverdue && item.slaStatus !== "BREACHED" && item.slaStatus !== "AT_RISK") return false;
      if (!q) return true;
      const haystack = [
        item.code,
        item.title,
        item.subtitle,
        item.type,
        item.requiredRoleLabel,
        ...(item.requiredRoles || []),
        ...((item.responsibleApprovers || []).map((a: any) => a.name)),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [myApprovals, typeFilter, slaOnlyOverdue, searchQuery]);

  const filteredDecisions = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return (auditData?.decisions || []).filter((d) => {
      if (decisionFilter !== "ALL" && d.decision !== decisionFilter) return false;
      if (!q) return true;
      return [d.code, d.entityLabelEn, d.actorName, d.actorRole, d.decision, d.details]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [auditData, decisionFilter, auditSearch]);

  const AUDIT_PAGE_SIZE = 15;
  const totalAuditPages = Math.max(1, Math.ceil(filteredDecisions.length / AUDIT_PAGE_SIZE));
  const safeAuditPage = Math.min(auditPage, totalAuditPages);
  const paginatedDecisions = useMemo(() => {
    const start = (safeAuditPage - 1) * AUDIT_PAGE_SIZE;
    return filteredDecisions.slice(start, start + AUDIT_PAGE_SIZE);
  }, [filteredDecisions, safeAuditPage]);

  const availableTypes = useMemo(() => {
    return Object.keys(summary.byType || {}).filter((k) => (summary.byType[k] || 0) > 0);
  }, [summary.byType]);

  const exportAuditCsv = () => {
    exportCsvSafe(
      `approval_audit_sla_report_${new Date().toISOString().slice(0, 10)}.csv`,
      ["Timestamp", "Workflow", "Reference", "Decision", "Approver", "Role", "Turnaround (Hours)", "Details"],
      filteredDecisions.map((d) => [
        d.decidedAt ? new Date(d.decidedAt).toISOString() : "",
        d.entityLabelEn || d.entity,
        d.code || "",
        d.decision || "",
        d.actorName || "",
        d.actorRole || "",
        d.turnaroundHours !== null && d.turnaroundHours !== undefined ? String(d.turnaroundHours) : "",
        String(d.details || "").replace(/\s+/g, " "),
      ])
    );
  };

  return (
    <div className={clsx("w-full animate-fade-in", embedded ? "space-y-4" : "space-y-6")} data-testid="approvals-center-page">
      {/* Standalone executive header (skipped when embedded in My Dashboard to avoid duplicate header/KPI frame) */}
      {!embedded && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs">
          <div className="min-w-0">
            <PageBreadcrumb
              items={[
                { label: "Executive & Governance" },
                { label: isRtl ? "مركز الاعتمادات" : "Approvals Center" },
              ]}
            />
            <div className="flex items-center gap-3 mt-0.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
                <ShieldCheck size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                    {isRtl ? "مركز الاعتمادات الموحد" : "My Approvals Center"}
                  </h1>
                  {summary.actionRequiredCount > 0 && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-brand-purple border border-indigo-200 tabular-nums">
                      {summary.actionRequiredCount} {isRtl ? "بانتظار اعتمادك" : "Pending Your Approval"}
                    </span>
                  )}
                  {(summary.overdueCount || 0) > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 tabular-nums">
                      <AlertTriangle size={11} />
                      {summary.overdueCount} {isRtl ? "متجاوز لوقت SLA" : "SLA Overdue"}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isRtl
                    ? `يعرض فقط طلبات الاعتماد الموجهة لصلاحيتك (${translateTerm(summary.currentRole, language)}) مع تتبع وقت الاستجابة والتصعيد.`
                    : `Showing only approval requests assigned to your role (${summary.currentRole}), with inline sign-off, SLA tracking, and audit trail.`}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {(summary.overdueCount || 0) > 0 && (
              <ActionButton
                variant="danger"
                icon={BellRing}
                loading={escalating}
                onClick={() => handleEscalate()}
              >
                {isRtl ? "تصعيد المتأخرة" : "Escalate Overdue SLA"}
              </ActionButton>
            )}
            <ActionButton
              variant="outline"
              icon={RefreshCw}
              loading={loading}
              onClick={loadApprovals}
            >
              {isRtl ? "تحديث" : "Refresh"}
            </ActionButton>
          </div>
        </div>
      )}

      {escalationBanner && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BellRing size={15} className="text-emerald-600 shrink-0" />
            <span>{escalationBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setEscalationBanner(null)}
            className="text-emerald-700 hover:underline text-[11px] cursor-pointer"
          >
            {isRtl ? "إغلاق" : "Dismiss"}
          </button>
        </div>
      )}

      {/* Primary View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          idPrefix="approvals"
          ariaLabel={isRtl ? "أقسام مركز الاعتمادات" : "Approvals sections"}
          activeTab={activeTab}
          onChange={(id) => setActiveTab(id as ActiveTab)}
          tabs={[
            {
              id: "pending",
              label: isRtl ? "طلباتي المعلقة" : "My Pending Approvals",
              count: summary.actionRequiredCount,
            },
            {
              id: "audit",
              label: isRtl ? "سجل الاعتمادات وتقرير SLA" : "Audit Trail & SLA Report",
              count: auditSummary.totalDecisions,
            },
          ]}
        />
        {embedded && (
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {(summary.overdueCount || 0) > 0 && (
              <ActionButton
                variant="danger"
                size="sm"
                icon={BellRing}
                loading={escalating}
                onClick={() => handleEscalate()}
              >
                {isRtl ? "تصعيد المتأخرة" : "Escalate Overdue SLA"}
              </ActionButton>
            )}
            <ActionButton
              variant="outline"
              size="sm"
              icon={RefreshCw}
              loading={loading}
              onClick={loadApprovals}
            >
              {isRtl ? "تحديث" : "Refresh"}
            </ActionButton>
          </div>
        )}
      </div>

      {error && <ErrorPanel message={error} onRetry={loadApprovals} />}

      {activeTab === "pending" ? (
        <div role="tabpanel" id="approvals-panel-pending" aria-labelledby="approvals-tab-pending" className="space-y-4">
          {/* Pending KPI Cards (standalone only) */}
          {!embedded && <SummaryCardGrid>
            <SummaryCard
              title={isRtl ? "بانتظار اعتمادي" : "Pending My Approval"}
              value={summary.actionRequiredCount}
              icon={CheckCircle2}
              color={summary.actionRequiredCount > 0 ? "purple" : "green"}
              subtitle={isRtl ? "طلبات موجهة لك لاتخاذ القرار" : "Directed to you for sign-off"}
            />
            <SummaryCard
              title={isRtl ? "متجاوز لوقت SLA" : "SLA Overdue (>24h/48h)"}
              value={summary.overdueCount || 0}
              icon={AlertTriangle}
              color={(summary.overdueCount || 0) > 0 ? "rose" : "green"}
              subtitle={
                (summary.overdueCount || 0) > 0
                  ? isRtl
                    ? `${summary.overdueCount} تجاوزت المهلة${(summary.atRiskCount || 0) > 0 ? ` • ${summary.atRiskCount} قريبة من التأخر` : " — جاهزة للتصعيد"}`
                    : `${summary.overdueCount} exceeded SLA${(summary.atRiskCount || 0) > 0 ? ` • ${summary.atRiskCount} at risk` : " — escalation ready"}`
                  : (summary.atRiskCount || 0) > 0
                    ? isRtl
                      ? `${summary.atRiskCount} قريبة من التأخر`
                      : `${summary.atRiskCount} approaching SLA threshold`
                    : isRtl
                      ? "جميع الطلبات ضمن الوقت المستهدف"
                      : "All requests within SLA target"
              }
            />
            <SummaryCard
              title={isRtl ? "أولوية عالية" : "High Priority"}
              value={summary.highPriorityCount}
              icon={AlertCircle}
              color={summary.highPriorityCount > 0 ? "amber" : "slate"}
              subtitle={isRtl ? "عقود، عروض، أوامر شراء، فوترة" : "Proposals, contracts, POs & billing"}
            />
            <SummaryCard
              title={isRtl ? "صلاحية الاعتماد الحالية" : "My Approval Authority"}
              value={isRtl ? translateTerm(summary.currentRole, language) : summary.currentRole}
              icon={ShieldCheck}
              color="blue"
              subtitle={
                isRtl
                  ? `${summary.approvableModules.length} وحدات مخولة بالاعتماد`
                  : `${summary.approvableModules.length} approvable modules`
              }
            />
          </SummaryCardGrid>}

          {/* Filter & Search Toolbar */}
          <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  size={15}
                  className={clsx(
                    "absolute top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none",
                    isRtl ? "right-3" : "left-3"
                  )}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isRtl
                      ? "ابحث بالكود، العنوان، أو العميل..."
                      : "Search your pending approvals by code, title, or client..."
                  }
                  className={clsx(
                    "w-full h-9 border border-brand-border rounded-lg text-xs font-medium text-slate-900 placeholder-slate-400 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all",
                    isRtl ? "pr-9 pl-3" : "pl-9 pr-3"
                  )}
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSlaOnlyOverdue((v) => !v)}
                  className={clsx(
                    "h-9 px-3 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5",
                    slaOnlyOverdue
                      ? "bg-rose-50 text-rose-700 border-rose-300"
                      : "bg-white text-slate-600 border-brand-border hover:bg-slate-50"
                  )}
                >
                  <AlertTriangle size={13} />
                  {isRtl ? "المتأخرة فقط (SLA)" : "Overdue SLA Only"}
                </button>

                <div className="flex items-center gap-1.5">
                  <Filter size={14} className="text-slate-400 shrink-0 hidden sm:block" />
                  <select
                    aria-label={isRtl ? "تصفية حسب نوع الطلب" : "Filter by approval type"}
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className="h-9 w-full sm:w-auto border border-brand-border rounded-lg px-3 text-xs font-medium text-slate-700 bg-white hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple cursor-pointer"
                  >
                    <option value="ALL">
                      {isRtl
                        ? `جميع الطلبات (${summary.actionRequiredCount})`
                        : `All Assigned (${summary.actionRequiredCount})`}
                    </option>
                    {availableTypes.map((typeKey) => {
                      const meta = TYPE_META[typeKey];
                      return (
                        <option key={typeKey} value={typeKey}>
                          {meta ? (isRtl ? meta.labelAr : meta.labelEn) : typeKey} ({summary.byType[typeKey]})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Pending Approvals List */}
          {loading && !data ? (
            <div className="bg-white rounded-xl border border-brand-border p-12 text-center shadow-xs space-y-3">
              <div className="w-8 h-8 border-2 border-indigo-200 border-t-brand-purple rounded-full animate-spin mx-auto" />
              <p className="text-xs font-medium text-slate-500">
                {isRtl ? "جاري تحميل طلبات الاعتماد الموجهة لك..." : "Loading approval requests assigned to you..."}
              </p>
            </div>
          ) : visibleItems.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={
                searchQuery || typeFilter !== "ALL" || slaOnlyOverdue
                  ? isRtl
                    ? "لا توجد طلبات مطابقة للتصفية"
                    : "No matching approval requests found"
                  : isRtl
                    ? "لا توجد طلبات اعتماد موجهة لصلاحيتك حالياً"
                    : "No approval requests assigned to your role"
              }
              description={
                searchQuery || typeFilter !== "ALL" || slaOnlyOverdue
                  ? isRtl
                    ? "جرّب إزالة فلاتر البحث أو عرض جميع الطلبات."
                    : "Try clearing your search or SLA filter to see all assigned requests."
                  : isRtl
                    ? "تظهر هنا فقط الطلبات التي تتطلب اعتمادك المباشر كمسؤول مخول."
                    : "Only requests requiring your direct approval authority appear here. Your queue is completely clear."
              }
            />
          ) : (
            <div className="space-y-3" data-testid="approvals-center-list">
              {visibleItems.map((item) => {
                const meta = TYPE_META[item.type] || {
                  labelEn: item.type,
                  labelAr: item.type,
                  badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
                };
                const isBreached = item.slaStatus === "BREACHED";
                const isAtRisk = item.slaStatus === "AT_RISK";
                return (
                  <article
                    key={`${item.type}-${item.id}`}
                    className={clsx(
                      "bg-white rounded-xl border p-5 shadow-xs hover:border-slate-300 transition-colors space-y-3.5",
                      isBreached ? "border-rose-200/90" : "border-brand-border"
                    )}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={clsx(
                              "px-2 py-0.5 rounded-md text-[11px] font-semibold border",
                              meta.badgeClass
                            )}
                          >
                            {isRtl ? meta.labelAr : meta.labelEn}
                          </span>
                          <span className="text-xs font-mono font-semibold text-slate-600 bg-slate-50 border border-slate-200/80 px-2 py-0.5 rounded-md">
                            {item.code || item.sourceRecordCode}
                          </span>
                          <StatusBadge status={item.status || "PENDING_APPROVAL"} />
                          {isBreached ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 tabular-nums">
                              <AlertTriangle size={11} />
                              {isRtl
                                ? `متأخر +${formatHours(item.overdueHours, true)} (SLA ${item.slaTargetHours}س)`
                                : `SLA Overdue +${formatHours(item.overdueHours, false)} (${item.slaTargetHours}h SLA)`}
                            </span>
                          ) : isAtRisk ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                              <Clock size={11} />
                              {isRtl
                                ? `قريب من SLA (${formatHours(item.ageHours, true)} / ${item.slaTargetHours}س)`
                                : `SLA At Risk (${formatHours(item.ageHours, false)} / ${item.slaTargetHours}h)`}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-50 text-slate-600 border border-slate-200/80 tabular-nums">
                              <Clock size={11} />
                              {formatHours(item.ageHours, isRtl)} / {item.slaTargetHours}h SLA
                            </span>
                          )}
                          {item.date && (
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {formatSafe(item.date, "MMM d, yyyy")}
                            </span>
                          )}
                        </div>

                        <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                          {item.title}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {item.subtitle}
                          {item.actionRequired ? ` • ${item.actionRequired}` : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full self-start">
                        {item.amount !== null && item.amount !== undefined && (
                          <span
                            className="text-xs sm:text-sm font-mono font-semibold text-slate-900 bg-slate-50 px-3 py-1.5 rounded-lg border border-brand-border tabular-nums whitespace-nowrap"
                            dir="ltr"
                          >
                            {typeof item.amount === "number"
                              ? `SAR ${item.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                              : item.amount}
                          </span>
                        )}

                        {isBreached && (
                          <button
                            type="button"
                            disabled={escalating || processingKey === `${item.type}-${item.id}`}
                            onClick={() => handleEscalate(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <BellRing size={13} />
                            {isRtl ? "تصعيد" : "Escalate"}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={processingKey !== null}
                          onClick={() => setPendingApproveItem(item)}
                          data-testid={`inline-approve-${item.code || item.id}`}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors whitespace-nowrap shadow-xs cursor-pointer"
                        >
                          <CheckCircle2 size={14} />
                          {processingKey === `${item.type}-${item.id}`
                            ? isRtl ? "جاري..." : "Saving..."
                            : isRtl ? "اعتماد فوري" : "Approve"}
                        </button>

                        <button
                          type="button"
                          disabled={processingKey !== null}
                          onClick={() => {
                            const key = `${item.type}-${item.id}`;
                            setRejectingKey((prev) => (prev === key ? null : key));
                            setRejectReason("");
                            setRejectValidationError(null);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold bg-white text-rose-700 border border-rose-200 hover:bg-rose-50 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <XCircle size={14} />
                          {isRtl ? "رفض" : "Reject"}
                        </button>

                        <Link
                          to={item.route || "/"}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap bg-slate-100 text-slate-700 hover:bg-slate-200"
                        >
                          {isRtl ? "التفاصيل" : "Details"}
                          <ChevronRight size={14} className={isRtl ? "rotate-180" : ""} />
                        </Link>
                      </div>
                    </div>

                    {rejectingKey === `${item.type}-${item.id}` && (
                      <div className="bg-rose-50/60 border border-rose-200 rounded-lg p-3.5 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => {
                              setRejectReason(e.target.value);
                              if (rejectValidationError) setRejectValidationError(null);
                            }}
                            aria-invalid={Boolean(rejectValidationError)}
                            placeholder={
                              isRtl
                                ? "أدخل سبب الرفض الإلزامي لسجل التدقيق..."
                                : "Enter mandatory rejection justification for audit trail..."
                            }
                            className={clsx(
                              "flex-1 h-9 px-3 rounded-lg border bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20",
                              rejectValidationError ? "border-rose-500" : "border-rose-200 focus:border-rose-400"
                            )}
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={processingKey !== null}
                              onClick={() => handleInlineDecision(item, "REJECT", rejectReason)}
                              className="h-9 px-3 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              {isRtl ? "تأكيد الرفض" : "Confirm Reject"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingKey(null);
                                setRejectReason("");
                                setRejectValidationError(null);
                              }}
                              className="h-9 px-3 rounded-lg text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                            >
                              {isRtl ? "إلغاء" : "Cancel"}
                            </button>
                          </div>
                        </div>
                        {rejectValidationError && (
                          <p role="alert" className="text-xs font-medium text-rose-700">
                            {rejectValidationError}
                          </p>
                        )}
                      </div>
                    )}

                    <ApprovalAuthorityBanner
                      requiredRoles={item.requiredRoles || []}
                      roleLabel={item.requiredRoleLabel}
                      responsibleApprovers={item.responsibleApprovers || []}
                      currentRole={role}
                      isMakerBlocked={false}
                      compact
                    />
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Audit Trail & SLA Escalation Report Tab */
        <div role="tabpanel" id="approvals-panel-audit" aria-labelledby="approvals-tab-audit" className="space-y-6" data-testid="approvals-audit-tab">
          <SummaryCardGrid>
            <SummaryCard
              title={isRtl ? "القرارات المسجلة" : "Decisions Logged"}
              value={auditSummary.totalDecisions}
              icon={History}
              color="purple"
              subtitle={
                isRtl
                  ? `${auditSummary.approvedCount} معتمد • ${auditSummary.rejectedCount} مرفوض`
                  : `${auditSummary.approvedCount} Approved • ${auditSummary.rejectedCount} Rejected`
              }
            />
            <SummaryCard
              title={isRtl ? "نسبة الاعتماد" : "Approval Rate"}
              value={`${auditSummary.approvalRatePct}%`}
              icon={TrendingUp}
              color="green"
              subtitle={isRtl ? "من إجمالي قرارات الاعتماد والرفض" : "Of decided approval requests"}
            />
            <SummaryCard
              title={isRtl ? "متوسط وقت الإنجاز" : "Avg Turnaround Time"}
              value={formatHours(auditSummary.avgTurnaroundHours, isRtl)}
              icon={Timer}
              color="blue"
              subtitle={isRtl ? "من تقديم الطلب حتى القرار" : "Submission to approval decision"}
            />
            <SummaryCard
              title={isRtl ? "طلبات متأخرة (SLA)" : "SLA Overdue Pending"}
              value={auditSummary.slaBreachedPendingCount}
              icon={AlertTriangle}
              color={auditSummary.slaBreachedPendingCount > 0 ? "rose" : "green"}
              subtitle={
                isRtl
                  ? `${auditSummary.slaAtRiskPendingCount} قريبة من انتهاء المهلة`
                  : `${auditSummary.slaAtRiskPendingCount} at risk of breaching SLA`
              }
            />
          </SummaryCardGrid>

          {/* SLA Escalation Watchlist */}
          {(auditData?.overduePending || []).length > 0 && (
            <div className="bg-rose-50/50 border border-rose-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={16} className="text-rose-600" />
                  <h3 className="text-sm font-semibold text-rose-950">
                    {isRtl
                      ? "قائمة مراقبة التأخير وتصعيد SLA"
                      : "SLA Overdue & At-Risk Escalation Watchlist"}
                  </h3>
                </div>
                {auditSummary.slaBreachedPendingCount > 0 && (
                  <ActionButton
                    variant="danger"
                    icon={BellRing}
                    loading={escalating}
                    onClick={() => handleEscalate()}
                  >
                    {isRtl ? "إرسال تصعيد للكل" : "Escalate All Overdue"}
                  </ActionButton>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(auditData?.overduePending || []).slice(0, 8).map((item: any) => (
                  <div
                    key={`sla-${item.type}-${item.id}`}
                    className="bg-white rounded-lg border border-rose-200/80 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-semibold text-slate-800">
                          {item.code}
                        </span>
                        <span
                          className={clsx(
                            "text-[10px] font-semibold px-2 py-0.5 rounded-full tabular-nums",
                            item.slaStatus === "BREACHED"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                          )}
                        >
                          {item.slaStatus === "BREACHED"
                            ? `+${formatHours(item.overdueHours, isRtl)} overdue`
                            : `${formatHours(item.ageHours, isRtl)} / ${item.slaTargetHours}h`}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-slate-700 truncate mt-0.5">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.requiredRoleLabel}
                      </p>
                    </div>
                    <Link
                      to={item.route || "/"}
                      className="text-xs font-semibold text-brand-purple hover:underline whitespace-nowrap shrink-0"
                    >
                      {isRtl ? "مراجعة ←" : "Review →"}
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Decision Audit Log Filter & Export */}
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="p-4 border-b border-brand-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  size={15}
                  className={clsx(
                    "absolute top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none",
                    isRtl ? "right-3" : "left-3"
                  )}
                />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder={
                    isRtl
                      ? "ابحث في سجل القرارات بالكود، المعتمد، أو التفاصيل..."
                      : "Search audit trail by code, approver, role, or details..."
                  }
                  className={clsx(
                    "w-full h-9 border border-brand-border rounded-lg text-xs font-medium text-slate-900 placeholder-slate-400 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all",
                    isRtl ? "pr-9 pl-3" : "pl-9 pr-3"
                  )}
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <select
                  aria-label={isRtl ? "تصفية حسب القرار" : "Filter by decision"}
                  value={decisionFilter}
                  onChange={(e) => {
                    setDecisionFilter(e.target.value);
                    setAuditPage(1);
                  }}
                  className="h-9 border border-brand-border rounded-lg px-3 text-xs font-medium text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple cursor-pointer"
                >
                  <option value="ALL">{isRtl ? "جميع القرارات" : "All Decisions"}</option>
                  <option value="APPROVED">{isRtl ? "معتمد" : "Approved"}</option>
                  <option value="REJECTED">{isRtl ? "مرفوض" : "Rejected"}</option>
                  <option value="REVISION">{isRtl ? "تعديل مطلوب" : "Revision"}</option>
                  <option value="ESCALATED">{isRtl ? "تصعيد SLA" : "SLA Escalated"}</option>
                </select>

                <ActionButton
                  variant="outline"
                  icon={Download}
                  disabled={filteredDecisions.length === 0}
                  onClick={exportAuditCsv}
                >
                  {isRtl ? "تصدير CSV" : "Export CSV"}
                </ActionButton>
              </div>
            </div>

            {filteredDecisions.length === 0 ? (
              <div className="p-10">
                <EmptyState
                  icon={History}
                  title={isRtl ? "لا توجد قرارات اعتماد مسجلة" : "No approval audit decisions recorded"}
                  description={
                    isRtl
                      ? "ستظهر هنا قرارات الاعتماد والرفض والتصعيد الخاصة بوحداتك المخولة."
                      : "Approval, rejection, revision, and SLA escalation decisions within your authorized modules will appear here."
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-3 py-2.5 whitespace-nowrap">{isRtl ? "التاريخ" : "Date"}</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">{isRtl ? "الوحدة والمرجع" : "Workflow & Ref"}</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">{isRtl ? "القرار" : "Decision"}</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">{isRtl ? "المعتمد والدور" : "Approver & Role"}</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">{isRtl ? "المدة" : "SLA Time"}</th>
                      <th className="px-3 py-2.5">{isRtl ? "التفاصيل" : "Summary"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {paginatedDecisions.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/60 transition-colors align-top">
                        <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap tabular-nums">
                          {formatSafe(entry.decidedAt, "MMM d, HH:mm")}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">
                            {isRtl ? entry.entityLabelAr : entry.entityLabelEn}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">{entry.code}</div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <StatusBadge
                            status={entry.decision}
                            variant={
                              entry.decision === "APPROVED"
                                ? "success"
                                : entry.decision === "REJECTED" || entry.decision === "ESCALATED"
                                  ? "error"
                                  : "warning"
                            }
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-800 max-w-[170px] truncate" title={entry.actorName}>
                            {entry.actorName}
                          </div>
                          <div className="text-[11px] text-brand-purple font-medium max-w-[170px] truncate">
                            {isRtl ? translateTerm(entry.actorRole, language) : entry.actorRole}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono font-semibold text-slate-700 tabular-nums">
                          {formatHours(entry.turnaroundHours, isRtl)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 max-w-[260px] break-words leading-snug" title={entry.details}>
                          {entry.details}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  currentPage={safeAuditPage}
                  totalPages={totalAuditPages}
                  totalItems={filteredDecisions.length}
                  pageSize={AUDIT_PAGE_SIZE}
                  onPageChange={setAuditPage}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingApproveItem)}
        onClose={() => setPendingApproveItem(null)}
        variant="primary"
        busy={Boolean(pendingApproveItem && processingKey === `${pendingApproveItem.type}-${pendingApproveItem.id}`)}
        title={isRtl ? "تأكيد الاعتماد النهائي" : "Confirm Approval Sign-Off"}
        confirmLabel={isRtl ? "تأكيد الاعتماد" : "Confirm Approval"}
        cancelLabel={isRtl ? "إلغاء" : "Cancel"}
        message={
          pendingApproveItem
            ? (() => {
                const entityCode = pendingApproveItem.code || pendingApproveItem.sourceRecordCode || pendingApproveItem.title;
                const formattedAmount =
                  pendingApproveItem.amount !== null && pendingApproveItem.amount !== undefined
                    ? typeof pendingApproveItem.amount === "number"
                      ? `SAR ${pendingApproveItem.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : String(pendingApproveItem.amount)
                    : null;
                return isRtl
                  ? `أنت على وشك اعتماد السجل (${entityCode})${formattedAmount ? ` بقيمة ${formattedAmount}` : ""}. بالمتابعة فإنك تؤكد المراجعة المستقلة وتطبيق ضوابط فصل المهام (SOD) وتسجيل القرار في سجل التدقيق.`
                  : `Confirm approval for ${entityCode}${formattedAmount ? ` (${formattedAmount})` : ""}. By confirming, you attest independent Segregation of Duties (SOD) review and record your executive sign-off in the audit trail.`;
              })()
            : ""
        }
        onConfirm={async () => {
          if (!pendingApproveItem) return;
          const target = pendingApproveItem;
          await handleInlineDecision(target, "APPROVE");
          setPendingApproveItem(null);
        }}
      />
    </div>
  );
}
