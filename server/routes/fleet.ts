import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {dispatchEligibility} from "../services/dispatch-eligibility";
import {recalculateCosts} from '../services/project-controls';
import {projectOperation} from '../services/project-operation';
import { fleetRequisitionsRouter } from "./project-requisitions";
import { format } from "date-fns";
import express from "express";
import {
  prisma,
  generateCode,
  hasPermission,
  shouldMask,
  maskEntity,
  logAudit,
  checkTransition,
  getSystemSettings,
  roundHalala,
  escapeHtml,
  withSerializableTransaction,
  formatAuditUser,
  isSameActor,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
  parseBoundedDateRange,
} from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { accountingMonthRange, accountingYear } from "../lib/accounting-date";
import {
  normalizeEquipmentCategory,
  parseOptionalComplianceDate,
  buildFleetComplianceAlerts,
  evaluateDispatchComplianceGate,
  validateOperatorEligibility,
} from "../modules/fleet/fleet-compliance.service";
import {
  computeShiftFinancials,
  validateUsageCapacityAndMeter,
  computeAssetCapexAndEfficiency,
} from "../modules/fleet/fleet-pricing.service";
import {
  assertEquipmentStatusEditable,
  syncEquipmentDerivedStatus,
} from "../modules/fleet/fleet-state.service";
import { postFleetFuelGl, reverseFleetFuelGl } from "../modules/fleet/fleet-accounting.service";
import {
  generateConsolidatedPlantTimesheet,
  decideConsolidatedPlantTimesheet,
} from "../modules/fleet/fleet-timesheet.service";
import {
  consumeWarehouseMaterialAtomic,
  issueSparePartToWorkOrder,
  runMonthlyFleetDepreciationBatch,
} from "../modules/fleet/fleet-workshop.service";

export { normalizeEquipmentCategory };

const router = express.Router();
router.use(fleetRequisitionsRouter);

/** Consume the complete decimal input; parseFloat silently accepted e.g. "8hours". */
function fleetNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return NaN;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : NaN;
}
async function validateDailyEquipmentHours(tx: any, equipmentId: string, date: Date, hours: number, status: string, excludingId?: string) {
  if (status === 'REJECTED') return;
  const start = new Date(date); start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 86400000);
  const recorded = await tx.equipmentUsage.aggregate({ where: {
    equipmentId, date: { gte: start, lt: end }, status: { not: 'REJECTED' }, ...(excludingId ? { id: { not: excludingId } } : {}),
  }, _sum: { hoursUsed: true } });
  if (Number(recorded._sum.hoursUsed || 0) + hours > 24 + 1e-9) throw Object.assign(new Error('Equipment usage exceeds 24 total hours for this asset on the UTC work date. Reject or correct overlapping logs first.'), { httpStatus: 409 });
}

async function generateUniqueFleetCode(
  prefix: "EQ" | "MWO" | "EQA" | "EQU" | "PC" | "IRR" | "FLG" | "INSP" | "ETS" | "PMP" | "MPI" | "FDP" | "MOV",
  model:
    | "equipment"
    | "equipmentMaintenance"
    | "equipmentAssignment"
    | "equipmentUsage"
    | "projectCost"
    | "invoiceReadyRecord"
    | "equipmentFuelLog"
    | "equipmentInspection"
    | "equipmentTimesheet"
    | "equipmentPmPlan"
    | "maintenancePartIssue"
    | "equipmentDepreciationRun"
    | "materialMovement",
  txClient?: any
): Promise<string> {
  const db = txClient || prisma;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = await generateCode(prefix, "fleet", undefined, db);
    const existing = await (db as any)[model].findUnique({
      where: { code: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  const year = accountingYear();
  const suffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `${prefix}-${year}-${Date.now().toString().slice(-5)}-${suffix}`;
}

// ==========================================
// 1. FLEET DIRECTORY & CONTROL TOWER
// ==========================================

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet list." });
  }
  const now = new Date();
  const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
  const [rawItems, total] = await Promise.all([
    prisma.equipment.findMany({
      include: {
        vendor: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paginationPrismaArgs(pagination),
    }),
    prisma.equipment.count(),
  ]);
  const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
  const enriched = items.map((eq) => {
    const gate = evaluateDispatchComplianceGate(eq, now, { requireExpiryDates: true });
    return {
      ...eq,
      complianceStatus: gate.status,
      complianceBlockingReasons: gate.blockingReasons,
      complianceWarnings: gate.warnings,
    };
  });
  res.json(maskEntity(enriched, role));
});

/**
 * Eligible Certified Equipment Operators (linked Manpower Workers with active status & cert posture)
 */
router.get("/operators", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet operators." });
  }
  try {
    const now = new Date();
    const workers = await prisma.worker.findMany({
      where: { status: { not: "TERMINATED" } },
      select: {
        id: true,
        code: true,
        full_name: true,
        trade: true,
        job_title: true,
        status: true,
        iqama_expiry:true,isSaudiNational:true,sponsorshipType:true,ajeerPermitNumber:true,
        certifications: {
          select: { certType: true, certNumber: true, expiryDate: true, status: true },
        },
      },
      orderBy: [{ full_name: "asc" }, { id: "asc" }],
      take: 300,
    });
    const workerIds = workers.map((w) => w.id);
    const activeAssignments = workerIds.length > 0
      ? await prisma.equipmentAssignment.findMany({
          where: { status: { in: ["ACTIVE", "Active"] }, operatorWorkerId: { in: workerIds } },
          select: {
            id: true,
            code: true,
            operatorWorkerId: true,
            equipment: { select: { code: true, name: true } },
          },
          take: 500,
        })
      : [];

    const busyMap = new Map<string, any>();
    for (const a of activeAssignments) {
      if (a.operatorWorkerId) busyMap.set(a.operatorWorkerId, a);
    }

    const criticalCertTypes = new Set(["DRIVING_LICENSE", "TRADE_TUV", "IQAMA"]);
    const operators = await Promise.all(workers.map(async (w) => {
      const gate=await dispatchEligibility(prisma,"fleet",{workerId:w.id},now,{operator:true,loadedWorker:w});
      const expiredCerts: string[] = [];
      for (const c of w.certifications || []) {
        if (!c.expiryDate) continue;
        const exp = new Date(c.expiryDate);
        if (!Number.isNaN(exp.getTime()) && exp.getTime() < now.getTime() && criticalCertTypes.has(String(c.certType).toUpperCase())) {
          expiredCerts.push(c.certType);
        }
      }
      const activeAsg = busyMap.get(w.id) || null;
      return {
        id: w.id,
        code: w.code,
        full_name: w.full_name,
        trade: w.trade,
        job_title: w.job_title,
        status: w.status,
        isAssigned: Boolean(activeAsg),
        activeEquipmentCode: activeAsg?.equipment?.code || null,
        activeEquipmentName: activeAsg?.equipment?.name || null,
        expiredCerts,
        eligible: !activeAsg && gate.status==="PASSED" && expiredCerts.length === 0,
        eligibleForDispatch: !activeAsg && gate.status==="PASSED" && expiredCerts.length === 0,
      };
    }));

    res.json(operators);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load fleet operators");
  }
});

/**
 * Digital Handover Inspections (PRE_DISPATCH, TRANSFER, DEMOBILIZATION)
 */
router.get("/inspections", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view equipment inspections." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = {};
    if (req.query.equipmentId) where.equipmentId = String(req.query.equipmentId);
    if (req.query.assignmentId) where.assignmentId = String(req.query.assignmentId);
    const [rawItems, total] = await Promise.all([
      prisma.equipmentInspection.findMany({
        where,
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true } },
          assignment: { select: { id: true, code: true, assignmentType: true, status: true } },
        },
        orderBy: [{ inspectionDate: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentInspection.count({ where }),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(items);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load equipment inspections");
  }
});

router.post("/inspections", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create") && !hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot record equipment inspections." });
  }
  try {
    const {
      equipmentId,
      assignmentId,
      inspectionType,
      inspectionDate,
      meterHours,
      fuelLevelPct,
      hydraulicsOk,
      safetyCertsOk,
      fireExtinguisherOk,
      lightsAlarmOk,
      passed,
      damagesNoted,
      clientSignedBy,
      notes,
    } = req.body;

    if (!equipmentId) {
      return res.status(400).json({ error: "equipmentId is required." });
    }
    const normType = String(inspectionType || "PRE_DISPATCH").trim().toUpperCase();
    if (!["PRE_DISPATCH", "TRANSFER", "DEMOBILIZATION"].includes(normType)) {
      return res.status(400).json({ error: "inspectionType must be PRE_DISPATCH, TRANSFER, or DEMOBILIZATION." });
    }
    const parsedMeter = meterHours !== undefined && meterHours !== "" ? parseFloat(meterHours) : 0;
    const parsedFuel = fuelLevelPct !== undefined && fuelLevelPct !== "" ? parseFloat(fuelLevelPct) : 100;
    if (Number.isNaN(parsedMeter) || parsedMeter < 0) {
      return res.status(400).json({ error: "meterHours must be a non-negative number." });
    }
    if (Number.isNaN(parsedFuel) || parsedFuel < 0 || parsedFuel > 100) {
      return res.status(400).json({ error: "fuelLevelPct must be between 0 and 100." });
    }

    const eq = await prisma.equipment.findUnique({ where: { id: String(equipmentId) } });
    if (!eq) return res.status(404).json({ error: "Equipment asset not found." });

    const code = await generateUniqueFleetCode("INSP", "equipmentInspection");
    const created = await withSerializableTransaction(async (tx) => {
      const insp = await tx.equipmentInspection.create({
        data: {
          code,
          equipmentId: eq.id,
          assignmentId: assignmentId ? String(assignmentId) : null,
          inspectionType: normType,
          inspectionDate: inspectionDate ? new Date(inspectionDate) : new Date(),
          meterHours: roundHalala(parsedMeter),
          fuelLevelPct: roundHalala(parsedFuel),
          hydraulicsOk: hydraulicsOk !== undefined ? Boolean(hydraulicsOk) : true,
          safetyCertsOk: safetyCertsOk !== undefined ? Boolean(safetyCertsOk) : true,
          fireExtinguisherOk: fireExtinguisherOk !== undefined ? Boolean(fireExtinguisherOk) : true,
          lightsAlarmOk: lightsAlarmOk !== undefined ? Boolean(lightsAlarmOk) : true,
          passed: passed !== undefined ? Boolean(passed) : true,
          damagesNoted: damagesNoted ? String(damagesNoted).trim() : null,
          inspectedBy: user?.name || user?.email || role,
          clientSignedBy: clientSignedBy ? String(clientSignedBy).trim() : null,
          notes: notes ? String(notes).trim() : null,
        },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true } },
          assignment: { select: { id: true, code: true, assignmentType: true, status: true } },
        },
      });

      if (parsedMeter > Number(eq.meterHours || 0)) {
        await tx.equipment.update({
          where: { id: eq.id },
          data: { meterHours: roundHalala(parsedMeter) },
        });
      }

      await logAudit(
        "CREATE",
        "EquipmentInspection",
        insp.id,
        `Recorded ${normType} inspection ${insp.code} for ${eq.code} (Meter: ${insp.meterHours}h, Fuel: ${insp.fuelLevelPct}%, Passed: ${insp.passed})`,
        user || role,
        tx
      );
      return insp;
    });

    res.status(201).json(created);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to record equipment inspection");
  }
});

