import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  FileUp,
  CheckCircle2,
  Truck,
  Users,
  Package,
  Plus,
  Award,
  Sparkles,
  Building2,
  Warehouse as WarehouseIcon,
  AlertTriangle,
  Save,
  Layers,
} from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  ActionButton,
  WorkflowStepper,
  FormError,
  FormSuccess,
  getRfqWorkflowSteps,
} from "./SharedComponents";

type SourcingMode = "STOCK" | "TRANSFER" | "BUY" | "MIXED";

interface LineDraft {
  rfqLineKey: string;
  transactionLineItemId: string | null;
  materialId: string | null;
  description: string;
  unit: string;
  requestedQty: number;
  mode: SourcingMode;
  stockQty: number;
  stockWarehouseId: string;
  transferQty: number;
  transferFromWarehouseId: string;
  buyQty: number;
}

export default function RfqSourcing() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"sourcing" | "bids">("sourcing");
  const [rfq, setRfq] = useState<any>(null);
  const [availability, setAvailability] = useState<any>(null);
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [bids, setBids] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingSourcing, setSavingSourcing] = useState(false);
  const [addingBid, setAddingBid] = useState(false);
  const [buildingQuote, setBuildingQuote] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [markupPct, setMarkupPct] = useState<number>(20);
  const [newSourcingLine, setNewSourcingLine] = useState({
    materialId: "",
    requestedQty: 1,
    mode: "STOCK" as SourcingMode,
    warehouseId: "",
  });
  const [newBid, setNewBid] = useState({
    materialId: "",
    description: "",
    quantity: 1,
    unit: "PCS",
    vendorId: "",
    unitCost: 0,
    leadTimeDays: 7,
    notes: "",
  });

  const buildDraftMap = (availData: any): Record<string, LineDraft> => {
    const map: Record<string, LineDraft> = {};
    const defaultWhId =
      availData?.activeWarehouses?.find((w: any) => w.isDefault)?.id ||
      availData?.activeWarehouses?.[0]?.id ||
      "";
    for (const line of availData?.lines || []) {
      const dec = line.sourcingDecision;
      const mode: SourcingMode = (dec?.mode as SourcingMode) || (line.needsMaterialMapping ? "BUY" : "BUY");
      map[line.rfqLineKey] = {
        rfqLineKey: line.rfqLineKey,
        transactionLineItemId: line.transactionLineItemId || null,
        materialId: line.materialId || null,
        description: line.description,
        unit: line.unit || "PCS",
        requestedQty: Number(line.requestedQty || 0),
        mode,
        stockQty: dec ? Number(dec.stockQty || 0) : 0,
        stockWarehouseId: dec?.stockWarehouseId || defaultWhId,
        transferQty: dec ? Number(dec.transferQty || 0) : 0,
        transferFromWarehouseId: dec?.transferFromWarehouseId || "",
        buyQty: dec ? Number(dec.buyQty || 0) : Number(line.requestedQty || 0),
      };
    }
    return map;
  };

  const loadData = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [rfqRes, availRes, bidsRes, supRes, matRes] = await Promise.all([
        axios.get(`/api/rfqs/${id}`),
        axios.get(`/api/rfqs/${id}/sourcing-availability`).catch(() => ({ data: null })),
        axios.get(`/api/rfqs/${id}/vendor-bids`).catch(() => ({ data: [] })),
        axios.get("/api/procurement/suppliers").catch(() => ({ data: [] })),
        axios.get("/api/sales/catalogue").catch(() => ({ data: [] })),
      ]);
      setRfq(rfqRes.data);
      setAvailability(availRes.data);
      if (availRes.data) {
        setDrafts(buildDraftMap(availRes.data));
        const defWh =
          availRes.data.activeWarehouses?.find((w: any) => w.isDefault)?.id ||
          availRes.data.activeWarehouses?.[0]?.id ||
          "";
        setNewSourcingLine((prev) => ({ ...prev, warehouseId: prev.warehouseId || defWh }));
      }
      setBids(Array.isArray(bidsRes.data) ? bidsRes.data : []);
      setSuppliers(Array.isArray(supRes.data) ? supRes.data : []);
      setMaterials(Array.isArray(matRes.data) ? matRes.data : []);
    } catch (err) {
      console.warn(err);
      setError("Failed to retrieve commercial enquiry sourcing parameters.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const updateDraftMode = (lineKey: string, nextMode: SourcingMode) => {
    setDrafts((prev) => {
      const cur = prev[lineKey];
      if (!cur) return prev;
      const qty = cur.requestedQty;
      const updated: LineDraft = { ...cur, mode: nextMode };
      if (nextMode === "STOCK") {
        updated.stockQty = qty;
        updated.transferQty = 0;
        updated.buyQty = 0;
      } else if (nextMode === "TRANSFER") {
        updated.stockQty = 0;
        updated.transferQty = qty;
        updated.buyQty = 0;
      } else if (nextMode === "BUY") {
        updated.stockQty = 0;
        updated.transferQty = 0;
        updated.buyQty = qty;
      }
      return { ...prev, [lineKey]: updated };
    });
  };

  const updateDraftField = <K extends keyof LineDraft>(lineKey: string, field: K, value: LineDraft[K]) => {
    setDrafts((prev) => {
      const cur = prev[lineKey];
      if (!cur) return prev;
      return { ...prev, [lineKey]: { ...cur, [field]: value } };
    });
  };

  const handleAddSourcingLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newSourcingLine.materialId) return;
    setError(null);
    setSuccess(null);
    setSavingSourcing(true);
    try {
      const mat = materials.find((m) => m.id === newSourcingLine.materialId);
      const qty = Number(newSourcingLine.requestedQty);
      const mode = newSourcingLine.mode;
      const payload = [
        {
          materialId: newSourcingLine.materialId,
          description: mat?.name || "Material Item",
          unit: mat?.unit || "PCS",
          requestedQty: qty,
          mode,
          stockQty: mode === "STOCK" ? qty : 0,
          stockWarehouseId: mode === "STOCK" ? newSourcingLine.warehouseId || null : null,
          transferQty: mode === "TRANSFER" ? qty : 0,
          transferFromWarehouseId: mode === "TRANSFER" ? newSourcingLine.warehouseId || null : null,
          buyQty: mode === "BUY" ? qty : 0,
        },
      ];
      const res = await axios.put(`/api/rfqs/${id}/sourcing`, payload);
      setAvailability(res.data);
      setDrafts(buildDraftMap(res.data));
      setNewSourcingLine((prev) => ({ ...prev, materialId: "", requestedQty: 1 }));
      setSuccess("Sourcing line added and availability updated.");
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to add sourcing line.");
    } finally {
      setSavingSourcing(false);
    }
  };

  const handleSaveAllSourcing = async () => {
    if (!id) return;
    const items = Object.values(drafts);
    if (items.length === 0) return;
    setError(null);
    setSuccess(null);
    setSavingSourcing(true);
    try {
      const payload = items.map((d) => ({
        rfqLineKey: d.rfqLineKey,
        transactionLineItemId: d.transactionLineItemId || null,
        materialId: d.materialId || null,
        description: d.description,
        unit: d.unit,
        requestedQty: Number(d.requestedQty),
        mode: d.mode,
        stockQty: Number(d.stockQty || 0),
        stockWarehouseId: Number(d.stockQty || 0) > 0 ? d.stockWarehouseId || null : null,
        transferQty: Number(d.transferQty || 0),
        transferFromWarehouseId: Number(d.transferQty || 0) > 0 ? d.transferFromWarehouseId || null : null,
        buyQty: Number(d.buyQty || 0),
      }));
      const res = await axios.put(`/api/rfqs/${id}/sourcing`, payload);
      setAvailability(res.data);
      setDrafts(buildDraftMap(res.data));
      setSuccess("Sourcing decisions saved and validated against warehouse availability.");
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save sourcing decisions.");
    } finally {
      setSavingSourcing(false);
    }
  };

  const handleMaterialPick = (materialId: string) => {
    const mat = materials.find((m) => m.id === materialId);
    setNewBid((prev) => ({
      ...prev,
      materialId,
      description: mat ? mat.name : prev.description,
      unit: mat?.unit || prev.unit,
      unitCost: mat && Number(mat.unitCost) > 0 ? Number(mat.unitCost) : prev.unitCost,
    }));
  };

  const handleAddBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setError(null);
    setSuccess(null);
    setAddingBid(true);
    try {
      await axios.post(`/api/rfqs/${id}/vendor-bids`, {
        materialId: newBid.materialId || undefined,
        description: newBid.description.trim(),
        quantity: Number(newBid.quantity),
        unit: newBid.unit || "PCS",
        vendorId: newBid.vendorId,
        unitCost: Number(newBid.unitCost),
        leadTimeDays: Number(newBid.leadTimeDays) || undefined,
        notes: newBid.notes.trim() || undefined,
      });
      setNewBid({
        materialId: "",
        description: "",
        quantity: 1,
        unit: "PCS",
        vendorId: "",
        unitCost: 0,
        leadTimeDays: 7,
        notes: "",
      });
      setSuccess("Supplier quote recorded in the Bids Matrix.");
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record supplier quote bid.");
    } finally {
      setAddingBid(false);
    }
  };

  const handleSelectWinner = async (bidId: string) => {
    if (!id) return;
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/rfqs/${id}/vendor-bids/${bidId}/select`);
      setSuccess("Winning supplier bid selected for BoQ quotation.");
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to select winning vendor bid.");
    }
  };

  const handleBuildQuoteFromBids = async () => {
    if (!id) return;
    setError(null);
    setSuccess(null);
    setBuildingQuote(true);
    try {
      const res = await axios.post(`/api/rfqs/${id}/build-quote-from-bids`, {
        markupPct: Number(markupPct) || 0,
      });
      navigate(`/transactions/${res.data.id}`);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to build BoQ quote from sourcing decisions.");
      setBuildingQuote(false);
    }
  };

  const handleStartSourcing = async () => {
    setSaving(true);
    setError(null);
    try {
      await axios.put(`/api/rfqs/${id}`, { status: "Proposal Preparation" });
      navigate(`/rfqs/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to update pipeline stage to Proposal Preparation.");
      setSaving(false);
    }
  };

  const sourcingLines: any[] = availability?.lines || [];
  const activeWarehouses: any[] = availability?.activeWarehouses || [];
  const sourcingComplete = Boolean(availability?.sourcingComplete);
  const incompleteReasons: string[] = availability?.incompleteReasons || [];
  const selectedCount = bids.filter((b) => b.isSelected).length;

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Loading sourcing &amp; availability matrix...
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={error} />
      <FormSuccess message={success} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb
          items={[
            { label: "Sales & CRM", href: "/rfqs" },
            { label: "Enquiries & RFQs", href: "/rfqs" },
            { label: rfq?.code || "Enquiry", href: `/rfqs/${id}` },
            { label: "Sourcing & Availability" },
          ]}
        />
        <Link
          to={`/rfqs/${id}`}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      {rfq && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Commercial Lifecycle
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                Step 4 of 6: Sourcing &amp; Supplier Bids
              </span>
            </div>
            <span className="text-xs font-medium text-slate-500">
              Dossier: {rfq.code}
            </span>
          </div>
          <WorkflowStepper steps={getRfqWorkflowSteps(rfq.id, rfq.status, "sourcing")} />
        </div>
      )}

      {/* Main Workspace Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        {/* Header + Build Quote Action Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center text-brand-purple shrink-0">
              <Layers size={18} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
                RFQ Sourcing Decisions &amp; Supplier Bids
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Decide Stock, Transfer, Buy, or Mixed sourcing per line for{" "}
                <strong className="font-mono text-slate-700">{rfq?.code}</strong>, then build a cost-snapshotted BoQ quote.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-indigo-50/70 border border-indigo-100 rounded-xl p-2 shrink-0 flex-wrap">
            <label className="text-xs font-semibold text-indigo-900 ps-1">Markup %</label>
            <input
              type="number"
              min="0"
              max="500"
              step="1"
              value={markupPct}
              onChange={(e) => setMarkupPct(Number(e.target.value))}
              className="w-16 h-9 px-2 bg-white border border-indigo-200 rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
            />
            <ActionButton
              type="button"
              variant="primary"
              icon={Sparkles}
              loading={buildingQuote}
              disabled={!sourcingComplete}
              onClick={handleBuildQuoteFromBids}
              title={
                sourcingComplete
                  ? "Build BoQ quotation from saved sourcing decisions"
                  : incompleteReasons.join(" ") || "Complete sourcing decisions for all lines first"
              }
            >
              Build Quote →
            </ActionButton>
          </div>
        </div>

        {/* Sub-Tabs: Sourcing vs Supplier Bids */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200/80 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab("sourcing")}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "sourcing"
                  ? "bg-white text-brand-purple shadow-xs border border-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <WarehouseIcon size={14} />
              Sourcing ({sourcingLines.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("bids")}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "bids"
                  ? "bg-white text-brand-purple shadow-xs border border-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Award size={14} />
              Supplier Bids ({bids.length} / {selectedCount} Selected)
            </button>
          </div>

          {sourcingComplete ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
              <CheckCircle2 size={14} /> Sourcing Complete — Ready to Build Quote
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
              <AlertTriangle size={14} /> Sourcing Incomplete ({incompleteReasons.length} pending)
            </span>
          )}
        </div>

        {/* Incomplete Reasons Alert */}
        {!sourcingComplete && incompleteReasons.length > 0 && (
          <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle size={14} className="text-amber-600" />
              Complete the following before building the BoQ quote:
            </div>
            <ul className="list-disc ps-5 space-y-0.5 text-amber-800">
              {incompleteReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

        {activeTab === "sourcing" ? (
          <div className="space-y-5">
            {/* Quick Add Sourcing Line Form (enables pure STOCK / TRANSFER RFQs) */}
            <form
              onSubmit={handleAddSourcingLine}
              className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-3"
            >
              <div className="text-xs font-semibold text-slate-700">
                + Add Material Line for Sourcing
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-5">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Material SKU *
                  </label>
                  <select
                    required
                    value={newSourcingLine.materialId}
                    onChange={(e) =>
                      setNewSourcingLine((prev) => ({ ...prev, materialId: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900"
                  >
                    <option value="">Select Material SKU...</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.code} — {m.name} (Avail: {m.availableQuantity ?? m.quantity})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Requested Qty *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    value={newSourcingLine.requestedQty}
                    onChange={(e) =>
                      setNewSourcingLine((prev) => ({
                        ...prev,
                        requestedQty: Number(e.target.value),
                      }))
                    }
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-semibold text-end"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Initial Mode
                  </label>
                  <select
                    value={newSourcingLine.mode}
                    onChange={(e) =>
                      setNewSourcingLine((prev) => ({
                        ...prev,
                        mode: e.target.value as SourcingMode,
                      }))
                    }
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-semibold text-slate-900"
                  >
                    <option value="STOCK">STOCK</option>
                    <option value="TRANSFER">TRANSFER</option>
                    <option value="BUY">BUY</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Warehouse
                  </label>
                  <select
                    disabled={newSourcingLine.mode === "BUY"}
                    value={newSourcingLine.warehouseId}
                    onChange={(e) =>
                      setNewSourcingLine((prev) => ({ ...prev, warehouseId: e.target.value }))
                    }
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 disabled:bg-slate-100"
                  >
                    <option value="">Select Warehouse...</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-1">
                  <ActionButton
                    type="submit"
                    variant="primary"
                    icon={Plus}
                    loading={savingSourcing}
                    className="w-full h-9 justify-center"
                  >
                    Add
                  </ActionButton>
                </div>
              </div>
            </form>

            {/* Per-Line Availability Grid & Sourcing Mode Selector */}
            {sourcingLines.length === 0 ? (
              <div className="p-10 text-center border border-dashed border-slate-300 rounded-xl text-xs text-slate-500">
                No RFQ lines discovered yet. Add a Material Line above or record a Supplier Bid in the Supplier Bids tab.
              </div>
            ) : (
              <div className="space-y-4">
                {sourcingLines.map((line) => {
                  const draft = drafts[line.rfqLineKey];
                  const sumQty = draft
                    ? Number((draft.stockQty + draft.transferQty + draft.buyQty).toFixed(2))
                    : 0;
                  const qtyBalanced = draft ? Math.abs(sumQty - draft.requestedQty) <= 0.001 : false;

                  return (
                    <div
                      key={line.rfqLineKey}
                      className="border border-brand-border rounded-xl overflow-hidden bg-white"
                    >
                      {/* Line Header */}
                      <div className="px-4 py-3 bg-slate-50 border-b border-brand-border flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900">
                              {line.description}
                            </span>
                            {line.material ? (
                              <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                                {line.material.code}
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                Needs Material Mapping
                              </span>
                            )}
                            <span className="text-xs font-mono text-slate-600">
                              Req: <strong>{line.requestedQty}</strong> {line.unit}
                            </span>
                            {line.wacFallbackWarning && (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200"
                                title={line.wacFallbackMessage || "Warehouse WAC missing; using material list cost"}
                              >
                                <AlertTriangle size={11} /> List Cost Fallback
                              </span>
                            )}
                          </div>
                          {line.selectedBid && (
                            <div className="text-[11px] text-emerald-700 font-medium">
                              Selected Bid: {line.selectedBid.code} ({line.selectedBid.vendorName}) @ SAR{" "}
                              {Number(line.selectedBid.unitCost).toFixed(2)}
                            </div>
                          )}
                        </div>

                        {!line.needsMaterialMapping && (
                          <div className="flex items-center gap-3 text-xs font-mono">
                            <span className="text-slate-600">
                              Avail: <strong className="text-slate-900">{line.totals?.available ?? 0}</strong>
                            </span>
                            <span className="text-slate-600">
                              Incoming: <strong className="text-slate-900">{line.totals?.incoming ?? 0}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                              ATP: {line.availableToPromise ?? 0}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Warehouse Availability Table */}
                      {!line.needsMaterialMapping && (
                        <div className="overflow-x-auto border-b border-slate-100">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50/50 text-slate-500 border-b border-slate-100">
                              <tr>
                                <th className="px-4 py-2 text-start font-semibold">Warehouse</th>
                                <th className="px-3 py-2 text-end font-semibold">On-Hand</th>
                                <th className="px-3 py-2 text-end font-semibold">Reserved</th>
                                <th className="px-3 py-2 text-end font-semibold">Available</th>
                                <th className="px-3 py-2 text-end font-semibold">Incoming PO</th>
                                <th className="px-3 py-2 text-end font-semibold">WAC (SAR)</th>
                                <th className="px-4 py-2 text-end font-semibold">Last PO Cost</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono">
                              {(line.warehouses || []).map((wh: any) => (
                                <tr key={wh.warehouseId} className="hover:bg-slate-50/60">
                                  <td className="px-4 py-2 font-sans font-medium text-slate-800">
                                    {wh.warehouseCode} — {wh.warehouseName}
                                    {wh.isDefault && (
                                      <span className="ms-1.5 text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                                        Default
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-end text-slate-700">{wh.onHand}</td>
                                  <td className="px-3 py-2 text-end text-amber-700">{wh.reserved}</td>
                                  <td className="px-3 py-2 text-end font-semibold text-emerald-700">
                                    {wh.available}
                                  </td>
                                  <td className="px-3 py-2 text-end text-blue-700">{wh.incoming}</td>
                                  <td className="px-3 py-2 text-end text-slate-900">
                                    {Number(wh.wac || 0).toFixed(2)}
                                  </td>
                                  <td className="px-4 py-2 text-end text-slate-600">
                                    {Number(wh.lastPurchaseCost || 0).toFixed(2)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Sourcing Decision Controls */}
                      {draft && (
                        <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Sourcing Mode
                            </label>
                            <select
                              value={draft.mode}
                              onChange={(e) =>
                                updateDraftMode(line.rfqLineKey, e.target.value as SourcingMode)
                              }
                              className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-semibold text-slate-900"
                            >
                              <option value="STOCK" disabled={line.needsMaterialMapping}>
                                STOCK
                              </option>
                              <option value="TRANSFER" disabled={line.needsMaterialMapping}>
                                TRANSFER
                              </option>
                              <option value="BUY">BUY</option>
                              <option value="MIXED" disabled={line.needsMaterialMapping}>
                                MIXED
                              </option>
                            </select>
                          </div>

                          {(draft.mode === "STOCK" || draft.mode === "MIXED") && (
                            <>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  Stock Qty
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={draft.stockQty}
                                  onChange={(e) =>
                                    updateDraftField(line.rfqLineKey, "stockQty", Number(e.target.value))
                                  }
                                  className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono text-end"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  Stock Warehouse
                                </label>
                                <select
                                  value={draft.stockWarehouseId}
                                  onChange={(e) =>
                                    updateDraftField(line.rfqLineKey, "stockWarehouseId", e.target.value)
                                  }
                                  className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs"
                                >
                                  <option value="">Select Warehouse...</option>
                                  {activeWarehouses.map((w) => (
                                    <option key={w.id} value={w.id}>
                                      {w.code} — {w.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </>
                          )}

                          {(draft.mode === "TRANSFER" || draft.mode === "MIXED") && (
                            <>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  Transfer Qty
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={draft.transferQty}
                                  onChange={(e) =>
                                    updateDraftField(
                                      line.rfqLineKey,
                                      "transferQty",
                                      Number(e.target.value)
                                    )
                                  }
                                  className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono text-end"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  From Warehouse
                                </label>
                                <select
                                  value={draft.transferFromWarehouseId}
                                  onChange={(e) =>
                                    updateDraftField(
                                      line.rfqLineKey,
                                      "transferFromWarehouseId",
                                      e.target.value
                                    )
                                  }
                                  className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs"
                                >
                                  <option value="">Select Source WH...</option>
                                  {activeWarehouses.map((w) => (
                                    <option key={w.id} value={w.id}>
                                      {w.code} — {w.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </>
                          )}

                          {(draft.mode === "BUY" || draft.mode === "MIXED") && (
                            <div className="md:col-span-2">
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                Buy Qty
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={draft.buyQty}
                                onChange={(e) =>
                                  updateDraftField(line.rfqLineKey, "buyQty", Number(e.target.value))
                                }
                                className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono text-end"
                              />
                            </div>
                          )}

                          <div className="md:col-span-2 flex items-center justify-end">
                            <span
                              className={`text-xs font-mono font-semibold px-2 py-1 rounded ${
                                qtyBalanced
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-rose-50 text-rose-700 border border-rose-200"
                              }`}
                            >
                              Split: {sumQty} / {draft.requestedQty}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="flex justify-end">
                  <ActionButton
                    type="button"
                    variant="primary"
                    icon={Save}
                    loading={savingSourcing}
                    onClick={handleSaveAllSourcing}
                  >
                    Save Sourcing Decisions
                  </ActionButton>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Add Supplier Bid Form */}
            <form
              onSubmit={handleAddBid}
              className="p-4 bg-slate-50/70 border border-brand-border rounded-xl space-y-3"
            >
              <div className="text-xs font-semibold text-slate-700">
                + Record Supplier Quotation Bid
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Material SKU (Optional)
                  </label>
                  <select
                    value={newBid.materialId}
                    onChange={(e) => handleMaterialPick(e.target.value)}
                    className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="">Custom / Non-Catalog Item</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.code} — {m.name} (Stock: {m.availableQuantity})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Item Description *
                  </label>
                  <input
                    required
                    value={newBid.description}
                    onChange={(e) => setNewBid({ ...newBid, description: e.target.value })}
                    placeholder="e.g. Steel Rebar 16mm Grade 60"
                    className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Supplier / Vendor *
                  </label>
                  <select
                    required
                    value={newBid.vendorId}
                    onChange={(e) => setNewBid({ ...newBid, vendorId: e.target.value })}
                    className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="">Select Supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Qty *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    value={newBid.quantity}
                    onChange={(e) => setNewBid({ ...newBid, quantity: Number(e.target.value) })}
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>
                <div className="md:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Unit Cost *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={newBid.unitCost}
                    onChange={(e) => setNewBid({ ...newBid, unitCost: Number(e.target.value) })}
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>
                <div className="md:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Lead (d)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={newBid.leadTimeDays}
                    onChange={(e) =>
                      setNewBid({ ...newBid, leadTimeDays: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>
                <div className="md:col-span-1">
                  <ActionButton
                    type="submit"
                    variant="primary"
                    icon={Plus}
                    loading={addingBid}
                    className="w-full h-9 justify-center"
                  >
                    Add
                  </ActionButton>
                </div>
              </div>
            </form>

            {/* Bids Matrix Table */}
            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-start text-xs sm:text-sm">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start whitespace-nowrap">Bid #</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">Material / Description</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">Supplier</th>
                    <th className="px-4 py-3 text-end whitespace-nowrap">Qty / Unit</th>
                    <th className="px-4 py-3 text-end whitespace-nowrap">Unit Cost (SAR)</th>
                    <th className="px-4 py-3 text-end whitespace-nowrap">Total Cost (SAR)</th>
                    <th className="px-4 py-3 text-center whitespace-nowrap">Lead Time</th>
                    <th className="px-4 py-3 text-end whitespace-nowrap">Selection</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {bids.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-xs text-slate-500">
                        No supplier quotes recorded yet. Add competing vendor bids above for BUY lines.
                      </td>
                    </tr>
                  ) : (
                    bids.map((bid) => (
                      <tr
                        key={bid.id}
                        className={
                          bid.isSelected ? "bg-emerald-50/50" : "hover:bg-slate-50/70 transition-colors"
                        }
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-600">
                          {bid.code}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{bid.description}</div>
                          {bid.material && (
                            <span className="inline-block mt-0.5 text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                              SKU: {bid.material.code}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                            <Building2 size={12} className="text-slate-400 shrink-0" />
                            {bid.vendor?.name || "—"}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {bid.vendor?.code || ""}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs">
                          {bid.quantity} <span className="text-slate-400">{bid.unit}</span>
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          SAR{" "}
                          {Number(bid.unitCost || 0).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                          })}
                          {bid.isLowestBid && (
                            <span className="block text-[11px] font-semibold text-emerald-700 font-sans">
                              ★ Lowest Cost
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs font-semibold text-brand-purple tabular-nums">
                          SAR{" "}
                          {Number(bid.totalCost || bid.quantity * bid.unitCost).toLocaleString(
                            undefined,
                            { minimumFractionDigits: 2 }
                          )}
                        </td>
                        <td className="px-4 py-3 text-center font-mono text-xs text-slate-600">
                          {bid.leadTimeDays ? `${bid.leadTimeDays}d` : "—"}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          {bid.isSelected ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold text-xs border border-emerald-200">
                              <CheckCircle2 size={13} /> Selected Winner
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSelectWinner(bid.id)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-brand-purple hover:bg-indigo-50 font-semibold text-xs cursor-pointer transition-colors"
                            >
                              Select Winner
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Sourcing Directives Reference Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-brand-purple font-semibold text-xs">
              <Truck size={15} /> Inter-Warehouse Transfers
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              TRANSFER lines price at the source warehouse WAC and verify available stock before quoting.
            </p>
          </div>
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-blue-700 font-semibold text-xs">
              <Users size={15} /> Cost Snapshot Governance
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Quote lines snapshot their cost basis and WAC; drifts above threshold at Sales Order confirm require approval.
            </p>
          </div>
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-700 font-semibold text-xs">
              <Package size={15} /> Back-to-Back Material Supply
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              BUY quantities carry Material SKU &amp; Preferred Vendor into BoQ Quotes → Sales Orders → Back-to-Back POs.
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <Link to={`/rfqs/${id}/transaction`}>
            <button
              type="button"
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Open Existing Quotation Sheet
            </button>
          </Link>

          <ActionButton
            type="button"
            variant="primary"
            loading={saving}
            icon={FileUp}
            onClick={handleStartSourcing}
          >
            Transition to Proposal Prep →
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
