import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { loadProjectOptions } from "../../lib/projectOptions";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { 
  ArrowLeft, 
  Save, 
  Plus, 
  Trash2, 
  Calendar, 
  FileText, 
  Building2, 
  MapPin, 
  Clock, 
  DollarSign, 
  Briefcase,
  Layers,
  ShieldAlert
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { isMaskedValue } from "../../lib/manpower-money";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep, 
  FormError, 
  ActionButton 
} from "../SharedComponents";

interface LineItem {
  id?: string;
  trade: string;
  required_quantity: number;
  client_regular_rate: string;
  client_overtime_rate: string;
  start_date: string;
}

const COMMON_TRADES = [
  "Certified Rigger (Level 1/2/3)",
  "Pipefitter",
  "Welder 6G (TIG/ARC)",
  "Industrial Electrician",
  "Scaffolder (TUV Certified)",
  "Structural Fabricator",
  "Mechanical Millwright",
  "Instrument Technician",
  "Safety Officer (NEBOSH/OSHA)",
  "General Civil Helper"
];

const INDUSTRIAL_CITIES = [
  "Yanbu Industrial City",
  "Jubail Industrial City",
  "Ras Al-Khair Industrial City",
  "Jazan Economic City",
  "Riyadh Industrial Zone (2nd / 3rd)",
  "Jeddah Industrial City (1st / 2nd)",
  "Dammam Industrial Area",
  "NEOM / OXAGON Site",
  "Red Sea Project Site"
];