router.get("/dashboard/action-items", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet action items." });
  }

  try {
    const maskFleet = shouldMask(role, "fleet_rates");
    const now = new Date();
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // 1. Assignments active longer than 30 days
    const longActiveAssignments = await prisma.equipmentAssignment.findMany({
      where: {
        status: "ACTIVE",
        startDate: { lte: thirtyDaysAgo },
      },
      include: {
        equipment: true,
        project: true,
        client: true,
      },
      orderBy: { startDate: "asc" },
    });

    const longRunningAssignments = longActiveAssignments.map((a) => {
      const start = new Date(a.startDate);
      const daysActive = Math.max(
        0,
        Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
      );
      return {
        id: a.id,
        code: a.code,
        equipmentId: a.equipmentId,
        equipmentName: a.equipment?.name || "Equipment",
        equipmentCode: a.equipment?.code || "",
        equipmentType: a.equipment?.type || "Machinery",
        assignmentType: a.assignmentType === "PROJECT" ? "Project" : "Rental",
        projectName: a.project?.title || null,
        clientName: a.client?.name || null,
        startDate: a.startDate ? a.startDate.toISOString().split("T")[0] : "",
        endDate: a.endDate ? a.endDate.toISOString().split("T")[0] : null,
        dailyRate: maskFleet ? "Restricted" : a.dailyRate,
        daysActive,
      };
    });

    // 2. Usage logs pending approval (DRAFT or SUBMITTED)
    const pendingUsages = await prisma.equipmentUsage.findMany({
      where: {
        status: { in: ["DRAFT", "SUBMITTED"] },
      },
      include: {
        equipment: {
          include: {
            assignments: {
              where: { status: "ACTIVE" },
              include: { project: true, client: true },
              take: 1,
              orderBy: { createdAt: "desc" },
            },
          },
        },
      },
      orderBy: { date: "desc" },
    });

    const pendingUsageLogs = pendingUsages.map((u) => {
      const activeAssig = u.equipment?.assignments?.[0];
      return {
        id: u.id,
        code: u.code,
        equipmentId: u.equipmentId,
        equipmentName: u.equipment?.name || "Equipment",
        equipmentCode: u.equipment?.code || "",
        date: u.date ? u.date.toISOString().split("T")[0] : "",
        hoursUsed: u.hoursUsed,
        cost: maskFleet ? "Restricted" : u.cost,
        status: u.status,
        operatorName: u.operatorName || null,
        assignmentType: u.projectId
          ? "Project"
          : activeAssig?.assignmentType === "RENTAL"
            ? "Rental"
            : "Project",
        targetName: activeAssig
          ? activeAssig.assignmentType === "PROJECT"
            ? activeAssig.project?.title || "Internal Project"
            : activeAssig.client?.name || "External Client Rental"
          : null,
      };
    });

    // 3. Equipment currently unavailable (MAINTENANCE, ASSIGNED, OUT_OF_SERVICE)
    const unavailableList = await prisma.equipment.findMany({
      where: {
        status: { not: "AVAILABLE" },
      },
      include: {
        assignments: {
          where: { status: "ACTIVE" },
          include: { project: true, client: true },
          take: 1,
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    const unavailableEquipment = unavailableList.map((eq) => {
      const activeAssig = eq.assignments?.[0];
      let daysActive = 0;
      if (activeAssig?.startDate) {
        daysActive = Math.max(
          0,
          Math.floor(
            (now.getTime() - new Date(activeAssig.startDate).getTime()) / (1000 * 60 * 60 * 24)
          )
        );
      }
      const uiStatus =
        eq.status === "MAINTENANCE"
          ? "Maintenance"
          : eq.status === "OUT_OF_SERVICE"
            ? "Out of Service"
            : "Assigned";
      return {
        id: eq.id,
        code: eq.code,
        name: eq.name,
        type: eq.type,
        category: normalizeEquipmentCategory(eq.type),
        status: uiStatus,
        dailyRate: maskFleet ? "Restricted" : eq.dailyRate,
        assignmentInfo: activeAssig
          ? {
              id: activeAssig.id,
              type: activeAssig.assignmentType === "PROJECT" ? "Project" : "Rental",
              target:
                activeAssig.assignmentType === "PROJECT"
                  ? activeAssig.project?.title || "Internal Project"
                  : activeAssig.client?.name || "Client Rental",
              startDate: activeAssig.startDate.toISOString().split("T")[0],
              daysActive,
            }
          : null,
      };
    });

    res.json({
      longRunningAssignments,
      pendingUsageLogs,
      unavailableEquipment,
    });
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to load fleet action items");
  }
});

// Compliance helpers are centralized in server/modules/fleet/fleet-compliance.service.ts

// ==========================================
// 2. LIVE ASSET P&L & UTILIZATION ANALYTICS
// ==========================================

router.get("/analytics", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet analytics." });
  }

  try {
    const range = parseBoundedDateRange(req.query, { maxDays: 366 });
    if (range.error) {
      return res.status(400).json({ error: range.error });
    }
    const maskFleet = shouldMask(role, "fleet_rates");
    const now = new Date();
    const pagination = parsePagination(req, { defaultLimit: 200, maxLimit: 1000 });

    const [rawEquipmentList, totalEquipment] = await Promise.all([
      prisma.equipment.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipment.count(),
    ]);
    const { items: equipmentList, nextCursor } = applyPaginationHeaders(
      res,
      rawEquipmentList,
      pagination.limit,
      totalEquipment
    );
    const equipmentIds = equipmentList.map((e) => e.id);

    const dateFilter =
      range.startDate || range.endDate
        ? {
            ...(range.startDate ? { gte: range.startDate } : {}),
            ...(range.endDate ? { lte: range.endDate } : {}),
          }
        : undefined;

    const [
      assignments,
      usageHoursByEq,
      usageRevenueByEq,
      maintDirectByEq,
      maintFallbackByEq,
      maintOpenByEq,
      fuelByEq,
    ] =
      equipmentIds.length > 0
        ? await Promise.all([
            prisma.equipmentAssignment.findMany({
              where: { equipmentId: { in: equipmentIds } },
              include: { project: true, client: true },
              orderBy: [{ startDate: "desc" }, { id: "desc" }],
              take: 5000,
            }),
            prisma.equipmentUsage.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                status: { not: "REJECTED" },
                ...(dateFilter ? { date: dateFilter } : {}),
              },
              _sum: { hoursUsed: true },
            }),
            prisma.equipmentUsage.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                status: { in: ["INVOICE_READY", "APPROVED", "INVOICED"] },
                ...(dateFilter ? { date: dateFilter } : {}),
              },
              _sum: { cost: true },
            }),
            prisma.equipmentMaintenance.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                status: { not: "CANCELLED" },
                totalCost: { gt: 0 },
                ...(dateFilter ? { scheduledDate: dateFilter } : {}),
              },
              _sum: { totalCost: true },
            }),
            prisma.equipmentMaintenance.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                status: { not: "CANCELLED" },
                totalCost: { lte: 0 },
                ...(dateFilter ? { scheduledDate: dateFilter } : {}),
              },
              _sum: { partsCost: true, laborCost: true },
            }),
            prisma.equipmentMaintenance.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] },
                ...(dateFilter ? { scheduledDate: dateFilter } : {}),
              },
              _count: { _all: true },
            }),
            prisma.equipmentFuelLog.groupBy({
              by: ["equipmentId"],
              where: {
                equipmentId: { in: equipmentIds },
                ...(dateFilter ? { logDate: dateFilter } : {}),
              },
              _sum: { totalCost: true, liters: true },
            }),
          ])
        : [[], [], [], [], [], [], []];

    const assignmentsByEq = new Map<string, typeof assignments>();
    for (const a of assignments) {
      const list = assignmentsByEq.get(a.equipmentId) || [];
      list.push(a);
      assignmentsByEq.set(a.equipmentId, list);
    }
    const hoursMap = new Map(usageHoursByEq.map((r) => [r.equipmentId, Number(r._sum.hoursUsed || 0)]));
    const revenueMap = new Map(usageRevenueByEq.map((r) => [r.equipmentId, Number(r._sum.cost || 0)]));
    const maintDirectMap = new Map(maintDirectByEq.map((r) => [r.equipmentId, Number(r._sum.totalCost || 0)]));
    const maintFallbackMap = new Map(
      maintFallbackByEq.map((r) => [
        r.equipmentId,
        Number(r._sum.partsCost || 0) + Number(r._sum.laborCost || 0),
      ])
    );
    const maintOpenMap = new Map(maintOpenByEq.map((r) => [r.equipmentId, r._count._all]));
    const fuelMap = new Map(
      fuelByEq.map((r) => [
        r.equipmentId,
        { spend: Number(r._sum.totalCost || 0), liters: Number(r._sum.liters || 0) },
      ])
    );

    const compliance = buildFleetComplianceAlerts(equipmentList, now);

    const categoryMap = new Map<
      string,
      {
        category: string;
        total: number;
        available: number;
        assigned: number;
        maintenance: number;
        outOfService: number;
        revenueEarned: number;
        maintenanceSpend: number;
        loggedHours: number;
      }
    >();

    let totalLoggedHours = 0;
    let totalRevenueEarned = 0;
    let totalMaintenanceSpend = 0;
    let totalFuelSpend = 0;
    let totalFuelLiters = 0;
    let availableCount = 0;
    let assignedCount = 0;
    let maintenanceCount = 0;
    let outOfServiceCount = 0;

    const assetProfitability = equipmentList.map((eq) => {
      const category = normalizeEquipmentCategory(eq.type);
      if (!categoryMap.has(category)) {
        categoryMap.set(category, {
          category,
          total: 0,
          available: 0,
          assigned: 0,
          maintenance: 0,
          outOfService: 0,
          revenueEarned: 0,
          maintenanceSpend: 0,
          loggedHours: 0,
        });
      }
      const cat = categoryMap.get(category)!;
      cat.total += 1;
      if (eq.status === "AVAILABLE") {
        availableCount += 1;
        cat.available += 1;
      } else if (eq.status === "ASSIGNED") {
        assignedCount += 1;
        cat.assigned += 1;
      } else if (eq.status === "MAINTENANCE") {
        maintenanceCount += 1;
        cat.maintenance += 1;
      } else {
        outOfServiceCount += 1;
        cat.outOfService += 1;
      }

      const eqAssignments = assignmentsByEq.get(eq.id) || [];
      const activeAssig = eqAssignments.find((a) => a.status === "ACTIVE");

      const loggedHours = roundHalala(hoursMap.get(eq.id) || 0);
      const usageRevenue = roundHalala(revenueMap.get(eq.id) || 0);

      // Compute active/historical assignment days (capped at 365 for rolling utilization %)
      let activeDays = 0;
      for (const a of eqAssignments) {
        const start = new Date(a.startDate);
        const end = a.endDate ? new Date(a.endDate) : now;
        const diffDays = Math.max(
          0,
          Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
        );
        activeDays += diffDays;
      }

      const maintenanceSpend = roundHalala(
        (maintDirectMap.get(eq.id) || 0) + (maintFallbackMap.get(eq.id) || 0)
      );

      const eqFuel = fuelMap.get(eq.id);
      const fuelSpend = roundHalala(eqFuel?.spend || 0);
      const fuelLiters = roundHalala(eqFuel?.liters || 0);

      const openWorkOrders = maintOpenMap.get(eq.id) || 0;

      // Utilization % blends active assignment status / days & logged hours against a 30-day (240h) operating baseline
      const hoursUtil = Math.min(100, Math.round((loggedHours / 240) * 100));
      const daysUtil = Math.min(100, Math.round((activeDays / 30) * 100));
      const utilizationPct =
        eq.status === "OUT_OF_SERVICE"
          ? 0
          : Math.max(hoursUtil, Math.min(100, daysUtil), eq.status === "ASSIGNED" ? 75 : 0);

      const totalOpCost = roundHalala(maintenanceSpend + fuelSpend);
      const netContribution = roundHalala(usageRevenue - totalOpCost);
      const capexEff = computeAssetCapexAndEfficiency({
        ownershipType: eq.ownershipType || "OWNED",
        purchaseCost: Number(eq.purchaseCost || 0),
        salvageValue: Number(eq.salvageValue || 0),
        usefulLifeMonths: Number(eq.usefulLifeMonths || 60),
        vendorDailyRate: Number(eq.vendorDailyRate || 0),
        activeDays,
        loggedHours,
        fuelLiters,
      });
      const trueTotalCost = roundHalala(totalOpCost + capexEff.depreciationCost + capexEff.hireInCost);
      const trueNetContribution = roundHalala(usageRevenue - trueTotalCost);
      const complianceGate = evaluateDispatchComplianceGate(eq, now, { requireExpiryDates: true });
      const roiPct =
        totalOpCost > 0
          ? Math.round((netContribution / totalOpCost) * 100)
          : usageRevenue > 0
            ? 100
            : 0;

      totalLoggedHours = roundHalala(totalLoggedHours + loggedHours);
      totalRevenueEarned = roundHalala(totalRevenueEarned + usageRevenue);
      totalMaintenanceSpend = roundHalala(totalMaintenanceSpend + maintenanceSpend);
      totalFuelSpend = roundHalala(totalFuelSpend + fuelSpend);
      totalFuelLiters = roundHalala(totalFuelLiters + fuelLiters);
      cat.revenueEarned = roundHalala(cat.revenueEarned + usageRevenue);
      cat.maintenanceSpend = roundHalala(cat.maintenanceSpend + maintenanceSpend);
      cat.loggedHours = roundHalala(cat.loggedHours + loggedHours);

      return {
        id: eq.id,
        code: eq.code,
        name: eq.name,
        type: eq.type,
        category,
        status: eq.status,
        plateNumber: eq.plateNumber || null,
        ownershipType: eq.ownershipType || "OWNED",
        meterHours: eq.meterHours || 0,
        dailyRate: maskFleet ? "Restricted" : eq.dailyRate,
        internalCostRate: maskFleet ? "Restricted" : Number(eq.internalCostRate || 0),
        vendorDailyRate: maskFleet ? "Restricted" : Number(eq.vendorDailyRate || 0),
        complianceStatus: complianceGate.status,
        loggedHours,
        activeDays,
        utilizationPct,
        revenueEarned: maskFleet ? "Restricted" : usageRevenue,
        maintenanceSpend: maskFleet ? "Restricted" : maintenanceSpend,
        fuelSpend: maskFleet ? "Restricted" : fuelSpend,
        fuelLiters,
        fuelBurnRateLph: capexEff.fuelBurnRateLph,
        depreciationCost: maskFleet ? "Restricted" : capexEff.depreciationCost,
        hireInCost: maskFleet ? "Restricted" : capexEff.hireInCost,
        netContribution: maskFleet ? "Restricted" : netContribution,
        trueNetContribution: maskFleet ? "Restricted" : trueNetContribution,
        roiPct: maskFleet ? null : roiPct,
        openWorkOrders,
        activeAssignmentType: activeAssig ? activeAssig.assignmentType : null,
        activeAssignmentTarget: activeAssig
          ? activeAssig.assignmentType === "PROJECT"
            ? activeAssig.project?.title || "Internal Project"
            : activeAssig.client?.name || "External Client Rental"
          : null,
      };
    });

    assetProfitability.sort((a, b) => {
      if (typeof a.netContribution === "number" && typeof b.netContribution === "number") {
        return b.netContribution - a.netContribution;
      }
      return b.utilizationPct - a.utilizationPct;
    });

    const totalAssets = equipmentList.length;
    const operableAssets = Math.max(1, totalAssets - outOfServiceCount);
    const utilizationRatePct =
      totalAssets > 0 ? Math.round((assignedCount / operableAssets) * 100) : 0;
    const totalFleetOpCost = roundHalala(totalMaintenanceSpend + totalFuelSpend);
    const netFleetContribution = roundHalala(totalRevenueEarned - totalFleetOpCost);
    const fleetRoiPct =
      totalFleetOpCost > 0
        ? Math.round((netFleetContribution / totalFleetOpCost) * 100)
        : totalRevenueEarned > 0
          ? 100
          : 0;

    const categoryBreakdown = Array.from(categoryMap.values()).map((c) => ({
      category: c.category,
      total: c.total,
      available: c.available,
      assigned: c.assigned,
      maintenance: c.maintenance,
      outOfService: c.outOfService,
      loggedHours: c.loggedHours,
      utilizationPct: c.total > 0 ? Math.round((c.assigned / c.total) * 100) : 0,
      revenueEarned: maskFleet ? "Restricted" : c.revenueEarned,
      maintenanceSpend: maskFleet ? "Restricted" : c.maintenanceSpend,
    }));

    res.json({
      summary: {
        totalAssets,
        availableCount,
        assignedCount,
        maintenanceCount,
        outOfServiceCount,
        utilizationRatePct,
        totalLoggedHours,
        totalRevenueEarned: maskFleet ? "Restricted" : totalRevenueEarned,
        totalMaintenanceSpend: maskFleet ? "Restricted" : totalMaintenanceSpend,
        totalFuelSpend: maskFleet ? "Restricted" : totalFuelSpend,
        totalFuelLiters,
        netFleetContribution: maskFleet ? "Restricted" : netFleetContribution,
        fleetRoiPct: maskFleet ? null : fleetRoiPct,
        complianceAlertsCount: compliance.summary.expiredCount + compliance.summary.expiringSoonCount,
      },
      complianceSummary: compliance.summary,
      categoryBreakdown,
      assetProfitability,
      nextCursor,
    });
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to compute fleet analytics");
  }
});

// ==========================================
// 2B. KSA FLEET COMPLIANCE ALERTS (Istimara / Fahas / TUV / Insurance)
// ==========================================

router.get("/compliance", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet compliance." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 200, maxLimit: 1000 });
    const [rawEquipmentList, total] = await Promise.all([
      prisma.equipment.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipment.count(),
    ]);
    const { items: equipmentList, nextCursor } = applyPaginationHeaders(
      res,
      rawEquipmentList,
      pagination.limit,
      total
    );
    res.json({ ...buildFleetComplianceAlerts(equipmentList, new Date()), nextCursor });
  } catch (e: any) {
    if(e?.httpStatus)return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code}));
    sendServerError(res, req, e, "Failed to compute fleet KSA compliance alerts");
  }
});

// ==========================================
// 2C. FLEET FUEL LOGS & EFFICIENCY TRACKING (Auto-Posts ProjectCost)
// ==========================================

router.get("/fuel-logs", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet fuel logs." });
  }
  try {
    const maskFleet = shouldMask(role, "fleet_rates");
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = {};
    if (req.query.equipmentId) where.equipmentId = String(req.query.equipmentId);
    if (req.query.projectId) where.projectId = String(req.query.projectId);

    const [rawLogs, total] = await Promise.all([
      prisma.equipmentFuelLog.findMany({
        where,
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
        orderBy: [{ logDate: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentFuelLog.count({ where }),
    ]);
    const { items: logs } = applyPaginationHeaders(res, rawLogs, pagination.limit, total);

    const sanitized = logs.map((l) => ({
      ...l,
      unitPrice: maskFleet ? "Restricted" : l.unitPrice,
      totalCost: maskFleet ? "Restricted" : l.totalCost,
    }));
    res.json(sanitized);
  } catch (e: any) {
    if(e?.httpStatus)return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code}));
    sendServerError(res, req, e, "Failed to load fleet fuel logs");
  }
});

router.post("/fuel-logs", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create") && !hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot log fleet fuel consumption." });
  }
  try {
    const {
      equipmentId,
      assignmentId,
      projectId,
      operatorWorkerId,
      sourceType,
      warehouseId,
      materialId,
      logDate,
      liters,
      unitPrice,
      meterReading,
      operatorName,
      stationRef,
      notes,
    } = req.body;
    const parsedLiters = parseFloat(liters);
    const parsedPrice = unitPrice !== undefined && unitPrice !== "" ? parseFloat(unitPrice) : 0;

    if (!equipmentId || Number.isNaN(parsedLiters) || parsedLiters <= 0) {
      return res.status(400).json({ error: "equipmentId and positive liters are required." });
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ error: "unitPrice must be a non-negative number." });
    }

    const eq = await prisma.equipment.findUnique({
      where: { id: String(equipmentId) },
      include: {
        assignments: {
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { operator: { select: { id: true, full_name: true } } },
        },
      },
    });
    if (!eq) return res.status(404).json({ error: "Equipment asset not found." });

    const activeAssig = eq.assignments[0] || null;
    const resolvedAssignmentId = assignmentId ? String(assignmentId) : activeAssig?.id || null;
    let resolvedProjectId: string | null = null;
    if (projectId) {
      const prj = await prisma.project.findUnique({ where: { id: String(projectId) }, select: { id: true } });
      if (!prj) return res.status(404).json({ error: "Linked project not found." });
      resolvedProjectId = prj.id;
    } else if (activeAssig?.assignmentType === "PROJECT" && activeAssig.projectId) {
      resolvedProjectId = activeAssig.projectId;
    }

    const resolvedOperatorWorkerId = operatorWorkerId
      ? String(operatorWorkerId)
      : activeAssig?.operatorWorkerId || null;
    const resolvedOperatorName = operatorName
      ? String(operatorName).trim()
      : activeAssig?.operator?.full_name || null;
    const normalizedSourceType =
      sourceType && ["EXTERNAL_STATION", "YARD_STOCK"].includes(String(sourceType).trim().toUpperCase())
        ? String(sourceType).trim().toUpperCase()
        : "EXTERNAL_STATION";

    const isMasked = shouldMask(role, "fleet_rates");
    const parsedMeter = meterReading !== undefined && meterReading !== "" && meterReading !== null ? parseFloat(meterReading) : null;
    const dateVal = logDate ? new Date(logDate) : new Date();
    if (Number.isNaN(dateVal.getTime())) {
      return res.status(400).json({ error: "Invalid logDate provided." });
    }

    const code = await generateUniqueFleetCode("FLG", "equipmentFuelLog");
    const movCode =
      normalizedSourceType === "YARD_STOCK" && warehouseId && materialId
        ? await generateUniqueFleetCode("MOV", "materialMovement")
        : null;
    const actorTag = formatAuditUser(user || role);

    const created = await withSerializableTransaction(async (tx) => {
      let effectivePrice = isMasked ? 0 : roundHalala(parsedPrice);
      let totalCost = roundHalala(parsedLiters * effectivePrice);
      let resolvedWarehouseId: string | null = warehouseId ? String(warehouseId) : null;
      let resolvedMaterialId: string | null = materialId ? String(materialId) : null;

      // Wave F4: Atomic Yard Tank / Diesel Inventory Deduction
      if (normalizedSourceType === "YARD_STOCK" && resolvedWarehouseId && resolvedMaterialId && movCode) {
        const consumed = await consumeWarehouseMaterialAtomic(tx, {
          materialId: resolvedMaterialId,
          warehouseId: resolvedWarehouseId,
          quantity: parsedLiters,
          movementCode: movCode,
          movementType: "FUEL_ISSUE",
          reference: code,
          notes: notes ? String(notes).trim() : `Yard fuel refill for ${eq.code} (${code})`,
          createdBy: actorTag,
        });
        if (effectivePrice <= 0 && consumed.wacUnitCost > 0) {
          effectivePrice = consumed.wacUnitCost;
          totalCost = consumed.totalCost;
        }
      }

      const fuelLog = await projectOperation(tx, "equipmentFuelLog", "create", {
        data: {
          code,
          equipmentId: eq.id,
          assignmentId: resolvedAssignmentId,
          projectId: resolvedProjectId,
          operatorWorkerId: resolvedOperatorWorkerId,
          sourceType: normalizedSourceType,
          warehouseId: resolvedWarehouseId,
          materialId: resolvedMaterialId,
          logDate: dateVal,
          liters: roundHalala(parsedLiters),
          unitPrice: effectivePrice,
          totalCost,
          meterReading: parsedMeter !== null && !Number.isNaN(parsedMeter) ? roundHalala(parsedMeter) : null,
          operatorName: resolvedOperatorName,
          stationRef: stationRef ? String(stationRef).trim() : null,
          notes: notes ? String(notes).trim() : null,
          status: "PENDING",
          submittedById: user?.id || null,
        },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
      });

      // 5a: Fuel logs are created as PENDING; GL & ProjectCost are posted ONLY on independent approval
      await logAudit(
        "CREATE",
        "EquipmentFuelLog",
        fuelLog.id,
        `Submitted PENDING ${fuelLog.liters}L fuel log (${fuelLog.code}, ${normalizedSourceType}) for ${eq.code} ${eq.name} (SAR ${totalCost.toFixed(2)})`,
        user || role,
        tx
      );

      return { ...fuelLog, journalEntryId: null };
    });

    res.status(201).json({
      ...created,
      unitPrice: isMasked ? "Restricted" : created.unitPrice,
      totalCost: isMasked ? "Restricted" : created.totalCost,
    });
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to log fleet fuel consumption");
  }
});

// 5a: Approve PENDING fuel log by a different user -> posts GL & ProjectCost atomically
router.post("/fuel-logs/:id/approve", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied: Fleet or Finance approval authority required." });
  }
  try {
    const result = await withSerializableTransaction(async (tx) => {
      const fuelLog = await tx.equipmentFuelLog.findUnique({
        where: { id: req.params.id },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
      });
      if (!fuelLog) {
        throw Object.assign(new Error("Fuel log not found."), { httpStatus: 404 });
      }
      if (fuelLog.status !== "PENDING") {
        throw Object.assign(new Error(`Fuel log ${fuelLog.code} is not PENDING (current: ${fuelLog.status}).`), { httpStatus: 409, code: "FUEL_LOG_NOT_PENDING" });
      }
      const maker = fuelLog.submittedById || (await tx.auditLog.findFirst({
        where:{entity:"EquipmentFuelLog",entityId:fuelLog.id,action:{in:["CREATE","create"]}},orderBy:{createdAt:"asc"}
      }))?.actorId;
      if (!maker || !user?.id || maker === user.id) {
        throw Object.assign(new Error("Segregation of Duties: a different approver must approve this fuel log."), { httpStatus: 403, code: "FUEL_LOG_SELF_APPROVAL_DENIED" });
      }

      let postedJvId: string | null = null;
      if (fuelLog.totalCost > 0) {
        const jv = await postFleetFuelGl(tx, {
          fuelLogId: fuelLog.id,
          fuelLogCode: fuelLog.code,
          equipmentCode: fuelLog.equipment.code,
          sourceType: fuelLog.sourceType,
          liters: fuelLog.liters,
          amount: fuelLog.totalCost,
          entryDate: fuelLog.logDate,
          actor: user || role,
        });
        if (jv) postedJvId = jv.id;
      }

      let projectCostPosted = false;
      if (fuelLog.projectId && fuelLog.totalCost > 0) {
        const sourceKey = `FLEET-FUEL-${fuelLog.id}`;
        const existingCost = await tx.projectCost.findFirst({ where: { sourceKey } });
        if (!existingCost) {
          const pcCode = await generateCode("PC", "projects", undefined, tx);
          await projectOperation(tx, "projectCost", "create", {
            data: {
              code: pcCode,
              projectId: fuelLog.projectId,
              category: "Fuel",
              description: `Fleet Fuel Refill ${fuelLog.code} — ${fuelLog.equipment.code} ${fuelLog.equipment.name} (${fuelLog.liters} L)`,
              quantity: fuelLog.liters,
              unit: "L",
              unitCost: fuelLog.unitPrice,
              estimatedCost: fuelLog.totalCost,
              actualCost: fuelLog.totalCost,
              supplier: fuelLog.stationRef || (fuelLog.sourceType === "YARD_STOCK" ? "Yard Fuel Tank" : "Fleet Fuel Station"),
              reference: fuelLog.code,
              sourceModule: "FLEET",
              sourceKey,
              notes: fuelLog.notes || null,
            },
          });
          projectCostPosted = true;
        }
        await recalculateCosts(tx, fuelLog.projectId);
      }

      if (fuelLog.meterReading != null) await tx.equipment.updateMany({
        where:{id:fuelLog.equipmentId,meterHours:{lt:fuelLog.meterReading}}, data:{meterHours:fuelLog.meterReading}
      });
      const approved = await tx.equipmentFuelLog.update({
        where: { id: fuelLog.id },
        data: {
          status: "APPROVED",
          journalEntryId: postedJvId,
          approvedById: user?.id || null,
          approvedAt: new Date(),
        },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
      });

      await logAudit(
        "APPROVE",
        "EquipmentFuelLog",
        approved.id,
        `Approved ${approved.liters}L fuel log (${approved.code}) for ${approved.equipment.code} (SAR ${approved.totalCost.toFixed(2)})`,
        user || role,
        tx
      );
      return { ...approved, projectCostPosted };
    });

    res.json(result);
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to approve fuel log");
  }
});

