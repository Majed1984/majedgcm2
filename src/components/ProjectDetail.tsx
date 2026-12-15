import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  HardHat,
  Truck,
  FileText,
  List,
  DollarSign,
  Activity,
  Clock,
  RefreshCw,
  Calendar,
  Edit,
  TrendingUp,
  FolderOpen,
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import {
  PageBreadcrumb,
  StatusBadge,
  EmptyState,
  ActionButton,
} from "./SharedComponents";
import { shouldMask, hasPermission } from "../lib/erp-engines";
import { useLanguage } from "../lib/i18n";
import ProjectLifecycleRibbon from "./projects/ProjectLifecycleRibbon";

// Lazy-loaded workspaces & tabs (Wave P3 code-splitting: shrinks initial ProjectDetail bundle from ~190kB to ~30kB)
const ProjectControlsWorkspace = lazy(() => import("./projects/ProjectControlsWorkspace"));
const ProjectAccess = lazy(() => import("./projects/ProjectAccess"));
const ProjectPersonnelTimesheets = lazy(() => import("./projects/ProjectPersonnelTimesheets"));
const ProjectResourceRequests = lazy(() => import("./projects/ProjectResourceRequests"));
const OverviewTab = lazy(() => import("./projects/tabs/OverviewTab"));
const ScopeTab = lazy(() => import("./projects/tabs/ScopeTab"));
const MilestonesTab = lazy(() => import("./projects/tabs/MilestonesTab"));
const CostsTab = lazy(() => import("./projects/tabs/CostsTab"));
const BillingTab = lazy(() => import("./projects/tabs/BillingTab"));
const ApprovalTab = lazy(() => import("./projects/tabs/ApprovalTab"));
const ReportTab = lazy(() => import("./projects/tabs/ReportTab"));
const DocumentsTab = lazy(() => import("./projects/tabs/DocumentsTab"));
const TimelineTab = lazy(() => import("./projects/tabs/TimelineTab"));
const SubcontractsAndWipPanel = lazy(() => import("./projects/tabs/SubcontractsAndWipPanel"));
const FieldOpsTab = lazy(() => import("./projects/tabs/FieldOpsTab"));
const PlanningGanttTab = lazy(() => import("./projects/tabs/PlanningGanttTab"));
const ExecutionReadinessTab = lazy(() => import("./projects/tabs/ExecutionReadinessTab"));
const ClaimsQueueCloseoutPanel = lazy(() => import("./projects/tabs/ClaimsQueueCloseoutPanel"));

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

const VALID_WORKSPACES = new Set([
  "overview",
  "wbs",
  "planning",
  "scope",
  "milestones",
  "controls",
  "costs",
  "subcontracts",
  "billing",
  "claims_queue",
  "approval",
  "documents",
  "report",
  "timeline",
  "personnel",
  "execution",
  "field",
  "requisitions",
]);

const BILLING_MODEL_LABELS: Record<string, string> = {
  LUMP_SUM_IPC: "Lump Sum (FIDIC IPC)",
  UNIT_RATE_BOQ: "Unit Rate (BOQ)",
  TIME_AND_MATERIAL: "Time & Material",
  COST_PLUS: "Cost Plus",
};

const TabFallback = () => (
  <div className="w-full min-h-[260px] flex flex-col items-center justify-center p-10 text-slate-500">
    <RefreshCw className="animate-spin text-brand-purple mb-2" size={22} />
    <span className="text-xs font-bold">Loading workspace...</span>
  </div>
);

