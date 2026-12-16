import {
  generateCode,
  logAudit,
  hasPermission,
  withSerializableTransaction,
} from "../../utils";
import { lockProject, projectFault, validDate } from "../../services/project-controls";

export type DurationBasis = "CALENDAR_DAYS" | "WORKING_DAYS";
export type DependencyType = "FS" | "SS" | "UNSPECIFIED";

const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

export interface CalendarSpec {
  id?: string | null;
  name?: string;
  durationBasis: DurationBasis;
  workingDays: string[];
  holidays: Set<string>;
}

export function parseCalendarSpec(cal: any, fallbackBasis: DurationBasis = "CALENDAR_DAYS"): CalendarSpec {
  let workingDays: string[] = ["SUN", "MON", "TUE", "WED", "THU"];
  let holidays = new Set<string>();
  const basis: DurationBasis =
    cal?.durationBasis === "WORKING_DAYS" || cal?.durationBasis === "CALENDAR_DAYS"
      ? cal.durationBasis
      : fallbackBasis;

  if (cal?.workingDays) {
    try {
      const parsed = typeof cal.workingDays === "string" ? JSON.parse(cal.workingDays) : cal.workingDays;
      if (Array.isArray(parsed) && parsed.length > 0) {
        workingDays = parsed.map((d: any) => String(d).trim().toUpperCase());
      }
    } catch {
      // keep default Sun-Thu
    }
  }
  if (basis === "CALENDAR_DAYS" && !cal?.workingDays) {
    workingDays = [...DAY_NAMES];
  }
  if (cal?.holidays) {
    try {
      const parsedH = typeof cal.holidays === "string" ? JSON.parse(cal.holidays) : cal.holidays;
      if (Array.isArray(parsedH)) {
        holidays = new Set(parsedH.map((h: any) => String(h).trim()).filter((s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)));
      }
    } catch {
      // ignore invalid holiday list
    }
  }

  return {
    id: cal?.id || null,
    name: cal?.name || (basis === "CALENDAR_DAYS" ? "Inclusive Calendar (7d/wk)" : "Saudi Workweek (Sun–Thu)"),
    durationBasis: basis,
    workingDays: basis === "CALENDAR_DAYS" ? [...DAY_NAMES] : workingDays,
    holidays,
  };
}

export function isoToUtcDayIndex(dateStr: string): number {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw projectFault(`Invalid calendar date '${dateStr}'.`, 400);
  return Math.floor(ms / 86_400_000);
}

export function utcDayIndexToIso(dayIdx: number): string {
  return new Date(dayIdx * 86_400_000).toISOString().slice(0, 10);
}

export function isWorkingDayIndex(dayIdx: number, cal: CalendarSpec): boolean {
  const iso = utcDayIndexToIso(dayIdx);
  if (cal.holidays.has(iso)) return false;
  if (cal.durationBasis === "CALENDAR_DAYS") return true;
  const dow = new Date(dayIdx * 86_400_000).getUTCDay();
  return cal.workingDays.includes(DAY_NAMES[dow]);
}

export function alignDayIndex(dayIdx: number, cal: CalendarSpec, direction: 1 | -1 = 1): number {
  let cur = dayIdx;
  for (let guard = 0; guard < 3660; guard++) {
    if (isWorkingDayIndex(cur, cal)) return cur;
    cur += direction;
  }
  return dayIdx;
}

export function addWorkingDaysIndex(startDayIdx: number, offsetWorkingDays: number, cal: CalendarSpec): number {
  let cur = alignDayIndex(startDayIdx, cal, offsetWorkingDays >= 0 ? 1 : -1);
  if (offsetWorkingDays === 0) return cur;
  const step: 1 | -1 = offsetWorkingDays > 0 ? 1 : -1;
  let remaining = Math.abs(offsetWorkingDays);
  for (let guard = 0; guard < 20000 && remaining > 0; guard++) {
    cur += step;
    if (isWorkingDayIndex(cur, cal)) {
      remaining--;
    }
  }
  return cur;
}

export function countWorkingDaysInclusive(startStr: string, finishStr: string, cal: CalendarSpec): number {
  const startIdx = isoToUtcDayIndex(startStr);
  const finishIdx = isoToUtcDayIndex(finishStr);
  if (finishIdx < startIdx) return 0;
  let count = 0;
  for (let d = startIdx; d <= finishIdx; d++) {
    if (isWorkingDayIndex(d, cal)) count++;
  }
  return count;
}

export function finishFromStartAndDuration(startIdx: number, durationDays: number, cal: CalendarSpec): number {
  const alignedStart = alignDayIndex(startIdx, cal, 1);
  if (durationDays <= 0) return alignedStart; // zero-duration milestone
  return addWorkingDaysIndex(alignedStart, durationDays - 1, cal);
}

export function startFromFinishAndDuration(finishIdx: number, durationDays: number, cal: CalendarSpec): number {
  const alignedFinish = alignDayIndex(finishIdx, cal, -1);
  if (durationDays <= 0) return alignedFinish;
  return addWorkingDaysIndex(alignedFinish, -(durationDays - 1), cal);
}

export function workingOffsetBetween(fromIdx: number, toIdx: number, cal: CalendarSpec): number {
  if (toIdx === fromIdx) return 0;
  const step = toIdx > fromIdx ? 1 : -1;
  let count = 0;
  for (let d = fromIdx; d !== toIdx; d += step) {
    if (isWorkingDayIndex(d + step, cal)) count += step;
  }
  return count;
}

export function detectDependencyCycle(
  activities: Array<{ id: string; sourceActivityId: string }>,
  dependencies: Array<{ predecessorId: string; successorId: string }>
): { hasCycle: boolean; cycleSourceIds: string[] } {
  const byId = new Map(activities.map((a) => [a.id, a.sourceActivityId]));
  const adj = new Map<string, string[]>();
  for (const dep of dependencies) {
    if (dep.predecessorId === dep.successorId) {
      const code = byId.get(dep.predecessorId) || dep.predecessorId;
      return { hasCycle: true, cycleSourceIds: [code, code] };
    }
    const list = adj.get(dep.predecessorId) || [];
    list.push(dep.successorId);
    adj.set(dep.predecessorId, list);
  }

  const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];

  function dfs(node: string): string[] | null {
    state.set(node, 1);
    stack.push(node);
    for (const next of adj.get(node) || []) {
      const st = state.get(next) || 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        return [...stack.slice(idx), next].map((id) => byId.get(id) || id);
      }
      if (st === 0) {
        const found = dfs(next);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(node, 2);
    return null;
  }

  for (const act of activities) {
    if ((state.get(act.id) || 0) === 0) {
      const cycle = dfs(act.id);
      if (cycle) return { hasCycle: true, cycleSourceIds: cycle };
    }
  }
  return { hasCycle: false, cycleSourceIds: [] };
}

