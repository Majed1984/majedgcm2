import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { loadOptions } from "../../lib/loadOptions";
import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { 
  ArrowLeft, 
  Users, 
  Calendar, 
  Building2, 
  Clock, 
  Plus, 
  ShieldCheck, 
  CheckCircle2, 
  AlertCircle, 
  PlayCircle, 
  RefreshCw, 
  UserX, 
  UserPlus, 
  Trash2,
  Phone,
  Car,
  FileText,
  BadgeCheck,
  MapPin,
  ArrowRight,
  UserCheck,
  Send,
  AlertTriangle
} from 'lucide-react';
import { formatSafe } from '../../lib/dateUtils';
import { apiFetch } from '../../lib/apiFetch';
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep,
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  ActionButton 
} from '../SharedComponents';

export default function DeploymentGroupDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [group, setGroup] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [allWorkers, setAllWorkers] = useState<any[]>([]);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // Substitutions, Add Worker & Crew Transfer
  const [substituteTargetWorkerId, setSubstituteTargetWorkerId] = useState<string | null>(null);
  const [substituteSelectedWorkerId, setSubstituteSelectedWorkerId] = useState("");
  const [substitutionReason, setSubstitutionReason] = useState("");
  const [showAddWorker, setShowAddWorker] = useState(false);
  const [addWorkerId, setAddWorkerId] = useState("");
  const [transferWorkerId, setTransferWorkerId] = useState<string | null>(null);
  const [transferTargetGroupId, setTransferTargetGroupId] = useState("");
  const [allGroups, setAllGroups] = useState<any[]>([]);

  const activeRole = sessionRoleValue() || "Viewer";

  useEffect(() => {
    loadOptions("/api/manpower/deployment-groups").then(setAllGroups).catch(error => setErrorMessage(error.message));
  }, [activeRole]);

  const handleAddWorkerToCrew = async () => {
    if (!addWorkerId) return;
    setActionLoading(true);
    setErrorMessage("");
    setSuccessMessage("");
    try {
      const res = await apiFetch(`/api/manpower/deployment-groups/${id}/workers/bulk-add`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify({ worker_ids: [addWorkerId] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add worker to crew.");
      setSuccessMessage("Worker added to crew roster and mobilization clearance initiated.");
      setShowAddWorker(false);
      setAddWorkerId("");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to add worker.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleReleaseWorker = async (workerId: string) => {
    setActionLoading(true);
    setErrorMessage("");
    setSuccessMessage("");
    try {
      const res = await apiFetch(`/api/manpower/deployment-groups/${id}/workers/bulk-remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify({ worker_ids: [workerId], reason: "Released from crew roster" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to release worker.");
      setSuccessMessage("Worker released from crew roster and returned to available pool.");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to release worker.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleTransferWorker = async () => {
    if (!transferWorkerId || !transferTargetGroupId) return;
    setActionLoading(true);
    setErrorMessage("");
    setSuccessMessage("");
    try {
      const res = await apiFetch(`/api/manpower/deployment-groups/${id}/workers/${transferWorkerId}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify({ target_deployment_group_id: transferTargetGroupId, reason: "Operational site transfer" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to transfer worker.");
      setSuccessMessage(`Worker transferred to crew ${data.targetGroupCode || "target"} with new mobilization gate.`);
      setTransferWorkerId(null);
      setTransferTargetGroupId("");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to transfer worker.");
    } finally {
      setActionLoading(false);
    }
  };

  const fetchDetails = () => {
    setLoading(true);
    setErrorMessage("");
    
    Promise.all([
      apiFetch(`/api/manpower/deployment-groups/${id}`, {
        headers: { "x-user-role": activeRole }
      }).then((res) => {
        if (!res.ok) throw new Error("Deployment group not found");
        return res.json();
      }),
      loadOptions("/api/manpower/workers")
    ])
      .then(([groupData, workersData]) => {
        setGroup(groupData);
        const workerList = workersData;
        setAllWorkers(workerList);
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setErrorMessage("Failed to load deployment group details or resources.");
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchDetails();
  }, [id, activeRole]);

  const handleStatusTransition = async (action: string) => {
    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");
      const res = await apiFetch(`/api/manpower/deployment-groups/${id}/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to perform ${action} transition.`);
      }
      setSuccessMessage(`Deployment group status successfully updated: ${action.toUpperCase()}`);
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "An unexpected error occurred during status transition.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleSubstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!substituteTargetWorkerId || !substituteSelectedWorkerId || !substitutionReason) {
      setErrorMessage("Please complete all substitution form fields.");
      return;
    }
    try {
      setActionLoading(true);
      setErrorMessage("");
      setSuccessMessage("");
      const res = await apiFetch(`/api/manpower/deployment-groups/${id}/workers/${substituteTargetWorkerId}/replace`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          replacement_worker_id: substituteSelectedWorkerId,
          reason: substitutionReason
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to complete worker substitution.");
      }
      setSuccessMessage("Worker successfully substituted with replacement and audit records logged.");
      setSubstituteTargetWorkerId(null);
      setSubstituteSelectedWorkerId("");
      setSubstitutionReason("");
      fetchDetails();
    } catch (err: any) {
      setErrorMessage(err.message || "An error occurred during worker substitution.");
    } finally {
      setActionLoading(false);
    }
  };

  // 5-step Workflow Stepper calculation
  const workflowSteps = useMemo<WorkflowStep[]>(() => {
    const st = String(group?.status || 'DRAFT').toUpperCase();
    const hasWorkers = (group?.workers?.length || 0) > 0;
    const hasVehicle = Boolean(group?.vehiclePlate || group?.transportMode);
    const isDispatched = ['ACTIVE', 'DISPATCHED', 'ON_SITE', 'MOBILIZED'].includes(st);
    const isDemobilized = ['COMPLETED', 'DEMOBILIZED', 'RELEASED', 'CANCELLED', 'CLOSED'].includes(st);

    return [
      {
        id: 'formation',
        label: '1. Group Formation',
        title: 'Step 1: Group Formation',
        description: 'Requisition & Supervisor',
        state: 'completed',
        href: '/manpower/deployment-groups'
      },
      {
        id: 'roster',
        label: '2. Roster Assignment',
        title: 'Step 2: Roster Assignment',
        description: `${group?.workers?.length || 0} Workers Assigned`,
        state: hasWorkers ? (isDispatched || isDemobilized ? 'completed' : 'current') : 'current'
      },
      {
        id: 'logistics',
        label: '3. Logistics & Clearance',
        title: 'Step 3: Logistics & Transport',
        description: hasVehicle ? 'Vehicle Allocated' : 'Site Mobilization',
        state: isDispatched || isDemobilized ? 'completed' : 'upcoming'
      },
      {
        id: 'dispatch',
        label: '4. Dispatch & On-Site',
        title: 'Step 4: Dispatch & Site Gate',
        description: isDispatched ? 'Active On-Site' : (isDemobilized ? 'Dispatched' : 'Pending Dispatch'),
        state: isDispatched ? 'current' : (isDemobilized ? 'completed' : 'upcoming')
      },
      {
        id: 'demobilization',
        label: '5. Demobilization',
        title: 'Step 5: Shift Demobilization',
        description: isDemobilized ? 'Demobilized / Closed' : 'Scheduled Release',
        state: isDemobilized ? 'completed' : 'upcoming'
      }
    ];
  }, [group]);

  if (loading) {
    return (
      <div className="w-full min-h-[300px] flex flex-col items-center justify-center p-12">
        <div className="w-8 h-8 border-4 border-purple-200 border-t-purple-700 rounded-full animate-spin mb-3"></div>
        <p className="text-xs text-slate-500 font-medium">Loading deployment group dossier...</p>
      </div>
    );
  }

  if (!group) {
    return (
      <div className="w-full p-6 flex items-center justify-center">
        <div className="bg-white p-8 rounded-xl border border-slate-200 text-center max-w-md shadow-sm">
          <AlertCircle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-slate-800">Deployment Group Not Found</h2>
          <p className="text-xs text-slate-500 mt-1 mb-6">
            The requested crew ID does not exist or has been archived.
          </p>
          <ActionButton
            label="Return to Deployment Groups"
            variant="secondary"
            onClick={() => navigate("/manpower/deployment-groups")}
          />
        </div>
      </div>
    );
  }

  const code = group.groupCode || group.code || `DG-${group.id?.substring?.(0, 6) || group.id}`;
  const workerList = group.workers || [];
  const loadMoreRoster = async () => {
    setActionLoading(true);
    try {
      const page=(group.rosterWindow?.page || 1)+1;
      const response=await apiFetch(`/api/manpower/deployment-groups/${id}?rosterPage=${page}`);
      if(!response.ok)throw new Error("Could not load the next roster page.");
      const next=await response.json();
      setGroup((current: any)=>({...current,workers:[...new Map([...current.workers,...next.workers].map((member:any)=>[member.id,member])).values()],rosterWindow:next.rosterWindow}));
    } catch (error:any){setErrorMessage(error.message);} finally {setActionLoading(false);}
  };
  const groupStatus = String(group.status || 'DRAFT').toUpperCase();
  const isDispatched = ['ACTIVE', 'DISPATCHED', 'ON_SITE', 'MOBILIZED'].includes(groupStatus);
  const isDemobilized = ['COMPLETED', 'DEMOBILIZED', 'RELEASED', 'CANCELLED', 'CLOSED'].includes(groupStatus);
  const supervisorDisplay = group.supervisorName || group.supervisor_id || group.supervisor || "Unassigned";
  const clientDisplay = group.manpower_requirement?.client?.name || group.clientName || group.client || group.projectName || "Contract Site";
  const siteDisplay = group.site_location || group.siteName || group.worksite || group.location || "Central Worksite";
  const shiftDisplay = group.shift_type ? `${group.shift_type} (${group.standard_hours_per_day || 8}h)` : (group.shift || "Day Shift (8h)");
  const startDateVal = group.start_date || group.startDate;
  const reqIdVal = group.manpower_requirement_id || group.requirementId;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Messages */}
      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Header Dossier Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <PageBreadcrumb items={[
              { label: "Logistics & Resources", href: "/manpower" },
              { label: "Crews & Mobilization", href: "/manpower/deployment-groups" },
              { label: code }
            ]} />
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 rounded-md border border-purple-200">
                {code}
              </span>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                {group.name || group.groupName || "Standard Crew Group"}
              </h1>
              <StatusBadge status={groupStatus} />
            </div>
            <p className="text-xs text-slate-500">
              {group.tradeScope || group.tradeCategory || group.description || "Multi-trade operational deployment roster for site works."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/manpower/deployment-groups"
              className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to List
            </Link>

            {!isDemobilized && (
              <button
                type="button"
                onClick={() => setShowAddWorker(v => !v)}
                className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 transition-colors flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Worker
              </button>
            )}

            {/* Status transition actions */}
            {!isDispatched && !isDemobilized && (
              <ActionButton
                label={actionLoading ? "Dispatching..." : "Dispatch Crew to Site"}
                icon={PlayCircle}
                variant="primary"
                onClick={() => handleStatusTransition("dispatch")}
                disabled={actionLoading || !workerList.some((m:any) => m.status === "ACTIVE")}
              />
            )}

            {isDispatched && !isDemobilized && (
              <>
                <ActionButton
                  label="Pause Crew"
                  variant="outline"
                  onClick={() => handleStatusTransition("pause")}
                  disabled={actionLoading}
                />
                <ActionButton
                  label={actionLoading ? "Demobilizing..." : "Demobilize Crew"}
                  icon={CheckCircle2}
                  variant="secondary"
                  onClick={() => handleStatusTransition("demobilize")}
                  disabled={actionLoading}
                />
              </>
            )}

            <Link
              to={`/manpower/deployment-groups/${id}/edit`}
              className="px-3 py-1.5 text-xs font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 rounded-lg transition-colors flex items-center gap-1.5 border border-purple-200"
            >
              Edit Parameters
            </Link>
          </div>
        </div>

        {/* Inline Add Worker from Pool Panel */}
        {showAddWorker && (
          <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-xl flex flex-col sm:flex-row items-center gap-3">
            <select
              value={addWorkerId}
              onChange={(e) => setAddWorkerId(e.target.value)}
              className="flex-1 px-3 py-2 text-xs bg-white border border-indigo-300 rounded-lg"
            >
              <option value="">-- Select Available Worker to Add to Crew --</option>
              {allWorkers
                .filter((w: any) => !workerList.some((m: any) => m.status === "ACTIVE" && (m.worker_id === w.id || m.worker?.id === w.id)))
                .map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.full_name} ({w.code} • {w.trade || "General"})
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={actionLoading || !addWorkerId}
              onClick={handleAddWorkerToCrew}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-50"
            >
              Add to Crew
            </button>
          </div>
        )}

        {/* Inline Transfer Worker Panel */}
        {transferWorkerId && (
          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-col sm:flex-row items-center gap-3">
            <span className="text-xs font-bold text-blue-900">Transfer Worker to Crew:</span>
            <select
              value={transferTargetGroupId}
              onChange={(e) => setTransferTargetGroupId(e.target.value)}
              className="flex-1 px-3 py-2 text-xs bg-white border border-blue-300 rounded-lg"
            >
              <option value="">-- Select Target Crew --</option>
              {allGroups.filter((g: any) => g.id !== id).map((g: any) => (
                <option key={g.id} value={g.id}>{g.code} - {g.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={actionLoading || !transferTargetGroupId}
              onClick={handleTransferWorker}
              className="px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
            >
              Confirm Transfer
            </button>
            <button
              type="button"
              onClick={() => { setTransferWorkerId(null); setTransferTargetGroupId(""); }}
              className="px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Crew Metadata Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">Crew Supervisor</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <UserCheck className="w-3.5 h-3.5 text-slate-500" />
              {supervisorDisplay}
            </div>
            {group.coordinator_id && (
              <span className="text-[11px] text-slate-500">HSE: {group.coordinator_id}</span>
            )}
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Client & Worksite</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Building2 className="w-3.5 h-3.5 text-slate-500" />
              {clientDisplay}
            </div>
            <span className="text-[11px] text-slate-500 flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              {siteDisplay}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Shift & Hours</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              {shiftDisplay}
            </div>
            {startDateVal && (
              <span className="text-[11px] text-slate-500">
                Deploy: {formatSafe(startDateVal, 'dd MMM yyyy')}
              </span>
            )}
          </div>

          <div>
            <span className="text-slate-400 block text-[11px]">Source Requisition / Logistics</span>
            <div className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5">
              <Car className="w-3.5 h-3.5 text-slate-500" />
              {group.manpower_requirement?.code || group.vehiclePlate || "Site Mobilization"}
            </div>
            {group.manpower_requirement?.contract?.code && (
              <span className="text-[11px] text-slate-500 font-mono">
                Contract: {group.manpower_requirement.contract.code}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Persistent 5-Step Stepper */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <WorkflowStepper steps={workflowSteps} currentStepId="roster" title="Deployment Lifecycle Stage Gate" />
      </div>

      {/* KPI Metric Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Assigned Roster"
          value={group.rosterWindow?.total ?? workerList.length}
          icon={Users}
          color="purple"
        />
        <SummaryCard
          title="Supervision Link"
          value={group.supervisorName ? "Assigned" : "Pending"}
          icon={UserCheck}
          color="blue"
        />
        <SummaryCard
          title="Transport Status"
          value={group.vehiclePlate ? "Allocated" : "Unassigned"}
          icon={Car}
          color="amber"
        />
        <SummaryCard
          title="Gate Pass Clearance"
          value={isDispatched ? "Approved" : "Pending Dispatch"}
          icon={ShieldCheck}
          color="green"
        />
      </SummaryCardGrid>

      {/* Inline Substitution Form (Zero Modals) */}
      {substituteTargetWorkerId && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-4 animate-fade-in shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <RefreshCw className="w-5 h-5 text-amber-700" />
              <h3 className="font-bold text-slate-900 text-sm">
                Substitute Worker in Crew Roster
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setSubstituteTargetWorkerId(null);
                setSubstituteSelectedWorkerId("");
                setSubstitutionReason("");
              }}
              className="text-xs font-semibold text-slate-500 hover:text-slate-700"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleSubstitution} className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Target Worker to Replace
              </label>
              <div className="p-2 bg-white rounded-lg border border-amber-300 text-xs font-medium text-slate-800">
                {workerList.find((m: any) => (m.worker_id === substituteTargetWorkerId || m.id === substituteTargetWorkerId || m.worker?.id === substituteTargetWorkerId))?.worker?.full_name || 
                 workerList.find((m: any) => (m.worker_id === substituteTargetWorkerId || m.id === substituteTargetWorkerId || m.worker?.id === substituteTargetWorkerId))?.name || 
                 "Selected Worker"}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Replacement Worker *
              </label>
              <select
                value={substituteSelectedWorkerId}
                onChange={(e) => setSubstituteSelectedWorkerId(e.target.value)}
                required
                className="w-full p-2 bg-white rounded-lg border border-amber-300 text-xs focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
              >
                <option value="">Select candidate replacement worker...</option>
                {allWorkers
                  .filter((w: any) => !workerList.some((m: any) => (m.worker_id === w.id || m.id === w.id || m.worker?.id === w.id)))
                  .map((w: any) => (
                    <option key={w.id} value={w.id}>
                      {w.full_name || w.name} ({w.trade_category || w.trade || "Tradesperson"}) - Iqama: {w.iqama_number || "Verified"}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Substitution Justification *
              </label>
              <input
                type="text"
                placeholder="e.g., Medical absence, site skill requirement"
                value={substitutionReason}
                onChange={(e) => setSubstitutionReason(e.target.value)}
                required
                className="w-full p-2 bg-white rounded-lg border border-amber-300 text-xs focus:ring-2 focus:ring-amber-500/20 focus:outline-none"
              />
            </div>

            <div className="md:col-span-3 flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSubstituteTargetWorkerId(null)}
                className="px-3 py-1.5 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionLoading || !substituteSelectedWorkerId || !substitutionReason}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg disabled:opacity-50 transition-colors shadow-sm"
              >
                {actionLoading ? "Processing Substitution..." : "Confirm Substitution"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Crew Roster Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-purple-700" />
            <h2 className="font-bold text-slate-900 text-sm">
              Crew Roster ({workerList.length} shown / {group.rosterWindow?.total ?? workerList.length} Personnel)
            </h2>
          </div>
          <span className="text-xs text-slate-400">
            Assigned to Shift: {group.shift || "Day Shift"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Worker Code & Name</th>
                <th className="py-3 px-4">Trade Specialization</th>
                <th className="py-3 px-4">Iqama / National ID</th>
                <th className="py-3 px-4">Nationality</th>
                <th className="py-3 px-4">Contact Phone</th>
                <th className="py-3 px-4">Assignment Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {workerList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No workers assigned to this crew"
                      description="Match candidates against the requisition requirements or assign individual workers to form this operational crew."
                      action={
                        <Link
                          to={reqIdVal ? `/manpower/requirements/${reqIdVal}/matching` : "/manpower/requirements"}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg shadow-sm"
                        >
                          Match Candidates
                        </Link>
                      }
                    />
                  </td>
                </tr>
              ) : (
                workerList.map((member: any, index: number) => {
                  const worker = member.worker || member;
                  const targetId = member.worker_id || member.id || worker.id;
                  const initials = (worker.full_name || worker.name || "W")
                    .split(" ")
                    .map((n: string) => n[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase();

                  return (
                    <tr key={index} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] flex-shrink-0">
                            {initials}
                          </div>
                          <div>
                            <Link 
                              to={`/manpower/workers/${worker.id}`}
                              className="font-semibold text-slate-800 hover:text-purple-700 hover:underline"
                            >
                              {worker.full_name || worker.name || "Unnamed Worker"}
                            </Link>
                            <div className="font-mono text-[11px] text-purple-600">
                              {worker.worker_code || worker.code || `WRK-${worker.id?.substring?.(0, 6)}`}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                          {worker.trade_category || worker.trade || "Tradesperson"}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 text-[11px]">
                        {worker.iqama_number || worker.iqama || "Verified"}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {worker.nationality || "Saudi / Expat"}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">
                        {worker.phone || "On Roster"}
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          {member.status || "Assigned"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {member.status === "ACTIVE" && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setSubstituteTargetWorkerId(targetId);
                                  setSubstituteSelectedWorkerId("");
                                  setSubstitutionReason("");
                                }}
                                className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-2 py-1 rounded border border-amber-200 transition-colors flex items-center gap-1"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Replace
                              </button>
                              <button
                                type="button"
                                onClick={() => setTransferWorkerId(targetId)}
                                className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded border border-blue-200 transition-colors flex items-center gap-1"
                              >
                                <ArrowRight className="w-3 h-3" />
                                Transfer
                              </button>
                              <button
                                type="button"
                                disabled={actionLoading}
                                onClick={() => handleReleaseWorker(targetId)}
                                className="text-[11px] font-semibold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 px-2 py-1 rounded border border-rose-200 transition-colors flex items-center gap-1"
                              >
                                <UserX className="w-3 h-3" />
                                Release
                              </button>
                            </>
                          )}
                          <Link
                            to={`/manpower/workers/${worker.id}`}
                            className="text-[11px] font-semibold text-slate-600 hover:text-purple-700 px-2 py-1 rounded hover:bg-slate-100 transition-colors"
                          >
                            Dossier
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {workerList.length < (group.rosterWindow?.total || 0) && <button type="button" disabled={actionLoading} onClick={loadMoreRoster} className="m-4 border rounded p-2">Load more crew members</button>}
      </div>
    </div>
  );
}
