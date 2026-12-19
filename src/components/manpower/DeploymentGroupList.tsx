import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Plus, 
  Search, 
  Users, 
  Building2, 
  Clock, 
  CheckCircle2, 
  Truck, 
  ArrowRight,
  ShieldCheck,
  Calendar,
  Layers,
  Phone,
  Car,
  Eye,
  Edit,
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

export default function DeploymentGroupList() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;
  const [searchParams] = useSearchParams();
  const requirementId = searchParams.get("manpower_requirement_id") || "";
  const activeRole = sessionRoleValue();

  const fetchGroups = () => {
    setLoading(true);
    const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
    apiFetch(`/api/manpower/deployment-groups?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${statusParam}&manpower_requirement_id=${encodeURIComponent(requirementId)}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        if (data && data.items) {
          setGroups(data.items);
          setTotalItems(data.total || 0);
        } else if (Array.isArray(data)) {
          setGroups(data);
          setTotalItems(data.length);
        } else {
          setGroups([]);
          setTotalItems(0);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load deployment groups", err);
        setGroups([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchGroups();
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, statusFilter, activeRole, requirementId]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  // Derived KPI metrics
  const stats = useMemo(() => {
    const total = totalItems || groups.length;
    const activeDispatched = groups.filter(g => 
      ['ACTIVE', 'DISPATCHED', 'ON_SITE', 'MOBILIZED'].includes(String(g.status || '').toUpperCase())
    ).length;
    const scheduledDraft = groups.filter(g => 
      ['DRAFT', 'SCHEDULED', 'PENDING_MOBILIZATION', 'FORMING'].includes(String(g.status || '').toUpperCase())
    ).length;
    const totalWorkers = groups.reduce((acc, g) => {
      const count = g.workerCount ?? (Array.isArray(g.workers) ? g.workers.length : (Array.isArray(g.roster) ? g.roster.length : (g.totalWorkers || 0)));
      return acc + (Number(count) || 0);
    }, 0);

    return { total, activeDispatched, scheduledDraft, totalWorkers };
  }, [groups, totalItems]);

  const filteredGroups = useMemo(() => {
    return groups.filter(group => {
      const matchesSearch = searchTerm === "" || 
        (group.groupCode || group.code || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (group.name || group.groupName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (group.supervisorName || group.supervisor || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (group.siteName || group.worksite || group.location || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (group.vehiclePlate || group.transport || "").toLowerCase().includes(searchTerm.toLowerCase());

      const status = (group.status || "DRAFT").toUpperCase();
      let matchesStatus = true;
      if (statusFilter === "DRAFT") {
        matchesStatus = status === "DRAFT" || status === "FORMING";
      } else if (statusFilter === "SCHEDULED") {
        matchesStatus = status === "SCHEDULED" || status === "PENDING_MOBILIZATION";
      } else if (statusFilter === "ACTIVE") {
        matchesStatus = status === "ACTIVE" || status === "DISPATCHED" || status === "ON_SITE";
      } else if (statusFilter === "COMPLETED") {
        matchesStatus = status === "COMPLETED" || status === "DEMOBILIZED";
      }

      return matchesSearch && matchesStatus;
    });
  }, [groups, searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil((totalItems || filteredGroups.length) / pageSize));

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Deployment Groups" }]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Deployment Groups & Crew Logistics</h1>
              <p className="text-sm text-slate-500">
                Form operational crews, link requisitions to supervisors, allocate transport, and track active site mobilizations.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            label="+ Create Deployment Crew"
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/manpower/deployments/new")}
          />
        </div>
      </div>

      {/* KPI Metric Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Deployment Groups"
          value={stats.total}
          icon={Users}
          color="purple"
        />
        <SummaryCard
          title="Active Dispatched Crews"
          value={stats.activeDispatched}
          icon={Truck}
          color="blue"
        />
        <SummaryCard
          title="Scheduled & Mobilizing"
          value={stats.scheduledDraft}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Total Assigned Roster"
          value={stats.totalWorkers}
          icon={UserCheck}
          color="green"
        />
      </SummaryCardGrid>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "ALL", label: "All Crews" },
              { id: "DRAFT", label: "Draft & Forming" },
              { id: "SCHEDULED", label: "Scheduled" },
              { id: "ACTIVE", label: "Dispatched / Active" },
              { id: "COMPLETED", label: "Completed" }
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
              placeholder="Search code, crew name, supervisor, site..."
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
                <th className="py-3 px-4">Crew Code</th>
                <th className="py-3 px-4">Group Name & Trade Scope</th>
                <th className="py-3 px-4">Supervisor / Lead</th>
                <th className="py-3 px-4">Client / Worksite</th>
                <th className="py-3 px-4">Shift & Schedule</th>
                <th className="py-3 px-4">Transport / Vehicle</th>
                <th className="py-3 px-4 text-center">Assigned Crew</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading deployment groups...</p>
                  </td>
                </tr>
              ) : filteredGroups.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12">
                    <EmptyState
                      title="No deployment groups found"
                      description="Create a deployment crew to bundle requisition personnel, assign supervisors, and dispatch to sites."
                      action={
                        <ActionButton
                          label="+ Create Crew"
                          icon={Plus}
                          variant="primary"
                          onClick={() => navigate("/manpower/deployments/new")}
                        />
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredGroups.map((group) => {
                  const activeWorkersList = Array.isArray(group.workers)
                    ? group.workers.filter((w: any) => !w.status || w.status === "ACTIVE")
                    : [];
                  const workerCount = group.workerCount ?? (activeWorkersList.length || (Array.isArray(group.roster) ? group.roster.length : (group.totalWorkers || 0)));
                  const code = group.groupCode || group.code || `DG-${group.id?.substring?.(0, 6) || group.id}`;
                  const groupId = group.id;
                  const supervisorDisplay = group.supervisorName || group.supervisor_id || group.supervisor || "Unassigned";
                  const clientDisplay = group.manpower_requirement?.client?.name || group.clientName || group.client || group.projectName || "Direct Site Contract";
                  const siteDisplay = group.site_location || group.siteName || group.worksite || group.location || "Central Worksite";
                  const shiftDisplay = group.shift_type
                    ? `${group.shift_type} (${group.standard_hours_per_day || 8}h)`
                    : (group.shift || "DAY (8h)");
                  const startDateVal = group.start_date || group.startDate;

                  return (
                    <tr key={group.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-medium text-purple-700">
                        <Link 
                          to={`/manpower/deployment-groups/${groupId}`} 
                          className="hover:underline flex items-center gap-1.5"
                        >
                          <Users className="w-3.5 h-3.5 text-purple-600" />
                          {code}
                        </Link>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">
                          {group.name || group.groupName || "Standard Crew Group"}
                        </div>
                        <div className="text-[11px] text-slate-500 line-clamp-1">
                          {group.manpower_requirement?.request_title || group.tradeScope || group.notes || "Operational Crew Scope"}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 text-slate-800 font-medium">
                          <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                          {supervisorDisplay}
                        </div>
                        {group.coordinator_id && (
                          <div className="text-[11px] text-slate-400">
                            HSE: {group.coordinator_id}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 text-slate-700">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          <span>{clientDisplay}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {siteDisplay}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                          {shiftDisplay}
                        </span>
                        {startDateVal && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            From: {formatSafe(startDateVal, 'dd MMM yyyy')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1 text-slate-700 font-mono text-[11px]">
                          <Car className="w-3.5 h-3.5 text-slate-400" />
                          {group.vehiclePlate || group.transportMode || (group.manpower_requirement?.code ? `Req ${group.manpower_requirement.code}` : "Site Pool")}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                          <Users className="w-3 h-3" />
                          {workerCount} workers
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={group.status || "DRAFT"} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/manpower/deployment-groups/${groupId}`}
                            className="p-1.5 text-slate-500 hover:text-purple-700 hover:bg-purple-50 rounded transition-colors"
                            title="View Crew Dossier"
                          >
                            <Eye className="w-4 h-4" />
                          </Link>
                          <Link
                            to={`/manpower/deployments/${groupId}/edit`}
                            className="p-1.5 text-slate-500 hover:text-purple-700 hover:bg-purple-50 rounded transition-colors"
                            title="Edit Crew Parameters"
                          >
                            <Edit className="w-4 h-4" />
                          </Link>
                          <Link
                            to={`/manpower/deployments/${groupId}`}
                            className="text-xs font-semibold text-purple-700 hover:text-purple-900 ml-1 inline-flex items-center gap-0.5"
                          >
                            Dossier
                            <ArrowRight className="w-3.5 h-3.5" />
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
          totalItems={totalItems || filteredGroups.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
