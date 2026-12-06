import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Save,
  CheckCircle2,
  Users,
  Clock,
  Sparkles,
  AlertCircle,
  CalendarClock,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  ActionButton,
  EmptyState,
} from "../SharedComponents";

interface DayCell {
  status: "PRESENT" | "ABSENT" | "ON_LEAVE" | "REST_DAY" | "SICK";
  regular_hours: number;
  overtime_hours: number;
  dirty?: boolean;
}

const STATUS_META: Record<
  DayCell["status"],
  { short: string; label: string; badgeClass: string; zeroHours: boolean }
> = {
  PRESENT: {
    short: "P",
    label: "Present",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    zeroHours: false,
  },
  ABSENT: {
    short: "A",
    label: "Absent",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    zeroHours: true,
  },
  ON_LEAVE: {
    short: "L",
    label: "On Leave",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    zeroHours: true,
  },
  REST_DAY: {
    short: "R",
    label: "Rest Day",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    zeroHours: true,
  },
  SICK: {
    short: "S",
    label: "Sick",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
    zeroHours: true,
  },
};

const STATUS_CYCLE: DayCell["status"][] = [
  "PRESENT",
  "REST_DAY",
  "ABSENT",
  "ON_LEAVE",
  "SICK",
];

function getSundayOfCurrentWeek(): string {
  const now = new Date();
  const day = now.getDay(); // 0 = Sun
  const sunday = new Date(now);
  sunday.setDate(now.getDate() - day);
  return sunday.toISOString().split("T")[0];
}

function addDaysIso(isoDate: string, offset: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().split("T")[0];
}

function formatDayHeader(isoDate: string): { dow: string; label: string; isWeekend: boolean } {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dowIndex = d.getUTCDay();
  return {
    dow: days[dowIndex],
    label: `${d.getUTCDate()} ${months[d.getUTCMonth()]}`,
    isWeekend: dowIndex === 5 || dowIndex === 6, // KSA weekend Fri/Sat
  };
}

export interface WeeklyMusterMatrixProps {
  requirementId?: string;
  embedded?: boolean;
  onCompileClick?: () => void;
}

