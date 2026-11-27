import React, { useState, useEffect } from 'react';
import { 
  Truck, Search, Plus, FileDown, MapPin, Clock, ShieldCheck, 
  RotateCcw, Building2, User, Filter, AlertTriangle, CheckCircle2,
  HardHat, DollarSign, Layers
} from 'lucide-react';
import { FleetEquipment, FleetAssignment } from './types';
import { FleetAPI } from './api';
import { FormError } from '../SharedComponents';

interface EquipmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
}

export default function EquipmentTab({ onSelectTab }: EquipmentTabProps) {
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [showAddForm, setShowAddForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [newEquipment, setNewEquipment] = useState<Partial<FleetEquipment>>({
    name: '',
    code: '',
    category: 'Earthmoving',
    status: 'Available',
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
        status: (newEquipment.status as any) || 'Available',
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

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 4-Card KPI Summary Header */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Fleet Assets</span>
            <span className="p-2 rounded-xl bg-slate-100 text-slate-700">
              <Truck size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalCount}</div>
          <p className="text-xs text-slate-400 mt-1">Registered heavy machinery</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Available in Yard</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{availableCount}</div>
          <p className="text-xs text-emerald-600 font-medium mt-1">Ready for deployment</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Active On-Site</span>
            <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
              <Building2 size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{assignedCount}</div>
          <p className="text-xs text-indigo-600 font-medium mt-1">Project & rental mobilization</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-700 uppercase tracking-wider">In Maintenance</span>
            <span className="p-2 rounded-xl bg-rose-50 text-rose-600">
              <ShieldCheck size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{maintenanceCount}</div>
          <p className="text-xs text-rose-600 font-medium mt-1">Workshop service / repair</p>
        </div>
      </div>

      {/* Header, Search & Filter Controls */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 max-w-2xl">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text" 
              placeholder="Search machinery by name, code, or type..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all bg-white"
            />
          </div>

          <div className="relative min-w-[160px]">
            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            >
              <option value="ALL">All Categories</option>
              {categories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200/80 text-xs font-medium">
            {[
              { id: 'ALL', label: 'All Status' },
              { id: 'Available', label: 'Available' },
              { id: 'Assigned', label: 'Assigned' },
              { id: 'Maintenance', label: 'Maintenance' }
            ].map(f => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-all font-semibold ${
                  statusFilter === f.id
                    ? 'bg-white text-indigo-700 shadow-2xs border border-slate-200/60'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs shrink-0"
            title="Export CSV"
          >
            <FileDown size={14} /> Export CSV
          </button>

          <button 
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors shadow-xs shrink-0"
          >
            <Plus size={16} /> {showAddForm ? 'Close Form' : 'Register Asset'}
          </button>
        </div>
      </div>

      {/* Inline Register Equipment Form */}
      {showAddForm && (
        <div className="w-full bg-white rounded-2xl border border-slate-200/80 p-6 shadow-2xs animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
            <div>
              <h3 className="text-base font-bold text-slate-900">Register Heavy Machinery & Equipment Asset</h3>
              <p className="text-xs text-slate-500 mt-0.5">Add high-value mechanical plant, commercial vehicle, or generator to company registry</p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs font-bold text-slate-400 hover:text-slate-700 px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors"
            >
              ✕ Cancel
            </button>
          </div>

          <FormError message={formError} />

          <form onSubmit={handleSaveEquipment} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Equipment Name & Make *</label>
              <input 
                type="text" 
                required
                value={newEquipment.name}
                onChange={e => setNewEquipment({ ...newEquipment, name: e.target.value })}
                placeholder="e.g. Caterpillar 320D Hydraulic Excavator"
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Asset Code *</label>
                <input 
                  type="text" 
                  required
                  value={newEquipment.code}
                  onChange={e => setNewEquipment({ ...newEquipment, code: e.target.value })}
                  placeholder="e.g. EXC-001"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white font-mono uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Category</label>
                <select 
                  value={newEquipment.category}
                  onChange={e => setNewEquipment({ ...newEquipment, category: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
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

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Initial Status</label>
                <select 
                  value={newEquipment.status}
                  onChange={e => setNewEquipment({ ...newEquipment, status: e.target.value as any })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                >
                  <option value="Available">Available (In Yard)</option>
                  <option value="Assigned">Assigned (Mobilized)</option>
                  <option value="Maintenance">Maintenance (Workshop)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Internal Cost Rate / Day (SAR)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">SAR</span>
                  <input 
                    type="number" 
                    value={newEquipment.dailyCostRate || ''}
                    onChange={e => setNewEquipment({ ...newEquipment, dailyCostRate: Number(e.target.value) })}
                    placeholder="0.00"
                    className="w-full pl-12 pr-3 border border-slate-200 rounded-lg py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Client Commercial Rental Rate / Day (SAR)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">SAR</span>
                  <input 
                    type="number" 
                    value={newEquipment.dailyRentalRate || ''}
                    onChange={e => setNewEquipment({ ...newEquipment, dailyRentalRate: Number(e.target.value) })}
                    placeholder="0.00"
                    className="w-full pl-12 pr-3 border border-slate-200 rounded-lg py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button 
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button 
                type="submit"
                disabled={isSubmitting || !newEquipment.name || !newEquipment.code}
                className="px-5 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold disabled:opacity-50 hover:bg-indigo-700 transition-colors shadow-xs"
              >
                {isSubmitting ? 'Saving Asset...' : 'Save Heavy Asset'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Main Equipment Directory Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50/80 text-xs text-slate-600 border-b border-slate-200 uppercase tracking-wider font-bold">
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
              <tbody className="divide-y divide-slate-100">
                {filteredEquipment.map(eq => {
                  const currentAssignment = activeAssignments.find(a => a.equipmentId === eq.id);
                  return (
                    <tr key={eq.id} className="hover:bg-slate-50/70 transition-colors group">
                      <td className="px-5 py-3.5">
                        <span className="font-mono text-indigo-700 font-bold">{eq.code}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-bold text-slate-900">{eq.name}</div>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 font-medium">
                        {eq.category}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          eq.status === 'Available' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                          eq.status === 'Assigned' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                          'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}>
                          {eq.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {currentAssignment ? (
                          currentAssignment.assignmentType === 'Project' ? (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                              <Building2 size={13} className="text-indigo-600" />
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
                      <td className="px-5 py-3.5 text-right font-mono font-bold text-slate-800 tabular-nums">
                        SAR {Number(eq.dailyCostRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono font-bold text-indigo-700 tabular-nums">
                        SAR {Number(eq.dailyRentalRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {onSelectTab && (
                            <>
                              <button
                                onClick={() => onSelectTab('assignments')}
                                className="px-2.5 py-1 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
                                title="Mobilize Asset to Project or Rental"
                              >
                                Mobilize
                              </button>
                              <button
                                onClick={() => onSelectTab('usage')}
                                className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg transition-colors"
                                title="Log Engine Operating Hours"
                              >
                                Usage
                              </button>
                              <button
                                onClick={() => onSelectTab('maintenance')}
                                className="px-2.5 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors"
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
        )}
      </div>
    </div>
  );
}
