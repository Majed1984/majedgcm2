import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group2-finance-controls");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import financeRouter from "./routes/finance";
import treasuryRouter from "./routes/treasury";
import posRouter from "./routes/pos";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { ZatcaQrTlvService, decodeZatcaPhase2Tlv } from "./modules/zatca/zatca-qr-tlv.service";

describe("Group 2 Regression Suite — Finance Controls (2a–2h)", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

  let adminUser: any;
  let mdUser: any;
  let fmUser: any;
  let collectorUser: any;

  let adminAuth = "";
  let mdAuth = "";
  let fmAuth = "";
  let collectorAuth = "";

  const suffix = `G2-${Date.now().toString().slice(-6)}`;

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group2-finance-controls");
    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    fmUser = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    mdUser = await prisma.user.create({
      data: {
        email: `md-${suffix}@test.local`,
        name: "Managing Director G2",
        passwordHash: "hash",
        role: "MD",
      },
    });
    collectorUser = await prisma.user.create({
      data: {
        email: `collector-${suffix}@test.local`,
        name: "Field Collector G2",
        passwordHash: "hash",
        role: "Collector",
      },
    });

    const sign = (u: any) =>
      `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    adminAuth = sign(adminUser);
    mdAuth = sign(mdUser);
    fmAuth = sign(fmUser);
    collectorAuth = sign(collectorUser);

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/finance", financeRouter);
    app.use("/api/treasury", treasuryRouter);
    app.use("/api/pos", posRouter);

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

  it("2a. Period unlock and fiscal-year close require Admin/MD role, reason, independent second approver, and audit both steps", async () => {
    const testYear = 2045 + (Date.now() % 30);
    const fyRes = await fetch(`${baseUrl}/treasury/fiscal-years`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ year: testYear }),
    });
    expect(fyRes.status).toBe(201);
    const fy = await fyRes.json();
    const janPeriod = fy.periods.find((p: any) => p.periodNumber === 1);

    // Lock period first
    const lockRes = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/lock`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ isLocked: true }),
    });
    expect(lockRes.status).toBe(200);

    // Finance Manager (has finance:approve, NOT Admin/MD) cannot request or approve unlock
    const fmReqRes = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/unlock-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reason: "FM trying to unlock" }),
    });
    expect(fmReqRes.status).toBe(403);
    expect((await fmReqRes.json()).code).toBe("ADMIN_OR_MD_REQUIRED");

    // Admin request without reason -> 400
    const noReasonReq = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/unlock-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "  " }),
    });
    expect(noReasonReq.status).toBe(400);
    expect((await noReasonReq.json()).code).toBe("REASON_REQUIRED");

    // Admin requests unlock with reason -> 200
    const reqUnlock = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/unlock-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Late VAT credit adjustment approved by auditors" }),
    });
    expect(reqUnlock.status).toBe(200);

    // Same Admin tries to approve unlock -> 403 SoD
    const sameActorUnlock = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/lock`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ isLocked: false, reason: "Self-approve attempt" }),
    });
    expect(sameActorUnlock.status).toBe(403);
    expect((await sameActorUnlock.json()).code).toBe("PERIOD_UNLOCK_SECOND_APPROVER_REQUIRED");

    // Different MD approves unlock -> 200
    const mdApproveUnlock = await fetch(`${baseUrl}/treasury/periods/${janPeriod.id}/lock`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ isLocked: false, reason: "MD second-approver sign-off" }),
    });
    expect(mdApproveUnlock.status).toBe(200);
    expect((await mdApproveUnlock.json()).isLocked).toBe(false);

    // Verify both unlock request & approval audited
    const periodAudits = await prisma.auditLog.findMany({
      where: { entity: "AccountingPeriod", entityId: janPeriod.id },
    });
    expect(periodAudits.some((a) => /Requested unlock/i.test(a.details || ""))).toBe(true);
    expect(periodAudits.some((a) => /Approved unlock/i.test(a.details || ""))).toBe(true);

    // Fiscal year close: FM blocked -> 403
    const fmCloseReq = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reason: "FM close attempt" }),
    });
    expect(fmCloseReq.status).toBe(403);
    expect((await fmCloseReq.json()).code).toBe("ADMIN_OR_MD_REQUIRED");

    // Admin requests FY close -> 200
    const adminCloseReq = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close-request`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "SOCPA annual audit complete" }),
    });
    expect(adminCloseReq.status).toBe(200);

    // Same Admin tries to finalize close -> 403 SoD
    const sameClose = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Self close" }),
    });
    expect(sameClose.status).toBe(403);
    expect((await sameClose.json()).code).toBe("FISCAL_CLOSE_SECOND_APPROVER_REQUIRED");

    // MD approves FY close -> 200
    const mdClose = await fetch(`${baseUrl}/treasury/fiscal-years/${fy.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ reason: "MD final close authorization" }),
    });
    expect(mdClose.status).toBe(200);
    expect((await mdClose.json()).fiscalYear.status).toBe("CLOSED");

    const fyAudits = await prisma.auditLog.findMany({
      where: { entity: "FiscalYear", entityId: fy.id },
    });
    expect(fyAudits.some((a) => /Requested close/i.test(a.details || ""))).toBe(true);
    expect(fyAudits.some((a) => /Closed Fiscal Year|CLOSE/i.test(a.details || "") || a.action === "CLOSE")).toBe(true);
  });

  it("2b. Manual journals reject control accounts (1010, 1200, 2010, 2050, 1300, isControl=true) and block spoofed reserved referenceTypes", async () => {
    const acc4010 = await prisma.account.findUniqueOrThrow({ where: { code: "4010" } });
    const acc5010 = await prisma.account.findUniqueOrThrow({ where: { code: "5010" } });
    const acc6050 = await prisma.account.findUniqueOrThrow({ where: { code: "6050" } });

    // Custom account flagged isControl = true
    const customControl = await prisma.account.create({
      data: {
        code: `1999-${suffix.slice(-3)}`,
        name: "Custom Control Subledger",
        nameAr: "حساب رقابي مخصص",
        category: "CURRENT_ASSET",
        type: "ASSET",
        isControl: true,
        isActive: true,
      },
    });

    await prisma.account.upsert({where:{code:"1025"},update:{},create:{code:"1025",name:"Card clearing",nameAr:"تسوية",type:"ASSET",category:"CURRENT_ASSET"}});
    for (const referenceType of ["MANUAL","ADJUSTMENT"]) for (const controlCode of ["1010","1025", "1200", "2010", "2050", "1300", customControl.code]) {
      const ctrlAcc = await prisma.account.findUniqueOrThrow({ where: { code: controlCode } });
      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          referenceType,
          description: `Illegal manual posting to ${controlCode}`,
          lines: [
            { accountId: ctrlAcc.id, debit: 500, credit: 0 },
            { accountId: acc4010.id, debit: 0, credit: 500 },
          ],
        }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("CONTROL_ACCOUNT_MANUAL_POSTING_BLOCKED");
    }

    // Reserved reference types must be blocked from manual spoofing
    for (const reserved of ["UNKNOWN_MANUAL_TYPE","POS_REFUND","PDC_CLEAR","SETTLEMENT",
      "CUSTOMER_REFUND",
      "POS_SALE",
      "PDC_CLEAR",
      "PDC_RECEIPT",
      "REVERSAL",
      "INVOICE",
      "PAYMENT",
      "GRN",
      "FISCAL_CLOSE",
    ]) {
      const res = await fetch(`${baseUrl}/finance/journal-entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          referenceType: reserved,
          description: `Spoof ${reserved}`,
          lines: [
            { accountId: acc5010.id, debit: 100, credit: 0 },
            { accountId: acc6050.id, debit: 0, credit: 100 },
          ],
        }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("RESERVED_REFERENCE_TYPE");
    }

    // Valid manual reclassification between non-control accounts succeeds
    const okRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        referenceType: "MANUAL",
        description: "Valid expense reclassification",
        lines: [
          { accountId: acc5010.id, debit: 250, credit: 0 },
          { accountId: acc6050.id, debit: 0, credit: 250 },
        ],
      }),
    });
    expect(okRes.status).toBe(201);
  });

  it.each(["partial","credit","matched","legacy","unlinked"])("uses only the recorded posting for %s void",async scenario=>{
    const client = await prisma.client.findFirstOrThrow();
    const bank = await prisma.bankAccount.create({data:{code:"B-"+scenario+suffix,bankName:"Test",accountNumber:scenario+suffix,accountName:"SAR",glAccountId:(await prisma.account.findUniqueOrThrow({where:{code:"1010"}})).id}});
    const data={clientId:client.id,amount:500,vatAmount:0,grossAmount:500,isIssued:true,status:"UNPAID",createdAt:new Date(Date.now()-86400000)};
    const inv=await prisma.financeInvoice.create({data:{...data,code:scenario+suffix}});
    const post=await fetch(baseUrl+"/finance/invoices/"+inv.id+"/payments",{method:"POST",
      headers:{"Content-Type":"application/json",Authorization:adminAuth,"Idempotency-Key":inv.id},
      body:JSON.stringify({amount:200,method:"Bank Transfer",bankAccountId:bank.id,paymentDate:new Date().toISOString().slice(0,10)})});
    expect(post.status,await post.clone().text()).toBe(200);
    const pay=await post.json();
    expect(pay.journalEntryId).toBe(pay.journalEntry.id);
    if(scenario==="credit") await prisma.financeInvoice.create({data:{...data,code:"CN-"+suffix,invoiceTypeCode:"381",amount:100,grossAmount:100,originalInvoiceId:inv.id}});
    if(scenario==="matched") await prisma.bankReconciliation.create({data:{bankAccountId:bank.id,code:"REC-"+suffix,statementDate:new Date(),statementBalance:200,bookBalance:200,lines:{create:{transactionDate:new Date(),description:"Receipt",amount:200,isMatched:true,journalEntryId:pay.journalEntryId}}}});
    if(["legacy","unlinked"].includes(scenario)) await prisma.payment.update({where:{id:pay.id},data:{journalEntryId:null}});
    if(scenario==="legacy") await prisma.journalEntry.update({where:{id:pay.journalEntryId},data:{referenceId:null}});
    const result=await fetch(baseUrl+"/finance/payments/"+pay.id+"/void",{method:"POST",headers:{"Content-Type":"application/json",Authorization:fmAuth},body:JSON.stringify({reason:"Bank correction"})});
    const blocked=["matched","legacy","unlinked"].includes(scenario);
    expect(result.status).toBe(blocked?409:200);
    if(!blocked) expect((await result.json()).restoredBalanceDue).toBe(scenario==="credit"?400:500);
    expect((await prisma.payment.findUniqueOrThrow({where:{id:pay.id}})).status).toBe(blocked?"POSTED":"VOIDED");
  });

  it("2c. Payment void/reversal reverses JV, restores invoice status & bank balance, enforces different approver, and audits", async () => {
    const client = await prisma.client.findFirstOrThrow();
    const bankRes = await fetch(`${baseUrl}/treasury/banks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        bankName: "Alinma Bank",
        accountName: `Void Test Bank ${suffix}`,
        accountNumber: `551122${suffix.slice(-4)}`,
        currency: "SAR",
        openingBalance: 50000,
      }),
    });
    expect(bankRes.status).toBe(201);
    const bank = await bankRes.json();

    const yesterday = new Date(Date.now() - 86400_000);
    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-VOID-${suffix}`,
        clientId: client.id,
        amount: 5000,
        vatAmount: 0,
        grossAmount: 5000,
        createdAt: yesterday,
        isIssued: true,
        status: "UNPAID",
      },
    });

    // Admin records full payment of 5,000
    const payRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth, "Idempotency-Key": `pay-void-${suffix}` },
      body: JSON.stringify({
        amount: 5000,
        method: "Bank Transfer",
        bankAccountId: bank.id,
        paymentDate: new Date().toISOString().slice(0, 10),
      }),
    });
    expect(payRes.status).toBe(200);
    const payment = await payRes.json();

    const bankAfterPay = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bank.id } });
    expect(bankAfterPay.currentBalance).toBe(55000);
    const invAfterPay = await prisma.financeInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(invAfterPay.status).toBe("PAID");

    // Same Admin tries to void own payment -> 403 SoD (Admin HAS finance:approve)
    const selfVoid = await fetch(`${baseUrl}/finance/payments/${payment.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Self void attempt" }),
    });
    expect(selfVoid.status).toBe(403);
    expect((await selfVoid.json()).code).toBe("PAYMENT_VOID_SELF_APPROVAL_DENIED");

    // Different authorized approver (Finance Manager) voids payment -> 200
    const voidRes = await fetch(`${baseUrl}/finance/payments/${payment.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reason: "Customer wire bounced by clearing house" }),
    });
    expect(voidRes.status).toBe(200);
    const voidBody = await voidRes.json();
    expect(voidBody.payment.status).toBe("VOIDED");
    expect(voidBody.invoice.status).toBe("UNPAID");
    expect(voidBody.reversalJournalEntry).toBeTruthy();

    // Bank balance restored to 50,000
    const bankAfterVoid = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bank.id } });
    expect(bankAfterVoid.currentBalance).toBe(50000);

    // Original JV marked REVERSED
    const origJv = await prisma.journalEntry.findFirstOrThrow({
      where: { referenceType: "PAYMENT", referenceId: payment.id },
    });
    expect(origJv.status).toBe("REVERSED");

    // Audit log recorded VOID
    const voidAudit = await prisma.auditLog.findFirst({
      where: { entity: "Payment", entityId: payment.id, action: "VOID" },
    });
    expect(voidAudit).toBeTruthy();

    // Re-voiding returns 409
    const dupVoid = await fetch(`${baseUrl}/finance/payments/${payment.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reason: "Duplicate void" }),
    });
    expect(dupVoid.status).toBe(409);
  });

  it("2d. Bank reconciliation compares statementBalance against book balance AS OF statementDate (excluding later posted journals)", async () => {
    // Dedicated bank GL account so balances are isolated
    const dedicatedGl = await prisma.account.create({
      data: {
        code: `1019-${suffix.slice(-3)}`,
        name: "Dedicated Recon Bank GL",
        nameAr: "حساب بنك التسوية المخصص",
        category: "CURRENT_ASSET",
        type: "ASSET",
        isControl: false,
        isActive: true,
      },
    });
    const equityGl = await prisma.account.findUniqueOrThrow({ where: { code: "3010" } });

    const bankRes = await fetch(`${baseUrl}/treasury/banks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        bankName: "SAB",
        accountName: `Recon Bank ${suffix}`,
        accountNumber: `774411${suffix.slice(-4)}`,
        currency: "SAR",
        glAccountId: dedicatedGl.id,
        openingBalance: 0,
      }),
    });
    expect(bankRes.status).toBe(201);
    const bank = await bankRes.json();

    // Post +10,000 on 2026-06-15 and +5,000 on 2026-07-05 directly to GL
    await prisma.journalEntry.create({
      data: {
        code: `JV-R1-${suffix}`,
        entryDate: new Date("2026-06-15T10:00:00Z"),
        description: "June deposit",
        referenceType: "ADJUSTMENT",
        status: "POSTED",
        totalDebit: 10000,
        totalCredit: 10000,
        lines: {
          create: [
            { accountId: dedicatedGl.id, debit: 10000, credit: 0 },
            { accountId: equityGl.id, debit: 0, credit: 10000 },
          ],
        },
      },
    });
    await prisma.journalEntry.create({
      data: {
        code: `JV-R2-${suffix}`,
        entryDate: new Date("2026-07-05T10:00:00Z"),
        description: "July deposit after statement date",
        referenceType: "ADJUSTMENT",
        status: "POSTED",
        totalDebit: 5000,
        totalCredit: 5000,
        lines: {
          create: [
            { accountId: dedicatedGl.id, debit: 5000, credit: 0 },
            { accountId: equityGl.id, debit: 0, credit: 5000 },
          ],
        },
      },
    });

    // Update live bank balance to 15,000 so we prove recon does NOT use live currentBalance
    await prisma.bankAccount.update({ where: { id: bank.id }, data: { currentBalance: 15000 } });

    const reconRes = await fetch(`${baseUrl}/treasury/reconciliations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        bankAccountId: bank.id,
        statementDate: "2026-06-30",
        statementBalance: 10000,
      }),
    });
    expect(reconRes.status).toBe(201);
    const recon = await reconRes.json();
    expect(recon.bookBalance).toBe(10000);
    expect(recon.difference).toBe(0);
  });

  it("2e. Receivable PDC requires invoiceId, does not credit AR before clearance, and creates Payment + updates invoice when cleared", async () => {
    const client = await prisma.client.findFirstOrThrow();
    const bank = await prisma.bankAccount.findFirstOrThrow({ where: { isActive: true } });

    // Unlinked receivable PDC must be rejected
    const badPdc = await fetch(`${baseUrl}/treasury/pdcs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "RECEIVABLE",
        chequeNumber: `CHQ-NOINV-${suffix}`,
        bankName: "SNB",
        bankAccountId: bank.id,
        partyName: "Unlinked Client",
        amount: 4000,
        maturityDate: "2026-12-30",
      }),
    });
    expect(badPdc.status).toBe(400);

    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-PDC-${suffix}`,
        clientId: client.id,
        amount: 8000,
        createdAt: new Date(Date.now() - 86400_000),
        isIssued: true,
        status: "UNPAID",
      },
    });

    const arBefore = (await prisma.account.findUniqueOrThrow({ where: { code: "1200" } })).balance;

    // Register linked receivable PDC -> must NOT credit AR (1200) yet
    const pdcRes = await fetch(`${baseUrl}/treasury/pdcs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        direction: "RECEIVABLE",
        invoiceId: inv.id,
        chequeNumber: `CHQ-INV-${suffix}`,
        bankName: "SNB",
        bankAccountId: bank.id,
        partyName: client.name,
        amount: 8000,
        maturityDate: "2026-12-30",
      }),
    });
    expect(pdcRes.status).toBe(201);
    const pdcData = await pdcRes.json();
    expect(pdcData.journalEntry).toBeNull();
    const arAfterReceipt = (await prisma.account.findUniqueOrThrow({ where: { code: "1200" } })).balance;
    expect(arAfterReceipt).toBe(arBefore);

    // Clear PDC -> creates Payment, credits AR 1200, updates invoice to PAID
    const clearRes = await fetch(`${baseUrl}/treasury/pdcs/${pdcData.pdc.id}/transition`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "CLEARED" }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = await clearRes.json();
    expect(cleared.pdc.status).toBe("CLEARED");
    expect(cleared.pdc.paymentId).toBeTruthy();
    expect(cleared.payment).toBeTruthy();
    expect(cleared.journalEntry.lines.some((l: any) => l.account.code === "1200" && l.credit === 8000)).toBe(true);

    const invAfterClear = await prisma.financeInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(invAfterClear.status).toBe("PAID");
    expect(cleared.payment.journalEntryId).toBe(cleared.journalEntry.id);
    const voided = await fetch(`${baseUrl}/finance/payments/${cleared.payment.id}/void`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reason: "Cheque returned after bank clearance" })
    });
    expect(voided.status).toBe(200);
    expect(await prisma.postDatedCheque.findUnique({where:{id:cleared.pdc.id}})).toMatchObject({
      status: "DEPOSITED", paymentId: null, clearedJvId: null
    });
    expect((await prisma.journalEntry.findUniqueOrThrow({where:{id:cleared.journalEntry.id}})).status).toBe("REVERSED");
    expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:inv.id}})).status).toBe("UNPAID");
  });

  it("2f. POS posts card/mada/transfer to clearing (1025), ignores client entryDate on sales & refunds, requires supervisor close, and posts cash variance", async () => {
    const wh = await prisma.warehouse.create({
      data: { code: `WH-G2-${suffix}`, name: `POS G2 ${suffix}`, location: "Yanbu", isActive: true },
    });
    const mat = await prisma.material.create({
      data: {
        code: `MAT-G2-${suffix}`,
        name: `POS Item ${suffix}`,
        itemType: "PRODUCT",
        category: "PPE",
        quantity: 20,
        minStock: 2,
        unitCost: 40,
        sellingPrice: 100,
        unit: "PCS",
        taxCategoryCode: "S",
        vatRate: 0.15,
      },
    });
    await prisma.warehouseStock.create({
      data: { warehouseId: wh.id, materialId: mat.id, quantity: 20, reservedQuantity: 0, avgUnitCost: 40 },
    });

    const openRes = await fetch(`${baseUrl}/pos/sessions/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ warehouseId: wh.id, openingCash: 300, cashierName: "Cashier G2" }),
    });
    expect(openRes.status).toBe(201);
    const session = await openRes.json();

    // Sale with MADA + CASH and a spoofed backdated client entryDate (2020-01-01)
    const saleRes = await fetch(`${baseUrl}/pos/sales`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        sessionId: session.id,
        entryDate: "2020-01-01",
        items: [{ materialId: mat.id, description: "POS Item", quantity: 2, unitPrice: 100 }],
        payments: [
          { paymentMethod: "CASH", amount: 100 },
          { paymentMethod: "MADA", amount: 130, reference: "MADA-G2" },
        ],
      }),
    });
    expect(saleRes.status).toBe(201);
    const sale = await saleRes.json();
    // 2 * 100 = 200 net + 30 VAT = 230 gross; CASH 100 -> 1010, MADA 130 -> 1025
    expect(sale.salesJournalEntry.lines.some((l: any) => l.account.code === "1010" && l.debit === 100)).toBe(true);
    expect(sale.salesJournalEntry.lines.some((l: any) => l.account.code === "1025" && l.debit === 130)).toBe(true);
    // Client entryDate ignored: journal date is current year, not 2020
    expect(new Date(sale.salesJournalEntry.entryDate).getUTCFullYear()).toBeGreaterThanOrEqual(2026);

    const bankGl = await prisma.account.findUniqueOrThrow({where:{code:"1010"}});
    const bank = await prisma.bankAccount.create({data:{code:`POS-${suffix}`, bankName:"Test", accountName:"Settlements",
      accountNumber:"123456", glAccountId:bankGl.id, currentBalance:0}});
    const settle = (amount: number) => fetch(`${baseUrl}/finance/pos-settlements/approve`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ reference: "MADA-G2", amount, bankAccountId:bank.id })
    });
    expect((await settle(130)).status).toBe(200);
    expect((await settle(130)).status).toBe(200);
    expect((await settle(120)).status).toBe(409);
    expect((await prisma.bankAccount.findUniqueOrThrow({where:{id:bank.id}})).currentBalance).toBe(130);

    // Refund with spoofed client entryDate -> ignored
    const refundRes = await fetch(`${baseUrl}/pos/sales/${sale.id}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reason: "Customer return", entryDate: "2020-01-02" }),
    });
    expect(refundRes.status).toBe(200);
    const refund = await refundRes.json();
    expect(refund.refundJournalEntry.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account: expect.objectContaining({ code: "1010" }), credit: 100 }),
      expect.objectContaining({ account: expect.objectContaining({ code: "1025" }), credit: 130 }),
    ]));
    expect(new Date(refund.refundJournalEntry.entryDate).getUTCFullYear()).toBeGreaterThanOrEqual(2026);

    // Same cashier (Admin) cannot close own session -> 403
    const selfClose = await fetch(`${baseUrl}/pos/sessions/${session.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ countedCash: 295 }),
    });
    expect(selfClose.status).toBe(403);

    // Different supervisor (Finance Manager) closes session with -5 cash shortage -> posts 5095 variance JV
    // Expected cash = 300 opening + 100 cash sale - 100 cash refund = 300; counted = 295 -> variance = -5
    const supClose = await fetch(`${baseUrl}/pos/sessions/${session.id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({ countedCash: 295 }),
    });
    expect(supClose.status).toBe(200);
    const closed = await supClose.json();
    expect(closed.cashVariance).toBe(-5);
    expect(closed.varianceJournalEntry).toBeTruthy();
    expect(closed.varianceJournalEntry.lines.some((l: any) => l.account.code === "5095" && l.debit === 5)).toBe(true);
    expect(closed.varianceJournalEntry.lines.some((l: any) => l.account.code === "1010" && l.credit === 5)).toBe(true);
  });

  it("2g. Rejects future and pre-invoice payment dates; restricts Collector to assigned clients and cash/bank accounts", async () => {
    const assignedClient = await prisma.client.create({
      data: {
        code: `CL-ASG-${suffix}`,
        name: `Assigned Client ${suffix}`,
        email: `assigned-${suffix}@test.local`,
        collectorUserId: collectorUser.id,
      },
    });
    const unassignedClient = await prisma.client.create({
      data: {
        code: `CL-UNASG-${suffix}`,
        name: `Unassigned Client ${suffix}`,
        email: `unassigned-${suffix}@test.local`,
      },
    });

    const bank = await prisma.bankAccount.findFirstOrThrow({ where: { isActive: true } });
    const issueDate = new Date(Date.now() - 3 * 86400_000);

    const assignedInv = await prisma.financeInvoice.create({
      data: {
        code: `INV-ASG-${suffix}`,
        clientId: assignedClient.id,
        amount: 1000,
        createdAt: issueDate,
        isIssued: true,
        status: "UNPAID",
      },
    });
    const unassignedInv = await prisma.financeInvoice.create({
      data: {
        code: `INV-UNASG-${suffix}`,
        clientId: unassignedClient.id,
        amount: 1000,
        createdAt: issueDate,
        isIssued: true,
        status: "UNPAID",
      },
    });

    // Future payment date -> 400
    const futureDate = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    const futureRes = await fetch(`${baseUrl}/finance/invoices/${assignedInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth, "Idempotency-Key": `fut-${suffix}` },
      body: JSON.stringify({ amount: 500, method: "Bank Transfer", bankAccountId: bank.id, paymentDate: futureDate }),
    });
    expect(futureRes.status).toBe(400);
    expect((await futureRes.json()).code).toBe("FUTURE_PAYMENT_DATE");

    // Pre-invoice payment date -> 400
    const preDate = new Date(Date.now() - 10 * 86400_000).toISOString().slice(0, 10);
    const preRes = await fetch(`${baseUrl}/finance/invoices/${assignedInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth, "Idempotency-Key": `pre-${suffix}` },
      body: JSON.stringify({ amount: 500, method: "Bank Transfer", bankAccountId: bank.id, paymentDate: preDate }),
    });
    expect(preRes.status).toBe(400);
    expect((await preRes.json()).code).toBe("PAYMENT_BEFORE_INVOICE_DATE");

    // Collector on unassigned client -> 403
    const unasgRes = await fetch(`${baseUrl}/finance/invoices/${unassignedInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: collectorAuth, "Idempotency-Key": `unasg-${suffix}` },
      body: JSON.stringify({ amount: 500, method: "Bank Transfer", bankAccountId: bank.id }),
    });
    expect(unasgRes.status).toBe(403);
    expect((await unasgRes.json()).code).toBe("COLLECTOR_CLIENT_FORBIDDEN");

    // Collector with non-cash/non-bank method and no bankAccountId -> 403
    const badAccRes = await fetch(`${baseUrl}/finance/invoices/${assignedInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: collectorAuth, "Idempotency-Key": `badacc-${suffix}` },
      body: JSON.stringify({ amount: 500, paymentMethod: "Journal Offset" }),
    });
    expect(badAccRes.status).toBe(403);
    expect((await badAccRes.json()).code).toBe("COLLECTOR_ACCOUNT_FORBIDDEN");

    // Collector on assigned client with active bank account -> 200
    const okColRes = await fetch(`${baseUrl}/finance/invoices/${assignedInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: collectorAuth, "Idempotency-Key": `okcol-${suffix}` },
      body: JSON.stringify({ amount: 500, paymentMethod: "Bank Transfer", bankAccountId: bank.id }),
    });
    expect(okColRes.status).toBe(200);
  });

  it("2h. ZATCA QR TLV throws on invalid cert in non-test env unless ZATCA_SIMULATION_MODE=true, and marks simulated QR outputs", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSim = process.env.ZATCA_SIMULATION_MODE;
    try {
      // Non-test env without simulation -> MUST THROW
      process.env.NODE_ENV = "staging";
      delete process.env.ZATCA_SIMULATION_MODE;
      await expect(
        ZatcaQrTlvService.generatePhase2Qr({
          sellerName: "AMOAGC Contracting",
          vatNumber: "310123456700003",
          timestamp: "2026-12-01T12:00:00Z",
          invoiceTotal: "1150.00",
          vatTotal: "150.00",
          invoiceHash: "abc123",
          certificatePem: "NOT-A-VALID-CERT",
        })
      ).rejects.toThrow(/valid signing certificate|ZATCA/i);

      // Explicitly enabled simulation -> succeeds and marks simulated output
      process.env.ZATCA_SIMULATION_MODE = "true";
      const simRes = await ZatcaQrTlvService.generatePhase2Qr({
        sellerName: "AMOAGC Contracting",
        vatNumber: "310123456700003",
        timestamp: "2026-12-01T12:00:00Z",
        invoiceTotal: "1150.00",
        vatTotal: "150.00",
        invoiceHash: "abc123",
        certificatePem: "NOT-A-VALID-CERT",
      });
      expect(simRes.isSimulated).toBe(true);
      expect(simRes.simulationMarker).toBe("SIMULATED_ZATCA_QR");
      const decoded = decodeZatcaPhase2Tlv(simRes.base64Tlv);
      expect(decoded[1]?.toString("utf-8")).toContain("[SIMULATED]");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevSim === undefined) delete process.env.ZATCA_SIMULATION_MODE;
      else process.env.ZATCA_SIMULATION_MODE = prevSim;
    }
  });
});

import {restrictedDeletes} from './services/restricted-deletes';
it.each(Object.keys(restrictedDeletes))('maps M50 %s delete failure to a clear conflict',async key=>{
  const tx=new Proxy({}, {get:()=>new Proxy({}, {get:()=>async()=>{throw Object.assign(new Error('FK'),{code:'P2003'})}})});
  await expect((restrictedDeletes as any)[key](tx,key==='invoiceLines'?['id']:'id')).rejects.toMatchObject({
    httpStatus:409,message:expect.stringContaining('Linked records')
  });
});
