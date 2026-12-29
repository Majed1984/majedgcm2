import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import {sessionEpoch} from "../lib/authUtils";
import { fetchApprovalsCountCached } from "../lib/clientRequestCache";
import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import {
  ShieldCheck,
  ShieldAlert,
  Bot,
  AlertCircle,
  Clock,
  CheckCircle2,
  Send,
  History,
  XCircle,
  DollarSign,
  TrendingUp,
  Folder,
  UserPlus,
  PlusCircle,
  UserCheck,
  FileText,
  Users,
  Upload,
  CheckSquare,
  Truck,
  Layers,
  FileSpreadsheet,
  Printer,
  MinusCircle,
  Download,
  CheckCircle,
  Calendar,
  BookOpen,
  Eye,
  Archive,
  FolderOpen,
  FileEdit,
  Settings,
  ArrowRight,
  Shield,
  Loader2,
  Briefcase,
  AlertTriangle,
  Lock,
  ChevronRight,
  Info,
  Building
} from "lucide-react";
import { clsx } from "clsx";
import { PageBreadcrumb } from "./SharedComponents";
import ApprovalsCenter from "./ApprovalsCenter";
import { useLanguage, translateTerm } from "../lib/i18n";
import { canAccessExecutiveDashboard, normalizeRole } from "../lib/erp-engines";
import { formatSafe } from "../lib/dateUtils";

// Dynamic Icon Resolution Helper
const getIconComponent = (iconName: string) => {
  switch (iconName) {
    case "ShieldAlert": return ShieldAlert;
    case "FileCheck2": return CheckCircle2;
    case "TrendingUp": return TrendingUp;
    case "Wrench": return Briefcase;
    case "BarChart3": return FileSpreadsheet;
    case "UserPlus": return UserPlus;
    case "PlusCircle": return PlusCircle;
    case "Folder": return Folder;
    case "UserCheck": return UserCheck;
    case "FileText": return FileText;
    case "Clock": return Clock;
    case "Users": return Users;
    case "Upload": return Upload;
    case "CheckSquare": return CheckSquare;
    case "Truck": return Truck;
    case "Layers": return Layers;
    case "FileSpreadsheet": return FileSpreadsheet;
    case "Printer": return Printer;
    case "MinusCircle": return MinusCircle;
    case "Download": return Download;
    case "Link": return LinkIcon;
    case "CheckCircle": return CheckCircle;
    case "Calendar": return Calendar;
    case "BookOpen": return BookOpen;
    case "Eye": return Eye;
    case "Archive": return Archive;
    case "FolderOpen": return FolderOpen;
    case "FileEdit": return FileEdit;
    case "Settings": return Settings;
    case "Send": return Send;
    default: return FileText;
  }
};

const LinkIcon = (props: any) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    {...props}
  >
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);

// Loading State Component
export function UserDashboardLoading() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4" id="user-loading">
      <Loader2 className="animate-spin text-indigo-600" size={40} />
      <p className="text-slate-500 font-medium text-sm">Synchronizing your role-based control hub...</p>
    </div>
  );
}

// Error State Component
export function UserDashboardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="bg-rose-50 border border-rose-200 rounded-2xl p-8 text-center max-w-xl mx-auto my-12" id="user-error">
      <div className="w-12 h-12 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-4">
        <AlertTriangle className="text-rose-600" size={24} />
      </div>
      <h3 className="text-lg font-bold text-slate-900">Workspace Synchronization Failed</h3>
      <p className="text-rose-700 text-sm mt-2">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-6 px-4 py-2 bg-rose-600 text-white font-bold text-sm rounded-xl hover:bg-rose-700 transition cursor-pointer"
      >
        Retry Sync
      </button>
    </div>
  );
}

// Empty State Component
export function UserDashboardEmpty() {
  return (
    <div className="bg-slate-50 border border-dashed border-slate-200 rounded-2xl p-8 text-center" id="user-empty">
      <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
        <Info className="text-slate-400" size={24} />
      </div>
      <h4 className="text-sm font-bold text-slate-800">No Pending Actions</h4>
      <p className="text-slate-500 text-xs mt-1">No tasks are listed in this view.</p>
    </div>
  );
}

// Restricted Value Indicator
export function UserRestrictedValue() {
  const { isRtl } = useLanguage();
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-700 font-extrabold text-[11px] border border-amber-100">
      <Lock size={12} /> {isRtl ? "محظور" : "Restricted"}
    </span>
  );
}

