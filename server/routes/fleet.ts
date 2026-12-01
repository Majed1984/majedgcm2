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
} from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";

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

/**
 * Normalize diverse equipment types (e.g. "Mobile Crane", "Excavator", "Dump Truck")
 * into consistent industrial fleet categories for dashboards and P&L analytics.
 */
export function normalizeEquipmentCategory(rawType: string | null | undefined): string {
  const t = String(rawType || "").toLowerCase();
  if (
    t.includes("crane") ||
    t.includes("lift") ||
    t.includes("boom") ||
    t.includes("forklift") ||
    t.includes("hoist") ||
    t.includes("telehandler") ||
    t.includes("scissor") ||
    t.includes("lifting")
  ) {
    return "Lifting & Cranes";
  }
  if (
    t.includes("excavator") ||
    t.includes("loader") ||
    t.includes("dozer") ||
    t.includes("grader") ||
    t.includes("roller") ||
    t.includes("compactor") ||
    t.includes("backhoe") ||
    t.includes("earthmoving") ||
    t.includes("bobcat") ||
    t.includes("skid")
  ) {
    return "Earthmoving";
  }
  if (
    t.includes("truck") ||
    t.includes("tanker") ||
    t.includes("tipper") ||
    t.includes("trailer") ||
    t.includes("flatbed") ||
    t.includes("lowbed") ||
    t.includes("bus") ||
    t.includes("pickup") ||
    t.includes("van") ||
    t.includes("transport")
  ) {
    return "Transport & Haulage";
  }
  if (
    t.includes("generator") ||
    t.includes("compressor") ||
    t.includes("welding") ||
    t.includes("tower light") ||
    t.includes("light tower") ||
    t.includes("pump") ||
    t.includes("power")
  ) {
    return "Power & Air";
  }
  return "Site Support";
}

async function generateUniqueFleetCode(
  prefix: "EQ" | "MWO" | "EQA" | "EQU" | "PC" | "IRR" | "FLG",
  model:
    | "equipment"
    | "equipmentMaintenance"
    | "equipmentAssignment"
    | "equipmentUsage"
    | "projectCost"
    | "invoiceReadyRecord"
    | "equipmentFuelLog",
  db: any = prisma
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = await generateCode(prefix, "fleet", undefined, db);
    const existing = await db[model].findUnique({
      where: { code: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  const year = new Date().getFullYear();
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
  const items = await prisma.equipment.findMany({
    orderBy: { createdAt: "desc" },
  });
  res.json(maskEntity(items, role));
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to load fleet action items" });
  }
});

function parseOptionalComplianceDate(val: unknown): Date | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

function buildFleetComplianceAlerts(equipmentList: any[], now: Date) {
  const docDefs: Array<{ field: string; label: string }> = [
    { field: "istimaraExpiry", label: "Istimara (Vehicle Registration)" },
    { field: "fahasExpiry", label: "Fahas (MVPI Inspection)" },
    { field: "tuvCertExpiry", label: "TUV / Aramco Lifting Cert" },
    { field: "insuranceExpiry", label: "Fleet Insurance Policy" },
  ];
  const alerts: Array<{
    equipmentId: string;
    equipmentCode: string;
    equipmentName: string;
    plateNumber: string | null;
    docType: string;
    docLabel: string;
    expiryDate: string;
    daysRemaining: number;
    severity: "EXPIRED" | "EXPIRING_SOON" | "VALID";
  }> = [];

  let expiredCount = 0;
  let expiringSoonCount = 0;
  const assetsWithAlert = new Set<string>();

  for (const eq of equipmentList) {
    if (eq.status === "OUT_OF_SERVICE") continue;
    for (const def of docDefs) {
      const raw = eq[def.field];
      if (!raw) continue;
      const exp = new Date(raw);
      if (Number.isNaN(exp.getTime())) continue;
      const daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      let severity: "EXPIRED" | "EXPIRING_SOON" | "VALID" = "VALID";
      if (daysRemaining < 0) {
        severity = "EXPIRED";
        expiredCount += 1;
        assetsWithAlert.add(eq.id);
      } else if (daysRemaining <= 30) {
        severity = "EXPIRING_SOON";
        expiringSoonCount += 1;
        assetsWithAlert.add(eq.id);
      }
      if (severity !== "VALID") {
        alerts.push({
          equipmentId: eq.id,
          equipmentCode: eq.code,
          equipmentName: eq.name,
          plateNumber: eq.plateNumber || null,
          docType: def.field,
          docLabel: def.label,
          expiryDate: exp.toISOString().split("T")[0],
          daysRemaining,
          severity,
        });
      }
    }
  }

  alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return {
    summary: {
      expiredCount,
      expiringSoonCount,
      assetsWithAlerts: assetsWithAlert.size,
      totalActiveAssets: equipmentList.filter((e) => e.status !== "OUT_OF_SERVICE").length,
    },
    alerts,
  };
}

// ==========================================
// 2. LIVE ASSET P&L & UTILIZATION ANALYTICS
// ==========================================

router.get("/analytics", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view fleet analytics." });
  }

  try {
    const maskFleet = shouldMask(role, "fleet_rates");
    const now = new Date();

    const [equipmentList, assignments, usages, maintenances, fuelLogs] = await Promise.all([
      prisma.equipment.findMany({ orderBy: { name: "asc" } }),
      prisma.equipmentAssignment.findMany({
        include: { project: true, client: true },
      }),
      prisma.equipmentUsage.findMany(),
      prisma.equipmentMaintenance.findMany(),
      prisma.equipmentFuelLog.findMany(),
    ]);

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

      const eqUsages = usages.filter((u) => u.equipmentId === eq.id && u.status !== "REJECTED");
      const approvedUsages = eqUsages.filter((u) =>
        ["INVOICE_READY", "APPROVED", "INVOICED"].includes(u.status)
      );
      const eqMaint = maintenances.filter(
        (m) => m.equipmentId === eq.id && m.status !== "CANCELLED"
      );
      const eqAssignments = assignments.filter((a) => a.equipmentId === eq.id);
      const activeAssig = eqAssignments.find((a) => a.status === "ACTIVE");

      const loggedHours = roundHalala(
        eqUsages.reduce((sum, u) => sum + (Number(u.hoursUsed) || 0), 0)
      );
      const usageRevenue = roundHalala(
        approvedUsages.reduce((sum, u) => sum + (Number(u.cost) || 0), 0)
      );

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
        eqMaint.reduce((sum, m) => {
          const direct = Number(m.totalCost) || 0;
          const partsLabor = (Number(m.partsCost) || 0) + (Number(m.laborCost) || 0);
          return sum + (direct > 0 ? direct : partsLabor);
        }, 0)
      );

      const eqFuel = fuelLogs.filter((f) => f.equipmentId === eq.id);
      const fuelSpend = roundHalala(eqFuel.reduce((sum, f) => sum + (Number(f.totalCost) || 0), 0));
      const fuelLiters = roundHalala(eqFuel.reduce((sum, f) => sum + (Number(f.liters) || 0), 0));

      const openWorkOrders = eqMaint.filter((m) =>
        ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"].includes(m.status)
      ).length;

      // Utilization % blends active assignment status / days & logged hours against a 30-day (240h) operating baseline
      const hoursUtil = Math.min(100, Math.round((loggedHours / 240) * 100));
      const daysUtil = Math.min(100, Math.round((activeDays / 30) * 100));
      const utilizationPct =
        eq.status === "OUT_OF_SERVICE"
          ? 0
          : Math.max(hoursUtil, Math.min(100, daysUtil), eq.status === "ASSIGNED" ? 75 : 0);

      const totalOpCost = roundHalala(maintenanceSpend + fuelSpend);
      const netContribution = roundHalala(usageRevenue - totalOpCost);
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
        loggedHours,
        activeDays,
        utilizationPct,
        revenueEarned: maskFleet ? "Restricted" : usageRevenue,
        maintenanceSpend: maskFleet ? "Restricted" : maintenanceSpend,
        fuelSpend: maskFleet ? "Restricted" : fuelSpend,
        fuelLiters,
        netContribution: maskFleet ? "Restricted" : netContribution,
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
    });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to compute fleet analytics" });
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
    const equipmentList = await prisma.equipment.findMany({ orderBy: { code: "asc" } });
    res.json(buildFleetComplianceAlerts(equipmentList, new Date()));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to compute fleet KSA compliance alerts", details: e.message });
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
    const where: any = {};
    if (req.query.equipmentId) where.equipmentId = String(req.query.equipmentId);
    if (req.query.projectId) where.projectId = String(req.query.projectId);

    const logs = await prisma.equipmentFuelLog.findMany({
      where,
      include: {
        equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
        project: { select: { id: true, code: true, title: true } },
      },
      orderBy: { logDate: "desc" },
    });

    const sanitized = logs.map((l) => ({
      ...l,
      unitPrice: maskFleet ? "Restricted" : l.unitPrice,
      totalCost: maskFleet ? "Restricted" : l.totalCost,
    }));
    res.json(sanitized);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to load fleet fuel logs", details: e.message });
  }
});

