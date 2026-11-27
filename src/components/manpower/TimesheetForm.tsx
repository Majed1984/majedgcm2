import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft, FileText, Calendar, ShieldCheck, Sparkles, AlertCircle } from "lucide-react";
import { FormError } from "../SharedComponents";

export default function TimesheetForm() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const deploymentGroupIdParam = searchParams.get("deployment_group_id") || "";

  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState(deploymentGroupIdParam);
  
  // Set start and end date to encompass the current week
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(new Date().toISOString().split("T")[0]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [calculating, setCalculating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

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
  }, [selectedGroupId]);

  const handleGeneratePreview = () => {
    if (!selectedGroupId) return;
    setCalculating(true);

    // Call helper preview endpoint or local mock fetch based on attendance matching
    apiFetch(`/api/manpower/group-timesheets/preview?deployment_group_id=${selectedGroupId}&start_date=${startDate}&end_date=${endDate}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => {
        if (!res.ok) throw new Error("Preview generation failed");
        return res.json();
      })
      .then((data) => {
        setPreviewData(data);
        setCalculating(false);
      })
      .catch((err) => {
        console.error(err);
        setCalculating(false);
        // Fallback stub:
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
    setFormError(null);
    if (!selectedGroupId) return;
    setSaving(true);

    const payload = {
      deployment_group_id: selectedGroupId,
      start_date: startDate,
      end_date: endDate,
      title: `Group Timesheet [${startDate} to ${endDate}]`,
      notes: "Auto-compiled from daily site supervisor logs.",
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
        setSaving(false);
        setFormError("Failed to submit group timesheet.");
      });
  };

  return (
    <div className="space-y-6">
      <FormError message={formError} />
      <div className="flex items-center gap-4">
        <Link
          to="/manpower/group-timesheets"
          className="p-2 border border-slate-200 text-slate-600 hover:text-indigo-600 rounded-xl hover:bg-slate-50 transition-colors"
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Compile Group Timesheet</h2>
          <p className="text-sm text-slate-500">Aggregate daily logs into an official client timesheet ready for audit validation.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Date / Group selector panel */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 grid grid-cols-1 md:grid-cols-3 gap-6 items-end">
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Target Deployment Group</label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none"
            >
              <option value="">Choose Deployment Group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.code})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Cycle Start Date</label>
            <div className="relative">
              <Calendar size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Cycle End Date</label>
            <div className="relative">
              <Calendar size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Aggregation Summary Preview */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex justify-between items-center">
            <h3 className="font-bold text-slate-800 text-sm">Aggregated Attendance Audit Preview</h3>
            <span className="text-[10px] font-bold text-slate-400 bg-white border border-slate-200 px-2 py-0.5 rounded-lg">
              {previewData.length} records found
            </span>
          </div>

          {calculating ? (
            <div className="p-12 flex justify-center">
              <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
            </div>
          ) : previewData.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm flex flex-col items-center gap-2">
              <AlertCircle size={24} className="text-slate-300" />
              <span>No attendance logs exist in the selected range to compile. Ensure daily attendance has been recorded first.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Worker Code & Name</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Trade</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider text-center">Regular Hours</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider text-center">Overtime Hours</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider text-right">Estimated Gross billing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewData.map((row) => (
                    <tr key={row.worker_id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-900">{row.worker?.full_name}</div>
                        <div className="text-xs text-slate-400 font-mono mt-0.5">{row.worker?.code}</div>
                      </td>
                      <td className="px-6 py-4 font-semibold text-slate-700">{row.trade}</td>
                      <td className="px-6 py-4 text-center font-bold text-slate-800">{row.regular_hours}</td>
                      <td className="px-6 py-4 text-center font-bold text-slate-800">{row.overtime_hours}</td>
                      <td className="px-6 py-4 text-right font-extrabold text-emerald-700">
                        SR {Number(row.estimated_billing).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Form Action */}
        <div className="flex justify-end gap-3 bg-slate-50 border border-slate-200 p-4 rounded-2xl">
          <Link
            to="/manpower/group-timesheets"
            className="px-5 py-2 border border-slate-200 text-slate-700 rounded-xl text-sm font-semibold hover:bg-slate-100 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving || previewData.length === 0}
            className="inline-flex items-center gap-2 px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-all shadow-sm disabled:opacity-50"
          >
            <FileText size={16} />
            {saving ? "Compiling Timesheet..." : "Compile Group Timesheet"}
          </button>
        </div>
      </form>
    </div>
  );
}
