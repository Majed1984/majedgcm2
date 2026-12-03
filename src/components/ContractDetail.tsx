import { getAuthenticatedRole } from "../lib/authUtils";
import React, { useState, useEffect } from "react";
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
  Sparkles
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  StatusBadge, 
  SummaryCardGrid, 
  SummaryCard,
  getContractWorkflowSteps
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

const getRole = () => getAuthenticatedRole();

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

export default function ContractDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const role = getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "scopes" | "projects" | "compliance" | "docs">("overview");
  const [actionLoading, setActionLoading] = useState(false);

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
    try {
      await axios.put(`/api/contracts/${id}`, { status: newStatus });
      await fetchContract();
    } catch (err: any) {
      console.error(err);
      alert(err.response?.data?.error || "Failed to update contract lifecycle status.");
    } finally {
      setActionLoading(false);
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
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-2xl bg-purple-100 text-brand-purple flex items-center justify-center shrink-0">
            <Briefcase size={28} />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-xs text-brand-purple bg-purple-50 px-2.5 py-0.5 rounded-md border border-purple-100">
                {contract.code}
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider bg-slate-100 px-2.5 py-0.5 rounded text-slate-700">
                {contract.type || "Project"}
              </span>
              <StatusBadge
                variant={getBadgeVariant(contract.status)}
                status={(contract.status || "DRAFT").replace(/_/g, " ")}
              />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {contract.title}
            </h1>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <Link
                to={`/clients/${contract.clientId}`}
                className="flex items-center gap-1.5 font-semibold text-slate-700 hover:text-brand-purple transition-colors"
              >
                <Building2 size={13} className="text-slate-400" />
                <span>{contract.client?.name || "Corporate Client"}</span>
              </Link>
              {contract.startDate && (
                <span className="flex items-center gap-1">
                  <Calendar size={13} className="text-slate-400" />
                  <span>Effective: {contract.startDate}</span>
                  {contract.endDate && <span>→ {contract.endDate}</span>}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {contract.status === "DRAFT" && (
            <button
              onClick={() => updateStatus("PENDING_APPROVAL")}
              disabled={actionLoading}
              className="px-3.5 py-2 bg-brand-purple text-white rounded-xl hover:bg-brand-purple/90 font-bold text-xs transition-colors shadow-xs flex items-center gap-1.5"
            >
              <CheckCircle size={14} /> Submit for Approval
            </button>
          )}

          {["Admin", "System Admin", "MD / Executive Director"].includes(role) && contract.status !== "ACTIVE" && (
            <button
              onClick={() => updateStatus("ACTIVE")}
              disabled={actionLoading}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs transition-colors shadow-xs flex items-center gap-1.5"
            >
              <Play size={14} /> Direct Activate (Admin)
            </button>
          )}

          <Link
            to={`/contracts/${contract.id}/approval`}
            className="px-3 py-2 bg-white border border-slate-200 text-amber-700 hover:bg-amber-50 font-bold rounded-xl flex items-center gap-1.5 transition-colors text-xs shadow-xs"
          >
            <ShieldCheck size={14} /> Approval Gate
          </Link>

          <Link
            to={`/contracts/${contract.id}/activate`}
            className="px-3 py-2 bg-white border border-slate-200 text-emerald-700 hover:bg-emerald-50 font-bold rounded-xl flex items-center gap-1.5 transition-colors text-xs shadow-xs"
          >
            <CheckCircle size={14} /> Activation
          </Link>

          <Link
            to={`/contracts/${contract.id}/scope-routing`}
            className="px-3 py-2 bg-white border border-slate-200 text-blue-700 hover:bg-blue-50 font-bold rounded-xl flex items-center gap-1.5 transition-colors text-xs shadow-xs"
          >
            <GitFork size={14} /> Scope Routing
          </Link>

          <Link
            to={`/projects/new?contractId=${contract.id}`}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl flex items-center gap-1.5 transition-colors text-xs shadow-xs"
          >
            <HardHat size={14} /> Launch Project
          </Link>

          <button
            onClick={async () => {
              try {
                const resourcePath = `/api/contracts/${contract.id}/pdf`;
                const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                const scopedToken = tokenRes.data.downloadToken;
                window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank", "noopener,noreferrer");
              } catch (e: any) {
                setError(e?.response?.data?.error || "Failed to generate secure contract PDF link.");
              }
            }}
            className="p-2 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors shadow-xs cursor-pointer"
            title="Download Official PDF"
          >
            <Download size={16} />
          </button>

          <Link
            to={`/contracts/${contract.id}/edit`}
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors shadow-xs"
            title="Edit Contract Terms"
          >
            <Edit size={16} />
          </Link>
        </div>
      </div>

      {/* 5-step Workflow Pipeline Stepper */}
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
      <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-2xl w-fit overflow-x-auto">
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
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === tab.id
                ? "bg-white text-brand-purple shadow-xs"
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
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileText size={18} className="text-brand-purple" />
                <span>Commercial Terms & Scope of Work</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-medium">
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-slate-400 block mb-1">Contract Code</span>
                  <span className="font-mono font-bold text-slate-900 text-sm">{contract.code}</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-slate-400 block mb-1">Contract Classification</span>
                  <span className="font-bold text-slate-900 text-sm">{contract.type || "Project Contract"}</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-slate-400 block mb-1">Total Agreed Value (SAR)</span>
                  <span className="font-mono font-extrabold text-brand-purple text-base">
                    {isMasked ? "[RESTRICTED]" : `SAR ${contractValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-slate-400 block mb-1">Contract Status</span>
                  <StatusBadge
                    variant={getBadgeVariant(contract.status)}
                    status={(contract.status || "DRAFT").replace(/_/g, " ")}
                  />
                </div>
              </div>

              {contract.description && (
                <div className="pt-2">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Scope Summary</h4>
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-xs text-slate-700 leading-relaxed font-normal">
                    {contract.description}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions Panel */}
            <div className="bg-gradient-to-r from-purple-50 to-indigo-50/50 p-6 rounded-2xl border border-purple-100 space-y-3">
              <h3 className="text-xs font-bold text-brand-purple uppercase tracking-wider">
                Next Stage Operational Directives
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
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
                    className="px-4 py-2 bg-brand-purple text-white text-xs font-bold rounded-xl hover:bg-brand-purple/90 transition-all shadow-xs"
                  >
                    Submit for Legal Approval →
                  </button>
                )}
                {contract.status === "PENDING_APPROVAL" && (
                  <Link
                    to={`/contracts/${contract.id}/approval`}
                    className="px-4 py-2 bg-amber-600 text-white text-xs font-bold rounded-xl hover:bg-amber-700 transition-all shadow-xs"
                  >
                    Review Legal Approval Dossier →
                  </Link>
                )}
                {contract.status === "APPROVED" && (
                  <Link
                    to={`/contracts/${contract.id}/activate`}
                    className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 transition-all shadow-xs"
                  >
                    Proceed to Contract Activation →
                  </Link>
                )}
                {contract.status === "ACTIVE" && (
                  <>
                    <Link
                      to={`/contracts/${contract.id}/scope-routing`}
                      className="px-4 py-2 bg-brand-purple text-white text-xs font-bold rounded-xl hover:bg-brand-purple/90 transition-all shadow-xs"
                    >
                      Route Operational Scope →
                    </Link>
                    <Link
                      to={`/projects/new?contractId=${contract.id}`}
                      className="px-4 py-2 bg-slate-900 text-white text-xs font-bold rounded-xl hover:bg-slate-800 transition-all shadow-xs"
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
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                <Building2 size={16} className="text-slate-400" />
                <span>Partner Relationship</span>
              </h3>

              <div className="space-y-3">
                <div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                    Corporate Partner
                  </span>
                  <Link
                    to={`/clients/${contract.clientId}`}
                    className="block p-3 bg-slate-50 rounded-xl border border-slate-200/60 hover:border-brand-purple/40 hover:bg-purple-50/20 transition-all"
                  >
                    <p className="font-bold text-slate-900 text-xs">{contract.client?.name}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">{contract.client?.code}</p>
                  </Link>
                </div>

                {contract.proposalId && (
                  <div>
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                      Originating Proposal
                    </span>
                    <Link
                      to={`/proposals/${contract.proposalId}`}
                      className="block p-3 bg-slate-50 rounded-xl border border-slate-200/60 hover:border-brand-purple/40 hover:bg-purple-50/20 transition-all"
                    >
                      <p className="font-bold text-slate-900 text-xs">{contract.proposal?.title || "Originating Proposal"}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">{contract.proposal?.code}</p>
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Contract Timeline */}
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
                <Calendar size={16} className="text-slate-400" />
                <span>Execution Timeline</span>
              </h3>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500 font-medium">Effective Start Date</span>
                  <span className="font-bold text-slate-800">{contract.startDate || "Pending Execution"}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500 font-medium">Expiration / Completion</span>
                  <span className="font-bold text-slate-800">{contract.endDate || "Open Ended"}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-500 font-medium">Registered Date</span>
                  <span className="font-bold text-slate-800">{formatSafeDate(contract.createdAt)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scope Allocations Tab */}
      {activeTab === "scopes" && (
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <GitFork size={18} className="text-brand-purple" />
                  <span>Dispatched Operational Divisions</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scope routing segregates contractual obligations to specialized functional operations
                </p>
              </div>

              <Link
                to={`/contracts/${contract.id}/scope-routing`}
                className="px-3.5 py-2 bg-brand-purple text-white font-bold text-xs rounded-xl hover:bg-brand-purple/90 transition-colors shadow-xs flex items-center gap-1.5"
              >
                <Plus size={14} /> Manage Scope Routing
              </Link>
            </div>

            {routedScopes.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-slate-200/60 space-y-2">
                <p className="text-xs font-bold text-slate-700">No Operational Scopes Routed Yet</p>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  Allocate budget and scope directives to Manpower Operations, Heavy Fleet Logistics, or Civil Sourcing.
                </p>
                <div className="pt-2">
                  <Link
                    to={`/contracts/${contract.id}/scope-routing`}
                    className="text-xs font-bold text-brand-purple hover:underline"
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
                      className="p-4 bg-slate-50 rounded-xl border border-slate-200/60 space-y-3"
                    >
                      <div className="flex justify-between items-start">
                        <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-50 text-brand-purple border border-purple-100 px-2.5 py-0.5 rounded-full">
                          {scope.category}
                        </span>
                        <span className="font-mono font-bold text-xs text-slate-900">
                          {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(scope.allocatedValue) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </span>
                      </div>
                      <h4 className="font-bold text-slate-900 text-xs">{scope.department}</h4>
                      {scope.notes && (
                        <p className="text-[11px] text-slate-600 bg-white p-2.5 rounded-lg border border-slate-200/40 leading-relaxed font-normal">
                          <strong className="font-bold text-slate-800">Directives:</strong> {scope.notes}
                        </p>
                      )}

                      {/* Operational Dispatch Action Trigger */}
                      <div className="pt-2 border-t border-slate-200/50 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase text-slate-400">Dispatch:</span>
                        <Link
                          to={dispatch.to}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-xs cursor-pointer ${dispatch.badgeClass}`}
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
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <HardHat size={18} className="text-brand-purple" />
                  <span>Execution Projects</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Field operations launched against this executed master service agreement
                </p>
              </div>

              <Link
                to={`/projects/new?contractId=${contract.id}`}
                className="px-3.5 py-2 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800 transition-colors shadow-xs flex items-center gap-1.5"
              >
                <Plus size={14} /> Launch Execution Project
              </Link>
            </div>

            {(!contract.projects || contract.projects.length === 0) ? (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-slate-200/60 space-y-2">
                <p className="text-xs font-bold text-slate-700">No Projects Linked to this Contract</p>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  Launch a project to manage task milestones, engineer assignments, and field progress billings.
                </p>
                <div className="pt-2">
                  <Link
                    to={`/projects/new?contractId=${contract.id}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-purple hover:underline"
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
                    className="py-3.5 flex items-center justify-between hover:bg-slate-50/80 px-3 rounded-xl transition-colors cursor-pointer group"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs text-brand-purple bg-purple-50 px-2 py-0.5 rounded border border-purple-100">
                          {project.code}
                        </span>
                        <span className="font-bold text-slate-900 text-xs group-hover:text-brand-purple transition-colors">
                          {project.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Status: <span className="font-semibold text-slate-600">{project.status}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-xs font-bold text-brand-purple group-hover:translate-x-0.5 transition-transform flex items-center gap-1">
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
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-6">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={18} className="text-emerald-600" />
            <span>Corporate Governance & Segregation of Duties (SOD)</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200/60 space-y-2">
              <span className="font-bold text-slate-700 block">Drafting Compliance</span>
              <p className="text-slate-500 leading-relaxed text-[11px]">
                Contract terms were compiled in accordance with standard Saudi commercial law and GCM corporate policies.
              </p>
            </div>
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200/60 space-y-2">
              <span className="font-bold text-slate-700 block">Sign-off Authority Gate</span>
              <p className="text-slate-500 leading-relaxed text-[11px]">
                Strict segregation of duties prevents contract authors from executing self-approvals. Must be signed by designated legal officers.
              </p>
            </div>
          </div>

          <div className="pt-2">
            <Link
              to={`/contracts/${contract.id}/approval`}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold hover:bg-amber-100 transition-colors"
            >
              <ShieldCheck size={14} /> Access Legal Approval Dossier
            </Link>
          </div>
        </div>
      )}

      {/* Official Documents Tab */}
      {activeTab === "docs" && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-6">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FileCheck size={18} className="text-brand-purple" />
            <span>Official Vault & Signed Instruments</span>
          </h3>

          <div className="p-6 bg-purple-50/30 border border-purple-100 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="text-xs font-bold text-slate-900">Official Master Agreement (PDF)</h4>
              <p className="text-[11px] text-slate-500">
                Generated document containing full contractual terms, financial BoQ schedules, and bilateral signature blocks.
              </p>
            </div>

            <button
              type="button"
              onClick={async () => {
                try {
                  const resourcePath = `/api/contracts/${contract.id}/pdf`;
                  const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                  const targetUrl =
                    tokenRes.data?.url ||
                    `${resourcePath}?downloadToken=${encodeURIComponent(tokenRes.data?.downloadToken)}`;
                  window.open(targetUrl, "_blank", "noopener,noreferrer");
                } catch (e: any) {
                  setError(e?.response?.data?.error || "Failed to generate secure contract PDF link.");
                }
              }}
              className="px-4 py-2 bg-brand-purple text-white text-xs font-bold rounded-xl hover:bg-brand-purple/90 transition-colors shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Download size={14} /> Download Official PDF
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
