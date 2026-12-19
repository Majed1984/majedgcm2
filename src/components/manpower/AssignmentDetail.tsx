import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, 
  Calendar, 
  User, 
  Briefcase, 
  MapPin, 
  Clock, 
  Shield, 
  DollarSign, 
  FileText, 
  CheckCircle2,
  Users,
  Building2,
  ArrowRight
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { formatSafe } from "../../lib/dateUtils";
import { shouldMask } from "../../lib/erp-engines";
import { formatManpowerMoney, isMaskedValue } from "../../lib/manpower-money";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  ActionButton 
} from "../SharedComponents";

export default function AssignmentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [assignment, setAssignment] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const activeRole = sessionRoleValue() || "Viewer";
  const maskRates = shouldMask(activeRole, "payroll_salaries");

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    apiFetch(`/api/manpower/assignments/${id}`, {
      headers: { "x-user-role": activeRole }
    })
      .then(async (res) => {
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.error || "Requested Worker Assignment record was not found.");
        }
        return res.json();
      })
      .then((data: any) => {
        setAssignment(data);
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError(err?.message || "Failed to fetch assignment details.");
        setLoading(false);
      });
  }, [id, activeRole]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] space-y-3 p-12">
        <div className="w-8 h-8 border-4 border-purple-200 border-t-purple-700 rounded-full animate-spin"></div>
        <p className="text-slate-500 font-medium text-xs">Querying assignment parameters...</p>
      </div>
    );
  }

  if (error || !assignment) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-md shadow-sm">
          <p className="font-bold text-slate-800 text-sm mb-2">{error || "No assignment selected."}</p>
          <p className="text-xs text-slate-500 mb-6">The placement record could not be found or has been completed.</p>
          <ActionButton
            label="Return to Worker Assignments"
            variant="secondary"
            onClick={() => navigate("/manpower/assignments")}
          />
        </div>
      </div>
    );
  }

  const worker = assignment.worker || {};
  const group = assignment.deployment_group || {};
  const reqLine = assignment.manpower_requirement_line || {};
  const code = assignment.code || `ASG-${assignment.id?.substring(0, 6)}`;
  const workerName = `${worker.first_name || ''} ${worker.last_name || ''}`.trim() || worker.full_name || "Assigned Worker";
  const regularRate = reqLine.client_regular_rate ?? assignment.regular_rate ?? worker.hourly_rate ?? 0;
  const overtimeRate = reqLine.client_overtime_rate ?? assignment.overtime_rate ?? worker.overtime_rate ?? 0;
  const shiftsLogged = Array.isArray(assignment.attendances) ? assignment.attendances.length : (assignment.shiftsLogged || 0);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header Dossier Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <PageBreadcrumb items={[
              { label: "Logistics & Resources", href: "/manpower" },
              { label: "Worker Assignments", href: "/manpower/assignments" },
              { label: code }
            ]} />
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 rounded-md border border-purple-200">
                {code}
              </span>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                Placement: {workerName}
              </h1>
              <StatusBadge status={assignment.status || "ACTIVE"} />
            </div>
            <p className="text-xs text-slate-500">
              Role: <span className="font-semibold text-slate-700">{assignment.role || worker.trade || "Tradesperson"}</span> • Crew: <span className="font-semibold text-slate-700">{group.name || group.code || "Direct Deployment"}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/manpower/assignments"
              className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to List
            </Link>
            {worker.id && (
              <Link
                to={`/manpower/workers/${worker.id}`}
                className="px-3 py-1.5 text-xs font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg transition-colors flex items-center gap-1.5"
              >
                View Worker Master
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>

        {/* Metadata Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">Assigned Craftsman</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <User className="w-3.5 h-3.5 text-slate-500" />
              {workerName}
            </div>
            <span className="text-[11px] text-purple-600 font-mono">
              {worker.code || worker.worker_code || "WRK-ID"}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Deployment Crew</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              {group.id ? (
                <Link to={`/manpower/deployment-groups/${group.id}`} className="text-purple-700 hover:underline">
                  {group.name || group.code || "Operational Crew"}
                </Link>
              ) : (
                <span>{group.name || group.code || "Operational Crew"}</span>
              )}
            </div>
            <span className="text-[11px] text-slate-500 flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              {group.site_location || assignment.manpower_requirement?.site_location || "Central Worksite"}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Start Date</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              {assignment.start_date ? formatSafe(assignment.start_date, "dd MMM yyyy") : "Immediate"}
            </div>
            <span className="text-[11px] text-slate-400">
              Shift: {group.shift_type || group.shift || "DAY"}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Billable Rate</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <DollarSign className="w-3.5 h-3.5 text-slate-500" />
              {maskRates || isMaskedValue(regularRate) ? (
                <span className="text-slate-400 italic font-sans">Restricted</span>
              ) : (
                <span>{formatManpowerMoney(regularRate, { perHour: true })}</span>
              )}
            </div>
            {!maskRates && !isMaskedValue(overtimeRate) && (
              <span className="text-[11px] text-slate-400 font-mono">
                OT: {formatManpowerMoney(overtimeRate, { perHour: true })}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Placement Status"
          value={assignment.status || "ACTIVE"}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Worksite Group"
          value={group.code || "Crew Active"}
          icon={MapPin}
          color="purple"
        />
        <SummaryCard
          title="Logged Shifts"
          value={shiftsLogged}
          icon={Clock}
          color="blue"
        />
        <SummaryCard
          title="Audit Compliance"
          value="Verified"
          icon={Shield}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Assignment Scope & Notes Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
          Operational Scope & Field Directives
        </h2>
        <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-4 rounded-lg border border-slate-200">
          {assignment.notes || "Standard field assignment protocol applies. The worker is deployed under supervisory leadership for contractual trade works and site health & safety governance."}
        </div>
      </div>
    </div>
  );
}
