import React, { useState, useEffect, useRef } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  Briefcase, 
  ArrowLeft, 
  Edit, 
  CheckCircle, 
  Download, 
  HardHat, 
  GitFork, 
  Play, 
  Plus, 
  Building2, 
  Calendar, 
  DollarSign, 
  FileText, 
  Clock, 
  ShieldCheck, 
  AlertTriangle,
  ArrowUpRight,
  FileCheck,
  Users,
  Truck,
  Package,
  Sparkles,
  MoreHorizontal,
  ChevronDown
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  StatusBadge, 
  SummaryCardGrid, 
  SummaryCard,
  FormError,
  getContractWorkflowSteps
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";
import { getAuthenticatedRole } from "../lib/authUtils";

const getRole = () => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || getAuthenticatedRole() || "Viewer";

function getOperationalDispatchAction(scope: any, contractId: string) {
  const cat = (scope.category || "").toLowerCase();
  if (cat.includes("manpower")) {
    return {
      label: "+ Raise Manpower Requisition",
      to: `/manpower/requirements/new?contractId=${contractId}&category=Manpower`,
      icon: Users,
      badgeClass: "bg-purple-600 hover:bg-purple-700 text-white"
    };
  }
  if (cat.includes("fleet") || cat.includes("equipment")) {
    return {
      label: "+ Mobilize Heavy Fleet Asset",
      to: `/fleet?tab=mobilization&contractId=${contractId}`,
      icon: Truck,
      badgeClass: "bg-amber-600 hover:bg-amber-700 text-white"
    };
  }
  if (cat.includes("procurement") || cat.includes("material") || cat.includes("supply")) {
    return {
      label: "+ Draft Materials PO",
      to: `/procurement/pos/new?contractId=${contractId}`,
      icon: Package,
      badgeClass: "bg-blue-600 hover:bg-blue-700 text-white"
    };
  }
  // Civil Works Sourcing / General Operations / Baseline WBS
  return {
    label: "+ Baseline Project WBS",
    to: `/projects/new?contractId=${contractId}`,
    icon: HardHat,
    badgeClass: "bg-emerald-600 hover:bg-emerald-700 text-white"
  };
}

function formatSafeDate(val?: string) {
  if (!val) return "-";
  try {
    return new Date(val).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return val;
  }
}

