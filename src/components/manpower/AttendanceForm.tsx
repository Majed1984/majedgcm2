import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft, Save, Calendar, CheckCircle2, Users, Clock, Edit2 } from "lucide-react";
import { FormError } from "../SharedComponents";

export default function AttendanceForm() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  
  const deploymentGroupIdParam = searchParams.get("deployment_group_id") || "";

  const [deploymentGroups, setDeploymentGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState(deploymentGroupIdParam);
  const [workDate, setWorkDate] = useState(new Date().toISOString().split("T")[0]);
  
  const [workersList, setWorkersList] = useState<any[]>([]);
  const [rows, setRows] = useState<any[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    apiFetch("/api/manpower/deployment-groups?pageSize=500", {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        const groupsData = Array.isArray(data) ? data : (data?.items || []);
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
  }, [selectedGroupId]);

  useEffect(() => {
    if (selectedGroupId) {
      setLoading(true);
      apiFetch(`/api/manpower/deployment-groups/${selectedGroupId}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((groupData) => {
          if (groupData.workers) {
            setWorkersList(groupData.workers);
            setRows(
              groupData.workers.map((m: any) => ({
                worker_id: m.worker_id,
                full_name: m.worker?.full_name,
                code: m.worker?.code,
                trade: m.trade,
                status: "PRESENT",
                regular_hours: "8.0",
                overtime_hours: "0.0",
                remarks: "",
              }))
            );
          }
          setLoading(false);
        })
        .catch((err) => {
          console.error(err);
          setLoading(false);
        });
    }
  }, [selectedGroupId]);

  const handleStatusChange = (idx: number, status: string) => {
    const updated = [...rows];
    let regHrs = "8.0";
    if (status === "ABSENT" || status === "ANNUAL_LEAVE" || status === "SICK_LEAVE") {
      regHrs = "0.0";
    }
    updated[idx] = { ...updated[idx], status, regular_hours: regHrs };
    setRows(updated);
  };

  const handleRowChange = (idx: number, field: string, val: any) => {
    const updated = [...rows];
    updated[idx] = { ...updated[idx], [field]: val };
    setRows(updated);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (rows.length === 0) return;
    setSaving(true);

    const payload = {
      deployment_group_id: selectedGroupId,
      work_date: workDate,
      attendance_rows: rows,
    };

    apiFetch("/api/manpower/attendance", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "x-user-role": activeRole
      },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to save attendance");
        return res.json();
      })
      .then(() => {
        setSaving(false);
        navigate("/manpower/attendance");
      })
      .catch((err) => {
        console.error(err);
        setSaving(false);
        setFormError("Failed to log attendance grid.");
      });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <FormError message={formError} />
      <div className="flex items-center gap-4">
        <Link
          to="/manpower/attendance"
          className="p-2 border border-slate-200 text-slate-600 hover:text-indigo-600 rounded-xl hover:bg-slate-50 transition-colors"
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Daily Site Attendance Entry</h2>
          <p className="text-sm text-slate-500">Record check-in logs and work hours per site deployment group.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Form Selector Panel */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row gap-6 items-end">
          <div className="flex-1 w-full">
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Select Deployment Site Group</label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none"
            >
              <option value="">Choose Site Group</option>
              {deploymentGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.code})
                </option>
              ))}
            </select>
          </div>

          <div className="w-full md:w-64">
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Work Date</label>
            <div className="relative">
              <Calendar size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                required
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Worker Table */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          {loading ? (
            <div className="p-12 flex justify-center">
              <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
            </div>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              No workers exist in the selected deployment group roster.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Worker Code & Name</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Trade</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Attendance Status</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider w-32">Reg Hrs</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider w-32">OT Hrs</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Remarks / Logs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row, idx) => (
                    <tr key={row.worker_id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-950">{row.full_name}</div>
                        <div className="text-xs text-slate-400 mt-0.5 font-mono">{row.code}</div>
                      </td>
                      <td className="px-6 py-4 font-semibold text-slate-700">{row.trade}</td>
                      <td className="px-6 py-4">
                        <div className="flex gap-2">
                          {["PRESENT", "LATE", "ABSENT", "SICK_LEAVE"].map((status) => (
                            <button
                              key={status}
                              type="button"
                              onClick={() => handleStatusChange(idx, status)}
                              className={`px-3 py-1 text-[10px] font-extrabold uppercase rounded-lg border transition-all ${
                                row.status === status
                                  ? status === "PRESENT"
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                    : status === "LATE"
                                    ? "bg-amber-50 text-amber-700 border-amber-300"
                                    : status === "ABSENT"
                                    ? "bg-rose-50 text-rose-700 border-rose-300"
                                    : "bg-blue-50 text-blue-700 border-blue-300"
                                  : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
                              }`}
                            >
                              {status === "SICK_LEAVE" ? "Sick" : status.toLowerCase()}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <input
                          type="number"
                          step="0.5"
                          value={row.regular_hours}
                          onChange={(e) => handleRowChange(idx, "regular_hours", e.target.value)}
                          disabled={row.status === "ABSENT"}
                          className="w-20 px-2 py-1 bg-white border border-slate-200 rounded text-center text-sm font-bold disabled:opacity-50"
                        />
                      </td>
                      <td className="px-6 py-4">
                        <input
                          type="number"
                          step="0.5"
                          value={row.overtime_hours}
                          onChange={(e) => handleRowChange(idx, "overtime_hours", e.target.value)}
                          disabled={row.status === "ABSENT"}
                          className="w-20 px-2 py-1 bg-white border border-slate-200 rounded text-center text-sm font-bold disabled:opacity-50"
                        />
                      </td>
                      <td className="px-6 py-4">
                        <input
                          type="text"
                          value={row.remarks}
                          onChange={(e) => handleRowChange(idx, "remarks", e.target.value)}
                          placeholder="e.g. Completed hot-work permit"
                          className="w-full min-w-[200px] px-3 py-1 bg-white border border-slate-200 rounded text-sm"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Action Panel */}
        <div className="flex justify-end gap-3 bg-slate-50 border border-slate-200 p-4 rounded-2xl">
          <Link
            to="/manpower/attendance"
            className="px-5 py-2 border border-slate-200 text-slate-700 rounded-xl text-sm font-semibold hover:bg-slate-100 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving || rows.length === 0}
            className="inline-flex items-center gap-2 px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-all shadow-sm"
          >
            <Save size={16} />
            {saving ? "Saving Logs..." : "Submit Daily Attendance Log"}
          </button>
        </div>
      </form>
    </div>
  );
}