router.post(["/fuel-logs/:id/reverse","/fuel-logs/:id/reject"], async (req, res) => {
  const rejecting = req.path.endsWith("/reject");
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot reverse fleet fuel logs." });
  }
  try {
    const actorTag = formatAuditUser(user || role);
    const result = await withSerializableTransaction(async (tx) => {
      const existing = await tx.equipmentFuelLog.findUnique({
        where: { id: req.params.id },
        include: {
          equipment: { select: { id: true, code: true, name: true } },
        },
      });
      if (!existing) {
        throw Object.assign(new Error("Fuel log not found."), { httpStatus: 404, code: "NOT_FOUND" });
      }
      if (rejecting && !hasPermission(role,"fleet","approve"))
        throw Object.assign(new Error("Fleet approval required."),{httpStatus:403});
      if (existing.status !== (rejecting ? "PENDING" : "APPROVED") ||
          (rejecting ? !!existing.journalEntryId : existing.totalCost > 0 && !existing.journalEntryId))
        throw Object.assign(new Error("Invalid fuel log state."),{httpStatus:409});
      if (String(existing.notes || "").includes("[REVERSED]")) {
        throw Object.assign(new Error(`Fuel log ${existing.code} has already been reversed.`), {
          httpStatus: 409,
          code: "FUEL_LOG_ALREADY_REVERSED",
        });
      }

      const reversalJv =
        !rejecting && existing.totalCost > 0
          ? await reverseFleetFuelGl(tx, {
              fuelLogId: existing.id,
              fuelLogCode: existing.code,
              equipmentCode: existing.equipment?.code || existing.equipmentId,
              sourceType: existing.sourceType,
              liters: existing.liters,
              amount: existing.totalCost,
              entryDate: new Date(),
              actor: user || role,
            })
          : null;

      if (existing.sourceType === "YARD_STOCK" && existing.warehouseId && existing.materialId && existing.liters > 0) {
        await tx.warehouseStock.updateMany({
          where: { warehouseId: existing.warehouseId, materialId: existing.materialId },
          data: { quantity: { increment: existing.liters } },
        });
        await tx.material.updateMany({
          where: { id: existing.materialId },
          data: { quantity: { increment: existing.liters } },
        });
        await tx.materialMovement.create({
          data: {
            code: await generateUniqueFleetCode("MOV", "materialMovement"),
            materialId: existing.materialId,
            warehouseId: existing.warehouseId,
            type: "RETURN",
            quantity: existing.liters,
            unitCost: existing.unitPrice || 0,
            reference: `${existing.code}-REV`,
            notes: `Reversed yard fuel issue ${existing.code}`,
            createdBy: actorTag,
          },
        });
      }

      await projectOperation(tx, "projectCost", "deleteMany", {
        where: { sourceKey: `FLEET-FUEL-${existing.id}` },
      });
      if (existing.projectId) {
        await recalculateCosts(tx, existing.projectId);
      }

      const reverseMarker = `[${rejecting ? "REJECTED" : "REVERSED"}: ${existing.liters}L / SAR ${Number(existing.totalCost || 0).toFixed(2)}]`;
      const updated = await projectOperation(tx, "equipmentFuelLog", "update", {
        where: { id: existing.id },
        data: {
          status: rejecting ? "REJECTED" : "REVERSED",
          liters: 0,
          totalCost: 0,
          notes: existing.notes ? `${reverseMarker} ${existing.notes}` : reverseMarker,
        },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
      });

      await logAudit(
        rejecting ? "REJECT" : "REVERSE",
        "EquipmentFuelLog",
        existing.id,
        `${rejecting ? "Rejected" : "Reversed"} fuel log ${existing.code} (${existing.liters}L, SAR ${Number(existing.totalCost || 0).toFixed(2)})${reversalJv ? ` and posted ${reversalJv.code}` : ""}`,
        user || role,
        tx
      );

      return { fuelLog: updated, reversalJournalEntry: reversalJv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to update fuel log");
  }
});

router.delete("/fuel-logs/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot delete fleet fuel logs." });
  }
  try {
    const existing = await prisma.equipmentFuelLog.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Fuel log not found." });
    if (existing.status !== "PENDING" || existing.journalEntryId || existing.sourceType === "YARD_STOCK") {
      return res.status(409).json({
        error: "Cannot hard-delete a fuel log with posted General Ledger entries or yard stock deductions. Post a reversing journal entry instead.",
        code: "FUEL_LOG_GL_LOCKED",
      });
    }

    await withSerializableTransaction(async tx=>{
      await projectOperation(tx,'equipmentFuelLog','delete',{where:{id:existing.id,status:'PENDING',journalEntryId:null}});
      await projectOperation(tx,'projectCost','deleteMany',{where:{sourceKey:`FLEET-FUEL-${existing.id}`}});
      if(existing.projectId)await recalculateCosts(tx,existing.projectId);
      await logAudit('DELETE','EquipmentFuelLog',existing.id,`Deleted fleet fuel log ${existing.code} and reconciled project totals.`,user||role,tx);
    });


    res.json({ message: "Fuel log deleted successfully" });
  } catch (e: any) {
    if(e?.httpStatus)return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code}));
    sendServerError(res, req, e, "Failed to delete fuel log");
  }
});

// ==========================================
// 3. CREATE EQUIPMENT ASSET
// ==========================================

router.post("/", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied: Role cannot add fleet equipment." });
  }
  try {
    const name = String(req.body.name || "").trim();
    const type = String(req.body.type || "").trim();
    if (!name || !type) {
      return res.status(400).json({ error: "Equipment name and type are required." });
    }

    const parsedRate =
      req.body.dailyRate !== undefined && req.body.dailyRate !== ""
        ? parseFloat(req.body.dailyRate)
        : 0;
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      return res.status(400).json({ error: "dailyRate must be a valid non-negative number." });
    }

    const normalizedStatus = req.body.status
      ? String(req.body.status).trim().toUpperCase()
      : "AVAILABLE";
    if (!["AVAILABLE", "ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(normalizedStatus)) {
      return res.status(400).json({ error: `Invalid equipment status: ${req.body.status}` });
    }

    const requestedCode = String(req.body.code || "").trim();
    let code = requestedCode;
    if (code) {
      const dup = await prisma.equipment.findUnique({ where: { code }, select: { id: true } });
      if (dup) {
        return res.status(409).json({ error: `Equipment code '${code}' already exists.` });
      }
    } else {
      code = await generateUniqueFleetCode("EQ", "equipment");
    }

    const rawOwnership = req.body.ownershipType ? String(req.body.ownershipType).trim().toUpperCase() : "OWNED";
    const ownershipType = ["OWNED", "RENTED_IN"].includes(rawOwnership) ? rawOwnership : "OWNED";
    const parsedMeterHours =
      req.body.meterHours !== undefined && req.body.meterHours !== "" && req.body.meterHours !== null
        ? parseFloat(req.body.meterHours)
        : 0;
    const isMasked = shouldMask(role, "fleet_rates");
    const parseNonNeg = (val: unknown, fallback = 0) => {
      if (isMasked || val === undefined || val === "" || val === null || val === "Restricted") return fallback;
      const n = parseFloat(String(val));
      return Number.isFinite(n) && n >= 0 ? roundHalala(n) : fallback;
    };
    const parsedShiftHours =
      req.body.standardShiftHours !== undefined && req.body.standardShiftHours !== ""
        ? parseFloat(req.body.standardShiftHours)
        : 8;
    const parsedUsefulLife =
      req.body.usefulLifeMonths !== undefined && req.body.usefulLifeMonths !== ""
        ? parseInt(String(req.body.usefulLifeMonths), 10)
        : 60;

    let resolvedVendorId: string | null = null;
    if (req.body.vendorId) {
      const v = await prisma.client.findUnique({ where: { id: String(req.body.vendorId) }, select: { id: true } });
      if (!v) return res.status(404).json({ error: "Hire-in supplier vendor not found." });
      resolvedVendorId = v.id;
    }

    const eq = await prisma.equipment.create({
      data: {
        code,
        name,
        type,
        dailyRate: isMasked ? 0 : roundHalala(parsedRate),
        internalCostRate: parseNonNeg(req.body.internalCostRate, 0),
        overtimeHourlyRate: parseNonNeg(req.body.overtimeHourlyRate, 0),
        standbyDailyRate: parseNonNeg(req.body.standbyDailyRate, 0),
        standardShiftHours: Number.isFinite(parsedShiftHours) && parsedShiftHours > 0 && parsedShiftHours <= 24 ? parsedShiftHours : 8,
        status: normalizedStatus,
        plateNumber: req.body.plateNumber ? String(req.body.plateNumber).trim() : null,
        chassisVin: req.body.chassisVin ? String(req.body.chassisVin).trim() : null,
        ownershipType,
        vendorId: resolvedVendorId,
        vendorDailyRate: parseNonNeg(req.body.vendorDailyRate, 0),
        acquisitionDate: parseOptionalComplianceDate(req.body.acquisitionDate) ?? null,
        purchaseCost: parseNonNeg(req.body.purchaseCost, 0),
        salvageValue: parseNonNeg(req.body.salvageValue, 0),
        usefulLifeMonths: Number.isFinite(parsedUsefulLife) && parsedUsefulLife > 0 ? parsedUsefulLife : 60,
        currentLocation: req.body.currentLocation ? String(req.body.currentLocation).trim() : null,
        meterHours: !Number.isNaN(parsedMeterHours) && parsedMeterHours >= 0 ? roundHalala(parsedMeterHours) : 0,
        istimaraExpiry: parseOptionalComplianceDate(req.body.istimaraExpiry) ?? null,
        fahasExpiry: parseOptionalComplianceDate(req.body.fahasExpiry) ?? null,
        tuvCertExpiry: parseOptionalComplianceDate(req.body.tuvCertExpiry) ?? null,
        insuranceExpiry: parseOptionalComplianceDate(req.body.insuranceExpiry) ?? null,
      },
      include: { vendor: { select: { id: true, code: true, name: true } } },
    });

    await logAudit(
      "CREATE",
      "Equipment",
      eq.id,
      `Registered heavy equipment ${eq.name} (${eq.code} / ${eq.type})`,
      user || role
    );

    res.status(201).json(maskEntity(eq, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to add fleet equipment");
  }
});

// ==========================================
// 4. FLEET USAGE & BILLING / PROJECT COSTING
// ==========================================

