import React, { useState } from "react";
import axios from "axios";
import { Plus, X, Layers, CheckCircle2, AlertCircle, Trash2 } from "lucide-react";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { shouldMask } from "../../../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function ScopeTab({ project, onUpdate }: { project: any, onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    title: "",
    description: "",
    quantity: 1,
    unit: "unit",
    contractValue: 0,
    notes: ""
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError("Scope item title is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/scopes`, form);
      setForm({
        title: "",
        description: "",
        quantity: 1,
        unit: "unit",
        contractValue: 0,
        notes: ""
      });
      setShowForm(false);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create scope item.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteScope = async (scopeId: string) => {
    if (!window.confirm("Remove this BOQ scope item from the project?")) return;
    setError(null);
    try {
      await axios.delete(`/api/projects/${project.id}/scopes/${scopeId}`);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to delete scope item.");
    }
  };

  const totalScopeValue = (project.scopes || []).reduce((sum: number, s: any) => sum + (Number(s.contractValue) || 0), 0);

  return (
    <div className="space-y-6 w-full animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
            <Layers size={18} className="text-brand-purple" />
            <span>Project Work Breakdown & Scope Items</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Contract deliverables, trade specifications, and unit valuations</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right hidden sm:block">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Scope Allocation</span>
            <span className="text-sm font-mono font-bold text-slate-800">
              {isFinancialMasked ? "***" : `SAR ${totalScopeValue.toLocaleString()}`}
            </span>
          </div>
          <ActionButton
            icon={showForm ? X : Plus}
            variant={showForm ? "outline" : "primary"}
            onClick={() => setShowForm(!showForm)}
          >
            {showForm ? "Cancel" : "Add Scope Item"}
          </ActionButton>
        </div>
      </div>

      {/* Full-width Inline Scope Form */}
      {showForm && (
        <div className="w-full bg-slate-50 border border-indigo-200 rounded-xl p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
            <div className="flex items-center gap-2 text-brand-purple font-bold text-sm">
              <Layers size={16} />
              <span>Define New Project Scope Item</span>
            </div>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-400 hover:text-slate-600 font-bold"
            >
              ✕
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Scope Title / Deliverable <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Civil Excavation & Shoring Phase 1"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Contract Value Allocation (SAR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={form.contractValue || ""}
                  onChange={(e) => setForm({ ...form, contractValue: parseFloat(e.target.value) || 0 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: parseFloat(e.target.value) || 1 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Measurement Unit
                </label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                >
                  <option value="unit">unit (Lump Sum / Item)</option>
                  <option value="m2">m² (Square Meters)</option>
                  <option value="m3">m³ (Cubic Meters)</option>
                  <option value="ton">ton (Metric Tons)</option>
                  <option value="kg">kg (Kilograms)</option>
                  <option value="hour">hour (Man-Hours)</option>
                  <option value="day">day (Days)</option>
                  <option value="month">month (Months)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Internal Notes
                </label>
                <input
                  type="text"
                  placeholder="e.g. In accordance with Section 3.2 specs"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Detailed Scope Description
              </label>
              <textarea
                rows={2}
                placeholder="Scope boundaries, handover criteria, technical methodology..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                icon={CheckCircle2}
                variant="primary"
                loading={saving}
              >
                {saving ? "Saving Scope..." : "Save Scope Item"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Scope Items Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {(!project.scopes || project.scopes.length === 0) ? (
          <EmptyState
            title="No Scope Items Defined"
            description="No work packages recorded yet. Click 'Add Scope Item' to define bill of quantities and contract deliverables."
            icon={Layers}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => setShowForm(true)}
              >
                Add Scope Item
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-5 py-3.5">Title & Description</th>
                  <th className="px-5 py-3.5">Quantity</th>
                  <th className="px-5 py-3.5">Unit</th>
                  <th className="px-5 py-3.5 text-right">Contract Value</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.scopes.map((s: any) => (
                  <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5">
                      <p className="font-bold text-slate-900">{s.title}</p>
                      {s.description && <p className="text-[11px] text-slate-500 mt-0.5">{s.description}</p>}
                      {s.notes && <span className="inline-block mt-1 text-[10px] text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded font-medium">{s.notes}</span>}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-slate-700">{s.quantity}</td>
                    <td className="px-5 py-3.5 text-slate-600 font-medium">{s.unit}</td>
                    <td className="px-5 py-3.5 font-mono font-bold text-slate-900 text-right">
                      {isFinancialMasked ? "***" : `SAR ${(Number(s.contractValue) || 0).toLocaleString()}`}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteScope(s.id)}
                        title="Delete Scope Item"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
