import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, Suspense, lazy } from "react";
import { useParams, Link, useNavigate, useSearchParams } from "react-router-dom";
import { 
  ArrowLeft, Edit2, Plus, Users, UserCheck, Calendar, DollarSign, 
  ShieldAlert, CheckCircle2, Clock, Ban, XCircle, FileSpreadsheet, 
  Send, History, CheckCircle, Percent, Building2, MapPin, Layers,
  Truck, FileText, Settings, FileArchive, FolderOpen, AlertCircle
} from "lucide-react";
import { formatSafe } from "../../lib/dateUtils";
import { apiFetch } from "../../lib/apiFetch";
import { formatManpowerMoney } from "../../lib/manpower-money";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getManpowerRequirementWorkflowSteps, 
  StatusBadge, 
  EmptyState, 
  ActionButton 
} from "../SharedComponents";

const WorkersTab = lazy(() => import("./requirement-tabs/WorkersTab"));
const MobilizationTab = lazy(() => import("./requirement-tabs/MobilizationTab"));
const TimesheetsTab = lazy(() => import("./requirement-tabs/TimesheetsTab"));
const ApprovalTab = lazy(() => import("./requirement-tabs/ApprovalTab"));
const ReportTab = lazy(() => import("./requirement-tabs/ReportTab"));
const DocumentsTab = lazy(() => import("./requirement-tabs/DocumentsTab"));
const TimelineTab = lazy(() => import("./requirement-tabs/TimelineTab"));

