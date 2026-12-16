import { enquiryClassificationLabel, ENQUIRY_CATEGORIES } from "../lib/enquiryClassification";
import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  FileText, Clock, Activity, CheckCircle2, 
  Search, Plus, Building, Hash, 
  ArrowRight, ShieldCheck, Users, Eye, 
  ChevronRight, ChevronLeft, MoreHorizontal
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { useLanguage } from "../lib/i18n";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  Pagination 
} from "./SharedComponents";

export default function RfqList() {
  const { isRtl } = useLanguage();
  const [kpis, setKpis] = useState({ total: 0, pending: 0, sourcing: 0, won: 0 });
  const [reloadKey, setReloadKey] = useState(0);
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  
  const [categoryFilter, setCategoryFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const pageSize = 15;

  // Segmented Type Tabs & Status Filters
  const [typeFilter, setTypeFilter] = useState<"ALL" | "INBOUND" | "OUTBOUND">("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      axios.get("/api/rfqs", { signal: controller.signal, params: { page: currentPage, pageSize, search: searchQuery, enquiryCategory: categoryFilter || undefined, type: typeFilter === "ALL" ? undefined : typeFilter, status: statusFilter === "ALL" ? undefined : statusFilter } })
        .then((res) => {
          if (!active) return;
          setError(null);
          setKpis(res.data.summary || { total: 0, pending: 0, sourcing: 0, won: 0 });
          if (res.data && res.data.items) {
            setRfqs(res.data.items);
            setTotalItems(res.data.total || 0);
          } else {
            setRfqs(Array.isArray(res.data) ? res.data : []);
            setTotalItems(Array.isArray(res.data) ? res.data.length : 0);
          }
          setLoading(false);
        })
        .catch(() => {
          if (!active) return;
          setKpis({ total: 0, pending: 0, sourcing: 0, won: 0 });
          setTotalItems(0);
          setError("Failed to load commercial enquiries registry.");
          setRfqs([]);
          setLoading(false);
        });
    }, 300);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [currentPage, searchQuery, categoryFilter, typeFilter, statusFilter, reloadKey]);

  const filteredRfqs = rfqs;

  const getStatusVariant = (status: string): "warning" | "info" | "success" | "neutral" | "error" => {
    switch (status) {
      case "Pending Review":
      case "Internal Approval Pending":
        return "warning";
      case "Assigned":
      case "On Sourcing":
      case "Proposal Preparation":
        return "info";
      case "Ready for Submission":
      case "Submitted":
      case "Accepted":
      case "Closed Won":
        return "success";
      case "Revision Stage":
      case "Closed Lost":
      case "Declined":
        return "error";
      default:
        return "neutral";
    }
  };

  const categoryLabelAr: Record<string, string> = {
    MANPOWER: "القوى العاملة",
    EQUIPMENT: "المعدات",
    MATERIAL: "المواد",
    PROJECT: "المشاريع",
  };

  return (
    <div className="w-full space-y-6 animate-fade-in pb-12">
      {/* Top Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: isRtl ? "المبيعات وعلاقات العملاء" : "Sales & CRM", href: "/rfqs" },
            { label: isRtl ? "الاستفسارات وطلبات التسعير" : "Enquiries & RFQs" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isRtl ? "الاستفسارات وطلبات التسعير" : "Commercial Enquiries & RFQs"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isRtl
                  ? "إدارة متكاملة لاستلام طلبات التسعير، الفحص الفني، استفسارات التوريد، وتحويلها إلى عروض أسعار."
                  : "End-to-end management of client RFQ reception, technical screening, sourcing inquiries, and quotation conversion."}
              </p>
            </div>
          </div>
        </div>

        <Link to="/rfqs/new" className="shrink-0">
          <ActionButton variant="primary" icon={Plus}>
            {isRtl ? "تسجيل استفسار جديد" : "Log New Enquiry"}
          </ActionButton>
        </Link>
      </div>

      {/* Metric KPI Cards (SummaryCardGrid & SummaryCard) */}
      <div className="space-y-2">
        <p className="text-xs text-slate-500" aria-live="polite">
          {isRtl
            ? "تشمل الأعداد جميع الاستفسارات المطابقة للفلاتر النشطة."
            : "Counts cover all enquiries matching the active filters."}
        </p>
        <SummaryCardGrid>
          <SummaryCard 
            title={isRtl ? "إجمالي الاستفسارات" : "Total Enquiries"}
            value={loading || error ? "—" : kpis.total}
            icon={FileText}
            color="purple"
          />
          <SummaryCard 
            title={isRtl ? "بانتظار التأهيل" : "Pending Qualification"}
            value={loading || error ? "—" : kpis.pending}
            icon={Clock}
            color="amber"
          />
          <SummaryCard 
            title={isRtl ? "قيد التوريد والتسعير" : "In Sourcing & Costing"}
            value={loading || error ? "—" : kpis.sourcing}
            icon={Activity}
            color="blue"
          />
          <SummaryCard 
            title={isRtl ? "مغلقة - فائزة" : "Closed Won"}
            value={loading || error ? "—" : kpis.won}
            icon={CheckCircle2}
            color="green"
          />
        </SummaryCardGrid>
      </div>

      {/* Search & Segmented Filtering Bar */}
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3.5">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          {/* Live Search Input */}
          <div className="relative flex-1 w-full min-w-0">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} />
            <input 
              type="text" 
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={
                isRtl
                  ? "ابحث برمز المناقصة أو عنوان المشروع أو اسم العميل..."
                  : "Search Enquiries by tender code, project title, or client partner name..."
              }
              className="w-full h-9 ps-9 pe-3 bg-slate-50/70 border border-brand-border rounded-lg text-xs sm:text-[13px] font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 shrink-0 w-full lg:w-auto min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto min-w-0">
              <label htmlFor="enquiry-category-filter" className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                {isRtl ? "نوع الاستفسار" : "Enquiry Type"}
              </label>
              <select
                id="enquiry-category-filter"
                value={categoryFilter}
                onChange={e => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full sm:w-auto min-w-0 h-9 px-3 border border-brand-border rounded-lg text-xs sm:text-[13px] font-medium text-slate-700 bg-white hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple cursor-pointer transition-colors"
              >
                <option value="">{isRtl ? "جميع أنواع الاستفسارات" : "All enquiry types"}</option>
                {ENQUIRY_CATEGORIES.map(item => (
                  <option key={item.value} value={item.value}>
                    {isRtl ? (categoryLabelAr[item.value] || item.label) : item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-500 font-medium whitespace-nowrap">
              {isRtl ? (
                <>عرض <strong className="font-semibold text-slate-900">{filteredRfqs.length}</strong> من {totalItems || rfqs.length} سجل</>
              ) : (
                <>Showing <strong className="font-semibold text-slate-900">{filteredRfqs.length}</strong> of {totalItems || rfqs.length} records</>
              )}
            </div>
          </div>
        </div>

        {/* Segmented Type Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          {[
            { id: "ALL", label: isRtl ? "جميع الاستفسارات" : "All Enquiries", count: rfqs.length },
            { id: "INBOUND", label: isRtl ? "استفسارات واردة" : "Inbound RFQs", count: rfqs.filter(r => r.type === "INBOUND").length },
            { id: "OUTBOUND", label: isRtl ? "مناقصات الموردين الصادرة" : "Outbound Vendor Tenders", count: rfqs.filter(r => r.type === "OUTBOUND").length }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setTypeFilter(tab.id as any);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer border ${
                typeFilter === tab.id
                  ? "bg-indigo-50 text-brand-purple border-indigo-200"
                  : "bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border-transparent"
              }`}
            >
              <span>{tab.label}</span>
              <span className={`text-[11px] px-1.5 py-0.5 rounded-full font-semibold tabular-nums ${
                typeFilter === tab.id ? "bg-brand-purple text-white" : "bg-slate-200/80 text-slate-700"
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {[
            { id: "ALL", label: isRtl ? "جميع الحالات" : "All Statuses" },
            { id: "Pending Review", label: isRtl ? "بانتظار المراجعة" : "Pending Review" },
            { id: "Accepted", label: isRtl ? "مقبول" : "Accepted" },
            { id: "Assigned", label: isRtl ? "تم التعيين" : "Assigned" },
            { id: "On Sourcing", label: isRtl ? "قيد التوريد" : "On Sourcing" },
            { id: "Proposal Preparation", label: isRtl ? "إعداد العرض" : "Proposal Preparation" },
            { id: "Closed Won", label: isRtl ? "مغلق - فائز" : "Closed Won" },
            { id: "Closed Lost", label: isRtl ? "مغلق - خاسر" : "Closed Lost" },
          ].map(pill => (
            <button
              key={pill.id}
              type="button"
              onClick={() => {
                setStatusFilter(pill.id);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer border ${
                statusFilter === pill.id
                  ? "bg-brand-purple text-white border-brand-purple shadow-xs"
                  : "bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-brand-border"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Standardized Data Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="px-3 py-3 font-semibold text-start whitespace-nowrap">{isRtl ? "رمز الاستفسار" : "Enquiry Code"}</th>
                <th scope="col" className="px-3 py-3 font-semibold text-start whitespace-nowrap">{isRtl ? "نوع الاستفسار" : "Enquiry Type"}</th>
                <th className="px-3 py-3 font-semibold text-start">{isRtl ? "عنوان المشروع / الاستفسار" : "Project / Inquiry Title"}</th>
                <th className="px-3 py-3 font-semibold text-start">{isRtl ? "العميل / الشريك" : "Client Partner"}</th>
                <th className="px-3 py-3 font-semibold text-start whitespace-nowrap">{isRtl ? "اتجاه المصدر" : "Source Direction"}</th>
                <th className="px-3 py-3 font-semibold text-start whitespace-nowrap">{isRtl ? "حالة سير العمل" : "Workflow Status"}</th>
                <th className="px-3 py-3 font-semibold text-start whitespace-nowrap">{isRtl ? "تاريخ الاستلام" : "Reception Date"}</th>
                <th className="px-3 py-3 font-semibold text-end">{isRtl ? "إجراءات سير العمل" : "Workflow Step Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-medium text-slate-500">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
                      {isRtl ? "جارٍ تحميل سجلات الاستفسارات..." : "Retrieving enquiry pipeline records..."}
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-rose-600 bg-rose-50/50 text-xs font-semibold">
                    {error}
                    <button type="button" onClick={() => setReloadKey(key => key + 1)} className="ms-3 underline font-semibold cursor-pointer">
                      {isRtl ? "إعادة المحاولة" : "Retry"}
                    </button>
                  </td>
                </tr>
              ) : filteredRfqs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-medium text-slate-500">
                    {isRtl ? "لا توجد استفسارات تجارية مطابقة لمعايير البحث أو الفلتر." : "No commercial enquiries found matching active query or filter criteria."}
                  </td>
                </tr>
              ) : (
                filteredRfqs.map((rfq) => (
                  <tr 
                    key={rfq.id} 
                    className="hover:bg-slate-50/70 transition-colors group cursor-pointer"
                    onClick={() => navigate(`/rfqs/${rfq.id}`)}
                  >
                    {/* Code Monospace Badge */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Link 
                        to={`/rfqs/${rfq.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1 bg-indigo-50/70 border border-indigo-100 px-2 py-0.5 rounded-md"
                      >
                        <Hash size={12} className="text-brand-purple/70" />
                        {rfq.code}
                      </Link>
                    </td>

                    {/* Classification remains visible without opening the enquiry. */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                        rfq.enquiryCategory === 'MANPOWER' ? 'bg-blue-50 text-blue-800 border-blue-200/80'
                        : rfq.enquiryCategory === 'EQUIPMENT' ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                        : rfq.enquiryCategory === 'MATERIAL' ? 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                        : rfq.enquiryCategory === 'PROJECT' ? 'bg-violet-50 text-violet-800 border-violet-200/80'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}>
                        {enquiryClassificationLabel(rfq)}
                      </span>
                    </td>

                    {/* Project / Inquiry Title */}
                    <td className="px-3 py-3 max-w-[220px] whitespace-normal">
                      <Link 
                        to={`/rfqs/${rfq.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-semibold text-slate-900 group-hover:text-brand-purple transition-colors block text-xs leading-snug line-clamp-2"
                      >
                        {rfq.title}
                      </Link>
                      {rfq.description && (
                        <span className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                          {rfq.description}
                        </span>
                      )}
                    </td>

                    {/* Client Partner */}
                    <td className="px-3 py-3 max-w-[165px] whitespace-normal">
                      <div className="flex items-start gap-1.5">
                        <div className="w-5 h-5 rounded-md bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 border border-slate-200/80 mt-0.5">
                          <Building size={11} />
                        </div>
                        <span className="text-xs font-semibold text-slate-800 leading-snug line-clamp-2">
                          {rfq.client?.name || (isRtl ? "عميل شركات" : "Corporate Client")}
                        </span>
                      </div>
                    </td>

                    {/* Scope Type Badge */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                        rfq.type === "OUTBOUND"
                          ? "bg-amber-50 text-amber-800 border-amber-200/80"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                      }`}>
                        {rfq.type === "OUTBOUND" ? (isRtl ? "صادر" : "Outbound") : (isRtl ? "وارد" : "Inbound")}
                      </span>
                    </td>

                    {/* Status Badge */}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge 
                        status={rfq.status || "Pending Review"} 
                        variant={getStatusVariant(rfq.status || "Pending Review")} 
                      />
                    </td>

                    {/* Reception Date */}
                    <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] text-slate-500">
                      {formatSafe(rfq.createdAt, "MMM d, yyyy")}
                    </td>

                    {/* Direct Step Actions: 1 Status-Relevant Primary CTA + Compact Menu */}
                    <td className="px-3 py-3 text-end relative" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {rfq.status === "Pending Review" || rfq.status === "Internal Approval Pending" ? (
                          <Link
                            to={`/rfqs/${rfq.id}/review`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "فحص" : "Screen"}
                          </Link>
                        ) : rfq.status === "Accepted" ? (
                          <Link
                            to={`/rfqs/${rfq.id}/assignment`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "تعيين" : "Assign"}
                          </Link>
                        ) : rfq.status === "Assigned" || rfq.status === "On Sourcing" || rfq.status === "Proposal Preparation" ? (
                          <Link
                            to={`/rfqs/${rfq.id}/transaction`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "التكلفة" : "Costing"}
                          </Link>
                        ) : rfq.status === "Ready for Submission" || rfq.status === "Submitted" || rfq.status === "Closed Won" ? (
                          <Link
                            to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-brand-purple hover:bg-indigo-700 rounded-md transition-colors shadow-xs whitespace-nowrap"
                          >
                            {isRtl ? "عرض ←" : "Proposal →"}
                          </Link>
                        ) : (
                          <Link
                            to={`/rfqs/${rfq.id}`}
                            className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                          >
                            {isRtl ? "الملف" : "Dossier"}
                          </Link>
                        )}

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenMenuId(openMenuId === rfq.id ? null : rfq.id)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 bg-white border border-brand-border rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
                            title={isRtl ? "المزيد" : "More Actions"}
                          >
                            <MoreHorizontal size={13} />
                          </button>

                          {openMenuId === rfq.id && (
                            <div className="absolute end-0 mt-1 w-44 bg-white border border-brand-border rounded-xl shadow-lg py-1 z-20 text-start text-xs">
                              <Link
                                to={`/rfqs/${rfq.id}`}
                                onClick={() => setOpenMenuId(null)}
                                className="block px-3 py-1.5 text-slate-700 hover:bg-slate-50 font-medium"
                              >
                                {isRtl ? "عرض الملف" : "View Dossier"}
                              </Link>
                              <Link
                                to={`/rfqs/${rfq.id}/review`}
                                onClick={() => setOpenMenuId(null)}
                                className="block px-3 py-1.5 text-amber-800 hover:bg-amber-50 font-medium"
                              >
                                {isRtl ? "الفحص الفني" : "Technical Screening"}
                              </Link>
                              <Link
                                to={`/rfqs/${rfq.id}/assignment`}
                                onClick={() => setOpenMenuId(null)}
                                className="block px-3 py-1.5 text-blue-700 hover:bg-blue-50 font-medium"
                              >
                                {isRtl ? "تعيين مسعّر" : "Assign Estimator"}
                              </Link>
                              <Link
                                to={`/rfqs/${rfq.id}/transaction`}
                                onClick={() => setOpenMenuId(null)}
                                className="block px-3 py-1.5 text-emerald-700 hover:bg-emerald-50 font-medium"
                              >
                                {isRtl ? "التكلفة وجدول الكميات" : "Costing Ledger & BoQ"}
                              </Link>
                              <Link
                                to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}
                                onClick={() => setOpenMenuId(null)}
                                className="block px-3 py-1.5 text-brand-purple hover:bg-indigo-50 font-semibold border-t border-slate-100 mt-1 pt-1.5"
                              >
                                {isRtl ? "إنشاء عرض سعر" : "Generate Proposal →"}
                              </Link>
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

        {/* Bottom Pagination */}
        {!loading && !error && totalItems > pageSize && (
          <div className="p-4 border-t border-brand-border bg-slate-50/60">
            <Pagination 
              currentPage={currentPage} 
              totalPages={Math.ceil(totalItems / pageSize)} 
              totalItems={totalItems} 
              pageSize={pageSize} 
              onPageChange={setCurrentPage} 
            />
          </div>
        )}
      </div>
    </div>
  );
}
