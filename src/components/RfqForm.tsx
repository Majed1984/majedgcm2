import { ENQUIRY_CATEGORIES, PROJECT_DISCIPLINES, classificationError } from "../lib/enquiryClassification";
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
  const [formError, setFormError] = useState<string | null>(null);

  // Client filtering
  const [clientTypeFilter, setClientTypeFilter] = useState<"ALL" | "CLIENT" | "VENDOR">("CLIENT");

  // Form State
  const [formData, setFormData] = useState({
    title: "",
    clientId: initialClientId,
    type: "INBOUND",
    enquiryCategory: "",
    projectDiscipline: "",
    priority: "Normal",
    status: "Pending Review",
    // Worksite & Location details
    worksiteCity: "Riyadh",
    contactPerson: "",
    submissionDeadline: "",
    // Scope & Logistics
    description: "",
    tradeHeadcount: "10 Skilled Technicians",
    machineryRequirements: "Mobile Cranes & Flatbed Transporters",
    notes: ""
  });

  useEffect(() => {
    Promise.all([
      axios.get("/api/clients"),
      (isEdit && id) ? axios.get(`/api/rfqs/${id}`) : Promise.resolve(null)
    ]).then(([clientsRes, rfqRes]) => {
      const clientList = Array.isArray(clientsRes.data) ? clientsRes.data : [];
      setClients(clientList);

      if (rfqRes && rfqRes.data) {
        const data = rfqRes.data;
        setFormData({
          title: data.title || "",
          clientId: data.clientId || "",
          type: data.type || "INBOUND",
          enquiryCategory: data.enquiryCategory || "",
          projectDiscipline: data.projectDiscipline || "",
          priority: data.priority || "Normal",
          status: data.status || "Pending Review",
          worksiteCity: "Riyadh",
          contactPerson: "",
          submissionDeadline: data.submissionDeadline ? data.submissionDeadline.split("T")[0] : "",
          description: data.description || "",
          tradeHeadcount: "10 Skilled Technicians",
          machineryRequirements: "Mobile Cranes & Flatbed Transporters",
          notes: data.notes || ""
        });
        const cl = clientList.find(c => c.id === data.clientId);
        if (cl && cl.type) {
          setClientTypeFilter(cl.type === "VENDOR" ? "VENDOR" : "CLIENT");
        }
      } else if (initialClientId) {
        const cl = clientList.find(c => c.id === initialClientId);
        if (cl && cl.type) {
          setClientTypeFilter(cl.type === "VENDOR" ? "VENDOR" : "CLIENT");
        }
      }
      setLoading(false);
    }).catch((err) => {
      console.warn(err);
      setFormError("Failed to initialize commercial enquiry form.");
      setLoading(false);
    });
  }, [isEdit, id, initialClientId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value, ...(e.target.name === "enquiryCategory" && e.target.value !== "PROJECT" ? { projectDiscipline: "" } : {}) });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.clientId) {
      setFormError("Project Title and Client Partner selection are required.");
      return;
    }

    const issue = classificationError(formData.enquiryCategory || null, formData.projectDiscipline || null);
    if (!formData.enquiryCategory || issue) { setFormError(issue || "Select an enquiry type."); return; }
    setSaving(true);
    setFormError(null);

    try {
      // Compose extended requirements into requestedScope or description
      const extendedScope = `Worksite: ${formData.worksiteCity}\nContact Person: ${formData.contactPerson || "Primary Contact"}\nTrade Headcount: ${formData.tradeHeadcount}\nMachinery: ${formData.machineryRequirements}`;

      const payload: any = {
        title: formData.title.trim(),
        clientId: formData.clientId,
        type: formData.type,
        enquiryCategory: formData.enquiryCategory,
        projectDiscipline: formData.enquiryCategory === "PROJECT" ? formData.projectDiscipline : null,
        priority: formData.priority,
        status: formData.status,
        description: formData.description.trim(),
        requestedScope: extendedScope,
        notes: formData.notes?.trim() || undefined
      };

      if (formData.submissionDeadline) {
        payload.submissionDeadline = new Date(formData.submissionDeadline).toISOString();
      }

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
    return c.type === clientTypeFilter;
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[
            { label: "Sales & CRM", href: "/rfqs" },
            { label: "Enquiries & RFQs", href: "/rfqs" },
            { label: isEdit ? "Edit Commercial Enquiry" : "Log New Commercial Enquiry" }
          ]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <FileText className="text-brand-purple" size={26} />
            {isEdit ? "Edit Commercial Enquiry" : "Log New Commercial Enquiry"}
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Intake client tender scope, assign logistics directives, and initialize the estimation workflow.
          </p>
        </div>

        <Link 
          to="/rfqs" 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Enquiries
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Macro Stage 2 • Enquiries & Sourcing Pipeline
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Step 1 of 6: Intake Protocol
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Mandatory for Estimation Handover
          </span>
        </div>
        <WorkflowStepper steps={rfqFormSteps} />
      </div>

      {/* 3-Section Full-Width Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        
        {/* SECTION 1: Enquiry Identification */}
        <div className="bg-white rounded-2xl border border-brand-border p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple">
              <FileText size={16} />
            </div>
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary">
                1. Enquiry Identification & Classification
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">Tender title, inbound/outbound scope, and submission urgency.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Project / Inquiry Title *
              </label>
              <input 
                type="text" 
                name="title"
                required
                placeholder="e.g. Turnaround Heavy Fleet & Crane Logistics Package"
                value={formData.title}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="enquiryCategory" className="block text-sm font-semibold text-slate-600 mb-1.5">Enquiry Type *</label>
              <select id="enquiryCategory" name="enquiryCategory" required value={formData.enquiryCategory} onChange={handleChange} className="w-full p-3 border border-slate-200 rounded-xl text-sm">
                <option value="">Select enquiry type</option>
                {ENQUIRY_CATEGORIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            {formData.enquiryCategory === 'PROJECT' && <div>
              <label htmlFor="projectDiscipline" className="block text-sm font-semibold text-slate-600 mb-1.5">Project Discipline *</label>
              <select id="projectDiscipline" name="projectDiscipline" required value={formData.projectDiscipline} onChange={handleChange} className="w-full p-3 border border-slate-200 rounded-xl text-sm">
                <option value="">Select project discipline</option>
                {PROJECT_DISCIPLINES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Source Direction *
              </label>
              <select
                name="type"
                value={formData.type}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              >
                <option value="INBOUND">Inbound (From Client)</option>
                <option value="OUTBOUND">Outbound (To Supplier / Vendor)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Submission Priority
              </label>
              <select
                name="priority"
                value={formData.priority}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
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
        <div className="bg-white rounded-2xl border border-brand-border p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-brand-blue">
              <MapPin size={16} />
            </div>
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary">
                2. Client Partner & Worksite Location
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">Link to corporate partner dossier and operational industrial city.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-bold text-slate-600">
                  Select Corporate Partner *
                </label>
                <div className="flex items-center gap-1">
                  {(["CLIENT", "VENDOR", "ALL"] as const).map(tab => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setClientTypeFilter(tab)}
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded cursor-pointer ${
                        clientTypeFilter === tab ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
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
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              >
                <option value="">— Choose Registered Corporate Partner —</option>
                {filteredClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code}) • {c.type}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Worksite Industrial City
              </label>
              <select
                name="worksiteCity"
                value={formData.worksiteCity}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              >
                <option value="Yanbu Industrial City">Yanbu Industrial City (مدينة ينبع الصناعية)</option>
                <option value="Jubail Industrial City">Jubail Industrial City (مدينة الجبيل الصناعية)</option>
                <option value="Jeddah">Jeddah Port & Petrochemical (جدة)</option>
                <option value="Riyadh">Riyadh Metro / Central Hub (الرياض)</option>
                <option value="Neom">NEOM / Tabuk Construction (نيوم)</option>
                <option value="Ras Al Khair">Ras Al Khair Industrial (رأس الخير)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Target Submission Deadline
              </label>
              <input 
                type="date" 
                name="submissionDeadline"
                value={formData.submissionDeadline}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold font-mono focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* SECTION 3: Technical Scope & Sourcing Directives */}
        <div className="bg-white rounded-2xl border border-brand-border p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
              <Truck size={16} />
            </div>
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary">
                3. Technical Scope & Sourcing Directives
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">Detailed specifications, manpower requirements, and specialized equipment.</p>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                Scope of Work & Technical Description
              </label>
              <textarea 
                name="description"
                rows={4}
                placeholder="Detail client specifications, duration, shifts, site clearance constraints, and milestone expectations..."
                value={formData.description}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Required Trade Headcounts
                </label>
                <input 
                  type="text" 
                  name="tradeHeadcount"
                  placeholder="e.g. 5 Certified Riggers, 2 Crane Operators, 1 Safety Officer"
                  value={formData.tradeHeadcount}
                  onChange={handleChange}
                  className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Machinery & Fleet Requirements
                </label>
                <input 
                  type="text" 
                  name="machineryRequirements"
                  placeholder="e.g. 100-Ton All Terrain Mobile Crane, 2 Lowbed Trailers"
                  value={formData.machineryRequirements}
                  onChange={handleChange}
                  className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
          <Link to="/rfqs">
            <button
              type="button"
              className="px-5 py-2.5 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
          </Link>

          <ActionButton 
            type="submit" 
            variant="primary" 
            loading={saving}
            icon={Save}
          >
            {isEdit ? "Update Commercial Enquiry" : "Commit & Initialize Enquiry"}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
