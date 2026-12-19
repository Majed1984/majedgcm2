import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import fleetRouter from "./routes/fleet";

describe("Fleet Wave F3 — Dual Rates, KSA Compliance & Operator Gates, Site Transfer, Telemetry & True Asset P&L", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let fleetMgrAuth = "";
  let pmAuth = "";
  let coordinatorAuth = "";

  const suffix = `FLTF3-${Date.now().toString().slice(-6)}`;
  const createdUserIds: string[] = [];
  const ids = {
    clientId: "",
    vendorId: "",
    contractId: "",
    projectAId: "",
    projectBId: "",
    craneId: "",
    excavatorId: "",
    hiredInId: "",
    goodOpId: "",
    expiredOpId: "",
    terminatedOpId: "",
    assigAId: "",
    assigBId: "",
    usageId: "",
    fuelId: "",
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
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await res.json().catch(() => null)
      : await res.arrayBuffer();
    return { status: res.status, data, contentType };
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

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin F3", "Admin");
    fleetMgrAuth = await createUniqueUser(`fleet.${suffix}@gcm.test`, "Fleet Manager F3", "Fleet Manager");
    pmAuth = await createUniqueUser(`pm.${suffix}@gcm.test`, "Project Manager F3", "Project Manager");
    coordinatorAuth = await createUniqueUser(
      `coord.${suffix}@gcm.test`,
      "Site Engineer F3",
      "Project Coordinator"
    );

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
        name: `SABIC EPC Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    ids.clientId = client.id;

    const vendor = await prisma.client.create({
      data: {
        code: `VND-${suffix}`,
        name: `Al-Futtaim Heavy Rental Vendor ${suffix}`,
        type: "SUPPLIER",
        status: "ACTIVE",
      },
    });
    ids.vendorId = vendor.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `Jubail Plant EPC ${suffix}`,
        clientId: client.id,
        value: 8000000,
        status: "ACTIVE",
      },
    });
    ids.contractId = contract.id;

    const projectA = await prisma.project.create({
      data: {
        code: `PRJA-${suffix}`,
        title: `Site A — Gas Plant Civil Works ${suffix}`,
        contractId: contract.id,
        status: "IN_PROGRESS",
        contractValue: 2000000,
      },
    });
    ids.projectAId = projectA.id;

    const projectB = await prisma.project.create({
      data: {
        code: `PRJB-${suffix}`,
        title: `Site B — Tank Farm Erection ${suffix}`,
        contractId: contract.id,
        status: "IN_PROGRESS",
        contractValue: 1500000,
      },
    });
    ids.projectBId = projectB.id;

    const futureDate = new Date(Date.now() + 180 * 86400000);
    const pastDate = new Date(Date.now() - 15 * 86400000);

    const goodOp = await prisma.worker.create({
      data: {
        code: `OPG-${suffix}`,
        first_name: "Tariq",
        last_name: "Al-Harbi",
        full_name: `Tariq Al-Harbi ${suffix}`,
        trade: "Crane Operator",
        status: "ACTIVE",
        iqama_expiry: futureDate,
        certifications: {
          create: [
            {
              certType: "TRADE_TUV",
              certNumber: `TUV-${suffix}`,
              expiryDate: futureDate,
              status: "VALID",
            },
          ],
        },
      },
    });
    ids.goodOpId = goodOp.id;

    const expiredOp = await prisma.worker.create({
      data: {
        code: `OPE-${suffix}`,
        first_name: "Faisal",
        last_name: "Al-Otaibi",
        full_name: `Faisal Al-Otaibi ${suffix}`,
        trade: "Crane Operator",
        status: "ACTIVE",
        certifications: {
          create: [
            {
              certType: "TRADE_TUV",
              certNumber: `TUV-EXP-${suffix}`,
              expiryDate: pastDate,
              status: "EXPIRED",
            },
          ],
        },
      },
    });
    ids.expiredOpId = expiredOp.id;

    const terminatedOp = await prisma.worker.create({
      data: {
        code: `OPT-${suffix}`,
        first_name: "Saeed",
        last_name: "Al-Zahrani",
        full_name: `Saeed Al-Zahrani ${suffix}`,
        trade: "Excavator Operator",
        status: "TERMINATED",
      },
    });
    ids.terminatedOpId = terminatedOp.id;
  });

  afterAll(async () => {
    try {
      await prisma.invoiceReadyRecord.deleteMany({
        where: { source_key: { startsWith: "FLEET-USAGE-" }, projectId: { in: [ids.projectAId, ids.projectBId] } },
      });
      await prisma.projectCost.deleteMany({
        where: { projectId: { in: [ids.projectAId, ids.projectBId] } },
      });
      const eqIds = [ids.craneId, ids.excavatorId, ids.hiredInId].filter(Boolean);
      if (eqIds.length > 0) {
        await prisma.equipmentInspection.deleteMany({ where: { equipmentId: { in: eqIds } } });
        await prisma.equipmentFuelLog.deleteMany({ where: { equipmentId: { in: eqIds } } });
        await prisma.equipmentUsage.deleteMany({ where: { equipmentId: { in: eqIds } } });
        await prisma.equipmentMaintenance.deleteMany({ where: { equipmentId: { in: eqIds } } });
        await prisma.equipmentAssignment.deleteMany({ where: { equipmentId: { in: eqIds } } });
        await prisma.equipment.deleteMany({ where: { id: { in: eqIds } } });
      }
      const opIds = [ids.goodOpId, ids.expiredOpId, ids.terminatedOpId].filter(Boolean);
      if (opIds.length > 0) {
        await prisma.workerCertification.deleteMany({ where: { workerId: { in: opIds } } });
        await prisma.worker.deleteMany({ where: { id: { in: opIds } } });
      }
      if (ids.projectAId || ids.projectBId) {
        await prisma.project.deleteMany({ where: { id: { in: [ids.projectAId, ids.projectBId].filter(Boolean) } } });
      }
      if (ids.contractId) await prisma.contract.deleteMany({ where: { id: ids.contractId } });
      if (ids.clientId || ids.vendorId) {
        await prisma.client.deleteMany({ where: { id: { in: [ids.clientId, ids.vendorId].filter(Boolean) } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });

  it("1. Registers dual-rate Owned & Rented-In assets and masks rates for Project Manager", async () => {
    const expiredIso = new Date(Date.now() - 10 * 86400000).toISOString().split("T")[0];
    const futureIso = new Date(Date.now() + 180 * 86400000).toISOString().split("T")[0];

    const craneRes = await api("POST", "/fleet", fleetMgrAuth, {
      code: `CRN-${suffix}`,
      name: "Tadano GR-800EX 80T Crane",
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
      meterHours: 1200,
      tuvCertExpiry: expiredIso,
      insuranceExpiry: futureIso, istimaraExpiry: futureIso,
    });
    expect(craneRes.status).toBe(201);
    expect(craneRes.data.dailyRate).toBe(3200);
    expect(craneRes.data.internalCostRate).toBe(2000);
    ids.craneId = craneRes.data.id;

    const excRes = await api("POST", "/fleet", fleetMgrAuth, {
      code: `EXC-${suffix}`,
      name: "CAT 330D Excavator",
      type: "Crawler Excavator",
      dailyRate: 1800,
      internalCostRate: 1100,
      standardShiftHours: 8,
      meterHours: 500,
      insuranceExpiry: futureIso, istimaraExpiry: futureIso,
    });
    expect(excRes.status).toBe(201);
    ids.excavatorId = excRes.data.id;

    const hiredRes = await api("POST", "/fleet", fleetMgrAuth, {
      code: `HIR-${suffix}`,
      name: "Sub-Hired 50T Crane",
      type: "Mobile Crane",
      dailyRate: 2800,
      internalCostRate: 2200,
      ownershipType: "RENTED_IN",
      vendorId: ids.vendorId,
      vendorDailyRate: 2100,
    });
    expect(hiredRes.status).toBe(201);
    expect(hiredRes.data.ownershipType).toBe("RENTED_IN");
    expect(hiredRes.data.vendorDailyRate).toBe(2100);
    ids.hiredInId = hiredRes.data.id;

    // Fleet Manager sees NON_COMPLIANT status on crane with expired TUV
    const listMgr = await api("GET", "/fleet", fleetMgrAuth);
    expect(listMgr.status).toBe(200);
    const craneRow = listMgr.data.find((x: any) => x.id === ids.craneId);
    expect(craneRow.complianceStatus).toBe("NON_COMPLIANT");
    expect(craneRow.complianceBlockingReasons.length).toBeGreaterThan(0);

    // Project Manager sees masked rates (fleet_rates)
    const listPm = await api("GET", "/fleet", pmAuth);
    expect(listPm.status).toBe(200);
    const cranePm = listPm.data.find((x: any) => x.id === ids.craneId);
    expect(cranePm.dailyRate).toBe("Restricted");
    expect(cranePm.internalCostRate).toBe("Restricted");
    expect(cranePm.purchaseCost).toBe("Restricted");
  });

  it("2. Enforces KSA Compliance Gate & Certified Operator Gate on dispatch", async () => {
    // 2a. Blocked without override due to expired TUV on Crane
    const blockedNoOverride = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentType: "PROJECT",
      projectId: ids.projectAId,
      operatorWorkerId: ids.goodOpId,
      startDate: "2026-12-01",
    });
    expect(blockedNoOverride.status).toBe(409);
    expect(blockedNoOverride.data.code).toBe("COMPLIANCE_EXPIRED");

    // 2b. Non-approver (Project Coordinator) cannot override even with reason
    const blockedCoordOverride = await api("POST", "/fleet/assignments", coordinatorAuth, {
      equipmentId: ids.craneId,
      assignmentType: "PROJECT",
      projectId: ids.projectAId,
      operatorWorkerId: ids.goodOpId,
      startDate: "2026-12-01",
      complianceOverrideReason: "Trying unauthorized override",
    });
    expect([403, 409]).toContain(blockedCoordOverride.status);

    // 2c. Terminated operator is blocked
    const blockedTerm = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.excavatorId,
      assignmentType: "PROJECT",
      projectId: ids.projectAId,
      operatorWorkerId: ids.terminatedOpId,
      startDate: "2026-12-01",
    });
    expect(blockedTerm.status).toBe(400);

    // 2d. Operator with expired TUV cert is blocked
    const blockedExpOp = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.excavatorId,
      assignmentType: "PROJECT",
      projectId: ids.projectAId,
      operatorWorkerId: ids.expiredOpId,
      startDate: "2026-12-01",
    });
    expect(blockedExpOp.status).toBe(409);

    // 2e. Fleet Manager override with justification + inline PRE_DISPATCH inspection succeeds
    const dispatchOk = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentType: "PROJECT",
      projectId: ids.projectAId,
      operatorWorkerId: ids.goodOpId,
      hireMode: "WITH_OPERATOR",
      startDate: "2026-12-01",
      dailyRate: 3200,
      internalCostRate: 2000,
      mobFee: 1500,
      complianceOverrideReason: "HSE approved temporary mobilization pending TUV sticker",
      inspection: {
        meterHours: 1200,
        fuelLevelPct: 90,
        hydraulicsOk: true,
        safetyCertsOk: true,
        fireExtinguisherOk: true,
        lightsAlarmOk: true,
        passed: true,
      },
    });
    expect(dispatchOk.status).toBe(201);
    expect(dispatchOk.data.complianceOverrideReason).toContain("HSE approved");
    expect(dispatchOk.data.operatorWorkerId).toBe(ids.goodOpId);
    ids.assigAId = dispatchOk.data.id;

    // 2f. Double-booking same certified operator on Excavator B is rejected (409 OPERATOR_ALREADY_ASSIGNED)
    const doubleOp = await api("POST", "/fleet/assignments", fleetMgrAuth, {
      equipmentId: ids.excavatorId,
      assignmentType: "PROJECT",
      projectId: ids.projectBId,
      operatorWorkerId: ids.goodOpId,
      startDate: "2026-12-01",
    });
    expect(doubleOp.status).toBe(409);
    expect(doubleOp.data.code).toBe("OPERATOR_ALREADY_ASSIGNED");

    // 2g. Operators endpoint marks goodOp as assigned and expiredOp as ineligible
    const opsRes = await api("GET", "/fleet/operators", fleetMgrAuth);
    expect(opsRes.status).toBe(200);
    const goodRow = opsRes.data.find((o: any) => o.id === ids.goodOpId);
    const expRow = opsRes.data.find((o: any) => o.id === ids.expiredOpId);
    expect(goodRow?.isAssigned).toBe(true);
    expect(goodRow?.eligible).toBe(false);
    expect(expRow?.expiredCerts.length).toBeGreaterThan(0);
    expect(expRow?.eligible).toBe(false);
  });

  it("3. Locks asset status while active assignment exists & generates Gate Pass PDF with inspection", async () => {
    // 3a. Cannot manually force asset status to AVAILABLE while an active assignment exists
    const lockedRes = await api("PUT", `/fleet/${ids.craneId}`, adminAuth, {
      status: "AVAILABLE",
    });
    expect(lockedRes.status).toBe(409);
    expect(lockedRes.data.code).toBe("ASSET_STATUS_LOCKED_BY_ACTIVE_RECORD");

    // 3b. Verify PRE_DISPATCH inspection was persisted
    const inspRes = await api("GET", `/fleet/inspections?assignmentId=${ids.assigAId}`, fleetMgrAuth);
    expect(inspRes.status).toBe(200);
    expect(inspRes.data.length).toBeGreaterThanOrEqual(1);
    expect(inspRes.data[0].inspectionType).toBe("PRE_DISPATCH");
    expect(inspRes.data[0].fuelLevelPct).toBe(90);

    // 3c. Bilingual Dispatch Gate Pass PDF renders cleanly
    const pdfRes = await api("GET", `/fleet/assignments/${ids.assigAId}/dispatch-pdf`, fleetMgrAuth);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.contentType).toContain("application/pdf");
    const header = Buffer.from(pdfRes.data as ArrayBuffer).subarray(0, 5).toString("utf8");
    expect(header).toBe("%PDF-");
  });

  it("4. Logs dual-rate shift with Work/OT/Standby/Breakdown, enforces monotonic meter & 24h cap, and posts dual GL/Billing amounts", async () => {
    // 4a. Monotonic guard: meterEnd < meterStart rejected
    const badMeter = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigAId,
      date: "2026-12-02",
      hoursUsed: 8,
      meterStart: 1200,
      meterEnd: 1190,
    });
    expect(badMeter.status).toBe(400);

    // 4b. Valid shift: 8h Work + 2h OT + 4h Standby + 2h Breakdown (16h total)
    // Internal Cost: 8*(2000/8) + 2*(250*1.25) + 4*(250*0.5) + 0 = 2000 + 625 + 500 = 3125
    // Billable:      8*(3200/8) + 2*(500)      + 4*(1200/8)  + 0 = 3200 + 1000 + 600 = 4800
    const shiftRes = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigAId,
      date: "2026-12-02",
      hoursUsed: 8,
      overtimeHours: 2,
      standbyHours: 4,
      breakdownHours: 2,
      meterStart: 1200,
      meterEnd: 1210,
      status: "SUBMITTED",
    });
    expect(shiftRes.status).toBe(201);
    expect(shiftRes.data.internalCostAmount).toBe(3125);
    expect(shiftRes.data.billableAmount).toBe(4800);
    expect(shiftRes.data.breakdownHours).toBe(2);
    ids.usageId = shiftRes.data.id;

    // Verify Equipment.meterHours advanced to 1210
    const eqAfter = await prisma.equipment.findUnique({ where: { id: ids.craneId } });
    expect(eqAfter?.meterHours).toBe(1210);

    // 4c. Meter rollback below 1210 rejected
    const rollbackRes = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigAId,
      date: "2026-12-03",
      hoursUsed: 4,
      meterStart: 1205,
      meterEnd: 1209,
    });
    expect(rollbackRes.status).toBe(400);

    // 4d. Combined daily 24h capacity check: 16h already logged on 2026-12-02, adding 10h => 26h > 24h blocked (409)
    const capRes = await api("POST", "/fleet/usage", fleetMgrAuth, {
      equipmentId: ids.craneId,
      assignmentId: ids.assigAId,
      date: "2026-12-02",
      hoursUsed: 8,
      overtimeHours: 2,
    });
    expect(capRes.status).toBe(409);
    expect(capRes.data.code).toBe("DAILY_CAPACITY_EXCEEDED");

    // 4e. Approving shift posts ProjectCost = internalCostAmount (3125) & InvoiceReadyRecord = billableAmount (4800)
    const approveRes = await api("PUT", `/fleet/usage/${ids.usageId}`, adminAuth, {
      status: "INVOICE_READY",
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.projectCostPosted).toBe(true);
    expect(approveRes.data.invoiceReadyCreated).toBe(true);

    const pc = await prisma.projectCost.findFirst({ where: { sourceKey: `FLEET-USAGE-${ids.usageId}` } });
    expect(pc).toBeTruthy();
    expect(pc?.actualCost).toBe(3125);

    const irr = await prisma.invoiceReadyRecord.findFirst({ where: { source_key: `FLEET-USAGE-${ids.usageId}` } });
    expect(irr).toBeTruthy();
    expect(irr?.amount).toBe(4800);

    // 4f. State-machine prevents reverting INVOICE_READY back to DRAFT
    const revertRes = await api("PUT", `/fleet/usage/${ids.usageId}`, adminAuth, {
      status: "DRAFT",
    });
    expect(revertRes.status).toBe(400);
  });

  it("5. Executes atomic Site-to-Site Transfer & computes True Asset P&L with depreciation and fuel burn rate", async () => {
    // 5a. Transfer Crane from Site A to Site B atomically
    const xferRes = await api("POST", `/fleet/assignments/${ids.assigAId}/transfer`, fleetMgrAuth, {
      assignmentType: "PROJECT",
      projectId: ids.projectBId,
      operatorWorkerId: ids.goodOpId,
      transferDate: "2026-12-03",
      dailyRate: 3400,
      internalCostRate: 2100,
      complianceOverrideReason: "Site B urgent lift authorized by HSE",
      inspection: {
        meterHours: 1210,
        fuelLevelPct: 75,
        passed: true,
      },
    });
    expect(xferRes.status).toBe(201);
    expect(xferRes.data.closedAssignment.status).toBe("TRANSFERRED");
    expect(xferRes.data.newAssignment.status).toBe("ACTIVE");
    expect(xferRes.data.newAssignment.previousAssignmentId).toBe(ids.assigAId);
    expect(xferRes.data.newAssignment.projectId).toBe(ids.projectBId);
    ids.assigBId = xferRes.data.newAssignment.id;

    // 5b. Log Fuel refill (auto-resolves active assignmentId & operatorWorkerId)
    const fuelRes = await api("POST", "/fleet/fuel-logs", fleetMgrAuth, {
      equipmentId: ids.craneId,
      liters: 160,
      unitPrice: 1.15,
      sourceType: "YARD_STOCK",
      meterReading: 1212,
    });
    expect(fuelRes.status).toBe(201);
    expect(fuelRes.data.assignmentId).toBe(ids.assigBId);
    expect(fuelRes.data.operatorWorkerId).toBe(ids.goodOpId);
    expect(fuelRes.data.sourceType).toBe("YARD_STOCK");
    ids.fuelId = fuelRes.data.id;

    // 5c. Analytics computes trueNetContribution, depreciationCost, and fuelBurnRateLph (160L / 8h = 20 L/hr)
    const analMgr = await api("GET", "/fleet/analytics", fleetMgrAuth);
    expect(analMgr.status).toBe(200);
    const cranePnl = analMgr.data.assetProfitability.find((a: any) => a.id === ids.craneId);
    expect(cranePnl).toBeTruthy();
    expect(cranePnl.depreciationCost).toBeGreaterThan(0);
    expect(cranePnl.fuelBurnRateLph).toBe(20);
    expect(typeof cranePnl.trueNetContribution).toBe("number");

    // 5d. Analytics masks all new monetary columns for Project Manager
    const analPm = await api("GET", "/fleet/analytics", pmAuth);
    expect(analPm.status).toBe(200);
    const cranePnlPm = analPm.data.assetProfitability.find((a: any) => a.id === ids.craneId);
    expect(cranePnlPm.depreciationCost).toBe("Restricted");
    expect(cranePnlPm.trueNetContribution).toBe("Restricted");
  });
});
