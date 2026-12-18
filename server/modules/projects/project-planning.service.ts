import type { ActivityDependency } from "@prisma/client";
import { createHash } from "node:crypto";
import {
  generateCode,
  logAudit,
  hasPermission,
  isSameActor,
  withSerializableTransaction,
} from "../../utils";
import { lockProject, projectFault, validDate } from "../../services/project-controls";

import { DAY_NAMES, type DurationBasis, detectDependencyCycle, parseCalendarSpec, parsePredecessorSpecDetailed, parsePredecessorSpec, simulateScheduleNetwork } from "./project-network";
export * from "./project-network";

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

    const { parsed: parsedPreds, invalidTokens } = parsePredecessorSpecDetailed(predecessorsRaw);
    for (const token of invalidTokens) {
      errors.push({ rowNumber, sourceId, message: `Unparseable predecessor token '${token}'.` });
    }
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

const MAX_IMPORT_ROWS = 5000;
const MAX_IMPORT_CSV_CHARS = 2_000_000;

function safeParseStored(raw: unknown, fallback: any): any {
  try {
    const parsed = JSON.parse(String(raw || "") || JSON.stringify(fallback));
    if (parsed === null || typeof parsed !== "object") throw new Error("bad shape");
    return parsed;
  } catch {
    throw projectFault("Import batch data is corrupt.", 409);
  }
}