export function parsePredecessorSpec(raw: string): Array<{
  sourceId: string;
  type: DependencyType;
  lagDays: number;
  unspecified: boolean;
}> {
  const txt = String(raw || "").trim();
  if (!txt) return [];
  const tokens = txt.split(/[;,]+/).map((t) => t.trim()).filter(Boolean);
  const parsed: Array<{ sourceId: string; type: DependencyType; lagDays: number; unspecified: boolean }> = [];
  for (const token of tokens) {
    // Examples: "A420 SS+32", "A420(SS+32)", "A640 (Unspecified)", "A640?", "A230 FS+0", "A420"
    const m = token.match(/^([A-Za-z0-9_-]+)\s*(?:\(?\s*(FS|SS|UNSPECIFIED|\?)?\s*([+-]\s*\d+)?\s*\)?)?$/i);
    if (!m) continue;
    const sourceId = m[1].toUpperCase();
    const rawType = (m[2] || "").toUpperCase();
    const lagStr = (m[3] || "").replace(/\s+/g, "");
    const lagDays = lagStr ? Number.parseInt(lagStr, 10) || 0 : 0;
    const unspecified = !rawType || rawType === "?" || rawType === "UNSPECIFIED";
    const type: DependencyType = rawType === "SS" ? "SS" : rawType === "FS" ? "FS" : "UNSPECIFIED";
    parsed.push({ sourceId, type, lagDays, unspecified });
  }
  return parsed;
}

export interface SimulatedActivityResult {
  id: string;
  sourceActivityId: string;
  name: string;
  wbsCode: string;
  wbsGroup: string;
  activityType: string;
  durationDays: number;
  remainingDurationDays: number;
  baselineStartDate: string | null;
  baselineFinishDate: string | null;
  draftStartDate: string | null;
  draftFinishDate: string | null;
  deltaFinishDays: number;
  earlyStartIdx: number;
  earlyFinishIdx: number;
  lateStartIdx: number;
  lateFinishIdx: number;
  totalFloatDays: number;
  freeFloatDays: number;
  sourceCriticalFlag: boolean;
  calculatedCritical: boolean;
  criticalityNote: string | null;
}

