import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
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
  ArrowRightLeft,
  ShieldAlert,
} from 'lucide-react';
import { FleetEquipment, FleetAssignment, AssignmentType, FleetOperatorOption } from './types';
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
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance' | 'fuel_pnl' | 'requisitions') => void;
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

interface ContractOption {
  id: string;
  code?: string;
  title: string;
  clientId?: string;
  clientName?: string;
  status?: string;
}

export default function AssignmentTab({
  initialAction,
  onActionConsumed,
}: AssignmentTabProps) {
  const [searchParams] = useSearchParams();
  const currentRole = sessionRoleValue();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');
  const canApprove = hasPermission(currentRole, 'fleet', 'approve');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [operators, setOperators] = useState<FleetOperatorOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [contracts, setContracts] = useState<ContractOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'Project' | 'Rental'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Returned' | 'Transferred'>('ALL');

  const [showAssignForm, setShowAssignForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [newAssign, setNewAssign] = useState<{
    equipmentId: string;
    assignmentType: AssignmentType;
    projectId: string;
    clientId: string;
    contractId: string;
    operatorWorkerId: string;
    hireMode: 'WITH_OPERATOR' | 'DRY_HIRE';
    startDate: string;
    endDate: string;
    dailyRate: string;
    internalCostRate: string;
    mobFee: string;
    demobFee: string;
    complianceOverrideReason: string;
    openingMeterHours: string;
    openingFuelPct: string;
    hydraulicsOk: boolean;
    safetyCertsOk: boolean;
    fireExtinguisherOk: boolean;
    lightsAlarmOk: boolean;
  }>({
    equipmentId: '',
    assignmentType: 'Project',
    projectId: '',
    clientId: '',
    contractId: '',
    operatorWorkerId: '',
    hireMode: 'WITH_OPERATOR',
    startDate: new Date().toISOString().split('T')[0],
    endDate: '',
    dailyRate: '',
    internalCostRate: '',
    mobFee: '',
    demobFee: '',
    complianceOverrideReason: '',
    openingMeterHours: '',
    openingFuelPct: '100',
    hydraulicsOk: true,
    safetyCertsOk: true,
    fireExtinguisherOk: true,
    lightsAlarmOk: true,
  });

  // Transfer Modal State
  const [transferTarget, setTransferTarget] = useState<FleetAssignment | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferForm, setTransferForm] = useState<{
    assignmentType: AssignmentType;
    projectId: string;
    clientId: string;
    operatorWorkerId: string;
    transferDate: string;
    dailyRate: string;
    meterHours: string;
    fuelLevelPct: string;
  }>({
    assignmentType: 'Project',
    projectId: '',
    clientId: '',
    operatorWorkerId: '',
    transferDate: new Date().toISOString().split('T')[0],
    dailyRate: '',
    meterHours: '',
    fuelLevelPct: '100',
  });

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, asg, ops, projRes, clientRes, contractRes] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAssignments(),
        FleetAPI.getOperators().catch(() => []),
        axios.get('/api/projects').catch(() => ({ data: [] })),
        axios.get('/api/clients').catch(() => ({ data: [] })),
        axios.get('/api/contracts').catch(() => ({ data: [] })),
      ]);
      setEquipmentList(eq);
      setAssignments(asg);
      setOperators(Array.isArray(ops) ? ops : []);

      const rawProjs = Array.isArray(projRes.data)
        ? projRes.data
        : Array.isArray(projRes.data?.items)
          ? projRes.data.items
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
        : Array.isArray(clientRes.data?.items)
          ? clientRes.data.items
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

      const rawContracts = Array.isArray(contractRes.data)
        ? contractRes.data
        : Array.isArray(contractRes.data?.items)
          ? contractRes.data.items
          : Array.isArray(contractRes.data?.data)
            ? contractRes.data.data
            : [];
      setContracts(
        rawContracts.map((c: any) => ({
          id: c.id,
          code: c.code,
          title: c.title || c.name || c.code || 'Contract',
          clientId: c.clientId || c.client?.id || '',
          clientName: c.client?.name || '',
          status: c.status,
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
    const contractIdParam = searchParams.get('contractId');
    if (projectIdParam) {
      const matchedProject = projects.find((p) => p.id === projectIdParam);
      setNewAssign((prev) => ({
        ...prev,
        assignmentType: 'Project',
        projectId: projectIdParam,
        contractId: contractIdParam || matchedProject?.contractId || prev.contractId,
      }));
    } else if (contractIdParam) {
      const matchedContract = contracts.find((c) => c.id === contractIdParam);
      const matchedProject = projects.find((p) => p.contractId === contractIdParam);
      setNewAssign((prev) => ({
        ...prev,
        contractId: contractIdParam,
        assignmentType: matchedProject && prev.assignmentType === 'Project' ? 'Project' : 'Rental',
        projectId: matchedProject ? matchedProject.id : prev.projectId,
        clientId: matchedContract?.clientId || prev.clientId,
      }));
    }
    if (initialAction === 'mobilize' && canCreate) {
      setShowAssignForm(true);
      onActionConsumed?.();
    }
  }, [initialAction, onActionConsumed, canCreate, searchParams, contracts, projects]);

  const handleEquipmentSelect = (eqId: string) => {
    const eq = equipmentList.find((e) => e.id === eqId);
    const defaultRate =
      eq && eq.dailyRentalRate !== 'Restricted' && !isRateMasked
        ? String(eq.dailyRentalRate ?? 0)
        : '';
    const defaultInternal =
      eq && eq.internalCostRate !== 'Restricted' && !isRateMasked && Number(eq.internalCostRate || 0) > 0
        ? String(eq.internalCostRate)
        : '';
    setNewAssign((prev) => ({
      ...prev,
      equipmentId: eqId,
      dailyRate: defaultRate,
      internalCostRate: defaultInternal,
      openingMeterHours: eq ? String(eq.meterHours ?? 0) : '',
      complianceOverrideReason: '',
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
        contractId: newAssign.contractId || undefined,
        operatorWorkerId:
          newAssign.hireMode === 'WITH_OPERATOR' && newAssign.operatorWorkerId
            ? newAssign.operatorWorkerId
            : null,
        hireMode: newAssign.hireMode,
        startDate: newAssign.startDate,
        endDate: newAssign.endDate || null,
        dailyRate: isRateMasked ? 'Restricted' : parsedRate,
        internalCostRate:
          isRateMasked || newAssign.internalCostRate === ''
            ? undefined
            : Number(newAssign.internalCostRate) || 0,
        mobFee: isRateMasked || newAssign.mobFee === '' ? undefined : Number(newAssign.mobFee) || 0,
        demobFee:
          isRateMasked || newAssign.demobFee === '' ? undefined : Number(newAssign.demobFee) || 0,
        complianceOverrideReason: newAssign.complianceOverrideReason.trim() || null,
        status: 'Active',
        inspection: {
          inspectionType: 'PRE_DISPATCH',
          meterHours: Number(newAssign.openingMeterHours) || 0,
          fuelLevelPct: Number(newAssign.openingFuelPct) || 100,
          hydraulicsOk: newAssign.hydraulicsOk,
          safetyCertsOk: newAssign.safetyCertsOk,
          fireExtinguisherOk: newAssign.fireExtinguisherOk,
          lightsAlarmOk: newAssign.lightsAlarmOk,
          passed:
            newAssign.hydraulicsOk &&
            newAssign.safetyCertsOk &&
            newAssign.fireExtinguisherOk &&
            newAssign.lightsAlarmOk,
        },
      });
      await loadData();
      setShowAssignForm(false);
      setNewAssign({
        equipmentId: '',
        assignmentType: 'Project',
        projectId: '',
        clientId: '',
        contractId: '',
        operatorWorkerId: '',
        hireMode: 'WITH_OPERATOR',
        startDate: new Date().toISOString().split('T')[0],
        endDate: '',
        dailyRate: '',
        internalCostRate: '',
        mobFee: '',
        demobFee: '',
        complianceOverrideReason: '',
        openingMeterHours: '',
        openingFuelPct: '100',
        hydraulicsOk: true,
        safetyCertsOk: true,
        fireExtinguisherOk: true,
        lightsAlarmOk: true,
      });
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to mobilize equipment asset.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openTransferModal = (a: FleetAssignment) => {
    const eq = getEquipment(a.equipmentId);
    setTransferError(null);
    setTransferTarget(a);
    setTransferForm({
      assignmentType: a.assignmentType,
      projectId: '',
      clientId: '',
      operatorWorkerId: a.operatorWorkerId || '',
      transferDate: new Date().toISOString().split('T')[0],
      dailyRate:
        !isRateMasked && a.dailyRate !== 'Restricted' ? String(a.dailyRate ?? 0) : '',
      meterHours: eq ? String(eq.meterHours ?? 0) : '0',
      fuelLevelPct: '100',
    });
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setTransferError(null);
    if (transferForm.assignmentType === 'Project' && !transferForm.projectId) {
      setTransferError('Select a destination Project for the site transfer.');
      return;
    }
    if (transferForm.assignmentType === 'Rental' && !transferForm.clientId) {
      setTransferError('Select a destination Client for the rental transfer.');
      return;
    }
    setIsTransferring(true);
    try {
      await FleetAPI.transferAssignment(transferTarget.id, {
        assignmentType: transferForm.assignmentType,
        projectId: transferForm.assignmentType === 'Project' ? transferForm.projectId : undefined,
        clientId: transferForm.assignmentType === 'Rental' ? transferForm.clientId : undefined,
        operatorWorkerId: transferForm.operatorWorkerId || null,
        transferDate: transferForm.transferDate,
        dailyRate:
          !isRateMasked && transferForm.dailyRate !== '' ? Number(transferForm.dailyRate) : undefined,
        inspection: {
          inspectionType: 'TRANSFER',
          meterHours: Number(transferForm.meterHours) || 0,
          fuelLevelPct: Number(transferForm.fuelLevelPct) || 100,
          passed: true,
        },
      });
      await loadData();
      setTransferTarget(null);
    } catch (err) {
      setTransferError(extractApiError(err, 'Failed to transfer equipment assignment.'));
    } finally {
      setIsTransferring(false);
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
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['ALL', 'Project', 'Rental'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                typeFilter === t
                  ? 'bg-brand-purple text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t === 'ALL' ? 'All Dispatches' : t === 'Project' ? 'Internal Projects' : 'Client Rentals'}
            </button>
          ))}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'Active' | 'Returned' | 'Transferred')}
            className="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-xl bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Returned">Returned</option>
            <option value="Transferred">Transferred</option>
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
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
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
                        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>
                            {a.hireMode === 'DRY_HIRE'
                              ? 'Dry Hire (No Op)'
                              : a.operatorName
                                ? `Op: ${a.operatorName}`
                                : 'Operator TBD'}
                          </span>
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
                          <span className="text-[11px] font-sans text-slate-400"> /day</span>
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
                            <>
                              <button
                                onClick={() => openTransferModal(a)}
                                title="Atomic Site-to-Site / Client Transfer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                              >
                                <ArrowRightLeft size={13} /> Transfer
                              </button>
                              <button
                                onClick={() => handleReturnEquipment(a.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 cursor-pointer"
                              >
                                <RotateCcw size={13} /> Return
                              </button>
                            </>
                          )}
                          {(a.status === 'Returned' || a.status === 'Transferred') && (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-semibold px-1.5">
                              <CheckCircle2 size={13} /> {a.status === 'Transferred' ? 'Transferred' : 'Closed'}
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
      {showAssignForm && (() => {
        const selectedEq = equipmentList.find((e) => e.id === newAssign.equipmentId);
        const isComplianceBlocked = selectedEq?.complianceStatus === 'NON_COMPLIANT';
        return (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Mobilize Equipment / Commercial Rental
                </h3>
                <p className="text-xs text-slate-500">
                  Dispatch a yard-ready asset with KSA compliance check, certified operator &amp; handover inspection
                </p>
              </div>
              <button
                onClick={() => setShowAssignForm(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateAssignment} className="p-6 space-y-4 overflow-y-auto">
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
                        ? 'bg-white text-brand-purple shadow-xs'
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
                      {eq.code} — {eq.name} ({eq.category}){eq.complianceStatus === 'NON_COMPLIANT' ? ' [KSA EXPIRED]' : ''}
                    </option>
                  ))}
                </select>
                {availableEquipment.length === 0 && (
                  <p className="text-[11px] text-amber-600 mt-1">
                    No assets are currently marked Available. Return an active asset or complete workshop maintenance first.
                  </p>
                )}
              </div>

              {isComplianceBlocked && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                  <div className="flex items-start gap-2 text-xs font-bold text-rose-800">
                    <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                    <div>
                      <div>KSA Compliance Dispatch Gate Triggered</div>
                      <div className="font-normal text-[11px] text-rose-700 mt-0.5">
                        {(selectedEq?.complianceBlockingReasons || []).join(' • ')}
                      </div>
                    </div>
                  </div>
                  {canApprove ? (
                    <div>
                      <label className="block text-[11px] font-semibold text-rose-800 mb-1">
                        Approver Override Justification (Required to Dispatch)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Emergency yard transfer approved by HSE pending TUV renewal"
                        value={newAssign.complianceOverrideReason}
                        onChange={(e) =>
                          setNewAssign({ ...newAssign, complianceOverrideReason: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-rose-300 rounded-lg bg-white"
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] text-rose-700">
                      Only a Fleet Manager or Executive can override expired KSA compliance certificates.
                    </p>
                  )}
                </div>
              )}

              {newAssign.assignmentType === 'Project' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Target Project *
                  </label>
                  <select
                    required
                    value={newAssign.projectId}
                    onChange={(e) => {
                      const selectedProjId = e.target.value;
                      const matchedProj = projects.find((p) => p.id === selectedProjId);
                      setNewAssign((prev) => ({
                        ...prev,
                        projectId: selectedProjId,
                        contractId: matchedProj?.contractId || prev.contractId,
                      }));
                    }}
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

              {/* Linked Contract Scope Selector & Badge */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Linked Contract (Optional)
                  </label>
                  {newAssign.contractId && (() => {
                    const matched = contracts.find((c) => c.id === newAssign.contractId);
                    return (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                        Contract: {matched?.code || newAssign.contractId.slice(0, 8)}
                      </span>
                    );
                  })()}
                </div>
                <select
                  value={newAssign.contractId}
                  onChange={(e) => {
                    const cId = e.target.value;
                    const matched = contracts.find((c) => c.id === cId);
                    setNewAssign((prev) => ({
                      ...prev,
                      contractId: cId,
                      clientId:
                        prev.assignmentType === 'Rental' && matched?.clientId
                          ? matched.clientId
                          : prev.clientId,
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- No Linked Contract --</option>
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code ? `${c.code} — ` : ''}
                      {c.title}
                      {c.clientName ? ` (${c.clientName})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Hire Mode & Certified Operator */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Hire Mode</label>
                  <select
                    value={newAssign.hireMode}
                    onChange={(e) =>
                      setNewAssign({
                        ...newAssign,
                        hireMode: e.target.value as 'WITH_OPERATOR' | 'DRY_HIRE',
                        operatorWorkerId: e.target.value === 'DRY_HIRE' ? '' : newAssign.operatorWorkerId,
                      })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="WITH_OPERATOR">With Certified Operator (Wet)</option>
                    <option value="DRY_HIRE">Dry Hire (Machine Only)</option>
                  </select>
                </div>
                {newAssign.hireMode === 'WITH_OPERATOR' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Certified Operator (HR Registry)
                    </label>
                    <select
                      value={newAssign.operatorWorkerId}
                      onChange={(e) => setNewAssign({ ...newAssign, operatorWorkerId: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="">-- Optional / Assign Later --</option>
                      {operators.map((op) => (
                        <option key={op.id} value={op.id} disabled={!op.eligible}>
                          {op.code} — {op.full_name} ({op.trade || 'Operator'})
                          {op.isAssigned ? ` [Busy: ${op.activeEquipmentCode}]` : ''}
                          {op.expiredCerts.length > 0 ? ` [Cert Expired]` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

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
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Billing /Day
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="SAR"
                      value={newAssign.dailyRate}
                      onChange={(e) => setNewAssign({ ...newAssign, dailyRate: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Internal /Day
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Auto"
                      value={newAssign.internalCostRate}
                      onChange={(e) => setNewAssign({ ...newAssign, internalCostRate: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Mob Fee
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      placeholder="0"
                      value={newAssign.mobFee}
                      onChange={(e) => setNewAssign({ ...newAssign, mobFee: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Demob Fee
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      placeholder="0"
                      value={newAssign.demobFee}
                      onChange={(e) => setNewAssign({ ...newAssign, demobFee: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
              )}

              {/* Pre-Dispatch Handover Inspection */}
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-brand-purple">
                  Pre-Dispatch Gate Pass Inspection (Auto-printed on PDF)
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Opening Meter (Hrs)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={newAssign.openingMeterHours}
                      onChange={(e) => setNewAssign({ ...newAssign, openingMeterHours: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Opening Fuel (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="5"
                      value={newAssign.openingFuelPct}
                      onChange={(e) => setNewAssign({ ...newAssign, openingFuelPct: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAssign.hydraulicsOk}
                      onChange={(e) => setNewAssign({ ...newAssign, hydraulicsOk: e.target.checked })}
                    />
                    Engine &amp; Hydraulics OK
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAssign.safetyCertsOk}
                      onChange={(e) => setNewAssign({ ...newAssign, safetyCertsOk: e.target.checked })}
                    />
                    KSA Docs &amp; TUV Verified
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAssign.fireExtinguisherOk}
                      onChange={(e) => setNewAssign({ ...newAssign, fireExtinguisherOk: e.target.checked })}
                    />
                    Fire Extinguisher OK
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAssign.lightsAlarmOk}
                      onChange={(e) => setNewAssign({ ...newAssign, lightsAlarmOk: e.target.checked })}
                    />
                    Beacon &amp; Reverse Alarm OK
                  </label>
                </div>
              </div>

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
        );
      })()}

      {/* ATOMIC SITE-TO-SITE TRANSFER MODAL */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Site-to-Site Asset Transfer — <span className="font-mono text-brand-purple">{transferTarget.code}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Atomically closes current assignment as Transferred and opens a new Active deployment
                </p>
              </div>
              <button
                onClick={() => setTransferTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmTransfer} className="p-6 space-y-4 overflow-y-auto">
              {transferError && <FormError message={transferError} />}

              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                {(['Project', 'Rental'] as AssignmentType[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTransferForm((prev) => ({ ...prev, assignmentType: mode }))}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      transferForm.assignmentType === mode
                        ? 'bg-white text-brand-purple shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'Project' ? <Building2 size={14} /> : <User size={14} />}
                    {mode === 'Project' ? 'Transfer to Project' : 'Transfer to Rental Client'}
                  </button>
                ))}
              </div>

              {transferForm.assignmentType === 'Project' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Destination Project *</label>
                  <select
                    required
                    value={transferForm.projectId}
                    onChange={(e) => setTransferForm({ ...transferForm, projectId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">-- Select Target Project --</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code ? `${p.code} — ` : ''}{p.title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Destination Client *</label>
                  <select
                    required
                    value={transferForm.clientId}
                    onChange={(e) => setTransferForm({ ...transferForm, clientId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">-- Select Target Client --</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code ? `${c.code} — ` : ''}{c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Transfer Date *</label>
                  <input
                    type="date"
                    required
                    value={transferForm.transferDate}
                    onChange={(e) => setTransferForm({ ...transferForm, transferDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                {!isRateMasked && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">New Daily Rate (SAR)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={transferForm.dailyRate}
                      onChange={(e) => setTransferForm({ ...transferForm, dailyRate: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Handover Meter (Hrs)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={transferForm.meterHours}
                    onChange={(e) => setTransferForm({ ...transferForm, meterHours: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Handover Fuel (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="5"
                    value={transferForm.fuelLevelPct}
                    onChange={(e) => setTransferForm({ ...transferForm, fuelLevelPct: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setTransferTarget(null)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isTransferring}>
                  {isTransferring ? 'Transferring...' : 'Execute Site Transfer'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
