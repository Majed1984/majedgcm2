import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import fleetRouter from "./routes/fleet";

describe("Fleet Wave F4 — Consolidated Plant Timesheets (SoD), Workshop Parts Inventory, Yard Fuel GL, Configurable PM & Monthly Depreciation", () => {
  let server: http.Server;
  let baseUrl = "";
  let fleetMgrAuth = "";
  let financeMgrAuth = "";
  let pmAuth = "";

  const suffix = `FLTF4-${Date.now().toString().slice(-6)}`;
  const createdUserIds: string[] = [];
  const createdJvIds: string[] = [];
  const ids = {
    clientId: "",
    contractId: "",
    projectId: "",
    craneId: "",
    assigId: "",
    usage1Id: "",
    usage2Id: "",
    timesheetId: "",
    woId: "",
    warehouseId: "",
    partMaterialId: "",
    dieselMaterialId: "",
    pmPlanId: "",
    fiscalYearId: "",
    lockedPeriodId: "",
  };

  const api = async (method: string, path: string, auth: string, body?: any) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: auth,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };

  beforeAll(async () => {
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const createUniqueUser = async (email: string, name: string, role: string) => {
      const u = await prisma.user.create({
        data: { email, name, role, passwordHash: "test-hash", isActive: true },
      });
      createdUserIds.push(u.id);
      return `Bearer ${jwt.sign(
        { id: u.id, email: u.email, name: u.name, role: u.role },
        secret,
        { expiresIn: "1h" }
      )}`;
    };

    fleetMgrAuth = await createUniqueUser(`fleet.${suffix}@gcm.test`, "Fleet Mgr F4", "Fleet Manager");
    financeMgrAuth = await createUniqueUser(`finance.${suffix}@gcm.test`, "Finance Mgr F4", "Finance Manager");
    pmAuth = await createUniqueUser(`pm.${suffix}@gcm.test`, "Project Mgr F4", "Project Manager");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/fleet", fleetRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Maaden EPC Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    ids.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `Plant Support Contract ${suffix}`,
        clientId: client.id,
        value: 6000000,
        status: "ACTIVE",
      },
    });
    ids.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Yanbu Refinery Civil Package ${suffix}`,
        contractId: contract.id,
        status: "IN_PROGRESS",
        contractValue: 2500000,
      },
    });
    ids.projectId = project.id;
    await prisma.projectMembership.create({
      data: { userId: createdUserIds[2], projectId: project.id, assignedBy: createdUserIds[0] },
    });

    const warehouse = await prisma.warehouse.create({
      data: {
        code: `WH-${suffix}`,
        name: `Central Workshop & Fuel Yard ${suffix}`,
        location: "Dammam 2nd Industrial",
      },
    });
    ids.warehouseId = warehouse.id;

    const partMat = await prisma.material.create({
      data: {
        code: `FLT-HYD-${suffix}`,
        name: "Caterpillar Hydraulic Filter Element",
        category: "Spare Parts",
        quantity: 10,
        unitCost: 250,
        unit: "PCS",
      },
    });
    ids.partMaterialId = partMat.id;

    const dieselMat = await prisma.material.create({
      data: {
        code: `DSL-${suffix}`,
        name: "Bulk Yard Diesel Fuel",
        category: "Fuel",
        quantity: 1000,
        unitCost: 1.2,
        unit: "L",
      },
    });
    ids.dieselMaterialId = dieselMat.id;

    await prisma.warehouseStock.createMany({
      data: [
        { warehouseId: warehouse.id, materialId: partMat.id, quantity: 10, avgUnitCost: 250 },
        { warehouseId: warehouse.id, materialId: dieselMat.id, quantity: 1000, avgUnitCost: 1.2 },
      ],
    });

    const craneRes = await api("POST", "/fleet", fleetMgrAuth, {
      code: `CRN-${suffix}`,
      name: "Liebherr LTM 1090 Mobile Crane",
      istimaraExpiry: "2035-01-01", insuranceExpiry: "2035-01-01", tuvCertExpiry: "2035-01-01",
      type: "Mobile Crane",
      dailyRate: 3200,
      internalCostRate: 2000,
      overtimeHourlyRate: 500,
      standbyDailyRate: 1200,
      standardShiftHours: 8,
      ownershipType: "OWNED",
      purchaseCost: 1200000,
      salvageValue: 120000,
      usefulLifeMonths: 60,
      meterHours: 1000,
    });
    expect(craneRes.status).toBe(201);
    ids.craneId = craneRes.data.id;

    const asgRes = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentType: "PROJECT",
      projectId: ids.projectId,
      startDate: "2026-12-01",
      dailyRate: 3200,
      internalCostRate: 2000,
      mobFee: 1500,
    });
    expect(asgRes.status).toBe(201);
    ids.assigId = asgRes.data.id;
  });

  afterAll(async () => {
    try {
      if (ids.lockedPeriodId) {
        await prisma.accountingPeriod.deleteMany({ where: { id: ids.lockedPeriodId } });
      }
      if (ids.fiscalYearId) {
        await prisma.fiscalYear.deleteMany({ where: { id: ids.fiscalYearId } });
      }
      if (ids.pmPlanId) {
        await prisma.equipmentPmPlan.deleteMany({ where: { id: ids.pmPlanId } });
      }
      if (ids.craneId) {
        const depRuns = await prisma.equipmentDepreciationRun.findMany({
          where: { equipmentId: ids.craneId },
          select: { journalEntryId: true },
        });
        for (const r of depRuns) if (r.journalEntryId) createdJvIds.push(r.journalEntryId);
        const fuelLogs = await prisma.equipmentFuelLog.findMany({
          where: { equipmentId: ids.craneId },
          select: { journalEntryId: true },
        });
        for (const f of fuelLogs) if (f.journalEntryId) createdJvIds.push(f.journalEntryId);
        const partIssues = await prisma.maintenancePartIssue.findMany({
          where: { maintenance: { equipmentId: ids.craneId } },
          select: { journalEntryId: true },
        });
        for (const p of partIssues) if (p.journalEntryId) createdJvIds.push(p.journalEntryId);
        const tsRows = await prisma.equipmentTimesheet.findMany({
          where: { equipmentId: ids.craneId },
          select: { journalEntryId: true },
        });
        for (const t of tsRows) if (t.journalEntryId) createdJvIds.push(t.journalEntryId);

        await prisma.invoiceReadyRecord.deleteMany({ where: { projectId: ids.projectId } });
        await prisma.projectCost.deleteMany({ where: { projectId: ids.projectId } });
        await prisma.equipmentDepreciationRun.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.maintenancePartIssue.deleteMany({ where: { maintenance: { equipmentId: ids.craneId } } });
        await prisma.equipmentFuelLog.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipmentUsage.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipmentTimesheet.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipmentInspection.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipmentMaintenance.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipmentAssignment.deleteMany({ where: { equipmentId: ids.craneId } });
        await prisma.equipment.deleteMany({ where: { id: ids.craneId } });
      }
      if (createdJvIds.length > 0) {
        await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { id: { in: createdJvIds } } } });
          await prisma.journalEntry.deleteMany({ where: { id: { in: createdJvIds } } });
      }
      if (ids.warehouseId) {
        await prisma.materialMovement.deleteMany({ where: { warehouseId: ids.warehouseId } });
        await prisma.warehouseStock.deleteMany({ where: { warehouseId: ids.warehouseId } });
        await prisma.warehouse.deleteMany({ where: { id: ids.warehouseId } });
      }
      const matIds = [ids.partMaterialId, ids.dieselMaterialId].filter(Boolean);
      if (matIds.length > 0) {
        await prisma.material.deleteMany({ where: { id: { in: matIds } } });
      }
      if (ids.projectId) await prisma.project.deleteMany({ where: { id: ids.projectId } });
      if (ids.contractId) await prisma.contract.deleteMany({ where: { id: ids.contractId } });
      if (ids.clientId) await prisma.client.deleteMany({ where: { id: ids.clientId } });
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });

  it("1. Consolidates multiple daily shifts into 1 Plant Timesheet, enforces SoD, and posts balanced SOCPA GL + consolidated ProjectCost & InvoiceReady", async () => {
    // Shift 1: 8h work + 2h OT (Internal: 2000 + 625 = 2625; Billable: 3200 + 1000 = 4200)
    const u1 = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigId,
      date: "2026-12-01",
      hoursUsed: 8,
      overtimeHours: 2,
      meterStart: 1000,
      meterEnd: 1010,
    });
    expect(u1.status).toBe(201);
    ids.usage1Id = u1.data.id;

    // Shift 2: 8h work + 2h breakdown (0-bill) (Internal: 2000; Billable: 3200)
    const u2 = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigId,
      date: "2026-12-02",
      hoursUsed: 8,
      breakdownHours: 2,
      meterStart: 1010,
      meterEnd: 1018,
    });
    expect(u2.status).toBe(201);
    ids.usage2Id = u2.data.id;

    // Consolidate into 1 monthly Plant Timesheet with Mob Fee (1500)
    // Totals: internalCostTotal = 4625, billableTotal = 4200 + 3200 + 1500 = 8900
    const genRes = await api("POST", "/fleet/timesheets/generate", fleetMgrAuth, {
      assignmentId: ids.assigId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      includeMobFee: true,
      clientSignedRef: `SIGNED-${suffix}`,
    });
    expect(genRes.status).toBe(201);
    expect(genRes.data.linkedUsageCount).toBe(2);
    expect(genRes.data.timesheet.totalWorkingHours).toBe(16);
    expect(genRes.data.timesheet.totalOvertimeHours).toBe(2);
    expect(genRes.data.timesheet.totalBreakdownHours).toBe(2);
    expect(genRes.data.timesheet.internalCostTotal).toBe(4625);
    expect(genRes.data.timesheet.billableTotal).toBe(8900);
    ids.timesheetId = genRes.data.timesheet.id;

    // Individual daily shift locked against out-of-band approval (409 USAGE_LOCKED_BY_TIMESHEET)
    const lockedUsage = await api("PUT", `/fleet/usage/${ids.usage1Id}`, financeMgrAuth, {
      status: "INVOICE_READY",
    });
    expect(lockedUsage.status).toBe(409);
    expect(lockedUsage.data.code).toBe("USAGE_LOCKED_BY_TIMESHEET");

    // SoD: Fleet Manager (creator) cannot self-approve their own consolidated timesheet (403 SOD_VIOLATION)
    const selfApprove = await api("PUT", `/fleet/timesheets/${ids.timesheetId}`, fleetMgrAuth, {
      status: "APPROVED",
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.code).toBe("SOD_VIOLATION");

    // Independent Finance Manager approves -> 1 ProjectCost + 1 balanced GL (Dr 5010 / Cr 5090) + 1 InvoiceReady
    const approveRes = await api("PUT", `/fleet/timesheets/${ids.timesheetId}`, financeMgrAuth, {
      status: "APPROVED",
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.projectCostPosted).toBe(true);
    expect(approveRes.data.invoiceReadyCreated).toBe(true);
    expect(approveRes.data.journalPosted).toBe(true);
    expect(approveRes.data.timesheet.status).toBe("APPROVED");

    const jv = await prisma.journalEntry.findUnique({
      where: { id: approveRes.data.timesheet.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(jv).toBeTruthy();
    expect(jv?.totalDebit).toBe(4625);
    expect(jv?.totalCredit).toBe(4625);
    expect(jv?.lines.find((l) => l.account.code === "5010")?.debit).toBe(4625);
    expect(jv?.lines.find((l) => l.account.code === "5090")?.credit).toBe(4625);

    const irr = await prisma.invoiceReadyRecord.findFirst({
      where: { source_key: `FLEET-TS-${ids.timesheetId}` },
    });
    expect(irr).toBeTruthy();
    expect(irr?.amount).toBe(8900);

    // Project Manager sees masked timesheet amounts
    const pmTs = await api("GET", "/fleet/timesheets", pmAuth);
    expect(pmTs.status).toBe(200);
    const tsRow = pmTs.data.find((t: any) => t.id === ids.timesheetId);
    expect(tsRow.internalCostTotal).toBe("Restricted");
    expect(tsRow.billableTotal).toBe("Restricted");
  });

  it("2. Issues Workshop Spare Parts from WarehouseStock with atomic stock check & balanced GL (Dr 6030 / Cr 1300)", async () => {
    const woRes = await api("POST", "/fleet/maintenance", fleetMgrAuth, {
      equipmentId: ids.craneId,
      serviceType: "HYDRAULIC",
      priority: "HIGH",
      status: "IN_PROGRESS",
      title: "Replace Hydraulic Return Filters",
      scheduledDate: "2026-12-05",
      laborCost: 400,
      updateEquipmentStatus: false,
    });
    expect(woRes.status).toBe(201);
    ids.woId = woRes.data.id;

    // Insufficient stock rejected (409 INSUFFICIENT_STOCK)
    const shortRes = await api("POST", `/fleet/maintenance/${ids.woId}/parts`, fleetMgrAuth, {
      materialId: ids.partMaterialId,
      warehouseId: ids.warehouseId,
      quantity: 25,
    });
    expect(shortRes.status).toBe(409);
    expect(shortRes.data.code).toBe("INSUFFICIENT_STOCK");

    // Valid issue of 3 units @ 250 SAR = 750 SAR
    const issueRes = await api("POST", `/fleet/maintenance/${ids.woId}/parts`, fleetMgrAuth, {
      materialId: ids.partMaterialId,
      warehouseId: ids.warehouseId,
      quantity: 3,
      notes: "250h hydraulic filter kit",
    });
    expect(issueRes.status).toBe(201);
    expect(issueRes.data.partIssue.totalCost).toBe(750);
    expect(issueRes.data.workOrder.partsCost).toBe(750);
    expect(issueRes.data.workOrder.totalCost).toBe(1150); // 750 parts + 400 labor

    // Verify WarehouseStock & Material decremented from 10 -> 7
    const stock = await prisma.warehouseStock.findFirst({
      where: { warehouseId: ids.warehouseId, materialId: ids.partMaterialId },
    });
    expect(stock?.quantity).toBe(7);

    // Verify balanced SOCPA GL (Dr 6030 / Cr 1300)
    const jv = await prisma.journalEntry.findUnique({
      where: { id: issueRes.data.partIssue.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(jv?.totalDebit).toBe(750);
    expect(jv?.totalCredit).toBe(750);
    expect(jv?.lines.find((l) => l.account.code === "6030")?.debit).toBe(750);
    expect(jv?.lines.find((l) => l.account.code === "1300")?.credit).toBe(750);
  });

  it("3. Deducts Yard Fuel Inventory (Dr 5010 / Cr 1300) and posts External Station Fuel GL (Dr 5010 / Cr 2010)", async () => {
    // Yard Fuel Tanker (200L @ WAC 1.20 = 240 SAR)
    const yardFuel = await api("POST", "/fleet/fuel-logs", fleetMgrAuth, {
      equipmentId: ids.craneId,
      sourceType: "YARD_STOCK",
      warehouseId: ids.warehouseId,
      materialId: ids.dieselMaterialId,
      liters: 200,
    });
    expect(yardFuel.status).toBe(201);
    expect(yardFuel.data.status).toBe("PENDING");
    expect(yardFuel.data.totalCost).toBe(240);
    expect(yardFuel.data.journalEntryId).toBeNull();

    // Independent approval by Finance Manager posts GL atomically (5a)
    const yardApprove = await api("POST", `/fleet/fuel-logs/${yardFuel.data.id}/approve`, financeMgrAuth, {});
    expect(yardApprove.status).toBe(200);
    expect(yardApprove.data.status).toBe("APPROVED");
    expect(yardApprove.data.journalEntryId).toBeTruthy();

    const dieselStock = await prisma.warehouseStock.findFirst({
      where: { warehouseId: ids.warehouseId, materialId: ids.dieselMaterialId },
    });
    expect(dieselStock?.quantity).toBe(800);

    const yardJv = await prisma.journalEntry.findUnique({
      where: { id: yardApprove.data.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(yardJv?.lines.find((l) => l.account.code === "5010")?.debit).toBe(240);
    expect(yardJv?.lines.find((l) => l.account.code === "1300")?.credit).toBe(240);

    // External Fuel Station (100L @ 1.50 = 150 SAR)
    const extFuel = await api("POST", "/fleet/fuel-logs", fleetMgrAuth, {
      equipmentId: ids.craneId,
      sourceType: "EXTERNAL_STATION",
      liters: 100,
      unitPrice: 1.5,
      stationRef: "SASCO-Riyadh-09",
    });
    expect(extFuel.status).toBe(201);
    expect(extFuel.data.status).toBe("PENDING");
    expect(extFuel.data.totalCost).toBe(150);

    const extApprove = await api("POST", `/fleet/fuel-logs/${extFuel.data.id}/approve`, financeMgrAuth, {});
    expect(extApprove.status).toBe(200);
    expect(extApprove.data.journalEntryId).toBeTruthy();

    const extJv = await prisma.journalEntry.findUnique({
      where: { id: extApprove.data.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(extJv?.lines.find((l) => l.account.code === "5010")?.debit).toBe(150);
    expect(extJv?.lines.find((l) => l.account.code === "2010")?.credit).toBe(150);
  });

  it("4. Drives live PM Schedule alerts from Configurable EquipmentPmPlan templates", async () => {
    const planRes = await api("POST", "/fleet/pm-plans", fleetMgrAuth, {
      name: `10-Hour Custom Crane Inspection ${suffix}`,
      equipmentId: ids.craneId,
      intervalHours: 10,
      intervalDays: 30,
      serviceType: "PREVENTATIVE",
      estimatedPartsCost: 350,
    });
    expect(planRes.status).toBe(201);
    ids.pmPlanId = planRes.data.id;

    const schedRes = await api("GET", "/fleet/maintenance/schedules", fleetMgrAuth);
    expect(schedRes.status).toBe(200);
    const customSched = schedRes.data.find((s: any) => s.planId === ids.pmPlanId);
    expect(customSched).toBeTruthy();
    expect(customSched.intervalValue).toBe(10);
    expect(customSched.hoursSinceLastService).toBe(16);
    expect(customSched.status).toBe("OVERDUE");
  });

  it("5. Runs idempotent Monthly Fleet Depreciation (Dr 6080 / Cr 1590) and blocks postings into Locked Accounting Periods (423)", async () => {
    // 5a. First run for 2026-12 on Crane: (1,200,000 - 120,000) / 60 = 18,000 SAR/month
    const run1 = await api("POST", "/fleet/depreciation/run", financeMgrAuth, {
      periodMonth: "2026-12",
      equipmentId: ids.craneId,
    });
    expect(run1.status).toBe(201);
    expect(run1.data.postedCount).toBe(1);
    expect(run1.data.totalPostedAmount).toBe(18000);
    expect(run1.data.runs[0].accumulatedAfter).toBe(18000);
    expect(run1.data.runs[0].bookValueAfter).toBe(1182000);

    const depJv = await prisma.journalEntry.findUnique({
      where: { id: run1.data.runs[0].journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(depJv?.totalDebit).toBe(18000);
    expect(depJv?.totalCredit).toBe(18000);
    expect(depJv?.lines.find((l) => l.account.code === "6080")?.debit).toBe(18000);
    expect(depJv?.lines.find((l) => l.account.code === "1590")?.credit).toBe(18000);

    // 5b. Repeat run for same month 2026-12 is 100% idempotent (0 posted, 1 skipped)
    const run2 = await api("POST", "/fleet/depreciation/run", financeMgrAuth, {
      periodMonth: "2026-12",
      equipmentId: ids.craneId,
    });
    expect(run2.status).toBe(201);
    expect(run2.data.postedCount).toBe(0);
    expect(run2.data.skippedCount).toBe(1);

    // 5c. Locked Accounting Period for 2027-01 rejects depreciation GL posting with 423
    const fy = await prisma.fiscalYear.create({
      data: {
        code: `FY27-${suffix}`,
        name: `FY 2027 ${suffix}`,
        startDate: new Date("2027-01-01T00:00:00Z"),
        endDate: new Date("2027-12-31T23:59:59Z"),
        status: "OPEN",
      },
    });
    ids.fiscalYearId = fy.id;

    const lockedP = await prisma.accountingPeriod.create({
      data: {
        fiscalYearId: fy.id,
        name: `2027-01 ${suffix}`,
        periodNumber: 1,
        startDate: new Date("2027-01-01T00:00:00Z"),
        endDate: new Date("2027-01-31T23:59:59Z"),
        isLocked: true,
      },
    });
    ids.lockedPeriodId = lockedP.id;

    const lockedRun = await api("POST", "/fleet/depreciation/run", financeMgrAuth, {
      periodMonth: "2027-01",
      equipmentId: ids.craneId,
    });
    expect(lockedRun.status).toBe(423);
    expect(lockedRun.data.code).toBe("ACCOUNTING_PERIOD_LOCKED");
  });
});
