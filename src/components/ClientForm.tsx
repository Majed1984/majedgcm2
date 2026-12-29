import { hasPermission } from "../lib/erp-engines";
import { useSessionRole } from "../lib/roleContext";
import { partnerDirectoryType } from "../lib/navigation";
import { CLIENT_TYPE_OPTIONS, isVendorPartnerType, resolveClientScope } from "../lib/clientTypes";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link, useSearchParams } from "react-router-dom";
import { 
  Building2, ArrowLeft, Save, ShieldCheck, 
  AlertTriangle, UserCheck, CreditCard, MapPin, 
  Phone, Mail, Hash, FileText, Globe
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  ActionButton, 
  FormError, 
  WorkflowStepper, 
  WorkflowStep 
} from "./SharedComponents";

export default function ClientForm({ isEdit = false }: { isEdit?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const finance = hasPermission(useSessionRole(), "finance", "approve");
  const [collectors, setCollectors] = useState<{id:string; name:string}[]>([]);
  const [financeChanged, setFinanceChanged] = useState(false);
  useEffect(() => {
    if (finance) axios.get("/api/clients/finance/collectors").then(r => setCollectors(r.data)).catch(() => setCollectors([]));
  }, [finance]);
  const [searchParams] = useSearchParams();
  const requestedType = (searchParams.get("type") || "").toUpperCase();
  const initialType = requestedType === "INTERNATIONAL" ? "INTERNATIONAL" : "LOCAL";
  
  const [formData, setFormData] = useState({
    name: "",
    type: initialType,
    email: "",
    phone: "",
    vatNumber: "",
    crNumber: "",
    status: "ACTIVE",
    // Extended operational & credit control fields
    address: "",
    city: initialType === "INTERNATIONAL" ? "" : "Riyadh",
    country: initialType === "INTERNATIONAL" ? "" : "SA",
    paymentTerms: "Net 30 Days",
    creditUnlimited: false, collectorUserId: "",
    creditLimit: "500000",
    accountManager: "Commercial Director"
  });
  const [loadedLegacyType, setLoadedLegacyType] = useState<string | null>(null);

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(false);

  const SAUDI_CITIES = ["Riyadh", "Jeddah", "Dammam", "Jubail", "Yanbu", "Neom"];

  useEffect(() => {
    if (isEdit && id) {
      axios.get(`/api/clients/${id}`)
        .then((res) => {
          const rawType = res.data.type || "CLIENT";
          const isLegacyVendor = isVendorPartnerType(rawType) || rawType === "BOTH";
          const resolvedType = isLegacyVendor
            ? rawType
            : resolveClientScope(res.data) || "LOCAL";
          setLoadedLegacyType(isLegacyVendor ? rawType : null);
          setFormData({
            name: res.data.name || "",
            type: resolvedType,
            email: res.data.email || "",
            phone: res.data.phone || "",
            vatNumber: res.data.vatNumber || "",
            crNumber: res.data.crNumber || "",
            status: res.data.status || "ACTIVE",
            address: res.data.address || res.data.street || "",
            city: res.data.city || (resolvedType === "INTERNATIONAL" ? "" : "Riyadh"),
            country: res.data.country || (resolvedType === "INTERNATIONAL" ? "" : "SA"),
            paymentTerms: res.data.paymentTerms || "Net 30 Days",
            creditUnlimited: res.data.creditUnlimited === true, collectorUserId: res.data.collectorUserId || "",
            creditLimit:
              res.data.creditLimit !== undefined && res.data.creditLimit !== null
                ? String(res.data.creditLimit).replace(/,/g, "")
                : "500000",
            accountManager: res.data.accountManager || "Commercial Director"
          });
          setLoading(false);
        })
        .catch((err) => {
          console.warn(err);
          setFormError(err.response?.data?.error || "Failed to load client profile for editing");
          setLoading(false);
        });
    }
  }, [isEdit, id]);

  const isInternational = formData.type === "INTERNATIONAL";

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    if (name === "type") {
      setFormData((prev) => ({
        ...prev,
        type: value,
        country: value === "INTERNATIONAL" ? (prev.country === "SA" ? "" : prev.country) : "SA",
        city:
          value === "INTERNATIONAL"
            ? SAUDI_CITIES.includes(prev.city) ? "" : prev.city
            : prev.city || "Riyadh",
      }));
      setFormError(null);
      return;
    }
    setFormData({ ...formData, [name]: value });
    if (name === "vatNumber" || name === "crNumber") {
      setDuplicateWarning(null);
      setFormError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setDuplicateWarning(null);
    setFormError(null);

    const trimmedVat = formData.vatNumber.trim();
    const trimmedCr = formData.crNumber.trim();
    const trimmedCountry = formData.country.trim();
    if (isInternational) {
      if (trimmedVat && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedVat)) {
        setFormError("Invalid international Tax / VAT Number. Use 2 to 40 letters, digits, or standard separators.");
        setSaving(false);
        return;
      }
      if (trimmedCr && !/^[A-Za-z0-9\-/.\s]{2,40}$/.test(trimmedCr)) {
        setFormError("Invalid international Registration / CR Number. Use 2 to 40 letters, digits, or standard separators.");
        setSaving(false);
        return;
      }
    } else {
      if (trimmedVat && !/^3\d{13}3$/.test(trimmedVat)) {
        setFormError("Invalid Saudi VAT Number. Must be 15 digits starting and ending with '3' (e.g. 310123456700003).");
        setSaving(false);
        return;
      }
      if (trimmedCr && !/^\d{10}$/.test(trimmedCr)) {
        setFormError("Invalid Commercial Registration (CR) Number. Saudi CR must be exactly 10 digits.");
        setSaving(false);
        return;
      }
    }

    try {
      const payload = {
        ...(finance && financeChanged ? { creditUnlimited: formData.creditUnlimited, collectorUserId: formData.collectorUserId || null } : {}),
        name: formData.name.trim(),
        type: formData.type,
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        vatNumber: trimmedVat,
        crNumber: trimmedCr,
        street: (formData as any).address?.trim() || (formData as any).street?.trim() || undefined,
        city: (formData as any).city?.trim() || undefined,
        country: isInternational ? trimmedCountry || undefined : trimmedCountry || "SA",
        postalZone: (formData as any).postalCode?.trim() || (formData as any).postalZone?.trim() || undefined,
        buildingNumber: (formData as any).buildingNumber?.trim() || undefined,
        creditLimit: Number(String((formData as any).creditLimit ?? "0").replace(/,/g, "")) || 0,
        paymentTerms: (formData as any).paymentTerms || "Net 30 Days",
        status: formData.status,
        ignoreDuplicates
      };

      let res;
      if (isEdit && id) {
        res = await axios.put(`/api/clients/${id}`, payload);
      } else {
        res = await axios.post("/api/clients", payload);
      }

      const clientRecord = res.data;
      navigate(`/clients/${clientRecord.id || id}?type=${partnerDirectoryType(clientRecord.type || formData.type)}`);
    } catch (err: any) {
      if (err.response?.data?.warning) {
        setDuplicateWarning(err.response.data.warning);
      } else {
        setFormError(err.response?.data?.error || "Failed to commit partner record to ERP database");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleForceSubmit = () => {
    setIgnoreDuplicates(true);
    setTimeout(() => {
      const form = document.getElementById("partner-form") as HTMLFormElement;
      if (form) form.requestSubmit();
    }, 50);
  };

  const formWorkflowSteps: WorkflowStep[] = [
    {
      id: "kyc",
      stepNumber: 1,
      label: "Partner KYC & VAT Registration",
      title: "Partner KYC & VAT Registration",
      subtitle: isEdit ? "Update legal corporate identity" : "Register corporate commercial entity",
      description: isEdit ? "Update legal corporate identity" : "Register corporate commercial entity",
      state: "current",
      href: "#"
    },
    {
      id: "contacts",
      stepNumber: 2,
      label: "Stakeholder Contacts",
      title: "Stakeholder Contacts",
      subtitle: "Add focal persons & representatives",
      description: "Add focal persons & representatives",
      state: isEdit ? "completed" : "upcoming",
      href: `/clients?type=${partnerDirectoryType(formData.type)}`
    },
    {
      id: "rfqs",
      stepNumber: 3,
      label: "Enquiries & RFQs",
      title: "Enquiries & RFQs",
      subtitle: "Commercial intake & tender requisitions",
      description: "Commercial intake & tender requisitions",
      state: "upcoming",
      href: "/rfqs"
    },
    {
      id: "proposals",
      stepNumber: 4,
      label: "Proposals & Contracts",
      title: "Proposals & Contracts",
      subtitle: "Bid estimations & binding contracts",
      description: "Bid estimations & binding contracts",
      state: "upcoming",
      href: "/proposals"
    },
    {
      id: "projects",
      stepNumber: 5,
      label: "Projects, POs & Billing",
      title: "Projects, POs & Billing",
      subtitle: "Execution stages & ZATCA clearance",
      description: "Execution stages & ZATCA clearance",
      state: "upcoming",
      href: "/projects"
    }
  ];

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-brand-text-secondary">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Loading partner data for editing...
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
            { label: "Sales & CRM", href: `/clients?type=${partnerDirectoryType(formData.type)}` },
            { label: isVendorPartnerType(formData.type) ? "Vendors & Suppliers" : "Clients", href: `/clients?type=${partnerDirectoryType(formData.type)}` },
            { label: isEdit ? "Edit Client Profile" : "Register New Client" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Building2 size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {isEdit ? "Edit Client Profile" : "Register New Client"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Define local or international client classification, tax registration, payment terms, and communication channels.
              </p>
            </div>
          </div>
        </div>

        <Link 
          to={`/clients?type=${partnerDirectoryType(formData.type)}`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-brand-border bg-white text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-50 transition-colors self-start sm:self-auto shrink-0"
        >
          <ArrowLeft size={14} />
          Back to Directory
        </Link>
      </div>

      {/* Stepper Header */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Onboarding Protocol
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Step 1 of 5: Partner Profile
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Mandatory for ZATCA Tax Compliance
          </span>
        </div>
        <WorkflowStepper steps={formWorkflowSteps} />
      </div>

      {/* Duplicate Warning Alert */}
      {duplicateWarning && (
        <div className="w-full bg-amber-50/90 border border-amber-200 rounded-xl p-5 space-y-3 animate-fade-in">
          <div className="flex items-start gap-3">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={20} />
            <div className="space-y-1">
              <h4 className="text-xs font-semibold text-amber-950">Duplicate CR or VAT Registration Detected</h4>
              <p className="text-xs text-amber-800 leading-relaxed">{duplicateWarning}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 pt-1 ps-8">
            <button
              type="button"
              onClick={handleForceSubmit}
              className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold transition-all shadow-xs cursor-pointer"
            >
              Ignore Duplicate & Force Registration
            </button>
            <button
              type="button"
              onClick={() => setDuplicateWarning(null)}
              className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-lg text-xs font-semibold hover:bg-amber-100/50 cursor-pointer"
            >
              Review CR / VAT
            </button>
          </div>
        </div>
      )}

      {/* 3-Section Full-Width Form */}
      <form id="partner-form" onSubmit={handleSubmit} className="space-y-6">
        
        {/* SECTION 1: Corporate Identification */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Building2 size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                1. Corporate Identification & Registration
              </h3>
              <p className="text-xs text-slate-500">Legal entity names and official regulatory identifiers.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Corporate Entity Name (English / Arabic) *
              </label>
              <input 
                type="text" 
                name="name"
                required
                placeholder="e.g. Saudi Aramco Logistics / شركة أرامكو السعودية"
                value={formData.name}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label htmlFor="client-type-select" className="block text-xs font-medium text-slate-600 mb-1.5">
                Client Type *
              </label>
              <select
                id="client-type-select"
                name="type"
                data-testid="client-type-select"
                value={formData.type}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                {CLIENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.arabicLabel})
                  </option>
                ))}
                {isEdit && loadedLegacyType === "VENDOR" && (
                  <option value="VENDOR">Vendor / Supplier (المورد)</option>
                )}
                {isEdit && loadedLegacyType === "SUBCONTRACTOR" && (
                  <option value="SUBCONTRACTOR">Subcontractor (مقاول باطن)</option>
                )}
                {isEdit && loadedLegacyType === "BOTH" && (
                  <option value="BOTH">Both — Client &amp; Vendor (عميل ومورد)</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Account Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="ACTIVE">Active Account</option>
                <option value="ARCHIVED">Archived / Inactive</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                {isInternational ? "Company Registration / Trade License" : "Commercial Registry (CR) Code"}
              </label>
              <div className="relative">
                <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input 
                  type="text" 
                  name="crNumber"
                  placeholder={isInternational ? "e.g. REG-884120-UK" : "e.g. 1010234567"}
                  value={formData.crNumber}
                  onChange={handleChange}
                  className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                {isInternational ? "International Tax / VAT / TRN Number" : "15-Digit ZATCA Tax / VAT Number"}
              </label>
              <div className="relative">
                <Hash size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input 
                  type="text" 
                  name="vatNumber"
                  placeholder={isInternational ? "e.g. AE-100234567800003" : "e.g. 300123456700003"}
                  value={formData.vatNumber}
                  onChange={handleChange}
                  className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: Communication & Physical Address */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-brand-blue shrink-0">
              <MapPin size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                2. Communication & Physical Address
              </h3>
              <p className="text-xs text-slate-500">Corporate head office location and primary dispatch contact points.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Corporate Email Address
              </label>
              <div className="relative">
                <Mail size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input 
                  type="email" 
                  name="email"
                  placeholder="e.g. contact@aramco-logistics.sa"
                  value={formData.email}
                  onChange={handleChange}
                  className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Direct Telephone / Switchboard
              </label>
              <div className="relative">
                <Phone size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input 
                  type="text" 
                  name="phone"
                  placeholder="e.g. +966 11 456 7890"
                  value={formData.phone}
                  onChange={handleChange}
                  className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                {isInternational ? "City / Location" : "City / Branch Location"}
              </label>
              {isInternational ? (
                <input
                  type="text"
                  name="city"
                  placeholder="e.g. Dubai, London, Houston"
                  value={formData.city}
                  onChange={handleChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                />
              ) : (
                <select
                  name="city"
                  value={formData.city}
                  onChange={handleChange}
                  className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                >
                  <option value="Riyadh">Riyadh (الرياض)</option>
                  <option value="Jeddah">Jeddah (جدة)</option>
                  <option value="Dammam">Dammam / Khobar (الدمام / الخبر)</option>
                  <option value="Jubail">Jubail Industrial (الجبيل)</option>
                  <option value="Yanbu">Yanbu (ينبع)</option>
                  <option value="Neom">NEOM / Tabuk (نيوم / تبوك)</option>
                  {formData.city && !SAUDI_CITIES.includes(formData.city) && (
                    <option value={formData.city}>{formData.city}</option>
                  )}
                </select>
              )}
            </div>

            {isInternational && (
              <div>
                <label htmlFor="client-country-input" className="block text-xs font-medium text-slate-600 mb-1.5">
                  Country / Jurisdiction
                </label>
                <div className="relative">
                  <Globe size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    id="client-country-input"
                    type="text"
                    name="country"
                    data-testid="client-country-input"
                    placeholder="e.g. United Arab Emirates, UK, USA"
                    value={formData.country}
                    onChange={handleChange}
                    className="w-full h-10 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
                  />
                </div>
              </div>
            )}

            <div className="md:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Head Office Street Address & National Address
              </label>
              <input 
                type="text" 
                name="address"
                placeholder="e.g. Building 4820, King Abdulaziz Road, Al Murabba District, Postal Code 12613"
                value={formData.address}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>
          </div>
        </div>

        {/* SECTION 3: Commercial Terms & Credit Control */}
        <div className="bg-white rounded-xl border border-brand-border p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
              <CreditCard size={16} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                3. Commercial Terms & Credit Control
              </h3>
              <p className="text-xs text-slate-500">Invoicing payment schedule, approved credit limits, and assigned account manager.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Agreed Payment Terms
              </label>
              <select
                name="paymentTerms"
                value={formData.paymentTerms}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="Immediate / COD">Immediate Payment / Cash on Delivery</option>
                <option value="Net 15 Days">Net 15 Days</option>
                <option value="Net 30 Days">Net 30 Days</option>
                <option value="Net 60 Days">Net 60 Days</option>
                <option value="Net 90 Days">Net 90 Days (Board Approved)</option>
              </select>
            </div>

            {finance && <div className="space-y-3 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={formData.creditUnlimited}
                onChange={e => {setFinanceChanged(true); setFormData({...formData, creditUnlimited: e.target.checked});}} />Unlimited credit</label>
              <label className="block">Assigned collector
                <select className="mt-1 block w-full rounded-lg border p-2" value={formData.collectorUserId}
                  onChange={e => {setFinanceChanged(true); setFormData({...formData, collectorUserId:e.target.value});}}>
                  <option value="">Unassigned</option>
                  {collectors.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Approved Credit Limit (SAR)
              </label>
              <input 
                type="text" 
                name="creditLimit"
                placeholder="e.g. 500,000"
                value={formData.creditLimit}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm font-mono text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Assigned GCM Account Manager
              </label>
              <select
                name="accountManager"
                value={formData.accountManager}
                onChange={handleChange}
                className="w-full h-10 px-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
              >
                <option value="Commercial Director">Commercial Director</option>
                <option value="Senior Sales Executive">Senior Sales Executive</option>
                <option value="Key Accounts Lead">Key Accounts Lead</option>
                <option value="Procurement Manager">Procurement Manager</option>
              </select>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
          <Link to={`/clients?type=${partnerDirectoryType(formData.type)}`}>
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
            icon={Save}
          >
            {isEdit ? "Update Partner Dossier" : "Save & Register Partner"}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
