import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Calendar, User, Briefcase, MapPin, 
  Clock, Shield, DollarSign, FileText, CheckCircle
} from "lucide-react";
import { format } from "date-fns";

export default function AssignmentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [assignment, setAssignment] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    setLoading(true);
    setError("");
    apiFetch(`/api/manpower/assignments/${id}`, {
      headers: { "x-user-role": activeRole }
    })
      .then(async (res) => {
        if (res.ok) {
          return res.json();
        }
        // Fallback to list lookup
        const listRes = await apiFetch("/api/manpower/assignments?pageSize=500", {
          headers: { "x-user-role": activeRole }
        });
        const data = await listRes.json();
        const list = Array.isArray(data) ? data : (data?.items || []);
        return list.find((asg: any) => asg.id === id) || null;
      })
      .then((found: any) => {
        if (found) {
          setAssignment(found);
        } else {
          setError("Requested Worker Assignment record was not found.");
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError("Failed to fetch assignment details.");
        setLoading(false);
      });
  }, [id, activeRole]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] space-y-4">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
        <p className="text-slate-500 font-medium text-sm">Querying assignment parameters...</p>
      </div>
    );
  }

  if (error || !assignment) {
    return (
      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-6 text-center max-w-lg mx-auto my-12 space-y-3">
        <p className="font-bold text-sm">{error || "No assignment selected."}</p>
        <Link 
          to="/manpower/assignments" 
          className="inline-flex items-center gap-1.5 text-xs text-indigo-600 hover:underline font-bold"
        >
          <ArrowLeft size={14} /> Return to Worker Assignments
        </Link>
      </div>
    );
  }

  const worker = assignment.worker || {};
  const group = assignment.deployment_group || {};

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link 
            to="/manpower/assignments" 
            className="p-2 border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                {assignment.code || "ASG-XXXX"}
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                assignment.status === "ACTIVE" 
                  ? "bg-emerald-50 text-emerald-700" 
                  : "bg-slate-100 text-slate-500"
              }`}>
                {assignment.status || "ACTIVE"}
              </span>
            </div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900 mt-1">
              Deployment Assignment Details
            </h2>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column: Worker Master Card & Compensation */}
        <div className="space-y-6 md:col-span-1">
          {/* Worker Info Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
            <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
              <User size={14} className="text-indigo-600" /> Worker Master Profile
            </h3>
            
            <div>
              <div className="text-xs font-bold text-slate-900">
                {worker.full_name || `${worker.first_name || ""} ${worker.last_name || ""}`.trim() || "Assigned Worker"}
              </div>
              <p className="text-[10px] text-slate-500 mt-0.5 font-mono">{worker.code || worker.worker_code || "No code"}</p>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1">
              <div>
                <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Designated Trade</span>
                <span className="text-xs font-bold text-slate-700">{worker.trade || "Labourer"}</span>
              </div>
              <div>
                <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Skill Tier</span>
                <span className="text-xs font-bold text-slate-700">{worker.skill_level || "Semi-Skilled"}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Nationality</span>
                <span className="text-xs font-semibold text-slate-700">{worker.nationality || "N/A"}</span>
              </div>
              <div>
                <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Status</span>
                <span className="text-xs font-bold text-emerald-600">{worker.status || "ACTIVE"}</span>
              </div>
            </div>
          </div>

          {/* Wage Ledger Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
            <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
              <DollarSign size={14} className="text-indigo-600" /> Wage & Billing Ledger
            </h3>

            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-50 pb-2">
                <span className="text-xs text-slate-500 font-medium">Regular Rate</span>
                <span className="text-xs font-mono font-extrabold text-slate-800 tabular-nums">
                  SAR {Number(assignment.regular_rate || worker.hourly_rate || 0).toFixed(2)}/hr
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-slate-50 pb-2">
                <span className="text-xs text-slate-500 font-medium">Overtime Rate</span>
                <span className="text-xs font-mono font-extrabold text-slate-800 tabular-nums">
                  SAR {Number(assignment.overtime_rate || worker.overtime_rate || 0).toFixed(2)}/hr
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 font-medium">Payroll Eligible</span>
                <span className="text-[10px] bg-emerald-50 text-emerald-700 font-extrabold uppercase px-2 py-0.5 rounded">
                  {worker.payroll_eligibility !== false ? "WPS APPROVED" : "INELIGIBLE"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Deployment Placement & Site details */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs md:col-span-2 space-y-6">
          <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
            <Briefcase size={14} className="text-indigo-600" /> Active Placement Parameters
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="space-y-1">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Deployment Group
              </span>
              <div className="text-xs font-bold text-slate-900">{group.name || "N/A"}</div>
              <p className="text-[10px] text-indigo-600 font-mono font-bold mt-0.5">{group.code || "No code"}</p>
            </div>

            <div className="space-y-1">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Site Location
              </span>
              <div className="text-xs font-bold text-slate-700 flex items-center gap-1">
                <MapPin size={13} className="text-slate-400 shrink-0" />
                {group.site_location || "Not registered"}
              </div>
            </div>

            <div className="space-y-1">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Deployment Start Date
              </span>
              <div className="text-xs font-bold text-slate-700 flex items-center gap-1">
                <Calendar size={13} className="text-slate-400 shrink-0" />
                {assignment.start_date ? format(new Date(assignment.start_date), "dd MMM yyyy") : "N/A"}
              </div>
            </div>

            <div className="space-y-1">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Standard Working Hours
              </span>
              <div className="text-xs font-bold text-slate-700 flex items-center gap-1">
                <Clock size={13} className="text-slate-400 shrink-0" />
                {group.standard_hours_per_day || 8} hrs/day • {group.standard_days_per_week || 6} days/week
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-2">
            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Deployment Notes & Directives
            </span>
            <div className="bg-slate-50 border border-slate-200 p-4 rounded-lg text-xs text-slate-600 leading-relaxed font-semibold">
              {assignment.notes || "No custom instructions registered for this deployment."}
            </div>
          </div>

          {/* Secure compliance checklist */}
          <div className="border-t border-slate-100 pt-5 space-y-4">
            <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Shield size={14} className="text-indigo-600" /> SecCompliance Verification
            </h4>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex items-center gap-2 bg-emerald-50/50 border border-emerald-100 p-2.5 rounded-lg text-emerald-800 font-bold">
                <CheckCircle size={14} className="text-emerald-600" />
                <span>Onboarding Mobilization Initiated</span>
              </div>
              <div className="flex items-center gap-2 bg-emerald-50/50 border border-emerald-100 p-2.5 rounded-lg text-emerald-800 font-bold">
                <CheckCircle size={14} className="text-emerald-600" />
                <span>Trade Certification Verified</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
