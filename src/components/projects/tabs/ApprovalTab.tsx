import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import { useState } from "react";
import { formatSafe } from "../../../lib/dateUtils";
import { CheckCircle2, Clock, Check, AlertCircle, Settings, ShieldCheck, XCircle, FileDiff } from "lucide-react";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { shouldMask, hasPermission } from "../../../lib/erp-engines";
import { apiFetch } from "../../../lib/api";

const getRole = () => sessionRoleValue() || "Viewer";

export default function ApprovalTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canApproveStage = hasPermission(role, "projects", "approve");
  const canApproveCommercial = hasPermission(role, "finance", "approve") || hasPermission(role, "projects", "approve");

  const [processingId, setProcessingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejectingKey, setRejectingKey] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Collect stages needing progress approval
  const pendingStages: Array<{ milestone: any; stage: any }> = [];
  (project.milestones || []).forEach((m: any) => {
    (m.stages || []).forEach((s: any) => {
      const progress = Number(s.progress || 0);
      const approvedProgress = Number(s.approvedProgress || 0);
      if (progress > approvedProgress) {
        pendingStages.push({ milestone: m, stage: s });
      }
    });
  });

  // Pending invoice requests & variation orders
  const pendingInvoices = (project.invoiceRequests || []).filter((r: any) => r.status === "PENDING");
  const pendingAmendments = (project.amendments || []).filter((a: any) => a.status === "PENDING");

  const handleApproveStage = async (stageId: string, currentProgress: number) => {
    setError(null);
    setProcessingId(`stage-${stageId}`);
    try {
      const res = await apiFetch(`/api/stages/${stageId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvedProgress: currentProgress }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to approve stage progress");
      }
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Approval failed");
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveInvoice = async (invoiceRequestId: string) => {
    setError(null);
    setProcessingId(`inv-${invoiceRequestId}`);
    try {
      const res = await apiFetch(`/api/invoice-requests/${invoiceRequestId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || err.message || "Failed to approve billing claim.");
      }
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Approval failed");
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectInvoice = async (invoiceRequestId: string) => {
    const reason = rejectReason.trim() || "Rejected during gate review";
    setError(null);
    setProcessingId(`inv-${invoiceRequestId}`);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/billing/${invoiceRequestId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to reject billing request");
      }
      setRejectingKey(null);
      setRejectReason("");
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Rejection failed");
    } finally {
      setProcessingId(null);
    }
  };

  const handleAmendmentAction = async (amdId: string, action: "approve" | "reject") => {
    const reason = action === "reject" ? (rejectReason.trim() || "Rejected during review") : "";
    setError(null);
    setProcessingId(`amd-${amdId}`);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/amendments/${amdId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: action === "reject" ? JSON.stringify({ reason }) : undefined,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to ${action} variation order`);
      }
      setRejectingKey(null);
      setRejectReason("");
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Action failed");
    } finally {
      setProcessingId(null);
    }
  };

  const totalPending = pendingStages.length + pendingInvoices.length + pendingAmendments.length;

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <Settings size={18} className="text-brand-purple" />
            <span>Project Baseline & Gate Sign-Off Center</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Review and sign-off on unapproved stage execution progress and billing claims
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 text-xs font-bold rounded-full ${
              totalPending > 0 
                ? "bg-amber-50 text-amber-800 border border-amber-200" 
                : "bg-emerald-50 text-emerald-800 border border-emerald-200"
            }`}
          >
            {totalPending} Action Item{totalPending !== 1 ? "s" : ""} Pending Sign-Off
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Section 1: Stage Progress Approvals */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Clock size={16} className="text-brand-purple" />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Stage Progress Approvals ({pendingStages.length})
            </h4>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">Claimed work pending engineer sign-off</span>
        </div>

        {pendingStages.length === 0 ? (
          <EmptyState
            title="All Stage Progress is Fully Approved"
            description="No unapproved stage execution variances reported. All progress claims are in sync."
            icon={CheckCircle2}
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingStages.map(({ milestone, stage }) => (
              <div key={stage.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded">
                      {stage.code}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 bg-slate-100 text-slate-600 rounded font-medium">
                      {milestone.code} - {milestone.name}
                    </span>
                  </div>
                  <h5 className="font-bold text-slate-900 text-xs">{stage.name}</h5>
                  <p className="text-[11px] text-slate-500">{stage.description || "No description provided."}</p>
                </div>

                <div className="flex items-center gap-6">
                  <div className="text-end">
                    <div className="text-[11px] uppercase font-bold text-slate-400">Approved vs Claimed</div>
                    <div className="text-xs font-bold text-slate-700">
                      <span className="text-slate-400 font-mono">{stage.approvedProgress || 0}%</span> →{" "}
                      <span className="text-brand-purple font-mono font-semibold">{stage.progress}%</span>
                    </div>
                  </div>

                  {canApproveStage ? (
                    <ActionButton
                      icon={Check}
                      variant="primary"
                      loading={processingId === `stage-${stage.id}`}
                      onClick={() => handleApproveStage(stage.id, stage.progress)}
                    >
                      {processingId === `stage-${stage.id}` ? "Approving..." : "Approve Progress"}
                    </ActionButton>
                  ) : (
                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600">
                      Approver Authority Required
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Invoice Request Approvals */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-brand-purple" />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Invoice & Billing Approvals ({pendingInvoices.length})
            </h4>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">Requires commercial approval for invoice creation</span>
        </div>

        {pendingInvoices.length === 0 ? (
          <EmptyState
            title="No Pending Invoice Requests"
            description="All billing requests have been reviewed, approved, or converted to ZATCA tax invoices."
            icon={CheckCircle2}
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingInvoices.map((inv: any) => (
              <div key={inv.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded">
                      {inv.code}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded font-bold">
                      {inv.requestType || "PROGRESS_BILLING"}
                    </span>
                    <span className="text-[11px] text-slate-400">{formatSafe(inv.createdAt, "MMM d, yyyy")}</span>
                  </div>
                  <h5 className="font-bold text-slate-900 text-xs">{inv.description || "Progress Billing Claim"}</h5>
                  <p className="text-[11px] text-slate-500">
                    Target: <strong className="text-slate-700">{inv.stage?.name || inv.milestone?.name || "General Project Delivery"}</strong>
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center gap-6">
                    <div className="text-end">
                      <div className="text-[11px] uppercase font-bold text-slate-400">Requested Amount</div>
                      <div className="text-sm font-mono font-bold text-slate-900">
                        {isFinancialMasked ? "***" : `SAR ${Number(inv.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
                      </div>
                    </div>

                    {canApproveCommercial ? (
                      <div className="flex items-center gap-2">
                        <ActionButton
                          type="button"
                          icon={XCircle}
                          variant="outline"
                          loading={processingId === `inv-${inv.id}`}
                          onClick={() => {
                            setRejectingKey(rejectingKey === `inv-${inv.id}` ? null : `inv-${inv.id}`);
                            setRejectReason("");
                          }}
                          className="text-rose-700 border-rose-200 hover:bg-rose-50"
                        >
                          Reject
                        </ActionButton>
                        <ActionButton
                          type="button"
                          icon={Check}
                          variant="primary"
                          loading={processingId === `inv-${inv.id}`}
                          onClick={() => handleApproveInvoice(inv.id)}
                        >
                          {processingId === `inv-${inv.id}` ? "Approving..." : "Approve Claim"}
                        </ActionButton>
                      </div>
                    ) : (
                      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600">
                        Finance / Project Approver Required
                      </span>
                    )}
                  </div>
                  {rejectingKey === `inv-${inv.id}` && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 w-full justify-end">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Rejection reason for billing claim..."
                        className="px-3 py-1.5 border border-rose-200 rounded-lg text-xs bg-white min-w-[220px]"
                      />
                      <ActionButton
                        type="button"
                        variant="primary"
                        disabled={processingId === `inv-${inv.id}` || !rejectReason.trim()}
                        onClick={() => handleRejectInvoice(inv.id)}
                      >
                        Confirm Reject
                      </ActionButton>
                      <ActionButton
                        type="button"
                        variant="outline"
                        onClick={() => setRejectingKey(null)}
                      >
                        Cancel
                      </ActionButton>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 3: Pending Variation Orders */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <FileDiff size={16} className="text-brand-purple" />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Variation Order Approvals ({pendingAmendments.length})
            </h4>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">Contract value change orders (SoD enforced)</span>
        </div>

        {pendingAmendments.length === 0 ? (
          <EmptyState
            title="No Pending Variation Orders"
            description="All contract amendments and scope variation orders have been processed."
            icon={CheckCircle2}
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingAmendments.map((amd: any) => (
              <div key={amd.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded">
                      {amd.code}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded font-bold">
                      {amd.type}
                    </span>
                  </div>
                  <h5 className="font-bold text-slate-900 text-xs">{amd.description}</h5>
                  {amd.reason && <p className="text-[11px] text-slate-500">Justification: {amd.reason}</p>}
                </div>

                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center gap-4">
                    <div className="text-end">
                      <div className="text-[11px] uppercase font-bold text-slate-400">Value Delta</div>
                      <div className={`text-sm font-mono font-bold ${Number(amd.valueChange || 0) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                        {isFinancialMasked ? "***" : `${Number(amd.valueChange || 0) >= 0 ? "+" : ""}SAR ${Number(amd.valueChange || 0).toLocaleString()}`}
                      </div>
                    </div>
                    {canApproveCommercial ? (
                      <div className="flex items-center gap-2">
                        <ActionButton
                          type="button"
                          icon={XCircle}
                          variant="outline"
                          loading={processingId === `amd-${amd.id}`}
                          onClick={() => {
                            setRejectingKey(rejectingKey === `amd-${amd.id}` ? null : `amd-${amd.id}`);
                            setRejectReason("");
                          }}
                          className="text-rose-700 border-rose-200 hover:bg-rose-50"
                        >
                          Reject
                        </ActionButton>
                        <ActionButton
                          type="button"
                          icon={Check}
                          variant="primary"
                          loading={processingId === `amd-${amd.id}`}
                          onClick={() => handleAmendmentAction(amd.id, "approve")}
                        >
                          Approve VO
                        </ActionButton>
                      </div>
                    ) : (
                      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600">
                        Commercial Approver Required
                      </span>
                    )}
                  </div>
                  {rejectingKey === `amd-${amd.id}` && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 w-full justify-end">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Rejection reason for Variation Order..."
                        className="px-3 py-1.5 border border-rose-200 rounded-lg text-xs bg-white min-w-[220px]"
                      />
                      <ActionButton
                        type="button"
                        variant="primary"
                        disabled={processingId === `amd-${amd.id}` || !rejectReason.trim()}
                        onClick={() => handleAmendmentAction(amd.id, "reject")}
                      >
                        Confirm Reject
                      </ActionButton>
                      <ActionButton
                        type="button"
                        variant="outline"
                        onClick={() => setRejectingKey(null)}
                      >
                        Cancel
                      </ActionButton>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
