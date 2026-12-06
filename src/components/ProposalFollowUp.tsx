import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Clock, CheckCircle2, XCircle, Award, 
  MessageSquare, Briefcase, DollarSign, Building2, AlertCircle,
  FileText, TrendingUp, ArrowRight, Save
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getProposalWorkflowSteps, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  FormError,
  FormSuccess 
} from "./SharedComponents";

export default function ProposalFollowUp() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [outcome, setOutcome] = useState<"WON" | "LOST">("WON");
  const [awardReference, setAwardReference] = useState("");
  const [reason, setReason] = useState("");
  const [competitorName, setCompetitorName] = useState("");
  const [winningValue, setWinningValue] = useState("");
  const [feedbackNotes, setFeedbackNotes] = useState("");

  useEffect(() => {
    fetchProposal();
  }, [id]);

  const fetchProposal = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`/api/proposals/${id}`);
      setProposal(res.data);
      if (res.data.status === "WON") setOutcome("WON");
      if (res.data.status === "LOST") setOutcome("LOST");
      if (res.data.rejectReason) setReason(res.data.rejectReason);
    } catch (err: any) {
      setError("Failed to load proposal details.");
    } finally {
      setLoading(false);
    }
  };

  const handleSaveOutcome = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);

    try {
      let finalRejectReason = undefined;
      if (outcome === "LOST") {
        finalRejectReason = `[Lost Justification]: ${reason || "Client selected alternative vendor"}. ${competitorName ? `Competitor: ${competitorName}.` : ""} ${winningValue ? `Winning Bid: SAR ${winningValue}.` : ""}`;
      }

      const trimmedAwardRef = awardReference.trim();
      const trimmedFeedback = feedbackNotes.trim();
      const nextNotes = trimmedFeedback
        ? `${proposal.notes ? proposal.notes + "\n" : ""}[Follow-up Feedback]: ${trimmedFeedback}`
        : proposal.notes;

      const payload: Record<string, any> = {
        status: outcome,
        ...(finalRejectReason && { rejectReason: finalRejectReason }),
        ...(nextNotes !== undefined && { notes: nextNotes }),
      };

      if (outcome === "WON") {
        payload.awardReference = trimmedAwardRef || `AWARD-${proposal.code}`;
        if (trimmedAwardRef) {
          payload.clientPoNumber = trimmedAwardRef;
        }
        payload.awardNotes =
          trimmedFeedback ||
          (trimmedAwardRef ? `Client PO / Award Reference: ${trimmedAwardRef}` : "Client Award Confirmed");
      }

      await axios.put(`/api/proposals/${id}`, payload);

      setSuccess(`Proposal outcome successfully recorded as ${outcome}.`);
      fetchProposal();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save proposal outcome.");
    } finally {
      setSaving(false);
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

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Proposals Matrix", href: "/proposals" }, 
          { label: proposal.code, href: `/proposals/${proposal.id}` },
          { label: "Follow-Up & Outcome" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • متابعة العرض ونتائج الترسية"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "follow-up")} 
      />

      <FormError message={error} />
      <FormSuccess message={success} />

      {/* Header Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <Clock size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-brand-purple bg-indigo-50/80 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant="purple" />
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Follow-Up & Win/Loss Outcome: {proposal.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Record client evaluation results, competitor pricing insights, or trigger contract handover
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {proposal.status === "WON" && (
            <Link
              to={`/proposals/${proposal.id}/convert-to-contract`}
              className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 shadow-xs hover:bg-emerald-700 transition-colors"
            >
              <Briefcase size={14} /> Convert to Contract →
            </Link>
          )}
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
          value={`SAR ${(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: "Target Quotation", isPositive: true }}
        />
        <SummaryCard
          title="Target Gross Margin"
          value={proposal.targetMargin ? `${proposal.targetMargin}%` : "—"}
          icon={TrendingUp}
          color="blue"
          trend={{ value: "Expected Return", isPositive: true }}
        />
        <SummaryCard
          title="Client Partner"
          value={proposal.client?.name || "Corporate Client"}
          icon={Building2}
          color="slate"
          trend={{ value: proposal.client?.code || "Active", isPositive: true }}
        />
        <SummaryCard
          title="Outcome Status"
          value={proposal.status.replace(/_/g, " ")}
          icon={proposal.status === "WON" ? Award : Clock}
          color={proposal.status === "WON" ? "green" : proposal.status === "LOST" ? "amber" : "slate"}
          trend={{ value: proposal.status === "WON" ? "Award Won ✓" : "In Negotiation", isPositive: proposal.status === "WON" }}
        />
      </SummaryCardGrid>

      {/* Form: Record Outcome */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-6">
        <div className="border-b border-slate-100 pb-4">
          <h3 className="text-sm font-semibold text-slate-900">Record Commercial Award Determination</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Select the definitive status outcome and log commercial negotiation intelligence
          </p>
        </div>

        <form onSubmit={handleSaveOutcome} className="space-y-5">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-600">
              Commercial Outcome Decision *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label 
                className={`p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition-all ${
                  outcome === "WON" 
                    ? "bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-400/20" 
                    : "bg-slate-50/70 border-brand-border hover:bg-slate-100/70"
                }`}
              >
                <input
                  type="radio"
                  name="outcome"
                  value="WON"
                  checked={outcome === "WON"}
                  onChange={() => setOutcome("WON")}
                  className="hidden"
                />
                <CheckCircle2 size={20} className={outcome === "WON" ? "text-emerald-600 shrink-0" : "text-slate-400 shrink-0"} />
                <div>
                  <span className="text-xs sm:text-sm font-semibold text-slate-900 block">WON / Contract Awarded</span>
                  <span className="text-xs text-slate-500">Client accepted offer. Ready for contract or sales order.</span>
                </div>
              </label>

              <label 
                className={`p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition-all ${
                  outcome === "LOST" 
                    ? "bg-rose-50/70 border-rose-300 ring-2 ring-rose-400/20" 
                    : "bg-slate-50/70 border-brand-border hover:bg-slate-100/70"
                }`}
              >
                <input
                  type="radio"
                  name="outcome"
                  value="LOST"
                  checked={outcome === "LOST"}
                  onChange={() => setOutcome("LOST")}
                  className="hidden"
                />
                <XCircle size={20} className={outcome === "LOST" ? "text-rose-600 shrink-0" : "text-slate-400 shrink-0"} />
                <div>
                  <span className="text-xs sm:text-sm font-semibold text-slate-900 block">LOST / Tender Unsuccessful</span>
                  <span className="text-xs text-slate-500">Client rejected or chose competitor.</span>
                </div>
              </label>
            </div>
          </div>

          {outcome === "WON" && (
            <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-3">
              <h4 className="text-xs font-semibold text-emerald-950">
                Client Award &amp; Purchase Order Reference
              </h4>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Client PO / Award Reference Number (Optional)
                </label>
                <input
                  type="text"
                  value={awardReference}
                  onChange={(e) => setAwardReference(e.target.value)}
                  placeholder="e.g. PO-2026-88412 or LOA-NEOM-019"
                  className="w-full h-10 px-3 bg-white border border-emerald-200 rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                <p className="text-xs text-emerald-800">
                  Recorded into the SOCPA audit trail and proposal notes to authorize contract conversion.
                </p>
              </div>
            </div>
          )}

          {outcome === "LOST" && (
            <div className="p-4 bg-rose-50/70 border border-rose-200 rounded-xl space-y-4">
              <h4 className="text-xs font-semibold text-rose-950">
                Loss Analysis & Win/Loss Debrief
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Primary Loss Factor
                  </label>
                  <select
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  >
                    <option value="PRICE_COMPETITION">High Pricing vs Competitor</option>
                    <option value="DELIVERY_TIMELINE">Mobilization Lead Time Too Long</option>
                    <option value="TECHNICAL_SPEC">Technical Scope Non-Compliance</option>
                    <option value="CLIENT_CANCELLED">Client Tender Suspended / Cancelled</option>
                    <option value="OTHER">Other Commercial Factor</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Winning Competitor (if disclosed)
                  </label>
                  <input
                    type="text"
                    value={competitorName}
                    onChange={(e) => setCompetitorName(e.target.value)}
                    placeholder="e.g. Al-Bawani, Nesma, etc."
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                  />
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Winning Competitor Price (SAR, if known)
                  </label>
                  <div className="relative max-w-xs">
                    <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xs font-semibold font-mono text-slate-400 pointer-events-none">
                      SAR
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      value={winningValue}
                      onChange={(e) => setWinningValue(e.target.value)}
                      placeholder="0.00"
                      className="w-full h-10 ps-12 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-semibold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600">
              Negotiation & Feedback Activity Log
            </label>
            <textarea
              rows={3}
              value={feedbackNotes}
              onChange={(e) => setFeedbackNotes(e.target.value)}
              placeholder="Record feedback from client procurement meeting, clarifications requested, or terms discussed..."
              className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => navigate(`/proposals/${proposal.id}`)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <ActionButton
              type="submit"
              variant="primary"
              icon={Save}
              loading={saving}
            >
              Save Commercial Determination
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}
