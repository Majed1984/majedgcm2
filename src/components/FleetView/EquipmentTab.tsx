import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect } from 'react';
import {
  Truck,
  Search,
  Plus,
  ShieldCheck,
  Building2,
  User,
  CheckCircle2,
  Pencil,
  Trash2,
  X,
  AlertOctagon,
  Eye,
} from 'lucide-react';
import { FleetEquipment, FleetAssignment, FleetEquipmentStatus } from './types';
import { FleetAPI, formatFleetSAR, extractApiError, normalizeEquipmentCategory } from './api';
import {
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  ConfirmModal,
  FormError,
  Pagination,
} from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';
import AssetDetailDrawer from './AssetDetailDrawer';

interface EquipmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance' | 'fuel_pnl' | 'requisitions') => void;
  initialAction?: 'register' | null;
  onActionConsumed?: () => void;
}

const EQUIPMENT_TYPE_PRESETS = [
  'Mobile Crane',
  'Rough Terrain Crane',
  'Crawler Excavator',
  'Wheel Loader',
  'Bulldozer',
  'Dump Truck',
  'Flatbed Trailer',
  'Water Tanker',
  'Boom Lift / Manlift',
  'Forklift',
  'Power Generator',
  'Air Compressor',
  'Compactor / Roller',
];

const CATEGORY_FILTERS = [
  'ALL',
  'Lifting & Cranes',
  'Earthmoving',
  'Transport & Haulage',
  'Power & Air',
  'Site Support',
];

