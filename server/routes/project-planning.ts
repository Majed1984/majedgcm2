import express from "express";
import {
  prisma,
  hasPermission,
  maskEntity,
  shouldMask,
  logAudit,
  withSerializableTransaction,
} from "../utils";
import { projectError, lockProject, projectFault, validDate } from "../services/project-controls";
import {
  getPlanningWorkspace,
  previewScheduleImport,
  applyScheduleImportBatch,
  createOrApproveBaseline,
  addDependency,
  deleteDependency,
  updateActivityForecast,
  parseCalendarSpec,
  simulateScheduleNetwork,
  type DurationBasis,
} from "../modules/projects/project-planning.service";
import {
  createLocation,
  createSector,
  allocateBoqAcrossLocations,
  linkActivityToBoq,
  upsertReadinessGate,
  evaluateActivityReadiness,
  recordProgressEntry,
  reviewProgressEntry,
  createMeasurementAdjustment,
  computeQuantitativeProgress,
  recordDelayEvent,
  reviewDelayEvent,
  getClaimsQueue,
  createClaimFromMeasurementQueue,
  releaseClaimReservations,
  updateCloseoutChecklist,
} from "../modules/projects/project-execution-claims.service";

export const projectPlanningRouter = express.Router();

projectPlanningRouter.get("/:id/planning", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(maskEntity(await getPlanningWorkspace(prisma, req.params.id), user.role));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/locations", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await createLocation(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/sectors", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await createSector(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/calendars", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    const name = String(req.body.name || "").trim();
    if (!name) throw projectFault("Calendar name is required.", 400);
    const durationBasis: DurationBasis = req.body.durationBasis === "CALENDAR_DAYS" ? "CALENDAR_DAYS" : "WORKING_DAYS";
    const VALID_DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    let workingDaysList: string[];
    if (req.body.workingDays === undefined || req.body.workingDays === null) {
      workingDaysList = durationBasis === "CALENDAR_DAYS" ? VALID_DAYS : ["SUN", "MON", "TUE", "WED", "THU"];
    } else {
      if (!Array.isArray(req.body.workingDays) || req.body.workingDays.length === 0) {
        throw projectFault("workingDays must be a non-empty array of day codes.", 400);
      }
      workingDaysList = req.body.workingDays.map((d: any) => String(d ?? "").trim().toUpperCase());
      if (workingDaysList.some((d: string) => !VALID_DAYS.includes(d))) {
        throw projectFault("workingDays may only contain SUN, MON, TUE, WED, THU, FRI, SAT.", 400);
      }
      workingDaysList = Array.from(new Set(workingDaysList));
    }
    const workingDays = JSON.stringify(workingDaysList);
    let holidayList: string[] = [];
    if (req.body.holidays !== undefined && req.body.holidays !== null) {
      if (!Array.isArray(req.body.holidays) || req.body.holidays.length > 400) {
        throw projectFault("holidays must be an array of at most 400 YYYY-MM-DD dates.", 400);
      }
      holidayList = req.body.holidays.map((h: any) => {
        if (typeof h !== "string") throw projectFault("Each holiday must be a YYYY-MM-DD date string.", 400);
        return validDate(h.trim(), "holiday") as string;
      });
      if (holidayList.some((h) => !h)) throw projectFault("Each holiday must be a YYYY-MM-DD date string.", 400);
    }
    const holidays = JSON.stringify(holidayList);
    const isDefaultProvided = req.body.isDefault !== undefined && req.body.isDefault !== null;

    const cal = await withSerializableTransaction(async (tx) => {
      await lockProject(tx, req.params.id, false);
      let existingCal: any = null;
      if (req.body.id) {
        existingCal = await tx.projectCalendar.findFirst({ where: { id: String(req.body.id), projectId: req.params.id } });
        if (!existingCal) throw projectFault("Calendar not found on this project.", 404);
      }
      const isDefault = isDefaultProvided ? Boolean(req.body.isDefault) : Boolean(existingCal?.isDefault);
      if (isDefault) {
        await tx.projectCalendar.updateMany({ where: { projectId: req.params.id }, data: { isDefault: false } });
      }
      let saved;
      if (existingCal) {
        saved = await tx.projectCalendar.update({
          where: { id: existingCal.id },
          data: { name, durationBasis, workingDays, holidays, isDefault },
        });
      } else {
        saved = await tx.projectCalendar.create({
          data: { projectId: req.params.id, name, durationBasis, workingDays, holidays, isDefault },
        });
      }
      await logAudit("UPDATE", "ProjectCalendar", saved.id, `Saved calendar '${name}' (${durationBasis})`, user, tx);
      return saved;
    });
    res.status(201).json(cal);
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/import-preview", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await previewScheduleImport(prisma, req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/import-apply/:batchId", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await applyScheduleImportBatch(req.params.id, req.params.batchId, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/recalculate", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    const publishDraft = req.body?.publishDraft === true;
    if (publishDraft && !hasPermission(user?.role, "projects", "edit")) {
      return res.status(403).json({ error: "Project edit permission required to update forecast dates." });
    }

    const projectStartOverride = req.body?.projectStartDate ? validDate(String(req.body.projectStartDate), "projectStartDate") : null;
    const statusDateOverride = req.body?.statusDate ? validDate(String(req.body.statusDate), "statusDate") : null;
    let holidayOverride: string[] | null = null;
    if (req.body?.holidays !== undefined) {
      if (!Array.isArray(req.body.holidays) || req.body.holidays.length > 400) {
        throw projectFault("holidays must be an array of at most 400 YYYY-MM-DD dates.", 400);
      }
      holidayOverride = req.body.holidays.map((h: any) => {
        if (typeof h !== "string") throw projectFault("Each holiday must be a YYYY-MM-DD date string.", 400);
        return validDate(h.trim(), "holiday") as string;
      });
    }

    const compute = async (db: any) => {
      const project = await db.project.findUnique({ where: { id: req.params.id } });
      if (!project) throw projectFault("Project not found.", 404);

      const [activities, dependencies, calendars] = await Promise.all([
        db.projectActivity.findMany({ where: { projectId: project.id }, orderBy: { sortOrder: "asc" } }),
        db.activityDependency.findMany({ where: { projectId: project.id } }),
        db.projectCalendar.findMany({ where: { projectId: project.id } }),
      ]);

      const selectedCal = req.body.calendarId
        ? calendars.find((c: any) => c.id === req.body.calendarId)
        : calendars.find((c: any) => c.isDefault) || calendars[0];
      const basisOverride: DurationBasis =
        req.body.durationBasis === "WORKING_DAYS" || req.body.durationBasis === "CALENDAR_DAYS"
          ? req.body.durationBasis
          : selectedCal?.durationBasis === "WORKING_DAYS"
            ? "WORKING_DAYS"
            : "CALENDAR_DAYS";

      const calSpec = parseCalendarSpec(
        {
          ...(selectedCal || {}),
          durationBasis: basisOverride,
          ...(holidayOverride ? { holidays: holidayOverride } : {}),
        },
        basisOverride
      );

      const simulation = simulateScheduleNetwork({
        activities,
        dependencies,
        calendar: calSpec,
        projectStartDate: projectStartOverride || project.startDate,
        statusDate: statusDateOverride,
      });
      return { project, calSpec, simulation };
    };

    if (!publishDraft) {
      const { simulation } = await compute(prisma);
      return res.json(simulation);
    }

    const simulation = await withSerializableTransaction(async (tx) => {
      await lockProject(tx, req.params.id);
      const { project, calSpec, simulation } = await compute(tx);
      for (const a of simulation.activities) {
        await tx.projectActivity.update({
          where: { id: a.id },
          data: {
            forecastStartDate: a.draftStartDate,
            forecastFinishDate: a.draftFinishDate,
            earlyStartDay: a.earlyStartIdx,
            earlyFinishDay: a.earlyFinishIdx,
            lateStartDay: a.lateStartIdx,
            lateFinishDay: a.lateFinishIdx,
            totalFloatDays: a.totalFloatDays,
            freeFloatDays: a.freeFloatDays,
            calculatedCritical: a.calculatedCritical,
            criticalityNote: a.criticalityNote,
          },
        });
      }
      await logAudit("UPDATE", "ProjectActivity", project.id, `Recalculated schedule forecast under ${calSpec.durationBasis} (${simulation.projectStartDate} -> ${simulation.projectFinishDate}); baseline unchanged.`, user, tx);
      return simulation;
    });
    res.json(simulation);
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/baselines", async (req, res) => {
  const user = (req as any).user;
  const action = String(req.body.action || "SUBMIT").toUpperCase();
  if (action === "APPROVE") {
    if (!hasPermission(user?.role, "projects", "approve")) return res.status(403).json({ error: "Approval authority required." });
  } else if (!hasPermission(user?.role, "projects", "edit")) {
    return res.status(403).json({ error: "Edit permission required." });
  }
  try {
    res.status(201).json(await createOrApproveBaseline(req.params.id, { ...req.body, action: action === "APPROVE" ? "APPROVE" : "SUBMIT" }, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/dependencies", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await addDependency(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/dependencies/:depId/resolve", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    const depType = String(req.body.dependencyType || "FS").toUpperCase();
    if (!["FS", "SS"].includes(depType)) throw projectFault("Confirmed dependencyType must be FS or SS.", 400);
    const lagDays = Number.parseInt(String(req.body.lagDays ?? 0), 10) || 0;
    const dep = await withSerializableTransaction(async (tx) => {
      await lockProject(tx, req.params.id, false);
      const existing = await tx.activityDependency.findFirst({ where: { id: req.params.depId, projectId: req.params.id } });
      if (!existing) throw projectFault("Dependency link not found.", 404);
      const updated = await tx.activityDependency.update({
        where: { id: existing.id },
        data: {
          dependencyType: depType,
          lagDays,
          reviewFlag: false,
          reviewResolved: true,
          reviewReason: req.body.note ? `Resolved: ${String(req.body.note)}` : "Confirmed by Planning Engineer",
        },
      });
      await logAudit("UPDATE", "ActivityDependency", updated.id, `Resolved dependency link as ${depType}+${lagDays}`, user, tx);
      return updated;
    });
    res.json(dep);
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.put("/:id/planning/activities/:actId", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await updateActivityForecast(req.params.id, req.params.actId, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.delete("/:id/planning/dependencies/:depId", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await deleteDependency(req.params.id, req.params.depId, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/boq/:itemId/allocations", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await allocateBoqAcrossLocations(req.params.id, req.params.itemId, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/planning/activity-boq-links", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await linkActivityToBoq(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.get("/:id/readiness", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await evaluateActivityReadiness(prisma, req.params.id));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/readiness", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit") && !hasPermission(user?.role, "procurement", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.status(201).json(await upsertReadinessGate(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.get("/:id/execution-progress", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    const statusDate = typeof req.query.statusDate === "string" ? req.query.statusDate : undefined;
    res.json(maskEntity(await computeQuantitativeProgress(prisma, req.params.id, statusDate), user.role));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/execution-progress", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit") && !hasPermission(user?.role, "projects", "submit_time")) {
    return res.status(403).json({ error: "Site Engineer or Project Edit permission required." });
  }
  try {
    res.status(201).json(await recordProgressEntry(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/execution-progress/:entryId/review", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "approve")) return res.status(403).json({ error: "Approval permission required." });
  try {
    res.json(await reviewProgressEntry(req.params.id, req.params.entryId, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/execution-progress/:entryId/adjust", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "approve")) return res.status(403).json({ error: "Approval permission required." });
  try {
    res.status(201).json(await createMeasurementAdjustment(req.params.id, req.params.entryId, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.get("/:id/delays", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    const delays = await prisma.projectDelayEvent.findMany({
      where: { projectId: req.params.id },
      include: { sector: { select: { id: true, code: true, name: true } } },
      orderBy: { eventDate: "desc" },
    });
    res.json({ delays });
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/delays", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit") && !hasPermission(user?.role, "projects", "submit_time")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.status(201).json(await recordDelayEvent(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/delays/:delayId/review", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "approve")) return res.status(403).json({ error: "Approval permission required." });
  try {
    res.json(await reviewDelayEvent(req.params.id, req.params.delayId, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.get("/:id/claims-queue", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "view") && !hasPermission(user?.role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.json(await getClaimsQueue(prisma, req.params.id, user.role));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/claims-queue/reserve", async (req, res) => {
  const user = (req as any).user;
  if ((!hasPermission(user?.role, "projects", "edit") && !hasPermission(user?.role, "finance", "create")) || shouldMask(user?.role, "projects")) {
    return res.status(403).json({ error: "Unmasked Project Edit or Finance Billing permission required to create claim reservations." });
  }
  try {
    res.status(201).json(await createClaimFromMeasurementQueue(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.post("/:id/claims-queue/:claimId/release", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "approve") && !hasPermission(user?.role, "finance", "approve")) {
    return res.status(403).json({ error: "Approval permission required." });
  }
  try {
    res.json(await releaseClaimReservations(req.params.id, req.params.claimId, req.body?.reason, user));
  } catch (err) {
    projectError(res, err);
  }
});

projectPlanningRouter.put("/:id/closeout-checklist", async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user?.role, "projects", "edit") && !hasPermission(user?.role, "projects", "approve") && !hasPermission(user?.role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.json(await updateCloseoutChecklist(req.params.id, req.body, user));
  } catch (err) {
    projectError(res, err);
  }
});

export default projectPlanningRouter;
