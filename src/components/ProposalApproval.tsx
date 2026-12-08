import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, CheckCircle2, XCircle, FileCode2, AlertTriangle, 
  ShieldCheck, RefreshCw, DollarSign, Building2, User, Clock, 
  AlertCircle, CheckSquare, MessageSquare, Percent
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
  ApprovalAuthorityBanner
} from "./SharedComponents";
import { APPROVAL_ROUTING_MATRIX, resolveProposalPendingApproval } from "../lib/approvalRouting";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

function getLoggedInUser(): { id?: string; email?: string; name?: string; role?: string } | null {
  try {
    const raw = localStorage.getItem("gcm_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function isSameActorAsTag(
  creatorTag: string | null | undefined,
  user: { id?: string; email?: string; name?: string; role?: string } | null,
  role: string
): boolean {
  if (!creatorTag) return false;
  const trimmed = creatorTag.trim();
  if (!trimmed) return false;
  const creatorId = trimmed.match(/\[id:(.*?)\]/)?.[1]?.trim() || null;
  const creatorEmail = trimmed.match(/<(.*?)>/)?.[1]?.trim().toLowerCase() || null;
  const currentId = user?.id ? String(user.id).trim() : null;
  const currentEmail = user?.email ? String(user.email).trim().toLowerCase() : null;
  const currentName = user?.name ? String(user.name).trim() : null;

  if (creatorId && currentId) return creatorId === currentId;
  if (creatorEmail && currentEmail) return creatorEmail === currentEmail;
  if (currentId && trimmed === currentId) return true;
  if (currentEmail && trimmed.toLowerCase() === currentEmail) return true;
  if (currentName && trimmed === currentName) return true;
  if (!creatorId && !creatorEmail && trimmed === role) return true;
  return false;
}

function shouldMask(role: string): boolean {
  if (role === "Admin" || role === "System Admin" || role === "MD / Executive Director") {
    return false;
  }
  return !["Finance Manager", "Sales Manager"].includes(role);
}

export default function ProposalApproval({ role: propRole }: { role?: string }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState<any>(null);
  const [creatorRole, setCreatorRole] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [revisionComments, setRevisionComments] = useState("");
  const [error, setError] = useState<string | null>(null);
  const role = propRole || getRole();

  useEffect(() => {
    fetchProposalDetails();
  }, [id, role]);

  const fetchProposalDetails = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/proposals/${id}`);
      setProposal(res.data);

      // Fetch audit logs to verify proposal creator for segregation of duties
      const auditRes = await axios.get("/api/audit");
      const auditData = Array.isArray(auditRes.data) ? auditRes.data : [];
      const proposalLogs = auditData
        .filter(
          (log: any) =>
            log.entity === "Proposal" &&
            log.entityId === id &&
            ["create", "CREATE"].includes(String(log.action || ""))
        )
        .sort((a: any, b: any) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
      if (proposalLogs.length > 0) {
        const firstLog = proposalLogs[0];
        const match = firstLog.details?.match(/\[User: (.*?)\]/);
        if (match) {
          setCreatorRole(match[1]);
        } else if (firstLog.userId || firstLog.role) {
          setCreatorRole(String(firstLog.userId || firstLog.role));
        }
      }
    } catch (err: any) {
      console.warn(err);
      setError("Failed to fetch proposal details or audit chain.");
    } finally {
      setLoading(false);
    }
  };

  const currentUser = getLoggedInUser();
  const isSameCreator = isSameActorAsTag(creatorRole, currentUser, role);

  const handleAction = async (action: "APPROVED" | "REJECTED" | "REVISION") => {
    setError(null);

    if (action === "APPROVED" && isSameCreator) {
      setError("Compliance Rule Blocked: Requesters are strictly forbidden from approving their own proposals (Segregation of Duties).");
      return;
    }

    if (action === "REJECTED" && !rejectReason.trim()) {
      setError("Rejection Reason Required: You must specify a formal reason to reject this commercial bid.");
      return;
    }

    if (action === "REVISION" && !revisionComments.trim()) {
      setError("Comments Required: You must specify guidelines or revision notes to send back this proposal.");
      return;
    }

    const adminRoles = ["Admin", "System Admin", "MD / Executive Director"];
    let targetSlotRole = "Team Lead";
    if (adminRoles.includes(role)) {
      const adminSlot = (proposal?.approvals || []).find((a: any) => a.approvalRole === "Admin");
      const tlSlot = (proposal?.approvals || []).find((a: any) => a.approvalRole === "Team Lead");
      if (adminSlot?.approvalStatus === "Approved" && tlSlot?.approvalStatus === "Pending") {
        targetSlotRole = "Team Lead";
      } else {
        targetSlotRole = "Admin";
      }
    } else {
      targetSlotRole = "Team Lead";
    }

    setSaving(true);
    try {
      if (action === "APPROVED") {
        await axios.post(`/api/proposals/${id}/approve`, {
          expectedUpdatedAt: proposal.updatedAt,
          approvalRole: targetSlotRole,
          status: "Approved",
          comments: `Approved by ${role} slot`
        });
      } else if (action === "REJECTED") {
        await axios.post(`/api/proposals/${id}/approve`, {
          expectedUpdatedAt: proposal.updatedAt,
          approvalRole: targetSlotRole,
          status: "Rejected",
          comments: rejectReason
        });
      } else if (action === "REVISION") {
        await axios.post(`/api/proposals/${id}/revision`, {
          revisionNotes: revisionComments
        });
      }
      navigate(`/proposals/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to submit proposal approval action.");
    } finally {
      setSaving(false);
    }
  };

  const isMasked = shouldMask(role);
  const isRequester = isSameCreator;
  const pendingInfo = resolveProposalPendingApproval(proposal?.approvals);
  const alreadySignedOther = (proposal?.approvals || []).some(
    (a: any) => a.approvalStatus === "Approved" && isSameActorAsTag(a.approvedBy, currentUser, role)
  );
  const roleCanSignRemaining = pendingInfo.requiredRoles.includes(role as any);
  const isFinalizedApproval = ["READY_FOR_SUBMISSION", "APPROVED", "SUBMITTED", "WON", "LOST", "REJECTED"].includes(
    String(proposal?.status || "")
  );
  const targetSlotLabel = (() => {
    const adminRoles = ["Admin", "System Admin", "MD / Executive Director"];
    if (adminRoles.includes(role)) {
      const adminSlot = (proposal?.approvals || []).find((a: any) => a.approvalRole === "Admin");
      const tlSlot = (proposal?.approvals || []).find((a: any) => a.approvalRole === "Team Lead");
      if (adminSlot?.approvalStatus === "Approved" && (!tlSlot || tlSlot.approvalStatus === "Pending")) {
        return "Team Lead";
      }
      return "Admin";
    }
    return "Team Lead";
  })();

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
          <AlertTriangle className="mx-auto mb-2 text-red-600" size={32} />
          <h3 className="font-extrabold text-sm">Proposal Not Found</h3>
          <p className="text-xs">Specified proposal profile could not be loaded.</p>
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
          { label: "Executive Approval Gate" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Lifecycle • مسار اعتماد العرض"
        steps={getProposalWorkflowSteps(proposal.id, proposal.status, "approval")} 
      />

      <FormError message={error} />
      {error && <ActionButton variant="outline" icon={RefreshCw} onClick={fetchProposalDetails} disabled={saving}>Refresh for review</ActionButton>}

      {/* Header Overview Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <ShieldCheck size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-brand-purple bg-indigo-50/80 px-2 py-0.5 rounded-md border border-indigo-100">
                {proposal.code}
              </span>
              <StatusBadge status={proposal.status.replace(/_/g, " ")} variant="purple" />
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Executive Approval Gate: {proposal.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Dual-control risk check, segregation of duties validation, and commercial profitability sign-off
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
          value={isMasked ? "SAR [RESTRICTED]" : `SAR ${(proposal.value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="purple"
          trend={{ value: "Contracted Volume", isPositive: true }}
        />
        <SummaryCard
          title="Target Gross Margin"
          value={proposal.targetMargin ? `${proposal.targetMargin}%` : "—"}
          icon={Percent}
          color="blue"
          trend={{ value: "Commercial Threshold", isPositive: true }}
        />
        <SummaryCard
          title="Author / Creator"
          value={creatorRole || "Sales Team"}
          icon={User}
          color="slate"
          trend={{ value: `Reviewing as ${role}`, isPositive: true }}
        />
        <SummaryCard
          title="Approval Authority"
          value={isRequester ? "Segregation Blocked" : "Authorized Gatekeeper"}
          icon={ShieldCheck}
          color={isRequester ? "amber" : "green"}
          trend={{ value: isRequester ? "Cannot approve self-created bid" : "Full sign-off rights", isPositive: !isRequester }}
        />
      </SummaryCardGrid>

      {/* Segregation of Duties Warning if creator */}
      {isRequester && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-5 flex items-start gap-3.5 shadow-xs">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h4 className="text-xs font-semibold text-amber-950">
              Segregation of Duties Compliance Notice
            </h4>
            <p className="text-xs text-amber-800 mt-1 leading-relaxed">
              You originally authored this proposal as <span className="font-semibold">{creatorRole}</span>. 
              Under enterprise internal audit controls, an independent Manager or Director must sign off on this commercial proposal. 
              You may request revisions or review, but cannot self-approve.
            </p>
          </div>
        </div>
      )}

      {/* Required Approver Role Banner */}
      <ApprovalAuthorityBanner
        requiredRoles={pendingInfo.primaryRoles.length ? pendingInfo.primaryRoles : APPROVAL_ROUTING_MATRIX.proposal.primaryRoles}
        roleLabel={pendingInfo.slotSummaryEn}
        currentRole={role}
        isMakerBlocked={isRequester || alreadySignedOther}
        blockerMessage={
          alreadySignedOther
            ? `You have already signed one approval slot. A second distinct approver in (${pendingInfo.slotSummaryEn}) must complete the remaining sign-off.`
            : undefined
        }
      />

      {/* Required Approval Slots Matrix */}
      <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-brand-purple" size={18} />
            <h3 className="text-sm font-semibold text-slate-900">
              Dual-Signoff Approval Matrix & Revision Verification
            </h3>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
            Current Revision: Rev {proposal?.approvals?.[0]?.comments?.match(/\[Rev:(\d+)\]/)?.[1] || "0"}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          {["Admin", "Team Lead"].map((slotRole) => {
            const slot = (proposal?.approvals || []).find((a: any) => a.approvalRole === slotRole);
            const isApproved = slot?.approvalStatus === "Approved";
            const isRejected = slot?.approvalStatus === "Rejected";
            const slotAllowedRoles =
              slotRole === "Admin"
                ? APPROVAL_ROUTING_MATRIX.proposal_admin_slot.requiredRoles
                : APPROVAL_ROUTING_MATRIX.proposal_team_lead_slot.requiredRoles;
            return (
              <div
                key={slotRole}
                className={`p-4 rounded-xl border flex flex-col justify-between ${
                  isApproved
                    ? "bg-emerald-50/50 border-emerald-200"
                    : isRejected
                    ? "bg-rose-50/50 border-rose-200"
                    : "bg-slate-50/70 border-brand-border"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-800">{slotRole} Sign-off Slot</span>
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                      isApproved
                        ? "bg-emerald-100 text-emerald-800"
                        : isRejected
                        ? "bg-rose-100 text-rose-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {slot?.approvalStatus || "Pending"}
                  </span>
                </div>
                <div className="text-xs text-slate-600 space-y-1">
                  <div>
                    <span className="text-slate-500">Required Role(s): </span>
                    <span className="font-semibold text-brand-purple">{slotAllowedRoles.join(" • ")}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Approver: </span>
                    <span className="font-semibold text-slate-800">{slot?.approvedBy || "Awaiting Sign-off"}</span>
                  </div>
                  {slot?.approvedAt && (
                    <div>
                      <span className="text-slate-500">Date: </span>
                      <span className="font-medium text-slate-700">{new Date(slot.approvedAt).toLocaleString()}</span>
                    </div>
                  )}
                  {slot?.comments && (
                    <div className="text-slate-500 italic text-[11px] truncate">
                      "{slot.comments}"
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Decision Panels */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Gate 1: Formal Sign-off */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center gap-2 text-emerald-600 mb-2">
              <CheckCircle2 size={18} />
              <h3 className="text-sm font-semibold text-slate-900">1. Grant Executive Approval</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Record your approval of the reviewed terms. Two distinct authorized approvers must sign before the proposal becomes <span className="font-semibold text-emerald-700">READY FOR SUBMISSION</span>.
            </p>
            {!isFinalizedApproval && !isRequester && !alreadySignedOther && roleCanSignRemaining && (
              <p className="text-[11px] font-semibold text-indigo-700 bg-indigo-50/70 border border-indigo-100 rounded-lg px-2.5 py-1.5 mt-3">
                Your sign-off will complete the <span className="font-bold">{targetSlotLabel}</span> slot.
              </p>
            )}
          </div>
          <ActionButton
            variant="primary"
            icon={CheckCircle2}
            disabled={isRequester || alreadySignedOther || !roleCanSignRemaining || saving || isFinalizedApproval}
            loading={saving}
            onClick={() => handleAction("APPROVED")}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white border-none"
          >
            {isFinalizedApproval
              ? "Already Approved ✓"
              : alreadySignedOther
              ? "Awaiting Second Approver"
              : !roleCanSignRemaining
              ? `Requires ${pendingInfo.slotSummaryEn}`
              : "Authorize & Sign Off"}
          </ActionButton>
        </div>

        {/* Gate 2: Request Revisions */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center gap-2 text-amber-600 mb-2">
              <RefreshCw size={18} />
              <h3 className="text-sm font-semibold text-slate-900">2. Request Cost/BoQ Revisions</h3>
            </div>
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
              Return to the estimating team for pricing or rate corrections.
            </p>
            <textarea
              rows={3}
              value={revisionComments}
              onChange={(e) => setRevisionComments(e.target.value)}
              placeholder="Specify revisions required (e.g. increase margin by 3%, verify crane rental sub-tier)..."
              className="w-full p-2.5 bg-white border border-brand-border rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
            />
          </div>
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            disabled={saving}
            loading={saving}
            onClick={() => handleAction("REVISION")}
            className="w-full text-amber-700 border-amber-200 hover:bg-amber-50"
          >
            Send Back for Revision
          </ActionButton>
        </div>

        {/* Gate 3: Reject Bid */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center gap-2 text-rose-600 mb-2">
              <XCircle size={18} />
              <h3 className="text-sm font-semibold text-slate-900">3. Reject Commercial Bid</h3>
            </div>
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
              Reject the proposal entirely (unprofitable, unacceptable legal risk, or unfeasible timeline).
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Formal rejection justification for compliance audit..."
              className="w-full p-2.5 bg-white border border-brand-border rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
            />
          </div>
          <ActionButton
            variant="danger"
            icon={XCircle}
            disabled={saving}
            loading={saving}
            onClick={() => handleAction("REJECTED")}
            className="w-full"
          >
            Reject Proposal
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
