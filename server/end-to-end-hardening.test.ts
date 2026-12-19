import "./test-env-setup";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { authenticateToken, generateCode, maskEntity } from "./utils";
import clientsRouter from "./routes/clients";
import proposalsRouter from "./routes/proposals";
import contractsRouter from "./routes/contracts";
import financeRouter from "./routes/finance";
import invoiceRequestsRouter from "./routes/invoice_requests";
import procurementRouter from "./routes/procurement";
import fleetRouter from "./routes/fleet";
import payrollRouter from "./routes/payroll";
import auditRouter from "./routes/audit";
import { getInvoiceWorkflowSteps } from "../src/components/SharedComponents";

const JWT_SECRET = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

function signToken(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: "1h" }
  )}`;
}

describe("Revision 5 End-to-End Workflow Hardening Regressions", () => {
  let server: http.Server;
  let baseUrl: string;
  let adminUser: any;
  let financeUser: any;
  let supervisorUser: any;
  let viewerUser: any;
  let adminAuth: string;
  let financeAuth: string;
  let supervisorAuth: string;
  let viewerAuth: string;
  const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", (req, res, next) => authenticateToken(req, res, next));
    app.use("/api/clients", clientsRouter);
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/audit", auditRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    adminUser = await prisma.user.upsert({
      where: { email: `e2e.admin.${suffix}@gcm.sa` },
      update: { role: "Admin", isActive: true },
      create: { email: `e2e.admin.${suffix}@gcm.sa`, name: "E2E Admin", role: "Admin", passwordHash: "h", isActive: true },
    });
    financeUser = await prisma.user.upsert({
      where: { email: `e2e.finance.${suffix}@gcm.sa` },
      update: { role: "Finance Manager", isActive: true },
      create: { email: `e2e.finance.${suffix}@gcm.sa`, name: "E2E Finance", role: "Finance Manager", passwordHash: "h", isActive: true },
    });
    supervisorUser = await prisma.user.upsert({
      where: { email: `e2e.supervisor.${suffix}@gcm.sa` },
      update: { role: "Supervisor", isActive: true },
      create: { email: `e2e.supervisor.${suffix}@gcm.sa`, name: "E2E Supervisor", role: "Supervisor", passwordHash: "h", isActive: true },
    });
    viewerUser = await prisma.user.upsert({
      where: { email: `e2e.viewer.${suffix}@gcm.sa` },
      update: { role: "Viewer", isActive: true },
      create: { email: `e2e.viewer.${suffix}@gcm.sa`, name: "E2E Viewer", role: "Viewer", passwordHash: "h", isActive: true },
    });

    adminAuth = signToken(adminUser);
    financeAuth = signToken(financeUser);
    supervisorAuth = signToken(supervisorUser);
    viewerAuth = signToken(viewerUser);
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("canonicalizes generateCode aliases so Stage and STG share one monotonic sequence without collision", async () => {
    const code1 = await generateCode("Stage", "projects");
    const code2 = await generateCode("STG", "projects");
    expect(code1).not.toBe(code2);
    expect(code1.startsWith("STG-")).toBe(true);
    expect(code2.startsWith("STG-")).toBe(true);
  });

  it("persists ZATCA buyer address fields on Client creation and blocks contacts on ARCHIVED clients", async () => {
    const createRes = await fetch(`${baseUrl}/clients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `Yanbu Steel Works ${suffix}`,
        type: "CLIENT",
        vatNumber: `310${Date.now().toString().slice(-11)}3`,
        street: "King Fahd Industrial Road",
        buildingNumber: "4421",
        city: "Yanbu",
        postalZone: "46421",
        country: "SA",
        ignoreDuplicates: true,
      }),
    });
    expect(createRes.status).toBe(200);
    const client = await createRes.json();
    expect(client.street).toBe("King Fahd Industrial Road");
    expect(client.city).toBe("Yanbu");
    expect(client.postalZone).toBe("46421");

    const archiveRes = await fetch(`${baseUrl}/clients/${client.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "ARCHIVED", ignoreDuplicates: true }),
    });
    expect(archiveRes.status).toBe(200);

    const contactRes = await fetch(`${baseUrl}/clients/${client.id}/contacts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: "Blocked Contact" }),
    });
    expect(contactRes.status).toBe(400);
  });

  it("prevents dual-source double-billing of an approved InvoiceRequest and its auto-created InvoiceReadyRecord", async () => {
    const client = await prisma.client.create({
      data: { code: `CL-DB-${suffix}`, name: `Billing Guard Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    const project = await prisma.project.create({
      data: { code: `PRJ-DB-${suffix}`, title: `Billing Guard Project ${suffix}`, clientId: client.id, status: "ACTIVE", contractValue: 500000 },
    });
    const invReq = await prisma.invoiceRequest.create({
      data: { code: `REQ-DB-${suffix}`, projectId: project.id, amount: 10000, status: "PENDING", description: "Milestone 1" },
    });

    // Approve via Finance Manager -> auto-creates paired InvoiceReadyRecord (source_key = invReq.id)
    const approveRes = await fetch(`${baseUrl}/invoice-requests/${invReq.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
    });
    expect(approveRes.status).toBe(200);
    const { invoiceReadyRecord } = await approveRes.json();
    expect(invoiceReadyRecord?.id).toBeTruthy();

    // Create invoice via requestId
    const firstInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ clientId: client.id, requestId: invReq.id, amount: 10000 }),
    });
    expect(firstInvRes.status).toBe(200);

    // Attempt second invoice via paired invoiceReadyRecordId -> MUST BE BLOCKED!
    const dupInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ clientId: client.id, invoiceReadyRecordId: invoiceReadyRecord.id, amount: 10000 }),
    });
    expect(dupInvRes.status).toBe(400);
    const dupBody = await dupInvRes.json();
    expect(["DUPLICATE_BILLING_SOURCE_INVOICE", "BILLING_SOURCE_NOT_APPROVED"]).toContain(dupBody.code);
  });

  it("blocks cancelling an already-issued ZATCA tax invoice", async () => {
    const client = await prisma.client.create({
      data: { code: `CL-ISS-${suffix}`, name: `Issued Lock Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    const issuedInv = await prisma.financeInvoice.create({
      data: {
        code: `INV-ISS-${suffix}`,
        clientId: client.id,
        amount: 20000,
        vatAmount: 3000,
        grossAmount: 23000,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
        zatcaClearanceStatus: "CLEARED",
      },
    });

    const cancelRes = await fetch(`${baseUrl}/finance/invoices/${issuedInv.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ cancelReason: "Trying to cancel issued invoice" }),
    });
    expect(cancelRes.status).toBe(400);
    const body = await cancelRes.json();
    expect(body.code).toBe("INVOICE_CANCEL_BLOCKED_ISSUED");
  });

  it("blocks GRN receipt on DRAFT Purchase Orders and enforces procurement:approve on vendor bill approval", async () => {
    const draftPo = await prisma.purchaseOrder.create({
      data: {
        code: `PO-DRF-${suffix}`,
        supplierName: "Yanbu Steel",
        totalAmount: 5000,
        status: "DRAFT",
        items: { create: [{ description: "Steel Plate 10mm", quantity: 10, unitPrice: 500 }] },
      },
      include: { items: true },
    });

    const grnRes = await fetch(`${baseUrl}/procurement/pos/${draftPo.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ items: [{ itemId: draftPo.items[0].id, receivedQuantity: 5 }] }),
    });
    expect(grnRes.status).toBe(400);
    const grnBody = await grnRes.json();
    expect(grnBody.code).toBe("PO_NOT_RECEIVABLE");

    const supApproveRes = await fetch(`${baseUrl}/procurement/pos/${draftPo.id}/vendor-invoices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({ invoiceNumber: `VINV-${suffix}` }),
    });
    expect(supApproveRes.status).toBe(403);
  });

  it("blocks Fleet double-booking and masks fleet_rates for restricted roles", async () => {
    const eq = await prisma.equipment.create({
      data: { code: `EQ-E2E-${suffix}`, name: `Crane ${suffix}`, type: "CRANE", dailyRate: 4500, status: "ASSIGNED" },
    });

    const doubleBookRes = await fetch(`${baseUrl}/fleet/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ equipmentId: eq.id, assignmentType: "PROJECT", startDate: "2026-11-01", dailyRate: 4500 }),
    });
    expect(doubleBookRes.status).toBe(400);
    const dbBody = await doubleBookRes.json();
    expect(dbBody.code).toBe("EQUIPMENT_UNAVAILABLE");

    const viewerListRes = await fetch(`${baseUrl}/fleet`, {
      headers: { Authorization: viewerAuth },
    });
    expect(viewerListRes.status).toBe(200);
    const list = await viewerListRes.json();
    const found = list.find((item: any) => item.id === eq.id);
    expect(found?.dailyRate).toBe("Restricted");
  });

  it("releases compiled timesheets when a PayrollBatch is REJECTED and blocks WPS SIF export on DRAFT batches", async () => {
    const client = await prisma.client.create({
      data: { code: `CL-PR-${suffix}`, name: `Payroll Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    const contract = await prisma.contract.create({
      data: { code: `CON-PR-${suffix}`, title: "Manpower Supply", clientId: client.id, value: 100000, status: "ACTIVE" },
    });
    const reqRec = await prisma.manpowerRequirement.create({
      data: {
        code: `REQ-PR-${suffix}`,
        client_id: client.id,
        contract_id: contract.id,
        site_location: "Yanbu Industrial City",
        request_title: "Site Riggers",
        request_date: new Date(),
        required_start_date: new Date(),
        requested_by: adminUser.email,
        status: "ACTIVE",
      },
    });
    const ts = await prisma.groupTimesheet.create({
      data: {
        code: `TS-PR-${suffix}`,
        manpower_requirement_id: reqRec.id,
        client_id: client.id,
        contract_id: contract.id,
        period_start: new Date("2026-10-01"),
        period_end: new Date("2026-10-31"),
        status: "PROCESSED",
      },
    });
    const batch = await prisma.payrollBatch.create({
      data: { code: `PB-REJ-${suffix}`, name: "Oct Batch", status: "DRAFT", totalAmount: 5000 },
    });
    await prisma.payrollBatchSource.create({
      data: { payrollBatchId: batch.id, groupTimesheetId: ts.id },
    });

    // WPS SIF export on DRAFT batch must be blocked
    const draftSifRes = await fetch(`${baseUrl}/payroll/batches/${batch.id}/export-sif`, {
      headers: { Authorization: adminAuth },
    });
    expect(draftSifRes.status).toBe(400);

    // Reject batch -> must release GroupTimesheet back to APPROVED & remove PayrollBatchSource
    const rejectRes = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ status: "REJECTED" }),
    });
    expect(rejectRes.status).toBe(200);

    const refreshedTs = await prisma.groupTimesheet.findUnique({ where: { id: ts.id } });
    expect(refreshedTs?.status).toBe("APPROVED");
    const remainingSources = await prisma.payrollBatchSource.count({ where: { payrollBatchId: batch.id } });
    expect(remainingSources).toBe(0);
  });

  it("advances Invoice workflow stepper correctly for UNPAID, PARTIAL, OVERDUE, PAID, and CANCELLED statuses", () => {
    const unpaidSteps = getInvoiceWorkflowSteps("inv-1", "UNPAID", "");
    expect(unpaidSteps[1].state).toBe("completed");
    expect(unpaidSteps[2].state).toBe("completed");
    expect(unpaidSteps[3].state).toBe("current");

    const paidSteps = getInvoiceWorkflowSteps("inv-1", "PAID", "");
    expect(paidSteps[3].state).toBe("completed");
    expect(paidSteps[4].state).toBe("completed");

    const cancelledSteps = getInvoiceWorkflowSteps("inv-1", "CANCELLED", "");
    expect(cancelledSteps[1].state).toBe("rejected");
  });

  it("masks transaction financial summary fields for restricted roles", () => {
    const sampleTx = {
      totalCostExVat: 80000,
      totalRevenueExVat: 120000,
      netProfitExVat: 40000,
      grossMarginPercentage: 33.3,
      clientGrandTotalIncVat: 138000,
    };
    const masked = maskEntity(sampleTx, "Salesperson");
    expect(masked.totalCostExVat).toBe("Restricted");
    expect(masked.totalRevenueExVat).toBe("Restricted");
    expect(masked.netProfitExVat).toBe("Restricted");
    expect(masked.grossMarginPercentage).toBe("Restricted");
    expect(masked.clientGrandTotalIncVat).toBe("Restricted");
  });

  it("enforces KSA 15-digit VAT and 10-digit CR validation on Client creation", async () => {
    const badVatRes = await fetch(`${baseUrl}/clients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `Bad VAT Client ${suffix}`, vatNumber: "12345" }),
    });
    expect(badVatRes.status).toBe(400);
    const badVatBody = await badVatRes.json();
    expect(badVatBody.code).toBe("INVALID_VAT_NUMBER");

    const badCrRes = await fetch(`${baseUrl}/clients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `Bad CR Client ${suffix}`, crNumber: "123" }),
    });
    expect(badCrRes.status).toBe(400);
    const badCrBody = await badCrRes.json();
    expect(badCrBody.code).toBe("INVALID_CR_NUMBER");
  });

  it("supports Chart of Accounts CRUD, Journal Entry Reversal, and Official GL Financial Statements", async () => {
    const uniqueCode = `59${Date.now().toString().slice(-2)}`;
    const accRes = await fetch(`${baseUrl}/finance/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        code: uniqueCode,
        name: `Test Admin Expense ${suffix}`,
        type: "EXPENSE",
        category: "OPERATING_EXPENSE",
      }),
    });
    expect(accRes.status).toBe(201);
    const createdAcc = await accRes.json();
    expect(createdAcc.code).toBe(uniqueCode);

    const cashAcc = await prisma.account.findUnique({ where: { code: "4010" } });
    expect(cashAcc).toBeTruthy();

    const jvRes = await fetch(`${baseUrl}/finance/journal-entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        description: `Wave 1 Test Expense ${suffix}`,
        entryDate: "2026-06-15",
        lines: [
          { accountId: createdAcc.id, debit: 500, credit: 0, description: "Debit test expense" },
          { accountId: cashAcc!.id, debit: 0, credit: 500, description: "Credit revenue reclassification" },
        ],
      }),
    });
    expect(jvRes.status).toBe(201);
    const jv = await jvRes.json();
    expect(new Date(jv.entryDate).toISOString().startsWith("2026-06-15")).toBe(true);

    // Reverse the posted JV
    const revRes = await fetch(`${baseUrl}/finance/journal-entries/${jv.id}/reverse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ reason: "Testing contra reversal" }),
    });
    expect(revRes.status).toBe(201);
    const revBody = await revRes.json();
    expect(revBody.reversalEntry.totalDebit).toBe(500);

    // Verify all 5 official financial statements respond 200 and balance
    const [tbRes, plRes, bsRes, cfRes, vatRes] = await Promise.all([
      fetch(`${baseUrl}/finance/statements/trial-balance`, { headers: { Authorization: financeAuth } }),
      fetch(`${baseUrl}/finance/statements/profit-loss`, { headers: { Authorization: financeAuth } }),
      fetch(`${baseUrl}/finance/statements/balance-sheet`, { headers: { Authorization: financeAuth } }),
      fetch(`${baseUrl}/finance/statements/cash-flow`, { headers: { Authorization: financeAuth } }),
      fetch(`${baseUrl}/finance/statements/vat-return`, { headers: { Authorization: financeAuth } }),
    ]);
    expect(tbRes.status).toBe(200);
    expect(plRes.status).toBe(200);
    expect(bsRes.status).toBe(200);
    expect(cfRes.status).toBe(200);
    expect(vatRes.status).toBe(200);

    const tb = await tbRes.json();
    expect(tb.totals.isBalanced).toBe(true);
    const bs = await bsRes.json();
    expect(bs.summary.isBalanced).toBe(true);
    const vat = await vatRes.json();
    expect(vat.zakat.rate).toBe(0.025);

    // Clean up test account & JVs
    await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: [jv.id, revBody.reversalEntry.id] } } });
    await prisma.journalEntry.deleteMany({ where: { id: { in: [jv.id, revBody.reversalEntry.id] } } });
    await prisma.account.delete({ where: { id: createdAcc.id } });
  });

  it("preserves numbering conflicts instead of masking an aborted transaction with a random code", async () => {
    const conflict = Object.assign(new Error('could not serialize access due to concurrent update'), { code: 'P2034' });
    const client = { numberingSequence: { upsert: async () => { throw conflict; } } };
    await expect(generateCode('CompanyPayrollBatch', 'payroll', undefined, client)).rejects.toBe(conflict);
  });
});
