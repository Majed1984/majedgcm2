import { getAuthenticatedRole } from "../../lib/authUtils";
import React, { useState, useEffect } from 'react';
import {
  Truck,
  ClipboardCheck,
  ArrowRight,
  ShieldCheck,
  Clock,
  AlertTriangle,
  Sparkles,
  ChevronRight,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Calendar,
  Layers,
  TrendingUp,
} from 'lucide-react';
import {
  FleetEquipment,
  FleetAssignment,
  FleetActionItems,
  FleetAnalyticsResponse,
  FleetComplianceResponse,
} from './types';
import { FleetAPI, formatFleetSAR, extractApiError, normalizeEquipmentCategory } from './api';
import { SummaryCardGrid, SummaryCard, StatusBadge, ActionButton, FormError } from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';

interface DashboardTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance' | 'fuel_pnl') => void;
}

export default function DashboardTab({ onSelectTab }: DashboardTabProps) {
  const currentRole = getAuthenticatedRole();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');
  const canApprove =
    hasPermission(currentRole, 'fleet', 'approve') ||
    hasPermission(currentRole, 'finance', 'approve');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [actionItems, setActionItems] = useState<FleetActionItems>({
    longRunningAssignments: [],
    pendingUsageLogs: [],
    unavailableEquipment: [],
  });
  const [analytics, setAnalytics] = useState<FleetAnalyticsResponse | null>(null);
  const [compliance, setCompliance] = useState<FleetComplianceResponse | null>(null);
  const [loadingActions, setLoadingActions] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = () => {
    setLoadingActions(true);
    setActionError(null);
    Promise.all([
      FleetAPI.getEquipment(),
      FleetAPI.getAssignments(),
      FleetAPI.getActionItems(),
      FleetAPI.getAnalytics().catch(() => null),
      FleetAPI.getCompliance().catch(() => null),
    ])
      .then(([eq, asg, actions, anal, comp]) => {
        setEquipmentList(eq);
        setAssignments(asg);
        setActionItems(
          actions || {
            longRunningAssignments: [],
            pendingUsageLogs: [],
            unavailableEquipment: [],
          }
        );
        if (anal) setAnalytics(anal);
        if (comp) setCompliance(comp);
      })
      .catch((err) => {
        console.error('Failed to load fleet control tower', err);
        setActionError(extractApiError(err, 'Failed to load fleet control tower data.'));
      })
      .finally(() => {
        setLoadingActions(false);
      });
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleReturnAssignment = async (assignmentId: string) => {
    setBusyId(assignmentId);
    setActionError(null);
    try {
      await FleetAPI.updateAssignment(assignmentId, { status: 'Returned' });
      loadData();
    } catch (err) {
      setActionError(extractApiError(err, 'Failed to return equipment assignment.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleUsageDecision = async (usageId: string, decision: 'Approved' | 'Rejected') => {
    setBusyId(usageId);
    setActionError(null);
    try {
      const target = actionItems.pendingUsageLogs.find((u) => u.id === usageId);
      if (!target) return;
      await FleetAPI.updateUsageLog(
        {
          id: target.id,
          equipmentId: target.equipmentId,
          date: target.date,
          engineHours: target.hoursUsed,
          operatorName: target.operatorName || '',
          status: decision,
        },
        assignments
      );
      loadData();
    } catch (err) {
      setActionError(extractApiError(err, `Failed to mark usage log as ${decision}.`));
    } finally {
      setBusyId(null);
    }
  };

  const availableEquipment = equipmentList.filter((e) => e.status === 'Available');
  const activeAssignments = assignments.filter((a) => a.status === 'Active');
  const maintenanceCount = equipmentList.filter((e) => e.status === 'Maintenance').length;

  const totalPendingActions =
    (actionItems.longRunningAssignments?.length || 0) +
    (actionItems.pendingUsageLogs?.length || 0) +
    (actionItems.unavailableEquipment?.length || 0);

  const utilizationPct = analytics?.summary?.utilizationRatePct ??
    (equipmentList.length > 0 ? Math.round((activeAssignments.length / equipmentList.length) * 100) : 0);

  // Normalized category distribution (no longer collapses seeded cranes/excavators into "Other")
  const categories = [
    { name: 'Lifting & Cranes', color: 'bg-indigo-500' },
    { name: 'Earthmoving', color: 'bg-amber-500' },
    { name: 'Transport & Haulage', color: 'bg-blue-500' },
    { name: 'Power & Air', color: 'bg-emerald-500' },
    { name: 'Site Support', color: 'bg-slate-500' },
  ];

  const categoryCounts = categories.map((cat) => {
    const items = equipmentList.filter(
      (e) => (e.normalizedCategory || normalizeEquipmentCategory(e.category)) === cat.name
    );
    const assigned = items.filter((e) => e.status === 'Assigned').length;
    return {
      ...cat,
      count: items.length,
      assigned,
      pct: equipmentList.length > 0 ? Math.round((items.length / equipmentList.length) * 100) : 0,
    };
  });

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {actionError && <FormError message={actionError} />}

      {/* ACTION CENTER HERO BANNER */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl p-6 text-white shadow-md relative overflow-hidden border border-slate-800">
        <div className="absolute right-0 top-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 mb-2">
              <Sparkles size={12} className="text-indigo-400" />
              Live Plant &amp; Heavy Machinery Control Tower
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">
              Fleet Operations, Billing &amp; Action Center
            </h2>
            <p className="text-sm text-slate-300 mt-1 max-w-2xl">
              Surfacing long-running deployments (&gt;30 days), shift logs awaiting billing/project-cost approval, workshop units, and real-time fleet utilization.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md px-4 py-3 rounded-xl border border-white/10">
              <div className="w-10 h-10 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300">
                <TrendingUp size={20} />
              </div>
              <div>
                <div className="text-2xl font-bold text-white font-mono tabular-nums leading-none">
                  {utilizationPct}%
                </div>
                <div className="text-[11px] text-slate-300 font-medium mt-0.5">Fleet Utilization</div>
              </div>
            </div>

            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md px-4 py-3 rounded-xl border border-white/10">
              <div className="w-10 h-10 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <AlertTriangle size={20} />
              </div>
              <div>
                <div className="text-2xl font-bold text-white font-mono tabular-nums leading-none">
                  {loadingActions ? '...' : totalPendingActions}
                </div>
                <div className="text-[11px] text-slate-300 font-medium mt-0.5">Pending Actions</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4-CARD SUMMARY KPI METRICS */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Fleet Assets"
          value={equipmentList.length}
          icon={Truck}
          color="blue"
        />
        <SummaryCard
          title="Active Deployments"
          value={activeAssignments.length}
          icon={ClipboardCheck}
          color="green"
        />
        <SummaryCard
          title="In Workshop / Service"
          value={maintenanceCount}
          icon={ShieldCheck}
          color="amber"
        />
        <SummaryCard
          title="Net Fleet Contribution"
          value={formatFleetSAR(analytics?.summary?.netFleetContribution, isRateMasked)}
          icon={TrendingUp}
          color="purple"
        />
      </SummaryCardGrid>

      {/* KSA INDUSTRIAL COMPLIANCE ALERTS (ISTIMARA / FAHAS / TUV / INSURANCE) */}
      {compliance && compliance.alerts.length > 0 && (
        <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-rose-600 shrink-0" />
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-rose-950">
                  KSA Statutory Fleet Compliance Alerts ({compliance.summary.expiredCount} Expired • {compliance.summary.expiringSoonCount} Expiring &lt;30d)
                </h3>
                <p className="text-[11px] text-rose-800">
                  Istimara, MVPI Fahas, Aramco/SABIC TUV Lifting Certificates &amp; Fleet Insurance renewals requiring immediate attention.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab?.('equipment')}
              className="text-xs font-bold text-rose-700 hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              Update in Asset Registry <ChevronRight size={14} />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {compliance.alerts.slice(0, 6).map((al, idx) => (
              <div
                key={`${al.equipmentId}-${al.docType}-${idx}`}
                className="bg-white rounded-xl border border-rose-200/80 px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">
                    {al.equipmentName}{' '}
                    <span className="font-mono text-[10px] text-brand-purple">{al.equipmentCode}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 truncate">
                    {al.docLabel}{al.plateNumber ? ` • Plate ${al.plateNumber}` : ''}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                    al.severity === 'EXPIRED'
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {al.daysRemaining < 0
                    ? `Expired ${Math.abs(al.daysRemaining)}d ago`
                    : `Due in ${al.daysRemaining}d`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* OPERATIONAL ACTION PANELS (3-COLUMN) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* PANEL 1: LONG-RUNNING ASSIGNMENTS (> 30 DAYS) */}
        <div className="bg-white rounded-2xl border border-brand-border shadow-2xs flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border flex items-center justify-between bg-amber-50/40">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
                <Calendar size={16} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Long-Running (&gt; 30 Days)</h3>
                <p className="text-[11px] text-slate-500">Review site demobilization or rental renewal</p>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
              {actionItems.longRunningAssignments.length}
            </span>
          </div>

          <div className="p-4 flex-1 divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {loadingActions ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading active deployments...</div>
            ) : actionItems.longRunningAssignments.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500" />
                <div className="text-xs font-semibold text-slate-700">No Overdue Mobilizations</div>
                <div className="text-[11px] text-slate-400">All active deployments are within 30 days.</div>
              </div>
            ) : (
              actionItems.longRunningAssignments.map((item) => (
                <div key={item.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{item.equipmentName}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono text-slate-600">{item.equipmentCode}</span>
                        <span>•</span>
                        <span className="truncate">
                          {item.assignmentType === 'Project'
                            ? item.projectName || 'Internal Project'
                            : item.clientName || 'Client Rental'}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 shrink-0">
                      {item.daysActive}d active
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-slate-600">
                      {formatFleetSAR(item.dailyRate, isRateMasked)}/day
                    </span>
                    {canEdit && (
                      <button
                        disabled={busyId === item.id}
                        onClick={() => handleReturnAssignment(item.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-900 disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw size={12} /> Return to Yard
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-brand-border flex justify-end">
            <button
              onClick={() => onSelectTab?.('assignments')}
              className="text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Manage Mobilizations <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {/* PANEL 2: PENDING SHIFT USAGE APPROVALS */}
        <div className="bg-white rounded-2xl border border-brand-border shadow-2xs flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border flex items-center justify-between bg-blue-50/40">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                <Clock size={16} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Pending Shift Approvals</h3>
                <p className="text-[11px] text-slate-500">Posts Project Cost &amp; ZATCA Invoice Ready</p>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
              {actionItems.pendingUsageLogs.length}
            </span>
          </div>

          <div className="p-4 flex-1 divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {loadingActions ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading usage queue...</div>
            ) : actionItems.pendingUsageLogs.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500" />
                <div className="text-xs font-semibold text-slate-700">All Shift Logs Cleared</div>
                <div className="text-[11px] text-slate-400">No pending equipment shift logs.</div>
              </div>
            ) : (
              actionItems.pendingUsageLogs.map((u) => (
                <div key={u.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{u.equipmentName}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {u.date} • {u.hoursUsed} hrs {u.operatorName ? `• ${u.operatorName}` : ''}
                      </div>
                      {u.targetName && (
                        <div className="text-[10px] text-indigo-600 font-medium mt-0.5 truncate">
                          {u.assignmentType === 'Rental' ? 'Client Rental: ' : 'Project: '}
                          {u.targetName}
                        </div>
                      )}
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-800 shrink-0">
                      {formatFleetSAR(u.cost, isRateMasked, 2)}
                    </span>
                  </div>

                  {canApprove && (
                    <div className="flex items-center justify-end gap-2">
                      <button
                        disabled={busyId === u.id}
                        onClick={() => handleUsageDecision(u.id, 'Rejected')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle size={12} /> Reject
                      </button>
                      <button
                        disabled={busyId === u.id}
                        onClick={() => handleUsageDecision(u.id, 'Approved')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 size={12} /> Approve &amp; Bill
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-brand-border flex justify-end">
            <button
              onClick={() => onSelectTab?.('usage')}
              className="text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Open Usage Ledger <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {/* PANEL 3: UNAVAILABLE / WORKSHOP UNITS */}
        <div className="bg-white rounded-2xl border border-brand-border shadow-2xs flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center">
                <Layers size={16} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Deployed &amp; Workshop Units</h3>
                <p className="text-[11px] text-slate-500">Assets currently off-yard or in service</p>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-800">
              {actionItems.unavailableEquipment.length}
            </span>
          </div>

          <div className="p-4 flex-1 divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {loadingActions ? (
              <div className="py-8 text-center text-xs text-slate-400">Checking fleet availability...</div>
            ) : actionItems.unavailableEquipment.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500" />
                <div className="text-xs font-semibold text-slate-700">100% Yard Ready</div>
                <div className="text-[11px] text-slate-400">Every asset is available for dispatch.</div>
              </div>
            ) : (
              actionItems.unavailableEquipment.map((eq) => (
                <div key={eq.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{eq.name}</div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      <span className="font-mono">{eq.code}</span>
                      {eq.assignmentInfo ? ` • ${eq.assignmentInfo.target}` : ` • ${eq.type}`}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <StatusBadge
                      status={eq.status}
                      variant={
                        eq.status === 'Maintenance'
                          ? 'warning'
                          : eq.status === 'Out of Service'
                            ? 'error'
                            : 'info'
                      }
                    />
                    <div className="text-[10px] font-mono text-slate-500">
                      {formatFleetSAR(eq.dailyRate, isRateMasked)}/d
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-brand-border flex justify-end">
            <button
              onClick={() => onSelectTab?.('equipment')}
              className="text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              View Full Asset Registry <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* FLEET CATEGORY DISTRIBUTION & QUICK WORKSPACE SHORTCUTS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Fleet Composition by Industrial Class</h3>
              <p className="text-xs text-slate-500">Smart-normalized across Cranes, Earthmoving, Haulage &amp; Power</p>
            </div>
            <ActionButton variant="outline" onClick={() => onSelectTab?.('equipment')}>
              Registry
            </ActionButton>
          </div>

          <div className="space-y-3">
            {categoryCounts.map((cat) => (
              <div key={cat.name} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">{cat.name}</span>
                  <span className="font-mono text-slate-500">
                    {cat.count} units ({cat.assigned} deployed)
                  </span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${cat.color} transition-all`}
                    style={{ width: `${cat.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-2xs space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Quick Operational Workspaces</h3>
            <p className="text-xs text-slate-500">Jump straight to core KSA plant-hire workflows</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {[
              {
                tab: 'equipment' as const,
                title: 'Asset Registry',
                desc: 'Register, edit rates & manage status',
                icon: Layers,
              },
              {
                tab: 'assignments' as const,
                title: 'Mobilization & Gate Pass',
                desc: 'Project dispatch, Client rentals & PDF',
                icon: Truck,
              },
              {
                tab: 'usage' as const,
                title: 'Shift Usage & Billing',
                desc: 'Daily hours, ProjectCost & ZATCA IRR',
                icon: Clock,
              },
              {
                tab: 'maintenance' as const,
                title: 'Workshop, PM & Asset P&L',
                desc: 'Work orders, TUV certs & ROI margin',
                icon: ShieldCheck,
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.tab}
                  onClick={() => onSelectTab?.(card.tab)}
                  className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-brand-purple/50 hover:bg-indigo-50/30 transition-all group cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-brand-purple/10 text-slate-600 group-hover:text-brand-purple flex items-center justify-center">
                      <Icon size={16} />
                    </div>
                    <ArrowRight
                      size={14}
                      className="text-slate-400 group-hover:text-brand-purple group-hover:translate-x-0.5 transition-all"
                    />
                  </div>
                  <div className="text-xs font-bold text-slate-900 mt-2.5">{card.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{card.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
