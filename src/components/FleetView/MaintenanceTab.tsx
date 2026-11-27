import React, { useState, useEffect } from 'react';
import { 
  Wrench, ShieldCheck, AlertTriangle, AlertCircle, Plus, Search, Filter, 
  Calendar, CheckCircle2, Clock, RotateCcw, Truck, DollarSign, FileText, 
  User, Building2, Tag, ChevronRight, X, Sparkles, Layers, Eye, CheckCircle,
  ExternalLink, BarChart3, AlertOctagon, RefreshCw
} from 'lucide-react';
import { 
  FleetEquipment, FleetMaintenanceRecord, PMScheduleItem, MaintenanceStats,
  MaintenanceServiceType, MaintenancePriority, MaintenanceStatus 
} from './types';
import { FleetAPI } from './api';
import { FormError } from '../SharedComponents';

interface MaintenanceTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
}

const SERVICE_TYPE_LABELS: Record<MaintenanceServiceType, { label: string; badge: string }> = {
  PREVENTATIVE: { label: 'Preventative (PM)', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  BREAKDOWN: { label: 'Breakdown / Repair', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  INSPECTION_SAFETY: { label: 'TUV / Safety Cert', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  OIL_SERVICE: { label: 'Oil & Filter Lube', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  TIRE_TRACK: { label: 'Tires & Undercarriage', badge: 'bg-slate-100 text-slate-700 border-slate-300' },
  HYDRAULIC: { label: 'Hydraulics & Seals', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  GENERAL_OVERHAUL: { label: 'General Overhaul', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
};

const PRIORITY_BADGES: Record<MaintenancePriority, string> = {
  CRITICAL: 'bg-red-600 text-white font-bold',
  HIGH: 'bg-orange-500 text-white font-bold',
  MEDIUM: 'bg-amber-100 text-amber-800 font-semibold border border-amber-200',
  LOW: 'bg-slate-100 text-slate-700 font-medium border border-slate-200'
};

const STATUS_BADGES: Record<MaintenanceStatus, { label: string; badge: string }> = {
  SCHEDULED: { label: 'Scheduled', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  IN_PROGRESS: { label: 'In Progress', badge: 'bg-amber-50 text-amber-700 border-amber-300 animate-pulse' },
  WAITING_PARTS: { label: 'Waiting Parts', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  COMPLETED: { label: 'Completed', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  CANCELLED: { label: 'Cancelled', badge: 'bg-slate-100 text-slate-500 border-slate-200' }
};

export default function MaintenanceTab({ onSelectTab }: MaintenanceTabProps) {
  const [activeSubView, setActiveSubView] = useState<'work_orders' | 'pm_schedules' | 'equipment_cost'>('work_orders');
  const [records, setRecords] = useState<FleetMaintenanceRecord[]>([]);
  const [schedules, setSchedules] = useState<PMScheduleItem[]>([]);
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [stats, setStats] = useState<MaintenanceStats>({
    activeWorkOrders: 0,
    inWorkshopCount: 0,
    overduePMSchedules: 0,
    totalMaintenanceSpend: 0,
    criticalBreakdowns: 0,
    completedThisMonth: 0
  });
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [serviceTypeFilter, setServiceTypeFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [selectedEquipmentFilter, setSelectedEquipmentFilter] = useState<string>('ALL');

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<FleetMaintenanceRecord | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Form State
  const [formData, setFormData] = useState({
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
    partsCost: '',
    laborCost: '',
    sparePartsUsed: '',
    notes: '',
    vendorInvoiceNo: '',
    updateEquipmentStatus: true
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [eq, recs, st, sch] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getMaintenanceRecords(),
        FleetAPI.getMaintenanceStats(),
        FleetAPI.getPMSchedules()
      ]);
      setEquipmentList(eq);
      setRecords(recs);
      setStats(st);
      setSchedules(sch);
    } catch (err) {
      console.error('Failed to load maintenance data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleOpenCreateModal = (prefill?: Partial<typeof formData>) => {
    setFormData({
      equipmentId: prefill?.equipmentId || (equipmentList[0]?.id || ''),
      serviceType: prefill?.serviceType || 'PREVENTATIVE',
      priority: prefill?.priority || 'MEDIUM',
      status: prefill?.status || 'SCHEDULED',
      title: prefill?.title || '',
      description: prefill?.description || '',
      scheduledDate: prefill?.scheduledDate || new Date().toISOString().split('T')[0],
      meterHours: prefill?.meterHours || '',
      technicianName: prefill?.technicianName || '',
      workshopVendor: prefill?.workshopVendor || '',
      partsCost: prefill?.partsCost || '',
      laborCost: prefill?.laborCost || '',
      sparePartsUsed: prefill?.sparePartsUsed || '',
      notes: prefill?.notes || '',
      vendorInvoiceNo: prefill?.vendorInvoiceNo || '',
      updateEquipmentStatus: prefill?.updateEquipmentStatus ?? true
    });
    setFormError(null);
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!formData.equipmentId || !formData.title || !formData.scheduledDate) {
      setFormError('Please fill in required fields (Equipment, Title, and Scheduled Date).');
      return;
    }

    try {
      await FleetAPI.createMaintenanceRecord({
        equipmentId: formData.equipmentId,
        serviceType: formData.serviceType,
        priority: formData.priority,
        status: formData.status,
        title: formData.title,
        description: formData.description,
        scheduledDate: formData.scheduledDate,
        meterHours: formData.meterHours ? parseFloat(formData.meterHours) : null,
        technicianName: formData.technicianName || null,
        workshopVendor: formData.workshopVendor || null,
        partsCost: parseFloat(formData.partsCost) || 0,
        laborCost: parseFloat(formData.laborCost) || 0,
        sparePartsUsed: formData.sparePartsUsed || null,
        notes: formData.notes || null,
        vendorInvoiceNo: formData.vendorInvoiceNo || null,
        updateEquipmentStatus: formData.updateEquipmentStatus
      });
      setShowCreateModal(false);
      loadData();
    } catch (err: any) {
      console.error('Failed to create maintenance work order', err);
      setFormError(err?.message || 'Failed to save maintenance work order.');
    }
  };

  const handleUpdateRecordStatus = async (record: FleetMaintenanceRecord, newStatus: MaintenanceStatus) => {
    setDetailError(null);
    try {
      await FleetAPI.updateMaintenanceRecord(record.id, {
        status: newStatus,
        completedDate: newStatus === 'COMPLETED' ? new Date().toISOString().split('T')[0] : record.completedDate
      });
      if (selectedRecord && selectedRecord.id === record.id) {
        setSelectedRecord({
          ...selectedRecord,
          status: newStatus,
          completedDate: newStatus === 'COMPLETED' ? new Date().toISOString().split('T')[0] : record.completedDate
        });
      }
      loadData();
    } catch (err: any) {
      console.error('Failed to update status', err);
      setDetailError(err?.message || 'Failed to update work order status.');
    }
  };

  const handleSaveDetailsEdit = async (updates: Partial<FleetMaintenanceRecord>) => {
    if (!selectedRecord) return;
    setDetailError(null);
    try {
      const updated = await FleetAPI.updateMaintenanceRecord(selectedRecord.id, updates);
      setSelectedRecord(updated);
      loadData();
    } catch (err: any) {
      console.error('Failed to update record details', err);
      setDetailError(err?.message || 'Failed to save updates.');
    }
  };

  // Filtered records
  const filteredRecords = records.filter(r => {
    const matchesSearch = 
      r.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.equipmentName && r.equipmentName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (r.equipmentCode && r.equipmentCode.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (r.technicianName && r.technicianName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (r.workshopVendor && r.workshopVendor.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesStatus = statusFilter === 'ALL' || r.status === statusFilter;
    const matchesServiceType = serviceTypeFilter === 'ALL' || r.serviceType === serviceTypeFilter;
    const matchesPriority = priorityFilter === 'ALL' || r.priority === priorityFilter;
    const matchesEquipment = selectedEquipmentFilter === 'ALL' || r.equipmentId === selectedEquipmentFilter;

    return matchesSearch && matchesStatus && matchesServiceType && matchesPriority && matchesEquipment;
  });

  // Calculate equipment maintenance cost summary
  const equipmentCostSummary = equipmentList.map(eq => {
    const eqRecords = records.filter(r => r.equipmentId === eq.id);
    const totalCost = eqRecords.reduce((sum, r) => sum + r.totalCost, 0);
    const activeCount = eqRecords.filter(r => r.status !== 'COMPLETED' && r.status !== 'CANCELLED').length;
    const completedCount = eqRecords.filter(r => r.status === 'COMPLETED').length;
    return {
      equipment: eq,
      recordsCount: eqRecords.length,
      activeCount,
      completedCount,
      totalCost
    };
  }).sort((a, b) => b.totalCost - a.totalCost);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* MAINTENANCE HERO BANNER */}
      <div className="bg-gradient-to-r from-slate-900 via-purple-950 to-slate-900 rounded-2xl p-6 text-white shadow-md relative overflow-hidden border border-slate-800">
        <div className="absolute right-0 top-0 w-96 h-96 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/30 mb-2">
              <Wrench size={12} className="text-purple-400" />
              Heavy Machinery Maintenance & Workshop Management
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">Fleet Maintenance, Repairs & Certifications</h2>
            <p className="text-sm text-slate-300 mt-1 max-w-2xl">
              Manage work orders, preventative service intervals, certified TUV/Aramco safety inspections, and spare parts expenditure across all heavy machinery.
            </p>
          </div>
          
          <div className="flex items-center gap-3">
            <button
              onClick={() => handleOpenCreateModal()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-brand-purple hover:bg-brand-purple-hover text-white rounded-xl text-xs font-bold shadow-md transition-all shrink-0"
            >
              <Plus size={16} />
              New Work Order
            </button>
            <button
              onClick={loadData}
              title="Refresh Data"
              className="p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl border border-white/10 transition-colors shrink-0"
            >
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
      </div>

      {/* KPI METRIC CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Active Work Orders */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500">Active Work Orders</span>
            <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
              {stats.activeWorkOrders}
            </div>
            <div className="text-[11px] text-amber-600 font-semibold mt-0.5 flex items-center gap-1">
              <Clock size={11} /> {stats.criticalBreakdowns} Critical repairs
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
            <Wrench size={22} />
          </div>
        </div>

        {/* Machinery in Workshop */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500">Workshop Grounded</span>
            <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
              {stats.inWorkshopCount} <span className="text-xs font-normal text-slate-400">Assets</span>
            </div>
            <div className="text-[11px] text-rose-600 font-medium mt-0.5">
              Status set to 'Maintenance'
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
            <AlertOctagon size={22} />
          </div>
        </div>

        {/* Overdue PM & Certifications */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500">Overdue PM & Certs</span>
            <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
              {stats.overduePMSchedules}
            </div>
            <div className="text-[11px] text-purple-600 font-medium mt-0.5">
              Requires immediate service
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-center text-purple-600">
            <ShieldCheck size={22} />
          </div>
        </div>

        {/* Total Maintenance Expenditure */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-slate-500">Total Maintenance Spend</span>
            <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
              SAR {Number(stats.totalMaintenanceSpend || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="text-[11px] text-emerald-600 font-medium mt-0.5">
              {stats.completedThisMonth} jobs completed MTD
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
            <DollarSign size={22} />
          </div>
        </div>
      </div>

      {/* SUB-VIEW NAVIGATION TABS */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveSubView('work_orders')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
            activeSubView === 'work_orders'
              ? 'bg-brand-purple text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Wrench size={14} />
          Maintenance Work Orders ({records.length})
        </button>

        <button
          onClick={() => setActiveSubView('pm_schedules')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
            activeSubView === 'pm_schedules'
              ? 'bg-brand-purple text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ShieldCheck size={14} />
          PM Schedules & Safety Certifications ({schedules.length})
        </button>

        <button
          onClick={() => setActiveSubView('equipment_cost')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
            activeSubView === 'equipment_cost'
              ? 'bg-brand-purple text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <BarChart3 size={14} />
          Fleet Maintenance Cost Summary
        </button>
      </div>

      {/* SUB-VIEW 1: WORK ORDERS */}
      {activeSubView === 'work_orders' && (
        <div className="space-y-4">
          {/* SEARCH & FILTER CONTROLS */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
              <input
                type="text"
                placeholder="Search by work order #, machinery name, code, technician, or vendor..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="ALL">All Statuses</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="WAITING_PARTS">Waiting Parts</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              {/* Service Type Filter */}
              <select
                value={serviceTypeFilter}
                onChange={e => setServiceTypeFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="ALL">All Service Types</option>
                <option value="PREVENTATIVE">Preventative (PM)</option>
                <option value="BREAKDOWN">Breakdown / Repair</option>
                <option value="INSPECTION_SAFETY">TUV / Safety Cert</option>
                <option value="OIL_SERVICE">Oil & Filter Lube</option>
                <option value="TIRE_TRACK">Tires & Tracks</option>
                <option value="HYDRAULIC">Hydraulics & Seals</option>
                <option value="GENERAL_OVERHAUL">General Overhaul</option>
              </select>

              {/* Priority Filter */}
              <select
                value={priorityFilter}
                onChange={e => setPriorityFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>

              {/* Equipment Filter */}
              <select
                value={selectedEquipmentFilter}
                onChange={e => setSelectedEquipmentFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-brand-purple max-w-[200px]"
              >
                <option value="ALL">All Equipment</option>
                {equipmentList.map(eq => (
                  <option key={eq.id} value={eq.id}>
                    {eq.code} - {eq.name.slice(0, 25)}...
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* WORK ORDERS LIST / TABLE */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {filteredRecords.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <Wrench size={36} className="mx-auto mb-2 opacity-40 text-slate-500" />
                <p className="text-sm font-semibold text-slate-600">No maintenance work orders found</p>
                <p className="text-xs text-slate-400 mt-1">Try adjusting your search criteria or create a new work order.</p>
                <button
                  onClick={() => handleOpenCreateModal()}
                  className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 bg-brand-purple text-white text-xs font-bold rounded-lg shadow-xs"
                >
                  <Plus size={14} /> Create Work Order
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredRecords.map(record => {
                  const typeMeta = SERVICE_TYPE_LABELS[record.serviceType] || { label: record.serviceType, badge: 'bg-slate-100 text-slate-700' };
                  const statusMeta = STATUS_BADGES[record.status] || { label: record.status, badge: 'bg-slate-100 text-slate-700' };
                  
                  return (
                    <div 
                      key={record.id}
                      className="p-4 hover:bg-slate-50/80 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      {/* Left: Code, Priority, Equipment, Title */}
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-brand-purple bg-purple-50 px-2 py-0.5 rounded border border-purple-100">
                            {record.code}
                          </span>
                          
                          <span className={`text-[10px] uppercase tracking-wide px-2 py-0.5 rounded ${PRIORITY_BADGES[record.priority]}`}>
                            {record.priority}
                          </span>

                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${typeMeta.badge}`}>
                            {typeMeta.label}
                          </span>

                          <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusMeta.badge}`}>
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-0.5">
                          <h3 className="text-sm font-bold text-slate-900 truncate">
                            {record.title}
                          </h3>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                          <span className="flex items-center gap-1 font-medium text-slate-700">
                            <Truck size={13} className="text-slate-400" />
                            {record.equipmentCode} • {record.equipmentName}
                          </span>

                          <span className="flex items-center gap-1">
                            <Calendar size={13} className="text-slate-400" />
                            Sched: <strong className="text-slate-700">{record.scheduledDate}</strong>
                          </span>

                          {record.completedDate && (
                            <span className="flex items-center gap-1 text-emerald-600 font-semibold">
                              <CheckCircle2 size={13} /> Completed: {record.completedDate}
                            </span>
                          )}

                          {record.technicianName && (
                            <span className="flex items-center gap-1">
                              <User size={13} className="text-slate-400" />
                              Tech: {record.technicianName}
                            </span>
                          )}

                          {record.workshopVendor && (
                            <span className="flex items-center gap-1">
                              <Building2 size={13} className="text-slate-400" />
                              {record.workshopVendor}
                            </span>
                          )}
                        </div>

                        {record.description && (
                          <p className="text-xs text-slate-600 line-clamp-1 italic pt-0.5">
                            "{record.description}"
                          </p>
                        )}
                      </div>

                      {/* Right: Cost Breakdown & Action Buttons */}
                      <div className="flex items-center justify-between lg:justify-end gap-4 shrink-0 border-t lg:border-t-0 pt-2 lg:pt-0 border-slate-100">
                        <div className="text-right">
                          <div className="text-xs text-slate-400">Total Maintenance Cost</div>
                          <div className="text-sm font-bold font-mono text-slate-900 tabular-nums">
                            SAR {Number(record.totalCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                            Parts: SAR {Number(record.partsCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | Labor: SAR {Number(record.laborCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {record.status !== 'COMPLETED' && (
                            <button
                              onClick={() => handleUpdateRecordStatus(record, 'COMPLETED')}
                              title="Mark Work Order Completed & Release Asset"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold transition-colors"
                            >
                              <CheckCircle size={13} />
                              Complete
                            </button>
                          )}

                          <button
                            onClick={() => {
                              setSelectedRecord(record);
                              setDetailError(null);
                              setShowDetailModal(true);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-brand-purple hover:text-white text-slate-700 rounded-lg text-xs font-semibold transition-colors"
                          >
                            <Eye size={13} />
                            Details
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: PREVENTATIVE MAINTENANCE SCHEDULES & CERTIFICATIONS */}
      {activeSubView === 'pm_schedules' && (
        <div className="space-y-4">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck size={16} className="text-purple-600" />
                Fleet PM Intervals, Aramco Load Tests & Safety Certifications
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically monitored inspection intervals for cranes, earthmovers, tippers, power generators, and manlifts.
              </p>
            </div>
            
            <button
              onClick={() => handleOpenCreateModal({ serviceType: 'INSPECTION_SAFETY', priority: 'HIGH' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
            >
              <Plus size={14} /> Schedule Safety Test
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {schedules.map(sch => {
              const isOverdue = sch.status === 'OVERDUE';
              const isDueSoon = sch.status === 'DUE_SOON';
              
              return (
                <div 
                  key={sch.id}
                  className={`bg-white rounded-xl border p-4 shadow-xs flex flex-col justify-between transition-all hover:shadow-md ${
                    isOverdue 
                      ? 'border-rose-300 bg-rose-50/20' 
                      : isDueSoon 
                      ? 'border-amber-300 bg-amber-50/20' 
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                          {sch.equipmentCode}
                        </span>
                        <h4 className="text-xs font-bold text-slate-900 mt-1 line-clamp-1" title={sch.equipmentName}>
                          {sch.equipmentName}
                        </h4>
                        <span className="text-[10px] text-slate-400 font-medium">
                          {sch.equipmentType}
                        </span>
                      </div>

                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase shrink-0 ${
                        isOverdue 
                          ? 'bg-rose-100 text-rose-700 border-rose-200' 
                          : isDueSoon 
                          ? 'bg-amber-100 text-amber-800 border-amber-200' 
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}>
                        {isOverdue ? `${Math.abs(sch.daysUntilDue)}d Overdue` : isDueSoon ? `Due in ${sch.daysUntilDue}d` : 'In Good Standing'}
                      </span>
                    </div>

                    <div className="bg-white/80 border border-slate-100 rounded-lg p-2.5 space-y-1">
                      <div className="text-xs font-semibold text-slate-800">
                        {sch.taskTitle}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                        <span>Interval: <strong>{sch.intervalValue} {sch.intervalType === 'HOURS' ? 'Hours' : 'Days'}</strong></span>
                        <span>Due: <strong className="text-slate-700">{sch.nextDueDate}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400">
                      {sch.lastServiceDate ? `Last done: ${sch.lastServiceDate}` : 'No previous log'}
                    </span>
                    
                    <button
                      onClick={() => handleOpenCreateModal({
                        equipmentId: sch.equipmentId,
                        title: sch.taskTitle,
                        serviceType: sch.intervalType === 'SAFETY_CERT' ? 'INSPECTION_SAFETY' : 'PREVENTATIVE',
                        priority: isOverdue ? 'CRITICAL' : isDueSoon ? 'HIGH' : 'MEDIUM',
                        scheduledDate: sch.nextDueDate
                      })}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 hover:text-purple-900 bg-purple-50 hover:bg-purple-100 border border-purple-200 px-2.5 py-1 rounded-lg transition-colors"
                    >
                      <Wrench size={12} />
                      Create Work Order
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: EQUIPMENT MAINTENANCE COST SUMMARY */}
      {activeSubView === 'equipment_cost' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Equipment Lifecycle Maintenance Expenditure</h3>
              <p className="text-xs text-slate-500 mt-0.5">Summary of all service jobs and spare parts cost incurred per heavy machinery asset.</p>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-500 font-medium">Cumulative Fleet Spend: </span>
              <strong className="text-sm font-mono font-bold text-slate-900">
                SR {stats.totalMaintenanceSpend.toLocaleString()}
              </strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Equipment Code & Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Current Status</th>
                  <th className="py-3 px-4 text-center">Active Jobs</th>
                  <th className="py-3 px-4 text-center">Completed Jobs</th>
                  <th className="py-3 px-4 text-right">Total Maintenance Spend</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {equipmentCostSummary.map(item => (
                  <tr key={item.equipment.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-mono font-bold text-purple-700">{item.equipment.code}</div>
                      <div className="font-semibold text-slate-800">{item.equipment.name}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{item.equipment.category || 'Machinery'}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        item.equipment.status === 'Available'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : item.equipment.status === 'Maintenance'
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                      }`}>
                        {item.equipment.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                        item.activeCount > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                      }`}>
                        {item.activeCount}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center font-medium text-slate-700">
                      {item.completedCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                      SAR {Number(item.totalCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <button
                        onClick={() => {
                          setSelectedEquipmentFilter(item.equipment.id);
                          setActiveSubView('work_orders');
                        }}
                        className="text-xs font-bold text-brand-purple hover:underline"
                      >
                        View History →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CREATE WORK ORDER PANEL */}
      {showCreateModal && (
        <div className="w-full bg-white rounded-2xl p-6 shadow-xs border border-slate-200 mt-6 animate-fade-in">
          <div className="w-full">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-center text-brand-purple">
                  <Wrench size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Create Maintenance Work Order</h3>
                  <p className="text-xs text-slate-500">Log repair job, scheduled preventative service, or safety inspection.</p>
                </div>
              </div>
              <button 
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>

            <div className="mb-4">
              <FormError message={formError} />
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Equipment Selection */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Select Equipment <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    value={formData.equipmentId}
                    onChange={e => setFormData({ ...formData, equipmentId: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  >
                    <option value="">-- Choose Equipment --</option>
                    {equipmentList.map(eq => (
                      <option key={eq.id} value={eq.id}>
                        {eq.code} • {eq.name} ({eq.status})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Service Type */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Service Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.serviceType}
                    onChange={e => setFormData({ ...formData, serviceType: e.target.value as MaintenanceServiceType })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  >
                    <option value="PREVENTATIVE">Preventative Maintenance (PM)</option>
                    <option value="BREAKDOWN">Breakdown / Urgent Repair</option>
                    <option value="INSPECTION_SAFETY">TUV / Aramco Safety Cert</option>
                    <option value="OIL_SERVICE">Oil & Filter Lube</option>
                    <option value="TIRE_TRACK">Tires & Undercarriage</option>
                    <option value="HYDRAULIC">Hydraulic System & Seals</option>
                    <option value="GENERAL_OVERHAUL">General Machine Overhaul</option>
                  </select>
                </div>

                {/* Priority */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Priority Level <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.priority}
                    onChange={e => setFormData({ ...formData, priority: e.target.value as MaintenancePriority })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  >
                    <option value="LOW">Low (Routine)</option>
                    <option value="MEDIUM">Medium (Normal)</option>
                    <option value="HIGH">High (Urgent)</option>
                    <option value="CRITICAL">Critical (Grounded / Safety Hazard)</option>
                  </select>
                </div>

                {/* Title */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Work Order Title <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 500-Hour Hydraulic Filter Service & Boom Cylinder Reseal"
                    value={formData.title}
                    onChange={e => setFormData({ ...formData, title: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Description */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fault Diagnostic / Scope Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Detailed fault description, diagnostic readings, or scheduled inspection checklist..."
                    value={formData.description}
                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Scheduled Date */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Scheduled Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formData.scheduledDate}
                    onChange={e => setFormData({ ...formData, scheduledDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Meter Hours */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Meter Reading (Engine Hours / KM)
                  </label>
                  <input
                    type="number"
                    placeholder="e.g. 3450"
                    value={formData.meterHours}
                    onChange={e => setFormData({ ...formData, meterHours: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Technician Name */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Assigned Technician / Inspector
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Ahmed Al-Dossari"
                    value={formData.technicianName}
                    onChange={e => setFormData({ ...formData, technicianName: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Workshop / Vendor */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Workshop / Third-Party Vendor
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Zahid Tractor / Central Workshop"
                    value={formData.workshopVendor}
                    onChange={e => setFormData({ ...formData, workshopVendor: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Parts Cost */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Estimated / Actual Parts Cost (SAR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.00"
                    value={formData.partsCost}
                    onChange={e => setFormData({ ...formData, partsCost: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Labor Cost */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Estimated / Actual Labor Cost (SAR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.00"
                    value={formData.laborCost}
                    onChange={e => setFormData({ ...formData, laborCost: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Spare Parts Used */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Spare Parts & Consumables Allocated
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. CAT 1R-0716 Oil Filter, 65L 15W-40 Lubricant, Seal Kit P/N 992"
                    value={formData.sparePartsUsed}
                    onChange={e => setFormData({ ...formData, sparePartsUsed: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-purple"
                  />
                </div>

                {/* Checkbox: Mark equipment as Maintenance */}
                <div className="sm:col-span-2 pt-2 bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="updateEqStatus"
                    checked={formData.updateEquipmentStatus}
                    onChange={e => setFormData({ ...formData, updateEquipmentStatus: e.target.checked })}
                    className="w-4 h-4 text-brand-purple rounded border-slate-300 focus:ring-brand-purple"
                  />
                  <label htmlFor="updateEqStatus" className="text-xs font-semibold text-slate-800 cursor-pointer">
                    Flag equipment asset status as <strong className="text-rose-600">'Maintenance'</strong> during workshop repair
                  </label>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-brand-purple hover:bg-brand-purple-hover text-white text-xs font-bold rounded-lg shadow-md transition-all"
                >
                  Create Work Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DETAIL & WORKFLOW PANEL */}
      {showDetailModal && selectedRecord && (
        <div className="w-full bg-white rounded-2xl p-6 shadow-xs border border-slate-200 mt-6 animate-fade-in">
          <div className="w-full">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-center text-brand-purple">
                  <Wrench size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-brand-purple bg-purple-50 px-2 py-0.5 rounded">
                      {selectedRecord.code}
                    </span>
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${PRIORITY_BADGES[selectedRecord.priority]}`}>
                      {selectedRecord.priority}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 mt-1">{selectedRecord.title}</h3>
                </div>
              </div>
              <button 
                onClick={() => setShowDetailModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4">
              <FormError message={detailError} />

              {/* WORKFLOW STATUS ACTIONS */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Workflow Status:</span>
                  <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${STATUS_BADGES[selectedRecord.status]?.badge}`}>
                    {STATUS_BADGES[selectedRecord.status]?.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {selectedRecord.status !== 'IN_PROGRESS' && selectedRecord.status !== 'COMPLETED' && (
                    <button
                      onClick={() => handleUpdateRecordStatus(selectedRecord, 'IN_PROGRESS')}
                      className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-xs font-bold transition-colors"
                    >
                      Start Work (In Progress)
                    </button>
                  )}

                  {selectedRecord.status !== 'WAITING_PARTS' && selectedRecord.status !== 'COMPLETED' && (
                    <button
                      onClick={() => handleUpdateRecordStatus(selectedRecord, 'WAITING_PARTS')}
                      className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-lg text-xs font-bold transition-colors"
                    >
                      Set Waiting Parts
                    </button>
                  )}

                  {selectedRecord.status !== 'COMPLETED' && (
                    <button
                      onClick={() => handleUpdateRecordStatus(selectedRecord, 'COMPLETED')}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
                    >
                      ✓ Mark Completed & Release Equipment
                    </button>
                  )}

                  {selectedRecord.status !== 'CANCELLED' && selectedRecord.status !== 'COMPLETED' && (
                    <button
                      onClick={() => handleUpdateRecordStatus(selectedRecord, 'CANCELLED')}
                      className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-semibold transition-colors"
                    >
                      Cancel Work Order
                    </button>
                  )}
                </div>
              </div>

              {/* Machinery & Date info */}
              <div className="grid grid-cols-2 gap-3 text-xs bg-white border border-slate-200 rounded-xl p-3.5">
                <div>
                  <span className="text-slate-400">Equipment:</span>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.equipmentName}</div>
                  <div className="font-mono text-purple-700 font-semibold">{selectedRecord.equipmentCode}</div>
                </div>

                <div>
                  <span className="text-slate-400">Service Category:</span>
                  <div className="font-bold text-slate-800 mt-0.5">
                    {SERVICE_TYPE_LABELS[selectedRecord.serviceType]?.label || selectedRecord.serviceType}
                  </div>
                </div>

                <div>
                  <span className="text-slate-400">Scheduled Date:</span>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.scheduledDate}</div>
                </div>

                <div>
                  <span className="text-slate-400">Completed Date:</span>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.completedDate || 'Pending completion'}</div>
                </div>

                <div>
                  <span className="text-slate-400">Technician / Inspector:</span>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.technicianName || 'Internal Team'}</div>
                </div>

                <div>
                  <span className="text-slate-400">Workshop Vendor:</span>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedRecord.workshopVendor || 'Yard 3 Workshop'}</div>
                </div>
              </div>

              {/* Financial Costs */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="text-xs font-bold text-slate-700">Cost & Spare Parts Breakdown</div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-500">Parts Cost</span>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
                      SAR {Number(selectedRecord.partsCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-500">Labor Cost</span>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
                      SAR {Number(selectedRecord.laborCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="bg-purple-50 p-2.5 rounded-lg border border-purple-200">
                    <span className="text-[11px] text-purple-700 font-semibold">Total Cost</span>
                    <div className="font-mono font-bold text-brand-purple text-sm mt-0.5 tabular-nums">
                      SAR {Number(selectedRecord.totalCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                </div>

                {selectedRecord.sparePartsUsed && (
                  <div className="text-xs pt-1">
                    <span className="text-slate-500">Allocated Parts: </span>
                    <span className="font-medium text-slate-800">{selectedRecord.sparePartsUsed}</span>
                  </div>
                )}

                {selectedRecord.vendorInvoiceNo && (
                  <div className="text-xs">
                    <span className="text-slate-500">Vendor Invoice Ref: </span>
                    <span className="font-mono font-bold text-slate-800">{selectedRecord.vendorInvoiceNo}</span>
                  </div>
                )}
              </div>

              {/* Description and Notes */}
              {selectedRecord.description && (
                <div className="text-xs space-y-1">
                  <span className="font-bold text-slate-700">Scope / Fault Description:</span>
                  <p className="p-3 bg-slate-50 rounded-lg text-slate-700 border border-slate-200">
                    {selectedRecord.description}
                  </p>
                </div>
              )}

              {selectedRecord.notes && (
                <div className="text-xs space-y-1">
                  <span className="font-bold text-slate-700">Technician Progress Notes:</span>
                  <p className="p-3 bg-slate-50 rounded-lg text-slate-700 border border-slate-200">
                    {selectedRecord.notes}
                  </p>
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 pt-4 mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowDetailModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
