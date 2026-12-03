import { getAuthenticatedRole } from "../lib/authUtils";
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

const getRole = () => getAuthenticatedRole();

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
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-emerald-50 border border-emerald-100 rounded-2xl flex items-center justify-center text-emerald-600 shrink-0">
              <FileCheck2 size={24} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Contract Activation & Countersign
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verify bilateral execution, set operational dates, and activate live project routing
              </p>
            </div>
          </div>

          <span className="text-xs font-mono font-bold text-slate-400 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200/60">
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
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 p-5 bg-slate-50 rounded-xl border border-slate-100 text-xs font-semibold">
          <div>
            <span className="text-slate-400 block mb-1">Contract Code</span>
            <span className="font-mono font-bold text-brand-purple text-sm bg-purple-50 px-2 py-0.5 rounded border border-purple-100">
              {contract.code}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block mb-1">Corporate Client</span>
            <span className="text-slate-900 font-bold block truncate">{contract.client?.name}</span>
          </div>

          <div>
            <span className="text-slate-400 block mb-1">Contract Value (SAR)</span>
            <span className="text-slate-900 font-mono font-bold text-base text-brand-purple">
              {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(contract.value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block mb-1">Current Status</span>
            <StatusBadge
              variant={isActive ? "success" : isApproved ? "purple" : "warning"}
              status={(contract.status || "DRAFT").replace(/_/g, " ")}
            />
          </div>
        </div>

        {/* Conditional States */}
        {!isApproved && !isActive && !canOverride ? (
          <div className="p-6 bg-amber-50 border border-amber-200 rounded-2xl space-y-3 text-amber-900 text-xs font-semibold">
            <div className="flex items-center gap-2 text-amber-700">
              <AlertTriangle size={20} />
              <h4 className="font-bold text-sm">Activation Sequence Suspended</h4>
            </div>
            <p className="font-normal text-slate-700 leading-relaxed">
              This contract is currently in the <strong className="font-bold uppercase text-slate-900">{contract.status}</strong> state. GCM governance mandates that no contract may be activated until it has received formal legal authorization in the Legal Approval Gate.
            </p>
            <div className="pt-2">
              <Link
                to={`/contracts/${id}/approval`}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold transition-all shadow-xs"
              >
                Go to Legal Approval Gate &rarr;
              </Link>
            </div>
          </div>
        ) : isActive ? (
          <div className="p-6 bg-emerald-50 border border-emerald-100 rounded-2xl text-xs text-emerald-900 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700">
              <ShieldCheck size={22} />
              <span className="font-bold text-sm">Contract Fully Active & Legally Executed</span>
            </div>
            <p className="font-normal text-slate-700 leading-relaxed">
              This contract has been fully authorized, activated, and routed to active operations. You can now route division scopes or launch individual field execution projects.
            </p>
            <div className="pt-2 flex items-center gap-3">
              <Link
                to={`/contracts/${id}`}
                className="inline-flex items-center justify-center px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold transition-colors shadow-xs"
              >
                Go to Active Contract Dossier
              </Link>
              <Link
                to={`/contracts/${id}/scope-routing`}
                className="inline-flex items-center justify-center px-4 py-2 bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 rounded-xl font-bold transition-colors shadow-xs"
              >
                Manage Scope Routing &rarr;
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleActivate} className="space-y-6 text-xs font-semibold">
            {!isApproved && canOverride && (
              <div className="p-4 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl flex items-start gap-2.5">
                <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={16} />
                <div className="space-y-0.5">
                  <span className="font-bold block text-slate-900">Administrative Override Authorized</span>
                  <p className="font-normal text-slate-600">
                    This contract is currently in status <strong>{contract.status}</strong>. As an authorized Executive/Admin, you can bypass the preliminary legal queue and activate directly.
                  </p>
                </div>
              </div>
            )}

            {/* Term Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                  Contract Term Start Date <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Calendar className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple font-bold text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                  Contract Term End Date <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Calendar className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple font-bold text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Compliance Checklist */}
            <div className="p-5 bg-purple-50/40 border border-purple-100 rounded-2xl space-y-3">
              <span className="block text-brand-purple font-bold uppercase tracking-wider text-xs">
                Legal Compliance & Bilateral Execution Checklist
              </span>

              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={signedChecked}
                  onChange={(e) => setSignedChecked(e.target.checked)}
                  className="mt-0.5 rounded text-brand-purple focus:ring-brand-purple/30 w-4 h-4 cursor-pointer"
                />
                <div className="text-xs text-slate-700 font-normal leading-relaxed">
                  <span className="text-slate-900 block font-bold">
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
                className="px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 transition-all font-bold text-xs shadow-xs"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={saving || !signedChecked}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-xs text-xs"
              >
                {saving ? (
                  <>
                    <Loader2 className="animate-spin" size={15} />
                    <span>Activating Contract Ledger...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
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
