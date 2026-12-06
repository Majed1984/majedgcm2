import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Save, ShieldAlert, AlertCircle, Sparkles, FileText, DollarSign, FileCheck } from "lucide-react";
import axios from "axios";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps } from "./SharedComponents";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

function shouldMask(role: string): boolean {
  if (role === "Admin" || role === "System Admin" || role === "MD / Executive Director") {
    return false;
  }
  return !["Finance Manager", "Sales Manager"].includes(role);
}

export default function RfqCreateProposal() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState(getRole());

  // Form Fields
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");

  useEffect(() => {
    const activeRole = getRole();
    setRole(activeRole);

    Promise.all([
      axios.get(`/api/rfqs/${id}`),
      axios.get(`/api/rfqs/${id}/transaction`).catch(() => ({ data: null }))
    ])
      .then(([res, txRes]) => {
        setRfq(res.data);
        setTitle(`Proposal for ${res.data.title || ""}`);
        const quoteRevenue = txRes.data?.financialSummary?.totalRevenueExVat;
        if (quoteRevenue && quoteRevenue !== "Restricted" && Number(quoteRevenue) > 0) {
          setValue(String(Number(quoteRevenue).toFixed(2)));
        }
        setLoading(false);
      })
      .catch((err) => {
        console.warn(err);
        setError("Failed to retrieve commercial enquiry record.");
        setLoading(false);
      });
  }, [id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value || isNaN(parseFloat(value)) || parseFloat(value) <= 0) {
      setError("Please supply a valid numeric Proposal Bid Value in SAR (greater than 0).");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await axios.post("/api/proposals", {
        rfqId: rfq.id,
        clientId: rfq.clientId,
        title: title.trim(),
        value: parseFloat(value),
        status: "DRAFT"
      });

      // Update the Enquiry status to Proposal Preparation automatically
      await axios.put(`/api/rfqs/${rfq.id}`, { status: "Proposal Preparation" });

      navigate(`/proposals/${response.data.id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to compile and issue Proposal Draft.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Decrypting commercial data for proposal compilation...
        </div>
      </div>
    );
  }

  if (!rfq) {
    return (
      <div className="w-full p-8 text-center bg-red-50 text-red-700 rounded-2xl border border-red-200 space-y-3">
        <ShieldAlert className="mx-auto text-red-600" size={32} />
        <h3 className="font-extrabold text-sm text-red-950">Security & Lookup Error</h3>
        <p className="text-xs text-red-700">Linked enquiry record could not be found.</p>
        <Link to="/rfqs" className="inline-flex items-center gap-1.5 text-xs text-brand-purple font-bold hover:underline">
          <ArrowLeft size={14} /> Back to Enquiries
        </Link>
      </div>
    );
  }

  const isDeclined = rfq.status === "Declined";

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={error} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: "/rfqs" },
          { label: "Enquiries & RFQs", href: "/rfqs" },
          { label: rfq.code, href: `/rfqs/${rfq.id}` },
          { label: "Compile Proposal Draft" }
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
              Step 6 of 6: Proposal Handover
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Dossier: {rfq.code}
          </span>
        </div>
        <WorkflowStepper 
          steps={getRfqWorkflowSteps(rfq.id, rfq.status, "handover")} 
        />
      </div>

      {/* Main Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="w-9 h-9 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center text-brand-purple shrink-0">
            <FileText size={18} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">Generate Proposal Draft</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure binding commercial offer responding to <strong className="font-mono text-slate-700">{rfq.code}</strong>.
            </p>
          </div>
        </div>

        {isDeclined ? (
          <div className="p-5 bg-rose-50/80 border border-rose-200 rounded-xl space-y-3 text-rose-900">
            <ShieldAlert className="text-rose-600" size={24} />
            <h4 className="font-semibold text-sm">Proposal Creation Blocked</h4>
            <p className="text-xs leading-relaxed">
              This Enquiry has been marked as <strong>Declined</strong>. GCM commercial governance rules forbid proposal draft creations responding to rejected client enquiries.
            </p>
            {rfq.declineReason && (
              <div className="p-3 bg-white border border-rose-200 rounded-lg text-xs font-medium mt-2">
                <span className="text-slate-500 block mb-0.5">Decline Justification:</span>
                "{rfq.declineReason}"
              </div>
            )}
            <div className="pt-2">
              <Link to={`/rfqs/${id}`} className="text-xs text-rose-700 font-semibold hover:underline">
                &larr; Return to Enquiry Dossier
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Context Info */}
            <div className="p-4 bg-slate-50/70 border border-brand-border rounded-xl space-y-2 text-xs sm:text-sm">
              <div className="flex justify-between border-b border-brand-border pb-2">
                <span className="text-slate-500 font-medium">Client Account</span>
                <span className="text-slate-900 font-semibold">{rfq.client?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Source Enquiry</span>
                <span className="text-slate-900 font-semibold">{rfq.title}</span>
              </div>
            </div>

            {/* Title */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Proposal Document Title *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Master Proposal Bid - Heavy Logistics Package"
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
            </div>

            {/* Bid Value with SAR Currency */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Commercial Proposal Value (SAR) *
              </label>
              <div className="relative">
                <span className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-semibold text-xs pointer-events-none">SAR</span>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="e.g. 150000.00"
                  className="w-full h-10 ps-12 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono font-semibold text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Value will be registered on the master general ledger. Access is masked for unauthorized roles.
              </p>
            </div>

            {/* Submit */}
            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <Link to={`/rfqs/${id}`}>
                <button
                  type="button"
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </Link>
              <ActionButton
                type="submit"
                variant="primary"
                loading={saving}
                icon={FileCheck}
              >
                Compile Proposal Draft
              </ActionButton>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