// User Dashboard Header Component
export function UserDashboardHeader({
  user,
  maskedFieldsCount,
  onDashboardToggle,
  showExecutiveToggle
}: {
  user: any;
  maskedFieldsCount: number;
  onDashboardToggle?: () => void;
  showExecutiveToggle: boolean;
}) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-white px-5 py-4 sm:px-6 sm:py-5 rounded-xl border border-brand-border shadow-xs" id="user-header">
      <div>
        <PageBreadcrumb items={[
          { label: "Executive & Governance" },
          { label: "Personal Workspace" }
        ]} />
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-brand-purple font-semibold text-[11px] border border-indigo-100">
            {isRtl ? "مساحة أعمالي" : "My workspace"}
          </span>
          <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full" />
          <span className="text-[11px] text-emerald-700 font-medium">
            {isRtl ? "مساحة عمل حسب الصلاحيات" : "Role-based workspace"}
          </span>
        </div>
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1.5">
          {isRtl ? `مرحباً بك مجدداً، ${user.name}` : `Welcome Back, ${user.name}`}
        </h2>
        <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
          {isRtl ? "الدور الوظيفي: " : "Role: "}
          <span className="font-semibold text-slate-800">{isRtl ? translateTerm(user.role, language) : user.role}</span>
          {" • "}
          {isRtl ? "الوصول حسب الدور المعين" : "Access is based on your assigned role"}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        {maskedFieldsCount > 0 && (
          <span className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 text-xs font-medium border border-amber-200/80 flex items-center gap-1.5">
            <Lock size={13} /> {isRtl ? `${maskedFieldsCount} فئات مالية محظورة` : `${maskedFieldsCount} Sensitive Categories Masked`}
          </span>
        )}

        {showExecutiveToggle && (
          <button
            type="button"
            onClick={onDashboardToggle}
            className="h-9 inline-flex items-center gap-2 px-4 bg-brand-purple text-white hover:bg-indigo-700 font-semibold text-xs rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Building size={14} />
            {isRtl ? "الانتقال إلى لوحة القيادة التنفيذية" : "Switch to Executive Dashboard"}
            <ChevronRight size={14} className={clsx(isRtl && "rotate-180")} />
          </button>
        )}
      </div>
    </div>
  );
}

// Role Summary Widget (Compact)
export function UserRoleSummary({ user }: { user: any }) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs" id="user-role-summary">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-brand-purple block">
            {isRtl ? "نطاق الوصول" : "Role Scope"}
          </span>
          <h3 className="text-xs font-semibold text-slate-900 truncate">
            {isRtl ? "صلاحيات حسابك" : "Your Access Scope"}
          </h3>
        </div>
        <div className="w-7 h-7 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center shrink-0">
          <Shield size={14} className="text-brand-purple" />
        </div>
      </div>

      <div className="mt-3 space-y-2 text-xs">
        <div className="flex justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
          <span className="text-slate-500">{isRtl ? "الحساب:" : "Account:"}</span>
          <span className="font-medium text-slate-800 truncate text-end max-w-[65%]" title={user.email || user.name}>{user.email || user.name}</span>
        </div>
        <div className="flex justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
          <span className="text-slate-500">{isRtl ? "الدور:" : "Role:"}</span>
          <span className="font-semibold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100 truncate">
            {isRtl ? translateTerm(user.role, language) : user.role}
          </span>
        </div>
        <div className="flex justify-between items-center gap-2">
          <span className="text-slate-500">{isRtl ? "الوحدات:" : "Modules:"}</span>
          <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/80 tabular-nums">
            {isRtl ? `${user.allowedModules?.length || 0} وحدات` : `${user.allowedModules?.length || 0} Allowed`}
          </span>
        </div>
      </div>
    </div>
  );
}

