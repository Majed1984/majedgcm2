import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Search, FileUp, CheckCircle, AlertTriangle, Truck, Users, Package } from "lucide-react";
import axios from "axios";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps } from "./SharedComponents";

export default function RfqSourcing() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get(`/api/rfqs/${id}`).then(res => {
      setRfq(res.data);
      setLoading(false);
    }).catch(err => {
      console.warn(err);
      setError("Failed to retrieve commercial enquiry sourcing parameters.");
      setLoading(false);
    });
  }, [id]);

  const handleStartSourcing = async () => {
    setSaving(true);
    setError(null);
    try {
      await axios.put(`/api/rfqs/${id}`, { status: "Proposal Preparation" });
      navigate(`/rfqs/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to update pipeline stage to Proposal Preparation.");
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Loading sourcing & supplier directive records...
        </div>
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
          { label: rfq?.code || "Enquiry", href: `/rfqs/${id}` },
          { label: "Sourcing & Directives" }
        ]} />
        <Link 
          to={`/rfqs/${id}`} 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      {rfq && (
        <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                Commercial Lifecycle
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                Step 4 of 6: Vendor Sourcing & Rate Cards
              </span>
            </div>
            <span className="text-[11px] font-semibold text-slate-500">
              Dossier: {rfq.code}
            </span>
          </div>
          <WorkflowStepper 
            steps={getRfqWorkflowSteps(rfq.id, rfq.status, "sourcing")} 
          />
        </div>
      )}

      {/* Full-Width Sourcing Card */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs p-6 space-y-6">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="w-10 h-10 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-center text-brand-purple shrink-0">
            <Search size={20} />
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-900 tracking-tight">Sourcing Directives & Vendor Evaluation</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Gather sub-tier vendor quotations, calculate fleet logistics, and determine proposal viability for <strong className="font-mono text-slate-700">{rfq?.code}</strong>.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <div className="flex items-center gap-2 text-indigo-700 font-extrabold text-xs uppercase tracking-wider">
              <Truck size={16} />
              Heavy Fleet & Mobilization
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Ascertain availability of lowbed heavy transporters and mobile cranes located at Yanbu or Jubail depots.
            </p>
          </div>

          <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <div className="flex items-center gap-2 text-blue-700 font-extrabold text-xs uppercase tracking-wider">
              <Users size={16} />
              Certified Manpower Logistics
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Verify Aramco-certified rigging crews, scaffolding specialists, and safety supervisors for shift schedules.
            </p>
          </div>

          <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <div className="flex items-center gap-2 text-emerald-700 font-extrabold text-xs uppercase tracking-wider">
              <Package size={16} />
              Consumables & Subcontracts
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              Review supplier price commitments for structural steel, site fuel, and third-party NDT inspection agencies.
            </p>
          </div>
        </div>

        <div className="p-5 bg-indigo-50/50 border border-indigo-100 rounded-xl space-y-2">
          <h4 className="text-xs font-bold text-indigo-950">Handover Protocol to Proposal Preparation</h4>
          <p className="text-xs text-indigo-800 font-medium leading-relaxed">
            Once supplier pricing sheets and resource margins are finalized, transition this enquiry into the formal Proposal Preparation stage. This will unlock the Quotation Ledger and BoQ breakdown module.
          </p>
        </div>

        <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
          <Link to={`/rfqs/${id}/transaction`}>
            <button
              type="button"
              className="px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
            >
              Open Quotation Sheet
            </button>
          </Link>

          <ActionButton
            type="button"
            variant="primary"
            loading={saving}
            icon={FileUp}
            onClick={handleStartSourcing}
          >
            Transition to Proposal Prep →
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
