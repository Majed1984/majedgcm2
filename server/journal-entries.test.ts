import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { createInProcessFetch } from "./testHttpHelper";

let baseUrl = "http://127.0.0.1/api";
let fetch: ReturnType<typeof createInProcessFetch>;
let prisma: any;
let adminToken: string;
let viewerToken: string;
const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

const createdInvoiceIds: string[] = [];
const createdClientIds: string[] = [];
const createdPoIds: string[] = [];
const createdJournalEntryIds: string[] = [];
let initialAccountBalances: Array<{ id: string; balance: number }> = [];

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;
  const accts = await prisma.account.findMany({ select: { id: true, balance: true } });
  initialAccountBalances = accts.map((a: any) => ({ id: a.id, balance: a.balance }));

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

  fetch = createInProcessFetch(app);

  adminToken = jwt.sign(
    { id: "test-admin-id", username: "admin", role: "Admin" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  viewerToken = jwt.sign(
    { id: "test-viewer-id", username: "viewer", role: "Viewer" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );
});

afterAll(async () => {
  try {
    if (prisma) {
      const allRefIds = [...createdInvoiceIds, ...createdPoIds];
      const linkedJvs = allRefIds.length > 0
        ? await prisma.journalEntry.findMany({
            where: { referenceId: { in: allRefIds } },
            select: { id: true }
          })
        : [];
      const jvIdsToDelete = Array.from(new Set([...createdJournalEntryIds, ...linkedJvs.map((j: any) => j.id)]));

      if (jvIdsToDelete.length > 0) {
        await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: jvIdsToDelete } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: jvIdsToDelete } } });
      }
      if (createdInvoiceIds.length > 0) {
        await prisma.payment.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } });
        await prisma.financeInvoice.deleteMany({ where: { id: { in: createdInvoiceIds } } });
      }
      if (createdClientIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: createdClientIds } } });
      }
      if (createdPoIds.length > 0) {
        await prisma.poItem.deleteMany({ where: { poId: { in: createdPoIds } } });
        await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdPoIds } } });
      }
      for (const snap of initialAccountBalances) {
        await prisma.account.update({
          where: { id: snap.id },
          data: { balance: snap.balance }
        }).catch(() => {});
      }
    }
  } catch (cleanupErr) {
    console.warn("Cleanup warning in journal-entries.test.ts:", cleanupErr);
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
      const cashAccount = await prisma.account.findUnique({ where: { code: "1010" } });
      const arAccount = await prisma.account.findUnique({ where: { code: "1200" } });

      expect(cashAccount).toBeDefined();
      expect(arAccount).toBeDefined();

      const payload = {
        description: "Standard Balanced Bank Settlement Voucher (SR 25,000)",
        referenceType: "SETTLEMENT",
        lines: [
          {
            accountId: cashAccount.id,
            debit: 25000,
            credit: 0,
            description: "Direct bank transfer received",
          },
          {
            accountId: arAccount.id,
            debit: 0,
            credit: 25000,
            description: "AR credit allocation",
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
      if (data?.id) createdJournalEntryIds.push(data.id);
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
        },
      });
      createdClientIds.push(client.id);

      const invCode = `INV-TEST-${Date.now().toString().slice(-5)}`;
      const testInvoice = await prisma.financeInvoice.create({
        data: {
          code: invCode,
          clientId: client.id,
          amount: 115000, // 100,000 Net + 15,000 VAT (15%)
          status: "DRAFT",
          isIssued: false,
        },
      });
      createdInvoiceIds.push(testInvoice.id);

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
    it("approves vendor invoice when price variance is 0% and quantity variance is within 5%", async () => {
      // Create PO with items and recorded GRN
      const po = await prisma.purchaseOrder.create({
        data: {
          code: `PO-3WAY-${Date.now().toString().slice(-5)}`,
          supplierName: "Al-Falak Industrial Supplies",
          totalAmount: 10000,
          status: "ORDERED",
          items: {
            create: [
              {
                description: "Structural Steel Rebar ASTM A615 (16mm)",
                quantity: 100,
                unitPrice: 100,
                receivedQuantity: 98, // 98 received out of 100 (2% variance, within 5% tolerance)
              },
            ],
          },
        },
        include: { items: true },
      });
      createdPoIds.push(po.id);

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
      const po = await prisma.purchaseOrder.create({
        data: {
          code: `PO-3WAY-${Date.now().toString().slice(-5)}`,
          supplierName: "Eastern Province Cement Co.",
          totalAmount: 5000,
          status: "ORDERED",
          items: {
            create: [
              {
                description: "Portland Cement Type V (50kg bags)",
                quantity: 50,
                unitPrice: 100,
                receivedQuantity: 50,
              },
            ],
          },
        },
        include: { items: true },
      });
      createdPoIds.push(po.id);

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
      const po = await prisma.purchaseOrder.create({
        data: {
          code: `PO-3WAY-${Date.now().toString().slice(-5)}`,
          supplierName: "Yanbu Aggregate Works",
          totalAmount: 8000,
          status: "ORDERED",
          items: {
            create: [
              {
                description: "Washed Sand (Tons)",
                quantity: 100,
                unitPrice: 80,
                receivedQuantity: 80, // Only 80 received
              },
            ],
          },
        },
        include: { items: true },
      });
      createdPoIds.push(po.id);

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