export function simulateScheduleNetwork(input: {
  activities: any[];
  dependencies: any[];
  calendar: CalendarSpec;
  projectStartDate?: string | null;
  statusDate?: string | null;
}) {
  const { activities, dependencies, calendar, projectStartDate, statusDate } = input;
  const leafActivities = activities.filter((a) => a.activityType !== "GROUP");
  const cycleCheck = detectDependencyCycle(leafActivities, dependencies);
  if (cycleCheck.hasCycle) {
    throw projectFault(
      `Dependency cycle detected: ${cycleCheck.cycleSourceIds.join(" -> ")}. Resolve circular links before recalculating.`,
      400,
      "SCHEDULE_CYCLE_DETECTED"
    );
  }

  const allStarts = leafActivities
    .map((a) => a.plannedStartDate || a.forecastStartDate || a.baselineStartDate)
    .filter((d): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d)))
    .sort();
  const anchorIso = projectStartDate && /^\d{4}-\d{2}-\d{2}$/.test(projectStartDate)
    ? projectStartDate
    : allStarts[0] || "2027-01-03";
  const anchorIdx = alignDayIndex(isoToUtcDayIndex(anchorIso), calendar, 1);

  const actMap = new Map(leafActivities.map((a) => [a.id, a]));
  const predsBySucc = new Map<string, any[]>();
  const succsByPred = new Map<string, any[]>();
  for (const dep of dependencies) {
    if (!actMap.has(dep.predecessorId) || !actMap.has(dep.successorId)) continue;
    predsBySucc.set(dep.successorId, [...(predsBySucc.get(dep.successorId) || []), dep]);
    succsByPred.set(dep.predecessorId, [...(succsByPred.get(dep.predecessorId) || []), dep]);
  }

  // Kahn topological order
  const inDegree = new Map<string, number>();
  for (const a of leafActivities) inDegree.set(a.id, (predsBySucc.get(a.id) || []).length);
  const queue = leafActivities.filter((a) => (inDegree.get(a.id) || 0) === 0).map((a) => a.id);
  const topo: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    topo.push(id);
    for (const dep of succsByPred.get(id) || []) {
      const nextDeg = (inDegree.get(dep.successorId) || 0) - 1;
      inDegree.set(dep.successorId, nextDeg);
      if (nextDeg === 0) queue.push(dep.successorId);
    }
  }

  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  // Forward pass
  for (const id of topo) {
    const act = actMap.get(id)!;
    const dur = Math.max(0, Number(act.durationDays || 0));
    const plannedStartStr = act.actualStartDate || act.plannedStartDate || act.forecastStartDate;
    let earlyStart = plannedStartStr && /^\d{4}-\d{2}-\d{2}$/.test(plannedStartStr)
      ? alignDayIndex(isoToUtcDayIndex(plannedStartStr), calendar, 1)
      : anchorIdx;

    // When statusDate & remainingDurationDays exist for in-progress / forecast recalculation
    const preds = predsBySucc.get(id) || [];
    if (preds.length > 0 && !act.actualStartDate) {
      let constrainedStart = -Infinity;
      for (const dep of preds) {
        const pEs = es.get(dep.predecessorId)!;
        const pEf = ef.get(dep.predecessorId)!;
        const lagCal: CalendarSpec =
          dep.lagCalendarBasis === "WORKING_DAYS"
            ? { ...calendar, durationBasis: "WORKING_DAYS" }
            : dep.lagCalendarBasis === "CALENDAR_DAYS"
              ? { ...calendar, durationBasis: "CALENDAR_DAYS" }
              : calendar;
        const lag = Number(dep.lagDays || 0);
        let candidateStart: number;
        if (dep.dependencyType === "SS") {
          candidateStart = alignDayIndex(addWorkingDaysIndex(pEs, lag, lagCal), calendar, 1);
        } else if (dep.dependencyType === "UNSPECIFIED") {
          // Flagged review link: preserve same-day if lag==0 unless explicit FS selected
          const predAct = actMap.get(dep.predecessorId)!;
          candidateStart = lag === 0
            ? alignDayIndex(predAct.durationDays > 0 ? pEf : pEf, calendar, 1)
            : alignDayIndex(addWorkingDaysIndex(pEf, lag, lagCal), calendar, 1);
        } else {
          // FS standard: if predecessor is zero-duration milestone, starts on milestone date + lag working days;
          // if predecessor has duration >= 1 and lag == 0, successor starts next working day after predFinish.
          const predAct = actMap.get(dep.predecessorId)!;
          if (predAct.durationDays <= 0 && lag === 0) {
            candidateStart = alignDayIndex(pEf, calendar, 1);
          } else {
            candidateStart = alignDayIndex(addWorkingDaysIndex(pEf, 1 + lag, lagCal), calendar, 1);
          }
        }
        if (candidateStart > constrainedStart) constrainedStart = candidateStart;
      }
      if (Number.isFinite(constrainedStart)) {
        // Respect explicit start constraint if later than network logic (e.g. A420 SNET 2027-01-31)
        const snetStr = act.constraintType === "SNET" || act.constraintType === "MSO" ? act.constraintDate : null;
        if (snetStr && /^\d{4}-\d{2}-\d{2}$/.test(snetStr)) {
          const snetIdx = alignDayIndex(isoToUtcDayIndex(snetStr), calendar, 1);
          earlyStart = Math.max(constrainedStart, snetIdx);
        } else {
          earlyStart = constrainedStart;
        }
      }
    } else if (!act.actualStartDate && (act.constraintType === "SNET" || act.constraintType === "MSO") && act.constraintDate && /^\d{4}-\d{2}-\d{2}$/.test(act.constraintDate)) {
      const snetIdx = alignDayIndex(isoToUtcDayIndex(act.constraintDate), calendar, 1);
      earlyStart = Math.max(earlyStart, snetIdx);
    }

    const effDuration = act.actualFinishDate
      ? 0
      : act.actualStartDate && Number(act.remainingDurationDays) >= 0 && statusDate
        ? Math.max(0, Number(act.remainingDurationDays))
        : dur;

    let earlyFinish = finishFromStartAndDuration(earlyStart, dur, calendar);
    if (act.actualFinishDate && /^\d{4}-\d{2}-\d{2}$/.test(act.actualFinishDate)) {
      earlyFinish = isoToUtcDayIndex(act.actualFinishDate);
    } else if (act.actualStartDate && statusDate && /^\d{4}-\d{2}-\d{2}$/.test(statusDate)) {
      const statIdx = alignDayIndex(isoToUtcDayIndex(statusDate), calendar, 1);
      earlyFinish = effDuration > 0 ? finishFromStartAndDuration(Math.max(earlyStart, statIdx), effDuration, calendar) : statIdx;
    }

    es.set(id, earlyStart);
    ef.set(id, earlyFinish);
  }

  const projectMaxFinish = Math.max(...leafActivities.map((a) => ef.get(a.id) ?? anchorIdx), anchorIdx);
  const projectMinStart = Math.min(...leafActivities.map((a) => es.get(a.id) ?? anchorIdx), anchorIdx);

  // Backward pass
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (let i = topo.length - 1; i >= 0; i--) {
    const id = topo[i];
    const act = actMap.get(id)!;
    const actEs = es.get(id) ?? anchorIdx;
    const actEf = ef.get(id) ?? actEs;
    const isZeroDur = Number(act.durationDays || 0) <= 0 || Boolean(act.actualFinishDate);
    const dur = isZeroDur ? 0 : Math.max(1, workingOffsetBetween(actEs, actEf, calendar) + 1);
    const succs = succsByPred.get(id) || [];
    let lateFinish = act.actualFinishDate ? actEf : projectMaxFinish;
    let lateStart = act.actualFinishDate ? actEs : startFromFinishAndDuration(lateFinish, dur, calendar);

    if (succs.length > 0) {
      let minRequiredFinish = Infinity;
      let minRequiredStart = Infinity;
      for (const dep of succs) {
        const sLs = ls.get(dep.successorId)!;
        const lagCal: CalendarSpec =
          dep.lagCalendarBasis === "WORKING_DAYS"
            ? { ...calendar, durationBasis: "WORKING_DAYS" }
            : dep.lagCalendarBasis === "CALENDAR_DAYS"
              ? { ...calendar, durationBasis: "CALENDAR_DAYS" }
              : calendar;
        const lag = Number(dep.lagDays || 0);
        if (dep.dependencyType === "SS") {
          const reqStart = alignDayIndex(addWorkingDaysIndex(sLs, -lag, lagCal), calendar, -1);
          if (reqStart < minRequiredStart) minRequiredStart = reqStart;
        } else if (dep.dependencyType === "UNSPECIFIED") {
          const reqFin = alignDayIndex(addWorkingDaysIndex(sLs, -lag, lagCal), calendar, -1);
          if (reqFin < minRequiredFinish) minRequiredFinish = reqFin;
        } else {
          const offset = dur <= 0 && lag === 0 ? 0 : -(1 + lag);
          const reqFin = alignDayIndex(addWorkingDaysIndex(sLs, offset, lagCal), calendar, -1);
          if (reqFin < minRequiredFinish) minRequiredFinish = reqFin;
        }
      }
      if (Number.isFinite(minRequiredFinish)) {
        lateFinish = minRequiredFinish;
        lateStart = startFromFinishAndDuration(lateFinish, dur, calendar);
      }
      if (Number.isFinite(minRequiredStart) && minRequiredStart < lateStart) {
        lateStart = minRequiredStart;
        lateFinish = finishFromStartAndDuration(lateStart, dur, calendar);
      }
    }

    ls.set(id, lateStart);
    lf.set(id, lateFinish);
  }

  const hasExplicitSourceCritical = activities.some((a) => Boolean(a.sourceCriticalFlag));

  const simulatedLeafs: SimulatedActivityResult[] = leafActivities.map((act) => {
    const earlyStartIdx = es.get(act.id) ?? anchorIdx;
    const earlyFinishIdx = ef.get(act.id) ?? earlyStartIdx;
    const lateStartIdx = ls.get(act.id) ?? earlyStartIdx;
    const lateFinishIdx = lf.get(act.id) ?? earlyFinishIdx;
    const totalFloatDays = workingOffsetBetween(earlyStartIdx, lateStartIdx, calendar);

    const succs = succsByPred.get(act.id) || [];
    let freeFloatDays = totalFloatDays;
    if (succs.length > 0) {
      freeFloatDays = Math.min(
        ...succs.map((dep) => {
          const sEs = es.get(dep.successorId) ?? earlyFinishIdx;
          const lagCal: CalendarSpec =
            dep.lagCalendarBasis === "WORKING_DAYS"
              ? { ...calendar, durationBasis: "WORKING_DAYS" }
              : dep.lagCalendarBasis === "CALENDAR_DAYS"
                ? { ...calendar, durationBasis: "CALENDAR_DAYS" }
                : calendar;
          const lag = Number(dep.lagDays || 0);
          if (dep.dependencyType === "SS") {
            return Math.max(0, workingOffsetBetween(addWorkingDaysIndex(earlyStartIdx, lag, lagCal), sEs, calendar));
          }
          if (dep.dependencyType === "UNSPECIFIED") {
            return Math.max(0, workingOffsetBetween(earlyFinishIdx, sEs, calendar));
          }
          const offset = Number(act.durationDays || 0) <= 0 && lag === 0 ? 0 : 1 + lag;
          return Math.max(0, workingOffsetBetween(addWorkingDaysIndex(earlyFinishIdx, offset, lagCal), sEs, calendar));
        })
      );
    }

    const calculatedCritical = totalFloatDays <= 0;
    const draftStartDate = utcDayIndexToIso(earlyStartIdx);
    const draftFinishDate = utcDayIndexToIso(earlyFinishIdx);
    const baseFin = act.baselineFinishDate || act.plannedFinishDate;
    const deltaFinishDays =
      baseFin && /^\d{4}-\d{2}-\d{2}$/.test(baseFin)
        ? workingOffsetBetween(isoToUtcDayIndex(baseFin), earlyFinishIdx, calendar)
        : 0;

    let criticalityNote: string | null = null;
    if (hasExplicitSourceCritical && Boolean(act.sourceCriticalFlag) !== calculatedCritical) {
      criticalityNote = act.sourceCriticalFlag && !calculatedCritical
        ? `Source schedule marked RED/critical, but network CPM calculates +${totalFloatDays} working days of total float.`
        : `CPM network calculates zero float (critical), though source PDF did not mark it critical.`;
    }

    return {
      id: act.id,
      sourceActivityId: act.sourceActivityId,
      name: act.name,
      wbsCode: act.wbsCode,
      wbsGroup: act.wbsGroup,
      activityType: act.activityType,
      durationDays: Number(act.durationDays || 0),
      remainingDurationDays: Number(act.remainingDurationDays ?? act.durationDays ?? 0),
      baselineStartDate: act.baselineStartDate || null,
      baselineFinishDate: act.baselineFinishDate || null,
      draftStartDate,
      draftFinishDate,
      deltaFinishDays,
      earlyStartIdx,
      earlyFinishIdx,
      lateStartIdx,
      lateFinishIdx,
      totalFloatDays,
      freeFloatDays,
      sourceCriticalFlag: Boolean(act.sourceCriticalFlag),
      calculatedCritical,
      criticalityNote,
    };
  });

  // WBS Summary groups roll up from child activities
  const groups = activities
    .filter((a) => a.activityType === "GROUP")
    .map((grp) => {
      const children = simulatedLeafs.filter(
        (child) => child.wbsCode === grp.wbsCode || child.wbsCode.startsWith(`${grp.wbsCode}.`)
      );
      const starts = children.map((c) => c.draftStartDate).filter(Boolean).sort() as string[];
      const finishes = children.map((c) => c.draftFinishDate).filter(Boolean).sort() as string[];
      const draftStartDate = starts[0] || grp.plannedStartDate || null;
      const draftFinishDate = finishes[finishes.length - 1] || grp.plannedFinishDate || null;
      const dur = draftStartDate && draftFinishDate ? countWorkingDaysInclusive(draftStartDate, draftFinishDate, calendar) : 0;
      return {
        id: grp.id,
        sourceActivityId: grp.sourceActivityId,
        name: grp.name,
        wbsCode: grp.wbsCode,
        wbsGroup: grp.wbsGroup,
        activityType: "GROUP",
        durationDays: dur,
        remainingDurationDays: dur,
        baselineStartDate: grp.baselineStartDate || null,
        baselineFinishDate: grp.baselineFinishDate || null,
        draftStartDate,
        draftFinishDate,
        deltaFinishDays: 0,
        earlyStartIdx: draftStartDate ? isoToUtcDayIndex(draftStartDate) : anchorIdx,
        earlyFinishIdx: draftFinishDate ? isoToUtcDayIndex(draftFinishDate) : anchorIdx,
        lateStartIdx: anchorIdx,
        lateFinishIdx: anchorIdx,
        totalFloatDays: 0,
        freeFloatDays: 0,
        sourceCriticalFlag: Boolean(grp.sourceCriticalFlag),
        calculatedCritical: children.some((c) => c.calculatedCritical),
        criticalityNote: null,
      };
    });

  const allResults = [...groups, ...simulatedLeafs];
  const projectStartIso = utcDayIndexToIso(projectMinStart);
  const projectFinishIso = utcDayIndexToIso(projectMaxFinish);

  const reviewFlags = [
    ...dependencies
      .filter((d) => d.reviewFlag && !d.reviewResolved)
      .map((d) => ({
        kind: "DEPENDENCY_REVIEW",
        dependencyId: d.id,
        predecessorSourceId: actMap.get(d.predecessorId)?.sourceActivityId || d.predecessorId,
        successorSourceId: actMap.get(d.successorId)?.sourceActivityId || d.successorId,
        reason: d.reviewReason || "Unspecified dependency requires engineering confirmation.",
      })),
    ...simulatedLeafs
      .filter((r) => Boolean(r.criticalityNote))
      .map((r) => ({
        kind: "CRITICALITY_DISCREPANCY",
        sourceActivityId: r.sourceActivityId,
        name: r.name,
        reason: r.criticalityNote!,
      })),
  ];

  return {
    calendar,
    projectStartDate: projectStartIso,
    projectFinishDate: projectFinishIso,
    totalDurationInBasis: countWorkingDaysInclusive(projectStartIso, projectFinishIso, calendar),
    activities: allResults,
    affectedCount: simulatedLeafs.filter((a) => a.deltaFinishDays !== 0).length,
    reviewFlags,
  };
}

