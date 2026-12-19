import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useState, useEffect } from "react";
import axios from "axios";
import { Plus, X, DollarSign, AlertCircle, CheckCircle2, TrendingUp, TrendingDown, Trash2, FileDiff, Activity, Check, XCircle, Printer } from "lucide-react";
import { ActionButton, EmptyState, StatusBadge } from "../../SharedComponents";
import { shouldMask, hasPermission } from "../../../lib/erp-engines";
import { apiFetch } from "../../../lib/api";

const getRole = () => sessionRoleValue() || "Viewer";

export default function CostsTab({ project, onUpdate }: { project: any, onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canEditCosts = hasPermission(role, "projects", "edit") && !isFinancialMasked;
  const canApproveVo = hasPermission(role, "projects", "approve") || hasPermission(role, "finance", "approve");

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<any>(null);

  // Wave P4: 3-Dimensional Variation Order (Contract Value + Budget Revision + EOT Schedule)
  const [showVoForm, setShowVoForm] = useState(false);
  const [savingVo, setSavingVo] = useState(false);
  const [voProcessingId, setVoProcessingId] = useState<string | null>(null);
  const [confirmDeleteCostId, setConfirmDeleteCostId] = useState<string | null>(null);
  const [rejectingVoId, setRejectingVoId] = useState<string | null>(null);
  const [voRejectReason, setVoRejectReason] = useState("");
  const [voForm, setVoForm] = useState({
    type: "VARIATION_ORDER",
    description: "",
    valueChange: "",
    budgetChange: "",
    timeExtensionDays: "",
    targetStageId: "",
    budgetCategory: "MATERIALS",
    effectiveDate: new Date().toISOString().split("T")[0],
    reason: "",
  });

  useEffect(() => {
    if (!project?.id) return;
    axios.get(`/api/projects/${project.id}/analytics`)
      .then((res) => setAnalytics(res.data))
      .catch(() => setAnalytics(null));
  }, [project?.id, project?.actualCost, project?.estimatedCost, project?.progress, project?.contractValue]);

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
      // Single authoritative ledger write to ProjectCost (backend recalculates Stage.act*, Milestone.actualCost & Project.actualCost without double-counting)
      const totalAmt = (Number(form.quantity) || 1) * (Number(form.unitPrice) || 0);
      await axios.post(`/api/projects/${project.id}/costs`, {
        stageId: form.stageId || null,
        category: form.category,
        description: form.itemName,
        quantity: Number(form.quantity) || 1,
        unit: form.unit,
        unitCost: Number(form.unitPrice) || 0,
        isActual: form.isActual,
        estimatedCost: !form.isActual ? totalAmt : 0,
        actualCost: form.isActual ? totalAmt : 0,
        sourceModule: "MANUAL",
        notes: form.notes || undefined,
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

  const handleDeleteCost = async (costId: string) => {
    setError(null);
    try {
      await axios.delete(`/api/projects/${project.id}/costs/${costId}`);
      setConfirmDeleteCostId(null);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to delete cost entry.");
    }
  };

  const handleCreateVo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voForm.description.trim()) {
      setError("Variation Order description is required.");
      return;
    }
    setSavingVo(true);
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/amendments`, {
        type: voForm.type,
        description: voForm.description.trim(),
        valueChange: parseFloat(voForm.valueChange) || 0,
        budgetChange: parseFloat(voForm.budgetChange) || 0,
        timeExtensionDays: parseInt(voForm.timeExtensionDays, 10) || 0,
        targetStageId: voForm.targetStageId || undefined,
        budgetCategory: voForm.targetStageId ? voForm.budgetCategory : undefined,
        effectiveDate: voForm.effectiveDate || null,
        reason: voForm.reason.trim() || undefined,
      });
      setVoForm({
        type: "VARIATION_ORDER",
        description: "",
        valueChange: "",
        budgetChange: "",
        timeExtensionDays: "",
        targetStageId: "",
        budgetCategory: "MATERIALS",
        effectiveDate: new Date().toISOString().split("T")[0],
        reason: "",
      });
      setShowVoForm(false);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to submit variation order.");
    } finally {
      setSavingVo(false);
    }
  };

  const handlePrintVoPdf = async (amdId: string) => {
    setError(null);
    const resourcePath = `/api/projects/${project.id}/amendments/${amdId}/print-pdf`;
    try {
      const tokenRes = await apiFetch("/api/auth/download-token", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ resourcePath }),
      });
      if (!tokenRes.ok) throw new Error("Failed to authorize Variation Order PDF export.");
      const { downloadToken } = await tokenRes.json();
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(downloadToken)}`, "_blank");
    } catch (err: any) {
      setError(err.message || "Failed to open Variation Order PDF.");
    }
  };

  const handleApproveVo = async (amdId: string) => {
    setVoProcessingId(amdId);
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/amendments/${amdId}/approve`);
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to approve variation order.");
    } finally {
      setVoProcessingId(null);
    }
  };

  const handleRejectVo = async (amdId: string) => {
    const reason = voRejectReason.trim() || "Rejected during review";
    setVoProcessingId(amdId);
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/amendments/${amdId}/reject`, {
        reason
      });
      setRejectingVoId(null);
      setVoRejectReason("");
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to reject variation order.");
    } finally {
      setVoProcessingId(null);
    }
  };

  const totalEstimated = Number(project.estimatedCost)||0;
  const totalActual = Number(project.actualCost)||0;
  const variance = totalEstimated - totalActual;
  const variancePercent = totalEstimated > 0 ? ((variance / totalEstimated) * 100) : 0;

  // 4-Column Category Breakdown (Budget | Committed | Actual | EAC | Variance)
  const categoryBreakdown = categories.map(cat => {
    const est = (project.costs || [])
      .filter((c: any) => (c.category || "").toUpperCase() === cat)
      .reduce((sum: number, c: any) => sum + (Number(c.estimatedCost) || 0), 0);
    const act = (project.costs || [])
      .filter((c: any) => (c.category || "").toUpperCase() === cat)
      .reduce((sum: number, c: any) => sum + (Number(c.actualCost) || 0), 0);
    const global = analytics?.byCategory?.find((r: any) => r.category === cat);
    const budgetVal = global && typeof global.estimated === "number" ? global.estimated : est;
    const committedVal = global && typeof global.committed === "number" ? global.committed : 0;
    const actualVal = global && typeof global.actual === "number" ? global.actual : act;
    const eacVal = global && typeof global.eac === "number" ? global.eac : Math.max(budgetVal, actualVal + committedVal);
    return {
      category: cat,
      estimated: budgetVal,
      committed: committedVal,
      actual: actualVal,
      eac: eacVal,
      diff: budgetVal - (actualVal + committedVal),
    };
  });

  return (
    <div className="space-y-6 w-full animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <DollarSign size={18} className="text-brand-purple" />
            <span>Project Cost Control & Budget Variance</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Estimated budget line items vs. real-time actual incurred expenditures</p>
        </div>
        {canEditCosts && (
          <div className="flex items-center gap-3">
            <ActionButton
              icon={showForm ? X : Plus}
              variant={showForm ? "outline" : "primary"}
              onClick={() => setShowForm(!showForm)}
            >
              {showForm ? "Cancel" : "Add Cost Item"}
            </ActionButton>
          </div>
        )}
      </div>

      {/* Variance KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Total Estimated Budget</span>
          <div className="text-xl font-semibold font-mono text-slate-900 mt-1">
            {isFinancialMasked ? "***" : `SAR ${totalEstimated.toLocaleString()}`}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Total Actual Incurred</span>
          <div className="text-xl font-semibold font-mono text-brand-purple mt-1">
            {isFinancialMasked ? "***" : `SAR ${totalActual.toLocaleString()}`}
          </div>
        </div>

        <div className={`p-4 rounded-xl border shadow-xs ${variance >= 0 ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900' : 'bg-rose-50/50 border-rose-200 text-rose-900'}`}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              {variance >= 0 ? "Budget Remaining" : "Budget Overrun"}
            </span>
            {variance >= 0 ? <TrendingUp size={16} className="text-emerald-600" /> : <TrendingDown size={16} className="text-rose-600" />}
          </div>
          <div className="text-xl font-semibold font-mono mt-1">
            {isFinancialMasked ? "***" : `SAR ${Math.abs(variance).toLocaleString()}`}
            {!isFinancialMasked && (
              <span className="text-xs font-bold ms-1.5 font-sans">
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
                Calculated Line Total: <span className="font-mono text-brand-purple font-semibold">
                  SAR {((form.quantity || 1) * (form.unitPrice || 0)).toLocaleString()}
                </span>
              </div>
              <div className="flex gap-2">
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
                  {saving ? "Saving..." : "Save Cost Entry"}
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* 4-Column Category Cost Control & Utilization Breakdown */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
            4-Column Cost Control Ledger (Budget | Committed | Actual | Forecast EAC)
          </h4>
          {analytics?.costControl && !isFinancialMasked && typeof analytics.costControl.committed === "number" && (
            <span className="text-[11px] font-mono font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
              Open Commitments: SAR {Number(analytics.costControl.committed || 0).toLocaleString()}
              {" "}
              (SMR {Number(analytics.costControl.commitmentsBreakdown?.smrOpenCommitment || 0).toLocaleString()} ·
              PO {Number(analytics.costControl.commitmentsBreakdown?.directPoOpenCommitment || 0).toLocaleString()} ·
              Fleet {Number(analytics.costControl.commitmentsBreakdown?.fleetOpenCommitment || 0).toLocaleString()})
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase font-bold text-slate-400 bg-slate-50/50">
              <tr>
                <th className="px-5 py-2.5">Category</th>
                <th className="px-5 py-2.5 text-end">Budget (BAC)</th>
                <th className="px-5 py-2.5 text-end">Committed</th>
                <th className="px-5 py-2.5 text-end">Actual (AC)</th>
                <th className="px-5 py-2.5 text-end">Forecast (EAC)</th>
                <th className="px-5 py-2.5 text-end">Remaining / Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categoryBreakdown.map((row) => {
                const denom = Math.max(row.estimated, row.actual + row.committed, 1);
                const actPct = Math.min(100, (row.actual / denom) * 100);
                const comPct = Math.min(100 - actPct, (row.committed / denom) * 100);
                return (
                  <tr key={row.category} className="hover:bg-slate-50/50">
                    <td className="px-5 py-2.5">
                      <div className="font-bold text-slate-800">{row.category}</div>
                      {!isFinancialMasked && (row.estimated > 0 || row.actual > 0 || row.committed > 0) && (
                        <div className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden flex mt-1">
                          <div className="bg-brand-purple h-full" style={{ width: `${actPct}%` }} title="Actual" />
                          <div className="bg-amber-400 h-full" style={{ width: `${comPct}%` }} title="Committed" />
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-slate-600">
                      {isFinancialMasked ? "***" : `SAR ${row.estimated.toLocaleString()}`}
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-amber-700 font-medium">
                      {isFinancialMasked ? "***" : `SAR ${row.committed.toLocaleString()}`}
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-brand-purple font-bold">
                      {isFinancialMasked ? "***" : `SAR ${row.actual.toLocaleString()}`}
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-slate-800">
                      {isFinancialMasked ? "***" : `SAR ${row.eac.toLocaleString()}`}
                    </td>
                    <td className={`px-5 py-2.5 text-end font-mono font-bold ${row.diff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {isFinancialMasked ? "***" : `${row.diff >= 0 ? "+" : ""}${row.diff.toLocaleString()}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Project Costs Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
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
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/50">
                <tr>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Category & Source</th>
                  <th className="px-5 py-3">Description</th>
                  <th className="px-5 py-3 text-end">Est. Cost</th>
                  <th className="px-5 py-3 text-end">Act. Cost</th>
                  <th className="px-5 py-3 text-end">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.costs.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">{c.code || "CST"}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block px-2 py-0.5 rounded font-bold text-[11px] uppercase bg-slate-100 text-slate-700">
                          {c.category}
                        </span>
                        <span className={`inline-block px-1.5 py-0.5 rounded font-mono font-bold text-[11px] uppercase ${
                          (c.sourceModule || "MANUAL") === "MANUAL"
                            ? "bg-slate-50 text-slate-500 border border-slate-200"
                            : "bg-indigo-50 text-brand-purple border border-indigo-100"
                        }`}>
                          {c.sourceModule || "MANUAL"}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-medium text-slate-900">
                      {c.description}
                      {c.unit && <span className="ms-2 text-slate-400 text-[11px]">({c.quantity} {c.unit} @ SAR {c.unitCost})</span>}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 text-end font-mono">
                      {isFinancialMasked ? "***" : `SAR ${(c.estimatedCost || 0).toLocaleString()}`}
                    </td>
                    <td className="px-5 py-3.5 text-brand-purple font-bold text-end font-mono">
                      {isFinancialMasked ? "***" : `SAR ${(c.actualCost || 0).toLocaleString()}`}
                    </td>
                    <td className="px-5 py-3.5 text-end">
                      {(!c.sourceModule || c.sourceModule === "MANUAL") && (
                        confirmDeleteCostId === c.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDeleteCost(c.id)}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCostId(null)}
                              className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCostId(c.id)}
                            title="Delete manual cost entry"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Earned Value Management (EVM) Card */}
      {analytics && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Activity size={16} className="text-brand-purple" />
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                PMI Earned Value Management (EVM) &amp; Margin Forecast
              </h4>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {analytics.progress?.scheduleHealth && (
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                  analytics.progress.scheduleHealth === "AT_RISK"
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : analytics.progress.scheduleHealth === "WATCH"
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}>
                  Schedule: {analytics.progress.scheduleHealth.replace("_", " ")}
                </span>
              )}
              {!isFinancialMasked && analytics.progress?.costHealth && analytics.progress.costHealth !== "Restricted" && (
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                  analytics.progress.costHealth === "AT_RISK"
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : analytics.progress.costHealth === "WATCH"
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}>
                  Cost: {String(analytics.progress.costHealth).replace("_", " ")}
                </span>
              )}
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-100">
                Planned: {analytics.progress?.plannedProgress ?? 0}% • Certified: {analytics.progress?.approvedProgress ?? 0}% • Physical: {analytics.progress?.physicalProgress ?? 0}%
              </span>
            </div>
          </div>

          {/* Budget Exposure Composition Bar */}
          {!isFinancialMasked && typeof analytics.costControl?.budget === "number" && analytics.costControl.budget > 0 && (() => {
            const bacVal = Number(analytics.costControl.budget);
            const actPct = Math.min(100, Math.round((Number(analytics.costControl.actual || 0) / bacVal) * 100));
            const comPct = Math.min(100 - actPct, Math.round((Number(analytics.costControl.committed || 0) / bacVal) * 100));
            return (
              <div className="space-y-1.5">
                <div className="flex flex-wrap justify-between text-[11px] font-medium text-slate-600">
                  <span>Budget Exposure Breakdown (% of BAC: SAR {bacVal.toLocaleString()})</span>
                  <span className="font-mono">
                    Actual {actPct}% + Open Commitments {comPct}% = {actPct + comPct}%
                  </span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden flex">
                  <div className="h-full bg-brand-purple" style={{ width: `${actPct}%` }} title={`Actual: ${actPct}%`} />
                  <div className="h-full bg-amber-400" style={{ width: `${comPct}%` }} title={`Committed: ${comPct}%`} />
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Cost Perf. Index (CPI)</span>
              <span className={`text-lg font-semibold font-mono ${typeof analytics.progress?.cpi === "number" && analytics.progress.cpi < 1 ? "text-rose-600" : "text-emerald-700"}`}>
                {analytics.progress?.cpi === "Restricted" ? "***" : Number(analytics.progress?.cpi || 1).toFixed(2)}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Schedule Perf. (SPI)</span>
              <span className={`text-lg font-semibold font-mono ${Number(analytics.progress?.spi || 1) < 1 ? "text-amber-700" : "text-emerald-700"}`}>
                {Number(analytics.progress?.spi || 1).toFixed(2)}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Planned Value (PV)</span>
              <span className="text-sm font-semibold font-mono text-slate-900">
                {isFinancialMasked || analytics.evm?.pv === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.pv || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Earned Value (EV)</span>
              <span className="text-sm font-semibold font-mono text-emerald-700">
                {isFinancialMasked || analytics.evm?.ev === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.ev || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Schedule Var (SV)</span>
              <span className={`text-sm font-semibold font-mono ${typeof analytics.evm?.sv === "number" && analytics.evm.sv < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {isFinancialMasked || analytics.evm?.sv === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.sv || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Cost Variance (CV)</span>
              <span className={`text-sm font-semibold font-mono ${typeof analytics.evm?.cv === "number" && analytics.evm.cv < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {isFinancialMasked || analytics.evm?.cv === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.cv || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Estimate at Compl. (EAC)</span>
              <span className="text-sm font-semibold font-mono text-slate-900">
                {isFinancialMasked || analytics.evm?.eac === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.eac || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Estimate to Compl. (ETC)</span>
              <span className="text-sm font-semibold font-mono text-slate-800">
                {isFinancialMasked || analytics.evm?.etc === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.etc || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Variance at Compl. (VAC)</span>
              <span className={`text-sm font-semibold font-mono ${typeof analytics.evm?.vac === "number" && analytics.evm.vac < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {isFinancialMasked || analytics.evm?.vac === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.vac || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Projected Margin</span>
              <span className="text-sm font-semibold font-mono text-emerald-700">
                {isFinancialMasked || analytics.evm?.projectedMargin === "Restricted"
                  ? "***"
                  : `SAR ${Number(analytics.evm?.projectedMargin || 0).toLocaleString()} (${Number(analytics.evm?.projectedMarginPct || 0).toFixed(1)}%)`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Retention Held (Net)</span>
              <span className="text-sm font-semibold font-mono text-slate-800">
                {isFinancialMasked || analytics.evm?.totalRetentionHeld === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.totalRetentionHeld || 0).toLocaleString()}`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Unbilled Earned Val (WIP)</span>
              <span className="text-sm font-semibold font-mono text-indigo-700">
                {isFinancialMasked || analytics.evm?.unbilledEarnedValue === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.unbilledEarnedValue || 0).toLocaleString()}`}
              </span>
            </div>
          </div>
          {!isFinancialMasked && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
              <span>
                Approved VOs Δ:{" "}
                <strong className="font-mono text-slate-800">
                  {analytics.evm?.approvedVoDelta === "Restricted" ? "***" : `SAR ${Number(analytics.evm?.approvedVoDelta || 0).toLocaleString()}`}
                </strong>
              </span>
              {analytics.evm?.tcpi !== null && analytics.evm?.tcpi !== undefined && analytics.evm?.tcpi !== "Restricted" && (
                <span>
                  To-Complete Perf. Index (TCPI):{" "}
                  <strong className="font-mono text-slate-800">{Number(analytics.evm.tcpi).toFixed(2)}</strong>
                </span>
              )}
            </div>
          )}
          {Array.isArray(analytics.bySource) && analytics.bySource.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
              <span className="font-bold text-slate-500 uppercase text-[11px]">Actual Cost by Source:</span>
              {analytics.bySource.map((s: any) => (
                <span key={s.sourceModule} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                  {s.sourceModule}: {isFinancialMasked || s.actual === "Restricted" ? "***" : `SAR ${Number(s.actual || 0).toLocaleString()}`} ({s.entries})
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Variation Orders / Project Amendments Workbench */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-2">
              <FileDiff size={15} className="text-brand-purple" />
              Variation Orders & Contract Amendments ({(project.amendments || []).length})
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Formal commercial change orders adjusting active project & contract commitment values (SoD enforced)
            </p>
          </div>
          {canEditCosts && (
            <ActionButton
              type="button"
              icon={showVoForm ? X : Plus}
              variant={showVoForm ? "outline" : "primary"}
              onClick={() => setShowVoForm(!showVoForm)}
            >
              {showVoForm ? "Cancel" : "Request Variation Order"}
            </ActionButton>
          )}
        </div>

        {showVoForm && (
          <form onSubmit={handleCreateVo} className="p-5 bg-indigo-50/40 border-b border-indigo-100 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Amendment Type</label>
                <select
                  value={voForm.type}
                  onChange={(e) => setVoForm({ ...voForm, type: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium"
                >
                  <option value="VARIATION_ORDER">Variation Order (Scope / Value)</option>
                  <option value="VALUE_INCREASE">Contract Value Increase</option>
                  <option value="VALUE_DEDUCTION">Omission / Value Deduction</option>
                  <option value="TIME_EXTENSION">Extension of Time (EOT)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Contract Value Δ (SAR, +/-)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="e.g. 125000 or -15000"
                  value={voForm.valueChange}
                  onChange={(e) => setVoForm({ ...voForm, valueChange: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Cost Budget Δ (SAR, +/-)</label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="e.g. 85000 (optional)"
                  value={voForm.budgetChange}
                  onChange={(e) => setVoForm({ ...voForm, budgetChange: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Schedule Extension (EOT Days)</label>
                <input
                  type="number"
                  step="1"
                  placeholder="e.g. 30"
                  value={voForm.timeExtensionDays}
                  onChange={(e) => setVoForm({ ...voForm, timeExtensionDays: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Effective Date</label>
                <input
                  type="date"
                  value={voForm.effectiveDate}
                  onChange={(e) => setVoForm({ ...voForm, effectiveDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Target Budget Stage (Optional)</label>
                <select
                  value={voForm.targetStageId}
                  onChange={(e) => setVoForm({ ...voForm, targetStageId: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="">-- Project Total Budget Only --</option>
                  {allStages.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.milestoneName} — {s.name}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Variation Description *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. VO-01 Additional underground chilled water piping per Client Site Instruction #14"
                  value={voForm.description}
                  onChange={(e) => setVoForm({ ...voForm, description: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Justification / Site Instruction Ref</label>
                <input
                  type="text"
                  placeholder="e.g. SI-2026-014"
                  value={voForm.reason}
                  onChange={(e) => setVoForm({ ...voForm, reason: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <ActionButton type="button" variant="outline" onClick={() => setShowVoForm(false)}>
                Cancel
              </ActionButton>
              <ActionButton type="submit" variant="primary" icon={CheckCircle2} loading={savingVo}>
                {savingVo ? "Submitting..." : "Submit Variation Order"}
              </ActionButton>
            </div>
          </form>
        )}

        {(!project.amendments || project.amendments.length === 0) ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No variation orders or contract amendments recorded on this project.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3">VO Code</th>
                  <th className="px-5 py-3">Type & Description</th>
                  <th className="px-5 py-3 text-end">Value Impact</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-end">Governance Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.amendments.map((amd: any) => (
                  <tr key={amd.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono font-bold text-brand-purple">{amd.code}</td>
                    <td className="px-5 py-3">
                      <span className="text-[11px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 me-2">
                        {amd.type}
                      </span>
                      <span className="font-bold text-slate-800">{amd.description}</span>
                      {amd.reason && <div className="text-[11px] text-slate-400 mt-0.5">Ref/Reason: {amd.reason}</div>}
                    </td>
                    <td className="px-5 py-3 text-end font-mono">
                      <div className={`font-semibold ${Number(amd.valueChange || 0) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                        {isFinancialMasked ? "***" : `${Number(amd.valueChange || 0) >= 0 ? "+" : ""}SAR ${Number(amd.valueChange || 0).toLocaleString()}`}
                      </div>
                      {!isFinancialMasked && Number(amd.budgetChange || 0) !== 0 && (
                        <div className="text-[11px] text-slate-500">
                          Budget Δ: {Number(amd.budgetChange) >= 0 ? "+" : ""}SAR {Number(amd.budgetChange).toLocaleString()}
                        </div>
                      )}
                      {Number(amd.timeExtensionDays || 0) !== 0 && (
                        <div className="text-[11px] text-indigo-700 font-bold">
                          EOT: {Number(amd.timeExtensionDays) >= 0 ? "+" : ""}{amd.timeExtensionDays}d
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge
                        status={amd.status}
                        variant={amd.status === "APPROVED" ? "success" : amd.status === "REJECTED" ? "error" : "warning"}
                      />
                    </td>
                    <td className="px-5 py-3 text-end">
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePrintVoPdf(amd.id)}
                            title="Print Official Bilingual Variation Order PDF"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-[11px] font-bold cursor-pointer"
                          >
                            <Printer size={12} /> PDF
                          </button>
                          {amd.status === "PENDING" && canApproveVo ? (
                            <>
                              <button
                                type="button"
                                disabled={voProcessingId === amd.id}
                                onClick={() => {
                                  setRejectingVoId(rejectingVoId === amd.id ? null : amd.id);
                                  setVoRejectReason("");
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <XCircle size={12} /> Reject
                              </button>
                              <button
                                type="button"
                                disabled={voProcessingId === amd.id}
                                onClick={() => handleApproveVo(amd.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <Check size={12} /> Approve
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">{amd.approvedBy ? `By ${amd.approvedBy.slice(0, 24)}` : "—"}</span>
                          )}
                        </div>
                        {rejectingVoId === amd.id && (
                          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                            <input
                              type="text"
                              value={voRejectReason}
                              onChange={(e) => setVoRejectReason(e.target.value)}
                              placeholder="VO rejection reason..."
                              className="px-2 py-1 border border-rose-200 rounded text-[11px] bg-white min-w-[170px]"
                            />
                            <button
                              type="button"
                              disabled={voProcessingId === amd.id || !voRejectReason.trim()}
                              onClick={() => handleRejectVo(amd.id)}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectingVoId(null)}
                              className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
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
