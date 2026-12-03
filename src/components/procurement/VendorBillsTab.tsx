import React, { useState, useEffect } from "react";
import axios from "axios";
import { 
  ShieldCheck, Plus, CheckCircle2, AlertTriangle, AlertCircle, 
  Trash2, Building, RefreshCw, ShoppingBag, X, DollarSign, Receipt, Eye,
  ChevronDown, ChevronUp
} from "lucide-react";
import { formatSafe } from "../../lib/dateUtils";
import { hasPermission } from "../../lib/erp-engines";
import { ActionButton, StatusBadge, EmptyState } from "../SharedComponents";

interface VendorBillsTabProps {
  pos: any[];
  currentRole: string;
}

const isRestrictedVal = (val: unknown): boolean =>
  typeof val === "string" && val.toLowerCase().includes("restrict");

const formatBillSAR = (val: unknown): string => {
  if (isRestrictedVal(val)) return "Restricted";
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return "Restricted";
  return `SAR ${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatFixedSAR = (val: unknown): string => {
  if (isRestrictedVal(val)) return "Restricted";
  const num = Number(val);
  if (!Number.isFinite(num)) return "Restricted";
  return `SAR ${num.toFixed(2)}`;
};

export default function VendorBillsTab({ pos, currentRole }: VendorBillsTabProps) {
  const [bills, setBills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [expandedDiscrepancyIds, setExpandedDiscrepancyIds] = useState<Record<string, boolean>>({});

  const toggleDiscrepancy = (billId: string) => {
    setExpandedDiscrepancyIds(prev => ({
      ...prev,
      [billId]: !prev[billId],
    }));
  };

  // Submit Supplier Bill Modal State
  const [showModal, setShowModal] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState("");
  const [vendorBillNo, setVendorBillNo] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [payingBillId, setPayingBillId] = useState<string | null>(null);

  const handlePayBill = async (bill: any) => {
    setError(null);
    setSuccess(null);
    setPayingBillId(bill.id);
    try {
      const res = await axios.post(`/api/procurement/vendor-bills/${bill.id}/pay`, {
        reference: `WIRE-${bill.vendorBillNo || bill.code}`,
      });
      setSuccess(
        `Vendor Bill ${bill.code} (${bill.supplierName}) settled for ${formatBillSAR(bill.totalAmount)}. GL Entry: ${res.data?.journalEntry?.code || "Posted"} (Dr 2010 AP / Cr 1010 Cash).`
      );
      await fetchBills();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to settle vendor bill.");
    } finally {
      setPayingBillId(null);
    }
  };

  // Bill Line Items
  const [billItems, setBillItems] = useState<Array<{ poItemId: string; description: string; quantityBilled: number; unitPrice: number; authorizedPrice: number; receivedQty: number }>>([]);
  const [lastMatchResult, setLastMatchResult] = useState<any | null>(null);

  const fetchBills = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get("/api/procurement/vendor-bills");
      setBills(res.data || []);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load vendor bills.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBills();
  }, []);

  const handlePoSelect = (poId: string) => {
    setSelectedPoId(poId);
    setLastMatchResult(null);
    const selectedPo = pos.find(p => p.id === poId);
    if (selectedPo && selectedPo.items) {
      setBillItems(
        selectedPo.items.map((it: any) => {
          const parsedUnitPrice = isRestrictedVal(it.unitPrice) ? 0 : Number(it.unitPrice ?? 0);
          const safeUnitPrice = Number.isFinite(parsedUnitPrice) ? parsedUnitPrice : 0;
          return {
            poItemId: it.id,
            description: it.description,
            quantityBilled: it.receivedQuantity > 0 ? it.receivedQuantity : it.quantity,
            unitPrice: safeUnitPrice,
            authorizedPrice: isRestrictedVal(it.unitPrice) ? NaN : safeUnitPrice,
            receivedQty: it.receivedQuantity || 0
          };
        })
      );
    } else {
      setBillItems([]);
    }
  };

  const handleLineChange = (idx: number, field: "quantityBilled" | "unitPrice", val: number) => {
    const updated = [...billItems];
    updated[idx][field] = val;
    setBillItems(updated);
  };

  const handleSubmitBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setLastMatchResult(null);

    if (!selectedPoId) {
      setError("Please select a Purchase Order.");
      return;
    }
    if (!vendorBillNo.trim()) {
      setError("Supplier Invoice / Bill number is required.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await axios.post("/api/procurement/vendor-bills", {
        poId: selectedPoId,
        vendorBillNo: vendorBillNo.trim(),
        billItems: billItems.map(it => ({
          poItemId: it.poItemId,
          quantityBilled: Number(it.quantityBilled),
          unitPrice: Number(it.unitPrice),
          description: it.description
        }))
      });

      const match = res.data.matchResult;
      setLastMatchResult(match);

      if (match.isMatched) {
        setSuccess(`Vendor Bill ${res.data.vendorBill.code} (Invoice: ${vendorBillNo}) approved! SOCPA 3-Way Match Verified (0% price tolerance, GRN physical receipt aligned).`);
        setShowModal(false);
        setSelectedPoId("");
        setVendorBillNo("");
        setBillItems([]);
        await fetchBills();
      } else {
        setError(`3-Way Matching Discrepancy Flagged: ${match.discrepancies.length} tolerance discrepancy detected.`);
        await fetchBills();
      }
    } catch (err: any) {
      setError(err.response?.data?.error || err.response?.data?.details || "Failed to process vendor bill.");
    } finally {
      setSubmitting(false);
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

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-brand-border shadow-xs">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="text-emerald-600" size={20} />
            Supplier Bills & SOCPA 3-Way Matching Ledger
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Strict automated cross-verification of supplier invoices against authorized PO price (0% tolerance) and accepted GRN intake quantities
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchBills}
            title="Refresh Vendor Bills"
            className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
          {(hasPermission(currentRole, "procurement", "edit") || hasPermission(currentRole, "finance", "edit")) && (
            <ActionButton
              variant="primary"
              icon={Plus}
              onClick={() => {
                setShowModal(true);
                setLastMatchResult(null);
              }}
            >
              Submit Supplier Bill (3-Way Match)
            </ActionButton>
          )}
        </div>
      </div>

      {/* Inline Register Vendor Bill & Run 3-Way Match Enterprise Card */}
      {showModal && (
        <div className="w-full bg-white rounded-2xl border border-brand-border shadow-sm p-6 space-y-6 animate-fade-in">
          <div className="flex items-center justify-between border-b border-brand-border pb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="text-emerald-600" size={20} />
                Submit Supplier Bill & Run 3-Way Matching
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">Cross-verify invoiced lines against authorized PO prices and accepted GRN intake</p>
            </div>
            <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600 font-bold p-1 cursor-pointer">✕</button>
          </div>

          <form onSubmit={handleSubmitBill} className="space-y-5">
            {/* PO Selection & Supplier Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-slate-100 pb-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Select Purchase Order <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={selectedPoId}
                  onChange={e => handlePoSelect(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                >
                  <option value="">-- Select PO to Match Against --</option>
                  {pos.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} • {p.supplierName || p.supplier} ({formatBillSAR(p.totalAmount)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Vendor Invoice Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. VINV-2026-9876"
                  value={vendorBillNo}
                  onChange={e => setVendorBillNo(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>
            </div>

            {/* Line Items Verification */}
            {billItems.length > 0 && (
              <div className="space-y-3 border-b border-slate-100 pb-4">
                <h4 className="text-xs font-bold text-brand-purple uppercase tracking-wider">
                  Invoiced Line Items (3-Way Matching Rules Applied)
                </h4>
                <div className="space-y-2.5">
                  {billItems.map((item, idx) => {
                    const hasValidAuthPrice = Number.isFinite(Number(item.authorizedPrice)) && !isRestrictedVal(item.authorizedPrice);
                    const hasValidUnitPrice = Number.isFinite(Number(item.unitPrice)) && !isRestrictedVal(item.unitPrice);
                    const priceMismatch = hasValidAuthPrice && hasValidUnitPrice && Number(item.unitPrice) > Number(item.authorizedPrice) + 0.001;
                    const qtyMismatch = item.quantityBilled > (item.receivedQty || 0);

                    return (
                      <div key={idx} className={`p-3 border rounded-xl space-y-2 ${
                        priceMismatch || qtyMismatch ? "bg-rose-50/50 border-rose-200" : "bg-slate-50 border-slate-200"
                      }`}>
                        <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                          <span>{item.description}</span>
                          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500">
                            <span>PO Authorized: <strong>{formatFixedSAR(item.authorizedPrice)}</strong></span>
                            <span>•</span>
                            <span>GRN Delivered: <strong>{item.receivedQty} units</strong></span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Billed Quantity</label>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              required
                              value={item.quantityBilled}
                              onChange={e => handleLineChange(idx, "quantityBilled", parseFloat(e.target.value) || 0)}
                              className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-mono bg-white ${
                                qtyMismatch ? "border-rose-400 text-rose-800 font-bold" : "border-slate-300 text-slate-900"
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Invoiced Unit Price (SAR)</label>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              required
                              value={item.unitPrice}
                              onChange={e => handleLineChange(idx, "unitPrice", parseFloat(e.target.value) || 0)}
                              className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-mono bg-white ${
                                priceMismatch ? "border-rose-400 text-rose-800 font-bold" : "border-slate-300 text-slate-900"
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Line Total Ex-VAT</label>
                            <div className="px-2.5 py-1.5 bg-slate-100 rounded-lg text-xs font-mono font-bold text-slate-800">
                              {hasValidUnitPrice ? formatFixedSAR(Number(item.quantityBilled || 0) * Number(item.unitPrice || 0)) : "Restricted"}
                            </div>
                          </div>

                          <div className="flex items-end">
                            {priceMismatch ? (
                              <span className="text-[10px] font-bold text-rose-600 block">
                                ⚠️ Price Exceeds Authorized PO Price (0% Tolerance Violated)
                              </span>
                            ) : qtyMismatch ? (
                              <span className="text-[10px] font-bold text-amber-600 block">
                                ⚠️ Quantity Exceeds Accepted GRN Intake ({item.receivedQty})
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold text-emerald-600 flex items-center gap-1">
                                <CheckCircle2 size={12} /> Lines Align
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Match Result Discrepancies Collapsible Card */}
            {lastMatchResult && !lastMatchResult.isMatched && (
              <div className="p-4 bg-rose-50 border border-rose-300 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <h5 className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                    <AlertTriangle size={15} className="text-rose-600" />
                    3-Way Match Failed ({lastMatchResult.discrepancies.length} Tolerance Violations Detected)
                  </h5>
                  <span className="text-[10px] font-mono font-bold bg-rose-200 text-rose-900 px-2 py-0.5 rounded">
                    SOCPA 0% Price Violation
                  </span>
                </div>
                <div className="space-y-2">
                  {lastMatchResult.discrepancies.map((d: any, i: number) => (
                    <div key={i} className="p-2.5 bg-white border border-rose-200 rounded-lg text-xs space-y-1">
                      <div className="flex items-center justify-between font-bold text-slate-800">
                        <span>{d.description}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">
                          {d.discrepancyType}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 grid grid-cols-2 gap-2">
                        {d.expectedPrice !== undefined && (
                          <div>Authorized PO: <strong>{formatFixedSAR(d.expectedPrice)}</strong></div>
                        )}
                        {d.actualPrice !== undefined && (
                          <div className="text-rose-700 font-bold">Invoiced Price: <strong>{formatFixedSAR(d.actualPrice)}</strong></div>
                        )}
                        {d.expectedQty !== undefined && (
                          <div>Delivered GRN: <strong>{d.expectedQty} units</strong></div>
                        )}
                        {d.actualQty !== undefined && (
                          <div className="text-rose-700 font-bold">Invoiced Qty: <strong>{d.actualQty} units</strong></div>
                        )}
                      </div>
                      <p className="text-[11px] text-rose-700 pt-0.5 border-t border-slate-100">{d.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <ActionButton type="button" variant="outline" onClick={() => setShowModal(false)}>
                Cancel
              </ActionButton>
              <ActionButton type="submit" variant="primary" loading={submitting} icon={ShieldCheck}>
                Execute 3-Way Match & Post AP
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Vendor Bills Ledger Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2">
            <RefreshCw size={24} className="animate-spin text-brand-purple" />
            Loading vendor bills...
          </div>
        ) : bills.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Vendor Bills Found"
              description="No supplier bills have been processed yet. Click below to submit an incoming vendor invoice for 3-way matching."
              icon={Receipt}
              action={
                <ActionButton variant="primary" icon={Plus} onClick={() => setShowModal(true)}>
                  Submit Supplier Bill
                </ActionButton>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse whitespace-nowrap">
              <thead className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="p-3.5">Bill Code</th>
                  <th className="p-3.5">Vendor Invoice #</th>
                  <th className="p-3.5">Supplier Partner</th>
                  <th className="p-3.5">Purchase Order</th>
                  <th className="p-3.5 text-right">Subtotal Ex-VAT</th>
                  <th className="p-3.5 text-right">15% VAT</th>
                  <th className="p-3.5 text-right">Total Inc-VAT</th>
                  <th className="p-3.5">3-Way Match Status</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {bills.map((b: any) => {
                  const isDiscrepant = b.matchingStatus === "TOLERANCE_EXCEEDED" || b.status === "DISCREPANCY";
                  const isExpanded = !!expandedDiscrepancyIds[b.id];

                  return (
                    <React.Fragment key={b.id}>
                      <tr className={`hover:bg-slate-50/70 transition-colors ${isExpanded ? "bg-rose-50/20" : ""}`}>
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          {b.code}
                        </td>
                        <td className="p-3.5 font-bold text-slate-800">
                          {b.vendorBillNo}
                        </td>
                        <td className="p-3.5 text-slate-700">
                          {b.supplierName}
                        </td>
                        <td className="p-3.5 font-mono text-slate-500">
                          {b.po?.code || "PO Reference"}
                        </td>
                        <td className="p-3.5 font-mono text-right text-slate-800">
                          {formatBillSAR(b.subtotal)}
                        </td>
                        <td className="p-3.5 font-mono text-right text-slate-500">
                          {formatBillSAR(b.vatAmount)}
                        </td>
                        <td className="p-3.5 font-mono font-bold text-right text-slate-900">
                          {formatBillSAR(b.totalAmount)}
                        </td>
                        <td className="p-3.5">
                          {b.matchingStatus === "MATCHED" ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <CheckCircle2 size={11} /> 3-Way Match Verified
                            </span>
                          ) : (
                            <button
                              onClick={() => toggleDiscrepancy(b.id)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-800 bg-rose-50 hover:bg-rose-100 px-2 py-0.5 rounded border border-rose-200 transition-colors cursor-pointer"
                              title="Click to view discrepancy breakdown"
                            >
                              <AlertTriangle size={11} className="text-rose-600" />
                              Tolerance Exceeded
                            </button>
                          )}
                        </td>
                        <td className="p-3.5">
                          <StatusBadge
                            status={b.status}
                            variant={b.status === "APPROVED" || b.status === "PAID" ? "success" : "error"}
                          />
                        </td>
                        <td className="p-3.5 text-right">
                          {isDiscrepant ? (
                            <button
                              onClick={() => toggleDiscrepancy(b.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <AlertTriangle size={12} className="text-rose-600" />
                              <span>{isExpanded ? "Hide Breakdown" : "Discrepancy Card"}</span>
                              {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            </button>
                          ) : b.status === "APPROVED" ? (
                            <button
                              onClick={() => handlePayBill(b)}
                              disabled={payingBillId === b.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <DollarSign size={12} />
                              <span>{payingBillId === b.id ? "Paying..." : "Pay Vendor Bill"}</span>
                            </button>
                          ) : b.status === "PAID" ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 font-mono">
                              <CheckCircle2 size={12} /> Settled (PAID)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono">Matched</span>
                          )}
                        </td>
                      </tr>

                      {/* Collapsible Discrepancy Breakdown Card */}
                      {isExpanded && (
                        <tr className="bg-rose-50/40">
                          <td colSpan={10} className="p-4 border-b border-rose-100">
                            <div className="bg-white rounded-xl border border-rose-200 p-4 space-y-3 shadow-xs">
                              <div className="flex items-start justify-between">
                                <div className="flex items-center gap-2">
                                  <div className="w-7 h-7 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                                    <AlertTriangle size={15} />
                                  </div>
                                  <div>
                                    <h4 className="text-xs font-bold text-rose-900">
                                      3-Way Matching Tolerance Violation Breakdown ({b.code})
                                    </h4>
                                    <p className="text-[11px] text-slate-500">
                                      Authorized PO: <strong className="font-mono text-slate-700">{b.po?.code || "N/A"}</strong> • Supplier Invoice: <strong className="font-mono text-slate-700">{b.vendorBillNo}</strong>
                                    </p>
                                  </div>
                                </div>
                                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">
                                  Strict SOCPA 0% Price / GRN Intake Rule
                                </span>
                              </div>

                              {b.matchNotes && (
                                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs font-mono text-rose-800">
                                  {b.matchNotes}
                                </div>
                              )}

                              {/* Detailed Item Breakdown */}
                              {b.billItems && b.billItems.length > 0 && (
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-[11px] border-collapse">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[9px] tracking-wider">
                                      <tr>
                                        <th className="p-2">Line Description</th>
                                        <th className="p-2 text-right">PO Authorized Price</th>
                                        <th className="p-2 text-right">Invoiced Unit Price</th>
                                        <th className="p-2 text-right">Price Variance</th>
                                        <th className="p-2 text-right">GRN Received Qty</th>
                                        <th className="p-2 text-right">Invoiced Qty</th>
                                        <th className="p-2">Discrepancy Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 font-mono">
                                      {b.billItems.map((bi: any, idx: number) => {
                                        const poItem = b.po?.items?.find((pi: any) => pi.id === bi.poItemId);
                                        const authRestricted = poItem ? isRestrictedVal(poItem.unitPrice) : false;
                                        const invRestricted = isRestrictedVal(bi.unitPrice);
                                        const authorizedPrice = poItem && !authRestricted && Number.isFinite(Number(poItem.unitPrice)) ? Number(poItem.unitPrice) : null;
                                        const receivedQty = poItem ? Number(poItem.receivedQuantity || 0) : null;
                                        const invoicedPrice = !invRestricted && Number.isFinite(Number(bi.unitPrice)) ? Number(bi.unitPrice) : null;
                                        const invoicedQty = Number(bi.quantityBilled || 0);

                                        const isPriceViolated = authorizedPrice !== null && invoicedPrice !== null && (invoicedPrice > authorizedPrice + 0.001);
                                        const isQtyViolated = receivedQty !== null && (invoicedQty > receivedQty + 0.0001);

                                        return (
                                          <tr key={idx} className={isPriceViolated || isQtyViolated ? "bg-rose-50/70" : "bg-white"}>
                                            <td className="p-2 font-sans font-bold text-slate-800">
                                              {poItem?.description || `PO Item ${bi.poItemId}`}
                                            </td>
                                            <td className="p-2 text-right text-slate-600">
                                              {authRestricted ? "Restricted" : authorizedPrice !== null ? `SAR ${authorizedPrice.toFixed(2)}` : "—"}
                                            </td>
                                            <td className={`p-2 text-right font-bold ${isPriceViolated ? "text-rose-700" : "text-slate-800"}`}>
                                              {invRestricted || invoicedPrice === null ? "Restricted" : `SAR ${invoicedPrice.toFixed(2)}`}
                                            </td>
                                            <td className="p-2 text-right">
                                              {authRestricted || invRestricted ? (
                                                "Restricted"
                                              ) : authorizedPrice !== null && invoicedPrice !== null ? (
                                                isPriceViolated ? (
                                                  <span className="text-rose-700 font-bold">
                                                    +SAR {(invoicedPrice - authorizedPrice).toFixed(2)}
                                                  </span>
                                                ) : (
                                                  <span className="text-emerald-700 font-bold">0.00%</span>
                                                )
                                              ) : "N/A"}
                                            </td>
                                            <td className="p-2 text-right text-slate-600">
                                              {receivedQty !== null ? `${receivedQty} units` : "0"}
                                            </td>
                                            <td className={`p-2 text-right font-bold ${isQtyViolated ? "text-rose-700" : "text-slate-800"}`}>
                                              {invoicedQty} units
                                            </td>
                                            <td className="p-2 font-sans">
                                              {isPriceViolated && isQtyViolated ? (
                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                                  Price & Qty Exceeded
                                                </span>
                                              ) : isPriceViolated ? (
                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                                  Price Mismatch (&gt;0%)
                                                </span>
                                              ) : isQtyViolated ? (
                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                                  Qty Exceeded GRN
                                                </span>
                                              ) : (
                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                                  Verified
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
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