export function splitDelimitedLine(line: string, delimiter: "," | "\t"): string[] {
  if (delimiter === "\t") return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function splitCsvRecords(rawText: string): string[] {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const records: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        cur += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        cur += ch;
      }
    } else if (ch === "\n" && !inQuotes) {
      if (cur.trim().length > 0) records.push(cur.trimEnd());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0) records.push(cur.trimEnd());
  return records;
}

export function parseScheduleCsvText(rawText: string): {
  rows: any[];
  errors: Array<{ rowNumber: number; sourceId?: string; message: string }>;
  warnings: Array<{ rowNumber: number; sourceId?: string; message: string }>;
} {
  const lines = splitCsvRecords(rawText);
  if (lines.length < 2) {
    throw projectFault("Import file must contain a header row and at least one activity/group row.", 400);
  }

  const delimiter: "," | "\t" = lines[0].includes("\t") && !lines[0].includes(",") ? "\t" : ",";
  const headers = splitDelimitedLine(lines[0], delimiter).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));

  const col = (cells: string[], aliases: string[]) => {
    for (const alias of aliases) {
      const idx = headers.indexOf(alias);
      if (idx !== -1) return cells[idx] ?? "";
    }
    return "";
  };

  const rows: any[] = [];
  const errors: Array<{ rowNumber: number; sourceId?: string; message: string }> = [];
  const warnings: Array<{ rowNumber: number; sourceId?: string; message: string }> = [];
  const seenIds = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1;
    const cells = splitDelimitedLine(lines[i], delimiter);
    const sourceId = col(cells, ["sourceid", "sourceactivityid", "activityid", "id", "code"]).trim().toUpperCase();
    const wbsCode = col(cells, ["wbscode", "wbs"]).trim() || String(rows.length + 1);
    const wbsGroup = col(cells, ["wbsgroup", "group", "summarygroup"]).trim() || "General";
    const rawType = col(cells, ["activitytype", "type", "rowtype"]).trim().toUpperCase();
    const activityType = ["GROUP", "SUMMARY"].includes(rawType)
      ? "GROUP"
      : ["MILESTONE", "MS"].includes(rawType)
        ? "MILESTONE"
        : "ACTIVITY";
    const name = col(cells, ["name", "activityname", "title", "description"]).trim();
    const durRaw = col(cells, ["durationdays", "duration", "days"]).trim();
    const durationDays = durRaw === "" ? (activityType === "MILESTONE" ? 0 : 1) : Number.parseInt(durRaw, 10);
    const startDate = col(cells, ["startdate", "plannedstart", "start"]).trim() || null;
    const finishDate = col(cells, ["finishdate", "enddate", "plannedfinish", "finish", "end"]).trim() || null;
    const predecessorsRaw = col(cells, ["predecessors", "predecessor", "deps", "dependencies"]).trim();
    const locationCode = col(cells, ["location", "locationcode", "substation"]).trim() || null;
    const sectorCode = col(cells, ["sector", "sectorcode"]).trim() || null;
    const owner = col(cells, ["owner", "responsible", "role"]).trim() || null;
    const constraintType = col(cells, ["constrainttype", "constraint"]).trim().toUpperCase() || null;
    const constraintDate = col(cells, ["constraintdate"]).trim() || null;
    const sourceQtyText = col(cells, ["sourceqtytext", "quantity", "qty"]).trim() || null;
    const sourceUnit = col(cells, ["sourceunit", "unit", "uom"]).trim() || null;
    const rawCrit = col(cells, ["sourcecritical", "critical", "redbar"]).trim().toLowerCase();
    const sourceCriticalFlag = ["true", "yes", "1", "red", "y"].includes(rawCrit);
    const notes = col(cells, ["notes", "note", "remarks"]).trim() || null;

    if (!sourceId) {
      errors.push({ rowNumber, message: "Missing sourceActivityId / Activity ID." });
    } else if (seenIds.has(sourceId)) {
      errors.push({ rowNumber, sourceId, message: `Duplicate source ID '${sourceId}' in import batch.` });
    } else {
      seenIds.add(sourceId);
    }

    if (!name) errors.push({ rowNumber, sourceId, message: "Missing activity or milestone name." });
    if (!Number.isFinite(durationDays) || durationDays < 0) {
      errors.push({ rowNumber, sourceId, message: `Invalid duration '${durRaw}'.` });
    }
    if (activityType === "MILESTONE" && durationDays !== 0) {
      warnings.push({ rowNumber, sourceId, message: `Milestone '${sourceId}' had duration ${durationDays}; normalized to 0.` });
    }
    for (const [label, d] of [["startDate", startDate], ["finishDate", finishDate], ["constraintDate", constraintDate]] as const) {
      if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        errors.push({ rowNumber, sourceId, message: `Invalid ${label} '${d}' (expected YYYY-MM-DD).` });
      }
    }
    if (sourceQtyText && /,\s*$/.test(sourceQtyText)) {
      warnings.push({
        rowNumber,
        sourceId,
        message: `Source quantity '${sourceQtyText}' appears truncated; preserved raw text for BOQ review before billing.`,
      });
    }
    if (sourceUnit && /grout/i.test(name) && ["m2", "m²", "sqm"].includes(sourceUnit.toLowerCase())) {
      warnings.push({
        rowNumber,
        sourceId,
        message: `Grout item uses area unit '${sourceUnit}'; confirm unit against priced BOQ before measurement.`,
      });
    }

    const parsedPreds = parsePredecessorSpec(predecessorsRaw);
    for (const p of parsedPreds) {
      if (p.sourceId === sourceId) {
        errors.push({ rowNumber, sourceId, message: `Self-dependency detected on '${sourceId}'.` });
      }
      if (p.unspecified) {
        warnings.push({
          rowNumber,
          sourceId,
          message: `Relationship '${p.sourceId} -> ${sourceId}' has unspecified link type; flagged for engineering review.`,
        });
      }
    }

    rows.push({
      rowNumber,
      sourceActivityId: sourceId,
      wbsCode,
      wbsGroup,
      activityType,
      name,
      durationDays: activityType === "MILESTONE" ? 0 : Math.max(0, Number.isFinite(durationDays) ? durationDays : 0),
      startDate,
      finishDate,
      predecessors: parsedPreds,
      locationCode,
      sectorCode,
      owner,
      constraintType,
      constraintDate,
      sourceQtyText,
      sourceUnit,
      sourceCriticalFlag,
      notes,
    });
  }

  // Verify unresolved predecessor references and cycle checks before preview completes
  const rowIdSet = new Set(rows.map((r) => r.sourceActivityId).filter(Boolean));
  const simActs = rows.filter((r) => r.sourceActivityId && r.activityType !== "GROUP").map((r) => ({ id: r.sourceActivityId, sourceActivityId: r.sourceActivityId }));
  const simDeps: Array<{ predecessorId: string; successorId: string }> = [];
  for (const r of rows) {
    for (const p of r.predecessors) {
      if (!rowIdSet.has(p.sourceId)) {
        errors.push({ rowNumber: r.rowNumber, sourceId: r.sourceActivityId, message: `Unknown predecessor '${p.sourceId}'.` });
      } else {
        simDeps.push({ predecessorId: p.sourceId, successorId: r.sourceActivityId });
      }
    }
  }
  const cycle = detectDependencyCycle(simActs, simDeps);
  if (cycle.hasCycle) {
    errors.push({ rowNumber: 1, message: `Dependency cycle detected: ${cycle.cycleSourceIds.join(" -> ")}` });
  }

  return { rows, errors, warnings };
}

