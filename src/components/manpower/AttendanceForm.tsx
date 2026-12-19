import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { loadMuster, loadGroups } from "./muster";
import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { 
  ArrowLeft, 
  Save, 
  Calendar, 
  CheckCircle2, 
  Users, 
  Clock, 
  AlertTriangle,
  Building2,
  MapPin,
  Check
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  ActionButton 
} from "../SharedComponents";

export default function AttendanceForm() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  
  const deploymentGroupIdParam = searchParams.get("deployment_group_id") || "";
  const [deploymentGroups, setDeploymentGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState(deploymentGroupIdParam);
  const [workDate, setWorkDate] = useState(new Date().toISOString().split("T")[0]);
  
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeRole = sessionRoleValue();

  useEffect(() => {
    loadGroups(activeRole)
      .then((groupsData) => {
        setDeploymentGroups(groupsData);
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

  useEffect(() => {
    let current = true;
    setRows([]);
    if (!selectedGroupId || !workDate) return;
    setLoading(true);
    setErrorMessage(null);
    loadMuster(selectedGroupId, [workDate], activeRole).then(({group,grid}) => {
      if (!current) return;
      setRows(group.workers.filter((m:any) => m.status === "ACTIVE" &&
        [m,group].every(r=>workDate >= r.start_date.slice(0,10) && (!r.end_date || workDate <= r.end_date.slice(0,10))))
        .map((m:any) => {
          const day = grid[m.worker_id][workDate];
          return { ...day, worker_id:m.worker_id, full_name:m.worker?.full_name,
            code:m.worker?.code, trade:m.trade, remarks:day.note ?? "" };
        }));
    }).catch(err=>{if(current) setErrorMessage(err.message);})
      .finally(()=>{if(current) setLoading(false);});
    return () => { current=false; };
  }, [selectedGroupId, workDate, activeRole]);

  const handleRowChange = (index: number, field: string, value: any) => {
    const updated = [...rows];
    if (field === "status" && ["ABSENT", "REST_DAY", "ON_LEAVE", "SICK"].includes(String(value).toUpperCase())) {
      updated[index] = { ...updated[index], status: value, regular_hours: 0, overtime_hours: 0 };
    } else {
      updated[index] = { ...updated[index], [field]: value };
    }
    if (field === "status" && rows[index].status === "UNRECORDED" && value === "PRESENT") updated[index].regular_hours=8;
    updated[index].dirty=true;
    if (field === "remarks") updated[index].noteEdited=true;
    setRows(updated);
  };

  const handleMarkAllPresent = (hours = 8) => {
    setRows(rows.map(r => r.status !== "UNRECORDED" || r.dirty ? r : ({
      dirty: true,
      ...r,
      status: "PRESENT",
      regular_hours: hours,
      overtime_hours: 0
    })));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroupId) {
      setErrorMessage("Please select a target Deployment Group.");
      return;
    }
    if (rows.length === 0) {
      setErrorMessage("No workers found in selected crew. Assign workers to this group first.");
      return;
    }

    const changes=rows.filter(r=>r.dirty);
    if (!changes.length || changes.some(r=>r.status==="UNRECORDED")) {
      setErrorMessage("Choose a status for each edited worker before saving.");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      const res = await apiFetch("/api/manpower/attendance", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          deployment_group_id: selectedGroupId,
          work_date: workDate,
          attendance_records: changes.map((r) => ({
            worker_id: r.worker_id,
            status: r.status,
            hours_worked: Number(r.regular_hours) || 0,
            regular_hours: Number(r.regular_hours) || 0,
            overtime_hours: Number(r.overtime_hours) || 0,
            remarks: r.noteEdited ? r.remarks : undefined
          }))
        })
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to commit attendance records.");
      }

      navigate("/manpower/attendance");
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err.message || "Failed to save attendance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[
            { label: "Logistics & Resources", href: "/manpower" },
            { label: "Daily Attendance", href: "/manpower/attendance" },
            { label: "Log Muster Sheet" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Record Daily Muster Sheet</h1>
              <p className="text-sm text-slate-500">
                Log regular and overtime shift hours per deployed craftsman with supervisor endorsement.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/manpower/attendance"
            className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Cancel
          </Link>
          <ActionButton
            label={saving ? "Saving Muster..." : `Save Muster Sheet (${rows.length} Workers)`}
            icon={Save}
            variant="primary"
            onClick={handleSubmit}
            disabled={saving || loading || rows.length === 0}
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
        {/* Section 1: Crew & Shift Selection */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Users className="w-5 h-5 text-purple-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">1. Shift Parameters & Target Crew</h2>
              <p className="text-xs text-slate-500">Select the deployment group and working date to generate roster muster.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Deployment Crew *</label>
              <select
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                required
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              >
                <option value="">Select Crew...</option>
                {deploymentGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.groupCode || g.code || "DG"} - {g.name || g.groupName} ({g.siteName || g.worksite || "Site"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Muster Work Date *</label>
              <input
                type="date"
                required
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Worker Muster Roster */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-purple-700" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  2. Daily Craftsman Shift Roster ({rows.length} Personnel)
                </h2>
                <p className="text-xs text-slate-500">Verify attendance presence, billable shift hours, and overtime endorsement.</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleMarkAllPresent(8)}
                className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 transition-colors"
              >
                Fill Blank Rows 8h Present
              </button>
              <button
                type="button"
                onClick={() => handleMarkAllPresent(10)}
                className="px-3 py-1.5 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded-lg border border-purple-200 transition-colors"
              >
                Fill Blank Rows 10h Present
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Craftsman Profile</th>
                  <th className="py-3 px-4">Trade Scope</th>
                  <th className="py-3 px-4">Attendance Status</th>
                  <th className="py-3 px-4 w-28 text-center">Regular Hours</th>
                  <th className="py-3 px-4 w-28 text-center">Overtime Hours</th>
                  <th className="py-3 px-4">Supervisor Endorsement Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                      <p className="text-xs">Loading crew roster...</p>
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                      No personnel currently assigned to this deployment crew.
                    </td>
                  </tr>
                ) : (
                  rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{row.full_name}</div>
                        <div className="font-mono text-[11px] text-purple-600">{row.code}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                          {row.trade}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={row.status}
                          onChange={(e) => handleRowChange(idx, "status", e.target.value)}
                          className="text-xs p-1.5 rounded border border-slate-200 bg-white font-medium"
                        >
                          <option value="UNRECORDED" disabled>Unrecorded</option>
                          <option value="SICK">SICK</option>
                          <option value="ON_LEAVE">ON LEAVE</option>
                          <option value="HALF_DAY">HALF DAY</option>
                          <option value="PRESENT">PRESENT</option>
                          <option value="LATE">LATE</option>
                          <option value="ABSENT">ABSENT</option>
                          <option value="REST_DAY">REST DAY</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="24"
                          value={row.regular_hours}
                          onChange={(e) => handleRowChange(idx, "regular_hours", parseFloat(e.target.value) || 0)}
                          className="w-20 text-xs p-1.5 rounded border border-slate-200 text-center font-mono focus:outline-none focus:ring-1 focus:ring-purple-600"
                        />
                      </td>
                      <td className="py-3 px-4 text-center">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="16"
                          value={row.overtime_hours}
                          onChange={(e) => handleRowChange(idx, "overtime_hours", parseFloat(e.target.value) || 0)}
                          className="w-20 text-xs p-1.5 rounded border border-slate-200 text-center font-mono focus:outline-none focus:ring-1 focus:ring-purple-600"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="text"
                          placeholder="e.g., Gate 4 induction, emergency night shift"
                          value={row.remarks}
                          onChange={(e) => handleRowChange(idx, "remarks", e.target.value)}
                          className="w-full text-xs p-1.5 rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-600"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <Link
              to="/manpower/attendance"
              className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving || loading || rows.length === 0}
              className="px-6 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg disabled:opacity-50 transition-colors shadow-sm"
            >
              {saving ? "Saving..." : `Submit Muster Log (${rows.length} Craftsmen)`}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
