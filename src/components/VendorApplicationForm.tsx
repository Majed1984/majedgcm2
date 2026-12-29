import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import {
  Truck,
  ArrowLeft,
  ArrowRight,
  Save,
  AlertTriangle,
  Building2,
  Package,
  CreditCard,
  CheckCircle2,
  Hash,
  Mail,
  Phone,
  Globe,
  User,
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

const SUPPLY_CATEGORIES = [
  "Construction Materials & Aggregates",
  "Heavy Equipment & Machinery Rental",
  "Fleet Spare Parts & Maintenance",
  "Industrial Tools & Site Consumables",
  "Fuel, Oils & Lubricants",
  "Logistics, Haulage & Transport",
  "PPE, Safety & Site Instrumentation",
  "Electrical, MEP & Piping Supplies",
];

type ApplicationStep = 1 | 2 | 3 | 4;

export default function VendorApplicationForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [activeStep, setActiveStep] = useState<ApplicationStep>(1);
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
    // Stage 2: Supply Capabilities
    supplyCategories: [] as string[],
    deliveryMode: "Direct to Site",
    leadTimeDays: "7",
    qualityCertification: "ISO 9001 Certified",
    supplyNotes: "",
    // Stage 3: Banking & Procurement Terms
    paymentTerms: "Net 30 Days",
    defaultDiscountPct: "0",
    creditLimit: "250000",
    bankName: "",
    iban: "",
    // Primary Procurement Contact (created on new vendor registration)
    contactName: "",
    contactRole: "Key Account / Sales Representative",
    contactEmail: "",
    contactPhone: "",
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
            (l: any) => l.entityId === id && l.action === "VENDOR_APPLICATION_PROFILE"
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
          supplyCategories: Array.isArray(profile.supplyCategories) ? profile.supplyCategories : [],
          deliveryMode: typeof profile.deliveryMode === "string" ? profile.deliveryMode : prev.deliveryMode,
          leadTimeDays: profile.leadTimeDays !== undefined ? String(profile.leadTimeDays) : prev.leadTimeDays,
          qualityCertification:
            typeof profile.qualityCertification === "string"
              ? profile.qualityCertification
              : prev.qualityCertification,
          supplyNotes: typeof profile.supplyNotes === "string" ? profile.supplyNotes : "",
          paymentTerms: data.paymentTerms || "Net 30 Days",
          defaultDiscountPct:
            data.defaultDiscountPct !== undefined && data.defaultDiscountPct !== null
              ? String(data.defaultDiscountPct)
              : "0",
          creditLimit:
            data.creditLimit !== undefined && data.creditLimit !== null
              ? String(data.creditLimit).replace(/,/g, "")
              : "250000",
          bankName: typeof profile.bankName === "string" ? profile.bankName : "",
          iban: typeof profile.iban === "string" ? profile.iban : "",
        }));
        setLoading(false);
      })
      .catch((err) => {
        setFormError(err.response?.data?.error || "Failed to load vendor profile.");
        setLoading(false);
      });
  }, [isEdit, id]);

  const isInternational = formData.originScope === "INTERNATIONAL";

  const handleFieldChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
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

  const toggleSupplyCategory = (category: string) => {
    setFormData((prev) => {
      const exists = prev.supplyCategories.includes(category);
      return {
        ...prev,
        supplyCategories: exists
          ? prev.supplyCategories.filter((c) => c !== category)
          : [...prev.supplyCategories, category],
      };
    });
    setFormError(null);
  };

  const validateStep = (step: ApplicationStep): string | null => {
    const trimmedName = formData.name.trim();
    const trimmedVat = formData.vatNumber.trim();
    const trimmedCr = formData.crNumber.trim();
    const trimmedCountry = formData.country.trim();

    if (step === 1) {
      if (!trimmedName) return "Vendor legal entity name is required.";
      if (isInternational && !trimmedCountry) {
        return "Country / jurisdiction is required for international vendors.";
      }
      if (isInternational) {
        if (trimmedVat && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedVat)) {
          return "Invalid international Tax / VAT Number. Use 2 to 40 letters, digits, or standard separators.";
        }
        if (trimmedCr && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedCr)) {
          return "Invalid international Registration / Trade License Number.";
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

    if (step === 2 && formData.supplyCategories.length === 0) {
      return "Select at least one supply category for this vendor application.";
    }

    if (step === 3) {
      const discount = Number(formData.defaultDiscountPct);
      if (Number.isNaN(discount) || discount < 0 || discount > 100) {
        return "Standard trade discount must be between 0 and 100%.";
      }
    }
    return null;
  };

  const goToStep = (target: ApplicationStep) => {
    setFormError(null);
    if (target > activeStep) {
      for (let s = activeStep; s < target; s++) {
        const err = validateStep(s as ApplicationStep);
        if (err) {
          setFormError(err);
          return;
        }
      }
    }
    setActiveStep(target);
  };

  const submitApplication = async (forceIgnoreDuplicates = false) => {
    setFormError(null);
    setDuplicateWarning(null);
    for (const s of [1, 2, 3] as ApplicationStep[]) {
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
        type: "VENDOR",
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        vatNumber: formData.vatNumber.trim(),
        crNumber: formData.crNumber.trim(),
        street: formData.address.trim() || undefined,
        city: formData.city.trim() || undefined,
        country: isInternational ? formData.country.trim() : "SA",
        paymentTerms: formData.paymentTerms,
        defaultDiscountPct: Math.max(0, Math.min(100, Number(formData.defaultDiscountPct) || 0)),
        creditLimit: Math.max(0, Number(String(formData.creditLimit).replace(/,/g, "")) || 0),
        status: formData.status,
        ignoreDuplicates: forceIgnoreDuplicates || ignoreDuplicates,
        onboardingProfile: {
          workflowType: "VENDOR_APPLICATION",
          originScope: formData.originScope,
          supplyCategories: formData.supplyCategories,
          deliveryMode: formData.deliveryMode,
          leadTimeDays: Number(formData.leadTimeDays) || 7,
          qualityCertification: formData.qualityCertification,
          supplyNotes: formData.supplyNotes.trim(),
          bankName: formData.bankName.trim(),
          iban: formData.iban.trim(),
        },
      };

      const res =
        isEdit && id
          ? await axios.put(`/api/clients/${id}`, payload)
          : await axios.post("/api/clients", payload);

      const savedId = res.data?.id || id;

      if (!isEdit && savedId && formData.contactName.trim()) {
        await axios
          .post(`/api/clients/${savedId}/contacts`, {
            name: formData.contactName.trim(),
            role: `${formData.contactRole.trim() || "Sales Representative"} (Primary)`,
            email: formData.contactEmail.trim() || formData.email.trim(),
            phone: formData.contactPhone.trim() || formData.phone.trim(),
          })
          .catch(() => {
            // Contact creation failure should not block redirecting to saved vendor
          });
      }

      navigate(`/clients/${savedId}?type=VENDOR`);
    } catch (err: any) {
      if (err.response?.data?.warning) {
        setDuplicateWarning(err.response.data.warning);
      } else {
        setFormError(err.response?.data?.error || "Failed to submit vendor application.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitApplication(false);
  };

  const vendorWorkflowSteps: WorkflowStep[] = [
    {
      id: "vendor-kyc",
      stepNumber: 1,
      label: "Legal & Tax KYC",
      title: "Legal & Tax KYC",
      subtitle: "Entity identity, CR & ZATCA VAT",
      state: activeStep === 1 ? "current" : "completed",
      onClick: () => goToStep(1),
    },
    {
      id: "vendor-supply",
      stepNumber: 2,
      label: "Supply Capabilities",
      title: "Supply Capabilities",
      subtitle: "Categories, logistics & lead times",
      state: activeStep === 2 ? "current" : activeStep > 2 ? "completed" : "upcoming",
      onClick: () => goToStep(2),
    },
    {
      id: "vendor-banking",
      stepNumber: 3,
      label: "Procurement & Banking",
      title: "Procurement & Banking",
      subtitle: "Payment terms, IBAN & liaison",
      state: activeStep === 3 ? "current" : activeStep > 3 ? "completed" : "upcoming",
      onClick: () => goToStep(3),
    },
    {
      id: "vendor-review",
      stepNumber: 4,
      label: "Approve & Register",
      title: "Approve & Register",
      subtitle: "Confirm & activate in vendor ledger",
      state: activeStep === 4 ? "current" : "upcoming",
      onClick: () => goToStep(4),
    },
    {
      id: "vendor-po",
      stepNumber: 5,
      label: "POs, GRN & AP Bills",
      title: "POs, GRN & AP Bills",
      subtitle: "Active procurement execution",
      state: "upcoming",
      href: "/procurement",
    },
  ];

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-semibold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin" />
          Loading vendor application record...
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16" data-testid="vendor-application-page">
      <FormError message={formError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Commercial & CRM", href: "/clients?type=VENDOR" },
              { label: "Vendors & Subcontractors", href: "/clients?type=VENDOR" },
              { label: isEdit ? "Edit Vendor Application" : "New Vendor Application" },
            ]}
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 flex items-center justify-center shrink-0">
              <Truck size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Update Vendor Profile" : "Vendor Qualification Application"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Onboard material, fleet, and equipment suppliers into the approved procurement vendor list.
              </p>
            </div>
          </div>
        </div>

        <Link
          to="/clients?type=VENDOR"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-brand-border bg-white text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-50 transition-colors self-start sm:self-auto shrink-0 whitespace-nowrap"
        >
          <ArrowLeft size={14} />
          Back to Vendors
        </Link>
      </div>

      {/* Dedicated Vendor Supply Workflow Stepper */}
      <div className="bg-white rounded-xl border border-brand-border p-5">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3 text-xs">
          <div className="flex items-center gap-2 text-slate-700 font-semibold">
            <span>Vendor Onboarding &amp; Supply Workflow</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-brand-purple">Stage {activeStep} of 4</span>
          </div>
          <span className="text-slate-500 font-medium">
            Procurement &amp; AP Master Compliance
          </span>
        </div>
        <WorkflowStepper steps={vendorWorkflowSteps} />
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
                void submitApplication(true);
              }}
              className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
            >
              Proceed &amp; Register Vendor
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
        {/* STAGE 1: Legal Identity & Tax KYC */}
        {activeStep === 1 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                <Building2 size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  1. Vendor Legal Entity &amp; Tax Registration
                </h2>
                <p className="text-xs text-slate-500">
                  Official supplier trade name, commercial registration, tax ID, and headquarters location.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Vendor Legal Entity Name *
                </label>
                <input
                  type="text"
                  name="name"
                  required
                  data-testid="vendor-name-input"
                  placeholder="e.g. Gulf Industrial Materials Trading Co."
                  value={formData.name}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="vendor-origin-scope" className="block text-xs font-medium text-slate-600 mb-1.5">
                  Supplier Jurisdiction *
                </label>
                <select
                  id="vendor-origin-scope"
                  name="originScope"
                  data-testid="vendor-origin-select"
                  value={formData.originScope}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="LOCAL">Local Supplier — KSA (مورد محلي)</option>
                  <option value="INTERNATIONAL">International Supplier (مورد دولي)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Vendor Status
                </label>
                <select
                  name="status"
                  value={formData.status}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="ACTIVE">Approved / Active</option>
                  <option value="ARCHIVED">Suspended / Archived</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  {isInternational ? "Trade License / Registration No." : "Saudi CR Number (10 Digits)"}
                </label>
                <div className="relative">
                  <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="crNumber"
                    data-testid="vendor-cr-input"
                    placeholder={isInternational ? "e.g. TL-990214-AE" : "e.g. 2050112233"}
                    value={formData.crNumber}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  {isInternational ? "Tax / TRN / VAT Number" : "ZATCA VAT Number (15 Digits)"}
                </label>
                <div className="relative">
                  <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="vatNumber"
                    data-testid="vendor-vat-input"
                    placeholder={isInternational ? "e.g. AE-100293847500003" : "e.g. 310293847500003"}
                    value={formData.vatNumber}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Dispatch / Orders Email
                </label>
                <div className="relative">
                  <Mail size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="email"
                    name="email"
                    placeholder="orders@supplier.sa"
                    value={formData.email}
                    onChange={handleFieldChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Supplier Telephone
                </label>
                <div className="relative">
                  <Phone size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    name="phone"
                    placeholder="+966 13 842 1100"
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
                      data-testid="vendor-country-input"
                      placeholder="e.g. UAE, Germany, Japan"
                      value={formData.country}
                      onChange={handleFieldChange}
                      className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Warehouse / Branch City
                </label>
                {isInternational ? (
                  <input
                    type="text"
                    name="city"
                    placeholder="e.g. Dubai, Munich"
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

              <div className={isInternational ? "md:col-span-2" : "md:col-span-3"}>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Yard / Warehouse Street Address
                </label>
                <input
                  type="text"
                  name="address"
                  placeholder="Industrial Area Phase 2, Warehouse 14, Yanbu"
                  value={formData.address}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* STAGE 2: Supply Categories & Logistics */}
        {activeStep === 2 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
                <Package size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  2. Approved Supply Categories &amp; Fulfillment Capabilities
                </h2>
                <p className="text-xs text-slate-500">
                  Specify commodity groups, fulfillment logistics, delivery lead times, and quality standards.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Supply Categories (Select at least one) *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {SUPPLY_CATEGORIES.map((category) => {
                  const selected = formData.supplyCategories.includes(category);
                  return (
                    <button
                      key={category}
                      type="button"
                      data-testid={`vendor-category-${category.slice(0, 12).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                      onClick={() => toggleSupplyCategory(category)}
                      className={`text-start px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? "bg-indigo-50 border-brand-purple text-brand-purple"
                          : "bg-white border-brand-border text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Standard Delivery Capability
                </label>
                <select
                  name="deliveryMode"
                  value={formData.deliveryMode}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="Direct to Site">Direct Delivery to Project Site</option>
                  <option value="GCM Central Yard">Delivery to GCM Central Warehouse</option>
                  <option value="Ex-Works Pickup">Ex-Works / Supplier Yard Pickup</option>
                  <option value="CIF / DDP Port">CIF / DDP Port Import</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Average Delivery Lead Time (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  name="leadTimeDays"
                  value={formData.leadTimeDays}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Quality / QA Certification
                </label>
                <select
                  name="qualityCertification"
                  value={formData.qualityCertification}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="ISO 9001 Certified">ISO 9001 Quality Management</option>
                  <option value="SASO / Aramco Approved Vendor">SASO / Aramco Approved Vendor</option>
                  <option value="OEM Authorized Distributor">OEM Authorized Distributor</option>
                  <option value="Standard Commercial Quality">Standard Commercial Supplier</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Catalogue / Equipment Fleet &amp; Warranty Notes
                </label>
                <textarea
                  name="supplyNotes"
                  rows={3}
                  placeholder="List key brands, minimum order quantities, or warranty coverage..."
                  value={formData.supplyNotes}
                  onChange={handleFieldChange}
                  className="w-full p-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* STAGE 3: Procurement Terms, Banking & Liaison */}
        {activeStep === 3 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-6">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                <CreditCard size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Procurement Settlement Terms, Banking &amp; Liaison
                </h2>
                <p className="text-xs text-slate-500">
                  Accounts payable terms, bank settlement details, and primary sales liaison contact.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  AP Payment Terms
                </label>
                <select
                  name="paymentTerms"
                  value={formData.paymentTerms}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                >
                  <option value="Immediate / COD">Immediate / Cash on Delivery</option>
                  <option value="Net 15 Days">Net 15 Days from GRN</option>
                  <option value="Net 30 Days">Net 30 Days from Invoice</option>
                  <option value="Net 45 Days">Net 45 Days from Invoice</option>
                  <option value="Net 60 Days">Net 60 Days from Invoice</option>
                  <option value="Letter of Credit (LC)">Letter of Credit (LC)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Approved Trade Credit Facility (SAR)
                </label>
                <input
                  type="text"
                  name="creditLimit"
                  value={formData.creditLimit}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Agreed Trade Discount (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  name="defaultDiscountPct"
                  value={formData.defaultDiscountPct}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono tabular-nums text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Beneficiary Bank Name
                </label>
                <input
                  type="text"
                  name="bankName"
                  placeholder="e.g. Saudi National Bank (SNB) / Al Rajhi"
                  value={formData.bankName}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  IBAN / Remittance Account Reference
                </label>
                <input
                  type="text"
                  name="iban"
                  placeholder="e.g. SA03 8000 0000 6080 1016 7519"
                  value={formData.iban}
                  onChange={handleFieldChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
            </div>

            {!isEdit && (
              <div className="border-t border-slate-100 pt-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <User size={15} className="text-brand-purple" />
                  <span>Primary Procurement / Sales Liaison Contact (Optional)</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Full Name</label>
                    <input
                      type="text"
                      name="contactName"
                      data-testid="vendor-contact-name"
                      placeholder="e.g. Khalid Al-Harbi"
                      value={formData.contactName}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Job Title</label>
                    <input
                      type="text"
                      name="contactRole"
                      value={formData.contactRole}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Direct Email</label>
                    <input
                      type="email"
                      name="contactEmail"
                      placeholder="khalid@supplier.sa"
                      value={formData.contactEmail}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Mobile / Phone</label>
                    <input
                      type="text"
                      name="contactPhone"
                      placeholder="+966 55 123 4567"
                      value={formData.contactPhone}
                      onChange={handleFieldChange}
                      className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 4: Application Review & Submit */}
        {activeStep === 4 && (
          <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                <CheckCircle2 size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  4. Review &amp; Submit Vendor Qualification
                </h2>
                <p className="text-xs text-slate-500">
                  Confirm legal registration, supply scope, and AP banking terms before activating the vendor account.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Legal &amp; Tax Profile
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Entity Name</span>
                  <span className="font-semibold text-slate-900 text-end">{formData.name || "—"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Jurisdiction</span>
                  <span className="font-medium text-slate-800">
                    {isInternational ? formData.country || "International" : "Saudi Arabia (Local)"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">CR / License</span>
                  <span className="font-mono font-semibold text-slate-900">{formData.crNumber || "—"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">VAT / Tax ID</span>
                  <span className="font-mono font-semibold text-slate-900">{formData.vatNumber || "—"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Location</span>
                  <span className="text-slate-800">{formData.city || "—"}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Supply Capabilities
                </div>
                <div>
                  <span className="text-slate-500 block mb-1">Approved Categories</span>
                  <p className="text-slate-800 font-medium leading-relaxed">
                    {formData.supplyCategories.join(" · ") || "—"}
                  </p>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Delivery Mode</span>
                  <span className="text-slate-800">{formData.deliveryMode}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Lead Time</span>
                  <span className="font-mono tabular-nums text-slate-800">{formData.leadTimeDays} days</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">QA Standard</span>
                  <span className="text-slate-800">{formData.qualityCertification}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  Settlement &amp; Liaison
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Payment Terms</span>
                  <span className="font-semibold text-slate-900">{formData.paymentTerms}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Credit Facility</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    SAR {Number(String(formData.creditLimit).replace(/,/g, "") || 0).toLocaleString("en-US")}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Trade Discount</span>
                  <span className="font-mono tabular-nums text-slate-900">{formData.defaultDiscountPct}%</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Bank / IBAN</span>
                  <span className="font-mono text-slate-800 truncate max-w-[180px]">
                    {formData.bankName || formData.iban || "—"}
                  </span>
                </div>
                {!isEdit && formData.contactName && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Primary Liaison</span>
                    <span className="text-slate-900 font-medium">{formData.contactName}</span>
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
                onClick={() => goToStep((activeStep - 1) as ApplicationStep)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <ArrowLeft size={14} />
                Previous Step
              </button>
            ) : (
              <Link
                to="/clients?type=VENDOR"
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
                data-testid="vendor-next-step-btn"
                onClick={() => goToStep((activeStep + 1) as ApplicationStep)}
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
                data-testid="vendor-submit-btn"
              >
                {isEdit ? "Update Approved Vendor" : "Approve & Register Vendor"}
              </ActionButton>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