router.get("/usage", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view equipment usage." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.equipmentUsage.findMany({
        include: {
          equipment: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
          assignment: { select: { id: true, code: true, assignmentType: true } },
        },
        orderBy: [{ date: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentUsage.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);

    const projectIds = Array.from(new Set(items.map((u) => u.projectId).filter(Boolean) as string[]));
    const equipmentIds = Array.from(new Set(items.map((u) => u.equipmentId).filter(Boolean)));
    const [projects, assignments] = await Promise.all([
      projectIds.length > 0
        ? prisma.project.findMany({
            where: { id: { in: projectIds } },
            select: { id: true, code: true, title: true },
          })
        : Promise.resolve([]),
      equipmentIds.length > 0
        ? prisma.equipmentAssignment.findMany({
            where: { equipmentId: { in: equipmentIds } },
            include: { project: true, client: true },
            orderBy: [{ startDate: "desc" }, { id: "desc" }],
            take: 2000,
          })
        : Promise.resolve([]),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const assignmentById = new Map(assignments.map((a) => [a.id, a]));

    const enriched = items.map((u) => {
      const proj = u.projectId ? projectMap.get(u.projectId) : null;
      const usageTime = new Date(u.date).getTime();
      const matchedAssig =
        (u.assignmentId ? assignmentById.get(u.assignmentId) : null) ||
        assignments.find(
          (a) =>
            a.equipmentId === u.equipmentId &&
            (u.projectId ? a.projectId === u.projectId : a.assignmentType === "RENTAL") &&
            new Date(a.startDate).getTime() <= usageTime + 86400000 &&
            (!a.endDate || new Date(a.endDate).getTime() >= usageTime - 86400000)
        ) ||
        assignments.find((a) => a.equipmentId === u.equipmentId && a.status === "ACTIVE") ||
        assignments.find((a) => a.equipmentId === u.equipmentId);

      const assignmentType = u.projectId
        ? "PROJECT"
        : matchedAssig?.assignmentType === "RENTAL"
          ? "RENTAL"
          : "PROJECT";

      return {
        ...u,
        assignmentCode: u.assignment?.code || matchedAssig?.code || null,
        assignmentType,
        operatorName: u.operatorName || u.operator?.full_name || null,
        projectName: proj?.title || matchedAssig?.project?.title || null,
        clientId: assignmentType === "RENTAL" ? matchedAssig?.clientId || null : null,
        clientName: assignmentType === "RENTAL" ? matchedAssig?.client?.name || null : null,
      };
    });

    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to load equipment usage");
  }
});

router.post("/usage", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied: Role cannot log equipment usage." });
  }
  try {
    const eq = await prisma.equipment.findUnique({ where: { id: req.body.equipmentId } });
    if (!eq) return res.status(404).json({ error: "Equipment asset not found" });

    const parseStrictNonNeg = (val: unknown, defaultZero = true): number => {
      if (val === undefined || val === null || val === "") return defaultZero ? 0 : NaN;
      if (typeof val === "boolean") return NaN;
      const n = fleetNumber(val);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };

    const hours = parseStrictNonNeg(req.body.hoursUsed, false);
    const overtimeHours = parseStrictNonNeg(req.body.overtimeHours, true);
    const standbyHours = parseStrictNonNeg(req.body.standbyHours, true);
    const breakdownHours = parseStrictNonNeg(req.body.breakdownHours, true);

    if (
      Number.isNaN(hours) ||
      Number.isNaN(overtimeHours) ||
      Number.isNaN(standbyHours) ||
      Number.isNaN(breakdownHours)
    ) {
      return res.status(400).json({ error: "Shift hours (hoursUsed, overtimeHours, standbyHours, breakdownHours) must be valid non-negative numbers." });
    }
    const combinedHours = roundHalala(hours + overtimeHours + standbyHours + breakdownHours);
    if (combinedHours <= 0 || combinedHours > 24) {
      return res.status(400).json({ error: "Total shift hours (working + overtime + standby + breakdown) must be between 0 and 24." });
    }

    const usageDate = req.body.date ? new Date(req.body.date) : new Date();
    if (Number.isNaN(usageDate.getTime())) {
      return res.status(400).json({ error: "Invalid usage date." });
    }

    const assignmentQuery = {
      where: {
        equipmentId: eq.id,
        ...(req.body.assignmentId ? {id: String(req.body.assignmentId)} : {}),
        status: {in: ["ACTIVE", "RETURNED", "TRANSFERRED"]},
        startDate: {lte: usageDate},
        OR: [{endDate:null}, {endDate:{gte:new Date(usageDate.getTime() - 86399999)}}],
      },
      take: 2,
    };
    const candidates = await prisma.equipmentAssignment.findMany(assignmentQuery);
    if (candidates.length > 1) return res.status(409).json({error:"Select the assignment for this usage date."});
    if (req.body.assignmentId && !candidates.length)
      return res.status(400).json({error:"Assignment must belong to this asset and cover the usage date."});
    const resolvedAssignment = candidates[0] ?? null;

    const dispatch = resolvedAssignment
      ? await prisma.projectEquipmentDispatch.findUnique({ where: { assignmentId: resolvedAssignment.id } })
      : null;
    if (
      dispatch &&
      resolvedAssignment &&
      (usageDate < resolvedAssignment.startDate ||
        (resolvedAssignment.endDate && usageDate.getTime() > resolvedAssignment.endDate.getTime() + 86399999))
    ) {
      return res.status(400).json({ error: "Usage date is outside the dispatched request period." });
    }

    const isMasked = shouldMask(role, "fleet_rates");
    let explicitHourlyRate: number | null = null;
    if (!isMasked && req.body.rate !== undefined && req.body.rate !== "" && req.body.rate !== "Restricted") {
      const parsedRate = parseStrictNonNeg(req.body.rate, false);
      if (Number.isNaN(parsedRate) || parsedRate < 0) {
        return res.status(400).json({ error: "Hourly rate must be a valid non-negative number." });
      }
      explicitHourlyRate = parsedRate;
    }

    const requestedStatus = String(req.body.status || "SUBMITTED").trim().toUpperCase();
    const canApprove =
      hasPermission(role, "fleet", "approve") || hasPermission(role, "finance", "approve");
    if (!["DRAFT", "SUBMITTED"].includes(requestedStatus)) {
      return res.status(403).json({
        error: "New equipment usage logs must start in DRAFT or SUBMITTED status.",
      });
    }

    if (resolvedAssignment?.assignmentType === "PROJECT" && req.body.projectId && req.body.projectId !== resolvedAssignment.projectId) {
      return res.status(400).json({ error: "Usage project must match the active equipment assignment." });
    }
    if (
      dispatch &&
      resolvedAssignment &&
      explicitHourlyRate !== null &&
      Math.abs(explicitHourlyRate - Number(resolvedAssignment.dailyRate) / 8) > 0.000001
    ) {
      return res.status(409).json({ error: "Usage must use the daily rate accepted at requisition dispatch (8-hour conversion)." });
    }
    const resolvedProjectId =
      req.body.projectId ||
      (resolvedAssignment?.assignmentType === "PROJECT" ? resolvedAssignment.projectId : null) ||
      null;
    const isInternalProject = Boolean(resolvedProjectId);

    const billingDailyRate =
      resolvedAssignment && Number(resolvedAssignment.dailyRate) > 0
        ? Number(resolvedAssignment.dailyRate)
        : Number(eq.dailyRate || 0);
    const internalCostDailyRate =
      resolvedAssignment && Number(resolvedAssignment.internalCostRate) > 0
        ? Number(resolvedAssignment.internalCostRate)
        : Number(eq.internalCostRate || 0);
    const overtimeHourlyRate =
      resolvedAssignment && Number(resolvedAssignment.overtimeHourlyRate) > 0
        ? Number(resolvedAssignment.overtimeHourlyRate)
        : Number(eq.overtimeHourlyRate || 0);
    const standbyDailyRate =
      resolvedAssignment && Number(resolvedAssignment.standbyDailyRate) > 0
        ? Number(resolvedAssignment.standbyDailyRate)
        : Number(eq.standbyDailyRate || 0);

    const pricingSnapshot = { standardShiftHours:Number(eq.standardShiftHours || 8),
      billingDailyRate, internalCostDailyRate, overtimeHourlyRate, standbyDailyRate, explicitHourlyRate };
    const pricing = computeShiftFinancials(
      {
        workingHours: hours,
        overtimeHours,
        standbyHours,
        breakdownHours,
        ...pricingSnapshot,
      },
      isInternalProject
    );

    if (
      !Number.isFinite(pricing.canonicalCost) ||
      !Number.isSafeInteger(Math.round(pricing.canonicalCost * 100)) ||
      !Number.isFinite(pricing.billableAmount) ||
      !Number.isSafeInteger(Math.round(pricing.billableAmount * 100))
    ) {
      return res.status(400).json({ error: "Usage cost is outside the supported currency range." });
    }

    const parsedMeterStart =
      req.body.meterStart !== undefined && req.body.meterStart !== "" && req.body.meterStart !== null
        ? parseStrictNonNeg(req.body.meterStart, false)
        : null;
    const parsedMeterEnd =
      req.body.meterEnd !== undefined && req.body.meterEnd !== "" && req.body.meterEnd !== null
        ? parseStrictNonNeg(req.body.meterEnd, false)
        : null;
    if (
      (parsedMeterStart !== null && Number.isNaN(parsedMeterStart)) ||
      (parsedMeterEnd !== null && Number.isNaN(parsedMeterEnd))
    ) {
      return res.status(400).json({ error: "meterStart and meterEnd must be valid non-negative numbers." });
    }

    const resolvedOperatorWorkerId =
      req.body.operatorWorkerId || resolvedAssignment?.operatorWorkerId || null;
    let resolvedOperatorName = req.body.operatorName ? String(req.body.operatorName).trim() : null;
    if (resolvedOperatorWorkerId && !resolvedOperatorName) {
      const opWorker = await prisma.worker.findUnique({
        where: { id: String(resolvedOperatorWorkerId) },
        select: { full_name: true },
      });
      if (opWorker) resolvedOperatorName = opWorker.full_name;
    }

    const usage = await withSerializableTransaction(async (tx) => {
      // All logs for an asset/day share this lock, not only a per-log approval lock.
      await tx.equipment.update({ where: { id: eq.id }, data: { updatedAt: new Date() } });
      const current = await tx.equipmentAssignment.findMany(assignmentQuery);
      if (current.length !== candidates.length || current[0]?.id !== resolvedAssignment?.id ||
          current[0]?.updatedAt?.getTime() !== resolvedAssignment?.updatedAt?.getTime()) {
        throw Object.assign(new Error("Equipment assignment changed; refresh before recording usage."), { httpStatus: 409 });
      }

      const { nextEquipmentMeterHours } = await validateUsageCapacityAndMeter(tx, {
        equipmentId: eq.id,
        equipmentCode: eq.code,
        currentMeterHours: Number(eq.meterHours || 0),
        date: usageDate,
        workingHours: hours,
        overtimeHours,
        standbyHours,
        breakdownHours,
        meterStart: parsedMeterStart,
        meterEnd: parsedMeterEnd,
      });

      const code = await generateUniqueFleetCode("EQU", "equipmentUsage", tx);
      const created = await projectOperation(tx, "equipmentUsage", "create", {
        data: {
          code,
          equipmentId: eq.id,
          assignmentId: resolvedAssignment?.id || null,
          projectId: resolvedProjectId,
          operatorWorkerId: resolvedOperatorWorkerId ? String(resolvedOperatorWorkerId) : null,
          date: usageDate,
          hoursUsed: hours,
          overtimeHours,
          standbyHours,
          breakdownHours,
          meterStart: parsedMeterStart !== null ? roundHalala(parsedMeterStart) : null,
          meterEnd: parsedMeterEnd !== null ? roundHalala(parsedMeterEnd) : null,
          submittedById:user.id, pricingSnapshot:JSON.stringify(pricingSnapshot),
          cost: pricing.canonicalCost,
          internalCostAmount: pricing.internalCostAmount,
          billableAmount: pricing.billableAmount,
          status: requestedStatus,
          operatorName: resolvedOperatorName,
        },
        include: {
          equipment: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
        },
      });

      if (nextEquipmentMeterHours !== null) {
        await tx.equipment.update({
          where: { id: eq.id },
          data: { meterHours: nextEquipmentMeterHours },
        });
      }

      await logAudit(
        "CREATE",
        "EquipmentUsage",
        created.id,
        `Logged ${hours}h work / ${overtimeHours}h OT / ${standbyHours}h standby / ${breakdownHours}h breakdown (${created.code}) for ${eq.name} (${eq.code}) on ${format(usageDate, "yyyy-MM-dd")}`,
        user || role,
        tx
      );
      return created;
    });

    res.status(201).json(maskEntity(usage, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendRouteError(res, req, e, e?.httpStatus, "Failed to log equipment usage", () => ({ error: e.httpStatus ? e.message : "Failed to log equipment usage" }));
  }
});

router.put("/usage/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (
    !hasPermission(role, "fleet", "edit") &&
    !hasPermission(role, "fleet", "approve") &&
    !hasPermission(role, "projects", "edit") &&
    !hasPermission(role, "finance", "approve")
  ) {
    return res.status(403).json({ error: "Access denied: Role cannot modify equipment usage logs." });
  }
  try {
    const usageBefore = await prisma.equipmentUsage.findUnique({
      where: { id: req.params.id },
      include: { equipment: true },
    });
    if (!usageBefore) return res.status(404).json({ error: "Usage record not found" });

    if (usageBefore.timesheetId) {
      return res.status(409).json({
        error: `Usage log ${usageBefore.code} is already consolidated into a Plant Timesheet. Approve or reject the consolidated timesheet instead.`,
        code: "USAGE_LOCKED_BY_TIMESHEET",
      });
    }

    const nextStatus = req.body.status
      ? String(req.body.status).trim().toUpperCase()
      : usageBefore.status;
    if (req.body.status && !["DRAFT", "SUBMITTED", "REJECTED", "APPROVED", "INVOICE_READY", "INVOICED"].includes(nextStatus)) {
      return res.status(400).json({ error: "Invalid equipment usage status." });
    }
    if (nextStatus === "INVOICED" && !["APPROVED", "INVOICE_READY", "INVOICED"].includes(usageBefore.status)) {
      return res.status(400).json({ error: "Usage must be approved before invoicing." });
    }

    if (req.body.status && !checkTransition("EquipmentUsage", usageBefore.status, nextStatus)) {
      return res.status(400).json({
        error: `Cannot transition equipment usage ${usageBefore.code} from '${usageBefore.status}' to '${nextStatus}'.`,
      });
    }

    // Strict Segregation of Duties: Approval or Rejection requires fleet.approve or finance.approve
    const approving = ["APPROVED","INVOICE_READY"].includes(nextStatus) && !["APPROVED","INVOICE_READY","INVOICED"].includes(usageBefore.status);
    if (approving && usageBefore.status === "REJECTED") return res.status(409).json({error:"Resubmit rejected usage before approval."});
    if (approving) {
      if (usageBefore.submittedById && usageBefore.submittedById === user.id) {
        return res.status(403).json({ error: "A different reviewer must approve usage.", code: "USAGE_SELF_APPROVAL_DENIED" });
      }
      if (!usageBefore.submittedById) {
        const lastEditor = await prisma.auditLog.findFirst({
          where: {
            entity: "EquipmentUsage",
            entityId: usageBefore.id,
            action: { in: ["CREATE", "UPDATE", "create", "update"] },
          },
          orderBy: { createdAt: "desc" },
          select: { actorId: true, details: true },
        });
        if (
          lastEditor &&
          ((lastEditor.actorId && user?.id && lastEditor.actorId === user.id) ||
            (lastEditor.details && isSameActor(lastEditor.details, user, role)))
        ) {
          return res.status(403).json({ error: "A different reviewer must approve usage.", code: "USAGE_SELF_APPROVAL_DENIED" });
        }
      }
    }
    const isApprovalOrRejection = ["INVOICE_READY", "INVOICED", "APPROVED", "REJECTED"].includes(
      nextStatus
    );
    if (isApprovalOrRejection && nextStatus !== usageBefore.status) {
      if (
        !hasPermission(role, "fleet", "approve") &&
        !hasPermission(role, "finance", "approve")
      ) {
        return res.status(403).json({
          error:
            "Access denied: Only Fleet Manager, Finance Manager, or Executive roles may approve or reject usage logs.",
        });
      }
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const nextHours =
      req.body.hoursUsed !== undefined ? fleetNumber(req.body.hoursUsed) : usageBefore.hoursUsed;
    const nextOvertime =
      req.body.overtimeHours !== undefined ? fleetNumber(req.body.overtimeHours) : Number(usageBefore.overtimeHours || 0);
    const nextStandby =
      req.body.standbyHours !== undefined ? fleetNumber(req.body.standbyHours) : Number(usageBefore.standbyHours || 0);
    const nextBreakdown =
      req.body.breakdownHours !== undefined ? fleetNumber(req.body.breakdownHours) : Number(usageBefore.breakdownHours || 0);

    if (
      !Number.isFinite(nextHours) ||
      nextHours < 0 ||
      nextHours > 24 ||
      !Number.isFinite(nextOvertime) ||
      nextOvertime < 0 ||
      !Number.isFinite(nextStandby) ||
      nextStandby < 0 ||
      !Number.isFinite(nextBreakdown) ||
      nextBreakdown < 0
    ) {
      return res.status(400).json({ error: "Shift hours must be valid non-negative numbers." });
    }
    const nextCombinedHours = roundHalala(nextHours + nextOvertime + nextStandby + nextBreakdown);
    if (nextCombinedHours <= 0 || nextCombinedHours > 24) {
      return res.status(400).json({ error: "Total shift hours must be greater than 0 and at most 24." });
    }

    let nextCost = usageBefore.cost;
    if (
      !isMasked &&
      req.body.cost !== undefined &&
      req.body.cost !== "" &&
      req.body.cost !== "Restricted"
    ) {
      const parsedCost = fleetNumber(req.body.cost);
      if (!Number.isFinite(parsedCost) || parsedCost < 0) {
        return res.status(400).json({ error: "cost must be a non-negative number." });
      }
      nextCost = roundHalala(parsedCost);
    } else if (req.body.hoursUsed !== undefined && usageBefore.hoursUsed > 0) {
      const impliedRate = usageBefore.cost / usageBefore.hoursUsed;
      nextCost = roundHalala(nextHours * impliedRate);
    }

    if (!Number.isFinite(nextCost) || !Number.isSafeInteger(Math.round(nextCost * 100))) {
      return res.status(400).json({ error: "Usage cost is outside the supported currency range." });
    }
    if (
      ["APPROVED", "INVOICE_READY", "INVOICED"].includes(usageBefore.status) &&
      (nextHours !== usageBefore.hoursUsed ||
        nextOvertime !== Number(usageBefore.overtimeHours || 0) ||
        nextStandby !== Number(usageBefore.standbyHours || 0) ||
        nextBreakdown !== Number(usageBefore.breakdownHours || 0) ||
        nextCost !== usageBefore.cost)
    ) {
      return res.status(409).json({
        error: "Approved usage amounts are immutable; use an authorized correction/reversal workflow.",
      });
    }

    const sourceAssignment = usageBefore.assignmentId
      ? await prisma.equipmentAssignment.findUnique({
          where: { id: usageBefore.assignmentId },
          include: { requisitionDispatch: { include: { requisition: true } } },
        })
      : await prisma.equipmentAssignment.findFirst({
          where: {
            equipmentId: usageBefore.equipmentId,
            projectId: usageBefore.projectId,
            assignmentType: "PROJECT",
            startDate: { lte: usageBefore.date },
            OR: [{ endDate: null }, { endDate: { gte: usageBefore.date } }],
          },
          include: { requisitionDispatch: { include: { requisition: true } } },
          orderBy: { createdAt: "desc" },
        });
    const hoursChanged = nextHours!==usageBefore.hoursUsed || nextOvertime!==usageBefore.overtimeHours ||
      nextStandby!==usageBefore.standbyHours || nextBreakdown!==usageBefore.breakdownHours;
    if (approving && hoursChanged) return res.status(409).json({error:"Save revised hours before independent approval."});
    if (hoursChanged && !usageBefore.pricingSnapshot)
      return res.status(409).json({error:"Missing historical rates. Re-enter usage against a verified assignment."});
    const repriced = hoursChanged ? computeShiftFinancials({
      ...JSON.parse(usageBefore.pricingSnapshot!), workingHours:nextHours, overtimeHours:nextOvertime,
      standbyHours:nextStandby, breakdownHours:nextBreakdown,
    },Boolean(usageBefore.projectId)) : null;
    const expectedCost = repriced?.canonicalCost ?? usageBefore.cost;
    if (!isMasked && req.body.cost != null && req.body.cost !== "" && req.body.cost !== "Restricted" && nextCost!==expectedCost)
      return res.status(409).json({error:"Cost is calculated from the approved shift rates."});
    nextCost = expectedCost;
    if (![nextCost,repriced?.billableAmount ?? 0,repriced?.internalCostAmount ?? 0].every(v=>Number.isSafeInteger(Math.round(v*100))))
      return res.status(400).json({error:"Invalid usage calculation."});
    if (
      sourceAssignment?.requisitionDispatch &&
      Math.abs(nextCost - roundHalala((nextHours * sourceAssignment.dailyRate) / 8)) > 0.001
    ) {
      return res.status(409).json({
        error: "Cost must match the requisition dispatch rate and usage hours.",
      });
    }

    const approvalSettings = await getSystemSettings();
    const approvalVatRate = Number(approvalSettings.vatRate ?? 0.15);

    const result = await withSerializableTransaction(async (tx) => {
      await tx.equipment.update({ where: { id: usageBefore.equipmentId }, data: { updatedAt: new Date() } });
      if (/^postgres(?:ql)?:/.test(process.env.DATABASE_URL || "")) {
        await tx.$executeRaw`SELECT id FROM "EquipmentUsage" WHERE id = ${usageBefore.id} FOR UPDATE`;
      }
      const fresh = await tx.equipmentUsage.findUniqueOrThrow({ where: { id: usageBefore.id } });
      if (
        fresh.updatedAt.getTime() !== usageBefore.updatedAt.getTime() ||
        fresh.status !== usageBefore.status ||
        fresh.hoursUsed !== usageBefore.hoursUsed ||
        fresh.cost !== usageBefore.cost
      ) {
        throw Object.assign(new Error("Usage changed concurrently; refresh before approval."), { httpStatus: 409 });
      }
      if (nextStatus !== "REJECTED") {
        await validateUsageCapacityAndMeter(tx, {
          equipmentId: usageBefore.equipmentId,
          equipmentCode: usageBefore.equipment.code,
          currentMeterHours: Number(usageBefore.equipment.meterHours || 0),
          date: usageBefore.date,
          workingHours: nextHours,
          overtimeHours: nextOvertime,
          standbyHours: nextStandby,
          breakdownHours: nextBreakdown,
          excludeUsageId: usageBefore.id,
        });
      }

      const usage = await projectOperation(tx, "equipmentUsage", "update", {
        where: { id: req.params.id },
        data: {
          status: nextStatus,
          hoursUsed: nextHours,
          overtimeHours: nextOvertime,
          standbyHours: nextStandby,
          breakdownHours: nextBreakdown,
          cost: nextCost,
          ...(repriced ? {internalCostAmount:repriced.internalCostAmount,billableAmount:repriced.billableAmount}:{}),
          ...(hoursChanged || (nextStatus==="SUBMITTED" && nextStatus!==usageBefore.status) ? {submittedById:user.id}:{}),
          operatorName:
            req.body.operatorName !== undefined ? req.body.operatorName : undefined,
        },
        include: {
          equipment: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
        },
      });

      // On Approval (DRAFT/SUBMITTED/REJECTED -> INVOICE_READY or APPROVED):
      // 1. Idempotently post ProjectCost for internal Project assignments
      // 2. Idempotently create InvoiceReadyRecord for BOTH Contracted Projects AND External Client Rentals
      const newlyApproved =
        ["INVOICE_READY", "APPROVED"].includes(nextStatus) &&
        !["INVOICE_READY", "APPROVED", "INVOICED"].includes(usageBefore.status);

      let projectCostPosted = false;
      let invoiceReadyCreated = false;

      if (newlyApproved) {
        await AccountingAutomationService.assertAccountingPeriodOpen(new Date(usageBefore.date), tx);
        const deterministicSourceKey = `FLEET-USAGE-${usage.id}`;
        const vatRate = approvalVatRate;

        // A. Internal Project Cost Posting + Project Contract Billing
        if (usageBefore.projectId) {
          const existingCost = await tx.projectCost.findFirst({
            where: { sourceKey: deterministicSourceKey },
          });
          if (!existingCost) {
            const pcCode = await generateUniqueFleetCode("PC", "projectCost", tx);
            const postedCost = roundHalala(
              Number((usage as any).internalCostAmount || 0) > 0
                ? Number((usage as any).internalCostAmount)
                : usage.cost
            );
            const unitCost =
              usage.hoursUsed > 0 ? roundHalala(postedCost / usage.hoursUsed) : postedCost;
            await projectOperation(tx, "projectCost", "create", {
              data: {
                code: pcCode,
                projectId: usageBefore.projectId,
                stageId: sourceAssignment?.requisitionDispatch?.requisition.stageId || null,
                category: "Equipment",
                description: `Fleet Plant Usage: ${usageBefore.equipment.name} (${usageBefore.equipment.code}) — ${usage.hoursUsed} hrs on ${format(new Date(usageBefore.date), "yyyy-MM-dd")}`,
                quantity: usage.hoursUsed,
                unit: "hr",
                unitCost,
                estimatedCost: 0,
                actualCost: postedCost,
                supplier: "Internal Fleet Division",
                reference: usage.code,
                sourceModule: "FLEET",
                sourceKey: deterministicSourceKey,
                notes: usage.operatorName ? `Operator: ${usage.operatorName}` : null,
              },
            });
            projectCostPosted = true;
          }

          const existingIrr = await tx.invoiceReadyRecord.findFirst({
            where: { source_key: deterministicSourceKey },
          });
          if (!existingIrr) {
            const project = await tx.project.findUnique({
              where: { id: usageBefore.projectId },
              include: { contract: true },
            });
            const suppressTmBilling =
              project && ["LUMP_SUM_IPC", "UNIT_RATE_BOQ", "COST_PLUS"].includes(String((project as any).billingModel || "").toUpperCase());
            const resolvedClientId = project?.clientId || project?.contract?.clientId || null;
            const resolvedContractId = project?.contractId || sourceAssignment?.contractId || null;
            if (project && resolvedClientId && !suppressTmBilling) {
              const billingAmount = roundHalala(
                Number((usage as any).billableAmount || 0) > 0
                  ? Number((usage as any).billableAmount)
                  : usage.cost
              );
              if (billingAmount > 0) {
                const irrCode = await generateUniqueFleetCode("IRR", "invoiceReadyRecord", tx);
                const vatAmount = roundHalala(billingAmount * vatRate);
                const totalAmount = roundHalala(billingAmount + vatAmount);

                await tx.invoiceReadyRecord.create({
                  data: {
                    code: irrCode,
                    sourceModule: "equipment",
                    sourceType: "fleet_usage",
                    source_module: "EQUIPMENT",
                    source_type: "FLEET_USAGE",
                    source_key: deterministicSourceKey,
                    clientId: resolvedClientId,
                    client_id: resolvedClientId,
                    contractId: resolvedContractId,
                    contract_id: resolvedContractId,
                    projectId: project.id,
                    project_id: project.id,
                    description: `Fleet Project Plant: ${usageBefore.equipment.name} (${usageBefore.equipment.type}) — ${usage.hoursUsed} hrs on ${format(new Date(usageBefore.date), "yyyy-MM-dd")}`,
                    amount: billingAmount,
                    billing_amount: billingAmount,
                    total_billable_amount: billingAmount,
                    total_billing: billingAmount,
                    vatAmount,
                    totalAmount,
                    status: "PENDING",
                    createdBy: "SYSTEM",
                  },
                });
                invoiceReadyCreated = true;
              }
            }
          }
        } else if ((usageBefore.equipment as any)?.isInternalYardUse === true) {
          // 5c: Equipment flagged for internal/yard use may be approved with no project or rental assignment
        } else {
          // B. External Commercial Client Rental Billing (projectId is null -> resolve active/overlapping RENTAL assignment)
          const existingIrr = await tx.invoiceReadyRecord.findFirst({
            where: { source_key: deterministicSourceKey },
          });
          if (!existingIrr) {
            const usageDateVal = new Date(usageBefore.date);
            const rentals = await tx.equipmentAssignment.findMany({
              where:{equipmentId:usageBefore.equipmentId,assignmentType:"RENTAL",clientId:{not:null},
                ...(usageBefore.assignmentId ? {id:usageBefore.assignmentId}:{}),
                status:{in:["ACTIVE","RETURNED","TRANSFERRED"]},startDate:{lte:usageDateVal},
                OR:[{endDate:null},{endDate:{gte:new Date(usageDateVal.getTime() - 86399999)}}]},
              include:{client:true},take:2,
            });
            if (rentals.length !== 1) throw Object.assign(new Error("Select one rental covering the usage date before billing."),{httpStatus:409});
            const rentalAssignment=rentals[0];
            if (rentalAssignment && rentalAssignment.clientId) {
              const billingAmount = roundHalala(
                Number((usage as any).billableAmount || 0) > 0
                  ? Number((usage as any).billableAmount)
                  : usage.cost
              );
              if (billingAmount > 0) {
                const irrCode = await generateUniqueFleetCode("IRR", "invoiceReadyRecord", tx);
                const vatAmount = roundHalala(billingAmount * vatRate);
                const totalAmount = roundHalala(billingAmount + vatAmount);

                await tx.invoiceReadyRecord.create({
                  data: {
                    code: irrCode,
                    sourceModule: "equipment",
                    sourceType: "fleet_rental",
                    source_module: "EQUIPMENT",
                    source_type: "FLEET_RENTAL",
                    source_key: deterministicSourceKey,
                    clientId: rentalAssignment.clientId,
                    client_id: rentalAssignment.clientId,
                    contractId: rentalAssignment.contractId || null,
                    contract_id: rentalAssignment.contractId || null,
                    projectId: null,
                    project_id: null,
                    description: `Fleet Commercial Rental (${rentalAssignment.code}): ${usageBefore.equipment.name} (${usageBefore.equipment.type}) — ${usage.hoursUsed} hrs on ${format(new Date(usageBefore.date), "yyyy-MM-dd")}`,
                    amount: billingAmount,
                    billing_amount: billingAmount,
                    total_billable_amount: billingAmount,
                    total_billing: billingAmount,
                    vatAmount,
                    totalAmount,
                    status: "PENDING",
                    createdBy: "SYSTEM",
                  },
                });
                invoiceReadyCreated = true;
              }
            }
          }
        }
      }

      await logAudit(
        "UPDATE",
        "EquipmentUsage",
        usage.id,
        `Updated fleet usage ${usage.code} status to ${usage.status} for ${usageBefore.equipment.name}${projectCostPosted ? " (ProjectCost posted)" : ""}${invoiceReadyCreated ? " (InvoiceReady created)" : ""}`,
        user || role,
        tx
      );

      if (projectCostPosted && usageBefore.projectId) {
        await recalculateCosts(tx, usageBefore.projectId);
      }
      return { ...usage, projectCostPosted, invoiceReadyCreated };
    });
    res.json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendRouteError(res, req, e, e?.httpStatus, "Failed to update fleet usage", () => ({ error: e.httpStatus ? e.message : "Failed to update fleet usage" }));
  }
});

