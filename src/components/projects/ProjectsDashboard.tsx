import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { 
  HardHat, 
  Search, 
  Plus, 
  Building2, 
  Calendar, 
  DollarSign, 
  Activity, 
  AlertTriangle, 
  Clock, 
  ArrowRight, 
  List, 
  FileText, 
  CheckCircle2, 
  RefreshCw,
  ExternalLink,
  Briefcase,
  Download
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination,
  ActionButton
} from "../SharedComponents";
import { shouldMask, hasPermission } from "../../lib/erp-engines";
import { formatSafe } from "../../lib/dateUtils";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function ProjectsDashboard({ role: propRole }: { role?: string } = {}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const role = propRole || getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canCreateProject = hasPermission(role, "projects", "create");
  const canViewFinance = hasPermission(role, "finance", "view");

  const [actions,setActions]=useState<any[]>([]),[actionsUnavailable,setActionsUnavailable]=useState(false);
  const requestGeneration=useRef(0);
  const [totalProjects,setTotalProjects]=useState(0);
  const [projects, setProjects] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Search & Filtering
  const [searchTerm, setSearchTerm] = useState("");
  const activeStatusFilter = searchParams.get("status") || "ALL";

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 12;

  const fetchDashboardData = async () => {
    const generation=++requestGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const [statsRes, projectsRes,actionsRes] = await Promise.all([
        axios.get("/api/projects/dashboard/stats").catch(() => ({ data: null })),
        axios.get("/api/projects", {params:{page:currentPage,pageSize,search:searchTerm.trim(),status:activeStatusFilter}}),
        axios.get("/api/projects/actions").catch(()=>({data:{items:[],unavailable:true}}))
      ]);

      if(generation!==requestGeneration.current)return;
      setTotalProjects(projectsRes.data.total||0);setActions(actionsRes.data.items||[]);setActionsUnavailable(Boolean(actionsRes.data.unavailable));
      if (statsRes.data) {
        setStats(statsRes.data);
      }
      const pData = projectsRes.data?.items ? projectsRes.data.items : (Array.isArray(projectsRes.data) ? projectsRes.data : []);
      setProjects(pData);
    } catch (err: any) {
      if(generation!==requestGeneration.current)return;
      console.error("Error loading project dashboard:", err);
      setError("Failed to load projects portfolio. Please refresh or check connection.");
    } finally {
      if(generation===requestGeneration.current)setLoading(false);
    }
  };

  useEffect(() => {
    const timer=setTimeout(()=>fetchDashboardData(),200);
    return ()=>{clearTimeout(timer);requestGeneration.current++;};
  }, [currentPage,searchTerm,activeStatusFilter]);
  useEffect(()=>{setCurrentPage(1);},[searchTerm,activeStatusFilter]);

  const handleStatusFilterChange = (status: string) => {
    const newParams = new URLSearchParams(searchParams);
    if (status === "ALL") {
      newParams.delete("status");
    } else {
      newParams.set("status", status);
    }
    setSearchParams(newParams);
    setCurrentPage(1);
  };

  // Search and grouped status filtering are server-side across the complete scoped portfolio.
  const filteredProjects=projects;
  // Derived KPI calculations
  const totalActive = useMemo(() => {
    if (stats?.activeProjects !== undefined) return stats.activeProjects;
    return projects.filter(p => p.status === "ACTIVE").length;
  }, [stats, projects]);

  const avgProgress = useMemo(() => {
    if (stats?.averageProgress !== undefined) return Math.round(stats.averageProgress);
    if (!projects.length) return 0;
    const totalProg = projects.reduce((acc, p) => acc + (Number(p.progress) || 0), 0);
    return Math.round(totalProg / projects.length);
  }, [stats, projects]);

  const totalCommittedValue = useMemo(() => {
    if (stats?.overallContractValue !== undefined && stats?.overallContractValue !== null) {
      return stats.overallContractValue;
    }
    return projects.reduce((acc, p) => acc + (Number(p.contractValue) || Number(p.contract?.value) || Number(p.estimatedCost) || 0), 0);
  }, [stats, projects]);

  const pendingMilestonesCount = useMemo(() => {
    if (stats?.atRiskProjects !== undefined) return stats.atRiskProjects;
    return projects.filter(p => p.status === "ON_HOLD" || (Number(p.estimatedCost || 0) > 0 && Number(p.actualCost || 0) > Number(p.estimatedCost || 0))).length;
  }, [stats, projects]);

  const paginatedProjects=projects;
  const statusTabCounts={ALL:stats?.totalProjects||0,PLANNED:stats?.projectsNotStarted||0,ACTIVE:stats?.activeProjects||0,ON_HOLD:stats?.projectsOnHold||0,CLOSING:stats?.projectsClosing||0,COMPLETED:stats?.completedProjects||0};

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

  const exportPortfolioCsv = () => {
    const headers = ["Code", "Title", "Client", "PM", "Billing Model", "Status", "Progress (%)", ...(isFinancialMasked ? [] : ["Contract Value (SAR)", "Budget (SAR)", "Actual Cost (SAR)"])];
    const rows = paginatedProjects.map((p: any) => [
      p.code || "",
      `"${String(p.title || "").replace(/"/g, '""')}"`,
      `"${String(p.client?.name || p.contract?.client?.name || "").replace(/"/g, '""')}"`,
      `"${String(p.projectManager || "").replace(/"/g, '""')}"`,
      p.billingModel || "TIME_AND_MATERIAL",
      p.status || "",
      Number(p.progress || 0),
      ...(isFinancialMasked ? [] : [Number(p.contractValue || 0), Number(p.estimatedCost || 0), Number(p.actualCost || 0)]),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `projects-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {(actions.length>0||actionsUnavailable)&&<section className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-3"><h2 className="text-sm font-semibold text-slate-900">My Project Actions</h2>{actionsUnavailable?<p role="status" className="text-xs text-slate-600">Project actions could not be loaded. Refresh to retry.</p>:<div className="grid md:grid-cols-2 gap-3">{actions.map(action=><Link key={action.id} to={`/projects/${action.project.id}?tab=controls`} className="block border border-brand-border rounded-lg p-3.5 hover:border-brand-purple/40 hover:bg-slate-50/60 transition-colors focus-visible:outline-indigo-600"><strong className="text-xs font-semibold text-slate-900">{action.project.code} · {action.title}</strong><p className="text-xs text-slate-500 mt-0.5">{action.owner} · {action.status.replaceAll('_',' ')}</p><p className="text-xs text-slate-700 mt-1">{action.nextAction}</p>{action.targetDate&&<p className="text-[11px] text-slate-500 mt-1">Required: {action.targetDate}</p>}</Link>)}</div>}</section>}
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Operations & Projects" }, { label: "Projects Control" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <HardHat size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Projects Control & Execution WBS
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Master registry for project work breakdown structures (WBS), physical progress milestones, and cost variance control
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton type="button" icon={Download} variant="outline" onClick={exportPortfolioCsv}>
            Export CSV
          </ActionButton>
          {canViewFinance && (
            <Link
              to="/invoice-requests"
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-brand-border hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg shadow-xs transition-colors"
            >
              <FileText size={14} />
              Billing Claims Console
            </Link>
          )}
          {canCreateProject && (
            <ActionButton
              type="button"
              icon={Plus}
              variant="primary"
              onClick={() => navigate("/projects/new")}
            >
              + New Project
            </ActionButton>
          )}
        </div>
      </div>

      {/* Metric KPI Cards (4-card SummaryCardGrid) */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Active Projects"
          value={totalActive}
          icon={HardHat}
          color="purple"
        />
        <SummaryCard
          title="Average Physical Progress"
          value={`${avgProgress}%`}
          icon={Activity}
          color="blue"
        />
        <SummaryCard
          title="Committed Portfolio Value"
          value={isFinancialMasked ? "***" : `SAR ${Number(totalCommittedValue).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`}
          icon={DollarSign}
          color="green"
        />
        <SummaryCard
          title="Critical Path / Risks"
          value={pendingMilestonesCount}
          icon={AlertTriangle}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Status Filter Tabs */}
      <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Search Bar */}
          <div className="relative flex-1 max-w-md">
            <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search by code, title, client, PM, or location..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full ps-9 pe-4 py-2 bg-slate-50/70 focus:bg-white border border-brand-border rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple transition-all"
            />
          </div>

          {/* Segmented Status Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
            {(["ALL", "PLANNED", "ACTIVE", "ON_HOLD", "CLOSING", "COMPLETED"] as const).map((status) => (
              <button
                key={status}
                onClick={() => handleStatusFilterChange(status)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  activeStatusFilter === status
                    ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>{status === "ALL" ? "All Projects" : status.replace("_", " ")}</span>
                <span className={`text-[11px] px-1.5 py-0.2 rounded-full tabular-nums ${
                  activeStatusFilter === status ? "bg-indigo-50 text-brand-purple" : "bg-slate-200/80 text-slate-600"
                }`}>
                  {statusTabCounts[status] || 0}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Standardized Projects Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="animate-spin text-brand-purple" size={24} />
            <p className="font-semibold text-xs">Loading Project Controls...</p>
          </div>
        ) : error ? (
          <div className="p-12 text-center">
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl max-w-md mx-auto text-rose-700 text-xs font-semibold">
              {error}
            </div>
            <button
              onClick={fetchDashboardData}
              className="mt-4 px-4 py-2 bg-brand-purple text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <EmptyState
            title="No Projects Found"
            description={searchTerm || activeStatusFilter !== "ALL" ? "No projects match your active search and filter criteria." : "Create your first project to initiate the WBS milestone tracking and operational delivery."}
            icon={HardHat}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => navigate("/projects/new")}
              >
                + New Project
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4 text-start">Project Code & Name</th>
                  <th className="py-3.5 px-4 text-start">Client & Contract</th>
                  <th className="py-3.5 px-4 text-start">Project Manager / Site</th>
                  <th className="py-3.5 px-4 text-start min-w-[140px]">Physical Progress</th>
                  <th className="py-3.5 px-4 text-start">Budget / Value</th>
                  <th className="py-3.5 px-4 text-start">Status</th>
                  <th className="py-3.5 px-4 text-end">Quick Navigation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedProjects.map((p) => {
                  const progressVal = Math.min(100, Math.max(0, Number(p.progress) || 0));
                  const displayBudget = isFinancialMasked 
                    ? "***" 
                    : `SAR ${(Number(p.contractValue) || Number(p.contract?.value) || Number(p.estimatedCost) || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors group">
                      {/* Project Code & Name */}
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/projects/${p.id}`}
                          className="font-semibold text-brand-purple hover:underline flex items-center gap-1.5"
                        >
                          <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-1.5 py-0.5 rounded text-[11px]">
                            {p.code || "PRJ-TBD"}
                          </span>
                          <span className="text-slate-900 group-hover:text-brand-purple line-clamp-1">{p.title}</span>
                        </Link>
                        {p.startDate && (
                          <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                            <Calendar size={11} />
                            <span>Started: {formatSafe(p.startDate, "MMM d, yyyy")}</span>
                          </div>
                        )}
                      </td>

                      {/* Client & Contract Linkage */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                          <Building2 size={13} className="text-slate-400 shrink-0" />
                          <span className="line-clamp-1">{p.client?.name || "No Client Linked"}</span>
                        </div>
                        {p.contract ? (
                          <Link
                            to={`/contracts/${p.contract.id}`}
                            className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1 mt-0.5"
                          >
                            <Briefcase size={11} />
                            <span>{p.contract.code} - {p.contract.title}</span>
                          </Link>
                        ) : (
                          <span className="text-[11px] text-slate-400">Direct Operations</span>
                        )}
                      </td>

                      {/* Project Manager / Site */}
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800 block">
                          {p.projectManager || "Unassigned"}
                        </span>
                        <span className="text-[11px] text-slate-400 block line-clamp-1">
                          {p.site || p.location || "Industrial Site"}
                        </span>
                      </td>

                      {/* Progress Bar & % */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-mono font-semibold text-slate-700 text-[11px]">{progressVal}%</span>
                          <span className="text-[11px] text-slate-400">WBS Weight</span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              progressVal >= 100
                                ? "bg-emerald-500"
                                : progressVal >= 60
                                ? "bg-brand-purple"
                                : progressVal >= 30
                                ? "bg-blue-500"
                                : "bg-amber-500"
                            }`}
                            style={{ width: `${progressVal}%` }}
                          />
                        </div>
                      </td>

                      {/* Budget / Committed Value */}
                      <td className="py-3.5 px-4">
                        <span className="font-mono font-semibold text-slate-900 block text-[11px]">
                          {displayBudget}
                        </span>
                        <span className="text-[11px] text-slate-400 block">Committed</span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <StatusBadge
                          status={p.status || "PLANNING"}
                          variant={mapProjectStatusVariant(p.status)}
                        />
                      </td>

                      {/* Quick Sub-tab Navigation Links */}
                      <td className="py-3.5 px-4 text-end">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/projects/${p.id}?tab=overview`}
                            title="Overview"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-brand-purple transition-colors"
                          >
                            <HardHat size={14} />
                          </Link>
                          <Link
                            to={`/projects/${p.id}?tab=scope`}
                            title="Scope & Deliverables"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-brand-purple transition-colors"
                          >
                            <List size={14} />
                          </Link>
                          <Link
                            to={`/projects/${p.id}?tab=milestones`}
                            title="Milestones & Gates"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-brand-purple transition-colors"
                          >
                            <Activity size={14} />
                          </Link>
                          <Link
                            to={`/projects/${p.id}?tab=costs`}
                            title="Cost Control"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-brand-purple transition-colors"
                          >
                            <DollarSign size={14} />
                          </Link>
                          <Link
                            to={`/projects/${p.id}?tab=billing`}
                            title="Progress Billing"
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-brand-purple transition-colors"
                          >
                            <FileText size={14} />
                          </Link>
                          <Link
                            to={`/projects/${p.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-brand-purple border border-brand-border rounded-lg font-semibold text-[11px] ms-1 transition-all"
                          >
                            <span>Open</span>
                            <ArrowRight size={11} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {totalProjects > pageSize && (
          <div className="p-4 border-t border-slate-100">
            <Pagination
              currentPage={currentPage}
              totalPages={Math.ceil(totalProjects / pageSize)}
              totalItems={totalProjects}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
