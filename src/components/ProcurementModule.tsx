import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import { loadOptions } from "../lib/loadOptions";
import { loadProjectOptions } from "../lib/projectOptions";
import React, { useState, useEffect, useMemo } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { 
  FileText, ShieldCheck, ClipboardCheck, ArrowLeft, Plus, Trash2,
  Check, CheckCircle2, Building, ShoppingBag, Truck, Download,
  Receipt, AlertTriangle, Search, DollarSign, Building2, Eye, RefreshCw, PackageCheck
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { 
  FormError, 
  WorkflowStepper, 
  getPoWorkflowSteps, 
  WorkflowPrerequisiteBanner,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  Pagination,
  WorkflowStep,
  ApprovalAuthorityBanner
} from "./SharedComponents";
import { hasPermission, shouldMask } from "../lib/erp-engines";
import { exportCsvSafe } from "../lib/csvExport";
import SiteRequisitionsTab from "./procurement/SiteRequisitionsTab";
import VendorBillsTab from "./procurement/VendorBillsTab";

export default function ProcurementModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = sessionRoleValue();

  const [pos, setPos] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [vendorBills, setVendorBills] = useState<any[]>([]);
  const [billActionBusyId, setBillActionBusyId] = useState<string | null>(null);
  const [billActionMsg, setBillActionMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const canApproveVendorBillOverride = hasPermission(currentRole, "finance", "approve");
  const canEditVendorBill = hasPermission(currentRole, "finance", "edit") || canApproveVendorBillOverride;

  // Main Procurement Tabs — honor ?tab= deep links (e.g. /procurement?tab=requisitions)
  const resolveTabFromSearch = (search: string): "pos" | "smrs" | "bills" | "returns" | "suppliers" => {
    const param = new URLSearchParams(search).get("tab")?.toLowerCase();
    if (param === "requisitions" || param === "smrs" || param === "smr") return "smrs";
    if (param === "bills" || param === "vendor-bills") return "bills";
    if (param === "returns" || param === "vendor-credits") return "returns";
    if (param === "suppliers" || param === "vendors") return "suppliers";
    return "pos";
  };
  const [activeMainTab, setActiveMainTab] = useState<"pos" | "smrs" | "bills" | "returns" | "suppliers">(() =>
    resolveTabFromSearch(location.search)
  );
  const [purchaseReturns, setPurchaseReturns] = useState<any[]>([]);
  const [vendorCredits, setVendorCredits] = useState<any[]>([]);
  const [prBusy, setPrBusy] = useState(false);

  useEffect(() => {
    if (location.search) {
      setActiveMainTab(resolveTabFromSearch(location.search));
    }
  }, [location.search]);

  // New Supplier Inline Form State
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [supName, setSupName] = useState("");
  const [supCategory, setSupCategory] = useState("Materials & Supply");
  const [supVat, setSupVat] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supSubmitting, setSupSubmitting] = useState(false);
  const [supSuccess, setSupSuccess] = useState<string | null>(null);

  // Filters & Search
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const isCostMasked = shouldMask(currentRole, "procurement_costs");

  useEffect(() => {
    fetchData();
  }, [location.pathname, currentRole]);

  const fetchData = async () => {
    setLoading(true);
    setFormError(null);
    try {
      const [posRes, projectsRes, suppliersRes, billsRes, returnsRes, creditsRes] = await Promise.all([
        axios.get("/api/procurement/pos"),
        loadProjectOptions().catch(() => ({ data: [] })),
        axios.get("/api/procurement/suppliers").catch(() => ({ data: [] })),
        axios.get("/api/procurement/vendor-bills").catch(() => ({ data: [] })),
        axios.get("/api/procurement/returns").catch(() => ({ data: [] })),
        axios.get("/api/procurement/vendor-credits").catch(() => ({ data: [] })),
      ]);
      setPos(posRes.data || []);
      const rawProjects = projectsRes.data;
      const projectList = Array.isArray(rawProjects) ? rawProjects : (rawProjects?.items || []);
      setProjects(projectList);
      setSuppliers(Array.isArray(suppliersRes.data) ? suppliersRes.data : []);
      setVendorBills(Array.isArray(billsRes.data) ? billsRes.data : []);
      setPurchaseReturns(Array.isArray(returnsRes.data) ? returnsRes.data : []);
      setVendorCredits(Array.isArray(creditsRes.data) ? creditsRes.data : []);
    } catch (err: any) {
      console.warn("Failed to fetch procurement data:", err);
      setFormError(err.response?.data?.error || "Failed to load purchase orders.");
    } finally {
      setLoading(false);
    }
  };

  const path = location.pathname;
  if (path === "/procurement/pos/new") {
    return (
      <NewPoForm 
        projects={projects}
        suppliers={suppliers}
        onDone={() => { navigate("/procurement"); fetchData(); }} 
      />
    );
  }
  if (path.startsWith("/procurement/pos/") && path.endsWith("/grn")) {
    const poId = path.split("/")[3];
    return (
      <LogGrnView 
        id={poId} 
        onDone={() => { navigate("/procurement"); fetchData(); }} 
      />
    );
  }
  if (path.startsWith("/procurement/pos/") && path.endsWith("/approval")) {
    const poId = path.split("/")[3];
    return (
      <PoApprovalView 
        id={poId} 
        currentRole={currentRole} 
        onDone={() => { navigate("/procurement"); fetchData(); }} 
      />
    );
  }
  if (path.startsWith("/procurement/pos/")) {
    const poId = path.split("/")[3];
    return (
      <PoDetailsView 
        id={poId} 
        projects={projects} 
        isCostMasked={isCostMasked} 
        onDone={() => navigate("/procurement")} 
      />
    );
  }

  // Dashboard Stats
  const totalPOAmount = pos
    .filter(p => p.status !== "REJECTED")
    .reduce((sum, p) => sum + (p.totalAmount || 0), 0);

  const pendingPOs = pos.filter(p => p.status === "PENDING_APPROVAL").length;
  const inFulfillmentCount = pos.filter(p => p.status === "ORDERED" || p.status === "GRN_PENDING" || p.status === "PARTIALLY_RECEIVED").length;
  const matchedCount = pos.filter(p => p.status === "FULLY_RECEIVED" || p.status === "DELIVERED" || p.status === "CLOSED").length;

  // Filter & Search Logic
  const filteredPOs = pos.filter(p => {
    const term = searchTerm.toLowerCase().trim();
    const matchesSearch = 
      !term ||
      p.code?.toLowerCase().includes(term) ||
      (p.supplierName && p.supplierName.toLowerCase().includes(term)) ||
      (p.supplier && p.supplier.toLowerCase().includes(term)) ||
      (p.project?.title && p.project.title.toLowerCase().includes(term)) ||
      (p.project?.code && p.project.code.toLowerCase().includes(term)) ||
      (p.salesOrder?.code && p.salesOrder.code.toLowerCase().includes(term)) ||
      (p.salesOrder?.client?.name && p.salesOrder.client.name.toLowerCase().includes(term));

    const matchesStatus = statusFilter === "ALL" || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const totalPages = Math.ceil(filteredPOs.length / pageSize) || 1;
  const paginatedPOs = filteredPOs.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const getStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch (status) {
      case "DRAFT":
        return "neutral";
      case "PENDING_APPROVAL":
        return "warning";
      case "APPROVED":
        return "info";
      case "ORDERED":
        return "purple";
      case "GRN_PENDING":
      case "PARTIALLY_RECEIVED":
        return "warning";
      case "FULLY_RECEIVED":
      case "DELIVERED":
      case "CLOSED":
        return "success";
      case "REJECTED":
        return "error";
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumbs */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "Logistics & Supply Chain" },
            { label: "Procurement & Purchase Orders" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <ShoppingBag size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Procurement & Purchase Orders
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Manage comprehensive purchase orders, executive DOA sign-off gates, physical site GRN intake, and automated 3-way matching AP reconciliation
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => navigate("/procurement/pos/new")}
          >
            Create Purchase Order
          </ActionButton>
          <button
            onClick={fetchData}
            title="Refresh Ledger"
            className="p-2 border border-brand-border bg-white hover:bg-slate-50 text-slate-700 rounded-lg transition-colors cursor-pointer shadow-2xs"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Primary Procurement Navigation Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto">
        <button
          onClick={() => setActiveMainTab("pos")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeMainTab === "pos"
              ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <ShoppingBag size={14} />
          <span>Purchase Orders</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-semibold tabular-nums ${
            activeMainTab === "pos" ? "bg-indigo-50 text-brand-purple" : "bg-slate-200/80 text-slate-600"
          }`}>
            {pos.length}
          </span>
        </button>

        <button
          onClick={() => setActiveMainTab("smrs")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeMainTab === "smrs"
              ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Receipt size={14} />
          <span>Site Requisitions (SMR)</span>
        </button>

        <button
          onClick={() => setActiveMainTab("bills")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeMainTab === "bills"
              ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <ShieldCheck size={14} />
          <span>Supplier Bills & 3-Way Match</span>
        </button>

        <button
          onClick={() => setActiveMainTab("returns")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeMainTab === "returns"
              ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <PackageCheck size={14} />
          <span>Vendor Returns & Credits</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-semibold tabular-nums ${
            activeMainTab === "returns" ? "bg-indigo-50 text-brand-purple" : "bg-slate-200/80 text-slate-600"
          }`}>
            {purchaseReturns.length}
          </span>
        </button>

        <button
          onClick={() => setActiveMainTab("suppliers")}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeMainTab === "suppliers"
              ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Building2 size={14} />
          <span>Suppliers Directory</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-semibold tabular-nums ${
            activeMainTab === "suppliers" ? "bg-indigo-50 text-brand-purple" : "bg-slate-200/80 text-slate-600"
          }`}>
            {suppliers.length}
          </span>
        </button>
      </div>

      <FormError message={formError} />

      {activeMainTab === "returns" && (
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
            <div className="border-b border-brand-border pb-3">
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
                Vendor Purchase Returns (RTV)
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Stock leaves inventory at original GRN landed cost without altering remaining stock WAC. Unbilled receipts reverse GRN clearing (2020); posted bills generate AP debit notes (2010); paid bills record vendor credit balances (1270).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-slate-50 border-b border-brand-border text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5 text-start">Return Code</th>
                    <th className="px-3 py-2.5 text-start">GRN / PO</th>
                    <th className="px-3 py-2.5 text-start">Supplier</th>
                    <th className="px-3 py-2.5 text-end">Landed Cost</th>
                    <th className="px-3 py-2.5 text-start">Settlement / Debit Note</th>
                    <th className="px-3 py-2.5 text-start">Status</th>
                    <th className="px-3 py-2.5 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchaseReturns.map((pr) => (
                    <tr key={pr.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 font-mono font-semibold text-brand-purple">{pr.code}</td>
                      <td className="px-3 py-2.5 font-mono">{pr.grn?.code || "—"} / {pr.purchaseOrder?.code || "—"}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{pr.supplierName}</td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                        {typeof pr.totalLandedCost === "number" ? `SAR ${pr.totalLandedCost.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : String(pr.totalLandedCost || "—")}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {pr.settlementType || "PENDING"}{pr.debitNoteCode ? ` (${pr.debitNoteCode})` : ""}
                      </td>
                      <td className="px-3 py-2.5"><StatusBadge status={pr.status} /></td>
                      <td className="px-3 py-2.5 text-end">
                        {pr.status === "PENDING_APPROVAL" && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={prBusy}
                              onClick={async () => {
                                setPrBusy(true);
                                setFormError(null);
                                try {
                                  await axios.post(
                                    `/api/procurement/returns/${pr.id}/approve`,
                                    {},
                                    { headers: { "Idempotency-Key": `pr-approve-${pr.id}-${Date.now()}` } }
                                  );
                                  await fetchData();
                                } catch (err: any) {
                                  setFormError(err.response?.data?.error || "Failed to approve purchase return.");
                                } finally {
                                  setPrBusy(false);
                                }
                              }}
                              className="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs font-medium hover:bg-emerald-700 cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={prBusy}
                              onClick={async () => {
                                setPrBusy(true);
                                setFormError(null);
                                try {
                                  await axios.post(`/api/procurement/returns/${pr.id}/reject`, {
                                    reason: "Rejected during procurement review",
                                  });
                                  await fetchData();
                                } catch (err: any) {
                                  setFormError(err.response?.data?.error || "Failed to reject purchase return.");
                                } finally {
                                  setPrBusy(false);
                                }
                              }}
                              className="px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded text-xs font-medium hover:bg-rose-100 cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {purchaseReturns.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400">
                        No vendor purchase returns recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Vendor Credit Balances (From Paid Bill Returns)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-slate-50 border-b border-brand-border text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2 text-start">Credit Code</th>
                    <th className="px-3 py-2 text-start">Supplier</th>
                    <th className="px-3 py-2 text-start">Bill / Return</th>
                    <th className="px-3 py-2 text-end">Original Credit</th>
                    <th className="px-3 py-2 text-end">Remaining</th>
                    <th className="px-3 py-2 text-start">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vendorCredits.map((vc) => (
                    <tr key={vc.id}>
                      <td className="px-3 py-2 font-mono font-semibold text-emerald-700">{vc.code}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{vc.supplierName}</td>
                      <td className="px-3 py-2 font-mono">{vc.vendorBill?.code || "—"} / {vc.purchaseReturn?.code || "—"}</td>
                      <td className="px-3 py-2 text-end font-mono tabular-nums">
                        {typeof vc.originalAmount === "number" ? `SAR ${vc.originalAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : String(vc.originalAmount || "—")}
                      </td>
                      <td className="px-3 py-2 text-end font-mono font-semibold tabular-nums">
                        {typeof vc.remainingAmount === "number" ? `SAR ${vc.remainingAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : String(vc.remainingAmount || "—")}
                      </td>
                      <td className="px-3 py-2"><StatusBadge status={vc.status} /></td>
                    </tr>
                  ))}
                  {vendorCredits.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400">
                        No open vendor credit balances.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeMainTab === "suppliers" && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-border pb-3.5">
            <div>
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                <Building2 size={16} className="text-brand-purple" />
                Approved Vendors & Subcontractors Directory
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Centralized supplier registry linked to Purchase Orders, Goods Received Notes, and AP 3-Way Matching.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                variant="outline"
                icon={Download}
                onClick={() => {
                  exportCsvSafe(
                    `GCM_Suppliers_${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Vendor Code", "Company Name", "Category", "VAT Number", "CR Number", "Contact Person", "Email", "Phone", "PO Count", "Total Committed (SAR)", "Status"],
                    suppliers.map((s: any) => [
                      s.code || "",
                      s.name || "",
                      s.category || "General",
                      s.vatNumber || "",
                      s.crNumber || "",
                      s.contactPerson || "",
                      s.email || "",
                      s.phone || "",
                      s.poCount ?? 0,
                      isCostMasked || s.totalCommitted === "Restricted" ? "[RESTRICTED]" : Number(s.totalCommitted || 0).toFixed(2),
                      s.status || "ACTIVE",
                    ])
                  );
                }}
              >
                Export CSV
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Plus}
                onClick={() => {
                  setShowSupplierForm(!showSupplierForm);
                  setSupSuccess(null);
                }}
              >
                {showSupplierForm ? "Close Vendor Form" : "+ Register Vendor"}
              </ActionButton>
            </div>
          </div>

          {supSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
              {supSuccess}
            </div>
          )}

          {showSupplierForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setFormError(null);
                setSupSuccess(null);
                setSupSubmitting(true);
                try {
                  const res = await axios.post("/api/procurement/suppliers", {
                    name: supName.trim(),
                    category: supCategory.trim() || "Materials & Supply",
                    vatNumber: supVat.trim() || null,
                    contactPerson: supContact.trim() || null,
                    email: supEmail.trim() || null,
                    phone: supPhone.trim() || null,
                  });
                  setSupSuccess(`Vendor ${res.data.code} (${res.data.name}) registered in Supplier Master.`);
                  setSupName("");
                  setSupVat("");
                  setSupContact("");
                  setSupEmail("");
                  setSupPhone("");
                  setShowSupplierForm(false);
                  await fetchData();
                } catch (err: any) {
                  setFormError(err.response?.data?.error || "Failed to register supplier.");
                } finally {
                  setSupSubmitting(false);
                }
              }}
              className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Vendor Company Name *</label>
                <input
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="e.g. Al-Rajhi Steel Industries"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Category</label>
                <input
                  value={supCategory}
                  onChange={(e) => setSupCategory(e.target.value)}
                  placeholder="Materials / Equipment / Subcontractor"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">ZATCA VAT Number (15-digit)</label>
                <input
                  value={supVat}
                  onChange={(e) => setSupVat(e.target.value)}
                  placeholder="300xxxxxxxxx003"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Contact Person</label>
                <input
                  value={supContact}
                  onChange={(e) => setSupContact(e.target.value)}
                  placeholder="Account Manager"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={supEmail}
                  onChange={(e) => setSupEmail(e.target.value)}
                  placeholder="sales@vendor.com.sa"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Phone</label>
                <input
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  placeholder="+966 5x xxx xxxx"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                />
              </div>
              <div className="md:col-span-3 flex justify-end pt-1">
                <ActionButton type="submit" variant="primary" loading={supSubmitting} icon={Check}>
                  Save Vendor Record
                </ActionButton>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="p-3.5">Vendor Code</th>
                  <th className="p-3.5">Company Name</th>
                  <th className="p-3.5">Category</th>
                  <th className="p-3.5">VAT / CR</th>
                  <th className="p-3.5">Contact</th>
                  <th className="p-3.5 text-end">PO Activity</th>
                  <th className="p-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      No vendors registered yet. Click &ldquo;+ Register Vendor&rdquo; to add an approved supplier.
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s: any) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">{s.code}</td>
                      <td className="p-3.5 font-bold text-slate-900">{s.name}</td>
                      <td className="p-3.5 text-slate-600">{s.category || "General"}</td>
                      <td className="p-3.5 font-mono text-slate-600">{s.vatNumber || "—"}</td>
                      <td className="p-3.5 text-slate-600">
                        <div>{s.contactPerson || "—"}</div>
                        <div className="text-[11px] text-slate-400">{s.email || s.phone || ""}</div>
                      </td>
                      <td className="p-3.5 text-end font-mono">
                        <div className="font-bold text-slate-900">{s.poCount ?? 0} POs</div>
                        <div className="text-[11px] text-slate-500">
                          {isCostMasked || s.totalCommitted === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `SAR ${Number(s.totalCommitted || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </div>
                      </td>
                      <td className="p-3.5">
                        <StatusBadge status={s.status || "ACTIVE"} variant={s.status === "ACTIVE" ? "success" : "neutral"} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeMainTab === "smrs" && (
        <SiteRequisitionsTab
          projects={projects}
          currentRole={currentRole}
          onRefreshPos={fetchData}
        />
      )}

      {activeMainTab === "bills" && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <strong className="text-slate-900">Vendor Bills Ledger:</strong> {vendorBills.length} bill(s) tracked •{" "}
              <span className="font-semibold text-rose-700">
                {vendorBills.filter((b: any) => (b.status === "DISCREPANCY" || b.matchingStatus === "TOLERANCE_EXCEEDED") && b.status !== "CANCELLED").length} discrepancy(ies) awaiting Finance resolution
              </span>
            </div>
            <ActionButton
              variant="outline"
              size="sm"
              icon={Download}
              onClick={() => {
                exportCsvSafe(
                  `GCM_Vendor_Bills_${new Date().toISOString().slice(0, 10)}.csv`,
                  ["Bill Code", "Vendor Invoice #", "Supplier", "PO Code", "Subtotal Ex-VAT", "VAT (15%)", "Total Inc-VAT", "3-Way Match Status", "Status", "Created At"],
                  vendorBills.map((b: any) => [
                    b.code || "",
                    b.vendorBillNo || "",
                    b.supplierName || "",
                    b.po?.code || "",
                    isCostMasked ? "[RESTRICTED]" : Number(b.subtotal || 0).toFixed(2),
                    isCostMasked ? "[RESTRICTED]" : Number(b.vatAmount || 0).toFixed(2),
                    isCostMasked ? "[RESTRICTED]" : Number(b.totalAmount || 0).toFixed(2),
                    b.matchingStatus || "",
                    b.status || "",
                    formatSafe(b.createdAt, "yyyy-MM-dd HH:mm"),
                  ])
                );
              }}
            >
              Export Vendor Bills CSV
            </ActionButton>
          </div>

          {billActionMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                {billActionMsg}
              </span>
              <button type="button" onClick={() => setBillActionMsg(null)} className="text-emerald-600 hover:text-emerald-900 font-bold cursor-pointer">✕</button>
            </div>
          )}

          {vendorBills.some((b: any) => (b.status === "DISCREPANCY" || b.matchingStatus === "TOLERANCE_EXCEEDED") && !["APPROVED", "PAID", "CANCELLED"].includes(b.status)) && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                  <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                  <span>3-Way Match Discrepancy Resolution Queue (Finance Control)</span>
                </div>
                <span className="text-[11px] font-mono text-amber-800">
                  {canApproveVendorBillOverride ? "Finance Approval Active" : canEditVendorBill ? "Finance Edit Active" : "Read-Only (Finance Permission Required)"}
                </span>
              </div>
              <div className="space-y-2">
                {vendorBills
                  .filter((b: any) => (b.status === "DISCREPANCY" || b.matchingStatus === "TOLERANCE_EXCEEDED") && !["APPROVED", "PAID", "CANCELLED"].includes(b.status))
                  .map((b: any) => (
                    <div key={b.id} className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900">
                          <span className="font-mono text-brand-purple">{b.code}</span> • {b.vendorBillNo} — {b.supplierName}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          PO: <span className="font-mono">{b.po?.code || "—"}</span> • Total:{" "}
                          <span className="font-mono font-semibold">{isCostMasked ? "[RESTRICTED]" : `SAR ${Number(b.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}</span>
                          {b.matchNotes ? ` • ${b.matchNotes}` : ""}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canApproveVendorBillOverride && (
                          <button
                            type="button"
                            disabled={billActionBusyId === b.id}
                            onClick={async () => {
                              setFormError(null);
                              setBillActionMsg(null);
                              setBillActionBusyId(b.id);
                              try {
                                const reason = window.prompt("Finance override reason / سبب تجاوز المطابقة")?.trim();
                                if (!reason) return;
                                await axios.post(`/api/procurement/vendor-bills/${b.id}/approve-override`, { reason });
                                setBillActionMsg(`Discrepancy Bill ${b.code} resolved via Finance Override and posted to AP.`);
                                await fetchData();
                              } catch (err: any) {
                                setFormError(err.response?.data?.error || "Failed to approve discrepancy override.");
                              } finally {
                                setBillActionBusyId(null);
                              }
                            }}
                            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            {billActionBusyId === b.id ? "Processing..." : "Resolve Override"}
                          </button>
                        )}
                        {canEditVendorBill && (
                          <button
                            type="button"
                            disabled={billActionBusyId === b.id}
                            onClick={async () => {
                              setFormError(null);
                              setBillActionMsg(null);
                              setBillActionBusyId(b.id);
                              try {
                                await axios.post(`/api/procurement/vendor-bills/${b.id}/cancel`, {
                                  reason: "Cancelled due to 3-way match tolerance discrepancy",
                                });
                                setBillActionMsg(`Discrepancy Bill ${b.code} cancelled.`);
                                await fetchData();
                              } catch (err: any) {
                                setFormError(err.response?.data?.error || "Failed to cancel discrepancy bill.");
                              } finally {
                                setBillActionBusyId(null);
                              }
                            }}
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 disabled:opacity-50 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Cancel Discrepancy Bill
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          <VendorBillsTab
            pos={pos}
            currentRole={currentRole}
          />
        </div>
      )}

      {activeMainTab === "pos" && (
        <>
          {/* 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Committed PO Portfolio"
          value={isCostMasked ? "SAR [RESTRICTED]" : `SAR ${Number(totalPOAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title="Awaiting Executive Approval"
          value={`${pendingPOs} Orders`}
          icon={ShieldCheck}
          color="amber"
        />
        <SummaryCard
          title="Dispatched / In Fulfillment"
          value={`${inFulfillmentCount} Active`}
          icon={Truck}
          color="blue"
        />
        <SummaryCard
          title="GRN Received & Matched"
          value={`${matchedCount} Closed`}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Live Search & Segmented Filtering Bar */}
      <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search by PO code, supplier, or project..."
            value={searchTerm}
            onChange={e => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full ps-9 pe-4 py-2 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <ActionButton
            variant="outline"
            size="sm"
            icon={Download}
            onClick={() => {
              exportCsvSafe(
                `GCM_Purchase_Orders_${new Date().toISOString().slice(0, 10)}.csv`,
                ["PO Code", "Supplier", "Project / Sales Order", "Line Items", "Total Amount (SAR)", "Status", "Created At"],
                filteredPOs.map((p: any) => [
                  p.code || "",
                  p.supplierName || p.supplier || "",
                  p.salesOrder ? `${p.salesOrder.code} (${p.salesOrder.client?.name || ""})` : p.project?.title ? `${p.project.code || "PRJ"} - ${p.project.title}` : "General Operational Overhead",
                  p.items?.length || 0,
                  isCostMasked ? "[RESTRICTED]" : Number(p.totalAmount || 0).toFixed(2),
                  p.status || "DRAFT",
                  formatSafe(p.createdAt, "yyyy-MM-dd HH:mm"),
                ])
              );
            }}
          >
            Export CSV
          </ActionButton>
          {[
            { id: "ALL", label: "All POs" },
            { id: "DRAFT", label: "Draft" },
            { id: "PENDING_APPROVAL", label: "Awaiting Approval" },
            { id: "APPROVED", label: "Approved" },
            { id: "ORDERED", label: "Dispatched" },
            { id: "GRN_PENDING", label: "Partial GRN" },
            { id: "FULLY_RECEIVED", label: "Fully Received" },
            { id: "REJECTED", label: "Rejected" }
          ].map(tab => {
            const count = tab.id === "ALL" 
              ? pos.length 
              : pos.filter(p => p.status === tab.id).length;
            const isActive = statusFilter === tab.id;

            return (
              <button
                key={tab.id}
                onClick={() => {
                  setStatusFilter(tab.id);
                  setCurrentPage(1);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "bg-brand-purple text-white shadow-xs"
                    : "bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200"
                }`}
              >
                <span>{tab.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono ${
                  isActive ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                }`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Standardized Enterprise Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-16 flex flex-col items-center justify-center gap-3">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
            <span className="text-xs font-semibold text-slate-500">Loading purchase orders ledger...</span>
          </div>
        ) : filteredPOs.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Purchase Orders Found"
              description={searchTerm || statusFilter !== "ALL" 
                ? "No purchase orders match your active search and filter criteria. Clear filters or create a new order."
                : "No purchase orders exist in the system yet. Click below to draft your first formal purchase order."
              }
              icon={ShoppingBag}
              action={
                <ActionButton
                  variant="primary"
                  icon={Plus}
                  onClick={() => navigate("/procurement/pos/new")}
                >
                  Create Purchase Order
                </ActionButton>
              }
            />
          </div>
        ) : (
          <div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-slate-50 text-brand-text-secondary border-b border-brand-border uppercase tracking-wider font-bold text-[11px]">
                  <tr>
                    <th className="px-3 py-3 whitespace-nowrap">PO Number</th>
                    <th className="px-3 py-3">Supplier & Project Allocation</th>
                    <th className="px-3 py-3 whitespace-nowrap">Line Items & Fulfillment</th>
                    <th className="px-3 py-3 text-end whitespace-nowrap">Total Amount (SAR)</th>
                    <th className="px-3 py-3 text-center whitespace-nowrap">Status</th>
                    <th className="px-3 py-3 text-end whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedPOs.map(p => {
                    const statusText = p.status?.replace(/_/g, " ") || "DRAFT";
                    const isFullyReceived = p.status === "FULLY_RECEIVED";
                    const isPartial = p.status === "GRN_PENDING";

                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 transition-colors group">
                        <td className="px-3 py-3 whitespace-nowrap">
                          <Link 
                            to={`/procurement/pos/${p.id}`} 
                            className="font-mono text-xs font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 hover:underline"
                          >
                            {p.code}
                          </Link>
                          <span className="block text-[11px] text-slate-400 font-mono mt-1">
                            {formatSafe(p.createdAt, "yyyy-MM-dd HH:mm")}
                          </span>
                        </td>

                        <td className="px-3 py-3 max-w-[200px] whitespace-normal">
                          <div className="font-bold text-brand-text-primary text-xs flex items-start gap-1.5 break-words leading-snug">
                            <Building2 size={13} className="text-slate-400 shrink-0 mt-0.5" />
                            <span className="min-w-0 break-words">{p.supplierName || p.supplier}</span>
                          </div>
                          <span className="text-[11px] text-slate-500 font-medium block mt-0.5 whitespace-normal break-words leading-snug">
                            {p.salesOrder ? (
                              <Link
                                to={`/sales?orderId=${p.salesOrder.id}`}
                                className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono font-bold text-[11px] hover:bg-emerald-100 whitespace-normal break-words max-w-full"
                              >
                                {p.deliveryMode === "DROP_SHIP" ? "Drop-Ship" : "Back-to-Back"}: {p.salesOrder.code}
                                {p.salesOrder.client?.name ? ` • ${p.salesOrder.client.name}` : ""}
                              </Link>
                            ) : p.project?.title ? (
                              `${p.project.code || 'PRJ'} • ${p.project.title}`
                            ) : (
                              "General Operational Overhead"
                            )}
                          </span>
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className="font-bold text-slate-800 text-xs">{p.items?.length || 0} Line Items</span>
                          <span className="block text-[11px] text-slate-500 font-mono mt-0.5">
                            Receipt: <strong className={isFullyReceived ? "text-emerald-600 font-bold" : isPartial ? "text-amber-600 font-bold" : "text-slate-500"}>
                              {isFullyReceived ? "Complete" : isPartial ? "Partial Delivery" : "Unfulfilled"}
                            </strong>
                          </span>
                        </td>

                        <td className="px-3 py-3 text-end font-mono font-bold text-brand-text-primary tabular-nums whitespace-nowrap">
                          {isCostMasked ? (
                            <span className="text-brand-purple">SAR [RESTRICTED]</span>
                          ) : (
                            `SAR ${Number(p.totalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          )}
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <StatusBadge 
                            status={statusText} 
                            variant={getStatusVariant(p.status)} 
                          />
                        </td>

                        <td className="px-3 py-3 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Link
                              to={`/procurement/pos/${p.id}/approval`}
                              className="px-2 py-1 text-[11px] font-semibold bg-white border border-brand-border text-brand-purple hover:bg-slate-50 rounded-lg transition-colors shadow-2xs"
                              title="Executive Review & Signoff"
                            >
                              Review
                            </Link>

                            <Link
                              to={`/procurement/pos/${p.id}/grn`}
                              className="px-2 py-1 text-[11px] font-semibold bg-indigo-50 border border-indigo-100 text-brand-purple hover:bg-indigo-100 rounded-lg transition-colors shadow-2xs"
                              title="Log Physical Goods Receipt"
                            >
                              Log GRN
                            </Link>

                            <Link
                              to={`/procurement/pos/${p.id}`}
                              className="px-2 py-1 text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
                              title="PO Dossier & 3-Way Match AP"
                            >
                              Dossier & Match
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredPOs.length}
              pageSize={pageSize}
              onPageChange={page => setCurrentPage(page)}
            />
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

// ==========================================
// Subcomponent B: New PO Form with Dynamic Line Builder
// ==========================================
function NewPoForm({ projects, suppliers = [], onDone }: any) {
  const [supplier, setSupplier] = useState(() => (Array.isArray(suppliers) && suppliers[0]?.name) || "");
  const [supplierId, setSupplierId] = useState<string>(() => (Array.isArray(suppliers) && suppliers[0]?.id) || "");
  const [projectId, setProjectId] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("projectId") || "";
  });
  const [deliveryMode, setDeliveryMode] = useState<
    "WAREHOUSE_STOCK" | "DIRECT_SITE" | "BACK_TO_BACK_SALES" | "DROP_SHIP"
  >("WAREHOUSE_STOCK");
  const [deliveryLocation, setDeliveryLocation] = useState("Yanbu Industrial City Depot");
  const [notes, setNotes] = useState("");
  const [materialOptions, setMaterialOptions] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([
    { materialId: "", description: "", quantity: 1, unit: "Pcs", unitPrice: 0 }
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios
      .get("/api/sales/catalogue")
      .then(res => {
        const list = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.items)
            ? res.data.items
            : [];
        setMaterialOptions(list);
      })
      .catch(() => {
        axios
          .get("/api/procurement/material-options")
          .then(res => {
            const list = Array.isArray(res.data)
              ? res.data
              : Array.isArray(res.data?.items)
                ? res.data.items
                : [];
            setMaterialOptions(list);
          })
          .catch(() => setMaterialOptions([]));
      });
  }, []);

  useEffect(() => {
    if (!supplier && Array.isArray(suppliers) && suppliers.length > 0) {
      setSupplier(suppliers[0].name || "");
      setSupplierId(suppliers[0].id || "");
    }
  }, [suppliers]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pId = params.get("projectId");
    const cId = params.get("contractId");
    if (pId) {
      setProjectId(pId);
    } else if (cId && Array.isArray(projects)) {
      const match = projects.find((p: any) => p.contractId === cId);
      if (match) setProjectId(match.id);
    }
  }, [projects]);

  const handleAddItemRow = () => {
    setItems([...items, { materialId: "", description: "", quantity: 1, unit: "Pcs", unitPrice: 0 }]);
  };

  const handleRemoveRow = (index: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== index));
    }
  };

  const handleItemChange = (index: number, field: string, val: any) => {
    const updated = [...items];
    updated[index][field] = val;
    setItems(updated);
  };

  const handleMaterialSkuSelect = (index: number, materialId: string) => {
    const updated = [...items];
    updated[index].materialId = materialId;
    if (materialId) {
      const mat = materialOptions.find((m: any) => m.id === materialId);
      if (mat) {
        updated[index].description = mat.name || updated[index].description;
        if (mat.unit) {
          updated[index].unit = mat.unit;
        }
        const cost = Number(mat.unitCost);
        if (Number.isFinite(cost) && cost > 0) {
          updated[index].unitPrice = cost;
        }
      }
    }
    setItems(updated);
  };

  const subtotal = useMemo(() => {
    return items.reduce((sum, item) => sum + ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)), 0);
  }, [items]);

  const vat15 = useMemo(() => {
    return subtotal * 0.15;
  }, [subtotal]);

  const grandTotal = useMemo(() => {
    return subtotal + vat15;
  }, [subtotal, vat15]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!supplier.trim()) {
      setFormError("Supplier or Vendor name is required.");
      return;
    }

    if (items.some(it => !it.description.trim() || Number(it.quantity) <= 0)) {
      setFormError("All line items must contain a valid description and positive quantity.");
      return;
    }

    setSubmitting(true);
    try {
      await axios.post("/api/procurement/pos", {
        vendorId: supplierId || undefined,
        supplierId: supplierId || undefined,
        supplierName: supplier.trim(),
        supplier: supplier.trim(),
        projectId: projectId || null,
        deliveryMode,
        deliveryLocation,
        notes,
        items: items.map(it => ({
          materialId: it.materialId || null,
          description: it.description.trim(),
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice) || 0
        }))
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to create Purchase Order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb items={[
            { label: "Logistics & Supply Chain" },
            { label: "Procurement & POs", href: "/procurement" },
            { label: "Draft Purchase Order" }
          ]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ShoppingBag className="text-brand-purple shrink-0" size={26} />
            Draft New Purchase Order (PO)
          </h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Formulate itemized procurement requisition, allocate to active projects or operational overhead, and compute KSA 15% VAT
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            type="button"
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to PO Ledger
          </ActionButton>
        </div>
      </div>

      <FormError message={formError} />

      {/* Workflow Stepper: Step 1 Active */}
      <WorkflowStepper 
        steps={getPoWorkflowSteps("new", "DRAFT", "draft")}
        title="Procurement Authorization Sequence"
      />

      {/* 3-Section Unified Form Layout */}
      <form onSubmit={handleSubmit} className="w-full bg-slate-50/50 rounded-xl border border-brand-border p-6 shadow-xs space-y-6">
        {/* SECTION 1: Supplier & Project Allocation */}
        <div className="border-b border-slate-200/60 pb-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            1. Supplier & Project Allocation
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Supplier / Vendor Company <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                list="procurement-suppliers-list"
                required
                value={supplier}
                onChange={e => {
                  const val = e.target.value;
                  setSupplier(val);
                  const matched = (suppliers || []).find((s: any) => s.name === val);
                  setSupplierId(matched ? matched.id : "");
                }}
                placeholder="Select approved supplier or enter vendor name..."
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              />
              <datalist id="procurement-suppliers-list">
                {(suppliers || []).map((s: any) => (
                  <option key={s.id} value={s.name}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Charge to Project
              </label>
              <select
                value={projectId}
                onChange={e => setProjectId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              >
                <option value="">Operational General Overhead</option>
                {projects.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.code ? `${p.code} - ` : ""}{p.title || p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Delivery Mode
              </label>
              <select
                value={deliveryMode}
                onChange={e => setDeliveryMode(e.target.value as any)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              >
                <option value="WAREHOUSE_STOCK">Warehouse Stock (Inventory GRN)</option>
                <option value="DIRECT_SITE">Direct Site Delivery (Project Expense)</option>
                <option value="BACK_TO_BACK_SALES">Back-to-Back Sales Order</option>
                <option value="DROP_SHIP">Vendor Drop-Ship to Client</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Delivery Target Site / Yard
              </label>
              <select
                value={deliveryLocation}
                onChange={e => setDeliveryLocation(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              >
                <option value="Yanbu Industrial City Depot">Yanbu Industrial City Depot</option>
                <option value="Jubail Commercial Port Yard">Jubail Commercial Port Yard</option>
                <option value="Jeddah Central Stores">Jeddah Central Stores</option>
                <option value="Riyadh Metro Line 4 Depot">Riyadh Metro Line 4 Depot</option>
                <option value="Direct On-Site Staging Yard">Direct On-Site Staging Yard</option>
              </select>
            </div>
          </div>
        </div>

        {/* SECTION 2: Purchase Line Items & BoQ Specifications */}
        <div className="border-b border-slate-200/60 pb-5">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple">
              2. Purchase Line Items & BoQ Specifications
            </h4>
            <button
              type="button"
              onClick={handleAddItemRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
            >
              <Plus size={13} /> Add Item Row
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs whitespace-nowrap">
              <thead className="bg-white text-slate-500 font-bold uppercase text-[11px] border border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 w-52">Material SKU (Optional)</th>
                  <th className="px-4 py-2.5">Item Description & Specification *</th>
                  <th className="px-4 py-2.5 w-28 text-center">Quantity *</th>
                  <th className="px-4 py-2.5 w-28 text-center">Unit</th>
                  <th className="px-4 py-2.5 w-36 text-center">Unit Price (SAR) *</th>
                  <th className="px-4 py-2.5 w-36 text-end">Line Total (SAR)</th>
                  <th className="px-4 py-2.5 w-16 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white border-x border-b border-slate-200">
                {items.map((it, idx) => {
                  const lineTotal = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
                  const presetUnits = ["Pcs", "MT", "Meters", "SqM", "CuM", "Hrs", "Lot"];
                  const hasCustomUnit = it.unit && !presetUnits.includes(it.unit);

                  return (
                    <tr key={idx} className="hover:bg-slate-50/50">
                      <td className="px-3 py-2">
                        <select
                          value={it.materialId || ""}
                          onChange={e => handleMaterialSkuSelect(idx, e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-slate-50/50 border border-slate-200 rounded-lg text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
                        >
                          <option value="">-- Free Text / Custom --</option>
                          {materialOptions.map((m: any) => (
                            <option key={m.id} value={m.id}>
                              {m.code} — {m.name}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-4 py-2">
                        <input
                          type="text"
                          required
                          value={it.description}
                          onChange={e => handleItemChange(idx, "description", e.target.value)}
                          placeholder="e.g. Portland Cement Type I (50kg bags), Structural Grade..."
                          className="w-full px-3 py-1.5 bg-slate-50/50 border border-slate-200 rounded-lg text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
                        />
                      </td>

                      <td className="px-4 py-2 text-center">
                        <input
                          type="number"
                          required
                          min="1"
                          step="any"
                          value={it.quantity}
                          onChange={e => handleItemChange(idx, "quantity", parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1.5 bg-slate-50/50 border border-slate-200 rounded-lg text-xs font-mono font-bold text-center focus:bg-white focus:border-indigo-600 focus:outline-none"
                        />
                      </td>

                      <td className="px-4 py-2 text-center">
                        <select
                          value={it.unit || "Pcs"}
                          onChange={e => handleItemChange(idx, "unit", e.target.value)}
                          className="w-full px-2 py-1.5 bg-slate-50/50 border border-slate-200 rounded-lg text-xs font-semibold text-center focus:bg-white focus:border-indigo-600 focus:outline-none"
                        >
                          {hasCustomUnit && <option value={it.unit}>{it.unit}</option>}
                          <option value="Pcs">Pcs</option>
                          <option value="MT">MT (Tons)</option>
                          <option value="Meters">Meters</option>
                          <option value="SqM">Sq.M</option>
                          <option value="CuM">Cu.M</option>
                          <option value="Hrs">Hours</option>
                          <option value="Lot">Lot</option>
                        </select>
                      </td>

                      <td className="px-4 py-2 text-center">
                        <div className="relative">
                          <input
                            type="number"
                            required
                            min="0"
                            step="any"
                            value={it.unitPrice}
                            onChange={e => handleItemChange(idx, "unitPrice", parseFloat(e.target.value) || 0)}
                            className="w-full px-2 py-1.5 bg-slate-50/50 border border-slate-200 rounded-lg text-xs font-mono font-bold text-center focus:bg-white focus:border-indigo-600 focus:outline-none"
                          />
                        </div>
                      </td>

                      <td className="px-4 py-2 text-end font-mono font-bold text-slate-800 tabular-nums">
                        SAR {Number(lineTotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      <td className="px-4 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          disabled={items.length <= 1}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg disabled:opacity-30 disabled:hover:text-slate-400 transition-colors cursor-pointer"
                          title="Delete Line"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 3: Commercial Terms, 15% VAT & Summary */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            3. Commercial Terms, Taxes & DOA Signoff
          </h4>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            <div className="lg:col-span-2 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Delivery Milestones & Special Terms
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Specify delivery timeline, test certificate requirements (SABIC/Aramco approved), payment terms (Net 30), or penalty clauses..."
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2.5">
                <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong>Mandatory DOA Gate:</strong> This Purchase Order draft will automatically enter <strong className="font-mono">DRAFT</strong> status. Physical site delivery and Accounts Payable match require executive authorization.
                </p>
              </div>
            </div>

            {/* Financial Summary Box */}
            <div className="bg-white border border-brand-border rounded-xl p-4 shadow-2xs space-y-2.5 text-xs">
              <div className="flex justify-between items-center text-slate-600">
                <span>BoQ Subtotal:</span>
                <span className="font-mono font-bold text-slate-800">
                  SAR {Number(subtotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-600">
                <span>Standard KSA VAT (15%):</span>
                <span className="font-mono font-bold text-slate-800">
                  SAR {Number(vat15).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="pt-2 border-t border-brand-border flex justify-between items-center text-sm font-bold text-brand-text-primary">
                <span>Grand Commitment Total:</span>
                <span className="font-mono font-bold text-brand-purple text-base tabular-nums">
                  SAR {Number(grandTotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex justify-end gap-3 pt-4 border-t border-brand-border">
          <ActionButton
            type="button"
            variant="outline"
            onClick={onDone}
          >
            Cancel
          </ActionButton>

          <ActionButton
            type="submit"
            variant="primary"
            loading={submitting}
            icon={Plus}
          >
            Create Purchase Order & Submit for Approval
          </ActionButton>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent C: Executive Approval Gate View
// ==========================================
function PoApprovalView({ id, currentRole, onDone }: any) {
  const [po, setPo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    axios.get(`/api/procurement/pos`).then(res => {
      const list = Array.isArray(res.data) ? res.data : [];
      const found = list.find((x: any) => x.id === id);
      setPo(found);
      setLoading(false);
    }).catch(err => {
      setFormError("Failed to load purchase order details.");
      setLoading(false);
    });
  }, [id]);

  const handleApprove = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "APPROVED" });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Purchase order approval failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    setFormError(null);
    setSubmitting(true);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "REJECTED" });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Purchase order rejection failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
        <span className="text-xs font-semibold text-slate-500">Loading Purchase Order dossier...</span>
      </div>
    );
  }

  if (!po) {
    return (
      <div className="w-full p-8">
        <EmptyState
          title="Purchase Order Not Found"
          description={`Purchase order identifier ${id} could not be located in the procurement ledger.`}
          icon={AlertTriangle}
          action={
            <ActionButton variant="outline" onClick={onDone}>
              Back to PO Directory
            </ActionButton>
          }
        />
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <ApprovalAuthorityBanner
        workflowKey="purchase_order"
        currentRole={currentRole}
      />
      {/* Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb items={[
            { label: "Logistics & Supply Chain" },
            { label: "Procurement & POs", href: "/procurement" },
            { label: po.code, href: `/procurement/pos/${id}` },
            { label: "Executive Approval Gate" }
          ]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ShieldCheck className="text-brand-purple shrink-0" size={26} />
            Executive Approval Gate: {po.code}
          </h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Authoritative DOA financial gate for commitments exceeding operational authorization limits
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            type="button"
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to PO Ledger
          </ActionButton>
        </div>
      </div>

      {/* Persistent Workflow Stepper: Step 2 Active */}
      <WorkflowStepper 
        steps={getPoWorkflowSteps(po.id, po.status, "approval")}
        title="Procurement Authorization Sequence"
      />

      {po.status === "APPROVED" && (
        <WorkflowPrerequisiteBanner
          stageTitle="Purchase Order Already Approved"
          message="This PO has already received executive approval. It is ready for formal supplier dispatch or physical warehouse intake."
          actionLabel="View Purchase Order Details"
          actionHref={`/procurement/pos/${po.id}`}
        />
      )}

      <FormError message={formError} />

      {/* 3-Section Review Card Layout */}
      <div className="w-full bg-slate-50/50 rounded-xl border border-brand-border p-6 shadow-xs space-y-6">
        {/* SECTION 1: PO Summary & Metadata */}
        <div className="border-b border-slate-200/60 pb-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            1. Purchase Order Identification & Allocation
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-white p-4 rounded-xl border border-slate-200 text-xs">
            <div>
              <span className="text-slate-400 block text-[11px] font-bold uppercase">PO Code</span>
              <span className="font-mono font-bold text-brand-purple text-sm">{po.code}</span>
            </div>

            <div>
              <span className="text-slate-400 block text-[11px] font-bold uppercase">Supplier / Vendor</span>
              <span className="font-bold text-slate-800">{po.supplierName || po.supplier}</span>
            </div>

            <div>
              <span className="text-slate-400 block text-[11px] font-bold uppercase">Charge to Project</span>
              <span className="font-bold text-slate-800">
                {po.project?.title || "Operational General Overhead"}
              </span>
            </div>

            <div>
              <span className="text-slate-400 block text-[11px] font-bold uppercase">Current Status</span>
              <StatusBadge status={po.status?.replace(/_/g, " ") || "DRAFT"} variant="warning" />
            </div>
          </div>
        </div>

        {/* SECTION 2: Itemized Line Breakdown */}
        <div className="border-b border-slate-200/60 pb-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            2. Itemized BoQ Line Items & Rates
          </h4>
          <div className="overflow-x-auto bg-white rounded-xl border border-slate-200">
            <table className="w-full text-start text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Line Description</th>
                  <th className="px-4 py-2.5 text-center">Ordered Qty</th>
                  <th className="px-4 py-2.5 text-center">Unit Price (SAR)</th>
                  <th className="px-4 py-2.5 text-end">Line Total (SAR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {po.items?.map((item: any) => (
                  <tr key={item.id} className="hover:bg-slate-50/50">
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{item.description}</td>
                    <td className="px-4 py-2.5 text-center font-mono font-bold text-slate-700">{item.quantity}</td>
                    <td className="px-4 py-2.5 text-center font-mono font-bold text-slate-700 tabular-nums">
                      SAR {Number(item.unitPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono font-bold text-brand-text-primary tabular-nums">
                      SAR {Number(item.quantity * item.unitPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 3: DOA Delegation of Authority Signoff */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            3. Delegation of Authority (DOA) Verification & Executive Signoff
          </h4>

          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs text-slate-500 font-medium">Total Financial Commitment:</span>
                <div className="text-2xl font-bold font-mono text-brand-purple tabular-nums mt-0.5">
                  SAR {Number(po.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Budget allocation reviewed under company Delegation of Authority manual.
                </p>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 max-w-sm">
                <div className="flex items-center gap-1.5 font-bold">
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                  DOA Authorization Clearance
                </div>
                <p className="text-[11px] text-emerald-800 mt-0.5">
                  Sign-off is logged into the permanent SOCPA audit trail under executive role: <strong>{currentRole}</strong>.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <ActionButton
                type="button"
                variant="danger"
                loading={submitting}
                onClick={handleReject}
              >
                Reject Order
              </ActionButton>

              <ActionButton
                type="button"
                variant="primary"
                loading={submitting}
                icon={Check}
                onClick={handleApprove}
              >
                Approve Purchase Order
              </ActionButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// Subcomponent D: Goods Received Note (GRN) Intake View
// ==========================================
function LogGrnView({ id, onDone }: any) {
  const [materials, setMaterials] = useState<any[]>([]);
  const [materialMapping, setMaterialMapping] = useState<Record<string, string>>({});
  const [po, setPo] = useState<any>(null);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [receiptCode] = useState(() => `GRN-${crypto.randomUUID()}`);
  const [grnQuantities, setGrnQuantities] = useState<Record<string, number>>({});
  const [warehouseLocation, setWarehouseLocation] = useState("Yanbu Central Stores");
  const [waybillRef, setWaybillRef] = useState("");
  const [receiverName, setReceiverName] = useState("Storekeeper / Site Materials Officer");
  const [inspectionPassed, setInspectionPassed] = useState(true);
  const [remarks, setRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      axios.get(`/api/procurement/pos/${id}`),
      axios.get(`/api/inventory/warehouses`),
      loadOptions("/api/procurement/material-options").then(items=>({data:items})),
    ]).then(([res, whRes, matRes]) => {
      setMaterials(matRes.data);
      const found = res.data;
      setPo(found);
      const whList = (Array.isArray(whRes.data) ? whRes.data : []).filter((warehouse: any) => warehouse.isActive);
      setWarehouses(whList);
      if (whList.length > 0) {
        setWarehouseId(whList[0].id);
        setWarehouseLocation(whList[0].name || whList[0].code);
      }
      const qtys: Record<string, number> = {};
      if (found && found.items) {
        found.items.forEach((item: any) => {
          const remaining = Math.max(0, item.quantity - (item.receivedQuantity || 0));
          qtys[item.id] = remaining; // default to remaining balance
        });
      }
      setGrnQuantities(qtys);
      setLoading(false);
    }).catch(() => {
      setFormError("Failed to fetch Purchase Order details for GRN.");
      setLoading(false);
    });
  }, [id]);

  const handleQtyChange = (itemId: string, val: number, maxQty: number) => {
    const clamped = Math.max(0, Math.min(val, maxQty));
    setGrnQuantities(prev => ({
      ...prev,
      [itemId]: clamped
    }));
  };

  const handleSubmitGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const itemsPayload = Object.entries(grnQuantities).map(([itemId, receivedQty]) => ({
      itemId,
      receivedQuantity: receivedQty, materialId: materialMapping[itemId] || undefined
    }));

    const totalReceivingNow = itemsPayload.reduce((sum, it) => sum + (it.receivedQuantity || 0), 0);
    if (totalReceivingNow <= 0) {
      setFormError("At least one line item must have a quantity received greater than zero.");
      return;
    }

    setSubmitting(true);
    try {
      await axios.post(`/api/procurement/pos/${id}/grn`, {
        code: receiptCode,
        receivedBy: receiverName,
        warehouseId: warehouseId || undefined,
        warehouseLocation,
        deliveryNote: waybillRef,
        notes: remarks,
        inspectionPassed,
        items: itemsPayload
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to log Goods Received Note.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
        <span className="text-xs font-semibold text-slate-500">Loading Purchase Order for physical intake...</span>
      </div>
    );
  }

  if (!po) {
    return (
      <div className="w-full p-8">
        <EmptyState
          title="Purchase Order Not Found"
          description={`Purchase order identifier ${id} could not be located in the system.`}
          icon={AlertTriangle}
          action={
            <ActionButton variant="outline" onClick={onDone}>
              Back to PO Directory
            </ActionButton>
          }
        />
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb items={[
            { label: "Logistics & Supply Chain" },
            { label: "Procurement & POs", href: "/procurement" },
            { label: po.code, href: `/procurement/pos/${id}` },
            { label: "Goods Received Note (GRN)" }
          ]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ClipboardCheck className="text-brand-purple shrink-0" size={26} />
            Goods Received Note (GRN): {po.code}
          </h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Physical site verification, delivery manifest registration, and 3-way match intake reconciliation
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            type="button"
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to PO Ledger
          </ActionButton>
        </div>
      </div>

      {/* Persistent Workflow Stepper: Step 4 Active */}
      <WorkflowStepper 
        steps={getPoWorkflowSteps(po.id, po.status, "grn")}
        title="Procurement Authorization Sequence"
      />

      {po.status !== "ORDERED" && po.status !== "GRN_PENDING" && po.status !== "FULLY_RECEIVED" && (
        <WorkflowPrerequisiteBanner
          stageTitle="PO Pending Supplier Dispatch"
          message={`This Purchase Order is currently in ${po.status} status. Formal supplier dispatch typically precedes goods delivery, but warehouse intake line verification remains open.`}
          actionLabel="View Purchase Order Details"
          actionHref={`/procurement/pos/${po.id}`}
        />
      )}

      <FormError message={formError} />

      {/* 3-Section Warehouse Intake Layout */}
      <form onSubmit={handleSubmitGrn} className="w-full bg-slate-50/50 rounded-xl border border-brand-border p-6 shadow-xs space-y-6">
        {/* SECTION 1: Delivery Intake Manifest */}
        <div className="border-b border-slate-200/60 pb-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            1. Delivery Intake Manifest
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">PO Reference Code</label>
              <div className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-brand-purple">
                {po.code}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Delivering Supplier</label>
              <div className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 truncate">
                {po.supplierName || po.supplier}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Receiving Target Warehouse *</label>
              {warehouses.length > 0 ? (
                <select
                  value={warehouseId}
                  onChange={e => {
                    const selectedId = e.target.value;
                    setWarehouseId(selectedId);
                    const wh = warehouses.find((w: any) => w.id === selectedId);
                    if (wh) setWarehouseLocation(wh.name || wh.code);
                  }}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                >
                  {warehouses.map((w: any) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              ) : (
                <p role="alert" className="text-sm text-amber-800">{po.deliveryMode === "DIRECT_SITE" ? "Direct to site: central stock is not updated." : "Create an active warehouse in Materials before receiving stock."}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Waybill / Note Ref</label>
              <input
                type="text"
                placeholder="e.g. WB-99412-KSA"
                value={waybillRef}
                onChange={e => setWaybillRef(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* SECTION 2: Physical Quantity Verification Table */}
        <div className="border-b border-slate-200/60 pb-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple">
              2. Physical Quantity Verification &amp; Landed Cost Preview
            </h4>
            {Number(po.landedCostSummary?.totalAllocatedCharges || 0) > 0 && (
              <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded">
                Approved Landed Charges Capitalized: SAR{" "}
                {Number(po.landedCostSummary.totalAllocatedCharges).toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            )}
          </div>
          <div className="overflow-x-auto bg-white rounded-xl border border-slate-200">
            <table className="w-full text-start text-xs whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Item Description</th>
                  <th className="px-4 py-2.5 text-center">Ordered Qty</th>
                  <th className="px-4 py-2.5 text-center">Previously Received</th>
                  <th className="px-4 py-2.5 text-center">Remaining Balance</th>
                  <th className="px-4 py-2.5 text-end">PO Unit Price</th>
                  <th className="px-4 py-2.5 text-end">Est. Landed Unit Cost</th>
                  <th className="px-4 py-2.5 w-36 text-center">Received Now (This GRN) *</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {po.items?.map((item: any) => {
                  const remaining = Math.max(0, item.quantity - (item.receivedQuantity || 0));
                  const unitPriceNum = typeof item.unitPrice === "number" ? item.unitPrice : null;
                  const landedUnitNum = typeof item.landedUnitCost === "number" ? item.landedUnitCost : unitPriceNum;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-3 font-semibold text-slate-800">{item.description}
                      {po.deliveryMode !== "DIRECT_SITE" && !item.materialId && <select aria-label={`Material SKU for ${item.description}`} value={materialMapping[item.id] || ""} onChange={e => setMaterialMapping(prev => ({...prev,[item.id]:e.target.value}))} className="block border rounded p-2 mt-2">
                        <option value="">Select the received SKU (if no exact match exists)</option>
                        {materials.map(material => <option key={material.id} value={material.id}>{material.code} — {material.name} ({material.unit})</option>)}
                      </select>}</td>
                      <td className="px-4 py-3 text-center font-mono text-slate-600">{item.quantity}</td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-brand-purple">
                        {item.receivedQuantity || 0}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-slate-700">
                        {remaining}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-slate-600 tabular-nums">
                        {unitPriceNum === null ? "Restricted" : `SAR ${unitPriceNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </td>
                      <td className="px-4 py-3 text-end font-mono font-bold text-emerald-700 tabular-nums">
                        {landedUnitNum === null ? "Restricted" : `SAR ${landedUnitNum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <input
                          type="number"
                          required
                          min="0"
                          max={remaining}
                          step="any"
                          value={grnQuantities[item.id] ?? remaining}
                          onChange={e => handleQtyChange(item.id, parseFloat(e.target.value) || 0, remaining)}
                          className="w-28 px-2.5 py-1.5 text-center font-mono font-bold text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-indigo-600 focus:outline-none"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 3: Inspection Acceptance & Signoff */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
            3. Physical Inspection Acceptance & Warehouse Signoff
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Receiving Storekeeper / Inspector Name
              </label>
              <input
                type="text"
                value={receiverName}
                onChange={e => setReceiverName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Physical Condition Remarks & Observations
              </label>
              <input
                type="text"
                placeholder="e.g. Mill test certificates verified, bundle strapping intact, zero damage."
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2 pt-2 bg-white p-3.5 rounded-xl border border-slate-200 flex items-center gap-3">
              <input
                type="checkbox"
                id="inspPass"
                checked={inspectionPassed}
                onChange={e => setInspectionPassed(e.target.checked)}
                className="w-4 h-4 text-brand-purple rounded border-slate-300 focus:ring-brand-purple"
              />
              <label htmlFor="inspPass" className="text-xs font-semibold text-slate-800 cursor-pointer">
                Confirm physical quality check: material matches specifications, correct heat numbers, and zero transit defects
              </label>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex justify-end gap-3 pt-4 border-t border-brand-border">
          <ActionButton
            type="button"
            variant="outline"
            onClick={onDone}
          >
            Cancel
          </ActionButton>

          <ActionButton
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={po.deliveryMode !== "DIRECT_SITE" && !warehouseId}
            icon={Check}
          >
            Generate Goods Received Note (GRN)
          </ActionButton>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent E: PO Details View & 3-Way Match AP Workspace
// ==========================================
function PoDetailsView({ id, projects, isCostMasked, onDone }: any) {
  const [po, setPo] = useState<any>(null);
  const [poVendorBills, setPoVendorBills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const detailRole = sessionRoleValue() || "Viewer";
  const canApproveOverride = hasPermission(detailRole, "finance", "approve");
  const canEditBill = hasPermission(detailRole, "finance", "edit") || canApproveOverride;
  const canCreateCharge = hasPermission(detailRole, "procurement", "create") || hasPermission(detailRole, "procurement", "edit");
  const canApproveCharge = hasPermission(detailRole, "procurement", "approve");
  const [discrepancyActionBusyId, setDiscrepancyActionBusyId] = useState<string | null>(null);
  const [discrepancyActionNotice, setDiscrepancyActionNotice] = useState<string | null>(null);

  // Landed-Cost Charge State (PO charges + late GRN charges)
  const [chargeTarget, setChargeTarget] = useState<string>("PO");
  const [chargeType, setChargeType] = useState<string>("FREIGHT");
  const [chargeBasis, setChargeBasis] = useState<string>("VALUE");
  const [chargeAmount, setChargeAmount] = useState<string>("");
  const [chargeVatAmount, setChargeVatAmount] = useState<string>("0");
  const [chargeInvoiceRef, setChargeInvoiceRef] = useState<string>("");
  const [chargeDescription, setChargeDescription] = useState<string>("");
  const [chargeBusy, setChargeBusy] = useState<boolean>(false);
  const [chargeNotice, setChargeNotice] = useState<string | null>(null);

  // 3-Way Matching State
  const [invoiceNumber, setInvoiceNumber] = useState<string>("");
  const [lineOverrides, setLineOverrides] = useState<Record<string, { quantity: number; unitPrice: number }>>({});
  const [verifying, setVerifying] = useState(false);
  const [approving, setApproving] = useState(false);
  const [matchResult, setMatchResult] = useState<any>(null);
  const [approvalSuccess, setApprovalSuccess] = useState<any>(null);

  const alreadyBilledByPoItem = useMemo(() => {
    const map: Record<string, number> = {};
    for (const bill of poVendorBills) {
      if (bill.status !== "APPROVED" && bill.status !== "PAID") continue;
      for (const bi of bill.billItems || []) {
        if (!bi.poItemId) continue;
        map[bi.poItemId] = (map[bi.poItemId] || 0) + Number(bi.quantityBilled || 0);
      }
    }
    return map;
  }, [poVendorBills]);

  const fetchPo = async () => {
    try {
      const [poRes, billsRes] = await Promise.all([
        axios.get(`/api/procurement/pos/${id}`),
        axios.get(`/api/procurement/vendor-bills`).catch(() => ({ data: [] })),
      ]);
      const found = poRes.data;
      const allBills = Array.isArray(billsRes.data) ? billsRes.data : [];
      const relatedBills = allBills.filter((b: any) => b.poId === id);
      setPoVendorBills(relatedBills);
      setPo(found);
      if (found) {
        if (!invoiceNumber) {
          const suffix = (found.code || "").replace(/[^0-9]/g, "").slice(-4) || "001";
          setInvoiceNumber(`VINV-2026-${suffix}`);
        }
        const billedMap: Record<string, number> = {};
        for (const bill of relatedBills) {
          if (bill.status !== "APPROVED" && bill.status !== "PAID") continue;
          for (const bi of bill.billItems || []) {
            if (!bi.poItemId) continue;
            billedMap[bi.poItemId] = (billedMap[bi.poItemId] || 0) + Number(bi.quantityBilled || 0);
          }
        }
        const initialOverrides: Record<string, { quantity: number; unitPrice: number }> = {};
        (found.items || []).forEach((item: any) => {
          const received = Number(item.receivedQuantity || 0);
          const alreadyBilled = billedMap[item.id] || 0;
          const remainingUnbilledAccepted = Math.max(0, Number((received - alreadyBilled).toFixed(4)));
          initialOverrides[item.id] = {
            quantity: remainingUnbilledAccepted,
            unitPrice: item.unitPrice
          };
        });
        setLineOverrides(initialOverrides);
      }
    } catch (err: any) {
      console.warn("Failed to fetch PO details:", err);
      setFormError("Failed to fetch Purchase Order details.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPo();
  }, [id]);

  const handleDownloadPdf = async () => {
    if (!po?.id) return;
    setFormError(null);
    try {
      const resourcePath = `/api/procurement/pos/${po.id}/pdf`;
      const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
      const scopedToken = tokenRes.data.downloadToken;
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank", "noopener,noreferrer");
    } catch (e: any) {
      setFormError(e?.response?.data?.error || "Failed to generate secure purchase order PDF link.");
    }
  };

  const handleDispatchOrder = async () => {
    setFormError(null);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "ORDERED" });
      await fetchPo();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to dispatch PO to vendor.");
    }
  };

  const handleLineChange = (itemId: string, field: "quantity" | "unitPrice", val: number) => {
    setLineOverrides(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: val
      }
    }));
    setMatchResult(null);
  };

  const buildInvoiceItemsPayload = () => {
    return (po.items || []).map((it: any) => {
      const override = lineOverrides[it.id] || { quantity: it.receivedQuantity || it.quantity, unitPrice: it.unitPrice };
      return {
        poItemId: it.id,
        description: it.description,
        quantity: Number(override.quantity),
        quantityBilled: Number(override.quantity),
        unitPrice: Number(override.unitPrice)
      };
    });
  };

  const handleVerifyMatch = async () => {
    setFormError(null);
    setApprovalSuccess(null);
    setVerifying(true);
    try {
      const payload = { items: buildInvoiceItemsPayload() };
      const res = await axios.post(`/api/procurement/pos/${id}/verify-3way-match`, payload);
      setMatchResult(res.data);
    } catch (err: any) {
      const errData = err.response?.data;
      setMatchResult(errData || { passed: false, error: "Failed to evaluate 3-way match" });
    } finally {
      setVerifying(false);
    }
  };

  const handleApproveInvoice = async () => {
    setFormError(null);
    setApproving(true);
    try {
      const payload = {
        invoiceNumber: invoiceNumber.trim() || `VINV-${Date.now().toString().slice(-6)}`,
        items: buildInvoiceItemsPayload()
      };
      const res = await axios.post(`/api/procurement/pos/${id}/vendor-invoices/approve`, payload);
      setApprovalSuccess(res.data);
      setMatchResult({ passed: true });
      await fetchPo();
    } catch (err: any) {
      const errData = err.response?.data;
      setMatchResult(errData || { passed: false, error: err.response?.data?.error || "Failed to approve vendor invoice." });
    } finally {
      setApproving(false);
    }
  };

  const handleAddLandedCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setChargeNotice(null);
    const amountNum = Number(chargeAmount);
    const vatNum = Number(chargeVatAmount || 0);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setFormError("Charge amount must be a positive number.");
      return;
    }
    setChargeBusy(true);
    try {
      const payload = {
        chargeType,
        allocationBasis: chargeBasis,
        amount: amountNum,
        vatAmount: Number.isFinite(vatNum) && vatNum >= 0 ? vatNum : 0,
        invoiceRef: chargeInvoiceRef.trim() || undefined,
        description: chargeDescription.trim() || undefined,
      };
      if (chargeTarget === "PO") {
        await axios.post(`/api/procurement/pos/${id}/charges`, payload);
        setChargeNotice("PO landed-cost charge submitted for independent approval.");
      } else {
        await axios.post(`/api/procurement/grns/${chargeTarget}/charges`, payload);
        setChargeNotice("Late GRN landed-cost charge submitted for independent approval.");
      }
      setChargeAmount("");
      setChargeVatAmount("0");
      setChargeInvoiceRef("");
      setChargeDescription("");
      await fetchPo();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add landed-cost charge.");
    } finally {
      setChargeBusy(false);
    }
  };

  const handleChargeDecision = async (
    scope: "PO" | "GRN",
    parentId: string,
    chargeId: string,
    decision: "APPROVE" | "REJECT"
  ) => {
    setFormError(null);
    setChargeNotice(null);
    setChargeBusy(true);
    try {
      if (scope === "PO") {
        await axios.post(`/api/procurement/pos/${parentId}/charges/${chargeId}/approve`, { decision });
      } else {
        await axios.post(
          `/api/procurement/grns/${parentId}/charges/${chargeId}/approve`,
          { decision },
          { headers: { "Idempotency-Key": `grn-charge-${chargeId}-${decision}-${crypto.randomUUID()}` } }
        );
      }
      setChargeNotice(`Landed-cost charge ${decision === "APPROVE" ? "approved" : "rejected"}.`);
      await fetchPo();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to process landed-cost charge decision.");
    } finally {
      setChargeBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
        <span className="text-xs font-semibold text-slate-500">Loading Purchase Order details...</span>
      </div>
    );
  }

  if (!po) {
    return (
      <div className="w-full p-8">
        <EmptyState
          title="Purchase Order Not Found"
          description={`Purchase order identifier ${id} could not be located in the ledger.`}
          icon={AlertTriangle}
          action={
            <ActionButton variant="outline" onClick={onDone}>
              Back to PO Directory
            </ActionButton>
          }
        />
      </div>
    );
  }

  const activeStep = po.status === "DRAFT" ? "draft" :
    po.status === "PENDING_APPROVAL" ? "approval" :
    po.status === "APPROVED" ? "dispatch" :
    po.status === "ORDERED" ? "dispatch" :
    (po.status === "GRN_PENDING" || po.status === "PARTIALLY_RECEIVED") ? "grn" : "matching";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header Bar */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb items={[
            { label: "Logistics & Supply Chain" },
            { label: "Procurement & POs", href: "/procurement" },
            { label: `Dossier: ${po.code}` }
          ]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ShoppingBag className="text-brand-purple shrink-0" size={26} />
            Purchase Order Dossier: {po.code}
          </h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Created on {formatSafe(po.createdAt, "yyyy-MM-dd HH:mm")} • Complete 3-way match AP cross-verification
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ActionButton
            type="button"
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to Directory
          </ActionButton>

          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary text-xs font-bold rounded-lg transition-colors shadow-2xs cursor-pointer"
          >
            <Download size={14} className="text-brand-purple" /> Download Official PDF
          </button>

          <Link
            to={`/procurement/pos/${po.id}/approval`}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary text-xs font-bold rounded-lg transition-colors shadow-2xs"
          >
            <ShieldCheck size={14} className="text-brand-purple" /> Executive Review
          </Link>

          {po.status === "APPROVED" && (
            <button
              onClick={handleDispatchOrder}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shadow-xs cursor-pointer"
            >
              <Truck size={14} /> Dispatch to Supplier
            </button>
          )}

          <Link
            to={`/procurement/pos/${po.id}/grn`}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-brand-purple hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors shadow-xs"
          >
            <ClipboardCheck size={14} /> Log Goods Receipt (GRN)
          </Link>
        </div>
      </div>

      {/* Persistent Workflow Stepper */}
      <WorkflowStepper 
        steps={getPoWorkflowSteps(po.id, po.status, activeStep)}
        title="Procurement Authorization Sequence"
      />

      <FormError message={formError} />

      {/* PO Overview Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Supplier Entity</span>
          <div className="font-bold text-slate-800 text-sm mt-1">{po.supplierName || po.supplier}</div>
          <p className="text-[11px] text-slate-400 mt-0.5">Approved vendor partner</p>
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Project Allocation</span>
          <div className="font-bold text-slate-800 text-sm mt-1">
            {po.project?.title ? `${po.project.code || 'PRJ'} • ${po.project.title}` : "General Operational Overhead"}
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">Chargeable cost center</p>
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Fulfillment Status</span>
          <div className="font-bold text-brand-purple text-sm mt-1">
            {(po.status === "FULLY_RECEIVED" || po.status === "DELIVERED")
              ? "100% Fully Received"
              : (po.status === "GRN_PENDING" || po.status === "PARTIALLY_RECEIVED")
                ? "Partial GRN Intake"
                : "Awaiting Warehouse Intake"}
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">{po.items?.length || 0} line items registered</p>
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Committed Landed Total</span>
          <div className="font-mono font-bold text-brand-purple text-lg mt-0.5 tabular-nums">
            {isCostMasked ? (
              <span>SAR [RESTRICTED]</span>
            ) : (
              `SAR ${Number(po.landedCostSummary?.totalLandedAmount ?? po.totalAmount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            )}
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {isCostMasked
              ? "Goods + approved landed charges"
              : `Goods SAR ${Number(po.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} + Charges SAR ${Number(po.landedCostSummary?.totalAllocatedCharges || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
        </div>
      </div>

      {/* Standardized PO Line Items Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-brand-border flex items-center justify-between">
          <h3 className="font-bold text-xs uppercase tracking-wider text-brand-text-primary">
            Itemized Purchase Order Lines &amp; Landed Unit Cost
          </h3>
          <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded">
            {po.items?.length || 0} Items
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[11px] border-b border-brand-border">
              <tr>
                <th className="px-5 py-3">Item Description</th>
                <th className="px-5 py-3 text-center">Ordered Qty</th>
                <th className="px-5 py-3 text-center">Received Qty</th>
                <th className="px-5 py-3 text-end">Unit Price (SAR)</th>
                <th className="px-5 py-3 text-end">Landed Charges / Unit</th>
                <th className="px-5 py-3 text-end">Landed Unit Cost (SAR)</th>
                <th className="px-5 py-3 text-end">Landed Total (SAR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.items?.map((item: any) => (
                <tr key={item.id} className="hover:bg-slate-50/50">
                  <td className="px-5 py-3 font-semibold text-slate-800">{item.description}</td>
                  <td className="px-5 py-3 text-center font-mono font-bold text-slate-700">{item.quantity}</td>
                  <td className="px-5 py-3 text-center font-mono font-bold text-brand-purple">
                    {item.receivedQuantity || 0}
                  </td>
                  <td className="px-5 py-3 text-end font-mono text-slate-700 tabular-nums">
                    {isCostMasked ? "SAR •.••" : `SAR ${Number(item.unitPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="px-5 py-3 text-end font-mono text-amber-700 tabular-nums">
                    {isCostMasked ? "SAR •.••" : `SAR ${Number(item.allocatedChargesPerUnit || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="px-5 py-3 text-end font-mono font-bold text-emerald-700 tabular-nums">
                    {isCostMasked ? "SAR •.••" : `SAR ${Number(item.landedUnitCost ?? item.unitPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="px-5 py-3 text-end font-mono font-bold text-slate-900 tabular-nums">
                    {isCostMasked ? "SAR •.••" : `SAR ${Number(item.totalLandedValue ?? item.quantity * item.unitPrice ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Landed Cost Charges & Late GRN Adjustments Panel */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-3">
          <div>
            <h3 className="font-bold text-sm text-brand-text-primary">
              Landed Cost Charges (Freight, Customs, Insurance &amp; Late GRN Invoices)
            </h3>
            <p className="text-xs text-brand-text-secondary leading-relaxed">
              Approved PO charges capitalize into Inventory WAC upon GRN receipt (WEIGHT basis requires positive weight in kg on every receiving line). Late GRN charges split by measuring outbound ISSUE/DELIVERY movements of that SKU in that warehouse since the GRN date (capped at the received quantity): only the unsold share of that receipt is capitalized into Inventory (1300) and spread over current warehouse on-hand WAC, while the sold share is expensed to COGS (5010). Accrued charges (2025) clear to AP (2010) when linked to a Vendor Bill.
            </p>
          </div>
          {chargeNotice && (
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded">
              {chargeNotice}
            </span>
          )}
        </div>

        {canCreateCharge && (
          <form onSubmit={handleAddLandedCharge} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Apply To</label>
              <select
                value={chargeTarget}
                onChange={(e) => setChargeTarget(e.target.value)}
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
              >
                <option value="PO">PO (Pre-Receipt)</option>
                {(po.grns || []).map((grn: any) => (
                  <option key={grn.id} value={grn.id}>
                    Late GRN: {grn.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Charge Type</label>
              <select
                value={chargeType}
                onChange={(e) => setChargeType(e.target.value)}
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
              >
                <option value="FREIGHT">Freight</option>
                <option value="CUSTOMS">Customs</option>
                <option value="INSURANCE">Insurance</option>
                <option value="HANDLING">Handling</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Allocation Basis</label>
              <select
                value={chargeBasis}
                onChange={(e) => setChargeBasis(e.target.value)}
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
              >
                <option value="VALUE">By Value</option>
                <option value="QUANTITY">By Quantity</option>
                <option value="WEIGHT">By Weight (kg)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Amount Ex-VAT (SAR)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={chargeAmount}
                onChange={(e) => setChargeAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">VAT Amount (SAR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={chargeVatAmount}
                onChange={(e) => setChargeVatAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Invoice Ref (Optional)</label>
              <input
                type="text"
                value={chargeInvoiceRef}
                onChange={(e) => setChargeInvoiceRef(e.target.value)}
                placeholder="FRT-INV-001"
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={chargeBusy}
                className="w-full px-3 py-2 bg-brand-purple hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {chargeBusy ? "Saving..." : "Add Charge"}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[11px] border-b border-brand-border">
              <tr>
                <th className="px-4 py-2.5">Scope</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Basis</th>
                <th className="px-4 py-2.5 text-end">Amount (Ex-VAT)</th>
                <th className="px-4 py-2.5 text-end">VAT (1050)</th>
                <th className="px-4 py-2.5">Invoice / Posting</th>
                <th className="px-4 py-2.5 text-center">Status</th>
                <th className="px-4 py-2.5 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(po.charges || []).map((c: any) => (
                <tr key={c.id} className="hover:bg-slate-50/50">
                  <td className="px-4 py-2.5 font-mono font-bold text-slate-700">PO Charge</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{c.chargeType}</td>
                  <td className="px-4 py-2.5 text-slate-600">{c.allocationBasis}</td>
                  <td className="px-4 py-2.5 text-end font-mono font-bold text-slate-800 tabular-nums">
                    {isCostMasked ? "Restricted" : `SAR ${Number(c.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="px-4 py-2.5 text-end font-mono text-slate-600 tabular-nums">
                    {isCostMasked ? "Restricted" : `SAR ${Number(c.vatAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">
                    {c.invoiceRef ? `AP 2010 (${c.invoiceRef})` : "Accrued 2025"}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-100 text-slate-700">
                      {c.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    {c.status === "PENDING_APPROVAL" && canApproveCharge && (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={chargeBusy}
                          onClick={() => handleChargeDecision("PO", po.id, c.id, "APPROVE")}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={chargeBusy}
                          onClick={() => handleChargeDecision("PO", po.id, c.id, "REJECT")}
                          className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold rounded cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {(po.grns || []).flatMap((grn: any) =>
                (grn.charges || []).map((gc: any) => (
                  <tr key={gc.id} className="hover:bg-slate-50/50 bg-amber-50/20">
                    <td className="px-4 py-2.5 font-mono font-bold text-amber-800">GRN {grn.code}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{gc.chargeType}</td>
                    <td className="px-4 py-2.5 text-slate-600">{gc.allocationBasis}</td>
                    <td className="px-4 py-2.5 text-end font-mono font-bold text-slate-800 tabular-nums">
                      {isCostMasked ? "Restricted" : `SAR ${Number(gc.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono text-slate-600 tabular-nums">
                      {isCostMasked ? "Restricted" : `SAR ${Number(gc.vatAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {gc.status === "APPLIED" && !isCostMasked
                        ? `Inv ${Number(gc.capitalizedAmount || 0).toFixed(2)} / COGS ${Number(gc.expensedCogsAmount || 0).toFixed(2)}`
                        : gc.invoiceRef
                          ? `AP 2010 (${gc.invoiceRef})`
                          : "Accrued 2025"}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800">
                        {gc.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      {gc.status === "PENDING_APPROVAL" && canApproveCharge && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={chargeBusy}
                            onClick={() => handleChargeDecision("GRN", grn.id, gc.id, "APPROVE")}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded cursor-pointer"
                          >
                            Approve &amp; Adjust
                          </button>
                          <button
                            type="button"
                            disabled={chargeBusy}
                            onClick={() => handleChargeDecision("GRN", grn.id, gc.id, "REJECT")}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold rounded cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
              {(po.charges || []).length === 0 && (po.grns || []).every((g: any) => !(g.charges || []).length) && (
                <tr>
                  <td colSpan={8} className="px-4 py-4 text-center text-slate-400">
                    No landed-cost charges recorded on this Purchase Order or its Goods Receipts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {(po.grns || []).length > 0 && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Recorded GRNs &amp; Line-Level Landed Cost
            </h4>
            <div className="space-y-2">
              {(po.grns || []).map((grn: any) => (
                <div key={grn.id} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="font-mono font-bold text-xs text-brand-purple">{grn.code}</span>
                    <span className="text-[11px] font-mono text-slate-600">
                      {isCostMasked
                        ? "Landed values restricted"
                        : `Goods SAR ${Number(grn.totalGoodsValue || 0).toFixed(2)} • Landed Charges SAR ${Number(grn.totalChargesValue || 0).toFixed(2)}`}
                    </span>
                  </div>
                  {(grn.items || []).length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {grn.items.map((gi: any) => (
                        <div key={gi.id} className="bg-white rounded border border-slate-200 px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-700 truncate">
                            {gi.poItem?.description || gi.material?.name || gi.poItemId} (Qty {gi.receivedQuantity})
                          </span>
                          <span className="font-mono font-bold text-emerald-700 shrink-0">
                            {isCostMasked
                              ? "SAR •.••"
                              : `Landed SAR ${Number(gi.landedUnitCost || 0).toFixed(2)}/u`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Enterprise 3-Way Matching & Vendor Invoice Approval Section */}
      <div className="bg-slate-50/70 rounded-xl border border-brand-border p-6 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-border pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-center text-brand-purple">
              <Receipt size={20} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
                Step 5: 3-Way Matching & Vendor Invoice Approval
                <span className="px-2 py-0.5 rounded text-[11px] font-bold font-mono bg-blue-100 text-blue-800 border border-blue-200">
                  0% Price / 0% Over-GRN Qty Tolerance - SOCPA Standard
                </span>
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Automated cross-reconciliation of Purchase Order, Goods Received Notes (GRN), and Vendor Invoices prior to Accounts Payable GL posting
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-brand-text-secondary whitespace-nowrap">Vendor Invoice #:</label>
            <input
              type="text"
              value={invoiceNumber}
              onChange={e => setInvoiceNumber(e.target.value)}
              placeholder="e.g. VINV-2026-001"
              className="px-3 py-1.5 border border-brand-border bg-white rounded-lg text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        {/* 3-Way Reconciliation Comparison Grid */}
        <div className="overflow-x-auto bg-white rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs">
            <thead>
              <tr className="bg-slate-100/70 text-brand-text-secondary font-bold uppercase text-[11px] border-b border-brand-border">
                <th className="p-3">Line Description</th>
                <th className="p-3 text-center">1. PO Ordered Qty</th>
                <th className="p-3 text-center">2. GRN Received Qty</th>
                <th className="p-3 text-center">3. Vendor Invoice Qty</th>
                <th className="p-3 text-center">PO Price (SAR)</th>
                <th className="p-3 text-center">Invoice Price (SAR)</th>
                <th className="p-3 text-center">Tolerance Variances</th>
                <th className="p-3 text-end">Invoice Line Total (SAR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.items?.map((item: any) => {
                const grnQty = Number(item.receivedQuantity || 0);
                const alreadyBilled = alreadyBilledByPoItem[item.id] || 0;
                const remainingAllowed = Math.max(0, Number((grnQty - alreadyBilled).toFixed(4)));
                const override = lineOverrides[item.id] || { quantity: remainingAllowed, unitPrice: item.unitPrice };
                const priceIncrease = Number(override.unitPrice) - Number(item.unitPrice);
                const priceVariance = item.unitPrice > 0 ? (priceIncrease / item.unitPrice) : (priceIncrease > 0 ? 1 : 0);

                const invQty = Number(override.quantity);
                const qtyExcess = invQty - remainingAllowed;
                const qtyVariance = remainingAllowed > 0 ? (qtyExcess / remainingAllowed) : (invQty > 0 ? 1 : 0);

                const priceExceeded = priceIncrease > 0.001 && priceVariance > 0.0001;
                const qtyExceeded = grnQty <= 0 ? invQty > 0.001 : invQty > remainingAllowed + 0.001;

                return (
                  <tr key={item.id} className="hover:bg-slate-50/50">
                    <td className="p-3 font-semibold text-slate-800">{item.description}</td>
                    <td className="p-3 text-center font-mono text-slate-600">{item.quantity}</td>
                    <td className="p-3 text-center font-mono font-bold text-brand-purple bg-indigo-50/30">
                      {item.receivedQuantity || 0}
                    </td>
                    <td className="p-3 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={override.quantity}
                        onChange={e => handleLineChange(item.id, "quantity", parseFloat(e.target.value) || 0)}
                        className={`w-20 px-2 py-1 text-center font-mono text-xs border rounded-lg focus:outline-none ${
                          qtyExceeded ? "border-red-400 bg-red-50 text-red-700 font-bold" : "border-brand-border bg-white"
                        }`}
                      />
                    </td>
                    <td className="p-3 text-center font-mono text-slate-600 tabular-nums">
                      {isCostMasked ? "SAR •.••" : `SAR ${Number(item.unitPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                    <td className="p-3 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={override.unitPrice}
                        onChange={e => handleLineChange(item.id, "unitPrice", parseFloat(e.target.value) || 0)}
                        className={`w-24 px-2 py-1 text-center font-mono text-xs border rounded-lg focus:outline-none ${
                          priceExceeded ? "border-red-400 bg-red-50 text-red-700 font-bold" : "border-brand-border bg-white"
                        }`}
                      />
                    </td>
                    <td className="p-3 text-center">
                      {priceExceeded || qtyExceeded ? (
                        <div className="flex flex-col gap-0.5 items-center">
                          {priceExceeded && (
                            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-red-100 text-red-700">
                              Price: +{(priceVariance * 100).toFixed(1)}% (&gt;0%)
                            </span>
                          )}
                          {qtyExceeded && (
                            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800">
                              {grnQty <= 0
                                ? "Unaccepted Goods (0 GRN)"
                                : `Over-GRN Qty: +${(qtyVariance * 100).toFixed(1)}% (>0% tol.)`}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                          <Check size={10} /> Tolerance Match
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-end font-mono font-bold text-slate-800 tabular-nums">
                      {isCostMasked ? "SAR •.••" : `SAR ${(override.quantity * override.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Verification / Match Results Banner */}
        {matchResult && (
          <div className={`p-4 rounded-xl border text-xs space-y-2 ${
            matchResult.passed
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-900"
          }`}>
            <div className="flex items-center gap-2 font-bold">
              {matchResult.passed ? (
                <>
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  <span>3-Way Match Verified: 0% Price Variance and 0% Over-GRN Quantity Tolerance Passed</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} className="text-red-600" />
                  <span>{matchResult.error || "3-Way Match Verification Failed"}</span>
                </>
              )}
            </div>

            {matchResult.discrepancies && matchResult.discrepancies.length > 0 && (
              <div className="space-y-1.5 ps-6 pt-1">
                <span className="font-semibold block">Identified Tolerances & Discrepancies:</span>
                {matchResult.discrepancies.map((d: any, idx: number) => (
                  <div key={idx} className="bg-white/80 p-2.5 rounded-lg border border-red-200 text-[11px] font-mono space-y-1">
                    <div>
                      <span className="font-bold text-slate-800">{d.description || d.poItemId}:</span>{" "}
                      <span>{d.message || d.discrepancyType}</span>
                    </div>
                    <div className="text-slate-600 flex flex-wrap gap-3">
                      {(d.expectedQty !== undefined || d.actualQty !== undefined) && (
                        <span>
                          Expected Qty: <strong>{d.expectedQty ?? "—"}</strong>, Actual Qty: <strong>{d.actualQty ?? "—"}</strong>
                        </span>
                      )}
                      {(d.expectedPrice !== undefined || d.actualPrice !== undefined) && (
                        <span>
                          Expected Price: <strong>{d.expectedPrice !== undefined ? `SAR ${Number(d.expectedPrice).toFixed(2)}` : "—"}</strong>, Actual Price: <strong>{d.actualPrice !== undefined ? `SAR ${Number(d.actualPrice).toFixed(2)}` : "—"}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Approval Success Banner with GL Confirmation */}
        {approvalSuccess && (
          <div className="p-4 rounded-xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs space-y-1">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 size={16} className="text-emerald-600" />
              <span>Vendor Invoice {approvalSuccess.invoiceNumber} Approved & Cleared to AP!</span>
            </div>
            <p className="text-[11px] text-emerald-800">
              {approvalSuccess.message}
            </p>
            <p className="text-[11px] text-emerald-700 font-mono mt-1 font-semibold">
              General Ledger Entry Auto-Posted: Dr 5010 (Cost of Goods / Project Expenses) & Cr 2010 (Trade Accounts Payable).
            </p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-[11px] text-brand-text-secondary flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-brand-purple" />
            <span>Strict SOCPA audit trail: vendor payments cannot be initiated without 3-way match validation.</span>
          </div>

          <div className="flex items-center gap-2.5">
            <ActionButton
              type="button"
              variant="outline"
              loading={verifying}
              onClick={handleVerifyMatch}
            >
              Verify 3-Way Match (Dry Run)
            </ActionButton>

            <ActionButton
              type="button"
              variant="primary"
              loading={approving}
              icon={Check}
              onClick={handleApproveInvoice}
            >
              Approve Vendor Invoice & Post to GL
            </ActionButton>
          </div>
        </div>

        {discrepancyActionNotice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 flex items-center justify-between">
            <span>{discrepancyActionNotice}</span>
            <button type="button" onClick={() => setDiscrepancyActionNotice(null)} className="font-bold cursor-pointer">✕</button>
          </div>
        )}

        {poVendorBills.some((b: any) => (b.status === "DISCREPANCY" || b.matchingStatus === "TOLERANCE_EXCEEDED") && !["APPROVED", "PAID", "CANCELLED"].includes(b.status)) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
            <div className="text-xs font-bold text-amber-900 flex items-center gap-2">
              <AlertTriangle size={15} className="text-amber-600" />
              <span>Pending Vendor Bill Discrepancies on {po.code}</span>
            </div>
            {poVendorBills
              .filter((b: any) => (b.status === "DISCREPANCY" || b.matchingStatus === "TOLERANCE_EXCEEDED") && !["APPROVED", "PAID", "CANCELLED"].includes(b.status))
              .map((b: any) => (
                <div key={b.id} className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-brand-purple">{b.code}</span> • {b.vendorBillNo} —{" "}
                    <span className="font-mono">{isCostMasked ? "[RESTRICTED]" : `SAR ${Number(b.totalAmount || 0).toFixed(2)}`}</span>
                    {b.matchNotes && <div className="text-[11px] text-slate-600 mt-0.5">{b.matchNotes}</div>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canApproveOverride && (
                      <button
                        type="button"
                        disabled={discrepancyActionBusyId === b.id}
                        onClick={async () => {
                          setFormError(null);
                          setDiscrepancyActionNotice(null);
                          setDiscrepancyActionBusyId(b.id);
                          try {
                            const reason = window.prompt("Finance override reason / سبب تجاوز المطابقة")?.trim();
                            if (!reason) return;
                            await axios.post(`/api/procurement/vendor-bills/${b.id}/approve-override`, { reason });
                            setDiscrepancyActionNotice(`Vendor Bill ${b.code} approved via Finance Override.`);
                            await fetchPo();
                          } catch (err: any) {
                            setFormError(err.response?.data?.error || "Failed to approve discrepancy override.");
                          } finally {
                            setDiscrepancyActionBusyId(null);
                          }
                        }}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                      >
                        Resolve Override
                      </button>
                    )}
                    {canEditBill && (
                      <button
                        type="button"
                        disabled={discrepancyActionBusyId === b.id}
                        onClick={async () => {
                          setFormError(null);
                          setDiscrepancyActionNotice(null);
                          setDiscrepancyActionBusyId(b.id);
                          try {
                            await axios.post(`/api/procurement/vendor-bills/${b.id}/cancel`, {
                              reason: "Cancelled due to 3-way match discrepancy",
                            });
                            setDiscrepancyActionNotice(`Vendor Bill ${b.code} cancelled.`);
                            await fetchPo();
                          } catch (err: any) {
                            setFormError(err.response?.data?.error || "Failed to cancel discrepancy bill.");
                          } finally {
                            setDiscrepancyActionBusyId(null);
                          }
                        }}
                        className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 disabled:opacity-50 rounded-lg text-[11px] font-bold cursor-pointer"
                      >
                        Cancel Discrepancy Bill
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
