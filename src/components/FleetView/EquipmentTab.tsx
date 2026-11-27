import React, { useState, useEffect } from 'react';
import { 
  Truck, Search, Plus, FileDown, ShieldCheck, 
  Building2, User, CheckCircle2
} from 'lucide-react';
import { FleetEquipment, FleetAssignment } from './types';
import { FleetAPI } from './api';
import { 
  SummaryCardGrid, SummaryCard, StatusBadge, ActionButton, FormError, Pagination 
} from '../SharedComponents';

interface EquipmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
  initialAction?: 'register' | null;
  onActionConsumed?: () => void;
}

export default function EquipmentTab({ onSelectTab, initialAction, onActionConsumed }: EquipmentTabProps) {
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [showAddForm, setShowAddForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [newEquipment, setNewEquipment] = useState<{
    name: string;
    code: string;
    category: string;
    status: 'Available' | 'Assigned' | 'Maintenance';
    serialNumber: string;
    meterHours: string;
    powerType: string;
    dailyCostRate: number;
    dailyRentalRate: number;
  }>({
    name: '',
    code: '',
    category: 'Earthmoving',
    status: 'Available',
    serialNumber: '',
    meterHours: '',
    powerType: 'Diesel',
    dailyCostRate: 0,
    dailyRentalRate: 0
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [eq, asg] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAssignments()
      ]);
      setEquipmentList(eq);
      setAssignments(asg);
    } catch (err) {
      console.error('Failed to load fleet equipment data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (initialAction === 'register') {
      setShowAddForm(true);
      if (onActionConsumed) onActionConsumed();
    }
  }, [initialAction, onActionConsumed]);

  const handleSaveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!newEquipment.name?.trim() || !newEquipment.code?.trim()) {
      setFormError('Please enter both equipment name and unique asset code.');
      return;
    }

    setIsSubmitting(true);
    try {
      const item: FleetEquipment = {
        id: Date.now().toString(),
        name: newEquipment.name.trim(),
        code: newEquipment.code.trim().toUpperCase(),
        category: newEquipment.category || 'Other',
        status: newEquipment.status || 'Available',
        dailyCostRate: Number(newEquipment.dailyCostRate) || 0,
        dailyRentalRate: Number(newEquipment.dailyRentalRate) || 0
      };

      await FleetAPI.addEquipment(item);
      await loadData();
      setShowAddForm(false);
      setNewEquipment({
        name: '',
        code: '',
        category: 'Earthmoving',
        status: 'Available',
        serialNumber: '',
        meterHours: '',
        powerType: 'Diesel',
        dailyCostRate: 0,
        dailyRentalRate: 0
      });
    } catch (err: any) {
      console.error('Failed to create fleet asset', err);
      setFormError(err?.message || 'Failed to save new fleet equipment asset.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExportCSV = () => {
    const headers = ['Asset Code', 'Equipment Name', 'Category', 'Status', 'Daily Cost Rate (SAR)', 'Daily Rental Rate (SAR)'];
    const rows = filteredEquipment.map(e => [
      e.code,
      `"${e.name.replace(/"/g, '""')}"`,
      e.category,
      e.status,
      e.dailyCostRate || 0,
      e.dailyRentalRate || 0
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `gcm_fleet_equipment_directory_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Metrics
  const totalCount = equipmentList.length;
  const availableCount = equipmentList.filter(e => e.status === 'Available').length;
  const assignedCount = equipmentList.filter(e => e.status === 'Assigned').length;
  const maintenanceCount = equipmentList.filter(e => e.status === 'Maintenance').length;

  const activeAssignments = assignments.filter(a => a.status === 'Active');

  // Filtered Equipment List
  const filteredEquipment = equipmentList.filter(eq => {
    const term = searchTerm.toLowerCase();
    const matchesSearch = 
      !searchTerm ||
      eq.name.toLowerCase().includes(term) ||
      eq.code.toLowerCase().includes(term) ||
      eq.category.toLowerCase().includes(term);

    const matchesCategory = categoryFilter === 'ALL' || eq.category === categoryFilter;
    const matchesStatus = statusFilter === 'ALL' || eq.status === statusFilter;

    return matchesSearch && matchesCategory && matchesStatus;
  });

  const categories = Array.from(new Set(equipmentList.map(e => e.category).filter(Boolean)));

  // Paginated equipment
  const totalPages = Math.ceil(filteredEquipment.length / pageSize) || 1;
  const paginatedEquipment = filteredEquipment.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const getStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    if (status === 'Available') return 'success';
    if (status === 'Assigned') return 'purple';
    if (status === 'Maintenance') return 'error';
    return 'neutral';
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 4-Card KPI Summary Header */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Fleet Machinery"
          value={totalCount}
          icon={Truck}
          color="purple"
        />
        <SummaryCard
          title="Available in Yard"
          value={availableCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Mobilized On-Site"
          value={assignedCount}
          icon={Building2}
          color="blue"
        />
        <SummaryCard
          title="In Workshop / Maintenance"
          value={maintenanceCount}
          icon={ShieldCheck}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Header, Search & Filter Controls */}
      <div className="bg-brand-card border border-brand-border rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 max-w-2xl">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text" 
              placeholder="Search machinery by name, code, or type..."
              value={searchTerm}
              onChange={e => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-4 py-2 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple transition-all bg-white"
            />
          </div>

          <div className="relative min-w-[160px]">
            <select
              value={categoryFilter}
              onChange={e => {
                setCategoryFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            >
              <option value="ALL">All Categories</option>
              {categories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-brand-border text-xs font-medium">
            {[
              { id: 'ALL', label: 'All Status' },
              { id: 'Available', label: 'Available' },
              { id: 'Assigned', label: 'Assigned' },
              { id: 'Maintenance', label: 'Maintenance' }
            ].map(f => (
              <button
                key={f.id}
                onClick={() => {
                  setStatusFilter(f.id);
                  setCurrentPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-all font-semibold cursor-pointer ${
                  statusFilter === f.id
                    ? 'bg-white text-brand-purple shadow-2xs border border-slate-200/60'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3 py-2 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary hover:bg-slate-50 transition-colors shadow-2xs shrink-0 cursor-pointer"
            title="Export CSV"
          >
            <FileDown size={14} /> Export CSV
          </button>

          <ActionButton
            variant={showAddForm ? "outline" : "primary"}
            icon={Plus}
            onClick={() => setShowAddForm(!showAddForm)}
          >
            {showAddForm ? 'Close Form' : 'Register Asset'}
          </ActionButton>
        </div>
      </div>

      {/* 3-Section Inline Register Equipment Form */}
      {showAddForm && (
        <div className="w-full bg-slate-50/50 rounded-2xl border border-brand-border p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-brand-border mb-5">
            <div>
              <h3 className="text-base font-bold text-brand-text-primary">Register Heavy Machinery & Equipment Asset</h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">Add high-value mechanical plant, commercial vehicle, or generator to company registry</p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              ✕ Cancel
            </button>
          </div>

          <FormError message={formError} />

          <form onSubmit={handleSaveEquipment} className="space-y-6">
            {/* SECTION 1: Asset Identification & Classification */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                1. Asset Identification & Classification
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Equipment Name & Make *</label>
                  <input 
                    type="text" 
                    required
                    value={newEquipment.name}
                    onChange={e => setNewEquipment({ ...newEquipment, name: e.target.value })}
                    placeholder="e.g. Caterpillar 320D Hydraulic Excavator"
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Asset Code *</label>
                  <input 
                    type="text" 
                    required
                    value={newEquipment.code}
                    onChange={e => setNewEquipment({ ...newEquipment, code: e.target.value })}
                    placeholder="e.g. EXC-001"
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold uppercase focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Asset Category</label>
                  <select 
                    value={newEquipment.category}
                    onChange={e => setNewEquipment({ ...newEquipment, category: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="Earthmoving">Earthmoving</option>
                    <option value="Lifting">Lifting</option>
                    <option value="Transport">Transport</option>
                    <option value="Generator">Generator</option>
                    <option value="Compaction">Compaction</option>
                    <option value="Concrete Equipment">Concrete Equipment</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              </div>
            </div>

            {/* SECTION 2: Technical Specifications & Meter Hours */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                2. Technical Specifications & Operating Metrics
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Plate / Chassis / Serial No</label>
                  <input 
                    type="text"
                    value={newEquipment.serialNumber}
                    onChange={e => setNewEquipment({ ...newEquipment, serialNumber: e.target.value })}
                    placeholder="e.g. CAT-320D-98442"
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Initial Meter Reading (Hours / KM)</label>
                  <input 
                    type="number"
                    value={newEquipment.meterHours}
                    onChange={e => setNewEquipment({ ...newEquipment, meterHours: e.target.value })}
                    placeholder="e.g. 1250"
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Fuel / Power Class</label>
                  <select 
                    value={newEquipment.powerType}
                    onChange={e => setNewEquipment({ ...newEquipment, powerType: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="Diesel">Diesel Engine</option>
                    <option value="Electric">Electric / Battery</option>
                    <option value="Hybrid">Hybrid Diesel-Electric</option>
                    <option value="Heavy Hydraulic">Heavy Hydraulic System</option>
                  </select>
                </div>
              </div>
            </div>

            {/* SECTION 3: Commercial & Internal Rates in SAR */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                3. Commercial & Internal Rates in SAR
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Internal Cost Rate / Day (SAR)</label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">SAR</span>
                    <input 
                      type="number" 
                      value={newEquipment.dailyCostRate || ''}
                      onChange={e => setNewEquipment({ ...newEquipment, dailyCostRate: Number(e.target.value) })}
                      placeholder="0.00"
                      className="w-full pl-14 pr-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Client Commercial Rental Rate / Day (SAR)</label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">SAR</span>
                    <input 
                      type="number" 
                      value={newEquipment.dailyRentalRate || ''}
                      onChange={e => setNewEquipment({ ...newEquipment, dailyRentalRate: Number(e.target.value) })}
                      placeholder="0.00"
                      className="w-full pl-14 pr-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Initial Status</label>
                  <select 
                    value={newEquipment.status}
                    onChange={e => setNewEquipment({ ...newEquipment, status: e.target.value as any })}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="Available">Available (In Yard)</option>
                    <option value="Assigned">Assigned (Mobilized)</option>
                    <option value="Maintenance">Maintenance (Workshop)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-brand-border">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setShowAddForm(false)}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                variant="primary"
                loading={isSubmitting}
                disabled={isSubmitting || !newEquipment.name || !newEquipment.code}
              >
                Save Heavy Asset
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Main Equipment Directory Table */}
      <div className="bg-brand-card rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : filteredEquipment.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <Truck size={32} className="mx-auto text-slate-300 mb-2" />
            <h4 className="text-base font-bold text-slate-800">No machinery found</h4>
            <p className="text-xs text-slate-500 mt-1">Adjust search query or register a new asset into fleet inventory.</p>
          </div>
        ) : (
          <div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-brand-text-secondary border-b border-brand-border uppercase tracking-wider font-bold">
                  <tr>
                    <th className="px-5 py-3.5">Asset Code</th>
                    <th className="px-5 py-3.5">Equipment Name</th>
                    <th className="px-5 py-3.5">Category</th>
                    <th className="px-5 py-3.5">Operating Status</th>
                    <th className="px-5 py-3.5">Deployment Context</th>
                    <th className="px-5 py-3.5 text-right">Internal Cost (SAR/d)</th>
                    <th className="px-5 py-3.5 text-right">Rental Rate (SAR/d)</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {paginatedEquipment.map(eq => {
                    const currentAssignment = activeAssignments.find(a => a.equipmentId === eq.id);
                    return (
                      <tr key={eq.id} className="hover:bg-slate-50/70 transition-colors group">
                        <td className="px-5 py-3.5">
                          <span className="font-mono text-xs font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                            {eq.code}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="font-bold text-brand-text-primary text-xs">{eq.name}</div>
                        </td>
                        <td className="px-5 py-3.5 text-brand-text-secondary font-medium">
                          {eq.category}
                        </td>
                        <td className="px-5 py-3.5">
                          <StatusBadge 
                            status={eq.status} 
                            variant={getStatusVariant(eq.status)} 
                          />
                        </td>
                        <td className="px-5 py-3.5 text-brand-text-secondary">
                          {currentAssignment ? (
                            currentAssignment.assignmentType === 'Project' ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-brand-text-primary">
                                <Building2 size={13} className="text-brand-purple" />
                                Project: {currentAssignment.projectName || 'Active Job'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                                <User size={13} className="text-amber-600" />
                                Rental: {currentAssignment.clientName || 'External Client'}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 italic">Available in Central Yard</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono font-bold text-brand-text-primary tabular-nums">
                          SAR {Number(eq.dailyCostRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono font-bold text-brand-purple tabular-nums">
                          SAR {Number(eq.dailyRentalRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {onSelectTab && (
                              <>
                                <button
                                  onClick={() => onSelectTab('assignments')}
                                  className="px-2.5 py-1 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                                  title="Mobilize Asset to Project or Rental"
                                >
                                  Mobilize
                                </button>
                                <button
                                  onClick={() => onSelectTab('usage')}
                                  className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-brand-purple hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                                  title="Log Engine Operating Hours"
                                >
                                  Usage
                                </button>
                                <button
                                  onClick={() => onSelectTab('maintenance')}
                                  className="px-2.5 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors cursor-pointer"
                                  title="Preventive Maintenance & Workshop"
                                >
                                  Service
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredEquipment.length}
              pageSize={pageSize}
              onPageChange={page => setCurrentPage(page)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
