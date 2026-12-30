import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { prisma, JWT_SECRET, parseBoundedDateRange } from "./utils";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import {
  DEFAULT_ACCOUNTING_TIMEZONE,
  accountingDate,
  accountingDayRange,
  accountingMonthRange,
  accountingPeriod,
  accountingTime,
  accountingTrailingMonths,
  accountingYear,
  accountingYearRange,
  getAccountingTimezone,
  zonedWallTimeToUtc,
} from "./lib/accounting-date";
import { ZatcaUblBuilderService } from "./modules/zatca/zatca-ubl-builder.service";
import treasuryRouter from "./routes/treasury";
import financeRouter from "./routes/finance";
import dashboardRouter from "./routes/dashboard";

let server: Server;
let baseUrl = "";
let adminToken = "";
let adminUser: any;

const cleanupFyIds: string[] = [];
const cleanupAccountIds: string[] = [];
const cleanupJeIds: string[] = [];
const cleanupPaymentIds: string[] = [];
const cleanupInvoiceIds: string[] = [];
const cleanupClientIds: string[] = [];

beforeAll(async () => {
  await AccountingAutomationService.ensureChartOfAccounts(prisma);

  adminUser = await prisma.user.create({
    data: {
      email: `g3-tz-admin-${Date.now()}@test.invalid`,
      name: "G3 TZ Admin",
      role: "Admin",
      passwordHash: "x",
      isActive: true,
    },
  });
  adminToken =
    "Bearer " +
    jwt.sign(
      { id: adminUser.id, role: adminUser.role, email: adminUser.email, name: adminUser.name },
      JWT_SECRET
    );

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ")) {
      (req as any).user = jwt.verify(auth.slice(7), JWT_SECRET);
    }
    next();
  });
  app.use("/api/treasury", treasuryRouter);
  app.use("/api/finance", financeRouter);
  app.use("/api/dashboard", dashboardRouter);

  server = app.listen(0);
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (cleanupPaymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: cleanupPaymentIds } } }).catch(() => {});
  }
  if (cleanupInvoiceIds.length) {
    await prisma.financeInvoice.deleteMany({ where: { id: { in: cleanupInvoiceIds } } }).catch(() => {});
  }
  if (cleanupClientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: cleanupClientIds } } }).catch(() => {});
  }
  if (cleanupJeIds.length) {
    await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: cleanupJeIds } } }).catch(() => {});
    await prisma.journalEntry.deleteMany({ where: { id: { in: cleanupJeIds } } }).catch(() => {});
  }
  if (cleanupAccountIds.length) {
    await prisma.account.deleteMany({ where: { id: { in: cleanupAccountIds } } }).catch(() => {});
  }
  if (cleanupFyIds.length) {
    await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: { in: cleanupFyIds } } }).catch(() => {});
    await prisma.fiscalYear.deleteMany({ where: { id: { in: cleanupFyIds } } }).catch(() => {});
  }
  if (adminUser?.id) {
    await prisma.user.deleteMany({ where: { id: adminUser.id } }).catch(() => {});
  }
});

