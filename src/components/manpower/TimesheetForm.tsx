import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { 
  ArrowLeft, 
  Calendar, 
  Clock, 
  Users, 
  Sparkles, 
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  AlertTriangle
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  ActionButton 
} from "../SharedComponents";

export default function TimesheetForm() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const deploymentGroupIdParam = searchParams.get("deployment_group_id") || "";
  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState(deploymentGroupIdParam);
  
  // Set start and end date to encompass the past 7 days
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(new Date().toISOString().split("T")[0]);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("Compiled from daily supervisor muster logs.");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [calculating, setCalculating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeRole = sessionRoleValue();

  useEffect(() => {
    apiFetch("/api/manpower/deployment-groups?pageSize=500", {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        const groupsData = Array.isArray(data) ? data : (data?.items || []);
        setGroups(groupsData);
        if (groupsData.length > 0 && !selectedGroupId) {
          setSelectedGroupId(groupsData[0].id);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setLoading(false);
      });
  }, []);

  const handleGeneratePreview = () => {
    if (!selectedGroupId) return;
    setCalculating(true);
    apiFetch(`/api/manpower/group-timesheets/preview?deployment_group_id=${selectedGroupId}&start_date=${startDate}&end_date=${endDate}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => {
        if (!res.ok) throw new Error("Preview generation failed");
        return res.json();
      })
      .then((data) => {
        setPreviewData(Array.isArray(data) ? data : (data?.items || []));
        setCalculating(false);
      })
      .catch(() => {
        setCalculating(false);
        setPreviewData([]);
      });
  };

  useEffect(() => {
    if (selectedGroupId && startDate && endDate) {
      handleGeneratePreview();
    }
  }, [selectedGroupId, startDate, endDate]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!selectedGroupId) {
      setErrorMessage("Please select a target Deployment Crew.");
      return;
    }
    setSaving(true);
    const payload = {
      deployment_group_id: selectedGroupId,
      start_date: startDate,
      end_date: endDate,
      title: title || `Group Timesheet [${startDate} to ${endDate}]`,
      notes: notes || "Compiled from daily supervisor muster logs.",
    };

    apiFetch("/api/manpower/group-timesheets", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "x-user-role": activeRole
      },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to compile timesheet");
        return res.json();
      })
      .then(() => {
        setSaving(false);
        navigate("/manpower/group-timesheets");
      })
      .catch((err) => {
        console.error(err);
        setErrorMessage(err.message || "Failed to submit timesheet.");
        setSaving(false);
      });
  };

  const selectedGroupObj = groups.find(g => g.id === selectedGroupId);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[
            { label: "Logistics & Resources", href: "/manpower" },
            { label: "Group Timesheets", href: "/manpower/group-timesheets" },
            { label: "Compile Timesheet" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <CalendarClock className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Compile Group Timesheet</h1>
              <p className="text-sm text-slate-500">
                Aggregate daily muster logs into a verified group timesheet for contractor review and approval.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/manpower/group-timesheets"
            className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Cancel
          </Link>
          <ActionButton
            label={saving ? "Compiling..." : "Compile Group Timesheet"}
            icon={Sparkles}
            variant="primary"
            onClick={handleSubmit}
            disabled={saving || !selectedGroupId}
          />
        </div>
      </div>

      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Parameters */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Users className="w-5 h-5 text-purple-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">1. Timesheet Parameters & Billing Window</h2>
              <p className="text-xs text-slate-500">Select crew and date boundary for muster hours aggregation.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Deployment Crew *</label>
              <select
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                required
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              >
                <option value="">Select Crew...</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.groupCode || g.code || "DG"} - {g.name || g.groupName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Period Start Date *</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Period End Date *</label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Timesheet Custom Title (Optional)</label>
              <input
                type="text"
                placeholder={`e.g., Week 43 Yanbu Site Crew - ${selectedGroupObj?.name || 'General'}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Supervisor Notes & Remarks</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Compiled from daily site supervisor logs."
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Aggregated Muster Preview */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-purple-700" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">2. Attendance Muster Aggregation</h2>
                <p className="text-xs text-slate-500">Muster records detected for this billing period.</p>
              </div>
            </div>
            {calculating && (
              <span className="text-xs text-purple-700 font-medium animate-pulse flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                Aggregating muster logs...
              </span>
            )}
          </div>

          {previewData.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Craftsman</th>
                    <th className="py-2.5 px-4">Trade</th>
                    <th className="py-2.5 px-4 text-center">Regular Hours</th>
                    <th className="py-2.5 px-4 text-center">Overtime Hours</th>
                    <th className="py-2.5 px-4 text-center">Total Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {previewData.map((row: any, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-semibold text-slate-800">
                        {row.worker?.full_name || `${row.worker?.first_name || ""} ${row.worker?.last_name || ""}`.trim() || row.full_name || row.worker_name || "Craftsman"}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{row.trade || "General"}</td>
                      <td className="py-2.5 px-4 text-center font-mono">{Number(row.regular_hours || 0).toFixed(1)}</td>
                      <td className="py-2.5 px-4 text-center font-mono text-amber-700">{Number(row.overtime_hours || 0).toFixed(1)}</td>
                      <td className="py-2.5 px-4 text-center font-mono font-bold text-purple-700">
                        {(Number(row.regular_hours || 0) + Number(row.overtime_hours || 0)).toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 text-center text-xs text-slate-500">
              Ready to compile timesheet from logged muster entries between {startDate} and {endDate}.
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3">
            <Link
              to="/manpower/group-timesheets"
              className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving || !selectedGroupId}
              className="px-6 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg disabled:opacity-50 transition-colors shadow-sm"
            >
              {saving ? "Compiling..." : "Confirm & Compile Group Timesheet"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
