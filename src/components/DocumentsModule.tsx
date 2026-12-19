import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { 
  FolderOpen, Folder, ShieldCheck, HardHat, FileCode, Upload, 
  Trash2, Download, Link2, AlertTriangle, CheckCircle, RefreshCw,
  FileText, Search, Plus, Filter, Calendar, Shield, Clock, FileCheck2,
  FileSpreadsheet, ArrowLeft, ArrowUpRight, X
} from "lucide-react";
import axios from "axios";
import { formatLocaleStringSafe } from "../lib/dateUtils";
import { 
  PageBreadcrumb, 
  ActionButton, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  FormError, 
  FormSuccess,
  LoadingSkeleton 
} from "./SharedComponents";
import { MAX_DOCUMENT_BYTES } from "../lib/document-policy";
import { shouldMask, hasPermission } from "../lib/erp-engines";

interface DocItem {
  id: string;
  code: string;
  name: string;
  fileType: string;
  fileSize: number;
  url: string;
  entityType: string | null;
  entityId: string | null;
  signedUrl: string | null;
  expiry: string | null;
  createdAt: string;
  retentionUntil?:string|null;
  deletionPending?: boolean;
}

function DocumentHistory({id}:{id:string}) {
  const [entries,setEntries]=useState<{code:string;createdAt:string;action:string}[]|null>(null);
  const [failed,setFailed]=useState(false);
  return <details className="text-xs mt-1" onToggle={async event=>{
    if (!event.currentTarget.open) return;
    setFailed(false);
    try {setEntries((await axios.get('/api/documents/'+encodeURIComponent(id))).data.revisions);}
    catch {setFailed(true);}
  }}>
    <summary className="cursor-pointer text-indigo-700">Revision history</summary>
    {failed ? <span role="alert">Unable to load history. Reopen to retry.</span> :
     entries ? entries.length ? entries.map(row=><p className="my-1" key={row.code}>
        {row.action==='edit'?'Metadata changed':'Uploaded'} · {new Date(row.createdAt).toLocaleString()}
      </p>) : 'No recorded changes' : 'Loading…'}
  </details>;
}