// ==========================================
// 5. MOBILIZATION & RENTAL ASSIGNMENTS
// ==========================================

router.get("/assignments", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied." });
  }
  const items = await prisma.equipmentAssignment.findMany({
    include: {
      equipment: true,
      project: true,
      client: true,
      contract: { select: { id: true, code: true, title: true } },
      operator: { select: { id: true, code: true, full_name: true, trade: true } },
      inspections: { orderBy: { inspectionDate: "desc" }, take: 3 },
    },
    orderBy: { createdAt: "desc" },
  });
  const formatted = items.map((a) => ({
    ...a,
    contractId: a.contractId || a.project?.contractId || null,
    operatorName: a.operator?.full_name || null,
  }));
  res.json(maskEntity(formatted, role));
});

router.post("/assignments", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied." });
  }
  try {
    const {
      equipmentId,
      assignmentType,
      projectId,
      clientId,
      contractId,
      operatorWorkerId,
      hireMode,
      billingBasis,
      startDate,
      endDate,
      dailyRate,
      internalCostRate,
      overtimeHourlyRate,
      standbyDailyRate,
      mobFee,
      demobFee,
      status,
      overrideCompliance,
      complianceOverrideReason,
      inspection,
    } = req.body;

    if (!equipmentId) {
      return res.status(400).json({ error: "equipmentId is required." });
    }

    const normalizedType = String(assignmentType || "PROJECT").trim().toUpperCase();
    if (!["PROJECT", "RENTAL"].includes(normalizedType)) {
      return res.status(400).json({ error: "assignmentType must be PROJECT or RENTAL." });
    }

    const parsedStart = startDate ? new Date(startDate) : new Date();
    if (Number.isNaN(parsedStart.getTime())) {
      return res.status(400).json({ error: "Invalid startDate." });
    }
    const parsedEnd = endDate ? new Date(endDate) : null;
    if (parsedEnd && Number.isNaN(parsedEnd.getTime())) {
      return res.status(400).json({ error: "Invalid endDate." });
    }
    if (parsedEnd && parsedEnd < parsedStart) {
      return res.status(400).json({ error: "endDate cannot be earlier than startDate." });
    }

    // Check equipment existence & availability FIRST so double-booking always reports EQUIPMENT_UNAVAILABLE
    const eqPrecheck = await prisma.equipment.findUnique({ where: { id: equipmentId } });
    if (!eqPrecheck) {
      return res.status(404).json({ error: "Equipment not found." });
    }
    if (["ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(eqPrecheck.status)) {
      return res.status(400).json({
        error: `Equipment ${eqPrecheck.code} (${eqPrecheck.name}) is currently ${eqPrecheck.status} and cannot be double-booked.`,
        code: "EQUIPMENT_UNAVAILABLE",
      });
    }

    let resolvedContractId: string | null = contractId ? String(contractId) : null;
    if (normalizedType === "PROJECT") {
      if (!projectId) {
        return res.status(400).json({ error: "A valid target Project is required for PROJECT mobilization." });
      }
      const projExists = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, contractId: true },
      });
      if (!projExists) {
        return res.status(404).json({ error: "Target Project not found." });
      }
      if (!resolvedContractId && projExists.contractId) {
        resolvedContractId = projExists.contractId;
      }
    } else {
      if (!clientId) {
        return res.status(400).json({ error: "A valid Client is required for external RENTAL assignments." });
      }
      const clientExists = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
      if (!clientExists) {
        return res.status(404).json({ error: "Target Client not found." });
      }
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const parseRateField = (val: unknown): number | null => {
      if (isMasked || val === undefined || val === "" || val === null || val === "Restricted") return null;
      const n = parseFloat(String(val));
      if (Number.isNaN(n) || n < 0) {
        throw Object.assign(new Error("Rate and fee values must be valid non-negative numbers."), { statusCode: 400 });
      }
      return roundHalala(n);
    };

    const parsedRate = parseRateField(dailyRate);
    const parsedInternalCostRate = parseRateField(internalCostRate);
    const parsedOtRate = parseRateField(overtimeHourlyRate);
    const parsedStandbyRate = parseRateField(standbyDailyRate);
    const parsedMobFee = parseRateField(mobFee) ?? 0;
    const parsedDemobFee = parseRateField(demobFee) ?? 0;

    const normalizedHireMode = ["WITH_OPERATOR", "DRY_HIRE"].includes(String(hireMode || "WITH_OPERATOR").toUpperCase())
      ? String(hireMode || "WITH_OPERATOR").toUpperCase()
      : "WITH_OPERATOR";
    const normalizedBillingBasis = ["HOURLY", "DAILY", "MONTHLY"].includes(String(billingBasis || "DAILY").toUpperCase())
      ? String(billingBasis || "DAILY").toUpperCase()
      : "DAILY";

    const code = await generateUniqueFleetCode("EQA", "equipmentAssignment");
    const inspCode = inspection ? await generateUniqueFleetCode("INSP", "equipmentInspection") : null;

    const item = await prisma.$transaction(async (tx) => {
      const eq = await tx.equipment.findUnique({ where: { id: equipmentId } });
      if (!eq) {
        throw Object.assign(new Error("Equipment not found."), { statusCode: 404 });
      }
      if (["ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(eq.status)) {
        throw Object.assign(
          new Error(`Equipment ${eq.code} (${eq.name}) is currently ${eq.status} and cannot be double-booked.`),
          { statusCode: 400, code: "EQUIPMENT_UNAVAILABLE" }
        );
      }

      const activeCount = await tx.equipmentAssignment.count({
        where: { equipmentId, status: { in: ["ACTIVE", "Active"] } },
      });
      if (activeCount > 0) {
        throw Object.assign(
          new Error(`Equipment ${eq.code} (${eq.name}) already has an ACTIVE assignment.`),
          { statusCode: 400, code: "EQUIPMENT_UNAVAILABLE" }
        );
      }

      // Wave F3: KSA Pre-Dispatch Compliance Gate
      const through=parsedEnd??parsedStart;
      const reason=overrideCompliance!==false ? complianceOverrideReason : undefined;
      const gate=await dispatchEligibility(tx,"fleet",{equipment:eq},through,{actor:user,reason,code:"COMPLIANCE_EXPIRED"});
      let overridden=gate.overridden;
      if (operatorWorkerId) {
        const operator=await dispatchEligibility(tx,"fleet",{workerId:String(operatorWorkerId)},through,
          {actor:user,reason,operator:true,code:"OPERATOR_CERT_EXPIRED"});
        await validateOperatorEligibility(tx,String(operatorWorkerId),{now:through,allowExpiredOverride:operator.overridden});
        overridden ||= operator.overridden;
      }
      const recordedOverrideReason=overridden ? String(reason).trim()+" (Approved by "+user.id+")" : null;

      const effectiveRate = parsedRate !== null ? parsedRate : eq.dailyRate;
      const effectiveInternalRate =
        parsedInternalCostRate !== null ? parsedInternalCostRate : Number(eq.internalCostRate || 0);
      const effectiveOtRate =
        parsedOtRate !== null ? parsedOtRate : Number(eq.overtimeHourlyRate || 0);
      const effectiveStandbyRate =
        parsedStandbyRate !== null ? parsedStandbyRate : Number(eq.standbyDailyRate || 0);
      const normalizedStatus = String(status || "ACTIVE").trim().toUpperCase();

      const created = await projectOperation(tx,'equipmentAssignment','create',{
        data: {
          code,
          equipmentId,
          assignmentType: normalizedType,
          projectId: normalizedType === "PROJECT" ? projectId : null,
          clientId: normalizedType === "RENTAL" ? clientId : null,
          contractId: resolvedContractId,
          operatorWorkerId: operatorWorkerId ? String(operatorWorkerId) : null,
          hireMode: normalizedHireMode,
          billingBasis: normalizedBillingBasis,
          startDate: parsedStart,
          endDate: parsedEnd,
          dailyRate: effectiveRate,
          internalCostRate: effectiveInternalRate,
          overtimeHourlyRate: effectiveOtRate,
          standbyDailyRate: effectiveStandbyRate,
          mobFee: parsedMobFee,
          demobFee: parsedDemobFee,
          complianceOverrideReason: recordedOverrideReason,
          status: normalizedStatus,
        },
        include: {
          equipment: true,
          project: true,
          client: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
        },
      });

      if (normalizedStatus === "ACTIVE") {
        const claimed = await tx.equipment.updateMany({
          where: { id: equipmentId, status: eq.status },
          data: { status: "ASSIGNED" },
        });
        if (claimed.count !== 1) {
          throw Object.assign(new Error("Equipment was allocated concurrently."), { statusCode: 409 });
        }
      }

      // Optional inline Digital Pre-Dispatch Inspection
      if (inspection && inspCode) {
        const inspMeter =
          inspection.meterHours !== undefined && inspection.meterHours !== ""
            ? roundHalala(Math.max(0, Number(inspection.meterHours) || 0))
            : Number(eq.meterHours || 0);
        const inspFuel =
          inspection.fuelLevelPct !== undefined && inspection.fuelLevelPct !== ""
            ? Math.min(100, Math.max(0, Number(inspection.fuelLevelPct) || 100))
            : 100;
        await tx.equipmentInspection.create({
          data: {
            code: inspCode,
            equipmentId: eq.id,
            assignmentId: created.id,
            inspectionType: "PRE_DISPATCH",
            inspectionDate: parsedStart,
            meterHours: inspMeter,
            fuelLevelPct: inspFuel,
            hydraulicsOk: inspection.hydraulicsOk !== undefined ? Boolean(inspection.hydraulicsOk) : true,
            safetyCertsOk: inspection.safetyCertsOk !== undefined ? Boolean(inspection.safetyCertsOk) : true,
            fireExtinguisherOk: inspection.fireExtinguisherOk !== undefined ? Boolean(inspection.fireExtinguisherOk) : true,
            lightsAlarmOk: inspection.lightsAlarmOk !== undefined ? Boolean(inspection.lightsAlarmOk) : true,
            passed: inspection.passed !== undefined ? Boolean(inspection.passed) : true,
            damagesNoted: inspection.damagesNoted ? String(inspection.damagesNoted).trim() : null,
            inspectedBy: user?.name || user?.email || role,
            clientSignedBy: inspection.clientSignedBy ? String(inspection.clientSignedBy).trim() : null,
            notes: inspection.notes ? String(inspection.notes).trim() : null,
          },
        });
        if (inspMeter > Number(eq.meterHours || 0)) {
          await tx.equipment.update({ where: { id: eq.id }, data: { meterHours: inspMeter } });
        }
      }

      return created;
    });

    await logAudit(
      "CREATE",
      "EquipmentAssignment",
      item.id,
      `Dispatched ${item.equipment.name} (${item.equipment.code}) as ${item.assignmentType} (${item.code})${item.operator ? ` with operator ${item.operator.full_name}` : ""}${item.complianceOverrideReason ? ` [COMPLIANCE OVERRIDE: ${item.complianceOverrideReason}]` : ""}`,
      user || role
    );

    const responseItem = {
      ...item,
      contractId: item.contractId || item.project?.contractId || req.body.contractId || null,
      operatorName: item.operator?.full_name || null,
    };

    res.status(201).json(maskEntity(responseItem, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({
        error: e.message,
        code: e.code,
        ...(e.blockingReasons ? { blockingReasons: e.blockingReasons } : {}),
        ...(e.details ? { details: e.details } : {}),
      }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to create assignment");
  }
});

/**
 * Atomic Site-to-Site Transfer (Wave F3):
 * Closes current ACTIVE assignment as TRANSFERRED and opens a linked ACTIVE assignment
 * on the destination Project or Rental Client without losing asset custody.
 */
router.post("/assignments/:id/transfer", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit") && !hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied: Role cannot transfer fleet assignments." });
  }
  try {
    const {
      targetAssignmentType,
      assignmentType,
      targetProjectId,
      projectId,
      targetClientId,
      clientId,
      transferDate,
      dailyRate,
      internalCostRate,
      operatorWorkerId,
      meterHours,
      fuelLevelPct,
      inspection,
      notes,
    } = req.body;

    const resolvedTargetType = targetAssignmentType || assignmentType || "PROJECT";
    const resolvedTargetProjectId = targetProjectId || projectId;
    const resolvedTargetClientId = targetClientId || clientId;
    const resolvedMeterHours = meterHours !== undefined ? meterHours : inspection?.meterHours;
    const resolvedFuelLevelPct = fuelLevelPct !== undefined ? fuelLevelPct : inspection?.fuelLevelPct;

    const normTargetType = String(resolvedTargetType).trim().toUpperCase();
    if (!["PROJECT", "RENTAL"].includes(normTargetType)) {
      return res.status(400).json({ error: "targetAssignmentType must be PROJECT or RENTAL." });
    }
    if (normTargetType === "PROJECT" && !resolvedTargetProjectId) {
      return res.status(400).json({ error: "targetProjectId is required for PROJECT transfer." });
    }
    if (normTargetType === "RENTAL" && !resolvedTargetClientId) {
      return res.status(400).json({ error: "targetClientId is required for RENTAL transfer." });
    }

    const parsedDate = transferDate ? new Date(transferDate) : new Date();
    if (Number.isNaN(parsedDate.getTime())) {
      return res.status(400).json({ error: "Invalid transferDate." });
    }

    const newAsgCode = await generateUniqueFleetCode("EQA", "equipmentAssignment");
    const inspCode = await generateUniqueFleetCode("INSP", "equipmentInspection");
    const isMasked = shouldMask(role, "fleet_rates");

    const result = await withSerializableTransaction(async (tx) => {
      const current = await tx.equipmentAssignment.findUnique({
        where: { id: req.params.id },
        include: { equipment: true },
      });
      if (!current) {
        throw Object.assign(new Error("Source assignment not found."), { statusCode: 404 });
      }
      if (String(current.status).toUpperCase() !== "ACTIVE") {
        throw Object.assign(
          new Error(`Only ACTIVE assignments can be transferred (current status: ${current.status}).`),
          { statusCode: 409, code: "INVALID_ASSIGNMENT_STATE" }
        );
      }

      if(current.equipment) await dispatchEligibility(tx,"fleet",{equipment:current.equipment},parsedDate,
        {actor:(req as any).user,reason:req.body.complianceOverrideReason,code:"FLEET_COMPLIANCE_BLOCKED"});

      if (normTargetType === "PROJECT") {
        const p = await tx.project.findUnique({ where: { id: String(resolvedTargetProjectId) }, select: { id: true } });
        if (!p) throw Object.assign(new Error("Target project not found."), { statusCode: 404 });
      } else {
        const c = await tx.client.findUnique({ where: { id: String(resolvedTargetClientId) }, select: { id: true } });
        if (!c) throw Object.assign(new Error("Target client not found."), { statusCode: 404 });
      }

      const nextOperatorId =
        operatorWorkerId !== undefined
          ? operatorWorkerId
            ? String(operatorWorkerId)
            : null
          : current.operatorWorkerId;

      if (nextOperatorId) {
        const operator=await dispatchEligibility(tx,"fleet",{workerId:nextOperatorId},parsedDate,
          {actor:(req as any).user,reason:req.body.complianceOverrideReason,operator:true,code:"OPERATOR_CERT_EXPIRED"});
        await validateOperatorEligibility(tx, nextOperatorId, { excludeAssignmentId: current.id,now:parsedDate,allowExpiredOverride:operator.overridden });
      }

      const closedSource = await tx.equipmentAssignment.update({
        where: { id: current.id },
        data: { status: "TRANSFERRED", endDate: parsedDate },
      });

      const nextDailyRate =
        !isMasked && dailyRate !== undefined && dailyRate !== "" && dailyRate !== "Restricted"
          ? roundHalala(Math.max(0, parseFloat(dailyRate)))
          : current.dailyRate;
      const nextInternalRate =
        !isMasked && internalCostRate !== undefined && internalCostRate !== "" && internalCostRate !== "Restricted"
          ? roundHalala(Math.max(0, parseFloat(internalCostRate)))
          : current.internalCostRate;

      const createdDest = await tx.equipmentAssignment.create({
        data: {
          code: newAsgCode,
          equipmentId: current.equipmentId,
          assignmentType: normTargetType,
          projectId: normTargetType === "PROJECT" ? String(resolvedTargetProjectId) : null,
          clientId: normTargetType === "RENTAL" ? String(resolvedTargetClientId) : null,
          operatorWorkerId: nextOperatorId,
          hireMode: current.hireMode,
          billingBasis: current.billingBasis,
          startDate: parsedDate,
          endDate: null,
          dailyRate: nextDailyRate,
          internalCostRate: nextInternalRate,
          overtimeHourlyRate: current.overtimeHourlyRate,
          standbyDailyRate: current.standbyDailyRate,
          previousAssignmentId: current.id,
          status: "ACTIVE",
        },
        include: {
          equipment: true,
          project: true,
          client: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
        },
      });

      const handoverMeter =
        resolvedMeterHours !== undefined && resolvedMeterHours !== "" && resolvedMeterHours !== null
          ? roundHalala(Math.max(0, Number(resolvedMeterHours) || 0))
          : Number(current.equipment.meterHours || 0);
      const handoverFuel =
        resolvedFuelLevelPct !== undefined && resolvedFuelLevelPct !== "" && resolvedFuelLevelPct !== null
          ? Math.min(100, Math.max(0, Number(resolvedFuelLevelPct) || 100))
          : 100;

      const transferInspection = await tx.equipmentInspection.create({
        data: {
          code: inspCode,
          equipmentId: current.equipmentId,
          assignmentId: createdDest.id,
          inspectionType: "TRANSFER",
          inspectionDate: parsedDate,
          meterHours: handoverMeter,
          fuelLevelPct: handoverFuel,
          passed: true,
          inspectedBy: user?.name || user?.email || role,
          notes: notes ? String(notes).trim() : `Site-to-site transfer from ${current.code} to ${createdDest.code}`,
        },
      });

      if (handoverMeter > Number(current.equipment.meterHours || 0)) {
        await tx.equipment.update({
          where: { id: current.equipmentId },
          data: { meterHours: handoverMeter },
        });
      }

      await logAudit(
        "UPDATE",
        "EquipmentAssignment",
        createdDest.id,
        `Transferred ${current.equipment.code} from ${current.code} to ${createdDest.code} (${normTargetType})`,
        user || role,
        tx
      );

      return {
        closedAssignment: closedSource,
        previousAssignment: closedSource,
        newAssignment: createdDest,
        inspection: transferInspection,
      };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to transfer fleet assignment");
  }
});

