import React, { useState, useEffect, useMemo } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, DollarSign, CheckCircle2, AlertTriangle, Printer, Trash2, 
  Send, RefreshCw, Calendar, FileText, Ban, ShieldAlert, FileCheck2, Info,
  QrCode, FileCode, Download, ShieldCheck, Check, Building2, CreditCard, Receipt,
  Eye, Copy, X
} from "lucide-react";
import axios from "axios";
import QRCode from "qrcode";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { 
  WorkflowStepper, 
  getInvoiceWorkflowSteps,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  FormError,
  FormSuccess
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

// Strict SAR Currency Formatter
const formatSAR = (amount: number) => {
  return `SAR ${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

export default function InvoiceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeRole, setActiveRole] = useState<string>(() => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer");
  
  // Forms & Actions State
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number | "">("");
  const [paymentMethod, setPaymentMethod] = useState("Wire Transfer");
  const [paymentRef, setPaymentRef] = useState("");
  const [collectionDate, setCollectionDate] = useState(new Date().toISOString().split("T")[0]);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [selectedBankId, setSelectedBankId] = useState("");

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);

  // ZATCA XML Inspector Modal State
  const [showXmlModal, setShowXmlModal] = useState(false);
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [xmlLoading, setXmlLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  // ZATCA Credit Note (381) / Debit Note (383) State
  const [noteModalType, setNoteModalType] = useState<"381" | "383" | null>(null);
  const [noteAmount, setNoteAmount] = useState<string>("");
  const [noteReason, setNoteReason] = useState<string>("");

  const handleIssueAdjustmentNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteModalType || !noteReason.trim()) {
      setError("ZATCA [BR-KSA-17]: An adjustment reason is mandatory.");
      return;
    }
    setActionLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const endpoint = noteModalType === "381" ? `/api/finance/invoices/${id}/credit-note` : `/api/finance/invoices/${id}/debit-note`;
      const payload: any = { reason: noteReason.trim(), autoIssue: true };
      if (noteAmount && Number(noteAmount) > 0) {
        payload.amount = Number(noteAmount);
      }
      const res = await axios.post(endpoint, payload, { headers: { "x-user-role": getActiveRole() } });
      setNoteModalType(null);
      setNoteAmount("");
      setNoteReason("");
      setSuccess(
        `ZATCA ${noteModalType === "381" ? "Credit Note (381)" : "Debit Note (383)"} ${res.data.code} issued & posted to GL${res.data.journalEntry?.code ? ` (${res.data.journalEntry.code})` : ""}.`
      );
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue adjustment note.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleViewXml = async () => {
    setShowXmlModal(true);
    setXmlLoading(true);
    try {
      const res = await axios.get(`/api/finance/invoices/${id}/ubl-xml`, {
        responseType: "text",
      });
      setRawXml(res.data);
    } catch (err: any) {
      setRawXml(`<!-- Failed to fetch UBL XML: ${err.response?.data?.error || err.message} -->`);
    } finally {
      setXmlLoading(false);
    }
  };

  const handleCopyXml = () => {
    if (rawXml) {
      navigator.clipboard.writeText(rawXml);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const getActiveRole = () => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer";

  const fetchInvoice = async () => {
    try {
      const role = getActiveRole();
      setActiveRole(role);
      
      const res = await axios.get(`/api/finance/invoices/${id}`, {
        headers: { "x-user-role": role }
      });
      setInvoice(res.data);
      setError(null);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to load invoice details.");
    } finally {
      setLoading(false);
    }
  };

  const fetchBankAccounts = async () => {
    try {
      const role = getActiveRole();
      const res = await axios.get("/api/treasury/banks", {
        headers: { "x-user-role": role }
      });
      const list = Array.isArray(res.data) ? res.data : [];
      setBankAccounts(list.filter((b: any) => b.isActive !== false));
    } catch {
      setBankAccounts([]);
    }
  };

  useEffect(() => {
    fetchInvoice();
    fetchBankAccounts();
  }, [id, activeRole]);

  // Generate ZATCA Phase 2 QR Code Data URL (only when persisted ZATCA TLV QR exists)
  useEffect(() => {
    const persistedQr = invoice?.zatcaQrCode || invoice?.zatcaQr || "";
    if (persistedQr) {
      QRCode.toDataURL(persistedQr, {
        width: 140,
        margin: 1,
        color: {
          dark: "#0f172a",
          light: "#ffffff"
        }
      })
        .then(url => setQrCodeDataUrl(url))
        .catch(() => setQrCodeDataUrl(null));
    } else {
      setQrCodeDataUrl(null);
    }
  }, [invoice]);

  // Is value masked for active role?
  const isCostMasked = shouldMask(activeRole, "finance_totals");

  const handleDownloadPdf = async () => {
    setActionLoading(true);
    setError(null);
    try {
      const role = getActiveRole();
      const res = await axios.get(`/api/finance/invoices/${id}/pdf`, {
        headers: { "x-user-role": role },
        responseType: "blob"
      });
      
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", `GCM_INVOICE_${invoice?.code || id}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to download official PDF voucher.");
    } finally {
      setActionLoading(false);
    }
  };

  const formatJournalSummary = (jv: any) => {
    if (!jv?.code) return "";
    const lineSummary = Array.isArray(jv.lines) && jv.lines.length > 0
      ? jv.lines
          .map((l: any) => `${l.debit > 0 ? "Dr" : "Cr"} ${l.account?.code || l.accountId} (${formatSAR(l.debit > 0 ? l.debit : l.credit)})`)
          .join(" / ")
      : "";
    return ` Journal Voucher ${jv.code}${lineSummary ? `: ${lineSummary}` : ""} posted.`;
  };

  const handleIssueInvoice = async () => {
    setActionLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const role = getActiveRole();
      const res = await axios.post(`/api/finance/invoices/${id}/issue`, {}, {
        headers: { "x-user-role": role }
      });
      const modeLabel = res.data?.zatcaSimulationMode ? "ZATCA Sandbox Simulation" : "ZATCA Phase 2 Live Gateway";
      setSuccess(`Invoice issued via ${modeLabel}.${formatJournalSummary(res.data?.journalEntry)}`);
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue invoice.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleZatcaSign = async () => {
    setActionLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const role = getActiveRole();
      const res = await axios.post(`/api/finance/invoices/${id}/zatca-sign`, {}, {
        headers: { "x-user-role": role }
      });
      const modeLabel = res.data?.simulationMode ? "ZATCA Sandbox Simulation" : "ZATCA Phase 2 Live Gateway";
      setSuccess(`Invoice signed via ${modeLabel} (${res.data?.clearanceStatus || "CLEARED"}).${formatJournalSummary(res.data?.journalEntry)}`);
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || err.response?.data?.details || "Failed to sign with ZATCA Phase 2.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) {
      setError("Please provide an auditor cancellation reason.");
      return;
    }
    setActionLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const role = getActiveRole();
      await axios.post(`/api/finance/invoices/${id}/cancel`, { cancelReason }, {
        headers: { "x-user-role": role }
      });
      setShowCancelForm(false);
      setCancelReason("");
      setSuccess("Invoice draft successfully cancelled and voided from Accounts Receivable.");
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to cancel invoice.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleDownloadUblXml = async () => {
    if (!invoice?.id) return;
    try {
      const resourcePath = `/api/finance/invoices/${invoice.id}/ubl-xml`;
      const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
      const scopedToken = tokenRes.data.downloadToken;
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank");
    } catch (err: any) {
      setError(err?.response?.data?.error || "Failed to generate secure UBL XML download link.");
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentAmount || Number(paymentAmount) <= 0) {
      setError("Please specify a valid payment amount greater than zero.");
      return;
    }
    setActionLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const role = getActiveRole();
      const res = await axios.post(`/api/finance/invoices/${id}/payments`, {
        amount: parseFloat(String(paymentAmount)),
        paymentMethod,
        reference: paymentRef || "SAMA Bank Wire",
        paymentDate: collectionDate,
        bankAccountId: selectedBankId || undefined,
      }, {
        headers: { "x-user-role": role }
      });
      setShowPaymentForm(false);
      setPaymentAmount("");
      setPaymentRef("");
      setSelectedBankId("");
      setSuccess(`Payment of ${formatSAR(Number(paymentAmount))} recorded successfully${selectedBankId ? " & Treasury Bank synced" : ""}.${formatJournalSummary(res.data?.journalEntry)}`);
      await Promise.all([fetchInvoice(), fetchBankAccounts()]);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record payment collection.");
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    const latestPayment = (invoice.payments || [])
    .slice()
    .sort((a: any, b: any) => {
      const ta = new Date(a.paymentDate || a.createdAt || 0).getTime();
      const tb = new Date(b.paymentDate || b.createdAt || 0).getTime();
      return tb - ta;
    })[0];
  const latestPaymentTimestamp = latestPayment?.paymentDate || latestPayment?.createdAt || invoice.updatedAt || invoice.createdAt;

  return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Loading invoice dossier...
      </div>
    );
  }

  if (!invoice) {
    const latestPayment = (invoice.payments || [])
    .slice()
    .sort((a: any, b: any) => {
      const ta = new Date(a.paymentDate || a.createdAt || 0).getTime();
      const tb = new Date(b.paymentDate || b.createdAt || 0).getTime();
      return tb - ta;
    })[0];
  const latestPaymentTimestamp = latestPayment?.paymentDate || latestPayment?.createdAt || invoice.updatedAt || invoice.createdAt;

  return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertTriangle}
          title="Invoice Not Found"
          description="The requested customer invoice could not be located in the financial database."
          action={
            <ActionButton variant="primary" onClick={() => navigate("/finance?tab=invoices")} icon={ArrowLeft}>
              Return to Invoices Ledger
            </ActionButton>
          }
        />
      </div>
    );
  }

  const totalPaid = invoice.payments?.reduce((sum: number, p: any) => {
    const amt = Number(p.amount);
    return sum + (Number.isFinite(amt) ? amt : 0);
  }, 0) || 0;
  const netAmount = Number.isFinite(Number(invoice.amount)) ? Number(invoice.amount) : 0;
  const vatAmount =
    invoice.vatAmount !== undefined && invoice.vatAmount !== null && Number.isFinite(Number(invoice.vatAmount))
      ? Number(invoice.vatAmount)
      : netAmount * 0.15;
  const totalWithVat =
    invoice.grossAmount !== undefined && invoice.grossAmount !== null && Number.isFinite(Number(invoice.grossAmount))
      ? Number(invoice.grossAmount)
      : netAmount + vatAmount;
  const balanceDue = Math.max(0, totalWithVat - totalPaid);

  const activeWorkflowStep = invoice.status === "DRAFT" ? "draft" :
    invoice.status === "PAID" ? "payment" :
    invoice.status === "CANCELLED" ? "audit" :
    invoice.zatcaClearanceStatus === "CLEARED" ? "zatca" : "issue";

  const latestPayment = (invoice.payments || [])
    .slice()
    .sort((a: any, b: any) => {
      const ta = new Date(a.paymentDate || a.createdAt || 0).getTime();
      const tb = new Date(b.paymentDate || b.createdAt || 0).getTime();
      return tb - ta;
    })[0];
  const latestPaymentTimestamp = latestPayment?.paymentDate || latestPayment?.createdAt || invoice.updatedAt || invoice.createdAt;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={error} />
      <FormSuccess message={success} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Finance & Compliance", href: "/finance" },
              { label: "Tax Invoices", href: "/finance?tab=invoices" },
              { label: invoice.code }
            ]} 
          />
          <div className="flex items-center gap-2.5 flex-wrap mt-1">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
              Invoice {invoice.code}
            </h1>
            <span className="font-mono text-xs font-semibold bg-indigo-50 text-brand-purple px-2.5 py-0.5 rounded-lg border border-indigo-200/80">
              {invoice.isIssued ? "OFFICIAL TAX INVOICE" : "DRAFT INVOICE"}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Customer: <strong className="font-semibold text-slate-900">{invoice.client?.name || "Corporate Client"}</strong> • Issued: {formatSafe(invoice.createdAt, "PPP")}
          </p>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={() => navigate("/finance?tab=invoices")}
          >
            Back to Invoices
          </ActionButton>

          <ActionButton
            variant="outline"
            icon={Download}
            onClick={handleDownloadPdf}
            loading={actionLoading}
            title="Download Official ZATCA PDF Voucher"
          >
            Download Official PDF
          </ActionButton>

          {/* Download UBL 2.1 XML */}
          <button
            type="button"
            onClick={handleDownloadUblXml}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary text-xs font-bold rounded-lg transition-colors shadow-2xs cursor-pointer"
            title="Download compliant UBL 2.1 Tax Invoice XML (388)"
          >
            <Download size={14} className="text-emerald-600" /> Download UBL XML
          </button>

          {/* Inspect UBL 2.1 XML Modal Trigger */}
          <button
            type="button"
            onClick={handleViewXml}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary text-xs font-bold rounded-lg transition-colors shadow-2xs"
            title="Inspect compliant UBL 2.1 Tax Invoice XML (388)"
          >
            <Eye size={14} className="text-brand-purple" /> Inspect UBL XML
          </button>

          {/* ZATCA Phase 2 Cryptographic Sign Trigger */}
          {invoice.status !== "CANCELLED" && (
            <ActionButton
              variant="outline"
              icon={ShieldCheck}
              onClick={handleZatcaSign}
              loading={actionLoading}
              title="Cryptographically Sign with ZATCA Phase 2 (Tags 1-9 & UBL XML)"
              className="text-emerald-700 border-emerald-200 hover:bg-emerald-50"
            >
              {invoice.zatcaClearanceStatus === "CLEARED" ? "Re-Sign ZATCA Phase 2" : "ZATCA Phase 2 Sign"}
            </ActionButton>
          )}

          {/* Issue & Post to GL Trigger */}
          {!invoice.isIssued && invoice.status !== "CANCELLED" && (
            <ActionButton
              variant="primary"
              icon={Send}
              onClick={handleIssueInvoice}
              loading={actionLoading}
            >
              Issue & Post to GL (ZATCA)
            </ActionButton>
          )}

          {/* Record Payment Trigger */}
          {invoice.isIssued && invoice.status !== "PAID" && invoice.status !== "CANCELLED" && (
            <ActionButton
              variant="primary"
              icon={DollarSign}
              onClick={() => {
                setShowPaymentForm(true);
                setShowCancelForm(false);
                setPaymentAmount(balanceDue);
              }}
              className="bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200"
            >
              Record Payment Collection
            </ActionButton>
          )}

          {/* Credit Note (381) & Debit Note (383) Triggers for Issued Tax Invoices */}
          {invoice.isIssued && invoice.invoiceTypeCode === "388" && (
            <>
              <ActionButton
                variant="outline"
                icon={FileCode}
                onClick={() => {
                  setNoteModalType("381");
                  setNoteAmount(String(invoice.amount || ""));
                  setNoteReason("");
                }}
                className="text-amber-700 border-amber-200 hover:bg-amber-50"
              >
                Issue Credit Note (381)
              </ActionButton>
              <ActionButton
                variant="outline"
                icon={FileCode}
                onClick={() => {
                  setNoteModalType("383");
                  setNoteAmount("");
                  setNoteReason("");
                }}
                className="text-indigo-700 border-indigo-200 hover:bg-indigo-50"
              >
                Issue Debit Note (383)
              </ActionButton>
            </>
          )}

          {/* Cancel Invoice Trigger (Draft / Unissued invoices only; issued invoices require Credit Note) */}
          {!invoice.isIssued && invoice.status !== "CANCELLED" && (
            <ActionButton
              variant="outline"
              icon={Ban}
              onClick={() => {
                setShowCancelForm(true);
                setShowPaymentForm(false);
              }}
              className="text-rose-700 border-rose-200 hover:bg-rose-50"
            >
              Cancel Draft
            </ActionButton>
          )}
        </div>
      </div>

      {/* Persistent 5-Step Pipeline */}
      <WorkflowStepper 
        title="Official Tax Invoice Lifecycle & ZATCA Fatoorah Clearance Pipeline"
        steps={getInvoiceWorkflowSteps(invoice.id, invoice.status, activeWorkflowStep)} 
      />

      {/* Inline ZATCA Credit Note (381) / Debit Note (383) Form */}
      {noteModalType && (
        <form onSubmit={handleIssueAdjustmentNote} className="bg-amber-50/70 border border-amber-300 rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-amber-950">
              {noteModalType === "381"
                ? `Issue ZATCA Credit Note (Type 381) against ${invoice.code}`
                : `Issue ZATCA Debit Note (Type 383) against ${invoice.code}`}
            </h3>
            <button type="button" onClick={() => setNoteModalType(null)} className="text-xs font-bold text-slate-600 hover:text-slate-900">
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Net Adjustment Amount (SAR, Ex-VAT)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={noteAmount}
                onChange={(e) => setNoteAmount(e.target.value)}
                placeholder={noteModalType === "381" ? `Max ${invoice.amount}` : "Enter additional amount"}
                className="w-full px-3 py-2 bg-white border border-amber-200 rounded-lg text-xs font-mono font-bold"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">ZATCA BR-KSA-17 Mandatory Reason *</label>
              <input
                required
                value={noteReason}
                onChange={(e) => setNoteReason(e.target.value)}
                placeholder="e.g., Goods returned / Price adjustment / Billing correction"
                className="w-full px-3 py-2 bg-white border border-amber-200 rounded-lg text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <ActionButton variant="outline" onClick={() => setNoteModalType(null)}>Cancel</ActionButton>
            <ActionButton variant="primary" type="submit" disabled={actionLoading}>
              {actionLoading ? "Issuing..." : `Issue & Post ${noteModalType === "381" ? "Credit Note (381)" : "Debit Note (383)"}`}
            </ActionButton>
          </div>
        </form>
      )}

      {/* Linked Original Invoice or Adjustment Notes (381/383) Banner */}
      {(invoice.originalInvoice || (Array.isArray(invoice.adjustmentNotes) && invoice.adjustmentNotes.length > 0)) && (
        <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          {invoice.originalInvoice && (
            <div>
              <span className="font-bold text-indigo-900">
                {invoice.invoiceTypeCode === "381" ? "Credit Note (Type 381)" : "Debit Note (Type 383)"} linked to Original Invoice:{" "}
              </span>
              <Link to={`/finance/invoices/${invoice.originalInvoice.id}`} className="font-mono font-bold text-brand-purple hover:underline">
                {invoice.originalInvoice.code}
              </Link>
              {invoice.adjustmentReason && <span className="text-slate-600 ml-2">— {invoice.adjustmentReason}</span>}
            </div>
          )}
          {Array.isArray(invoice.adjustmentNotes) && invoice.adjustmentNotes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-indigo-900">Linked Credit/Debit Notes:</span>
              {invoice.adjustmentNotes.map((n: any) => (
                <Link
                  key={n.id}
                  to={`/finance/invoices/${n.id}`}
                  className="px-2.5 py-1 bg-white border border-indigo-200 rounded-lg font-mono font-bold text-[11px] text-brand-purple hover:bg-indigo-100"
                >
                  {n.code} (Type {n.invoiceTypeCode} • {formatSAR(n.grossAmount)})
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4-Card Overview SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Invoice Status"
          value={invoice.status}
          icon={invoice.status === "PAID" ? CheckCircle2 : Receipt}
          color={invoice.status === "PAID" ? "green" : invoice.status === "UNPAID" ? "blue" : "slate"}
        />
        <SummaryCard
          title="Net Subtotal (Ex-VAT)"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(netAmount)}
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title="Standard 15% KSA VAT"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(vatAmount)}
          icon={ShieldCheck}
          color="blue"
        />
        <SummaryCard
          title="Gross Total Due"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(totalWithVat)}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Inline Payment Collection Drawer / Form */}
      {showPaymentForm && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 shadow-xs space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-emerald-200 pb-3">
            <h3 className="text-sm font-bold text-emerald-950 uppercase tracking-wide flex items-center gap-2">
              <DollarSign size={16} className="text-emerald-700" />
              Record Client SAMA Bank Payment Collection
            </h3>
            <button
              onClick={() => setShowPaymentForm(false)}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              Close Drawer
            </button>
          </div>

          <form onSubmit={handleRecordPayment} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Payment Amount (SAR) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="0.01"
                  max={balanceDue}
                  step="any"
                  value={paymentAmount}
                  onChange={e => setPaymentAmount(parseFloat(e.target.value) || "")}
                  className="w-full text-xs font-mono font-bold bg-white border border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  placeholder={`Max: ${balanceDue.toFixed(2)}`}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={e => setPaymentMethod(e.target.value)}
                  className="w-full text-xs font-bold bg-white border border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600 cursor-pointer"
                >
                  <option value="Wire Transfer">SAMA Bank Wire Transfer (IBAN)</option>
                  <option value="Bank Cheque">Bank Certified Cheque</option>
                  <option value="SADAD">SADAD Online Biller</option>
                  <option value="Cash">Cash Receipt Voucher</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Deposit Bank Account (Optional)
                </label>
                <select
                  value={selectedBankId}
                  onChange={e => setSelectedBankId(e.target.value)}
                  className="w-full text-xs font-bold bg-white border border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600 cursor-pointer"
                >
                  <option value="">GL 1010 Only (No Bank Link)</option>
                  {bankAccounts.map((bk: any) => (
                    <option key={bk.id} value={bk.id}>
                      {bk.bankName} — {bk.accountName}{isCostMasked ? "" : ` (${formatSAR(bk.currentBalance)})`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Bank Reference / Wire Transaction ID
                </label>
                <input
                  type="text"
                  placeholder="e.g. RIBL-TRX-9941028"
                  value={paymentRef}
                  onChange={e => setPaymentRef(e.target.value)}
                  className="w-full text-xs font-mono bg-white border border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-emerald-900 uppercase mb-1">
                  Payment Date
                </label>
                <input
                  type="date"
                  required
                  value={collectionDate}
                  onChange={e => setCollectionDate(e.target.value)}
                  className="w-full text-xs font-mono bg-white border border-emerald-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div className="p-3 bg-white/70 rounded-xl border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between">
              <span>
                <strong>General Ledger Notice:</strong> Recording this collection will automatically post <span className="font-mono font-bold">Debit 1010 Cash and Bank Balances / Credit 1200 Accounts Receivable</span>.
              </span>
              <div className="flex gap-2 shrink-0">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setShowPaymentForm(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton
                  type="submit"
                  variant="primary"
                  loading={actionLoading}
                  className="bg-emerald-600 hover:bg-emerald-700"
                  icon={Check}
                >
                  Confirm & Post Payment
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Inline Cancellation Drawer / Form */}
      {showCancelForm && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 shadow-xs space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-rose-200 pb-3">
            <h3 className="text-sm font-bold text-rose-950 uppercase tracking-wide flex items-center gap-2">
              <Ban size={16} className="text-rose-700" />
              Cancel Customer Invoice Audit Statement
            </h3>
            <button
              onClick={() => setShowCancelForm(false)}
              className="text-xs font-bold text-rose-700 hover:underline"
            >
              Close
            </button>
          </div>

          <form onSubmit={handleCancelInvoice} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold text-rose-900 uppercase mb-1">
                Auditor Cancellation Reason <span className="text-red-500">*</span>
              </label>
              <textarea
                required
                rows={2}
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                placeholder="State the audit reason for legally voiding this invoice (e.g. Scope revised by client, incorrect milestone percentage)..."
                className="w-full text-xs font-medium bg-white border border-rose-300 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-1 focus:ring-rose-600"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-rose-700 italic">
                * Cancelling returns any associated milestone or timesheet records back to PENDING so they can be re-billed.
              </span>
              <div className="flex gap-2">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setShowCancelForm(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton
                  type="submit"
                  variant="danger"
                  loading={actionLoading}
                  icon={Ban}
                >
                  Void & Cancel Invoice
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Inline ZATCA Phase 2 UBL 2.1 XML Inspector Card */}
      {showXmlModal && (
        <div className="w-full bg-white rounded-xl border border-brand-border shadow-sm overflow-hidden animate-fade-in space-y-0">
          <div className="px-6 py-4 border-b border-brand-border flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-2">
              <FileCode className="text-emerald-600" size={20} />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  ZATCA Phase 2 UBL 2.1 Tax Invoice XML Inspector
                </h3>
                <p className="text-[11px] text-slate-500 font-mono">
                  Invoice: {invoice.code} • UUID: {invoice.zatcaUuid || "Pre-Issuance"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyXml}
                disabled={xmlLoading || !rawXml}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 hover:bg-white text-slate-700 transition-colors shadow-2xs cursor-pointer"
              >
                {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                {copied ? "Copied!" : "Copy XML"}
              </button>
              <button
                type="button"
                onClick={handleDownloadUblXml}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors shadow-2xs cursor-pointer"
              >
                <Download size={14} /> Download File
              </button>
              <button
                type="button"
                onClick={() => setShowXmlModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="p-4 overflow-auto bg-slate-950 font-mono text-xs text-emerald-400 leading-relaxed select-all max-h-[500px]">
            {xmlLoading ? (
              <div className="text-slate-400 p-8 text-center flex items-center justify-center gap-2">
                <RefreshCw className="animate-spin text-emerald-500" size={18} />
                Generating ZATCA Phase 2 XML...
              </div>
            ) : (
              <pre className="whitespace-pre overflow-x-auto text-[11px]">{rawXml}</pre>
            )}
          </div>
          <div className="px-6 py-2.5 bg-slate-100 border-t border-slate-200 text-[11px] text-slate-600 flex items-center justify-between">
            <span>Standard: UBL 2.1 (OASIS) • ZATCA Subtype 0100000 / 0200000 • Code 388</span>
            <span className="font-semibold text-emerald-700">Phase 2 Enveloped XAdES Compliant</span>
          </div>
        </div>
      )}

      {/* Main Content Grid: Left (Lines & History) + Right (ZATCA Stamp & Details) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2 cols): BoQ Lines & Payment History */}
        <div className="lg:col-span-2 space-y-6">
          {/* Bill of Quantities Line Items Table */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2 border-b border-brand-border pb-3">
              <FileText size={16} className="text-brand-purple" />
              Billable Deliverables & Scope of Work (BoQ)
            </h3>

            <div className="overflow-x-auto rounded-xl border border-brand-border">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                    <th className="p-3.5">Deliverable Scope Description</th>
                    <th className="p-3.5">Quantity</th>
                    <th className="p-3.5">Unit Price</th>
                    <th className="p-3.5">15% VAT</th>
                    <th className="p-3.5 text-right">Line Total Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {Array.isArray(invoice.lines) && invoice.lines.length > 0 ? (
                    invoice.lines.map((ln: any, idx: number) => {
                      const qty = Number.isFinite(Number(ln.quantity)) ? Number(ln.quantity) : 1;
                      const unit = Number.isFinite(Number(ln.unitPrice)) ? Number(ln.unitPrice) : 0;
                      const lineNet = Number.isFinite(Number(ln.lineExtensionAmount)) ? Number(ln.lineExtensionAmount) : (qty * unit);
                      const lineVat = Number.isFinite(Number(ln.taxAmount))
                        ? Number(ln.taxAmount)
                        : Number.isFinite(Number(ln.vatAmount))
                        ? Number(ln.vatAmount)
                        : (lineNet * (Number.isFinite(Number(ln.vatRate)) ? Number(ln.vatRate) : 0.15));
                      const lineGross = Number.isFinite(Number(ln.roundingAmount))
                        ? Number(ln.roundingAmount)
                        : Number.isFinite(Number(ln.grossAmount))
                        ? Number(ln.grossAmount)
                        : (lineNet + lineVat);
                      const latestPayment = (invoice.payments || [])
    .slice()
    .sort((a: any, b: any) => {
      const ta = new Date(a.paymentDate || a.createdAt || 0).getTime();
      const tb = new Date(b.paymentDate || b.createdAt || 0).getTime();
      return tb - ta;
    })[0];
  const latestPaymentTimestamp = latestPayment?.paymentDate || latestPayment?.createdAt || invoice.updatedAt || invoice.createdAt;

  return (
                        <tr key={ln.id || idx} className="hover:bg-slate-50/70 transition-colors">
                          <td className="p-3.5 font-bold text-slate-800">
                            {ln.name || ln.description || `Line ${idx + 1}`}
                            {ln.description && ln.name && ln.description !== ln.name && (
                              <div className="text-[11px] font-normal text-slate-500 mt-0.5">{ln.description}</div>
                            )}
                          </td>
                          <td className="p-3.5 font-mono text-slate-600">{qty.toFixed(2)}</td>
                          <td className="p-3.5 font-mono text-slate-800">
                            {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(unit)}
                          </td>
                          <td className="p-3.5 font-mono text-slate-600">
                            {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(lineVat)}
                          </td>
                          <td className="p-3.5 font-mono font-semibold text-sm text-emerald-800 text-right">
                            {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(lineGross)}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 font-bold text-slate-800">
                        {invoice.request?.description || invoice.invoiceReadyRecord?.description || "Professional Contractual Execution Deliverables"}
                      </td>
                      <td className="p-3.5 font-mono text-slate-600">1.00 Lot</td>
                      <td className="p-3.5 font-mono text-slate-800">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(netAmount)}
                      </td>
                      <td className="p-3.5 font-mono text-slate-600">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(vatAmount)}
                      </td>
                      <td className="p-3.5 font-mono font-semibold text-sm text-emerald-800 text-right">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(totalWithVat)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Balances Summary */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-xs">
              <div className="flex items-center gap-6">
                <div>
                  <span className="text-slate-500 font-sans block text-[11px] uppercase font-bold">Total Paid</span>
                  <span className="font-semibold text-emerald-700 text-sm">{formatSAR(totalPaid)}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-sans block text-[11px] uppercase font-bold">Remaining Balance Due</span>
                  <span className="font-semibold text-rose-700 text-sm">{formatSAR(balanceDue)}</span>
                </div>
              </div>
              <span className="font-sans font-bold text-slate-700">
                Payment Terms: Net 30 Days via SAMA Transfer
              </span>
            </div>
          </div>

          {/* Payment Collections History */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2 border-b border-brand-border pb-3">
              <CreditCard size={16} className="text-brand-purple" />
              Collections & SAMA Wire Receipts History
            </h3>

            {(!invoice.payments || invoice.payments.length === 0) ? (
              <div className="p-8 text-center text-xs text-slate-400 italic">
                No payment collections logged for this invoice yet.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-brand-border">
                <table className="w-full text-start text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                      <th className="p-3.5">Receipt Code</th>
                      <th className="p-3.5">Payment Method</th>
                      <th className="p-3.5">Collected Amount</th>
                      <th className="p-3.5 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {invoice.payments.map((p: any) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          {p.code}
                        </td>
                        <td className="p-3.5 font-bold text-slate-800">
                          {p.paymentMethod || "Bank Wire Transfer"}
                        </td>
                        <td className="p-3.5 font-mono font-semibold text-emerald-700">
                          {formatSAR(Number(p.amount || 0))}
                        </td>
                        <td className="p-3.5 font-mono text-slate-500 text-right">
                          {formatSafe(p.createdAt, "yyyy-MM-dd HH:mm:ss")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Column (1 col): ZATCA Stamp & QR Card + Partner Metadata */}
        <div className="space-y-6">
          {/* ZATCA Phase 2 Cryptographic Stamp & QR Card */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="border-b border-brand-border pb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                <FileCode size={16} className="text-emerald-700" />
                ZATCA Phase 2 Fatoorah
              </h3>
              {invoice.zatcaClearanceStatus === "CLEARED" ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  <CheckCircle2 size={11} /> Phase 2 Cleared
                </span>
              ) : invoice.isIssued ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-800 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                  <ShieldCheck size={11} /> Cryptographic TLV
                </span>
              ) : (
                <span className="text-[11px] font-bold text-slate-400">Pre-Issuance</span>
              )}
            </div>

            {/* QR Code Display */}
            <div className="flex flex-col items-center justify-center p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              {qrCodeDataUrl ? (
                <img
                  src={qrCodeDataUrl}
                  alt="ZATCA Phase 2 TLV QR Code"
                  className="w-32 h-32 rounded-lg border border-slate-300 shadow-xs mb-2"
                />
              ) : (
                <div className="w-32 h-32 rounded-lg bg-slate-200 flex items-center justify-center text-slate-400 mb-2">
                  <QrCode size={40} />
                </div>
              )}
              <span className="text-[11px] font-mono font-bold text-slate-600 block">
                {qrCodeDataUrl ? "ZATCA Cryptographic TLV Stamp" : "Pending ZATCA Signing"}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                Seller VAT: {invoice.company?.vatNumber || "Not Configured"}
              </span>
            </div>

            {/* Cryptographic Hash Snippet */}
            <div className="space-y-2 text-xs font-mono">
              <div className="p-2.5 bg-slate-900 rounded-lg text-slate-200 overflow-x-auto text-[11px] leading-relaxed">
                <span className="text-slate-500 block text-[11px] uppercase font-sans font-bold mb-1">
                  SHA-256 Invoice Hash (PIH Chain):
                </span>
                {invoice.zatcaInvoiceHash || "Not signed yet — issue invoice to compute cryptographic hash"}
              </div>

              {invoice.zatcaUuid && (
                <div className="p-2 bg-slate-100 rounded-lg text-slate-700 text-[11px] break-all">
                  <span className="text-slate-500 font-sans block text-[11px] font-bold">ZATCA UUID:</span>
                  {invoice.zatcaUuid}
                </div>
              )}
            </div>

            {/* Inspect / Download UBL XML actions inside card */}
            <div className="pt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={handleViewXml}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shadow-2xs"
              >
                <Eye size={13} className="text-brand-purple" /> Inspect XML
              </button>
              <button
                type="button"
                onClick={handleDownloadUblXml}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors shadow-2xs cursor-pointer"
              >
                <Download size={13} /> Download
              </button>
            </div>
          </div>

          {/* Customer Client Entity Details Card */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2 border-b border-brand-border pb-3">
              <Building2 size={16} className="text-brand-purple" />
              Customer Commercial Record
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Company Name:</span>
                <span className="font-bold text-slate-900">{invoice.client?.name || "Corporate Client"}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 font-mono">
                <span className="text-slate-500 font-sans font-medium">CR Registration:</span>
                <span className="font-bold text-slate-900">{invoice.client?.crNumber || invoice.client?.cr_number || "Not Provided"}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 font-mono">
                <span className="text-slate-500 font-sans font-medium">VAT Identification:</span>
                <span className="font-bold text-slate-900">{invoice.client?.vatNumber || invoice.client?.vat_number || "Not Provided"}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500 font-medium">Worksite / City:</span>
                <span className="font-bold text-slate-900">{invoice.client?.city || "—"}</span>
              </div>
            </div>
          </div>

          {/* Actual Posted General Ledger Entries */}
          {Array.isArray(invoice.journalEntries) && invoice.journalEntries.length > 0 && (
            <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2 border-b border-brand-border pb-3">
                <Receipt size={16} className="text-emerald-600" />
                Posted General Ledger Vouchers ({invoice.journalEntries.length})
              </h3>
              <div className="space-y-2.5 text-xs">
                {invoice.journalEntries.map((jv: any) => (
                  <div key={jv.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-bold text-brand-purple">{jv.code}</span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">{jv.status}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">{jv.description}</div>
                    <div className="space-y-0.5 pt-1 border-t border-slate-200/70 font-mono text-[11px]">
                      {(jv.lines || []).map((l: any) => (
                        <div key={l.id} className="flex justify-between text-slate-700">
                          <span>{l.account?.code} {l.account?.name}</span>
                          <span className="font-bold">
                            {Number(l.debit) > 0 ? `Dr ${formatSAR(l.debit)}` : `Cr ${formatSAR(l.credit)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Statutory SOCPA Audit Trail Timeline */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2 border-b border-brand-border pb-3">
              <ShieldCheck size={16} className="text-brand-purple" />
              Statutory SOCPA Audit Trail
            </h3>

            <div className="space-y-3 relative border-l-2 border-slate-200 ml-2 pl-4 text-xs">
              <div className="relative">
                <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-emerald-600 ring-4 ring-white"></span>
                <span className="font-bold text-slate-900 block">Invoice Created</span>
                <span className="text-[11px] text-slate-400 font-mono">{formatSafe(invoice.createdAt, "yyyy-MM-dd HH:mm")}</span>
              </div>

              {invoice.isIssued && (
                <div className="relative">
                  <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-blue-600 ring-4 ring-white"></span>
                  <span className="font-bold text-slate-900 block">ZATCA Phase 2 Cleared & GL Posted</span>
                  <span className="text-[11px] text-slate-400 font-mono">{formatSafe(invoice.updatedAt, "yyyy-MM-dd HH:mm")}</span>
                </div>
              )}

              {totalPaid > 0 && (
                <div className="relative">
                  <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-emerald-600 ring-4 ring-white"></span>
                  <span className="font-bold text-slate-900 block">Payment Collection Logged ({formatSAR(totalPaid)})</span>
                  <span className="text-[11px] text-slate-400 font-mono">{formatSafe(latestPaymentTimestamp, "yyyy-MM-dd HH:mm")}</span>
                </div>
              )}

              {invoice.status === "CANCELLED" && (
                <div className="relative">
                  <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-rose-600 ring-4 ring-white"></span>
                  <span className="font-bold text-rose-800 block">Invoice Cancelled & Voided</span>
                  <span className="text-[11px] text-rose-500 font-mono">{invoice.cancelReason || "Audit void"}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
