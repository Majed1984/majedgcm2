import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import axios from "axios";
import { Plus, X, Layers, CheckCircle2, AlertCircle, Trash2, Ruler, Receipt, MapPin } from "lucide-react";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { shouldMask, hasPermission } from "../../../lib/erp-engines";

const getRole = () => sessionRoleValue() || "Viewer";

export default function ScopeTab({ project, onUpdate }: { project: any, onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canEdit = hasPermission(role, "projects", "edit");
  const canCertify = hasPermission(role,"projects","approve") && !isFinancialMasked;
  const canApprove = hasPermission(role, "projects", "approve") || hasPermission(role, "finance", "approve");

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [confirmDeleteScopeId, setConfirmDeleteScopeId] = useState<string | null>(null);

  // Wave P4: Itemized BOQ & Quantity Measurement state
  const [boqData, setBoqData] = useState<{ items: any[]; summary: any }>({
    items: project.boqItems || [],
    summary: { itemCount: 0, totalContractAmount: 0, totalMeasuredValue: 0, totalCertifiedValue: 0, boqProgressPct: 0 },
  });
  const [showBoqForm, setShowBoqForm] = useState(false);
  const [savingBoq, setSavingBoq] = useState(false);
  const [measuringItemId, setMeasuringItemId] = useState<string | null>(null);
  const [measureQtyInput, setMeasureQtyInput] = useState("");
  const [measureNotes, setMeasureNotes] = useState("");
  const [boqForm, setBoqForm] = useState({
    section: "Civil Works",
    itemNo: "",
    description: "",
    unit: "m3",
    contractQty: "1",
    unitRate: "0",
    costCode: "MATERIALS",
    estimatedUnitCost: "0",
    stageId: "",
  });

  // Location / Sector BOQ Allocation Drawer state
  const [locations, setLocations] = useState<any[]>([]);
  const [sectors, setSectors] = useState<any[]>([]);
  const [execSummaryByBoq, setExecSummaryByBoq] = useState<Record<string, any>>({});
  const [savedAllocationsByBoq, setSavedAllocationsByBoq] = useState<Record<string, any[]>>({});
  const [allocatingItem, setAllocatingItem] = useState<any>(null);
  const [allocRows, setAllocRows] = useState<Array<{ locationId: string; sectorId: string; allocatedQty: string; approvedWeightPct: string; notes: string }>>([]);
  const [savingAlloc, setSavingAlloc] = useState(false);

  const allStages = (project.milestones || []).flatMap((m: any) =>
    (m.stages || []).map((s: any) => ({ ...s, milestoneName: m.name }))
  );

  const loadBoq = async () => {
    if (!project?.id) return;
    const [boqRes, planRes, execRes] = await Promise.all([
      axios.get(`/api/projects/${project.id}/boq`).catch(() => null),
      axios.get(`/api/projects/${project.id}/planning`).catch(() => null),
      axios.get(`/api/projects/${project.id}/execution-progress`, { params: { statusDate: new Date().toISOString().slice(0, 10) } }).catch(() => null),
    ]);
    if (boqRes?.data) setBoqData(boqRes.data);
    if (planRes?.data) {
      setLocations(planRes.data.locations || []);
      setSectors(planRes.data.sectors || []);
    }
    if (execRes?.data?.items) {
      const map: Record<string, any> = {};
      for (const it of execRes.data.items) {
        if (it.boqItemId) map[it.boqItemId] = it;
      }
      setExecSummaryByBoq(map);
    }
  };

  useEffect(() => {
    loadBoq();
  }, [project?.id, project?.boqItems?.length]);

  const openAllocationDrawer = (item: any) => {
    setError(null);
    setSuccessMsg(null);
    setAllocatingItem(item);
    const existing = savedAllocationsByBoq[item.id] || [];
    if (existing.length > 0) {
      setAllocRows(
        existing.map((a: any) => ({
          locationId: a.locationId || "",
          sectorId: a.sectorId || "",
          allocatedQty: String(a.allocatedQty ?? ""),
          approvedWeightPct: a.approvedWeightPct !== null && a.approvedWeightPct !== undefined ? String(a.approvedWeightPct) : "",
          notes: a.notes || "",
        }))
      );
    } else {
      setAllocRows([
        {
          locationId: locations[0]?.id || "",
          sectorId: "",
          allocatedQty: "",
          approvedWeightPct: "",
          notes: "",
        },
      ]);
    }
  };

  const allocMetrics = useMemo(() => {
    const contractQty = Number(allocatingItem?.contractQty || 0);
    const allocatedTotal = allocRows.reduce((sum, r) => sum + (Number(r.allocatedQty) > 0 ? Number(r.allocatedQty) : 0), 0);
    const sharedBalance = Math.max(0, Math.round((contractQty - allocatedTotal) * 100) / 100);
    const exceedsContract = allocatedTotal > contractQty + 0.0001;
    return { contractQty, allocatedTotal: Math.round(allocatedTotal * 100) / 100, sharedBalance, exceedsContract };
  }, [allocatingItem, allocRows]);

  const handleSaveAllocations = async (approve: boolean) => {
    if (!allocatingItem) return;
    if (allocMetrics.exceedsContract) {
      setError(`Allocated quantity (${allocMetrics.allocatedTotal}) cannot exceed contract qty (${allocMetrics.contractQty}).`);
      return;
    }
    const validRows = allocRows.filter((r) => Number(r.allocatedQty) > 0 && (r.locationId || r.sectorId));
    if (validRows.length === 0) {
      setError("Enter at least one location or sector allocation with a positive quantity.");
      return;
    }
    setSavingAlloc(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await axios.post(`/api/projects/${project.id}/boq/${allocatingItem.id}/allocations`, {
        allocations: validRows.map((r) => ({
          locationId: r.locationId || null,
          sectorId: r.sectorId || null,
          allocatedQty: parseFloat(r.allocatedQty),
          approvedWeightPct: r.approvedWeightPct !== "" ? parseFloat(r.approvedWeightPct) : null,
          notes: r.notes.trim() || undefined,
        })),
        approve,
      });
      setSavedAllocationsByBoq((prev) => ({
        ...prev,
        [allocatingItem.id]: res.data?.allocations || [],
      }));
      setSuccessMsg(
        `Saved ${res.data?.allocatedQty ?? allocMetrics.allocatedTotal} ${allocatingItem.unit} allocation (${res.data?.unallocatedSharedScopeQty ?? allocMetrics.sharedBalance} ${allocatingItem.unit} remains in Shared scope).`
      );
      setAllocatingItem(null);
      await loadBoq();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save location/sector allocations.");
    } finally {
      setSavingAlloc(false);
    }
  };

  const handleCreateBoq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boqForm.itemNo.trim() || !boqForm.description.trim()) {
      setError("BOQ Item No. and description are required.");
      return;
    }
    setSavingBoq(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await axios.post(`/api/projects/${project.id}/boq`, {
        section: boqForm.section.trim() || "General",
        itemNo: boqForm.itemNo.trim(),
        description: boqForm.description.trim(),
        unit: boqForm.unit.trim() || "LS",
        contractQty: parseFloat(boqForm.contractQty) || 1,
        unitRate: parseFloat(boqForm.unitRate) || 0,
        costCode: boqForm.costCode,
        estimatedUnitCost: parseFloat(boqForm.estimatedUnitCost) || 0,
        stageId: boqForm.stageId || null,
      });
      setBoqForm({
        section: boqForm.section,
        itemNo: "",
        description: "",
        unit: "m3",
        contractQty: "1",
        unitRate: "0",
        costCode: "MATERIALS",
        estimatedUnitCost: "0",
        stageId: "",
      });
      setShowBoqForm(false);
      setSuccessMsg("BOQ line item added.");
      await loadBoq();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to add BOQ item.");
    } finally {
      setSavingBoq(false);
    }
  };

  const handleMeasureBoq = async (itemId: string, certifyMeasurementId?:string) => {
    const qty = parseFloat(measureQtyInput);
    if (!certifyMeasurementId && (!Number.isFinite(qty) || qty <= 0)) {
      setError("Enter a positive measured quantity.");
      return;
    }
    setError(null);
    setSuccessMsg(null);
    try {
      await axios.post(`/api/projects/${project.id}/boq/${itemId}/measure`, certifyMeasurementId ? {certifyMeasurementId} : {
        currentQty: qty,
        status: "DRAFT",
        notes: measureNotes.trim() || undefined,
      });
      setMeasuringItemId(null);
      setMeasureQtyInput("");
      setMeasureNotes("");
      setSuccessMsg(certifyMeasurementId ? "BOQ quantity certified." : "Measurement submitted for independent certification.");
      await loadBoq();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record BOQ measurement.");
    }
  };

  const handleDeleteBoq = async (itemId: string) => {
    setError(null);
    try {
      await axios.delete(`/api/projects/${project.id}/boq/${itemId}`);
      await loadBoq();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to delete BOQ item.");
    }
  };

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
    setError(null);
    try {
      await axios.delete(`/api/projects/${project.id}/scopes/${scopeId}`);
      setConfirmDeleteScopeId(null);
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
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <Layers size={18} className="text-brand-purple" />
            <span>Project Work Breakdown & Scope Items</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Contract deliverables, trade specifications, and unit valuations</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-end hidden sm:block">
            <span className="text-[11px] uppercase font-bold text-slate-400 block">Total Scope Allocation</span>
            <span className="text-sm font-mono font-bold text-slate-800">
              {isFinancialMasked ? "***" : `SAR ${totalScopeValue.toLocaleString()}`}
            </span>
          </div>
          {canEdit && (
            <ActionButton
              icon={showForm ? X : Plus}
              variant={showForm ? "outline" : "primary"}
              onClick={() => setShowForm(!showForm)}
            >
              {showForm ? "Cancel" : "Add Scope Item"}
            </ActionButton>
          )}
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
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {(!project.scopes || project.scopes.length === 0) ? (
          <EmptyState
            title="No Scope Items Defined"
            description="No work packages recorded yet. Click 'Add Scope Item' to define bill of quantities and contract deliverables."
            icon={Layers}
            action={
              canEdit ? (
                <ActionButton
                  icon={Plus}
                  variant="primary"
                  onClick={() => setShowForm(true)}
                >
                  Add Scope Item
                </ActionButton>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3.5">Title & Description</th>
                  <th className="px-5 py-3.5">Quantity</th>
                  <th className="px-5 py-3.5">Unit</th>
                  <th className="px-5 py-3.5 text-end">Contract Value</th>
                  <th className="px-5 py-3.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.scopes.map((s: any) => (
                  <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5">
                      <p className="font-bold text-slate-900">{s.title}</p>
                      {s.description && <p className="text-[11px] text-slate-500 mt-0.5">{s.description}</p>}
                      {s.notes && <span className="inline-block mt-1 text-[11px] text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded font-medium">{s.notes}</span>}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-slate-700">{s.quantity}</td>
                    <td className="px-5 py-3.5 text-slate-600 font-medium">{s.unit}</td>
                    <td className="px-5 py-3.5 font-mono font-bold text-slate-900 text-end">
                      {isFinancialMasked ? "***" : `SAR ${(Number(s.contractValue) || 0).toLocaleString()}`}
                    </td>
                    <td className="px-5 py-3.5 text-end">
                      {canEdit && (
                        confirmDeleteScopeId === s.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDeleteScope(s.id)}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteScopeId(null)}
                              className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteScopeId(s.id)}
                            title="Delete Scope Item"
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

      {/* Wave P4: Itemized Bill of Quantities (BOQ) & Quantity Measurement Workbench */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <Ruler size={16} className="text-brand-purple" />
              <span>Bill of Quantities (BOQ) &amp; Certified Measurement</span>
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Itemized contract quantities, unit rates, and certified field measurements feeding FIDIC IPCs
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-end hidden md:block">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Certified BOQ Value</span>
              <span className="text-xs font-mono font-semibold text-emerald-700">
                {isFinancialMasked ? "***" : `SAR ${Number(boqData.summary?.totalCertifiedValue || 0).toLocaleString()} (${boqData.summary?.boqProgressPct ?? 0}%)`}
              </span>
            </div>
            {canEdit && !isFinancialMasked && (
              <ActionButton
                type="button"
                icon={showBoqForm ? X : Plus}
                variant={showBoqForm ? "outline" : "primary"}
                onClick={() => setShowBoqForm(!showBoqForm)}
              >
                {showBoqForm ? "Cancel" : "Add BOQ Item"}
              </ActionButton>
            )}
          </div>
        </div>

        {error && !showForm && (
          <div className="mx-5 mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
            <button type="button" onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 cursor-pointer"><X size={13} /></button>
          </div>
        )}
        {successMsg && (
          <div className="mx-5 mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-700 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>{successMsg}</span>
            </div>
            <button type="button" onClick={() => setSuccessMsg(null)} className="text-emerald-700 hover:text-emerald-950 cursor-pointer"><X size={13} /></button>
          </div>
        )}

        {showBoqForm && (
          <form onSubmit={handleCreateBoq} className="p-5 bg-indigo-50/40 border-b border-indigo-100 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Section / Division</label>
                <input
                  type="text"
                  value={boqForm.section}
                  onChange={(e) => setBoqForm({ ...boqForm, section: e.target.value })}
                  placeholder="e.g. Civil Works"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Item No. *</label>
                <input
                  type="text"
                  required
                  value={boqForm.itemNo}
                  onChange={(e) => setBoqForm({ ...boqForm, itemNo: e.target.value })}
                  placeholder="e.g. 03.01.01"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">BOQ Item Description *</label>
                <input
                  type="text"
                  required
                  value={boqForm.description}
                  onChange={(e) => setBoqForm({ ...boqForm, description: e.target.value })}
                  placeholder="e.g. Reinforced Concrete Footings Grade C40"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Contract Qty *</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={boqForm.contractQty}
                  onChange={(e) => setBoqForm({ ...boqForm, contractQty: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Unit</label>
                <input
                  type="text"
                  value={boqForm.unit}
                  onChange={(e) => setBoqForm({ ...boqForm, unit: e.target.value })}
                  placeholder="m3 / m2 / ton / LS"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Unit Rate (SAR)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={boqForm.unitRate}
                  onChange={(e) => setBoqForm({ ...boqForm, unitRate: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Cost Code &amp; Stage</label>
                <select
                  value={boqForm.costCode}
                  onChange={(e) => setBoqForm({ ...boqForm, costCode: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="MATERIALS">MATERIALS</option>
                  <option value="MANPOWER">MANPOWER</option>
                  <option value="EQUIPMENT">EQUIPMENT</option>
                  <option value="SUBCONTRACTOR">SUBCONTRACTOR</option>
                  <option value="TRANSPORTATION">TRANSPORTATION</option>
                  <option value="OVERHEAD">OVERHEAD</option>
                  <option value="OTHER">OTHER</option>
                </select>
              </div>
              {allStages.length > 0 && (
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Linked WBS Stage (Optional)</label>
                  <select
                    value={boqForm.stageId}
                    onChange={(e) => setBoqForm({ ...boqForm, stageId: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                  >
                    <option value="">-- Project Level --</option>
                    {allStages.map((s: any) => (
                      <option key={s.id} value={s.id}>{s.milestoneName} — {s.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <ActionButton type="button" variant="outline" onClick={() => setShowBoqForm(false)}>Cancel</ActionButton>
              <ActionButton type="submit" variant="primary" icon={CheckCircle2} loading={savingBoq}>
                {savingBoq ? "Saving..." : "Save BOQ Item"}
              </ActionButton>
            </div>
          </form>
        )}

        {boqData.items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No itemized BOQ lines added yet. Add contract BOQ items to track measured quantities and generate BOQ-valued IPCs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Item No &amp; Section</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-end">Contract Qty</th>
                  <th className="px-4 py-3 text-end">Certified Qty</th>
                  <th className="px-4 py-3 text-end">Unit Rate</th>
                  <th className="px-4 py-3 text-end">Certified Value</th>
                  <th className="px-4 py-3 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {boqData.items.map((it: any) => (
                  <React.Fragment key={it.id}>
                    <tr className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <span className="font-mono font-bold text-brand-purple block">{it.itemNo}</span>
                        <span className="text-[11px] text-slate-400 font-semibold">{it.section} · {it.costCode}</span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>{it.description}</div>
                        <div className="w-28 bg-slate-100 h-1.5 rounded-full mt-1 overflow-hidden">
                          <div className="bg-emerald-500 h-full" style={{ width: `${Math.min(100, Number(it.completionPct || 0))}%` }} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-slate-700">
                        <div>{it.contractQty} {it.unit}</div>
                        {execSummaryByBoq[it.id] && (
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Alloc: {execSummaryByBoq[it.id].approvedAllocatedQty} · Shared scope: {execSummaryByBoq[it.id].unallocatedSharedQty}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-end font-mono font-bold text-emerald-700">{it.certifiedQty} {it.unit}</td>
                      <td className="px-4 py-3 text-end font-mono text-slate-600">
                        {isFinancialMasked || it.unitRate === "Restricted" ? "***" : `SAR ${Number(it.unitRate || 0).toLocaleString()}`}
                      </td>
                      <td className="px-4 py-3 text-end font-mono font-bold text-slate-900">
                        {isFinancialMasked || it.certifiedValue === "Restricted" ? "***" : `SAR ${Number(it.certifiedValue || 0).toLocaleString()}`}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex items-center justify-end gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openAllocationDrawer(it)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-brand-purple text-[11px] font-bold cursor-pointer"
                            >
                              <MapPin size={12} /> Allocate
                            </button>
                          )}
                          {canCertify && (it.pendingMeasurements || []).map((m:any)=>(
                            <button type="button" key={m.id} className="rounded border border-emerald-300 px-2 py-1 text-xs text-emerald-800"
                              onClick={()=>handleMeasureBoq(it.id,m.id)}>Certify {m.code} · {m.currentQty} {it.unit}</button>
                          ))}
                          {canEdit && !isFinancialMasked && (
                            <button
                              type="button"
                              onClick={() => setMeasuringItemId(measuringItemId === it.id ? null : it.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-50 text-brand-purple hover:bg-indigo-100 text-[11px] font-bold cursor-pointer"
                            >
                              <Receipt size={12} /> Measure
                            </button>
                          )}
                          {canEdit && Number(it.certifiedQty || 0) === 0 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteBoq(it.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {measuringItemId === it.id && (
                      <tr className="bg-indigo-50/40">
                        <td colSpan={7} className="px-4 py-3">
                          <div className="flex flex-wrap items-end gap-3">
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 mb-1">Add measured quantity ({it.unit})</label>
                              <input
                                type="number"
                                step="any"
                                min="0.01"
                                value={measureQtyInput}
                                onChange={(e) => setMeasureQtyInput(e.target.value)}
                                placeholder="e.g. 25"
                                className="w-32 px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-mono"
                              />
                            </div>
                            <div className="flex-1 min-w-[200px]">
                              <label className="block text-[11px] font-bold text-slate-600 mb-1">Measurement Sheet Ref / Notes</label>
                              <input
                                type="text"
                                value={measureNotes}
                                onChange={(e) => setMeasureNotes(e.target.value)}
                                placeholder="e.g. Joint Site Measurement Sheet #MS-04"
                                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs"
                              />
                            </div>
                            <ActionButton type="button" variant="primary" onClick={() => handleMeasureBoq(it.id)}>
                              Submit for certification
                            </ActionButton>
                            <ActionButton type="button" variant="outline" onClick={() => setMeasuringItemId(null)}>
                              Cancel
                            </ActionButton>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Allocate by Location / Sector Drawer */}
      {allocatingItem && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]">
          <div className="w-full max-w-xl bg-white h-full shadow-xl border-s border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <MapPin size={16} className="text-brand-purple" />
                  <span>Allocate by Location / Sector</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5 font-mono">
                  {allocatingItem.itemNo} — {allocatingItem.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAllocatingItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                  <span className="text-[11px] font-semibold text-slate-500 block">Contract Qty</span>
                  <span className="text-sm font-mono font-bold text-slate-900 mt-0.5 block">
                    {allocMetrics.contractQty} {allocatingItem.unit}
                  </span>
                </div>
                <div className="bg-indigo-50/70 rounded-lg border border-indigo-200 p-3">
                  <span className="text-[11px] font-semibold text-brand-purple block">Allocated Split</span>
                  <span className={`text-sm font-mono font-bold mt-0.5 block ${allocMetrics.exceedsContract ? "text-rose-600" : "text-brand-purple"}`}>
                    {allocMetrics.allocatedTotal} {allocatingItem.unit}
                  </span>
                </div>
                <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                  <span className="text-[11px] font-semibold text-slate-500 block">Shared scope</span>
                  <span className="text-sm font-mono font-bold text-slate-800 mt-0.5 block">
                    {allocMetrics.sharedBalance} {allocatingItem.unit}
                  </span>
                </div>
              </div>

              {allocMetrics.exceedsContract && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>Total allocated quantity cannot exceed contractual BOQ total ({allocMetrics.contractQty} {allocatingItem.unit}).</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                Only explicitly allocated quantities roll into substation progress denominators. Any unallocated remainder stays in <strong>Shared scope</strong> without inventing splits.
              </p>

              {error && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-3">
                {allocRows.map((row, idx) => {
                  const matchingSectors = row.locationId
                    ? sectors.filter((s: any) => !s.locationId || s.locationId === row.locationId)
                    : sectors;
                  return (
                    <div key={idx} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700">Split #{idx + 1}</span>
                        {allocRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setAllocRows(allocRows.filter((_, i) => i !== idx))}
                            className="text-rose-600 hover:underline text-[11px] font-semibold cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Location / Substation</label>
                          <select
                            value={row.locationId}
                            onChange={(e) => {
                              const next = [...allocRows];
                              next[idx] = { ...next[idx], locationId: e.target.value, sectorId: "" };
                              setAllocRows(next);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">-- Shared scope / None --</option>
                            {locations.map((loc: any) => (
                              <option key={loc.id} value={loc.id}>{loc.code} — {loc.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sector (Optional)</label>
                          <select
                            value={row.sectorId}
                            onChange={(e) => {
                              const next = [...allocRows];
                              next[idx] = { ...next[idx], sectorId: e.target.value };
                              setAllocRows(next);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">-- All Sectors --</option>
                            {matchingSectors.map((sec: any) => (
                              <option key={sec.id} value={sec.id}>{sec.code} — {sec.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Allocated Qty ({allocatingItem.unit}) *</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.allocatedQty}
                            onChange={(e) => {
                              const next = [...allocRows];
                              next[idx] = { ...next[idx], allocatedQty: e.target.value };
                              setAllocRows(next);
                            }}
                            placeholder="e.g. 2000"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Weight % (Optional)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            value={row.approvedWeightPct}
                            onChange={(e) => {
                              const next = [...allocRows];
                              next[idx] = { ...next[idx], approvedWeightPct: e.target.value };
                              setAllocRows(next);
                            }}
                            placeholder="e.g. 50"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                          />
                        </div>
                      </div>
                      <input
                        type="text"
                        value={row.notes}
                        onChange={(e) => {
                          const next = [...allocRows];
                          next[idx] = { ...next[idx], notes: e.target.value };
                          setAllocRows(next);
                        }}
                        placeholder="Basis / drawing note (optional)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                  );
                })}
                <ActionButton
                  type="button"
                  size="sm"
                  icon={Plus}
                  variant="outline"
                  onClick={() =>
                    setAllocRows([
                      ...allocRows,
                      { locationId: locations[0]?.id || "", sectorId: "", allocatedQty: "", approvedWeightPct: "", notes: "" },
                    ])
                  }
                >
                  Add Location / Sector Split
                </ActionButton>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              <ActionButton type="button" variant="outline" onClick={() => setAllocatingItem(null)}>
                Cancel
              </ActionButton>
              <ActionButton
                type="button"
                variant="outline"
                loading={savingAlloc}
                disabled={allocMetrics.exceedsContract}
                onClick={() => handleSaveAllocations(false)}
              >
                Save Draft Split
              </ActionButton>
              {canApprove && (
                <ActionButton
                  type="button"
                  variant="primary"
                  icon={CheckCircle2}
                  loading={savingAlloc}
                  disabled={allocMetrics.exceedsContract}
                  onClick={() => handleSaveAllocations(true)}
                >
                  Approve & Lock Split
                </ActionButton>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
