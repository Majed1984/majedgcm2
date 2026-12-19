import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { 
  ArrowLeft, Save, ShieldAlert, CheckCircle, Receipt, Plus, Trash2, 
  Building2, Calendar, CreditCard, ShieldCheck, FileCheck2, Info, Check, Search, X
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb,
  ActionButton,
  WorkflowStepper,
  WorkflowStep,
  FormError,
  FormSuccess,
  getInvoiceWorkflowSteps
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

// Strict SAR Currency Formatter
const formatSAR = (amount: number) => {
  return `SAR ${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

interface BillableLine {
  id: string;
  description: string;
  quantity: number;
  unitRate: number;
}

export default function InvoiceForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
  const cleanParam = (val: string | null) => {
    if (!val || val === "undefined" || val === "null" || val.trim() === "") return "";
    return val.trim();
  };

  const initialRequestId = cleanParam(searchParams.get("requestId"));
  const initialInvoiceReadyId = cleanParam(searchParams.get("invoiceReadyId"));
  const initialClientId = cleanParam(searchParams.get("clientId"));
  const initialAmount = cleanParam(searchParams.get("amount"));
  const initialDescription = cleanParam(searchParams.get("description"));
  const initialSourceCode = cleanParam(searchParams.get("sourceCode"));
  
  const PAGE_SIZE = 100;

  const [clients, setClients] = useState<any[]>([]);
  const [selectedClientId, setSelectedClientId] = useState(initialClientId);
  const [selectedClientRecord, setSelectedClientRecord] = useState<any | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [totalClients, setTotalClients] = useState<number | null>(null);
  const [hasMoreClients, setHasMoreClients] = useState(false);
  const [loadingClients, setLoadingClients] = useState(false);
  const [loadingMoreClients, setLoadingMoreClients] = useState(false);
  const [loadingInitialClient, setLoadingInitialClient] = useState(Boolean(initialClientId));
  const [clientLookupError, setClientLookupError] = useState<string | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [classification, setClassification] = useState<"STANDARD_B2B" | "SIMPLIFIED_B2C">("STANDARD_B2B");
  const [issueDate, setIssueDate] = useState(new Date().toISOString().split("T")[0]);
  
  // Net 30 default due date
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().split("T")[0];
  });

  const [paymentTerms, setPaymentTerms] = useState("Net 30 Days (Direct SAMA Wire Transfer to Corporate IBAN)");

  // Itemized Billable Lines
  const [lines, setLines] = useState<BillableLine[]>([
    {
      id: "line-1",
      description: initialDescription || "Professional Contracting & Operational Works",
      quantity: 1,
      unitRate: initialAmount && Number.isFinite(Number(initialAmount)) ? Number(initialAmount) : 50000
    }
  ]);
  
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeRole = sessionRoleValue() || "Viewer";
  const isMountedRef = useRef(true);
  const selectedClientIdRef = useRef(selectedClientId);
  selectedClientIdRef.current = selectedClientId;
  const clientsRef = useRef<any[]>([]);
  const totalClientsRef = useRef<number | null>(null);
  const directoryContextGenRef = useRef(0);
  const directoryAbortRef = useRef<AbortController | null>(null);
  const loadMoreRequestGenRef = useRef(0);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);

  const getClientCr = (c: any) => c?.crNumber || c?.cr_number || "";
  const getClientVat = (c: any) => c?.vatNumber || c?.vat_number || "";
  const getClientCity = (c: any) => c?.city || "";

  const cancelPendingLoadMore = () => {
    loadMoreRequestGenRef.current += 1;
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    loadingMoreRef.current = false;
    if (isMountedRef.current) {
      setLoadingMoreClients(false);
    }
  };

  // Track component unmount so abandoned pending responses never update state
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      directoryContextGenRef.current += 1;
      directoryAbortRef.current?.abort();
      directoryAbortRef.current = null;
      loadMoreRequestGenRef.current += 1;
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
      loadingMoreRef.current = false;
    };
  }, []);

  // Debounce server-side customer search input and cancel stale in-flight pagination immediately on search edit
  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (trimmed !== debouncedSearch) {
      cancelPendingLoadMore();
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchTerm, debouncedSearch]);

  // Direct lookup for preselected clientId so customers outside page 1 resolve reliably and missing/inaccessible IDs fail closed
  useEffect(() => {
    let cancelled = false;
    if (!initialClientId) {
      setLoadingInitialClient(false);
      setClientLookupError(null);
      return;
    }

    const controller = new AbortController();
    setSelectedClientId(initialClientId);
    setSelectedClientRecord(null);
    setClientLookupError(null);
    setLoadingInitialClient(true);

    axios.get(`/api/clients/${encodeURIComponent(initialClientId)}`, {
      signal: controller.signal,
      headers: { "x-user-role": activeRole }
    }).then((res) => {
      if (cancelled || !isMountedRef.current) return;
      if (res.data && res.data.id) {
        setSelectedClientRecord(res.data);
        setSelectedClientId(res.data.id);
        setClientLookupError(null);
      } else {
        setSelectedClientRecord(null);
        setClientLookupError(`Preselected customer (${initialClientId}) could not be found.`);
      }
    }).catch((err: any) => {
      if (cancelled || !isMountedRef.current || axios.isCancel(err) || err?.code === "ERR_CANCELED") return;
      setSelectedClientRecord(null);
      const status = err?.response?.status;
      if (status === 404) {
        setClientLookupError(`Preselected customer (${initialClientId}) could not be found. Please return to Finance and select a valid customer.`);
      } else if (status === 403) {
        setClientLookupError(`Access denied: your current role (${activeRole}) does not have permission to view customer (${initialClientId}).`);
      } else {
        setClientLookupError(err?.response?.data?.error || `Unable to load preselected customer (${initialClientId}).`);
      }
    }).finally(() => {
      if (!cancelled && isMountedRef.current) setLoadingInitialClient(false);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [initialClientId, activeRole]);

  // Paginated and searchable customer directory using GET /api/clients?limit=100&offset=0&search=...
  useEffect(() => {
    const contextGen = ++directoryContextGenRef.current;
    directoryAbortRef.current?.abort();
    const controller = new AbortController();
    directoryAbortRef.current = controller;
    cancelPendingLoadMore();

    setLoadingClients(true);
    setDirectoryError(null);

    const activeSearch = !initialClientId ? debouncedSearch : "";
    const params: Record<string, string | number> = {
      limit: PAGE_SIZE,
      offset: 0
    };
    if (activeSearch) {
      params.search = activeSearch;
    }

    axios.get("/api/clients", {
      params,
      signal: controller.signal,
      headers: { "x-user-role": activeRole }
    }).then((res) => {
      if (!isMountedRef.current || contextGen !== directoryContextGenRef.current) return;
      const list = Array.isArray(res.data) ? res.data : (Array.isArray(res.data?.items) ? res.data.items : []);
      const deduped: any[] = [];
      const seen = new Set<string>();
      for (const item of list) {
        if (item?.id && !seen.has(item.id)) {
          seen.add(item.id);
          deduped.push(item);
        }
      }
      const rawTotal = res.headers?.["x-total-count"];
      const parsedTotal = rawTotal !== undefined ? parseInt(String(rawTotal), 10) : NaN;
      const total = Number.isFinite(parsedTotal) ? parsedTotal : null;

      clientsRef.current = deduped;
      totalClientsRef.current = total;
      setClients(deduped);
      setTotalClients(total);
      setHasMoreClients(total !== null ? deduped.length < total : deduped.length === PAGE_SIZE);

      if (!initialClientId && !activeSearch && !selectedClientIdRef.current && deduped.length > 0) {
        setSelectedClientId(deduped[0].id);
        setSelectedClientRecord(deduped[0]);
      }
    }).catch((err: any) => {
      if (
        !isMountedRef.current ||
        contextGen !== directoryContextGenRef.current ||
        axios.isCancel(err) ||
        err?.code === "ERR_CANCELED"
      ) {
        return;
      }
      const status = err?.response?.status;
      clientsRef.current = [];
      totalClientsRef.current = null;
      setClients([]);
      setHasMoreClients(false);
      setTotalClients(null);
      if (status === 403) {
        setDirectoryError(`Access denied: your current role (${activeRole}) does not have permission to view customer records.`);
      } else {
        setDirectoryError(err?.response?.data?.error || "Failed to load customer directory.");
      }
    }).finally(() => {
      if (isMountedRef.current && contextGen === directoryContextGenRef.current) {
        if (directoryAbortRef.current === controller) {
          directoryAbortRef.current = null;
        }
        setLoadingClients(false);
      }
    });

    return () => {
      controller.abort();
      if (directoryContextGenRef.current === contextGen) {
        directoryContextGenRef.current += 1;
      }
      cancelPendingLoadMore();
    };
  }, [initialClientId, debouncedSearch, activeRole]);

  const handleLoadMoreClients = async () => {
    if (loadingMoreRef.current || loadingMoreClients || loadingClients || !hasMoreClients) return;

    const contextGen = directoryContextGenRef.current;
    const requestGen = ++loadMoreRequestGenRef.current;
    const requestedSearch = debouncedSearch;
    const requestedOffset = clientsRef.current.length;

    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    loadingMoreRef.current = true;
    setLoadingMoreClients(true);
    setDirectoryError(null);

    try {
      const params: Record<string, string | number> = {
        limit: PAGE_SIZE,
        offset: requestedOffset
      };
      if (requestedSearch) {
        params.search = requestedSearch;
      }
      const res = await axios.get("/api/clients", {
        params,
        signal: controller.signal,
        headers: { "x-user-role": activeRole }
      });

      if (
        !isMountedRef.current ||
        contextGen !== directoryContextGenRef.current ||
        requestGen !== loadMoreRequestGenRef.current
      ) {
        return;
      }

      const page = Array.isArray(res.data) ? res.data : (Array.isArray(res.data?.items) ? res.data.items : []);
      const merged = [...clientsRef.current];
      const seen = new Set(merged.map((c: any) => c.id));
      for (const item of page) {
        if (item?.id && !seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }

      const rawTotal = res.headers?.["x-total-count"];
      const parsedTotal = rawTotal !== undefined ? parseInt(String(rawTotal), 10) : NaN;
      const total = Number.isFinite(parsedTotal) ? parsedTotal : totalClientsRef.current;

      clientsRef.current = merged;
      totalClientsRef.current = total;
      setClients(merged);
      if (total !== null) setTotalClients(total);
      setHasMoreClients(
        page.length > 0 && (total !== null ? merged.length < total : page.length === PAGE_SIZE)
      );
    } catch (err: any) {
      if (
        !isMountedRef.current ||
        contextGen !== directoryContextGenRef.current ||
        requestGen !== loadMoreRequestGenRef.current ||
        axios.isCancel(err) ||
        err?.code === "ERR_CANCELED"
      ) {
        return;
      }
      setDirectoryError(err?.response?.data?.error || "Failed to load additional customers.");
    } finally {
      if (
        isMountedRef.current &&
        contextGen === directoryContextGenRef.current &&
        requestGen === loadMoreRequestGenRef.current
      ) {
        loadingMoreRef.current = false;
        if (loadMoreAbortRef.current === controller) {
          loadMoreAbortRef.current = null;
        }
        setLoadingMoreClients(false);
      }
    }
  };

  // Merge verified selected customer into options so preselected or previously chosen customers remain visible
  const clientOptions = useMemo(() => {
    if (selectedClientRecord && !clients.some(c => c.id === selectedClientRecord.id)) {
      return [selectedClientRecord, ...clients];
    }
    return clients;
  }, [clients, selectedClientRecord]);

  // Selected client object
  const selectedClient = useMemo(() => {
    if (!selectedClientId) return null;
    if (selectedClientRecord && selectedClientRecord.id === selectedClientId) {
      return selectedClientRecord;
    }
    return clients.find(c => c.id === selectedClientId) || null;
  }, [clients, selectedClientId, selectedClientRecord]);

  // Real-time Line Calculations
  const addLine = () => {
    setLines(prev => [
      ...prev,
      {
        id: `line-${Date.now()}`,
        description: "",
        quantity: 1,
        unitRate: 0
      }
    ]);
  };

  const removeLine = (id: string) => {
    if (lines.length <= 1) return;
    setLines(prev => prev.filter(l => l.id !== id));
  };

  const updateLine = (id: string, field: keyof BillableLine, val: any) => {
    setLines(prev => prev.map(l => {
      if (l.id === id) {
        return { ...l, [field]: val };
      }
      return l;
    }));
  };

  const netSubtotal = useMemo(() => {
    return lines.reduce((sum, l) => sum + ((Number(l.quantity) || 0) * (Number(l.unitRate) || 0)), 0);
  }, [lines]);

  const vatAmount = netSubtotal * 0.15;
  const grossTotalDue = netSubtotal * 1.15;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (clientLookupError) {
      setError(clientLookupError);
      return;
    }
    if (loadingInitialClient) {
      setError("Please wait while the preselected customer details finish loading.");
      return;
    }
    if (!selectedClientId || !selectedClient) {
      setError("Please select a valid customer client entity.");
      return;
    }
    if (netSubtotal <= 0) {
      setError("Total invoice subtotal must be greater than zero.");
      return;
    }
    
    setSaving(true);
    try {
      const structuredLines = lines
        .filter(l => (Number(l.quantity) || 0) > 0 && (Number(l.unitRate) || 0) > 0)
        .map((l, idx) => ({
          lineNumber: idx + 1,
          name: l.description.trim() || `Billable Line ${idx + 1}`,
          description: l.description.trim() || `Billable Line ${idx + 1}`,
          quantity: Number(l.quantity) || 1,
          unitPrice: Number(l.unitRate) || 0,
          vatRate: 0.15,
        }));
      const res = await axios.post("/api/finance/invoices", {
        clientId: selectedClientId,
        amount: netSubtotal,
        requestId: initialRequestId || null,
        invoiceReadyRecordId: initialInvoiceReadyId || null,
        issueDate,
        dueDate,
        classification,
        paymentTerms,
        lines: structuredLines,
        description: lines.map(l => `${l.description} (Qty: ${l.quantity} @ ${formatSAR(l.unitRate)})`).join(" | ")
      }, {
        headers: { "x-user-role": activeRole }
      });
      navigate(`/finance/invoices/${res.data.id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to formulate customer invoice draft.");
      setSaving(false);
    }
  };

  const blockingClientError = clientLookupError || (!initialClientId ? directoryError : null);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={error || blockingClientError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Finance & Compliance", href: "/finance" },
              { label: "Financial Hub & Invoices", href: "/finance?tab=invoices" },
              { label: "Draft Tax Invoice" }
            ]} 
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Receipt size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Draft Official Customer Tax Invoice
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Formulate itemized customer tax invoice under Saudi ZATCA Phase 2 clearance and IFRS / SOCPA revenue recognition standards.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={() => navigate("/finance?tab=invoices")}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* Persistent 5-Step Pipeline - Step 1 Active */}
      <WorkflowStepper 
        title="Tax Invoice Lifecycle & ZATCA Fatoorah Clearance Pipeline"
        steps={getInvoiceWorkflowSteps("", "DRAFT", "draft")} 
      />

      {/* Linked Operational Banner */}
      {initialInvoiceReadyId && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-xs">
              <CheckCircle size={20} />
            </div>
            <div>
              <span className="text-[11px] font-mono font-bold text-emerald-800 uppercase tracking-wider block">
                LINKED INVOICE-READY RECORD: {initialSourceCode || initialInvoiceReadyId}
              </span>
              <h3 className="text-sm font-bold text-emerald-950">
                Prefilled Unbilled Operational Handover
              </h3>
              <p className="text-xs text-emerald-800 mt-0.5">
                Baseline unbilled amount: <strong className="font-mono">{formatSAR(parseFloat(initialAmount) || 0)}</strong>
                {initialDescription && ` • ${initialDescription}`}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 bg-emerald-100 text-emerald-800 font-bold text-xs rounded-lg uppercase tracking-wider shrink-0 font-mono">
            DUPLICATE LOCK ENFORCED
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Client Partner & Commercial Context */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Customer Client Partner & Statutory ZATCA Context
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Customer Client Entity <span className="text-red-500">*</span>
              </label>

              {!initialClientId && (
                <div className="relative mb-2">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="invoice-client-search"
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    placeholder="Search customers by name, code, CR, or VAT..."
                    className="w-full text-xs bg-white border border-brand-border rounded-xl pl-8 pr-8 py-2 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm("")}
                      aria-label="Clear customer search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              )}

              <select
                required
                data-testid="invoice-client-select"
                value={selectedClientId}
                onChange={e => {
                  const nextId = e.target.value;
                  setSelectedClientId(nextId);
                  const matched = clientOptions.find(c => c.id === nextId) || null;
                  setSelectedClientRecord(matched);
                  if (matched) setClientLookupError(null);
                }}
                disabled={Boolean(initialClientId) || loadingInitialClient}
                className="w-full text-xs font-bold bg-slate-50/50 border border-brand-border rounded-xl px-3.5 py-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple disabled:opacity-75"
              >
                <option value="">Select a customer client entity...</option>
                {clientOptions.map(c => {
                  const cr = getClientCr(c);
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} {cr ? `(CR: ${cr})` : ""}
                    </option>
                  );
                })}
              </select>

              {loadingInitialClient && (
                <p className="mt-1.5 text-[11px] text-slate-500 font-medium">
                  Loading preselected customer details...
                </p>
              )}

              {!initialClientId && (!directoryError || clients.length > 0) && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {loadingClients
                      ? "Searching customers..."
                      : debouncedSearch && clients.length === 0
                        ? "No customers matched your search."
                        : totalClients !== null
                          ? `Showing ${clients.length} of ${totalClients} customers`
                          : `${clients.length} customers loaded`}
                  </span>
                  {hasMoreClients && (
                    <button
                      type="button"
                      data-testid="invoice-load-more-clients"
                      onClick={handleLoadMoreClients}
                      disabled={loadingMoreClients || loadingClients}
                      className="text-xs font-bold text-brand-purple hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMoreClients ? "Loading more..." : "Load More Customers"}
                    </button>
                  )}
                </div>
              )}

              {blockingClientError && (
                <div
                  role="alert"
                  data-testid="invoice-client-error"
                  className="mt-2 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2"
                >
                  <ShieldAlert size={15} className="text-red-600 shrink-0 mt-0.5" />
                  <span>{blockingClientError}</span>
                </div>
              )}

              {selectedClient && !clientLookupError && (
                <div
                  data-testid="invoice-client-statutory-details"
                  className="mt-2 p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 flex flex-wrap gap-4 font-mono"
                >
                  <span><strong>CR:</strong> {getClientCr(selectedClient) || "—"}</span>
                  <span><strong>VAT ID:</strong> {getClientVat(selectedClient) || "—"}</span>
                  <span><strong>City:</strong> {getClientCity(selectedClient) || "—"}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                ZATCA Invoice Classification <span className="text-red-500">*</span>
              </label>
              <select
                value={classification}
                onChange={e => setClassification(e.target.value as any)}
                className="w-full text-xs font-bold bg-slate-50/50 border border-brand-border rounded-xl px-3.5 py-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="STANDARD_B2B">Standard B2B Tax Invoice (Includes Buyer CR & VAT ID)</option>
                <option value="SIMPLIFIED_B2C">Simplified B2C Tax Invoice (Consumer / Retail)</option>
              </select>
              <span className="text-[11px] text-slate-400 mt-1 block">
                Standard B2B invoices require buyer tax registration numbers under ZATCA Phase 2 clearance.
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Invoice Issue Date
              </label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={e => setIssueDate(e.target.value)}
                className="w-full text-xs font-mono font-bold bg-slate-50/50 border border-brand-border rounded-xl px-3.5 py-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Payment Due Date (Net 30 Default)
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={e => setDueDate(e.target.value)}
                className="w-full text-xs font-mono font-bold bg-slate-50/50 border border-brand-border rounded-xl px-3.5 py-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Billable Scope & Line Items (BoQ) */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
                Billable Scope & Itemized Bill of Quantities (BoQ)
              </h3>
            </div>
            <button
              type="button"
              onClick={addLine}
              className="text-xs font-bold text-brand-purple hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} /> Add Billable Line
            </button>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => {
              const lineTotal = (Number(line.quantity) || 0) * (Number(line.unitRate) || 0);
              return (
                <div key={line.id} className="flex flex-col md:flex-row items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="w-full md:w-1/2">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-0.5">
                      Description / Deliverable Milestone
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Civil Concrete Pouring Package B - Yanbu Refinery"
                      value={line.description}
                      onChange={e => updateLine(line.id, "description", e.target.value)}
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 font-medium"
                    />
                  </div>

                  <div className="w-full md:w-1/6">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-0.5">
                      Quantity
                    </label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="any"
                      value={line.quantity}
                      onChange={e => updateLine(line.id, "quantity", parseFloat(e.target.value) || 0)}
                      className="w-full text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg px-3 py-2"
                    />
                  </div>

                  <div className="w-full md:w-1/5">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-0.5">
                      Unit Rate (SAR)
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="any"
                      value={line.unitRate}
                      onChange={e => updateLine(line.id, "unitRate", parseFloat(e.target.value) || 0)}
                      className="w-full text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg px-3 py-2"
                    />
                  </div>

                  <div className="w-full md:w-1/5 text-right font-mono">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase mb-0.5">
                      Line Total Ex-VAT
                    </label>
                    <span className="font-semibold text-sm text-slate-900 block pt-1.5">
                      {formatSAR(lineTotal)}
                    </span>
                  </div>

                  {lines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeLine(line.id)}
                      className="p-2 text-slate-400 hover:text-red-600 rounded-lg pt-4"
                      title="Remove line"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Section 3: ZATCA Phase 2 Tax Calculation & Payment Terms */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              ZATCA Phase 2 Tax Calculation & Commercial Payment Terms
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Commercial Payment Terms & SAMA Instructions
              </label>
              <textarea
                value={paymentTerms}
                onChange={e => setPaymentTerms(e.target.value)}
                rows={3}
                className="w-full text-xs font-medium bg-slate-50/50 border border-brand-border rounded-xl px-3.5 py-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
              <div className="mt-2 p-3 bg-indigo-50/60 rounded-xl border border-indigo-100 flex items-start gap-2.5 text-xs text-indigo-900">
                <ShieldCheck size={16} className="text-brand-purple shrink-0 mt-0.5" />
                <span>
                  Posting will generate a formal DRAFT tax invoice. Once confirmed by finance, issuing the invoice triggers cryptographic Phase 2 TLV hashing and auto-posts General Ledger Dr 1200 / Cr 4010 / Cr 2050.
                </span>
              </div>
            </div>

            {/* Financial Summary Card */}
            <div className="p-5 bg-slate-50 rounded-xl border border-slate-200 space-y-3 font-mono">
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-600 font-sans">Net Subtotal (Ex-VAT):</span>
                <span className="font-bold text-slate-900 text-sm">{formatSAR(netSubtotal)}</span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-600 font-sans">Standard 15% KSA Output VAT:</span>
                <span className="font-bold text-brand-purple text-sm">{formatSAR(vatAmount)}</span>
              </div>
              <div className="border-t border-slate-300 pt-3 flex justify-between items-center">
                <span className="font-sans font-bold text-slate-900 text-sm">Gross Total Due:</span>
                <span className="font-semibold text-emerald-800 text-lg tabular-nums">
                  {formatSAR(grossTotalDue)}
                </span>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
            <ActionButton
              type="button"
              variant="outline"
              onClick={() => navigate("/finance?tab=invoices")}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              variant="primary"
              disabled={saving || netSubtotal <= 0 || loadingInitialClient || Boolean(clientLookupError) || !selectedClient}
              loading={saving}
              icon={Check}
            >
              Draft Tax Invoice & Prepare for ZATCA Issuance
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}