router.post("/fuel-logs", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create") && !hasPermission(role, "fleet", "edit")) {
    return res.status(403).json({ error: "Access denied: Role cannot log fleet fuel consumption." });
  }
  try {
    const { equipmentId, projectId, logDate, liters, unitPrice, meterReading, operatorName, stationRef, notes } = req.body;
    const parsedLiters = parseFloat(liters);
    const parsedPrice = unitPrice !== undefined && unitPrice !== "" ? parseFloat(unitPrice) : 0;

    if (!equipmentId || Number.isNaN(parsedLiters) || parsedLiters <= 0) {
      return res.status(400).json({ error: "equipmentId and positive liters are required." });
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ error: "unitPrice must be a non-negative number." });
    }

    const eq = await prisma.equipment.findUnique({ where: { id: String(equipmentId) } });
    if (!eq) return res.status(404).json({ error: "Equipment asset not found." });

    let resolvedProjectId: string | null = null;
    if (projectId) {
      const prj = await prisma.project.findUnique({ where: { id: String(projectId) }, select: { id: true } });
      if (!prj) return res.status(404).json({ error: "Linked project not found." });
      resolvedProjectId = prj.id;
    }

    const isMasked = shouldMask(role, "fleet_rates");
    const effectivePrice = isMasked ? 0 : roundHalala(parsedPrice);
    const totalCost = roundHalala(parsedLiters * effectivePrice);
    const parsedMeter = meterReading !== undefined && meterReading !== "" && meterReading !== null ? parseFloat(meterReading) : null;
    const dateVal = logDate ? new Date(logDate) : new Date();
    if (Number.isNaN(dateVal.getTime())) {
      return res.status(400).json({ error: "Invalid logDate provided." });
    }

    const code = await generateUniqueFleetCode("FLG", "equipmentFuelLog");

    const created = await prisma.$transaction(async (tx) => {
      const fuelLog = await tx.equipmentFuelLog.create({
        data: {
          code,
          equipmentId: eq.id,
          projectId: resolvedProjectId,
          logDate: dateVal,
          liters: roundHalala(parsedLiters),
          unitPrice: effectivePrice,
          totalCost,
          meterReading: parsedMeter !== null && !Number.isNaN(parsedMeter) ? roundHalala(parsedMeter) : null,
          operatorName: operatorName ? String(operatorName).trim() : null,
          stationRef: stationRef ? String(stationRef).trim() : null,
          notes: notes ? String(notes).trim() : null,
        },
        include: {
          equipment: { select: { id: true, code: true, name: true, type: true, plateNumber: true, meterHours: true } },
          project: { select: { id: true, code: true, title: true } },
        },
      });

      // Advance Equipment.meterHours if meterReading is higher than current meterHours
      if (parsedMeter !== null && !Number.isNaN(parsedMeter) && parsedMeter > Number(eq.meterHours || 0)) {
        await tx.equipment.update({
          where: { id: eq.id },
          data: { meterHours: roundHalala(parsedMeter) },
        });
      }

      // Idempotently post fuel spend into ProjectCost when linked to a project
      if (resolvedProjectId && totalCost > 0) {
        const sourceKey = `FLEET-FUEL-${fuelLog.id}`;
        const existingCost = await tx.projectCost.findFirst({ where: { sourceKey } });
        if (!existingCost) {
          const pcCode = await generateCode("PC", "projects", undefined, tx);
          await tx.projectCost.create({
            data: {
              code: pcCode,
              projectId: resolvedProjectId,
              category: "Fuel",
              description: `Fleet Fuel Refill ${fuelLog.code} — ${eq.code} ${eq.name} (${fuelLog.liters} L)`,
              quantity: fuelLog.liters,
              unit: "L",
              unitCost: effectivePrice,
              estimatedCost: totalCost,
              actualCost: totalCost,
              supplier: fuelLog.stationRef || "Fleet Fuel Station",
              reference: fuelLog.code,
              sourceModule: "FLEET",
              sourceKey,
              notes: fuelLog.notes || null,
            },
          });
        }
      }

      await logAudit(
        "CREATE",
        "EquipmentFuelLog",
        fuelLog.id,
        `Logged ${fuelLog.liters}L fuel (${fuelLog.code}) for ${eq.code} ${eq.name} (SAR ${totalCost.toFixed(2)})`,
        user || role,
        tx
      );

      return fuelLog;
    });

    res.status(201).json({
      ...created,
      unitPrice: isMasked ? "Restricted" : created.unitPrice,
      totalCost: isMasked ? "Restricted" : created.totalCost,
    });
  } catch (e: any) {
    res.status(500).json({ error: "Failed to log fleet fuel consumption", details: e.message });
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

    await prisma.$transaction([
      prisma.projectCost.deleteMany({ where: { sourceKey: `FLEET-FUEL-${existing.id}` } }),
      prisma.equipmentFuelLog.delete({ where: { id: existing.id } }),
    ]);

    await logAudit("DELETE", "EquipmentFuelLog", existing.id, `Deleted fleet fuel log ${existing.code}`, user || role);
    res.json({ message: "Fuel log deleted successfully" });
  } catch (e: any) {
    res.status(500).json({ error: "Failed to delete fuel log", details: e.message });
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

    const eq = await prisma.equipment.create({
      data: {
        code,
        name,
        type,
        dailyRate: roundHalala(parsedRate),
        status: normalizedStatus,
        plateNumber: req.body.plateNumber ? String(req.body.plateNumber).trim() : null,
        chassisVin: req.body.chassisVin ? String(req.body.chassisVin).trim() : null,
        ownershipType,
        meterHours: !Number.isNaN(parsedMeterHours) && parsedMeterHours >= 0 ? roundHalala(parsedMeterHours) : 0,
        istimaraExpiry: parseOptionalComplianceDate(req.body.istimaraExpiry) ?? null,
        fahasExpiry: parseOptionalComplianceDate(req.body.fahasExpiry) ?? null,
        tuvCertExpiry: parseOptionalComplianceDate(req.body.tuvCertExpiry) ?? null,
        insuranceExpiry: parseOptionalComplianceDate(req.body.insuranceExpiry) ?? null,
      },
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to add fleet equipment" });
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
    const [items, projects, assignments] = await Promise.all([
      prisma.equipmentUsage.findMany({
        include: { equipment: true },
        orderBy: { date: "desc" },
      }),
      prisma.project.findMany({ select: { id: true, code: true, title: true } }),
      prisma.equipmentAssignment.findMany({
        include: { project: true, client: true },
        orderBy: { startDate: "desc" },
      }),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));

    const enriched = items.map((u) => {
      const proj = u.projectId ? projectMap.get(u.projectId) : null;
      const usageTime = new Date(u.date).getTime();
      const matchedAssig =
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
        assignmentType,
        projectName: proj?.title || matchedAssig?.project?.title || null,
        clientId: assignmentType === "RENTAL" ? matchedAssig?.clientId || null : null,
        clientName: assignmentType === "RENTAL" ? matchedAssig?.client?.name || null : null,
      };
    });

    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to load equipment usage" });
  }
});

