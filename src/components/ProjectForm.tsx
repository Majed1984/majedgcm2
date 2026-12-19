import {getAuthenticatedUser} from "../lib/authUtils";
import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { 
  ArrowLeft, 
  Save, 
  HardHat, 
  Building2, 
  Briefcase, 
  Calendar, 
  DollarSign, 
  MapPin, 
  User
} from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  FormError,
  ActionButton,
} from "./SharedComponents";
import { shouldMask, hasPermission } from "../lib/erp-engines";

const getRole = () => sessionRoleValue() || "Viewer";

export default function ProjectForm({ isEdit = false, role: propRole }: { isEdit?: boolean; role?: string }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialContractId = searchParams.get("contractId") || "";
  const role = propRole || getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [originalPhase,setOriginalPhase]=useState("");
  const [contracts, setContracts] = useState<any[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [formData, setFormData] = useState({
    title: "",
    contractId: initialContractId,
    clientId: "",
    clientName: "",
    projectManager: "",
    projectManagerId: "",
    billingModel: "LUMP_SUM_IPC",
    site: "",
    location: "",
    priority: "NORMAL",
    status: "DRAFT",
    startDate: "",
    targetEndDate: "",
    contractValue: "" as string | number,
    estimatedCost: "" as string | number,
    description: "",
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const submitLock = useRef(false);

  useEffect(() => {
    const loadContracts = async () => {
      const rows:any[]=[];
      for(let page=1;;page++){
        const {data}=await axios.get("/api/contracts",{params:{page,pageSize:100}});
        if(Array.isArray(data)) return data;
        const batch=data.items||[];
        rows.push(...batch);
        if(rows.length>=data.total || !batch.length || !Number.isInteger(data.total)) return rows;
      }
    };
    const fetchData = async () => {
      setLoading(true);
      try {
        const [contractList, managersRes] = await Promise.all([
          hasPermission(role, "contracts", "view") ? loadContracts() : Promise.resolve([]),
          axios.get("/api/projects/managers"),
        ]);
        setContracts(contractList);
        const available=Array.isArray(managersRes.data) ? managersRes.data : [];
        let me:any={};
        me = getAuthenticatedUser() || {};
        setManagers(!isEdit && role==="Project Manager" ? available.filter((m:any)=>m.id===me.id) : available);

        if (isEdit && id) {
          const projectRes = await axios.get(`/api/projects/${id}`);
          const p = projectRes.data;
          setOriginalPhase(p.status);
          setFormData({
            title: p.title || "",
            contractId: p.contractId || "",
            clientId: p.clientId || "",
            clientName: p.client?.name || "",
            projectManager: p.projectManager || "",
            projectManagerId: p.projectManagerId || "",
            billingModel: p.billingModel || "TIME_AND_MATERIAL",
            site: p.site || "",
            location: p.location || "",
            priority: p.priority || "NORMAL",
            status: p.status || "ACTIVE",
            startDate: p.startDate ? p.startDate.split("T")[0] : "",
            targetEndDate: p.targetEndDate ? p.targetEndDate.split("T")[0] : "",
            contractValue: p.contractValue !== null && p.contractValue !== undefined ? p.contractValue : "",
            estimatedCost: p.estimatedCost !== null && p.estimatedCost !== undefined ? p.estimatedCost : "",
            description: p.description || "",
          });
        } else if (initialContractId) {
          const selected = contractList.find((c: any) => c.id === initialContractId);
          if (selected) {
            const valNum = typeof selected.value === "number" ? selected.value : (parseFloat(selected.value) || 0);
            setFormData(prev => ({
              ...prev,
              contractId: selected.id,
              clientId: selected.clientId || "",
              clientName: selected.client?.name || "",
              title: `Execution: ${selected.title}`,
              contractValue: valNum,
              startDate: selected.startDate ? selected.startDate.split("T")[0] : "",
              targetEndDate: selected.endDate ? selected.endDate.split("T")[0] : "",
            }));
          }
        }
      } catch (err: any) {
        console.error("Error loading project form data:", err);
        setFormError("Failed to load project configuration details.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [isEdit, id, initialContractId, role]);

  const handleContractChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedId = e.target.value;
    const selected = contracts.find(c => c.id === selectedId);
    if (selected) {
      const valNum = typeof selected.value === "number" ? selected.value : (parseFloat(selected.value) || 0);
      setFormData(prev => ({
        ...prev,
        contractId: selected.id,
        clientId: selected.clientId || "",
        clientName: selected.client?.name || "",
        title: prev.title ? prev.title : `Execution: ${selected.title}`,
        contractValue: valNum || prev.contractValue,
        startDate: selected.startDate ? selected.startDate.split("T")[0] : prev.startDate,
        targetEndDate: selected.endDate ? selected.endDate.split("T")[0] : prev.targetEndDate,
      }));
    } else {
      setFormData(prev => ({ ...prev, contractId: selectedId }));
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current) return;
    setFormError(null);

    if (!formData.title.trim()) {
      setFormError("Project Title / Deliverable Name is required.");
      return;
    }

    if (formData.startDate && formData.targetEndDate && formData.startDate > formData.targetEndDate) {
      setFormError("Target finish must be on or after the project start date.");
      return;
    }
    const negativeAmount = (value: string | number) => value !== "" && value !== "Restricted" && Number(value) < 0;
    if (negativeAmount(formData.contractValue)) {
      setFormError("Contract value cannot be negative.");
      return;
    }
    if (negativeAmount(formData.estimatedCost)) {
      setFormError("Estimated cost cannot be negative.");
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      const payload: any = {
        title: formData.title.trim(),
        contractId: formData.contractId || null,
        clientId: formData.clientId || null,
        projectManager: formData.projectManager.trim() || null,
        projectManagerId: formData.projectManagerId || null,
        billingModel: formData.billingModel || "LUMP_SUM_IPC",
        site: formData.site.trim() || null,
        location: formData.location.trim() || null,
        priority: formData.priority,
        status: formData.status,
        startDate: formData.startDate ? formData.startDate : null,
        targetEndDate: formData.targetEndDate ? formData.targetEndDate : null,
        description: formData.description.trim() || null,
      };
      if (formData.contractValue !== "" && formData.contractValue !== "Restricted") {
        const parsedCv = parseFloat(String(formData.contractValue));
        if (!isNaN(parsedCv)) payload.contractValue = parsedCv;
      } else if (!isEdit) {
        payload.contractValue = 0;
      }
      if (formData.estimatedCost !== "" && formData.estimatedCost !== "Restricted") {
        const parsedEst = parseFloat(String(formData.estimatedCost));
        if (!isNaN(parsedEst)) payload.estimatedCost = parsedEst;
      } else if (!isEdit) {
        payload.estimatedCost = 0;
      }

      if (isEdit && id) {
        await axios.put(`/api/projects/${id}`, payload);
        navigate(`/projects/${id}`);
      } else {
        const res = await axios.post("/api/projects", payload);
        navigate(`/projects/${res.data.id}`);
      }
    } catch (err: any) {
      console.error("Error saving project:", err);
      setFormError(err.response?.data?.error || "Failed to save project record.");
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <span className="text-slate-500 font-bold text-xs">Loading Project Form...</span>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Breadcrumb & Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs">
        <PageBreadcrumb
          items={[
            { label: "Operations & Projects" },
            { label: "Projects Control", href: "/projects" },
            { label: isEdit ? "Edit Project" : "New Project" },
          ]}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <HardHat size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Edit project details" : "New project"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {isEdit ? "Manage the team, schedule and project details. Approved budget changes require a baseline revision." : "Start in planning. Define scope and milestones, then submit a baseline for independent approval."}
              </p>
            </div>
          </div>
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/projects/${id}` : "/projects")}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      <FormError message={formError} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Project Authority & Contract Linkage */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Briefcase size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold text-slate-900">
              1. Project Authority & Contract Linkage
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pf-contractId" className="block text-xs font-bold text-slate-700 mb-1">
                Source Commercial Contract
              </label>
              <select
                id="pf-contractId"
                name="contractId"
                value={formData.contractId}
                onChange={handleContractChange}
                disabled={isEdit}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple disabled:opacity-60"
              >
                <option value="">-- Direct Operations (No Contract Link) --</option>
                {contracts.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.code} - {c.title} ({c.client?.name || "Client"})
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-slate-400 mt-1 block">
                Selecting an active contract auto-populates client partner, contract value, and milestones.
              </span>
            </div>

            <div>
              <label htmlFor="pf-clientName" className="block text-xs font-bold text-slate-700 mb-1">
                Linked Client Partner
              </label>
              <div className="relative">
                <Building2 className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="text"
                  id="pf-clientName"
                  readOnly
                  placeholder="Auto-populated from Contract"
                  value={formData.clientName}
                  className="w-full ps-9 pe-3 py-2 bg-slate-100/70 border border-slate-200 rounded-lg text-xs font-medium text-slate-600 focus:outline-none cursor-not-allowed"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="pf-title" className="block text-xs font-bold text-slate-700 mb-1">
                Project Title / Delivery Scope Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                id="pf-title"
                name="title"
                required
                placeholder="e.g., SABIC Yanbu Petrochemical Plant Turnaround - Phase 2"
                value={formData.title}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Worksite Location & Leadership */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <MapPin size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              2. Worksite Location & Project Leadership
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="pf-location" className="block text-xs font-bold text-slate-700 mb-1">
                Industrial Region / City
              </label>
              <input
                type="text"
                id="pf-location"
                name="location"
                placeholder="e.g., Jubail Industrial City / Yanbu / Riyadh"
                value={formData.location}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label htmlFor="pf-site" className="block text-xs font-bold text-slate-700 mb-1">
                Site / Plot / Refinery Area
              </label>
              <input
                type="text"
                id="pf-site"
                name="site"
                placeholder="e.g., Area 4B - Cracker Unit"
                value={formData.site}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label htmlFor="pf-projectManagerId" className="block text-xs font-bold text-slate-700 mb-1">
                Project manager account
              </label>
              <div className="relative">
                <User className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <select
                  aria-label="Project manager account"
                  id="pf-projectManagerId"
                  name="projectManagerId"
                  value={formData.projectManagerId}
                  onChange={(e) => {
                    const selectedId = e.target.value;
                    const mgr = managers.find((m) => m.id === selectedId);
                    setFormData((prev) => ({
                      ...prev,
                      projectManagerId: selectedId,
                      projectManager: mgr ? mgr.name : "",
                    }));
                  }}
                  className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                >
                  <option value="">-- Select Registered PM or Enter Name Below --</option>
                  {managers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-1 text-xs text-slate-500">{isEdit ? "Changing this field does not grant or revoke access. Use Project access on the overview." : "Select an account to assign the project. A display name alone does not grant access."}</p>
              <input
                type="text"
                name="projectManager"
                aria-label="Manager display name"
                readOnly={Boolean(formData.projectManagerId)}
                placeholder="PM display name (e.g., Eng. Tariq Al-Ghamdi)"
                value={formData.projectManager}
                onChange={handleChange}
                className="w-full mt-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label htmlFor="pf-billingModel" className="block text-xs font-bold text-slate-700 mb-1">
                Commercial Billing Model
              </label>
              <select
                id="pf-billingModel"
                name="billingModel"
                value={formData.billingModel}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="LUMP_SUM_IPC">Lump Sum — Monthly FIDIC IPC (No T&amp;M Timesheet Billing)</option>
                <option value="UNIT_RATE_BOQ">Unit Rate — BOQ Measured Quantities IPC</option>
                <option value="TIME_AND_MATERIAL">Time &amp; Material (T&amp;M Manpower/Fleet Billing)</option>
                <option value="COST_PLUS">Cost Plus (% Management Fee)</option>
              </select>
            </div>

            <div>
              <label htmlFor="pf-priority" className="block text-xs font-bold text-slate-700 mb-1">
                Delivery Priority
              </label>
              <select
                id="pf-priority"
                name="priority"
                value={formData.priority}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="LOW">Low</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
                <option value="CRITICAL">Critical / Turnaround</option>
              </select>
            </div>

            <div>
              <label htmlFor="pf-status" className="block text-xs font-bold text-slate-700 mb-1">
                Lifecycle Status
              </label>
              <select
                id="pf-status"
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                {(!isEdit ? ["DRAFT","PLANNED","NOT_STARTED"] :
                  [originalPhase,...(originalPhase==="ACTIVE" || originalPhase==="IN_PROGRESS" ? ["ON_HOLD","CLOSING"] :
                    originalPhase==="ON_HOLD" ? ["ACTIVE","CLOSING"] : originalPhase==="CLOSING" ? ["ACTIVE","ON_HOLD"] : [])]
                ).map(stage=><option key={stage} value={stage}>{stage.replaceAll("_"," ")}</option>)}
              </select>
            </div>
          </div>
        </div>

        {/* Section 3: Execution Schedule & Financial Budgets */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <DollarSign size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              3. Execution Schedule & Financial Budgets (SAR)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="pf-startDate" className="block text-xs font-bold text-slate-700 mb-1">
                Planned Start Date
              </label>
              <div className="relative">
                <Calendar className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="date"
                  id="pf-startDate"
                  name="startDate"
                  value={formData.startDate}
                  onChange={handleChange}
                  className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div>
              <label htmlFor="pf-targetEndDate" className="block text-xs font-bold text-slate-700 mb-1">
                Target Handover Date
              </label>
              <div className="relative">
                <Calendar className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="date"
                  id="pf-targetEndDate"
                  name="targetEndDate"
                  min={formData.startDate||undefined}
                  value={formData.targetEndDate}
                  onChange={handleChange}
                  className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            {!isFinancialMasked && (
              <>
                <div>
                  <label htmlFor="pf-contractValue" className="block text-xs font-bold text-slate-700 mb-1">
                    Contract Commitment Value (SAR)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    id="pf-contractValue"
                    name="contractValue"
                    placeholder="0.00"
                    value={formData.contractValue === "Restricted" ? "" : formData.contractValue}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                  />
                </div>

                <div>
                  <label htmlFor="pf-estimatedCost" className="block text-xs font-bold text-slate-700 mb-1">
                    Internal Estimated Cost Budget (SAR)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    id="pf-estimatedCost"
                    name="estimatedCost"
                    placeholder="0.00"
                    value={formData.estimatedCost === "Restricted" ? "" : formData.estimatedCost}
                    onChange={handleChange}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                  />
                </div>
              </>
            )}

            <div className="md:col-span-2 lg:col-span-4">
              <label htmlFor="pf-description" className="block text-xs font-bold text-slate-700 mb-1">
                Description & SOW Scope Notes
              </label>
              <textarea
                id="pf-description"
                name="description"
                rows={3}
                placeholder="Brief summary of works, scope deliverables, and HSE considerations..."
                value={formData.description}
                onChange={handleChange}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <ActionButton
            type="button"
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/projects/${id}` : "/projects")}
          >
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            icon={Save}
            variant="primary"
            loading={saving}
          >
            {saving ? "Saving Project..." : (isEdit ? "Update Project" : "Create project")}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