export default function WeeklyMusterMatrix({
  requirementId,
  embedded = false,
  onCompileClick,
}: WeeklyMusterMatrixProps = {}) {
  const navigate = useNavigate();
  const activeRole = localStorage.getItem("gcm_user_role") || "Viewer";

  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [selectedGroup, setSelectedGroup] = useState<any>(null);
  const [weekStart, setWeekStart] = useState<string>(getSundayOfCurrentWeek);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // grid[workerId][isoDate] = DayCell
  const [grid, setGrid] = useState<Record<string, Record<string, DayCell>>>({});

  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)),
    [weekStart]
  );

  // Load deployment groups (scoped to requirementId when embedded inside a Requirement Profile)
  useEffect(() => {
    setLoadingGroups(true);
    const reqParam = requirementId
      ? `&manpower_requirement_id=${encodeURIComponent(requirementId)}`
      : "";
    apiFetch(`/api/manpower/deployment-groups?pageSize=200${reqParam}`, {
      headers: { "x-user-role": activeRole },
    })
      .then((res) => res.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : data?.items || [];
        setGroups(list);
        if (list.length > 0) {
          const active = list.find((g: any) => g.status === "ACTIVE") || list[0];
          setSelectedGroupId((prev) =>
            list.some((g: any) => g.id === prev) ? prev : active.id
          );
        } else {
          setSelectedGroupId("");
          setSelectedGroup(null);
          setGrid({});
        }
      })
      .catch((err) => {
        console.error(err);
        setGroups([]);
      })
      .finally(() => setLoadingGroups(false));
  }, [activeRole, requirementId]);

  // Load selected group roster + existing attendance for the 7-day range
  const loadMatrixData = async () => {
    if (!selectedGroupId) return;
    setLoadingMatrix(true);
    setFeedback(null);
    const startIso = weekDates[0];
    const endIso = weekDates[6];

    try {
      const [groupRes, attRes] = await Promise.all([
        apiFetch(`/api/manpower/deployment-groups/${selectedGroupId}`, {
          headers: { "x-user-role": activeRole },
        }),
        apiFetch(
          `/api/manpower/attendance?deployment_group_id=${encodeURIComponent(
            selectedGroupId
          )}&start_date=${encodeURIComponent(startIso)}&end_date=${encodeURIComponent(
            endIso
          )}&pageSize=500`,
          { headers: { "x-user-role": activeRole } }
        ),
      ]);

      const groupData = await groupRes.json();
      const attData = await attRes.json();
      setSelectedGroup(groupData);

      const attItems: any[] = Array.isArray(attData) ? attData : attData?.items || [];
      const activeWorkers: any[] = (groupData?.workers || []).filter(
        (dgw: any) => dgw.status === "ACTIVE" || attItems.some((a) => a.worker_id === dgw.worker_id)
      );

      const nextGrid: Record<string, Record<string, DayCell>> = {};
      for (const dgw of activeWorkers) {
        const wId = dgw.worker_id || dgw.worker?.id;
        if (!wId) continue;
        nextGrid[wId] = {};
        for (const iso of weekDates) {
          const isFri = new Date(`${iso}T00:00:00.000Z`).getUTCDay() === 5;
          nextGrid[wId][iso] = {
            status: isFri ? "REST_DAY" : "PRESENT",
            regular_hours: isFri ? 0 : 8,
            overtime_hours: 0,
            dirty: false,
          };
        }
      }

      for (const rec of attItems) {
        const wId = rec.worker_id;
        const iso = String(rec.work_date || "").slice(0, 10);
        if (!wId || !iso || !nextGrid[wId] || !nextGrid[wId][iso]) continue;
        const rawStatus = String(rec.attendance_status || "PRESENT").toUpperCase();
        const status: DayCell["status"] =
          rawStatus in STATUS_META ? (rawStatus as DayCell["status"]) : "PRESENT";
        nextGrid[wId][iso] = {
          status,
          regular_hours: Number(rec.regular_hours || 0),
          overtime_hours: Number(rec.overtime_hours || 0),
          dirty: false,
        };
      }

      setGrid(nextGrid);
    } catch (err: any) {
      console.error(err);
      setFeedback({ type: "error", text: err?.message || "Failed to load weekly muster data." });
    } finally {
      setLoadingMatrix(false);
    }
  };

  useEffect(() => {
    loadMatrixData();
  }, [selectedGroupId, weekStart, activeRole]);

  const rosterWorkers = useMemo(() => {
    const raw = selectedGroup?.workers || [];
    return raw.filter((dgw: any) => {
      const wId = dgw.worker_id || dgw.worker?.id;
      return wId && Boolean(grid[wId]);
    });
  }, [selectedGroup, grid]);

  const updateCell = (workerId: string, iso: string, patch: Partial<DayCell>) => {
    setGrid((prev) => {
      const current = prev[workerId]?.[iso] || {
        status: "PRESENT" as const,
        regular_hours: 8,
        overtime_hours: 0,
      };
      const merged: DayCell = { ...current, ...patch, dirty: true };
      if (STATUS_META[merged.status].zeroHours) {
        merged.regular_hours = 0;
        merged.overtime_hours = 0;
      }
      return {
        ...prev,
        [workerId]: {
          ...prev[workerId],
          [iso]: merged,
        },
      };
    });
  };

  const cycleStatus = (workerId: string, iso: string) => {
    const current = grid[workerId]?.[iso]?.status || "PRESENT";
    const nextIdx = (STATUS_CYCLE.indexOf(current) + 1) % STATUS_CYCLE.length;
    const nextStatus = STATUS_CYCLE[nextIdx];
    const zero = STATUS_META[nextStatus].zeroHours;
    updateCell(workerId, iso, {
      status: nextStatus,
      regular_hours: zero ? 0 : 8,
      overtime_hours: 0,
    });
  };

  const applyQuickFill = (workdayIndices: number[], regHrs: number, otHrs = 0) => {
    setGrid((prev) => {
      const next: Record<string, Record<string, DayCell>> = {};
      for (const wId of Object.keys(prev)) {
        next[wId] = {};
        for (const iso of weekDates) {
          const dow = new Date(`${iso}T00:00:00.000Z`).getUTCDay();
          const isWorkday = workdayIndices.includes(dow);
          next[wId][iso] = {
            status: isWorkday ? "PRESENT" : "REST_DAY",
            regular_hours: isWorkday ? regHrs : 0,
            overtime_hours: isWorkday ? otHrs : 0,
            dirty: true,
          };
        }
      }
      return next;
    });
    setFeedback(null);
  };

  const handleSaveMatrix = async () => {
    if (!selectedGroupId || rosterWorkers.length === 0) return;
    setSaving(true);
    setFeedback(null);

    const todayIso = new Date().toISOString().slice(0, 10);
    const attendance_rows: any[] = [];
    for (const dgw of rosterWorkers) {
      const wId = dgw.worker_id || dgw.worker?.id;
      const rowDays = grid[wId];
      if (!rowDays) continue;
      for (const iso of weekDates) {
        const cell = rowDays[iso];
        if (!cell) continue;
        // Wave M5: Never silently fabricate attendance on future dates unless explicitly edited by supervisor
        if (iso > todayIso && !cell.dirty) continue;
        attendance_rows.push({
          worker_id: wId,
          work_date: iso,
          attendance_status: cell.status,
          regular_hours: cell.regular_hours,
          overtime_hours: cell.overtime_hours,
        });
      }
    }
    if (attendance_rows.length === 0) {
      setSaving(false);
      setFeedback({ type: "error", text: "No past/current or edited cells to save." });
      return;
    }

    try {
      const res = await apiFetch("/api/manpower/attendance", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole,
        },
        body: JSON.stringify({
          deployment_group_id: selectedGroupId,
          work_date: weekStart,
          attendance_rows,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to save weekly muster matrix");
      }

      setFeedback({
        type: "success",
        text: `Saved ${attendance_rows.length} muster entries across ${rosterWorkers.length} craftsmen (${weekDates[0]} to ${weekDates[6]}).`,
      });
      await loadMatrixData();
    } catch (err: any) {
      console.error(err);
      setFeedback({
        type: "error",
        text: err?.message || "Failed to persist weekly muster entries.",
      });
    } finally {
      setSaving(false);
    }
  };

  const totals = useMemo(() => {
    let regular = 0;
    let overtime = 0;
    let presentDays = 0;
    let absentDays = 0;

    for (const wId of Object.keys(grid)) {
      for (const iso of weekDates) {
        const cell = grid[wId]?.[iso];
        if (!cell) continue;
        regular += Number(cell.regular_hours || 0);
        overtime += Number(cell.overtime_hours || 0);
        if (cell.status === "PRESENT") presentDays += 1;
        if (cell.status === "ABSENT") absentDays += 1;
      }
    }
    return {
      regular: Math.round(regular * 100) / 100,
      overtime: Math.round(overtime * 100) / 100,
      presentDays,
      absentDays,
    };
  }, [grid, weekDates]);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header */}
      {!embedded ? (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
          <div>
            <PageBreadcrumb
              items={[
                { label: "Manpower" },
                { label: "Muster & Timesheets", href: "/manpower/group-timesheets" },
                { label: "Weekly Muster Matrix" },
              ]}
            />
            <h1 className="text-2xl font-semibold tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <CalendarClock size={22} />
              </div>
              <span>Weekly Bulk Muster Matrix</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Log an entire crew's 7-day KSA site muster (Sun–Sat) in a single pass with inline Regular & Overtime hours
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              icon={CalendarClock}
              variant="outline"
              onClick={() => (onCompileClick ? onCompileClick() : navigate("/manpower/group-timesheets/new"))}
            >
              Compile Timesheet
            </ActionButton>
            <ActionButton
              icon={Save}
              variant="primary"
              loading={saving}
              onClick={handleSaveMatrix}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              {saving ? "Saving Muster..." : "Save Weekly Muster"}
            </ActionButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Weekly Bulk Muster Matrix (Sun–Sat)</h3>
            <p className="text-xs text-slate-500">
              Log 7-day site attendance, Regular &amp; Overtime hours for this requirement's crews in a single pass
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              icon={CalendarClock}
              variant="outline"
              onClick={() => (onCompileClick ? onCompileClick() : navigate("/manpower/group-timesheets/new"))}
            >
              Compile Timesheet
            </ActionButton>
            <ActionButton
              icon={Save}
              variant="primary"
              loading={saving}
              onClick={handleSaveMatrix}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              {saving ? "Saving Muster..." : "Save Weekly Muster"}
            </ActionButton>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <SummaryCardGrid>
        <SummaryCard
          title="Crew Craftsmen"
          value={rosterWorkers.length}
          icon={Users}
          color="purple"
        />
        <SummaryCard
          title="Weekly Regular Hrs"
          value={`${totals.regular.toFixed(1)}h`}
          icon={Clock}
          color="blue"
        />
        <SummaryCard
          title="Weekly Overtime Hrs"
          value={`${totals.overtime.toFixed(1)}h`}
          icon={Sparkles}
          color="amber"
        />
        <SummaryCard
          title="Present / Absent Shifts"
          value={`${totals.presentDays} / ${totals.absentDays}`}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Controls Bar */}
      <div className="bg-white p-4 rounded-xl border border-brand-border shadow-xs space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          {/* Crew Selector */}
          <div className="lg:col-span-5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Active Deployment Crew
            </label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              disabled={loadingGroups}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:border-brand-purple"
            >
              {groups.length === 0 ? (
                <option value="">No deployment crews available</option>
              ) : (
                groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code} — {g.name} ({g.status})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Week Picker */}
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Week Starting (KSA Sun–Sat)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWeekStart((d) => addDaysIso(d, -7))}
                className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
                title="Previous Week"
              >
                <ChevronLeft size={14} />
              </button>
              <input
                type="date"
                value={weekStart}
                onChange={(e) => e.target.value && setWeekStart(e.target.value)}
                className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-brand-purple"
              />
              <button
                type="button"
                onClick={() => setWeekStart((d) => addDaysIso(d, 7))}
                className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600"
                title="Next Week"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          {/* Quick-Fill Templates */}
          <div className="lg:col-span-3 flex flex-wrap gap-1.5 justify-end">
            <button
              type="button"
              onClick={() => applyQuickFill([0, 1, 2, 3, 4], 8, 0)}
              className="px-2.5 py-2 rounded-lg text-[11px] font-bold bg-indigo-50 text-brand-purple border border-indigo-100 hover:bg-indigo-100 transition-colors"
            >
              Fill 8h Sun–Thu
            </button>
            <button
              type="button"
              onClick={() => applyQuickFill([0, 1, 2, 3, 4, 6], 8, 2)}
              className="px-2.5 py-2 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors"
            >
              6-Day (8+2 OT)
            </button>
            <button
              type="button"
              onClick={loadMatrixData}
              className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
              title="Reload saved attendance"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* Status Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-500">Click status badge to cycle:</span>
            {STATUS_CYCLE.map((st) => (
              <span
                key={st}
                className={`px-2 py-0.5 rounded border font-bold ${STATUS_META[st].badgeClass}`}
              >
                {STATUS_META[st].short} = {STATUS_META[st].label}
              </span>
            ))}
          </div>
          {selectedGroup && (
            <span className="text-slate-500 font-medium">
              Site: <strong className="text-slate-700">{selectedGroup.site_location || "Assigned Site"}</strong> • Shift:{" "}
              <strong className="text-slate-700">{selectedGroup.shift_type || "DAY"}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {feedback.type === "success" ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 7-Day Matrix Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {loadingMatrix ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center gap-2">
            <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-bold">Loading crew roster & weekly muster logs...</span>
          </div>
        ) : rosterWorkers.length === 0 ? (
          <EmptyState
            title="No Craftsmen in Selected Crew"
            description="Assign workers to this deployment group before logging weekly attendance."
            icon={Users}
            action={
              selectedGroupId ? (
                <ActionButton
                  variant="primary"
                  onClick={() => navigate(`/manpower/deployment-groups/${selectedGroupId}`)}
                >
                  Open Crew Roster
                </ActionButton>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4 min-w-[200px] sticky left-0 bg-slate-50 z-10 border-r border-slate-200">
                    Craftsman & Trade
                  </th>
                  {weekDates.map((iso) => {
                    const h = formatDayHeader(iso);
                    return (
                      <th
                        key={iso}
                        className={`py-3 px-2 text-center min-w-[118px] ${
                          h.isWeekend ? "bg-amber-50/60 text-amber-800" : ""
                        }`}
                      >
                        <div className="font-semibold">{h.dow}</div>
                        <div className="text-[11px] font-mono opacity-80">{h.label}</div>
                      </th>
                    );
                  })}
                  <th className="py-3 px-3 text-right min-w-[96px] border-l border-slate-200">
                    Week Total
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rosterWorkers.map((dgw: any) => {
                  const w = dgw.worker || {};
                  const wId = dgw.worker_id || w.id;
                  const workerName =
                    w.full_name || `${w.first_name || ""} ${w.last_name || ""}`.trim() || "Craftsman";
                  const rowReg = weekDates.reduce(
                    (s, iso) => s + Number(grid[wId]?.[iso]?.regular_hours || 0),
                    0
                  );
                  const rowOt = weekDates.reduce(
                    (s, iso) => s + Number(grid[wId]?.[iso]?.overtime_hours || 0),
                    0
                  );

                  return (
                    <tr key={wId} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 sticky left-0 bg-white z-10 border-r border-slate-200">
                        <div className="font-bold text-slate-900 leading-tight">{workerName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <span className="font-mono text-brand-purple font-bold">
                            {w.code || "WRK"}
                          </span>
                          <span>•</span>
                          <span className="truncate max-w-[120px]">
                            {dgw.trade || w.trade || "General"}
                          </span>
                        </div>
                      </td>

                      {weekDates.map((iso) => {
                        const cell = grid[wId]?.[iso] || {
                          status: "PRESENT" as const,
                          regular_hours: 8,
                          overtime_hours: 0,
                        };
                        const meta = STATUS_META[cell.status];
                        const h = formatDayHeader(iso);

                        return (
                          <td
                            key={iso}
                            className={`py-2 px-1.5 align-top ${
                              h.isWeekend ? "bg-amber-50/20" : ""
                            }`}
                          >
                            <div className="flex flex-col gap-1 items-center">
                              <button
                                type="button"
                                onClick={() => cycleStatus(wId, iso)}
                                title={`Status: ${meta.label} (click to cycle)`}
                                className={`w-full py-0.5 px-1.5 rounded border text-[11px] font-semibold transition-all cursor-pointer ${meta.badgeClass}`}
                              >
                                {meta.short} · {meta.label.split(" ")[0]}
                              </button>
                              <div className="flex items-center gap-1 w-full">
                                <input
                                  type="number"
                                  min={0}
                                  max={16}
                                  step={0.5}
                                  disabled={meta.zeroHours}
                                  value={cell.regular_hours}
                                  onChange={(e) =>
                                    updateCell(wId, iso, {
                                      regular_hours: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  title="Regular Hours"
                                  className="w-1/2 px-1 py-0.5 text-center font-mono text-[11px] font-bold bg-slate-50 border border-slate-200 rounded disabled:opacity-40"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  max={12}
                                  step={0.5}
                                  disabled={meta.zeroHours}
                                  value={cell.overtime_hours}
                                  onChange={(e) =>
                                    updateCell(wId, iso, {
                                      overtime_hours: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  title="Overtime Hours"
                                  className="w-1/2 px-1 py-0.5 text-center font-mono text-[11px] font-bold bg-amber-50/70 border border-amber-200 rounded text-amber-900 disabled:opacity-40"
                                />
                              </div>
                            </div>
                          </td>
                        );
                      })}

                      <td className="py-3 px-3 text-right font-mono border-l border-slate-200">
                        <div className="font-semibold text-slate-900">{rowReg.toFixed(1)}h</div>
                        <div className="text-[11px] font-bold text-amber-700">
                          +{rowOt.toFixed(1)}h OT
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
