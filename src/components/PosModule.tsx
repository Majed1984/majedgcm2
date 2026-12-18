import React, { useState, useEffect, useMemo } from "react";
import axios from "axios";
import {
  ShoppingCart, CreditCard, Banknote, Receipt, RotateCcw,
  Plus, Minus, Trash2, Printer, RefreshCw, ShieldCheck,
  Clock, BarChart2, Search, CheckCircle2, Lock, Unlock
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

interface CartItem {
  materialId: string;
  code: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  taxCategoryCode: string;
  vatRate: number;
  availableQty: number;
}

interface PaymentTender {
  paymentMethod: "CASH" | "CARD" | "MADA" | "BANK_TRANSFER" | "APPLE_PAY";
  amount: number;
  reference: string;
}

export default function PosModule() {
  const [activeTab, setActiveTab] = useState<"register" | "sessions" | "history" | "reports">("register");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<any>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [b2cQueue, setB2cQueue] = useState<any>({ summary: {}, pending: [], rejected: [] });
  const [reports, setReports] = useState<any>({ summary: {}, daily: [], paymentSummary: [], cashierSummary: [] });

  // Register state
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState("Walk-In Customer");
  const [customerPhone, setCustomerPhone] = useState("");
  const [tenders, setTenders] = useState<PaymentTender[]>([{ paymentMethod: "CASH", amount: 0, reference: "" }]);
  const [checkingOut, setCheckingOut] = useState(false);
  const [lastCompletedSale, setLastCompletedSale] = useState<any>(null);

  // Shift open/close form
  const [openWhId, setOpenWhId] = useState("");
  const [openingCash, setOpeningCash] = useState(500);
  const [countedCash, setCountedCash] = useState(0);
  const [showCloseModal, setShowCloseModal] = useState(false);

  // Refund modal state
  const [refundingSale, setRefundingSale] = useState<any | null>(null);
  const [refundReason, setRefundReason] = useState("Customer returned item");
  const [refundMethod, setRefundMethod] = useState<string>("CASH");
  const [refunding, setRefunding] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const endpoints = [
        { key: "activeSession", label: "active cashier session", url: "/api/pos/sessions/active" },
        { key: "sessions", label: "cashier sessions", url: "/api/pos/sessions" },
        { key: "warehouses", label: "warehouses", url: "/api/inventory/warehouses" },
        { key: "catalogue", label: "POS catalogue", url: "/api/sales/catalogue?channel=pos" },
        { key: "sales", label: "sales history", url: "/api/pos/sales" },
        { key: "b2cQueue", label: "ZATCA B2C queue", url: "/api/pos/b2c-queue" },
        { key: "reports", label: "POS daily reports", url: "/api/pos/reports/daily" },
      ];
      const results = await Promise.allSettled(endpoints.map((ep) => axios.get(ep.url)));
      const failedLabels: string[] = [];

      results.forEach((result, idx) => {
        const ep = endpoints[idx];
        if (result.status === "rejected") {
          const status = result.reason?.response?.status;
          // 404 on activeSession simply means no open shift yet
          if (!(ep.key === "activeSession" && status === 404)) {
            failedLabels.push(ep.label);
          }
          return;
        }
        const data = result.value.data;
        if (ep.key === "activeSession") {
          setActiveSession(data || null);
          if (data) setCountedCash(Number(data.expectedCash || 0));
        } else if (ep.key === "sessions") {
          setSessions(Array.isArray(data) ? data : []);
        } else if (ep.key === "warehouses") {
          setWarehouses(Array.isArray(data) ? data : []);
        } else if (ep.key === "catalogue") {
          setCatalogue(Array.isArray(data) ? data : []);
        } else if (ep.key === "sales") {
          setSales(Array.isArray(data) ? data : []);
        } else if (ep.key === "b2cQueue") {
          setB2cQueue(data || { summary: {}, pending: [], rejected: [] });
        } else if (ep.key === "reports") {
          setReports(data || { summary: {}, daily: [], paymentSummary: [], cashierSummary: [] });
        }
      });

      if (failedLabels.length > 0) {
        setError(`Failed to load POS core endpoints (${failedLabels.join(", ")}). Retry to refresh.`);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalogue.slice(0, 36);
    return catalogue
      .filter((p) => `${p.code} ${p.name} ${p.category || ""}`.toLowerCase().includes(q))
      .slice(0, 36);
  }, [catalogue, searchQuery]);

  const cartTotals = useMemo(() => {
    let subtotal = 0;
    let vatTotal = 0;
    for (const item of cart) {
      const lineBefore = item.quantity * item.unitPrice;
      const lineNet = lineBefore * (1 - (item.discountPct || 0) / 100);
      const lineVat = item.taxCategoryCode === "S" ? lineNet * (item.vatRate ?? 0.15) : 0;
      subtotal += lineNet;
      vatTotal += lineVat;
    }
    const grossTotal = Number((subtotal + vatTotal).toFixed(2));
    return {
      subtotal: Number(subtotal.toFixed(2)),
      vatTotal: Number(vatTotal.toFixed(2)),
      grossTotal,
    };
  }, [cart]);

  // Keep single-tender amount synced with grossTotal automatically
  useEffect(() => {
    if (tenders.length === 1) {
      setTenders([{ ...tenders[0], amount: cartTotals.grossTotal }]);
    }
  }, [cartTotals.grossTotal]);

  const totalTendered = useMemo(
    () => Number(tenders.reduce((s, t) => s + (Number(t.amount) || 0), 0).toFixed(2)),
    [tenders]
  );
  const changeDue = Math.max(0, Number((totalTendered - cartTotals.grossTotal).toFixed(2)));

  const addToCart = (prod: any) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.materialId === prod.id);
      if (existing) {
        return prev.map((c) => (c.materialId === prod.id ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          materialId: prod.id,
          code: prod.code,
          description: prod.name,
          quantity: 1,
          unitPrice: Number(prod.effectiveUnitPrice || prod.sellingPrice || prod.unitCost || 0),
          discountPct: 0,
          taxCategoryCode: prod.taxCategoryCode || "S",
          vatRate: prod.taxCategoryCode && prod.taxCategoryCode !== "S" ? 0 : Number(prod.vatRate ?? 0.15),
          availableQty: Number(prod.availableQuantity ?? prod.quantity ?? 0),
        },
      ];
    });
  };

  const handleOpenSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/pos/sessions/open", {
        warehouseId: openWhId || undefined,
        openingCash: Number(openingCash || 0),
      });
      setSuccess(`Cashier session ${res.data.code} opened with ${formatSAR(res.data.openingCash)} cash float.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to open cashier session.");
    }
  };

  const handleCloseSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/pos/sessions/${activeSession.id}/close`, {
        countedCash: Number(countedCash || 0),
      });
      setShowCloseModal(false);
      setSuccess(`Session ${res.data.code} closed! Cash Variance: ${formatSAR(res.data.cashVariance)}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to close session.");
    }
  };

  const handleCheckout = async () => {
    setError(null);
    setSuccess(null);
    if (!activeSession) {
      setError("Open a cashier shift before completing checkout.");
      return;
    }
    if (cart.length === 0) {
      setError("Add at least one item to the POS cart.");
      return;
    }
    if (totalTendered < cartTotals.grossTotal - 0.01) {
      setError(`Payment tendered (${formatSAR(totalTendered)}) is less than Total Due (${formatSAR(cartTotals.grossTotal)}).`);
      return;
    }
    setCheckingOut(true);
    try {
      const res = await axios.post("/api/pos/sales", {
        sessionId: activeSession.id,
        customerName: customerName.trim() || "Walk-In Customer",
        customerPhone: customerPhone.trim() || undefined,
        items: cart.map((c) => ({
          materialId: c.materialId,
          description: c.description,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
          discountPct: c.discountPct,
          taxCategoryCode: c.taxCategoryCode,
          vatRate: c.vatRate,
        })),
        payments: tenders.filter((t) => Number(t.amount) > 0).map((t) => ({
          paymentMethod: t.paymentMethod,
          amount: Number(t.amount),
          reference: t.reference || undefined,
        })),
      });
      setLastCompletedSale(res.data);
      setCart([]);
      setTenders([{ paymentMethod: "CASH", amount: 0, reference: "" }]);
      setSuccess(
        `Sale ${res.data.code} completed! ZATCA Simplified Invoice ${res.data.invoice?.code || ""} (${res.data.zatcaReportingState}), Inventory deducted & GL posted.`
      );
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "POS checkout failed.");
    } finally {
      setCheckingOut(false);
    }
  };

  const handleOpenReceipt = async (saleId: string) => {
    try {
      const res = await axios.get(`/api/pos/sales/${saleId}/receipt`, { responseType: "text" });
      const win = window.open("", "_blank", "width=380,height=680");
      if (win) {
        win.opener = null;
        const frame = win.document.createElement("iframe");
        frame.title = "POS receipt";
        frame.setAttribute("sandbox", "allow-modals");
        frame.style.cssText = "width:100%;height:100vh;border:0";
        frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">${String(res.data)}`;
        const print = win.document.createElement("button");
        print.textContent = "Print receipt";
        print.onclick = () => win.print();
        const style = win.document.createElement("style");
        style.textContent = "@media print { button { display: none } }";
        win.document.head.append(style);
        win.document.body.replaceChildren(print, frame);
        win.focus();
      }
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load printable receipt.");
    }
  };

  const getPrimaryPaymentMethod = (sale: any): string => {
    const payments = Array.isArray(sale?.payments) ? sale.payments : [];
    if (payments.length === 0) return "CASH";
    const sorted = [...payments].sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
    return String(sorted[0]?.paymentMethod || "CASH").toUpperCase();
  };

  const openRefundModal = (sale: any) => {
    setRefundingSale(sale);
    setRefundReason("Customer returned item");
    setRefundMethod(getPrimaryPaymentMethod(sale));
    setError(null);
    setSuccess(null);
  };

  const handleRefundSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundingSale) return;
    if (!refundReason.trim()) {
      setError("Please provide a return / refund reason (ZATCA Credit Note 381).");
      return;
    }
    setRefunding(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/pos/sales/${refundingSale.id}/refund`, {
        reason: refundReason.trim(),
        refundMethod,
      });
      setSuccess(
        `Refunded ${refundingSale.code} via ${refundMethod}! ZATCA Credit Note ${res.data.creditNote?.code} issued, stock restored & contra GL posted.`
      );
      setRefundingSale(null);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Refund failed.");
    } finally {
      setRefunding(false);
    }
  };

  const handleSyncB2cQueue = async () => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/pos/b2c-queue/sync");
      setSuccess(`ZATCA B2C Reporting Queue synced: ${res.data.reportedCount} reported, ${res.data.failedCount} failed.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to sync B2C reporting queue.");
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs">
        <div>
          <PageBreadcrumb items={[{ label: "Commercial & Sales" }, { label: "Point of Sale (POS)" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <ShoppingCart size={18} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Point of Sale (POS) &amp; ZATCA B2C Simplified Billing
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Walk-in retail checkout, split payments, cashier shift reconciliation, instant 80mm QR receipts, returns &amp; live Inventory/GL posting.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeSession ? (
            <button
              type="button"
              onClick={() => setShowCloseModal(true)}
              className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Lock size={14} /> Close Shift ({activeSession.code})
            </button>
          ) : (
            <span className="px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs font-medium">
              No Open Cashier Shift
            </span>
          )}
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll} disabled={loading}>Refresh</ActionButton>
        </div>
      </div>

      {error && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex-1">
            <FormError message={error} />
          </div>
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll} disabled={loading}>
            Retry
          </ActionButton>
        </div>
      )}
      <FormSuccess message={success} />

      {/* Top KPI Cards */}
      <SummaryCardGrid>
        <SummaryCard title="Net POS Sales" value={formatSAR(reports.summary?.netSales || 0)} icon={Banknote} color="green" />
        <SummaryCard title="POS Transactions" value={reports.summary?.totalTransactions ?? sales.length} icon={Receipt} color="purple" />
        <SummaryCard title="Expected Cash in Drawer" value={formatSAR(activeSession?.expectedCash || 0)} icon={CreditCard} color="blue" />
        <SummaryCard
          title="ZATCA B2C Queue"
          value={`${b2cQueue.summary?.reportedCount ?? 0} Reported / ${b2cQueue.summary?.pendingOrRetryCount ?? 0} Queued`}
          icon={ShieldCheck}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
        {[
          { id: "register", label: "POS Checkout Register", icon: ShoppingCart },
          { id: "sessions", label: `Cashier Shifts (${sessions.length})`, icon: Clock },
          { id: "history", label: `Receipts, Refunds & B2C Queue (${sales.length})`, icon: Receipt },
          { id: "reports", label: "Daily & Cashier Reports", icon: BarChart2 },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as any)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === t.id
                ? "bg-white text-brand-purple font-semibold shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* Close Shift Reconciliation Modal */}
      {showCloseModal && activeSession && (
        <form onSubmit={handleCloseSession} className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-amber-950">Close &amp; Reconcile Cashier Shift {activeSession.code}</h3>
            <button type="button" onClick={() => setShowCloseModal(false)} className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer">Cancel</button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="p-3 bg-white rounded-lg border border-amber-200"><span className="font-sans text-slate-500 block">Opening Float</span><b className="font-semibold text-slate-900">{formatSAR(activeSession.openingCash)}</b></div>
            <div className="p-3 bg-white rounded-lg border border-amber-200"><span className="font-sans text-slate-500 block">Cash Sales</span><b className="font-semibold text-slate-900">{formatSAR(activeSession.totalCashSales)}</b></div>
            <div className="p-3 bg-white rounded-lg border border-amber-200"><span className="font-sans text-slate-500 block">Card / Mada Sales</span><b className="font-semibold text-slate-900">{formatSAR(activeSession.totalCardSales)}</b></div>
            <div className="p-3 bg-white rounded-lg border border-amber-200"><span className="font-sans text-slate-500 block">Expected Cash</span><b className="font-semibold text-emerald-700">{formatSAR(activeSession.expectedCash)}</b></div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64">
              <label className="block text-xs font-medium text-slate-700 mb-1">Actual Counted Cash in Drawer (SAR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={countedCash}
                onChange={(e) => setCountedCash(Number(e.target.value))}
                className="w-full h-9 px-3 bg-white border border-amber-300 rounded-lg text-xs sm:text-sm font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
            <div className="text-xs font-mono font-semibold py-2 tabular-nums">
              Variance: <span className={countedCash - activeSession.expectedCash === 0 ? "text-emerald-700" : "text-rose-700"}>
                {formatSAR(countedCash - activeSession.expectedCash)}
              </span>
            </div>
            <ActionButton variant="primary" type="submit">Confirm Close Shift</ActionButton>
          </div>
        </form>
      )}

      {/* TAB 1: POS REGISTER */}
      {activeTab === "register" && (
        !activeSession ? (
          <form onSubmit={handleOpenSession} className="bg-white border border-brand-border rounded-xl p-5 sm:p-6 shadow-xs max-w-xl space-y-4">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <Unlock size={17} className="text-brand-purple" /> Open Cashier Shift to Start Selling
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Store / Warehouse</label>
                <select value={openWhId} onChange={(e) => setOpenWhId(e.target.value)} className="w-full h-10 px-3 border border-brand-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple">
                  <option value="">Default Main Warehouse</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Opening Cash Float (SAR)</label>
                <input type="number" min="0" step="0.01" value={openingCash} onChange={(e) => setOpeningCash(Number(e.target.value))} className="w-full h-10 px-3 border border-brand-border rounded-lg text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple" />
              </div>
            </div>
            <ActionButton variant="primary" type="submit">Open POS Cashier Session</ActionButton>
          </form>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Product Grid (7 cols) */}
            <div className="lg:col-span-7 bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
              <div className="relative">
                <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU, product name, or category..."
                  className="w-full h-9 ps-9 pe-3 border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[540px] overflow-y-auto pe-1">
                {filteredProducts.map((prod) => (
                  <button
                    key={prod.id}
                    type="button"
                    onClick={() => addToCart(prod)}
                    className="p-3 text-start bg-slate-50/80 hover:bg-indigo-50/70 border border-brand-border hover:border-indigo-300 rounded-xl transition-all cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <span className="text-[11px] font-mono font-semibold text-brand-purple block">{prod.code}</span>
                      <span className="text-xs font-semibold text-slate-900 line-clamp-2 mt-0.5">{prod.name}</span>
                    </div>
                    <div className="mt-2 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="font-semibold text-emerald-700">{formatSAR(prod.effectiveUnitPrice)}</span>
                      <span className="text-slate-500">Qty: {prod.availableQuantity}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Cart & Split Payment Checkout (5 cols) */}
            <div className="lg:col-span-5 bg-white border border-brand-border rounded-xl p-5 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-brand-border pb-2.5">
                  <span className="text-sm font-semibold text-slate-900">Active Cart ({cart.length} items)</span>
                  <span className="text-[11px] font-mono text-slate-500">{activeSession.code} • {activeSession.warehouse?.code}</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer Name" className="h-9 px-2.5 border border-brand-border rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple" />
                  <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Mobile (Optional)" className="h-9 px-2.5 border border-brand-border rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple" />
                </div>

                <div className="space-y-2 max-h-[220px] overflow-y-auto">
                  {cart.map((c) => (
                    <div key={c.materialId} className="p-2.5 bg-slate-50/80 rounded-lg border border-brand-border flex items-center justify-between gap-2 text-xs">
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{c.description}</div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">{formatSAR(c.unitPrice)} • VAT {c.taxCategoryCode}</div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => setCart((p) => p.map((x) => x.materialId === c.materialId ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x))} className="p-1 bg-white border border-brand-border rounded-md hover:bg-slate-50 cursor-pointer"><Minus size={11} /></button>
                        <span className="w-6 text-center font-mono font-semibold tabular-nums">{c.quantity}</span>
                        <button type="button" onClick={() => setCart((p) => p.map((x) => x.materialId === c.materialId ? { ...x, quantity: x.quantity + 1 } : x))} className="p-1 bg-white border border-brand-border rounded-md hover:bg-slate-50 cursor-pointer"><Plus size={11} /></button>
                        <button type="button" onClick={() => setCart((p) => p.filter((x) => x.materialId !== c.materialId))} className="p-1 text-rose-600 hover:bg-rose-50 rounded-md ms-1 cursor-pointer"><Trash2 size={12} /></button>
                      </div>
                    </div>
                  ))}
                  {cart.length === 0 && <div className="py-8 text-center text-xs text-slate-400">Click products on the left to add to cart.</div>}
                </div>

                {/* Totals — POS Terminal Display */}
                <div className="p-3.5 bg-slate-900 text-white rounded-xl font-mono text-xs space-y-1.5 tabular-nums">
                  <div className="flex justify-between text-slate-300"><span>Subtotal (Excl. VAT)</span><span>{formatSAR(cartTotals.subtotal)}</span></div>
                  <div className="flex justify-between text-slate-300"><span>KSA VAT (15%)</span><span>{formatSAR(cartTotals.vatTotal)}</span></div>
                  <div className="flex justify-between text-base font-bold text-emerald-400 pt-1.5 border-t border-slate-700"><span>TOTAL DUE</span><span>{formatSAR(cartTotals.grossTotal)}</span></div>
                </div>

                {/* Split Payment Tenders */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Payment Tenders (Split Supported)</span>
                    <button
                      type="button"
                      onClick={() => setTenders([...tenders, { paymentMethod: "MADA", amount: Math.max(0, Number((cartTotals.grossTotal - totalTendered).toFixed(2))), reference: "" }])}
                      className="text-xs font-semibold text-brand-purple hover:text-indigo-700 cursor-pointer"
                    >
                      + Add Split Payment
                    </button>
                  </div>
                  {tenders.map((t, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                      <select
                        value={t.paymentMethod}
                        onChange={(e) => setTenders((p) => p.map((x, i) => i === idx ? { ...x, paymentMethod: e.target.value as any } : x))}
                        className="col-span-5 h-9 px-2 border border-brand-border rounded-lg text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                      >
                        <option value="CASH">Cash (SAR)</option>
                        <option value="MADA">Mada Card</option>
                        <option value="CARD">Credit Card</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="APPLE_PAY">Apple Pay</option>
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={t.amount}
                        onChange={(e) => setTenders((p) => p.map((x, i) => i === idx ? { ...x, amount: Number(e.target.value) } : x))}
                        className="col-span-5 h-9 px-2 border border-brand-border rounded-lg text-xs font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                      />
                      {tenders.length > 1 && (
                        <button type="button" onClick={() => setTenders((p) => p.filter((_, i) => i !== idx))} className="col-span-2 text-rose-600 text-xs font-semibold cursor-pointer">✕</button>
                      )}
                    </div>
                  ))}
                  <div className="flex justify-between text-xs font-mono pt-1 tabular-nums">
                    <span className="text-slate-600">Tendered: <b className="font-semibold text-slate-900">{formatSAR(totalTendered)}</b></span>
                    <span className="text-emerald-700 font-semibold">Change: {formatSAR(changeDue)}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <ActionButton
                  variant="primary"
                  icon={CheckCircle2}
                  onClick={handleCheckout}
                  disabled={checkingOut || cart.length === 0}
                  className="w-full justify-center py-2.5 text-sm bg-emerald-600 hover:bg-emerald-700"
                >
                  {checkingOut ? "Processing Checkout & ZATCA B2C..." : `Complete Sale (${formatSAR(cartTotals.grossTotal)})`}
                </ActionButton>
                {lastCompletedSale && (
                  <button
                    type="button"
                    onClick={() => handleOpenReceipt(lastCompletedSale.id)}
                    className="w-full py-2 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-brand-purple rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Printer size={14} /> Print Last Receipt ({lastCompletedSale.code} — ZATCA QR)
                  </button>
                )}
              </div>
            </div>
          </div>
        )
      )}

      {/* TAB 2: CASHIER SESSIONS */}
      {activeTab === "sessions" && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs sm:text-sm">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">Shift #</th>
                  <th className="px-4 py-3 text-start">Cashier</th>
                  <th className="px-4 py-3 text-start">Warehouse</th>
                  <th className="px-4 py-3 text-end">Opening</th>
                  <th className="px-4 py-3 text-end">Cash / Card Sales</th>
                  <th className="px-4 py-3 text-end">Expected / Counted</th>
                  <th className="px-4 py-3 text-end">Variance</th>
                  <th className="px-4 py-3 text-start">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-700">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3.5 font-semibold text-brand-purple whitespace-nowrap">{s.code}</td>
                    <td className="px-4 py-3.5 font-sans font-semibold text-slate-900">{s.cashierName}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">{s.warehouse?.code}</td>
                    <td className="px-4 py-3.5 text-end whitespace-nowrap">{formatSAR(s.openingCash)}</td>
                    <td className="px-4 py-3.5 text-end whitespace-nowrap">{formatSAR(s.totalCashSales)} / {formatSAR(s.totalCardSales)}</td>
                    <td className="px-4 py-3.5 text-end whitespace-nowrap">{formatSAR(s.expectedCash)} / {s.countedCash !== null ? formatSAR(s.countedCash) : "—"}</td>
                    <td className={`px-4 py-3.5 text-end font-semibold whitespace-nowrap ${s.cashVariance === 0 ? "text-emerald-700" : "text-rose-700"}`}>{formatSAR(s.cashVariance)}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap"><StatusBadge status={s.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: RECEIPTS, REFUNDS & B2C QUEUE */}
      {activeTab === "history" && (
        <div className="space-y-4">
          {refundingSale && (
            <form onSubmit={handleRefundSale} className="bg-rose-50/70 border border-rose-200 rounded-xl p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-rose-950">
                    Process Return &amp; ZATCA Credit Note (381) — {refundingSale.code}
                  </h3>
                  <p className="text-xs text-rose-800 mt-0.5 font-mono tabular-nums">
                    Refund Gross: <b className="font-semibold">{formatSAR(refundingSale.grossTotal)}</b> • Original Tender:{" "}
                    {(refundingSale.payments || [])
                      .map((p: any) => `${p.paymentMethod} ${Number(p.amount).toFixed(2)}`)
                      .join(" + ") || "CASH"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRefundingSale(null)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Refund Method
                  </label>
                  <select
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value)}
                    className="w-full h-9 px-3 bg-white border border-rose-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="CASH">Cash (Deducts Open Drawer Cash)</option>
                    <option value="MADA">Mada Card Reversal (No Drawer Cash Impact)</option>
                    <option value="CARD">Credit Card Reversal (No Drawer Cash Impact)</option>
                    <option value="BANK_TRANSFER">Bank Transfer (No Drawer Cash Impact)</option>
                    <option value="APPLE_PAY">Apple Pay Reversal (No Drawer Cash Impact)</option>
                    <option value="ORIGINAL">Original Tender Breakdown (Split Safe)</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ZATCA BR-KSA-17 Return / Refund Reason *
                  </label>
                  <input
                    required
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="e.g., Customer returned item / Defective unit"
                    className="w-full h-9 px-3 bg-white border border-rose-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <ActionButton type="button" variant="outline" onClick={() => setRefundingSale(null)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="danger" loading={refunding} icon={RotateCcw}>
                  Confirm Refund ({refundMethod})
                </ActionButton>
              </div>
            </form>
          )}

          <div className="bg-indigo-50/50 border border-indigo-200/80 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700">
              <strong className="font-semibold text-indigo-950">ZATCA Simplified B2C (0200000) Reporting Queue:</strong>{" "}
              <span className="font-mono font-semibold text-emerald-700">{b2cQueue.summary?.reportedCount ?? 0} Reported</span> •{" "}
              <span className="font-mono font-semibold text-amber-700">{b2cQueue.summary?.pendingOrRetryCount ?? 0} Queued/Pending</span> •{" "}
              <span className="font-mono font-semibold text-rose-700">{b2cQueue.summary?.rejectedCount ?? 0} Rejected</span>
            </div>
            <ActionButton variant="outline" icon={RefreshCw} onClick={handleSyncB2cQueue}>
              Retry Queued B2C Reports
            </ActionButton>
          </div>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs sm:text-sm">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start">Receipt #</th>
                    <th className="px-4 py-3 text-start">Customer / Cashier</th>
                    <th className="px-4 py-3 text-start">Payments</th>
                    <th className="px-4 py-3 text-end">Gross Total</th>
                    <th className="px-4 py-3 text-start">ZATCA B2C</th>
                    <th className="px-4 py-3 text-start">Status</th>
                    <th className="px-4 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {sales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3.5 font-mono font-semibold text-brand-purple whitespace-nowrap">
                        {s.code}
                        <div className="text-[11px] text-slate-400 font-normal">{formatSafe(s.createdAt, "yyyy-MM-dd HH:mm")}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-900">{s.customerName}</div>
                        <div className="text-[11px] text-slate-500">Cashier: {s.cashierName}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs">
                        {(s.payments || []).map((p: any) => `${p.paymentMethod}: ${Number(p.amount).toFixed(2)}`).join(" + ")}
                      </td>
                      <td className="px-4 py-3.5 text-end font-mono font-semibold tabular-nums whitespace-nowrap">{formatSAR(s.grossTotal)}</td>
                      <td className="px-4 py-3.5 whitespace-nowrap"><StatusBadge status={s.zatcaReportingState} /></td>
                      <td className="px-4 py-3.5 whitespace-nowrap"><StatusBadge status={s.status} /></td>
                      <td className="px-4 py-3.5 text-end whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button type="button" onClick={() => handleOpenReceipt(s.id)} className="px-2.5 py-1 bg-white border border-brand-border hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer transition-colors">
                            <Printer size={12} /> Receipt
                          </button>
                          {s.status === "COMPLETED" && (
                            <button type="button" onClick={() => openRefundModal(s)} className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg text-xs font-medium text-rose-700 inline-flex items-center gap-1 cursor-pointer transition-colors">
                              <RotateCcw size={12} /> Refund
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {sales.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-400">No POS transactions recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DAILY, PAYMENT & CASHIER REPORTS */}
      {activeTab === "reports" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-brand-border bg-slate-50/60">
              <h3 className="text-sm font-semibold text-slate-900">Payment Method Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs sm:text-sm font-mono tabular-nums">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-sans font-semibold text-slate-600">
                  <tr><th className="px-4 py-2.5 text-start">Tender Method</th><th className="px-4 py-2.5 text-end">Count</th><th className="px-4 py-2.5 text-end">Collected</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {(reports.paymentSummary || []).map((pm: any) => (
                    <tr key={pm.method} className="hover:bg-slate-50/70"><td className="px-4 py-3 font-semibold text-slate-900">{pm.method}</td><td className="px-4 py-3 text-end">{pm.count}</td><td className="px-4 py-3 text-end font-semibold text-emerald-700">{formatSAR(pm.totalAmount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-brand-border bg-slate-50/60">
              <h3 className="text-sm font-semibold text-slate-900">Cashier-Wise Performance</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs sm:text-sm font-mono tabular-nums">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-sans font-semibold text-slate-600">
                  <tr><th className="px-4 py-2.5 text-start">Cashier</th><th className="px-4 py-2.5 text-end">Sales</th><th className="px-4 py-2.5 text-end">Refunds</th><th className="px-4 py-2.5 text-end">Net Sales</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {(reports.cashierSummary || []).map((c: any) => (
                    <tr key={c.cashier} className="hover:bg-slate-50/70"><td className="px-4 py-3 font-sans font-semibold text-slate-900">{c.cashier}</td><td className="px-4 py-3 text-end">{formatSAR(c.grossSales)}</td><td className="px-4 py-3 text-end text-rose-700">{formatSAR(c.refunds)}</td><td className="px-4 py-3 text-end font-semibold text-emerald-700">{formatSAR(c.netSales)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