export async function previewScheduleImport(db: any, projectId: string, body: any, actor: any) {
  await lockProject(db, projectId, false);
  const format = String(body.format || "CSV").toUpperCase();
  const sourceFileName = String(body.sourceFileName || "schedule-import.csv").trim();
  const durationBasis: DurationBasis = body.durationBasis === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS";

  let parsed: { rows: any[]; errors: any[]; warnings: any[] };
  if (Array.isArray(body.rows)) {
    const q = (val: unknown) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const csvLines = [
      "sourceId,wbsCode,wbsGroup,activityType,name,durationDays,startDate,finishDate,predecessors,location,sector,sourceQtyText,sourceUnit,sourceCritical,notes",
      ...body.rows.map((r: any) =>
        [
          q(r.sourceActivityId || r.sourceId || ""),
          q(r.wbsCode || ""),
          q(r.wbsGroup || ""),
          q(r.activityType || "ACTIVITY"),
          q(r.name || ""),
          r.durationDays ?? 0,
          q(r.startDate || ""),
          q(r.finishDate || ""),
          q(r.predecessors || ""),
          q(r.locationCode || ""),
          q(r.sectorCode || ""),
          q(r.sourceQtyText || ""),
          q(r.sourceUnit || ""),
          r.sourceCriticalFlag ? "true" : "false",
          q(r.notes || ""),
        ].join(",")
      ),
    ].join("\n");
    parsed = parseScheduleCsvText(csvLines);
  } else {
    parsed = parseScheduleCsvText(String(body.csvText || ""));
  }

  const groupCount = parsed.rows.filter((r) => r.activityType === "GROUP").length;
  const activityCount = parsed.rows.filter((r) => r.activityType === "ACTIVITY").length;
  const milestoneCount = parsed.rows.filter((r) => r.activityType === "MILESTONE").length;

  const summary = {
    totalRows: parsed.rows.length,
    groupCount,
    activityCount,
    milestoneCount,
    errorCount: parsed.errors.length,
    warningCount: parsed.warnings.length,
  };

  const batch = await db.scheduleImportBatch.create({
    data: {
      projectId,
      sourceFileName,
      format,
      status: "PREVIEW",
      durationBasis,
      summaryJson: JSON.stringify(summary),
      rawRowsJson: JSON.stringify(parsed.rows),
      warningsJson: JSON.stringify({ errors: parsed.errors, warnings: parsed.warnings }),
      importedBy: actor?.name || actor?.email || actor?.role || "Planner",
    },
  });

  await logAudit(
    "CREATE",
    "ScheduleImportBatch",
    batch.id,
    `Previewed schedule import '${sourceFileName}' (${groupCount} groups, ${activityCount} activities, ${milestoneCount} milestones, ${parsed.errors.length} errors, ${parsed.warnings.length} warnings)`,
    actor,
    db
  );

  return { batch, summary, rows: parsed.rows, errors: parsed.errors, warnings: parsed.warnings };
}