export default function EquipmentTab({
  onSelectTab,
  initialAction,
  onActionConsumed,
}: EquipmentTabProps) {
  const currentRole = sessionRoleValue();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');

  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [pageError, setPageError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Create Modal
  const [showAddForm, setShowAddForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [newEquipment, setNewEquipment] = useState<{
    name: string;
    code: string;
    category: string;
    status: FleetEquipmentStatus;
    dailyRentalRate: string;
    internalCostRate: string;
    overtimeHourlyRate: string;
    standbyDailyRate: string;
    standardShiftHours: string;
    plateNumber: string;
    chassisVin: string;
    ownershipType: 'OWNED' | 'RENTED_IN';
    vendorDailyRate: string;
    purchaseCost: string;
    usefulLifeMonths: string;
    meterHours: string;
    istimaraExpiry: string;
    fahasExpiry: string;
    tuvCertExpiry: string;
    insuranceExpiry: string;
  }>({
    name: '',
    code: '',
    category: 'Mobile Crane',
    status: 'Available',
    dailyRentalRate: '',
    internalCostRate: '',
    overtimeHourlyRate: '',
    standbyDailyRate: '',
    standardShiftHours: '8',
    plateNumber: '',
    chassisVin: '',
    ownershipType: 'OWNED',
    vendorDailyRate: '',
    purchaseCost: '',
    usefulLifeMonths: '60',
    meterHours: '0',
    istimaraExpiry: '',
    fahasExpiry: '',
    tuvCertExpiry: '',
    insuranceExpiry: '',
  });

  // Edit Modal
  const [confirmDeleteEq, setConfirmDeleteEq] = useState<FleetEquipment | null>(null);
  const [editingEquipment, setEditingEquipment] = useState<{
    id: string;
    code: string;
    name: string;
    category: string;
    status: FleetEquipmentStatus;
    dailyRentalRate: string;
    internalCostRate: string;
    overtimeHourlyRate: string;
    standbyDailyRate: string;
    standardShiftHours: string;
    plateNumber: string;
    chassisVin: string;
    ownershipType: 'OWNED' | 'RENTED_IN';
    vendorDailyRate: string;
    purchaseCost: string;
    usefulLifeMonths: string;
    meterHours: string;
    istimaraExpiry: string;
    fahasExpiry: string;
    tuvCertExpiry: string;
    insuranceExpiry: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [drawerEquipment, setDrawerEquipment] = useState<FleetEquipment | null>(null);

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, asg] = await Promise.all([FleetAPI.getEquipment(), FleetAPI.getAssignments()]);
      setEquipmentList(eq);
      setAssignments(asg);
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to load fleet equipment directory.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (initialAction === 'register' && canCreate) {
      setShowAddForm(true);
      onActionConsumed?.();
    }
  }, [initialAction, onActionConsumed, canCreate]);

  const handleSaveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!newEquipment.name.trim() || !newEquipment.category.trim()) {
      setFormError('Equipment name and type are required.');
      return;
    }

    const rateVal = newEquipment.dailyRentalRate === '' ? 0 : Number(newEquipment.dailyRentalRate);
    if (Number.isNaN(rateVal) || rateVal < 0) {
      setFormError('Daily rate must be a valid non-negative SAR amount.');
      return;
    }

    setIsSubmitting(true);
    try {
      const internalVal = newEquipment.internalCostRate === '' ? 0 : Number(newEquipment.internalCostRate);
      const item: FleetEquipment = {
        id: '',
        name: newEquipment.name.trim(),
        code: newEquipment.code.trim().toUpperCase(),
        category: newEquipment.category.trim(),
        status: newEquipment.status,
        dailyCostRate: internalVal > 0 ? internalVal : rateVal,
        dailyRentalRate: rateVal,
        internalCostRate: internalVal,
        overtimeHourlyRate: Number(newEquipment.overtimeHourlyRate) || 0,
        standbyDailyRate: Number(newEquipment.standbyDailyRate) || 0,
        standardShiftHours: Number(newEquipment.standardShiftHours) || 8,
        plateNumber: newEquipment.plateNumber.trim() || null,
        chassisVin: newEquipment.chassisVin.trim() || null,
        ownershipType: newEquipment.ownershipType,
        vendorDailyRate: Number(newEquipment.vendorDailyRate) || 0,
        purchaseCost: Number(newEquipment.purchaseCost) || 0,
        usefulLifeMonths: Number(newEquipment.usefulLifeMonths) || 60,
        meterHours: Number(newEquipment.meterHours) || 0,
        istimaraExpiry: newEquipment.istimaraExpiry || null,
        fahasExpiry: newEquipment.fahasExpiry || null,
        tuvCertExpiry: newEquipment.tuvCertExpiry || null,
        insuranceExpiry: newEquipment.insuranceExpiry || null,
      };
      await FleetAPI.addEquipment(item);
      await loadData();
      setShowAddForm(false);
      setNewEquipment({
        name: '',
        code: '',
        category: 'Mobile Crane',
        status: 'Available',
        dailyRentalRate: '',
        internalCostRate: '',
        overtimeHourlyRate: '',
        standbyDailyRate: '',
        standardShiftHours: '8',
        plateNumber: '',
        chassisVin: '',
        ownershipType: 'OWNED',
        vendorDailyRate: '',
        purchaseCost: '',
        usefulLifeMonths: '60',
        meterHours: '0',
        istimaraExpiry: '',
        fahasExpiry: '',
        tuvCertExpiry: '',
        insuranceExpiry: '',
      });
    } catch (err) {
      setFormError(extractApiError(err, 'Failed to register equipment asset.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEditModal = (eq: FleetEquipment) => {
    setEditError(null);
    const numStr = (v: any) => (v === 'Restricted' || isRateMasked || v === undefined || v === null ? '' : String(v));
    setEditingEquipment({
      id: eq.id,
      code: eq.code,
      name: eq.name,
      category: eq.category,
      status: eq.status,
      dailyRentalRate: numStr(eq.dailyRentalRate ?? 0),
      internalCostRate: numStr(eq.internalCostRate ?? 0),
      overtimeHourlyRate: numStr(eq.overtimeHourlyRate ?? 0),
      standbyDailyRate: numStr(eq.standbyDailyRate ?? 0),
      standardShiftHours: String(eq.standardShiftHours ?? 8),
      plateNumber: eq.plateNumber || '',
      chassisVin: eq.chassisVin || '',
      ownershipType: eq.ownershipType === 'RENTED_IN' ? 'RENTED_IN' : 'OWNED',
      vendorDailyRate: numStr(eq.vendorDailyRate ?? 0),
      purchaseCost: numStr(eq.purchaseCost ?? 0),
      usefulLifeMonths: String(eq.usefulLifeMonths ?? 60),
      meterHours: String(eq.meterHours ?? 0),
      istimaraExpiry: eq.istimaraExpiry || '',
      fahasExpiry: eq.fahasExpiry || '',
      tuvCertExpiry: eq.tuvCertExpiry || '',
      insuranceExpiry: eq.insuranceExpiry || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEquipment) return;
    setEditError(null);

    if (!editingEquipment.name.trim() || !editingEquipment.category.trim()) {
      setEditError('Equipment name and type are required.');
      return;
    }

    setIsSavingEdit(true);
    try {
      const payload: Partial<FleetEquipment> & { id: string } = {
        id: editingEquipment.id,
        name: editingEquipment.name.trim(),
        category: editingEquipment.category.trim(),
        status: editingEquipment.status,
        standardShiftHours: Number(editingEquipment.standardShiftHours) || 8,
        plateNumber: editingEquipment.plateNumber.trim() || null,
        chassisVin: editingEquipment.chassisVin.trim() || null,
        ownershipType: editingEquipment.ownershipType,
        usefulLifeMonths: Number(editingEquipment.usefulLifeMonths) || 60,
        meterHours: Number(editingEquipment.meterHours) || 0,
        istimaraExpiry: editingEquipment.istimaraExpiry || null,
        fahasExpiry: editingEquipment.fahasExpiry || null,
        tuvCertExpiry: editingEquipment.tuvCertExpiry || null,
        insuranceExpiry: editingEquipment.insuranceExpiry || null,
      };
      if (!isRateMasked) {
        if (editingEquipment.dailyRentalRate !== '') {
          const rate = Number(editingEquipment.dailyRentalRate);
          if (Number.isNaN(rate) || rate < 0) {
            setEditError('Daily rate must be a non-negative number.');
            setIsSavingEdit(false);
            return;
          }
          payload.dailyRentalRate = rate;
        }
        if (editingEquipment.internalCostRate !== '') payload.internalCostRate = Number(editingEquipment.internalCostRate) || 0;
        if (editingEquipment.overtimeHourlyRate !== '') payload.overtimeHourlyRate = Number(editingEquipment.overtimeHourlyRate) || 0;
        if (editingEquipment.standbyDailyRate !== '') payload.standbyDailyRate = Number(editingEquipment.standbyDailyRate) || 0;
        if (editingEquipment.vendorDailyRate !== '') payload.vendorDailyRate = Number(editingEquipment.vendorDailyRate) || 0;
        if (editingEquipment.purchaseCost !== '') payload.purchaseCost = Number(editingEquipment.purchaseCost) || 0;
      }
      await FleetAPI.updateEquipment(payload);
      await loadData();
      setEditingEquipment(null);
    } catch (err) {
      setEditError(extractApiError(err, 'Failed to update equipment asset.'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteEquipment = (eq: FleetEquipment) => {
    setConfirmDeleteEq(eq);
  };

  const executeDeleteEquipment = async () => {
    const eq = confirmDeleteEq;
    if (!eq) return;
    setConfirmDeleteEq(null);
    setPageError(null);
    try {
      await FleetAPI.deleteEquipment(eq.id);
      await loadData();
    } catch (err) {
      setPageError(extractApiError(err, 'Unable to delete equipment asset.'));
    }
  };

  const getActiveAssignment = (equipmentId: string) =>
    assignments.find((a) => a.equipmentId === equipmentId && a.status === 'Active');

  const filteredList = equipmentList.filter((item) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      item.name.toLowerCase().includes(q) ||
      item.code.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q);
    const normCat = item.normalizedCategory || normalizeEquipmentCategory(item.category);
    const matchesCategory = categoryFilter === 'ALL' || normCat === categoryFilter;
    const matchesStatus = statusFilter === 'ALL' || item.status === statusFilter;
    return matchesSearch && matchesCategory && matchesStatus;
  });

  const totalPages = Math.max(1, Math.ceil(filteredList.length / pageSize));
  const paginatedList = filteredList.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const availableCount = equipmentList.filter((e) => e.status === 'Available').length;
  const assignedCount = equipmentList.filter((e) => e.status === 'Assigned').length;
  const maintenanceCount = equipmentList.filter((e) => e.status === 'Maintenance').length;
  const outOfServiceCount = equipmentList.filter((e) => e.status === 'Out of Service').length;

  return (
    <div className="space-y-6 animate-fade-in">
      {pageError && <FormError message={pageError} />}

      {/* SUMMARY KPI CARDS */}
      <SummaryCardGrid>
        <SummaryCard
          title="Registered Assets"
          value={equipmentList.length}
          icon={Truck}
          color="purple"
        />
        <SummaryCard
          title="Active on Site / Rental"
          value={assignedCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="In Workshop Maintenance"
          value={maintenanceCount}
          icon={ShieldCheck}
          color="amber"
        />
        <SummaryCard
          title="Out of Service"
          value={outOfServiceCount}
          icon={AlertOctagon}
          color="slate"
        />
      </SummaryCardGrid>

      {/* FILTER BAR & REGISTER ACTION */}
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by asset code, equipment name, or type..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-xl bg-white text-slate-700"
            >
              <option value="ALL">All Statuses</option>
              <option value="Available">Available</option>
              <option value="Assigned">Assigned</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Out of Service">Out of Service</option>
            </select>

            {canCreate && (
              <ActionButton
                variant="primary"
                icon={Plus}
                onClick={() => {
                  setFormError(null);
                  setShowAddForm(true);
                }}
              >
                Register Equipment
              </ActionButton>
            )}
          </div>
        </div>

        {/* Smart Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat}
              onClick={() => {
                setCategoryFilter(cat);
                setCurrentPage(1);
              }}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-brand-purple text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat === 'ALL' ? 'All Classes' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* EQUIPMENT DIRECTORY TABLE */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="py-3.5 px-4">Asset Code &amp; Name</th>
                <th className="py-3.5 px-4">Type &amp; Class</th>
                <th className="py-3.5 px-4">Current Deployment</th>
                <th className="py-3.5 px-4 text-right">Standard Daily Rate</th>
                <th className="py-3.5 px-4">Status</th>
                {canEdit && <th className="py-3.5 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={canEdit ? 6 : 5} className="py-12 text-center text-slate-400">
                    Loading fleet registry...
                  </td>
                </tr>
              ) : paginatedList.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 6 : 5} className="py-12 text-center text-slate-400">
                    No equipment assets match your current filters.
                  </td>
                </tr>
              ) : (
                paginatedList.map((eq) => {
                  const activeAssig = getActiveAssignment(eq.id);
                  const normClass = eq.normalizedCategory || normalizeEquipmentCategory(eq.category);
                  return (
                    <tr
                      key={eq.id}
                      onClick={() => setDrawerEquipment(eq)}
                      className="hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{eq.name}</span>
                          <Eye size={13} className="text-brand-purple/70 shrink-0" />
                        </div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5">{eq.code}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-semibold text-slate-800">{eq.category}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{normClass}</span>
                          {eq.plateNumber && (
                            <span className="font-mono text-[11px] px-1.5 py-0.2 bg-slate-100 text-slate-700 rounded border border-slate-200">
                              {eq.plateNumber}
                            </span>
                          )}
                          {eq.ownershipType === 'RENTED_IN' && (
                            <span className="text-[11px] font-bold px-1.5 py-0.2 bg-amber-50 text-amber-800 rounded border border-amber-200">
                              Hired-In
                            </span>
                          )}
                          {Number(eq.meterHours || 0) > 0 && (
                            <span className="font-mono text-[11px] text-slate-500">
                              {Number(eq.meterHours).toLocaleString()}h
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {activeAssig ? (
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-6 h-6 rounded-md flex items-center justify-center ${
                                activeAssig.assignmentType === 'Project'
                                  ? 'bg-indigo-50 text-indigo-600'
                                  : 'bg-emerald-50 text-emerald-600'
                              }`}
                            >
                              {activeAssig.assignmentType === 'Project' ? (
                                <Building2 size={13} />
                              ) : (
                                <User size={13} />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-800 truncate max-w-[200px]">
                                {activeAssig.assignmentType === 'Project'
                                  ? activeAssig.projectName || 'Internal Project'
                                  : activeAssig.clientName || 'External Client Rental'}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {activeAssig.assignmentType} • Since {activeAssig.startDate}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic">In Central Yard</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-800">
                        <div>
                          {formatFleetSAR(eq.dailyRentalRate, isRateMasked)}
                          {!isRateMasked && eq.dailyRentalRate !== 'Restricted' && (
                            <span className="text-[11px] font-sans text-slate-400"> /day</span>
                          )}
                        </div>
                        {!isRateMasked && typeof eq.internalCostRate === 'number' && eq.internalCostRate > 0 && (
                          <div className="text-[11px] font-mono text-slate-500 font-normal">
                            Int: {formatFleetSAR(eq.internalCostRate, false)} /day
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            status={eq.status}
                            variant={
                              eq.status === 'Available'
                                ? 'success'
                                : eq.status === 'Assigned'
                                  ? 'info'
                                  : eq.status === 'Out of Service'
                                    ? 'error'
                                    : 'warning'
                            }
                          />
                          {eq.complianceStatus === 'NON_COMPLIANT' && (
                            <span
                              title={(eq.complianceBlockingReasons || []).join(' | ')}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200"
                            >
                              KSA Blocked
                            </span>
                          )}
                          {eq.complianceStatus === 'EXPIRING_SOON' && (
                            <span
                              title={(eq.complianceWarnings || []).join(' | ')}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200"
                            >
                              Cert Expiring
                            </span>
                          )}
                        </div>
                      </td>
                      {canEdit && (
                        <td className="py-3.5 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => setDrawerEquipment(eq)}
                              title="Open Asset 360° Profile"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-purple hover:bg-slate-100 cursor-pointer"
                            >
                              <Eye size={15} />
                            </button>
                            {eq.status === 'Available' && (
                              <button
                                onClick={() => onSelectTab?.('assignments')}
                                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                              >
                                Mobilize
                              </button>
                            )}
                            <button
                              onClick={() => openEditModal(eq)}
                              title="Edit Equipment Asset"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-purple hover:bg-slate-100 cursor-pointer"
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              onClick={() => handleDeleteEquipment(eq)}
                              title="Delete Equipment Asset"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 size={15} />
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

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={filteredList.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
        />
      </div>

      {/* REGISTER NEW EQUIPMENT MODAL */}
      {showAddForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Register Heavy Equipment Asset</h3>
                <p className="text-xs text-slate-500">Add a machine or vehicle to the fleet registry</p>
              </div>
              <button
                onClick={() => setShowAddForm(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEquipment} className="p-6 space-y-4 overflow-y-auto">
              {formError && <FormError message={formError} />}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Asset Tag / Code (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Auto-generated if blank (e.g. CRN-050-01)"
                    value={newEquipment.code}
                    onChange={(e) => setNewEquipment({ ...newEquipment, code: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Equipment Type *
                  </label>
                  <input
                    list="equipment-type-presets"
                    required
                    value={newEquipment.category}
                    onChange={(e) => setNewEquipment({ ...newEquipment, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                  <datalist id="equipment-type-presets">
                    {EQUIPMENT_TYPE_PRESETS.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Name / Model *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Tadano GR-500EX 50-Ton Rough Terrain Crane"
                  value={newEquipment.name}
                  onChange={(e) => setNewEquipment({ ...newEquipment, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {!isRateMasked && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Commercial Rental Rate (SAR/Day)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="e.g. 2500"
                      value={newEquipment.dailyRentalRate}
                      onChange={(e) =>
                        setNewEquipment({ ...newEquipment, dailyRentalRate: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Initial Operational Status
                  </label>
                  <select
                    value={newEquipment.status}
                    onChange={(e) =>
                      setNewEquipment({
                        ...newEquipment,
                        status: e.target.value as FleetEquipmentStatus,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="Available">Available (Yard Ready)</option>
                    <option value="Maintenance">Maintenance (Workshop)</option>
                    <option value="Out of Service">Out of Service</option>
                  </select>
                </div>
              </div>

              {!isRateMasked && (
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-brand-purple">
                    Dual-Rate Card &amp; CapEx / Hire-In Economics
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Internal Cost /Day</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="e.g. 1600"
                        value={newEquipment.internalCostRate}
                        onChange={(e) => setNewEquipment({ ...newEquipment, internalCostRate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">OT Rate /Hr</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="1.5x default"
                        value={newEquipment.overtimeHourlyRate}
                        onChange={(e) => setNewEquipment({ ...newEquipment, overtimeHourlyRate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Standby /Day</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="50% default"
                        value={newEquipment.standbyDailyRate}
                        onChange={(e) => setNewEquipment({ ...newEquipment, standbyDailyRate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Shift Hrs</label>
                      <input
                        type="number"
                        min="1"
                        max="24"
                        step="0.5"
                        value={newEquipment.standardShiftHours}
                        onChange={(e) => setNewEquipment({ ...newEquipment, standardShiftHours: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {newEquipment.ownershipType === 'OWNED' ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Purchase Cost (SAR)</label>
                          <input
                            type="number"
                            min="0"
                            step="100"
                            placeholder="CapEx for depreciation"
                            value={newEquipment.purchaseCost}
                            onChange={(e) => setNewEquipment({ ...newEquipment, purchaseCost: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Useful Life (Months)</label>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={newEquipment.usefulLifeMonths}
                            onChange={(e) => setNewEquipment({ ...newEquipment, usefulLifeMonths: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">3rd-Party Vendor Hire-In Rate (SAR/Day)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Supplier daily rental cost"
                          value={newEquipment.vendorDailyRate}
                          onChange={(e) => setNewEquipment({ ...newEquipment, vendorDailyRate: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* KSA Compliance & Identification */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-brand-purple">
                  KSA Compliance, Plate &amp; Expiry Tracking
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Plate Number</label>
                    <input
                      type="text"
                      placeholder="e.g. KSA-4821"
                      value={newEquipment.plateNumber}
                      onChange={(e) => setNewEquipment({ ...newEquipment, plateNumber: e.target.value })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Ownership</label>
                    <select
                      value={newEquipment.ownershipType}
                      onChange={(e) => setNewEquipment({ ...newEquipment, ownershipType: e.target.value as 'OWNED' | 'RENTED_IN' })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="OWNED">Company Owned</option>
                      <option value="RENTED_IN">Rented-In (3rd Party)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Meter Hours</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={newEquipment.meterHours}
                      onChange={(e) => setNewEquipment({ ...newEquipment, meterHours: e.target.value })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Istimara Expiry</label>
                    <input
                      type="date"
                      value={newEquipment.istimaraExpiry}
                      onChange={(e) => setNewEquipment({ ...newEquipment, istimaraExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Fahas (MVPI) Expiry</label>
                    <input
                      type="date"
                      value={newEquipment.fahasExpiry}
                      onChange={(e) => setNewEquipment({ ...newEquipment, fahasExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">TUV / Aramco Cert Expiry</label>
                    <input
                      type="date"
                      value={newEquipment.tuvCertExpiry}
                      onChange={(e) => setNewEquipment({ ...newEquipment, tuvCertExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Insurance Expiry</label>
                    <input
                      type="date"
                      value={newEquipment.insuranceExpiry}
                      onChange={(e) => setNewEquipment({ ...newEquipment, insuranceExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton type="button" variant="outline" onClick={() => setShowAddForm(false)}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Saving...' : 'Save Asset'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT EQUIPMENT MODAL */}
      {editingEquipment && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-brand-border w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Edit Asset — <span className="font-mono text-brand-purple">{editingEquipment.code}</span>
                </h3>
                <p className="text-xs text-slate-500">Update equipment details, dual rates, or operational status</p>
              </div>
              <button
                onClick={() => setEditingEquipment(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-6 space-y-4 overflow-y-auto">
              {editError && <FormError message={editError} />}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Equipment Name *
                </label>
                <input
                  type="text"
                  required
                  value={editingEquipment.name}
                  onChange={(e) =>
                    setEditingEquipment({ ...editingEquipment, name: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Equipment Type *
                  </label>
                  <input
                    list="equipment-type-presets"
                    required
                    value={editingEquipment.category}
                    onChange={(e) =>
                      setEditingEquipment({ ...editingEquipment, category: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={editingEquipment.status}
                    onChange={(e) =>
                      setEditingEquipment({
                        ...editingEquipment,
                        status: e.target.value as FleetEquipmentStatus,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="Available">Available</option>
                    <option value="Assigned">Assigned</option>
                    <option value="Maintenance">Maintenance</option>
                    <option value="Out of Service">Out of Service</option>
                  </select>
                </div>
              </div>

              {!isRateMasked && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Commercial /Day</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editingEquipment.dailyRentalRate}
                        onChange={(e) =>
                          setEditingEquipment({ ...editingEquipment, dailyRentalRate: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Internal Cost /Day</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editingEquipment.internalCostRate}
                        onChange={(e) =>
                          setEditingEquipment({ ...editingEquipment, internalCostRate: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">OT Rate /Hr</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editingEquipment.overtimeHourlyRate}
                        onChange={(e) =>
                          setEditingEquipment({ ...editingEquipment, overtimeHourlyRate: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Standby /Day</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editingEquipment.standbyDailyRate}
                        onChange={(e) =>
                          setEditingEquipment({ ...editingEquipment, standbyDailyRate: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Shift Hours</label>
                      <input
                        type="number"
                        min="1"
                        max="24"
                        step="0.5"
                        value={editingEquipment.standardShiftHours}
                        onChange={(e) =>
                          setEditingEquipment({ ...editingEquipment, standardShiftHours: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    {editingEquipment.ownershipType === 'OWNED' ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Purchase Cost (SAR)</label>
                          <input
                            type="number"
                            min="0"
                            step="100"
                            value={editingEquipment.purchaseCost}
                            onChange={(e) =>
                              setEditingEquipment({ ...editingEquipment, purchaseCost: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Useful Life (Mos)</label>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={editingEquipment.usefulLifeMonths}
                            onChange={(e) =>
                              setEditingEquipment({ ...editingEquipment, usefulLifeMonths: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Vendor Hire-In Rate (SAR/Day)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editingEquipment.vendorDailyRate}
                          onChange={(e) =>
                            setEditingEquipment({ ...editingEquipment, vendorDailyRate: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* KSA Compliance & Identification */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-brand-purple">
                  KSA Compliance, Plate &amp; Expiry Tracking
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Plate Number</label>
                    <input
                      type="text"
                      value={editingEquipment.plateNumber}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, plateNumber: e.target.value })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Ownership</label>
                    <select
                      value={editingEquipment.ownershipType}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, ownershipType: e.target.value as 'OWNED' | 'RENTED_IN' })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="OWNED">Company Owned</option>
                      <option value="RENTED_IN">Rented-In (3rd Party)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Meter Hours</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editingEquipment.meterHours}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, meterHours: e.target.value })}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Istimara Expiry</label>
                    <input
                      type="date"
                      value={editingEquipment.istimaraExpiry}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, istimaraExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Fahas (MVPI) Expiry</label>
                    <input
                      type="date"
                      value={editingEquipment.fahasExpiry}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, fahasExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">TUV / Aramco Cert Expiry</label>
                    <input
                      type="date"
                      value={editingEquipment.tuvCertExpiry}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, tuvCertExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Insurance Expiry</label>
                    <input
                      type="date"
                      value={editingEquipment.insuranceExpiry}
                      onChange={(e) => setEditingEquipment({ ...editingEquipment, insuranceExpiry: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() => setEditingEquipment(null)}
                >
                  Cancel
                </ActionButton>
                <ActionButton type="submit" variant="primary" disabled={isSavingEdit}>
                  {isSavingEdit ? 'Updating...' : 'Save Changes'}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      <AssetDetailDrawer
        equipment={drawerEquipment}
        isRateMasked={isRateMasked}
        onClose={() => setDrawerEquipment(null)}
        onEdit={
          canEdit
            ? (eq) => {
                setDrawerEquipment(null);
                openEditModal(eq);
              }
            : undefined
        }
      />
      <ConfirmModal
        open={Boolean(confirmDeleteEq)}
        onClose={() => setConfirmDeleteEq(null)}
        onConfirm={executeDeleteEquipment}
        title="Delete Equipment Asset"
        message={confirmDeleteEq ? `Delete asset ${confirmDeleteEq.code} (${confirmDeleteEq.name})? Assets with active deployments or billed usage cannot be deleted—mark them Out of Service instead.` : ""}
        confirmLabel="Delete Asset"
      />
    </div>
  );
}
