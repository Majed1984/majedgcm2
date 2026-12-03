import { getAuthenticatedRole } from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  Plus, 
  FileText, 
  CalendarClock, 
  CheckCircle2, 
  Clock, 
  Search, 
  AlertCircle, 
  Users, 
  MapPin, 
  Eye, 
  ArrowRight 
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { formatSafe } from "../../lib/dateUtils";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from "../SharedComponents";

export default function TimesheetList() {
  const navigate = useNavigate();
  const [timesheets, setTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;
  const activeRole = getAuthenticatedRole();

  const fetchTimesheets = () => {
    setLoading(true);
    const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
    apiFetch(`/api/manpower/group-timesheets?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${statusParam}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        if (data && data.items) {
          setTimesheets(data.items);
          setTotalItems(data.total || 0);
        } else if (Array.isArray(data)) {
          setTimesheets(data);
          setTotalItems(data.length);
        } else {
          setTimesheets([]);
          setTotalItems(0);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load timesheets", err);
        setTimesheets([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchTimesheets();
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, statusFilter, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  const stats = useMemo(() => {
    const total = totalItems || timesheets.length;
    const approved = timesheets.filter(t => t.status === "APPROVED").length;
    const pending = timesheets.filter(t => t.status === "PENDING_VERIFICATION" || t.status === "DRAFT").length;
    const totalHours = timesheets.reduce((acc, t) => acc + (Number(t.total_regular_hours || t.total_hours || 0) + Number(t.total_overtime_hours || 0)), 0);
    return { total, approved, pending, totalHours };
  }, [timesheets, totalItems]);

  const filteredTimesheets = useMemo(() => {
    return timesheets.filter((t) => {
      const q = searchTerm.toLowerCase();
      const code = (t.code || t.timesheet_code || '').toLowerCase();
      const groupName = (t.deployment_group?.name || t.deployment_group?.code || '').toLowerCase();
      const matchesSearch = !q || code.includes(q) || groupName.includes(q);

      const st = (t.status || 'DRAFT').toUpperCase();
      let matchesStatus = true;
      if (statusFilter !== 'ALL') {
        matchesStatus = st === statusFilter;
      }
      return matchesSearch && matchesStatus;
    });
  }, [timesheets, searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil((totalItems || filteredTimesheets.length) / pageSize));

  return (
    <div className="w-full space-y-6 animate-fade-in p-6 bg-slate-50 min-h-screen">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div className="space-y-1">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Group Timesheets" }]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <CalendarClock className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Crew Timesheets & Hour Approvals</h1>
              <p className="text-sm text-slate-500">
                Weekly group timesheets, contractor approval gates, overtime authorization, and payroll readiness.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            label="+ New Group Timesheet"
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/manpower/group-timesheets/new")}
          />
        </div>
      </div>

      {/* KPI Metric Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Group Timesheets"
          value={stats.total}
          icon={FileText}
          color="purple"
        />
        <SummaryCard
          title="Approved & Processed"
          value={stats.approved}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Pending Verification"
          value={stats.pending}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Total Logged Shift Hours"
          value={`${stats.totalHours.toFixed(0)} hrs`}
          icon={CalendarClock}
          color="blue"
        />
      </SummaryCardGrid>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "ALL", label: "All Timesheets" },
              { id: "DRAFT", label: "Draft" },
              { id: "PENDING_VERIFICATION", label: "Pending Verification" },
              { id: "APPROVED", label: "Approved" },
              { id: "REJECTED", label: "Rejected" }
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
              placeholder="Search timesheet code, crew, site..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all"
            />
          </div>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Timesheet Code</th>
                <th className="py-3 px-4">Deployment Crew & Worksite</th>
                <th className="py-3 px-4">Billing Period</th>
                <th className="py-3 px-4 text-center">Regular Hours</th>
                <th className="py-3 px-4 text-center">Overtime Hours</th>
                <th className="py-3 px-4 text-center">Total Hours</th>
                <th className="py-3 px-4">Approval Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading timesheets...</p>
                  </td>
                </tr>
              ) : filteredTimesheets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12">
                    <EmptyState
                      title="No group timesheets found"
                      description="Create and submit timesheets for active deployment crews to batch shift hours for verification."
                      action={
                        <ActionButton
                          label="+ New Timesheet"
                          icon={Plus}
                          variant="primary"
                          onClick={() => navigate("/manpower/group-timesheets/new")}
                        />
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredTimesheets.map((t) => {
                  const regHours = Number(t.total_regular_hours || t.regular_hours || 0);
                  const otHours = Number(t.total_overtime_hours || t.overtime_hours || 0);
                  const totHours = regHours + otHours;
                  const code = t.code || t.timesheet_code || `TS-${t.id?.substring(0, 6)}`;
                  const groupName = t.deployment_group?.name || t.deployment_group?.code || "Operational Crew";

                  return (
                    <tr key={t.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-medium text-purple-700">
                        <Link to={`/manpower/group-timesheets/${t.id}`} className="hover:underline flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-purple-600" />
                          {code}
                        </Link>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          {groupName}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {t.deployment_group?.site_location || "Central Worksite"}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                        {formatSafe(t.period_start_date || t.start_date, "dd MMM")} – {formatSafe(t.period_end_date || t.end_date, "dd MMM yyyy")}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-slate-800">
                        {regHours.toFixed(1)}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-amber-700">
                        {otHours.toFixed(1)}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-purple-700">
                        {totHours.toFixed(1)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={t.status || "DRAFT"} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/manpower/group-timesheets/${t.id}`}
                            className="px-2.5 py-1 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded border border-purple-200 transition-colors inline-flex items-center gap-0.5"
                          >
                            Review & Gate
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
          totalItems={totalItems || filteredTimesheets.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
