import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import {
  Warehouse as WarehouseIcon, ArrowLeftRight, AlertTriangle,
  ClipboardCheck, Plus, RefreshCw, Package, DollarSign, ShoppingCart, ExternalLink, Download,
  Truck, CheckCircle2, XCircle, RotateCcw
} from "lucide-react";
import { exportCsvSafe } from "../lib/csvExport";
import {
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  FormError,
  FormSuccess,
} from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";

const formatSAR = (n: number | string | null | undefined) => {
  if (typeof n === "string" && n.toLowerCase().includes("restricted")) return "SAR [RESTRICTED]";
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return "SAR [RESTRICTED]";
  return `SAR ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export default function InventoryHubModule() {
  const [activeTab, setActiveTab] = useState<"stock" | "transfers" | "adjustments" | "cycle">("stock");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [selectedWhFilter, setSelectedWhFilter] = useState("");
  const [stockData, setStockData] = useState<any>({ items: [], summary: {} });
  const [transfers, setTransfers] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [cycleCounts, setCycleCounts] = useState<any[]>([]);

  // Transfer Form
  const [trMaterialId, setTrMaterialId] = useState("");
  const [trFromWh, setTrFromWh] = useState("");
  const [trToWh, setTrToWh] = useState("");
  const [trQty, setTrQty] = useState(1);
  const [trBatch, setTrBatch] = useState("");
  const [trStatusFilter, setTrStatusFilter] = useState("ALL");
  const [receiveDrafts, setReceiveDrafts] = useState<Record<string, string>>({});
  const [discrepancyReasons, setDiscrepancyReasons] = useState<Record<string, string>>({});
  const [transferActionBusyId, setTransferActionBusyId] = useState<string | null>(null);

  // Adjustment Form
  const [adjMaterialId, setAdjMaterialId] = useState("");
  const [adjWhId, setAdjWhId] = useState("");
  const [adjType, setAdjType] = useState<"DAMAGED" | "LOST" | "CORRECTION" | "OPENING_BALANCE">("DAMAGED");
  const [adjDelta, setAdjDelta] = useState(-1);
  const [adjReason, setAdjReason] = useState("");

  // New Cycle Count Form
  const [showCycleForm, setShowCycleForm] = useState(false);
  const [ccWhId, setCcWhId] = useState("");
  const [ccMaterialId, setCcMaterialId] = useState("");
  const [ccCountedQty, setCcCountedQty] = useState<number>(0);
  const [ccNotes, setCcNotes] = useState("");
  const [ccSubmitting, setCcSubmitting] = useState(false);

  // New Warehouse Form
  const [showWhForm, setShowWhForm] = useState(false);
  const [whName, setWhName] = useState("");
  const [whLocation, setWhLocation] = useState("");
  const [replenishingId, setReplenishingId] = useState<string | null>(null);

  const generation=React.useRef(0);
  const [readError,setReadError]=useState(false);
  const loadAll = async () => {
    const request=++generation.current;
    setReadError(false);
    setLoading(true);
    try {
      const qs = selectedWhFilter ? `?warehouseId=${encodeURIComponent(selectedWhFilter)}` : "";
      const [whRes, stRes, trRes, adjRes, ccRes] = await Promise.all([
        axios.get("/api/inventory/warehouses").catch(() => ({ data: [] })),
        axios.get(`/api/inventory/stock${qs}`),
        axios.get("/api/inventory/transfers").catch(() => ({ data: [] })),
        axios.get("/api/inventory/adjustments").catch(() => ({ data: [] })),
        axios.get("/api/inventory/cycle-counts").catch(() => ({ data: [] })),
      ]);
      if (request!==generation.current) return;
      if (!Array.isArray(stRes.data?.items) || !stRes.data?.summary) throw new Error('Incomplete stock response');
      setWarehouses(Array.isArray(whRes.data) ? whRes.data : []);
      setStockData(stRes.data || { items: [], summary: {} });
      setTransfers(Array.isArray(trRes.data) ? trRes.data : []);
      setAdjustments(Array.isArray(adjRes.data) ? adjRes.data : []);
      setCycleCounts(Array.isArray(ccRes.data) ? ccRes.data : []);
    } catch {
      if (request===generation.current) {
        setStockData({items:[],summary:{}});
        setReadError(true);
      }
    } finally {
      if (request===generation.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    return ()=>{ generation.current++; };
  }, [selectedWhFilter]);

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/inventory/warehouses", { name: whName, location: whLocation });
      setSuccess(`Warehouse ${res.data.code} (${res.data.name}) created.`);
      setShowWhForm(false);
      setWhName("");
      setWhLocation("");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create warehouse.");
    }
  };

  const makeIdemKey = (prefix: string, id: string) =>
    `${prefix}-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(
        "/api/inventory/transfers",
        {
          materialId: trMaterialId,
          fromWarehouseId: trFromWh,
          toWarehouseId: trToWh,
          quantity: Number(trQty),
          batchNumber: trBatch || undefined,
        },
        { headers: { "Idempotency-Key": makeIdemKey("tr-disp", trMaterialId || "new") } }
      );
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(
        `Transfer ${res.data.code} DISPATCHED (${res.data.quantity} units moved to In-Transit 1310${jvCode ? ` — ${jvCode}` : ""}). Receive at destination warehouse to add on-hand stock.`
      );
      setTrQty(1);
      setTrBatch("");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Stock transfer dispatch failed.");
    }
  };

  const handleReceiveTransfer = async (tr: any) => {
    setError(null);
    setSuccess(null);
    const inTransitQty =
      Number(tr.inTransitItems?.[0]?.inTransitQuantity ?? tr.quantity ?? 0);
    const rawQty = receiveDrafts[tr.id] ?? String(inTransitQty);
    const receivedQty = Number(rawQty);
    if (!Number.isFinite(receivedQty) || receivedQty <= 0) {
      setError("Enter a positive received quantity.");
      return;
    }
    setTransferActionBusyId(tr.id);
    try {
      const res = await axios.post(
        `/api/inventory/transfers/${tr.id}/receive`,
        { lines: [{ materialId: tr.materialId, receivedQuantity: receivedQty }] },
        { headers: { "Idempotency-Key": makeIdemKey("tr-rcv", tr.id) } }
      );
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(
        res.data.status === "IN_TRANSIT_DISCREPANCY"
          ? `Transfer ${res.data.code} partially received (${receivedQty} received, ${res.data.discrepancyQuantity} left in IN_TRANSIT_DISCREPANCY${jvCode ? ` — ${jvCode}` : ""}).`
          : `Transfer ${res.data.code} received in full at ${tr.toWarehouse?.code} (${receivedQty} units, WAC ${formatSAR(res.data.newDestinationWac)}${jvCode ? ` — ${jvCode}` : ""}).`
      );
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to receive stock transfer.");
    } finally {
      setTransferActionBusyId(null);
    }
  };

  const handleCancelTransfer = async (tr: any) => {
    setError(null);
    setSuccess(null);
    setTransferActionBusyId(tr.id);
    try {
      const res = await axios.post(
        `/api/inventory/transfers/${tr.id}/cancel`,
        { reason: "Cancelled prior to destination receipt" },
        { headers: { "Idempotency-Key": makeIdemKey("tr-can", tr.id) } }
      );
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(
        `Transfer ${res.data.code} cancelled — ${tr.quantity} units restored to ${tr.fromWarehouse?.code}${jvCode ? ` (${jvCode})` : ""}.`
      );
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to cancel stock transfer.");
    } finally {
      setTransferActionBusyId(null);
    }
  };

  const handleResolveDiscrepancy = async (tr: any, resolution: "WRITE_OFF" | "REDISPATCH") => {
    setError(null);
    setSuccess(null);
    const reason = (discrepancyReasons[tr.id] || "").trim();
    if (reason.length < 5) {
      setError("Please enter a resolution reason (at least 5 characters) before resolving the discrepancy.");
      return;
    }
    setTransferActionBusyId(tr.id);
    try {
      const res = await axios.post(
        `/api/inventory/transfers/${tr.id}/resolve-discrepancy`,
        { resolution, reason },
        { headers: { "Idempotency-Key": makeIdemKey("tr-disc", tr.id) } }
      );
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(
        resolution === "WRITE_OFF"
          ? `Discrepancy on ${res.data.code} written off to COGS 5010${jvCode ? ` (${jvCode})` : ""}.`
          : `Remaining units on ${res.data.code} re-dispatched back to DISPATCHED for destination receipt.`
      );
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to resolve transfer discrepancy.");
    } finally {
      setTransferActionBusyId(null);
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/inventory/adjustments", {
        materialId: adjMaterialId,
        warehouseId: adjWhId || undefined,
        adjustmentType: adjType,
        quantityDelta: Number(adjDelta),
        reason: adjReason,
      });
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(`Stock Adjustment ${res.data.code} posted (${formatSAR(res.data.totalValue)})${jvCode ? ` — GL Voucher ${jvCode}` : ""}.`);
      setAdjReason("");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to post stock adjustment.");
    }
  };

  const handleCreateCycleCount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!ccWhId || !ccMaterialId) {
      setError("Please select both a Warehouse and an Item SKU for the cycle count.");
      return;
    }
    setCcSubmitting(true);
    try {
      const res = await axios.post("/api/inventory/cycle-counts", {
        warehouseId: ccWhId,
        notes: ccNotes.trim() || undefined,
        items: [{ materialId: ccMaterialId, countedQty: Number(ccCountedQty) }],
      });
      setSuccess(
        `Cycle Count ${res.data.code} created in DRAFT status. Click "Reconcile & Post GL" to post stock and GL variance.`
      );
      setShowCycleForm(false);
      setCcMaterialId("");
      setCcCountedQty(0);
      setCcNotes("");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create cycle count.");
    } finally {
      setCcSubmitting(false);
    }
  };

  const handleReconcileCycleCount = async (id: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/inventory/cycle-counts/${id}/reconcile`);
      setSuccess(`Cycle Count ${res.data.code} reconciled with Inventory & GL.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to reconcile cycle count.");
    }
  };

  const handleQuickReplenish = async (item: any) => {
    setError(null);
    setSuccess(null);
    setReplenishingId(item.id);
    try {
      const res = await axios.post("/api/inventory/replenish", {
        materialId: item.id,
        mode: "PO",
      });
      const createdCode = res.data?.record?.code || "Draft PO";
      const qty = res.data?.recommendedQuantity ?? "";
      setSuccess(`Replenishment Draft PO ${createdCode} created for ${item.name} (Qty: ${qty} ${item.unit || "Units"}). Open Procurement to review & approve.`);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create replenishment Draft PO.");
    } finally {
      setReplenishingId(null);
    }
  };

  const summary = stockData.summary || {};
  const items = stockData.items || [];
  const exceptions = items.filter((it:any)=>it.reservationShortfall>0 || Number(it.ledgerDifference)!==0 || it.inactiveStock);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Operations & Logistics" }, { label: "Multi-Warehouse Inventory & Valuation" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <WarehouseIcon size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Multi-Warehouse Inventory, Transfers &amp; WAC Valuation
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Real-time multi-location availability, inter-warehouse transfers, GL-integrated stock adjustments &amp; cycle counts.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link to="/materials">
            <ActionButton variant="outline" icon={ExternalLink}>Materials Master &amp; Issuance</ActionButton>
          </Link>
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll} disabled={loading}>Refresh</ActionButton>
          <ActionButton variant="primary" icon={Plus} onClick={() => setShowWhForm(!showWhForm)}>Add Warehouse</ActionButton>
        </div>
      </div>

      <FormError message={error} />
      <FormSuccess message={success} />

      {readError && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">Stock balances are unavailable. Refresh before using quantities or valuation.</p>}
      {!readError && !loading && <SummaryCardGrid>
        <SummaryCard title="Active Warehouses" value={warehouses.length} icon={WarehouseIcon} color="blue" />
        <SummaryCard title="Unified Item SKUs" value={summary.totalSkus ?? items.length} icon={Package} color="purple" />
        <SummaryCard
          title="WAC Stock Valuation"
          value={formatSAR(summary.totalValuation || 0)}
          subtitle={
            Number(summary.totalInTransitValuation || 0) > 0
              ? `Includes ${formatSAR(summary.totalInTransitValuation)} in transit (1310)`
              : undefined
          }
          icon={DollarSign}
          color="green"
        />
        <SummaryCard title="Low Stock Alerts" value={summary.lowStockCount ?? 0} icon={AlertTriangle} color="amber" />
      </SummaryCardGrid>}
      {!loading && !readError && exceptions.length>0 && <details className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <summary className="cursor-pointer font-medium">Stock review · {exceptions.length} items</summary>
        <ul className="mt-2 max-h-56 overflow-auto divide-y divide-amber-200">
          {exceptions.map((it:any)=><li key={it.id} className="flex flex-wrap gap-3 py-2">
            <strong>{it.code} · {it.name}</strong>
            {it.reservationShortfall>0 && <span>Reservation shortfall {it.reservationShortfall} {it.unit}</span>}
            {Number(it.ledgerDifference)!==0 && <span>Warehouse total minus item balance {it.ledgerDifference} {it.unit}</span>}
            {it.inactiveStock && <span>Stock unchanged for 90+ days</span>}
          </li>)}
        </ul>
      </details>}

      {showWhForm && (
        <form onSubmit={handleCreateWarehouse} className="bg-white border border-blue-200 rounded-xl p-5 flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Warehouse Name *</label>
            <input required value={whName} onChange={(e) => setWhName(e.target.value)} placeholder="e.g., Riyadh Regional Hub" className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs" />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Location / City</label>
            <input value={whLocation} onChange={(e) => setWhLocation(e.target.value)} placeholder="e.g., Riyadh Industrial Area" className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs" />
          </div>
          <ActionButton variant="primary" type="submit">Create Warehouse</ActionButton>
        </form>
      )}

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto">
        {[
          { id: "stock", label: `Real-Time Stock (${items.length})`, icon: Package },
          { id: "transfers", label: `Warehouse Transfers (${transfers.length})`, icon: ArrowLeftRight },
          { id: "adjustments", label: `Stock Adjustments (${adjustments.length})`, icon: AlertTriangle },
          { id: "cycle", label: `Cycle Counts (${cycleCounts.length})`, icon: ClipboardCheck },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as any)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === t.id ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: REAL-TIME STOCK */}
      {activeTab === "stock" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-slate-600">Filter by Warehouse:</span>
              <select
                value={selectedWhFilter}
                onChange={(e) => setSelectedWhFilter(e.target.value)}
                className="px-3 py-1.5 border border-brand-border rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">All Warehouses (Consolidated)</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name} ({formatSAR(w.totalValuation)})</option>
                ))}
              </select>
            </div>
            <ActionButton
              variant="outline"
              size="sm"
              icon={Download}
              onClick={() => {
                exportCsvSafe(
                  `GCM_Stock_On_Hand_${new Date().toISOString().slice(0, 10)}.csv`,
                  ["SKU", "Item Name", "Unit", "On Hand", "Reserved", "Available", "WAC Unit Cost (SAR)", "Total Valuation (SAR)", "Low Stock"],
                  items.map((it: any) => [
                    it.code || "",
                    it.name || "",
                    it.unit || "Units",
                    it.onHandQty ?? 0,
                    it.reservedQty ?? 0,
                    it.availableQty ?? 0,
                    typeof it.wacUnitCost === "string" ? it.wacUnitCost : Number(it.wacUnitCost || 0).toFixed(2),
                    typeof it.valuation === "string" ? it.valuation : Number(it.valuation || 0).toFixed(2),
                    it.isLowStock ? "YES" : "NO",
                  ])
                );
              }}
            >
              Export Stock CSV
            </ActionButton>
          </div>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-brand-border flex items-center justify-between bg-slate-50/50">
              <span className="text-xs font-bold text-slate-700">Warehouse Transfers Ledger ({transfers.length})</span>
              <ActionButton
                variant="outline"
                size="sm"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Warehouse_Transfers_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Transfer #", "Item Code", "Item Name", "From Warehouse", "To Warehouse", "Quantity", "Date"],
                    transfers.map((tr) => [
                      tr.code || "",
                      tr.material?.code || "",
                      tr.material?.name || "",
                      tr.fromWarehouse?.code || "",
                      tr.toWarehouse?.code || "",
                      tr.quantity ?? 0,
                      formatSafe(tr.createdAt, "yyyy-MM-dd HH:mm"),
                    ])
                  );
                }}
              >
                Export Transfers CSV
              </ActionButton>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-slate-50 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="p-3.5">SKU</th>
                    <th className="p-3.5">Item</th>
                    <th className="p-3.5 text-right">On Hand</th>
                    <th className="p-3.5 text-right">In Transit</th>
                    <th className="p-3.5 text-right">Reserved</th>
                    <th className="p-3.5 text-right">Available</th>
                    <th className="p-3.5 text-right">WAC Unit Cost</th>
                    <th className="p-3.5 text-right">Total Valuation</th>
                    <th className="p-3.5 text-right">Replenishment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {items.slice(0, 60).map((it: any) => (
                    <tr key={it.id} className="hover:bg-slate-50">
                      <td className="p-3.5 font-bold text-brand-purple">
                        <Link to={`/materials/${it.id}`} className="hover:underline">{it.code}</Link>
                      </td>
                      <td className="p-3.5 font-sans font-bold text-slate-800">
                        {it.name}
                        {it.isLowStock && <span className="ml-2 text-[11px] font-bold bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded border border-rose-200">Low Stock</span>}
                      </td>
                      <td className="p-3.5 text-right">{it.onHandQty} {it.unit}</td>
                      <td className="p-3.5 text-right text-indigo-700">
                        {Number(it.inTransitQty || 0) > 0 ? `${it.inTransitQty} ${it.unit}` : "—"}
                      </td>
                      <td className="p-3.5 text-right text-amber-700">{it.reservedQty}</td>
                      <td className="p-3.5 text-right font-bold text-emerald-700">{it.availableQty}</td>
                      <td className="p-3.5 text-right">{formatSAR(it.wacUnitCost)}</td>
                      <td className="p-3.5 text-right font-bold text-slate-900">{formatSAR(it.valuation)}</td>
                      <td className="p-3.5 text-right font-sans">
                        {it.isLowStock ? (
                          <button
                            type="button"
                            disabled={replenishingId === it.id}
                            onClick={() => handleQuickReplenish(it)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50"
                          >
                            <ShoppingCart size={12} />
                            {replenishingId === it.id ? "Drafting..." : "Replenish (PO)"}
                          </button>
                        ) : (
                          <Link
                            to={`/materials/${it.id}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-slate-500 hover:text-brand-purple text-[11px] font-semibold"
                          >
                            Ledger
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TRANSFERS */}
      {activeTab === "transfers" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateTransfer} className="bg-white border border-brand-border rounded-xl p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Item SKU *</label>
              <select required value={trMaterialId} onChange={(e) => setTrMaterialId(e.target.value)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white">
                <option value="">Select Item...</option>
                {items.map((it: any) => <option key={it.id} value={it.id}>{it.code} - {it.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">From Warehouse *</label>
              <select required value={trFromWh} onChange={(e) => setTrFromWh(e.target.value)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white">
                <option value="">Source...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">To Warehouse *</label>
              <select required value={trToWh} onChange={(e) => setTrToWh(e.target.value)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white">
                <option value="">Destination...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Qty *</label>
              <input type="number" min="0.01" step="any" required value={trQty} onChange={(e) => setTrQty(Number(e.target.value))} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-mono" />
            </div>
            <ActionButton variant="primary" icon={Truck} type="submit">Dispatch Transfer</ActionButton>
          </form>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-brand-border flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-slate-700">Warehouse Transfers Ledger ({transfers.length})</span>
                <select
                  value={trStatusFilter}
                  onChange={(e) => setTrStatusFilter(e.target.value)}
                  className="px-2.5 py-1 border border-brand-border rounded-lg text-xs bg-white font-medium"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="DISPATCHED">Dispatched (In Transit)</option>
                  <option value="IN_TRANSIT_DISCREPANCY">In-Transit Discrepancy</option>
                  <option value="RECEIVED">Received</option>
                  <option value="COMPLETED">Completed (Legacy)</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>
              <ActionButton
                variant="outline"
                size="sm"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Warehouse_Transfers_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Transfer #", "Status", "Item Code", "Item Name", "From Warehouse", "To Warehouse", "Dispatched", "Received", "In Transit", "Unit Cost", "Date"],
                    transfers.map((tr) => [
                      tr.code || "",
                      tr.status || "",
                      tr.material?.code || "",
                      tr.material?.name || "",
                      tr.fromWarehouse?.code || "",
                      tr.toWarehouse?.code || "",
                      tr.quantity ?? 0,
                      tr.receivedQuantity ?? 0,
                      tr.inTransitItems?.[0]?.inTransitQuantity ?? 0,
                      typeof tr.unitCost === "string" ? tr.unitCost : Number(tr.unitCost || 0).toFixed(2),
                      formatSafe(tr.createdAt, "yyyy-MM-dd HH:mm"),
                    ])
                  );
                }}
              >
                Export Transfers CSV
              </ActionButton>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="p-3.5">Transfer #</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5">Item</th>
                  <th className="p-3.5">From → To</th>
                  <th className="p-3.5 text-right">Dispatched / Recv</th>
                  <th className="p-3.5 text-right">In Transit</th>
                  <th className="p-3.5">Date</th>
                  <th className="p-3.5 text-right">Two-Step Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers
                  .filter((tr) => trStatusFilter === "ALL" || tr.status === trStatusFilter)
                  .map((tr) => {
                    const remainingInTransit = Number(tr.inTransitItems?.[0]?.inTransitQuantity ?? 0);
                    const draftVal = receiveDrafts[tr.id] ?? String(remainingInTransit || tr.quantity);
                    const busy = transferActionBusyId === tr.id;
                    return (
                      <tr key={tr.id}>
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          <div>{tr.code}</div>
                          {tr.salesOrder?.code && (
                            <div className="text-[10px] text-slate-500 font-normal">SO: {tr.salesOrder.code}</div>
                          )}
                        </td>
                        <td className="p-3.5"><StatusBadge status={tr.status} /></td>
                        <td className="p-3.5 font-bold">{tr.material?.code} — {tr.material?.name}</td>
                        <td className="p-3.5 font-mono">{tr.fromWarehouse?.code} → {tr.toWarehouse?.code}</td>
                        <td className="p-3.5 text-right font-mono font-bold">
                          {tr.quantity} / {tr.status === "COMPLETED" ? tr.quantity : (tr.receivedQuantity ?? 0)}
                        </td>
                        <td className="p-3.5 text-right font-mono text-indigo-700 font-semibold">
                          {remainingInTransit > 0 ? remainingInTransit : "0"}
                        </td>
                        <td className="p-3.5 font-mono text-slate-500">{formatSafe(tr.createdAt, "yyyy-MM-dd HH:mm")}</td>
                        <td className="p-3.5 text-right">
                          {tr.status === "DISPATCHED" && (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <input
                                type="number"
                                min="0.01"
                                max={remainingInTransit || tr.quantity}
                                step="any"
                                value={draftVal}
                                onChange={(e) => setReceiveDrafts((prev) => ({ ...prev, [tr.id]: e.target.value }))}
                                className="w-20 px-2 py-1 border border-brand-border rounded text-xs font-mono text-right"
                                aria-label={`Received quantity for ${tr.code}`}
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleReceiveTransfer(tr)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 size={12} /> Receive
                              </button>
                              {Number(tr.receivedQuantity || 0) === 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleCancelTransfer(tr)}
                                  className="inline-flex items-center gap-1 px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <XCircle size={12} /> Cancel
                                </button>
                              )}
                            </div>
                          )}
                          {tr.status === "IN_TRANSIT_DISCREPANCY" && (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <input
                                type="text"
                                placeholder="Resolution reason..."
                                value={discrepancyReasons[tr.id] || ""}
                                onChange={(e) => setDiscrepancyReasons((prev) => ({ ...prev, [tr.id]: e.target.value }))}
                                className="w-36 px-2 py-1 border border-amber-300 rounded text-xs"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleResolveDiscrepancy(tr, "REDISPATCH")}
                                className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw size={12} /> Re-dispatch
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleResolveDiscrepancy(tr, "WRITE_OFF")}
                                className="inline-flex items-center gap-1 px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Write Off
                              </button>
                            </div>
                          )}
                          {!["DISPATCHED", "IN_TRANSIT_DISCREPANCY"].includes(tr.status) && (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                {transfers.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-400">No inter-warehouse transfers recorded yet.</td></tr>}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ADJUSTMENTS */}
      {activeTab === "adjustments" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateAdjustment} className="bg-white border border-brand-border rounded-xl p-5 grid grid-cols-1 md:grid-cols-7 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Item SKU *</label>
              <select required value={adjMaterialId} onChange={(e) => setAdjMaterialId(e.target.value)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white">
                <option value="">Select Item...</option>
                {items.map((it: any) => <option key={it.id} value={it.id}>{it.code} - {it.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Warehouse</label>
              <select value={adjWhId} onChange={(e) => setAdjWhId(e.target.value)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white">
                <option value="">Default Warehouse</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Type *</label>
              <select value={adjType} onChange={(e) => setAdjType(e.target.value as any)} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-bold bg-white">
                <option value="DAMAGED">DAMAGED (Write-off)</option>
                <option value="LOST">LOST (Shrinkage)</option>
                <option value="CORRECTION">CORRECTION (+/-)</option>
                <option value="OPENING_BALANCE">OPENING_BALANCE (+)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Qty Delta *</label>
              <input type="number" step="any" required value={adjDelta} onChange={(e) => setAdjDelta(Number(e.target.value))} className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Audit Reason *</label>
              <input required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Damaged in transit..." className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs" />
            </div>
            <ActionButton variant="primary" type="submit">Post Adjustment &amp; GL</ActionButton>
          </form>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-brand-border flex items-center justify-between bg-slate-50/50">
              <span className="text-xs font-bold text-slate-700">Warehouse Transfers Ledger ({transfers.length})</span>
              <ActionButton
                variant="outline"
                size="sm"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Warehouse_Transfers_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Transfer #", "Item Code", "Item Name", "From Warehouse", "To Warehouse", "Quantity", "Date"],
                    transfers.map((tr) => [
                      tr.code || "",
                      tr.material?.code || "",
                      tr.material?.name || "",
                      tr.fromWarehouse?.code || "",
                      tr.toWarehouse?.code || "",
                      tr.quantity ?? 0,
                      formatSafe(tr.createdAt, "yyyy-MM-dd HH:mm"),
                    ])
                  );
                }}
              >
                Export Transfers CSV
              </ActionButton>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="p-3.5">Adj #</th>
                  <th className="p-3.5">Item</th>
                  <th className="p-3.5">Warehouse</th>
                  <th className="p-3.5">Type</th>
                  <th className="p-3.5 text-right">Qty Delta</th>
                  <th className="p-3.5 text-right">GL Value Impact</th>
                  <th className="p-3.5">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td className="p-3.5 font-mono font-bold text-brand-purple">{a.code}</td>
                    <td className="p-3.5 font-bold">{a.material?.code} — {a.material?.name}</td>
                    <td className="p-3.5 font-mono text-slate-600">{a.warehouse?.code || "Default"}</td>
                    <td className="p-3.5"><StatusBadge status={a.adjustmentType} /></td>
                    <td className={`p-3.5 text-right font-mono font-bold ${a.quantityDelta < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {a.quantityDelta > 0 ? `+${a.quantityDelta}` : a.quantityDelta}
                    </td>
                    <td className="p-3.5 text-right font-mono font-bold">{formatSAR(a.totalValue)}</td>
                    <td className="p-3.5 text-slate-600">{a.reason}</td>
                  </tr>
                ))}
                {adjustments.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-400">No stock adjustments posted yet.</td></tr>}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CYCLE COUNTS */}
      {activeTab === "cycle" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Record physical warehouse inventory counts and reconcile variances directly against Inventory (1300) &amp; COGS (5010).
            </p>
            <div className="flex items-center gap-2">
              <ActionButton
                variant="outline"
                size="sm"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Cycle_Counts_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Cycle Count #", "Warehouse Code", "Warehouse Name", "Counted Items", "Status", "Notes", "Created At"],
                    cycleCounts.map((cc) => [
                      cc.code || "",
                      cc.warehouse?.code || "",
                      cc.warehouse?.name || "",
                      cc.items?.length || 0,
                      cc.status || "",
                      cc.notes || "",
                      formatSafe(cc.createdAt, "yyyy-MM-dd HH:mm"),
                    ])
                  );
                }}
              >
                Export Cycle Counts CSV
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Plus}
                onClick={() => {
                  setShowCycleForm((prev) => !prev);
                  if (!ccWhId && warehouses.length > 0) {
                    const defWh = warehouses.find((w) => w.isDefault) || warehouses[0];
                    setCcWhId(defWh.id);
                  }
                }}
              >
                {showCycleForm ? "Close Form" : "+ New Cycle Count"}
              </ActionButton>
            </div>
          </div>

          {showCycleForm && (
            <form
              onSubmit={handleCreateCycleCount}
              className="bg-white border border-brand-border rounded-xl p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Warehouse *</label>
                <select
                  required
                  value={ccWhId}
                  onChange={(e) => setCcWhId(e.target.value)}
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white"
                >
                  <option value="">Select Warehouse...</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Item SKU *</label>
                <select
                  required
                  value={ccMaterialId}
                  onChange={(e) => setCcMaterialId(e.target.value)}
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs bg-white"
                >
                  <option value="">Select Item SKU...</option>
                  {items.map((it: any) => (
                    <option key={it.id} value={it.id}>
                      {it.code} - {it.name} (On Hand: {it.onHandQty} {it.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Counted Qty *</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={ccCountedQty}
                  onChange={(e) => setCcCountedQty(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Notes</label>
                <input
                  value={ccNotes}
                  onChange={(e) => setCcNotes(e.target.value)}
                  placeholder="Monthly physical audit..."
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs"
                />
              </div>
              <ActionButton variant="primary" type="submit" disabled={ccSubmitting}>
                {ccSubmitting ? "Saving..." : "Record Count"}
              </ActionButton>
            </form>
          )}

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-brand-border flex items-center justify-between bg-slate-50/50">
              <span className="text-xs font-bold text-slate-700">Warehouse Transfers Ledger ({transfers.length})</span>
              <ActionButton
                variant="outline"
                size="sm"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Warehouse_Transfers_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Transfer #", "Item Code", "Item Name", "From Warehouse", "To Warehouse", "Quantity", "Date"],
                    transfers.map((tr) => [
                      tr.code || "",
                      tr.material?.code || "",
                      tr.material?.name || "",
                      tr.fromWarehouse?.code || "",
                      tr.toWarehouse?.code || "",
                      tr.quantity ?? 0,
                      formatSafe(tr.createdAt, "yyyy-MM-dd HH:mm"),
                    ])
                  );
                }}
              >
                Export Transfers CSV
              </ActionButton>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="p-3.5">Cycle Count #</th>
                  <th className="p-3.5">Warehouse</th>
                  <th className="p-3.5 text-right">Counted Items</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cycleCounts.map((cc) => (
                  <tr key={cc.id}>
                    <td className="p-3.5 font-mono font-bold text-brand-purple">{cc.code}</td>
                    <td className="p-3.5 font-bold">{cc.warehouse?.code} — {cc.warehouse?.name}</td>
                    <td className="p-3.5 text-right font-mono">{cc.items?.length || 0}</td>
                    <td className="p-3.5"><StatusBadge status={cc.status} /></td>
                    <td className="p-3.5 text-right">
                      {cc.status === "DRAFT" && (
                        <button
                          type="button"
                          onClick={() => handleReconcileCycleCount(cc.id)}
                          className="px-3 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-bold hover:bg-emerald-700 cursor-pointer"
                        >
                          Reconcile &amp; Post GL
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {cycleCounts.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">No warehouse cycle counts recorded yet.</td></tr>}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
