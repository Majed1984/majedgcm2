import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  FileText, Users, Clock, CheckCircle2, ChevronRight, AlertCircle, 
  UserPlus, AlertTriangle, FileCheck, CheckCircle, ExternalLink, Activity,
  Truck, CalendarClock, Calculator, ArrowUpRight
} from "lucide-react";
import { format } from "date-fns";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, ResponsiveContainer } from 'recharts';

export default function Dashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<any>(null);
  const [recentRequirements, setRecentRequirements] = useState<any[]>([]);
  const [actionItems, setActionItems] = useState<{
    unfulfilledRequirements: any[];
    pendingTimesheets: any[];
    expiringWorkerDocuments: any[];
  }>({ unfulfilledRequirements: [], pendingTimesheets: [], expiringWorkerDocuments: [] });
  const [complianceRadar, setComplianceRadar] = useState<{
    summary: { totalCerts: number; expiredCount: number; expiringSoonCount: number; validCount: number; nonCompliantWorkers: number };
    alerts: any[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const activeRole = sessionRoleValue() || "Viewer";

  useEffect(() => {
    let active = true;
    const fetchDashboardData = async () => {
      setLoading(true); setError(null); setStats(null);
      try {
        const [dashRes, actRes, compRes] = await Promise.all([
          apiFetch('/api/manpower/dashboard', { headers: { "x-user-role": activeRole } }),
          apiFetch('/api/manpower/dashboard/action-items', { headers: { "x-user-role": activeRole } }),
          apiFetch('/api/manpower/compliance/expiring?days=45', { headers: { "x-user-role": activeRole } }),
        ]);
        if (![dashRes, actRes, compRes].every(response => response.ok)) throw new Error("Unable to load the manpower workflow. Check your access or retry when the service is available.");
        if (!active) return;
        if (dashRes.ok) {
          const data = await dashRes.json();
          setStats(data.stats);
          setRecentRequirements(data.recentRequirements || []);
        }
        if (actRes.ok) {
          const act = await actRes.json();
          setActionItems({
            unfulfilledRequirements: act.unfulfilledRequirements || [],
            pendingTimesheets: act.pendingTimesheets || [],
            expiringWorkerDocuments: act.expiringWorkerDocuments || [],
          });
        }
        if (compRes.ok) {
          const comp = await compRes.json();
          setComplianceRadar(comp);
        }
      } catch (e: any) {
        if (active) setError(e.message || "Unable to load manpower workflow.");
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchDashboardData();
    return () => { active = false; };
  }, [activeRole, retry]);

  if (error) return <div role="alert" className="p-6 border border-red-200 bg-red-50 rounded-xl space-y-3"><p>{error}</p><button className="px-4 py-2 rounded bg-white border" onClick={() => setRetry(value => value + 1)}>Retry manpower dashboard</button></div>;
  if (loading || !stats) {
    return <div className="p-12 text-center text-slate-500">Loading manpower dashboard...</div>;
  }

  const fulfillmentData = [
    { name: 'Required', workers: stats.totalRequired },
    { name: 'Assigned', workers: stats.totalAssigned },
    { name: 'Mobilized', workers: stats.totalMobilized },
    { name: 'Active', workers: stats.totalActive },
  ];

  return (
    <div className="space-y-6">
      
      {/* Requirement Lifecycle KPIs */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Requirement Intake & Lifecycle</h3>
          <p className="text-[11px] text-slate-500 mt-0.5 font-medium">Pipeline stages for client requisitions from initial intake to closeout.</p>
        </div>
        <Link to="/manpower/requirements" className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1">
          Open Requirements Directory <ChevronRight size={13} />
        </Link>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <KPICard title="Open" value={stats.openRequirements ?? 0} to="/manpower/requirements" />
        <KPICard title="Pending Review" value={stats.pendingApproval ?? 0} to="/manpower/requirements" />
        <KPICard title="Approved" value={stats.approvedRequirements ?? 0} to="/manpower/requirements" />
        <KPICard title="In Staffing" value={stats.inStaffing ?? 0} to="/manpower/workers" />
        <KPICard title="Mobilizing" value={stats.mobilizing ?? 0} to="/manpower/mobilization" />
        <KPICard title="Active On Site" value={stats.activeRequirements ?? 0} to="/manpower/assignments" />
        <KPICard title="Closing" value={stats.closing ?? 0} to="/manpower/group-timesheets" />
        <KPICard title="Completed" value={stats.completed ?? 0} to="/manpower/requirements" />
      </div>

      {/* Worker KPIs */}
      <div className="flex items-center justify-between mt-6">
        <div>
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Workforce Fulfilment & Readiness</h3>
          <p className="text-[11px] text-slate-500 mt-0.5 font-medium">Active headcounts across Yanbu & Western Province operations.</p>
        </div>
        <Link to="/manpower/workers" className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1">
          Worker Directory <ChevronRight size={13} />
        </Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <KPICard title="Total Required" value={stats.totalRequired ?? 0} icon={<Users size={16}/>} to="/manpower/requirements" />
        <KPICard title="Total Assigned" value={stats.totalAssigned ?? 0} icon={<UserPlus size={16}/>} to="/manpower/assignments" />
        <KPICard title="Mobilized" value={stats.totalMobilized ?? 0} icon={<CheckCircle size={16}/>} to="/manpower/mobilization" />
        <KPICard title="Active On Duty" value={stats.totalActive ?? 0} icon={<Activity size={16}/>} to="/manpower/workers" />
        <KPICard title="Remaining Vacancies" value={stats.remainingVacancies ?? 0} icon={<AlertCircle size={16}/>} to="/manpower/requirements" />
      </div>

      {/* Operations & Finance KPIs */}
      <div className="flex items-center justify-between mt-6">
        <div>
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Attendance, Payroll & Invoicing Hub</h3>
          <p className="text-[11px] text-slate-500 mt-0.5 font-medium">Compliance milestones for timesheet auditing, WPS export, and client billing.</p>
        </div>
        <Link to="/manpower/payroll-ready" className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1">
          Payroll Hub <ChevronRight size={13} />
        </Link>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <KPICard title="Timesheets Pending" value={stats.timesheetsPending ?? 0} to="/manpower/group-timesheets" />
        <KPICard title="Timesheets Approved" value={stats.timesheetsApproved ?? 0} to="/manpower/group-timesheets" />
        <KPICard title="Payroll Ready" value={stats.payrollReadyCount ?? 0} to="/manpower/payroll-ready" />
        <KPICard
          title="Invoice Ready"
          value={
            typeof stats.invoiceReadyValue === "string" && stats.invoiceReadyValue.toLowerCase().includes("restricted")
              ? "SAR [RESTRICTED]"
              : `SAR ${(Number.isFinite(Number(stats.invoiceReadyValue)) ? Number(stats.invoiceReadyValue) : 0).toLocaleString()}`
          }
          to="/manpower/analytics"
        />
        <KPICard title="Mobilization Issues" value={stats.mobilizationIssues ?? 0} to="/manpower/mobilization" />
        <KPICard title="Document Alerts" value={stats.documentAlerts ?? actionItems.expiringWorkerDocuments.length ?? 0} to="/manpower/workers" />
      </div>

      {/* Live KSA Compliance Expiry Radar & Operational Action Items */}
      {(actionItems.expiringWorkerDocuments.length > 0 || actionItems.unfulfilledRequirements.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
          <div className="bg-white border border-rose-200/80 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} className="text-rose-600" />
                <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
                  KSA Compliance & Document Expiry Radar ({actionItems.expiringWorkerDocuments.length})
                </h3>
              </div>
              <Link to="/manpower/workers" className="text-[11px] font-bold text-indigo-600 hover:underline">
                Workforce Pool
              </Link>
            </div>
            {actionItems.expiringWorkerDocuments.length === 0 ? (
              <p className="text-xs text-slate-500">All active workers hold valid Iqama & Passport documents.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {actionItems.expiringWorkerDocuments.slice(0, 8).map((doc: any, idx: number) => (
                  <Link
                    key={`${doc.workerId}-${doc.documentType}-${idx}`}
                    to={`/manpower/workers/${doc.workerId}`}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:bg-rose-50/40 text-xs transition-colors"
                  >
                    <div>
                      <div className="font-bold text-slate-800">{doc.workerName} <span className="font-mono text-slate-400">({doc.workerCode})</span></div>
                      <div className="text-[11px] text-slate-500">{doc.documentType}: <span className="font-mono">{doc.documentNumber || "—"}</span></div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      doc.isExpired ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"
                    }`}>
                      {doc.isExpired ? `EXPIRED (${Math.abs(doc.daysRemaining)}d ago)` : `${doc.daysRemaining}d left`}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-amber-200/80 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <UserPlus size={16} className="text-amber-600" />
                <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
                  Unfulfilled Demand Lines ({actionItems.unfulfilledRequirements.length})
                </h3>
              </div>
              <Link to="/manpower/requirements" className="text-[11px] font-bold text-indigo-600 hover:underline">
                All Requisitions
              </Link>
            </div>
            {actionItems.unfulfilledRequirements.length === 0 ? (
              <p className="text-xs text-slate-500">All open manpower requirements are 100% staffed.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {actionItems.unfulfilledRequirements.slice(0, 8).map((item: any) => (
                  <Link
                    key={item.id}
                    to={`/manpower/requirements/${item.requirementId}/matching`}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 hover:bg-amber-50/40 text-xs transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 truncate">{item.requirementCode} • {item.trade}</div>
                      <div className="text-[11px] text-slate-500 truncate">{item.clientName}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 shrink-0">
                      Need {item.neededQuantity} / {item.requiredQuantity}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        <div className="bg-white border border-brand-border rounded-xl p-5 sm:p-6 shadow-xs">
          <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider mb-6">Worker Fulfilment Pipeline</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={fulfillmentData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" axisLine={false} tickLine={false} />
                <YAxis axisLine={false} tickLine={false} />
                <RechartsTooltip cursor={{fill: '#f8fafc'}} />
                <Bar dataKey="workers" fill="#4f46e5" radius={[4, 4, 0, 0]} maxBarSize={50} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-brand-border rounded-xl p-5 sm:p-6 shadow-xs">
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Recent Requirements</h3>
            <Link to="/manpower/requirements" className="text-sm font-bold text-indigo-600 flex items-center gap-1">
              View All <ChevronRight size={14} />
            </Link>
          </div>
          <div className="space-y-4">
            {recentRequirements.map(req => (
              <div key={req.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 hover:bg-slate-50 border border-slate-100 rounded-xl transition-colors">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-mono font-bold text-slate-800 text-xs">{req.code}</p>
                    <span className="text-[11px] font-bold px-2 py-0.5 bg-slate-100 text-slate-700 rounded-full">{req.status}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-600 mt-0.5 truncate">{req.client?.name || "Client Requisition"}</p>
                </div>
                
                {/* Direct Step Quick-Links */}
                <div className="flex items-center gap-1 shrink-0 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                  <Link 
                    to={`/manpower/requirements/${req.id}`} 
                    className="px-2 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-600 hover:bg-white rounded transition-colors"
                    title="View Requisition Overview"
                  >
                    Overview
                  </Link>
                  <Link 
                    to={`/manpower/requirements/${req.id}/matching`} 
                    className="px-2 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-600 hover:bg-white rounded transition-colors"
                    title="Candidate Worker Matching"
                  >
                    Match Workers
                  </Link>
                  <Link 
                    to="/manpower/mobilization" 
                    className="px-2 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-600 hover:bg-white rounded transition-colors"
                    title="Site Mobilization & Gate Passes"
                  >
                    Mobilization
                  </Link>
                  <Link 
                    to="/manpower/group-timesheets" 
                    className="px-2 py-1 text-[11px] font-bold text-slate-700 hover:text-indigo-600 hover:bg-white rounded transition-colors"
                    title="Group Timesheets & Attendance"
                  >
                    Timesheets
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* KSA Compliance & Certifications Expiry Radar */}
      {complianceRadar && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-600" />
                KSA Statutory &amp; Plant Compliance Radar (Iqama, Ajeer, Gate Pass, Medical, H2S)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {complianceRadar.summary.expiredCount} Expired • {complianceRadar.summary.expiringSoonCount} Expiring within 45d • {complianceRadar.summary.validCount} Valid ({complianceRadar.summary.totalCerts} tracked)
              </p>
            </div>
            <Link
              to="/manpower/workers"
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
            >
              Manage Worker Certs <ChevronRight size={14} />
            </Link>
          </div>
          {complianceRadar.alerts.length === 0 ? (
            <div className="p-6 text-center text-xs text-emerald-700 font-semibold flex items-center justify-center gap-2">
              <CheckCircle2 size={16} /> All tracked worker Iqama, Ajeer, Gate Pass &amp; Medical certifications are compliant.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {complianceRadar.alerts.slice(0, 8).map((a: any) => (
                <div key={a.id} className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/manpower/workers/${a.workerId}`}
                        className="text-xs font-bold text-slate-900 hover:text-indigo-700 hover:underline"
                      >
                        {a.workerName}
                      </Link>
                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {a.workerCode}
                      </span>
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        {a.certType.replace("_", " ")}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {a.issuingAuthority || "KSA Authority"} {a.certNumber ? `• #${a.certNumber}` : ""} {a.activeCrew ? `• Crew: ${a.activeCrew}` : ""}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        a.status === "EXPIRED" || a.status === "REVOKED"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {a.status === "EXPIRED"
                        ? `EXPIRED (${Math.abs(a.daysUntilExpiry)}d ago)`
                        : `EXPIRES IN ${a.daysUntilExpiry}d`}
                    </span>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">{a.expiryDate}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function KPICard({ 
  title, 
  value, 
  icon, 
  to 
}: { 
  title: string; 
  value: string | number; 
  icon?: React.ReactNode; 
  color?: string;
  to?: string;
}) {
  const navigate = useNavigate();
  return (
    <div 
      onClick={() => to && navigate(to)}
      className={`bg-white border border-slate-200/80 rounded-xl p-3.5 shadow-xs flex flex-col justify-between transition-all ${
        to ? 'cursor-pointer hover:shadow-xs hover:-translate-y-0.5 hover:border-indigo-400' : ''
      }`}
    >
      <div className="flex justify-between items-start mb-1.5">
        <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{title}</h4>
        {icon && <div className="text-slate-400">{icon}</div>}
      </div>
      <p className="text-xl font-semibold text-slate-800 font-mono tabular-nums">{value}</p>
    </div>
  );
}
