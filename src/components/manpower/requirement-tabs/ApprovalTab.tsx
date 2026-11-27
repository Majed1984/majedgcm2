import React, { useState, useEffect } from "react";
import { apiFetch } from "../../../lib/apiFetch";
import { CheckCircle2, AlertCircle, ShieldCheck, Send, XCircle, Ban } from "lucide-react";

export default function ApprovalTab({
  requirementId,
  activeRole,
  req,
  onUpdate,
}: {
  requirementId: string;
  activeRole?: string;
  req?: any;
  onUpdate?: () => void;
}) {
  const [pendingTimesheets, setPendingTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [showCancelInput, setShowCancelInput] = useState(false);
  const [cancellationReason, setCancellationReason] = useState("");

  useEffect(() => {
    if (requirementId) {
      fetchPending();
    }
  }, [requirementId]);

  const fetchPending = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/timesheets`);
      if (res.ok) {
        const data = await res.json();
        const pending = (data.items || []).filter(
          (ts: any) =>
            ts.status === "PENDING_APPROVAL" ||
            ts.status === "PENDING_VERIFICATION" ||
            ts.status === "SUBMITTED"
        );
        setPendingTimesheets(pending);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleRequirementAction = async (
    action: "submit" | "approve" | "reject" | "cancel",
    body: Record<string, any> = {}
  ) => {
    setActionLoading(action);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Failed to ${action} requirement`);
      }
      setActionSuccess(`Requirement ${action}ed successfully.`);
      setShowRejectInput(false);
      setShowCancelInput(false);
      setRejectionReason("");
      setCancellationReason("");
      onUpdate?.();
    } catch (err: any) {
      setActionError(err.message || `Failed to ${action} requirement`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleApprove = async (id: string, status: "APPROVED" | "REJECTED" | "DRAFT") => {
    try {
      await apiFetch(`/api/manpower/group-timesheets/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, comments: "Processed via Requirement Workspace" }),
      });
      fetchPending();
      onUpdate?.();
    } catch (err) {
      console.error(err);
    }
  };

  const reqStatus = (req?.status || "DRAFT").toUpperCase();

  return (
    <div className="space-y-6">
      {/* Requirement Lifecycle Approval Controls */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-slate-800 flex items-center gap-2">
              <ShieldCheck size={18} className="text-indigo-600" />
              <span>Requirement Approval & Governance</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Current Status: <span className="font-bold text-slate-800">{reqStatus}</span>
              {activeRole ? ` • Active Role: ${activeRole}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reqStatus === "DRAFT" && (
              <button
                onClick={() => handleRequirementAction("submit")}
                disabled={!!actionLoading}
                className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send size={14} />
                {actionLoading === "submit" ? "Submitting..." : "Submit for Approval"}
              </button>
            )}

            {reqStatus === "PENDING_APPROVAL" && (
              <>
                <button
                  onClick={() => handleRequirementAction("approve")}
                  disabled={!!actionLoading}
                  className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <CheckCircle2 size={14} />
                  {actionLoading === "approve" ? "Approving..." : "Approve Requirement"}
                </button>
                <button
                  onClick={() => {
                    setShowRejectInput(!showRejectInput);
                    setShowCancelInput(false);
                  }}
                  disabled={!!actionLoading}
                  className="px-4 py-2 bg-rose-600 text-white rounded-lg text-xs font-bold hover:bg-rose-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <XCircle size={14} />
                  Reject Requirement
                </button>
              </>
            )}

            {reqStatus !== "CANCELLED" && reqStatus !== "COMPLETED" && (
              <button
                onClick={() => {
                  setShowCancelInput(!showCancelInput);
                  setShowRejectInput(false);
                }}
                disabled={!!actionLoading}
                className="px-3 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-100 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Ban size={14} />
                Cancel Requirement
              </button>
            )}
          </div>
        </div>

        {actionError && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs font-semibold flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{actionError}</span>
          </div>
        )}

        {actionSuccess && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 size={15} />
            <span>{actionSuccess}</span>
          </div>
        )}

        {showRejectInput && (
          <div className="p-4 bg-rose-50/50 border border-rose-200 rounded-lg space-y-3">
            <label className="block text-xs font-bold text-rose-800">Rejection Reason *</label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Specify reason for rejecting this requirement..."
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                className="flex-1 px-3 py-2 border border-rose-300 rounded-lg text-xs bg-white"
              />
              <button
                onClick={() => handleRequirementAction("reject", { rejection_reason: rejectionReason })}
                disabled={!rejectionReason.trim() || !!actionLoading}
                className="px-4 py-2 bg-rose-600 text-white rounded-lg text-xs font-bold hover:bg-rose-700 disabled:opacity-50"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        )}

        {showCancelInput && (
          <div className="p-4 bg-slate-100 border border-slate-300 rounded-lg space-y-3">
            <label className="block text-xs font-bold text-slate-800">Cancellation Reason *</label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Specify reason for cancelling this requirement..."
                value={cancellationReason}
                onChange={(e) => setCancellationReason(e.target.value)}
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
              />
              <button
                onClick={() => handleRequirementAction("cancel", { cancellation_reason: cancellationReason })}
                disabled={!cancellationReason.trim() || !!actionLoading}
                className="px-4 py-2 bg-slate-800 text-white rounded-lg text-xs font-bold hover:bg-slate-900 disabled:opacity-50"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pending Timesheets Approval Section */}
      <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <h3 className="font-bold text-slate-800">Pending Timesheet Approvals</h3>
          <p className="text-sm text-slate-500">Review and approve group timesheets for this requirement</p>
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-slate-500">Loading approvals...</div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-6 py-4 font-bold text-slate-700">Type</th>
                <th className="px-6 py-4 font-bold text-slate-700">Reference</th>
                <th className="px-6 py-4 font-bold text-slate-700">Details</th>
                <th className="px-6 py-4 font-bold text-slate-700">Status</th>
                <th className="px-6 py-4 font-bold text-slate-700 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pendingTimesheets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                    <div className="w-12 h-12 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-3">
                      <CheckCircle2 size={24} />
                    </div>
                    No items pending approval.
                  </td>
                </tr>
              ) : (
                pendingTimesheets.map((ts) => (
                  <tr key={ts.id} className="hover:bg-slate-50">
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-800">Timesheet</div>
                    </td>
                    <td className="px-6 py-4 font-bold text-slate-600">{ts.code}</td>
                    <td className="px-6 py-4 text-slate-600">
                      <div>
                        Period: {new Date(ts.period_start).toLocaleDateString()} -{" "}
                        {new Date(ts.period_end).toLocaleDateString()}
                      </div>
                      <div className="text-xs">
                        Reg: {ts.total_regular_hours} | OT: {ts.total_overtime_hours}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="px-2 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-lg text-xs font-bold">
                        {ts.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleApprove(ts.id, "APPROVED")}
                          className="px-3 py-1 bg-emerald-600 text-white rounded font-bold text-xs hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleApprove(ts.id, "DRAFT")}
                          className="px-3 py-1 bg-slate-200 text-slate-800 rounded font-bold text-xs hover:bg-slate-300"
                        >
                          Send Back
                        </button>
                        <button
                          onClick={() => handleApprove(ts.id, "REJECTED")}
                          className="px-3 py-1 bg-rose-600 text-white rounded font-bold text-xs hover:bg-rose-700"
                        >
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