router.put("/assignments/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied." });
  }
  try {
    const existing = await prisma.equipmentAssignment.findUnique({
      where: { id: req.params.id },
      include: { equipment: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Assignment not found." });
    }

    const { status, assignmentType, projectId, clientId, operatorWorkerId, startDate, endDate, dailyRate, internalCostRate, inspection } = req.body;
    const requestDispatch = await prisma.projectEquipmentDispatch.findUnique({ where: { assignmentId: existing.id } });
    if (
      requestDispatch &&
      ((dailyRate !== undefined && Number(dailyRate) !== existing.dailyRate) ||
        (projectId !== undefined && projectId !== existing.projectId) ||
        (assignmentType !== undefined && String(assignmentType).toUpperCase() !== "PROJECT"))
    ) {
      return res.status(409).json({
        error: "Accepted requisition rate and project identity cannot be reassigned. Submit an amended request.",
      });
    }
    const isMasked = shouldMask(role, "fleet_rates");
    const dataToUpdate: Record<string, any> = {};

    const normalizedStatus =
      status !== undefined ? String(status).trim().toUpperCase() : undefined;
    if (normalizedStatus !== undefined) {
      if (!["ACTIVE", "RETURNED", "PENDING", "TRANSFERRED", "CANCELLED"].includes(normalizedStatus)) {
        return res.status(400).json({ error: `Invalid assignment status: ${status}` });
      }
      if (!checkTransition("EquipmentAssignment", String(existing.status).toUpperCase(), normalizedStatus)) {
        return res.status(400).json({
          error: `Invalid assignment status transition from '${existing.status}' to '${normalizedStatus}'.`,
        });
      }
      dataToUpdate.status = normalizedStatus;
    }
    if (assignmentType !== undefined) {
      dataToUpdate.assignmentType = String(assignmentType).trim().toUpperCase();
    }
    if (projectId !== undefined) dataToUpdate.projectId = projectId || null;
    if (clientId !== undefined) dataToUpdate.clientId = clientId || null;
    if (operatorWorkerId !== undefined) {
      if (operatorWorkerId) {
        await dispatchEligibility(prisma,"fleet",{workerId:String(operatorWorkerId)},existing.endDate??new Date(),{operator:true,code:"OPERATOR_CERT_EXPIRED"});
        await validateOperatorEligibility(prisma, String(operatorWorkerId), { excludeAssignmentId: existing.id });
        dataToUpdate.operatorWorkerId = String(operatorWorkerId);
      } else {
        dataToUpdate.operatorWorkerId = null;
      }
    }
    if (startDate !== undefined) dataToUpdate.startDate = new Date(startDate);
    if (endDate !== undefined) {
      dataToUpdate.endDate = endDate ? new Date(endDate) : null;
    } else if (normalizedStatus === "RETURNED" && !existing.endDate) {
      // Auto-stamp demobilization / return date when returning an active asset
      dataToUpdate.endDate = new Date();
    }
    if (!isMasked && dailyRate !== undefined && dailyRate !== "Restricted" && dailyRate !== "") {
      const parsedRate = parseFloat(dailyRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0) {
        return res.status(400).json({ error: "dailyRate must be a non-negative number." });
      }
      dataToUpdate.dailyRate = roundHalala(parsedRate);
    }
    if (!isMasked && internalCostRate !== undefined && internalCostRate !== "Restricted" && internalCostRate !== "") {
      const parsedInt = parseFloat(internalCostRate);
      if (Number.isNaN(parsedInt) || parsedInt < 0) {
        return res.status(400).json({ error: "internalCostRate must be a non-negative number." });
      }
      dataToUpdate.internalCostRate = roundHalala(parsedInt);
    }

    const demobInspCode =
      normalizedStatus === "RETURNED" && inspection
        ? await generateUniqueFleetCode("INSP", "equipmentInspection")
        : null;

    const item = await withSerializableTransaction(async (tx) => {
      if ((normalizedStatus ?? existing.status) === "ACTIVE") {
        const asset = await tx.equipment.update({ where: { id: existing.equipmentId }, data: { updatedAt: new Date() } });
        const from = dataToUpdate.startDate ?? existing.startDate;
        const end = dataToUpdate.endDate === undefined ? existing.endDate : dataToUpdate.endDate;
        if (end && end < from) {
          throw Object.assign(new Error("Invalid dispatch dates: end date precedes start date."), { statusCode: 409 });
        }
        // 5c: Do NOT re-run compliance gate on ACTIVE-to-ACTIVE edits of non-compliance fields (e.g. notes, dailyRate, internalCostRate)
        const isTransitioningToActive = existing.status !== "ACTIVE";
        const complianceFieldsChanged =
          startDate !== undefined ||
          endDate !== undefined ||
          operatorWorkerId !== undefined;
        if (isTransitioningToActive || complianceFieldsChanged) {
          // 5a: Evaluate compliance gate against assignment end date (when present) and fail closed on missing expiry dates
          const evalDate = new Date(Math.max(Date.now(), from.getTime(), end ? end.getTime() : 0));
          await dispatchEligibility(tx,"fleet",{equipment:asset},evalDate,{code:"COMPLIANCE_GATE_BLOCKED"});
          const operatorId=operatorWorkerId===undefined?existing.operatorWorkerId:operatorWorkerId;
          if(operatorId) await dispatchEligibility(tx,"fleet",{workerId:operatorId},evalDate,{operator:true,code:"OPERATOR_CERT_EXPIRED"});
        }
        const conflict = await tx.equipmentAssignment.findFirst({
          where: {
            equipmentId: asset.id,
            id: { not: existing.id },
            status: { in: ["ACTIVE", "Active"] },
            ...(end ? { startDate: { lte: end } } : {}),
            OR: [{ endDate: null }, { endDate: { gte: from } }],
          },
        });
        if (conflict) throw Object.assign(new Error("Equipment is already assigned in this period."), { statusCode: 409 });
      }
      const updated = await projectOperation(tx, "equipmentAssignment", "update", {
        where: { id: req.params.id,updatedAt:existing.updatedAt },
        data: dataToUpdate,
        include: {
          equipment: true,
          project: true,
          client: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true } },
        },
      });

      if (normalizedStatus === "RETURNED" && inspection && demobInspCode) {
        const closeMeter =
          inspection.meterHours !== undefined && inspection.meterHours !== ""
            ? roundHalala(Math.max(0, Number(inspection.meterHours) || 0))
            : Number(existing.equipment.meterHours || 0);
        await tx.equipmentInspection.create({
          data: {
            code: demobInspCode,
            equipmentId: updated.equipmentId,
            assignmentId: updated.id,
            inspectionType: "DEMOBILIZATION",
            inspectionDate: new Date(),
            meterHours: closeMeter,
            fuelLevelPct:
              inspection.fuelLevelPct !== undefined && inspection.fuelLevelPct !== ""
                ? Math.min(100, Math.max(0, Number(inspection.fuelLevelPct) || 100))
                : 100,
            passed: inspection.passed !== undefined ? Boolean(inspection.passed) : true,
            damagesNoted: inspection.damagesNoted ? String(inspection.damagesNoted).trim() : null,
            inspectedBy: user?.name || user?.email || role,
            clientSignedBy: inspection.clientSignedBy ? String(inspection.clientSignedBy).trim() : null,
            notes: inspection.notes ? String(inspection.notes).trim() : null,
          },
        });
        if (closeMeter > Number(existing.equipment.meterHours || 0)) {
          await tx.equipment.update({ where: { id: updated.equipmentId }, data: { meterHours: closeMeter } });
        }
      }

      if (normalizedStatus === "RETURNED" || normalizedStatus === "CANCELLED") {
        await syncEquipmentDerivedStatus(tx, updated.equipmentId);
      }
      return updated;
    });

    await logAudit(
      "UPDATE",
      "EquipmentAssignment",
      item.id,
      `Updated assignment ${item.code} for ${item.equipment.name} to status ${item.status}`,
      user || role
    );

    res.json(maskEntity({ ...item, operatorName: item.operator?.full_name || null }, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to update assignment");
  }
});