export async function applyScheduleImportBatch(projectId: string, batchId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const batch = await tx.scheduleImportBatch.findFirst({ where: { id: batchId, projectId } });
    if (!batch) throw projectFault("Import preview batch not found.", 404);

    const parsedIssues = JSON.parse(batch.warningsJson || "{}");
    if ((parsedIssues.errors || []).length > 0) {
      throw projectFault("Resolve row-level validation errors in the import preview before applying.", 400);
    }

    const rows: any[] = JSON.parse(batch.rawRowsJson || "[]");
    const basis: DurationBasis = batch.durationBasis === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS";

    // Ensure calendar for chosen durationBasis exists
    let calendar = await tx.projectCalendar.findFirst({ where: { projectId, isDefault: true } });
    if (!calendar) {
      calendar = await tx.projectCalendar.create({
        data: {
          projectId,
          name: basis === "CALENDAR_DAYS" ? "Source Inclusive Calendar (7d/wk)" : "Saudi Workweek (Sun–Thu)",
          durationBasis: basis,
          workingDays: JSON.stringify(basis === "CALENDAR_DAYS" ? [...DAY_NAMES] : ["SUN", "MON", "TUE", "WED", "THU"]),
          holidays: "[]",
          isDefault: true,
        },
      });
    }

    // Ensure locations / sectors referenced in import exist
    const locMap = new Map<string, string>();
    const secMap = new Map<string, string>();
    for (const existingLoc of await tx.projectLocation.findMany({ where: { projectId } })) {
      locMap.set(existingLoc.code.toUpperCase(), existingLoc.id);
    }
    for (const existingSec of await tx.projectSector.findMany({ where: { projectId } })) {
      secMap.set(existingSec.code.toUpperCase(), existingSec.id);
    }

    for (const row of rows) {
      if (row.locationCode && !locMap.has(row.locationCode.toUpperCase())) {
        const createdLoc = await tx.projectLocation.create({
          data: { projectId, code: row.locationCode.toUpperCase(), name: row.locationCode, locationType: "SUBSTATION" },
        });
        locMap.set(createdLoc.code.toUpperCase(), createdLoc.id);
      }
      if (row.sectorCode && !secMap.has(row.sectorCode.toUpperCase())) {
        const locId = row.locationCode ? locMap.get(row.locationCode.toUpperCase()) || null : null;
        const createdSec = await tx.projectSector.create({
          data: {
            projectId,
            locationId: locId,
            code: row.sectorCode.toUpperCase(),
            name: row.sectorCode,
            isSharedScope: row.sectorCode.toUpperCase() === "SHARED",
          },
        });
        secMap.set(createdSec.code.toUpperCase(), createdSec.id);
      }
    }

    // Safe re-import by sourceActivityId without duplicates
    const activityIdBySourceId = new Map<string, string>();
    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const existing = await tx.projectActivity.findUnique({
        where: { projectId_sourceActivityId: { projectId, sourceActivityId: r.sourceActivityId } },
      });
      const data = {
        code: r.sourceActivityId,
        wbsCode: r.wbsCode || String(idx + 1),
        wbsGroup: r.wbsGroup || "General",
        sortOrder: idx + 1,
        locationId: r.locationCode ? locMap.get(r.locationCode.toUpperCase()) || null : null,
        sectorId: r.sectorCode ? secMap.get(r.sectorCode.toUpperCase()) || null : null,
        calendarId: calendar.id,
        name: r.name,
        activityType: r.activityType || "ACTIVITY",
        owner: r.owner || null,
        durationDays: Number(r.durationDays || 0),
        remainingDurationDays: existing ? existing.remainingDurationDays : Number(r.durationDays || 0),
        constraintType: r.constraintType || (r.startDate && !(r.predecessors || []).length ? "SNET" : null),
        constraintDate: r.constraintDate || (r.startDate && !(r.predecessors || []).length ? r.startDate : null),
        plannedStartDate: r.startDate || existing?.plannedStartDate || null,
        plannedFinishDate: r.finishDate || existing?.plannedFinishDate || null,
        forecastStartDate: r.startDate || existing?.forecastStartDate || null,
        forecastFinishDate: r.finishDate || existing?.forecastFinishDate || null,
        sourceCriticalFlag: Boolean(r.sourceCriticalFlag),
        sourceQtyText: r.sourceQtyText || null,
        sourceUnit: r.sourceUnit || null,
        notes: r.notes || null,
      };
      const saved = existing
        ? await tx.projectActivity.update({ where: { id: existing.id }, data })
        : await tx.projectActivity.create({ data: { projectId, sourceActivityId: r.sourceActivityId, ...data } });
      activityIdBySourceId.set(r.sourceActivityId, saved.id);
    }

    // Refresh dependencies cleanly for imported rows
    const importedIds = Array.from(activityIdBySourceId.values());
    await tx.activityDependency.deleteMany({
      where: { projectId, successorId: { in: importedIds } },
    });

    for (const r of rows) {
      const succId = activityIdBySourceId.get(r.sourceActivityId);
      if (!succId) continue;
      for (const p of r.predecessors || []) {
        const predId = activityIdBySourceId.get(p.sourceId);
        if (!predId || predId === succId) continue;
        const reviewFlag = Boolean(p.unspecified);
        const reviewReason = reviewFlag
          ? `${p.sourceId} -> ${r.sourceActivityId} relationship type is unspecified in source schedule (same-day start/finish review required: confirm FS+0 next working day vs sector overlap).`
          : null;
        await tx.activityDependency.upsert({
          where: { projectId_predecessorId_successorId: { projectId, predecessorId: predId, successorId: succId } },
          update: {
            dependencyType: p.type,
            lagDays: Number(p.lagDays || 0),
            lagCalendarBasis: basis,
            reviewFlag,
            reviewReason,
            reviewResolved: !reviewFlag,
          },
          create: {
            projectId,
            predecessorId: predId,
            successorId: succId,
            dependencyType: p.type,
            lagDays: Number(p.lagDays || 0),
            lagCalendarBasis: basis,
            reviewFlag,
            reviewReason,
            reviewResolved: !reviewFlag,
          },
        });
      }
    }

    // Recalculate CPM dates & float on imported schedule
    const allActivities = await tx.projectActivity.findMany({ where: { projectId }, orderBy: { sortOrder: "asc" } });
    const allDeps = await tx.activityDependency.findMany({ where: { projectId } });
    const calSpec = parseCalendarSpec({ ...calendar, durationBasis: basis }, basis);
    const sim = simulateScheduleNetwork({ activities: allActivities, dependencies: allDeps, calendar: calSpec });

    for (const row of sim.activities) {
      await tx.projectActivity.update({
        where: { id: row.id },
        data: {
          plannedStartDate: row.draftStartDate,
          plannedFinishDate: row.draftFinishDate,
          forecastStartDate: row.draftStartDate,
          forecastFinishDate: row.draftFinishDate,
          earlyStartDay: row.earlyStartIdx,
          earlyFinishDay: row.earlyFinishIdx,
          lateStartDay: row.lateStartIdx,
          lateFinishDay: row.lateFinishIdx,
          totalFloatDays: row.totalFloatDays,
          freeFloatDays: row.freeFloatDays,
          calculatedCritical: row.calculatedCritical,
          criticalityNote: row.criticalityNote,
        },
      });
    }

    await tx.scheduleImportBatch.update({
      where: { id: batch.id },
      data: { status: "APPLIED", appliedAt: new Date() },
    });

    await logAudit(
      "UPDATE",
      "ScheduleImportBatch",
      batch.id,
      `Applied schedule import '${batch.sourceFileName}' (${rows.length} rows reconciled by source ID)`,
      actor,
      tx
    );

    return { appliedRows: rows.length, simulation: sim };
  });
}

