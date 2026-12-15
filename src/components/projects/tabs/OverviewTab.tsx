import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { Building2, Briefcase, Calendar, MapPin, DollarSign, User, Users, Plus, Truck, Package, Activity, Gauge, ShieldCheck, Compass, ArrowUpRight } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { StatusBadge } from "../../SharedComponents";
import { shouldMask } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function OverviewTab({ project }: { project: any }) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [analytics, setAnalytics] = useState<any>(null);
  const [charters, setCharters] = useState<any[]>([]);
  const [stakeholders, setStakeholders] = useState<any[]>([]);
  const [planningSummary, setPlanningSummary] = useState<any>(null);
  const [readinessSummary, setReadinessSummary] = useState<any>(null);
  const [execSummary, setExecSummary] = useState<any>(null);
  const [selectedLocFilter, setSelectedLocFilter] = useState<string>("ALL");

  useEffect(() => {
    if (!project?.id) return;
    let active = true;
    Promise.all([
      axios.get(`/api/projects/${project.id}/analytics`).catch(() => null),
      axios.get(`/api/projects/${project.id}/controls`, { params: { kind: "CHARTER", page: 1 } }).catch(() => null),
      axios.get(`/api/projects/${project.id}/controls`, { params: { kind: "STAKEHOLDER", page: 1 } }).catch(() => null),
      axios.get(`/api/projects/${project.id}/planning`).catch(() => null),
      axios.get(`/api/projects/${project.id}/readiness`).catch(() => null),
      axios.get(`/api/projects/${project.id}/execution-progress`, { params: { statusDate: new Date().toISOString().slice(0, 10) } }).catch(() => null),
    ]).then(([anRes, chRes, stRes, plRes, rdRes, exRes]) => {
      if (!active) return;
      if (anRes?.data) setAnalytics(anRes.data);
      setCharters(chRes?.data?.items || []);
      setStakeholders(stRes?.data?.items || []);
      if (plRes?.data) setPlanningSummary(plRes.data);
      if (rdRes?.data) setReadinessSummary(rdRes.data);
      if (exRes?.data) setExecSummary(exRes.data);
    });
    return () => {
      active = false;
    };
  }, [project?.id, project?.updatedAt, project?.progress, project?.actualCost]);

  const progressPercent = Math.min(100, Math.max(0, Number(project.progress) || 0));
  const contractVal = Number(project.contractValue) || 0;
  const estimatedCost = Number(project.estimatedCost) || 0;
  const actualCost = Number(project.actualCost) || 0;
  const evm = analytics?.evm || null;
  const prog = analytics?.progress || null;

  const healthBadgeStyle = (h?: string) =>
    h === "AT_RISK"
      ? "bg-rose-50 text-rose-700 border-rose-200"
      : h === "WATCH"
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-emerald-50 text-emerald-700 border-emerald-200";

  const formatSar = (val: any) =>
    isFinancialMasked || val === "Restricted" || val === null || val === undefined
      ? "***"
      : `SAR ${Number(val).toLocaleString()}`;

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-6 w-full animate-fade-in">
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

      {/* Financial & Commercial Baseline Card + PMI Earned Value Cockpit */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Gauge size={16} className="text-brand-purple" />
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              {tr("Executive Financial Baseline & PMI Earned Value (EVM)", "خط الأساس المالي ومؤشرات القيمة المكتسبة (PMI EVM)")}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {prog?.scheduleHealth && (
              <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${healthBadgeStyle(prog.scheduleHealth)}`}>
                {tr("Schedule", "الجدول")}: {prog.scheduleHealth.replace("_", " ")} (SPI {Number(prog.spi ?? 1).toFixed(2)})
              </span>
            )}
            {!isFinancialMasked && prog?.costHealth && prog.costHealth !== "Restricted" && (
              <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${healthBadgeStyle(prog.costHealth)}`}>
                {tr("Cost", "التكلفة")}: {String(prog.costHealth).replace("_", " ")} (CPI {Number(prog.cpi ?? 1).toFixed(2)})
              </span>
            )}
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {isFinancialMasked ? tr("Restricted View", "عرض مقيد") : tr("Currency: SAR", "العملة: ريال سعودي")}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{tr("Contract Commitment", "قيمة العقد المعتمدة")}</p>
            <p className="text-xl font-semibold font-mono text-emerald-600 mt-1">
              {isFinancialMasked ? "***" : `SAR ${contractVal.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {!isFinancialMasked && evm?.projectedMarginPct !== undefined && evm.projectedMarginPct !== "Restricted"
                ? `${tr("Projected Margin:", "الهامش المتوقع:")} ${evm.projectedMarginPct}%`
                : tr("Approved commercial price", "القيمة التجارية المعتمدة")}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{tr("Budget at Completion (BAC)", "الميزانية التقديرية (BAC)")}</p>
            <p className="text-xl font-semibold font-mono text-slate-800 mt-1">
              {isFinancialMasked ? "***" : `SAR ${estimatedCost.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {!isFinancialMasked && evm?.eac !== undefined && evm.eac !== "Restricted"
                ? `${tr("Forecast EAC:", "التكلفة المتوقعة EAC:")} ${formatSar(evm.eac)}`
                : tr("Manpower, equipment & materials budget", "ميزانية العمالة والمعدات والمواد")}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{tr("Actual Cost (AC)", "التكلفة الفعلية (AC)")}</p>
            <p className="text-xl font-semibold font-mono text-indigo-700 mt-1">
              {isFinancialMasked ? "***" : `SAR ${actualCost.toLocaleString()}`}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {!isFinancialMasked && evm?.vac !== undefined && evm.vac !== "Restricted"
                ? `${tr("Variance at Completion (VAC):", "انحراف الإكمال:")} ${formatSar(evm.vac)}`
                : tr("Recorded expenditures to date", "المصروفات الفعلية المسجلة")}
            </span>
          </div>
        </div>

        {/* PMI EVM Telemetry Strip */}
        {evm && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Planned Progress", "التقدم المخطط")}</span>
              <span className="text-sm font-mono font-semibold text-slate-800 mt-0.5 block">{Number(prog?.plannedProgress ?? 0)}%</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Certified Progress", "التقدم المعتمد")}</span>
              <span className="text-sm font-mono font-semibold text-brand-purple mt-0.5 block">{Number(prog?.approvedProgress ?? 0)}%</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Planned Value (PV)", "القيمة المخططة (PV)")}</span>
              <span className="text-sm font-mono font-semibold text-slate-800 mt-0.5 block">{formatSar(evm.pv)}</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Earned Value (EV)", "القيمة المكتسبة (EV)")}</span>
              <span className="text-sm font-mono font-semibold text-emerald-700 mt-0.5 block">{formatSar(evm.ev)}</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Schedule Var (SV)", "انحراف الجدول (SV)")}</span>
              <span className={`text-sm font-mono font-semibold mt-0.5 block ${Number(evm.sv || 0) < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {formatSar(evm.sv)}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 border border-slate-100">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{tr("Cost Var (CV)", "انحراف التكلفة (CV)")}</span>
              <span className={`text-sm font-mono font-semibold mt-0.5 block ${Number(evm.cv || 0) < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {formatSar(evm.cv)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ISO 21502 Project Charter & Stakeholder Governance Card */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Compass size={16} className="text-brand-purple" />
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800">
              {tr("Project Charter & Stakeholder Governance (ISO 21502)", "ميثاق المشروع وحوكمة أصحاب المصلحة")}
            </h3>
          </div>
          <Link
            to={`/projects/${project.id}?tab=controls`}
            className="text-xs font-bold text-brand-purple hover:underline"
          >
            {tr("Manage in Governance Workbench →", "الإدارة من منصة الحوكمة ←")}
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-brand-purple" />
                {tr("Charter & Objectives", "ميثاق المشروع والأهداف")}
              </span>
              <span className="text-[11px] font-mono font-semibold text-slate-500">{charters.length}</span>
            </div>
            {charters.length > 0 ? (
              <div className="space-y-2">
                {charters.slice(0, 2).map((c: any) => (
                  <div key={c.id} className="bg-white p-2.5 rounded-lg border border-slate-200 text-xs">
                    <div className="font-semibold text-slate-900">{c.title}</div>
                    <p className="text-slate-600 mt-0.5 line-clamp-2">{c.description}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {tr("No formal Charter entry recorded yet. Add one in Governance to lock objectives and boundaries.", "لم يتم تسجيل ميثاق مشروع بعد. أضفه من الحوكمة لتوثيق الأهداف والحدود.")}
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <Activity size={14} className="text-brand-purple" />
                {tr("Key Stakeholders Matrix", "سجل أصحاب المصلحة")}
              </span>
              <span className="text-[11px] font-mono font-semibold text-slate-500">{stakeholders.length}</span>
            </div>
            {stakeholders.length > 0 ? (
              <div className="space-y-2">
                {stakeholders.slice(0, 3).map((s: any) => (
                  <div key={s.id} className="bg-white p-2.5 rounded-lg border border-slate-200 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{s.title}</div>
                      <p className="text-[11px] text-slate-500 truncate">{s.description}</p>
                    </div>
                    {s.reference && (
                      <span className="text-[10px] font-mono bg-indigo-50 text-brand-purple px-1.5 py-0.5 rounded shrink-0">
                        {s.reference}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {tr("No stakeholder register entries logged yet. Record client sponsor, consultant engineer & authority leads.", "لم يتم تسجيل أصحاب المصلحة بعد.")}
              </p>
            )}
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
                    <span className="font-mono font-bold text-brand-purple me-2">{ea.equipment?.code || ea.code}</span>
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
                    <span className="font-mono font-bold text-brand-purple me-2">{smr.code}</span>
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

      {/* Planning Baseline, Substations & Readiness Snapshot */}
      {(planningSummary || readinessSummary || execSummary) && (() => {
        const selectedLocObj = (planningSummary?.locations || []).find((l: any) => l.id === selectedLocFilter);
        const filteredReadinessItems = (readinessSummary?.items || []).filter((it: any) =>
          selectedLocFilter === "ALL" ? true : it.location === selectedLocObj?.code
        );
        const blockedCount = selectedLocFilter === "ALL"
          ? (readinessSummary?.blockedCount ?? 0)
          : filteredReadinessItems.filter((it: any) => !it.isReady).length;
        const readyCount = selectedLocFilter === "ALL"
          ? (readinessSummary?.readyCount ?? 0)
          : filteredReadinessItems.filter((it: any) => it.isReady).length;

        const filteredRollups = (execSummary?.locationRollups || []).filter((loc: any) =>
          selectedLocFilter === "ALL" ? true : loc.locationId === selectedLocFilter
        );
        const selectedLocRollup = selectedLocFilter !== "ALL" ? filteredRollups[0] : null;
        const approvedPctDisplay = selectedLocFilter !== "ALL"
          ? (selectedLocRollup?.overallLocationPct !== null && selectedLocRollup?.overallLocationPct !== undefined
              ? `${selectedLocRollup.overallLocationPct}%`
              : tr("Deferred (split pending)", "مؤجل (بانتظار اعتماد التوزيع)"))
          : (execSummary?.overallApprovedProgressPct !== null && execSummary?.overallApprovedProgressPct !== undefined
              ? `${execSummary.overallApprovedProgressPct}%`
              : tr("Unavailable (BOQ/weights pending approval)", "غير متاح (بانتظار اعتماد جدول الكميات والأوزان)"));

        return (
          <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <Compass size={16} className="text-brand-purple" />
                <span>{tr("Schedule Baseline, Substations & Readiness", "خط الأساس والمواقع والجاهزية")}</span>
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {(planningSummary?.locations || []).length > 0 && (
                  <select
                    value={selectedLocFilter}
                    onChange={(e) => setSelectedLocFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="ALL">{tr("All Substations / Combined Scope", "جميع المحطات / النطاق الموحد")}</option>
                    {planningSummary.locations.map((l: any) => (
                      <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                    ))}
                  </select>
                )}
                <Link
                  to={`/projects/${project.id}?tab=planning`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-xs font-semibold text-slate-700 hover:text-brand-purple transition-colors"
                >
                  <span>{tr("Planning & Gantt", "التخطيط وجانت")}</span>
                  <ArrowUpRight size={12} />
                </Link>
                <Link
                  to={`/projects/${project.id}?tab=execution`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-xs font-semibold text-slate-700 hover:text-brand-purple transition-colors"
                >
                  <span>{tr("Execution & Readiness", "التنفيذ والجاهزية")}</span>
                  <ArrowUpRight size={12} />
                </Link>
                <Link
                  to={`/projects/${project.id}?tab=claims_queue`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-xs font-semibold text-slate-700 hover:text-brand-purple transition-colors"
                >
                  <span>{tr("Claims Queue", "طابور المطالبات")}</span>
                  <ArrowUpRight size={12} />
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500 font-semibold">{tr("Baseline Finish", "نهاية خط الأساس")}</p>
                <p className="font-mono font-bold text-slate-900 mt-0.5">
                  {planningSummary?.activeBaseline?.plannedFinishDate || tr("Not baseline-approved yet", "لم يُعتمد خط أساس بعد")}
                </p>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500 font-semibold">{tr("Current Forecast Finish", "نهاية التوقع الحالي")}</p>
                <p className="font-mono font-bold text-brand-purple mt-0.5">
                  {planningSummary?.simulation?.projectFinishDate || project.targetEndDate || tr("Awaiting schedule dates", "بانتظار جدولة الأنشطة")}
                </p>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500 font-semibold">
                  {selectedLocObj
                    ? `${selectedLocObj.code} ${tr("Approved %", "النسبة المعتمدة")}`
                    : tr("Approved Weighted %", "النسبة المعتمدة الموزونة")}
                </p>
                <p className="font-mono font-bold text-slate-900 mt-0.5">{approvedPctDisplay}</p>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500 font-semibold">
                  {selectedLocObj
                    ? `${selectedLocObj.code} ${tr("Blocked Activities", "أنشطة موقوفة")}`
                    : tr("Blocked Activities", "أنشطة موقوفة")}
                </p>
                <p className="font-mono font-bold text-rose-700 mt-0.5">
                  {blockedCount} / {blockedCount + readyCount}
                </p>
              </div>
            </div>

            {filteredRollups.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredRollups.map((loc: any) => (
                  <div key={loc.locationId} className="bg-slate-50 rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
                    <div>
                      <span className="font-bold text-slate-900">{loc.code} — {loc.name}</span>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {tr("Approved Qty:", "الكمية المعتمدة:")} <strong className="font-mono">{loc.approvedQtySum}</strong> · {tr("Pending:", "معلق:")} <strong className="font-mono">{loc.pendingQtySum}</strong>
                      </div>
                    </div>
                    <StatusBadge
                      status={loc.overallLocationPct !== null ? `${loc.overallLocationPct}%` : "DEFERRED %"}
                      variant={loc.overallLocationPct !== null ? "info" : "warning"}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
