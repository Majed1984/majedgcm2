import { enquiryClassificationLabel, ENQUIRY_CATEGORIES } from "../lib/enquiryClassification";
import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  FileText, Clock, Activity, CheckCircle2, 
  Search, Plus, Building, Hash, 
  ArrowRight, ShieldCheck, Users, Eye, 
  ChevronRight, ChevronLeft
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  Pagination 
} from "./SharedComponents";

export default function RfqList() {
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
  
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, typeFilter, statusFilter, categoryFilter]);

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

  return (
    <div className="w-full space-y-6 animate-fade-in pb-12">
      <div><label htmlFor="enquiry-category-filter" className="text-sm font-semibold me-3">Enquiry Type</label><select id="enquiry-category-filter" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className="p-2 border border-slate-200 rounded-lg"><option value="">All enquiry types</option>{ENQUIRY_CATEGORIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[
            { label: "Sales & CRM", href: "/rfqs" },
            { label: "Enquiries & RFQs" }
          ]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <FileText className="text-brand-purple" size={26} />
            Commercial Enquiries & RFQs
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            End-to-end management of client RFQ reception, technical screening, sourcing inquiries, and quotation conversion.
          </p>
        </div>

        <Link to="/rfqs/new">
          <ActionButton variant="primary" icon={Plus}>
            + Log New Enquiry
          </ActionButton>
        </Link>
      </div>

      <p className="text-xs text-slate-500" aria-live="polite">Counts cover all enquiries matching the active filters.</p>
      {/* Metric KPI Cards (SummaryCardGrid & SummaryCard) */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Total Enquiries"
          value={loading || error ? "—" : kpis.total}
          icon={FileText}
          color="purple"
        />
        <SummaryCard 
          title="Pending Qualification"
          value={loading || error ? "—" : kpis.pending}
          icon={Clock}
          color="amber"
        />
        <SummaryCard 
          title="In Sourcing & Costing"
          value={loading || error ? "—" : kpis.sourcing}
          icon={Activity}
          color="blue"
        />
        <SummaryCard 
          title="Closed Won"
          value={loading || error ? "—" : kpis.won}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Bar */}
      <div className="bg-white rounded-2xl border border-brand-border p-4 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row gap-4 items-center justify-between">
          {/* Live Search Input */}
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" size={16} />
            <input 
              type="text" 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Enquiries by tender code, project title, or client partner name..." 
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple"
            />
          </div>

          <div className="text-xs text-brand-text-secondary font-semibold shrink-0">
            Showing <strong className="text-brand-text-primary">{filteredRfqs.length}</strong> of {totalItems || rfqs.length} records
          </div>
        </div>

        {/* Segmented Type Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto border-t border-slate-100 pt-3">
          {[
            { id: "ALL", label: "All Enquiries", count: rfqs.length },
            { id: "INBOUND", label: "Inbound RFQs (استفسارات واردة)", count: rfqs.filter(r => r.type === "INBOUND").length },
            { id: "OUTBOUND", label: "Outbound Vendor Tenders (استفسارات صادرة)", count: rfqs.filter(r => r.type === "OUTBOUND").length }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id as any)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                typeFilter === tab.id
                  ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-transparent"
              }`}
            >
              <span>{tab.label}</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                typeFilter === tab.id ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-700"
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Status Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-1">
          {[
            { id: "ALL", label: "All Statuses" },
            { id: "Pending Review", label: "Pending Review" },
            { id: "Accepted", label: "Accepted" },
            { id: "Assigned", label: "Assigned" },
            { id: "On Sourcing", label: "On Sourcing" },
            { id: "Proposal Preparation", label: "Proposal Preparation" },
            { id: "Closed Won", label: "Closed Won" },
          ].map(pill => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                statusFilter === pill.id
                  ? "bg-brand-purple text-white shadow-xs"
                  : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Standardized Data Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/70 border-b border-brand-border text-[11px] font-bold text-brand-text-secondary uppercase tracking-wider">
                <th className="px-6 py-4 font-bold">Enquiry Code</th>
                <th scope="col" className="px-6 py-4 font-bold">Enquiry Type</th>
                <th className="px-6 py-4 font-bold">Project / Inquiry Title</th>
                <th className="px-6 py-4 font-bold">Client Partner</th>
                <th className="px-6 py-4 font-bold">Source Direction</th>
                <th className="px-6 py-4 font-bold">Workflow Status</th>
                <th className="px-6 py-4 font-bold">Reception Date</th>
                <th className="px-6 py-4 font-bold text-right">Workflow Step Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border text-xs">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-bold text-brand-text-secondary">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
                      Retrieving enquiry pipeline records...
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-rose-600 bg-rose-50/50 text-xs font-semibold">
                    {error}
                    <button type="button" onClick={() => setReloadKey(key => key + 1)} className="ms-3 underline font-semibold">Retry</button>
                  </td>
                </tr>
              ) : filteredRfqs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-semibold text-brand-text-secondary italic">
                    No commercial enquiries found matching active query or filter criteria.
                  </td>
                </tr>
              ) : (
                filteredRfqs.map((rfq) => (
                  <tr 
                    key={rfq.id} 
                    className="hover:bg-slate-50/60 transition-colors group cursor-pointer"
                    onClick={() => navigate(`/rfqs/${rfq.id}`)}
                  >
                    {/* Code Monospace Badge */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <Link 
                        to={`/rfqs/${rfq.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs font-black text-brand-purple hover:underline inline-flex items-center gap-1 bg-indigo-50/60 border border-indigo-100 px-2 py-0.5 rounded-md"
                      >
                        <Hash size={12} className="text-brand-purple/60" />
                        {rfq.code}
                      </Link>
                    </td>

                    {/* Classification remains visible without opening the enquiry. */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        rfq.enquiryCategory === 'MANPOWER' ? 'bg-blue-50 text-blue-800 border-blue-200'
                        : rfq.enquiryCategory === 'EQUIPMENT' ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : rfq.enquiryCategory === 'MATERIAL' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : rfq.enquiryCategory === 'PROJECT' ? 'bg-violet-50 text-violet-800 border-violet-200'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}>
                        {enquiryClassificationLabel(rfq)}
                      </span>
                    </td>

                    {/* Project / Inquiry Title */}
                    <td className="px-6 py-4">
                      <Link 
                        to={`/rfqs/${rfq.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-extrabold text-slate-900 group-hover:text-brand-purple transition-colors block text-xs"
                      >
                        {rfq.title}
                      </Link>
                      {rfq.description && (
                        <span className="text-[11px] text-slate-400 truncate block max-w-sm mt-0.5">
                          {rfq.description}
                        </span>
                      )}
                    </td>

                    {/* Client Partner */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-md bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 border border-slate-200">
                          <Building size={12} />
                        </div>
                        <span className="text-xs font-bold text-slate-800 truncate max-w-[170px]">
                          {rfq.client?.name || "Corporate Client"}
                        </span>
                      </div>
                    </td>

                    {/* Scope Type Badge */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                        rfq.type === "OUTBOUND"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}>
                        {rfq.type === "OUTBOUND" ? "Outbound" : "Inbound"}
                      </span>
                    </td>

                    {/* Status Badge */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <StatusBadge 
                        status={rfq.status || "Pending Review"} 
                        variant={getStatusVariant(rfq.status || "Pending Review")} 
                      />
                    </td>

                    {/* Reception Date */}
                    <td className="px-6 py-4 whitespace-nowrap font-mono text-[11px] text-slate-500">
                      {formatSafe(rfq.createdAt, "MMM d, yyyy")}
                    </td>

                    {/* Direct Step Actions */}
                    <td className="px-6 py-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Link 
                          to={`/rfqs/${rfq.id}`}
                          className="px-2.5 py-1 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                          title="View Dossier"
                        >
                          Dossier
                        </Link>
                        <Link 
                          to={`/rfqs/${rfq.id}/review`}
                          className="px-2.5 py-1 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                          title="Technical Screening"
                        >
                          Screen
                        </Link>
                        <Link 
                          to={`/rfqs/${rfq.id}/assignment`}
                          className="px-2.5 py-1 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
                          title="Assign Estimator"
                        >
                          Assign
                        </Link>
                        <Link 
                          to={`/rfqs/${rfq.id}/transaction`}
                          className="px-2.5 py-1 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                          title="Costing Ledger & BoQ"
                        >
                          Costing
                        </Link>
                        <Link 
                          to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}
                          className="px-2.5 py-1 text-xs font-bold text-white bg-brand-purple hover:bg-indigo-700 rounded-lg transition-colors shadow-xs"
                          title="Generate Proposal"
                        >
                          Proposal →
                        </Link>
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
          <div className="p-4 border-t border-brand-border bg-slate-50/50">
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
