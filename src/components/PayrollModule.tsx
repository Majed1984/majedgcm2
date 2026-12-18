import CompanyMonthlyPayroll from "./CompanyMonthlyPayroll";
import { loadPayrollData } from "../lib/dashboardLoaders";
import React, { useState, useEffect, useMemo } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import { 
  Banknote, DollarSign, Clock, FileCheck, Landmark, Users, ArrowLeft, Plus, 
  CheckCircle2, Download, AlertCircle, FileText, ChevronRight, Check,
  Search, RefreshCw, ShieldCheck, Building2, CreditCard, ExternalLink,
  Printer, ArrowUpRight, CheckSquare, Square
} from "lucide-react";
import axios from "axios";
import { apiFetch } from "../lib/apiFetch";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { 
  WorkflowStepper, 
  getPayrollBatchWorkflowSteps,
  PageBreadcrumb,
  ActionButton,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  EmptyState,
  Pagination,
  WorkflowStep,
  FormError,
  FormSuccess
} from "./SharedComponents";
import { hasPermission, shouldMask } from "../lib/erp-engines";
import { isMaskedValue } from "../lib/manpower-money";
import { exportCsvSafe } from "../lib/csvExport";

// Strict Mask-Safe SAR Currency Formatter
const formatSAR = (amount: unknown) => {
  if (isMaskedValue(amount)) return "Restricted";
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return "Restricted";
  return `SAR ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
};

// Detect Saudi bank routing codes from IBAN
const detectBankCode = (iban?: string | null): string => {
  if (!iban) return "Unknown";
  const cleanIban = iban.toUpperCase().replace(/\s+/g, "");
  if (cleanIban.length >= 6) {
    const bankId = cleanIban.substring(4, 6);
      switch (bankId) {
        case "80": return "RJHI"; // Al Rajhi Bank
        case "15": return "ALBI"; // Bank AlBilad
        case "60": return "BJAZ"; // Bank AlJazira
        case "10": return "NCBK"; // Saudi National Bank (SNB / NCB)
        case "20": return "RIBL"; // Riyad Bank
        case "05": return "ALIN"; // Alinma Bank
        case "45":
        case "50": return "SABB"; // Saudi Awwal Bank (SAB / SABB)
        case "55":
        case "65": return "BSFR"; // Banque Saudi Fransi
        case "30": return "ARNB"; // Arab National Bank
      }
  }
  return "Unknown";
};

// Mask IBAN for privacy while displaying branch/account identification
const maskIban = (iban?: string | null): string => {
  if (!iban || iban.trim().length < 10) return "Missing or incomplete";
  const clean = iban.trim().replace(/\s+/g, "");
  return `${clean.slice(0, 6)}...${clean.slice(-6)}`;
};

export default function PayrollModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer";

  const [batches, setBatches] = useState<any[]>([]);
  const [approvedTimesheets, setApprovedTimesheets] = useState<any[]>([]);
  const [readiness, setReadiness] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Tabs & Filters
  const [activeTab, setActiveTab] = useState<"BATCHES" | "READY_QUEUE">("BATCHES");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "DRAFT" | "APPROVED" | "PAID">("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const isCostMasked = shouldMask(currentRole, "payroll_salaries");
  const canCreatePayroll = hasPermission(currentRole, "payroll", "create");

  useEffect(() => {
    fetchData();
  }, [location.pathname, currentRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, activeTab]);

  const fetchData = async () => {
    setLoading(true);
    setFormError(null);
    try {
      const [batchesRes, timesheetsRes, readinessRes] = await loadPayrollData(currentRole, url => axios.get(url));
      const bData = Array.isArray(batchesRes.data) ? batchesRes.data : (batchesRes.data?.items || []);
      const tData = Array.isArray(timesheetsRes.data) ? timesheetsRes.data : (timesheetsRes.data?.items || []);
      setBatches(bData);
      setApprovedTimesheets(tData.filter((t: any) => t.status === "APPROVED"));
      setReadiness(readinessRes.data || null);
    } catch (err: any) {
      console.warn("Failed to fetch payroll records:", err);
      setFormError(err.response?.data?.error || "Failed to load payroll batches and timesheet logs.");
    } finally {
      setLoading(false);
    }
  };

  // Filtered Batches
  const filteredBatches = useMemo(() => {
    return batches.filter(b => {
      const term = searchTerm.toLowerCase().trim();
      const matchesSearch = 
        !term || 
        (b.code && b.code.toLowerCase().includes(term)) ||
        (b.name && b.name.toLowerCase().includes(term));

      const matchesStatus = statusFilter === "ALL" || b.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [batches, searchTerm, statusFilter]);

  // Paginated Batches
  const paginatedBatches = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredBatches.slice(start, start + pageSize);
  }, [filteredBatches, currentPage, pageSize]);

  // Sub-routes dispatcher
  const path = location.pathname;
  if (path === "/payroll/company-monthly") {
    return canCreatePayroll ? <CompanyMonthlyPayroll /> : <FormError message="Payroll creation permission required." />;
  }
  if (path === "/payroll/batches/new") {
    if (!canCreatePayroll) return <FormError message="Access denied: payroll creation permission is required." />;
    return (
      <CompileBatchForm 
        approvedTimesheets={approvedTimesheets} 
        onDone={() => { navigate("/payroll"); fetchData(); }} 
      />
    );
  }
  if (path.startsWith("/payroll/batches/") && (path.endsWith("/payslips") || path.endsWith("/sif"))) {
    const batchId = path.split("/")[3];
    return <SifExportView id={batchId} onDone={() => navigate("/payroll")} />;
  }
  if (path.startsWith("/payroll/batches/")) {
    const batchId = path.split("/")[3];
    return (
      <BatchDetails 
        id={batchId} 
        isCostMasked={isCostMasked} 
        onDone={() => { navigate("/payroll"); fetchData(); }} 
      />
    );
  }

  // Aggregate Dashboard KPIs
  const totalPayrollCost = batches
    .filter(b => b.status === "PAID" || b.status === "APPROVED")
    .reduce((sum, b) => {
      const numericAmount = Number(b.totalAmount);
      return sum + (Number.isFinite(numericAmount) ? numericAmount : 0);
    }, 0);

  const pendingBatchCount = batches.filter(b => b.status === "DRAFT").length;
  const readyToCompileHours = approvedTimesheets.reduce(
    (sum, t) => sum + (Number(t.total_approved_regular_hours || 0) + Number(t.total_approved_overtime_hours || 0)), 
    0
  );

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={formError} />

      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb 
            items={[
              { label: "Logistics & HR", href: "/payroll" },
              { label: "Payroll & Compensation" }
            ]} 
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Banknote size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Payroll & Compensation
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Timesheet aggregation, executive DOA review, individual payslip PDF vouchers, and Saudi MHRSD / Wage Protection System (WPS SIF) compliance.
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link to="/hr">
            <ActionButton variant="outline" icon={ExternalLink}>
              HR Portal &amp; GOSI
            </ActionButton>
          </Link>
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={fetchData}
            title="Refresh Payroll Ledger"
          >
            Refresh
          </ActionButton>
          {canCreatePayroll && <Link to="/payroll/company-monthly"><ActionButton variant="primary">Company monthly salaries</ActionButton></Link>}
          {hasPermission(currentRole, "payroll", "create") && <Link to="/payroll/batches/new">
            <ActionButton
              variant="primary"
              icon={Plus}
            >
              Compile manpower timesheets
            </ActionButton>
          </Link>}
        </div>
      </div>

      {/* 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Payroll Disbursements"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(totalPayrollCost)}
          icon={Landmark}
          color="green"
        />
        <SummaryCard
          title="Ready Queue Logs"
          value={`${approvedTimesheets.length} logs`}
          icon={FileCheck}
          color={approvedTimesheets.length > 0 ? "amber" : "slate"}
        />
        <SummaryCard
          title="Pending Billable Hours"
          value={`${readyToCompileHours.toLocaleString()} hrs`}
          icon={Clock}
          color="blue"
        />
        <SummaryCard
          title="Pending Executive Review"
          value={`${pendingBatchCount} batches`}
          icon={Users}
          color={pendingBatchCount > 0 ? "purple" : "slate"}
        />
      </SummaryCardGrid>

      {/* Pre-Run Payroll Readiness Checklist Banner */}
      {readiness && (
        <div className={`rounded-xl border p-4 shadow-xs space-y-3 ${
          readiness.readyForRun
            ? "bg-emerald-50/60 border-emerald-200"
            : "bg-amber-50/70 border-amber-200"
        }`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {readiness.readyForRun ? (
                <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle size={18} className="text-amber-600 shrink-0" />
              )}
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                  Pre-Run Payroll &amp; WPS Readiness Checklist
                </h3>
                <p className="text-[11px] text-slate-600">
                  {readiness.readyForRun
                    ? "All statutory HR checks clear — no pending leave approvals or missing worker IBANs."
                    : "Review pending HR leave requests or missing worker IBANs before generating WPS SIF disbursements."}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge
                status={readiness.readyForRun ? "READY FOR RUN" : "ACTION REQUIRED"}
                variant={readiness.readyForRun ? "success" : "warning"}
              />
              <Link
                to="/hr"
                className="text-[11px] font-bold text-brand-purple hover:underline"
              >
                Resolve in HR Portal →
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="bg-white/90 rounded-xl border border-slate-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Approved Timesheets</div>
              <div className="font-mono font-semibold text-sm text-brand-purple mt-0.5">{readiness.approvedTimesheetsPending ?? 0}</div>
            </div>
            <div className="bg-white/90 rounded-xl border border-slate-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Pending Leaves</div>
              <div className={`font-mono font-semibold text-sm mt-0.5 ${(readiness.pendingLeaveRequests || 0) > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                {readiness.pendingLeaveRequests ?? 0}
              </div>
            </div>
            <div className="bg-white/90 rounded-xl border border-slate-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Queued Adjustments</div>
              <div className="font-mono font-semibold text-sm text-slate-900 mt-0.5">{readiness.pendingAdjustmentsCount ?? 0}</div>
            </div>
            <div className="bg-white/90 rounded-xl border border-slate-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Active Loans (1250)</div>
              <div className="font-mono font-semibold text-sm text-blue-700 mt-0.5">{readiness.activeLoansCount ?? 0}</div>
            </div>
            <div className="bg-white/90 rounded-xl border border-slate-200/80 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Missing IBANs</div>
              <div className={`font-mono font-semibold text-sm mt-0.5 ${(readiness.activeWorkersMissingIban || 0) > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                {readiness.activeWorkersMissingIban ?? 0} / {readiness.activeWorkersCount ?? 0}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Segmented Multi-Tab Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto">
          <button
            onClick={() => setActiveTab("BATCHES")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === "BATCHES"
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Landmark size={14} />
            Compiled Payroll Batches ({batches.length})
          </button>
          <button
            onClick={() => setActiveTab("READY_QUEUE")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === "READY_QUEUE"
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Clock size={14} />
            Timesheet Ready Queue ({approvedTimesheets.length})
          </button>
        </div>

        {canCreatePayroll && activeTab === "READY_QUEUE" && approvedTimesheets.length > 0 && (
          <Link to="/payroll/batches/new">
            <ActionButton variant="secondary" icon={ArrowUpRight} className="py-1.5 text-xs">
              Compile Selected Into Batch
            </ActionButton>
          </Link>
        )}
      </div>

      {/* TAB 1: COMPILED PAYROLL BATCHES */}
      {activeTab === "BATCHES" && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Status Segmented Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/80 rounded-xl border border-slate-200">
              <button
                onClick={() => setStatusFilter("ALL")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === "ALL"
                    ? "bg-white text-brand-purple shadow-xs"
                    : "text-brand-text-secondary hover:text-brand-text-primary"
                }`}
              >
                All Batches ({batches.length})
              </button>
              <button
                onClick={() => setStatusFilter("DRAFT")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === "DRAFT"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-brand-text-secondary hover:text-brand-text-primary"
                }`}
              >
                Draft ({batches.filter(b => b.status === "DRAFT").length})
              </button>
              <button
                onClick={() => setStatusFilter("APPROVED")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === "APPROVED"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-blue-700 hover:bg-blue-50"
                }`}
              >
                Approved ({batches.filter(b => b.status === "APPROVED").length})
              </button>
              <button
                onClick={() => setStatusFilter("PAID")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === "PAID"
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-emerald-700 hover:bg-emerald-50"
                }`}
              >
                Disbursed / Paid ({batches.filter(b => b.status === "PAID").length})
              </button>
            </div>

            {/* Type-Ahead Search Input */}
            <div className="relative w-full lg:w-80">
              <Search size={15} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" />
              <input 
                type="text" 
                placeholder="Search by batch code or batch name..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full ps-9 pe-4 py-2 text-xs font-medium bg-slate-50 border border-brand-border rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>

          {/* Batches Table */}
          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3.5">Batch Code</th>
                  <th className="p-3.5">Batch Name & Period</th>
                  <th className="p-3.5">Headcount & Payslips</th>
                  <th className="p-3.5">Total Net Liability</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12 text-brand-text-secondary font-medium">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <RefreshCw className="animate-spin text-brand-purple" size={20} />
                        <span>Loading compiled payroll ledger...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredBatches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8">
                      <EmptyState
                        icon={Landmark}
                        title="No Compiled Payroll Batches"
                        description={
                          searchTerm 
                            ? `No payroll batch matching "${searchTerm}". Clear search or adjust filter.`
                            : "No payroll batches created yet. Compile approved timesheets to formulate a new batch."
                        }
                        action={canCreatePayroll ? (
                          <Link to="/payroll/batches/new">
                            <ActionButton variant="primary" icon={Plus}>
                              Compile First Payroll Batch
                            </ActionButton>
                          </Link>
                        ) : undefined}
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedBatches.map(b => {
                    const slipCount = b.payslips?.length || 0;
                    return (
                      <tr key={b.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          <Link to={`/payroll/batches/${b.id}`} className="hover:underline flex items-center gap-1.5">
                            <Landmark size={14} className="text-slate-400" />
                            {b.code}
                          </Link>
                          <span className="block text-[11px] text-brand-text-secondary font-mono mt-0.5">
                            {formatSafe(b.createdAt, "yyyy-MM-dd HH:mm")}
                          </span>
                        </td>

                        <td className="p-3.5">
                          <div className="font-bold text-brand-text-primary text-xs">{b.name}</div>
                          <div className="text-[11px] text-brand-text-secondary font-mono mt-0.5">
                            Standard Monthly Disbursal Cycle
                          </div>
                        </td>

                        <td className="p-3.5">
                          <span className="font-mono font-bold text-slate-800 text-xs">
                            {slipCount} Workers
                          </span>
                          <span className="block text-[11px] text-slate-500 font-mono">
                            Individual Payslip Records
                          </span>
                        </td>

                        <td className="p-3.5 font-mono font-bold tabular-nums text-xs text-slate-900">
                          {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(b.totalAmount || 0))}
                        </td>

                        <td className="p-3.5">
                          {b.status === "PAID" ? (
                            <StatusBadge status="PAID (DISBURSED)" variant="success" />
                          ) : b.status === "APPROVED" ? (
                            <StatusBadge status="APPROVED (DOA)" variant="info" />
                          ) : (
                            <StatusBadge status="DRAFT" variant="neutral" />
                          )}
                        </td>

                        <td className="p-3.5 text-end">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              to={`/payroll/batches/${b.id}/payslips`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition-all"
                              title="WPS SIF Terminal"
                            >
                              <ExternalLink size={12} />
                              SIF Terminal
                            </Link>
                            <Link
                              to={`/payroll/batches/${b.id}`}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs"
                            >
                              View Dossier
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Standard Pagination */}
          <Pagination
            currentPage={currentPage}
            totalPages={Math.ceil(filteredBatches.length / pageSize) || 1}
            totalItems={filteredBatches.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* TAB 2: TIMESHEET READY QUEUE */}
      {activeTab === "READY_QUEUE" && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <div>
              <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
                <Clock size={16} className="text-amber-600" />
                Approved Timesheets Pending Payroll Batch Compilation
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Site timesheets verified by supervisors, signed off, and awaiting batch compilation into gross/net compensation liabilities.
              </p>
            </div>
            {canCreatePayroll && approvedTimesheets.length > 0 && (
              <Link to="/payroll/batches/new">
                <ActionButton variant="primary" icon={Plus}>
                  Compile Into New Batch
                </ActionButton>
              </Link>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3.5">Timesheet Code</th>
                  <th className="p-3.5">Period Dates</th>
                  <th className="p-3.5">Crew Headcount</th>
                  <th className="p-3.5">Regular Hours</th>
                  <th className="p-3.5">Overtime Hours</th>
                  <th className="p-3.5">Total Hours</th>
                  <th className="p-3.5 text-end">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {approvedTimesheets.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8">
                      <EmptyState
                        icon={CheckCircle2}
                        title="Ready Queue Is Empty"
                        description="All approved timesheets have been compiled into payroll batches. New timesheets will appear here once approved by field project managers."
                      />
                    </td>
                  </tr>
                ) : (
                  approvedTimesheets.map(t => {
                    const totalHours = Number(t.total_approved_regular_hours || 0) + Number(t.total_approved_overtime_hours || 0);
                    return (
                      <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-brand-purple">
                          {t.code}
                        </td>
                        <td className="p-3.5 font-mono text-slate-700">
                          {formatSafe(t.period_start, "yyyy-MM-dd")} → {formatSafe(t.period_end, "yyyy-MM-dd")}
                        </td>
                        <td className="p-3.5 font-mono font-bold text-slate-900">
                          {t.worker_count || (t.workers?.length || 0)} Crew
                        </td>
                        <td className="p-3.5 font-mono text-slate-800">
                          {t.total_approved_regular_hours || 0} hrs
                        </td>
                        <td className="p-3.5 font-mono font-bold text-amber-700">
                          {t.total_approved_overtime_hours || 0} hrs
                        </td>
                        <td className="p-3.5 font-mono font-semibold text-brand-purple">
                          {totalHours} hrs
                        </td>
                        <td className="p-3.5 text-end">
                          <StatusBadge status="APPROVED READY" variant="success" />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// Subcomponent 1: Compile Batch Form
// ==========================================
function CompileBatchForm({ 
  approvedTimesheets, 
  onDone 
}: { 
  approvedTimesheets: any[]; 
  onDone: () => void; 
}) {
  const [name, setName] = useState(`Payroll Batch - ${format(new Date(), "MMMM yyyy")}`);
  const [disbursingEntity, setDisbursingEntity] = useState("Gulf Contracting & Manpower Co. (CR: 2050012345, Yanbu HQ)");
  const [bankPartner, setBankPartner] = useState("Riyad Bank (RIBL)");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchNotes, setBatchNotes] = useState("Monthly labor compensation run in full compliance with Saudi Labor Law wage standards.");
  const [complianceCertified, setComplianceCertified] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (approvedTimesheets && approvedTimesheets.length > 0) {
      setSelectedIds(approvedTimesheets.map((t: any) => t.id));
    }
  }, [approvedTimesheets]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    setLocalError(null);
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === approvedTimesheets.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(approvedTimesheets.map(t => t.id));
    }
  };

  // Live Computed Summary Strip
  const selectedTimesheets = useMemo(() => {
    return approvedTimesheets.filter(t => selectedIds.includes(t.id));
  }, [approvedTimesheets, selectedIds]);

  const totalRegHours = selectedTimesheets.reduce((sum, t) => sum + Number(t.total_approved_regular_hours || 0), 0);
  const totalOtHours = selectedTimesheets.reduce((sum, t) => sum + Number(t.total_approved_overtime_hours || 0), 0);
  const totalEstimatedCrew = selectedTimesheets.reduce((sum, t) => sum + Number(t.worker_count || t.workers?.length || 0), 0);

  const compileWorkflowSteps: WorkflowStep[] = [
    { 
      stepNumber: 1, 
      label: "Compile Timesheets", 
      subtitle: "Attendance Aggregation", 
      href: "/payroll/batches/new", 
      state: "current" 
    },
    { 
      stepNumber: 2, 
      label: "Review & Approval", 
      subtitle: "Executive DOA Signoff", 
      href: "/payroll", 
      state: "upcoming" 
    },
    { 
      stepNumber: 3, 
      label: "Salary Disbursement & Payslips", 
      subtitle: "Individual Pay Slips & PDF", 
      href: "/payroll", 
      state: "upcoming" 
    },
    { 
      stepNumber: 4, 
      label: "Saudi WPS SIF Bank Export", 
      subtitle: "MHRSD / SAMA File Generation", 
      href: "/payroll", 
      state: "upcoming" 
    },
  ];

  const handleCompile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setLocalError("Please select at least one approved timesheet to compile.");
      return;
    }
    if (!complianceCertified) {
      setLocalError("You must certify Saudi Labor Law & biometric attendance compliance before compiling.");
      return;
    }

    setSubmitting(true);
    setLocalError(null);
    try {
      await axios.post("/api/payroll/batches", {
        name,
        timesheetIds: selectedIds,
        disbursingEntity,
        bankPartner,
        notes: batchNotes
      });
      onDone();
    } catch (err: any) {
      setLocalError(err.response?.data?.error || "Failed to compile payroll batch.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={localError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & HR", href: "/payroll" },
              { label: "Payroll & Compensation", href: "/payroll" },
              { label: "Compile Payroll Batch" }
            ]} 
          />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Plus className="text-brand-purple" size={26} />
            Compile Approved Timesheets to Payroll Batch
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1">
            Aggregate site attendance hours, compute gross basic and overtime pay, and formulate an executive DOA review package.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      {/* Workflow Stepper - Step 1 Active */}
      <WorkflowStepper 
        title="Compile Batch Workflow Pipeline"
        steps={compileWorkflowSteps} 
      />

      <form onSubmit={handleCompile} className="space-y-6">
        {/* Section 1: Batch Identification & Disbursing Entity */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Batch Identification & Disbursing Corporate Entity
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Batch Name / Payroll Identifier <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                placeholder="e.g. Payroll Batch - October 2026"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Disbursing Corporate Entity
              </label>
              <input
                type="text"
                readOnly
                value={disbursingEntity}
                className="w-full border border-brand-border bg-slate-100 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
                Primary SAMA Bank Partner (WPS) <span className="text-red-500">*</span>
              </label>
              <select
                value={bankPartner}
                onChange={e => setBankPartner(e.target.value)}
                className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="Riyad Bank (RIBL)">Riyad Bank (بنك الرياض - RIBL)</option>
                <option value="Al Rajhi Bank (RJHI)">Al Rajhi Bank (مصرف الراجحي - RJHI)</option>
                <option value="Saudi National Bank (NCBK)">Saudi National Bank (البنك الأهلي السعودي - NCBK)</option>
                <option value="Banque Saudi Fransi (BSFR)">Banque Saudi Fransi (البنك السعودي الفرنسي - BSFR)</option>
                <option value="Bank AlBilad (ALBI)">Bank AlBilad (بنك البلاد - ALBI)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Approved Timesheets Selection & Hours Aggregation */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
              <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
                Approved Timesheets Selection & Hours Aggregation
              </h3>
            </div>
            {approvedTimesheets.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAll}
                className="text-xs font-bold text-brand-purple hover:underline flex items-center gap-1.5 cursor-pointer"
              >
                {selectedIds.length === approvedTimesheets.length ? (
                  <>
                    <CheckSquare size={14} /> Deselect All
                  </>
                ) : (
                  <>
                    <Square size={14} /> Select All ({approvedTimesheets.length})
                  </>
                )}
              </button>
            )}
          </div>

          {/* Live Computed Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-indigo-50/70 border border-indigo-100 rounded-xl">
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Selected Timesheets</span>
              <span className="font-mono font-semibold text-base text-brand-purple">
                {selectedTimesheets.length} of {approvedTimesheets.length}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Total Regular Hours</span>
              <span className="font-mono font-semibold text-base text-slate-900">
                {totalRegHours.toLocaleString()} hrs
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Total Overtime Hours</span>
              <span className="font-mono font-semibold text-base text-amber-700">
                {totalOtHours.toLocaleString()} hrs
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Est. Workforce Headcount</span>
              <span className="font-mono font-semibold text-base text-emerald-800">
                ~{totalEstimatedCrew} Workers
              </span>
            </div>
          </div>

          {/* Multi-Select Table */}
          <div className="overflow-x-auto rounded-xl border border-brand-border">
            <table className="w-full text-start text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                  <th className="p-3 w-10 text-center">Select</th>
                  <th className="p-3">Timesheet Code</th>
                  <th className="p-3">Worksite / Period Dates</th>
                  <th className="p-3">Worker Count</th>
                  <th className="p-3">Regular Hours</th>
                  <th className="p-3">Overtime Hours</th>
                  <th className="p-3 text-end">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {approvedTimesheets.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500">
                      No approved timesheets are currently pending in the Ready Queue.
                    </td>
                  </tr>
                ) : (
                  approvedTimesheets.map(t => {
                    const isSelected = selectedIds.includes(t.id);
                    return (
                      <tr 
                        key={t.id} 
                        onClick={() => toggleSelect(t.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? "bg-indigo-50/40" : "hover:bg-slate-50/70"
                        }`}
                      >
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}} // Handled by row onClick
                            className="w-4 h-4 rounded text-brand-purple focus:ring-brand-purple border-slate-300"
                          />
                        </td>
                        <td className="p-3 font-mono font-bold text-brand-purple">
                          {t.code}
                        </td>
                        <td className="p-3 font-mono text-slate-700">
                          {formatSafe(t.period_start, "yyyy-MM-dd")} → {formatSafe(t.period_end, "yyyy-MM-dd")}
                        </td>
                        <td className="p-3 font-mono font-bold text-slate-900">
                          {t.worker_count || t.workers?.length || 0} Workers
                        </td>
                        <td className="p-3 font-mono text-slate-800">
                          {t.total_approved_regular_hours || 0} hrs
                        </td>
                        <td className="p-3 font-mono font-bold text-amber-700">
                          {t.total_approved_overtime_hours || 0} hrs
                        </td>
                        <td className="p-3 text-end">
                          <StatusBadge status="APPROVED" variant="success" />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Compilation Notes & Compliance Declaration */}
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="border-b border-brand-border pb-3 flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              Compilation Notes & Saudi Labor Compliance Declaration
            </h3>
          </div>

          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase mb-1">
              Batch Remarks / Audit Notes
            </label>
            <textarea
              value={batchNotes}
              onChange={e => setBatchNotes(e.target.value)}
              rows={2}
              className="w-full border border-brand-border bg-slate-50/50 rounded-xl px-3.5 py-2 text-xs font-medium focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              placeholder="Provide comments for finance review, project allocations, or bank authorization..."
            />
          </div>

          <label className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer hover:bg-slate-100/70 transition-colors">
            <input
              type="checkbox"
              checked={complianceCertified}
              onChange={e => setComplianceCertified(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded text-brand-purple focus:ring-brand-purple border-slate-300"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-900 block">
                Saudi Labor Law & Biometric Attendance Verification Certification
              </span>
              <span className="text-slate-500 leading-relaxed">
                I certify that selected timesheets have been verified against site biometric logs and field supervisors' signoffs. All calculated wages and overtime multipliers comply with Saudi Ministry of Human Resources & Social Development (MHRSD) wage standards.
              </span>
            </div>
          </label>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
            <ActionButton
              type="button"
              variant="outline"
              onClick={onDone}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              variant="primary"
              disabled={submitting || approvedTimesheets.length === 0 || selectedIds.length === 0}
              loading={submitting}
              icon={Check}
            >
              Compile Selected Timesheets to Payroll Batch
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}

// ==========================================
// Subcomponent 2: Batch Details & Executive Review
// ==========================================
function BatchDetails({ 
  id, 
  isCostMasked, 
  onDone 
}: { 
  id: string; 
  isCostMasked: boolean; 
  onDone: () => void; 
}) {
  const [batch, setBatch] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [searchWorker, setSearchWorker] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [selectedBankId, setSelectedBankId] = useState("");

  const fetchBankAccounts = () => {
    axios.get("/api/treasury/banks")
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        setBankAccounts(list.filter((b: any) => b.isActive !== false));
      })
      .catch(() => setBankAccounts([]));
  };

  useEffect(() => {
    fetchBatch();
    fetchBankAccounts();
  }, [id]);

  const fetchBatch = () => {
    setLoading(true);
    axios.get("/api/payroll/batches")
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        const item = list.find((x: any) => x.id === id);
        setBatch(item);
      })
      .catch(err => {
        console.warn(err);
        setErrorMsg("Failed to load batch details.");
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const handleApproveBatch = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (batch.paymentReviewVersion && !window.confirm("Have you independently verified the current employee IDs and bank details against the authorized records?")) return;
      await axios.put(`/api/payroll/batches/${id}`, { status: "APPROVED", paymentReviewVersion: batch.paymentReviewVersion });
      setSuccessMsg("Payroll batch was successfully approved by executive delegation of authority (DOA).");
      fetchBatch();
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || "Failed to approve batch.");
    }
  };

  const handleAccrueBatch = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await axios.post(`/api/payroll/batches/${id}/accrue`);
      const jvCode = res.data?.accrualJournalEntryCode || res.data?.journalEntry?.code;
      setSuccessMsg(`Stage 1 Payroll Accrual posted to GL${jvCode ? ` (${jvCode})` : ""} — Dr 5010 / Cr 2060 Salaries Payable, 2070 GOSI, 2080 EOSB, 1250 Loans.`);
      fetchBatch();
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || "Failed to post payroll accrual GL.");
    }
  };

  const handleDisburseBatch = async (method: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await axios.put(`/api/payroll/batches/${id}`, {
        status: "PAID",
        paymentMethod: method,
        bankAccountId: selectedBankId || undefined,
      });
      const jvCode = res.data?.journalEntryCode || res.data?.journalEntry?.code;
      setSuccessMsg(
        `Fund release recorded successfully via ${method}${res.data?.paymentBankAccountId ? " & Treasury Bank synced" : ""}.${jvCode ? ` Posted General Ledger Voucher ${jvCode}.` : ""}`
      );
      setSelectedBankId("");
      fetchBatch();
      fetchBankAccounts();
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || "Failed to record fund release.");
    }
  };

  const handleExportWpsSif = async (batchId: string, batchCode: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const response = await apiFetch(`/api/payroll/batches/${batchId}/export-sif`);
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody.error || "Failed to export official WPS SIF file from server");
      }
      const text = await response.text();
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `GCM_WPS_BATCH_${batchCode}.sif`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      setSuccessMsg(`Official WPS SIF file for batch ${batchCode} downloaded successfully.`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to download WPS SIF file.");
    }
  };

  // Filtered payslips
  const filteredPayslips = useMemo(() => {
    if (!batch?.payslips) return [];
    return batch.payslips.filter((ps: any) => {
      const term = searchWorker.toLowerCase().trim();
      if (!term) return true;
      const workerName = ps.worker?.full_name?.toLowerCase() || "";
      const iqama = ps.worker?.iqama_number || "";
      const code = ps.code?.toLowerCase() || "";
      return workerName.includes(term) || iqama.includes(term) || code.includes(term);
    });
  }, [batch?.payslips, searchWorker]);

  if (loading) {
    return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Loading batch dossier...
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertCircle}
          title="Payroll Batch Not Found"
          description="The requested payroll batch could not be found in the database."
          action={
            <ActionButton variant="primary" onClick={onDone} icon={ArrowLeft}>
              Return to Payroll Ledger
            </ActionButton>
          }
        />
      </div>
    );
  }

  const activeStep = batch.status === "DRAFT" ? "compile" :
    batch.status === "APPROVED" ? "approval" : "payslips";

  const totalRegularHours = (batch.payslips || []).reduce((sum: number, ps: any) => sum + Number(ps.regularHours || 0), 0);
  const totalOvertimeHours = (batch.payslips || []).reduce((sum: number, ps: any) => sum + Number(ps.overtimeHours || 0), 0);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={errorMsg} />
      <FormSuccess message={successMsg} />

      {batch.companySources?.length > 0 && <section className="p-4 border border-indigo-200 bg-indigo-50 rounded-xl space-y-2"><h2 className="font-bold">Company monthly salaries — {batch.companySources[0].period}</h2><p>Basis: reviewed monthly salaries and HR adjustments. A different authorized approver must approve this run.</p><p className="whitespace-pre-wrap">HR review: {batch.companySources[0].reviewNote}</p></section>}
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & HR", href: "/payroll" },
              { label: "Payroll & Compensation", href: "/payroll" },
              { label: batch.code }
            ]} 
          />
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">
              {batch.name}
            </h1>
            <span className="font-mono text-xs font-bold bg-indigo-100 text-brand-purple px-2 py-0.5 rounded-lg border border-indigo-200">
              {batch.code}
            </span>
          </div>
          <p className="text-xs text-brand-text-secondary mt-1">
            Created on {formatSafe(batch.createdAt, "PPP")} • Riyad Bank WPS Integration
          </p>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap gap-2 items-center shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Back to Ledger
          </ActionButton>

          <Link to={`/payroll/batches/${batch.id}/payslips`}>
            <ActionButton
              variant="outline"
              icon={Landmark}
            >
              WPS SIF Terminal
            </ActionButton>
          </Link>

          <ActionButton
            variant="outline"
            icon={Download}
            onClick={() => handleExportWpsSif(batch.id, batch.code)}
            title="Download official Saudi Wage Protection System SIF file"
            className="border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
          >
            Export WPS (SIF)
          </ActionButton>

          <ActionButton
            variant="outline"
            icon={Download}
            onClick={() => {
              const rows = (batch.payslips || []).map((ps: any) => {
                const w = ps.worker;
                return [
                  batch.code || "",
                  w?.code || "",
                  w?.full_name || `${w?.first_name || ""} ${w?.last_name || ""}`.trim(),
                  w?.iqama_number || w?.passport_number || "",
                  isCostMasked ? "[RESTRICTED]" : (w?.iban || ""),
                  ps.regularHours ?? 0,
                  ps.overtimeHours ?? 0,
                  isCostMasked ? "[RESTRICTED]" : Number(ps.basicSalary || 0).toFixed(2),
                  isCostMasked ? "[RESTRICTED]" : Number(ps.overtimeSalary || 0).toFixed(2),
                  isCostMasked ? "[RESTRICTED]" : Number(ps.allowances || 0).toFixed(2),
                  isCostMasked ? "[RESTRICTED]" : Number(ps.deductions || 0).toFixed(2),
                  isCostMasked ? "[RESTRICTED]" : Number(ps.netSalary || 0).toFixed(2),
                  ps.status || "",
                ];
              });
              exportCsvSafe(
                `GCM_Payroll_Register_${batch.code || id}.csv`,
                ["Batch Code", "Worker Code", "Employee Name", "Iqama / ID", "IBAN", "Regular Hrs", "OT Hrs", "Basic Salary (SAR)", "OT Pay (SAR)", "Allowances (SAR)", "Deductions (SAR)", "Net Salary (SAR)", "Status"],
                rows
              );
            }}
            title="Export Payroll Register CSV"
          >
            Export CSV Register
          </ActionButton>

          {batch.status === "DRAFT" && hasPermission(localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "", "payroll", "approve") && (
            <ActionButton
              variant="primary"
              icon={Check}
              onClick={handleApproveBatch}
            >
              Approve Payroll Batch
            </ActionButton>
          )}

          {batch.status === "APPROVED" && hasPermission(localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "", "payroll", "approve") && (
            <>
              {batch.paymentReviewVersion && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  Payment is on hold. Review current employee IDs and bank details before releasing funds.
                  <button className="ml-2 font-bold underline" onClick={handleApproveBatch}>Reapprove details</button>
                </div>
              )}
              {!batch.accrualJournalEntryId ? (
                <ActionButton
                  variant="outline"
                  icon={FileCheck}
                  onClick={handleAccrueBatch}
                  className="border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                >
                  Post Accrual GL (Stage 1)
                </ActionButton>
              ) : (
                <div className="px-3 py-2 bg-indigo-50 text-indigo-700 font-bold text-xs rounded-lg flex items-center gap-1.5 border border-indigo-200">
                  <ShieldCheck size={14} /> Accrual GL Posted
                </div>
              )}
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="payroll-disburse-bank-select" className="font-bold text-slate-600 whitespace-nowrap">
                  Disbursement Bank Account:
                </label>
                <select
                  id="payroll-disburse-bank-select"
                  value={selectedBankId}
                  onChange={e => setSelectedBankId(e.target.value)}
                  className="px-2.5 py-2 border border-emerald-200 rounded-lg bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 cursor-pointer"
                >
                  <option value="">GL 1010 Only (No Bank Link)</option>
                  {bankAccounts.map((bk: any) => (
                    <option key={bk.id} value={bk.id}>
                      {bk.bankName} — {bk.accountName}{isCostMasked ? "" : ` (${formatSAR(bk.currentBalance)})`}
                    </option>
                  ))}
                </select>
              </div>
              <ActionButton
                variant="primary"
                disabled={Boolean(batch.paymentReviewVersion)}
                onClick={() => handleDisburseBatch("WPS")}
                className="bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200"
              >
                Release Fund (WPS SIF)
              </ActionButton>
              <ActionButton
                variant="outline"
                disabled={Boolean(batch.paymentReviewVersion)}
                onClick={() => handleDisburseBatch("CASH")}
              >
                Release Cash Payroll
              </ActionButton>
            </>
          )}

          {batch.status === "PAID" && (
            <div className="px-3.5 py-2 bg-emerald-100 text-emerald-800 font-bold text-xs rounded-lg flex items-center gap-1.5 border border-emerald-200">
              <CheckCircle2 size={15} /> Disbursed (Paid)
            </div>
          )}
        </div>
      </div>

      {/* Persistent 4-Step Stepper */}
      <WorkflowStepper 
        title="Batch Lifecycle & Disbursement Stage"
        steps={getPayrollBatchWorkflowSteps(batch.id, batch.status, activeStep)} 
      />

      {/* 4-Card Overview SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Disbursement Status"
          value={batch.status}
          icon={batch.status === "PAID" ? CheckCircle2 : Landmark}
          color={batch.status === "PAID" ? "green" : batch.status === "APPROVED" ? "blue" : "slate"}
        />
        <SummaryCard
          title="Workforce Crew Count"
          value={`${batch.payslips?.length || 0} crew`}
          icon={Users}
          color="purple"
        />
        <SummaryCard
          title="Total Hours Disbursed"
          value={`${(totalRegularHours + totalOvertimeHours).toLocaleString()} hrs`}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Aggregate Net Payroll Liability"
          value={isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(batch.totalAmount || 0))}
          icon={DollarSign}
          color="green"
        />
      </SummaryCardGrid>

      {/* Individual Worker Payslips Disbursals Table */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-3.5">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-2">
              <FileText size={16} className="text-brand-purple" />
              Individual Worker Payslip Disbursals Table
            </h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Verified timesheet hours, basic wages, overtime calculations, deductions, and official PDF vouchers.
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by worker name or Iqama..."
              value={searchWorker}
              onChange={e => setSearchWorker(e.target.value)}
              className="w-full ps-8 pe-3 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                <th className="p-3.5">Payslip Code</th>
                <th className="p-3.5">Worker Name & Title</th>
                <th className="p-3.5">Hours (Reg / OT)</th>
                <th className="p-3.5">Basic Pay</th>
                <th className="p-3.5">Overtime Pay</th>
                <th className="p-3.5">Deductions</th>
                <th className="p-3.5">Net Disbursed</th>
                <th className="p-3.5 text-end">Official PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredPayslips.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    No payslips match your search criteria.
                  </td>
                </tr>
              ) : (
                filteredPayslips.map((ps: any) => (
                  <tr key={ps.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="p-3.5 font-mono font-bold text-brand-purple">
                      {ps.code}
                    </td>

                    <td className="p-3.5">
                      <div className="font-bold text-brand-text-primary text-xs">
                        {ps.worker?.full_name || "Employee"}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {ps.worker?.job_title || "Worker"} • Iqama: {ps.worker?.iqama_number || "N/A"}
                      </div>
                    </td>

                    <td className="p-3.5 font-mono">
                      <span className="text-slate-800">{ps.regularHours}h</span> /{" "}
                      <span className="font-bold text-amber-700">{ps.overtimeHours}h</span>
                    </td>

                    <td className="p-3.5 font-mono tabular-nums text-slate-700">
                      {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(ps.basicSalary || 0))}
                    </td>

                    <td className="p-3.5 font-mono tabular-nums text-slate-700">
                      {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(ps.overtimeSalary || 0))}
                    </td>

                    <td className="p-3.5 font-mono tabular-nums text-red-600">
                      {isCostMasked ? "SAR [RESTRICTED]" : (
                        <div>
                          <div>{formatSAR(Number(ps.deductions || 0))}</div>
                          {(Number(ps.gosiEmployee || 0) > 0 || Number(ps.loanDeduction || 0) > 0 || Number(ps.penaltyDeduction || 0) > 0) && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {Number(ps.gosiEmployee || 0) > 0 ? `GOSI ${Number(ps.gosiEmployee).toFixed(0)} ` : ""}
                              {Number(ps.loanDeduction || 0) > 0 ? `Loan ${Number(ps.loanDeduction).toFixed(0)} ` : ""}
                              {Number(ps.penaltyDeduction || 0) > 0 ? `Pen ${Number(ps.penaltyDeduction).toFixed(0)}` : ""}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="p-3.5 font-mono font-semibold tabular-nums text-emerald-700">
                      {isCostMasked ? "SAR [RESTRICTED]" : formatSAR(Number(ps.netSalary || 0))}
                    </td>

                    <td className="p-3.5 text-end">
                      <button
                        onClick={async () => {
                          try {
                            const resourcePath = `/api/payroll/payslips/${ps.id}/pdf`;
                            const tokenRes = await axios.post("/api/auth/download-token", { resourcePath });
                            const scopedToken = tokenRes.data.downloadToken;
                            window.open(`${resourcePath}?downloadToken=${encodeURIComponent(scopedToken)}`, "_blank");
                          } catch (e: any) {
                            setErrorMsg(e?.response?.data?.error || "Failed to generate secure payslip download link.");
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-all shadow-xs cursor-pointer"
                      >
                        <Download size={12} /> Download PDF
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// Subcomponent 3: Saudi WPS SIF Export Terminal
// ==========================================
function SifExportView({ id, onDone }: { id: string; onDone: () => void }) {
  const [batch, setBatch] = useState<any>(null);
  const [employerCr, setEmployerCr] = useState<string>("—");
  const [loading, setLoading] = useState(true);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      axios.get("/api/payroll/batches"),
      axios.get("/api/settings").catch(() => ({ data: null })),
    ])
      .then(([batchesRes, settingsRes]) => {
        const list = Array.isArray(batchesRes.data) ? batchesRes.data : (batchesRes.data?.items || []);
        const item = list.find((x: any) => x.id === id);
        setBatch(item);
        const cr = settingsRes.data?.crNumber || settingsRes.data?.companyCr || "";
        if (cr && String(cr).trim()) {
          setEmployerCr(String(cr).trim());
        }
      })
      .catch(err => {
        console.warn(err);
        setExportError("Failed to load batch data for SIF generation.");
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="w-full text-center py-16 text-xs text-brand-text-secondary">
        <RefreshCw className="animate-spin text-brand-purple mx-auto mb-2" size={24} />
        Formatting MHRSD SIF bank file...
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="w-full p-8">
        <EmptyState
          icon={AlertCircle}
          title="Batch Not Found"
          description="The requested payroll batch could not be retrieved for SIF terminal generation."
          action={
            <ActionButton variant="primary" onClick={onDone} icon={ArrowLeft}>
              Return to Payroll Ledger
            </ActionButton>
          }
        />
      </div>
    );
  }

  // Construct SIF Format Strings in accordance with Saudi MHRSD / SAMA Specifications
  const sifActiveRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Viewer";
  const isSifSalaryMasked = shouldMask(sifActiveRole, "payroll_salaries");
  const now = new Date();
  const fileDate = format(now, "yyyy-MM-dd");
  const fileTime = format(now, "HH:mm:ss");
  const bankCode = "RIBL";
  const totalSalaries = isSifSalaryMasked ? "[RESTRICTED]" : Number(batch.totalAmount || 0).toFixed(2);
  const employeeCount = (batch.payslips || []).length;

  const headerRecord = `SCR|${employerCr}|${bankCode}|${fileDate}|${fileTime}|${totalSalaries}|${employeeCount}|SAR`;

  const employeeRecords = (batch.payslips || []).map((ps: any) => {
    const worker = ps.worker;
    const iqamaNumber = worker?.iqama_number || "MISSING_IQAMA";
    const empName = worker?.full_name || `${worker?.first_name || "Employee"} ${worker?.last_name || ""}`.trim();
    const empBankCode = isSifSalaryMasked ? "****" : detectBankCode(worker?.iban);
    const iban = isSifSalaryMasked
      ? "[RESTRICTED]"
      : (worker?.iban && worker.iban.trim().length > 10) ? worker.iban.trim() : "MISSING_IBAN";
    
    if (isSifSalaryMasked) {
      return `SDR|${iqamaNumber}|${empName}|${empBankCode}|${iban}|[RESTRICTED]|[RESTRICTED]|[RESTRICTED]|[RESTRICTED]`;
    }

    const basicVal = Number(ps.basicSalary || 0);
    const totalAllowancesVal = Number(ps.allowances || 0);
    const rawHousingVal = Number(worker?.housing_allowance || 0);
    const housingVal = Math.min(rawHousingVal, totalAllowancesVal);
    const otherAllowancesVal = Math.max(0, totalAllowancesVal - housingVal);
    const otherEarningsVal = Number(ps.overtimeSalary || 0) + Number(ps.holidaySalary || 0) + otherAllowancesVal;
    const deductionsVal = Number(ps.deductions || 0);

    return `SDR|${iqamaNumber}|${empName}|${empBankCode}|${iban}|${basicVal.toFixed(2)}|${housingVal.toFixed(2)}|${otherEarningsVal.toFixed(2)}|${deductionsVal.toFixed(2)}`;
  });

  const fullSifContent = [headerRecord, ...employeeRecords].join("\n");

  const handleDownloadSIF = async () => {
    try {
      const response = await apiFetch(`/api/payroll/batches/${batch.id}/export-sif`);
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const details = Array.isArray(errBody.validationErrors) && errBody.validationErrors.length > 0
          ? ` (${errBody.validationErrors.slice(0, 3).join("; ")})`
          : "";
        throw new Error((errBody.error || "Server rejected SIF export request") + details);
      }
      const text = await response.text();
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `GCM_WPS_BATCH_${batch.code}.sif`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err: any) {
      setExportError(err?.message || "Failed to export official WPS SIF file from server.");
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <FormError message={exportError} />

      {/* Header */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <PageBreadcrumb 
            items={[
              { label: "Logistics & HR", href: "/payroll" },
              { label: "Payroll & Compensation", href: "/payroll" },
              { label: batch.code, href: `/payroll/batches/${id}` },
              { label: "WPS SIF Terminal" }
            ]} 
          />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Landmark className="text-brand-purple" size={26} />
            Saudi WPS SIF Bank Export Terminal
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1">
            Ministry of Human Resources & Social Development (MHRSD) Wage Protection System compliant pipe-delimited SIF file generator.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={onDone}
          >
            Close Terminal
          </ActionButton>
          <ActionButton
            variant="outline"
            icon={Download}
            onClick={() => {
              exportCsvSafe(
                `GCM_Payroll_Register_${batch.code}.csv`,
                ["Batch Code", "Worker Name", "Iqama / National ID", "Bank Code", "IBAN", "Net Salary (SAR)", "WPS Status"],
                (batch.payslips || []).map((ps: any) => {
                  const w = ps.worker;
                  const iqama = w?.iqama_number || w?.passport_number || "";
                  const bCode = isSifSalaryMasked ? "****" : detectBankCode(w?.iban);
                  const hasIban = Boolean(w?.iban && w.iban.trim().length > 15);
                  return [
                    batch.code || "",
                    w?.full_name || `${w?.first_name || ""} ${w?.last_name || ""}`.trim() || "Employee",
                    iqama,
                    bCode,
                    isSifSalaryMasked ? "[RESTRICTED]" : (w?.iban || ""),
                    isSifSalaryMasked ? "[RESTRICTED]" : Number(ps.netSalary || 0).toFixed(2),
                    hasIban ? "WPS READY" : "IBAN INCOMPLETE",
                  ];
                })
              );
            }}
          >
            Export CSV Register
          </ActionButton>
          <ActionButton
            variant="primary"
            icon={Download}
            onClick={handleDownloadSIF}
          >
            Download Official .SIF File
          </ActionButton>
        </div>
      </div>

      {/* Stepper - Step 4 Active */}
      <WorkflowStepper 
        title="Saudi Wage Protection System Export Step"
        steps={getPayrollBatchWorkflowSteps(batch.id, batch.status, "sif")} 
      />

      {/* Section 1: MHRSD & SAMA Header Parameters (SCR) */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <div className="border-b border-brand-border pb-3 flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
          <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
            MHRSD & SAMA File Header Parameters (SCR Record)
          </h3>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Employer CR</span>
            <span className="font-mono font-bold text-brand-purple text-sm block mt-0.5">{employerCr}</span>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Bank Identifier</span>
            <span className="font-mono font-bold text-slate-800 text-sm block mt-0.5">{bankCode} (Riyad Bank)</span>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[11px] uppercase font-bold text-slate-500 block">File Timestamp</span>
            <span className="font-mono font-bold text-slate-800 text-sm block mt-0.5">{fileDate} {fileTime}</span>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Total Net Salary</span>
            <span className="font-mono font-semibold text-emerald-700 text-sm block mt-0.5">{formatSAR(Number(totalSalaries))}</span>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[11px] uppercase font-bold text-slate-500 block">Total Employees</span>
            <span className="font-mono font-bold text-slate-800 text-sm block mt-0.5">{employeeCount} Workers</span>
          </div>
        </div>

        <div className="p-3 bg-slate-900 rounded-xl text-slate-200 font-mono text-xs overflow-x-auto select-all">
          <span className="text-slate-500 block text-[11px] mb-1">// Raw SCR Header Record:</span>
          {headerRecord}
        </div>
      </div>

      {/* Section 2: Worker Banking & IBAN Compliance Audit Table (SDR) */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <div className="border-b border-brand-border pb-3 flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
          <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
            Worker Banking & Saudi IBAN Compliance Audit Table (SDR Records)
          </h3>
        </div>

        <div className="overflow-x-auto rounded-xl border border-brand-border">
          <table className="w-full text-start text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px] tracking-wider">
                <th className="p-3.5">Worker Full Name</th>
                <th className="p-3.5">National / Iqama ID</th>
                <th className="p-3.5">Bank Routing Code</th>
                <th className="p-3.5">Saudi IBAN</th>
                <th className="p-3.5">Net Salary</th>
                <th className="p-3.5 text-end">Compliance Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {(batch.payslips || []).map((ps: any) => {
                const worker = ps.worker;
                const iqama = worker?.iqama_number || worker?.passport_number || "2000000001";
                const bCode = detectBankCode(worker?.iban);
                const hasIban = Boolean(worker?.iban && worker.iban.trim().length > 15);

                return (
                  <tr key={ps.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="p-3.5 font-bold text-brand-text-primary">
                      {worker?.full_name || "Employee"}
                    </td>
                    <td className="p-3.5 font-mono text-slate-700">
                      {iqama}
                    </td>
                    <td className="p-3.5 font-mono font-bold text-brand-purple">
                      {bCode}
                    </td>
                    <td className="p-3.5 font-mono text-slate-600">
                      {maskIban(worker?.iban)}
                    </td>
                    <td className="p-3.5 font-mono font-bold tabular-nums text-emerald-700">
                      {formatSAR(Number(ps.netSalary || 0))}
                    </td>
                    <td className="p-3.5 text-end">
                      {hasIban ? (
                        <StatusBadge status="WPS READY" variant="success" />
                      ) : (
                        <StatusBadge status="IBAN INCOMPLETE" variant="warning" />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 3: MHRSD SIF File Preview & Direct Bank Export */}
      <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
        <div className="border-b border-brand-border pb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
            <h3 className="text-sm font-bold text-brand-text-primary uppercase tracking-wide">
              MHRSD SIF File Preview & Bank Export Terminal
            </h3>
          </div>
          <ActionButton
            variant="primary"
            icon={Download}
            onClick={handleDownloadSIF}
          >
            Download .SIF File
          </ActionButton>
        </div>

        {/* Monospace Code Terminal Preview */}
        <div className="bg-slate-900 text-emerald-400 p-5 rounded-xl font-mono text-[11px] leading-relaxed select-all whitespace-pre-wrap overflow-x-auto max-h-72 border border-slate-800">
          <div className="text-slate-500 border-b border-slate-800 pb-2 mb-3 flex items-center justify-between">
            <span>// GCM_WPS_BATCH_{batch.code}.sif — Pipe-Delimited Bank Upload Format</span>
            <span className="text-slate-400">{employeeCount + 1} Lines</span>
          </div>
          {fullSifContent}
        </div>

        {/* Saudi Wage Protection System Compliance Advisory Note */}
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
          <ShieldCheck size={18} className="text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 leading-relaxed">
            <strong className="block mb-0.5">Ministry of Human Resources Wage Protection Compliance Advisory:</strong>
            Under Saudi MHRSD WPS guidelines, companies must ensure that at least 80% of registered workers are paid in accordance with their registered labor contracts through approved SAMA financial channels. Timely bank upload of this SIF file within the monthly payroll window prevents corporate account freezes and ensures continuous Qiwa portal compliance.
          </div>
        </div>
      </div>
    </div>
  );
}