// Printable Bilingual (AR/EN) Equipment Mobilization & Handover Gate Pass PDF
router.get("/assignments/:id/dispatch-pdf", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view dispatch documents." });
  }

  try {
    const [assignment, settings] = await Promise.all([
      prisma.equipmentAssignment.findUnique({
        where: { id: req.params.id },
        include: {
          equipment: true,
          project: { include: { contract: { include: { client: true } } } },
          client: true,
          operator: { select: { id: true, code: true, full_name: true, trade: true, iqama_number: true } },
          inspections: {
            where: { inspectionType: { in: ["PRE_DISPATCH", "TRANSFER"] } },
            orderBy: { inspectionDate: "desc" },
            take: 1,
          },
        },
      }),
      getSystemSettings(),
    ]);

    if (!assignment) {
      return res.status(404).json({ error: "Equipment assignment not found." });
    }

    const maskFleet = shouldMask(role, "fleet_rates");
    const isProject = assignment.assignmentType === "PROJECT";
    const destinationEn = isProject
      ? `${assignment.project?.code || ""} — ${assignment.project?.title || "Internal Project"}`
      : assignment.client?.name || "External Client Rental";
    const destinationClient = isProject
      ? assignment.project?.contract?.client?.name || settings.companyName
      : assignment.client?.name || "Commercial Rental Client";
    const startStr = assignment.startDate ? format(new Date(assignment.startDate), "yyyy-MM-dd") : "—";
    const endStr = assignment.endDate
      ? format(new Date(assignment.endDate), "yyyy-MM-dd")
      : "Open / Ongoing";
    const rateDisplay = maskFleet
      ? "Restricted / مقيد"
      : `SAR ${Number(assignment.dailyRate || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })} / Day`;
    const category = normalizeEquipmentCategory(assignment.equipment?.type);
    const latestInspection = assignment.inspections?.[0] || null;
    const operatorDisplay = assignment.operator
      ? `${assignment.operator.full_name} (${assignment.operator.code} — ${assignment.operator.trade || "Operator"})`
      : assignment.hireMode === "DRY_HIRE"
        ? "Dry Hire (Client Operator)"
        : "Not Assigned / غير محدد";
    const hireModeDisplay =
      assignment.hireMode === "DRY_HIRE"
        ? "Dry Hire (Machine Only) / تأجير بدون مشغل"
        : "Wet / With Operator / مع مشغل معتمد";
    const tick = (ok?: boolean | null) =>
      latestInspection ? (ok !== false ? "[ X ] OK" : "[ ! ] Issue") : "[ &nbsp; ] OK";
    const meterFuelDisplay = latestInspection
      ? `Hrs: ${Number(latestInspection.meterHours || 0).toFixed(1)} &nbsp;|&nbsp; Fuel: ${Number(latestInspection.fuelLevelPct || 0).toFixed(0)}% &nbsp;(${escapeHtml(latestInspection.code)})`
      : `Hrs: ${Number(assignment.equipment?.meterHours || 0).toFixed(1)} (Asset Master) &nbsp; Fuel: ____%`;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; color: #0f172a; padding: 28px; font-size: 12px; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    .company-en { font-size: 18px; font-weight: 800; color: #0f172a; }
    .company-ar { font-size: 15px; font-weight: 700; color: #334155; direction: rtl; }
    .meta { font-size: 10px; color: #475569; margin-top: 4px; }
    .doc-badge { text-align: right; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; }
    .doc-title { font-size: 14px; font-weight: 800; color: #1d4ed8; }
    .doc-title-ar { font-size: 13px; font-weight: 700; color: #0f172a; direction: rtl; }
    .doc-code { font-family: monospace; font-size: 11px; color: #475569; margin-top: 4px; }
    .section { margin-bottom: 16px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .section-head { background: #f1f5f9; padding: 7px 12px; font-weight: 700; font-size: 11px; display: flex; justify-content: space-between; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; padding: 12px; }
    .field-label { font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 600; }
    .field-val { font-size: 12px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .checklist { padding: 10px 14px; }
    .checklist table { width: 100%; border-collapse: collapse; font-size: 11px; }
    .checklist th, .checklist td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
    .checklist th { background: #f8fafc; color: #475569; font-weight: 700; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-top: 24px; }
    .sig-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; min-height: 95px; display: flex; flex-direction: column; justify-content: space-between; }
    .sig-title { font-weight: 700; font-size: 11px; color: #0f172a; }
    .sig-title-ar { font-size: 11px; color: #475569; direction: rtl; }
    .sig-line { border-top: 1px dashed #94a3b8; padding-top: 4px; font-size: 10px; color: #64748b; }
    .footer { margin-top: 18px; text-align: center; font-size: 9px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 8px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="company-en">${escapeHtml(settings.companyName)}</div>
      <div class="company-ar">${escapeHtml(settings.companyNameAr)}</div>
      <div class="meta">CR: ${escapeHtml(settings.crNumber || "—")} &nbsp;|&nbsp; VAT: ${escapeHtml(settings.vatNumber || "—")} &nbsp;|&nbsp; ${escapeHtml(settings.city || "Riyadh, KSA")}</div>
    </div>
    <div class="doc-badge">
      <div class="doc-title">EQUIPMENT DISPATCH &amp; GATE PASS</div>
      <div class="doc-title-ar">إذن إخراج وتسليم معدة ثقيلة</div>
      <div class="doc-code">Ref: ${escapeHtml(assignment.code)} &nbsp;|&nbsp; Status: ${escapeHtml(assignment.status)}</div>
    </div>
  </div>

  <div class="section">
    <div class="section-head"><span>1. Heavy Equipment / Asset Identification</span><span dir="rtl">١. بيانات المعدة</span></div>
    <div class="grid">
      <div><div class="field-label">Asset Tag / Code</div><div class="field-val">${escapeHtml(assignment.equipment?.code)}</div></div>
      <div><div class="field-label">Equipment Name</div><div class="field-val">${escapeHtml(assignment.equipment?.name)}</div></div>
      <div><div class="field-label">Equipment Type</div><div class="field-val">${escapeHtml(assignment.equipment?.type)}</div></div>
      <div><div class="field-label">Industrial Category</div><div class="field-val">${escapeHtml(category)}</div></div>
    </div>
  </div>

  <div class="section">
    <div class="section-head"><span>2. Mobilization &amp; Commercial Terms</span><span dir="rtl">٢. تفاصيل التحريك والتشغيل</span></div>
    <div class="grid">
      <div><div class="field-label">Dispatch Mode</div><div class="field-val">${isProject ? "Internal Project Mobilization / تحريك لمشروع داخلي" : "External Commercial Rental / تأجير تجاري لعميل"}</div></div>
      <div><div class="field-label">Client / Beneficiary</div><div class="field-val">${escapeHtml(destinationClient)}</div></div>
      <div><div class="field-label">Site / Destination</div><div class="field-val">${escapeHtml(destinationEn)}</div></div>
      <div><div class="field-label">Agreed Daily Rate</div><div class="field-val">${escapeHtml(rateDisplay)}</div></div>
      <div><div class="field-label">Mobilization Date</div><div class="field-val">${escapeHtml(startStr)}</div></div>
      <div><div class="field-label">Demobilization / Return Date</div><div class="field-val">${escapeHtml(endStr)}</div></div>
      <div><div class="field-label">Certified Operator / المشغل المعتمد</div><div class="field-val">${escapeHtml(operatorDisplay)}</div></div>
      <div><div class="field-label">Hire Mode / نظام التشغيل</div><div class="field-val">${hireModeDisplay}</div></div>
    </div>
  </div>

  <div class="section">
    <div class="section-head"><span>3. Pre-Dispatch Safety &amp; Handover Inspection</span><span dir="rtl">٣. فحص السلامة قبل الخروج</span></div>
    <div class="checklist">
      <table>
        <thead>
          <tr><th>Inspection Checkpoint / بند الفحص</th><th style="width:95px;">Status</th><th>Remarks / ملاحظات</th></tr>
        </thead>
        <tbody>
          <tr><td>Engine, Hydraulics &amp; Fluid Levels Verified / فحص المحرك والهيدروليك والزيوت</td><td>${tick(latestInspection?.hydraulicsOk)}</td><td>${escapeHtml(latestInspection?.damagesNoted || "")}</td></tr>
          <tr><td>Valid Istimara, Insurance &amp; TUV / 3rd-Party Safety Cert / الاستمارة والتأمين وشهادة السلامة</td><td>${tick(latestInspection?.safetyCertsOk)}</td><td>${assignment.complianceOverrideReason ? `Override: ${escapeHtml(assignment.complianceOverrideReason)}` : ""}</td></tr>
          <tr><td>Fire Extinguisher, Reverse Alarm &amp; Beacon Light / طفاية حريق ومنبه الرجوع</td><td>${tick(latestInspection ? latestInspection.fireExtinguisherOk && latestInspection.lightsAlarmOk : null)}</td><td>${latestInspection ? `Inspected by ${escapeHtml(latestInspection.inspectedBy || "Fleet Officer")}` : ""}</td></tr>
          <tr><td>Opening Meter Hours / Fuel Level Recorded / قراءة العداد ومستوى الوقود</td><td>${latestInspection ? (latestInspection.passed ? "[ X ] PASS" : "[ ! ] FAIL") : "[ &nbsp; ] OK"}</td><td>${meterFuelDisplay}</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="sigs">
    <div class="sig-box">
      <div><div class="sig-title">Fleet Dispatch Officer</div><div class="sig-title-ar">مسؤول حركة المعدات</div></div>
      <div class="sig-line">Name / Signature / Date</div>
    </div>
    <div class="sig-box">
      <div><div class="sig-title">Site Engineer / Client Receiver</div><div class="sig-title-ar">مهندس الموقع / مستلم العميل</div></div>
      <div class="sig-line">Name / Signature / Date</div>
    </div>
    <div class="sig-box">
      <div><div class="sig-title">Plant Gate Security</div><div class="sig-title-ar">أمن البوابة</div></div>
      <div class="sig-line">Name / Stamp / Exit Time</div>
    </div>
  </div>

  <div class="footer">Generated by ${escapeHtml(settings.companyName)} Fleet Management Control Tower &nbsp;|&nbsp; Printed on ${format(new Date(), "yyyy-MM-dd HH:mm")}</div>
</body>
</html>`;

    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="GatePass_${assignment.code}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to generate dispatch gate pass PDF");
  }
});

// ==========================================
// 6. WORKSHOP MAINTENANCE & REAL PM SCHEDULES
// ==========================================

router.get("/maintenance", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view maintenance records." });
  }

  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const { status, equipmentId, serviceType, priority } = req.query;
    const where: any = {};
    if (status && typeof status === "string" && status !== "ALL") where.status = status;
    if (equipmentId && typeof equipmentId === "string" && equipmentId !== "ALL")
      where.equipmentId = equipmentId;
    if (serviceType && typeof serviceType === "string" && serviceType !== "ALL")
      where.serviceType = serviceType;
    if (priority && typeof priority === "string" && priority !== "ALL") where.priority = priority;

    const [rawRecords, total] = await Promise.all([
      prisma.equipmentMaintenance.findMany({
        where,
        include: { equipment: true },
        orderBy: [{ scheduledDate: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentMaintenance.count({ where }),
    ]);
    const { items: records } = applyPaginationHeaders(res, rawRecords, pagination.limit, total);

    const formatted = records.map((r) => ({
      id: r.id,
      code: r.code,
      equipmentId: r.equipmentId,
      equipmentName: r.equipment?.name || "Equipment",
      equipmentCode: r.equipment?.code || "",
      equipmentType: r.equipment?.type || "Machinery",
      serviceType: r.serviceType,
      priority: r.priority,
      status: r.status,
      title: r.title,
      description: r.description,
      scheduledDate: r.scheduledDate ? r.scheduledDate.toISOString().split("T")[0] : "",
      completedDate: r.completedDate ? r.completedDate.toISOString().split("T")[0] : null,
      meterHours: r.meterHours,
      technicianName: r.technicianName,
      workshopVendor: r.workshopVendor,
      partsCost: r.partsCost,
      laborCost: r.laborCost,
      totalCost: r.totalCost,
      sparePartsUsed: r.sparePartsUsed,
      notes: r.notes,
      vendorInvoiceNo: r.vendorInvoiceNo,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));

    res.json(maskEntity(formatted, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to load maintenance records");
  }
});

router.get("/maintenance/stats", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view maintenance stats." });
  }

  try {
    const now = new Date();
    const firstDayOfMonth = accountingMonthRange(now).start;

    const [
      activeWorkOrders,
      inWorkshopCount,
      criticalBreakdowns,
      directCostAgg,
      fallbackCostAgg,
      completedThisMonth,
      overduePMSchedules,
    ] = await Promise.all([
      prisma.equipmentMaintenance.count({
        where: { status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] } },
      }),
      prisma.equipment.count({
        where: { status: "MAINTENANCE" },
      }),
      prisma.equipmentMaintenance.count({
        where: {
          priority: "CRITICAL",
          status: { notIn: ["COMPLETED", "CANCELLED"] },
        },
      }),
      prisma.equipmentMaintenance.aggregate({
        where: { status: { not: "CANCELLED" }, totalCost: { gt: 0 } },
        _sum: { totalCost: true },
      }),
      prisma.equipmentMaintenance.aggregate({
        where: {
          status: { not: "CANCELLED" },
          totalCost: { lte: 0 },
        },
        _sum: { partsCost: true, laborCost: true },
      }),
      prisma.equipmentMaintenance.count({
        where: {
          status: "COMPLETED",
          completedDate: { gte: firstDayOfMonth },
        },
      }),
      prisma.equipmentMaintenance.count({
        where: {
          status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] },
          scheduledDate: { lt: now },
        },
      }),
    ]);

    const totalMaintenanceSpend = roundHalala(
      Number(directCostAgg._sum.totalCost || 0) +
        Number(fallbackCostAgg._sum.partsCost || 0) +
        Number(fallbackCostAgg._sum.laborCost || 0)
    );

    res.json(
      maskEntity(
        {
          activeWorkOrders,
          inWorkshopCount,
          overduePMSchedules,
          totalMaintenanceSpend,
          criticalBreakdowns,
          completedThisMonth,
        },
        role
      )
    );
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to load maintenance stats");
  }
});

/**
 * Deterministic Preventive Maintenance (PM) Schedule derived strictly from
 * real Maintenance history (open scheduled WOs or last completed service + interval)
 * and accumulated EquipmentUsage operating hours — zero fabricated index math.
 */
router.get("/maintenance/schedules", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view PM schedules." });
  }

  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawEquipmentList, totalEquipment, activePlans] = await Promise.all([
      prisma.equipment.findMany({
        include: {
          maintenances: {
            where: { status: { not: "CANCELLED" } },
            orderBy: { scheduledDate: "desc" },
            take: 50,
          },
          usages: {
            where: { status: { not: "REJECTED" } },
            select: { date: true, hoursUsed: true },
            orderBy: { date: "desc" },
            take: 500,
          },
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipment.count(),
      prisma.equipmentPmPlan.findMany({
        where: { isActive: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 500,
      }),
    ]);
    const { items: equipmentList } = applyPaginationHeaders(
      res,
      rawEquipmentList,
      pagination.limit,
      totalEquipment
    );

    const now = new Date();
    const schedules: any[] = [];

    for (const eq of equipmentList) {
      const normCat = normalizeEquipmentCategory(eq.type);
      const matchingPlans = activePlans.filter(
        (p) =>
          (p.equipmentId && p.equipmentId === eq.id) ||
          (!p.equipmentId &&
            p.equipmentCategory &&
            (p.equipmentCategory.toLowerCase() === normCat.toLowerCase() ||
              p.equipmentCategory.toLowerCase() === eq.type.toLowerCase() ||
              p.equipmentCategory.toUpperCase() === "ALL"))
      );

      const lowerType = eq.type.toLowerCase();
      const isCrane = lowerType.includes("crane");
      const isManlift = lowerType.includes("lift") || lowerType.includes("boom");
      const isTruck =
        lowerType.includes("truck") ||
        lowerType.includes("tanker") ||
        lowerType.includes("tipper") ||
        lowerType.includes("trailer");

      const ruleList =
        matchingPlans.length > 0
          ? matchingPlans.map((p) => ({
              idSuffix: p.id,
              planId: p.id,
              planCode: p.code,
              taskTitle: p.name,
              intervalType: (p.serviceType === "INSPECTION_SAFETY"
                ? "SAFETY_CERT"
                : p.intervalHours && p.intervalHours > 0
                  ? "HOURS"
                  : "CALENDAR") as "HOURS" | "CALENDAR" | "SAFETY_CERT",
              intervalValue: p.intervalHours && p.intervalHours > 0 ? p.intervalHours : p.intervalDays || 90,
              intervalDays: p.intervalDays || 90,
            }))
          : [
              {
                idSuffix: eq.id,
                planId: null,
                planCode: null,
                taskTitle: isCrane
                  ? "Aramco / TUV 6-Month Crane Load Test & Third-Party Safety Certification"
                  : isManlift
                    ? "Semi-Annual Hydraulic System & Aerial Platform Tilt Safety Inspection"
                    : isTruck
                      ? "Commercial Vehicle Heavy Axle, Brake & Fahas Pre-Inspection"
                      : "250-Hour Lube & Engine Filter Service",
                intervalType: (isCrane || isManlift
                  ? "SAFETY_CERT"
                  : isTruck
                    ? "CALENDAR"
                    : "HOURS") as "HOURS" | "CALENDAR" | "SAFETY_CERT",
                intervalValue: isCrane || isManlift ? 180 : isTruck ? 90 : 250,
                intervalDays: isCrane || isManlift ? 180 : 90,
              },
            ];

      for (const rule of ruleList) {
        const openMaint = eq.maintenances.find((m) =>
          ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"].includes(m.status)
        );
        const lastCompleted = eq.maintenances.find((m) => m.status === "COMPLETED");

        const lastServiceAnchor = lastCompleted
          ? new Date(lastCompleted.completedDate || lastCompleted.scheduledDate)
          : null;

        const hoursSinceLastService = roundHalala(
          eq.usages
            .filter((u) => !lastServiceAnchor || new Date(u.date) >= lastServiceAnchor)
            .reduce((sum, u) => sum + (Number(u.hoursUsed) || 0), 0)
        );

        let dueDate: Date;
        if (openMaint) {
          dueDate = new Date(openMaint.scheduledDate);
        } else if (lastServiceAnchor) {
          dueDate = new Date(lastServiceAnchor.getTime() + rule.intervalDays * 86400000);
        } else {
          dueDate = new Date(new Date(eq.createdAt).getTime() + rule.intervalDays * 86400000);
        }

        const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        let status: "DUE_SOON" | "OVERDUE" | "GOOD" = "GOOD";
        if (
          daysUntilDue < 0 ||
          (rule.intervalType === "HOURS" && hoursSinceLastService >= rule.intervalValue)
        ) {
          status = "OVERDUE";
        } else if (
          daysUntilDue <= 14 ||
          (rule.intervalType === "HOURS" && hoursSinceLastService >= rule.intervalValue * 0.85)
        ) {
          status = "DUE_SOON";
        }

        schedules.push({
          id: `SCH-${eq.id}-${rule.idSuffix}`,
          planId: rule.planId,
          planCode: rule.planCode,
          equipmentId: eq.id,
          equipmentName: eq.name,
          equipmentCode: eq.code,
          equipmentType: eq.type,
          taskTitle: openMaint && !rule.planId ? openMaint.title : rule.taskTitle,
          intervalType: rule.intervalType,
          intervalValue: rule.intervalValue,
          hoursSinceLastService,
          openWorkOrderCode: openMaint?.code || null,
          lastServiceDate: lastServiceAnchor ? lastServiceAnchor.toISOString().split("T")[0] : null,
          nextDueDate: dueDate.toISOString().split("T")[0],
          status,
          daysUntilDue,
        });
      }
    }

    schedules.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

    res.json(schedules);
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to generate PM schedules");
  }
});

router.post("/maintenance", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create")) {
    return res
      .status(403)
      .json({ error: "Access denied: Role cannot create maintenance work orders." });
  }

  try {
    const {
      equipmentId,
      serviceType,
      priority,
      status,
      title,
      description,
      scheduledDate,
      meterHours,
      technicianName,
      workshopVendor,
      partsCost,
      laborCost,
      sparePartsUsed,
      notes,
      vendorInvoiceNo,
      updateEquipmentStatus,
    } = req.body;

    if (!equipmentId || !title || !scheduledDate) {
      return res
        .status(400)
        .json({ error: "Missing required fields: equipmentId, title, scheduledDate" });
    }

    const parsedScheduledDate = new Date(scheduledDate);
    if (Number.isNaN(parsedScheduledDate.getTime())) {
      return res.status(400).json({ error: "Invalid scheduledDate provided." });
    }
    await AccountingAutomationService.assertAccountingPeriodOpen(parsedScheduledDate);

    const eq = await prisma.equipment.findUnique({ where: { id: equipmentId } });
    if (!eq) {
      return res.status(404).json({ error: "Equipment asset not found." });
    }

    const code = req.body.code
      ? String(req.body.code).trim()
      : await generateUniqueFleetCode("MWO", "equipmentMaintenance");

    const isMasked = shouldMask(role, "fleet_rates");
    const pCost = isMasked ? 0 : roundHalala(parseFloat(partsCost) || 0);
    const lCost = isMasked ? 0 : roundHalala(parseFloat(laborCost) || 0);
    const totalCost = roundHalala(pCost + lCost);

    const record = await prisma.equipmentMaintenance.create({
      data: {
        code,
        equipmentId,
        serviceType: serviceType || "PREVENTATIVE",
        priority: priority || "MEDIUM",
        status: status || "SCHEDULED",
        title: String(title).trim(),
        description: description || null,
        scheduledDate: new Date(scheduledDate),
        meterHours: meterHours ? parseFloat(meterHours) : null,
        technicianName: technicianName || null,
        workshopVendor: workshopVendor || null,
        partsCost: pCost,
        laborCost: lCost,
        totalCost,
        sparePartsUsed: sparePartsUsed || null,
        notes: notes || null,
        vendorInvoiceNo: vendorInvoiceNo || null,
      },
      include: { equipment: true },
    });

    if (
      !["COMPLETED", "CANCELLED"].includes(record.status) &&
      (updateEquipmentStatus || record.status === "IN_PROGRESS" || record.priority === "CRITICAL")
    ) {
      await prisma.equipment.update({
        where: { id: equipmentId },
        data: { status: "MAINTENANCE" },
      });
    }

    await logAudit(
      "CREATE",
      "EquipmentMaintenance",
      record.id,
      `Created maintenance work order ${record.code} (${record.title}) for ${record.equipment?.name}`,
      user || role
    );

    res.status(201).json(maskEntity(record, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to create maintenance work order");
  }
});

router.put("/maintenance/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res
      .status(403)
      .json({ error: "Access denied: Role cannot update maintenance work orders." });
  }

  try {
    const existing = await prisma.equipmentMaintenance.findUnique({
      where: { id: req.params.id },
      include: { equipment: true },
    });

    if (!existing) {
      return res.status(404).json({ error: "Maintenance record not found" });
    }

    if (req.body.status && !checkTransition("EquipmentMaintenance", existing.status, req.body.status)) {
      return res.status(400).json({ error: "Invalid status transition" });
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const dataToUpdate: any = {};
    if (req.body.title !== undefined) dataToUpdate.title = req.body.title;
    if (req.body.description !== undefined) dataToUpdate.description = req.body.description;
    if (req.body.serviceType !== undefined) dataToUpdate.serviceType = req.body.serviceType;
    if (req.body.priority !== undefined) dataToUpdate.priority = req.body.priority;
    if (req.body.status !== undefined) dataToUpdate.status = req.body.status;
    if (req.body.scheduledDate !== undefined)
      dataToUpdate.scheduledDate = new Date(req.body.scheduledDate);
    if (req.body.completedDate !== undefined) {
      dataToUpdate.completedDate = req.body.completedDate ? new Date(req.body.completedDate) : null;
    } else if (req.body.status === "COMPLETED" && !existing.completedDate) {
      dataToUpdate.completedDate = new Date();
    }
    if (req.body.meterHours !== undefined)
      dataToUpdate.meterHours = req.body.meterHours ? parseFloat(req.body.meterHours) : null;
    if (req.body.technicianName !== undefined) dataToUpdate.technicianName = req.body.technicianName;
    if (req.body.workshopVendor !== undefined) dataToUpdate.workshopVendor = req.body.workshopVendor;
    if (req.body.sparePartsUsed !== undefined) dataToUpdate.sparePartsUsed = req.body.sparePartsUsed;
    if (req.body.notes !== undefined) dataToUpdate.notes = req.body.notes;
    if (req.body.vendorInvoiceNo !== undefined)
      dataToUpdate.vendorInvoiceNo = req.body.vendorInvoiceNo;

    if (!isMasked) {
      const pCost =
        req.body.partsCost !== undefined && req.body.partsCost !== "Restricted"
          ? parseFloat(req.body.partsCost)
          : existing.partsCost;
      const lCost =
        req.body.laborCost !== undefined && req.body.laborCost !== "Restricted"
          ? parseFloat(req.body.laborCost)
          : existing.laborCost;
      if (!Number.isNaN(pCost)) dataToUpdate.partsCost = roundHalala(pCost);
      if (!Number.isNaN(lCost)) dataToUpdate.laborCost = roundHalala(lCost);

      const explicitTotal =
        req.body.totalCost !== undefined && req.body.totalCost !== "Restricted"
          ? parseFloat(req.body.totalCost)
          : req.body.cost !== undefined && req.body.cost !== "Restricted"
            ? parseFloat(req.body.cost)
            : NaN;
      dataToUpdate.totalCost = !Number.isNaN(explicitTotal)
        ? roundHalala(explicitTotal)
        : roundHalala((dataToUpdate.partsCost ?? existing.partsCost) + (dataToUpdate.laborCost ?? existing.laborCost));
    }

    const effectiveMaintDate =
      dataToUpdate.completedDate ||
      dataToUpdate.scheduledDate ||
      existing.completedDate ||
      existing.scheduledDate ||
      new Date();
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(effectiveMaintDate));

    const updated = await prisma.equipmentMaintenance.update({
      where: { id: req.params.id },
      data: dataToUpdate,
      include: { equipment: true },
    });

    // Synchronize Equipment Status based on maintenance workflow
    if (req.body.status === "COMPLETED" || req.body.status === "CANCELLED") {
      const otherActive = await prisma.equipmentMaintenance.count({
        where: {
          equipmentId: existing.equipmentId,
          id: { not: existing.id },
          status: { in: ["IN_PROGRESS", "WAITING_PARTS"] },
        },
      });

      if (otherActive === 0) {
        const activeAssignment = await prisma.equipmentAssignment.findFirst({
          where: {
            equipmentId: existing.equipmentId,
            status: "ACTIVE",
          },
        });

        await prisma.equipment.update({
          where: { id: existing.equipmentId },
          data: { status: activeAssignment ? "ASSIGNED" : "AVAILABLE" },
        });
      }
    } else if (req.body.status === "IN_PROGRESS" || req.body.status === "WAITING_PARTS") {
      await prisma.equipment.update({
        where: { id: existing.equipmentId },
        data: { status: "MAINTENANCE" },
      });
    }

    await logAudit(
      "UPDATE",
      "EquipmentMaintenance",
      updated.id,
      `Updated maintenance order ${updated.code} status to ${updated.status}`,
      user || role
    );

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to update maintenance record");
  }
});

router.delete("/maintenance/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res
      .status(403)
      .json({ error: "Access denied: Role cannot delete maintenance work orders." });
  }

  try {
    const record = await prisma.equipmentMaintenance.findUnique({
      where: { id: req.params.id },
    });
    if (!record) return res.status(404).json({ error: "Record not found" });

    const issuedPartsCount = await prisma.maintenancePartIssue.count({
      where: { maintenanceId: record.id },
    });
    if (issuedPartsCount > 0) {
      return res.status(409).json({
        error: `Cannot hard-delete maintenance work order ${record.code} with ${issuedPartsCount} issued warehouse spare part(s) and posted GL entries. Cancel or adjust via reversing entry instead.`,
        code: "MAINTENANCE_PARTS_GL_LOCKED",
      });
    }

    await prisma.equipmentMaintenance.delete({
      where: { id: req.params.id },
    });

    const otherActiveMaint = await prisma.equipmentMaintenance.count({
      where: {
        equipmentId: record.equipmentId,
        status: { in: ["IN_PROGRESS", "WAITING_PARTS"] },
      },
    });
    if (otherActiveMaint === 0) {
      const activeAssign = await prisma.equipmentAssignment.findFirst({
        where: {
          equipmentId: record.equipmentId,
          status: { in: ["ACTIVE", "Active"] },
        },
      });
      await prisma.equipment.update({
        where: { id: record.equipmentId },
        data: { status: activeAssign ? "ASSIGNED" : "AVAILABLE" },
      });
    }

    await logAudit(
      "DELETE",
      "EquipmentMaintenance",
      record.id,
      `Deleted maintenance record ${record.code}`,
      user || role
    );

    res.json({ message: "Maintenance record deleted successfully" });
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to delete maintenance record");
  }
});

// ==========================================
// 6B. WAVE F4: CONSOLIDATED PLANT TIMESHEETS, CONFIGURABLE PM PLANS,
//     WORKSHOP SPARE PARTS INVENTORY ISSUE & MONTHLY DEPRECIATION
// ==========================================

router.get("/timesheets", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view plant timesheets." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = {};
    if (req.query.status && req.query.status !== "ALL") where.status = String(req.query.status).toUpperCase();
    if (req.query.equipmentId) where.equipmentId = String(req.query.equipmentId);
    if (req.query.assignmentId) where.assignmentId = String(req.query.assignmentId);

    const [rawItems, total] = await Promise.all([
      prisma.equipmentTimesheet.findMany({
        where,
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true } },
          assignment: { select: { id: true, code: true, assignmentType: true } },
          project: { select: { id: true, code: true, title: true } },
          client: { select: { id: true, code: true, name: true } },
          _count: { select: { usages: true } },
        },
        orderBy: [{ periodEnd: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentTimesheet.count({ where }),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);

    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load consolidated plant timesheets");
  }
});

router.post("/timesheets/generate", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create") && !hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot generate plant timesheets." });
  }
  try {
    const { assignmentId, periodStart, periodEnd, includeMobFee, includeDemobFee, clientSignedRef, notes } = req.body;
    if (!assignmentId || !periodStart || !periodEnd) {
      return res.status(400).json({ error: "assignmentId, periodStart, and periodEnd are required." });
    }
    const startDt = new Date(periodStart);
    const endDt = new Date(periodEnd);
    if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) {
      return res.status(400).json({ error: "Invalid periodStart or periodEnd date." });
    }

    const code = await generateUniqueFleetCode("ETS", "equipmentTimesheet");
    const actorTag = formatAuditUser(user || role);

    const result = await withSerializableTransaction(async (tx) =>
      generateConsolidatedPlantTimesheet(tx, {
        code,
        assignmentId: String(assignmentId),
        periodStart: startDt,
        periodEnd: endDt,
        includeMobFee: Boolean(includeMobFee),
        includeDemobFee: Boolean(includeDemobFee),
        clientSignedRef: clientSignedRef || null,
        notes: notes || null,
        actorTag,
        actor: user || role,
      })
    );

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to generate consolidated plant timesheet");
  }
});

router.put("/timesheets/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({
      error: "Access denied: Only Fleet Manager, Finance Manager, or Executive roles may approve or reject consolidated plant timesheets.",
    });
  }
  try {
    const decision = String(req.body.status || "").trim().toUpperCase();
    if (!["APPROVED", "REJECTED"].includes(decision)) {
      return res.status(400).json({ error: "status must be APPROVED or REJECTED." });
    }
    const actorTag = formatAuditUser(user || role);
    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);

    const result = await withSerializableTransaction(async (tx) =>
      decideConsolidatedPlantTimesheet(tx, {
        timesheetId: req.params.id,
        decision: decision as "APPROVED" | "REJECTED",
        clientSignedRef: req.body.clientSignedRef,
        notes: req.body.notes,
        user,
        role,
        actorTag,
        vatRate,
        generateIrrCode: (txClient) => generateUniqueFleetCode("IRR", "invoiceReadyRecord", txClient),
      })
    );

    res.json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to process consolidated plant timesheet");
  }
});

// Configurable Preventive Maintenance (PM) Plans
router.get("/pm-plans", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view PM plans." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawPlans, total] = await Promise.all([
      prisma.equipmentPmPlan.findMany({
        include: { equipment: { select: { id: true, code: true, name: true, type: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentPmPlan.count(),
    ]);
    const { items: plans } = applyPaginationHeaders(res, rawPlans, pagination.limit, total);
    res.json(maskEntity(plans, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load PM plans");
  }
});

router.post("/pm-plans", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create") && !hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot create PM plans." });
  }
  try {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ error: "PM plan name is required." });

    const intervalHours =
      req.body.intervalHours !== undefined && req.body.intervalHours !== "" && req.body.intervalHours !== null
        ? parseFloat(req.body.intervalHours)
        : null;
    const intervalDays =
      req.body.intervalDays !== undefined && req.body.intervalDays !== "" && req.body.intervalDays !== null
        ? parseInt(String(req.body.intervalDays), 10)
        : null;
    if ((intervalHours === null || intervalHours <= 0) && (intervalDays === null || intervalDays <= 0)) {
      return res.status(400).json({ error: "Specify positive intervalHours and/or intervalDays." });
    }

    const equipmentId = req.body.equipmentId ? String(req.body.equipmentId) : null;
    const equipmentCategory = req.body.equipmentCategory ? String(req.body.equipmentCategory).trim() : null;
    if (!equipmentId && !equipmentCategory) {
      return res.status(400).json({ error: "Provide either equipmentId or equipmentCategory (or 'ALL')." });
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const estParts =
      !isMasked && req.body.estimatedPartsCost !== undefined && req.body.estimatedPartsCost !== ""
        ? roundHalala(Math.max(0, parseFloat(req.body.estimatedPartsCost) || 0))
        : 0;

    const code = await generateUniqueFleetCode("PMP", "equipmentPmPlan");
    const created = await prisma.equipmentPmPlan.create({
      data: {
        code,
        name,
        equipmentId,
        equipmentCategory,
        intervalHours: intervalHours && intervalHours > 0 ? intervalHours : null,
        intervalDays: intervalDays && intervalDays > 0 ? intervalDays : null,
        serviceType: req.body.serviceType ? String(req.body.serviceType).trim().toUpperCase() : "PREVENTATIVE",
        estimatedPartsCost: estParts,
        isActive: req.body.isActive !== undefined ? Boolean(req.body.isActive) : true,
        notes: req.body.notes ? String(req.body.notes).trim() : null,
      },
      include: { equipment: { select: { id: true, code: true, name: true, type: true } } },
    });

    await logAudit("CREATE", "EquipmentPmPlan", created.id, `Created PM plan ${created.code} (${created.name})`, user || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create PM plan");
  }
});

router.delete("/pm-plans/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot delete PM plans." });
  }
  try {
    const existing = await prisma.equipmentPmPlan.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "PM plan not found." });
    await prisma.equipmentPmPlan.delete({ where: { id: existing.id } });
    await logAudit("DELETE", "EquipmentPmPlan", existing.id, `Deleted PM plan ${existing.code}`, user || role);
    res.json({ message: "PM plan deleted successfully" });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to delete PM plan");
  }
});

// Workshop Spare Parts Issue (Inventory WarehouseStock + Balanced SOCPA GL Dr 6030 / Cr 1300)
router.get("/maintenance/:id/parts", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view workshop spare parts." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where = { maintenanceId: req.params.id };
    const [rawIssues, total] = await Promise.all([
      prisma.maintenancePartIssue.findMany({
        where,
        include: {
          material: { select: { id: true, code: true, name: true, unit: true } },
          warehouse: { select: { id: true, code: true, name: true } },
        },
        orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.maintenancePartIssue.count({ where }),
    ]);
    const { items: issues } = applyPaginationHeaders(res, rawIssues, pagination.limit, total);
    res.json(maskEntity(issues, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load workshop spare part issues");
  }
});

router.post("/maintenance/:id/parts", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit") && !hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied: Role cannot issue workshop spare parts." });
  }
  try {
    const { materialId, warehouseId, quantity, notes } = req.body;
    const qty = parseFloat(quantity);
    if (!materialId || !warehouseId || Number.isNaN(qty) || qty <= 0) {
      return res.status(400).json({ error: "materialId, warehouseId, and positive quantity are required." });
    }

    const partIssueCode = await generateUniqueFleetCode("MPI", "maintenancePartIssue");
    const movementCode = await generateUniqueFleetCode("MOV", "materialMovement");
    const actorTag = formatAuditUser(user || role);

    const result = await withSerializableTransaction(async (tx) =>
      issueSparePartToWorkOrder(tx, {
        maintenanceId: req.params.id,
        materialId: String(materialId),
        warehouseId: String(warehouseId),
        quantity: qty,
        partIssueCode,
        movementCode,
        notes: notes || null,
        actorTag,
        actor: user || role,
      })
    );

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to issue spare parts to work order");
  }
});

// Monthly Fleet CapEx Depreciation Ledger & Batch Run (Dr 6080 / Cr 1590)
router.get("/depreciation", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet depreciation runs." });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = {};
    if (req.query.periodMonth) where.periodMonth = String(req.query.periodMonth);
    if (req.query.equipmentId) where.equipmentId = String(req.query.equipmentId);

    const [rawRuns, total] = await Promise.all([
      prisma.equipmentDepreciationRun.findMany({
        where,
        include: { equipment: { select: { id: true, code: true, name: true, type: true, purchaseCost: true, salvageValue: true, usefulLifeMonths: true } } },
        orderBy: [{ periodMonth: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.equipmentDepreciationRun.count({ where }),
    ]);
    const { items: runs } = applyPaginationHeaders(res, rawRuns, pagination.limit, total);
    res.json(maskEntity(runs, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load fleet depreciation runs");
  }
});

router.post("/depreciation/run", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({
      error: "Access denied: Only Fleet Manager, Finance Manager, or Executive roles may run monthly fleet depreciation.",
    });
  }
  try {
    const periodMonth = String(req.body.periodMonth || format(new Date(), "yyyy-MM")).trim();
    const equipmentId = req.body.equipmentId ? String(req.body.equipmentId) : undefined;
    const actorTag = formatAuditUser(user || role);

    const summary = await withSerializableTransaction(async (tx) =>
      runMonthlyFleetDepreciationBatch(tx, {
        periodMonth,
        equipmentId,
        generateRunCode: (txClient) => generateUniqueFleetCode("FDP", "equipmentDepreciationRun", txClient),
        actorTag,
        actor: user || role,
      })
    );

    res.status(201).json(maskEntity(summary, role));
  } catch (e: any) {
    if (e?.statusCode || e?.httpStatus) {
      return sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to execute monthly fleet depreciation run");
  }
});

// ==========================================
// 7. ASSET MASTER UPDATE & SAFE DECOMMISSION
// (Placed after static subroutes to avoid path shadowing)
// ==========================================

router.put("/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot edit fleet equipment." });
  }
  try {
    const existing = await prisma.equipment.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: "Equipment asset not found" });
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const data: Record<string, any> = {};
    if (req.body.name !== undefined && String(req.body.name).trim()) {
      data.name = String(req.body.name).trim();
    }
    if (req.body.type !== undefined && String(req.body.type).trim()) {
      data.type = String(req.body.type).trim();
    }
    if (!isMasked && req.body.dailyRate !== undefined && req.body.dailyRate !== "" && req.body.dailyRate !== "Restricted") {
      const parsedRate = parseFloat(req.body.dailyRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0) {
        return res.status(400).json({ error: "dailyRate must be a non-negative number." });
      }
      data.dailyRate = roundHalala(parsedRate);
    }
    if (!isMasked) {
      const rateFields = [
        "internalCostRate",
        "overtimeHourlyRate",
        "standbyDailyRate",
        "vendorDailyRate",
        "purchaseCost",
        "salvageValue",
      ] as const;
      for (const rf of rateFields) {
        if (req.body[rf] !== undefined && req.body[rf] !== "" && req.body[rf] !== "Restricted") {
          const val = parseFloat(req.body[rf]);
          if (Number.isNaN(val) || val < 0) {
            return res.status(400).json({ error: `${rf} must be a non-negative number.` });
          }
          data[rf] = roundHalala(val);
        }
      }
    }
    if (req.body.standardShiftHours !== undefined && req.body.standardShiftHours !== "") {
      const sh = parseFloat(req.body.standardShiftHours);
      if (Number.isFinite(sh) && sh > 0 && sh <= 24) data.standardShiftHours = sh;
    }
    if (req.body.usefulLifeMonths !== undefined && req.body.usefulLifeMonths !== "") {
      const ul = parseInt(String(req.body.usefulLifeMonths), 10);
      if (Number.isFinite(ul) && ul > 0) data.usefulLifeMonths = ul;
    }
    if (req.body.vendorId !== undefined) {
      data.vendorId = req.body.vendorId ? String(req.body.vendorId) : null;
    }
    if (req.body.currentLocation !== undefined) {
      data.currentLocation = req.body.currentLocation ? String(req.body.currentLocation).trim() : null;
    }
    const acqDate = parseOptionalComplianceDate(req.body.acquisitionDate);
    if (acqDate !== undefined) data.acquisitionDate = acqDate;

    if (req.body.status !== undefined) {
      const normalizedStatus = String(req.body.status).trim().toUpperCase();
      if (!["AVAILABLE", "ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(normalizedStatus)) {
        return res.status(400).json({ error: `Invalid equipment status: ${req.body.status}` });
      }
      await assertEquipmentStatusEditable(prisma, existing.id, normalizedStatus);
      data.status = normalizedStatus;
    }
    if (req.body.plateNumber !== undefined) {
      data.plateNumber = req.body.plateNumber ? String(req.body.plateNumber).trim() : null;
    }
    if (req.body.chassisVin !== undefined) {
      data.chassisVin = req.body.chassisVin ? String(req.body.chassisVin).trim() : null;
    }
    if (req.body.ownershipType !== undefined) {
      const own = String(req.body.ownershipType).trim().toUpperCase();
      if (["OWNED", "RENTED_IN"].includes(own)) data.ownershipType = own;
    }
    if (req.body.meterHours !== undefined && req.body.meterHours !== "") {
      const mh = parseFloat(req.body.meterHours);
      if (!Number.isNaN(mh) && mh >= 0) data.meterHours = roundHalala(mh);
    }
    const istExp = parseOptionalComplianceDate(req.body.istimaraExpiry);
    if (istExp !== undefined) data.istimaraExpiry = istExp;
    const fahExp = parseOptionalComplianceDate(req.body.fahasExpiry);
    if (fahExp !== undefined) data.fahasExpiry = fahExp;
    const tuvExp = parseOptionalComplianceDate(req.body.tuvCertExpiry);
    if (tuvExp !== undefined) data.tuvCertExpiry = tuvExp;
    const insExp = parseOptionalComplianceDate(req.body.insuranceExpiry);
    if (insExp !== undefined) data.insuranceExpiry = insExp;

    const updated = await prisma.equipment.update({
      where: { id: existing.id },
      data,
    });

    await logAudit(
      "UPDATE",
      "Equipment",
      updated.id,
      `Updated heavy equipment ${updated.name} (${updated.code})`,
      user || role
    );

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to update fleet equipment");
  }
});

router.delete("/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot delete fleet equipment." });
  }
  try {
    const existing = await prisma.equipment.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: "Equipment asset not found" });
    }

    const [activeAssigCount, lockedUsageCount, deprCount, fuelCount, tsCount, partsCount] = await Promise.all([
      prisma.equipmentAssignment.count({
        where: { equipmentId: existing.id, status: { in: ["ACTIVE", "Active"] } },
      }),
      prisma.equipmentUsage.count({
        where: {
          equipmentId: existing.id,
          status: { in: ["INVOICE_READY", "APPROVED", "INVOICED"] },
        },
      }),
      prisma.equipmentDepreciationRun.count({ where: { equipmentId: existing.id } }),
      prisma.equipmentFuelLog.count({ where: { equipmentId: existing.id } }),
      prisma.equipmentTimesheet.count({ where: { equipmentId: existing.id } }),
      prisma.maintenancePartIssue.count({ where: { maintenance: { equipmentId: existing.id } } }),
    ]);

    if (activeAssigCount > 0 || lockedUsageCount > 0) {
      return res.status(400).json({
        error:
          "Cannot delete equipment with active assignments or approved/invoiced usage logs. Close assignments or set status to OUT_OF_SERVICE instead.",
        code: "EQUIPMENT_HAS_ACTIVE_HISTORY",
      });
    }

    if (deprCount > 0 || fuelCount > 0 || tsCount > 0 || partsCount > 0) {
      return res.status(409).json({
        error:
          "Cannot delete equipment with depreciation runs, fuel logs, plant timesheets, or spare part issues. Set status to OUT_OF_SERVICE instead.",
        code: "EQUIPMENT_HAS_FINANCIAL_HISTORY",
      });
    }

    await withSerializableTransaction(async tx=>{
      await projectOperation(tx,'equipmentUsage','deleteMany',{where:{equipmentId:existing.id}});
      await projectOperation(tx,'equipmentAssignment','deleteMany',{where:{equipmentId:existing.id}});
      await tx.equipmentMaintenance.deleteMany({where:{equipmentId:existing.id}});
      await tx.equipment.delete({where:{id:existing.id}});
    });

    await logAudit(
      "DELETE",
      "Equipment",
      existing.id,
      `Decommissioned and deleted equipment ${existing.name} (${existing.code})`,
      user || role
    );

    res.json({ message: "Equipment asset deleted successfully" });
  } catch (e: any) {
    if (e?.statusCode) {
      return sendRouteError(res, req, e, e?.statusCode, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendRouteError(res, req, e, e?.httpStatus, "Failed to delete fleet equipment", () => ({ error: e.httpStatus?e.message:"Failed to delete fleet equipment" }));
  }
});

export default router;
