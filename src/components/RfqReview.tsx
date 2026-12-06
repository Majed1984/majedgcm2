import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, CheckCircle, XCircle, FileText, AlertTriangle, ShieldAlert, ShieldCheck } from "lucide-react";
import axios from "axios";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps } from "./SharedComponents";

export default function RfqReview() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchRfq();
  }, [id]);

  const fetchRfq = () => {
    setLoading(true);
    axios.get(`/api/rfqs/${id}`)
      .then((res) => {
        setRfq(res.data);
        setLoading(false);
      })
      .catch((err) => {
        console.warn(err);
        setError("Failed to retrieve commercial enquiry record.");
        setLoading(false);
      });
  };

  const handleReview = async (status: "Accepted" | "Declined") => {
    if (status === "Declined" && !declineReason.trim()) {
      setError("A formal decline justification is strictly required to reject this tender opportunity.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await axios.post(`/api/rfqs/${id}/review`, {
        action: status === "Accepted" ? "Accept" : "Decline",
        reason: declineReason
      });
      navigate(`/rfqs/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to submit enquiry screening decision.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Retrieving enquiry dossier for technical screening...
        </div>
      </div>
    );
  }

  if (!rfq) {
    return (
      <div className="w-full p-8 text-center bg-red-50 text-red-700 rounded-2xl border border-red-200 space-y-3">
        <ShieldAlert className="mx-auto text-red-600" size={32} />
        <h3 className="font-extrabold text-sm text-red-950">Lookup Error</h3>
        <p className="text-xs text-red-700">Enquiry identifier could not be validated in the database.</p>
        <Link to="/rfqs" className="inline-flex items-center gap-1.5 text-xs text-brand-purple font-bold hover:underline">
          <ArrowLeft size={14} /> Back to Enquiries
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={error} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: "/rfqs" },
          { label: "Enquiries & RFQs", href: "/rfqs" },
          { label: rfq.code, href: `/rfqs/${rfq.id}` },
          { label: "Technical Screening" }
        ]} />
        <Link 
          to={`/rfqs/${id}`} 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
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
              Step 2 of 6: Technical Screening & Qualification
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Dossier: {rfq.code}
          </span>
        </div>
        <WorkflowStepper steps={getRfqWorkflowSteps(rfq.id, rfq.status, "review")} />
      </div>

      {/* Full-Width Screening Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">Secured Enquiry Review Portal</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Screen and qualify commercial opportunity <strong className="font-mono text-slate-700">{rfq.code}</strong> for estimator allocation.
            </p>
          </div>
        </div>

        {/* Scope Summary Preview */}
        <div className="p-5 bg-slate-50/70 rounded-xl border border-brand-border text-xs sm:text-sm space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="text-slate-500 block text-xs font-medium mb-1">Corporate Client</span>
              <span className="text-slate-900 font-semibold">{rfq.client?.name}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-xs font-medium mb-1">Project / Inquiry Title</span>
              <span className="text-slate-900 font-semibold">{rfq.title}</span>
            </div>
          </div>
          <div className="border-t border-brand-border pt-3">
            <span className="text-slate-500 block text-xs font-medium mb-1.5">Submitted Scope of Work & Logistics</span>
            <div className="text-slate-800 bg-white p-4 rounded-lg border border-brand-border whitespace-pre-wrap leading-relaxed text-xs sm:text-sm">
              {rfq.description || "No formal scope description provided."}
            </div>
          </div>
        </div>

        {rfq.status !== "Pending Review" ? (
          <div className="p-4 bg-indigo-50/70 border border-indigo-100 text-indigo-900 text-xs font-medium rounded-xl flex flex-wrap items-center justify-between gap-3">
            <span>
              This enquiry has already completed technical screening. Current status: <strong className="font-semibold">{rfq.status}</strong>.
            </span>
            <Link to={`/rfqs/${rfq.id}/assignment`}>
              <ActionButton variant="primary">
                Proceed to Team Assignment →
              </ActionButton>
            </Link>
          </div>
        ) : (
          <div className="space-y-5 border-t border-slate-100 pt-5">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Decline Justification <span className="text-rose-500 font-normal">(Required only if rejecting)</span>
              </label>
              <textarea
                placeholder="Specify regulatory, logistical, or equipment unfeasibility reasons if declining this tender..."
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                rows={3}
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <ActionButton
                type="button"
                variant="danger"
                loading={saving}
                icon={XCircle}
                onClick={() => handleReview("Declined")}
              >
                Decline & Terminate
              </ActionButton>

              <ActionButton
                type="button"
                variant="primary"
                loading={saving}
                icon={CheckCircle}
                onClick={() => handleReview("Accepted")}
              >
                Accept & Proceed to Assignment
              </ActionButton>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