export default function ProjectDetail({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = propRole || getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canEditProject = hasPermission(role, "projects", "edit");
  const canCreateBilling =
    (hasPermission(role, "projects", "edit") || hasPermission(role, "finance", "create")) &&
    !isFinancialMasked;

  const [project, setProject] = useState<any>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [tabRefreshing, setTabRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchGenRef = useRef(0);
  const loadedProjectIdRef = useRef<string | null>(null);

  const queryParams = new URLSearchParams(location.search);
  const rawParam = queryParams.get("tab") || "overview";
  const safeTab = VALID_WORKSPACES.has(rawParam) ? rawParam : "overview";

  // Preserve legacy tabs while exposing project-originated resource requests.
  const activeWorkspace =
    safeTab === "scope" || safeTab === "milestones" || safeTab === "wbs" || safeTab === "planning"
      ? "wbs"
      : safeTab === "billing" || safeTab === "approval" || safeTab === "claims_queue"
      ? "billing"
      : safeTab === "documents" || safeTab === "report"
      ? "documents"
      : safeTab === "costs" || safeTab === "subcontracts"
      ? "costs"
      : safeTab === "personnel" || safeTab === "field" || safeTab === "execution"
      ? "personnel"
      : ["overview", "timeline", "requisitions", "controls"].includes(safeTab)
      ? safeTab
      : "overview";

  const apiWorkspace =
    safeTab === "subcontracts"
      ? "costs"
      : safeTab === "field" || safeTab === "execution"
      ? "personnel"
      : safeTab === "planning"
      ? "wbs"
      : safeTab === "claims_queue"
      ? "billing"
      : safeTab;

  const wbsSubTab = safeTab === "planning" ? "planning" : safeTab === "scope" ? "scope" : "milestones";
  const costsSubTab = safeTab === "subcontracts" ? "subcontracts" : "costs";
  const personnelSubTab = safeTab === "execution" ? "execution" : safeTab === "field" ? "field" : "personnel";
  const billingSubTab = safeTab === "claims_queue" ? "claims_queue" : safeTab === "approval" ? "approval" : "billing";
  const docsSubTab = safeTab === "report" ? "report" : "documents";

  const setActiveTab = (tab: string) => {
    setHistoryPage(1);
    navigate(`/projects/${id}?tab=${tab}`);
  };

  const fetchProject = async (signal?: AbortSignal) => {
    if (!id) return;
    const gen = ++fetchGenRef.current;
    const isSameProject = loadedProjectIdRef.current === id;
    if (isSameProject) setTabRefreshing(true);
    else setLoading(true);
    try {
      const res = await axios.get(`/api/projects/${id}`, {
        params: { workspace: apiWorkspace, page: historyPage },
        signal,
      });
      if (gen !== fetchGenRef.current) return;
      loadedProjectIdRef.current = id;
      setProject(res.data);
      setError(null);
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === "CanceledError" || gen !== fetchGenRef.current) return;
      setError(err.response?.data?.error || "Failed to load project details.");
    } finally {
      if (gen === fetchGenRef.current) {
        setLoading(false);
        setTabRefreshing(false);
      }
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchProject(controller.signal);
    return () => controller.abort();
  }, [id, safeTab, historyPage]);

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex flex-col items-center justify-center p-12">
        <RefreshCw className="animate-spin text-brand-purple mb-3" size={28} />
        <span className="text-slate-600 font-bold text-xs">Loading Project Controls & WBS...</span>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="w-full space-y-6 animate-fade-in">
        <PageBreadcrumb items={[{ label: "Operations & Projects" }, { label: "Projects Control", href: "/projects" }, { label: "Not Found" }]} />
        <EmptyState
          title="Project Not Found"
          description={error || "The requested project record could not be found or has been archived."}
          icon={HardHat}
          action={
            <ActionButton
              icon={ArrowLeft}
              variant="primary"
              onClick={() => navigate("/projects")}
            >
              Back to Projects
            </ActionButton>
          }
        />
      </div>
    );
  }

  // Count pending gate sign-offs (stages + IPCs + variation orders) for Workspace 4 badge
  const pendingStageCount = (project.milestones || []).reduce((acc: number, m: any) => {
    return acc + (m.stages || []).filter((s: any) => Number(s.progress || 0) > Number(s.approvedProgress || 0)).length;
  }, 0);
  const pendingBillingCount = project.pendingBillingCount??(project.invoiceRequests || []).filter((r: any) => r.status === "PENDING").length;
  const pendingVoCount = project.pendingVariationCount??(project.amendments || []).filter((a: any) => a.status === "PENDING").length;
  const totalPendingApprovals = pendingStageCount + pendingBillingCount + pendingVoCount;

  const workspaces = [
    { id: "overview", label: tr("Overview & Resources", "نظرة عامة والموارد"), icon: <HardHat size={15} /> },
    { id: "wbs", label: tr("Plan & WBS", "الخطة وهيكل العمل"), icon: <List size={15} /> },
    { id: "requisitions", label: tr("Resource Requisitions", "طلبات الموارد"), icon: <Truck size={15} /> },
    { id: "personnel", label: tr("Personnel & Timesheets", "الكوادر وساعات العمل"), icon: <Clock size={15} /> },
    { id: "costs", label: tr("Cost & Forecast", "التكاليف والتوقعات"), icon: <DollarSign size={15} /> },
    { id: "billing", label: tr("Claims & Changes", "المطالبات والتغييرات"), icon: <FileText size={15} />, badge: totalPendingApprovals },
    { id: "controls", label: tr("Actions & Governance", "الإجراءات والحوكمة"), icon: <Clock size={15} /> },
    { id: "documents", label: tr("Documents & Dossier", "المستندات والملف"), icon: <FolderOpen size={15} /> },
    { id: "timeline", label: tr("Audit History", "سجل التدقيق"), icon: <Clock size={15} /> },
  ];

  const mapProjectStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch (status) {
      case "ACTIVE":
      case "IN_PROGRESS":
        return "success";
      case "COMPLETED":
        return "info";
      case "ON_HOLD":
        return "error";
      case "CLOSING":
        return "purple";
      case "NOT_STARTED":
      case "PLANNING":
        return "warning";
      default:
        return "neutral";
    }
  };

  const progressPercent = Math.min(100, Math.max(0, Number(project.progress) || 0));

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="w-full space-y-6 animate-fade-in">
      {/* Top Breadcrumb & Actions Bar */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: tr("Operations & Projects", "العمليات والمشاريع") },
              { label: tr("Projects Control", "إدارة المشاريع"), href: "/projects" },
              { label: project.code || tr("Project Detail", "تفاصيل المشروع") },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5 mt-1.5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 flex flex-wrap items-center gap-2">
              <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg text-xs sm:text-sm font-semibold">
                {project.code || "PRJ-TBD"}
              </span>
              <span>{project.title}</span>
            </h1>
            <StatusBadge
              status={project.status || "PLANNING"}
              variant={mapProjectStatusVariant(project.status)}
            />
            {project.billingModel && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                {BILLING_MODEL_LABELS[project.billingModel] || project.billingModel}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {project.description || tr("Project work breakdown structure (WBS), physical milestones, cost attribution, and invoicing.", "هيكل تجزئة الأعمال (WBS)، والمراحل التنفيذية، وضبط التكاليف، والفوترة.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate("/projects")}
          >
            {tr("All Projects", "جميع المشاريع")}
          </ActionButton>
          {canEditProject && (
            <ActionButton
              icon={Edit}
              variant="outline"
              onClick={() => navigate(`/projects/${project.id}/edit`)}
            >
              {tr("Edit Project", "تعديل المشروع")}
            </ActionButton>
          )}
          {canCreateBilling && (
            <ActionButton
              icon={FileText}
              variant="primary"
              onClick={() => setActiveTab("billing")}
            >
              {tr("Billing Request", "طلب مستخلص")}
            </ActionButton>
          )}
        </div>
      </div>

      {/* Unified ISO 21502 / PMI / FIDIC Project Lifecycle Stage-Gate Ribbon */}
      <ProjectLifecycleRibbon
        project={project}
        activeWorkspace={activeWorkspace}
        onNavigateTab={setActiveTab}
      />

      {/* Project Meta Summary Header Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Physical Progress */}
        <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">{tr("Physical Progress", "الإنجاز الفعلي")}</span>
              <Activity size={15} className="text-brand-purple" />
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span className="text-2xl font-semibold tabular-nums text-brand-purple">{progressPercent}%</span>
              <span className="text-[11px] text-slate-500 font-medium">{tr("WBS Completion", "اكتمال هيكل العمل")}</span>
            </div>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-2 mt-3 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progressPercent >= 100
                  ? "bg-emerald-500"
                  : progressPercent >= 60
                  ? "bg-brand-purple"
                  : progressPercent >= 30
                  ? "bg-blue-500"
                  : "bg-amber-500"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Contract Commitment Value */}
        <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">{tr("Contract Commitment", "قيمة العقد المعتمدة")}</span>
              <DollarSign size={15} className="text-emerald-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span className="text-2xl font-semibold tabular-nums text-emerald-700 font-mono">
                {isFinancialMasked || project.contractValue === null || project.contractValue === undefined
                  ? "***"
                  : `SAR ${Number(project.contractValue).toLocaleString()}`}
              </span>
            </div>
          </div>
          <span className="text-[11px] text-slate-500 mt-2 block">
            {project.contract ? `${tr("Linked Contract:", "العقد المرتبط:")} ${project.contract.code}` : tr("Direct operational delivery", "تنفيذ تشغيلي مباشر")}
          </span>
        </div>

        {/* Internal Estimated Budget */}
        <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">{tr("Estimated Cost (BAC)", "التكلفة التقديرية (BAC)")}</span>
              <TrendingUp size={15} className="text-blue-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span className="text-2xl font-semibold tabular-nums text-slate-900 font-mono">
                {isFinancialMasked || project.estimatedCost === null || project.estimatedCost === undefined
                  ? "***"
                  : `SAR ${Number(project.estimatedCost).toLocaleString()}`}
              </span>
            </div>
          </div>
          <span className="text-[11px] text-slate-500 mt-2 block">
            {tr("Labor, equipment & subcontractor allocations", "مخصصات العمالة والمعدات ومقاولي الباطن")}
          </span>
        </div>

        {/* Key Operational Authority & Lead */}
        <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">{tr("Project Leadership", "قيادة المشروع")}</span>
              <HardHat size={15} className="text-amber-600" />
            </div>
            <div className="mt-1.5">
              <span className="text-sm font-semibold text-slate-900 block truncate">
                {project.projectManager || tr("Unassigned PM", "بدون مدير مشروع")}
              </span>
              <span className="text-xs text-slate-500 block truncate mt-0.5">
                {tr("Site:", "الموقع:")} {project.site || project.location || tr("Industrial Site", "موقع صناعي")}
              </span>
            </div>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 flex items-center gap-1">
            <Calendar size={12} />
            <span>{tr("Target End:", "تاريخ الانتهاء:")} {formatSafe(project.targetEndDate, "MMM d, yyyy") || tr("Open-ended", "مفتوح")}</span>
          </div>
        </div>
      </div>

      {/* Consolidated Workspace Navigation Bar & Contextual Sub-Switchers */}
      <div className="space-y-4">
        <div className="bg-slate-100/90 border border-slate-200/80 p-1.5 rounded-xl">
          <div className="flex flex-wrap items-center gap-1">
            {workspaces.map((ws) => {
              const isActive = activeWorkspace === ws.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => setActiveTab(ws.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                  }`}
                >
                  {ws.icon}
                  <span>{ws.label}</span>
                  {typeof ws.badge === "number" && ws.badge > 0 && (
                    <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
                      isActive ? "bg-indigo-50 text-brand-purple" : "bg-amber-100 text-amber-800"
                    }`}>
                      {ws.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Contextual Sub-Switcher for Workspace 2 (WBS, BOQ & Schedule) */}
        {activeWorkspace === "wbs" && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">{tr("WBS View:", "عرض الهيكل:")}</span>
            <button
              type="button"
              onClick={() => setActiveTab("milestones")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                wbsSubTab === "milestones" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Milestones & Stage Gates", "المراحل وبوابات الإنجاز")} ({project._count?.milestones??project.milestones?.length??0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("planning")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                wbsSubTab === "planning" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Plan, CPM & Full-Page Gantt", "الجدول الزمني والشبكة وجانت")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("scope")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                wbsSubTab === "scope" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Commercial BOQ & Scope", "جدول الكميات والنطاق")} ({(project._count?.boqItems ?? project.boqItems?.length ?? 0) + (project._count?.scopes ?? project.scopes?.length ?? 0)})
            </button>
          </div>
        )}

        {/* Contextual Sub-Switcher for Workspace 4 (IPC Billing & Approvals) */}
        {activeWorkspace === "billing" && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">{tr("Billing & Gates:", "الفوترة والاعتماد:")}</span>
            <button
              type="button"
              onClick={() => setActiveTab("billing")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                billingSubTab === "billing" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("FIDIC IPC & Claims", "مستخلصات FIDIC والمطالبات")} ({project._count?.invoiceRequests??project.invoiceRequests?.length??0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("claims_queue")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                billingSubTab === "claims_queue" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Invoice-Ready Queue & Closeout", "طابور الفوترة والإغلاق")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("approval")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                billingSubTab === "approval" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Gate Sign-Off Queue", "قائمة الاعتمادات المعلقة")} ({totalPendingApprovals})
            </button>
          </div>
        )}

        {/* Contextual Sub-Switcher for Workspace 5 (Documents & PDF Dossier) */}
        {activeWorkspace === "documents" && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">{tr("Dossier:", "الملف:")}</span>
            <button
              type="button"
              onClick={() => setActiveTab("documents")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                docsSubTab === "documents" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Technical Documents", "المستندات الفنية")} ({project._count?.documents ?? project.documents?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("report")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                docsSubTab === "report" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Official PDF Reports", "التقارير الرسمية PDF")}
            </button>
          </div>
        )}

        {/* Contextual Sub-Switcher for Cost Control, Subcontracts & IFRS 15 WIP */}
        {activeWorkspace === "costs" && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">{tr("Cost View:", "عرض التكاليف:")}</span>
            <button
              type="button"
              onClick={() => setActiveTab("costs")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                costsSubTab === "costs" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("4-Col Cost Ledger & VOs", "دفتر التكاليف وأوامر التغيير")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("subcontracts")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                costsSubTab === "subcontracts" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Subcontracts & IFRS 15 WIP", "مقاولو الباطن والأعمال تحت التنفيذ")}
            </button>
          </div>
        )}

        {/* Contextual Sub-Switcher for Personnel, Daily Site Reports, RFIs, Snags & DLP */}
        {activeWorkspace === "personnel" && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">{tr("Site Ops:", "العمليات الميدانية:")}</span>
            <button
              type="button"
              onClick={() => setActiveTab("personnel")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                personnelSubTab === "personnel" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Roster & Timesheets", "الكوادر وساعات العمل")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("execution")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                personnelSubTab === "execution" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Daily Progress, Readiness & Delays", "التقدم اليومي والجاهزية والتأخيرات")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("field")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                personnelSubTab === "field" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Daily Reports, RFIs, Snags & PAC/FAC", "التقارير اليومية وRFIs والملاحظات وPAC/FAC")}
            </button>
          </div>
        )}

        {/* Active Workspace Pane */}
        <div className="min-w-0 relative space-y-6">
          {tabRefreshing && (
            <div className="flex items-center gap-2 text-xs font-semibold text-brand-purple bg-indigo-50/80 border border-indigo-100 px-3 py-1.5 rounded-lg w-fit">
              <RefreshCw size={13} className="animate-spin" />
              <span>Refreshing workspace data...</span>
            </div>
          )}
          <Suspense fallback={<TabFallback />}>
            {activeWorkspace === "controls" && <ProjectControlsWorkspace key={project.id} project={project} role={role} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "personnel" && personnelSubTab === "personnel" && <ProjectPersonnelTimesheets key={project.id} project={project} role={role} />}
            {activeWorkspace === "personnel" && personnelSubTab === "execution" && <ExecutionReadinessTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "personnel" && personnelSubTab === "field" && <FieldOpsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "requisitions" && <ProjectResourceRequests key={project.id} project={project} role={role} />}
            {activeWorkspace === "overview" && <><OverviewTab project={project} />{["Admin","System Admin","MD / Executive Director"].includes(role) && <ProjectAccess projectId={project.id} />}</>}
            {activeWorkspace === "wbs" && wbsSubTab === "planning" && <PlanningGanttTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "wbs" && wbsSubTab === "milestones" && <MilestonesTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "wbs" && wbsSubTab === "scope" && <ScopeTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "costs" && costsSubTab === "costs" && <CostsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "costs" && costsSubTab === "subcontracts" && <SubcontractsAndWipPanel project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "billing" && <BillingTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "claims_queue" && <ClaimsQueueCloseoutPanel project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "approval" && <ApprovalTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "documents" && docsSubTab === "documents" && <DocumentsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "documents" && docsSubTab === "report" && <ReportTab project={project} />}
            {activeWorkspace === "timeline" && <TimelineTab project={project} />}
          </Suspense>
          {project._pagination?.total>50&&<nav aria-label="Project history pages" className="flex flex-wrap gap-3 items-center mt-5"><ActionButton disabled={historyPage===1} onClick={()=>setHistoryPage(p=>p-1)}>Previous records</ActionButton><span className="text-xs font-medium text-slate-600">{historyPage} / {Math.ceil(project._pagination.total/50)}</span><ActionButton disabled={historyPage*50>=project._pagination.total} onClick={()=>setHistoryPage(p=>p+1)}>Next records</ActionButton></nav>}
        </div>
      </div>
    </div>
  );
}
