import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { loadProjectOptions } from "../../lib/projectOptions";
import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  Wrench,
  Calendar,
  Plus,
  Search,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Pencil,
  Trash2,
  X,
  TrendingUp,
  BarChart3,
  FileText,
  Fuel,
  Package,
  Calculator,
} from 'lucide-react';
import {
  FleetEquipment,
  FleetMaintenanceRecord,
  MaintenanceStats,
  PMScheduleItem,
  MaintenanceServiceType,
  MaintenancePriority,
  MaintenanceStatus,
  FleetAnalyticsResponse,
  FleetFuelLog,
  FleetPmPlan,
} from './types';
import { FleetAPI, formatFleetSAR, extractApiError } from './api';
import {
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
} from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';

interface MaintenanceTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance' | 'fuel_pnl' | 'requisitions') => void;
}

const SERVICE_TYPES: { value: MaintenanceServiceType; label: string }[] = [
  { value: 'PREVENTATIVE', label: 'Preventive PM' },
  { value: 'BREAKDOWN', label: 'Breakdown Repair' },
  { value: 'INSPECTION_SAFETY', label: 'TUV / Safety Cert' },
  { value: 'OIL_SERVICE', label: 'Oil & Filter Service' },
  { value: 'TIRE_TRACK', label: 'Tires & Undercarriage' },
  { value: 'HYDRAULIC', label: 'Hydraulic System' },
  { value: 'GENERAL_OVERHAUL', label: 'General Overhaul' },
];

const PRIORITIES: MaintenancePriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const STATUSES: MaintenanceStatus[] = [
  'SCHEDULED',
  'IN_PROGRESS',
  'WAITING_PARTS',
  'COMPLETED',
  'CANCELLED',
];

