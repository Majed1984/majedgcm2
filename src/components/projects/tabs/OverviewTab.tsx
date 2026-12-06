import { Link } from "react-router-dom";
import { Building2, Briefcase, Calendar, MapPin, DollarSign, User, Users, Plus, Truck, Package } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { StatusBadge } from "../../SharedComponents";
import { shouldMask } from "../../../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function OverviewTab({ project }: { project: any }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const progressPercent = Math.min(100, Math.max(0, Number(project.progress) || 0));
  const contractVal = Number(project.contractValue) || 0;
  const estimatedCost = Number(project.estimatedCost) || 0;
  const actualCost = Number(project.actualCost) || 0;

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* 2-column Primary Overview Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Project Identity & Contract Authority */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Briefcase size={16} className="text-brand-purple" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
                Commercial Contract & Authority
              </h3>
            </div>
            <StatusBadge
              status={project.status || "PLANNING"}
              variant={
                project.status === "ACTIVE"
                  ? "success"
                  : project.status === "COMPLETED"
                  ? "info"
                  : project.status === "ON_HOLD"
                  ? "error"
                  : "warning"
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Project Code</p>
              <p className="font-mono font-bold text-brand-purple mt-0.5">{project.code || "PRJ-TBD"}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Priority Level</p>
              <span className={`inline-block font-bold mt-0.5 px-2 py-0.5 rounded text-[11px] ${
                project.priority === "CRITICAL" ? "bg-rose-50 text-rose-700 border border-rose-200" :
                project.priority === "URGENT" ? "bg-amber-50 text-amber-700 border border-amber-200" :
                "bg-slate-100 text-slate-700"
              }`}>
                {project.priority || "NORMAL"}
              </span>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Client Partner</p>
              <p className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                <Building2 size={13} className="text-slate-400" />
                <span>{project.client?.name || "Direct Client"}</span>
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Linked Contract</p>
              <p className="font-mono font-bold text-slate-800 mt-0.5">
                {project.contract?.code ? `${project.contract.code} - ${project.contract.title}` : "Direct Execution SOW"}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Mobilization Date</p>
              <p className="font-bold text-slate-800 mt-0.5 flex items-center gap-1">
                <Calendar size={12} className="text-slate-400" />
                <span>{formatSafe(project.startDate, "MMM d, yyyy") || "Pending Schedule"}</span>
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Target PAC Handover</p>
              <p className="font-bold text-slate-800 mt-0.5 flex items-center gap-1">
                <Calendar size={12} className="text-slate-400" />
                <span>{formatSafe(project.targetEndDate, "MMM d, yyyy") || "Open-ended"}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Card 2: Site Location & Leadership */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <MapPin size={16} className="text-brand-purple" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
                Worksite & Operations Leadership
              </h3>
            </div>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
              Site Operations
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Project Manager</p>
              <p className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                <User size={13} className="text-slate-400" />
                <span>{project.projectManager || "Eng. Unassigned"}</span>
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Industrial City / Zone</p>
              <p className="font-bold text-slate-800 mt-0.5">
                {project.location || "Riyadh Industrial City"}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Worksite Plot / Area</p>
              <p className="font-bold text-slate-800 mt-0.5">
                {project.site || "General Industrial Plot"}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">WBS Milestone Packages</p>
              <p className="font-mono font-bold text-brand-purple mt-0.5">
                {project._count?.milestones??project.milestones?.length??0} Stage Gates Defined
              </p>
            </div>
          </div>

          {/* Progress bar */}
          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between mb-1.5 text-xs">
              <span className="font-bold text-slate-700">Cumulative Physical WBS Progress</span>
              <span className="font-mono font-semibold text-brand-purple">{progressPercent}%</span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
              <div
                className="bg-brand-purple h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Financial & Commercial Baseline Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <DollarSign size={16} className="text-brand-purple" />
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              Financial Baseline & Cost Performance (SAR)
            </h3>
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {isFinancialMasked ? "Restricted View" : "Currency: SAR (Saudi Riyal)"}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Contract Commitment</p>
            <p className="text-xl font-semibold font-mono text-emerald-600 mt-1">
              {isFinancialMasked ? "***" : `SAR ${contractVal.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Approved commercial price</span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Internal Estimated Cost</p>
            <p className="text-xl font-semibold font-mono text-slate-800 mt-1">
              {isFinancialMasked ? "***" : `SAR ${estimatedCost.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Manpower, equipment & materials budget</span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Actual Committed Cost</p>
            <p className="text-xl font-semibold font-mono text-indigo-700 mt-1">
              {isFinancialMasked ? "***" : `SAR ${actualCost.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">Recorded expenditures to date</span>
          </div>
        </div>
      </div>

      {/* Deployed Manpower & Crews Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-brand-purple" />
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              Deployed Manpower & Site Crews
            </h3>
          </div>
          <Link
            to={`/projects/${project.id}?tab=requisitions&kind=MANPOWER`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-purple text-white text-xs font-bold hover:opacity-90 transition-opacity"
          >
            <Plus size={14} />
            Raise Manpower Requisition
          </Link>
        </div>

        {Array.isArray(project.ManpowerRequirement) && project.ManpowerRequirement.length > 0 ? (
          <div className="space-y-3">
            {project.ManpowerRequirement.map((req: any) => {
              const requiredHeadcount = (req.lines || []).reduce((acc: number, l: any) => acc + (Number(l.required_quantity) || 0), 0);
              const crews = Array.isArray(req.deployment_groups) ? req.deployment_groups : [];
              const activeWorkers = crews.reduce((acc: number, g: any) => acc + (Array.isArray(g.workers) ? g.workers.length : 0), 0);
              return (
                <div key={req.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/manpower/requirements/${req.id}`}
                        className="font-mono text-xs font-bold text-brand-purple hover:underline"
                      >
                        {req.code}
                      </Link>
                      <StatusBadge status={req.status || "DRAFT"} />
                    </div>
                    <p className="text-xs font-bold text-slate-800 mt-1">{req.request_title}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {crews.length} active crew{crews.length === 1 ? "" : "s"} • {activeWorkers} / {requiredHeadcount} deployed headcount
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {crews.slice(0, 2).map((g: any) => (
                      <Link
                        key={g.id}
                        to={`/manpower/deployment-groups/${g.id}`}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 hover:border-brand-purple hover:text-brand-purple transition-colors"
                      >
                        {g.code || g.name} ({g.workers?.length || 0})
                      </Link>
                    ))}
                    <Link
                      to={`/manpower/requirements/${req.id}`}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 text-brand-purple text-[11px] font-bold hover:bg-indigo-100 transition-colors"
                    >
                      Open Demand
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 flex items-center justify-between gap-3">
            <span>No manpower requisitions or site crews are linked to this project yet.</span>
            <Link
              to={`/projects/${project.id}?tab=requisitions&kind=MANPOWER`}
              className="text-brand-purple font-bold hover:underline shrink-0"
            >
              Create first demand →
            </Link>
          </div>
        )}
      </div>

      {/* Integrated Fleet Equipment & Site Material Requisitions Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Assigned Heavy Equipment Fleet */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Truck size={16} className="text-brand-purple" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
                Heavy Equipment On-Site ({project.equipmentAssignments?.length || 0})
              </h3>
            </div>
            <Link
              to={`/projects/${project.id}?tab=requisitions&kind=EQUIPMENT`}
              className="text-xs font-bold text-brand-purple hover:underline"
            >
              Request Heavy Equipment →
            </Link>
          </div>
          {Array.isArray(project.equipmentAssignments) && project.equipmentAssignments.length > 0 ? (
            <div className="space-y-2.5">
              {project.equipmentAssignments.slice(0, 5).map((ea: any) => (
                <div key={ea.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-brand-purple mr-2">{ea.equipment?.code || ea.code}</span>
                    <span className="font-bold text-slate-800">{ea.equipment?.name || "Equipment Unit"}</span>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {ea.equipment?.category || "Heavy Machinery"} • Operator: {ea.operatorName || "Assigned"}
                    </div>
                  </div>
                  <StatusBadge status={ea.status || "ACTIVE"} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 bg-slate-50 p-4 rounded-xl border border-dashed border-slate-200">
              No heavy equipment units are currently assigned to this project.
            </p>
          )}
        </div>

        {/* Site Material Requisitions */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Package size={16} className="text-brand-purple" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
                Site Material Requisitions ({project.siteMaterialRequisitions?.length || 0})
              </h3>
            </div>
            <Link
              to={`/projects/${project.id}?tab=requisitions&kind=MATERIAL`}
              className="text-xs font-bold text-brand-purple hover:underline"
            >
              Request Site Materials →
            </Link>
          </div>
          {Array.isArray(project.siteMaterialRequisitions) && project.siteMaterialRequisitions.length > 0 ? (
            <div className="space-y-2.5">
              {project.siteMaterialRequisitions.slice(0, 5).map((smr: any) => (
                <div key={smr.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-brand-purple mr-2">{smr.code}</span>
                    <span className="font-bold text-slate-800">{smr.title || smr.description || "Site Requisition"}</span>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {smr.items?.length || 0} line item(s) • Priority: {smr.priority || "NORMAL"}
                    </div>
                  </div>
                  <StatusBadge status={smr.status || "PENDING"} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 bg-slate-50 p-4 rounded-xl border border-dashed border-slate-200">
              No site material requisitions linked to this project yet.
            </p>
          )}
        </div>
      </div>

      {/* Scope Narrative & Description */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-2">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
          Scope Narrative & Statement of Work
        </h3>
        <p className="text-xs text-slate-600 leading-relaxed">
          {project.description || "No detailed scope description has been provided for this project."}
        </p>
      </div>
    </div>
  );
}
