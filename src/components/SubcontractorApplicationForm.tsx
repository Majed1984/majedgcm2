import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import {
  HardHat,
  ArrowLeft,
  ArrowRight,
  Save,
  AlertTriangle,
  ShieldCheck,
  FileSignature,
  CheckCircle2,
  Hash,
  Mail,
  Phone,
  Globe,
  UserCheck,
} from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  ActionButton,
  FormError,
  WorkflowStepper,
  WorkflowStep,
} from "./SharedComponents";
import { isSaudiCountry } from "../lib/clientTypes";

const SAUDI_CITIES = ["Riyadh", "Jeddah", "Dammam", "Jubail", "Yanbu", "Neom"];

const TRADE_DISCIPLINES = [
  "Civil & Concrete Works",
  "MEP & Electrical Installations",
  "Mechanical & Industrial Piping",
  "Structural Steel Fabrication & Erection",
  "Scaffolding & Industrial Access",
  "Heavy Lifting & Rigging Services",
  "Earthworks, Trenching & Dewatering",
  "Instrumentation, Controls & Testing",
];

type PrequalificationStep = 1 | 2 | 3 | 4;

export default function SubcontractorApplicationForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [activeStep, setActiveStep] = useState<PrequalificationStep>(1);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(false);

  const [formData, setFormData] = useState({
    name: "",
    originScope: "LOCAL" as "LOCAL" | "INTERNATIONAL",
    crNumber: "",
    vatNumber: "",
    status: "ACTIVE",
    email: "",
    phone: "",
    country: "SA",
    city: "Yanbu",
    address: "",
    // Stage 1: Regulatory Classification
    momrahGrade: "Grade 2 — General Construction",
    gosiNumber: "",
    nitaqatBand: "High Green",
    // Stage 2: Trade Disciplines & HSE Prequalification
    tradeDisciplines: [] as string[],
    hseStandard: "ISO 45001 + Aramco/SABIC HSE Compliant",
    workforceCapacity: "50",
    mobilizationDays: "14",
    hseComplianceConfirmed: true,
    technicalNotes: "",
    // Stage 3: Subcontract Terms, Retention & Site Leadership
    paymentTerms: "Monthly Progress IPC (Net 30 Days)",
    retentionPct: "10",
    dlpMonths: "12",
    creditLimit: "1000000",
    // Site Project Manager / HSE Contact
    siteManagerName: "",
    siteManagerRole: "Subcontract Project Manager / HSE Lead",
    siteManagerEmail: "",
    siteManagerPhone: "",
  });

  useEffect(() => {
    if (!isEdit || !id) return;
    setLoading(true);
    Promise.all([
      axios.get(`/api/clients/${id}`),
      axios.get(`/api/audit?entity=Client&entityId=${encodeURIComponent(id)}`).catch(() => ({ data: [] })),
    ])
      .then(([clientRes, auditRes]) => {
        const data = clientRes.data || {};
        const logs = Array.isArray(auditRes.data) ? auditRes.data : [];
        let profile: Record<string, any> =
          data.onboardingProfile && typeof data.onboardingProfile === "object"
            ? data.onboardingProfile
            : {};
        if (Object.keys(profile).length === 0) {
          const profileLog = logs.find(
            (l: any) => l.entityId === id && l.action === "SUBCONTRACTOR_PREQUALIFICATION_PROFILE"
          );
          if (profileLog?.details && typeof profileLog.details === "string") {
            const jsonStart = profileLog.details.indexOf("{");
            if (jsonStart !== -1) {
              try {
                profile = JSON.parse(profileLog.details.slice(jsonStart));
              } catch {
                profile = {};
              }
            }
          }
        }
        const localOrigin = isSaudiCountry(data.country);
        setFormData((prev) => ({
          ...prev,
          name: data.name || "",
          originScope: localOrigin ? "LOCAL" : "INTERNATIONAL",
          crNumber: data.crNumber || "",
          vatNumber: data.vatNumber || "",
          status: data.status || "ACTIVE",
          email: data.email || "",
          phone: data.phone || "",
          country: data.country || (localOrigin ? "SA" : ""),
          city: data.city || (localOrigin ? "Yanbu" : ""),
          address: data.street || "",
          momrahGrade: typeof profile.momrahGrade === "string" ? profile.momrahGrade : prev.momrahGrade,
          gosiNumber: typeof profile.gosiNumber === "string" ? profile.gosiNumber : "",
          nitaqatBand: typeof profile.nitaqatBand === "string" ? profile.nitaqatBand : prev.nitaqatBand,
          tradeDisciplines: Array.isArray(profile.tradeDisciplines) ? profile.tradeDisciplines : [],
          hseStandard: typeof profile.hseStandard === "string" ? profile.hseStandard : prev.hseStandard,
          workforceCapacity:
            profile.workforceCapacity !== undefined ? String(profile.workforceCapacity) : prev.workforceCapacity,
          mobilizationDays:
            profile.mobilizationDays !== undefined ? String(profile.mobilizationDays) : prev.mobilizationDays,
          hseComplianceConfirmed: profile.hseComplianceConfirmed !== false,
          technicalNotes: typeof profile.technicalNotes === "string" ? profile.technicalNotes : "",
          paymentTerms: data.paymentTerms || prev.paymentTerms,
          retentionPct:
            profile.retentionPct !== undefined ? String(profile.retentionPct) : prev.retentionPct,
          dlpMonths: profile.dlpMonths !== undefined ? String(profile.dlpMonths) : prev.dlpMonths,
          creditLimit:
            data.creditLimit !== undefined && data.creditLimit !== null
              ? String(data.creditLimit).replace(/,/g, "")
              : "1000000",
        }));
        setLoading(false);
      })
      .catch((err) => {
        setFormError(err.response?.data?.error || "Failed to load subcontractor prequalification record.");
        setLoading(false);
      });
  }, [isEdit, id]);

  const isInternational = formData.originScope === "INTERNATIONAL";

  const handleFieldChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value, type } = e.target;
    if (type === "checkbox") {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => ({ ...prev, [name]: checked }));
      setFormError(null);
      return;
    }
    if (name === "originScope") {
      const nextScope = value === "INTERNATIONAL" ? "INTERNATIONAL" : "LOCAL";
      setFormData((prev) => ({
        ...prev,
        originScope: nextScope,
        country: nextScope === "INTERNATIONAL" ? (prev.country === "SA" ? "" : prev.country) : "SA",
        city:
          nextScope === "INTERNATIONAL"
            ? SAUDI_CITIES.includes(prev.city)
              ? ""
              : prev.city
            : prev.city || "Yanbu",
      }));
      setFormError(null);
      return;
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (name === "vatNumber" || name === "crNumber") {
      setDuplicateWarning(null);
      setFormError(null);
    }
  };

  const toggleDiscipline = (discipline: string) => {
    setFormData((prev) => {
      const exists = prev.tradeDisciplines.includes(discipline);
      return {
        ...prev,
        tradeDisciplines: exists
          ? prev.tradeDisciplines.filter((d) => d !== discipline)
          : [...prev.tradeDisciplines, discipline],
      };
    });
    setFormError(null);
  };

  const validateStep = (step: PrequalificationStep): string | null => {
    const trimmedName = formData.name.trim();
    const trimmedVat = formData.vatNumber.trim();
    const trimmedCr = formData.crNumber.trim();
    const trimmedCountry = formData.country.trim();

    if (step === 1) {
      if (!trimmedName) return "Subcontractor legal company name is required.";
      if (isInternational && !trimmedCountry) {
        return "Country / jurisdiction is required for international subcontractors.";
      }
      if (isInternational) {
        if (trimmedVat && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedVat)) {
          return "Invalid international Tax / VAT Number. Use 2 to 40 letters, digits, or standard separators.";
        }
        if (trimmedCr && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedCr)) {
          return "Invalid international Contractor Registration Number.";
        }
      } else {
        if (trimmedVat && !/^3\d{13}3$/.test(trimmedVat)) {
          return "Invalid Saudi VAT Number. Must be 15 digits starting and ending with '3' (e.g. 310123456700003).";
        }
        if (trimmedCr && !/^\d{10}$/.test(trimmedCr)) {
          return "Invalid Commercial Registration (CR) Number. Saudi CR must be exactly 10 digits.";
        }
      }
    }

    if (step === 2) {
      if (formData.tradeDisciplines.length === 0) {
        return "Select at least one site execution trade discipline for prequalification.";
      }
      if (!formData.hseComplianceConfirmed) {
        return "Confirm HSE safety compliance clearance before proceeding to contracting terms.";
      }
    }

    if (step === 3) {
      const retention = Number(formData.retentionPct);
      const dlp = Number(formData.dlpMonths);
      if (Number.isNaN(retention) || retention < 0 || retention > 30) {
        return "Retention percentage must be between 0% and 30%.";
      }
      if (Number.isNaN(dlp) || dlp < 0 || dlp > 60) {
        return "Defects Liability Period (DLP) must be between 0 and 60 months.";
      }
    }

    return null;
  };

  const goToStep = (target: PrequalificationStep) => {
    setFormError(null);
    if (target > activeStep) {
      for (let s = activeStep; s < target; s++) {
        const err = validateStep(s as PrequalificationStep);
        if (err) {
          setFormError(err);
          return;
        }
      }
    }
    setActiveStep(target);
  };

  const submitPrequalification = async (forceIgnoreDuplicates = false) => {
    setFormError(null);
    setDuplicateWarning(null);
    for (const s of [1, 2, 3] as PrequalificationStep[]) {
      const err = validateStep(s);
      if (err) {
        setActiveStep(s);
        setFormError(err);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        name: formData.name.trim(),
        type: "SUBCONTRACTOR",
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        vatNumber: formData.vatNumber.trim(),
        crNumber: formData.crNumber.trim(),
        street: formData.address.trim() || undefined,
        city: formData.city.trim() || undefined,
        country: isInternational ? formData.country.trim() : "SA",
        paymentTerms: formData.paymentTerms,
        creditLimit: Math.max(0, Number(String(formData.creditLimit).replace(/,/g, "")) || 0),
        status: formData.status,
        ignoreDuplicates: forceIgnoreDuplicates || ignoreDuplicates,
        onboardingProfile: {
          workflowType: "SUBCONTRACTOR_PREQUALIFICATION",
          originScope: formData.originScope,
          momrahGrade: formData.momrahGrade,
          gosiNumber: formData.gosiNumber.trim(),
          nitaqatBand: formData.nitaqatBand,
          tradeDisciplines: formData.tradeDisciplines,
          hseStandard: formData.hseStandard,
          workforceCapacity: Number(formData.workforceCapacity) || 0,
          mobilizationDays: Number(formData.mobilizationDays) || 14,
          hseComplianceConfirmed: formData.hseComplianceConfirmed,
          retentionPct: Number(formData.retentionPct) || 0,
          dlpMonths: Number(formData.dlpMonths) || 12,
          technicalNotes: formData.technicalNotes.trim(),
        },
      };

      const res =
        isEdit && id
          ? await axios.put(`/api/clients/${id}`, payload)
          : await axios.post("/api/clients", payload);

      const savedId = res.data?.id || id;

      if (!isEdit && savedId && formData.siteManagerName.trim()) {
        await axios
          .post(`/api/clients/${savedId}/contacts`, {
            name: formData.siteManagerName.trim(),
            role: `${formData.siteManagerRole.trim() || "Site Project Manager"} (Primary)`,
            email: formData.siteManagerEmail.trim() || formData.email.trim(),
            phone: formData.siteManagerPhone.trim() || formData.phone.trim(),
          })
          .catch(() => {
            // Contact creation failure should not block redirecting to saved subcontractor
          });
      }

      navigate(`/clients/${savedId}?type=SUBCONTRACTOR`);
    } catch (err: any) {
      if (err.response?.data?.warning) {
        setDuplicateWarning(err.response.data.warning);
      } else {
        setFormError(err.response?.data?.error || "Failed to submit subcontractor prequalification.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitPrequalification(false);
  };

  const subcontractorWorkflowSteps: WorkflowStep[] = [
    {
      id: "sub-licensing",
      stepNumber: 1,
      label: "Licensing & Classification",
      title: "Licensing & Classification",
      subtitle: "CR, MOMRAH grade & GOSI/Nitaqat",
      state: activeStep === 1 ? "current" : "completed",
      onClick: () => goToStep(1),
    },
    {
      id: "sub-hse",
      stepNumber: 2,
      label: "Trades & HSE Clearance",
      title: "Trades & HSE Clearance",
      subtitle: "Disciplines, safety & manpower",
      state: activeStep === 2 ? "current" : activeStep > 2 ? "completed" : "upcoming",
      onClick: () => goToStep(2),
    },
    {
      id: "sub-terms",
      stepNumber: 3,
      label: "IPC, Retention & Site Lead",
      title: "IPC, Retention & Site Lead",
      subtitle: "Progress billing, DLP & focal lead",
      state: activeStep === 3 ? "current" : activeStep > 3 ? "completed" : "upcoming",
      onClick: () => goToStep(3),
    },
    {
      id: "sub-approve",
      stepNumber: 4,
      label: "Prequalify & Register",
      title: "Prequalify & Register",
      subtitle: "Confirm & admit to approved list",
      state: activeStep === 4 ? "current" : "upcoming",
      onClick: () => goToStep(4),
    },
    {
      id: "sub-award",
      stepNumber: 5,
      label: "Subcontract Award & IPCs",
      title: "Subcontract Award & IPCs",
      subtitle: "Project mobilization & DLP closeout",
      state: "upcoming",
      href: "/projects",
    },
  ];

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-semibold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
          Loading subcontractor prequalification dossier...
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16" data-testid="subcontractor-application-page">
      <FormError message={formError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Commercial & CRM", href: "/clients?type=VENDOR" },
              { label: "Vendors & Subcontractors", href: "/clients?type=SUBCONTRACTOR" },
              {
                label: isEdit
                  ? "Edit Subcontractor Prequalification"
                  : "New Subcontractor Prequalification",
              },
            ]}
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200/80 text-amber-800 flex items-center justify-center shrink-0">
              <HardHat size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Update Subcontractor Profile" : "Subcontractor Prequalification Application"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Evaluate licensing, trade disciplines, HSE clearance, and IPC retention terms before subcontract award.
              </p>
            </div>
          </div>
        </div>

        <Link
          to="/clients?type=SUBCONTRACTOR"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-brand-border bg-white text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-50 transition-colors self-start sm:self-auto shrink-0 whitespace-nowrap"
        >
          <ArrowLeft size={14} />
          Back to Subcontractors
        </Link>
      </div>

      {/* Dedicated Subcontractor Prequalification Workflow Stepper */}
      <div className="bg-white rounded-xl border border-brand-border p-5">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3 text-xs">
          <div className="flex items-center gap-2 text-slate-700 font-semibold">
            <span>Subcontractor Prequalification &amp; Contracting Workflow</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-amber-700">Stage {activeStep} of 4</span>
          </div>
          <span className="text-slate-500 font-medium">
            HSE, MOMRAH &amp; Project Mobilization Readiness
          </span>
        </div>
        <WorkflowStepper steps={subcontractorWorkflowSteps} />
      </div>

      {/* Duplicate Warning */}
      {duplicateWarning && (
        <div className="w-full bg-amber-50/90 border border-amber-200 rounded-xl p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={18} />
            <div className="space-y-1">
              <h4 className="text-xs font-semibold text-amber-950">Duplicate CR or VAT Number Detected</h4>
              <p className="text-xs text-amber-800 leading-relaxed">{duplicateWarning}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 pt-1 ps-7">
            <button
              type="button"
              onClick={() => {
                setIgnoreDuplicates(true);
                void submitPrequalification(true);
              }}
              className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
            >
              Proceed &amp; Prequalify Subcontractor
            </button>
            <button
              type="button"
              onClick={() => setDuplicateWarning(null)}
              className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-lg text-xs font-semibold hover:bg-amber-100/50 cursor-pointer"
            >
              Review Registration Numbers
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* STAGE 1: Contractor Legal & Regulatory Classification */}
        {activeStep === 1 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-800 shrink-0">
                <HardHat size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  1. Contractor Legal Identity &amp; Regulatory Licensing
                </h2>
                <p className="text-xs text-slate-500">
                  Contracting company credentials, MOMRAH contractor classification, GOSI, and Nitaqat standing.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Subcontractor Legal Company Name *
                </label>
                <input
                  type="text"
                  name="name"
                  required
                  data-testid="subcontractor-name-input"
                  placeholder="e.g. Al-Jubail Specialized Civil & Piping Est."
                  value={formData.name}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="subcontractor-origin-scope" className="block text-xs font-medium text-slate-600 mb-1.5">
                  Contractor Jurisdiction *
                </label>
                <select
                  id="subcontractor-origin-scope"
                  name="originScope"
                  data-testid="subcontractor-origin-select"
                  value={formData.originScope}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="LOCAL">Local Contractor — KSA (مقاول باطن محلي)</option>
                  <option value="INTERNATIONAL">International Specialist Contractor (دولي)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Prequalification Status
                </label>
                <select
                  name="status"
                  value={formData.status}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="ACTIVE">Prequalified / Active</option>
                  <option value="ARCHIVED">On Hold / Archived</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  {isInternational ? "Contractor Registration No." : "Saudi CR Number (10 Digits)"}
                </label>
                <div className="relative">
                  <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="crNumber"
                    data-testid="subcontractor-cr-input"
                    placeholder={isInternational ? "e.g. CON-44108-UK" : "e.g. 4030556677"}
                    value={formData.crNumber}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  {isInternational ? "International Tax / VAT ID" : "ZATCA VAT Number (15 Digits)"}
                </label>
                <div className="relative">
                  <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="vatNumber"
                    data-testid="subcontractor-vat-input"
                    placeholder={isInternational ? "e.g. GB-991827364" : "e.g. 310556677800003"}
                    value={formData.vatNumber}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  MOMRAH / SCA Classification
                </label>
                <select
                  name="momrahGrade"
                  data-testid="subcontractor-momrah-select"
                  value={formData.momrahGrade}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="Grade 1 — Major EPC / Infrastructure">Grade 1 — Major EPC</option>
                  <option value="Grade 2 — General Construction">Grade 2 — General Construction</option>
                  <option value="Grade 3 — Industrial & MEP">Grade 3 — Industrial &amp; MEP</option>
                  <option value="Grade 4 — Specialized Civil">Grade 4 — Specialized Civil</option>
                  <option value="Grade 5 — Site Works">Grade 5 — Site Works</option>
                  <option value="Specialized Technical Contractor">Specialized Technical (Unclassified)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Nitaqat / Saudization Band
                </label>
                <select
                  name="nitaqatBand"
                  value={formData.nitaqatBand}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="Platinum">Platinum (بلاتيني)</option>
                  <option value="High Green">High Green (أخضر مرتفع)</option>
                  <option value="Medium Green">Medium Green (أخضر متوسط)</option>
                  <option value="Low Green">Low Green (أخضر منخفض)</option>
                  <option value="Exempt / International">Exempt / International</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  GOSI Registration Reference
                </label>
                <input
                  type="text"
                  name="gosiNumber"
                  placeholder="e.g. GOSI-50291834"
                  value={formData.gosiNumber}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Tendering / Contracts Email
                </label>
                <div className="relative">
                  <Mail size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="email"
                    name="email"
                    placeholder="tenders@subcontractor.sa"
                    value={formData.email}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Head Office Telephone
                </label>
                <div className="relative">
                  <Phone size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="phone"
                    placeholder="+966 14 391 2200"
                    value={formData.phone}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              {isInternational && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Country / Jurisdiction *
                  </label>
                  <div className="relative">
                    <Globe size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      name="country"
                      data-testid="subcontractor-country-input"
                      placeholder="e.g. United Kingdom, UAE"
                      value={formData.country}
                      onChange={handleFieldChange}
                      className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Operations Base City
                </label>
                {isInternational ? (
                  <input
                    type="text"
                    name="city"
                    placeholder="e.g. Abu Dhabi, London"
                    value={formData.city}
                    onChange={handleFieldChange}
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                ) : (
                  <select
                    name="city"
                    value={formData.city}
                    onChange={handleFieldChange}
                    className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  >
                    {SAUDI_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    {formData.city && !SAUDI_CITIES.includes(formData.city) && (
                      <option value={formData.city}>{formData.city}</option>
                    )}
                  </select>
                )}
              </div>

              <div className={isInternational ? "md:col-span-3" : "md:col-span-4"}>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Registered Contracting Office &amp; Yard Address
                </label>
                <input
                  type="text"
                  name="address"
                  placeholder="Royal Commission Industrial Support Area, Yanbu"
                  value={formData.address}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* STAGE 2: Trade Disciplines & HSE Prequalification */}
        {activeStep === 2 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                <ShieldCheck size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  2. Trade Execution Disciplines &amp; HSE Prequalification
                </h2>
                <p className="text-xs text-slate-500">
                  Qualified field work scopes, safety management standards, manpower availability, and mobilization readiness.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Qualified Site Trade Disciplines (Select at least one) *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {TRADE_DISCIPLINES.map((discipline) => {
                  const selected = formData.tradeDisciplines.includes(discipline);
                  return (
                    <button
                      key={discipline}
                      type="button"
                      data-testid={`subcontractor-trade-${discipline.slice(0, 12).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                      onClick={() => toggleDiscipline(discipline)}
                      className={`text-start px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? "bg-amber-50 border-amber-500 text-amber-900"
                          : "bg-white border-brand-border text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {discipline}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  HSE Safety System &amp; Approval
                </label>
                <select
                  name="hseStandard"
                  value={formData.hseStandard}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="ISO 45001 + Aramco/SABIC HSE Compliant">ISO 45001 + Aramco/SABIC Approved</option>
                  <option value="ISO 45001 Certified">ISO 45001 Safety Certified</option>
                  <option value="Royal Commission HSE Approved">Royal Commission Site HSE Approved</option>
                  <option value="GCM Site HSE Induction Required">GCM Site HSE Induction Required</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Available Skilled Crew Headcount
                </label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  name="workforceCapacity"
                  value={formData.workforceCapacity}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Site Mobilization Lead Time (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  name="mobilizationDays"
                  value={formData.mobilizationDays}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="flex items-start gap-2.5 p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                  <input
                    type="checkbox"
                    name="hseComplianceConfirmed"
                    data-testid="subcontractor-hse-checkbox"
                    checked={formData.hseComplianceConfirmed}
                    onChange={handleFieldChange}
                    className="mt-0.5 rounded border-slate-300 text-brand-purple focus:ring-indigo-500"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    <strong className="font-semibold text-slate-900">HSE &amp; Site Compliance Clearance:</strong>{" "}
                    Confirm valid third-party liability insurance, GOSI active coverage, and zero unresolved critical HSE stop-work orders.
                  </span>
                </label>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Past Project References &amp; Technical Equipment Capabilities
                </label>
                <textarea
                  name="technicalNotes"
                  rows={3}
                  placeholder="Note major industrial projects executed, owned plant/machinery, or specialized certifications..."
                  value={formData.technicalNotes}
                  onChange={handleFieldChange}
                  className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* STAGE 3: Subcontract Commercials, Retention & Site Leadership */}
        {activeStep === 3 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-6">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
                <FileSignature size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Subcontract IPC Terms, Retention &amp; Site Focal Point
                </h2>
                <p className="text-xs text-slate-500">
                  Default progress certificate terms, retention holdbacks, defects liability period (DLP), and site contact.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Standard Progress Billing / IPC Cycle
                </label>
                <select
                  name="paymentTerms"
                  value={formData.paymentTerms}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="Monthly Progress IPC (Net 30 Days)">Monthly Progress IPC (Net 30 Days)</option>
                  <option value="Monthly Progress IPC (Net 45 Days)">Monthly Progress IPC (Net 45 Days)</option>
                  <option value="Milestone Completion Certificate (Net 30 Days)">Milestone Completion Certificate (Net 30 Days)</option>
                  <option value="Back-to-Back Client Payment">Back-to-Back Client Payment Terms</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Standard Retention (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step="0.5"
                  name="retentionPct"
                  data-testid="subcontractor-retention-input"
                  value={formData.retentionPct}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Defects Liability Period (Months)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  name="dlpMonths"
                  data-testid="subcontractor-dlp-input"
                  value={formData.dlpMonths}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Approved Single-Subcontract Award Ceiling (SAR)
                </label>
                <input
                  type="text"
                  name="creditLimit"
                  value={formData.creditLimit}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>

            {!isEdit && (
              <div className="border-t border-slate-100 pt-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <UserCheck size={15} className="text-amber-700" />
                  <span>Assigned Site Project Manager / HSE Focal Point (Optional)</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Full Name</label>
                    <input
                      type="text"
                      name="siteManagerName"
                      data-testid="subcontractor-contact-name"
                      placeholder="e.g. Eng. Majed Al-Subaie"
                      value={formData.siteManagerName}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Site Role</label>
                    <input
                      type="text"
                      name="siteManagerRole"
                      value={formData.siteManagerRole}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Email</label>
                    <input
                      type="email"
                      name="siteManagerEmail"
                      placeholder="majed@subcontractor.sa"
                      value={formData.siteManagerEmail}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Mobile / Site Phone</label>
                    <input
                      type="text"
                      name="siteManagerPhone"
                      placeholder="+966 50 987 6543"
                      value={formData.siteManagerPhone}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 4: Prequalification Review & Submit */}
        {activeStep === 4 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                <CheckCircle2 size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  4. Review &amp; Approve Subcontractor Prequalification
                </h2>
                <p className="text-xs text-slate-500">
                  Verify regulatory grading, HSE clearance, and IPC retention parameters before admitting this subcontractor.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Licensing &amp; Regulatory
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Company Name</span>
                  <span className="font-semibold text-slate-900 text-end">{formData.name || "—"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Classification</span>
                  <span className="text-slate-800 text-end">{formData.momrahGrade}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">CR / VAT</span>
                  <span className="font-mono text-slate-900">
                    {formData.crNumber || "—"} / {formData.vatNumber || "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">GOSI / Nitaqat</span>
                  <span className="text-slate-800">
                    {formData.gosiNumber || "—"} · {formData.nitaqatBand}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Trades &amp; HSE Readiness
                </div>
                <div>
                  <span className="text-slate-500 block mb-1">Qualified Disciplines</span>
                  <p className="text-slate-800 font-medium leading-relaxed">
                    {formData.tradeDisciplines.join(" · ") || "—"}
                  </p>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">HSE Standard</span>
                  <span className="text-slate-800 text-end">{formData.hseStandard}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Crew / Mobilization</span>
                  <span className="font-mono tabular-nums text-slate-800">
                    {formData.workforceCapacity} workers · {formData.mobilizationDays}d
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Subcontract Commercials
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Billing Cycle</span>
                  <span className="font-semibold text-slate-900 text-end">{formData.paymentTerms}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Retention / DLP</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formData.retentionPct}% · {formData.dlpMonths} mos
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Award Ceiling</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    SAR {Number(String(formData.creditLimit).replace(/,/g, "") || 0).toLocaleString("en-US")}
                  </span>
                </div>
                {!isEdit && formData.siteManagerName && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Site Focal Lead</span>
                    <span className="text-slate-900 font-medium">{formData.siteManagerName}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Footer Navigation */}
        <div className="flex items-center justify-between gap-3 pt-4 border-t border-brand-border">
          <div>
            {activeStep > 1 ? (
              <button
                type="button"
                onClick={() => goToStep((activeStep - 1) as PrequalificationStep)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <ArrowLeft size={14} />
                Previous Step
              </button>
            ) : (
              <Link
                to="/clients?type=SUBCONTRACTOR"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancel
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {activeStep < 4 ? (
              <button
                type="button"
                data-testid="subcontractor-next-step-btn"
                onClick={() => goToStep((activeStep + 1) as PrequalificationStep)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-purple hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
              >
                Continue to Step {activeStep + 1}
                <ArrowRight size={14} />
              </button>
            ) : (
              <ActionButton
                type="submit"
                variant="primary"
                loading={saving}
                icon={Save}
                data-testid="subcontractor-submit-btn"
              >
                {isEdit ? "Update Subcontractor Dossier" : "Approve & Register Subcontractor"}
              </ActionButton>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
