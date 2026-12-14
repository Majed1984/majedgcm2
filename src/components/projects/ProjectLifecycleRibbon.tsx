import { useEffect, useState } from "react";
import axios from "axios";
import {
  CheckCircle2,
  CircleDot,
  AlertTriangle,
  Circle,
  ArrowRight,
  Compass,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { useLanguage } from "../../lib/i18n";

interface LifecycleCheck {
  key: string;
  labelEn: string;
  labelAr: string;
  passed: boolean;
}

interface LifecycleStage {
  id: string;
  order: number;
  standardRef: string;
  titleEn: string;
  titleAr: string;
  status: "COMPLETED" | "CURRENT" | "UPCOMING" | "BLOCKED";
  progressPct: number;
  blockerCount: number;
  targetTab: string;
  checks: LifecycleCheck[];
}

interface LifecyclePayload {
  currentStage: string;
  completedGates: number;
  totalGates: number;
  overallReadinessPct: number;
  stages: LifecycleStage[];
}

export default function ProjectLifecycleRibbon({
  project,
  activeWorkspace,
  onNavigateTab,
}: {
  project: any;
  activeWorkspace: string;
  onNavigateTab: (tab: string) => void;
}) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);

  const [lifecycle, setLifecycle] = useState<LifecyclePayload | null>(null);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!project?.id) return;
    let active = true;
    axios
      .get(`/api/projects/${project.id}/lifecycle`)
      .then((res) => {
        if (!active) return;
        const lc = res.data?.lifecycle || null;
        setLifecycle(lc);
        if (lc?.currentStage) {
          setSelectedStageId((prev) => prev || lc.currentStage);
        }
      })
      .catch(() => {
        if (active) setLifecycle(null);
      });
    return () => {
      active = false;
    };
  }, [project?.id, project?.status, project?.progress, project?.updatedAt, activeWorkspace]);

  if (!lifecycle || !Array.isArray(lifecycle.stages) || lifecycle.stages.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass size={16} className="text-brand-purple" />
            <span className="text-xs font-semibold text-slate-800">
              {tr("Unified Project Lifecycle (ISO 21502 · PMI · FIDIC)", "دورة حياة المشروع الموحدة (ISO 21502 · PMI · FIDIC)")}
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {tr("Active Workspace:", "مساحة العمل:")}{" "}
            <span className="text-brand-purple uppercase font-semibold">{activeWorkspace}</span>
          </span>
        </div>
      </div>
    );
  }

  const focusedStage =
    lifecycle.stages.find((s) => s.id === (selectedStageId || lifecycle.currentStage)) ||
    lifecycle.stages[0];

  return (
    <section
      dir={isRtl ? "rtl" : "ltr"}
      data-testid="project-lifecycle-ribbon"
      className="bg-white rounded-xl border border-brand-border p-4 sm:p-5 shadow-xs space-y-4 min-w-0"
    >
      {/* Executive Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-50 text-brand-purple border border-indigo-100 shrink-0">
            <Compass size={15} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-semibold text-slate-900">
                {tr("Unified Project Lifecycle Stage-Gates", "بوابات مراحل دورة حياة المشروع الموحدة")}
              </h2>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
                ISO 21502 · PMI · FIDIC
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              {tr("Current Gate:", "البوابة الحالية:")}{" "}
              <span className="font-semibold text-slate-700">
                {focusedStage ? `${String(focusedStage.order).padStart(2, "0")}. ${tr(focusedStage.titleEn, focusedStage.titleAr)}` : lifecycle.currentStage}
              </span>
              {" · "}
              {focusedStage?.standardRef}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-end">
            <div className="text-[11px] font-semibold text-slate-500">
              {tr("Gates Passed", "البوابات المنجزة")}:{" "}
              <span className="font-mono font-bold text-slate-900">
                {lifecycle.completedGates}/{lifecycle.totalGates}
              </span>
            </div>
            <div className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
              <div
                className="h-full bg-brand-purple rounded-full transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, lifecycle.overallReadinessPct))}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand-border text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <span>{tr(expanded ? "Hide Gate Checks" : "Gate Checklist", expanded ? "إخفاء الفحص" : "قائمة التحقق")}</span>
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {/* 7-Stage Interactive Horizontal Pipeline */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {lifecycle.stages.map((stage) => {
          const isFocused = focusedStage?.id === stage.id;
          const styleMap = {
            COMPLETED: {
              card: "bg-emerald-50/60 border-emerald-200 hover:border-emerald-300",
              badge: "text-emerald-700 bg-emerald-100/80",
              icon: <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />,
            },
            CURRENT: {
              card: "bg-indigo-50/70 border-brand-purple/50 hover:border-brand-purple",
              badge: "text-brand-purple bg-indigo-100",
              icon: <CircleDot size={14} className="text-brand-purple shrink-0" />,
            },
            BLOCKED: {
              card: "bg-amber-50/70 border-amber-300 hover:border-amber-400",
              badge: "text-amber-800 bg-amber-100",
              icon: <AlertTriangle size={14} className="text-amber-600 shrink-0" />,
            },
            UPCOMING: {
              card: "bg-slate-50/60 border-slate-200 hover:border-slate-300",
              badge: "text-slate-600 bg-slate-200/70",
              icon: <Circle size={14} className="text-slate-400 shrink-0" />,
            },
          }[stage.status];

          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => {
                setSelectedStageId(stage.id);
                setExpanded(true);
              }}
              className={`text-start p-2.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-2 min-w-0 ${styleMap.card} ${
                isFocused ? "ring-2 ring-brand-purple/25 shadow-xs" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${styleMap.badge}`}>
                  G{stage.order}
                </span>
                {styleMap.icon}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2">
                  {tr(stage.titleEn, stage.titleAr)}
                </p>
              </div>

              <div className="flex items-center justify-between gap-1 text-[10px] font-medium text-slate-500">
                <span className="font-mono">{stage.progressPct}%</span>
                {stage.blockerCount > 0 && stage.status !== "COMPLETED" && (
                  <span className="text-amber-700 font-semibold">
                    {stage.blockerCount} {tr("open", "معلق")}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Contextual Gate Checklist Drawer */}
      {expanded && focusedStage && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">
                {tr(`Gate ${focusedStage.order}: ${focusedStage.titleEn}`, `البوابة ${focusedStage.order}: ${focusedStage.titleAr}`)}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">{focusedStage.standardRef}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {focusedStage.checks.map((chk) => (
                <div
                  key={chk.key}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                    chk.passed
                      ? "bg-white border-emerald-200 text-emerald-900"
                      : "bg-white border-slate-200 text-slate-700"
                  }`}
                >
                  {chk.passed ? (
                    <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                  ) : (
                    <CircleDot size={13} className="text-amber-500 shrink-0" />
                  )}
                  <span className="truncate">{tr(chk.labelEn, chk.labelAr)}</span>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab(focusedStage.targetTab)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-purple text-white text-xs font-semibold hover:bg-indigo-700 transition-colors shrink-0 cursor-pointer"
          >
            <span>{tr("Open Gate Workspace", "فتح مساحة عمل البوابة")}</span>
            <ArrowRight size={13} className={isRtl ? "rotate-180" : ""} />
          </button>
        </div>
      )}
    </section>
  );
}
