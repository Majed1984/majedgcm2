import { useState, useEffect } from "react";
import { BarChart3, Download, Users, DollarSign, Calendar, CheckCircle2 } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { apiFetch } from "../../../lib/api";
import { formatManpowerMoney, isMaskedValue } from "../../../lib/manpower-money";

export default function ReportTab({ requirementId }: { requirementId: string }) {
  const [reportType, setReportType] = useState<"SUMMARY" | "WORKERS" | "ATTENDANCE" | "COST">("SUMMARY");
  const [requirement, setRequirement] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchRequirement = async () => {
      try {
        setLoading(true);
        const res = await apiFetch(`/api/manpower/requirements/${requirementId}`);
        if (res.ok) {
          const data = await res.json();
          setRequirement(data);
        }
      } catch (e) {
        console.error("Failed to load requirement for reports", e);
      } finally {
        setLoading(false);
      }
    };

    if (requirementId) {
      fetchRequirement();
    }
  }, [requirementId]);

  const lines = requirement?.lines || [];
  const assignments = requirement?.assignments || [];
  const attendances = requirement?.attendances || [];

  // Summary figures
  const totalRequired = lines.reduce((sum: number, l: any) => sum + (l.required_quantity || 0), 0);
  const totalAssigned = lines.reduce((sum: number, l: any) => sum + (l.assigned_quantity || 0), 0);
  const totalMobilized = lines.reduce((sum: number, l: any) => sum + (l.mobilized_quantity || 0), 0);
  const totalRemaining = lines.reduce((sum: number, l: any) => sum + (l.remaining_quantity || 0), 0);
  const avgFulfilment = totalRequired > 0 ? Math.round((totalMobilized / totalRequired) * 100) : 0;

  // Mask-safe cost estimates (never produce NaN when rates are "Restricted")
  const hasMaskedCost = lines.some((l: any) => isMaskedValue(l.default_worker_cost_rate));
  const hasMaskedBill = lines.some((l: any) => isMaskedValue(l.client_regular_rate));
  const totalLaborCostEst = hasMaskedCost
    ? "Restricted"
    : lines.reduce((sum: number, l: any) => {
        const rate = Number(l.default_worker_cost_rate || 0);
        const qty = Number(l.required_quantity || 0);
        return sum + (Number.isFinite(rate) ? rate * 8 * 26 * qty : 0);
      }, 0);

  const totalBillingEst = hasMaskedBill
    ? "Restricted"
    : lines.reduce((sum: number, l: any) => {
        const rate = Number(l.client_regular_rate || 0);
        const qty = Number(l.required_quantity || 0);
        return sum + (Number.isFinite(rate) ? rate * 8 * 26 * qty : 0);
      }, 0);

  const handleExportCsv = () => {
    let headers: string[] = [];
    let rows: string[][] = [];

    if (reportType === "SUMMARY") {
      headers = ["Line Code", "Trade", "Skill Category", "Required Qty", "Assigned Qty", "Mobilized Qty", "Remaining Qty", "Fulfilment %", "Start Date"];
      rows = lines.map((l: any) => [
        l.code || "",
        `"${l.trade || ""}"`,
        `"${l.skill_category || ""}"`,
        String(l.required_quantity || 0),
        String(l.assigned_quantity || 0),
        String(l.mobilized_quantity || 0),
        String(l.remaining_quantity || 0),
        `${l.fulfilment_percentage || 0}%`,
        formatSafe(l.start_date, "yyyy-MM-dd") || ""
      ]);
    } else if (reportType === "WORKERS") {
      headers = ["Assignment Code", "Worker Code", "Worker Name", "Trade", "Iqama / Passport", "Status", "Start Date", "Hourly Cost (SAR)"];
      rows = assignments.map((a: any) => [
        a.code || "",
        a.worker?.code || "",
        `"${a.worker?.full_name || `${a.worker?.first_name || ""} ${a.worker?.last_name || ""}`.trim()}"`,
        `"${a.trade || a.worker?.trade || ""}"`,
        a.worker?.iqama_number || a.worker?.passport_number || "",
        a.status || "",
        formatSafe(a.start_date, "yyyy-MM-dd") || "",
        formatManpowerMoney(a.worker?.hourly_rate)
      ]);
    } else if (reportType === "ATTENDANCE") {
      headers = ["Attendance ID", "Worker Name", "Date", "Regular Hours", "Overtime Hours", "Status", "Site Location"];
      rows = attendances.map((att: any) => [
        att.id || "",
        `"${att.worker?.full_name || "Worker"}"`,
        formatSafe(att.date, "yyyy-MM-dd") || "",
        String(att.regular_hours || 8),
        String(att.overtime_hours || 0),
        att.status || "PRESENT",
        `"${att.site_location || "On-Site"}"`
      ]);
    } else if (reportType === "COST") {
      headers = ["Line Code", "Trade", "Quantity", "Worker Hourly Cost (SAR)", "Client Regular Rate (SAR)", "Est. Monthly Labor Cost (SAR)", "Est. Monthly Billing (SAR)", "Margin (SAR)"];
      rows = lines.map((l: any) => {
        const costMasked = isMaskedValue(l.default_worker_cost_rate);
        const billMasked = isMaskedValue(l.client_regular_rate);
        const costRate = costMasked ? 0 : Number(l.default_worker_cost_rate || 0);
        const billRate = billMasked ? 0 : Number(l.client_regular_rate || 0);
        const qty = Number(l.required_quantity || 0);
        const monthlyCost = costRate * 8 * 26 * qty;
        const monthlyBill = billRate * 8 * 26 * qty;
        const margin = monthlyBill - monthlyCost;
        return [
          l.code || "",
          `"${l.trade || ""}"`,
          String(qty),
          costMasked ? "Restricted" : formatManpowerMoney(costRate),
          billMasked ? "Restricted" : formatManpowerMoney(billRate),
          costMasked ? "Restricted" : formatManpowerMoney(monthlyCost),
          billMasked ? "Restricted" : formatManpowerMoney(monthlyBill),
          costMasked || billMasked ? "Restricted" : formatManpowerMoney(margin)
        ];
      });
    }

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `GCM_REQUIREMENT_${requirement?.code || requirementId}_${reportType}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <h3 className="font-bold text-slate-800">Requirement Reports & Analytics</h3>
          <p className="text-sm text-slate-500">Live operational staffing metrics and automated CSV financial exports</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleExportCsv}
            className="px-4 py-2 bg-brand-purple text-white hover:bg-indigo-700 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors shadow-sm"
          >
            <Download size={14} /> Export {reportType} CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        {/* Available Reports navigation */}
        <div className="md:col-span-1 bg-white border border-slate-200 rounded-xl p-4 space-y-2 shadow-sm h-fit">
          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Report Category</h4>
          <button
            onClick={() => setReportType("SUMMARY")}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${
              reportType === "SUMMARY" ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <BarChart3 size={16} /> Requirement Summary
          </button>
          <button
            onClick={() => setReportType("WORKERS")}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${
              reportType === "WORKERS" ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Users size={16} /> Registered Workers ({assignments.length})
          </button>
          <button
            onClick={() => setReportType("ATTENDANCE")}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${
              reportType === "ATTENDANCE" ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Calendar size={16} /> Attendance Logs ({attendances.length})
          </button>
          <button
            onClick={() => setReportType("COST")}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${
              reportType === "COST" ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <DollarSign size={16} /> Cost & Billing Analysis
          </button>
        </div>

        {/* Report Content View */}
        <div className="md:col-span-3 space-y-6">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500 text-sm">
              Loading report analytics...
            </div>
          ) : reportType === "SUMMARY" ? (
            <div className="space-y-6">
              {/* Summary KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-xs font-semibold text-slate-500 uppercase">Total Required</span>
                  <div className="text-2xl font-semibold text-slate-900 mt-1">{totalRequired}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-xs font-semibold text-slate-500 uppercase">Assigned</span>
                  <div className="text-2xl font-semibold text-indigo-600 mt-1">{totalAssigned}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-xs font-semibold text-slate-500 uppercase">Mobilized</span>
                  <div className="text-2xl font-semibold text-emerald-600 mt-1">{totalMobilized}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <span className="text-xs font-semibold text-slate-500 uppercase">Fulfilment</span>
                  <div className="text-2xl font-semibold text-slate-900 mt-1">{avgFulfilment}%</div>
                </div>
              </div>

              {/* Trade Lines Breakdown */}
              <div className="bg-white border border-brand-border rounded-xl overflow-hidden shadow-xs">
                <div className="px-6 py-3.5 bg-slate-50/90 border-b border-brand-border font-semibold text-slate-800 text-sm">
                  Trade Breakdown & Staffing Velocity
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3 text-start">Trade</th>
                      <th className="px-6 py-3 text-start">Skill Level</th>
                      <th className="px-6 py-3 text-center">Req / Mob</th>
                      <th className="px-6 py-3 text-start">Progress</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l: any) => {
                      const pct = l.required_quantity > 0 ? Math.round((l.mobilized_quantity / l.required_quantity) * 100) : 0;
                      return (
                        <tr key={l.id} className="hover:bg-slate-50">
                          <td className="px-6 py-3 font-semibold text-slate-900">{l.trade}</td>
                          <td className="px-6 py-3 text-slate-600">{l.skill_category || "Standard"}</td>
                          <td className="px-6 py-3 text-center font-mono">
                            <span className="font-semibold text-emerald-600">{l.mobilized_quantity || 0}</span> / {l.required_quantity}
                          </td>
                          <td className="px-6 py-3">
                            <div className="w-full bg-slate-200 rounded-full h-2">
                              <div className="bg-brand-purple h-2 rounded-full" style={{ width: `${Math.min(pct, 100)}%` }} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          ) : reportType === "WORKERS" ? (
            <div className="bg-white border border-brand-border rounded-xl overflow-hidden shadow-xs">
              <div className="px-6 py-3.5 bg-slate-50/90 border-b border-brand-border font-semibold text-slate-800 text-sm">
                Assigned Workers Register
              </div>
              {assignments.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-sm">No workers assigned to this requirement yet.</div>
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3 text-start">Code</th>
                      <th className="px-6 py-3 text-start">Worker Name</th>
                      <th className="px-6 py-3 text-start">Trade</th>
                      <th className="px-6 py-3 text-start">Iqama No</th>
                      <th className="px-6 py-3 text-start">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {assignments.map((a: any) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="px-6 py-3 font-mono text-xs font-semibold text-brand-purple">{a.worker?.code || a.code}</td>
                        <td className="px-6 py-3 font-medium text-slate-900">{a.worker?.full_name || "Assigned Worker"}</td>
                        <td className="px-6 py-3 text-slate-600">{a.trade || a.worker?.trade || "General"}</td>
                        <td className="px-6 py-3 font-mono text-xs text-slate-600">{a.worker?.iqama_number || "—"}</td>
                        <td className="px-6 py-3">
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {a.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          ) : reportType === "ATTENDANCE" ? (
            <div className="bg-white border border-brand-border rounded-xl overflow-hidden shadow-xs">
              <div className="px-6 py-3.5 bg-slate-50/90 border-b border-brand-border font-semibold text-slate-800 text-sm">
                Attendance & Timesheet Records
              </div>
              {attendances.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-sm">No daily attendances logged for this requirement yet.</div>
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3 text-start">Worker</th>
                      <th className="px-6 py-3 text-start">Date</th>
                      <th className="px-6 py-3 text-center">Regular Hrs</th>
                      <th className="px-6 py-3 text-center">Overtime Hrs</th>
                      <th className="px-6 py-3 text-start">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {attendances.map((att: any) => (
                      <tr key={att.id} className="hover:bg-slate-50">
                        <td className="px-6 py-3 font-medium text-slate-900">{att.worker?.full_name || "Worker"}</td>
                        <td className="px-6 py-3 text-slate-600">{formatSafe(att.date, "yyyy-MM-dd")}</td>
                        <td className="px-6 py-3 text-center font-mono">{att.regular_hours || 8}h</td>
                        <td className="px-6 py-3 text-center font-mono text-brand-purple">{att.overtime_hours || 0}h</td>
                        <td className="px-6 py-3">
                          <span className="px-2 py-0.5 text-xs font-semibold rounded bg-slate-100 text-slate-700">
                            {att.status || "PRESENT"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Cost & Billing Estimates */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs">
                  <span className="text-xs font-medium text-slate-500">Est. Monthly Labor Cost</span>
                  <div className="text-xl font-semibold text-slate-900 mt-1 font-mono">
                    {formatManpowerMoney(totalLaborCostEst)}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs">
                  <span className="text-xs font-medium text-slate-500">Est. Monthly Client Billing</span>
                  <div className="text-xl font-semibold text-brand-purple mt-1 font-mono">
                    {formatManpowerMoney(totalBillingEst)}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs">
                  <span className="text-xs font-medium text-slate-500">Gross Margin Estimate</span>
                  <div className="text-xl font-semibold text-emerald-700 mt-1 font-mono">
                    {typeof totalBillingEst === "number" && typeof totalLaborCostEst === "number"
                      ? formatManpowerMoney(totalBillingEst - totalLaborCostEst)
                      : "Restricted"}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-brand-border rounded-xl overflow-hidden shadow-xs">
                <div className="px-6 py-3.5 bg-slate-50/90 border-b border-brand-border font-semibold text-slate-800 text-sm">
                  Trade Rate Matrix (SAR)
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3 text-start">Trade</th>
                      <th className="px-6 py-3 text-start">Qty</th>
                      <th className="px-6 py-3 text-end">Cost Rate / Hr</th>
                      <th className="px-6 py-3 text-end">Client Rate / Hr</th>
                      <th className="px-6 py-3 text-end">Margin / Hr</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l: any) => {
                      const cMasked = isMaskedValue(l.default_worker_cost_rate);
                      const bMasked = isMaskedValue(l.client_regular_rate);
                      const cost = cMasked ? 0 : Number(l.default_worker_cost_rate || 0);
                      const bill = bMasked ? 0 : Number(l.client_regular_rate || 0);
                      return (
                        <tr key={l.id} className="hover:bg-slate-50">
                          <td className="px-6 py-3 font-semibold text-slate-900">{l.trade}</td>
                          <td className="px-6 py-3 font-mono">{l.required_quantity}</td>
                          <td className="px-6 py-3 text-end font-mono text-slate-700">{formatManpowerMoney(l.default_worker_cost_rate)}</td>
                          <td className="px-6 py-3 text-end font-mono font-semibold text-brand-purple">{formatManpowerMoney(l.client_regular_rate)}</td>
                          <td className="px-6 py-3 text-end font-mono font-semibold text-emerald-700">{cMasked || bMasked ? "Restricted" : formatManpowerMoney(bill - cost)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
