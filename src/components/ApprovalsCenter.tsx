import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import {
  ShieldCheck,
  RefreshCw,
  Search,
  Clock,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Users,
  Filter,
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
} from "./SharedComponents";
import { useLanguage, translateTerm } from "../lib/i18n";
import { formatSafe } from "../lib/dateUtils";

type ScopeTab = "mine" | "others" | "all";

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
};

export default function ApprovalsCenter({ role }: { role: string }) {
  const { language, isRtl } = useLanguage();
  const [data, setData] = useState<{
    summary: {
      actionRequiredCount: number;
      awaitingOthersCount: number;
      totalPending: number;
      highPriorityCount: number;
      byType: Record<string, number>;
      currentRole: string;
      approvableModules: string[];
    };
    actionRequired: any[];
    awaitingOthers: any[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scopeTab, setScopeTab] = useState<ScopeTab>("mine");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get("/api/dashboard/approvals-center");
      setData(res.data);
      // If user has 0 items requiring their action but has visible items waiting on other roles, default gently
      if (
        res.data?.summary?.actionRequiredCount === 0 &&
        res.data?.summary?.awaitingOthersCount > 0
      ) {
        setScopeTab((prev) => (prev === "mine" ? "all" : prev));
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.error ||
          (isRtl ? "تعذر تحميل مركز الاعتمادات." : "Failed to load Approvals Center.")
      );
    } finally {
      setLoading(false);
    }
  }, [isRtl]);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals, role]);

  const summary = data?.summary || {
    actionRequiredCount: 0,
    awaitingOthersCount: 0,
    totalPending: 0,
    highPriorityCount: 0,
    byType: {},
    currentRole: role,
    approvableModules: [],
  };

  const visibleItems = useMemo(() => {
    if (!data) return [];
    const base =
      scopeTab === "mine"
        ? data.actionRequired
        : scopeTab === "others"
          ? data.awaitingOthers
          : [...data.actionRequired, ...data.awaitingOthers];

    const q = searchQuery.trim().toLowerCase();
    return base.filter((item) => {
      if (typeFilter !== "ALL" && item.type !== typeFilter) return false;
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
  }, [data, scopeTab, typeFilter, searchQuery]);

  const availableTypes = useMemo(() => {
    const keys = Object.keys(summary.byType || {}).filter((k) => (summary.byType[k] || 0) > 0);
    return keys;
  }, [summary.byType]);

  return (
    <div className="w-full space-y-6 animate-fade-in" data-testid="approvals-center-page">
      {/* Executive Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Executive & Governance" },
              { label: isRtl ? "مركز الاعتمادات" : "Approvals Center" },
            ]}
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                  {isRtl ? "مركز الاعتمادات الموحد" : "Unified Approvals Center"}
                </h1>
                {summary.actionRequiredCount > 0 && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-brand-purple border border-indigo-200 tabular-nums">
                    {summary.actionRequiredCount} {isRtl ? "بانتظار اعتمادك" : "Action Required"}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isRtl
                  ? "متابعة جميع طلبات الاعتماد عبر الوحدات، وتحديد الأدوار والمسؤولين المخولين وفق فصل المهام."
                  : "Central cross-module approval hub showing required approver roles, responsible signers, and Maker-Checker routing."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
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

      {/* KPI Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title={isRtl ? "بانتظار اعتمادي" : "Awaiting My Approval"}
          value={summary.actionRequiredCount}
          icon={CheckCircle2}
          color={summary.actionRequiredCount > 0 ? "purple" : "green"}
          subtitle={isRtl ? "جاهز لاتخاذ القرار الآن" : "Ready for your sign-off"}
        />
        <SummaryCard
          title={isRtl ? "بانتظار أدوار أخرى" : "Awaiting Other Roles"}
          value={summary.awaitingOthersCount}
          icon={Users}
          color="amber"
          subtitle={isRtl ? "موجهة لمعتمدين مستقلين" : "Directed to responsible roles"}
        />
        <SummaryCard
          title={isRtl ? "أولوية عالية" : "High Priority"}
          value={summary.highPriorityCount}
          icon={AlertCircle}
          color={summary.highPriorityCount > 0 ? "rose" : "slate"}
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
      </SummaryCardGrid>

      {error && <ErrorPanel message={error} onRetry={loadApprovals} />}

      {/* Filter & Scope Toolbar */}
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <SegmentedTabs
            activeTab={scopeTab}
            onChange={(id) => setScopeTab(id as ScopeTab)}
            tabs={[
              {
                id: "mine",
                label: isRtl ? "بانتظار اعتمادي" : "Action Required by Me",
                count: summary.actionRequiredCount,
              },
              {
                id: "others",
                label: isRtl ? "بانتظار أدوار أخرى" : "Waiting on Other Approvers",
                count: summary.awaitingOthersCount,
              },
              {
                id: "all",
                label: isRtl ? "جميع الطلبات المعلقة" : "All Pending",
                count: summary.totalPending,
              },
            ]}
          />

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 lg:max-w-lg">
            <div className="relative flex-1 min-w-[200px]">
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
                    ? "ابحث بالكود، العنوان، الدور المطلوب أو المسؤول..."
                    : "Search by code, title, required role, or approver..."
                }
                className={clsx(
                  "w-full h-9 border border-brand-border rounded-lg text-xs font-medium text-slate-900 placeholder-slate-400 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all",
                  isRtl ? "pr-9 pl-3" : "pl-9 pr-3"
                )}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Filter size={14} className="text-slate-400 shrink-0 hidden sm:block" />
              <select
                aria-label={isRtl ? "تصفية حسب نوع الطلب" : "Filter by approval type"}
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="h-9 w-full sm:w-auto border border-brand-border rounded-lg px-3 text-xs font-medium text-slate-700 bg-white hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple cursor-pointer"
              >
                <option value="ALL">
                  {isRtl ? `جميع الأنواع (${summary.totalPending})` : `All Types (${summary.totalPending})`}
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

      {/* Approvals List */}
      {loading && !data ? (
        <div className="bg-white rounded-xl border border-brand-border p-12 text-center shadow-xs space-y-3">
          <div className="w-8 h-8 border-2 border-indigo-200 border-t-brand-purple rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-500">
            {isRtl ? "جاري تحميل طلبات الاعتماد..." : "Loading pending approval requests..."}
          </p>
        </div>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={
            scopeTab === "mine"
              ? isRtl
                ? "لا توجد طلبات بانتظار اعتمادك حالياً"
                : "No pending approvals requiring your action"
              : isRtl
                ? "لا توجد طلبات اعتماد مطابقة"
                : "No matching approval requests found"
          }
          description={
            scopeTab === "mine"
              ? isRtl
                ? "جميع الطلبات الموجهة لدورك الوظيفي مكتملة."
                : "Your personal approval queue is completely clear. Switch tabs to inspect items awaiting other roles."
              : isRtl
                ? "جرّب تعديل معايير البحث أو التصفية."
                : "Try clearing your search or selecting a different approval category."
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
            return (
              <article
                key={`${item.type}-${item.id}`}
                className="bg-white rounded-xl border border-brand-border p-5 shadow-xs hover:border-slate-300 transition-colors space-y-3.5"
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
                      {item.priority === "HIGH" && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80">
                          {isRtl ? "أولوية عالية" : "HIGH PRIORITY"}
                        </span>
                      )}
                      {item.date && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                          <Clock size={11} />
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

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 shrink-0 self-end lg:self-start">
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

                    <Link
                      to={item.route}
                      className={clsx(
                        "h-9 px-4 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors whitespace-nowrap",
                        item.canApprove
                          ? "bg-brand-purple hover:bg-indigo-700 text-white shadow-xs"
                          : "bg-white hover:bg-slate-50 text-slate-700 border border-brand-border"
                      )}
                    >
                      <span>
                        {item.canApprove
                          ? isRtl
                            ? "مراجعة واعتماد"
                            : "Review & Approve"
                          : isRtl
                            ? "عرض الملف"
                            : "View Dossier"}
                      </span>
                      <ChevronRight size={14} className={clsx(isRtl && "rotate-180")} />
                    </Link>
                  </div>
                </div>

                {/* Required Approver Role & Responsible Approvers Strip */}
                <ApprovalAuthorityBanner
                  requiredRoles={item.requiredRoles}
                  roleLabel={item.requiredRoleLabel}
                  currentRole={summary.currentRole}
                  responsibleApprovers={item.responsibleApprovers}
                  isMakerBlocked={Boolean(item.approvalBlocker && item.approvalBlocker.includes("Maker-Checker"))}
                  blockerMessage={item.approvalBlocker}
                />
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
