import React, { useState, useEffect } from "react";
import axios from "axios";
import { 
  Receipt, Plus, CheckCircle2, AlertTriangle, AlertCircle, 
  Trash2, Building, RefreshCw, ShoppingBag, X, Calendar, DollarSign
} from "lucide-react";
import { hasPermission } from "../../lib/erp-engines";
import { formatSafe } from "../../lib/dateUtils";
import { ActionButton, StatusBadge, EmptyState } from "../SharedComponents";

interface SiteRequisitionsTabProps {
  projects: any[];
  currentRole: string;
  onRefreshPos: () => void;
}

export default function SiteRequisitionsTab({ projects, currentRole, onRefreshPos }: SiteRequisitionsTabProps) {
  const [priceReview, setPriceReview] = useState<any | null>(null);
  const [priceNote, setPriceNote] = useState("");
  const [savingPrices, setSavingPrices] = useState(false);
  const savePrices = async () => {
    if (!priceReview || !priceNote.trim()) return;
    setSavingPrices(true); setError(null);
    try { await axios.patch(`/api/procurement/requisitions/${priceReview.id}/estimates`, { note: priceNote, items: priceReview.items.map((item: any) => ({ id: item.id, estimatedCost: item.estimatedCost })) }); setPriceReview(null); setPriceNote(""); setSuccess("Unit estimates reviewed. Check the budget and approve the request before creating a PO."); await fetchSmrs(); }
    catch (e: any) { setError(e.response?.data?.error || "Unable to save reviewed estimates."); }
    finally { setSavingPrices(false); }
  };
  const [smrs, setSmrs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // New SMR Modal State
  const [showModal, setShowModal] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedStageId, setSelectedStageId] = useState("");
  const [requiredDate, setRequiredDate] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<Array<{ description: string; quantity: number; unit: string; estimatedCost: number }>>([
    { description: "", quantity: 1, unit: "PCS", estimatedCost: 0 }
  ]);
  const [submitting, setSubmitting] = useState(false);

  // Create PO from SMR Modal State
  const [selectedSmrForPo, setSelectedSmrForPo] = useState<any | null>(null);
  const [poSupplierName, setPoSupplierName] = useState("");
  const [creatingPo, setCreatingPo] = useState(false);

  const fetchSmrs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get("/api/procurement/requisitions");
      setSmrs(res.data || []);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load material requisitions.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSmrs();
  }, []);

  // Filter stages based on selected project
  const selectedProject = projects.find(p => p.id === selectedProjectId);
  const stages = selectedProject?.milestones?.flatMap((m: any) => m.stages || []) || [];
  const selectedStage = stages.find((s: any) => s.id === selectedStageId);
  const stageEstMaterials = Number(selectedStage?.estMaterials || 0);
  const stageActMaterials = Number(selectedStage?.materialActualCost ?? selectedStage?.actMaterials ?? 0);
  const stageCommitment = Number(selectedStage?.materialCommitment || 0);
  const remainingStageBudget = selectedStage ? Math.max(0, stageEstMaterials - stageActMaterials - stageCommitment) : 0;

  const handleAddItem = () => {
    setItems([...items, { description: "", quantity: 1, unit: "PCS", estimatedCost: 0 }]);
  };

  const handleRemoveItem = (idx: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== idx));
    }
  };

  const handleItemChange = (idx: number, field: string, value: any) => {
    const updated = [...items];
    (updated[idx] as any)[field] = value;
    setItems(updated);
  };

  const totalEstimatedCost = items.reduce(
    (sum, it) => sum + (Number(it.quantity || 0) * Number(it.estimatedCost || 0)), 
    0
  );

  const isBudgetExceeded = selectedStage ? (totalEstimatedCost > remainingStageBudget + 0.001) : false;

  const handleCreateSmr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!selectedProjectId) {
      setError("Please select an active project.");
      return;
    }

    if (selectedStage && isBudgetExceeded) {
      setError(`Cannot submit requisition: Requested amount (SAR ${totalEstimatedCost.toLocaleString()}) exceeds remaining stage material budget (SAR ${remainingStageBudget.toLocaleString()}).`);
      return;
    }

    if (items.some(it => !it.description.trim() || Number(it.quantity) <= 0 || Number(it.estimatedCost) <= 0)) {
      setError("All line items must contain a valid description, positive quantity, and estimated cost.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await axios.post("/api/procurement/requisitions", {
        projectId: selectedProjectId,
        stageId: selectedStageId || null,
        requiredDate: requiredDate || null,
        notes: notes.trim() || null,
        items: items.map(it => ({
          description: it.description.trim(),
          quantity: Number(it.quantity),
          unit: it.unit || "PCS",
          estimatedCost: Number(it.estimatedCost)
        }))
      });

      setSuccess(`Site Material Requisition ${res.data.code} successfully submitted for approval.`);
      setShowModal(false);
      setSelectedProjectId("");
      setSelectedStageId("");
      setNotes("");
      setItems([{ description: "", quantity: 1, unit: "PCS", estimatedCost: 0 }]);
      await fetchSmrs();
    } catch (err: any) {
      setError(err.response?.data?.error || err.response?.data?.details || "Failed to create requisition.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveSmr = async (smrId: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.patch(`/api/procurement/requisitions/${smrId}/approve`);
      setSuccess(`Requisition ${res.data.code} approved within stage material budget.`);
      await fetchSmrs();
    } catch (err: any) {
      const errMsg = err.response?.data?.error || err.response?.data?.details || "Failed to approve requisition.";
      setError(errMsg);
    }
  };

  const handleRejectSmr = async (smrId: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.patch(`/api/procurement/requisitions/${smrId}/reject`, {
        reason: "Disapproved during procurement/budget review"
      });
      setSuccess(`Requisition ${res.data.code} marked as REJECTED and any committed budget rolled back.`);
      await fetchSmrs();
    } catch (err: any) {
      const errMsg = err.response?.data?.error || err.response?.data?.details || "Failed to reject requisition.";
      setError(errMsg);
    }
  };

  const handleCreatePoFromSmr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSmrForPo || !poSupplierName.trim()) {
      setError("Supplier name is required to issue Purchase Order.");
      return;
    }

    setCreatingPo(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/procurement/requisitions/${selectedSmrForPo.id}/create-po`, {
        supplierName: poSupplierName.trim()
      });
      setSuccess(`Purchase Order ${res.data.code} issued and stage budget locked for SMR ${selectedSmrForPo.code}.`);
      setSelectedSmrForPo(null);
      setPoSupplierName("");
      await fetchSmrs();
      onRefreshPos();
    } catch (err: any) {
      setError(err.response?.data?.error || err.response?.data?.details || "Failed to generate PO.");
    } finally {
      setCreatingPo(false);
    }
  };

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Notifications */}
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700 font-bold">✕</button>
        </div>
      )}

      {success && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>{success}</span>
          </div>
          <button onClick={() => setSuccess(null)} className="text-emerald-500 hover:text-emerald-700 font-bold">✕</button>
        </div>
      )}

      {/* Header & New SMR Trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-brand-border shadow-xs">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Receipt className="text-brand-purple" size={20} />
            Site Material Requisitions (SMR)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Formulate site-level requisitions with automated stage budget validation before executive approval and PO generation
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchSmrs}
            title="Refresh Requisitions"
            className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => setShowModal(true)}
          >
            New Site Requisition
          </ActionButton>
        </div>
      </div>

      {priceReview && <section className="border rounded-xl p-5 bg-white space-y-3"><h3 className="font-bold">Procurement price review — {priceReview.code}</h3><p>Project quantities and specifications stay unchanged. Review unit estimates before budget approval and purchase order creation.</p>{priceReview.items.map((item: any, index: number) => <label key={item.id} className="block">{item.quantity} {item.unit}: {item.description}<input aria-label={`Reviewed unit estimate ${index + 1}`} type="number" min="0" step="0.01" value={item.estimatedCost} onChange={e => setPriceReview({ ...priceReview, items: priceReview.items.map((line: any, i: number) => i === index ? { ...line, estimatedCost: e.target.value } : line) })} className="block border rounded p-2" /></label>)}<label className="block">Quote / review reference<textarea aria-label="Procurement price review note" value={priceNote} onChange={e => setPriceNote(e.target.value)} className="block border rounded p-2 w-full" /></label><div className="flex gap-3"><ActionButton variant="primary" disabled={savingPrices || !priceNote.trim()} onClick={savePrices}>Save reviewed estimates</ActionButton><ActionButton variant="outline" disabled={savingPrices} onClick={() => setPriceReview(null)}>Cancel review</ActionButton></div></section>}

      {/* Inline New SMR Enterprise Card (3-Section Layout) */}
      {showModal && (
        <div className="w-full bg-white rounded-2xl border border-brand-border shadow-sm p-6 space-y-6 animate-fade-in">
          <div className="flex items-center justify-between border-b border-brand-border pb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Receipt className="text-brand-purple" size={20} />
                New Site Material Requisition (SMR)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">Submit bill of materials with stage budget validation</p>
            </div>
            <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600 font-bold p-1 cursor-pointer">✕</button>
          </div>

          <form onSubmit={handleCreateSmr} className="space-y-5">
            {/* SECTION 1: Project & Stage Allocation */}
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <h4 className="text-xs font-bold text-brand-purple uppercase tracking-wider">1. Project & Stage Budget Allocation</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Target Project <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    value={selectedProjectId}
                    onChange={e => {
                      setSelectedProjectId(e.target.value);
                      setSelectedStageId("");
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="">-- Select Project --</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>{p.code} • {p.title}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Project Stage (Budget Lock)
                  </label>
                  <select
                    value={selectedStageId}
                    onChange={e => setSelectedStageId(e.target.value)}
                    disabled={!stages.length}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple disabled:bg-slate-100 disabled:opacity-60"
                  >
                    <option value="">-- No specific stage / Project level --</option>
                    {stages.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.code} • {s.name} (Budget: SAR {Number(s.estMaterials || 0).toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Inline Stage Material Budget Validation Banner */}
              {selectedStage && (
                <div className={`p-3 rounded-xl border text-xs flex flex-col gap-1.5 transition-colors ${
                  isBudgetExceeded ? "bg-rose-50 border-rose-300 text-rose-900" : "bg-indigo-50/70 border-indigo-200 text-slate-800"
                }`}>
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-1.5">
                      {isBudgetExceeded ? (
                        <AlertTriangle size={15} className="text-rose-600 shrink-0" />
                      ) : (
                        <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                      )}
                      <span>Stage Material Budget: {selectedStage.name} ({selectedStage.code})</span>
                    </span>
                    <span className="font-mono text-xs">
                      Available: <strong className={isBudgetExceeded ? "text-rose-700" : "text-emerald-700"}>
                        SAR {remainingStageBudget.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-200/60">
                    <div>Allocated: <strong>SAR {stageEstMaterials.toLocaleString()}</strong></div>
                    <div>Actual: <strong>SAR {stageActMaterials.toLocaleString()}</strong> · Outstanding commitment: <strong>SAR {stageCommitment.toLocaleString()}</strong></div>
                    <div className={isBudgetExceeded ? "text-rose-700 font-bold" : "text-brand-purple font-bold"}>
                      Requisition: <strong>SAR {totalEstimatedCost.toLocaleString()}</strong>
                    </div>
                  </div>

                  {isBudgetExceeded && (
                    <div className="text-[11px] font-bold text-rose-700 flex items-center gap-1 mt-0.5">
                      <AlertCircle size={13} className="shrink-0" />
                      Requisition estimated total exceeds remaining stage material budget by SAR {(totalEstimatedCost - remainingStageBudget).toLocaleString(undefined, { minimumFractionDigits: 2 })}. Submission blocked.
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Required On Site Date</label>
                  <input
                    type="date"
                    value={requiredDate}
                    onChange={e => setRequiredDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Requisition Notes</label>
                  <input
                    type="text"
                    placeholder="e.g. Foundation pour scheduled for next week"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>
            </div>

            {/* SECTION 2: Material Line Items */}
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-brand-purple uppercase tracking-wider">2. Requested Materials & Estimated Cost</h4>
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="text-xs font-bold text-brand-purple hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={14} /> Add Line Item
                </button>
              </div>

              <div className="space-y-2.5">
                {items.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl items-center">
                    <div className="col-span-5">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Description *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Portland Cement Type V"
                        value={item.description}
                        onChange={e => handleItemChange(idx, "description", e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white text-slate-900"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Quantity *</label>
                      <input
                        type="number"
                        min="0.1"
                        step="0.1"
                        required
                        value={item.quantity}
                        onChange={e => handleItemChange(idx, "quantity", e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white text-slate-900"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Unit</label>
                      <input
                        type="text"
                        value={item.unit}
                        onChange={e => handleItemChange(idx, "unit", e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white text-slate-900"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Est. Unit Price (SAR) *</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={item.estimatedCost}
                        onChange={e => handleItemChange(idx, "estimatedCost", e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white text-slate-900"
                      />
                    </div>
                    <div className="col-span-1 text-right pt-4">
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        disabled={items.length <= 1}
                        className="text-slate-400 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end pt-2">
                <div className="bg-slate-100 px-4 py-2 rounded-xl text-right">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Estimated Requisition Value:</span>
                  <span className="font-mono font-extrabold text-sm text-brand-purple">
                    SAR {totalEstimatedCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <ActionButton type="button" variant="outline" onClick={() => setShowModal(false)}>
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                variant={isBudgetExceeded ? "outline" : "primary"}
                loading={submitting}
                disabled={submitting || (!!selectedStage && isBudgetExceeded)}
                icon={CheckCircle2}
              >
                {isBudgetExceeded ? "Budget Exceeded (Submission Blocked)" : "Submit Requisition"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Inline Create PO from Approved SMR Enterprise Card */}
      {selectedSmrForPo && (
        <div className="w-full bg-white rounded-2xl border border-brand-border shadow-sm p-6 space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag size={18} className="text-brand-purple" />
              Issue Purchase Order from SMR
            </h3>
            <button onClick={() => setSelectedSmrForPo(null)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">✕</button>
          </div>

          <p className="text-xs text-slate-600">
            Issuing PO from <strong>{selectedSmrForPo.code}</strong> will automatically commit and lock the stage budget for project <strong>{selectedSmrForPo.project?.title}</strong>.
          </p>

          <form onSubmit={handleCreatePoFromSmr} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Supplier / Vendor Company <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Saudi Ready Mix Concrete Co."
                value={poSupplierName}
                onChange={e => setPoSupplierName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <ActionButton type="button" variant="outline" onClick={() => setSelectedSmrForPo(null)}>
                Cancel
              </ActionButton>
              <ActionButton type="submit" variant="primary" loading={creatingPo} icon={CheckCircle2}>
                Issue PO & Lock Budget
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* SMRs Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2">
            <RefreshCw size={24} className="animate-spin text-brand-purple" />
            Loading material requisitions...
          </div>
        ) : smrs.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Site Requisitions Found"
              description="No material requisitions have been drafted yet. Click below to create your first site requisition."
              icon={Receipt}
              action={
                <ActionButton variant="primary" icon={Plus} onClick={() => setShowModal(true)}>
                  Create Site Requisition
                </ActionButton>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse whitespace-nowrap">
              <thead className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="p-3.5">Code</th>
                  <th className="p-3.5">Project / Stage</th>
                  <th className="p-3.5">Requested By</th>
                  <th className="p-3.5">Required Date</th>
                  <th className="p-3.5 text-right">Estimated Cost (SAR)</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {smrs.map((r: any) => {
                  const reqTotal = (r.items || []).reduce(
                    (sum: number, it: any) => sum + (Number(it.quantity || 0) * Number(it.estimatedCost || 0)), 
                    0
                  );

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        {r.code}
                      </td>
                      <td className="p-3.5">
                        <span className="font-bold text-slate-900 block">{r.project?.title || "General Project"}</span>
                        {r.stage?.name && (
                          <span className="text-[11px] text-slate-400 font-mono block">
                            Stage: {r.stage.code} ({r.stage.name})
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-slate-700">
                        {r.requestedBy}
                      </td>
                      <td className="p-3.5 font-mono text-slate-500">
                        {r.requiredDate ? formatSafe(r.requiredDate, "yyyy-MM-dd") : "Asap"}
                      </td>
                      <td className="p-3.5 font-mono font-bold text-right text-slate-900">
                        SAR {reqTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-3.5">
                        <StatusBadge
                          status={r.status}
                          variant={
                            r.status === "PO_CREATED" ? "purple" :
                            r.status === "APPROVED" ? "success" :
                            r.status === "PENDING_APPROVAL" ? "warning" :
                            r.status === "REJECTED" ? "error" :
                            r.status === "DRAFT" ? "neutral" : "neutral"
                          }
                        />
                      </td>
                      <td className="p-3.5 text-right space-x-1.5">
                        {["DRAFT", "PENDING_APPROVAL"].includes(r.status) && hasPermission(currentRole, "procurement", "edit") && <button onClick={() => { setPriceReview({ ...r, items: r.items.map((item: any) => ({ ...item, estimatedCost: typeof item.estimatedCost === "number" ? String(item.estimatedCost) : "" })) }); setPriceNote(""); }} className="px-2.5 py-1.5 border rounded font-bold text-brand-purple">Review unit estimates</button>}
                        {r.status === "PENDING_APPROVAL" && (hasPermission(currentRole, "procurement", "approve") || hasPermission(currentRole, "finance", "approve")) && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleApproveSmr(r.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                            >
                              <CheckCircle2 size={12} /> Approve Budget
                            </button>
                            <button
                              onClick={() => handleRejectSmr(r.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                            >
                              <X size={12} /> Reject
                            </button>
                          </div>
                        )}
                        {r.status === "APPROVED" && (hasPermission(currentRole, "procurement", "edit") || hasPermission(currentRole, "procurement", "approve")) && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => {
                                setSelectedSmrForPo(r);
                                setPoSupplierName("");
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                            >
                              <ShoppingBag size={12} /> Create PO
                            </button>
                            <button
                              onClick={() => handleRejectSmr(r.id)}
                              title="Cancel/Rollback approved requisition budget"
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 rounded-lg text-[11px] font-medium transition-colors cursor-pointer"
                            >
                              <X size={12} /> Cancel
                            </button>
                          </div>
                        )}
                        {r.status === "PO_CREATED" && r.purchaseOrders?.length > 0 && (
                          <span className="text-[11px] font-mono font-bold text-slate-500">
                            PO: {r.purchaseOrders[0].code}
                          </span>
                        )}
                        {r.status === "REJECTED" && (
                          <span className="text-[11px] font-mono text-rose-600 font-bold">
                            Rejected / Budget Released
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
