import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, History, FileText, Clock, User, DollarSign, 
  Building2, CheckCircle2, AlertCircle, RefreshCw, Download
} from "lucide-react";
import axios from "axios";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getProposalWorkflowSteps, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  FormError 
} from "./SharedComponents";

export default function ProposalVersionHistory() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const [pRes, vRes] = await Promise.all([
          axios.get(`/api/proposals/${id}`),
          axios.get(`/api/proposals/${id}/versions`)
        ]);
        setProposal(pRes.data);
        setVersions(Array.isArray(vRes.data) ? vRes.data : []);
      } catch (err: any) {
        setError("Failed to load proposal version snapshots.");
      } finally {
        setLoading(false);
      }
    };
    fetchHistory();
  }, [id]);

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
          { label: "Version History & Snapshots" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • سجل نسخ العرض وتاريخ التعديلات"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "revision")} 
      />

      <FormError message={error} />

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shadow-xs shrink-0">
            <History size={28} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant="purple" />
              <span className="text-[11px] font-bold text-brand-text-secondary">
                Active: v{proposal.version || 1}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary mt-1">
              Version History & Snapshots: {proposal.title}
            </h1>
            <p className="text-xs font-medium text-brand-text-secondary mt-0.5">
              Complete audit ledger of pricing changes, quotation revisions, and submission milestones
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to={`/proposals/${proposal.id}/revision`}
            className="px-4 py-2 bg-brand-purple hover:bg-brand-purple/90 text-white rounded-xl font-bold flex items-center gap-1.5 transition-colors text-xs shadow-xs"
          >
            <RefreshCw size={14} /> Request New Revision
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
          title="Current Total Value"
          value={`SAR ${(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: `Version ${proposal.version || 1}`, isPositive: true }}
        />
        <SummaryCard
          title="Total Revisions"
          value={versions.length}
          icon={History}
          color="blue"
          trend={{ value: "Historical Snapshots", isPositive: true }}
        />
        <SummaryCard
          title="Client Partner"
          value={proposal.client?.name || "Corporate Client"}
          icon={Building2}
          color="slate"
          trend={{ value: proposal.client?.code || "Verified", isPositive: true }}
        />
        <SummaryCard
          title="Commercial Status"
          value={proposal.status.replace(/_/g, " ")}
          icon={CheckCircle2}
          color="green"
          trend={{ value: "Active Workflow", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Version Snapshots Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-5 border-b border-brand-border bg-slate-50/50 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary">Archived Version Ledger</h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Every revision retains an immutable snapshot of quoted values, terms, and reasons
            </p>
          </div>
          <span className="text-xs font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-3 py-1 rounded-lg">
            {versions.length} Version{versions.length !== 1 ? "s" : ""} Recorded
          </span>
        </div>

        {versions.length === 0 ? (
          <div className="p-12 text-center text-xs text-brand-text-secondary">
            <History size={32} className="mx-auto mb-2 text-slate-300" />
            <p className="font-bold text-brand-text-primary">No previous revisions logged</p>
            <p className="mt-1">This proposal is currently on its baseline release (v{proposal.version || 1}).</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-brand-border">
                  <th className="px-5 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Version</th>
                  <th className="px-5 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Snapshot Date</th>
                  <th className="px-5 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase text-right">Value (SAR)</th>
                  <th className="px-5 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Revision Reason / Scope Changes</th>
                  <th className="px-5 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Triggered By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-border">
                {versions.map((ver, idx) => (
                  <tr key={ver.id || idx} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                        {ver.versionNumber || ver.versionCode || `v${ver.version || ver.revisionNumber || idx + 1}`}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-xs text-brand-text-secondary">
                      <div className="flex items-center gap-1.5">
                        <Clock size={12} />
                        {ver.createdAt ? new Date(ver.createdAt).toLocaleString() : "—"}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold text-xs text-brand-text-primary whitespace-nowrap">
                      SAR {(ver.value || proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-brand-text-primary">
                      <p className="max-w-md line-clamp-2">
                        {ver.revisionNotes || ver.reason || "Baseline version initial release"}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-xs text-brand-text-secondary">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <User size={12} />
                          {ver.uploadedBy || ver.createdBy || "System"}
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadAuthenticatedFile(`/api/proposals/${proposal.id}/pdf`, `${ver.versionNumber || ver.versionCode || proposal.code}.pdf`).catch((err) => setError(err.message || "Failed to download snapshot PDF"))}
                          className="p-1 text-brand-purple hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                          title="Download Snapshot PDF"
                        >
                          <Download size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
