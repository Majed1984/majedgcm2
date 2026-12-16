import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "erp-hardening-e2e-secret";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("erp-hardening-e2e");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import financeRouter from "./routes/finance";
import dashboardRouter from "./routes/dashboard";
import proposalsRouter from "./routes/proposals";
import treasuryRouter from "./routes/treasury";

let server: any;
let baseUrl = "";
let adminToken = "";

async function api(method: string, path: string, body?: any) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${adminToken}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

beforeAll(async () => {
  const admin = await prisma.user.create({
    data: { email: "admin@hardening.test", name: "Admin Director", role: "Admin", passwordHash: "x", isActive: true },
  });
  adminToken = jwt.sign({ id: admin.id, email: admin.email, name: admin.name, role: admin.role }, process.env.JWT_SECRET!, { expiresIn: "1h" });

  await Promise.all([
    prisma.account.create({ data: { code: "1010", name: "Cash & Bank", nameAr: "النقدية والبنوك", type: "ASSET", category: "CURRENT_ASSET", balance: 0 } }),
    prisma.account.create({ data: { code: "1050", name: "VAT Input", nameAr: "ضريبة المدخلات", type: "ASSET", category: "TAX", balance: 0 } }),
    prisma.account.create({ data: { code: "3010", name: "Share Capital", nameAr: "رأس المال", type: "EQUITY", category: "EQUITY", balance: 100000 } }),
    prisma.account.create({ data: { code: "4010", name: "Project Revenue", nameAr: "إيرادات المشاريع", type: "REVENUE", category: "OPERATING_REVENUE", balance: 0 } }),
  ]);

  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api/finance", financeRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/proposals", proposalsRouter);
  app.use("/api/treasury", treasuryRouter);
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}, 60000);

afterAll(async () => {
  if (server) await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("ERP Audit Hardening E2E Verification", () => {
  it("deducts ZATCA 381 credit notes in AR Aging & Dashboard Summary and retains prior-period Equity in Zakat VAT return", async () => {
    const client = await prisma.client.create({
      data: { code: "CL-HRD-1", name: "Hardening Client", status: "ACTIVE" },
    });

    const inv388 = await prisma.financeInvoice.create({
      data: {
        code: "INV-HRD-388",
        clientId: client.id,
        invoiceTypeCode: "388",
        amount: 1000,
        vatAmount: 150,
        grossAmount: 1150,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
      },
    });
    await prisma.financeInvoice.create({
      data: {
        code: "CN-HRD-381",
        clientId: client.id,
        originalInvoiceId: inv388.id,
        invoiceTypeCode: "381",
        amount: 200,
        vatAmount: 30,
        grossAmount: 230,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
      },
    });

    const aging = await api("GET", "/api/finance/aging");
    expect(aging.status).toBe(200);
    // Original 1150 minus 230 credit note = 920 outstanding
    expect(aging.data.ar.buckets.totalOutstanding).toBe(920);

    const summary = await api("GET", "/api/dashboard/summary");
    expect(summary.status).toBe(200);
    expect(summary.data.kpis.accountsReceivable).toBe(920);

    // Prior-period Equity posted in 2025 must remain included in Zakat when filtering 2026 VAT return
    const eqAcc = await prisma.account.findUniqueOrThrow({ where: { code: "3010" } });
    const cashAcc = await prisma.account.findUniqueOrThrow({ where: { code: "1010" } });
    await prisma.journalEntry.create({
      data: {
        code: "JV-EQ-2025",
        entryDate: new Date("2025-06-01T00:00:00Z"),
        referenceType: "MANUAL",
        description: "Prior-period paid-in capital",
        status: "POSTED",
        totalDebit: 100000,
        totalCredit: 100000,
        lines: {
          create: [
            { accountId: cashAcc.id, debit: 100000, credit: 0 },
            { accountId: eqAcc.id, debit: 0, credit: 100000 },
          ],
        },
      },
    });

    const vatReturn = await api("GET", "/api/finance/statements/vat-return?startDate=2026-01-01&endDate=2026-12-31");
    expect(vatReturn.status).toBe(200);
    // Cumulative equityBase = 100,000 -> zakat provision >= 2,500 (not dropped to 0!)
    expect(vatReturn.data.zakat.zakatableBase).toBeGreaterThanOrEqual(100000);
    expect(vatReturn.data.zakat.estimatedProvision).toBeGreaterThanOrEqual(2500);
  });

  it("supports server-side Proposals status filtering & KPI summary and rejects invalid BankAccount on Treasury adjustments", async () => {
    const client = await prisma.client.create({
      data: { code: "CL-PRP-1", name: "Proposal Client", status: "ACTIVE" },
    });
    const rfq1 = await prisma.rfq.create({
      data: { code: "RFQ-HRD-1", clientId: client.id, title: "Turnaround Civil", status: "OPEN" },
    });
    const rfq2 = await prisma.rfq.create({
      data: { code: "RFQ-HRD-2", clientId: client.id, title: "Pipeline Trenching", status: "OPEN" },
    });

    await prisma.proposal.createMany({
      data: [
        { code: "PROP-HRD-1", rfqId: rfq1.id, clientId: client.id, title: "Won Bid", value: 250000, status: "WON" },
        { code: "PROP-HRD-2", rfqId: rfq2.id, clientId: client.id, title: "Draft Bid", value: 100000, status: "DRAFT" },
      ],
    });

    const wonRes = await api("GET", "/api/proposals?status=WON");
    expect(wonRes.status).toBe(200);
    expect(wonRes.data.items).toHaveLength(1);
    expect(wonRes.data.items[0].code).toBe("PROP-HRD-1");
    expect(wonRes.data.summary.wonCount).toBe(1);
    expect(wonRes.data.summary.totalValue).toBe(250000);

    const inactiveBank = await prisma.bankAccount.create({
      data: {
        code: "BNK-INACT",
        bankName: "Dormant National Bank",
        accountName: "Dormant Account",
        accountNumber: "000111222",
        openingBalance: 0,
        currentBalance: 0,
        isActive: false,
      },
    });
    const badAdj = await api("POST", "/api/treasury/adjustments", {
      bankAccountId: inactiveBank.id,
      adjustmentType: "CUSTOMER_REFUND",
      partyName: "Hardening Client",
      amount: 50,
      reason: "Test inactive bank guard",
    });
    expect(badAdj.status).toBe(400);
    expect(badAdj.data.code).toBe("INVALID_BANK_ACCOUNT");
  });
});
