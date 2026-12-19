import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { 
  History, Search, Download, Filter, ShieldCheck, DollarSign, 
  Lock, Activity, RefreshCw, Layers, CheckCircle2, AlertTriangle, FileText
} from "lucide-react";
import { 
  PageBreadcrumb, 
  ActionButton, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  FormError, 
  FormSuccess,
  LoadingSkeleton 
} from "./SharedComponents";

export default function AuditLogs() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState("ALL");
  const [refreshing, setRefreshing] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 12;

  const activeRole = sessionRoleValue() || "Viewer";

  const fetchLogs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get("/api/audit", {
        headers: { "x-user-role": activeRole }
      });
      setLogs(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      console.warn("Failed to load audit trail:", err);
      const status = err?.response?.status;
      setError(
        status === 403
          ? "Access Restricted: Your current role lacks permission to view the immutable audit trail."
          : err?.response?.data?.error || "Failed to load the SOCPA audit trail."
      );
      setLogs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, [activeRole]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchLogs();
    setRefreshing(false);
  };

  // Filtered Logs
  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = 
        (log.code && log.code.toLowerCase().includes(q)) ||
        (log.entity && log.entity.toLowerCase().includes(q)) ||
        (log.action && log.action.toLowerCase().includes(q)) ||
        (log.details && log.details.toLowerCase().includes(q)) ||
        (log.userRole && log.userRole.toLowerCase().includes(q));

      if (!matchesSearch) return false;

      if (entityFilter === "ALL") return true;
      const entityUpper = (log.entity || "").toUpperCase();
      if (entityFilter === "FINANCE") return entityUpper.includes("FINANCE") || entityUpper.includes("PAYMENT") || entityUpper.includes("LEDGER") || entityUpper.includes("JOURNAL");
      if (entityFilter === "INVOICE") return entityUpper.includes("INVOICE");
      if (entityFilter === "PURCHASE_ORDER") return entityUpper.includes("PURCHASE") || entityUpper.includes("PO") || entityUpper.includes("PROCUREMENT");
      if (entityFilter === "CONTRACT") return entityUpper.includes("CONTRACT") || entityUpper.includes("PROPOSAL");
      if (entityFilter === "PROJECT") return entityUpper.includes("PROJECT") || entityUpper.includes("MILESTONE");
      if (entityFilter === "AUTH") return entityUpper.includes("AUTH") || entityUpper.includes("USER") || entityUpper.includes("ROLE") || entityUpper.includes("SESSION");

      return true;
    });
  }, [logs, searchQuery, entityFilter]);

  // Paginated records
  const paginatedLogs = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredLogs.slice(start, start + pageSize);
  }, [filteredLogs, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredLogs.length / pageSize) || 1;

  // KPI Calculations
  const totalEvents = logs.length;
  const financialEvents = logs.filter(l => 
    /FINANCE|INVOICE|JOURNAL|LEDGER|PAYROLL|PAYMENT|COST|BILLING/i.test((l.entity || "") + " " + (l.action || "") + " " + (l.details || ""))
  ).length;
  const securityEvents = logs.filter(l => 
    /AUTH|USER|ROLE|SECURITY|LOGIN|SESSION|PASSWORD/i.test((l.entity || "") + " " + (l.action || "") + " " + (l.details || ""))
  ).length;
  const workflowEvents = logs.filter(l => 
    /STATUS|APPROV|TRANSITION|CONVERT|ACTIVATE|SUBMIT|ROUT/i.test((l.action || "") + " " + (l.details || ""))
  ).length;

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) return;
    const headers = ["Audit Code", "Action", "Target Entity", "Details", "Performed By", "Timestamp (UTC)"];
    const rows = filteredLogs.map(l => [
      `"${l.code || l.id || ''}"`,
      `"${l.action || ''}"`,
      `"${l.entity || ''}"`,
      `"${(l.details || '').replace(/"/g, '""')}"`,
      `"${l.userRole || l.user || 'System'}"`,
      `"${formatSafe(l.createdAt, 'yyyy-MM-dd HH:mm:ss')}"`
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `gcm_socpa_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getActionBadge = (action: string) => {
    const actUpper = (action || "").toUpperCase();
    if (actUpper.includes("CREATE") || actUpper.includes("ADD") || actUpper.includes("INSERT")) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
          CREATE
        </span>
      );
    }
    if (actUpper.includes("UPDATE") || actUpper.includes("EDIT") || actUpper.includes("MODIFY")) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-blue-50 text-blue-700 border border-blue-200">
          UPDATE
        </span>
      );
    }
    if (actUpper.includes("DELETE") || actUpper.includes("REMOVE") || actUpper.includes("ERASE")) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-red-50 text-red-700 border border-red-200">
          DELETE
        </span>
      );
    }
    if (actUpper.includes("APPROV") || actUpper.includes("CLEAR") || actUpper.includes("VERIF")) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-purple-50 text-brand-purple border border-indigo-200">
          APPROVE
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-slate-100 text-slate-700 border border-slate-200">
        {action || "LOG"}
      </span>
    );
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Header & Navigation */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "System & Governance" },
            { label: "SOCPA Statutory Audit Trail" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <History size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                SOCPA Statutory Audit Trail
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Immutable, append-only chronological log of all double-entry ledger postings, workflow approvals, and system state mutations.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={handleRefresh}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Reload Audit Log"}
          </ActionButton>
          <ActionButton
            variant="primary"
            icon={Download}
            onClick={handleExportCsv}
            disabled={filteredLogs.length === 0}
          >
            Export Statutory Audit CSV
          </ActionButton>
        </div>
      </div>

      <FormError message={error} />

      {/* 2. 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Total System Events" 
          value={totalEvents} 
          icon={Activity} 
          color="purple" 
        />
        <SummaryCard 
          title="Financial & GL Mutations" 
          value={financialEvents} 
          icon={DollarSign} 
          color="green" 
        />
        <SummaryCard 
          title="Security & Session Events" 
          value={securityEvents} 
          icon={Lock} 
          color="amber" 
        />
        <SummaryCard 
          title="Workflow State Transitions" 
          value={workflowEvents} 
          icon={CheckCircle2} 
          color="blue" 
        />
      </SummaryCardGrid>

      {/* 3. Live Search & Filter Pills */}
      <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search audit trail by code, target entity, action, or description..."
              className="w-full ps-10 pe-4 py-2 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs text-brand-text-secondary">
            <span className="font-bold text-brand-text-primary">{filteredLogs.length}</span> audit records matched
          </div>
        </div>

        {/* Segmented Entity Filter Pills */}
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full">
          {[
            { id: "ALL", label: "All Audit Events" },
            { id: "FINANCE", label: "Finance & GL Postings" },
            { id: "INVOICE", label: "ZATCA Invoicing" },
            { id: "PURCHASE_ORDER", label: "Procurement & POs" },
            { id: "CONTRACT", label: "Commercial Contracts" },
            { id: "PROJECT", label: "Project Operations" },
            { id: "AUTH", label: "Security & Sessions" },
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => {
                setEntityFilter(pill.id);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                entityFilter === pill.id
                  ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Standardized Audit Ledger Table */}
      {loading ? (
        <LoadingSkeleton rows={6} cols={4} />
      ) : filteredLogs.length === 0 ? (
        <EmptyState
          title="No Audit Records Found"
          description={searchQuery || entityFilter !== "ALL"
            ? "No events match the active search and entity filters."
            : "No events recorded in the immutable audit log."
          }
          icon={History}
          action={
            <ActionButton variant="outline" icon={RefreshCw} onClick={fetchLogs}>
              Reset Filters
            </ActionButton>
          }
        />
      ) : (
        <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border">
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Audit Code
                  </th>
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Action Type
                  </th>
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Target Entity
                  </th>
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Audit Details & Description
                  </th>
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Performed By
                  </th>
                  <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                    Timestamp (UTC)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedLogs.map((log) => {
                  const auditCode = log.code || `AUD-${log.id?.slice(0, 8)}` || "AUD-LOG";
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5">
                        <span className="font-mono text-xs font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                          {auditCode}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {getActionBadge(log.action)}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="font-mono text-xs font-bold text-slate-800">
                          {log.entity || "System"}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-brand-text-primary max-w-md">
                        <span className="font-medium">{log.details || log.description || "System audit event"}</span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-brand-text-secondary font-semibold">
                        {log.userRole || log.user || String(log.details || "").match(/^\[(?:User:\s*)?([^\]]+)\]/)?.[1] || "System"}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-brand-text-secondary">
                        {formatSafe(log.createdAt, "yyyy-MM-dd HH:mm:ss")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={filteredLogs.length}
            pageSize={pageSize}
            onPageChange={(p) => setCurrentPage(p)}
          />
        </div>
      )}
    </div>
  );
}
