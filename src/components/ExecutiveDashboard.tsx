import React, { useState, useEffect, useRef } from "react";
import axios from "axios";
import { format } from "date-fns";
import { Link } from "react-router-dom";
import {
  FileText, Eye, Users, FileCheck, Send, PhoneCall, Edit3,
  Trophy, XOctagon, DollarSign, Activity, Truck, AlertCircle,
  Download, Calendar, Bell, Search, HardHat, TrendingUp
} from "lucide-react";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend
} from "recharts";
import { clsx } from "clsx";
import { PageBreadcrumb, ErrorPanel } from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";
import { useLanguage, translateTerm } from "../lib/i18n";

export default function ExecutiveDashboard({ role }: { role: string }) {
  const { language, isRtl } = useLanguage();
  const [summary, setSummary] = useState<any>(null);
  const requestGeneration = useRef(0);
  const [chartsError, setChartsError] = useState(false);
  const [charts, setCharts] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingReport, setExportingReport] = useState(false);

  const sessionToken = localStorage.getItem("gcm_token");
  const isFinanceMasked = shouldMask(role, "finance_totals");

  const renderCurrency = (val: any) => {
    if (isFinanceMasked || val === "Restricted") return isRtl ? "ر.س [محظور]" : "SAR [RESTRICTED]";
    if (typeof val === "number") {
      return isRtl ? `${(val / 1000000).toFixed(2)}M ر.س` : `SAR ${(val / 1000000).toFixed(2)}M`;
    }
    return isRtl ? "0.00M ر.س" : "SAR 0.00M";
  };

  const renderCardValue = (val: any) => {
    if (isFinanceMasked || val === "Restricted") return { prefix: isRtl ? "ر.س" : "SAR", amount: isRtl ? "[محظور]" : "[RESTRICTED]" };
    if (typeof val === "number") {
      return { prefix: isRtl ? "ر.س" : "SAR", amount: `${(val / 1000000).toFixed(2)}M` };
    }
    return { prefix: isRtl ? "ر.س" : "SAR", amount: "0.00M" };
  };

  const loadDashboardData = React.useCallback(() => {
    const request = ++requestGeneration.current;
    setLoading(true);
    setSummary(null); setCharts(null); setChartsError(false);
    setError(null);
    const token = sessionToken;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    Promise.all([
      axios.get("/api/dashboard/summary", { headers }),
      axios.get("/api/dashboard/charts", { headers }).catch(e => { console.warn("Failed to load charts", e); return { data: null }; })
    ])
      .then(([summaryRes, chartsRes]) => {
        if (request !== requestGeneration.current || token !== localStorage.getItem("gcm_token")) return;
        if (!summaryRes.data?.kpis) throw new Error("Dashboard response is incomplete. Retry to refresh the workspace.");
        setChartsError(chartsRes.data === null);
        setSummary(summaryRes.data);
        setCharts(chartsRes.data);
        setLoading(false);
      })
      .catch((err) => {
        if (request !== requestGeneration.current || token !== localStorage.getItem("gcm_token")) return;
        console.warn("Failed to load dashboard summary", err);
        const status = err?.response?.status;
        if (status === 401) {
          setError("Session expired or unauthorized. Please re-authenticate to continue. / انتهت الجلسة أو غير مصرح، يرجى إعادة تسجيل الدخول.");
        } else if (status === 403) {
          setError("Access Denied: Your account role lacks permission to view executive analytics. / تم رفض الوصول: حسابك لا يملك صلاحيات استعراض البيانات التنفيذية.");
        } else {
          setError("Failed to load dashboard data. You may not have permission, or a network error occurred.");
        }
        setLoading(false);
      });
  }, [role, sessionToken]);

  useEffect(() => {
    loadDashboardData();
    return () => { requestGeneration.current++; };
  }, [loadDashboardData]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[400px] space-y-4">
        <div className="animate-spin text-indigo-600 w-8 h-8 border-4 border-current border-t-transparent rounded-full" />
        <p className="text-slate-500 font-medium text-sm">Loading Executive Dashboard...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[400px] space-y-4 px-4">
        <div className="p-8 text-center text-red-600 bg-red-50 rounded-xl border border-red-200 max-w-lg shadow-sm">
          <AlertCircle className="w-10 h-10 mx-auto mb-3 text-red-500" />
          <p className="font-semibold text-base mb-2">{error}</p>
          <div className="flex items-center justify-center gap-3 mt-4">
            <button
              onClick={() => loadDashboardData()}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
            >
              Retry / إعادة المحاولة
            </button>
            <button
              onClick={() => {
                localStorage.removeItem("gcm_token");
                localStorage.removeItem("gcm_user");
                localStorage.removeItem("gcm_user_role");
                localStorage.removeItem("activeRole");
                window.dispatchEvent(new CustomEvent("gcm:auth_logout", { detail: { source: "explicit" } }));
              }}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium rounded-lg transition-colors"
            >
              Sign In Again / تسجيل الدخول مجدداً
            </button>
          </div>
        </div>
      </div>
    );
  }

  const s = summary || { kpis: {}, pipeline: {}, approvals: [], alerts: [], recentActivity: [] };
  const kpis = s.kpis || {};
  const pipeline = s.pipeline || {};

  const handleExportExecutiveReport = async () => {
    setExportingReport(true);
    try {
      const res = await axios.post("/api/reports/executive/export", { format: "pdf" });
      if (res.data?.downloadUrl) {
        const link = document.createElement("a");
        link.href = res.data.downloadUrl;
        link.download = res.data.filename || `executive_summary_${Date.now()}.pdf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } catch (err) {
      console.error("Failed to export executive report:", err);
    } finally {
      setExportingReport(false);
    }
  };

  const totalProposalsDecided = Number(kpis.closedWon || 0) + Number(kpis.closedLost || 0);
  const winRatePct = totalProposalsDecided > 0 ? Math.round((Number(kpis.closedWon || 0) / totalProposalsDecided) * 100) : 0;
  const netMarginPct = Number(kpis.totalIncomeYtd || 0) > 0
    ? Number((((Number(kpis.totalIncomeYtd || 0) - Number(kpis.totalExpensesYtd || 0)) / Number(kpis.totalIncomeYtd || 1)) * 100).toFixed(1))
    : 0;
  const expenseRatioPct = Number(kpis.totalIncomeYtd || 0) > 0
    ? Number(((Number(kpis.totalExpensesYtd || 0) / Number(kpis.totalIncomeYtd || 1)) * 100).toFixed(1))
    : 0;

  
  const rfqPipelineData = charts?.rfqPipeline || [];

  const projectProgressData = charts?.utilization || [];

  const fleetDonut = charts?.fleetStatus || [];

  const manpowerDonut = charts?.manpowerHours || [];

  const financeOverviewData = charts?.financeOverview || [];

  const KpiSparkline = ({ value, label, icon: Icon, subtitle, badgeTone = "slate", chartType }: any) => {
    const toneClass =
      badgeTone === "emerald"
        ? "text-emerald-700 bg-emerald-50 border-emerald-100"
        : badgeTone === "rose"
          ? "text-rose-700 bg-rose-50 border-rose-100"
          : badgeTone === "amber"
            ? "text-amber-700 bg-amber-50 border-amber-100"
            : "text-slate-600 bg-slate-50 border-slate-200";
    const pctNum = Math.min(100, Math.max(0, parseInt(String(value), 10) || 0));
    return (
    <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col justify-between min-h-40 gap-2 hover:shadow-md transition-shadow">
      <div className="flex justify-between items-start">
        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
          {isRtl ? translateTerm(label, language) : label}
        </span>
        <Icon size={16} className="text-slate-400" />
      </div>
      <div className="mt-2">
        <span className="text-2xl font-bold text-slate-800 tracking-tight">{value}</span>
      </div>
      <div className="flex items-center justify-between mt-auto pt-2">
        <div className={clsx("inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded border", toneClass)}>
          {subtitle || (isRtl ? "بيانات مباشرة" : "Current snapshot")}
        </div>
        {chartType === "progress" && (
          <div className="w-6 h-6">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={[{value: pctNum}, {value: 100 - pctNum}]} dataKey="value" cx="50%" cy="50%" innerRadius={8} outerRadius={12} startAngle={90} endAngle={-270} stroke="none">
                  <Cell fill="#4f46e5" />
                  <Cell fill="#e2e8f0" />
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
    );
  };

  return (
    <div className="w-full space-y-6 animate-fade-in p-2 md:p-4 font-sans">
      {/* Top Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-brand-border shadow-xs relative overflow-hidden">
        {/* Background Accent */}
        <div className="absolute top-0 right-0 -mt-16 -mr-16 w-64 h-64 bg-indigo-50 rounded-full blur-3xl opacity-50 pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 -mb-16 -ml-16 w-64 h-64 bg-blue-50 rounded-full blur-3xl opacity-50 pointer-events-none"></div>
        
        <div className="relative z-10">
          <PageBreadcrumb items={[
            { label: "Executive & Governance" },
            { label: "Executive Dashboard" }
          ]} />
          <h1 className="text-2xl font-bold text-brand-text-primary flex items-center gap-3 tracking-tight mt-1">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shadow-xs shrink-0">
               <Activity size={20} />
            </div>
            {isRtl ? "لوحة القيادة التنفيذية" : "Executive Command Dashboard"}
          </h1>
          <p className="text-xs font-medium text-brand-text-secondary mt-1 flex items-center gap-2">
            <span className="relative flex h-2 w-2">

              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            {isRtl ? "ملخص التشغيل والتحصيل والتكاليف المعتمدة" : "Operational decisions, approved cost activity and collection performance."}
          </p>
        </div>
        <div className="flex items-center gap-3 relative z-10 flex-wrap">
          <div className="bg-slate-50 border border-brand-border px-3.5 py-2 rounded-xl flex items-center gap-2 text-xs font-bold text-brand-text-secondary">
            <Calendar size={14} className="text-brand-purple" />
            <span>{format(new Date(), 'MMM dd, yyyy')}</span>
          </div>
          <button
            type="button"
            onClick={handleExportExecutiveReport}
            disabled={exportingReport}
            className="bg-brand-purple hover:bg-indigo-700 disabled:opacity-60 text-white px-4 py-2 rounded-xl flex items-center gap-2 text-xs font-bold transition-all shadow-sm cursor-pointer"
          >
            <Download size={14} />
            {exportingReport
              ? (isRtl ? "جاري التصدير..." : "Exporting...")
              : (isRtl ? "تصدير التقرير" : "Export Report")}
          </button>
        </div>
      </div>

      <div className="space-y-6">
        {/* Row 1 KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7 gap-4">
          <KpiSparkline label="Active Enquiries" value={kpis.activeRfqs ?? 0} icon={FileText} subtitle="Pipeline snapshot" badgeTone="emerald" />
          <KpiSparkline label="Pending Review" value={kpis.pendingReview ?? 0} icon={Eye} subtitle="In Queue" badgeTone="amber" />
          <KpiSparkline label="Internal Approval Pending" value={kpis.internalApprovalPending ?? 0} icon={Users} subtitle="DOA Review" badgeTone="amber" />
          <KpiSparkline label="Ready For Submission" value={kpis.readyForSubmission ?? 0} icon={Send} subtitle="Approved" badgeTone="emerald" />
          <KpiSparkline label="Submitted Proposals" value={kpis.submittedProposals ?? 0} icon={FileCheck} subtitle="Client Review" badgeTone="slate" />
          <KpiSparkline label="Sourcing RFQs" value={kpis.sourcing ?? 0} icon={Search} subtitle="Procurement" badgeTone="slate" />
          <KpiSparkline label="Revision Stage" value={kpis.revisionStage ?? 0} icon={Edit3} subtitle="Revisions" badgeTone={Number(kpis.revisionStage || 0) > 0 ? "rose" : "slate"} />
        </div>

        {/* Row 2 KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7 gap-4">
          <KpiSparkline label="Closed Won" value={kpis.closedWon ?? 0} icon={Trophy} subtitle={`${winRatePct}% Win Rate`} badgeTone="emerald" />
          <KpiSparkline label="Closed Lost" value={kpis.closedLost ?? 0} icon={XOctagon} subtitle={`${100 - winRatePct}% Loss`} badgeTone={Number(kpis.closedLost || 0) > 0 ? "rose" : "slate"} />
          <KpiSparkline label="Active Opportunity Value" value={renderCurrency(kpis.activeOpportunityValue)} icon={DollarSign} subtitle="Open Pipeline" badgeTone="emerald" />
          <KpiSparkline label="Project Progress" value={(kpis.projectProgress ?? 0) + "%"} icon={Activity} subtitle="Avg Completion" badgeTone="emerald" chartType="progress" />
          <KpiSparkline label="Fleet Utilization" value={(kpis.fleetUtilization ?? 0) + "%"} icon={Truck} subtitle="Deployed Ratio" badgeTone="emerald" chartType="progress" />
          <KpiSparkline label="Manpower Hours This Week" value={(kpis.manpowerHoursThisWeek ?? 0).toLocaleString()} icon={Users} subtitle="Approved Hrs" badgeTone="slate" />
          <KpiSparkline label="Accounts Receivable" value={renderCurrency(kpis.accountsReceivable)} icon={DollarSign} subtitle="Open AR" badgeTone={Number(kpis.accountsReceivable || 0) > 0 ? "amber" : "emerald"} />
        </div>

        {/* Row 3 KPIs */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              <DollarSign size={16} className="text-brand-purple" />
              {isRtl ? "القياسات المالية والإيرادات التنفيذية" : "Collections & Operating Costs"}
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-6 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between hover:shadow-md hover:border-amber-200 transition-all group relative overflow-hidden">
            <div className="absolute top-0 right-0 -mt-4 -mr-4 w-24 h-24 bg-amber-50 rounded-full blur-2xl opacity-50 transition-transform group-hover:scale-150"></div>
            <div className="relative z-10">
              <div className="flex items-center gap-2 mb-2">
                 <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                 <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Accounts Payable</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.accountsPayable);
                return (
                  <div className="flex items-baseline gap-1">
                     {prefix && <span className="text-sm font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-3xl font-extrabold text-slate-800 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium">
                 <span className="flex items-center text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded-md border border-amber-100">
                   Open payables
                 </span>
                 <span className="text-slate-400">approved vendor payables</span>
              </div>
            </div>
            <div className="w-12 h-12 bg-gradient-to-br from-amber-50 to-amber-100 text-amber-600 rounded-xl flex items-center justify-center shadow-inner relative z-10 border border-amber-200/50">
              <HardHat size={22} />
            </div>
          </div>
          
          <div className="bg-white p-6 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between hover:shadow-md hover:border-emerald-200 transition-all group relative overflow-hidden">
            <div className="absolute top-0 right-0 -mt-4 -mr-4 w-24 h-24 bg-emerald-50 rounded-full blur-2xl opacity-50 transition-transform group-hover:scale-150"></div>
            <div className="relative z-10">
              <div className="flex items-center gap-2 mb-2">
                 <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                 <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Income YTD</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.totalIncomeYtd);
                return (
                  <div className="flex items-baseline gap-1">
                     {prefix && <span className="text-sm font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-3xl font-extrabold text-slate-800 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium">
                 <span className="flex items-center text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-md border border-emerald-100">
                   <TrendingUp size={12} className="mr-1" /> {netMarginPct}% Net Margin
                 </span>
                 <span className="text-slate-400">year-to-date collections</span>
              </div>
            </div>
            <div className="w-12 h-12 bg-gradient-to-br from-emerald-50 to-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center shadow-inner relative z-10 border border-emerald-200/50">
              <Activity size={22} />
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between hover:shadow-md hover:border-rose-200 transition-all group relative overflow-hidden">
            <div className="absolute top-0 right-0 -mt-4 -mr-4 w-24 h-24 bg-rose-50 rounded-full blur-2xl opacity-50 transition-transform group-hover:scale-150"></div>
            <div className="relative z-10">
              <div className="flex items-center gap-2 mb-2">
                 <span className="w-2 h-2 rounded-full bg-rose-400"></span>
                 <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Expenses YTD</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.totalExpensesYtd);
                return (
                  <div className="flex items-baseline gap-1">
                     {prefix && <span className="text-sm font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-3xl font-extrabold text-slate-800 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium">
                 <span className="flex items-center text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded-md border border-rose-100">
                   {expenseRatioPct}% of Revenue
                 </span>
                 <span className="text-slate-400">year-to-date approved costs</span>
              </div>
            </div>
            <div className="w-12 h-12 bg-gradient-to-br from-rose-50 to-rose-100 text-rose-600 rounded-xl flex items-center justify-center shadow-inner relative z-10 border border-rose-200/50">
              <AlertCircle size={22} />
            </div>
          </div>
        </div>
        </div>

        {/* Charts Row */}
        {chartsError ? <ErrorPanel message={isRtl ? "تعذر تحميل الرسوم البيانية. أعد المحاولة." : "Analytics could not be loaded. Retry to restore the charts."} onRetry={loadDashboardData} /> : <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              <TrendingUp size={16} className="text-blue-600" />
              {isRtl ? "مسار الأعمال واستغلال الموارد" : "Operational pipeline & resource utilization"}
            </h3>
            <span className="text-[11px] font-extrabold text-brand-purple uppercase tracking-wider hidden sm:inline">
              {isRtl ? "مؤشرات التشغيل الحالية" : "Current operational indicators"}
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow lg:col-span-1">
            <div className="flex items-center justify-between mb-6">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">Enquiry Pipeline Overview</span>
              <div className="flex items-center gap-3 text-[10px] font-bold text-slate-500">
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-blue-600"></div>This Week</div>
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-indigo-400"></div>Last Week</div>
              </div>
            </div>
            <div className="flex-1 min-h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={rfqPipelineData}>
                  <defs>
                    <linearGradient id="colorThisWeek" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.1}/>
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="name" hide />
                  <YAxis hide domain={[0, 'dataMax + 10']} />
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}/>
                  <Area type="monotone" dataKey="ThisWeek" stroke="#2563eb" strokeWidth={2} fillOpacity={1} fill="url(#colorThisWeek)" />
                  <Line type="monotone" dataKey="LastWeek" stroke="#818cf8" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <Link to="/rfqs" className="text-[10px] font-bold text-brand-purple hover:underline mt-4 flex items-center justify-between">
              <span>{isRtl ? "استعراض كامل مسار طلبات التسعير" : "View full pipeline"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow lg:col-span-1">
            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-6">Resource utilization by module</span>
            <div className="flex-1 space-y-5">
              {projectProgressData.map((item, idx) => (
                <div key={idx}>
                  <div className="flex justify-between text-[10px] font-bold mb-1">
                    <span className="text-slate-600 uppercase">{item.name}</span>
                    <span className="text-slate-500">{item.value}% <span className="font-normal text-slate-400 ml-1">{item.label}</span></span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5">
                    <div className="bg-blue-600 h-1.5 rounded-full" style={{ width: `${item.value}%` }}></div>
                  </div>
                </div>
              ))}
            </div>
            <Link to="/projects" className="text-[10px] font-bold text-brand-purple hover:underline mt-6 flex items-center justify-between">
              <span>{isRtl ? "استعراض كافة المشاريع" : "View all projects"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow">
            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-2">Fleet Utilization</span>
            <div className="flex-1 flex flex-col items-center justify-center relative min-h-[160px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={fleetDonut} innerRadius={60} outerRadius={80} paddingAngle={2} dataKey="value" stroke="none">
                    {fleetDonut.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-bold text-slate-800">{kpis.fleetUtilization ?? 0}%</span>
                <span className="text-[10px] font-semibold text-slate-400">Utilization</span>
              </div>
            </div>
            
            <div className="grid grid-cols-1 gap-2 text-[10px] font-semibold text-slate-600 mt-2">
              {fleetDonut.map((item, i) => {
                const total = fleetDonut.reduce((sum, d) => sum + d.value, 0);
                const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
                return (
                  <div key={i} className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.fill }}></div>
                      {item.name}
                    </div>
                    <span>{item.value} ({percent}%)</span>
                  </div>
                );
              })}
            </div>
            <Link to="/fleet" className="text-[10px] font-bold text-brand-purple hover:underline mt-4 flex items-center justify-between">
              <span>{isRtl ? "نظرة عامة على الأسطول والمعدات" : "Fleet & Equipment Overview"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow">
            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-2">Manpower Deployment</span>
            <div className="flex-1 flex flex-col items-center justify-center relative min-h-[160px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={manpowerDonut} innerRadius={60} outerRadius={80} paddingAngle={2} dataKey="value" stroke="none">
                    {manpowerDonut.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-xl font-bold text-slate-800">
                  {typeof kpis.manpowerHoursThisWeek === "number" ? kpis.manpowerHoursThisWeek.toLocaleString() : "0"}
                </span>
                <span className="text-[10px] font-semibold text-slate-400">Total Hours</span>
              </div>
            </div>
            
            <div className="grid grid-cols-1 gap-2 text-[10px] font-semibold text-slate-600 mt-2">
              {manpowerDonut.map((item, i) => {
                const total = manpowerDonut.reduce((sum, d) => sum + d.value, 0);
                const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
                return (
                  <div key={i} className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.fill }}></div>
                      {item.name}
                    </div>
                    <span>{(typeof item.value === "number" ? item.value : 0).toLocaleString()} ({percent}%)</span>
                  </div>
                );
              })}
            </div>
            <Link to="/manpower" className="text-[10px] font-bold text-brand-purple hover:underline mt-4 flex items-center justify-between pt-5">
              <span>{isRtl ? "نظرة عامة على تشغيل القوى العاملة" : "Manpower Overview"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>
        </div>
        </div>

        }
        {/* Bottom Section */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow">
            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-6">Collections & operating costs · Rolling 12 months</span>
            
            <div className="grid grid-cols-4 gap-4 mb-8">
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 block">Accounts Receivable</span>
                <div className="flex items-end gap-2">
                  <span className="text-lg font-bold text-slate-800">{renderCurrency(kpis.accountsReceivable)}</span>
                  <DollarSign size={14} className="text-blue-500 mb-1" />
                </div>
                
              </div>
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 block">Accounts Payable</span>
                <div className="flex items-end gap-2">
                  <span className="text-lg font-bold text-slate-800">{renderCurrency(kpis.accountsPayable)}</span>
                  <HardHat size={14} className="text-emerald-500 mb-1" />
                </div>
                
              </div>
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 block">Total Income</span>
                <div className="flex items-end gap-2">
                  <span className="text-lg font-bold text-slate-800">{renderCurrency(kpis.totalIncomeYtd)}</span>
                  <Activity size={14} className="text-emerald-500 mb-1" />
                </div>
                
              </div>
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 block">Total Expenses</span>
                <div className="flex items-end gap-2">
                  <span className="text-lg font-bold text-slate-800">{renderCurrency(kpis.totalExpensesYtd)}</span>
                  <AlertCircle size={14} className="text-rose-500 mb-1" />
                </div>
                
              </div>
            </div>

            <div className="flex-1 min-h-[250px]">
              {chartsError ? <p role="status" className="text-sm text-brand-text-secondary">{isRtl ? "الرسم المالي غير متاح حالياً" : "Financial chart currently unavailable."}</p> : <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={financeOverviewData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorIncome" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.2}/>
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0}/>
                    </linearGradient>
                    <linearGradient id="colorExpenses" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2}/>
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b' }} dy={10} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b' }} dx={-10} tickFormatter={(value) => {
                    const n = Number(value || 0);
                    if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
                    if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}K`;
                    return `${n}`;
                  }} />
                  <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                  <Area type="monotone" dataKey="Income" stroke="#8b5cf6" strokeWidth={2} fillOpacity={1} fill="url(#colorIncome)" />
                  <Area type="monotone" dataKey="Expenses" stroke="#3b82f6" strokeWidth={2} fillOpacity={1} fill="url(#colorExpenses)" />
                  <Legend verticalAlign="top" height={36} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: '10px', fontWeight: 'bold', color: '#64748b', paddingBottom: '20px' }} />
                </AreaChart>
              </ResponsiveContainer>}
            </div>
            <Link to="/finance/reports" className="text-[10px] font-bold text-brand-purple hover:underline mt-4 flex items-center justify-between">
              <span>{isRtl ? "التقارير المالية والضريبية (ZATCA)" : "Finance Reports"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-6 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <AlertCircle size={16} className="text-amber-500" />
                {isRtl ? "مركز المخاطر والتنبيهات التشغيلية للأقسام" : "Departmental Risk & Operational Alert Center"} ({s.alerts?.length || 0})
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                {isRtl ? "إجراء مطلوب" : "Action Required"}
              </span>
            </div>
            
            <div className="space-y-3 flex-1 overflow-y-auto max-h-[300px] pr-1">
              {s.alerts && s.alerts.length > 0 ? (
                s.alerts.map((alert: any, idx: number) => {
                  let iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                  let Icon = AlertCircle;
                  let badgeText = "ALERT";
                  let badgeClass = "bg-rose-50 text-rose-700 border-rose-100";

                  if (alert.type === "low_stock") {
                    iconBg = "bg-amber-50 text-amber-600 border border-amber-100";
                    Icon = HardHat;
                    badgeText = "LOW STOCK";
                    badgeClass = "bg-amber-50 text-amber-700 border-amber-100";
                  } else if (alert.type === "document_expiring") {
                    iconBg = "bg-indigo-50 text-indigo-600 border border-indigo-100";
                    Icon = Calendar;
                    badgeText = "EXPIRING SOON";
                    badgeClass = "bg-indigo-50 text-indigo-700 border-indigo-100";
                  } else if (alert.type === "document_expired") {
                    iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                    Icon = AlertCircle;
                    badgeText = "EXPIRED";
                    badgeClass = "bg-rose-50 text-rose-700 border-rose-100";
                  } else if (alert.type === "invoice_overdue") {
                    iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                    Icon = DollarSign;
                    badgeText = "OVERDUE";
                    badgeClass = "bg-rose-50 text-rose-700 border-rose-100";
                  }

                  return (
                    <div key={idx} className="flex items-start justify-between gap-2 p-2.5 hover:bg-slate-50 rounded-xl border border-slate-100/80 transition-colors">
                      <div className="flex gap-3 min-w-0">
                        <div className={clsx("w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5", iconBg)}>
                          <Icon size={16} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 mb-0.5">
                            <span className={clsx("text-[9px] font-bold px-1.5 py-0.2 rounded border uppercase", badgeClass)}>
                              {badgeText}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 font-semibold truncate">{alert.code}</span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-800 truncate">{alert.title}</h4>
                          <p className="text-[10px] text-slate-500 font-medium mt-0.5 line-clamp-2">{alert.message}</p>
                        </div>
                      </div>
                      <Link
                        to={alert.route || "/audit"}
                        className="text-[10px] font-bold text-brand-purple hover:underline shrink-0 mt-1 pl-1 flex items-center gap-1"
                      >
                        <span>{isRtl ? "معالجة" : "Resolve"}</span>
                        <span>{isRtl ? "←" : "→"}</span>
                      </Link>
                    </div>
                  );
                })
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[150px] text-slate-400">
                  <FileCheck size={32} className="text-slate-300 mb-2" />
                  <span className="text-xs font-semibold">No operational alerts</span>
                </div>
              )}
            </div>

            <Link to="/audit" className="text-[10px] font-bold text-brand-purple hover:underline mt-4 flex items-center justify-between pt-3 border-t border-slate-100">
              <span>{isRtl ? "استعراض كافة التنبيهات التشغيلية" : "View all operational alerts"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>
        </div>

        {/* Executive Approvals & Activity Timeline Grid Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white p-6 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow lg:col-span-2">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <FileCheck size={16} className="text-emerald-600" />
                {isRtl ? "بوابة الاعتمادات التنفيذية المعلقة" : "Pending Executive Approval Gate"} ({s.approvals?.length || 0})
              </span>
              <span className="text-[10px] font-bold text-slate-400">
                {isRtl ? "يتطلب اعتماد" : "Requires Action"}
              </span>
            </div>
            
            <div className="flex-1 overflow-y-auto max-h-[320px] divide-y divide-slate-100 pr-1">
              {s.approvals && s.approvals.length > 0 ? (
                s.approvals.map((appr: any) => (
                  <div key={appr.id} className="py-3 flex items-center justify-between gap-4 hover:bg-slate-50/50 px-2 rounded-lg transition-colors">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={clsx(
                          "px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider shrink-0",
                          appr.type === "Proposal" && "bg-blue-50 text-blue-700 border border-blue-100",
                          appr.type === "Contract" && "bg-purple-50 text-purple-700 border border-purple-100",
                          appr.type === "Timesheet" && "bg-amber-50 text-amber-700 border border-amber-100",
                          appr.type === "PurchaseOrder" && "bg-rose-50 text-rose-700 border border-rose-100"
                        )}>
                          {appr.type}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-500 shrink-0">{appr.code}</span>
                      </div>
                      <p className="text-xs font-bold text-slate-800 mt-1 truncate">{appr.title}</p>
                      <p className="text-[10px] text-slate-400 font-semibold">{appr.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {appr.amount !== null && (
                        <span className="text-xs font-mono font-extrabold text-slate-900 bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200/40">
                          {typeof appr.amount === "number" ? `SAR ${appr.amount.toLocaleString()}` : appr.amount}
                        </span>
                      )}
                      <Link 
                        to={appr.route} 
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[10px] uppercase tracking-wider px-3 py-1.5 rounded-lg shadow-sm hover:shadow transition-all"
                      >
                        {isRtl ? "مراجعة واعتماد" : "Review"}
                      </Link>
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[200px] text-slate-400">
                  <div className="w-12 h-12 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-500 mb-2">
                    <FileCheck size={24} />
                  </div>
                  <span className="text-xs font-semibold">Queue Clear! No pending executive approvals.</span>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-slate-200 flex flex-col hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Activity size={16} className="text-indigo-600" />
                Recent operations
              </span>
              <span className="relative flex h-2 w-2">

                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
            </div>
            
            <div className="flex-1 overflow-y-auto max-h-[320px] pr-1">
              {s.recentActivity && s.recentActivity.length > 0 ? (
                <div className="relative border-l-2 border-slate-100 ml-3 pl-4 space-y-5 my-2">
                  {s.recentActivity.slice(0, 6).map((log: any) => (
                    <div key={log.id} className="relative">
                      {/* Timeline Node Icon */}
                      <span className="absolute -left-[23px] top-1 bg-white border-2 border-indigo-500 rounded-full h-3.5 w-3.5 flex items-center justify-center">
                        <span className="bg-indigo-500 rounded-full h-1.5 w-1.5"></span>
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-slate-800">{log.details}</p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-[10px] text-slate-400 font-medium">By {log.userEmail || "System"}</span>
                          <span className="text-[10px] text-slate-300">•</span>
                          <span className="text-[10px] text-slate-400 font-mono font-medium">
                            {format(new Date(log.createdAt), "MMM d, yyyy HH:mm")}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[200px] text-slate-400">
                  <Activity size={32} className="text-slate-300 mb-2" />
                  <span className="text-xs font-semibold">No recent activity logs</span>
                </div>
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
