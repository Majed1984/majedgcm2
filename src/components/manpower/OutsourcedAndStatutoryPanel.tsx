import React, { useEffect, useState } from "react";
import { Landmark, FileCheck2, Users, AlertCircle, CheckCircle2, Play, ShieldCheck } from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { formatManpowerMoney, getSafeActiveRole } from "../../lib/manpower-money";

export default function OutsourcedAndStatutoryPanel() {
  const activeRole = getSafeActiveRole();
  const [subTab, setSubTab] = useState<"GOSI" | "EOSB" | "VENDOR">("GOSI");
  const [gosiRows, setGosiRows] = useState<any[]>([]);
  const [settlements, setSettlements] = useState<any[]>([]);
  const [accruals, setAccruals] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [gosiForm, setGosiForm] = useState({
    periodMonth: new Date().toISOString().slice(0, 7),
    scope: "ALL",
    sadadReference: "",
  });

  const [eosbForm, setEosbForm] = useState({
    workerId: "",
    terminationType: "TERMINATION",
    lastWorkingDate: new Date().toISOString().slice(0, 10),
    pendingWages: "0",
    otherDeductions: "0",
  });

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [gRes, sRes, aRes, wRes] = await Promise.all([
        apiFetch("/api/manpower/gosi-remittances", { headers: { "x-user-role": activeRole } }),
        apiFetch("/api/manpower/final-settlements", { headers: { "x-user-role": activeRole } }),
        apiFetch("/api/manpower/vendor-accruals", { headers: { "x-user-role": activeRole } }),
        apiFetch("/api/manpower/workers?page=1&pageSize=200", { headers: { "x-user-role": activeRole } }),
      ]);
      const errors: string[] = [];
      if (gRes.ok) {
        setGosiRows(await gRes.json());
      } else {
        const body = await gRes.json().catch(() => ({}));
        errors.push(body.error || `GOSI remittances (${gRes.status})`);
      }
      if (sRes.ok) {
        setSettlements(await sRes.json());
      } else {
        const body = await sRes.json().catch(() => ({}));
        errors.push(body.error || `Final settlements (${sRes.status})`);
      }
      if (aRes.ok) {
        setAccruals(await aRes.json());
      } else {
        const body = await aRes.json().catch(() => ({}));
        errors.push(body.error || `Vendor accruals (${aRes.status})`);
      }
      if (wRes.ok) {
        const wData = await wRes.json();
        setWorkers(wData.items || []);
      } else {
        const body = await wRes.json().catch(() => ({}));
        errors.push(body.error || `Workers roster (${wRes.status})`);
      }
      if (errors.length > 0) {
        setError(`Failed to load statutory data: ${errors.join("; ")}`);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load statutory panels");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handlePayGosi = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await apiFetch("/api/manpower/gosi-remittances", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify(gosiForm),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Failed to post GOSI remittance");
      return;
    }
    setSuccess(`GOSI remittance ${body.remittance?.code || ""} posted to GL (Dr 2070 / Cr 1010).`);
    loadAll();
  };

  const handleCreateSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await apiFetch("/api/manpower/final-settlements", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify(eosbForm),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Failed to prepare final settlement");
      return;
    }
    setSuccess(`Final Settlement ${body.code} prepared in DRAFT.`);
    setEosbForm({ ...eosbForm, workerId: "", pendingWages: "0", otherDeductions: "0" });
    loadAll();
  };

  const handleSettlementAction = async (id: string, action: "approve" | "pay") => {
    setError(null);
    setSuccess(null);
    const res = await apiFetch(`/api/manpower/final-settlements/${id}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify({}),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || `Failed to ${action} settlement`);
      return;
    }
    setSuccess(`Final Settlement ${action === "approve" ? "approved" : "paid & offboarded"}.`);
    loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Landmark className="text-brand-purple" size={20} />
            GOSI Remittance, EOSB Final Settlements &amp; Outsourced Labor AP
          </h2>
          <p className="text-xs text-slate-500">
            SOCPA GL clearing for GOSI Payable (2070), EOSB Offboarding (2080/1250), and Subcontracted Manpower AP (5010/1050/2010)
          </p>
        </div>

        <div className="flex bg-slate-100 p-1 rounded-lg gap-1">
          {[
            { id: "GOSI", label: "GOSI Remittance", icon: ShieldCheck },
            { id: "EOSB", label: "EOSB Settlements", icon: FileCheck2 },
            { id: "VENDOR", label: "Outsourced Labor AP", icon: Users },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id as any)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 ${
                  subTab === t.id ? "bg-white text-brand-purple shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon size={13} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
          <CheckCircle2 size={15} />
          <span>{success}</span>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading statutory records...</div>
      ) : subTab === "GOSI" ? (
        <div className="space-y-4">
          <form onSubmit={handlePayGosi} className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Period Month (YYYY-MM)</label>
              <input
                type="month"
                required
                value={gosiForm.periodMonth}
                onChange={(e) => setGosiForm({ ...gosiForm, periodMonth: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Scope</label>
              <select
                value={gosiForm.scope}
                onChange={(e) => setGosiForm({ ...gosiForm, scope: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
              >
                <option value="ALL">Unified (Company + Manpower)</option>
                <option value="COMPANY">Company Employees Only</option>
                <option value="MANPOWER">GCM Manpower Employees Only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">SADAD Reference</label>
              <input
                type="text"
                placeholder="e.g. SADAD-2026-09912"
                value={gosiForm.sadadReference}
                onChange={(e) => setGosiForm({ ...gosiForm, sadadReference: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 bg-brand-purple text-white rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              <Play size={13} /> Post GOSI Remittance
            </button>
          </form>

          <div className="bg-white border border-brand-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">Code</th>
                  <th className="px-4 py-3 text-start">Period</th>
                  <th className="px-4 py-3 text-start">Scope</th>
                  <th className="px-4 py-3 text-end">Employees</th>
                  <th className="px-4 py-3 text-end">Emp Share</th>
                  <th className="px-4 py-3 text-end">Employer Share</th>
                  <th className="px-4 py-3 text-end">Total Remitted</th>
                  <th className="px-4 py-3 text-start">SADAD Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gosiRows.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No GOSI remittances posted yet.</td></tr>
                ) : (
                  gosiRows.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-800">{g.code}</td>
                      <td className="px-4 py-3 font-mono">{g.periodMonth}</td>
                      <td className="px-4 py-3">{g.scope}</td>
                      <td className="px-4 py-3 text-end font-mono">{g.employeeCount}</td>
                      <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(g.employeeShare)}</td>
                      <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(g.employerShare)}</td>
                      <td className="px-4 py-3 text-end font-mono font-semibold text-emerald-700">{formatManpowerMoney(g.totalAmount)}</td>
                      <td className="px-4 py-3 font-mono text-slate-500">{g.sadadReference || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      ) : subTab === "EOSB" ? (
        <div className="space-y-4">
          <form onSubmit={handleCreateSettlement} className="bg-slate-50 border border-brand-border rounded-xl p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Worker</label>
              <select
                required
                value={eosbForm.workerId}
                onChange={(e) => setEosbForm({ ...eosbForm, workerId: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-lg text-xs"
              >
                <option value="">Select worker...</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.full_name} ({w.trade || "General"})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Exit Type</label>
              <select
                value={eosbForm.terminationType}
                onChange={(e) => setEosbForm({ ...eosbForm, terminationType: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-lg text-xs"
              >
                <option value="TERMINATION">Termination (Art. 84 Full)</option>
                <option value="CONTRACT_EXPIRY">Contract Expiry (Art. 84 Full)</option>
                <option value="RESIGNATION">Resignation (Art. 85 Tiered)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Last Working Day</label>
              <input
                type="date"
                value={eosbForm.lastWorkingDate}
                onChange={(e) => setEosbForm({ ...eosbForm, lastWorkingDate: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-lg text-xs"
              />
            </div>
            <button type="submit" className="px-4 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer">
              Calculate EOSB Draft
            </button>
          </form>

          <div className="bg-white border border-brand-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">Code</th>
                  <th className="px-4 py-3 text-start">Worker</th>
                  <th className="px-4 py-3 text-start">Type</th>
                  <th className="px-4 py-3 text-end">EOSB Award</th>
                  <th className="px-4 py-3 text-end">Leave Pay</th>
                  <th className="px-4 py-3 text-end">Loan Offset</th>
                  <th className="px-4 py-3 text-end">Net Payout</th>
                  <th className="px-4 py-3 text-start">Status</th>
                  <th className="px-4 py-3 text-end">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settlements.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">No final settlements prepared yet.</td></tr>
                ) : (
                  settlements.map((s) => {
                    const matchedWorker = s.worker || workers.find((w) => w.id === s.workerId);
                    const workerDisplay = matchedWorker
                      ? [matchedWorker.code, matchedWorker.full_name].filter(Boolean).join(" — ")
                      : "Assigned Worker";
                    return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-800">{s.code}</td>
                      <td className="px-4 py-3 font-semibold">{workerDisplay}</td>
                      <td className="px-4 py-3">{s.terminationType}</td>
                      <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(s.eosbAward)}</td>
                      <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(s.leaveEncashment)}</td>
                      <td className="px-4 py-3 text-end font-mono text-amber-700">{formatManpowerMoney(s.loanOffset)}</td>
                      <td className="px-4 py-3 text-end font-mono font-semibold text-emerald-700">{formatManpowerMoney(s.netSettlement)}</td>
                      <td className="px-4 py-3 font-semibold">{s.status}</td>
                      <td className="px-4 py-3 text-end">
                        {s.status === "DRAFT" && (
                          <button
                            onClick={() => handleSettlementAction(s.id, "approve")}
                            className="px-2.5 py-1 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Approve
                          </button>
                        )}
                        {s.status === "APPROVED" && (
                          <button
                            onClick={() => handleSettlementAction(s.id, "pay")}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Pay &amp; Post GL
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-brand-border rounded-xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">Code</th>
                <th className="px-4 py-3 text-start">Vendor</th>
                <th className="px-4 py-3 text-start">Timesheet</th>
                <th className="px-4 py-3 text-end">Workers</th>
                <th className="px-4 py-3 text-end">Subtotal</th>
                <th className="px-4 py-3 text-end">VAT 15%</th>
                <th className="px-4 py-3 text-end">Gross AP</th>
                <th className="px-4 py-3 text-start">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accruals.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No outsourced vendor labor accruals recorded yet.</td></tr>
              ) : (
                accruals.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-800">{a.code}</td>
                    <td className="px-4 py-3 font-semibold">
                      {a.vendor ? [a.vendor.code, a.vendor.name].filter(Boolean).join(" — ") : "Outsourced Labor Vendor"}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {a.groupTimesheet?.code || (a.groupTimesheetId ? "Approved Timesheet" : "—")}
                    </td>
                    <td className="px-4 py-3 text-end font-mono">{a.workerCount}</td>
                    <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(a.subtotalAmount)}</td>
                    <td className="px-4 py-3 text-end font-mono">{formatManpowerMoney(a.vatAmount)}</td>
                    <td className="px-4 py-3 text-end font-mono font-semibold text-indigo-700">{formatManpowerMoney(a.grossAmount)}</td>
                    <td className="px-4 py-3 font-semibold text-emerald-700">{a.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </div>
  );
}
