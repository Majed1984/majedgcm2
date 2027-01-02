import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "trading-group7-e2e-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("trading-group7-e2e");
});

import express from "express";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET, roundHalala } from "./utils";
import apiRouter from "./routes/api/index";
import rfqsRouter from "./routes/rfqs";
import transactionsRouter from "./routes/transactions";
import salesRouter from "./routes/sales";
import procurementRouter from "./routes/procurement";
import inventoryRouter from "./routes/inventory";
import financeRouter from "./routes/finance";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Trading Workflow Group 7: Full End-to-End Acceptance Scenario (RFQ to Cash & Return)", () => {
  let server: Server;
  let baseUrl = "";
  const suffix = `E2E7-${Date.now()}`;

  let adminUser: any;
  let salesManagerUser: any;
  let procOfficerUser: any;
  let procManagerUser: any;
  let financeManagerUser: any;
  let invOfficerA: any;
  let invOfficerB: any;

  let adminAuth = "";
  let salesManagerAuth = "";
  let procOfficerAuth = "";
  let procManagerAuth = "";
  let financeManagerAuth = "";
  let invOfficerAAuth = "";
  let invOfficerBAuth = "";

  let wh1: any;
  let wh2: any;
  let client: any;
  let vendor: any;
  let matA: any;
  let matB: any;
  let matC: any;

  function signAuth(user: { id: string; email: string; name: string; role: string }) {
    return `Bearer ${jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      JWT_SECRET,
      { expiresIn: "2h" }
    )}`;
  }

  async function api(
    method: string,
    path: string,
    body?: unknown,
    auth = adminAuth,
    extraHeaders?: Record<string, string>
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth ? { Authorization: auth } : {}),
        ...(extraHeaders || {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    // Ensure no accounting period covering today is locked
    const now = new Date();
    await prisma.accountingPeriod.updateMany({
      where: { startDate: { lte: now }, endDate: { gte: now }, isLocked: true },
      data: { isLocked: false },
    });

    // Clear seeded inventory balances/movements so reconciliation starts strictly at 0
    await prisma.stockInTransit.deleteMany({});
    await prisma.stockTransfer.deleteMany({});
    await prisma.stockAdjustment.deleteMany({});
    await prisma.materialMovement.deleteMany({});
    await prisma.warehouseStock.deleteMany({});
    await prisma.journalEntryLine.deleteMany({
      where: { account: { code: { in: ["1300", "1310"] } } },
    });

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api", apiRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/sales", salesRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/finance", financeRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const mkUser = async (tag: string, role: string, name: string) =>
      prisma.user.create({
        data: {
          email: `${tag}-${suffix}@e2e.invalid`,
          name,
          role,
          passwordHash: "not-a-real-hash",
          isActive: true,
        },
      });

    adminUser = await mkUser("admin", "Admin", "E2E Admin");
    salesManagerUser = await mkUser("salesmgr", "Sales Manager", "E2E Sales Manager");
    procOfficerUser = await mkUser("procofficer", "Procurement Manager", "E2E Procurement Specialist");
    procManagerUser = await mkUser("procmgr", "Procurement Manager", "E2E Procurement Manager");
    financeManagerUser = await mkUser("finmgr", "Finance Manager", "E2E Finance Manager");
    invOfficerA = await mkUser("inva", "Procurement Manager", "E2E Warehouse Officer A");
    invOfficerB = await mkUser("invb", "Procurement Manager", "E2E Warehouse Officer B");

    adminAuth = signAuth(adminUser);
    salesManagerAuth = signAuth(salesManagerUser);
    procOfficerAuth = signAuth(procOfficerUser);
    procManagerAuth = signAuth(procManagerUser);
    financeManagerAuth = signAuth(financeManagerUser);
    invOfficerAAuth = signAuth(invOfficerA);
    invOfficerBAuth = signAuth(invOfficerB);

    // Clear default flag on any existing seeded warehouse before creating WH1 (default) and WH2
    await prisma.warehouse.updateMany({ data: { isDefault: false } });
    wh1 = await prisma.warehouse.create({
      data: { code: `WH1-${suffix}`, name: "Yanbu Central WH1", isActive: true, isDefault: true },
    });
    wh2 = await prisma.warehouse.create({
      data: { code: `WH2-${suffix}`, name: "Jubail Branch WH2", isActive: true, isDefault: false },
    });

    client = await prisma.client.create({
      data: {
        code: `CL-${suffix}`,
        name: "Red Sea Industrial Trading Co",
        vatNumber: "310987654300003",
        city: "Yanbu",
        street: "King Abdulaziz Rd",
        buildingNumber: "1001",
        postalZone: "46421",
        country: "SA",
        creditLimit: 500000,
        status: "ACTIVE",
      },
    });

    vendor = await prisma.client.create({
      data: {
        code: `VN-${suffix}`,
        name: "Gulf Pumps & Valves Supplier",
        vatNumber: "310111222300003",
        city: "Dammam",
        street: "Port St",
        buildingNumber: "2002",
        postalZone: "32411",
        country: "SA",
        status: "ACTIVE",
      },
    });

    // minMarginPct = 25 so a 25% markup (20% gross margin) deliberately triggers the Margin Guard
    matA = await prisma.material.create({
      data: {
        code: `MAT-A-${suffix}`,
        name: "Material A — Gate Valve (WH1)",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        unitCost: 100,
        sellingPrice: 125,
        weightKg: 5,
        minMarginPct: 25,
        status: "ACTIVE",
      },
    });
    matB = await prisma.material.create({
      data: {
        code: `MAT-B-${suffix}`,
        name: "Material B — Weld Flange (WH2 only)",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        unitCost: 200,
        sellingPrice: 250,
        weightKg: 10,
        minMarginPct: 25,
        status: "ACTIVE",
      },
    });
    matC = await prisma.material.create({
      data: {
        code: `MAT-C-${suffix}`,
        name: "Material C — Centrifugal Pump (Non-stocked)",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        unitCost: 500,
        sellingPrice: 625,
        weightKg: 25,
        minMarginPct: 25,
        status: "ACTIVE",
      },
    });
  }, 60000);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    fixture.cleanup();
  });

  it("executes the complete 14-stage trading cycle with landed cost, margin guard, two-step transfer, 3-way match, VAT invoice, idempotent payment, partial return, balanced journals, and zero stock reconciliation variance", async () => {
    // 1. Seed opening stock via posted inventory adjustments so GL 1300 matches subledger exactly
    //    - A: 20 units @ 100 in WH1 (= 2,000)
    //    - B: 15 units @ 200 in WH2 only (= 3,000)
    //    - C: 0 units (not stocked)
    const adjA = await api("POST", "/api/inventory/adjustments", {
      materialId: matA.id,
      warehouseId: wh1.id,
      adjustmentType: "OPENING_BALANCE",
      quantityDelta: 20,
      unitCost: 100,
      reason: "Opening stock A in WH1",
    }, adminAuth);
    expect(adjA.status, JSON.stringify(adjA.data)).toBe(201);

    const adjB = await api("POST", "/api/inventory/adjustments", {
      materialId: matB.id,
      warehouseId: wh2.id,
      adjustmentType: "OPENING_BALANCE",
      quantityDelta: 15,
      unitCost: 200,
      reason: "Opening stock B in WH2 only",
    }, adminAuth);
    expect(adjB.status, JSON.stringify(adjB.data)).toBe(201);

    // 2. Create RFQ & check sourcing availability
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-${suffix}`,
        clientId: client.id,
        enquiryCategory: "MATERIAL",
        title: "E2E Trading Supply Inquiry (A/B/C)",
        status: "On Sourcing",
      },
    });

    // Save sourcing decisions: A = STOCK (WH1, 10), B = TRANSFER (WH2, 5), C = BUY (4)
    const sourcingRes = await api(
      "PUT",
      `/api/rfqs/${rfq.id}/sourcing`,
      [
        { materialId: matA.id, requestedQty: 10, mode: "STOCK", stockQty: 10, stockWarehouseId: wh1.id },
        { materialId: matB.id, requestedQty: 5, mode: "TRANSFER", transferQty: 5, transferFromWarehouseId: wh2.id },
        { materialId: matC.id, requestedQty: 4, mode: "BUY", buyQty: 4 },
      ],
      salesManagerAuth
    );
    expect(sourcingRes.status).toBe(200);
    expect(sourcingRes.data.sourcingComplete).toBe(false); // BUY line C has no selected bid yet

    // 3. Record vendor bid for C (SAR 500 x 4) and select it
    const bidRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/vendor-bids`,
      { materialId: matC.id, vendorId: vendor.id, quantity: 4, unitCost: 500, leadTimeDays: 7 },
      salesManagerAuth
    );
    expect(bidRes.status).toBe(201);

    const selectRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/vendor-bids/${bidRes.data.id}/select`,
      {},
      salesManagerAuth
    );
    expect(selectRes.status).toBe(200);

    // 4. Build quote costed from WH1 WAC (A=100), WH2 WAC (B=200), and selected bid (C=500)
    //    markupPct=25 -> gross margin 20% (< 25% minMarginPct) so margin guard will trigger
    const quoteRes = await api(
      "POST",
      `/api/rfqs/${rfq.id}/build-quote-from-bids`,
      { markupPct: 25 },
      salesManagerAuth
    );
    expect(quoteRes.status).toBe(201);
    const quote = quoteRes.data;
    expect(quote.lineItems).toHaveLength(3);
    expect(quote.lineItems.find((l: any) => l.materialId === matA.id)?.costBasis).toBe("STOCK");
    expect(quote.lineItems.find((l: any) => l.materialId === matA.id)?.unitCostSnapshot).toBe(100);
    expect(quote.lineItems.find((l: any) => l.materialId === matB.id)?.costBasis).toBe("TRANSFER");
    expect(quote.lineItems.find((l: any) => l.materialId === matB.id)?.unitCostSnapshot).toBe(200);
    expect(quote.lineItems.find((l: any) => l.materialId === matC.id)?.costBasis).toBe("BID");
    expect(quote.lineItems.find((l: any) => l.materialId === matC.id)?.unitCostSnapshot).toBe(500);

    // 5. Submit quote -> triggers Margin Guard -> NEEDS_MARGIN_APPROVAL
    const submitQuoteRes = await api(
      "POST",
      `/api/transactions/${quote.id}/workflow`,
      { action: "SUBMIT" },
      salesManagerAuth
    );
    expect(submitQuoteRes.status, JSON.stringify(submitQuoteRes.data)).toBe(409);
    expect(submitQuoteRes.data.code).toBe("MARGIN_APPROVAL_REQUIRED");
    expect(submitQuoteRes.data.status).toBe("NEEDS_MARGIN_APPROVAL");

    // Quote creator cannot self-approve margin
    const selfMarginRes = await api(
      "POST",
      `/api/transactions/${quote.id}/approve-margin`,
      { reason: "Self approval attempt" },
      salesManagerAuth,
      { "Idempotency-Key": `margin-self-${suffix}` }
    );
    expect([400, 403]).toContain(selfMarginRes.status);

    // Independent approver (Admin) approves margin with reason
    const approveMarginRes = await api(
      "POST",
      `/api/transactions/${quote.id}/approve-margin`,
      { reason: "Strategic industrial customer bundle approved by Executive." },
      adminAuth,
      { "Idempotency-Key": `margin-ok-${suffix}` }
    );
    expect(approveMarginRes.status).toBe(200);

    // Final quote approval
    const approveQuoteRes = await api(
      "POST",
      `/api/transactions/${quote.id}/workflow`,
      { action: "APPROVE" },
      adminAuth
    );
    expect(approveQuoteRes.status).toBe(200);

    // 6. Customer acceptance -> Create Sales Order from quote with client PO number
    const soRes = await api(
      "POST",
      `/api/sales/orders/from-quote/${quote.id}`,
      { warehouseId: wh1.id, clientPoNumber: `CPO-${suffix}` },
      salesManagerAuth
    );
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    expect(so.subtotal).toBe(5000);
    expect(so.vatTotal).toBe(750);
    expect(so.grossTotal).toBe(5750);

    const soItemB = so.items.find((i: any) => i.materialId === matB.id);
    const soItemC = so.items.find((i: any) => i.materialId === matC.id);

    // 7. Credit check & confirm order (reserves A in WH1, flags shortages for B and C)
    const confirmRes = await api(
      "PUT",
      `/api/sales/orders/${so.id}/confirm`,
      { allowBackToBack: true },
      adminAuth
    );
    expect(confirmRes.status, JSON.stringify(confirmRes.data)).toBe(200);
    expect(confirmRes.data.status).toBe("CONFIRMED");

    // 8. Two-step transfer for Material B (5 units WH2 -> WH1, linked to SO item B)
    const transferDispatchRes = await api(
      "POST",
      "/api/inventory/transfers",
      {
        fromWarehouseId: wh2.id,
        toWarehouseId: wh1.id,
        materialId: matB.id,
        quantity: 5,
        salesOrderId: so.id,
        salesOrderItemId: soItemB.id,
        notes: "E2E inter-warehouse transfer for Material B",
      },
      invOfficerAAuth,
      { "Idempotency-Key": `tr-disp-${suffix}` }
    );
    expect(transferDispatchRes.status, JSON.stringify(transferDispatchRes.data)).toBe(201);
    const transferId = transferDispatchRes.data.id;
    expect(transferDispatchRes.data.status).toBe("DISPATCHED");

    // While in transit, GL 1310 = 1,000 and destination WH1 has 0 units of B
    const midRecon = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(midRecon.status, JSON.stringify(midRecon.data)).toBe(200);
    expect(midRecon.data.totals.glInTransit1310).toBe(1000);
    expect(midRecon.data.isReconciled).toBe(true);

    // Receive transfer by second user (invOfficerB) -> auto-reserves 5 units of B to SO in WH1
    const transferReceiveRes = await api(
      "POST",
      `/api/inventory/transfers/${transferId}/receive`,
      { receivedQuantity: 5, notes: "Received intact at WH1" },
      invOfficerBAuth,
      { "Idempotency-Key": `tr-recv-${suffix}` }
    );
    expect(transferReceiveRes.status, JSON.stringify(transferReceiveRes.data)).toBe(200);
    expect(transferReceiveRes.data.status).toBe("RECEIVED");

    // 9. Generate Back-to-Back PO for Material C (4 units @ 500 = 2,000)
    const b2bRes = await api(
      "POST",
      `/api/sales/orders/${so.id}/generate-back-to-back-pos`,
      {},
      procOfficerAuth
    );
    expect(b2bRes.status, JSON.stringify(b2bRes.data)).toBe(201);
    const b2bPo = (b2bRes.data.createdPos || b2bRes.data.purchaseOrders || [])[0];
    expect(b2bPo, JSON.stringify(b2bRes.data)).toBeTruthy();

    // Independent approval of PO (Procurement Manager, not creator)
    const approvePoRes = await api(
      "PUT",
      `/api/procurement/pos/${b2bPo.id}`,
      { status: "APPROVED" },
      procManagerAuth
    );
    expect(approvePoRes.status, JSON.stringify(approvePoRes.data)).toBe(200);

    // Add Freight (SAR 120 + VAT 18, VALUE) and Customs (SAR 80, VAT 0, QUANTITY) charges
    const freightRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/charges`,
      {
        chargeType: "FREIGHT",
        description: "Sea/road freight for Pump C",
        amount: 120,
        vatAmount: 18,
        allocationBasis: "VALUE",
      },
      procOfficerAuth
    );
    expect(freightRes.status, JSON.stringify(freightRes.data)).toBe(201);
    const approveFreightRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/charges/${freightRes.data.id}/approve`,
      {},
      procManagerAuth
    );
    expect(approveFreightRes.status, JSON.stringify(approveFreightRes.data)).toBe(200);

    const customsRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/charges`,
      {
        chargeType: "CUSTOMS",
        description: "Import customs duty for Pump C",
        amount: 80,
        vatAmount: 0,
        allocationBasis: "QUANTITY",
      },
      procOfficerAuth
    );
    expect(customsRes.status, JSON.stringify(customsRes.data)).toBe(201);
    const approveCustomsRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/charges/${customsRes.data.id}/approve`,
      {},
      procManagerAuth
    );
    expect(approveCustomsRes.status, JSON.stringify(approveCustomsRes.data)).toBe(200);

    // 10. Receive GRN for Material C into WH1 -> WAC MUST include freight + customs: (2000 + 120 + 80) / 4 = 550.00
    const poDetail = await api("GET", `/api/procurement/pos/${b2bPo.id}`, undefined, adminAuth);
    const poItemC = poDetail.data.items.find((it: any) => it.materialId === matC.id);
    const grnRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/grn`,
      {
        warehouseId: wh1.id,
        items: [{ poItemId: poItemC.id, receivedQuantity: 4 }],
        notes: "Pump C received in WH1 with freight and customs capitalized",
      },
      procManagerAuth,
      { "Idempotency-Key": `grn-c-${suffix}` }
    );
    expect([200, 201], JSON.stringify(grnRes.data)).toContain(grnRes.status);

    const stockC = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: wh1.id, materialId: matC.id } },
    });
    expect(roundHalala(stockC.quantity)).toBe(4);
    expect(roundHalala(stockC.avgUnitCost)).toBe(550); // 500 bid + 30 freight + 20 customs

    // Verify SO item C auto-reserved via GRN
    const refreshedSoItemC = await prisma.salesOrderItem.findUniqueOrThrow({ where: { id: soItemC.id } });
    expect(roundHalala(refreshedSoItemC.reservedQuantity)).toBe(4);

    // 11. Vendor Bill with 3-way match (goods value 4 x 500 = 2,000 + 15% VAT = 2,300) & AP Payment
    const billApproveRes = await api(
      "POST",
      `/api/procurement/pos/${b2bPo.id}/vendor-invoices/approve`,
      {
        invoiceNumber: `VINV-${suffix}`,
        supplierName: vendor.name,
        items: [{ poItemId: poItemC.id, quantityBilled: 4, unitPrice: 500 }],
      },
      financeManagerAuth
    );
    expect(billApproveRes.status, JSON.stringify(billApproveRes.data)).toBe(200);
    const vendorBill = billApproveRes.data.vendorBill;
    expect(vendorBill.status).toBe("APPROVED");

    const payBillRes = await api(
      "POST",
      `/api/procurement/vendor-bills/${vendorBill.id}/pay`,
      { reference: `WIRE-VB-${suffix}` },
      financeManagerAuth,
      { "Idempotency-Key": `pay-vb-${suffix}` }
    );
    expect(payBillRes.status, JSON.stringify(payBillRes.data)).toBe(200);
    expect(payBillRes.data.bill.status).toBe("PAID");

    // 12. Create Delivery Note & Dispatch A (10), B (5), C (4) -> COGS = 1000 + 1000 + 2200 = 4,200.00
    const dnCreateRes = await api(
      "POST",
      "/api/sales/delivery-notes",
      {
        salesOrderId: so.id,
        warehouseId: wh1.id,
        driverName: "E2E Driver",
        vehiclePlate: "KSA-7777",
        autoDispatch: false,
      },
      salesManagerAuth
    );
    expect(dnCreateRes.status, JSON.stringify(dnCreateRes.data)).toBe(201);
    const dn = dnCreateRes.data;

    const dnDispatchRes = await api(
      "POST",
      `/api/sales/delivery-notes/${dn.id}/dispatch`,
      {},
      salesManagerAuth
    );
    expect(dnDispatchRes.status, JSON.stringify(dnDispatchRes.data)).toBe(200);
    expect(dnDispatchRes.data.status).toBe("DELIVERED");
    expect(dnDispatchRes.data.totalCogs).toBe("Restricted"); // Masked for Sales Manager
    const persistedDn = await prisma.deliveryNote.findUniqueOrThrow({ where: { id: dn.id } });
    expect(roundHalala(persistedDn.totalCogs)).toBe(4200);

    // 13. Generate Customer Invoice with 15% VAT (5,000 + 750 = 5,750), issue, and collect payment idempotently
    const invCreateRes = await api(
      "POST",
      `/api/sales/delivery-notes/${dn.id}/generate-invoice`,
      {},
      financeManagerAuth
    );
    expect(invCreateRes.status, JSON.stringify(invCreateRes.data)).toBe(201);
    const invoice = invCreateRes.data;
    expect(roundHalala(invoice.amount)).toBe(5000);
    expect(roundHalala(invoice.vatAmount)).toBe(750);
    expect(roundHalala(invoice.grossAmount)).toBe(5750);

    if (invoice.status === "DRAFT") {
      const issueRes = await api("POST", `/api/finance/invoices/${invoice.id}/issue`, {}, financeManagerAuth);
      expect(issueRes.status, JSON.stringify(issueRes.data)).toBe(200);
    }

    const custPayKey = `cust-pay-${suffix}`;
    const payInvRes = await api(
      "POST",
      `/api/finance/invoices/${invoice.id}/payments`,
      { amount: 5750, paymentMethod: "BANK_TRANSFER", reference: `CUST-WIRE-${suffix}` },
      financeManagerAuth,
      { "Idempotency-Key": custPayKey }
    );
    expect([200, 201], JSON.stringify(payInvRes.data)).toContain(payInvRes.status);

    // Replay same Idempotency-Key -> no duplicate payment row!
    const replayPayRes = await api(
      "POST",
      `/api/finance/invoices/${invoice.id}/payments`,
      { amount: 5750, paymentMethod: "BANK_TRANSFER", reference: `CUST-WIRE-${suffix}` },
      financeManagerAuth,
      { "Idempotency-Key": custPayKey }
    );
    expect([200, 201], JSON.stringify(replayPayRes.data)).toContain(replayPayRes.status);
    const paymentCount = await prisma.payment.count({ where: { invoiceId: invoice.id } });
    expect(paymentCount).toBe(1);

    // Before partial return, all 14 trading pipeline stages are DONE (19/19 net delivered & paid)
    const preReturnPipelineRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(preReturnPipelineRes.status).toBe(200);
    expect(preReturnPipelineRes.data.stages).toHaveLength(14);
    for (const s of preReturnPipelineRes.data.stages) {
      expect(s.status, `Pre-return stage ${s.key}`).toBe("DONE");
    }

    // 14. Partial Customer Return: 2 units of Material A (RESELLABLE)
    const dnItemA = dn.items.find((it: any) => it.materialId === matA.id);
    const srCreateRes = await api(
      "POST",
      "/api/sales/returns",
      {
        deliveryNoteId: dn.id,
        reason: "Customer over-ordered 2 valves",
        items: [{ deliveryNoteItemId: dnItemA.id, quantity: 2, condition: "RESELLABLE" }],
      },
      salesManagerAuth
    );
    expect(srCreateRes.status, JSON.stringify(srCreateRes.data)).toBe(201);
    const salesReturn = srCreateRes.data;

    const srApproveRes = await api(
      "POST",
      `/api/sales/returns/${salesReturn.id}/approve`,
      { notes: "Restocked intact valves and issued 15% VAT credit note" },
      financeManagerAuth,
      { "Idempotency-Key": `sr-approve-${suffix}` }
    );
    expect(srApproveRes.status, JSON.stringify(srApproveRes.data)).toBe(200);
    expect(srApproveRes.data.status).toBe("APPROVED");
    expect(srApproveRes.data.creditNoteId || srApproveRes.data.creditNote).toBeTruthy();

    // =========================================================================
    // FINAL ACCEPTANCE ASSERTIONS
    // =========================================================================

    // A. Stock-to-ledger reconciliation MUST be zero (1300 + 1310 vs subledger)
    const finalRecon = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(finalRecon.status).toBe(200);
    expect(finalRecon.data.isReconciled).toBe(true);
    expect(finalRecon.data.totals.glInTransit1310).toBe(0);
    expect(finalRecon.data.totals.subledgerInTransitTotal).toBe(0);
    expect(finalRecon.data.totals.subledgerOnHandTotal).toBe(3200); // A: 12x100 + B: 10x200 + C: 0x550
    expect(finalRecon.data.totals.glInventory1300).toBe(3200);
    expect(finalRecon.data.totals.onHandDifference).toBe(0);
    expect(finalRecon.data.totals.inTransitDifference).toBe(0);
    expect(finalRecon.data.totals.totalDifference).toBe(0);
    expect(finalRecon.data.discrepancies).toEqual([]);

    // B. Every Journal Entry in the database balances to within SAR 0.01
    const allJvs = await prisma.journalEntry.findMany({ include: { lines: true } });
    expect(allJvs.length).toBeGreaterThan(0);
    for (const jv of allJvs) {
      const debit = roundHalala(jv.lines.reduce((s, l) => s + Number(l.debit || 0), 0));
      const credit = roundHalala(jv.lines.reduce((s, l) => s + Number(l.credit || 0), 0));
      expect(Math.abs(debit - credit), `Unbalanced JV ${jv.code}: Dr ${debit} vs Cr ${credit}`).toBeLessThanOrEqual(0.01);
    }

    // C. WAC of C still includes freight + customs (550.00)
    const finalStockC = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: wh1.id, materialId: matC.id } },
    });
    expect(roundHalala(finalStockC.avgUnitCost)).toBe(550);
    expect(roundHalala(finalStockC.quantity)).toBe(0);

    // D. Trading Pipeline live margin equals net revenue minus landed COGS, and net delivered reflects the 2 returned units
    const pipelineRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(pipelineRes.status).toBe(200);
    expect(pipelineRes.data.stages).toHaveLength(14);
    expect(pipelineRes.data.salesOrder.status).toBe("PARTIALLY_DELIVERED");
    const lm = pipelineRes.data.liveMargin;
    expect(lm.activeRevenueExVat).toBe(4750); // 5,000 invoiced - 250 credit note
    expect(lm.landedCogsExVat).toBe(4000); // 4,200 delivered - 200 restocked return
    expect(lm.liveGrossProfit).toBe(750); // 4,750 - 4,000
    expect(lm.liveGrossProfit).toBe(roundHalala(lm.activeRevenueExVat - lm.landedCogsExVat));

    const stageStatus = Object.fromEntries(pipelineRes.data.stages.map((s: any) => [s.key, s.status]));
    for (const key of [
      "RFQ_INTAKE",
      "SOURCING_DECISION",
      "VENDOR_RFQ_BIDS",
      "QUOTE_COSTING",
      "MARGIN_GUARD",
      "CUSTOMER_ACCEPTANCE",
      "SALES_ORDER_CONFIRM",
      "INTER_WAREHOUSE_TRANSFER",
      "BACK_TO_BACK_PO",
      "GRN_LANDED_COST",
      "VENDOR_BILL_MATCH",
      "INVOICE_CASH_RETURNS",
    ]) {
      expect(stageStatus[key], `Stage ${key}`).toBe("DONE");
    }
    // After returning 2 of 19 units, net delivered = 17/19 -> STOCK_RESERVATION and DELIVERY_COGS are IN_PROGRESS
    expect(stageStatus.STOCK_RESERVATION).toBe("IN_PROGRESS");
    expect(stageStatus.DELIVERY_COGS).toBe("IN_PROGRESS");

    // E. Zero negative stock anywhere in WarehouseStock or Material
    const negWs = await prisma.warehouseStock.findMany({ where: { quantity: { lt: 0 } } });
    const negMat = await prisma.material.findMany({ where: { quantity: { lt: 0 } } });
    expect(negWs).toEqual([]);
    expect(negMat).toEqual([]);
  }, 60000);
});
