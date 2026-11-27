import { useState, useEffect } from "react";
import { useParams, Link, useLocation, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, 
  HardHat, 
  FileText, 
  List, 
  DollarSign, 
  Activity, 
  Settings, 
  Clock, 
  RefreshCw, 
  FileArchive,
  Building2,
  Calendar,
  Briefcase,
  AlertTriangle,
  Edit,
  ExternalLink,
  ChevronRight,
  TrendingUp,
  FolderOpen
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep, 
  StatusBadge, 
  EmptyState, 
  ActionButton 
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

import OverviewTab from "./projects/tabs/OverviewTab";
import ScopeTab from "./projects/tabs/ScopeTab";
import MilestonesTab from "./projects/tabs/MilestonesTab";
import CostsTab from "./projects/tabs/CostsTab";
import BillingTab from "./projects/tabs/BillingTab";
import ApprovalTab from "./projects/tabs/ApprovalTab";
import ReportTab from "./projects/tabs/ReportTab";
import DocumentsTab from "./projects/tabs/DocumentsTab";
import TimelineTab from "./projects/tabs/TimelineTab";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

export default function ProjectDetail({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const role = propRole || getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [project, setProject] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const queryParams = new URLSearchParams(location.search);
  const activeTab = queryParams.get("tab") || "overview";
  const setActiveTab = (tab: string) => navigate(`/projects/${id}?tab=${tab}`);

  const fetchProject = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`/api/projects/${id}`);
      setProject(res.data);
      setError(null);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load project details.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) fetchProject();
  }, [id]);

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

  const tabs = [
    { id: "overview", label: "Overview", icon: <HardHat size={15} /> },
    { id: "scope", label: "Scope & WBS", icon: <List size={15} /> },
    { id: "milestones", label: "Milestones", icon: <Activity size={15} /> },
    { id: "costs", label: "Cost Control", icon: <DollarSign size={15} /> },
    { id: "billing", label: "Billing & Requests", icon: <FileText size={15} /> },
    { id: "approval", label: "Approvals", icon: <Settings size={15} /> },
    { id: "report", label: "Reports & Dossier", icon: <FileArchive size={15} /> },
    { id: "documents", label: "Documents", icon: <FolderOpen size={15} /> },
    { id: "timeline", label: "Timeline & Audit", icon: <Clock size={15} /> },
  ];

  // 6-step project execution stepper synchronized with active tab
  const projectExecutionSteps: WorkflowStep[] = [
    {
      id: "overview",
      stepNumber: 1,
      label: "Project Initiation & Overview",
      title: "Project Initiation & Overview",
      subtitle: "Charter & Project Baseline",
      description: "Charter & Project Baseline",
      onClick: () => setActiveTab("overview"),
      state: activeTab === "overview" ? "current" : "completed",
    },
    {
      id: "scope",
      stepNumber: 2,
      label: "Scope of Work & Deliverables",
      title: "Scope of Work & Deliverables",
      subtitle: "WBS Work Packages",
      description: "WBS Work Packages",
      onClick: () => setActiveTab("scope"),
      state: activeTab === "scope" ? "current" : (project.scopes?.length > 0 ? "completed" : "upcoming"),
    },
    {
      id: "milestones",
      stepNumber: 3,
      label: "Milestones & Stage Gates",
      title: "Milestones & Stage Gates",
      subtitle: "Deliverables & KPI Tracking",
      description: "Deliverables & KPI Tracking",
      onClick: () => setActiveTab("milestones"),
      state: activeTab === "milestones" ? "current" : (project.milestones?.length > 0 ? "completed" : "upcoming"),
    },
    {
      id: "costs",
      stepNumber: 4,
      label: "Cost Control & Variance",
      title: "Cost Control & Variance",
      subtitle: "Budgets & Actual Margin",
      description: "Budgets & Actual Margin",
      onClick: () => setActiveTab("costs"),
      state: activeTab === "costs" ? "current" : (project.costs?.length > 0 ? "completed" : "upcoming"),
    },
    {
      id: "billing",
      stepNumber: 5,
      label: "Progress & Billing Approval",
      title: "Progress & Billing Approval",
      subtitle: "Engineer Sign-off & Claims",
      description: "Engineer Sign-off & Claims",
      onClick: () => setActiveTab("billing"),
      state: ["billing", "approval"].includes(activeTab) ? "current" : (project.invoiceRequests?.length > 0 ? "completed" : "upcoming"),
    },
    {
      id: "invoicing",
      stepNumber: 6,
      label: "Invoicing & Final Handover",
      title: "Invoicing & Final Handover",
      subtitle: "ZATCA Tax Clearances & PAC",
      description: "ZATCA Tax Clearances & PAC",
      href: "/finance",
      state: ["report", "documents"].includes(activeTab) ? "current" : "upcoming",
    },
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
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Breadcrumb & Actions Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb
            items={[
              { label: "Operations & Projects" },
              { label: "Projects Control", href: "/projects" },
              { label: project.code || "Project Detail" },
            ]}
          />
          <div className="flex items-center gap-3 mt-1.5">
            <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2">
              <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg text-sm">
                {project.code || "PRJ-TBD"}
              </span>
              <span>{project.title}</span>
            </h1>
            <StatusBadge
              status={project.status || "PLANNING"}
              variant={mapProjectStatusVariant(project.status)}
            />
          </div>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            {project.description || "Project work breakdown structure (WBS), physical milestones, cost attribution, and invoicing."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate("/projects")}
          >
            All Projects
          </ActionButton>
          <ActionButton
            icon={Edit}
            variant="secondary"
            onClick={() => navigate(`/projects/${project.id}/edit`)}
          >
            Edit Project
          </ActionButton>
          <ActionButton
            icon={FileText}
            variant="primary"
            onClick={() => setActiveTab("billing")}
          >
            Billing Request
          </ActionButton>
        </div>
      </div>

      {/* Synchronized 6-Step Workflow Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Project Operations Execution Lifecycle
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              Interactive Stage Control
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Active Tab: <span className="text-brand-purple uppercase font-bold">{activeTab}</span>
          </span>
        </div>
        <WorkflowStepper steps={projectExecutionSteps} />
      </div>

      {/* Project Meta Summary Header Card */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Physical Progress */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Physical Progress</span>
              <Activity size={14} className="text-indigo-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-brand-purple">{progressPercent}%</span>
              <span className="text-[10px] text-slate-500 font-semibold">WBS Completion</span>
            </div>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-2 mt-3 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progressPercent >= 100
                  ? "bg-emerald-500"
                  : progressPercent >= 60
                  ? "bg-indigo-600"
                  : progressPercent >= 30
                  ? "bg-blue-500"
                  : "bg-amber-500"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Contract Commitment Value */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Contract Commitment</span>
              <DollarSign size={14} className="text-emerald-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-emerald-600 font-mono">
                {isFinancialMasked || project.contractValue === null || project.contractValue === undefined
                  ? "***"
                  : `SAR ${Number(project.contractValue).toLocaleString()}`}
              </span>
            </div>
          </div>
          <span className="text-[10px] text-slate-400 mt-2 block">
            {project.contract ? `Linked Contract: ${project.contract.code}` : "Direct operational delivery"}
          </span>
        </div>

        {/* Internal Estimated Budget */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Estimated Cost</span>
              <TrendingUp size={14} className="text-blue-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-slate-800 font-mono">
                {isFinancialMasked || project.estimatedCost === null || project.estimatedCost === undefined
                  ? "***"
                  : `SAR ${Number(project.estimatedCost).toLocaleString()}`}
              </span>
            </div>
          </div>
          <span className="text-[10px] text-slate-400 mt-2 block">
            Labor, equipment & subcontractor allocations
          </span>
        </div>

        {/* Key Operational Authority & Lead */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Project Leadership</span>
              <HardHat size={14} className="text-amber-600" />
            </div>
            <div className="mt-1">
              <span className="text-sm font-bold text-slate-900 block truncate">
                {project.projectManager || "Unassigned PM"}
              </span>
              <span className="text-[10px] text-slate-500 font-semibold block truncate">
                Site: {project.site || project.location || "Industrial Site"}
              </span>
            </div>
          </div>
          <div className="text-[10px] text-slate-400 mt-2 flex items-center gap-1">
            <Calendar size={11} />
            <span>Target End: {formatSafe(project.targetEndDate, "MMM d, yyyy") || "Open-ended"}</span>
          </div>
        </div>
      </div>

      {/* Styled 9-Tab Navigation Pills & Active Tab Container */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
        {/* Navigation Bar */}
        <div className="flex overflow-x-auto border-b border-slate-200 bg-slate-50/70 p-2 gap-1.5 scrollbar-thin">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? "bg-brand-purple text-white shadow-xs font-black"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content Panes */}
        <div className="p-6 bg-slate-50/40 min-h-[500px]">
          {activeTab === "overview" && <OverviewTab project={project} />}
          {activeTab === "scope" && <ScopeTab project={project} onUpdate={fetchProject} />}
          {activeTab === "milestones" && <MilestonesTab project={project} onUpdate={fetchProject} />}
          {activeTab === "costs" && <CostsTab project={project} onUpdate={fetchProject} />}
          {activeTab === "billing" && <BillingTab project={project} onUpdate={fetchProject} />}
          {activeTab === "approval" && <ApprovalTab project={project} onUpdate={fetchProject} />}
          {activeTab === "report" && <ReportTab project={project} />}
          {activeTab === "documents" && <DocumentsTab project={project} onUpdate={fetchProject} />}
          {activeTab === "timeline" && <TimelineTab project={project} />}
        </div>
      </div>
    </div>
  );
}
