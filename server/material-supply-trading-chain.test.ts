import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import rfqsRouter from "./routes/rfqs";
import transactionsRouter from "./routes/transactions";
import salesRouter from "./routes/sales";
import procurementRouter from "./routes/procurement";
import inventoryRouter from "./routes/inventory";
import financeRouter from "./routes/finance";
import { AccountingAutomationService } from "./services/accounting-automation.service";

function signAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role, amr: ["pwd"] },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "2h" }
  )}`;
}

describe("Material Supply & Back-to-Back Trading End-to-End Chain (M39)", () => {
  let server: Server;
  let baseUrl = "";
  const suffix = `TRD${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let salesUser: any;
  let adminAuth = "";
  let salesAuth = "";

  let client: any;
  let vendorExpensive: any;
  let vendorWinner: any;
  let whPrimary: any;
  let whSurplus: any;
  let matCable: any;
  let matValve: any;
  let matSteel: any;

  const createdRfqIds: string[] = [];
  const createdTxIds: string[] = [];
  const createdSoIds: string[] = [];
  const createdPoIds: string[] = [];
  const createdDnIds: string[] = [];
  const createdInvIds: string[] = [];
  const createdTransferIds: string[] = [];
  const createdJvIds: string[] = [];

  async function api(method: string, path: string, body?: any, auth = adminAuth) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: auth,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, data: json };
  }

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/rfqs", authenticateToken, rfqsRouter);
    app.use("/api/transactions", authenticateToken, transactionsRouter);
    app.use("/api/sales", authenticateToken, salesRouter);
    app.use("/api/procurement", authenticateToken, procurementRouter);
    app.use("/api/inventory", authenticateToken, inventoryRouter);
    app.use("/api/finance", authenticateToken, financeRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.create({
      data: {
        email: `admin-${suffix}@gcm.test`,
        name: "Trading Admin",
        role: "Admin",
        passwordHash: "hash",
      },
    });
    salesUser = await prisma.user.create({
      data: {
        email: `sales-${suffix}@gcm.test`,
        name: "Commercial Sales",
        role: "Sales Manager",
        passwordHash: "hash",
      },
    });
    adminAuth = signAuth(adminUser);
    salesAuth = signAuth(salesUser);

    client = await prisma.client.create({
      data: {
        code: `CL-${suffix}`,
        name: `SABIC Trading Client ${suffix}`,
        type: "CLIENT",
        vatNumber: "300000000000003",
        crNumber: "1010555666",
        street: "King Fahd Industrial Road",
        buildingNumber: "1234",
        city: "Yanbu",
        postalZone: "46421",
        country: "SA",
        creditLimit: 5000000,
        status: "ACTIVE",
      },
    });
    vendorExpensive = await prisma.client.create({
      data: {
        code: `VN-EXP-${suffix}`,
        name: `Expensive Cables Co ${suffix}`,
        type: "VENDOR",
        vatNumber: "310000000000003",
        status: "ACTIVE",
      },
    });
    vendorWinner = await prisma.client.create({
      data: {
        code: `VN-WIN-${suffix}`,
        name: `Gulf Prime Cables ${suffix}`,
        type: "VENDOR",
        vatNumber: "320000000000003",
        status: "ACTIVE",
      },
    });

    whPrimary = await prisma.warehouse.create({
      data: {
        code: `WH-PRI-${suffix}`,
        name: `Yanbu Primary WH ${suffix}`,
        location: "Yanbu",
        isDefault: false,
        isActive: true,
      },
    });
    whSurplus = await prisma.warehouse.create({
      data: {
        code: `WH-SUR-${suffix}`,
        name: `Jubail Surplus WH ${suffix}`,
        location: "Jubail",
        isDefault: false,
        isActive: true,
      },
    });

    matCable = await prisma.material.create({
      data: {
        code: `SKU-CBL-${suffix}`,
        name: `Armored Power Cable 4x25mm ${suffix}`,
        category: "Electrical",
        itemType: "PRODUCT",
        unit: "MTR",
        quantity: 0,
        minStock: 5,
        unitCost: 100,
        sellingPrice: 125,
        status: "ACTIVE",
      },
    });

    matValve = await prisma.material.create({
      data: {
        code: `SKU-VLV-${suffix}`,
        name: `Industrial Gate Valve 6in ${suffix}`,
        category: "Mechanical",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 0,
        minStock: 2,
        unitCost: 500,
        sellingPrice: 650,
        status: "ACTIVE",
      },
    });

    matSteel = await prisma.material.create({
      data: {
        code: `SKU-STL-${suffix}`,
        name: `H-Beam Structural Steel ${suffix}`,
        category: "Structural",
        itemType: "PRODUCT",
        unit: "TON",
        quantity: 25,
        minStock: 5,
        unitCost: 2000,
        sellingPrice: 2500,
        status: "ACTIVE",
      },
    });

    // Seed 25 units of matSteel in whSurplus (0 in whPrimary)
    await prisma.warehouseStock.create({
      data: {
        warehouseId: whSurplus.id,
        materialId: matSteel.id,
        quantity: 25,
        reservedQuantity: 0,
        avgUnitCost: 2000,
      },
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      // Clean up created records in FK-safe order
      if (createdInvIds.length > 0) {
        await prisma.fiscalDocument.deleteMany({ where: { invoiceId: { in: createdInvIds } } });
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: { in: createdInvIds } } });
        await prisma.payment.deleteMany({ where: { invoiceId: { in: createdInvIds } } });
        await prisma.financeInvoice.deleteMany({ where: { id: { in: createdInvIds } } });
      }
      if (createdDnIds.length > 0) {
        await prisma.deliveryNoteItem.deleteMany({ where: { deliveryNoteId: { in: createdDnIds } } });
        await prisma.deliveryNote.deleteMany({ where: { id: { in: createdDnIds } } });
      }
      if (createdPoIds.length > 0) {
        const bills = await prisma.vendorBill.findMany({ where: { poId: { in: createdPoIds } }, select: { id: true } });
        const billIds = bills.map((b) => b.id);
        if (billIds.length > 0) {
          await prisma.vendorBillItem.deleteMany({ where: { billId: { in: billIds } } });
          await prisma.vendorBill.deleteMany({ where: { id: { in: billIds } } });
        }
        const grns = await prisma.grn.findMany({ where: { poId: { in: createdPoIds } }, select: { id: true } });
        if (grns.length > 0) {
          const grnIds = grns.map((g) => g.id);
          const jvs = await prisma.journalEntry.findMany({ where: { referenceId: { in: grnIds } }, select: { id: true } });
          createdJvIds.push(...jvs.map((j) => j.id));
          await prisma.grn.deleteMany({ where: { id: { in: grnIds } } });
        }
        await prisma.poItem.deleteMany({ where: { poId: { in: createdPoIds } } });
        await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } });
      }
      if (createdTransferIds.length > 0) {
        await prisma.stockTransfer.deleteMany({ where: { id: { in: createdTransferIds } } });
      }
      if (createdSoIds.length > 0) {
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
        await prisma.vendorQuoteBid.deleteMany({ where: { rfqId: { in: createdRfqIds } } });
        await prisma.rfq.deleteMany({ where: { id: { in: createdRfqIds } } });
      }
      const matIds = [matCable?.id, matValve?.id, matSteel?.id].filter(Boolean);
      if (matIds.length > 0) {
        await prisma.materialMovement.deleteMany({ where: { materialId: { in: matIds } } });
        await prisma.warehouseStock.deleteMany({ where: { materialId: { in: matIds } } });
        await prisma.material.deleteMany({ where: { id: { in: matIds } } });
      }
      const whIds = [whPrimary?.id, whSurplus?.id].filter(Boolean);
      if (whIds.length > 0) {
        await prisma.warehouse.deleteMany({ where: { id: { in: whIds } } });
      }
      const clientIds = [client?.id, vendorExpensive?.id, vendorWinner?.id].filter(Boolean);
      if (clientIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
      }
      if (createdJvIds.length > 0) {
        const uniqueJvIds = Array.from(new Set(createdJvIds));
        const jvLines = await prisma.journalEntryLine.findMany({
          where: { journalEntryId: { in: uniqueJvIds } },
          include: { account: true },
        });
        for (const ln of jvLines) {
          const isDebitNormal = ["ASSET", "EXPENSE"].includes(ln.account.type);
          const delta = isDebitNormal ? (ln.debit - ln.credit) : (ln.credit - ln.debit);
          const nextBal = Math.round(((ln.account.balance - delta) + Number.EPSILON) * 100) / 100;
          await prisma.account.update({ where: { id: ln.accountId }, data: { balance: nextBal } });
        }
        await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: uniqueJvIds } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: uniqueJvIds } } });
      }
      const userIds = [adminUser?.id, salesUser?.id].filter(Boolean);
      if (userIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } catch (e) {
      console.warn("Cleanup warning:", e);
    }
  });

  it("1. Executes full Warehouse Cross-Dock Back-to-Back Trading Chain (RFQ -> Bids -> Quote -> SO -> PO -> GRN+WAC+AutoReserve -> DN -> ZATCA Invoice -> 3-Way Bill -> Exact Margin)", async () => {
    // Stage 1: Receive Material Enquiry (RFQ)
    const rfqRes = await api("POST", "/api/rfqs", {
      clientId: client.id,
      enquiryCategory: "MATERIAL",
      title: `Armored Cable Supply ${suffix}`,
      description: "Client requires 10 MTR of Armored Power Cable 4x25mm delivered to Yanbu.",
      priority: "High",
    }, salesAuth);
    expect(rfqRes.status).toBe(200);
    const rfq = rfqRes.data;
    createdRfqIds.push(rfq.id);
    expect(rfq.enquiryCategory).toBe("MATERIAL");

    // Stage 2: Collect 2 competing Supplier Bids on the RFQ
    const bid1 = await api("POST", `/api/rfqs/${rfq.id}/vendor-bids`, {
      materialId: matCable.id,
      vendorId: vendorExpensive.id,
      quantity: 10,
      unitCost: 120,
      leadTimeDays: 10,
    });
    expect(bid1.status).toBe(201);

    const bid2 = await api("POST", `/api/rfqs/${rfq.id}/vendor-bids`, {
      materialId: matCable.id,
      vendorId: vendorWinner.id,
      quantity: 10,
      unitCost: 100,
      leadTimeDays: 5,
    });
    expect(bid2.status).toBe(201);

    const bidsList = await api("GET", `/api/rfqs/${rfq.id}/vendor-bids`);
    expect(bidsList.status).toBe(200);
    expect(bidsList.data).toHaveLength(2);
    const lowestBid = bidsList.data.find((b: any) => b.id === bid2.data.id);
    expect(lowestBid.isLowestBid).toBe(true);

    // Select Vendor Exp first, then switch winner to Vendor Winner -> ensures competing bid auto-deselects
    await api("POST", `/api/rfqs/${rfq.id}/vendor-bids/${bid1.data.id}/select`);
    const selRes = await api("POST", `/api/rfqs/${rfq.id}/vendor-bids/${bid2.data.id}/select`);
    expect(selRes.status).toBe(200);
    expect(selRes.data.isSelected).toBe(true);

    const bidsAfterSelect = await api("GET", `/api/rfqs/${rfq.id}/vendor-bids`);
    expect(bidsAfterSelect.data.filter((b: any) => b.isSelected)).toHaveLength(1);
    expect(bidsAfterSelect.data.find((b: any) => b.isSelected).vendorId).toBe(vendorWinner.id);

    // Stage 3: Building a quote before saving sourcing decisions must return 409 SOURCING_INCOMPLETE
    const blockedQuoteRes = await api("POST", `/api/rfqs/${rfq.id}/build-quote-from-bids`, {
      markupPct: 25,
    }, salesAuth);
    expect(blockedQuoteRes.status).toBe(409);
    expect(blockedQuoteRes.data.code).toBe("SOURCING_INCOMPLETE");

    // Save BUY sourcing decision for the RFQ line
    const saveSourcingRes = await api("PUT", `/api/rfqs/${rfq.id}/sourcing`, [
      {
        materialId: matCable.id,
        description: matCable.name,
        unit: matCable.unit,
        requestedQty: 10,
        mode: "BUY",
        buyQty: 10,
      },
    ], salesAuth);
    expect(saveSourcingRes.status).toBe(200);
    expect(saveSourcingRes.data.sourcingComplete).toBe(true);

    // Build BoQ Quote from sourcing decision + selected winner with +25% markup (SAR 100 -> SAR 125 selling price)
    const quoteRes = await api("POST", `/api/rfqs/${rfq.id}/build-quote-from-bids`, {
      markupPct: 25,
    }, salesAuth);
    expect(quoteRes.status).toBe(201);
    const quote = quoteRes.data;
    createdTxIds.push(quote.id);
    expect(quote.lineItems).toHaveLength(1);
    expect(quote.lineItems[0].materialId).toBe(matCable.id);
    expect(quote.lineItems[0].preferredVendorId).toBe(vendorWinner.id);
    expect(quote.lineItems[0].costBasis).toBe("BID");
    expect(quote.lineItems[0].unitCostSnapshot).toBe(100);
    expect(quote.lineItems[0].costPricePerUnitExVat).toBe(100);
    expect(quote.lineItems[0].sellingPricePerUnitExVat).toBe(125);
    expect(quote.financialSummary.totalRevenueExVat).toBe(1250);

    // Submit Quote (Sales Manager) -> Approve Quote (Admin — Separation of Duties!)
    const submitQuoteRes = await api("POST", `/api/transactions/${quote.id}/workflow`, { action: "SUBMIT" }, salesAuth);
    expect(submitQuoteRes.status).toBe(200);
    expect(submitQuoteRes.data.status).toBe("Pending Approval");

    const approveQuoteRes = await api("POST", `/api/transactions/${quote.id}/workflow`, { action: "APPROVE" }, adminAuth);
    expect(approveQuoteRes.status).toBe(200);
    expect(approveQuoteRes.data.status).toBe("Approved");

    await prisma.transactionLineItem.update({where:{id:quote.lineItems[0].id},data:{materialId:null}});
    const {uncataloguedQuotations}=await import("../scripts/report-uncatalogued-quotations");
    expect((await uncataloguedQuotations(prisma)).some((l:any)=>l.transaction.code===quote.code)).toBe(true);
    const blocked=await api("POST",`/api/transactions/${quote.id}/convert-to-proposal`,{},adminAuth);
    expect(blocked.status).toBe(400);
    expect(blocked.data.code).toBe("INVALID_MATERIAL");
    await prisma.transactionLineItem.update({where:{id:quote.lineItems[0].id},data:{materialId:matCable.id}});
    // Stage 4: Client Accepts -> Convert Approved Quote to Itemized Sales Order
    const soRes = await api("POST", `/api/sales/orders/from-quote/${quote.id}`, {
      warehouseId: whPrimary.id,
      clientPoNumber: `CPO-${suffix}`,
    });
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    createdSoIds.push(so.id);
    expect(so.rfqId).toBe(rfq.id);
    expect(so.transactionId).toBe(quote.id);
    expect(so.clientPoNumber).toBe(`CPO-${suffix}`);
    expect(so.subtotal).toBe(1250);
    expect(so.items[0].materialId).toBe(matCable.id);
    expect(so.items[0].preferredVendorId).toBe(vendorWinner.id);
    expect(so.items[0].estimatedUnitCost).toBe(100);

    // Duplicate conversion guard returns 409
    const dupSo = await api("POST", `/api/sales/orders/from-quote/${quote.id}`, { warehouseId: whPrimary.id });
    expect(dupSo.status).toBe(409);

    // Backward-compatible strict stock confirmation (allowBackToBack omitted) MUST return 409 on 0 stock
    const strictConfirm = await api("PUT", `/api/sales/orders/${so.id}/confirm`, {});
    expect(strictConfirm.status).toBe(409);

    // Confirm SO with allowBackToBack: true -> Flags SHORTAGE_DETECTED
    const b2bConfirm = await api("PUT", `/api/sales/orders/${so.id}/confirm`, { allowBackToBack: true });
    expect(b2bConfirm.status).toBe(200);
    expect(b2bConfirm.data.status).toBe("CONFIRMED");
    expect(b2bConfirm.data.fulfillmentMode).toBe("BACK_TO_BACK");
    expect(b2bConfirm.data.procurementStatus).toBe("SHORTAGE_DETECTED");
    expect(b2bConfirm.data.shortages).toHaveLength(1);
    expect(b2bConfirm.data.shortages[0].shortageQty).toBe(10);

    // Stage 5: Generate Back-to-Back Draft PO from SO shortage
    const genPoRes = await api("POST", `/api/sales/orders/${so.id}/generate-back-to-back-pos`, {
      deliveryMode: "BACK_TO_BACK_SALES",
    });
    expect(genPoRes.status).toBe(201);
    expect(genPoRes.data.createdPos).toHaveLength(1);
    const b2bPo = genPoRes.data.createdPos[0];
    createdPoIds.push(b2bPo.id);
    expect(b2bPo.status).toBe("DRAFT"); // Preserves Procurement SoD!
    expect(b2bPo.salesOrderId).toBe(so.id);
    expect(b2bPo.rfqId).toBe(rfq.id);
    expect(b2bPo.vendorId).toBe(vendorWinner.id);
    expect(b2bPo.deliveryMode).toBe("BACK_TO_BACK_SALES");
    expect(b2bPo.totalAmount).toBe(1000);

    // Idempotency guard: re-generating POs when shortage is already covered by open PO must fail with NO_SHORTAGES
    const dupPoRes = await api("POST", `/api/sales/orders/${so.id}/generate-back-to-back-pos`, {
      deliveryMode: "BACK_TO_BACK_SALES",
    });
    expect(dupPoRes.status).toBe(400);
    expect(dupPoRes.data.code).toBe("NO_SHORTAGES");

    // Approve & Order the Back-to-Back PO
    const approvePo = await api("PUT", `/api/procurement/pos/${b2bPo.id}`, { status: "ORDERED" });
    expect(approvePo.status).toBe(200);

    // Stage 6: Log GRN -> Updates WAC, posts Dr 1300 / Cr 2020, auto-reserves for SO, marks READY_TO_DISPATCH
    const grnRes = await api("POST", `/api/procurement/pos/${b2bPo.id}/grn`, {
      items: [{ itemId: b2bPo.items[0].id, receivedQuantity: 10 }],
    });
    expect(grnRes.status).toBe(201);
    expect(grnRes.data.poStatus).toBe("DELIVERED");
    expect(grnRes.data.salesOrderProcurementStatus).toBe("READY_TO_DISPATCH");
    expect(grnRes.data.journalEntry.totalDebit).toBe(1000);
    createdJvIds.push(grnRes.data.journalEntry.id);

    const whStockAfterGrn = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whPrimary.id, materialId: matCable.id } },
    });
    expect(whStockAfterGrn?.quantity).toBe(10);
    expect(whStockAfterGrn?.reservedQuantity).toBe(10); // Auto-reserved exclusively for SO!
    expect(whStockAfterGrn?.avgUnitCost).toBe(100);

    // Stage 7: Dispatch Client Delivery Note -> Deducts stock & releases reservation, posts Dr 5010 COGS / Cr 1300 Inventory
    const dnRes = await api("POST", "/api/sales/delivery-notes", {
      salesOrderId: so.id,
      autoDispatch: true,
    });
    expect(dnRes.status).toBe(201);
    createdDnIds.push(dnRes.data.id);
    if (dnRes.data.journalEntry?.id) createdJvIds.push(dnRes.data.journalEntry.id);
    expect(dnRes.data.status).toBe("DELIVERED");
    expect(dnRes.data.totalCogs).toBe(1000);

    const whStockAfterDn = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whPrimary.id, materialId: matCable.id } },
    });
    expect(whStockAfterDn?.quantity).toBe(0);
    expect(whStockAfterDn?.reservedQuantity).toBe(0);

    // Stage 8a: Generate & Issue ZATCA Client Invoice from Delivery Note
    const invGenRes = await api("POST", `/api/sales/delivery-notes/${dnRes.data.id}/generate-invoice`, {});
    expect(invGenRes.status).toBe(201);
    createdInvIds.push(invGenRes.data.id);
    expect(invGenRes.data.amount).toBe(1250);
    expect(invGenRes.data.vatAmount).toBe(187.5);
    expect(invGenRes.data.grossAmount).toBe(1437.5);

    const issueRes = await api("POST", `/api/finance/invoices/${invGenRes.data.id}/issue`, {});
    expect(issueRes.status).toBe(200);
    if (issueRes.data?.journalEntry?.id) createdJvIds.push(issueRes.data.journalEntry.id);

    // Stage 8b: Approve Supplier 3-Way Match Vendor Bill
    const billRes = await api("POST", `/api/procurement/pos/${b2bPo.id}/vendor-invoices/approve`, {
      invoiceNumber: `VINV-${suffix}`,
      items: [{ poItemId: b2bPo.items[0].id, quantityBilled: 10, unitPrice: 100 }],
    });
    expect(billRes.status).toBe(200);
    expect(billRes.data.matched).toBe(true);
    if (billRes.data?.journalEntry?.id) createdJvIds.push(billRes.data.journalEntry.id);

    // Verify full 8-stage Trading Chain & exact Realized Deal Margin
    const chainRes = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`);
    expect(chainRes.status).toBe(200);
    const chain = chainRes.data;
    expect(chain.stages.every((s: any) => s.status === "DONE")).toBe(true);
    expect(chain.economics.orderRevenueExVat).toBe(1250);
    expect(chain.economics.invoicedRevenueExVat).toBe(1250);
    expect(chain.economics.actualCogsExVat).toBe(1000);
    expect(chain.economics.vendorBilledExVat).toBe(1000);
    expect(chain.economics.realizedGrossProfit).toBe(250);
    expect(chain.economics.realizedMarginPct).toBe(20);
  });

  it("2. Executes Direct Drop-Ship (DROP_SHIP) Back-to-Back Flow (GRN posts Dr 5010 / Cr 2020 and auto-creates DELIVERED Client Delivery Note)", async () => {
    const soRes = await api("POST", "/api/sales/orders", {
      clientId: client.id,
      warehouseId: whPrimary.id,
      items: [
        {
          materialId: matValve.id,
          description: matValve.name,
          quantity: 4,
          unitPrice: 650,
          taxCategoryCode: "S",
        },
      ],
    });
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    createdSoIds.push(so.id);

    // Confirm allowing back-to-back shortage
    const confirmRes = await api("PUT", `/api/sales/orders/${so.id}/confirm`, { allowBackToBack: true });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.procurementStatus).toBe("SHORTAGE_DETECTED");

    // Generate DROP_SHIP Back-to-Back PO
    const genPo = await api("POST", `/api/sales/orders/${so.id}/generate-back-to-back-pos`, {
      deliveryMode: "DROP_SHIP",
      defaultVendorId: vendorWinner.id,
    });
    expect(genPo.status).toBe(201);
    const dsPo = genPo.data.createdPos[0];
    createdPoIds.push(dsPo.id);
    expect(dsPo.deliveryMode).toBe("DROP_SHIP");
    expect(dsPo.totalAmount).toBe(2000); // 4 * 500 unitCost

    await api("PUT", `/api/procurement/pos/${dsPo.id}`, { status: "ORDERED" });

    // Log GRN for DROP_SHIP -> bypasses warehouse, posts Dr 5010 / Cr 2020, auto-creates DELIVERED DeliveryNote!
    const grnRes = await api("POST", `/api/procurement/pos/${dsPo.id}/grn`, {
      items: [{ itemId: dsPo.items[0].id, receivedQuantity: 4 }],
    });
    expect(grnRes.status).toBe(201);
    expect(grnRes.data.dropShipDeliveryNote).toBeTruthy();
    expect(grnRes.data.dropShipDeliveryNote.status).toBe("DELIVERED");
    expect(grnRes.data.dropShipDeliveryNote.totalCogs).toBe(2000);
    createdDnIds.push(grnRes.data.dropShipDeliveryNote.id);
    if (grnRes.data.journalEntry?.id) createdJvIds.push(grnRes.data.journalEntry.id);

    // Verify Dr 5010 (COGS) was debited directly (not 1300 Inventory)
    const debitLine = grnRes.data.journalEntry.lines.find((l: any) => l.debit > 0);
    expect(debitLine.account.code).toBe("5010");

    // Immediately invoice client from the auto-created Drop-Ship Delivery Note
    const invRes = await api("POST", `/api/sales/delivery-notes/${grnRes.data.dropShipDeliveryNote.id}/generate-invoice`, {});
    expect(invRes.status).toBe(201);
    createdInvIds.push(invRes.data.id);
    expect(invRes.data.amount).toBe(2600);

    const chainRes = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`);
    expect(chainRes.status).toBe(200);
    expect(chainRes.data.salesOrder.status).toBe("INVOICED");
    expect(chainRes.data.economics.realizedGrossProfit).toBe(600); // 2600 - 2000
  });

  it("3. Resolves Shortage via Inter-Warehouse Transfer Suggestion & Auto-Reserves Stock for Linked Sales Order", async () => {
    const soRes = await api("POST", "/api/sales/orders", {
      clientId: client.id,
      warehouseId: whPrimary.id,
      items: [
        {
          materialId: matSteel.id,
          description: matSteel.name,
          quantity: 15,
          unitPrice: 2500,
          taxCategoryCode: "S",
        },
      ],
    });
    expect(soRes.status).toBe(201);
    const so = soRes.data;
    createdSoIds.push(so.id);

    const confirmRes = await api("PUT", `/api/sales/orders/${so.id}/confirm`, { allowBackToBack: true });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.shortages[0].shortageQty).toBe(15);
    expect(confirmRes.data.transferSuggestions).toHaveLength(1);
    expect(confirmRes.data.transferSuggestions[0].fromWarehouseId).toBe(whSurplus.id);
    expect(confirmRes.data.transferSuggestions[0].suggestedTransferQty).toBe(15);

    // Step 1: Dispatch suggested inter-warehouse transfer linked to the Sales Order
    const trRes = await api("POST", "/api/inventory/transfers", {
      salesOrderId: so.id,
      materialId: matSteel.id,
      fromWarehouseId: whSurplus.id,
      toWarehouseId: whPrimary.id,
      quantity: 15,
    });
    expect(trRes.status).toBe(201);
    expect(trRes.data.status).toBe("DISPATCHED");
    createdTransferIds.push(trRes.data.id);

    // While in transit, destination warehouse does NOT have the stock yet
    const primaryBeforeRcv = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whPrimary.id, materialId: matSteel.id } },
    });
    expect(primaryBeforeRcv?.quantity ?? 0).toBe(0);

    // Step 2: Receive at primary warehouse -> auto-reserves 15 for the linked SO
    const rcvRes = await fetch(`${baseUrl}/api/inventory/transfers/${trRes.data.id}/receive`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: adminAuth,
        "Idempotency-Key": `mstc-rcv-${trRes.data.id}`,
      },
      body: JSON.stringify({ receivedQuantity: 15 }),
    });
    expect(rcvRes.status).toBe(200);

    // Verify destination warehouse has 15 on-hand AND 15 auto-reserved for this SO, and shortage is now 0!
    const primaryStock = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId: whPrimary.id, materialId: matSteel.id } },
    });
    expect(primaryStock?.quantity).toBe(15);
    expect(primaryStock?.reservedQuantity).toBe(15);

    const chainRes = await api("GET", `/api/sales/orders/${so.id}/fulfillment-chain`);
    expect(chainRes.status).toBe(200);
    expect(chainRes.data.lineFulfillment[0].reservedQty).toBe(15);
    expect(chainRes.data.lineFulfillment[0].uncoveredShortageQty).toBe(0);
    expect(chainRes.data.salesOrder.stockTransfers).toHaveLength(1);
  });
});
