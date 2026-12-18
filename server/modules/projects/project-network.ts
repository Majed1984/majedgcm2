import { projectFault } from "../../services/project-fault";

export type DurationBasis = "CALENDAR_DAYS" | "WORKING_DAYS";
export type DependencyType = "FS" | "SS" | "UNSPECIFIED";

export const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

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

function hasNoWorkingDays(cal: CalendarSpec): boolean {
  return cal.durationBasis !== "CALENDAR_DAYS" && !cal.workingDays.some((d) => (DAY_NAMES as readonly string[]).includes(d));
}

export function alignDayIndex(dayIdx: number, cal: CalendarSpec, direction: 1 | -1 = 1): number {
  if (hasNoWorkingDays(cal)) return dayIdx;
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
  if (hasNoWorkingDays(cal)) return cur + offsetWorkingDays;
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
  return parsePredecessorSpecDetailed(raw).parsed;
}

export function parsePredecessorSpecDetailed(raw: string): {
  parsed: Array<{ sourceId: string; type: DependencyType; lagDays: number; unspecified: boolean }>;
  invalidTokens: string[];
} {
  const txt = String(raw || "").trim();
  const invalidTokens: string[] = [];
  if (!txt) return { parsed: [], invalidTokens };
  const tokens = txt.split(/[;,]+/).map((t) => t.trim()).filter(Boolean);
  const parsed: Array<{ sourceId: string; type: DependencyType; lagDays: number; unspecified: boolean }> = [];
  for (const token of tokens) {
    // Examples: "A420 SS+32", "A420(SS+32)", "A640 (Unspecified)", "A640?", "A230 FS+0", "A420"
    const m = token.match(/^([A-Za-z0-9_-]+)\s*(?:\(?\s*(FS|SS|UNSPECIFIED|\?)?\s*([+-]\s*\d+)?\s*\)?)?$/i);
    if (!m) {
      invalidTokens.push(token);
      continue;
    }
    const sourceId = m[1].toUpperCase();
    const rawType = (m[2] || "").toUpperCase();
    const lagStr = (m[3] || "").replace(/\s+/g, "");
    const lagDays = lagStr ? Number.parseInt(lagStr, 10) || 0 : 0;
    const unspecified = !rawType || rawType === "?" || rawType === "UNSPECIFIED";
    const type: DependencyType = rawType === "SS" ? "SS" : rawType === "FS" ? "FS" : "UNSPECIFIED";
    parsed.push({ sourceId, type, lagDays, unspecified });
  }
  return { parsed, invalidTokens };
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
    const hasActualStart = Boolean(act.actualStartDate && /^\d{4}-\d{2}-\d{2}$/.test(act.actualStartDate));
    let earlyStart = plannedStartStr && /^\d{4}-\d{2}-\d{2}$/.test(plannedStartStr)
      ? (hasActualStart && plannedStartStr === act.actualStartDate
          ? isoToUtcDayIndex(plannedStartStr) // actuals are kept raw, never shifted to a working day
          : alignDayIndex(isoToUtcDayIndex(plannedStartStr), calendar, 1))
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

    if (!act.actualFinishDate && succs.length > 0) {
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
    if (!act.actualFinishDate && succs.length > 0) {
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

    const calculatedCritical = Boolean(act.actualFinishDate) ? false : totalFloatDays <= 0;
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
