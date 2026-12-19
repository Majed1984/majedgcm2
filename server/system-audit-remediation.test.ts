import {paymentIdentity} from "./services/payroll-identity";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import authRouter from "./routes/auth";
import adminRouter from "./routes/admin";
import financeRouter from "./routes/finance";
import procurementRouter from "./routes/procurement";
import inventoryRouter from "./routes/inventory";
import projectsRouter from "./routes/projects";
import payrollRouter from "./routes/payroll";
import manpowerRouter from "./routes/manpower";
import fleetRouter from "./routes/fleet";
import hrPortalRouter from "./routes/hr-portal";
import { checkDocumentAccess } from "./services/document-access";
import { generateReportHtml } from "./lib/templates/reportPdfTemplate";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { runProjectWipRecognition } from "./modules/projects/project-subcontract-wip.service";
import { issuePacCertificate } from "./modules/projects/project-field-ops.service";
import { calculateSaudiEosb } from "./services/saudi-payroll-engine";

function signAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role, amr: ["pwd"] },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "2h" }
  )}`;
}

describe("System Architecture & QA Audit Remediation (Sprints 1-3)", () => {
  let server: Server;
  let baseUrl = "";
  const suffix = `AUD${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let financeUser: any;
  let hrUser: any;
  let viewerUser: any;
  let adminAuth = "";
  let financeAuth = "";
  let hrAuth = "";
  let viewerAuth = "";

  let client: any;
  let contract: any;
  let project: any;
  let material: any;
  let po: any;
  let equipment: any;
  let companyWorker: any;
  let mpWorker: any;
  let invoice: any;
  let payrollBatch: any;
  let settlementId: string | null = null;
  let fuelLogId: string | null = null;
  let leaveId: string | null = null;
  let smrId: string | null = null;
  let grnId: string | null = null;

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRouter);
    app.use(authenticateToken);
    app.use("/api/admin", adminRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/hr", hrPortalRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr: any = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    [adminUser, financeUser, hrUser, viewerUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: `admin.${suffix}@gcm.sa`,
          name: `Admin ${suffix}`,
          passwordHash: "hash",
          role: "System Admin",
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `fin.${suffix}@gcm.sa`,
          name: `Finance ${suffix}`,
          passwordHash: "hash",
          role: "Finance Manager",
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `hr.${suffix}@gcm.sa`,
          name: `HR ${suffix}`,
          passwordHash: "hash",
          role: "HR / Payroll",
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `viewer.${suffix}@gcm.sa`,
          name: `Viewer ${suffix}`,
          passwordHash: "hash",
          role: "Viewer",
          isActive: true,
        },
      }),
    ]);

    adminAuth = signAuth(adminUser);
    financeAuth = signAuth(financeUser);
    hrAuth = signAuth(hrUser);
    viewerAuth = signAuth(viewerUser);

    client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Audit Client ${suffix}`,
        vatNumber: "310123456700003",
        crNumber: "1010123456",
        street: "King Fahd Rd",
        buildingNumber: "1234",
        city: "Yanbu",
        postalZone: "46421",
      },
    });

    contract = await prisma.contract.create({
      data: {
        code: `CTR-${suffix}`,
        title: `Audit Contract ${suffix}`,
        clientId: client.id,
        value: 500000,
        status: "ACTIVE",
      },
    });

    project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Audit Project ${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        status: "ACTIVE",
        contractValue: 200000,
        estimatedCost: 150000,
        startDate: "2028-01-01",
        targetEndDate: "2028-12-31",
      },
    });

    material = await prisma.material.create({
      data: {
        code: `MAT-${suffix}`,
        name: `Audit Rebar ${suffix}`,
        category: "Civil",
        unit: "TON",
        quantity: 2,
        minStock: 10,
        unitCost: 50,
      },
    });

    po = await prisma.purchaseOrder.create({
      data: {
        code: `PO-${suffix}`,
        projectId: project.id,
        supplierName: "Direct Site Supplier",
        deliveryMode: "DIRECT_SITE",
        status: "ORDERED",
        totalAmount: 1000,
        items: {
          create: [{ description: material.name, quantity: 20, unitPrice: 50, receivedQuantity: 0 }],
        },
      },
      include: { items: true },
    });

    equipment = await prisma.equipment.create({
      data: {
        code: `EQ-${suffix}`,
        name: `Audit Crane ${suffix}`,
        type: "Excavator",
        status: "AVAILABLE",
        dailyRate: 1500,
        istimaraExpiry: new Date("2030-12-31T00:00:00Z"),
        insuranceExpiry: new Date("2030-12-31T00:00:00Z"),
      },
    });

    companyWorker = await prisma.worker.create({
      data: {
        code: `EMP-${suffix}`,
        first_name: "Company",
        last_name: `Staff ${suffix}`,
        full_name: `Company Staff ${suffix}`,
        trade: "HR Officer",
        personnelDomain: "COMPANY_EMPLOYEE",
        employmentType: "EMPLOYEE",
        nationality: "Saudi",
        iqama_number: `10${Date.now().toString().slice(-8)}`,
        iban: "SA0380000000608010167519",
        base_salary: 10000,
        housing_allowance: 2000,
        status: "ACTIVE",
        hireDate: new Date("2022-01-01T00:00:00Z"),
        annualLeaveBalance: 15,
        userId: hrUser.id,
      },
    });

    mpWorker = await prisma.worker.create({
      data: {
        code: `MPW-${suffix}`,
        first_name: "Holiday",
        last_name: `Worker ${suffix}`,
        full_name: `Holiday Worker ${suffix}`,
        trade: "Electrician",
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "EMPLOYEE",
        nationality: "Indian",
        iqama_number: `20${Date.now().toString().slice(-8)}`,
        iban: "SA0380000000608010167519",
        base_salary: 4000,
        housing_allowance: 1000,
        status: "ACTIVE",
      },
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (payrollBatch) {
      await prisma.payslip.deleteMany({ where: { batchId: payrollBatch.id } }).catch(() => {});
      await prisma.payrollBatch.delete({ where: { id: payrollBatch.id } }).catch(() => {});
    }
    if (settlementId) {
      const s = await prisma.finalSettlement.findUnique({ where: { id: settlementId } }).catch(() => null);
      if (s?.journalEntryId) await prisma.journalEntry.delete({ where: { id: s.journalEntryId } }).catch(() => {});
      await prisma.finalSettlement.delete({ where: { id: settlementId } }).catch(() => {});
    }
    if (leaveId) await prisma.leaveRequest.delete({ where: { id: leaveId } }).catch(() => {});
    if (fuelLogId) {
      const fl = await prisma.equipmentFuelLog.findUnique({ where: { id: fuelLogId } }).catch(() => null);
      if (fl?.journalEntryId) await prisma.journalEntry.delete({ where: { id: fl.journalEntryId } }).catch(() => {});
      await prisma.projectCost.deleteMany({ where: { sourceKey: `FLEET-FUEL-${fuelLogId}` } }).catch(() => {});
      await prisma.equipmentFuelLog.delete({ where: { id: fuelLogId } }).catch(() => {});
    }
    if (smrId) {
      await prisma.siteMaterialRequisitionItem.deleteMany({ where: { requisitionId: smrId } }).catch(() => {});
      await prisma.siteMaterialRequisition.delete({ where: { id: smrId } }).catch(() => {});
    }
    if (grnId) {
      await prisma.journalEntry.deleteMany({ where: { referenceType: "GRN", referenceId: grnId } }).catch(() => {});
      await prisma.grn.delete({ where: { id: grnId } }).catch(() => {});
    }
    if (invoice) {
      const notes = await prisma.financeInvoice.findMany({ where: { originalInvoiceId: invoice.id } }).catch(() => []);
      for (const n of notes) {
        await prisma.fiscalDocument.deleteMany({ where: { invoiceId: n.id } }).catch(() => {});
        await prisma.journalEntry.deleteMany({ where: { referenceId: n.id } }).catch(() => {});
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: n.id } }).catch(() => {});
        await prisma.financeInvoice.delete({ where: { id: n.id } }).catch(() => {});
      }
      await prisma.fiscalDocument.deleteMany({ where: { invoiceId: invoice.id } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { invoiceId: invoice.id } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { referenceId: invoice.id } }).catch(() => {});
      await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: invoice.id } }).catch(() => {});
      await prisma.financeInvoice.delete({ where: { id: invoice.id } }).catch(() => {});
    }
    if (project) {
      const wipRuns = await prisma.projectWipRun.findMany({ where: { projectId: project.id } }).catch(() => []);
      for (const w of wipRuns) {
        if (w.journalEntryId) await prisma.journalEntry.delete({ where: { id: w.journalEntryId } }).catch(() => {});
      }
      await prisma.projectWipRun.deleteMany({ where: { projectId: project.id } }).catch(() => {});
      await prisma.projectDlpRecord.deleteMany({ where: { projectId: project.id } }).catch(() => {});
      await prisma.projectCost.deleteMany({ where: { projectId: project.id } }).catch(() => {});
    }
    if (po) {
      await prisma.poItem.deleteMany({ where: { poId: po.id } }).catch(() => {});
      await prisma.purchaseOrder.delete({ where: { id: po.id } }).catch(() => {});
    }
    if (material) await prisma.material.delete({ where: { id: material.id } }).catch(() => {});
    if (equipment) await prisma.equipment.delete({ where: { id: equipment.id } }).catch(() => {});
    if (companyWorker) {
      await prisma.workerLoan.deleteMany({ where: { workerId: companyWorker.id } }).catch(() => {});
      await prisma.worker.delete({ where: { id: companyWorker.id } }).catch(() => {});
    }
    if (mpWorker) await prisma.worker.delete({ where: { id: mpWorker.id } }).catch(() => {});
    if (project) await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    if (contract) await prisma.contract.delete({ where: { id: contract.id } }).catch(() => {});
    if (client) await prisma.client.delete({ where: { id: client.id } }).catch(() => {});
    for (const u of [adminUser, financeUser, hrUser, viewerUser]) {
      if (u) await prisma.user.delete({ where: { id: u.id } }).catch(() => {});
    }
  });

  it("1. Sprint 1: Enforces download-token allowlist, admin ZATCA queue sync, fail-closed document access & escaped PDF titles", async () => {
    // Reject arbitrary JSON endpoint in download-token
    const badDl = await fetch(`${baseUrl}/auth/download-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ resourcePath: "/api/admin/users" }),
    });
    expect(badDl.status).toBe(400);
    const badDlBody = await badDl.json();
    expect(badDlBody.code).toBe("DOWNLOAD_PATH_NOT_ALLOWED");

    // Accept authorized Project IPC PDF download path
    const okDl = await fetch(`${baseUrl}/auth/download-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ resourcePath: `/api/projects/${project.id}/ipc/req-1/print-pdf` }),
    });
    expect(okDl.status).toBe(200);
    const okDlBody = await okDl.json();
    expect(okDlBody.downloadToken).toBeTruthy();

    // Admin-authenticated ZATCA queue sync works without CRON_SECRET, blocks Viewer
    const deniedSync = await fetch(`${baseUrl}/admin/zatca/sync-queue`, {
      method: "POST",
      headers: { Authorization: viewerAuth },
    });
    expect(deniedSync.status).toBe(403);
    const okSync = await fetch(`${baseUrl}/admin/zatca/sync-queue`, {
      method: "POST",
      headers: { Authorization: adminAuth },
    });
    expect([200, 207]).toContain(okSync.status);

    // Fail-closed document access on unrecognized entityType for non-admin
    const deniedDoc = checkDocumentAccess("Supervisor", { entityType: "BankAccount", name: "statement.pdf" });
    expect(deniedDoc.allowed).toBe(false);
    const allowedDoc = checkDocumentAccess("Project Manager", { entityType: "Project", name: "drawing.pdf" });
    expect(allowedDoc.allowed).toBe(true);

    // Report PDF <title> escapes HTML injection
    const html = generateReportHtml({
      title: `Audit</title><style>body{display:none}</style>`,
      domain: "finance",
      columns: [{ key: "col", label: "Col" }],
      rows: [{ col: "Val" }],
    } as any);
    expect(html).toContain("&lt;/title&gt;&lt;style&gt;");
    expect(html).not.toContain("</title><style>");
  });

  it("2. Sprint 2: Guards Credit Note negative amount & AR netting, Incremental WIP GL, DIRECT_SITE GRN 5010 & Replenishment unitCost", async () => {
    // Seed an issued invoice for Credit Note + AR netting test
    invoice = await prisma.financeInvoice.create({
      data: {
        code: `INV-${suffix}`,
        clientId: client.id,
        amount: 1000,
        vatAmount: 150,
        grossAmount: 1150,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
        invoiceTypeCode: "388",
        invoiceSubtype: "0100000",
        lines: {
          create: [
            {
              lineNumber: 1,
              name: "Engineering Milestone",
              description: "Engineering Milestone",
              quantity: 1,
              unitCode: "PCE",
              unitPrice: 1000,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineExtensionAmount: 1000,
              taxAmount: 150,
              roundingAmount: 1150,
            },
          ],
        },
      },
    });

    // Negative Credit Note amount MUST be rejected with 400 (never silently issue 100% credit note!)
    const negCn = await fetch(`${baseUrl}/finance/invoices/${invoice.id}/credit-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ amount: -100, reason: "Invalid negative test", autoIssue: false }),
    });
    expect(negCn.status).toBe(400);

    // Issue valid SAR 400 net (SAR 460 gross) Credit Note -> remaining collectible balance must be 1150 - 460 = 690
    const okCn = await fetch(`${baseUrl}/finance/invoices/${invoice.id}/credit-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ amount: 400, reason: "Scope reduction", autoIssue: true }),
    });
    expect(okCn.status).toBe(201);

    // Paying SAR 800 (> SAR 690 net collectible after Credit Note) MUST be rejected as overpayment!
    const overPay = await fetch(`${baseUrl}/finance/invoices/${invoice.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth, "Idempotency-Key": `pay-${suffix}` },
      body: JSON.stringify({ amount: 800, paymentMethod: "BANK_TRANSFER" }),
    });
    expect(overPay.status).toBe(400);
    const overPayBody = await overPay.json();
    expect(overPayBody.code).toBe("OVERPAYMENT_REJECTED");

    // Incremental IFRS 15 WIP Recognition: Month 1 at 50% (100k) -> Month 2 at 60% (120k) posts ONLY +20k delta!
    const wip1 = await runProjectWipRecognition(project.id, { periodMonth: "2025-01", overrideProgressPct: 50, overrideReason: "Audit test progress override" }, financeUser);
    expect(wip1.run.wipAmount).toBe(100000);
    expect(wip1.journalEntry?.totalDebit).toBe(100000);

    const wip2 = await runProjectWipRecognition(project.id, { periodMonth: "2025-02", overrideProgressPct: 60, overrideReason: "Audit test progress override" }, financeUser);
    expect(wip2.run.wipAmount).toBe(120000);
    expect(wip2.journalEntry?.totalDebit).toBe(20000); // Incremental delta, NOT 120000!

    // Empty GRN rejected with 400; DIRECT_SITE GRN debits 5010 (not 1300)
    const emptyGrn = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ items: [] }),
    });
    expect(emptyGrn.status).toBe(400);

    const okGrn = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ items: [{ itemId: po.items[0].id, receivedQuantity: 10 }] }),
    });
    expect(okGrn.status).toBe(201);
    const grnBody = await okGrn.json();
    grnId = grnBody.id;
    expect(grnBody.journalEntry).toBeTruthy();
    const grnDebitLine = grnBody.journalEntry.lines.find((l: any) => Number(l.debit) > 0);
    expect(grnDebitLine.account.code).toBe("5010");

    // Low-stock replenishment SMR stores per-unit unitPrice (50), NOT orderQty * unitPrice (1000)
    const repRes = await fetch(`${baseUrl}/inventory/replenish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ materialId: material.id, projectId: project.id, quantity: 20 }),
    });
    expect(repRes.status).toBe(201);
    const repBody = await repRes.json();
    smrId = repBody.record.id;
    expect(repBody.record.items[0].estimatedCost).toBe(50);

    // PAC cannot be overwritten/downgraded after issuance
    await issuePacCertificate(project.id, { pacDate: "2025-06-01", dlpMonths: 12 }, adminUser);
    await expect(issuePacCertificate(project.id, { pacDate: "2025-07-01", dlpMonths: 12 }, adminUser)).rejects.toMatchObject({
      httpStatus: 409,
      code: "PAC_ALREADY_ISSUED",
    });
  });

  it("3. Sprint 3: Exports WPS SIF with holidaySalary, balances Final Settlement GL for Admin on Company Employee, locks GL fuel delete & enforces HR Leave SoD", async () => {
    // WPS SIF export succeeds with holidaySalary > 0
    payrollBatch = await prisma.payrollBatch.create({
      data: {
        code: `PB-${suffix}`,
        name: `Audit Batch ${suffix}`,
        status: "APPROVED",
        totalAmount: 5500,
        createdBy: adminUser.email,
        createdByUserId: adminUser.id,
        payslips: {
          create: [
            {
              code: `PS-${suffix}`, paymentIdentityHash:paymentIdentity(mpWorker),
              workerId: mpWorker.id,
              regularHours: 176,
              overtimeHours: 0,
              basicSalary: 4000,
              overtimeSalary: 0,
              holidaySalary: 500,
              allowances: 1000,
              leaveSalary: 0,
              deductions: 0,
              netSalary: 5500,
            },
          ],
        },
      },
    });
    const sifRes = await fetch(`${baseUrl}/payroll/batches/${payrollBatch.id}/export-sif`, {
      headers: { Authorization: financeAuth },
    });
    expect(sifRes.status).toBe(200);
    const sifText = await sifRes.text();
    expect(sifText).toContain("|4000.00|1000.00|500.00|0.00");

    // HR Leave self-approval SoD blocked (hrUser is linked to companyWorker.userId!)
    const leaveCreate = await prisma.leaveRequest.create({
      data: {
        code: `LV-${suffix}`,
        workerId: companyWorker.id,
        leaveType: "ANNUAL",
        startDate: new Date("2028-04-01T00:00:00Z"),
        endDate: new Date("2028-04-03T00:00:00Z"),
        days: 3,
        status: "PENDING",
      },
    });
    leaveId = leaveCreate.id;
    const selfLeaveRes = await fetch(`${baseUrl}/hr/leaves/${leaveCreate.id}/review`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: hrAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(selfLeaveRes.status).toBe(403);
    const selfLeaveBody = await selfLeaveRes.json();
    expect(selfLeaveBody.code).toBe("SOD_VIOLATION");

    // Admin can initiate & pay Final Settlement for COMPANY_EMPLOYEE (domain guard inversion fixed) with balanced GL
    await prisma.workerLoan.create({
      data: {
        code: `LN-${suffix}`,
        workerId: companyWorker.id,
        principalAmount: 2000,
        monthlyInstallment: 500,
        recoveredAmount: 0,
        remainingBalance: 2000,
        status: "ACTIVE",
      },
    });
    const fsCreate = await fetch(`${baseUrl}/manpower/final-settlements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: companyWorker.id,
        terminationType: "TERMINATION",
        lastWorkingDate: "2028-05-01",
        unusedLeaveDays: 5,
        otherDeductions: 3000, // exceeds leaveEncashment -> must still produce balanced GL!
      }),
    });
    expect(fsCreate.status).toBe(201);
    const fsCreated = await fsCreate.json();
    settlementId = fsCreated.id;

    const fsApprove = await fetch(`${baseUrl}/manpower/final-settlements/${settlementId}/approve`, {
      method: "POST",
      headers: { Authorization: financeAuth },
    });
    expect(fsApprove.status).toBe(200);

    const fsPay = await fetch(`${baseUrl}/manpower/final-settlements/${settlementId}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({}),
    });
    expect(fsPay.status).toBe(200);
    const fsPaid = await fsPay.json();
    expect(fsPaid.journalEntry.totalDebit).toBe(fsPaid.journalEntry.totalCredit);

    // Duplicate Final Settlement on already-PAID / TERMINATED worker blocked with 409
    const dupFs = await fetch(`${baseUrl}/manpower/final-settlements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ workerId: companyWorker.id, terminationType: "TERMINATION" }),
    });
    expect(dupFs.status).toBe(409);

    // Fleet fuel log with GL journal cannot be hard-deleted (409 FUEL_LOG_GL_LOCKED)
    const flCreate = await fetch(`${baseUrl}/fleet/fuel-logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        equipmentId: equipment.id,
        projectId: project.id,
        sourceType: "EXTERNAL_STATION",
        liters: 100,
        unitPrice: 2.5,
        fuelDate: "2028-05-02",
      }),
    });
    expect(flCreate.status).toBe(201);
    const flBody = await flCreate.json();
    fuelLogId = flBody.id;
    expect((await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLogId}/approve`, { method: "POST", headers: { Authorization: financeAuth } })).status).toBe(200);
    const flDel = await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLogId}`, {
      method: "DELETE",
      headers: { Authorization: adminAuth },
    });
    expect(flDel.status).toBe(409);
    const flDelBody = await flDel.json();
    expect(flDelBody.code).toBe("FUEL_LOG_GL_LOCKED");

    // Sanity check EOSB engine helper
    expect(calculateSaudiEosb({ employmentType: "EMPLOYEE", hireDate: new Date("2020-01-01"), asOfDate: new Date("2026-01-01"), monthlyWageBase: 10000 }).fullTerminationAward).toBeGreaterThan(0);
  });
});