// KPI Grid Widget
export function UserKpiGrid({ kpis }: { kpis: any[] }) {
  const { language, isRtl } = useLanguage();
  if (!kpis || kpis.length === 0) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4" id="user-kpi-grid">
      {kpis.map((kpi, idx) => {
        const isRestricted = kpi.value === "Restricted" || kpi.isRestricted;
        const displayVal = typeof kpi.value === "string" 
          ? kpi.value.replace(/SR\s*/g, "SAR ").replace(/\$\s*/g, "SAR ") 
          : kpi.value;
        return (
          <Link
            key={idx}
            to={kpi.route}
            className="bg-white p-5 rounded-xl border border-brand-border hover:border-slate-300 shadow-xs transition-colors flex flex-col justify-between group"
          >
            <div>
              <span className="text-xs font-medium text-slate-500 block">
                {isRtl ? translateTerm(kpi.title, language) : kpi.title}
              </span>
              <div className="mt-2 flex items-baseline">
                {isRestricted ? (
                  <UserRestrictedValue />
                ) : (
                  <span className="text-2xl tabular-nums font-semibold text-slate-900 tracking-tight">
                    {displayVal}
                  </span>
                )}
              </div>
            </div>
            <p className="text-xs text-slate-500 mt-3 pt-2.5 border-t border-slate-100">
              {isRtl ? translateTerm(kpi.description, language) : kpi.description}
            </p>
          </Link>
        );
      })}
    </div>
  );
}

// Regular Task Queue Component
export function UserTaskQueue({ tasks }: { tasks: any[] }) {
  const { isRtl } = useLanguage();
  if (!tasks || tasks.length === 0) return <UserDashboardEmpty />;

  return (
    <div className="space-y-3" id="user-task-queue">
      {tasks.map((task, idx) => (
        <div
          key={idx}
          className="bg-white p-4 rounded-xl border border-slate-200/85 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-slate-300 transition"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold uppercase border border-slate-200">
                {task.taskType}
              </span>
              <span className="text-[10px] font-mono font-bold text-slate-400">
                {task.sourceRecordCode}
              </span>
              {task.priority === "HIGH" && (
                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[9px] font-bold border border-rose-200/80">
                  {isRtl ? "عاجل" : "CRITICAL"}
                </span>
              )}
            </div>
            <h4 className="text-sm font-bold text-slate-800">{task.title}</h4>
            <p className="text-xs text-slate-500">
              {isRtl ? "المطلوب: " : "Required: "}
              <span className="text-slate-700 font-semibold">{task.actionRequired}</span>
            </p>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-auto shrink-0">
            {task.dueDate && (
              <div className="text-end hidden sm:block">
                <p className="text-[10px] text-slate-400 font-bold uppercase">{isRtl ? "تاريخ الاستحقاق" : "Due Date"}</p>
                <p className="text-xs font-bold text-slate-700 tabular-nums">
                  {formatSafe(task.dueDate, "MMM d, yyyy")}
                </p>
              </div>
            )}
            <Link
              to={task.route}
              className="px-3.5 py-2 bg-slate-100 text-slate-800 hover:bg-indigo-50 hover:text-brand-purple font-bold text-xs rounded-lg flex items-center gap-1.5 transition"
            >
              {isRtl ? "تنفيذ" : "Execute"}
              <ChevronRight size={14} className={clsx(isRtl && "rotate-180")} />
            </Link>
          </div>
        </div>
      ))}
    </div>
  );
}

// Approval Queue Component (delegates directly to embedded ApprovalsCenter)
export function UserApprovalQueue({
  currentRole = "",
  onCountChange,
}: {
  approvals?: any[];
  currentRole?: string;
  onCountChange?: (count: number) => void;
}) {
  return (
    <div id="user-approval-queue">
      <ApprovalsCenter
        role={currentRole || sessionRoleValue()}
        embedded
        onCountChange={onCountChange}
      />
    </div>
  );
}

