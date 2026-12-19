import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("wave3-pos-b2c");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import posRouter from "./routes/pos";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Phase 1 Wave 3: Point of Sale (POS), Cashier Sessions, Split Payments, Receipts, Returns/Refunds, Inventory/GL & ZATCA B2C Reporting", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  const suffix = `W3-${Date.now().toString().slice(-6)}`;

  let warehouseId = "";
  let materialId = "";

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "wave3-pos-b2c");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: "POS Cashier", role: "Admin" },
      secret,
      { expiresIn: "1h" }
    )}`;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/pos", posRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const wh = await prisma.warehouse.create({
      data: { code: `WH-POS-${suffix}`, name: `POS Counter Warehouse ${suffix}`, location: "Yanbu", isDefault: false, isActive: true },
    });
    warehouseId = wh.id;

    const mat = await prisma.material.create({
      data: {
        code: `POS-SKU-${suffix}`,
        name: `Safety Helmet Class-E ${suffix}`,
        itemType: "PRODUCT",
        category: "PPE",
        quantity: 40,
        minStock: 5,
        unitCost: 50,
        sellingPrice: 100,
        unit: "PCS",
        taxCategoryCode: "S",
        vatRate: 0.15,
      },
    });
    materialId = mat.id;

    await prisma.warehouseStock.create({
      data: { warehouseId, materialId, quantity: 40, reservedQuantity: 0, avgUnitCost: 50 },
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. Runs complete POS lifecycle: Open Shift -> Split-Payment Checkout (Stock + Sales GL + COGS GL + ZATCA B2C 0200000) -> 80mm QR Receipt -> Refund (Restock + Contra GL + 381 Credit Note) -> Daily/Cashier Reports -> Close Shift & Cash Reconciliation", async () => {
    // A. Open Cashier Session with SAR 500 opening float
    const openRes = await fetch(`${baseUrl}/pos/sessions/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ warehouseId, openingCash: 500, cashierName: `Cashier ${suffix}` }),
    });
    expect(openRes.status).toBe(201);
    const session = await openRes.json();
    expect(session.status).toBe("OPEN");
    expect(session.openingCash).toBe(500);

    // B. POS Checkout: 4 helmets @ SAR 100 = 400 net + 60 VAT = 460 gross
    // Split payment: SAR 200 CASH + SAR 300 MADA = SAR 500 tendered -> Change Due SAR 40 -> Net Cash kept = SAR 160
    const saleRes = await fetch(`${baseUrl}/pos/sales`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        sessionId: session.id,
        customerName: "Walk-In Contractor",
        items: [{ materialId, description: "Safety Helmet Class-E", quantity: 4, unitPrice: 100 }],
        payments: [
          { paymentMethod: "CASH", amount: 200 },
          { paymentMethod: "MADA", amount: 300, reference: "MADA-REF-991" },
        ],
      }),
    });
    expect(saleRes.status).toBe(201);
    const sale = await saleRes.json();
    expect(sale.subtotal).toBe(400);
    expect(sale.vatTotal).toBe(60);
    expect(sale.grossTotal).toBe(460);
    expect(sale.changeDue).toBe(40);
    expect(sale.totalCogs).toBe(200); // 4 * 50 WAC
    expect(sale.zatcaReportingState).toBe("REPORTED");
    expect(sale.invoice?.zatcaQrCode).toBeTruthy();
    expect(sale.invoice?.zatcaSignedXml).toContain("0200000"); // ZATCA Simplified B2C
    expect(sale.salesJournalEntry?.totalDebit).toBe(460);
    expect(sale.cogsJournalEntry?.totalDebit).toBe(200);

    // Verify warehouse stock decremented 40 -> 36
    const stockAfterSale = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId, materialId } },
    });
    expect(stockAfterSale?.quantity).toBe(36);

    // C. Verify Printable 80mm Bilingual Receipt HTML contains ZATCA QR image & receipt code
    const receiptRes = await fetch(`${baseUrl}/pos/sales/${sale.id}/receipt`, {
      headers: { Authorization: adminAuth },
    });
    expect(receiptRes.status).toBe(200);
    const receiptHtml = await receiptRes.text();
    expect(receiptHtml).toContain("SIMPLIFIED TAX INVOICE");
    expect(receiptHtml).toContain(sale.code);
    expect(receiptHtml).toContain("data:image/png;base64,");

    // D. Process Refund -> Restocks 4 units back to 40, posts contra GL, issues ZATCA Credit Note (381)
    const refundRes = await fetch(`${baseUrl}/pos/sales/${sale.id}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Wrong helmet size purchased" }),
    });
    expect(refundRes.status).toBe(200);
    const refund = await refundRes.json();
    expect(refund.sale.status).toBe("REFUNDED");
    expect(refund.creditNote.invoiceTypeCode).toBe("381");
    expect(refund.creditNote.invoiceSubtype).toBe("0200000");
    expect(refund.refundJournalEntry.totalDebit).toBe(460);

    const stockAfterRefund = await prisma.warehouseStock.findUnique({
      where: { warehouseId_materialId: { warehouseId, materialId } },
    });
    expect(stockAfterRefund?.quantity).toBe(40);

    // E. Verify Daily Sales, Payment Summary & Cashier Reports + B2C Queue endpoint
    const [repRes, qRes] = await Promise.all([
      fetch(`${baseUrl}/pos/reports/daily`, { headers: { Authorization: adminAuth } }),
      fetch(`${baseUrl}/pos/b2c-queue`, { headers: { Authorization: adminAuth } }),
    ]);
    expect(repRes.status).toBe(200);
    expect(qRes.status).toBe(200);
    const report = await repRes.json();
    expect(report.summary.totalTransactions).toBeGreaterThanOrEqual(1);
    expect(report.paymentSummary.some((p: any) => p.method === "MADA")).toBe(true);
    expect(report.cashierSummary.some((c: any) => c.cashier === `Cashier ${suffix}`)).toBe(true);

    // F. Close Cashier Session & verify cash variance reconciliation (supervisor approval by a different user)
    // Expected Cash = 500 (opening) + 160 (net cash sale) - 160 (cash refund) = 500
    const supervisor = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
    const supervisorAuth = `Bearer ${jwt.sign(
      { id: supervisor.id, email: supervisor.email, name: supervisor.name, role: supervisor.role },
      secret,
      { expiresIn: "1h" }
    )}`;
    const closeRes = await fetch(`${baseUrl}/pos/sessions/${session.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({ countedCash: 495 }),
    });
    expect(closeRes.status).toBe(200);
    const closed = await closeRes.json();
    expect(closed.status).toBe("CLOSED");
    expect(closed.expectedCash).toBe(500);
    expect(closed.countedCash).toBe(495);
    expect(closed.cashVariance).toBe(-5);
    expect(closed.varianceJournalEntry).toBeTruthy();
  });
});
