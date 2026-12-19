import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import { loadProjectOptions } from "../lib/projectOptions";
import React, { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { 
  CheckCircle, Clock, Search, Receipt, ArrowRight, ShieldCheck, 
  FileText, RefreshCw, Plus, Check, AlertTriangle, Building2, ExternalLink
} from "lucide-react";
import axios from "axios";
import { 
  FormError, 
  FormSuccess,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  Pagination,
  ApprovalAuthorityBanner
} from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";
import { hasPermission, shouldMask } from "../lib/erp-engines";

// Strict SAR Currency Formatter
const formatSAR = (amount: number) => {
  return `SAR ${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

export default function InvoiceRequests() {
  const [requests, setRequests] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 12;

  // New Claim Inline Submission Form State
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [claimProjectId, setClaimProjectId] = useState("");
  const [claimDescription, setClaimDescription] = useState("");
  const [claimAmount, setClaimAmount] = useState<number | "">("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejectingClaim, setRejectingClaim] = useState<{ id: string; code: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const activeRole = sessionRoleValue() || "Viewer";
  const isCostMasked = shouldMask(activeRole, "finance_totals");
  const canApprove = hasPermission(activeRole, "finance", "approve");
  const canReject = canApprove || hasPermission(activeRole, "projects", "approve");

  useEffect(() => {
    fetchRequests();
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const fetchRequests = () => {
    setLoading(true);
    setFormError(null);
    Promise.all([
      axios.get("/api/invoice-requests"),
      loadProjectOptions().catch(() => ({ data: [] }))
    ]).then(([reqRes, prjRes]) => {
      setRequests(Array.isArray(reqRes.data) ? reqRes.data : []);
      const pData = prjRes.data;
      const pList = Array.isArray(pData) ? pData : (pData?.items || []);
      setProjects(pList);
      if (pList.length > 0 && !claimProjectId) {
        setClaimProjectId(pList[0].id);
      }
    }).catch(err => {
      console.warn(err);
      setFormError("Failed to load project billing claims registry.");
    }).finally(() => {
      setLoading(false);
    });
  };

  const approveRequest = async (id: string) => {
    if (processingId) return;
    setProcessingId(id);
    setFormError(null);
    setFormSuccess(null);
    try {
      await axios.post(`/api/invoice-requests/${id}/approve`, {});
      setFormSuccess("Milestone claim successfully approved and routed into Invoice-Ready finance queue.");
      fetchRequests();
    } catch (e: any) {
      const msg = e.response?.data?.error || e.response?.data?.message || e.message || "Failed to approve billing claim.";
      setFormError(msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setProcessingId(null);
    }
  };

  const confirmRejectRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingClaim || processingId) return;
    setProcessingId(rejectingClaim.id);
    setFormError(null);
    setFormSuccess(null);
    try {
      await axios.post(`/api/invoice-requests/${rejectingClaim.id}/reject`, {
        reason: rejectReason.trim() || "Rejected during review"
      });
      setFormSuccess(`Milestone claim ${rejectingClaim.code} rejected.`);
      setRejectingClaim(null);
      setRejectReason("");
      fetchRequests();
    } catch (err: any) {
      const msg = err.response?.data?.error || err.response?.data?.message || err.message || "Failed to reject billing claim.";
      setFormError(msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setProcessingId(null);
    }
  };

  const handleSubmitNewClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimProjectId || !claimAmount || Number(claimAmount) <= 0) {
      setFormError("Please select a project and specify a positive claim amount.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    setFormSuccess(null);
    try {
      await axios.post("/api/invoice-requests", {
        projectId: claimProjectId,
        amount: parseFloat(String(claimAmount)),
        description: claimDescription || "Milestone Delivery Claim"
      });
      setFormSuccess("Milestone delivery claim registered successfully. Awaiting operations verification.");
      setShowSubmitModal(false);
      setClaimDescription("");
      setClaimAmount("");
      fetchRequests();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to submit milestone claim.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered Requests
  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      const term = searchQuery.toLowerCase().trim();
      const matchesSearch = 
        !term ||
        req.code?.toLowerCase().includes(term) ||
        req.project?.title?.toLowerCase().includes(term) ||
        req.project?.contract?.client?.name?.toLowerCase().includes(term) ||
        req.description?.toLowerCase().includes(term);

      const matchesStatus = statusFilter === "ALL" || req.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [requests, searchQuery, statusFilter]);

  // Paginated Requests
  const paginatedRequests = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRequests.slice(start, start + pageSize);
  }, [filteredRequests, currentPage, pageSize]);

  // KPI Calculations
  const totalClaims = requests.length;
  const pendingAmount = requests
    .filter(r => r.status === "PENDING")
    .reduce((acc, r) => acc + (parseFloat(r.amount) || 0), 0);
  const approvedCount = requests.filter(r => r.status === "APPROVED").length;
  const invoicedCount = requests.filter(r => r.status === "INVOICED").length;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Finance & Compliance", href: "/finance" },
              { label: "Milestone Billing Claims" }
            ]} 
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Receipt size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Milestone Billing Claims Console
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Operations stage claims submitted by project managers for formal finance verification and ZATCA tax invoice release.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={fetchRequests}
            title="Refresh Claims"
          >
            Refresh
          </ActionButton>
          {(hasPermission(activeRole, "projects", "edit") || hasPermission(activeRole, "finance", "create")) && (
            <ActionButton
              variant="primary"
              icon={Plus}
              onClick={() => setShowSubmitModal(!showSubmitModal)}
            >
              Submit Milestone Claim
            </ActionButton>
          )}
        </div>
      </div>

      <ApprovalAuthorityBanner
        workflowKey="billing_claim"
        currentRole={activeRole}
      />

      {/* 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Billing Claims"
          value={`${totalClaims} Claims`}
          icon={Receipt}
          color="purple"
        />
        <SummaryCard
          title="Pending Operations Review"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(pendingAmount)}
          icon={Clock}
          color={pendingAmount > 0 ? "amber" : "slate"}
        />
        <SummaryCard
          title="Approved for Billing"
          value={`${approvedCount} Ready`}
          icon={CheckCircle}
          color="blue"
        />
        <SummaryCard
          title="Invoiced to ZATCA"
          value={`${invoicedCount} Billed`}
          icon={ShieldCheck}
          color="green"
        />
      </SummaryCardGrid>

      {/* Optional Inline New Claim Submission Card */}
      {showSubmitModal && (
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
              <Plus size={16} className="text-brand-purple" />
              Submit Milestone Delivery Claim for Verification
            </h3>
            <button
              onClick={() => setShowSubmitModal(false)}
              className="text-xs font-bold text-slate-400 hover:text-slate-700"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleSubmitNewClaim} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Target Project <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  value={claimProjectId}
                  onChange={e => setClaimProjectId(e.target.value)}
                  className="w-full text-xs font-bold bg-white border border-brand-border rounded-xl px-3.5 py-2.5 focus:outline-none focus:ring-1 focus:ring-brand-purple"
                >
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      [{p.code || "PRJ"}] {p.title || p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Claim Value in SAR <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  placeholder="e.g. 150000"
                  value={claimAmount}
                  onChange={e => setClaimAmount(parseFloat(e.target.value) || "")}
                  className="w-full text-xs font-mono font-bold bg-slate-50 border border-brand-border rounded-xl px-3.5 py-2.5 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Milestone Description / Delivery Reference
                </label>
                <input
                  type="text"
                  placeholder="e.g. Phase 2 Foundation Piling Inspection Cleared"
                  value={claimDescription}
                  onChange={e => setClaimDescription(e.target.value)}
                  className="w-full text-xs font-medium bg-slate-50 border border-brand-border rounded-xl px-3.5 py-2.5 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setShowSubmitModal(false)}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                variant="primary"
                loading={isSubmitting}
                icon={Check}
              >
                Submit Claim for Operations Approval
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Inline Reject Reason Panel */}
      {rejectingClaim && (
        <form
          onSubmit={confirmRejectRequest}
          className="bg-rose-50/70 rounded-xl border border-rose-200 p-5 shadow-xs space-y-3 animate-fade-in"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-rose-800 uppercase tracking-wide flex items-center gap-2">
              <AlertTriangle size={15} className="text-rose-600" />
              Reject Billing Claim {rejectingClaim.code}
            </h3>
            <button
              type="button"
              onClick={() => {
                setRejectingClaim(null);
                setRejectReason("");
              }}
              className="text-xs font-bold text-slate-500 hover:text-slate-800"
            >
              Cancel
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              placeholder="Enter rejection reason (e.g. Missing surveyor backup sheet)..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="flex-1 text-xs bg-white border border-rose-200 rounded-xl px-3.5 py-2 focus:outline-none focus:ring-1 focus:ring-rose-500"
              autoFocus
            />
            <ActionButton
              type="submit"
              variant="outline"
              loading={processingId === rejectingClaim.id}
              className="text-rose-700 border-rose-300 bg-white hover:bg-rose-100"
            >
              Confirm Rejection
            </ActionButton>
          </div>
        </form>
      )}

      {/* Master Claims Workspace Table */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        {/* Search & Status Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/90 rounded-xl border border-slate-200">
            {[
              { id: "ALL", label: `All Claims (${requests.length})` },
              { id: "PENDING", label: `Pending (${requests.filter(r => r.status === "PENDING").length})` },
              { id: "APPROVED", label: `Approved (${requests.filter(r => r.status === "APPROVED").length})` },
              { id: "INVOICED", label: `Invoiced (${requests.filter(r => r.status === "INVOICED").length})` },
              { id: "REJECTED", label: "Rejected" },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === tab.id ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search size={14} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search claims..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full ps-9 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        {/* Standardized Claims Table */}
        <div className="overflow-x-auto rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                <th className="p-3.5">Claim Code</th>
                <th className="p-3.5">Project Title & Client</th>
                <th className="p-3.5">Milestone Description</th>
                <th className="p-3.5">Claim Amount</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-end">Verification & Release</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-12 text-slate-500 font-medium">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <RefreshCw className="animate-spin text-brand-purple" size={20} />
                      <span>Loading claims registry...</span>
                    </div>
                  </td>
                </tr>
              ) : paginatedRequests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center">
                    <EmptyState
                      icon={Receipt}
                      title="No Billing Claims Found"
                      description={
                        searchQuery 
                          ? `No milestone claims match "${searchQuery}". Clear your search or submit a new claim.`
                          : "No milestone delivery claims found under current filter."
                      }
                      action={
                        <ActionButton variant="primary" icon={Plus} onClick={() => setShowSubmitModal(true)}>
                          Submit First Milestone Claim
                        </ActionButton>
                      }
                    />
                  </td>
                </tr>
              ) : (
                paginatedRequests.map(req => {
                  const clientName = req.project?.contract?.client?.name || req.client?.name || "Client Partner";
                  const clientCr = req.project?.contract?.client?.crNumber || req.project?.contract?.client?.cr_number || "";
                  const projectTitle = req.project?.title || "Contract Delivery";
                  const isApproved = req.status === "APPROVED";
                  const isPending = req.status === "PENDING";
                  const isInvoiced = req.status === "INVOICED";

                  return (
                    <tr key={req.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 font-mono font-bold text-brand-purple">
                        {req.code}
                        <span className="block text-[11px] text-slate-400 font-mono mt-0.5">
                          {formatSafe(req.createdAt, "yyyy-MM-dd")}
                        </span>
                      </td>

                      <td className="p-3.5">
                        <div className="font-bold text-slate-900 text-xs">{projectTitle}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <Building2 size={12} className="text-slate-400" />
                          <span>{clientName}</span>
                          {clientCr && <span className="font-mono text-[11px] text-slate-400">({clientCr})</span>}
                        </div>
                      </td>

                      <td className="p-3.5 text-slate-700">
                        {req.description || "Milestone Delivery Verification"}
                      </td>

                      <td className="p-3.5 font-mono font-bold tabular-nums text-sm text-slate-900">
                        {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(parseFloat(req.amount) || 0)}
                      </td>

                      <td className="p-3.5">
                        <StatusBadge 
                          status={req.status} 
                          variant={isInvoiced ? "success" : isApproved ? "info" : isPending ? "warning" : "error"} 
                        />
                      </td>

                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {isPending && (
                            <>
                              {req.createdBySelf && (
                                <span
                                  title="Separation of duties: A different authorized approver (e.g. Finance Manager) must approve this claim."
                                  className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg"
                                >
                                  Needs 2nd Approver (SoD)
                                </span>
                              )}
                              {canApprove && (
                                <ActionButton
                                  type="button"
                                  variant="primary"
                                  loading={processingId === req.id}
                                  disabled={Boolean(processingId)}
                                  onClick={() => approveRequest(req.id)}
                                  className="py-1 px-2.5 text-[11px]"
                                >
                                  Verify & Approve
                                </ActionButton>
                              )}
                              {canReject && (
                                <ActionButton
                                  type="button"
                                  variant="outline"
                                  disabled={Boolean(processingId)}
                                  onClick={() => {
                                    setRejectingClaim({ id: req.id, code: req.code });
                                    setRejectReason("");
                                  }}
                                  className="py-1 px-2.5 text-[11px] text-rose-600 border-rose-200 hover:bg-rose-50"
                                >
                                  Reject
                                </ActionButton>
                              )}
                              {!canApprove && !canReject && (
                                <span className="text-[11px] text-slate-400 font-medium">Awaiting Finance Approval</span>
                              )}
                            </>
                          )}

                          {isApproved && (
                            <Link
                              to={`/finance/invoices/new?requestId=${req.id}&clientId=${req.project?.clientId || req.project?.contract?.clientId || req.clientId || ""}&amount=${req.amount}&description=${encodeURIComponent(req.description || "")}`}
                            >
                              <ActionButton
                                type="button"
                                variant="secondary"
                                icon={ArrowRight}
                                className="py-1 px-2.5 text-[11px]"
                              >
                                Generate Tax Invoice
                              </ActionButton>
                            </Link>
                          )}

                          {isInvoiced && (
                            <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                              <CheckCircle size={13} /> Official Invoice Released
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          currentPage={currentPage}
          totalPages={Math.ceil(filteredRequests.length / pageSize) || 1}
          totalItems={filteredRequests.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
        />
      </div>
    </div>
  );
}
