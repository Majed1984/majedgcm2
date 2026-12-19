import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, CheckCircle2, AlertCircle, FileCode2, Briefcase, 
  RefreshCw, Loader2, DollarSign, Building2, ShieldCheck, ArrowRight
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
  FormError 
} from "./SharedComponents";

const getRole = () => sessionRoleValue();

function shouldMask(role: string): boolean {
  if (role === "Admin" || role === "System Admin" || role === "MD / Executive Director") {
    return false;
  }
  return !["Finance Manager", "Sales Manager"].includes(role);
}

export default function ProposalConvertToContract({ role: propRole }: { role?: string }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const role = propRole || getRole();

  useEffect(() => {
    axios.get(`/api/proposals/${id}`)
      .then((res) => {
        setProposal(res.data);
        setLoading(false);
      })
      .catch((err) => {
        console.warn(err);
        setError("Failed to load proposal details.");
        setLoading(false);
      });
  }, [id]);

  const handleConvert = async () => {
    if (proposal.contract) {
      setError("This proposal has already been converted to a contract. Double-conversion is strictly prohibited.");
      return;
    }
    setConverting(true);
    setError(null);
    try {
      const res = await axios.post(`/api/proposals/${id}/convert`);
      navigate(`/contracts/${res.data.id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to convert proposal to contract.");
      setConverting(false);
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

  const isWon = ["WON", "ACCEPTED"].includes(proposal.status);
  const isMasked = shouldMask(role);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Proposals Matrix", href: "/proposals" }, 
          { label: proposal.code, href: `/proposals/${proposal.id}` },
          { label: "Convert to Legal Contract" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • مسار تحويل العرض إلى عقد ملزم"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "convert")} 
      />

      <FormError message={error} />

      {!isWon && !proposal.contract && (
        <WorkflowPrerequisiteBanner
          stageTitle="Prerequisite: Bid Win Determination Required"
          message="This proposal is currently in progress and has not been marked as WON by the client. Converting an un-awarded quotation into a binding legal contract requires formal client award sign-off."
          currentStatus={proposal.status}
          targetAction="Legal Contract Generation"
          actionLabel="Go to Follow-Up & Outcome"
          actionHref={`/proposals/${proposal.id}/follow-up`}
        />
      )}

      {/* Header Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <Briefcase size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-brand-purple bg-indigo-50/80 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant={isWon ? "success" : "purple"} />
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Convert Proposal to Binding Contract: {proposal.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Generate official Legal Contract master, inherit agreed scope & pricing, and initialize project mobilization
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
          title="Contracted Commercial Value"
          value={isMasked ? "SAR [RESTRICTED]" : `SAR ${(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: "Master Agreement Total", isPositive: true }}
        />
        <SummaryCard
          title="Target Gross Margin"
          value={proposal.targetMargin ? `${proposal.targetMargin}%` : "—"}
          icon={ShieldCheck}
          color="blue"
          trend={{ value: "Contract Margin Guardrail", isPositive: true }}
        />
        <SummaryCard
          title="Client Partner"
          value={proposal.client?.name || "Corporate Client"}
          icon={Building2}
          color="slate"
          trend={{ value: proposal.client?.code || "Verified Account", isPositive: true }}
        />
        <SummaryCard
          title="Contract Status"
          value={proposal.contract ? "Converted to Contract" : isWon ? "Ready for Conversion" : "Pending Award"}
          icon={Briefcase}
          color={proposal.contract ? "green" : isWon ? "amber" : "slate"}
          trend={{ value: proposal.contract ? proposal.contract.code : "Step 7 Handover", isPositive: !!proposal.contract }}
        />
      </SummaryCardGrid>

      {/* Conversion Action Card */}
      <div className="bg-white p-6 sm:p-8 rounded-xl border border-brand-border shadow-xs text-center max-w-2xl mx-auto space-y-4">
        {proposal.contract ? (
          <div>
            <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4 border border-emerald-200">
              <CheckCircle2 size={28} />
            </div>
            <h2 className="text-lg font-semibold text-slate-900">Contract Successfully Generated</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md mx-auto">
              This proposal has been converted to contract <span className="font-mono font-semibold text-brand-purple">{proposal.contract.code}</span>. 
              The commercial terms are now binding under the contracts management registry.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                to={`/contracts/${proposal.contract.id}`}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs inline-flex items-center gap-2 shadow-xs transition-colors"
              >
                Open Contract Dossier <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        ) : (
          <div>
            <div className="w-14 h-14 bg-indigo-50 text-brand-purple rounded-full flex items-center justify-center mx-auto mb-4 border border-indigo-100">
              <Briefcase size={28} />
            </div>
            <h2 className="text-lg font-semibold text-slate-900">Initialize Legal Master Contract</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
              Converting this proposal will auto-generate contract clauses, inherit the itemized BoQ lines from the quotation ledger, and open contract approval and scope routing workflows.
            </p>

            <div className="mt-6 flex justify-center gap-3">
              <ActionButton
                variant="outline"
                onClick={() => navigate(`/proposals/${proposal.id}`)}
              >
                Cancel & Review
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Briefcase}
                onClick={handleConvert}
                loading={converting}
                disabled={converting || (!isWon && !proposal.contract)}
              >
                Confirm & Convert to Legal Contract
              </ActionButton>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
