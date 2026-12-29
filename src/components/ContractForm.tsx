import { hasPermission } from "../lib/erp-engines";
import { useSessionRole } from "../lib/roleContext";
import { isClientEntityType, isVendorPartnerType } from "../lib/clientTypes";
import React, { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { 
  Briefcase, 
  ArrowLeft, 
  Save, 
  Building2, 
  Calendar, 
  DollarSign, 
  FileText, 
  Layers,
  AlertCircle,
  HelpCircle,
  CheckCircle2
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep,
  ActionButton, 
  FormError 
} from "./SharedComponents";

export default function ContractForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [originalStatus, setOriginalStatus] = useState("");
  const canApprove = hasPermission(useSessionRole(), "contracts", "approve");
  const termsLocked = isEdit && (!canApprove || !["DRAFT", "REJECTED"].includes(originalStatus));

  const [clients, setClients] = useState<any[]>([]);
  const [clientTypeFilter, setClientTypeFilter] = useState("CLIENT");
  const [formData, setFormData] = useState({
    title: "",
    value: 0,
    clientId: "",
    type: "Project",
    status: "DRAFT",
    startDate: "",
    endDate: "",
    description: ""
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios.get("/api/clients").then((res) => {
      setClients(Array.isArray(res.data) ? res.data : []);
      if (isEdit && id) {
        axios.get(`/api/contracts/${id}`).then((cRes) => {
          setOriginalStatus(cRes.data.status);
          setFormData({
            title: cRes.data.title || "",
            value: cRes.data.value || 0,
            clientId: cRes.data.clientId || "",
            type: cRes.data.type || "Project",
            status: cRes.data.status || "DRAFT",
            startDate: cRes.data.startDate ? String(cRes.data.startDate).slice(0, 10) : "",
            endDate: cRes.data.endDate ? String(cRes.data.endDate).slice(0, 10) : "",
            description: cRes.data.description || ""
          });
          const client = (Array.isArray(res.data) ? res.data : []).find((c: any) => c.id === cRes.data.clientId);
          if (client) {
            setClientTypeFilter(isVendorPartnerType(client.type) ? "VENDOR" : "CLIENT");
          }
          setLoading(false);
        }).catch((err) => {
          console.error(err);
          setFormError("Failed to fetch contract record.");
          setLoading(false);
        });
      } else {
        setLoading(false);
      }
    }).catch((err) => {
      console.error(err);
      setLoading(false);
    });
  }, [isEdit, id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.clientId) {
      setFormError("Please select a valid client or vendor partner.");
      return;
    }

    if (!formData.title.trim()) {
      setFormError("Please enter a valid contract title.");
      return;
    }

    if (formData.value < 0) {
      setFormError("Contract value must be a non-negative number.");
      return;
    }

    setSaving(true);
    try {
      if (isEdit) {
        await axios.put(`/api/contracts/${id}`, formData);
        navigate(`/contracts/${id}`);
      } else {
        const res = await axios.post("/api/contracts", formData);
        navigate(`/contracts/${res.data.id}`);
      }
    } catch (e: any) {
      console.warn(e);
      setFormError(e.response?.data?.error || "Failed to save contract record. Please verify fields.");
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: name === "value" ? parseFloat(value) || 0 : value
    }));
  };

  const steps: WorkflowStep[] = [
    {
      id: "draft",
      stepNumber: 1,
      label: "Contract Drafting & Terms",
      subtitle: isEdit ? "Update Master Terms" : "New Contract Terms",
      href: isEdit ? `/contracts/${id}/edit` : "/contracts/new",
      state: "current"
    },
    {
      id: "review",
      stepNumber: 2,
      label: "Legal & Exec Approval",
      subtitle: "Compliance Sign-off",
      href: isEdit ? `/contracts/${id}/approval` : "#",
      state: "upcoming"
    },
    {
      id: "activate",
      stepNumber: 3,
      label: "Contract Activation",
      subtitle: "Bilateral Execution",
      href: isEdit ? `/contracts/${id}/activate` : "#",
      state: "upcoming"
    },
    {
      id: "routing",
      stepNumber: 4,
      label: "Scope Routing",
      subtitle: "Division Allocation",
      href: isEdit ? `/contracts/${id}/scope-routing` : "#",
      state: "upcoming"
    },
    {
      id: "projects",
      stepNumber: 5,
      label: "Project Handover",
      subtitle: "Milestone Execution",
      href: "#",
      state: "upcoming"
    }
  ];

  if (loading) {
    return (
      <div className="w-full py-16 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Loading contract configuration...</p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Commercial & Contracts" },
              { label: "Contracts & Scope", href: "/contracts" },
              { label: isEdit ? "Edit Contract Terms" : "New Contract Master" }
            ]}
          />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Briefcase size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                {isEdit ? "Edit Contract Master" : "Draft New Contract Master"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Draft and execute corporate master service agreements, commercial scopes, and SLA terms
              </p>
            </div>
          </div>
        </div>

        <Link
          to={isEdit ? `/contracts/${id}` : "/contracts"}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-brand-border text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-50 transition-colors shrink-0 self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Cancel & Return
        </Link>
      </div>

      {/* Persistent Workflow Stepper */}
      <WorkflowStepper
        steps={steps}
        title="Contract Execution Lifecycle / دورة حياة العقد التنفيذي"
      />

      {/* Best Practice Callout */}
      {!isEdit && (
        <div className="p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl flex items-start gap-3">
          <HelpCircle className="text-brand-purple shrink-0 mt-0.5" size={18} />
          <div className="text-xs space-y-1">
            <span className="font-semibold text-slate-900 block">Commercial Conversion Guidance</span>
            <p className="text-slate-600 leading-relaxed">
              For proposals won in the Proposals Matrix, using <strong>"Convert to Contract"</strong> is recommended to automatically carry forward full Bill of Quantities (BoQ) items, rate analyses, and client KYC credentials. Use this form for direct or ad-hoc master contracts.
            </p>
          </div>
        </div>
      )}

      {/* Main Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        <FormError message={formError} />

        {/* Card 1: Partner Identification & Classification */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Building2 size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              1. Partner Identification & Legal Authority
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Partner Type */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Partner Type <span className="text-rose-500">*</span>
              </label>
              <select
                disabled={termsLocked} value={clientTypeFilter}
                onChange={(e) => {
                  setClientTypeFilter(e.target.value);
                  setFormData((prev) => ({ ...prev, clientId: "" }));
                }}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              >
                <option value="CLIENT">Client / Employer (عميل رئيسي)</option>
                <option value="VENDOR">Vendor / Subcontractor (مورد / مقاول باطن)</option>
              </select>
            </div>

            {/* Client / Partner Selector */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                {clientTypeFilter === "VENDOR" ? "Vendor Partner" : "Corporate Client"}{" "}
                <span className="text-rose-500">*</span>
              </label>
              <select
                name="clientId"
                required
                disabled={termsLocked} value={formData.clientId}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              >
                <option value="" disabled>
                  Select a {clientTypeFilter === "VENDOR" ? "vendor partner" : "corporate client"}...
                </option>
                {(Array.isArray(clients) ? clients : [])
                  .filter((c) => {
                    const t = c.type || "CLIENT";
                    if (clientTypeFilter === "VENDOR") {
                      return isVendorPartnerType(t) || t === "BOTH";
                    }
                    return isClientEntityType(t);
                  })
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
              </select>
            </div>
          </div>
        </div>

        {/* Card 2: Commercial Terms & Financial Scope */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
              <DollarSign size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Commercial Terms & Financial Scope
            </h2>
          </div>

          <div className="space-y-4">
            {/* Contract Title */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Contract Title & Subject <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="title"
                required
                value={formData.title}
                onChange={handleChange}
                placeholder="e.g. Master Construction & Civil Works Agreement - Phase 1"
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Contract Type */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600">
                  Contract Category <span className="text-rose-500">*</span>
                </label>
                <select
                  name="type"
                  required
                  disabled={termsLocked} value={formData.type}
                  onChange={handleChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
                >
                  <option value="Project">General Project Contract (عقد مشروع شامل)</option>
                  <option value="Manpower">Manpower Supply Agreement (عقد توريد قوى عاملة)</option>
                  <option value="Fleet">Heavy Fleet & Equipment Lease (عقد تأجير معدات)</option>
                  <option value="Supply Material">Procurement & Material Supply (عقد توريد مواد)</option>
                </select>
              </div>

              {/* Contract Value */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600">
                  Total Contract Value (SAR) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs font-semibold pointer-events-none">
                    SAR
                  </span>
                  <input
                    type="number"
                    name="value"
                    required
                    min="0"
                    step="0.01"
                    disabled={termsLocked} value={formData.value}
                    onChange={handleChange}
                    className="w-full h-10 ps-12 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
                  />
                </div>
              </div>
            </div>

            {/* Scope / Description */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">
                Scope Description & Special Conditions
              </label>
              <textarea
                name="description"
                rows={3}
                value={formData.description}
                onChange={handleChange}
                placeholder="Specify general scope, deliverables, payment terms, or milestone stipulations..."
                className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all resize-none"
              />
            </div>
          </div>
        </div>

        {/* Card 3: Execution Timeline & Governance */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 text-brand-blue flex items-center justify-center shrink-0">
              <Calendar size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              3. Execution Timeline & Governance
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Start Date */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">Term Start Date</label>
              <input
                type="date"
                name="startDate"
                value={formData.startDate}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>

            {/* End Date */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">Term End Date</label>
              <input
                type="date"
                name="endDate"
                value={formData.endDate}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>

            {/* Status (if editing) */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600">Contract Lifecycle Status</label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                disabled={!isEdit}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all disabled:opacity-60"
              >
                <option value="DRAFT">Draft</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="APPROVED">Approved</option>
                <option value="ACTIVE">Active</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>
        </div>

        {/* Action Buttons Footer */}
        <div className="pt-2 flex items-center justify-end gap-3">
          <Link
            to={isEdit ? `/contracts/${id}` : "/contracts"}
            className="px-4 py-2 bg-white border border-brand-border text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-50 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-all shadow-xs disabled:opacity-50 cursor-pointer"
          >
            <Save size={15} />
            <span>{saving ? "Saving Contract..." : isEdit ? "Update Contract" : "Save Contract Draft"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
