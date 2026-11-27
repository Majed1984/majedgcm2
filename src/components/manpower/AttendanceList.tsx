import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Plus, Clock, Calendar, CheckCircle, Search, SlidersHorizontal, User } from "lucide-react";
import { format } from "date-fns";
import { Pagination } from "../SharedComponents";

export default function AttendanceList() {
  const [attendance, setAttendance] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 25;

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      apiFetch(`/api/manpower/attendance?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((data) => {
          if (data && data.items) {
            setAttendance(data.items);
            setTotalItems(data.total || 0);
          } else {
            setAttendance(Array.isArray(data) ? data : []);
          }
          setLoading(false);
        })
        .catch((err) => {
          console.error(err);
          setAttendance([]);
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
      case "PRESENT":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "LATE":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "ABSENT":
        return "bg-rose-50 text-rose-700 border-rose-200";
      default:
        return "bg-slate-50 text-slate-600 border-slate-200";
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Site Attendance History</h2>
          <p className="text-sm text-slate-500">Review day-by-day attendance check-ins, regular hours, and OT logs compiled from active sites.</p>
        </div>

        <Link
          to="/manpower/attendance/new"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors shadow-sm"
        >
          <Plus size={16} />
          Log Site Attendance
        </Link>
      </div>

      {/* Filter and search */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex gap-4 items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search logs by worker name, code, or deployment group..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : attendance.length === 0 ? (
          <div className="p-12 text-center text-slate-400 text-sm">
            No daily attendance logs exist. Choose "Log Site Attendance" to capture check-ins.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Work Date</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Worker Code & Name</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Deployment Site Group</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider text-center">Regular Hours</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider text-center">Overtime Hours</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Status</th>
                  <th className="px-6 py-4 font-bold text-xs uppercase tracking-wider">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendance.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-1.5 font-bold text-slate-900 text-xs">
                        <Calendar size={13} className="text-slate-400" />
                        {item.work_date ? format(new Date(item.work_date), "MMM d, yyyy") : "N/A"}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-900">{item.worker?.full_name || "N/A"}</div>
                      <div className="text-xs text-slate-400 mt-0.5 font-mono">{item.worker?.code}</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-semibold text-indigo-700">{item.deployment_group?.name || "N/A"}</div>
                      <div className="text-xs text-slate-400 mt-0.5">Ref: {item.deployment_group?.code}</div>
                    </td>
                    <td className="px-6 py-4 text-center font-bold text-slate-800">
                      {item.regular_hours} hrs
                    </td>
                    <td className="px-6 py-4 text-center font-bold text-slate-800">
                      {item.overtime_hours} hrs
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-1 border rounded-full text-[10px] font-extrabold uppercase ${getStatusColor(item.attendance_status || item.status)}`}>
                        {item.attendance_status || item.status || "PRESENT"}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-500 text-xs max-w-[200px] truncate" title={item.supervisor_notes || item.notes || item.remarks}>
                      {item.supervisor_notes || item.notes || item.remarks || "—"}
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
