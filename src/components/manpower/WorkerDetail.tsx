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
  AlertCircle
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
import { shouldMask } from "../../lib/erp-engines";

export default function WorkerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [worker, setWorker] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("kyc");

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";
  const isFinancialMasked = shouldMask(activeRole, "payroll_salaries");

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
    { id: "iqama", label: "2. Iqama & Passports", icon: ShieldCheck },
    { id: "trade", label: "3. Trade Competency & Rates (SAR)", icon: DollarSign },
    { id: "placement", label: "4. Site Placement History", icon: Building2 },
    { id: "wps", label: "5. WPS Banking & Compensation", icon: CreditCard },
  ];

  const initials = `${worker.first_name?.[0] || ""}${worker.last_name?.[0] || ""}`.toUpperCase() || "WK";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb
            items={[
              { label: "Logistics & Resources" },
              { label: "Worker Master Registry", href: "/manpower/workers" },
              { label: worker.code || worker.full_name },
            ]}
          />
          <div className="flex items-center gap-3 mt-1.5">
            <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2">
              <span className="font-mono bg-indigo-50 border border-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg text-sm">
                {worker.code}
              </span>
              <span>{worker.full_name}</span>
            </h1>
            <StatusBadge
              status={worker.status || "ACTIVE"}
              variant={mapStatusVariant(worker.status)}
            />
          </div>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Nationality: <strong className="text-slate-800">{worker.nationality || "Expat"}</strong> • Trade: <strong className="text-slate-800">{worker.trade || "Tradesman"}</strong> • Skill: <strong className="text-slate-800">{worker.skill_level || "Skilled"}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate("/manpower/workers")}
          >
            Worker Directory
          </ActionButton>
          <ActionButton
            icon={Edit2}
            variant="secondary"
            onClick={() => navigate(`/manpower/workers/${worker.id}/edit`)}
          >
            Edit Profile
          </ActionButton>
          <ActionButton
            icon={Printer}
            variant="outline"
            onClick={() => window.print()}
          >
            Print Badge
          </ActionButton>
        </div>
      </div>

      {/* Stepper */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <WorkflowStepper steps={workerLifecycleSteps} />
      </div>

      {/* Worker Profile Header Card */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-brand-purple text-white font-black text-xl flex items-center justify-center shadow-md shadow-indigo-100 shrink-0">
            {initials}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">{worker.full_name}</h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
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
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Base Hourly Rate</span>
            <span className="text-base font-black font-mono text-brand-purple">
              {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.hourly_rate || 0).toFixed(2)}`}
            </span>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Basic Monthly Salary</span>
            <span className="text-base font-black font-mono text-slate-900">
              {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.base_salary || 0).toFixed(2)}`}
            </span>
          </div>
        </div>
      </div>

      {/* 5-Tab Segmented Workspace Bar */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
        <div className="flex overflow-x-auto border-b border-slate-200 bg-slate-50/70 p-2 gap-1.5 scrollbar-thin">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? "bg-brand-purple text-white shadow-xs font-black"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                }`}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Views */}
        <div className="p-6 bg-slate-50/40 min-h-[400px]">
          {activeTab === "kyc" && (
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">Master Personal & Emergency Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Full Legal Name</span>
                  <p className="font-bold text-slate-900 mt-1">{worker.full_name}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Nationality</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.nationality || "Saudi / Expat"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Date of Birth / Age</span>
                  <p className="font-bold text-slate-800 mt-1">{formatSafe(worker.date_of_birth, "MMM d, yyyy") || "—"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Gender & Blood Group</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.gender || "MALE"} • {worker.blood_group || "O+"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Official Mobile Phone</span>
                  <p className="font-mono font-bold text-slate-800 mt-1">{worker.phone || "—"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Email Address</span>
                  <p className="font-medium text-slate-800 mt-1">{worker.email || "—"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Emergency Contact Name</span>
                  <p className="font-bold text-slate-800 mt-1">{worker.emergency_contact_name || "—"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Emergency Phone</span>
                  <p className="font-mono font-bold text-slate-800 mt-1">{worker.emergency_contact_phone || "—"}</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "iqama" && (
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">Ministry Documents & Regulatory Clearance</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Saudi Residence Permit (Iqama)</span>
                  <p className="text-lg font-mono font-black text-slate-900">{worker.iqama_number || "Not on file"}</p>
                  <p className="text-xs text-slate-600">
                    Expiry Date: <strong>{formatSafe(worker.iqama_expiry, "MMM d, yyyy") || "Valid"}</strong>
                  </p>
                </div>

                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">International Passport</span>
                  <p className="text-lg font-mono font-black text-slate-900">{worker.passport_number || "Not on file"}</p>
                  <p className="text-xs text-slate-600">
                    Expiry Date: <strong>{formatSafe(worker.passport_expiry, "MMM d, yyyy") || "Valid"}</strong>
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "trade" && (
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">Trade Skill Classification & Standard Rates</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Primary Trade Skill</span>
                  <p className="font-bold text-slate-900 mt-1 text-sm">{worker.trade}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Skill Classification Tier</span>
                  <p className="font-bold text-brand-purple mt-1 text-sm">{worker.skill_level || "Certified Skilled"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Job Title Description</span>
                  <p className="font-bold text-slate-800 mt-1 text-sm">{worker.job_title || worker.trade}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Regular Hourly Rate</span>
                  <p className="font-mono font-black text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.hourly_rate || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Overtime Hourly Rate</span>
                  <p className="font-mono font-black text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.overtime_rate || 0).toFixed(2)}`}
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "placement" && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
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
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-400 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="px-5 py-3">Crew / Deployment Group</th>
                      <th className="px-5 py-3">Requisition Link</th>
                      <th className="px-5 py-3">Start Date</th>
                      <th className="px-5 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {worker.assignments.map((a: any) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3.5 font-bold text-slate-900">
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
              )}
            </div>
          )}

          {activeTab === "wps" && (
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">Saudi Wage Protection System (WPS) & Banking</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Designated Bank Name</span>
                  <p className="font-bold text-slate-900 mt-1">{worker.bank_name || "Al Rajhi Bank"}</p>
                </div>
                <div className="md:col-span-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">IBAN Number</span>
                  <p className="font-mono font-bold text-brand-purple text-sm mt-1">{worker.iban || "Not configured"}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Basic Monthly Salary</span>
                  <p className="font-mono font-bold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.base_salary || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Housing Allowance</span>
                  <p className="font-mono font-bold text-slate-900 text-sm mt-1">
                    {isFinancialMasked ? "***" : `SAR ${parseFloat(worker.housing_allowance || 0).toFixed(2)}`}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Transportation Allowance</span>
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
