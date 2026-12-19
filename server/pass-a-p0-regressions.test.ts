import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("pass-a-p0-regressions");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import hrPortalRouter from "./routes/hr-portal";
import adminRouter from "./routes/admin";
import financeRouter from "./routes/finance";
import treasuryRouter from "./routes/treasury";
import payrollRouter from "./routes/payroll";
import procurementRouter from "./routes/procurement";
import apiRouter from "./routes/api/index";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { zatcaProvider } from "./lib/zatcaProvider";

describe("Pass A — P0 Critical Security, GL Accuracy, ZATCA B2C, 3-Way Match & Payroll Rejection Regressions", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `PA-${Date.now().toString().slice(-6)}`;

  let adminAuth = "";
  let hrAuth = "";
  let viewerAuth = "";

  beforeAll(async () => {
    await seedPayrollPolicyFixtures(prisma);
    await seedOwnedWorkflowFixtures(prisma, "pass-a-p0-regressions", "COMPANY_EMPLOYEE");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    const hrUser = await prisma.user.findFirstOrThrow({ where: { role: "HR / Payroll" } });
    const viewerUser = await prisma.user.findFirstOrThrow({ where: { role: "Viewer" } });

    adminAuth = `Bearer ${jwt.sign({ id: adminUser!.id, email: adminUser!.email, name: adminUser!.name, role: "Admin" }, secret, { expiresIn: "1h" })}`;
    hrAuth = `Bearer ${jwt.sign({ id: hrUser!.id, email: hrUser!.email, name: hrUser!.name, role: "HR / Payroll" }, secret, { expiresIn: "1h" })}`;
    viewerAuth = `Bearer ${jwt.sign({ id: viewerUser!.id, email: viewerUser!.email, name: viewerUser!.name, role: "Viewer" }, secret, { expiresIn: "1h" })}`;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/admin", adminRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/treasury", treasuryRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api", apiRouter);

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

  it("P0-1, P0-2, P0-3: Blocks HR privilege escalation, invalid SiteSupervisor role, Viewer cross-worker PII/leave IDOR, and unsafe simulate-pipeline delete", async () => {
    const anyWorker = await prisma.worker.findFirst({ where: { userId: null } });
    expect(anyWorker).toBeTruthy();

    // P0-1a: HR / Payroll cannot provision System Admin (privilege escalation blocked)
    const escRes = await fetch(`${baseUrl}/hr/portal/provision-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: hrAuth },
      body: JSON.stringify({ workerId: anyWorker!.id, email: `esc.${suffix.toLowerCase()}@gcm.sa`, portalRole: "System Admin" }),
    });
    expect(escRes.status).toBe(403);

    // P0-1b: Invalid role name "SiteSupervisor" rejected with 400
    const badRoleRes = await fetch(`${baseUrl}/hr/portal/provision-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ workerId: anyWorker!.id, email: `bad.${suffix.toLowerCase()}@gcm.sa`, portalRole: "SiteSupervisor" }),
    });
    expect(badRoleRes.status).toBe(400);

    // P0-2a: Viewer cannot inspect another employee's dossier via ?workerId=...
    const piiRes = await fetch(`${baseUrl}/hr/portal/me?workerId=${anyWorker!.id}`, {
      headers: { Authorization: viewerAuth },
    });
    expect(piiRes.status).toBe(403);

    // P0-2b: Viewer cannot submit a leave request for another employee (IDOR)
    const idorLeaveRes = await fetch(`${baseUrl}/hr/leaves`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: viewerAuth },
      body: JSON.stringify({ workerId: anyWorker!.id, leaveType: "ANNUAL", startDate: "2026-12-10", endDate: "2026-12-12" }),
    });
    expect(idorLeaveRes.status).toBe(403);

    // P0-3: Unsafe substring runId like "2026" is rejected with 400 INVALID_SIMULATION_RUN_ID
    const unsafeDelRes = await fetch(`${baseUrl}/admin/simulate-pipeline/2026`, {
      method: "DELETE",
      headers: { Authorization: adminAuth },
    });
    expect(unsafeDelRes.status).toBe(400);
    const unsafeDelBody = await unsafeDelRes.json();
    expect(unsafeDelBody.code).toBe("INVALID_SIMULATION_RUN_ID");
  });

  it("P0-4 & P0-6: JV Reversal nets to exact 0.00 in P&L/Trial Balance (no double reversal) AND Fiscal Closing preserves historical P&L while crediting 3020 Retained Earnings", async () => {
    const acc1500 = await prisma.account.findUnique({ where: { code: "1500" } });
    const acc4010 = await prisma.account.findUnique({ where: { code: "4010" } });
    const acc5010 = await prisma.account.findUnique({ where: { code: "5010" } });
    const isoYear = 2075 + (Date.now() % 15);

    // Create isolated FY
    const fyRes = await fetch(`${baseUrl}/treasury/fiscal-years`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ year: isoYear }),
    });
    expect(fyRes.status).toBe(201);
    const fy = await fyRes.json();

    // Post SAR 10,000 revenue in isoYear, then REVERSE it -> net revenue for isoYear MUST be 0.00 (not -10,000!)
    const jv1Res = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${isoYear}-03-10`,
        description: `Reversible revenue ${suffix}`,
        lines: [
          { accountId: acc1500!.id, debit: 10000, credit: 0 },
          { accountId: acc4010!.id, debit: 0, credit: 10000 },
        ],
      }),
    });
    expect(jv1Res.status).toBe(201);
    const jv1 = await jv1Res.json();

    const revRes = await fetch(`${baseUrl}/finance/journal-entries/${jv1.id}/reverse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Entered in error" }),
    });
    expect(revRes.status).toBe(201);

    // Move reversal entry date into isoYear so both original and contra sit inside isoYear window
    const revData = await revRes.json();
    await prisma.journalEntry.update({ where: { id: revData.reversalEntry.id }, data: { entryDate: new Date(`${isoYear}-03-11T12:00:00Z`) } });

    const plAfterRevRes = await fetch(`${baseUrl}/finance/statements/profit-loss?startDate=${isoYear}-01-01&endDate=${isoYear}-12-31`, {
      headers: { Authorization: adminAuth },
    });
    expect(plAfterRevRes.status).toBe(200);
    const plAfterRev = await plAfterRevRes.json();
    expect(plAfterRev.summary.totalRevenue).toBe(0);

    // Post real revenue 40,000 and COGS 15,000 -> Net Income 25,000, then Close FY
    await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${isoYear}-05-10`,
        description: `Real revenue ${suffix}`,
        lines: [
          { accountId: acc1500!.id, debit: 40000, credit: 0 },
          { accountId: acc4010!.id, debit: 0, credit: 40000 },
        ],
      }),
    });
    await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entryDate: `${isoYear}-05-15`,
        description: `Real COGS ${suffix}`,
        lines: [
          { accountId: acc5010!.id, debit: 15000, credit: 0 },
          { accountId: acc1500!.id, debit: 0, credit: 15000 },
        ],
      }),
    });

    const md = await prisma.user.create({ data: { name: "Reviewer", email: `md-${suffix}@fixture.invalid`, role: "MD / Executive Director", passwordHash: "fixture" } });
    const reviewerAuth = `Bearer ${jwt.sign({ id: md.id, email: md.email, name: md.name, role: md.role }, secret, { expiresIn: "1h" })}`;
    const requestClose = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close-request`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({reason:"Year end audit completed"})
    });
    expect(requestClose.status).toBe(200);
    const closeRes = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: reviewerAuth },
      body: JSON.stringify({reason:"Reviewed closing entries"})
    });
    expect(closeRes.status).toBe(200);
    const closed = await closeRes.json();
    expect(closed.closingJournalEntry.lines.some((l: any) => l.account.code === "3020" && l.credit === 25000)).toBe(true);

    // Historical P&L for closed isoYear MUST still report Revenue 40,000 / COGS 15,000 / Net Income 25,000 (not wiped to 0!)
    const plClosedRes = await fetch(`${baseUrl}/finance/statements/profit-loss?startDate=${isoYear}-01-01&endDate=${isoYear}-12-31`, {
      headers: { Authorization: adminAuth },
    });
    const plClosed = await plClosedRes.json();
    expect(plClosed.summary.totalRevenue).toBe(40000);
    expect(plClosed.summary.totalCogs).toBe(15000);
    expect(plClosed.summary.netIncome).toBe(25000);
  });

  it("P0-5: 3-Way Match clears GRN accrual 2020 (no double liability) AND retains PAID bills in cumulative history to block duplicate billing", async () => {
    // Create PO -> Accept GRN (posts Dr 1300 / Cr 2020) -> Submit 3-Way Match Bill -> Pay Bill -> Reject 2nd Duplicate Bill
    await prisma.warehouse.create({data:{code:`P0-WH-${suffix}`,name:"Receipt fixture warehouse",isDefault:true}});
    await prisma.material.create({data:{code:`P0-PIPE-${suffix}`,name:`Steel Pipe ${suffix}`,unit:"PCS",quantity:0,unitCost:100}});
    const poRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        supplierName: `Supplier ${suffix}`,
        items: [{ description: `Steel Pipe ${suffix}`, quantity: 10, unitPrice: 100 }],
      }),
    });
    expect([200, 201]).toContain(poRes.status);
    const po = await poRes.json();
    const poItem = await prisma.poItem.findFirst({ where: { poId: po.id } });
    expect(poItem).toBeTruthy();

    // Advance PO to ORDERED before accepting GRN
    const ordRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "ORDERED" }),
    });
    expect(ordRes.status).toBe(200);

    const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        notes: "Full receipt",
        items: [{ itemId: poItem!.id, receivedQuantity: 10 }],
      }),
    });
    expect([200, 201]).toContain(grnRes.status);

    // Submit 1st Vendor Bill for all 10 units @ SAR 100
    const vb1Res = await fetch(`${baseUrl}/procurement/vendor-bills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        poId: po.id,
        vendorBillNo: `SUP-INV-1-${suffix}`,
        supplierName: `Supplier ${suffix}`,
        billItems: [{ poItemId: poItem!.id, quantityBilled: 10, unitPrice: 100 }],
      }),
    });
    expect(vb1Res.status).toBe(201);
    const vb1Payload = await vb1Res.json();
    const vb1 = vb1Payload.vendorBill;
    expect(vb1.status).toBe("APPROVED");

    // Verify Vendor Bill JV cleared account 2020 (NOT double-expensed to 5010!)
    const vbJv = await prisma.journalEntry.findFirst({
      where: { referenceType: "VENDOR_BILL", referenceId: vb1.id },
      include: { lines: { include: { account: true } } },
    });
    expect(vbJv?.lines.some((l) => l.account.code === "2020" && l.debit === 1000)).toBe(true);
    expect(vbJv?.lines.some((l) => l.account.code === "1050" && l.debit === 150)).toBe(true);
    expect(vbJv?.lines.some((l) => l.account.code === "2010" && l.credit === 1150)).toBe(true);

    // Pay the 1st Vendor Bill (status -> PAID)
    const payBillRes = await fetch(`${baseUrl}/procurement/vendor-bills/${vb1.id}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ paymentMethod: "BANK_TRANSFER", reference: `WIRE-${suffix}` }),
    });
    expect(payBillRes.status).toBe(200);

    // Attempt 2nd Vendor Bill with different bill number for the same already-paid 10 units -> MUST NOT AUTO-APPROVE!
    const vb2Res = await fetch(`${baseUrl}/procurement/vendor-bills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        poId: po.id,
        vendorBillNo: `SUP-INV-2-${suffix}`,
        supplierName: `Supplier ${suffix}`,
        billItems: [{ poItemId: poItem!.id, quantityBilled: 10, unitPrice: 100 }],
      }),
    });
    const vb2Payload = await vb2Res.json();
    expect(vb2Payload.vendorBill?.status).not.toBe("APPROVED");
  });

  it("P0-7: ZATCA B2C Reporting emits Type 381 Credit Note metadata + canonical hash, and VAT Return subtracts Credit Notes", async () => {
    const zRes = await zatcaProvider.submitInvoiceForReporting({
      id: `b2c-cn-${suffix}`,
      code: `CN-POS-${suffix}`,
      icv: 42,
      invoiceTypeCode: "381",
      invoiceSubtype: "0200000",
      billingReferenceId: `INV-POS-${suffix}`,
      adjustmentReason: "Customer Return",
      clientId: "walkin",
      amount: 100,
      vatAmount: 15,
      sellerName: "GCM Smart ERP",
      vatRegistrationNumber: "310123456700003",
      clientName: "Walk-In Customer",
      strictValidation: false,
    });
    expect(zRes.status).toBe("REPORTED");
    expect(zRes.clearedInvoiceXml).toContain('<cbc:InvoiceTypeCode name="0200000">381</cbc:InvoiceTypeCode>');
    expect(zRes.clearedInvoiceXml).toContain(`INV-POS-${suffix}`);
    expect(zRes.clearedInvoiceXml).toContain("Customer Return");
    expect(zRes.clearedInvoiceXml).toContain("<cbc:UUID>42</cbc:UUID>");

    // Verify VAT Return subtracts Type 381 Credit Notes (isolated date window)
    const client = await prisma.client.findFirst();
    const vatDay = `2096-06-${String(10 + (Date.now() % 18)).padStart(2, "0")}`;
    await prisma.financeInvoice.deleteMany({
      where: { createdAt: { gte: new Date(`${vatDay}T00:00:00Z`), lte: new Date(`${vatDay}T23:59:59Z`) } },
    });
    const futureDate = new Date(`${vatDay}T12:00:00Z`);
    await prisma.financeInvoice.create({
      data: {
        code: `INV-VAT-${suffix}`,
        clientId: client!.id,
        amount: 1000,
        vatAmount: 150,
        grossAmount: 1150,
        invoiceTypeCode: "388",
        isIssued: true,
        status: "UNPAID",
        createdAt: futureDate,
      },
    });
    await prisma.financeInvoice.create({
      data: {
        code: `CN-VAT-${suffix}`,
        clientId: client!.id,
        amount: 400,
        vatAmount: 60,
        grossAmount: 460,
        invoiceTypeCode: "381",
        isIssued: true,
        status: "ISSUED",
        createdAt: futureDate,
      },
    });

    const vatRes = await fetch(`${baseUrl}/finance/statements/vat-return?startDate=${vatDay}&endDate=${vatDay}`, {
      headers: { Authorization: adminAuth },
    });
    expect(vatRes.status).toBe(200);
    const vat = await vatRes.json();
    expect(vat.vat.standardRatedSales).toBe(600); // 1000 - 400
    expect(vat.vat.outputVat).toBe(90); // 150 - 60
  });

  it("P0-8: Rejecting a compiled Payroll Batch rolls back WorkerLoan balances, PayrollAdjustments, and clears PayrollReadyRecord.payroll_batch_id for recompilation", async () => {
    const worker = await prisma.worker.create({
      data: {
        ...gosiFixture(),
        code: `WRK-REJ-${suffix}`,
        first_name: "Faisal",
        last_name: `Rollback ${suffix}`,
        full_name: `Faisal Rollback ${suffix}`,
        trade: "Technician",
        nationality: "Pakistan",
        hourly_rate: 40,
        base_salary: 6400,
        housing_allowance: 1000,
        status: "ACTIVE",
      },
    });

    const loan = await prisma.workerLoan.create({
      data: {
        code: `LN-REJ-${suffix}`,
        workerId: worker.id,
        loanType: "ADVANCE",
        principalAmount: 1000,
        monthlyInstallment: 500,
        recoveredAmount: 0,
        remainingBalance: 1000,
        status: "ACTIVE",
      },
    });

    const adj = await prisma.payrollAdjustment.create({
      data: {
        code: `ADJ-REJ-${suffix}`,
        workerId: worker.id,
        adjustmentType: "PENALTY",
        amount: 200,
        reason: "Late attendance",
        status: "PENDING",
      },
    });

    const reqRec = await prisma.manpowerRequirement.findFirst();
    const ts = await prisma.groupTimesheet.create({
      data: {
        code: `GTS-REJ-${suffix}`,
        manpower_requirement_id: reqRec!.id,
        client_id: reqRec!.client_id,
        contract_id: reqRec!.contract_id,
        period_start: new Date("2026-11-01"),
        period_end: new Date("2026-11-30"),
        worker_count: 1,
        total_regular_hours: 160,
        total_approved_regular_hours: 160,
        status: "APPROVED",
        workers: {
          create: [{ worker_id: worker.id, regular_hours: 160, approved_regular_hours: 160, overtime_hours: 0, approved_overtime_hours: 0 }],
        },
      },
    });
    const prr = await prisma.payrollReadyRecord.create({
      data: {
        code: `PRR-REJ-${suffix}`,
        worker_id: worker.id,
        group_timesheet_id: ts.id,
        status: "PENDING",
        processing_status: "PENDING",
      },
    });

    // 1. Compile batch -> decrements loan to 500, marks adjustment APPLIED, binds PRR.payroll_batch_id
    const comp1 = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `Reject Test ${suffix}`, timesheetIds: [ts.id] }),
    });
    expect(comp1.status).toBe(200);
    const batch1 = await comp1.json();

    const loanAfterCompile = await prisma.workerLoan.findUnique({ where: { id: loan.id } });
    expect(loanAfterCompile?.remainingBalance).toBe(500);

    // 2. Reject batch -> MUST restore loan to 1000, adjustment to PENDING, PRR.payroll_batch_id to null!
    const rejRes = await fetch(`${baseUrl}/payroll/batches/${batch1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "REJECTED" }),
    });
    expect(rejRes.status).toBe(200);

    const loanAfterRej = await prisma.workerLoan.findUnique({ where: { id: loan.id } });
    const adjAfterRej = await prisma.payrollAdjustment.findUnique({ where: { id: adj.id } });
    const prrAfterRej = await prisma.payrollReadyRecord.findUnique({ where: { id: prr.id } });

    expect(loanAfterRej?.remainingBalance).toBe(1000);
    expect(loanAfterRej?.recoveredAmount).toBe(0);
    expect(adjAfterRej?.status).toBe("PENDING");
    expect(adjAfterRej?.payrollBatchId).toBeNull();
    expect(prrAfterRej?.payroll_batch_id).toBeNull();

    // 3. Recompiling the same timesheet MUST now succeed cleanly!
    const comp2 = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `Recompile Test ${suffix}`, timesheetIds: [ts.id] }),
    });
    expect(comp2.status).toBe(200);
  });
});
