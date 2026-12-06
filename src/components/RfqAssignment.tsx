import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Users, Save, ShieldAlert, AlertCircle, UserCheck } from "lucide-react";
import axios from "axios";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps } from "./SharedComponents";

export default function RfqAssignment() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form State
  const [assignee, setAssignee] = useState("Ahmed Al-Mansoor (Sales Manager)");
  const [sourcingScope, setSourcingScope] = useState("Direct estimation required. Verify civil workforce availability and crane allocations.");
  const [nextStatus, setNextStatus] = useState("Assigned");

  useEffect(() => {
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
  }, [id]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      await axios.post(`/api/rfqs/${id}/assign`, {
        assignedTeamId: "Estimation & Sourcing Unit",
        assignedUserIds: assignee,
        assignmentNotes: sourcingScope,
        priority: rfq?.priority || "High",
      });

      if (nextStatus && nextStatus !== rfq?.status) {
        await axios.put(`/api/rfqs/${id}`, { status: nextStatus });
      }

      navigate(`/rfqs/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to process team assignment.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Retrieving estimator and team assignment records...
        </div>
      </div>
    );
  }

  if (!rfq) {
    return (
      <div className="w-full p-8 text-center bg-red-50 text-red-700 rounded-2xl border border-red-200 space-y-3">
        <ShieldAlert className="mx-auto text-red-600" size={32} />
        <h3 className="font-extrabold text-sm text-red-950">Lookup Error</h3>
        <p className="text-xs text-red-700">Enquiry record could not be found.</p>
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
          { label: "Team Allocation" }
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
              Step 3 of 6: Estimator Assignment
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Dossier: {rfq.code}
          </span>
        </div>
        <WorkflowStepper steps={getRfqWorkflowSteps(rfq.id, rfq.status, "assignment")} />
      </div>

      {/* Full-Width Assignment Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <Users size={18} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">Enquiry Team Allocation</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Assign lead costing engineer and configure sourcing directives for <strong className="font-mono text-slate-700">{rfq.code}</strong>.
            </p>
          </div>
        </div>

        <form onSubmit={handleAssign} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Assign Technical Estimator / Lead *
              </label>
              <select
                required
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              >
                <option value="Ahmed Al-Mansoor (Sales Manager)">Ahmed Al-Mansoor (Sales Manager)</option>
                <option value="Sarah Jenkins (Senior Estimator)">Sarah Jenkins (Senior Estimator)</option>
                <option value="Fahad Quraishi (Business Development)">Fahad Quraishi (Business Development)</option>
                <option value="Mohammad Bilal (Proposal Specialist)">Mohammad Bilal (Proposal Specialist)</option>
                <option value="Eng. Yasser Al-Ghamdi (Heavy Fleet Lead)">Eng. Yasser Al-Ghamdi (Heavy Fleet Lead)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Target Pipeline Stage Transition *
              </label>
              <select
                required
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value)}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              >
                <option value="Assigned">Assigned (Estimator Lead Confirmed)</option>
                <option value="On Sourcing">On Sourcing (Request Vendor Rates & Logistics)</option>
                <option value="Proposal Preparation">Proposal Preparation (Draft Quotation BoQ)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600">
              Directives & Sourcing Instructions
            </label>
            <textarea
              value={sourcingScope}
              onChange={(e) => setSourcingScope(e.target.value)}
              rows={4}
              placeholder="Specify supplier quotation deadlines, subcontractor margin requirements, or safety gear parameters..."
              className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none resize-none"
            />
          </div>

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
              icon={UserCheck}
            >
              Complete Team Assignment
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}