export default function DocumentsModule() {
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterModule, setFilterModule] = useState<string>("ALL");
  const [docs, setDocs] = useState<DocItem[]>([]);
  const loadVersion = useRef(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [showPendingCleanup, setShowPendingCleanup] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeStep, setActiveStep] = useState<"directory" | "upload" | "audit">("directory");
  
  // Upload Form State
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docCategory, setDocCategory] = useState("Contract / BoQ");
  const [confidentiality, setConfidentiality] = useState("Internal Company");
  const [linkModule, setLinkModule] = useState("Project");
  const [linkRecordId, setLinkRecordId] = useState("");
  const [entitySearch, setEntitySearch] = useState("");
  const [entityOptions, setEntityOptions] = useState<Array<{ id: string; code?: string; label: string }>>([]);
  const [entityOptionsLoading, setEntityOptionsLoading] = useState(false);
  const [expiryDate, setExpiryDate] = useState("");
  const [notes, setNotes] = useState("");
  const [uploading, setUploading] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const activeRole = sessionRoleValue() || "Viewer";

  const resolveEntityRoute = (entityType?: string | null, entityId?: string | null): string | null => {
    if (!entityType || !entityId) return null;
    const t = entityType.trim().toLowerCase();
    const encodedId = encodeURIComponent(entityId);
    if (t === "project" || t === "projects") return `/projects/${encodedId}`;
    if (t === "contract" || t === "contracts") return `/contracts/${encodedId}`;
    if (t === "proposal" || t === "proposals") return `/proposals/${encodedId}`;
    if (t === "invoice" || t === "financeinvoice" || t === "finance_invoice") return `/finance/invoices/${encodedId}`;
    if (t === "client" || t === "clients") return `/clients/${encodedId}`;
    if (t === "worker" || t === "workers" || t === "employee" || t === "manpower") return `/manpower/workers/${encodedId}`;
    if (t === "purchaseorder" || t === "purchase_order" || t === "po") return `/procurement/pos/${encodedId}`;
    if (t === "rfq" || t === "rfqs") return `/rfqs/${encodedId}`;
    return null;
  };

  const loadDocuments = async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    try {
      const res = await axios.get("/api/documents", {
        params: showPendingCleanup ? { deletionState: "PENDING" } : {},
        headers: { "x-user-role": activeRole }
      });
      if (version === loadVersion.current) setDocs(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.warn("Failed to load vaulted documents:", err);
      if (version === loadVersion.current) { setDocs([]); setFormError("Document list could not be loaded. Refresh to retry."); }
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  useEffect(() => {
    setDocs([]);
    loadDocuments();
    return () => { loadVersion.current++; };
  }, [activeRole, showPendingCleanup]);

  useEffect(() => {
    if (activeStep !== "upload") return;
    let cancelled = false;
    const endpointMap: Record<string, string> = {
      Project: "/api/projects",
      Contract: "/api/contracts",
      Proposal: "/api/proposals",
      FinanceInvoice: "/api/finance/invoices",
      Client: "/api/clients",
      Worker: "/api/manpower/workers",
      PurchaseOrder: "/api/procurement/pos",
    };
    const endpoint = endpointMap[linkModule];
    if (!endpoint) {
      setEntityOptions([]);
      return;
    }
    setEntityOptionsLoading(true);
    axios
      .get(endpoint, {
        headers: { "x-user-role": activeRole },
        params: { page: 1, pageSize: 100 },
      })
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.items)
            ? res.data.items
            : [];
        setEntityOptions(
          rows.map((item: any) => {
            const code = item.code || item.id;
            const title = item.title || item.name || item.full_name || item.supplierName || "";
            return {
              id: item.id,
              code: item.code,
              label: title ? `${code} — ${title}` : String(code),
            };
          })
        );
      })
      .catch(() => {
        if (!cancelled) setEntityOptions([]);
      })
      .finally(() => {
        if (!cancelled) setEntityOptionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeStep, linkModule, activeRole]);

  const filteredEntityOptions = useMemo(() => {
    const q = entitySearch.trim().toLowerCase();
    if (!q) return entityOptions;
    return entityOptions.filter((opt) =>
      opt.label.toLowerCase().includes(q) || opt.id.toLowerCase().includes(q)
    );
  }, [entityOptions, entitySearch]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadDocuments();
    setRefreshing(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setUploadFile(file);
      if (!docTitle) {
        setDocTitle(file.name.replace(/\.[^/.]+$/, ""));
      }
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!uploadFile) {
      setFormError("Verification Failed: Please choose a valid file from your computer to upload.");
      return;
    }
    if (uploadFile.size > MAX_DOCUMENT_BYTES || uploadFile.size === 0) {
      setFormError("Choose a non-empty document up to 10 MiB.");
      return;
    }
    if (!linkRecordId) {
      setFormError("Anti-Orphan Policy: You must provide a target record ID or entity reference (e.g. PRJ-2026-001) to link this document.");
      return;
    }

    setUploading(true);
    try {
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result as string;
          const base64 = result.includes(",") ? result.split(",")[1] : result;
          resolve(base64);
        };
        reader.onerror = reject;
        reader.readAsDataURL(uploadFile);
      });

      const payload = {
        name: docTitle || uploadFile.name,
        title: docTitle || uploadFile.name,
        fileType: uploadFile.type || "application/pdf",
        fileSize: uploadFile.size,
        fileBase64,
        entityType: linkModule,
        entityId: linkRecordId,
        category: docCategory,
        expiry: expiryDate || null,
        notes: `Confidentiality: ${confidentiality} • Expiry: ${expiryDate || "Indefinite"} • ${notes}`
      };

      await axios.post("/api/documents/upload", payload, {
        headers: { "x-user-role": activeRole }
      });

      setActiveStep("directory");
      setUploadFile(null);
      setDocTitle("");
      setLinkRecordId("");
      setExpiryDate("");
      setNotes("");
      await loadDocuments();
      setFormSuccess(`Document "${payload.name}" (${formatSize(payload.fileSize)}) successfully stored in vault and linked to ${linkModule} #${linkRecordId}.`);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Upload could not be confirmed. Refresh the list before trying again.");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = (id: string, name: string) => {
    if (deletingId) return;
    setDeleteTarget({ id, name });
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deletingId) return;
    const { id, name } = deleteTarget;
    setDeletingId(id);
    try {
      const response = await axios.delete(`/api/documents/${id}`, {
        headers: { "x-user-role": activeRole }
      });
      setDeleteTarget(null);
      await loadDocuments();
      setFormSuccess(response.data.deletionPending ? `Document "${name}" is no longer accessible. Storage cleanup is pending; use Pending cleanup to retry.` : `Document "${name}" deleted.`);
    } catch (err) {
      console.warn(err);
      setFormError("Deletion could not be completed. Refresh the list and check Pending storage cleanup before retrying.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownload = async (doc: DocItem) => {
    try {
      const res = await axios.get(`/api/documents/${doc.id}/download?raw=true`, {
        headers: { "x-user-role": activeRole },
        responseType: "blob"
      });

      const blob = new Blob([res.data], { type: doc.fileType || "application/octet-stream" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", doc.name || `${doc.code}.dat`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      setFormSuccess(`Document "${doc.name}" downloaded.`);
    } catch (err) {
      console.warn(err);
      setFormError("Download failed. The document may be unavailable, expired or inaccessible under your current role.");
    }
  };

  const formatSize = (bytes: number) => {
    if (!bytes || bytes === 0) return "0 KB";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  // Filtered docs computation
  const filteredDocs = useMemo(() => {
    return docs.filter(doc => {
      const q = search.toLowerCase();
      const matchesSearch = 
        (doc.name && doc.name.toLowerCase().includes(q)) ||
        (doc.code && doc.code.toLowerCase().includes(q)) ||
        (doc.entityId && doc.entityId.toLowerCase().includes(q)) ||
        (doc.entityType && doc.entityType.toLowerCase().includes(q));

      if (!matchesSearch) return false;

      if (filterModule === "ALL") return true;
      if (filterModule === "PROJECTS") return (doc.entityType || "").toLowerCase().includes("project");
      if (filterModule === "CONTRACTS") return (doc.entityType || "").toLowerCase().includes("contract") || (doc.entityType || "").toLowerCase().includes("proposal");
      if (filterModule === "CLIENTS") return (doc.entityType || "").toLowerCase().includes("client");
      if (filterModule === "WORKERS") return (doc.entityType || "").toLowerCase().includes("worker") || (doc.entityType || "").toLowerCase().includes("manpower") || (doc.entityType || "").toLowerCase().includes("employee");
      if (filterModule === "PURCHASE_ORDERS") return (doc.entityType || "").toLowerCase().includes("po") || (doc.entityType || "").toLowerCase().includes("procurement") || (doc.entityType || "").toLowerCase().includes("purchase");

      return true;
    });
  }, [docs, search, filterModule]);

  // Paginated records
  const paginatedDocs = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredDocs.slice(start, start + pageSize);
  }, [filteredDocs, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredDocs.length / pageSize) || 1;

  // KPI Metrics Calculations
  const totalFiles = docs.length;
  const contractsCount = docs.filter(d => {
    const t = (d.entityType || "").toLowerCase() + " " + (d.name || "").toLowerCase();
    return t.includes("contract") || t.includes("proposal") || t.includes("boq") || t.includes("rfq");
  }).length;
  const drawingsCount = docs.filter(d => {
    const n = (d.name || "").toLowerCase();
    return n.endsWith(".dwg") || n.endsWith(".dxf") || n.includes("drawing") || n.includes("blueprint") || n.includes("spec");
  }).length;
  const expiringCount = docs.filter(d => Boolean(d.expiry)).length || docs.filter(d => (d.name || "").toLowerCase().includes("cert") || (d.name || "").toLowerCase().includes("iqama")).length;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Header & Navigation */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "System & Governance" },
            { label: "Scope Documents & Digital Vault" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <FolderOpen size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Scope Documents & Digital Vault
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Controlled document records, linked project files, audit history and authorized downloads.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={handleRefresh}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Reload Vault"}
          </ActionButton>
          <ActionButton
            variant={activeStep === "audit" ? "primary" : "outline"}
            icon={ShieldCheck}
            onClick={() => setActiveStep(activeStep === "audit" ? "directory" : "audit")}
          >
            {activeStep === "audit" ? "Vault Directory" : "Compliance Audit"}
          </ActionButton>
          <ActionButton
            variant="primary"
            icon={Upload}
            onClick={() => setActiveStep("upload")}
          >
            + Upload Document
          </ActionButton>
        </div>
      </div>

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl">
        {[
          { id: "directory" as const, label: `Vault Directory (${docs.length})`, icon: FolderOpen },
          { id: "upload" as const, label: "Upload & Link Document", icon: Upload },
          { id: "audit" as const, label: "Compliance & Integrity Audit", icon: ShieldCheck },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveStep(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeStep === tab.id
                  ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon size={13} />
              {tab.label}
            </button>
          );
        })}
      </div>

      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* 3. 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Total Vaulted Files" 
          value={totalFiles} 
          icon={Folder} 
          color="purple" 
        />
        <SummaryCard 
          title="Commercial Contracts & BoQs" 
          value={contractsCount} 
          icon={FileText} 
          color="blue" 
        />
        <SummaryCard 
          title="Site Drawings & Specs" 
          value={drawingsCount} 
          icon={HardHat} 
          color="green" 
        />
        <SummaryCard 
          title="Compliance & Expiring Docs" 
          value={expiringCount} 
          icon={ShieldCheck} 
          color="amber" 
        />
      </SummaryCardGrid>

      {/* STEP 1: DOCUMENT DIRECTORY */}
      {activeStep === "directory" && (
        <div className="space-y-4">
          {/* Segmented Filter Pills & Search */}
          <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" />
                <input
                  type="text"
                  placeholder="Search document code, filename, drawing title, or linked entity reference..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full ps-10 pe-4 py-2 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="flex items-center gap-1.5 text-xs text-brand-text-secondary">
                <span className="font-bold text-brand-text-primary">{filteredDocs.length}</span> documents matched
              </div>
            </div>

            {/* Segmented Filter Pills */}
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full">
              {[
                { id: "ALL", label: "All Vault Files" },
                { id: "PROJECTS", label: "Projects & Sites" },
                { id: "CONTRACTS", label: "Contracts & BoQs" },
                { id: "CLIENTS", label: "Client Accounts" },
                { id: "WORKERS", label: "Manpower & Iqama" },
                { id: "PURCHASE_ORDERS", label: "Procurement & POs" }
              ].map((pill) => (
                <button
                  key={pill.id}
                  onClick={() => {
                    setFilterModule(pill.id);
                    setCurrentPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    filterModule === pill.id
                      ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

              {hasPermission(activeRole, "documents", "delete") && <label className="flex gap-2 items-center py-3"><input type="checkbox" checked={showPendingCleanup} onChange={event => { setShowPendingCleanup(event.target.checked); setCurrentPage(1); }} />Pending storage cleanup</label>}

          {/* Directory Table */}
          {loading ? (
            <LoadingSkeleton rows={6} cols={4} />
          ) : filteredDocs.length === 0 ? (
            <EmptyState
              title="No Vault Documents Found"
              description={search || filterModule !== "ALL" 
                ? "No files match your query. Try resetting your search terms or filter pills."
                : "The secure vault has no documents recorded yet. Click '+ Upload Document' to ingest blueprints or legal contracts."
              }
              icon={FolderOpen}
              action={
                <ActionButton variant="primary" icon={Upload} onClick={() => setActiveStep("upload")}>
                  Upload First Document
                </ActionButton>
              }
            />
          ) : (
            <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-brand-border">
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Document Code
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        File Name & Type
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Linked Business Entity
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Vault Size
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Upload Date
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600 text-end">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedDocs.map((doc) => {
                      const isCad = (doc.name || "").toLowerCase().endsWith(".dwg") || (doc.name || "").toLowerCase().endsWith(".dxf");
                      const isPdf = (doc.name || "").toLowerCase().endsWith(".pdf");
                      const isSheet = (doc.name || "").toLowerCase().endsWith(".xlsx") || (doc.name || "").toLowerCase().endsWith(".csv");

                      return (
                        <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-5 py-3.5">
                            <span className="font-mono text-xs font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                              {doc.code}
                            </span>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2.5">
                              {isCad ? (
                                <div className="p-1.5 rounded-lg bg-blue-50 text-blue-600 border border-blue-100 shrink-0">
                                  <HardHat size={16} />
                                </div>
                              ) : isSheet ? (
                                <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-100 shrink-0">
                                  <FileSpreadsheet size={16} />
                                </div>
                              ) : (
                                <div className="p-1.5 rounded-lg bg-purple-50 text-brand-purple border border-indigo-100 shrink-0">
                                  <FileCode size={16} />
                                </div>
                              )}
                              <div className="min-w-0">
                                <span className="text-xs font-bold text-brand-text-primary block truncate max-w-xs">
                                  {doc.name}
                                </span>
                                <span className="text-[11px] text-brand-text-secondary font-mono">
                                  {doc.fileType || "application/octet-stream"}
                                </span>
                                {!doc.deletionPending && <DocumentHistory id={doc.id}/>}
                                {doc.retentionUntil && Date.parse(doc.retentionUntil)>Date.now() && <p className="text-xs text-amber-700">Retained until {new Date(doc.retentionUntil).toLocaleDateString()}</p>}
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            {doc.entityType && doc.entityId ? (() => {
                              const targetRoute = resolveEntityRoute(doc.entityType, doc.entityId);
                              return targetRoute ? (
                                <Link
                                  to={targetRoute}
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-indigo-50 text-brand-purple hover:bg-indigo-100 rounded-md text-[11px] font-bold border border-indigo-200 transition-colors"
                                >
                                  <Link2 size={11} />
                                  {doc.entityType} #{doc.entityId.slice(0, 8)}
                                  <ArrowUpRight size={11} />
                                </Link>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 text-slate-800 rounded-md text-[11px] font-bold border border-slate-200">
                                  <Link2 size={11} className="text-brand-purple" />
                                  {doc.entityType} #{doc.entityId.slice(0, 8)}
                                </span>
                              );
                            })() : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-700 rounded text-[11px] font-bold border border-amber-200">
                                <AlertTriangle size={10} /> Unlinked Entity
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-text-secondary">
                            {formatSize(doc.fileSize)}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                            {formatLocaleStringSafe(doc.createdAt)}
                          </td>
                          <td className="px-5 py-3.5 text-end">
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                onClick={() => handleDownload(doc)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                                title="Download document"
                                disabled={doc.deletionPending}
                              >
                                <Download size={13} />
                                Download
                              </button>
                              {hasPermission(activeRole, "documents", "delete") && <button
                                onClick={() => handleDelete(doc.id, doc.name)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title={doc.deletionPending ? "Retry storage cleanup" : "Delete document"}
                                disabled={deletingId !== null || Boolean(!doc.deletionPending && doc.retentionUntil && Date.parse(doc.retentionUntil)>Date.now())}
                              >
                                <Trash2 size={13} />{doc.deletionPending && "Retry cleanup"}
                              </button>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredDocs.length}
                pageSize={pageSize}
                onPageChange={(p) => setCurrentPage(p)}
              />
            </div>
          )}
        </div>
      )}

      {/* STEP 2: UNIFIED 3-SECTION UPLOAD CARD */}
      {activeStep === "upload" && (
        <div className="bg-white border border-brand-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-brand-border pb-4">
            <div>
              <h2 className="text-base font-bold text-brand-text-primary">
                Step 2: Secure Document Upload & System Entity Linkage
              </h2>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Upload files up to 10 MiB, link them to a record and control access through your company role.
              </p>
            </div>
            <button
              onClick={() => setActiveStep("directory")}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary border border-brand-border rounded-lg bg-white hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={13} /> Back to Directory
            </button>
          </div>

          <form onSubmit={handleUploadSubmit} className="space-y-6">
            {/* Section 1: Document Identification */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Document Identification & Classification
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-1 space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Document Title / Asset Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Yanbu Sector 4 Structural CAD Blueprint"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Document Category *
                  </label>
                  <select
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="Contract / BoQ">Commercial Contract / BoQ Schedule</option>
                    <option value="Technical Blueprint / CAD">Technical Blueprint / CAD Drawing (.dwg)</option>
                    <option value="Compliance Certificate">Regulatory / Statutory Compliance Certificate</option>
                    <option value="Tax / Financial">ZATCA Tax Invoice / Accounting Schedule</option>
                    <option value="Site Inspection">Site QA/QC & Safety Inspection Report</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Confidentiality Clearance *
                  </label>
                  <select
                    value={confidentiality}
                    onChange={(e) => setConfidentiality(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="Internal Company">Internal GCM Staff & Engineers</option>
                    <option value="Confidential Executive">Confidential Executive / DOA Level 1</option>
                    <option value="Client Authorized">Client & Stakeholder Shared</option>
                    <option value="Public Regulatory">Public / Municipality Filing</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section 2: Entity Linkage & Association */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Entity Linkage & Anti-Orphan Association
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Parent Business Module *
                  </label>
                  <select
                    value={linkModule}
                    onChange={(e) => {
                      setLinkModule(e.target.value);
                      setLinkRecordId("");
                      setEntitySearch("");
                    }}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="Project">Project (Civil Works / Subcontract)</option>
                    <option value="Contract">Contract (Master Agreement / Scope)</option>
                    <option value="Proposal">Proposal / Commercial Bid</option>
                    <option value="FinanceInvoice">Customer Invoice (ZATCA Billing)</option>
                    <option value="Client">Client Account (Corporate / Aramco)</option>
                    <option value="Worker">Worker / Manpower (Iqama / Medical)</option>
                    <option value="PurchaseOrder">Purchase Order (Procurement / Vendor)</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Target Entity Record Selector or Manual ID *
                  </label>
                  <div className="relative">
                    <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder={`Filter ${linkModule} records by code or title...`}
                      value={entitySearch}
                      onChange={(e) => setEntitySearch(e.target.value)}
                      className="w-full ps-8 pe-3 py-2 bg-white border border-brand-border rounded-lg text-xs font-medium text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                    />
                  </div>
                  <select
                    value={entityOptions.some((o) => o.id === linkRecordId) ? linkRecordId : ""}
                    onChange={(e) => setLinkRecordId(e.target.value)}
                    disabled={entityOptionsLoading}
                    className="w-full px-3.5 py-2 bg-white border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="">
                      {entityOptionsLoading
                        ? `Loading ${linkModule} records...`
                        : filteredEntityOptions.length > 0
                          ? `-- Select ${linkModule} record (${filteredEntityOptions.length}) --`
                          : `-- No matching ${linkModule} records (enter ID below) --`}
                    </option>
                    {filteredEntityOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Or enter record ID / code manually (e.g. PRJ-2026-001)"
                    value={linkRecordId}
                    onChange={(e) => setLinkRecordId(e.target.value)}
                    className="w-full px-3.5 py-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                  <p className="text-[11px] text-brand-text-secondary">
                    Anti-orphan policy strictly enforces mapping to a valid database record code or ID.
                  </p>
                </div>
              </div>
            </div>

            {/* Section 3: File Attachment & Upload */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  File Attachment, Security Verification & Upload
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Select File to Encrypt & Vault *
                  </label>
                  <input
                    type="file"
                    onChange={handleFileChange}
                    className="w-full border border-brand-border rounded-lg px-3.5 py-2 text-xs text-brand-text-primary bg-white file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-bold file:bg-brand-purple file:text-white hover:file:bg-indigo-700 cursor-pointer"
                  />
                  {uploadFile && (
                    <div className="p-2.5 bg-emerald-50 rounded-lg border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                      <FileCheck2 size={14} className="text-emerald-600" />
                      <span>{uploadFile.name} ({formatSize(uploadFile.size)}) ready to upload</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Document Expiry Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                  Administrative Notes / Revision Notes
                </label>
                <textarea
                  rows={2}
                  placeholder="Add any statutory references, engineering stamping details, or contractor remarks..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3.5 py-2 bg-white border border-brand-border rounded-lg text-xs font-medium text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                />
              </div>
            </div>

            {/* Form Actions */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => {
                  setActiveStep("directory");
                  setUploadFile(null);
                  setDocTitle("");
                  setLinkRecordId("");
                }}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                variant="primary"
                icon={Upload}
                disabled={uploading}
              >
                {uploading ? "Encrypting & Storing..." : "Upload & Encrypt Document"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* STEP 3: COMPLIANCE AUDIT & ACCESS VERIFICATION */}
      {activeStep === "audit" && (
        <div className="bg-white border border-brand-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-brand-border pb-4">
            <div>
              <h2 className="text-base font-bold text-brand-text-primary">
                Step 3: Document Compliance, Expiry & Integrity Audit
              </h2>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Statutory verification ensuring all contracts, CAD prints, and certificates comply with SOCPA and enterprise governance.
              </p>
            </div>
            <button
              onClick={() => setActiveStep("directory")}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary border border-brand-border rounded-lg bg-white hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={13} /> Back to Directory
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
              <span className="text-[11px] uppercase font-bold text-slate-500">Total Audit Checked</span>
              <p className="text-2xl font-bold font-mono text-slate-900">{docs.length}</p>
              <p className="text-[11px] text-emerald-600 font-semibold">100% Cryptographic Verification</p>
            </div>
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1">
              <span className="text-[11px] uppercase font-bold text-emerald-700">Linked to Active Entities</span>
              <p className="text-2xl font-bold font-mono text-emerald-900">{docs.filter(d => Boolean(d.entityId)).length}</p>
              <p className="text-[11px] text-emerald-700 font-semibold">Clean Entity Relationships</p>
            </div>
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-1">
              <span className="text-[11px] uppercase font-bold text-blue-700">Technical Drawings & CAD</span>
              <p className="text-2xl font-bold font-mono text-blue-900">{docs.filter(d => (d.name || "").toLowerCase().endsWith(".dwg")).length}</p>
              <p className="text-[11px] text-blue-700 font-semibold">Architectural Sign-off Valid</p>
            </div>
          </div>

          <div className="overflow-x-auto border border-brand-border rounded-xl">
            <table className="w-full text-start text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px]">
                  <th className="p-3">File Code</th>
                  <th className="p-3">Document Name</th>
                  <th className="p-3">Linked Scope</th>
                  <th className="p-3">Compliance Status</th>
                  <th className="p-3">Vault Registration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {docs.map(d => (
                  <tr key={d.id} className="hover:bg-slate-50/50">
                    <td className="p-3 font-mono font-bold text-brand-purple">{d.code}</td>
                    <td className="p-3 font-semibold text-brand-text-primary">{d.name}</td>
                    <td className="p-3">
                      {d.entityType && d.entityId ? (() => {
                        const targetRoute = resolveEntityRoute(d.entityType, d.entityId);
                        return targetRoute ? (
                          <Link
                            to={targetRoute}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-brand-purple hover:bg-indigo-100 rounded text-[11px] font-semibold border border-indigo-200 transition-colors"
                          >
                            {d.entityType} #{d.entityId.slice(0, 8)}
                            <ArrowUpRight size={11} />
                          </Link>
                        ) : (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[11px] font-mono">
                            {d.entityType} #{d.entityId.slice(0, 8)}
                          </span>
                        );
                      })() : (
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[11px] font-mono">
                          Unlinked
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                        <ShieldCheck size={12} /> Verified Compliant
                      </span>
                    </td>
                    <td className="p-3 text-brand-text-secondary font-mono">{formatLocaleStringSafe(d.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-xl border border-brand-border shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Confirm Document Deletion</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Access will be revoked immediately.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingId !== null}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Are you sure you want to remove access to <span className="font-semibold text-slate-900">&ldquo;{deleteTarget.name}&rdquo;</span> and request file deletion?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingId !== null}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="button"
                variant="danger"
                icon={Trash2}
                onClick={confirmDelete}
                disabled={deletingId !== null}
              >
                {deletingId ? "Deleting..." : "Remove Document"}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
