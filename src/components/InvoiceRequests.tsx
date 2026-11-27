import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { CheckCircle, Clock, Search, Receipt, ArrowRight, ShieldCheck, FileText } from "lucide-react";
import axios from "axios";
import { FormError, WorkflowStepper, WorkflowStep } from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";
import { clsx } from "clsx";

export default function InvoiceRequests() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  useEffect(() => {
    fetchRequests();
  }, []);

  const fetchRequests = () => {
    axios.get("/api/invoice-requests").then((res) => {
      setRequests(Array.isArray(res.data) ? res.data : []);
      setLoading(false);
    }).catch(() => {
      setLoading(false);
    });
  };

  const approveRequest = async (id: string, clientId: string, amount: number) => {
    setFormError(null);
    try {
      await axios.post(`/api/invoice-requests/${id}/approve`);
      fetchRequests();
    } catch (e) {
      setFormError("Failed to approve request.");
    }
  };

  const filteredRequests = requests.filter((req) => {
    const matchesSearch = 
      req.code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.project?.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.project?.contract?.client?.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.description?.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus = statusFilter === "ALL" || req.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const totalClaims = requests.length;
  const pendingAmount = requests.filter(r => r.status === "PENDING").reduce((acc, r) => acc + (parseFloat(r.amount) || 0), 0);
  const approvedCount = requests.filter(r => r.status === "APPROVED").length;
  const invoicedCount = requests.filter(r => r.status === "INVOICED").length;

  const workflowSteps: WorkflowStep[] = [
    { id: "claim", stepNumber: 1, label: "Milestone Claim", subtitle: "Project Delivery Claim", state: "completed" },
    { id: "ops", stepNumber: 2, label: "Operations Verification", subtitle: "PM Claim Validation", state: requests.some(r => r.status === "PENDING") ? "current" : "completed" },
    { id: "ready", stepNumber: 3, label: "Invoice-Ready Queue", subtitle: "Finance Ready", state: approvedCount > 0 ? "current" : "upcoming" },
    { id: "zatca", stepNumber: 4, label: "ZATCA Tax Invoice", subtitle: "Fatoorah Generation", state: invoicedCount > 0 ? "completed" : "upcoming" },
  ];

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* 4-Step Milestone Billing Stepper */}
      <WorkflowStepper steps={workflowSteps} />

      <FormError message={formError} />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200/60 shadow-xs relative overflow-hidden">
        <div className="relative z-10">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-100">
              Macro Stage 6 • Billing & Revenue Recognition
            </span>
          </div>
          <h2 className="text-2xl font-extrabold text-slate-900 flex items-center gap-3 tracking-tight mt-1.5">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <Receipt size={20} />
            </div>
            Project Billing Claims & Milestone Invoicing
          </h2>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Operations stage claims submitted by project managers for formal finance verification and ZATCA tax invoice release.
          </p>
        </div>
      </div>

      {/* 4-Card KPI Summary Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Total Billing Claims</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{totalClaims}</p>
          <span className="text-[10px] text-slate-500 font-semibold mt-0.5 block">Recorded milestone submissions</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600">Pending Review</p>
          <p className="text-2xl font-black text-amber-700 mt-1">SAR {pendingAmount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</p>
          <span className="text-[10px] text-amber-600/80 font-semibold mt-0.5 block">Awaiting commercial approval</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-blue-600">Invoice-Ready</p>
          <p className="text-2xl font-black text-blue-700 mt-1">{approvedCount}</p>
          <span className="text-[10px] text-blue-600/80 font-semibold mt-0.5 block">Approved for tax invoicing</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-600">Billed to ZATCA</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{invoicedCount}</p>
          <span className="text-[10px] text-emerald-600/80 font-semibold mt-0.5 block">Official invoices issued</span>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        {/* Search & Status Filters */}
        <div className="p-4 border-b border-brand-border bg-slate-50/50 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 max-w-md w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search claims by code, project, or client..." 
                className="w-full pl-10 pr-4 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple shadow-xs"
              />
            </div>
            <div className="text-xs font-bold text-slate-500">
              Showing <span className="text-slate-900 font-extrabold">{filteredRequests.length}</span> of {requests.length}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1">
            {[
              { id: "ALL", label: "All Claims" },
              { id: "PENDING", label: "Pending Approval" },
              { id: "APPROVED", label: "Invoice-Ready" },
              { id: "INVOICED", label: "Invoiced" },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={clsx(
                  "px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer",
                  statusFilter === f.id
                    ? "bg-brand-purple text-white shadow-xs"
                    : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/80 border-b border-brand-border text-[10px] font-extrabold uppercase text-brand-text-secondary tracking-wider">
                <th className="px-5 py-3.5">Claim Code</th>
                <th className="px-5 py-3.5">Project</th>
                <th className="px-5 py-3.5">Client</th>
                <th className="px-5 py-3.5 text-right">Claim Amount (SAR)</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Date</th>
                <th className="px-5 py-3.5 text-center">Workflow Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border">
              {loading ? (
                <tr><td colSpan={7} className="px-6 py-8 text-center text-brand-text-secondary">Loading requests...</td></tr>
              ) : filteredRequests.length === 0 ? (
                <tr><td colSpan={7} className="px-6 py-8 text-center text-brand-text-secondary">No matching invoice requests found.</td></tr>
              ) : (
                filteredRequests.map((req) => (
                  <tr key={req.id} className="hover:bg-slate-50 transition-colors group">
                    <td className="px-5 py-3.5 font-bold font-mono text-brand-purple">{req.code}</td>
                    <td className="px-5 py-3.5">
                      <Link to={`/projects/${req.projectId}?tab=billing`} className="font-bold text-slate-900 hover:text-brand-purple">
                        {req.project?.title || "Project Milestone"}
                      </Link>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 font-semibold">
                      {req.project?.contract?.client?.name || "Corporate Client"}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-slate-900 font-bold whitespace-nowrap">
                      SAR {(req.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                        req.status === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                        req.status === 'APPROVED' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                        req.status === 'INVOICED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                        'bg-slate-50 text-slate-700 border-slate-200'
                      }`}>
                        {req.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-slate-500 whitespace-nowrap">{formatSafe(req.createdAt, 'MMM d, yyyy')}</td>
                    <td className="px-5 py-3.5 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        <Link 
                          to={`/projects/${req.projectId}?tab=billing`}
                          className="px-2 py-1 text-[11px] font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
                          title="View in Project Billing"
                        >
                          View Project
                        </Link>
                        {req.status === 'PENDING' && (
                          <button 
                            onClick={() => approveRequest(req.id, req.project?.clientId || req.project?.contract?.clientId, req.amount)}
                            className="px-2 py-1 text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white rounded-md transition-colors shadow-xs"
                          >
                            Approve Claim
                          </button>
                        )}
                        {req.status === 'APPROVED' && (
                          <Link 
                            to={`/finance/invoices/new?requestId=${req.id}&clientId=${req.project?.clientId || req.project?.contract?.clientId || ''}&amount=${req.amount}`}
                            className="px-2 py-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md transition-colors shadow-xs"
                          >
                            Generate Tax Invoice →
                          </Link>
                        )}
                        {req.status === 'INVOICED' && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            Billed
                          </span>
                        )}
                      </div>
                    </td>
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
