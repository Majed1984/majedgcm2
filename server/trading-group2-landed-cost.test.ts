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
  const createdVendorBillIds: string[] = [];
  const createdMaterialIds: string[] = [];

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
      const grnCharges = await prisma.grnCharge.findMany({
        where: { grnId: { in: createdGrnIds } },
        select: { id: true, journalEntryId: true, settlementJournalEntryId: true },
      });
      for (const gc of grnCharges) {
        if (gc.journalEntryId) createdJvIds.push(gc.journalEntryId);
        if (gc.settlementJournalEntryId) createdJvIds.push(gc.settlementJournalEntryId);
      }
      await prisma.grnCharge.deleteMany({ where: { grnId: { in: createdGrnIds } } }).catch(() => {});
      await prisma.grnItem.deleteMany({ where: { grnId: { in: createdGrnIds } } }).catch(() => {});
      const grnJvs = await prisma.journalEntry.findMany({ where: { referenceType: "GRN", referenceId: { in: createdGrnIds } }, select: { id: true } });
      for (const jv of grnJvs) createdJvIds.push(jv.id);
      await prisma.grn.deleteMany({ where: { id: { in: createdGrnIds } } }).catch(() => {});
    }
    if (createdPoIds.length) {
      const poCharges = await prisma.purchaseOrderCharge.findMany({
        where: { purchaseOrderId: { in: createdPoIds } },
        select: { id: true, journalEntryId: true, settlementJournalEntryId: true },
      });
      for (const pc of poCharges) {
        if (pc.journalEntryId) createdJvIds.push(pc.journalEntryId);
        if (pc.settlementJournalEntryId) createdJvIds.push(pc.settlementJournalEntryId);
      }
      await prisma.purchaseOrderCharge.deleteMany({ where: { purchaseOrderId: { in: createdPoIds } } }).catch(() => {});
    }
    if (createdVendorBillIds.length) {
      const vbJvs = await prisma.journalEntry.findMany({
        where: { referenceType: "VENDOR_BILL", referenceId: { in: createdVendorBillIds } },
        select: { id: true },
      });
      for (const jv of vbJvs) createdJvIds.push(jv.id);
      await prisma.vendorBillItem.deleteMany({ where: { billId: { in: createdVendorBillIds } } }).catch(() => {});
      await prisma.vendorBill.deleteMany({ where: { id: { in: createdVendorBillIds } } }).catch(() => {});
    }
    if (createdPoIds.length) {
      await prisma.poItem.deleteMany({ where: { poId: { in: createdPoIds } } }).catch(() => {});
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } }).catch(() => {});
    }
    if (createdSoIds.length) {
      await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: { in: createdSoIds } } }).catch(() => {});
      await prisma.salesOrder.deleteMany({ where: { id: { in: createdSoIds } } }).catch(() => {});
    }
    const allMatIds = [...new Set([matTwoReceipts?.id, matLateFreight?.id, ...createdMaterialIds].filter(Boolean) as string[])];
    if (allMatIds.length) {
      await prisma.materialMovement.deleteMany({ where: { materialId: { in: allMatIds } } }).catch(() => {});
      await prisma.warehouseStock.deleteMany({ where: { materialId: { in: allMatIds } } }).catch(() => {});
      await prisma.material.deleteMany({ where: { id: { in: allMatIds } } }).catch(() => {});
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

  it("4. Part A1: Links vendor bills to accrued and invoiced charges, clears 2025 to zero without doubling AP, enforces SoD/single-link/coverage, and reconciles accrued report", async () => {
    const matA1 = await prisma.material.create({
      data: {
        code: `MAT-A1-${suffix}`,
        name: `Settlement Flange ${suffix}`,
        unit: "PCS",
        weightKg: 5,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 300,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matA1.id);

    // Helper to query net credit balance (credit - debit) of a GL account across specific JE IDs
    const getGlDelta = async (accountCode: string, jeIds: string[]) => {
      if (!jeIds.length) return 0;
      const agg = await prisma.journalEntryLine.aggregate({
        where: {
          account: { code: accountCode },
          journalEntryId: { in: jeIds },
          journalEntry: { status: "POSTED" },
        },
        _sum: { credit: true, debit: true },
      });
      return roundHalala(Number(agg._sum.credit || 0) - Number(agg._sum.debit || 0));
    };

    // --- Scenario 4A: Accrued PO charge (no invoiceRef, amount 200, VAT 0) -> GRN -> link-bill -> approve VendorBill ---
    const poRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ description: matA1.name, materialId: matA1.id, quantity: 10, unitPrice: 100, weightKg: 5 }],
      },
      procOfficerAuth
    );
    expect(poRes.status).toBe(201);
    const po = poRes.data;
    createdPoIds.push(po.id);
    await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, procManagerAuth);

    // Create accrued charge (created by procManagerUser so we can also test SoD on linking)
    const accChargeRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges`,
      {
        chargeType: "FREIGHT",
        description: "Accrued sea freight pending carrier bill",
        amount: 200,
        vatAmount: 0,
        allocationBasis: "VALUE",
        supplierId: freightVendor.id,
      },
      procManagerAuth
    );
    expect(accChargeRes.status).toBe(201);
    const accChargeId = accChargeRes.data.id;

    // Independent approver approves charge
    const appAccRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges/${accChargeId}/approve`,
      { decision: "APPROVE" },
      adminAuth
    );
    expect(appAccRes.status).toBe(200);

    // Receive GRN -> posts Dr 1300 = 1200, Cr 2020 = 1000, Cr 2025 = 200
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
    createdGrnIds.push(grnRes.data.id);
    const grnJeId = grnRes.data.journalEntry.id;
    createdJvIds.push(grnJeId);

    // Accrued landed charges report lists our unsettled charge and reconciles with GL 2025
    const repBefore = await api("GET", "/api/procurement/accrued-landed-charges", undefined, adminAuth);
    expect(repBefore.status).toBe(200);
    const listedAcc = repBefore.data.items.find((r: any) => r.chargeId === accChargeId);
    expect(listedAcc).toBeTruthy();
    expect(listedAcc.type).toBe("po");
    expect(listedAcc.amount).toBe(200);
    expect(listedAcc.ageDays).toBeGreaterThanOrEqual(0);

    // Create a freight VendorBill (DISCREPANCY / pending approval) for SAR 200 + 30 VAT = 230
    const freightBill = await prisma.vendorBill.create({
      data: {
        code: `VB-FRT-A1-${suffix}`,
        vendorBillNo: `CARRIER-INV-${suffix}`,
        supplierName: freightVendor.name,
        poId: po.id,
        submittedById: procOfficerUser.id,
        subtotal: 200,
        vatAmount: 30,
        totalAmount: 230,
        status: "DISCREPANCY",
        matchingStatus: "TOLERANCE_EXCEEDED",
        billItems: {
          create: [{ poItemId: po.items[0].id, quantityBilled: 2, unitPrice: 100, totalExVat: 200 }],
        },
      },
    });
    createdVendorBillIds.push(freightBill.id);

    // Small bill (total 100 < charge 200) must be refused with 409 VENDOR_BILL_INSUFFICIENT_AMOUNT
    const tinyBill = await prisma.vendorBill.create({
      data: {
        code: `VB-TINY-A1-${suffix}`,
        vendorBillNo: `TINY-INV-${suffix}`,
        supplierName: freightVendor.name,
        poId: po.id,
        submittedById: procOfficerUser.id,
        subtotal: 80,
        vatAmount: 12,
        totalAmount: 92,
        status: "DISCREPANCY",
        matchingStatus: "TOLERANCE_EXCEEDED",
        billItems: {
          create: [{ poItemId: po.items[0].id, quantityBilled: 1, unitPrice: 80, totalExVat: 80 }],
        },
      },
    });
    createdVendorBillIds.push(tinyBill.id);

    // 1. Creator (procManagerUser) cannot link their own charge -> 403 SOD_VIOLATION
    const sodLinkRes = await api(
      "POST",
      `/api/procurement/charges/po/${accChargeId}/link-bill`,
      { vendorBillId: freightBill.id },
      procManagerAuth,
      { "Idempotency-Key": `link-sod-${suffix}` }
    );
    expect(sodLinkRes.status).toBe(403);
    expect(sodLinkRes.data.code).toBe("SOD_VIOLATION");

    // 2. Missing Idempotency-Key -> 400
    const noKeyLinkRes = await api(
      "POST",
      `/api/procurement/charges/po/${accChargeId}/link-bill`,
      { vendorBillId: freightBill.id },
      adminAuth
    );
    expect(noKeyLinkRes.status).toBe(400);

    // 3. Bill amount smaller than charge -> 409 VENDOR_BILL_INSUFFICIENT_AMOUNT
    const smallLinkRes = await api(
      "POST",
      `/api/procurement/charges/po/${accChargeId}/link-bill`,
      { vendorBillId: tinyBill.id },
      adminAuth,
      { "Idempotency-Key": `link-small-${suffix}` }
    );
    expect(smallLinkRes.status).toBe(409);
    expect(smallLinkRes.data.code).toBe("VENDOR_BILL_INSUFFICIENT_AMOUNT");

    // 4. Independent approver links accrued charge to freightBill -> posts Dr 2025 200 / Cr 2010 200 (balanced, no VAT)
    const linkAccRes = await api(
      "POST",
      `/api/procurement/charges/po/${accChargeId}/link-bill`,
      { vendorBillId: freightBill.id },
      adminAuth,
      { "Idempotency-Key": `link-acc-${suffix}` }
    );
    expect(linkAccRes.status).toBe(200);
    expect(linkAccRes.data.settlementMode).toBe("ACCRUAL_CLEARED_TO_AP");
    const settleJe = linkAccRes.data.settlementJournalEntry;
    expect(settleJe).toBeTruthy();
    createdJvIds.push(settleJe.id);
    expect(roundHalala(settleJe.totalDebit)).toBe(200);
    expect(roundHalala(settleJe.totalCredit)).toBe(200);
    // No VAT line in settlement JE
    expect(settleJe.lines.some((l: any) => l.account.code === "1050")).toBe(false);

    // 5. Second link on the same charge must be refused (409 CHARGE_ALREADY_LINKED)
    const secondLinkRes = await api(
      "POST",
      `/api/procurement/charges/po/${accChargeId}/link-bill`,
      { vendorBillId: freightBill.id },
      adminAuth,
      { "Idempotency-Key": `link-second-${suffix}` }
    );
    expect(secondLinkRes.status).toBe(409);
    expect(secondLinkRes.data.code).toBe("CHARGE_ALREADY_LINKED");

    // 6. Approve freightBill via override-approve -> nets out already-credited AP 200, posts ONLY Dr 1050 30 / Cr 2010 30!
    const approveFreightBillRes = await api(
      "POST",
      `/api/procurement/vendor-bills/${freightBill.id}/approve-override`,
      { reason: "Carrier invoice verified against landed freight accrual" },
      adminAuth
    );
    expect(approveFreightBillRes.status).toBe(200);
    const vbJe = approveFreightBillRes.data.journalEntry;
    expect(vbJe).toBeTruthy();
    createdJvIds.push(vbJe.id);
    expect(roundHalala(vbJe.totalDebit)).toBe(30);
    expect(roundHalala(vbJe.totalCredit)).toBe(30);

    // Verify exact net balances across GRN + Settlement + VendorBill:
    //  - Account 2025 returned to exact 0
    //  - AP 2010 total for freight is exact 230 (200 from settlement + 30 VAT from bill; NOT doubled to 430!)
    const scenario4AJes = [grnJeId, settleJe.id, vbJe.id];
    expect(await getGlDelta("2025", scenario4AJes)).toBe(0);
    expect(await getGlDelta("2010", scenario4AJes)).toBe(230);

    // Report no longer lists the settled charge
    const repAfter = await api("GET", "/api/procurement/accrued-landed-charges", undefined, adminAuth);
    expect(repAfter.status).toBe(200);
    expect(repAfter.data.items.some((r: any) => r.chargeId === accChargeId)).toBe(false);

    // --- Scenario 4B: Invoiced late GRN charge (invoiceRef set -> already credited AP 2010 for 115) -> link-bill -> approve VendorBill ---
    const invGrnChargeRes = await api(
      "POST",
      `/api/procurement/grns/${grnRes.data.id}/charges`,
      {
        chargeType: "CUSTOMS",
        description: "Invoiced customs clearance",
        amount: 100,
        vatAmount: 15,
        allocationBasis: "VALUE",
        supplierId: freightVendor.id,
        invoiceRef: `CUST-A1-${suffix}`,
      },
      procOfficerAuth
    );
    expect(invGrnChargeRes.status).toBe(201);
    const invChargeId = invGrnChargeRes.data.id;

    const appInvChargeRes = await api(
      "POST",
      `/api/procurement/grns/${grnRes.data.id}/charges/${invChargeId}/approve`,
      { decision: "APPROVE" },
      procManagerAuth,
      { "Idempotency-Key": `app-inv-a1-${suffix}` }
    );
    expect(appInvChargeRes.status).toBe(200);
    const invChargeJeId = appInvChargeRes.data.journalEntry.id;
    createdJvIds.push(invChargeJeId);

    const customsBill = await prisma.vendorBill.create({
      data: {
        code: `VB-CUST-A1-${suffix}`,
        vendorBillNo: `CUST-A1-${suffix}`,
        supplierName: freightVendor.name,
        poId: po.id,
        submittedById: procOfficerUser.id,
        subtotal: 100,
        vatAmount: 15,
        totalAmount: 115,
        status: "DISCREPANCY",
        matchingStatus: "TOLERANCE_EXCEEDED",
        billItems: {
          create: [{ poItemId: po.items[0].id, quantityBilled: 1, unitPrice: 100, totalExVat: 100 }],
        },
      },
    });
    createdVendorBillIds.push(customsBill.id);

    // Link invoiced charge to customsBill -> posts NOTHING new (settlementJournalEntry is null)
    const linkInvRes = await api(
      "POST",
      `/api/procurement/charges/grn/${invChargeId}/link-bill`,
      { vendorBillId: customsBill.id },
      adminAuth,
      { "Idempotency-Key": `link-inv-a1-${suffix}` }
    );
    expect(linkInvRes.status).toBe(200);
    expect(linkInvRes.data.settlementMode).toBe("LINK_ONLY_ALREADY_IN_AP");
    expect(linkInvRes.data.settlementJournalEntry).toBeNull();

    // Approve customsBill -> alreadyApTotal (115) covers totalAmount (115) -> skips duplicate VENDOR_BILL JE
    const approveCustomsBillRes = await api(
      "POST",
      `/api/procurement/vendor-bills/${customsBill.id}/approve-override`,
      { reason: "Customs invoice already booked to AP via late GRN charge" },
      adminAuth
    );
    expect(approveCustomsBillRes.status).toBe(200);
    expect(approveCustomsBillRes.data.journalEntry).toBeNull();

    // AP 2010 total for customs is exact 115 (never doubled to 230)
    expect(await getGlDelta("2010", [invChargeJeId])).toBe(115);
  });

  it("5. Part A2: Late-charge split tracks outbound movements since GRN date even when 100 units of older stock sit in warehouse", async () => {
    // --- Case 5A: 100 older stock + receipt 10 + all 10 sold -> 0% capitalised, 100% COGS ---
    const matOldAllSold = await prisma.material.create({
      data: {
        code: `MAT-A2A-${suffix}`,
        name: `Older Stock All Sold ${suffix}`,
        unit: "PCS",
        weightKg: 2,
        quantity: 100,
        unitCost: 50,
        sellingPrice: 120,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matOldAllSold.id);
    await prisma.warehouseStock.create({
      data: { warehouseId: warehouse.id, materialId: matOldAllSold.id, quantity: 100, avgUnitCost: 50 },
    });

    const poARes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ description: matOldAllSold.name, materialId: matOldAllSold.id, quantity: 10, unitPrice: 50, weightKg: 2 }],
      },
      procOfficerAuth
    );
    expect(poARes.status).toBe(201);
    createdPoIds.push(poARes.data.id);
    await api("PUT", `/api/procurement/pos/${poARes.data.id}`, { status: "APPROVED" }, procManagerAuth);

    const grnARes = await api(
      "POST",
      `/api/procurement/pos/${poARes.data.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: poARes.data.items[0].id, receivedQuantity: 10 }],
      },
      procOfficerAuth
    );
    expect(grnARes.status).toBe(201);
    createdGrnIds.push(grnARes.data.id);
    createdJvIds.push(grnARes.data.journalEntry.id);

    // Record 10 units sold after GRN receipt -> warehouse still has 100 on-hand from older stock!
    await prisma.materialMovement.create({
      data: {
        code: `MM-A2A-DEL-${suffix}`,
        materialId: matOldAllSold.id,
        warehouseId: warehouse.id,
        type: "DELIVERY",
        quantity: 10,
        unitCost: 50,
        reference: `DN-A2A-${suffix}`,
        createdBy: "Tester",
      },
    });
    await prisma.warehouseStock.update({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matOldAllSold.id } },
      data: { quantity: 100 },
    });
    await prisma.material.update({ where: { id: matOldAllSold.id }, data: { quantity: 100 } });

    const lateARes = await api(
      "POST",
      `/api/procurement/grns/${grnARes.data.id}/charges`,
      { chargeType: "FREIGHT", amount: 100, vatAmount: 0, allocationBasis: "VALUE" },
      procOfficerAuth
    );
    expect(lateARes.status).toBe(201);

    const appLateARes = await api(
      "POST",
      `/api/procurement/grns/${grnARes.data.id}/charges/${lateARes.data.id}/approve`,
      { decision: "APPROVE" },
      adminAuth,
      { "Idempotency-Key": `a2a-app-${suffix}` }
    );
    expect(appLateARes.status).toBe(200);
    createdJvIds.push(appLateARes.data.journalEntry.id);
    expect(appLateARes.data.charge.capitalizedAmount).toBe(0);
    expect(appLateARes.data.charge.expensedCogsAmount).toBe(100);
    expect(appLateARes.data.lineAdjustments[0].onHandShare).toBe(0);

    // --- Case 5B: 100 older stock + receipt 10 + 6 sold -> 40% capitalised (40 SAR spread over 104 units), 60% COGS (60 SAR) ---
    const matOldSixSold = await prisma.material.create({
      data: {
        code: `MAT-A2B-${suffix}`,
        name: `Older Stock Six Sold ${suffix}`,
        unit: "PCS",
        weightKg: 2,
        quantity: 100,
        unitCost: 50,
        sellingPrice: 120,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matOldSixSold.id);
    await prisma.warehouseStock.create({
      data: { warehouseId: warehouse.id, materialId: matOldSixSold.id, quantity: 100, avgUnitCost: 50 },
    });

    const poBRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ description: matOldSixSold.name, materialId: matOldSixSold.id, quantity: 10, unitPrice: 50, weightKg: 2 }],
      },
      procOfficerAuth
    );
    expect(poBRes.status).toBe(201);
    createdPoIds.push(poBRes.data.id);
    await api("PUT", `/api/procurement/pos/${poBRes.data.id}`, { status: "APPROVED" }, procManagerAuth);

    const grnBRes = await api(
      "POST",
      `/api/procurement/pos/${poBRes.data.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: poBRes.data.items[0].id, receivedQuantity: 10 }],
      },
      procOfficerAuth
    );
    expect(grnBRes.status).toBe(201);
    createdGrnIds.push(grnBRes.data.id);
    createdJvIds.push(grnBRes.data.journalEntry.id);

    // 6 units issued after receipt -> 104 units remain on-hand
    await prisma.materialMovement.create({
      data: {
        code: `MM-A2B-ISS-${suffix}`,
        materialId: matOldSixSold.id,
        warehouseId: warehouse.id,
        type: "ISSUE",
        quantity: 6,
        unitCost: 50,
        reference: `ISS-A2B-${suffix}`,
        createdBy: "Tester",
      },
    });
    await prisma.warehouseStock.update({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matOldSixSold.id } },
      data: { quantity: 104 },
    });
    await prisma.material.update({ where: { id: matOldSixSold.id }, data: { quantity: 104 } });

    const lateBRes = await api(
      "POST",
      `/api/procurement/grns/${grnBRes.data.id}/charges`,
      { chargeType: "FREIGHT", amount: 100, vatAmount: 0, allocationBasis: "VALUE" },
      procOfficerAuth
    );
    expect(lateBRes.status).toBe(201);

    const appLateBRes = await api(
      "POST",
      `/api/procurement/grns/${grnBRes.data.id}/charges/${lateBRes.data.id}/approve`,
      { decision: "APPROVE" },
      adminAuth,
      { "Idempotency-Key": `a2b-app-${suffix}` }
    );
    expect(appLateBRes.status).toBe(200);
    createdJvIds.push(appLateBRes.data.journalEntry.id);
    expect(appLateBRes.data.charge.capitalizedAmount).toBe(40);
    expect(appLateBRes.data.charge.expensedCogsAmount).toBe(60);
    expect(appLateBRes.data.lineAdjustments[0].onHandShare).toBe(0.4);
    // Capitalised SAR 40 spread over 104 on-hand units: (104 * 50 + 40) / 104 = 5240 / 104 = 50.38
    const wsAfterB = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matOldSixSold.id } },
    });
    expect(wsAfterB?.avgUnitCost).toBe(roundHalala((104 * 50 + 40) / 104));
  });

  it("6. Part A3: WEIGHT allocation basis rejects with 400 WEIGHT_REQUIRED naming missing lines (no 1 kg fallback) on both PO receipt and late GRN", async () => {
    const matNoWeight = await prisma.material.create({
      data: {
        code: `MAT-NOWT-${suffix}`,
        name: `Weightless Gasket ${suffix}`,
        unit: "PCS",
        weightKg: null,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 80,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matNoWeight.id);

    // Direct helper check: must throw WEIGHT_REQUIRED rather than defaulting to 1 kg
    expect(() =>
      allocateChargeAcrossLines(100, "WEIGHT", [
        { id: "L1", description: "Weightless Gasket", quantity: 5, unitPrice: 20, weightKg: null },
      ])
    ).toThrow(/WEIGHT_REQUIRED/);

    // PO with WEIGHT charge where line has no weightKg on PoItem or Material -> GRN must fail 400 WEIGHT_REQUIRED
    const poWtRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ description: matNoWeight.name, materialId: matNoWeight.id, quantity: 5, unitPrice: 40 }],
      },
      procOfficerAuth
    );
    expect(poWtRes.status).toBe(201);
    createdPoIds.push(poWtRes.data.id);
    await api("PUT", `/api/procurement/pos/${poWtRes.data.id}`, { status: "APPROVED" }, procManagerAuth);

    const wtChargeRes = await api(
      "POST",
      `/api/procurement/pos/${poWtRes.data.id}/charges`,
      { chargeType: "FREIGHT", amount: 50, vatAmount: 0, allocationBasis: "WEIGHT" },
      procOfficerAuth
    );
    expect(wtChargeRes.status).toBe(201);
    await api(
      "POST",
      `/api/procurement/pos/${poWtRes.data.id}/charges/${wtChargeRes.data.id}/approve`,
      { decision: "APPROVE" },
      procManagerAuth
    );

    const grnFailRes = await api(
      "POST",
      `/api/procurement/pos/${poWtRes.data.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: poWtRes.data.items[0].id, receivedQuantity: 5 }],
      },
      procOfficerAuth
    );
    expect(grnFailRes.status).toBe(400);
    expect(grnFailRes.data.code).toBe("WEIGHT_REQUIRED");
    expect(grnFailRes.data.error).toContain(matNoWeight.name);

    // Late GRN WEIGHT charge on a GRN whose line lacks weightKg must also reject 400 WEIGHT_REQUIRED
    const poLateWtRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ description: matNoWeight.name, materialId: matNoWeight.id, quantity: 4, unitPrice: 40 }],
      },
      procOfficerAuth
    );
    expect(poLateWtRes.status).toBe(201);
    createdPoIds.push(poLateWtRes.data.id);
    await api("PUT", `/api/procurement/pos/${poLateWtRes.data.id}`, { status: "APPROVED" }, procManagerAuth);

    const grnLateWtRes = await api(
      "POST",
      `/api/procurement/pos/${poLateWtRes.data.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: poLateWtRes.data.items[0].id, receivedQuantity: 4 }],
      },
      procOfficerAuth
    );
    expect(grnLateWtRes.status).toBe(201);
    createdGrnIds.push(grnLateWtRes.data.id);
    createdJvIds.push(grnLateWtRes.data.journalEntry.id);

    const lateWtCharge = await api(
      "POST",
      `/api/procurement/grns/${grnLateWtRes.data.id}/charges`,
      { chargeType: "FREIGHT", amount: 60, vatAmount: 0, allocationBasis: "WEIGHT" },
      procOfficerAuth
    );
    expect(lateWtCharge.status).toBe(201);

    const appLateWtFail = await api(
      "POST",
      `/api/procurement/grns/${grnLateWtRes.data.id}/charges/${lateWtCharge.data.id}/approve`,
      { decision: "APPROVE" },
      adminAuth,
      { "Idempotency-Key": `wt-late-fail-${suffix}` }
    );
    expect(appLateWtFail.status).toBe(400);
    expect(appLateWtFail.data.code).toBe("WEIGHT_REQUIRED");
    expect(appLateWtFail.data.error).toContain(matNoWeight.name);
  });

  it("7. Part A6: Hand-calculated WAC across two charged receipts, partial-receipt proportional share + final remainder, and two-shipment multi-line exact halala rounding", async () => {
    // --- 7A. Hand-calculated WAC after two receipts that BOTH carry landed charges ---
    // Hand calculation:
    //   Receipt 1: 8 units @ SAR 115.00 goods = SAR 920.00 + SAR 124.00 freight = SAR 1,044.00 landed (130.50/unit)
    //              After Receipt 1: qty = 8, WAC = 1044 / 8 = 130.50 SAR
    //   Receipt 2: 12 units @ SAR 140.00 goods = SAR 1,680.00 + SAR 216.00 customs = SAR 1,896.00 landed (158.00/unit)
    //              Combined value = 8 * 130.50 + 1896.00 = 1044.00 + 1896.00 = 2,940.00 SAR
    //              Combined qty   = 8 + 12 = 20 units
    //              Expected WAC   = 2940.00 / 20 = 147.00 SAR exact!
    const matHandWac = await prisma.material.create({
      data: {
        code: `MAT-A6W-${suffix}`,
        name: `Hand Calc Valve ${suffix}`,
        unit: "PCS",
        weightKg: 3,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 250,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matHandWac.id);

    const poW1 = (
      await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: vendor.name,
          vendorId: vendor.id,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [{ description: matHandWac.name, materialId: matHandWac.id, quantity: 8, unitPrice: 115, weightKg: 3 }],
        },
        procOfficerAuth
      )
    ).data;
    createdPoIds.push(poW1.id);
    await api("PUT", `/api/procurement/pos/${poW1.id}`, { status: "APPROVED" }, procManagerAuth);
    const chW1 = (
      await api(
        "POST",
        `/api/procurement/pos/${poW1.id}/charges`,
        { chargeType: "FREIGHT", amount: 124, vatAmount: 0, allocationBasis: "VALUE" },
        procOfficerAuth
      )
    ).data;
    await api("POST", `/api/procurement/pos/${poW1.id}/charges/${chW1.id}/approve`, { decision: "APPROVE" }, procManagerAuth);
    const grnW1 = (
      await api(
        "POST",
        `/api/procurement/pos/${poW1.id}/grn`,
        { warehouseId: warehouse.id, items: [{ itemId: poW1.items[0].id, receivedQuantity: 8 }] },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnW1.id);
    createdJvIds.push(grnW1.journalEntry.id);

    const wsAfter1 = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matHandWac.id } },
    });
    expect(wsAfter1?.quantity).toBe(8);
    expect(wsAfter1?.avgUnitCost).toBe(130.5);

    const poW2 = (
      await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: vendor.name,
          vendorId: vendor.id,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [{ description: matHandWac.name, materialId: matHandWac.id, quantity: 12, unitPrice: 140, weightKg: 3 }],
        },
        procOfficerAuth
      )
    ).data;
    createdPoIds.push(poW2.id);
    await api("PUT", `/api/procurement/pos/${poW2.id}`, { status: "APPROVED" }, procManagerAuth);
    const chW2 = (
      await api(
        "POST",
        `/api/procurement/pos/${poW2.id}/charges`,
        { chargeType: "CUSTOMS", amount: 216, vatAmount: 0, allocationBasis: "QUANTITY" },
        procOfficerAuth
      )
    ).data;
    await api("POST", `/api/procurement/pos/${poW2.id}/charges/${chW2.id}/approve`, { decision: "APPROVE" }, procManagerAuth);
    const grnW2 = (
      await api(
        "POST",
        `/api/procurement/pos/${poW2.id}/grn`,
        { warehouseId: warehouse.id, items: [{ itemId: poW2.items[0].id, receivedQuantity: 12 }] },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnW2.id);
    createdJvIds.push(grnW2.journalEntry.id);

    const wsAfter2 = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: matHandWac.id } },
    });
    expect(wsAfter2?.quantity).toBe(20);
    expect(wsAfter2?.avgUnitCost).toBe(147);

    // --- 7B. Partial receipt allocates proportional share of PO charge; final receipt absorbs remainder ---
    const matPartial = await prisma.material.create({
      data: {
        code: `MAT-A6P-${suffix}`,
        name: `Partial Shipment Pipe ${suffix}`,
        unit: "PCS",
        weightKg: 4,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 200,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matPartial.id);

    const poPartial = (
      await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: vendor.name,
          vendorId: vendor.id,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [{ description: matPartial.name, materialId: matPartial.id, quantity: 10, unitPrice: 100, weightKg: 4 }],
        },
        procOfficerAuth
      )
    ).data;
    createdPoIds.push(poPartial.id);
    await api("PUT", `/api/procurement/pos/${poPartial.id}`, { status: "APPROVED" }, procManagerAuth);
    const chPartial = (
      await api(
        "POST",
        `/api/procurement/pos/${poPartial.id}/charges`,
        { chargeType: "FREIGHT", amount: 100, vatAmount: 0, allocationBasis: "QUANTITY" },
        procOfficerAuth
      )
    ).data;
    await api("POST", `/api/procurement/pos/${poPartial.id}/charges/${chPartial.id}/approve`, { decision: "APPROVE" }, procManagerAuth);

    // Shipment 1: 3 of 10 units -> 30% of SAR 100 = SAR 30.00; charge stays APPROVED with allocatedAmount = 30
    const grnP1 = (
      await api(
        "POST",
        `/api/procurement/pos/${poPartial.id}/grn`,
        { warehouseId: warehouse.id, items: [{ itemId: poPartial.items[0].id, receivedQuantity: 3 }] },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnP1.id);
    createdJvIds.push(grnP1.journalEntry.id);
    const grnP1Db = await prisma.grn.findUnique({ where: { id: grnP1.id } });
    expect(grnP1Db?.totalChargesValue).toBe(30);
    const chMid = await prisma.purchaseOrderCharge.findUnique({ where: { id: chPartial.id } });
    expect(chMid?.status).toBe("APPROVED");
    expect(chMid?.allocatedAmount).toBe(30);

    // Final shipment: remaining 7 units -> absorbs exact remainder SAR 70.00; charge moves to APPLIED with 100.00
    const grnP2 = (
      await api(
        "POST",
        `/api/procurement/pos/${poPartial.id}/grn`,
        { warehouseId: warehouse.id, items: [{ itemId: poPartial.items[0].id, receivedQuantity: 7 }] },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnP2.id);
    createdJvIds.push(grnP2.journalEntry.id);
    const grnP2Db = await prisma.grn.findUnique({ where: { id: grnP2.id } });
    expect(grnP2Db?.totalChargesValue).toBe(70);
    expect(roundHalala((grnP1Db?.totalChargesValue ?? 0) + (grnP2Db?.totalChargesValue ?? 0))).toBe(100);
    const chEnd = await prisma.purchaseOrderCharge.findUnique({ where: { id: chPartial.id } });
    expect(chEnd?.status).toBe("APPLIED");
    expect(chEnd?.allocatedAmount).toBe(100);

    // --- 7C. Multi-line PO received in two shipments where last line takes integer-halala rounding remainder ---
    const matM1 = await prisma.material.create({
      data: { code: `MAT-A6M1-${suffix}`, name: `Multi Line 1 ${suffix}`, unit: "PCS", weightKg: 1, quantity: 0, unitCost: 0, sellingPrice: 100, status: "ACTIVE" },
    });
    const matM2 = await prisma.material.create({
      data: { code: `MAT-A6M2-${suffix}`, name: `Multi Line 2 ${suffix}`, unit: "PCS", weightKg: 1, quantity: 0, unitCost: 0, sellingPrice: 100, status: "ACTIVE" },
    });
    const matM3 = await prisma.material.create({
      data: { code: `MAT-A6M3-${suffix}`, name: `Multi Line 3 ${suffix}`, unit: "PCS", weightKg: 1, quantity: 0, unitCost: 0, sellingPrice: 100, status: "ACTIVE" },
    });
    createdMaterialIds.push(matM1.id, matM2.id, matM3.id);

    const poMulti = (
      await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: vendor.name,
          vendorId: vendor.id,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [
            { description: matM1.name, materialId: matM1.id, quantity: 6, unitPrice: 100, weightKg: 1 },
            { description: matM2.name, materialId: matM2.id, quantity: 6, unitPrice: 100, weightKg: 1 },
            { description: matM3.name, materialId: matM3.id, quantity: 6, unitPrice: 100, weightKg: 1 },
          ],
        },
        procOfficerAuth
      )
    ).data;
    createdPoIds.push(poMulti.id);
    await api("PUT", `/api/procurement/pos/${poMulti.id}`, { status: "APPROVED" }, procManagerAuth);

    // Charge SAR 100.00 across 3 equal lines in 2 shipments:
    //   Shipment 1: 3 units of each line (9 of 18 = 50% -> SAR 50.00 -> 16.67, 16.67, 16.66)
    //   Shipment 2: remaining 3 units of each line (remainder SAR 50.00 -> 16.67, 16.67, 16.66)
    //   Grand total across all 6 GrnItems === exact 100.00 SAR (to the halala!)
    const chMulti = (
      await api(
        "POST",
        `/api/procurement/pos/${poMulti.id}/charges`,
        { chargeType: "HANDLING", amount: 100, vatAmount: 0, allocationBasis: "VALUE" },
        procOfficerAuth
      )
    ).data;
    await api("POST", `/api/procurement/pos/${poMulti.id}/charges/${chMulti.id}/approve`, { decision: "APPROVE" }, procManagerAuth);

    const grnM1 = (
      await api(
        "POST",
        `/api/procurement/pos/${poMulti.id}/grn`,
        {
          warehouseId: warehouse.id,
          items: poMulti.items.map((it: any) => ({ itemId: it.id, receivedQuantity: 3 })),
        },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnM1.id);
    createdJvIds.push(grnM1.journalEntry.id);

    const grnM2 = (
      await api(
        "POST",
        `/api/procurement/pos/${poMulti.id}/grn`,
        {
          warehouseId: warehouse.id,
          items: poMulti.items.map((it: any) => ({ itemId: it.id, receivedQuantity: 3 })),
        },
        procOfficerAuth
      )
    ).data;
    createdGrnIds.push(grnM2.id);
    createdJvIds.push(grnM2.journalEntry.id);

    const m1DbItems = await prisma.grnItem.findMany({ where: { grnId: grnM1.id }, orderBy: { createdAt: "asc" } });
    const m2DbItems = await prisma.grnItem.findMany({ where: { grnId: grnM2.id }, orderBy: { createdAt: "asc" } });
    const m1LineCharges = m1DbItems.map((i) => Number(i.allocatedCharges));
    const m2LineCharges = m2DbItems.map((i) => Number(i.allocatedCharges));
    expect(m1LineCharges).toEqual([16.67, 16.67, 16.66]);
    expect(m2LineCharges).toEqual([16.67, 16.67, 16.66]);
    const grandTotalAllocated = roundHalala(
      [...m1LineCharges, ...m2LineCharges].reduce((s, v) => s + v, 0)
    );
    expect(grandTotalAllocated).toBe(100);
  });

  it("8. Review fix: link-bill full 2x2x2 matrix (PO & GRN x accrued & invoiced x bill-first vs link-first) never doubles AP 2010, VAT 1050, or cost and clears 2025 to 0", async () => {
    const getCreditMinusDebit = async (accountCode: string, jeIds: string[]) => {
      if (!jeIds.length) return 0;
      const agg = await prisma.journalEntryLine.aggregate({
        where: {
          account: { code: accountCode },
          journalEntryId: { in: jeIds },
          journalEntry: { status: "POSTED" },
        },
        _sum: { credit: true, debit: true },
      });
      return roundHalala(Number(agg._sum.credit || 0) - Number(agg._sum.debit || 0));
    };

    const getDebitMinusCredit = async (accountCode: string, jeIds: string[]) => {
      if (!jeIds.length) return 0;
      const agg = await prisma.journalEntryLine.aggregate({
        where: {
          account: { code: accountCode },
          journalEntryId: { in: jeIds },
          journalEntry: { status: "POSTED" },
        },
        _sum: { credit: true, debit: true },
      });
      return roundHalala(Number(agg._sum.debit || 0) - Number(agg._sum.credit || 0));
    };

    const matM8 = await prisma.material.create({
      data: {
        code: `MAT-M8-${suffix}`,
        name: `Matrix Settlement Valve ${suffix}`,
        unit: "PCS",
        weightKg: 2,
        quantity: 0,
        unitCost: 0,
        sellingPrice: 300,
        status: "ACTIVE",
      },
    });
    createdMaterialIds.push(matM8.id);

    const combinations: Array<{
      chargeKind: "po" | "grn";
      invoiced: boolean;
      order: "link-then-bill" | "bill-then-link";
    }> = [
      { chargeKind: "po", invoiced: false, order: "link-then-bill" },
      { chargeKind: "po", invoiced: false, order: "bill-then-link" },
      { chargeKind: "po", invoiced: true, order: "link-then-bill" },
      { chargeKind: "po", invoiced: true, order: "bill-then-link" },
      { chargeKind: "grn", invoiced: false, order: "link-then-bill" },
      { chargeKind: "grn", invoiced: false, order: "bill-then-link" },
      { chargeKind: "grn", invoiced: true, order: "link-then-bill" },
      { chargeKind: "grn", invoiced: true, order: "bill-then-link" },
    ];

    for (let idx = 0; idx < combinations.length; idx++) {
      const { chargeKind, invoiced, order } = combinations[idx];
      const tag = `M8-${idx}-${chargeKind}-${invoiced ? "inv" : "acc"}-${order}-${suffix}`;
      const jeIds: string[] = [];

      // Create & approve a fresh PO for 10 units @ SAR 100 = SAR 1,000
      const poRes = await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: vendor.name,
          vendorId: vendor.id,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [{ description: `${matM8.name} ${tag}`, materialId: matM8.id, quantity: 10, unitPrice: 100, weightKg: 2 }],
        },
        procOfficerAuth
      );
      expect(poRes.status).toBe(201);
      const po = poRes.data;
      createdPoIds.push(po.id);
      await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, procManagerAuth);

      const chargeExVat = 200;
      const chargeVat = invoiced ? 30 : 0; // invoiced charges carry 15% VAT on charge; accrued have 0 VAT until bill
      const billSubtotal = 200;
      const billVat = 30;
      const billTotal = 230;

      let chargeId: string;
      let grnId: string;

      if (chargeKind === "po") {
        // Add PO charge BEFORE GRN, approve it, then receive GRN
        const chRes = await api(
          "POST",
          `/api/procurement/pos/${po.id}/charges`,
          {
            chargeType: "FREIGHT",
            description: `Freight ${tag}`,
            amount: chargeExVat,
            vatAmount: chargeVat,
            allocationBasis: "VALUE",
            supplierId: freightVendor.id,
            ...(invoiced ? { invoiceRef: `INV-${tag}` } : {}),
          },
          procOfficerAuth
        );
        expect(chRes.status).toBe(201);
        chargeId = chRes.data.id;

        const appChRes = await api(
          "POST",
          `/api/procurement/pos/${po.id}/charges/${chargeId}/approve`,
          { decision: "APPROVE" },
          procManagerAuth
        );
        expect(appChRes.status).toBe(200);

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
        grnId = grnRes.data.id;
        createdGrnIds.push(grnId);
        jeIds.push(grnRes.data.journalEntry.id);
        createdJvIds.push(grnRes.data.journalEntry.id);
      } else {
        // Receive GRN first, then add & approve late GRN charge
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
        grnId = grnRes.data.id;
        createdGrnIds.push(grnId);
        jeIds.push(grnRes.data.journalEntry.id);
        createdJvIds.push(grnRes.data.journalEntry.id);

        const chRes = await api(
          "POST",
          `/api/procurement/grns/${grnId}/charges`,
          {
            chargeType: "CUSTOMS",
            description: `Customs ${tag}`,
            amount: chargeExVat,
            vatAmount: chargeVat,
            allocationBasis: "VALUE",
            supplierId: freightVendor.id,
            ...(invoiced ? { invoiceRef: `INV-${tag}` } : {}),
          },
          procOfficerAuth
        );
        expect(chRes.status).toBe(201);
        chargeId = chRes.data.id;

        const appChRes = await api(
          "POST",
          `/api/procurement/grns/${grnId}/charges/${chargeId}/approve`,
          { decision: "APPROVE" },
          procManagerAuth,
          { "Idempotency-Key": `app-${tag}` }
        );
        expect(appChRes.status).toBe(200);
        jeIds.push(appChRes.data.journalEntry.id);
        createdJvIds.push(appChRes.data.journalEntry.id);
      }

      // First approve a goods VendorBill for the 1,000 goods so GRNI 2020 is cleanly cleared (making the freight bill hit 5010 clearly)
      const goodsBill = await prisma.vendorBill.create({
        data: {
          code: `VBG-${tag}`,
          vendorBillNo: `GOODS-${tag}`,
          supplierName: vendor.name,
          poId: po.id,
          submittedById: procOfficerUser.id,
          subtotal: 1000,
          vatAmount: 150,
          totalAmount: 1150,
          status: "DISCREPANCY",
          matchingStatus: "TOLERANCE_EXCEEDED",
          billItems: {
            create: [{ poItemId: po.items[0].id, quantityBilled: 10, unitPrice: 100, totalExVat: 1000 }],
          },
        },
      });
      createdVendorBillIds.push(goodsBill.id);
      const goodsBillRes = await api(
        "POST",
        `/api/procurement/vendor-bills/${goodsBill.id}/approve-override`,
        { reason: `Goods bill cleared for ${tag}` },
        adminAuth
      );
      expect(goodsBillRes.status).toBe(200);
      if (goodsBillRes.data.journalEntry?.id) {
        createdJvIds.push(goodsBillRes.data.journalEntry.id);
      }

      // Create the freight/customs carrier VendorBill (subtotal 200 + VAT 30 = total 230) in DISCREPANCY pending finance override
      const carrierBill = await prisma.vendorBill.create({
        data: {
          code: `VB-${tag}`,
          vendorBillNo: `CARR-${tag}`,
          supplierName: freightVendor.name,
          poId: po.id,
          submittedById: procOfficerUser.id,
          subtotal: billSubtotal,
          vatAmount: billVat,
          totalAmount: billTotal,
          status: "DISCREPANCY",
          matchingStatus: "TOLERANCE_EXCEEDED",
          billItems: {
            create: [{ poItemId: po.items[0].id, quantityBilled: 2, unitPrice: 100, totalExVat: 200 }],
          },
        },
      });
      createdVendorBillIds.push(carrierBill.id);

      const postBill = async () => {
        const res = await api(
          "POST",
          `/api/procurement/vendor-bills/${carrierBill.id}/approve-override`,
          { reason: `Carrier charge bill verified for ${tag}` },
          adminAuth
        );
        expect(res.status, tag).toBe(200);
        if (res.data.journalEntry?.id) {
          jeIds.push(res.data.journalEntry.id);
          createdJvIds.push(res.data.journalEntry.id);
        }
        return res;
      };

      const linkCharge = async () => {
        const res = await api(
          "POST",
          `/api/procurement/charges/${chargeKind}/${chargeId}/link-bill`,
          { vendorBillId: carrierBill.id },
          adminAuth,
          { "Idempotency-Key": `link-${tag}` }
        );
        expect(res.status, tag).toBe(200);
        if (res.data.settlementJournalEntry?.id) {
          jeIds.push(res.data.settlementJournalEntry.id);
          createdJvIds.push(res.data.settlementJournalEntry.id);
          expect(
            roundHalala(res.data.settlementJournalEntry.totalDebit),
            `${tag} settlement JE balanced`
          ).toBe(roundHalala(res.data.settlementJournalEntry.totalCredit));
        }
        return res;
      };

      if (order === "link-then-bill") {
        const linkRes = await linkCharge();
        expect(linkRes.data.settlementMode, tag).toBe(
          invoiced ? "LINK_ONLY_ALREADY_IN_AP" : "ACCRUAL_CLEARED_TO_AP"
        );
        await postBill();
      } else {
        await postBill();
        const linkRes = await linkCharge();
        expect(linkRes.data.settlementMode, tag).toBe(
          invoiced ? "INVOICED_OFFSET_POSTED_BILL" : "ACCRUAL_OFFSET_POSTED_BILL"
        );
        expect(linkRes.data.settlementJournalEntry, `${tag} must post offset JE`).toBeTruthy();
      }

      // Assert across ALL JEs for this charge+carrierBill lifecycle:
      // 1. Account 2025 (Accrued Landed Cost) is EXACTLY 0
      expect(await getCreditMinusDebit("2025", jeIds), `${tag}: 2025 must return to 0`).toBe(0);
      // 2. Account 2010 (AP) net credit for this carrier charge is EXACTLY 230 (NEVER doubled to 460!)
      expect(await getCreditMinusDebit("2010", jeIds), `${tag}: AP 2010 must equal 230`).toBe(230);
      // 3. Account 1050 (Input VAT) net debit is EXACTLY 30 (NEVER doubled to 60!)
      expect(await getDebitMinusCredit("1050", jeIds), `${tag}: VAT 1050 must equal 30`).toBe(30);
      // 4. Account 5010 (Direct Cost/Expense) net debit is EXACTLY 0 (charge was capitalized in 1300; bill's 5010 debit was offset/skipped!)
      expect(await getDebitMinusCredit("5010", jeIds), `${tag}: 5010 must equal 0 (no double-counted cost)`).toBe(0);
      // 5. Account 1300 (Inventory) received exact goods (1000) + charge (200) = 1200
      expect(await getDebitMinusCredit("1300", jeIds), `${tag}: Inventory 1300 must equal 1200`).toBe(1200);
    }
  }, 60000);
});
