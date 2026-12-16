import { loadFinanceData } from "../lib/dashboardLoaders";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { 
  Search, DollarSign, Plus, Clock, FileText, CheckCircle, AlertTriangle, 
  ChevronRight, ChevronDown, Calendar, User, ArrowUpRight, TrendingUp, Filter, BarChart3,
  Undo, Ban, Landmark, Truck, RefreshCw, FileCheck2, Info, Download, Layers, BookOpen, Check,
  Trash2, X, Receipt, ShoppingBag, ShieldCheck, Printer, CheckCircle2, Coins, ArrowRight,
  ExternalLink, Building2, CreditCard, Loader2
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { 
  FormError, 
  FormSuccess,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  Pagination
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";
import { exportCsvSafe } from "../lib/csvExport";
import { useLanguage } from "../lib/i18n";

// Strict SAR Currency Formatter (mask-safe)
const formatSAR = (amount: number | string | null | undefined) => {
  if (typeof amount === "string" && amount.toLowerCase().includes("restrict")) return "SAR [RESTRICTED]";
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return "SAR [RESTRICTED]";
  return `SAR ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

interface FinanceDashboardProps {
  defaultTab?: "overview" | "invoices" | "invoice_ready" | "supplier_invoices" | "reports" | "coa_ledger";
}

export default function FinanceDashboard({ defaultTab }: FinanceDashboardProps) {
  const { isRtl } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = defaultTab || (searchParams.get("tab") as any) || "overview";
  
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [invoiceReadyRecords, setInvoiceReadyRecords] = useState<any[]>([]);
  const [pos, setPos] = useState<any[]>([]);
  const [vendorBills, setVendorBills] = useState<any[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [agingData, setAgingData] = useState<any>(null);
  const [selectedPayBankId, setSelectedPayBankId] = useState<string>("");
  const [payingBillId, setPayingBillId] = useState<string | null>(null);
  const [invoicingTsId, setInvoicingTsId] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [journalEntries, setJournalEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRole, setActiveRole] = useState<string>(() => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer");
  
  // Search & Filters
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState("ALL");
  const [invoicePage, setInvoicePage] = useState(1);
  const invoicePageSize = 10;

  const [readySearch, setReadySearch] = useState("");
  const [readyModuleFilter, setReadyModuleFilter] = useState("ALL");
  const [readyPage, setReadyPage] = useState(1);
  const readyPageSize = 10;

  const [poSearch, setPoSearch] = useState("");
  const [coaFilter, setCoaFilter] = useState("ALL");
  const [coaSearch, setCoaSearch] = useState("");
  const [jvSearch, setJvSearch] = useState("");
  const [jvPage, setJvPage] = useState(1);
  const jvPageSize = 50;
  const [jvServerTotal, setJvServerTotal] = useState<number | null>(null);
  const [jvLoading, setJvLoading] = useState(false);
  const [expandedJvId, setExpandedJvId] = useState<string | null>(null);
  const [exportStartDate, setExportStartDate] = useState("");
  const [exportEndDate, setExportEndDate] = useState("");
  const [activeStatement, setActiveStatement] = useState<"vat" | "tb" | "pl" | "bs" | "cf">("vat");
  const [statementData, setStatementData] = useState<{
    vat: any;
    tb: any;
    pl: any;
    bs: any;
    cf: any;
  }>({ vat: null, tb: null, pl: null, bs: null, cf: null });
  const [loadingStatements, setLoadingStatements] = useState(false);

  const loadStatements = async () => {
    setLoadingStatements(true);
    try {
      const qs = new URLSearchParams();
      if (exportStartDate) qs.set("startDate", exportStartDate);
      if (exportEndDate) qs.set("endDate", exportEndDate);
      const q = qs.toString() ? `?${qs.toString()}` : "";
      const [vatRes, tbRes, plRes, bsRes, cfRes] = await Promise.all([
        axios.get(`/api/finance/statements/vat-return${q}`).catch(() => ({ data: null })),
        axios.get(`/api/finance/statements/trial-balance${q}`).catch(() => ({ data: null })),
        axios.get(`/api/finance/statements/profit-loss${q}`).catch(() => ({ data: null })),
        axios.get(`/api/finance/statements/balance-sheet${q}`).catch(() => ({ data: null })),
        axios.get(`/api/finance/statements/cash-flow${q}`).catch(() => ({ data: null })),
      ]);
      setStatementData({
        vat: vatRes.data,
        tb: tbRes.data,
        pl: plRes.data,
        bs: bsRes.data,
        cf: cfRes.data,
      });
    } finally {
      setLoadingStatements(false);
    }
  };

  useEffect(() => {
    if (activeTab === "reports") {
      loadStatements();
    }
  }, [activeTab, exportStartDate, exportEndDate]);

  // Reset pagination to page 1 on filter or search changes
  useEffect(() => {
    setInvoicePage(1);
  }, [invoiceSearch, invoiceStatusFilter]);

  useEffect(() => {
    setReadyPage(1);
  }, [readySearch, readyModuleFilter]);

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
      const role = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer";
      setActiveRole(role);
      
      const [invRes, readyRes, poRes, auditRes, accRes, jvRes, billsRes, banksRes, agingRes] = await loadFinanceData(role, (url) => {
        if (url === "/api/finance/journal-entries") {
          return axios.get(`/api/finance/journal-entries?page=${jvPage}&pageSize=${jvPageSize}`);
        }
        return axios.get(url);
      });

      setInvoices(Array.isArray(invRes.data) ? invRes.data : []);
      setInvoiceReadyRecords(Array.isArray(readyRes.data) ? readyRes.data : []);
      setPos(Array.isArray(poRes.data) ? poRes.data : []);
      setVendorBills(Array.isArray(billsRes.data) ? billsRes.data : []);
      const bankList = Array.isArray(banksRes.data) ? banksRes.data : [];
      setBankAccounts(bankList);
      if (!selectedPayBankId && bankList.length > 0) {
        setSelectedPayBankId(bankList[0].id);
      }
      setAgingData(agingRes.data || null);
      const auditData = Array.isArray(auditRes.data) ? auditRes.data : [];
      setAuditLogs(auditData.filter((log: any) => log.entity === "FinanceInvoice" || log.entity === "Payment" || log.entity === "InvoiceReadyRecord"));
      setAccounts(Array.isArray(accRes.data) ? accRes.data : []);
      const rawJv = jvRes.data;
      if (Array.isArray(rawJv)) {
        setJournalEntries(rawJv);
        setJvServerTotal(null);
      } else if (rawJv && (Array.isArray(rawJv.items) || Array.isArray(rawJv.data))) {
        setJournalEntries(rawJv.items || rawJv.data || []);
        setJvServerTotal(typeof rawJv.total === "number" ? rawJv.total : (rawJv.items || rawJv.data || []).length);
      } else {
        setJournalEntries([]);
        setJvServerTotal(null);
      }
    } catch (e: any) {
      console.warn("Failed to load finance data", e);
      setError("Failed to load finance data. Please verify your permissions or retry.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeRole]);

  const handleJvPageChange = async (nextPage: number) => {
    setJvPage(nextPage);
    setJvLoading(true);
    try {
      const res = await axios.get(`/api/finance/journal-entries?page=${nextPage}&pageSize=${jvPageSize}`);
      const raw = res.data;
      if (Array.isArray(raw)) {
        setJournalEntries(raw);
        setJvServerTotal(null);
      } else if (raw && (Array.isArray(raw.items) || Array.isArray(raw.data))) {
        setJournalEntries(raw.items || raw.data || []);
        setJvServerTotal(typeof raw.total === "number" ? raw.total : (raw.items || raw.data || []).length);
      }
    } catch {
      // preserve current list on transient error
    } finally {
      setJvLoading(false);
    }
  };

  // Is value masked for the active role?
  const isCostMasked = shouldMask(activeRole, "finance_totals");

  // Calculations (using Gross Inc. VAT and subtracting Type 381 Credit Notes)
  const getInvoiceGross = (inv: any) => {
    if (inv.grossAmount !== undefined && inv.grossAmount !== null && Number.isFinite(Number(inv.grossAmount))) {
      return Number(inv.grossAmount);
    }
    const net = Number(inv.amount || 0);
    const vat = inv.vatAmount !== undefined && inv.vatAmount !== null && Number.isFinite(Number(inv.vatAmount))
      ? Number(inv.vatAmount)
      : net * 0.15;
    return net + vat;
  };
  const issuedInvoices = invoices.filter(inv => inv.isIssued && inv.status !== "CANCELLED");
  const totalReceivables = Math.max(
    0,
    issuedInvoices.reduce((sum, inv) => {
      const gross = getInvoiceGross(inv);
      return inv.invoiceTypeCode === "381" ? sum - gross : sum + gross;
    }, 0)
  );
  const totalPaid = issuedInvoices
    .filter(inv => inv.invoiceTypeCode !== "381" && (inv.status === "PAID" || inv.status === "PARTIAL"))
    .reduce((sum, inv) => {
      const invoicePaid = inv.payments?.reduce((pSum: number, p: any) => pSum + (Number(p.amount) || 0), 0) || 0;
      return sum + invoicePaid;
    }, 0);
  
  const accountsReceivable = Math.max(0, totalReceivables - totalPaid);
  const draftInvoicesCount = invoices.filter(inv => !inv.isIssued && inv.status !== "CANCELLED").length;
  const overdueInvoices = invoices.filter(inv => inv.status === "OVERDUE" && inv.invoiceTypeCode !== "381");
  const overdueAmount = overdueInvoices.reduce((sum, inv) => {
    const gross = getInvoiceGross(inv);
    const paid = inv.payments?.reduce((pSum: number, p: any) => pSum + (Number(p.amount) || 0), 0) || 0;
    return sum + Math.max(0, gross - paid);
  }, 0);

  // Accounts Receivable Aging Analysis
  const arAging = useMemo(() => {
    const buckets = {
      current: 0,
      days30to60: 0,
      days60to90: 0,
      days90to120: 0,
      days120plus: 0
    };

    const now = Date.now();
    for (const inv of issuedInvoices) {
      if (inv.status === "PAID" || inv.invoiceTypeCode === "381") continue;
      const invDate = new Date(inv.createdAt).getTime();
      const diffDays = Math.floor((now - invDate) / (1000 * 60 * 60 * 24));
      const gross = getInvoiceGross(inv);
      const paid = inv.payments?.reduce((pSum: number, p: any) => pSum + (Number(p.amount) || 0), 0) || 0;
      const amount = Math.max(0, gross - paid);

      if (diffDays <= 30) {
        buckets.current += amount;
      } else if (diffDays <= 60) {
        buckets.days30to60 += amount;
      } else if (diffDays <= 90) {
        buckets.days60to90 += amount;
      } else if (diffDays <= 120) {
        buckets.days90to120 += amount;
      } else {
        buckets.days120plus += amount;
      }
    }
    return buckets;
  }, [issuedInvoices]);

  // Filters for Invoices
  const filteredInvoices = useMemo(() => {
    return invoices.filter(inv => {
      const term = invoiceSearch.toLowerCase().trim();
      const matchesSearch = 
        !term ||
        inv.code?.toLowerCase().includes(term) ||
        (inv.client?.name || "").toLowerCase().includes(term) ||
        (inv.client?.code || "").toLowerCase().includes(term);
      
      const matchesStatus = 
        invoiceStatusFilter === "ALL" ||
        (invoiceStatusFilter === "DRAFT" && !inv.isIssued && inv.status !== "CANCELLED") ||
        (invoiceStatusFilter === "ISSUED" && inv.isIssued && inv.status !== "CANCELLED" && inv.status !== "PAID") ||
        (invoiceStatusFilter === "PAID" && inv.status === "PAID") ||
        (invoiceStatusFilter === "CANCELLED" && inv.status === "CANCELLED");

      return matchesSearch && matchesStatus;
    });
  }, [invoices, invoiceSearch, invoiceStatusFilter]);

  const paginatedInvoices = useMemo(() => {
    const start = (invoicePage - 1) * invoicePageSize;
    return filteredInvoices.slice(start, start + invoicePageSize);
  }, [filteredInvoices, invoicePage, invoicePageSize]);

  // Filters for Ready Records
  const filteredReady = useMemo(() => {
    return invoiceReadyRecords.filter(r => {
      const term = readySearch.toLowerCase().trim();
      const matchesSearch = 
        !term ||
        r.code?.toLowerCase().includes(term) ||
        (r.client?.name || "").toLowerCase().includes(term) ||
        (r.description || "").toLowerCase().includes(term);

      const srcMod = String(r.sourceModule || r.source_module || "").toUpperCase();
      const matchesModule =
        readyModuleFilter === "ALL" ||
        (readyModuleFilter === "FLEET" && ["FLEET", "EQUIPMENT"].includes(srcMod)) ||
        (readyModuleFilter === "PROJECTS" && ["PROJECT", "PROJECTS"].includes(srcMod)) ||
        (readyModuleFilter === "MANPOWER" && ["MANPOWER"].includes(srcMod)) ||
        srcMod === readyModuleFilter;

      return matchesSearch && matchesModule;
    });
  }, [invoiceReadyRecords, readySearch, readyModuleFilter]);

  const paginatedReady = useMemo(() => {
    const start = (readyPage - 1) * readyPageSize;
    return filteredReady.slice(start, start + readyPageSize);
  }, [filteredReady, readyPage, readyPageSize]);

  // Filters for Journal Entries
  const filteredJvs = useMemo(() => {
    return journalEntries.filter(jv => {
      const term = jvSearch.toLowerCase().trim();
      if (!term) return true;
      return (
        jv.code?.toLowerCase().includes(term) ||
        jv.description?.toLowerCase().includes(term) ||
        jv.referenceType?.toLowerCase().includes(term)
      );
    });
  }, [journalEntries, jvSearch]);

  const paginatedJvs = useMemo(() => {
    if (jvServerTotal !== null) {
      return filteredJvs;
    }
    const start = (jvPage - 1) * jvPageSize;
    return filteredJvs.slice(start, start + jvPageSize);
  }, [filteredJvs, jvPage, jvPageSize, jvServerTotal]);

  const jvTotalItems = jvServerTotal !== null && !jvSearch.trim() ? jvServerTotal : filteredJvs.length;

  // Filters for Chart of Accounts
  const filteredAccounts = useMemo(() => {
    return accounts.filter(acc => {
      const term = coaSearch.toLowerCase().trim();
      const matchesSearch = !term ||
        acc.code?.toLowerCase().includes(term) ||
        acc.name?.toLowerCase().includes(term) ||
        acc.nameAr?.toLowerCase().includes(term) ||
        acc.category?.toLowerCase().includes(term);
      const matchesType = coaFilter === "ALL" || acc.type === coaFilter;
      return matchesSearch && matchesType;
    });
  }, [accounts, coaSearch, coaFilter]);

  // JV Form Helpers
  const addJvLine = () => {
    setJvLines(prev => [...prev, { accountId: "", debit: 0, credit: 0, description: "" }]);
  };

  const removeJvLine = (idx: number) => {
    if (jvLines.length <= 2) return;
    setJvLines(prev => prev.filter((_, i) => i !== idx));
  };

  const updateJvLine = (index: number, field: string, val: any) => {
    setJvLines(prev => {
      const copy = [...prev];
      const updated = { ...copy[index], [field]: val };
      if (field === "debit" && (Number(val) > 0)) {
        updated.credit = 0;
      } else if (field === "credit" && (Number(val) > 0)) {
        updated.debit = 0;
      }
      copy[index] = updated;
      return copy;
    });
  };

  const totalJvDebit = jvLines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalJvCredit = jvLines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
  const isJvBalanced = Math.abs(totalJvDebit - totalJvCredit) < 0.01 && totalJvDebit > 0;

  const handlePostJv = async (e: React.FormEvent) => {
    e.preventDefault();
    setJvError(null);
    setJvSuccess(null);

    if (!isJvBalanced) {
      setJvError("Journal Voucher must be balanced: Total Debit must equal Total Credit.");
      return;
    }
    if (jvLines.some(l => !l.accountId)) {
      setJvError("All journal lines must have a valid Chart of Accounts selection.");
      return;
    }

    setIsSubmittingJv(true);
    try {
      await axios.post("/api/finance/journal-entries", {
        description: jvDescription,
        referenceType: jvReferenceType,
        entryDate: jvDate,
        lines: jvLines.map(l => ({
          accountId: l.accountId,
          debit: parseFloat(String(l.debit || 0)),
          credit: parseFloat(String(l.credit || 0)),
          description: l.description || jvDescription
        }))
      });
      setJvSuccess("Journal Voucher successfully posted to General Ledger with automated audit trail.");
      setShowJvForm(false);
      setJvDescription("");
      setJvLines([
        { accountId: "", debit: 0, credit: 0, description: "" },
        { accountId: "", debit: 0, credit: 0, description: "" }
      ]);
      loadData();
    } catch (err: any) {
      setJvError(err.response?.data?.error || "Failed to post Journal Voucher.");
    } finally {
      setIsSubmittingJv(false);
    }
  };

  // SOCPA Export
  const handleExportSocpa = async () => {
    let url = "/api/finance/export?";
    if (exportStartDate) url += `startDate=${encodeURIComponent(exportStartDate)}&`;
    if (exportEndDate) url += `endDate=${encodeURIComponent(exportEndDate)}&`;
    try {
      const tokenRes = await axios.post("/api/auth/download-token", {
        resourcePath: "/api/finance/export"
      });
      url += `downloadToken=${encodeURIComponent(tokenRes.data.downloadToken)}`;
      window.open(url, "_blank");
    } catch (e: any) {
      setError(e?.response?.data?.error || "Failed to generate secure SOCPA export link.");
    }
  };

  const handlePayVendorBill = async (bill: any) => {
    setError(null);
    setActionSuccess(null);
    setPayingBillId(bill.id);
    try {
      await axios.post(`/api/procurement/vendor-bills/${bill.id}/pay`, {
        bankAccountId: selectedPayBankId || undefined,
        paymentMethod: "BANK_TRANSFER",
        reference: `AP-PAY-${bill.code}`,
      });
      setActionSuccess(`Vendor Bill ${bill.code} (${bill.supplierName || "Vendor"}) settled via GL (Dr 2010 AP / Cr 1010 Cash)${selectedPayBankId ? " & Treasury Bank synced" : ""}.`);
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to settle vendor bill.");
    } finally {
      setPayingBillId(null);
    }
  };

  const handleAutoInvoiceTimesheet = async (groupTimesheetId: string) => {
    setError(null);
    setActionSuccess(null);
    setInvoicingTsId(groupTimesheetId);
    try {
      const res = await axios.post(`/api/finance/invoices/from-timesheet/${groupTimesheetId}`);
      const invCode = res.data?.invoice?.code || res.data?.code || "Invoice";
      setActionSuccess(`Consolidated Manpower Tax Invoice ${invCode} created & linked to ZATCA pipeline.`);
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to auto-generate timesheet invoice.");
    } finally {
      setInvoicingTsId(null);
    }
  };

  if (loading) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24 space-y-4">
        <Loader2 className="animate-spin text-brand-purple" size={36} />
        <span className="text-xs font-semibold text-brand-text-secondary">
          {isRtl ? "جاري تحميل المركز المالي وسجلات الأستاذ العام..." : "Loading Financial Hub & Ledger Records..."}
        </span>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={error} />
      <FormSuccess message={actionSuccess} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Finance & Compliance", href: "/finance" },
              { label: "Financial Hub & ZATCA Invoicing" }
            ]} 
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Coins size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 leading-snug">
                {isRtl ? "المركز المالي وفوترة زاتكا" : "Financial Hub & ZATCA Invoicing Master Console"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isRtl
                  ? "اعتماد المرحلة الثانية لهيئة الزكاة، أعمار الذمم المدينة، قيود اليومية المزدوجة، وتدقيق إقرارات ضريبة القيمة المضافة."
                  : "ZATCA Phase 2 clearance, accounts receivable aging, double-entry GL journal vouchers, and VAT return audits."}
              </p>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 pt-3 border-t border-slate-100 2xl:border-t-0 2xl:pt-0 2xl:shrink-0">
          <Link to="/treasury" className="w-full sm:w-auto">
            <ActionButton variant="outline" icon={Landmark} className="w-full h-full sm:w-auto sm:h-auto px-3 sm:px-3.5 text-center leading-tight">
              {isRtl ? "الخزينة والبنوك" : "Treasury & Banks"}
            </ActionButton>
          </Link>
          <Link to="/admin/zatca" className="w-full sm:w-auto">
            <ActionButton variant="outline" icon={ShieldCheck} className="w-full h-full sm:w-auto sm:h-auto px-3 sm:px-3.5 text-center leading-tight">
              {isRtl ? "إعدادات زاتكا" : "ZATCA Settings"}
            </ActionButton>
          </Link>
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={loadData}
            title={isRtl ? "تحديث الأستاذ العام" : "Refresh Ledger"}
            className="w-full h-full sm:w-auto sm:h-auto px-3 sm:px-3.5 text-center leading-tight"
          >
            {isRtl ? "تحديث" : "Refresh"}
          </ActionButton>
          <ActionButton
            variant="outline"
            icon={BookOpen}
            onClick={() => {
              handleTabChange("coa_ledger");
              setShowJvForm(true);
            }}
            className="w-full h-full sm:w-auto sm:h-auto px-3 sm:px-3.5 text-center leading-tight"
          >
            {isRtl ? "ترحيل قيد يومية" : "Post Journal Voucher"}
          </ActionButton>
          <Link to="/finance/invoices/new" className="col-span-2 sm:col-span-1 sm:w-auto">
            <ActionButton
              variant="primary"
              icon={Plus}
              className="w-full h-full sm:w-auto sm:h-auto px-3.5 text-center leading-tight"
            >
              {isRtl ? "إنشاء فاتورة ضريبية" : "Create Tax Invoice"}
            </ActionButton>
          </Link>
        </div>
      </div>

      {/* 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title={isRtl ? "الذمم المدينة (AR)" : "Accounts Receivable (AR)"}
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(accountsReceivable)}
          icon={Landmark}
          color="green"
        />
        <SummaryCard
          title={isRtl ? "التحصيلات النقدية المحققة" : "Cash Collections Realized"}
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(totalPaid)}
          icon={TrendingUp}
          color="blue"
        />
        <SummaryCard
          title={isRtl ? "الإيرادات المفوترة منذ بداية العام" : "Billed Revenue YTD"}
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(totalReceivables)}
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title={isRtl ? "الفواتير المتأخرة (>30 يوماً)" : "Overdue Invoices (>30d)"}
          value={isCostMasked ? "SAR [RESTRICTED]" : `${formatSAR(overdueAmount)} (${overdueInvoices.length})`}
          icon={AlertTriangle}
          color={overdueInvoices.length > 0 ? "slate" : "green"}
        />
      </SummaryCardGrid>

      {/* Segmented 6-Tab Navigation Bar */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 rounded-xl border border-slate-200/80 max-w-full overflow-x-auto">
        {[
          { id: "overview", label: isRtl ? "الملخص المالي" : "Financial Overview", icon: BarChart3 },
          { id: "invoice_ready", label: isRtl ? `جاهزة للفوترة (${invoiceReadyRecords.length})` : `Invoice-Ready Queue (${invoiceReadyRecords.length})`, icon: Clock },
          { id: "invoices", label: isRtl ? `الفواتير الضريبية (${invoices.length})` : `Tax Invoices (${invoices.length})`, icon: Receipt },
          { id: "supplier_invoices", label: isRtl ? `ذمم الموردين وأوامر الشراء (${vendorBills.length} فواتير / ${pos.length} أوامر)` : `Vendor AP & POs (${vendorBills.length} Bills / ${pos.length} POs)`, icon: ShoppingBag },
          { id: "coa_ledger", label: isRtl ? "دليل الحسابات والأستاذ العام" : "Chart of Accounts & GL", icon: BookOpen },
          { id: "reports", label: isRtl ? "تقارير الضرائب وسوكبا" : "Tax & SOCPA Reports", icon: ShieldCheck },
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                isActive
                  ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon size={14} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ========================================================= */}
      {/* TAB 1: EXECUTIVE FINANCIAL OVERVIEW */}
      {/* ========================================================= */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          {/* Accounts Receivable Aging Analysis Card */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-brand-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <Clock size={16} className="text-brand-purple shrink-0" />
                  {isRtl
                    ? "تحليل أعمار الذمم المدينة (الشروط التجارية السعودية)"
                    : "Accounts Receivable (AR) Aging Analysis (Saudi Commercial Terms)"}
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  {isRtl
                    ? "تصنيف المخاطر الائتمانية الفوري حسب تاريخ إصدار الفاتورة وفق دورات السداد المعيارية (30 يوماً)."
                    : "Real-time exposure categorization by invoice issue date across standard Net 30 billing cycles."}
                </p>
              </div>
              <span className="font-mono text-xs font-bold text-slate-500">
                {isRtl ? "إجمالي غير المحصل: " : "Total Uncollected: "}
                <strong className="text-slate-900" dir="ltr">
                  {isCostMasked || agingData?.ar?.buckets === "Restricted"
                    ? "SAR [RESTRICTED]"
                    : formatSAR(
                        typeof agingData?.ar?.buckets === "object" && agingData?.ar?.buckets !== null
                          ? agingData.ar.buckets.totalOutstanding ?? 0
                          : accountsReceivable
                      )}
                </strong>
              </span>
            </div>

            {(() => {
              const liveAr = typeof agingData?.ar?.buckets === "object" && agingData?.ar?.buckets !== null ? agingData.ar.buckets : null;
              const isArRestricted = isCostMasked || agingData?.ar?.buckets === "Restricted";
              const bucketsList = [
                {
                  label: isRtl ? "جاري (اليوم)" : "Current",
                  sub: isRtl ? "سيولة صحية" : "Healthy liquidity",
                  val: liveAr ? liveAr.current : arAging.current,
                  cls: "bg-emerald-50/70 border-emerald-200 text-emerald-900",
                  lblCls: "text-emerald-800",
                  subCls: "text-emerald-700",
                },
                {
                  label: isRtl ? "1 – 30 يوماً" : "1 – 30 Days",
                  sub: isRtl ? "تحصيل اعتيادي" : "Standard collection",
                  val: liveAr ? liveAr.days1to30 : arAging.days30to60,
                  cls: "bg-blue-50/70 border-blue-200 text-blue-900",
                  lblCls: "text-blue-800",
                  subCls: "text-blue-700",
                },
                {
                  label: isRtl ? "31 – 60 يوماً" : "31 – 60 Days",
                  sub: isRtl ? "يتطلب متابعة" : "Follow-up required",
                  val: liveAr ? liveAr.days31to60 : arAging.days60to90,
                  cls: "bg-amber-50/70 border-amber-200 text-amber-900",
                  lblCls: "text-amber-800",
                  subCls: "text-amber-700",
                },
                {
                  label: isRtl ? "61 – 90 يوماً" : "61 – 90 Days",
                  sub: isRtl ? "تنبيه تجاري" : "Commercial alert",
                  val: liveAr ? liveAr.days61to90 : arAging.days90to120,
                  cls: "bg-orange-50/70 border-orange-200 text-orange-900",
                  lblCls: "text-orange-800",
                  subCls: "text-orange-700",
                },
                {
                  label: isRtl ? "متأخر +90 يوماً" : "90+ Days Delinquent",
                  sub: isRtl ? "إشعار قانوني" : "Legal notice trigger",
                  val: liveAr ? liveAr.days90Plus : arAging.days120plus,
                  cls: "bg-red-50/70 border-red-200 text-red-900",
                  lblCls: "text-red-800",
                  subCls: "text-red-700",
                },
              ];
              return (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
                  {bucketsList.map((b) => (
                    <div key={b.label} className={`p-3.5 border rounded-xl ${b.cls}`}>
                      <span className={`text-[11px] font-bold uppercase block ${b.lblCls}`}>{b.label}</span>
                      <span className="font-mono font-semibold text-base block mt-1" dir="ltr">
                        {isArRestricted ? "SAR [RESTRICTED]" : formatSAR(b.val || 0)}
                      </span>
                      <span className={`text-[11px] block mt-0.5 ${b.subCls}`}>{b.sub}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          {/* Live Accounts Payable (AP) Aging & Treasury Cash Reconciliation */}
          {agingData && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-brand-border pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                      <ShoppingBag size={16} className="text-brand-purple shrink-0" />
                      {isRtl ? "جدول أعمار الذمم الدائنة (AP)" : "Accounts Payable (AP) Aging Schedule"}
                    </h3>
                    <p className="text-xs text-brand-text-secondary mt-0.5">
                      {isRtl
                        ? "فواتير الموردين غير المسددة والمطابقة ثلاثياً بدقة الهللة حسب فترات الاستحقاق."
                        : "Unpaid 3-way matched supplier bills tracked in Halala precision across vendor due buckets."}
                    </p>
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-600">
                    {isRtl ? "إجمالي الذمم الدائنة: " : "Total AP Due: "}
                    <strong className="text-slate-900" dir="ltr">{isCostMasked || typeof agingData.ap?.buckets === "string" ? "SAR [RESTRICTED]" : formatSAR(agingData.ap?.buckets?.totalPayable || 0)}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    { key: "current", label: isRtl ? "جاري" : "Current", value: typeof agingData.ap?.buckets === "object" ? agingData.ap?.buckets?.current : "Restricted", tone: "bg-emerald-50/70 border-emerald-200 text-emerald-900" },
                    { key: "1-30", label: isRtl ? "1 – 30 يوماً" : "1 – 30d", value: typeof agingData.ap?.buckets === "object" ? agingData.ap?.buckets?.days1to30 : "Restricted", tone: "bg-blue-50/70 border-blue-200 text-blue-900" },
                    { key: "31-60", label: isRtl ? "31 – 60 يوماً" : "31 – 60d", value: typeof agingData.ap?.buckets === "object" ? agingData.ap?.buckets?.days31to60 : "Restricted", tone: "bg-amber-50/70 border-amber-200 text-amber-900" },
                    { key: "61-90", label: isRtl ? "61 – 90 يوماً" : "61 – 90d", value: typeof agingData.ap?.buckets === "object" ? agingData.ap?.buckets?.days61to90 : "Restricted", tone: "bg-orange-50/70 border-orange-200 text-orange-900" },
                    { key: "90+", label: isRtl ? "90+ يوماً" : "90+ Days", value: typeof agingData.ap?.buckets === "object" ? agingData.ap?.buckets?.days90Plus : "Restricted", tone: "bg-rose-50/70 border-rose-200 text-rose-900" },
                  ].map((b) => (
                    <div key={b.key} className={`p-3 rounded-xl border ${b.tone}`}>
                      <span className="text-[11px] font-bold uppercase block opacity-80">{b.label}</span>
                      <span className="font-mono font-semibold text-sm block mt-1" dir="ltr">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(b.value || 0)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-brand-border pb-2.5 gap-2">
                    <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                      <Landmark size={16} className="text-emerald-600 shrink-0" />
                      {isRtl ? "الوضع النقدي والخزينة" : "Cash & Treasury Position"}
                    </h3>
                    <Link to="/treasury" className="text-[11px] font-bold text-brand-purple hover:underline shrink-0">
                      {isRtl ? "فتح الخزينة ←" : "Open Treasury →"}
                    </Link>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-100 gap-2">
                      <span className="text-slate-600 font-semibold">
                        {isRtl ? `حسابات بنوك الخزينة (${bankAccounts.length})` : `Treasury Bank Accounts (${bankAccounts.length})`}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 shrink-0" dir="ltr">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(agingData.cashPosition?.treasuryBanksTotal || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-100 gap-2">
                      <span className="text-slate-600 font-semibold">
                        {isRtl ? "رصيد النقدية والبنوك (حساب 1010)" : "GL 1010 Cash & Banks Balance"}
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 shrink-0" dir="ltr">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(agingData.cashPosition?.glCashBalance || 0)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 font-medium">
                    {isRtl ? "مطابقة الأستاذ المساعد مع العام" : "Sub-ledger vs GL Sync"}
                  </span>
                  <span className="font-mono font-bold text-brand-purple" dir="ltr">
                    {isCostMasked
                      ? (isRtl ? "مخفي" : "MASKED")
                      : formatSAR(
                          Number(agingData.cashPosition?.treasuryBanksTotal || 0) -
                            Number(agingData.cashPosition?.glCashBalance || 0)
                        )}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Recent Invoices Ledger */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-3">
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                <Receipt size={16} className="text-brand-purple shrink-0" />
                {isRtl ? "أحدث الفواتير الضريبية واعتمادات زاتكا" : "Recent Tax Invoices & ZATCA Clearances"}
              </h3>
              <button 
                onClick={() => handleTabChange("invoices")}
                className="text-xs font-bold text-brand-purple hover:underline flex items-center gap-1 cursor-pointer"
              >
                {isRtl ? `عرض سجل الفواتير الكامل (${invoices.length})` : `View Full Invoices Ledger (${invoices.length})`}
                <ChevronRight size={14} className={isRtl ? "rotate-180" : ""} />
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-brand-border">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                    <th className="p-3.5">{isRtl ? "رقم الفاتورة" : "Invoice Code"}</th>
                    <th className="p-3.5">{isRtl ? "العميل" : "Client Partner"}</th>
                    <th className="p-3.5">{isRtl ? "تاريخ الإصدار" : "Issue Date"}</th>
                    <th className="p-3.5">{isRtl ? "الإجمالي شامل الضريبة (15%)" : "Gross Total (15% VAT)"}</th>
                    <th className="p-3.5">{isRtl ? "اعتماد زاتكا" : "ZATCA Clearance"}</th>
                    <th className="p-3.5">{isRtl ? "الحالة" : "Status"}</th>
                    <th className="p-3.5 text-end">{isRtl ? "الملف" : "Dossier"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {invoices.slice(0, 5).map(inv => {
                    const gross = getInvoiceGross(inv);
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          <Link to={`/finance/invoices/${inv.id}`} className="hover:underline">
                            {inv.code}
                          </Link>
                        </td>
                        <td className="p-3.5 font-bold text-slate-800">
                          {inv.client?.name || (isRtl ? "عميل مؤسسي" : "Corporate Client")}
                        </td>
                        <td className="p-3.5 font-mono text-slate-600" dir="ltr">
                          {formatSafe(inv.createdAt, "yyyy-MM-dd")}
                        </td>
                        <td className="p-3.5 font-mono font-bold tabular-nums text-slate-900" dir="ltr">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(gross)}
                        </td>
                        <td className="p-3.5">
                          {inv.zatcaClearanceStatus === "CLEARED" ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <CheckCircle2 size={11} /> {isRtl ? "معتمدة (المرحلة 2)" : "Phase 2 Cleared"}
                            </span>
                          ) : inv.isIssued ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-800 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                              <ShieldCheck size={11} /> {isRtl ? "تشفير TLV" : "Cryptographic TLV"}
                            </span>
                          ) : (
                            <span className="text-[11px] font-bold text-slate-400">
                              {isRtl ? "قبل الإصدار" : "Pre-Issuance"}
                            </span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <StatusBadge 
                            status={inv.status} 
                            variant={inv.status === "PAID" ? "success" : inv.status === "UNPAID" ? "info" : "neutral"} 
                          />
                        </td>
                        <td className="p-3.5 text-end">
                          <Link
                            to={`/finance/invoices/${inv.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition-all"
                          >
                            {isRtl ? "عرض" : "View"} <ArrowRight size={11} className={isRtl ? "rotate-180" : ""} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 2: BILLING & INVOICE-READY QUEUE */}
      {/* ========================================================= */}
      {activeTab === "invoice_ready" && (
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
            <div>
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                <Clock size={16} className="text-brand-purple" />
                Unbilled Operational Handover & Invoice-Ready Queue
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Approved project milestone deliverables, timesheets, and heavy fleet rentals awaiting commercial tax invoicing.
              </p>
            </div>
            <Link to="/invoice-requests">
              <ActionButton variant="outline" icon={ExternalLink} className="py-1.5 text-xs">
                Manage Milestone Claims
              </ActionButton>
            </Link>
          </div>

          {/* Module Filter Pills & Search */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/90 rounded-xl border border-slate-200">
              <button
                onClick={() => setReadyModuleFilter("ALL")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  readyModuleFilter === "ALL" ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                All Modules ({invoiceReadyRecords.length})
              </button>
              <button
                onClick={() => setReadyModuleFilter("PROJECTS")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  readyModuleFilter === "PROJECTS" ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Project Milestones
              </button>
              <button
                onClick={() => setReadyModuleFilter("MANPOWER")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  readyModuleFilter === "MANPOWER" ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Manpower Timesheets
              </button>
              <button
                onClick={() => setReadyModuleFilter("FLEET")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  readyModuleFilter === "FLEET" ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Fleet Rentals
              </button>
            </div>

            <div className="relative w-full lg:w-72">
              <Search size={14} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search ready records..."
                value={readySearch}
                onChange={e => setReadySearch(e.target.value)}
                className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>

          {/* Queue Table */}
          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3.5">Source Record Code</th>
                  <th className="p-3.5">Originating Module</th>
                  <th className="p-3.5">Client Partner</th>
                  <th className="p-3.5">Unbilled Amount</th>
                  <th className="p-3.5">Verification Date</th>
                  <th className="p-3.5 text-end">Release Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {paginatedReady.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center">
                      <EmptyState
                        icon={Clock}
                        title="Invoice-Ready Queue Is Clear"
                        description="All approved operational records have been converted into official tax invoices."
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedReady.map(r => (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        {r.code}
                      </td>
                      <td className="p-3.5">
                        <span className="font-bold uppercase text-[11px] text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                          {r.sourceModule || r.source_module || "OPERATIONS"}
                        </span>
                      </td>
                      <td className="p-3.5 font-bold text-slate-800">
                        {r.client?.name || "Corporate Client"}
                      </td>
                      <td className="p-3.5 font-mono font-bold tabular-nums text-emerald-700">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(r.amount || r.totalAmount || 0))}
                      </td>
                      <td className="p-3.5 font-mono text-slate-500">
                        {formatSafe(r.createdAt, "yyyy-MM-dd HH:mm")}
                      </td>
                      <td className="p-3.5 text-end">
                        <div className="flex items-center justify-end gap-1.5">
                          {(r.groupTimesheetId || r.group_timesheet_id) && (
                            <button
                              type="button"
                              disabled={invoicingTsId === (r.groupTimesheetId || r.group_timesheet_id)}
                              onClick={() => handleAutoInvoiceTimesheet(r.groupTimesheetId || r.group_timesheet_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50"
                              title="1-Click Consolidated Manpower Tax Invoice"
                            >
                              <CheckCircle2 size={12} />
                              {invoicingTsId === (r.groupTimesheetId || r.group_timesheet_id) ? "Invoicing..." : "1-Click Invoice"}
                            </button>
                          )}
                          <Link
                            to={`/finance/invoices/new?invoiceReadyId=${r.id}&clientId=${r.clientId || r.client_id}&amount=${r.amount || r.totalAmount}&sourceCode=${r.code}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs"
                          >
                            Create Tax Invoice <ArrowRight size={12} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={readyPage}
            totalPages={Math.ceil(filteredReady.length / readyPageSize) || 1}
            totalItems={filteredReady.length}
            pageSize={readyPageSize}
            onPageChange={setReadyPage}
          />
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 3: TAX INVOICES & ZATCA CLEARANCE */}
      {/* ========================================================= */}
      {activeTab === "invoices" && (
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
            <div>
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                <Receipt size={16} className="text-brand-purple" />
                Master Tax Invoices & ZATCA Phase 2 Clearance Ledger
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Statutory Fatoorah documents with Phase 2 cryptographic TLV hashes, QR stamps, and payment collection tracking.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                variant="outline"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Tax_Invoices_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Invoice Code", "Type Code", "Client", "Client CR", "Client VAT", "Issue Date", "Net Amount (SAR)", "VAT (SAR)", "Gross Total (SAR)", "ZATCA Status", "Status"],
                    filteredInvoices.map(inv => {
                      const net = Number(inv.amount || 0);
                      const vat = inv.vatAmount !== undefined && inv.vatAmount !== null ? Number(inv.vatAmount) : net * 0.15;
                      const gross = inv.grossAmount !== undefined && inv.grossAmount !== null ? Number(inv.grossAmount) : net + vat;
                      return [
                        inv.code || "",
                        inv.invoiceTypeCode || "388",
                        inv.client?.name || "",
                        inv.client?.crNumber || inv.client?.cr_number || "",
                        inv.client?.vatNumber || inv.client?.vat_number || "",
                        formatSafe(inv.createdAt, "yyyy-MM-dd"),
                        isCostMasked ? "[RESTRICTED]" : net.toFixed(2),
                        isCostMasked ? "[RESTRICTED]" : vat.toFixed(2),
                        isCostMasked ? "[RESTRICTED]" : gross.toFixed(2),
                        inv.zatcaClearanceStatus || (inv.isIssued ? "ISSUED" : "PRE_CLEARANCE"),
                        inv.status || "",
                      ];
                    })
                  );
                }}
              >
                Export CSV
              </ActionButton>
              <Link to="/finance/invoices/new">
                <ActionButton variant="primary" icon={Plus}>
                  {isRtl ? "إنشاء فاتورة ضريبية" : "Create Tax Invoice"}
                </ActionButton>
              </Link>
            </div>
          </div>

          {/* Search & Status Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/90 rounded-xl border border-slate-200">
              {["ALL", "DRAFT", "ISSUED", "PAID", "CANCELLED"].map(st => (
                <button
                  key={st}
                  onClick={() => setInvoiceStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    invoiceStatusFilter === st ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {st === "ALL" ? `All (${invoices.length})` : st}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search size={14} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search invoice code or client..."
                value={invoiceSearch}
                onChange={e => setInvoiceSearch(e.target.value)}
                className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3.5">Invoice Code</th>
                  <th className="p-3.5">Client Partner & CR / VAT</th>
                  <th className="p-3.5">Issue Date</th>
                  <th className="p-3.5">Net Amount</th>
                  <th className="p-3.5">15% VAT</th>
                  <th className="p-3.5">Gross Due</th>
                  <th className="p-3.5">ZATCA Status</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {paginatedInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center">
                      <EmptyState
                        icon={Receipt}
                        title="No Invoices Found"
                        description="No tax invoices match your active filters or search terms."
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedInvoices.map(inv => {
                    const net = Number(inv.amount || 0);
                    const vat = inv.vatAmount !== undefined && inv.vatAmount !== null ? Number(inv.vatAmount) : net * 0.15;
                    const gross = inv.grossAmount !== undefined && inv.grossAmount !== null ? Number(inv.grossAmount) : net + vat;

                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          <Link to={`/finance/invoices/${inv.id}`} className="hover:underline">
                            {inv.code}
                          </Link>
                        </td>

                        <td className="p-3.5">
                          <div className="font-bold text-slate-900">{inv.client?.name || "Corporate Client"}</div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            CR: {inv.client?.crNumber || inv.client?.cr_number || "—"} • VAT: {inv.client?.vatNumber || inv.client?.vat_number || "—"}
                          </div>
                        </td>

                        <td className="p-3.5 font-mono text-slate-600">
                          {formatSafe(inv.createdAt, "yyyy-MM-dd")}
                        </td>

                        <td className="p-3.5 font-mono tabular-nums text-slate-800">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(net)}
                        </td>

                        <td className="p-3.5 font-mono tabular-nums text-slate-600">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(vat)}
                        </td>

                        <td className="p-3.5 font-mono font-bold tabular-nums text-emerald-800">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(gross)}
                        </td>

                        <td className="p-3.5">
                          {inv.zatcaClearanceStatus === "CLEARED" ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <CheckCircle2 size={11} /> Phase 2 Cleared
                            </span>
                          ) : inv.isIssued ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-800 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                              <ShieldCheck size={11} /> Phase 2 Ready
                            </span>
                          ) : (
                            <span className="text-[11px] font-bold text-slate-400">Pre-Clearance</span>
                          )}
                        </td>

                        <td className="p-3.5">
                          <StatusBadge 
                            status={inv.status} 
                            variant={inv.status === "PAID" ? "success" : inv.status === "UNPAID" ? "info" : "neutral"} 
                          />
                        </td>

                        <td className="p-3.5 text-end">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              to={`/finance/invoices/${inv.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition-all"
                            >
                              Dossier
                            </Link>
                            <button
                              onClick={async () => {
                                try {
                                  const resourcePath = `/api/finance/invoices/${inv.id}/pdf`;
                                  const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                                  const scopedToken = tokenRes.data.downloadToken;
                                  window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank");
                                } catch (e: any) {
                                  setError(e?.response?.data?.error || "Failed to generate secure invoice PDF link.");
                                }
                              }}
                              className="p-1.5 text-slate-500 hover:text-brand-purple hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                              title="Download PDF"
                            >
                              <Download size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={invoicePage}
            totalPages={Math.ceil(filteredInvoices.length / invoicePageSize) || 1}
            totalItems={filteredInvoices.length}
            pageSize={invoicePageSize}
            onPageChange={setInvoicePage}
          />
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 4: VENDOR INVOICES & 3-WAY MATCH AP */}
      {/* ========================================================= */}
      {activeTab === "supplier_invoices" && (
        <div className="space-y-6">
          {/* Real Vendor Bills (AP) Settlement Ledger */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <Receipt size={16} className="text-brand-purple" />
                  Accounts Payable — Supplier Bills &amp; Direct Settlement ({vendorBills.length})
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  3-Way Matched Vendor Bills ready for AP disbursement (auto-posts Dr 2010 AP / Cr 1010 Cash &amp; syncs Treasury Bank balance).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {bankAccounts.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-slate-600">Disburse From:</span>
                    <select
                      value={selectedPayBankId}
                      onChange={(e) => setSelectedPayBankId(e.target.value)}
                      className="px-2.5 py-1.5 border border-brand-border rounded-lg bg-slate-50 font-semibold text-xs"
                    >
                      <option value="">GL 1010 Only (No Bank Link)</option>
                      {bankAccounts.map((bk: any) => (
                        <option key={bk.id} value={bk.id}>
                          {bk.bankName} — {bk.accountName} ({isCostMasked ? "MASKED" : formatSAR(bk.currentBalance)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <ActionButton
                  variant="outline"
                  size="sm"
                  icon={Download}
                  onClick={() => {
                    exportCsvSafe(
                      `GCM_AP_Vendor_Bills_${new Date().toISOString().slice(0, 10)}.csv`,
                      ["Bill Code", "Vendor Invoice #", "Supplier", "PO Code", "Total Incl. VAT (SAR)", "3-Way Match Status", "AP Status", "Paid At"],
                      vendorBills.map((bill: any) => [
                        bill.code || "",
                        bill.vendorBillNo || bill.invoiceNumber || "",
                        bill.supplierName || bill.po?.supplierName || "",
                        bill.po?.code || "",
                        isCostMasked ? "[RESTRICTED]" : Number(bill.totalAmount || 0).toFixed(2),
                        bill.matchingStatus || bill.matchStatus || "",
                        bill.status || "",
                        bill.paidAt ? formatSafe(bill.paidAt, "yyyy-MM-dd") : "",
                      ])
                    );
                  }}
                >
                  Export CSV
                </ActionButton>
                <Link to="/procurement">
                  <ActionButton variant="outline" icon={ExternalLink} className="py-1.5 text-xs">
                    Open Procurement Portal
                  </ActionButton>
                </Link>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-brand-border">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                    <th className="p-3.5">Bill Code</th>
                    <th className="p-3.5">Vendor Invoice #</th>
                    <th className="p-3.5">Supplier / PO</th>
                    <th className="p-3.5">Total (Incl. VAT)</th>
                    <th className="p-3.5">3-Way Match</th>
                    <th className="p-3.5">AP Status</th>
                    <th className="p-3.5 text-end">Settlement Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {vendorBills.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center">
                        <EmptyState
                          icon={Receipt}
                          title="No Supplier Bills Recorded Yet"
                          description="Log a Vendor Bill in Procurement → Supplier Bills & 3-Way Match to reconcile and settle AP."
                        />
                      </td>
                    </tr>
                  ) : (
                    vendorBills.map((bill: any) => (
                      <tr key={bill.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">{bill.code}</td>
                        <td className="p-3.5 font-mono font-semibold text-slate-700">{bill.vendorBillNo || bill.invoiceNumber || "—"}</td>
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900">{bill.supplierName || bill.po?.supplierName || "Supplier"}</div>
                          {bill.po?.code && (
                            <div className="text-[11px] font-mono text-slate-400">PO: {bill.po.code}</div>
                          )}
                        </td>
                        <td className="p-3.5 font-mono font-bold tabular-nums text-slate-900">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(bill.totalAmount || 0))}
                        </td>
                        <td className="p-3.5">
                          {(() => {
                            const matchStatus = bill.matchingStatus || bill.matchStatus || "MATCHED";
                            return (
                              <StatusBadge
                                status={matchStatus}
                                variant={
                                  matchStatus === "MATCHED" || matchStatus === "APPROVED"
                                    ? "success"
                                    : matchStatus === "DISCREPANCY" || matchStatus === "TOLERANCE_EXCEEDED"
                                    ? "error"
                                    : "warning"
                                }
                              />
                            );
                          })()}
                        </td>
                        <td className="p-3.5">
                          <StatusBadge
                            status={bill.status}
                            variant={
                              bill.status === "PAID"
                                ? "success"
                                : bill.status === "APPROVED"
                                ? "info"
                                : bill.status === "DISCREPANCY"
                                ? "error"
                                : "warning"
                            }
                          />
                        </td>
                        <td className="p-3.5 text-end">
                          {bill.status === "APPROVED" ? (
                            <button
                              type="button"
                              disabled={payingBillId === bill.id}
                              onClick={() => handlePayVendorBill(bill)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50"
                            >
                              <CreditCard size={12} />
                              {payingBillId === bill.id ? "Settling..." : "Pay Bill"}
                            </button>
                          ) : bill.status === "PAID" ? (
                            <div className="text-end">
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 size={13} /> Paid
                              </span>
                              {(bill.bankAccount?.bankName || bill.paidAt) && (
                                <div className="text-[11px] text-slate-500 font-mono">
                                  {bill.bankAccount?.bankName ? `${bill.bankAccount.bankName}` : ""}
                                  {bill.bankAccount?.bankName && bill.paidAt ? " • " : ""}
                                  {bill.paidAt ? formatSafe(bill.paidAt, "yyyy-MM-dd") : ""}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-semibold">Pending Approval</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={jvPage}
              totalPages={Math.max(1, Math.ceil(jvTotalItems / jvPageSize))}
              totalItems={jvTotalItems}
              pageSize={jvPageSize}
              onPageChange={handleJvPageChange}
            />
          </div>

          {/* Open Purchase Order Commitments */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <ShoppingBag size={16} className="text-brand-purple" />
                  Purchase Order Commitments ({pos.length})
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  Automated reconciliation enforcing 0% price variance and &plusmn;5% quantity tolerance between PO, GRN, and Vendor Invoice.
                </p>
              </div>
            </div>

          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3.5">PO Reference</th>
                  <th className="p-3.5">Supplier / Subcontractor</th>
                  <th className="p-3.5">Committed Amount</th>
                  <th className="p-3.5">3-Way Match Status</th>
                  <th className="p-3.5">Procurement Stage</th>
                  <th className="p-3.5 text-end">AP Reconciliation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {pos.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center">
                      <EmptyState
                        icon={ShoppingBag}
                        title="No Vendor Commitments Found"
                        description="No purchase orders are currently open for AP reconciliation."
                      />
                    </td>
                  </tr>
                ) : (
                  pos.map(p => (
                    <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        <Link to={`/procurement/pos/${p.id}`} className="hover:underline">
                          {p.code}
                        </Link>
                      </td>
                      <td className="p-3.5 font-bold text-slate-800">
                        {p.supplierName || p.supplier?.name || "Vendor Partner"}
                      </td>
                      <td className="p-3.5 font-mono font-bold tabular-nums text-slate-900">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(p.totalAmount || 0))}
                      </td>
                      <td className="p-3.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          <CheckCircle2 size={11} /> 0% Price / 5% Qty Match
                        </span>
                      </td>
                      <td className="p-3.5">
                        <StatusBadge status={p.status} variant="info" />
                      </td>
                      <td className="p-3.5 text-end">
                        <Link
                          to={`/procurement/pos/${p.id}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition-all"
                        >
                          View PO <ArrowRight size={11} />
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

      {/* ========================================================= */}
      {/* TAB 5: CHART OF ACCOUNTS & GENERAL LEDGER */}
      {/* ========================================================= */}
      {activeTab === "coa_ledger" && (
        <div className="space-y-6">
          {/* Balanced Double-Entry Journal Voucher (JV) Creation Card */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-brand-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <BookOpen size={16} className="text-brand-purple" />
                  Balanced Double-Entry Journal Voucher (JV) Creation
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  Post manual accruals, payroll adjustments, and depreciation entries into Chart of Accounts under SOCPA guidelines.
                </p>
              </div>
              <ActionButton
                variant={showJvForm ? "outline" : "primary"}
                icon={showJvForm ? X : Plus}
                onClick={() => setShowJvForm(!showJvForm)}
              >
                {showJvForm
                  ? (isRtl ? "إغلاق النموذج" : "Collapse Form")
                  : (isRtl ? "إنشاء قيد يومية" : "Formulate Journal Voucher")}
              </ActionButton>
            </div>

            <FormError message={jvError} />
            <FormSuccess message={jvSuccess} />

            {showJvForm && (
              <form onSubmit={handlePostJv} className="space-y-6 pt-2">
                {/* Section 1: JV Reference Type, Date & Description */}
                <div className="p-4 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                    Section 1: Reference Context & Audit Description
                  </span>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                        JV Reference Type
                      </label>
                      <select
                        value={jvReferenceType}
                        onChange={e => setJvReferenceType(e.target.value)}
                        className="w-full text-xs font-bold bg-white border border-slate-200 rounded-lg px-3 py-2"
                      >
                        <option value="MANUAL_JV">Manual Journal Voucher (MANUAL_JV)</option>
                        <option value="ACCRUAL">End-of-Month Accrual (ACCRUAL)</option>
                        <option value="ADJUSTMENT">Audit Adjustment (ADJUSTMENT)</option>
                        <option value="PAYROLL_ADJUSTMENT">Payroll Adjustment (PAYROLL)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                        Transaction Date
                      </label>
                      <input
                        type="date"
                        required
                        value={jvDate}
                        onChange={e => setJvDate(e.target.value)}
                        className="w-full text-xs font-bold font-mono bg-white border border-slate-200 rounded-lg px-3 py-2"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                        Audit Journal Description <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={jvDescription}
                        onChange={e => setJvDescription(e.target.value)}
                        placeholder="e.g. Accrued site electricity & water Yanbu Depot"
                        className="w-full text-xs font-medium bg-white border border-slate-200 rounded-lg px-3 py-2"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 2: Dynamic Dr/Cr Line Item Rows */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                      Section 2: Double-Entry Debit & Credit Distribution
                    </span>
                    <button
                      type="button"
                      onClick={addJvLine}
                      className="text-xs font-bold text-brand-purple hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={14} /> Add Line Item
                    </button>
                  </div>

                  <div className="space-y-2">
                    {jvLines.map((line, idx) => (
                      <div key={idx} className="flex flex-col md:flex-row items-center gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                        <div className="w-full md:w-1/3">
                          <select
                            required
                            value={line.accountId}
                            onChange={e => updateJvLine(idx, "accountId", e.target.value)}
                            className="w-full text-xs font-bold bg-white border border-slate-200 rounded-lg px-3 py-2"
                          >
                            <option value="">Select Account...</option>
                            {accounts.map(acc => (
                              <option key={acc.id} value={acc.id}>
                                [{acc.code}] {acc.name} ({acc.type})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="w-full md:w-1/4">
                          <input
                            type="text"
                            placeholder="Line description..."
                            value={line.description}
                            onChange={e => updateJvLine(idx, "description", e.target.value)}
                            className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2"
                          />
                        </div>

                        <div className="w-full md:w-1/6">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="Debit (SAR)"
                            value={line.debit || ""}
                            onChange={e => updateJvLine(idx, "debit", parseFloat(e.target.value) || 0)}
                            className="w-full text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                          />
                        </div>

                        <div className="w-full md:w-1/6">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="Credit (SAR)"
                            value={line.credit || ""}
                            onChange={e => updateJvLine(idx, "credit", parseFloat(e.target.value) || 0)}
                            className="w-full text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                          />
                        </div>

                        {jvLines.length > 2 && (
                          <button
                            type="button"
                            onClick={() => removeJvLine(idx)}
                            className="p-2 text-slate-400 hover:text-red-600 rounded-lg"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Balance Verification Strip */}
                  <div className={`p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-4 ${
                    isJvBalanced 
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900" 
                      : "bg-red-50 border-red-200 text-red-900"
                  }`}>
                    <div className="flex items-center gap-2">
                      {isJvBalanced ? (
                        <CheckCircle2 size={18} className="text-emerald-600" />
                      ) : (
                        <AlertTriangle size={18} className="text-red-600" />
                      )}
                      <span className="text-xs font-bold">
                        {isJvBalanced 
                          ? "Journal Voucher is Balanced (Total Debit === Total Credit)" 
                          : "Unbalanced Entry: Debit and Credit totals must match exactly"}
                      </span>
                    </div>

                    <div className="flex items-center gap-6 font-mono text-xs font-semibold">
                      <div>Total Dr: {formatSAR(totalJvDebit)}</div>
                      <div>Total Cr: {formatSAR(totalJvCredit)}</div>
                    </div>
                  </div>
                </div>

                {/* Section 3: Submit Action */}
                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                  <ActionButton
                    type="button"
                    variant="outline"
                    onClick={() => setShowJvForm(false)}
                  >
                    Cancel
                  </ActionButton>
                  <ActionButton
                    type="submit"
                    variant="primary"
                    disabled={!isJvBalanced || isSubmittingJv}
                    loading={isSubmittingJv}
                    icon={Check}
                  >
                    Post Journal Voucher to General Ledger
                  </ActionButton>
                </div>
              </form>
            )}
          </div>

          {/* General Ledger Entries Table */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <Layers size={16} className="text-brand-purple" />
                  General Ledger Journal Entries ({journalEntries.length})
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  Append-only immutable record of all automatic and manual double-entry financial postings.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  variant="outline"
                  size="sm"
                  icon={Download}
                  onClick={() => {
                    exportCsvSafe(
                      `GCM_Journal_Entries_${new Date().toISOString().slice(0, 10)}.csv`,
                      ["JV Code", "Entry Date", "Reference Type", "Description", "Debit Total (SAR)", "Credit Total (SAR)", "Status"],
                      filteredJvs.map(jv => [
                        jv.code || "",
                        formatSafe(jv.entryDate, "yyyy-MM-dd"),
                        jv.referenceType || "",
                        jv.description || "",
                        isCostMasked ? "[RESTRICTED]" : Number(jv.totalDebit || 0).toFixed(2),
                        isCostMasked ? "[RESTRICTED]" : Number(jv.totalCredit || 0).toFixed(2),
                        jv.status || "POSTED",
                      ])
                    );
                  }}
                >
                  Export CSV
                </ActionButton>
                <div className="relative w-full sm:w-72">
                  <Search size={14} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search entries..."
                    value={jvSearch}
                    onChange={e => {
                      setJvSearch(e.target.value);
                      setJvPage(1);
                    }}
                    className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-brand-border">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                    <th className="p-3.5">JV Code</th>
                    <th className="p-3.5">Entry Date</th>
                    <th className="p-3.5">Reference Type</th>
                    <th className="p-3.5">Description</th>
                    <th className="p-3.5">Debit Total</th>
                    <th className="p-3.5">Credit Total</th>
                    <th className="p-3.5 text-end">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {jvLoading ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-xs text-slate-500">
                        Loading journal entries page...
                      </td>
                    </tr>
                  ) : paginatedJvs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center">
                        <EmptyState
                          icon={BookOpen}
                          title="No Journal Entries Found"
                          description="Post a manual journal voucher or issue an invoice to register entries."
                        />
                      </td>
                    </tr>
                  ) : (
                    paginatedJvs.map(jv => {
                      const isExpanded = expandedJvId === jv.id;
                      return (
                        <React.Fragment key={jv.id}>
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="p-3.5 font-mono font-bold text-brand-purple">
                              {jv.code}
                            </td>
                            <td className="p-3.5 font-mono text-slate-600">
                              {formatSafe(jv.entryDate, "yyyy-MM-dd")}
                            </td>
                            <td className="p-3.5">
                              <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                                {jv.referenceType}
                              </span>
                            </td>
                            <td className="p-3.5 font-medium text-slate-800">
                              {jv.description}
                            </td>
                            <td className="p-3.5 font-mono font-bold tabular-nums text-slate-900">
                              {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(jv.totalDebit || 0))}
                            </td>
                            <td className="p-3.5 font-mono font-bold tabular-nums text-slate-900">
                              {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(jv.totalCredit || 0))}
                            </td>
                            <td className="p-3.5 text-end">
                              <button
                                onClick={() => setExpandedJvId(isExpanded ? null : jv.id)}
                                className="text-brand-purple font-bold hover:underline"
                              >
                                {isExpanded ? "Hide Splits" : "View Splits"}
                              </button>
                            </td>
                          </tr>

                          {/* Expanded Splits Row */}
                          {isExpanded && jv.lines && (
                            <tr className="bg-indigo-50/30">
                              <td colSpan={7} className="p-4">
                                <div className="p-3 bg-white rounded-xl border border-indigo-100 space-y-2">
                                  <span className="text-[11px] uppercase font-bold text-brand-purple block">
                                    Debit / Credit Line Item Splits:
                                  </span>
                                  <div className="divide-y divide-slate-100 text-xs">
                                    {jv.lines.map((l: any, i: number) => (
                                      <div key={i} className="py-1.5 flex items-center justify-between">
                                        <div>
                                          <strong className="text-slate-800">
                                            [{l.account?.code || "ACC"}] {l.account?.name || "Account"}
                                          </strong>
                                          {l.description && (
                                            <span className="text-slate-500 text-[11px] ml-2">
                                              — {l.description}
                                            </span>
                                          )}
                                        </div>
                                        <div className="font-mono space-x-4">
                                          {l.debit > 0 && (
                                            <span className="text-emerald-700 font-bold">
                                              Dr {formatSAR(Number(l.debit))}
                                            </span>
                                          )}
                                          {l.credit > 0 && (
                                            <span className="text-brand-purple font-bold">
                                              Cr {formatSAR(Number(l.credit))}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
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

            <Pagination
              currentPage={jvPage}
              totalPages={Math.max(1, Math.ceil(jvTotalItems / jvPageSize))}
              totalItems={jvTotalItems}
              pageSize={jvPageSize}
              onPageChange={handleJvPageChange}
            />
          </div>

          {/* Chart of Accounts & Live Balances Table */}
          <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <BookOpen size={16} className="text-brand-purple" />
                  Chart of Accounts & Live Ledger Balances ({accounts.length})
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  Real-time trial balance calculated dynamically from posted double-entry journal vouchers under SOCPA compliance.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ActionButton
                  variant="outline"
                  size="sm"
                  icon={Download}
                  onClick={() => {
                    exportCsvSafe(
                      `GCM_Chart_Of_Accounts_${new Date().toISOString().slice(0, 10)}.csv`,
                      ["Account Code", "Account Title", "Arabic Name", "Classification", "Category", "Live Balance (SAR)"],
                      filteredAccounts.map(acc => [
                        acc.code || "",
                        acc.name || "",
                        acc.nameAr || "",
                        acc.type || "",
                        acc.category || "GENERAL",
                        isCostMasked ? "[RESTRICTED]" : Number(acc.balance || 0).toFixed(2),
                      ])
                    );
                  }}
                >
                  Export CSV
                </ActionButton>
                <select
                  value={coaFilter}
                  onChange={e => setCoaFilter(e.target.value)}
                  className="text-xs font-bold bg-slate-50 border border-brand-border rounded-xl px-3 py-1.5 focus:bg-white focus:outline-none"
                >
                  <option value="ALL">All Account Types</option>
                  <option value="ASSET">Assets</option>
                  <option value="LIABILITY">Liabilities</option>
                  <option value="EQUITY">Equity</option>
                  <option value="REVENUE">Revenue</option>
                  <option value="EXPENSE">Expenses</option>
                </select>

                <div className="relative w-full sm:w-64">
                  <Search size={14} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search accounts..."
                    value={coaSearch}
                    onChange={e => setCoaSearch(e.target.value)}
                    className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-brand-border">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                    <th className="p-3.5">Account Code</th>
                    <th className="p-3.5">Account Title</th>
                    <th className="p-3.5">Arabic Name</th>
                    <th className="p-3.5">Classification</th>
                    <th className="p-3.5">Category</th>
                    <th className="p-3.5 text-end">Live Balance (SAR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center">
                        <EmptyState
                          icon={BookOpen}
                          title="No Accounts Found"
                          description="No accounts match your current filter criteria."
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredAccounts.map(acc => (
                      <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          {acc.code}
                        </td>
                        <td className="p-3.5 font-bold text-slate-800">
                          {acc.name}
                        </td>
                        <td className="p-3.5 text-slate-600 font-arabic">
                          {acc.nameAr || "—"}
                        </td>
                        <td className="p-3.5">
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded uppercase font-mono ${
                            acc.type === "ASSET" ? "bg-emerald-100 text-emerald-800" :
                            acc.type === "LIABILITY" ? "bg-amber-100 text-amber-800" :
                            acc.type === "EQUITY" ? "bg-purple-100 text-purple-800" :
                            acc.type === "REVENUE" ? "bg-blue-100 text-blue-800" :
                            "bg-rose-100 text-rose-800"
                          }`}>
                            {acc.type}
                          </span>
                        </td>
                        <td className="p-3.5 text-slate-600 font-mono text-[11px]">
                          {acc.category || "GENERAL"}
                        </td>
                        <td className="p-3.5 text-end font-mono font-semibold text-slate-900 tabular-nums">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(acc.balance || 0))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={jvPage}
              totalPages={Math.max(1, Math.ceil(jvTotalItems / jvPageSize))}
              totalItems={jvTotalItems}
              pageSize={jvPageSize}
              onPageChange={handleJvPageChange}
            />
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 6: FINANCIAL STATEMENTS, VAT RETURN & ZAKAT REPORTS */}
      {/* ========================================================= */}
      {activeTab === "reports" && (
        <div className="space-y-6">
          {/* Statement Switcher & Audit Date Filter */}
          <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-brand-border pb-4">
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                  <ShieldCheck size={16} className="text-brand-purple" />
                  IFRS / SOCPA General Ledger Financial Statements &amp; ZATCA Tax Hub
                </h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">
                  Computed directly from posted General Ledger entries, issued customer invoices, and verified vendor bills.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: "vat", label: "VAT & Zakat" },
                  { id: "tb", label: "Trial Balance" },
                  { id: "pl", label: "Profit & Loss" },
                  { id: "bs", label: "Balance Sheet" },
                  { id: "cf", label: "Cash Flow" },
                ] as const).map(st => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setActiveStatement(st.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      activeStatement === st.id
                        ? "bg-brand-purple text-white shadow-xs"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Statutory Export Toolbar */}
            <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold text-slate-700">Period Range:</span>
                <input
                  type="date"
                  value={exportStartDate}
                  onChange={e => setExportStartDate(e.target.value)}
                  className="text-xs font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                />
                <span className="text-xs text-slate-400">→</span>
                <input
                  type="date"
                  value={exportEndDate}
                  onChange={e => setExportEndDate(e.target.value)}
                  className="text-xs font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                />
              </div>

              <div className="flex items-center gap-2">
                <ActionButton variant="outline" icon={Printer} onClick={() => window.print()}>
                  Print Statement
                </ActionButton>
                <ActionButton variant="primary" icon={Download} onClick={handleExportSocpa}>
                  Export SOCPA Audit CSV
                </ActionButton>
              </div>
            </div>

            {loadingStatements ? (
              <div className="py-10 text-center text-xs text-slate-500">Computing live General Ledger statements...</div>
            ) : (
              <>
                {/* 1. ZATCA VAT Return & Zakat */}
                {activeStatement === "vat" && statementData.vat && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                      <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-xl">
                        <span className="text-[11px] font-bold text-purple-800 uppercase block">Output VAT (Issued Invoices: {statementData.vat.vat?.issuedInvoiceCount ?? 0})</span>
                        <span className="font-mono font-semibold text-xl text-brand-purple block mt-1">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(statementData.vat.vat?.outputVat || 0)}
                        </span>
                        <span className="text-[11px] text-purple-700 block mt-0.5">Taxable Sales: {isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.vat.vat?.standardRatedSales || 0)}</span>
                      </div>

                      <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl">
                        <span className="text-[11px] font-bold text-blue-800 uppercase block">Input VAT (Approved Bills: {statementData.vat.vat?.approvedVendorBillCount ?? 0})</span>
                        <span className="font-mono font-semibold text-xl text-blue-900 block mt-1">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(statementData.vat.vat?.inputVat || 0)}
                        </span>
                        <span className="text-[11px] text-blue-700 block mt-0.5">Verified Purchases: {isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.vat.vat?.standardRatedPurchases || 0)}</span>
                      </div>

                      <div className={`p-4 rounded-xl border ${(statementData.vat.vat?.netVatPayable || 0) >= 0 ? "bg-emerald-50/70 border-emerald-200" : "bg-amber-50/70 border-amber-200"}`}>
                        <span className="text-[11px] font-bold text-slate-700 uppercase block">
                          {(statementData.vat.vat?.netVatPayable || 0) >= 0 ? "Net VAT Payable to ZATCA" : "Net VAT Refundable Credit"}
                        </span>
                        <span className={`font-mono font-semibold text-xl block mt-1 ${(statementData.vat.vat?.netVatPayable || 0) >= 0 ? "text-emerald-800" : "text-amber-800"}`}>
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Math.abs(statementData.vat.vat?.netVatPayable || 0))}
                        </span>
                        <span className="text-[11px] text-slate-500 block mt-0.5">Backed by GL 2050 &amp; 1050</span>
                      </div>

                      <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-xl">
                        <span className="text-[11px] font-bold text-indigo-800 uppercase block">Estimated Zakat Provision (2.5%)</span>
                        <span className="font-mono font-semibold text-xl text-indigo-900 block mt-1">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(statementData.vat.zakat?.estimatedProvision || 0)}
                        </span>
                        <span className="text-[11px] text-indigo-700 block mt-0.5">Zakatable Base: {isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.vat.zakat?.zakatableBase || 0)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2. Trial Balance */}
                {activeStatement === "tb" && statementData.tb && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">General Ledger Trial Balance</span>
                      <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${statementData.tb.totals?.isBalanced ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-rose-50 text-rose-700 border border-rose-200"}`}>
                        {statementData.tb.totals?.isBalanced ? "Balanced (Dr == Cr)" : "Out of Balance"}
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-brand-border">
                      <table className="w-full text-start text-xs">
                        <thead className="bg-slate-50 border-b border-brand-border text-xs font-semibold text-slate-600">
                          <tr>
                            <th className="p-3">Code</th>
                            <th className="p-3">Account</th>
                            <th className="p-3">Type</th>
                            <th className="p-3 text-end">Period Dr</th>
                            <th className="p-3 text-end">Period Cr</th>
                            <th className="p-3 text-end">Closing Dr</th>
                            <th className="p-3 text-end">Closing Cr</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {(statementData.tb.rows || []).map((r: any) => (
                            <tr key={r.accountId} className="hover:bg-slate-50">
                              <td className="p-3 font-bold text-brand-purple">{r.code}</td>
                              <td className="p-3 font-sans font-semibold text-slate-800">{r.name}</td>
                              <td className="p-3 font-sans text-slate-500">{r.type}</td>
                              <td className="p-3 text-end">{isCostMasked ? "[RESTRICTED]" : formatSAR(r.periodDebit)}</td>
                              <td className="p-3 text-end">{isCostMasked ? "[RESTRICTED]" : formatSAR(r.periodCredit)}</td>
                              <td className="p-3 text-end font-bold">{r.debitBalance > 0 ? (isCostMasked ? "[RESTRICTED]" : formatSAR(r.debitBalance)) : "—"}</td>
                              <td className="p-3 text-end font-bold">{r.creditBalance > 0 ? (isCostMasked ? "[RESTRICTED]" : formatSAR(r.creditBalance)) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-slate-100 font-mono font-semibold border-t-2 border-slate-300">
                          <tr>
                            <td colSpan={3} className="p-3 font-sans uppercase">Totals</td>
                            <td className="p-3 text-end">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.tb.totals?.periodDebit || 0)}</td>
                            <td className="p-3 text-end">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.tb.totals?.periodCredit || 0)}</td>
                            <td className="p-3 text-end text-emerald-800">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.tb.totals?.debitBalance || 0)}</td>
                            <td className="p-3 text-end text-emerald-800">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.tb.totals?.creditBalance || 0)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}

                {/* 3. Profit & Loss */}
                {activeStatement === "pl" && statementData.pl && (
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <span className="text-[11px] font-bold text-emerald-800 uppercase block">Total Revenue</span>
                      <span className="font-mono font-semibold text-xl text-emerald-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.pl.summary?.totalRevenue || 0)}</span>
                    </div>
                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl">
                      <span className="text-[11px] font-bold text-amber-800 uppercase block">Direct Costs (COGS)</span>
                      <span className="font-mono font-semibold text-xl text-amber-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.pl.summary?.totalCogs || 0)}</span>
                    </div>
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl">
                      <span className="text-[11px] font-bold text-blue-800 uppercase block">Gross Profit ({statementData.pl.summary?.grossMarginPct ?? 0}%)</span>
                      <span className="font-mono font-semibold text-xl text-blue-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.pl.summary?.grossProfit || 0)}</span>
                    </div>
                    <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl">
                      <span className="text-[11px] font-bold text-indigo-800 uppercase block">Net Income ({statementData.pl.summary?.netMarginPct ?? 0}%)</span>
                      <span className="font-mono font-semibold text-xl text-indigo-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.pl.summary?.netIncome || 0)}</span>
                    </div>
                  </div>
                )}

                {/* 4. Balance Sheet */}
                {activeStatement === "bs" && statementData.bs && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl">
                        <span className="text-[11px] font-bold text-blue-800 uppercase block">Total Assets</span>
                        <span className="font-mono font-semibold text-xl text-blue-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.bs.summary?.totalAssets || 0)}</span>
                      </div>
                      <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl">
                        <span className="text-[11px] font-bold text-rose-800 uppercase block">Total Liabilities</span>
                        <span className="font-mono font-semibold text-xl text-rose-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.bs.summary?.totalLiabilities || 0)}</span>
                      </div>
                      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                        <span className="text-[11px] font-bold text-emerald-800 uppercase block">Total Equity (incl. Current Net Income)</span>
                        <span className="font-mono font-semibold text-xl text-emerald-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.bs.summary?.totalEquity || 0)}</span>
                        <span className="text-[11px] text-emerald-700 block mt-0.5">{statementData.bs.summary?.isBalanced ? "Accounting Equation Balanced (A = L + E)" : "Imbalance Detected"}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 5. Cash Flow */}
                {activeStatement === "cf" && statementData.cf && (
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <span className="text-[11px] font-bold text-emerald-800 uppercase block">Operating Cash Inflows</span>
                      <span className="font-mono font-semibold text-xl text-emerald-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.cf.operating?.inflows || 0)}</span>
                    </div>
                    <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl">
                      <span className="text-[11px] font-bold text-rose-800 uppercase block">Operating Cash Outflows</span>
                      <span className="font-mono font-semibold text-xl text-rose-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.cf.operating?.outflows || 0)}</span>
                    </div>
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl">
                      <span className="text-[11px] font-bold text-blue-800 uppercase block">Net Operating Cash Flow</span>
                      <span className="font-mono font-semibold text-xl text-blue-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.cf.operating?.net || 0)}</span>
                    </div>
                    <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl">
                      <span className="text-[11px] font-bold text-indigo-800 uppercase block">Closing Cash &amp; Bank (GL 1010)</span>
                      <span className="font-mono font-semibold text-xl text-indigo-900 block mt-1">{isCostMasked ? "[RESTRICTED]" : formatSAR(statementData.cf.summary?.closingCashBalance || 0)}</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
