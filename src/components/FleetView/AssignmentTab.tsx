import React, { useState, useEffect } from 'react';
import { MapPin, Search, Plus, Calendar, Building2, User, RotateCcw, CheckCircle2 } from 'lucide-react';
import { FleetEquipment, FleetAssignment } from './types';
import { FleetAPI } from './api';
import axios from 'axios';
import { useSearchParams } from 'react-router-dom';
import { 
  SummaryCardGrid, SummaryCard, StatusBadge, ActionButton, Pagination 
} from '../SharedComponents';

interface AssignmentTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
  initialAction?: 'mobilize' | null;
  onActionConsumed?: () => void;
}

export default function AssignmentTab({ onSelectTab, initialAction, onActionConsumed }: AssignmentTabProps) {
  const [searchParams] = useSearchParams();
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 9;
  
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
        
        const qProjectId = searchParams.get('projectId');
        const qContractId = searchParams.get('contractId');
        if (qProjectId) {
          setNewAssignment(prev => ({ ...prev, projectId: qProjectId, assignmentType: 'Project' }));
          setAssignmentType('Project');
        } else if (qContractId) {
          const matched = list.find((p: any) => p.contractId === qContractId || p.contract?.code === qContractId || p.contract?.id === qContractId);
          if (matched) {
            setNewAssignment(prev => ({ ...prev, projectId: matched.id, assignmentType: 'Project' }));
            setAssignmentType('Project');
          }
        }
      })
      .catch(() => setProjects([{ id: 'proj-1', title: 'Riyadh Metro Line 4' }]));
  }, [searchParams]);

  useEffect(() => {
    if (initialAction === 'mobilize') {
      setShowModal(true);
      if (onActionConsumed) onActionConsumed();
    }
  }, [initialAction, onActionConsumed]);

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
      projectName = p ? (p.title || p.name) : '';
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
      dailyRate: newAssignment.dailyRate || (eq ? (assignmentType === 'Project' ? eq.dailyCostRate : eq.dailyRentalRate) : 0),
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

  // Paginated assignments
  const totalPages = Math.ceil(filteredAssignments.length / pageSize) || 1;
  const paginatedAssignments = filteredAssignments.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const getStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    if (status === 'Active') return 'success';
    if (status === 'Returned') return 'neutral';
    if (status === 'Pending') return 'warning';
    return 'neutral';
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* KPI Cards Row */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Mobilizations"
          value={totalCount}
          icon={MapPin}
          color="purple"
        />
        <SummaryCard
          title="Active On-Site"
          value={activeCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Internal Projects"
          value={projectCount}
          icon={Building2}
          color="blue"
        />
        <SummaryCard
          title="Commercial Rentals"
          value={rentalCount}
          icon={User}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Header and Segmented Filters */}
      <div className="bg-brand-card border border-brand-border rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input 
            type="text" 
            placeholder="Search assignments by equipment, code, project, or client..."
            value={searchTerm}
            onChange={e => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full pl-9 pr-4 py-2 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple transition-all bg-white"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-brand-border text-xs font-medium">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'Active', label: 'Active' },
              { id: 'Returned', label: 'Returned' },
              { id: 'Project', label: 'Project' },
              { id: 'Rental', label: 'Rental' }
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

          <ActionButton
            variant={showModal ? "outline" : "primary"}
            icon={Plus}
            onClick={() => setShowModal(!showModal)}
          >
            {showModal ? 'Close Form' : 'New Assignment'}
          </ActionButton>
        </div>
      </div>

      {/* 3-Section Inline Mobilization Form */}
      {showModal && (
        <div className="w-full bg-slate-50/50 rounded-2xl border border-brand-border p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-brand-border mb-5">
            <div>
              <h3 className="text-base font-bold text-brand-text-primary">Mobilize Machinery / Create Fleet Assignment</h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">Deploy internal fleet asset to project site or external commercial rental</p>
            </div>
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary px-2.5 py-1 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            >
              ✕ Close Panel
            </button>
          </div>

          <div className="space-y-6">
            {/* SECTION 1: Classification & Target Scope */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                1. Classification & Mobilization Scope
              </h4>
              <div className="flex flex-wrap gap-6 mt-1">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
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
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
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

            {/* SECTION 2: Destination & Operational Context */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                2. Destination & Operational Context
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Equipment Asset *</label>
                  <select
                    value={newAssignment.equipmentId}
                    onChange={e => handleEquipmentChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="">Select Equipment Asset...</option>
                    {equipmentList.filter(e => e.status === 'Available').map(e => (
                      <option key={e.id} value={e.id}>{e.code} - {e.name}</option>
                    ))}
                  </select>
                </div>

                {assignmentType === 'Project' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Project Site *</label>
                    <select
                      value={newAssignment.projectId || ''}
                      onChange={e => setNewAssignment({...newAssignment, projectId: e.target.value})}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    >
                      <option value="">Select Target Project...</option>
                      {projects.map(p => (
                        <option key={p.id} value={p.id}>{p.title || p.name}</option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Client Name *</label>
                    <input 
                      type="text" 
                      value={newAssignment.clientName || ''}
                      onChange={e => setNewAssignment({...newAssignment, clientName: e.target.value})}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                      placeholder="Enter external client or subcontractor company name"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* SECTION 3: Term Schedule & SAR Rates */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                3. Term Schedule & SAR Rates
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mobilization Start Date *</label>
                  <input 
                    type="date" 
                    value={newAssignment.startDate}
                    onChange={e => setNewAssignment({...newAssignment, startDate: e.target.value})}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expected Demobilization Date</label>
                  <input 
                    type="date" 
                    value={newAssignment.endDate || ''}
                    onChange={e => setNewAssignment({...newAssignment, endDate: e.target.value})}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {assignmentType === 'Project' ? 'Internal Cost Rate / Day (SAR)' : 'Client Rental Rate / Day (SAR)'}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">SAR</span>
                    <input 
                      type="number" 
                      value={newAssignment.dailyRate || ''}
                      onChange={e => setNewAssignment({...newAssignment, dailyRate: Number(e.target.value)})}
                      placeholder="0.00"
                      className="w-full pl-14 pr-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
          
          <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-brand-border">
            <ActionButton
              type="button"
              variant="outline"
              onClick={() => setShowModal(false)}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="button"
              variant="primary"
              onClick={handleCreate}
              disabled={!newAssignment.equipmentId || !newAssignment.startDate || (assignmentType === 'Project' && !newAssignment.projectId) || (assignmentType === 'Rental' && !newAssignment.clientName)}
            >
              Confirm Mobilization Assignment
            </ActionButton>
          </div>
        </div>
      )}

      {/* Standardized Assignments Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {paginatedAssignments.map(assignment => {
          const eq = equipmentList.find(e => e.id === assignment.equipmentId);
          return (
            <div key={assignment.id} className="bg-brand-card border border-brand-border rounded-2xl p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-all">
              <div>
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h4 className="font-bold text-brand-text-primary text-sm">{eq?.name || 'Unknown Equipment'}</h4>
                    <span className="text-xs text-brand-purple font-mono font-bold mt-0.5 inline-block bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                      {eq?.code}
                    </span>
                  </div>
                  <StatusBadge 
                    status={assignment.status} 
                    variant={getStatusVariant(assignment.status)} 
                  />
                </div>
                
                <div className="space-y-2 mt-4 text-xs">
                  <div className="flex items-center gap-2 text-slate-700 font-medium">
                    <span className={`p-1 rounded-lg ${assignment.assignmentType === 'Project' ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'}`}>
                      {assignment.assignmentType === 'Project' ? <Building2 size={13} /> : <User size={13} />}
                    </span>
                    <span className="font-semibold text-brand-text-primary truncate">
                      {assignment.assignmentType === 'Project' ? assignment.projectName : assignment.clientName}
                    </span>
                  </div>
                  
                  <div className="flex items-center gap-2 text-brand-text-secondary font-mono tabular-nums">
                    <Calendar size={13} className="text-slate-400" />
                    <span>{assignment.startDate} to {assignment.endDate || 'Present (Active)'}</span>
                  </div>
                  
                  <div className="flex items-center gap-2 text-slate-600 mt-2 pt-3 border-t border-brand-border">
                    <span className="font-medium text-brand-text-secondary">Rate: </span>
                    <span className="font-mono font-bold text-brand-text-primary tabular-nums">
                      SAR {Number(assignment.dailyRate || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / day
                    </span>
                    <span className="text-[10px] ml-auto bg-slate-100 px-2 py-0.5 rounded font-bold text-slate-600 uppercase">
                      {assignment.assignmentType}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-brand-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {onSelectTab && (
                    <>
                      <button
                        onClick={() => onSelectTab('usage')}
                        className="px-2 py-1 text-xs font-semibold bg-indigo-50 text-brand-purple hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                        title="Log Engine Usage"
                      >
                        Usage
                      </button>
                      <button
                        onClick={() => onSelectTab('maintenance')}
                        className="px-2 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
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
          <div className="col-span-full p-12 text-center bg-brand-card border border-brand-border rounded-2xl text-slate-400 shadow-xs">
            No assignments match the selected filter criteria.
          </div>
        )}
      </div>

      {filteredAssignments.length > 0 && (
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={filteredAssignments.length}
          pageSize={pageSize}
          onPageChange={page => setCurrentPage(page)}
        />
      )}
    </div>
  );
}