// Follow-up List Component
export function UserFollowUpList({ followUps }: { followUps: any[] }) {
  if (!followUps || followUps.length === 0) {
    return (
      <div className="bg-slate-50 border border-dashed border-slate-200 rounded-2xl p-8 text-center">
        <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <History className="text-slate-400" size={24} />
        </div>
        <h4 className="text-sm font-bold text-slate-800">All Client Follow-ups Addressed</h4>
        <p className="text-slate-500 text-xs mt-1">There are no client contacts or follow-ups due today.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3" id="user-followup-queue">
      {followUps.map((fu, idx) => (
        <div
          key={idx}
          className="bg-white p-4 rounded-xl border border-slate-200/85 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-slate-300 transition"
        >
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-800">{fu.title}</h4>
            <p className="text-xs text-slate-500">Status: <span className="text-slate-700 font-semibold">{fu.status}</span></p>
          </div>
          <Link
            to={fu.route}
            className="px-3 py-1.5 bg-slate-100 text-slate-800 hover:bg-slate-200 font-bold text-xs rounded-lg transition"
          >
            Contact Client
          </Link>
        </div>
      ))}
    </div>
  );
}

// User Alert Panel Widget
export function UserAlertPanel({ alerts }: { alerts: any[] }) {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div className="space-y-3" id="user-alert-panel">
      {alerts.map((al, idx) => (
        <div
          key={idx}
          className="bg-amber-50/50 border border-amber-100 p-4 rounded-xl flex items-start gap-3"
        >
          <div className="p-1.5 bg-amber-100 rounded-lg shrink-0 mt-0.5">
            <AlertCircle size={14} className="text-amber-700" />
          </div>
          <div className="space-y-1 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-amber-800 font-extrabold text-[10px] uppercase tracking-wider">
                {al.code}
              </span>
              <span className="text-[10px] font-semibold text-amber-500">
                &bull; Compliance Trigger
              </span>
            </div>
            <h4 className="text-sm font-bold text-amber-900">{al.title}</h4>
            <p className="text-xs text-amber-800 leading-relaxed">{al.message}</p>
          </div>
          <Link
            to={al.route}
            className="text-xs font-bold text-amber-900 bg-amber-100 px-2.5 py-1.5 rounded-lg hover:bg-amber-200 shrink-0 self-center transition"
          >
            Address
          </Link>
        </div>
      ))}
    </div>
  );
}

// Quick Actions Widget
export function UserQuickActions({ actions }: { actions: any[] }) {
  const { language, isRtl } = useLanguage();
  if (!actions || actions.length === 0) return null;

  return (
    <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs" id="user-quick-actions">
      <h3 className="text-xs font-semibold text-slate-500 mb-3.5">
        {isRtl ? "الإجراءات السريعة" : "Quick Workflows"}
      </h3>
      <div className="space-y-2">
        {actions.map((act, idx) => {
          const Icon = getIconComponent(act.icon);
          return (
            <Link
              key={idx}
              to={act.route}
              className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:border-indigo-200 bg-slate-50/50 hover:bg-indigo-50/40 group transition-colors text-start"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
                  <Icon size={14} />
                </div>
                <span className="text-xs leading-5 font-medium text-slate-700 group-hover:text-slate-900 whitespace-normal">{translateTerm(act.title, language)}</span>
              </div>
              <ArrowRight size={14} className={clsx("text-slate-400 group-hover:text-brand-purple transition-transform shrink-0", isRtl ? "rotate-180 group-hover:-translate-x-0.5" : "group-hover:translate-x-0.5")} />
            </Link>
          );
        })}
      </div>
    </div>
  );
}

