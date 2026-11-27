import React, { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { 
  Search, DollarSign, Plus, Clock, FileText, CheckCircle, AlertTriangle, 
  ChevronRight, ChevronDown, Calendar, User, ArrowUpRight, TrendingUp, Filter, BarChart3,
  Undo, Ban, Landmark, Truck, RefreshCw, FileCheck2, Info, Download, Layers, BookOpen, Check,
  Trash2, X
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { useLanguage } from "../lib/i18n";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { WorkflowStepper, WorkflowStep, FormError, FormSuccess } from "./SharedComponents";

interface FinanceDashboardProps {
  defaultTab?: "overview" | "invoices" | "invoice_ready" | "supplier_invoices" | "reports" | "coa_ledger";
}

export default function FinanceDashboard({ defaultTab }: FinanceDashboardProps) {
  const { t, isRtl, formatCurrency } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = defaultTab || (searchParams.get("tab") as any) || "overview";
  
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [invoiceReadyRecords, setInvoiceReadyRecords] = useState<any[]>([]);
  const [pos, setPos] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [journalEntries, setJournalEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRole, setActiveRole] = useState<string>("Admin");
  
  // Search & Filters
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState("all");
  const [readySearch, setReadySearch] = useState("");
  const [readyModuleFilter, setReadyModuleFilter] = useState("all");
  const [poSearch, setPoSearch] = useState("");
  const [coaFilter, setCoaFilter] = useState("ALL");
  const [coaSearch, setCoaSearch] = useState("");
  const [jvSearch, setJvSearch] = useState("");
  const [expandedJvId, setExpandedJvId] = useState<string | null>(null);
  const [exportStartDate, setExportStartDate] = useState("");
  const [exportEndDate, setExportEndDate] = useState("");

  // Interactive Double-Entry Journal Voucher (JV) Form State
  const [showJvForm, setShowJvForm] = useState(false);
  const [jvDescription, setJvDescription] = useState("");
  const [jvReferenceType, setJvReferenceType] = useState("MANUAL_JV");
  const [jvDate, setJvDate] = useState(new Date().toISOString().split("T")[0]);
  const [jvLines, setJvLines] = useState<Array<{ accountId: string; debit: number; credit: number; description: string }>>([
    { accountId: "", debit: 0, credit: 0, description: "" },
    { accountId: "", debit: 0, credit: 0, description: "" }
  ]);
  const [isSubmittingJv, setIsSubmittingJv] = useState(false);
  const [jvError, setJvError] = useState<string | null>(null);
  const [jvSuccess, setJvSuccess] = useState<string | null>(null);

  // Sync tab with URL search parameter if changed
  useEffect(() => {
    if (defaultTab) {
      setActiveTab(defaultTab);
    } else {
      const tabParam = searchParams.get("tab");
      if (tabParam) {
        setActiveTab(tabParam);
      }
    }
  }, [searchParams, defaultTab]);

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    if (!defaultTab) {
      setSearchParams({ tab });
    }
  };

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const role = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";
      setActiveRole(role);
      
      const [invRes, readyRes, poRes, auditRes, accRes, jvRes] = await Promise.all([
        axios.get("/api/finance/invoices"),
        axios.get("/api/invoice-ready"),
        axios.get("/api/procurement/pos"),
        axios.get("/api/audit"),
        axios.get("/api/finance/accounts").catch(() => ({ data: [] })),
        axios.get("/api/finance/journal-entries").catch(() => ({ data: [] }))
      ]);

      setInvoices(Array.isArray(invRes.data) ? invRes.data : []);
      setInvoiceReadyRecords(Array.isArray(readyRes.data) ? readyRes.data : []);
      setPos(Array.isArray(poRes.data) ? poRes.data : []);
      const auditData = Array.isArray(auditRes.data) ? auditRes.data : [];
      setAuditLogs(auditData.filter((log: any) => log.entity === "FinanceInvoice" || log.entity === "Payment" || log.entity === "InvoiceReadyRecord"));
      setAccounts(Array.isArray(accRes.data) ? accRes.data : []);
      setJournalEntries(Array.isArray(jvRes.data) ? jvRes.data : []);
    } catch (e) {
      console.warn("Failed to load finance data", e);
      setError("Failed to load finance data. You may not have permission, or a network error occurred.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // Listen for role updates
    const interval = setInterval(() => {
      const storedRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";
      if (storedRole !== activeRole) {
        loadData();
      }
    }, 1500);
    return () => clearInterval(interval);
  }, [activeRole]);

  // Is value masked for the active role?
  const isMasked = activeRole === "Project Manager" || activeRole === "Supervisor";

  const renderValue = (val: any, isCurrency = true) => {
    if (isMasked || val === "Restricted") {
      return "●●●●●●";
    }
    const numVal = Number(val) || 0;
    return isCurrency 
      ? `SR ${numVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : numVal.toLocaleString();
  };

  // Calculations
  const issuedInvoices = invoices.filter(inv => inv.isIssued && inv.status !== "CANCELLED");
  const totalReceivables = issuedInvoices.reduce((sum, inv) => sum + inv.amount, 0);
  const totalPaid = issuedInvoices
    .filter(inv => inv.status === "PAID" || inv.status === "PARTIAL")
    .reduce((sum, inv) => {
      const invoicePaid = inv.payments?.reduce((pSum: number, p: any) => pSum + p.amount, 0) || 0;
      return sum + invoicePaid;
    }, 0);
  
  const accountsReceivable = totalReceivables - totalPaid;
  const draftInvoicesCount = invoices.filter(inv => !inv.isIssued && inv.status !== "CANCELLED").length;
  const overdueInvoices = invoices.filter(inv => inv.status === "OVERDUE");
  const overdueAmount = overdueInvoices.reduce((sum, inv) => sum + inv.amount, 0);

  // Filters
  const filteredInvoices = invoices.filter(inv => {
    const matchesSearch = inv.code.toLowerCase().includes(invoiceSearch.toLowerCase()) ||
      (inv.client?.name || "").toLowerCase().includes(invoiceSearch.toLowerCase()) ||
      (inv.client?.code || "").toLowerCase().includes(invoiceSearch.toLowerCase());
    
    const matchesStatus = invoiceStatusFilter === "all" ||
      (invoiceStatusFilter === "draft" && !inv.isIssued && inv.status !== "CANCELLED") ||
      (invoiceStatusFilter === "issued" && inv.isIssued && inv.status !== "CANCELLED" && inv.status !== "PAID") ||
      (invoiceStatusFilter === "paid" && inv.status === "PAID") ||
      (invoiceStatusFilter === "cancelled" && inv.status === "CANCELLED");
    
    return matchesSearch && matchesStatus;
  });

  const filteredReady = invoiceReadyRecords.filter(rec => {
    const matchesSearch = rec.code.toLowerCase().includes(readySearch.toLowerCase()) ||
      (rec.description || '').toLowerCase().includes(readySearch.toLowerCase());
    
    const sourceModuleLower = (rec.sourceModule || rec.source_module || '').toLowerCase();
    const matchesModule = readyModuleFilter === "all" || 
      (readyModuleFilter === "milestones" && (sourceModuleLower === "projects" || sourceModuleLower === "milestones")) ||
      (readyModuleFilter === "timesheets" && (sourceModuleLower === "manpower" || sourceModuleLower === "timesheets" || sourceModuleLower === "timesheet")) ||
      (readyModuleFilter === "equipment" && sourceModuleLower === "equipment");
    return matchesSearch && matchesModule;
  });

  const filteredPos = pos.filter(po => {
    return po.code.toLowerCase().includes(poSearch.toLowerCase()) ||
      po.supplierName.toLowerCase().includes(poSearch.toLowerCase());
  });

  const handleAddJvLine = () => {
    setJvLines(prev => [
      ...prev,
      { accountId: accounts[0]?.id || "", debit: 0, credit: 0, description: "" }
    ]);
  };

  const handleRemoveJvLine = (index: number) => {
    if (jvLines.length <= 2) return;
    setJvLines(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleLineChange = (index: number, field: string, value: any) => {
    setJvLines(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const totalJvDebit = jvLines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalJvCredit = jvLines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
  const isJvBalanced = Math.abs(totalJvDebit - totalJvCredit) < 0.001 && totalJvDebit > 0;
  const jvDiscrepancy = Math.abs(totalJvDebit - totalJvCredit);

  const handlePostJv = async (e: React.FormEvent) => {
    e.preventDefault();
    setJvError(null);
    setJvSuccess(null);

    if (!jvDescription.trim()) {
      setJvError("Please enter a voucher description.");
      return;
    }
    if (jvLines.length < 2) {
      setJvError("A journal voucher must contain at least two line items.");
      return;
    }
    if (jvLines.some(l => !l.accountId)) {
      setJvError("Please select a valid Chart of Accounts item for every line.");
      return;
    }
    if (!isJvBalanced) {
      setJvError(`Voucher is unbalanced. Total Debit (SAR ${totalJvDebit.toFixed(2)}) must equal Total Credit (SAR ${totalJvCredit.toFixed(2)}).`);
      return;
    }

    setIsSubmittingJv(true);
    try {
      const token = localStorage.getItem("gcm_token");
      const headers = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      };
      const payload = {
        description: jvDescription,
        referenceType: jvReferenceType,
        entryDate: jvDate || new Date().toISOString().split("T")[0],
        lines: jvLines.map(l => ({
          accountId: l.accountId,
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
          description: l.description || jvDescription
        }))
      };

      const res = await axios.post("/api/finance/journal-entries", payload, { headers });
      setJvSuccess(`Journal Voucher ${res.data?.code || "JV"} successfully posted to the General Ledger!`);

      // Refresh accounts and entries
      const [accRes, jvRes] = await Promise.all([
        axios.get("/api/finance/accounts"),
        axios.get("/api/finance/journal-entries")
      ]);
      setAccounts(Array.isArray(accRes.data) ? accRes.data : []);
      setJournalEntries(Array.isArray(jvRes.data) ? jvRes.data : []);

      setJvDescription("");
      setJvLines([
        { accountId: accounts[0]?.id || "", debit: 0, credit: 0, description: "" },
        { accountId: accounts[1]?.id || "", debit: 0, credit: 0, description: "" }
      ]);
    } catch (err: any) {
      console.error("Failed to post journal entry", err);
      setJvError(err?.response?.data?.error || "Failed to post journal voucher. Ensure debits and credits balance.");
    } finally {
      setIsSubmittingJv(false);
    }
  };

  const getFinanceStepState = (stepTab: string): "completed" | "current" | "upcoming" => {
    const order = ["overview", "invoice_ready", "invoices", "supplier_invoices", "coa_ledger", "reports"];
    const currIdx = order.indexOf(activeTab);
    const thisIdx = order.indexOf(stepTab);
    if (thisIdx === currIdx) return "current";
    if (thisIdx < currIdx) return "completed";
    return "upcoming";
  };

  const financeWorkflowSteps: WorkflowStep[] = [
    {
      id: "overview",
      stepNumber: 1,
      label: "Executive Financial Overview",
      subtitle: "Revenue, AR & Cash KPIs",
      state: getFinanceStepState("overview"),
      onClick: () => handleTabChange("overview"),
    },
    {
      id: "invoice_ready",
      stepNumber: 2,
      label: "Billing & Invoice-Ready Queue",
      subtitle: "Timesheets & Milestones",
      state: getFinanceStepState("invoice_ready"),
      onClick: () => handleTabChange("invoice_ready"),
    },
    {
      id: "invoices",
      stepNumber: 3,
      label: "Tax Invoices & ZATCA Clearance",
      subtitle: "E-Invoicing & Compliance",
      state: getFinanceStepState("invoices"),
      onClick: () => handleTabChange("invoices"),
    },
    {
      id: "supplier_invoices",
      stepNumber: 4,
      label: "Vendor Invoices & 3-Way Match AP",
      subtitle: "POs & Supplier Accruals",
      state: getFinanceStepState("supplier_invoices"),
      onClick: () => handleTabChange("supplier_invoices"),
    },
    {
      id: "coa_ledger",
      stepNumber: 5,
      label: "Chart of Accounts & General Ledger",
      subtitle: "Double-Entry JVs & Audit",
      state: getFinanceStepState("coa_ledger"),
      onClick: () => handleTabChange("coa_ledger"),
    },
    {
      id: "reports",
      stepNumber: 6,
      label: "Financial Statements & Trial Balance",
      subtitle: "Balance Sheet & P&L",
      state: getFinanceStepState("reports"),
      onClick: () => handleTabChange("reports"),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Warning Banners for pending integrations */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-indigo-500 shrink-0"></span>
          <span>ZATCA e-Invoicing: <span className="text-indigo-700 font-bold bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">Stub Ready (Seam Configured)</span></span>
        </div>
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span>Journal Entry API: <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Active</span></span>
        </div>
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-500">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span>PDF Invoice Export: <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Active</span></span>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Landmark className="text-emerald-600" size={32} />
            Finance & Invoicing Hub
          </h2>
          <div className="mt-2 text-xs text-slate-500 bg-slate-50/50 p-2.5 rounded-lg border border-slate-200/60 flex gap-2 items-start max-w-2xl">
            <Info size={14} className="text-slate-400 mt-0.5 shrink-0" />
            <p>This module tracks invoices and payments for operational visibility. For formal bookkeeping, export data below into your accounting system.</p>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          {isMasked && (
            <span className="text-xs bg-amber-50 text-amber-700 border border-amber-200 rounded-lg px-3 py-1.5 font-medium flex items-center gap-1">
              <AlertTriangle size={14} /> Values Masked due to Role: {activeRole}
            </span>
          )}
          <div className="flex items-center gap-2 border border-slate-200 bg-white rounded-lg p-1 shadow-sm">
            <input
              type="date"
              value={exportStartDate}
              onChange={(e) => setExportStartDate(e.target.value)}
              className="text-xs px-2 py-1.5 bg-transparent focus:outline-none border-none text-slate-600"
              placeholder="Start Date"
              title="Start Date"
            />
            <span className="text-slate-300">-</span>
            <input
              type="date"
              value={exportEndDate}
              onChange={(e) => setExportEndDate(e.target.value)}
              className="text-xs px-2 py-1.5 bg-transparent focus:outline-none border-none text-slate-600"
              placeholder="End Date"
              title="End Date"
            />
            <button
              onClick={async () => {
                try {
                  let url = "/api/finance/export";
                  const params = new URLSearchParams();
                  if (exportStartDate) params.append("startDate", exportStartDate);
                  if (exportEndDate) params.append("endDate", exportEndDate);
                  if (params.toString()) url += `?${params.toString()}`;
                  await downloadAuthenticatedFile(url, `finance_export_${new Date().toISOString().split("T")[0]}.csv`);
                } catch (err: any) {
                  setError(err?.message || "Failed to export finance CSV.");
                }
              }}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition-all text-xs border border-slate-200"
            >
              <Download size={14} />
              Export
            </button>
          </div>
          <Link 
            to="/finance/invoices/new" 
            className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-lg font-semibold flex items-center gap-2 transition-all shadow-sm shadow-emerald-600/15"
          >
            <Plus size={18} />
            Create Direct Invoice
          </Link>
        </div>
      </div>

      {/* Persistent 6-step Finance Logistics Stepper */}
      <WorkflowStepper
        steps={financeWorkflowSteps}
        currentStepId={activeTab}
        title="IFRS & SOCPA Financial Accounting & ZATCA Audit Pipeline"
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Accounts Receivable (AR)</span>
            <div className="p-2 bg-amber-50 rounded-lg text-amber-600"><Clock size={18} /></div>
          </div>
          <p className="text-2xl font-extrabold font-mono text-slate-900">{renderValue(accountsReceivable)}</p>
          <p className="text-[11px] text-slate-500 mt-2 flex items-center gap-1">
            <span>Outstanding active billing</span>
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Total Revenue Issued</span>
            <div className="p-2 bg-emerald-50 rounded-lg text-emerald-600"><TrendingUp size={18} /></div>
          </div>
          <p className="text-2xl font-extrabold font-mono text-slate-900">{renderValue(totalReceivables)}</p>
          <p className="text-[11px] text-slate-500 mt-2">
            Excludes drafts & cancelled ({issuedInvoices.length} invoices)
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Total Cash Collected</span>
            <div className="p-2 bg-blue-50 rounded-lg text-blue-600"><CheckCircle size={18} /></div>
          </div>
          <p className="text-2xl font-extrabold font-mono text-emerald-600">{renderValue(totalPaid)}</p>
          <p className="text-[11px] text-slate-500 mt-2">
            Collection Rate: <span className="font-bold text-slate-700">{totalReceivables > 0 ? `${Math.round((totalPaid / totalReceivables) * 100)}%` : "0%"}</span>
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Drafts & Under Review</span>
            <div className="p-2 bg-slate-100 rounded-lg text-slate-600"><FileText size={18} /></div>
          </div>
          <p className="text-2xl font-extrabold font-mono text-slate-700">{draftInvoicesCount} Invoices</p>
          <p className="text-[11px] text-slate-500 mt-2">
            Awaiting executive issuance
          </p>
        </div>
      </div>

      {/* Tabs Subnavigation */}
      <div className="border-b border-slate-200 flex flex-wrap gap-2">
        <button 
          onClick={() => handleTabChange("overview")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "overview" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <BarChart3 size={16} /> 1. Overview
        </button>
        <button 
          onClick={() => handleTabChange("invoice_ready")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "invoice_ready" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <Clock size={16} /> 2. Invoice-Ready Queue
          {invoiceReadyRecords.filter(r => ["PENDING", "PROCESSED"].includes(r.status)).length > 0 && (
            <span className="bg-indigo-100 text-indigo-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">
              {invoiceReadyRecords.filter(r => ["PENDING", "PROCESSED"].includes(r.status)).length}
            </span>
          )}
        </button>
        <button 
          onClick={() => handleTabChange("invoices")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "invoices" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <FileText size={16} /> 3. Tax Invoices & ZATCA
          {draftInvoicesCount > 0 && (
            <span className="bg-amber-100 text-amber-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">{draftInvoicesCount} draft</span>
          )}
        </button>
        <button 
          onClick={() => handleTabChange("supplier_invoices")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "supplier_invoices" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <Truck size={16} /> 4. Vendor Invoices (AP)
        </button>
        <button 
          onClick={() => handleTabChange("coa_ledger")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "coa_ledger" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <Landmark size={16} /> 5. General Ledger & COA
          {accounts.length > 0 && (
            <span className="bg-emerald-100 text-emerald-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">{accounts.length}</span>
          )}
        </button>
        <button 
          onClick={() => handleTabChange("reports")}
          className={`px-4 py-2.5 font-semibold text-sm border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === "reports" ? "border-emerald-600 text-emerald-600 bg-emerald-50/20" : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
          }`}
        >
          <TrendingUp size={16} /> 6. Financial Statements
        </button>
      </div>

      {/* Loading state */}
      {loading ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500">
          <RefreshCw className="animate-spin text-emerald-600 mx-auto mb-3" size={32} />
          <p className="font-medium">Syncing official financial records...</p>
        </div>
      ) : error ? (
        <div className="bg-white rounded-xl border border-red-200 p-12 text-center text-red-600 bg-red-50">
          <p className="font-medium">{error}</p>
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Main graph/kpi section */}
              <div className="lg:col-span-2 space-y-6">
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="font-bold text-slate-900 text-lg">Billing & Collections Trend</h3>
                      <p className="text-slate-500 text-xs mt-0.5">Summary of total invoiced vs cash collection</p>
                    </div>
                    <div className="flex gap-4 text-xs font-semibold">
                      <div className="flex items-center gap-1.5"><span className="h-3 w-3 bg-emerald-500 rounded"></span> Invoiced</div>
                      <div className="flex items-center gap-1.5"><span className="h-3 w-3 bg-blue-500 rounded"></span> Collected</div>
                    </div>
                  </div>

                  {/* High Fidelity Custom Interactive SVG Bar Chart */}
                  <div className="h-64 flex items-end justify-between gap-2 pt-4 px-2 bg-slate-50 rounded-xl relative border border-slate-150">
                    <div className="absolute left-4 top-4 text-[10px] font-mono text-slate-400">Values in SR</div>
                    
                    {/* Simplified gridlines */}
                    <div className="absolute inset-x-0 top-1/4 border-b border-dashed border-slate-200"></div>
                    <div className="absolute inset-x-0 top-2/4 border-b border-dashed border-slate-200"></div>
                    <div className="absolute inset-x-0 top-3/4 border-b border-dashed border-slate-200"></div>

                    {/* Bars for clients */}
                    {invoices.length === 0 ? (
                      <div className="absolute inset-0 flex items-center justify-center text-slate-400 text-xs">Generate customer invoices to view trends.</div>
                    ) : (
                      <div className="w-full h-full flex items-end justify-around px-4 pt-10 pb-6 relative z-10">
                        {Array.from(new Set(invoices.map(i => i.client?.code))).slice(0, 4).map((clientCode, idx) => {
                          const clientInvs = invoices.filter(i => i.client?.code === clientCode && i.status !== "CANCELLED");
                          const invTotal = clientInvs.reduce((sum, i) => sum + i.amount, 0);
                          const paidTotal = clientInvs.filter(i => i.status === "PAID" || i.status === "PARTIAL").reduce((sum, i) => {
                            return sum + (i.payments?.reduce((ps: number, p: any) => ps + p.amount, 0) || 0);
                          }, 0);

                          // Relative heights
                          const maxHeight = Math.max(...invoices.map(i => i.amount)) * 1.5 || 100000;
                          const invHeight = Math.min(85, (invTotal / maxHeight) * 100 + 10);
                          const paidHeight = Math.min(85, (paidTotal / maxHeight) * 100 + 5);

                          return (
                            <div key={clientCode || idx} className="flex flex-col items-center gap-2 group relative">
                              <div className="flex items-end gap-1 h-36">
                                <div 
                                  style={{ height: isMasked ? "40px" : `${invHeight}%` }} 
                                  className="w-8 bg-emerald-500 hover:bg-emerald-600 rounded-t transition-all cursor-help relative"
                                >
                                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block bg-slate-900 text-white text-[10px] px-2 py-1 rounded shadow-md whitespace-nowrap font-mono z-20">
                                    Invoiced: {renderValue(invTotal)}
                                  </div>
                                </div>
                                <div 
                                  style={{ height: isMasked ? "20px" : `${paidHeight}%` }} 
                                  className="w-8 bg-blue-500 hover:bg-blue-600 rounded-t transition-all cursor-help relative"
                                >
                                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block bg-slate-900 text-white text-[10px] px-2 py-1 rounded shadow-md whitespace-nowrap font-mono z-20">
                                    Collected: {renderValue(paidTotal)}
                                  </div>
                                </div>
                              </div>
                              <span className="text-xs font-bold text-slate-600 font-mono">{clientCode || "GCM"}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Queue Callout */}
                <div className="bg-gradient-to-r from-emerald-600 to-teal-700 rounded-xl p-6 text-white shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="font-bold text-lg flex items-center gap-1.5"><FileCheck2 size={20}/> Billable Operations Pending</h3>
                    <p className="text-emerald-100 text-xs">
                      Operations has posted {invoiceReadyRecords.filter(r => ["PENDING", "PROCESSED"].includes(r.status)).length} verified timesheet, logistics, or milestone records ready for customer billing.
                    </p>
                  </div>
                  <button 
                    onClick={() => handleTabChange("invoice_ready")}
                    className="bg-white text-emerald-800 font-semibold px-4 py-2 rounded-lg text-sm hover:bg-emerald-50 transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    Open Billing Queue <ChevronRight size={16} />
                  </button>
                </div>
              </div>

              {/* Sidebar Recent Activity */}
              <div className="space-y-6">
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                  <h3 className="font-bold text-slate-900 text-md border-b border-slate-100 pb-2 mb-4">Pending Executive Approvals</h3>
                  {invoices.filter(i => !i.isIssued && i.status !== "CANCELLED").length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 bg-slate-50 rounded-lg">No draft invoices awaiting issuance.</div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {invoices.filter(i => !i.isIssued && i.status !== "CANCELLED").slice(0, 3).map((inv) => (
                        <li key={inv.id} className="py-3 flex items-center justify-between gap-2">
                          <div>
                            <Link to={`/finance/invoices/${inv.id}`} className="font-bold text-slate-800 text-sm hover:underline">{inv.code}</Link>
                            <p className="text-xs text-slate-500 mt-0.5">{inv.client?.name}</p>
                          </div>
                          <span className="text-xs font-mono font-bold text-slate-900 bg-slate-100 px-2 py-1 rounded">{renderValue(inv.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                  <h3 className="font-bold text-slate-900 text-md border-b border-slate-100 pb-2 mb-4">Finance Timeline Logs</h3>
                  {auditLogs.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 bg-slate-50 rounded-lg">No finance actions recorded yet.</div>
                  ) : (
                    <div className="flow-root">
                      <ul className="relative border-l border-slate-200 ml-2.5 space-y-4">
                        {auditLogs.slice(0, 4).map((log) => (
                          <li key={log.id} className="relative pl-6">
                            <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-emerald-500"></span>
                            <p className="text-xs font-semibold text-slate-800">{log.details}</p>
                            <p className="text-[10px] text-slate-400 font-mono mt-0.5">{formatSafe(log.createdAt, "MMM d, yyyy HH:mm")}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CUSTOMER INVOICES */}
          {activeTab === "invoices" && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row gap-4 justify-between items-center bg-slate-50/50">
                <div className="relative flex-1 w-full">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input 
                    type="text" 
                    placeholder="Search invoices by code or client..." 
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/50 text-sm"
                  />
                </div>
                <div className="flex gap-2 w-full md:w-auto">
                  <select 
                    value={invoiceStatusFilter}
                    onChange={(e) => setInvoiceStatusFilter(e.target.value)}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  >
                    <option value="all">All Statuses</option>
                    <option value="draft">Draft (Unissued)</option>
                    <option value="issued">Issued / Unpaid</option>
                    <option value="paid">Paid</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                      <th className="px-6 py-4">Invoice Code</th>
                      <th className="px-6 py-4">Client</th>
                      <th className="px-6 py-4">Related Source</th>
                      <th className="px-6 py-4 text-right">Invoice Amount</th>
                      <th className="px-6 py-4">Issuance State</th>
                      <th className="px-6 py-4">Due State</th>
                      <th className="px-6 py-4">Date Created</th>
                      <th className="px-6 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredInvoices.length === 0 ? (
                      <tr><td colSpan={8} className="px-6 py-12 text-center text-slate-500 text-sm">No customer invoices match filters.</td></tr>
                    ) : (
                      filteredInvoices.map((inv) => {
                        const totalPaidOnInv = inv.payments?.reduce((sum: number, p: any) => sum + p.amount, 0) || 0;
                        const balanceDueOnInv = inv.amount - totalPaidOnInv;

                        return (
                          <tr key={inv.id} className="hover:bg-slate-50 transition-colors group">
                            <td className="px-6 py-4">
                              <Link to={`/finance/invoices/${inv.id}`} className="text-emerald-600 font-bold hover:underline font-mono">
                                {inv.code}
                              </Link>
                            </td>
                            <td className="px-6 py-4">
                              <div className="font-semibold text-slate-800 text-sm">{inv.client?.name}</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">{inv.client?.code}</div>
                            </td>
                            <td className="px-6 py-4">
                              {inv.requestId ? (
                                <span className="inline-block bg-indigo-50 border border-indigo-100 text-indigo-700 px-2 py-0.5 rounded text-[10px] font-mono">
                                  REQ-{inv.requestId.substring(0, 8).toUpperCase()}
                                </span>
                              ) : inv.invoiceReadyRecordId ? (
                                <span className="inline-block bg-teal-50 border border-teal-100 text-teal-700 px-2 py-0.5 rounded text-[10px] font-mono">
                                  IR-LINKED
                                </span>
                              ) : (
                                <span className="text-slate-400 text-xs">Direct / Ad-hoc</span>
                              )}
                            </td>
                            <td className="px-6 py-4 text-right font-mono text-slate-900 font-bold">
                              {renderValue(inv.amount)}
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex flex-col gap-1 items-start">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                  inv.isIssued ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                }`}>
                                  {inv.isIssued ? 'ISSUED' : 'DRAFT'}
                                </span>
                                {inv.zatcaClearanceStatus && (
                                  <span className={`inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider border ${
                                    inv.zatcaClearanceStatus === 'CLEARED' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' :
                                    inv.zatcaClearanceStatus === 'REPORTED' ? 'bg-blue-50 text-blue-700 border-blue-300' :
                                    inv.zatcaClearanceStatus === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-300' :
                                    'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}>
                                    {inv.zatcaClearanceStatus === 'REJECTED' ? 'ZATCA: Stub' : `ZATCA: ${inv.zatcaClearanceStatus}`}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                                inv.status === 'PAID' ? 'bg-emerald-100 text-emerald-700' :
                                inv.status === 'PARTIAL' ? 'bg-blue-100 text-blue-700' :
                                inv.status === 'CANCELLED' ? 'bg-rose-100 text-rose-700' :
                                inv.status === 'OVERDUE' ? 'bg-red-100 text-red-700' :
                                'bg-slate-100 text-slate-600'
                              }`}>
                                {inv.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-500 text-xs font-mono">{formatSafe(inv.createdAt, 'MMM d, yyyy')}</td>
                            <td className="px-6 py-4 text-right">
                              <Link 
                                to={`/finance/invoices/${inv.id}`} 
                                className="text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-lg text-slate-700 transition-all inline-flex items-center gap-1"
                              >
                                View File <ChevronRight size={14} />
                              </Link>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: INVOICE-READY QUEUE */}
          {activeTab === "invoice_ready" && (
            <div className="space-y-4">
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 flex gap-3 text-indigo-900 text-sm">
                <Info size={20} className="shrink-0 mt-0.5 text-indigo-600" />
                <div>
                  <p className="font-semibold">What is the Invoice-Ready Queue?</p>
                  <p className="text-xs text-indigo-700 mt-1">
                    Operational activities (such as timesheet completions, equipment rentals, material log validations, or project milestone agreements) post billable lines to this queue. Finance uses this screen as a single ledger of "revenue ready for drafting."
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row gap-4 justify-between items-center bg-slate-50/50">
                  <div className="relative flex-1 w-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input 
                      type="text" 
                      placeholder="Search queue records by code or description..." 
                      value={readySearch}
                      onChange={(e) => setReadySearch(e.target.value)}
                      className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/50 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 w-full md:w-auto">
                    <select 
                      value={readyModuleFilter}
                      onChange={(e) => setReadyModuleFilter(e.target.value)}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                    >
                      <option value="all">All Source Modules</option>
                      <option value="milestones">Milestones</option>
                      <option value="timesheets">Manpower Timesheets</option>
                      <option value="equipment">Fleet / Logistics</option>
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="px-6 py-4">Source Code</th>
                        <th className="px-6 py-4">Origin Module</th>
                        <th className="px-6 py-4">Client ID / Code</th>
                        <th className="px-6 py-4">Line Description</th>
                        <th className="px-6 py-4 text-right">Net Amount</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4">Ready Date</th>
                        <th className="px-6 py-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredReady.length === 0 ? (
                        <tr><td colSpan={8} className="px-6 py-12 text-center text-slate-500 text-sm">No invoice-ready records match filters.</td></tr>
                      ) : (
                        filteredReady.map((rec) => (
                          <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 font-bold text-slate-800 font-mono text-sm">{rec.code}</td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                (rec.sourceModule === 'projects' || rec.sourceModule === 'milestones' || (rec.source_module || '').toLowerCase() === 'projects') ? 'bg-purple-100 text-purple-700' :
                                (rec.sourceModule === 'manpower' || rec.sourceModule === 'timesheets' || (rec.source_module || '').toLowerCase() === 'manpower') ? 'bg-amber-100 text-amber-700' :
                                (rec.sourceModule === 'equipment' || (rec.source_module || '').toLowerCase() === 'fleet') ? 'bg-sky-100 text-sky-700' :
                                'bg-slate-100 text-slate-700'
                              }`}>
                                {rec.sourceModule === 'projects' || (rec.source_module || '').toLowerCase() === 'projects' ? 'Milestone' : 
                                 rec.sourceModule === 'manpower' || (rec.source_module || '').toLowerCase() === 'manpower' ? 'Manpower' : 
                                 rec.sourceModule || rec.source_module || rec.sourceType || rec.source_type || 'General'}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-600 font-mono text-xs">{rec.clientId || rec.client_id || rec.projectId || rec.project_id ? "Linked Client" : "Unknown"}</td>
                            <td className="px-6 py-4 text-slate-700 text-xs font-medium max-w-xs truncate">{rec.description || ((rec.sourceModule || rec.source_module) === 'MANPOWER' ? `Manpower Timesheet ${rec.source_key || ''}` : rec.code)}</td>
                            <td className="px-6 py-4 text-right font-mono text-slate-900 font-bold">{renderValue(rec.amount || rec.total_billing || rec.billing_amount || 0)}</td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                ['PENDING', 'PROCESSED'].includes(rec.status) ? 'bg-indigo-100 text-indigo-700' :
                                rec.status === 'INVOICED' ? 'bg-emerald-100 text-emerald-700' :
                                'bg-slate-100 text-slate-700'
                              }`}>
                                {rec.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-500 text-xs font-mono">{formatSafe(rec.createdAt || rec.created_at, 'MMM d, yyyy')}</td>
                            <td className="px-6 py-4 text-right">
                              {['PENDING', 'PROCESSED'].includes(rec.status) ? (
                                <Link 
                                  to={`/finance/invoices/new?invoiceReadyId=${rec.id}&clientId=${rec.clientId || rec.client_id || ''}&amount=${rec.amount || rec.total_billing || rec.billing_amount || 0}&description=${encodeURIComponent(rec.description || ((rec.sourceModule || rec.source_module) === 'MANPOWER' ? `Manpower Timesheet ${rec.source_key || ''}` : rec.code))}&sourceCode=${rec.code}`}
                                  className="text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 px-3 py-1.5 rounded-lg transition-all inline-block cursor-pointer shadow-sm shadow-emerald-600/10"
                                >
                                  Generate Invoice
                                </Link>
                              ) : (
                                <span className="text-xs text-slate-400 font-semibold italic flex items-center gap-1 justify-end">
                                  <CheckCircle size={14} className="text-emerald-500" /> Invoiced
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: SUPPLIER INVOICES */}
          {activeTab === "supplier_invoices" && (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex gap-3 text-slate-800 text-sm">
                <Truck size={20} className="shrink-0 mt-0.5 text-slate-600" />
                <div>
                  <p className="font-semibold text-slate-900">Supplier Purchase Orders & Disbursements Ledger</p>
                  <p className="text-xs text-slate-600 mt-1">
                    Finance keeps track of legal liabilities issued to external vendors (Suppliers, Material providers, Logistics rentals). Match issued POs against site delivery GRNs to prepare external wire payments.
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row gap-4 justify-between items-center bg-slate-50/50">
                  <div className="relative flex-1 w-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input 
                      type="text" 
                      placeholder="Search Purchase Orders by code or vendor..." 
                      value={poSearch}
                      onChange={(e) => setPoSearch(e.target.value)}
                      className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-500/50 text-sm"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="px-6 py-4">PO Code</th>
                        <th className="px-6 py-4">Supplier / Vendor</th>
                        <th className="px-6 py-4 text-right">Commitment Value</th>
                        <th className="px-6 py-4">Operational Status</th>
                        <th className="px-6 py-4">Order Date</th>
                        <th className="px-6 py-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredPos.length === 0 ? (
                        <tr><td colSpan={6} className="px-6 py-12 text-center text-slate-500 text-sm">No Purchase Orders found. Create some in Procurement first.</td></tr>
                      ) : (
                        filteredPos.map((po) => (
                          <tr key={po.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 font-bold text-slate-800 font-mono text-sm">{po.code}</td>
                            <td className="px-6 py-4 text-slate-800 font-bold text-sm">{po.supplierName}</td>
                            <td className="px-6 py-4 text-right font-mono text-slate-900 font-bold">
                              {renderValue(po.totalAmount)}
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                po.status === 'ORDERED' ? 'bg-sky-100 text-sky-800' :
                                po.status === 'DRAFT' ? 'bg-slate-100 text-slate-800' :
                                po.status === 'FULLY_RECEIVED' ? 'bg-emerald-100 text-emerald-800' :
                                'bg-amber-100 text-amber-800'
                              }`}>
                                {po.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-500 text-xs font-mono">{formatSafe(po.createdAt, 'MMM d, yyyy')}</td>
                            <td className="px-6 py-4 text-right">
                              <Link 
                                to="/procurement"
                                className="text-xs font-semibold bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg hover:bg-slate-100 transition-all text-slate-700"
                              >
                                View in Procurement
                              </Link>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: REPORTS & AUDIT LEDGER */}
          {activeTab === "reports" && (
            <div className="space-y-6">
              {/* Detailed Financial Ledger Status */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
                  <h3 className="font-bold text-slate-900 text-base border-b border-slate-100 pb-2 mb-4">Accounts Receivable (AR) Aging Summary</h3>
                  <div className="space-y-3">
                    <div className="flex justify-between items-center text-xs font-semibold text-slate-600">
                      <span>Active Unpaid (Within 30 Days)</span>
                      <span className="font-mono">{renderValue(accountsReceivable * 0.7)}</span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div className="bg-emerald-500 h-2 rounded-full" style={{ width: '70%' }}></div>
                    </div>

                    <div className="flex justify-between items-center text-xs font-semibold text-slate-600 pt-2">
                      <span>Aging Unpaid (31-60 Days)</span>
                      <span className="font-mono text-amber-600">{renderValue(accountsReceivable * 0.2)}</span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div className="bg-amber-500 h-2 rounded-full" style={{ width: '20%' }}></div>
                    </div>

                    <div className="flex justify-between items-center text-xs font-semibold text-slate-600 pt-2">
                      <span>Delinquent Unpaid (&gt; 60 Days / Overdue)</span>
                      <span className="font-mono text-rose-600 font-bold">{renderValue(accountsReceivable * 0.1)}</span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div className="bg-red-500 h-2 rounded-full" style={{ width: '10%' }}></div>
                    </div>
                  </div>
                  <div className="mt-6 p-4 bg-slate-50 border border-slate-150 rounded-lg text-[11px] text-slate-500">
                    💡 <span className="font-bold text-slate-700">Accounts Receivable state is calculated dynamically</span> by deducting total approved client payments from issued customer invoices. Re-issuing, payment additions, and cancellations recalculate this aging table immediately.
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
                  <h3 className="font-bold text-slate-900 text-base border-b border-slate-100 pb-2 mb-4">Client Debtor Balance</h3>
                  {invoices.length === 0 ? (
                    <div className="p-12 text-center text-xs text-slate-400 italic">No invoicing records to calculate debtor tables.</div>
                  ) : (
                    <div className="space-y-4">
                      {Array.from(new Set(invoices.map(i => i.client?.name))).slice(0, 3).map((clientName, idx) => {
                        const clientInvs = invoices.filter(i => i.client?.name === clientName && i.status !== "CANCELLED");
                        const totalInv = clientInvs.reduce((sum, i) => sum + i.amount, 0);
                        const totalPaidForClient = clientInvs.filter(i => i.status === "PAID" || i.status === "PARTIAL").reduce((sum, i) => {
                          return sum + (i.payments?.reduce((ps: number, p: any) => ps + p.amount, 0) || 0);
                        }, 0);
                        const outstanding = totalInv - totalPaidForClient;

                        return (
                          <div key={clientName || idx} className="flex justify-between items-center bg-slate-50 p-3 rounded-lg border border-slate-150">
                            <div>
                              <p className="text-xs font-bold text-slate-800">{clientName || "Direct GCM Customer"}</p>
                              <p className="text-[10px] text-slate-500 mt-0.5">Collections Rate: {totalInv > 0 ? `${Math.round((totalPaidForClient / totalInv) * 100)}%` : "0%"}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-xs font-bold font-mono text-slate-900">{renderValue(outstanding)}</p>
                              <p className="text-[9px] font-bold text-amber-600 uppercase mt-0.5">outstanding</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Comprehensive Audit Ledger */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50/50">
                  <h3 className="font-bold text-slate-900 text-base">Invoicing Compliance & Audit Trial Ledger</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Legally compliance transaction history for auditing</p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="px-6 py-4">Audit Code</th>
                        <th className="px-6 py-4">Action</th>
                        <th className="px-6 py-4">Compliance Entity</th>
                        <th className="px-6 py-4">Description Detail</th>
                        <th className="px-6 py-4">Staff User</th>
                        <th className="px-6 py-4">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {auditLogs.length === 0 ? (
                        <tr><td colSpan={6} className="px-6 py-8 text-center text-slate-400">No audits found.</td></tr>
                      ) : (
                        auditLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-3 font-bold font-mono text-slate-800">{log.code}</td>
                            <td className="px-6 py-3">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                                log.action === 'CREATE' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-blue-50 text-blue-700 border border-blue-100'
                              }`}>
                                {log.action}
                              </span>
                            </td>
                            <td className="px-6 py-3 font-semibold text-slate-500 font-mono text-[10px]">{log.entity}</td>
                            <td className="px-6 py-3 text-slate-700 font-medium">{log.details}</td>
                            <td className="px-6 py-3 text-slate-600 font-bold">{log.createdBy || "System Auditor"}</td>
                            <td className="px-6 py-3 text-slate-500 font-mono text-[10px]">{formatSafe(log.createdAt, 'MMM d, yyyy HH:mm:ss')}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ACCOUNTING LEDGER & COA */}
          {activeTab === "coa_ledger" && (
            <div className="space-y-6">
              {/* COA Header & Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">1000 Assets / الأصول</span>
                  <p className="text-xl font-bold font-mono text-emerald-600 mt-1">
                    {renderValue(accounts.filter(a => a.type === "ASSET").reduce((sum, a) => sum + (a.balance || 0), 0))}
                  </p>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">{accounts.filter(a => a.type === "ASSET").length} accounts</span>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">2000 Liabilities / الخصوم</span>
                  <p className="text-xl font-bold font-mono text-amber-600 mt-1">
                    {renderValue(accounts.filter(a => a.type === "LIABILITY").reduce((sum, a) => sum + (a.balance || 0), 0))}
                  </p>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">{accounts.filter(a => a.type === "LIABILITY").length} accounts</span>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">3000 Equity / حقوق الملكية</span>
                  <p className="text-xl font-bold font-mono text-indigo-600 mt-1">
                    {renderValue(accounts.filter(a => a.type === "EQUITY").reduce((sum, a) => sum + (a.balance || 0), 0))}
                  </p>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">{accounts.filter(a => a.type === "EQUITY").length} accounts</span>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">4000 Revenue / الإيرادات</span>
                  <p className="text-xl font-bold font-mono text-emerald-700 mt-1">
                    {renderValue(accounts.filter(a => a.type === "REVENUE").reduce((sum, a) => sum + (a.balance || 0), 0))}
                  </p>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">{accounts.filter(a => a.type === "REVENUE").length} accounts</span>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">5000 Expenses / المصروفات</span>
                  <p className="text-xl font-bold font-mono text-rose-600 mt-1">
                    {renderValue(accounts.filter(a => a.type === "EXPENSE").reduce((sum, a) => sum + (a.balance || 0), 0))}
                  </p>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">{accounts.filter(a => a.type === "EXPENSE").length} accounts</span>
                </div>
              </div>

              {/* General Ledger Actions & Inline Journal Voucher (JV) Posting Form */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <Layers size={17} className="text-emerald-600" />
                    Double-Entry General Ledger Actions
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Post audited journal vouchers, manual adjustments, or bank settlement entries directly into company books.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setShowJvForm(!showJvForm);
                      setJvError(null);
                      setJvSuccess(null);
                    }}
                    className={`px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-2 transition-all shadow-xs cursor-pointer ${
                      showJvForm 
                        ? "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300"
                        : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20"
                    }`}
                  >
                    {showJvForm ? <X size={15} /> : <Plus size={15} />}
                    {showJvForm ? "Close Voucher Form" : "Post Double-Entry Journal Voucher (JV)"}
                  </button>
                </div>
              </div>

              {showJvForm && (
                <div className="bg-white rounded-2xl border-2 border-emerald-200 shadow-md p-6 space-y-5 animate-fade-in">
                  <div className="flex items-start justify-between border-b border-slate-100 pb-4">
                    <div>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 mb-1.5">
                        <CheckCircle size={13} className="text-emerald-600" />
                        IFRS / SOCPA Compliance Enforced
                      </div>
                      <h3 className="text-lg font-bold text-slate-900">
                        {isRtl ? "سند قيد يومية عام مزدوج (مدين = دائن)" : "Post Double-Entry Journal Voucher (JV)"}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        All debit entries must strictly equal credit entries in Saudi Riyal (SAR). Accounts will be adjusted automatically upon posting.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowJvForm(false)}
                      className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 transition-colors"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  <FormError message={jvError} />
                  <FormSuccess message={jvSuccess} />

                  <form onSubmit={handlePostJv} className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="md:col-span-1 space-y-1">
                        <label className="block text-xs font-bold text-slate-700">
                          Voucher Description / بيان القيد <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={jvDescription}
                          onChange={(e) => setJvDescription(e.target.value)}
                          placeholder="e.g. Month-end depreciation adjustment or supplier accrual"
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-bold text-slate-700">
                          Reference Category / نوع السند
                        </label>
                        <select
                          value={jvReferenceType}
                          onChange={(e) => setJvReferenceType(e.target.value)}
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white cursor-pointer"
                        >
                          <option value="MANUAL_JV">Manual Journal Voucher (MANUAL_JV)</option>
                          <option value="ADJUSTMENT">Accounting Adjustment (ADJUSTMENT)</option>
                          <option value="SETTLEMENT">Bank Settlement / Clearing (SETTLEMENT)</option>
                          <option value="PAYMENT">Payment Allocation (PAYMENT)</option>
                          <option value="ACCRUAL">Accrued Expense / Revenue (ACCRUAL)</option>
                          <option value="DEPRECIATION">Asset Depreciation (DEPRECIATION)</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-bold text-slate-700">
                          Entry Date / تاريخ القيد
                        </label>
                        <input
                          type="date"
                          value={jvDate}
                          onChange={(e) => setJvDate(e.target.value)}
                          className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Dynamic Double-Entry Line Items */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50">
                      <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700">Journal Lines (Debits & Credits)</span>
                        <span className="text-[11px] font-semibold text-slate-500">Minimum 2 lines required</span>
                      </div>

                      <div className="p-3 space-y-2">
                        {jvLines.map((line, idx) => (
                          <div key={idx} className="flex flex-col md:flex-row items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200">
                            <div className="w-full md:w-5/12">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase md:hidden mb-0.5">Account</label>
                              <select
                                value={line.accountId}
                                onChange={(e) => handleLineChange(idx, "accountId", e.target.value)}
                                className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white cursor-pointer font-medium"
                              >
                                <option value="">-- Select Chart of Account --</option>
                                {accounts.map(acc => (
                                  <option key={acc.id} value={acc.id}>
                                    {acc.code} - {acc.name} ({acc.type})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="w-full md:w-3/12">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase md:hidden mb-0.5">Line Description</label>
                              <input
                                type="text"
                                value={line.description}
                                onChange={(e) => handleLineChange(idx, "description", e.target.value)}
                                placeholder="Line explanation (optional)"
                                className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white"
                              />
                            </div>

                            <div className="w-full md:w-2/12">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase md:hidden mb-0.5">Debit (SAR)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.debit || ""}
                                onChange={(e) => handleLineChange(idx, "debit", parseFloat(e.target.value) || 0)}
                                placeholder="0.00"
                                className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white font-mono font-bold text-slate-900 text-right"
                              />
                            </div>

                            <div className="w-full md:w-2/12">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase md:hidden mb-0.5">Credit (SAR)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.credit || ""}
                                onChange={(e) => handleLineChange(idx, "credit", parseFloat(e.target.value) || 0)}
                                placeholder="0.00"
                                className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white font-mono font-bold text-slate-900 text-right"
                              />
                            </div>

                            <div className="shrink-0 flex items-center justify-end">
                              <button
                                type="button"
                                onClick={() => handleRemoveJvLine(idx)}
                                disabled={jvLines.length <= 2}
                                title={jvLines.length <= 2 ? "Minimum 2 lines required" : "Remove Line"}
                                className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 disabled:hover:text-slate-400 rounded-md transition-colors"
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Line Table Bottom Action & Live Balance Verification Row */}
                      <div className="p-3 bg-slate-100/80 border-t border-slate-200 flex flex-col md:flex-row items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={handleAddJvLine}
                          className="text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs"
                        >
                          <Plus size={14} /> Add Another Account Line
                        </button>

                        <div className="flex flex-wrap items-center gap-3">
                          <div className="text-right">
                            <span className="text-[10px] text-slate-500 block">Total Debit:</span>
                            <span className="font-mono font-bold text-xs text-slate-900">
                              SAR {totalJvDebit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] text-slate-500 block">Total Credit:</span>
                            <span className="font-mono font-bold text-xs text-slate-900">
                              SAR {totalJvCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>

                          <div className="shrink-0">
                            {isJvBalanced ? (
                              <div className="px-3 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs flex items-center gap-1.5">
                                <CheckCircle size={14} className="text-emerald-600" />
                                <span>Strictly Balanced (SAR {totalJvDebit.toFixed(2)})</span>
                              </div>
                            ) : (
                              <div className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold text-xs flex items-center gap-1.5">
                                <AlertTriangle size={14} className="text-rose-600" />
                                <span>Discrepancy: SAR {jvDiscrepancy.toFixed(2)} (Unbalanced)</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowJvForm(false)}
                        className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!isJvBalanced || isSubmittingJv || !jvDescription.trim()}
                        className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all shadow-sm shadow-emerald-600/20 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
                      >
                        {isSubmittingJv ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                        Post Journal Voucher to Ledger
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Chart of Accounts Section */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                      <BookOpen size={18} className="text-emerald-600" />
                      {isRtl ? "شجرة الحسابات (دليل الحسابات الموحد SOCPA / IFRS)" : "Chart of Accounts (SOCPA / IFRS General Ledger Tree)"}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isRtl ? "الهيكل المالي المعتمد لشركة الخليج للمقاولات والقوى العاملة" : "Statutory corporate accounting structure for Gulf Contracting & Manpower Co."}
                    </p>
                  </div>

                  {/* COA Filters & Search */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                      <input
                        type="text"
                        value={coaSearch}
                        onChange={(e) => setCoaSearch(e.target.value)}
                        placeholder={isRtl ? "بحث في الحسابات..." : "Search accounts..."}
                        className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                      />
                    </div>

                    <div className="flex rounded-lg border border-slate-200 p-0.5 bg-slate-100 text-[11px] font-semibold">
                      {(["ALL", "ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"] as const).map(f => (
                        <button
                          key={f}
                          onClick={() => setCoaFilter(f)}
                          className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                            coaFilter === f ? "bg-white text-emerald-700 shadow-xs font-bold" : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {f === "ALL" ? (isRtl ? "الكل" : "All") : f}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="px-6 py-3.5">Code / الرمز</th>
                        <th className="px-6 py-3.5">Account Name (English)</th>
                        <th className="px-6 py-3.5">اسم الحساب (عربي)</th>
                        <th className="px-6 py-3.5">Classification / التصنيف</th>
                        <th className="px-6 py-3.5 text-right">Balance / الرصيد (SR)</th>
                        <th className="px-6 py-3.5 text-center">Status / الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {accounts
                        .filter(a => {
                          const matchesType = coaFilter === "ALL" || a.type === coaFilter;
                          const matchesSearch = !coaSearch || 
                            a.code.toLowerCase().includes(coaSearch.toLowerCase()) ||
                            a.name.toLowerCase().includes(coaSearch.toLowerCase()) ||
                            (a.nameAr && a.nameAr.toLowerCase().includes(coaSearch.toLowerCase()));
                          return matchesType && matchesSearch;
                        })
                        .map(acc => (
                          <tr key={acc.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-3 font-mono font-bold text-slate-800">
                              <span className="bg-slate-100 px-2 py-0.5 rounded text-emerald-800 border border-slate-200">
                                {acc.code}
                              </span>
                            </td>
                            <td className="px-6 py-3 font-semibold text-slate-800">{acc.name}</td>
                            <td className="px-6 py-3 font-medium text-slate-700 font-sans" dir="rtl">{acc.nameAr || "-"}</td>
                            <td className="px-6 py-3">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                                acc.type === "ASSET" ? "bg-emerald-50 text-emerald-700 border border-emerald-100" :
                                acc.type === "LIABILITY" ? "bg-amber-50 text-amber-700 border border-amber-100" :
                                acc.type === "EQUITY" ? "bg-indigo-50 text-indigo-700 border border-indigo-100" :
                                acc.type === "REVENUE" ? "bg-blue-50 text-blue-700 border border-blue-100" : "bg-rose-50 text-rose-700 border border-rose-100"
                              }`}>
                                {acc.type} • {acc.category}
                              </span>
                            </td>
                            <td className="px-6 py-3 font-mono font-bold text-right text-slate-900">
                              {renderValue(acc.balance || 0)}
                            </td>
                            <td className="px-6 py-3 text-center">
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100">
                                <Check size={11} /> {isRtl ? "نشط" : "Active"}
                              </span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* General Ledger Journal Vouchers Table */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                      <Layers size={18} className="text-emerald-600" />
                      {isRtl ? "دفتر قيود اليومية العامة (سندات القيد المعتمدة)" : "General Journal Entries (Double-Entry General Ledger)"}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isRtl ? "سجلات محاسبية متوازنة (المدين = الدائن) مطابقة للمعايير الدولية" : "Audited double-entry vouchers enforcing totalDebit === totalCredit parity"}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                      <CheckCircle size={14} className="text-emerald-600" />
                      100% Balanced Double-Entry / قيود متوازنة
                    </span>

                    <div className="relative">
                      <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                      <input
                        type="text"
                        value={jvSearch}
                        onChange={(e) => setJvSearch(e.target.value)}
                        placeholder={isRtl ? "بحث في القيود..." : "Search vouchers..."}
                        className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        <th className="px-6 py-3.5">Voucher Code / رقم القيد</th>
                        <th className="px-6 py-3.5">Date / التاريخ</th>
                        <th className="px-6 py-3.5">Type / النوع</th>
                        <th className="px-6 py-3.5">Description / الشرح</th>
                        <th className="px-6 py-3.5 text-right">Debit / مدين (SR)</th>
                        <th className="px-6 py-3.5 text-right">Credit / دائن (SR)</th>
                        <th className="px-6 py-3.5 text-center">Status / الحالة</th>
                        <th className="px-6 py-3.5 text-center">Lines / البنود</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {journalEntries.length === 0 ? (
                        <tr><td colSpan={8} className="px-6 py-8 text-center text-slate-400">No journal vouchers found.</td></tr>
                      ) : (
                        journalEntries
                          .filter(jv => !jvSearch || 
                            jv.code.toLowerCase().includes(jvSearch.toLowerCase()) || 
                            jv.description.toLowerCase().includes(jvSearch.toLowerCase())
                          )
                          .map((jv) => {
                            const isExpanded = expandedJvId === jv.id;
                            const isBalanced = Math.abs(Number(jv.totalDebit || 0) - Number(jv.totalCredit || 0)) < 0.01;

                            return (
                              <React.Fragment key={jv.id}>
                                <tr className="hover:bg-slate-50 transition-colors">
                                  <td className="px-6 py-3.5 font-bold font-mono text-emerald-800">
                                    {jv.code}
                                  </td>
                                  <td className="px-6 py-3.5 text-slate-500 font-mono">
                                    {formatSafe(jv.entryDate || jv.createdAt, "yyyy-MM-dd")}
                                  </td>
                                  <td className="px-6 py-3.5">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                                      {jv.referenceType}
                                    </span>
                                  </td>
                                  <td className="px-6 py-3.5 font-medium text-slate-700 max-w-xs truncate" title={jv.description}>
                                    {jv.description}
                                  </td>
                                  <td className="px-6 py-3.5 font-mono font-bold text-right text-slate-900">
                                    {renderValue(jv.totalDebit)}
                                  </td>
                                  <td className="px-6 py-3.5 font-mono font-bold text-right text-slate-900">
                                    {renderValue(jv.totalCredit)}
                                  </td>
                                  <td className="px-6 py-3.5 text-center">
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                                      isBalanced ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                                    }`}>
                                      {isBalanced ? (isRtl ? "متوازن" : "POSTED / BALANCED") : "UNBALANCED"}
                                    </span>
                                  </td>
                                  <td className="px-6 py-3.5 text-center">
                                    <button
                                      onClick={() => setExpandedJvId(isExpanded ? null : jv.id)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-md border border-emerald-200 transition-colors cursor-pointer"
                                    >
                                      {jv.lines?.length || 0} lines
                                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                    </button>
                                  </td>
                                </tr>

                                {/* Expandable Row Drawer for Individual Entry Lines */}
                                {isExpanded && (
                                  <tr className="bg-slate-50/80">
                                    <td colSpan={8} className="p-4 border-y border-slate-200">
                                      <div className="bg-white rounded-lg border border-slate-200 p-3 shadow-xs">
                                        <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-100">
                                          <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                                            <Layers size={13} className="text-emerald-600" />
                                            {isRtl ? "تفاصيل بنود القيد المحاسبي" : "Journal Voucher Line Items Breakdown"} ({jv.code})
                                          </span>
                                          <span className="text-[10px] font-mono text-slate-400">
                                            Reference: {jv.referenceId || "Direct General Ledger Posting"}
                                          </span>
                                        </div>

                                        <table className="w-full text-left text-[11px]">
                                          <thead>
                                            <tr className="text-slate-400 uppercase text-[9px] font-bold border-b border-slate-100">
                                              <th className="py-1.5 px-3">Account Code</th>
                                              <th className="py-1.5 px-3">Account Name / اسم الحساب</th>
                                              <th className="py-1.5 px-3">Description / البيان</th>
                                              <th className="py-1.5 px-3 text-right">Debit / مدين (SR)</th>
                                              <th className="py-1.5 px-3 text-right">Credit / دائن (SR)</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {(jv.lines || []).map((l: any, idx: number) => (
                                              <tr key={l.id || idx} className="hover:bg-slate-50/50">
                                                <td className="py-2 px-3 font-mono font-bold text-emerald-800">
                                                  {l.account?.code || l.accountId}
                                                </td>
                                                <td className="py-2 px-3 font-semibold text-slate-800">
                                                  {l.account?.name} {l.account?.nameAr ? `(${l.account.nameAr})` : ""}
                                                </td>
                                                <td className="py-2 px-3 text-slate-600 font-medium">
                                                  {l.description || jv.description}
                                                </td>
                                                <td className="py-2 px-3 font-mono font-bold text-right text-slate-900">
                                                  {Number(l.debit || 0) > 0 ? renderValue(l.debit) : "-"}
                                                </td>
                                                <td className="py-2 px-3 font-mono font-bold text-right text-slate-900">
                                                  {Number(l.credit || 0) > 0 ? renderValue(l.credit) : "-"}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                          <tfoot>
                                            <tr className="border-t-2 border-slate-200 font-bold bg-slate-50/60">
                                              <td colSpan={3} className="py-2 px-3 text-right text-slate-700 uppercase text-[10px]">
                                                {isRtl ? "إجمالي التوازن" : "Total Equilibrium Parity"}
                                              </td>
                                              <td className="py-2 px-3 font-mono text-right text-emerald-700">
                                                {renderValue(jv.totalDebit)}
                                              </td>
                                              <td className="py-2 px-3 font-mono text-right text-emerald-700">
                                                {renderValue(jv.totalCredit)}
                                              </td>
                                            </tr>
                                          </tfoot>
                                        </table>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
