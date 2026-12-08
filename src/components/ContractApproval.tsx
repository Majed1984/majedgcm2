import React, { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { 
  Briefcase, 
  ArrowLeft, 
  ShieldCheck, 
  XCircle, 
  AlertTriangle, 
  Building2, 
  DollarSign, 
  FileText, 
  Clock, 
  CheckCircle2
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  StatusBadge, 
  getContractWorkflowSteps,
  ApprovalAuthorityBanner 
} from "./SharedComponents";
import { shouldMask, hasPermission } from "../lib/erp-engines";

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

export default function ContractApproval({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const role = propRole || getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [creatorRole, setCreatorRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const fetchDossier = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/contracts/${id}`);
      setContract(res.data);

      try {
        const auditRes = await axios.get(`/api/contracts/${id}/approval-history`);
        const logs = Array.isArray(auditRes.data) ? auditRes.data : [];
        const createLogs = logs
          .filter((log: any) => ["create", "CREATE"].includes(String(log.action || "")))
          .sort((a: any, b: any) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
        if (createLogs.length > 0) {
          const firstLog = createLogs[0];
          const match = firstLog.details?.match(/\[User: (.*?)\]/);
          if (match) {
            setCreatorRole(match[1]);
          } else if (firstLog.userId || firstLog.role) {
            setCreatorRole(String(firstLog.userId || firstLog.role));
          }
        } else if (auditRes.data && !Array.isArray(auditRes.data) && auditRes.data.creatorRole) {
          setCreatorRole(auditRes.data.creatorRole);
        }
      } catch (e) {
        // Fallback: creator role from contract metadata or default
      }
    } catch (err: any) {
      console.error(err);
      setError("Failed to authenticate contract dossier or approval record.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) {
      fetchDossier();
    }
  }, [id]);

  const currentUser = getLoggedInUser();
  const isSameCreator = isSameActorAsTag(creatorRole, currentUser, role);

  const handleAction = async (action: "APPROVED" | "REJECTED" | "ACTIVE") => {
    setError(null);
    if ((action === "APPROVED" || action === "ACTIVE") && isSameCreator) {
      setError("Compliance Rule Blocked: Requesters are strictly forbidden from approving their own contracts (Segregation of Duties).");
      return;
    }
    if (action === "REJECTED" && !rejectReason.trim()) {
      setError("Rejection Justification Required: Please specify a reason before returning this contract draft.");
      return;
    }

    setSaving(true);
    try {
      await axios.put(`/api/contracts/${id}`, {
        status: action,
        ...(action === "REJECTED" && { rejectReason: rejectReason.trim() })
      });
      navigate(`/contracts/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to submit contract approval decision.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full py-16 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Decrypting legal review record...</p>
      </div>
    );
  }

  if (error && !contract) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb
          items={[
            { label: "Commercial & Contracts" },
            { label: "Contracts & Scope", href: "/contracts" },
            { label: "Approval Gate" }
          ]}
        />
        <div className="p-8 text-center bg-rose-50 border border-rose-200 rounded-2xl max-w-lg mx-auto space-y-3">
          <AlertTriangle className="mx-auto text-rose-600" size={32} />
          <h3 className="font-bold text-slate-900 text-sm">Security Verification Failed</h3>
          <p className="text-xs text-rose-700">{error || "Contract record could not be authenticated."}</p>
          <div className="pt-2">
            <Link
              to="/contracts"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={14} /> Back to Contracts
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isRequester = isSameCreator;

  const getBadgeVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
        return "success";
      case "APPROVED":
        return "purple";
      case "PENDING_APPROVAL":
        return "warning";
      case "REJECTED":
        return "error";
      case "DRAFT":
      default:
        return "neutral";
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Breadcrumb Navigation */}
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Contracts & Scope", href: "/contracts" },
          { label: contract.code, href: `/contracts/${id}` },
          { label: "Legal & Executive Approval" }
        ]}
      />

      {/* Persistent Workflow Stepper */}
      <WorkflowStepper
        steps={getContractWorkflowSteps(contract.id, contract.status, "approval")}
        title="Contract Execution Lifecycle / دورة حياة العقد التنفيذي"
      />

      {/* Main Review Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-center text-amber-600 shrink-0">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                Legal & Executive Approval Gate
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Formally authorize or return commercial contract draft: <strong className="font-mono text-slate-700">{contract.code}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-mono font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200">
              ROLE: {role}
            </span>
          </div>
        </div>

        <ApprovalAuthorityBanner
          workflowKey="contract"
          currentRole={role}
          isMakerBlocked={isRequester}
        />

        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold rounded-xl flex items-start gap-2.5">
            <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={16} />
            <div>{error}</div>
          </div>
        )}

        {/* Security SOD Warning */}
        {isRequester && (
          <div className="p-4 bg-amber-50/90 border border-amber-200 text-amber-900 text-xs rounded-xl flex items-start gap-2.5">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={16} />
            <div>
              <span className="font-semibold block">Segregation of Duties Compliance Rule</span>
              You initiated this contract draft as <strong>{creatorRole}</strong>. Corporate compliance mandates that an independent authorized executive review and approve this document.
            </div>
          </div>
        )}

        {/* Contract Ledger Details */}
        <div className="p-5 bg-slate-50/80 rounded-xl border border-brand-border text-xs sm:text-sm space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <span className="text-slate-500 text-xs block mb-1">Contract Code</span>
              <span className="text-brand-purple font-mono font-semibold text-xs bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                {contract.code}
              </span>
            </div>

            <div>
              <span className="text-slate-500 text-xs block mb-1">Corporate Client</span>
              <span className="text-slate-900 font-semibold block truncate">
                {contract.client?.name || "Corporate Client"}
              </span>
            </div>

            <div>
              <span className="text-slate-500 text-xs block mb-1">Contract Classification</span>
              <span className="text-slate-800 font-semibold block">{contract.type || "Project"}</span>
            </div>

            <div>
              <span className="text-slate-500 text-xs block mb-1">Current Lifecycle Status</span>
              <StatusBadge
                variant={getBadgeVariant(contract.status)}
                status={(contract.status || "DRAFT").replace(/_/g, " ")}
              />
            </div>

            <div className="sm:col-span-2 border-t border-brand-border pt-3">
              <span className="text-slate-500 text-xs block mb-1">Contract Title</span>
              <span className="text-slate-900 font-semibold">{contract.title}</span>
            </div>

            <div className="border-t border-brand-border pt-3">
              <span className="text-slate-500 text-xs block mb-1">Committed Value (SAR)</span>
              <span className="font-mono font-semibold text-base text-brand-purple tabular-nums">
                {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(contract.value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
            </div>

            <div className="border-t border-brand-border pt-3">
              <span className="text-slate-500 text-xs block mb-1">Contract Drafter</span>
              <span className="text-brand-purple font-semibold">{creatorRole || "Commercial Admin"}</span>
            </div>
          </div>
        </div>

        {/* Action Gate Section */}
        {contract.status === "ACTIVE" ? (
          <div className="p-4 bg-emerald-50/80 border border-emerald-200 text-emerald-900 text-xs rounded-xl space-y-1">
            <span className="font-semibold block">Contract Approved & Active</span>
            <p className="text-emerald-700">
              This contract is currently <strong>ACTIVE</strong> and ready for operational scope partitioning.
            </p>
            <div className="pt-2">
              <Link
                to={`/contracts/${id}`}
                className="text-emerald-800 hover:underline font-semibold inline-flex items-center gap-1"
              >
                Return to Contract Dossier &rarr;
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5 border-t border-slate-100 pt-5 text-xs">
            {/* Rejection Justification */}
            <div className="space-y-1.5">
              <label className="block text-slate-600 font-medium text-xs">
                Rejection Justification (Required if rejecting)
              </label>
              <textarea
                placeholder="Specify precise legal, financial, or commercial reasons for rejection..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={3}
                className="w-full p-3 bg-white border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 text-xs sm:text-sm text-slate-900 resize-none transition-all"
              />
            </div>

            {/* Actions Panel */}
            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleAction("REJECTED")}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 rounded-lg font-semibold cursor-pointer transition-all disabled:opacity-50 text-xs"
              >
                <XCircle size={15} />
                <span>Reject & Return Draft</span>
              </button>

              {contract.status !== "APPROVED" && (
                <button
                  type="button"
                  disabled={saving || isRequester}
                  onClick={() => handleAction("APPROVED")}
                  className="inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer transition-all disabled:opacity-50 shadow-xs text-xs"
                  title={isRequester ? "Self-approval blocked by SOD compliance" : "Formally approve and seal"}
                >
                  <ShieldCheck size={15} />
                  <span>Approve & Authorize Contract</span>
                </button>
              )}

              <button
                type="button"
                disabled={saving || isRequester}
                onClick={() => handleAction("ACTIVE")}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg font-semibold cursor-pointer transition-all disabled:opacity-50 shadow-xs text-xs"
              >
                <CheckCircle2 size={15} />
                <span>Approve & Activate Contract</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