export async function previewScheduleImport(db: any, projectId: string, body: any, actor: any) {
  await lockProject(db, projectId, false);
  const format = String(body.format || "CSV").toUpperCase();
  const sourceFileName = String(body.sourceFileName || "schedule-import.csv").trim();
  const durationBasis: DurationBasis = body.durationBasis === "WORKING_DAYS" ? "WORKING_DAYS" : "CALENDAR_DAYS";

  let parsed: { rows: any[]; errors: any[]; warnings: any[] };
  if (Array.isArray(body.rows) && body.rows.length > MAX_IMPORT_ROWS) {
    throw projectFault(`Import is limited to ${MAX_IMPORT_ROWS} rows.`, 400);
  }
  if (!Array.isArray(body.rows) && String(body.csvText || "").length > MAX_IMPORT_CSV_CHARS) {
    throw projectFault(`Import text is limited to ${MAX_IMPORT_CSV_CHARS} characters.`, 400);
  }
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
  if (parsed.rows.length > MAX_IMPORT_ROWS) {
    throw projectFault(`Import is limited to ${MAX_IMPORT_ROWS} rows.`, 400);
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

    if (batch.status !== "PREVIEW") {
      throw projectFault(`Import batch has already been ${String(batch.status || "processed").toLowerCase()} and cannot be applied again.`, 409);
    }

    const parsedIssues = safeParseStored(batch.warningsJson, {});
    if ((parsedIssues.errors || []).length > 0) {
      throw projectFault("Resolve row-level validation errors in the import preview before applying.", 400);
    }

    const rows: any[] = safeParseStored(batch.rawRowsJson, []);
    if (!Array.isArray(rows) || rows.length > MAX_IMPORT_ROWS) throw projectFault("Import batch data is corrupt.", 409);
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

    // Carry forward only links written by the importer. Legacy links and
    // engineer edits have no matching fingerprint and are preserved.
    const lastImport = await tx.scheduleImportBatch.findFirst({
      where: { projectId, status: "APPLIED" }, orderBy: [{ appliedAt: "desc" }, { createdAt: "desc" }],
      select: { summaryJson: true },
    });
    const managed = new Set<string>(safeParseStored(lastImport?.summaryJson || "{}", {}).managedLinks || []);
    const signature = (link: ActivityDependency) => createHash("sha256").update(JSON.stringify([
      link.id, link.predecessorId, link.successorId, link.dependencyType, link.lagDays,
      link.lagCalendarBasis, link.reviewFlag, link.reviewReason, link.reviewResolved, link.updatedAt,
    ])).digest("hex");
    const importedIds = new Set(activityIdBySourceId.values());
    const existingLinks = await tx.activityDependency.findMany({ where: { projectId } });
    const retained = new Set<string>();
    const nextManaged = new Set<string>();
    for (let offset = 0; offset < existingLinks.length; offset += 400) {
      const chunk = existingLinks.slice(offset, offset + 400);
      const replaceable: string[] = [];
      for (const link of chunk) {
        const key = signature(link);
        if (!importedIds.has(link.predecessorId) || !importedIds.has(link.successorId)) {
          if (managed.has(key)) nextManaged.add(key);
          continue;
        }
        if (!managed.has(key)) retained.add(JSON.stringify([link.predecessorId, link.successorId]));
        else replaceable.push(link.id);
      }
      if (replaceable.length) await tx.activityDependency.deleteMany({ where: { projectId, id: { in: replaceable } } });
    }

    for (const r of rows) {
      const succId = activityIdBySourceId.get(r.sourceActivityId);
      if (!succId) continue;
      for (const p of r.predecessors || []) {
        const predId = activityIdBySourceId.get(p.sourceId);
        if (!predId || predId === succId || retained.has(JSON.stringify([predId, succId]))) continue;
        const reviewFlag = Boolean(p.unspecified);
        const reviewReason = reviewFlag
          ? `${p.sourceId} -> ${r.sourceActivityId} relationship type is unspecified in source schedule (same-day start/finish review required: confirm FS+0 next working day vs sector overlap).`
          : null;
        const importedLink = await tx.activityDependency.upsert({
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
        nextManaged.add(signature(importedLink));
      }
    }

    // Recalculate CPM dates & float on imported schedule
    const allActivities = await tx.projectActivity.findMany({ where: { projectId }, orderBy: [{sortOrder:"asc"},{code:"asc"}] });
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
      data: { status: "APPLIED", appliedAt: new Date(),
        summaryJson: JSON.stringify({ ...safeParseStored(batch.summaryJson, {}), managedLinks: [...nextManaged] }),
      },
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
  let simulation: ReturnType<typeof simulateScheduleNetwork> | null = null;
  let simulationError: string | null = null;
  if (activities.length) {
    try {
      const hasInProgress = activities.some((a: any) => a.actualStartDate && !a.actualFinishDate);
      simulation = simulateScheduleNetwork({
        activities, dependencies, calendar: calSpec, projectStartDate: project.startDate,
        statusDate: hasInProgress ? new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10) : undefined,
      });
    } catch (err:any) {
      if (err?.code !== "SCHEDULE_CYCLE_DETECTED") throw err;
      simulationError=err.message;
    }
  }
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
    simulationError,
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
  body: { baselineId?: string; action: "SUBMIT" | "APPROVE"; label?: string; reason: string; statusDate?: string; calendarId?: string },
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
      tx.projectActivity.findMany({ where: { projectId }, orderBy: [{sortOrder:"asc"},{code:"asc"}] }),
      tx.activityDependency.findMany({ where: { projectId } }),
      tx.projectCalendar.findMany({ where: { projectId } }),
      tx.scheduleBaseline.findMany({ where: { projectId }, orderBy: { versionNo: "desc" } }),
    ]);
    if (!activities.length) throw projectFault("Import or create schedule activities before saving a baseline.", 400);

    const pending = body.action === "APPROVE" ? existingBaselines.find((b:any)=>b.status==="SUBMITTED") : null;
    if (body.action==="APPROVE" && (!pending || (body.baselineId && body.baselineId!==pending.id)))
      throw projectFault("Select the latest submitted schedule baseline for approval.",409);
    if (pending && isSameActor(pending.createdBy,actor,actor?.role || ""))
      throw projectFault("Baseline must be approved by someone other than its submitter.",403);
    const calendarId = pending ? pending.calendarId : body.calendarId;
    const cal = calendarId ? calendars.find((c:any)=>c.id===calendarId) : calendars.find((c:any)=>c.isDefault) || calendars[0];
    if (calendarId && !cal) throw projectFault("Calendar not found on this project.",404);
    const statusDate = pending?.statusDate || validDate(body.statusDate || null,"statusDate") || new Date(Date.now()+10800000).toISOString().slice(0,10);
    const calSpec = parseCalendarSpec(cal, "CALENDAR_DAYS");
    const sim = simulateScheduleNetwork({ activities, dependencies, calendar: calSpec, projectStartDate: project.startDate, statusDate });
    // Include network edits that leave the projected finish unchanged. Timestamp precision
    // differs between SQLite and PostgreSQL, so a wall-clock comparison is insufficient.
    const networkHash = createHash("sha256").update(JSON.stringify({
      calendar:cal,activities,dependencies:[...dependencies].sort((a,b)=>a.id.localeCompare(b.id))
    })).digest("hex");
    const snapshotJson = JSON.stringify(sim.activities.map((row,index)=>index===0 ? {...row,networkHash} : row));
    if (pending && pending.snapshotJson !== snapshotJson) {
      throw projectFault("Schedule changed after submission. Submit a new revision for approval.",409);
    }

    const nextVer = existingBaselines.length ? existingBaselines[0].versionNo + 1 : 1;
    const label = String(body.label || `Baseline v${nextVer}`).trim();

    if (body.action === "APPROVE") {
      await tx.scheduleBaseline.updateMany({
        where: { projectId, status: { in: ["APPROVED", "SUBMITTED"] } },
        data: { status: "SUPERSEDED" },
      });
    }

    const created = await tx.scheduleBaseline.create({
      data: {
        projectId,
        versionNo: nextVer,
        label,
        status: body.action === "APPROVE" ? "APPROVED" : "SUBMITTED",
        statusDate,
        calendarId: cal?.id || null,
        durationBasis: calSpec.durationBasis,
        plannedStartDate: sim.projectStartDate,
        plannedFinishDate: sim.projectFinishDate,
        forecastFinishDate: sim.projectFinishDate,
        reason,
        snapshotJson,
        createdBy: actor?.id || actor?.name || actor?.email || actor?.role || "Planner",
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