// Recent Records Widget
export function UserRecentRecords({ records }: { records: any[] }) {
  const { isRtl } = useLanguage();
  if (!records || records.length === 0) return null;

  return (
    <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs" id="user-recent-records">
      <h3 className="text-xs font-semibold text-slate-500 mb-3.5">
        {isRtl ? "سجلاتي الأخيرة" : "My Recent Workspace Records"}
      </h3>
      <div className="divide-y divide-slate-100">
        {records.map((rec, idx) => (
          <div key={idx} className="py-2.5 flex items-center justify-between first:pt-0 last:pb-0 gap-3">
            <div className="min-w-0">
              <span className="text-[10px] font-semibold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200/80 uppercase">
                {rec.type}
              </span>
              <p className="text-xs font-semibold text-slate-800 mt-1 truncate">{rec.name}</p>
              <p className="text-[11px] font-mono text-slate-400">{rec.code}</p>
            </div>
            <Link
              to={rec.route}
              className="p-1.5 hover:bg-indigo-50 text-brand-purple rounded-lg shrink-0 transition-colors"
            >
              <ChevronRight size={16} className={clsx(isRtl && "rotate-180")} />
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}

// User Dashboard Page Main Component
export default function UserDashboardPage({ role, activeTab: initialTab }: { role: string; activeTab?: string }) {
  const { language, isRtl } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get("tab");
  const activeSubTab =
    urlTab && ["tasks", "approvals", "followups", "alerts"].includes(urlTab)
      ? urlTab
      : initialTab || "tasks";
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deadlines,setDeadlines] = useState<{late:number;soon:number}|null>(null);
  const [liveApprovalsCount, setLiveApprovalsCount] = useState<number | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    let sequence = 0;
    const owner = sessionEpoch();
    const syncCount = (forceFresh = false) => {
      const request = ++sequence;
      fetchApprovalsCountCached(role, { forceFresh })
        .then((data) => {
          if (active && request===sequence && owner===sessionEpoch() && typeof data?.actionRequiredCount === "number") {
            setLiveApprovalsCount(data.actionRequiredCount);
            setDeadlines({late:data.overdueCount||0,soon:data.atRiskCount||0});
          }
        })
        .catch(() => {});
    };
    syncCount(false);
    const onApprovalsUpdated = () => syncCount(true);
    window.addEventListener("gcm:approvals-updated", onApprovalsUpdated);
    return () => {
      active = false;
      window.removeEventListener("gcm:approvals-updated", onApprovalsUpdated);
    };
  }, [role]);

  const handleSelectTab = (tabId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tabId);
    if (initialTab) {
      navigate(`/dashboard/my?${next.toString()}`, { replace: true });
    } else {
      setSearchParams(next, { replace: true });
    }
  };

  const generation = useRef(0);
  const sessionToken = sessionEpoch();
  const fetchDashboardData = useCallback(() => {
    const request = ++generation.current;
    setLoading(true); setError(null); setData(null);
    axios.get("/api/dashboard/my")
      .then(res => {
        if (request !== generation.current || sessionToken !== sessionEpoch()) return;
        if (!res.data?.user || normalizeRole(res.data.user.role) !== normalizeRole(role)) throw new Error("Your role changed. Reload the workspace to continue.");
        setData(res.data); setLoading(false);
      })
      .catch(err => {
        if (request !== generation.current || sessionToken !== sessionEpoch()) return;
        setError(err.response?.data?.error || err.message || "Workspace data could not be loaded. Retry to continue."); setLoading(false);
      });
  }, [role, sessionToken]);
  useEffect(() => { fetchDashboardData(); return () => { generation.current++; }; }, [fetchDashboardData]);

  if (loading) return <UserDashboardLoading />;
  if (error || !data) return <UserDashboardError message={error || "Synchronisation gap"} onRetry={fetchDashboardData} />;

  const isExecutiveAllowed = canAccessExecutiveDashboard(data.user.role);

  return (
    <div className="space-y-6 animate-fade-in" id="user-dashboard-root">
      {/* 1. Header & Quick Switcher */}
      <UserDashboardHeader
        user={data.user}
        maskedFieldsCount={data.maskedFields?.length || 0}
        showExecutiveToggle={isExecutiveAllowed}
        onDashboardToggle={() => navigate("/dashboard/executive")}
      />

      {/* 2. Body Grid Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 items-start">
        {/* Left Side (3/4 of desktop view) */}
        <div className="xl:col-span-3 space-y-6">
          {/* Bento KPI Hub */}
          {data.kpis && data.kpis.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <TrendingUp size={15} className="text-brand-purple" />
                <h3 className="text-xs font-semibold text-slate-600">Operational Metrics</h3>
              </div>
              <UserKpiGrid kpis={data.kpis} />
            </div>
          )}

          {/* Action Center Tabs (Tasks, Approvals, Follow-ups, Alerts) */}
          <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
            {/* Tab selector */}
            <div role="tablist" aria-label={isRtl ? "أقسام مساحة العمل" : "Workspace sections"} className="flex border-b border-brand-border bg-slate-50/70 p-1.5 gap-1 overflow-x-auto">
              <button
                type="button"
                role="tab"
                id="workspace-tab-tasks"
                aria-selected={activeSubTab === "tasks"}
                aria-controls="workspace-panel-tasks"
                onClick={() => handleSelectTab("tasks")}
                className={clsx(
                  "px-3.5 py-2 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer",
                  activeSubTab === "tasks" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/80" : "text-slate-600 hover:text-slate-900"
                )}
              >
                {isRtl ? "قائمة الإجراءات" : "Action Queue"} ({data.tasks?.length || 0})
              </button>
              <button
                type="button"
                role="tab"
                id="workspace-tab-approvals"
                aria-selected={activeSubTab === "approvals"}
                aria-controls="workspace-panel-approvals"
                data-testid="my-dashboard-approvals-tab"
                onClick={() => handleSelectTab("approvals")}
                className={clsx(
                  "px-3.5 py-2 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer",
                  activeSubTab === "approvals" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/80" : "text-slate-600 hover:text-slate-900"
                )}
              >
                {isRtl ? "موافقات مطلوبة" : "Approvals Needed"} ({liveApprovalsCount ?? data.approvals?.length ?? 0})
              </button>
              {data.user.role === "Salesperson" && (
                <button
                  type="button"
                  role="tab"
                  id="workspace-tab-followups"
                  aria-selected={activeSubTab === "followups"}
                  aria-controls="workspace-panel-followups"
                  onClick={() => handleSelectTab("followups")}
                  className={clsx(
                    "px-3.5 py-2 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer",
                    activeSubTab === "followups" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/80" : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  {isRtl ? "متابعات العملاء" : "Client Follow-ups"} ({data.followUps?.length || 0})
                </button>
              )}
              <button
                type="button"
                role="tab"
                id="workspace-tab-alerts"
                aria-selected={activeSubTab === "alerts"}
                aria-controls="workspace-panel-alerts"
                onClick={() => handleSelectTab("alerts")}
                className={clsx(
                  "px-3.5 py-2 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer",
                  activeSubTab === "alerts" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/80" : "text-slate-600 hover:text-slate-900"
                )}
              >
                {isRtl ? "تنبيهات الامتثال" : "Compliance Alerts"} ({data.alerts?.length || 0})
              </button>
            </div>

            {/* Tab Panel */}
            <div
              role="tabpanel"
              id={`workspace-panel-${activeSubTab}`}
              aria-labelledby={`workspace-tab-${activeSubTab}`}
              className="p-5"
            >
              {activeSubTab === "tasks" && <UserTaskQueue tasks={data.tasks} />}
              {activeSubTab === "approvals" && (
                <UserApprovalQueue
                  approvals={data.approvals}
                  currentRole={data.user?.role || role}
                  onCountChange={setLiveApprovalsCount}
                />
              )}
              {activeSubTab === "followups" && <UserFollowUpList followUps={data.followUps} />}
              {activeSubTab === "alerts" && (
                data.alerts?.length > 0 ? (
                  <UserAlertPanel alerts={data.alerts} />
                ) : (
                  <div className="bg-slate-50 border border-dashed border-slate-200 rounded-xl p-8 text-center">
                    <div className="w-11 h-11 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-3">
                      <ShieldCheck className="text-slate-400" size={22} />
                    </div>
                    <h4 className="text-sm font-semibold text-slate-800">{isRtl ? "لا توجد تنبيهات معروضة" : "No alerts in this view"}</h4>
                    <p className="text-slate-500 text-xs mt-1">{isRtl ? "راجع سجلات القسم للتحقق من الامتثال." : "Check department records for compliance evidence."}</p>
                  </div>
                )
              )}
            </div>
          </div>
        </div>

        {/* Right Side Column (1/4 of desktop view) */}
        <div className="space-y-5">
          <UserQuickActions actions={data.quickActions} />
          <UserRoleSummary user={data.user} />
          <UserRecentRecords records={data.recentRecords} />

          {/* Masked status summary info */}
          <div className="bg-slate-50 p-4 rounded-xl border border-brand-border text-xs text-slate-600 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Bot size={14} className="text-brand-purple" />
              <span>GCM Active Security Policies</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Your session role defines which fields are masked. If you need to access payroll, contract pricing, or material costs, please submit a standard role revision request.
            </p>
          </div>
        </div>
      </div>

      {/* 3. Operations Watch */}
      {(data.indicators?.length > 0 || deadlines?.late || deadlines?.soon) ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4" aria-labelledby="watch-title">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <h2 id="watch-title" className="font-semibold text-slate-900">{isRtl ? "متابعة العمليات" : "Operations watch"}</h2>
            {deadlines && <button type="button" onClick={()=>handleSelectTab("approvals")}
              className="text-xs font-semibold text-indigo-700 underline underline-offset-4">
              {isRtl ? `الموافقات المتأخرة ${deadlines.late} · المعرضة للتأخير ${deadlines.soon}` :
                `Approvals · ${deadlines.late} overdue · ${deadlines.soon} at risk`}
            </button>}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {data.indicators?.map((item:{label:string;ar:string;route:string;value:number;attention:boolean})=>
              <Link key={item.label} to={item.route} className={`flex items-center gap-3 rounded-lg p-3 text-sm hover:underline ${item.attention ? 'bg-amber-50 text-amber-950' : 'bg-slate-50 text-slate-700'}`}>
                <strong className="text-lg tabular-nums">{item.value.toLocaleString(isRtl?'ar-SA':'en')}</strong>
                <span>{isRtl ? item.ar : item.label}</span>
              </Link>)}
          </div>
        </section>
      ) : null}
    </div>
  );
}
// HMR force reload
