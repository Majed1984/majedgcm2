import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Plus, FileText, ChevronRight, CheckCircle2, ShieldCheck, Calendar, Clock, Search, AlertCircle, CheckCircle, XCircle } from "lucide-react";
import { format } from "date-fns";
import { Pagination } from "../SharedComponents";

export default function TimesheetList() {
  const [timesheets, setTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 25;

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      apiFetch(`/api/manpower/group-timesheets?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((data) => {
          if (data && data.items) {
            setTimesheets(data.items);
            setTotalItems(data.total || 0);
          } else {
            setTimesheets(Array.isArray(data) ? data : []);
          }
          setLoading(false);
        })
        .catch((err) => {
          console.error(err);
          setTimesheets([]);
          setLoading(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case "APPROVED":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "REJECTED":
        return "bg-rose-50 text-rose-700 border-rose-200";
      case "PENDING_VERIFICATION":
        return "bg-amber-50 text-amber-700 border-amber-200";
      default:
        return "bg-slate-50 text-slate-600 border-slate-200";
    }
  };

  const totalCount = totalItems || timesheets.length;
  const pendingCount = timesheets.filter((t) => t.status === "PENDING_VERIFICATION").length;
  const approvedCount = timesheets.filter((t) => t.status === "APPROVED").length;
  const rejectedCount = timesheets.filter((t) => t.status === "REJECTED").length;

  const filteredTimesheets = timesheets.filter((ts) => {
    if (statusFilter === "ALL") return true;
    return ts.status === statusFilter;
  });

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Group Timesheets</h2>
          <p className="text-sm text-slate-500">Review aggregated timesheets, run multi-tier verification checks, and approve payroll & invoice ready queues.</p>
        </div>

        <Link
          to="/manpower/group-timesheets/new"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors shadow-xs"
        >
          <Plus size={16} />
          Compile Group Timesheet
        </Link>
      </div>

      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Timesheets</span>
            <span className="p-2 rounded-xl bg-slate-100 text-slate-700">
              <FileText size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalCount}</div>
          <p className="text-xs text-slate-400 mt-1">Compiled pay cycles</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 uppercase tracking-wider">Pending Verification</span>
            <span className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Clock size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{pendingCount}</div>
          <p className="text-xs text-amber-600 font-medium mt-1">Awaiting supervisor signoff</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Approved for Payroll</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{approvedCount}</div>
          <p className="text-xs text-emerald-600 font-medium mt-1">Ready for WPS & AR Billing</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-700 uppercase tracking-wider">Disputed / Action</span>
            <span className="p-2 rounded-xl bg-rose-50 text-rose-600">
              <AlertCircle size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{rejectedCount}</div>
          <p className="text-xs text-rose-600 font-medium mt-1">Requires reconciliation</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden">
        {/* Search & Segmented Filter bar */}
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search timesheet code or deployment group..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto bg-slate-50 p-1 rounded-xl border border-slate-200/80 text-xs font-medium">
            {[
              { id: "ALL", label: "All Status" },
              { id: "DRAFT", label: "Draft" },
              { id: "PENDING_VERIFICATION", label: "Pending" },
              { id: "APPROVED", label: "Approved" },
              { id: "REJECTED", label: "Disputed" }
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-all font-semibold ${
                  statusFilter === f.id
                    ? "bg-white text-indigo-700 shadow-2xs border border-slate-200/60"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : filteredTimesheets.length === 0 ? (
          <div className="p-12 text-center text-slate-400 text-sm flex flex-col items-center gap-2">
            <FileText size={28} className="text-slate-300" />
            <span className="font-semibold text-slate-700">No timesheets match selection</span>
            <span className="text-slate-400 text-xs">Compile a new group timesheet to start the billing and payroll cycle.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200 text-xs font-bold uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Timesheet Title & Code</th>
                  <th className="px-6 py-3.5">Deployment Site Group</th>
                  <th className="px-6 py-3.5">Timeframe Period</th>
                  <th className="px-6 py-3.5 text-center">Regular Hours</th>
                  <th className="px-6 py-3.5 text-center">Overtime Hours</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTimesheets.map((ts) => (
                  <tr key={ts.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3.5">
                      <Link to={`/manpower/group-timesheets/${ts.id}`} className="font-bold text-slate-900 hover:text-indigo-600">
                        {ts.title}
                      </Link>
                      <div className="text-xs text-slate-400 mt-0.5 font-mono">{ts.code}</div>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="font-semibold text-slate-700">{ts.deployment_group?.name || "N/A"}</div>
                      <div className="text-xs text-slate-400 mt-0.5 font-mono">Ref: {ts.deployment_group?.code}</div>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-1 text-xs font-semibold text-slate-600 font-mono tabular-nums">
                        <Calendar size={13} />
                        {ts.start_date ? format(new Date(ts.start_date), "MMM d") : ""} -{" "}
                        {ts.end_date ? format(new Date(ts.end_date), "MMM d, yyyy") : ""}
                      </div>
                    </td>
                    <td className="px-6 py-3.5 text-center font-bold text-slate-800 font-mono tabular-nums">
                      {ts.total_regular_hours} hrs
                    </td>
                    <td className="px-6 py-3.5 text-center font-bold text-slate-800 font-mono tabular-nums">
                      {ts.total_overtime_hours} hrs
                    </td>
                    <td className="px-6 py-3.5">
                      <span className={`inline-flex items-center px-2.5 py-0.5 border rounded-full text-xs font-bold uppercase ${getStatusColor(ts.status)}`}>
                        {ts.status}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/manpower/group-timesheets/${ts.id}`}
                          className="px-2.5 py-1 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
                        >
                          Review
                        </Link>
                        {ts.deployment_group_id && (
                          <Link
                            to={`/manpower/attendance?group_id=${ts.deployment_group_id}`}
                            className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg transition-colors"
                          >
                            Attendance
                          </Link>
                        )}
                        <Link
                          to={`/manpower/group-timesheets/${ts.id}`}
                          className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                          <ChevronRight size={16} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (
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
