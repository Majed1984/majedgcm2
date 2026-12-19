import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Plus, 
  Search, 
  MapPin, 
  Briefcase, 
  Users, 
  CheckCircle2, 
  Eye, 
  ArrowRight,
  ShieldCheck,
  Building2,
  DollarSign
} from 'lucide-react';
import { apiFetch } from "../../lib/apiFetch";
import { shouldMask } from "../../lib/erp-engines";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from "../SharedComponents";

export default function AssignmentList() {
  const navigate = useNavigate();
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;
  const [searchParams] = useSearchParams();
  const requirementId = searchParams.get("manpower_requirement_id") || "";
  const activeRole = sessionRoleValue();
  const maskRates = shouldMask(activeRole, "payroll_salaries");

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
      apiFetch(`/api/manpower/assignments?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${statusParam}&manpower_requirement_id=${encodeURIComponent(requirementId)}`, {
        headers: { "x-user-role": activeRole }
      })
        .then(res => res.json())
        .then(data => {
          if (data && data.items) {
            setAssignments(data.items);
            setTotalItems(data.total || 0);
          } else if (Array.isArray(data)) {
            setAssignments(data);
            setTotalItems(data.length);
          } else {
            setAssignments([]);
            setTotalItems(0);
          }
          setLoading(false);
        })
        .catch(err => {
          console.error("Failed to load assignments", err);
          setAssignments([]);
          setLoading(false);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, statusFilter, activeRole, requirementId]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  const stats = useMemo(() => {
    const total = totalItems || assignments.length;
    const activeCount = assignments.filter((a) => (a.status || "ACTIVE") === "ACTIVE").length;
    const uniqueGroups = new Set(assignments.map((a) => a.deployment_group_id || a.deployment_group?.id).filter(Boolean)).size;
    const uniqueTrades = new Set(assignments.map((a) => a.role || a.worker?.trade).filter(Boolean)).size;
    return { total, activeCount, uniqueGroups, uniqueTrades };
  }, [assignments, totalItems]);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((ast) => {
      const q = searchTerm.toLowerCase();
      const workerName = `${ast.worker?.first_name || ''} ${ast.worker?.last_name || ''} ${ast.worker?.full_name || ''}`.toLowerCase();
      const workerCode = (ast.worker?.worker_code || ast.worker?.code || '').toLowerCase();
      const groupName = (ast.deployment_group?.name || ast.deployment_group?.code || '').toLowerCase();
      const role = (ast.role || '').toLowerCase();

      const matchesSearch = !q || workerName.includes(q) || workerCode.includes(q) || groupName.includes(q) || role.includes(q);
      const st = (ast.status || 'ACTIVE').toUpperCase();
      const matchesStatus = statusFilter === 'ALL' || st === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [assignments, searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil((totalItems || filteredAssignments.length) / pageSize));

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Worker Assignments" }]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Briefcase className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Worker Placements & Assignments</h1>
              <p className="text-sm text-slate-500">
                Track individual worker placements, trade roles, and hourly rate commitments within active deployment groups.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            label="+ New Assignment"
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/manpower/assignments/new")}
          />
        </div>
      </div>

      {/* KPI Metric Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Assignments"
          value={stats.total}
          icon={Briefcase}
          color="purple"
        />
        <SummaryCard
          title="Active On-Site Placements"
          value={stats.activeCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Deployment Group Pools"
          value={stats.uniqueGroups}
          icon={MapPin}
          color="blue"
        />
        <SummaryCard
          title="Monitored Trade Roles"
          value={stats.uniqueTrades}
          icon={Users}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "ALL", label: "All Assignments" },
              { id: "ACTIVE", label: "Active On-Site" },
              { id: "COMPLETED", label: "Completed" },
              { id: "TRANSFERRED", label: "Transferred" }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  statusFilter === tab.id
                    ? 'bg-purple-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[280px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search worker, trade role, or group code..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all"
            />
          </div>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Worker Profile</th>
                <th className="py-3 px-4">Deployment Crew & Site</th>
                <th className="py-3 px-4">Trade Role & Hourly Rates</th>
                <th className="py-3 px-4">Placement Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading worker assignments...</p>
                  </td>
                </tr>
              ) : filteredAssignments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12">
                    <EmptyState
                      title="No worker assignments found"
                      description="Deploy workers into crews or project work packages to establish active site assignments."
                      action={
                        <ActionButton
                          label="+ New Assignment"
                          icon={Plus}
                          variant="primary"
                          onClick={() => navigate("/manpower/assignments/new")}
                        />
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredAssignments.map((ast) => {
                  const workerId = ast.worker_id || ast.worker?.id;
                  const workerName = ast.worker?.full_name || `${ast.worker?.first_name || ''} ${ast.worker?.last_name || ''}`.trim() || 'Tradesperson';
                  const workerCode = ast.worker?.worker_code || ast.worker?.code || `WRK-${workerId?.substring?.(0, 6)}`;
                  const groupId = ast.deployment_group_id || ast.deployment_group?.id;
                  const groupName = ast.deployment_group?.name || ast.deployment_group?.code || 'Group Assignment';

                  return (
                    <tr key={ast.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] flex-shrink-0">
                            {workerName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            {workerId ? (
                              <Link 
                                to={`/manpower/workers/${workerId}`} 
                                className="font-semibold text-slate-800 hover:text-purple-700 hover:underline"
                              >
                                {workerName}
                              </Link>
                            ) : (
                              <span className="font-semibold text-slate-800">{workerName}</span>
                            )}
                            <div className="font-mono text-[11px] text-purple-600">
                              {workerCode}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {groupId ? (
                          <Link 
                            to={`/manpower/deployment-groups/${groupId}`} 
                            className="font-medium text-slate-800 hover:text-purple-700 hover:underline flex items-center gap-1"
                          >
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            {groupName}
                          </Link>
                        ) : (
                          <span className="text-slate-700 font-medium">{groupName}</span>
                        )}
                        <div className="text-[11px] text-slate-400 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {ast.deployment_group?.site_location || "Central Worksite"}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-700">
                          {ast.role || ast.worker?.trade || 'General Craftsman'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {maskRates ? (
                            <span className="text-slate-400 italic font-sans">Rate: *** SAR/hr (Masked)</span>
                          ) : (
                            <span>
                              SAR {Number(ast.regular_rate || ast.hourly_rate || 0).toFixed(2)}/hr reg • SAR {Number(ast.overtime_rate || 0).toFixed(2)}/hr OT
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={ast.status || "ACTIVE"} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {workerId && (
                            <Link
                              to={`/manpower/workers/${workerId}`}
                              className="px-2 py-1 text-xs font-semibold text-slate-600 hover:text-purple-700 rounded hover:bg-slate-100 transition-colors"
                            >
                              Profile
                            </Link>
                          )}
                          <Link
                            to={`/manpower/assignments/${ast.id}`}
                            className="px-2.5 py-1 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded border border-purple-200 transition-colors inline-flex items-center gap-0.5"
                          >
                            Details
                            <ArrowRight className="w-3 h-3" />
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
          totalPages={totalPages}
          totalItems={totalItems || filteredAssignments.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
