import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  FileCode2, Plus, Search, Building2, CheckCircle2, Clock, 
  DollarSign, FileText, ArrowRight, Eye, Send, CheckSquare, 
  History, FileCheck2, Download, TrendingUp
} from "lucide-react";
import axios from "axios";
import { clsx } from "clsx";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  Pagination 
} from "./SharedComponents";
import { useLanguage } from "../lib/i18n";

export default function ProposalsList() {
  const { isRtl } = useLanguage();
  const [proposals, setProposals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const pageSize = 25;

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      axios.get(`/api/proposals?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}`)
        .then((res) => {
          if (res.data && res.data.items) {
            setProposals(res.data.items);
            setTotalItems(res.data.total || 0);
          } else {
            setProposals(Array.isArray(res.data) ? res.data : []);
            setTotalItems(Array.isArray(res.data) ? res.data.length : 0);
          }
          setLoading(false);
        })
        .catch(() => {
          setError("Failed to load proposals.");
          setProposals([]);
          setLoading(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchQuery]);
  
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const filteredProposals = proposals.filter((p) => {
    if (statusFilter === "ALL") return true;
    if (statusFilter === "DRAFT_COSTING") {
      return ["DRAFT", "ESTIMATION", "COSTING"].includes(p.status);
    }
    if (statusFilter === "PENDING_APPROVAL") {
      return ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION"].includes(p.status);
    }
    if (statusFilter === "SUBMITTED") {
      return ["SUBMITTED", "UNDER_REVIEW"].includes(p.status);
    }
    if (statusFilter === "WON") {
      return ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"].includes(p.status);
    }
    if (statusFilter === "LOST") {
      return ["LOST", "REJECTED"].includes(p.status);
    }
    return p.status === statusFilter;
  });

  const totalValue = proposals.reduce((acc, p) => acc + (parseFloat(p.value) || 0), 0);
  const draftCount = proposals.filter((p) => ["DRAFT", "ESTIMATION", "COSTING"].includes(p.status)).length;
  const pendingCount = proposals.filter((p) => ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION", "SUBMITTED", "UNDER_REVIEW"].includes(p.status)).length;
  const wonCount = proposals.filter((p) => ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"].includes(p.status)).length;

  const getStatusBadgeVariant = (status: string): "purple" | "info" | "success" | "warning" | "error" | "neutral" => {
    switch (status) {
      case "WON":
      case "CONVERTED":
      case "CONVERTED_TO_CONTRACT":
        return "success";
      case "APPROVED":
      case "READY_FOR_SUBMISSION":
        return "info";
      case "PENDING_APPROVAL":
      case "INTERNAL_APPROVAL_PENDING":
      case "SUBMITTED":
      case "UNDER_REVIEW":
        return "warning";
      case "LOST":
      case "REJECTED":
        return "error";
      case "DRAFT":
      case "COSTING":
      case "ESTIMATION":
        return "purple";
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header Section */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: isRtl ? "الشؤون التجارية والعقود" : "Commercial & Contracts" },
            { label: isRtl ? "مصفوفة العروض" : "Proposals Matrix" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <FileCode2 size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isRtl ? "مصفوفة العروض التجارية والمناقصات" : "Commercial Proposals & Bids Matrix"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isRtl
                  ? "إدارة عروض الأسعار والمناقصات، واعتمادات الهوامش التنفيذية، وتقديم العروض للعملاء، والتحويل إلى عقود"
                  : "Manage comprehensive tender quotations, executive margin approvals, client submissions, and contract transitions"}
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => navigate("/proposals/new")}
          >
            {isRtl ? "إنشاء عرض سعر جديد" : "Create New Proposal"}
          </ActionButton>
        </div>
      </div>

      {/* 4-Card KPI Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title={isRtl ? "إجمالي قيمة العروض" : "Total Pipeline Value"}
          value={`SAR ${totalValue.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: isRtl ? `${totalItems || proposals.length} إجمالي العروض` : `${totalItems || proposals.length} Total Proposals`, isPositive: true }}
        />
        <SummaryCard
          title={isRtl ? "مسودات وتسعير" : "Draft & Costing"}
          value={draftCount}
          icon={FileText}
          color="slate"
          trend={{ value: isRtl ? "مرحلة الإعداد" : "Formulation Stage", isPositive: true }}
        />
        <SummaryCard
          title={isRtl ? "قيد الاعتماد والمرسلة" : "Pending Approval & Submitted"}
          value={pendingCount}
          icon={Clock}
          color="amber"
          trend={{ value: isRtl ? "قيد المراجعة التنفيذية/العميل" : "In Executive/Client Review", isPositive: true }}
        />
        <SummaryCard
          title={isRtl ? "العروض الفائزة" : "Won Proposals"}
          value={wonCount}
          icon={CheckCircle2}
          color="green"
          trend={{ value: isRtl ? "جاهزة للتحويل إلى عقد" : "Ready for Contract Handover", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Panel */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-brand-border bg-slate-50/50 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md w-full">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isRtl ? "ابحث بالرمز أو العنوان أو اسم العميل..." : "Search by code, title, or client entity name..."}
                className="w-full h-9 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-[13px] font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>
            <div className="text-xs font-medium text-slate-500">
              {isRtl ? (
                <>عرض <span className="text-slate-900 font-semibold">{filteredProposals.length}</span> من {totalItems || proposals.length} سجل</>
              ) : (
                <>Showing <span className="text-slate-900 font-semibold">{filteredProposals.length}</span> of {totalItems || proposals.length} records</>
              )}
            </div>
          </div>

          {/* Segmented Status Tabs */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {[
              { id: "ALL", label: isRtl ? "جميع العروض" : "All Proposals" },
              { id: "DRAFT_COSTING", label: isRtl ? "مسودات وتسعير" : "Draft & Costing" },
              { id: "PENDING_APPROVAL", label: isRtl ? "قيد الاعتماد" : "Pending Approval" },
              { id: "SUBMITTED", label: isRtl ? "مرسلة للعميل" : "Submitted" },
              { id: "WON", label: isRtl ? "فائزة" : "Won" },
              { id: "LOST", label: isRtl ? "مرفوضة / مؤرشفة" : "Lost / Archived" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={clsx(
                  "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer border",
                  statusFilter === tab.id
                    ? "bg-brand-purple text-white border-brand-purple shadow-xs"
                    : "bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 border-brand-border"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Proposals Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "رمز العرض" : "Proposal Code"}</th>
                <th className="px-3 py-3 text-start">{isRtl ? "عنوان المشروع / العرض" : "Project / Quotation Title"}</th>
                <th className="px-3 py-3 text-start">{isRtl ? "العميل / الشريك" : "Client Partner"}</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">{isRtl ? "الهامش المستهدف" : "Target Margin"}</th>
                <th className="px-3 py-3 text-end whitespace-nowrap">{isRtl ? "القيمة الإجمالية (ر.س)" : "Total Value (SAR)"}</th>
                <th className="px-3 py-3 text-start whitespace-nowrap">{isRtl ? "الحالة" : "Status"}</th>
                <th className="px-3 py-3 text-end">{isRtl ? "إجراءات العرض" : "Pipeline Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <div className="animate-spin text-brand-purple w-6 h-6 border-2 border-current border-t-transparent rounded-full" />
                      <p className="text-slate-500 font-medium text-xs">{isRtl ? "جارٍ تحميل العروض التجارية..." : "Loading commercial proposals..."}</p>
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-rose-600 bg-rose-50/50 text-xs font-semibold">
                    {error}
                  </td>
                </tr>
              ) : filteredProposals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-14 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center text-slate-500 mb-3">
                        <FileCode2 size={22} />
                      </div>
                      <h3 className="text-slate-900 font-semibold text-sm mb-1">{isRtl ? "لا توجد عروض أسعار" : "No Proposals Found"}</h3>
                      <p className="text-slate-500 text-xs max-w-sm mx-auto mb-4">
                        {isRtl
                          ? "لا توجد عروض مطابقة لمعايير البحث أو الفلتر. أنشئ عرض سعر جديد للبدء."
                          : "No proposals match your search or active filter. Create a new quotation to get started."}
                      </p>
                      <ActionButton variant="primary" icon={Plus} onClick={() => navigate("/proposals/new")}>
                        {isRtl ? "إنشاء عرض سعر جديد" : "Create New Proposal"}
                      </ActionButton>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredProposals.map((prop) => (
                  <tr 
                    key={prop.id} 
                    className="hover:bg-slate-50/70 transition-colors group cursor-pointer"
                    onClick={() => navigate(`/proposals/${prop.id}`)}
                  >
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="text-xs font-semibold text-brand-purple font-mono bg-indigo-50/70 px-2 py-0.5 rounded-md border border-indigo-100">
                        {prop.code}
                      </span>
                    </td>
                    <td className="px-3 py-3 max-w-[220px] whitespace-normal">
                      <span className="font-semibold text-slate-900 text-xs leading-snug group-hover:text-brand-purple transition-colors block line-clamp-2">
                        {prop.title}
                      </span>
                      {prop.description && (
                        <span className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                          {prop.description}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 max-w-[170px] whitespace-normal">
                      <div className="flex items-start gap-1.5">
                        <Building2 size={13} className="text-slate-400 shrink-0 mt-0.5" />
                        <span className="text-xs font-semibold text-slate-800 leading-snug line-clamp-2">
                          {prop.client?.name || (isRtl ? "عميل شركات" : "Corporate Client")}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-100 text-slate-700">
                        {prop.targetMargin ? `${prop.targetMargin}%` : "—"}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-end font-mono font-semibold text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      SAR {(prop.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge 
                        status={prop.status.replace(/_/g, " ")} 
                        variant={getStatusBadgeVariant(prop.status)} 
                      />
                    </td>
                    <td className="px-3 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap items-center justify-end gap-1 max-w-[220px] ms-auto">
                        <Link
                          to={`/proposals/${prop.id}`}
                          className="px-2 py-1 text-[11px] font-semibold text-brand-purple bg-indigo-50/70 hover:bg-indigo-100 rounded-md border border-indigo-100 transition-colors whitespace-nowrap"
                          title={isRtl ? "عرض الملف" : "View Dossier"}
                        >
                          {isRtl ? "الملف" : "Dossier"}
                        </Link>
                        <Link
                          to={`/proposals/${prop.id}/approval`}
                          className="px-2 py-1 text-[11px] font-semibold text-slate-700 hover:text-amber-800 hover:bg-amber-50 rounded-md border border-brand-border transition-colors whitespace-nowrap"
                          title={isRtl ? "الاعتماد التنفيذي" : "Executive Approval"}
                        >
                          {isRtl ? "اعتماد" : "Approval"}
                        </Link>
                        {["WON", "ACCEPTED"].includes(prop.status) ? (
                          <Link
                            to={`/proposals/${prop.id}/convert-to-contract`}
                            className="px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-200 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            {isRtl ? "عقد" : "Contract"} <ArrowRight size={11} className={isRtl ? "rotate-180" : ""} />
                          </Link>
                        ) : (
                          <Link
                            to={`/proposals/${prop.id}/submission`}
                            className="px-2 py-1 text-[11px] font-semibold text-slate-700 hover:text-blue-700 hover:bg-blue-50 rounded-md border border-brand-border transition-colors whitespace-nowrap"
                            title={isRtl ? "إرسال العرض" : "Dispatch Submission"}
                          >
                            {isRtl ? "إرسال" : "Submit"}
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <Pagination
          currentPage={currentPage}
          totalPages={Math.max(1, Math.ceil(totalItems / pageSize))}
          totalItems={totalItems || proposals.length}
          pageSize={pageSize}
          onPageChange={(page) => setCurrentPage(page)}
        />
      </div>
    </div>
  );
}
