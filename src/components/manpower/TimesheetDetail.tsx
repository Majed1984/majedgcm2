import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import {useLanguage} from '../../lib/i18n';
import React, { useState, useEffect, useMemo } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, 
  CheckCircle2, 
  ShieldCheck, 
  FileText, 
  AlertCircle, 
  Calendar, 
  Coins, 
  Users, 
  Landmark, 
  Edit2, 
  Save, 
  X, 
  RotateCcw, 
  MessageSquare, 
  AlertTriangle, 
  Clock,
  Building2,
  MapPin,
  CalendarClock,
  ArrowRight
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { formatSafe } from "../../lib/dateUtils";
import { hasPermission } from "../../lib/erp-engines";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep,
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  ActionButton,
  ApprovalAuthorityBanner 
} from "../SharedComponents";

export default function TimesheetDetail() {
  const {language}=useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const [ts, setTs] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const activeRole = sessionRoleValue() || "Viewer";
  const canApproveOrEdit = hasPermission(activeRole, "manpower", "approve") && ts?.canApprove !== false;

  const handlePrintSignOffPdf = async () => {
    try {
      const resourcePath = `/api/manpower/group-timesheets/${id}/print-pdf`;
      const tokenRes = await apiFetch("/api/auth/download-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourcePath }),
      });
      if (!tokenRes.ok) throw new Error("Failed to authorize PDF download");
      const { downloadToken } = await tokenRes.json();
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(downloadToken)}`, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to open Client Sign-Off Timesheet PDF.");
    }
  };

  const [isEditing, setIsEditing] = useState(false);
  const [editableLines, setEditableLines] = useState<any[]>([]);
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
        if (data.lines) {
          setEditableLines(
            data.lines.map((l: any) => ({
              id: l.id,
              worker_id: l.worker_id,
              full_name: l.worker?.full_name,
              code: l.worker?.code,
              trade: l.trade || l.worker?.trade,
              regular_hours: l.regular_hours || 0,
              overtime_hours: l.overtime_hours || 0,
              approved_regular_hours: !data.reviewed_by ? l.regular_hours : l.approved_regular_hours ?? l.regular_hours,
              approved_overtime_hours: !data.reviewed_by ? l.overtime_hours : l.approved_overtime_hours ?? l.overtime_hours,
              holiday_hours: l.holiday_hours || 0,
              approved_holiday_hours: !data.reviewed_by ? l.holiday_hours || 0 : l.approved_holiday_hours ?? l.holiday_hours ?? 0,
              notes: l.notes || ""
            }))
          );
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setErrorMessage("Failed to fetch group timesheet.");
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchDetails();
  }, [id, activeRole]);

  const handleStartEditing = () => {
    if (ts?.lines) {
      setEditableLines(
        ts.lines.map((l: any) => ({
          id: l.id,
          worker_id: l.worker_id,
          full_name: l.worker?.full_name,
          code: l.worker?.code,
          trade: l.trade || l.worker?.trade,
          regular_hours: l.regular_hours || 0,
          overtime_hours: l.overtime_hours || 0,
          approved_regular_hours: !ts.reviewed_by ? l.regular_hours : l.approved_regular_hours ?? l.regular_hours,
          approved_overtime_hours: !ts.reviewed_by ? l.overtime_hours : l.approved_overtime_hours ?? l.overtime_hours,
          holiday_hours: l.holiday_hours || 0,
          approved_holiday_hours: !ts.reviewed_by ? l.holiday_hours || 0 : l.approved_holiday_hours ?? l.holiday_hours ?? 0,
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
    updated[idx] = { ...updated[idx], [field]: parseFloat(val) || 0 };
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
      .then(async (res) => {
        if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.error || "Approval handshake failed"); }
        return res.json();
      })
      .then(() => {
        setActionLoading(false);
        setSuccessMessage("Timesheet approved! Payroll-ready logs, Project Cost actuals & Client invoicing entries have been compiled.");
        fetchDetails();
      })
      .catch((err: any) => {
        console.error(err);
        setActionLoading(false);
        setErrorMessage(err.message || "Failed to complete timesheet approval.");
      });
  };

  const handleGenerateConsolidatedInvoice = async () => {
    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");
      const res = await apiFetch(`/api/finance/invoices/from-timesheet/${id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate consolidated ZATCA invoice");
      }
      setSuccessMessage(
        `Consolidated ZATCA Invoice Draft ${data.code} created (${data.lines?.length || 1} HUR line(s), ${data.linkedReadyRecordCount || 0} worker records consolidated).`
      );
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to generate consolidated ZATCA invoice.");
    } finally {
      setActionLoading(false);
    }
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

  const workflowSteps = useMemo<WorkflowStep[]>(() => {
    const st = String(ts?.status || 'DRAFT').toUpperCase();
    const isApproved = st === 'APPROVED';
    const isPending = st === 'PENDING_VERIFICATION';

    return [
      {
        id: 'muster',
        label: '1. Muster Compilation',
        title: 'Step 1: Muster Compilation',
        description: 'Daily Attendance Aggregation',
        state: 'completed',
        href: '/manpower/attendance'
      },
      {
        id: 'submission',
        label: '2. Submission',
        title: 'Step 2: Timesheet Submission',
        description: 'Supervisor Hours Endorsed',
        state: 'completed'
      },
      {
        id: 'review',
        label: '3. Verification Gate',
        title: 'Step 3: Verification Gate',
        description: isApproved ? 'Executive Approved' : (isPending ? 'Under Audit' : 'Draft Prepared'),
        state: isApproved ? 'completed' : 'current'
      },
      {
        id: 'processing',
        label: '4. Payroll & ZATCA',
        title: 'Step 4: Payroll & ZATCA Invoicing',
        description: isApproved ? 'Available in Analytics & Hub' : 'Awaiting Gate Approval',
        state: isApproved ? 'current' : 'upcoming',
        href: isApproved ? '/manpower/analytics' : undefined
      }
    ];
  }, [ts]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] space-y-3 p-12">
        <div className="w-8 h-8 border-4 border-purple-200 border-t-purple-700 rounded-full animate-spin"></div>
        <p className="text-slate-500 font-medium text-xs">Loading group timesheet dossier...</p>
      </div>
    );
  }

  if (!ts) {
    return (
      <div className="w-full p-6 flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-md shadow-sm">
          <p className="font-bold text-slate-800 text-sm mb-2">Timesheet Not Found</p>
          <p className="text-xs text-slate-500 mb-6">The requested timesheet dossier does not exist.</p>
          <ActionButton
            label="Return to Timesheets"
            variant="secondary"
            onClick={() => navigate("/manpower/group-timesheets")}
          />
        </div>
      </div>
    );
  }

  const code = ts.code || ts.timesheet_code || `TS-${ts.id?.substring(0, 6)}`;
  const group = ts.deployment_group || {};
  const lines = ts.lines || [];
  const status = String(ts.status || "DRAFT").toUpperCase();
  const regHours = Number(ts.total_regular_hours || ts.regular_hours || 0);
  const otHours = Number(ts.total_overtime_hours || ts.overtime_hours || 0);
  const holidayHours = Number(ts.total_holiday_hours || 0);
  const totHours = regHours + otHours + holidayHours;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Messages */}
      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Header Dossier Card */}
      {status !== "APPROVED" && (
        <ApprovalAuthorityBanner
          workflowKey="timesheet"
          currentRole={activeRole}
          isMakerBlocked={Boolean(ts.reviewBlocker)}
        />
      )}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <PageBreadcrumb items={[
              { label: "Logistics & Resources", href: "/manpower" },
              { label: "Group Timesheets", href: "/manpower/group-timesheets" },
              { label: code }
            ]} />
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 rounded-md border border-purple-200">
                {code}
              </span>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                {group.name || group.code || "Crew Timesheet"}
              </h1>
              <StatusBadge status={status} />
            </div>
            <p className="text-xs text-slate-500">
              Billing Period: <span className="font-mono font-semibold text-slate-700">{formatSafe(ts.period_start_date || ts.start_date, "dd MMM yyyy")}</span> to <span className="font-mono font-semibold text-slate-700">{formatSafe(ts.period_end_date || ts.end_date, "dd MMM yyyy")}</span>
            </p>
          </div>

          {ts.reviewBlocker && <p role="status" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">{language==='ar'?'يجب أن يراجع الساعات ويعتمدها شخص مخول آخر.':ts.reviewBlocker}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/manpower/group-timesheets"
              className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to List
            </Link>

            {canApproveOrEdit && status !== "APPROVED" && (
              <>
                <button
                  type="button"
                  onClick={() => setShowSendBackForm(!showSendBackForm)}
                  className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition-colors flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Send Back
                </button>

                {!isEditing ? (
                  <button
                    type="button"
                    onClick={handleStartEditing}
                    className="px-3 py-1.5 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded-lg border border-purple-200 transition-colors flex items-center gap-1"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    Adjust Hours
                  </button>
                ) : (
                  <ActionButton
                    label={actionLoading ? "Saving..." : "Save Adjustments"}
                    icon={Save}
                    variant="secondary"
                    onClick={handleSaveAdjustments}
                    disabled={actionLoading}
                  />
                )}

                <ActionButton
                  label={actionLoading ? "Approving..." : "Approve & Compile Logs"}
                  icon={CheckCircle2}
                  variant="primary"
                  onClick={handleApprove}
                  disabled={actionLoading}
                />
              </>
            )}

            <button
              type="button"
              onClick={handlePrintSignOffPdf}
              className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Client Sign-Off PDF
            </button>

            {status === "APPROVED" && (
              <>
                {ts.linkedProjectCost && (
                  <span className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg border border-blue-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    ProjectCost: {ts.linkedProjectCost.code}
                  </span>
                )}

                {ts.financeInvoices && ts.financeInvoices.length > 0 ? (
                  <Link
                    to={`/finance/invoices/${ts.financeInvoices[0].id}`}
                    className="px-3 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-300 transition-colors flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    ZATCA Invoice: {ts.financeInvoices[0].code}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                ) : (
                  ["Admin", "System Admin", "MD / Executive Director", "Finance Manager"].includes(activeRole) && (
                    <ActionButton
                      label={actionLoading ? "Generating..." : "1-Click Consolidated ZATCA Invoice"}
                      icon={FileText}
                      variant="primary"
                      onClick={handleGenerateConsolidatedInvoice}
                      disabled={actionLoading}
                    />
                  )
                )}

                <Link
                  to="/manpower/analytics"
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 transition-colors flex items-center gap-1.5"
                >
                  Billing &amp; Margin Hub
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Crew Metadata Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">Deployment Crew</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              {group.name || group.code || "Unassigned"}
            </div>
            <span className="text-[11px] text-slate-500 font-mono">
              {group.code || "DG-001"}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Worksite Location</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <MapPin className="w-3.5 h-3.5 text-slate-500" />
              {group.site_location || "Central Worksite"}
            </div>
            <span className="text-[11px] text-slate-500">
              Contract Work Package
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Total Regular Hours</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5 font-mono">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              {regHours.toFixed(1)} hrs
            </div>
            <span className="text-[11px] text-slate-400">
              Standard shift allowance
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Overtime Endorsed</span>
            <div className="font-semibold text-amber-700 flex items-center gap-1 mt-0.5 font-mono">
              <Coins className="w-3.5 h-3.5 text-amber-600" />
              {otHours.toFixed(1)} hrs OT
            </div>
            <span className="text-[11px] text-purple-700 font-mono font-bold">
              Total: {totHours.toFixed(1)} hrs
            </span>
          </div>
        </div>
      </div>

      {/* Persistent 4-Step Stepper */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <WorkflowStepper steps={workflowSteps} currentStepId="review" title="Timesheet Verification Pipeline" />
      </div>

      {/* KPI Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Shift Hours"
          value={`${totHours.toFixed(1)} hrs`}
          icon={CalendarClock}
          color="purple"
        />
        <SummaryCard
          title="Regular Hours"
          value={`${regHours.toFixed(1)} hrs`}
          icon={Clock}
          color="blue"
        />
        <SummaryCard
          title="Overtime Hours"
          value={`${otHours.toFixed(1)} hrs`}
          icon={Coins}
          color="amber"
        />
        <SummaryCard
          title="Active Craftsmen"
          value={lines.length}
          icon={Users}
          color="green"
        />
      </SummaryCardGrid>

      {/* Zero-Modal Send Back Revision Form */}
      {showSendBackForm && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 space-y-4 animate-fade-in shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-rose-700" />
              <h3 className="font-bold text-slate-900 text-sm">
                Send Back Timesheet for Field Correction
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowSendBackForm(false)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-700"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleSendBack} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Correction Reason & Supervisor Instructions *
              </label>
              <textarea
                required
                rows={2}
                value={sendBackComment}
                onChange={(e) => setSendBackComment(e.target.value)}
                placeholder="e.g. Discrepancy in Sunday overtime hours; please re-verify gate punch logs with security."
                className="w-full text-xs p-2.5 bg-white border border-rose-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSendBackForm(false)}
                className="px-3 py-1.5 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionLoading || !sendBackComment.trim()}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg disabled:opacity-50"
              >
                {actionLoading ? "Sending Back..." : "Confirm Send Back"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Timesheet Line Items Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-purple-700" />
            <h2 className="font-bold text-slate-900 text-sm">
              Craftsman Line Items ({lines.length} Records)
            </h2>
          </div>
          {isEditing && (
            <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
              Editing Mode: Adjust hours in table directly
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Craftsman</th>
                <th className="py-3 px-4">Trade Scope</th>
                <th className="py-3 px-4 text-center">Regular Hours</th>
                <th className="py-3 px-4 text-center">Overtime Hours</th>
                <th className="py-3 px-4 text-center">Holiday Hours</th>
                <th className="py-3 px-4 text-center">Total Hours</th>
                <th className="py-3 px-4">Supervisor Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No line items recorded"
                      description="This timesheet currently has no individual worker line items."
                    />
                  </td>
                </tr>
              ) : (
                (isEditing ? editableLines : lines).map((line: any, idx: number) => {
                  const workerName = line.worker?.full_name || line.full_name || "Tradesperson";
                  const workerCode = line.worker?.code || line.code || `WRK-${line.worker_id?.substring(0, 6)}`;
                  const reg = Number(isEditing ? line.approved_regular_hours : (!ts.reviewed_by ? line.regular_hours ?? 0 : line.approved_regular_hours ?? line.regular_hours ?? 0));
                  const ot = Number(isEditing ? line.approved_overtime_hours : (!ts.reviewed_by ? line.overtime_hours ?? 0 : line.approved_overtime_hours ?? line.overtime_hours ?? 0));
                  const hol = Number(isEditing ? line.approved_holiday_hours : (!ts.reviewed_by ? line.holiday_hours ?? 0 : line.approved_holiday_hours ?? line.holiday_hours ?? 0));
                  const tot = reg + ot + hol;

                  return (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{workerName}</div>
                        <div className="font-mono text-[11px] text-purple-600">{workerCode}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                          {line.trade || line.worker?.trade || "General Trade"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {isEditing ? (
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={line.approved_regular_hours}
                            onChange={(e) => handleHoursChange(idx, "approved_regular_hours", e.target.value)}
                            className="w-18 p-1 text-xs border border-purple-300 rounded text-center focus:outline-none"
                          />
                        ) : (
                          <span className="font-medium text-slate-800">{reg.toFixed(1)} hrs</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {isEditing ? (
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={line.approved_overtime_hours}
                            onChange={(e) => handleHoursChange(idx, "approved_overtime_hours", e.target.value)}
                            className="w-18 p-1 text-xs border border-amber-300 rounded text-center focus:outline-none"
                          />
                        ) : (
                          <span className="font-medium text-amber-700">{ot.toFixed(1)} hrs</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {isEditing ? <input type="number" step="0.5" min="0" aria-label={`Holiday hours for ${workerName}`} value={line.approved_holiday_hours} onChange={e=>handleHoursChange(idx,"approved_holiday_hours",e.target.value)} className="w-18 p-1 text-xs border border-purple-300 rounded text-center"/> : <span>{hol.toFixed(1)} hrs</span>}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-purple-700">
                        {tot.toFixed(1)} hrs
                      </td>
                      <td className="py-3 px-4 text-slate-500 text-[11px]">
                        {line.notes || "Supervised shift"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
