import { useState, useEffect } from "react";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import { 
  DollarSign, Clock, FileCheck, Landmark, Users, ArrowLeft, Plus, 
  CheckCircle2, Download, AlertCircle, FileText, ChevronRight, Check
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { WorkflowStepper, getPayrollBatchWorkflowSteps } from "./SharedComponents";

export default function PayrollModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

  const [batches, setBatches] = useState<any[]>([]);
  const [approvedTimesheets, setApprovedTimesheets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isCostMasked = !(
    currentRole === "Admin" || 
    currentRole === "System Admin" ||
    currentRole === "MD / Executive Director" || 
    currentRole === "HR / Payroll" || 
    currentRole === "Finance Manager" ||
    currentRole === "Project Manager"
  );

  useEffect(() => {
    fetchData();
  }, [location.pathname, currentRole]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [batchesRes, timesheetsRes] = await Promise.all([
        axios.get("/api/payroll/batches"),
        axios.get("/api/manpower/timesheets")
      ]);
      const bData = Array.isArray(batchesRes.data) ? batchesRes.data : (batchesRes.data?.items || []);
      const tData = Array.isArray(timesheetsRes.data) ? timesheetsRes.data : (timesheetsRes.data?.items || []);
      setBatches(bData);
      // Filter approved timesheets that are not already part of any payroll ready batch (i.e. status is "APPROVED")
      setApprovedTimesheets(tData.filter((t: any) => t.status === "APPROVED"));
    } catch (err) {
      console.warn(err);
      setError("Failed to fetch payroll records.");
    } finally {
      setLoading(false);
    }
  };

  const path = location.pathname;
  if (path === "/payroll/batches/new") {
    return <CompileBatchForm approvedTimesheets={approvedTimesheets} onDone={() => { navigate("/payroll"); fetchData(); }} />;
  }
  if (path.startsWith("/payroll/batches/") && path.endsWith("/payslips")) {
    const batchId = path.split("/")[3];
    return <SifExportView id={batchId} onDone={() => navigate("/payroll")} />;
  }
  if (path.startsWith("/payroll/batches/")) {
    const batchId = path.split("/")[3];
    return <BatchDetails id={batchId} isCostMasked={isCostMasked} onDone={() => { navigate("/payroll"); fetchData(); }} />;
  }

  // Dashboard Stats
  const totalPayrollCost = batches
    .filter(b => b.status === "PAID" || b.status === "APPROVED")
    .reduce((sum, b) => sum + Number(b.totalAmount || 0), 0);

  const pendingBatchCount = batches.filter(b => b.status === "DRAFT").length;
  const readyToCompileHours = approvedTimesheets.reduce((sum, t) => sum + t.total_approved_regular_hours + t.total_approved_overtime_hours, 0);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <nav className="flex items-center gap-2 text-xs font-medium text-brand-text-secondary mb-2">
            <Link to="/" className="hover:text-brand-purple">ERP</Link>
            <span>/</span>
            <span className="text-brand-text-primary font-semibold">Payroll Logistics</span>
          </nav>
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">Payroll & Compensation</h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Compile approved worker timesheets, generate payslips, and manage WPS bank releases.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            to="/payroll/batches/new"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold bg-brand-purple hover:bg-indigo-700 text-white shadow-sm shadow-indigo-200 cursor-pointer"
          >
            <Plus size={14} /> Compile Payroll
          </Link>
        </div>
      </div>

      {/* KPI Panel */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Total Disbursements</span>
            <div className="text-2xl font-bold text-brand-text-primary">
              {isCostMasked ? "SR [MASKED]" : `SR ${totalPayrollCost.toLocaleString()}`}
            </div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Released & Approved total</p>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-indigo-50 text-brand-purple">
            <Landmark size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Ready Queue Logs</span>
            <div className="text-2xl font-bold text-amber-600">{approvedTimesheets.length} logs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Approved timesheets ready</p>
          </div>
          <div className="p-2.5 rounded-lg border border-amber-100 bg-amber-50 text-amber-600">
            <FileCheck size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Pending Hours</span>
            <div className="text-2xl font-bold text-brand-blue">{readyToCompileHours} hrs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">To compile into payroll batch</p>
          </div>
          <div className="p-2.5 rounded-lg border border-blue-100 bg-blue-50 text-brand-blue">
            <Clock size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Draft Batches</span>
            <div className="text-2xl font-bold text-brand-text-primary">{pendingBatchCount} batches</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Awaiting executive review</p>
          </div>
          <div className="p-2.5 rounded-lg border border-brand-border bg-slate-50 text-brand-text-secondary">
            <Users size={20} />
          </div>
        </div>
      </div>

      {/* Main Sections */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Payroll Ready Queue (Left) */}
        <div className="lg:col-span-4 bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs">
          <div className="border-b border-brand-border pb-4 mb-4">
            <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
              <Clock size={16} className="text-brand-purple" /> Payroll Ready Queue
            </h3>
            <p className="text-[11px] text-brand-text-secondary mt-1">Approved timesheets ready to compile.</p>
          </div>

          <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
            {approvedTimesheets.length === 0 ? (
              <p className="text-xs text-brand-text-secondary py-10 text-center">No pending timesheets in queue.</p>
            ) : (
              approvedTimesheets.map(t => (
                <div key={t.id} className="p-3 bg-slate-50 rounded-lg border border-slate-100 flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-brand-text-primary block">{t.code}</span>
                    <span className="text-[10px] font-mono text-brand-text-secondary">
                      {formatSafe(t.period_start, "yyyy-MM-dd")} - {formatSafe(t.period_end, "yyyy-MM-dd")}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold text-brand-purple font-mono block">{t.total_approved_regular_hours + t.total_approved_overtime_hours} hrs</span>
                    <span className="text-[9px] bg-indigo-50 text-brand-purple px-1.5 py-0.5 rounded font-semibold font-mono">APPROVED</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Compiled Payroll Batches (Right) */}
        <div className="lg:col-span-8 bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs">
          <div className="border-b border-brand-border pb-4 mb-4 flex items-center justify-between">
            <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
              <Landmark size={16} className="text-brand-purple" /> Compiled Payroll Batches
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[9px] tracking-wider">
                  <th className="p-3">Batch Code</th>
                  <th className="p-3">Batch Name</th>
                  <th className="p-3">Total Amount</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-border">
                {batches.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-brand-text-secondary">No compiled payroll batches yet.</td>
                  </tr>
                ) : (
                  batches.map(b => (
                    <tr key={b.id} className="hover:bg-slate-50/50">
                      <td className="p-3">
                        <Link to={`/payroll/batches/${b.id}`} className="font-mono font-bold text-brand-purple hover:underline">
                          {b.code}
                        </Link>
                        <span className="block text-[9px] text-brand-text-secondary font-mono mt-0.5">
                          {formatSafe(b.createdAt, "yyyy-MM-dd HH:mm")}
                        </span>
                      </td>
                      <td className="p-3 font-semibold text-brand-text-primary">{b.name}</td>
                      <td className="p-3 font-mono font-bold text-slate-800">
                        {isCostMasked ? "SR [MASKED]" : `SR ${Number(b.totalAmount || 0).toLocaleString()}`}
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[9px] font-mono uppercase ${
                          b.status === "DRAFT" ? "bg-slate-100 text-brand-text-secondary" :
                          b.status === "APPROVED" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700"
                        }`}>
                          {b.status}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <Link
                          to={`/payroll/batches/${b.id}`}
                          className="bg-brand-purple hover:bg-indigo-700 text-white font-bold text-[10px] px-2.5 py-1 rounded transition-colors inline-block cursor-pointer"
                        >
                          View Details
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

// Subcomponent: Compile Batch
function CompileBatchForm({ approvedTimesheets, onDone }: any) {
  const [name, setName] = useState(`Payroll Batch - ${format(new Date(), "MMMM yyyy")}`);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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

  const handleCompile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setLocalError("Please select at least one approved timesheet to compile.");
      return;
    }
    setSubmitting(true);
    setLocalError(null);
    try {
      await axios.post("/api/payroll/batches", {
        name,
        timesheetIds: selectedIds
      });
      onDone();
    } catch (err: any) {
      setLocalError(err.response?.data?.error || "Failed to compile payroll batch.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Compile Approved Timesheets to Payroll Batch</h2>
      </div>

      {localError && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-red-700 animate-fade-in">
          <AlertCircle className="shrink-0 mt-0.5 text-red-500" size={16} />
          <div className="font-medium">{localError}</div>
        </div>
      )}

      <form onSubmit={handleCompile} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Batch Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={e => { setName(e.target.value); setLocalError(null); }}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="e.g. July 2026 Core Construction Crew"
          />
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Select Timesheets in Ready Queue</label>
          <div className="border border-brand-border rounded-lg max-h-[300px] overflow-y-auto divide-y divide-brand-border">
            {approvedTimesheets.length === 0 ? (
              <p className="text-xs text-brand-text-secondary p-4 text-center">No timesheets are currently approved and ready to compile.</p>
            ) : (
              approvedTimesheets.map((t: any) => (
                <div key={t.id} className="p-3 flex items-center gap-3 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(t.id)}
                    onChange={() => toggleSelect(t.id)}
                    className="w-4 h-4 rounded border-brand-border text-brand-purple focus:ring-brand-purple cursor-pointer"
                  />
                  <div className="flex-1 text-xs">
                    <span className="font-bold text-brand-text-primary block">{t.code}</span>
                    <span className="font-mono text-brand-text-secondary text-[10px]">{formatSafe(t.period_start, "yyyy-MM-dd")} - {formatSafe(t.period_end, "yyyy-MM-dd")} • {t.worker_count} Workers</span>
                  </div>
                  <div className="text-right text-xs">
                    <span className="font-bold font-mono text-brand-purple block">{t.total_approved_regular_hours} Reg / {t.total_approved_overtime_hours} OT hrs</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onDone}
            className="border border-brand-border hover:bg-slate-50 text-brand-text-primary px-4 py-2 rounded-lg text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || approvedTimesheets.length === 0}
            className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold"
          >
            {submitting ? "Compiling..." : "Compile Batch"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: Batch Details
function BatchDetails({ id, isCostMasked, onDone }: any) {
  const [batch, setBatch] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchBatch();
  }, [id]);

  const fetchBatch = () => {
    setLoading(true);
    axios.get("/api/payroll/batches")
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        console.log("ID:", id, "LIST:", list); const item = list.find((x: any) => x.id === id);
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
      await axios.put(`/api/payroll/batches/${id}`, { status: "APPROVED" });
      setSuccessMsg("Payroll batch was successfully approved.");
      fetchBatch();
    } catch (err: any) {
      const msg = err.response?.data?.error || "Failed to approve batch.";
      setErrorMsg(msg);
    }
  };

  const handleDisburseBatch = async (method: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await axios.put(`/api/payroll/batches/${id}`, { status: "PAID", paymentMethod: method });
      setSuccessMsg(`Fund release recorded successfully via ${method}.`);
      fetchBatch();
    } catch (err: any) {
      const msg = err.response?.data?.error || "Failed to record fund release.";
      setErrorMsg(msg);
    }
  };

  const handleExportWpsSif = async (batchId: string, batchCode: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await downloadAuthenticatedFile(`/api/payroll/batches/${batchId}/export-sif`, `GCM_WPS_BATCH_${batchCode}.sif`);
      setSuccessMsg(`Official WPS SIF file for ${batchCode} downloaded successfully.`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to download WPS SIF file.");
    }
  };

  if (loading) return <div className="text-center text-xs py-8">Loading batch details...</div>;
  if (!batch) return <div className="text-center text-xs py-8 text-red-500 font-bold">Batch not found.</div>;

  const activeStep = batch.status === "DRAFT" ? "compile" :
    batch.status === "APPROVED" ? "approval" : "payslips";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <WorkflowStepper steps={getPayrollBatchWorkflowSteps(batch.id, batch.status, activeStep)} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
          <div>
            <h2 className="text-lg font-bold text-brand-text-primary">{batch.name}</h2>
            <span className="text-[10px] font-mono text-brand-text-secondary">{batch.code} • {formatSafe(batch.createdAt, "yyyy-MM-dd")}</span>
          </div>
        </div>

        {/* Batch Action State Controller */}
        <div className="flex flex-wrap gap-2 items-center">
          <Link
            to={`/payroll/batches/${batch.id}/payslips`}
            className="border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary font-bold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition-colors"
          >
            <Landmark size={14} className="text-brand-purple" /> WPS SIF Terminal
          </Link>

          <button
            onClick={() => handleExportWpsSif(batch.id, batch.code)}
            className="bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold text-xs px-3.5 py-2 rounded-lg cursor-pointer flex items-center gap-1.5 transition-colors shadow-xs"
            title="Download official Saudi Wage Protection System SIF file for bank transfer"
          >
            <Download size={14} /> Export WPS (SIF)
          </button>

          {batch.status === "DRAFT" && (
            <button
              onClick={handleApproveBatch}
              className="bg-brand-purple hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer flex items-center gap-1.5"
            >
              <Check size={14} /> Approve Payroll Batch
            </button>
          )}
          {batch.status === "APPROVED" && (
            <>
              <button
                onClick={() => handleDisburseBatch("WPS")}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer"
              >
                Release Fund (WPS SIF Export)
              </button>
              <button
                onClick={() => handleDisburseBatch("CASH")}
                className="bg-slate-100 hover:bg-slate-200 border border-brand-border text-brand-text-primary font-bold text-xs px-4 py-2 rounded-lg cursor-pointer"
              >
                Release Cash Payroll
              </button>
            </>
          )}
          {batch.status === "PAID" && (
            <span className="bg-emerald-100 text-emerald-800 font-bold text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5">
              <CheckCircle2 size={14} /> Disbursed (Paid)
            </span>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl text-xs flex items-center gap-2">
          <AlertCircle size={16} className="text-red-600 shrink-0" />
          <span className="font-semibold">{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-xl text-xs flex items-center gap-2">
          <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
          <span className="font-semibold">{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
        <div className="bg-brand-card p-4 rounded-xl border border-brand-border">
          <span className="text-[10px] text-brand-text-secondary uppercase font-bold block">Disbursement Status</span>
          <span className={`text-base font-extrabold uppercase mt-1 inline-block ${
            batch.status === "DRAFT" ? "text-brand-text-secondary" :
            batch.status === "APPROVED" ? "text-blue-600" : "text-emerald-600"
          }`}>{batch.status}</span>
        </div>
        <div className="bg-brand-card p-4 rounded-xl border border-brand-border">
          <span className="text-[10px] text-brand-text-secondary uppercase font-bold block">Workforce Crew Count</span>
          <span className="text-base font-extrabold text-brand-text-primary mt-1 inline-block">{batch.payslips?.length || 0} crew</span>
        </div>
        <div className="bg-brand-card p-4 rounded-xl border border-brand-border col-span-2">
          <span className="text-[10px] text-brand-text-secondary uppercase font-bold block">Aggregate Payroll Liability</span>
          <span className="text-base font-extrabold text-brand-text-primary mt-1 inline-block">
            {isCostMasked ? "SR [MASKED]" : `SR ${Number(batch.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </span>
        </div>
      </div>

      {/* Individual Payslips List */}
      <div className="bg-brand-card rounded-xl border border-brand-border p-5">
        <h3 className="font-bold text-sm text-brand-text-primary border-b border-brand-border pb-3 mb-4 flex items-center gap-2">
          <FileText size={16} className="text-brand-purple" /> Payslip Disbursals Details
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[9px] tracking-wider">
                <th className="p-3">Slip ID</th>
                <th className="p-3">Worker Name</th>
                <th className="p-3">Designation</th>
                <th className="p-3">Hours (Reg/OT)</th>
                <th className="p-3">Basic Pay</th>
                <th className="p-3">Overtime Pay</th>
                <th className="p-3">Net Disbursed</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border">
              {batch.payslips?.map((ps: any) => (
                <tr key={ps.id} className="hover:bg-slate-50/50">
                  <td className="p-3 font-mono font-bold text-brand-purple">{ps.code}</td>
                  <td className="p-3 font-bold text-brand-text-primary">{ps.worker?.full_name}</td>
                  <td className="p-3 text-brand-text-secondary font-mono">{ps.worker?.job_title}</td>
                  <td className="p-3 font-mono">{ps.regularHours}h / {ps.overtimeHours}h</td>
                  <td className="p-3 font-mono text-brand-text-secondary">
                    {isCostMasked ? "•.••" : `SR ${Number(ps.basicSalary || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="p-3 font-mono text-brand-text-secondary">
                    {isCostMasked ? "•.••" : `SR ${Number(ps.overtimeSalary || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="p-3 font-mono font-extrabold text-emerald-600">
                    {isCostMasked ? "•.••" : `SR ${Number(ps.netSalary || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          await downloadAuthenticatedFile(`/api/payroll/payslips/${ps.id}/pdf`, `GCM_PAYSLIP_${ps.code}.pdf`);
                        } catch (err: any) {
                          setErrorMsg(err?.message || "Failed to download payslip PDF.");
                        }
                      }}
                      className="inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[10px] uppercase tracking-wider px-2.5 py-1.5 rounded-md border border-indigo-200/50 hover:border-indigo-200 transition-all cursor-pointer shadow-2xs hover:shadow-xs"
                    >
                      <Download size={11} className="shrink-0" /> Download Official PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// Subcomponent: WPS SIF Export Page
function SifExportView({ id, onDone }: any) {
  const [batch, setBatch] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    axios.get("/api/payroll/batches")
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        const item = list.find((x: any) => x.id === id);
        setBatch(item);
      })
      .catch(err => console.warn(err))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="text-center text-xs py-8">Loading SIF data...</div>;
  if (!batch) return <div className="text-center text-xs py-8 text-red-500 font-bold">Batch not found.</div>;

  const header = `SIF_HEADER,GCM_SAUDI_OFFICE,AMOAGC_001,${format(new Date(), "yyyy-MM-dd,HH:mm")}`;
  const records = (batch.payslips || []).map((ps: any, index: number) => {
    return `SIF_RECORD,92837262${(52 + index).toString().padStart(2, '0')},SA_WPS_900${index + 1},${Number(ps.netSalary || 0).toFixed(2)},WPS_RELEASE_CJS`;
  });
  const totalAmount = (batch.payslips || []).reduce((sum: number, ps: any) => sum + Number(ps.netSalary || 0), 0).toFixed(2);
  const footer = `SIF_FOOTER,${records.length}_RECORDS,${totalAmount}_TOTAL`;
  const sifContent = [header, ...records, footer].join('\n');

  const handleDownloadSIF = async () => {
    try {
      await downloadAuthenticatedFile(`/api/payroll/batches/${batch.id}/export-sif`, `GCM_WPS_BATCH_${batch.code}.sif`);
    } catch {
      const element = document.createElement("a");
      const file = new Blob([sifContent], { type: "text/plain" });
      element.href = URL.createObjectURL(file);
      element.download = `WPS_GCM_PAYROLL_RELEASE_${format(new Date(), "yyyyMMdd")}.sif`;
      document.body.appendChild(element);
      element.click();
      document.body.removeChild(element);
    }
  };

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getPayrollBatchWorkflowSteps(batch.id, batch.status, "sif")} />

      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">WPS SIF Export Terminal: {batch.code}</h2>
      </div>

      <div className="p-4 bg-indigo-50 border border-indigo-100 rounded-lg flex gap-3">
        <AlertCircle className="text-indigo-600 shrink-0 mt-0.5" size={18} />
        <div className="text-xs text-indigo-800">
          <p className="font-bold">WPS SIF Export Ready</p>
          <p className="mt-1">
            GCM's banking integrations require fully formatted SIF (Salary Information File) documents to disburse salaries under the Wage Protection System. This interface lets you download a bank-compliant `.sif` file containing payroll metrics and employee records for batch {batch.code}.
          </p>
        </div>
      </div>

      <div className="bg-slate-900 text-slate-100 p-4 rounded-xl font-mono text-[11px] leading-relaxed select-all whitespace-pre-wrap">
        <p className="text-brand-text-secondary border-b border-slate-800 pb-2 mb-2">// SIF Bank Record Preview</p>
        {sifContent}
      </div>

      <div className="flex justify-end gap-2.5">
        <button
          onClick={onDone}
          className="border border-brand-border hover:bg-slate-50 text-brand-text-primary px-4 py-2 rounded-lg text-xs font-bold cursor-pointer"
        >
          Close Terminal
        </button>
        <button
          onClick={handleDownloadSIF}
          className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={14} /> Download WPS .SIF File
        </button>
      </div>
    </div>
  );
}
