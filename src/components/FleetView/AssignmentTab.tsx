import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import {
  MapPin,
  Plus,
  Building2,
  User,
  RotateCcw,
  FileDown,
  X,
  Calendar,
  Truck,
  CheckCircle2,
} from 'lucide-react';
import { FleetEquipment, FleetAssignment, AssignmentType } from './types';
import { FleetAPI, formatFleetSAR, extractApiError } from './api';
import {
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
} from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';

interface AssignmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
  initialAction?: 'mobilize' | null;
  onActionConsumed?: () => void;
}

interface ProjectOption {
  id: string;
  code?: string;
  title: string;
  contractId?: string | null;
}

interface ClientOption {
  id: string;
  code?: string;
  name: string;
}

export default function AssignmentTab({
  initialAction,
  onActionConsumed,
}: AssignmentTabProps) {
  const [searchParams] = useSearchParams();
  const currentRole = localStorage.getItem('gcm_user_role') || 'Admin';
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'Project' | 'Rental'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Returned'>('ALL');

  const [showAssignForm, setShowAssignForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [newAssign, setNewAssign] = useState<{
    equipmentId: string;
    assignmentType: AssignmentType;
    projectId: string;
    clientId: string;
    startDate: string;
    endDate: string;
    dailyRate: string;
  }>({
    equipmentId: '',
    assignmentType: 'Project',
    projectId: '',
    clientId: '',
    startDate: new Date().toISOString().split('T')[0],
    endDate: '',
    dailyRate: '',
  });

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, asg, projRes, clientRes] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAssignments(),
        axios.get('/api/projects').catch(() => ({ data: [] })),
        axios.get('/api/clients').catch(() => ({ data: [] })),
      ]);
      setEquipmentList(eq);
      setAssignments(asg);

      const rawProjs = Array.isArray(projRes.data)
        ? projRes.data
        : Array.isArray(projRes.data?.data)
          ? projRes.data.data
          : [];
      setProjects(
        rawProjs.map((p: any) => ({
          id: p.id,
          code: p.code,
          title: p.title || p.name || p.code || 'Project',
          contractId: p.contractId || null,
        }))
      );

      const rawClients = Array.isArray(clientRes.data)
        ? clientRes.data
        : Array.isArray(clientRes.data?.data)
          ? clientRes.data.data
          : [];
      setClients(
        rawClients.map((c: any) => ({
          id: c.id,
          code: c.code,
          name: c.name || c.companyName || c.code || 'Client',
        }))
      );
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to load fleet mobilizations & rentals.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const projectIdParam = searchParams.get('projectId');
    if (projectIdParam) {
      setNewAssign((prev) => ({ ...prev, assignmentType: 'Project', projectId: projectIdParam }));
    }
    if (initialAction === 'mobilize' && canCreate) {
      setShowAssignForm(true);
      onActionConsumed?.();
    }
  }, [initialAction, onActionConsumed, canCreate, searchParams]);

  const handleEquipmentSelect = (eqId: string) => {
    const eq = equipmentList.find((e) => e.id === eqId);
    const defaultRate =
      eq && eq.dailyRentalRate !== 'Restricted' && !isRateMasked
        ? String(eq.dailyRentalRate ?? 0)
        : '';
    setNewAssign((prev) => ({
      ...prev,
      equipmentId: eqId,
      dailyRate: defaultRate,
    }));
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!newAssign.equipmentId) {
      setFormError('Please select an available equipment asset to dispatch.');
      return;
    }
    if (newAssign.assignmentType === 'Project' && !newAssign.projectId) {
      setFormError('Please select a target Project for internal mobilization.');
      return;
    }
    if (newAssign.assignmentType === 'Rental' && !newAssign.clientId) {
      setFormError('Please select a registered Client for external commercial rental.');
      return;
    }

    const parsedRate = newAssign.dailyRate === '' ? 0 : Number(newAssign.dailyRate);
    if (!isRateMasked && (Number.isNaN(parsedRate) || parsedRate < 0)) {
      setFormError('Agreed daily rate must be a non-negative SAR amount.');
      return;
    }

    setIsSubmitting(true);
    try {
      await FleetAPI.addAssignment({
        id: '',
        equipmentId: newAssign.equipmentId,
        assignmentType: newAssign.assignmentType,
        projectId: newAssign.assignmentType === 'Project' ? newAssign.projectId : undefined,
        clientId: newAssign.assignmentType === 'Rental' ? newAssign.clientId : undefined,
        startDate: newAssign.startDate,
        endDate: newAssign.endDate || null,
        dailyRate: isRateMasked ? 'Restricted' : parsedRate,
        status: 'Active',
      });
      await loadData();
      setShowAssignForm(false);
      setNewAssign({
        equipmentId: '',
        assignmentType: 'Project',
        projectId: '',
        clientId: '',
        startDate: new Date().toISOString().split('T')[0],
        endDate: '',
        dailyRate: '',
      });
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to mobilize equipment asset.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReturnEquipment = async (assignmentId: string) => {
    setPageError(null);
    try {
      await FleetAPI.updateAssignment(assignmentId, { status: 'Returned' });
      await loadData();
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to demobilize / return equipment.'));
    }
  };

  const handleDownloadGatePass = async (a: FleetAssignment) => {
    setDownloadingId(a.id);
    setPageError(null);
    try {
      await FleetAPI.downloadDispatchPdf(a.id, a.code);
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to generate Bilingual Dispatch Gate Pass PDF.'));
    } finally {
      setDownloadingId(null);
    }
  };

  const availableEquipment = equipmentList.filter((e) => e.status === 'Available');
  const activeCount = assignments.filter((a) => a.status === 'Active').length;
  const projectActiveCount = assignments.filter(
    (a) => a.status === 'Active' && a.assignmentType === 'Project'
  ).length;
  const rentalActiveCount = assignments.filter(
    (a) => a.status === 'Active' && a.assignmentType === 'Rental'
  ).length;

  const filteredAssignments = assignments.filter((a) => {
    if (typeFilter !== 'ALL' && a.assignmentType !== typeFilter) return false;
    if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
    return true;
  });

  const getEquipment = (id: string) => equipmentList.find((e) => e.id === id);

  return (
    <div className="space-y-6 animate-fade-in">
      {pageError && <FormError message={pageError} />}

      <SummaryCardGrid>
        <SummaryCard
          title="Active Mobilizations"
          value={activeCount}
          icon={MapPin}
          color="purple"
        />
        <SummaryCard
          title="Internal Project Sites"
          value={projectActiveCount}
          icon={Building2}
          color="blue"
        />
        <SummaryCard
          title="External Client Rentals"
          value={rentalActiveCount}
          icon={User}
          color="green"
        />
        <SummaryCard
          title="Yard-Ready Fleet"
          value={availableEquipment.length}
          icon={Truck}
          color="slate"
        />
      </SummaryCardGrid>

      {/* FILTER BAR */}
      <div className="bg-white rounded-2xl border border-brand-border p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['ALL', 'Project', 'Rental'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                typeFilter === t
                  ? 'bg-brand-purple text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t === 'ALL' ? 'All Dispatches' : t === 'Project' ? 'Internal Projects' : 'Client Rentals'}
            </button>
          ))}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'Active' | 'Returned')}
            className="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-xl bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Returned">Returned</option>
          </select>
        </div>

        {canCreate && (
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => {
              setFormError(null);
              setShowAssignForm(true);
            }}
          >
            Dispatch / Rent Equipment
          </ActionButton>
        )}
      </div>

      {/* ASSIGNMENTS TABLE */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 px-4">Dispatch Ref &amp; Asset</th>
                <th className="py-3.5 px-4">Track</th>
                <th className="py-3.5 px-4">Project / Rental Client</th>
                <th className="py-3.5 px-4">Mobilization Period</th>
                <th className="py-3.5 px-4 text-right">Agreed Rate</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Loading mobilizations &amp; rentals...
                  </td>
                </tr>
              ) : filteredAssignments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    No equipment assignments found for the selected filter.
                  </td>
                </tr>
              ) : (
                filteredAssignments.map((a) => {
                  const eq = getEquipment(a.equipmentId);
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{eq?.name || 'Equipment Asset'}</div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5">
                          {a.code || a.id.slice(0, 8)} {eq?.code ? `• ${eq.code}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${
                            a.assignmentType === 'Project'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {a.assignmentType === 'Project' ? (
                            <Building2 size={12} />
                          ) : (
                            <User size={12} />
                          )}
                          {a.assignmentType}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-800">
                          {a.assignmentType === 'Project'
                            ? a.projectName || 'Internal Project'
                            : a.clientName || 'External Client'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <div className="flex items-center gap-1.5 font-mono">
                          <Calendar size={12} className="text-slate-400" />
                          <span>{a.startDate}</span>
                          <span>→</span>
                          <span>{a.endDate || 'Ongoing'}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-800">
                        {formatFleetSAR(a.dailyRate, isRateMasked)}
                        {!isRateMasked && a.dailyRate !== 'Restricted' && (
                          <span className="text-[10px] font-sans text-slate-400"> /day</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge
                          status={a.status}
                          variant={
                            a.status === 'Active'
                              ? 'info'
                              : a.status === 'Returned'
                                ? 'success'
                                : 'warning'
                          }
                        />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            disabled={downloadingId === a.id}
                            onClick={() => handleDownloadGatePass(a)}
                            title="Download Bilingual Dispatch Gate Pass PDF"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                          >
                            <FileDown size={13} />
                            {downloadingId === a.id ? 'PDF...' : 'Gate Pass'}
                          </button>

                          {canEdit && a.status === 'Active' && (
                            <button
                              onClick={() => handleReturnEquipment(a.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 cursor-pointer"
                            >
                              <RotateCcw size={13} /> Return
                            </button>
                          )}
                          {a.status === 'Returned' && (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-semibold px-1.5">
                              <CheckCircle2 size={13} /> Closed
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* NEW MOBILIZATION / COMMERCIAL RENTAL MODAL */}
      {showAssignForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Mobilize Equipment / Commercial Rental
                </h3>
                <p className="text-xs text-slate-500">
                  Dispatch a yard-ready asset to an internal project or external client
                </p>
              </div>
              <button
                onClick={() => setShowAssignForm(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateAssignment} className="p-6 space-y-4">
              {formError && <FormError message={formError} />}

              {/* Track Toggle */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                {(['Project', 'Rental'] as AssignmentType[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setNewAssign((prev) => ({ ...prev, assignmentType: mode }))}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      newAssign.assignmentType === mode
                        ? 'bg-white text-brand-purple shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'Project' ? <Building2 size={14} /> : <User size={14} />}
                    {mode === 'Project' ? 'Internal Project' : 'External Client Rental'}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Select Available Equipment *
                </label>
                <select
                  required
                  value={newAssign.equipmentId}
                  onChange={(e) => handleEquipmentSelect(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Choose Yard-Ready Asset --</option>
                  {availableEquipment.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.code} — {eq.name} ({eq.category})
                    </option>
                  ))}
                </select>
                {availableEquipment.length === 0 && (
                  <p className="text-[11px] text-amber-600 mt-1">
                    No assets are currently marked Available. Return an active asset or complete workshop maintenance first.
                  </p>
                )}
              </div>

              {newAssign.assignmentType === 'Project' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Target Project *
                  </label>
                  <select
                    required
                    value={newAssign.projectId}
                    onChange={(e) => setNewAssign({ ...newAssign, projectId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">-- Select Active Project --</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code ? `${p.code} — ` : ''}
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Commercial Rental Client *
                  </label>
                  <select
                    required
                    value={newAssign.clientId}
                    onChange={(e) => setNewAssign({ ...newAssign, clientId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">-- Select Registered Client --</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code ? `${c.code} — ` : ''}
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobilization Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={newAssign.startDate}
                    onChange={(e) => setNewAssign({ ...newAssign, startDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Expected Return (Optional)
                  </label>
                  <input
                    type="date"
                    value={newAssign.endDate}
                    onChange={(e) => setNewAssign({ ...newAssign, endDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              {!isRateMasked && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Agreed Daily Rate (SAR / Day)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Auto-filled from asset rate"
                    value={newAssign.dailyRate}
                    onChange={(e) => setNewAssign({ ...newAssign, dailyRate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Shift usage logs automatically compute hourly pricing from this agreed daily rate ÷ 8 hrs.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setShowAssignForm(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Dispatching...' : 'Confirm Dispatch'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
