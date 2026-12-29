import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import { roundHalala } from "../../../lib/money";
import { useState } from "react";
import { Link } from "react-router-dom";
import { formatSafe } from "../../../lib/dateUtils";
import { Receipt, Plus, X, CheckCircle2, AlertCircle, DollarSign, QrCode, ShieldCheck, ChevronDown, ChevronUp, Printer, ArrowRight, Layers } from "lucide-react";
import { ActionButton, EmptyState, StatusBadge } from "../../SharedComponents";
import { shouldMask, hasPermission } from "../../../lib/erp-engines";
import { apiFetch } from "../../../lib/api";

const getRole = () => sessionRoleValue() || "Viewer";

export default function BillingTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  // Wave P3 fix (P0-6): align IPC visibility with "projects" masking domain so Project Managers can prepare IPCs
  const isFinancialMasked = shouldMask(role, "projects");
  const canCreateClaim =
    (hasPermission(role, "projects", "edit") || hasPermission(role, "finance", "create")) &&
    !isFinancialMasked;

  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [generatingBoqIpc, setGeneratingBoqIpc] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signingInvoiceId, setSigningInvoiceId] = useState<string | null>(null);
  const [zatcaModalData, setZatcaModalData] = useState<any | null>(null);
  const [expandedIpcIds, setExpandedIpcIds] = useState<Record<string, boolean>>({});

  const toggleIpcExpand = (id: string) => {
    setExpandedIpcIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleZatcaSign = async (invoiceId: string) => {
    setSigningInvoiceId(invoiceId);
    setError(null);
    try {
      const res = await apiFetch(`/api/finance/invoices/${invoiceId}/zatca-sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || err.details || "Failed to sign invoice with ZATCA Phase 2");
      }
      const data = await res.json();
      setZatcaModalData(data);
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Failed to sign invoice with ZATCA");
    } finally {
      setSigningInvoiceId(null);
    }
  };

  const handlePrintIpcPdf = async (reqId: string) => {
    setError(null);
    const resourcePath = `/api/projects/${project.id}/ipc/${reqId}/print-pdf`;
    try {
      const tokenRes = await apiFetch("/api/auth/download-token", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ resourcePath }),
      });
      if (!tokenRes.ok) throw new Error("Failed to authorize IPC PDF export.");
      const { downloadToken } = await tokenRes.json();
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(downloadToken)}`, "_blank");
    } catch (err: any) {
      setError(err.message || "Failed to open IPC Certificate PDF.");
    }
  };

  const boqCertifiedTotal = (project.boqItems || []).reduce(
    (s: number, it: any) => s + Number(it.certifiedQty || 0) * Number(it.unitRate || 0),
    0
  );

  const defaultRetentionRate = Number(project.defaultRetentionRate ?? 10);
  const canOverrideRetention = hasPermission(role, "projects", "approve") || hasPermission(role, "finance", "approve");

  const [formData, setFormData] = useState({
    milestoneId: "",
    stageId: "",
    requestType: "PROGRESS_BILLING",
    amount: "",
    progressPercent: "",
    description: "",
    cumulativeWorkVal: "",
    retentionRate: String(defaultRetentionRate),
    retentionOverrideReason: "",
    advanceDeducted: "0",
  });

  const retRateNum = formData.retentionRate === "" ? defaultRetentionRate : Number(formData.retentionRate);
  const isRetentionOverridden = Math.abs(retRateNum - defaultRetentionRate) > 1e-6;
  const advanceDeducted = parseFloat(formData.advanceDeducted) || 0;

  const handleGenerateBoqIpc = async () => {
    setGeneratingBoqIpc(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/boq/generate-ipc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          retentionRate: retRateNum,
          ...(isRetentionOverridden && formData.retentionOverrideReason.trim()
            ? { retentionOverrideReason: formData.retentionOverrideReason.trim() }
            : {}),
          advanceDeducted,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to generate BOQ-valued IPC.");
      }
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Failed to generate BOQ-valued IPC.");
    } finally {
      setGeneratingBoqIpc(false);
    }
  };

  // Flatten stages for selection
  const allMilestones = project.milestones || [];

  // Calculate previous cumulative IPC value for this project (excluding REJECTED claims)
  const previousIpcRequests = (project.invoiceRequests || []).filter(
    (r: any) =>
      ["APPROVED","INVOICED"].includes(r.status) &&
      (r.requestType === "PROGRESS" || r.requestType === "PROGRESS_BILLING") &&
      Number(r.cumulativeWorkVal || 0) > 0
  );
  const previousCumulativeVal = project.claimSummary?.certifiedCumulative ?? (previousIpcRequests.length > 0
    ? Math.max(...previousIpcRequests.map((r: any) => Number(r.cumulativeWorkVal || 0)))
    : 0);

  const selectedMilestone = allMilestones.find((m: any) => m.id === formData.milestoneId);
  const availableStages = selectedMilestone?.stages || [];

  // Compute live IPC values
  const cumValNum = parseFloat(formData.cumulativeWorkVal) || 0;
  const currentWorkVal = roundHalala(Math.max(0, cumValNum - previousCumulativeVal));
  const retentionDeducted = roundHalala(currentWorkVal * retRateNum / 100);
  const ipcNetPayable = roundHalala(Math.max(0, currentWorkVal - retentionDeducted - advanceDeducted));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const isIpc = formData.requestType === "PROGRESS_BILLING" && cumValNum > 0;
    const finalAmount = isIpc ? ipcNetPayable : parseFloat(formData.amount);

    if (isNaN(finalAmount) || finalAmount <= 0) {
      setError("Please enter a valid billing amount or cumulative work value.");
      return;
    }

    setSubmitting(true);
    const actionKey = crypto.randomUUID();
    try {
      if (isIpc) {
        // Submit via IPC calculation engine endpoint
        const res = await apiFetch(`/api/projects/${project.id}/ipc`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": actionKey },
          body: JSON.stringify({
            cumulativeWorkVal: cumValNum,
            retentionRate: retRateNum,
            ...(isRetentionOverridden && formData.retentionOverrideReason.trim()
              ? { retentionOverrideReason: formData.retentionOverrideReason.trim() }
              : {}),
            advanceDeducted,
            milestoneId: formData.milestoneId || undefined,
            stageId: formData.stageId || undefined,
            description: formData.description || `IPC Progress Billing Claim for ${project.title}`,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || errData.details || "Failed to create IPC claim");
        }
      } else {
        const res = await apiFetch("/api/invoice-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": actionKey },
          body: JSON.stringify({
            projectId: project.id,
            milestoneId: formData.milestoneId || undefined,
            stageId: formData.stageId || undefined,
            requestType: formData.requestType,
            amount: finalAmount,
            progressPercent: formData.progressPercent ? parseFloat(formData.progressPercent) : 0,
            description: formData.description || "Progress Billing Request",
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to create invoice request");
        }
      }

      setShowForm(false);
      setFormData({
        milestoneId: "",
        stageId: "",
        requestType: "PROGRESS_BILLING",
        amount: "",
        progressPercent: "",
        description: "",
        cumulativeWorkVal: "",
        retentionRate: String(defaultRetentionRate),
        retentionOverrideReason: "",
        advanceDeducted: "0",
      });
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Failed to submit invoice request");
    } finally {
      setSubmitting(false);
    }
  };

  const invoiceRequests = project.invoiceRequests || [];
  const totalBilled = project.claimSummary?.total ?? invoiceRequests.filter((r:any)=>r.status!=="REJECTED").reduce((sum: number, r: any) => sum + (r.amount || 0), 0);
  const approvedBilled = project.claimSummary?.approved ?? invoiceRequests
    .filter((r: any) => r.status === "APPROVED" || r.status === "INVOICED")
    .reduce((sum: number, r: any) => sum + (r.amount || 0), 0);
  const pendingBilled = project.claimSummary?.pending ?? invoiceRequests
    .filter((r: any) => r.status === "PENDING")
    .reduce((sum: number, r: any) => sum + (r.amount || 0), 0);

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <Receipt size={18} />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total Requested</p>
            <h4 className="text-lg font-semibold font-mono text-slate-900 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${totalBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <AlertCircle size={18} />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Pending Review</p>
            <h4 className="text-lg font-semibold font-mono text-amber-700 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${pendingBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Approved for Invoicing</p>
            <h4 className="text-lg font-semibold font-mono text-emerald-700 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${approvedBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-100 text-brand-purple flex items-center justify-center shrink-0">
            <DollarSign size={18} />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Contract Commitment</p>
            <h4 className="text-lg font-semibold font-mono text-brand-purple mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${(project.contractValue || project.budget || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>
      </div>

      {/* Header and Add Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <Receipt size={18} className="text-brand-purple" />
            <span>Billing Claims & Operational Invoicing</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Submit milestone and progress payment claims for executive approval and ZATCA clearance</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreateClaim && boqCertifiedTotal > previousCumulativeVal && (
            <ActionButton
              icon={Layers}
              variant="secondary"
              disabled={generatingBoqIpc || project.hasPendingIpc}
              onClick={handleGenerateBoqIpc}
            >
              {generatingBoqIpc ? "Valuing BOQ..." : `Value IPC from BOQ (SAR ${boqCertifiedTotal.toLocaleString()})`}
            </ActionButton>
          )}
          {canCreateClaim && (
            <ActionButton
              icon={showForm ? X : Plus}
              variant={showForm ? "outline" : "primary"}
              onClick={() => setShowForm(!showForm)}
            >
              {showForm ? "Cancel" : "Create Invoice Request"}
            </ActionButton>
          )}
        </div>
      </div>

      {/* Inline Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-slate-50 border border-indigo-200 rounded-xl p-6 space-y-4 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <h4 className="text-sm font-bold text-brand-purple flex items-center gap-1.5">
              <Plus size={14} /> New Progress Billing Request
            </h4>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-400 hover:text-slate-600 font-bold"
            >
              ✕
            </button>
          </div>
          
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Request Type</label>
              <select
                value={formData.requestType}
                onChange={(e) => setFormData({ ...formData, requestType: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="PROGRESS_BILLING">Cumulative Progress Billing (IPC)</option>
                <option value="MILESTONE_COMPLETION">Milestone Completion</option>
                <option value="ADVANCE_PAYMENT">Advance Payment</option>
                <option value="RETENTION_RELEASE">Retention Release</option>
                <option value="MANUAL">Manual Billing Claim</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Associated Milestone (Optional)</label>
              <select
                value={formData.milestoneId}
                onChange={(e) => setFormData({ ...formData, milestoneId: e.target.value, stageId: "" })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="">-- General Project Billing --</option>
                {allMilestones.map((m: any) => (
                  <option key={m.id} value={m.id}>{m.code} - {m.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Associated Stage (Optional)</label>
              <select
                value={formData.stageId}
                onChange={(e) => setFormData({ ...formData, stageId: e.target.value })}
                disabled={!availableStages.length}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple disabled:bg-slate-100 disabled:opacity-60"
              >
                <option value="">-- No specific stage --</option>
                {availableStages.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.code} - {s.name} ({s.progress}%)</option>
                ))}
              </select>
            </div>

            {formData.requestType === "PROGRESS_BILLING" ? (
              <>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Cumulative Work Completed (SAR) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    placeholder={`e.g. ${(previousCumulativeVal + 50000).toFixed(2)}`}
                    value={formData.cumulativeWorkVal}
                    onChange={(e) => setFormData({ ...formData, cumulativeWorkVal: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                  />
                  <span className="text-[11px] text-slate-400 mt-0.5 block">
                    Previous certified cumulative: <strong className="text-slate-700">{isFinancialMasked?"Finance calculates this value":`SAR ${previousCumulativeVal.toLocaleString()}`}</strong>
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Retention Deduction Rate (%) <span className="font-normal text-slate-400">(Default: {defaultRetentionRate}%)</span>
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    readOnly={!canOverrideRetention}
                    placeholder={String(defaultRetentionRate)}
                    value={formData.retentionRate}
                    onChange={(e) => setFormData({ ...formData, retentionRate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple read-only:bg-slate-100 read-only:text-slate-600"
                  />
                  <span className="text-[11px] text-slate-400 mt-0.5 block">
                    {canOverrideRetention
                      ? `Default contractual rate is ${defaultRetentionRate}%. Overrides are audited and require second-person approval.`
                      : `Locked at project default (${defaultRetentionRate}%). Changing retention requires Project or Finance approval authority.`}
                  </span>
                </div>

                {canOverrideRetention && isRetentionOverridden && (
                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-amber-800 mb-1">
                      Retention Override Reason (Default {defaultRetentionRate}% → {retRateNum}%)
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      placeholder="Document contractual addendum or executive authorization for retention change..."
                      value={formData.retentionOverrideReason}
                      onChange={(e) => setFormData({ ...formData, retentionOverrideReason: e.target.value })}
                      className="w-full px-3 py-2 bg-amber-50/40 border border-amber-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-300"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Advance Payment Recovery (SAR)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={formData.advanceDeducted}
                    onChange={(e) => setFormData({ ...formData, advanceDeducted: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                  />
                  <span className="text-[11px] text-slate-400 mt-0.5 block">Deduction against mobilization advance</span>
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Billing Amount (SAR) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="e.g. 50000"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Claimed Physical Progress %</label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                placeholder="e.g. 25"
                value={formData.progressPercent}
                onChange={(e) => setFormData({ ...formData, progressPercent: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div className={formData.requestType === "PROGRESS_BILLING" ? "md:col-span-2" : "md:col-span-1"}>
              <label className="block text-xs font-bold text-slate-700 mb-1">Description / Notes</label>
              <input
                type="text"
                placeholder="e.g. Substructure & concrete pouring interim progress certificate"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>
          </div>

          {project.hasPendingIpc&&<p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">Review the pending cumulative claim before submitting its successor.</p>}
      {/* Real-time IPC Calculation Summary Box */}
          {!isFinancialMasked && formData.requestType === "PROGRESS_BILLING" && cumValNum > 0 && (
            <div className="p-4 bg-indigo-50/80 border border-indigo-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between border-b border-indigo-100 pb-2">
                <h5 className="text-xs font-bold text-brand-purple uppercase tracking-wider flex items-center gap-1.5">
                  <Receipt size={15} /> Cumulative Interim Payment Certificate (IPC) Formula Breakdown
                </h5>
                <span className="text-[11px] font-mono font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded">
                  FIDIC Red Book / Standard EPC Formula
                </span>
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-indigo-100 font-mono text-xs space-y-1.5 shadow-xs">
                <div className="flex justify-between items-center text-slate-700">
                  <span>Gross Cumulative Work:</span>
                  <strong className="text-slate-900">SAR {cumValNum.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-600">
                  <span>- Previous Approved Work:</span>
                  <span className="text-slate-700">- SAR {previousCumulativeVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between items-center text-indigo-900 font-bold border-t border-slate-100 pt-1.5">
                  <span>= Current Period Work:</span>
                  <span>SAR {currentWorkVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between items-center text-amber-700">
                  <span>Less: Retention ({retRateNum}%):</span>
                  <span>- SAR {retentionDeducted.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between items-center text-purple-700">
                  <span>Less: Advance Payment Recovery:</span>
                  <span>- SAR {advanceDeducted.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between items-center text-emerald-700 font-semibold text-sm border-t-2 border-indigo-100 pt-2 bg-emerald-50/60 p-2 rounded-lg">
                  <span>= Net Billed Amount (SAR):</span>
                  <span>SAR {ipcNetPayable.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <ActionButton
              type="button"
              variant="outline"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              icon={CheckCircle2}
              variant="primary"
              disabled={submitting || (formData.requestType === "PROGRESS_BILLING" && project.hasPendingIpc)}
              loading={submitting}
            >
              {submitting ? "Submitting..." : "Submit Billing Request"}
            </ActionButton>
          </div>
        </form>
      )}

      {/* ZATCA Phase 2 Clearance & Rendered 9-Tag QR Inline Enterprise Card */}
      {zatcaModalData && (
        <div className="w-full bg-white rounded-2xl border border-emerald-200 shadow-sm p-6 space-y-4 animate-fade-in mb-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <ShieldCheck size={22} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ZATCA Phase 2 Cryptographic Clearance & 9-Tag TLV QR
                </h3>
                <p className="text-xs text-slate-500 font-mono">Invoice Reference: {zatcaModalData.invoice?.code}</p>
              </div>
            </div>
            <button
              onClick={() => setZatcaModalData(null)}
              className="text-slate-400 hover:text-slate-600 font-bold p-1.5 cursor-pointer text-sm rounded-lg hover:bg-slate-100"
            >
              ✕
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
            <div className="flex flex-col items-center justify-center p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              {zatcaModalData.qrSvg ? (
                <img alt="ZATCA QR Code"
                  className="w-48 h-48 bg-white p-2 border border-slate-300 rounded-xl shadow-xs"
                  src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(zatcaModalData.qrSvg)}
                />
              ) : zatcaModalData.qrDataUrl ? (
                <img
                  src={zatcaModalData.qrDataUrl}
                  alt="ZATCA QR Code"
                  className="w-48 h-48 bg-white p-2 border border-slate-300 rounded-xl shadow-xs"
                />
              ) : (
                <div className="w-48 h-48 bg-white p-4 border border-slate-300 rounded-xl flex items-center justify-center text-xs text-slate-400 font-mono">
                  Phase 2 QR Generated
                </div>
              )}
              <span className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2.5 py-1 rounded-full">
                9-Tag Standard Phase 2 TLV QR Code
              </span>
            </div>

            <div className="md:col-span-2 space-y-3 text-xs font-mono">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <span className="text-[11px] font-sans font-semibold text-slate-500 block">ZATCA Cryptographic Invoice UUID:</span>
                <span className="font-bold text-slate-800 break-all select-all text-xs font-mono">{zatcaModalData.uuid || zatcaModalData.invoice?.zatcaUuid}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <span className="text-[11px] font-sans font-semibold text-slate-500 block">Invoice SHA-256 Hash:</span>
                <span className="font-bold text-slate-800 break-all select-all text-xs font-mono">{zatcaModalData.invoiceHash || zatcaModalData.invoice?.zatcaInvoiceHash}</span>
              </div>
              {zatcaModalData.journalEntry && (
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-emerald-900 text-xs font-sans">
                  <strong>Automated SOCPA GL Posted:</strong> Journal Entry <span className="font-mono font-bold">{zatcaModalData.journalEntry.code}</span>
                  {Array.isArray(zatcaModalData.journalEntry.lines) && zatcaModalData.journalEntry.lines.length > 0 && (
                    <span className="font-mono ms-1">
                      ({zatcaModalData.journalEntry.lines
                        .map((l: any) => `${Number(l.debit) > 0 ? "Dr" : "Cr"} ${l.account?.code || l.accountId}`)
                        .join(" / ")})
                    </span>
                  )}.
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <ActionButton variant="primary" onClick={() => setZatcaModalData(null)}>
              Done / Close
            </ActionButton>
          </div>
        </div>
      )}

      {/* Invoice Requests Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {invoiceRequests.length === 0 ? (
          <EmptyState
            title="No Billing Requests Logged"
            description="Create your first milestone or stage billing request to initiate the invoicing process."
            icon={Receipt}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => setShowForm(true)}
              >
                Create Invoice Request
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs border-collapse">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3.5">Code</th>
                  <th className="px-5 py-3.5">Description</th>
                  <th className="px-5 py-3.5">Stage / Milestone</th>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-5 py-3.5 text-end">Amount (SAR)</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-end">ZATCA Clearance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoiceRequests.map((r: any) => {
                  const inv = r.invoices && r.invoices.length > 0 ? r.invoices[0] : null;
                  const isCleared = inv?.zatcaClearanceStatus === "CLEARED";
                  const isExpanded = !!expandedIpcIds[r.id];

                  return (
                    <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">{r.code || "INV-REQ"}</td>
                      <td className="px-5 py-3.5 text-slate-800 font-medium">
                        <div className="flex items-center gap-2">
                          <span>{r.description || "Progress Billing"}</span>
                          {(Number(r.cumulativeWorkVal || 0) > 0 || r.requestType === "QUANTITY") && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-bold bg-indigo-50 text-brand-purple border border-indigo-200">
                              {r.requestType === "QUANTITY" ? "Measurement Claim" : "IPC Claim"}
                            </span>
                          )}
                        </div>

                        {!isFinancialMasked && (Number(r.cumulativeWorkVal || 0) > 0 || r.requestType === "QUANTITY") ? (
                          <div className="mt-1">
                            <button
                              type="button"
                              onClick={() => toggleIpcExpand(r.id)}
                              className="text-[11px] font-mono font-bold text-brand-purple hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>{isExpanded ? "Hide IPC Formula" : "View IPC Formula Breakdown"}</span>
                              {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                            </button>

                            {isExpanded && (
                              <div className="mt-2 p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-1 text-[11px] font-mono">
                                <div className="font-bold text-brand-purple font-sans mb-1 text-xs">
                                  Cumulative IPC Formula Breakdown:
                                </div>
                                <div className="flex justify-between text-slate-700">
                                  <span>Gross Cumulative Work:</span>
                                  <strong className="text-slate-900">SAR {Number(r.cumulativeWorkVal).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                                </div>
                                <div className="flex justify-between text-slate-600">
                                  <span>- Previous Approved Work:</span>
                                  <span>- SAR {Number(r.previousWorkVal || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-indigo-900 font-bold border-t border-slate-200/60 pt-1">
                                  <span>= Current Period Work:</span>
                                  <span>SAR {Number(r.currentWorkVal || r.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-amber-700">
                                  <span>
                                    Less: Retention ({Number(r.retentionRate ?? 10)}%):
                                    {r.retentionDefaultRate !== null &&
                                      r.retentionDefaultRate !== undefined &&
                                      Math.abs(Number(r.retentionRate) - Number(r.retentionDefaultRate)) > 1e-6 && (
                                        <span className="ml-1.5 text-[10px] font-semibold text-amber-900">
                                          [Override from {Number(r.retentionDefaultRate)}%]
                                        </span>
                                      )}
                                  </span>
                                  <span>- SAR {Number(r.retentionDeducted || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                {r.retentionOverrideReason && (
                                  <div className="text-[10px] text-amber-800 italic">
                                    Override reason: {r.retentionOverrideReason}
                                  </div>
                                )}
                                {Number(r.advanceDeducted || 0) > 0 && (
                                  <div className="flex justify-between text-purple-700">
                                    <span>Less: Advance Payment Recovery:</span>
                                    <span>- SAR {Number(r.advanceDeducted).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                  </div>
                                )}
                                <div className="flex justify-between text-emerald-700 font-semibold border-t border-indigo-200 pt-1 text-xs bg-emerald-50/50 p-1.5 rounded">
                                  <span>= Net Billed Amount (SAR):</span>
                                  <span>SAR {Number(r.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : r.progressPercent ? (
                          <span className="text-[11px] text-slate-400 font-mono block">({r.progressPercent}% progress)</span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {r.stage?.name || r.milestone?.name || "General Project"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-500">{formatSafe(r.createdAt, "MMM d, yyyy")}</td>
                      <td className="px-5 py-3.5 text-slate-900 font-bold font-mono text-end">
                        {isFinancialMasked ? "***" : `SAR ${Number(r.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusBadge
                          status={r.status || "PENDING"}
                          variant={
                            r.status === "APPROVED" || r.status === "INVOICED"
                              ? "success"
                              : r.status === "PENDING"
                              ? "warning"
                              : "neutral"
                          }
                        />
                      </td>
                      <td className="px-5 py-3.5 text-end">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handlePrintIpcPdf(r.id)}
                            title="Print Bilingual FIDIC IPC Certificate PDF"
                            className="inline-flex items-center gap-1 px-2 py-1.5 bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-brand-purple border border-slate-200 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            <Printer size={12} />
                            <span>IPC PDF</span>
                          </button>
                          {inv ? (
                            isCleared ? (
                              <button
                                type="button"
                                onClick={() => handleZatcaSign(inv.id)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                                title="Click to view Phase 2 TLV QR Code"
                              >
                                <ShieldCheck size={13} className="text-emerald-600" />
                                <span>ZATCA Cleared</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleZatcaSign(inv.id)}
                                disabled={signingInvoiceId === inv.id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <QrCode size={13} />
                                <span>{signingInvoiceId === inv.id ? "Signing..." : "Submit to ZATCA"}</span>
                              </button>
                            )
                          ) : r.status === "APPROVED" ? (
                            <Link
                              to={`/finance/invoices/new?requestId=${r.id}&clientId=${project.clientId || project.contract?.clientId || ""}&amount=${r.amount}&description=${encodeURIComponent(r.description || "")}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-lg text-[11px] font-bold transition-colors"
                            >
                              <span>Issue Invoice</span>
                              <ArrowRight size={12} />
                            </Link>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono">
                              {r.status === "REJECTED" ? "Rejected" : "Awaiting Approval"}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
