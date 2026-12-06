import { enquiryClassificationLabel } from "../lib/enquiryClassification";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Edit, FileText, CheckCircle, XCircle, 
  Clock, Building, Plus, Trash2, Send, Bot, Sparkles, 
  AlertCircle, Users, Activity, BarChart3, ShieldAlert, 
  FileSearch, DollarSign, MessageSquare, ExternalLink, 
  AlertTriangle, CheckCircle2, ChevronRight, Hash, Layers, ShieldCheck,
  ShoppingCart, Package
} from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { 
  PageBreadcrumb, 
  ActionButton, 
  WorkflowStepper, 
  StatusBadge, 
  FormError, 
  getRfqWorkflowSteps 
} from "./SharedComponents";

export default function RfqDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiError, setAiError] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Active workspace tab
  const [activeTab, setActiveTab] = useState<"scope" | "review" | "assignment" | "sourcing" | "transaction" | "handover">("scope");

  useEffect(() => {
    fetchRfq();
  }, [id]);

  const fetchRfq = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await axios.get(`/api/rfqs/${id}`);
      setRfq(res.data);
      if (res.data.aiAnalysis) {
        try {
          const parsed = typeof res.data.aiAnalysis === "string" && res.data.aiAnalysis !== "undefined"
            ? JSON.parse(res.data.aiAnalysis)
            : res.data.aiAnalysis;
          setAiResult(parsed);
        } catch (e) {
          console.warn("Failed to parse AI analysis json", e);
        }
      }
    } catch (e) {
      console.warn(e);
      setFormError("Failed to retrieve commercial enquiry record.");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    setIsDeleting(true);
    setFormError(null);
    try {
      await axios.delete(`/api/rfqs/${id}`);
      navigate("/rfqs");
    } catch (e: any) {
      setFormError(e.response?.data?.error || "Failed to delete commercial enquiry.");
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleAnalyzeRfq = async () => {
    if (!id) return;
    setAiLoading(true);
    setAiError("");
    try {
      const res = await axios.post(`/api/rfqs/${id}/analyze`);
      const parsed = typeof res.data.aiAnalysis === "string" && res.data.aiAnalysis !== "undefined"
        ? JSON.parse(res.data.aiAnalysis)
        : res.data.aiAnalysis;
      setAiResult(parsed);
      setRfq((prev: any) => ({ ...prev, aiAnalysis: res.data.aiAnalysis }));
    } catch (e: any) {
      console.warn(e);
      setAiError(e.response?.data?.error || "AI scope analysis encountered an error.");
    } finally {
      setAiLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Retrieving enquiry dossier & technical requirements...
        </div>
      </div>
    );
  }

  if (!rfq) {
    return (
      <div className="w-full p-8 text-center bg-red-50 text-red-700 rounded-2xl border border-red-200 space-y-3">
        <ShieldAlert className="mx-auto text-red-600" size={32} />
        <h3 className="font-extrabold text-sm text-red-950">Enquiry Record Not Found</h3>
        <p className="text-xs text-red-700">The requested enquiry could not be found or validated in the ledger.</p>
        <Link to="/rfqs" className="inline-flex items-center gap-1.5 text-xs text-brand-purple font-bold hover:underline">
          <ArrowLeft size={14} /> Back to Enquiries Registry
        </Link>
      </div>
    );
  }

  const priorityUpper = (rfq.priority || "NORMAL").toUpperCase();
  const isOutbound = rfq.type === "OUTBOUND";

  const getStatusVariant = (status: string): "warning" | "info" | "success" | "neutral" | "error" => {
    switch (status) {
      case "Pending Review":
      case "Internal Approval Pending":
        return "warning";
      case "Assigned":
      case "On Sourcing":
      case "Proposal Preparation":
        return "info";
      case "Ready for Submission":
      case "Submitted":
      case "Accepted":
      case "Closed Won":
        return "success";
      case "Revision Stage":
      case "Closed Lost":
      case "Declined":
        return "error";
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={formError} />

      {/* Top Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: "/rfqs" },
          { label: "Enquiries & RFQs", href: "/rfqs" },
          { label: `${rfq.code} • ${rfq.title}` }
        ]} />
        <Link 
          to="/rfqs" 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Enquiries
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Commercial Lifecycle
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Macro Stage 2 • Enquiries & Sourcing
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Active: {rfq.status || "Pending Review"}
          </span>
        </div>
        <WorkflowStepper 
          steps={getRfqWorkflowSteps(rfq.id, rfq.status, "overview")} 
        />
      </div>

      {/* Header Dossier Card */}
      <div className="w-full bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
            <FileText size={24} />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">{rfq.title}</h1>
              <span className="font-mono text-xs font-semibold text-brand-purple bg-indigo-50/80 border border-indigo-100 px-2.5 py-0.5 rounded-md inline-flex items-center gap-1">
                <Hash size={12} className="text-brand-purple/70" />
                {rfq.code}
              </span>

              {/* Priority Badge */}
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                priorityUpper === "CRITICAL" ? "bg-rose-50 text-rose-700 border-rose-200/80" :
                priorityUpper === "HIGH" ? "bg-amber-50 text-amber-800 border-amber-200/80" :
                "bg-slate-100 text-slate-700 border-slate-200"
              }`}>
                {priorityUpper} PRIORITY
              </span>

              {/* Type Badge */}
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                isOutbound ? "bg-amber-50 text-amber-800 border-amber-200/80" : "bg-emerald-50 text-emerald-700 border-emerald-200/80"
              }`}>
                {isOutbound ? "OUTBOUND (Sent)" : "INBOUND (Received)"}
              </span>

              {/* Status Badge */}
              <StatusBadge 
                status={rfq.status || "Pending Review"} 
                variant={getStatusVariant(rfq.status || "Pending Review")} 
              />
            </div>

            <div className="flex items-center gap-3 text-xs font-medium text-slate-500 flex-wrap">
              <Link to={`/clients/${rfq.clientId}`} className="inline-flex items-center gap-1.5 text-slate-800 font-semibold hover:text-brand-purple transition-colors">
                <Building size={14} className="text-slate-400" />
                {rfq.client?.name || "Corporate Client"}
              </Link>
              <span className="text-slate-300">•</span>
              <span>Client Code: <strong className="font-mono font-semibold text-slate-700">{rfq.client?.code || "—"}</strong></span>
              <span className="text-slate-300">•</span>
              <span>Received: <strong className="font-semibold text-slate-700">{formatSafe(rfq.createdAt, "MMM d, yyyy HH:mm")}</strong></span>
              {rfq.submissionDeadline && (
                <>
                  <span className="text-slate-300">•</span>
                  <span>Deadline: <strong className="text-amber-700 font-mono font-semibold">{formatSafe(rfq.submissionDeadline, "MMM d, yyyy")}</strong></span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Link to={`/rfqs/${rfq.id}/edit`}>
            <ActionButton variant="outline" icon={Edit}>
              Edit Enquiry
            </ActionButton>
          </Link>
          <Link to={`/rfqs/${rfq.id}/chat`}>
            <ActionButton variant="outline" icon={MessageSquare}>
              Operations Chat
            </ActionButton>
          </Link>
          <Link to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}>
            <ActionButton variant="primary" icon={Plus}>
              Create Proposal
            </ActionButton>
          </Link>
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-brand-border rounded-lg transition-colors cursor-pointer"
            title="Delete Enquiry"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {/* Delete Confirmation Banner */}
      {showDeleteConfirm && (
        <div className="w-full bg-rose-50/90 border border-rose-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-fade-in">
          <div className="flex items-start sm:items-center gap-3 text-rose-900">
            <AlertTriangle size={20} className="shrink-0 text-rose-600 mt-0.5 sm:mt-0" />
            <div>
              <div className="text-xs font-semibold">Confirm Enquiry Deletion</div>
              <p className="text-xs text-rose-700 mt-0.5">
                Permanently delete commercial enquiry <strong className="font-mono">{rfq.code}</strong>. Associated proposals and transaction sheets must be deleted or reassigned first.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setShowDeleteConfirm(false)}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={handleDelete}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-all shadow-xs cursor-pointer"
            >
              {isDeleting ? "Deleting..." : "Confirm Delete"}
            </button>
          </div>
        </div>
      )}

      {/* 6-Tab Segmented Workspace Navigation Bar */}
      <div className="w-full overflow-x-auto">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl min-w-max">
          {[
            { id: "scope", label: "1. Scope & Specifications", path: `/rfqs/${rfq.id}`, icon: FileSearch },
            { id: "review", label: "2. Technical Screening Dossier", path: `/rfqs/${rfq.id}/review`, icon: ShieldCheck },
            { id: "assignment", label: "3. Estimator & Team Allocation", path: `/rfqs/${rfq.id}/assignment`, icon: Users },
            { id: "sourcing", label: "4. Sourcing & Supplier Directives", path: `/rfqs/${rfq.id}/sourcing`, icon: Activity },
            { id: "transaction", label: "5. Quotation Ledger & BoQ Sheet", path: `/rfqs/${rfq.id}/transaction`, icon: DollarSign },
            { id: "handover", label: "6. Operations Room & Proposal Handover", path: `/rfqs/${rfq.id}/create-proposal`, icon: Layers },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id as any);
                  if (tab.id !== "scope") {
                    navigate(tab.path);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  isActive 
                    ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon size={14} className={isActive ? "text-brand-purple" : "text-slate-400"} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-brand-border bg-white px-5 py-3.5 shadow-xs text-xs sm:text-sm text-slate-700">
        <strong className="font-semibold text-slate-900">Enquiry Type: </strong>
        {enquiryClassificationLabel(rfq)}
      </div>
      {/* Tab 1 Body: Scope, Requirements & AI Pre-Sales Estimation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Scope & Requirements Card */}
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <FileSearch size={16} className="text-brand-purple" />
              Scope of Work & Technical Requirements
            </h3>
            <div className="text-xs sm:text-sm text-slate-700 leading-relaxed space-y-3">
              {rfq.description ? (
                <p className="whitespace-pre-wrap">{rfq.description}</p>
              ) : (
                <p className="text-slate-400 italic">No scope description registered for this enquiry.</p>
              )}

              {rfq.requestedScope && (
                <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5 mt-4">
                  <span className="text-xs font-semibold text-slate-600 block">Extended Technical Scope</span>
                  <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap">{rfq.requestedScope}</p>
                </div>
              )}
            </div>
          </div>

          {/* Commercial Traceability: Linked Vendor Bids, Proposals & Sales Orders */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Vendor Quote Bids Card */}
            <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Package size={14} className="text-brand-purple" />
                    Vendor Bids ({Array.isArray(rfq.vendorBids) ? rfq.vendorBids.length : 0})
                  </h3>
                  <Link
                    to={`/rfqs/${rfq.id}/sourcing`}
                    className="text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-0.5"
                  >
                    Sourcing <ExternalLink size={11} />
                  </Link>
                </div>
                {!Array.isArray(rfq.vendorBids) || rfq.vendorBids.length === 0 ? (
                  <p className="text-xs text-slate-500">No supplier bids recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {rfq.vendorBids.slice(0, 4).map((bid: any) => (
                      <Link
                        key={bid.id}
                        to={`/rfqs/${rfq.id}/sourcing`}
                        className="block p-2.5 rounded-lg bg-slate-50/80 hover:bg-indigo-50/50 border border-slate-200/80 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {bid.vendor?.name || bid.code}
                          </span>
                          {bid.isSelected && (
                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                              Selected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">{bid.description}</p>
                        <div className="text-[11px] font-mono font-semibold text-slate-700 mt-1">
                          {bid.quantity} {bid.unit || "PCS"} •{" "}
                          {bid.unitCost === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `${bid.currency || "SAR"} ${Number(bid.unitCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <Link
                to={`/rfqs/${rfq.id}/sourcing`}
                className="text-xs font-semibold text-brand-purple hover:underline pt-1 inline-flex items-center gap-1"
              >
                Open Supplier Bid Matrix →
              </Link>
            </div>

            {/* Linked Proposals Card */}
            <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <FileText size={14} className="text-brand-purple" />
                    Proposals ({Array.isArray(rfq.proposals) ? rfq.proposals.length : 0})
                  </h3>
                  <Link
                    to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}
                    className="text-xs font-semibold text-brand-purple hover:underline"
                  >
                    + New
                  </Link>
                </div>
                {!Array.isArray(rfq.proposals) || rfq.proposals.length === 0 ? (
                  <p className="text-xs text-slate-500">No commercial proposals linked yet.</p>
                ) : (
                  <div className="space-y-2">
                    {rfq.proposals.map((p: any) => (
                      <Link
                        key={p.id}
                        to={`/proposals/${p.id}`}
                        className="block p-2.5 rounded-lg bg-slate-50/80 hover:bg-indigo-50/50 border border-slate-200/80 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-semibold text-brand-purple">
                            {p.code}
                          </span>
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                            {String(p.status || "DRAFT").replace(/_/g, " ")}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-slate-800 truncate mt-1">{p.title}</p>
                        <div className="text-[11px] font-mono font-semibold text-slate-600 mt-0.5">
                          {p.value === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `SAR ${Number(p.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <Link
                to={`/rfqs/${rfq.id}/create-proposal`}
                className="text-xs font-semibold text-brand-purple hover:underline pt-1 inline-flex items-center gap-1"
              >
                Proposal Handover Desk →
              </Link>
            </div>

            {/* Linked Sales Orders Card */}
            <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <ShoppingCart size={14} className="text-emerald-600" />
                    Sales Orders ({Array.isArray(rfq.salesOrders) ? rfq.salesOrders.length : 0})
                  </h3>
                  <Link
                    to="/sales"
                    className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                  >
                    Sales Hub <ExternalLink size={11} />
                  </Link>
                </div>
                {!Array.isArray(rfq.salesOrders) || rfq.salesOrders.length === 0 ? (
                  <p className="text-xs text-slate-500">No sales orders generated yet.</p>
                ) : (
                  <div className="space-y-2">
                    {rfq.salesOrders.map((so: any) => (
                      <Link
                        key={so.id}
                        to={`/sales?orderId=${so.id}`}
                        className="block p-2.5 rounded-lg bg-emerald-50/40 hover:bg-emerald-50 border border-emerald-200/80 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-semibold text-emerald-800">
                            {so.code}
                          </span>
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-emerald-700">
                            {String(so.status || "CONFIRMED").replace(/_/g, " ")}
                          </span>
                        </div>
                        {so.procurementStatus && (
                          <p className="text-[11px] text-slate-500 mt-1">
                            Procurement: <strong className="text-slate-700">{so.procurementStatus}</strong>
                          </p>
                        )}
                        <div className="text-[11px] font-mono font-semibold text-slate-700 mt-0.5">
                          {so.grossTotal === "Restricted"
                            ? "SAR [RESTRICTED]"
                            : `SAR ${Number(so.grossTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <Link
                to={`/rfqs/${rfq.id}/transaction`}
                className="text-xs font-semibold text-emerald-700 hover:underline pt-1 inline-flex items-center gap-1"
              >
                Open Quotation BoQ Sheet →
              </Link>
            </div>
          </div>

          {/* AI Pre-Sales Analysis Card (Executive Light Surface) */}
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
                  <Bot size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    AI Pre-Sales Estimation & Feasibility Analysis
                  </h3>
                  <p className="text-xs text-slate-500">
                    Automated budget range, trade headcount, execution timeline, and commercial risk assessment.
                  </p>
                </div>
              </div>
              {!aiResult && !aiLoading && (
                <ActionButton
                  type="button"
                  variant="primary"
                  icon={Sparkles}
                  onClick={handleAnalyzeRfq}
                >
                  Analyze Scope
                </ActionButton>
              )}
            </div>

            {aiLoading && (
              <div className="py-8 flex flex-col items-center justify-center">
                <div className="animate-spin text-brand-purple w-7 h-7 border-2 border-current border-t-transparent rounded-full mb-3" />
                <p className="text-slate-900 font-semibold text-xs">AI Engine Analyzing Scope & Estimating Rates...</p>
                <p className="text-slate-500 text-xs mt-1">Extracting manpower headcounts, timelines, and risk factors.</p>
              </div>
            )}

            {aiError && (
              <div className="bg-rose-50 border border-rose-200 p-4 rounded-xl text-xs text-rose-700 font-medium flex items-start gap-2">
                <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                {aiError}
              </div>
            )}

            {aiResult && !aiLoading && (
              <div className="space-y-6">
                {/* 1. Recommended Value Range with SAR Currency */}
                <div className="bg-indigo-50/50 p-5 rounded-xl border border-indigo-100">
                  <p className="text-xs font-semibold text-indigo-900 mb-2 flex items-center gap-1.5">
                    <DollarSign size={14} className="text-brand-purple" />
                    Estimated Project Budget Range (SAR)
                  </p>
                  <div className="flex flex-wrap items-baseline gap-2 font-mono">
                    <span className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight tabular-nums">
                      SAR {aiResult.recommendedValueRange?.min?.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || "0.00"}
                    </span>
                    <span className="text-slate-500 font-sans font-medium text-xs">to</span>
                    <span className="text-xl sm:text-2xl font-semibold text-emerald-700 tracking-tight tabular-nums">
                      SAR {aiResult.recommendedValueRange?.max?.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || "0.00"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">
                    <strong className="font-semibold text-slate-900">Estimation Rationale:</strong> {aiResult.recommendedValueRange?.rationale}
                  </p>
                </div>

                {/* 2. Manpower Headcount Prediction */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-3 flex items-center gap-1.5">
                    <Users size={14} className="text-brand-purple" /> Manpower & Trade Headcount Requirements
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {aiResult.manpowerRequirements?.map((item: any, idx: number) => (
                      <div key={idx} className="p-3.5 bg-slate-50/80 border border-brand-border rounded-xl flex items-start gap-3">
                        <div className="w-8 h-8 bg-indigo-50 text-brand-purple font-semibold rounded-lg flex items-center justify-center text-xs shrink-0 border border-indigo-100 font-mono">
                          {item.count}
                        </div>
                        <div className="min-w-0 pt-0.5">
                          <p className="text-xs font-semibold text-slate-900">{item.role}</p>
                          <p className="text-[11px] text-slate-500 mt-1 leading-normal">{item.justification}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3. Phased Execution Sequence */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-3 flex items-center gap-1.5">
                    <Clock size={14} className="text-brand-purple" /> Proposed Execution Phases
                  </h4>
                  <div className="space-y-3">
                    {aiResult.executionPhases?.map((phase: any, idx: number) => (
                      <div key={idx} className="flex gap-3.5">
                        <div className="flex flex-col items-center">
                          <div className="w-6 h-6 bg-brand-purple text-white rounded-full flex items-center justify-center text-[11px] font-semibold z-10 font-mono">
                            {idx + 1}
                          </div>
                          {idx < aiResult.executionPhases.length - 1 && (
                            <div className="w-0.5 bg-slate-200 flex-1 my-1.5"></div>
                          )}
                        </div>
                        <div className="flex-1 pb-2">
                          <div className="flex items-baseline justify-between gap-2">
                            <h5 className="text-xs font-semibold text-slate-900">{phase.phaseName}</h5>
                            <span className="text-[11px] font-semibold text-indigo-700 font-mono bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md shrink-0">
                              {phase.estimatedDurationDays} Days
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1 leading-relaxed">{phase.keyDeliverables}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 4. Risk Assessment Matrix */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-3 flex items-center gap-1.5">
                    <ShieldAlert size={14} className="text-rose-600" /> Commercial & Operational Risk Matrix
                  </h4>
                  <div className="space-y-2.5">
                    {aiResult.riskAssessment?.map((risk: any, idx: number) => (
                      <div key={idx} className="p-3.5 bg-slate-50/70 rounded-xl border border-brand-border flex items-start gap-3 relative overflow-hidden">
                        {risk.severity === "HIGH" && <div className="absolute start-0 top-0 bottom-0 w-1 bg-rose-500"></div>}
                        {risk.severity === "MEDIUM" && <div className="absolute start-0 top-0 bottom-0 w-1 bg-amber-500"></div>}
                        {risk.severity === "LOW" && <div className="absolute start-0 top-0 bottom-0 w-1 bg-emerald-500"></div>}
                        
                        <div className="min-w-0 text-xs flex-1 ps-1.5">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                              risk.severity === "HIGH" ? "bg-rose-50 text-rose-700 border-rose-200" :
                              risk.severity === "MEDIUM" ? "bg-amber-50 text-amber-800 border-amber-200" :
                              "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}>
                              {risk.severity} RISK
                            </span>
                            <span className="font-semibold text-slate-900">{risk.risk}</span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed mt-0.5">
                            <strong className="font-semibold text-slate-800">Mitigation:</strong> {risk.mitigation}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex justify-end">
                  <ActionButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={Sparkles}
                    onClick={handleAnalyzeRfq}
                  >
                    Re-run Analysis
                  </ActionButton>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sidebar Workspace Navigation Cards */}
        <div className="space-y-6">
          {/* Direct Stage Navigation */}
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
              Workflow Stage Routing
            </h3>
            
            <div className="space-y-2">
              <Link 
                to={`/rfqs/${rfq.id}/review`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 transition-all group"
              >
                <div className="flex items-center gap-2.5">
                  <ShieldCheck size={16} className="text-amber-600 group-hover:text-brand-purple" />
                  <span className="text-xs font-semibold text-slate-800 group-hover:text-brand-purple">1. Screening & Review</span>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200">
                  {rfq.status === "Pending Review" ? "Current" : "Done"}
                </span>
              </Link>

              <Link 
                to={`/rfqs/${rfq.id}/assignment`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 transition-all group"
              >
                <div className="flex items-center gap-2.5">
                  <Users size={16} className="text-blue-600 group-hover:text-brand-purple" />
                  <span className="text-xs font-semibold text-slate-800 group-hover:text-brand-purple">2. Team Assignment</span>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200">
                  {rfq.status === "Accepted" ? "Current" : "Open"}
                </span>
              </Link>

              <Link 
                to={`/rfqs/${rfq.id}/sourcing`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 transition-all group"
              >
                <div className="flex items-center gap-2.5">
                  <Activity size={16} className="text-brand-purple" />
                  <span className="text-xs font-semibold text-slate-800 group-hover:text-brand-purple">3. Sourcing & Estimation</span>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200">
                  {rfq.status === "Assigned" ? "Current" : "Open"}
                </span>
              </Link>

              <Link 
                to={`/rfqs/${rfq.id}/transaction`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 transition-all group"
              >
                <div className="flex items-center gap-2.5">
                  <DollarSign size={16} className="text-emerald-600 group-hover:text-brand-purple" />
                  <span className="text-xs font-semibold text-slate-800 group-hover:text-brand-purple">4. Quotation Ledger & BoQ</span>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200">
                  Costing
                </span>
              </Link>

              <Link 
                to={`/rfqs/${rfq.id}/chat`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-slate-50/80 hover:bg-indigo-50/60 border border-brand-border hover:border-indigo-200 transition-all group"
              >
                <div className="flex items-center gap-2.5">
                  <MessageSquare size={16} className="text-purple-600 group-hover:text-brand-purple" />
                  <span className="text-xs font-semibold text-slate-800 group-hover:text-brand-purple">5. Operations Chat</span>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200">
                  Collab
                </span>
              </Link>

              <Link 
                to={`/proposals/new?rfqId=${rfq.id}&clientId=${rfq.clientId}`}
                className="w-full flex items-center justify-between p-3 rounded-lg bg-brand-purple text-white hover:bg-indigo-700 transition-all shadow-xs group"
              >
                <div className="flex items-center gap-2.5">
                  <Plus size={16} />
                  <span className="text-xs font-semibold">6. Create Proposal Bid</span>
                </div>
                <span className="text-[11px] font-semibold text-indigo-100">
                  Handover →
                </span>
              </Link>
            </div>
          </div>

          {/* Client Quick Card */}
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
              Commercial Client Dossier
            </h3>
            <Link 
              to={`/clients/${rfq.clientId}`}
              className="block p-4 bg-slate-50/80 hover:bg-indigo-50/50 border border-brand-border hover:border-indigo-200 rounded-xl transition-all group"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center font-semibold text-xs shrink-0">
                  {rfq.client?.name?.substring(0, 2)?.toUpperCase() || "CL"}
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 group-hover:text-brand-purple transition-colors">
                    {rfq.client?.name}
                  </h4>
                  <span className="font-mono text-[11px] text-slate-500 font-medium block mt-0.5">
                    {rfq.client?.code}
                  </span>
                </div>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1">
                {rfq.client?.email && <div>Email: <strong className="text-slate-700 font-mono">{rfq.client.email}</strong></div>}
                {rfq.client?.phone && <div>Phone: <strong className="text-slate-700 font-mono">{rfq.client.phone}</strong></div>}
              </div>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
