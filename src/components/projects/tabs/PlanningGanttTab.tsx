import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Calendar,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  Play,
  Upload,
  Maximize2,
  Minimize2,
  History,
  Flag,
  Layers,
  MapPin,
  RefreshCw,
  Search,
  Edit2,
  X,
  ZoomIn,
  ChevronDown,
  ChevronRight,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { ActionButton, StatusBadge, EmptyState } from "../../SharedComponents";
import { hasPermission } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => sessionRoleValue() || "Viewer";

function parseHolidaysArray(cal: any): string[] {
  if (!cal) return [];
  if (Array.isArray(cal.holidays)) {
    return cal.holidays.map((h: any) => String(h).trim()).filter((s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s));
  }
  if (typeof cal.holidays === "string") {
    try {
      const parsed = JSON.parse(cal.holidays);
      if (Array.isArray(parsed)) {
        return parsed.map((h: any) => String(h).trim()).filter((s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s));
      }
    } catch {
      return [];
    }
  }
  return [];
}

export default function PlanningGanttTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const canEdit = hasPermission(role, "projects", "edit");
  const canApprove = hasPermission(role, "projects", "approve");

  const defaultStatusDate = project?.startDate
    ? String(project.startDate).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const [planning, setPlanning] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [fullPage, setFullPage] = useState(false);
  const [locationFilter, setLocationFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [ganttZoom, setGanttZoom] = useState<"DAY" | "WEEK" | "MONTH">("WEEK");
  const [collapsedWbs, setCollapsedWbs] = useState<Record<string, boolean>>({});
  const [showDepsList, setShowDepsList] = useState(false);

  const [durationBasis, setDurationBasis] = useState<"CALENDAR_DAYS" | "WORKING_DAYS">("CALENDAR_DAYS");
  const [holidaysText, setHolidaysText] = useState("");
  const [loadedCalSnapshot, setLoadedCalSnapshot] = useState<{ id?: string; name?: string; durationBasis: string; holidaysKey: string } | null>(null);
  const [statusDate, setStatusDate] = useState(defaultStatusDate);
  const [draftSim, setDraftSim] = useState<any>(null);

  // Modals / Inline Forms
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [importFileName, setImportFileName] = useState("schedule-import.csv");
  const [previewResult, setPreviewResult] = useState<any>(null);

  const [showDepForm, setShowDepForm] = useState(false);
  const [depForm, setDepForm] = useState({ predecessorId: "", successorId: "", dependencyType: "FS", lagDays: "0" });

  const [showBaselineForm, setShowBaselineForm] = useState(false);
  const [baselineLabel, setBaselineLabel] = useState("");
  const [baselineReason, setBaselineReason] = useState("");

  const [editingActivity, setEditingActivity] = useState<any>(null);
  const [activityForm, setActivityForm] = useState({
    actualStartDate: "",
    actualFinishDate: "",
    remainingDurationDays: "0",
    notes: "",
  });
  const [savingActivity, setSavingActivity] = useState(false);

  const [locForm, setLocForm] = useState({ code: "", name: "" });
  const [secForm, setSecForm] = useState({ code: "", name: "", locationId: "" });

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(null), 5000);
    return () => clearTimeout(timer);
  }, [success]);

  const loadPlanning = async () => {
    if (!project?.id) return;
    setLoading(true);
    try {
      const res = await axios.get(`/api/projects/${project.id}/planning`);
      setPlanning(res.data);
      const rawDefaultCal =
        (res.data?.calendars || []).find((c: any) => c.isDefault) ||
        (res.data?.calendars || [])[0] ||
        res.data?.activeCalendar;
      const basis =
        res.data?.activeCalendar?.durationBasis ||
        rawDefaultCal?.durationBasis ||
        "CALENDAR_DAYS";
      setDurationBasis(basis === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS");

      const parsedHolidays = parseHolidaysArray(rawDefaultCal).length
        ? parseHolidaysArray(rawDefaultCal)
        : parseHolidaysArray(res.data?.activeCalendar);
      setHolidaysText(parsedHolidays.join(", "));
      setLoadedCalSnapshot({
        id: rawDefaultCal?.id || res.data?.activeCalendar?.id || undefined,
        name: rawDefaultCal?.name || res.data?.activeCalendar?.name || undefined,
        durationBasis: basis === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS",
        holidaysKey: parsedHolidays.join(","),
      });
      setDraftSim(res.data?.simulation || null);
      setError(res.data?.simulationError || null);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load planning & schedule.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlanning();
  }, [project?.id]);

  const handleRecalculateDraft = async (publishDraft = false) => {
    setError(null);
    setSuccess(null);
    const holidays = holidaysText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
    try {
      const calChanged =
        loadedCalSnapshot &&
        (loadedCalSnapshot.durationBasis !== durationBasis ||
          loadedCalSnapshot.holidaysKey !== holidays.join(","));
      if (canEdit && calChanged) {
        await axios.post(`/api/projects/${project.id}/calendars`, {
          id: loadedCalSnapshot?.id,
          name:
            loadedCalSnapshot?.name ||
            (durationBasis === "CALENDAR_DAYS" ? "Inclusive Calendar (7d/wk)" : "Saudi Workweek (Sun–Thu)"),
          durationBasis,
          holidays,
          isDefault: true,
        });
        setLoadedCalSnapshot({
          id: loadedCalSnapshot?.id,
          name: loadedCalSnapshot?.name,
          durationBasis,
          holidaysKey: holidays.join(","),
        });
      }

      const res = await axios.post(`/api/projects/${project.id}/planning/recalculate`, {
        durationBasis,
        holidays,
        statusDate,
        publishDraft,
      });
      setDraftSim(res.data);
      setSuccess(
        publishDraft
          ? tr("Draft schedule forecast published (approved baseline preserved).", "تم نشر التوقعات المسودة (مع الحفاظ على خط الأساس المعتمد).")
          : tr("Draft schedule recalculated in memory. Review affected activities before publishing.", "تمت إعادة حساب المسودة. راجع الأنشطة المتأثرة قبل النشر.")
      );
      if (publishDraft) {
        await loadPlanning();
        onUpdate();
      }
    } catch (err: any) {
      setError(err.response?.data?.error || "Schedule recalculation failed.");
    }
  };

  const handlePreviewCsv = async () => {
    setError(null);
    try {
      const res = await axios.post(`/api/projects/${project.id}/planning/import-preview`, {
        sourceFileName: importFileName,
        format: "CSV",
        durationBasis,
        csvText,
      });
      setPreviewResult(res.data);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to parse schedule CSV.");
    }
  };

  const handleApplyImport = async () => {
    if (!previewResult?.batch?.id) return;
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/planning/import-apply/${previewResult.batch.id}`);
      setSuccess(tr("Schedule imported and reconciled by source activity ID.", "تم استيراد الجدول الزمني ومطابقته حسب المعرّف المصدري."));
      setShowImport(false);
      setPreviewResult(null);
      await loadPlanning();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to apply schedule import.");
    }
  };

  const handleAddDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/planning/dependencies`, {
        predecessorId: depForm.predecessorId,
        successorId: depForm.successorId,
        dependencyType: depForm.dependencyType,
        lagDays: parseInt(depForm.lagDays, 10) || 0,
        lagCalendarBasis: durationBasis,
      });
      setShowDepForm(false);
      setSuccess(tr("Dependency saved and cycle-checked.", "تم حفظ العلاقة وفحص الدورات."));
      await loadPlanning();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to add dependency.");
    }
  };

  const handleResolveFlaggedDep = async (depId: string, dependencyType: "FS" | "SS", lagDays: number) => {
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/planning/dependencies/${depId}/resolve`, {
        dependencyType,
        lagDays,
        note: `Confirmed ${dependencyType}+${lagDays} in planning review`,
      });
      setSuccess(tr(`Dependency confirmed as ${dependencyType}+${lagDays}.`, `تم تأكيد العلاقة كـ ${dependencyType}+${lagDays}.`));
      await loadPlanning();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to resolve dependency flag.");
    }
  };

  const handleDeleteDependency = async (depId: string) => {
    setError(null);
    try {
      await axios.delete(`/api/projects/${project.id}/planning/dependencies/${depId}`);
      setSuccess(tr("Dependency removed and CPM recalculated.", "تم حذف العلاقة وإعادة حساب المسار الحرج."));
      await loadPlanning();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to delete dependency.");
    }
  };

  const handleBaselineAction = async (action: "SUBMIT" | "APPROVE") => {
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/planning/baselines`, {
        action,
        label: baselineLabel || undefined,
        reason: baselineReason.trim(),
        statusDate,
      });
      setShowBaselineForm(false);
      setBaselineLabel("");
      setBaselineReason("");
      setSuccess(
        action === "APPROVE"
          ? tr("Baseline approved and locked.", "تم اعتماد خط الأساس وتثبيته.")
          : tr("Baseline revision submitted for approval.", "تم إرسال نسخة خط الأساس للاعتماد.")
      );
      await loadPlanning();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save schedule baseline.");
    }
  };

  const handleApproveBaselineRevision = async (baseline: any) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/planning/baselines`, {
        action: "APPROVE",
        baselineId: baseline.id,
        label: baseline.label || undefined,
        reason: baseline.reason || `Approved ${baseline.label}`,
        statusDate: baseline.statusDate || statusDate,
        calendarId: baseline.calendarId || undefined,
      });
      setSuccess(tr(`Approved baseline revision ${baseline.label}.`, `تم اعتماد خط الأساس ${baseline.label}.`));
      await loadPlanning();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to approve baseline revision.");
    }
  };

  const openActivityEditor = (act: any) => {
    setEditingActivity(act);
    setActivityForm({
      actualStartDate: act.actualStartDate || "",
      actualFinishDate: act.actualFinishDate || "",
      remainingDurationDays: String(act.remainingDurationDays ?? act.durationDays ?? 0),
      notes: act.notes || "",
    });
  };

  const handleSaveActivityActuals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingActivity) return;
    setSavingActivity(true);
    setError(null);
    setSuccess(null);
    try {
      await axios.put(`/api/projects/${project.id}/planning/activities/${editingActivity.id}`, {
        actualStartDate: activityForm.actualStartDate || null,
        actualFinishDate: activityForm.actualFinishDate || null,
        remainingDurationDays: Number.parseInt(activityForm.remainingDurationDays, 10) || 0,
        notes: activityForm.notes,
      });
      setSuccess(tr(`Updated actuals & remaining duration for ${editingActivity.sourceActivityId}.`, `تم تحديث التواريخ الفعلية والمدة المتبقية للنشاط ${editingActivity.sourceActivityId}.`));
      setEditingActivity(null);
      await loadPlanning();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to update activity dates.");
    } finally {
      setSavingActivity(false);
    }
  };

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locForm.code.trim() || !locForm.name.trim()) return;
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/locations`, locForm);
      setLocForm({ code: "", name: "" });
      await loadPlanning();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save location.");
    }
  };

  const handleAddSector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secForm.code.trim() || !secForm.name.trim()) return;
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/sectors`, secForm);
      setSecForm({ code: "", name: "", locationId: "" });
      await loadPlanning();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save sector.");
    }
  };

  const simById = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of draftSim?.activities || []) map.set(row.id, row);
    return map;
  }, [draftSim]);

  const activities = planning?.activities || [];
  const filteredActivities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchesLoc = (a: any) =>
      locationFilter === "ALL" ||
      a.location?.code === locationFilter ||
      (locationFilter === "SHARED" && !a.locationId);
    const matchesLeaf = (a: any) => {
      if (!matchesLoc(a)) return false;
      const sim = simById.get(a.id);
      const isCrit = sim ? sim.calculatedCritical : a.calculatedCritical;
      if (criticalOnly && !isCrit) return false;
      if (q) {
        const hay = `${a.sourceActivityId || ""} ${a.wbsCode || ""} ${a.name || ""} ${a.wbsGroup || ""} ${a.location?.code || ""} ${a.sector?.code || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const nonGroups = activities.filter((a: any) => a.activityType !== "GROUP" && matchesLeaf(a));
    return activities.filter((a: any) => {
      if (a.activityType !== "GROUP") return matchesLeaf(a);
      if (!q && !criticalOnly && locationFilter === "ALL") return true;
      return nonGroups.some(
        (child: any) => child.wbsCode === a.wbsCode || (a.wbsCode && child.wbsCode?.startsWith(`${a.wbsCode}.`))
      );
    });
  }, [activities, locationFilter, searchQuery, criticalOnly, simById]);

  const ganttBounds = useMemo(() => {
    const starts: number[] = [];
    const ends: number[] = [];
    for (const a of filteredActivities) {
      const sim = simById.get(a.id);
      const s = sim?.draftStartDate || a.forecastStartDate || a.plannedStartDate;
      const f = sim?.draftFinishDate || a.forecastFinishDate || a.plannedFinishDate;
      if (s) starts.push(Date.parse(`${s}T00:00:00Z`));
      if (f) ends.push(Date.parse(`${f}T00:00:00Z`));
    }
    const fallbackStartMs = Date.parse(`${defaultStatusDate}T00:00:00Z`);
    const minMs = starts.length ? Math.min(...starts) : fallbackStartMs;
    const maxMs = ends.length ? Math.max(...ends) : minMs + 30 * 86_400_000;
    const totalDays = Math.max(1, Math.round((maxMs - minMs) / 86_400_000) + 1);
    return { minMs, maxMs, totalDays };
  }, [filteredActivities, simById, defaultStatusDate]);

  const statusDatePct = useMemo(() => {
    if (!statusDate || !/^\d{4}-\d{2}-\d{2}$/.test(statusDate)) return null;
    const ms = Date.parse(`${statusDate}T00:00:00Z`);
    if (!Number.isFinite(ms)) return null;
    const pct = ((ms - ganttBounds.minMs) / 86_400_000 / ganttBounds.totalDays) * 100;
    if (pct < 0 || pct > 100) return null;
    return pct;
  }, [statusDate, ganttBounds]);

  const ganttTimelineMinWidth = useMemo(() => {
    if (ganttZoom === "DAY") return Math.max(480, ganttBounds.totalDays * 18);
    if (ganttZoom === "WEEK") return Math.max(360, ganttBounds.totalDays * 6);
    return 340;
  }, [ganttZoom, ganttBounds.totalDays]);

  const actById = useMemo(() => {
    const m = new Map<string, any>();
    for (const a of activities) m.set(a.id, a);
    return m;
  }, [activities]);

  // Build hierarchical display rows: keep native GROUP rows when present, or synthesize WBS group headers from wbsGroup
  const displayRows = useMemo(() => {
    const hasNativeGroups = activities.some((a: any) => a.activityType === "GROUP");
    if (hasNativeGroups) {
      const rows: any[] = [];
      let currentGroupKey: string | null = null;
      for (const act of filteredActivities) {
        if (act.activityType === "GROUP") {
          currentGroupKey = act.wbsCode || act.wbsGroup || act.id;
          rows.push({ ...act, _groupKey: currentGroupKey, _isSyntheticGroup: false });
        } else {
          const parent = activities.find(
            (g: any) =>
              g.activityType === "GROUP" &&
              ((g.wbsCode && act.wbsCode && (act.wbsCode === g.wbsCode || act.wbsCode.startsWith(`${g.wbsCode}.`))) ||
                (g.wbsGroup && act.wbsGroup === g.wbsGroup))
          );
          const gk = parent ? (parent.wbsCode || parent.wbsGroup || parent.id) : currentGroupKey || act.wbsGroup || "__ungrouped";
          if (!collapsedWbs[gk]) {
            rows.push({ ...act, _groupKey: gk });
          }
        }
      }
      return rows;
    }

    const groups = new Map<string, any[]>();
    for (const act of filteredActivities) {
      const gk = act.wbsGroup || "Work Package";
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk)!.push(act);
    }
    const rows: any[] = [];
    for (const [gk, items] of groups.entries()) {
      const starts = items.map((i) => simById.get(i.id)?.draftStartDate || i.forecastStartDate || i.plannedStartDate).filter(Boolean).sort();
      const finishes = items.map((i) => simById.get(i.id)?.draftFinishDate || i.forecastFinishDate || i.plannedFinishDate).filter(Boolean).sort();
      const bStarts = items.map((i) => i.baselineStartDate).filter(Boolean).sort();
      const bFinishes = items.map((i) => i.baselineFinishDate).filter(Boolean).sort();
      const s = starts[0] || "";
      const f = finishes[finishes.length - 1] || "";
      const dur = s && f ? Math.max(1, Math.round((Date.parse(`${f}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`)) / 86_400_000) + 1) : 0;
      rows.push({
        id: `SYN-${gk}`,
        sourceActivityId: "WBS",
        wbsCode: items[0]?.wbsCode?.split(".")[0] || "",
        wbsGroup: gk,
        activityType: "GROUP",
        name: `${gk} (${items.length})`,
        durationDays: dur,
        plannedStartDate: s,
        plannedFinishDate: f,
        forecastStartDate: s,
        forecastFinishDate: f,
        baselineStartDate: bStarts[0] || null,
        baselineFinishDate: bFinishes[bFinishes.length - 1] || null,
        progressPct: items.length ? Math.round(items.reduce((acc, i) => acc + Number(i.progressPct || 0), 0) / items.length) : 0,
        _groupKey: gk,
        _isSyntheticGroup: true,
      });
      if (!collapsedWbs[gk]) {
        for (const it of items) rows.push({ ...it, _groupKey: gk });
      }
    }
    return rows;
  }, [activities, filteredActivities, collapsedWbs, simById]);

  const ganttTicks = useMemo(() => {
    const stepDays = ganttZoom === "DAY" ? 7 : ganttZoom === "WEEK" ? 14 : Math.max(15, Math.ceil(ganttBounds.totalDays / 6));
    const ticks: { label: string; leftPct: number }[] = [];
    for (let d = 0; d < ganttBounds.totalDays; d += stepDays) {
      const ms = ganttBounds.minMs + d * 86_400_000;
      const iso = new Date(ms).toISOString().slice(5, 10);
      ticks.push({ label: iso, leftPct: (d / ganttBounds.totalDays) * 100 });
    }
    return ticks;
  }, [ganttBounds, ganttZoom]);

  const scheduleCurveData = useMemo(() => {
    const tasks = activities.filter((a: any) => a.activityType !== "GROUP");
    if (!tasks.length) return [];
    const points = 7;
    const total = tasks.length;
    const out: { date: string; plannedPct: number; forecastPct: number; progressPct: number }[] = [];
    for (let i = 0; i <= points; i++) {
      const ms = Math.round(ganttBounds.minMs + ((ganttBounds.maxMs - ganttBounds.minMs) * i) / points);
      const iso = new Date(ms).toISOString().slice(0, 10);
      let planned = 0;
      let forecast = 0;
      let actualDone = 0;
      for (const t of tasks) {
        const ps = t.baselineStartDate || t.plannedStartDate;
        const pf = t.baselineFinishDate || t.plannedFinishDate;
        if (pf && pf <= iso) planned += 1;
        else if (ps && pf && ps <= iso) planned += 0.5;

        const sim = simById.get(t.id);
        const fs = sim?.draftStartDate || t.forecastStartDate || t.plannedStartDate;
        const ff = sim?.draftFinishDate || t.forecastFinishDate || t.plannedFinishDate;
        if (ff && ff <= iso) forecast += 1;
        else if (fs && ff && fs <= iso) forecast += 0.5;

        if (t.actualFinishDate && t.actualFinishDate <= iso) actualDone += 1;
        else if (iso <= statusDate) actualDone += Number(t.progressPct || 0) / 100;
      }
      out.push({
        date: iso.slice(5),
        plannedPct: Math.round((planned / total) * 100),
        forecastPct: Math.round((forecast / total) * 100),
        progressPct: Math.min(100, Math.round((actualDone / total) * 100)),
      });
    }
    return out;
  }, [activities, ganttBounds, simById, statusDate]);

  if (loading && !planning) {
    return (
      <div className="bg-white rounded-xl border border-brand-border p-10 flex items-center justify-center text-xs text-slate-500 gap-2">
        <RefreshCw className="animate-spin text-brand-purple" size={16} />
        <span>{tr("Loading CPM schedule & Gantt workspace...", "جاري تحميل الجدول الزمني ومخطط جانت...")}</span>
      </div>
    );
  }

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className={
        fullPage
          ? "fixed inset-0 z-50 bg-slate-50 overflow-y-auto p-4 sm:p-6 space-y-5"
          : "space-y-5 w-full animate-fade-in"
      }
    >
      {/* Top Action & Calendar Header */}
      <div className="bg-white rounded-xl border border-brand-border p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Calendar size={18} className="text-brand-purple" />
              <span>{tr("Stage 1: WBS, CPM Network & Full-Page Gantt", "المرحلة ١: هيكل العمل والشبكة الحرجة ومخطط جانت")}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {tr(
                "Compare approved baseline, draft simulation, and actuals under explicit calendar and FS/SS dependency rules.",
                "مقارنة خط الأساس المعتمد، والمحاكاة المسودة، والتنفيذ الفعلي وفق التقويم وعلاقات FS وSS."
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <>
                <ActionButton icon={Upload} variant="outline" onClick={() => setShowImport(!showImport)}>
                  {tr("Import CSV / Excel", "استيراد CSV / Excel")}
                </ActionButton>
                <ActionButton icon={GitBranch} variant="outline" onClick={() => setShowDepForm(!showDepForm)}>
                  {tr("Add Link (FS/SS)", "إضافة علاقة (FS/SS)")}
                </ActionButton>
                <ActionButton icon={Flag} variant="primary" onClick={() => setShowBaselineForm(!showBaselineForm)}>
                  {tr("Save Baseline", "حفظ خط الأساس")}
                </ActionButton>
              </>
            )}
            <ActionButton
              icon={fullPage ? Minimize2 : Maximize2}
              variant="outline"
              onClick={() => setFullPage(!fullPage)}
            >
              {fullPage ? tr("Exit Full Page", "إنهاء ملء الشاشة") : tr("Full-Page Gantt", "ملء الشاشة جانت")}
            </ActionButton>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-slate-50 rounded-lg border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-slate-500">{tr("WBS Structure", "هيكل الجدول")}</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5">
              {planning?.summary?.groupCount ?? 0}G · {planning?.summary?.activityCount ?? 0}A · {planning?.summary?.milestoneCount ?? 0}M
            </p>
          </div>
          <div className="bg-slate-50 rounded-lg border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-slate-500">{tr("Active Baseline", "خط الأساس المعتمد")}</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5">
              {planning?.activeBaseline ? `${planning.activeBaseline.label} (${planning.activeBaseline.plannedFinishDate})` : tr("Unapproved Draft", "مسودة غير معتمدة")}
            </p>
          </div>
          <div className="bg-slate-50 rounded-lg border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-slate-500">{tr("Simulated Forecast", "التوقع المحسوب")}</p>
            <p className="text-sm font-bold text-brand-purple mt-0.5">
              {draftSim ? `${draftSim.projectStartDate} → ${draftSim.projectFinishDate}` : "—"}
            </p>
          </div>
          <div className="bg-slate-50 rounded-lg border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-slate-500">{tr("Basis Duration", "المدة حسب التقويم")}</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5">
              {draftSim ? `${draftSim.totalDurationInBasis} ${durationBasis === "CALENDAR_DAYS" ? "cal days" : "work days"}` : "—"}
            </p>
          </div>
          <div className="bg-amber-50 rounded-lg border border-amber-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-amber-800">{tr("Link Review Flags", "مراجعات العلاقات")}</p>
            <p className="text-sm font-bold text-amber-900 mt-0.5">
              {planning?.summary?.unresolvedDependencyReviews ?? 0} {tr("Pending", "معلقة")}
            </p>
          </div>
          <div className="bg-rose-50 rounded-lg border border-rose-200 px-3 py-2">
            <p className="text-[11px] font-semibold text-rose-800">{tr("Criticality Diffs", "فروقات الحرجية")}</p>
            <p className="text-sm font-bold text-rose-900 mt-0.5">
              {planning?.summary?.criticalityDiscrepancies ?? 0} {tr("Items", "بنود")}
            </p>
          </div>
        </div>

        {/* Simulation & Calendar Controls */}
        <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-100 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{tr("Location / Substation", "الموقع / المحطة")}</label>
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
            >
              <option value="ALL">{tr("All Locations & Shared Scope", "جميع المواقع والنطاق المشترك")}</option>
              {(planning?.locations || []).map((loc: any) => (
                <option key={loc.id} value={loc.code}>{loc.code} — {loc.name}</option>
              ))}
              <option value="SHARED">{tr("Shared scope (unassigned)", "نطاق مشترك (غير مخصص)")}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{tr("Duration & Calendar Basis", "أساس المدة والتقويم")}</label>
            <select
              value={durationBasis}
              onChange={(e) => setDurationBasis(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
            >
              <option value="CALENDAR_DAYS">{tr("Calendar Days (Inclusive 7d/wk)", "أيام تقويمية شاملة (٧ أيام)")}</option>
              <option value="WORKING_DAYS">{tr("Saudi Workweek (Sun–Thu excl. Holidays)", "أيام عمل (الأحد–الخميس مستثنى العطل)")}</option>
            </select>
          </div>
          <div className="min-w-[200px]">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{tr("Holidays (YYYY-MM-DD)", "العطل الرسمية")}</label>
            <input
              type="text"
              value={holidaysText}
              onChange={(e) => setHolidaysText(e.target.value)}
              placeholder="2027-03-11, 2027-03-14"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{tr("Status Date", "تاريخ الحالة")}</label>
            <input
              type="date"
              value={statusDate}
              onChange={(e) => setStatusDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800"
            />
          </div>
          <ActionButton icon={Play} variant="outline" onClick={() => handleRecalculateDraft(false)}>
            {tr("Simulate Draft CPM", "محاكاة المسودة CPM")}
          </ActionButton>
          {canEdit && (
            <ActionButton variant="primary" onClick={() => handleRecalculateDraft(true)}>
              {tr("Publish Draft Forecast", "نشر التوقعات")}
            </ActionButton>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 p-0.5 cursor-pointer" aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}
      {success && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{success}</span>
          </div>
          <button type="button" onClick={() => setSuccess(null)} className="text-emerald-700 hover:text-emerald-950 p-0.5 cursor-pointer" aria-label="Dismiss message">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Flagged Schedule Review Items (A640->A710, A330 Criticality, Truncated CSV text) */}
      {(draftSim?.reviewFlags || []).length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
          <h4 className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle size={14} />
            <span>{tr("Engineering Schedule Review Queue", "عناصر مراجعة الجدول الهندسي")} ({draftSim.reviewFlags.length})</span>
          </h4>
          <div className="space-y-2">
            {draftSim.reviewFlags.map((flag: any, i: number) => (
              <div key={i} className="bg-white rounded-lg border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-slate-700">
                  <span className="font-mono font-bold text-amber-800 me-2">
                    {flag.kind === "DEPENDENCY_REVIEW"
                      ? `${flag.predecessorSourceId} → ${flag.successorSourceId}`
                      : flag.sourceActivityId}
                  </span>
                  <span>{flag.reason}</span>
                </div>
                {flag.kind === "DEPENDENCY_REVIEW" && canEdit && flag.dependencyId && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleResolveFlaggedDep(flag.dependencyId, "FS", 0)}
                      className="px-2 py-1 rounded bg-indigo-50 text-brand-purple font-semibold hover:bg-indigo-100 cursor-pointer"
                    >
                      {tr("Confirm FS+0 (Next Working Day)", "تأكيد FS+0 (يوم العمل التالي)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolveFlaggedDep(flag.dependencyId, "SS", 0)}
                      className="px-2 py-1 rounded bg-slate-100 text-slate-700 font-semibold hover:bg-slate-200 cursor-pointer"
                    >
                      {tr("Confirm Sector Overlap (SS)", "تأكيد تداخل القطاعات SS")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* CSV / Excel Import Modal Panel */}
      {showImport && (
        <div className="bg-white rounded-xl border border-indigo-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900">{tr("Import Schedule (CSV / Excel Tab-Delimited) with Row Preview", "استيراد الجدول الزمني (CSV / Excel) مع معاينة الأخطاء")}</h4>
            <button type="button" onClick={() => setShowImport(false)} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">✕</button>
          </div>
          <div className="flex flex-wrap gap-2 items-center text-xs">
            <input
              type="text"
              value={importFileName}
              onChange={(e) => setImportFileName(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300"
              placeholder="SS611-SS16-Schedule.csv"
            />
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setImportFileName(f.name);
                f.text().then(setCsvText);
              }}
              className="text-xs text-slate-600"
            />
          </div>
          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="sourceId,wbsCode,wbsGroup,activityType,name,durationDays,startDate,finishDate,predecessors,location,sector,sourceQtyText,sourceUnit,sourceCritical,notes"
            className="w-full font-mono text-xs p-3 rounded-lg border border-slate-300 bg-slate-50"
          />
          <div className="flex flex-wrap gap-2">
            <ActionButton variant="outline" onClick={handlePreviewCsv}>
              {tr("Run Validation Preview", "معاينة وفحص الصفوف")}
            </ActionButton>
            {previewResult && (previewResult.errors || []).length === 0 && (
              <ActionButton variant="primary" onClick={handleApplyImport}>
                {tr(`Apply Import (${previewResult.summary?.totalRows || 0} rows — Upsert by ID)`, `تطبيق الاستيراد (${previewResult.summary?.totalRows || 0} صف)`)}
              </ActionButton>
            )}
          </div>
          {previewResult && (
            <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 text-xs space-y-2">
              <div className="font-semibold text-slate-800">
                Groups: {previewResult.summary.groupCount} · Activities: {previewResult.summary.activityCount} · Milestones: {previewResult.summary.milestoneCount} · Errors: {previewResult.summary.errorCount} · Warnings: {previewResult.summary.warningCount}
              </div>
              {previewResult.errors?.map((er: any, idx: number) => (
                <div key={idx} className="text-rose-700 font-medium">Row {er.rowNumber} ({er.sourceId || "?"}): {er.message}</div>
              ))}
              {previewResult.warnings?.map((w: any, idx: number) => (
                <div key={idx} className="text-amber-700">Warning Row {w.rowNumber} ({w.sourceId || "?"}): {w.message}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add Dependency Form */}
      {showDepForm && (
        <form onSubmit={handleAddDependency} className="bg-white rounded-xl border border-brand-border p-4 shadow-xs flex flex-wrap items-end gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{tr("Predecessor", "النشاط السابق")}</label>
            <select required value={depForm.predecessorId} onChange={(e) => setDepForm({ ...depForm, predecessorId: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
              <option value="">Select...</option>
              {activities.filter((a: any) => a.activityType !== "GROUP").map((a: any) => (
                <option key={a.id} value={a.id}>{a.sourceActivityId} — {a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{tr("Type", "النوع")}</label>
            <select value={depForm.dependencyType} onChange={(e) => setDepForm({ ...depForm, dependencyType: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
              <option value="FS">FS (Finish-to-Start)</option>
              <option value="SS">SS (Start-to-Start)</option>
              <option value="UNSPECIFIED">UNSPECIFIED (Flag for review)</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{tr("Lag (Days)", "الفارق (أيام)")}</label>
            <input type="number" value={depForm.lagDays} onChange={(e) => setDepForm({ ...depForm, lagDays: e.target.value })} className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{tr("Successor", "النشاط اللاحق")}</label>
            <select required value={depForm.successorId} onChange={(e) => setDepForm({ ...depForm, successorId: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
              <option value="">Select...</option>
              {activities.filter((a: any) => a.activityType !== "GROUP").map((a: any) => (
                <option key={a.id} value={a.id}>{a.sourceActivityId} — {a.name}</option>
              ))}
            </select>
          </div>
          <ActionButton type="submit" variant="primary">{tr("Save Link", "حفظ العلاقة")}</ActionButton>
        </form>
      )}

      {/* Save / Approve Baseline Form */}
      {showBaselineForm && (
        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs flex flex-wrap items-end gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{tr("Baseline Label", "اسم النسخة")}</label>
            <input type="text" value={baselineLabel} onChange={(e) => setBaselineLabel(e.target.value)} placeholder="Baseline v1" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <div className="flex-1 min-w-[240px]">
            <label className="block font-semibold text-slate-600 mb-1">{tr("Change Reason (Required for Audit)", "سبب الاعتماد / التعديل")}</label>
            <input type="text" value={baselineReason} onChange={(e) => setBaselineReason(e.target.value)} placeholder="Initial contractual baseline review" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
          </div>
          <ActionButton variant="outline" disabled={!baselineReason.trim()} onClick={() => handleBaselineAction("SUBMIT")}>{tr("Submit Revision", "إرسال للاعتماد")}</ActionButton>
        </div>
      )}

      {/* Inline Activity Actuals & Remaining Duration Editor */}
      {editingActivity && canEdit && (
        <form onSubmit={handleSaveActivityActuals} className="bg-white rounded-xl border border-indigo-200 p-4 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
              <Edit2 size={14} className="text-brand-purple" />
              <span>
                {tr("Update Actual Dates & Remaining Duration:", "تحديث التواريخ الفعلية والمدة المتبقية:")}{" "}
                <span className="font-mono text-brand-purple">{editingActivity.sourceActivityId}</span> — {editingActivity.name}
              </span>
            </h4>
            <button type="button" onClick={() => setEditingActivity(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
              <X size={15} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">{tr("Actual Start Date", "تاريخ البداية الفعلي")}</label>
              <input
                type="date"
                value={activityForm.actualStartDate}
                onChange={(e) => setActivityForm({ ...activityForm, actualStartDate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">{tr("Actual Finish Date", "تاريخ الانتهاء الفعلي")}</label>
              <input
                type="date"
                value={activityForm.actualFinishDate}
                onChange={(e) => setActivityForm({ ...activityForm, actualFinishDate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">{tr("Remaining Duration (Days)", "المدة المتبقية (أيام)")}</label>
              <input
                type="number"
                min="0"
                value={activityForm.remainingDurationDays}
                onChange={(e) => setActivityForm({ ...activityForm, remainingDurationDays: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">{tr("Field Notes", "ملاحظات التنفيذ")}</label>
              <input
                type="text"
                value={activityForm.notes}
                onChange={(e) => setActivityForm({ ...activityForm, notes: e.target.value })}
                placeholder="Progress / site update notes"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <ActionButton type="button" variant="outline" onClick={() => setEditingActivity(null)}>
              {tr("Cancel", "إلغاء")}
            </ActionButton>
            <ActionButton type="submit" variant="primary" loading={savingActivity}>
              {tr("Save Actuals", "حفظ التحديث")}
            </ActionButton>
          </div>
        </form>
      )}

      {/* Gantt Filter Toolbar, Zoom Controls & Legend */}
      <div className="bg-white rounded-xl border border-brand-border p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search size={13} className="text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr("Search ID, WBS, activity...", "بحث بالرمز أو النشاط...")}
              className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 w-52 focus:outline-none focus:border-brand-purple"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={criticalOnly}
              onChange={(e) => setCriticalOnly(e.target.checked)}
              className="accent-rose-600"
            />
            <span>{tr("Critical Only", "الحرجة فقط")}</span>
          </label>
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <ZoomIn size={13} className="text-slate-400 mx-1.5" />
            {(["DAY", "WEEK", "MONTH"] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setGanttZoom(z)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  ganttZoom === z ? "bg-white text-brand-purple shadow-2xs border border-slate-200" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {z === "DAY" ? tr("Day", "يوم") : z === "WEEK" ? tr("Week", "أسبوع") : tr("Month", "شهر")}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1.5 rounded-xs bg-slate-400/80 inline-block" />
            {tr("Baseline", "خط الأساس")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-xs bg-indigo-600 inline-block" />
            {tr("Forecast", "التوقع")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-xs bg-rose-500 inline-block" />
            {tr("Critical", "حرج")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 bg-amber-500 border border-amber-700 inline-block" />
            {tr("Milestone", "معلم")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 border-s-2 border-dashed border-amber-600 inline-block" />
            {tr("Status Date", "تاريخ الحالة")}
          </span>
        </div>
      </div>

      {/* Main WBS Table + Gantt Visualization */}
      {filteredActivities.length === 0 ? (
        <EmptyState
          title={activities.length === 0 ? tr("No Schedule Activities Imported Yet", "لا توجد أنشطة جدول زمني بعد") : tr("No Matching Activities", "لا توجد أنشطة مطابقة")}
          description={
            activities.length === 0
              ? tr("Use Import CSV / Excel above to load your WBS groups, activities, milestones, and FS/SS links.", "استخدم زر استيراد CSV / Excel أعلاه لتحميل مجموعات العمل والأنشطة والمعالم.")
              : tr("Adjust your search, location, or critical-only filter to view activities.", "عدّل البحث أو الفلتر لعرض الأنشطة.")
          }
          icon={Calendar}
        />
      ) : (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2.5 px-3 text-start whitespace-nowrap">ID / WBS</th>
                  <th className="py-2.5 px-3 text-start min-w-[220px]">{tr("Activity / Milestone", "النشاط / المعلم")}</th>
                  <th className="py-2.5 px-2 text-start whitespace-nowrap">{tr("Loc / Sector", "الموقع / القطاع")}</th>
                  <th className="py-2.5 px-2 text-center whitespace-nowrap">{tr("Dur / Rem", "المدة / المتبقي")}</th>
                  <th className="py-2.5 px-2 text-start whitespace-nowrap">{tr("Start → Finish", "البداية ← النهاية")}</th>
                  <th className="py-2.5 px-2 text-center whitespace-nowrap">{tr("Δ Base", "فرق الأساس")}</th>
                  <th className="py-2.5 px-2 text-center whitespace-nowrap">{tr("Float", "السماحية")}</th>
                  <th className="py-2.5 px-2 text-center whitespace-nowrap">{tr("Critical", "حرج")}</th>
                  {canEdit && <th className="py-2.5 px-2 text-center whitespace-nowrap">{tr("Update", "تحديث")}</th>}
                  <th className="py-2.5 px-3 text-start" style={{ minWidth: `${ganttTimelineMinWidth}px` }}>
                    <div className="flex items-center justify-between gap-2">
                      <span>{tr("Gantt Timeline (Baseline vs Forecast)", "مخطط جانت (الأساس مقابل التوقع)")}</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {new Date(ganttBounds.minMs).toISOString().slice(0, 10)} → {new Date(ganttBounds.maxMs).toISOString().slice(0, 10)}
                      </span>
                    </div>
                    <div className="relative h-4 mt-1 border-t border-slate-200/80 text-[9px] font-mono text-slate-400">
                      {ganttTicks.map((tk, idx) => (
                        <span key={idx} style={{ insetInlineStart: `${tk.leftPct}%` }} className="absolute top-0.5 -translate-x-1/2 whitespace-nowrap">
                          {tk.label}
                        </span>
                      ))}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayRows.map((act: any) => {
                  const sim = simById.get(act.id);
                  const dStart = sim?.draftStartDate || act.forecastStartDate || act.plannedStartDate;
                  const dFinish = sim?.draftFinishDate || act.forecastFinishDate || act.plannedFinishDate;
                  const isGroup = act.activityType === "GROUP";
                  const isMilestone = act.activityType === "MILESTONE";
                  const isCrit = sim ? sim.calculatedCritical : act.calculatedCritical;
                  const isCollapsed = isGroup && !!collapsedWbs[act._groupKey];
                  const deltaFinishDays =
                    act.baselineFinishDate && dFinish
                      ? Math.round((Date.parse(`${dFinish}T00:00:00Z`) - Date.parse(`${act.baselineFinishDate}T00:00:00Z`)) / 86_400_000)
                      : null;

                  let leftPct = 0;
                  let widthPct = 2;
                  if (dStart && dFinish) {
                    const sMs = Date.parse(`${dStart}T00:00:00Z`);
                    const fMs = Date.parse(`${dFinish}T00:00:00Z`);
                    leftPct = Math.max(0, Math.min(98, ((sMs - ganttBounds.minMs) / 86_400_000 / ganttBounds.totalDays) * 100));
                    const spanDays = Math.max(1, Math.round((fMs - sMs) / 86_400_000) + 1);
                    widthPct = isMilestone ? 2 : Math.max(2, Math.min(100 - leftPct, (spanDays / ganttBounds.totalDays) * 100));
                  }

                  let baseLeftPct = leftPct;
                  let baseWidthPct = widthPct;
                  if (act.baselineStartDate && act.baselineFinishDate) {
                    const bs = Date.parse(`${act.baselineStartDate}T00:00:00Z`);
                    const bf = Date.parse(`${act.baselineFinishDate}T00:00:00Z`);
                    baseLeftPct = Math.max(0, Math.min(98, ((bs - ganttBounds.minMs) / 86_400_000 / ganttBounds.totalDays) * 100));
                    baseWidthPct = Math.max(2, Math.min(100 - baseLeftPct, ((Math.round((bf - bs) / 86_400_000) + 1) / ganttBounds.totalDays) * 100));
                  }

                  return (
                    <tr key={act.id} className={isGroup ? "bg-slate-50/90 font-semibold" : "hover:bg-indigo-50/20"}>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        <span className={isGroup ? "text-slate-900" : "text-brand-purple font-bold"}>{act.sourceActivityId}</span>
                        <span className="text-slate-400 ms-1.5 text-[11px]">{act.wbsCode}</span>
                      </td>
                      <td className="py-2 px-3 text-slate-800">
                        <div className="flex items-center gap-1.5">
                          {isGroup && (
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedWbs((prev) => ({
                                  ...prev,
                                  [act._groupKey]: !prev[act._groupKey],
                                }))
                              }
                              aria-label={isCollapsed ? "Expand WBS group" : "Collapse WBS group"}
                              className="p-0.5 rounded hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                            >
                              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                            </button>
                          )}
                          {isGroup && <Layers size={13} className="text-slate-500 shrink-0" />}
                          {isMilestone && <Flag size={13} className="text-amber-600 shrink-0" />}
                          <span>{act.name}</span>
                        </div>
                        {act.sourceQtyText && (
                          <span className="text-[11px] text-amber-700 block">Source Qty: {act.sourceQtyText} {act.sourceUnit || ""}</span>
                        )}
                        {(act.actualStartDate || act.actualFinishDate) && (
                          <span className="text-[10px] text-emerald-700 font-mono block">
                            Actual: {act.actualStartDate || "—"} → {act.actualFinishDate || "In progress"}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-slate-600 whitespace-nowrap">
                        {act.location?.code || tr("Shared", "مشترك")}{act.sector?.code ? ` / ${act.sector.code}` : ""}
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-slate-700 whitespace-nowrap">
                        {isMilestone ? "0d" : `${sim?.durationDays ?? act.durationDays}d`}
                        {!isGroup && !isMilestone && act.remainingDurationDays !== undefined && act.remainingDurationDays !== null && (
                          <span className="text-[10px] text-slate-400 block">rem {act.remainingDurationDays}d</span>
                        )}
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px] whitespace-nowrap">
                        <div className="text-slate-800">{dStart || "—"} → {dFinish || "—"}</div>
                        {act.baselineFinishDate && act.baselineFinishDate !== dFinish && (
                          <div className="text-slate-400 line-through">{act.baselineStartDate} → {act.baselineFinishDate}</div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-[11px] whitespace-nowrap">
                        {deltaFinishDays === null ? (
                          <span className="text-slate-400">—</span>
                        ) : deltaFinishDays === 0 ? (
                          <span className="text-slate-500">0d</span>
                        ) : (
                          <span className={deltaFinishDays > 0 ? "text-rose-600 font-semibold" : "text-emerald-600 font-semibold"}>
                            {deltaFinishDays > 0 ? `+${deltaFinishDays}d` : `${deltaFinishDays}d`}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center font-mono">
                        {isGroup ? "—" : `${sim?.totalFloatDays ?? act.totalFloatDays ?? 0}d`}
                      </td>
                      <td className="py-2 px-2 text-center">
                        {isGroup ? (
                          "—"
                        ) : (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <StatusBadge
                              status={isCrit ? "CPM CRIT" : "FLOAT"}
                              variant={isCrit ? "error" : "success"}
                            />
                            {act.sourceCriticalFlag !== isCrit && (
                              <span className="text-[10px] text-amber-700 font-semibold">
                                {act.sourceCriticalFlag ? "PDF:Red" : "PDF:Normal"}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      {canEdit && (
                        <td className="py-2 px-2 text-center">
                          {!isGroup && (
                            <button
                              type="button"
                              onClick={() => openActivityEditor(act)}
                              title={tr("Update actual dates & remaining duration", "تحديث التواريخ الفعلية والمدة المتبقية")}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-purple hover:bg-indigo-50 transition-colors cursor-pointer"
                            >
                              <Edit2 size={13} />
                            </button>
                          )}
                        </td>
                      )}
                      <td className="py-2 px-3" style={{ minWidth: `${ganttTimelineMinWidth}px` }}>
                        <div className="relative h-6 bg-slate-100 rounded-md overflow-hidden border border-slate-200/70">
                          {statusDatePct !== null && (
                            <div
                              style={{ insetInlineStart: `${statusDatePct}%` }}
                              className="absolute top-0 bottom-0 border-s-2 border-dashed border-amber-600 z-10 pointer-events-none"
                              title={`Status Date: ${statusDate}`}
                            />
                          )}
                          {act.baselineStartDate && !isMilestone && (
                            <div
                              style={{ insetInlineStart: `${baseLeftPct}%`, width: `${baseWidthPct}%` }}
                              className="absolute bottom-0.5 h-1.5 bg-slate-400/70 rounded-xs"
                              title={`Baseline: ${act.baselineStartDate} -> ${act.baselineFinishDate}`}
                            />
                          )}
                          {isMilestone ? (
                            <div
                              style={{ insetInlineStart: `${leftPct}%` }}
                              className="absolute top-1.5 w-3 h-3 bg-amber-500 rotate-45 border border-amber-700"
                              title={`Milestone: ${dStart}`}
                            />
                          ) : (
                            <div
                              style={{ insetInlineStart: `${leftPct}%`, width: `${widthPct}%` }}
                              className={`absolute top-1 h-3 rounded-xs overflow-hidden ${
                                isGroup
                                  ? "bg-slate-700"
                                  : isCrit
                                    ? "bg-rose-500"
                                    : "bg-indigo-600"
                              }`}
                              title={`${act.sourceActivityId}: ${dStart} -> ${dFinish} (${Number(act.progressPct || 0)}%)`}
                            >
                              {Number(act.progressPct || 0) > 0 && (
                                <div
                                  style={{ width: `${Math.min(100, Math.max(0, Number(act.progressPct || 0)))}%` }}
                                  className="h-full bg-emerald-400/75"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Schedule S-Curve + CPM Dependency Links */}
      {activities.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {scheduleCurveData.length > 0 && (
            <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <TrendingUp size={14} className="text-brand-purple" />
                  <span>{tr("Schedule Completion Distribution (Baseline vs Forecast)", "منحنى توزيع إنجاز الجدول (الأساس مقابل التوقع)")}</span>
                </h4>
                <span className="text-[11px] text-slate-500">{tr("Activity count curve %", "نسبة اكتمال الأنشطة")}</span>
              </div>
              <div className="h-44 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={scheduleCurveData} margin={{ top: 6, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#64748b" }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "#64748b" }} unit="%" />
                    <Tooltip contentStyle={{ fontSize: "11px", borderRadius: "8px", borderColor: "#cbd5e1" }} />
                    <Bar dataKey="progressPct" name={tr("Reported %", "المنجز %")} fill="#c7d2fe" radius={[3, 3, 0, 0]} />
                    <Line type="monotone" dataKey="plannedPct" name={tr("Baseline %", "الأساس %")} stroke="#64748b" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="forecastPct" name={tr("Forecast %", "التوقع %")} stroke="#4F46E5" strokeWidth={2} dot={{ r: 2 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <GitBranch size={14} className="text-brand-purple" />
                <span>{tr("CPM Dependency Network", "شبكة العلاقات والاعتماديات")} ({(planning?.dependencies || []).length})</span>
              </h4>
              {(planning?.dependencies || []).length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowDepsList(!showDepsList)}
                  className="text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer"
                >
                  {showDepsList ? tr("Collapse", "طي") : tr("Show all", "عرض الكل")}
                </button>
              )}
            </div>
            {(planning?.dependencies || []).length === 0 ? (
              <p className="text-xs text-slate-400">{tr("No FS/SS dependencies defined yet.", "لم تتم إضافة علاقات FS/SS بعد.")}</p>
            ) : (
              <div className={`space-y-1.5 ${showDepsList ? "max-h-56 overflow-y-auto" : "max-h-44 overflow-y-auto"}`}>
                {(showDepsList ? planning.dependencies : planning.dependencies.slice(0, 12)).map((dep: any) => {
                  const pred = dep.predecessor || actById.get(dep.predecessorId);
                  const succ = dep.successor || actById.get(dep.successorId);
                  return (
                    <div key={dep.id} className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-slate-800 truncate">
                          {pred?.sourceActivityId || dep.predecessorId} → {succ?.sourceActivityId || dep.successorId}
                        </span>
                        <StatusBadge
                          status={`${dep.dependencyType}${dep.lagDays ? `+${dep.lagDays}d` : ""}`}
                          variant={dep.dependencyType === "UNSPECIFIED" ? "warning" : "info"}
                        />
                        {dep.reviewStatus === "NEEDS_REVIEW" && (
                          <span className="text-[10px] font-semibold text-amber-700">{tr("Needs review", "تحتاج مراجعة")}</span>
                        )}
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDependency(dep.id)}
                          aria-label={`Delete dependency ${pred?.sourceActivityId || ""} to ${succ?.sourceActivityId || ""}`}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 cursor-pointer shrink-0"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Locations/Sectors Setup + Baseline History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <MapPin size={14} className="text-brand-purple" />
            <span>{tr("Substations / Locations & Sectors", "المواقع / المحطات والقطاعات")}</span>
          </h4>
          <div className="flex flex-wrap gap-2">
            {(planning?.locations || []).map((loc: any) => (
              <span key={loc.id} className="px-2.5 py-1 rounded-lg bg-indigo-50 text-brand-purple border border-indigo-200 text-xs font-semibold">
                {loc.code}: {loc.name}
              </span>
            ))}
            {(planning?.sectors || []).map((sec: any) => (
              <span key={sec.id} className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 text-xs">
                {sec.code} {sec.isSharedScope ? "(Shared scope)" : ""}
              </span>
            ))}
          </div>
          {canEdit && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
              <form onSubmit={handleAddLocation} className="flex gap-1.5">
                <input value={locForm.code} onChange={(e) => setLocForm({ ...locForm, code: e.target.value })} placeholder="SS-611" className="w-20 px-2 py-1 rounded border border-slate-300" />
                <input value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} placeholder="Substation 611" className="flex-1 px-2 py-1 rounded border border-slate-300" />
                <ActionButton type="submit" variant="outline">+</ActionButton>
              </form>
              <form onSubmit={handleAddSector} className="flex gap-1.5">
                <input value={secForm.code} onChange={(e) => setSecForm({ ...secForm, code: e.target.value })} placeholder="SEC-A" className="w-20 px-2 py-1 rounded border border-slate-300" />
                <input value={secForm.name} onChange={(e) => setSecForm({ ...secForm, name: e.target.value })} placeholder="Sector A" className="flex-1 px-2 py-1 rounded border border-slate-300" />
                <ActionButton type="submit" variant="outline">+</ActionButton>
              </form>
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <History size={14} className="text-brand-purple" />
            <span>{tr("Approved Baseline & Revision History", "سجل نسخ خط الأساس المعتمد")}</span>
          </h4>
          {(planning?.baselines || []).length === 0 ? (
            <p className="text-xs text-slate-400">{tr("No schedule baseline saved yet.", "لم يُحفظ خط أساس بعد.")}</p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {planning.baselines.map((b: any) => (
                <div key={b.id} className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
                  <div>
                    <span className="font-bold text-slate-900">{b.label}</span>
                    <span className="text-slate-500 ms-2 font-mono">{b.plannedStartDate} → {b.plannedFinishDate}</span>
                    <p className="text-[11px] text-slate-500">{b.reason}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {b.status === "SUBMITTED" && canApprove && b.id === planning.baselines.find((row:any)=>row.status==="SUBMITTED")?.id && (
                      <button
                        type="button"
                        onClick={() => handleApproveBaselineRevision(b)}
                        className="px-2.5 py-1 rounded-md bg-brand-purple text-white text-[11px] font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
                      >
                        {tr("Approve Revision", "اعتماد النسخة")}
                      </button>
                    )}
                    <StatusBadge status={b.status} variant={b.status === "APPROVED" ? "success" : "warning"} />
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
