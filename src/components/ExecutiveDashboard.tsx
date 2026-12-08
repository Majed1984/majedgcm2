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
import { PageBreadcrumb, ErrorPanel, ApprovalAuthorityBanner } from "./SharedComponents";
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
        ? "text-emerald-700 bg-emerald-50 border-emerald-200/70"
        : badgeTone === "rose"
          ? "text-rose-700 bg-rose-50 border-rose-200/70"
          : badgeTone === "amber"
            ? "text-amber-800 bg-amber-50 border-amber-200/70"
            : "text-slate-600 bg-slate-50 border-slate-200/80";
    const pctNum = Math.min(100, Math.max(0, parseInt(String(value), 10) || 0));
    return (
    <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs flex flex-col justify-between min-h-[132px] gap-2 hover:border-slate-300 transition-colors">
      <div className="flex justify-between items-start gap-2">
        <span className="text-xs font-medium text-slate-500 leading-snug">
          {isRtl ? translateTerm(label, language) : label}
        </span>
        <div className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200/70 flex items-center justify-center text-slate-500 shrink-0">
          <Icon size={14} />
        </div>
      </div>
      <div className="mt-1">
        <span className="text-lg sm:text-xl font-semibold tabular-nums text-slate-900 tracking-tight whitespace-nowrap" dir="ltr">{value}</span>
      </div>
      <div className="flex items-center justify-between gap-2 mt-auto pt-1.5">
        <div className={clsx("inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap", toneClass)}>
          {subtitle || (isRtl ? "بيانات مباشرة" : "Current snapshot")}
        </div>
        {chartType === "progress" && (
          <div className="w-6 h-6 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={[{value: pctNum}, {value: 100 - pctNum}]} dataKey="value" cx="50%" cy="50%" innerRadius={8} outerRadius={12} startAngle={90} endAngle={-270} stroke="none">
                  <Cell fill="#4F46E5" />
                  <Cell fill="#E2E8F0" />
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
    <div className="w-full space-y-6 animate-fade-in font-sans">
      {/* Top Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white px-5 py-4 sm:px-6 sm:py-5 rounded-xl border border-brand-border shadow-xs">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "Executive & Governance" },
            { label: "Executive Dashboard" }
          ]} />
          <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 flex items-center gap-3 tracking-tight mt-0.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
               <Activity size={18} />
            </div>
            <span>{isRtl ? "لوحة القيادة التنفيذية" : "Executive Command Dashboard"}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 flex items-center gap-2">
            <span className="inline-flex rounded-full h-2 w-2 bg-emerald-500 shrink-0" />
            {isRtl ? "ملخص التشغيل والتحصيل والتكاليف المعتمدة" : "Operational decisions, approved cost activity and collection performance."}
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <div className="h-9 bg-slate-50 border border-brand-border px-3 rounded-lg flex items-center gap-2 text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap">
            <Calendar size={14} className="text-brand-purple" />
            <span>
              {isRtl
                ? new Intl.DateTimeFormat("ar-SA", { year: "numeric", month: "short", day: "numeric" }).format(new Date())
                : format(new Date(), 'MMM dd, yyyy')}
            </span>
          </div>
          <button
            type="button"
            onClick={handleExportExecutiveReport}
            disabled={exportingReport}
            className="h-9 bg-brand-purple hover:bg-indigo-700 disabled:opacity-60 text-white px-4 rounded-lg inline-flex items-center gap-2 text-xs font-semibold transition-colors shadow-xs cursor-pointer"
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7 gap-3.5">
          <KpiSparkline label="Active Enquiries" value={kpis.activeRfqs ?? 0} icon={FileText} subtitle={isRtl ? "ملخص المسار" : "Pipeline snapshot"} badgeTone="emerald" />
          <KpiSparkline label="Pending Review" value={kpis.pendingReview ?? 0} icon={Eye} subtitle={isRtl ? "في الانتظار" : "In Queue"} badgeTone="amber" />
          <KpiSparkline label="Internal Approval Pending" value={kpis.internalApprovalPending ?? 0} icon={Users} subtitle={isRtl ? "مراجعة الصلاحيات" : "DOA Review"} badgeTone="amber" />
          <KpiSparkline label="Ready For Submission" value={kpis.readyForSubmission ?? 0} icon={Send} subtitle={isRtl ? "معتمد" : "Approved"} badgeTone="emerald" />
          <KpiSparkline label="Submitted Proposals" value={kpis.submittedProposals ?? 0} icon={FileCheck} subtitle={isRtl ? "مراجعة العميل" : "Client Review"} badgeTone="slate" />
          <KpiSparkline label="Sourcing RFQs" value={kpis.sourcing ?? 0} icon={Search} subtitle={isRtl ? "المشتريات" : "Procurement"} badgeTone="slate" />
          <KpiSparkline label="Revision Stage" value={kpis.revisionStage ?? 0} icon={Edit3} subtitle={isRtl ? "مراجعات" : "Revisions"} badgeTone={Number(kpis.revisionStage || 0) > 0 ? "rose" : "slate"} />
        </div>

        {/* Row 2 KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7 gap-3.5">
          <KpiSparkline label="Closed Won" value={kpis.closedWon ?? 0} icon={Trophy} subtitle={isRtl ? `نسبة الفوز ${winRatePct}%` : `${winRatePct}% Win Rate`} badgeTone="emerald" />
          <KpiSparkline label="Closed Lost" value={kpis.closedLost ?? 0} icon={XOctagon} subtitle={isRtl ? `الخسارة ${100 - winRatePct}%` : `${100 - winRatePct}% Loss`} badgeTone={Number(kpis.closedLost || 0) > 0 ? "rose" : "slate"} />
          <KpiSparkline label="Active Opportunity Value" value={renderCurrency(kpis.activeOpportunityValue)} icon={DollarSign} subtitle={isRtl ? "الفرص المفتوحة" : "Open Pipeline"} badgeTone="emerald" />
          <KpiSparkline label="Project Progress" value={(kpis.projectProgress ?? 0) + "%"} icon={Activity} subtitle={isRtl ? "متوسط الإنجاز" : "Avg Completion"} badgeTone="emerald" chartType="progress" />
          <KpiSparkline label="Fleet Utilization" value={(kpis.fleetUtilization ?? 0) + "%"} icon={Truck} subtitle={isRtl ? "نسبة التشغيل" : "Deployed Ratio"} badgeTone="emerald" chartType="progress" />
          <KpiSparkline label="Manpower Hours This Week" value={(kpis.manpowerHoursThisWeek ?? 0).toLocaleString()} icon={Users} subtitle={isRtl ? "ساعات معتمدة" : "Approved Hrs"} badgeTone="slate" />
          <KpiSparkline label="Accounts Receivable" value={renderCurrency(kpis.accountsReceivable)} icon={DollarSign} subtitle={isRtl ? "ذمم مدينة" : "Open AR"} badgeTone={Number(kpis.accountsReceivable || 0) > 0 ? "amber" : "emerald"} />
        </div>

        {/* Row 3 KPIs */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <DollarSign size={16} className="text-brand-purple" />
              {isRtl ? "القياسات المالية والإيرادات التنفيذية" : "Collections & Operating Costs"}
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex items-center justify-between gap-3 hover:border-slate-300 transition-colors">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                 <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                 <span className="text-xs font-medium text-slate-500">{isRtl ? "الذمم الدائنة" : "Accounts Payable"}</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.accountsPayable);
                return (
                  <div className="flex items-baseline gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                     {prefix && <span className="text-xs font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-2 mt-2 text-xs flex-wrap">
                 <span className="inline-flex items-center text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200/70 whitespace-nowrap">
                   {isRtl ? "مستحقات مفتوحة" : "Open payables"}
                 </span>
                 <span className="text-slate-500">{isRtl ? "مستحقات الموردين المعتمدة" : "approved vendor payables"}</span>
              </div>
            </div>
            <div className="w-11 h-11 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center border border-amber-100 shrink-0">
              <HardHat size={20} />
            </div>
          </div>
          
          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex items-center justify-between gap-3 hover:border-slate-300 transition-colors">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                 <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                 <span className="text-xs font-medium text-slate-500">{isRtl ? "إجمالي الإيرادات (منذ بداية العام)" : "Total Income YTD"}</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.totalIncomeYtd);
                return (
                  <div className="flex items-baseline gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                     {prefix && <span className="text-xs font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-2 mt-2 text-xs flex-wrap">
                 <span className="inline-flex items-center text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/70 whitespace-nowrap">
                   <TrendingUp size={12} className="me-1" /> {isRtl ? `صافي الهامش ${netMarginPct}%` : `${netMarginPct}% Net Margin`}
                 </span>
                 <span className="text-slate-500">{isRtl ? "التحصيلات منذ بداية العام" : "year-to-date collections"}</span>
              </div>
            </div>
            <div className="w-11 h-11 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center border border-emerald-100 shrink-0">
              <Activity size={20} />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex items-center justify-between gap-3 hover:border-slate-300 transition-colors">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                 <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                 <span className="text-xs font-medium text-slate-500">{isRtl ? "إجمالي المصروفات (منذ بداية العام)" : "Total Expenses YTD"}</span>
              </div>
              {(() => {
                const { prefix, amount } = renderCardValue(kpis.totalExpensesYtd);
                return (
                  <div className="flex items-baseline gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                     {prefix && <span className="text-xs font-semibold text-slate-400">{prefix}</span>}
                     <span className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">{amount}</span>
                  </div>
                );
              })()}
              <div className="flex items-center gap-2 mt-2 text-xs flex-wrap">
                 <span className="inline-flex items-center text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200/70 whitespace-nowrap">
                   {isRtl ? `${expenseRatioPct}% من الإيرادات` : `${expenseRatioPct}% of Revenue`}
                 </span>
                 <span className="text-slate-500">{isRtl ? "التكاليف المعتمدة منذ بداية العام" : "year-to-date approved costs"}</span>
              </div>
            </div>
            <div className="w-11 h-11 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center border border-rose-100 shrink-0">
              <AlertCircle size={20} />
            </div>
          </div>
        </div>
        </div>

        {/* Charts Row */}
        {chartsError ? <ErrorPanel message={isRtl ? "تعذر تحميل الرسوم البيانية. أعد المحاولة." : "Analytics could not be loaded. Retry to restore the charts."} onRetry={loadDashboardData} /> : <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <TrendingUp size={16} className="text-brand-purple" />
              {isRtl ? "مسار الأعمال واستغلال الموارد" : "Operational pipeline & resource utilization"}
            </h3>
            <span className="text-xs font-medium text-slate-500 hidden sm:inline">
              {isRtl ? "مؤشرات التشغيل الحالية" : "Current operational indicators"}
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors lg:col-span-1">
            <div className="flex items-center justify-between gap-2 mb-5">
              <span className="text-xs font-semibold text-slate-800">{isRtl ? "نظرة عامة على مسار الاستفسارات" : "Enquiry Pipeline Overview"}</span>
              <div className="flex items-center gap-2.5 text-[11px] font-medium text-slate-500">
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-brand-purple"></div>{isRtl ? "هذا الأسبوع" : "This Week"}</div>
                <div className="flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-indigo-300"></div>{isRtl ? "الأسبوع الماضي" : "Last Week"}</div>
              </div>
            </div>
            <div className="flex-1 min-h-[190px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={rfqPipelineData}>
                  <defs>
                    <linearGradient id="colorThisWeek" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.14}/>
                      <stop offset="95%" stopColor="#4F46E5" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="name" hide />
                  <YAxis hide domain={[0, 'dataMax + 10']} />
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px', border: '1px solid #E2E8F0', boxShadow: '0 4px 10px rgb(15 23 42 / 0.08)' }}/>
                  <Area type="monotone" dataKey="ThisWeek" stroke="#4F46E5" strokeWidth={2} fillOpacity={1} fill="url(#colorThisWeek)" />
                  <Line type="monotone" dataKey="LastWeek" stroke="#A5B4FC" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <Link to="/rfqs" className="text-xs font-semibold text-brand-purple hover:underline mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span>{isRtl ? "استعراض كامل مسار طلبات التسعير" : "View full pipeline"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors lg:col-span-1">
            <span className="text-xs font-semibold text-slate-800 mb-5">{isRtl ? "استغلال الموارد حسب القسم" : "Resource utilization by module"}</span>
            <div className="flex-1 space-y-4">
              {projectProgressData.map((item, idx) => (
                <div key={idx}>
                  <div className="flex justify-between text-xs font-medium mb-1.5">
                    <span className="text-slate-700">{isRtl ? translateTerm(item.name, language) : item.name}</span>
                    <span className="text-slate-600 tabular-nums">{item.value}% <span className="font-normal text-slate-400 ms-1">{isRtl ? translateTerm(item.label, language) : item.label}</span></span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                    <div className="bg-brand-purple h-1.5 rounded-full transition-all" style={{ width: `${item.value}%` }}></div>
                  </div>
                </div>
              ))}
            </div>
            <Link to="/projects" className="text-xs font-semibold text-brand-purple hover:underline mt-5 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span>{isRtl ? "استعراض كافة المشاريع" : "View all projects"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors">
            <span className="text-xs font-semibold text-slate-800 mb-2">{isRtl ? "استغلال الأسطول" : "Fleet Utilization"}</span>
            <div className="flex-1 flex flex-col items-center justify-center relative min-h-[160px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={fleetDonut} innerRadius={58} outerRadius={76} paddingAngle={2} dataKey="value" stroke="none">
                    {fleetDonut.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-semibold tabular-nums text-slate-900">{kpis.fleetUtilization ?? 0}%</span>
                <span className="text-[11px] font-medium text-slate-500">{isRtl ? "التشغيل" : "Utilization"}</span>
              </div>
            </div>
            
            <div className="grid grid-cols-1 gap-1.5 text-xs text-slate-600 mt-2">
              {fleetDonut.map((item, i) => {
                const total = fleetDonut.reduce((sum, d) => sum + d.value, 0);
                const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
                return (
                  <div key={i} className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.fill }}></div>
                      <span>{isRtl ? translateTerm(item.name, language) : item.name}</span>
                    </div>
                    <span className="tabular-nums font-medium">{item.value} ({percent}%)</span>
                  </div>
                );
              })}
            </div>
            <Link to="/fleet" className="text-xs font-semibold text-brand-purple hover:underline mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span>{isRtl ? "نظرة عامة على الأسطول والمعدات" : "Fleet & Equipment Overview"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors">
            <span className="text-xs font-semibold text-slate-800 mb-2">{isRtl ? "توزيع القوى العاملة" : "Manpower Deployment"}</span>
            <div className="flex-1 flex flex-col items-center justify-center relative min-h-[160px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={manpowerDonut} innerRadius={58} outerRadius={76} paddingAngle={2} dataKey="value" stroke="none">
                    {manpowerDonut.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-xl font-semibold tabular-nums text-slate-900">
                  {typeof kpis.manpowerHoursThisWeek === "number" ? kpis.manpowerHoursThisWeek.toLocaleString() : "0"}
                </span>
                <span className="text-[11px] font-medium text-slate-500">{isRtl ? "إجمالي الساعات" : "Total Hours"}</span>
              </div>
            </div>
            
            <div className="grid grid-cols-1 gap-1.5 text-xs text-slate-600 mt-2">
              {manpowerDonut.map((item, i) => {
                const total = manpowerDonut.reduce((sum, d) => sum + d.value, 0);
                const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
                return (
                  <div key={i} className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.fill }}></div>
                      <span>{isRtl ? translateTerm(item.name, language) : item.name}</span>
                    </div>
                    <span className="tabular-nums font-medium">{(typeof item.value === "number" ? item.value : 0).toLocaleString()} ({percent}%)</span>
                  </div>
                );
              })}
            </div>
            <Link to="/manpower" className="text-xs font-semibold text-brand-purple hover:underline mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span>{isRtl ? "نظرة عامة على تشغيل القوى العاملة" : "Manpower Overview"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>
        </div>
        </div>

        }
        {/* Bottom Section */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors">
            <span className="text-sm font-semibold text-slate-900 mb-5">{isRtl ? "التحصيلات وتكاليف التشغيل · آخر 12 شهراً" : "Collections & operating costs · Rolling 12 months"}</span>
            
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
              <div>
                <span className="text-xs font-medium text-slate-500 mb-1 block">{isRtl ? "الذمم المدينة" : "Accounts Receivable"}</span>
                <div className="flex items-center gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                  <span className="text-base sm:text-lg font-semibold text-slate-900">{renderCurrency(kpis.accountsReceivable)}</span>
                  <DollarSign size={14} className="text-brand-blue shrink-0" />
                </div>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500 mb-1 block">{isRtl ? "الذمم الدائنة" : "Accounts Payable"}</span>
                <div className="flex items-center gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                  <span className="text-base sm:text-lg font-semibold text-slate-900">{renderCurrency(kpis.accountsPayable)}</span>
                  <HardHat size={14} className="text-amber-600 shrink-0" />
                </div>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500 mb-1 block">{isRtl ? "إجمالي الإيرادات" : "Total Income"}</span>
                <div className="flex items-center gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                  <span className="text-base sm:text-lg font-semibold text-slate-900">{renderCurrency(kpis.totalIncomeYtd)}</span>
                  <Activity size={14} className="text-emerald-600 shrink-0" />
                </div>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500 mb-1 block">{isRtl ? "إجمالي المصروفات" : "Total Expenses"}</span>
                <div className="flex items-center gap-1.5 tabular-nums whitespace-nowrap" dir="ltr">
                  <span className="text-base sm:text-lg font-semibold text-slate-900">{renderCurrency(kpis.totalExpensesYtd)}</span>
                  <AlertCircle size={14} className="text-rose-600 shrink-0" />
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-[250px]">
              {chartsError ? <p role="status" className="text-sm text-brand-text-secondary">{isRtl ? "الرسم المالي غير متاح حالياً" : "Financial chart currently unavailable."}</p> : <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={financeOverviewData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorIncome" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.18}/>
                      <stop offset="95%" stopColor="#4F46E5" stopOpacity={0}/>
                    </linearGradient>
                    <linearGradient id="colorExpenses" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.16}/>
                      <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748B' }} dy={10} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748B' }} dx={-10} tickFormatter={(value) => {
                    const n = Number(value || 0);
                    if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
                    if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}K`;
                    return `${n}`;
                  }} />
                  <CartesianGrid vertical={false} stroke="#E2E8F0" strokeDasharray="3 3" />
                  <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px', border: '1px solid #E2E8F0', boxShadow: '0 4px 10px rgb(15 23 42 / 0.08)' }} />
                  <Area type="monotone" dataKey="Income" name={isRtl ? "الإيرادات" : "Income"} stroke="#4F46E5" strokeWidth={2} fillOpacity={1} fill="url(#colorIncome)" />
                  <Area type="monotone" dataKey="Expenses" name={isRtl ? "المصروفات" : "Expenses"} stroke="#0EA5E9" strokeWidth={2} fillOpacity={1} fill="url(#colorExpenses)" />
                  <Legend verticalAlign="top" height={34} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: '11px', fontWeight: 600, color: '#64748B', paddingBottom: '16px' }} />
                </AreaChart>
              </ResponsiveContainer>}
            </div>
            <Link to="/finance/reports" className="text-xs font-semibold text-brand-purple hover:underline mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span>{isRtl ? "التقارير المالية والضريبية (ZATCA)" : "Finance Reports"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>

          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <AlertCircle size={16} className="text-amber-500" />
                {isRtl ? "مركز المخاطر والتنبيهات التشغيلية للأقسام" : "Departmental Risk & Operational Alert Center"} ({s.alerts?.length || 0})
              </span>
              <span className="text-[11px] font-medium text-slate-400">
                {isRtl ? "إجراء مطلوب" : "Action Required"}
              </span>
            </div>
            
            <div className="space-y-2.5 flex-1 overflow-y-auto max-h-[300px] pe-1">
              {s.alerts && s.alerts.length > 0 ? (
                s.alerts.map((alert: any, idx: number) => {
                  let iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                  let Icon = AlertCircle;
                  let badgeText = "ALERT";
                  let badgeClass = "bg-rose-50 text-rose-700 border-rose-200/70";

                  if (alert.type === "low_stock") {
                    iconBg = "bg-amber-50 text-amber-600 border border-amber-100";
                    Icon = HardHat;
                    badgeText = "LOW STOCK";
                    badgeClass = "bg-amber-50 text-amber-800 border-amber-200/70";
                  } else if (alert.type === "document_expiring") {
                    iconBg = "bg-indigo-50 text-brand-purple border border-indigo-100";
                    Icon = Calendar;
                    badgeText = "EXPIRING SOON";
                    badgeClass = "bg-indigo-50 text-indigo-700 border-indigo-200/70";
                  } else if (alert.type === "document_expired") {
                    iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                    Icon = AlertCircle;
                    badgeText = "EXPIRED";
                    badgeClass = "bg-rose-50 text-rose-700 border-rose-200/70";
                  } else if (alert.type === "invoice_overdue") {
                    iconBg = "bg-rose-50 text-rose-600 border border-rose-100";
                    Icon = DollarSign;
                    badgeText = "OVERDUE";
                    badgeClass = "bg-rose-50 text-rose-700 border-rose-200/70";
                  }

                  return (
                    <div key={idx} className="flex items-start justify-between gap-2.5 p-3 hover:bg-slate-50 rounded-lg border border-slate-100 transition-colors">
                      <div className="flex gap-2.5 min-w-0">
                        <div className={clsx("w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5", iconBg)}>
                          <Icon size={15} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                            <span className={clsx("text-[10px] font-semibold px-1.5 py-0.2 rounded border", badgeClass)}>
                              {badgeText}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 truncate">{alert.code}</span>
                          </div>
                          <h4 className="text-xs font-semibold text-slate-900 truncate">{alert.title}</h4>
                          <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{alert.message}</p>
                        </div>
                      </div>
                      <Link
                        to={alert.route || "/audit"}
                        className="text-xs font-semibold text-brand-purple hover:underline shrink-0 mt-1 flex items-center gap-1"
                      >
                        <span>{isRtl ? "معالجة" : "Resolve"}</span>
                        <span>{isRtl ? "←" : "→"}</span>
                      </Link>
                    </div>
                  );
                })
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[150px] text-slate-400">
                  <FileCheck size={28} className="text-slate-300 mb-2" />
                  <span className="text-xs font-medium">No operational alerts</span>
                </div>
              )}
            </div>

            <Link to="/audit" className="text-xs font-semibold text-brand-purple hover:underline mt-4 flex items-center justify-between pt-3 border-t border-slate-100">
              <span>{isRtl ? "استعراض كافة التنبيهات التشغيلية" : "View all operational alerts"}</span>
              <span>{isRtl ? "←" : "→"}</span>
            </Link>
          </div>
        </div>

        {/* Executive Approvals & Activity Timeline Grid Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors lg:col-span-2">
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileCheck size={16} className="text-emerald-600" />
                {isRtl ? "بوابة الاعتمادات التنفيذية المعلقة" : "Pending Executive Approval Gate"} ({s.approvals?.length || 0})
              </span>
              <Link
                to="/dashboard/my?tab=approvals"
                className="text-xs font-semibold text-brand-purple hover:underline whitespace-nowrap"
              >
                {isRtl ? "فتح الموافقات المطلوبة ←" : "Open Approvals Needed →"}
              </Link>
            </div>
            
            <div className="flex-1 overflow-y-auto max-h-[320px] divide-y divide-slate-100 pe-1">
              {s.approvals && s.approvals.length > 0 ? (
                s.approvals.map((appr: any) => (
                  <div key={`${appr.type}-${appr.id}`} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 px-2 rounded-lg transition-colors">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={clsx(
                          "px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 border",
                          appr.type === "Proposal" && "bg-blue-50 text-blue-700 border-blue-200/70",
                          appr.type === "Contract" && "bg-indigo-50 text-indigo-700 border-indigo-200/70",
                          (appr.type === "Timesheet" || appr.type === "ManpowerReq") && "bg-amber-50 text-amber-800 border-amber-200/70",
                          appr.type === "PurchaseOrder" && "bg-rose-50 text-rose-700 border-rose-200/70",
                          (appr.type === "BillingClaim" || appr.type === "Quotation") && "bg-emerald-50 text-emerald-700 border-emerald-200/70",
                          !["Proposal", "Contract", "Timesheet", "ManpowerReq", "PurchaseOrder", "BillingClaim", "Quotation"].includes(appr.type) && "bg-slate-100 text-slate-700 border-slate-200"
                        )}>
                          {appr.type}
                        </span>
                        <span className="text-xs font-mono font-medium text-slate-500 shrink-0">{appr.code}</span>
                        {appr.slaStatus === "BREACHED" && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 tabular-nums shrink-0">
                            {isRtl ? `متأخر +${appr.overdueHours}س` : `SLA Overdue +${appr.overdueHours}h`}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-slate-900 mt-1 truncate">{appr.title}</p>
                      <p className="text-xs text-slate-500">{appr.subtitle}</p>
                      {appr.requiredRoles && appr.requiredRoles.length > 0 && (
                        <ApprovalAuthorityBanner
                          compact
                          requiredRoles={appr.requiredRoles}
                          roleLabel={appr.requiredRoleLabel}
                          currentRole={role}
                          responsibleApprovers={appr.responsibleApprovers}
                          isMakerBlocked={Boolean(appr.approvalBlocker)}
                          blockerMessage={appr.approvalBlocker}
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                      {appr.amount !== null && appr.amount !== undefined && (
                        <span className="text-xs font-mono font-semibold text-slate-800 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200/80 tabular-nums whitespace-nowrap" dir="ltr">
                          {typeof appr.amount === "number" ? `SAR ${appr.amount.toLocaleString()}` : appr.amount}
                        </span>
                      )}
                      <Link 
                        to={appr.route} 
                        className="bg-brand-purple hover:bg-indigo-700 text-white font-semibold text-xs px-3 py-1.5 rounded-lg shadow-xs transition-colors whitespace-nowrap"
                      >
                        {isRtl ? "مراجعة واعتماد" : "Review"}
                      </Link>
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[180px] text-slate-400">
                  <div className="w-11 h-11 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-600 mb-2">
                    <FileCheck size={22} />
                  </div>
                  <span className="text-xs font-medium">Queue Clear! No pending executive approvals.</span>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs flex flex-col hover:border-slate-300 transition-colors">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Activity size={16} className="text-brand-purple" />
                {isRtl ? "آخر العمليات" : "Recent operations"}
              </span>
              <span className="inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </div>
            
            <div className="flex-1 overflow-y-auto max-h-[320px] pe-1">
              {s.recentActivity && s.recentActivity.length > 0 ? (
                <div className={clsx("relative border-slate-200/80 space-y-4 my-1", isRtl ? "border-r-2 mr-2 pr-4" : "border-l-2 ml-2 pl-4")}>
                  {s.recentActivity.slice(0, 6).map((log: any) => (
                    <div key={log.id} className="relative">
                      <span className={clsx("absolute top-1.5 bg-white border-2 border-brand-purple rounded-full h-3 w-3 flex items-center justify-center", isRtl ? "-right-[23px]" : "-left-[23px]")}>
                        <span className="bg-brand-purple rounded-full h-1 w-1"></span>
                      </span>
                      <div>
                        <p className="text-xs font-medium text-slate-800 leading-snug">{log.details}</p>
                        <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                          <span>By {log.userEmail || "System"}</span>
                          <span>•</span>
                          <span className="font-mono tabular-nums">
                            {format(new Date(log.createdAt), "MMM d, yyyy HH:mm")}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-full min-h-[180px] text-slate-400">
                  <Activity size={28} className="text-slate-300 mb-2" />
                  <span className="text-xs font-medium">No recent activity logs</span>
                </div>
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
