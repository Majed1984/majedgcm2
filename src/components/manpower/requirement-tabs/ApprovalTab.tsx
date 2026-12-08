import React, { useState, useEffect } from "react";
import { apiFetch } from "../../../lib/apiFetch";
import { hasPermission } from "../../../lib/erp-engines";
import { getSafeActiveRole } from "../../../lib/manpower-money";
import { CheckCircle2, AlertCircle, Clock } from "lucide-react";
import { ApprovalAuthorityBanner } from "../../SharedComponents";

export default function ApprovalTab({ requirementId }: { requirementId: string }) {
  const [pendingTimesheets, setPendingTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const activeRole = getSafeActiveRole();
  const canApprove = hasPermission(activeRole, "manpower", "approve");

  useEffect(() => {
    fetchPending();
  }, [requirementId]);

  const fetchPending = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/timesheets`);
      if (res.ok) {
        const data = await res.json();
        const pending = (data.items || []).filter((ts: any) =>
          ["PENDING_VERIFICATION", "PENDING_APPROVAL", "SUBMITTED", "UNDER_REVIEW", "CLIENT_SIGNED", "DRAFT"].includes(ts.status)
        );
        setPendingTimesheets(pending);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string, status: 'APPROVED' | 'REJECTED' | 'DRAFT') => {
    setActionError(null);
    try {
      const endpoint =
        status === "APPROVED"
          ? `/api/manpower/group-timesheets/${id}/approve`
          : `/api/manpower/group-timesheets/${id}`;
      const res = await apiFetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify({
          status,
          comments:
            status === "APPROVED"
              ? "Approved via Requirement Workspace"
              : status === "REJECTED"
                ? "Rejected via Requirement Workspace"
                : "Sent back to Draft for correction"
        })
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        setActionError(errBody.error || `Action failed (HTTP ${res.status})`);
        return;
      }
      fetchPending();
    } catch (err: any) {
      console.error(err);
      setActionError(err?.message || "Failed to process approval action");
    }
  };

  if (loading) return <div className="p-12 text-center text-slate-500">Loading approvals...</div>;

  return (
    <div className="space-y-6">
      <ApprovalAuthorityBanner
        workflowKey="timesheet"
        currentRole={activeRole}
      />
      <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
        <div>
          <h3 className="font-bold text-slate-800">Pending Approvals</h3>
          <p className="text-sm text-slate-500">Review and approve items for this requirement</p>
        </div>
      </div>

      {actionError && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          <AlertCircle size={16} className="shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-sm text-start">
          <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-5 py-3.5 text-start">Type</th>
              <th className="px-5 py-3.5 text-start">Reference</th>
              <th className="px-5 py-3.5 text-start">Details</th>
              <th className="px-5 py-3.5 text-start">Status</th>
              <th className="px-5 py-3.5 text-end">Actions</th>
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
              pendingTimesheets.map(ts => (
                <tr key={ts.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4">
                    <div className="font-bold text-slate-800">Timesheet</div>
                  </td>
                  <td className="px-6 py-4 font-bold text-slate-600">{ts.code}</td>
                  <td className="px-6 py-4 text-slate-600">
                    <div>Period: {new Date(ts.period_start).toLocaleDateString()} - {new Date(ts.period_end).toLocaleDateString()}</div>
                    <div className="text-xs">Reg: {ts.total_regular_hours} | OT: {ts.total_overtime_hours}</div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="px-2 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-lg text-xs font-bold">
                      {ts.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    {canApprove ? (
                      <div className="flex justify-end gap-2">
                        <button onClick={() => handleApprove(ts.id, 'APPROVED')} className="px-3 py-1 bg-emerald-600 text-white rounded font-bold text-xs hover:bg-emerald-700">Approve</button>
                        <button onClick={() => handleApprove(ts.id, 'DRAFT')} className="px-3 py-1 bg-slate-200 text-slate-800 rounded font-bold text-xs hover:bg-slate-300">Send Back</button>
                        <button onClick={() => handleApprove(ts.id, 'REJECTED')} className="px-3 py-1 bg-rose-600 text-white rounded font-bold text-xs hover:bg-rose-700">Reject</button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Approval role required</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}