export default function ContractDetail({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const role = propRole || getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "scopes" | "projects" | "compliance" | "docs">("overview");
  const [actionLoading, setActionLoading] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const fetchContract = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/contracts/${id}`);
      setContract(res.data);
    } catch (err: any) {
      console.error(err);
      setError("Failed to authenticate or load contract master dossier.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) {
      fetchContract();
    }
  }, [id]);

  const updateStatus = async (newStatus: string) => {
    setActionLoading(true);
    setActionError(null);
    try {
      await axios.put(`/api/contracts/${id}`, { status: newStatus });
      await fetchContract();
    } catch (err: any) {
      console.error(err);
      setActionError(err.response?.data?.error || "Failed to update contract lifecycle status.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!contract?.id) return;
    setActionError(null);
    try {
      const resourcePath = `/api/contracts/${contract.id}/pdf`;
      const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
      const scopedToken = tokenRes.data.downloadToken;
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank", "noopener,noreferrer");
    } catch (e: any) {
      setActionError(e?.response?.data?.error || "Failed to generate secure contract PDF link.");
    }
  };

  if (loading) {
    return (
      <div className="w-full py-16 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Decrypting contract master record...</p>
      </div>
    );
  }

  if (error || !contract) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Contracts & Scope", href: "/contracts" }, { label: "Error" }]} />
        <div className="p-8 text-center bg-rose-50 border border-rose-200 rounded-2xl max-w-lg mx-auto space-y-3">
          <AlertTriangle className="mx-auto text-rose-600" size={32} />
          <h3 className="font-bold text-slate-900 text-sm">Contract Dossier Unavailable</h3>
          <p className="text-xs text-rose-700">{error || "Contract record could not be authenticated."}</p>
          <div className="pt-2">
            <Link to="/contracts" className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors">
              <ArrowLeft size={14} /> Back to Contracts
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const getBadgeVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
        return "success";
      case "APPROVED":
        return "purple";
      case "PENDING_APPROVAL":
        return "warning";
      case "REJECTED":
      case "CANCELLED":
        return "error";
      case "DRAFT":
      default:
        return "neutral";
    }
  };

  // Scope Allocations Summary
  const routedScopes = contract.scopeRoutes || contract.scopeRoutings || [];
  const totalAllocated = routedScopes.reduce((acc: number, s: any) => acc + (parseFloat(s.allocatedValue) || 0), 0);
  const contractValue = parseFloat(contract.value) || 0;
  const remainingBudget = Math.max(0, contractValue - totalAllocated);
  const allocationPercent = contractValue > 0 ? Math.round((totalAllocated / contractValue) * 100) : 0;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Breadcrumb Navigation */}
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Contracts & Scope", href: "/contracts" },
          { label: contract.code || "Contract Dossier" }
        ]}
      />

      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <Briefcase size={24} />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-xs text-brand-purple bg-indigo-50/80 px-2.5 py-0.5 rounded-md border border-indigo-100">
                {contract.code}
              </span>
              <span className="text-[11px] font-semibold bg-slate-100 px-2.5 py-0.5 rounded-full text-slate-700 border border-slate-200/80">
                {contract.type || "Project"}
              </span>
              <StatusBadge
                variant={getBadgeVariant(contract.status)}
                status={(contract.status || "DRAFT").replace(/_/g, " ")}
              />
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
              {contract.title}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <Link
                to={`/clients/${contract.clientId}`}
                className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-brand-purple transition-colors"
              >
                <Building2 size={13} className="text-slate-400" />
                <span>{contract.client?.name || "Corporate Client"}</span>
              </Link>
              {contract.startDate && (
                <span className="inline-flex items-center gap-1">
                  <Calendar size={13} className="text-slate-400" />
                  <span>Effective: {formatSafeDate(contract.startDate)}</span>
                  {contract.endDate && <span>→ {formatSafeDate(contract.endDate)}</span>}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Toolbar: Status-Relevant Primary CTA + Compact Secondary Menu */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {contract.status === "DRAFT" && (
            <button
              onClick={() => updateStatus("PENDING_APPROVAL")}
              disabled={actionLoading}
              className="px-3.5 py-2 bg-brand-purple text-white rounded-lg hover:bg-indigo-700 font-semibold text-xs transition-colors shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle size={14} /> Submit for Approval
            </button>
          )}

          {contract.status === "PENDING_APPROVAL" && (
            <Link
              to={`/contracts/${contract.id}/approval`}
              className="px-3.5 py-2 bg-brand-purple text-white rounded-lg hover:bg-indigo-700 font-semibold text-xs transition-colors shadow-xs inline-flex items-center gap-1.5"
            >
              <ShieldCheck size={14} /> Review &amp; Approve
            </Link>
          )}

          {contract.status === "APPROVED" && (
            <Link
              to={`/contracts/${contract.id}/activate`}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs transition-colors shadow-xs inline-flex items-center gap-1.5"
            >
              <Play size={14} /> Activate Contract
            </Link>
          )}

          {contract.status === "ACTIVE" && (
            <Link
              to={`/projects/new?contractId=${contract.id}`}
              className="px-3.5 py-2 bg-brand-purple hover:bg-indigo-700 text-white font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors text-xs shadow-xs"
            >
              <HardHat size={14} /> Launch Project
            </Link>
          )}

          {["Admin", "System Admin", "MD / Executive Director"].includes(role) && contract.status !== "ACTIVE" && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => updateStatus("ACTIVE")}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs transition-colors shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play size={14} /> Direct Activate (Admin)
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadPdf}
            className="px-3 py-2 text-slate-700 hover:text-brand-purple bg-white hover:bg-slate-50 rounded-lg border border-brand-border transition-colors cursor-pointer inline-flex items-center gap-1.5 text-xs font-semibold"
            title="Download Official PDF"
          >
            <Download size={14} /> PDF
          </button>

          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setMoreMenuOpen((prev) => !prev)}
              className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
            >
              <MoreHorizontal size={14} /> Tools <ChevronDown size={13} />
            </button>

            {moreMenuOpen && (
              <div className="absolute end-0 mt-1.5 w-52 bg-white border border-brand-border rounded-xl shadow-lg py-1.5 z-30 text-xs">
                <Link
                  to={`/contracts/${contract.id}/edit`}
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium"
                >
                  <Edit size={13} /> Edit Contract Terms
                </Link>
                <Link
                  to={`/contracts/${contract.id}/approval`}
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-amber-800 hover:bg-amber-50 font-medium"
                >
                  <ShieldCheck size={13} /> Approval Gate
                </Link>
                <Link
                  to={`/contracts/${contract.id}/activate`}
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-emerald-700 hover:bg-emerald-50 font-medium"
                >
                  <CheckCircle size={13} /> Activation Gate
                </Link>
                <Link
                  to={`/contracts/${contract.id}/scope-routing`}
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-blue-700 hover:bg-blue-50 font-medium"
                >
                  <GitFork size={13} /> Scope Routing
                </Link>
                <Link
                  to={`/projects/new?contractId=${contract.id}`}
                  onClick={() => setMoreMenuOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-brand-purple hover:bg-indigo-50 font-medium"
                >
                  <HardHat size={13} /> Launch Project
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 5-step Workflow Pipeline Stepper */}
      <FormError message={actionError} />
      <WorkflowStepper
        steps={getContractWorkflowSteps(contract.id, contract.status, "overview")}
        title="Contract Execution Lifecycle / دورة حياة العقد التنفيذي"
      />

      {/* Metric KPI Overview Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Contract Value"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${contractValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title="Allocated to Scopes"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${totalAllocated.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={GitFork}
          color="blue"
        />
        <SummaryCard
          title="Unallocated Balance"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${remainingBudget.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={Clock}
          color={remainingBudget > 0 ? "slate" : "green"}
        />
        <SummaryCard
          title="Linked Projects"
          value={contract.projects?.length || 0}
          icon={HardHat}
          color="green"
        />
      </SummaryCardGrid>

      {/* Segmented Workspace Navigation Tabs */}
      <div className="inline-flex items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl max-w-full overflow-x-auto">
        {[
          { id: "overview", label: "Overview & Terms" },
          { id: "scopes", label: `Scope Allocations (${routedScopes.length})` },
          { id: "projects", label: `Linked Projects (${contract.projects?.length || 0})` },
          { id: "compliance", label: "Compliance & Governance" },
          { id: "docs", label: "Official Documents" }
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Workspace Tab Contents */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Commercial Master Specifications */}
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileText size={16} className="text-brand-purple" />
                <span>Commercial Terms & Scope of Work</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs sm:text-sm">
                <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
                  <span className="text-slate-500 text-xs block mb-1">Contract Code</span>
                  <span className="font-mono font-semibold text-slate-900">{contract.code}</span>
                </div>
                <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
                  <span className="text-slate-500 text-xs block mb-1">Contract Classification</span>
                  <span className="font-semibold text-slate-900">{contract.type || "Project Contract"}</span>
                </div>
                <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
                  <span className="text-slate-500 text-xs block mb-1">Total Agreed Value (SAR)</span>
                  <span className="font-mono font-semibold text-brand-purple text-base tabular-nums">
                    {isMasked ? "[RESTRICTED]" : `SAR ${contractValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80">
                  <span className="text-slate-500 text-xs block mb-1">Contract Status</span>
                  <StatusBadge
                    variant={getBadgeVariant(contract.status)}
                    status={(contract.status || "DRAFT").replace(/_/g, " ")}
                  />
                </div>
              </div>

              {contract.description && (
                <div className="pt-2">
                  <h4 className="text-xs font-semibold text-slate-600 mb-2">Scope Summary</h4>
                  <div className="p-4 bg-slate-50/80 rounded-lg border border-brand-border text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {contract.description}
                  </div>
                </div>
              )}

              {contract.rejectReason && (
                <div className="pt-2">
                  <div className="p-4 bg-rose-50/80 rounded-xl border border-rose-200 text-xs text-rose-800 space-y-1">
                    <span className="font-semibold text-rose-950 block">Rejection Justification</span>
                    <p className="font-medium leading-relaxed">{contract.rejectReason}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions Panel */}
            <div className="bg-indigo-50/50 p-5 sm:p-6 rounded-xl border border-indigo-100 space-y-3">
              <h3 className="text-xs font-semibold text-brand-purple">
                Next Stage Operational Directives
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {contract.status === "DRAFT"
                  ? "This contract is in draft state. Complete legal terms and dispatch to executive leadership for formal approval."
                  : contract.status === "PENDING_APPROVAL"
                  ? "This contract is undergoing legal and executive review. Ensure the authorized signing officer verifies compliance."
                  : contract.status === "APPROVED"
                  ? "Legal authorization secured. Proceed to bilateral countersigning and activate the contract ledger."
                  : "Contract is in active operational execution. You can route specific division scopes or launch individual field execution projects."}
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-2">
                {contract.status === "DRAFT" && (
                  <button
                    onClick={() => updateStatus("PENDING_APPROVAL")}
                    className="px-4 py-2 bg-brand-purple text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-all shadow-xs cursor-pointer"
                  >
                    Submit for Legal Approval →
                  </button>
                )}
                {contract.status === "PENDING_APPROVAL" && (
                  <Link
                    to={`/contracts/${contract.id}/approval`}
                    className="px-4 py-2 bg-amber-600 text-white text-xs font-semibold rounded-lg hover:bg-amber-700 transition-all shadow-xs"
                  >
                    Review Legal Approval Dossier →
                  </Link>
                )}
                {contract.status === "APPROVED" && (
                  <Link
                    to={`/contracts/${contract.id}/activate`}
                    className="px-4 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 transition-all shadow-xs"
                  >
                    Proceed to Contract Activation →
                  </Link>
                )}
                {contract.status === "ACTIVE" && (
                  <>
                    <Link
                      to={`/contracts/${contract.id}/scope-routing`}
                      className="px-4 py-2 bg-brand-purple text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-all shadow-xs"
                    >
                      Route Operational Scope →
                    </Link>
                    <Link
                      to={`/projects/new?contractId=${contract.id}`}
                      className="px-4 py-2 bg-white border border-brand-border text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-all"
                    >
                      Create Linked Project →
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: References & Stakeholders */}
          <div className="space-y-6">
            {/* Stakeholder & Client Profile */}
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                <Building2 size={16} className="text-slate-400" />
                <span>Partner Relationship</span>
              </h3>

              <div className="space-y-3">
                <div>
                  <span className="text-xs font-medium text-slate-500 block mb-1">
                    Corporate Partner
                  </span>
                  <Link
                    to={`/clients/${contract.clientId}`}
                    className="block p-3 bg-slate-50/80 rounded-lg border border-brand-border hover:border-indigo-200 hover:bg-indigo-50/40 transition-all"
                  >
                    <p className="font-semibold text-slate-900 text-xs sm:text-sm">{contract.client?.name}</p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">{contract.client?.code}</p>
                  </Link>
                </div>

                {contract.proposalId && (
                  <div>
                    <span className="text-xs font-medium text-slate-500 block mb-1">
                      Originating Proposal
                    </span>
                    <Link
                      to={`/proposals/${contract.proposalId}`}
                      className="block p-3 bg-slate-50/80 rounded-lg border border-brand-border hover:border-indigo-200 hover:bg-indigo-50/40 transition-all"
                    >
                      <p className="font-semibold text-slate-900 text-xs sm:text-sm">{contract.proposal?.title || "Originating Proposal"}</p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">{contract.proposal?.code}</p>
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Contract Timeline */}
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                <Calendar size={16} className="text-slate-400" />
                <span>Execution Timeline</span>
              </h3>

              <div className="space-y-2 text-xs sm:text-sm">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Effective Start Date</span>
                  <span className="font-semibold text-slate-900">{contract.startDate ? formatSafeDate(contract.startDate) : "Pending Execution"}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Expiration / Completion</span>
                  <span className="font-semibold text-slate-900">{contract.endDate ? formatSafeDate(contract.endDate) : "Open Ended"}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">Registered Date</span>
                  <span className="font-semibold text-slate-900">{formatSafeDate(contract.createdAt)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scope Allocations Tab */}
      {activeTab === "scopes" && (
        <div className="space-y-6">
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <GitFork size={16} className="text-brand-purple" />
                  <span>Dispatched Operational Divisions</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scope routing segregates contractual obligations to specialized functional operations
                </p>
              </div>

              <Link
                to={`/contracts/${contract.id}/scope-routing`}
                className="px-3.5 py-2 bg-brand-purple text-white font-semibold text-xs rounded-lg hover:bg-indigo-700 transition-colors shadow-xs inline-flex items-center gap-1.5"
              >
                <Plus size={14} /> Manage Scope Routing
              </Link>
            </div>

            {routedScopes.length === 0 ? (
              <div className="p-8 text-center bg-slate-50/70 rounded-xl border border-brand-border space-y-2">
                <p className="text-xs font-semibold text-slate-700">No Operational Scopes Routed Yet</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Allocate budget and scope directives to Manpower Operations, Heavy Fleet Logistics, or Civil Sourcing.
                </p>
                <div className="pt-2">
                  <Link
                    to={`/contracts/${contract.id}/scope-routing`}
                    className="text-xs font-semibold text-brand-purple hover:underline"
                  >
                    Open Scope Routing Matrix &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {routedScopes.map((scope: any) => {
                  const dispatch = getOperationalDispatchAction(scope, contract.id);
                  const DispatchIcon = dispatch.icon;
                  return (
                    <div
                      key={scope.id}
                      className="p-4 bg-slate-50/80 rounded-xl border border-brand-border space-y-3"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <span className="text-[11px] font-semibold bg-indigo-50 text-brand-purple border border-indigo-100 px-2.5 py-0.5 rounded-full">
                          {scope.category}
                        </span>
                        <span className="font-mono font-semibold text-xs text-slate-900 tabular-nums">
                          {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(scope.allocatedValue) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </span>
                      </div>
                      <h4 className="font-semibold text-slate-900 text-xs sm:text-sm">{scope.department}</h4>
                      {scope.notes && (
                        <p className="text-xs text-slate-600 bg-white p-2.5 rounded-lg border border-brand-border leading-relaxed">
                          <strong className="font-semibold text-slate-800">Directives:</strong> {scope.notes}
                        </p>
                      )}

                      {/* Operational Dispatch Action Trigger */}
                      <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-500">Dispatch:</span>
                        <Link
                          to={dispatch.to}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all shadow-xs cursor-pointer ${dispatch.badgeClass}`}
                        >
                          <DispatchIcon size={13} />
                          <span>{dispatch.label}</span>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Linked Flight Projects Tab */}
      {activeTab === "projects" && (
        <div className="space-y-6">
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <HardHat size={16} className="text-brand-purple" />
                  <span>Execution Projects</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Field operations launched against this executed master service agreement
                </p>
              </div>

              <Link
                to={`/projects/new?contractId=${contract.id}`}
                className="px-3.5 py-2 bg-brand-purple text-white font-semibold text-xs rounded-lg hover:bg-indigo-700 transition-colors shadow-xs inline-flex items-center gap-1.5"
              >
                <Plus size={14} /> Launch Execution Project
              </Link>
            </div>

            {(!contract.projects || contract.projects.length === 0) ? (
              <div className="p-8 text-center bg-slate-50/70 rounded-xl border border-brand-border space-y-2">
                <p className="text-xs font-semibold text-slate-700">No Projects Linked to this Contract</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Launch a project to manage task milestones, engineer assignments, and field progress billings.
                </p>
                <div className="pt-2">
                  <Link
                    to={`/projects/new?contractId=${contract.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-purple hover:underline"
                  >
                    Create First Project &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {contract.projects.map((project: any) => (
                  <div
                    key={project.id}
                    onClick={() => navigate(`/projects/${project.id}`)}
                    className="py-3.5 flex items-center justify-between hover:bg-slate-50/80 px-3 rounded-lg transition-colors cursor-pointer group"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-xs text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                          {project.code}
                        </span>
                        <span className="font-semibold text-slate-900 text-xs sm:text-sm group-hover:text-brand-purple transition-colors">
                          {project.title}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Status: <span className="font-semibold text-slate-700">{project.status}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-xs font-semibold text-brand-purple group-hover:translate-x-0.5 transition-transform inline-flex items-center gap-1">
                        View Project <ArrowUpRight size={14} />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Compliance & Governance Tab */}
      {activeTab === "compliance" && (
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-600" />
            <span>Corporate Governance & Segregation of Duties (SOD)</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 bg-slate-50/80 rounded-xl border border-brand-border space-y-1.5">
              <span className="font-semibold text-slate-900 block">Drafting Compliance</span>
              <p className="text-slate-600 leading-relaxed">
                Contract terms were compiled in accordance with standard Saudi commercial law and GCM corporate policies.
              </p>
            </div>
            <div className="p-4 bg-slate-50/80 rounded-xl border border-brand-border space-y-1.5">
              <span className="font-semibold text-slate-900 block">Sign-off Authority Gate</span>
              <p className="text-slate-600 leading-relaxed">
                Strict segregation of duties prevents contract authors from executing self-approvals. Must be signed by designated legal officers.
              </p>
            </div>
          </div>

          <div className="pt-1">
            <Link
              to={`/contracts/${contract.id}/approval`}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs font-semibold hover:bg-amber-100 transition-colors"
            >
              <ShieldCheck size={14} /> Access Legal Approval Dossier
            </Link>
          </div>
        </div>
      )}

      {/* Official Documents Tab */}
      {activeTab === "docs" && (
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <FileCheck size={16} className="text-brand-purple" />
            <span>Official Vault & Signed Instruments</span>
          </h3>

          <div className="p-5 bg-indigo-50/40 border border-indigo-100 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="text-xs sm:text-sm font-semibold text-slate-900">Official Master Agreement (PDF)</h4>
              <p className="text-xs text-slate-600">
                Generated document containing full contractual terms, financial BoQ schedules, and bilateral signature blocks.
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="px-4 py-2 bg-brand-purple text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-colors shadow-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Download size={14} /> Download Official PDF
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
