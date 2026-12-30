import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "node:http";
import jwt from "jsonwebtoken";
import { prisma, roundHalala } from "./utils";
import procurementRouter from "./routes/procurement";
import salesRouter from "./routes/sales";
import { allocateChargeAcrossLines } from "./modules/procurement/landed-cost.service";

const JWT_SECRET = process.env.JWT_SECRET || "super-secret-erp-jwt-key-2026-dev-only";

describe("Trading Workflow Group 2: Landed Cost in WAC, Charge Allocation & Late Freight Adjustments", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `GRP2-${Date.now()}`;

  let procOfficerUser: any;
  let procManagerUser: any;
  let adminUser: any;

  let procOfficerAuth = "";
  let procManagerAuth = "";
  let adminAuth = "";

  let client: any;
  let vendor: any;
  let freightVendor: any;
  let warehouse: any;
  let matTwoReceipts: any;
  let matLateFreight: any;

  const createdPoIds: string[] = [];
  const createdGrnIds: string[] = [];
  const createdSoIds: string[] = [];
  const createdDnIds: string[] = [];
  const createdJvIds: string[] = [];

  function signAuth(user: { id: string; email: string; name: string; role: string }) {
    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, sessionVersion: 1 },
      JWT_SECRET,
      { expiresIn: "1h" }
    );
    return `Bearer ${token}`;
  }

  async function api(
    method: string,
    path: string,
    body?: any,
    authHeader?: string,
    extraHeaders?: Record<string, string>
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader || procManagerAuth,
        ...(extraHeaders || {}),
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
    app.use("/api/procurement", procurementRouter);
    app.use("/api/sales", salesRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    procOfficerUser = await prisma.user.create({
      data: {
        email: `pofficer-${suffix}@test.local`,
        passwordHash: "hash",
        name: "Procurement Supervisor Test",
        role: "Supervisor",
        isActive: true,
        sessionVersion: 1,
      },
    });
    procManagerUser = await prisma.user.create({
      data: {
        email: `pmgr-${suffix}@test.local`,
        passwordHash: "hash",
        name: "Procurement Manager Test",
        role: "Procurement Manager",
        isActive: true,
        sessionVersion: 1,
      },
    });
    adminUser = await prisma.user.create({
      data: {
        email: `admin-${suffix}@test.local`,
        passwordHash: "hash",
        name: "Admin Approver Test",
        role: "Admin",
        isActive: true,
        sessionVersion: 1,
      },
    });

    procOfficerAuth = signAuth(procOfficerUser);
    procManagerAuth = signAuth(procManagerUser);
    adminAuth = signAuth(adminUser);

    client = await prisma.client.create({
      data: { code: `CLI-${suffix}`, name: `Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    vendor = await prisma.client.create({
      data: { code: `VND-${suffix}`, name: `Vendor ${suffix}`, type: "VENDOR", status: "ACTIVE" },
    });
    freightVendor = await prisma.client.create({
      data: { code: `FRT-${suffix}`, name: `Freight Carrier ${suffix}`, type: "VENDOR", status: "ACTIVE" },
    });
    warehouse = await prisma.warehouse.create({
      data: { code: `WH-${suffix}`, name: `Landed Cost WH ${suffix}`, isActive: true, isDefault: false },
    });
    matTwoReceipts = await prisma.material.create({
      data: {
        code: `MAT-LC1-${suffix}`,
        name: `Steel Valve ${suffix}`,
        unit: "PCS",
        weightKg: 10,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 250,
        status: "ACTIVE",
      },
    });
    matLateFreight = await prisma.material.create({
      data: {
        code: `MAT-LC2-${suffix}`,
        name: `Industrial Pump ${suffix}`,
        unit: "PCS",
        weightKg: 25,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 200,
        status: "ACTIVE",
      },
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Cleanup in strict FK-safe order
    if (createdDnIds.length) {
      await prisma.deliveryNoteItem.deleteMany({ where: { deliveryNoteId: { in: createdDnIds } } }).catch(() => {});
      await prisma.deliveryNote.deleteMany({ where: { id: { in: createdDnIds } } }).catch(() => {});
    }
    if (createdGrnIds.length) {
      const grnCharges = await prisma.grnCharge.findMany({ where: { grnId: { in: createdGrnIds } }, select: { id: true, journalEntryId: true } });
      for (const gc of grnCharges) {
        if (gc.journalEntryId) createdJvIds.push(gc.journalEntryId);
      }
      await prisma.grnCharge.deleteMany({ where: { grnId: { in: createdGrnIds } } }).catch(() => {});
      await prisma.grnItem.deleteMany({ where: { grnId: { in: createdGrnIds } } }).catch(() => {});
      const grnJvs = await prisma.journalEntry.findMany({ where: { referenceType: "GRN", referenceId: { in: createdGrnIds } }, select: { id: true } });
      for (const jv of grnJvs) createdJvIds.push(jv.id);
      await prisma.grn.deleteMany({ where: { id: { in: createdGrnIds } } }).catch(() => {});
    }
    if (createdPoIds.length) {
      await prisma.purchaseOrderCharge.deleteMany({ where: { purchaseOrderId: { in: createdPoIds } } }).catch(() => {});
      await prisma.poItem.deleteMany({ where: { poId: { in: createdPoIds } } }).catch(() => {});
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } }).catch(() => {});
    }
    if (createdSoIds.length) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: { in: createdSoIds } } }).catch(() => {});
      await prisma.salesOrder.deleteMany({ where: { id: { in: createdSoIds } } }).catch(() => {});
    }
    if (matTwoReceipts || matLateFreight) {
      const matIds = [matTwoReceipts?.id, matLateFreight?.id].filter(Boolean);
      await prisma.materialMovement.deleteMany({ where: { materialId: { in: matIds } } }).catch(() => {});
      await prisma.warehouseStock.deleteMany({ where: { materialId: { in: matIds } } }).catch(() => {});
      await prisma.material.deleteMany({ where: { id: { in: matIds } } }).catch(() => {});
    }
    if (createdJvIds.length) {
      const uniqueJvs = [...new Set(createdJvIds)];
      await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: uniqueJvs } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { id: { in: uniqueJvs } } }).catch(() => {});
    }
    if (warehouse?.id) await prisma.warehouse.delete({ where: { id: warehouse.id } }).catch(() => {});
    for (const c of [client, vendor, freightVendor]) {
      if (c?.id) await prisma.client.delete({ where: { id: c.id } }).catch(() => {});
    }
    for (const u of [procOfficerUser, procManagerUser, adminUser]) {
      if (u?.id) await prisma.user.delete({ where: { id: u.id } }).catch(() => {});
    }
  });

  it("1. Allocates landed charges by VALUE, QUANTITY, and WEIGHT with exact halala sum (last line takes remainder)", () => {
    const equalLines = [
      { id: "L1", quantity: 10, unitPrice: 100, weightKg: 2 },
      { id: "L2", quantity: 10, unitPrice: 100, weightKg: 2 },
      { id: "L3", quantity: 10, unitPrice: 100, weightKg: 2 },
    ];
    for (const basis of ["VALUE", "QUANTITY", "WEIGHT"] as const) {
      const alloc = allocateChargeAcrossLines(100, basis, equalLines);
      expect(alloc.map((a) => a.allocatedAmount)).toEqual([33.33, 33.33, 33.34]);
      const sum = roundHalala(alloc.reduce((s, a) => s + a.allocatedAmount, 0));
      expect(sum).toBe(100);
    }

    const variedLines = [
      { id: "A", quantity: 2, unitPrice: 500, weightKg: 1 }, // value=1000, qty=2, weight=2
      { id: "B", quantity: 5, unitPrice: 100, weightKg: 4 }, // value=500,  qty=5, weight=20
      { id: "C", quantity: 3, unitPrice: 166.67, weightKg: 6 }, // value=500.01, qty=3, weight=18
    ];

    const byValue = allocateChargeAcrossLines(250.37, "VALUE", variedLines);
    expect(roundHalala(byValue.reduce((s, a) => s + a.allocatedAmount, 0))).toBe(250.37);
    expect(byValue[0].allocatedAmount).toBeGreaterThan(byValue[1].allocatedAmount);

    const byQty = allocateChargeAcrossLines(250.37, "QUANTITY", variedLines);
    expect(roundHalala(byQty.reduce((s, a) => s + a.allocatedAmount, 0))).toBe(250.37);
    // Qty ratios: 2/10 = 20%, 5/10 = 50%, 3/10 = 30%
    expect(byQty[0].allocatedAmount).toBe(50.07);
    expect(byQty[1].allocatedAmount).toBe(125.19);
    expect(byQty[2].allocatedAmount).toBe(75.11);

    const byWeight = allocateChargeAcrossLines(400, "WEIGHT", variedLines);
    // Weight drivers: 2, 20, 18 (sum = 40) -> exact 20, 200, 180
    expect(byWeight.map((a) => a.allocatedAmount)).toEqual([20, 200, 180]);
    expect(roundHalala(byWeight.reduce((s, a) => s + a.allocatedAmount, 0))).toBe(400);
  });

  it("2. Enforces Separation of Duties on PO charge approval and blocks adding PO charges after full receipt", async () => {
    const poRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [
          {
            description: matTwoReceipts.name,
            materialId: matTwoReceipts.id,
            quantity: 10,
            unitPrice: 100,
            weightKg: 10,
          },
        ],
      },
      procOfficerAuth
    );
    expect(poRes.status).toBe(201);
    const po = poRes.data;
    createdPoIds.push(po.id);

    // Approve PO
    const approvePoRes = await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, procManagerAuth);
    expect(approvePoRes.status).toBe(200);

    // Procurement Manager creates a charge and tries to approve their OWN charge -> 403 SOD_VIOLATION
    const selfChargeRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges`,
      {
        chargeType: "FREIGHT",
        description: "Sea freight",
        amount: 200,
        vatAmount: 30,
        allocationBasis: "VALUE",
        supplierId: freightVendor.id,
      },
      procManagerAuth
    );
    expect(selfChargeRes.status).toBe(201);
    expect(selfChargeRes.data.status).toBe("PENDING_APPROVAL");
    const chargeId = selfChargeRes.data.id;

    const selfApproveRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges/${chargeId}/approve`,
      { decision: "APPROVE" },
      procManagerAuth
    );
    expect(selfApproveRes.status).toBe(403);
    expect(selfApproveRes.data.code).toBe("SOD_VIOLATION");

    // Officer without procurement:approve cannot approve -> 403
    const officerApproveRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges/${chargeId}/approve`,
      { decision: "APPROVE" },
      procOfficerAuth
    );
    expect(officerApproveRes.status).toBe(403);

    // Independent approver (Admin with procurement:approve) succeeds
    const adminApproveRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges/${chargeId}/approve`,
      { decision: "APPROVE" },
      adminAuth
    );
    expect(adminApproveRes.status).toBe(200);
    expect(adminApproveRes.data.status).toBe("APPROVED");

    // PO detail reflects landed unit cost = 100 + 200/10 = 120.00
    const poDetailRes = await api("GET", `/api/procurement/pos/${po.id}`, undefined, adminAuth);
    expect(poDetailRes.status).toBe(200);
    expect(poDetailRes.data.items[0].landedUnitCost).toBe(120);
    expect(poDetailRes.data.landedCostSummary.totalLandedAmount).toBe(1200);

    // Receive GRN #1 (10 units @ 100 + 200 freight + 30 VAT, no invoiceRef -> Cr 2025 Accrued Charges)
    const grn1Res = await api(
      "POST",
      `/api/procurement/pos/${po.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: po.items[0].id, receivedQuantity: 10 }],
      },
      adminAuth
    );
    expect(grn1Res.status).toBe(201);
    createdGrnIds.push(grn1Res.data.id);
    expect(grn1Res.data.totalGoodsValue).toBe(1000);
    expect(grn1Res.data.totalChargesValue).toBe(200);
    expect(grn1Res.data.items[0].landedUnitCost).toBe(120);

    // Journal balances: Dr 1300 = 1200, Dr 1050 = 30, Cr 2020 = 1000, Cr 2025 = 230
    const jv1 = grn1Res.data.journalEntry;
    expect(jv1).toBeTruthy();
    expect(roundHalala(jv1.totalDebit)).toBe(1230);
    expect(roundHalala(jv1.totalCredit)).toBe(1230);
    const linesByCode1 = new Map<string, { debit: number; credit: number }>();
    for (const ln of jv1.lines) {
      linesByCode1.set(ln.account.code, { debit: Number(ln.debit), credit: Number(ln.credit) });
    }
    expect(linesByCode1.get("1300")).toEqual({ debit: 1200, credit: 0 });
    expect(linesByCode1.get("1050")).toEqual({ debit: 30, credit: 0 });
    expect(linesByCode1.get("2020")).toEqual({ debit: 0, credit: 1000 });
    expect(linesByCode1.get("2025")).toEqual({ debit: 0, credit: 230 });

    // Adding a new PO charge after PO is fully received -> 409 PO_ALREADY_FULLY_RECEIVED
    const latePoChargeRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges`,
      {
        chargeType: "HANDLING",
        amount: 50,
        allocationBasis: "VALUE",
      },
      procOfficerAuth
    );
    expect(latePoChargeRes.status).toBe(409);
    expect(latePoChargeRes.data.code).toBe("PO_ALREADY_FULLY_RECEIVED");

    // Second receipt on PO #2: 10 units @ 140 + 100 customs + 15 VAT WITH invoiceRef -> Cr 2010 AP
    const po2Res = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [
          {
            description: matTwoReceipts.name,
            materialId: matTwoReceipts.id,
            quantity: 10,
            unitPrice: 140,
            weightKg: 10,
          },
        ],
      },
      procOfficerAuth
    );
    expect(po2Res.status).toBe(201);
    const po2 = po2Res.data;
    createdPoIds.push(po2.id);

    await api("PUT", `/api/procurement/pos/${po2.id}`, { status: "APPROVED" }, procManagerAuth);

    const c2Res = await api(
      "POST",
      `/api/procurement/pos/${po2.id}/charges`,
      {
        chargeType: "CUSTOMS",
        amount: 100,
        vatAmount: 15,
        allocationBasis: "QUANTITY",
        supplierId: freightVendor.id,
        invoiceRef: `CUST-INV-${suffix}`,
      },
      procOfficerAuth
    );
    expect(c2Res.status).toBe(201);
    const c2Approve = await api(
      "POST",
      `/api/procurement/pos/${po2.id}/charges/${c2Res.data.id}/approve`,
      { decision: "APPROVE" },
      procManagerAuth
    );
    expect(c2Approve.status).toBe(200);

    const grn2Res = await api(
      "POST",
      `/api/procurement/pos/${po2.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: po2.items[0].id, receivedQuantity: 10 }],
      },
      adminAuth
    );
    expect(grn2Res.status).toBe(201);
    createdGrnIds.push(grn2Res.data.id);
    expect(grn2Res.data.items[0].landedUnitCost).toBe(150);

    // Journal #2: Dr 1300 = 1500, Dr 1050 = 15, Cr 2020 = 1400, Cr 2010 = 115 (invoiceRef -> AP)
    const jv2 = grn2Res.data.journalEntry;
    expect(roundHalala(jv2.totalDebit)).toBe(1515);
    expect(roundHalala(jv2.totalCredit)).toBe(1515);
    const linesByCode2 = new Map<string, { debit: number; credit: number }>();
    for (const ln of jv2.lines) {
      linesByCode2.set(ln.account.code, { debit: Number(ln.debit), credit: Number(ln.credit) });
    }
    expect(linesByCode2.get("1300")).toEqual({ debit: 1500, credit: 0 });
    expect(linesByCode2.get("1050")).toEqual({ debit: 15, credit: 0 });
    expect(linesByCode2.get("2020")).toEqual({ debit: 0, credit: 1400 });
    expect(linesByCode2.get("2010")).toEqual({ debit: 0, credit: 115 });

    // Hand calculation WAC after 2 receipts: (10 * 120 + 10 * 150) / 20 = 2700 / 20 = 135.00 SAR
    const wsAfter = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matTwoReceipts.id } },
    });
    const matAfter = await prisma.material.findUnique({ where: { id: matTwoReceipts.id } });
    expect(wsAfter?.quantity).toBe(20);
    expect(wsAfter?.avgUnitCost).toBe(135);
    expect(matAfter?.unitCost).toBe(135);
  });

  it("3. Late freight charge splits between Inventory (remaining on-hand) and COGS (sold), balances GL, enforces SoD/idempotency, and updates live margin", async () => {
    // Create Sales Order for 10 units @ 200.00 SAR (subtotal 2,000.00)
    const so = await prisma.salesOrder.create({
      data: {
        code: `SO-LC-${suffix}`,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "CONFIRMED",
        subtotal: 2000,
        vatTotal: 300,
        grossTotal: 2300,
        items: {
          create: [
            {
              materialId: matLateFreight.id,
              description: matLateFreight.name,
              quantity: 10,
              unitPrice: 200,
              estimatedUnitCost: 100,
              lineTotal: 2000,
              vatRate: 0.15,
              vatAmount: 300,
              grossAmount: 2300,
            },
          ],
        },
      },
      include: { items: true },
    });
    createdSoIds.push(so.id);

    // Back-to-Back PO linked to SO: 10 units @ 100.00 + 200.00 approved freight
    const poRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        salesOrderId: so.id,
        deliveryMode: "BACK_TO_BACK_SALES",
        items: [
          {
            description: matLateFreight.name,
            materialId: matLateFreight.id,
            salesOrderItemId: so.items[0].id,
            quantity: 10,
            unitPrice: 100,
          },
        ],
      },
      procOfficerAuth
    );
    expect(poRes.status).toBe(201);
    const po = poRes.data;
    createdPoIds.push(po.id);

    await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, procManagerAuth);

    const poChargeRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges`,
      {
        chargeType: "FREIGHT",
        amount: 200,
        vatAmount: 0,
        allocationBasis: "VALUE",
      },
      procOfficerAuth
    );
    expect(poChargeRes.status).toBe(201);
    await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges/${poChargeRes.data.id}/approve`,
      { decision: "APPROVE" },
      procManagerAuth
    );

    // Receive all 10 units -> WAC = (1000 + 200) / 10 = 120.00
    const grnRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: po.items[0].id, receivedQuantity: 10 }],
      },
      procOfficerAuth
    );
    expect(grnRes.status).toBe(201);
    const grn = grnRes.data;
    createdGrnIds.push(grn.id);

    const wsBeforeSale = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matLateFreight.id } },
    });
    expect(wsBeforeSale?.quantity).toBe(10);
    expect(wsBeforeSale?.avgUnitCost).toBe(120);

    // Create & dispatch Delivery Note for 6 units -> COGS = 6 * 120 = 720.00; 4 units remain on-hand
    const dnCreateRes = await api(
      "POST",
      "/api/sales/delivery-notes",
      {
        salesOrderId: so.id,
        warehouseId: warehouse.id,
        items: [{ salesOrderItemId: so.items[0].id, quantity: 6 }],
      },
      adminAuth
    );
    expect(dnCreateRes.status).toBe(201);
    createdDnIds.push(dnCreateRes.data.id);

    const dnDispatchRes = await api(
      "POST",
      `/api/sales/delivery-notes/${dnCreateRes.data.id}/dispatch`,
      {},
      adminAuth
    );
    expect(dnDispatchRes.status).toBe(200);
    if (dnDispatchRes.data?.journalEntry?.id) {
      createdJvIds.push(dnDispatchRes.data.journalEntry.id);
    }

    const wsAfterSale = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matLateFreight.id } },
    });
    expect(wsAfterSale?.quantity).toBe(4);
    expect(wsAfterSale?.avgUnitCost).toBe(120);

    // Late freight invoice arrives for the GRN: 100.00 SAR + 15.00 SAR VAT, invoiceRef = "LATE-FRT-77"
    const lateChargeRes = await api(
      "POST",
      `/api/procurement/grns/${grn.id}/charges`,
      {
        chargeType: "FREIGHT",
        description: "Late port demurrage & drayage invoice",
        amount: 100,
        vatAmount: 15,
        allocationBasis: "VALUE",
        supplierId: freightVendor.id,
        invoiceRef: `LATE-FRT-${suffix}`,
      },
      procManagerAuth
    );
    expect(lateChargeRes.status).toBe(201);
    const lateChargeId = lateChargeRes.data.id;

    // Creator cannot approve their own GRN charge (SoD)
    const sodRes = await api(
      "POST",
      `/api/procurement/grns/${grn.id}/charges/${lateChargeId}/approve`,
      { decision: "APPROVE" },
      procManagerAuth,
      { "Idempotency-Key": `sod-${suffix}` }
    );
    expect(sodRes.status).toBe(403);
    expect(sodRes.data.code).toBe("SOD_VIOLATION");

    // Missing Idempotency-Key -> 400
    const noIdempRes = await api(
      "POST",
      `/api/procurement/grns/${grn.id}/charges/${lateChargeId}/approve`,
      { decision: "APPROVE" },
      adminAuth
    );
    expect(noIdempRes.status).toBe(400);

    // Independent approver with Idempotency-Key -> splits 40.00 Inventory (4/10) + 60.00 COGS (6/10) = 100.00
    const idempKey = `approve-late-${suffix}`;
    const approveLateRes = await api(
      "POST",
      `/api/procurement/grns/${grn.id}/charges/${lateChargeId}/approve`,
      { decision: "APPROVE" },
      adminAuth,
      { "Idempotency-Key": idempKey }
    );
    expect(approveLateRes.status).toBe(200);
    const appliedCharge = approveLateRes.data.charge;
    expect(appliedCharge.status).toBe("APPLIED");
    expect(appliedCharge.capitalizedAmount).toBe(40);
    expect(appliedCharge.expensedCogsAmount).toBe(60);
    expect(roundHalala(appliedCharge.capitalizedAmount + appliedCharge.expensedCogsAmount)).toBe(100);

    // Verify journal balances: Dr 1300 = 40, Dr 5010 = 60, Dr 1050 = 15, Cr 2010 = 115
    const lateJv = approveLateRes.data.journalEntry;
    expect(lateJv).toBeTruthy();
    createdJvIds.push(lateJv.id);
    expect(roundHalala(lateJv.totalDebit)).toBe(115);
    expect(roundHalala(lateJv.totalCredit)).toBe(115);
    const lateLines = new Map<string, { debit: number; credit: number }>();
    for (const ln of lateJv.lines) {
      lateLines.set(ln.account.code, { debit: Number(ln.debit), credit: Number(ln.credit) });
    }
    expect(lateLines.get("1300")).toEqual({ debit: 40, credit: 0 });
    expect(lateLines.get("5010")).toEqual({ debit: 60, credit: 0 });
    expect(lateLines.get("1050")).toEqual({ debit: 15, credit: 0 });
    expect(lateLines.get("2010")).toEqual({ debit: 0, credit: 115 });

    // Remaining 4 units in warehouse now have WAC = (4 * 120 + 40) / 4 = 130.00 SAR
    const wsAfterLate = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matLateFreight.id } },
    });
    expect(wsAfterLate?.quantity).toBe(4);
    expect(wsAfterLate?.avgUnitCost).toBe(130);

    // Idempotent replay with same key returns same 200 without creating a second journal
    const replayRes = await api(
      "POST",
      `/api/procurement/grns/${grn.id}/charges/${lateChargeId}/approve`,
      { decision: "APPROVE" },
      adminAuth,
      { "Idempotency-Key": idempKey }
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.data.journalEntry.id).toBe(lateJv.id);

    // Verify getSalesOrderFulfillmentChain uses landed unit cost & late COGS adjustment in live margin
    const chainRes = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`, undefined, adminAuth);
    expect(chainRes.status).toBe(200);
    expect(chainRes.data.lineFulfillment[0].landedUnitCost).toBe(130);
    expect(chainRes.data.lineFulfillment[0].allocatedLandedCharges).toBe(300);
    expect(chainRes.data.economics.committedPoGoodsExVat).toBe(1000);
    expect(chainRes.data.economics.totalLandedChargesExVat).toBe(300);
    expect(chainRes.data.economics.committedPoCostExVat).toBe(1300);
    expect(chainRes.data.economics.deliveryNotesCogsExVat).toBe(720);
    expect(chainRes.data.economics.lateCogsAdjustmentExVat).toBe(60);
    expect(chainRes.data.economics.actualCogsExVat).toBe(780);
    // Live gross profit = 2000 revenue - 780 actual COGS (including 60 late freight COGS) = 1220.00 (61%)
    expect(chainRes.data.economics.realizedGrossProfit).toBe(1220);
    expect(chainRes.data.economics.realizedMarginPct).toBe(61);
  });
});