export default function RequirementForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [clients, setClients] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    client_id: "",
    contract_id: "",
    project_id: "",
    request_title: "",
    request_description: "",
    site_location: INDUSTRIAL_CITIES[0],
    site_zone: "",
    required_start_date: new Date().toISOString().split("T")[0],
    expected_end_date: "",
    shift_type: "DAY",
    standard_hours_per_day: "8.0",
    standard_days_per_week: "6",
    priority: "NORMAL",
    status: "DRAFT",
    notes: "",
  });

  const [lines, setLines] = useState<LineItem[]>([
    { 
      trade: "Certified Rigger (Level 1/2/3)", 
      required_quantity: 5, 
      client_regular_rate: "45.00", 
      client_overtime_rate: "67.50", 
      start_date: new Date().toISOString().split("T")[0] 
    },
    { 
      trade: "Pipefitter", 
      required_quantity: 10, 
      client_regular_rate: "40.00", 
      client_overtime_rate: "60.00", 
      start_date: new Date().toISOString().split("T")[0] 
    }
  ]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const activeRole = sessionRoleValue();

  const requirementWorkflowSteps: WorkflowStep[] = [
    { id: "intake", stepNumber: 1, label: "Requisition Intake", title: "Requisition Intake", subtitle: "Formulation & Scope", href: "#", state: "current" },
    { id: "approval", stepNumber: 2, label: "Commercial Review", title: "Commercial Review", subtitle: "Rate verification", href: "#", state: "upcoming" },
    { id: "matching", stepNumber: 3, label: "Worker Matching", title: "Worker Matching", subtitle: "Pool allocation", href: "#", state: "upcoming" },
    { id: "mobilization", stepNumber: 4, label: "Mobilization & Passes", title: "Mobilization & Passes", subtitle: "Site gate clearance", href: "#", state: "upcoming" },
    { id: "muster", stepNumber: 5, label: "Attendance & Shifts", title: "Attendance & Shifts", subtitle: "Daily tracking", href: "#", state: "upcoming" },
    { id: "billing", stepNumber: 6, label: "Payroll & Billing", title: "Payroll & Billing", subtitle: "WPS & ZATCA clearance", href: "#", state: "upcoming" }
  ];

  useEffect(() => {
    const fetchMetadata = (url: string) => {
      return apiFetch(url, { headers: { "x-user-role": activeRole } })
        .then((res) => {
          if (!res.ok) return [];
          return res.json().catch(() => []);
        })
        .catch(() => []);
    };

    Promise.all([
      fetchMetadata("/api/clients?pageSize=500"),
      fetchMetadata("/api/contracts?pageSize=500"),
      loadProjectOptions().then(res=>res.data),
    ])
      .then(([clientsData, contractsData, projectsData]) => {
        const clientsArr = Array.isArray(clientsData) ? clientsData : (clientsData?.items || []);
        const contractsArr = Array.isArray(contractsData) ? contractsData : (contractsData?.items || []);
        const projectsArr = Array.isArray(projectsData) ? projectsData : (projectsData?.items || []);

        setClients(clientsArr);
        setContracts(contractsArr);
        setProjects(projectsArr);

        if (!isEdit) {
          const params = new URLSearchParams(window.location.search);
          const queryContractId = params.get("contractId");
          const queryProjectId = params.get("projectId");
          const targetProject = queryProjectId ? projectsArr.find((p: any) => p.id === queryProjectId) : null;
          const targetContract = queryContractId
            ? contractsArr.find((c: any) => c.id === queryContractId)
            : targetProject?.contractId
            ? contractsArr.find((c: any) => c.id === targetProject.contractId)
            : null;

          if (targetProject) {
            setFormData((prev) => ({
              ...prev,
              project_id: targetProject.id,
              contract_id: targetContract?.id || targetProject.contractId || contractsArr.find((c: any) => c.clientId === targetProject.clientId)?.id || "",
              client_id: targetProject.clientId || targetContract?.clientId || (clientsArr[0]?.id || ""),
              site_location: targetProject.location || targetProject.site || prev.site_location,
              request_title: `Manpower Allocation for ${targetProject.title || targetProject.code}`
            }));
          } else if (targetContract) {
            setFormData((prev) => ({
              ...prev,
              contract_id: targetContract.id,
              client_id: targetContract.clientId || (clientsArr[0]?.id || ""),
              project_id: projectsArr.find((p: any) => p.contractId === targetContract.id || p.clientId === targetContract.clientId)?.id || "",
              request_title: `Manpower Allocation for ${targetContract.title || targetContract.code}`
            }));
          } else if (clientsArr.length > 0) {
            setFormData((prev) => ({
              ...prev,
              client_id: clientsArr[0].id,
              contract_id: contractsArr.find((c: any) => c.clientId === clientsArr[0].id)?.id || "",
              project_id: projectsArr.find((p: any) => p.clientId === clientsArr[0].id)?.id || "",
            }));
          }
        }
        setLoading(false);
      });

    if (isEdit) {
      apiFetch(`/api/manpower/requirements/${id}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((data) => {
          const formatDate = (dStr: string) => (dStr ? dStr.split("T")[0] : "");
          setFormData({
            client_id: data.client_id || "",
            contract_id: data.contract_id || "",
            project_id: data.project_id || "",
            request_title: data.request_title || "",
            request_description: data.request_description || "",
            site_location: data.site_location || INDUSTRIAL_CITIES[0],
            site_zone: data.site_zone || "",
            required_start_date: formatDate(data.required_start_date),
            expected_end_date: formatDate(data.expected_end_date),
            shift_type: data.shift_type || "DAY",
            standard_hours_per_day: String(data.standard_hours_per_day || "8.0"),
            standard_days_per_week: String(data.standard_days_per_week || "6"),
            priority: data.priority || "NORMAL",
            status: data.status || "DRAFT",
            notes: data.notes || "",
          });
          if (data.lines && data.lines.length > 0) {
            setLines(
              data.lines.map((l: any) => ({
                id: l.id,
                trade: l.trade || COMMON_TRADES[0],
                required_quantity: l.required_quantity || 1,
                client_regular_rate: String(l.client_regular_rate || 0),
                client_overtime_rate: String(l.client_overtime_rate || 0),
                start_date: formatDate(l.start_date),
              }))
            );
          }
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
  }, [id, isEdit]);

  const handleClientChange = (clientId: string) => {
    const matchingContract = contracts.find((c: any) => c.clientId === clientId);
    const matchingProject = projects.find((p: any) => p.clientId === clientId);
    setFormData((prev) => ({
      ...prev,
      client_id: clientId,
      contract_id: matchingContract ? matchingContract.id : "",
      project_id: matchingProject ? matchingProject.id : "",
    }));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleAddLine = () => {
    setLines([
      ...lines,
      {
        trade: COMMON_TRADES[2],
        required_quantity: 5,
        client_regular_rate: "45.00",
        client_overtime_rate: "67.50",
        start_date: formData.required_start_date,
      },
    ]);
  };

  const handleRemoveLine = (idx: number) => {
    if (lines.length > 1) {
      setLines(lines.filter((_, i) => i !== idx));
    }
  };

  const handleLineChange = (idx: number, field: keyof LineItem, val: any) => {
    const updated = [...lines];
    updated[idx] = { ...updated[idx], [field]: val };
    setLines(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.request_title.trim()) {
      setFormError("Requisition title is required.");
      return;
    }
    if (!formData.client_id) {
      setFormError("Please select a client entity.");
      return;
    }

    setSaving(true);
    const payload = {
      ...formData,
      lines: lines.map((l) => {
        const lineObj: Record<string, any> = {
          ...l,
          required_headcount: Number(l.required_quantity) || 1,
          start_date: l.start_date || formData.required_start_date,
        };
        if (isMaskedValue(l.client_regular_rate)) {
          delete lineObj.client_regular_rate;
        } else {
          lineObj.client_regular_rate = parseFloat(l.client_regular_rate) || 0;
        }
        if (isMaskedValue(l.client_overtime_rate)) {
          delete lineObj.client_overtime_rate;
        } else {
          lineObj.client_overtime_rate = parseFloat(l.client_overtime_rate) || 0;
        }
        return lineObj;
      }),
    };

    const method = isEdit ? "PUT" : "POST";
    const url = isEdit ? `/api/manpower/requirements/${id}` : "/api/manpower/requirements";

    try {
      const res = await apiFetch(url, {
        method,
        headers: { 
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to save requirement");
      }

      const saved = await res.json();
      navigate(`/manpower/requirements/${saved.id || id}`);
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to save requirement dossier.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none transition-all";

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <span className="text-slate-500 font-bold text-xs">Loading Requisition Form...</span>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="border-b border-brand-border pb-5">
        <PageBreadcrumb
          items={[
            { label: "Logistics & Resources" },
            { label: "Manpower Requirements", href: "/manpower/requirements" },
            { label: isEdit ? "Edit Requisition" : "New Demand Requisition" },
          ]}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-2">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-brand-text-primary flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <FileText size={22} />
              </div>
              <span>{isEdit ? "Edit Requisition Dossier" : "Formulate Manpower Demand Requisition"}</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Specify trade skills, billable rates in SAR, deployment location, and working shift parameters
            </p>
          </div>
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/requirements/${id}` : "/manpower/requirements")}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* 6-step Lifecycle Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Demand Fulfilment Pipeline</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              KSA Labor Deployment Stage 1
            </span>
          </div>
        </div>
        <WorkflowStepper steps={requirementWorkflowSteps} />
      </div>

      <FormError message={formError} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Requisition Authority & Client Scope */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Building2 size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              1. Requisition Authority & Client Scope
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Requisition Title / Engagement Scope <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="request_title"
                required
                placeholder="e.g. Petro Rabigh Turnaround - Mechanical Crew Demand"
                value={formData.request_title}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Submission Priority Level <span className="text-rose-500">*</span>
              </label>
              <select
                name="priority"
                value={formData.priority}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="NORMAL">Normal Delivery</option>
                <option value="HIGH">High Priority</option>
                <option value="CRITICAL">Critical / Turnaround Urgent</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Client Entity Partner <span className="text-rose-500">*</span>
              </label>
              <select
                name="client_id"
                required
                value={formData.client_id}
                onChange={(e) => handleClientChange(e.target.value)}
                className={inputClass}
              >
                <option value="">-- Select Client --</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Linked Commercial Contract <span className="text-rose-500">*</span>
              </label>
              <select
                name="contract_id"
                required
                value={formData.contract_id}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="">-- Select Commercial Contract --</option>
                {contracts
                  .filter((c) => !formData.client_id || c.clientId === formData.client_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.code} - {c.title}</option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Linked Operating Project
              </label>
              <select
                name="project_id"
                value={formData.project_id}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="">-- Optional Project Linkage --</option>
                {projects
                  .filter((p) => !formData.client_id || p.clientId === formData.client_id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.code} - {p.title}</option>
                  ))}
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Worksite Location & Shift Parameters */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <MapPin size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              2. Worksite Location & Shift Parameters
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Industrial Region / City <span className="text-rose-500">*</span>
              </label>
              <select
                name="site_location"
                value={formData.site_location}
                onChange={handleChange}
                className={inputClass}
              >
                {INDUSTRIAL_CITIES.map((city) => (
                  <option key={city} value={city}>{city}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Specific Worksite / Plot Zone
              </label>
              <input
                type="text"
                name="site_zone"
                placeholder="e.g. Area 4 - Ethylene Plant Gate 3"
                value={formData.site_zone}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Operating Shift Type
              </label>
              <select
                name="shift_type"
                value={formData.shift_type}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="DAY">Day Shift (Standard)</option>
                <option value="NIGHT">Night Shift</option>
                <option value="ROTATIONAL">Rotational 24/7</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Standard Working Schedule
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  name="standard_hours_per_day"
                  value={formData.standard_hours_per_day}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="8.0">8.0 hrs/day</option>
                  <option value="10.0">10.0 hrs/day</option>
                  <option value="12.0">12.0 hrs/day</option>
                </select>
                <select
                  name="standard_days_per_week"
                  value={formData.standard_days_per_week}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="6">6 days/wk</option>
                  <option value="5">5 days/wk</option>
                  <option value="7">7 days/wk</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Required Mobilization Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                name="required_start_date"
                required
                value={formData.required_start_date}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Expected Demobilization Date
              </label>
              <input
                type="date"
                name="expected_end_date"
                value={formData.expected_end_date}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Safety & Gate Pass Requirements
              </label>
              <input
                type="text"
                name="notes"
                placeholder="e.g. Aramco Safety Induction & HCIS Gate Pass required"
                value={formData.notes}
                onChange={handleChange}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Section 3: Trade Demands & Billable Rate Matrix */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Layers size={16} className="text-brand-purple" />
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
                3. Trade Demands & Billable Rate Matrix (SAR)
              </h2>
            </div>
            <button
              type="button"
              onClick={handleAddLine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-100 rounded-lg font-bold text-xs transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>Add Trade Line</span>
            </button>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => (
              <div key={idx} className="p-4 bg-slate-50/70 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-purple">
                    Trade Position #{idx + 1}
                  </span>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(idx)}
                      className="text-slate-400 hover:text-rose-600 transition-colors p-1"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Certified Trade Skill
                    </label>
                    <input
                      type="text"
                      list={`trades-list-${idx}`}
                      value={line.trade}
                      onChange={(e) => handleLineChange(idx, "trade", e.target.value)}
                      placeholder="Select or enter trade..."
                      className={inputClass}
                    />
                    <datalist id={`trades-list-${idx}`}>
                      {COMMON_TRADES.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Required Headcount
                    </label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={line.required_quantity}
                      onChange={(e) => handleLineChange(idx, "required_quantity", parseInt(e.target.value) || 1)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Billing Regular Rate (SAR/hr)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={line.client_regular_rate}
                      onChange={(e) => handleLineChange(idx, "client_regular_rate", e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Overtime Rate (SAR/hr)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={line.client_overtime_rate}
                      onChange={(e) => handleLineChange(idx, "client_overtime_rate", e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <ActionButton
            type="button"
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/requirements/${id}` : "/manpower/requirements")}
          >
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            icon={Save}
            variant="primary"
            loading={saving}
          >
            {saving ? "Saving Requisition..." : (isEdit ? "Update Requisition Dossier" : "Register Demand Requisition")}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