router.post("/usage", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "fleet", "create")) {
    return res.status(403).json({ error: "Access denied: Role cannot log equipment usage." });
  }
  try {
    const eq = await prisma.equipment.findUnique({
      where: { id: req.body.equipmentId },
      include: {
        assignments: {
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
    if (!eq) return res.status(404).json({ error: "Equipment asset not found" });

    const hours = fleetNumber(req.body.hoursUsed);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      return res.status(400).json({ error: "hoursUsed must be a positive number between 0 and 24." });
    }

    const usageDate = req.body.date ? new Date(req.body.date) : new Date();
    if (Number.isNaN(usageDate.getTime())) {
      return res.status(400).json({ error: "Invalid usage date." });
    }

    const activeAssig = eq.assignments?.[0] || null;
    const isMasked = shouldMask(role, "fleet_rates");

    const dispatch = activeAssig ? await prisma.projectEquipmentDispatch.findUnique({ where: { assignmentId: activeAssig.id } }) : null;
    if (dispatch && (usageDate < activeAssig.startDate || (activeAssig.endDate && usageDate.getTime() > activeAssig.endDate.getTime() + 86399999))) return res.status(400).json({ error: "Usage date is outside the dispatched request period." });
    // Derive hourly rate from active assignment dailyRate first, falling back to asset base dailyRate
    let hourlyRate: number;
    if (!isMasked && req.body.rate !== undefined && req.body.rate !== "" && req.body.rate !== "Restricted") {
      const parsedRate = fleetNumber(req.body.rate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0) {
        return res.status(400).json({ error: "Hourly rate must be a non-negative number." });
      }
      hourlyRate = parsedRate;
    } else if (dispatch && activeAssig) {
      hourlyRate = Number(activeAssig.dailyRate) / 8;
    } else if (activeAssig && Number(activeAssig.dailyRate) > 0) {
      hourlyRate = Number(activeAssig.dailyRate) / 8;
    } else {
      hourlyRate = Number(eq.dailyRate || 0) > 0 ? Number(eq.dailyRate) / 8 : 50.0;
    }

    const cost = roundHalala(hours * hourlyRate);
    if (!Number.isFinite(cost) || !Number.isSafeInteger(Math.round(cost * 100))) return res.status(400).json({ error: "Usage cost is outside the supported currency range." });

    const requestedStatus = String(req.body.status || "SUBMITTED").trim().toUpperCase();
    const canApprove =
      hasPermission(role, "fleet", "approve") || hasPermission(role, "finance", "approve");
    if (!["DRAFT", "SUBMITTED"].includes(requestedStatus)) {
      return res.status(403).json({
        error: "New equipment usage logs must start in DRAFT or SUBMITTED status.",
      });
    }

    if (activeAssig?.assignmentType === "PROJECT" && req.body.projectId && req.body.projectId !== activeAssig.projectId) return res.status(400).json({ error: "Usage project must match the active equipment assignment." });
    if (dispatch && Math.abs(hourlyRate - Number(activeAssig.dailyRate) / 8) > 0.000001) return res.status(409).json({ error: "Usage must use the daily rate accepted at requisition dispatch (8-hour conversion)." });
    const resolvedProjectId =
      req.body.projectId ||
      (activeAssig?.assignmentType === "PROJECT" ? activeAssig.projectId : null) ||
      null;

    const usage = await withSerializableTransaction(async tx => {
      // All logs for an asset/day share this lock, not only a per-log approval lock.
      await tx.equipment.update({ where: { id: eq.id }, data: { updatedAt: new Date() } });
      const currentAssignment = await tx.equipmentAssignment.findFirst({ where: { equipmentId: eq.id, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if ((currentAssignment?.id || null) !== (activeAssig?.id || null)) throw Object.assign(new Error('Equipment assignment changed; refresh before recording usage.'), { httpStatus: 409 });
      await validateDailyEquipmentHours(tx, eq.id, usageDate, hours, requestedStatus);
      const code = await generateUniqueFleetCode('EQU', 'equipmentUsage', tx);
      const created = await tx.equipmentUsage.create({
      data: {
        code,
        equipmentId: eq.id,
        projectId: resolvedProjectId,
        assignmentId: activeAssig?.id || null,
        date: usageDate,
        hoursUsed: hours,
        cost,
        status: requestedStatus,
        operatorName: req.body.operatorName ? String(req.body.operatorName).trim() : null,
      },
      include: { equipment: true },
    });

    await logAudit(
      "CREATE",
      "EquipmentUsage",
      created.id,
      `Logged ${hours}h usage (${created.code}) for ${eq.name} (${eq.code}) on ${format(usageDate, "yyyy-MM-dd")}`,
      user || role,
      tx
    );
      return created;
    });

    res.status(201).json(maskEntity(usage, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to log equipment usage" });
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

    const nextStatus = req.body.status ? String(req.body.status).trim().toUpperCase() : usageBefore.status;
    if (req.body.status && !["DRAFT", "SUBMITTED", "REJECTED", "APPROVED", "INVOICE_READY", "INVOICED"].includes(nextStatus)) return res.status(400).json({ error: "Invalid equipment usage status." });
    if (nextStatus === "INVOICED" && !["APPROVED", "INVOICE_READY", "INVOICED"].includes(usageBefore.status)) return res.status(400).json({ error: "Usage must be approved before invoicing." });

    if (
      ["INVOICED", "INVOICE_READY", "APPROVED"].includes(usageBefore.status) &&
      ["DRAFT", "SUBMITTED", "REJECTED"].includes(nextStatus)
    ) {
      return res.status(400).json({
        error: `Cannot revert equipment usage ${usageBefore.code} from '${usageBefore.status}' to '${nextStatus}'.`,
      });
    }

    // Strict Segregation of Duties: Approval or Rejection requires fleet.approve or finance.approve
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
    if (!Number.isFinite(nextHours) || nextHours <= 0 || nextHours > 24) {
      return res.status(400).json({ error: "hoursUsed must be between 0 and 24." });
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

    if (!Number.isFinite(nextCost) || !Number.isSafeInteger(Math.round(nextCost * 100))) return res.status(400).json({ error: "Usage cost is outside the supported currency range." });
    if (["APPROVED", "INVOICE_READY", "INVOICED"].includes(usageBefore.status) && (nextHours !== usageBefore.hoursUsed || nextCost !== usageBefore.cost)) return res.status(409).json({ error: "Approved usage amounts are immutable; use an authorized correction/reversal workflow." });
    const sourceAssignment = usageBefore.assignmentId ? await prisma.equipmentAssignment.findUnique({ where: { id: usageBefore.assignmentId }, include: { requisitionDispatch: { include: { requisition: true } } } }) : await prisma.equipmentAssignment.findFirst({ where: { equipmentId: usageBefore.equipmentId, projectId: usageBefore.projectId, assignmentType: "PROJECT", startDate: { lte: usageBefore.date }, OR: [{ endDate: null }, { endDate: { gte: usageBefore.date } }] }, include: { requisitionDispatch: { include: { requisition: true } } }, orderBy: { createdAt: "desc" } });
    if (sourceAssignment?.requisitionDispatch && Math.abs(nextCost - roundHalala(nextHours * sourceAssignment.dailyRate / 8)) > 0.001) return res.status(409).json({ error: "Cost must match the requisition dispatch rate and usage hours." });
    const approvalSettings = await getSystemSettings();
    const approvalVatRate = Number(approvalSettings.vatRate ?? 0.15);
    const result = await withSerializableTransaction(async tx => {
      await tx.equipment.update({ where: { id: usageBefore.equipmentId }, data: { updatedAt: new Date() } });
      if (/^postgres(?:ql)?:/.test(process.env.DATABASE_URL || "")) await tx.$executeRaw`SELECT id FROM "EquipmentUsage" WHERE id = ${usageBefore.id} FOR UPDATE`;
      const fresh = await tx.equipmentUsage.findUniqueOrThrow({ where: { id: usageBefore.id } });
      if (fresh.updatedAt.getTime() !== usageBefore.updatedAt.getTime() || fresh.status !== usageBefore.status || fresh.hoursUsed !== usageBefore.hoursUsed || fresh.cost !== usageBefore.cost) throw Object.assign(new Error("Usage changed concurrently; refresh before approval."), { httpStatus: 409 });
    await validateDailyEquipmentHours(tx, usageBefore.equipmentId, usageBefore.date, nextHours, nextStatus, usageBefore.id);
    const usage = await tx.equipmentUsage.update({
      where: { id: req.params.id },
      data: {
        status: nextStatus,
        hoursUsed: nextHours,
        cost: nextCost,
        operatorName:
          req.body.operatorName !== undefined ? req.body.operatorName : undefined,
      },
      include: { equipment: true },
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
      const deterministicSourceKey = `FLEET-USAGE-${usage.id}`;
      const vatRate = approvalVatRate;

      // A. Internal Project Cost Posting + Project Contract Billing
      if (usageBefore.projectId) {
        try {
          const existingCost = await tx.projectCost.findFirst({
            where: { sourceKey: deterministicSourceKey },
          });
          if (!existingCost) {
            const pcCode = await generateUniqueFleetCode("PC", "projectCost", tx);
            const unitCost =
              usage.hoursUsed > 0 ? roundHalala(usage.cost / usage.hoursUsed) : usage.cost;
            await tx.projectCost.create({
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
                actualCost: roundHalala(usage.cost),
                supplier: "Internal Fleet Division",
                reference: usage.code,
                sourceModule: "FLEET",
                sourceKey: deterministicSourceKey,
                notes: usage.operatorName ? `Operator: ${usage.operatorName}` : null,
              },
            });
            projectCostPosted = true;
          }
        } catch (pcErr) {
          throw pcErr;
        }

        try {
          const existingIrr = await tx.invoiceReadyRecord.findFirst({
            where: { source_key: deterministicSourceKey },
          });
          if (!existingIrr) {
            const project = await tx.project.findUnique({
              where: { id: usageBefore.projectId },
              include: { contract: true },
            });
            if (project && project.contract) {
              const irrCode = await generateUniqueFleetCode("IRR", "invoiceReadyRecord", tx);
              const billingAmount = roundHalala(usage.cost);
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
                  clientId: project.contract.clientId,
                  client_id: project.contract.clientId,
                  contractId: project.contractId,
                  contract_id: project.contractId,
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
        } catch (irrError) {
          throw irrError;
        }
      } else {
        // B. External Commercial Client Rental Billing (projectId is null -> resolve active/overlapping RENTAL assignment)
        try {
          const existingIrr = await tx.invoiceReadyRecord.findFirst({
            where: { source_key: deterministicSourceKey },
          });
          if (!existingIrr) {
            const rentalAssignment =
              (await tx.equipmentAssignment.findFirst({
                where: {
                  equipmentId: usageBefore.equipmentId,
                  assignmentType: "RENTAL",
                  status: "ACTIVE",
                  clientId: { not: null },
                },
                orderBy: { startDate: "desc" },
                include: { client: true },
              })) ||
              (await tx.equipmentAssignment.findFirst({
                where: {
                  equipmentId: usageBefore.equipmentId,
                  assignmentType: "RENTAL",
                  clientId: { not: null },
                },
                orderBy: { startDate: "desc" },
                include: { client: true },
              }));

            if (rentalAssignment && rentalAssignment.clientId) {
              const irrCode = await generateUniqueFleetCode("IRR", "invoiceReadyRecord", tx);
              const billingAmount = roundHalala(usage.cost);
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
                  contractId: null,
                  contract_id: null,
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
        } catch (rentalIrrErr) {
          throw rentalIrrErr;
        }
      }
    }

    await logAudit(
      "UPDATE",
      "EquipmentUsage",
      usage.id,
      `Updated fleet usage ${usage.code} status to ${usage.status} for ${usageBefore.equipment.name}${projectCostPosted ? " (ProjectCost posted)" : ""}${invoiceReadyCreated ? " (InvoiceReady created)" : ""}`,
      user || role, tx
    );

    if (projectCostPosted && usageBefore.projectId) {
      const costs = await tx.projectCost.aggregate({ where: { projectId: usageBefore.projectId }, _sum: { actualCost: true } });
      const lines = await tx.stageCostLineItem.findMany({ where: { stage: { milestone: { projectId: usageBefore.projectId } }, isActual: true } });
      const actual = roundHalala(Number(costs._sum.actualCost || 0) + lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0));
      await tx.project.update({ where: { id: usageBefore.projectId }, data: { actualCost: actual } });
      if (sourceAssignment?.requisitionDispatch?.requisition.stageId) {
        const stageId = sourceAssignment.requisitionDispatch.requisition.stageId;
        const stageCosts = await tx.projectCost.findMany({ where: { stageId } });
        const stageLines = lines.filter(line => line.stageId === stageId);
        const updatedStage = await tx.stage.update({ where: { id: stageId }, data: { actualCost: roundHalala(stageCosts.reduce((sum, cost) => sum + cost.actualCost, 0) + stageLines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)), actEquipment: roundHalala(stageCosts.filter(cost => cost.category.toLowerCase() === "equipment").reduce((sum, cost) => sum + cost.actualCost, 0) + stageLines.filter(line => line.category.toLowerCase() === "equipment").reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)) } });
        const milestoneCosts = await tx.stage.aggregate({ where: { milestoneId: updatedStage.milestoneId }, _sum: { actualCost: true } });
        await tx.milestone.update({ where: { id: updatedStage.milestoneId }, data: { actualCost: roundHalala(milestoneCosts._sum.actualCost || 0) } });
      }
    }
    return { ...usage, projectCostPosted, invoiceReadyCreated };
    });
    res.json(maskEntity(result, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to update fleet usage" });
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
    include: { equipment: true, project: true, client: true },
    orderBy: { createdAt: "desc" },
  });
  const formatted = items.map((a) => ({
    ...a,
    contractId: a.project?.contractId || null,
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
      startDate,
      endDate,
      dailyRate,
      status,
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

    if (normalizedType === "PROJECT") {
      if (!projectId) {
        return res.status(400).json({ error: "A valid target Project is required for PROJECT mobilization." });
      }
      const projExists = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
      if (!projExists) {
        return res.status(404).json({ error: "Target Project not found." });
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

    const parsedRate =
      dailyRate !== undefined && dailyRate !== "" && dailyRate !== "Restricted"
        ? parseFloat(dailyRate)
        : NaN;
    if (!Number.isNaN(parsedRate) && parsedRate < 0) {
      return res.status(400).json({ error: "dailyRate must be non-negative." });
    }

    const code = await generateUniqueFleetCode("EQA", "equipmentAssignment");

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

      const effectiveRate = !Number.isNaN(parsedRate) ? roundHalala(parsedRate) : eq.dailyRate;
      const normalizedStatus = String(status || "ACTIVE").trim().toUpperCase();

      const created = await tx.equipmentAssignment.create({
        data: {
          code,
          equipmentId,
          assignmentType: normalizedType,
          projectId: normalizedType === "PROJECT" ? projectId : null,
          clientId: normalizedType === "RENTAL" ? clientId : null,
          startDate: parsedStart,
          endDate: parsedEnd,
          dailyRate: effectiveRate,
          status: normalizedStatus,
        },
        include: { equipment: true, project: true, client: true },
      });

      if (normalizedStatus === "ACTIVE") {
        const claimed = await tx.equipment.updateMany({ where: { id: equipmentId, status: eq.status }, data: { status: "ASSIGNED" } });
        if (claimed.count !== 1) throw Object.assign(new Error("Equipment was allocated concurrently."), { statusCode: 409 });
      }

      return created;
    });

    await logAudit(
      "CREATE",
      "EquipmentAssignment",
      item.id,
      `Dispatched ${item.equipment.name} (${item.equipment.code}) as ${item.assignmentType} (${item.code})`,
      user || role
    );

    const responseItem = {
      ...item,
      contractId: item.project?.contractId || req.body.contractId || null,
    };

    res.status(201).json(maskEntity(responseItem, role));
  } catch (e: any) {
    if (e?.statusCode) {
      return res.status(e.statusCode).json({ error: e.message, code: e.code });
    }
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to create assignment" });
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

    const { status, assignmentType, projectId, clientId, startDate, endDate, dailyRate } = req.body;
    const requestDispatch = await prisma.projectEquipmentDispatch.findUnique({ where: { assignmentId: existing.id } });
    if (requestDispatch && ((dailyRate !== undefined && Number(dailyRate) !== existing.dailyRate) || (projectId !== undefined && projectId !== existing.projectId) || (assignmentType !== undefined && String(assignmentType).toUpperCase() !== "PROJECT"))) return res.status(409).json({ error: "Accepted requisition rate and project identity cannot be reassigned. Submit an amended request." });
    const isMasked = shouldMask(role, "fleet_rates");
    const dataToUpdate: Record<string, any> = {};

    const normalizedStatus =
      status !== undefined ? String(status).trim().toUpperCase() : undefined;
    if (normalizedStatus !== undefined) {
      if (!["ACTIVE", "RETURNED", "PENDING"].includes(normalizedStatus)) {
        return res.status(400).json({ error: `Invalid assignment status: ${status}` });
      }
      dataToUpdate.status = normalizedStatus;
    }
    if (assignmentType !== undefined) {
      dataToUpdate.assignmentType = String(assignmentType).trim().toUpperCase();
    }
    if (projectId !== undefined) dataToUpdate.projectId = projectId || null;
    if (clientId !== undefined) dataToUpdate.clientId = clientId || null;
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

    const item = await prisma.equipmentAssignment.update({
      where: { id: req.params.id },
      data: dataToUpdate,
      include: { equipment: true, project: true, client: true },
    });

    if (normalizedStatus === "RETURNED") {
      const [otherActive, activeMaint] = await Promise.all([
        prisma.equipmentAssignment.count({
          where: {
            equipmentId: item.equipmentId,
            id: { not: item.id },
            status: { in: ["ACTIVE", "Active"] },
          },
        }),
        prisma.equipmentMaintenance.count({
          where: {
            equipmentId: item.equipmentId,
            status: { in: ["IN_PROGRESS", "WAITING_PARTS"] },
          },
        }),
      ]);
      const nextEqStatus =
        activeMaint > 0 ? "MAINTENANCE" : otherActive > 0 ? "ASSIGNED" : "AVAILABLE";
      await prisma.equipment.update({
        where: { id: item.equipmentId },
        data: { status: nextEqStatus },
      });
    }

    await logAudit(
      "UPDATE",
      "EquipmentAssignment",
      item.id,
      `Updated assignment ${item.code} for ${item.equipment.name} to status ${item.status}`,
      user || role
    );

    res.json(maskEntity(item, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to update assignment" });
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
    </div>
  </div>

  <div class="section">
    <div class="section-head"><span>3. Pre-Dispatch Safety &amp; Handover Inspection</span><span dir="rtl">٣. فحص السلامة قبل الخروج</span></div>
    <div class="checklist">
      <table>
        <thead>
          <tr><th>Inspection Checkpoint / بند الفحص</th><th style="width:90px;">Status</th><th>Remarks / ملاحظات</th></tr>
        </thead>
        <tbody>
          <tr><td>Engine, Hydraulics &amp; Fluid Levels Verified / فحص المحرك والهيدروليك والزيوت</td><td>[ &nbsp; ] OK</td><td></td></tr>
          <tr><td>Valid Istimara, Insurance &amp; TUV / 3rd-Party Safety Cert / الاستمارة والتأمين وشهادة السلامة</td><td>[ &nbsp; ] OK</td><td></td></tr>
          <tr><td>Fire Extinguisher, Reverse Alarm &amp; Beacon Light / طفاية حريق ومنبه الرجوع</td><td>[ &nbsp; ] OK</td><td></td></tr>
          <tr><td>Opening Meter Hours / Fuel Level Recorded / قراءة العداد ومستوى الوقود</td><td>[ &nbsp; ] OK</td><td>Hrs: ________ &nbsp; Fuel: ____%</td></tr>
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to generate dispatch gate pass PDF" });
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
    const { status, equipmentId, serviceType, priority } = req.query;
    const where: any = {};
    if (status && typeof status === "string" && status !== "ALL") where.status = status;
    if (equipmentId && typeof equipmentId === "string" && equipmentId !== "ALL")
      where.equipmentId = equipmentId;
    if (serviceType && typeof serviceType === "string" && serviceType !== "ALL")
      where.serviceType = serviceType;
    if (priority && typeof priority === "string" && priority !== "ALL") where.priority = priority;

    const records = await prisma.equipmentMaintenance.findMany({
      where,
      include: { equipment: true },
      orderBy: { scheduledDate: "desc" },
    });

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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to load maintenance records" });
  }
});

router.get("/maintenance/stats", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "fleet", "view")) {
    return res.status(403).json({ error: "Access denied: Role cannot view maintenance stats." });
  }

  try {
    const activeWorkOrders = await prisma.equipmentMaintenance.count({
      where: { status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] } },
    });

    const inWorkshopCount = await prisma.equipment.count({
      where: { status: "MAINTENANCE" },
    });

    const criticalBreakdowns = await prisma.equipmentMaintenance.count({
      where: {
        priority: "CRITICAL",
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    });

    const allRecords = await prisma.equipmentMaintenance.findMany({
      where: { status: { not: "CANCELLED" } },
      select: { totalCost: true, partsCost: true, laborCost: true, status: true, completedDate: true },
    });

    const totalMaintenanceSpend = roundHalala(
      allRecords.reduce((acc, curr) => {
        const directTotal = Number(curr.totalCost) || 0;
        const componentTotal = (Number(curr.partsCost) || 0) + (Number(curr.laborCost) || 0);
        return acc + (directTotal > 0 ? directTotal : componentTotal);
      }, 0)
    );

    const now = new Date();
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const completedThisMonth = allRecords.filter(
      (r) => r.status === "COMPLETED" && r.completedDate && new Date(r.completedDate) >= firstDayOfMonth
    ).length;

    const overduePMSchedules = await prisma.equipmentMaintenance.count({
      where: {
        status: { in: ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"] },
        scheduledDate: { lt: now },
      },
    });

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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to load maintenance stats" });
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
    const equipmentList = await prisma.equipment.findMany({
      include: {
        maintenances: {
          where: { status: { not: "CANCELLED" } },
          orderBy: { scheduledDate: "desc" },
        },
        usages: {
          where: { status: { not: "REJECTED" } },
          select: { date: true, hoursUsed: true },
        },
      },
      orderBy: { name: "asc" },
    });

    const now = new Date();
    const schedules = equipmentList.map((eq) => {
      const lowerType = eq.type.toLowerCase();
      const isCrane = lowerType.includes("crane");
      const isManlift = lowerType.includes("lift") || lowerType.includes("boom");
      const isTruck =
        lowerType.includes("truck") ||
        lowerType.includes("tanker") ||
        lowerType.includes("tipper") ||
        lowerType.includes("trailer");

      let taskTitle = "250-Hour Lube & Engine Filter Service";
      let intervalType: "HOURS" | "CALENDAR" | "SAFETY_CERT" = "HOURS";
      let intervalValue = 250;
      let intervalDays = 90;

      if (isCrane) {
        taskTitle = "Aramco / TUV 6-Month Crane Load Test & Third-Party Safety Certification";
        intervalType = "SAFETY_CERT";
        intervalValue = 180;
        intervalDays = 180;
      } else if (isManlift) {
        taskTitle = "Semi-Annual Hydraulic System & Aerial Platform Tilt Safety Inspection";
        intervalType = "SAFETY_CERT";
        intervalValue = 180;
        intervalDays = 180;
      } else if (isTruck) {
        taskTitle = "Commercial Vehicle Heavy Axle, Brake & Fahas Pre-Inspection";
        intervalType = "CALENDAR";
        intervalValue = 90;
        intervalDays = 90;
      }

      const openMaint = eq.maintenances.find((m) =>
        ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS"].includes(m.status)
      );
      const lastCompleted = eq.maintenances.find((m) => m.status === "COMPLETED");

      const lastServiceAnchor = lastCompleted
        ? new Date(lastCompleted.completedDate || lastCompleted.scheduledDate)
        : null;

      // Real accumulated operating hours since last completed service
      const hoursSinceLastService = roundHalala(
        eq.usages
          .filter((u) => !lastServiceAnchor || new Date(u.date) >= lastServiceAnchor)
          .reduce((sum, u) => sum + (Number(u.hoursUsed) || 0), 0)
      );

      let dueDate: Date;
      if (openMaint) {
        // Real scheduled WO drives the next due date directly
        dueDate = new Date(openMaint.scheduledDate);
      } else if (lastServiceAnchor) {
        dueDate = new Date(lastServiceAnchor.getTime() + intervalDays * 86400000);
      } else {
        // Asset has never been serviced yet: due intervalDays after registration date
        dueDate = new Date(new Date(eq.createdAt).getTime() + intervalDays * 86400000);
      }

      const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      let status: "DUE_SOON" | "OVERDUE" | "GOOD" = "GOOD";
      if (
        daysUntilDue < 0 ||
        (intervalType === "HOURS" && hoursSinceLastService >= intervalValue)
      ) {
        status = "OVERDUE";
      } else if (
        daysUntilDue <= 14 ||
        (intervalType === "HOURS" && hoursSinceLastService >= intervalValue * 0.85)
      ) {
        status = "DUE_SOON";
      }

      return {
        id: `SCH-${eq.id}`,
        equipmentId: eq.id,
        equipmentName: eq.name,
        equipmentCode: eq.code,
        equipmentType: eq.type,
        taskTitle: openMaint ? openMaint.title : taskTitle,
        intervalType,
        intervalValue,
        hoursSinceLastService,
        openWorkOrderCode: openMaint?.code || null,
        lastServiceDate: lastServiceAnchor
          ? lastServiceAnchor.toISOString().split("T")[0]
          : null,
        nextDueDate: dueDate.toISOString().split("T")[0],
        status,
        daysUntilDue,
      };
    });

    schedules.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

    res.json(schedules);
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to generate PM schedules" });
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to create maintenance work order" });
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to update maintenance record" });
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to delete maintenance record" });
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
    if (req.body.status !== undefined) {
      const normalizedStatus = String(req.body.status).trim().toUpperCase();
      if (!["AVAILABLE", "ASSIGNED", "MAINTENANCE", "OUT_OF_SERVICE"].includes(normalizedStatus)) {
        return res.status(400).json({ error: `Invalid equipment status: ${req.body.status}` });
      }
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
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to update fleet equipment" });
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

    const [activeAssigCount, lockedUsageCount] = await Promise.all([
      prisma.equipmentAssignment.count({
        where: { equipmentId: existing.id, status: "ACTIVE" },
      }),
      prisma.equipmentUsage.count({
        where: {
          equipmentId: existing.id,
          status: { in: ["INVOICE_READY", "APPROVED", "INVOICED"] },
        },
      }),
    ]);

    if (activeAssigCount > 0 || lockedUsageCount > 0) {
      return res.status(400).json({
        error:
          "Cannot delete equipment with active assignments or billed usage logs. Set status to OUT_OF_SERVICE instead.",
      });
    }

    await prisma.$transaction([
      prisma.equipmentUsage.deleteMany({ where: { equipmentId: existing.id } }),
      prisma.equipmentAssignment.deleteMany({ where: { equipmentId: existing.id } }),
      prisma.equipmentMaintenance.deleteMany({ where: { equipmentId: existing.id } }),
      prisma.equipment.delete({ where: { id: existing.id } }),
    ]);

    await logAudit(
      "DELETE",
      "Equipment",
      existing.id,
      `Decommissioned and deleted equipment ${existing.name} (${existing.code})`,
      user || role
    );

    res.json({ message: "Equipment asset deleted successfully" });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    res.status(500).json({ error: "Failed to delete fleet equipment" });
  }
});

export default router;
