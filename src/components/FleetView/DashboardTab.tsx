import React, { useState, useEffect } from 'react';
import { 
  Truck, ClipboardCheck, ArrowRight, ShieldCheck, Fuel,
  Clock, AlertTriangle, AlertCircle, Sparkles, ChevronRight, CheckCircle2, RotateCcw, Calendar, Building2, User
} from 'lucide-react';
import { 
  FleetEquipment, FleetAssignment, FleetUsageLog, FleetActionItems,
  LongRunningAssignment, PendingUsageLog, UnavailableEquipment 
} from './types';
import { FleetAPI } from './api';

interface DashboardTabProps {
  onSelectTab?: (tab: 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance') => void;
}

export default function DashboardTab({ onSelectTab }: DashboardTabProps) {
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [usageLogs, setUsageLogs] = useState<FleetUsageLog[]>([]);
  const [actionItems, setActionItems] = useState<FleetActionItems>({
    longRunningAssignments: [],
    pendingUsageLogs: [],
    unavailableEquipment: []
  });
  const [loadingActions, setLoadingActions] = useState(true);

  const loadData = () => {
    FleetAPI.getEquipment().then(setEquipmentList);
    FleetAPI.getAssignments().then(setAssignments);
    FleetAPI.getUsageLogs().then(setUsageLogs);
    setLoadingActions(true);
    FleetAPI.getActionItems()
      .then(res => {
        setActionItems(res || {
          longRunningAssignments: [],
          pendingUsageLogs: [],
          unavailableEquipment: []
        });
      })
      .catch(err => {
        console.error("Failed to load fleet action items", err);
      })
      .finally(() => {
        setLoadingActions(false);
      });
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleReturnAssignment = async (assignmentId: string) => {
    try {
      await FleetAPI.updateAssignment(assignmentId, { status: 'Returned' });
      loadData();
    } catch (err) {
      console.error("Failed to return equipment assignment", err);
    }
  };

  const availableEquipment = equipmentList.filter(e => e.status === 'Available');
  const activeAssignments = assignments.filter(a => a.status === 'Active');
  const projectAssignments = activeAssignments.filter(a => a.assignmentType === 'Project');
  const rentalAssignments = activeAssignments.filter(a => a.assignmentType === 'Rental');

  const totalPendingActions = (actionItems.longRunningAssignments?.length || 0) +
    (actionItems.pendingUsageLogs?.length || 0) +
    (actionItems.unavailableEquipment?.length || 0);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* ACTION CENTER HERO BANNER */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl p-6 text-white shadow-md relative overflow-hidden border border-slate-800">
        <div className="absolute right-0 top-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 mb-2">
              <Sparkles size={12} className="text-indigo-400" />
              Live Fleet & Heavy Machinery Operations
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">Fleet Operations & Action Center</h2>
            <p className="text-sm text-slate-300 mt-1 max-w-2xl">
              Surfacing assignments active &gt; 30 days, draft usage logs pending billing approval, and unavailable heavy equipment assets.
            </p>
          </div>
          
          <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md px-4 py-3 rounded-xl border border-white/10 shrink-0">
            <div className="w-10 h-10 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <AlertTriangle size={20} />
            </div>
            <div>
              <div className="text-2xl font-bold text-white leading-none">
                {loadingActions ? "..." : totalPendingActions}
              </div>
              <div className="text-[11px] text-slate-300 font-medium mt-0.5">Total Pending Actions</div>
            </div>
          </div>
        </div>
      </div>

      {/* 3 URGENCY-TIERED ACTION PANELS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* ACTION PANEL 1: Assignments Active > 30 Days */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col h-full hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 mb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
                <Clock size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  Assignments Active &gt; 30 Days
                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                    actionItems.longRunningAssignments.length > 0 ? "bg-amber-100 text-amber-700 font-bold" : "bg-slate-100 text-slate-600"
                  }`}>
                    {actionItems.longRunningAssignments.length}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500">Long-running field deployments</p>
              </div>
            </div>
            {onSelectTab && (
              <button 
                onClick={() => onSelectTab('assignments')}
                className="text-xs font-semibold text-amber-600 hover:text-amber-800 hover:underline flex items-center gap-0.5"
              >
                Assignments <ChevronRight size={13} />
              </button>
            )}
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
            {actionItems.longRunningAssignments.length === 0 ? (
              <div className="py-8 text-center bg-slate-50/50 rounded-xl border border-dashed border-slate-200 p-4">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500 mb-1.5" />
                <p className="text-xs font-semibold text-slate-700">No overdue field assignments</p>
                <p className="text-[11px] text-slate-400 mt-0.5">All active equipment deployments are within normal 30-day cycles.</p>
              </div>
            ) : (
              actionItems.longRunningAssignments.slice(0, 5).map((item) => (
                <div 
                  key={item.id}
                  className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-2.5 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                          {item.equipmentCode}
                        </span>
                        <h4 className="text-xs font-bold text-slate-800 truncate" title={item.equipmentName}>
                          {item.equipmentName}
                        </h4>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                        <span className={`inline-block w-1.5 h-1.5 rounded-full ${item.assignmentType === 'Project' ? 'bg-indigo-500' : 'bg-amber-500'}`} />
                        {item.assignmentType === 'Project' ? (item.projectName || 'Internal Project') : (item.clientName || 'Client Rental')}
                      </p>
                    </div>
                    
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded border uppercase bg-amber-50 text-amber-700 border-amber-200 shrink-0">
                      {item.daysActive} days active
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 bg-white px-2.5 py-1.5 rounded-lg border border-slate-100">
                    <span className="flex items-center gap-1 text-[11px] text-slate-500">
                      <Calendar size={12} className="text-slate-400" />
                      Since {item.startDate}
                    </span>
                    <span className="font-mono text-slate-700 font-semibold text-[11px]">
                      SR {item.dailyRate.toLocaleString()} / day
                    </span>
                  </div>

                  <div className="pt-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400">
                      Type: <span className="font-medium text-slate-600">{item.assignmentType}</span>
                    </span>
                    <button
                      onClick={() => handleReturnAssignment(item.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 px-2.5 py-1 rounded-lg shadow-xs transition-all"
                    >
                      <RotateCcw size={12} />
                      Return Equipment
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {actionItems.longRunningAssignments.length > 5 && onSelectTab && (
            <div className="pt-3 mt-2 border-t border-slate-100 text-center">
              <button 
                onClick={() => onSelectTab('assignments')}
                className="text-xs font-semibold text-amber-600 hover:text-amber-800"
              >
                + {actionItems.longRunningAssignments.length - 5} more long-running assignments →
              </button>
            </div>
          )}
        </div>

        {/* ACTION PANEL 2: Usage Logs Pending Invoicing */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col h-full hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 mb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                <Fuel size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  Usage Logs Pending Invoicing
                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                    actionItems.pendingUsageLogs.length > 0 ? "bg-indigo-100 text-indigo-700 font-bold" : "bg-slate-100 text-slate-600"
                  }`}>
                    {actionItems.pendingUsageLogs.length}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500">Draft logs requiring billing approval</p>
              </div>
            </div>
            {onSelectTab && (
              <button 
                onClick={() => onSelectTab('usage')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-0.5"
              >
                Usage Logs <ChevronRight size={13} />
              </button>
            )}
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
            {actionItems.pendingUsageLogs.length === 0 ? (
              <div className="py-8 text-center bg-slate-50/50 rounded-xl border border-dashed border-slate-200 p-4">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500 mb-1.5" />
                <p className="text-xs font-semibold text-slate-700">All usage logs processed</p>
                <p className="text-[11px] text-slate-400 mt-0.5">No draft equipment hours pending approval.</p>
              </div>
            ) : (
              actionItems.pendingUsageLogs.slice(0, 5).map((log) => (
                <div 
                  key={log.id}
                  className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-2.5 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                          {log.code}
                        </span>
                        <h4 className="text-xs font-bold text-slate-800 truncate" title={log.equipmentName}>
                          {log.equipmentName}
                        </h4>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Operator: <span className="text-slate-700 font-medium">{log.operatorName || 'Unassigned'}</span>
                      </p>
                    </div>
                    
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded border uppercase bg-indigo-50 text-indigo-700 border-indigo-200 shrink-0">
                      {log.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 bg-white px-2.5 py-1.5 rounded-lg border border-slate-100">
                    <span className="flex items-center gap-1 font-semibold text-slate-700">
                      <Clock size={12} className="text-slate-400" />
                      {log.hoursUsed} Engine Hrs
                    </span>
                    <span className="font-mono text-slate-700 font-bold">
                      SR {log.cost.toLocaleString()}
                    </span>
                  </div>

                  <div className="pt-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400">
                      Log Date: {log.date}
                    </span>
                    {onSelectTab && (
                      <button
                        onClick={() => onSelectTab('usage')}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 rounded-lg shadow-xs transition-all"
                      >
                        <CheckCircle2 size={12} />
                        Review & Approve
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {actionItems.pendingUsageLogs.length > 5 && onSelectTab && (
            <div className="pt-3 mt-2 border-t border-slate-100 text-center">
              <button 
                onClick={() => onSelectTab('usage')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
              >
                + {actionItems.pendingUsageLogs.length - 5} more logs awaiting approval →
              </button>
            </div>
          )}
        </div>

        {/* ACTION PANEL 3: Unavailable Equipment */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col h-full hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 mb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
                <ShieldCheck size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  Unavailable Equipment
                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                    actionItems.unavailableEquipment.length > 0 ? "bg-rose-100 text-rose-700 font-bold" : "bg-slate-100 text-slate-600"
                  }`}>
                    {actionItems.unavailableEquipment.length}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500">Machinery deployed or in maintenance</p>
              </div>
            </div>
            {onSelectTab && (
              <button 
                onClick={() => onSelectTab('assignments')}
                className="text-xs font-semibold text-rose-600 hover:text-rose-800 hover:underline flex items-center gap-0.5"
              >
                Assignments <ChevronRight size={13} />
              </button>
            )}
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
            {actionItems.unavailableEquipment.length === 0 ? (
              <div className="py-8 text-center bg-slate-50/50 rounded-xl border border-dashed border-slate-200 p-4">
                <CheckCircle2 size={24} className="mx-auto text-emerald-500 mb-1.5" />
                <p className="text-xs font-semibold text-slate-700">100% Fleet Available</p>
                <p className="text-[11px] text-slate-400 mt-0.5">All heavy machinery assets are currently in inventory.</p>
              </div>
            ) : (
              actionItems.unavailableEquipment.slice(0, 5).map((eq) => (
                <div 
                  key={eq.id}
                  className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-2.5 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-slate-700 bg-slate-200/80 px-1.5 py-0.5 rounded">
                          {eq.code}
                        </span>
                        <h4 className="text-xs font-bold text-slate-800 truncate" title={eq.name}>
                          {eq.name}
                        </h4>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Category: <span className="text-slate-700 font-medium">{eq.type}</span>
                      </p>
                    </div>
                    
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase shrink-0 ${
                      eq.status === 'Maintenance' 
                        ? 'bg-red-50 text-red-700 border-red-200' 
                        : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    }`}>
                      {eq.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 bg-white px-2.5 py-1.5 rounded-lg border border-slate-100">
                    <span className="text-[11px] text-slate-600 truncate max-w-[170px]">
                      {eq.assignmentInfo ? `${eq.assignmentInfo.type}: ${eq.assignmentInfo.target}` : 'Scheduled Maintenance'}
                    </span>
                    <span className="font-mono text-slate-700 font-semibold text-[11px]">
                      SR {eq.dailyRate.toLocaleString()} / day
                    </span>
                  </div>

                  <div className="pt-1 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400">
                      {eq.assignmentInfo?.daysActive ? `Deployed for ${eq.assignmentInfo.daysActive} days` : 'Status: ' + eq.status}
                    </span>
                    {eq.assignmentInfo?.id && (
                      <button
                        onClick={() => handleReturnAssignment(eq.assignmentInfo!.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 hover:text-rose-700 bg-slate-100 hover:bg-rose-50 border border-slate-200 px-2 py-0.5 rounded-lg transition-colors"
                      >
                        <RotateCcw size={11} />
                        Return
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {actionItems.unavailableEquipment.length > 5 && onSelectTab && (
            <div className="pt-3 mt-2 border-t border-slate-100 text-center">
              <button 
                onClick={() => onSelectTab('assignments')}
                className="text-xs font-semibold text-rose-600 hover:text-rose-800"
              >
                + {actionItems.unavailableEquipment.length - 5} more unavailable assets →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* STATS OVERVIEW CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          onClick={() => onSelectTab?.('equipment')}
          className="text-left bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-md hover:border-indigo-300 transition-all group"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Fleet Assets</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1 font-mono tracking-tight">{equipmentList.length}</h3>
              <p className="text-xs text-emerald-600 font-semibold mt-1 flex items-center gap-1">
                <CheckCircle2 size={13} /> {availableEquipment.length} Available in Yard
              </p>
            </div>
            <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl group-hover:scale-105 transition-transform">
              <Truck size={20} />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-indigo-600 group-hover:text-indigo-800">
            <span>Manage Equipment Directory</span>
            <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
          </div>
        </button>

        <button
          onClick={() => onSelectTab?.('assignments')}
          className="text-left bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-md hover:border-emerald-300 transition-all group"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">On Project (Internal)</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1 font-mono tracking-tight">{projectAssignments.length}</h3>
              <p className="text-xs text-slate-500 font-medium mt-1">Active site deployments</p>
            </div>
            <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl group-hover:scale-105 transition-transform">
              <ClipboardCheck size={20} />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-emerald-600 group-hover:text-emerald-800">
            <span>View Project Assignments</span>
            <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
          </div>
        </button>

        <button
          onClick={() => onSelectTab?.('assignments')}
          className="text-left bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-md hover:border-amber-300 transition-all group"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">On Rental (External)</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1 font-mono tracking-tight">{rentalAssignments.length}</h3>
              <p className="text-xs text-amber-600 font-semibold mt-1">Commercial client contracts</p>
            </div>
            <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl group-hover:scale-105 transition-transform">
              <ArrowRight size={20} />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-amber-600 group-hover:text-amber-800">
            <span>Manage Rental Contracts</span>
            <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
          </div>
        </button>
        
        <button
          onClick={() => onSelectTab?.('maintenance')}
          className="text-left bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-md hover:border-rose-300 transition-all group"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">In Maintenance</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1 font-mono tracking-tight">{equipmentList.filter(e => e.status === 'Maintenance').length}</h3>
              <p className="text-xs text-rose-600 font-semibold mt-1">Requires technical service</p>
            </div>
            <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl group-hover:scale-105 transition-transform">
              <ShieldCheck size={20} />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-rose-600 group-hover:text-rose-800">
            <span>Open Maintenance Hub</span>
            <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
          </div>
        </button>
      </div>

      {/* FLEET DIRECTORY QUICK JUMP & CATEGORY COMPOSITION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Category Breakdown */}
        <div className="lg:col-span-1 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Asset Category Distribution</h3>
              <p className="text-xs text-slate-500 mt-0.5">Fleet balance across machine classes</p>
            </div>
            <span className="text-xs font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
              {equipmentList.length} Units
            </span>
          </div>

          <div className="space-y-3">
            {[
              { cat: 'Earthmoving', count: equipmentList.filter(e => e.category === 'Earthmoving').length, color: 'bg-indigo-500' },
              { cat: 'Lifting', count: equipmentList.filter(e => e.category === 'Lifting').length, color: 'bg-emerald-500' },
              { cat: 'Transport', count: equipmentList.filter(e => e.category === 'Transport').length, color: 'bg-amber-500' },
              { cat: 'Generator', count: equipmentList.filter(e => e.category === 'Generator').length, color: 'bg-purple-500' },
              { cat: 'Other', count: equipmentList.filter(e => !['Earthmoving', 'Lifting', 'Transport', 'Generator'].includes(e.category)).length, color: 'bg-slate-400' },
            ].map(({ cat, count, color }) => {
              const pct = equipmentList.length > 0 ? Math.round((count / equipmentList.length) * 100) : 0;
              return (
                <div key={cat} className="space-y-1">
                  <div className="flex justify-between text-xs font-medium text-slate-700">
                    <span>{cat}</span>
                    <span className="font-mono text-slate-500">{count} ({pct}%)</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100">
            <button
              onClick={() => onSelectTab?.('equipment')}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-semibold text-xs rounded-xl transition-colors"
            >
              <Truck size={15} />
              Open Full Equipment Directory →
            </button>
          </div>
        </div>

        {/* Fleet Workflow Navigation Hub */}
        <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Fleet Operational Workflow Modules</h3>
              <p className="text-xs text-slate-500 mt-0.5">Quick access to lifecycle dispatch, usage tracking & asset maintenance</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div 
              onClick={() => onSelectTab?.('equipment')}
              className="p-4 rounded-xl border border-slate-200/80 hover:border-indigo-300 hover:bg-indigo-50/30 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl group-hover:scale-105 transition-transform">
                  <Truck size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-indigo-700 transition-colors">
                    1. Equipment Directory
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Manage fleet registry, register heavy machinery, set daily cost & rental rates in SAR.
                  </p>
                </div>
              </div>
            </div>

            <div 
              onClick={() => onSelectTab?.('assignments')}
              className="p-4 rounded-xl border border-slate-200/80 hover:border-emerald-300 hover:bg-emerald-50/30 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl group-hover:scale-105 transition-transform">
                  <ClipboardCheck size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-emerald-700 transition-colors">
                    2. Assignments & Rentals
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mobilize machinery to site projects, assign operators, or execute external client rentals.
                  </p>
                </div>
              </div>
            </div>

            <div 
              onClick={() => onSelectTab?.('usage')}
              className="p-4 rounded-xl border border-slate-200/80 hover:border-amber-300 hover:bg-amber-50/30 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl group-hover:scale-105 transition-transform">
                  <Clock size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-amber-700 transition-colors">
                    3. Daily Usage & Fuel Logs
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Record operating engine hours, fuel liters consumed, and approve pending shift logs.
                  </p>
                </div>
              </div>
            </div>

            <div 
              onClick={() => onSelectTab?.('maintenance')}
              className="p-4 rounded-xl border border-slate-200/80 hover:border-rose-300 hover:bg-rose-50/30 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl group-hover:scale-105 transition-transform">
                  <ShieldCheck size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 group-hover:text-rose-700 transition-colors">
                    4. Maintenance & Service
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Preventative maintenance schedules, breakdown work orders, parts, and repair spend in SAR.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

