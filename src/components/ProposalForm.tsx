import { loadCommercialOptions } from "../lib/commercialFormData";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, FileCode2, Building2, DollarSign, Percent, Calendar, FileText, CheckCircle2 } from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  ActionButton, 
  FormError 
} from "./SharedComponents";

export default function ProposalForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialRfqId = searchParams.get("rfqId") || "";
  
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    title: "",
    value: 0,
    rfqId: initialRfqId,
    clientId: "",
    status: "DRAFT",
    targetMargin: 20,
    deliverables: "",
    notes: ""
  });
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const initializationKey = `${isEdit ? "edit" : "new"}:${id || ""}:${initialRfqId}`;
  const [initializedFor, setInitializedFor] = useState<string | null>(null);
  const initialized = initializedFor === initializationKey;
  const [formError, setFormError] = useState<string | null>(null);
  const [hasLinkedTransaction, setHasLinkedTransaction] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setInitializedFor(null);
    setFormError(null);
    (async () => {
      if (isEdit && !id) throw new Error("Proposal identity is missing.");
      const proposal = isEdit && id ? (await axios.get(`/api/proposals/${id}`)).data : null;
      if (isEdit && (!proposal || proposal.id !== id)) throw new Error("Proposal identity could not be verified.");
      const selectedId = proposal?.rfqId || initialRfqId;
      const enquiries = await loadCommercialOptions(url => axios.get(url), '/api/rfqs', selectedId);
      const transaction = isEdit && id
        ? await axios.get(`/api/proposals/${id}/transaction`).catch(() => ({ data: null })) : null;
      if (!active) return;
      setRfqs(enquiries);
      if (proposal) {
        setFormData({
          title: proposal.title || '', value: proposal.value || 0, rfqId: proposal.rfqId || '',
          clientId: proposal.clientId || '', status: proposal.status || 'DRAFT',
          targetMargin: proposal.targetMargin ?? 20, deliverables: proposal.deliverables || '', notes: proposal.notes || ''
        });
        setLoadedVersion(proposal.updatedAt);
        setHasLinkedTransaction(!!transaction?.data);
      } else {
        const enquiry = enquiries.find(item => item.id === selectedId);
        setFormData({ title: enquiry ? `Proposal for ${enquiry.title}` : '', value: 0, rfqId: enquiry?.id || '', clientId: enquiry?.clientId || '', status: 'DRAFT', targetMargin: 20, deliverables: '', notes: '' });
        setHasLinkedTransaction(false);
      }
      setInitializedFor(initializationKey);
    })().catch(() => {
      if (active) setFormError('Failed to load the selected enquiry or proposal. Check access and try again.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isEdit, id, initialRfqId]);

  const handleRfqChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedRfqId = e.target.value;
    const selectedRfq = rfqs.find(r => r.id === selectedRfqId);
    setFormData({ 
      ...formData, 
      rfqId: selectedRfqId, 
      clientId: selectedRfq ? selectedRfq.clientId : "",
      ...( !formData.title && selectedRfq ? { title: `Proposal for ${selectedRfq.title}` } : {} )
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !initialized || saving) {
      setFormError("The form must finish loading successfully before it can be saved.");
      return;
    }
    setFormError(null);
    if (!formData.clientId) {
      setFormError("Please select a valid Enquiry that has an associated client.");
      return;
    }
    
    setSaving(true);
    try {
      if (isEdit) {
        await axios.put(`/api/proposals/${id}`, { ...formData, expectedUpdatedAt: loadedVersion });
        navigate(`/proposals/${id}`);
      } else {
        const res = await axios.post("/api/proposals", formData);
        navigate(`/proposals/${res.data.id}`);
      }
    } catch (e: any) {
      console.warn(e);
      setFormError(e.response?.data?.error || "Failed to save Proposal.");
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData({ 
      ...formData, 
      [name]: name === "value" || name === "targetMargin" ? parseFloat(value) || 0 : value 
    });
  };

  const workflowSteps = [
    { id: "step-1", stepNumber: 1, label: "Drafting & BoQ", subtitle: "Formulate Quotation", state: isEdit ? "completed" as const : "current" as const },
    { id: "step-2", stepNumber: 2, label: "Cost Review", subtitle: "Direct & Indirect Costs", state: isEdit ? "current" as const : "upcoming" as const },
    { id: "step-3", stepNumber: 3, label: "Executive Gate", subtitle: "Director Approval", state: "upcoming" as const },
    { id: "step-4", stepNumber: 4, label: "Client Dispatch", subtitle: "Formal RFP Dispatch", state: "upcoming" as const },
    { id: "step-5", stepNumber: 5, label: "Follow-Up", subtitle: "Outcome & Win/Loss", state: "upcoming" as const },
    { id: "step-6", stepNumber: 6, label: "Revisions", subtitle: "Scope Adjustments", state: "upcoming" as const },
    { id: "step-7", stepNumber: 7, label: "Contract Conversion", subtitle: "Binding Handover", state: "upcoming" as const },
  ];

  if (loading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/4 mb-4"></div>
        <div className="h-40 bg-slate-200 rounded-2xl"></div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Proposals Matrix", href: "/proposals" }, 
          { label: isEdit ? "Edit Proposal" : "New Proposal" }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Proposal Formulation • مرحلة صياغة العرض الفني والمالي"
        steps={workflowSteps} 
      />

      <FormError message={formError} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Identification & RFQ */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <FileCode2 size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              1. Proposal Identification & Linked Enquiry
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-xs font-medium text-slate-600">
                Proposal Title *
              </label>
              <input
                type="text"
                name="title"
                required
                value={formData.title}
                onChange={handleChange}
                placeholder="e.g. Turnkey Industrial Maintenance Contract 2026"
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Source Enquiry / RFQ *
              </label>
              <select
                name="rfqId"
                required
                value={formData.rfqId}
                onChange={handleRfqChange}
                disabled={isEdit}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple disabled:opacity-60 transition-all"
              >
                <option value="" disabled>Select an inbound enquiry / RFQ</option>
                {rfqs.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.code ? `[${r.code}] ` : ""}{r.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Workflow Lifecycle Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              >
                <option value="DRAFT">DRAFT - Initial Formulation</option>
                <option value="COSTING">COSTING - Under BoQ Estimation</option>
                <option value="INTERNAL_APPROVAL_PENDING">INTERNAL_APPROVAL_PENDING - Gate Sign-off</option>
                <option value="READY_FOR_SUBMISSION">READY_FOR_SUBMISSION - Cleared for Dispatch</option>
                <option value="SUBMITTED">SUBMITTED - Delivered to Customer</option>
                <option value="WON">WON - Client Awarded</option>
                <option value="LOST">LOST - Client Rejected</option>
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Commercial Pricing & Margins */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
              <DollarSign size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Commercial Valuation & Margin Targets
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Total Proposal Value (SAR) *
              </label>
              <div className="relative">
                <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xs font-semibold font-mono text-slate-400 pointer-events-none">
                  SAR
                </span>
                <input
                  type="number"
                  name="value"
                  step="0.01"
                  required
                  value={formData.value}
                  onChange={handleChange}
                  placeholder="0.00"
                  className="w-full h-10 ps-12 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-semibold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
                />
              </div>
              {hasLinkedTransaction && (
                <p className="text-xs text-brand-purple font-medium">
                  Note: Total value will sync with linked line-item quotation ledger.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Target Gross Margin (%)
              </label>
              <div className="relative">
                <input
                  type="number"
                  name="targetMargin"
                  step="0.1"
                  value={formData.targetMargin}
                  onChange={handleChange}
                  placeholder="20"
                  className="w-full h-10 ps-3 pe-9 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-semibold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
                />
                <span className="absolute end-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 pointer-events-none">
                  %
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Deliverables & Scope */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-brand-blue shrink-0">
              <FileText size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              3. Technical Scope & Executive Deliverables
            </h2>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Scope & Key Deliverables
              </label>
              <textarea
                name="deliverables"
                rows={4}
                value={formData.deliverables}
                onChange={handleChange}
                placeholder="Detail key milestone deliverables, equipment mobilized, shift schedules, and technical requirements..."
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Internal Commercial Notes
              </label>
              <textarea
                name="notes"
                rows={2}
                value={formData.notes}
                onChange={handleChange}
                placeholder="Confidential notes, competitor intelligence, or special discount terms..."
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => navigate(isEdit && id ? `/proposals/${id}` : "/proposals")}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <ActionButton
            type="submit"
            variant="primary"
            icon={Save}
            loading={saving}
            disabled={loading || !initialized}
          >
            {isEdit ? "Update Proposal" : "Save Proposal & Continue"}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
