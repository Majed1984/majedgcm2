import React, { useEffect, useState } from "react";
import axios from "axios";
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  MinusCircle,
  RefreshCw,
  GitBranch,
  ShoppingBag,
  ArrowRightLeft,
  Truck,
  Receipt,
  RotateCcw,
} from "lucide-react";
import { StatusBadge } from "../SharedComponents";
import { formatSafe } from "../../lib/dateUtils";

const formatSAR = (n: number | string | null | undefined) => {
  if (typeof n === "string" && n.toLowerCase().includes("restricted")) return "SAR [RESTRICTED]";
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return "SAR [RESTRICTED]";
  return `SAR ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface Props {
  orders: any[];
  selectedOrderId: string;
  onSelectOrderId: (id: string) => void;
  isRtl?: boolean;
}

const STAGE_STYLE: Record<string, { bg: string; border: string; text: string; icon: any }> = {
  DONE: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-800", icon: CheckCircle2 },
  IN_PROGRESS: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800", icon: Clock },
  BLOCKED: { bg: "bg-rose-50", border: "border-rose-200", text: "text-rose-800", icon: AlertTriangle },
  SKIPPED: { bg: "bg-slate-50", border: "border-slate-200", text: "text-slate-500", icon: MinusCircle },
  PENDING: { bg: "bg-white", border: "border-slate-200", text: "text-slate-700", icon: Clock },
};

export default function TradingPipelineTab({ orders, selectedOrderId, onSelectOrderId, isRtl }: Props) {
  const [pipeline, setPipeline] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadPipeline = async (orderId: string) => {
    if (!orderId) {
      setPipeline(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await axios.get(`/api/sales/orders/${orderId}/trading-pipeline`);
      setPipeline(res.data);
    } catch (e: any) {
      setErr(e?.response?.data?.error || "Failed to load 14-stage trading pipeline.");
      setPipeline(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedOrderId) {
      loadPipeline(selectedOrderId);
    } else if (orders.length > 0) {
      onSelectOrderId(orders[0].id);
    }
  }, [selectedOrderId, orders.length]);

  const m = pipeline?.liveMargin;
  const summary = pipeline?.summary;

  return (
    <div className="space-y-5">
      {/* Selector Bar */}
      <div className="bg-white border border-brand-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <GitBranch size={16} className="text-brand-purple" />
            <span>{isRtl ? "مسار التداول (14 مرحلة)" : "14-Stage Trading Pipeline"}</span>
          </div>
          <select
            value={selectedOrderId}
            onChange={(e) => onSelectOrderId(e.target.value)}
            className="border border-brand-border rounded-lg px-3 py-1.5 text-xs bg-white min-w-[240px]"
          >
            {orders.length === 0 && <option value="">No sales orders available</option>}
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.client?.name || "Client"} ({o.status})
              </option>
            ))}
          </select>
        </div>
        {selectedOrderId && (
          <button
            type="button"
            onClick={() => loadPipeline(selectedOrderId)}
            disabled={loading}
            className="px-3 py-1.5 border border-brand-border rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {isRtl ? "تحديث" : "Refresh"}
          </button>
        )}
      </div>

      {err && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-xs">{err}</div>
      )}

      {loading && !pipeline && (
        <div className="bg-white border border-brand-border rounded-xl p-8 text-center text-xs text-slate-500">
          Loading trading pipeline...
        </div>
      )}

      {pipeline && (
        <>
          {/* Live Margin KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Stage Progress</div>
              <div className="text-lg font-bold text-slate-900 mt-1">
                {summary.completedStages}/{summary.applicableStages}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{summary.overallProgressPct}% complete</div>
            </div>
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Revenue (ex VAT)</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{formatSAR(m.activeRevenueExVat)}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Order: {formatSAR(m.orderRevenueExVat)}</div>
            </div>
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Landed COGS</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{formatSAR(m.landedCogsExVat)}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Charges: {formatSAR(m.totalLandedChargesExVat)}</div>
            </div>
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Live Gross Profit</div>
              <div className={`text-sm font-bold mt-1 ${Number(m.liveGrossProfit) < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                {formatSAR(m.liveGrossProfit)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Returns: -{formatSAR(m.returnsRestockedCogsReversal)}</div>
            </div>
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Live Margin %</div>
              <div className={`text-lg font-bold mt-1 ${Number(m.liveMarginPct) < 5 ? "text-amber-700" : "text-emerald-700"}`}>
                {typeof m.liveMarginPct === "number" ? `${m.liveMarginPct.toFixed(2)}%` : "[RESTRICTED]"}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Damaged W/O: {formatSAR(m.returnsDamagedWriteOff)}</div>
            </div>
            <div className="bg-white border border-brand-border rounded-xl p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Collected Cash</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{formatSAR(m.collectedCash)}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Gross: {formatSAR(m.invoicedGrossIncVat)}</div>
            </div>
          </div>

          {/* 14-Stage Timeline Grid */}
          <div className="bg-white border border-brand-border rounded-xl p-5">
            <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide mb-3">
              End-to-End Stage Status (14 Stages)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-2.5">
              {(pipeline.stages || []).map((st: any) => {
                const style = STAGE_STYLE[st.status] || STAGE_STYLE.PENDING;
                const Icon = style.icon;
                return (
                  <div
                    key={st.key}
                    className={`rounded-lg border p-3 ${style.bg} ${style.border} flex flex-col justify-between gap-2`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-[10px] font-mono font-semibold text-slate-500">
                        {String(st.order).padStart(2, "0")}
                      </span>
                      <Icon size={14} className={style.text} />
                    </div>
                    <div>
                      <div className={`text-xs font-semibold leading-snug ${style.text}`}>{st.label}</div>
                      {st.ref && (
                        <div className="text-[10px] font-mono text-slate-600 mt-1 truncate" title={st.ref}>
                          {st.ref}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-500 mt-1 line-clamp-2" title={st.detail}>
                        {st.detail}
                      </div>
                    </div>
                    <div className={`text-[10px] font-semibold uppercase tracking-wide ${style.text}`}>
                      {st.status.replace(/_/g, " ")}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Linked Document Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* RFQ, Bids & Quote */}
            <div className="bg-white border border-brand-border rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-900">RFQ, Vendor Bids & Quote</div>
              <div className="text-xs text-slate-600 space-y-1">
                <div>
                  <span className="font-medium text-slate-800">RFQ: </span>
                  {pipeline.rfq ? `${pipeline.rfq.code} — ${pipeline.rfq.title} (${pipeline.rfq.status})` : "None (direct order)"}
                </div>
                <div>
                  <span className="font-medium text-slate-800">Vendor Bids: </span>
                  {pipeline.vendorBids.length} bid(s), {pipeline.vendorBids.filter((b: any) => b.isSelected).length} selected
                </div>
                <div>
                  <span className="font-medium text-slate-800">Quote: </span>
                  {pipeline.quote ? `${pipeline.quote.code} (${pipeline.quote.status})` : "None"}
                </div>
                {pipeline.quote?.marginApprovals?.length > 0 && (
                  <div className="text-emerald-700 text-[11px]">
                    Margin Approved by {pipeline.quote.marginApprovals[0].approverName || pipeline.quote.marginApprovals[0].approverEmail}:{" "}
                    {pipeline.quote.marginApprovals[0].reason}
                  </div>
                )}
              </div>
            </div>

            {/* Transfers */}
            <div className="bg-white border border-brand-border rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <ArrowRightLeft size={14} className="text-brand-purple" />
                Inter-Warehouse Transfers ({pipeline.transfers.length})
              </div>
              {pipeline.transfers.length === 0 ? (
                <div className="text-xs text-slate-400">No inter-warehouse transfers linked.</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {pipeline.transfers.map((tr: any) => (
                    <div key={tr.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-medium text-slate-800">{tr.code}</span>
                        <span className="text-slate-500 ms-2">
                          {tr.fromWarehouse?.code} → {tr.toWarehouse?.code} ({tr.quantity} {tr.material?.unit || "units"})
                        </span>
                      </div>
                      <StatusBadge status={tr.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Back-to-Back POs & GRNs */}
            <div className="bg-white border border-brand-border rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <ShoppingBag size={14} className="text-brand-purple" />
                Back-to-Back POs, GRNs & Landed Charges ({pipeline.purchaseOrders.length})
              </div>
              {pipeline.purchaseOrders.length === 0 ? (
                <div className="text-xs text-slate-400">No purchase orders linked.</div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {pipeline.purchaseOrders.map((po: any) => (
                    <div key={po.id} className="py-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-mono font-medium text-slate-800">{po.code}</span>
                          <span className="text-slate-500 ms-2">{po.supplierName}</span>
                        </div>
                        <StatusBadge status={po.status} />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Total: {formatSAR(po.totalAmount)} · GRNs: {(po.grns || []).length} · Charges:{" "}
                        {formatSAR(po.landedCostSummary?.totalAllocatedCharges || 0)} · Bills: {(po.vendorBills || []).length}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Deliveries, Invoices, Payments & Returns */}
            <div className="bg-white border border-brand-border rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Truck size={14} className="text-brand-purple" />
                Deliveries ({pipeline.deliveries.length}) · <Receipt size={14} className="text-brand-purple" /> Invoices ({pipeline.invoices.length}) ·{" "}
                <RotateCcw size={14} className="text-brand-purple" /> Returns (
                {(pipeline.returns?.salesReturns?.length || 0) + (pipeline.returns?.purchaseReturns?.length || 0)})
              </div>
              <div className="space-y-2 text-xs">
                {pipeline.deliveries.map((dn: any) => (
                  <div key={dn.id} className="flex items-center justify-between">
                    <span>
                      <span className="font-mono font-medium">{dn.code}</span> — COGS {formatSAR(dn.totalCogs)}
                    </span>
                    <StatusBadge status={dn.status} />
                  </div>
                ))}
                {pipeline.invoices.map((inv: any) => (
                  <div key={inv.id} className="flex items-center justify-between">
                    <span>
                      <span className="font-mono font-medium">{inv.code}</span> ({inv.invoiceTypeCode === "381" ? "Credit Note" : "Tax Inv"}) —{" "}
                      {formatSAR(inv.grossAmount)}
                    </span>
                    <StatusBadge status={inv.status} />
                  </div>
                ))}
                {pipeline.payments.map((p: any) => (
                  <div key={p.id} className="flex items-center justify-between text-emerald-700">
                    <span>
                      Payment <span className="font-mono">{p.code}</span> ({p.invoiceCode}) · {formatSafe(p.paymentDate || p.createdAt, "dd MMM yyyy")}
                    </span>
                    <span className="font-medium">{formatSAR(p.amount)}</span>
                  </div>
                ))}
                {(pipeline.returns?.salesReturns || []).map((sr: any) => (
                  <div key={sr.id} className="flex items-center justify-between text-amber-800">
                    <span>
                      Customer Return <span className="font-mono">{sr.code}</span> — {formatSAR(sr.totalReturnCost)}
                    </span>
                    <StatusBadge status={sr.status} />
                  </div>
                ))}
                {(pipeline.returns?.purchaseReturns || []).map((pr: any) => (
                  <div key={pr.id} className="flex items-center justify-between text-amber-800">
                    <span>
                      Vendor Return <span className="font-mono">{pr.code}</span> — {formatSAR(pr.totalLandedCost)}
                    </span>
                    <StatusBadge status={pr.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
