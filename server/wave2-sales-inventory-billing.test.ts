import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("wave2-sales-inventory-billing");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import salesRouter from "./routes/sales";
import inventoryRouter from "./routes/inventory";
import financeRouter from "./routes/finance";
import clientsRouter from "./routes/clients";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Phase 1 Wave 2: Sales Orders, Delivery Notes, Multi-Warehouse Inventory, COGS, VAT Categories & Credit/Debit Notes (381/383)", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let financeAuth = "";
  const suffix = `W2-${Date.now().toString().slice(-6)}`;

  let clientId = "";
  let whMainId = "";
  let whBranchId = "";
  let stdMatId = "";
  let zeroMatId = "";

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "wave2-sales-inventory-billing");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    const financeUser = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, role: "Admin" },
      secret,
      { expiresIn: "1h" }
    )}`;
    financeAuth = `Bearer ${jwt.sign(
      { id: financeUser.id, email: financeUser.email, role: "Finance Manager" },
      secret,
      { expiresIn: "1h" }
    )}`;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/clients", clientsRouter);
    app.use("/api/sales", salesRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/finance", financeRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    // Seed isolated test client with credit limit and valid ZATCA KSA VAT/CR/address
    const cli = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Wave 2 Industrial Buyer ${suffix}`,
        type: "CLIENT",
        vatNumber: `311${Date.now().toString().slice(-11)}3`,
        crNumber: `2050${Date.now().toString().slice(-6)}`,
        street: "King Abdulaziz Industrial Blvd",
        buildingNumber: "7710",
        city: "Yanbu",
        postalZone: "46452",
        country: "SA",
        creditLimit: 50000,
      },
    });
    clientId = cli.id;

    // Seed 2 warehouses & 2 catalogue materials (1 Standard 15%, 1 Zero-Rated 0%)
    const wh1 = await prisma.warehouse.create({
      data: { code: `WH1-${suffix}`, name: `Main Yard ${suffix}`, location: "Yanbu", isDefault: false, isActive: true },
    });
    const wh2 = await prisma.warehouse.create({
      data: { code: `WH2-${suffix}`, name: `Jubail Branch ${suffix}`, location: "Jubail", isDefault: false, isActive: true },
    });
    whMainId = wh1.id;
    whBranchId = wh2.id;

    const m1 = await prisma.material.create({
      data: {
        code: `MAT-S-${suffix}`,
        name: `Carbon Steel Pipe ${suffix}`,
        itemType: "PRODUCT",
        category: "Steel",
        quantity: 100,
        minStock: 10,
        unitCost: 100,
        sellingPrice: 150,
        unit: "MTR",
        taxCategoryCode: "S",
        vatRate: 0.15,
      },
    });
    const m2 = await prisma.material.create({
      data: {
        code: `MAT-Z-${suffix}`,
        name: `Export Engineering Kit ${suffix}`,
        itemType: "PRODUCT",
        category: "Export",
        quantity: 50,
        minStock: 5,
        unitCost: 200,
        sellingPrice: 300,
        unit: "SET",
        taxCategoryCode: "Z",
        vatRate: 0,
      },
    });
    stdMatId = m1.id;
    zeroMatId = m2.id;

    await prisma.warehouseStock.createMany({
      data: [
        { warehouseId: whMainId, materialId: stdMatId, quantity: 100, reservedQuantity: 0, avgUnitCost: 100 },
        { warehouseId: whMainId, materialId: zeroMatId, quantity: 50, reservedQuantity: 0, avgUnitCost: 200 },
      ],
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. Executes multi-warehouse transfer, stock adjustment with GL posting, and cycle count reconciliation", async () => {
    // Step 1: Dispatch 20 units from Main -> Branch (In-Transit)
    const trRes = await fetch(`${baseUrl}/inventory/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: stdMatId,
        fromWarehouseId: whMainId,
        toWarehouseId: whBranchId,
        quantity: 20,
        batchNumber: "BATCH-2026-A",
      }),
    });
    expect(trRes.status).toBe(201);
    const dispatchedTr = await trRes.json();
    expect(dispatchedTr.status).toBe("DISPATCHED");

    const srcAfterDispatch = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whMainId, materialId: stdMatId } },
    });
    const dstAfterDispatch = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whBranchId, materialId: stdMatId } },
    });
    expect(srcAfterDispatch?.quantity).toBe(80);
    expect(dstAfterDispatch?.quantity ?? 0).toBe(0);

    // Step 2: Receive 20 units at Branch (Admin allowed to receive)
    const rcvRes = await fetch(`${baseUrl}/inventory/transfers/${dispatchedTr.id}/receive`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: adminAuth,
        "Idempotency-Key": `wave2-rcv-${dispatchedTr.id}`,
      },
      body: JSON.stringify({ receivedQuantity: 20 }),
    });
    expect(rcvRes.status).toBe(200);

    const srcStock = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whMainId, materialId: stdMatId } },
    });
    const dstStock = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whBranchId, materialId: stdMatId } },
    });
    expect(srcStock?.quantity).toBe(80);
    expect(dstStock?.quantity).toBe(20);

    // Stock Adjustment (DAMAGED: -5 units @ SAR 100 = SAR 500 write-off GL)
    const adjRes = await fetch(`${baseUrl}/inventory/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: stdMatId,
        warehouseId: whMainId,
        adjustmentType: "DAMAGED",
        quantityDelta: -5,
        reason: "Forklift impact damage in Yard A",
      }),
    });
    expect(adjRes.status).toBe(201);
    const adj = await adjRes.json();
    expect(adj.totalValue).toBe(500);
    expect(adj.journalEntry).toBeTruthy();
    expect(adj.journalEntry.totalDebit).toBe(500);

    // Cycle Count creation & reconciliation (75 -> 73 = -2 variance)
    const ccCreateRes = await fetch(`${baseUrl}/inventory/cycle-counts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        warehouseId: whMainId,
        notes: "Monthly physical count",
        items: [{ materialId: stdMatId, countedQty: 73 }],
      }),
    });
    expect(ccCreateRes.status).toBe(201);
    const cc = await ccCreateRes.json();
    expect(cc.items[0].varianceQty).toBe(-2);

    const ccRecRes = await fetch(`${baseUrl}/inventory/cycle-counts/${cc.id}/reconcile`, {
      method: "POST",
      headers: { Authorization: financeAuth },
    });
    expect(ccRecRes.status).toBe(200);
    const recStock = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whMainId, materialId: stdMatId } },
    });
    expect(recStock?.quantity).toBe(73);
  });

  it("2. Enforces customer credit limit on Sales Order creation", async () => {
    const overLimitRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whMainId,
        items: [{ materialId: stdMatId, description: "Bulk Order", quantity: 1000, unitPrice: 100, taxCategoryCode: "S" }],
      }),
    });
    expect(overLimitRes.status).toBe(409);
    const body = await overLimitRes.json();
    expect(body.code).toBe("CREDIT_LIMIT_EXCEEDED");
  });

  it("3. Executes full Order-to-Cash: SO (multi-VAT S+Z, discount, commission) -> Confirm -> DN Dispatch (COGS GL) -> Invoice -> ZATCA Issue (ICV + S/Z UBL) -> Credit Note (381) + Contra GL & Debit Note (383)", async () => {
    // A. Create Sales Order with 1 Standard 15% line (10% discount) + 1 Zero-Rated 0% line
    const soRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId,
        warehouseId: whMainId,
        salespersonName: "Omar Farooq",
        commissionRate: 5,
        items: [
          {
            materialId: stdMatId,
            description: "Carbon Steel Pipe",
            quantity: 10,
            unitPrice: 150,
            discountPct: 10, // Net = 1500 - 150 = 1350, VAT = 202.50, Gross = 1552.50
            taxCategoryCode: "S",
          },
          {
            materialId: zeroMatId,
            description: "Export Engineering Kit",
            quantity: 5,
            unitPrice: 300, // Net = 1500, VAT = 0, Gross = 1500
            discountPct: 0,
            taxCategoryCode: "Z",
            taxExemptionReasonCode: "VATEX-SA-32",
            taxExemptionReason: "Export of goods outside KSA",
          },
        ],
      }),
    });
    expect(soRes.status).toBe(201);
    const so = await soRes.json();
    expect(so.subtotal).toBe(2850);
    expect(so.discountTotal).toBe(150);
    expect(so.vatTotal).toBe(202.5);
    expect(so.grossTotal).toBe(3052.5);
    expect(so.commissionAmount).toBe(142.5); // 5% of 2850

    // B. Confirm SO -> Reserves warehouse stock
    const confirmRes = await fetch(`${baseUrl}/sales/orders/${so.id}/confirm`, {
      method: "PUT",
      headers: { Authorization: adminAuth },
    });
    expect(confirmRes.status).toBe(200);
    const reservedWs = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whMainId, materialId: stdMatId } },
    });
    expect(reservedWs?.reservedQuantity).toBe(10);

    const draftDelivery = (items?:unknown[]) => fetch(`${baseUrl}/sales/delivery-notes`,{
      method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},
      body:JSON.stringify({salesOrderId:so.id,items,autoDispatch:false}),
    });
    const dispatch = (id:string) => fetch(`${baseUrl}/sales/delivery-notes/${id}/dispatch`,{
      method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},body:"{}",
    });
    expect((await draftDelivery([{materialId:stdMatId,quantity:1}])).status).toBe(400);
    const duplicateDraft = await draftDelivery();
    expect(duplicateDraft.status).toBe(201);
    const draft = await duplicateDraft.json();
    const orderLine = draft.items.find((i:any)=>i.materialId===stdMatId);
    expect((await draftDelivery([orderLine,orderLine])).status).toBe(400);
    expect((await draftDelivery([{...orderLine,materialId:"other"}])).status).toBe(400);
    // Simulate the remaining stock being committed to another order.
    await prisma.salesOrderItem.update({where:{id:orderLine.salesOrderItemId},data:{reservedQuantity:0}});
    await prisma.warehouseStock.update({where:{id:reservedWs!.id},data:{reservedQuantity:reservedWs!.quantity}});
    expect((await dispatch(draft.id)).status).toBe(409);
    expect((await prisma.warehouseStock.findUniqueOrThrow({where:{id:reservedWs!.id}})).quantity).toBe(reservedWs!.quantity);
    await prisma.salesOrderItem.update({where:{id:orderLine.salesOrderItemId},data:{reservedQuantity:10}});
    await prisma.warehouseStock.update({where:{id:reservedWs!.id},data:{reservedQuantity:10}});

    // C. Create & Auto-Dispatch Delivery Note -> Deducts stock & Posts COGS GL (10*100 + 5*200 = SAR 2000)
    const dnRes = await fetch(`${baseUrl}/sales/delivery-notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ salesOrderId: so.id, autoDispatch: true }),
    });
    expect(dnRes.status).toBe(201);
    const dn = await dnRes.json();
    expect(dn.status).toBe("DELIVERED");
    expect(dn.totalCogs).toBe(2000);
    expect((await dispatch(draft.id)).status).toBe(409);
    expect((await prisma.salesOrderItem.findUniqueOrThrow({where:{id:orderLine.salesOrderItemId}})).deliveredQuantity).toBe(10);
    expect(dn.journalEntry?.totalDebit).toBe(2000);

    // D. Generate Invoice from Delivery Note
    const genInvRes = await fetch(`${baseUrl}/sales/delivery-notes/${dn.id}/generate-invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({}),
    });
    expect(genInvRes.status).toBe(201);
    const draftInv = await genInvRes.json();
    expect(draftInv.amount).toBe(2850);
    expect(draftInv.vatAmount).toBe(202.5);
    expect(draftInv.lines.length).toBe(2);

    // E. Issue Invoice -> Verifies ICV, Multi-VAT S & Z + VATEX-SA-32 in UBL XML
    const issueRes = await fetch(`${baseUrl}/finance/invoices/${draftInv.id}/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({}),
    });
    expect(issueRes.status).toBe(200);
    const issuedInv = await issueRes.json();
    expect(issuedInv.isIssued).toBe(true);
    expect(issuedInv.icv).toBeGreaterThan(0);
    expect(issuedInv.zatcaSignedXml).toContain("<cbc:ID>ICV</cbc:ID>");
    expect(issuedInv.zatcaSignedXml).toContain("<cbc:ID>Z</cbc:ID>");
    expect(issuedInv.zatcaSignedXml).toContain("VATEX-SA-32");
    expect(issuedInv.journalEntry?.code).toBeTruthy();

    // F. Issue ZATCA Credit Note (Type 381) for SAR 500 + VAT against issued invoice
    const cnRes = await fetch(`${baseUrl}/finance/invoices/${draftInv.id}/credit-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        amount: 500,
        reason: "Partial commercial rebate agreed with customer",
        autoIssue: true,
      }),
    });
    expect(cnRes.status).toBe(201);
    const cn = await cnRes.json();
    expect(cn.invoiceTypeCode).toBe("381");
    expect(cn.originalInvoiceId).toBe(draftInv.id);
    expect(cn.isIssued).toBe(true);
    expect(cn.zatcaSignedXml).toContain(">381</cbc:InvoiceTypeCode>");
    expect(cn.zatcaSignedXml).toContain(`<cbc:ID>${draftInv.code}</cbc:ID>`);
    expect(cn.zatcaSignedXml).toContain("Partial commercial rebate agreed with customer");
    expect(cn.journalEntry?.code).toMatch(/^JV-CN-/);

    // G. Issue ZATCA Debit Note (Type 383) for SAR 200 + VAT against issued invoice
    const dnNoteRes = await fetch(`${baseUrl}/finance/invoices/${draftInv.id}/debit-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        amount: 200,
        reason: "Additional express freight surcharge",
        autoIssue: true,
      }),
    });
    expect(dnNoteRes.status).toBe(201);
    const debitNote = await dnNoteRes.json();
    expect(debitNote.invoiceTypeCode).toBe("383");
    expect(debitNote.isIssued).toBe(true);
    expect(debitNote.zatcaSignedXml).toContain(">383</cbc:InvoiceTypeCode>");
    expect(debitNote.journalEntry?.code).toMatch(/^JV-DN-/);
  });
});
