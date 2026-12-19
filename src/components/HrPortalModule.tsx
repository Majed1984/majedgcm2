import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import {sessionEpoch} from "../lib/authUtils";
import HrCompensationReview from "./HrCompensationReview";
import HrEmployeeRegistry from "./HrEmployeeRegistry";
import { Link, Navigate, useLocation } from "react-router-dom";
import { canAccessHrSection, defaultHrSection, hrSectionPath, resolveHrSection, loadHrSectionData, type HrSection } from "../lib/hrWorkspace";
import React, { useState, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import {
  UserCheck,
  Calendar,
  ShieldCheck,
  CreditCard,
  FileText,
  Download,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Plus,
  RefreshCw,
  Building2,
  Briefcase,
  Calculator,
  Mail,
  Users,
  Wallet,
  KeyRound,
} from "lucide-react";
import { formatSafe } from "../lib/dateUtils";
import { hasPermission, shouldMask } from "../lib/erp-engines";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
  FormSuccess,
} from "./SharedComponents";

type TabId = HrSection;

const formatSAR = (val: unknown) => {
  if (typeof val === "string" && val.toLowerCase().includes("restrict")) return "SAR [RESTRICTED]";
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "SAR 0.00";
  return `SAR ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export default function HrPortalModule() {
  const currentRole = sessionRoleValue() || "Viewer";
  const requestVersion = useRef(0);
  const sessionToken = sessionEpoch();
  const location = useLocation();
  const requestedSection = resolveHrSection(location.pathname);
  const isWorkspaceRoot = location.pathname === "/hr" || location.pathname === "/hr/";
  const activeTab = isWorkspaceRoot ? defaultHrSection(currentRole) : requestedSection || "PORTAL";
  const canManage = hasPermission(currentRole, "hr", "manage");
  const canStatutory = hasPermission(currentRole, "hr", "statutory");
  const isHrOrAdmin = canManage || canStatutory;
  const canAccessSection = Boolean(!isWorkspaceRoot && requestedSection && canAccessHrSection(currentRole, activeTab));

  const [pageCursors,setPageCursors]=useState<Record<string,string>>({});
  const [workerSearch,setWorkerSearch]=useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Core data states
  const [portalData, setPortalData] = useState<any>(null);
  const [workers, setWorkers] = useState<any[]>([]);
  const [selectedPortalWorkerId, setSelectedPortalWorkerId] = useState<string>("");
  const [leaves, setLeaves] = useState<any[]>([]);
  const [gosiReport, setGosiReport] = useState<any>(null);
  const [selectedEosbWorkerId, setSelectedEosbWorkerId] = useState<string>("");
  const [eosbResult, setEosbResult] = useState<any>(null);
  const [loans, setLoans] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [emailConflicts, setEmailConflicts] = useState<{ count: number; conflicts: any[] }>({ count: 0, conflicts: [] });

  // Form states
  const [leaveForm, setLeaveForm] = useState({
    workerId: "",
    leaveType: "ANNUAL",
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
    reason: "",
  });

  const [loanForm, setLoanForm] = useState({
    workerId: "",
    loanType: "ADVANCE",
    principalAmount: "2000",
    monthlyInstallment: "500",
    reason: "",
  });

  const [adjForm, setAdjForm] = useState({
    workerId: "",
    adjustmentType: "PENALTY",
    effectiveDate: formatSafe(new Date(), "yyyy-MM-dd"),
    amount: "250",
    reason: "",
  });

  const [contractForm, setContractForm] = useState({
    workerId: "",
    contractType: "FIXED_TERM",
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    basicSalary: "4500",
    housingAllowance: "1125",
    transportAllowance: "450",
    notes: "",
  });

  const [provisionForm, setProvisionForm] = useState({
    workerId: "",
    email: "",
    password: "",
    portalRole: "Viewer",
  });

  const loadAll = useCallback(async () => {
    const version = ++requestVersion.current;
    const ownsResponse = () => requestVersion.current === version && (sessionEpoch()) === sessionToken;
    setLoading(true);
    setError(null);
    try {
      setPortalData(null);
      setWorkers([]); setLeaves([]); setGosiReport(null); setLoans([]); setAdjustments([]);
      setContracts([]); setEmailConflicts({ count: 0, conflicts: [] }); setEosbResult(null);
      if (!canAccessSection) return;
      const cursors: Record<string,string> = {};
      const data = await loadHrSectionData(activeTab, currentRole, async url => { const response=await axios.get(url,{ params: url.endsWith('/workers') ? { search:workerSearch } : {} }); cursors[url]=response.headers?.['x-next-cursor']||''; return response; },
        activeTab === "PORTAL" ? selectedPortalWorkerId || undefined : undefined);
      if (!ownsResponse()) return;
      setPageCursors(cursors);
      setPortalData(data.portal || null);
      setLeaves(Array.isArray(data.leaves) ? data.leaves : []);
      const wList = Array.isArray(data.workers) ? data.workers : data.workers?.items || [];
      setWorkers(wList);
      setGosiReport(data.gosi || null);
      setLoans(Array.isArray(data.loans) ? data.loans : []);
      setAdjustments(Array.isArray(data.adjustments) ? data.adjustments : []);
      setContracts(Array.isArray(data.contracts) ? data.contracts : []);
      setEmailConflicts(data.conflicts || { count: 0, conflicts: [] });
      if (activeTab === "GOSI_EOSB" && canManage) {
        const eosbWorkerId = selectedEosbWorkerId || wList[0]?.id;
        if (eosbWorkerId) {
          if (!selectedEosbWorkerId) setSelectedEosbWorkerId(eosbWorkerId);
          const eosb = await axios.get(`/api/hr/eosb/${encodeURIComponent(eosbWorkerId)}`);
          if (ownsResponse()) setEosbResult(eosb.data);
        }
      }
    } catch (e: any) {
      if (ownsResponse()) setError(e.response?.data?.error || "Failed to load HR & Employee Portal data.");
    } finally {
      if (ownsResponse()) setLoading(false);
    }
  }, [activeTab, currentRole, sessionToken, canAccessSection, canManage, selectedPortalWorkerId, selectedEosbWorkerId, workerSearch]);

  useEffect(() => {
    loadAll();
    return () => { requestVersion.current++; };
  }, [loadAll]);
  useEffect(() => { setSelectedPortalWorkerId(""); }, [currentRole, sessionToken]);

  const loadMore = async (url: string) => {
    setError(null);setLoading(true);
    try {
      const response=await axios.get(url,{params:{cursor:pageCursors[url],...(url.endsWith('/workers')?{search:workerSearch}:{})}});
      const setters: Record<string,React.Dispatch<React.SetStateAction<any[]>>>={ '/api/hr/workers':setWorkers,'/api/hr/leaves':setLeaves,'/api/hr/loans':setLoans,'/api/hr/adjustments':setAdjustments,'/api/hr/contracts':setContracts };
      setters[url]?.(previous=>[...previous,...response.data.filter((row:any)=>!previous.some(existing=>existing.id===row.id))]);
      setPageCursors(previous=>({...previous,[url]:response.headers?.['x-next-cursor']||''}));
    } catch(e:any){setError(e.response?.data?.error||'Unable to load more records.');} finally {setLoading(false);}
  };

  const handleDownloadPayslipPdf = async (payslipId: string) => {
    try {
      const resourcePath = `/api/payroll/payslips/${payslipId}/pdf`;
      const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
      const scopedToken = tokenRes.data.downloadToken;
      window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank");
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to generate secure payslip download link.");
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const payload = {
        ...leaveForm,
        workerId: leaveForm.workerId || portalData?.worker?.id || undefined,
      };
      const res = await axios.post("/api/hr/leaves", payload);
      setSuccess(`Leave request ${res.data.code} submitted (${res.data.days} days, est. vacation pay ${formatSAR(res.data.paidSalary)}).`);
      setLeaveForm((f) => ({ ...f, reason: "" }));
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to submit leave request.");
    }
  };

  const handleReviewLeave = async (leaveId: string, status: "APPROVED" | "REJECTED") => {
    setError(null);
    setSuccess(null);
    try {
      await axios.put(`/api/hr/leaves/${leaveId}/review`, { status });
      setSuccess(`Leave request marked as ${status}.`);
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to review leave request.");
    }
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/hr/loans", {
        workerId: loanForm.workerId,
        loanType: loanForm.loanType,
        principalAmount: Number(loanForm.principalAmount),
        monthlyInstallment: Number(loanForm.monthlyInstallment),
        reason: loanForm.reason,
      });
      const jvCode = res.data?.journalEntry?.code;
      setSuccess(
        `Issued ${res.data.loanType} ${res.data.code} (${formatSAR(res.data.principalAmount)}).${jvCode ? ` Posted GL Journal ${jvCode} (Dr 1250 / Cr 1010).` : ""}`
      );
      setLoanForm((f) => ({ ...f, reason: "" }));
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue worker loan/advance.");
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/hr/adjustments", {
        workerId: adjForm.workerId,
        adjustmentType: adjForm.adjustmentType,
        effectiveDate: adjForm.effectiveDate,
        amount: Number(adjForm.amount),
        reason: adjForm.reason,
      });
      setSuccess(`Logged ${res.data.adjustmentType} ${res.data.code} (${formatSAR(res.data.amount)}). Will apply to an eligible reviewed payroll run on or after its effective date.`);
      setAdjForm((f) => ({ ...f, reason: "" }));
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to log payroll adjustment.");
    }
  };

  const handleLoanAction = async (loanId: string, action: "PAUSE" | "RESUME" | "SETTLE") => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.put(`/api/hr/loans/${loanId}`, { action });
      const code = res.data?.loan?.code || res.data?.code || "Loan";
      if (action === "SETTLE") {
        setSuccess(`${code} settled early — GL posted (Dr 1010 Cash / Cr 1250 Employee Loans) and balance zeroed.`);
      } else {
        setSuccess(`${code} status updated to ${res.data?.loan?.status || (action === "PAUSE" ? "PAUSED" : "ACTIVE")}.`);
      }
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || `Failed to ${action.toLowerCase()} employee loan.`);
    }
  };

  const handleDownloadGosiCsv = async () => {
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.get("/api/hr/gosi-report/csv", { responseType: "blob" });
      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gosi-mudad-report-${new Date().toISOString().slice(0, 7)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setSuccess("Saudi GOSI / Mudad contribution CSV schedule exported.");
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to export GOSI CSV report.");
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/hr/contracts", {
        ...contractForm,
        basicSalary: Number(contractForm.basicSalary),
        housingAllowance: Number(contractForm.housingAllowance),
        transportAllowance: Number(contractForm.transportAllowance),
      });
      setSuccess(`Created Employment Contract ${res.data.code}.`);
      setContractForm((f) => ({ ...f, notes: "" }));
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create employment contract.");
    }
  };

  const handleProvisionAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post("/api/hr/portal/provision-account", provisionForm);
      const channels = res.data?.notification?.channels?.map((c: any) => `${c.channel}:${c.status}`).join(", ");
      setSuccess(`Provisioned portal account ${res.data.user.email} for ${res.data.worker.full_name} (Notifications: ${channels || "in-app"}).`);
      setProvisionForm((f) => ({ ...f, email: "", workerId: "", password: "" }));
      loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to provision employee portal account.");
    }
  };

  const handleRevokeAccount = async (workerId: string) => {
    setError(null); setSuccess(null);
    try {
      await axios.post("/api/hr/portal/revoke-account", { workerId });
      setSuccess("Employee portal account disabled and worker link removed.");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to revoke employee portal access.");
    }
  };

  const tabs: Array<{ id: TabId; label: string; icon: any; hrOnly?: boolean }> = [
    { id: "EMPLOYEES", label: "Company Employees", icon: Users, hrOnly: true },
    { id: "REVIEW", label: "Personnel Review Queue", icon: UserCheck, hrOnly: true },
    { id: "PORTAL", label: "Employee Self-Service Portal", icon: UserCheck },
    { id: "LEAVES", label: `Leave & Vacation Salary (${leaves.length})`, icon: Calendar },
    { id: "GOSI_EOSB", label: "Statutory Payroll: GOSI & EOSB", icon: Calculator, hrOnly: true },
    { id: "LOANS_ADJ", label: `Loans, Advances & Penalties (${loans.length + adjustments.length})`, icon: Wallet, hrOnly: true },
    { id: "CONTRACTS_PROVISION", label: "HR Contracts & Portal Access", icon: KeyRound, hrOnly: true },
  ];

  const worker = portalData?.worker;
  if (location.pathname === "/hr" || location.pathname === "/hr/") return <Navigate to={hrSectionPath(defaultHrSection(currentRole))} replace />;
  if (!requestedSection) return <FormError message="This HR workspace section does not exist." />;
  if (!canAccessSection) return <FormError message="Access restricted: this HR section requires additional permission." />;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: "HR Workspace", href: "/hr" },
              { label: "HR & Employee Portal" },
            ]}
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Users size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                Company HR & Employee Services
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Company employees, leave, statutory payroll, contracts and self-service.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll}>
            Refresh HR Data
          </ActionButton>
        </div>
      </div>

      {canStatutory && (
        <Link to="/hr/payroll-policy" className="inline-block text-xs sm:text-sm text-brand-purple hover:text-indigo-700 underline font-semibold">
          Review statutory policies and contribution categories
        </Link>
      )}
      <FormError message={error} />
      <FormSuccess message={success} />

      {portalData?.gosi?.policyReviewRequired && (
        <p role="alert" className="bg-amber-50 border border-amber-200/80 text-amber-900 px-4 py-3 text-xs sm:text-sm rounded-xl">
          {portalData.gosi.policyNotice}
        </p>
      )}
      {/* Top KPI Cards */}
      {isHrOrAdmin && gosiReport?.summary && (
        <SummaryCardGrid>
          <SummaryCard
            title="Active Workforce"
            value={`${gosiReport.summary.totalActiveWorkers} (${gosiReport.summary.saudiCount} Saudi / ${gosiReport.summary.expatCount} Expat)`}
            icon={Users}
            color="purple"
          />
          <SummaryCard
            title="Monthly GOSI Payable"
            value={formatSAR(gosiReport.summary.totalPayableToGosi)}
            icon={ShieldCheck}
            color="blue"
          />
          <SummaryCard
            title="Pending Leave Requests"
            value={`${leaves.filter((l) => l.status === "PENDING").length} requests`}
            icon={Calendar}
            color="amber"
          />
          <SummaryCard
            title="Active Employee Loans"
            value={`${loans.filter((l) => l.status === "ACTIVE").length} active`}
            icon={CreditCard}
            color="green"
          />
        </SummaryCardGrid>
      )}

      {/* Navigation Tabs */}
      <div className="inline-flex flex-nowrap overflow-x-auto max-w-full gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl">
        {tabs
          .filter((t) => canAccessHrSection(currentRole, t.id))
          .map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <Link
                key={t.id}
                to={hrSectionPath(t.id)}
                aria-current={active ? "page" : undefined}
                className={`flex shrink-0 whitespace-nowrap items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon size={14} />
                {t.label}
              </Link>
            );
          })}
      </div>

      {isHrOrAdmin && !['EMPLOYEES','REVIEW'].includes(activeTab) && (
        <label className="block text-xs font-medium text-slate-700 space-y-1 max-w-md">
          <span>Find employee for forms</span>
          <input
            aria-label="Search HR employees"
            className="erp-input"
            value={workerSearch}
            onChange={e => setWorkerSearch(e.target.value)}
            placeholder="Employee name or code"
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">{Object.entries(pageCursors).filter(([,cursor])=>cursor).map(([url])=><ActionButton key={url} disabled={loading} onClick={()=>loadMore(url)}>Load more {url.split('/').at(-1)?.replace('workers','employees')}</ActionButton>)}</div>
      {loading ? (
        <div className="py-16 text-center text-xs text-brand-text-secondary">
          <RefreshCw className="animate-spin mx-auto mb-2 text-brand-purple" size={24} />
          Loading HR & Employee Portal...
        </div>
      ) : (
        <>
          {activeTab === "EMPLOYEES" && canManage && <HrEmployeeRegistry key="employees" mode="employees" role={currentRole} />}
          {activeTab === "REVIEW" && canManage && <HrEmployeeRegistry key="review" mode="review" role={currentRole} />}
          {/* TAB 1: EMPLOYEE SELF-SERVICE PORTAL */}
          {activeTab === "PORTAL" && (
            <div className="space-y-6">
              {canManage && workers.length > 0 && (
                <div className="bg-white rounded-xl border border-brand-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs font-bold text-slate-700">
                    HR / Admin Dossier Switcher (Preview any employee self-service portal):
                  </div>
                  <select
                    value={selectedPortalWorkerId}
                    onChange={(e) => setSelectedPortalWorkerId(e.target.value)}
                    className="px-3 py-2 text-xs border border-brand-border rounded-xl bg-slate-50 font-medium"
                  >
                    <option value="">My Own Linked Worker Profile</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.full_name} ({w.employmentType || "EMPLOYEE"}{w.isSaudiNational ? " • Saudi" : ""})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!portalData?.linked || !worker ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-amber-900 space-y-2">
                  <div className="font-bold flex items-center gap-2">
                    <AlertTriangle size={18} /> Employee Profile Not Linked
                  </div>
                  <p className="text-xs">
                    {portalData?.message || "Your user account is not linked to a Worker HR profile yet."}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Profile, Iqama & Statutory Card */}
                  <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-[11px] font-mono font-bold uppercase text-brand-purple">{worker.code}</span>
                        <h2 className="text-lg font-semibold text-brand-text-primary">{worker.full_name}</h2>
                        <p className="text-xs text-brand-text-secondary">
                          {worker.job_title || worker.trade} • {worker.nationality || "N/A"}
                        </p>
                      </div>
                      <StatusBadge
                        status={worker.employmentType || "EMPLOYEE"}
                        variant={worker.employmentType === "FREELANCER" ? "warning" : "info"}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                        <div className="text-[11px] text-slate-500 uppercase font-bold">Iqama / National ID</div>
                        <div className="font-mono font-bold text-slate-900 mt-0.5">{worker.iqama_number || "N/A"}</div>
                        {portalData.iqamaDaysRemaining !== null && (
                          <div
                            className={`text-[11px] font-bold mt-1 ${
                              portalData.iqamaDaysRemaining < 60 ? "text-red-600" : "text-emerald-600"
                            }`}
                          >
                            {portalData.iqamaDaysRemaining > 0
                              ? `${portalData.iqamaDaysRemaining} days until expiry`
                              : "EXPIRED — Renewal Required"}
                          </div>
                        )}
                      </div>
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                        <div className="text-[11px] text-slate-500 uppercase font-bold">Annual Leave Balance</div>
                        <div className="text-lg font-semibold text-brand-purple mt-0.5">
                          {Number(worker.annualLeaveBalance ?? 21).toFixed(1)} days
                        </div>
                        <div className="text-[11px] text-slate-500">Saudi Labor Law Entitlement</div>
                      </div>
                    </div>

                    {/* GOSI & EOSB Snapshot */}
                    <div className="p-3.5 bg-indigo-50/70 rounded-xl border border-indigo-100 space-y-2 text-xs">
                      <div className="font-bold text-indigo-900 flex items-center gap-1.5">
                        <ShieldCheck size={14} /> Statutory GOSI & EOSB Summary
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">GOSI Scheme:</span>
                        <span className="font-mono font-bold">{portalData.gosi?.scheme}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Employee GOSI / mo:</span>
                        <span className="font-mono font-bold">{formatSAR(portalData.gosi?.gosiEmployee)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Employer GOSI / mo:</span>
                        <span className="font-mono font-bold">{formatSAR(portalData.gosi?.gosiEmployer)}</span>
                      </div>
                      <div className="border-t border-indigo-200 pt-2 flex justify-between">
                        <span className="text-slate-600">Accrued EOSB ({portalData.eosb?.yearsOfService} yrs):</span>
                        <span className="font-mono font-semibold text-emerald-700">
                          {formatSAR(portalData.eosb?.fullTerminationAward)}
                        </span>
                      </div>
                    </div>

                    {/* Contracts list */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                        <FileText size={13} /> Employment Contracts ({worker.hrContracts?.length || 0})
                      </div>
                      {(worker.hrContracts || []).length === 0 ? (
                        <div className="text-xs text-slate-400 italic">No HR contract records uploaded yet.</div>
                      ) : (
                        worker.hrContracts.map((c: any) => (
                          <div key={c.id} className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 text-xs">
                            <div className="flex justify-between font-bold">
                              <span className="font-mono text-brand-purple">{c.code}</span>
                              <span className="text-[11px] uppercase text-emerald-700">{c.status}</span>
                            </div>
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              {c.contractType} • {formatSafe(c.startDate, "yyyy-MM-dd")} → {c.endDate ? formatSafe(c.endDate, "yyyy-MM-dd") : "Indefinite"}
                            </div>
                            <div className="text-[11px] font-mono text-slate-800 mt-0.5">
                              Basic {formatSAR(c.basicSalary)} + Housing {formatSAR(c.housingAllowance)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Payslips & Documents */}
                  <div className="lg:col-span-2 space-y-6">
                    <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                      <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
                        <FileText size={16} className="text-brand-purple" />
                        Payslip History & Official PDF Downloads ({worker.Payslip?.length || 0})
                      </h3>
                      <div className="overflow-x-auto rounded-xl border border-brand-border">
                        <table className="w-full text-start text-xs">
                          <thead className="bg-slate-50 border-b border-brand-border text-[11px] uppercase text-slate-500">
                            <tr>
                              <th className="p-3">Payslip</th>
                              <th className="p-3">Batch</th>
                              <th className="p-3">Basic + Allow</th>
                              <th className="p-3">GOSI / Ded</th>
                              <th className="p-3">Net Salary</th>
                              <th className="p-3 text-right">PDF</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(worker.Payslip || []).length === 0 ? (
                              <tr>
                                <td colSpan={6} className="p-6 text-center text-slate-400">
                                  No payslips issued yet for this employee.
                                </td>
                              </tr>
                            ) : (
                              worker.Payslip.map((ps: any) => (
                                <tr key={ps.id} className="hover:bg-slate-50">
                                  <td className="p-3 font-mono font-bold text-brand-purple">{ps.code}</td>
                                  <td className="p-3">
                                    <div className="font-semibold">{ps.batch?.name || ps.batch?.code}</div>
                                    <div className="text-[11px] text-slate-400">{ps.status}</div>
                                  </td>
                                  <td className="p-3 font-mono">
                                    {formatSAR(Number(ps.basicSalary || 0) + Number(ps.allowances || 0) + Number(ps.overtimeSalary || 0))}
                                  </td>
                                  <td className="p-3 font-mono text-red-600">{formatSAR(ps.deductions)}</td>
                                  <td className="p-3 font-mono font-bold text-emerald-700">{formatSAR(ps.netSalary)}</td>
                                  <td className="p-3 text-right">
                                    <button
                                      onClick={() => handleDownloadPayslipPdf(ps.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 text-brand-purple border border-indigo-200 rounded-lg text-[11px] font-bold hover:bg-indigo-100 cursor-pointer"
                                    >
                                      <Download size={12} /> PDF
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Recent Leaves & Active Loans in Portal */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-white rounded-xl border border-brand-border p-4 space-y-3">
                        <h4 className="text-xs font-bold uppercase text-slate-700 flex items-center gap-1.5">
                          <Calendar size={14} className="text-brand-purple" /> My Leave Requests
                        </h4>
                        {(worker.leaveRequests || []).length === 0 ? (
                          <p className="text-xs text-slate-400">No leave requests recorded.</p>
                        ) : (
                          worker.leaveRequests.map((lv: any) => (
                            <div key={lv.id} className="p-2.5 bg-slate-50 rounded-lg border border-slate-100 text-xs flex justify-between items-center">
                              <div>
                                <div className="font-bold">{lv.leaveType} ({lv.days}d)</div>
                                <div className="text-[11px] text-slate-500">
                                  {formatSafe(lv.startDate, "yyyy-MM-dd")} → {formatSafe(lv.endDate, "yyyy-MM-dd")}
                                </div>
                              </div>
                              <StatusBadge
                                status={lv.status}
                                variant={lv.status === "APPROVED" ? "success" : lv.status === "REJECTED" ? "error" : "warning"}
                              />
                            </div>
                          ))
                        )}
                      </div>

                      <div className="bg-white rounded-xl border border-brand-border p-4 space-y-3">
                        <h4 className="text-xs font-bold uppercase text-slate-700 flex items-center gap-1.5">
                          <Wallet size={14} className="text-brand-purple" /> My Loans & Advances
                        </h4>
                        {(worker.loans || []).length === 0 ? (
                          <p className="text-xs text-slate-400">No active loans or advances.</p>
                        ) : (
                          worker.loans.map((ln: any) => (
                            <div key={ln.id} className="p-2.5 bg-slate-50 rounded-lg border border-slate-100 text-xs flex justify-between items-center">
                              <div>
                                <div className="font-bold font-mono">{ln.code} ({ln.loanType})</div>
                                <div className="text-[11px] text-slate-500">
                                  Remaining: {formatSAR(ln.remainingBalance)} / {formatSAR(ln.principalAmount)}
                                </div>
                              </div>
                              <StatusBadge status={ln.status} variant={ln.status === "RECOVERED" ? "success" : "info"} />
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: LEAVE MANAGEMENT */}
          {activeTab === "LEAVES" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <form onSubmit={handleSubmitLeave} className="bg-white rounded-xl border border-brand-border p-5 space-y-3 h-fit">
                <h3 className="text-sm font-bold text-brand-text-primary flex items-center gap-2">
                  <Plus size={15} className="text-brand-purple" /> Submit Leave / Vacation Request
                </h3>
                {canManage && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Employee</label>
                    <select
                      value={leaveForm.workerId}
                      onChange={(e) => setLeaveForm({ ...leaveForm, workerId: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-brand-border rounded-xl bg-slate-50"
                      required
                    >
                      <option value="">Select worker...</option>
                      {workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.full_name} ({Number(w.annualLeaveBalance ?? 21).toFixed(1)}d bal)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Leave Type</label>
                  <select
                    value={leaveForm.leaveType}
                    onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-brand-border rounded-xl bg-slate-50"
                  >
                    <option value="ANNUAL">Annual Leave (Paid)</option>
                    <option value="SICK">Sick Leave (Paid)</option>
                    <option value="EMERGENCY">Emergency Leave (Paid)</option>
                    <option value="UNPAID">Unpaid Leave</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Start Date</label>
                    <input
                      type="date"
                      value={leaveForm.startDate}
                      onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-brand-border rounded-xl"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">End Date</label>
                    <input
                      type="date"
                      value={leaveForm.endDate}
                      onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-brand-border rounded-xl"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Reason / Notes</label>
                  <textarea
                    rows={2}
                    value={leaveForm.reason}
                    onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                    placeholder="Annual home vacation / medical certificate..."
                    className="w-full px-3 py-2 text-xs border border-brand-border rounded-xl"
                  />
                </div>
                <ActionButton type="submit" variant="primary" className="w-full justify-center">
                  Submit Leave Request
                </ActionButton>
              </form>

              <div className="lg:col-span-2 bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
                  Leave Requests & Vacation Salary Ledger
                </h3>
                <div className="overflow-x-auto rounded-xl border border-brand-border">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 border-b border-brand-border text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Code</th>
                        <th className="p-3">Employee</th>
                        <th className="p-3">Type & Dates</th>
                        <th className="p-3">Vacation Salary</th>
                        <th className="p-3">Status</th>
                        {canManage && <th className="p-3 text-right">Review</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {leaves.map((lv) => (
                        <tr key={lv.id} className="hover:bg-slate-50">
                          <td className="p-3 font-mono font-bold text-brand-purple">{lv.code}</td>
                          <td className="p-3">
                            <div className="font-bold">{lv.worker?.full_name}</div>
                            <div className="text-[11px] text-slate-400">Bal: {lv.worker?.annualLeaveBalance ?? 0}d</div>
                          </td>
                          <td className="p-3">
                            <div className="font-semibold">{lv.leaveType} ({lv.days} days)</div>
                            <div className="text-[11px] text-slate-500">
                              {formatSafe(lv.startDate, "yyyy-MM-dd")} → {formatSafe(lv.endDate, "yyyy-MM-dd")}
                            </div>
                          </td>
                          <td className="p-3 font-mono font-bold text-slate-900">{formatSAR(lv.paidSalary)}</td>
                          <td className="p-3">
                            <StatusBadge
                              status={lv.status}
                              variant={lv.status === "APPROVED" ? "success" : lv.status === "REJECTED" ? "error" : "warning"}
                            />
                          </td>
                          {canManage && (
                            <td className="p-3 text-right space-x-1">
                              {lv.status === "PENDING" ? (
                                <>
                                  <button
                                    onClick={() => handleReviewLeave(lv.id, "APPROVED")}
                                    className="px-2 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold hover:bg-emerald-100 cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    onClick={() => handleReviewLeave(lv.id, "REJECTED")}
                                    className="px-2 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-[11px] font-bold hover:bg-red-100 cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </>
                              ) : (
                                <span className="text-[11px] text-slate-400">{lv.reviewedBy || "Reviewed"}</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: SAUDI GOSI & EOSB COMPLIANCE */}
          {activeTab === "GOSI_EOSB" && canStatutory && (
            <div className="space-y-6">
              {gosiReport?.summary?.policyReviewRequired && <p role="alert" className="p-4 bg-amber-50 text-amber-900">Contribution totals are unverified estimates. Review employee categories and effective policies before statutory export.</p>}
              {gosiReport?.summary?.classificationReviewRequired && <div role="alert" className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900">{gosiReport.summary.unclassifiedPersonnelCount} personnel records still require HR classification. These totals include reviewed company employees only. Complete the Personnel Review Queue before statutory export.</div>}
              {/* EOSB dossiers require HR management, independently of statutory reporting. */}
              {canManage && <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                      <Calculator size={16} className="text-brand-purple" /> Saudi Labor Law EOSB Calculator (Articles 84 & 85)
                    </h3>
                    <p className="text-xs text-brand-text-secondary">
                      First 5 yrs: 0.5 month/yr • Over 5 yrs: 1.0 month/yr • Resignation tiers: &lt;2y 0%, 2–5y 1/3, 5–10y 2/3, 10+y 100%
                    </p>
                  </div>
                  <select
                    value={selectedEosbWorkerId}
                    onChange={(e) => setSelectedEosbWorkerId(e.target.value)}
                    className="px-3 py-2 text-xs border border-brand-border rounded-xl bg-slate-50 font-medium"
                  >
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.full_name} ({w.employmentType || "EMPLOYEE"})
                      </option>
                    ))}
                  </select>
                </div>

                {eosbResult?.eosb && (
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="text-[11px] text-slate-500 uppercase font-bold">Service Tenure</div>
                      <div className="text-base font-semibold text-slate-900 mt-1">{eosbResult.eosb.yearsOfService} years</div>
                    </div>
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="text-[11px] text-slate-500 uppercase font-bold">Monthly Wage Base</div>
                      <div className="text-base font-semibold text-slate-900 mt-1">{formatSAR(eosbResult.eosb.monthlyWageBase)}</div>
                    </div>
                    <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                      <div className="text-[11px] text-emerald-700 uppercase font-bold">Art. 84 Full Termination</div>
                      <div className="text-base font-semibold text-emerald-800 mt-1">{formatSAR(eosbResult.eosb.fullTerminationAward)}</div>
                    </div>
                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
                      <div className="text-[11px] text-amber-700 uppercase font-bold">
                        Art. 85 Resignation ({Math.round((eosbResult.eosb.resignationMultiplier || 0) * 100)}%)
                      </div>
                      <div className="text-base font-semibold text-amber-800 mt-1">{formatSAR(eosbResult.eosb.resignationAward)}</div>
                    </div>
                    <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-200">
                      <div className="text-[11px] text-indigo-700 uppercase font-bold">Monthly GL Provision (2080)</div>
                      <div className="text-base font-semibold text-indigo-800 mt-1">{formatSAR(eosbResult.eosb.monthlyAccrualProvision)}</div>
                    </div>
                  </div>
                )}
              </div>

              }
              {/* GOSI Monthly Schedule */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                    <ShieldCheck size={16} className="text-brand-purple" /> Monthly Saudi GOSI Contribution Schedule
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {gosiReport?.summary && (
                      <div className="flex flex-wrap gap-2 text-xs font-mono">
                        <span className="px-2.5 py-1 bg-slate-100 rounded-lg">
                          Emp: <strong>{formatSAR(gosiReport.summary.totalEmployeeGosi)}</strong>
                        </span>
                        <span className="px-2.5 py-1 bg-blue-50 text-blue-800 rounded-lg">
                          Employer: <strong>{formatSAR(gosiReport.summary.totalEmployerGosi)}</strong>
                        </span>
                        <span className="px-2.5 py-1 bg-emerald-50 text-emerald-800 rounded-lg">
                          Total Due (2070): <strong>{formatSAR(gosiReport.summary.totalPayableToGosi)}</strong>
                        </span>
                      </div>
                    )}
                    <ActionButton variant="outline" icon={Download} onClick={handleDownloadGosiCsv}>
                      Export GOSI CSV (Mudad)
                    </ActionButton>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-brand-border">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 border-b border-brand-border text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Worker</th>
                        <th className="p-3">Nationality / Type</th>
                        <th className="p-3">GOSI Scheme</th>
                        <th className="p-3">Contributory Base</th>
                        <th className="p-3">Employee Share</th>
                        <th className="p-3">Employer Share</th>
                        <th className="p-3">Total GOSI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(gosiReport?.rows || []).map((row: any) => (
                        <tr key={row.workerId} className="hover:bg-slate-50">
                          <td className="p-3">
                            <div className="font-bold">{row.fullName}</div>
                            <div className="text-[11px] font-mono text-slate-400">{row.code}</div>
                          </td>
                          <td className="p-3">
                            {row.nationality} • <span className="font-mono text-[11px]">{row.employmentType}</span>
                          </td>
                          <td className="p-3">
                            <StatusBadge
                              status={row.scheme}
                              variant={
                                row.scheme === "SAUDI_FULL_GOSI"
                                  ? "success"
                                  : row.scheme === "EXPAT_HAZARD_2PCT"
                                  ? "info"
                                  : "warning"
                              }
                            />
                          </td>
                          <td className="p-3 font-mono">{formatSAR(row.gosiBase)}</td>
                          <td className="p-3 font-mono text-red-600">{formatSAR(row.gosiEmployee)}</td>
                          <td className="p-3 font-mono text-blue-700">{formatSAR(row.gosiEmployer)}</td>
                          <td className="p-3 font-mono font-bold text-slate-900">{formatSAR(row.totalGosi)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: LOANS, ADVANCES & PENALTIES */}
          {activeTab === "LOANS_ADJ" && canStatutory && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Loans */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                  <Wallet size={16} className="text-brand-purple" /> Employee Loans & Salary Advances (GL 1250)
                </h3>
                <form onSubmit={handleCreateLoan} className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <select
                    value={loanForm.workerId}
                    onChange={(e) => setLoanForm({ ...loanForm, workerId: e.target.value })}
                    className="col-span-2 px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select worker...</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.code} — {w.full_name}</option>
                    ))}
                  </select>
                  <select
                    value={loanForm.loanType}
                    onChange={(e) => setLoanForm({ ...loanForm, loanType: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  >
                    <option value="ADVANCE">Salary Advance</option>
                    <option value="LOAN">Installment Loan</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Principal SAR"
                    value={loanForm.principalAmount}
                    onChange={(e) => setLoanForm({ ...loanForm, principalAmount: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Monthly Deduction SAR"
                    value={loanForm.monthlyInstallment}
                    onChange={(e) => setLoanForm({ ...loanForm, monthlyInstallment: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <input
                    type="text"
                    placeholder="Reason (e.g. Housing / Family)"
                    value={loanForm.reason}
                    onChange={(e) => setLoanForm({ ...loanForm, reason: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  />
                  <div className="col-span-2">
                    <ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">
                      Issue Loan & Post GL (Dr 1250 / Cr 1010)
                    </ActionButton>
                  </div>
                </form>

                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {loans.map((ln) => (
                    <div key={ln.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">
                          <span className="font-mono text-brand-purple">{ln.code}</span> • {ln.worker?.full_name}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Principal: {formatSAR(ln.principalAmount)} • Installment: {formatSAR(ln.monthlyInstallment)}/mo • Remaining: <strong>{formatSAR(ln.remainingBalance)}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusBadge
                          status={ln.status}
                          variant={ln.status === "RECOVERED" ? "success" : ln.status === "PAUSED" ? "warning" : "info"}
                        />
                        {ln.status === "ACTIVE" && (
                          <button
                            type="button"
                            onClick={() => handleLoanAction(ln.id, "PAUSE")}
                            className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Pause
                          </button>
                        )}
                        {ln.status === "PAUSED" && (
                          <button
                            type="button"
                            onClick={() => handleLoanAction(ln.id, "RESUME")}
                            className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Resume
                          </button>
                        )}
                        {ln.status !== "RECOVERED" && Number(ln.remainingBalance || 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => handleLoanAction(ln.id, "SETTLE")}
                            className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
                            title="Early cash settlement (Dr 1010 Cash / Cr 1250 Employee Loans)"
                          >
                            Early Settle
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Adjustments / Penalties / Bonuses */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                  <AlertTriangle size={16} className="text-amber-600" /> Penalties, Deductions & Bonuses
                </h3>
                <form onSubmit={handleCreateAdjustment} className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <select
                    value={adjForm.workerId}
                    onChange={(e) => setAdjForm({ ...adjForm, workerId: e.target.value })}
                    className="col-span-2 px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select worker...</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.code} — {w.full_name}</option>
                    ))}
                  </select>
                  <select
                    value={adjForm.adjustmentType}
                    onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  >
                    <option value="PENALTY">Disciplinary Penalty (Deduct)</option>
                    <option value="DEDUCTION">Other Deduction (Deduct)</option>
                    <option value="BONUS">Performance Bonus (Add)</option>
                    <option value="LEAVE_ENCASHMENT">Leave Encashment (Add)</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Amount SAR"
                    value={adjForm.amount}
                    onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <label className="block text-sm">Effective date<input aria-label="Adjustment effective date" type="date" value={adjForm.effectiveDate} onChange={e => setAdjForm({ ...adjForm, effectiveDate: e.target.value })} className="block border rounded p-2 w-full" /></label>
                <input
                    type="text"
                    placeholder="Reason / Reference..."
                    value={adjForm.reason}
                    onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                    className="col-span-2 px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <div className="col-span-2">
                    <ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">
                      Queue for Next Payroll Batch
                    </ActionButton>
                  </div>
                </form>

                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {adjustments.map((adj) => (
                    <div key={adj.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex justify-between items-center">
                      <div>
                        <div className="font-bold">
                          <span className="font-mono text-brand-purple">{adj.code}</span> • {adj.worker?.full_name}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {adj.adjustmentType}: <strong>{formatSAR(adj.amount)}</strong> — {adj.reason}
                        </div>
                      </div>
                      <div><StatusBadge status={adj.status} variant={adj.status === "APPLIED" ? "success" : "warning"} />{canManage && adj.status === "PENDING" && adj.adjustmentType === "LEAVE_SALARY" && <HrCompensationReview record={adj} kind="leave" onUpdated={loadAll} />}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: HR CONTRACTS & PORTAL ACCOUNT PROVISIONING */}
          {activeTab === "CONTRACTS_PROVISION" && canManage && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Provision Employee Portal Account */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                  <KeyRound size={16} className="text-brand-purple" /> Employee Portal Account Provisioning
                </h3>
                <p className="text-xs text-brand-text-secondary">
                  Creates a conflict-checked portal login linked to a Worker profile and dispatches in-app + SMTP/WhatsApp activation notices.
                </p>
                <form onSubmit={handleProvisionAccount} className="space-y-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <select
                    value={provisionForm.workerId}
                    onChange={(e) => setProvisionForm({ ...provisionForm, workerId: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select unlinked worker...</option>
                    {workers
                      .filter((w) => !w.userId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>{w.code} — {w.full_name}</option>
                      ))}
                  </select>
                  <input
                    type="email"
                    placeholder="Employee Portal Email (e.g. ahmed@gcm.sa)"
                    value={provisionForm.email}
                    onChange={(e) => setProvisionForm({ ...provisionForm, email: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      placeholder="Temporary Password (min 8 chars)"
                      value={provisionForm.password}
                      onChange={(e) => setProvisionForm({ ...provisionForm, password: e.target.value })}
                      className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                      required
                    />
                    <select
                      value={provisionForm.portalRole}
                      onChange={(e) => setProvisionForm({ ...provisionForm, portalRole: e.target.value })}
                      className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    >
                      <option value="Viewer">Employee Self-Service (Viewer)</option>
                      <option value="Supervisor">Site Supervisor</option>
                    </select>
                  </div>
                  <ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">
                    Provision Portal Login & Notify Employee
                  </ActionButton>
                </form>

                <div className="space-y-2 border-t border-brand-border pt-3">
                  <h4 className="font-bold text-xs">Linked employee portal accounts</h4>
                  <p className="text-xs text-brand-text-secondary">Revocation disables the linked self-service account and removes the worker link. Privileged users are managed in Administration.</p>
                  {workers.filter((w) => w.userId).map((w) => (
                    <div key={w.id} className="flex items-center justify-between gap-3 text-xs">
                      <span>{w.code} - {w.full_name}</span>
                      <ActionButton variant="outline" onClick={() => handleRevokeAccount(w.id)}>Revoke portal access</ActionButton>
                    </div>
                  ))}
                  {!workers.some((w) => w.userId) && <p className="text-xs text-brand-text-secondary">No linked portal accounts.</p>}
                </div>

                {/* Email Identity Conflict Monitor */}
                <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2 text-xs">
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-1.5">
                      <Mail size={14} className="text-brand-purple" /> Email Identity Conflict Monitor
                    </span>
                    <StatusBadge
                      status={emailConflicts.count === 0 ? "0 CONFLICTS" : `${emailConflicts.count} CONFLICTS`}
                      variant={emailConflicts.count === 0 ? "success" : "error"}
                    />
                  </div>
                  {emailConflicts.count === 0 ? (
                    <p className="text-slate-500 text-[11px]">All user and employee emails are canonically unique with zero case/whitespace collisions.</p>
                  ) : (
                    emailConflicts.conflicts.map((c: any, idx: number) => (
                      <div key={idx} className="p-2 bg-red-50 text-red-700 rounded-lg font-mono text-[11px]">
                        {c.normalizedEmail}: {c.users?.length || 0} accounts
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* HR Employment Contracts */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold text-brand-text-primary uppercase flex items-center gap-2">
                  <Briefcase size={16} className="text-brand-purple" /> HR Employment Contracts ({contracts.length})
                </h3>
                <form onSubmit={handleCreateContract} className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <select
                    value={contractForm.workerId}
                    onChange={(e) => setContractForm({ ...contractForm, workerId: e.target.value })}
                    className="col-span-2 px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select worker...</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.code} — {w.full_name}</option>
                    ))}
                  </select>
                  <select
                    value={contractForm.contractType}
                    onChange={(e) => setContractForm({ ...contractForm, contractType: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  >
                    <option value="FIXED_TERM">Fixed-Term (Qiwa)</option>
                    <option value="INDEFINITE">Indefinite</option>
                    <option value="FREELANCE">Freelance / Contractor</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Basic Salary SAR"
                    value={contractForm.basicSalary}
                    onChange={(e) => setContractForm({ ...contractForm, basicSalary: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <input
                    type="date"
                    value={contractForm.startDate}
                    onChange={(e) => setContractForm({ ...contractForm, startDate: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                    required
                  />
                  <input
                    type="date"
                    value={contractForm.endDate}
                    onChange={(e) => setContractForm({ ...contractForm, endDate: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    placeholder="Housing Allowance SAR"
                    value={contractForm.housingAllowance}
                    onChange={(e) => setContractForm({ ...contractForm, housingAllowance: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    placeholder="Transport Allowance SAR"
                    value={contractForm.transportAllowance}
                    onChange={(e) => setContractForm({ ...contractForm, transportAllowance: e.target.value })}
                    className="px-3 py-2 text-xs border border-brand-border rounded-lg bg-white"
                  />
                  <div className="col-span-2">
                    <ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">
                      Register HR Employment Contract
                    </ActionButton>
                  </div>
                </form>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {contracts.map((c) => (
                    <div key={c.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex justify-between items-center">
                      <div>
                        <div className="font-bold">
                          <span className="font-mono text-brand-purple">{c.code}</span> • {c.worker?.full_name}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {c.contractType} • Basic {formatSAR(c.basicSalary)} + Housing {formatSAR(c.housingAllowance)}
                        </div>
                      </div>
                      <div><StatusBadge status={c.status} variant="success" />{c.status === "ACTIVE" && <HrCompensationReview record={c} kind="contract" onUpdated={loadAll} />}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
