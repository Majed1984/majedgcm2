import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Send, FileCode2, CheckCircle2, Clock, 
  Building2, Mail, ExternalLink, Download, AlertCircle, FileText,
  DollarSign
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getProposalWorkflowSteps, 
  WorkflowPrerequisiteBanner,
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  FormError,
  FormSuccess 
} from "./SharedComponents";

export default function ProposalSubmission({ role }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    channel: "DIRECT_EMAIL",
    recipientEmail: "",
    recipientName: "",
    referenceNumber: "",
    notes: ""
  });

  useEffect(() => {
    fetchProposal();
  }, [id]);

  const fetchProposal = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`/api/proposals/${id}`);
      setProposal(res.data);
      if (res.data.client?.email) {
        setFormData(prev => ({
          ...prev,
          recipientEmail: res.data.client.email || "",
          recipientName: res.data.client.contactPerson || ""
        }));
      }
    } catch (err: any) {
      setError("Failed to load proposal details.");
    } finally {
      setLoading(false);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      // Transition proposal to SUBMITTED
      await axios.put(`/api/proposals/${id}`, {
        status: "SUBMITTED",
        submissionChannel: formData.channel,
        submissionRecipient: formData.recipientEmail,
        notes: formData.notes ? `${proposal.notes ? proposal.notes + "\n" : ""}[Dispatch Note]: ${formData.notes}` : proposal.notes
      });
      setSuccess("Proposal quotation successfully recorded as submitted to client.");
      setTimeout(() => {
        navigate(`/proposals/${id}`);
      }, 1200);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record proposal submission.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/4 mb-4"></div>
        <div className="h-32 bg-slate-200 rounded-2xl"></div>
      </div>
    );
  }

  if (!proposal) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Proposals Matrix", href: "/proposals" }]} />
        <div className="p-8 text-center bg-red-50 text-red-700 rounded-2xl max-w-xl mx-auto border border-red-200">
          <AlertCircle className="mx-auto mb-2 text-red-600" size={32} />
          <h3 className="font-extrabold text-sm">Proposal Not Found</h3>
          <div className="mt-4">
            <ActionButton variant="outline" onClick={() => navigate("/proposals")}>
              Back to Proposals
            </ActionButton>
          </div>
        </div>
      </div>
    );
  }

  const isApproved = ["APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "WON", "ACCEPTED"].includes(proposal.status);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Proposals Matrix", href: "/proposals" }, 
          { label: proposal.code, href: `/proposals/${proposal.id}` },
          { label: "Client Submission Dispatch" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • مسار إرسال العرض للعميل"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "submission")} 
      />

      <FormError message={error} />
      <FormSuccess message={success} />

      {!isApproved && (
        <WorkflowPrerequisiteBanner
          stageTitle="Prerequisite: Internal Executive Approval Required"
          message="This proposal has not yet cleared internal management approval. To maintain compliance and margin governance, please ensure sign-off is completed before formal dispatch."
          currentStatus={proposal.status}
          targetAction="Client Submission Dispatch"
          actionLabel="Go to Executive Approval Gate"
          actionHref={`/proposals/${proposal.id}/approval`}
        />
      )}

      {/* Header Overview Card */}
      <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shadow-xs shrink-0">
            <Send size={28} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant="purple" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary mt-1">
              Client Submission Dispatch: {proposal.title}
            </h1>
            <p className="text-xs font-medium text-brand-text-secondary mt-0.5">
              Transmit official commercial quote, BoQ documentation, and PDF binder to client representatives
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={() => navigate(`/proposals/${proposal.id}`)}
          >
            Back to Dossier
          </ActionButton>
        </div>
      </div>

      {/* KPI Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Proposal Value"
          value={
            typeof proposal.value === "string" && proposal.value.toLowerCase().includes("restrict")
              ? "Restricted"
              : Number.isFinite(Number(proposal.value ?? 0))
              ? `SAR ${Number(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
              : "Restricted"
          }
          icon={DollarSign}
          color="purple"
          trend={{ value: "Total Bid Price", isPositive: true }}
        />
        <SummaryCard
          title="Client Partner"
          value={proposal.client?.name || "Corporate Client"}
          icon={Building2}
          color="blue"
          trend={{ value: proposal.client?.code || "Verified Account", isPositive: true }}
        />
        <SummaryCard
          title="Validity Window"
          value={proposal.validUntil ? new Date(proposal.validUntil).toLocaleDateString() : "30 Calendar Days"}
          icon={Clock}
          color="amber"
          trend={{ value: "Commercial Expiry", isPositive: true }}
        />
        <SummaryCard
          title="Current Status"
          value={proposal.status.replace(/_/g, " ")}
          icon={Send}
          color={proposal.status === "SUBMITTED" ? "green" : "slate"}
          trend={{ value: proposal.status === "SUBMITTED" ? "Delivered to Customer" : "Ready to Dispatch", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Dispatch Submission Form */}
      <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-6">
        <div className="flex items-center justify-between border-b border-brand-border pb-4">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary">Official Bid Transmission Protocol</h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Confirm transmission channels and contact recipients to record the formal audit submission
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              setError(null);
              try {
                const resourcePath = `/api/proposals/${proposal.id}/pdf`;
                const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                const targetUrl =
                  tokenRes.data?.url ||
                  `${resourcePath}?downloadToken=${encodeURIComponent(tokenRes.data?.downloadToken)}`;
                window.open(targetUrl, "_blank", "noopener,noreferrer");
              } catch (e: any) {
                setError(e?.response?.data?.error || "Failed to generate secure proposal PDF link.");
              }
            }}
            className="px-3 py-1.5 bg-indigo-50 border border-indigo-100 text-brand-purple hover:bg-indigo-100 rounded-lg font-bold flex items-center gap-1.5 transition-colors text-xs cursor-pointer"
          >
            <Download size={14} /> Review Official PDF Package
          </button>
        </div>

        <form onSubmit={handleDispatch} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Transmission Channel *
              </label>
              <select
                value={formData.channel}
                onChange={(e) => setFormData({ ...formData, channel: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="DIRECT_EMAIL">Direct Corporate Email Transmission</option>
                <option value="CLIENT_PORTAL">Client Procurement Portal / Ariba / SAP</option>
                <option value="PHYSICAL_DELIVERY">Physical Hardcopy Binder Delivery</option>
                <option value="TENDER_BOX">Sealed Tender Box Handover</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Client Contact Person
              </label>
              <input
                type="text"
                value={formData.recipientName}
                onChange={(e) => setFormData({ ...formData, recipientName: e.target.value })}
                placeholder="e.g. Eng. Khalid Al-Mansoor"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Recipient Email / Portal Reference *
              </label>
              <input
                type="text"
                required
                value={formData.recipientEmail}
                onChange={(e) => setFormData({ ...formData, recipientEmail: e.target.value })}
                placeholder="procurement@client.com or Portal Ref #..."
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Customer Reference / Tender No.
              </label>
              <input
                type="text"
                value={formData.referenceNumber}
                onChange={(e) => setFormData({ ...formData, referenceNumber: e.target.value })}
                placeholder="e.g. RFP-2026-NEOM-044"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-xs font-bold text-brand-text-primary">
                Dispatch Confirmation Notes
              </label>
              <textarea
                rows={3}
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Notes on courier receipt number, confirmation email timestamp, or portal submission receipt..."
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-medium text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-brand-border">
            <button
              type="button"
              onClick={() => navigate(`/proposals/${proposal.id}`)}
              className="px-4 py-2 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <ActionButton
              type="submit"
              variant="primary"
              icon={Send}
              loading={submitting}
            >
              Confirm Dispatch & Set Status to Submitted
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}
