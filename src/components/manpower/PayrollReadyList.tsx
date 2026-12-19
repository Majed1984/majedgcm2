import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from 'react';
import { Search, Calculator, CheckSquare, Square, CheckCircle2, Clock, AlertTriangle, Users } from 'lucide-react';
import { apiFetch } from "../../lib/apiFetch";
import { formatSafe } from "../../lib/dateUtils";
import { shouldMask } from "../../lib/erp-engines";
import { 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from "../SharedComponents";

export default function PayrollReadyList() {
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
  const maskRates = shouldMask(activeRole, "payroll_salaries");

  const fetchRecords = () => {
    setLoading(true);
    apiFetch(`/api/manpower/outputs/payroll?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}`, {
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
        console.error("Failed to load payroll outputs", err);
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
      const res = await apiFetch('/api/manpower/outputs/payroll/process', {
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
        throw new Error("Failed to dispatch payroll batch");
      }
      setSelectedIds(new Set());
      setFormSuccess(`Successfully dispatched ${selectedIds.size} payroll records to HR WPS queue.`);
      fetchRecords();
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to process records.");
    } finally {
      setProcessing(false);
    }
  };

  const stats = useMemo(() => {
    const total = totalItems || records.length;
    const pending = records.filter(r => (r.status || r.processing_status || 'PENDING') === 'PENDING').length;
    const processed = records.filter(r => ['READY', 'PROCESSED', 'PAID'].includes(r.status || r.processing_status)).length;
    const totalCost = records.reduce((acc, r) => {
      const val = Number(r.total_cost ?? r.payroll_amount ?? r.gross_pay_amount ?? r.amount ?? 0);
      return acc + (Number.isFinite(val) ? val : 0);
    }, 0);
    return { total, pending, processed, totalCost };
  }, [records, totalItems]);

  const totalPages = Math.max(1, Math.ceil((totalItems || records.length) / pageSize));

  return (
    <div className="w-full space-y-6">
      {/* KPI Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Payroll Files"
          value={stats.total}
          icon={Calculator}
          color="purple"
        />
        <SummaryCard
          title="Pending HR Dispatch"
          value={stats.pending}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Dispatched to WPS"
          value={stats.processed}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Batch Compensation Total"
          value={maskRates ? "*** SAR" : `SAR ${stats.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={Calculator}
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
              placeholder="Search by worker name, code..."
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
              {processing ? 'Processing...' : `Dispatch to HR WPS (${selectedIds.size})`}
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
                <th className="py-3 px-4">Record Code</th>
                <th className="py-3 px-4">Worker Profile</th>
                <th className="py-3 px-4">Billing Period</th>
                <th className="py-3 px-4 text-center">Approved Hours</th>
                <th className="py-3 px-4 text-right">Compensation Total</th>
                <th className="py-3 px-4">Processing Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading payroll outputs...</p>
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No payroll records ready"
                      description="Approve completed crew timesheets to populate records in the WPS payroll queue."
                    />
                  </td>
                </tr>
              ) : (
                records.map((r) => {
                  const isSelected = selectedIds.has(r.id);
                  const rowStatus = r.status || r.processing_status || "PENDING";
                  const isPending = rowStatus === "PENDING";
                  const workerName = r.worker_name || r.worker?.full_name || `${r.worker?.first_name || ''} ${r.worker?.last_name || ''}`.trim() || 'Tradesperson';
                  const workerCode = r.worker_code || r.worker?.code || r.worker?.worker_code || 'WRK-ID';
                  const workerTrade = r.trade || r.worker?.trade || "General";
                  const regHours = Number(r.approved_regular_hours ?? r.normal_hours ?? 0);
                  const otHours = Number(r.approved_overtime_hours ?? r.overtime_hours ?? 0);
                  const totalHrs = (Number.isFinite(regHours) ? regHours : 0) + (Number.isFinite(otHours) ? otHours : 0);
                  const rawPay = r.total_cost ?? r.payroll_amount ?? r.gross_pay_amount ?? r.amount;
                  const payDisplay = maskRates || (typeof rawPay === "string" && rawPay.toLowerCase().includes("restricted"))
                    ? "*** SAR"
                    : `SAR ${(Number.isFinite(Number(rawPay)) ? Number(rawPay) : 0).toFixed(2)}`;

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
                        {r.code || `PR-${r.id.substring(0, 6)}`}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{workerName}</div>
                        <div className="font-mono text-[11px] text-purple-600">{workerCode} • {workerTrade}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                        {formatSafe(r.period_start || r.start_date, "dd MMM")} – {formatSafe(r.period_end || r.end_date, "dd MMM yyyy")}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-medium text-slate-800">
                        {totalHrs.toFixed(1)} hrs
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
                        {payDisplay}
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
