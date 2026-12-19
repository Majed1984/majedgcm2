import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { 
  Briefcase, 
  Search, 
  Plus, 
  Building2, 
  Download, 
  Clock, 
  CheckCircle2, 
  GitFork, 
  DollarSign, 
  Eye,
  RefreshCw,
  Filter,
  HardHat,
  MoreHorizontal
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination,
  ActionButton
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";
import { useLanguage } from "../lib/i18n";

const getRole = () => sessionRoleValue() || "Viewer";

export default function ContractsList() {
  const { isRtl } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "finance_totals");

  const [contracts, setContracts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Search & Filters
  const [searchTerm, setSearchTerm] = useState("");
  const activeTypeTab = searchParams.get("type") || "ALL";
  const activeStatusFilter = searchParams.get("status") || "ALL";

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const pageSize = 10;

  const fetchContracts = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get("/api/contracts");
      const list = Array.isArray(res.data) 
        ? res.data 
        : (Array.isArray(res.data?.items) ? res.data.items : []);
      setContracts(list);
    } catch (err: any) {
      console.error(err);
      setError("Failed to load contracts portfolio. Please refresh or check connection.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = async (contractId: string) => {
    try {
      const resourcePath = `/api/contracts/${contractId}/pdf`;
      const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
      const scopedToken = tokenRes.data.downloadToken;
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setError(err?.response?.data?.error || "Failed to generate secure contract PDF link.");
    }
  };

  useEffect(() => {
    fetchContracts();
  }, []);

  const handleTypeTabChange = (type: string) => {
    const newParams = new URLSearchParams(searchParams);
    if (type === "ALL") {
      newParams.delete("type");
    } else {
      newParams.set("type", type);
    }
    setSearchParams(newParams);
    setCurrentPage(1);
  };

  const handleStatusFilterChange = (status: string) => {
    const newParams = new URLSearchParams(searchParams);
    if (status === "ALL") {
      newParams.delete("status");
    } else {
      newParams.set("status", status);
    }
    setSearchParams(newParams);
    setCurrentPage(1);
  };

  // Filtering Logic
  const filteredContracts = useMemo(() => {
    return contracts.filter((c) => {
      // Type Filter
      if (activeTypeTab !== "ALL") {
        const cType = (c.type || "Project").toLowerCase();
        const targetType = activeTypeTab.toLowerCase();
        if (targetType === "project" && !cType.includes("project")) return false;
        if (targetType === "manpower" && !cType.includes("manpower")) return false;
        if (targetType === "equipment" && !cType.includes("equipment") && !cType.includes("fleet")) return false;
        if (targetType === "materials" && !cType.includes("material") && !cType.includes("supply")) return false;
      }

      // Status Filter
      if (activeStatusFilter !== "ALL") {
        if ((c.status || "DRAFT").toUpperCase() !== activeStatusFilter.toUpperCase()) {
          return false;
        }
      }

      // Search Term Filter
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const codeMatch = (c.code || "").toLowerCase().includes(term);
        const titleMatch = (c.title || "").toLowerCase().includes(term);
        const clientMatch = (c.client?.name || "").toLowerCase().includes(term);
        const descMatch = (c.description || "").toLowerCase().includes(term);
        return codeMatch || titleMatch || clientMatch || descMatch;
      }

      return true;
    });
  }, [contracts, activeTypeTab, activeStatusFilter, searchTerm]);

  // KPIs
  const kpiData = useMemo(() => {
    const totalPortfolioValue = contracts.reduce((acc, c) => acc + (parseFloat(c.value) || 0), 0);
    const draftAndReviewCount = contracts.filter((c) => ["DRAFT", "PENDING_APPROVAL"].includes(c.status)).length;
    const activeContractsCount = contracts.filter((c) => c.status === "ACTIVE").length;
    const scopeRoutedCount = contracts.filter((c) => c.status === "ACTIVE" || (c.projects && c.projects.length > 0)).length;

    return {
      totalValue: totalPortfolioValue,
      draftAndReview: draftAndReviewCount,
      activeContracts: activeContractsCount,
      scopeRouted: scopeRoutedCount
    };
  }, [contracts]);

  // Paginated Slices
  const totalItems = filteredContracts.length;
  const paginatedContracts = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredContracts.slice(start, start + pageSize);
  }, [filteredContracts, currentPage, pageSize]);

  // Status badge styling helper
  const getContractBadgeVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
        return "success";
      case "APPROVED":
        return "purple";
      case "PENDING_APPROVAL":
        return "warning";
      case "REJECTED":
      case "CANCELLED":
        return "error";
      case "DRAFT":
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Contracts & Scope" }]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Briefcase size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                Commercial Contracts & Scope
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Manage legally executed client master service agreements, scope division routing, and project execution handovers
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={fetchContracts}
            className="p-2 text-slate-500 hover:text-slate-900 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            title="Refresh Portfolio"
          >
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          </button>
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => navigate("/contracts/new")}
          >
            New Contract
          </ActionButton>
        </div>
      </div>

      {/* Metric KPI Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Contract Portfolio"
          value={
            isFinancialMasked 
              ? "[RESTRICTED]" 
              : `SAR ${kpiData.totalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title="Draft / Legal Review"
          value={kpiData.draftAndReview}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Active Executed Contracts"
          value={kpiData.activeContracts}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Scope Routed to Operations"
          value={kpiData.scopeRouted}
          icon={GitFork}
          color="blue"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Toolbar */}
      <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Live Search */}
          <div className="relative flex-1 max-w-md w-full">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} />
            <input
              type="text"
              placeholder="Search by contract code, title, client name..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full h-9 ps-9 pe-3 text-xs sm:text-[13px] bg-slate-50/70 border border-brand-border rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all font-medium text-slate-900 placeholder-slate-400"
            />
          </div>

          {/* Segmented Type Tabs */}
          <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl max-w-full">
            {[
              { id: "ALL", label: isRtl ? "جميع العقود" : "All Contracts" },
              { id: "project", label: isRtl ? "عقود مشاريع" : "Project" },
              { id: "manpower", label: isRtl ? "قوى عاملة" : "Manpower" },
              { id: "equipment", label: isRtl ? "معدات" : "Equipment" },
              { id: "materials", label: isRtl ? "مواد" : "Materials" }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => handleTypeTabChange(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  activeTypeTab === tab.id
                    ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-semibold shrink-0 me-1">
            <Filter size={13} />
            <span>{isRtl ? "الحالة:" : "Status:"}</span>
          </div>
          {[
            { id: "ALL", label: isRtl ? "جميع الحالات" : "All Statuses" },
            { id: "DRAFT", label: isRtl ? "مسودة" : "Draft" },
            { id: "PENDING_APPROVAL", label: isRtl ? "قيد الاعتماد" : "Pending Approval" },
            { id: "APPROVED", label: isRtl ? "معتمد" : "Approved" },
            { id: "ACTIVE", label: isRtl ? "نشط" : "Active" },
            { id: "REJECTED", label: isRtl ? "مرفوض" : "Rejected" },
            { id: "COMPLETED", label: isRtl ? "مكتمل" : "Completed" }
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => handleStatusFilterChange(pill.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer border ${
                activeStatusFilter === pill.id
                  ? "bg-brand-purple text-white border-brand-purple shadow-xs"
                  : "bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-brand-border"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Enterprise Data Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "رمز العقد" : "Contract Code"}</th>
                <th className="px-3 py-3 text-start">{isRtl ? "عنوان العقد والنطاق" : "Contract Title & Scope"}</th>
                <th className="px-3 py-3 text-start">{isRtl ? "العميل / الشريك" : "Client / Partner"}</th>
                <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "النوع" : "Type"}</th>
                <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "القيمة (ر.س)" : "Value (SAR)"}</th>
                <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "الحالة" : "Status"}</th>
                <th className="px-3 py-3 text-end">{isRtl ? "إجراءات سير العمل" : "Workflow Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <div className="w-6 h-6 border-2 border-brand-purple border-t-transparent rounded-full animate-spin" />
                      <p className="text-xs font-medium text-slate-500">{isRtl ? "جارٍ تحميل سجل العقود..." : "Loading contracts ledger..."}</p>
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-rose-600 bg-rose-50/50">
                    <p className="text-xs font-semibold">{error}</p>
                  </td>
                </tr>
              ) : paginatedContracts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8">
                    <EmptyState
                      icon={Briefcase}
                      title="No Contracts Found"
                      description={
                        searchTerm || activeTypeTab !== "ALL" || activeStatusFilter !== "ALL"
                          ? "No contracts match your current filter parameters. Reset filters to view all."
                          : "No contracts have been executed yet. Convert from a won proposal or create a direct contract."
                      }
                      action={
                        <button
                          onClick={() => navigate("/contracts/new")}
                          className="px-4 py-2 bg-brand-purple text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-colors shadow-xs cursor-pointer"
                        >
                          {isRtl ? "عقد جديد" : "New Contract"}
                        </button>
                      }
                    />
                  </td>
                </tr>
              ) : (
                paginatedContracts.map((contract) => (
                  <tr
                    key={contract.id}
                    onClick={() => navigate(`/contracts/${contract.id}`)}
                    className="hover:bg-slate-50/70 transition-colors group cursor-pointer"
                  >
                    {/* Contract Code */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="font-mono font-semibold text-xs text-brand-purple bg-indigo-50/70 px-2 py-0.5 rounded-md border border-indigo-100">
                        {contract.code}
                      </span>
                    </td>

                    {/* Title */}
                    <td className="px-3 py-3 max-w-[210px] whitespace-normal">
                      <span className="font-semibold text-slate-900 group-hover:text-brand-purple transition-colors block text-xs leading-snug line-clamp-2">
                        {contract.title}
                      </span>
                      {contract.description && (
                        <span className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                          {contract.description}
                        </span>
                      )}
                    </td>

                    {/* Client */}
                    <td className="px-3 py-3 max-w-[160px] whitespace-normal">
                      <div className="flex items-start gap-1.5 font-semibold text-slate-800 text-xs">
                        <Building2 size={13} className="text-slate-400 shrink-0 mt-0.5" />
                        <span className="leading-snug line-clamp-2">{contract.client?.name || (isRtl ? "عميل شركات" : "Corporate Client")}</span>
                      </div>
                    </td>

                    {/* Type */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/80">
                        {contract.type || "Project"}
                      </span>
                    </td>

                    {/* Value */}
                    <td className="px-3 py-3 text-end font-mono text-xs font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                      {isFinancialMasked ? (
                        <span className="text-slate-400 font-medium">[RESTRICTED]</span>
                      ) : (
                        `SAR ${(parseFloat(contract.value) || 0).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2
                        })}`
                      )}
                    </td>

                    {/* Status */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge
                        variant={getContractBadgeVariant(contract.status)}
                        status={(contract.status || "DRAFT").replace(/_/g, " ")}
                      />
                    </td>

                    {/* Workflow Step Actions: 1 Status-Relevant Primary CTA + Compact Menu */}
                    <td className="px-3 py-3 text-end relative" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {contract.status === "PENDING_APPROVAL" ? (
                          <Link
                            to={`/contracts/${contract.id}/approval`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "اعتماد" : "Approval"}
                          </Link>
                        ) : contract.status === "APPROVED" ? (
                          <Link
                            to={`/contracts/${contract.id}/activate`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "تفعيل" : "Activate"}
                          </Link>
                        ) : contract.status === "ACTIVE" ? (
                          <Link
                            to={`/projects/new?contractId=${contract.id}`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-brand-purple bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200/80 rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <HardHat size={11} />
                            <span>{isRtl ? "مشروع ←" : "Project →"}</span>
                          </Link>
                        ) : (
                          <Link
                            to={`/contracts/${contract.id}`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-brand-border rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Eye size={11} />
                            <span>{isRtl ? "عرض" : "View"}</span>
                          </Link>
                        )}

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenMenuId(openMenuId === contract.id ? null : contract.id)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 bg-white border border-brand-border rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
                            title={isRtl ? "المزيد من الإجراءات" : "More Actions"}
                          >
                            <MoreHorizontal size={13} />
                          </button>

                          {openMenuId === contract.id && (
                            <div className="absolute end-0 mt-1 w-44 bg-white border border-brand-border rounded-xl shadow-lg py-1 z-20 text-start text-xs">
                              <Link
                                to={`/contracts/${contract.id}`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-1.5 text-slate-700 hover:bg-slate-50 font-medium"
                              >
                                <Eye size={12} /> {isRtl ? "عرض الملف" : "View Dossier"}
                              </Link>
                              <Link
                                to={`/contracts/${contract.id}/approval`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-1.5 text-amber-800 hover:bg-amber-50 font-medium"
                              >
                                {isRtl ? "الاعتماد القانوني" : "Approval Gate"}
                              </Link>
                              <Link
                                to={`/contracts/${contract.id}/activate`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-1.5 text-emerald-700 hover:bg-emerald-50 font-medium"
                              >
                                {isRtl ? "تفعيل العقد" : "Activate Contract"}
                              </Link>
                              <Link
                                to={`/contracts/${contract.id}/scope-routing`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-1.5 text-blue-700 hover:bg-blue-50 font-medium"
                              >
                                <GitFork size={12} /> {isRtl ? "توجيه النطاق" : "Scope Routing"}
                              </Link>
                              <Link
                                to={`/projects/new?contractId=${contract.id}`}
                                onClick={() => setOpenMenuId(null)}
                                className="flex items-center gap-2 px-3 py-1.5 text-brand-purple hover:bg-indigo-50 font-medium"
                              >
                                <HardHat size={12} /> {isRtl ? "إطلاق مشروع" : "Launch Project"}
                              </Link>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  handleDownloadPdf(contract.id);
                                }}
                                className="w-full text-start flex items-center gap-2 px-3 py-1.5 text-slate-700 hover:bg-slate-50 border-t border-slate-100 mt-1 pt-1.5 font-medium cursor-pointer"
                              >
                                <Download size={12} /> {isRtl ? "تحميل PDF" : "Download PDF"}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {!loading && !error && filteredContracts.length > 0 && (
          <Pagination
            currentPage={currentPage}
            totalPages={Math.ceil(totalItems / pageSize)}
            totalItems={totalItems}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
          />
        )}
      </div>
    </div>
  );
}
