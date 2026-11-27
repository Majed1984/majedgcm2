import React, { useState, useEffect } from 'react';
import { Clock, Search, Plus, User, Building2, CheckCircle } from 'lucide-react';
import axios from 'axios';
import { FleetEquipment, FleetAssignment, FleetUsageLog } from './types';
import { FleetAPI } from './api';
import { hasPermission } from '../../lib/erp-engines';

interface UsageTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
}

export default function UsageTab({ onSelectTab }: UsageTabProps) {
  const [logs, setLogs] = useState<FleetUsageLog[]>([]);
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  
  const [showModal, setShowModal] = useState(false);
  const [newLog, setNewLog] = useState<Partial<FleetUsageLog>>({
    equipmentId: '',
    projectId: '',
    date: new Date().toISOString().split('T')[0],
    engineHours: 8,
    operatorName: '',
    status: 'Draft'
  });

  const activeRole = localStorage.getItem('gcm_user_role') || localStorage.getItem('activeRole') || 'Admin';
  const canApproveUsage = hasPermission(activeRole, 'fleet', 'approve') || hasPermission(activeRole, 'fleet', 'edit');

  const fetchUsageData = () => {
    FleetAPI.getUsageLogs().then(setLogs);
    FleetAPI.getEquipment().then(setEquipmentList);
    FleetAPI.getAssignments().then(setAssignments);
  };

  useEffect(() => {
    fetchUsageData();
    axios.get('/api/projects?pageSize=500')
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : (res.data?.items || []);
        setProjects(list);
      })
      .catch(() => setProjects([]));
  }, []);

  const handleApproveUsage = async (logId: string) => {
    try {
      await axios.put(`/api/fleet/usage/${logId}`, { status: 'APPROVED' });
      fetchUsageData();
    } catch (err) {
      console.error('Failed to approve fleet usage log:', err);
    }
  };

  const handleCreate = () => {
    if (!newLog.equipmentId || !newLog.date || !newLog.engineHours) return;

    const log: FleetUsageLog = {
      id: Date.now().toString(),
      equipmentId: newLog.equipmentId,
      projectId: newLog.projectId || undefined,
      date: newLog.date,
      engineHours: newLog.engineHours,
      operatorName: newLog.operatorName || '',
      status: 'Submitted'
    };

    FleetAPI.addUsageLog(log, assignments).then(() => FleetAPI.getUsageLogs().then(setLogs));
    setShowModal(false);
    setNewLog({ equipmentId: '', date: new Date().toISOString().split('T')[0], engineHours: 8, operatorName: '', status: 'Draft' });
  };

  const handleEquipmentChange = (eqId: string) => {
    // Find active assignment for this equipment
    const activeAssignment = assignments.find(a => a.equipmentId === eqId && a.status === 'Active');
    setNewLog({
      ...newLog,
      equipmentId: eqId,
      projectId: activeAssignment?.assignmentType === 'Project' ? activeAssignment.projectId : undefined,
    });
  };

  const totalLogsCount = logs.length;
  const totalEngineHours = logs.reduce((sum, l) => sum + (Number(l.engineHours) || 0), 0);
  const approvedCount = logs.filter(l => l.status === 'Approved' || l.status === 'Invoiced').length;

  const filteredLogs = logs.filter(log => {
    const eq = equipmentList.find(e => e.id === log.equipmentId);
    const matchesSearch = 
      log.operatorName?.toLowerCase().includes(searchTerm.toLowerCase()) || 
      eq?.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
      eq?.code.toLowerCase().includes(searchTerm.toLowerCase());

    if (!matchesSearch) return false;
    if (statusFilter === 'ALL') return true;
    return log.status === statusFilter;
  });

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Usage Logs</span>
            <span className="p-2 rounded-xl bg-slate-100 text-slate-700">
              <Clock size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalLogsCount}</div>
          <p className="text-xs text-slate-400 mt-1">Daily machine logs recorded</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Cumulative Engine Hours</span>
            <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
              <Clock size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{totalEngineHours.toLocaleString()} hrs</div>
          <p className="text-xs text-indigo-600 font-medium mt-1">Total operational running time</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Approved / Invoiced</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <Clock size={16} />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 font-mono tabular-nums">{approvedCount}</div>
          <p className="text-xs text-emerald-600 font-medium mt-1">Ready for cost control & billing</p>
        </div>
      </div>

      {/* Header and Filter Controls */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input 
            type="text" 
            placeholder="Search usage logs by operator or equipment..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all bg-white"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200/80 text-xs font-medium">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'Draft', label: 'Draft' },
              { id: 'Submitted', label: 'Submitted' },
              { id: 'Approved', label: 'Approved' },
              { id: 'Invoiced', label: 'Invoiced' }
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
            <Plus size={16} /> Log Usage
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-slate-50/80 text-xs text-slate-600 border-b border-slate-200 uppercase tracking-wider font-bold">
              <tr>
                <th className="px-5 py-3.5">Operating Date</th>
                <th className="px-5 py-3.5">Equipment Asset</th>
                <th className="px-5 py-3.5">Assignment Context</th>
                <th className="px-5 py-3.5 text-right">Engine Hours</th>
                <th className="px-5 py-3.5">Operator</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.map(log => {
                const eq = equipmentList.find(e => e.id === log.equipmentId);
                const assignment = assignments.find(a => a.assignmentType === 'Project' && a.projectId === log.projectId);
                const linkedProject = projects.find(p => p.id === log.projectId);
                
                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5 font-medium text-slate-900 font-mono tabular-nums">
                      {log.date}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="font-bold text-slate-900 block">{eq?.name || 'Equipment'}</span>
                      <span className="font-mono text-xs text-indigo-700 font-bold block mt-0.5">{eq?.code}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      {assignment ? (
                        <div className="flex items-center gap-1.5 text-xs text-slate-700">
                          <span className={`p-1 rounded-md ${assignment.assignmentType === 'Project' ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'}`}>
                            {assignment.assignmentType === 'Project' ? <Building2 size={12} /> : <User size={12} />}
                          </span>
                          <span className="font-semibold">
                            {assignment.assignmentType === 'Project' ? (assignment.projectName || linkedProject?.title || linkedProject?.name) : assignment.clientName}
                          </span>
                        </div>
                      ) : linkedProject ? (
                        <div className="flex items-center gap-1.5 text-xs text-slate-700">
                          <span className="p-1 rounded-md bg-indigo-50 text-indigo-600">
                            <Building2 size={12} />
                          </span>
                          <span className="font-semibold">
                            {linkedProject.title || linkedProject.name}
                          </span>
                        </div>
                      ) : <span className="text-xs text-slate-400 italic">Unassigned (Yard / Overhead)</span>}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {Number(log.engineHours).toFixed(1)} hrs
                    </td>
                    <td className="px-5 py-3.5 text-slate-700 font-medium">
                      {log.operatorName || '-'}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                        log.status === 'Approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                        log.status === 'Submitted' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                        log.status === 'Invoiced' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                        'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}>
                        {log.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canApproveUsage && (log.status === 'Draft' || log.status === 'Submitted') && (
                          <button
                            onClick={() => handleApproveUsage(log.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs cursor-pointer"
                            title="Approve Usage Log & Generate Invoice-Ready Record"
                          >
                            <CheckCircle size={12} />
                            Approve
                          </button>
                        )}
                        {onSelectTab && (
                          <button
                            onClick={() => onSelectTab('maintenance')}
                            className="px-2.5 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors"
                            title="Schedule Service Check"
                          >
                            Service
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-400">
                    No usage logs match the filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-xs mt-6 animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-brand-border mb-5">
            <div>
              <h3 className="text-base font-bold text-brand-text-primary">Log Machinery Daily Usage & Engine Operating Hours</h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">Record running hours, operator allocation, and project cost attribution</p>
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Equipment *</label>
                <select
                  value={newLog.equipmentId}
                  onChange={e => handleEquipmentChange(e.target.value)}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                >
                  <option value="">Select Equipment...</option>
                  {equipmentList.map(e => (
                    <option key={e.id} value={e.id}>{e.code} - {e.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Project Site</label>
                <select
                  value={newLog.projectId || ''}
                  onChange={e => setNewLog({ ...newLog, projectId: e.target.value || undefined })}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                >
                  <option value="">Yard / General Overhead</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.code ? `${p.code} - ${p.title || p.name}` : (p.title || p.name)}</option>
                  ))}
                </select>
              </div>
            </div>

            {newLog.equipmentId && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <p className="font-bold text-slate-800">Current Assignment Context</p>
                {newLog.projectId ? (
                  (() => {
                    const a = assignments.find(x => x.assignmentType === 'Project' && x.projectId === newLog.projectId);
                    return a ? (
                      <p className="text-brand-text-secondary">
                        Automatically linking to {a.assignmentType === 'Project' ? 'internal project' : 'external rental'}: 
                        <strong className="text-brand-text-primary ml-1">{a.assignmentType === 'Project' ? a.projectName : a.clientName}</strong>
                      </p>
                    ) : null;
                  })()
                ) : (
                  <p className="text-slate-500 italic">No active assignment. This usage will be logged as overhead.</p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Operating Date *</label>
                <input 
                  type="date" 
                  value={newLog.date}
                  onChange={e => setNewLog({...newLog, date: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-brand-text-secondary mb-1">Engine Hours *</label>
                <input 
                  type="number" 
                  value={newLog.engineHours || ''}
                  onChange={e => setNewLog({...newLog, engineHours: Number(e.target.value)})}
                  placeholder="e.g. 8.0"
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                  step="0.5"
                  min="0"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-brand-text-secondary mb-1">Designated Equipment Operator Name</label>
              <input 
                type="text" 
                value={newLog.operatorName || ''}
                onChange={e => setNewLog({...newLog, operatorName: e.target.value})}
                className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand-purple bg-white"
                placeholder="e.g. Ahmed Ali / Tareq Mansour"
              />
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
              disabled={!newLog.equipmentId || !newLog.date || !newLog.engineHours}
              className="px-5 py-2 bg-brand-purple text-white rounded-lg text-sm font-bold disabled:opacity-50 hover:bg-brand-purple/90 transition-colors shadow-xs"
            >
              Record Usage Log
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
