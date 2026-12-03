import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  TrendingUp,
  Users,
  DollarSign,
  Percent,
  Calculator,
  BarChart3,
  Building2,
  Briefcase,
  UserCheck,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  EmptyState,
} from "../SharedComponents";
import ProcessingHub from "./ProcessingHub";
import Reports from "./Reports";

type HubTab = "margin" | "processing" | "reports";
type MarginDimension = "client" | "crew" | "trade";

function formatSar(val: any): string {
  if (val === "Restricted" || val === "***" || val === null || val === undefined) {
    return "Restricted";
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return "Restricted";
  return `SAR ${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPct(val: any): string {
  if (val === "Restricted" || val === "***" || val === null || val === undefined) {
    return "Restricted";
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return "Restricted";
  return `${num.toFixed(1)}%`;
}

export default function ManpowerAnalyticsHub({
  initialTab = "margin",
}: {
  initialTab?: HubTab;
}) {
  const activeRole = localStorage.getItem("gcm_user_role") || "Viewer";
  const [activeTab, setActiveTab] = useState<HubTab>(initialTab);
  const [dimension, setDimension] = useState<MarginDimension>("client");
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const fetchMarginAnalytics = () => {
    setLoading(true);
    setError(null);
    apiFetch("/api/manpower/analytics/margin", {
      headers: { "x-user-role": activeRole },
    })
      .then(async (res) => {
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.error || "Failed to load margin analytics");
        }
        return res.json();
      })
      .then((data) => {
        setAnalytics(data);
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError(err?.message || "Failed to load manpower margin analytics.");
        setLoading(false);
      });
  };

  useEffect(() => {
    if (activeTab === "margin") {
      fetchMarginAnalytics();
    }
  }, [activeTab, activeRole]);

  const summary = analytics?.summary || {};
  const rows: any[] =
    dimension === "client"
      ? analytics?.byClient || []
      : dimension === "crew"
      ? analytics?.byCrew || []
      : analytics?.byTrade || [];

  const renderMarginBadge = (pct: any) => {
    if (pct === "Restricted" || typeof pct !== "number") {
      return <span className="text-slate-400 italic font-sans">Restricted</span>;
    }
    const cls =
      pct >= 25
        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
        : pct >= 10
        ? "bg-amber-50 text-amber-700 border-amber-200"
        : "bg-rose-50 text-rose-700 border-rose-200";
    return (
      <span className={`px-2 py-0.5 rounded border font-mono text-[11px] font-black ${cls}`}>
        {pct.toFixed(1)}%
      </span>
    );
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Sub-Navigation Pills for Workspace 6 */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-2 rounded-xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("margin")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "margin"
                ? "bg-brand-purple text-white shadow-xs"
                : "text-slate-600 hover:bg-white hover:text-slate-900"
            }`}
          >
            <TrendingUp size={14} />
            Gross Margin & Utilization
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("processing")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "processing"
                ? "bg-brand-purple text-white shadow-xs"
                : "text-slate-600 hover:bg-white hover:text-slate-900"
            }`}
          >
            <Calculator size={14} />
            Payroll & Billing Hub
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("reports")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "reports"
                ? "bg-brand-purple text-white shadow-xs"
                : "text-slate-600 hover:bg-white hover:text-slate-900"
            }`}
          >
            <BarChart3 size={14} />
            Operational Reports
          </button>
        </div>
        {activeTab === "margin" && (
          <button
            type="button"
            onClick={fetchMarginAnalytics}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:text-brand-purple hover:border-brand-purple transition-colors"
          >
            <RefreshCw size={13} />
            Refresh
          </button>
        )}
      </div>

      {activeTab === "processing" && <ProcessingHub />}
      {activeTab === "reports" && <Reports />}

      {activeTab === "margin" && (
        <div className="space-y-6">
          {/* Header */}
          <div className="border-b border-brand-border pb-4">
            <PageBreadcrumb
              items={[
                { label: "Manpower" },
                { label: "Billing, Payroll & Margin" },
                { label: "Gross Margin & Utilization" },
              ]}
            />
            <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <TrendingUp size={22} />
              </div>
              <span>Manpower Profitability, Utilization & Bench Cost</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Estimated fully-loaded labor cost (direct wage + pro-rata housing/transport + GOSI employer + EOSB accrual) versus client billings
            </p>
          </div>

          {loading ? (
            <div className="p-12 text-center text-slate-500 flex flex-col items-center gap-2">
              <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-bold">Computing real-time margin & bench telemetry...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center gap-2">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          ) : (
            <>
              {analytics?.estimateNotice && <p className="bg-amber-50 border border-amber-200 rounded p-3 text-sm">{analytics.estimateNotice}</p>}
              {/* Top KPI Cards */}
              <SummaryCardGrid>
                <SummaryCard
                  title="Deployment Utilization"
                  value={`${Number(summary.deploymentUtilizationPct || 0).toFixed(1)}%`}
                  trend={{
                    value: `${summary.deployedWorkforce || 0}/${summary.activeWorkforce || 0} deployed`,
                    isPositive: Number(summary.deploymentUtilizationPct || 0) >= 60,
                  }}
                  icon={Users}
                  color="purple"
                />
                <SummaryCard
                  title="Client Revenue (Ex-VAT)"
                  value={formatSar(summary.totalBilledExVat)}
                  trend={{
                    value: `${Number(summary.totalApprovedHours || 0).toLocaleString()} hrs`,
                    isPositive: true,
                  }}
                  icon={DollarSign}
                  color="blue"
                />
                <SummaryCard
                  title="Gross Margin (Net)"
                  value={formatSar(summary.grossMarginAmount)}
                  trend={{
                    value: `Margin ${formatPct(summary.grossMarginPct)}`,
                    isPositive: typeof summary.grossMarginPct === "number" ? summary.grossMarginPct >= 15 : true,
                  }}
                  icon={Percent}
                  color="green"
                />
                <SummaryCard
                  title="Monthly Bench Burn"
                  value={formatSar(summary.monthlyBenchCost)}
                  trend={{
                    value: `${summary.benchWorkforce || 0} on bench`,
                    isPositive: (summary.benchWorkforce || 0) === 0,
                  }}
                  icon={AlertTriangle}
                  color="amber"
                />
              </SummaryCardGrid>

              {/* Breakdown Table Card */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-black uppercase tracking-wider text-slate-800">
                      Fully-Loaded Gross Margin Breakdown
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Planning estimates from the latest 150 manpower timesheets. Statutory policies are verified separately at payroll compilation.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setDimension("client")}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        dimension === "client"
                          ? "bg-white text-brand-purple shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Building2 size={13} />
                      By Client
                    </button>
                    <button
                      type="button"
                      onClick={() => setDimension("crew")}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        dimension === "crew"
                          ? "bg-white text-brand-purple shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <UserCheck size={13} />
                      By Crew
                    </button>
                    <button
                      type="button"
                      onClick={() => setDimension("trade")}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        dimension === "trade"
                          ? "bg-white text-brand-purple shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Briefcase size={13} />
                      By Trade
                    </button>
                  </div>
                </div>

                {rows.length === 0 ? (
                  <EmptyState
                    title="No Approved Timesheets Yet"
                    description="Approve at least one group timesheet to populate live client, crew, and trade gross margin analytics."
                    icon={TrendingUp}
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="py-3 px-4">
                            {dimension === "client"
                              ? "Client Partner"
                              : dimension === "crew"
                              ? "Deployment Crew"
                              : "Trade / Classification"}
                          </th>
                          <th className="py-3 px-4 text-right">Approved Hrs</th>
                          <th className="py-3 px-4 text-right">Revenue (Ex-VAT)</th>
                          <th className="py-3 px-4 text-right">Fully-Loaded Cost</th>
                          <th className="py-3 px-4 text-right">Gross Margin (SAR)</th>
                          <th className="py-3 px-4 text-right">Margin %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rows.map((r, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-bold text-slate-900">
                              {dimension === "client" && r.clientName}
                              {dimension === "crew" && (
                                <div>
                                  <Link
                                    to={`/manpower/deployment-groups/${r.crewId}`}
                                    className="text-brand-purple hover:underline font-mono mr-1.5"
                                  >
                                    {r.crewCode}
                                  </Link>
                                  <span>{r.crewName}</span>
                                  <div className="text-[10px] text-slate-400 font-normal">
                                    {r.clientName}
                                  </div>
                                </div>
                              )}
                              {dimension === "trade" && r.trade}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-slate-700">
                              {Number(r.hours || 0).toFixed(1)}h
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-indigo-700">
                              {formatSar(r.revenue)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-slate-700">
                              {formatSar(r.cost)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-black text-emerald-700">
                              {formatSar(r.margin)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {renderMarginBadge(r.marginPct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
