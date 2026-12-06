import React, { useState } from "react";
import { apiFetch } from "../../../lib/apiFetch";
import { CalendarClock, Save, X, AlertCircle } from "lucide-react";

export default function RequirementTimesheetCreate({ requirementId, onClose, onCreated, activeRole }: any) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const [formData, setFormData] = useState({
    period_start: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
    period_end: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).toISOString().split('T')[0],
    notes: ""
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/timesheets`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify(formData)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create timesheet");
      onCreated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-6 animate-fade-in">
      <div className="flex justify-between items-center border-b border-slate-200 pb-4">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <CalendarClock size={18} className="text-indigo-600" />
            Create Group Timesheet
          </h3>
          <p className="text-xs text-slate-500">Automatically loads all eligible active workers in this requirement.</p>
        </div>
        <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg">
          <X size={18} />
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-sm flex gap-2 items-start">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Period Start *</label>
            <input required type="date" value={formData.period_start} onChange={(e) => setFormData({...formData, period_start: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Period End *</label>
            <input required type="date" value={formData.period_end} onChange={(e) => setFormData({...formData, period_end: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-700 mb-1">Notes</label>
            <textarea rows={2} value={formData.notes} onChange={(e) => setFormData({...formData, notes: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm font-bold hover:bg-slate-100">
            Cancel
          </button>
          <button type="submit" disabled={loading} className="px-4 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 flex items-center gap-2">
            <Save size={16} /> Generate Timesheet
          </button>
        </div>
      </form>
    </div>
  );
}
