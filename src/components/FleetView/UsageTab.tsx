import { getAuthenticatedRole } from "../../lib/authUtils";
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
} from 'lucide-react';
import { FleetEquipment, FleetAssignment, FleetUsageLog } from './types';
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
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
  initialAction?: 'log' | null;
  onActionConsumed?: () => void;
}

export default function UsageTab({ initialAction, onActionConsumed }: UsageTabProps) {
  const currentRole = getAuthenticatedRole();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canApprove =
    hasPermission(currentRole, 'fleet', 'approve') ||
    hasPermission(currentRole, 'finance', 'approve');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [usageLogs, setUsageLogs] = useState<FleetUsageLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'Submitted' | 'Draft' | 'Approved' | 'Rejected' | 'Invoiced'
  >('ALL');
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showLogForm, setShowLogForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newLog, setNewLog] = useState({
    equipmentId: '',
    date: new Date().toISOString().split('T')[0],
    engineHours: '8',
    operatorName: '',
  });

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, asg, logs] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAssignments(),
        FleetAPI.getUsageLogs(),
      ]);
      setEquipmentList(eq);
      setAssignments(asg);
      setUsageLogs(logs);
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

  const handleLogUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setActionBanner(null);

    const hours = Number(newLog.engineHours);
    if (!newLog.equipmentId) {
      setFormError('Please select an equipment asset.');
      return;
    }
    if (Number.isNaN(hours) || hours <= 0 || hours > 24) {
      setFormError('Operating hours must be between 0.5 and 24 hours per shift.');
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
          date: newLog.date,
          engineHours: hours,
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

      {/* FILTER BAR */}
      <div className="bg-white rounded-2xl border border-brand-border p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'Submitted', 'Draft', 'Approved', 'Rejected', 'Invoiced'] as const).map(
            (st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  statusFilter === st
                    ? 'bg-brand-purple text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st === 'ALL' ? 'All Logs' : st}
              </button>
            )
          )}
        </div>

        {canCreate && (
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
        )}
      </div>

      {/* USAGE TABLE */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border text-[11px] font-bold uppercase tracking-wider text-slate-500">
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
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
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
                        {u.engineHours} hrs
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900">
                        {formatFleetSAR(u.cost, isRateMasked, 2)}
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

      {/* LOG DAILY SHIFT MODAL */}
      {showLogForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">Log Equipment Daily Shift</h3>
                <p className="text-xs text-slate-500">
                  Prices automatically from the active Project or Rental assignment rate
                </p>
              </div>
              <button
                onClick={() => setShowLogForm(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleLogUsage} className="p-6 space-y-4">
              {formError && <FormError message={formError} />}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Asset *
                </label>
                <select
                  required
                  value={newLog.equipmentId}
                  onChange={(e) => setNewLog({ ...newLog, equipmentId: e.target.value })}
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

              <div className="grid grid-cols-2 gap-4">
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
                    Operating Hours *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.5"
                    max="24"
                    step="0.5"
                    value={newLog.engineHours}
                    onChange={(e) => setNewLog({ ...newLog, engineHours: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Certified Operator Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Tariq Al-Qahtani (TUV Crane Op)"
                  value={newLog.operatorName}
                  onChange={(e) => setNewLog({ ...newLog, operatorName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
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
