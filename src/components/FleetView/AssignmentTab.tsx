import React, { useState, useEffect } from 'react';
import { MapPin, Search, Plus, Calendar, Building2, User, RotateCcw } from 'lucide-react';
import { FleetEquipment, FleetAssignment } from './types';
import { FleetAPI } from './api';
import axios from 'axios';

interface AssignmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
}

export default function AssignmentTab({ onSelectTab }: AssignmentTabProps) {
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  
  const [showModal, setShowModal] = useState(false);
  const [assignmentType, setAssignmentType] = useState<'Project' | 'Rental'>('Project');
  const [newAssignment, setNewAssignment] = useState<Partial<FleetAssignment>>({
    assignmentType: 'Project',
    equipmentId: '',
    startDate: new Date().toISOString().split('T')[0],
    dailyRate: 0,
    status: 'Active'
  });

  const fetchData = () => {
    FleetAPI.getAssignments().then(setAssignments);
    FleetAPI.getEquipment().then(setEquipmentList);
  };

  useEffect(() => {
    fetchData();
    axios.get('/api/projects?pageSize=500')
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : (res.data?.items || []);
        setProjects(list);
      })
      .catch(() => setProjects([{ id: 'proj-1', title: 'Riyadh Metro Line 4' }]));
  }, []);

  const handleReturn = async (assignment: FleetAssignment) => {
    try {
      await FleetAPI.updateAssignment(assignment.id, { status: 'Returned' });
      fetchData();
    } catch (err) {
      console.error("Failed to return equipment assignment", err);
    }
  };

  const handleCreate = () => {
    if (!newAssignment.equipmentId || !newAssignment.startDate) return;
    if (assignmentType === 'Project' && !newAssignment.projectId) return;
    if (assignmentType === 'Rental' && !newAssignment.clientName) return;

    const eq = equipmentList.find(e => e.id === newAssignment.equipmentId);
    let projectName = '';
    if (assignmentType === 'Project' && newAssignment.projectId) {
      const p = projects.find(p => p.id === newAssignment.projectId);
      projectName = p ? (p.title || p.name || '') : '';
    }

    const assignment: FleetAssignment = {
      id: Date.now().toString(),
      equipmentId: newAssignment.equipmentId,
      assignmentType,
      projectId: assignmentType === 'Project' ? newAssignment.projectId : undefined,
      projectName: assignmentType === 'Project' ? projectName : undefined,
      clientName: assignmentType === 'Rental' ? newAssignment.clientName : undefined,
      startDate: newAssignment.startDate,
      endDate: newAssignment.endDate || null,
      dailyRate: newAssignment.dailyRate || (eq ? eq.dailyRentalRate : 0),
      status: 'Active'
    };

    FleetAPI.addAssignment(assignment).then(() => {
      fetchData();
    });
    setShowModal(false);
    setNewAssignment({ assignmentType: 'Project', equipmentId: '', startDate: new Date().toISOString().split('T')[0], dailyRate: 0, status: 'Active' });
  };

  const handleEquipmentChange = (eqId: string) => {
    const eq = equipmentList.find(e => e.id === eqId);
    if (eq) {
      setNewAssignment({
        ...newAssignment,
        equipmentId: eqId,
        dailyRate: assignmentType === 'Project' ? eq.dailyCostRate : eq.dailyRentalRate
      });
    }
  };

  const totalCount = assignments.length;
  const activeCount = assignments.filter((a) => a.status === 'Active').length;
  const projectCount = assignments.filter((a) => a.assignmentType === 'Project' && a.status === 'Active').length;
  const rentalCount = assignments.filter((a) => a.assignmentType === 'Rental' && a.status === 'Active').length;

  const filteredAssignments = assignments.filter((assignment) => {
    const eq = equipmentList.find((e) => e.id === assignment.equipmentId);
    const term = searchTerm.toLowerCase();
    const nameMatch = eq?.name?.toLowerCase().includes(term);
    const codeMatch = eq?.code?.toLowerCase().includes(term);
    const projectMatch = assignment.projectName?.toLowerCase().includes(term);
    const clientMatch = assignment.clientName?.toLowerCase().includes(term);
    const matchesSearch = !searchTerm || nameMatch || codeMatch || projectMatch || clientMatch;

    if (!matchesSearch) return false;
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'Active') return assignment.status === 'Active';
    if (statusFilter === 'Returned') return assignment.status === 'Returned';
    if (statusFilter === 'Project') return assignment.assignmentType === 'Project';
    if (statusFilter === 'Rental') return assignment.assignmentType === 'Rental';
    return true;
  });

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Mobilizations</span>
            <span className="p-2 rounded-xl bg-slate-100 text-slate-700">
              <MapPin size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalCount}</div>
          <p className="text-xs text-slate-400 mt-1">Recorded field placements</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Active On-Site</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <MapPin size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{activeCount}</div>
          <p className="text-xs text-emerald-600 font-medium mt-1">Currently operating in field</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Internal Projects</span>
            <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
              <Building2 size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{projectCount}</div>
          <p className="text-xs text-indigo-600 font-medium mt-1">Allocated to company jobs</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 uppercase tracking-wider">Commercial Rentals</span>
            <span className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <User size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{rentalCount}</div>
          <p className="text-xs text-amber-600 font-medium mt-1">External client billing</p>
        </div>
      </div>

      {/* Header and Segmented Filters */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input 
            type="text" 
            placeholder="Search assignments by equipment, code, project, or client..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all bg-white"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200/80 text-xs font-medium">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'Active', label: 'Active' },
              { id: 'Returned', label: 'Returned' },
              { id: 'Project', label: 'Project' },
              { id: 'Rental', label: 'Rental' }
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
            onClick={() => setShowModal(true)}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors shadow-xs shrink-0"
          >
            <Plus size={16} /> New Assignment
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredAssignments.map(assignment => {
          const eq = equipmentList.find(e => e.id === assignment.equipmentId);
          return (
            <div key={assignment.id} className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs flex flex-col justify-between hover:border-slate-300 transition-all">
              <div>
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h4 className="font-bold text-slate-900">{eq?.name || 'Unknown Equipment'}</h4>
                    <p className="text-xs text-indigo-700 font-mono font-bold mt-0.5">{eq?.code}</p>
                  </div>
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                    assignment.status === 'Active' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                    assignment.status === 'Returned' ? 'bg-slate-100 text-slate-600 border border-slate-200' :
                    'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}>
                    {assignment.status}
                  </span>
                </div>
                
                <div className="space-y-2 mt-4 text-xs">
                  <div className="flex items-center gap-2 text-slate-700 font-medium">
                    <span className={`p-1 rounded-lg ${assignment.assignmentType === 'Project' ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'}`}>
                      {assignment.assignmentType === 'Project' ? <Building2 size={13} /> : <User size={13} />}
                    </span>
                    <span className="font-semibold text-slate-900 truncate">
                      {assignment.assignmentType === 'Project'
                        ? (assignment.projectName || projects.find(p => p.id === assignment.projectId)?.title || projects.find(p => p.id === assignment.projectId)?.name || 'Internal Project')
                        : assignment.clientName}
                    </span>
                  </div>
                  
                  <div className="flex items-center gap-2 text-slate-500 font-mono tabular-nums">
                    <Calendar size={13} className="text-slate-400" />
                    <span>{assignment.startDate} to {assignment.endDate || 'Present (Active)'}</span>
                  </div>
                  
                  <div className="flex items-center gap-2 text-slate-600 mt-2 pt-3 border-t border-slate-100">
                    <span className="font-medium text-slate-500">Rate: </span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {(assignment.dailyRate as any) === 'Restricted'
                        ? 'Restricted'
                        : `SAR ${Number(assignment.dailyRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / day`}
                    </span>
                    <span className="text-[10px] ml-auto bg-slate-100 px-2 py-0.5 rounded font-bold text-slate-600 uppercase">
                      {assignment.assignmentType}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {onSelectTab && (
                    <>
                      <button
                        onClick={() => onSelectTab('usage')}
                        className="px-2 py-1 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg transition-colors"
                        title="Log Engine Usage"
                      >
                        Usage
                      </button>
                      <button
                        onClick={() => onSelectTab('maintenance')}
                        className="px-2 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors"
                        title="Workshop & PM"
                      >
                        Service
                      </button>
                    </>
                  )}
                </div>

                {assignment.status === 'Active' && (
                  <button
                    onClick={() => handleReturn(assignment)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-lg text-xs font-semibold transition-colors"
                  >
                    <RotateCcw size={13} />
                    Return
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {filteredAssignments.length === 0 && (
          <div className="col-span-full p-12 text-center bg-white border border-slate-200/80 rounded-2xl text-slate-400 shadow-2xs">
            No assignments match the selected filter criteria.
          </div>
        )}
      </div>


      {showModal && (
        <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-xs mt-6 animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-brand-border mb-5">
            <div>
              <h3 className="text-base font-bold text-brand-text-primary">Mobilize Machinery / Create Fleet Assignment</h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">Deploy internal fleet asset to project site or external commercial rental</p>
            </div>
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary px-2.5 py-1 rounded-md hover:bg-slate-100 transition-colors"
            >
              ✕ Close Panel
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-brand-text-secondary mb-1">Assignment Type</label>
              <div className="flex gap-6 mt-1">
                <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                  <input 
                    type="radio" 
                    checked={assignmentType === 'Project'} 
                    onChange={() => {
                      setAssignmentType('Project');
                      setNewAssignment({...newAssignment, assignmentType: 'Project'});
                    }}
                    className="text-brand-purple focus:ring-brand-purple"
                  />
                  Internal Project Site Mobilization
                </label>
                <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                  <input 
                    type="radio" 
                    checked={assignmentType === 'Rental'} 
                    onChange={() => {
                      setAssignmentType('Rental');
                      setNewAssignment({...newAssignment, assignmentType: 'Rental'});
                    }}
                    className="text-brand-purple focus:ring-brand-purple"
                  />
                  External Client Commercial Rental
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Equipment *</label>
                <select
                  value={newAssignment.equipmentId}
                  onChange={e => handleEquipmentChange(e.target.value)}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                >
                  <option value="">Select Equipment Asset...</option>
                  {equipmentList.filter(e => e.status === 'Available').map(e => (
                    <option key={e.id} value={e.id}>{e.code} - {e.name}</option>
                  ))}
                </select>
              </div>

              {assignmentType === 'Project' ? (
                <div>
                  <label className="block text-xs font-bold text-brand-text-secondary mb-1">Project Site *</label>
                  <select
                    value={newAssignment.projectId || ''}
                    onChange={e => setNewAssignment({...newAssignment, projectId: e.target.value})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                  >
                    <option value="">Select Target Project...</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>{p.code ? `${p.code} - ${p.title || p.name}` : (p.title || p.name)}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-brand-text-secondary mb-1">Client Name *</label>
                  <input 
                    type="text" 
                    value={newAssignment.clientName || ''}
                    onChange={e => setNewAssignment({...newAssignment, clientName: e.target.value})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                    placeholder="Enter external client or subcontractor company name"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Mobilization Start Date *</label>
                <input 
                  type="date" 
                  value={newAssignment.startDate}
                  onChange={e => setNewAssignment({...newAssignment, startDate: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Expected Demobilization Date</label>
                <input 
                  type="date" 
                  value={newAssignment.endDate || ''}
                  onChange={e => setNewAssignment({...newAssignment, endDate: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">
                  {assignmentType === 'Project' ? 'Internal Cost Rate / Day' : 'Client Rental Rate / Day'}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-bold">SAR</span>
                  <input 
                    type="number" 
                    value={newAssignment.dailyRate || ''}
                    onChange={e => setNewAssignment({...newAssignment, dailyRate: Number(e.target.value)})}
                    placeholder="0.00"
                    className="w-full pl-12 pr-3 border border-slate-200 rounded-lg py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
          
          <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-brand-border">
            <button 
              type="button"
              onClick={() => setShowModal(false)}
              className="px-4 py-2 border border-brand-border rounded-lg text-sm font-semibold text-brand-text-secondary hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button 
              type="button"
              onClick={handleCreate}
              disabled={!newAssignment.equipmentId || !newAssignment.startDate || (assignmentType === 'Project' && !newAssignment.projectId) || (assignmentType === 'Rental' && !newAssignment.clientName)}
              className="px-5 py-2 bg-brand-purple text-white rounded-lg text-sm font-bold disabled:opacity-50 hover:bg-brand-purple/90 transition-colors shadow-xs"
            >
              Confirm Mobilization Assignment
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
