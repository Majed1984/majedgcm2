import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import fleetRouter from "./routes/fleet";

describe("Fleet Phase F1 & F2 — Commercial Rentals, ProjectCost, Masking, Real PM, Analytics & Gate Pass PDF", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let fleetMgrAuth = "";
  let pmAuth = "";

  const suffix = `FLTF12-${Date.now().toString().slice(-6)}`;
  const ids = {
    clientId: "",
    contractId: "",
    projectId: "",
    craneId: "",
    excavatorId: "",
    tempEqId: "",
    projectAssigId: "",
    rentalAssigId: "",
    projectUsageId: "",
    rentalUsageId: "",
    rejectedUsageId: "",
    maintId: "",
  };
  const createdUserIds: string[] = [];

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

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin Fleet", "Admin");
    fleetMgrAuth = await createUniqueUser(
      `fleet.${suffix}@gcm.test`,
      "Fleet Manager F12",
      "Fleet Manager"
    );
    pmAuth = await createUniqueUser(
      `pm.${suffix}@gcm.test`,
      "Project Manager F12",
      "Project Manager"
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
        name: `Aramco Plant Hire Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    ids.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `Industrial EPC Contract ${suffix}`,
        clientId: client.id,
        value: 5000000,
        status: "ACTIVE",
      },
    });
    ids.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Jubail Pipeline Extension ${suffix}`,
        contractId: contract.id,
        status: "IN_PROGRESS",
      },
    });
    ids.projectId = project.id;
    for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-ASSIGNMENT"}});
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const eqIds = [ids.craneId, ids.excavatorId, ids.tempEqId].filter(Boolean);
    const usageIds = [ids.projectUsageId, ids.rentalUsageId, ids.rejectedUsageId].filter(Boolean);

    if (usageIds.length > 0) {
      const sourceKeys = usageIds.map((id) => `FLEET-USAGE-${id}`);
      await prisma.invoiceReadyRecord.deleteMany({ where: { source_key: { in: sourceKeys } } });
      await prisma.projectCost.deleteMany({ where: { sourceKey: { in: sourceKeys } } });
      await prisma.equipmentUsage.deleteMany({ where: { id: { in: usageIds } } });
    }
    if (eqIds.length > 0) {
      await prisma.equipmentMaintenance.deleteMany({ where: { equipmentId: { in: eqIds } } });
      await prisma.equipmentAssignment.deleteMany({ where: { equipmentId: { in: eqIds } } });
      await prisma.equipmentUsage.deleteMany({ where: { equipmentId: { in: eqIds } } });
      await prisma.equipment.deleteMany({ where: { id: { in: eqIds } } });
    }
    if (ids.projectId) {
      await prisma.project.deleteMany({ where: { id: ids.projectId } });
    }
    if (ids.contractId) {
      await prisma.contract.deleteMany({ where: { id: ids.contractId } });
    }
    if (ids.clientId) {
      await prisma.client.deleteMany({ where: { id: ids.clientId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("F1.1 Honors custom equipment codes, prevents duplicates, masks fleet_rates for PM, and supports safe delete", async () => {
    const customCode = `CRN-${suffix}`;
    const res1 = await fetch(`${baseUrl}/fleet`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        code: customCode,
        istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), fahasExpiry: new Date("2035-01-01"),
        name: `Tadano 50T Mobile Crane ${suffix}`,
        type: "Mobile Crane",
        dailyRate: 2000,
      }),
    });
    expect(res1.status).toBe(201);
    const crane = await res1.json();
    expect(crane.code).toBe(customCode);
    expect(crane.dailyRate).toBe(2000);
    ids.craneId = crane.id;

    // Duplicate custom code -> 409
    const dupRes = await fetch(`${baseUrl}/fleet`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        code: customCode,
        name: "Duplicate Crane",
        type: "Mobile Crane",
        dailyRate: 1800,
      }),
    });
    expect(dupRes.status).toBe(409);

    // Auto-generated code when omitted
    const res2 = await fetch(`${baseUrl}/fleet`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), fahasExpiry: new Date("2035-01-01"),
        name: `CAT 330 Excavator ${suffix}`,
        type: "Crawler Excavator",
        dailyRate: 1800,
      }),
    });
    expect(res2.status).toBe(201);
    const exc = await res2.json();
    expect(exc.code).toMatch(/^EQ-/);
    ids.excavatorId = exc.id;

    // Masking check: Project Manager must see "Restricted" for dailyRate
    const pmListRes = await fetch(`${baseUrl}/fleet`, {
      headers: { Authorization: pmAuth },
    });
    expect(pmListRes.status).toBe(200);
    const pmList = await pmListRes.json();
    const pmCrane = pmList.find((e: any) => e.id === ids.craneId);
    expect(pmCrane.dailyRate).toBe("Restricted");

    // Temp asset create + safe delete
    const tempRes = await fetch(`${baseUrl}/fleet`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `Temp Generator ${suffix}`,
        type: "Power Generator",
        dailyRate: 500,
      }),
    });
    const tempEq = await tempRes.json();
    ids.tempEqId = tempEq.id;

    const delRes = await fetch(`${baseUrl}/fleet/${tempEq.id}`, {
      method: "DELETE",
      headers: { Authorization: fleetMgrAuth },
    });
    expect(delRes.status).toBe(200);
    ids.tempEqId = "";
  });

  it("F1.2 Enforces transactional double-booking guard, validates rental clientId, and auto-stamps endDate on return", async () => {
    // Reject RENTAL without clientId
    const badRental = await fetch(`${baseUrl}/fleet/assignments`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.craneId,
        assignmentType: "RENTAL",
        startDate: "2026-10-01",
        dailyRate: 2500,
      }),
    });
    expect(badRental.status).toBe(400);

    // Mobilize crane to Project at agreed rate 3200/day
    const mobRes = await fetch(`${baseUrl}/fleet/assignments`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.craneId,
        assignmentType: "PROJECT",
        projectId: ids.projectId,
        startDate: "2026-10-01",
        dailyRate: 3200,
      }),
    });
    expect(mobRes.status).toBe(201);
    const assig = await mobRes.json();
    ids.projectAssigId = assig.id;
    expect(assig.status).toBe("ACTIVE");

    // Double-booking attempt must fail with 400 EQUIPMENT_UNAVAILABLE
    const doubleBook = await fetch(`${baseUrl}/fleet/assignments`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.craneId,
        assignmentType: "RENTAL",
        clientId: ids.clientId,
        startDate: "2026-10-02",
        dailyRate: 3500,
      }),
    });
    expect(doubleBook.status).toBe(400);
    const dblBody = await doubleBook.json();
    expect(dblBody.code).toBe("EQUIPMENT_UNAVAILABLE");

    // Delete asset while active assignment exists must fail with 400
    const blockedDel = await fetch(`${baseUrl}/fleet/${ids.craneId}`, {
      method: "DELETE",
      headers: { Authorization: fleetMgrAuth },
    });
    expect(blockedDel.status).toBe(400);
  });

  it("F1.3 Prices usage from active assignment rate, enforces SoD on approval, and idempotently posts ProjectCost + InvoiceReadyRecord", async () => {
    // Log 8 hours on crane (active assignment dailyRate = 3200 -> 8 * (3200/8) = 3200)
    const logRes = await fetch(`${baseUrl}/fleet/usage`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.craneId,
        projectId: ids.projectId,
        date: "2026-10-15",
        hoursUsed: 8,
        operatorName: "Tariq Al-Qahtani",
        status: "SUBMITTED",
      }),
    });
    expect(logRes.status).toBe(201);
    const usage = await logRes.json();
    ids.projectUsageId = usage.id;
    expect(usage.status).toBe("SUBMITTED");
    expect(usage.cost).toBe(3200);

    // SoD: Project Manager lacks fleet.approve -> 403 Forbidden
    const pmApprove = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method: "PUT",
      headers: { Authorization: pmAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "INVOICE_READY" }),
    });
    expect(pmApprove.status).toBe(403);

    // Fleet Manager approves -> posts ProjectCost AND InvoiceReadyRecord
    const selfApproval = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method:"PUT",headers:{Authorization:fleetMgrAuth,"Content-Type":"application/json"},body:JSON.stringify({status:"APPROVED"}),
    });
    expect(selfApproval.status).toBe(403);
    const approveRes = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method: "PUT",
      headers: { Authorization: adminAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "INVOICE_READY" }),
    });
    expect(approveRes.status).toBe(200);
    const approved = await approveRes.json();
    expect(approved.projectCostPosted).toBe(true);
    expect(approved.invoiceReadyCreated).toBe(true);

    const sourceKey = `FLEET-USAGE-${usage.id}`;
    const pcRows = await prisma.projectCost.findMany({ where: { sourceKey } });
    expect(pcRows.length).toBe(1);
    expect(pcRows[0].category).toBe("Equipment");
    expect(pcRows[0].sourceModule).toBe("FLEET");
    expect(pcRows[0].actualCost).toBe(3200);

    const irrRows = await prisma.invoiceReadyRecord.findMany({ where: { source_key: sourceKey } });
    expect(irrRows.length).toBe(1);
    expect(irrRows[0].amount).toBe(3200);
    expect(irrRows[0].clientId).toBe(ids.clientId);

    // Re-approving stays 100% idempotent (no duplicate ProjectCost / InvoiceReadyRecord)
    const repeatRes = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method: "PUT",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "INVOICE_READY" }),
    });
    expect(repeatRes.status).toBe(200);
    const pcRowsAfter = await prisma.projectCost.findMany({ where: { sourceKey } });
    const irrRowsAfter = await prisma.invoiceReadyRecord.findMany({ where: { source_key: sourceKey } });
    expect(pcRowsAfter.length).toBe(1);
    expect(irrRowsAfter.length).toBe(1);

    // Return crane assignment -> auto-stamps endDate and sets equipment AVAILABLE
    const retRes = await fetch(`${baseUrl}/fleet/assignments/${ids.projectAssigId}`, {
      method: "PUT",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "RETURNED" }),
    });
    expect(retRes.status).toBe(200);
    const returned = await retRes.json();
    expect(returned.endDate).toBeTruthy();

    const craneAfter = await prisma.equipment.findUnique({ where: { id: ids.craneId } });
    expect(craneAfter?.status).toBe("AVAILABLE");
  });

  it("F1.4 Generates ZATCA InvoiceReadyRecord for External Commercial Client Rentals and supports Reject flow", async () => {
    // Mobilize excavator as external RENTAL to client at 2400/day
    const rentRes = await fetch(`${baseUrl}/fleet/assignments`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.excavatorId,
        assignmentType: "RENTAL",
        clientId: ids.clientId,
        startDate: "2026-10-10",
        dailyRate: 2400,
      }),
    });
    expect(rentRes.status).toBe(201);
    const rentAssig = await rentRes.json();
    ids.rentalAssigId = rentAssig.id;

    // Log 4 hours (projectId = null -> external rental at 2400/8 = 300/hr -> cost 1200)
    const logRes = await fetch(`${baseUrl}/fleet/usage`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.excavatorId,
        date: "2026-10-16",
        hoursUsed: 4,
        operatorName: "Sami Al-Otaibi",
        status: "SUBMITTED",
      }),
    });
    expect(logRes.status).toBe(201);
    const rentalUsage = await logRes.json();
    ids.rentalUsageId = rentalUsage.id;
    expect(rentalUsage.projectId).toBeNull();
    expect(rentalUsage.cost).toBe(1200);

    // Approve external rental usage -> MUST create InvoiceReadyRecord with clientId & sourceType = fleet_rental
    const approveRes = await fetch(`${baseUrl}/fleet/usage/${rentalUsage.id}`, {
      method: "PUT",
      headers: { Authorization: adminAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "INVOICE_READY" }),
    });
    expect(approveRes.status).toBe(200);
    const approved = await approveRes.json();
    expect(approved.invoiceReadyCreated).toBe(true);

    const rentalIrr = await prisma.invoiceReadyRecord.findFirst({
      where: { source_key: `FLEET-USAGE-${rentalUsage.id}` },
    });
    expect(rentalIrr).toBeTruthy();
    expect(rentalIrr?.clientId).toBe(ids.clientId);
    expect(rentalIrr?.sourceType).toBe("fleet_rental");
    expect(rentalIrr?.amount).toBe(1200);

    // Reject flow creates zero InvoiceReadyRecord
    const draftRes = await fetch(`${baseUrl}/fleet/usage`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.excavatorId,
        date: "2026-10-17",
        hoursUsed: 2,
        status: "SUBMITTED",
      }),
    });
    const draftUsage = await draftRes.json();
    ids.rejectedUsageId = draftUsage.id;

    const rejRes = await fetch(`${baseUrl}/fleet/usage/${draftUsage.id}`, {
      method: "PUT",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "REJECTED" }),
    });
    expect(rejRes.status).toBe(200);
    const rejIrr = await prisma.invoiceReadyRecord.findFirst({
      where: { source_key: `FLEET-USAGE-${draftUsage.id}` },
    });
    expect(rejIrr).toBeNull();
  });

  it("F1.5 Computes real history-based PM schedules with zero GET mutations and masks maintenance spend", async () => {
    const beforeCount = await prisma.equipmentMaintenance.count();
    const getMaint = await fetch(`${baseUrl}/fleet/maintenance`, {
      headers: { Authorization: pmAuth },
    });
    expect(getMaint.status).toBe(200);
    const afterCount = await prisma.equipmentMaintenance.count();
    expect(afterCount).toBe(beforeCount);

    // Create completed maintenance on crane on 2026-01-01 (parts 500 + labor 700 = 1200)
    const createMaint = await fetch(`${baseUrl}/fleet/maintenance`, {
      method: "POST",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        equipmentId: ids.craneId,
        serviceType: "INSPECTION_SAFETY",
        priority: "HIGH",
        status: "SCHEDULED",
        title: `TUV 6-Month Crane Load Test ${suffix}`,
        scheduledDate: "2026-01-01",
        partsCost: 500,
        laborCost: 700,
        updateEquipmentStatus: false,
      }),
    });
    expect(createMaint.status).toBe(201);
    const maint = await createMaint.json();
    ids.maintId = maint.id;
    expect(maint.totalCost).toBe(1200);

    // Complete WO with completedDate 2026-01-01 -> Crane 180-day interval -> nextDueDate = 2026-06-30
    const compRes = await fetch(`${baseUrl}/fleet/maintenance/${maint.id}`, {
      method: "PUT",
      headers: { Authorization: fleetMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "COMPLETED", completedDate: "2026-01-01" }),
    });
    expect(compRes.status).toBe(200);

    const schRes = await fetch(`${baseUrl}/fleet/maintenance/schedules`, {
      headers: { Authorization: fleetMgrAuth },
    });
    expect(schRes.status).toBe(200);
    const schedules = await schRes.json();
    const craneSch = schedules.find((s: any) => s.equipmentId === ids.craneId);
    expect(craneSch).toBeTruthy();
    expect(craneSch.lastServiceDate).toBe("2026-01-01");
    expect(craneSch.nextDueDate).toBe("2026-06-30");

    // Masked PM role sees "Restricted" on maintenance stats totalMaintenanceSpend
    const pmStats = await fetch(`${baseUrl}/fleet/maintenance/stats`, {
      headers: { Authorization: pmAuth },
    });
    expect(pmStats.status).toBe(200);
    const pmStatsJson = await pmStats.json();
    expect(pmStatsJson.totalMaintenanceSpend).toBe("Restricted");
  });

  it("F2.1 Computes live Asset P&L analytics (/analytics) with smart categories and role masking", async () => {
    const res = await fetch(`${baseUrl}/fleet/analytics`, {
      headers: { Authorization: fleetMgrAuth },
    });
    expect(res.status).toBe(200);
    const data = await res.json();

    const cranePnl = data.assetProfitability.find((a: any) => a.id === ids.craneId);
    expect(cranePnl).toBeTruthy();
    expect(cranePnl.category).toBe("Lifting & Cranes");
    expect(cranePnl.revenueEarned).toBe(3200);
    expect(cranePnl.maintenanceSpend).toBe(1200);
    expect(cranePnl.netContribution).toBe(2000);

    // PM role gets masked financial totals
    const pmRes = await fetch(`${baseUrl}/fleet/analytics`, {
      headers: { Authorization: pmAuth },
    });
    expect(pmRes.status).toBe(200);
    const pmData = await pmRes.json();
    expect(pmData.summary.netFleetContribution).toBe("Restricted");
    const pmCrane = pmData.assetProfitability.find((a: any) => a.id === ids.craneId);
    expect(pmCrane.revenueEarned).toBe("Restricted");
    expect(pmCrane.maintenanceSpend).toBe("Restricted");
    expect(pmCrane.netContribution).toBe("Restricted");
  });

  it("F2.2 Generates printable Bilingual Equipment Dispatch Gate Pass PDF", async () => {
    const pdfRes = await fetch(`${baseUrl}/fleet/assignments/${ids.rentalAssigId}/dispatch-pdf`, {
      headers: { Authorization: adminAuth },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
    const buf = Buffer.from(await pdfRes.arrayBuffer());
    expect(buf.slice(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
  });
});
