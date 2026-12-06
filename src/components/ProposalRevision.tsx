import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, RefreshCw, AlertTriangle, FileUp, 
  History, DollarSign, Building2, CheckCircle2, AlertCircle,
  FileCode2, Save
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

export default function ProposalRevision() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [revisionNotes, setRevisionNotes] = useState("");

  useEffect(() => {
    fetchProposal();
  }, [id]);

  const fetchProposal = async () => {
    try {
      const res = await axios.get(`/api/proposals/${id}`);
      setProposal(res.data);
    } catch (err: any) {
      setError("Failed to load proposal details.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisionNotes.trim()) {
      setError("Formal revision justification notes are required.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await axios.post(`/api/proposals/${id}/revision`, { revisionNotes });
      setSuccess("New revision version created and archived in version history.");
      setTimeout(() => {
        navigate(`/proposals/${id}`);
      }, 1000);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to trigger proposal revision.");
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
          { label: "Request Revision & Versioning" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • مسار المراجعة وتعديل الأسعار"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "revision")} 
      />

      <FormError message={error} />
      <FormSuccess message={success} />

      {/* Header Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <RefreshCw size={22} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-brand-purple bg-indigo-50/80 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant="purple" />
              <span className="text-xs font-medium text-slate-500">
                Current Version: v{proposal.version || 1}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Create Commercial Revision: {proposal.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Snapshot current financial terms, increment version index to v{(proposal.version || 1) + 1}, and reopen estimating
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Link
            to={`/proposals/${proposal.id}/version-history`}
            className="px-3.5 py-2 bg-white border border-brand-border text-slate-700 hover:bg-slate-50 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-colors text-xs"
          >
            <History size={14} /> Version History
          </Link>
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
          trend={{ value: "Current Version Price", isPositive: true }}
        />
        <SummaryCard
          title="Active Version"
          value={`v${proposal.version || 1}`}
          icon={History}
          color="blue"
          trend={{ value: `Next Revision: v${(proposal.version || 1) + 1}`, isPositive: true }}
        />
        <SummaryCard
          title="Client Partner"
          value={proposal.client?.name || "Corporate Client"}
          icon={Building2}
          color="slate"
          trend={{ value: proposal.client?.code || "Verified", isPositive: true }}
        />
        <SummaryCard
          title="Target Gross Margin"
          value={proposal.targetMargin ? `${proposal.targetMargin}%` : "—"}
          icon={CheckCircle2}
          color="green"
          trend={{ value: "Margin Baseline", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Revision Initiation Form */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <h3 className="text-sm font-semibold text-slate-900">Formal Revision Justification</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Creating a revision archives an immutable snapshot of v{proposal.version || 1} and sets the proposal back to formulation state
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600">
              Revision Reason & Engineering/Commercial Scope Changes *
            </label>
            <textarea
              required
              rows={4}
              value={revisionNotes}
              onChange={(e) => setRevisionNotes(e.target.value)}
              placeholder="Detail reasons for this revision (e.g. Scope enlargement to add 2 additional 50-ton cranes, 5% vendor price discount passed to client, or shift timing adjustment)..."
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
              icon={RefreshCw}
              loading={saving}
            >
              Create Revision v{(proposal.version || 1) + 1}
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}
