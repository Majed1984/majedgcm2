import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";

let server: http.Server;
let baseUrl: string;
let prisma: any;
let adminToken: string;
let viewerToken: string;
const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const { authenticateToken } = await import("./utils");
  const financeRouter = (await import("./routes/finance")).default;
  const procurementRouter = (await import("./routes/procurement")).default;

  const app = express();
  app.use(express.json());

  // Protect /api routes with JWT authentication middleware
  app.use("/api", (req, res, next) => {
    authenticateToken(req, res, next);
  });
  app.use("/api/finance", financeRouter);
  app.use("/api/procurement", procurementRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address() as any;
      baseUrl = `http://127.0.0.1:${address.port}/api`;
      resolve();
    });
  });

  const adminUser = await prisma.user.upsert({
    where: { email: "admin.jv.test@gcm.sa" },
    update: { role: "Admin", isActive: true },
    create: {
      email: "admin.jv.test@gcm.sa",
      name: "JV Test Admin",
      role: "Admin",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  const viewerUser = await prisma.user.upsert({
    where: { email: "viewer.jv.test@gcm.sa" },
    update: { role: "Viewer", isActive: true },
    create: {
      email: "viewer.jv.test@gcm.sa",
      name: "JV Test Viewer",
      role: "Viewer",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  adminToken = jwt.sign(
    { id: adminUser.id, email: adminUser.email, username: "admin", role: "Admin" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  viewerToken = jwt.sign(
    { id: viewerUser.id, email: viewerUser.email, username: "viewer", role: "Viewer" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  // Ensure standard SOCPA / IFRS Chart of Accounts exist for test suite resilience
  const defaultAccounts = [
    { code: "1010", name: "Cash and Bank Balances", nameAr: "النقد وما في حكمه لدى البنوك", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 1450000 },
    { code: "1200", name: "Accounts Receivable (Trade Debtors)", nameAr: "العملاء والذمم المدينة التجارية", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 2850000 },
    { code: "1300", name: "Materials & Spare Parts Inventory", nameAr: "مخزون المواد وقطع الغيار", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 920000 },
    { code: "1500", name: "Heavy Fleet, Machinery & Plant Equipment", nameAr: "أسطول المعدات والآليات الثقيلة", type: "ASSET", category: "NON_CURRENT", currency: "SAR", balance: 6500000 },
    { code: "2010", name: "Accounts Payable (Trade Vendors)", nameAr: "الموردون والذمم الدائنة التجارية", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 1120000 },
    { code: "2020", name: "Accrued Salaries & End of Service Benefits", nameAr: "مستحقات الرواتب ومكافأة نهاية الخدمة", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 640000 },
    { code: "2050", name: "VAT Output Tax Payable (ZATCA)", nameAr: "ضريبة القيمة المضافة المستحقة لهيئة الزكاة", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 371739 },
    { code: "3010", name: "Share Capital", nameAr: "رأس المال المدفوع", type: "EQUITY", category: "EQUITY", currency: "SAR", balance: 5000000 },
    { code: "3020", name: "Retained Earnings", nameAr: "الأرباح المبقاة والاحتياطيات", type: "EQUITY", category: "EQUITY", currency: "SAR", balance: 4588261 },
    { code: "4010", name: "Contract Contracting & Manpower Supply Revenue", nameAr: "إيرادات عقود المقاولات وتوريد القوى العاملة", type: "REVENUE", category: "REVENUE", currency: "SAR", balance: 2478261 },
    { code: "5010", name: "Direct Operating & Mobilization Costs (COGS)", nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)", type: "EXPENSE", category: "COGS", currency: "SAR", balance: 1350000 },
    { code: "6010", name: "General & Administrative Expenses (OPEX)", nameAr: "المصروفات العمومية والإدارية (OPEX)", type: "EXPENSE", category: "OPEX", currency: "SAR", balance: 380000 },
  ];

  for (const acc of defaultAccounts) {
    await prisma.account.upsert({
      where: { code: acc.code },
      update: {},
      create: acc,
    });
  }

  // Ensure at least one balanced journal entry exists for listing test
  const existingJvCount = await prisma.journalEntry.count();
  if (existingJvCount === 0) {
    const cash = await prisma.account.findUnique({ where: { code: "1010" } });
    const cap = await prisma.account.findUnique({ where: { code: "3010" } });
    if (cash && cap) {
      await prisma.journalEntry.create({
        data: {
          code: "JV-2026-000001",
          entryDate: new Date(),
          description: "Initial Capital Contribution & Bank Deposit",
          referenceType: "MANUAL",
          status: "POSTED",
          totalDebit: 100000,
          totalCredit: 100000,
          lines: {
            create: [
              { accountId: cash.id, debit: 100000, credit: 0, description: "Debit Cash/Bank" },
              { accountId: cap.id, debit: 0, credit: 100000, description: "Credit Share Capital" },
            ],
          },
        },
      });
    }
  }
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("IFRS / SOCPA General Ledger & Journal Entries Verification", () => {
  describe("1. Chart of Accounts (COA) API", () => {
    it("returns active Chart of Accounts seeded with standard SOCPA / IFRS codes", async () => {
      const res = await fetch(`${baseUrl}/finance/accounts`, {
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });

      expect(res.status).toBe(200);
      const accounts = await res.json();
      expect(Array.isArray(accounts)).toBe(true);
      expect(accounts.length).toBeGreaterThanOrEqual(10);

      const codes = accounts.map((a: any) => a.code);
      expect(codes).toContain("1010"); // Cash and Bank
      expect(codes).toContain("1200"); // Accounts Receivable
      expect(codes).toContain("2010"); // Accounts Payable
      expect(codes).toContain("2050"); // VAT Output Tax Payable
      expect(codes).toContain("4010"); // Contracting Revenue
    });

    it("rejects unauthorized access without valid JWT token", async () => {
      const res = await fetch(`${baseUrl}/finance/accounts`);
      expect(res.status).toBe(401);
    });
  });

  describe("2. Journal Entries & Double-Entry Balance Enforcement", () => {
    it("rejects unbalanced journal entries where totalDebit !== totalCredit with 400 UNBALANCED_JOURNAL_ENTRY", async () => {
      const accounts = await prisma.account.findMany({ take: 2 });
      expect(accounts.length).toBeGreaterThanOrEqual(2);

      const payload = {
        description: "Test Unbalanced Entry: Debit 15,000 SR vs Credit 10,000 SR",
        lines: [
          {
            accountId: accounts[0].id,
            debit: 15000,
            credit: 0,
            description: "Debit line 1",
          },
          {
            accountId: accounts[1].id,
            debit: 0,
            credit: 10000,
            description: "Unbalanced credit line",
          },
        ],
      };

      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.code).toBe("UNBALANCED_JOURNAL_ENTRY");
      expect(data.error).toContain("Unbalanced journal voucher");
      expect(data.totalDebit).toBe(15000);
      expect(data.totalCredit).toBe(10000);
      expect(data.discrepancy).toBe(5000);
    });

    it("rejects journal entries with fewer than 2 line items", async () => {
      const accounts = await prisma.account.findMany({ take: 1 });
      const payload = {
        description: "Single line entry",
        lines: [
          {
            accountId: accounts[0].id,
            debit: 5000,
            credit: 0,
          },
        ],
      };

      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("at least two line items");
    });

    it("accepts strictly balanced journal entries where totalDebit === totalCredit", async () => {
      const adminExpense = await prisma.account.findUnique({ where: { code: "6010" } });
      const directExpense = await prisma.account.findUnique({ where: { code: "5010" } });

      expect(adminExpense).toBeDefined();
      expect(directExpense).toBeDefined();

      const payload = {
        description: "Standard Balanced Expense Reclassification (SR 25,000)",
        referenceType: "MANUAL",
        lines: [
          {
            accountId: adminExpense.id,
            debit: 25000,
            credit: 0,
            description: "Administrative cost",
          },
          {
            accountId: directExpense.id,
            debit: 0,
            credit: 25000,
            description: "Direct cost allocation",
          },
        ],
      };

      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });

      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.code).toMatch(/^JV-/);
      expect(data.status).toBe("POSTED");
      expect(data.totalDebit).toBe(25000);
      expect(data.totalCredit).toBe(25000);
      expect(data.lines.length).toBe(2);
    });

    it("lists journal vouchers with lines and accounts via GET /finance/journal-entries", async () => {
      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });

      expect(res.status).toBe(200);
      const entries = await res.json();
      expect(Array.isArray(entries)).toBe(true);
      expect(entries.length).toBeGreaterThan(0);
      expect(entries[0].lines).toBeDefined();
    });
  });

  describe("3. Automated General Ledger Posting on Invoice Issuance & Payment", () => {
    it("automatically creates balanced JournalEntry when an invoice is issued", async () => {
      // Create a test client and invoice
      const client = await prisma.client.create({
        data: {
          code: `CL-TEST-${Date.now().toString().slice(-5)}`,
          name: "Saudi Aramco Test Partner",
          type: "CORPORATE",
          status: "ACTIVE",
          vatNumber: "300123456700003",
          street: "King Abdulaziz Road",
          buildingNumber: "1234",
          city: "Dammam",
          postalZone: "32241",
          country: "SA",
        },
      });

      const invCode = `INV-TEST-${Date.now().toString().slice(-5)}`;
      const testInvoice = await prisma.financeInvoice.create({
        data: {
          code: invCode,
          clientId: client.id,
          amount: 100000, // 100,000 Net Ex-VAT (+ 15,000 VAT = 115,000 Gross)
          status: "DRAFT",
          isIssued: false,
        },
      });

      // Issue the invoice
      const res = await fetch(`${baseUrl}/finance/invoices/${testInvoice.id}/issue`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });

      expect(res.status).toBe(200);
      const issuedInv = await res.json();
      expect(issuedInv.isIssued).toBe(true);

      // Verify that a corresponding balanced JournalEntry was posted
      const journalEntry = await prisma.journalEntry.findFirst({
        where: {
          referenceType: "INVOICE",
          referenceId: testInvoice.id,
        },
        include: { lines: { include: { account: true } } },
      });

      expect(journalEntry).toBeDefined();
      expect(journalEntry.status).toBe("POSTED");
      expect(journalEntry.totalDebit).toBe(115000);
      expect(journalEntry.totalCredit).toBe(115000);

      // Verify double-entry breakdown:
      // Debit 1200 AR = 115,000
      // Credit 4010 Revenue = 100,000
      // Credit 2050 VAT = 15,000
      const arLine = journalEntry.lines.find((l: any) => l.account.code === "1200");
      const revLine = journalEntry.lines.find((l: any) => l.account.code === "4010");
      const vatLine = journalEntry.lines.find((l: any) => l.account.code === "2050");

      expect(arLine).toBeDefined();
      expect(arLine.debit).toBe(115000);
      expect(arLine.credit).toBe(0);

      expect(revLine).toBeDefined();
      expect(revLine.credit).toBe(100000);
      expect(revLine.debit).toBe(0);

      expect(vatLine).toBeDefined();
      expect(vatLine.credit).toBe(15000);
      expect(vatLine.debit).toBe(0);
    });
  });

  describe("4. Automated 3-Way Matching in Procurement", () => {
    async function createTestPo(poCode: string, supplier: string, total: number, desc: string, qty: number, unitPrice: number, receivedQty: number) {
      const defaultProj = await prisma.project.findFirst();
      const projId = defaultProj ? defaultProj.id : "default-proj";

      const smr = await prisma.siteMaterialRequisition.create({
        data: {
          code: `SMR-${poCode}`,
          projectId: projId,
          status: "PO_CREATED",
          requestedBy: "Site Engineer",
          items: {
            create: [
              {
                description: desc,
                quantity: qty,
                unit: "PCS",
                estimatedCost: qty * unitPrice,
              },
            ],
          },
        },
        include: { items: true },
      });

      return await prisma.purchaseOrder.create({
        data: {
          code: poCode,
          projectId: projId,
          requisitionId: smr.id,
          supplierName: supplier,
          totalAmount: total,
          status: "ORDERED",
          items: {
            create: [
              {
                description: desc,
                quantity: qty,
                unitPrice,
                receivedQuantity: receivedQty,
                requisitionItemId: smr.items[0].id,
              },
            ],
          },
        },
        include: { items: true },
      });
    }

    it("approves vendor invoice when price variance is 0% and quantity variance is within 5%", async () => {
      // Create PO with items and recorded GRN
      const po = await createTestPo(
        `PO-3WAY-${Date.now().toString().slice(-5)}`,
        "Al-Falak Industrial Supplies",
        10000,
        "Structural Steel Rebar ASTM A615 (16mm)",
        100,
        100,
        98
      );

      // Submit matching vendor invoice: price 100 (0% variance), quantity 98 (matches GRN exactly)
      const res = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          invoiceNumber: "VINV-2026-00129",
          items: [
            {
              poItemId: po.items[0].id,
              quantity: 98,
              unitPrice: 100,
            },
          ],
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.matched).toBe(true);
      expect(data.message).toContain("0% price tolerance, 5% quantity tolerance");
    });

    it("rejects vendor invoice when price variance exceeds 0% tolerance", async () => {
      const po = await createTestPo(
        `PO-3WAY-${Date.now().toString().slice(-5)}`,
        "Eastern Province Cement Co.",
        5000,
        "Portland Cement Type V (50kg bags)",
        50,
        100,
        50
      );

      // Vendor attempts to charge 105 instead of 100 (price variance 5% > 0% allowed)
      const res = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          invoiceNumber: "VINV-2026-00130",
          items: [
            {
              poItemId: po.items[0].id,
              quantity: 50,
              unitPrice: 105, // Deviates from PO price of 100
            },
          ],
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.code).toBe("MATCHING_TOLERANCE_EXCEEDED");
      expect(data.error).toContain("3-Way Matching failed");
      expect(data.discrepancies.length).toBeGreaterThan(0);
      expect(data.discrepancies[0].priceVariancePercent).toBeGreaterThan(0);
    });

    it("rejects vendor invoice when quantity variance exceeds 5% tolerance", async () => {
      const po = await createTestPo(
        `PO-3WAY-${Date.now().toString().slice(-5)}`,
        "Yanbu Aggregate Works",
        8000,
        "Washed Sand (Tons)",
        100,
        80,
        80
      );

      // Vendor attempts to bill for 100 tons when only 80 were received on GRN (25% variance > 5% allowed)
      const res = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          invoiceNumber: "VINV-2026-00131",
          items: [
            {
              poItemId: po.items[0].id,
              quantity: 100, // 25% discrepancy over 80 received
              unitPrice: 80,
            },
          ],
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.code).toBe("MATCHING_TOLERANCE_EXCEEDED");
      expect(data.discrepancies[0].qtyVariancePercent).toBeGreaterThan(5);
    });
  });
});
