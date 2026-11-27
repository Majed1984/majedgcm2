import React, { useState, useEffect, useMemo } from "react";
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
  Briefcase
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep,
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination,
  ActionButton
} from "../SharedComponents";
import { shouldMask } from "../../lib/erp-engines";
import { formatSafe } from "../../lib/dateUtils";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

export default function ProjectsDashboard({ role: propRole }: { role?: string } = {}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const role = propRole || getRole();
  const isFinancialMasked = shouldMask(role, "projects");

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
    setLoading(true);
    setError(null);
    try {
      const [statsRes, projectsRes] = await Promise.all([
        axios.get("/api/projects/dashboard/stats").catch(() => ({ data: null })),
        axios.get("/api/projects?pageSize=100")
      ]);

      if (statsRes.data) {
        setStats(statsRes.data);
      }
      const pData = projectsRes.data?.items ? projectsRes.data.items : (Array.isArray(projectsRes.data) ? projectsRes.data : []);
      setProjects(pData);
    } catch (err: any) {
      console.error("Error loading project dashboard:", err);
      setError("Failed to load projects portfolio. Please refresh or check connection.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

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

  // 6-Step Project Execution Lifecycle Stepper
  const projectLifecycleSteps: WorkflowStep[] = [
    {
      id: "initiation",
      stepNumber: 1,
      label: "Project Initiation & Overview",
      title: "Project Initiation & Overview",
      subtitle: "Baseline Charter & Setup",
      description: "Baseline Charter & Setup",
      href: "/projects",
      state: "current",
    },
    {
      id: "scope",
      stepNumber: 2,
      label: "Scope of Work & Deliverables",
      title: "Scope of Work & Deliverables",
      subtitle: "WBS Work Packages",
      description: "WBS Work Packages",
      href: "/projects",
      state: "upcoming",
    },
    {
      id: "milestones",
      stepNumber: 3,
      label: "Milestones & Stage Gates",
      title: "Milestones & Stage Gates",
      subtitle: "Schedule & Critical Path",
      description: "Schedule & Critical Path",
      href: "/projects",
      state: "upcoming",
    },
    {
      id: "costs",
      stepNumber: 4,
      label: "Cost Control & Variance",
      title: "Cost Control & Variance",
      subtitle: "Committed Budgets vs Actuals",
      description: "Committed Budgets vs Actuals",
      href: "/projects",
      state: "upcoming",
    },
    {
      id: "billing",
      stepNumber: 5,
      label: "Progress & Billing Approval",
      title: "Progress & Billing Approval",
      subtitle: "Engineer Signoff & Requests",
      description: "Engineer Signoff & Requests",
      href: "/projects",
      state: "upcoming",
    },
    {
      id: "invoicing",
      stepNumber: 6,
      label: "Invoicing & Final Handover",
      title: "Invoicing & Final Handover",
      subtitle: "ZATCA Tax Clearance & PAC",
      description: "ZATCA Tax Clearance & PAC",
      href: "/finance",
      state: "upcoming",
    },
  ];

  // Filtering
  const filteredProjects = useMemo(() => {
    return projects.filter(p => {
      const term = searchTerm.toLowerCase().trim();
      const matchesSearch = !term ||
        (p.code && p.code.toLowerCase().includes(term)) ||
        (p.title && p.title.toLowerCase().includes(term)) ||
        (p.client?.name && p.client.name.toLowerCase().includes(term)) ||
        (p.contract?.code && p.contract.code.toLowerCase().includes(term)) ||
        (p.projectManager && p.projectManager.toLowerCase().includes(term)) ||
        (p.location && p.location.toLowerCase().includes(term));

      const matchesStatus = activeStatusFilter === "ALL" || p.status === activeStatusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [projects, searchTerm, activeStatusFilter]);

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
    return projects.filter(p => p.status === "ON_HOLD" || (Number(p.progress || 0) < 50 && p.status === "ACTIVE")).length;
  }, [projects]);

  // Paginated items
  const paginatedProjects = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredProjects.slice(startIndex, startIndex + pageSize);
  }, [filteredProjects, currentPage, pageSize]);

  const statusTabCounts = useMemo(() => {
    return {
      ALL: projects.length,
      ACTIVE: projects.filter(p => p.status === "ACTIVE").length,
      COMPLETED: projects.filter(p => p.status === "COMPLETED").length,
      ON_HOLD: projects.filter(p => p.status === "ON_HOLD").length,
      CLOSING: projects.filter(p => p.status === "CLOSING").length,
    };
  }, [projects]);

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

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Operations & Projects" }, { label: "Projects Control" }]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <HardHat size={22} />
            </div>
            <span>Projects Control & Execution WBS</span>
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Master registry for project work breakdown structures (WBS), physical progress milestones, and cost variance control
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/projects/list"
            className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg shadow-xs transition-colors"
          >
            <List size={14} />
            All Projects Table
          </Link>
          <ActionButton
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/projects/new")}
          >
            + New Project
          </ActionButton>
        </div>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Project Operations & Delivery Pipeline</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              EPC & Contracting Stage-Gate
            </span>
          </div>
          <span className="text-[11px] text-slate-500 font-semibold">
            Standard Execution Life Cycle
          </span>
        </div>
        <WorkflowStepper steps={projectLifecycleSteps} />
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
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Search Bar */}
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search by code, title, client, PM, or location..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple transition-all"
            />
          </div>

          {/* Segmented Status Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto bg-slate-100 p-1 rounded-lg">
            {(["ALL", "ACTIVE", "COMPLETED", "ON_HOLD", "CLOSING"] as const).map((status) => (
              <button
                key={status}
                onClick={() => handleStatusFilterChange(status)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                  activeStatusFilter === status
                    ? "bg-white text-brand-purple shadow-xs font-black"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                }`}
              >
                <span>{status === "ALL" ? "All Projects" : status.replace("_", " ")}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeStatusFilter === status ? "bg-indigo-50 text-brand-purple" : "bg-slate-200 text-slate-600"
                }`}>
                  {statusTabCounts[status] || 0}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Standardized Projects Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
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
              className="mt-4 px-4 py-2 bg-brand-purple text-white rounded-lg text-xs font-bold hover:bg-indigo-700 transition-colors"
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
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                  <th className="py-3.5 px-4">Project Code & Name</th>
                  <th className="py-3.5 px-4">Client & Contract</th>
                  <th className="py-3.5 px-4">Project Manager / Site</th>
                  <th className="py-3.5 px-4 min-w-[140px]">Physical Progress</th>
                  <th className="py-3.5 px-4">Budget / Value</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Quick Navigation</th>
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
                          className="font-bold text-brand-purple hover:underline flex items-center gap-1.5"
                        >
                          <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-1.5 py-0.5 rounded text-[11px]">
                            {p.code || "PRJ-TBD"}
                          </span>
                          <span className="text-slate-900 group-hover:text-brand-purple line-clamp-1">{p.title}</span>
                        </Link>
                        {p.startDate && (
                          <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1">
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
                            className="text-[10px] text-indigo-600 hover:underline flex items-center gap-1 mt-0.5"
                          >
                            <Briefcase size={10} />
                            <span>{p.contract.code} - {p.contract.title}</span>
                          </Link>
                        ) : (
                          <span className="text-[10px] text-slate-400">Direct Operations</span>
                        )}
                      </td>

                      {/* Project Manager / Site */}
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800 block">
                          {p.projectManager || "Unassigned"}
                        </span>
                        <span className="text-[10px] text-slate-400 block line-clamp-1">
                          {p.site || p.location || "Industrial Site"}
                        </span>
                      </td>

                      {/* Progress Bar & % */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-mono font-bold text-slate-700 text-[11px]">{progressVal}%</span>
                          <span className="text-[10px] text-slate-400">WBS Weight</span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              progressVal >= 100
                                ? "bg-emerald-500"
                                : progressVal >= 60
                                ? "bg-indigo-600"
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
                        <span className="font-mono font-bold text-slate-900 block text-[11px]">
                          {displayBudget}
                        </span>
                        <span className="text-[10px] text-slate-400 block">Committed</span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <StatusBadge
                          status={p.status || "PLANNING"}
                          variant={mapProjectStatusVariant(p.status)}
                        />
                      </td>

                      {/* Quick Sub-tab Navigation Links */}
                      <td className="py-3.5 px-4 text-right">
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
                            className="inline-flex items-center gap-1 px-2 py-1 bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-brand-purple border border-slate-200 rounded font-bold text-[11px] ml-1 transition-all"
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
        {filteredProjects.length > pageSize && (
          <div className="p-4 border-t border-slate-100">
            <Pagination
              currentPage={currentPage}
              totalPages={Math.ceil(filteredProjects.length / pageSize)}
              totalItems={filteredProjects.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
