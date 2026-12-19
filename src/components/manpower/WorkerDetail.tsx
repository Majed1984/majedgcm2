import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  User, 
  ArrowLeft, 
  Edit2, 
  UserCheck, 
  Printer, 
  Calendar, 
  ShieldCheck, 
  DollarSign, 
  Clock, 
  Building2, 
  CheckCircle2, 
  FileText, 
  MapPin, 
  CreditCard,
  Phone,
  Mail,
  AlertCircle,
  Plus,
  Trash2,
  X
} from "lucide-react";
import { formatSafe } from "../../lib/dateUtils";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep, 
  StatusBadge, 
  EmptyState, 
  ActionButton 
} from "../SharedComponents";
import { shouldMask, hasPermission } from "../../lib/erp-engines";

const CERT_TYPE_LABELS: Record<string, string> = {
  IQAMA: "Saudi Iqama (Jawazat)",
  AJEER: "Ajeer Permit (Qiwa)",
  QIWA: "Qiwa Contract",
  GATE_PASS: "Aramco / SABIC / RC Gate Pass",
  MEDICAL: "Medical Fitness Certificate",
  SAFETY_H2S: "Safety / H2S Training",
  TRADE_TUV: "TUV / Trade Competency Cert",
  DRIVING_LICENSE: "Heavy Equipment / Driving License",
};

