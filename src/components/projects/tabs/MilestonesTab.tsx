import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useState } from "react";
import axios from "axios";
import { 
  Plus, X, ChevronDown, ChevronUp, Flag, CheckCircle2, 
  AlertCircle, Edit2, Save, Layers, Clock, Calendar 
} from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { hasPermission, shouldMask } from "../../../lib/erp-engines";

const getRole = () => sessionRoleValue() || "Viewer";

export default function MilestonesTab({ project, onUpdate }: { project: any, onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");
  const canEdit = hasPermission(role, "projects", "edit");

  const [expandedMs, setExpandedMs] = useState<string | null>(null);
  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const [activeStageFormMsId, setActiveStageFormMsId] = useState<string | null>(null);

  const [savingMs, setSavingMs] = useState(false);
  const [savingStage, setSavingStage] = useState(false);
  const [updatingStageId, setUpdatingStageId] = useState<string | null>(null);
  const [editingStageProgress, setEditingStageProgress] = useState<{ [id: string]: number }>({});

  const [msError, setMsError] = useState<string | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);

  // New Milestone Form State
  const [msForm, setMsForm] = useState({
    name: "",
    description: "",
    weight: 10,
    estimatedValue: 0,
    plannedStartDate: "",
    plannedEndDate: ""
  });

  // New Stage Form State
  const [stageForm, setStageForm] = useState({
    name: "",
    description: "",
    weight: 20,
    estimatedValue: 0,
    plannedStartDate: "",
    plannedEndDate: ""
  });

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msForm.name.trim()) {
      setMsError("Milestone name is required.");
      return;
    }
    setSavingMs(true);
    setMsError(null);
    try {
      await axios.post("/api/milestones", {
        projectId: project.id,
        name: msForm.name,
        description: msForm.description,
        weight: Number(msForm.weight) || 0,
        estimatedValue: Number(msForm.estimatedValue) || 0,
        plannedStartDate: msForm.plannedStartDate || null,
        plannedEndDate: msForm.plannedEndDate || null
      });
      setMsForm({
        name: "",
        description: "",
        weight: 10,
        estimatedValue: 0,
        plannedStartDate: "",
        plannedEndDate: ""
      });
      setShowMilestoneForm(false);
      onUpdate();
    } catch (err: any) {
      setMsError(err.response?.data?.error || "Failed to create milestone.");
    } finally {
      setSavingMs(false);
    }
  };

  const handleCreateStage = async (e: React.FormEvent, milestoneId: string) => {
    e.preventDefault();
    if (!stageForm.name.trim()) {
      setStageError("Stage name is required.");
      return;
    }
    setSavingStage(true);
    setStageError(null);
    try {
      await axios.post("/api/stages", {
        milestoneId,
        name: stageForm.name,
        description: stageForm.description,
        weight: Number(stageForm.weight) || 0,
        estimatedValue: Number(stageForm.estimatedValue) || 0,
        plannedStartDate: stageForm.plannedStartDate || null,
        plannedEndDate: stageForm.plannedEndDate || null
      });
      setStageForm({
        name: "",
        description: "",
        weight: 20,
        estimatedValue: 0,
        plannedStartDate: "",
        plannedEndDate: ""
      });
      setActiveStageFormMsId(null);
      onUpdate();
    } catch (err: any) {
      setStageError(err.response?.data?.error || "Failed to create stage.");
    } finally {
      setSavingStage(false);
    }
  };

  const handleUpdateStageProgress = async (stageId: string) => {
    const newProgress = editingStageProgress[stageId];
    if (newProgress === undefined) return;

    setUpdatingStageId(stageId);
    try {
      await axios.put(`/api/stages/${stageId}`, {
        progress: Math.min(100, Math.max(0, Number(newProgress)))
      });
      setEditingStageProgress(prev => {
        const next = { ...prev };
        delete next[stageId];
        return next;
      });
      onUpdate();
    } catch (err: any) {
      setStageError(err.response?.data?.error || "Failed to update stage progress.");
    } finally {
      setUpdatingStageId(null);
    }
  };

  const totalMilestoneWeight = (project.milestones || []).reduce((sum: number, m: any) => sum + (Number(m.weight) || 0), 0);
  const weightBalanced = Math.abs(totalMilestoneWeight - 100) <= 0.001 && (project.milestones || []).length > 0;

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {stageError && !activeStageFormMsId && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle size={14} className="shrink-0" />
            <span>{stageError}</span>
          </div>
          <button type="button" onClick={() => setStageError(null)} className="text-[11px] font-bold hover:underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <Flag size={18} className="text-brand-purple" />
            <span>Milestones & Execution Stage Gates</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Deliverable stages, weighted completion rollups, and physical progress monitoring
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-end hidden sm:block">
            <span className="text-[11px] uppercase font-bold text-slate-400 block">Total Configured Weight</span>
            <span className={`text-sm font-mono font-bold ${
              weightBalanced
                ? "text-emerald-700"
                : totalMilestoneWeight > 100
                ? "text-rose-600"
                : "text-amber-700"
            }`}>
              {totalMilestoneWeight.toFixed(1)}% / 100%
            </span>
            <span className="block text-[10px] font-semibold text-slate-500">
              {weightBalanced ? "Baseline Ready" : "Must equal 100% for Gate 2 Baseline"}
            </span>
          </div>
          {canEdit && (
            <ActionButton
              icon={showMilestoneForm ? X : Plus}
              variant={showMilestoneForm ? "outline" : "primary"}
              onClick={() => setShowMilestoneForm(!showMilestoneForm)}
            >
              {showMilestoneForm ? "Cancel" : "Add Milestone"}
            </ActionButton>
          )}
        </div>
      </div>

      {/* Full-width Inline Milestone Form */}
      {canEdit && showMilestoneForm && (
        <div className="w-full bg-slate-50 border border-indigo-200 rounded-xl p-6 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
            <div className="flex items-center gap-2 text-brand-purple font-bold text-sm">
              <Flag size={16} />
              <span>Configure New Project Milestone</span>
            </div>
            <button
              type="button"
              onClick={() => setShowMilestoneForm(false)}
              className="text-xs text-slate-400 hover:text-slate-600 font-bold"
            >
              ✕
            </button>
          </div>

          {msError && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{msError}</span>
            </div>
          )}

          <form onSubmit={handleCreateMilestone} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Milestone Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Substructure & Foundation Handover"
                  value={msForm.name}
                  onChange={(e) => setMsForm({ ...msForm, name: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Project Weight (%) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="100"
                  required
                  placeholder="e.g. 25.0"
                  value={msForm.weight}
                  onChange={(e) => setMsForm({ ...msForm, weight: parseFloat(e.target.value) || 0 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Estimated Commercial Value (SAR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={msForm.estimatedValue || ""}
                  onChange={(e) => setMsForm({ ...msForm, estimatedValue: parseFloat(e.target.value) || 0 })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Planned Start Date
                </label>
                <input
                  type="date"
                  value={msForm.plannedStartDate}
                  onChange={(e) => setMsForm({ ...msForm, plannedStartDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Planned End Date
                </label>
                <input
                  type="date"
                  value={msForm.plannedEndDate}
                  onChange={(e) => setMsForm({ ...msForm, plannedEndDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Description & Sign-Off Deliverables
              </label>
              <textarea
                rows={2}
                placeholder="Key completion milestones and client sign-off criteria..."
                value={msForm.description}
                onChange={(e) => setMsForm({ ...msForm, description: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <ActionButton
                type="button"
                variant="outline"
                onClick={() => setShowMilestoneForm(false)}
              >
                Cancel
              </ActionButton>
              <ActionButton
                type="submit"
                icon={CheckCircle2}
                variant="primary"
                loading={savingMs}
              >
                {savingMs ? "Saving Milestone..." : "Save Milestone"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}

      {/* Milestones Accordion List */}
      <div className="space-y-4">
        {(!project.milestones || project.milestones.length === 0) ? (
          <EmptyState
            title="No Milestones Configured"
            description="Establish progress stages and deliverables by creating your first milestone package."
            icon={Flag}
            action={
              canEdit ? (
                <ActionButton
                  icon={Plus}
                  variant="primary"
                  onClick={() => setShowMilestoneForm(true)}
                >
                  Add Milestone
                </ActionButton>
              ) : undefined
            }
          />
        ) : (
          project.milestones.map((ms: any) => {
            const isExpanded = expandedMs === ms.id;
            const progress = Number(ms.progress) || 0;
            const isAddingStage = activeStageFormMsId === ms.id;

            return (
              <div key={ms.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                {/* Milestone Header Banner */}
                <div 
                  onClick={() => setExpandedMs(isExpanded ? null : ms.id)}
                  className="p-4 bg-slate-50/70 hover:bg-slate-100/70 transition-colors cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center font-mono font-bold text-xs shrink-0">
                      {ms.code || "MS"}
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                        {ms.name}
                        {ms.status === "COMPLETED" && (
                          <span className="text-[11px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">Completed</span>
                        )}
                      </h4>
                      <p className="text-xs text-slate-500 flex items-center gap-3 mt-0.5">
                        <span>Weight: <strong className="text-slate-700 font-mono">{ms.weight}%</strong></span>
                        <span>•</span>
                        <span>Stages: <strong className="text-slate-700 font-mono">{ms.stages?.length || 0}</strong></span>
                        {ms.plannedEndDate && (
                          <>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <Calendar size={11} /> Target: {formatSafe(ms.plannedEndDate, "MMM d, yyyy")}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-6">
                    {/* Progress Bar & Number */}
                    <div className="w-36 text-end">
                      <div className="flex justify-between text-[11px] font-bold mb-1">
                        <span className="text-slate-400">Progress</span>
                        <span className="text-brand-purple font-mono">{progress.toFixed(0)}%</span>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
                        <div 
                          className={`h-full rounded-full ${progress >= 100 ? 'bg-emerald-500' : 'bg-brand-purple'}`}
                          style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                        />
                      </div>
                    </div>

                    <div className="text-end hidden sm:block min-w-[90px]">
                      <span className="text-[11px] uppercase font-bold text-slate-400 block">Est. Value</span>
                      <span className="text-xs font-mono font-bold text-slate-800">
                        {isFinancialMasked ? "***" : `SAR ${(Number(ms.estimatedValue) || 0).toLocaleString()}`}
                      </span>
                    </div>

                    <div className="text-slate-400">
                      {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </div>
                  </div>
                </div>

                {/* Expanded Details: Stages List and Stage Form */}
                {isExpanded && (
                  <div className="p-5 border-t border-slate-200 bg-white space-y-4">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                        <Layers size={14} className="text-brand-purple" />
                        Sub-Stages & Daily Execution Progress
                      </h5>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setActiveStageFormMsId(isAddingStage ? null : ms.id)}
                          className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-100 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          {isAddingStage ? <X size={12} /> : <Plus size={12} />}
                          {isAddingStage ? "Cancel" : "Add Stage"}
                        </button>
                      )}
                    </div>

                    {/* Inline Stage Creation Form */}
                    {canEdit && isAddingStage && (
                      <div className="p-4 bg-slate-50 border border-indigo-200 rounded-xl space-y-3 animate-fade-in">
                        <div className="font-bold text-xs text-brand-purple flex items-center gap-1.5">
                          <Plus size={13} /> Add Sub-Stage to {ms.name}
                        </div>

                        {stageError && (
                          <div className="p-2 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">
                            {stageError}
                          </div>
                        )}

                        <form onSubmit={(e) => handleCreateStage(e, ms.id)} className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div className="md:col-span-2">
                              <label className="block text-[11px] font-bold text-slate-700 mb-0.5">Stage Name *</label>
                              <input
                                type="text"
                                required
                                placeholder="e.g. Rebar Installation & Concrete Pouring"
                                value={stageForm.name}
                                onChange={(e) => setStageForm({ ...stageForm, name: e.target.value })}
                                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700 mb-0.5">Stage Weight (%) *</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                max="100"
                                required
                                value={stageForm.weight}
                                onChange={(e) => setStageForm({ ...stageForm, weight: parseFloat(e.target.value) || 0 })}
                                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
                              />
                            </div>
                          </div>
                          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                            <button
                              type="button"
                              onClick={() => setActiveStageFormMsId(null)}
                              className="px-3 py-1 text-xs text-slate-600 hover:bg-slate-200 rounded font-bold"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingStage}
                              className="px-4 py-1.5 bg-brand-purple hover:bg-indigo-700 text-white rounded text-xs font-bold disabled:opacity-50"
                            >
                              {savingStage ? "Saving..." : "Create Stage"}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {/* Stages List */}
                    <div className="space-y-3">
                      {(!ms.stages || ms.stages.length === 0) ? (
                        <div className="text-xs text-slate-500 p-4 text-center bg-slate-50 rounded-lg border border-dashed border-slate-200">
                          No execution stages registered. Add at least one stage to track field progress.
                        </div>
                      ) : (
                        ms.stages.map((stg: any) => {
                          const currentEditVal = editingStageProgress[stg.id] !== undefined ? editingStageProgress[stg.id] : stg.progress;
                          const hasChanged = editingStageProgress[stg.id] !== undefined && editingStageProgress[stg.id] !== stg.progress;

                          return (
                            <div key={stg.id} className="p-3.5 border border-slate-200 rounded-xl hover:border-indigo-200 transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/40">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-[11px] bg-slate-200 text-slate-700 font-bold px-1.5 py-0.5 rounded">{stg.code}</span>
                                  <span className="font-bold text-slate-800 text-xs">{stg.name}</span>
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  Weight: <strong className="text-slate-700 font-mono">{stg.weight}%</strong> • 
                                  Approved Progress: <strong className="text-emerald-700 font-mono">{stg.approvedProgress || 0}%</strong> • 
                                  Actual Cost: <strong className="text-slate-700 font-mono">{isFinancialMasked ? "***" : `SAR ${(stg.actualCost || 0).toLocaleString()}`}</strong>
                                </p>
                              </div>

                              <div className="flex items-center gap-3">
                                {canEdit ? (
                                  <>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="range"
                                        min="0"
                                        max="100"
                                        step="1"
                                        value={currentEditVal}
                                        onChange={(e) => {
                                          const val = Number(e.target.value);
                                          setEditingStageProgress({
                                            ...editingStageProgress,
                                            [stg.id]: val
                                          });
                                        }}
                                        className="w-24 accent-brand-purple cursor-pointer"
                                      />
                                      <div className="relative">
                                        <input
                                          type="number"
                                          min="0"
                                          max="100"
                                          value={currentEditVal}
                                          onChange={(e) => {
                                            const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                                            setEditingStageProgress({
                                              ...editingStageProgress,
                                              [stg.id]: val
                                            });
                                          }}
                                          className="w-14 px-1.5 py-1 text-center font-mono font-bold text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-brand-purple"
                                        />
                                        <span className="text-[11px] text-slate-400 absolute right-1 top-1.5 pointer-events-none">%</span>
                                      </div>
                                    </div>

                                    {hasChanged && (
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateStageProgress(stg.id)}
                                        disabled={updatingStageId === stg.id}
                                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold flex items-center gap-1 shadow-xs disabled:opacity-50"
                                      >
                                        <Save size={12} />
                                        {updatingStageId === stg.id ? "..." : "Save"}
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  <span className="px-2.5 py-1 rounded bg-slate-100 border border-slate-200 font-mono font-bold text-xs text-slate-700">
                                    {Number(stg.progress || 0).toFixed(0)}%
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
