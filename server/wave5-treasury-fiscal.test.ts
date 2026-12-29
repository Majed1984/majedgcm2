import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("wave5-treasury-fiscal");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import treasuryRouter from "./routes/treasury";
import financeRouter from "./routes/finance";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Phase 1 Wave 5: Treasury Banks/Reconciliation, PDC, COD Settlement, Refunds/Vendor Adjustments, Multi-Currency FX Gain/Loss, Fiscal Year Closing, Period Locks, Budget vs. Actual & Contract Retention", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `W5-${Date.now().toString().slice(-6)}`;
  const testFyYear = 2030 + (Date.now() % 40);

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "wave5-treasury-fiscal");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: "Treasury Admin", role: "Admin" },
      secret,
      { expiresIn: "1h" }
    )}`;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/treasury", treasuryRouter);
    app.use("/api/finance", financeRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. Runs complete Treasury workflow: Bank Account & Reconciliation Adjustment GL -> PDC Clear & Bounce Reversal -> COD Collect & Bank Settlement -> Customer Refund & Vendor Adjustment -> Multi-Currency FX Gain & FX Loss", async () => {
    // A. Create Bank Account (Opening SAR 100,000)
    const bankRes = await fetch(`${baseUrl}/treasury/banks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        bankName: "Al Rajhi Bank",
        accountName: `Wave5 Treasury ${suffix}`,
        accountNumber: `998877${suffix.slice(-4)}`,
        iban: "SA4480000001234567890011",
        currency: "SAR",
        openingBalance: 100000,
      }),
    });
    expect(bankRes.status).toBe(201);
    const bank = await bankRes.json();
    expect(bank.currentBalance).toBe(100000);

    // B. Bank fee must be separately approved and posted; finalization cannot invent an adjustment.
    const todayIso = new Date().toISOString().slice(0, 10);
    const reconRes = await fetch(`${baseUrl}/treasury/reconciliations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        bankAccountId: bank.id,
        statementDate: todayIso,
        statementBalance: 99750,
        lines: [{ description: "Monthly Wire Fee", amount: -250 }],
      }),
    });
    expect(reconRes.status).toBe(201);
    const recon = await reconRes.json();
    expect(recon.difference).toBe(-250);

    const premature = await fetch(`${baseUrl}/treasury/reconciliations/${recon.id}/finalize`, {method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},body:JSON.stringify({postAdjustmentGl:true})});
    expect(premature.status).toBe(409);
    const adjustmentRes=await fetch(`${baseUrl}/treasury/reconciliations/${recon.id}/adjustments`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},body:JSON.stringify({lineId:recon.lines[0].id,category:"BANK_FEE",evidenceReference:"Synthetic November statement fee REF-250"})});
    expect(adjustmentRes.status).toBe(200);const adjustment=await adjustmentRes.json();
    expect(adjustment.journalEntry.lines.some((l:any)=>l.account.code==="6050"&&l.debit===250)).toBe(true);
    expect(adjustment.journalEntry.lines.some((l:any)=>l.account.code==="1010"&&l.credit===250)).toBe(true);
    const finReconRes=await fetch(`${baseUrl}/treasury/reconciliations/${recon.id}/finalize`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},body:JSON.stringify({})});
    expect(finReconRes.status).toBe(200);const finRecon=await finReconRes.json();expect(finRecon.reconciliation.status).toBe("RECONCILED");expect(finRecon.journalEntry).toBeNull();

    // C. Post-Dated Cheques: Register linked to issued invoice + Clear (Bank +20,000 -> 119,750, creates Payment & credits AR 1200) AND Register + Bounce (no bogus AR reinstatement)
    const pdcClient = await prisma.client.findFirstOrThrow();
    const pdcInvoice1 = await prisma.financeInvoice.create({
      data: { code: `INV-PDC1-${suffix}`, clientId: pdcClient.id, amount: 20000, isIssued: true, status: "UNPAID" },
    });
    const pdcInvoice2 = await prisma.financeInvoice.create({
      data: { code: `INV-PDC2-${suffix}`, clientId: pdcClient.id, amount: 10000, isIssued: true, status: "UNPAID" },
    });
    const pdc1Res = await fetch(`${baseUrl}/treasury/pdcs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "RECEIVABLE",
        invoiceId: pdcInvoice1.id,
        chequeNumber: `CHQ-CLR-${suffix}`,
        bankName: "SNB",
        bankAccountId: bank.id,
        partyName: "Aramco Sub-Contractor",
        amount: 20000,
        maturityDate: "2026-12-15",
      }),
    });
    expect(pdc1Res.status).toBe(201);
    const pdc1Data = await pdc1Res.json();
    expect(pdc1Data.journalEntry).toBeNull();

    const clearPdcRes = await fetch(`${baseUrl}/treasury/pdcs/${pdc1Data.pdc.id}/transition`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "CLEARED" }),
    });
    expect(clearPdcRes.status).toBe(200);
    const clearedPdc = await clearPdcRes.json();
    expect(clearedPdc.pdc.status).toBe("CLEARED");
    expect(clearedPdc.pdc.paymentId).toBeTruthy();
    expect(clearedPdc.journalEntry.lines.some((l: any) => l.account.code === "1010" && l.debit === 20000)).toBe(true);
    expect(clearedPdc.journalEntry.lines.some((l: any) => l.account.code === "1200" && l.credit === 20000)).toBe(true);

    const pdc2Res = await fetch(`${baseUrl}/treasury/pdcs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "RECEIVABLE",
        invoiceId: pdcInvoice2.id,
        chequeNumber: `CHQ-BNC-${suffix}`,
        bankName: "Riyad Bank",
        partyName: "Bounced Client Co",
        amount: 10000,
        maturityDate: "2026-12-20",
      }),
    });
    expect(pdc2Res.status).toBe(201);
    const pdc2Data = await pdc2Res.json();
    const bounceRes = await fetch(`${baseUrl}/treasury/pdcs/${pdc2Data.pdc.id}/transition`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "BOUNCED" }),
    });
    expect(bounceRes.status).toBe(200);
    const bounced = await bounceRes.json();
    expect(bounced.pdc.status).toBe("BOUNCED");

    // D. Cash on Delivery (COD): Register (2,000) -> Collect (Dr 1150 / Cr 1200) -> Settle to Bank (Fee 50, Net 1,950)
    const codRes = await fetch(`${baseUrl}/treasury/cod`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ customerName: "Walk-In COD Buyer", courierName: "SMSA Express", codAmount: 2000 }),
    });
    expect(codRes.status).toBe(201);
    const cod = await codRes.json();

    const collectCodRes = await fetch(`${baseUrl}/treasury/cod/${cod.id}/collect`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ collectedAmount: 2000 }),
    });
    expect(collectCodRes.status).toBe(200);
    const collectedCod = await collectCodRes.json();
    expect(collectedCod.journalEntry.lines.some((l: any) => l.account.code === "1150" && l.debit === 2000)).toBe(true);

    const settleCodRes = await fetch(`${baseUrl}/treasury/cod/${cod.id}/settle`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ bankAccountId: bank.id, courierFee: 50 }),
    });
    expect(settleCodRes.status).toBe(200);
    const settledCod = await settleCodRes.json();
    expect(settledCod.cod.netSettlementAmount).toBe(1950);
    expect(settledCod.journalEntry.lines.some((l: any) => l.account.code === "1010" && l.debit === 1950)).toBe(true);
    expect(settledCod.journalEntry.lines.some((l: any) => l.account.code === "6050" && l.debit === 50)).toBe(true);
    expect(settledCod.journalEntry.lines.some((l: any) => l.account.code === "1150" && l.credit === 2000)).toBe(true);

    // E. Customer Refund (1,200) & Vendor Debit Adjustment (3,000)
    const customer=await prisma.client.findFirstOrThrow();
    const invoice=await prisma.financeInvoice.create({data:{code:"R-"+suffix,clientId:customer.id,amount:2000,isIssued:true,status:"PAID",
      payments:{create:{code:"PAY-"+suffix,amount:2000}}}});
    await prisma.financeInvoice.create({data:{code:"CN-"+suffix,clientId:customer.id,amount:1200,isIssued:true,invoiceTypeCode:"381",originalInvoiceId:invoice.id}});
    const checker=await prisma.user.findFirstOrThrow({where:{role:"Finance Manager"}});
    const checkerAuth="Bearer "+jwt.sign({id:checker.id,role:checker.role},secret,{expiresIn:"1h"});
    const refundRes = await fetch(`${baseUrl}/treasury/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        adjustmentType: "CUSTOMER_REFUND",
        invoiceCode:invoice.code,
        bankAccountId: bank.id,
        amount: 1200,
        reason: "Duplicate payment refund",
      }),
    });
    expect(refundRes.status).toBe(201);
    const draft=await refundRes.json();
    expect(draft.adjustment.status).toBe("PENDING");
    expect(draft.journalEntry).toBeNull();
    const approve=(auth:string)=>fetch(`${baseUrl}/treasury/adjustments/${draft.adjustment.id}/approve`,{method:"POST",headers:{Authorization:auth}});
    expect((await approve(adminAuth)).status).toBe(403);
    const approval=await approve(checkerAuth);
    expect(approval.status).toBe(200);
    const refund=await approval.json();
    expect((await approve(checkerAuth)).status).toBe(409);
    const extra=await fetch(`${baseUrl}/treasury/adjustments`,{method:"POST",headers:{"Content-Type":"application/json",Authorization:adminAuth},
      body:JSON.stringify({adjustmentType:"CUSTOMER_REFUND",invoiceId:invoice.id,bankAccountId:bank.id,amount:0.01,reason:"Already refunded"})});
    expect(extra.status).toBe(409);
    expect(refund.journalEntry.lines.some((l: any) => l.account.code === "1200" && l.debit === 1200)).toBe(true);
    expect(refund.journalEntry.lines.some((l: any) => l.account.code === "1010" && l.credit === 1200)).toBe(true);

    // Check bank balance: 99,750 + 20,000 (PDC) + 1,950 (COD) - 1,200 (Refund) = 120,500
    const updatedBank = await prisma.bankAccount.findUnique({ where: { id: bank.id } });
    expect(updatedBank?.currentBalance).toBe(120500);

    const vAdjRes = await fetch(`${baseUrl}/treasury/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        adjustmentType: "VENDOR_ADJUSTMENT",
        partyName: "Steel Supplier KSA",
        amount: 3000,
        reason: "Annual Volume Rebate Debit Memo",
      }),
    });
    expect(vAdjRes.status).toBe(201);
    const vAdj = await vAdjRes.json();
    expect(vAdj.journalEntry.lines.some((l: any) => l.account.code === "2010" && l.debit === 3000)).toBe(true);
    expect(vAdj.journalEntry.lines.some((l: any) => l.account.code === "5010" && l.credit === 3000)).toBe(true);

    // F. Multi-Currency FX Gain (USD Receivable) & FX Loss (EUR Payable)
    const fxGainRes = await fetch(`${baseUrl}/treasury/fx/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "RECEIVABLE",
        partyName: "International EPC Client",
        currencyCode: "USD",
        foreignAmount: 10000,
        bookingRate: 3.75,
        settlementRate: 3.78,
      }),
    });
    expect(fxGainRes.status).toBe(201);
    const fxGain = await fxGainRes.json();
    expect(fxGain.fxSettlement.fxGainLossSar).toBe(300);
    expect(fxGain.journalEntry.lines.some((l: any) => l.account.code === "4090" && l.credit === 300)).toBe(true);

    const fxLossRes = await fetch(`${baseUrl}/treasury/fx/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "PAYABLE",
        partyName: "European Crane Parts GmbH",
        currencyCode: "EUR",
        foreignAmount: 5000,
        bookingRate: 4.0,
        settlementRate: 4.1,
      }),
    });
    expect(fxLossRes.status).toBe(201);
    const fxLoss = await fxLossRes.json();
    expect(fxLoss.fxSettlement.fxGainLossSar).toBe(-500);
    expect(fxLoss.journalEntry.lines.some((l: any) => l.account.code === "6090" && l.debit === 500)).toBe(true);
  });

  it("2. Enforces Accounting Period Locking (HTTP 423), computes live GL Budget vs. Actual variance, runs SOCPA Fiscal Year-End Closing into Retained Earnings (3010), and posts Advance/IPC/Retention Sub-Ledger GL", async () => {
    // A. Create clean isolated Fiscal Year
    const fyRes = await fetch(`${baseUrl}/treasury/fiscal-years`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ year: testFyYear }),
    });
    expect(fyRes.status).toBe(201);
    const fy = await fyRes.json();
    expect(fy.periods).toHaveLength(12);

    // B. Lock Period 1 (January) and verify manual JV dated in Jan is BLOCKED with 423 ACCOUNTING_PERIOD_LOCKED
    const janPeriod = fy.periods.find((p: any) => p.periodNumber === 1);
    const lockRes = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/lock`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ isLocked: true }),
    });
    expect(lockRes.status).toBe(200);

    const accNonCtrl = await prisma.account.findUnique({ where: { code: "1100" } })
      || await prisma.account.create({
        data: { code: `1199-${suffix.slice(-3)}`, name: "Accrued Revenue / Clearing", nameAr: "إيرادات مستحقة", type: "ASSET", category: "CURRENT_ASSET", isControl: false, isActive: true },
      });
    const acc4010 = await prisma.account.findUnique({ where: { code: "4010" } });
    const acc5010 = await prisma.account.findUnique({ where: { code: "5010" } });
    expect(accNonCtrl && acc4010 && acc5010).toBeTruthy();

    const blockedJvRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${testFyYear}-01-15`,
        description: "Attempt posting into locked January period",
        lines: [
          { accountId: accNonCtrl.id, debit: 5000, credit: 0 },
          { accountId: acc4010!.id, debit: 0, credit: 5000 },
        ],
      }),
    });
    expect(blockedJvRes.status).toBe(423);
    const blockedBody = await blockedJvRes.json();
    expect(blockedBody.code).toBe("ACCOUNTING_PERIOD_LOCKED");

    // C. Post Revenue (50,000) & Expense (20,000) into open Period 2 (Feb) -> Net Income = 30,000
    const revJvRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${testFyYear}-02-10`,
        description: `FY-${testFyYear} Revenue`,
        lines: [
          { accountId: accNonCtrl.id, debit: 50000, credit: 0 },
          { accountId: acc4010!.id, debit: 0, credit: 50000 },
        ],
      }),
    });
    expect(revJvRes.status).toBe(201);

    const expJvRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${testFyYear}-02-20`,
        description: `FY-${testFyYear} Direct Cost`,
        lines: [
          { accountId: acc5010!.id, debit: 20000, credit: 0 },
          { accountId: accNonCtrl.id, debit: 0, credit: 20000 },
        ],
      }),
    });
    expect(expJvRes.status).toBe(201);

    // D. Set GL Budgets & Verify Live Budget vs. Actual Variance Report
    await fetch(`${baseUrl}/treasury/budgets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ fiscalYearId: fy.id, accountId: acc4010!.id, annualAmount: 100000 }),
    });
    await fetch(`${baseUrl}/treasury/budgets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ fiscalYearId: fy.id, accountId: acc5010!.id, annualAmount: 15000 }),
    });

    const varRes = await fetch(`${baseUrl}/treasury/budgets/variance?fiscalYearId=${fy.id}`, {
      headers: { Authorization: adminAuth },
    });
    expect(varRes.status).toBe(200);
    const varData = await varRes.json();
    const revRow = varData.rows.find((r: any) => r.accountCode === "4010");
    const expRow = varData.rows.find((r: any) => r.accountCode === "5010");
    expect(revRow.actual).toBe(50000);
    expect(expRow.actual).toBe(20000);
    expect(expRow.status).toBe("OVER_BUDGET");

    // E. Run SOCPA Year-End Fiscal Closing (2-step Admin request + MD second-approver close) -> transfers Net Income 30,000 into 3020 Retained Earnings & locks all 12 periods
    const mdApprover = await prisma.user.create({
      data: { email: `md-w5-${suffix}@test.local`, name: "MD Approver W5", passwordHash: "hash", role: "MD" },
    });
    const mdAuth = `Bearer ${jwt.sign({ id: mdApprover.id, email: mdApprover.email, name: mdApprover.name, role: "MD" }, secret, { expiresIn: "1h" })}`;
    const closeReqRes = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "SOCPA fiscal year-end closing prepared" }),
    });
    expect(closeReqRes.status).toBe(200);
    const closeRes = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ reason: "MD fiscal year close sign-off" }),
    });
    expect(closeRes.status).toBe(200);
    const closed = await closeRes.json();
    expect(closed.fiscalYear.status).toBe("CLOSED");
    expect(closed.summary.totalRevenue).toBe(50000);
    expect(closed.summary.totalExpense).toBe(20000);
    expect(closed.summary.netIncome).toBe(30000);
    expect(closed.closingJournalEntry.lines.some((l: any) => l.account.code === "3020" && l.credit === 30000)).toBe(true);
    expect(closed.fiscalYear.periods.every((p: any) => p.isLocked === true)).toBe(true);

    // Subsequent posting into any month of closed FY must be blocked with 423
    const postClosedRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${testFyYear}-06-15`,
        description: "Attempt post into closed FY",
        lines: [
          { accountId: accNonCtrl.id, debit: 1000, credit: 0 },
          { accountId: acc4010!.id, debit: 0, credit: 1000 },
        ],
      }),
    });
    expect(postClosedRes.status).toBe(423);

    // F. Tax Codes + Contract Advance Payment, IPC Progress Billing with 10% Retention & Retention Release
    const taxRes = await fetch(`${baseUrl}/treasury/tax-codes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ code: `WHT5-${suffix}`, name: "WHT 5% Tech", taxType: "WHT", rate: 0.05, glAccountCode: "2050" }),
    });
    expect(taxRes.status).toBe(201);

    const anyContract = await prisma.contract.findFirstOrThrow();
    const contractId = anyContract.id;
    const activeBank = await prisma.bankAccount.findFirstOrThrow({
      where: { isActive: true },
      include: { glAccount: true },
    });
    const approverUser = await prisma.user.create({
      data: {
        email: `w5-approver-${suffix}@test.invalid`,
        name: "Wave5 Finance Approver",
        role: "Finance Manager",
        passwordHash: "fixture",
        isActive: true,
      },
    });
    const approverAuth = `Bearer ${jwt.sign(
      { id: approverUser.id, email: approverUser.email, name: approverUser.name, role: approverUser.role },
      secret,
      { expiresIn: "1h" }
    )}`;

    const advRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: adminAuth,
        "Idempotency-Key": `w5-adv-${suffix}`,
      },
      body: JSON.stringify({ contractId, entryType: "ADVANCE_PAYMENT", bankAccountId: activeBank.id, amount: 100000 }),
    });
    expect(advRes.status).toBe(201);
    const advCreated = await advRes.json();
    expect(advCreated.record.status).toBe("PENDING_APPROVAL");
    expect(advCreated.journalEntry).toBeNull();

    const advApproveRes = await fetch(`${baseUrl}/treasury/contract-billing/${advCreated.record.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: approverAuth },
      body: JSON.stringify({ note: "Wave 5 second-person advance approval" }),
    });
    expect(advApproveRes.status).toBe(200);
    const adv = await advApproveRes.json();
    expect(adv.journalEntry.lines.some((l: any) => l.account.code === activeBank.glAccount.code && l.debit === 115000)).toBe(true);
    expect(adv.journalEntry.lines.some((l: any) => l.account.code === "2150" && l.credit === 100000)).toBe(true);
    expect(adv.journalEntry.lines.some((l: any) => l.account.code === "2050" && l.credit === 15000)).toBe(true);

    // Direct IPC_PROGRESS on project-linked contract is blocked with 409 USE_PROJECT_CLAIMS
    const blockedIpcRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ contractId, entryType: "IPC_PROGRESS", amount: 200000, retentionPct: 10, progressPct: 40 }),
    });
    expect(blockedIpcRes.status).toBe(409);

    // Projectless standalone contract allows Admin legacy path with explicit legacyReason
    const standaloneContract = await prisma.contract.create({
      data: {
        code: `W5-STANDALONE-${suffix}`,
        title: "Wave5 Standalone Contract",
        clientId: anyContract.clientId,
        value: 500000,
        status: "ACTIVE",
      },
    });
    const legacyReason = "Wave5 standalone projectless contract billing verification";

    const ipcRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        contractId: standaloneContract.id,
        entryType: "IPC_PROGRESS",
        amount: 200000,
        retentionPct: 10,
        progressPct: 40,
        legacyReason,
      }),
    });
    expect(ipcRes.status).toBe(201);
    const ipc = await ipcRes.json();
    expect(ipc.record.retentionHeld).toBe(20000);
    expect(ipc.journalEntry.lines.some((l: any) => l.account.code === "1200" && l.debit === 210000)).toBe(true);
    expect(ipc.journalEntry.lines.some((l: any) => l.account.code === "1260" && l.debit === 20000)).toBe(true);
    expect(ipc.journalEntry.lines.some((l: any) => l.account.code === "4010" && l.credit === 200000)).toBe(true);
    expect(ipc.journalEntry.lines.some((l: any) => l.account.code === "2050" && l.credit === 30000)).toBe(true);

    const retRelRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        contractId: standaloneContract.id,
        entryType: "RETENTION_RELEASE",
        amount: 20000,
        legacyReason,
      }),
    });
    expect(retRelRes.status).toBe(201);
    const retRel = await retRelRes.json();
    expect(retRel.journalEntry.lines.some((l: any) => l.account.code === "1010" && l.debit === 20000)).toBe(true);
    expect(retRel.journalEntry.lines.some((l: any) => l.account.code === "1260" && l.credit === 20000)).toBe(true);
  });
});