export default function WorkerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [worker, setWorker] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("kyc");
  const [showCertModal, setShowCertModal] = useState(false);
  const [certError, setCertError] = useState("");
  const [certSaving, setCertSaving] = useState(false);
  const [certForm, setCertForm] = useState({
    certType: "AJEER",
    certNumber: "",
    issuingAuthority: "",
    issueDate: "",
    expiryDate: "",
    notes: "",
  });

  const activeRole = sessionRoleValue();
  const isFinancialMasked = shouldMask(activeRole, "payroll_salaries");
  const canEditManpower = hasPermission(activeRole, "manpower", "edit");

  const fetchWorker = () => {
    setLoading(true);
    apiFetch(`/api/manpower/workers/${id}`, {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => {
        if (!res.ok) throw new Error("Worker profile not found");
        return res.json();
      })
      .then((data) => {
        setWorker(data);
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setWorker(null);
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchWorker();
  }, [id, activeRole]);

  const handleAddCertification = async (e: React.FormEvent) => {
    e.preventDefault();
    setCertError("");
    setCertSaving(true);
    try {
      const res = await apiFetch(`/api/manpower/workers/${id}/certifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify(certForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add certification");
      setShowCertModal(false);
      setCertForm({ certType: "AJEER", certNumber: "", issuingAuthority: "", issueDate: "", expiryDate: "", notes: "" });
      fetchWorker();
    } catch (err: any) {
      setCertError(err.message || "Failed to save certification");
    } finally {
      setCertSaving(false);
    }
  };

  const [confirmDeleteCertId, setConfirmDeleteCertId] = useState<string | null>(null);
  const [certActionError, setCertActionError] = useState<string | null>(null);

  const handleDeleteCertification = async (certId: string) => {
    if (confirmDeleteCertId !== certId) {
      setConfirmDeleteCertId(certId);
      return;
    }
    setCertActionError(null);
    try {
      const res = await apiFetch(`/api/manpower/certifications/${certId}`, {
        method: "DELETE",
        headers: { "x-user-role": activeRole },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setCertActionError(err.error || "Failed to delete certification");
      } else {
        setConfirmDeleteCertId(null);
        fetchWorker();
      }
    } catch (err: any) {
      console.error(err);
      setCertActionError(err?.message || "Failed to delete certification");
    }
  };

  const workerLifecycleSteps: WorkflowStep[] = [
    { id: "kyc", stepNumber: 1, label: "Registration & KYC", title: "Registration & KYC", subtitle: "Identity & personal dossier", href: "#", state: "completed" },
    { id: "iqama", stepNumber: 2, label: "Iqama & Ministry Verification", title: "Iqama Verification", subtitle: "Qiwa & Muqeem active", href: "#", state: "completed" },
    { id: "trade", stepNumber: 3, label: "Trade Skill Certification", title: "Trade Certification", subtitle: "Certified skill tier", href: "#", state: "completed" },
    { id: "placement", stepNumber: 4, label: "Site Placement & Gate Pass", title: "Site Placement", subtitle: "Assigned crew roaster", href: "#", state: worker?.assignments?.some((a: any) => a.status === 'ACTIVE') ? 'completed' : 'current' },
    { id: "wps", stepNumber: 5, label: "Timesheets & WPS Payroll", title: "WPS Payroll", subtitle: "Wage protection disbursement", href: "#", state: "upcoming" }
  ];

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center p-12">
        <div className="w-8 h-8 border-4 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!worker) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Worker Master Registry", href: "/manpower/workers" }, { label: "Not Found" }]} />
        <EmptyState
          title="Worker Profile Not Found"
          description="The requested skilled worker profile could not be located."
          icon={User}
          action={
            <ActionButton
              icon={ArrowLeft}
              variant="primary"
              onClick={() => navigate("/manpower/workers")}
            >
              Back to Worker Directory
            </ActionButton>
          }
        />
      </div>
    );
  }

  const mapStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
        return "success";
      case "STANDBY":
      case "AVAILABLE":
        return "info";
      case "ON_LEAVE":
      case "VACATION":
        return "warning";
      case "TERMINATED":
      case "BLOCKED":
        return "error";
      default:
        return "neutral";
    }
  };

  const tabs = [
    { id: "kyc", label: "1. Master Profile & KYC", icon: User },
    { id: "iqama", label: `2. KSA Compliance & Certs (${worker.certifications?.length || 0})`, icon: ShieldCheck },
    { id: "trade", label: "3. Trade Competency & Rates (SAR)", icon: DollarSign },
    { id: "placement", label: "4. Site Placement History", icon: Building2 },
    { id: "wps", label: "5. WPS Banking & Compensation", icon: CreditCard },
  ];

  const deploymentBadgeVariant = (depStatus: string): "success" | "info" | "warning" | "neutral" => {
    const s = String(depStatus || "BENCH").toUpperCase();
    if (s === "MOBILIZED") return "success";
    if (s === "ALLOCATED") return "info";
    if (s === "DEMOBILIZED") return "warning";
    return "neutral";
  };

  const initials = `${worker.first_name?.[0] || ""}${worker.last_name?.[0] || ""}`.toUpperCase() || "WK";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "Logistics & Resources" },
              { label: "Worker Master Registry", href: "/manpower/workers" },
              { label: worker.code || worker.full_name },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5 mt-1.5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 flex flex-wrap items-center gap-2">
              <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg text-xs sm:text-sm font-semibold">
                {worker.code}
              </span>
              <span>{worker.full_name}</span>
            </h1>
            <StatusBadge
              status={`HR: ${worker.status || "ACTIVE"}`}
              variant={mapStatusVariant(worker.status)}
            />
            <StatusBadge
              status={`Site: ${worker.deploymentStatus || "BENCH"}`}
              variant={deploymentBadgeVariant(worker.deploymentStatus)}
            />
            {worker.complianceStatus === "NON_COMPLIANT" && (
              <StatusBadge status="Expired Cert" variant="error" />
            )}
            {worker.complianceStatus === "EXPIRING_SOON" && (
              <StatusBadge status="Cert Expiring" variant="warning" />
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Nationality: <strong className="text-slate-800 font-semibold">{worker.nationality || "Expat"}</strong> • Trade: <strong className="text-slate-800 font-semibold">{worker.trade || "Tradesman"}</strong> • Skill: <strong className="text-slate-800 font-semibold">{worker.skill_level || "Skilled"}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate("/manpower/workers")}
          >
            Worker Directory
          </ActionButton>
          <ActionButton
            icon={Edit2}
            variant="outline"
            onClick={() => navigate(`/manpower/workers/${worker.id}/edit`)}
          >
            Edit Profile
          </ActionButton>
          <ActionButton
            icon={Printer}
            variant="outline"
            onClick={async () => {
              const res = await apiFetch(`/api/manpower/workers/${worker.id}/gate-pass-pdf`, {
                headers: { "x-user-role": activeRole },
              });
              if (res.ok) {
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                window.open(url, "_blank");
              }
            }}
          >
            Gate Pass Badge PDF
          </ActionButton>
          <ActionButton
            icon={FileText}
            variant="outline"
            onClick={async () => {
              const res = await apiFetch(`/api/manpower/workers/${worker.id}/deployment-letter-pdf`, {
                headers: { "x-user-role": activeRole },
              });
              if (res.ok) {
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                window.open(url, "_blank");
              }
            }}
          >
            Deployment Letter PDF
          </ActionButton>
        </div>
      </div>

      {/* Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <WorkflowStepper steps={workerLifecycleSteps} />
      </div>

      {/* Worker Profile Header Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-brand-purple text-white font-semibold text-xl flex items-center justify-center shadow-md shadow-indigo-100 shrink-0">
            {initials}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">{worker.full_name}</h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                {worker.job_title || worker.trade}
              </span>
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-3">
              <span>Iqama: <strong className="font-mono text-slate-800">{worker.iqama_number || "Verified"}</strong></span>
              <span>•</span>
              <span>Passport: <strong className="font-mono text-slate-800">{worker.passport_number || "—"}</strong></span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-6 border-t sm:border-t-0 sm:border-l border-slate-100 pt-4 sm:pt-0 sm:pl-6 text-xs">
          <div>
            <span className="text-[11px] uppercase font-bold text-slate-400 block">Base Hourly Rate</span>
            <span className="text-base font-semibold font-mono text-brand-purple">
              {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.hourly_rate || 0).toFixed(2)}`}
            </span>
          </div>
          <div>
            <span className="text-[11px] uppercase font-bold text-slate-400 block">Basic Monthly Salary</span>
            <span className="text-base font-semibold font-mono text-slate-900">
              {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.base_salary || 0).toFixed(2)}`}
            </span>
          </div>
        </div>
      </div>

      {/* 5-Tab Segmented Workspace Bar */}
      <div className="space-y-4">
        <div className="bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Views */}
        <div className="min-w-0">
          {activeTab === "kyc" && (
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">Master Personal & Emergency Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Full Legal Name</span>
                  <p className="font-bold text-slate-900 mt-1">{worker.full_name}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Nationality</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.nationality || "Saudi / Expat"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Date of Birth / Age</span>
                  <p className="font-bold text-slate-800 mt-1">{formatSafe(worker.date_of_birth, "MMM d, yyyy") || "—"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Gender & Blood Group</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.gender || "MALE"} • {worker.blood_group || "O+"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Official Mobile Phone</span>
                  <p className="font-mono font-bold text-slate-800 mt-1">{worker.phone || "—"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Email Address</span>
                  <p className="font-medium text-slate-800 mt-1">{worker.email || "—"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Emergency Contact Name</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.emergency_contact_name || "—"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Emergency Phone</span>
                  <p className="font-mono font-bold text-slate-800 mt-1">{worker.emergency_contact_phone || "—"}</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "iqama" && (
            <div className="space-y-5">
              <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">Primary Identity Documents</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <span className="text-[11px] uppercase font-bold text-slate-400 block">Saudi Residence Permit (Iqama)</span>
                    <p className="text-lg font-mono font-semibold text-slate-900">{worker.iqama_number || "Not on file"}</p>
                    <p className="text-xs text-slate-600">
                      Expiry Date: <strong>{formatSafe(worker.iqama_expiry, "MMM d, yyyy") || "—"}</strong>
                    </p>
                  </div>

                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <span className="text-[11px] uppercase font-bold text-slate-400 block">International Passport</span>
                    <p className="text-lg font-mono font-semibold text-slate-900">{worker.passport_number || "Not on file"}</p>
                    <p className="text-xs text-slate-600">
                      Expiry Date: <strong>{formatSafe(worker.passport_expiry, "MMM d, yyyy") || "—"}</strong>
                    </p>
                  </div>
                </div>
              </div>

              {/* KSA Compliance & Site Certifications Ledger */}
              <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                      KSA Statutory &amp; Plant Certifications (Ajeer, Aramco/SABIC Gate Pass, Medical, H2S, TUV)
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Automated expiry monitoring feeds the Manpower Control Tower compliance radar
                    </p>
                  </div>
                  {canEditManpower && (
                    <ActionButton
                      icon={Plus}
                      variant="primary"
                      onClick={() => {
                        setCertError("");
                        setShowCertModal(true);
                      }}
                    >
                      Add Certification
                    </ActionButton>
                  )}
                </div>

                {(!worker.certifications || worker.certifications.length === 0) ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No Ajeer, Gate Pass, Medical, or TUV certifications recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="py-3 px-4">Certification Type</th>
                          <th className="py-3 px-4">Number / Ref</th>
                          <th className="py-3 px-4">Issuing Authority</th>
                          <th className="py-3 px-4">Expiry Date</th>
                          <th className="py-3 px-4">Compliance</th>
                          {canEditManpower && <th className="py-3 px-4 text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {worker.certifications.map((c: any) => (
                          <tr key={c.id} className="hover:bg-slate-50/60">
                            <td className="py-3 px-4 font-bold text-slate-900">
                              {CERT_TYPE_LABELS[c.certType] || c.certType}
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-700">{c.certNumber || "—"}</td>
                            <td className="py-3 px-4 text-slate-600">{c.issuingAuthority || "—"}</td>
                            <td className="py-3 px-4 font-mono font-semibold text-slate-800">
                              {c.expiryDate ? formatSafe(c.expiryDate, "yyyy-MM-dd") : "No Expiry"}
                            </td>
                            <td className="py-3 px-4">
                              <StatusBadge
                                status={String(c.status || "VALID").replace("_", " ")}
                                variant={
                                  c.status === "EXPIRED" || c.status === "REVOKED"
                                    ? "error"
                                    : c.status === "EXPIRING_SOON"
                                      ? "warning"
                                      : "success"
                                }
                              />
                            </td>
                            {canEditManpower && (
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCertification(c.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Delete certification"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {showCertModal && (
                <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
                  <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-md max-h-[90vh] overflow-y-auto">
                    <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                      <h4 className="text-sm font-bold text-slate-900">Add KSA Compliance Certification</h4>
                      <button
                        type="button"
                        onClick={() => setShowCertModal(false)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <form onSubmit={handleAddCertification} className="p-5 space-y-3.5 text-xs">
                      {certError && (
                        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                          {certError}
                        </div>
                      )}
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Certification Type *</label>
                        <select
                          value={certForm.certType}
                          onChange={(e) => setCertForm({ ...certForm, certType: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          {Object.entries(CERT_TYPE_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Certificate / Permit #</label>
                          <input
                            type="text"
                            placeholder="e.g. AJ-2026-88412"
                            value={certForm.certNumber}
                            onChange={(e) => setCertForm({ ...certForm, certNumber: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Issuing Authority</label>
                          <input
                            type="text"
                            placeholder="e.g. Saudi Aramco / Qiwa"
                            value={certForm.issuingAuthority}
                            onChange={(e) => setCertForm({ ...certForm, issuingAuthority: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Issue Date</label>
                          <input
                            type="date"
                            value={certForm.issueDate}
                            onChange={(e) => setCertForm({ ...certForm, issueDate: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Expiry Date *</label>
                          <input
                            type="date"
                            required
                            value={certForm.expiryDate}
                            onChange={(e) => setCertForm({ ...certForm, expiryDate: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Notes</label>
                        <input
                          type="text"
                          placeholder="Plant zone / renewal remarks"
                          value={certForm.notes}
                          onChange={(e) => setCertForm({ ...certForm, notes: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                        <ActionButton type="button" variant="outline" onClick={() => setShowCertModal(false)}>
                          Cancel
                        </ActionButton>
                        <ActionButton type="submit" variant="primary" disabled={certSaving}>
                          {certSaving ? "Saving..." : "Save Certification"}
                        </ActionButton>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "trade" && (
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">Trade Skill Classification & Standard Rates</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Primary Trade Skill</span>
                  <p className="font-bold text-slate-900 mt-1 text-sm">{worker.trade}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Skill Classification Tier</span>
                  <p className="font-bold text-brand-purple mt-1 text-sm">{worker.skill_level || "Certified Skilled"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Job Title Description</span>
                  <p className="font-bold text-slate-800 mt-1 text-sm">{worker.job_title || worker.trade}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Regular Hourly Rate</span>
                  <p className="font-mono font-semibold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.hourly_rate || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Overtime Hourly Rate</span>
                  <p className="font-mono font-semibold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.overtime_rate || 0).toFixed(2)}`}
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "placement" && (
            <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">Historical & Active Worksite Placements</h4>
              </div>
              {(!worker.assignments || worker.assignments.length === 0) ? (
                <EmptyState
                  title="No Site Placements Recorded"
                  description="Worker has not been assigned to an active crew deployment group yet."
                  icon={Building2}
                />
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full text-start text-xs border-collapse">
                  <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-5 py-3 text-start">Crew / Deployment Group</th>
                      <th className="px-5 py-3 text-start">Requisition Link</th>
                      <th className="px-5 py-3 text-start">Start Date</th>
                      <th className="px-5 py-3 text-start">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {worker.assignments.map((a: any) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3.5 font-semibold text-slate-900">
                          {a.deployment_group?.name || "General Crew"}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-brand-purple">
                          {a.requirement?.code || a.requirement?.request_title || "Direct Requisition"}
                        </td>
                        <td className="px-5 py-3.5 text-slate-500 font-medium">
                          {formatSafe(a.start_date, "MMM d, yyyy")}
                        </td>
                        <td className="px-5 py-3.5">
                          <StatusBadge status={a.status || "ACTIVE"} variant={a.status === "ACTIVE" ? "success" : "neutral"} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          )}

          {activeTab === "wps" && (
            <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800">Saudi Wage Protection System (WPS) & Banking</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Designated Bank Name</span>
                  <p className="font-bold text-slate-900 mt-1">{worker.bank_name || "Al Rajhi Bank"}</p>
                </div>
                <div className="md:col-span-2">
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">IBAN Number</span>
                  <p className="font-mono font-bold text-brand-purple text-sm mt-1">{worker.iban || "Not configured"}</p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Basic Monthly Salary</span>
                  <p className="font-mono font-bold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.base_salary || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Housing Allowance</span>
                  <p className="font-mono font-bold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.housing_allowance || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] uppercase font-bold text-slate-400 block">Transportation Allowance</span>
                  <p className="font-mono font-bold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.transportation_allowance || 0).toFixed(2)}`}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
