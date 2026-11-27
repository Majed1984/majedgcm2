import React, { useState, useEffect } from 'react';
import { Clock, Search, Plus, User, Building2, CheckCircle2, AlertCircle } from 'lucide-react';
import { FleetEquipment, FleetAssignment, FleetUsageLog } from './types';
import { FleetAPI } from './api';
import { 
  SummaryCardGrid, SummaryCard, StatusBadge, ActionButton, Pagination 
} from '../SharedComponents';

interface UsageTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
  initialAction?: 'log' | null;
  onActionConsumed?: () => void;
}

export default function UsageTab({ onSelectTab, initialAction, onActionConsumed }: UsageTabProps) {
  const [logs, setLogs] = useState<FleetUsageLog[]>([]);
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;
  
  const [showModal, setShowModal] = useState(false);
  const [newLog, setNewLog] = useState<Partial<FleetUsageLog>>({
    equipmentId: '',
    date: new Date().toISOString().split('T')[0],
    engineHours: 8,
    operatorName: '',
    status: 'Draft'
  });

  const loadData = () => {
    FleetAPI.getUsageLogs().then(setLogs);
    FleetAPI.getEquipment().then(setEquipmentList);
    FleetAPI.getAssignments().then(setAssignments);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (initialAction === 'log') {
      setShowModal(true);
      onActionConsumed?.();
    }
  }, [initialAction]);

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

  const handleApproveLog = async (log: FleetUsageLog) => {
    try {
      await FleetAPI.updateUsageLog({ ...log, status: 'Approved' }, assignments);
      loadData();
    } catch (err) {
      console.error("Failed to approve usage log", err);
    }
  };

  const totalLogsCount = logs.length;
  const totalEngineHours = logs.reduce((sum, l) => sum + (Number(l.engineHours) || 0), 0);
  const approvedCount = logs.filter(l => l.status === 'Approved' || l.status === 'Invoiced').length;
  const pendingCount = logs.filter(l => l.status === 'Submitted' || l.status === 'Draft').length;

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

  // Paginated logs
  const totalPages = Math.ceil(filteredLogs.length / pageSize) || 1;
  const paginatedLogs = filteredLogs.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const getStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    if (status === 'Approved') return 'success';
    if (status === 'Submitted') return 'warning';
    if (status === 'Invoiced') return 'purple';
    return 'neutral';
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 4-Card Summary KPI Row */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Usage Logs"
          value={totalLogsCount}
          icon={Clock}
          color="purple"
        />
        <SummaryCard
          title="Cumulative Engine Hours"
          value={`${totalEngineHours.toLocaleString()} hrs`}
          icon={Clock}
          color="blue"
        />
        <SummaryCard
          title="Approved / Invoiced"
          value={approvedCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Pending Approval"
          value={pendingCount}
          icon={AlertCircle}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Header and Filter Controls */}
      <div className="bg-brand-card border border-brand-border rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input 
            type="text" 
            placeholder="Search usage logs by operator or equipment..."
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
              { id: 'Draft', label: 'Draft' },
              { id: 'Submitted', label: 'Submitted' },
              { id: 'Approved', label: 'Approved' },
              { id: 'Invoiced', label: 'Invoiced' }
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
            {showModal ? 'Close Form' : 'Log Usage'}
          </ActionButton>
        </div>
      </div>

      {/* Inline Usage Logging Form */}
      {showModal && (
        <div className="w-full bg-slate-50/50 rounded-2xl border border-brand-border p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-4 border-b border-brand-border mb-5">
            <div>
              <h3 className="text-base font-bold text-brand-text-primary">Log Machinery Daily Usage & Engine Operating Hours</h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">Record running hours, operator allocation, and project cost attribution</p>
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
            {/* Section 1: Equipment & Assignment Context */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                1. Equipment Asset & Assignment Linkage
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Equipment *</label>
                  <select
                    value={newLog.equipmentId}
                    onChange={e => handleEquipmentChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                  >
                    <option value="">Select Equipment...</option>
                    {equipmentList.map(e => (
                      <option key={e.id} value={e.id}>{e.code} - {e.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Operational Context</label>
                  <div className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-700 flex items-center min-h-[42px]">
                    {newLog.equipmentId ? (
                      newLog.projectId ? (
                        (() => {
                          const a = assignments.find(x => x.assignmentType === 'Project' && x.projectId === newLog.projectId);
                          return a ? (
                            <span className="font-semibold text-brand-purple flex items-center gap-1.5">
                              <Building2 size={13} />
                              Auto-linked to: {a.assignmentType === 'Project' ? a.projectName : a.clientName}
                            </span>
                          ) : <span className="text-slate-400 italic">Project site assignment</span>;
                        })()
                      ) : (
                        <span className="text-slate-400 italic">No active project assignment (Yard overhead)</span>
                      )
                    ) : (
                      <span className="text-slate-400 italic">Select equipment first</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: Operating Hours & Date */}
            <div className="border-b border-slate-200/60 pb-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                2. Shift Date & Engine Operating Hours
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Operating Date *</label>
                  <input 
                    type="date" 
                    value={newLog.date}
                    onChange={e => setNewLog({...newLog, date: e.target.value})}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Engine Hours *</label>
                  <input 
                    type="number" 
                    value={newLog.engineHours || ''}
                    onChange={e => setNewLog({...newLog, engineHours: Number(e.target.value)})}
                    placeholder="e.g. 8.0"
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold focus:border-indigo-600 focus:outline-none"
                    step="0.5"
                    min="0"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Operator Attribution */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-brand-purple mb-3">
                3. Operator Attribution & Notes
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Designated Equipment Operator Name</label>
                  <input 
                    type="text" 
                    value={newLog.operatorName || ''}
                    onChange={e => setNewLog({...newLog, operatorName: e.target.value})}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    placeholder="e.g. Ahmed Ali / Tareq Mansour"
                  />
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
              disabled={!newLog.equipmentId || !newLog.date || !newLog.engineHours}
            >
              Record Usage Log
            </ActionButton>
          </div>
        </div>
      )}

      {/* Standardized Usage Table */}
      <div className="bg-brand-card rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-brand-text-secondary border-b border-brand-border uppercase tracking-wider font-bold">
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
            <tbody className="divide-y divide-brand-border">
              {paginatedLogs.map(log => {
                const eq = equipmentList.find(e => e.id === log.equipmentId);
                const assignment = assignments.find(a => a.assignmentType === 'Project' && a.projectId === log.projectId);
                
                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5 font-medium text-brand-text-primary font-mono tabular-nums">
                      {log.date}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-bold text-brand-text-primary">{eq?.name || 'Equipment'}</div>
                      <span className="font-mono text-xs text-brand-purple font-bold inline-block bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 mt-0.5">
                        {eq?.code}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      {assignment ? (
                        <div className="flex items-center gap-1.5 text-xs text-slate-700">
                          <span className={`p-1 rounded-md ${assignment.assignmentType === 'Project' ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'}`}>
                            {assignment.assignmentType === 'Project' ? <Building2 size={12} /> : <User size={12} />}
                          </span>
                          <span className="font-semibold text-brand-text-primary">
                            {assignment.assignmentType === 'Project' ? assignment.projectName : assignment.clientName}
                          </span>
                        </div>
                      ) : <span className="text-xs text-slate-400 italic">Unassigned (Yard / Overhead)</span>}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold text-brand-purple tabular-nums">
                      {Number(log.engineHours).toFixed(1)} hrs
                    </td>
                    <td className="px-5 py-3.5 text-slate-700 font-medium">
                      {log.operatorName || '-'}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge 
                        status={log.status} 
                        variant={getStatusVariant(log.status)} 
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {log.status !== 'Approved' && log.status !== 'Invoiced' && (
                          <button
                            onClick={() => handleApproveLog(log)}
                            className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                            title="Approve for Billing"
                          >
                            Approve
                          </button>
                        )}
                        {onSelectTab && (
                          <button
                            onClick={() => onSelectTab('maintenance')}
                            className="px-2.5 py-1 text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg transition-colors cursor-pointer"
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

        {filteredLogs.length > 0 && (
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={filteredLogs.length}
            pageSize={pageSize}
            onPageChange={page => setCurrentPage(page)}
          />
        )}
      </div>
    </div>
  );
}
