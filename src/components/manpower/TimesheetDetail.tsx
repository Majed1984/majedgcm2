import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, CheckCircle2, ShieldCheck, FileText, AlertCircle, 
  Calendar, Coins, Users, Landmark, Edit2, Save, X, RotateCcw, 
  MessageSquare, AlertTriangle, ShieldAlert, BadgeInfo 
} from "lucide-react";
import { format } from "date-fns";
import { WorkflowStepper, WorkflowStep } from "../SharedComponents";

export default function TimesheetDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [ts, setTs] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // Role detection
  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";
  const canApproveOrEdit = [
    "Admin",
    "System Admin",
    "MD / Executive Director",
    "HR / Payroll",
    "Manpower Manager",
    "Manager"
  ].includes(activeRole);

  // Editing state for hourly adjustments
  const [isEditing, setIsEditing] = useState(false);
  const [editableLines, setEditableLines] = useState<any[]>([]);

  // Send back revision comment
  const [showSendBackForm, setShowSendBackForm] = useState(false);
  const [sendBackComment, setSendBackComment] = useState("");

  const fetchDetails = () => {
    setLoading(true);
    setErrorMessage("");
    apiFetch(`/api/manpower/group-timesheets/${id}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => {
        if (!res.ok) throw new Error("Timesheet not found");
        return res.json();
      })
      .then((data) => {
        setTs(data);
        // Map lines for editing support
        if (data.lines) {
          setEditableLines(
            data.lines.map((l: any) => ({
              id: l.id,
              worker_id: l.worker_id,
              full_name: l.worker?.full_name,
              code: l.worker?.code,
              approved_regular_hours: l.regular_hours, // fallback default
              approved_overtime_hours: l.overtime_hours, // fallback default
              notes: l.notes || ""
            }))
          );
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setErrorMessage("Failed to fetch group timesheet. Make sure the record exists.");
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchDetails();
  }, [id, activeRole]);

  const handleStartEditing = () => {
    if (ts.lines) {
      setEditableLines(
        ts.lines.map((l: any) => ({
          id: l.id,
          worker_id: l.worker_id,
          full_name: l.worker?.full_name,
          code: l.worker?.code,
          approved_regular_hours: l.approved_regular_hours !== undefined ? l.approved_regular_hours : l.regular_hours,
          approved_overtime_hours: l.approved_overtime_hours !== undefined ? l.approved_overtime_hours : l.overtime_hours,
          notes: l.notes || ""
        }))
      );
    }
    setIsEditing(true);
    setSuccessMessage("");
    setErrorMessage("");
  };

  const handleHoursChange = (idx: number, field: string, val: string) => {
    const updated = [...editableLines];
    updated[idx] = { ...updated[idx], [field]: val };
    setEditableLines(updated);
  };

  const handleSaveAdjustments = async () => {
    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");

      const res = await apiFetch(`/api/manpower/group-timesheets/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          status: ts.status,
          workers: editableLines
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to save adjustments");
      }

      setSuccessMessage("Timesheet worker hours successfully adjusted and recalculated.");
      setIsEditing(false);
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "An error occurred while saving adjustments.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleApprove = () => {
    setActionLoading(true);
    setErrorMessage("");
    setSuccessMessage("");

    apiFetch(`/api/manpower/group-timesheets/${id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-user-role": activeRole
      },
      body: JSON.stringify({
        status: "APPROVED",
        approved_by: activeRole
      })
    })
      .then((res) => {
        if (!res.ok) throw new Error("Approval handshake failed");
        return res.json();
      })
      .then((updated) => {
        setTs(updated);
        setActionLoading(false);
        setSuccessMessage("Timesheet approved! Payroll-ready logs & Client invoicing entries have been successfully compiled.");
        fetchDetails();
      })
      .catch((err: any) => {
        console.error(err);
        setActionLoading(false);
        setErrorMessage(err.message || "Failed to complete timesheet approval.");
      });
  };

  const handleSendBack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendBackComment.trim()) {
      setErrorMessage("Please enter a revision reason or note to send back.");
      return;
    }

    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");

      const res = await apiFetch(`/api/manpower/group-timesheets/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          status: "REJECTED",
          comments: sendBackComment
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update timesheet status");
      }

      setSuccessMessage("Timesheet successfully sent back for revision with comments logged.");
      setShowSendBackForm(false);
      setSendBackComment("");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to send timesheet back.");
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="p-12 flex justify-center">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!ts) {
    return (
      <div className="p-6 text-center bg-white border border-slate-200 rounded-2xl">
        <AlertCircle className="mx-auto text-rose-500 mb-2" size={32} />
        <h3 className="font-bold text-slate-800">Timesheet Not Found</h3>
        <Link to="/manpower/group-timesheets" className="mt-4 inline-block text-sm text-indigo-600 font-semibold hover:underline">
          Back to Timesheets
        </Link>
      </div>
    );
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case "APPROVED":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "REJECTED":
        return "bg-rose-50 text-rose-700 border-rose-200";
      case "PENDING_VERIFICATION":
        return "bg-amber-50 text-amber-700 border-amber-200";
      default:
        return "bg-slate-50 text-slate-600 border-slate-200";
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Alert Banners */}
      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl flex items-start gap-3">
          <ShieldAlert className="shrink-0 mt-0.5" size={18} />
          <div>
            <p className="font-bold text-sm">Action Blocked</p>
            <p className="text-xs mt-1">{errorMessage}</p>
          </div>
        </div>
      )}

      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl flex items-start gap-3">
          <CheckCircle2 className="shrink-0 mt-0.5 text-emerald-600" size={18} />
          <div>
            <p className="font-bold text-sm">Success</p>
            <p className="text-xs mt-1">{successMessage}</p>
          </div>
        </div>
      )}

      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link
            to="/manpower/group-timesheets"
            className="p-2 border border-slate-200 text-slate-600 hover:text-indigo-600 rounded-xl hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-lg">{ts.code}</span>
              <span className={`px-2.5 py-0.5 border rounded-full text-xs font-bold ${getStatusColor(ts.status)}`}>
                {ts.status}
              </span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 mt-1">{ts.title}</h2>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {ts.status !== "APPROVED" && canApproveOrEdit && (
            <>
              {!isEditing ? (
                <button
                  onClick={handleStartEditing}
                  disabled={actionLoading}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-all shadow-sm"
                >
                  <Edit2 size={14} />
                  Adjust Hours
                </button>
              ) : (
                <button
                  onClick={() => setIsEditing(false)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-slate-200 hover:bg-rose-50 text-rose-600 rounded-xl text-xs font-bold transition-all"
                >
                  <X size={14} />
                  Discard
                </button>
              )}

              <button
                onClick={() => setShowSendBackForm(!showSendBackForm)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-rose-200 bg-rose-50/50 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-bold transition-all"
              >
                <MessageSquare size={14} />
                Send Back / Reject
              </button>

              <button
                onClick={handleApprove}
                disabled={actionLoading || isEditing}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold transition-all shadow-md disabled:opacity-50"
              >
                <CheckCircle2 size={16} />
                Approve & Push to Finance
              </button>
            </>
          )}
        </div>
      </div>

      {/* Persistent 4-step Timesheet Approval Workflow Stepper */}
      <WorkflowStepper
        steps={[
          {
            id: "draft",
            stepNumber: 1,
            label: "Draft Attendance Entry",
            subtitle: "Site Logs & Worker Roster",
            state: ts.status === "DRAFT" ? "current" : "completed",
          },
          {
            id: "verification",
            stepNumber: 2,
            label: "Supervisor Verification",
            subtitle: "Hours Auditing & Overtime Check",
            state: ts.status === "PENDING_VERIFICATION" ? "current" : ts.status === "DRAFT" ? "upcoming" : "completed",
          },
          {
            id: "approval",
            stepNumber: 3,
            label: "Executive Approval",
            subtitle: "HR & Commercial Sign-off",
            state: ts.status === "REJECTED" ? "rejected" : ts.status === "PENDING_APPROVAL" ? "current" : ts.status === "APPROVED" ? "completed" : "upcoming",
          },
          {
            id: "ready",
            stepNumber: 4,
            label: "Payroll & Billing Ready Queue",
            subtitle: "WPS SIF Export & Invoicing",
            state: ts.status === "APPROVED" ? "completed" : "upcoming",
            href: ts.status === "APPROVED" ? "/manpower/payroll-ready" : undefined,
          },
        ]}
        title="Timesheet Verification & Statutory Clearing Pipeline"
      />

      {/* Send Back Comment form */}
      {showSendBackForm && (
        <form onSubmit={handleSendBack} className="bg-rose-50/50 border border-rose-200 rounded-2xl p-6 space-y-4 animate-fade-in">
          <div className="flex items-center gap-2 text-rose-800">
            <AlertTriangle size={18} />
            <h4 className="font-bold text-sm">Provide Revision Instructions</h4>
          </div>
          <p className="text-xs text-rose-700">
            Please record a note explaining why this timesheet is sent back. This will be shown to the supervisor so they can make required corrections.
          </p>
          <div className="space-y-2">
            <textarea
              required
              rows={3}
              placeholder="e.g. Worker W-0012 was on leave on Tuesday. Please verify and correct the overtime hours log..."
              value={sendBackComment}
              onChange={(e) => setSendBackComment(e.target.value)}
              className="w-full p-3 bg-white border border-rose-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => { setShowSendBackForm(false); setSendBackComment(""); }}
              className="px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={actionLoading}
              className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg transition-all"
            >
              Confirm Send Back
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Core Timesheet Info */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6 h-fit">
            <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider border-b border-slate-100 pb-3">Timesheet Audit</h3>

            <div className="space-y-4 text-sm">
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Deployment Site Group</span>
                <p className="font-bold text-indigo-700 mt-0.5">{ts.deployment_group?.name || "N/A"}</p>
                <p className="text-xs text-slate-400 font-mono mt-0.5">Code: {ts.deployment_group?.code}</p>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Timeframe Period</span>
                <p className="font-semibold text-slate-700 mt-0.5 flex items-center gap-1">
                  <Calendar size={13} className="text-slate-400" />
                  {ts.start_date ? format(new Date(ts.start_date), "MMM d, yyyy") : ""} —{" "}
                  {ts.end_date ? format(new Date(ts.end_date), "MMM d, yyyy") : ""}
                </p>
              </div>

              <div className="border-t border-slate-100 pt-4 grid grid-cols-2 gap-4 text-center">
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Regular hours</span>
                  <span className="text-lg font-extrabold text-slate-900 block mt-1">
                    {ts.total_approved_regular_hours !== undefined ? ts.total_approved_regular_hours : ts.total_regular_hours} hrs
                  </span>
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Original: {ts.total_regular_hours}</span>
                </div>
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Overtime hours</span>
                  <span className="text-lg font-extrabold text-slate-900 block mt-1">
                    {ts.total_approved_overtime_hours !== undefined ? ts.total_approved_overtime_hours : ts.total_overtime_hours} hrs
                  </span>
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Original: {ts.total_overtime_hours}</span>
                </div>
              </div>

              {ts.send_back_comment && (
                <div className="border-t border-rose-100 pt-4 bg-rose-50/20 p-3 rounded-xl border border-rose-100/50">
                  <span className="text-[10px] text-rose-800 font-bold uppercase block">Revision Feedback / Notes</span>
                  <p className="text-xs text-rose-700 mt-1 leading-relaxed italic">
                    "{ts.send_back_comment}"
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Workflow Status Tracker */}
          <div className="bg-slate-900 text-white rounded-2xl p-6 shadow-sm border border-slate-800">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2 mb-4">
              <Landmark size={14} className="text-indigo-400" />
              Automated Financial Handshake
            </h4>
            <div className="space-y-4">
              <div className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                    ts.status === "APPROVED" ? "bg-emerald-500 text-slate-900" : "bg-indigo-600 text-white"
                  }`}>1</span>
                  <span className="w-0.5 h-10 bg-slate-700"></span>
                </div>
                <div className="flex-1 text-xs">
                  <span className="font-bold text-slate-200">Timesheet Audit & Approved</span>
                  <p className="text-slate-400 mt-1">Daily hours verified. Clicking approve locks hours permanently.</p>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                    ts.status === "APPROVED" ? "bg-emerald-500 text-slate-900" : "bg-slate-700 text-slate-400"
                  }`}>2</span>
                  <span className="w-0.5 h-10 bg-slate-700"></span>
                </div>
                <div className="flex-1 text-xs">
                  <span className="font-bold text-slate-200">Payroll Ready Generation</span>
                  <p className="text-slate-400 mt-1">Automatically calculates cost and posts to HR Payroll register.</p>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                    ts.status === "APPROVED" ? "bg-emerald-500 text-slate-900" : "bg-slate-700 text-slate-400"
                  }`}>3</span>
                </div>
                <div className="flex-1 text-xs">
                  <span className="font-bold text-slate-200">Invoice Ready Entry</span>
                  <p className="text-slate-400 mt-1">Converts hours using contract rates into draft client bills.</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Detailed worker list or Editable form */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <span>Aggregated Roster Hours</span>
                <span className="text-xs text-slate-400 font-semibold">({ts.lines?.length || 0} worker entries)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isEditing ? "Modify regular or overtime hours below. Make sure to provide adjustment notes." : "Review cumulative site worker hours computed from check-in logs."}
              </p>
            </div>

            {isEditing && (
              <div className="flex gap-2">
                <button
                  onClick={() => setIsEditing(false)}
                  className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAdjustments}
                  disabled={actionLoading}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors"
                >
                  <Save size={12} />
                  Save Adjustments
                </button>
              </div>
            )}
          </div>

          <div className="mt-4">
            {!ts.lines || ts.lines.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">
                No items have been compiled inside this timesheet.
              </div>
            ) : isEditing ? (
              <div className="space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 font-bold uppercase tracking-wider">Worker Code & Name</th>
                        <th className="px-4 py-3 font-bold uppercase tracking-wider text-center w-28">Regular Hours</th>
                        <th className="px-4 py-3 font-bold uppercase tracking-wider text-center w-28">Overtime Hours</th>
                        <th className="px-4 py-3 font-bold uppercase tracking-wider">Adjustment Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {editableLines.map((row, idx) => (
                        <tr key={row.id} className="hover:bg-slate-50/30 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{row.full_name}</div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">{row.code}</div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <input
                              type="number"
                              step="0.5"
                              value={row.approved_regular_hours}
                              onChange={(e) => handleHoursChange(idx, "approved_regular_hours", e.target.value)}
                              className="w-20 px-2 py-1 border border-slate-200 rounded text-center text-xs font-bold outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="px-4 py-3 text-center">
                            <input
                              type="number"
                              step="0.5"
                              value={row.approved_overtime_hours}
                              onChange={(e) => handleHoursChange(idx, "approved_overtime_hours", e.target.value)}
                              className="w-20 px-2 py-1 border border-slate-200 rounded text-center text-xs font-bold outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="text"
                              value={row.notes}
                              placeholder="e.g. Adjusted based on site log error"
                              onChange={(e) => handleHoursChange(idx, "notes", e.target.value)}
                              className="w-full min-w-[150px] px-2 py-1.5 border border-slate-200 rounded text-xs text-slate-700 outline-none focus:border-indigo-500"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end gap-2 bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
                  >
                    Discard Changes
                  </button>
                  <button
                    onClick={handleSaveAdjustments}
                    disabled={actionLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors"
                  >
                    <Save size={13} />
                    Apply and Save Adjustments
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider">Worker Code & Name</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-center">Regular Hours</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-center">Overtime Hours</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-right">Draft Cost Amount</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider text-right">Draft Billing Amount</th>
                      <th className="px-4 py-3 font-bold uppercase tracking-wider">Adjustment Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ts.lines.map((line: any) => (
                      <tr key={line.id} className="hover:bg-slate-50/30 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{line.worker?.full_name}</div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">{line.worker?.code}</div>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <div className="font-bold text-slate-800">
                            {line.approved_regular_hours !== undefined ? line.approved_regular_hours : line.regular_hours} hrs
                          </div>
                          {line.approved_regular_hours !== undefined && line.approved_regular_hours !== line.regular_hours && (
                            <span className="text-[9px] text-amber-600 block line-through font-medium">Was: {line.regular_hours}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <div className="font-bold text-slate-800">
                            {line.approved_overtime_hours !== undefined ? line.approved_overtime_hours : line.overtime_hours} hrs
                          </div>
                          {line.approved_overtime_hours !== undefined && line.approved_overtime_hours !== line.overtime_hours && (
                            <span className="text-[9px] text-amber-600 block line-through font-medium">Was: {line.overtime_hours}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-600">
                          SR {Number(line.calculated_cost_amount || 0).toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-emerald-700">
                          SR {Number(line.calculated_billing_amount || 0).toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-slate-500 text-xs italic max-w-[150px] truncate" title={line.notes}>
                          {line.notes || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