export async function getPlanningWorkspace(db: any, projectId: string) {
  const [project, locations, sectors, calendars, activities, dependencies, baselines, imports] = await Promise.all([
    db.project.findUnique({ where: { id: projectId }, select: { id: true, code: true, title: true, startDate: true, targetEndDate: true, status: true } }),
    db.projectLocation.findMany({ where: { projectId }, orderBy: { code: "asc" } }),
    db.projectSector.findMany({ where: { projectId }, include: { location: { select: { id: true, code: true, name: true } } }, orderBy: { code: "asc" } }),
    db.projectCalendar.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    db.projectActivity.findMany({
      where: { projectId },
      include: {
        location: { select: { id: true, code: true, name: true } },
        sector: { select: { id: true, code: true, name: true, isSharedScope: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    }),
    db.activityDependency.findMany({
      where: { projectId },
      include: {
        predecessor: { select: { id: true, sourceActivityId: true, name: true } },
        successor: { select: { id: true, sourceActivityId: true, name: true } },
      },
    }),
    db.scheduleBaseline.findMany({ where: { projectId }, orderBy: { versionNo: "desc" }, take: 20 }),
    db.scheduleImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  if (!project) throw projectFault("Project not found.", 404);

  const defaultCal = calendars.find((c: any) => c.isDefault) || calendars[0] || null;
  const calSpec = parseCalendarSpec(defaultCal, "CALENDAR_DAYS");
  const hasInProgress = activities.some((a: any) => a.actualStartDate && !a.actualFinishDate);
  const ksaStatusDate = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const simulation = activities.length > 0
    ? simulateScheduleNetwork({
        activities,
        dependencies,
        calendar: calSpec,
        projectStartDate: project.startDate,
        ...(hasInProgress ? { statusDate: ksaStatusDate } : {}),
      })
    : null;

  const activeBaseline = baselines.find((b: any) => b.status === "APPROVED") || null;

  return {
    project,
    locations,
    sectors,
    calendars,
    activeCalendar: { ...calSpec, holidays: Array.from(calSpec.holidays) },
    activities,
    dependencies,
    baselines,
    activeBaseline,
    imports,
    simulation,
    summary: {
      groupCount: activities.filter((a: any) => a.activityType === "GROUP").length,
      activityCount: activities.filter((a: any) => a.activityType === "ACTIVITY").length,
      milestoneCount: activities.filter((a: any) => a.activityType === "MILESTONE").length,
      unresolvedDependencyReviews: dependencies.filter((d: any) => d.reviewFlag && !d.reviewResolved).length,
      criticalityDiscrepancies: simulation ? simulation.reviewFlags.filter((f: any) => f.kind === "CRITICALITY_DISCREPANCY").length : 0,
    },
  };
}

export async function createOrApproveBaseline(
  projectId: string,
  body: { action: "SUBMIT" | "APPROVE"; label?: string; reason: string; statusDate?: string; calendarId?: string },
  actor: any
) {
  const reason = String(body.reason || "").trim();
  if (!reason) throw projectFault("A baseline change reason is required.", 400);
  if (body.action === "APPROVE" && !hasPermission(actor?.role, "projects", "approve")) {
    throw projectFault("Project approval permission required to approve a schedule baseline.", 403);
  }

  return withSerializableTransaction(async (tx) => {
    const project = await lockProject(tx, projectId, false);
    const [activities, dependencies, calendars, existingBaselines] = await Promise.all([
      tx.projectActivity.findMany({ where: { projectId }, orderBy: { sortOrder: "asc" } }),
      tx.activityDependency.findMany({ where: { projectId } }),
      tx.projectCalendar.findMany({ where: { projectId } }),
      tx.scheduleBaseline.findMany({ where: { projectId }, orderBy: { versionNo: "desc" } }),
    ]);
    if (!activities.length) throw projectFault("Import or create schedule activities before saving a baseline.", 400);

    const cal = body.calendarId
      ? calendars.find((c: any) => c.id === body.calendarId)
      : calendars.find((c: any) => c.isDefault) || calendars[0];
    const calSpec = parseCalendarSpec(cal, "CALENDAR_DAYS");
    const sim = simulateScheduleNetwork({ activities, dependencies, calendar: calSpec, projectStartDate: project.startDate, statusDate: body.statusDate });

    const nextVer = existingBaselines.length ? existingBaselines[0].versionNo + 1 : 1;
    const label = String(body.label || `Baseline v${nextVer}`).trim();

    if (body.action === "APPROVE") {
      await tx.scheduleBaseline.updateMany({
        where: { projectId, status: "APPROVED" },
        data: { status: "SUPERSEDED" },
      });
    }

    const created = await tx.scheduleBaseline.create({
      data: {
        projectId,
        versionNo: nextVer,
        label,
        status: body.action === "APPROVE" ? "APPROVED" : "SUBMITTED",
        statusDate: body.statusDate || new Date().toISOString().slice(0, 10),
        calendarId: cal?.id || null,
        durationBasis: calSpec.durationBasis,
        plannedStartDate: sim.projectStartDate,
        plannedFinishDate: sim.projectFinishDate,
        forecastFinishDate: sim.projectFinishDate,
        reason,
        snapshotJson: JSON.stringify(sim.activities),
        createdBy: actor?.name || actor?.email || actor?.role || "Planner",
        approvedBy: body.action === "APPROVE" ? (actor?.name || actor?.email || actor?.role) : null,
        approvedAt: body.action === "APPROVE" ? new Date() : null,
      },
    });

    if (body.action === "APPROVE") {
      for (const a of sim.activities) {
        await tx.projectActivity.update({
          where: { id: a.id },
          data: {
            baselineStartDate: a.draftStartDate,
            baselineFinishDate: a.draftFinishDate,
            plannedStartDate: a.draftStartDate,
            plannedFinishDate: a.draftFinishDate,
            forecastStartDate: a.draftStartDate,
            forecastFinishDate: a.draftFinishDate,
            totalFloatDays: a.totalFloatDays,
            freeFloatDays: a.freeFloatDays,
            calculatedCritical: a.calculatedCritical,
            criticalityNote: a.criticalityNote,
          },
        });
      }
      await tx.project.update({
        where: { id: projectId },
        data: { startDate: sim.projectStartDate, targetEndDate: sim.projectFinishDate },
      });
    }

    await logAudit(
      body.action === "APPROVE" ? "APPROVE" : "CREATE",
      "ScheduleBaseline",
      created.id,
      `${body.action === "APPROVE" ? "Approved" : "Submitted"} schedule baseline v${nextVer} (${sim.projectStartDate} -> ${sim.projectFinishDate}): ${reason}`,
      actor,
      tx
    );

    const pAuditCode = await generateCode("PAUD", "projects", undefined, tx);
    await tx.projectAudit.create({
      data: {
        code: pAuditCode,
        projectId,
        action: body.action === "APPROVE" ? "BASELINE_APPROVED" : "BASELINE_SUBMITTED",
        description: `Schedule Baseline v${nextVer} (${sim.projectStartDate} to ${sim.projectFinishDate}) — ${reason}`,
        performedBy: actor?.name || actor?.email || actor?.role || "Planner",
      },
    });

    return { baseline: created, simulation: sim };
  });
}

export async function addDependency(projectId: string, body: any, actor: any) {
  const predecessorId = String(body.predecessorId || "").trim();
  const successorId = String(body.successorId || "").trim();
  if (!predecessorId || !successorId) throw projectFault("Predecessor and successor activities are required.", 400);
  if (predecessorId === successorId) throw projectFault("Self-dependencies are not allowed.", 400);

  const dependencyType = String(body.dependencyType || "FS").toUpperCase();
  if (!["FS", "SS", "UNSPECIFIED"].includes(dependencyType)) {
    throw projectFault("Supported dependency types are FS, SS, or UNSPECIFIED (for review).", 400);
  }
  const lagDays = Number.parseInt(String(body.lagDays ?? 0), 10) || 0;
  const lagCalendarBasis = String(body.lagCalendarBasis || "CALENDAR_DAYS").toUpperCase() === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS";

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const [activities, deps] = await Promise.all([
      tx.projectActivity.findMany({ where: { projectId } }),
      tx.activityDependency.findMany({ where: { projectId } }),
    ]);
    const pred = activities.find((a: any) => a.id === predecessorId || a.sourceActivityId === predecessorId);
    const succ = activities.find((a: any) => a.id === successorId || a.sourceActivityId === successorId);
    if (!pred || !succ) throw projectFault("Both activities must belong to this project.", 404);

    const nextDeps = [...deps, { predecessorId: pred.id, successorId: succ.id }];
    const cycle = detectDependencyCycle(activities, nextDeps);
    if (cycle.hasCycle) {
      throw projectFault(`Adding this link creates a dependency cycle: ${cycle.cycleSourceIds.join(" -> ")}`, 400, "SCHEDULE_CYCLE_DETECTED");
    }

    const reviewFlag = dependencyType === "UNSPECIFIED" || Boolean(body.reviewFlag);
    const created = await tx.activityDependency.upsert({
      where: { projectId_predecessorId_successorId: { projectId, predecessorId: pred.id, successorId: succ.id } },
      update: {
        dependencyType,
        lagDays,
        lagCalendarBasis,
        reviewFlag,
        reviewReason: body.reviewReason || (reviewFlag ? "Flagged for engineering dependency confirmation." : null),
        reviewResolved: !reviewFlag,
      },
      create: {
        projectId,
        predecessorId: pred.id,
        successorId: succ.id,
        dependencyType,
        lagDays,
        lagCalendarBasis,
        reviewFlag,
        reviewReason: body.reviewReason || (reviewFlag ? "Flagged for engineering dependency confirmation." : null),
        reviewResolved: !reviewFlag,
      },
    });
    await logAudit("CREATE", "ActivityDependency", created.id, `Linked ${pred.sourceActivityId} -> ${succ.sourceActivityId} (${dependencyType}${lagDays >= 0 ? "+" : ""}${lagDays})`, actor, tx);
    return created;
  });
}

export async function updateActivityForecast(projectId: string, activityId: string, body: any, actor: any) {
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const act = await tx.projectActivity.findFirst({ where: { id: activityId, projectId } });
    if (!act) throw projectFault("Activity not found on this project.", 404);

    const actualStartDate = body.actualStartDate !== undefined ? validDate(body.actualStartDate, "actualStartDate") : act.actualStartDate;
    const actualFinishDate = body.actualFinishDate !== undefined ? validDate(body.actualFinishDate, "actualFinishDate") : act.actualFinishDate;
    if (actualStartDate && actualFinishDate && actualFinishDate < actualStartDate) {
      throw projectFault("Actual finish cannot precede actual start.", 400);
    }

    const remainingDurationDays =
      body.remainingDurationDays !== undefined
        ? Math.max(0, Number.parseInt(String(body.remainingDurationDays), 10) || 0)
        : actualFinishDate
          ? 0
          : act.remainingDurationDays;

    const status = actualFinishDate
      ? "COMPLETED"
      : actualStartDate
        ? "IN_PROGRESS"
        : body.status || act.status;

    const updated = await tx.projectActivity.update({
      where: { id: act.id },
      data: {
        actualStartDate,
        actualFinishDate,
        remainingDurationDays,
        forecastStartDate: body.forecastStartDate !== undefined ? validDate(body.forecastStartDate, "forecastStartDate") : act.forecastStartDate,
        forecastFinishDate: body.forecastFinishDate !== undefined ? validDate(body.forecastFinishDate, "forecastFinishDate") : act.forecastFinishDate,
        status,
        notes: body.notes !== undefined ? String(body.notes || "") : act.notes,
      },
    });
    await logAudit("UPDATE", "ProjectActivity", updated.id, `Updated forecast/actuals on ${updated.sourceActivityId}: Start=${actualStartDate || "-"}, Finish=${actualFinishDate || "-"}, Rem=${remainingDurationDays}d`, actor, tx);
    return updated;
  });
}

export async function deleteDependency(projectId: string, depId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const existing = await tx.activityDependency.findFirst({
      where: { id: depId, projectId },
      include: {
        predecessor: { select: { sourceActivityId: true } },
        successor: { select: { sourceActivityId: true } },
      },
    });
    if (!existing) throw projectFault("Dependency link not found on this project.", 404);
    await tx.activityDependency.delete({ where: { id: existing.id } });
    await logAudit(
      "DELETE",
      "ActivityDependency",
      existing.id,
      `Removed dependency ${existing.predecessor?.sourceActivityId || existing.predecessorId} -> ${existing.successor?.sourceActivityId || existing.successorId}`,
      actor,
      tx
    );
    return { deletedId: existing.id };
  });
}
