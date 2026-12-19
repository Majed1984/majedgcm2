import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from "react";
import axios from "axios";
import { 
  BarChart, Bar, Cell, PieChart, Pie, XAxis, YAxis, 
  CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from "recharts";
import { 
  Users, UserCheck, HardHat, ClipboardList, Clock, 
  TrendingUp, Download, RefreshCw, Search, FileText, 
  Activity, CheckCircle, Briefcase, ChevronRight, HelpCircle
} from "lucide-react";
import { format } from "date-fns";
import { FormError, FormSuccess } from "../SharedComponents";

interface WorkerData {
  id: string;
  code: string;
  name: string;
  trade: string;
  skillLevel: string;
  hourlyRate: number | string;
  baseSalary: number | string;
  status: string;
  createdAt: string;
}

interface RequirementData {
  id: string;
  code: string;
  clientName: string;
  projectName: string;
  trade: string;
  quantity: number;
  status: string;
  date: string;
}

interface AssignmentData {
  id: string;
  workerName: string;
  trade: string;
  status: string;
  date: string;
}

interface TimesheetData {
  id: string;
  code: string;
  workersCount: number;
  status: string;
  date: string;
}

interface ManpowerReports {
  workers: WorkerData[];
  requirements: RequirementData[];
  assignments: AssignmentData[];
  timesheets: TimesheetData[];
}

export default function Reports() {
  const [recordDates, setRecordDates] = useState({ startDate: "", endDate: "" });
  const [loading, setLoading] = useState(true);
  const [reportData, setReportData] = useState<ManpowerReports | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "workers" | "requirements" | "timesheets" | "assignments">("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [tradeFilter, setTradeFilter] = useState("ALL");
  const [exportFormat, setExportFormat] = useState<"PDF" | "CSV" | "XLSX">("PDF");
  const [exporting, setExporting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const activeRole = sessionRoleValue();

  const fetchReportData = async () => {
    setLoading(true);
    setFormError(null);
    try {
      const res = await axios.get("/api/reports/manpower", {
        headers: { "x-user-role": activeRole }, params: recordDates
      });
      setReportData(res.data.data);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Could not load the complete report.");
      setReportData(null);
      console.warn("Failed to fetch manpower reports data", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReportData();
  }, [activeRole]);

  // Handle Export API Trigger
  const handleExport = async () => {
    setFormError(null);
    setFormSuccess(null);
    setExporting(true);
    try {
      const res = await axios.post("/api/reports/manpower/export", {
        format: exportFormat,
        filters: { ...recordDates, role: activeRole, trade: tradeFilter, tab: activeTab }
      }, {
        headers: { "x-user-role": activeRole }
      });

      if (res.data.success) {
        setFormSuccess(`${exportFormat} report generated successfully. Download URL: ${res.data.downloadUrl}\n\nThis transaction has been successfully recorded in the secure ERP Audit Trail.`);
      }
    } catch (err) {
      console.error(err);
      setFormError("Failed to export report. Check user permissions.");
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
        <RefreshCw className="animate-spin text-indigo-600 w-8 h-8" />
        <p className="text-slate-500 font-medium text-sm">Querying secure manpower ledgers...</p>
      </div>
    );
  }

  // Calculate Metrics
  const workers = Array.isArray(reportData?.workers) ? reportData.workers : [];
  const requirements = Array.isArray(reportData?.requirements) ? reportData.requirements : [];
  const assignments = Array.isArray(reportData?.assignments) ? reportData.assignments : [];
  const timesheets = Array.isArray(reportData?.timesheets) ? reportData.timesheets : [];

  const totalWorkers = workers.length;
  const activeWorkers = workers.filter(w => w.status === "ACTIVE").length;
  const utilizationRate = totalWorkers > 0 ? Math.round((activeWorkers / totalWorkers) * 100) : 0;
  
  const totalOpenDemands = requirements
    .filter(r => r.status === "ACTIVE" || r.status === "APPROVED")
    .reduce((sum, r) => sum + r.quantity, 0);

  const draftTimesheets = timesheets.filter(t => t.status === "DRAFT" || t.status === "SUBMITTED").length;

  // Process data for charts
  // 1. Trade Distribution
  const tradeCounts: { [key: string]: number } = {};
  workers.forEach(w => {
    const trade = w.trade || "Other";
    tradeCounts[trade] = (tradeCounts[trade] || 0) + 1;
  });
  const tradeChartData = Object.keys(tradeCounts).map(trade => ({
    name: trade,
    value: tradeCounts[trade]
  })).sort((a, b) => b.value - a.value).slice(0, 5);

  // 2. Requirement Status Bar Chart
  const requirementChartData = requirements.slice(0, 6).map(r => ({
    code: r.code,
    quantity: r.quantity,
    client: r.clientName.substring(0, 10)
  }));

  // Unique Trades for filter dropdown
  const uniqueTrades = Array.from(new Set(workers.map(w => w.trade).filter(Boolean)));

  // Filter lists based on search
  const filteredWorkers = workers.filter(w => {
    const matchesSearch = w.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          w.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          w.trade.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesTrade = tradeFilter === "ALL" || w.trade === tradeFilter;
    return matchesSearch && matchesTrade;
  });

  const filteredRequirements = requirements.filter(r => 
    r.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.clientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.projectName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.trade.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredTimesheets = timesheets.filter(t => 
    t.code.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredAssignments = assignments.filter(a => 
    a.workerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    a.trade.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const COLORS = ["#4f46e5", "#06b6d4", "#f59e0b", "#10b981", "#8b5cf6", "#ec4899"];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3 items-end p-3 border rounded-lg">
        <label className="text-xs">Record date from<input aria-label="Report record date from" type="date" value={recordDates.startDate} onChange={e=>setRecordDates(prev=>({...prev,startDate:e.target.value}))} className="block border rounded p-2" /></label>
        <label className="text-xs">Record date to<input aria-label="Report record date to" type="date" value={recordDates.endDate} onChange={e=>setRecordDates(prev=>({...prev,endDate:e.target.value}))} className="block border rounded p-2" /></label>
        <button type="button" onClick={fetchReportData} className="border rounded p-2">Apply record dates</button>
        <p className="text-xs">Complete results within a 2,000-record budget per dataset. Dates filter record creation, not employment duration.</p>
      </div>
      <FormError message={formError} />
      <FormSuccess message={formSuccess} />
      {reportData && <>
      {/* Top Section / Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-brand-border shadow-xs">
        <div>
          <span className="text-[11px] uppercase font-bold tracking-wider text-indigo-600 bg-indigo-50 px-2 py-1 rounded">
            Labour Intelligence
          </span>
          <h2 className="text-xl font-bold mt-1 text-slate-900">Manpower Analytics & Compliance Audit</h2>
          <p className="text-xs text-slate-500 mt-1">
            Real-time insights into workforce trade distribution, utilization efficiency, contract requirements, and auditable timesheets.
          </p>
        </div>
        
        <div className="flex items-center gap-2">
          <select 
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as any)}
            className="border border-slate-200 rounded-lg text-xs p-2 bg-slate-50 text-slate-700 font-semibold focus:outline-none"
          >
            <option value="PDF">Legal PDF Document</option>
            <option value="XLSX">Excel Spreadsheet</option>
            <option value="CSV">Comma Separated (CSV)</option>
          </select>
          <button 
            onClick={handleExport}
            disabled={exporting}
            className="bg-brand-purple hover:bg-indigo-700 text-white font-bold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Download size={14} />
            {exporting ? "Exporting..." : `Export ${exportFormat}`}
          </button>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Total Workforce</span>
            <div className="text-2xl font-bold text-slate-900">{totalWorkers}</div>
            <p className="text-[11px] text-slate-500">Registered Worker Master</p>
          </div>
          <div className="p-3 bg-indigo-50 rounded-lg text-indigo-600">
            <Users size={20} />
          </div>
        </div>

        {/* KPI 2 */}
        <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Workforce Utilization</span>
            <div className="text-2xl font-bold text-slate-900">{utilizationRate}%</div>
            <p className="text-[11px] text-emerald-600 font-semibold flex items-center gap-0.5">
              <TrendingUp size={10} /> {activeWorkers} active field deployments
            </p>
          </div>
          <div className="p-3 bg-emerald-50 rounded-lg text-emerald-600">
            <UserCheck size={20} />
          </div>
        </div>

        {/* KPI 3 */}
        <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Open Trade Requirements</span>
            <div className="text-2xl font-bold text-slate-900">{totalOpenDemands}</div>
            <p className="text-[11px] text-slate-500">Awaiting Mobilization / Matching</p>
          </div>
          <div className="p-3 bg-amber-50 rounded-lg text-amber-600">
            <HardHat size={20} />
          </div>
        </div>

        {/* KPI 4 */}
        <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Pending Timesheets</span>
            <div className="text-2xl font-bold text-slate-900">{draftTimesheets}</div>
            <p className="text-[11px] text-slate-500">Awaiting Verification & Approval</p>
          </div>
          <div className="p-3 bg-purple-50 rounded-lg text-purple-600">
            <ClipboardList size={20} />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          <button
            onClick={() => { setActiveTab("overview"); setSearchQuery(""); }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "overview" 
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Executive Overview
          </button>
          <button
            onClick={() => { setActiveTab("workers"); setSearchQuery(""); }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "workers" 
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Workers Master
          </button>
          <button
            onClick={() => { setActiveTab("requirements"); setSearchQuery(""); }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "requirements" 
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Client Requirements
          </button>
          <button
            onClick={() => { setActiveTab("timesheets"); setSearchQuery(""); }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "timesheets" 
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Group Timesheets
          </button>
          <button
            onClick={() => { setActiveTab("assignments"); setSearchQuery(""); }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "assignments" 
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Active Deployments
          </button>
        </div>
      </div>

      {/* Overview tab charts */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Chart 1: Trade Distribution */}
            <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 mb-4 flex items-center gap-1.5">
                <Briefcase size={14} className="text-indigo-600" />
                Workforce Trade Distribution (Top 5)
              </h3>
              <div className="h-64">
                {tradeChartData.length === 0 ? (
                  <div className="flex items-center justify-center h-full text-xs text-slate-500">
                    No trade data registered.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={tradeChartData}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={80}
                        paddingAngle={5}
                        dataKey="value"
                      >
                        {tradeChartData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip 
                        contentStyle={{ backgroundColor: "#1e293b", color: "#f8fafc", borderRadius: "8px", fontSize: "11px" }} 
                      />
                      <Legend 
                        verticalAlign="bottom" 
                        height={36} 
                        iconType="circle"
                        formatter={(value, entry: any) => (
                          <span className="text-[11px] font-semibold text-slate-700">
                            {value} ({entry.payload.value})
                          </span>
                        )}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Chart 2: Requirement Quantities */}
            <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 mb-4 flex items-center gap-1.5">
                <HardHat size={14} className="text-indigo-600" />
                Manpower Demand by Project
              </h3>
              <div className="h-64">
                {requirementChartData.length === 0 ? (
                  <div className="flex items-center justify-center h-full text-xs text-slate-500">
                    No active manpower requirements registered.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={requirementChartData}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis dataKey="code" tick={{ fontSize: 10, fill: "#64748b" }} />
                      <YAxis tick={{ fontSize: 10, fill: "#64748b" }} />
                      <Tooltip 
                        contentStyle={{ backgroundColor: "#1e293b", color: "#f8fafc", borderRadius: "8px", fontSize: "11px" }}
                        formatter={(value) => [`${value} Workers`, "Quantity Requested"]}
                      />
                      <Bar dataKey="quantity" fill="#4f46e5" radius={[4, 4, 0, 0]}>
                        {requirementChartData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </div>

          {/* Logistics Security & Audit Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row gap-5 items-start sm:items-center justify-between">
            <div className="flex gap-3 items-start">
              <div className="p-2.5 bg-indigo-100 rounded-lg text-indigo-700 shrink-0">
                <Activity size={18} />
              </div>
              <div className="space-y-0.5">
                <h4 className="text-xs font-bold text-slate-800">Operational Compliance & Security Protocols</h4>
                <p className="text-[11px] text-slate-500">
                  Data masking for base salaries and billing rates is fully active for restricted users. Direct GCS exports are archived with standard ISO/WPS logs.
                </p>
              </div>
            </div>
            <div className="text-[11px] bg-indigo-50 border border-indigo-100 rounded px-3 py-1.5 text-indigo-700 font-semibold uppercase font-mono">
              System SecLevel: {activeRole}
            </div>
          </div>
        </div>
      )}

      {/* Grid Tabs Filter & Lists */}
      {activeTab !== "overview" && (
        <div className="bg-white border border-brand-border rounded-xl shadow-xs overflow-hidden">
          {/* Table Toolbar */}
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative max-w-sm w-full">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400">
                <Search size={14} />
              </span>
              <input
                type="text"
                placeholder={`Search ${activeTab}...`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-4 py-1.5 w-full bg-white border border-slate-200 rounded-lg text-xs placeholder-slate-400 text-slate-700 focus:outline-none focus:border-indigo-500 font-semibold"
              />
            </div>

            {activeTab === "workers" && (
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Trade:</label>
                <select
                  value={tradeFilter}
                  onChange={(e) => setTradeFilter(e.target.value)}
                  className="border border-slate-200 rounded-lg text-xs p-1.5 bg-white text-slate-700 font-semibold focus:outline-none cursor-pointer"
                >
                  <option value="ALL">All Registered Trades</option>
                  {uniqueTrades.map((t, idx) => (
                    <option key={idx} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Workers Table */}
          {activeTab === "workers" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="px-5 py-3.5">Code</th>
                    <th className="px-5 py-3.5">Full Name</th>
                    <th className="px-5 py-3.5">Designated Trade</th>
                    <th className="px-5 py-3.5">Skill Level</th>
                    <th className="px-5 py-3.5">Hourly Cost Rate</th>
                    <th className="px-5 py-3.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredWorkers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-slate-400 font-semibold">
                        No registered workers match the active filters.
                      </td>
                    </tr>
                  ) : (
                    filteredWorkers.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-5 py-3.5 font-mono font-bold text-indigo-600">{w.code}</td>
                        <td className="px-5 py-3.5 font-bold text-slate-800">{w.name}</td>
                        <td className="px-5 py-3.5 font-semibold text-slate-600">{w.trade}</td>
                        <td className="px-5 py-3.5 text-slate-500">{w.skillLevel}</td>
                        <td className="px-5 py-3.5 font-mono font-bold text-slate-700 tabular-nums">
                          {typeof w.hourlyRate === "string" ? (
                            <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[11px]">{w.hourlyRate}</span>
                          ) : `SAR ${Number(w.hourlyRate).toFixed(2)}/hr`}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase ${
                            w.status === "ACTIVE" 
                              ? "bg-emerald-50 text-emerald-700" 
                              : "bg-slate-100 text-slate-500"
                          }`}>
                            {w.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Requirements Table */}
          {activeTab === "requirements" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="px-5 py-3.5">Requirement Code</th>
                    <th className="px-5 py-3.5">Associated Client</th>
                    <th className="px-5 py-3.5">Project Name</th>
                    <th className="px-5 py-3.5">Required Trades</th>
                    <th className="px-5 py-3.5">Headcount Requested</th>
                    <th className="px-5 py-3.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredRequirements.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-slate-400 font-semibold">
                        No client requirements match the search query.
                      </td>
                    </tr>
                  ) : (
                    filteredRequirements.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-5 py-3.5 font-mono font-bold text-indigo-600">{r.code}</td>
                        <td className="px-5 py-3.5 font-bold text-slate-800">{r.clientName}</td>
                        <td className="px-5 py-3.5 font-semibold text-slate-600">{r.projectName}</td>
                        <td className="px-5 py-3.5 text-slate-500 font-medium">{r.trade}</td>
                        <td className="px-5 py-3.5 font-bold text-slate-700">{r.quantity} Workers</td>
                        <td className="px-5 py-3.5 text-right">
                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase ${
                            r.status === "ACTIVE" || r.status === "APPROVED"
                              ? "bg-indigo-50 text-indigo-700 border border-indigo-100" 
                              : r.status === "COMPLETED"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-slate-100 text-slate-500"
                          }`}>
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Timesheets Table */}
          {activeTab === "timesheets" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="px-5 py-3.5">Timesheet Code</th>
                    <th className="px-5 py-3.5">Logged Workers Count</th>
                    <th className="px-5 py-3.5">Period Generated</th>
                    <th className="px-5 py-3.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredTimesheets.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-10 text-center text-slate-400 font-semibold">
                        No active group timesheets found.
                      </td>
                    </tr>
                  ) : (
                    filteredTimesheets.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-5 py-3.5 font-mono font-bold text-indigo-600">{t.code}</td>
                        <td className="px-5 py-3.5 font-bold text-slate-800">{t.workersCount} Workers</td>
                        <td className="px-5 py-3.5 text-slate-500 font-semibold">
                          {t.date ? format(new Date(t.date), "dd MMM yyyy (hh:mm)") : "N/A"}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase ${
                            t.status === "APPROVED" || t.status === "VERIFIED"
                              ? "bg-emerald-50 text-emerald-700" 
                              : "bg-amber-50 text-amber-700"
                          }`}>
                            {t.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Assignments Table */}
          {activeTab === "assignments" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="px-5 py-3.5">Deployed Worker</th>
                    <th className="px-5 py-3.5">Designated Trade</th>
                    <th className="px-5 py-3.5">Assignment Timestamp</th>
                    <th className="px-5 py-3.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredAssignments.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-10 text-center text-slate-400 font-semibold">
                        No active worker deployment assignments found.
                      </td>
                    </tr>
                  ) : (
                    filteredAssignments.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-5 py-3.5 font-bold text-slate-800">{a.workerName}</td>
                        <td className="px-5 py-3.5 font-semibold text-slate-600">{a.trade}</td>
                        <td className="px-5 py-3.5 text-slate-500 font-semibold">
                          {a.date ? format(new Date(a.date), "dd MMM yyyy (hh:mm)") : "N/A"}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase ${
                            a.status === "ACTIVE" || a.status === "ONGOING"
                              ? "bg-indigo-50 text-indigo-700" 
                              : "bg-slate-100 text-slate-500"
                          }`}>
                            {a.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      </>}
    </div>
  );
}
