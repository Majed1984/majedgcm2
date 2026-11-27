import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from 'react';
import { Search, FileCheck, CheckSquare, Square } from 'lucide-react';
import { format } from 'date-fns';
import axios from 'axios';
import { FormError, Pagination } from "../SharedComponents";

export default function InvoiceReadyList() {
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [processing, setProcessing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 25;

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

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
        } else {
          setRecords(Array.isArray(data) ? data : []);
        }
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setRecords([]);
        setLoading(false);
      });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const toggleSelectAll = () => {
    if (selectedIds.size === records.filter(r => r.status === 'PENDING').length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(records.filter(r => r.status === 'PENDING').map(r => r.id)));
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
    setProcessing(true);
    try {
      await axios.post('/api/manpower/outputs/invoice/process', {
        record_ids: Array.from(selectedIds)
      });
      setSelectedIds(new Set());
      fetchRecords();
    } catch (err) {
      console.error(err);
      setFormError("Failed to process records.");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="w-full space-y-6">
      <FormError message={formError} />
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Invoice Ready</h2>
          <p className="text-sm text-slate-500">Processed outputs ready for Finance billing.</p>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={handleDispatch}
            disabled={selectedIds.size === 0 || processing}
            className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
          >
            {processing ? 'Processing...' : `Dispatch to Finance (${selectedIds.size})`}
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search by client, code..."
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
        ) : records.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-12 h-12 bg-slate-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <FileCheck className="text-slate-400" size={24} />
            </div>
            <h3 className="text-slate-900 font-medium mb-1">No invoice records found</h3>
            <p className="text-slate-500 text-sm">Approve timesheets to generate invoice-ready records.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4 font-medium w-10">
                    <button onClick={toggleSelectAll} className="text-slate-400 hover:text-slate-600">
                      {selectedIds.size > 0 && selectedIds.size === records.filter(r => r.status === 'PENDING').length ? <CheckSquare size={18} /> : <Square size={18} />}
                    </button>
                  </th>
                  <th className="px-6 py-4 font-medium">Record Code</th>
                  <th className="px-6 py-4 font-medium">Client</th>
                  <th className="px-6 py-4 font-medium">Period</th>
                  <th className="px-6 py-4 font-medium">Hours</th>
                  <th className="px-6 py-4 font-medium">Total Billing</th>
                  <th className="px-6 py-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {records.map((rec) => (
                  <tr key={rec.id} className={`hover:bg-slate-50 transition-colors ${selectedIds.has(rec.id) ? 'bg-indigo-50/50' : ''}`}>
                    <td className="px-6 py-4">
                      {rec.status === 'PENDING' ? (
                        <button onClick={() => toggleSelect(rec.id)} className={`text-slate-400 hover:text-indigo-600 ${selectedIds.has(rec.id) ? 'text-indigo-600' : ''}`}>
                          {selectedIds.has(rec.id) ? <CheckSquare size={18} /> : <Square size={18} />}
                        </button>
                      ) : (
                        <div className="w-[18px]"></div>
                      )}
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-900">{rec.code}</td>
                    <td className="px-6 py-4">
                      <div className="font-medium text-slate-700">{rec.client?.name || 'Unknown'}</div>
                      <div className="text-xs text-slate-500">
                        {rec.deployment_group?.code ? `Group: ${rec.deployment_group?.code}` : `Module: ${rec.sourceModule || rec.source_module || 'N/A'}`}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-slate-600">
                      {rec.period_start ? (
                        `${format(new Date(rec.period_start), 'MMM d')} - ${rec.period_end ? format(new Date(rec.period_end), 'MMM d, yyyy') : ''}`
                      ) : rec.createdAt ? (
                        format(new Date(rec.createdAt), 'MMM d, yyyy')
                      ) : (
                        'N/A'
                      )}
                    </td>
                    <td className="px-6 py-4 text-slate-700">
                      {rec.total_billable_hours && rec.total_billable_hours > 0 ? (
                        `${rec.total_billable_hours} hrs`
                      ) : (
                        <span className="text-slate-400 italic">Flat Fee / Milestone</span>
                      )}
                    </td>
                    <td className="px-6 py-4 font-bold text-slate-900 font-mono tabular-nums">
                      SAR {Number(rec.total_billing || rec.amount || rec.billing_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${rec.status === 'PROCESSED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {rec.status || 'PENDING'}
                      </span>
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