export default function MaintenanceTab({ onSelectTab }: MaintenanceTabProps) {
  const currentRole = sessionRoleValue();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');
  const canApprove =
    hasPermission(currentRole, 'fleet', 'approve') ||
    hasPermission(currentRole, 'finance', 'approve');

  const [activeSubView, setActiveSubView] = useState<'WORK_ORDERS' | 'PM_SCHEDULES' | 'ASSET_PNL' | 'FUEL_LOGS'>(
    'WORK_ORDERS'
  );
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [pmPlans, setPmPlans] = useState<FleetPmPlan[]>([]);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  // Wave F4: Spare Parts Issue Modal
  const [partIssueTarget, setPartIssueTarget] = useState<FleetMaintenanceRecord | null>(null);
  const [partForm, setPartForm] = useState({ materialId: '', warehouseId: '', quantity: '1', notes: '' });
  const [partError, setPartError] = useState<string | null>(null);
  const [isIssuingPart, setIsIssuingPart] = useState(false);

  // Wave F4: Configurable PM Plan Modal
  const [showPmPlanModal, setShowPmPlanModal] = useState(false);
  const [pmPlanError, setPmPlanError] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<
    | { type: 'wo'; record: FleetMaintenanceRecord }
    | { type: 'fuel'; record: any }
    | null
  >(null);
  const [isDeletingConfirm, setIsDeletingConfirm] = useState(false);
  const [isSavingPmPlan, setIsSavingPmPlan] = useState(false);
  const [pmPlanForm, setPmPlanForm] = useState({
    name: '',
    equipmentCategory: 'Lifting & Cranes',
    intervalHours: '250',
    intervalDays: '90',
    serviceType: 'PREVENTATIVE',
    estimatedPartsCost: '0',
  });

  // Wave F4: Monthly Depreciation Batch
  const [deprecMonth, setDeprecMonth] = useState(new Date().toISOString().slice(0, 7));
  const [isRunningDeprec, setIsRunningDeprec] = useState(false);
  const [fuelLogs, setFuelLogs] = useState<FleetFuelLog[]>([]);
  const [fuelSubmitting, setFuelSubmitting] = useState(false);
  const [fuelForm, setFuelForm] = useState({
    equipmentId: '',
    projectId: '',
    logDate: new Date().toISOString().split('T')[0],
    liters: '',
    unitPrice: '1.15',
    meterReading: '',
    operatorName: '',
    stationRef: '',
  });
  const [records, setRecords] = useState<FleetMaintenanceRecord[]>([]);
  const [stats, setStats] = useState<MaintenanceStats>({
    activeWorkOrders: 0,
    inWorkshopCount: 0,
    overduePMSchedules: 0,
    totalMaintenanceSpend: 0,
    criticalBreakdowns: 0,
    completedThisMonth: 0,
  });
  const [schedules, setSchedules] = useState<PMScheduleItem[]>([]);
  const [analytics, setAnalytics] = useState<FleetAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [serviceTypeFilter, setServiceTypeFilter] = useState('ALL');

  // Detail Drawer
  const [selectedRecord, setSelectedRecord] = useState<FleetMaintenanceRecord | null>(null);

  // Create Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    equipmentId: '',
    serviceType: 'PREVENTATIVE' as MaintenanceServiceType,
    priority: 'MEDIUM' as MaintenancePriority,
    status: 'SCHEDULED' as MaintenanceStatus,
    title: '',
    description: '',
    scheduledDate: new Date().toISOString().split('T')[0],
    meterHours: '',
    technicianName: '',
    workshopVendor: '',
    partsCost: '0',
    laborCost: '0',
    sparePartsUsed: '',
    vendorInvoiceNo: '',
    notes: '',
    updateEquipmentStatus: true,
  });

  // Edit Modal
  const [editingRecord, setEditingRecord] = useState<{
    id: string;
    code: string;
    title: string;
    serviceType: MaintenanceServiceType;
    priority: MaintenancePriority;
    status: MaintenanceStatus;
    scheduledDate: string;
    meterHours: string;
    technicianName: string;
    workshopVendor: string;
    partsCost: string;
    laborCost: string;
    sparePartsUsed: string;
    vendorInvoiceNo: string;
    notes: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, recs, st, sch, anal, fls, prjRes, matRes, whRes, plans] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getMaintenanceRecords(),
        FleetAPI.getMaintenanceStats(),
        FleetAPI.getPMSchedules(),
        FleetAPI.getAnalytics().catch(() => null),
        FleetAPI.getFuelLogs().catch(() => []),
        loadProjectOptions().catch(() => ({ data: [] })),
        axios.get('/api/materials?pageSize=200').catch(() => ({ data: [] })),
        axios.get('/api/inventory/warehouses').catch(() => ({ data: [] })),
        FleetAPI.getPmPlans().catch(() => []),
      ]);
      setEquipmentList(eq);
      setRecords(recs);
      setStats(st);
      setSchedules(sch);
      if (anal) setAnalytics(anal);
      setFuelLogs(Array.isArray(fls) ? fls : []);
      const rawP = prjRes.data;
      setProjects(Array.isArray(rawP) ? rawP : rawP?.items || []);
      const rawM = matRes.data;
      setMaterials(Array.isArray(rawM) ? rawM : rawM?.items || rawM?.data || []);
      const rawW = whRes.data;
      setWarehouses(Array.isArray(rawW) ? rawW : rawW?.items || rawW?.data || []);
      setPmPlans(Array.isArray(plans) ? plans : []);
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to load workshop maintenance & analytics data.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateWO = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!createForm.equipmentId || !createForm.title.trim()) {
      setCreateError('Please select an equipment asset and enter a work order title.');
      return;
    }

    setIsCreating(true);
    try {
      await FleetAPI.createMaintenanceRecord({
        equipmentId: createForm.equipmentId,
        serviceType: createForm.serviceType,
        priority: createForm.priority,
        status: createForm.status,
        title: createForm.title.trim(),
        description: createForm.description.trim() || null,
        scheduledDate: createForm.scheduledDate,
        meterHours: createForm.meterHours ? Number(createForm.meterHours) : null,
        technicianName: createForm.technicianName.trim() || null,
        workshopVendor: createForm.workshopVendor.trim() || null,
        partsCost: isRateMasked ? 0 : Number(createForm.partsCost) || 0,
        laborCost: isRateMasked ? 0 : Number(createForm.laborCost) || 0,
        sparePartsUsed: createForm.sparePartsUsed.trim() || null,
        vendorInvoiceNo: createForm.vendorInvoiceNo.trim() || null,
        notes: createForm.notes.trim() || null,
        updateEquipmentStatus: createForm.updateEquipmentStatus,
      });
      await loadData();
      setShowCreateModal(false);
      setCreateForm({
        equipmentId: '',
        serviceType: 'PREVENTATIVE',
        priority: 'MEDIUM',
        status: 'SCHEDULED',
        title: '',
        description: '',
        scheduledDate: new Date().toISOString().split('T')[0],
        meterHours: '',
        technicianName: '',
        workshopVendor: '',
        partsCost: '0',
        laborCost: '0',
        sparePartsUsed: '',
        vendorInvoiceNo: '',
        notes: '',
        updateEquipmentStatus: true,
      });
    } catch (err) {
      setCreateError(extractApiError(err, 'Failed to create maintenance work order.'));
    } finally {
      setIsCreating(false);
    }
  };

  const openEditModal = (rec: FleetMaintenanceRecord) => {
    setEditError(null);
    setEditingRecord({
      id: rec.id,
      code: rec.code,
      title: rec.title,
      serviceType: rec.serviceType,
      priority: rec.priority,
      status: rec.status,
      scheduledDate: rec.scheduledDate || new Date().toISOString().split('T')[0],
      meterHours: rec.meterHours !== null && rec.meterHours !== undefined ? String(rec.meterHours) : '',
      technicianName: rec.technicianName || '',
      workshopVendor: rec.workshopVendor || '',
      partsCost: rec.partsCost === 'Restricted' || isRateMasked ? '' : String(rec.partsCost ?? 0),
      laborCost: rec.laborCost === 'Restricted' || isRateMasked ? '' : String(rec.laborCost ?? 0),
      sparePartsUsed: rec.sparePartsUsed || '',
      vendorInvoiceNo: rec.vendorInvoiceNo || '',
      notes: rec.notes || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setEditError(null);

    setIsSavingEdit(true);
    try {
      const payload: Partial<FleetMaintenanceRecord> = {
        title: editingRecord.title.trim(),
        serviceType: editingRecord.serviceType,
        priority: editingRecord.priority,
        status: editingRecord.status,
        scheduledDate: editingRecord.scheduledDate,
        meterHours: editingRecord.meterHours ? Number(editingRecord.meterHours) : null,
        technicianName: editingRecord.technicianName.trim() || null,
        workshopVendor: editingRecord.workshopVendor.trim() || null,
        sparePartsUsed: editingRecord.sparePartsUsed.trim() || null,
        vendorInvoiceNo: editingRecord.vendorInvoiceNo.trim() || null,
        notes: editingRecord.notes.trim() || null,
      };
      if (!isRateMasked) {
        if (editingRecord.partsCost !== '') payload.partsCost = Number(editingRecord.partsCost) || 0;
        if (editingRecord.laborCost !== '') payload.laborCost = Number(editingRecord.laborCost) || 0;
      }
      await FleetAPI.updateMaintenanceRecord(editingRecord.id, payload);
      await loadData();
      setEditingRecord(null);
      if (selectedRecord?.id === editingRecord.id) {
        setSelectedRecord(null);
      }
    } catch (err) {
      setEditError(extractApiError(err, 'Failed to update work order.'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleQuickComplete = async (rec: FleetMaintenanceRecord) => {
    setPageError(null);
    try {
      await FleetAPI.updateMaintenanceRecord(rec.id, { status: 'COMPLETED' });
      await loadData();
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to mark work order as completed.'));
    }
  };

  const handleDeleteWO = (rec: FleetMaintenanceRecord) => {
    setConfirmDeleteTarget({ type: 'wo', record: rec });
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTarget || isDeletingConfirm) return;
    setIsDeletingConfirm(true);
    setPageError(null);
    try {
      if (confirmDeleteTarget.type === 'wo') {
        await FleetAPI.deleteMaintenanceRecord(confirmDeleteTarget.record.id);
        if (selectedRecord?.id === confirmDeleteTarget.record.id) setSelectedRecord(null);
      } else {
        await FleetAPI.deleteFuelLog(confirmDeleteTarget.record.id);
      }
      setConfirmDeleteTarget(null);
      await loadData();
    } catch (err) {
      setPageError(
        extractApiError(
          err,
          confirmDeleteTarget.type === 'wo'
            ? 'Failed to delete maintenance work order.'
            : 'Failed to delete fuel log.'
        )
      );
    } finally {
      setIsDeletingConfirm(false);
    }
  };

  const handleScheduleFromPM = (item: PMScheduleItem) => {
    setCreateError(null);
    setCreateForm((prev) => ({
      ...prev,
      equipmentId: item.equipmentId,
      serviceType: item.intervalType === 'SAFETY_CERT' ? 'INSPECTION_SAFETY' : 'PREVENTATIVE',
      priority: item.status === 'OVERDUE' ? 'HIGH' : 'MEDIUM',
      status: 'SCHEDULED',
      title: item.taskTitle,
      scheduledDate: new Date().toISOString().split('T')[0],
      updateEquipmentStatus: false,
    }));
    setShowCreateModal(true);
  };

  const handleIssueSparePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partIssueTarget) return;
    setPartError(null);
    setActionBanner(null);
    setIsIssuingPart(true);
    try {
      const res = await FleetAPI.issueMaintenancePart(partIssueTarget.id, {
        materialId: partForm.materialId,
        warehouseId: partForm.warehouseId,
        quantity: Number(partForm.quantity) || 0,
        notes: partForm.notes.trim() || undefined,
      });
      await loadData();
      setPartIssueTarget(null);
      setPartForm({ materialId: '', warehouseId: '', quantity: '1', notes: '' });
      setActionBanner(
        `Issued spare part ${res.partIssue.code} to ${partIssueTarget.code} — Warehouse stock decremented & SOCPA GL (Dr 6030 / Cr 1300) posted.`
      );
    } catch (err) {
      setPartError(extractApiError(err, 'Failed to issue spare parts from warehouse inventory.'));
    } finally {
      setIsIssuingPart(false);
    }
  };

  const handleCreatePmPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setPmPlanError(null);
    setIsSavingPmPlan(true);
    try {
      await FleetAPI.createPmPlan({
        name: pmPlanForm.name.trim(),
        equipmentCategory: pmPlanForm.equipmentCategory,
        intervalHours: pmPlanForm.intervalHours ? Number(pmPlanForm.intervalHours) : null,
        intervalDays: pmPlanForm.intervalDays ? Number(pmPlanForm.intervalDays) : null,
        serviceType: pmPlanForm.serviceType,
        estimatedPartsCost: isRateMasked ? 0 : Number(pmPlanForm.estimatedPartsCost) || 0,
      });
      await loadData();
      setShowPmPlanModal(false);
      setPmPlanForm({
        name: '',
        equipmentCategory: 'Lifting & Cranes',
        intervalHours: '250',
        intervalDays: '90',
        serviceType: 'PREVENTATIVE',
        estimatedPartsCost: '0',
      });
      setActionBanner('Configurable Preventive Maintenance (PM) plan saved — schedule forecast refreshed.');
    } catch (err) {
      setPmPlanError(extractApiError(err, 'Failed to save PM template.'));
    } finally {
      setIsSavingPmPlan(false);
    }
  };

  const handleRunDepreciation = async () => {
    setPageError(null);
    setActionBanner(null);
    setIsRunningDeprec(true);
    try {
      const summary = await FleetAPI.runMonthlyDepreciation({ periodMonth: deprecMonth });
      await loadData();
      setActionBanner(
        `Monthly Fleet Depreciation (${summary.periodMonth}): ${summary.postedCount} asset(s) posted (GL Dr 6080 / Cr 1590), ${summary.skippedCount} skipped.`
      );
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to execute monthly fleet depreciation run.'));
    } finally {
      setIsRunningDeprec(false);
    }
  };

  const filteredRecords = records.filter((r) => {
    const q = searchTerm.toLowerCase();
    const matchesQ =
      !q ||
      r.code.toLowerCase().includes(q) ||
      r.title.toLowerCase().includes(q) ||
      (r.equipmentName || '').toLowerCase().includes(q) ||
      (r.equipmentCode || '').toLowerCase().includes(q);
    if (!matchesQ) return false;
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
    if (priorityFilter !== 'ALL' && r.priority !== priorityFilter) return false;
    if (serviceTypeFilter !== 'ALL' && r.serviceType !== serviceTypeFilter) return false;
    return true;
  });

  const getStatusVariant = (
    status: MaintenanceStatus
  ): 'success' | 'neutral' | 'error' | 'warning' | 'info' => {
    if (status === 'COMPLETED') return 'success';
    if (status === 'CANCELLED') return 'neutral';
    if (status === 'WAITING_PARTS') return 'error';
    if (status === 'IN_PROGRESS') return 'warning';
    return 'info';
  };

  const getPriorityBadge = (priority: MaintenancePriority) => {
    if (priority === 'CRITICAL') return 'bg-rose-100 text-rose-800 border-rose-200';
    if (priority === 'HIGH') return 'bg-amber-100 text-amber-800 border-amber-200';
    if (priority === 'MEDIUM') return 'bg-blue-100 text-blue-800 border-blue-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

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

      {/* KPI STRIP */}
      <SummaryCardGrid>
        <SummaryCard
          title="Active Work Orders"
          value={stats.activeWorkOrders}
          icon={Wrench}
          color="purple"
        />
        <SummaryCard
          title="Critical Breakdowns"
          value={stats.criticalBreakdowns}
          icon={ShieldAlert}
          color="amber"
        />
        <SummaryCard
          title="Total Workshop Spend"
          value={formatFleetSAR(stats.totalMaintenanceSpend, isRateMasked)}
          icon={FileText}
          color="blue"
        />
        <SummaryCard
          title="Net Asset Contribution"
          value={formatFleetSAR(analytics?.summary?.netFleetContribution, isRateMasked)}
          icon={TrendingUp}
          color="green"
        />
      </SummaryCardGrid>

      {/* SUB-NAVIGATION BAR */}
      <div className="bg-white rounded-xl border border-brand-border p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
            {[
              { id: 'WORK_ORDERS' as const, label: `Work Orders (${records.length})`, icon: Wrench },
              {
                id: 'PM_SCHEDULES' as const,
                label: `Preventive PM Schedules (${schedules.filter((s) => s.status !== 'GOOD').length} Due)`,
                icon: Calendar,
              },
            ].map((sub) => {
              const Icon = sub.icon;
              return (
                <button
                  key={sub.id}
                  onClick={() => setActiveSubView(sub.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    activeSubView === sub.id
                      ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon size={14} />
                  {sub.label}
                </button>
              );
            })}
          </div>
          {onSelectTab && (
            <button
              onClick={() => onSelectTab('fuel_pnl')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 hover:bg-emerald-100 transition-all cursor-pointer"
            >
              <Fuel size={14} />
              Fuel, Deprec. &amp; Asset P&amp;L →
            </button>
          )}
        </div>

        {canCreate && (
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => {
              setCreateError(null);
              setShowCreateModal(true);
            }}
          >
            New Work Order
          </ActionButton>
        )}
      </div>

      {/* SUB-VIEW 1: WORK ORDERS */}
      {activeSubView === 'WORK_ORDERS' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-brand-border p-4 flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search WO #, equipment name, or job title..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-xl bg-white"
            >
              <option value="ALL">All Statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace('_', ' ')}
                </option>
              ))}
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-xl bg-white"
            >
              <option value="ALL">All Priorities</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={serviceTypeFilter}
              onChange={(e) => setServiceTypeFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-xl bg-white"
            >
              <option value="ALL">All Service Types</option>
              {SERVICE_TYPES.map((st) => (
                <option key={st.value} value={st.value}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="py-3.5 px-4">WO # &amp; Equipment</th>
                    <th className="py-3.5 px-4">Service Job &amp; Type</th>
                    <th className="py-3.5 px-4">Priority</th>
                    <th className="py-3.5 px-4">Scheduled</th>
                    <th className="py-3.5 px-4 text-right">Total Cost</th>
                    <th className="py-3.5 px-4">Status</th>
                    {canEdit && <th className="py-3.5 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {loading ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="py-12 text-center text-slate-400">
                        Loading workshop work orders...
                      </td>
                    </tr>
                  ) : filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="py-12 text-center text-slate-400">
                        No maintenance work orders found.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => {
                      const canComplete = !['COMPLETED', 'CANCELLED'].includes(rec.status);
                      return (
                        <tr
                          key={rec.id}
                          onClick={() => setSelectedRecord(rec)}
                          className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                        >
                          <td className="py-3.5 px-4">
                            <div className="font-mono text-xs font-bold text-brand-purple">
                              {rec.code}
                            </div>
                            <div className="font-semibold text-slate-900 text-xs mt-0.5">
                              {rec.equipmentName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {rec.equipmentCode}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 max-w-xs">
                            <div className="font-semibold text-slate-900 text-xs truncate">
                              {rec.title}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {SERVICE_TYPES.find((s) => s.value === rec.serviceType)?.label ||
                                rec.serviceType}
                              {rec.workshopVendor ? ` • ${rec.workshopVendor}` : ''}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${getPriorityBadge(rec.priority)}`}
                            >
                              {rec.priority}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                            {rec.scheduledDate}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-800 text-xs">
                            {formatFleetSAR(rec.totalCost, isRateMasked, 2)}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusBadge
                              status={rec.status.replace('_', ' ')}
                              variant={getStatusVariant(rec.status)}
                            />
                          </td>
                          {canEdit && (
                            <td
                              className="py-3.5 px-4 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1">
                                {rec.status !== 'CANCELLED' && (
                                  <button
                                    onClick={() => {
                                      setPartError(null);
                                      setPartIssueTarget(rec);
                                    }}
                                    title="Issue Spare Parts from Warehouse Stock (GL Dr 6030 / Cr 1300)"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                                  >
                                    <Package size={12} /> Parts
                                  </button>
                                )}
                                {canComplete && (
                                  <button
                                    onClick={() => handleQuickComplete(rec)}
                                    title="Mark Completed & Release Asset"
                                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                  >
                                    Complete
                                  </button>
                                )}
                                <button
                                  onClick={() => openEditModal(rec)}
                                  title="Edit Work Order Costs & Details"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-brand-purple hover:bg-slate-100 cursor-pointer"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  onClick={() => handleDeleteWO(rec)}
                                  title="Delete Work Order"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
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
        </div>
      )}

      {/* SUB-VIEW 2: REAL HISTORY-DRIVEN PM SCHEDULES */}
      {activeSubView === 'PM_SCHEDULES' && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Preventive Maintenance &amp; TUV Certification Forecast ({pmPlans.length} Active Custom Plans)
              </h3>
              <p className="text-xs text-slate-500">
                Computed directly from configurable PM templates, completed service history, open work orders, and logged shift operating hours
              </p>
            </div>
            {canCreate && (
              <ActionButton
                variant="outline"
                icon={Plus}
                onClick={() => {
                  setPmPlanError(null);
                  setShowPmPlanModal(true);
                }}
              >
                New PM Template
              </ActionButton>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4">Equipment Asset</th>
                  <th className="py-3.5 px-4">Scheduled Service / TUV Task</th>
                  <th className="py-3.5 px-4">Interval &amp; Usage</th>
                  <th className="py-3.5 px-4">Last Completed</th>
                  <th className="py-3.5 px-4">Next Due</th>
                  <th className="py-3.5 px-4">Readiness</th>
                  {canCreate && <th className="py-3.5 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {schedules.map((sch) => (
                  <tr key={sch.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900 text-xs">{sch.equipmentName}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {sch.equipmentCode} • {sch.equipmentType}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-semibold text-slate-800">{sch.taskTitle}</div>
                      {sch.openWorkOrderCode && (
                        <span className="inline-block mt-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[11px] font-bold">
                          Active WO: {sch.openWorkOrderCode}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600">
                      <div className="font-semibold">
                        Every {sch.intervalValue} {sch.intervalType === 'HOURS' ? 'hrs' : 'days'}
                      </div>
                      {sch.hoursSinceLastService !== undefined && (
                        <div className="text-[11px] font-mono text-slate-400">
                          Logged since last PM: {sch.hoursSinceLastService} hrs
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                      {sch.lastServiceDate || <span className="text-slate-400 italic">No prior PM</span>}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs font-bold text-slate-800">
                      {sch.nextDueDate}
                      <div className="text-[11px] font-normal text-slate-500">
                        {sch.daysUntilDue < 0
                          ? `${Math.abs(sch.daysUntilDue)}d overdue`
                          : `in ${sch.daysUntilDue}d`}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusBadge
                        status={
                          sch.status === 'OVERDUE'
                            ? 'Overdue'
                            : sch.status === 'DUE_SOON'
                              ? 'Due Soon'
                              : 'Compliant'
                        }
                        variant={
                          sch.status === 'OVERDUE'
                            ? 'error'
                            : sch.status === 'DUE_SOON'
                              ? 'warning'
                              : 'success'
                        }
                      />
                    </td>
                    {canCreate && (
                      <td className="py-3.5 px-4 text-right">
                        {sch.openWorkOrderCode ? (
                          <span className="text-xs font-semibold text-indigo-600">Scheduled</span>
                        ) : (
                          <button
                            onClick={() => handleScheduleFromPM(sch)}
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-brand-purple/10 text-brand-purple hover:bg-brand-purple/20 cursor-pointer"
                          >
                            Create WO
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: ASSET P&L & UTILIZATION ANALYTICS */}
      {activeSubView === 'ASSET_PNL' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-brand-border bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Per-Asset Profitability, Maintenance ROI &amp; Utilization Ledger
                </h3>
                <p className="text-xs text-slate-500">
                  Live comparison of approved shift revenue vs. workshop parts &amp; labor spend per machine
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-bold">
                  Revenue: {formatFleetSAR(analytics?.summary?.totalRevenueEarned, isRateMasked)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold">
                  Maint: {formatFleetSAR(analytics?.summary?.totalMaintenanceSpend, isRateMasked)}
                </span>
                {canApprove && (
                  <div className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-200 font-sans">
                    <input
                      type="month"
                      value={deprecMonth}
                      onChange={(e) => setDeprecMonth(e.target.value)}
                      className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white font-mono"
                    />
                    <button
                      disabled={isRunningDeprec}
                      onClick={handleRunDepreciation}
                      title="Post idempotent monthly CapEx depreciation (GL Dr 6080 / Cr 1590)"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-brand-purple text-white hover:bg-brand-purple/90 disabled:opacity-50 cursor-pointer"
                    >
                      <Calculator size={13} />
                      {isRunningDeprec ? 'Posting...' : 'Run Depreciation'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                    <th className="py-3.5 px-4">Asset &amp; Class</th>
                    <th className="py-3.5 px-4">Status / Deployment</th>
                    <th className="py-3.5 px-4 text-right">Logged Hrs</th>
                    <th className="py-3.5 px-4">Utilization %</th>
                    <th className="py-3.5 px-4 text-right">Revenue Earned</th>
                    <th className="py-3.5 px-4 text-right">Maint. Spend</th>
                    <th className="py-3.5 px-4 text-right">Deprec. / Hire-In</th>
                    <th className="py-3.5 px-4 text-right">Fuel (L/hr)</th>
                    <th className="py-3.5 px-4 text-right">True Net P&amp;L</th>
                    <th className="py-3.5 px-4 text-right">ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {!analytics || analytics.assetProfitability.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        No fleet analytics available yet.
                      </td>
                    </tr>
                  ) : (
                    analytics.assetProfitability.map((a) => {
                      const trueNet = a.trueNetContribution !== undefined ? a.trueNetContribution : a.netContribution;
                      const netNum = typeof trueNet === 'number' ? trueNet : 0;
                      const capexOrHire =
                        typeof a.hireInCost === 'number' && a.hireInCost > 0
                          ? a.hireInCost
                          : typeof a.depreciationCost === 'number'
                            ? a.depreciationCost
                            : isRateMasked
                              ? 'Restricted'
                              : 0;
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/70">
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-slate-900 text-xs">{a.name}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {a.code} • {a.category}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusBadge
                              status={a.status}
                              variant={
                                a.status === 'AVAILABLE'
                                  ? 'success'
                                  : a.status === 'ASSIGNED'
                                    ? 'info'
                                    : a.status === 'OUT_OF_SERVICE'
                                      ? 'error'
                                      : 'warning'
                              }
                            />
                            {a.activeAssignmentTarget && (
                              <div className="text-[11px] text-slate-500 mt-1 truncate max-w-[160px]">
                                {a.activeAssignmentTarget}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-slate-700">
                            {a.loggedHours} hrs
                          </td>
                          <td className="py-3.5 px-4 min-w-[120px]">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    a.utilizationPct >= 70
                                      ? 'bg-emerald-500'
                                      : a.utilizationPct >= 35
                                        ? 'bg-amber-500'
                                        : 'bg-slate-400'
                                  }`}
                                  style={{ width: `${a.utilizationPct}%` }}
                                />
                              </div>
                              <span className="text-xs font-mono font-bold text-slate-700 w-9 text-right">
                                {a.utilizationPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700">
                            {formatFleetSAR(a.revenueEarned, isRateMasked, 2)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-amber-700">
                            {formatFleetSAR(a.maintenanceSpend, isRateMasked, 2)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-600">
                            {formatFleetSAR(capexOrHire, isRateMasked, 2)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-600">
                            {a.fuelBurnRateLph !== null && a.fuelBurnRateLph !== undefined
                              ? `${a.fuelBurnRateLph.toFixed(1)} L/h`
                              : '—'}
                          </td>
                          <td
                            className={`py-3.5 px-4 text-right font-mono text-xs font-bold ${
                              isRateMasked
                                ? 'text-slate-500'
                                : netNum >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {formatFleetSAR(trueNet, isRateMasked, 2)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-bold text-slate-700">
                            {isRateMasked || a.roiPct === null ? 'Restricted' : `${a.roiPct}%`}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 4: FUEL & EFFICIENCY LOGS (AUTO-POSTS PROJECT COST) */}
      {activeSubView === 'FUEL_LOGS' && (
        <div className="space-y-5">
          {canCreate && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPageError(null);
                setFuelSubmitting(true);
                try {
                  await FleetAPI.createFuelLog({
                    equipmentId: fuelForm.equipmentId,
                    projectId: fuelForm.projectId || null,
                    logDate: fuelForm.logDate,
                    liters: Number(fuelForm.liters),
                    unitPrice: isRateMasked ? 0 : Number(fuelForm.unitPrice || 0),
                    meterReading: fuelForm.meterReading ? Number(fuelForm.meterReading) : null,
                    operatorName: fuelForm.operatorName || undefined,
                    stationRef: fuelForm.stationRef || undefined,
                  });
                  setFuelForm((prev) => ({
                    ...prev,
                    liters: '',
                    meterReading: '',
                    operatorName: '',
                    stationRef: '',
                  }));
                  await loadData();
                } catch (err) {
                  setPageError(extractApiError(err, 'Failed to record fuel refill.'));
                } finally {
                  setFuelSubmitting(false);
                }
              }}
              className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-brand-purple flex items-center gap-1.5">
                  <Fuel size={15} /> Log Diesel / Petrol Refill (Auto-Updates Meter Hours &amp; ProjectCost)
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <select
                  required
                  value={fuelForm.equipmentId}
                  onChange={(e) => setFuelForm({ ...fuelForm, equipmentId: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl bg-slate-50 font-semibold"
                >
                  <option value="">Select Equipment *</option>
                  {equipmentList.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.code} — {eq.name}
                    </option>
                  ))}
                </select>
                <select
                  value={fuelForm.projectId}
                  onChange={(e) => setFuelForm({ ...fuelForm, projectId: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl bg-slate-50"
                >
                  <option value="">Overhead / No Project Charge</option>
                  {projects.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title || p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  required
                  min="0.1"
                  step="any"
                  placeholder="Liters Dispensed *"
                  value={fuelForm.liters}
                  onChange={(e) => setFuelForm({ ...fuelForm, liters: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                {!isRateMasked && (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="SAR / Liter (e.g. 1.15)"
                    value={fuelForm.unitPrice}
                    onChange={(e) => setFuelForm({ ...fuelForm, unitPrice: e.target.value })}
                    className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                  />
                )}
                <input
                  type="date"
                  value={fuelForm.logDate}
                  onChange={(e) => setFuelForm({ ...fuelForm, logDate: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Meter Reading (hrs/km)"
                  value={fuelForm.meterReading}
                  onChange={(e) => setFuelForm({ ...fuelForm, meterReading: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                <input
                  type="text"
                  placeholder="Station / Card Ref (SASCO / Aldrees)"
                  value={fuelForm.stationRef}
                  onChange={(e) => setFuelForm({ ...fuelForm, stationRef: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl"
                />
                <ActionButton type="submit" variant="primary" disabled={fuelSubmitting} icon={Plus}>
                  {fuelSubmitting ? 'Logging...' : 'Record Fuel Log'}
                </ActionButton>
              </div>
            </form>
          )}

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="p-3.5">Log Code &amp; Date</th>
                    <th className="p-3.5">Equipment</th>
                    <th className="p-3.5">Project Cost Center</th>
                    <th className="p-3.5 text-right">Liters</th>
                    <th className="p-3.5 text-right">Meter</th>
                    <th className="p-3.5 text-right">Total Cost</th>
                    {canEdit && <th className="p-3.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fuelLogs.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="p-8 text-center text-slate-400">
                        No fuel logs recorded yet. Log refills above to track asset fuel spend &amp; ProjectCost allocation.
                      </td>
                    </tr>
                  ) : (
                    fuelLogs.map((fl) => (
                      <tr key={fl.id} className="hover:bg-slate-50/70">
                        <td className="p-3.5">
                          <div className="font-mono font-bold text-brand-purple">{fl.code}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {fl.logDate ? new Date(fl.logDate).toISOString().split('T')[0] : ''}
                          </div>
                        </td>
                        <td className="p-3.5">
                          <div className="font-bold text-slate-900">{fl.equipment?.name || 'Asset'}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {fl.equipment?.code}{fl.equipment?.plateNumber ? ` • ${fl.equipment.plateNumber}` : ''}
                          </div>
                        </td>
                        <td className="p-3.5 text-slate-700">
                          {fl.project ? `${fl.project.code} — ${fl.project.title}` : <span className="text-slate-400 italic">General Overhead</span>}
                        </td>
                        <td className="p-3.5 text-right font-mono font-bold text-slate-900">
                          {Number(fl.liters).toLocaleString()} L
                        </td>
                        <td className="p-3.5 text-right font-mono text-slate-600">
                          {fl.meterReading ? `${Number(fl.meterReading).toLocaleString()} h` : '—'}
                        </td>
                        <td className="p-3.5 text-right font-mono font-bold text-amber-700">
                          {formatFleetSAR(fl.totalCost, isRateMasked, 2)}
                        </td>
                        {canEdit && (
                          <td className="p-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTarget({ type: 'fuel', record: fl })}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Delete Fuel Log"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* DETAIL DRAWER FOR SELECTED WORK ORDER */}
      {selectedRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex justify-end">
          <div className="bg-white w-full max-w-lg h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <div className="font-mono text-xs font-bold text-brand-purple">
                  {selectedRecord.code}
                </div>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">{selectedRecord.title}</h3>
              </div>
              <button
                onClick={() => setSelectedRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 flex-1 overflow-y-auto space-y-5 text-sm">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <div className="text-[11px] text-slate-500">Equipment</div>
                  <div className="font-bold text-slate-900">{selectedRecord.equipmentName}</div>
                  <div className="text-xs font-mono text-slate-500">{selectedRecord.equipmentCode}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Status &amp; Priority</div>
                  <div className="flex items-center gap-2 mt-1">
                    <StatusBadge
                      status={selectedRecord.status.replace('_', ' ')}
                      variant={getStatusVariant(selectedRecord.status)}
                    />
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${getPriorityBadge(selectedRecord.priority)}`}
                    >
                      {selectedRecord.priority}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-[11px] uppercase font-bold text-slate-400">Parts Cost</div>
                  <div className="font-mono font-bold text-slate-900 mt-1 text-xs">
                    {formatFleetSAR(selectedRecord.partsCost, isRateMasked, 2)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200">
                  <div className="text-[11px] uppercase font-bold text-slate-400">Labor Cost</div>
                  <div className="font-mono font-bold text-slate-900 mt-1 text-xs">
                    {formatFleetSAR(selectedRecord.laborCost, isRateMasked, 2)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40">
                  <div className="text-[11px] uppercase font-bold text-indigo-600">Total Cost</div>
                  <div className="font-mono font-bold text-indigo-900 mt-1 text-xs">
                    {formatFleetSAR(selectedRecord.totalCost, isRateMasked, 2)}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Scheduled Date</span>
                  <span className="font-mono font-semibold">{selectedRecord.scheduledDate}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Completed Date</span>
                  <span className="font-mono font-semibold">{selectedRecord.completedDate || '—'}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Technician</span>
                  <span className="font-semibold">{selectedRecord.technicianName || '—'}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Workshop / Vendor</span>
                  <span className="font-semibold">{selectedRecord.workshopVendor || '—'}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Vendor Invoice #</span>
                  <span className="font-mono font-semibold">
                    {selectedRecord.vendorInvoiceNo || '—'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Meter Hours</span>
                  <span className="font-mono font-semibold">
                    {selectedRecord.meterHours ? `${selectedRecord.meterHours} hrs` : '—'}
                  </span>
                </div>
              </div>

              {selectedRecord.sparePartsUsed && (
                <div>
                  <div className="text-xs font-bold text-slate-700 mb-1">Spare Parts Consumed</div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    {selectedRecord.sparePartsUsed}
                  </div>
                </div>
              )}

              {selectedRecord.notes && (
                <div>
                  <div className="text-xs font-bold text-slate-700 mb-1">Workshop Notes</div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    {selectedRecord.notes}
                  </div>
                </div>
              )}
            </div>

            {canEdit && (
              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <ActionButton
                  variant="outline"
                  icon={Trash2}
                  onClick={() => handleDeleteWO(selectedRecord)}
                >
                  Delete
                </ActionButton>
                <div className="flex items-center gap-2">
                  <ActionButton
                    variant="outline"
                    icon={Pencil}
                    onClick={() => openEditModal(selectedRecord)}
                  >
                    Edit WO
                  </ActionButton>
                  {!['COMPLETED', 'CANCELLED'].includes(selectedRecord.status) && (
                    <ActionButton
                      variant="primary"
                      icon={CheckCircle2}
                      onClick={async () => {
                        await handleQuickComplete(selectedRecord);
                        setSelectedRecord(null);
                      }}
                    >
                      Mark Completed
                    </ActionButton>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CREATE WORK ORDER MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 sticky top-0">
              <h3 className="text-base font-bold text-slate-900">Create Maintenance Work Order</h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateWO} className="p-6 space-y-4">
              {createError && <FormError message={createError} />}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Asset *
                </label>
                <select
                  required
                  value={createForm.equipmentId}
                  onChange={(e) => setCreateForm({ ...createForm, equipmentId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Select Equipment --</option>
                  {equipmentList.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.code} — {eq.name} ({eq.status})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Work Order Title *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 500-Hour Engine Oil, Filter & Hydraulic Seal Service"
                  value={createForm.title}
                  onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Service Type
                  </label>
                  <select
                    value={createForm.serviceType}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        serviceType: e.target.value as MaintenanceServiceType,
                      })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {SERVICE_TYPES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={createForm.priority}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        priority: e.target.value as MaintenancePriority,
                      })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Scheduled Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={createForm.scheduledDate}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, scheduledDate: e.target.value })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Workshop / Vendor
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Zahid Tractor / Central Yard"
                    value={createForm.workshopVendor}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, workshopVendor: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Lead Technician / Inspector
                  </label>
                  <input
                    type="text"
                    value={createForm.technicianName}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, technicianName: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              {!isRateMasked && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Parts Cost (SAR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={createForm.partsCost}
                      onChange={(e) => setCreateForm({ ...createForm, partsCost: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Labor Cost (SAR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={createForm.laborCost}
                      onChange={(e) => setCreateForm({ ...createForm, laborCost: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Vendor Invoice #
                    </label>
                    <input
                      type="text"
                      value={createForm.vendorInvoiceNo}
                      onChange={(e) =>
                        setCreateForm({ ...createForm, vendorInvoiceNo: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createForm.updateEquipmentStatus}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, updateEquipmentStatus: e.target.checked })
                  }
                />
                Move asset status to <span className="font-bold">Maintenance</span> immediately (locks dispatch)
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreateModal(false)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isCreating}>
                  {isCreating ? 'Creating...' : 'Create Work Order'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT WORK ORDER MODAL */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 sticky top-0">
              <h3 className="text-base font-bold text-slate-900">
                Edit Work Order — <span className="font-mono text-brand-purple">{editingRecord.code}</span>
              </h3>
              <button
                onClick={() => setEditingRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-6 space-y-4">
              {editError && <FormError message={editError} />}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Work Order Title *
                </label>
                <input
                  type="text"
                  required
                  value={editingRecord.title}
                  onChange={(e) => setEditingRecord({ ...editingRecord, title: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={editingRecord.status}
                    onChange={(e) =>
                      setEditingRecord({
                        ...editingRecord,
                        status: e.target.value as MaintenanceStatus,
                      })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={editingRecord.priority}
                    onChange={(e) =>
                      setEditingRecord({
                        ...editingRecord,
                        priority: e.target.value as MaintenancePriority,
                      })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Scheduled Date
                  </label>
                  <input
                    type="date"
                    value={editingRecord.scheduledDate}
                    onChange={(e) =>
                      setEditingRecord({ ...editingRecord, scheduledDate: e.target.value })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Workshop / Vendor
                  </label>
                  <input
                    type="text"
                    value={editingRecord.workshopVendor}
                    onChange={(e) =>
                      setEditingRecord({ ...editingRecord, workshopVendor: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Technician
                  </label>
                  <input
                    type="text"
                    value={editingRecord.technicianName}
                    onChange={(e) =>
                      setEditingRecord({ ...editingRecord, technicianName: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              {!isRateMasked && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Parts Cost (SAR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editingRecord.partsCost}
                      onChange={(e) =>
                        setEditingRecord({ ...editingRecord, partsCost: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Labor Cost (SAR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editingRecord.laborCost}
                      onChange={(e) =>
                        setEditingRecord({ ...editingRecord, laborCost: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Vendor Invoice #
                    </label>
                    <input
                      type="text"
                      value={editingRecord.vendorInvoiceNo}
                      onChange={(e) =>
                        setEditingRecord({ ...editingRecord, vendorInvoiceNo: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Spare Parts Used
                </label>
                <input
                  type="text"
                  value={editingRecord.sparePartsUsed}
                  onChange={(e) =>
                    setEditingRecord({ ...editingRecord, sparePartsUsed: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={editingRecord.notes}
                  onChange={(e) => setEditingRecord({ ...editingRecord, notes: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setEditingRecord(null)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSavingEdit}>
                  {isSavingEdit ? 'Saving...' : 'Save Changes'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* WAVE F4: ISSUE WORKSHOP SPARE PARTS FROM WAREHOUSE INVENTORY */}
      {partIssueTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Issue Spare Part — <span className="font-mono text-brand-purple">{partIssueTarget.code}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Atomically deducts WarehouseStock &amp; posts GL (Dr 6030 / Cr 1300)
                </p>
              </div>
              <button
                onClick={() => setPartIssueTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleIssueSparePart} className="p-6 space-y-4">
              {partError && <FormError message={partError} />}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Warehouse *</label>
                <select
                  required
                  value={partForm.warehouseId}
                  onChange={(e) => setPartForm({ ...partForm, warehouseId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Select Warehouse --</option>
                  {warehouses.map((w: any) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Spare Part / Material SKU *</label>
                <select
                  required
                  value={partForm.materialId}
                  onChange={(e) => setPartForm({ ...partForm, materialId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">-- Select Material SKU --</option>
                  {materials.map((m: any) => (
                    <option key={m.id} value={m.id}>
                      {m.code} — {m.name} (On-hand: {m.quantity} {m.unit || 'PCS'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                <input
                  type="number"
                  required
                  min="0.01"
                  step="any"
                  value={partForm.quantity}
                  onChange={(e) => setPartForm({ ...partForm, quantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  placeholder="e.g. Hydraulic filter replacement"
                  value={partForm.notes}
                  onChange={(e) => setPartForm({ ...partForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setPartIssueTarget(null)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isIssuingPart}>
                  {isIssuingPart ? 'Issuing...' : 'Issue from Stock'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* WAVE F4: NEW CONFIGURABLE PM TEMPLATE MODAL */}
      {showPmPlanModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">Create Configurable PM Plan</h3>
                <p className="text-xs text-slate-500">Define hours/days service intervals per fleet class</p>
              </div>
              <button
                onClick={() => setShowPmPlanModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreatePmPlan} className="p-6 space-y-4">
              {pmPlanError && <FormError message={pmPlanError} />}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">PM Plan Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 500-Hour Hydraulic & Transmission Service"
                  value={pmPlanForm.name}
                  onChange={(e) => setPmPlanForm({ ...pmPlanForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Equipment Category *</label>
                <select
                  value={pmPlanForm.equipmentCategory}
                  onChange={(e) => setPmPlanForm({ ...pmPlanForm, equipmentCategory: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="ALL">All Equipment Classes</option>
                  <option value="Lifting & Cranes">Lifting &amp; Cranes</option>
                  <option value="Earthmoving">Earthmoving</option>
                  <option value="Transport & Haulage">Transport &amp; Haulage</option>
                  <option value="Power & Air">Power &amp; Air</option>
                  <option value="Site Support">Site Support</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Interval (Hours)</label>
                  <input
                    type="number"
                    min="0"
                    value={pmPlanForm.intervalHours}
                    onChange={(e) => setPmPlanForm({ ...pmPlanForm, intervalHours: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Interval (Days)</label>
                  <input
                    type="number"
                    min="0"
                    value={pmPlanForm.intervalDays}
                    onChange={(e) => setPmPlanForm({ ...pmPlanForm, intervalDays: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setShowPmPlanModal(false)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSavingPmPlan}>
                  {isSavingPmPlan ? 'Saving...' : 'Save PM Plan'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
      {confirmDeleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {confirmDeleteTarget.type === 'wo'
                      ? 'Confirm Work Order Deletion'
                      : 'Confirm Fuel Log Deletion'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">This action cannot be undone.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                disabled={isDeletingConfirm}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {confirmDeleteTarget.type === 'wo'
                ? `Delete maintenance work order ${confirmDeleteTarget.record.code} (${confirmDeleteTarget.record.title})?`
                : `Delete fuel log ${confirmDeleteTarget.record.code}?`}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setConfirmDeleteTarget(null)}
                disabled={isDeletingConfirm}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="button"
                variant="danger"
                icon={Trash2}
                onClick={handleConfirmDelete}
                disabled={isDeletingConfirm}
              >
                {isDeletingConfirm ? 'Deleting...' : 'Confirm Delete'}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
