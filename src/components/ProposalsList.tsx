import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  FileCode2, Plus, Search, Building2, CheckCircle2, Clock, 
  DollarSign, FileText, ArrowRight, Eye, Send, CheckSquare, 
  History, FileCheck2, Download, TrendingUp
} from "lucide-react";
import axios from "axios";
import { clsx } from "clsx";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  Pagination 
} from "./SharedComponents";

export default function ProposalsList() {
  const [proposals, setProposals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const pageSize = 25;

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      axios.get(`/api/proposals?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}`)
        .then((res) => {
          if (res.data && res.data.items) {
            setProposals(res.data.items);
            setTotalItems(res.data.total || 0);
          } else {
            setProposals(Array.isArray(res.data) ? res.data : []);
            setTotalItems(Array.isArray(res.data) ? res.data.length : 0);
          }
          setLoading(false);
        })
        .catch(() => {
          setError("Failed to load proposals.");
          setProposals([]);
          setLoading(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchQuery]);
  
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const filteredProposals = proposals.filter((p) => {
    if (statusFilter === "ALL") return true;
    if (statusFilter === "DRAFT_COSTING") {
      return ["DRAFT", "ESTIMATION", "COSTING"].includes(p.status);
    }
    if (statusFilter === "PENDING_APPROVAL") {
      return ["INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION"].includes(p.status);
    }
    if (statusFilter === "SUBMITTED") {
      return ["SUBMITTED", "UNDER_REVIEW"].includes(p.status);
    }
    if (statusFilter === "WON") {
      return ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"].includes(p.status);
    }
    if (statusFilter === "LOST") {
      return ["LOST", "REJECTED"].includes(p.status);
    }
    return p.status === statusFilter;
  });

  const totalValue = proposals.reduce((acc, p) => acc + (parseFloat(p.value) || 0), 0);
  const draftCount = proposals.filter((p) => ["DRAFT", "ESTIMATION", "COSTING"].includes(p.status)).length;
  const pendingCount = proposals.filter((p) => ["INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION", "SUBMITTED", "UNDER_REVIEW"].includes(p.status)).length;
  const wonCount = proposals.filter((p) => ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"].includes(p.status)).length;

  const workflowSteps = [
    { id: "step-1", stepNumber: 1, label: "Drafting & BoQ", subtitle: "Formulate Quotation", href: "/proposals/new", state: "completed" as const },
    { id: "step-2", stepNumber: 2, label: "Cost Review", subtitle: "Direct & Indirect Costs", href: "/transactions", state: "completed" as const },
    { id: "step-3", stepNumber: 3, label: "Executive Gate", subtitle: "Director Approval", href: "/proposals", state: "current" as const },
    { id: "step-4", stepNumber: 4, label: "Client Dispatch", subtitle: "Formal RFP Dispatch", href: "/proposals", state: "upcoming" as const },
    { id: "step-5", stepNumber: 5, label: "Follow-Up", subtitle: "Outcome & Win/Loss", href: "/proposals", state: "upcoming" as const },
    { id: "step-6", stepNumber: 6, label: "Revisions", subtitle: "Scope Adjustments", href: "/proposals", state: "upcoming" as const },
    { id: "step-7", stepNumber: 7, label: "Contract Conversion", subtitle: "Binding Handover", href: "/contracts", state: "upcoming" as const },
  ];

  const getStatusBadgeVariant = (status: string): "purple" | "info" | "success" | "warning" | "error" | "neutral" => {
    switch (status) {
      case "WON":
      case "CONVERTED":
      case "CONVERTED_TO_CONTRACT":
        return "success";
      case "APPROVED":
      case "READY_FOR_SUBMISSION":
        return "info";
      case "INTERNAL_APPROVAL_PENDING":
      case "SUBMITTED":
      case "UNDER_REVIEW":
        return "warning";
      case "LOST":
      case "REJECTED":
        return "error";
      case "DRAFT":
      case "COSTING":
      case "ESTIMATION":
        return "purple";
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 7-Step Commercial Pipeline Stepper */}
      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • دورة حياة العروض التجارية"
        steps={workflowSteps} 
      />

      {/* Header Section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-brand-border shadow-xs">
        <div>
          <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Proposals Matrix" }]} />
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-sm shadow-indigo-100 shrink-0">
              <FileCode2 size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">
                Commercial Proposals & Bids Matrix
              </h1>
              <p className="text-xs font-medium text-brand-text-secondary mt-0.5">
                Manage comprehensive tender quotations, executive margin approvals, client submissions, and contract transitions
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => navigate("/proposals/new")}
          >
            + Create New Proposal
          </ActionButton>
        </div>
      </div>

      {/* 4-Card KPI Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Pipeline Value"
          value={`SAR ${totalValue.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: `${totalItems || proposals.length} Total Proposals`, isPositive: true }}
        />
        <SummaryCard
          title="Draft & Costing"
          value={draftCount}
          icon={FileText}
          color="slate"
          trend={{ value: "Formulation Stage", isPositive: true }}
        />
        <SummaryCard
          title="Pending Approval & Submitted"
          value={pendingCount}
          icon={Clock}
          color="amber"
          trend={{ value: "In Executive/Client Review", isPositive: true }}
        />
        <SummaryCard
          title="Won Proposals"
          value={wonCount}
          icon={CheckCircle2}
          color="green"
          trend={{ value: "Ready for Contract Handover", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Panel */}
      <div className="bg-brand-card rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-brand-border bg-slate-50/50 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 max-w-md w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by code, title, or client entity name..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-brand-border rounded-xl text-xs font-medium text-brand-text-primary placeholder-brand-text-secondary focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple transition-all shadow-xs"
              />
            </div>
            <div className="text-xs font-bold text-brand-text-secondary">
              Showing <span className="text-brand-text-primary font-black">{filteredProposals.length}</span> of {totalItems || proposals.length} records
            </div>
          </div>

          {/* Segmented Status Tabs */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {[
              { id: "ALL", label: "All Proposals (جميع العروض)" },
              { id: "DRAFT_COSTING", label: "Draft & Costing (مسودات)" },
              { id: "PENDING_APPROVAL", label: "Pending Approval (قيد الاعتماد)" },
              { id: "SUBMITTED", label: "Submitted (مرسلة للعميل)" },
              { id: "WON", label: "Won (فائزة)" },
              { id: "LOST", label: "Lost / Archived (مرفوضة)" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={clsx(
                  "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                  statusFilter === tab.id
                    ? "bg-brand-purple text-white shadow-xs"
                    : "bg-white text-brand-text-secondary hover:text-brand-text-primary hover:bg-slate-100 border border-brand-border"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Proposals Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border">
                <th className="px-5 py-3.5 text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider whitespace-nowrap">Proposal Code</th>
                <th className="px-5 py-3.5 text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Project / Quotation Title</th>
                <th className="px-5 py-3.5 text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Client Partner</th>
                <th className="px-5 py-3.5 text-center text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Target Margin</th>
                <th className="px-5 py-3.5 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Total Value (SAR)</th>
                <th className="px-5 py-3.5 text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Status</th>
                <th className="px-5 py-3.5 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">Pipeline Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <div className="animate-spin text-brand-purple w-6 h-6 border-2 border-current border-t-transparent rounded-full" />
                      <p className="text-brand-text-secondary font-medium text-xs">Loading commercial proposals...</p>
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-red-600 bg-red-50 text-xs font-semibold">
                    {error}
                  </td>
                </tr>
              ) : filteredProposals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center text-brand-text-secondary mb-3">
                        <FileCode2 size={24} />
                      </div>
                      <h3 className="text-brand-text-primary font-bold text-sm mb-1">No Proposals Found</h3>
                      <p className="text-brand-text-secondary text-xs max-w-sm mx-auto mb-4">
                        No proposals match your search or active filter. Create a new quotation to get started.
                      </p>
                      <ActionButton variant="primary" icon={Plus} onClick={() => navigate("/proposals/new")}>
                        Create New Proposal
                      </ActionButton>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredProposals.map((prop) => (
                  <tr 
                    key={prop.id} 
                    className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                    onClick={() => navigate(`/proposals/${prop.id}`)}
                  >
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <span className="text-xs font-extrabold text-brand-purple font-mono bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                        {prop.code}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="font-bold text-brand-text-primary text-xs group-hover:text-brand-purple transition-colors block">
                        {prop.title}
                      </span>
                      {prop.description && (
                        <span className="text-[11px] text-brand-text-secondary truncate block max-w-xs mt-0.5">
                          {prop.description}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <Building2 size={13} className="text-brand-text-secondary shrink-0" />
                        <span className="text-xs font-semibold text-brand-text-primary">
                          {prop.client?.name || "Corporate Client"}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                        {prop.targetMargin ? `${prop.targetMargin}%` : "—"}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold text-xs text-brand-text-primary tabular-nums whitespace-nowrap">
                      SAR {(prop.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <StatusBadge 
                        status={prop.status.replace(/_/g, " ")} 
                        variant={getStatusBadgeVariant(prop.status)} 
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          to={`/proposals/${prop.id}`}
                          className="px-2 py-1 text-[11px] font-bold text-brand-purple hover:bg-indigo-50 rounded-md border border-brand-border transition-colors"
                          title="View Dossier"
                        >
                          Dossier
                        </Link>
                        <Link
                          to={`/proposals/${prop.id}/approval`}
                          className="px-2 py-1 text-[11px] font-bold text-brand-text-secondary hover:text-amber-700 hover:bg-amber-50 rounded-md border border-brand-border transition-colors"
                          title="Executive Approval"
                        >
                          Approval
                        </Link>
                        {["WON", "ACCEPTED"].includes(prop.status) ? (
                          <Link
                            to={`/proposals/${prop.id}/convert-to-contract`}
                            className="px-2 py-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors flex items-center gap-1"
                          >
                            Contract <ArrowRight size={11} />
                          </Link>
                        ) : (
                          <Link
                            to={`/proposals/${prop.id}/submission`}
                            className="px-2 py-1 text-[11px] font-bold text-brand-text-secondary hover:text-blue-700 hover:bg-blue-50 rounded-md border border-brand-border transition-colors"
                            title="Dispatch Submission"
                          >
                            Submit
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <Pagination
          currentPage={currentPage}
          totalPages={Math.max(1, Math.ceil(totalItems / pageSize))}
          totalItems={totalItems || proposals.length}
          pageSize={pageSize}
          onPageChange={(page) => setCurrentPage(page)}
        />
      </div>
    </div>
  );
}
