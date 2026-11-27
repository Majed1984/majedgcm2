import React, { useState } from "react";
import axios from "axios";
import { Plus, X, DollarSign, AlertCircle, CheckCircle2, TrendingUp, TrendingDown, Layers } from "lucide-react";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { shouldMask } from "../../../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

export default function CostsTab({ project, onUpdate }: { project: any, onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form State
  const [form, setForm] = useState({
    itemName: "",
    category: "MATERIALS",
    isActual: false,
    stageId: "",
    unit: "unit",
    quantity: 1,
    unitPrice: 0,
    notes: ""
  });

  const categories = [
    "MATERIALS",
    "MANPOWER",
    "EQUIPMENT",
    "SUBCONTRACTOR",
    "TRANSPORTATION",
    "OVERHEAD",
    "OTHER"
  ];

  // Flatten all stages across project milestones for stage selection
  const allStages = (project.milestones || []).flatMap((m: any) => 
    (m.stages || []).map((s: any) => ({ ...s, milestoneName: m.name }))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.itemName.trim()) {
      setError("Item name or description is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (form.stageId) {
        // Submit itemized StageCostLineItem
        await axios.post(`/api/stages/${form.stageId}/line-items`, {
          category: form.category,
          isActual: form.isActual,
          itemName: form.itemName,
          unit: form.unit,
          quantity: Number(form.quantity) || 1,
          unitPrice: Number(form.unitPrice) || 0
        });
      }

      // Also create ProjectCost entry so it appears on project financial ledger
      await axios.post(`/api/projects/${project.id}/costs`, {
        stageId: form.stageId || null,
        category: form.category,
        description: form.itemName,
        quantity: Number(form.quantity) || 1,
        unit: form.unit,
        unitCost: Number(form.unitPrice) || 0,
        estimatedCost: !form.isActual ? (Number(form.quantity) || 1) * (Number(form.unitPrice) || 0) : 0,
        actualCost: form.isActual ? (Number(form.quantity) || 1) * (Number(form.unitPrice) || 0) : 0
      });

      setForm({
        itemName: "",
        category: "MATERIALS",
        isActual: false,
        stageId: "",
        unit: "unit",
        quantity: 1,
        unitPrice: 0,
        notes: ""
      });
      setShowForm(false);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record project cost.");
    } finally {
      setSaving(false);
    }
  };

  const totalEstimated = project.estimatedCost || (project.costs || []).reduce((sum: number, c: any) => sum + (Number(c.estimatedCost) || 0), 0);
  const totalActual = project.actualCost || (project.costs || []).reduce((sum: number, c: any) => sum + (Number(c.actualCost) || 0), 0);
  const variance = totalEstimated - totalActual;
  const variancePercent = totalEstimated > 0 ? ((variance / totalEstimated) * 100) : 0;

  // Category breakdown calculation
  const categoryBreakdown = categories.map(cat => {
    const est = (project.costs || [])
      .filter((c: any) => (c.category || "").toUpperCase() === cat)
      .reduce((sum: number, c: any) => sum + (Number(c.estimatedCost) || 0), 0);
    const act = (project.costs || [])
      .filter((c: any) => (c.category || "").toUpperCase() === cat)
      .reduce((sum: number, c: any) => sum + (Number(c.actualCost) || 0), 0);
    return { category: cat, estimated: est, actual: act, diff: est - act };
  });

  return (
    <div className="space-y-6 w-full animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
            <DollarSign size={18} className="text-brand-purple" />
            <span>Project Cost Control & Budget Variance</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Estimated budget line items vs. real-time actual incurred expenditures</p>
        </div>
        <div className="flex items-center gap-3">
          <ActionButton
            icon={showForm ? X : Plus}
            variant={showForm ? "outline" : "primary"}
            onClick={() => setShowForm(!showForm)}
          >
            {showForm ? "Cancel" : "Add Cost Item"}
          </ActionButton>
        </div>
      </div>

      {/* Variance KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Estimated Budget</span>
          <div className="text-xl font-black font-mono text-slate-900 mt-1">
            {isFinancialMasked ? "***" : `SAR ${totalEstimated.toLocaleString()}`}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Actual Incurred</span>
          <div className="text-xl font-black font-mono text-brand-purple mt-1">
            {isFinancialMasked ? "***" : `SAR ${totalActual.toLocaleString()}`}
          </div>
        </div>

        <div className={`p-4 rounded-xl border shadow-xs ${variance >= 0 ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900' : 'bg-rose-50/50 border-rose-200 text-rose-900'}`}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider">
              {variance >= 0 ? "Under Budget Margin" : "Budget Overrun"}
            </span>
            {variance >= 0 ? <TrendingUp size={16} className="text-emerald-600" /> : <TrendingDown size={16} className="text-rose-600" />}
          </div>
          <div className="text-xl font-black font-mono mt-1">
            {isFinancialMasked ? "***" : `SAR ${Math.abs(variance).toLocaleString()}`}
            {!isFinancialMasked && (
              <span className="text-xs font-bold ml-1.5 font-sans">
                ({variancePercent >= 0 ? "+" : ""}{variancePercent.toFixed(1)}%)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Full-width Inline Cost Form */}
      {showForm && (
        <div className="w-full bg-slate-50 border border-indigo-200 rounded-xl p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
            <div className="flex items-center gap-2 text-brand-purple font-bold text-sm">
              <DollarSign size={16} />
              <span>Record New Cost Entry / Stage Line Item</span>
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Item Description <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Ready-Mix Concrete 350kg/cm2 (50 m3)"
                  value={form.itemName}
                  onChange={(e) => setForm({ ...form, itemName: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Cost Accounting Category <span className="text-rose-500">*</span>
                </label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                >
                  {categories.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Cost Type
                </label>
                <div className="flex items-center gap-4 mt-2">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="costType"
                      checked={!form.isActual}
                      onChange={() => setForm({ ...form, isActual: false })}
                      className="accent-brand-purple"
                    />
                    Estimated Budget
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="costType"
                      checked={form.isActual}
                      onChange={() => setForm({ ...form, isActual: true })}
                      className="accent-brand-purple"
                    />
                    Actual Incurred
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Link to Project Stage
                </label>
                <select
                  value={form.stageId}
                  onChange={(e) => setForm({ ...form, stageId: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                >
                  <option value="">General Project Cost (No Stage)</option>
                  {allStages.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.milestoneName} → {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: parseFloat(e.target.value) || 1 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Unit Price (SAR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="0.00"
                  value={form.unitPrice || ""}
                  onChange={(e) => setForm({ ...form, unitPrice: parseFloat(e.target.value) || 0 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-slate-200">
              <div className="text-xs font-bold text-slate-700">
                Calculated Line Total: <span className="font-mono text-brand-purple font-black">
                  SAR {((form.quantity || 1) * (form.unitPrice || 0)).toLocaleString()}
                </span>
              </div>
              <div className="flex gap-2">
                <ActionButton
                  variant="outline"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton
                  icon={CheckCircle2}
                  variant="primary"
                  loading={saving}
                >
                  {saving ? "Saving..." : "Save Cost Entry"}
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Category Variance Summary Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Category Cost Variance Breakdown</h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[10px] uppercase font-bold text-slate-400 bg-slate-50/50">
              <tr>
                <th className="px-5 py-2.5">Category</th>
                <th className="px-5 py-2.5 text-right">Est. Budget</th>
                <th className="px-5 py-2.5 text-right">Actual Incurred</th>
                <th className="px-5 py-2.5 text-right">Variance (SAR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categoryBreakdown.map((row) => (
                <tr key={row.category} className="hover:bg-slate-50/50">
                  <td className="px-5 py-2.5 font-bold text-slate-800">{row.category}</td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-600">
                    {isFinancialMasked ? "***" : `SAR ${row.estimated.toLocaleString()}`}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-brand-purple font-medium">
                    {isFinancialMasked ? "***" : `SAR ${row.actual.toLocaleString()}`}
                  </td>
                  <td className={`px-5 py-2.5 text-right font-mono font-bold ${row.diff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {isFinancialMasked ? "***" : `${row.diff >= 0 ? "+" : ""}${row.diff.toLocaleString()}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Project Costs Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Detailed Cost Entries</h4>
          <span className="text-[11px] text-slate-500 font-semibold">{project.costs?.length || 0} entries</span>
        </div>
        {(!project.costs || project.costs.length === 0) ? (
          <EmptyState
            title="No Cost Entries Recorded"
            description="Log internal budget allocations or actual field expenditures by adding a cost item."
            icon={DollarSign}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => setShowForm(true)}
              >
                Add Cost Item
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/50">
                <tr>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Category</th>
                  <th className="px-5 py-3">Description</th>
                  <th className="px-5 py-3 text-right">Est. Cost</th>
                  <th className="px-5 py-3 text-right">Act. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.costs.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">{c.code || "CST"}</td>
                    <td className="px-5 py-3.5">
                      <span className="inline-block px-2 py-0.5 rounded font-bold text-[10px] uppercase bg-slate-100 text-slate-700">
                        {c.category}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-medium text-slate-900">
                      {c.description}
                      {c.unit && <span className="ml-2 text-slate-400 text-[11px]">({c.quantity} {c.unit} @ SAR {c.unitCost})</span>}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 text-right font-mono">
                      {isFinancialMasked ? "***" : `SAR ${(c.estimatedCost || 0).toLocaleString()}`}
                    </td>
                    <td className="px-5 py-3.5 text-brand-purple font-bold text-right font-mono">
                      {isFinancialMasked ? "***" : `SAR ${(c.actualCost || 0).toLocaleString()}`}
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
