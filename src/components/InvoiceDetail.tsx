import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { 
  ArrowLeft, DollarSign, CheckCircle2, AlertTriangle, Printer, Trash2, 
  Send, RefreshCw, Calendar, FileText, Ban, ShieldAlert, FileCheck2, Info,
  QrCode, FileCode
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { WorkflowStepper, getInvoiceWorkflowSteps } from "./SharedComponents";

export default function InvoiceDetail() {
  const { id } = useParams();
  const [invoice, setInvoice] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeRole, setActiveRole] = useState<string>("Admin");
  
  // Forms & Actions State
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState(0);
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const getActiveRole = () => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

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

  useEffect(() => {
    fetchInvoice();
    // Listen for role updates
    const interval = setInterval(() => {
      const storedRole = getActiveRole();
      if (storedRole !== activeRole) {
        fetchInvoice();
      }
    }, 1500);
    return () => clearInterval(interval);
  }, [id, activeRole]);

  // Is value masked for active role?
  const isMasked = activeRole === "Project Manager" || activeRole === "Supervisor";

  const renderValue = (val: number, isCurrency = true) => {
    if (isMasked) {
      return "●●●●●●";
    }
    return isCurrency 
      ? `SR ${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : val.toLocaleString();
  };

  const handleDownloadPdf = async () => {
    setActionLoading(true);
    setError(null);
    try {
      await downloadAuthenticatedFile(`/api/finance/invoices/${id}/pdf`, `invoice-${invoice.code}.pdf`);
    } catch (err: any) {
      setError(err?.message || err?.response?.data?.error || "Failed to download PDF.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleIssueInvoice = async () => {
    setActionLoading(true);
    setError(null);
    try {
      const role = getActiveRole();
      await axios.post(`/api/finance/invoices/${id}/issue`, {}, {
        headers: { "x-user-role": role }
      });
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue invoice.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) {
      setError("Please provide a reason for cancellation.");
      return;
    }
    setActionLoading(true);
    setError(null);
    try {
      const role = getActiveRole();
      await axios.post(`/api/finance/invoices/${id}/cancel`, { cancelReason }, {
        headers: { "x-user-role": role }
      });
      setShowCancelForm(false);
      setCancelReason("");
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to cancel invoice.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paymentAmount <= 0) {
      setError("Please specify a valid payment amount.");
      return;
    }
    
    setActionLoading(true);
    setError(null);
    try {
      const role = getActiveRole();
      await axios.post(`/api/finance/invoices/${id}/payments`, { amount: paymentAmount }, {
        headers: { "x-user-role": role }
      });
      setShowPaymentForm(false);
      setPaymentAmount(0);
      await fetchInvoice();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record payment.");
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500 my-6">
        <RefreshCw className="animate-spin text-emerald-600 mx-auto mb-3" size={32} />
        <p className="font-semibold">Loading official invoice details...</p>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="w-full bg-white rounded-xl border border-slate-200 p-12 text-center text-rose-500 my-6">
        <AlertTriangle className="mx-auto mb-3" size={32} />
        <p className="font-semibold text-lg">Invoice Not Found</p>
        <p className="text-slate-500 text-sm mt-1">This invoice may have been deleted, or your current role is unauthorized to view it.</p>
        <Link to="/finance" className="inline-block mt-4 text-sm text-emerald-600 hover:underline">Return to Finance Hub</Link>
      </div>
    );
  }

  const totalPaid = invoice.payments?.reduce((sum: number, p: any) => sum + p.amount, 0) || 0;
  const balanceDue = invoice.amount - totalPaid;

  // Standard Gulf VAT calculations: Net Amount, VAT (15%), Total Amount (Net + VAT)
  const netAmount = invoice.amount;
  const vatAmount = netAmount * 0.15;
  const totalWithVat = netAmount + vatAmount;

  const activeWorkflowStep = invoice.status === "DRAFT" ? "draft" :
    invoice.status === "PAID" ? "payment" :
    invoice.status === "CANCELLED" ? "audit" :
    invoice.zatcaQr ? "zatca" : "issue";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <WorkflowStepper steps={getInvoiceWorkflowSteps(invoice.id, invoice.status, activeWorkflowStep)} />

      {/* Pending Integration Labels */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span>ZATCA integration <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Active</span></span>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span>Journal Entry API <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Active</span></span>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span>PDF invoice export <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Active</span></span>
        </div>
      </div>

      {/* Breadcrumbs */}
      <div className="flex items-center justify-between text-sm text-slate-500">
        <Link to="/finance" className="hover:text-slate-950 flex items-center gap-1.5 font-medium transition-colors">
          <ArrowLeft size={16} /> Return to Finance Hub
        </Link>
        <span className="font-mono text-xs">Created: {formatSafe(invoice.createdAt, 'MMM d, yyyy HH:mm')}</span>
      </div>

      {/* Main Alert Bar */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl flex items-start gap-3 text-red-800 shadow-sm">
          <ShieldAlert size={20} className="text-red-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-sm">Action Failed</p>
            <p className="text-xs text-red-700 mt-1">{error}</p>
          </div>
        </div>
      )}

      {/* Invoice Overview Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-5 mb-5">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <DollarSign size={24} />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono">Invoice {invoice.code}</h1>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  invoice.isIssued ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                }`}>
                  {invoice.isIssued ? 'ISSUED / UNPAID' : 'DRAFT'}
                </span>
                
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                  invoice.status === 'PAID' ? 'bg-emerald-100 text-emerald-700' :
                  invoice.status === 'PARTIAL' ? 'bg-blue-100 text-blue-700' :
                  invoice.status === 'CANCELLED' ? 'bg-rose-100 text-rose-700' :
                  invoice.status === 'OVERDUE' ? 'bg-red-100 text-red-700' :
                  'bg-slate-100 text-slate-600'
                }`}>
                  {invoice.status}
                </span>

                {invoice.zatcaClearanceStatus ? (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                      invoice.zatcaClearanceStatus === 'CLEARED' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' :
                      invoice.zatcaClearanceStatus === 'REPORTED' ? 'bg-blue-50 text-blue-700 border-blue-300' :
                      invoice.zatcaClearanceStatus === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-300' :
                      'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                    title={
                      invoice.zatcaClearanceStatus === 'REJECTED'
                        ? "ZATCA: Stub provider active (not configured with a live third-party provider)"
                        : `ZATCA Status: ${invoice.zatcaClearanceStatus}`
                    }
                  >
                    {invoice.zatcaClearanceStatus === 'REJECTED'
                      ? 'ZATCA: Not Configured (Stub)'
                      : `ZATCA: ${invoice.zatcaClearanceStatus}`}
                  </span>
                ) : invoice.isIssued ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-500 border border-slate-200">
                    ZATCA: Not Submitted
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {/* Download PDF Trigger */}
            <button 
              onClick={handleDownloadPdf}
              disabled={actionLoading}
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-sm transition-all flex items-center gap-1.5 shadow-sm shadow-indigo-600/10 cursor-pointer disabled:opacity-50"
            >
              <Printer size={16} />
              Download PDF
            </button>

            {/* Direct Issuance Trigger */}
            {!invoice.isIssued && invoice.status !== "CANCELLED" && (
              <button 
                onClick={handleIssueInvoice}
                disabled={actionLoading}
                className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-semibold text-sm transition-all flex items-center gap-1.5 shadow-sm shadow-emerald-600/10 cursor-pointer disabled:opacity-50"
              >
                <Send size={16} />
                Issue Official Invoice
              </button>
            )}

            {/* Pay Trigger */}
            {invoice.isIssued && invoice.status !== "PAID" && invoice.status !== "CANCELLED" && (
              <button 
                onClick={() => { setShowPaymentForm(true); setShowCancelForm(false); }}
                className="px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-semibold text-sm transition-all flex items-center gap-1.5 shadow-sm shadow-emerald-600/10 cursor-pointer"
              >
                <DollarSign size={16} />
                Record Payment
              </button>
            )}

            {/* Cancel Trigger */}
            {invoice.status !== "CANCELLED" && (
              <button 
                onClick={() => { setShowCancelForm(true); setShowPaymentForm(false); }}
                className="px-4 py-2 bg-white border border-rose-200 text-rose-700 rounded-lg hover:bg-rose-50 font-semibold text-sm transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Ban size={16} />
                Cancel Invoice
              </button>
            )}
          </div>
        </div>

        {/* Action Collapsible Forms */}
        {showPaymentForm && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
            <h3 className="font-bold text-emerald-800 text-sm mb-3 flex items-center gap-1"><DollarSign size={16}/> Record Client Payment Wire</h3>
            <form onSubmit={handleRecordPayment} className="flex flex-col sm:flex-row items-end gap-3">
              <div className="flex-1 w-full space-y-1">
                <label className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Payment Amount (SR) *</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-600 font-medium">SR</span>
                  <input 
                    type="number" 
                    required 
                    step="0.01"
                    min="0.01"
                    max={balanceDue}
                    value={paymentAmount || ''} 
                    onChange={e => setPaymentAmount(parseFloat(e.target.value) || 0)} 
                    className="w-full pl-8 pr-3 py-2 bg-white border border-emerald-200 rounded-lg text-sm font-mono font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/50" 
                    placeholder={`Max: ${balanceDue.toFixed(2)}`} 
                  />
                </div>
              </div>
              <div className="flex gap-2 w-full sm:w-auto shrink-0 justify-end">
                <button type="button" onClick={() => setShowPaymentForm(false)} className="text-emerald-700 font-semibold text-xs px-3 py-2 hover:bg-emerald-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={actionLoading} className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-emerald-700 flex items-center gap-1 shadow-sm"><CheckCircle2 size={14}/> Save Payment</button>
              </div>
            </form>
          </div>
        )}

        {showCancelForm && (
          <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-xl">
            <h3 className="font-bold text-rose-800 text-sm mb-2 flex items-center gap-1.5"><Trash2 size={16}/> Cancel Invoice Audit Statement</h3>
            <p className="text-[11px] text-rose-700 mb-4">
              Cancelling an invoice requires a detailed reason. This action is irreversible. It will automatically mark the invoice as CANCELLED and return any associated operational billing queue records (milestones, timesheets) to PENDING so they can be re-drafted.
            </p>
            <form onSubmit={handleCancelInvoice} className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-rose-700 uppercase tracking-wider">Cancellation Reason *</label>
                <textarea 
                  required 
                  rows={2}
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-rose-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-rose-500/50"
                  placeholder="Provide precise auditor notes on why this invoice is being cancelled..."
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowCancelForm(false)} className="text-rose-700 font-semibold text-xs px-3 py-2 hover:bg-rose-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={actionLoading} className="bg-rose-600 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-rose-700 flex items-center gap-1 shadow-sm"><Ban size={14}/> Cancel Invoice</button>
              </div>
            </form>
          </div>
        )}

        {/* Financial Calculations Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-150">
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Subtotal Net</span>
            <p className="text-lg font-extrabold font-mono text-slate-800 mt-1">{renderValue(netAmount)}</p>
          </div>
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">VAT (15%)</span>
            <p className="text-lg font-extrabold font-mono text-slate-600 mt-1">{renderValue(vatAmount)}</p>
          </div>
          <div className="border-l border-slate-200 pl-4 md:border-l-0">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Gross</span>
            <p className="text-xl font-extrabold font-mono text-slate-950 mt-1">{renderValue(totalWithVat)}</p>
          </div>
          <div className="border-l border-slate-200 pl-4">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Balance Due</span>
            <p className="text-xl font-extrabold font-mono text-rose-600 mt-1">{renderValue(balanceDue)}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Related Operations Source */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <h3 className="font-bold text-slate-900 text-sm border-b border-slate-100 pb-2 mb-4">Operations Billing Source</h3>
            
            {invoice.invoiceReadyRecord ? (
              <div className="p-4 bg-indigo-50/50 border border-indigo-150 rounded-lg flex items-start gap-3">
                <FileCheck2 className="text-indigo-600 shrink-0 mt-0.5" size={20} />
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 font-mono text-sm">{invoice.invoiceReadyRecord.code}</span>
                    <span className="text-[10px] font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded uppercase">{invoice.invoiceReadyRecord.sourceModule || invoice.invoiceReadyRecord.source_module}</span>
                  </div>
                  <p className="text-xs text-slate-600">{invoice.invoiceReadyRecord.description}</p>
                  <p className="text-[10px] text-slate-400 font-mono pt-1">
                    Operational Source ID: {invoice.invoiceReadyRecord.id}
                  </p>
                </div>
              </div>
            ) : invoice.request ? (
              <div className="p-4 bg-emerald-50/40 border border-emerald-150 rounded-lg flex items-start gap-3">
                <FileCheck2 className="text-emerald-600 shrink-0 mt-0.5" size={20} />
                <div className="space-y-1 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 font-mono text-sm">{invoice.request.code}</span>
                    <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded uppercase">Invoice Request</span>
                  </div>
                  <p className="text-xs text-slate-600">{invoice.request.description || "Project Milestone Billing Request"}</p>
                  {invoice.request.project && (
                    <p className="text-xs font-semibold text-slate-700">Project: {invoice.request.project.title}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-4 bg-slate-50 border border-slate-150 rounded-lg text-center text-xs text-slate-500 italic">
                Ad-hoc Custom Invoice. This invoice was created manually and is not linked to any automated operational queue.
              </div>
            )}
          </div>

          {/* Cancellation metadata */}
          {invoice.status === "CANCELLED" && (
            <div className="bg-rose-50 border border-rose-200 p-5 rounded-xl text-rose-900 space-y-2 shadow-sm">
              <h3 className="font-bold text-sm flex items-center gap-1.5"><Ban size={18}/> Audit Cancellation Note</h3>
              <p className="text-xs font-semibold bg-white/60 p-3 rounded-lg border border-rose-200">
                {invoice.cancelReason || "No cancellation reason registered in audit trail."}
              </p>
              <p className="text-[10px] text-rose-700 font-semibold italic">
                Once cancelled, this customer invoice draft is legally voided and cannot be paid or modified.
              </p>
            </div>
          )}

          {/* Payments list */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/50">
              <h3 className="font-bold text-slate-900 text-sm">Disbursements & Payment Collections History</h3>
            </div>
            <div className="p-0">
              {!invoice.payments || invoice.payments.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400 italic">No payment collections recorded for this invoice yet.</div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {invoice.payments.map((p: any) => (
                    <li key={p.id} className="p-4 hover:bg-slate-50 transition-colors flex justify-between items-center text-sm">
                      <div className="space-y-0.5">
                        <span className="font-bold text-slate-800 font-mono">{p.code}</span>
                        <p className="text-[10px] text-slate-400 font-mono">{formatSafe(p.createdAt, 'MMM d, yyyy HH:mm:ss')}</p>
                      </div>
                      <span className="font-mono font-bold text-emerald-600">{renderValue(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        {/* Sidebar metadata */}
        <div className="space-y-6">
          {/* ZATCA e-Invoicing Compliance Status Card */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-4">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <FileCode size={16} className="text-emerald-600" />
                ZATCA e-Invoicing
              </h3>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                invoice.zatcaClearanceStatus === 'CLEARED' ? 'bg-emerald-100 text-emerald-800' :
                invoice.zatcaClearanceStatus === 'REPORTED' ? 'bg-blue-100 text-blue-800' :
                invoice.zatcaClearanceStatus === 'PENDING' ? 'bg-amber-100 text-amber-800' :
                'bg-slate-100 text-slate-600'
              }`}>
                {invoice.zatcaClearanceStatus === 'REJECTED'
                  ? 'Stub Active'
                  : invoice.zatcaClearanceStatus || (invoice.isIssued ? 'Pending' : 'Draft')}
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-150 space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-500 font-sans">Clearance Status:</span>
                  <span className="font-bold text-slate-800">
                    {invoice.zatcaClearanceStatus === 'REJECTED'
                      ? 'Not Configured (Stub)'
                      : invoice.zatcaClearanceStatus || (invoice.isIssued ? 'Not Submitted' : 'Draft')}
                  </span>
                </div>
                {invoice.zatcaUuid && (
                  <div className="flex flex-col gap-0.5 pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500 font-sans">ZATCA UUID:</span>
                    <span className="text-[10px] text-slate-700 break-all">{invoice.zatcaUuid}</span>
                  </div>
                )}
                {invoice.zatcaInvoiceHash && (
                  <div className="flex flex-col gap-0.5 pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500 font-sans">Invoice Hash:</span>
                    <span className="text-[10px] text-slate-700 break-all">{invoice.zatcaInvoiceHash}</span>
                  </div>
                )}
                {invoice.zatcaPreviousInvoiceHash && (
                  <div className="flex flex-col gap-0.5 pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500 font-sans">PIH (Chain):</span>
                    <span className="text-[10px] text-slate-700 break-all">{invoice.zatcaPreviousInvoiceHash}</span>
                  </div>
                )}
                {invoice.zatcaSubmittedAt && (
                  <div className="flex justify-between pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500 font-sans">Submission Time:</span>
                    <span className="text-slate-700">{formatSafe(invoice.zatcaSubmittedAt, 'MMM d, yyyy HH:mm:ss')}</span>
                  </div>
                )}
              </div>

              <p className="text-[10px] text-slate-400 leading-relaxed italic">
                * Groundwork for Saudi ZATCA e-Invoicing Phase 2 is enabled with a pluggable provider interface seam. A qualified third-party middleware provider can be connected seamlessly.
              </p>
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <h3 className="font-bold text-slate-900 text-sm border-b border-slate-100 pb-2 mb-4">Client Contact & Ledger</h3>
            <div className="space-y-4">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-150">
                <p className="font-bold text-slate-800 text-sm">{invoice.client?.name}</p>
                <p className="text-[10px] text-slate-400 font-mono mt-0.5">{invoice.client?.code}</p>
                <p className="text-xs text-slate-600 mt-2">Email: {invoice.client?.email || "N/A"}</p>
                <p className="text-xs text-slate-600">CR Number: {invoice.client?.crNumber || "N/A"}</p>
                <p className="text-xs text-slate-600">VAT Number: {invoice.client?.vatNumber || "N/A"}</p>
              </div>
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <h3 className="font-bold text-slate-900 text-sm border-b border-slate-100 pb-2 mb-4">Invoice Audit Trail Timeline</h3>
            {invoice.timeline && invoice.timeline.length > 0 ? (
              <div className="flow-root">
                <ul className="relative border-l border-slate-150 ml-2 space-y-4">
                  {invoice.timeline.map((log: any) => (
                    <li key={log.id} className="relative pl-5 text-xs">
                      <span className="absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full bg-emerald-500"></span>
                      <p className="font-medium text-slate-800">{log.details}</p>
                      <p className="text-[9px] text-slate-400 font-mono mt-0.5">{formatSafe(log.createdAt, 'MMM d, yyyy HH:mm')}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="text-center p-4 text-xs text-slate-400 italic">No timeline audits generated yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
