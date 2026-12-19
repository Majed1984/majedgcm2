import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, notificationsRouter, maskEntity } from "./utils";
import financeRouter from "./routes/finance";
import salesRouter from "./routes/sales";
import inventoryRouter from "./routes/inventory";
import posRouter from "./routes/pos";
import hrPortalRouter from "./routes/hr-portal";
import projectsRouter from "./routes/projects";
import fleetRouter from "./routes/fleet";
import reportsRouter from "./routes/reports";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Audit Pass B — P1/P2 Operational, Period Locks, Stock Sync, POS, Projects, Fleet & Masking Regressions", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let reviewerAuth = "";
  let salesMgrAuth = "";
  let pmAuth = "";
  let viewerAuth = "";
  const suffix = `PB-${Date.now().toString().slice(-6)}`;

  let clientId = "";
  let whAId = "";
  let whBId = "";
  let matId = "";
  let workerId = "";
  let lockedFyId = "";

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const ensureUser = async (email: string, name: string, role: string) => {
      let u = await prisma.user.findFirst({ where: { role, isActive: true } });
      if (!u) {
        u = await prisma.user.create({
          data: { email, name, role, passwordHash: "test-hash", isActive: true },
        });
      }
      return `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    };

    reviewerAuth = await ensureUser(`reviewer.${suffix}@gcm.test`, "Finance PB", "Finance Manager");
    adminAuth = await ensureUser(`admin.${suffix}@gcm.test`, "Admin PB", "Admin");
    salesMgrAuth = await ensureUser(`salesmgr.${suffix}@gcm.test`, "Sales Manager PB", "Sales Manager");
    pmAuth = await ensureUser(`pm.${suffix}@gcm.test`, "Project Manager PB", "Project Manager");
    viewerAuth = await ensureUser(`viewer.${suffix}@gcm.test`, "Viewer PB", "Viewer");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/finance", financeRouter);
    app.use("/api/sales", salesRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/pos", posRouter);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/reports", reportsRouter);
    app.use("/api/notifications", notificationsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const cli = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Pass B Client ${suffix}`,
        type: "CLIENT",
        vatNumber: `311${Date.now().toString().slice(-11)}3`,
        crNumber: `2050${Date.now().toString().slice(-6)}`,
        city: "Yanbu",
        country: "SA",
        creditLimit: 500000,
      },
    });
    clientId = cli.id;

    const whA = await prisma.warehouse.create({
      data: { code: `WHA-${suffix}`, name: `Pass B Main WH ${suffix}`, location: "Yanbu", isDefault: false, isActive: true },
    });
    const whB = await prisma.warehouse.create({
      data: { code: `WHB-${suffix}`, name: `Pass B Empty Branch ${suffix}`, location: "Dammam", isDefault: false, isActive: true },
    });
    whAId = whA.id;
    whBId = whB.id;

    const mat = await prisma.material.create({
      data: {
        code: `MAT-${suffix}`,
        name: `Pass B Valve Assembly ${suffix}`,
        itemType: "PRODUCT",
        category: "Valves",
        quantity: 50,
        minStock: 5,
        unitCost: 100,
        sellingPrice: 150,
        unit: "PCS",
        taxCategoryCode: "S",
        vatRate: 0.15,
      },
    });
    matId = mat.id;

    await prisma.warehouseStock.create({
      data: { warehouseId: whAId, materialId: matId, quantity: 50, reservedQuantity: 0, avgUnitCost: 100 },
    });

    const worker = await prisma.worker.create({
      data: {
        code: `WRK-${suffix}`,
        first_name: "Khalid",
        last_name: `PassB ${suffix}`,
        full_name: `Khalid PassB ${suffix}`,
        trade: "Technician",
        status: "ACTIVE",
        base_salary: 6000,
        hourly_rate: 30,
        overtime_rate: 45,
      },
    });
    workerId = worker.id;
  });

  afterAll(async () => {
    if (lockedFyId) {
      await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: lockedFyId } }).catch(() => {});
      await prisma.fiscalYear.delete({ where: { id: lockedFyId } }).catch(() => {});
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("B1. Enforces HTTP 423 Accounting Period Lock across Payments, POS, Delivery Note COGS, Inventory Adjustments & Worker Loans", async () => {
    // Create an isolated locked period for March 2018
    const existingFy = await prisma.fiscalYear.findFirst({ where: { code: "FY-2018" } });
    if (existingFy) {
      await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: existingFy.id } });
      await prisma.fiscalYear.delete({ where: { id: existingFy.id } });
    }
    const fy = await prisma.fiscalYear.create({
      data: {
        code: "FY-2018",
        name: "Fiscal Year 2018",
        startDate: new Date("2018-01-01T00:00:00.000Z"),
        endDate: new Date("2018-12-31T23:59:59.999Z"),
        status: "OPEN",
        periods: {
          create: [
            {
              periodNumber: 3,
              name: "2018-03",
              startDate: new Date("2018-03-01T00:00:00.000Z"),
              endDate: new Date("2018-03-31T23:59:59.999Z"),
              isLocked: true,
            },
          ],
        },
      },
    });
    lockedFyId = fy.id;
    const lockedDate = "2018-03-15T12:00:00.000Z";

    // 1. Invoice Payment -> 423
    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-LCK-${suffix}`, createdAt: new Date("2018-01-01"),
        clientId,
        amount: 1000,
        vatAmount: 150,
        grossAmount: 1150,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
      },
    });
    const payRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ idempotencyKey:"locked-date", amount: 500, paymentDate: lockedDate }),
    });
    expect(payRes.status).toBe(423);

    // 2. Inventory Adjustment -> 423
    const adjRes = await fetch(`${baseUrl}/inventory/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: matId,
        warehouseId: whAId,
        adjustmentType: "DAMAGED",
        quantityDelta: -1,
        reason: "Locked period test",
        entryDate: lockedDate,
      }),
    });
    expect(adjRes.status).toBe(423);

    // 3. Worker Loan -> 423
    const loanRes = await fetch(`${baseUrl}/hr/loans`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId,
        loanType: "ADVANCE",
        principalAmount: 1000,
        monthlyInstallment: 500,
        reason: "Locked period loan test",
        entryDate: lockedDate,
      }),
    });
    expect(loanRes.status).toBe(423);

    // 4. POS Sale -> 423
    const openPosRes = await fetch(`${baseUrl}/pos/sessions/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ warehouseId: whAId, openingCash: 200, cashierName: `LockCashier ${suffix}` }),
    });
    expect(openPosRes.status).toBe(201);
    const posSession = await openPosRes.json();

    // POS ignores the client date. Lock the actual server posting window.
    const serverPeriod = await prisma.accountingPeriod.create({ data: {
      fiscalYearId: fy.id, periodNumber: 4, name: "Server time lock",
      startDate: new Date(Date.now()-60000), endDate: new Date(Date.now()+60000), isLocked: true
    } });
    const posSaleRes = await fetch(`${baseUrl}/pos/sales`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        sessionId: posSession.id,
        entryDate: lockedDate,
        items: [{ materialId: matId, description: "Valve", quantity: 1, unitPrice: 150 }],
        payments: [{ paymentMethod: "CASH", amount: 172.5 }],
      }),
    });
    await prisma.accountingPeriod.delete({ where: {id:serverPeriod.id} });
    expect(posSaleRes.status).toBe(423);

    // Close the shift cleanly
    await fetch(`${baseUrl}/pos/sessions/${posSession.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: reviewerAuth },
      body: JSON.stringify({ countedCash: 200 }),
    });

    // 5. Delivery Note COGS Dispatch -> 423
    const soRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whAId,
        items: [{ materialId: matId, description: "Valve", quantity: 2, unitPrice: 150 }],
      }),
    });
    const so = await soRes.json();
    await fetch(`${baseUrl}/sales/orders/${so.id}/confirm`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({}),
    });
    const dnRes = await fetch(`${baseUrl}/sales/delivery-notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ salesOrderId: so.id }),
    });
    const dn = await dnRes.json();
    const dispRes = await fetch(`${baseUrl}/sales/delivery-notes/${dn.id}/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ entryDate: lockedDate }),
    });
    expect(dispRes.status).toBe(423);

    // Cancel SO to release its reservation cleanly
    await fetch(`${baseUrl}/sales/orders/${so.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Cleanup after period-lock check" }),
    });
  });

  it("B2. Prevents phantom warehouse stock cloning across branches & decrements Equity 3010 on OPENING_BALANCE decrease", async () => {
    // Attempt to confirm a Sales Order in whB (which has 0 stock, while whA has 50)
    const soRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whBId,
        items: [{ materialId: matId, description: "Valve from empty branch", quantity: 5, unitPrice: 150 }],
      }),
    });
    expect(soRes.status).toBe(201);
    const so = await soRes.json();

    const confirmRes = await fetch(`${baseUrl}/sales/orders/${so.id}/confirm`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({}),
    });
    expect(confirmRes.status).toBe(409);

    // Equity 3010 sign check on OPENING_BALANCE decrease (-5 @ SAR 100 = SAR 500)
    const eqBefore = await prisma.account.findUnique({ where: { code: "3010" } });
    const invBefore = await prisma.account.findUnique({ where: { code: "1300" } });

    const adjRes = await fetch(`${baseUrl}/inventory/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: matId,
        warehouseId: whAId,
        adjustmentType: "OPENING_BALANCE",
        quantityDelta: -5,
        unitCost: 100,
        reason: "Correct overstated opening balance",
      }),
    });
    expect(adjRes.status).toBe(201);

    const eqAfter = await prisma.account.findUnique({ where: { code: "3010" } });
    const invAfter = await prisma.account.findUnique({ where: { code: "1300" } });
    expect(Number(((eqAfter!.balance - eqBefore!.balance)).toFixed(2))).toBe(-500);
    expect(Number(((invAfter!.balance - invBefore!.balance)).toFixed(2))).toBe(-500);
  });

  it("B3. Blocks SO + DN double-invoicing (409), releases stock on SO cancel, and protects POS closed-shift / MADA expectedCash", async () => {
    // 1. Confirm SO then cancel -> reservedQuantity returns to 0
    const soCancelRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whAId,
        items: [{ materialId: matId, description: "Cancel Test", quantity: 10, unitPrice: 150 }],
      }),
    });
    const soCancel = await soCancelRes.json();
    const conf1 = await fetch(`${baseUrl}/sales/orders/${soCancel.id}/confirm`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({}),
    });
    expect(conf1.status).toBe(200);
    const wsReserved = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whAId, materialId: matId } },
    });
    expect(wsReserved?.reservedQuantity).toBe(10);

    const cancelRes = await fetch(`${baseUrl}/sales/orders/${soCancel.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Client postponed" }),
    });
    expect(cancelRes.status).toBe(200);
    const wsAfterCancel = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whAId, materialId: matId } },
    });
    expect(wsAfterCancel?.reservedQuantity).toBe(0);

    // 2. Confirm SO -> Dispatch DN -> Invoice 100% from SO -> Attempt to invoice DN -> 409 Conflict
    const so2Res = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whAId,
        items: [{ materialId: matId, description: "Double Invoice Guard", quantity: 5, unitPrice: 200 }],
      }),
    });
    const so2 = await so2Res.json();
    await fetch(`${baseUrl}/sales/orders/${so2.id}/confirm`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({}),
    });
    const dn2Res = await fetch(`${baseUrl}/sales/delivery-notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ salesOrderId: so2.id, autoDispatch: true }),
    });
    expect(dn2Res.status).toBe(201);
    const dn2 = await dn2Res.json();

    const soInvRes = await fetch(`${baseUrl}/sales/orders/${so2.id}/generate-invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ partialPercentage: 100 }),
    });
    expect(soInvRes.status).toBe(201);

    const dnDoubleInvRes = await fetch(`${baseUrl}/sales/delivery-notes/${dn2.id}/generate-invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({}),
    });
    expect(dnDoubleInvRes.status).toBe(409);

    // 3. POS: 100% MADA sale -> close shift -> refund -> closed shift expectedCash stays 500
    const shiftOpen = await fetch(`${baseUrl}/pos/sessions/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ warehouseId: whAId, openingCash: 500, cashierName: `MadaCashier ${suffix}` }),
    });
    const shift = await shiftOpen.json();
    const madaSaleRes = await fetch(`${baseUrl}/pos/sales`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        sessionId: shift.id,
        items: [{ materialId: matId, description: "Valve MADA", quantity: 1, unitPrice: 100 }],
        payments: [{ paymentMethod: "MADA", amount: 172.5, reference: "MADA-001" }],
      }),
    });
    expect(madaSaleRes.status).toBe(201);
    const madaSale = await madaSaleRes.json();

    const shiftClose = await fetch(`${baseUrl}/pos/sessions/${shift.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: reviewerAuth },
      body: JSON.stringify({ countedCash: 500 }),
    });
    expect(shiftClose.status).toBe(200);
    expect((await shiftClose.json()).expectedCash).toBe(500);

    const madaRefund = await fetch(`${baseUrl}/pos/sales/${madaSale.id}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Customer card reversal" }),
    });
    expect(madaRefund.status).toBe(200);

    const closedShiftCheck = await prisma.posSession.findUnique({ where: { id: shift.id } });
    expect(closedShiftCheck?.expectedCash).toBe(500);
  });

  it("B4. Rejects forged milestone/stage approval fields for non-approvers, rolls up project progress, and supports PUT /api/fleet/:id", async () => {
    const proj = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Pass B Project ${suffix}`,
        clientId,
        status: "ACTIVE",
        progress: 0,
      },
    });

  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:proj.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});
    const ms = await prisma.milestone.create({
      data: {
        code: `MS-${suffix}`,
        projectId: proj.id,
        name: "Foundation Works",
        weight: 50,
        progress: 0,
        approvedProgress: 0,
        approvalStatus: "PENDING",
      },
    });

    // Project Manager (has projects:edit, NOT projects:approve) tries to forge approvalStatus & approvedProgress
    const msUpdateRes = await fetch(`${baseUrl}/projects/${proj.id}/milestones/${ms.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        progress: 80,
        approvedProgress: 80,
        approvalStatus: "APPROVED",
        invoiceStatus: "INVOICED",
        actualCost: 999999,
      }),
    });
    expect(msUpdateRes.status).toBe(400);
    const validProgress=await fetch(`${baseUrl}/projects/${proj.id}/milestones/${ms.id}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:pmAuth},body:JSON.stringify({progress:80})});
    expect(validProgress.status).toBe(200);
    const updatedMs = await validProgress.json();
    expect(updatedMs.progress).toBe(80);
    expect(updatedMs.approvedProgress).toBe(0);
    expect(updatedMs.approvalStatus).toBe("PENDING");
    expect(updatedMs.invoiceStatus).toBe("UNINVOICED");

    // Parent project progress rolled up: 80% * 50% weight = 40%
    const refreshedProj = await prisma.project.findUnique({ where: { id: proj.id } });
    expect(refreshedProj?.progress).toBe(40);

    // Fleet PUT /api/fleet/:id
    const eq = await prisma.equipment.create({
      data: { code: `EQ-${suffix}`, name: "Old Excavator", type: "Earthmoving", dailyRate: 1200, status: "AVAILABLE" },
    });
    const fleetPutRes = await fetch(`${baseUrl}/fleet/${eq.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: "CAT 320D Excavator", dailyRate: 1450, status: "MAINTENANCE" }),
    });
    expect(fleetPutRes.status).toBe(200);
    const updatedEq = await fleetPutRes.json();
    expect(updatedEq.name).toBe("CAT 320D Excavator");
    expect(updatedEq.dailyRate).toBe(1450);
    expect(updatedEq.status).toBe("MAINTENANCE");
  });

  it("B5. Enforces notification role isolation, fixes Sales Manager self-masking, and gates/masks Executive Report poTotal", async () => {
    // 1. Cross-role notification dismissal blocked (403)
    const notif = await prisma.notification.create({
      data: {
        code: `NOTIF-${suffix}`,
        role: "Finance Manager",
        title: "Finance Only Alert",
        message: "Confidential treasury notice",
      },
    });
    const crossReadRes = await fetch(`${baseUrl}/notifications/${notif.id}/read`, {
      method: "POST",
      headers: { Authorization: salesMgrAuth },
    });
    expect(crossReadRes.status).toBe(403);

    // 2. Sales Manager is NOT self-masked on Sales Orders, but IS masked on PO items & WAC valuation
    const salesOrderSample = { id: "so-1", code: "SO-1", subtotal: 1000, unitPrice: 200, wacUnitCost: 110 };
    const maskedSalesOrder = maskEntity(salesOrderSample, "Sales Manager");
    expect(maskedSalesOrder.subtotal).toBe(1000);
    expect(maskedSalesOrder.unitPrice).toBe(200);
    expect(maskedSalesOrder.wacUnitCost).toBe("Restricted");

    const poItemSample = { id: "poi-1", poId: "po-1", unitPrice: 80, subtotal: 800 };
    const maskedPoItem = maskEntity(poItemSample, "Sales Manager");
    expect(maskedPoItem.unitPrice).toBe("Restricted");
    expect(maskedPoItem.subtotal).toBe("Restricted");

    // 3. Executive report blocked for non-executive Viewer (403)
    const execDeniedRes = await fetch(`${baseUrl}/reports/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: viewerAuth },
      body: JSON.stringify({ reportType: "executive", format: "csv" }),
    });
    expect(execDeniedRes.status).toBe(403);
  });
});
