import React, { useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { 
  User, 
  Shield, 
  CreditCard, 
  DollarSign, 
  ArrowLeft, 
  Save, 
  Briefcase, 
  Calendar, 
  Phone, 
  Mail, 
  Building2, 
  Layers 
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { getSafeActiveRole, isMaskedValue } from "../../lib/manpower-money";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep, 
  FormError, 
  ActionButton 
} from "../SharedComponents";

export default function WorkerForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [formData, setFormData] = useState({
    first_name: "",
    last_name: "",
    nationality: "",
    passport_number: "",
    passport_expiry: "",
    iqama_number: "",
    iqama_expiry: "",
    date_of_birth: "",
    gender: "MALE",
    blood_group: "O+",
    trade: "",
    job_title: "",
    skill_level: "SKILLED",
    status: "ACTIVE",
    email: "",
    phone: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    base_salary: "",
    hourly_rate: "",
    overtime_rate: "",
    housing_allowance: "",
    transportation_allowance: "",
    bank_name: "",
    iban: "",
    employmentType: "FREELANCER",
    isSaudiNational: false,
    allowanceEligible: true,
    hireDate: "",
    notes: "",
  });

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeRole = getSafeActiveRole();

  const workerLifecycleSteps: WorkflowStep[] = [
    { id: "kyc", stepNumber: 1, label: "Registration & KYC", title: "Registration & KYC", subtitle: "Identity & passport info", href: "#", state: "current" },
    { id: "iqama", stepNumber: 2, label: "Iqama & Ministry Verification", title: "Iqama Verification", subtitle: "Qiwa & Muqeem validity", href: "#", state: "upcoming" },
    { id: "trade", stepNumber: 3, label: "Trade Skill Certification", title: "Trade Certification", subtitle: "TUV / Aramco testing", href: "#", state: "upcoming" },
    { id: "placement", stepNumber: 4, label: "Site Placement & Gate Pass", title: "Site Placement", subtitle: "Crew roaster & mobilization", href: "#", state: "upcoming" },
    { id: "wps", stepNumber: 5, label: "Timesheets & WPS Payroll", title: "WPS Payroll", subtitle: "Wage protection disbursement", href: "#", state: "upcoming" }
  ];

  useEffect(() => {
    if (isEdit) {
      apiFetch(`/api/manpower/workers/${id}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((data) => {
          const formatDate = (dStr: string) => (dStr ? dStr.split("T")[0] : "");
          setFormData({
            first_name: data.first_name || "",
            last_name: data.last_name || "",
            nationality: data.nationality || "Indian",
            passport_number: data.passport_number || "",
            passport_expiry: formatDate(data.passport_expiry),
            iqama_number: data.iqama_number || "",
            iqama_expiry: formatDate(data.iqama_expiry),
            date_of_birth: formatDate(data.date_of_birth),
            gender: data.gender || "MALE",
            blood_group: data.blood_group || "O+",
            trade: data.trade || "Pipefitter",
            job_title: data.job_title || "",
            skill_level: data.skill_level || "SKILLED",
            status: data.status || "ACTIVE",
            email: data.email || "",
            phone: data.phone || "",
            emergency_contact_name: data.emergency_contact_name || "",
            emergency_contact_phone: data.emergency_contact_phone || "",
            base_salary: String(data.base_salary || "0"),
            hourly_rate: String(data.hourly_rate || "0"),
            overtime_rate: String(data.overtime_rate || "0"),
            housing_allowance: String(data.housing_allowance || "0"),
            transportation_allowance: String(data.transportation_allowance || "0"),
            bank_name: data.bank_name || "Al Rajhi Bank",
            iban: data.iban || "",
            employmentType: data.employmentType || "FREELANCER",
            isSaudiNational: Boolean(data.isSaudiNational),
            allowanceEligible: data.allowanceEligible !== false,
            hireDate: formatDate(data.hireDate),
            notes: data.notes || "",
          });
          setLoading(false);
        })
        .catch((err) => {
          console.error(err);
          setLoading(false);
        });
    }
  }, [id, isEdit, activeRole]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.first_name.trim() || !formData.last_name.trim()) {
      setFormError("First name and last name are required.");
      return;
    }

    setSaving(true);
    const method = isEdit ? "PUT" : "POST";
    const url = isEdit ? `/api/manpower/workers/${id}` : "/api/manpower/workers";

    try {
      // Omit masked ("Restricted") compensation/banking fields on edit so operational roles cannot corrupt or trigger 403
      const payload: Record<string, any> = { ...formData };
      if (isEdit) {
        for (const k of [
          "base_salary",
          "hourly_rate",
          "overtime_rate",
          "housing_allowance",
          "transportation_allowance",
          "other_allowances",
          "iban",
          "bank_name",
          "passport_number",
        ]) {
          if (isMaskedValue(payload[k])) {
            delete payload[k];
          }
        }
      }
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
        throw new Error(errData.error || "Failed to save worker record");
      }

      const saved = await res.json();
      navigate(`/manpower/workers/${saved.id || id}`);
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to save worker registry dossier.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none transition-all";

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <span className="text-slate-500 font-bold text-xs">Loading Worker Profile...</span>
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
            { label: "Worker Master Registry", href: "/manpower/workers" },
            { label: isEdit ? "Edit Profile" : "Register New Worker" },
          ]}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-2">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-brand-text-primary flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <User size={22} />
              </div>
              <span>{isEdit ? "Update Worker Profile Dossier" : "Register Skilled Worker Profile"}</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Maintain regulatory KYC records, Iqama/Passport expiries, Saudi WPS bank account information, and trade certifications
            </p>
          </div>
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/workers/${id}` : "/manpower/workers")}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* 5-step Lifecycle Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Worker Lifecycle Protocol</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              Qiwa / MOL Compliance Standard
            </span>
          </div>
        </div>
        <WorkflowStepper steps={workerLifecycleSteps} />
      </div>

      <FormError message={formError} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Personal Identity & KYC */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Shield size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              1. Personal Identity & Regulatory KYC
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                First Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="first_name"
                required
                placeholder="e.g. Tariq"
                value={formData.first_name}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Last / Family Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="last_name"
                required
                placeholder="e.g. Al-Mansoor"
                value={formData.last_name}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nationality
              </label>
              <input
                type="text"
                name="nationality"
                placeholder="e.g. Saudi / Indian / Filipino / Pakistani"
                value={formData.nationality}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Gender
              </label>
              <select
                name="gender"
                value={formData.gender}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                National ID / Iqama Number
              </label>
              <input
                type="text"
                name="iqama_number"
                placeholder="e.g. 2489102934"
                value={formData.iqama_number}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Iqama Expiry Date (Hijri/Gregorian)
              </label>
              <input
                type="date"
                name="iqama_expiry"
                value={formData.iqama_expiry}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Passport Number
              </label>
              <input
                type="text"
                name="passport_number"
                placeholder="e.g. N9812401"
                value={formData.passport_number}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Passport Expiry Date
              </label>
              <input
                type="date"
                name="passport_expiry"
                value={formData.passport_expiry}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Date of Birth
              </label>
              <input
                type="date"
                name="date_of_birth"
                value={formData.date_of_birth}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Blood Group
              </label>
              <select
                name="blood_group"
                value={formData.blood_group}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="AB+">AB+</option>
                <option value="AB-">AB-</option>
                <option value="O+">O+</option>
                <option value="O-">O-</option>
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Trade Competency & Employment */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Briefcase size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              2. Trade Competency & Employment Status
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Trade / Specialization <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="trade"
                required
                placeholder="e.g. Pipefitter / Certified Welder 6G"
                value={formData.trade}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Official Job Title
              </label>
              <input
                type="text"
                name="job_title"
                placeholder="e.g. Lead Mechanical Fabricator"
                value={formData.job_title}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Skill Level Tier
              </label>
              <select
                name="skill_level"
                value={formData.skill_level}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="MASTER">Master Craftsman</option>
                <option value="SKILLED">Certified Skilled</option>
                <option value="SEMI_SKILLED">Semi-Skilled</option>
                <option value="HELPER">General Helper</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Employment Placement Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="ACTIVE">Active Deployed</option>
                <option value="STANDBY">Available Reserve / Standby</option>
                <option value="ON_LEAVE">On Leave / Vacation</option>
                <option value="INACTIVE">Inactive / Blocked</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Official Contact Phone
              </label>
              <input
                type="text"
                name="phone"
                placeholder="e.g. +966 50 123 4567"
                value={formData.phone}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Email Address
              </label>
              <input
                type="email"
                name="email"
                placeholder="e.g. worker@gcm-contracting.com"
                value={formData.email}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Emergency Contact Name
              </label>
              <input
                type="text"
                name="emergency_contact_name"
                placeholder="e.g. Brother / Relative"
                value={formData.emergency_contact_name}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Emergency Phone Number
              </label>
              <input
                type="text"
                name="emergency_contact_phone"
                placeholder="e.g. +966 55 987 6543"
                value={formData.emergency_contact_phone}
                onChange={handleChange}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Section 3: Compensation & Banking (WPS Compliant) */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <DollarSign size={16} className="text-brand-purple" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              3. Compensation & Banking (Saudi WPS Compliant)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Basic Monthly Salary (SAR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="base_salary"
                value={formData.base_salary}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Base Hourly Rate (SAR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="hourly_rate"
                value={formData.hourly_rate}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Overtime Hourly Rate (SAR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="overtime_rate"
                value={formData.overtime_rate}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Housing Allowance (SAR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="housing_allowance"
                value={formData.housing_allowance}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Transportation Allowance (SAR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="transportation_allowance"
                value={formData.transportation_allowance}
                onChange={handleChange}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Authorized Bank Name
              </label>
              <input
                type="text"
                name="bank_name"
                placeholder="e.g. Al Rajhi Bank / SNB / Riyad Bank"
                value={formData.bank_name}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                International Bank Account Number (IBAN)
              </label>
              <input
                type="text"
                name="iban"
                placeholder="SA0000000000000000000000"
                value={formData.iban}
                onChange={handleChange}
                className={`${inputClass} font-mono uppercase`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Employment Classification (KSA Labor Law)
              </label>
              <select
                name="employmentType"
                value={formData.employmentType}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="EMPLOYEE">Direct Employee (GOSI + EOSB)</option>
                <option value="CONTRACTOR">External Contractor (No EOSB)</option>
                <option value="FREELANCER">Freelancer (Task / Hourly)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Hire / Joining Date (EOSB Basis)
              </label>
              <input
                type="date"
                name="hireDate"
                value={formData.hireDate}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div className="flex items-center gap-3 pt-5">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(formData.isSaudiNational)}
                  onChange={(e) => setFormData({ ...formData, isSaudiNational: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Saudi national — HR must review contribution category</span>
              </label>
            </div>

            <div className="flex items-center gap-3 pt-5">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(formData.allowanceEligible)}
                  onChange={(e) => setFormData({ ...formData, allowanceEligible: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Eligible for Housing/Transport Allowances</span>
              </label>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <ActionButton
            type="button"
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/workers/${id}` : "/manpower/workers")}
          >
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            icon={Save}
            variant="primary"
            loading={saving}
          >
            {saving ? "Saving Worker..." : (isEdit ? "Update Worker Profile" : "Register Skilled Worker")}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
