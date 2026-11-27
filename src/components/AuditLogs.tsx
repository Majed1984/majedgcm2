import { useState, useEffect } from "react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { History, Search, Download, Filter, ShieldCheck, DollarSign, Lock, Activity } from "lucide-react";
import { clsx } from "clsx";

export default function AuditLogs() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState("ALL");
  const [actionFilter, setActionFilter] = useState("ALL");

  useEffect(() => {
    axios.get("/api/audit")
      .then((res) => {
        setLogs(Array.isArray(res.data) ? res.data : []);
        setLoading(false);
      })
      .catch(() => {
        setError("You don't have permission to view audit logs, or something went wrong loading them.");
        setLoading(false);
      });
  }, []);

  const uniqueEntities = Array.from(new Set(logs.map(l => l.entity).filter(Boolean)));
  const uniqueActions = Array.from(new Set(logs.map(l => l.action).filter(Boolean)));

  const filteredLogs = logs.filter((log) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch = 
      log.code?.toLowerCase().includes(q) ||
      log.entity?.toLowerCase().includes(q) ||
      log.action?.toLowerCase().includes(q) ||
      log.details?.toLowerCase().includes(q);

    const matchesEntity = entityFilter === "ALL" || log.entity === entityFilter;
    const matchesAction = actionFilter === "ALL" || log.action === actionFilter;

    return matchesSearch && matchesEntity && matchesAction;
  });

  const totalEvents = logs.length;
  const financialEvents = logs.filter(l => 
    /FINANCE|INVOICE|JOURNAL|LEDGER|PAYROLL|PAYMENT|COST|BILLING/i.test(l.entity + " " + l.action + " " + (l.details || ""))
  ).length;
  const securityEvents = logs.filter(l => 
    /AUTH|USER|ROLE|SECURITY|LOGIN|SESSION|PASSWORD/i.test(l.entity + " " + l.action + " " + (l.details || ""))
  ).length;
  const workflowEvents = logs.filter(l => 
    /STATUS|APPROV|TRANSITION|CONVERT|ACTIVATE|SUBMIT|ROUT/i.test(l.action + " " + (l.details || ""))
  ).length;

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) return;
    const headers = ["Audit Code", "Action", "Entity", "Details", "Date"];
    const rows = filteredLogs.map(l => [
      `"${l.code || ''}"`,
      `"${l.action || ''}"`,
      `"${l.entity || ''}"`,
      `"${(l.details || '').replace(/"/g, '""')}"`,
      `"${formatSafe(l.createdAt, 'yyyy-MM-dd HH:mm:ss')}"`
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `gcm_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (loading) return <div className="p-12 text-center text-slate-500 text-xs">Loading immutable audit logs...</div>;
  if (error) return <div className="p-8 text-center text-rose-600 bg-rose-50 rounded-2xl border border-rose-100 text-xs font-semibold">{error}</div>;

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200/60 shadow-xs relative overflow-hidden">
        <div className="relative z-10">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-100">
              SOCPA & Regulatory Compliance
            </span>
          </div>
          <h2 className="text-2xl font-extrabold text-slate-900 flex items-center gap-3 tracking-tight mt-1.5">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <History size={20} />
            </div>
            SOCPA & System Audit Trail
          </h2>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Tamper-evident chronological logs of system changes, security events, double-entry financial postings, and state mutations.
          </p>
        </div>
        <div className="relative z-10 flex gap-2">
          <button
            onClick={handleExportCsv}
            disabled={filteredLogs.length === 0}
            className="bg-brand-purple hover:bg-brand-purple/90 text-white px-4 py-2.5 rounded-xl font-bold flex items-center gap-2 transition-all shadow-sm text-xs cursor-pointer disabled:opacity-50"
          >
            <Download size={15} />
            Export Audit CSV
          </button>
        </div>
      </div>

      {/* 4-Card KPI Summary Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Total Audit Events</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{totalEvents}</p>
          <span className="text-[10px] text-slate-500 font-semibold mt-0.5 block">Immutable logs stored</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-600">Financial & GL Postings</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{financialEvents}</p>
          <span className="text-[10px] text-emerald-600/80 font-semibold mt-0.5 block">Ledger, payments & payroll</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600">Security & Auth Events</p>
          <p className="text-2xl font-black text-amber-700 mt-1">{securityEvents}</p>
          <span className="text-[10px] text-amber-600/80 font-semibold mt-0.5 block">Logins, roles & credentials</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-blue-600">Workflow Transitions</p>
          <p className="text-2xl font-black text-blue-700 mt-1">{workflowEvents}</p>
          <span className="text-[10px] text-blue-600/80 font-semibold mt-0.5 block">State updates & approvals</span>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Search & Filters */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row gap-3 items-center justify-between">
          <div className="relative flex-1 w-full md:max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search audit trail by code, details, action..."
              className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple shadow-xs"
            />
          </div>

          <div className="flex flex-wrap gap-2 w-full md:w-auto items-center">
            <div className="flex items-center gap-1.5">
              <Filter size={14} className="text-slate-400" />
              <select
                value={entityFilter}
                onChange={(e) => setEntityFilter(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple shadow-xs"
              >
                <option value="ALL">All Entities</option>
                {uniqueEntities.map(e => <option key={e} value={e}>{e}</option>)}
              </select>
            </div>

            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple shadow-xs"
            >
              <option value="ALL">All Actions</option>
              {uniqueActions.map(a => <option key={a} value={a}>{a}</option>)}
            </select>

            <span className="text-xs font-bold text-slate-500 ml-2">
              Showing <span className="text-slate-900 font-extrabold">{filteredLogs.length}</span> of {logs.length}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50/80 border-b border-slate-200 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3.5">Log Code</th>
                <th className="px-5 py-3.5">Action</th>
                <th className="px-5 py-3.5">Entity</th>
                <th className="px-5 py-3.5">Audit Details & Description</th>
                <th className="px-5 py-3.5">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-slate-400">
                    No matching audit logs found.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log: any) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5 font-mono font-bold text-brand-purple whitespace-nowrap">{log.code}</td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px] font-extrabold uppercase font-mono border border-slate-200">
                        {log.action}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-slate-700 whitespace-nowrap">{log.entity}</td>
                    <td className="px-5 py-3.5 text-slate-900 max-w-md">{log.details}</td>
                    <td className="px-5 py-3.5 font-mono text-slate-500 text-[11px] whitespace-nowrap">{formatSafe(log.createdAt, "PPpp")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
