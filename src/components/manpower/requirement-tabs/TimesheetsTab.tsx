import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../../../lib/apiFetch";
import { CalendarClock, Plus } from "lucide-react";
import RequirementTimesheetCreate from "./RequirementTimesheetCreate";

export default function TimesheetsTab({ requirementId, activeRole }: { requirementId: string, activeRole: string }) {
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
        headers: { "x-user-role": activeRole }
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

  if (loading) return <div className="p-8 text-center text-slate-500">Loading timesheets...</div>;

  return (
    <div className="space-y-6">
      
      {showCreate ? (
        <RequirementTimesheetCreate
           requirementId={requirementId}
           activeRole={activeRole}
           onClose={() => setShowCreate(false)}
           onCreated={() => { setShowCreate(false); fetchTimesheets(); }}
        />
      ) : (
        <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <h3 className="font-bold text-slate-800">Group Timesheets</h3>
            <p className="text-sm text-slate-500">Manage time and attendance for this requirement</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setShowCreate(true)} className="px-4 py-2 bg-indigo-600 text-white hover:bg-indigo-700 rounded-xl text-sm font-bold flex items-center gap-2">
              <Plus size={14} /> Create Timesheet
            </button>
          </div>
        </div>
      )}

      
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-4 font-bold text-slate-700">Code</th>
              <th className="px-6 py-4 font-bold text-slate-700">Group</th>
              <th className="px-6 py-4 font-bold text-slate-700">Period</th>
              <th className="px-6 py-4 font-bold text-slate-700">Status</th>
              <th className="px-6 py-4 font-bold text-slate-700 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {timesheets.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                  No timesheets created yet.
                </td>
              </tr>
            ) : (
              timesheets.map(ts => (
                <tr key={ts.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4 font-bold text-slate-800">{ts.code}</td>
                  <td className="px-6 py-4 text-slate-600">{ts.deployment_group?.name || "All"}</td>
                  <td className="px-6 py-4 text-slate-600">{new Date(ts.period_start).toLocaleDateString()} - {new Date(ts.period_end).toLocaleDateString()}</td>
                  <td className="px-6 py-4">
                    <span className="px-2 py-1 border rounded-lg text-xs font-bold">
                      {ts.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button onClick={() => navigate(`/manpower/group-timesheets/${ts.id}`)} className="text-indigo-600 font-bold hover:underline">View</button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
