import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "node:http";
import jwt from "jsonwebtoken";
import { prisma } from "./utils";
import rfqsRouter from "./routes/rfqs";
import salesRouter from "./routes/sales";
import transactionsRouter from "./routes/transactions";

const JWT_SECRET = process.env.JWT_SECRET || "super-secret-erp-jwt-key-2026-dev-only";

describe("Trading Workflow Group 1: RFQ Sourcing Decision, Availability, Quote Costing & WAC Drift Guard", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `GRP1-${Date.now()}`;

  let adminUser: any;
  let salesManagerUser: any;
  let salespersonUser: any;
  let financeManagerUser: any;
  let hrUser: any;

  let adminAuth = "";
  let salesManagerAuth = "";
  let salespersonAuth = "";
  let financeManagerAuth = "";
  let hrAuth = "";

  let client: any;
  let vendorA: any;
  let wh1: any;
  let wh2: any;
  let whInactive: any;
  let matA: any;
  let matB: any;
  let matC: any;
  let matMixed: any;

  const createdRfqIds: string[] = [];
  const createdTxIds: string[] = [];
  const createdSoIds: string[] = [];
  const createdPoIds: string[] = [];

  function signAuth(user: { id: string; email: string; name: string; role: string }) {
    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, sessionVersion: 1 },
      JWT_SECRET,
      { expiresIn: "1h" }
    );
    return `Bearer ${token}`;
  }

  async function api(method: string, path: string, body?: any, authHeader?: string) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader || salesManagerAuth,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: res.status, data };
  }

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const auth = req.headers.authorization || "";
      if (auth.startsWith("Bearer ")) {
        try {
          (req as any).user = jwt.verify(auth.slice(7), JWT_SECRET);
        } catch {}
      }
      next();
    });
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/sales", salesRouter);
    app.use("/api/transactions", transactionsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    adminUser = await prisma.user.create({
      data: {
        email: `admin-${suffix}@gcm.local`,
        name: "Admin Approver",
        role: "Admin",
        passwordHash: "hash",
      },
    });
    salesManagerUser = await prisma.user.create({
      data: {
        email: `sm-${suffix}@gcm.local`,
        name: "Sales Manager",
        role: "Sales Manager",
        passwordHash: "hash",
      },
    });
    salespersonUser = await prisma.user.create({
      data: {
        email: `sp-${suffix}@gcm.local`,
        name: "Sales Representative",
        role: "Salesperson",
        passwordHash: "hash",
      },
    });
    financeManagerUser = await prisma.user.create({
      data: {
        email: `fm-${suffix}@gcm.local`,
        name: "Finance Manager",
        role: "Finance Manager",
        passwordHash: "hash",
      },
    });
    hrUser = await prisma.user.create({
      data: {
        email: `hr-${suffix}@gcm.local`,
        name: "HR Officer",
        role: "HR Officer",
        passwordHash: "hash",
      },
    });

    adminAuth = signAuth(adminUser);
    salesManagerAuth = signAuth(salesManagerUser);
    salespersonAuth = signAuth(salespersonUser);
    financeManagerAuth = signAuth(financeManagerUser);
    hrAuth = signAuth(hrUser);

    client = await prisma.client.create({
      data: {
        code: `CL-${suffix}`,
        name: `Trading Customer ${suffix}`,
        type: "CLIENT",
        vatNumber: "300000000000003",
        creditLimit: 5000000,
        status: "ACTIVE",
      },
    });
    vendorA = await prisma.client.create({
      data: {
        code: `VN-${suffix}`,
        name: `Premier Supply Co ${suffix}`,
        type: "VENDOR",
        vatNumber: "310000000000003",
        status: "ACTIVE",
      },
    });

    wh1 = await prisma.warehouse.create({
      data: {
        code: `WH1-${suffix}`,
        name: `Riyadh Main WH ${suffix}`,
        location: "Riyadh",
        isDefault: false,
        isActive: true,
      },
    });
    wh2 = await prisma.warehouse.create({
      data: {
        code: `WH2-${suffix}`,
        name: `Dammam Hub WH ${suffix}`,
        location: "Dammam",
        isDefault: false,
        isActive: true,
      },
    });
    whInactive = await prisma.warehouse.create({
      data: {
        code: `WHX-${suffix}`,
        name: `Decommissioned WH ${suffix}`,
        location: "Old Yard",
        isDefault: false,
        isActive: false,
      },
    });

    matA = await prisma.material.create({
      data: {
        code: `MAT-A-${suffix}`,
        name: `Copper Busbar 100A ${suffix}`,
        category: "Electrical",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 90,
        minStock: 5,
        unitCost: 85,
        sellingPrice: 120,
        status: "ACTIVE",
      },
    });
    matB = await prisma.material.create({
      data: {
        code: `MAT-B-${suffix}`,
        name: `Industrial Breaker 400A ${suffix}`,
        category: "Electrical",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 30,
        minStock: 2,
        unitCost: 200,
        sellingPrice: 300,
        status: "ACTIVE",
      },
    });
    matC = await prisma.material.create({
      data: {
        code: `MAT-C-${suffix}`,
        name: `Explosion-Proof Panel ${suffix}`,
        category: "Electrical",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        minStock: 1,
        unitCost: 110,
        sellingPrice: 160,
        status: "ACTIVE",
      },
    });
    matMixed = await prisma.material.create({
      data: {
        code: `MAT-M-${suffix}`,
        name: `Armored Conduit 50mm ${suffix}`,
        category: "Electrical",
        itemType: "PRODUCT",
        unit: "MTR",
        quantity: 8,
        minStock: 2,
        unitCost: 90,
        sellingPrice: 150,
        status: "ACTIVE",
      },
    });

    // Seed warehouse stocks:
    // matA: WH1 has 50 onHand, 15 reserved (avail 35, WAC 80); WH2 has 40 onHand, 10 reserved (avail 30, WAC 95); WH-Inactive has 999 (must be ignored!)
    await prisma.warehouseStock.createMany({
      data: [
        { warehouseId: wh1.id, materialId: matA.id, quantity: 50, reservedQuantity: 15, avgUnitCost: 80 },
        { warehouseId: wh2.id, materialId: matA.id, quantity: 40, reservedQuantity: 10, avgUnitCost: 95 },
        { warehouseId: whInactive.id, materialId: matA.id, quantity: 999, reservedQuantity: 0, avgUnitCost: 50 },
        // matB: only in WH2 (avail 20, WAC 210)
        { warehouseId: wh2.id, materialId: matB.id, quantity: 25, reservedQuantity: 5, avgUnitCost: 210 },
        // matMixed: WH1 avail 5 (WAC 80), WH2 avail 3 (WAC 95)
        { warehouseId: wh1.id, materialId: matMixed.id, quantity: 5, reservedQuantity: 0, avgUnitCost: 80 },
        { warehouseId: wh2.id, materialId: matMixed.id, quantity: 3, reservedQuantity: 0, avgUnitCost: 95 },
      ],
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    try {
      if (createdPoIds.length > 0) {
        await prisma.poItem.deleteMany({ where: { poId: { in: createdPoIds } } });
        await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } });
      }
      if (createdSoIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { entityId: { in: createdSoIds } } });
        await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: { in: createdSoIds } } });
        await prisma.salesOrder.deleteMany({ where: { id: { in: createdSoIds } } });
      }
      if (createdTxIds.length > 0) {
        await prisma.transactionLineItem.deleteMany({ where: { transactionId: { in: createdTxIds } } });
        await prisma.transactionFinancialSummary.deleteMany({ where: { transactionId: { in: createdTxIds } } });
        await prisma.transactionTerms.deleteMany({ where: { transactionId: { in: createdTxIds } } });
        await prisma.transactionParty.deleteMany({ where: { transactionId: { in: createdTxIds } } });
        await prisma.transactionVersion.deleteMany({ where: { transactionId: { in: createdTxIds } } });
        await prisma.transactionHeader.deleteMany({ where: { id: { in: createdTxIds } } });
      }
      if (createdRfqIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { entityId: { in: createdRfqIds } } });
        await prisma.rfqLineSourcing.deleteMany({ where: { rfqId: { in: createdRfqIds } } });
        await prisma.vendorQuoteBid.deleteMany({ where: { rfqId: { in: createdRfqIds } } });
        await prisma.rfq.deleteMany({ where: { id: { in: createdRfqIds } } });
      }
      const matIds = [matA?.id, matB?.id, matC?.id, matMixed?.id].filter(Boolean);
      if (matIds.length > 0) {
        await prisma.warehouseStock.deleteMany({ where: { materialId: { in: matIds } } });
        await prisma.material.deleteMany({ where: { id: { in: matIds } } });
      }
      const whIds = [wh1?.id, wh2?.id, whInactive?.id].filter(Boolean);
      if (whIds.length > 0) {
        await prisma.warehouse.deleteMany({ where: { id: { in: whIds } } });
      }
      const clientIds = [client?.id, vendorA?.id].filter(Boolean);
      if (clientIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
      }
      const userIds = [
        adminUser?.id,
        salesManagerUser?.id,
        salespersonUser?.id,
        financeManagerUser?.id,
        hrUser?.id,
      ].filter(Boolean);
      if (userIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } catch (e) {
      console.warn("Cleanup warning:", e);
    }
  });

  it("1. GET /api/rfqs/:id/sourcing-availability sums active warehouses, subtracts reservations, excludes PO incoming reserved to other orders, and flags unmapped lines", async () => {
    // Create an open unreserved PO for matA: qty 25, received 5 -> 20 incoming, lastPurchaseCost = 88
    const openPo = await prisma.purchaseOrder.create({
      data: {
        code: `PO-OPEN-${suffix}`,
        vendorId: vendorA.id,
        supplierName: vendorA.name,
        deliveryMode: "WAREHOUSE_STOCK",
        status: "ORDERED",
        totalAmount: 2200,
        items: {
          create: [
            {
              materialId: matA.id,
              description: matA.name,
              quantity: 25,
              unitPrice: 88,
              receivedQuantity: 5,
            },
          ],
        },
      },
    });
    createdPoIds.push(openPo.id);

    // Create another Sales Order + back-to-back PO for matA: qty 30 -> MUST be excluded from incoming!
    const otherSo = await prisma.salesOrder.create({
      data: {
        code: `SO-OTHER-${suffix}`,
        clientId: client.id,
        warehouseId: wh1.id,
        status: "CONFIRMED",
        subtotal: 3600,
        vatTotal: 540,
        grossTotal: 4140,
        items: {
          create: [
            {
              materialId: matA.id,
              description: matA.name,
              quantity: 30,
              unitPrice: 120,
              lineTotal: 3600,
              vatAmount: 540,
              grossAmount: 4140,
            },
          ],
        },
      },
      include: { items: true },
    });
    createdSoIds.push(otherSo.id);

    const reservedPo = await prisma.purchaseOrder.create({
      data: {
        code: `PO-RES-${suffix}`,
        salesOrderId: otherSo.id,
        vendorId: vendorA.id,
        supplierName: vendorA.name,
        deliveryMode: "BACK_TO_BACK_SALES",
        status: "ORDERED",
        totalAmount: 2700,
        items: {
          create: [
            {
              salesOrderItemId: otherSo.items[0].id,
              materialId: matA.id,
              description: matA.name,
              quantity: 30,
              unitPrice: 90,
              receivedQuantity: 0,
            },
          ],
        },
      },
    });
    createdPoIds.push(reservedPo.id);

    // Create RFQ with a pre-sourcing draft transaction containing 1 mapped line (matA) + 1 unmapped line (materialId: null)
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-AVAIL-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: `Availability Check ${suffix}`,
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfq.id);

    const draftTx = await prisma.transactionHeader.create({
      data: {
        code: `TRN-DRAFT-${suffix}`,
        rfqId: rfq.id,
        clientId: client.id,
        transactionType: "Material Supply",
        subject: `Draft BoQ ${suffix}`,
        status: "Draft",
        createdBy: salespersonUser.email,
        lineItems: {
          create: [
            {
              itemNumber: 1,
              materialId: matA.id,
              description: matA.name,
              quantity: 20,
              unit: "PCS",
              costPricePerUnitExVat: 85,
              sellingPricePerUnitExVat: 120,
              totalCostExVat: 1700,
              totalSellingExVat: 2400,
              netProfitExVat: 700,
              markupPercentage: 41.18,
              grossMarginPercentage: 29.17,
              vatRatePercentage: 15,
              vatAmount: 360,
              totalIncVat: 2760,
            },
            {
              itemNumber: 2,
              materialId: null,
              description: "Custom Bespoke Fabrication Bracket",
              quantity: 5,
              unit: "SET",
              costPricePerUnitExVat: 100,
              sellingPricePerUnitExVat: 130,
              totalCostExVat: 500,
              totalSellingExVat: 650,
              netProfitExVat: 150,
              markupPercentage: 30,
              grossMarginPercentage: 23.08,
              vatRatePercentage: 15,
              vatAmount: 97.5,
              totalIncVat: 747.5,
            },
          ],
        },
      },
      include: { lineItems: true },
    });
    createdTxIds.push(draftTx.id);

    // Permission check: role without rfqs:view gets 403
    const denied = await api("GET", `/api/rfqs/${rfq.id}/sourcing-availability`, undefined, hrAuth);
    expect(denied.status).toBe(403);

    // Positive permission check: Salesperson HAS rfqs:view
    const res = await api("GET", `/api/rfqs/${rfq.id}/sourcing-availability`, undefined, salespersonAuth);
    expect(res.status).toBe(200);
    expect(res.data.sourcingComplete).toBe(false);
    expect(res.data.lines).toHaveLength(2);

    const mappedLine = res.data.lines.find((l: any) => l.materialId === matA.id);
    expect(mappedLine.needsMaterialMapping).toBe(false);
    // Inactive warehouse (999) MUST be excluded; WH1 (50-15=35) + WH2 (40-10=30)
    expect(mappedLine.totals.onHand).toBe(90);
    expect(mappedLine.totals.reserved).toBe(25);
    expect(mappedLine.totals.available).toBe(65);
    // Open unreserved PO has 20 remaining; PO reserved to otherSo (30) MUST be excluded!
    expect(mappedLine.totals.incoming).toBe(20);
    expect(mappedLine.availableToPromise).toBe(85);

    const wh1Row = mappedLine.warehouses.find((w: any) => w.warehouseId === wh1.id);
    const wh2Row = mappedLine.warehouses.find((w: any) => w.warehouseId === wh2.id);
    const whXRow = mappedLine.warehouses.find((w: any) => w.warehouseId === whInactive.id);
    expect(whXRow).toBeUndefined();
    expect(wh1Row.onHand).toBe(50);
    expect(wh1Row.reserved).toBe(15);
    expect(wh1Row.available).toBe(35);
    expect(wh1Row.wac).toBe(80);
    expect(wh2Row.available).toBe(30);
    expect(wh2Row.wac).toBe(95);
    expect(wh1Row.lastPurchaseCost).toBeGreaterThan(0);

    const unmappedLine = res.data.lines.find((l: any) => l.materialId === null);
    expect(unmappedLine.needsMaterialMapping).toBe(true);
    expect(unmappedLine.warehouses).toHaveLength(0);
  });

  it("2. PUT /api/rfqs/:id/sourcing enforces split sum, warehouse availability caps, and strict schema validation", async () => {
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-VAL-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: `Sourcing Validation ${suffix}`,
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfq.id);

    // Unknown field rejected by zod .strict()
    const badExtra = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 10,
          mode: "STOCK",
          stockQty: 10,
          stockWarehouseId: wh1.id,
          unexpectedField: true,
        },
      ],
      salespersonAuth
    );
    expect(badExtra.status).toBe(400);
    expect(badExtra.data.code).toBe("VALIDATION_ERROR");

    // Split does not equal requestedQty -> 400 SOURCING_QTY_MISMATCH
    const badSum = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 20,
          mode: "MIXED",
          stockQty: 10,
          stockWarehouseId: wh1.id,
          buyQty: 5,
        },
      ],
      salespersonAuth
    );
    expect(badSum.status).toBe(400);
    expect(badSum.data.code).toBe("SOURCING_QTY_MISMATCH");

    // Over-allocating WH1 stock (available is 35, requesting 36) -> 409 INSUFFICIENT_WAREHOUSE_STOCK
    const overStock = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 36,
          mode: "STOCK",
          stockQty: 36,
          stockWarehouseId: wh1.id,
        },
      ],
      salespersonAuth
    );
    expect(overStock.status).toBe(409);
    expect(overStock.data.code).toBe("INSUFFICIENT_WAREHOUSE_STOCK");

    // Over-allocating WH2 transfer (available is 30, requesting 31) -> 409 INSUFFICIENT_TRANSFER_STOCK
    const overTransfer = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 31,
          mode: "TRANSFER",
          transferQty: 31,
          transferFromWarehouseId: wh2.id,
        },
      ],
      salespersonAuth
    );
    expect(overTransfer.status).toBe(409);
    expect(overTransfer.data.code).toBe("INSUFFICIENT_TRANSFER_STOCK");

    // Valid split succeeds (Salesperson HAS rfqs:edit)
    const validSave = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 35,
          mode: "STOCK",
          stockQty: 35,
          stockWarehouseId: wh1.id,
        },
      ],
      salespersonAuth
    );
    expect(validSave.status).toBe(200);
    expect(validSave.data.sourcingComplete).toBe(true);
  });

  it("3. Quote build refuses incomplete sourcing (409 SOURCING_INCOMPLETE), costs STOCK/TRANSFER/BUY/MIXED accurately, propagates snapshots to SO, and enforces WAC cost drift guard at confirmation", async () => {
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-FLOW-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: `Full Sourcing Flow ${suffix}`,
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfq.id);

    // Record vendor bids for matC (BUY) and matMixed (MIXED buy slice), NOT selected yet
    const bidC = await api(
      "POST",
      `/api/rfqs/${rfq.id}/vendor-bids`,
      { materialId: matC.id, vendorId: vendorA.id, quantity: 6, unitCost: 110, leadTimeDays: 5 },
      salespersonAuth
    );
    expect(bidC.status).toBe(201);

    const bidMixed = await api(
      "POST",
      `/api/rfqs/${rfq.id}/vendor-bids`,
      { materialId: matMixed.id, vendorId: vendorA.id, quantity: 2, unitCost: 115, leadTimeDays: 4 },
      salespersonAuth
    );
    expect(bidMixed.status).toBe(201);

    // Attempting to build quote with no sourcing decisions -> 409 SOURCING_INCOMPLETE
    const noSourcingRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/build-quote-from-bids`,
      { markupPct: 20 },
      salespersonAuth
    );
    expect(noSourcingRes.status).toBe(409);
    expect(noSourcingRes.data.code).toBe("SOURCING_INCOMPLETE");

    // Save sourcing decisions for all 4 lines: STOCK (matA), TRANSFER (matB), BUY (matC), MIXED (matMixed)
    const saveRes = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        {
          materialId: matA.id,
          requestedQty: 10,
          mode: "STOCK",
          stockQty: 10,
          stockWarehouseId: wh1.id,
        },
        {
          materialId: matB.id,
          requestedQty: 5,
          mode: "TRANSFER",
          transferQty: 5,
          transferFromWarehouseId: wh2.id,
        },
        {
          materialId: matC.id,
          requestedQty: 6,
          mode: "BUY",
          buyQty: 6,
        },
        {
          materialId: matMixed.id,
          requestedQty: 10,
          mode: "MIXED",
          stockQty: 5,
          stockWarehouseId: wh1.id,
          transferQty: 3,
          transferFromWarehouseId: wh2.id,
          buyQty: 2,
        },
      ],
      salespersonAuth
    );
    expect(saveRes.status).toBe(200);
    // Still incomplete because BUY lines (matC & matMixed) do not have selected bids yet!
    expect(saveRes.data.sourcingComplete).toBe(false);

    const noBidSelectedRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/build-quote-from-bids`,
      { markupPct: 20 },
      salespersonAuth
    );
    expect(noBidSelectedRes.status).toBe(409);
    expect(noBidSelectedRes.data.code).toBe("SOURCING_INCOMPLETE");

    // Select both winning bids (STOCK and TRANSFER lines do NOT need vendor bids!)
    expect((await api("POST", `/api/rfqs/${rfq.id}/vendor-bids/${bidC.data.id}/select`, {}, salespersonAuth)).status).toBe(200);
    expect((await api("POST", `/api/rfqs/${rfq.id}/vendor-bids/${bidMixed.data.id}/select`, {}, salespersonAuth)).status).toBe(200);

    // Now build the quote -> 1 STOCK + 1 TRANSFER + 1 BUY + 3 split MIXED lines = 6 quote lines!
    const quoteRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/build-quote-from-bids`,
      { markupPct: 25 },
      salesManagerAuth
    );
    expect(quoteRes.status).toBe(201);
    const quote = quoteRes.data;
    createdTxIds.push(quote.id);
    expect(quote.lineItems).toHaveLength(6);

    const lineA = quote.lineItems.find((li: any) => li.materialId === matA.id);
    expect(lineA.costBasis).toBe("STOCK");
    expect(lineA.costPricePerUnitExVat).toBe(80); // WH1 WAC
    expect(lineA.unitCostSnapshot).toBe(80);
    expect(lineA.costSnapshotAt).toBeTruthy();
    expect(lineA.sellingPricePerUnitExVat).toBe(100); // 80 * 1.25

    const lineB = quote.lineItems.find((li: any) => li.materialId === matB.id);
    expect(lineB.costBasis).toBe("TRANSFER");
    expect(lineB.costPricePerUnitExVat).toBe(210); // WH2 WAC
    expect(lineB.unitCostSnapshot).toBe(210);
    expect(lineB.sellingPricePerUnitExVat).toBe(262.5); // 210 * 1.25

    const lineC = quote.lineItems.find((li: any) => li.materialId === matC.id);
    expect(lineC.costBasis).toBe("BID");
    expect(lineC.costPricePerUnitExVat).toBe(110); // Selected bid cost
    expect(lineC.unitCostSnapshot).toBe(110);
    expect(lineC.preferredVendorId).toBe(vendorA.id);

    const mixedLines = quote.lineItems.filter((li: any) => li.materialId === matMixed.id);
    expect(mixedLines).toHaveLength(3);
    expect(mixedLines.find((l: any) => l.costBasis === "STOCK")?.unitCostSnapshot).toBe(80);
    expect(mixedLines.find((l: any) => l.costBasis === "STOCK")?.quantity).toBe(5);
    expect(mixedLines.find((l: any) => l.costBasis === "TRANSFER")?.unitCostSnapshot).toBe(95);
    expect(mixedLines.find((l: any) => l.costBasis === "TRANSFER")?.quantity).toBe(3);
    expect(mixedLines.find((l: any) => l.costBasis === "BID")?.unitCostSnapshot).toBe(115);
    expect(mixedLines.find((l: any) => l.costBasis === "BID")?.quantity).toBe(2);

    // Submit & approve quote (SoD: Salesperson submits, Admin approves)
    expect((await api("POST", `/api/transactions/${quote.id}/workflow`, { action: "SUBMIT" }, salespersonAuth)).status).toBe(200);
    expect((await api("POST", `/api/transactions/${quote.id}/workflow`, { action: "APPROVE" }, adminAuth)).status).toBe(200);

    // Convert quote to Sales Order -> verify snapshots copied to SalesOrderItem
    const soRes = await api(
      "POST",
      `/api/sales/orders/from-quote/${quote.id}`,
      { warehouseId: wh1.id, clientPoNumber: `CPO-${suffix}` },
      salesManagerAuth
    );
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    createdSoIds.push(so.id);
    expect(so.items).toHaveLength(6);

    const soItemA = so.items.find((i: any) => i.materialId === matA.id);
    expect(soItemA.costBasis).toBe("STOCK");
    expect(soItemA.unitCostSnapshot).toBe(80);
    expect(soItemA.costSnapshotAt).toBeTruthy();

    // Simulate WAC rising +10% on WH1 for matA (80 -> 88, exceeds default 5% tradingCostDriftPct)
    await prisma.warehouseStock.update({
      where: { warehouseId_materialId: { warehouseId: wh1.id, materialId: matA.id } },
      data: { avgUnitCost: 88 },
    });

    // 1. Confirm without drift approval -> 409 COST_DRIFT_APPROVAL_REQUIRED with driftList
    const blockedDrift = await api(
      "PUT",
      `/api/sales/orders/${so.id}/confirm`,
      { allowBackToBack: true },
      salesManagerAuth
    );
    expect(blockedDrift.status).toBe(409);
    expect(blockedDrift.data.code).toBe("COST_DRIFT_APPROVAL_REQUIRED");
    expect(blockedDrift.data.thresholdPct).toBe(5);
    expect(Array.isArray(blockedDrift.data.driftList)).toBe(true);
    const driftA = blockedDrift.data.driftList.find((d: any) => d.materialId === matA.id);
    expect(driftA).toBeTruthy();
    expect(driftA.unitCostSnapshot).toBe(80);
    expect(driftA.currentWac).toBe(88);
    expect(driftA.driftPct).toBe(10);

    // 2. Salesperson (has rfqs:edit but NOT rfqs:approve or finance:approve) cannot approve drift -> 403
    const forbiddenDrift = await api(
      "PUT",
      `/api/sales/orders/${so.id}/confirm`,
      { allowBackToBack: true, approveCostDrift: true, costDriftReason: "Attempting without approval permission" },
      salespersonAuth
    );
    expect(forbiddenDrift.status).toBe(403);
    expect(forbiddenDrift.data.code).toBe("COST_DRIFT_APPROVAL_FORBIDDEN");

    // 3. Finance Manager (HAS finance:approve) without a reason -> 400 COST_DRIFT_REASON_REQUIRED
    const noReasonDrift = await api(
      "PUT",
      `/api/sales/orders/${so.id}/confirm`,
      { allowBackToBack: true, approveCostDrift: true },
      financeManagerAuth
    );
    expect(noReasonDrift.status).toBe(400);
    expect(noReasonDrift.data.code).toBe("COST_DRIFT_REASON_REQUIRED");

    // 4. Finance Manager (HAS finance:approve) WITH a written reason -> 200 CONFIRMED & audited!
    const approvedDrift = await api(
      "PUT",
      `/api/sales/orders/${so.id}/confirm`,
      {
        allowBackToBack: true,
        approveCostDrift: true,
        costDriftReason: "Approved 10% copper WAC increase; margin remains acceptable for key client",
      },
      financeManagerAuth
    );
    expect(approvedDrift.status).toBe(200);
    expect(approvedDrift.data.status).toBe("CONFIRMED");

    const driftAudit = await prisma.auditLog.findFirst({
      where: { entity: "SalesOrder", entityId: so.id, action: "COST_DRIFT_OVERRIDE" },
    });
    expect(driftAudit).toBeTruthy();
    expect(driftAudit?.actorId).toBe(financeManagerUser.id);
    expect(driftAudit?.details).toContain("Approved 10% copper WAC increase");
  });

  it("4. BUY lines at 100 with default-warehouse WAC 130 confirm without drift error, while STOCK drift returns 409; sourcing availability flags wacFallbackWarning when warehouse has no WAC", async () => {
    // Seed WH1 stock for matC at WAC 130 (30% higher than BUY bid of 100)
    await prisma.warehouseStock.upsert({
      where: { warehouseId_materialId: { warehouseId: wh1.id, materialId: matC.id } },
      update: { quantity: 10, reservedQuantity: 0, avgUnitCost: 130 },
      create: { warehouseId: wh1.id, materialId: matC.id, quantity: 10, reservedQuantity: 0, avgUnitCost: 130 },
    });

    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-BUY-DRIFT-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: `BUY Drift Skip & WAC Fallback ${suffix}`,
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfq.id);

    // Record and select BUY bid at 100 for matC
    const bidRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/vendor-bids`,
      { materialId: matC.id, vendorId: vendorA.id, quantity: 5, unitCost: 100, leadTimeDays: 5 },
      salespersonAuth
    );
    expect(bidRes.status).toBe(201);
    expect((await api("POST", `/api/rfqs/${rfq.id}/vendor-bids/${bidRes.data.id}/select`, {}, salespersonAuth)).status).toBe(200);

    // Save BUY sourcing decision for matC
    const saveRes = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [{ materialId: matC.id, requestedQty: 5, mode: "BUY", buyQty: 5 }],
      salespersonAuth
    );
    expect(saveRes.status).toBe(200);
    // matC has WAC 130 in wh1, so line-level wacFallbackWarning is false, while wh2 has no stock -> wh2.wacFallback === true
    const matCLine = saveRes.data.lines.find((l: any) => l.materialId === matC.id);
    expect(matCLine.wacFallbackWarning).toBe(false);
    expect(matCLine.warehouses.find((w: any) => w.warehouseId === wh2.id)?.wacFallback).toBe(true);

    // Check wacFallbackWarning === true on a material with NO warehouse WAC anywhere
    const matNoWac = await prisma.material.create({
      data: {
        code: `MAT-NOWAC-${suffix}`,
        name: `Unstocked Spec Item ${suffix}`,
        category: "General",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        minStock: 1,
        unitCost: 75,
        sellingPrice: 100,
        status: "ACTIVE",
      },
    });
    const rfqFallback = await prisma.rfq.create({
      data: {
        code: `RFQ-FB-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: `WAC Fallback Check ${suffix}`,
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfqFallback.id);
    await api(
      "POST",
      `/api/rfqs/${rfqFallback.id}/vendor-bids`,
      { materialId: matNoWac.id, vendorId: vendorA.id, quantity: 2, unitCost: 70 },
      salespersonAuth
    );
    const fbAvail = await api("GET", `/api/rfqs/${rfqFallback.id}/sourcing-availability`, undefined, salespersonAuth);
    expect(fbAvail.status).toBe(200);
    const fbLine = fbAvail.data.lines.find((l: any) => l.materialId === matNoWac.id);
    expect(fbLine.wacFallbackWarning).toBe(true);
    expect(fbLine.wacFallbackMessage).toBeTruthy();

    // Build quote from BUY sourcing (unitCostSnapshot = 100, costBasis = "BID"), approve, convert to SO on WH1 (where WAC is 130)
    const quoteRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/build-quote-from-bids`,
      { markupPct: 25 },
      salesManagerAuth
    );
    expect(quoteRes.status).toBe(201);
    createdTxIds.push(quoteRes.data.id);
    expect(quoteRes.data.lineItems[0].costBasis).toBe("BID");
    expect(quoteRes.data.lineItems[0].unitCostSnapshot).toBe(100);

    expect((await api("POST", `/api/transactions/${quoteRes.data.id}/workflow`, { action: "SUBMIT" }, salespersonAuth)).status).toBe(200);
    expect((await api("POST", `/api/transactions/${quoteRes.data.id}/workflow`, { action: "APPROVE" }, adminAuth)).status).toBe(200);

    const soRes = await api(
      "POST",
      `/api/sales/orders/from-quote/${quoteRes.data.id}`,
      { warehouseId: wh1.id, clientPoNumber: `CPO-BUY-${suffix}` },
      salesManagerAuth
    );
    expect(soRes.status).toBe(201);
    createdSoIds.push(soRes.data.id);

    // Confirming a BUY line at 100 when WH1 WAC is 130 MUST succeed (200 CONFIRMED) without drift error!
    const confirmBuyRes = await api(
      "PUT",
      `/api/sales/orders/${soRes.data.id}/confirm`,
      { allowBackToBack: true },
      salesManagerAuth
    );
    expect(confirmBuyRes.status).toBe(200);
    expect(confirmBuyRes.data.status).toBe("CONFIRMED");

    // Clean up local helper material
    await prisma.vendorQuoteBid.deleteMany({ where: { rfqId: rfqFallback.id } });
    await prisma.material.delete({ where: { id: matNoWac.id } });
  });
});
