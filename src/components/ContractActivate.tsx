import React, { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { 
  Briefcase, 
  ArrowLeft, 
  AlertTriangle, 
  Calendar, 
  ShieldCheck, 
  FileCheck2,
  Loader2
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  StatusBadge, 
  getContractWorkflowSteps 
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

export default function ContractActivate({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const role = propRole || getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [signedChecked, setSignedChecked] = useState(false);

  const fetchContract = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/contracts/${id}`);
      setContract(res.data);
      if (res.data.startDate) setStartDate(res.data.startDate);
      if (res.data.endDate) setEndDate(res.data.endDate);
    } catch (err: any) {
      console.error(err);
      setError("Failed to load contract details for activation.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) {
      fetchContract();
    }
  }, [id]);

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!signedChecked) {
      setError("Legal Requirement: You must verify that a physically or digitally signed copy has been received and archived.");
      return;
    }

    if (!startDate || !endDate) {
      setError("Term Dates Required: Please specify both effective start and expiration dates.");
      return;
    }

    setSaving(true);
    try {
      await axios.put(`/api/contracts/${id}`, {
        status: "ACTIVE",
        startDate,
        endDate
      });
      navigate(`/contracts/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to activate contract ledger.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full py-16 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Loading activation credentials...</p>
      </div>
    );
  }

  if (error && !contract) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb
          items={[
            { label: "Commercial & Contracts" },
            { label: "Contracts & Scope", href: "/contracts" },
            { label: "Activation" }
          ]}
        />
        <div className="p-8 text-center bg-rose-50 border border-rose-200 rounded-2xl max-w-lg mx-auto space-y-3">
          <AlertTriangle className="mx-auto text-rose-600" size={32} />
          <h3 className="font-bold text-slate-900 text-sm">Contract Load Failure</h3>
          <p className="text-xs text-rose-700">{error}</p>
          <div className="pt-2">
            <Link
              to="/contracts"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={14} /> Back to Contracts
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isApproved = contract.status === "APPROVED";
  const isActive = contract.status === "ACTIVE";
  const canOverride = ["Admin", "System Admin", "MD / Executive Director"].includes(role);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Breadcrumb Navigation */}
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Contracts & Scope", href: "/contracts" },
          { label: contract.code, href: `/contracts/${id}` },
          { label: "Contract Activation" }
        ]}
      />

      {/* Persistent Workflow Stepper */}
      <WorkflowStepper
        steps={getContractWorkflowSteps(contract.id, contract.status, "activate")}
        title="Contract Execution Lifecycle / دورة حياة العقد التنفيذي"
      />

      {/* Main Activation Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-center text-emerald-600 shrink-0">
              <FileCheck2 size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                Contract Activation & Countersign
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verify bilateral execution, set operational dates, and activate live project routing
              </p>
            </div>
          </div>

          <span className="text-xs font-mono font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200">
            ROLE: {role}
          </span>
        </div>

        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold rounded-xl flex items-start gap-2.5">
            <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={16} />
            <div>{error}</div>
          </div>
        )}

        {/* Contract Key Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 p-5 bg-slate-50/80 rounded-xl border border-brand-border text-xs sm:text-sm">
          <div>
            <span className="text-slate-500 text-xs block mb-1">Contract Code</span>
            <span className="font-mono font-semibold text-brand-purple text-xs bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
              {contract.code}
            </span>
          </div>

          <div>
            <span className="text-slate-500 text-xs block mb-1">Corporate Client</span>
            <span className="text-slate-900 font-semibold block truncate">{contract.client?.name}</span>
          </div>

          <div>
            <span className="text-slate-500 text-xs block mb-1">Contract Value (SAR)</span>
            <span className="font-mono font-semibold text-base text-brand-purple tabular-nums">
              {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(contract.value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
          </div>

          <div>
            <span className="text-slate-500 text-xs block mb-1">Current Status</span>
            <StatusBadge
              variant={isActive ? "success" : isApproved ? "purple" : "warning"}
              status={(contract.status || "DRAFT").replace(/_/g, " ")}
            />
          </div>
        </div>

        {/* Conditional States */}
        {!isApproved && !isActive && !canOverride ? (
          <div className="p-5 bg-amber-50/90 border border-amber-200 rounded-xl space-y-3 text-amber-900 text-xs">
            <div className="flex items-center gap-2 text-amber-700">
              <AlertTriangle size={18} />
              <h4 className="font-semibold text-sm">Activation Sequence Suspended</h4>
            </div>
            <p className="text-slate-700 leading-relaxed">
              This contract is currently in the <strong className="font-semibold text-slate-900">{contract.status}</strong> state. GCM governance mandates that no contract may be activated until it has received formal legal authorization in the Legal Approval Gate.
            </p>
            <div className="pt-2">
              <Link
                to={`/contracts/${id}/approval`}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold transition-all shadow-xs"
              >
                Go to Legal Approval Gate &rarr;
              </Link>
            </div>
          </div>
        ) : isActive ? (
          <div className="p-5 bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700">
              <ShieldCheck size={20} />
              <span className="font-semibold text-sm">Contract Fully Active & Legally Executed</span>
            </div>
            <p className="text-slate-700 leading-relaxed">
              This contract has been fully authorized, activated, and routed to active operations. You can now route division scopes or launch individual field execution projects.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                to={`/contracts/${id}`}
                className="inline-flex items-center justify-center px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold transition-colors shadow-xs"
              >
                Go to Active Contract Dossier
              </Link>
              <Link
                to={`/contracts/${id}/scope-routing`}
                className="inline-flex items-center justify-center px-4 py-2 bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 rounded-lg font-semibold transition-colors"
              >
                Manage Scope Routing &rarr;
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleActivate} className="space-y-5 text-xs">
            {!isApproved && canOverride && (
              <div className="p-4 bg-amber-50/90 border border-amber-200 text-amber-900 rounded-xl flex items-start gap-2.5">
                <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={16} />
                <div className="space-y-0.5">
                  <span className="font-semibold block text-slate-900">Administrative Override Authorized</span>
                  <p className="text-slate-600">
                    This contract is currently in status <strong>{contract.status}</strong>. As an authorized Executive/Admin, you can bypass the preliminary legal queue and activate directly.
                  </p>
                </div>
              </div>
            )}

            {/* Term Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-slate-600 font-medium text-xs">
                  Contract Term Start Date <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple font-mono text-xs sm:text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-slate-600 font-medium text-xs">
                  Contract Term End Date <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple font-mono text-xs sm:text-sm text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Compliance Checklist */}
            <div className="p-5 bg-indigo-50/40 border border-indigo-100 rounded-xl space-y-3">
              <span className="block text-brand-purple font-semibold text-xs">
                Legal Compliance & Bilateral Execution Checklist
              </span>

              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={signedChecked}
                  onChange={(e) => setSignedChecked(e.target.checked)}
                  className="mt-0.5 rounded text-brand-purple focus:ring-indigo-500/30 w-4 h-4 cursor-pointer"
                />
                <div className="text-xs text-slate-700 leading-relaxed">
                  <span className="text-slate-900 block font-semibold">
                    Official Bilateral Countersigned Copy Verified
                  </span>
                  I confirm that GCM Corporate Legal has validated the client's official wet/digital seal and signatures on the master bilateral agreement.
                </div>
              </label>
            </div>

            {/* Actions */}
            <div className="pt-2 flex items-center justify-end gap-3">
              <Link
                to={`/contracts/${id}`}
                className="px-4 py-2 bg-white border border-brand-border text-slate-700 rounded-lg hover:bg-slate-50 transition-all font-semibold text-xs"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={saving || !signedChecked}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg transition-all inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-xs text-xs"
              >
                {saving ? (
                  <>
                    <Loader2 className="animate-spin" size={15} />
                    <span>Activating Contract Ledger...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck size={15} />
                    <span>Confirm & Activate Contract</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