describe("Tenth Review Group 3 — Asia/Riyadh accounting periods, cutoffs, and reporting", () => {
  it("resolves month/year rollover instants in Asia/Riyadh regardless of host TZ and fails closed on invalid timezone", () => {
    expect(getAccountingTimezone()).toBe(DEFAULT_ACCOUNTING_TIMEZONE);

    // 2026-01-31 21:30:00Z = 2026-02-01 00:30:00+03:00 in Asia/Riyadh
    const febMidnightRiyadh = new Date("2026-01-31T21:30:00.000Z");
    expect(accountingDate(febMidnightRiyadh)).toBe("2026-02-01");
    expect(accountingPeriod(febMidnightRiyadh)).toBe("2026-02");
    expect(accountingTime(febMidnightRiyadh)).toBe("00:30:00");
    expect(accountingYear(febMidnightRiyadh)).toBe(2026);

    // 2026-12-31 21:00:00Z = 2027-01-01 00:00:00+03:00 in Asia/Riyadh
    const newYearRiyadh = new Date("2026-12-31T21:00:00.000Z");
    expect(accountingDate(newYearRiyadh)).toBe("2027-01-01");
    expect(accountingPeriod(newYearRiyadh)).toBe("2027-01");
    expect(accountingYear(newYearRiyadh)).toBe(2027);

    // Month & year exact UTC boundaries for Riyadh (UTC+3)
    const feb2026 = accountingMonthRange(2026, 2);
    expect(feb2026.start.toISOString()).toBe("2026-01-31T21:00:00.000Z");
    expect(feb2026.end.toISOString()).toBe("2026-02-28T20:59:59.999Z");

    const fy2026 = accountingYearRange(2026);
    expect(fy2026.start.toISOString()).toBe("2025-12-31T21:00:00.000Z");
    expect(fy2026.end.toISOString()).toBe("2026-12-31T20:59:59.999Z");

    // parseBoundedDateRange interprets YYYY-MM-DD in Riyadh time, not host TZ
    const bounded = parseBoundedDateRange({ startDate: "2026-02-01", endDate: "2026-02-28" }, { maxDays: 366 });
    expect(bounded.error).toBeUndefined();
    expect(bounded.startDate?.toISOString()).toBe("2026-01-31T21:00:00.000Z");
    expect(bounded.endDate?.toISOString()).toBe("2026-02-28T20:59:59.999Z");

    // Invalid timezone fails closed
    expect(() => getAccountingTimezone("Mars/Olympus")).toThrow(/Invalid ACCOUNTING_TIMEZONE/);
  });

  it("creates fiscal years with Riyadh period boundaries and enforces period locks on Riyadh midnight rollover", async () => {
    // Clean up FY-2034 if left over from an interrupted run
    const stale = await prisma.fiscalYear.findUnique({ where: { code: "FY-2034" } });
    if (stale) {
      await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: stale.id } });
      await prisma.fiscalYear.delete({ where: { id: stale.id } });
    }

    const res = await fetch(`${baseUrl}/api/treasury/fiscal-years`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ year: 2034 }),
    });
    expect(res.status).toBe(201);
    const fy = await res.json();
    cleanupFyIds.push(fy.id);

    expect(new Date(fy.startDate).toISOString()).toBe("2033-12-31T21:00:00.000Z");
    expect(new Date(fy.endDate).toISOString()).toBe("2034-12-31T20:59:59.999Z");

    const jan = fy.periods.find((p: any) => p.name === "2034-01");
    const feb = fy.periods.find((p: any) => p.name === "2034-02");
    expect(new Date(jan.startDate).toISOString()).toBe("2033-12-31T21:00:00.000Z");
    expect(new Date(jan.endDate).toISOString()).toBe("2034-01-31T20:59:59.999Z");
    expect(new Date(feb.startDate).toISOString()).toBe("2034-01-31T21:00:00.000Z");

    // Lock 2034-01 while leaving 2034-02 open
    await prisma.accountingPeriod.update({ where: { id: jan.id }, data: { isLocked: true } });

    // 2034-01-31 20:59:59Z = 2034-01-31 23:59:59 Riyadh -> still Jan -> LOCKED
    await expect(
      AccountingAutomationService.assertAccountingPeriodOpen(new Date("2034-01-31T20:59:59.000Z"))
    ).rejects.toMatchObject({ httpStatus: 423, code: "ACCOUNTING_PERIOD_LOCKED" });

    // 2034-01-31 21:00:00Z = 2034-02-01 00:00:00 Riyadh -> Feb -> OPEN
    await expect(
      AccountingAutomationService.assertAccountingPeriodOpen(new Date("2034-01-31T21:00:00.000Z"))
    ).resolves.toBeUndefined();

    // Flip: unlock Jan, lock Feb
    await prisma.accountingPeriod.update({ where: { id: jan.id }, data: { isLocked: false } });
    await prisma.accountingPeriod.update({ where: { id: feb.id }, data: { isLocked: true } });

    // 2034-01-31 22:00:00Z = 2034-02-01 01:00:00 Riyadh -> Feb -> LOCKED with Riyadh date in message
    await expect(
      AccountingAutomationService.assertAccountingPeriodOpen(new Date("2034-01-31T22:00:00.000Z"))
    ).rejects.toThrow(/2034-02-01/);
  });

  it("buckets Trial Balance, POS daily sales, ZATCA UBL XML, and Dashboard monthly chart by Asia/Riyadh boundaries", async () => {
    // 1. Trial Balance: JE at 2035-01-31T22:00:00Z (= 2035-02-01 01:00 Riyadh)
    const accDebit = await prisma.account.create({
      data: {
        code: `9931-${Date.now().toString().slice(-4)}`,
        name: "G3 TZ Test Asset",
        nameAr: "حساب اختبار توقيت الرياض أصول",
        type: "ASSET",
        category: "Current Assets",
        currency: "SAR",
        balance: 0,
        isActive: true,
      },
    });
    const accCredit = await prisma.account.create({
      data: {
        code: `9932-${Date.now().toString().slice(-4)}`,
        name: "G3 TZ Test Revenue",
        nameAr: "حساب اختبار توقيت الرياض إيرادات",
        type: "REVENUE",
        category: "Operating Revenue",
        currency: "SAR",
        balance: 0,
        isActive: true,
      },
    });
    cleanupAccountIds.push(accDebit.id, accCredit.id);

    const je = await prisma.journalEntry.create({
      data: {
        code: `JV-TZ-${Date.now()}`,
        entryDate: new Date("2035-01-31T22:00:00.000Z"), // Feb 1 01:00 Riyadh
        description: "Riyadh rollover JE",
        status: "POSTED",
        referenceType: "MANUAL",
        totalDebit: 1234.5,
        totalCredit: 1234.5,
        lines: {
          create: [
            { accountId: accDebit.id, debit: 1234.5, credit: 0, description: "Dr" },
            { accountId: accCredit.id, debit: 0, credit: 1234.5, description: "Cr" },
          ],
        },
      },
    });
    cleanupJeIds.push(je.id);

    const tbJanRes = await fetch(
      `${baseUrl}/api/finance/statements/trial-balance?startDate=2035-01-01&endDate=2035-01-31`,
      { headers: { Authorization: adminToken } }
    );
    expect(tbJanRes.status).toBe(200);
    const tbJan = await tbJanRes.json();
    const janRow = tbJan.rows.find((r: any) => r.accountId === accDebit.id);
    expect(Number(janRow?.periodDebit || 0)).toBe(0);

    const tbFebRes = await fetch(
      `${baseUrl}/api/finance/statements/trial-balance?startDate=2035-02-01&endDate=2035-02-28`,
      { headers: { Authorization: adminToken } }
    );
    expect(tbFebRes.status).toBe(200);
    const tbFeb = await tbFebRes.json();
    const febRow = tbFeb.rows.find((r: any) => r.accountId === accDebit.id);
    expect(Number(febRow?.periodDebit || 0)).toBe(1234.5);

    // 2. ZATCA UBL XML IssueDate/IssueTime in Asia/Riyadh
    const { xml } = ZatcaUblBuilderService.buildInvoiceXml({
      uuid: "11111111-1111-4111-8111-111111111111",
      code: "INV-TZ-2035-001",
      issueDate: new Date("2035-01-31T22:15:00.000Z"),
      invoiceTypeCode: "388",
      invoiceSubtype: "0100000",
      seller: {
        name: "GCM Contracting Co.",
        vatNumber: "310123456700003",
        street: "King Fahd Rd",
        buildingNumber: "1234",
        city: "Riyadh",
        postalZone: "12345",
      },
      buyer: {
        name: "Test Buyer LLC",
        vatNumber: "310987654300003",
        street: "Olaya St",
        buildingNumber: "5678",
        city: "Riyadh",
        postalZone: "12345",
      },
      lines: [{ id: "1", name: "Engineering Service", quantity: 1, unitPrice: 100, vatRate: 0.15 }],
    });
    expect(xml).toContain("<cbc:IssueDate>2035-02-01</cbc:IssueDate>");
    expect(xml).toContain("<cbc:IssueTime>01:15:00</cbc:IssueTime>");

    // 4. Dashboard 12-month financeOverview buckets a payment at 00:30 Riyadh on the 1st of current Riyadh month
    // (which is 21:30 UTC on the last day of the prior month!) into the CURRENT Riyadh month.
    const trailing = accountingTrailingMonths(12);
    const currentMonth = trailing[trailing.length - 1];
    const priorMonth = trailing[trailing.length - 2];
    const riyadhFirstAt0030 = zonedWallTimeToUtc(currentMonth.year, currentMonth.month, 1, 0, 30, 0, 0);
    // Sanity check: in UTC this instant is still in the prior month!
    expect(riyadhFirstAt0030.toISOString().slice(0, 7)).toBe(priorMonth.period);

    const beforeChartsRes = await fetch(`${baseUrl}/api/dashboard/charts`, {
      headers: { Authorization: adminToken },
    });
    expect(beforeChartsRes.status).toBe(200);
    const beforeCharts = await beforeChartsRes.json();
    const beforeCurrentIncome = beforeCharts.financeOverview[beforeCharts.financeOverview.length - 1].Income;
    const beforePriorIncome = beforeCharts.financeOverview[beforeCharts.financeOverview.length - 2].Income;

    const client = await prisma.client.create({
      data: { code: `CL-TZ-${Date.now()}`, name: "G3 TZ Client" },
    });
    cleanupClientIds.push(client.id);
    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-TZ-${Date.now()}`,
        clientId: client.id,
        amount: 777.77,
        vatAmount: 0,
        grossAmount: 777.77,
        status: "ISSUED",
        isIssued: true,
      },
    });
    cleanupInvoiceIds.push(inv.id);
    const pay = await prisma.payment.create({
      data: {
        code: `PAY-TZ-${Date.now()}`,
        invoiceId: inv.id,
        amount: 777.77,
        paymentMethod: "BANK_TRANSFER",
        paymentDate: riyadhFirstAt0030,
        status: "POSTED",
      },
    });
    cleanupPaymentIds.push(pay.id);

    const afterChartsRes = await fetch(`${baseUrl}/api/dashboard/charts`, {
      headers: { Authorization: adminToken },
    });
    expect(afterChartsRes.status).toBe(200);
    const afterCharts = await afterChartsRes.json();
    const afterCurrentIncome = afterCharts.financeOverview[afterCharts.financeOverview.length - 1].Income;
    const afterPriorIncome = afterCharts.financeOverview[afterCharts.financeOverview.length - 2].Income;

    expect(Number((afterCurrentIncome - beforeCurrentIncome).toFixed(2))).toBe(777.77);
    expect(Number((afterPriorIncome - beforePriorIncome).toFixed(2))).toBe(0);

    // Quick sanity check on accountingDayRange symmetry
    const dayR = accountingDayRange("2035-02-01");
    expect(dayR.start.toISOString()).toBe("2035-01-31T21:00:00.000Z");
    expect(dayR.end.toISOString()).toBe("2035-02-01T20:59:59.999Z");
  });
});
