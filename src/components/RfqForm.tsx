import { commercialEnquiryPayload, loadCommercialOptions } from "../lib/commercialFormData";
import { ENQUIRY_CATEGORIES, PROJECT_DISCIPLINES, classificationError } from "../lib/enquiryClassification";
import { formatClientTypeLabel, isClientEntityType, isVendorPartnerType } from "../lib/clientTypes";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link, useSearchParams } from "react-router-dom";
import { 
  FileText, ArrowLeft, Save, Building, 
  MapPin, Calendar, Users, Truck, Flag, Hash 
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  ActionButton, 
  WorkflowStepper, 
  WorkflowStep, 
  FormError 
} from "./SharedComponents";

export default function RfqForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialClientId = searchParams.get("clientId") || "";
  
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const initializationKey = `${isEdit ? "edit" : "new"}:${id || ""}:${initialClientId}`;
  const [initializedFor, setInitializedFor] = useState<string | null>(null);
  const initialized = initializedFor === initializationKey;
  const [formError, setFormError] = useState<string | null>(null);

  // Client filtering
  const [clientTypeFilter, setClientTypeFilter] = useState<"ALL" | "CLIENT" | "VENDOR">("CLIENT");

  const [originalDeadline, setOriginalDeadline] = useState<string | null>(null);

  // Form State
  const [formData, setFormData] = useState({
    title: "",
    clientId: initialClientId,
    type: "INBOUND",
    enquiryCategory: "",
    projectDiscipline: "",
    priority: "Normal",
    status: "Pending Review",
    requestedScope: "",
    submissionDeadline: "",
    // Scope & Logistics
    description: "",

    notes: ""
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setInitializedFor(null);
    setFormError(null);
    (async () => {
      if (isEdit && !id) throw new Error("Enquiry identity is missing.");
      const data = isEdit && id ? (await axios.get(`/api/rfqs/${id}`)).data : null;
      if (isEdit && (!data || data.id !== id)) throw new Error("Enquiry identity could not be verified.");
      const selectedClientId = data?.clientId || initialClientId;
      const clientList = await loadCommercialOptions(url => axios.get(url), '/api/clients', selectedClientId);
      if (!active) return;
      setClients(clientList);
      if (data) {
        setOriginalDeadline(data.submissionDeadline ?? null);
        setFormData({
          title: data.title || '', clientId: data.clientId || '', type: data.type || 'INBOUND',
          enquiryCategory: data.enquiryCategory || '', projectDiscipline: data.projectDiscipline || '',
          priority: data.priority || 'Normal', status: data.status || 'Pending Review',
          submissionDeadline: data.submissionDeadline ? data.submissionDeadline.slice(0, 10) : '',
          description: data.description || '', requestedScope: data.requestedScope ?? '', notes: data.notes ?? ''
        });
      } else {
        setOriginalDeadline(null);
        setFormData({ title: '', clientId: selectedClientId, type: 'INBOUND', enquiryCategory: '', projectDiscipline: '', priority: 'Normal', status: 'Pending Review', submissionDeadline: '', description: '', requestedScope: '', notes: '' });
      }
      const client = clientList.find(item => item.id === selectedClientId);
      if (client) setClientTypeFilter(isVendorPartnerType(client.type) ? 'VENDOR' : 'CLIENT');
      setInitializedFor(initializationKey);
    })().catch(() => {
      if (active) setFormError('Failed to initialize commercial enquiry form. The selected partner could not be loaded.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isEdit, id, initialClientId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value, ...(e.target.name === "enquiryCategory" && e.target.value !== "PROJECT" ? { projectDiscipline: "" } : {}) });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !initialized || saving) {
      setFormError("The form must finish loading successfully before it can be saved.");
      return;
    }
    if (!formData.title.trim() || !formData.clientId) {
      setFormError("Project Title and Client Partner selection are required.");
      return;
    }

    const issue = classificationError(formData.enquiryCategory || null, formData.projectDiscipline || null);
    if (!formData.enquiryCategory || issue) { setFormError(issue || "Select an enquiry type."); return; }
    setSaving(true);
    setFormError(null);

    try {
      const payload = commercialEnquiryPayload(formData, originalDeadline);

      if (isEdit && id) {
        await axios.put(`/api/rfqs/${id}`, payload);
        navigate(`/rfqs/${id}`);
      } else {
        const res = await axios.post("/api/rfqs", payload);
        navigate(`/rfqs/${res.data.id}`);
      }
    } catch (err: any) {
      console.warn(err);
      setFormError(err.response?.data?.error || "Failed to commit commercial enquiry to database.");
    } finally {
      setSaving(false);
    }
  };

  const filteredClients = clients.filter((c) => {
    if (clientTypeFilter === "ALL") return true;
    if (clientTypeFilter === "VENDOR") return isVendorPartnerType(c.type) || c.type === "BOTH";
    return isClientEntityType(c.type);
  });

  const rfqFormSteps: WorkflowStep[] = [
    { 
      id: "intake", 
      stepNumber: 1, 
      label: "Enquiry Intake & Registration", 
      title: "Enquiry Intake & Registration",
      subtitle: isEdit ? "Update enquiry parameters" : "Log inbound client request", 
      description: isEdit ? "Update enquiry parameters" : "Log inbound client request", 
      state: "current",
      href: "#" 
    },
    { 
      id: "screening", 
      stepNumber: 2, 
      label: "Screening & Qualification", 
      title: "Screening & Qualification",
      subtitle: "Technical screening & feasibility", 
      description: "Technical screening & feasibility", 
      state: isEdit ? "completed" : "upcoming",
      href: "/rfqs" 
    },
    { 
      id: "assignment", 
      stepNumber: 3, 
      label: "Estimator Assignment", 
      title: "Estimator Assignment",
      subtitle: "Technical lead & estimator allocation", 
      description: "Technical lead & estimator allocation", 
      state: "upcoming",
      href: "/rfqs" 
    },
    { 
      id: "sourcing", 
      stepNumber: 4, 
      label: "Sourcing & Vendor Pricing", 
      title: "Sourcing & Vendor Pricing",
      subtitle: "Fleet, labor & supplier quotes", 
      description: "Fleet, labor & supplier quotes", 
      state: "upcoming",
      href: "/rfqs" 
    },
    { 
      id: "costing", 
      stepNumber: 5, 
      label: "Costing & Quotation BoQ", 
      title: "Costing & Quotation BoQ",
      subtitle: "Financial margin & quote sheet", 
      description: "Financial margin & quote sheet", 
      state: "upcoming",
      href: "/transactions" 
    },
    { 
      id: "proposal", 
      stepNumber: 6, 
      label: "Proposal Handover", 
      title: "Proposal Handover",
      subtitle: "Client matrix & formal bid release", 
      description: "Client matrix & formal bid release", 
      state: "upcoming",
      href: "/proposals" 
    },
  ];

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Loading enquiry form & client registry...
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={formError} />

      {/* Top Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "Sales & CRM", href: "/rfqs" },
            { label: "Enquiries & RFQs", href: "/rfqs" },
            { label: isEdit ? "Edit Commercial Enquiry" : "Log New Commercial Enquiry" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Edit Commercial Enquiry" : "Log New Commercial Enquiry"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Intake client tender scope, assign logistics directives, and initialize the estimation workflow.
              </p>
            </div>
          </div>
        </div>

        <Link 
          to="/rfqs" 
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-brand-border bg-white text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-50 transition-colors self-start sm:self-auto shrink-0"
        >
          <ArrowLeft size={14} /> Back to Enquiries
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Macro Stage 2 • Enquiries & Sourcing Pipeline
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Step 1 of 6: Intake Protocol
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Mandatory for Estimation Handover
          </span>
        </div>
        <WorkflowStepper steps={rfqFormSteps} />
      </div>

      {/* 3-Section Full-Width Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        
        {/* SECTION 1: Enquiry Identification */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <FileText size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                1. Enquiry Identification & Classification
              </h3>
              <p className="text-xs text-slate-500">Tender title, inbound/outbound scope, and submission urgency.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Project / Inquiry Title *
              </label>
              <input 
                type="text" 
                name="title"
                required
                placeholder="e.g. Turnaround Heavy Fleet & Crane Logistics Package"
                value={formData.title}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label htmlFor="enquiryCategory" className="block text-xs font-medium text-slate-600 mb-1.5">Enquiry Type *</label>
              <select id="enquiryCategory" name="enquiryCategory" required value={formData.enquiryCategory} onChange={handleChange} className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all">
                <option value="">Select enquiry type</option>
                {ENQUIRY_CATEGORIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            {formData.enquiryCategory === 'PROJECT' && <div>
              <label htmlFor="projectDiscipline" className="block text-xs font-medium text-slate-600 mb-1.5">Project Discipline *</label>
              <select id="projectDiscipline" name="projectDiscipline" required value={formData.projectDiscipline} onChange={handleChange} className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all">
                <option value="">Select project discipline</option>
                {PROJECT_DISCIPLINES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Source Direction *
              </label>
              <select
                name="type"
                value={formData.type}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="INBOUND">Inbound (From Client)</option>
                <option value="OUTBOUND">Outbound (To Supplier / Vendor)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Submission Priority
              </label>
              <select
                name="priority"
                value={formData.priority}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="Normal">Normal Priority</option>
                <option value="High">High Priority</option>
                <option value="Critical">Critical (Immediate)</option>
                <option value="Low">Low Priority</option>
              </select>
            </div>
          </div>
        </div>

        {/* SECTION 2: Client & Worksite Location */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-brand-blue shrink-0">
              <MapPin size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                2. Client Partner & Worksite Location
              </h3>
              <p className="text-xs text-slate-500">Link to corporate partner dossier and operational industrial city.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-slate-600">
                  Select Corporate Partner *
                </label>
                <div className="flex items-center gap-1">
                  {(["CLIENT", "VENDOR", "ALL"] as const).map(tab => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setClientTypeFilter(tab)}
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                        clientTypeFilter === tab ? "bg-brand-purple text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
              <select
                name="clientId"
                required
                value={formData.clientId}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="">— Choose Registered Corporate Partner —</option>
                {filteredClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code}) • {formatClientTypeLabel(c.type, c.country)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Target Submission Deadline
              </label>
              <input 
                type="date" 
                name="submissionDeadline"
                value={formData.submissionDeadline}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>
          </div>
        </div>

        {/* SECTION 3: Technical Scope & Sourcing Directives */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
              <Truck size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                3. Technical Scope & Sourcing Directives
              </h3>
              <p className="text-xs text-slate-500">Detailed specifications, manpower requirements, and specialized equipment.</p>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Scope of Work & Technical Description
              </label>
              <textarea 
                name="description"
                rows={4}
                placeholder="Detail client specifications, duration, shifts, site clearance constraints, and milestone expectations..."
                value={formData.description}
                onChange={handleChange}
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label htmlFor="requestedScope" className="block text-xs font-medium text-slate-600 mb-1.5">Extended Technical Scope</label>
              <textarea id="requestedScope" name="requestedScope" rows={5} value={formData.requestedScope} onChange={handleChange}
                placeholder="Enter worksite, contact, quantities, manpower or equipment requirements as applicable."
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all" />
            </div>
            <div>
              <label htmlFor="enquiryNotes" className="block text-xs font-medium text-slate-600 mb-1.5">Notes</label>
              <textarea id="enquiryNotes" name="notes" rows={3} value={formData.notes} onChange={handleChange}
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all" />
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
          <Link to="/rfqs">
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
            disabled={loading || !initialized}
            icon={Save}
          >
            {isEdit ? "Update Commercial Enquiry" : "Commit & Initialize Enquiry"}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
