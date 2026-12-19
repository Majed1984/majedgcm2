import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from 'react';
import {
  Clock,
  Plus,
  CheckCircle2,
  XCircle,
  Building2,
  User,
  X,
  FileCheck2,
  AlertCircle,
  Layers,
} from 'lucide-react';
import { FleetEquipment, FleetAssignment, FleetUsageLog, FleetOperatorOption, FleetPlantTimesheet } from './types';
import { FleetAPI, formatFleetSAR, extractApiError } from './api';
import {
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
} from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';

interface UsageTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance' | 'fuel_pnl' | 'requisitions') => void;
  initialAction?: 'log' | null;
  onActionConsumed?: () => void;
}

export default function UsageTab({ initialAction, onActionConsumed }: UsageTabProps) {
  const currentRole = sessionRoleValue();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canApprove =
    hasPermission(currentRole, 'fleet', 'approve') ||
    hasPermission(currentRole, 'finance', 'approve');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [operators, setOperators] = useState<FleetOperatorOption[]>([]);
  const [usageLogs, setUsageLogs] = useState<FleetUsageLog[]>([]);
  const [timesheets, setTimesheets] = useState<FleetPlantTimesheet[]>([]);
  const [subMode, setSubMode] = useState<'DAILY' | 'TIMESHEETS'>('DAILY');
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'Submitted' | 'Draft' | 'Approved' | 'Rejected' | 'Invoiced'
  >('ALL');
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showTsModal, setShowTsModal] = useState(false);
  const [tsError, setTsError] = useState<string | null>(null);
  const [isGeneratingTs, setIsGeneratingTs] = useState(false);
  const todayIso = new Date().toISOString().split('T')[0];
  const monthStartIso = `${todayIso.slice(0, 7)}-01`;
  const [tsForm, setTsForm] = useState({
    assignmentId: '',
    periodStart: monthStartIso,
    periodEnd: todayIso,
    includeMobFee: false,
    includeDemobFee: false,
    clientSignedRef: '',
    notes: '',
  });

  const [showLogForm, setShowLogForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newLog, setNewLog] = useState({
    equipmentId: '',
    date: new Date().toISOString().split('T')[0],
    engineHours: '8',
    overtimeHours: '0',
    standbyHours: '0',
    breakdownHours: '0',
    meterStart: '',
    meterEnd: '',
    operatorWorkerId: '',
    operatorName: '',
  });

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, asg, logs, ops, tsList] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAssignments(),
        FleetAPI.getUsageLogs(),
        FleetAPI.getOperators().catch(() => []),
        FleetAPI.getTimesheets().catch(() => []),
      ]);
      setEquipmentList(eq);
      setAssignments(asg);
      setUsageLogs(logs);
      setOperators(Array.isArray(ops) ? ops : []);
      setTimesheets(Array.isArray(tsList) ? tsList : []);
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to load equipment shift usage logs.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (initialAction === 'log' && canCreate) {
      setShowLogForm(true);
      onActionConsumed?.();
    }
  }, [initialAction, onActionConsumed, canCreate]);

  const handleEquipmentChange = (eqId: string) => {
    const eq = equipmentList.find((e) => e.id === eqId);
    const active = assignments.find((a) => a.equipmentId === eqId && a.status === 'Active');
    setNewLog((prev) => ({
      ...prev,
      equipmentId: eqId,
      meterStart: eq && Number(eq.meterHours || 0) > 0 ? String(eq.meterHours) : '',
      meterEnd: '',
      operatorWorkerId: active?.operatorWorkerId || '',
      operatorName: active?.operatorName || prev.operatorName,
    }));
  };

  const handleLogUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setActionBanner(null);

    const hours = Number(newLog.engineHours) || 0;
    const overtime = Number(newLog.overtimeHours) || 0;
    const standby = Number(newLog.standbyHours) || 0;
    const breakdown = Number(newLog.breakdownHours) || 0;
    const totalShift = hours + overtime + standby + breakdown;

    if (!newLog.equipmentId) {
      setFormError('Please select an equipment asset.');
      return;
    }
    if (totalShift <= 0 || totalShift > 24) {
      setFormError('Combined shift hours (Work + OT + Standby + Breakdown) must be between 0.5 and 24 hrs/day.');
      return;
    }

    const activeAssig = assignments.find(
      (a) => a.equipmentId === newLog.equipmentId && a.status === 'Active'
    );

    setIsSubmitting(true);
    try {
      await FleetAPI.addUsageLog(
        {
          id: '',
          equipmentId: newLog.equipmentId,
          assignmentId: activeAssig?.id,
          projectId:
            activeAssig?.assignmentType === 'Project' ? activeAssig.projectId : undefined,
          operatorWorkerId: newLog.operatorWorkerId || null,
          date: newLog.date,
          engineHours: hours,
          overtimeHours: overtime,
          standbyHours: standby,
          breakdownHours: breakdown,
          meterStart: newLog.meterStart !== '' ? Number(newLog.meterStart) : null,
          meterEnd: newLog.meterEnd !== '' ? Number(newLog.meterEnd) : null,
          operatorName: newLog.operatorName.trim(),
          status: 'Submitted',
        },
        assignments
      );
      await loadData();
      setShowLogForm(false);
      setNewLog({
        equipmentId: '',
        date: new Date().toISOString().split('T')[0],
        engineHours: '8',
        overtimeHours: '0',
        standbyHours: '0',
        breakdownHours: '0',
        meterStart: '',
        meterEnd: '',
        operatorWorkerId: '',
        operatorName: '',
      });
      setActionBanner('Shift usage log submitted for Fleet / Finance billing approval.');
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to record shift usage log.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDecision = async (log: FleetUsageLog, decision: 'Approved' | 'Rejected') => {
    setBusyId(log.id);
    setPageError(null);
    setActionBanner(null);
    try {
      await FleetAPI.updateUsageLog({ ...log, status: decision }, assignments);
      await loadData();
      setActionBanner(
        decision === 'Approved'
          ? `Shift log ${log.code || ''} approved — synced to Project Cost Control & ZATCA Invoice Ready queue.`
          : `Shift log ${log.code || ''} marked as Rejected.`
      );
    } catch (err) {
      setPageError(extractApiError(err, `Failed to mark usage log as ${decision}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateTimesheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setTsError(null);
    setActionBanner(null);
    if (!tsForm.assignmentId) {
      setTsError('Please select an assignment to consolidate.');
      return;
    }
    setIsGeneratingTs(true);
    try {
      const res = await FleetAPI.generateTimesheet({
        assignmentId: tsForm.assignmentId,
        periodStart: tsForm.periodStart,
        periodEnd: tsForm.periodEnd,
        includeMobFee: tsForm.includeMobFee,
        includeDemobFee: tsForm.includeDemobFee,
        clientSignedRef: tsForm.clientSignedRef.trim() || undefined,
        notes: tsForm.notes.trim() || undefined,
      });
      await loadData();
      setShowTsModal(false);
      setSubMode('TIMESHEETS');
      setActionBanner(
        `Consolidated ${res.linkedUsageCount} shift log(s) into Plant Timesheet ${res.timesheet.code} — awaiting independent SoD approval.`
      );
    } catch (err) {
      setTsError(extractApiError(err, 'Failed to consolidate period plant timesheet.'));
    } finally {
      setIsGeneratingTs(false);
    }
  };

  const handleTimesheetDecision = async (ts: FleetPlantTimesheet, decision: 'APPROVED' | 'REJECTED') => {
    setBusyId(ts.id);
    setPageError(null);
    setActionBanner(null);
    try {
      const res = await FleetAPI.decideTimesheet(ts.id, { status: decision });
      await loadData();
      setActionBanner(
        decision === 'APPROVED'
          ? `Plant Timesheet ${ts.code} approved${res.journalPosted ? ' (SOCPA GL Dr 5010/Cr 5090 posted)' : ''}${res.invoiceReadyCreated ? ' & consolidated InvoiceReady created' : ''}.`
          : `Plant Timesheet ${ts.code} rejected and constituent shift logs unlocked for correction.`
      );
    } catch (err) {
      setPageError(extractApiError(err, `Failed to ${decision.toLowerCase()} plant timesheet.`));
    } finally {
      setBusyId(null);
    }
  };

  const getEquipment = (id: string) => equipmentList.find((e) => e.id === id);

  const totalHours = usageLogs
    .filter((u) => u.status !== 'Rejected')
    .reduce((sum, u) => sum + (Number(u.engineHours) || 0), 0);
  const pendingCount = usageLogs.filter(
    (u) => u.status === 'Submitted' || u.status === 'Draft'
  ).length;
  const approvedCount = usageLogs.filter(
    (u) => u.status === 'Approved' || u.status === 'Invoiced'
  ).length;

  const totalApprovedValue = usageLogs
    .filter((u) => u.status === 'Approved' || u.status === 'Invoiced')
    .reduce((sum, u) => sum + (typeof u.cost === 'number' ? u.cost : 0), 0);

  const filteredLogs = usageLogs.filter((u) =>
    statusFilter === 'ALL' ? true : u.status === statusFilter
  );

  return (
    <div className="space-y-6 animate-fade-in">
      {pageError && <FormError message={pageError} />}
      {actionBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} /> {actionBanner}
          </span>
          <button onClick={() => setActionBanner(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
            <X size={14} />
          </button>
        </div>
      )}

      <SummaryCardGrid>
        <SummaryCard
          title="Total Logged Hours"
          value={`${totalHours.toFixed(1)} hrs`}
          icon={Clock}
          color="purple"
        />
        <SummaryCard
          title="Awaiting Approval"
          value={pendingCount}
          icon={AlertCircle}
          color="amber"
        />
        <SummaryCard
          title="Approved & Invoiced"
          value={approvedCount}
          icon={FileCheck2}
          color="green"
        />
        <SummaryCard
          title="Approved Billable Value"
          value={isRateMasked ? 'Restricted' : formatFleetSAR(totalApprovedValue, false, 2)}
          icon={CheckCircle2}
          color="blue"
        />
      </SummaryCardGrid>

      {/* MODE TOGGLE & FILTER BAR */}
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl max-w-full overflow-x-auto">
            <button
              onClick={() => setSubMode('DAILY')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                subMode === 'DAILY'
                  ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock size={14} /> Daily Shift Logs ({usageLogs.length})
            </button>
            <button
              onClick={() => setSubMode('TIMESHEETS')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                subMode === 'TIMESHEETS'
                  ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers size={14} /> Consolidated Plant Timesheets ({timesheets.length})
            </button>
          </div>

          {canCreate && (
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                variant="outline"
                icon={Layers}
                onClick={() => {
                  setTsError(null);
                  setShowTsModal(true);
                }}
              >
                Consolidate Period Timesheet
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Plus}
                onClick={() => {
                  setFormError(null);
                  setShowLogForm(true);
                }}
              >
                Log Daily Shift
              </ActionButton>
            </div>
          )}
        </div>

        {subMode === 'DAILY' && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            {(['ALL', 'Submitted', 'Draft', 'Approved', 'Rejected', 'Invoiced'] as const).map(
              (st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    statusFilter === st
                      ? 'bg-brand-purple text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st === 'ALL' ? 'All Logs' : st}
                </button>
              )
            )}
          </div>
        )}
      </div>

      {/* CONSOLIDATED PLANT TIMESHEETS TABLE */}
      {subMode === 'TIMESHEETS' && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-brand-border bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Consolidated Period Plant Timesheets (SoD Governance)
              </h3>
              <p className="text-xs text-slate-500">
                Approving a consolidated timesheet posts 1 ProjectCost + SOCPA GL (Dr 5010 / Cr 5090) &amp; 1 ZATCA InvoiceReady record
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4">Timesheet &amp; Period</th>
                  <th className="py-3.5 px-4">Asset &amp; Deployment</th>
                  <th className="py-3.5 px-4 text-right">Hours Breakdown</th>
                  <th className="py-3.5 px-4 text-right">Internal Cost</th>
                  <th className="py-3.5 px-4 text-right">Billable Total</th>
                  <th className="py-3.5 px-4">Status</th>
                  {canApprove && <th className="py-3.5 px-4 text-right">SoD Approval</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {timesheets.length === 0 ? (
                  <tr>
                    <td colSpan={canApprove ? 7 : 6} className="py-12 text-center text-slate-400">
                      No consolidated plant timesheets generated yet. Click &ldquo;Consolidate Period Timesheet&rdquo; to bundle daily shift logs.
                    </td>
                  </tr>
                ) : (
                  timesheets.map((ts) => {
                    const isPending = ts.status === 'DRAFT' || ts.status === 'SUBMITTED';
                    return (
                      <tr key={ts.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-mono text-xs font-bold text-brand-purple">{ts.code}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {ts.periodStart.slice(0, 10)} → {ts.periodEnd.slice(0, 10)}
                          </div>
                          {ts.clientSignedRef && (
                            <div className="text-[11px] text-slate-400">Ref: {ts.clientSignedRef}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 text-xs">
                            {ts.equipment?.code} — {ts.equipment?.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ts.project?.title || ts.client?.name || ts.assignment?.code} • {ts._count?.usages ?? 0} shifts
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs">
                          <div className="font-bold text-slate-800">{ts.totalWorkingHours}h work</div>
                          <div className="text-[11px] text-slate-500">
                            +{ts.totalOvertimeHours}h OT • {ts.totalStandbyHours}h stby • {ts.totalBreakdownHours}h bkdwn
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-slate-700">
                          {formatFleetSAR(ts.internalCostTotal, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs font-bold text-emerald-700">
                          {formatFleetSAR(ts.billableTotal, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge
                            status={ts.status}
                            variant={
                              ts.status === 'APPROVED' || ts.status === 'INVOICED'
                                ? 'success'
                                : ts.status === 'REJECTED'
                                  ? 'error'
                                  : 'warning'
                            }
                          />
                        </td>
                        {canApprove && (
                          <td className="py-3.5 px-4 text-right">
                            {isPending ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  disabled={busyId === ts.id}
                                  onClick={() => handleTimesheetDecision(ts, 'REJECTED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                                >
                                  <XCircle size={13} /> Reject
                                </button>
                                <button
                                  disabled={busyId === ts.id}
                                  onClick={() => handleTimesheetDecision(ts, 'APPROVED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                                >
                                  <CheckCircle2 size={13} /> Approve
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] font-mono text-slate-400">
                                {ts.journalEntryId ? 'GL Posted' : '—'}
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DAILY USAGE TABLE */}
      {subMode === 'DAILY' && (
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="py-3.5 px-4">Date &amp; Ref</th>
                <th className="py-3.5 px-4">Equipment Asset</th>
                <th className="py-3.5 px-4">Billing Track &amp; Target</th>
                <th className="py-3.5 px-4">Operator</th>
                <th className="py-3.5 px-4 text-right">Hours</th>
                <th className="py-3.5 px-4 text-right">Shift Cost / Value</th>
                <th className="py-3.5 px-4">Status</th>
                {canApprove && <th className="py-3.5 px-4 text-right">Governance</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={canApprove ? 8 : 7} className="py-12 text-center text-slate-400">
                    Loading shift usage logs...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={canApprove ? 8 : 7} className="py-12 text-center text-slate-400">
                    No usage logs found matching this filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((u) => {
                  const eq = getEquipment(u.equipmentId);
                  const isPending = u.status === 'Draft' || u.status === 'Submitted';
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-mono text-xs font-bold text-slate-900">{u.date}</div>
                        <div className="text-[11px] font-mono text-slate-400">{u.code || u.id.slice(0, 8)}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{eq?.name || 'Equipment'}</div>
                        <div className="text-xs font-mono text-slate-500">{eq?.code}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              u.assignmentType === 'Rental'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-indigo-50 text-indigo-700'
                            }`}
                          >
                            {u.assignmentType === 'Rental' ? (
                              <User size={11} />
                            ) : (
                              <Building2 size={11} />
                            )}
                            {u.assignmentType === 'Rental' ? 'Client Rental' : 'Project'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 truncate max-w-[190px]">
                          {u.assignmentType === 'Rental'
                            ? u.clientName || 'External Client'
                            : u.projectName || 'General Plant Pool'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">
                        {u.operatorName || <span className="text-slate-400 italic">Unassigned</span>}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-800">
                        <div>{u.engineHours} hrs</div>
                        {((u.overtimeHours || 0) > 0 ||
                          (u.standbyHours || 0) > 0 ||
                          (u.breakdownHours || 0) > 0) && (
                          <div className="text-[11px] font-normal text-slate-500 flex justify-end gap-1.5 flex-wrap">
                            {(u.overtimeHours || 0) > 0 && (
                              <span className="text-indigo-600">+{u.overtimeHours}h OT</span>
                            )}
                            {(u.standbyHours || 0) > 0 && (
                              <span className="text-amber-600">{u.standbyHours}h Stby</span>
                            )}
                            {(u.breakdownHours || 0) > 0 && (
                              <span className="text-rose-600">{u.breakdownHours}h Bkdwn</span>
                            )}
                          </div>
                        )}
                        {u.meterStart !== null &&
                          u.meterStart !== undefined &&
                          u.meterEnd !== null &&
                          u.meterEnd !== undefined && (
                            <div className="text-[11px] font-normal text-slate-400">
                              {u.meterStart}→{u.meterEnd}h
                            </div>
                          )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900">
                        <div>{formatFleetSAR(u.cost, isRateMasked, 2)}</div>
                        {!isRateMasked &&
                          typeof u.billableAmount === 'number' &&
                          typeof u.internalCostAmount === 'number' &&
                          u.billableAmount !== u.internalCostAmount && (
                            <div className="text-[11px] font-normal text-emerald-700">
                              Bill: {formatFleetSAR(u.billableAmount, false, 2)}
                            </div>
                          )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge
                          status={u.status}
                          variant={
                            u.status === 'Approved' || u.status === 'Invoiced'
                              ? 'success'
                              : u.status === 'Rejected'
                                ? 'error'
                                : 'warning'
                          }
                        />
                      </td>
                      {canApprove && (
                        <td className="py-3.5 px-4 text-right">
                          {isPending ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                disabled={busyId === u.id}
                                onClick={() => handleDecision(u, 'Rejected')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                              >
                                <XCircle size={13} /> Reject
                              </button>
                              <button
                                disabled={busyId === u.id}
                                onClick={() => handleDecision(u, 'Approved')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 size={13} /> Approve
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* CONSOLIDATE PERIOD PLANT TIMESHEET MODAL */}
      {showTsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Consolidate Period Plant Timesheet</h3>
                <p className="text-xs text-slate-500">
                  Bundles unlinked daily shift logs into a single SoD-governed billing &amp; cost sheet
                </p>
              </div>
              <button
                onClick={() => setShowTsModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleGenerateTimesheet} className="p-6 space-y-4 overflow-y-auto">
              {tsError && <FormError message={tsError} />}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Assignment *
                </label>
                <select
                  required
                  value={tsForm.assignmentId}
                  onChange={(e) => setTsForm({ ...tsForm, assignmentId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Select Deployment / Rental Assignment --</option>
                  {assignments.map((a) => {
                    const eq = getEquipment(a.equipmentId);
                    return (
                      <option key={a.id} value={a.id}>
                        {a.code || a.id.slice(0, 8)} — {eq?.code} {eq?.name} ({a.projectName || a.clientName || a.assignmentType})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Period Start *</label>
                  <input
                    type="date"
                    required
                    value={tsForm.periodStart}
                    onChange={(e) => setTsForm({ ...tsForm, periodStart: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Period End *</label>
                  <input
                    type="date"
                    required
                    value={tsForm.periodEnd}
                    onChange={(e) => setTsForm({ ...tsForm, periodEnd: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tsForm.includeMobFee}
                    onChange={(e) => setTsForm({ ...tsForm, includeMobFee: e.target.checked })}
                  />
                  Include Mobilization Fee
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tsForm.includeDemobFee}
                    onChange={(e) => setTsForm({ ...tsForm, includeDemobFee: e.target.checked })}
                  />
                  Include Demobilization Fee
                </label>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Client / Site Engineer Signed Reference
                </label>
                <input
                  type="text"
                  placeholder="e.g. TS-DEC-2026-SIGNED-01"
                  value={tsForm.clientSignedRef}
                  onChange={(e) => setTsForm({ ...tsForm, clientSignedRef: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setShowTsModal(false)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isGeneratingTs}>
                  {isGeneratingTs ? 'Consolidating...' : 'Generate Timesheet'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LOG DAILY SHIFT MODAL */}
      {showLogForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Log Equipment Daily Shift</h3>
                <p className="text-xs text-slate-500">
                  Dual-rate pricing (Internal Cost + Client Billable) with monotonic meter &amp; 24h cap validation
                </p>
              </div>
              <button
                onClick={() => setShowLogForm(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleLogUsage} className="p-6 space-y-4 overflow-y-auto">
              {formError && <FormError message={formError} />}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Asset *
                </label>
                <select
                  required
                  value={newLog.equipmentId}
                  onChange={(e) => handleEquipmentChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Select Equipment --</option>
                  {equipmentList.map((eq) => {
                    const active = assignments.find(
                      (a) => a.equipmentId === eq.id && a.status === 'Active'
                    );
                    const tag = active
                      ? active.assignmentType === 'Project'
                        ? `[Project: ${active.projectName || 'Active'}]`
                        : `[Rental: ${active.clientName || 'Client'}]`
                      : '[Yard]';
                    return (
                      <option key={eq.id} value={eq.id}>
                        {eq.code} — {eq.name} {tag}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Shift Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={newLog.date}
                    onChange={(e) => setNewLog({ ...newLog, date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Working Hours *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    max="24"
                    step="0.5"
                    value={newLog.engineHours}
                    onChange={(e) => setNewLog({ ...newLog, engineHours: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Overtime (Hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    value={newLog.overtimeHours}
                    onChange={(e) => setNewLog({ ...newLog, overtimeHours: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Standby (Hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    value={newLog.standbyHours}
                    onChange={(e) => setNewLog({ ...newLog, standbyHours: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-rose-700 mb-1">
                    Breakdown (0-Bill)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    value={newLog.breakdownHours}
                    onChange={(e) => setNewLog({ ...newLog, breakdownHours: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-rose-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Meter Start (Hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="Opening SMU"
                    value={newLog.meterStart}
                    onChange={(e) => setNewLog({ ...newLog, meterStart: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Meter End (Hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="Closing SMU"
                    value={newLog.meterEnd}
                    onChange={(e) => setNewLog({ ...newLog, meterEnd: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Registered Operator (HR)
                  </label>
                  <select
                    value={newLog.operatorWorkerId}
                    onChange={(e) => {
                      const op = operators.find((o) => o.id === e.target.value);
                      setNewLog({
                        ...newLog,
                        operatorWorkerId: e.target.value,
                        operatorName: op ? op.full_name : newLog.operatorName,
                      });
                    }}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">-- Optional / Manual Name --</option>
                    {operators.map((op) => (
                      <option key={op.id} value={op.id}>
                        {op.code} — {op.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Operator Name Display
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Tariq Al-Qahtani"
                    value={newLog.operatorName}
                    onChange={(e) => setNewLog({ ...newLog, operatorName: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setShowLogForm(false)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Submitting...' : 'Submit Shift Log'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
