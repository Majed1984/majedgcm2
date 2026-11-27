import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, MapPin, ChevronRight, Briefcase } from 'lucide-react';
import { format } from 'date-fns';
import { Pagination } from "../SharedComponents";

export default function AssignmentList() {
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 25;

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      apiFetch(`/api/manpower/assignments?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}`, {
        headers: { "x-user-role": activeRole }
      })
        .then(res => res.json())
        .then(data => {
          if (data && data.items) {
            setAssignments(data.items);
            setTotalItems(data.total || 0);
          } else {
            setAssignments(Array.isArray(data) ? data : []);
          }
          setLoading(false);
        })
        .catch(err => {
          console.error(err);
          setAssignments([]);
          setLoading(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const totalCount = totalItems || assignments.length;
  const activeCount = assignments.filter((a) => (a.status || "ACTIVE") === "ACTIVE").length;
  const uniqueGroups = new Set(assignments.map((a) => a.deployment_group_id)).size;

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Worker Assignments</h2>
          <p className="text-sm text-slate-500">Track individual worker placements, trade roles, and hourly rate commitments within active deployment groups.</p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Assignments</span>
            <span className="p-2 rounded-xl bg-slate-100 text-slate-700">
              <Briefcase size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalCount}</div>
          <p className="text-xs text-slate-400 mt-1">Individual worker placements</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Active On-Site</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <Briefcase size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{activeCount}</div>
          <p className="text-xs text-emerald-600 font-medium mt-1">Operational on shift</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Active Group Pools</span>
            <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
              <MapPin size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{uniqueGroups}</div>
          <p className="text-xs text-indigo-600 font-medium mt-1">Deployment groups covered</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search by worker name, role, or group code..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : assignments.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center mx-auto mb-4 border border-slate-100">
              <Briefcase className="text-slate-400" size={24} />
            </div>
            <h3 className="text-slate-900 font-bold mb-1">No assignments found</h3>
            <p className="text-slate-500 text-sm">Assign workers to deployment groups to track their placements here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200 text-xs font-bold uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Worker Profile</th>
                  <th className="px-6 py-3.5">Deployment Group</th>
                  <th className="px-6 py-3.5">Trade Role & Hourly Rates</th>
                  <th className="px-6 py-3.5">Placement Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((ast) => {
                  const workerId = ast.worker_id || ast.worker?.id;
                  return (
                    <tr key={ast.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-6 py-3.5">
                        {workerId ? (
                          <Link to={`/manpower/workers/${workerId}`} className="font-bold text-slate-900 hover:text-indigo-600">
                            {ast.worker?.first_name} {ast.worker?.last_name}
                          </Link>
                        ) : (
                          <div className="font-bold text-slate-900">{ast.worker?.first_name} {ast.worker?.last_name}</div>
                        )}
                        <div className="text-slate-400 text-xs mt-0.5 font-mono">{ast.worker?.worker_code || ast.worker?.code || 'Worker'}</div>
                      </td>
                      <td className="px-6 py-3.5">
                        <Link to={`/manpower/deployment-groups/${ast.deployment_group_id}`} className="font-bold text-indigo-600 hover:underline">
                          {ast.deployment_group?.name || ast.deployment_group?.code || 'Group details'}
                        </Link>
                        <div className="text-slate-400 text-xs mt-0.5 font-mono">{ast.deployment_group?.code}</div>
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="font-semibold text-slate-700">{ast.role || 'General Craftsman'}</div>
                        <div className="text-slate-500 text-xs mt-0.5 font-mono tabular-nums">
                          SAR {Number(ast.regular_rate || 0).toFixed(2)}/hr reg • SAR {Number(ast.overtime_rate || 0).toFixed(2)}/hr OT
                        </div>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          (ast.status || "ACTIVE") === "ACTIVE" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-600 border border-slate-200"
                        }`}>
                          {ast.status || 'ACTIVE'}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {workerId && (
                            <Link
                              to={`/manpower/workers/${workerId}`}
                              className="px-2.5 py-1 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
                            >
                              Profile
                            </Link>
                          )}
                          <Link
                            to={`/manpower/assignments/${ast.id}`}
                            className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg transition-colors"
                          >
                            Placement
                          </Link>
                          <Link 
                            to={`/manpower/assignments/${ast.id}`}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition-colors"
                          >
                            <ChevronRight size={16} />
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
