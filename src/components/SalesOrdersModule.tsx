import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import axios from "axios";
import {
  ShoppingCart, Truck, Package, Award, Plus, CheckCircle2,
  Receipt, Tag, RefreshCw, AlertCircle, Layers, GitBranch,
  ArrowRightLeft, ShoppingBag, TrendingUp, X
} from "lucide-react";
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

export default function SalesOrdersModule() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<"orders" | "deliveries" | "catalogue" | "commissions">("orders");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // End-to-End Material Supply Trading Chain Drawer State
  const [activeChain, setActiveChain] = useState<any>(null);
  const [chainLoading, setChainLoading] = useState(false);
  const [chainDeliveryMode, setChainDeliveryMode] = useState<"BACK_TO_BACK_SALES" | "DROP_SHIP">("BACK_TO_BACK_SALES");
  const [generatingPo, setGeneratingPo] = useState(false);
  const [transferringKey, setTransferringKey] = useState<string | null>(null);

  const [orders, setOrders] = useState<any[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState<any[]>([]);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [priceLists, setPriceLists] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [commissions, setCommissions] = useState<any>({ summary: [], orders: [] });

  // Create Sales Order Form State
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [selectedContractId, setSelectedContractId] = useState("");
  const [selectedWarehouseId, setSelectedWarehouseId] = useState("");
  const [selectedPriceListId, setSelectedPriceListId] = useState("");
  const [commissionRate, setCommissionRate] = useState(2.5);
  const [orderNotes, setOrderNotes] = useState("");
  const [orderLines, setOrderLines] = useState<Array<{
    materialId: string;
    description: string;
    quantity: number;
    unitPrice: number;
    discountPct: number;
    taxCategoryCode: "S" | "Z" | "E" | "O";
    taxExemptionReasonCode: string;
  }>>([
    { materialId: "", description: "", quantity: 1, unitPrice: 0, discountPct: 0, taxCategoryCode: "S", taxExemptionReasonCode: "" },
  ]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ordRes, dnRes, catRes, plRes, cliRes, whRes, commRes] = await Promise.all([
        axios.get("/api/sales/orders").catch(() => ({ data: [] })),
        axios.get("/api/sales/delivery-notes").catch(() => ({ data: [] })),
        axios.get("/api/sales/catalogue").catch(() => ({ data: [] })),
        axios.get("/api/sales/price-lists").catch(() => ({ data: [] })),
        axios.get("/api/clients?limit=200").catch(() => ({ data: [] })),
        axios.get("/api/inventory/warehouses").catch(() => ({ data: [] })),
        axios.get("/api/sales/commissions").catch(() => ({ data: { summary: [], orders: [] } })),
      ]);
      setOrders(Array.isArray(ordRes.data) ? ordRes.data : []);
      setDeliveryNotes(Array.isArray(dnRes.data) ? dnRes.data : []);
      setCatalogue(Array.isArray(catRes.data) ? catRes.data : []);
      setPriceLists(Array.isArray(plRes.data) ? plRes.data : []);
      const clientList = Array.isArray(cliRes.data) ? cliRes.data : (cliRes.data?.items || cliRes.data?.clients || []);
      setClients(clientList);
      setWarehouses(Array.isArray(whRes.data) ? whRes.data : []);
      setCommissions(commRes.data || { summary: [], orders: [] });
    } finally {
      setLoading(false);
    }
  };

  const loadFulfillmentChain = async (orderId: string) => {
    setChainLoading(true);
    try {
      const res = await axios.get(`/api/sales/orders/${orderId}/fulfillment-chain`);
      setActiveChain(res.data);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load Material Supply Trading Chain.");
    } finally {
      setChainLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const orderIdParam = searchParams.get("orderId");
    const contractIdParam = searchParams.get("contractId");
    if (orderIdParam) {
      setActiveTab("orders");
      loadFulfillmentChain(orderIdParam);
    } else if (contractIdParam) {
      setActiveTab("orders");
      setSelectedContractId(contractIdParam);
      setShowOrderForm(true);
      axios
        .get(`/api/contracts/${contractIdParam}`)
        .then((res) => {
          if (res.data?.clientId) setSelectedClientId(res.data.clientId);
          if (res.data?.code) setOrderNotes(`Linked to Contract ${res.data.code}: ${res.data.title || ""}`);
        })
        .catch(() => {});
    }
  }, []);

  const handleSelectMaterial = (idx: number, matId: string) => {
    const item = catalogue.find((c) => c.id === matId);
    setOrderLines((prev) =>
      prev.map((ln, i) =>
        i === idx
          ? {
              ...ln,
              materialId: matId,
              description: item ? `${item.code} - ${item.name}` : ln.description,
              unitPrice: item ? Number(item.effectiveUnitPrice || item.sellingPrice || item.unitCost || 0) : ln.unitPrice,
              taxCategoryCode: (item?.taxCategoryCode || "S") as "S" | "Z" | "E" | "O",
            }
          : ln
      )
    );
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!selectedClientId) {
      setError("Please select a customer client.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await axios.post("/api/sales/orders", {
        clientId: selectedClientId,
        contractId: selectedContractId || undefined,
        warehouseId: selectedWarehouseId || undefined,
        priceListId: selectedPriceListId || undefined,
        commissionRate: Number(commissionRate || 0),
        notes: orderNotes,
        items: orderLines.map((l) => ({
          materialId: l.materialId || undefined,
          description: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discountPct: Number(l.discountPct || 0),
          taxCategoryCode: l.taxCategoryCode,
          vatRate: l.taxCategoryCode === "S" ? 0.15 : 0,
          taxExemptionReasonCode: l.taxCategoryCode !== "S" ? (l.taxExemptionReasonCode || "VATEX-SA-32") : undefined,
        })),
      });
      setSuccess(`Sales Order ${res.data.code} created successfully (Gross ${formatSAR(res.data.grossTotal)}).`);
      setShowOrderForm(false);
      setOrderLines([{ materialId: "", description: "", quantity: 1, unitPrice: 0, discountPct: 0, taxCategoryCode: "S", taxExemptionReasonCode: "" }]);
      setOrderNotes("");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create Sales Order.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmOrder = async (orderId: string, allowBackToBack = false) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.put(`/api/sales/orders/${orderId}/confirm`, { allowBackToBack });
      const shortageCount = Array.isArray(res.data?.shortages) ? res.data.shortages.length : 0;
      if (allowBackToBack && shortageCount > 0) {
        setSuccess(
          `Sales Order ${res.data.code} confirmed in ${res.data.fulfillmentMode} mode (${shortageCount} line(s) need Back-to-Back PO or Inter-Warehouse Transfer).`
        );
        await loadAll();
        await loadFulfillmentChain(orderId);
      } else {
        setSuccess(`Sales Order ${res.data.code} confirmed and warehouse inventory reserved.`);
        await loadAll();
        if (activeChain?.salesOrder?.id === orderId) await loadFulfillmentChain(orderId);
      }
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to confirm Sales Order.");
    }
  };

  const handleGenerateBackToBackPos = async (orderId: string) => {
    setError(null);
    setSuccess(null);
    setGeneratingPo(true);
    try {
      const res = await axios.post(`/api/sales/orders/${orderId}/generate-back-to-back-pos`, {
        deliveryMode: chainDeliveryMode,
      });
      const codes = (res.data?.createdPos || []).map((p: any) => p.code).join(", ");
      setSuccess(
        `Generated ${res.data?.createdPos?.length || 0} Back-to-Back Draft PO(s) (${codes}) in ${chainDeliveryMode} mode — awaiting Procurement approval.`
      );
      await Promise.all([loadAll(), loadFulfillmentChain(orderId)]);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to generate Back-to-Back Purchase Orders.");
    } finally {
      setGeneratingPo(false);
    }
  };

  const handleSuggestedTransfer = async (
    orderId: string,
    materialId: string,
    suggestion: { fromWarehouseId: string; toWarehouseId: string; suggestedTransferQty: number; fromWarehouseCode: string }
  ) => {
    const key = `${materialId}:${suggestion.fromWarehouseId}`;
    setError(null);
    setSuccess(null);
    setTransferringKey(key);
    try {
      const res = await axios.post("/api/inventory/transfers", {
        salesOrderId: orderId,
        materialId,
        fromWarehouseId: suggestion.fromWarehouseId,
        toWarehouseId: suggestion.toWarehouseId,
        quantity: suggestion.suggestedTransferQty,
      });
      setSuccess(
        `Stock Transfer ${res.data.code} completed (${suggestion.suggestedTransferQty} units moved from ${suggestion.fromWarehouseCode} and auto-reserved).`
      );
      await Promise.all([loadAll(), loadFulfillmentChain(orderId)]);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to execute Inter-Warehouse Transfer.");
    } finally {
      setTransferringKey(null);
    }
  };

  const handleCreateAndDispatchDn = async (orderId: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/sales/delivery-notes", {
        salesOrderId: orderId,
        driverName: "Assigned Fleet Driver",
        autoDispatch: true,
      });
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(`Delivery Note ${res.data.code} dispatched! Stock deducted & COGS posted (${formatSAR(res.data.totalCogs)})${jvCode ? ` — JV ${jvCode}` : ""}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to dispatch Delivery Note.");
    }
  };

  const handleGenerateInvoiceFromOrder = async (orderId: string, partialPercentage = 100) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/sales/orders/${orderId}/generate-invoice`, { partialPercentage });
      setSuccess(`Draft Tax Invoice ${res.data.code} generated from Sales Order (${partialPercentage}%).`);
      navigate(`/finance/invoices/${res.data.id}`);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to generate invoice from Sales Order.");
    }
  };

  const handleGenerateInvoiceFromDn = async (dnId: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/sales/delivery-notes/${dnId}/generate-invoice`, {});
      setSuccess(`Draft Tax Invoice ${res.data.code} generated from Delivery Note.`);
      navigate(`/finance/invoices/${res.data.id}`);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to generate invoice from Delivery Note.");
    }
  };

  const totalOrderValue = orders.reduce((s, o) => s + Number(o.grossTotal || 0), 0);
  const totalCommissions = orders.reduce((s, o) => s + Number(o.commissionAmount || 0), 0);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Commercial & Sales" }, { label: "Sales Orders & Delivery Notes" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shadow-xs">
              <ShoppingCart size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">
                Sales Orders, Delivery Notes &amp; Unified Catalogue
              </h1>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Order-to-Cash fulfillment, stock reservation, COGS GL delivery dispatch, price lists, credit limits &amp; commissions.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll} disabled={loading}>
            Refresh
          </ActionButton>
          <ActionButton variant="primary" icon={Plus} onClick={() => { setActiveTab("orders"); setShowOrderForm(true); }}>
            New Sales Order
          </ActionButton>
        </div>
      </div>

      <FormError message={error} />
      <FormSuccess message={success} />

      <SummaryCardGrid>
        <SummaryCard title="Total Sales Orders" value={orders.length} icon={ShoppingCart} color="purple" />
        <SummaryCard title="Order Book Gross Value" value={formatSAR(totalOrderValue)} icon={Receipt} color="green" />
        <SummaryCard title="Delivery Notes Dispatched" value={deliveryNotes.filter((d) => d.status !== "DRAFT").length} icon={Truck} color="blue" />
        <SummaryCard title="Accrued Sales Commissions" value={formatSAR(totalCommissions)} icon={Award} color="amber" />
      </SummaryCardGrid>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-brand-border pb-3">
        {[
          { id: "orders", label: `Sales Orders (${orders.length})`, icon: ShoppingCart },
          { id: "deliveries", label: `Delivery Notes (${deliveryNotes.length})`, icon: Truck },
          { id: "catalogue", label: `Catalogue & Price Lists (${catalogue.length})`, icon: Package },
          { id: "commissions", label: "Sales Commissions", icon: Award },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as any)}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === t.id
                ? "bg-brand-purple text-white shadow-xs"
                : "bg-white border border-brand-border text-brand-text-secondary hover:bg-slate-50"
            }`}
          >
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* Create Sales Order Form */}
      {showOrderForm && activeTab === "orders" && (
        <form onSubmit={handleCreateOrder} className="bg-white border border-indigo-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">Create New Enterprise Sales Order</h3>
            <button type="button" onClick={() => setShowOrderForm(false)} className="text-xs font-bold text-slate-500 hover:text-slate-800">Cancel</button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Customer *</label>
              <select
                required
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">Select Customer...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.creditLimit > 0 ? `(Credit Limit: ${formatSAR(c.creditLimit)})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Fulfillment Warehouse</label>
              <select
                value={selectedWarehouseId}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
                className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">Default Warehouse</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Price List</label>
              <select
                value={selectedPriceListId}
                onChange={(e) => setSelectedPriceListId(e.target.value)}
                className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">Catalogue Standard</option>
                {priceLists.map((pl) => (
                  <option key={pl.id} value={pl.id}>{pl.code} — {pl.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Sales Commission %</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="50"
                value={commissionRate}
                onChange={(e) => setCommissionRate(Number(e.target.value))}
                className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-mono font-bold"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase">Order Line Items (Unified Catalogue &amp; VAT Categories)</span>
              <button
                type="button"
                onClick={() => setOrderLines([...orderLines, { materialId: "", description: "", quantity: 1, unitPrice: 0, discountPct: 0, taxCategoryCode: "S", taxExemptionReasonCode: "" }])}
                className="text-xs font-bold text-brand-purple hover:underline"
              >
                + Add Line
              </button>
            </div>
            {orderLines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 items-center">
                <select
                  value={ln.materialId}
                  onChange={(e) => handleSelectMaterial(idx, e.target.value)}
                  className="md:col-span-3 px-2.5 py-1.5 border border-brand-border rounded-lg text-xs bg-white"
                >
                  <option value="">Pick Catalogue Item (Optional)</option>
                  {catalogue.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} - {c.name} (Avail: {c.availableQuantity})</option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Line description"
                  value={ln.description}
                  onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, description: e.target.value } : r))}
                  className="md:col-span-3 px-2.5 py-1.5 border border-brand-border rounded-lg text-xs bg-white"
                />
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={ln.quantity}
                  onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, quantity: Number(e.target.value) } : r))}
                  className="md:col-span-1 px-2 py-1.5 border border-brand-border rounded-lg text-xs font-mono bg-white"
                  placeholder="Qty"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={ln.unitPrice}
                  onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, unitPrice: Number(e.target.value) } : r))}
                  className="md:col-span-2 px-2 py-1.5 border border-brand-border rounded-lg text-xs font-mono bg-white"
                  placeholder="Unit Price"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={ln.discountPct}
                  onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, discountPct: Number(e.target.value) } : r))}
                  className="md:col-span-1 px-2 py-1.5 border border-brand-border rounded-lg text-xs font-mono bg-white"
                  placeholder="Disc %"
                />
                <select
                  value={ln.taxCategoryCode}
                  onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, taxCategoryCode: e.target.value as any } : r))}
                  className="md:col-span-2 px-2 py-1.5 border border-brand-border rounded-lg text-xs font-bold bg-white"
                >
                  <option value="S">S — Standard 15%</option>
                  <option value="Z">Z — Zero Rated 0%</option>
                  <option value="E">E — Exempt 0%</option>
                  <option value="O">O — Out of Scope</option>
                </select>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <ActionButton variant="outline" onClick={() => setShowOrderForm(false)}>Cancel</ActionButton>
            <ActionButton variant="primary" type="submit" disabled={submitting}>
              {submitting ? "Creating..." : "Create Sales Order"}
            </ActionButton>
          </div>
        </form>
      )}

      {/* END-TO-END MATERIAL SUPPLY TRADING CHAIN DRAWER */}
      {activeTab === "orders" && (chainLoading || activeChain) && (
        <div className="bg-white rounded-2xl border-2 border-indigo-200 shadow-sm p-6 space-y-5 animate-fade-in">
          {chainLoading && !activeChain ? (
            <div className="py-8 text-center text-xs font-bold text-slate-500">
              Loading end-to-end Material Supply Trading Chain...
            </div>
          ) : activeChain && (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-50 text-brand-purple border border-indigo-100 font-mono text-xs font-black">
                      <GitBranch size={13} /> {activeChain.salesOrder.code}
                    </span>
                    <StatusBadge status={activeChain.salesOrder.status} />
                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      Mode: {activeChain.salesOrder.fulfillmentMode}
                    </span>
                    {activeChain.salesOrder.procurementStatus && activeChain.salesOrder.procurementStatus !== "NONE" && (
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                        Procurement: {activeChain.salesOrder.procurementStatus}
                      </span>
                    )}
                    {activeChain.salesOrder.clientPoNumber && (
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Client PO: {activeChain.salesOrder.clientPoNumber}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-black text-slate-900 mt-1.5">
                    End-to-End Trading Chain &amp; Live Deal Margin — {activeChain.salesOrder.client?.name}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => loadFulfillmentChain(activeChain.salesOrder.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={13} className={chainLoading ? "animate-spin" : ""} /> Refresh Chain
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveChain(null);
                      if (searchParams.has("orderId")) {
                        searchParams.delete("orderId");
                        setSearchParams(searchParams, { replace: true });
                      }
                    }}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                    title="Close Trading Chain Panel"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {/* 8-Stage Pipeline Stepper */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                {(activeChain.stages || []).map((st: any, idx: number) => (
                  <div
                    key={st.key}
                    className={`p-2.5 rounded-xl border text-center ${
                      st.status === "DONE"
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : st.status === "IN_PROGRESS"
                          ? "bg-indigo-50 border-indigo-200 text-indigo-900"
                          : st.status === "PENDING"
                            ? "bg-amber-50 border-amber-200 text-amber-900"
                            : "bg-slate-50 border-slate-200 text-slate-400"
                    }`}
                  >
                    <div className="text-[9px] font-black uppercase tracking-wider">
                      {idx + 1}. {st.label}
                    </div>
                    <div className="text-[10px] font-mono font-bold mt-1 truncate" title={st.ref || st.status}>
                      {st.ref || st.status}
                    </div>
                  </div>
                ))}
              </div>

              {/* Live Deal Economics & Margin Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Order Revenue (Ex-VAT)</div>
                  <div className="text-sm font-mono font-black text-slate-900 mt-1">
                    {formatSAR(activeChain.economics?.orderRevenueExVat)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Invoiced: {formatSAR(activeChain.economics?.invoicedRevenueExVat)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Committed PO / Actual COGS</div>
                  <div className="text-sm font-mono font-black text-slate-900 mt-1">
                    {formatSAR(activeChain.economics?.actualCogsExVat || activeChain.economics?.committedPoCostExVat)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Est. Cost: {formatSAR(activeChain.economics?.estimatedCostExVat)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200">
                  <div className="text-[10px] font-bold uppercase text-indigo-700">Expected Gross Margin</div>
                  <div className="text-sm font-mono font-black text-indigo-950 mt-1">
                    {formatSAR(activeChain.economics?.expectedGrossProfit)}
                  </div>
                  <div className="text-[10px] font-mono font-bold text-indigo-700 mt-0.5">
                    {activeChain.economics?.expectedMarginPct ?? 0}% Quoted GM
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] font-bold uppercase text-emerald-700 flex items-center gap-1">
                    <TrendingUp size={12} /> Realized Gross Profit
                  </div>
                  <div className="text-sm font-mono font-black text-emerald-950 mt-1">
                    {formatSAR(activeChain.economics?.realizedGrossProfit)}
                  </div>
                  <div className="text-[10px] font-mono font-bold text-emerald-700 mt-0.5">
                    {activeChain.economics?.realizedMarginPct ?? 0}% Realized GM
                  </div>
                </div>
              </div>

              {/* Per-Line Fulfillment & Shortage Resolution Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase text-slate-700">
                    Line-by-Line Stock, Inter-Warehouse Transfers &amp; Back-to-Back Procurement
                  </span>
                  {["CONFIRMED", "PARTIALLY_DELIVERED"].includes(activeChain.salesOrder.status) &&
                    (activeChain.lineFulfillment || []).some((l: any) => l.uncoveredShortageQty > 0) && (
                      <div className="flex items-center gap-2">
                        <select
                          value={chainDeliveryMode}
                          onChange={(e) => setChainDeliveryMode(e.target.value as any)}
                          className="px-2.5 py-1 bg-white border border-indigo-300 rounded-lg text-[11px] font-bold text-slate-700"
                        >
                          <option value="BACK_TO_BACK_SALES">Warehouse Cross-Dock (WAC + Auto-Reserve)</option>
                          <option value="DROP_SHIP">Direct Drop-Ship (Supplier → Client)</option>
                        </select>
                        <button
                          type="button"
                          disabled={generatingPo}
                          onClick={() => handleGenerateBackToBackPos(activeChain.salesOrder.id)}
                          className="px-3 py-1.5 rounded-lg bg-brand-purple hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ShoppingBag size={13} />
                          {generatingPo ? "Generating PO(s)..." : "Generate Back-to-Back PO(s)"}
                        </button>
                      </div>
                    )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="p-2.5">Material / Line</th>
                        <th className="p-2.5">Preferred Vendor</th>
                        <th className="p-2.5 text-right">Ordered</th>
                        <th className="p-2.5 text-right">Reserved</th>
                        <th className="p-2.5 text-right">Open PO</th>
                        <th className="p-2.5 text-right">Delivered</th>
                        <th className="p-2.5 text-right">Shortage</th>
                        <th className="p-2.5 text-right">Smart Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(activeChain.lineFulfillment || []).map((ln: any) => (
                        <tr key={ln.salesOrderItemId}>
                          <td className="p-2.5">
                            <div className="font-bold text-slate-900">{ln.description}</div>
                            {ln.materialCode && (
                              <span className="text-[10px] font-mono text-indigo-700">{ln.materialCode}</span>
                            )}
                          </td>
                          <td className="p-2.5 text-slate-600">{ln.preferredVendor?.name || "Auto"}</td>
                          <td className="p-2.5 text-right font-mono font-bold">{ln.orderedQty}</td>
                          <td className="p-2.5 text-right font-mono text-emerald-700 font-bold">{ln.reservedQty}</td>
                          <td className="p-2.5 text-right font-mono text-indigo-700">{ln.openPoQty}</td>
                          <td className="p-2.5 text-right font-mono text-blue-700">{ln.deliveredQty}</td>
                          <td className="p-2.5 text-right font-mono font-black">
                            {ln.uncoveredShortageQty > 0 ? (
                              <span className="text-rose-600">{ln.uncoveredShortageQty}</span>
                            ) : (
                              <span className="text-emerald-600">0</span>
                            )}
                          </td>
                          <td className="p-2.5 text-right">
                            {ln.transferSuggestions?.length > 0 ? (
                              <div className="flex flex-wrap justify-end gap-1">
                                {ln.transferSuggestions.map((sug: any) => {
                                  const key = `${ln.materialId}:${sug.fromWarehouseId}`;
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      disabled={transferringKey === key}
                                      onClick={() => handleSuggestedTransfer(activeChain.salesOrder.id, ln.materialId, sug)}
                                      className="px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <ArrowRightLeft size={11} />
                                      Transfer {sug.suggestedTransferQty} from {sug.fromWarehouseCode}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : ln.uncoveredShortageQty > 0 ? (
                              <span className="text-[10px] font-bold text-amber-700">Needs Back-to-Back PO</span>
                            ) : (
                              <span className="text-[10px] font-bold text-emerald-700">Covered</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Linked Back-to-Back POs Strip */}
              {Array.isArray(activeChain.salesOrder.purchaseOrders) && activeChain.salesOrder.purchaseOrders.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] font-extrabold uppercase text-slate-500">Linked POs:</span>
                  {activeChain.salesOrder.purchaseOrders.map((po: any) => (
                    <Link
                      key={po.id}
                      to={`/procurement/pos/${po.id}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-mono font-bold"
                    >
                      <ShoppingBag size={12} />
                      {po.code} ({po.status} • {po.deliveryMode}) — {formatSAR(po.totalAmount)}
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 1: SALES ORDERS */}
      {activeTab === "orders" && (
        <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-brand-border text-[10px] uppercase font-bold text-slate-600">
                <tr>
                  <th className="p-3.5">Order #</th>
                  <th className="p-3.5">Customer</th>
                  <th className="p-3.5">Warehouse</th>
                  <th className="p-3.5 text-right">Net / VAT / Gross</th>
                  <th className="p-3.5 text-right">Commission</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/80">
                    <td className="p-3.5 font-mono font-bold text-brand-purple">
                      {o.code}
                      <div className="text-[10px] text-slate-400 font-normal">{formatSafe(o.orderDate, "yyyy-MM-dd")}</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {o.rfq && (
                          <Link to={`/rfqs/${o.rfq.id}`} className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100 hover:underline">
                            {o.rfq.code}
                          </Link>
                        )}
                        {o.transaction && (
                          <Link to={`/transactions/${o.transaction.id}`} className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-100 hover:underline">
                            {o.transaction.code}
                          </Link>
                        )}
                        {o.clientPoNumber && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100">
                            PO: {o.clientPoNumber}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 font-bold text-slate-800">{o.client?.name || "—"}</td>
                    <td className="p-3.5 text-slate-600">{o.warehouse?.code || "WH-MAIN"}</td>
                    <td className="p-3.5 text-right font-mono">
                      <div className="font-bold text-slate-900">{formatSAR(o.grossTotal)}</div>
                      <div className="text-[10px] text-slate-500">Net {formatSAR(o.subtotal)} • VAT {formatSAR(o.vatTotal)}</div>
                    </td>
                    <td className="p-3.5 text-right font-mono text-amber-700 font-bold">
                      {formatSAR(o.commissionAmount)} ({o.commissionRate}%)
                    </td>
                    <td className="p-3.5">
                      <StatusBadge status={o.status} />
                      {o.procurementStatus && o.procurementStatus !== "NONE" && (
                        <div className="mt-1">
                          <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            {o.procurementStatus.replace(/_/g, " ")}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => loadFulfillmentChain(o.id)}
                        className="px-2.5 py-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-[11px] font-bold hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                      >
                        Trading Chain
                      </button>
                      {o.status === "DRAFT" && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleConfirmOrder(o.id, false)}
                            className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-[11px] font-bold hover:bg-indigo-700 cursor-pointer"
                          >
                            Confirm (Stock)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmOrder(o.id, true)}
                            className="px-2.5 py-1 bg-amber-600 text-white rounded-lg text-[11px] font-bold hover:bg-amber-700 cursor-pointer"
                          >
                            Confirm (Back-to-Back)
                          </button>
                        </>
                      )}
                      {["CONFIRMED", "PARTIALLY_DELIVERED"].includes(o.status) && (
                        <button
                          type="button"
                          onClick={() => handleCreateAndDispatchDn(o.id)}
                          className="px-2.5 py-1 bg-blue-600 text-white rounded-lg text-[11px] font-bold hover:bg-blue-700 cursor-pointer"
                        >
                          Dispatch Delivery
                        </button>
                      )}
                      {["CONFIRMED", "PARTIALLY_DELIVERED", "DELIVERED"].includes(o.status) && o.invoicedAmount < o.grossTotal - 0.01 && (
                        <button
                          type="button"
                          onClick={() => handleGenerateInvoiceFromOrder(o.id, 100)}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-bold hover:bg-emerald-700 cursor-pointer"
                        >
                          Generate Invoice
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {orders.length === 0 && (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-400">No Sales Orders created yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DELIVERY NOTES */}
      {activeTab === "deliveries" && (
        <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-brand-border text-[10px] uppercase font-bold text-slate-600">
                <tr>
                  <th className="p-3.5">DN Code</th>
                  <th className="p-3.5">Sales Order</th>
                  <th className="p-3.5">Customer</th>
                  <th className="p-3.5">Warehouse</th>
                  <th className="p-3.5 text-right">COGS Posted (GL 5010/1300)</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveryNotes.map((dn) => (
                  <tr key={dn.id} className="hover:bg-slate-50/80">
                    <td className="p-3.5 font-mono font-bold text-brand-purple">{dn.code}</td>
                    <td className="p-3.5 font-mono text-slate-700">{dn.salesOrder?.code || "—"}</td>
                    <td className="p-3.5 font-bold text-slate-800">{dn.client?.name || "—"}</td>
                    <td className="p-3.5 text-slate-600">{dn.warehouse?.code || "WH-MAIN"}</td>
                    <td className="p-3.5 text-right font-mono font-bold text-slate-800">{formatSAR(dn.totalCogs)}</td>
                    <td className="p-3.5"><StatusBadge status={dn.status} /></td>
                    <td className="p-3.5 text-right">
                      {dn.status === "DELIVERED" && (
                        <button
                          type="button"
                          onClick={() => handleGenerateInvoiceFromDn(dn.id)}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-bold hover:bg-emerald-700 cursor-pointer"
                        >
                          Invoice from DN
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {deliveryNotes.length === 0 && (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-400">No Delivery Notes recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: UNIFIED CATALOGUE & PRICE LISTS */}
      {activeTab === "catalogue" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {priceLists.map((pl) => (
              <div key={pl.id} className="bg-white border border-brand-border rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Tag size={14} className="text-brand-purple" />
                    <span className="font-mono font-bold text-xs text-brand-purple">{pl.code}</span>
                    {pl.isDefault && <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded">Default</span>}
                  </div>
                  <div className="text-sm font-bold text-slate-800 mt-1">{pl.name}</div>
                </div>
                <span className="text-xs font-mono font-bold text-slate-500">{pl.items?.length || 0} SKUs</span>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-brand-border text-[10px] uppercase font-bold text-slate-600">
                  <tr>
                    <th className="p-3.5">SKU</th>
                    <th className="p-3.5">Product / Service</th>
                    <th className="p-3.5">Type / Category</th>
                    <th className="p-3.5 text-right">Selling Price</th>
                    <th className="p-3.5 text-center">VAT Cat</th>
                    <th className="p-3.5 text-right">Available / Reserved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalogue.slice(0, 50).map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">{item.code}</td>
                      <td className="p-3.5 font-bold text-slate-800">{item.name}</td>
                      <td className="p-3.5 text-slate-600">{item.itemType} • {item.category}</td>
                      <td className="p-3.5 text-right font-mono font-bold text-emerald-700">{formatSAR(item.effectiveUnitPrice)}</td>
                      <td className="p-3.5 text-center font-mono font-bold">{item.taxCategoryCode} ({Math.round((item.vatRate ?? 0.15) * 100)}%)</td>
                      <td className="p-3.5 text-right font-mono">
                        <span className="font-bold text-slate-900">{item.availableQuantity}</span>
                        <span className="text-slate-400"> / {item.reservedQuantity} rsv</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SALES COMMISSIONS */}
      {activeTab === "commissions" && (
        <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-brand-border text-[10px] uppercase font-bold text-slate-600">
                <tr>
                  <th className="p-3.5">Salesperson</th>
                  <th className="p-3.5 text-right">Confirmed Orders</th>
                  <th className="p-3.5 text-right">Net Sales Volume</th>
                  <th className="p-3.5 text-right">Commission Earned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {(commissions.summary || []).map((row: any) => (
                  <tr key={row.salesperson} className="hover:bg-slate-50">
                    <td className="p-3.5 font-sans font-bold text-slate-900">{row.salesperson}</td>
                    <td className="p-3.5 text-right">{row.orderCount}</td>
                    <td className="p-3.5 text-right">{formatSAR(row.totalSalesNet)}</td>
                    <td className="p-3.5 text-right font-bold text-emerald-700">{formatSAR(row.totalCommission)}</td>
                  </tr>
                ))}
                {(commissions.summary || []).length === 0 && (
                  <tr><td colSpan={4} className="p-8 text-center font-sans text-slate-400">No confirmed sales commissions recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
