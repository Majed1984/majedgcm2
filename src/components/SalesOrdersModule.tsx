import React, { useState, useEffect, useMemo } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import axios from "axios";
import {
  ShoppingCart, Truck, Package, Award, Plus, CheckCircle2,
  Receipt, Tag, RefreshCw, AlertCircle, Layers, GitBranch,
  ArrowRightLeft, ShoppingBag, TrendingUp, X, Trash2, RotateCcw
} from "lucide-react";
import {
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  FormError,
  FormSuccess,
  SearchFilterBar,
  Pagination,
  ConfirmModal
} from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";
import { useLanguage } from "../lib/i18n";
import TradingPipelineTab from "./sales/TradingPipelineTab";

const formatSAR = (n: number | string | null | undefined) => {
  if (typeof n === "string" && n.toLowerCase().includes("restricted")) return "SAR [RESTRICTED]";
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return "SAR [RESTRICTED]";
  return `SAR ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export default function SalesOrdersModule() {
  const { isRtl } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<"orders" | "deliveries" | "returns" | "pipeline" | "catalogue" | "commissions">("orders");
  const [pipelineOrderId, setPipelineOrderId] = useState<string>("");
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
  const [salesReturns, setSalesReturns] = useState<any[]>([]);
  const [returnDnId, setReturnDnId] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [returnLines, setReturnLines] = useState<Array<{ deliveryNoteItemId: string; description: string; maxQty: number; quantity: number; condition: "RESELLABLE" | "DAMAGED" }>>([]);
  const [returnBusy, setReturnBusy] = useState(false);
  const [catalogue, setCatalogue] = useState<any[]>([]);
  const [priceLists, setPriceLists] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [commissions, setCommissions] = useState<any>({ summary: [], orders: [] });

  // Search, Filter & Pagination States across Tabs
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL");
  const [orderPage, setOrderPage] = useState(1);

  const [dnSearch, setDnSearch] = useState("");
  const [dnStatusFilter, setDnStatusFilter] = useState("ALL");
  const [dnPage, setDnPage] = useState(1);

  const [catSearch, setCatSearch] = useState("");
  const [catTypeFilter, setCatTypeFilter] = useState("ALL");
  const [catPage, setCatPage] = useState(1);

  const [commSearch, setCommSearch] = useState("");
  const [commPage, setCommPage] = useState(1);
  const tabPageSize = 15;
  const catPageSize = 50;

  // ConfirmModal state for Order Confirmation
  const [pendingConfirmOrder, setPendingConfirmOrder] = useState<{ id: string; code: string; allowBackToBack: boolean } | null>(null);
  const [confirmModalBusy, setConfirmModalBusy] = useState(false);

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
      const [ordRes, dnRes, srRes, catRes, plRes, cliRes, whRes, commRes] = await Promise.all([
        axios.get("/api/sales/orders").catch(() => ({ data: [] })),
        axios.get("/api/sales/delivery-notes").catch(() => ({ data: [] })),
        axios.get("/api/sales/returns").catch(() => ({ data: [] })),
        axios.get("/api/sales/catalogue").catch(() => ({ data: [] })),
        axios.get("/api/sales/price-lists").catch(() => ({ data: [] })),
        axios.get("/api/clients?limit=200").catch(() => ({ data: [] })),
        axios.get("/api/inventory/warehouses").catch(() => ({ data: [] })),
        axios.get("/api/sales/commissions").catch(() => ({ data: { summary: [], orders: [] } })),
      ]);
      setOrders(Array.isArray(ordRes.data) ? ordRes.data : []);
      setDeliveryNotes(Array.isArray(dnRes.data) ? dnRes.data : []);
      setSalesReturns(Array.isArray(srRes.data) ? srRes.data : []);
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

  const handleSelectReturnDn = (dnId: string) => {
    setReturnDnId(dnId);
    const dn = deliveryNotes.find((d) => d.id === dnId);
    if (!dn || !Array.isArray(dn.items)) {
      setReturnLines([]);
      return;
    }
    setReturnLines(
      dn.items.map((it: any) => ({
        deliveryNoteItemId: it.id,
        description: it.description,
        maxQty: Number(it.quantity || 0),
        quantity: 0,
        condition: "RESELLABLE" as const,
      }))
    );
  };

  const handleCreateSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const chosen = returnLines.filter((l) => l.quantity > 0);
    if (!returnDnId || chosen.length === 0 || !returnReason.trim()) {
      setError("Select a delivered note, enter a reason, and specify positive return quantities.");
      return;
    }
    setReturnBusy(true);
    try {
      const res = await axios.post("/api/sales/returns", {
        deliveryNoteId: returnDnId,
        reason: returnReason.trim(),
        items: chosen.map((l) => ({
          deliveryNoteItemId: l.deliveryNoteItemId,
          quantity: Number(l.quantity),
          condition: l.condition,
        })),
      });
      setSuccess(`Sales Return ${res.data?.code || ""} submitted for Finance approval.`);
      setReturnDnId("");
      setReturnReason("");
      setReturnLines([]);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to submit sales return.");
    } finally {
      setReturnBusy(false);
    }
  };

  const handleApproveSalesReturn = async (srId: string, srCode: string) => {
    setError(null);
    setSuccess(null);
    setReturnBusy(true);
    try {
      const res = await axios.post(
        `/api/sales/returns/${srId}/approve`,
        {},
        { headers: { "Idempotency-Key": `sr-approve-${srId}-${Date.now()}` } }
      );
      const cnCode = res.data?.creditNote?.code ? ` & ZATCA Credit Note ${res.data.creditNote.code}` : "";
      setSuccess(`Sales Return ${srCode} approved${cnCode}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to approve sales return.");
    } finally {
      setReturnBusy(false);
    }
  };

  const handleRejectSalesReturn = async (srId: string, srCode: string) => {
    setError(null);
    setSuccess(null);
    setReturnBusy(true);
    try {
      await axios.post(`/api/sales/returns/${srId}/reject`, {
        reason: "Rejected during Finance review",
      });
      setSuccess(`Sales Return ${srCode} rejected.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to reject sales return.");
    } finally {
      setReturnBusy(false);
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

  const orderIdParam = searchParams.get("orderId");
  const contractIdParam = searchParams.get("contractId");

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (orderIdParam && tabParam === "pipeline") {
      setActiveTab("pipeline");
      setPipelineOrderId(orderIdParam);
    } else if (orderIdParam) {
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
  }, [orderIdParam, contractIdParam]);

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
    suggestion: { fromWarehouseId: string; toWarehouseId: string; suggestedTransferQty: number; fromWarehouseCode: string },
    salesOrderItemId?: string
  ) => {
    const key = `${materialId}:${suggestion.fromWarehouseId}`;
    setError(null);
    setSuccess(null);
    setTransferringKey(key);
    try {
      const res = await axios.post("/api/inventory/transfers", {
        salesOrderId: orderId,
        ...(salesOrderItemId ? { salesOrderItemId } : {}),
        materialId,
        fromWarehouseId: suggestion.fromWarehouseId,
        toWarehouseId: suggestion.toWarehouseId,
        quantity: suggestion.suggestedTransferQty,
      });
      setSuccess(
        `Stock Transfer ${res.data.code} DISPATCHED (${suggestion.suggestedTransferQty} units in transit from ${suggestion.fromWarehouseCode}). Stock will auto-reserve for this order once received at the destination warehouse.`
      );
      await Promise.all([loadAll(), loadFulfillmentChain(orderId)]);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to dispatch Inter-Warehouse Transfer.");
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

  const handleDownloadPdf = async (url: string, filename: string) => {
    try {
      const res = await axios.get(url, { responseType: "blob" });
      const blobUrl = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch (e: any) {
      setError(e.response?.data?.error || "Failed to download PDF document.");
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

  // Live Net / VAT / Gross Order Form Totals
  const orderFormTotals = useMemo(() => {
    let net = 0;
    let vat = 0;
    for (const ln of orderLines) {
      const qty = Math.max(0, Number(ln.quantity || 0));
      const price = Math.max(0, Number(ln.unitPrice || 0));
      const disc = Math.min(100, Math.max(0, Number(ln.discountPct || 0)));
      const lineNet = qty * price * (1 - disc / 100);
      const lineVat = ln.taxCategoryCode === "S" ? lineNet * 0.15 : 0;
      net += lineNet;
      vat += lineVat;
    }
    return { net, vat, gross: net + vat };
  }, [orderLines]);

  // Filtered & Paginated Orders
  const filteredOrders = useMemo(() => {
    const q = orderSearch.toLowerCase().trim();
    return orders.filter((o) => {
      const matchesStatus = orderStatusFilter === "ALL" || o.status === orderStatusFilter;
      const matchesSearch =
        !q ||
        (o.code || "").toLowerCase().includes(q) ||
        (o.client?.name || "").toLowerCase().includes(q) ||
        (o.clientPoNumber || "").toLowerCase().includes(q) ||
        (o.rfq?.code || "").toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const paginatedOrders = useMemo(() => {
    const start = (orderPage - 1) * tabPageSize;
    return filteredOrders.slice(start, start + tabPageSize);
  }, [filteredOrders, orderPage]);

  // Filtered & Paginated Delivery Notes
  const filteredDns = useMemo(() => {
    const q = dnSearch.toLowerCase().trim();
    return deliveryNotes.filter((dn) => {
      const matchesStatus = dnStatusFilter === "ALL" || dn.status === dnStatusFilter;
      const matchesSearch =
        !q ||
        (dn.code || "").toLowerCase().includes(q) ||
        (dn.salesOrder?.code || "").toLowerCase().includes(q) ||
        (dn.client?.name || "").toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [deliveryNotes, dnSearch, dnStatusFilter]);

  const paginatedDns = useMemo(() => {
    const start = (dnPage - 1) * tabPageSize;
    return filteredDns.slice(start, start + tabPageSize);
  }, [filteredDns, dnPage]);

  // Filtered & Paginated Catalogue
  const filteredCatalogue = useMemo(() => {
    const q = catSearch.toLowerCase().trim();
    return catalogue.filter((item) => {
      const matchesType = catTypeFilter === "ALL" || (item.itemType || "").toUpperCase() === catTypeFilter;
      const matchesSearch =
        !q ||
        (item.code || "").toLowerCase().includes(q) ||
        (item.name || "").toLowerCase().includes(q) ||
        (item.category || "").toLowerCase().includes(q);
      return matchesType && matchesSearch;
    });
  }, [catalogue, catSearch, catTypeFilter]);

  const paginatedCatalogue = useMemo(() => {
    const start = (catPage - 1) * catPageSize;
    return filteredCatalogue.slice(start, start + catPageSize);
  }, [filteredCatalogue, catPage]);

  // Filtered & Paginated Commissions
  const filteredCommissions = useMemo(() => {
    const q = commSearch.toLowerCase().trim();
    const list = commissions.summary || [];
    return list.filter((row: any) => !q || (row.salesperson || "").toLowerCase().includes(q));
  }, [commissions.summary, commSearch]);

  const paginatedCommissions = useMemo(() => {
    const start = (commPage - 1) * tabPageSize;
    return filteredCommissions.slice(start, start + tabPageSize);
  }, [filteredCommissions, commPage]);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: isRtl ? "التجارة والمبيعات" : "Commercial & Sales" },
            { label: isRtl ? "أوامر البيع وإشعارات التسليم" : "Sales Orders & Delivery Notes" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <ShoppingCart size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isRtl ? "أوامر البيع وإشعارات التسليم والكتالوج الموحد" : "Sales Orders, Delivery Notes & Unified Catalogue"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isRtl
                  ? "تنفيذ دورة الطلب حتى التحصيل، حجز المخزون، ترحيل تكلفة المبيعات، قوائم الأسعار، الحدود الائتمانية والعمولات."
                  : "Order-to-Cash fulfillment, stock reservation, COGS GL delivery dispatch, price lists, credit limits & commissions."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll} disabled={loading}>
            {isRtl ? "تحديث" : "Refresh"}
          </ActionButton>
          <ActionButton variant="primary" icon={Plus} onClick={() => { setActiveTab("orders"); setShowOrderForm(true); }}>
            {isRtl ? "أمر بيع جديد" : "New Sales Order"}
          </ActionButton>
        </div>
      </div>

      <FormError message={error} />
      <FormSuccess message={success} />

      <SummaryCardGrid>
        <SummaryCard title={isRtl ? "إجمالي أوامر البيع" : "Total Sales Orders"} value={orders.length} icon={ShoppingCart} color="purple" />
        <SummaryCard title={isRtl ? "إجمالي قيمة سجل الأوامر" : "Order Book Gross Value"} value={formatSAR(totalOrderValue)} icon={Receipt} color="green" />
        <SummaryCard title={isRtl ? "إشعارات التسليم المرسلة" : "Delivery Notes Dispatched"} value={deliveryNotes.filter((d) => d.status !== "DRAFT").length} icon={Truck} color="blue" />
        <SummaryCard title={isRtl ? "عمولات المبيعات المستحقة" : "Accrued Sales Commissions"} value={formatSAR(totalCommissions)} icon={Award} color="amber" />
      </SummaryCardGrid>

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
        {[
          { id: "orders", label: isRtl ? `أوامر البيع (${orders.length})` : `Sales Orders (${orders.length})`, icon: ShoppingCart },
          { id: "pipeline", label: isRtl ? "مسار التداول (14)" : "Trading Pipeline", icon: GitBranch },
          { id: "deliveries", label: isRtl ? `إشعارات التسليم (${deliveryNotes.length})` : `Delivery Notes (${deliveryNotes.length})`, icon: Truck },
          { id: "returns", label: isRtl ? `مرتجعات العملاء (${salesReturns.length})` : `Customer Returns (${salesReturns.length})`, icon: RotateCcw },
          { id: "catalogue", label: isRtl ? `الكتالوج وقوائم الأسعار (${catalogue.length})` : `Catalogue & Price Lists (${catalogue.length})`, icon: Package },
          { id: "commissions", label: isRtl ? "عمولات المبيعات" : "Sales Commissions", icon: Award },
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

      {/* Create Sales Order Form */}
      {showOrderForm && activeTab === "orders" && (
        <form onSubmit={handleCreateOrder} className="bg-white border border-indigo-200/80 rounded-xl p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <h3 className="text-sm font-semibold text-slate-900">Create New Enterprise Sales Order</h3>
            <button type="button" onClick={() => setShowOrderForm(false)} className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer">Cancel</button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer *</label>
              <select
                required
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                className="w-full h-9 px-3 border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Fulfillment Warehouse</label>
              <select
                value={selectedWarehouseId}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
                className="w-full h-9 px-3 border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              >
                <option value="">Default Warehouse</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Price List</label>
              <select
                value={selectedPriceListId}
                onChange={(e) => setSelectedPriceListId(e.target.value)}
                className="w-full h-9 px-3 border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              >
                <option value="">Catalogue Standard</option>
                {priceLists.map((pl) => (
                  <option key={pl.id} value={pl.id}>{pl.code} — {pl.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Sales Commission %</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="50"
                value={commissionRate}
                onChange={(e) => setCommissionRate(Number(e.target.value))}
                className="w-full h-9 px-3 border border-brand-border rounded-lg text-xs sm:text-sm font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Order Line Items (Unified Catalogue &amp; VAT Categories)</span>
              <button
                type="button"
                onClick={() => setOrderLines([...orderLines, { materialId: "", description: "", quantity: 1, unitPrice: 0, discountPct: 0, taxCategoryCode: "S", taxExemptionReasonCode: "" }])}
                className="text-xs font-semibold text-brand-purple hover:text-indigo-700 cursor-pointer"
              >
                + Add Line
              </button>
            </div>
            <div className="hidden md:grid md:grid-cols-12 gap-2 px-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              <div className="md:col-span-3">Catalogue SKU</div>
              <div className="md:col-span-2">Description</div>
              <div className="md:col-span-1">Qty</div>
              <div className="md:col-span-2">Unit Price (SAR)</div>
              <div className="md:col-span-1">Disc %</div>
              <div className="md:col-span-2">VAT Category</div>
              <div className="md:col-span-1 text-end">Line / Del</div>
            </div>
            {orderLines.map((ln, idx) => {
              const lineNet =
                Math.max(0, Number(ln.quantity || 0)) *
                Math.max(0, Number(ln.unitPrice || 0)) *
                (1 - Math.min(100, Math.max(0, Number(ln.discountPct || 0))) / 100);
              return (
              <div key={idx} className="p-3 bg-slate-50/80 rounded-xl border border-brand-border space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <select
                    required value={ln.materialId}
                    onChange={(e) => handleSelectMaterial(idx, e.target.value)}
                    className="md:col-span-3 h-9 px-2.5 border border-brand-border rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="">Choose product or service</option>
                    {catalogue.map((c) => (
                      <option key={c.id} value={c.id}>{c.code} - {c.name} (Avail: {c.availableQuantity})</option>
                    ))}
                  </select>
                  <input
                    required
                    placeholder="Line description"
                    value={ln.description}
                    onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, description: e.target.value } : r))}
                    className="md:col-span-2 h-9 px-2.5 border border-brand-border rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={ln.quantity}
                    onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, quantity: Number(e.target.value) } : r))}
                    className="md:col-span-1 h-9 px-2 border border-brand-border rounded-lg text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                    placeholder="Qty"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ln.unitPrice}
                    onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, unitPrice: Number(e.target.value) } : r))}
                    className="md:col-span-2 h-9 px-2 border border-brand-border rounded-lg text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                    placeholder="Unit Price"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={ln.discountPct}
                    onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, discountPct: Number(e.target.value) } : r))}
                    className="md:col-span-1 h-9 px-2 border border-brand-border rounded-lg text-xs font-mono bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                    placeholder="Disc %"
                  />
                  <select
                    value={ln.taxCategoryCode}
                    onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, taxCategoryCode: e.target.value as any } : r))}
                    className="md:col-span-2 h-9 px-2 border border-brand-border rounded-lg text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="S">S — Standard 15%</option>
                    <option value="Z">Z — Zero Rated 0%</option>
                    <option value="E">E — Exempt 0%</option>
                    <option value="O">O — Out of Scope</option>
                  </select>
                  <div className="md:col-span-1 flex items-center justify-end gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
                      {lineNet.toFixed(0)}
                    </span>
                    <button
                      type="button"
                      disabled={orderLines.length <= 1}
                      onClick={() => setOrderLines((p) => p.filter((_, i) => i !== idx))}
                      title="Remove Line"
                      className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer rounded-md"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                {ln.taxCategoryCode !== "S" && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1 border-t border-slate-200/70">
                    <label className="text-[11px] font-semibold text-amber-800 whitespace-nowrap">
                      ZATCA Tax Exemption Reason Code ({ln.taxCategoryCode}):
                    </label>
                    <input
                      type="text"
                      value={ln.taxExemptionReasonCode}
                      onChange={(e) => setOrderLines((p) => p.map((r, i) => i === idx ? { ...r, taxExemptionReasonCode: e.target.value } : r))}
                      placeholder="e.g. VATEX-SA-32 (Exports / Exempt supply)"
                      className="flex-1 h-8 px-2.5 border border-amber-200 rounded-lg text-xs font-mono bg-white focus:outline-none focus:border-brand-purple"
                    />
                  </div>
                )}
              </div>
            );
            })}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-brand-border">
            <div className="flex flex-wrap items-center gap-4 text-xs bg-slate-50 px-4 py-2.5 rounded-xl border border-brand-border">
              <div>
                <span className="text-slate-500">Net Subtotal:</span>{" "}
                <strong className="font-mono text-slate-900 tabular-nums">{formatSAR(orderFormTotals.net)}</strong>
              </div>
              <div>
                <span className="text-slate-500">VAT (15%):</span>{" "}
                <strong className="font-mono text-slate-900 tabular-nums">{formatSAR(orderFormTotals.vat)}</strong>
              </div>
              <div>
                <span className="text-slate-600 font-semibold">Gross Total:</span>{" "}
                <strong className="font-mono text-brand-purple text-sm tabular-nums">{formatSAR(orderFormTotals.gross)}</strong>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <ActionButton variant="outline" onClick={() => setShowOrderForm(false)}>Cancel</ActionButton>
              <ActionButton variant="primary" type="submit" disabled={submitting}>
                {submitting ? "Creating..." : "Create Sales Order"}
              </ActionButton>
            </div>
          </div>
        </form>
      )}

      {/* END-TO-END MATERIAL SUPPLY TRADING CHAIN DRAWER */}
      {activeTab === "orders" && (chainLoading || activeChain) && (
        <div className="bg-white rounded-xl border border-indigo-200 shadow-xs p-5 sm:p-6 space-y-5 animate-fade-in">
          {chainLoading && !activeChain ? (
            <div className="py-8 text-center text-xs font-medium text-slate-500">
              Loading end-to-end Material Supply Trading Chain...
            </div>
          ) : activeChain && (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-brand-border pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-50 text-brand-purple border border-indigo-100 font-mono text-xs font-semibold">
                      <GitBranch size={13} /> {activeChain.salesOrder.code}
                    </span>
                    <StatusBadge status={activeChain.salesOrder.status} />
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                      Mode: {activeChain.salesOrder.fulfillmentMode}
                    </span>
                    {activeChain.salesOrder.procurementStatus && activeChain.salesOrder.procurementStatus !== "NONE" && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                        Procurement: {activeChain.salesOrder.procurementStatus}
                      </span>
                    )}
                    {activeChain.salesOrder.clientPoNumber && (
                      <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Client PO: {activeChain.salesOrder.clientPoNumber}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1.5">
                    End-to-End Trading Chain &amp; Live Deal Margin — {activeChain.salesOrder.client?.name}
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => loadFulfillmentChain(activeChain.salesOrder.id)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-brand-border hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
                    className={`p-2.5 rounded-lg border text-center ${
                      st.status === "DONE"
                        ? "bg-emerald-50/80 border-emerald-200 text-emerald-900"
                        : st.status === "IN_PROGRESS"
                          ? "bg-indigo-50/80 border-indigo-200 text-indigo-900"
                          : st.status === "PENDING"
                            ? "bg-amber-50/80 border-amber-200 text-amber-900"
                            : "bg-slate-50 border-slate-200 text-slate-400"
                    }`}
                  >
                    <div className="text-[11px] font-semibold">
                      {idx + 1}. {st.label}
                    </div>
                    <div className="text-[11px] font-mono font-medium mt-1 truncate" title={st.ref || st.status}>
                      {st.ref || st.status}
                    </div>
                  </div>
                ))}
              </div>

              {/* Live Deal Economics & Margin Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50/80 border border-brand-border">
                  <div className="text-xs font-medium text-slate-500">Order Revenue (Ex-VAT)</div>
                  <div className="text-sm font-mono font-semibold text-slate-900 mt-1 tabular-nums">
                    {formatSAR(activeChain.economics?.orderRevenueExVat)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    Invoiced: {formatSAR(activeChain.economics?.invoicedRevenueExVat)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50/80 border border-brand-border">
                  <div className="text-xs font-medium text-slate-500">Committed PO / Actual COGS</div>
                  <div className="text-sm font-mono font-semibold text-slate-900 mt-1 tabular-nums">
                    {formatSAR(activeChain.economics?.actualCogsExVat || activeChain.economics?.committedPoCostExVat)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    Est. Cost: {formatSAR(activeChain.economics?.estimatedCostExVat)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-200/80">
                  <div className="text-xs font-medium text-indigo-700">Expected Gross Margin</div>
                  <div className="text-sm font-mono font-semibold text-indigo-950 mt-1 tabular-nums">
                    {formatSAR(activeChain.economics?.expectedGrossProfit)}
                  </div>
                  <div className="text-[11px] font-mono font-medium text-indigo-700 mt-0.5 tabular-nums">
                    {activeChain.economics?.expectedMarginPct ?? 0}% Quoted GM
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80">
                  <div className="text-xs font-medium text-emerald-700 flex items-center gap-1">
                    <TrendingUp size={13} /> Realized Gross Profit
                  </div>
                  <div className="text-sm font-mono font-semibold text-emerald-950 mt-1 tabular-nums">
                    {formatSAR(activeChain.economics?.realizedGrossProfit)}
                  </div>
                  <div className="text-[11px] font-mono font-medium text-emerald-700 mt-0.5 tabular-nums">
                    {activeChain.economics?.realizedMarginPct ?? 0}% Realized GM
                  </div>
                </div>
              </div>

              {/* Per-Line Fulfillment & Shortage Resolution Table */}
              <div className="border border-brand-border rounded-xl overflow-hidden">
                <div className="bg-slate-50/90 px-4 py-2.5 border-b border-brand-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Line-by-Line Stock, Inter-Warehouse Transfers &amp; Back-to-Back Procurement
                  </span>
                  {["CONFIRMED", "PARTIALLY_DELIVERED"].includes(activeChain.salesOrder.status) &&
                    (activeChain.lineFulfillment || []).some((l: any) => l.uncoveredShortageQty > 0) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={chainDeliveryMode}
                          onChange={(e) => setChainDeliveryMode(e.target.value as any)}
                          className="h-8 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                        >
                          <option value="BACK_TO_BACK_SALES">Warehouse Cross-Dock (WAC + Auto-Reserve)</option>
                          <option value="DROP_SHIP">Direct Drop-Ship (Supplier → Client)</option>
                        </select>
                        <button
                          type="button"
                          disabled={generatingPo}
                          onClick={() => handleGenerateBackToBackPos(activeChain.salesOrder.id)}
                          className="h-8 px-3 rounded-lg bg-brand-purple hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ShoppingBag size={13} />
                          {generatingPo ? "Generating PO(s)..." : "Generate Back-to-Back PO(s)"}
                        </button>
                      </div>
                    )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2.5 text-start">Material / Line</th>
                        <th className="px-3.5 py-2.5 text-start">Preferred Vendor</th>
                        <th className="px-3.5 py-2.5 text-end">Ordered</th>
                        <th className="px-3.5 py-2.5 text-end">Reserved</th>
                        <th className="px-3.5 py-2.5 text-end">Open PO</th>
                        <th className="px-3.5 py-2.5 text-end">Delivered</th>
                        <th className="px-3.5 py-2.5 text-end">Shortage</th>
                        <th className="px-3.5 py-2.5 text-end">Smart Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {(activeChain.lineFulfillment || []).map((ln: any) => (
                        <tr key={ln.salesOrderItemId} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-slate-900">{ln.description}</div>
                            {ln.materialCode && (
                              <span className="text-[11px] font-mono text-indigo-700">{ln.materialCode}</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-600">{ln.preferredVendor?.name || "Auto"}</td>
                          <td className="px-3.5 py-2.5 text-end font-mono font-semibold tabular-nums">{ln.orderedQty}</td>
                          <td className="px-3.5 py-2.5 text-end font-mono text-emerald-700 font-semibold tabular-nums">{ln.reservedQty}</td>
                          <td className="px-3.5 py-2.5 text-end font-mono text-indigo-700 tabular-nums">{ln.openPoQty}</td>
                          <td className="px-3.5 py-2.5 text-end font-mono text-blue-700 tabular-nums">{ln.deliveredQty}</td>
                          <td className="px-3.5 py-2.5 text-end font-mono font-semibold tabular-nums">
                            {ln.uncoveredShortageQty > 0 ? (
                              <span className="text-rose-600">{ln.uncoveredShortageQty}</span>
                            ) : (
                              <span className="text-emerald-600">0</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-end">
                            {ln.transferSuggestions?.length > 0 ? (
                              <div className="inline-flex flex-wrap justify-end gap-1">
                                {ln.transferSuggestions.map((sug: any) => {
                                  const key = `${ln.materialId}:${sug.fromWarehouseId}`;
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      disabled={transferringKey === key}
                                      onClick={() => handleSuggestedTransfer(activeChain.salesOrder.id, ln.materialId, sug, ln.salesOrderItemId)}
                                      className="px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <ArrowRightLeft size={11} />
                                      Transfer {sug.suggestedTransferQty} from {sug.fromWarehouseCode}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : ln.uncoveredShortageQty > 0 ? (
                              <span className="text-[11px] font-medium text-amber-700">Needs Back-to-Back PO</span>
                            ) : (
                              <span className="text-[11px] font-medium text-emerald-700">Covered</span>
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
                  <span className="text-xs font-semibold text-slate-500">Linked POs:</span>
                  {activeChain.salesOrder.purchaseOrders.map((po: any) => (
                    <Link
                      key={po.id}
                      to={`/procurement/pos/${po.id}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-mono font-medium"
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
        <div className="space-y-4">
          <SearchFilterBar
            searchQuery={orderSearch}
            onSearchChange={(q) => {
              setOrderSearch(q);
              setOrderPage(1);
            }}
            searchPlaceholder={isRtl ? "البحث برقم الأمر أو العميل..." : "Search by Order #, Customer, Client PO, or RFQ..."}
            filters={[
              {
                name: "status",
                value: orderStatusFilter,
                options: [
                  { label: "All Order Statuses", value: "ALL" },
                  { label: "Draft", value: "DRAFT" },
                  { label: "Confirmed", value: "CONFIRMED" },
                  { label: "Partially Delivered", value: "PARTIALLY_DELIVERED" },
                  { label: "Delivered", value: "DELIVERED" },
                  { label: "Closed", value: "CLOSED" },
                ],
              },
            ]}
            onFilterChange={(_, val) => {
              setOrderStatusFilter(val);
              setOrderPage(1);
            }}
          />
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs sm:text-sm">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "رقم الأمر" : "Order #"}</th>
                  <th className="px-3 py-3 text-start">{isRtl ? "العميل" : "Customer"}</th>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "المستودع" : "Warehouse"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "الصافي / الضريبة / الإجمالي" : "Net / VAT / Gross"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "العمولة" : "Commission"}</th>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "الحالة" : "Status"}</th>
                  <th className="px-3 py-3 text-end">{isRtl ? "إجراءات سير العمل" : "Workflow Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {paginatedOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-3 py-3 font-mono font-semibold text-brand-purple text-xs">
                      <div className="whitespace-nowrap">{o.code}</div>
                      <div className="text-[11px] text-slate-400 font-normal whitespace-nowrap">{formatSafe(o.orderDate, "yyyy-MM-dd")}</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {o.rfq && (
                          <Link to={`/rfqs/${o.rfq.id}`} className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100 hover:underline whitespace-nowrap">
                            {o.rfq.code}
                          </Link>
                        )}
                        {o.transaction && (
                          <Link to={`/transactions/${o.transaction.id}`} className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50/70 text-brand-purple border border-indigo-100 hover:underline whitespace-nowrap">
                            {o.transaction.code}
                          </Link>
                        )}
                        {o.clientPoNumber && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100 whitespace-nowrap">
                            PO: {o.clientPoNumber}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900 text-xs max-w-[165px] whitespace-normal leading-snug">
                      {o.client?.name || "—"}
                    </td>
                    <td className="px-3 py-3 text-slate-600 text-xs whitespace-nowrap">{o.warehouse?.code || "WH-MAIN"}</td>
                    <td className="px-3 py-3 text-end font-mono tabular-nums text-xs">
                      <div className="font-semibold text-slate-900 whitespace-nowrap">{formatSAR(o.grossTotal)}</div>
                      <div className="text-[11px] text-slate-500 leading-tight mt-0.5 whitespace-nowrap">
                        {isRtl ? "صافي" : "Net"} {formatSAR(o.subtotal)}
                      </div>
                      <div className="text-[11px] text-slate-400 leading-tight whitespace-nowrap">
                        {isRtl ? "ضريبة" : "VAT"} {formatSAR(o.vatTotal)}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-end font-mono text-amber-700 font-medium tabular-nums text-xs whitespace-nowrap">
                      <div>{formatSAR(o.commissionAmount)}</div>
                      <div className="text-[11px] text-slate-500">({o.commissionRate}%)</div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge status={o.status} />
                      {o.procurementStatus && o.procurementStatus !== "NONE" && (
                        <div className="mt-1">
                          <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                            {o.procurementStatus.replace(/_/g, " ")}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-end">
                      <div className="flex flex-wrap items-center justify-end gap-1 max-w-[225px] ms-auto">
                        <button
                          type="button"
                          onClick={() => loadFulfillmentChain(o.id)}
                          className="px-2 py-1 bg-white text-slate-700 border border-brand-border rounded-md text-[11px] font-medium hover:bg-indigo-50 hover:text-brand-purple hover:border-indigo-200 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          {isRtl ? "سلسلة التوريد" : "Trading Chain"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPipelineOrderId(o.id);
                            setActiveTab("pipeline");
                          }}
                          className="px-2 py-1 bg-indigo-50 text-brand-purple border border-indigo-200 rounded-md text-[11px] font-medium hover:bg-indigo-100 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          {isRtl ? "المسار" : "Pipeline"}
                        </button>
                        {o.status === "DRAFT" && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPendingConfirmOrder({ id: o.id, code: o.code, allowBackToBack: false })}
                              className="px-2 py-1 bg-brand-purple text-white rounded-md text-[11px] font-medium hover:bg-indigo-700 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              {isRtl ? "تأكيد (مخزون)" : "Confirm (Stock)"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingConfirmOrder({ id: o.id, code: o.code, allowBackToBack: true })}
                              className="px-2 py-1 bg-amber-600 text-white rounded-md text-[11px] font-medium hover:bg-amber-700 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              {isRtl ? "تأكيد (شراء مباشر)" : "Confirm (B2B)"}
                            </button>
                          </>
                        )}
                        {["CONFIRMED", "PARTIALLY_DELIVERED"].includes(o.status) && (
                          <button
                            type="button"
                            onClick={() => handleCreateAndDispatchDn(o.id)}
                            className="px-2 py-1 bg-blue-600 text-white rounded-md text-[11px] font-medium hover:bg-blue-700 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "إرسال تسليم" : "Dispatch Delivery"}
                          </button>
                        )}
                        {["CONFIRMED", "PARTIALLY_DELIVERED", "DELIVERED"].includes(o.status) && o.invoicedAmount < o.grossTotal - 0.01 && (
                          <button
                            type="button"
                            onClick={() => handleGenerateInvoiceFromOrder(o.id, 100)}
                            className="px-2 py-1 bg-emerald-600 text-white rounded-md text-[11px] font-medium hover:bg-emerald-700 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "إصدار فاتورة" : "Generate Invoice"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(`/api/sales/orders/${o.id}/pdf`, `GCM_SO_${o.code}.pdf`)}
                          className="px-2 py-1 bg-white border border-brand-border text-slate-700 rounded-md text-[11px] font-medium hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {paginatedOrders.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      {isRtl ? "لم يتم إنشاء أي أوامر بيع بعد." : "No Sales Orders match active filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={orderPage}
            totalPages={Math.max(1, Math.ceil(filteredOrders.length / tabPageSize))}
            totalItems={filteredOrders.length}
            pageSize={tabPageSize}
            onPageChange={setOrderPage}
          />
          </div>
        </div>
      )}

      {/* TAB 2: DELIVERY NOTES */}
      {activeTab === "deliveries" && (
        <div className="space-y-4">
          <SearchFilterBar
            searchQuery={dnSearch}
            onSearchChange={(q) => {
              setDnSearch(q);
              setDnPage(1);
            }}
            searchPlaceholder={isRtl ? "بحث برمز التسليم أو أمر البيع أو العميل..." : "Search by DN code, Sales Order, or Customer..."}
            filters={[
              {
                name: "status",
                value: dnStatusFilter,
                options: [
                  { label: "All DN Statuses", value: "ALL" },
                  { label: "Draft", value: "DRAFT" },
                  { label: "Dispatched", value: "DISPATCHED" },
                  { label: "Delivered", value: "DELIVERED" },
                ],
              },
            ]}
            onFilterChange={(_, val) => {
              setDnStatusFilter(val);
              setDnPage(1);
            }}
          />
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs sm:text-sm">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "رمز إشعار التسليم" : "DN Code"}</th>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "أمر البيع" : "Sales Order"}</th>
                  <th className="px-3 py-3 text-start">{isRtl ? "العميل" : "Customer"}</th>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "المستودع" : "Warehouse"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "تكلفة المبيعات المرحلة" : "COGS Posted (GL 5010/1300)"}</th>
                  <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "الحالة" : "Status"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {paginatedDns.map((dn) => (
                  <tr key={dn.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-3 py-3 font-mono font-semibold text-brand-purple whitespace-nowrap">{dn.code}</td>
                    <td className="px-3 py-3 font-mono text-slate-700 whitespace-nowrap">{dn.salesOrder?.code || "—"}</td>
                    <td className="px-3 py-3 font-semibold text-slate-900 max-w-[180px] whitespace-normal">{dn.client?.name || "—"}</td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{dn.warehouse?.code || "WH-MAIN"}</td>
                    <td className="px-3 py-3 text-end font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">{formatSAR(dn.totalCogs)}</td>
                    <td className="px-3 py-3 whitespace-nowrap"><StatusBadge status={dn.status} /></td>
                    <td className="px-3 py-3 text-end whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {dn.status === "DELIVERED" && (
                          <button
                            type="button"
                            onClick={() => handleGenerateInvoiceFromDn(dn.id)}
                            className="px-2.5 py-1 bg-emerald-600 text-white rounded-md text-xs font-medium hover:bg-emerald-700 cursor-pointer transition-colors"
                          >
                            {isRtl ? "فوترة من التسليم" : "Invoice from DN"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(`/api/sales/delivery-notes/${dn.id}/pdf`, `GCM_DN_${dn.code}.pdf`)}
                          className="px-2 py-1 bg-white border border-brand-border text-slate-700 rounded-md text-xs font-medium hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {paginatedDns.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      {isRtl ? "لم يتم تسجيل إشعارات تسليم بعد." : "No Delivery Notes match active filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={dnPage}
            totalPages={Math.max(1, Math.ceil(filteredDns.length / tabPageSize))}
            totalItems={filteredDns.length}
            pageSize={tabPageSize}
            onPageChange={setDnPage}
          />
          </div>
        </div>
      )}

      {/* TAB 2B: CUSTOMER SALES RETURNS */}
      {activeTab === "returns" && (
        <div className="space-y-5">
          <form onSubmit={handleCreateSalesReturn} className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <RotateCcw size={15} className="text-brand-purple" />
              {isRtl ? "تسجيل مرتجع عميل جديد" : "Log Customer Sales Return (Pending Finance Approval)"}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Delivered Note</label>
                <select
                  value={returnDnId}
                  onChange={(e) => handleSelectReturnDn(e.target.value)}
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-sm bg-white"
                >
                  <option value="">Select Delivery Note...</option>
                  {deliveryNotes
                    .filter((d) => ["DELIVERED", "INVOICED"].includes(d.status))
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.client?.name || "Client"} ({d.salesOrder?.code || "SO"})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Return Reason</label>
                <input
                  type="text"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="e.g., Damaged in transit / excess quantity returned"
                  className="w-full px-3 py-2 border border-brand-border rounded-lg text-sm"
                />
              </div>
            </div>
            {returnLines.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-start">Item</th>
                      <th className="px-3 py-2 text-end">Delivered Qty</th>
                      <th className="px-3 py-2 text-end">Return Qty</th>
                      <th className="px-3 py-2 text-start">Condition</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {returnLines.map((line, idx) => (
                      <tr key={line.deliveryNoteItemId}>
                        <td className="px-3 py-2 font-medium text-slate-800">{line.description}</td>
                        <td className="px-3 py-2 text-end font-mono">{line.maxQty}</td>
                        <td className="px-3 py-2 text-end">
                          <input
                            type="number"
                            min={0}
                            max={line.maxQty}
                            step="any"
                            value={line.quantity}
                            onChange={(e) => {
                              const next = [...returnLines];
                              next[idx] = { ...line, quantity: Number(e.target.value) };
                              setReturnLines(next);
                            }}
                            className="w-24 px-2 py-1 border border-slate-300 rounded text-end font-mono"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={line.condition}
                            onChange={(e) => {
                              const next = [...returnLines];
                              next[idx] = { ...line, condition: e.target.value as "RESELLABLE" | "DAMAGED" };
                              setReturnLines(next);
                            }}
                            className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                          >
                            <option value="RESELLABLE">RESELLABLE (Restock 1300)</option>
                            <option value="DAMAGED">DAMAGED (Write-Off 5080)</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end">
              <ActionButton type="submit" variant="primary" disabled={returnBusy}>
                {returnBusy ? "Submitting..." : "Submit Sales Return"}
              </ActionButton>
            </div>
          </form>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs sm:text-sm">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-3 text-start">Return Code</th>
                    <th className="px-3 py-3 text-start">DN / SO</th>
                    <th className="px-3 py-3 text-start">Customer</th>
                    <th className="px-3 py-3 text-end">Restocked (1300)</th>
                    <th className="px-3 py-3 text-end">Damaged (5080)</th>
                    <th className="px-3 py-3 text-start">Credit Note</th>
                    <th className="px-3 py-3 text-start">Status</th>
                    <th className="px-3 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {salesReturns.map((sr) => (
                    <tr key={sr.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-3 font-mono font-semibold text-brand-purple whitespace-nowrap">{sr.code}</td>
                      <td className="px-3 py-3 font-mono text-xs whitespace-nowrap">
                        {sr.deliveryNote?.code || "—"} / {sr.salesOrder?.code || "—"}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-900">{sr.client?.name || "—"}</td>
                      <td className="px-3 py-3 text-end font-mono tabular-nums">{formatSAR(sr.totalRestockedCost)}</td>
                      <td className="px-3 py-3 text-end font-mono tabular-nums">{formatSAR(sr.totalDamagedCost)}</td>
                      <td className="px-3 py-3 font-mono text-xs whitespace-nowrap">
                        {sr.creditNote ? `${sr.creditNote.code} (${formatSAR(sr.creditNote.grossAmount)})` : "—"}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap"><StatusBadge status={sr.status} /></td>
                      <td className="px-3 py-3 text-end whitespace-nowrap">
                        {sr.status === "PENDING_APPROVAL" && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={returnBusy}
                              onClick={() => handleApproveSalesReturn(sr.id, sr.code)}
                              className="px-2.5 py-1 bg-emerald-600 text-white rounded-md text-xs font-medium hover:bg-emerald-700 cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={returnBusy}
                              onClick={() => handleRejectSalesReturn(sr.id, sr.code)}
                              className="px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-md text-xs font-medium hover:bg-rose-100 cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {salesReturns.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400">
                        No customer returns logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TRADING PIPELINE TAB (14 STAGES) */}
      {activeTab === "pipeline" && (
        <TradingPipelineTab
          orders={orders}
          selectedOrderId={pipelineOrderId}
          onSelectOrderId={setPipelineOrderId}
          isRtl={isRtl}
        />
      )}

      {/* TAB 3: UNIFIED CATALOGUE & PRICE LISTS */}
      {activeTab === "catalogue" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {priceLists.map((pl) => (
              <div key={pl.id} className="bg-white border border-brand-border rounded-xl p-4 shadow-xs flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Tag size={14} className="text-brand-purple" />
                    <span className="font-mono font-semibold text-xs text-brand-purple">{pl.code}</span>
                    {pl.isDefault && <span className="text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-md">{isRtl ? "افتراضي" : "Default"}</span>}
                  </div>
                  <div className="text-sm font-semibold text-slate-900 mt-1">{pl.name}</div>
                </div>
                <span className="text-xs font-mono font-medium text-slate-500">{pl.items?.length || 0} SKUs</span>
              </div>
            ))}
          </div>

          <SearchFilterBar
            searchQuery={catSearch}
            onSearchChange={(q) => {
              setCatSearch(q);
              setCatPage(1);
            }}
            searchPlaceholder={isRtl ? "ابحث برمز SKU أو اسم الصنف أو الفئة..." : "Search catalogue by SKU, product name, or category..."}
            filters={[
              {
                name: "itemType",
                value: catTypeFilter,
                options: [
                  { label: "All Types", value: "ALL" },
                  { label: "Materials", value: "MATERIAL" },
                  { label: "Services", value: "SERVICE" },
                ],
              },
            ]}
            onFilterChange={(_, val) => {
              setCatTypeFilter(val);
              setCatPage(1);
            }}
            actions={
              <span className="text-xs font-medium text-slate-600">
                Showing <strong className="text-slate-900">{paginatedCatalogue.length}</strong> of{" "}
                <strong className="text-slate-900">{filteredCatalogue.length}</strong> SKUs
                {filteredCatalogue.length !== catalogue.length ? ` (${catalogue.length} total)` : ""}
              </span>
            }
          />

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs sm:text-sm">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "رمز الصنف" : "SKU"}</th>
                    <th className="px-3 py-3 text-start">{isRtl ? "المنتج / الخدمة" : "Product / Service"}</th>
                    <th className="px-3 py-3 text-start">{isRtl ? "النوع / الفئة" : "Type / Category"}</th>
                    <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "سعر البيع" : "Selling Price"}</th>
                    <th className="px-3 py-3 text-center whitespace-nowrap">{isRtl ? "فئة الضريبة" : "VAT Cat"}</th>
                    <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "المتاح / المحجوز" : "Available / Reserved"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {paginatedCatalogue.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-3 py-3 font-mono font-semibold text-brand-purple whitespace-nowrap">{item.code}</td>
                      <td className="px-3 py-3 font-semibold text-slate-900 max-w-[220px] whitespace-normal">{item.name}</td>
                      <td className="px-3 py-3 text-slate-600">{item.itemType} • {item.category}</td>
                      <td className="px-3 py-3 text-end font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">{formatSAR(item.effectiveUnitPrice)}</td>
                      <td className="px-3 py-3 text-center font-mono font-medium whitespace-nowrap">{item.taxCategoryCode} ({Math.round((item.vatRate ?? 0.15) * 100)}%)</td>
                      <td className="px-3 py-3 text-end font-mono tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{item.availableQuantity}</span>
                        <span className="text-slate-400"> / {item.reservedQuantity} rsv</span>
                      </td>
                    </tr>
                  ))}
                  {paginatedCatalogue.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400">
                        No catalogue SKUs match your search criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={catPage}
              totalPages={Math.max(1, Math.ceil(filteredCatalogue.length / catPageSize))}
              totalItems={filteredCatalogue.length}
              pageSize={catPageSize}
              onPageChange={setCatPage}
            />
          </div>
        </div>
      )}

      {/* TAB 4: SALES COMMISSIONS */}
      {activeTab === "commissions" && (
        <div className="space-y-4">
          <SearchFilterBar
            searchQuery={commSearch}
            onSearchChange={(q) => {
              setCommSearch(q);
              setCommPage(1);
            }}
            searchPlaceholder={isRtl ? "البحث باسم مندوب المبيعات..." : "Search by salesperson name..."}
          />
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs sm:text-sm">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3 text-start">{isRtl ? "مندوب المبيعات" : "Salesperson"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "الأوامر المؤكدة" : "Confirmed Orders"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "صافي حجم المبيعات" : "Net Sales Volume"}</th>
                  <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "العمولة المستحقة" : "Commission Earned"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-700">
                {paginatedCommissions.map((row: any) => (
                  <tr key={row.salesperson} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-3 py-3 font-sans font-semibold text-slate-900">{row.salesperson}</td>
                    <td className="px-3 py-3 text-end">{row.orderCount}</td>
                    <td className="px-3 py-3 text-end">{formatSAR(row.totalSalesNet)}</td>
                    <td className="px-3 py-3 text-end font-semibold text-emerald-700">{formatSAR(row.totalCommission)}</td>
                  </tr>
                ))}
                {paginatedCommissions.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center font-sans text-slate-400">
                      {isRtl ? "لا توجد عمولات مبيعات مؤكدة مسجلة بعد." : "No confirmed sales commissions recorded yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={commPage}
            totalPages={Math.max(1, Math.ceil(filteredCommissions.length / tabPageSize))}
            totalItems={filteredCommissions.length}
            pageSize={tabPageSize}
            onPageChange={setCommPage}
          />
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingConfirmOrder)}
        onClose={() => setPendingConfirmOrder(null)}
        variant="primary"
        busy={confirmModalBusy}
        title={
          pendingConfirmOrder?.allowBackToBack
            ? "Confirm Sales Order (Back-to-Back Sourcing)"
            : "Confirm Sales Order & Reserve Stock"
        }
        message={
          pendingConfirmOrder?.allowBackToBack
            ? `Confirm Sales Order ${pendingConfirmOrder.code} in Back-to-Back mode? Available warehouse stock will be reserved and any line shortages will be flagged for Back-to-Back Purchase Orders or Inter-Warehouse Transfers.`
            : `Confirm Sales Order ${pendingConfirmOrder?.code || ""}? Available inventory will be immediately reserved against your selected fulfillment warehouse.`
        }
        confirmLabel={pendingConfirmOrder?.allowBackToBack ? "Confirm (B2B)" : "Confirm & Reserve"}
        onConfirm={async () => {
          if (!pendingConfirmOrder) return;
          setConfirmModalBusy(true);
          try {
            await handleConfirmOrder(pendingConfirmOrder.id, pendingConfirmOrder.allowBackToBack);
            setPendingConfirmOrder(null);
          } finally {
            setConfirmModalBusy(false);
          }
        }}
      />
    </div>
  );
}
