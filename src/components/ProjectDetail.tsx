import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  HardHat,
  Truck,
  FileText,
  List,
  DollarSign,
  Clock,
  RefreshCw,
  Edit,
  FolderOpen,
} from "lucide-react";
import axios from "axios";
import { dateLabel } from "./projects/portfolio";
import "./projects/portfolio.css";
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

const getRole = () => sessionRoleValue() || "Viewer";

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
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const fetchGenRef = useRef(0);
  const loadedProjectIdRef = useRef<string | null>(null);

  const queryParams = new URLSearchParams(location.search);
  const rawParam = queryParams.get("tab") || "overview";
  const safeTab = VALID_WORKSPACES.has(rawParam) ? rawParam : "overview";

  // Preserve legacy tabs while organizing execution alongside WBS/schedule.
  const activeWorkspace =
    safeTab === "scope" || safeTab === "milestones" || safeTab === "wbs" || safeTab === "planning" || safeTab === "execution"
      ? "wbs"
      : safeTab === "billing" || safeTab === "approval" || safeTab === "claims_queue"
      ? "billing"
      : safeTab === "documents" || safeTab === "report"
      ? "documents"
      : safeTab === "costs" || safeTab === "subcontracts"
      ? "costs"
      : safeTab === "personnel" || safeTab === "field"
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

  const wbsSubTab =
    safeTab === "planning"
      ? "planning"
      : safeTab === "execution"
      ? "execution"
      : safeTab === "scope"
      ? "scope"
      : "milestones";
  const costsSubTab = safeTab === "subcontracts" ? "subcontracts" : "costs";
  const personnelSubTab = safeTab === "field" ? "field" : "personnel";
  const billingSubTab = safeTab === "claims_queue" ? "claims_queue" : safeTab === "approval" ? "approval" : "billing";
  const docsSubTab = safeTab === "report" ? "report" : "documents";

  const setActiveTab = (tab: string) => {
    setHistoryPage(1);
    navigate(`/projects/${id}?tab=${tab}`,{state:location.state});
  };

  const workspaceKey = JSON.stringify([id,apiWorkspace,historyPage]);
  const [loadedWorkspace,setLoadedWorkspace] = useState("");
  const currentWorkspace = useRef(workspaceKey);
  const fetchProject = async (signal?: AbortSignal) => {
    if (!id || currentWorkspace.current !== workspaceKey) return;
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
      setLoadedWorkspace(workspaceKey);
      setProject(res.data);
      setError(null);
      setErrorStatus(null);
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === "CanceledError" || gen !== fetchGenRef.current) return;
      setErrorStatus(err.response?.status ?? null);
      setError(err.response?.data?.error || "Failed to load project details.");
    } finally {
      if (gen === fetchGenRef.current) {
        setLoading(false);
        setTabRefreshing(false);
      }
    }
  };

  useEffect(() => {
    currentWorkspace.current = workspaceKey;
    const controller = new AbortController();
    fetchProject(controller.signal);
    return () => controller.abort();
  }, [id, safeTab, historyPage]);

  if (loading || (project && project.id !== id && !error)) {
    return (
      <div className="w-full min-h-[400px] flex flex-col items-center justify-center p-12">
        <RefreshCw className="animate-spin text-brand-purple mb-3" size={28} />
        <span className="text-slate-600 font-bold text-xs">Loading Project Controls & WBS...</span>
      </div>
    );
  }

  const hasProject = !!project && project.id === id;
  if (!hasProject) {
    const notFound = errorStatus === 404 || (!error && !project);
    return (
      <div className="w-full space-y-6 animate-fade-in">
        <PageBreadcrumb items={[{ label: "Operations & Projects" }, { label: "Projects Control", href: "/projects" }, { label: notFound ? "Not Found" : "Error" }]} />
        {notFound ? (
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
        ) : (
          <EmptyState
            title="Unable to load project"
            description={error || "Something went wrong while loading this project."}
            icon={HardHat}
            action={
              <div className="flex flex-wrap gap-2 justify-center">
                <ActionButton icon={RefreshCw} variant="primary" onClick={() => fetchProject()}>
                  Retry
                </ActionButton>
                <ActionButton icon={ArrowLeft} onClick={() => navigate("/projects")}>
                  Back to Projects
                </ActionButton>
              </div>
            }
          />
        )}
      </div>
    );
  }

  // Count pending gate sign-offs (stages + IPCs + variation orders) for Workspace 4 badge
  const pendingStageCount = project.pendingStageCount ?? (project.milestones || []).reduce((acc: number, m: any) => {
    return acc + (m.stages || []).filter((s: any) => Number(s.progress || 0) > Number(s.approvedProgress || 0)).length;
  }, 0);
  const pendingBillingCount = project.pendingBillingCount??(project.invoiceRequests || []).filter((r: any) => r.status === "PENDING").length;
  const pendingVoCount = project.pendingVariationCount??(project.amendments || []).filter((a: any) => a.status === "PENDING").length;
  const totalPendingApprovals = pendingStageCount + pendingBillingCount + pendingVoCount;

  const workspaces = [
    { id: "overview", label: tr("Overview & Resources", "نظرة عامة والموارد"), icon: <HardHat size={15} /> },
    { id: "wbs", label: tr("Plan, WBS & Execution", "الخطة والجدول والتنفيذ"), icon: <List size={15} /> },
    { id: "requisitions", label: tr("Resource Requisitions", "طلبات الموارد"), icon: <Truck size={15} /> },
    { id: "personnel", label: tr("Site Roster & Field Ops", "الكوادر وعمليات الموقع"), icon: <Clock size={15} /> },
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
      case "PLANNED":
      case "PLANNING":
        return "warning";
      default:
        return "neutral";
    }
  };

  const progressPercent = Math.min(100, Math.max(0, Number(project.progress) || 0));

  const closed = ["ARCHIVED","COMPLETED","CANCELLED","CLOSED"].includes(project.status);
  const plan = ["PLANNED","DRAFT","PLANNING","NOT_STARTED"].includes(project.status);
  const groups = [
    {label:tr("Project","المشروع"), ids:["overview","wbs"]},
    {label:tr("Site delivery","تنفيذ الموقع"), ids:["personnel","requisitions"]},
    {label:tr("Commercial","الإدارة التجارية"), ids:["costs","billing"]},
    {label:tr("Governance","الحوكمة"), ids:["controls","documents","timeline"]}
  ];
  const amount = (value:number|null) => value==null ? "—" : Number(value).toLocaleString(isRtl?"ar-SA":"en-US",{maximumFractionDigits:2});
  const from = (location.state as {portfolio?:string}|null)?.portfolio;
  const back = from && /^\/projects(?:\/list)?(?:\?|$)/.test(from) ? from : "/projects";
  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="pm-project w-full min-w-0 space-y-4">
      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label={tr("Dismiss", "إغلاق")} className="cursor-pointer text-rose-700 hover:text-rose-900">×</button>
        </div>
      )}
      <header className="pm-split">
        <div className="min-w-0 flex-1 basis-80">
          <button type="button" onClick={()=>navigate(back)} className="flex items-center gap-2 text-xs font-semibold text-brand-purple cursor-pointer">
            <ArrowLeft size={14} className="rtl:rotate-180"/>{tr("All Projects","جميع المشاريع")}
          </button>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="font-mono text-xs text-slate-600">{project.code}</span>
            <StatusBadge status={project.status} variant={mapProjectStatusVariant(project.status)}/>
            {project.contract?.code && <span className="text-xs text-slate-500">{project.contract.code}</span>}
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight mt-1 break-words">{project.title}</h1>
          <p className="text-sm text-slate-600 mt-1">{[project.client?.name||project.contract?.client?.name,project.site||project.location,BILLING_MODEL_LABELS[project.billingModel]].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="pm-tools">
          {canEditProject && !closed && <ActionButton icon={Edit} variant="outline" onClick={()=>navigate("/projects/"+project.id+"/edit")}>{tr("Edit Project","تعديل المشروع")}</ActionButton>}
          {plan && canEditProject && !isFinancialMasked ? <ActionButton icon={List} variant="primary" onClick={()=>setActiveTab("controls")}>{tr("Baseline & review","الخطة والاعتماد")}</ActionButton>
            : !plan && !closed && canCreateBilling && <ActionButton icon={FileText} variant="primary" onClick={()=>setActiveTab("billing")}>{tr("Billing Request","طلب مستخلص")}</ActionButton>}
        </div>
      </header>
      <dl className="pm-facts">
        <div><dt>{tr("Project manager","مدير المشروع")}</dt><dd>{project.projectManager||tr("Unassigned","غير مسند")}</dd></div>
        <div><dt>{tr("Target finish","الانتهاء المستهدف")}</dt><dd>{dateLabel(project.targetEndDate,isRtl)}</dd></div>
        <div><dt>{tr("Physical progress","الإنجاز الفعلي")}</dt><dd>{progressPercent}%<progress aria-label={tr("Physical progress","الإنجاز الفعلي")} max={100} value={progressPercent}/></dd></div>
        {isFinancialMasked ? <div><dt>{tr("Start date","تاريخ البدء")}</dt><dd>{dateLabel(project.startDate,isRtl)}</dd></div>
          : <div><dt>{tr("Actual / budget · SAR","الفعلي والميزانية · ر.س")}</dt><dd>{amount(project.actualCost)} / {amount(project.estimatedCost)}</dd></div>}
      </dl>
      <nav className="pm-nav" aria-label={tr("Project workspaces","مساحات المشروع")}>
        {groups.map(group=><section key={group.label}><h2>{group.label}</h2>
          {group.ids.map(key=>{
            const ws=workspaces.find(w=>w.id===key)!;
            return <button key={key} type="button" aria-current={activeWorkspace===key?"page":undefined} onClick={()=>setActiveTab(key)}>
              {ws.icon}<span>{ws.label}</span>{!!ws.badge&&<b>{ws.badge}</b>}
            </button>;
          })}
        </section>)}
      </nav>
      {activeWorkspace==="overview" && <>
        {project.description && <p className="text-sm text-slate-600 whitespace-pre-wrap break-words">{project.description}</p>}
        <ProjectLifecycleRibbon key={project.id} project={project} activeWorkspace={activeWorkspace} onNavigateTab={setActiveTab}/>
      </>}
      <div className="space-y-4">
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
              {tr("Schedule & critical path", "الجدول الزمني والشبكة وجانت")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("execution")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                wbsSubTab === "execution" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Daily Progress, Readiness & Delays", "التقدم اليومي والجاهزية والتأخيرات")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("scope")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                wbsSubTab === "scope" ? "bg-indigo-50 text-brand-purple border border-indigo-200" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tr("Scope & bill of quantities", "جدول الكميات والنطاق")} ({(project._count?.boqItems ?? project.boqItems?.length ?? 0) + (project._count?.scopes ?? project.scopes?.length ?? 0)})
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
              {tr("Cost ledger & variations", "دفتر التكاليف وأوامر التغيير")}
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
          {loadedWorkspace !== workspaceKey ? <TabFallback /> : <Suspense fallback={<TabFallback />}>
            {activeWorkspace === "controls" && <ProjectControlsWorkspace key={project.id} project={project} role={role} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "personnel" && personnelSubTab === "personnel" && <ProjectPersonnelTimesheets key={project.id} project={project} role={role} />}
            {activeWorkspace === "personnel" && personnelSubTab === "field" && <FieldOpsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "requisitions" && <ProjectResourceRequests key={project.id} project={project} role={role} />}
            {activeWorkspace === "overview" && <><OverviewTab project={project} />{["Admin","System Admin","MD / Executive Director"].includes(role) && <ProjectAccess projectId={project.id} />}</>}
            {activeWorkspace === "wbs" && wbsSubTab === "planning" && <PlanningGanttTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "wbs" && wbsSubTab === "execution" && <ExecutionReadinessTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "wbs" && wbsSubTab === "milestones" && <MilestonesTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "wbs" && wbsSubTab === "scope" && <ScopeTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "costs" && costsSubTab === "costs" && <CostsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "costs" && costsSubTab === "subcontracts" && <SubcontractsAndWipPanel project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "billing" && <BillingTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "claims_queue" && <ClaimsQueueCloseoutPanel key={project.id+role} role={role} project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "billing" && billingSubTab === "approval" && <ApprovalTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "documents" && docsSubTab === "documents" && <DocumentsTab project={project} onUpdate={() => fetchProject()} />}
            {activeWorkspace === "documents" && docsSubTab === "report" && <ReportTab project={project} />}
            {activeWorkspace === "timeline" && <TimelineTab project={project} />}
          </Suspense>}
          {loadedWorkspace === workspaceKey && project._pagination?.total>50&&<nav aria-label="Project history pages" className="flex flex-wrap gap-3 items-center mt-5"><ActionButton disabled={historyPage===1} onClick={()=>setHistoryPage(p=>p-1)}>Previous records</ActionButton><span className="text-xs font-medium text-slate-600">{historyPage} / {Math.ceil(project._pagination.total/50)}</span><ActionButton disabled={historyPage*50>=project._pagination.total} onClick={()=>setHistoryPage(p=>p+1)}>Next records</ActionButton></nav>}
        </div>
      </div>
    </div>
  );
}
