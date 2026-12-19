import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useState, useEffect } from "react";
import axios from "axios";
import {
  Briefcase,
  Plus,
  X,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  ShieldAlert,
  TrendingUp,
  Check,
} from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { shouldMask, hasPermission } from "../../../lib/erp-engines";

const getRole = () => sessionRoleValue() || "Viewer";

export default function SubcontractsAndWipPanel({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canEdit = hasPermission(role, "projects", "edit") && !isFinancialMasked;
  const canApproveSub = hasPermission(role, "finance", "approve") || hasPermission(role, "projects", "approve");
  const canRunWip = hasPermission(role, "finance", "approve");

  const [data, setData] = useState<{ subcontracts: any[]; summary: any }>({
    subcontracts: [],
    summary: { count: 0, totalContractValue: 0, totalCertified: 0, totalRemainingCommitment: 0, totalRetentionHeld: 0 },
  });
  const [wipRuns, setWipRuns] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [showSubForm, setShowSubForm] = useState(false);
  const [subForm, setSubForm] = useState({
    vendorId: "",
    title: "",
    trade: "MEP",
    contractValue: "",
    retentionPct: "10",
    stageId: "",
    notes: "",
  });

  const [activeIpcSubId, setActiveIpcSubId] = useState<string | null>(null);
  const [ipcForm, setIpcForm] = useState({
    periodLabel: new Date().toISOString().slice(0, 7),
    cumulativeWorkVal: "",
    advanceDeducted: "0",
    notes: "",
  });

  const [activeBcSubId, setActiveBcSubId] = useState<string | null>(null);
  const [bcForm, setBcForm] = useState({ description: "", amount: "" });

  const [wipMonth, setWipMonth] = useState(new Date().toISOString().slice(0, 7));
  const [runningWip, setRunningWip] = useState(false);

  const allStages = (project.milestones || []).flatMap((m: any) =>
    (m.stages || []).map((s: any) => ({ ...s, milestoneName: m.name }))
  );

  const loadAll = async () => {
    if (!project?.id) return;
    try {
      const [subRes, wipRes, cliRes] = await Promise.all([
        axios.get(`/api/projects/${project.id}/subcontracts`),
        axios.get(`/api/projects/${project.id}/wip-runs`),
        axios.get("/api/clients?pageSize=200").catch(() => ({ data: [] })),
      ]);
      setData(subRes.data);
      setWipRuns(Array.isArray(wipRes.data) ? wipRes.data : []);
      const clientList = Array.isArray(cliRes.data) ? cliRes.data : cliRes.data?.items || [];
      setVendors(clientList);
    } catch {
      // ignore initial load fallback
    }
  };

  useEffect(() => {
    loadAll();
  }, [project?.id]);

  const handleCreateSubcontract = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/subcontracts`, {
        vendorId: subForm.vendorId,
        title: subForm.title.trim(),
        trade: subForm.trade,
        contractValue: parseFloat(subForm.contractValue) || 0,
        retentionPct: parseFloat(subForm.retentionPct) || 10,
        stageId: subForm.stageId || undefined,
        notes: subForm.notes.trim() || undefined,
      });
      setShowSubForm(false);
      setSubForm({ vendorId: "", title: "", trade: "MEP", contractValue: "", retentionPct: "10", stageId: "", notes: "" });
      setSuccess("Subcontract agreement awarded and committed.");
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create subcontract.");
    }
  };

  const handleCreateBackcharge = async (subId: string) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/subcontracts/${subId}/backcharges`, {
        description: bcForm.description.trim(),
        amount: parseFloat(bcForm.amount) || 0,
      });
      setActiveBcSubId(null);
      setBcForm({ description: "", amount: "" });
      setSuccess("Backcharge recorded — will auto-deduct on next Subcontractor IPC.");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to log backcharge.");
    }
  };

  const handleSubmitSubIpc = async (subId: string) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/subcontracts/${subId}/ipcs`, {
        periodLabel: ipcForm.periodLabel,
        cumulativeWorkVal: parseFloat(ipcForm.cumulativeWorkVal) || 0,
        advanceDeducted: parseFloat(ipcForm.advanceDeducted) || 0,
        applyOpenBackcharges: true,
        notes: ipcForm.notes.trim() || undefined,
      });
      setActiveIpcSubId(null);
      setIpcForm({ periodLabel: new Date().toISOString().slice(0, 7), cumulativeWorkVal: "", advanceDeducted: "0", notes: "" });
      setSuccess("Subcontractor IPC submitted for Finance/PM approval.");
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to submit Subcontractor IPC.");
    }
  };

  const handleApproveSubIpc = async (ipcId: string) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/subcontract-ipcs/${ipcId}/approve`);
      setSuccess("Subcontractor IPC approved — ProjectCost & balanced SOCPA GL (2010 AP / 2160 Retention) posted.");
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to approve Subcontractor IPC.");
    }
  };

  const handleRunWip = async () => {
    setRunningWip(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await axios.post(`/api/projects/${project.id}/wip-runs`, { periodMonth: wipMonth });
      setSuccess(`IFRS 15 WIP Recognition posted (${res.data.run?.code}): ${res.data.run?.wipPositionType}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to execute IFRS 15 WIP recognition.");
    } finally {
      setRunningWip(false);
    }
  };

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg text-xs flex items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Subcontractor Agreements & IPCs */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <Briefcase size={16} className="text-brand-purple" />
              <span>Subcontractor Agreements, IPCs &amp; Retention (2160)</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Commit subcontractor packages against project budgets, deduct backcharges, and auto-post AP &amp; Retention GL
            </p>
          </div>
          {canEdit && (
            <ActionButton
              type="button"
              icon={showSubForm ? X : Plus}
              variant={showSubForm ? "outline" : "primary"}
              onClick={() => setShowSubForm(!showSubForm)}
            >
              {showSubForm ? "Cancel" : "Award Subcontract"}
            </ActionButton>
          )}
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 border-b border-slate-100 bg-slate-50/40 text-xs">
          <div className="p-3 bg-white rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Total Subcontracts</span>
            <span className="text-sm font-mono font-semibold text-slate-900">
              {isFinancialMasked ? "***" : `SAR ${Number(data.summary.totalContractValue || 0).toLocaleString()}`}
            </span>
          </div>
          <div className="p-3 bg-white rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Certified Sub-IPCs</span>
            <span className="text-sm font-mono font-semibold text-brand-purple">
              {isFinancialMasked ? "***" : `SAR ${Number(data.summary.totalCertified || 0).toLocaleString()}`}
            </span>
          </div>
          <div className="p-3 bg-white rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Open Sub-Commitment</span>
            <span className="text-sm font-mono font-semibold text-amber-700">
              {isFinancialMasked ? "***" : `SAR ${Number(data.summary.totalRemainingCommitment || 0).toLocaleString()}`}
            </span>
          </div>
          <div className="p-3 bg-white rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Sub-Retention Held (2160)</span>
            <span className="text-sm font-mono font-semibold text-emerald-700">
              {isFinancialMasked ? "***" : `SAR ${Number(data.summary.totalRetentionHeld || 0).toLocaleString()}`}
            </span>
          </div>
        </div>

        {showSubForm && (
          <form onSubmit={handleCreateSubcontract} className="p-5 bg-indigo-50/40 border-b border-indigo-100 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Subcontractor Vendor *</label>
                <select
                  required
                  value={subForm.vendorId}
                  onChange={(e) => setSubForm({ ...subForm, vendorId: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="">-- Select Subcontractor / Vendor --</option>
                  {vendors.map((v: any) => (
                    <option key={v.id} value={v.id}>{v.name} ({v.type})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Package Title *</label>
                <input
                  type="text"
                  required
                  value={subForm.title}
                  onChange={(e) => setSubForm({ ...subForm, title: e.target.value })}
                  placeholder="e.g. HVAC & Ducting Package"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Trade</label>
                <input
                  type="text"
                  value={subForm.trade}
                  onChange={(e) => setSubForm({ ...subForm, trade: e.target.value })}
                  placeholder="Civil / MEP / Steel / Finishing"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Subcontract Value (SAR) *</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={subForm.contractValue}
                  onChange={(e) => setSubForm({ ...subForm, contractValue: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Retention Holdback (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={subForm.retentionPct}
                  onChange={(e) => setSubForm({ ...subForm, retentionPct: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Linked Stage (Optional)</label>
                <select
                  value={subForm.stageId}
                  onChange={(e) => setSubForm({ ...subForm, stageId: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="">-- Project Level --</option>
                  {allStages.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.milestoneName} — {s.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <ActionButton type="button" variant="outline" onClick={() => setShowSubForm(false)}>Cancel</ActionButton>
              <ActionButton type="submit" variant="primary" icon={CheckCircle2}>Save Subcontract</ActionButton>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-100">
          {data.subcontracts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No subcontract agreements awarded on this project yet.
            </div>
          ) : (
            data.subcontracts.map((sub: any) => (
              <div key={sub.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-brand-purple text-xs">{sub.code}</span>
                      <span className="font-bold text-slate-900 text-sm">{sub.title}</span>
                      <StatusBadge status={sub.status} variant={sub.status === "ACTIVE" ? "success" : "neutral"} />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Vendor: <strong>{sub.vendor?.name}</strong> · Trade: {sub.trade} · Retention: {sub.retentionPct}%
                      {!isFinancialMasked && ` · Value: SAR ${Number(sub.contractValue || 0).toLocaleString()} · Open Backcharges: SAR ${Number(sub.openBackcharges || 0).toLocaleString()}`}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <ActionButton
                        type="button"
                        variant="outline"
                        icon={ShieldAlert}
                        onClick={() => setActiveBcSubId(activeBcSubId === sub.id ? null : sub.id)}
                      >
                        Backcharge
                      </ActionButton>
                      <ActionButton
                        type="button"
                        variant="secondary"
                        icon={FileSpreadsheet}
                        onClick={() => setActiveIpcSubId(activeIpcSubId === sub.id ? null : sub.id)}
                      >
                        Submit Sub-IPC
                      </ActionButton>
                    </div>
                  )}
                </div>

                {activeBcSubId === sub.id && (
                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Backcharge Description *</label>
                      <input
                        type="text"
                        value={bcForm.description}
                        onChange={(e) => setBcForm({ ...bcForm, description: e.target.value })}
                        placeholder="e.g. Site crane assistance / safety rework contra-charge"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Amount (SAR) *</label>
                      <input
                        type="number"
                        step="any"
                        value={bcForm.amount}
                        onChange={(e) => setBcForm({ ...bcForm, amount: e.target.value })}
                        className="w-32 px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-mono"
                      />
                    </div>
                    <ActionButton type="button" variant="primary" onClick={() => handleCreateBackcharge(sub.id)}>Save Backcharge</ActionButton>
                  </div>
                )}

                {activeIpcSubId === sub.id && (
                  <div className="p-3 bg-indigo-50/60 border border-indigo-200 rounded-lg flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Period (YYYY-MM)</label>
                      <input
                        type="month"
                        value={ipcForm.periodLabel}
                        onChange={(e) => setIpcForm({ ...ipcForm, periodLabel: e.target.value })}
                        className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Cumulative Certified (SAR) *</label>
                      <input
                        type="number"
                        step="any"
                        value={ipcForm.cumulativeWorkVal}
                        onChange={(e) => setIpcForm({ ...ipcForm, cumulativeWorkVal: e.target.value })}
                        className="w-40 px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-mono"
                      />
                    </div>
                    <ActionButton type="button" variant="primary" onClick={() => handleSubmitSubIpc(sub.id)}>Submit Sub-IPC</ActionButton>
                  </div>
                )}

                {(sub.ipcs || []).length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-start text-xs">
                      <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Sub-IPC</th>
                          <th className="px-3 py-2">Period</th>
                          <th className="px-3 py-2 text-end">Current Work</th>
                          <th className="px-3 py-2 text-end">Ret. / Backcharges</th>
                          <th className="px-3 py-2 text-end">Gross Payable (inc. VAT)</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-end">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sub.ipcs.map((ipc: any) => (
                          <tr key={ipc.id}>
                            <td className="px-3 py-2 font-mono font-bold text-brand-purple">{ipc.code}</td>
                            <td className="px-3 py-2">{ipc.periodLabel}</td>
                            <td className="px-3 py-2 text-end font-mono">
                              {isFinancialMasked ? "***" : `SAR ${Number(ipc.currentWorkVal || 0).toLocaleString()}`}
                            </td>
                            <td className="px-3 py-2 text-end font-mono text-amber-700">
                              {isFinancialMasked ? "***" : `Ret ${Number(ipc.retentionDeducted || 0).toLocaleString()} / BC ${Number(ipc.backchargesDeducted || 0).toLocaleString()}`}
                            </td>
                            <td className="px-3 py-2 text-end font-mono font-bold text-slate-900">
                              {isFinancialMasked ? "***" : `SAR ${Number(ipc.grossPayable || 0).toLocaleString()}`}
                            </td>
                            <td className="px-3 py-2">
                              <StatusBadge status={ipc.status} variant={ipc.status === "APPROVED" ? "success" : "warning"} />
                            </td>
                            <td className="px-3 py-2 text-end">
                              {ipc.status === "PENDING" && canApproveSub && (
                                <button
                                  type="button"
                                  onClick={() => handleApproveSubIpc(ipc.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  <Check size={12} /> Approve &amp; Post GL
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Monthly IFRS 15 / PoC WIP Revenue Recognition */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <TrendingUp size={16} className="text-brand-purple" />
              <span>IFRS 15 / Percentage-of-Completion (PoC) WIP Recognition</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Posts month-end Contract Asset (1270 Unbilled Revenue) or Contract Liability (2155 Overbillings) respecting locked periods
            </p>
          </div>
          {canRunWip && (
            <div className="flex items-center gap-2">
              <input
                type="month"
                value={wipMonth}
                onChange={(e) => setWipMonth(e.target.value)}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
              />
              <ActionButton type="button" variant="primary" loading={runningWip} onClick={handleRunWip}>
                {runningWip ? "Posting WIP..." : "Post Monthly WIP GL"}
              </ActionButton>
            </div>
          )}
        </div>
        {wipRuns.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No IFRS 15 WIP recognition runs posted for this project yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Run Code</th>
                  <th className="px-4 py-2.5">Period</th>
                  <th className="px-4 py-2.5 text-end">Progress %</th>
                  <th className="px-4 py-2.5 text-end">Earned Revenue</th>
                  <th className="px-4 py-2.5 text-end">Billed Revenue</th>
                  <th className="px-4 py-2.5">WIP Position</th>
                  <th className="px-4 py-2.5 text-end">WIP GL Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {wipRuns.map((r: any) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-brand-purple">{r.code}</td>
                    <td className="px-4 py-2.5 font-mono">{r.periodMonth}</td>
                    <td className="px-4 py-2.5 text-end font-mono">{r.certifiedProgressPct}%</td>
                    <td className="px-4 py-2.5 text-end font-mono">
                      {isFinancialMasked || r.earnedRevenueToDate === "Restricted" ? "***" : `SAR ${Number(r.earnedRevenueToDate || 0).toLocaleString()}`}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono">
                      {isFinancialMasked || r.billedRevenueToDate === "Restricted" ? "***" : `SAR ${Number(r.billedRevenueToDate || 0).toLocaleString()}`}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        status={r.wipPositionType}
                        variant={r.wipPositionType === "UNBILLED_ASSET" ? "info" : r.wipPositionType === "OVERBILLING_LIABILITY" ? "warning" : "success"}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono font-bold">
                      {isFinancialMasked || r.wipAmount === "Restricted" ? "***" : `SAR ${Number(r.wipAmount || 0).toLocaleString()}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
