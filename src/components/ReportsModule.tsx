import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import { 
  BarChart2, FileSpreadsheet, FileText, Download, RefreshCw, 
  CheckCircle, Database, History, Eye, Settings, Calendar,
  Filter, Search, ArrowRight, ShieldCheck, TrendingUp, AlertTriangle,
  Building2, Users, Truck, Package, DollarSign
} from "lucide-react";
import axios from "axios";
import { formatLocaleSafe, formatLocaleStringSafe } from "../lib/dateUtils";
import { 
  PageBreadcrumb, 
  ActionButton, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  FormError, 
  FormSuccess,
  LoadingSkeleton 
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

export default function ReportsModule() {
  const [loading, setLoading] = useState(false);
  const [activeStep, setActiveStep] = useState<"category" | "parameters" | "export">("category");
  const [activeTab, setActiveTab] = useState<"live" | "history">("live");
  const [selectedDomain, setSelectedDomain] = useState<string>("finance");
  
  // Filter Parameters
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [filterQuery, setFilterQuery] = useState<string>("");
  const [exportFormat, setExportFormat] = useState<"PDF" | "XLSX" | "CSV">("PDF");
  
  // Data States
  const [reportData, setReportData] = useState<any>(null);
  const [exportHistory, setExportHistory] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Pagination for Preview Table
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const activeRole = sessionRoleValue() || "Viewer";
  const isFinanceMasked = shouldMask(activeRole, "finance_totals");
  const isPayrollMasked = shouldMask(activeRole, "payroll_salaries");
  const isProcurementMasked = shouldMask(activeRole, "procurement_costs");
  const isFleetMasked = shouldMask(activeRole, "fleet_rates");

  const reportGeneration = React.useRef(0);
  const fetchReportData = async () => {
    const generation = ++reportGeneration.current;
    setReportData(null);
    setLoading(true);
    setFormError(null);
    try {
      const params: Record<string, string> = {};
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      const res = await axios.get(`/api/reports/${selectedDomain}`, {
        params,
        headers: { "x-user-role": activeRole }
      });
      if (generation !== reportGeneration.current) return;
      setReportData(res.data);
      setCurrentPage(1);
    } catch (err: any) {
      if (generation !== reportGeneration.current) return;
      setFormError(err?.response?.data?.error || "Failed to load report data.");
      setReportData(null);
    } finally {
      if (generation === reportGeneration.current) setLoading(false);
    }
  };

  const fetchExportHistory = async () => {
    setRefreshing(true);
    try {
      const res = await axios.get("/api/reports/export-history", {
        headers: { "x-user-role": activeRole }
      });
      setExportHistory(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.warn(err);
      setExportHistory([]);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (activeTab === "live") {
      fetchReportData();
    } else {
      fetchExportHistory();
    }
    return () => { reportGeneration.current++; };
  }, [selectedDomain, activeTab, activeRole, startDate, endDate]);

  const handleExport = async (formatOverride?: "PDF" | "XLSX" | "CSV") => {
    const targetFormat = formatOverride || exportFormat;
    setFormError(null);
    setFormSuccess(null);
    setExporting(true);

    try {
      const res = await axios.post(`/api/reports/${selectedDomain}/export`, {
        format: targetFormat.toLowerCase(),
        filters: { 
          role: activeRole, 
          category: selectedDomain,
          startDate,
          endDate,
          query: filterQuery 
        }
      }, {
        headers: { "x-user-role": activeRole }
      });

      if (res.data?.success || res.status === 200) {
        if (res.data?.downloadUrl) {
          const link = document.createElement("a");
          link.href = res.data.downloadUrl;
          link.download = res.data.filename || `${selectedDomain}_report_${Date.now()}.${targetFormat.toLowerCase()}`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        }

        setFormSuccess(`Official ${targetFormat} Report Generated Successfully!\n• Domain Ledger: ${selectedDomain.toUpperCase()}\n• Format: ${targetFormat}\n• Verification: SOCPA statutory audit entry recorded in immutable log.`);
        setActiveStep("export");
        if (activeTab === "history") {
          fetchExportHistory();
        }
      }
    } catch (err: any) {
      console.warn(err);
      setFormError(err.response?.data?.error || `Failed to export ${targetFormat} report. Verify your role credentials.`);
    } finally {
      setExporting(false);
    }
  };

  // Format currency strictly in SAR with tabular numbers
  const formatSAR = (amount: number | string | null | undefined, masked: boolean = false) => {
    if (masked) return "SAR [RESTRICTED]";
    if (amount === null || amount === undefined || amount === "") return "SAR 0.00";
    if (typeof amount === "string" && amount.includes("SAR")) return amount;
    return `SAR ${Number(amount || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  };

  // Domain options
  const domainTabs = [
    { id: "commercial", label: "Commercial & Sales", icon: Building2 },
    { id: "projects", label: "Project WBS & Costs", icon: BarChart2 },
    { id: "payroll", label: "Manpower & WPS Payroll", icon: Users },
    { id: "fleet", label: "Heavy Fleet Logistics", icon: Truck },
    { id: "materials", label: "Supply Chain & Inventory", icon: Package },
    { id: "finance", label: "Finance & General Ledger", icon: DollarSign },
  ];

  // Extract raw rows from response
  const rawRows: any[] = useMemo(() => {
    if (!reportData) return [];
    if (Array.isArray(reportData)) return reportData;
    if (selectedDomain === "commercial" && reportData.data && !Array.isArray(reportData.data)) {
      const proposalRows = Array.isArray(reportData.data.proposals)
        ? reportData.data.proposals.map((p: any) => ({ ...p, recordType: "Proposal" }))
        : [];
      const contractRows = Array.isArray(reportData.data.contracts)
        ? reportData.data.contracts.map((c: any) => ({ ...c, recordType: "Contract" }))
        : [];
      return [...proposalRows, ...contractRows];
    }
    if (Array.isArray(reportData.data)) return reportData.data;
    if (Array.isArray(reportData.projects)) return reportData.projects;
    if (Array.isArray(reportData.invoices)) return reportData.invoices;
    return [];
  }, [reportData, selectedDomain]);

  // Filter preview rows
  const filteredRows = useMemo(() => {
    if (!filterQuery) return rawRows;
    const q = filterQuery.toLowerCase();
    return rawRows.filter((r: any) => {
      const str = JSON.stringify(r).toLowerCase();
      return str.includes(q);
    });
  }, [rawRows, filterQuery]);

  // Paginated rows
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredRows.length / pageSize) || 1;

  // Table Headers based on domain
  const getHeaders = () => {
    switch (selectedDomain) {
      case "finance":
        return ["Invoice / Ledger Code", "Client / Account", "Taxable Amount", "VAT (15%)", "Status", "Issue Date"];
      case "payroll":
        return ["Payslip / Batch Code", "Employee Name", "Designation", "Net Salary", "WPS Status", "Disbursal Date"];
      case "commercial":
        return ["Record Code", "Client Entity", "Title & Scope", "Total Value (SAR)", "Status", "Record Date"];
      case "projects":
        return ["Project Code", "Project Name", "Client Account", "Contract Value", "Progress %", "Execution Status"];
      case "fleet":
        return ["Asset Code", "Machinery Name", "Category / Type", "Daily Rental Rate", "Operational Status"];
      case "materials":
        return ["Material SKU", "Item Description", "Current Stock", "Min Stock", "Unit Cost", "Status"];
      default:
        return ["Record Code", "Entity Context", "Metric Value", "Audit Status", "Timestamp"];
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Header & Navigation */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "System & Governance" },
            { label: "Executive Reports & BI Analytics" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <BarChart2 size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Executive Reports & BI Analytics
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Cross-module operational intelligence, automated financial consolidation, and SOCPA audit-ready export ledgers.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={fetchReportData}
            disabled={loading || refreshing}
          >
            {loading ? "Refreshing..." : "Force Live Reload"}
          </ActionButton>
          <ActionButton
            variant="primary"
            icon={Download}
            onClick={() => handleExport("PDF")}
            disabled={exporting}
          >
            {exporting ? "Generating..." : "Download Official PDF Report"}
          </ActionButton>
        </div>
      </div>

      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* 3. 4-Card KPI SummaryCardGrid (Live Computed Metrics) */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Recorded Audit Exports" 
          value={exportHistory.length} 
          icon={FileText} 
          color="purple" 
        />
        <SummaryCard 
          title="Active Ledger Rows" 
          value={`${rawRows.length} Records`} 
          icon={DollarSign} 
          color="green" 
        />
        <SummaryCard 
          title="Filtered View Count" 
          value={`${filteredRows.length} Matching`} 
          icon={Truck} 
          color="blue" 
        />
        <SummaryCard 
          title="Active Domain Module" 
          value={selectedDomain.toUpperCase()} 
          icon={ShieldCheck} 
          color="amber" 
        />
      </SummaryCardGrid>

      {/* 4. Domain Category Segmented Navigation */}
      <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-slate-600">
            Select Domain Category
          </span>
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl">
            <button
              onClick={() => setActiveTab("live")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "live"
                  ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Live Ledger Console
            </button>
            <button
              onClick={() => setActiveTab("history")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "history"
                  ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Export Audit History ({exportHistory.length})
            </button>
          </div>
        </div>

        {/* 6-Pill Segmented Domain Selector */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
          {domainTabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = selectedDomain === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setSelectedDomain(tab.id);
                  setActiveStep("category");
                }}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all cursor-pointer ${
                  isSelected
                    ? "bg-indigo-50/70 border-brand-purple text-brand-purple shadow-xs font-bold"
                    : "bg-white border-brand-border text-brand-text-secondary hover:border-slate-300 hover:text-brand-text-primary"
                }`}
              >
                <Icon size={18} className={isSelected ? "text-brand-purple mb-1.5" : "text-slate-400 mb-1.5"} />
                <span className="text-xs">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "live" ? (
        <div className="space-y-6">
          {/* 5. Live Parameterization & Report Generation Console */}
          <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-brand-border/60 pb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
                <Filter size={14} className="text-brand-purple" />
                Live Parameterization & Scope Filtering
              </h2>
              <span className="text-[11px] font-mono text-brand-text-secondary">
                Target Category: <strong className="text-brand-purple uppercase">{selectedDomain}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                  End Date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                  Search Filter
                </label>
                <div className="relative">
                  <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-brand-text-secondary" />
                  <input
                    type="text"
                    placeholder="Search by code, client, or keyword..."
                    value={filterQuery}
                    onChange={(e) => {
                      setFilterQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full ps-8 pe-3 py-2 bg-slate-50 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                  Export Document Format
                </label>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as "PDF" | "XLSX" | "CSV")}
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple cursor-pointer"
                >
                  <option value="PDF">Legal PDF Report (SOCPA Ready)</option>
                  <option value="XLSX">Excel Spreadsheet (.xlsx)</option>
                  <option value="CSV">Raw Tabular CSV Data</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-brand-border/60">
              <ActionButton
                variant="outline"
                icon={FileSpreadsheet}
                onClick={() => handleExport("XLSX")}
                disabled={exporting}
              >
                Export Excel (.xlsx) Ledger
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Download}
                onClick={() => handleExport("PDF")}
                disabled={exporting}
              >
                Download Official PDF Report
              </ActionButton>
            </div>
          </div>

          {/* Data Preview Table */}
          <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-1.5">
                  <Eye size={14} className="text-brand-purple" /> Real-Time Live Ledger Preview
                </h3>
                <span className="text-xs text-brand-text-secondary font-mono">
                  Showing {filteredRows.length} records in {selectedDomain.toUpperCase()}
                </span>
              </div>

              {loading ? (
                <LoadingSkeleton rows={5} cols={4} />
              ) : filteredRows.length === 0 ? (
                <EmptyState
                  title="No Ledger Records Found"
                  description="No records match the specified date range and search criteria in this category."
                  icon={BarChart2}
                  action={
                    <ActionButton variant="outline" icon={RefreshCw} onClick={fetchReportData}>
                      Reset Parameters
                    </ActionButton>
                  }
                />
              ) : (
                <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-start border-collapse">
                      <thead>
                        <tr className="bg-slate-50/90 border-b border-brand-border">
                          {getHeaders().map((h, idx) => (
                            <th key={idx} className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {paginatedRows.map((row: any, idx: number) => {
                          const code = row.code || row.id || `REC-${idx + 1}`;
                          const status = row.status || "ACTIVE";

                          if (selectedDomain === "commercial") {
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {typeof row.client === "string" ? row.client : (row.client?.name || "N/A")}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  <span className="font-semibold text-slate-800 block">{row.title || "Commercial Record"}</span>
                                  <span className="text-[11px] text-slate-400">
                                    {row.recordType || "Record"}{row.type ? ` • ${row.type}` : ""}
                                  </span>
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {row.value === "Restricted" ? "SAR [RESTRICTED]" : formatSAR(row.value, isFinanceMasked)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge
                                    status={status}
                                    variant={status === "WON" || status === "ACTIVE" ? "success" : status === "LOST" || status === "REJECTED" ? "error" : "info"}
                                  />
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {formatLocaleSafe(row.date || row.createdAt)}
                                </td>
                              </tr>
                            );
                          }

                          if (selectedDomain === "finance") {
                            const amountVal = row.netAmount ?? row.amount ?? row.totalAmount;
                            const isAmountRestricted = amountVal === "Restricted" || isFinanceMasked;
                            const vatVal = row.vatAmount ?? (Number.isFinite(Number(amountVal)) ? Number(amountVal) * 0.15 : 0);
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {typeof row.client === "string" ? row.client : (row.client?.name || row.clientName || row.description || "GCM Corporate")}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {isAmountRestricted ? "SAR [RESTRICTED]" : formatSAR(amountVal, false)}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-secondary">
                                  {isAmountRestricted ? "SAR [RESTRICTED]" : formatSAR(vatVal, false)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge status={status} variant={status === "PAID" ? "success" : "info"} />
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {formatLocaleSafe(row.date || row.createdAt || row.issueDate)}
                                </td>
                              </tr>
                            );
                          }

                          if (selectedDomain === "payroll") {
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {row.employee || row.worker?.name || row.employeeName || "Employee"}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {row.role || row.worker?.designation || "Technician"}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {row.netSalary === "Restricted" ? "SAR [RESTRICTED]" : formatSAR(row.netSalary ?? row.amount, isPayrollMasked)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge status={status} variant={status === "PAID" ? "success" : "warning"} />
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {formatLocaleSafe(row.date || row.issuedAt || row.createdAt)}
                                </td>
                              </tr>
                            );
                          }

                          if (selectedDomain === "projects") {
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {row.title || row.name || "Commercial Project"}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {row.clientName || row.client?.name || "Contractor"}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {row.contractValue === "Restricted" ? "SAR [RESTRICTED]" : formatSAR(row.contractValue, isFinanceMasked)}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-indigo-700">
                                  {row.progress || 0}%
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge status={status} variant={status === "COMPLETED" ? "success" : "info"} />
                                </td>
                              </tr>
                            );
                          }

                          if (selectedDomain === "fleet") {
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {row.name || "Fleet Asset"}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                  {row.type || row.category || "Heavy Equipment"}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {row.dailyRate === "Restricted" ? "SAR [RESTRICTED]" : formatSAR(row.dailyRate, isFleetMasked)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge
                                    status={status}
                                    variant={status === "AVAILABLE" ? "success" : status === "MAINTENANCE" ? "warning" : "info"}
                                  />
                                </td>
                              </tr>
                            );
                          }

                          if (selectedDomain === "materials") {
                            const qty = Number(row.quantity ?? 0);
                            const minQty = Number(row.minStock ?? 0);
                            return (
                              <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                  {code}
                                </td>
                                <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                  {row.name || "Material Item"}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums text-xs font-bold text-brand-text-primary">
                                  {qty.toLocaleString()}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums text-xs text-brand-text-secondary">
                                  {minQty.toLocaleString()}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                  {row.unitCost === "Restricted" ? "SAR [RESTRICTED]" : formatSAR(row.unitCost, isProcurementMasked)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <StatusBadge
                                    status={status}
                                    variant={qty <= minQty ? "warning" : "success"}
                                  />
                                </td>
                              </tr>
                            );
                          }

                          // Default fallback row rendering
                          return (
                            <tr key={row.id || idx} className="hover:bg-slate-50/70 transition-colors">
                              <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-purple">
                                {code}
                              </td>
                              <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                                {row.name || row.title || row.description || "Record #" + (idx + 1)}
                              </td>
                              <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                {row.category || row.type || selectedDomain.toUpperCase()}
                              </td>
                              <td className="px-5 py-3.5 font-mono tabular-nums font-bold text-xs text-brand-text-primary">
                                {formatSAR(row.amount || row.price || row.rate || row.unitCost, isProcurementMasked)}
                              </td>
                              <td className="px-5 py-3.5">
                                <StatusBadge status={status} variant="neutral" />
                              </td>
                              <td className="px-5 py-3.5 text-xs text-brand-text-secondary">
                                {formatLocaleSafe(row.createdAt || row.date)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    totalItems={filteredRows.length}
                    pageSize={pageSize}
                    onPageChange={(p) => setCurrentPage(p)}
                  />
                </div>
              )}
            </div>
        </div>
      ) : (
        /* Report Export Audit History Tab */
        <div className="bg-white rounded-xl border border-brand-border p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-brand-border/60 pb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
              <History size={14} className="text-brand-purple" />
              Statutory SOCPA Export Audit Ledger
            </h3>
            <span className="text-xs text-brand-text-secondary">
              Immutable log of generated reports
            </span>
          </div>

          {exportHistory.length === 0 ? (
            <EmptyState
              title="No Export History Recorded"
              description="No reports have been exported during this session yet. Generate an export from the Live Report Generator."
              icon={History}
            />
          ) : (
            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-start text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[11px]">
                    <th className="p-3">Log Code</th>
                    <th className="p-3">Export Action</th>
                    <th className="p-3">Target Entity</th>
                    <th className="p-3">Details</th>
                    <th className="p-3">Timestamp (UTC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {exportHistory.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/50">
                      <td className="p-3 font-mono font-bold text-brand-purple">{log.code || log.id}</td>
                      <td className="p-3 font-semibold text-brand-text-primary">{log.action}</td>
                      <td className="p-3 text-slate-700">{log.entity}</td>
                      <td className="p-3 text-brand-text-secondary">{log.details}</td>
                      <td className="p-3 font-mono text-brand-text-secondary">{formatLocaleStringSafe(log.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
