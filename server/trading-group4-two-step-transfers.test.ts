import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("trading-group4-two-step-transfers");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, roundHalala, JWT_SECRET } from "./utils";
import inventoryRouter from "./routes/inventory";
import salesRouter from "./routes/sales";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Trading Workflow Group 4 — Two-Step Stock Transfers with In-Transit State (Gap C)", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `G4-${Date.now().toString().slice(-6)}`;

  let adminAuth = "";
  let officerAAuth = "";
  let officerBAuth = "";
  let financeAuth = "";
  let salespersonAuth = "";

  let whSource: any;
  let whDest: any;
  let client: any;

  const api = async (
    method: string,
    path: string,
    auth: string,
    body?: any,
    extraHeaders?: Record<string, string>
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
        ...(extraHeaders || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };

  /** Computes net GL debit balance (sum(debit) - sum(credit)) across POSTED JEs for an account code. */
  const getAccountNetDebit = async (code: string): Promise<number> => {
    const agg = await prisma.journalEntryLine.aggregate({
      where: {
        account: { code },
        journalEntry: { status: "POSTED" },
      },
      _sum: { debit: true, credit: true },
    });
    return roundHalala(Number(agg._sum.debit || 0) - Number(agg._sum.credit || 0));
  };

  /** Computes exact subledger valuation: sum(WarehouseStock.quantity * avgUnitCost) + sum(StockInTransit.inTransitQuantity * unitCost). */
  const getSubledgerValuation = async (materialId?: string) => {
    const [whRows, transitRows] = await Promise.all([
      prisma.warehouseStock.findMany({ where: materialId ? { materialId } : undefined }),
      prisma.stockInTransit.findMany({
        where: {
          ...(materialId ? { materialId } : {}),
          inTransitQuantity: { gt: 0 },
        },
      }),
    ]);
    const onHandVal = roundHalala(
      whRows.reduce((s, r) => s + Number(r.quantity || 0) * Number(r.avgUnitCost || 0), 0)
    );
    const inTransitVal = roundHalala(
      transitRows.reduce((s, r) => s + Number(r.inTransitQuantity || 0) * Number(r.unitCost || 0), 0)
    );
    return {
      onHandVal,
      inTransitVal,
      totalVal: roundHalala(onHandVal + inTransitVal),
    };
  };

  /** Creates a material and funds opening balance via POST /api/inventory/adjustments so 1300 GL matches subledger exactly. */
  const seedStockWithOpeningGl = async (
    code: string,
    name: string,
    placements: Array<{ warehouseId: string; quantity: number; unitCost: number }>
  ) => {
    const mat = await prisma.material.create({
      data: {
        code,
        name,
        itemType: "PRODUCT",
        category: "Industrial",
        quantity: 0,
        minStock: 2,
        unitCost: placements[0]?.unitCost || 100,
        sellingPrice: 300,
        unit: "PCS",
        taxCategoryCode: "S",
        vatRate: 0.15,
        status: "ACTIVE",
      },
    });
    for (const p of placements) {
      const adjRes = await api("POST", "/api/inventory/adjustments", adminAuth, {
        materialId: mat.id,
        warehouseId: p.warehouseId,
        adjustmentType: "OPENING_BALANCE",
        quantityDelta: p.quantity,
        unitCost: p.unitCost,
        reason: `Opening balance for ${code} at ${p.warehouseId}`,
      });
      expect(adjRes.status).toBe(201);
    }
    return mat;
  };

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "trading-group4-two-step-transfers");
    await AccountingAutomationService.ensureChartOfAccounts();

    // Ensure account 1310 exists in chart of accounts
    const acc1310 = await prisma.account.findUnique({ where: { code: "1310" } });
    expect(acc1310).toBeTruthy();
    expect(acc1310?.name).toBe("Inventory in Transit");

    // Set high stockAdjustmentApprovalThreshold so opening balance setup posts immediately
    await prisma.systemSetting.upsert({
      where: { key: "system_settings" },
      update: { value: JSON.stringify({ stockAdjustmentApprovalThreshold: 1_000_000 }) },
      create: { key: "system_settings", value: JSON.stringify({ stockAdjustmentApprovalThreshold: 1_000_000 }) },
    });

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    const financeUser = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    const officerA = await prisma.user.create({
      data: {
        email: `g4-officer-a-${suffix}@gcm.test`,
        name: "Warehouse Dispatcher A",
        role: "Procurement Manager",
        passwordHash: "hash",
        isActive: true,
      },
    });
    const officerB = await prisma.user.create({
      data: {
        email: `g4-officer-b-${suffix}@gcm.test`,
        name: "Warehouse Receiver B",
        role: "Procurement Manager",
        passwordHash: "hash",
        isActive: true,
      },
    });
    const salesperson = await prisma.user.create({
      data: {
        email: `g4-sales-${suffix}@gcm.test`,
        name: "Sales Rep",
        role: "Salesperson",
        passwordHash: "hash",
        isActive: true,
      },
    });

    const sign = (u: { id: string; email: string; role: string; name?: string }) =>
      `Bearer ${jwt.sign({ id: u.id, email: u.email, role: u.role, name: u.name }, JWT_SECRET, { expiresIn: "1h" })}`;

    adminAuth = sign(adminUser);
    financeAuth = sign(financeUser);
    officerAAuth = sign(officerA);
    officerBAuth = sign(officerB);
    salespersonAuth = sign(salesperson);

    whSource = await prisma.warehouse.create({
      data: { code: `WH-SRC-${suffix}`, name: "Yanbu Central Source", location: "Yanbu", isDefault: false, isActive: true },
    });
    whDest = await prisma.warehouse.create({
      data: { code: `WH-DST-${suffix}`, name: "Jubail Site Destination", location: "Jubail", isDefault: false, isActive: true },
    });
    client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Group 4 Trading Buyer ${suffix}`,
        type: "CLIENT",
        vatNumber: `311${Date.now().toString().slice(-11)}3`,
        crNumber: `2050${Date.now().toString().slice(-6)}`,
        street: "Industrial Way",
        buildingNumber: "1010",
        city: "Jubail",
        postalZone: "35514",
        country: "SA",
        creditLimit: 500000,
      },
    });

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/sales", salesRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. Dispatch drops source & moves to StockInTransit (Dr 1310 / Cr 1300), receive blends destination WAC (Dr 1300 / Cr 1310), 1310 returns to 0, and stock valuation equals 1300 + 1310 at every stage", async () => {
    // Baseline GL offset before this test (in case seed fixtures had any opening JEs)
    const gl1300Base = await getAccountNetDebit("1300");
    const gl1310Base = await getAccountNetDebit("1310");
    const subBase = await getSubledgerValuation();

    // Seed: WH-SRC has 30 units @ SAR 100 (SAR 3,000); WH-DST already has 10 units @ SAR 140 (SAR 1,400)
    // Total opening value added = SAR 4,400
    const mat = await seedStockWithOpeningGl(`G4-MAT1-${suffix}`, "Alloy Flange DN100", [
      { warehouseId: whSource.id, quantity: 30, unitCost: 100 },
      { warehouseId: whDest.id, quantity: 10, unitCost: 140 },
    ]);

    expect(roundHalala((await getAccountNetDebit("1300")) - gl1300Base)).toBe(4400);
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Base)).toBe(0);
    expect(roundHalala((await getSubledgerValuation()).totalVal - subBase.totalVal)).toBe(4400);

    // Step 1: Officer A dispatches 10 units from WH-SRC -> WH-DST
    const dispRes = await api(
      "POST",
      "/api/inventory/transfers",
      officerAAuth,
      {
        materialId: mat.id,
        fromWarehouseId: whSource.id,
        toWarehouseId: whDest.id,
        quantity: 10,
        notes: "Truck #42 Yanbu to Jubail",
      },
      { "Idempotency-Key": `g4-t1-disp-${suffix}` }
    );
    expect(dispRes.status).toBe(201);
    expect(dispRes.data.status).toBe("DISPATCHED");
    expect(dispRes.data.unitCost).toBe(100);
    expect(dispRes.data.inTransitItems).toHaveLength(1);
    expect(dispRes.data.inTransitItems[0].inTransitQuantity).toBe(10);
    expect(dispRes.data.journalEntry).toBeTruthy();
    const dispJe = await prisma.journalEntry.findUniqueOrThrow({ where: { id: dispRes.data.journalEntry.id } });
    expect(dispJe.totalDebit).toBe(1000);
    expect(dispJe.totalCredit).toBe(1000);

    // Source dropped from 30 -> 20; Destination STILL at 10 (NOT raised yet!)
    const srcDuring = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whSource.id, materialId: mat.id } },
    });
    const dstDuring = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whDest.id, materialId: mat.id } },
    });
    expect(srcDuring.quantity).toBe(20);
    expect(dstDuring.quantity).toBe(10);
    expect(dstDuring.avgUnitCost).toBe(140);

    // GL during transit: 1300 dropped by 1,000 -> +3,400; 1310 rose by 1,000 -> +1,000; 1300 + 1310 = 4,400 = Stock Valuation!
    const gl1300During = roundHalala((await getAccountNetDebit("1300")) - gl1300Base);
    const gl1310During = roundHalala((await getAccountNetDebit("1310")) - gl1310Base);
    const subDuring = await getSubledgerValuation(mat.id);
    expect(gl1300During).toBe(3400);
    expect(gl1310During).toBe(1000);
    expect(subDuring.onHandVal).toBe(3400);
    expect(subDuring.inTransitVal).toBe(1000);
    expect(subDuring.totalVal).toBe(roundHalala(gl1300During + gl1310During));

    // Also verify GET /api/inventory/stock reports inTransitQty = 10, inTransitValuation = 1000, ledgerDifference = 0
    const stockReport = await api("GET", "/api/inventory/stock?limit=500", adminAuth);
    expect(stockReport.status).toBe(200);
    const matRow = stockReport.data.items.find((r: any) => r.id === mat.id);
    expect(matRow.onHandQty).toBe(30); // 20 + 10
    expect(matRow.inTransitQty).toBe(10);
    expect(matRow.inTransitValuation).toBe(1000);
    expect(matRow.valuation).toBe(4400);
    expect(matRow.ledgerDifference).toBe(0);

    // Step 2: Independent Officer B receives 10 units at WH-DST using per-line `lines` payload
    const rcvKey = `g4-t1-rcv-${suffix}`;
    const rcvRes = await api(
      "POST",
      `/api/inventory/transfers/${dispRes.data.id}/receive`,
      officerBAuth,
      { lines: [{ materialId: mat.id, receivedQuantity: 10 }], notes: "Received intact at Gate 3" },
      { "Idempotency-Key": rcvKey }
    );
    expect(rcvRes.status, JSON.stringify(rcvRes.data)).toBe(200);
    expect(rcvRes.data.status).toBe("RECEIVED");
    expect(rcvRes.data.receivedQuantity).toBe(10);
    expect(rcvRes.data.discrepancyQuantity).toBe(0);
    const rcvJe = await prisma.journalEntry.findUniqueOrThrow({ where: { id: rcvRes.data.journalEntry.id } });
    expect(rcvJe.totalDebit).toBe(1000);
    expect(rcvJe.totalCredit).toBe(1000);

    // Idempotent replay returns exact stored response without double-receiving!
    const replayRes = await api(
      "POST",
      `/api/inventory/transfers/${dispRes.data.id}/receive`,
      officerBAuth,
      { lines: [{ materialId: mat.id, receivedQuantity: 10 }], notes: "Received intact at Gate 3" },
      { "Idempotency-Key": rcvKey }
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.headers.get("idempotency-replayed")).toBe("true");
    expect(replayRes.data.journalEntry.id).toBe(rcvRes.data.journalEntry.id);

    // Destination qty rose 10 -> 20, blended WAC = (10*140 + 10*100) / 20 = 120.00!
    const dstAfter = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whDest.id, materialId: mat.id } },
    });
    expect(dstAfter.quantity).toBe(20);
    expect(dstAfter.avgUnitCost).toBe(120);

    // Account 1310 is back to 0, Account 1300 is back to 4,400, and stock valuation === 1300 + 1310!
    const gl1300After = roundHalala((await getAccountNetDebit("1300")) - gl1300Base);
    const gl1310After = roundHalala((await getAccountNetDebit("1310")) - gl1310Base);
    const subAfter = await getSubledgerValuation(mat.id);
    expect(gl1300After).toBe(4400);
    expect(gl1310After).toBe(0);
    expect(subAfter.inTransitVal).toBe(0);
    expect(subAfter.onHandVal).toBe(4400);
    expect(subAfter.totalVal).toBe(roundHalala(gl1300After + gl1310After));
  });

  it("2. Enforces SoD (non-Admin dispatcher cannot receive, Admin can), RBAC, required Idempotency-Key, and rejects over-receipt", async () => {
    const mat = await seedStockWithOpeningGl(`G4-MAT2-${suffix}`, "Control Valve 2in", [
      { warehouseId: whSource.id, quantity: 20, unitCost: 250 },
    ]);

    // Officer A dispatches 8 units
    const dispRes = await api("POST", "/api/inventory/transfers", officerAAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 8,
    });
    expect(dispRes.status).toBe(201);
    const trId = dispRes.data.id;

    // 2a. Missing Idempotency-Key -> 400
    const noKeyRes = await api("POST", `/api/inventory/transfers/${trId}/receive`, officerBAuth, {
      receivedQuantity: 8,
    });
    expect(noKeyRes.status).toBe(400);
    expect(noKeyRes.data.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

    // 2b. User without materials:edit (Salesperson) -> 403
    const noPermRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      salespersonAuth,
      { receivedQuantity: 8 },
      { "Idempotency-Key": `g4-t2-noperm-${suffix}` }
    );
    expect(noPermRes.status).toBe(403);

    // 2c. Dispatcher (Officer A) tries to receive their own transfer -> 403 SOD_VIOLATION
    const sodRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerAAuth,
      { receivedQuantity: 8 },
      { "Idempotency-Key": `g4-t2-sod-${suffix}` }
    );
    expect(sodRes.status).toBe(403);
    expect(sodRes.data.code).toBe("SOD_VIOLATION");

    // 2d. Over-receipt (receivedQuantity 9 > dispatched 8) -> 400 OVER_RECEIPT_NOT_ALLOWED
    const overRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerBAuth,
      { receivedQuantity: 9 },
      { "Idempotency-Key": `g4-t2-over-${suffix}` }
    );
    expect(overRes.status).toBe(400);
    expect(overRes.data.code).toBe("OVER_RECEIPT_NOT_ALLOWED");

    // Finish clean receipt by Officer B
    const okRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerBAuth,
      { receivedQuantity: 8 },
      { "Idempotency-Key": `g4-t2-ok-${suffix}` }
    );
    expect(okRes.status, JSON.stringify(okRes.data)).toBe(200);

    // 2e. Admin exception: Admin dispatches AND receives their own transfer -> allowed (200)
    const adminDisp = await api("POST", "/api/inventory/transfers", adminAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 4,
    });
    expect(adminDisp.status).toBe(201);
    const adminRcv = await api(
      "POST",
      `/api/inventory/transfers/${adminDisp.data.id}/receive`,
      adminAuth,
      { receivedQuantity: 4 },
      { "Idempotency-Key": `g4-t2-admin-rcv-${suffix}` }
    );
    expect(adminRcv.status).toBe(200);
    expect(adminRcv.data.status).toBe("RECEIVED");
  });

  it("3. Short receipt creates IN_TRANSIT_DISCREPANCY; supports Finance-approved WRITE_OFF (Dr 5080 / Cr 1310) and clears 1310 to 0", async () => {
    const gl1310Before = await getAccountNetDebit("1310");
    const gl5080Before = await getAccountNetDebit("5080");
    const gl5010Before = await getAccountNetDebit("5010");

    const mat = await seedStockWithOpeningGl(`G4-MAT3-${suffix}`, "Hydraulic Hose 10m", [
      { warehouseId: whSource.id, quantity: 10, unitCost: 200 },
    ]);

    const dispRes = await api("POST", "/api/inventory/transfers", officerAAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 10,
    });
    expect(dispRes.status).toBe(201);
    const trId = dispRes.data.id;

    // Short receipt: only 7 of 10 arrived -> 3 left in IN_TRANSIT_DISCREPANCY (SAR 600 still in 1310)
    const shortRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerBAuth,
      { receivedQuantity: 7, notes: "3 hoses damaged and lost in transit" },
      { "Idempotency-Key": `g4-t3-short-${suffix}` }
    );
    expect(shortRes.status).toBe(200);
    expect(shortRes.data.status).toBe("IN_TRANSIT_DISCREPANCY");
    expect(shortRes.data.receivedQuantity).toBe(7);
    expect(shortRes.data.discrepancyQuantity).toBe(3);
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(600);

    // Non-finance user (Officer A) CANNOT approve WRITE_OFF -> 403 FINANCE_APPROVAL_REQUIRED
    const noFinRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/resolve-discrepancy`,
      officerAAuth,
      { resolution: "WRITE_OFF", reason: "Attempt without finance authority" },
      { "Idempotency-Key": `g4-t3-nofin-${suffix}` }
    );
    expect(noFinRes.status).toBe(403);
    expect(noFinRes.data.code).toBe("FINANCE_APPROVAL_REQUIRED");

    // Finance Manager approves WRITE_OFF -> Dr 5080 Inventory Write-Off SAR 600 / Cr 1310 SAR 600
    const woRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/resolve-discrepancy`,
      financeAuth,
      { resolution: "WRITE_OFF", reason: "Carrier incident #INC-402 confirmed lost in transit" },
      { "Idempotency-Key": `g4-t3-wo-${suffix}` }
    );
    expect(woRes.status).toBe(200);
    expect(woRes.data.status).toBe("RECEIVED");
    expect(woRes.data.discrepancyResolution).toBe("WRITTEN_OFF");
    expect(woRes.data.journalEntry.totalDebit).toBe(600);
    expect(woRes.data.journalEntry.totalCredit).toBe(600);

    // 1310 returns to exact 0; 5080 increased by 600; 5010 COGS untouched (0 delta); Material.quantity reduced from 10 -> 7
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(0);
    expect(roundHalala((await getAccountNetDebit("5080")) - gl5080Before)).toBe(600);
    expect(roundHalala((await getAccountNetDebit("5010")) - gl5010Before)).toBe(0);
    const matAfter = await prisma.material.findUniqueOrThrow({ where: { id: mat.id } });
    expect(matAfter.quantity).toBe(7);
  });

  it("4. Short receipt discrepancy can be REDISPATCHED and subsequently received in full, zeroing 1310", async () => {
    const gl1310Before = await getAccountNetDebit("1310");

    const mat = await seedStockWithOpeningGl(`G4-MAT4-${suffix}`, "Welding Rod Pack", [
      { warehouseId: whSource.id, quantity: 10, unitCost: 50 },
    ]);

    const dispRes = await api("POST", "/api/inventory/transfers", officerAAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 10,
    });
    expect(dispRes.status).toBe(201);
    const trId = dispRes.data.id;

    // Receive 6 of 10 -> 4 in IN_TRANSIT_DISCREPANCY (SAR 200 in 1310)
    const rcv1 = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerBAuth,
      { receivedQuantity: 6 },
      { "Idempotency-Key": `g4-t4-rcv1-${suffix}` }
    );
    expect(rcv1.status).toBe(200);
    expect(rcv1.data.status).toBe("IN_TRANSIT_DISCREPANCY");
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(200);

    // Re-dispatch remaining 4 units
    const redispRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/resolve-discrepancy`,
      officerAAuth,
      { resolution: "REDISPATCH", reason: "Remaining 4 packs located on second trailer" },
      { "Idempotency-Key": `g4-t4-redisp-${suffix}` }
    );
    expect(redispRes.status).toBe(200);
    expect(redispRes.data.status).toBe("DISPATCHED");
    expect(redispRes.data.discrepancyResolution).toBe("REDISPATCHED");

    // Receive remaining 4 units
    const rcv2 = await api(
      "POST",
      `/api/inventory/transfers/${trId}/receive`,
      officerBAuth,
      { receivedQuantity: 4 },
      { "Idempotency-Key": `g4-t4-rcv2-${suffix}` }
    );
    expect(rcv2.status).toBe(200);
    expect(rcv2.data.status).toBe("RECEIVED");
    expect(rcv2.data.receivedQuantity).toBe(10);
    expect(rcv2.data.discrepancyQuantity).toBe(0);
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(0);

    const dstStock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whDest.id, materialId: mat.id } },
    });
    expect(dstStock.quantity).toBe(10);
  });

  it("5. Cancelling an unreceived DISPATCHED transfer restores source stock at original cost, reverses 1310 to 0, and rejects cancelling a received transfer", async () => {
    const gl1300Before = await getAccountNetDebit("1300");
    const gl1310Before = await getAccountNetDebit("1310");

    const mat = await seedStockWithOpeningGl(`G4-MAT5-${suffix}`, "Safety Harness Kit", [
      { warehouseId: whSource.id, quantity: 15, unitCost: 120 },
    ]);

    const dispRes = await api("POST", "/api/inventory/transfers", officerAAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 5,
    });
    expect(dispRes.status).toBe(201);
    const trId = dispRes.data.id;

    // Source dropped to 10; 1310 holds +600
    const srcDuring = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whSource.id, materialId: mat.id } },
    });
    expect(srcDuring.quantity).toBe(10);
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(600);

    // Cancel transfer
    const cancelRes = await api(
      "POST",
      `/api/inventory/transfers/${trId}/cancel`,
      officerAAuth,
      { reason: "Site mobilization postponed" },
      { "Idempotency-Key": `g4-t5-can-${suffix}` }
    );
    expect(cancelRes.status, JSON.stringify(cancelRes.data)).toBe(200);
    expect(cancelRes.data.status).toBe("CANCELLED");
    const cancelJe = await prisma.journalEntry.findUniqueOrThrow({ where: { id: cancelRes.data.journalEntry.id } });
    expect(cancelJe.totalDebit).toBe(600);
    expect(cancelJe.totalCredit).toBe(600);

    // Source restored to 15 @ SAR 120; Destination still 0; 1310 back to 0; 1300 restored to +1,800
    const srcAfter = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whSource.id, materialId: mat.id } },
    });
    expect(srcAfter.quantity).toBe(15);
    expect(srcAfter.avgUnitCost).toBe(120);
    const dstAfter = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whDest.id, materialId: mat.id } },
    });
    expect(dstAfter?.quantity ?? 0).toBe(0);
    expect(roundHalala((await getAccountNetDebit("1310")) - gl1310Before)).toBe(0);
    expect(roundHalala((await getAccountNetDebit("1300")) - gl1300Before)).toBe(1800);

    // Dispatch and receive another transfer -> attempting to cancel it MUST return 409
    const disp2 = await api("POST", "/api/inventory/transfers", officerAAuth, {
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 2,
    });
    await api(
      "POST",
      `/api/inventory/transfers/${disp2.data.id}/receive`,
      officerBAuth,
      { receivedQuantity: 2 },
      { "Idempotency-Key": `g4-t5-rcv2-${suffix}` }
    );
    const cancelReceived = await api(
      "POST",
      `/api/inventory/transfers/${disp2.data.id}/cancel`,
      officerAAuth,
      { reason: "Too late to cancel" },
      { "Idempotency-Key": `g4-t5-can2-${suffix}` }
    );
    expect(cancelReceived.status).toBe(409);
    expect(cancelReceived.data.code).toBe("TRANSFER_NOT_CANCELLABLE");
  });

  it("6. Sales Order shortage transfer does NOT reserve while DISPATCHED and auto-reserves to the linked SO line upon receipt", async () => {
    const mat = await seedStockWithOpeningGl(`G4-MAT6-${suffix}`, "SS316 Seamless Tube", [
      { warehouseId: whSource.id, quantity: 25, unitCost: 80 },
    ]);

    // Create & confirm Sales Order assigned to whDest (which has 0 stock -> shortage of 12)
    const soRes = await api("POST", "/api/sales/orders", adminAuth, {
      clientId: client.id,
      warehouseId: whDest.id,
      items: [{ materialId: mat.id, description: mat.name, quantity: 12, unitPrice: 150 }],
    });
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    const soItemId = so.items[0].id;

    const confirmRes = await api("PUT", `/api/sales/orders/${so.id}/confirm`, adminAuth, {
      allowBackToBack: true,
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.shortages[0].shortageQty).toBe(12);

    // Dispatch transfer linked explicitly to salesOrderId + salesOrderItemId
    const dispRes = await api("POST", "/api/inventory/transfers", officerAAuth, {
      salesOrderId: so.id,
      salesOrderItemId: soItemId,
      materialId: mat.id,
      fromWarehouseId: whSource.id,
      toWarehouseId: whDest.id,
      quantity: 12,
    });
    expect(dispRes.status).toBe(201);
    expect(dispRes.data.status).toBe("DISPATCHED");
    expect(dispRes.data.salesOrderId).toBe(so.id);
    expect(dispRes.data.salesOrderItemId).toBe(soItemId);

    // While in transit: NOT reserved on SO line yet, NOT on-hand at whDest, fulfillment chain reports inTransitQty = 12
    const soItemDuring = await prisma.salesOrderItem.findUniqueOrThrow({ where: { id: soItemId } });
    expect(soItemDuring.reservedQuantity).toBe(0);
    const chainDuring = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`, adminAuth);
    expect(chainDuring.status).toBe(200);
    expect(chainDuring.data.lineFulfillment[0].inTransitQty).toBe(12);
    expect(chainDuring.data.lineFulfillment[0].reservedQty).toBe(0);

    // Independent Officer B receives all 12 units at whDest -> automatically reserves 12 for the linked SO line!
    const rcvRes = await api(
      "POST",
      `/api/inventory/transfers/${dispRes.data.id}/receive`,
      officerBAuth,
      { receivedQuantity: 12 },
      { "Idempotency-Key": `g4-t6-rcv-${suffix}` }
    );
    expect(rcvRes.status).toBe(200);
    expect(rcvRes.data.reservedForSalesOrder).toBe(12);

    const soItemAfter = await prisma.salesOrderItem.findUniqueOrThrow({ where: { id: soItemId } });
    expect(soItemAfter.reservedQuantity).toBe(12);

    const dstStock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: whDest.id, materialId: mat.id } },
    });
    expect(dstStock.quantity).toBe(12);
    expect(dstStock.reservedQuantity).toBe(12);

    const chainAfter = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`, adminAuth);
    expect(chainAfter.status).toBe(200);
    expect(chainAfter.data.lineFulfillment[0].inTransitQty).toBe(0);
    expect(chainAfter.data.lineFulfillment[0].reservedQty).toBe(12);
    expect(chainAfter.data.lineFulfillment[0].uncoveredShortageQty).toBe(0);
  });

  it("7. Preserves legacy COMPLETED transfers untouched and supports status filtering on GET /api/inventory/transfers", async () => {
    const mat = await prisma.material.create({
      data: {
        code: `G4-LEGACY-${suffix}`,
        name: "Legacy Bolt Set",
        itemType: "PRODUCT",
        quantity: 10,
        unitCost: 20,
        sellingPrice: 40,
        unit: "BOX",
        status: "ACTIVE",
      },
    });

    const legacy = await prisma.stockTransfer.create({
      data: {
        code: `ST-LEGACY-${suffix}`,
        materialId: mat.id,
        fromWarehouseId: whSource.id,
        toWarehouseId: whDest.id,
        quantity: 5,
        status: "COMPLETED",
        notes: "Historical pre-M67 transfer",
        createdBy: "legacy@gcm.test",
      },
    });

    const listAll = await api("GET", "/api/inventory/transfers?limit=500", adminAuth);
    expect(listAll.status).toBe(200);
    const foundLegacy = listAll.data.find((t: any) => t.id === legacy.id);
    expect(foundLegacy).toBeTruthy();
    expect(foundLegacy.status).toBe("COMPLETED");
    expect(foundLegacy.inTransitItems).toEqual([]);

    const listCompleted = await api("GET", "/api/inventory/transfers?status=COMPLETED&limit=500", adminAuth);
    expect(listCompleted.status).toBe(200);
    expect(listCompleted.data.some((t: any) => t.id === legacy.id)).toBe(true);
    expect(listCompleted.data.every((t: any) => t.status === "COMPLETED")).toBe(true);

    const listCancelled = await api("GET", "/api/inventory/transfers?status=CANCELLED&limit=500", adminAuth);
    expect(listCancelled.status).toBe(200);
    expect(listCancelled.data.length).toBeGreaterThanOrEqual(1);
    expect(listCancelled.data.every((t: any) => t.status === "CANCELLED")).toBe(true);
  });
});
