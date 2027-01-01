import { vi, describe, it, expect, beforeAll, afterAll } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "trading-group6-test-secret-2026";
  process.env.CRON_SECRET = "trading-group6-cron-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("trading-group6-recon-pipeline");
});

import express from "express";
import http from "node:http";
import jwt from "jsonwebtoken";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { prisma, roundHalala, authenticateToken } from "./utils";
import inventoryRouter from "./routes/inventory";
import procurementRouter from "./routes/procurement";
import salesRouter from "./routes/sales";
import cronRouter from "./routes/cron";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { postJournalEntry } from "./services/journal-posting";
import { formatInventoryReconciliationCsv, parseReconciliationArgs } from "../scripts/report-inventory-reconciliation";
import { computeInventoryReconciliation } from "./modules/inventory/inventory-reconciliation.service";

const execFileAsync = promisify(execFile);

describe("Trading Workflow Group 6: Stock-to-Ledger Reconciliation & 14-Stage Trading Pipeline", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `GRP6-${Date.now()}`;

  let adminUser: any;
  let procManagerUser: any;
  let financeManagerUser: any;
  let salesUser: any;
  let viewerUser: any;

  let adminAuth = "";
  let procManagerAuth = "";
  let financeManagerAuth = "";
  let salesAuth = "";
  let viewerAuth = "";

  let wh1: any;
  let wh2: any;
  let client: any;
  let vendor: any;

  function signAuth(user: { id: string; email: string; name: string; role: string }) {
    return `Bearer ${jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, sessionVersion: 1 },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    )}`;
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
        ...(authHeader ? { Authorization: authHeader } : {}),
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

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts(prisma as any);

    [adminUser, procManagerUser, financeManagerUser, salesUser, viewerUser] = await Promise.all([
      prisma.user.create({
        data: { email: `admin-${suffix}@test.local`, passwordHash: "x", name: "Admin G6", role: "Admin", isActive: true, sessionVersion: 1 },
      }),
      prisma.user.create({
        data: { email: `pmgr-${suffix}@test.local`, passwordHash: "x", name: "Proc Mgr G6", role: "Procurement Manager", isActive: true, sessionVersion: 1 },
      }),
      prisma.user.create({
        data: { email: `fmgr-${suffix}@test.local`, passwordHash: "x", name: "Finance Mgr G6", role: "Finance Manager", isActive: true, sessionVersion: 1 },
      }),
      prisma.user.create({
        data: { email: `sales-${suffix}@test.local`, passwordHash: "x", name: "Sales Mgr G6", role: "Sales Manager", isActive: true, sessionVersion: 1 },
      }),
      prisma.user.create({
        data: { email: `viewer-${suffix}@test.local`, passwordHash: "x", name: "Viewer G6", role: "Viewer", isActive: true, sessionVersion: 1 },
      }),
    ]);

    adminAuth = signAuth(adminUser);
    procManagerAuth = signAuth(procManagerUser);
    financeManagerAuth = signAuth(financeManagerUser);
    salesAuth = signAuth(salesUser);
    viewerAuth = signAuth(viewerUser);

    wh1 = await prisma.warehouse.create({
      data: { code: `WH1-${suffix}`, name: "Main Warehouse 1", isActive: true, isDefault: true },
    });
    wh2 = await prisma.warehouse.create({
      data: { code: `WH2-${suffix}`, name: "Branch Warehouse 2", isActive: true, isDefault: false },
    });
    client = await prisma.client.create({
      data: { code: `CL-${suffix}`, name: "Alpha Trading Client", type: "CLIENT", status: "ACTIVE" },
    });
    vendor = await prisma.client.create({
      data: { code: `VD-${suffix}`, name: "Gulf Pipe Supplier", type: "VENDOR", status: "ACTIVE" },
    });

    const app = express();
    app.use(express.json());
    app.use("/api/cron", cronRouter);
    app.use("/api", authenticateToken);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/sales", salesRouter);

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

  // =========================================================================
  // 1. RECONCILIATION RBAC & CLEAN ZERO-VARIANCE AFTER REAL PO/GRN/TRANSFER
  // =========================================================================
  it("enforces materials:view + finance:view RBAC and reconciles to zero after GRN with landed cost and two-step transfer in transit", async () => {
    // Sales Manager lacks both -> 403
    expect((await api("GET", "/api/inventory/reconciliation", undefined, salesAuth)).status).toBe(403);
    // Procurement Manager lacks finance:view -> 403
    expect((await api("GET", "/api/inventory/reconciliation", undefined, procManagerAuth)).status).toBe(403);
    // Finance Manager lacks materials:view -> 403
    expect((await api("GET", "/api/inventory/reconciliation", undefined, financeManagerAuth)).status).toBe(403);
    // Invalid asOfDate -> 400
    const badDate = await api("GET", "/api/inventory/reconciliation?asOfDate=not-a-date", undefined, adminAuth);
    expect(badDate.status).toBe(400);
    expect(badDate.data.code).toBe("INVALID_DATE");

    // Admin has both materials:view and finance:view -> starts clean (0 vs 0)
    const initial = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(initial.status).toBe(200);
    expect(initial.data.isReconciled).toBe(true);
    expect(initial.data.totals.onHandDifference).toBe(0);
    expect(initial.data.totals.inTransitDifference).toBe(0);
    expect(initial.data.totals.totalDifference).toBe(0);

    // Create material + PO (10 units @ 100) + approved freight charge (SAR 200) -> GRN lands at 120/unit = SAR 1,200
    const mat = await prisma.material.create({
      data: {
        code: `MAT-REC-${suffix}`,
        name: "Carbon Steel Flange",
        itemType: "PRODUCT",
        unit: "PCS",
        weightKg: 10,
        quantity: 0,
        unitCost: 100,
        sellingPrice: 180,
        status: "ACTIVE",
      },
    });

    const poRes = await api(
      "POST",
      "/api/procurement/pos",
      {
        supplierName: vendor.name,
        vendorId: vendor.id,
        deliveryMode: "WAREHOUSE_STOCK",
        items: [{ materialId: mat.id, description: mat.name, quantity: 10, unitPrice: 100, weightKg: 10 }],
      },
      procManagerAuth
    );
    expect(poRes.status).toBe(201);
    const po = poRes.data;

    expect((await api("PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" }, financeManagerAuth)).status).toBe(200);

    const chgRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/charges`,
      { chargeType: "FREIGHT", allocationBasis: "VALUE", amount: 200, vatAmount: 0 },
      procManagerAuth
    );
    expect(chgRes.status).toBe(201);
    expect(
      (
        await api(
          "POST",
          `/api/procurement/pos/${po.id}/charges/${chgRes.data.id}/approve`,
          { decision: "APPROVE" },
          financeManagerAuth,
          { "Idempotency-Key": `g6-lc-${Date.now()}` }
        )
      ).status
    ).toBe(200);

    const grnRes = await api(
      "POST",
      `/api/procurement/pos/${po.id}/grn`,
      { warehouseId: wh1.id, items: [{ itemId: po.items[0].id, receivedQuantity: 10 }] },
      procManagerAuth,
      { "Idempotency-Key": `g6-grn-${Date.now()}` }
    );
    expect(grnRes.status).toBe(201);

    // Reconciliation after GRN: 10 * 120 = 1,200 on-hand vs 1300 GL = 1,200
    const afterGrn = await api("GET", "/api/inventory/reconciliation?includeAll=true", undefined, adminAuth);
    expect(afterGrn.status).toBe(200);
    expect(afterGrn.data.isReconciled).toBe(true);
    expect(afterGrn.data.totals.subledgerOnHandTotal).toBe(1200);
    expect(afterGrn.data.totals.glInventory1300).toBe(1200);
    expect(afterGrn.data.totals.onHandDifference).toBe(0);

    // Dispatch two-step transfer of 4 units WH1 -> WH2 (4 * 120 = 480 in transit!)
    const trRes = await api(
      "POST",
      "/api/inventory/transfers",
      {
        materialId: mat.id,
        fromWarehouseId: wh1.id,
        toWarehouseId: wh2.id,
        quantity: 4,
        notes: "Group 6 in-transit check",
      },
      procManagerAuth,
      { "Idempotency-Key": `g6-trf-${Date.now()}` }
    );
    expect(trRes.status).toBe(201);
    expect(trRes.data.status).toBe("DISPATCHED");

    // Reconciliation while in transit: 1300 = 720 (6*120), 1310 = 480 (4*120), total = 1,200, diff = 0.00!
    const duringTransit = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(duringTransit.status).toBe(200);
    expect(duringTransit.data.isReconciled).toBe(true);
    expect(duringTransit.data.totals.subledgerOnHandTotal).toBe(720);
    expect(duringTransit.data.totals.glInventory1300).toBe(720);
    expect(duringTransit.data.totals.subledgerInTransitTotal).toBe(480);
    expect(duringTransit.data.totals.glInTransit1310).toBe(480);
    expect(duringTransit.data.totals.totalDifference).toBe(0);
    expect(duringTransit.data.discrepancies).toEqual([]);

    // Receive transfer at WH2 by second user (Admin)
    const recvRes = await api(
      "POST",
      `/api/inventory/transfers/${trRes.data.id}/receive`,
      { receivedQuantity: 4 },
      adminAuth,
      { "Idempotency-Key": `g6-trf-recv-${Date.now()}` }
    );
    expect(recvRes.status).toBe(200);

    // Reconciliation after receipt: 1300 = 1,200, 1310 = 0, diff = 0.00!
    const afterRecv = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(afterRecv.status).toBe(200);
    expect(afterRecv.data.isReconciled).toBe(true);
    expect(afterRecv.data.totals.subledgerOnHandTotal).toBe(1200);
    expect(afterRecv.data.totals.glInventory1300).toBe(1200);
    expect(afterRecv.data.totals.subledgerInTransitTotal).toBe(0);
    expect(afterRecv.data.totals.glInTransit1310).toBe(0);
    expect(afterRecv.data.totals.totalDifference).toBe(0);

    // Verify CLI script helper output & exit 0 when reconciled
    const csv = formatInventoryReconciliationCsv(await computeInventoryReconciliation(prisma as any, {}));
    expect(csv).toContain("isReconciled=true");
    expect(parseReconciliationArgs(["--as-of=2026-12-31", "--format=json"])).toEqual({
      asOfDate: "2026-12-31",
      format: "json",
    });

    const { stdout: cleanOut } = await execFileAsync(
      process.execPath,
      ["--import", "tsx", "scripts/report-inventory-reconciliation.ts", "--format=json"],
      { env: { ...process.env } }
    );
    expect(JSON.parse(cleanOut).isReconciled).toBe(true);

    // Cron endpoint requires CRON_SECRET
    const unauthCron = await api("POST", "/api/cron/inventory-reconciliation");
    expect(unauthCron.status).toBe(401);

    // Cron endpoint succeeds with zero notifications when reconciled
    const cleanCron = await api(
      "POST",
      "/api/cron/inventory-reconciliation",
      {},
      undefined,
      { "x-cron-secret": process.env.CRON_SECRET! }
    );
    expect(cleanCron.status).toBe(200);
    expect(cleanCron.data.isReconciled).toBe(true);
    expect(cleanCron.data.notificationCreated).toBe(false);
  });

  // =========================================================================
  // 2. MANUAL STOCK ADJUSTMENT WITHOUT JOURNAL BREAKS RECONCILIATION,
  //    CLI EXITS 1, AND CRON CREATES DEDUPLICATED FINANCE NOTIFICATION
  // =========================================================================
  it("detects manual stock adjustment without a journal entry, exits 1 from CLI script, and notifies Finance approvers via cron", async () => {
    const mat = await prisma.material.findFirstOrThrow({ where: { code: `MAT-REC-${suffix}` } });
    const ws = await prisma.warehouseStock.findUniqueOrThrow({
      where: { warehouseId_materialId: { warehouseId: wh1.id, materialId: mat.id } },
    });

    // Silently add 2 units (@ 120 = SAR 240) to WH1 without posting a GL journal entry
    await prisma.warehouseStock.update({
      where: { id: ws.id },
      data: { quantity: roundHalala(ws.quantity + 2) },
    });
    await prisma.stockAdjustment.create({
      data: {
        code: `ADJ-NOGL-${suffix}`,
        warehouseId: wh1.id,
        materialId: mat.id,
        adjustmentType: "ADJUSTMENT_IN",
        quantityDelta: 2,
        unitCost: 120,
        totalValue: 240,
        reason: "Manual adjustment missing journal",
        status: "APPROVED",
        journalEntryId: null,
        createdBy: adminUser.email,
      },
    });

    const broken = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(broken.status).toBe(200);
    expect(broken.data.isReconciled).toBe(false);
    expect(broken.data.totals.onHandDifference).toBe(240);
    expect(broken.data.totals.totalDifference).toBe(240);
    expect(broken.data.discrepancies.length).toBeGreaterThanOrEqual(1);
    const hit = broken.data.discrepancies.find((d: any) => d.materialId === mat.id);
    expect(hit).toBeTruthy();
    expect(hit.reasons).toContain("UNPOSTED_STOCK_ADJUSTMENT");

    // CLI script MUST exit with status 1 on discrepancy
    let cliExitCode = 0;
    try {
      await execFileAsync(
        process.execPath,
        ["--import", "tsx", "scripts/report-inventory-reconciliation.ts"],
        { env: { ...process.env } }
      );
    } catch (err: any) {
      cliExitCode = err.code ?? 1;
    }
    expect(cliExitCode).toBe(1);

    // Cron triggers notification for Finance Manager
    const cron1 = await api(
      "POST",
      "/api/cron/inventory-reconciliation",
      {},
      undefined,
      { "x-cron-secret": process.env.CRON_SECRET! }
    );
    expect(cron1.status).toBe(200);
    expect(cron1.data.isReconciled).toBe(false);
    expect(cron1.data.notificationCreated).toBe(true);

    // Second run deduplicates unread notification
    const cron2 = await api(
      "POST",
      "/api/cron/inventory-reconciliation",
      {},
      undefined,
      { "x-cron-secret": process.env.CRON_SECRET! }
    );
    expect(cron2.status).toBe(200);
    expect(cron2.data.isReconciled).toBe(false);
    expect(cron2.data.notificationCreated).toBe(false);

    const notifs = await prisma.notification.findMany({
      where: { role: "Finance Manager", title: { contains: "Inventory-to-GL Reconciliation Drift" } },
    });
    expect(notifs.length).toBe(1);
    expect(notifs[0].message).toContain("240.00");

    // Audit log recorded by SYSTEM_CRON
    const cronAudit = await prisma.auditLog.findFirst({
      where: { action: "CRON_INVENTORY_RECONCILIATION", actorId: "SYSTEM_CRON" },
    });
    expect(cronAudit).toBeTruthy();

    // Post correcting GL entry so balance is clean again (cleanup)
    const invAcc = await prisma.account.findUniqueOrThrow({ where: { code: "1300" } });
    const adjAcc = await AccountingAutomationService.getOrCreateAccount(
      { code: "5070", name: "Inventory Adjustments", nameAr: "تسويات المخزون", type: "EXPENSE", category: "COGS" },
      prisma as any
    );
    const jv = await postJournalEntry(prisma as any, {
      code: `JV-FIX-${suffix}`,
      entryDate: new Date(),
      description: "Reconcile manual test adjustment",
      referenceType: "STOCK_ADJUSTMENT",
      referenceId: `FIX-${suffix}`,
      lines: [
        { accountId: invAcc.id, debit: 240, credit: 0, description: "Dr 1300" },
        { accountId: adjAcc.id, debit: 0, credit: 240, description: "Cr 5070" },
      ],
      actor: adminUser,
    });
    await prisma.stockAdjustment.updateMany({
      where: { code: `ADJ-NOGL-${suffix}` },
      data: { journalEntryId: jv.id },
    });
    await prisma.material.update({ where: { id: mat.id }, data: { quantity: { increment: 2 } } });

    const healed = await api("GET", "/api/inventory/reconciliation", undefined, adminAuth);
    expect(healed.data.isReconciled).toBe(true);
    expect(healed.data.totals.totalDifference).toBe(0);
  });

  // =========================================================================
  // 3. 14-STAGE TRADING PIPELINE VIEW FOR A HALF-FINISHED ORDER
  // =========================================================================
  it("returns all 14 stages accurately with live margin for a half-finished trading order", async () => {
    const matA = await prisma.material.create({
      data: {
        code: `MAT-PL-${suffix}`,
        name: "Pipeline Ball Valve",
        itemType: "PRODUCT",
        unit: "PCS",
        quantity: 20,
        unitCost: 100,
        sellingPrice: 160,
        status: "ACTIVE",
      },
    });

    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-PL-${suffix}`,
        clientId: client.id,
        title: "Valve Supply Inquiry",
        status: "SOURCING",
      },
    });

    await prisma.rfqLineSourcing.create({
      data: {
        rfqId: rfq.id,
        rfqLineKey: "line-1",
        materialId: matA.id,
        description: matA.name,
        requestedQty: 10,
        mode: "BUY",
        stockQty: 0,
        transferQty: 0,
        buyQty: 10,
        decidedById: salesUser.id,
      },
    });

    await prisma.vendorQuoteBid.create({
      data: {
        code: `BID-PL-${suffix}`,
        rfqId: rfq.id,
        vendorId: vendor.id,
        materialId: matA.id,
        description: matA.name,
        quantity: 10,
        unitCost: 100,
        currency: "SAR",
        isSelected: true,
      },
    });

    const quote = await prisma.transactionHeader.create({
      data: {
        code: `QT-PL-${suffix}`,
        rfqId: rfq.id,
        clientId: client.id,
        transactionType: "QUOTATION",
        subject: "Valve Supply Quote",
        status: "NEEDS_MARGIN_APPROVAL",
        createdBy: salesUser.email,
        financialSummary: {
          create: {
            currency: "SAR",
            totalCostExVat: 1000,
            totalRevenueExVat: 1600,
            netProfitExVat: 600,
            markupPercentage: 60,
            grossMarginPercentage: 37.5,
            vatRatePercentage: 15,
            clientVatAmount: 240,
            clientGrandTotalIncVat: 1840,
          },
        },
      },
    });

    const so = await prisma.salesOrder.create({
      data: {
        code: `SO-PL-${suffix}`,
        clientId: client.id,
        rfqId: rfq.id,
        transactionId: quote.id,
        warehouseId: wh1.id,
        clientPoNumber: `CPO-${suffix}`,
        fulfillmentMode: "BACK_TO_BACK",
        status: "CONFIRMED",
        subtotal: 1600,
        vatTotal: 240,
        grossTotal: 1840,
        items: {
          create: [
            {
              materialId: matA.id,
              description: matA.name,
              quantity: 10,
              reservedQuantity: 4,
              procuredQuantity: 10,
              deliveredQuantity: 0,
              unitPrice: 160,
              estimatedUnitCost: 100,
              costBasis: "BID",
              unitCostSnapshot: 100,
              lineTotal: 1600,
              vatAmount: 240,
              grossAmount: 1840,
            },
          ],
        },
      },
    });

    // Draft (not yet approved) Back-to-Back PO
    await prisma.purchaseOrder.create({
      data: {
        code: `PO-PL-${suffix}`,
        salesOrderId: so.id,
        rfqId: rfq.id,
        vendorId: vendor.id,
        supplierName: vendor.name,
        deliveryMode: "BACK_TO_BACK_SALES",
        status: "DRAFT",
        totalAmount: 1000,
        items: {
          create: [{ materialId: matA.id, description: matA.name, quantity: 10, unitPrice: 100 }],
        },
      },
    });

    // Unauthorized role check
    const viewerRes = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, viewerAuth);
    expect(viewerRes.status).toBe(200); // Viewer has rfqs:view with masked money fields
    expect(viewerRes.data.liveMargin.activeRevenueExVat).toBe("Restricted");

    // 404 on unknown order
    expect((await api("GET", "/api/sales/orders/non-existent-id/trading-pipeline", undefined, adminAuth)).status).toBe(404);

    // Full unmasked pipeline for Admin
    const res = await api("GET", `/api/sales/orders/${so.id}/trading-pipeline`, undefined, adminAuth);
    expect(res.status).toBe(200);
    expect(res.data.stages).toHaveLength(14);
    expect(res.data.summary.totalStages).toBe(14);

    const byKey = Object.fromEntries(res.data.stages.map((s: any) => [s.key, s.status]));
    expect(byKey.RFQ_INTAKE).toBe("DONE");
    expect(byKey.SOURCING_DECISION).toBe("DONE");
    expect(byKey.VENDOR_RFQ_BIDS).toBe("DONE");
    expect(byKey.QUOTE_COSTING).toBe("DONE");
    expect(byKey.MARGIN_GUARD).toBe("BLOCKED"); // NEEDS_MARGIN_APPROVAL
    expect(byKey.CUSTOMER_ACCEPTANCE).toBe("DONE"); // clientPoNumber set
    expect(byKey.SALES_ORDER_CONFIRM).toBe("DONE"); // CONFIRMED
    expect(byKey.STOCK_RESERVATION).toBe("IN_PROGRESS"); // 4/10 reserved
    expect(byKey.INTER_WAREHOUSE_TRANSFER).toBe("SKIPPED"); // BUY only
    expect(byKey.BACK_TO_BACK_PO).toBe("IN_PROGRESS"); // DRAFT PO exists
    expect(byKey.GRN_LANDED_COST).toBe("PENDING"); // not yet received
    expect(byKey.VENDOR_BILL_MATCH).toBe("PENDING"); // no bill yet
    expect(byKey.DELIVERY_COGS).toBe("PENDING"); // not delivered yet
    expect(byKey.INVOICE_CASH_RETURNS).toBe("PENDING"); // no invoice/cash yet

    expect(res.data.rfq.code).toBe(rfq.code);
    expect(res.data.vendorBids).toHaveLength(1);
    expect(res.data.quote.code).toBe(quote.code);
    expect(res.data.purchaseOrders).toHaveLength(1);
    expect(res.data.liveMargin.orderRevenueExVat).toBe(1600);
    expect(res.data.liveMargin.landedCogsExVat).toBe(0);
    expect(res.data.liveMargin.liveGrossProfit).toBe(1600);
  });
});
