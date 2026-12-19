import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  Plus, 
  Clock, 
  Calendar, 
  CheckCircle2, 
  Search, 
  AlertTriangle, 
  UserX, 
  Users, 
  MapPin, 
  FileText 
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

export interface AttendanceListProps {
  requirementId?: string;
  embedded?: boolean;
}

export default function AttendanceList({
  requirementId,
  embedded = false,
}: AttendanceListProps = {}) {
  const navigate = useNavigate();
  const [attendance, setAttendance] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;
  const activeRole = sessionRoleValue();

  const fetchAttendance = () => {
    setLoading(true);
    const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
    const reqParam = requirementId
      ? `&manpower_requirement_id=${encodeURIComponent(requirementId)}`
      : "";
    apiFetch(`/api/manpower/attendance?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${statusParam}${reqParam}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        if (data && data.items) {
          setAttendance(data.items);
          setTotalItems(data.total || 0);
        } else if (Array.isArray(data)) {
          setAttendance(data);
          setTotalItems(data.length);
        } else {
          setAttendance([]);
          setTotalItems(0);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load attendance", err);
        setAttendance([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchAttendance();
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, statusFilter, activeRole, requirementId]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  const stats = useMemo(() => {
    const total = totalItems || attendance.length;
    const getStatus = (a: any) => String(a.attendance_status || a.status || 'PRESENT').toUpperCase();
    const present = attendance.filter(a => getStatus(a) === 'PRESENT').length;
    const late = attendance.filter(a => getStatus(a) === 'LATE').length;
    const absent = attendance.filter(a => ['ABSENT', 'ON_LEAVE', 'SICK'].includes(getStatus(a))).length;
    return { total, present, late, absent };
  }, [attendance, totalItems]);

  const filteredAttendance = useMemo(() => {
    return attendance.filter((item) => {
      const q = searchTerm.toLowerCase();
      const workerName = (item.worker?.full_name || `${item.worker?.first_name || ''} ${item.worker?.last_name || ''}`).toLowerCase();
      const workerCode = (item.worker?.worker_code || item.worker?.code || '').toLowerCase();
      const groupName = (item.deployment_group?.name || item.deployment_group?.code || '').toLowerCase();
      const matchesSearch = !q || workerName.includes(q) || workerCode.includes(q) || groupName.includes(q);

      const st = String(item.attendance_status || item.status || 'PRESENT').toUpperCase();
      let matchesStatus = true;
      if (statusFilter !== 'ALL') {
        matchesStatus = st === statusFilter;
      }
      return matchesSearch && matchesStatus;
    });
  }, [attendance, searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil((totalItems || filteredAttendance.length) / pageSize));

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      {!embedded ? (
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
          <div className="space-y-1">
            <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Daily Attendance Muster" }]} />
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
                <Clock className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Daily Muster & Shift Attendance</h1>
                <p className="text-sm text-slate-500">
                  Log and monitor real-time daily site attendance, regular hours, and supervisor overtime endorsements.
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ActionButton
              label="+ Log Daily Attendance"
              icon={Plus}
              variant="primary"
              onClick={() => navigate("/manpower/attendance/new")}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Daily Muster Log</h3>
            <p className="text-xs text-slate-500">
              Chronological daily shift attendance records logged against this requirement's crews
            </p>
          </div>
          <ActionButton
            label="+ Log Daily Attendance"
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/manpower/attendance/new")}
          />
        </div>
      )}

      {/* KPI Metric Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Muster Logs"
          value={stats.total}
          icon={Clock}
          color="purple"
        />
        <SummaryCard
          title="Present On-Site"
          value={stats.present}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Late / Delayed"
          value={stats.late}
          icon={AlertTriangle}
          color="amber"
        />
        <SummaryCard
          title="Absent / No-Show"
          value={stats.absent}
          icon={UserX}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "ALL", label: "All Records" },
              { id: "PRESENT", label: "Present" },
              { id: "LATE", label: "Late" },
              { id: "ABSENT", label: "Absent" }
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
              placeholder="Search worker, code, or deployment group..."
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
                <th className="py-3 px-4">Work Date</th>
                <th className="py-3 px-4">Worker Profile</th>
                <th className="py-3 px-4">Deployment Crew & Worksite</th>
                <th className="py-3 px-4 text-center">Regular Hours</th>
                <th className="py-3 px-4 text-center">Overtime Hours</th>
                <th className="py-3 px-4">Attendance Status</th>
                <th className="py-3 px-4">Remarks & Endorsement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading muster records...</p>
                  </td>
                </tr>
              ) : filteredAttendance.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No attendance records found"
                      description="Record daily shift attendance for deployed crews to populate site muster logs."
                      action={
                        <ActionButton
                          label="+ Log Attendance"
                          icon={Plus}
                          variant="primary"
                          onClick={() => navigate("/manpower/attendance/new")}
                        />
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredAttendance.map((item) => {
                  const workerName = item.worker?.full_name || `${item.worker?.first_name || ''} ${item.worker?.last_name || ''}`.trim() || 'Tradesperson';
                  const workerCode = item.worker?.worker_code || item.worker?.code || 'WRK-ID';
                  const groupName = item.deployment_group?.name || item.deployment_group?.code || 'Crew Group';

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono text-slate-700">
                        <div className="flex items-center gap-1.5 font-medium">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{formatSafe(item.work_date || item.date, "dd MMM yyyy")}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{workerName}</div>
                        <div className="font-mono text-[11px] text-purple-600">{workerCode} • {item.trade || item.worker?.trade || "General"}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          {groupName}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {item.deployment_group?.site_location || "Central Worksite"}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-slate-800">
                        {Number(item.regular_hours || item.hours_worked || 0).toFixed(1)} hrs
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-amber-700">
                        {Number(item.overtime_hours || 0).toFixed(1)} hrs
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={item.attendance_status || item.status || "PRESENT"} />
                      </td>
                      <td className="py-3 px-4 text-slate-500 text-[11px]">
                        {item.supervisor_notes || item.remarks || item.notes || "Supervised muster sign-off recorded."}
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
          totalItems={totalItems || filteredAttendance.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
