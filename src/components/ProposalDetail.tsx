import { enquiryClassificationLabel } from "../lib/enquiryClassification";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Edit, FileCode2, CheckCircle2, Briefcase, Clock, 
  RefreshCw, History, Download, Building2, DollarSign, Calendar, 
  Send, AlertCircle, FileText, CheckSquare, ArrowRight, ShieldCheck,
  TrendingUp, Award, Layers, ShoppingCart
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getProposalWorkflowSteps, 
  ActionButton, 
  ConfirmModal,
  StatusBadge, 
  SummaryCardGrid, 
  SummaryCard, 
  FormError 
} from "./SharedComponents";

export default function ProposalDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [transaction, setTransaction] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const [creatingSo, setCreatingSo] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmConvertOpen, setConfirmConvertOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"overview" | "commercial" | "approvals" | "contract">("overview");

  useEffect(() => {
    fetchProposal();
  }, [id]);

  const fetchProposal = () => {
    Promise.all([
      axios.get(`/api/proposals/${id}`),
      axios.get(`/api/proposals/${id}/transaction`).catch(() => ({ data: null }))
    ]).then(([res, trxRes]) => {
      setProposal(res.data);
      setTransaction(trxRes.data);
      setLoading(false);
    }).catch(() => {
      setFormError("Failed to load proposal details.");
      setLoading(false);
    });
  };

  const updateStatus = async (status: string, reason?: string) => {
    setFormError(null);
    try {
      if (status === 'INTERNAL_APPROVAL_PENDING') {
        await axios.post(`/api/proposals/${id}/upload-final`, { fileDocumentId: "DOC-SIMULATED-PDF" });
      } else if (status === 'READY_FOR_SUBMISSION') {
        await axios.put(`/api/proposals/${id}`, { status });
      } else {
        await axios.put(`/api/proposals/${id}`, { status, ...(reason && { rejectReason: reason }) });
      }
      fetchProposal();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to update status");
    }
  };

  const convertToContract = () => {
    if (proposal.contract) {
      setFormError("This proposal has already been converted to a contract.");
      return;
    }
    setConfirmConvertOpen(true);
  };

  const executeConvertToContract = async () => {
    setConfirmConvertOpen(false);
    setFormError(null);
    setConverting(true);
    try {
      const res = await axios.post(`/api/proposals/${id}/convert`);
      navigate(`/contracts/${res.data.id}`);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to convert to contract.");
      setConverting(false);
    }
  };

  const handleCreateSalesOrder = async () => {
    if (!proposal?.id) return;
    setFormError(null);
    setCreatingSo(true);
    try {
      const res = await axios.post(`/api/sales/orders/from-proposal/${proposal.id}`, {});
      navigate(`/sales?orderId=${res.data.id}`);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to create Sales Order from proposal.");
      setCreatingSo(false);
    }
  };

  const getStatusBadgeVariant = (status: string): "purple" | "info" | "success" | "warning" | "error" | "neutral" => {
    switch (status) {
      case "WON":
      case "CONVERTED":
      case "CONVERTED_TO_CONTRACT":
        return "success";
      case "APPROVED":
      case "READY_FOR_SUBMISSION":
        return "info";
      case "INTERNAL_APPROVAL_PENDING":
      case "SUBMITTED":
      case "UNDER_REVIEW":
        return "warning";
      case "LOST":
      case "REJECTED":
        return "error";
      case "DRAFT":
      case "COSTING":
      case "ESTIMATION":
        return "purple";
      default:
        return "neutral";
    }
  };

  if (loading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/4 mb-4"></div>
        <div className="h-32 bg-slate-200 rounded-2xl"></div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 bg-slate-200 rounded-xl"></div>
          ))}
        </div>
      </div>
    );
  }

  if (!proposal) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Proposals Matrix", href: "/proposals" }]} />
        <div className="bg-red-50 border border-red-100 rounded-2xl p-8 text-center max-w-lg mx-auto">
          <AlertCircle className="w-8 h-8 text-red-600 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-red-950">Proposal Not Found</h3>
          <p className="text-xs text-red-700 mt-1 mb-4">The requested proposal could not be retrieved.</p>
          <ActionButton variant="outline" onClick={() => navigate("/proposals")}>
            Return to Proposals Matrix
          </ActionButton>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Breadcrumb Navigation */}
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Proposals Matrix", href: "/proposals" }, 
          { label: proposal.code }
        ]} 
      />

      <FormError message={formError} />

      {/* 7-Step Commercial Stepper */}
      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • مسار اعتماد وتنفيذ العرض"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "overview")} 
      />

      {/* Dossier Header Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <FileCode2 size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-brand-purple bg-indigo-50/80 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge 
                status={proposal.status.replace(/_/g, " ")} 
                variant={getStatusBadgeVariant(proposal.status)} 
              />
              <span className="text-xs font-medium text-slate-500">
                Version {proposal.version || 1}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1.5">
              {proposal.title}
            </h1>
            <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <Building2 size={13} className="text-slate-400" />
                {proposal.client?.name || "Corporate Client"}
              </span>
              {proposal.rfq && (
                <Link to={`/rfqs/${proposal.rfq.id}`} className="hover:text-brand-purple font-mono underline">
                  RFQ: {proposal.rfq.code} · {enquiryClassificationLabel(proposal.rfq)}
                </Link>
              )}
              {proposal.validUntil && (
                <span className="inline-flex items-center gap-1">
                  <Calendar size={13} /> Valid Until: {new Date(proposal.validUntil).toLocaleDateString()}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons Toolbar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {['DRAFT', 'REVISION_STAGE', 'COSTING'].includes(proposal.status) && (
            <ActionButton 
              variant="primary" 
              icon={FileCode2}
              onClick={() => updateStatus('INTERNAL_APPROVAL_PENDING')}
            >
              Upload Final & Request Approval
            </ActionButton>
          )}

          <Link
            to={`/proposals/${proposal.id}/transaction`}
            className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs"
          >
            <DollarSign size={14} className="text-brand-purple" />
            Quotation Ledger
          </Link>

          <Link
            to={`/proposals/${proposal.id}/approval`}
            className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs"
          >
            <CheckSquare size={14} className="text-brand-purple" />
            Approval Gate
          </Link>

          <Link
            to={`/proposals/${proposal.id}/submission`}
            className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs"
          >
            <Send size={14} className="text-brand-blue" />
            Client Submission
          </Link>

          <Link
            to={`/proposals/${proposal.id}/follow-up`}
            className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs"
          >
            <Clock size={14} className="text-amber-600" />
            Outcome
          </Link>

          <Link
            to={`/proposals/${proposal.id}/version-history`}
            className="px-3 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 hover:text-slate-900 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs"
          >
            <History size={14} />
            Versions
          </Link>

          {["APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "WON"].includes(proposal.status) && (
            <ActionButton
              variant="primary"
              icon={ShoppingCart}
              onClick={handleCreateSalesOrder}
              loading={creatingSo}
            >
              Create Sales Order
            </ActionButton>
          )}

          {["WON", "ACCEPTED"].includes(proposal.status) && !proposal.contract && (
            <ActionButton
              variant="primary"
              icon={Briefcase}
              onClick={convertToContract}
              loading={converting}
            >
              Convert to Contract
            </ActionButton>
          )}

          <button
            onClick={async () => {
              try {
                const resourcePath = `/api/proposals/${proposal.id}/pdf`;
                const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                const scopedToken = tokenRes.data.downloadToken;
                window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank");
              } catch (e: any) {
                setFormError(e?.response?.data?.error || "Failed to generate secure proposal PDF link.");
              }
            }}
            className="px-3 py-2 bg-indigo-50/80 border border-indigo-200 text-brand-purple hover:bg-indigo-100 rounded-lg font-semibold flex items-center gap-1.5 transition-colors text-xs cursor-pointer"
          >
            <Download size={14} />
            PDF Export
          </button>

          <Link
            to={`/proposals/${proposal.id}/edit`}
            className="p-2 bg-white border border-brand-border text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-lg transition-colors"
            title="Edit Proposal"
          >
            <Edit size={16} />
          </Link>
        </div>
      </div>

      {/* 4-Card Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Proposal Value"
          value={`SAR ${(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: "Commercial Gross Value", isPositive: true }}
        />
        <SummaryCard
          title="Target Gross Margin"
          value={proposal.targetMargin != null ? `${proposal.targetMargin}%` : "Not Set"}
          icon={TrendingUp}
          color="blue"
          trend={{ value: "Target Profit Threshold", isPositive: true }}
        />
        <SummaryCard
          title="Submission Status"
          value={proposal.status.replace(/_/g, " ")}
          icon={Award}
          color={proposal.status === "WON" ? "green" : proposal.status === "LOST" ? "amber" : "slate"}
          trend={{ value: `Version ${proposal.version || 1}`, isPositive: true }}
        />
        <SummaryCard
          title="Contract Binding"
          value={proposal.contract ? "Converted to Contract" : "Pending Win Handover"}
          icon={Briefcase}
          color={proposal.contract ? "green" : "slate"}
          trend={{ value: proposal.contract ? proposal.contract.code : "Awaiting Conversion", isPositive: !!proposal.contract }}
        />
      </SummaryCardGrid>

      {/* Contract Notification Banner if converted */}
      {proposal.contract && (
        <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Briefcase size={18} />
            </div>
            <div>
              <h3 className="font-semibold text-emerald-950 text-sm">Active Contract Generated</h3>
              <p className="text-xs text-emerald-700 mt-0.5">
                This proposal was successfully converted into legal contract <span className="font-mono font-semibold">{proposal.contract.code}</span>.
              </p>
            </div>
          </div>
          <Link
            to={`/contracts/${proposal.contract.id}`}
            className="px-4 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 transition-colors shadow-xs inline-flex items-center gap-1.5 shrink-0"
          >
            Open Contract Dossier <ArrowRight size={14} />
          </Link>
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="border-b border-brand-border overflow-x-auto">
        <div className="flex gap-6 min-w-max">
          <button
            onClick={() => setActiveTab("overview")}
            className={`pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 cursor-pointer whitespace-nowrap ${
              activeTab === "overview"
                ? "border-brand-purple text-brand-purple"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Overview & Scope
          </button>
          <button
            onClick={() => setActiveTab("commercial")}
            className={`pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 cursor-pointer whitespace-nowrap ${
              activeTab === "commercial"
                ? "border-brand-purple text-brand-purple"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Commercial Quotation & BoQ
          </button>
          <button
            onClick={() => setActiveTab("approvals")}
            className={`pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 cursor-pointer whitespace-nowrap ${
              activeTab === "approvals"
                ? "border-brand-purple text-brand-purple"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Sign-Off & Audit Trail
          </button>
        </div>
      </div>

      {/* Tab 1: Overview */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Executive Scope & Deliverables
              </h3>
              <div className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-wrap bg-slate-50/70 p-4 rounded-lg border border-brand-border">
                {proposal.deliverables || proposal.scope || "No specific deliverables specified."}
              </div>

              {proposal.notes && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-1.5">
                    Internal Commercial Notes
                  </h4>
                  <p className="text-xs sm:text-sm text-slate-600 bg-slate-50/70 p-3.5 rounded-lg border border-brand-border">
                    {proposal.notes}
                  </p>
                </div>
              )}

              {proposal.rejectReason && (
                <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-4">
                  <h4 className="text-xs font-semibold text-rose-950 mb-1 flex items-center gap-1.5">
                    <AlertCircle size={14} className="text-rose-600" /> Lost / Rejection Reason
                  </h4>
                  <p className="text-xs text-rose-700 font-medium">{proposal.rejectReason}</p>
                </div>
              )}
            </div>

            {/* Quick Transition Links */}
            <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                Lifecycle Action Gates
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Link
                  to={`/proposals/${proposal.id}/approval`}
                  className="p-3.5 bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 rounded-lg transition-all group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 group-hover:text-brand-purple">
                      1. Executive Approval
                    </span>
                    <ArrowRight size={14} className="text-slate-400 group-hover:text-brand-purple" />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Review internal risk & margins</p>
                </Link>

                <Link
                  to={`/proposals/${proposal.id}/submission`}
                  className="p-3.5 bg-slate-50/80 hover:bg-blue-50/60 border border-brand-border hover:border-blue-200 rounded-lg transition-all group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 group-hover:text-blue-700">
                      2. Client Dispatch
                    </span>
                    <ArrowRight size={14} className="text-slate-400 group-hover:text-blue-700" />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Formal transmission to customer</p>
                </Link>

                <Link
                  to={`/proposals/${proposal.id}/follow-up`}
                  className="p-3.5 bg-slate-50/80 hover:bg-amber-50/60 border border-brand-border hover:border-amber-200 rounded-lg transition-all group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 group-hover:text-amber-700">
                      3. Win/Loss Outcome
                    </span>
                    <ArrowRight size={14} className="text-slate-400 group-hover:text-amber-700" />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Record acceptance or feedback</p>
                </Link>
              </div>
            </div>
          </div>

          {/* Right Column: Key Commercial Facts */}
          <div className="space-y-6">
            <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Commercial Specification
              </h3>
              <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Total Value</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    SAR {(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Target Gross Margin</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {proposal.targetMargin != null ? `${proposal.targetMargin}%` : "—"}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Proposal Version</span>
                  <span className="font-mono font-semibold text-slate-900">v{proposal.version || 1}</span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Valid Until</span>
                  <span className="font-semibold text-slate-900">
                    {proposal.validUntil ? new Date(proposal.validUntil).toLocaleDateString() : "30 Days from Issue"}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Submission Deadline</span>
                  <span className="font-semibold text-slate-900">
                    {proposal.submissionDeadline ? new Date(proposal.submissionDeadline).toLocaleDateString() : "—"}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Payment Terms</span>
                  <span className="font-semibold text-slate-900">
                    {proposal.paymentTerms || "30 Days Net"}
                  </span>
                </div>
              </div>
            </div>

            {/* Linked Client Card */}
            <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Client Organization
              </h3>
              {proposal.client ? (
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">{proposal.client.name}</h4>
                  <p className="text-xs text-slate-500 mt-0.5">Code: {proposal.client.code || "—"}</p>
                  <p className="text-xs text-slate-500 mt-0.5">VAT: {proposal.client.vatNumber || "—"}</p>
                  <div className="pt-2">
                    <Link
                      to={`/clients/${proposal.client.id}`}
                      className="text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1"
                    >
                      View Partner Dossier <ArrowRight size={12} />
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No client entity attached.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Commercial Quotation & BoQ */}
      {activeTab === "commercial" && (
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Quotation & Line Item Ledger</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Financial breakdown, cost estimating lines, markup rate, and VAT calculation
              </p>
            </div>
            <Link
              to={`/proposals/${proposal.id}/transaction`}
              className="px-3.5 py-2 bg-brand-purple text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 transition-colors shadow-xs"
            >
              Open Full Quotation Editor
            </Link>
          </div>

          {transaction ? (() => {
            const costExVat = Number(transaction.financialSummary?.totalCostExVat ?? transaction.totalCostExVat ?? 0);
            const sellExVat = Number(transaction.financialSummary?.totalRevenueExVat ?? transaction.financialSummary?.totalSellingExVat ?? transaction.totalSellingExVat ?? 0);
            const vatAmt = Number(transaction.financialSummary?.clientVatAmount ?? transaction.financialSummary?.vatAmount ?? transaction.totalVatAmount ?? (sellExVat * 0.15));
            const grandTotal = Number(transaction.financialSummary?.clientGrandTotalIncVat ?? transaction.financialSummary?.totalWithVat ?? transaction.grandTotalInclVat ?? (sellExVat + vatAmt));

            return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-50/80 p-4 rounded-xl border border-brand-border text-xs">
                <div>
                  <span className="text-slate-500 block">Cost Excl. VAT</span>
                  <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
                    SAR {costExVat.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Selling Excl. VAT</span>
                  <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
                    SAR {sellExVat.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">15% VAT Amount</span>
                  <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
                    SAR {vatAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Grand Total (Incl. VAT)</span>
                  <span className="font-mono font-semibold text-brand-purple text-sm tabular-nums">
                    SAR {grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {transaction.lineItems && transaction.lineItems.length > 0 ? (
                <div className="overflow-x-auto border border-brand-border rounded-xl">
                  <table className="w-full text-start text-xs sm:text-sm border-collapse">
                    <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-4 py-3 text-start whitespace-nowrap">Item #</th>
                        <th className="px-4 py-3 text-start whitespace-nowrap">Description</th>
                        <th className="px-4 py-3 text-end whitespace-nowrap">Qty</th>
                        <th className="px-4 py-3 text-end whitespace-nowrap">Unit Sell</th>
                        <th className="px-4 py-3 text-end whitespace-nowrap">Total Sell (SAR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {transaction.lineItems.map((item: any, i: number) => {
                        const rawUnitSell = item.sellingPricePerUnitExVat ?? item.unitSellingPrice;
                        const rawTotalSell = item.totalSellingExVat ?? item.totalSellingPrice;
                        const unitSellDisplay =
                          rawUnitSell === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `SAR ${Number(rawUnitSell || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                        const totalSellDisplay =
                          rawTotalSell === "Restricted" || rawUnitSell === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `SAR ${Number(
                                rawTotalSell ?? (Number(rawUnitSell || 0) * Number(item.quantity || 1))
                              ).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                        return (
                          <tr key={item.id || i} className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">{i + 1}</td>
                            <td className="px-4 py-3 font-semibold text-slate-900">{item.description || item.name}</td>
                            <td className="px-4 py-3 text-end font-mono text-xs">{item.quantity || 1}</td>
                            <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">{unitSellDisplay}</td>
                            <td className="px-4 py-3 text-end font-mono text-xs font-semibold text-slate-900 tabular-nums">{totalSellDisplay}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-brand-border rounded-xl">
                  No line items formulated in this quote. Click above to open the full quotation editor.
                </div>
              )}
            </div>
            );
          })() : (
            <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-brand-border rounded-xl">
              No financial transaction linked to this proposal yet. 
              <div className="mt-3">
                <Link
                  to={`/proposals/${proposal.id}/transaction`}
                  className="text-brand-purple font-semibold underline"
                >
                  Create Quotation Ledger Record →
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Sign-Off & Audit */}
      {activeTab === "approvals" && (
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Executive Governance & Compliance
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-2">
              <span className="text-xs font-semibold text-slate-900 block">Internal Approval Status</span>
              <div className="flex items-center gap-2">
                <StatusBadge 
                  status={proposal.status.replace(/_/g, " ")} 
                  variant={getStatusBadgeVariant(proposal.status)} 
                />
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {proposal.approvedBy ? `Approved by ${proposal.approvedBy} on ${new Date(proposal.approvedAt).toLocaleDateString()}` : "Not yet formally signed off."}
              </p>
            </div>

            <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-2">
              <span className="text-xs font-semibold text-slate-900 block">Version Snapshot</span>
              <p className="text-xs text-slate-600">
                Current version is <span className="font-semibold text-slate-900">v{proposal.version || 1}</span>.
                Any major margin or BoQ change triggers an automatic snapshot in Version History.
              </p>
              <Link to={`/proposals/${proposal.id}/version-history`} className="text-xs font-semibold text-brand-purple hover:underline block mt-2">
                View All Version Snapshots →
              </Link>
            </div>
          </div>
        </div>
      )}
      <ConfirmModal
        open={confirmConvertOpen}
        onClose={() => setConfirmConvertOpen(false)}
        onConfirm={executeConvertToContract}
        title="Convert Proposal to Contract"
        message="Are you sure you want to convert this won proposal into an active contract?"
        confirmLabel="Convert to Contract"
        variant="primary"
        busy={converting}
      />
    </div>
  );
}
