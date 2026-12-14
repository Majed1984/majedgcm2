import { Clock, ShieldCheck, User, Calendar, CheckCircle2, Activity, ArrowRight } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { EmptyState } from "../../SharedComponents";

export default function TimelineTab({ project }: { project: any }) {
  const audits = project.audits || [];
  const milestones = project.milestones || [];

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Header */}
      <div className="border-b border-slate-200 pb-4">
        <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
          <Clock size={18} className="text-brand-purple" />
          <span>Project Execution Timeline & Audit History</span>
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Chronological audit trail of milestone gate sign-offs, budget adjustments, and field status modifications
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Milestone Schedule Gates (1 Column) */}
        <div className="bg-white p-5 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Activity size={14} className="text-brand-purple" />
              Stage-Gate Sequence
            </h4>
            <span className="text-[11px] font-bold text-slate-400 font-mono">
              {milestones.length} Gates
            </span>
          </div>

          {milestones.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">No scheduled milestones</p>
          ) : (
            <div className="space-y-3 relative before:absolute before:inset-0 before:start-3 before:w-0.5 before:bg-indigo-100">
              {milestones.map((m: any, idx: number) => {
                const isCompleted = m.status === "COMPLETED" || Number(m.progress || 0) >= 100;

                return (
                  <div key={m.id} className="relative flex items-start gap-3 ps-1">
                    <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 z-10 text-[11px] font-bold ${
                      isCompleted 
                        ? "bg-emerald-600 text-white" 
                        : "bg-white border-2 border-indigo-600 text-brand-purple"
                    }`}>
                      {idx + 1}
                    </div>
                    <div className="flex-1 bg-slate-50 p-3 rounded-lg border border-slate-100">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] text-brand-purple font-bold">{m.code || `MS-0${idx + 1}`}</span>
                        <span className={`text-[11px] font-bold px-1.5 py-0.2 rounded ${
                          isCompleted ? "bg-emerald-50 text-emerald-700" : "bg-indigo-50 text-brand-purple"
                        }`}>
                          {m.progress || 0}%
                        </span>
                      </div>
                      <p className="font-bold text-slate-800 text-xs mt-0.5">{m.name}</p>
                      {m.plannedEndDate && (
                        <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                          <Calendar size={10} />
                          Target: {formatSafe(m.plannedEndDate, "MMM d, yyyy")}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Audit Log Trail (2 Columns) */}
        <div className="lg:col-span-2 bg-white p-5 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-brand-purple" />
              Operational Governance & User Actions
            </h4>
            <span className="text-[11px] font-semibold text-slate-500 font-mono">
              {audits.length} Events Logged
            </span>
          </div>

          {audits.length === 0 ? (
            <EmptyState
              title="No Audit History Recorded"
              description="System modifications, gate approvals, and field status changes will be automatically recorded here."
              icon={Clock}
            />
          ) : (
            <div className="space-y-3">
              {audits.map((a: any) => (
                <div
                  key={a.id}
                  className="p-3.5 bg-slate-50/70 border border-slate-200/80 rounded-xl hover:border-indigo-200 transition-colors flex items-start gap-3"
                >
                  <div className="w-8 h-8 rounded-lg bg-indigo-50 text-brand-purple flex items-center justify-center shrink-0 mt-0.5">
                    <ShieldCheck size={16} />
                  </div>
                  <div className="flex-1">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <span className="font-bold text-slate-900 text-xs">{a.action || "Audit Event"}</span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {formatSafe(a.createdAt, "MMM d, yyyy HH:mm")}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{a.description}</p>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-1.5 font-medium">
                      <User size={11} />
                      <span>Performed by: <strong className="text-slate-600">{a.performedBy || "System User"}</strong></span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
