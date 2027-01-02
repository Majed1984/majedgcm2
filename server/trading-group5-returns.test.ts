import { vi, describe, it, expect, beforeAll, afterAll } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "trading-group5-returns-test-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("trading-group5-returns");
});

import express from "express";
import http from "node:http";
import jwt from "jsonwebtoken";
import { prisma, roundHalala, authenticateToken } from "./utils";
import salesRouter from "./routes/sales";
import procurementRouter from "./routes/procurement";
import financeRouter from "./routes/finance";
import inventoryRouter from "./routes/inventory";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Trading Workflow Group 5: Customer Sales Returns & Vendor Purchase Returns (Gap D)", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `GRP5-${Date.now()}`;

  let salesUser: any;
  let financeUser: any;
  let financeUser2: any;
  let procSupervisorUser: any;
  let procManagerUser: any;
  let viewerUser: any;
  let adminUser: any;

  let salesAuth = "";
  let financeAuth = "";
  let financeAuth2 = "";
  let procSupervisorAuth = "";
  let procManagerAuth = "";
  let viewerAuth = "";
  let adminAuth = "";

  let client: any;
  let warehouse: any;

  function signAuth(user: { id: string; email: string; name: string; role: string }) {
    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, sessionVersion: 1 },
      process.env.JWT_SECRET!,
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
        Authorization: authHeader || financeAuth,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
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

  async function expectBalancedJournal(journalEntryId: string) {
    const jv = await prisma.journalEntry.findUnique({
      where: { id: journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(jv).toBeTruthy();
    expect(jv!.status).toBe("POSTED");
    const sumDr = roundHalala(jv!.lines.reduce((s, l) => s + Number(l.debit), 0));
    const sumCr = roundHalala(jv!.lines.reduce((s, l) => s + Number(l.credit), 0));
    expect(sumDr).toBe(sumCr);
    expect(sumDr).toBeGreaterThan(0);
    return jv!;
  }

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts(prisma as any);

    [salesUser, financeUser, financeUser2, procSupervisorUser, procManagerUser, viewerUser] =
      await Promise.all([
        prisma.user.create({
          data: {
            email: `sales-${suffix}@test.local`,
            passwordHash: "x",
            name: "Sales Manager G5",
            role: "Sales Manager",
            isActive: true,
            sessionVersion: 1,
          },
        }),
        prisma.user.create({
          data: {
            email: `fin1-${suffix}@test.local`,
            passwordHash: "x",
            name: "Finance Manager 1 G5",
            role: "Finance Manager",
            isActive: true,
            sessionVersion: 1,
          },
        }),
        prisma.user.create({
          data: {
            email: `fin2-${suffix}@test.local`,
            passwordHash: "x",
            name: "Finance Manager 2 G5",
            role: "Finance Manager",
            isActive: true,
            sessionVersion: 1,
          },
        }),
        prisma.user.create({
          data: {
            email: `psup-${suffix}@test.local`,
            passwordHash: "x",
            name: "Procurement Supervisor G5",
            role: "Supervisor",
            isActive: true,
            sessionVersion: 1,
          },
        }),
        prisma.user.create({
          data: {
            email: `pmgr-${suffix}@test.local`,
            passwordHash: "x",
            name: "Procurement Manager G5",
            role: "Procurement Manager",
            isActive: true,
            sessionVersion: 1,
          },
        }),
        prisma.user.create({
          data: {
            email: `viewer-${suffix}@test.local`,
            passwordHash: "x",
            name: "Viewer G5",
            role: "Viewer",
            isActive: true,
            sessionVersion: 1,
          },
        }),
      ]);

    salesAuth = signAuth(salesUser);
    financeAuth = signAuth(financeUser);
    financeAuth2 = signAuth(financeUser2);
    procSupervisorAuth = signAuth(procSupervisorUser);
    procManagerAuth = signAuth(procManagerUser);
    viewerAuth = signAuth(viewerUser);

    client = await prisma.client.create({
      data: {
        code: `CL-${suffix}`,
        name: `Trading Customer ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "310987654300003",
        crNumber: "1010998877",
        street: "Industrial Gate 2",
        buildingNumber: "1102",
        city: "Riyadh",
        postalZone: "14331",
        country: "SA",
      },
    });

    warehouse = await prisma.warehouse.create({
      data: {
        code: `WH-${suffix}`,
        name: `Returns Hub Warehouse ${suffix}`,
        isActive: true,
        isDefault: true,
      },
    });

    adminUser = await prisma.user.create({
      data: {
        email: `admin-${suffix}@test.local`,
        passwordHash: "x",
        name: "Admin G5",
        role: "Admin",
        isActive: true,
        sessionVersion: 1,
      },
    });
    adminAuth = signAuth(adminUser);

    const app = express();
    app.use(express.json());
    app.use("/api", authenticateToken);
    app.use("/api/sales", salesRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/inventory", inventoryRouter);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await prisma.$disconnect();
    fixture.cleanup();
  });

  // Helper to seed a delivered + invoiced Sales Order for customer return scenarios
  async function seedDeliveredAndInvoicedOrder(opts: {
    tag: string;
    initialStockQty: number;
    initialWac: number;
    orderQty: number;
    unitPrice: number;
    issueTaxInvoice?: boolean;
  }) {
    const mat = await prisma.material.create({
      data: {
        code: `MAT-${opts.tag}-${suffix}`,
        name: `Trading Item ${opts.tag}`,
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: opts.initialStockQty,
        unitCost: opts.initialWac,
        sellingPrice: opts.unitPrice,
        status: "ACTIVE",
      },
    });

    await prisma.warehouseStock.create({
      data: {
        warehouseId: warehouse.id,
        materialId: mat.id,
        quantity: opts.initialStockQty,
        reservedQuantity: 0,
        avgUnitCost: opts.initialWac,
      },
    });

    const net = roundHalala(opts.orderQty * opts.unitPrice);
    const vat = roundHalala(net * 0.15);
    const gross = roundHalala(net + vat);
    const costTotal = roundHalala(opts.orderQty * opts.initialWac);

    const so = await prisma.salesOrder.create({
      data: {
        code: `SO-${opts.tag}-${suffix}`,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "DELIVERED",
        subtotal: net,
        vatTotal: vat,
        grossTotal: gross,
        items: {
          create: [
            {
              materialId: mat.id,
              description: mat.name,
              quantity: opts.orderQty,
              deliveredQuantity: opts.orderQty,
              unitPrice: opts.unitPrice,
              estimatedUnitCost: opts.initialWac,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineTotal: net,
              vatAmount: vat,
              grossAmount: gross,
              costBasis: "STOCK",
            },
          ],
        },
      },
      include: { items: true },
    });

    // Deduct delivered stock from warehouse
    await prisma.warehouseStock.update({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
      data: { quantity: roundHalala(opts.initialStockQty - opts.orderQty) },
    });
    await prisma.material.update({
      where: { id: mat.id },
      data: { quantity: roundHalala(opts.initialStockQty - opts.orderQty) },
    });

    const dn = await prisma.deliveryNote.create({
      data: {
        code: `DN-${opts.tag}-${suffix}`,
        salesOrderId: so.id,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: opts.issueTaxInvoice !== false ? "INVOICED" : "DELIVERED",
        totalCogs: costTotal,
        items: {
          create: [
            {
              salesOrderItemId: so.items[0].id,
              materialId: mat.id,
              description: mat.name,
              quantity: opts.orderQty,
              unitCost: opts.initialWac,
              totalCost: costTotal,
            },
          ],
        },
      },
      include: { items: true },
    });

    let invoice: any = null;
    if (opts.issueTaxInvoice !== false) {
      invoice = await prisma.financeInvoice.create({
        data: {
          code: `INV-${opts.tag}-${suffix}`,
          clientId: client.id,
          salesOrderId: so.id,
          deliveryNoteId: dn.id,
          invoiceTypeCode: "388",
          invoiceSubtype: "0100000",
          amount: net,
          vatAmount: vat,
          grossAmount: gross,
          status: "UNPAID",
          isIssued: true,
          issuanceStatus: "ISSUED",
          zatcaClearanceStatus: "CLEARED",
          zatcaUuid: `uuid-${opts.tag}-${Date.now()}`,
          lines: {
            create: [
              {
                lineNumber: 1,
                materialId: mat.id,
                name: mat.name,
                description: mat.name,
                quantity: opts.orderQty,
                unitCode: "PCE",
                unitPrice: opts.unitPrice,
                taxCategoryCode: "S",
                vatRate: 0.15,
                discountAmount: 0,
                lineExtensionAmount: net,
                taxAmount: vat,
                roundingAmount: gross,
              },
            ],
          },
        },
        include: { lines: true },
      });
    }

    return { mat, so, dn, dnItem: dn.items[0], invoice };
  }

  // Helper to seed PO + optional PO freight charge + GRN via real procurement endpoints
  async function seedGrnWithLandedCost(opts: {
    tag: string;
    qty: number;
    unitPrice: number;
    poFreightCharge?: number;
    secondBatchQty?: number;
    secondBatchUnitPrice?: number;
  }) {
    const mat = await prisma.material.create({
      data: {
        code: `MAT-PR-${opts.tag}-${suffix}`,
        name: `Purchased Valve ${opts.tag}`,
        itemType: "PRODUCT",
        unit: "PCS",
        weightKg: 5,
        quantity: 0,
        unitCost: opts.unitPrice,
        sellingPrice: roundHalala(opts.unitPrice * 1.4),
        status: "ACTIVE",
      },
    });

    // Create PO
    const poRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: `Industrial Vendor ${opts.tag}`,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [
          {
            materialId: mat.id,
            description: mat.name,
            quantity: opts.qty,
            unitPrice: opts.unitPrice,
            weightKg: 5,
          },
        ],
      },
      procManagerAuth
    );
    expect(poRes.status).toBe(201);
    const po = poRes.data;

    // Approve PO so GRN can receive against it
    const poAppRes = await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, financeAuth);
    expect(poAppRes.status).toBe(200);

    // Optional approved PO-level freight charge so landedUnitCost > unitPrice
    if (opts.poFreightCharge && opts.poFreightCharge > 0) {
      const chgRes = await api(
        "POST",
        `/api/procurement/pos/${po.id}/charges`,
        {
          chargeType: "FREIGHT",
          allocationBasis: "VALUE",
          amount: opts.poFreightCharge,
          vatAmount: 0,
        },
        procManagerAuth
      );
      expect(chgRes.status).toBe(201);

      const appRes = await api(
        "POST",
        `/api/procurement/pos/${po.id}/charges/${chgRes.data.id}/approve`,
        { decision: "APPROVE" },
        financeAuth,
        { "Idempotency-Key": `lc-app-${opts.tag}-${Date.now()}` }
      );
      expect(appRes.status).toBe(200);
    }

    // Receive GRN 1
    const grnRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/grn`,
      {
        warehouseId: warehouse.id,
        items: [{ itemId: po.items[0].id, receivedQuantity: opts.qty }],
      },
      procManagerAuth,
      { "Idempotency-Key": `grn1-${opts.tag}-${Date.now()}` }
    );
    expect(grnRes.status).toBe(201);
    const grn = grnRes.data;

    // Optional second PO + GRN at a different cost to test WAC invariance on vendor returns
    if (opts.secondBatchQty && opts.secondBatchUnitPrice) {
      const po2Res = await api(
        "POST",
        "/api/procurement/pos",
        {
          supplierName: `Industrial Vendor ${opts.tag} Batch 2`,
          deliveryMode: "WAREHOUSE_STOCK",
          items: [
            {
              materialId: mat.id,
              description: mat.name,
              quantity: opts.secondBatchQty,
              unitPrice: opts.secondBatchUnitPrice,
              weightKg: 5,
            },
          ],
        },
        procManagerAuth
      );
      expect(po2Res.status).toBe(201);
      await api("PUT", `/api/procurement/pos/${po2Res.data.id}`, { status: "APPROVED" }, financeAuth);

      const grn2Res = await api(
        "POST",
        `/api/procurement/pos/${po2Res.data.id}/grn`,
        {
          warehouseId: warehouse.id,
          items: [{ itemId: po2Res.data.items[0].id, receivedQuantity: opts.secondBatchQty }],
        },
        procManagerAuth,
        { "Idempotency-Key": `grn2-${opts.tag}-${Date.now()}` }
      );
      expect(grn2Res.status).toBe(201);
    }

    const fullGrn = await prisma.grn.findUniqueOrThrow({
      where: { id: grn.id },
      include: { items: true },
    });

    return { mat, po, grn: fullGrn, grnItem: fullGrn.items[0] };
  }

  // =========================================================================
  // 0a. NON-RESTOCKED RESELLABLE RETURNS (SERVICE LINE & NO-MATERIAL LINE)
  //     MUST NOT TOUCH GL 1300; RECONCILIATION VARIANCE REMAINS EXACTLY 0
  // =========================================================================
  it("does not debit 1300 Inventory for RESELLABLE service or no-material return lines and keeps stock reconciliation variance at 0", async () => {
    const reconBefore = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(reconBefore.status).toBe(200);
    expect(reconBefore.data.isReconciled).toBe(true);
    expect(reconBefore.data.totals.totalDifference).toBe(0);
    const gl1300Before = Number(reconBefore.data.totals.glInventory1300);

    // Create a SERVICE material (non-stocked, with a non-zero unitCost)
    const serviceMat = await prisma.material.create({
      data: {
        code: `SRV-RET-${suffix}`,
        name: "On-Site Installation Service",
        itemType: "SERVICE",
        unit: "HRS",
        quantity: 0,
        unitCost: 80,
        sellingPrice: 200,
        status: "ACTIVE",
      },
    });

    const so = await prisma.salesOrder.create({
      data: {
        code: `SO-NONSTOCK-${suffix}`,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "CONFIRMED",
        fulfillmentMode: "FROM_STOCK",
        subtotal: 850, // 2*200 + 3*150
        vatTotal: 127.5,
        grossTotal: 977.5,
        invoicedAmount: 0,
        items: {
          create: [
            {
              materialId: serviceMat.id,
              description: serviceMat.name,
              quantity: 2,
              reservedQuantity: 0,
              deliveredQuantity: 0,
              invoicedQuantity: 0,
              unitPrice: 200,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineTotal: 400,
              vatAmount: 60,
              grossAmount: 460,
            },
            {
              materialId: null,
              description: "Custom Unmapped Consulting Line",
              quantity: 3,
              reservedQuantity: 0,
              deliveredQuantity: 0,
              invoicedQuantity: 0,
              unitPrice: 150,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineTotal: 450,
              vatAmount: 67.5,
              grossAmount: 517.5,
            },
          ],
        },
      },
      include: { items: true },
    });

    // Create & dispatch Delivery Note for both lines (no 1300/5010 posted on dispatch)
    const dnCreate = await api(
      "POST",
      "/api/sales/delivery-notes",
      { salesOrderId: so.id, warehouseId: warehouse.id, autoDispatch: false },
      salesAuth
    );
    expect(dnCreate.status, JSON.stringify(dnCreate.data)).toBe(201);
    const dn = dnCreate.data;

    // Give the null-material DN item a non-zero unitCost too, to prove RESELLABLE return still never touches 1300
    const dnServiceItem = dn.items.find((it: any) => it.materialId === serviceMat.id);
    const dnNullMatItem = dn.items.find((it: any) => it.materialId === null);
    expect(dnServiceItem).toBeTruthy();
    expect(dnNullMatItem).toBeTruthy();
    await prisma.deliveryNoteItem.update({
      where: { id: dnNullMatItem.id },
      data: { unitCost: 50, totalCost: 150 },
    });

    const dnDispatch = await api("POST", `/api/sales/delivery-notes/${dn.id}/dispatch`, {}, salesAuth);
    expect(dnDispatch.status, JSON.stringify(dnDispatch.data)).toBe(200);

    // Generate & issue ZATCA invoice
    const invRes = await api("POST", `/api/sales/delivery-notes/${dn.id}/generate-invoice`, {}, financeAuth);
    expect(invRes.status, JSON.stringify(invRes.data)).toBe(201);
    const issueRes = await api("POST", `/api/finance/invoices/${invRes.data.id}/issue`, {}, financeAuth);
    expect(issueRes.status, JSON.stringify(issueRes.data)).toBe(200);

    // Create & approve RESELLABLE return for BOTH the service line and the no-material line
    const srCreate = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Customer cancelled service and custom line",
        items: [
          { deliveryNoteItemId: dnServiceItem.id, quantity: 2, condition: "RESELLABLE" },
          { deliveryNoteItemId: dnNullMatItem.id, quantity: 3, condition: "RESELLABLE" },
        ],
      },
      salesAuth
    );
    expect(srCreate.status, JSON.stringify(srCreate.data)).toBe(201);
    expect(srCreate.data.totalRestockedCost).toBe(0);

    const srApprove = await api(
      "POST",
      `/api/sales/returns/${srCreate.data.id}/approve`,
      { notes: "Approved non-stock return without touching 1300" },
      financeAuth,
      { "Idempotency-Key": `sr-nonstock-${suffix}` }
    );
    expect(srApprove.status, JSON.stringify(srApprove.data)).toBe(200);
    expect(srApprove.data.status).toBe("APPROVED");
    expect(srApprove.data.totalRestockedCost).toBe(0);
    expect(srApprove.data.totalReturnCost).toBe(0);
    expect(srApprove.data.journalEntryId).toBeNull(); // NO 1300 / 5010 journal posted!

    // Credit note (381) IS still issued for the customer revenue + VAT (850 + 127.50 = 977.50)
    expect(srApprove.data.creditNote).toBeTruthy();
    expect(srApprove.data.creditNote.invoiceTypeCode).toBe("381");
    expect(srApprove.data.creditNote.isIssued).toBe(true);
    expect(roundHalala(srApprove.data.creditNote.amount)).toBe(850);
    expect(roundHalala(srApprove.data.creditNote.vatAmount)).toBe(127.5);
    expect(roundHalala(srApprove.data.creditNote.grossAmount)).toBe(977.5);

    // GL 1300 unchanged and full stock-to-ledger reconciliation stays at exact 0 variance
    const reconAfter = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(reconAfter.status).toBe(200);
    expect(reconAfter.data.isReconciled).toBe(true);
    expect(reconAfter.data.totals.onHandDifference).toBe(0);
    expect(reconAfter.data.totals.totalDifference).toBe(0);
    expect(reconAfter.data.discrepancies).toEqual([]);
    expect(roundHalala(Number(reconAfter.data.totals.glInventory1300) - gl1300Before)).toBe(0);

    // Service material was never stocked in WarehouseStock
    const wsService = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: serviceMat.id } },
    });
    expect(wsService).toBeNull();
  });

  // =========================================================================
  // 0b. RETURNS VS DELIVERY: SalesOrderItem.returnedQuantity, ORDER STATUS,
  //     TRADING PIPELINE NET DELIVERED, AND RE-DELIVERY OF RETURNED UNITS
  // =========================================================================
  it("increments SalesOrderItem.returnedQuantity, updates order status & trading pipeline to delivered minus returned, and allows re-delivery of returned units", async () => {
    const mat = await prisma.material.create({
      data: {
        code: `MAT-REDELIV-${suffix}`,
        name: "Flange Gasket Kit",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        unitCost: 100,
        sellingPrice: 150,
        status: "ACTIVE",
      },
    });

    // Seed 15 units @ 100 via proper stock adjustment (posts balanced opening GL Dr 1300 / Cr 3999)
    const adjRes = await api(
      "POST",
      "/api/inventory/adjustments",
      {
        materialId: mat.id,
        warehouseId: warehouse.id,
        quantityDelta: 15,
        unitCost: 100,
        adjustmentType: "OPENING_BALANCE",
        reason: "Opening stock for re-delivery test",
      },
      adminAuth
    );
    expect([200, 201], JSON.stringify(adjRes.data)).toContain(adjRes.status);

    // Create confirmed Sales Order for 10 units @ 150 (1,500 + 225 VAT = 1,725)
    const so = await prisma.salesOrder.create({
      data: {
        code: `SO-REDELIV-${suffix}`,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "CONFIRMED",
        fulfillmentMode: "FROM_STOCK",
        subtotal: 1500,
        vatTotal: 225,
        grossTotal: 1725,
        invoicedAmount: 0,
        items: {
          create: [
            {
              materialId: mat.id,
              description: mat.name,
              quantity: 10,
              reservedQuantity: 0,
              deliveredQuantity: 0,
              returnedQuantity: 0,
              invoicedQuantity: 0,
              unitPrice: 150,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineTotal: 1500,
              vatAmount: 225,
              grossAmount: 1725,
            },
          ],
        },
      },
      include: { items: true },
    });
    const soItem = so.items[0];

    // Step 1: Initial full delivery of 10 units -> SO becomes DELIVERED, pipeline DELIVERY_COGS is DONE
    const dn1Res = await api(
      "POST",
      "/api/sales/delivery-notes",
      { salesOrderId: so.id, warehouseId: warehouse.id, autoDispatch: true },
      salesAuth
    );
    expect(dn1Res.status, JSON.stringify(dn1Res.data)).toBe(201);
    const dn1 = dn1Res.data;

    let refreshedSo = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: so.id },
      include: { items: true },
    });
    expect(refreshedSo.status).toBe("DELIVERED");
    expect(refreshedSo.items[0].deliveredQuantity).toBe(10);
    expect(refreshedSo.items[0].returnedQuantity).toBe(0);

    let pipeRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(pipeRes.status).toBe(200);
    expect(pipeRes.data.stages.find((s: any) => s.key === "DELIVERY_COGS")?.status).toBe("DONE");

    // Invoice DN1 & issue it -> SO becomes INVOICED
    const inv1Res = await api("POST", `/api/sales/delivery-notes/${dn1.id}/generate-invoice`, {}, financeAuth);
    expect(inv1Res.status, JSON.stringify(inv1Res.data)).toBe(201);
    const issue1Res = await api("POST", `/api/finance/invoices/${inv1Res.data.id}/issue`, {}, financeAuth);
    expect(issue1Res.status, JSON.stringify(issue1Res.data)).toBe(200);

    // Step 2: Customer returns 4 units (RESELLABLE) -> returnedQuantity = 4, SO status = PARTIALLY_DELIVERED, pipeline DELIVERY_COGS = IN_PROGRESS
    const srCreate = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn1.id,
        reason: "4 gasket kits wrong size — replacement needed",
        items: [{ deliveryNoteItemId: dn1.items[0].id, quantity: 4, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(srCreate.status, JSON.stringify(srCreate.data)).toBe(201);

    const srApprove = await api(
      "POST",
      `/api/sales/returns/${srCreate.data.id}/approve`,
      { notes: "Restocked 4 units and issued credit note" },
      financeAuth,
      { "Idempotency-Key": `sr-redeliv-${suffix}` }
    );
    expect(srApprove.status, JSON.stringify(srApprove.data)).toBe(200);

    refreshedSo = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: so.id },
      include: { items: true },
    });
    expect(refreshedSo.status).toBe("PARTIALLY_DELIVERED");
    expect(refreshedSo.items[0].deliveredQuantity).toBe(10);
    expect(refreshedSo.items[0].returnedQuantity).toBe(4);

    pipeRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(pipeRes.status).toBe(200);
    const deliveryStageAfterReturn = pipeRes.data.stages.find((s: any) => s.key === "DELIVERY_COGS");
    expect(deliveryStageAfterReturn?.status).toBe("IN_PROGRESS");
    expect(deliveryStageAfterReturn?.detail).toContain("6/10 net units");

    // Step 3: Attempting to re-deliver MORE than the 4 returned units (e.g. 5) is rejected
    const overRedeliv = await api(
      "POST",
      "/api/sales/delivery-notes",
      {
        salesOrderId: so.id,
        warehouseId: warehouse.id,
        items: [{ salesOrderItemId: soItem.id, materialId: mat.id, quantity: 5 }],
      },
      salesAuth
    );
    expect(overRedeliv.status).toBe(400);

    // Step 4: Re-deliver the 4 returned units (omitting items auto-computes remaining = quantity - (delivered - returned) = 4)
    const dn2Res = await api(
      "POST",
      "/api/sales/delivery-notes",
      { salesOrderId: so.id, warehouseId: warehouse.id, autoDispatch: true },
      salesAuth
    );
    expect(dn2Res.status, JSON.stringify(dn2Res.data)).toBe(201);
    expect(dn2Res.data.status).toBe("DELIVERED");
    expect(dn2Res.data.items).toHaveLength(1);
    expect(dn2Res.data.items[0].quantity).toBe(4);

    // Verify SO is back to DELIVERED with delivered=14, returned=4 (net=10), and pipeline DELIVERY_COGS is back to DONE
    refreshedSo = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: so.id },
      include: { items: true },
    });
    expect(refreshedSo.status).toBe("DELIVERED");
    expect(refreshedSo.items[0].deliveredQuantity).toBe(14);
    expect(refreshedSo.items[0].returnedQuantity).toBe(4);

    pipeRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(pipeRes.status).toBe(200);
    expect(pipeRes.data.stages.find((s: any) => s.key === "DELIVERY_COGS")?.status).toBe("DONE");

    // Replacement delivery note can also be invoiced cleanly (no false double-invoicing error after Credit Note)
    const inv2Res = await api("POST", `/api/sales/delivery-notes/${dn2Res.data.id}/generate-invoice`, {}, financeAuth);
    expect(inv2Res.status, JSON.stringify(inv2Res.data)).toBe(201);
    expect(roundHalala(inv2Res.data.amount)).toBe(600); // 4 * 150
    expect(roundHalala(inv2Res.data.vatAmount)).toBe(90); // 15% VAT

    // Reconciliation stays at exact 0 after delivery -> return -> re-delivery
    const reconAfterRedeliv = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(reconAfterRedeliv.status).toBe(200);
    expect(reconAfterRedeliv.data.isReconciled).toBe(true);
    expect(reconAfterRedeliv.data.totals.totalDifference).toBe(0);
  });

  // =========================================================================
  // 1. CUSTOMER RETURN QUANTITY LIMITS, RBAC, AND STRICT SCHEMA VALIDATION
  // =========================================================================
  it("enforces customer return quantity limits, RBAC, and strict input validation", async () => {
    const { dn, dnItem } = await seedDeliveredAndInvoicedOrder({
      tag: "QTYLIMIT",
      initialStockQty: 20,
      initialWac: 100,
      orderQty: 10,
      unitPrice: 150,
    });

    // Unauthorized role (Viewer) cannot create a sales return
    const unauthRes = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Excess delivery",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 2, condition: "RESELLABLE" }],
      },
      viewerAuth
    );
    expect(unauthRes.status).toBe(403);

    // Strict Zod schema rejects unknown fields
    const strictRes = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Excess delivery",
        injectedField: "bad",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 2, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(strictRes.status).toBe(400);

    // Cannot return more than delivered (11 > 10)
    const overRes = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Over-return attempt",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 11, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(overRes.status).toBe(400);
    expect(overRes.data.code).toBe("RETURN_QUANTITY_EXCEEDED");
    expect(overRes.data.maxReturnableQuantity).toBe(10);

    // Create first return for 6 units -> succeeds
    const r1 = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Partial customer return",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 6, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(r1.status).toBe(201);
    expect(r1.data.status).toBe("PENDING_APPROVAL");

    // Second return for 5 units exceeds remaining 4 -> rejected
    const r2Over = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Exceeds remaining 4",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 5, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(r2Over.status).toBe(400);
    expect(r2Over.data.code).toBe("RETURN_QUANTITY_EXCEEDED");
    expect(r2Over.data.alreadyReturnedQuantity).toBe(6);
    expect(r2Over.data.maxReturnableQuantity).toBe(4);

    // Rejecting r1 frees the 6 units back up!
    // First confirm creator (salesUser) cannot reject (neither finance:approve nor second user)
    const selfReject = await api(
      "POST",
      `/api/sales/returns/${r1.data.id}/reject`,
      { reason: "Self reject attempt" },
      salesAuth
    );
    expect(selfReject.status).toBe(403);

    const rejectRes = await api(
      "POST",
      `/api/sales/returns/${r1.data.id}/reject`,
      { reason: "Inspection did not confirm return eligibility" },
      financeAuth
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.data.status).toBe("REJECTED");

    // Now returning 8 units succeeds since r1 was rejected
    const r3 = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Re-submitted valid return",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 8, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(r3.status).toBe(201);
  });

  // =========================================================================
  // 2. RESELLABLE CUSTOMER RETURN: RESTOCK AT ORIGINAL COST, WAC BLENDING ONLY
  //    WHEN COST DIFFERS, ZATCA CREDIT NOTE (15% VAT), SOD & IDEMPOTENCY
  // =========================================================================
  it("approves RESELLABLE customer return: restocks at original cost, blends WAC only when cost differs, issues ZATCA Credit Note with 15% VAT, enforces SoD and idempotency", async () => {
    // Seed: 20 units @ 100 WAC; deliver 10 units @ cost 100, price 150 + 15% VAT -> remaining stock = 10 @ 100
    const { mat, so, dn, dnItem, invoice } = await seedDeliveredAndInvoicedOrder({
      tag: "RESTOCK",
      initialStockQty: 20,
      initialWac: 100,
      orderQty: 10,
      unitPrice: 150,
    });

    // Sub-case A: Current WAC equals original delivery cost (100 === 100) -> returning 2 RESELLABLE must keep WAC exactly 100
    const srSameCost = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Unopened excess boxes",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 2, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(srSameCost.status).toBe(201);

    // Sales Manager lacks finance:approve -> 403
    const salesApproveAttempt = await api(
      "POST",
      `/api/sales/returns/${srSameCost.data.id}/approve`,
      {},
      salesAuth,
      { "Idempotency-Key": `sr-unauth-${Date.now()}` }
    );
    expect(salesApproveAttempt.status).toBe(403);

    // Missing Idempotency-Key -> 400
    const noKeyRes = await api(
      "POST",
      `/api/sales/returns/${srSameCost.data.id}/approve`,
      {},
      financeAuth
    );
    expect(noKeyRes.status).toBe(400);

    const idemKeyA = `sr-same-cost-${Date.now()}`;
    const appSameCost = await api(
      "POST",
      `/api/sales/returns/${srSameCost.data.id}/approve`,
      { notes: "Verified sealed cartons" },
      financeAuth,
      { "Idempotency-Key": idemKeyA }
    );
    expect(appSameCost.status).toBe(200);
    expect(appSameCost.data.status).toBe("APPROVED");
    expect(appSameCost.data.totalRestockedCost).toBe(200);
    expect(appSameCost.data.totalDamagedCost).toBe(0);

    // Stock: 10 + 2 = 12, WAC still 100.00
    const wsAfterA = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(wsAfterA.quantity).toBe(12);
    expect(wsAfterA.avgUnitCost).toBe(100);

    // Verify balanced JV-SR: Dr 1300 (200) / Cr 5010 (200)
    const jvA = await expectBalancedJournal(appSameCost.data.journalEntryId);
    expect(jvA.lines.find((l) => l.account.code === "1300")?.debit).toBe(200);
    expect(jvA.lines.find((l) => l.account.code === "5010")?.credit).toBe(200);

    // Verify issued ZATCA Credit Note (381) with 15% VAT: 2 * 150 = 300 net + 45 VAT = 345 gross
    const cnA = appSameCost.data.creditNote;
    expect(cnA).toBeTruthy();
    expect(cnA.invoiceTypeCode).toBe("381");
    expect(cnA.originalInvoiceId).toBe(invoice.id);
    expect(cnA.isIssued).toBe(true);
    expect(cnA.amount).toBe(300);
    expect(cnA.vatAmount).toBe(45);
    expect(cnA.grossAmount).toBe(345);
    expect(cnA.zatcaUuid).toBeTruthy();
    expect(cnA.zatcaQrCode).toBeTruthy();

    // Verify balanced Credit Note JV: Dr 4010 (300) + Dr 2050 (45) / Cr 1200 (345)
    expect(appSameCost.data.creditNoteJournalEntry?.id).toBeTruthy();
    const cnJvA = await expectBalancedJournal(appSameCost.data.creditNoteJournalEntry.id);
    expect(cnJvA.lines.find((l) => l.account.code === "4010")?.debit).toBe(300);
    expect(cnJvA.lines.find((l) => l.account.code === "2050")?.debit).toBe(45);
    expect(cnJvA.lines.find((l) => l.account.code === "1200")?.credit).toBe(345);

    // Idempotency replay returns cached result with NO duplicate stock or credit notes
    const replayA = await api(
      "POST",
      `/api/sales/returns/${srSameCost.data.id}/approve`,
      { notes: "Verified sealed cartons" },
      financeAuth,
      { "Idempotency-Key": idemKeyA }
    );
    expect(replayA.status).toBe(200);
    expect(replayA.data.creditNote.id).toBe(cnA.id);
    const wsAfterReplay = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(wsAfterReplay.quantity).toBe(12);

    // Sub-case B: Change warehouse WAC to 130 (simulating a newer receipt at higher cost: 12 @ 130)
    // Returning 4 more RESELLABLE units at original delivery cost 100 MUST blend WAC:
    // (12 * 130 + 4 * 100) / 16 = (1560 + 400) / 16 = 122.50
    await prisma.warehouseStock.update({
      where: { id: wsAfterA.id },
      data: { avgUnitCost: 130 },
    });

    // Test strict SoD: Admin / user who creates CANNOT approve their own return
    const srBlend = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Customer over-ordered",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 4, condition: "RESELLABLE" }],
      },
      salesAuth
    );
    expect(srBlend.status).toBe(201);

    // Manually test SoD using a user who has both rfqs:edit and finance:approve (Admin)
    const adminTemp = await prisma.user.create({
      data: {
        email: `admin-sod-${suffix}@test.local`,
        passwordHash: "x",
        name: "Admin SoD G5",
        role: "Admin",
        isActive: true,
        sessionVersion: 1,
      },
    });
    const adminTempAuth = signAuth(adminTemp);
    const srSelf = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "SoD self-approval check",
        items: [{ deliveryNoteItemId: dnItem.id, quantity: 1, condition: "RESELLABLE" }],
      },
      adminTempAuth
    );
    expect(srSelf.status).toBe(201);

    const selfApprove = await api(
      "POST",
      `/api/sales/returns/${srSelf.data.id}/approve`,
      {},
      adminTempAuth,
      { "Idempotency-Key": `sr-sod-${Date.now()}` }
    );
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.data.code).toBe("SOD_VIOLATION");

    // Reject srSelf by financeUser2 to clean up
    await api("POST", `/api/sales/returns/${srSelf.data.id}/reject`, { reason: "SoD test cleanup" }, financeAuth2);

    // Approve srBlend by second user (financeUser2) -> WAC blends to 122.50
    const appBlend = await api(
      "POST",
      `/api/sales/returns/${srBlend.data.id}/approve`,
      {},
      financeAuth2,
      { "Idempotency-Key": `sr-blend-${Date.now()}` }
    );
    expect(appBlend.status).toBe(200);
    expect(appBlend.data.totalRestockedCost).toBe(400);

    const wsAfterBlend = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(wsAfterBlend.quantity).toBe(16);
    expect(wsAfterBlend.avgUnitCost).toBe(122.5);

    // Verify fulfillment chain exposes salesReturns
    const chainRes = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`, undefined, salesAuth);
    expect(chainRes.status).toBe(200);
    const chainReturns = chainRes.data.salesOrder?.salesReturns || chainRes.data.salesReturns;
    expect(Array.isArray(chainReturns)).toBe(true);
    expect(chainReturns.length).toBeGreaterThanOrEqual(2);
  });

  // =========================================================================
  // 3. DAMAGED CUSTOMER RETURN -> WRITE-OFF EXPENSE (5080), NO RESTOCK,
  //    WAC UNTOUCHED, ZATCA CREDIT NOTE WITH 15% VAT
  // =========================================================================
  it("routes DAMAGED customer returns to Write-Off Expense (5080) without restocking or touching WAC, and issues ZATCA Credit Note with 15% VAT", async () => {
    const { mat, dn, dnItem } = await seedDeliveredAndInvoicedOrder({
      tag: "DAMAGED",
      initialStockQty: 15,
      initialWac: 80,
      orderQty: 5,
      unitPrice: 120,
    });

    // After delivery: warehouse stock = 10 @ 80; adjust WAC to 95 to ensure DAMAGED does not touch it
    await prisma.warehouseStock.update({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
      data: { avgUnitCost: 95 },
    });

    const createRes = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Water-damaged in transit",
        items: [
          {
            deliveryNoteItemId: dnItem.id,
            quantity: 3,
            condition: "DAMAGED",
            reason: "Crushed & wet packaging",
          },
        ],
      },
      salesAuth
    );
    expect(createRes.status).toBe(201);
    expect(createRes.data.totalRestockedCost).toBe(0);
    expect(createRes.data.totalDamagedCost).toBe(240); // 3 * 80

    const appRes = await api(
      "POST",
      `/api/sales/returns/${createRes.data.id}/approve`,
      { notes: "Confirmed unsellable, write off to 5080" },
      financeAuth,
      { "Idempotency-Key": `sr-dmg-${Date.now()}` }
    );
    expect(appRes.status).toBe(200);
    expect(appRes.data.status).toBe("APPROVED");

    // Warehouse stock & Material quantity & WAC MUST be completely untouched
    const ws = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(ws.quantity).toBe(10);
    expect(ws.avgUnitCost).toBe(95);

    const matAfter = await prisma.material.findUniqueOrThrow({ where: { id: mat.id } });
    expect(matAfter.quantity).toBe(10);

    // Balanced JV-SR: Dr 5080 Write-Off (240) / Cr 5010 COGS (240) — NO 1300 Inventory line!
    const jv = await expectBalancedJournal(appRes.data.journalEntryId);
    expect(jv.lines.find((l) => l.account.code === "1300")).toBeUndefined();
    expect(jv.lines.find((l) => l.account.code === "5080")?.debit).toBe(240);
    expect(jv.lines.find((l) => l.account.code === "5010")?.credit).toBe(240);

    // ZATCA Credit Note issued for 3 * 120 = 360 net + 54 VAT = 414 gross
    expect(appRes.data.creditNote).toBeTruthy();
    expect(appRes.data.creditNote.invoiceTypeCode).toBe("381");
    expect(appRes.data.creditNote.isIssued).toBe(true);
    expect(appRes.data.creditNote.amount).toBe(360);
    expect(appRes.data.creditNote.vatAmount).toBe(54);
    expect(appRes.data.creditNote.grossAmount).toBe(414);
  });

  // =========================================================================
  // 4. VENDOR RETURN (UNBILLED GRN): QUANTITY & ON-HAND LIMITS, LEAVES AT
  //    RECEIPT LANDED COST WITHOUT CHANGING REMAINING WAC, DR 2020 / CR 1300
  // =========================================================================
  it("handles vendor return on unbilled GRN: enforces limits, exits at receipt landed cost without altering remaining WAC, reverses GRN Clearing (2020), enforces SoD & idempotency", async () => {
    // Batch 1: 10 units @ 100 + SAR 200 PO freight => GrnItem.landedUnitCost = 120
    // Batch 2: 10 units @ 140 => Warehouse WAC = (10*120 + 10*140)/20 = 130, qty = 20
    const { mat, grn, grnItem } = await seedGrnWithLandedCost({
      tag: "UNBILLED",
      qty: 10,
      unitPrice: 100,
      poFreightCharge: 200,
      secondBatchQty: 10,
      secondBatchUnitPrice: 140,
    });

    expect(roundHalala(grnItem.landedUnitCost)).toBe(120);
    const wsBefore = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(wsBefore.quantity).toBe(20);
    expect(wsBefore.avgUnitCost).toBe(130);

    // Over-receipt quantity (> 10) rejected
    const overReceipt = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Over-receipt test",
        items: [{ grnItemId: grnItem.id, quantity: 11 }],
      },
      procManagerAuth
    );
    expect(overReceipt.status).toBe(400);
    expect(overReceipt.data.code).toBe("RETURN_QUANTITY_EXCEEDED");

    // Simulate low on-hand (temporarily reserve 17 of 20 -> only 3 available) to test on-hand limit
    await prisma.warehouseStock.update({
      where: { id: wsBefore.id },
      data: { reservedQuantity: 17 },
    });
    const overOnHand = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Exceeds available stock",
        items: [{ grnItemId: grnItem.id, quantity: 5 }],
      },
      procManagerAuth
    );
    expect(overOnHand.status).toBe(409);
    expect(overOnHand.data.code).toBe("INSUFFICIENT_STOCK_FOR_RETURN");

    // Restore reservedQuantity to 0
    await prisma.warehouseStock.update({
      where: { id: wsBefore.id },
      data: { reservedQuantity: 0 },
    });

    // Create Purchase Return for 4 units from GRN 1 (landed cost = 4 * 120 = 480)
    const createRes = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Defective valves failed pressure test",
        items: [{ grnItemId: grnItem.id, quantity: 4, reason: "Failed hydro-test" }],
      },
      procManagerAuth
    );
    expect(createRes.status).toBe(201);
    expect(createRes.data.status).toBe("PENDING_APPROVAL");
    expect(createRes.data.totalLandedCost).toBe(480);

    // Self-approval by procManagerUser -> 403 SOD_VIOLATION
    const selfApp = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      {},
      procManagerAuth,
      { "Idempotency-Key": `pr-sod-${Date.now()}` }
    );
    expect(selfApp.status).toBe(403);
    expect(selfApp.data.code).toBe("SOD_VIOLATION");

    // Unauthorized supervisor lacks procurement:approve / finance:approve -> 403
    const unauthApp = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      {},
      procSupervisorAuth,
      { "Idempotency-Key": `pr-unauth-${Date.now()}` }
    );
    expect(unauthApp.status).toBe(403);

    // Second approver (Finance Manager) approves with Idempotency-Key
    const prIdemKey = `pr-unbilled-${Date.now()}`;
    const appRes = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      { notes: "Approved return to supplier" },
      financeAuth,
      { "Idempotency-Key": prIdemKey }
    );
    expect(appRes.status).toBe(200);
    expect(appRes.data.status).toBe("APPROVED");
    expect(appRes.data.settlementType).toBe("GRN_CLEARING_REVERSAL");
    expect(appRes.data.totalLandedCost).toBe(480);
    expect(appRes.data.debitNoteCode).toBeNull();

    // Stock drops 20 -> 16, and WAC MUST remain 130.00 (unchanged!)
    const wsAfter = await prisma.warehouseStock.findUniqueOrThrow({
      where: { id: wsBefore.id },
    });
    expect(wsAfter.quantity).toBe(16);
    expect(wsAfter.avgUnitCost).toBe(130);

    // Balanced JV-PR: Dr 2020 GRN Clearing (480) / Cr 1300 Inventory (480)
    const jv = await expectBalancedJournal(appRes.data.journalEntryId);
    expect(jv.lines.find((l) => l.account.code === "2020")?.debit).toBe(480);
    expect(jv.lines.find((l) => l.account.code === "1300")?.credit).toBe(480);

    // Idempotency replay does not deduct stock twice
    const replay = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      { notes: "Approved return to supplier" },
      financeAuth,
      { "Idempotency-Key": prIdemKey }
    );
    expect(replay.status).toBe(200);
    const wsAfterReplay = await prisma.warehouseStock.findUniqueOrThrow({ where: { id: wsBefore.id } });
    expect(wsAfterReplay.quantity).toBe(16);
  });

  // =========================================================================
  // 5. VENDOR RETURN WITH APPROVED (UNPAID) VENDOR BILL -> AP DEBIT NOTE
  //    (DR 2010 AP / CR 1300 INVENTORY + CR 1050 VAT INPUT)
  // =========================================================================
  it("posts AP Debit Note (Dr 2010 / Cr 1300 + Cr 1050 VAT) when returning against an APPROVED unpaid Vendor Bill", async () => {
    const { mat, po, grn, grnItem } = await seedGrnWithLandedCost({
      tag: "UNPAIDBILL",
      qty: 10,
      unitPrice: 200,
    });

    // Create & approve VendorBill for 10 * 200 = 2000 + 300 VAT = 2300 (APPROVED, unpaid)
    const bill = await prisma.vendorBill.create({
      data: {
        code: `VB-UNPAID-${suffix}`,
        poId: po.id,
        supplierName: po.supplierName,
        vendorBillNo: `SUP-INV-${suffix}`,
        subtotal: 2000,
        vatAmount: 300,
        totalAmount: 2300,
        status: "APPROVED",
      },
    });

    const createRes = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        vendorBillId: bill.id,
        reason: "Wrong alloy grade delivered",
        items: [{ grnItemId: grnItem.id, quantity: 3 }],
      },
      procManagerAuth
    );
    expect(createRes.status).toBe(201);

    const appRes = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      { notes: "Debit note issued against unpaid AP bill" },
      financeAuth,
      { "Idempotency-Key": `pr-apdn-${Date.now()}` }
    );
    expect(appRes.status).toBe(200);
    expect(appRes.data.status).toBe("APPROVED");
    expect(appRes.data.settlementType).toBe("AP_DEBIT_NOTE");
    expect(appRes.data.debitNoteCode).toMatch(/^VDN-/);
    expect(appRes.data.totalLandedCost).toBe(600); // 3 * 200
    expect(appRes.data.totalVatAmount).toBe(90); // 15% of 600
    expect(appRes.data.vendorCredit).toBeNull();

    // Balanced JV-PR: Dr 2010 AP (690) / Cr 1300 Inventory (600) + Cr 1050 VAT Input (90)
    const jv = await expectBalancedJournal(appRes.data.journalEntryId);
    expect(jv.lines.find((l) => l.account.code === "2010")?.debit).toBe(690);
    expect(jv.lines.find((l) => l.account.code === "1300")?.credit).toBe(600);
    expect(jv.lines.find((l) => l.account.code === "1050")?.credit).toBe(90);

    // Stock: 10 -> 7, WAC unchanged at 200
    const ws = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(ws.quantity).toBe(7);
    expect(ws.avgUnitCost).toBe(200);
  });

  // =========================================================================
  // 6. VENDOR RETURN WITH ALREADY-PAID VENDOR BILL -> VENDOR CREDIT BALANCE
  //    (DR 1270 VENDOR CREDITS / CR 1300 + CR 1050 VAT)
  // =========================================================================
  it("records a VendorCreditBalance and posts Dr 1270 / Cr 1300 + Cr 1050 when returning against an already-PAID Vendor Bill", async () => {
    const { mat, po, grn, grnItem } = await seedGrnWithLandedCost({
      tag: "PAIDBILL",
      qty: 10,
      unitPrice: 250,
    });

    // Create already-PAID VendorBill (10 * 250 = 2500 + 375 VAT = 2875)
    const paidBill = await prisma.vendorBill.create({
      data: {
        code: `VB-PAID-${suffix}`,
        poId: po.id,
        supplierName: po.supplierName,
        vendorBillNo: `SUP-PAID-${suffix}`,
        subtotal: 2500,
        vatAmount: 375,
        totalAmount: 2875,
        status: "PAID",
      },
    });

    const createRes = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Post-payment quality recall",
        items: [{ grnItemId: grnItem.id, quantity: 2 }],
      },
      procManagerAuth
    );
    expect(createRes.status).toBe(201);
    expect(createRes.data.vendorBillId).toBe(paidBill.id);

    const appRes = await api(
      "POST",
      `/api/procurement/returns/${createRes.data.id}/approve`,
      { notes: "Record vendor credit for paid bill" },
      financeAuth,
      { "Idempotency-Key": `pr-vcr-${Date.now()}` }
    );
    expect(appRes.status).toBe(200);
    expect(appRes.data.status).toBe("APPROVED");
    expect(appRes.data.settlementType).toBe("VENDOR_CREDIT");
    expect(appRes.data.debitNoteCode).toMatch(/^VDN-/);
    expect(appRes.data.totalLandedCost).toBe(500); // 2 * 250
    expect(appRes.data.totalVatAmount).toBe(75); // 15% of 500
    expect(appRes.data.vendorCreditAmount).toBe(575);
    expect(appRes.data.vendorCredit).toBeTruthy();
    expect(appRes.data.vendorCredit.code).toMatch(/^VCR-/);
    expect(appRes.data.vendorCredit.status).toBe("OPEN");
    expect(appRes.data.vendorCredit.originalAmount).toBe(575);
    expect(appRes.data.vendorCredit.remainingAmount).toBe(575);

    // Balanced JV-PR: Dr 1270 Vendor Credits Receivable (575) / Cr 1300 (500) + Cr 1050 (75)
    const jv = await expectBalancedJournal(appRes.data.journalEntryId);
    expect(jv.lines.find((l) => l.account.code === "1270")?.debit).toBe(575);
    expect(jv.lines.find((l) => l.account.code === "1300")?.credit).toBe(500);
    expect(jv.lines.find((l) => l.account.code === "1050")?.credit).toBe(75);

    // Stock: 10 -> 8, WAC unchanged at 250
    const ws = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: mat.id } },
    });
    expect(ws.quantity).toBe(8);
    expect(ws.avgUnitCost).toBe(250);

    // Listed via GET /api/procurement/vendor-credits and GET /api/procurement/returns
    const creditsRes = await api("GET", "/api/procurement/vendor-credits", undefined, financeAuth);
    expect(creditsRes.status).toBe(200);
    expect(creditsRes.data.some((c: any) => c.id === appRes.data.vendorCredit.id)).toBe(true);

    const returnsRes = await api("GET", "/api/procurement/returns", undefined, financeAuth);
    expect(returnsRes.status).toBe(200);
    expect(returnsRes.data.some((r: any) => r.id === createRes.data.id)).toBe(true);
  });

  // =========================================================================
  // 7. PURCHASE RETURN REJECTION FREES RETURNABLE QUANTITY + AUDIT LOGGING
  // =========================================================================
  it("supports purchase return rejection by second user, frees returnable quantity, and writes audit logs", async () => {
    const { grn, grnItem } = await seedGrnWithLandedCost({
      tag: "REJECTPR",
      qty: 5,
      unitPrice: 100,
    });

    const pr1 = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Initial return claim",
        items: [{ grnItemId: grnItem.id, quantity: 5 }],
      },
      procManagerAuth
    );
    expect(pr1.status).toBe(201);

    const rejectRes = await api(
      "POST",
      `/api/procurement/returns/${pr1.data.id}/reject`,
      { reason: "Supplier replaced parts on site" },
      financeAuth
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.data.status).toBe("REJECTED");

    // Returning 3 units now succeeds
    const pr2 = await api(
      "POST",
      "/api/procurement/returns",
      {
        grnId: grn.id,
        reason: "Confirmed return after rejection",
        items: [{ grnItemId: grnItem.id, quantity: 3 }],
      },
      procManagerAuth
    );
    expect(pr2.status).toBe(201);

    // Audit trail contains CREATE and REJECT events for PurchaseReturn
    const auditEvents = await prisma.auditLog.findMany({
      where: { entity: "PurchaseReturn", entityId: pr1.data.id },
    });
    expect(auditEvents.map((e) => e.action)).toEqual(expect.arrayContaining(["CREATE", "REJECT"]));
  });
});
