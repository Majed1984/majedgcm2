import React, { useState } from "react";
import { User, X, CheckCircle, AlertCircle, Save } from "lucide-react";
import { apiFetch } from "../../../lib/apiFetch";

export default function RequirementWorkerRegister({ requirementId, lines, onClose, onRegistered }: any) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    full_name: "",
    national_id: "",
    iqama_number: "",
    passport_number: "",
    employee_number: "",
    mobile_number: "",
    nationality: "",
    trade: lines?.length > 0 ? lines[0].job_title || lines[0].trade : "",
    basic_salary: 0,
    hourly_rate: 0,
    overtime_rate: 0,
    food_allowance: 0,
    accommodation_allowance: 0,
    transportation_allowance: 0,
    other_allowances: 0,
  });

  const handleSubmit = async (e: React.FormEvent, keepOpen = false) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/workers/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workers: [formData] })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to register worker");

      if (data.errors && data.errors.length > 0) {
        throw new Error(data.errors[0].reason);
      }

      setSuccess(`Worker successfully registered${data.reused > 0 ? " (Reused existing profile)" : ""}!`);
      
      if (keepOpen) {
        setFormData({ ...formData, full_name: "", national_id: "", iqama_number: "", passport_number: "", employee_number: "", mobile_number: "" });
        onRegistered();
      } else {
        onRegistered();
        onClose();
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-6">
      <div className="flex justify-between items-center border-b border-slate-200 pb-4">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <User size={18} className="text-indigo-600" />
            Register Worker to Requirement
          </h3>
          <p className="text-xs text-slate-500">Worker will be automatically assigned to this requirement.</p>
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

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-sm flex gap-2 items-start">
          <CheckCircle size={16} className="mt-0.5 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <form onSubmit={(e) => handleSubmit(e, false)} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
            <input required type="text" value={formData.full_name} onChange={(e) => setFormData({...formData, full_name: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Trade/Role *</label>
            <select required value={formData.trade} onChange={(e) => setFormData({...formData, trade: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white">
              {lines?.map((l: any) => (
                <option key={l.id} value={l.trade || l.job_title}>{l.trade || l.job_title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">National ID</label>
            <input type="text" value={formData.national_id} onChange={(e) => setFormData({...formData, national_id: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Iqama Number</label>
            <input type="text" value={formData.iqama_number} onChange={(e) => setFormData({...formData, iqama_number: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Passport Number</label>
            <input type="text" value={formData.passport_number} onChange={(e) => setFormData({...formData, passport_number: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number</label>
            <input type="text" value={formData.mobile_number} onChange={(e) => setFormData({...formData, mobile_number: e.target.value})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Basic Salary</label>
            <input type="number" value={formData.basic_salary} onChange={(e) => setFormData({...formData, basic_salary: parseFloat(e.target.value) || 0})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Hourly Rate</label>
            <input type="number" step="0.01" value={formData.hourly_rate} onChange={(e) => setFormData({...formData, hourly_rate: parseFloat(e.target.value) || 0})} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm font-bold hover:bg-slate-100">
            Cancel
          </button>
          <button type="button" onClick={(e) => handleSubmit(e, true)} disabled={loading} className="px-4 py-2 bg-indigo-100 text-indigo-700 rounded-lg text-sm font-bold hover:bg-indigo-200">
            Save & Add Another
          </button>
          <button type="submit" disabled={loading} className="px-4 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 flex items-center gap-2">
            <Save size={16} /> Save Worker
          </button>
        </div>
      </form>
    </div>
  );
}
