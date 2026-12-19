import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from 'react';
import { Search, FileCheck, CheckSquare, Square, CheckCircle2, Clock, AlertTriangle, Building2 } from 'lucide-react';
import { apiFetch } from "../../lib/apiFetch";
import { formatSafe } from "../../lib/dateUtils";
import { 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from "../SharedComponents";

export default function InvoiceReadyList() {
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [processing, setProcessing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;
  const activeRole = sessionRoleValue();

  const fetchRecords = () => {
    setLoading(true);
    apiFetch(`/api/manpower/outputs/invoice?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}`, {
      headers: { "x-user-role": activeRole }
    })
      .then(res => res.json())
      .then(data => {
        if (data && data.items) {
          setRecords(data.items);
          setTotalItems(data.total || 0);
        } else if (Array.isArray(data)) {
          setRecords(data);
          setTotalItems(data.length);
        } else {
          setRecords([]);
          setTotalItems(0);
        }
        setLoading(false);
      })
      .catch(err => {
        console.error("Failed to load invoice outputs", err);
        setRecords([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const toggleSelectAll = () => {
    const pendingRecords = records.filter(r => (r.status || r.processing_status || 'PENDING') === 'PENDING');
    if (selectedIds.size === pendingRecords.length && pendingRecords.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pendingRecords.map(r => r.id)));
    }
  };

  const toggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    setSelectedIds(newSet);
  };

  const handleDispatch = async () => {
    if (selectedIds.size === 0) return;
    setFormError(null);
    setFormSuccess(null);
    setProcessing(true);
    try {
      const res = await apiFetch('/api/manpower/outputs/invoice/process', {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          record_ids: Array.from(selectedIds)
        })
      });
      if (!res.ok) {
        throw new Error("Failed to process billing queue");
      }
      setSelectedIds(new Set());
      setFormSuccess(`Successfully queued ${selectedIds.size} records into the Finance ZATCA invoicing queue.`);
      fetchRecords();
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to generate invoices.");
    } finally {
      setProcessing(false);
    }
  };

  const stats = useMemo(() => {
    const total = totalItems || records.length;
    const pending = records.filter(r => (r.status || r.processing_status || 'PENDING') === 'PENDING').length;
    const processed = records.filter(r => ['READY', 'PROCESSED', 'INVOICED'].includes(r.status || r.processing_status)).length;
    const totalRevenue = records.reduce((acc, r) => {
      const val = Number(r.total_billable_amount ?? r.billing_amount ?? r.total_billable ?? r.amount ?? 0);
      return acc + (Number.isFinite(val) ? val : 0);
    }, 0);
    return { total, pending, processed, totalRevenue };
  }, [records, totalItems]);

  const totalPages = Math.max(1, Math.ceil((totalItems || records.length) / pageSize));

  return (
    <div className="w-full space-y-6">
      {/* KPI Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Invoicing Files"
          value={stats.total}
          icon={FileCheck}
          color="purple"
        />
        <SummaryCard
          title="Pending Invoice Queue"
          value={stats.pending}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Invoiced & Transferred"
          value={stats.processed}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Total Billable Portfolio"
          value={`SAR ${stats.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={FileCheck}
          color="blue"
        />
      </SummaryCardGrid>

      {/* Messages */}
      {formError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{formError}</span>
        </div>
      )}
      {formSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{formSuccess}</span>
        </div>
      )}

      {/* Table Container */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search by client, project, or code..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all"
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleDispatch}
              disabled={selectedIds.size === 0 || processing}
              className="px-4 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg disabled:opacity-50 transition-colors shadow-sm"
            >
              {processing ? 'Processing...' : `Queue for Finance Billing (${selectedIds.size})`}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold uppercase">
              <tr>
                <th className="py-3 px-4 w-10">
                  <button onClick={toggleSelectAll} className="text-slate-400 hover:text-slate-600">
                    {selectedIds.size > 0 && selectedIds.size === records.filter(r => (r.status || r.processing_status || 'PENDING') === 'PENDING').length ? (
                      <CheckSquare className="w-4 h-4 text-purple-700" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-4">Billing Code</th>
                <th className="py-3 px-4">Client & Project Target</th>
                <th className="py-3 px-4">Billing Period</th>
                <th className="py-3 px-4 text-center">Billable Hours</th>
                <th className="py-3 px-4 text-right">Billable Total (SAR)</th>
                <th className="py-3 px-4">Invoicing Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading invoicing queue...</p>
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No records ready for client invoicing"
                      description="Approve completed crew timesheets to queue billable hours for ZATCA client invoicing."
                    />
                  </td>
                </tr>
              ) : (
                records.map((r) => {
                  const isSelected = selectedIds.has(r.id);
                  const rowStatus = r.status || r.processing_status || "PENDING";
                  const isPending = rowStatus === "PENDING";
                  const hoursVal = Number(r.total_billable_hours ?? r.hours ?? r.total_hours ?? 0);
                  const rawBillable = r.total_billable_amount ?? r.billing_amount ?? r.total_billable ?? r.amount;
                  const billableDisplay = typeof rawBillable === "string" && rawBillable.toLowerCase().includes("restricted")
                    ? "Restricted"
                    : `SAR ${(Number.isFinite(Number(rawBillable)) ? Number(rawBillable) : 0).toFixed(2)}`;

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <button
                          onClick={() => toggleSelect(r.id)}
                          disabled={!isPending}
                          className="disabled:opacity-30"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-purple-700" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-4 font-mono font-medium text-purple-700">
                        {r.code || `INV-Q-${r.id.substring(0, 6)}`}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          {r.client_name || (typeof r.client === "object" ? r.client?.name : r.client) || "Client Entity"}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {r.project_name || r.deployment_group?.name || r.worker?.full_name || "Contract Project"}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                        {formatSafe(r.period_start || r.start_date, "dd MMM")} – {formatSafe(r.period_end || r.end_date, "dd MMM yyyy")}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-slate-800">
                        {(Number.isFinite(hoursVal) ? hoursVal : 0).toFixed(1)} hrs
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
                        {billableDisplay}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={rowStatus} />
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
          totalItems={totalItems || records.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
