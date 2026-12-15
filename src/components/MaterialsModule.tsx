import { loadProjectOptions } from "../lib/projectOptions";
import React, { useState, useEffect, useMemo } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { 
  Package, TrendingUp, AlertTriangle, Clipboard, Plus, ArrowLeft, 
  ArrowUpRight, ArrowDownLeft, Calendar, FileText, Check, AlertCircle,
  Building2, DollarSign, Search, Download, ShieldCheck, CheckCircle2,
  Layers, Boxes, Truck, FileSpreadsheet, Printer, RefreshCw, Pencil, X, ExternalLink
} from "lucide-react";
import axios from "axios";
import { 
  FormError, 
  FormSuccess,
  Pagination, 
  WorkflowStepper, 
  getMaterialWorkflowSteps,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  WorkflowStep
} from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";
import { shouldMask } from "../lib/erp-engines";

// Helper for SAR currency formatting (handles masked "Restricted" safely)
const formatSAR = (amount: number | string | null | undefined) => {
  if (typeof amount === "string" && amount.toLowerCase().includes("restrict")) return "SAR [RESTRICTED]";
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return "SAR [RESTRICTED]";
  return `SAR ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

export default function MaterialsModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = localStorage.getItem("gcm_user_role") || "Admin";

  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [editingSku, setEditingSku] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    description: "",
    unit: "Pcs",
    minStock: 10,
    unitCost: "",
    sellingPrice: "",
    taxCategoryCode: "S",
    category: "GENERAL",
    itemType: "PRODUCT",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  
  // Filtering & Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "LOW_STOCK" | "IN_STOCK" | "OUT_OF_STOCK">("ALL");
  const pageSize = 25;

  const isCostMasked = shouldMask(currentRole, "procurement_costs");

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchData();
    }, 300);
    return () => clearTimeout(timer);
  }, [location.pathname, currentRole, currentPage, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const fetchData = async () => {
    setLoading(true);
    setFormError(null);
    try {
      const res = await axios.get(
        `/api/materials?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}`
      );
      if (res.data && res.data.items) {
        setMaterials(res.data.items);
        setTotalItems(res.data.total || 0);
      } else {
        const list = Array.isArray(res.data) ? res.data : [];
        setMaterials(list);
        setTotalItems(list.length);
      }
    } catch (err: any) {
      console.warn("Failed to fetch materials:", err);
      setFormError(err.response?.data?.error || "Failed to load materials catalog.");
    } finally {
      setLoading(false);
    }
  };

  // Filtered materials - must be defined before any conditional early returns
  const filteredMaterials = useMemo(() => {
    if (!Array.isArray(materials)) return [];
    return materials.filter(m => {
      if (statusFilter === "LOW_STOCK") {
        return m.quantity > 0 && m.quantity <= m.minStock;
      }
      if (statusFilter === "IN_STOCK") {
        return m.quantity > m.minStock;
      }
      if (statusFilter === "OUT_OF_STOCK") {
        return m.quantity <= 0;
      }
      return true;
    });
  }, [materials, statusFilter]);

  const path = location.pathname;

  // Route sub-views
  if (path === "/materials/new") {
    return <NewMaterialForm onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/") && path.endsWith("/receive")) {
    const materialId = path.split("/")[2];
    return <StockIntakeForm id={materialId} onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/") && path.endsWith("/issue")) {
    const materialId = path.split("/")[2];
    return <StockOuttakeForm id={materialId} onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/")) {
    const materialId = path.split("/")[2];
    return (
      <MaterialDetailsView 
        id={materialId} 
        isCostMasked={isCostMasked} 
        onDone={() => navigate("/materials")} 
      />
    );
  }

  // Aggregate Metrics
  const totalStockItems = totalItems;
  const lowStockCount = (Array.isArray(materials) ? materials : []).filter(m => m.quantity <= m.minStock).length;
  const totalValuation = (Array.isArray(materials) ? materials : []).reduce(
    (sum, m) => {
      const uc = Number(m.unitCost);
      return sum + (Number.isFinite(uc) ? (m.quantity || 0) * uc : 0);
    }, 
    0
  );

  const openEditSkuModal = (m: any) => {
    setFormError(null);
    setFormSuccess(null);
    setEditingSku(m);
    setEditForm({
      name: m.name || "",
      description: m.description || "",
      unit: m.unit || "Pcs",
      minStock: Number(m.minStock ?? 0),
      unitCost: Number.isFinite(Number(m.unitCost)) ? String(m.unitCost) : "",
      sellingPrice: m.sellingPrice !== undefined && m.sellingPrice !== null && Number.isFinite(Number(m.sellingPrice)) ? String(m.sellingPrice) : "",
      taxCategoryCode: m.taxCategoryCode || "S",
      category: m.category || "GENERAL",
      itemType: m.itemType || "PRODUCT",
    });
  };

  const handleSaveEditSku = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSku) return;
    setSavingEdit(true);
    setFormError(null);
    setFormSuccess(null);
    try {
      const payload: any = {
        name: editForm.name.trim(),
        description: editForm.description.trim(),
        unit: editForm.unit.trim() || "Pcs",
        minStock: Number(editForm.minStock),
        category: editForm.category.trim() || "GENERAL",
        itemType: editForm.itemType,
        taxCategoryCode: editForm.taxCategoryCode || "S",
      };
      if (!isCostMasked && editForm.unitCost !== "" && Number.isFinite(Number(editForm.unitCost))) {
        payload.unitCost = Number(editForm.unitCost);
      }
      if (editForm.sellingPrice !== "" && Number.isFinite(Number(editForm.sellingPrice))) {
        payload.sellingPrice = Number(editForm.sellingPrice);
      }
      await axios.put(`/api/materials/${editingSku.id}`, payload);
      setFormSuccess(`SKU ${editingSku.code} (${payload.name}) updated successfully.`);
      setEditingSku(null);
      await fetchData();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to update material SKU.");
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Logistics & Supply Chain", href: "/materials" },
              { label: "Materials & Stock Inventory" }
            ]} 
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Package size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Materials & Stock Inventory
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Master raw materials catalog, strict append-only stock intakes, project job dispatches, and Yanbu depot reorder thresholds.
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link to="/inventory">
            <ActionButton variant="outline" icon={ExternalLink}>
              Multi-Warehouse Hub
            </ActionButton>
          </Link>
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={fetchData}
            title="Refresh Stock Directory"
          >
            Refresh
          </ActionButton>
          <Link to="/materials/new">
            <ActionButton
              variant="primary"
              icon={Plus}
            >
              + Register Material SKU
            </ActionButton>
          </Link>
        </div>
      </div>

      {/* 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Catalogued SKUs"
          value={`${totalStockItems} SKUs`}
          icon={Package}
          color="purple"
        />
        <SummaryCard
          title="Inventory Portfolio Valuation"
          value={isCostMasked ? "SAR [MASKED]" : formatSAR(totalValuation)}
          icon={TrendingUp}
          color="green"
        />
        <SummaryCard
          title="Low Stock Alerts"
          value={`${lowStockCount} SKUs`}
          icon={AlertTriangle}
          color={lowStockCount > 0 ? "amber" : "slate"}
        />
        <SummaryCard
          title="Depot Operations"
          value="Active & Audited"
          icon={Building2}
          color="blue"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Status Filtering */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Segmented Status Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/80 rounded-xl border border-slate-200">
            <button
              onClick={() => setStatusFilter("ALL")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === "ALL"
                  ? "bg-white text-brand-purple shadow-xs"
                  : "text-brand-text-secondary hover:text-brand-text-primary"
              }`}
            >
              All SKUs ({materials.length})
            </button>
            <button
              onClick={() => setStatusFilter("LOW_STOCK")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                statusFilter === "LOW_STOCK"
                  ? "bg-amber-500 text-white shadow-xs"
                  : "text-amber-700 hover:bg-amber-50"
              }`}
            >
              <AlertTriangle size={12} />
              Low Stock (تحذير نقص)
            </button>
            <button
              onClick={() => setStatusFilter("IN_STOCK")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === "IN_STOCK"
                  ? "bg-white text-emerald-700 shadow-xs"
                  : "text-brand-text-secondary hover:text-brand-text-primary"
              }`}
            >
              In Stock (متوفر)
            </button>
            <button
              onClick={() => setStatusFilter("OUT_OF_STOCK")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === "OUT_OF_STOCK"
                  ? "bg-red-600 text-white shadow-xs"
                  : "text-brand-text-secondary hover:text-brand-text-primary"
              }`}
            >
              Out of Stock (نفد)
            </button>
          </div>

          {/* Search Input */}
          <div className="relative w-full lg:w-80">
            <Search size={15} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" />
            <input 
              type="text" 
              placeholder="Filter by SKU code, name, specification..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full ps-9 pe-4 py-2 text-xs font-medium bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        {/* Standardized Material Table */}
        <div className="overflow-x-auto rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                <th className="p-3.5">Material SKU</th>
                <th className="p-3.5">Name & Specification</th>
                <th className="p-3.5">Current Balance</th>
                <th className="p-3.5">Min Alert Threshold</th>
                <th className="p-3.5">Est. Valuation</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-end">Inventory Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-brand-text-secondary font-medium">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <RefreshCw className="animate-spin text-brand-purple" size={20} />
                      <span>Loading warehouse stock records...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredMaterials.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8">
                    <EmptyState
                      icon={Package}
                      title="No Catalogued Materials Found"
                      description={
                        searchQuery 
                          ? `No material records match "${searchQuery}". Clear your search or add a new material SKU.`
                          : "No material items found under current filter criteria."
                      }
                      action={
                        <Link to="/materials/new">
                          <ActionButton variant="primary" icon={Plus}>
                            Register First Material SKU
                          </ActionButton>
                        </Link>
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredMaterials.map(m => {
                  const isLow = m.quantity <= m.minStock;
                  const isOut = m.quantity <= 0;
                  const numericCost = Number(m.unitCost);
                  const costAvailable = !isCostMasked && Number.isFinite(numericCost);
                  const itemValuation = costAvailable ? (m.quantity || 0) * numericCost : null;

                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* SKU Code */}
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        <Link 
                          to={`/materials/${m.id}`} 
                          className="hover:underline flex items-center gap-1.5"
                        >
                          <Boxes size={14} className="text-slate-400" />
                          {m.code}
                        </Link>
                      </td>

                      {/* Name & Specification */}
                      <td className="p-3.5">
                        <div className="font-bold text-brand-text-primary text-xs">
                          {m.name}
                        </div>
                        {m.description && (
                          <div className="text-[11px] text-brand-text-secondary truncate max-w-xs mt-0.5">
                            {m.description}
                          </div>
                        )}
                      </td>

                      {/* Current Balance */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 text-sm">
                            {m.quantity.toLocaleString()}
                          </span>
                          <span className="text-[11px] font-bold text-slate-500 uppercase">
                            {m.unit}
                          </span>
                        </div>
                        {isOut ? (
                          <span className="inline-block mt-0.5 text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 px-1.5 py-0.2 rounded">
                            DEPLETED
                          </span>
                        ) : isLow ? (
                          <span className="inline-block mt-0.5 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                            BELOW THRESHOLD
                          </span>
                        ) : null}
                      </td>

                      {/* Min Threshold */}
                      <td className="p-3.5">
                        <span className="font-mono text-xs font-semibold text-slate-600">
                          {m.minStock.toLocaleString()} {m.unit}
                        </span>
                      </td>

                      {/* Est Valuation */}
                      <td className="p-3.5">
                        <span className="font-mono font-bold tabular-nums text-xs text-slate-800">
                          {!costAvailable ? "SAR [RESTRICTED]" : formatSAR(itemValuation)}
                        </span>
                        {costAvailable && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            @{formatSAR(numericCost)} / {m.unit}
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="p-3.5">
                        {isOut ? (
                          <StatusBadge status="OUT OF STOCK" variant="error" />
                        ) : isLow ? (
                          <StatusBadge status="LOW STOCK" variant="warning" />
                        ) : (
                          <StatusBadge status="IN STOCK" variant="success" />
                        )}
                      </td>

                      {/* Row Action Triggers */}
                      <td className="p-3.5 text-end">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/materials/${m.id}/receive`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold transition-all shadow-xs"
                            title="Record Inbound Stock Intake"
                          >
                            <ArrowDownLeft size={12} />
                            Intake
                          </Link>
                          <Link
                            to={`/materials/${m.id}/issue`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-lg text-[11px] font-bold transition-all shadow-xs"
                            title="Issue Outbound Stock to Job"
                          >
                            <ArrowUpRight size={12} />
                            Outtake
                          </Link>
                          <button
                            type="button"
                            onClick={() => openEditSkuModal(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold transition-all cursor-pointer"
                            title="Edit SKU Specifications & Reorder Threshold"
                          >
                            <Pencil size={11} />
                            Edit
                          </button>
                          <Link
                            to={`/materials/${m.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-bold transition-all"
                            title="View Append-Only Movement Ledger"
                          >
                            Ledger
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Standard Pagination */}
        <Pagination
          currentPage={currentPage}
          totalPages={Math.ceil(totalItems / pageSize) || 1}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
        />
      </div>

      {/* Edit Material SKU Modal */}
      {editingSku && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-xl border border-brand-border shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div>
                <span className="text-[11px] font-mono font-semibold uppercase text-brand-purple">{editingSku.code}</span>
                <h3 className="text-base font-semibold text-slate-900">Edit Material SKU Specifications</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingSku(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEditSku} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Material Name *</label>
                <input
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Specification / Description</label>
                <input
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Unit of Measure *</label>
                  <input
                    required
                    value={editForm.unit}
                    onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
                    className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Reorder Threshold (Min Stock) *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={editForm.minStock}
                    onChange={(e) => setEditForm({ ...editForm, minStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Item Type</label>
                  <select
                    value={editForm.itemType}
                    onChange={(e) => setEditForm({ ...editForm, itemType: e.target.value })}
                    className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white"
                  >
                    <option value="PRODUCT">Stockable Product</option>
                    <option value="SERVICE">Service / Overhead</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Material Category</label>
                  <input
                    value={editForm.category}
                    onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                    placeholder="e.g. STEEL, PIPING, ELECTRICAL"
                    className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {!isCostMasked && (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Standard Unit Cost (SAR)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editForm.unitCost}
                      onChange={(e) => setEditForm({ ...editForm, unitCost: e.target.value })}
                      className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white font-mono"
                    />
                  </div>
                )}
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Selling Price (SAR, Optional)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editForm.sellingPrice}
                    onChange={(e) => setEditForm({ ...editForm, sellingPrice: e.target.value })}
                    placeholder="Optional retail/sales price"
                    className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">ZATCA Tax Category</label>
                <select
                  value={editForm.taxCategoryCode}
                  onChange={(e) => setEditForm({ ...editForm, taxCategoryCode: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-border rounded-xl bg-slate-50 focus:bg-white"
                >
                  <option value="S">S — Standard Rated (15% VAT)</option>
                  <option value="Z">Z — Zero Rated (0% VAT)</option>
                  <option value="E">E — Exempt from VAT (0%)</option>
                  <option value="O">O — Out of Scope (0%)</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-brand-border">
                <ActionButton type="button" variant="outline" onClick={() => setEditingSku(null)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" loading={savingEdit} icon={Check}>
                  Save SKU Changes
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// Subcomponent 1: Register New Material Form
// ==========================================
function NewMaterialForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Structural Steel");
  const [unit, setUnit] = useState("TONS");
  const [minStock, setMinStock] = useState(10);
  const [initialQuantity, setInitialQuantity] = useState(0);
  const [unitCost, setUnitCost] = useState(0);
  const [sellingPrice, setSellingPrice] = useState("");
  const [taxCategoryCode, setTaxCategoryCode] = useState("S");
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [binLocation, setBinLocation] = useState("BAY-01 / RACK-A");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios
      .get("/api/inventory/warehouses")
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        setWarehouses(list);
        if (list.length > 0) {
          const def = list.find((w: any) => w.isDefault) || list[0];
          setWarehouseId(def.id);
        }
      })
      .catch(() => setWarehouses([]));
  }, []);

  const initialValuation = (initialQuantity || 0) * (unitCost || 0);

  const newMaterialWorkflowSteps: WorkflowStep[] = [
    { 
      stepNumber: 1, 
      label: "Material Master & Valuation", 
      subtitle: "SKU, Category & Valuation", 
      href: "/materials/new", 
      state: "current" 
    },
    { 
      stepNumber: 2, 
      label: "Receive Stock Intake", 
      subtitle: "Inbound Manifest & GRN", 
      href: "/materials", 
      state: "upcoming" 
    },
    { 
      stepNumber: 3, 
      label: "Issue Stock Outtake", 
      subtitle: "Job Allocation & Site Dispatch", 
      href: "/materials", 
      state: "upcoming" 
    },
    { 
      stepNumber: 4, 
      label: "Movement & Audit History", 
      subtitle: "Append-Only Ledger", 
      href: "/materials", 
      state: "upcoming" 
    },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const selectedWh = warehouses.find((w) => w.id === warehouseId);
      const depotLabel = selectedWh ? `${selectedWh.code} - ${selectedWh.name}` : "Default Warehouse";
      await axios.post("/api/materials", {
        name,
        category,
        description: `${description} [Category: ${category} | Depot: ${depotLabel} | Location: ${binLocation}]`.trim(),
        unit,
        minStock: parseFloat(String(minStock)),
        quantity: parseFloat(String(initialQuantity)),
        unitCost: parseFloat(String(unitCost)),
        ...(sellingPrice !== "" && Number.isFinite(Number(sellingPrice))
          ? { sellingPrice: parseFloat(sellingPrice) }
          : {}),
        taxCategoryCode,
        warehouseId: warehouseId || undefined,
      });
      onDone();
    } catch (err: any) {
      console.error(err);
      setFormError(err.response?.data?.error || "Failed to register material SKU.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & Supply Chain", href: "/materials" },
              { label: "Materials & Stock Inventory", href: "/materials" },
              { label: "Register New Material SKU" }
            ]} 
          />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Package className="text-brand-purple" size={26} />
            Register New Material SKU
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1">
            Formulate master inventory profile, safety stock thresholds, storage depot allocation, and opening balance valuation.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* Workflow Stepper - Step 1 Active */}
      <WorkflowStepper 
        title="Register Material SKU Pipeline"
        steps={newMaterialWorkflowSteps} 
      />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Material Identification & Specification */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Material Identification & Technical Specification
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Material Name / Commercial Specification <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. Deformed Steel Rebar Grade 60 (16mm Diameter)"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Material Category <span className="text-red-500">*</span>
              </label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="Structural Steel">Structural Steel (حديد تسليح وهياكل)</option>
                <option value="Cement & Aggregates">Cement & Aggregates (إسمنت وركام)</option>
                <option value="Piping & Valves">Piping & Valves (أنابيب وصمامات صناعية)</option>
                <option value="Electrical & Instrumentation">Electrical & Instrumentation (كهرباء وكابلات)</option>
                <option value="Safety & Consumables">Safety & Consumables (أدوات حماية واستهلاكيات)</option>
                <option value="Scaffolding & Formwork">Scaffolding & Formwork (سقالات وقوالب)</option>
                <option value="General Hardware & Fasteners">General Hardware & Fasteners (براغي وأدوات)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Unit of Measure (UoM) <span className="text-red-500">*</span>
              </label>
              <select
                value={unit}
                onChange={e => setUnit(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="TONS">TONS (طن متري)</option>
                <option value="BAGS">BAGS (أكياس)</option>
                <option value="METERS">METERS (أمتار طولية)</option>
                <option value="PCS">PCS (قطع عددية)</option>
                <option value="LITERS">LITERS (لترات)</option>
                <option value="DRUMS">DRUMS (براميل)</option>
                <option value="ROLLS">ROLLS (لفات)</option>
                <option value="BOXES">BOXES (كراتين)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Engineering Specification / Detailed Description
              </label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                rows={2}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="Specify standard ASTM / SASO compliance, tensile grade, coating, or delivery packaging..."
              />
            </div>
          </div>
        </div>

        {/* Section 2: Inventory Thresholds & Storage Depot */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Inventory Thresholds & Storage Depot Allocation
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Minimum Reorder Threshold <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0"
                step="any"
                value={minStock}
                onChange={e => setMinStock(parseFloat(e.target.value) || 0)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
              <span className="text-[11px] text-brand-text-secondary mt-1 block">
                Triggers procurement warning when balance drops below this amount.
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Primary Storage Depot / Warehouse
              </label>
              <select
                value={warehouseId}
                onChange={e => setWarehouseId(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                {warehouses.length === 0 && <option value="">Default Warehouse</option>}
                {warehouses.map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Storage Bay / Rack / Bin Identifier
              </label>
              <input
                type="text"
                value={binLocation}
                onChange={e => setBinLocation(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold font-mono text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. BAY-04 / RACK-B / BIN-18"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Initial Balance & Commercial Valuation */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Initial Balance & Commercial Valuation (GL Dr 1300)
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Initial On-Hand Quantity ({unit})
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={initialQuantity}
                onChange={e => setInitialQuantity(parseFloat(e.target.value) || 0)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Unit Purchase Cost (SAR) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0"
                step="any"
                value={unitCost}
                onChange={e => setUnitCost(parseFloat(e.target.value) || 0)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Calculated Opening Stock Valuation
              </label>
              <div className="border border-emerald-200 bg-emerald-50 rounded-xl px-3.5 py-2.5 text-emerald-800 font-mono font-bold text-sm tabular-nums flex items-center justify-between">
                <span>{formatSAR(initialValuation)}</span>
                <span className="text-[11px] uppercase font-sans font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                  GL ASSET
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Selling Price (SAR, Optional)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={sellingPrice}
                onChange={e => setSellingPrice(e.target.value)}
                placeholder="Optional commercial selling price"
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                ZATCA Tax Category (VAT Treatment)
              </label>
              <select
                value={taxCategoryCode}
                onChange={e => setTaxCategoryCode(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="S">S — Standard Rated (15% VAT)</option>
                <option value="Z">Z — Zero Rated (0% VAT)</option>
                <option value="E">E — Exempt from VAT (0%)</option>
                <option value="O">O — Out of Scope (0%)</option>
              </select>
            </div>
          </div>

          {/* General Ledger Confirmation Notice */}
          <div className="p-4 bg-indigo-50/60 border border-indigo-100 rounded-xl flex items-start gap-3">
            <ShieldCheck size={18} className="text-brand-purple shrink-0 mt-0.5" />
            <div className="text-xs text-indigo-950 leading-relaxed">
              <span className="font-bold">General Ledger Compliance Notice (SOCPA):</span> Registering this material SKU creates an append-only stock record. The opening valuation is capitalized under Chart of Accounts <span className="font-mono font-bold">Dr 1300 (Inventory)</span>. All subsequent receipts and dispatches will be tracked with immutable movement identifiers.
            </div>
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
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
              icon={Check}
            >
              Save & Register Material SKU
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent 2: Stock Intake Form (Receive)
// ==========================================
function StockIntakeForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [material, setMaterial] = useState<any>(null);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [quantity, setQuantity] = useState<number>(10);
  const [supplierName, setSupplierName] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [notes, setNotes] = useState("Direct Delivery");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [inspectionPassed, setInspectionPassed] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      axios.get(`/api/materials/${id}`),
      axios.get("/api/inventory/warehouses").catch(() => ({ data: [] })),
    ])
      .then(([matRes, whRes]) => {
        setMaterial(matRes.data);
        const list = Array.isArray(whRes.data) ? whRes.data : [];
        setWarehouses(list);
        if (list.length > 0) {
          const def = list.find((w: any) => w.isDefault) || list[0];
          setWarehouseId(def.id);
        }
      })
      .catch(err => setFormError(err.response?.data?.error || "Failed to load material SKU."))
      .finally(() => setLoading(false));
  }, [id]);

  const handleSubmitIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (quantity <= 0) {
      setFormError("Intake quantity must be greater than zero.");
      return;
    }

    if (!inspectionPassed) {
      setFormError("Cannot receive goods that failed QA/QC physical inspection.");
      return;
    }

    setSubmitting(true);
    try {
      const selectedWh = warehouses.find((w) => w.id === warehouseId);
      const depotLabel = selectedWh ? `${selectedWh.code} - ${selectedWh.name}` : "Default Warehouse";
      const referenceText = [
        poNumber ? `PO: ${poNumber}` : null,
        supplierName ? `Vendor: ${supplierName}` : null,
        vehiclePlate ? `Vehicle: ${vehiclePlate}` : null
      ].filter(Boolean).join(" | ") || "Inbound Stock Intake";

      const fullNotes = [
        notes,
        `Warehouse: ${depotLabel}`,
        "QA/QC Physical Inspection: PASSED"
      ].filter(Boolean).join(" • ");

      await axios.post(`/api/materials/${id}/receive`, {
        quantity: parseFloat(String(quantity)),
        warehouseId: warehouseId || undefined,
        reference: referenceText,
        notes: fullNotes
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Stock intake transaction failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Loading material dossier...
      </div>
    );
  }

  if (!material) {
    return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertCircle}
          title="Material Not Found"
          description="The requested inventory item could not be retrieved from the central database."
          action={
            <ActionButton variant="primary" onClick={onDone} icon={ArrowLeft}>
              Return to Inventory
            </ActionButton>
          }
        />
      </div>
    );
  }

  const projectedBalance = (material.quantity || 0) + (Number(quantity) || 0);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & Supply Chain", href: "/materials" },
              { label: "Materials & Stock Inventory", href: "/materials" },
              { label: material.code, href: `/materials/${id}` },
              { label: "Stock Intake (Receive)" }
            ]} 
          />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ArrowDownLeft className="text-emerald-600" size={26} />
            Record Inbound Stock Intake
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1">
            Audit-compliant raw material receiving manifest with automated on-hand inventory rebalancing and append-only ledger entry.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* Persistent 4-Step Stepper - Step 2 Active */}
      <WorkflowStepper 
        title="Stock Intake Receiving Pipeline"
        steps={getMaterialWorkflowSteps(id, "receive")} 
      />

      {/* Material SKU Summary Banner */}
      <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-xs">
            <Package size={22} />
          </div>
          <div>
            <span className="text-[11px] font-mono font-bold text-emerald-800 uppercase tracking-wider block">
              TARGET SKU: {material.code}
            </span>
            <h2 className="text-base font-semibold text-slate-900">{material.name}</h2>
            <p className="text-xs text-slate-600 mt-0.5">{material.description || "General construction material"}</p>
          </div>
        </div>
        <div className="flex items-center gap-6 border-t md:border-t-0 md:border-s border-emerald-200 pt-3 md:pt-0 md:ps-6 shrink-0">
          <div>
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Current Stock</span>
            <span className="font-mono font-semibold text-slate-900 text-base">
              {material.quantity.toLocaleString()} {material.unit}
            </span>
          </div>
          <div>
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Alert Threshold</span>
            <span className="font-mono font-bold text-amber-700 text-base">
              {material.minStock} {material.unit}
            </span>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmitIntake} className="space-y-6">
        {/* Section 1: Inbound Shipment & Delivery Manifest */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Inbound Shipment & Delivery Manifest
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Vendor / Supplier Name
              </label>
              <input
                type="text"
                value={supplierName}
                onChange={e => setSupplierName(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. Saudi Steel Pipes Co. / Hadeed SABIC"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Purchase Order (PO) / Delivery Note Ref
              </label>
              <input
                type="text"
                value={poNumber}
                onChange={e => setPoNumber(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. PO-2026-0042 or DN-88192"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Receiving Warehouse / Storage Depot
              </label>
              <select
                value={warehouseId}
                onChange={e => setWarehouseId(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                {warehouses.length === 0 && <option value="">Default Warehouse</option>}
                {warehouses.map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Carrier Transport / Vehicle Plate ID
              </label>
              <input
                type="text"
                value={vehiclePlate}
                onChange={e => setVehiclePlate(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. TRK-4491-KSA"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Quantity Intake & Unit Cost Verification */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">2</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Quantity Intake & Stock Rebalance Verification
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Quantity to Receive ({material.unit}) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={quantity}
                onChange={e => setQuantity(parseFloat(e.target.value) || 0)}
                className="w-full border border-emerald-300 bg-emerald-50/40 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-emerald-950 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Baseline Unit Cost (SAR)
              </label>
              <div className="border border-brand-border bg-slate-50 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-slate-700">
                {formatSAR(material.unitCost || 0)} / {material.unit}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Projected New Physical Balance
              </label>
              <div className="border border-indigo-200 bg-indigo-50/60 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-sm text-brand-purple flex items-center justify-between">
                <span>{projectedBalance.toLocaleString()} {material.unit}</span>
                <span className="text-[11px] font-sans font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                  +{quantity} {material.unit}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Physical Inspection Acceptance & Signoff */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Physical QA/QC Inspection Acceptance & Storekeeper Signoff
            </h3>
          </div>

          <div className="space-y-4">
            <label className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer hover:bg-slate-100/70 transition-colors">
              <input
                type="checkbox"
                checked={inspectionPassed}
                onChange={e => setInspectionPassed(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-900 block">
                  Material Condition Passed Physical QA/QC Verification
                </span>
                <span className="text-slate-500">
                  Confirmed intact packaging, structural integrity, absence of rust/damage, and mill test certificate alignment.
                </span>
              </div>
            </label>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Storekeeper Intake Notes / Inspection Observations
              </label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={2}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="Note unloading bay number, crane operator, temperature, or batch lot numbers..."
              />
            </div>
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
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
              icon={Check}
            >
              Confirm & Record Stock Intake
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent 3: Stock Outtake Form (Issue)
// ==========================================
function StockOuttakeForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [material, setMaterial] = useState<any>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [quantity, setQuantity] = useState<number>(5);
  const [warehouseId, setWarehouseId] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [customProjectCode, setCustomProjectCode] = useState("");
  const [costCenter, setCostCenter] = useState("WBS-1.1 Concrete Substructure");
  const [requestedBy, setRequestedBy] = useState("");
  const [gatePassRef, setGatePassRef] = useState("");
  const [notes, setNotes] = useState("Project Dispatch");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      axios.get(`/api/materials/${id}`),
      loadProjectOptions().catch(() => ({ data: [] })),
      axios.get("/api/inventory/warehouses").catch(() => ({ data: [] })),
    ]).then(([matRes, prjRes, whRes]) => {
      setMaterial(matRes.data);
      const prjData = prjRes.data;
      const list = Array.isArray(prjData) ? prjData : (prjData?.items || []);
      setProjects(list);
      if (list.length > 0) {
        setSelectedProjectId(list[0].id);
      }
      const whList = Array.isArray(whRes.data) ? whRes.data : [];
      setWarehouses(whList);
      if (whList.length > 0) {
        const def = whList.find((w: any) => w.isDefault) || whList[0];
        setWarehouseId(def.id);
      }
    }).catch(err => {
      setFormError(err.response?.data?.error || "Failed to load material dossier.");
    }).finally(() => {
      setLoading(false);
    });
  }, [id]);

  const handleSubmitOuttake = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (quantity <= 0) {
      setFormError("Dispatch quantity must be greater than zero.");
      return;
    }

    if (quantity > material.quantity) {
      setFormError(
        `Insufficient available stock. Cannot issue ${quantity} ${material.unit}. Maximum available is ${material.quantity} ${material.unit}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      // Find selected project title
      const matchedProject = projects.find(p => p.id === selectedProjectId);
      const selectedWh = warehouses.find(w => w.id === warehouseId);
      const projectRef = matchedProject 
        ? `${matchedProject.code || "PRJ"} - ${matchedProject.title || matchedProject.name}`
        : (customProjectCode || "Site Operations");

      const referenceString = [
        projectRef,
        costCenter ? `Cost Center: ${costCenter}` : null,
        gatePassRef ? `Gate Pass: ${gatePassRef}` : null
      ].filter(Boolean).join(" | ");

      const notesString = [
        notes,
        selectedWh ? `Warehouse: ${selectedWh.code} - ${selectedWh.name}` : null,
        requestedBy ? `Requested By: ${requestedBy}` : null,
        "Physical Issuance: VERIFIED"
      ].filter(Boolean).join(" • ");

      await axios.post(`/api/materials/${id}/issue`, {
        quantity: parseFloat(String(quantity)),
        warehouseId: warehouseId || undefined,
        projectId: selectedProjectId && selectedProjectId !== "CUSTOM_SITE" ? selectedProjectId : undefined,
        reference: referenceString,
        notes: notesString
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Stock issuance transaction failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Loading material dossier...
      </div>
    );
  }

  if (!material) {
    return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertCircle}
          title="Material Not Found"
          description="The requested inventory item could not be retrieved from the central database."
          action={
            <ActionButton variant="primary" onClick={onDone} icon={ArrowLeft}>
              Return to Inventory
            </ActionButton>
          }
        />
      </div>
    );
  }

  const remainingBalance = Math.max(0, (material.quantity || 0) - (Number(quantity) || 0));
  const isOverLimit = Number(quantity) > material.quantity;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & Supply Chain", href: "/materials" },
              { label: "Materials & Stock Inventory", href: "/materials" },
              { label: material.code, href: `/materials/${id}` },
              { label: "Stock Outtake (Issue)" }
            ]} 
          />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <ArrowUpRight className="text-brand-purple" size={26} />
            Record Outbound Stock Dispatch
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1">
            Job-linked material issuance deducting from physical stores under strict append-only constraints and site gate pass tracking.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* Persistent 4-Step Stepper - Step 3 Active */}
      <WorkflowStepper 
        title="Stock Outtake Dispatch Pipeline"
        steps={getMaterialWorkflowSteps(id, "issue")} 
      />

      {/* Available Balance Alert Banner */}
      <div className={`rounded-xl p-5 border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
        material.quantity <= 0 
          ? "bg-red-50 border-red-200 text-red-950"
          : "bg-indigo-50/60 border-indigo-200 text-slate-900"
      }`}>
        <div className="flex items-center gap-3.5">
          <div className={`p-3 rounded-xl text-white shadow-xs ${
            material.quantity <= 0 ? "bg-red-600" : "bg-brand-purple"
          }`}>
            <Boxes size={22} />
          </div>
          <div>
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider block opacity-75">
              SOURCE SKU: {material.code}
            </span>
            <h2 className="text-base font-semibold">{material.name}</h2>
            <p className="text-xs opacity-80 mt-0.5">
              Current Available On-Hand: <strong className="font-mono">{material.quantity.toLocaleString()} {material.unit}</strong>
            </p>
          </div>
        </div>

        {material.quantity <= 0 && (
          <div className="px-3.5 py-1.5 bg-red-600 text-white rounded-xl text-xs font-bold uppercase tracking-wider shrink-0">
            Cannot Dispatch (Zero Balance)
          </div>
        )}
      </div>

      <form onSubmit={handleSubmitOuttake} className="space-y-6">
        {/* Section 1: Outbound Allocation & Project Target */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Outbound Allocation & Project Worksite Linkage
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Target Project <span className="text-red-500">*</span>
              </label>
              {projects.length > 0 ? (
                <select
                  value={selectedProjectId}
                  onChange={e => setSelectedProjectId(e.target.value)}
                  className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
                >
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code ? `[${p.code}] ` : ""}{p.title || p.name}
                    </option>
                  ))}
                  <option value="CUSTOM_SITE">Other / Direct Site Dispatch...</option>
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={customProjectCode}
                  onChange={e => setCustomProjectCode(e.target.value)}
                  className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:bg-white focus:outline-none"
                  placeholder="e.g. Yanbu Refinery Package B"
                />
              )}
            </div>

            {selectedProjectId === "CUSTOM_SITE" && (
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                  Custom Worksite / Project Title <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={customProjectCode}
                  onChange={e => setCustomProjectCode(e.target.value)}
                  className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:bg-white focus:outline-none"
                  placeholder="e.g. Yanbu Commercial Port Expansion"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Source Warehouse / Storage Depot
              </label>
              <select
                value={warehouseId}
                onChange={e => setWarehouseId(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                {warehouses.length === 0 && <option value="">Default Warehouse</option>}
                {warehouses.map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Cost Center / WBS Activity Code
              </label>
              <input
                type="text"
                value={costCenter}
                onChange={e => setCostCenter(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-mono font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. WBS-2.4 Foundation Pouring"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Dispatch Quantity & Balance Verification */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Dispatch Quantity & Stock Availability Check
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Available Stock ({material.unit})
              </label>
              <div className="border border-brand-border bg-slate-50 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-slate-800">
                {material.quantity.toLocaleString()} {material.unit}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Quantity to Dispatch ({material.unit}) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0.01"
                max={material.quantity}
                step="any"
                value={quantity}
                onChange={e => setQuantity(parseFloat(e.target.value) || 0)}
                className={`w-full border rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold focus:bg-white focus:outline-none ${
                  isOverLimit 
                    ? "border-red-500 bg-red-50 text-red-900" 
                    : "border-indigo-300 bg-indigo-50/40 text-brand-purple focus:ring-1 focus:ring-brand-purple"
                }`}
              />
              {isOverLimit && (
                <span className="text-[11px] text-red-600 font-bold mt-1 block">
                  Exceeds maximum available stock!
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Remaining Depot Balance Preview
              </label>
              <div className={`border rounded-xl px-3.5 py-2.5 font-mono font-semibold text-sm flex items-center justify-between ${
                remainingBalance <= material.minStock 
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-emerald-300 bg-emerald-50 text-emerald-900"
              }`}>
                <span>{remainingBalance.toLocaleString()} {material.unit}</span>
                {remainingBalance <= material.minStock && (
                  <span className="text-[11px] font-sans font-bold text-amber-800 bg-amber-200/80 px-1.5 py-0.5 rounded">
                    LOW STOCK WARNING
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Site Authorization & Gate Pass */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Site Authorization & Warehouse Gate Pass
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Requesting Site Engineer / Foreman
              </label>
              <input
                type="text"
                value={requestedBy}
                onChange={e => setRequestedBy(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. Eng. Tariq Al-Otaibi (Civil Supervisor)"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Gate Pass ID / Transport Vehicle Ref
              </label>
              <input
                type="text"
                value={gatePassRef}
                onChange={e => setGatePassRef(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-mono focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. GP-2026-0814 / TRK-3199"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Dispatch Job Remarks / Concrete Batch Parameters
              </label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={2}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="Specify intended structure, pouring sequence, or delivery safety instructions..."
              />
            </div>
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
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
              disabled={submitting || material.quantity <= 0 || isOverLimit}
              loading={submitting}
              icon={Check}
            >
              Confirm & Record Stock Issuance
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent 4: Material Details View & History
// ==========================================
function MaterialDetailsView({ 
  id, 
  isCostMasked, 
  onDone 
}: { 
  id: string; 
  isCostMasked: boolean; 
  onDone: () => void;
}) {
  const [material, setMaterial] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    axios.get(`/api/materials/${id}`)
      .then(res => setMaterial(res.data))
      .catch(err => console.warn(err))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Loading Material SKU Dossier...
      </div>
    );
  }

  if (!material) {
    return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertCircle}
          title="Material Not Found"
          description="The requested inventory item could not be retrieved from the central database."
          action={
            <ActionButton variant="primary" onClick={onDone} icon={ArrowLeft}>
              Return to Inventory
            </ActionButton>
          }
        />
      </div>
    );
  }

  const isLow = material.quantity <= material.minStock;
  const isOut = material.quantity <= 0;
  const totalValuation = (material.quantity || 0) * (material.unitCost || 0);
  const movements = Array.isArray(material.movements) ? material.movements : [];

  const handleExportCSV = () => {
    const csvHeader = "Movement Code,Type,Quantity,Unit,Reference,Notes,Timestamp\n";
    const csvRows = movements.map((m: any) => {
      const escapedRef = `"${(m.reference || "").replace(/"/g, '""')}"`;
      const escapedNotes = `"${(m.notes || "").replace(/"/g, '""')}"`;
      return `${m.code},${m.type},${m.quantity},${material.unit},${escapedRef},${escapedNotes},${m.createdAt}`;
    }).join("\n");

    const blob = new Blob([csvHeader + csvRows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `GCM_${material.code}_Movements_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & Supply Chain", href: "/materials" },
              { label: "Materials & Stock Inventory", href: "/materials" },
              { label: material.code }
            ]} 
          />
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">
              {material.name}
            </h1>
            <span className="font-mono text-xs font-bold bg-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg border border-indigo-200">
              {material.code}
            </span>
          </div>
          <p className="text-xs text-brand-text-secondary mt-1">
            Registered on {formatSafe(material.createdAt, "PPP")} • Immutable append-only audit trail
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to Directory
          </ActionButton>
          <Link to={`/materials/${material.id}/receive`}>
            <ActionButton
              variant="primary"
              icon={ArrowDownLeft}
              className="bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200"
            >
              Receive Stock Intake
            </ActionButton>
          </Link>
          <Link to={`/materials/${material.id}/issue`}>
            <ActionButton
              variant="secondary"
              icon={ArrowUpRight}
            >
              Issue Stock Outtake
            </ActionButton>
          </Link>
        </div>
      </div>

      {/* Persistent 4-Step Stepper - Step 4 Active */}
      <WorkflowStepper 
        title="Material Master & Movement Ledger History"
        steps={getMaterialWorkflowSteps(id, "history")} 
      />

      {/* 4-Card Overview SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="On-Hand Physical Stock"
          value={`${material.quantity.toLocaleString()} ${material.unit}`}
          icon={Package}
          color={isOut ? "slate" : isLow ? "amber" : "purple"}
        />
        <SummaryCard
          title="Unit Baseline Cost"
          value={isCostMasked ? "SAR [MASKED]" : formatSAR(material.unitCost || 0)}
          icon={DollarSign}
          color="blue"
        />
        <SummaryCard
          title="Total Asset Valuation"
          value={isCostMasked ? "SAR [MASKED]" : formatSAR(totalValuation)}
          icon={TrendingUp}
          color="green"
        />
        <SummaryCard
          title="Min Safety Threshold"
          value={`${material.minStock} ${material.unit}`}
          icon={AlertTriangle}
          color={isLow ? "amber" : "slate"}
        />
      </SummaryCardGrid>

      {/* Material Master Specifications Card */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary border-b border-brand-border pb-2.5">
          Master Inventory Dossier Specifications
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div className="p-3 bg-slate-50 rounded-xl">
            <span className="text-brand-text-secondary font-medium block">Catalogued Code</span>
            <span className="font-mono font-bold text-brand-purple text-sm block mt-0.5">{material.code}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl">
            <span className="text-brand-text-secondary font-medium block">Unit of Measure (UoM)</span>
            <span className="font-bold text-slate-800 text-sm block mt-0.5">{material.unit}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl">
            <span className="text-brand-text-secondary font-medium block">Stock Health Status</span>
            <div className="mt-1">
              {isOut ? (
                <StatusBadge status="DEPLETED" variant="error" />
              ) : isLow ? (
                <StatusBadge status="LOW STOCK" variant="warning" />
              ) : (
                <StatusBadge status="ACTIVE IN-STOCK" variant="success" />
              )}
            </div>
          </div>
          <div className="p-3 bg-slate-50 rounded-xl">
            <span className="text-brand-text-secondary font-medium block">General Ledger Account</span>
            <span className="font-mono font-bold text-emerald-800 text-sm block mt-0.5">Dr 1300 (Inventory)</span>
          </div>
        </div>

        {material.description && (
          <div className="p-3.5 bg-slate-50 rounded-xl text-xs text-slate-700 leading-relaxed border border-slate-200">
            <strong className="text-slate-900 block mb-1">Specification & Engineering Notes:</strong>
            {material.description}
          </div>
        )}
      </div>

      {/* Full-width Append-Only Movement Ledger Table */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
              <Layers size={16} className="text-brand-purple" />
              Append-Only Stock Movement Ledger
            </h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Chronological, tamper-proof record of all inbound receipts (INTAKE) and project job issuances (OUTTAKE).
            </p>
          </div>
          {movements.length > 0 && (
            <div className="flex items-center gap-2">
              <ActionButton
                variant="outline"
                icon={Download}
                onClick={handleExportCSV}
                className="py-1.5 px-3 text-xs"
              >
                Export CSV
              </ActionButton>
              <ActionButton
                variant="outline"
                icon={Printer}
                onClick={() => window.print()}
                className="py-1.5 px-3 text-xs"
              >
                Print Ledger
              </ActionButton>
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                <th className="p-3.5">Movement Code</th>
                <th className="p-3.5">Operation Type</th>
                <th className="p-3.5">Transacted Quantity</th>
                <th className="p-3.5">Worksite / PO Reference</th>
                <th className="p-3.5">Operator / Audit Log</th>
                <th className="p-3.5">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {movements.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center">
                    <EmptyState
                      icon={Clipboard}
                      title="No Recorded Stock Movements"
                      description="No inbound intakes or outbound issuances have been transacted for this SKU yet."
                      action={
                        <Link to={`/materials/${material.id}/receive`}>
                          <ActionButton variant="primary" icon={ArrowDownLeft}>
                            Record First Stock Intake
                          </ActionButton>
                        </Link>
                      }
                    />
                  </td>
                </tr>
              ) : (
                movements.map((m: any) => {
                  const isReceive = m.type === "RECEIVE";
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* Movement Code */}
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        {m.code}
                      </td>

                      {/* Operation Type */}
                      <td className="p-3.5">
                        {isReceive ? (
                          <span className="inline-flex items-center gap-1 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-md font-bold uppercase font-mono">
                            <ArrowDownLeft size={11} /> INTAKE
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] bg-indigo-50 text-brand-purple border border-indigo-200 px-2 py-0.5 rounded-md font-bold uppercase font-mono">
                            <ArrowUpRight size={11} /> OUTTAKE
                          </span>
                        )}
                      </td>

                      {/* Transacted Quantity */}
                      <td className="p-3.5">
                        <span className={`font-mono font-bold text-sm ${
                          isReceive ? "text-emerald-700" : "text-brand-purple"
                        }`}>
                          {isReceive ? "+" : "-"}{m.quantity.toLocaleString()} {material.unit}
                        </span>
                      </td>

                      {/* Worksite / PO Reference */}
                      <td className="p-3.5">
                        <span className="font-bold text-slate-800 block">
                          {m.reference || "Direct Depot Transaction"}
                        </span>
                        {m.notes && (
                          <span className="text-[11px] text-slate-500 block mt-0.5 truncate max-w-sm">
                            {m.notes}
                          </span>
                        )}
                      </td>

                      {/* Operator / User */}
                      <td className="p-3.5">
                        <span className="font-semibold text-slate-700 block">
                          {m.createdBy || "Authorized Storekeeper"}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono">
                          {m.reference || m.type}
                        </span>
                      </td>

                      {/* Timestamp */}
                      <td className="p-3.5 text-brand-text-secondary font-mono text-[11px]">
                        {formatSafe(m.createdAt, "yyyy-MM-dd HH:mm")}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
