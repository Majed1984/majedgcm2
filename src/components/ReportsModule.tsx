import { useState, useEffect } from "react";
import { 
  ModulePage, SummaryCardGrid, SummaryCard, DataTable, 
  StatusBadge, ActionButton, LoadingSkeleton,
  WorkflowStepper, WorkflowStep
} from "./SharedComponents";
import { FormError, FormSuccess } from "./SharedComponents";
import { 
  TrendingUp, BarChart2, ShieldAlert, FileText, Download, 
  RefreshCw, CheckCircle, Database, History, Eye, Settings, FileSpreadsheet
} from "lucide-react";
import axios from "axios";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { formatLocaleSafe, formatLocaleStringSafe } from "../lib/dateUtils";
import ManpowerReportsView from "./manpower/Reports";

export default function ReportsModule() {
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"generate" | "history">("generate");
  const [selectedCategory, setSelectedCategory] = useState<string>("finance");
  const [exportFormat, setExportFormat] = useState<"PDF" | "XLSX">("PDF");
  const [reportData, setReportData] = useState<any>(null);
  const [exportHistory, setExportHistory] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const activeRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

  const fetchReportData = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`/api/reports/${selectedCategory}`, {
        headers: { "x-user-role": activeRole }
      });
      setReportData(res.data);
    } catch (err) {
      console.warn(err);
      setReportData(null);
    } finally {
      setLoading(false);
    }
  };

  const fetchExportHistory = async () => {
    setRefreshing(true);
    try {
      const res = await axios.get("/api/reports/export-history", {
        headers: { "x-user-role": activeRole }
      });
      setExportHistory(res.data);
    } catch (err) {
      console.warn(err);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (activeTab === "generate") {
      fetchReportData();
    } else {
      fetchExportHistory();
    }
  }, [selectedCategory, activeTab, activeRole]);

  const handleExport = async () => {
    setFormError(null);
    setFormSuccess(null);
    try {
      const res = await axios.post(`/api/reports/${selectedCategory}/export`, {
        format: exportFormat,
        filters: { role: activeRole, category: selectedCategory }
      }, {
        headers: { "x-user-role": activeRole }
      });

      if (res.data.success) {
        if (res.data.downloadUrl) {
          await downloadAuthenticatedFile(
            res.data.downloadUrl,
            res.data.filename || `${selectedCategory}_report.${exportFormat.toLowerCase()}`
          );
        }
        const msg = res.data.message || `${exportFormat} export generated and downloaded successfully.`;
        setFormSuccess(msg);
        fetchExportHistory();
      }
    } catch (err) {
      console.warn(err);
      setFormError("Failed to record export. Check role permissions.");
    }
  };

  // Dynamically map columns based on active category
  const getHeaders = () => {
    if (selectedCategory === "finance") {
      return ["Invoice Code", "Associated Client", "Billing Amount", "Invoice Status", "Created On"];
    } else if (selectedCategory === "payroll") {
      return ["Payslip Code", "Employee Name", "Designated Role", "Net Paid Amount", "Salary Status", "Issued On"];
    } else if (selectedCategory === "procurement") {
      return ["PO Code", "Supplier Name", "PO Total Amount", "PO Status", "Approved On"];
    } else if (selectedCategory === "materials") {
      return ["Material Code", "Item Name", "Current In-Stock", "Min Stock Safety", "Weighted Unit Cost", "Inventory Status"];
    } else if (selectedCategory === "fleet") {
      return ["Equipment Code", "Machine Name", "Equipment Category", "Daily Rental Rate", "Asset Status"];
    }
    return ["Log Code", "Category / Action", "Target Entity", "Target ID", "Operation Audit Trail Details", "Timestamp (UTC)"];
  };

  const getRows = () => {
    if (!reportData || !reportData.data) return [];
    return reportData.data;
  };

  return (
    <ModulePage
      title="ERP System Intelligence & Reports"
      subtitle="Generate legally compliant financial statements, payroll WPS sheets, materials stock sheets, and fleet utilization documents."
      breadcrumb={[
        { label: "Systems" },
        { label: "Reports Module" }
      ]}
    >
      <div className="space-y-6">
        <FormError message={formError} />
        <FormSuccess message={formSuccess} />
        {/* Upper Stats bar */}
        <SummaryCardGrid>
          <SummaryCard title="Compliance Reports" value="6 Core Categories" icon={FileText} color="blue" />
          <SummaryCard title="Security Level" value={activeRole} icon={ShieldAlert} color="purple" />
          <SummaryCard title="G grounded Data Source" value="PostgreSQL Engine" icon={Database} color="green" />
          <SummaryCard title="GCS Export Archive" value="Online Placeholder" icon={CheckCircle} color="slate" />
        </SummaryCardGrid>

        {/* Persistent 4-step Reporting Stepper */}
        <WorkflowStepper
          steps={[
            {
              id: "category",
              stepNumber: 1,
              label: "Domain & Category Selection",
              subtitle: `${selectedCategory.toUpperCase()} Report Selected`,
              state: activeTab === "history" ? "completed" : "completed",
              onClick: () => setActiveTab("generate"),
            },
            {
              id: "preview",
              stepNumber: 2,
              label: "Live Ledger & KPI Preview",
              subtitle: reportData ? "Real-time Records Loaded" : "Synchronizing Records",
              state: activeTab === "history" ? "completed" : (reportData ? "completed" : "current"),
              onClick: () => setActiveTab("generate"),
            },
            {
              id: "export",
              stepNumber: 3,
              label: "Official PDF / XLSX Generation",
              subtitle: `Target Format: ${exportFormat}`,
              state: activeTab === "history" ? "completed" : "current",
              onClick: () => setActiveTab("generate"),
            },
            {
              id: "history",
              stepNumber: 4,
              label: "Audit Export History",
              subtitle: `Archived Reports (${exportHistory.length})`,
              state: activeTab === "history" ? "current" : "upcoming",
              onClick: () => setActiveTab("history"),
            },
          ]}
          currentStepId={activeTab === "history" ? "history" : "export"}
          title="Enterprise Reporting & Compliance Export Pipeline"
        />

        {/* Tab Selector */}
        <div className="flex border-b border-brand-border">
          <button
            onClick={() => setActiveTab("generate")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "generate" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Live Report Generator
          </button>
          <button
            onClick={() => setActiveTab("history")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "history" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Report Export Audit History
          </button>
        </div>

        {activeTab === "generate" ? (
          <div className="space-y-6">
            {/* Control Panel */}
            <div className="bg-brand-card border border-brand-border rounded-xl p-5 shadow-xs grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">
                  Report Category
                </label>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple cursor-pointer"
                >
                  <option value="finance">Finance & Client Invoices</option>
                  <option value="payroll">Payroll & Employee Wages</option>
                  <option value="procurement">Procurement Purchase Orders</option>
                  <option value="materials">Materials & Warehousing Stock</option>
                  <option value="fleet">Fleet Equipment Assets</option>
                  <option value="manpower">Manpower Deployment & Demands</option>
                  <option value="audit">Secure Operations Audit Trail</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">
                  Export Document Format
                </label>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as "PDF" | "XLSX")}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple cursor-pointer"
                >
                  <option value="PDF">Legal Secure PDF (PDF export pending)</option>
                  <option value="XLSX">Spreadsheet Workbook (XLSX export pending)</option>
                </select>
              </div>

              <div>
                <ActionButton
                  variant="primary"
                  icon={Download}
                  onClick={handleExport}
                  className="w-full py-2.5 justify-center"
                >
                  Generate & Export {exportFormat}
                </ActionButton>
              </div>

              <div>
                <ActionButton
                  variant="outline"
                  icon={RefreshCw}
                  onClick={fetchReportData}
                  className="w-full py-2.5 justify-center"
                >
                  Force Live Reload
                </ActionButton>
              </div>
            </div>

            {/* Live Data Preview Section */}
            {selectedCategory === "manpower" ? (
              <div className="space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary flex items-center gap-1.5">
                  <Eye size={14} className="text-brand-purple" /> Dynamic Manpower Analytics & Deployment Preview
                </h3>
                <div className="bg-brand-card rounded-xl border border-brand-border p-5">
                  <ManpowerReportsView />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary flex items-center gap-1.5">
                <Eye size={14} className="text-brand-purple" /> Dynamic Live Ledger Preview
              </h3>

              {loading ? (
                <LoadingSkeleton rows={5} cols={5} />
              ) : !reportData ? (
                <div className="bg-brand-card p-8 border border-brand-border rounded-xl text-center text-xs text-brand-text-secondary">
                  Select a category or reload to query secure tables.
                </div>
              ) : (
                <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden">
                  <DataTable
                    headers={getHeaders()}
                    data={getRows()}
                    renderRow={(row, idx) => {
                      if (selectedCategory === "finance") {
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.client}</td>
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-text-primary">
                              {row.amount === "Restricted" ? (
                                <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold">Restricted</span>
                              ) : `SR ${Number(row.amount).toLocaleString()}`}
                            </td>
                            <td className="px-6 py-4 text-xs">
                              <StatusBadge status={row.status} variant={row.status === "PAID" ? "success" : "warning"} />
                            </td>
                            <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                              {formatLocaleSafe(row.date)}
                            </td>
                          </tr>
                        );
                      } else if (selectedCategory === "payroll") {
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.employee}</td>
                            <td className="px-6 py-4 text-xs font-semibold text-brand-text-secondary">{row.role}</td>
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-text-primary">
                              {row.netSalary === "Restricted" ? (
                                <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold">Restricted</span>
                              ) : `SR ${Number(row.netSalary).toLocaleString()}`}
                            </td>
                            <td className="px-6 py-4 text-xs">
                              <StatusBadge status={row.status} variant={row.status === "PAID" ? "success" : "warning"} />
                            </td>
                            <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                              {formatLocaleSafe(row.date)}
                            </td>
                          </tr>
                        );
                      } else if (selectedCategory === "procurement") {
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.supplier}</td>
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-text-primary">
                              {row.total === "Restricted" ? (
                                <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold">Restricted</span>
                              ) : `SR ${Number(row.total).toLocaleString()}`}
                            </td>
                            <td className="px-6 py-4 text-xs">
                              <StatusBadge status={row.status} variant={row.status === "APPROVED" ? "success" : "warning"} />
                            </td>
                            <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                              {formatLocaleSafe(row.date)}
                            </td>
                          </tr>
                        );
                      } else if (selectedCategory === "materials") {
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.name}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.quantity}</td>
                            <td className="px-6 py-4 text-xs font-semibold text-brand-text-secondary">{row.minStock}</td>
                            <td className="px-6 py-4 text-xs font-mono font-semibold text-brand-text-primary">
                              {row.unitCost === "Restricted" ? (
                                <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold">Restricted</span>
                              ) : `SR ${Number(row.unitCost).toLocaleString()}`}
                            </td>
                            <td className="px-6 py-4 text-xs">
                              <StatusBadge status={row.status} variant={row.status === "ACTIVE" ? "success" : "warning"} />
                            </td>
                          </tr>
                        );
                      } else if (selectedCategory === "fleet") {
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{row.name}</td>
                            <td className="px-6 py-4 text-xs font-semibold text-brand-text-secondary">{row.type}</td>
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-text-primary">
                              {row.dailyRate === "Restricted" ? (
                                <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-bold">Restricted</span>
                              ) : `SR ${Number(row.dailyRate).toLocaleString()}`}
                            </td>
                            <td className="px-6 py-4 text-xs">
                              <StatusBadge status={row.status} variant={row.status === "ACTIVE" ? "success" : "warning"} />
                            </td>
                          </tr>
                        );
                      } else {
                        // secure audit log formatting
                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                            <td className="px-6 py-4 text-xs">
                              <span className="px-2 py-1 bg-slate-100 text-slate-700 rounded text-[9px] font-extrabold uppercase font-mono">
                                {row.action}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-xs font-semibold text-brand-text-primary">{row.entity}</td>
                            <td className="px-6 py-4 text-xs font-mono text-brand-text-secondary truncate max-w-[120px]">{row.entityId}</td>
                            <td className="px-6 py-4 text-xs text-brand-text-primary font-medium">{row.details}</td>
                            <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                              {formatLocaleStringSafe(row.createdAt)}
                            </td>
                          </tr>
                        );
                      }
                    }}
                  />
                </div>
              )}
            </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary flex items-center gap-1.5">
                <History size={14} className="text-brand-purple" /> Report Generation & Download Auditing Records
              </h3>
              <button
                onClick={fetchExportHistory}
                disabled={refreshing}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-white border border-brand-border rounded-lg hover:bg-slate-50 text-brand-text-primary disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
                {refreshing ? "Reloading..." : "Reload Audit History"}
              </button>
            </div>

            {refreshing ? (
              <LoadingSkeleton rows={4} cols={5} />
            ) : exportHistory.length === 0 ? (
              <div className="bg-brand-card p-8 border border-brand-border rounded-xl text-center text-xs text-brand-text-secondary">
                No exports registered in the secure ledger yet. Try generating an export to trigger records.
              </div>
            ) : (
              <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden">
                <DataTable
                  headers={["Report Module", "Format", "Generated By", "Timestamp", "Status"]}
                  data={exportHistory}
                  renderRow={(log) => {
                    const roleMatch = typeof log.details === "string" ? log.details.match(/\[Role:\s*([^\]]+)\]/) : null;
                    const generatedBy = log.performedBy || (roleMatch ? roleMatch[1] : "System");
                    const formatType = typeof log.details === "string" && log.details.includes("XLSX") ? "XLSX" : "PDF";
                    return (
                      <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple uppercase">
                          {log.entityId || log.entity}
                        </td>
                        <td className="px-6 py-4 text-xs">
                          <span className="px-2 py-1 bg-indigo-50 text-brand-purple rounded text-[9px] font-extrabold uppercase font-mono">
                            {formatType}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">
                          {generatedBy}
                        </td>
                        <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                          {formatLocaleStringSafe(log.createdAt)}
                        </td>
                        <td className="px-6 py-4 text-xs">
                          <StatusBadge status="Completed" variant="success" />
                        </td>
                      </tr>
                    );
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </ModulePage>
  );
}
