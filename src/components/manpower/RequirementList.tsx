import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  Plus, 
  Search, 
  FileText, 
  Users, 
  Building2, 
  Clock, 
  CheckCircle2, 
  Truck, 
  ArrowRight,
  Briefcase,
  Calendar,
  Layers,
  UserCheck
} from 'lucide-react';
import { formatSafe } from '../../lib/dateUtils';
import { apiFetch } from '../../lib/apiFetch';
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from '../SharedComponents';

export default function RequirementList() {
  const navigate = useNavigate();
  const [requirements, setRequirements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;

  const activeRole = sessionRoleValue();

  const fetchRequirements = () => {
    setLoading(true);
    const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
    apiFetch(`/api/manpower/requirements?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${statusParam}`, {
      headers: { "x-user-role": activeRole }
    })
      .then(res => res.json())
      .then(data => {
        if (data && data.items) {
          setRequirements(data.items);
          setTotalItems(data.total || 0);
        } else {
          const arr = Array.isArray(data) ? data : [];
          setRequirements(arr);
          setTotalItems(arr.length);
        }
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setRequirements([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRequirements();
    }, 300);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, statusFilter, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  const mapStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
      case "FULFILLED":
        return "success";
      case "APPROVED":
      case "IN_SOURCING":
      case "SOURCING":
        return "info";
      case "PENDING_APPROVAL":
      case "DRAFT":
        return "warning";
      case "REJECTED":
      case "CANCELLED":
        return "error";
      default:
        return "neutral";
    }
  };

  // Metrics calculation
  const totalCount = totalItems || requirements.length;
  const sourcingCount = useMemo(() => requirements.filter(r => ['APPROVED', 'IN_SOURCING', 'SOURCING'].includes((r.status || '').toUpperCase())).length, [requirements]);
  const mobilizingCount = useMemo(() => requirements.filter(r => ['RESOURCE_MATCHING', 'MOBILIZATION', 'PENDING_APPROVAL'].includes((r.status || '').toUpperCase())).length, [requirements]);
  const activeCount = useMemo(() => requirements.filter(r => ['ACTIVE', 'FULFILLED'].includes((r.status || '').toUpperCase())).length, [requirements]);

  const statusTabs = [
    { label: "All Demands", value: "ALL" },
    { label: "Draft", value: "DRAFT" },
    { label: "Approved", value: "APPROVED" },
    { label: "In Sourcing", value: "IN_SOURCING" },
    { label: "Active", value: "ACTIVE" },
    { label: "Fulfilled", value: "FULFILLED" }
  ];

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Manpower Requirements" }]} />
          <h1 className="text-2xl font-semibold tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <FileText size={22} />
            </div>
            <span>Manpower Demand Requisitions</span>
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Intake and track trade-certified labor demands, client site allocations, and fulfillment lifecycles
          </p>
        </div>
        <ActionButton
          icon={Plus}
          variant="primary"
          onClick={() => navigate("/manpower/requirements/new")}
        >
          + New Demand Requisition
        </ActionButton>
      </div>

      {/* 4-Card SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Requisitions"
          value={totalCount}
          icon={FileText}
          color="purple"
        />
        <SummaryCard
          title="Sourcing & Matching"
          value={sourcingCount}
          icon={Users}
          color="blue"
        />
        <SummaryCard
          title="Site Mobilizing"
          value={mobilizingCount}
          icon={Truck}
          color="amber"
        />
        <SummaryCard
          title="Active On-Site"
          value={activeCount}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Bar */}
      <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search by code, title, client, or worksite location..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple transition-all"
            />
          </div>

          {/* Segmented Status Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto bg-slate-100 p-1 rounded-lg scrollbar-none">
            {statusTabs.map((tab) => (
              <button
                key={tab.value}
                onClick={() => setStatusFilter(tab.value)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap ${
                  statusFilter === tab.value
                    ? "bg-white text-brand-purple shadow-xs font-semibold"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Standardized Requisitions Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-2">
            <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-bold text-slate-600">Loading manpower requisitions...</span>
          </div>
        ) : requirements.length === 0 ? (
          <EmptyState
            title="No Manpower Demands Found"
            description={searchTerm || statusFilter !== "ALL" ? "No requisitions match your active search and filter criteria." : "Create your first manpower demand requisition to start trade worker sourcing and site mobilization."}
            icon={FileText}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => navigate("/manpower/requirements/new")}
              >
                + New Demand Requisition
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3.5 px-4">Code</th>
                  <th className="py-3.5 px-4">Title & Worksite</th>
                  <th className="py-3.5 px-4">Client Entity</th>
                  <th className="py-3.5 px-4">Headcount Required</th>
                  <th className="py-3.5 px-4">Priority</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Direct Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requirements.map((r) => {
                  const requiredCount = (r.lines || []).reduce((acc: number, l: any) => acc + (Number(l.required_quantity ?? l.required_headcount) || 0), 0);
                  const lineAssigned = (r.lines || []).reduce((acc: number, l: any) => acc + (Number(l.assigned_quantity) || 0), 0);
                  const activeAsgCount = Array.isArray(r.assignments)
                    ? r.assignments.filter((a: any) => !["RELEASED", "CANCELLED", "COMPLETED"].includes(String(a.status || "").toUpperCase())).length
                    : 0;
                  const mobilizedCount = Math.max(lineAssigned, activeAsgCount);
                  const fillPct = requiredCount > 0 ? Math.min(100, Math.round((mobilizedCount / requiredCount) * 100)) : 0;

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition-colors group">
                      {/* Code */}
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/manpower/requirements/${r.id}`}
                          className="font-mono font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded text-[11px] hover:underline"
                        >
                          {r.code || "REQ-TBD"}
                        </Link>
                      </td>

                      {/* Title & Worksite */}
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/manpower/requirements/${r.id}`}
                          className="font-bold text-slate-900 group-hover:text-brand-purple transition-colors block line-clamp-1"
                        >
                          {r.request_title}
                        </Link>
                        <span className="text-[11px] text-slate-400 block mt-0.5">
                          {r.site_location || "Worksite not specified"}
                        </span>
                      </td>

                      {/* Client Entity */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                          <Building2 size={13} className="text-slate-400 shrink-0" />
                          <span className="line-clamp-1">{r.client?.name || "Corporate Client"}</span>
                        </div>
                        {r.contract && (
                          <span className="text-[11px] text-slate-400 font-mono block mt-0.5">
                            {r.contract.code}
                          </span>
                        )}
                      </td>

                      {/* Headcount Breakdown */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-slate-800 text-xs">
                            {requiredCount || 0}
                          </span>
                          <span className="text-[11px] text-slate-400">required</span>
                          {mobilizedCount > 0 && (
                            <span className="font-mono text-[11px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">
                              {mobilizedCount} assigned ({fillPct}%)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Priority */}
                      <td className="py-3.5 px-4">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                          (r.priority || '').toUpperCase() === 'CRITICAL'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : (r.priority || '').toUpperCase() === 'HIGH'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-slate-100 text-slate-700'
                        }`}>
                          {r.priority || 'NORMAL'}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <StatusBadge
                          status={r.status || "DRAFT"}
                          variant={mapStatusVariant(r.status)}
                        />
                      </td>

                      {/* Direct Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/manpower/requirements/${r.id}`}
                            title="View Dossier"
                            className="px-2 py-1 bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-brand-purple border border-slate-200 rounded font-bold text-[11px] transition-colors"
                          >
                            Dossier
                          </Link>
                          <Link
                            to={`/manpower/requirements/${r.id}/matching`}
                            title="Match Workers"
                            className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-100 rounded font-bold text-[11px] transition-colors"
                          >
                            Match
                          </Link>
                          <Link
                            to={`/manpower/mobilization`}
                            title="Mobilization"
                            className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
                          >
                            <Truck size={14} />
                          </Link>
                          <Link
                            to={`/manpower/group-timesheets`}
                            title="Timesheets"
                            className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
                          >
                            <Clock size={14} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {totalItems > pageSize && (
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
