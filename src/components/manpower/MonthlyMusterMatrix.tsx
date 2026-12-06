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

function getCurrentMonthYm(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function shiftMonthYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getMonthDates(ym: string): string[] {
  const [yStr, mStr] = ym.split("-");
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  return Array.from({ length: daysInMonth }, (_, idx) => {
    const day = String(idx + 1).padStart(2, "0");
    return `${year}-${String(monthIdx + 1).padStart(2, "0")}-${day}`;
  });
}

function formatMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return `${months[Number(mStr) - 1] || ""} ${yStr}`;
}

export interface MonthlyMusterMatrixProps {
  requirementId?: string;
  embedded?: boolean;
  onCompiledTimesheet?: (timesheetId: string) => void;
}

export default function MonthlyMusterMatrix({
  requirementId,
  embedded = false,
  onCompiledTimesheet,
}: MonthlyMusterMatrixProps) {
  const navigate = useNavigate();
  const activeRole = localStorage.getItem("gcm_user_role") || "Viewer";

  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [selectedGroup, setSelectedGroup] = useState<any>(null);
  const [monthYm, setMonthYm] = useState<string>(getCurrentMonthYm);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [saving, setSaving] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Selected cell for inline Reg/OT hour adjustment
  const [editingCell, setEditingCell] = useState<{ workerId: string; iso: string } | null>(null);

  // grid[workerId][isoDate] = DayCell
  const [grid, setGrid] = useState<Record<string, Record<string, DayCell>>>({});

  const monthDates = useMemo(() => getMonthDates(monthYm), [monthYm]);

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

  // Load selected group roster + existing attendance for full month
  const loadMatrixData = async () => {
    if (!selectedGroupId || monthDates.length === 0) return;
    setLoadingMatrix(true);
    setFeedback(null);
    const startIso = monthDates[0];
    const endIso = monthDates[monthDates.length - 1];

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
          )}&pageSize=2000`,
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
        for (const iso of monthDates) {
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
      setFeedback({ type: "error", text: err?.message || "Failed to load monthly muster matrix." });
    } finally {
      setLoadingMatrix(false);
    }
  };

  useEffect(() => {
    loadMatrixData();
  }, [selectedGroupId, monthYm, activeRole]);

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
        for (const iso of monthDates) {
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
      for (const iso of monthDates) {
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
          work_date: monthDates[0],
          attendance_rows,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to save monthly muster matrix");
      }

      setFeedback({
        type: "success",
        text: `Saved ${attendance_rows.length} monthly muster entries across ${rosterWorkers.length} craftsmen (${formatMonthLabel(monthYm)}).`,
      });
      await loadMatrixData();
    } catch (err: any) {
      console.error(err);
      setFeedback({
        type: "error",
        text: err?.message || "Failed to persist monthly muster entries.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCompileMonthlyTimesheet = async () => {
    if (!selectedGroupId || monthDates.length === 0) return;
    setCompiling(true);
    setFeedback(null);
    try {
      const res = await apiFetch("/api/manpower/group-timesheets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole,
        },
        body: JSON.stringify({
          deployment_group_id: selectedGroupId,
          start_date: monthDates[0],
          end_date: monthDates[monthDates.length - 1],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to compile monthly group timesheet");
      }
      setFeedback({
        type: "success",
        text: `Compiled Group Timesheet ${data.code || ""} for ${formatMonthLabel(monthYm)}.`,
      });
      if (onCompiledTimesheet && data.id) {
        onCompiledTimesheet(data.id);
      } else if (data.id) {
        navigate(`/manpower/group-timesheets/${data.id}`);
      }
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Failed to compile monthly timesheet.",
      });
    } finally {
      setCompiling(false);
    }
  };

  const totals = useMemo(() => {
    let regular = 0;
    let overtime = 0;
    let presentDays = 0;
    let absentDays = 0;

    for (const wId of Object.keys(grid)) {
      for (const iso of monthDates) {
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
  }, [grid, monthDates]);

  const activeEditCell =
    editingCell && grid[editingCell.workerId]?.[editingCell.iso]
      ? grid[editingCell.workerId][editingCell.iso]
      : null;

  return (
    <div className="w-full space-y-5 animate-fade-in">
      {/* Header (Standalone vs. Embedded inside Requirement Profile) */}
      {!embedded ? (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
          <div>
            <PageBreadcrumb
              items={[
                { label: "Manpower" },
                { label: "Muster & Timesheets", href: "/manpower/group-timesheets" },
                { label: "Monthly Muster Matrix" },
              ]}
            />
            <h1 className="text-2xl font-semibold tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <Calendar size={22} />
              </div>
              <span>Monthly Muster Matrix</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Full-month (Day 1–{monthDates.length}) crew attendance ledger with KSA weekend markers, overtime edits, and 1-click monthly timesheet compilation
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              icon={CalendarClock}
              variant="outline"
              loading={compiling}
              onClick={handleCompileMonthlyTimesheet}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              Compile Monthly Timesheet
            </ActionButton>
            <ActionButton
              icon={Save}
              variant="primary"
              loading={saving}
              onClick={handleSaveMatrix}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              {saving ? "Saving..." : "Save Monthly Muster"}
            </ActionButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Monthly Muster Matrix — {formatMonthLabel(monthYm)}
            </h3>
            <p className="text-xs text-slate-500">
              Click any day badge to cycle status (P / R / A / L / S), or click the hours line to edit Reg &amp; OT hours
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              icon={CalendarClock}
              variant="outline"
              loading={compiling}
              onClick={handleCompileMonthlyTimesheet}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              Compile Monthly Timesheet
            </ActionButton>
            <ActionButton
              icon={Save}
              variant="primary"
              loading={saving}
              onClick={handleSaveMatrix}
              disabled={!selectedGroupId || rosterWorkers.length === 0}
            >
              {saving ? "Saving..." : "Save Monthly Muster"}
            </ActionButton>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <SummaryCardGrid>
        <SummaryCard title="Crew Craftsmen" value={rosterWorkers.length} icon={Users} color="purple" />
        <SummaryCard title="Monthly Regular Hrs" value={`${totals.regular.toFixed(1)}h`} icon={Clock} color="blue" />
        <SummaryCard title="Monthly Overtime Hrs" value={`${totals.overtime.toFixed(1)}h`} icon={Sparkles} color="amber" />
        <SummaryCard
          title="Present / Absent Days"
          value={`${totals.presentDays} / ${totals.absentDays}`}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {feedback.type === "success" ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Toolbar: Crew Selector, Month Picker, Quick-Fill Presets */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Deployment Crew
              </label>
              <select
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                disabled={loadingGroups || groups.length === 0}
                className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white min-w-[230px]"
              >
                {groups.length === 0 ? (
                  <option value="">No deployment crews linked to this requirement</option>
                ) : (
                  groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code} — {g.name} ({g.status})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Muster Month
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setMonthYm((prev) => shiftMonthYm(prev, -1))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                  title="Previous Month"
                >
                  <ChevronLeft size={14} />
                </button>
                <input
                  type="month"
                  value={monthYm}
                  onChange={(e) => e.target.value && setMonthYm(e.target.value)}
                  className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => setMonthYm((prev) => shiftMonthYm(prev, 1))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                  title="Next Month"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">KSA Quick-Fill:</span>
            <button
              type="button"
              onClick={() => applyQuickFill([0, 1, 2, 3, 4], 8, 0)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 cursor-pointer"
            >
              Sun–Thu 8h
            </button>
            <button
              type="button"
              onClick={() => applyQuickFill([0, 1, 2, 3, 4, 6], 8, 0)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 cursor-pointer"
            >
              6-Day (Sat–Thu 8h)
            </button>
            <button
              type="button"
              onClick={() => applyQuickFill([0, 1, 2, 3, 4, 6], 8, 2)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200 cursor-pointer"
            >
              Sat–Thu 10h (8+2 OT)
            </button>
            <button
              type="button"
              onClick={loadMatrixData}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 cursor-pointer"
              title="Reload saved attendance"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* Inline Hour Editor Bar when a day cell is selected */}
        {editingCell && activeEditCell && (
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-indigo-900">
                Editing {editingCell.iso} —{" "}
                {rosterWorkers.find(
                  (w: any) => (w.worker_id || w.worker?.id) === editingCell.workerId
                )?.worker?.full_name || "Worker"}
              </span>
              <select
                value={activeEditCell.status}
                onChange={(e) =>
                  updateCell(editingCell.workerId, editingCell.iso, {
                    status: e.target.value as DayCell["status"],
                  })
                }
                className="px-2 py-1 rounded-lg border border-indigo-200 bg-white text-xs font-bold"
              >
                {STATUS_CYCLE.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_META[st].label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 font-semibold text-slate-700">
                Reg Hrs:
                <input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  disabled={STATUS_META[activeEditCell.status].zeroHours}
                  value={activeEditCell.regular_hours}
                  onChange={(e) =>
                    updateCell(editingCell.workerId, editingCell.iso, {
                      regular_hours: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-16 px-2 py-1 rounded-lg border border-indigo-200 bg-white font-mono text-center"
                />
              </label>
              <label className="flex items-center gap-1 font-semibold text-slate-700">
                OT Hrs:
                <input
                  type="number"
                  min={0}
                  max={16}
                  step={0.5}
                  disabled={STATUS_META[activeEditCell.status].zeroHours}
                  value={activeEditCell.overtime_hours}
                  onChange={(e) =>
                    updateCell(editingCell.workerId, editingCell.iso, {
                      overtime_hours: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-16 px-2 py-1 rounded-lg border border-indigo-200 bg-white font-mono text-center"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => setEditingCell(null)}
              className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-bold hover:bg-indigo-100 cursor-pointer"
            >
              Done
            </button>
          </div>
        )}
      </div>

      {/* Full-Month Horizontal Grid */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loadingMatrix ? (
          <div className="p-12 text-center text-xs text-slate-500">
            Loading monthly muster matrix for {formatMonthLabel(monthYm)}...
          </div>
        ) : rosterWorkers.length === 0 ? (
          <EmptyState
            title="No Active Crew Workers Found"
            description="Assign workers to a deployment crew under this requirement to populate the monthly muster matrix."
            icon={Users}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-3 font-bold sticky left-0 z-20 bg-slate-50 border-r border-slate-200 min-w-[180px]">
                    Craftsman / Trade
                  </th>
                  {monthDates.map((iso) => {
                    const d = new Date(`${iso}T00:00:00.000Z`);
                    const dow = d.getUTCDay();
                    const dayNum = d.getUTCDate();
                    const dowShort = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][dow];
                    const isFri = dow === 5;
                    const isSat = dow === 6;
                    return (
                      <th
                        key={iso}
                        className={`py-2 px-1 text-center font-bold border-r border-slate-100 min-w-[42px] ${
                          isFri
                            ? "bg-amber-50/70 text-amber-800"
                            : isSat
                              ? "bg-slate-100/70 text-slate-600"
                              : ""
                        }`}
                      >
                        <div className="text-[11px] leading-tight">{dayNum}</div>
                        <div className="text-[11px] font-medium opacity-75">{dowShort}</div>
                      </th>
                    );
                  })}
                  <th className="py-3 px-3 text-right font-bold sticky right-0 z-20 bg-slate-50 border-l border-slate-200 min-w-[110px]">
                    Reg / OT / Tot
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rosterWorkers.map((dgw: any) => {
                  const wId = dgw.worker_id || dgw.worker?.id;
                  const worker = dgw.worker || {};
                  const row = grid[wId] || {};
                  let rowReg = 0;
                  let rowOt = 0;
                  for (const iso of monthDates) {
                    rowReg += Number(row[iso]?.regular_hours || 0);
                    rowOt += Number(row[iso]?.overtime_hours || 0);
                  }
                  const rowTot = Math.round((rowReg + rowOt) * 10) / 10;

                  return (
                    <tr key={wId} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 sticky left-0 z-10 bg-white border-r border-slate-200">
                        <div className="font-bold text-slate-900 truncate max-w-[165px]">
                          {worker.full_name || "Worker"}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate max-w-[165px]">
                          {worker.code} • {dgw.trade || worker.trade || "Trade"}
                        </div>
                      </td>

                      {monthDates.map((iso) => {
                        const cell = row[iso] || {
                          status: "PRESENT" as const,
                          regular_hours: 8,
                          overtime_hours: 0,
                        };
                        const meta = STATUS_META[cell.status];
                        const isSelected =
                          editingCell?.workerId === wId && editingCell?.iso === iso;
                        const isFri = new Date(`${iso}T00:00:00.000Z`).getUTCDay() === 5;
                        return (
                          <td
                            key={iso}
                            className={`p-1 text-center border-r border-slate-100 align-middle ${
                              isSelected
                                ? "bg-indigo-100/70 ring-1 ring-inset ring-indigo-400"
                                : isFri
                                  ? "bg-amber-50/30"
                                  : ""
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => cycleStatus(wId, iso)}
                              title={`${meta.label} — click to cycle status`}
                              className={`w-7 h-5 rounded text-[11px] font-semibold border cursor-pointer transition-all ${meta.badgeClass}`}
                            >
                              {meta.short}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCell({ workerId: wId, iso })}
                              title="Click to edit Reg & OT hours"
                              className="block w-full mt-0.5 text-[11px] font-mono text-slate-600 hover:text-indigo-700 cursor-pointer leading-tight"
                            >
                              {cell.regular_hours > 0 || cell.overtime_hours > 0
                                ? `${cell.regular_hours}${cell.overtime_hours > 0 ? `+${cell.overtime_hours}` : ""}`
                                : "—"}
                            </button>
                          </td>
                        );
                      })}

                      <td className="py-2 px-3 text-right font-mono sticky right-0 z-10 bg-white border-l border-slate-200 whitespace-nowrap">
                        <div className="font-bold text-slate-900">{rowTot}h</div>
                        <div className="text-[11px] text-slate-500">
                          {rowReg}r {rowOt > 0 ? `+ ${rowOt}ot` : ""}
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

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1">
        <div className="flex flex-wrap items-center gap-3">
          {STATUS_CYCLE.map((st) => (
            <span key={st} className="inline-flex items-center gap-1">
              <span
                className={`inline-flex items-center justify-center w-5 h-4 rounded text-[11px] font-semibold border ${STATUS_META[st].badgeClass}`}
              >
                {STATUS_META[st].short}
              </span>
              {STATUS_META[st].label}
            </span>
          ))}
        </div>
        <span>Showing {monthDates.length} calendar days • Friday highlighted (KSA Rest Day)</span>
      </div>
    </div>
  );
}