export default function RequirementDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [req, setReq] = useState<any>(null);
  const [fulfilment, setFulfilment] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [activeTab, setActiveTab] = useState("OVERVIEW");

  const TABS = [
    { id: "OVERVIEW", label: "Overview", icon: FileText },
    { id: "WORKERS", label: "Workers Matching", icon: Users },
    { id: "MOBILIZATION", label: "Mobilization & Passes", icon: Truck },
    { id: "TIMESHEET", label: "Muster & Timesheets", icon: Clock },
    { id: "APPROVAL", label: "Approvals", icon: Settings },
    { id: "REPORT", label: "Reports & Dossier", icon: FileArchive },
    { id: "DOCUMENTS", label: "Documents", icon: FolderOpen },
    { id: "TIMELINE", label: "Timeline & Audit", icon: History }
  ];

  // Inline action forms to strictly avoid modals/popups
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [cancellationReason, setCancellationReason] = useState("");

  const activeRole = sessionRoleValue();

  const fetchDetails = () => {
    setLoading(true);
    setErrorMessage("");
    
    apiFetch(`/api/manpower/requirements/${id}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => {
        if (!res.ok) throw new Error("Requirement not found");
        return res.json();
      })
      .then((data) => {
        setReq(data);
        return apiFetch(`/api/manpower/requirements/${id}/fulfilment`, {
          headers: { "x-user-role": activeRole }
        });
      })
      .then((res) => {
        if (res && res.ok) return res.json();
        return null;
      })
      .then((fData) => {
        if (fData) {
          setFulfilment(fData);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setErrorMessage("Failed to load requirement details or fulfilment metrics.");
        setLoading(false);
      });
  };

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam) {
      const match = TABS.find(t => t.id === tabParam.toUpperCase() || t.label.toUpperCase() === tabParam.toUpperCase());
      if (match) {
        setActiveTab(match.id);
      }
    }
  }, [searchParams]);

  useEffect(() => {
    fetchDetails();
  }, [id, activeRole]);

  const handleAction = async (endpoint: string, payload?: any) => {
    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");
      
      const res = await apiFetch(`/api/manpower/requirements/${id}/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: payload ? JSON.stringify(payload) : undefined
      });
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to perform action: ${endpoint}`);
      }
      
      setSuccessMessage(`Requirement transitioned successfully via ${endpoint.toUpperCase()}`);
      setShowRejectForm(false);
      setShowCancelForm(false);
      setRejectionReason("");
      setCancellationReason("");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "An unexpected error occurred during state transition.");
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center p-12">
        <div className="w-8 h-8 border-4 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!req) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Manpower Requirements", href: "/manpower/requirements" }, { label: "Not Found" }]} />
        <EmptyState
          title="Requirement Not Found"
          description={errorMessage || "The requested demand requisition could not be located."}
          icon={FileText}
          action={
            <ActionButton
              icon={ArrowLeft}
              variant="primary"
              onClick={() => navigate("/manpower/requirements")}
            >
              Back to Requirements
            </ActionButton>
          }
        />
      </div>
    );
  }

  const mapStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
      case "FULFILLED":
        return "success";
      case "APPROVED":
      case "IN_SOURCING":
      case "SOURCING":
        return "info";
      case "PENDING_APPROVAL":
      case "DRAFT":
        return "warning";
      case "REJECTED":
      case "CANCELLED":
        return "error";
      default:
        return "neutral";
    }
  };

  const activeWorkflowStepId = activeTab === "APPROVAL" ? "approval" :
    activeTab === "MOBILIZATION" ? "mobilization" :
    activeTab === "TIMESHEET" ? "timesheet" :
    activeTab === "DOCUMENTS" ? "documents" : "overview";

  const totalHeadcountRequired = (req.lines || []).reduce((sum: number, l: any) => sum + (Number(l.required_quantity ?? l.required_headcount ?? 0)), 0);
  const activeCrewWorkers = req.detailWindow?.activeCrewWorkers ?? (req.deployment_groups || []).reduce(
    (sum: number, g: any) => sum + ((g.workers || []).filter((w: any) => w.status === "ACTIVE").length),
    0
  );
  const activeAssignments = req.detailWindow?.activeAssignments ?? (Array.isArray(req.assignments)
    ? req.assignments.filter((a: any) => ["RESERVED", "ACTIVE", "MOBILIZED", "DEPLOYED"].includes(a.status)).length
    : 0);
  const lineAssigned = (req.lines || []).reduce((sum: number, l: any) => sum + Number(l.assigned_quantity || 0), 0);
  const totalHeadcountMobilized = Math.max(activeAssignments, activeCrewWorkers, lineAssigned, Number(fulfilment?.totalActive || 0));
  const fulfillmentPercentage = totalHeadcountRequired > 0 
    ? Math.min(100, Math.round((totalHeadcountMobilized / totalHeadcountRequired) * 100)) 
    : 0;

  const canApproveReq = ["Admin", "System Admin", "MD / Executive Director", "HR / Payroll", "Manpower Manager"].includes(activeRole);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {req.detailWindow && (req.detailWindow.assignments>100 || req.detailWindow.crews>100 || req.detailWindow.attendance>100 || req.deployment_groups?.some((group: any)=>group._count?.workers>100)) && <div className="p-3 rounded border bg-amber-50 text-sm">
        Detail previews show up to 100 records per section. Headcount totals cover all records.
        <Link className="underline ml-2" to={`/manpower/assignments?manpower_requirement_id=${id}`}>Open assignment register</Link>
        <Link className="underline ml-2" to={`/manpower/deployment-groups?manpower_requirement_id=${id}`}>Open crew register</Link>
      </div>}
      {/* Top Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Logistics & Resources" },
              { label: "Manpower Requirements", href: "/manpower/requirements" },
              { label: req.code || "Requisition Dossier" },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5 mt-1.5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 flex flex-wrap items-center gap-2">
              <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg text-xs sm:text-sm font-semibold">
                {req.code}
              </span>
              <span>{req.request_title}</span>
            </h1>
            <StatusBadge
              status={req.status || "DRAFT"}
              variant={mapStatusVariant(req.status)}
            />
            <span className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-semibold ${
              (req.priority || '').toUpperCase() === 'CRITICAL'
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : (req.priority || '').toUpperCase() === 'HIGH'
                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : 'bg-slate-100 text-slate-700'
            }`}>
              {req.priority || 'NORMAL'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Client: <strong className="text-slate-800 font-semibold">{req.client?.name || "Direct Client"}</strong> • Worksite: <strong className="text-slate-800 font-semibold">{req.site_location || "KSA Industrial Zone"}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate("/manpower/requirements")}
          >
            All Demands
          </ActionButton>
          <ActionButton
            icon={Edit2}
            variant="outline"
            onClick={() => navigate(`/manpower/requirements/${req.id}/edit`)}
          >
            Edit Dossier
          </ActionButton>
          <ActionButton
            icon={Users}
            variant="primary"
            onClick={() => navigate(`/manpower/requirements/${req.id}/matching`)}
          >
            Match Workers
          </ActionButton>
          {req.status === "DRAFT" && (
            <ActionButton
              icon={Send}
              variant="primary"
              loading={actionLoading}
              onClick={() => handleAction("submit")}
            >
              Submit for Approval
            </ActionButton>
          )}
          {req.status === "PENDING_APPROVAL" && canApproveReq && (
            <>
              <ActionButton
                icon={CheckCircle2}
                variant="primary"
                loading={actionLoading}
                onClick={() => handleAction("approve")}
              >
                Approve Demand
              </ActionButton>
              <ActionButton
                icon={XCircle}
                variant="outline"
                onClick={() => { setShowRejectForm(v => !v); setShowCancelForm(false); }}
              >
                Reject
              </ActionButton>
            </>
          )}
          {!["COMPLETED", "CANCELLED"].includes(req.status) && canApproveReq && (
            <ActionButton
              icon={Ban}
              variant="outline"
              onClick={() => { setShowCancelForm(v => !v); setShowRejectForm(false); }}
            >
              Cancel Demand
            </ActionButton>
          )}
        </div>
      </div>

      {/* Inline Reject / Cancel Reason Panels */}
      {showRejectForm && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row gap-3 items-center">
          <input
            type="text"
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Mandatory rejection reason..."
            className="flex-1 px-3 py-2 text-xs bg-white border border-rose-300 rounded-lg focus:outline-none"
          />
          <button
            type="button"
            disabled={actionLoading || !rejectionReason.trim()}
            onClick={() => handleAction("reject", { rejection_reason: rejectionReason.trim() })}
            className="px-4 py-2 bg-rose-600 text-white text-xs font-bold rounded-lg disabled:opacity-50"
          >
            Confirm Rejection
          </button>
        </div>
      )}
      {showCancelForm && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row gap-3 items-center">
          <input
            type="text"
            value={cancellationReason}
            onChange={(e) => setCancellationReason(e.target.value)}
            placeholder="Mandatory cancellation reason..."
            className="flex-1 px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none"
          />
          <button
            type="button"
            disabled={actionLoading || !cancellationReason.trim()}
            onClick={() => handleAction("cancel", { cancellation_reason: cancellationReason.trim() })}
            className="px-4 py-2 bg-amber-600 text-white text-xs font-bold rounded-lg disabled:opacity-50"
          >
            Confirm Cancellation
          </button>
        </div>
      )}

      {/* Messages */}
      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-center gap-2 text-xs font-semibold">
          <AlertCircle size={16} className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center gap-2 text-xs font-semibold animate-fade-in">
          <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Persistent Enterprise Workflow Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Manpower Demand Fulfilment Lifecycle
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              Interactive Stage Control
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Active Tab: <span className="text-brand-purple uppercase font-bold">{activeTab}</span>
          </span>
        </div>
        <WorkflowStepper steps={getManpowerRequirementWorkflowSteps(req.id, req.status, activeWorkflowStepId)} />
      </div>

      {/* KPI Headcount & Progress Summary Row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Required Headcount</span>
          <div className="text-2xl font-semibold font-mono text-slate-900 mt-1">
            {totalHeadcountRequired} <span className="text-xs text-slate-400 font-sans font-semibold">workers</span>
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Trade-certified requirement</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Mobilized / Assigned</span>
          <div className="text-2xl font-semibold font-mono text-indigo-700 mt-1">
            {totalHeadcountMobilized} <span className="text-xs text-slate-400 font-sans font-semibold">allocated</span>
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Active deployments</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Fulfillment Rate</span>
          <div className="text-2xl font-semibold font-mono text-emerald-600 mt-1">
            {fulfillmentPercentage}%
          </div>
          <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${fulfillmentPercentage >= 100 ? 'bg-emerald-500' : 'bg-brand-purple'}`}
              style={{ width: `${fulfillmentPercentage}%` }}
            />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Mobilization Date</span>
          <div className="text-base font-bold text-slate-800 mt-1 flex items-center gap-1.5">
            <Calendar size={14} className="text-slate-400" />
            <span>{formatSafe(req.required_start_date, "MMM d, yyyy") || "Immediate"}</span>
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Shift: {req.shift_type || "DAY"} ({req.standard_hours_per_day || 8}h/day)</span>
        </div>
      </div>

      {/* Styled 8-Tab Segmented Pill Navigation Bar */}
      <div className="space-y-4">
        <div className="bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Views */}
        <div className="min-w-0">
          {activeTab === "OVERVIEW" && (
            <div className="space-y-6 animate-fade-in">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                    <Building2 size={15} className="text-brand-purple" />
                    <span>Commercial & Client Scope</span>
                  </h3>
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Client Partner</p>
                      <p className="font-bold text-slate-900 mt-0.5">{req.client?.name || "Direct Client"}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Linked Contract</p>
                      <p className="font-mono font-bold text-slate-800 mt-0.5">{req.contract?.code || "Direct SOW"}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Linked Project</p>
                      <p className="font-bold text-slate-800 mt-0.5">{req.project?.title || "Operational Pool"}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Site Location</p>
                      <p className="font-bold text-slate-800 mt-0.5">{req.site_location || "Worksite TBD"}</p>
                    </div>
                  </div>
                </div>

                <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                    <Clock size={15} className="text-brand-purple" />
                    <span>Shift Parameters & Schedule</span>
                  </h3>
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Shift Type</p>
                      <p className="font-bold text-slate-900 mt-0.5">{req.shift_type || "DAY"}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Standard Hours</p>
                      <p className="font-mono font-bold text-slate-800 mt-0.5">{req.standard_hours_per_day || 8} hrs/day</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Working Days</p>
                      <p className="font-mono font-bold text-slate-800 mt-0.5">{req.standard_days_per_week || 6} days/wk</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">Target Mobilization</p>
                      <p className="font-bold text-slate-800 mt-0.5">{formatSafe(req.required_start_date, "MMM d, yyyy")}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Trade Line Items BoQ */}
              <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
                <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                    <Layers size={14} className="text-brand-purple" />
                    <span>Demand Trade Line Items & Billing Rates</span>
                  </h4>
                  <Link
                    to={`/manpower/requirements/${req.id}/matching`}
                    className="text-xs font-bold text-brand-purple hover:underline"
                  >
                    Match Candidates →
                  </Link>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-5 py-3">Trade Skill</th>
                        <th className="px-5 py-3">Required Headcount</th>
                        <th className="px-5 py-3 text-right">Regular Rate (SAR/hr)</th>
                        <th className="px-5 py-3 text-right">Overtime Rate (SAR/hr)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(req.lines || []).map((line: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="px-5 py-3.5 font-bold text-slate-800">{line.trade}</td>
                          <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">{line.required_quantity ?? line.required_headcount ?? 0}</td>
                          <td className="px-5 py-3.5 font-mono text-slate-900 font-semibold text-right">
                            {formatManpowerMoney(line.client_regular_rate)}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-slate-600 text-right">
                            {formatManpowerMoney(line.client_overtime_rate)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <Suspense fallback={<div className="py-10 text-center text-xs text-slate-500">Loading tab...</div>}>
            {activeTab === "WORKERS" && <WorkersTab requirementId={req.id} lines={req.lines || []} activeRole={activeRole} />}
            {activeTab === "MOBILIZATION" && <MobilizationTab requirementId={req.id} activeRole={activeRole} />}
            {activeTab === "TIMESHEET" && <TimesheetsTab requirementId={req.id} activeRole={activeRole} />}
            {activeTab === "APPROVAL" && <ApprovalTab requirementId={req.id} />}
            {activeTab === "REPORT" && <ReportTab requirementId={req.id} />}
            {activeTab === "DOCUMENTS" && <DocumentsTab requirementId={req.id} />}
            {activeTab === "TIMELINE" && <TimelineTab requirementId={req.id} />}
          </Suspense>
        </div>
      </div>
    </div>
  );
}
