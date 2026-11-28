import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../../../lib/apiFetch";
import { CalendarClock, Calendar, Clock, Grid, Plus } from "lucide-react";
import RequirementTimesheetCreate from "./RequirementTimesheetCreate";
import WeeklyMusterMatrix from "../WeeklyMusterMatrix";
import MonthlyMusterMatrix from "../MonthlyMusterMatrix";
import AttendanceList from "../AttendanceList";
import { StatusBadge } from "../../SharedComponents";

type MusterSubTab = "WEEKLY_MATRIX" | "MONTHLY_MATRIX" | "DAILY_LOG" | "GROUP_TIMESHEETS";

export default function TimesheetsTab({
  requirementId,
  activeRole,
}: {
  requirementId: string;
  activeRole: string;
}) {
  const [subTab, setSubTab] = useState<MusterSubTab>("WEEKLY_MATRIX");
  const [timesheets, setTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    fetchTimesheets();
  }, [requirementId]);

  const fetchTimesheets = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/timesheets`, {
        headers: { "x-user-role": activeRole },
      });
      if (res.ok) {
        const data = await res.json();
        setTimesheets(data.items || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const subTabs: {
    id: MusterSubTab;
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }[] = [
    { id: "WEEKLY_MATRIX", label: "Weekly Muster Matrix", icon: Grid },
    { id: "MONTHLY_MATRIX", label: "Monthly Muster Matrix", icon: Calendar },
    { id: "DAILY_LOG", label: "Daily Muster Log", icon: Clock },
    {
      id: "GROUP_TIMESHEETS",
      label: `Group Timesheets (${timesheets.length})`,
      icon: CalendarClock,
    },
  ];

  const getStatusVariant = (
    status: string
  ): "success" | "warning" | "error" | "info" | "neutral" => {
    const s = String(status || "").toUpperCase();
    if (s === "APPROVED" || s === "PROCESSED") return "success";
    if (s === "REJECTED") return "error";
    if (s === "SUBMITTED" || s === "UNDER_REVIEW" || s === "PENDING_VERIFICATION") return "info";
    if (s === "DRAFT") return "warning";
    return "neutral";
  };

  return (
    <div className="space-y-5">
      {/* Unified Muster & Timesheets Sub-Navigation Bar */}
      <div className="bg-slate-50 border border-slate-200 p-1.5 rounded-xl flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {subTabs.map((t) => {
            const Icon = t.icon;
            const isActive = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  if (t.id !== "GROUP_TIMESHEETS") setShowCreate(false);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? "bg-white text-brand-purple shadow-2xs border border-slate-200"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
              >
                <Icon size={14} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. Weekly Muster Matrix (Scoped to Requirement Crews) */}
      {subTab === "WEEKLY_MATRIX" && (
        <WeeklyMusterMatrix
          requirementId={requirementId}
          embedded
          onCompileClick={() => {
            setSubTab("GROUP_TIMESHEETS");
            setShowCreate(true);
          }}
        />
      )}

      {/* 2. Monthly Muster Matrix (Full Calendar Month Day 1..31 Scoped to Requirement Crews) */}
      {subTab === "MONTHLY_MATRIX" && (
        <MonthlyMusterMatrix
          requirementId={requirementId}
          embedded
          onCompiledTimesheet={() => {
            fetchTimesheets();
            setSubTab("GROUP_TIMESHEETS");
          }}
        />
      )}

      {/* 3. Daily Muster Log (Scoped to Requirement Attendance Logs) */}
      {subTab === "DAILY_LOG" && <AttendanceList requirementId={requirementId} embedded />}

      {/* 4. Group Timesheets (Scoped to Requirement) */}
      {subTab === "GROUP_TIMESHEETS" && (
        <div className="space-y-5">
          {showCreate ? (
            <RequirementTimesheetCreate
              requirementId={requirementId}
              activeRole={activeRole}
              onClose={() => setShowCreate(false)}
              onCreated={() => {
                setShowCreate(false);
                fetchTimesheets();
              }}
            />
          ) : (
            <div className="flex flex-wrap justify-between items-center gap-3 bg-white p-4 rounded-xl border border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Group Timesheets</h3>
                <p className="text-xs text-slate-500">
                  Compiled crew timesheets for client sign-off, ProjectCost posting, Payroll &amp; ZATCA invoicing
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="px-4 py-2 bg-brand-purple text-white hover:bg-indigo-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} /> Create Group Timesheet
              </button>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Loading requirement timesheets...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-5 py-3.5 font-bold">Code</th>
                      <th className="px-5 py-3.5 font-bold">Deployment Crew</th>
                      <th className="px-5 py-3.5 font-bold">Period</th>
                      <th className="px-5 py-3.5 font-bold text-right">Reg / OT Hours</th>
                      <th className="px-5 py-3.5 font-bold">Status</th>
                      <th className="px-5 py-3.5 font-bold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {timesheets.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                          No group timesheets created yet for this requirement. Log muster in Weekly/Monthly Matrix or click Create Group Timesheet.
                        </td>
                      </tr>
                    ) : (
                      timesheets.map((ts) => (
                        <tr key={ts.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">
                            {ts.code}
                          </td>
                          <td className="px-5 py-3.5 font-semibold text-slate-800">
                            {ts.deployment_group?.name || ts.deployment_group?.code || "All Crews"}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-slate-600">
                            {new Date(ts.period_start).toISOString().split("T")[0]} →{" "}
                            {new Date(ts.period_end).toISOString().split("T")[0]}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono font-semibold text-slate-700">
                            {Number(ts.total_regular_hours || 0)}h reg
                            {Number(ts.total_overtime_hours || 0) > 0
                              ? ` + ${Number(ts.total_overtime_hours)}h OT`
                              : ""}
                          </td>
                          <td className="px-5 py-3.5">
                            <StatusBadge
                              status={ts.status}
                              variant={getStatusVariant(ts.status)}
                            />
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => navigate(`/manpower/group-timesheets/${ts.id}`)}
                              className="px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold hover:bg-indigo-100 cursor-pointer"
                            >
                              Open Dossier
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
