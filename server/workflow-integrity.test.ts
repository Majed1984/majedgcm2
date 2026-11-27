import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { createInProcessFetch } from "./testHttpHelper";

const baseUrl = "http://127.0.0.1/api";
const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

let fetch: ReturnType<typeof createInProcessFetch>;
let prisma: any;

const tokens: Record<string, string> = {};

const cleanup = {
  clientIds: [] as string[],
  rfqIds: [] as string[],
  proposalIds: [] as string[],
  contractIds: [] as string[],
  projectIds: [] as string[],
  amendmentIds: [] as string[],
  invoiceRequestIds: [] as string[],
  invoiceReadyIds: [] as string[],
  invoiceIds: [] as string[],
  poIds: [] as string[],
  batchIds: [] as string[],
  jvIds: [] as string[],
};
let initialAccountBalances: Array<{ id: string; balance: number }> = [];

function signRole(role: string) {
  return jwt.sign({ id: `test-${role.toLowerCase().replace(/[^a-z]/g, "")}`, role }, process.env.JWT_SECRET || TEST_JWT_SECRET);
}

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;
  const accts = await prisma.account.findMany({ select: { id: true, balance: true } });
  initialAccountBalances = accts.map((a: any) => ({ id: a.id, balance: a.balance }));

  const { authenticateToken } = await import("./utils");
  const proposalsRouter = (await import("./routes/proposals")).default;
  const contractsRouter = (await import("./routes/contracts")).default;
  const projectsRouter = (await import("./routes/projects")).default;
  const invoiceRequestsRouter = (await import("./routes/invoice_requests")).default;
  const financeRouter = (await import("./routes/finance")).default;
  const procurementRouter = (await import("./routes/procurement")).default;
  const payrollRouter = (await import("./routes/payroll")).default;
  const auditRouter = (await import("./routes/audit")).default;

  const app = express();
  app.use(express.json());
  app.use("/api", (req, res, next) => authenticateToken(req, res, next));
  app.use("/api/proposals", proposalsRouter);
  app.use("/api/contracts", contractsRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/invoice-requests", invoiceRequestsRouter);
  app.use("/api/finance", financeRouter);
  app.use("/api/procurement", procurementRouter);
  app.use("/api/payroll", payrollRouter);
  app.use("/api/audit", auditRouter);

  fetch = createInProcessFetch(app);

  for (const role of [
    "Admin",
    "Sales Manager",
    "Project Manager",
    "Finance Manager",
    "HR / Payroll",
    "Collector",
    "Viewer",
  ]) {
    tokens[role] = signRole(role);
  }
});

afterAll(async () => {
  if (!prisma) return;
  try {
    const refIds = [...cleanup.invoiceIds, ...cleanup.poIds, ...cleanup.batchIds];
    const payments = cleanup.invoiceIds.length
      ? await prisma.payment.findMany({ where: { invoiceId: { in: cleanup.invoiceIds } }, select: { id: true } })
      : [];
    const allRefs = [...refIds, ...payments.map((p: any) => p.id)];
    const linkedJvs = allRefs.length
      ? await prisma.journalEntry.findMany({ where: { referenceId: { in: allRefs } }, select: { id: true } })
      : [];
    const jvIds = Array.from(new Set([...cleanup.jvIds, ...linkedJvs.map((j: any) => j.id)]));

    if (jvIds.length) {
      await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: jvIds } } });
      await prisma.journalEntry.deleteMany({ where: { id: { in: jvIds } } });
    }
    if (cleanup.invoiceIds.length) {
      await prisma.payment.deleteMany({ where: { invoiceId: { in: cleanup.invoiceIds } } });
      await prisma.financeInvoice.deleteMany({ where: { id: { in: cleanup.invoiceIds } } });
    }
    if (cleanup.invoiceReadyIds.length) {
      await prisma.invoiceReadyRecord.deleteMany({ where: { id: { in: cleanup.invoiceReadyIds } } });
    }
    if (cleanup.invoiceRequestIds.length) {
      await prisma.invoiceReadyRecord.deleteMany({ where: { source_key: { in: cleanup.invoiceRequestIds } } });
      await prisma.invoiceRequest.deleteMany({ where: { id: { in: cleanup.invoiceRequestIds } } });
    }
    if (cleanup.amendmentIds.length) {
      await prisma.projectAmendment.deleteMany({ where: { id: { in: cleanup.amendmentIds } } });
    }
    if (cleanup.projectIds.length) {
      await prisma.projectAudit.deleteMany({ where: { projectId: { in: cleanup.projectIds } } });
      await prisma.project.deleteMany({ where: { id: { in: cleanup.projectIds } } });
    }
    if (cleanup.contractIds.length) {
      await prisma.contractScopeRoute.deleteMany({ where: { contractId: { in: cleanup.contractIds } } });
      await prisma.contract.deleteMany({ where: { id: { in: cleanup.contractIds } } });
    }
    if (cleanup.proposalIds.length) {
      await prisma.proposal.deleteMany({ where: { id: { in: cleanup.proposalIds } } });
    }
    if (cleanup.rfqIds.length) {
      await prisma.rfq.deleteMany({ where: { id: { in: cleanup.rfqIds } } });
    }
    if (cleanup.clientIds.length) {
      await prisma.client.deleteMany({ where: { id: { in: cleanup.clientIds } } });
    }
    if (cleanup.poIds.length) {
      await prisma.grn.deleteMany({ where: { poId: { in: cleanup.poIds } } });
      await prisma.poItem.deleteMany({ where: { poId: { in: cleanup.poIds } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: cleanup.poIds } } });
    }
    if (cleanup.batchIds.length) {
      await prisma.payslip.deleteMany({ where: { batchId: { in: cleanup.batchIds } } });
      await prisma.payrollBatch.deleteMany({ where: { id: { in: cleanup.batchIds } } });
    }
    for (const snap of initialAccountBalances) {
      await prisma.account.update({ where: { id: snap.id }, data: { balance: snap.balance } }).catch(() => {});
    }
  } catch (err) {
    console.warn("Cleanup warning in workflow-integrity.test.ts:", err);
  }
});

describe("ERP Workflow Integrity & Control Guards", () => {
  it("blocks converting non-WON proposals and closes parent RFQ upon valid conversion", async () => {
    const suffix = Date.now().toString().slice(-5);
    const client = await prisma.client.create({
      data: { code: `CL-WF-${suffix}`, name: "Workflow Test Client", type: "CLIENT", status: "ACTIVE" },
    });
    cleanup.clientIds.push(client.id);

    const rfq = await prisma.rfq.create({
      data: { code: `RFQ-WF-${suffix}`, clientId: client.id, title: "Yanbu Pipefitters", status: "Proposal Preparation" },
    });
    cleanup.rfqIds.push(rfq.id);

    const proposal = await prisma.proposal.create({
      data: { code: `PROP-WF-${suffix}`, rfqId: rfq.id, clientId: client.id, title: "Yanbu Pipefitters Bid", value: 250000, status: "DRAFT" },
    });
    cleanup.proposalIds.push(proposal.id);

    // 1. Draft proposal cannot be converted
    const failRes = await fetch(`${baseUrl}/proposals/${proposal.id}/convert`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Admin"]}` },
    });
    expect(failRes.status).toBe(400);
    const failBody = await failRes.json();
    expect(failBody.code).toBe("PROPOSAL_NOT_WON");

    // 2. Mark proposal WON and convert -> creates DRAFT contract & closes RFQ as Closed Won
    await prisma.proposal.update({ where: { id: proposal.id }, data: { status: "WON" } });
    const okRes = await fetch(`${baseUrl}/proposals/${proposal.id}/convert`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Admin"]}` },
    });
    expect(okRes.status).toBe(200);
    const contract = await okRes.json();
    cleanup.contractIds.push(contract.id);
    expect(contract.status).toBe("DRAFT");

    const updatedRfq = await prisma.rfq.findUnique({ where: { id: rfq.id } });
    expect(updatedRfq.status).toBe("Closed Won");

    // 3. Sales Manager cannot approve contract via PUT
    const smApproveRes = await fetch(`${baseUrl}/contracts/${contract.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Sales Manager"]}` },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(smApproveRes.status).toBe(403);

    // 4. Scope routing blocked on DRAFT contract
    const draftRouteRes = await fetch(`${baseUrl}/contracts/${contract.id}/scope-routing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Admin"]}` },
      body: JSON.stringify({ category: "MANPOWER", department: "Manpower", allocatedValue: 100000 }),
    });
    expect(draftRouteRes.status).toBe(400);
    expect((await draftRouteRes.json()).code).toBe("CONTRACT_NOT_ACTIVE");

    // 5. Activate contract and verify allocation cap
    await prisma.contract.update({ where: { id: contract.id }, data: { status: "ACTIVE" } });
    const overCapRes = await fetch(`${baseUrl}/contracts/${contract.id}/scope-routing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Admin"]}` },
      body: JSON.stringify({ category: "MANPOWER", department: "Manpower", allocatedValue: 300000 }),
    });
    expect(overCapRes.status).toBe(400);
    expect((await overCapRes.json()).code).toBe("SCOPE_ALLOCATION_EXCEEDS_CONTRACT");
  });

  it("prevents invoice double-billing, duplicate issuance GL, paid cancellation, and allows Collector payments", async () => {
    const suffix = (Date.now() + 1).toString().slice(-5);
    const client = await prisma.client.create({
      data: { code: `CL-FIN-${suffix}`, name: "Finance Guard Client", type: "CLIENT", status: "ACTIVE" },
    });
    cleanup.clientIds.push(client.id);

    const project = await prisma.project.create({
      data: { code: `PRJ-FIN-${suffix}`, clientId: client.id, title: "Guard Project", status: "ACTIVE", contractValue: 100000 },
    });
    cleanup.projectIds.push(project.id);

    const reqRec = await prisma.invoiceRequest.create({
      data: { code: `BREQ-FIN-${suffix}`, projectId: project.id, amount: 10000, status: "PENDING", description: "Milestone 1" },
    });
    cleanup.invoiceRequestIds.push(reqRec.id);

    // Approve request -> generates InvoiceReadyRecord; re-approving returns 409
    const approve1 = await fetch(`${baseUrl}/invoice-requests/${reqRec.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Finance Manager"]}` },
    });
    expect(approve1.status).toBe(200);
    const approveBody = await approve1.json();
    const readyId = approveBody.invoiceReadyRecord.id;
    cleanup.invoiceReadyIds.push(readyId);

    const approve2 = await fetch(`${baseUrl}/invoice-requests/${reqRec.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Finance Manager"]}` },
    });
    expect(approve2.status).toBe(409);

    // Create invoice from InvoiceReadyRecord -> cross-links requestId & blocks second invoice from requestId
    const invRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ clientId: client.id, amount: 11500, invoiceReadyRecordId: readyId }),
    });
    expect(invRes.status).toBe(200);
    const inv = await invRes.json();
    cleanup.invoiceIds.push(inv.id);

    const dupInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ clientId: client.id, amount: 11500, requestId: reqRec.id }),
    });
    expect(dupInvRes.status).toBe(409);

    // Issue once -> succeeds; re-issue -> 409 ALREADY_ISSUED
    const issue1 = await fetch(`${baseUrl}/finance/invoices/${inv.id}/issue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Finance Manager"]}` },
    });
    expect(issue1.status).toBe(200);

    const issue2 = await fetch(`${baseUrl}/finance/invoices/${inv.id}/issue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Finance Manager"]}` },
    });
    expect(issue2.status).toBe(409);
    expect((await issue2.json()).code).toBe("ALREADY_ISSUED");

    // Collector can record payment
    const payRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Collector"]}` },
      body: JSON.stringify({ amount: 11500 }),
    });
    expect(payRes.status).toBe(200);

    // Paid invoice cannot be cancelled
    const cancelPaid = await fetch(`${baseUrl}/finance/invoices/${inv.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ cancelReason: "Mistake" }),
    });
    expect(cancelPaid.status).toBe(400);
    expect((await cancelPaid.json()).code).toBe("CANNOT_CANCEL_PAID_INVOICE");
  });

  it("enforces Procurement GRN guards, Finance Manager vendor-invoice approval RBAC, and GL idempotency", async () => {
    const suffix = (Date.now() + 2).toString().slice(-5);
    const po = await prisma.purchaseOrder.create({
      data: {
        code: `PO-WF-${suffix}`,
        supplierName: "Guard Supplier",
        totalAmount: 5000,
        status: "DRAFT",
        items: { create: [{ description: "Steel Plate", quantity: 10, unitPrice: 500, receivedQuantity: 0 }] },
      },
      include: { items: true },
    });
    cleanup.poIds.push(po.id);

    // GRN blocked on DRAFT PO
    const draftGrn = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Admin"]}` },
      body: JSON.stringify({ items: [{ itemId: po.items[0].id, receivedQuantity: 5 }] }),
    });
    expect(draftGrn.status).toBe(400);
    expect((await draftGrn.json()).code).toBe("INVALID_PO_STATUS_FOR_GRN");

    // Order PO -> over-receipt blocked; valid receipt succeeds
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: "ORDERED" } });
    const overGrn = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Admin"]}` },
      body: JSON.stringify({ items: [{ itemId: po.items[0].id, receivedQuantity: 15 }] }),
    });
    expect(overGrn.status).toBe(400);
    expect((await overGrn.json()).code).toBe("GRN_OVER_RECEIPT");

    const okGrn = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Admin"]}` },
      body: JSON.stringify({ items: [{ itemId: po.items[0].id, receivedQuantity: 10 }] }),
    });
    expect(okGrn.status).toBe(200);

    // Project Manager blocked from vendor invoice approval; Finance Manager allowed; duplicate blocked
    const pmApprove = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Project Manager"]}` },
      body: JSON.stringify({ invoiceNumber: `VINV-WF-${suffix}`, items: [{ poItemId: po.items[0].id, quantity: 10, unitPrice: 500 }] }),
    });
    expect(pmApprove.status).toBe(403);

    const apBefore = await prisma.account.findUnique({ where: { code: "2010" } });
    const fmApprove = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ invoiceNumber: `VINV-WF-${suffix}`, items: [{ poItemId: po.items[0].id, quantity: 10, unitPrice: 500 }] }),
    });
    expect(fmApprove.status).toBe(200);
    const apAfter = await prisma.account.findUnique({ where: { code: "2010" } });
    if (apBefore && apAfter) {
      expect(apAfter.balance).not.toBe(apBefore.balance);
    }

    const dupApprove = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ invoiceNumber: `VINV-WF-${suffix}`, items: [{ poItemId: po.items[0].id, quantity: 10, unitPrice: 500 }] }),
    });
    expect(dupApprove.status).toBe(409);
    expect((await dupApprove.json()).code).toBe("DUPLICATE_VENDOR_INVOICE");
  });

  it("enforces Payroll approval RBAC, idempotent GL posting, WPS draft guard, Amendment idempotency, and Audit RBAC", async () => {
    const suffix = (Date.now() + 3).toString().slice(-5);
    const batch = await prisma.payrollBatch.create({
      data: { code: `PB-WF-${suffix}`, name: "Guard Payroll", status: "DRAFT", totalAmount: 9000 },
    });
    cleanup.batchIds.push(batch.id);

    // WPS export blocked on DRAFT batch
    const draftSif = await fetch(`${baseUrl}/payroll/batches/${batch.id}/export-sif`, {
      headers: { Authorization: `Bearer ${tokens["HR / Payroll"]}` },
    });
    expect(draftSif.status).toBe(400);
    expect((await draftSif.json()).code).toBe("DRAFT_BATCH_EXPORT_BLOCKED");

    // HR / Payroll cannot approve own payroll batch; Finance Manager can
    const hrApprove = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["HR / Payroll"]}` },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(hrApprove.status).toBe(403);

    const fmApprove = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(fmApprove.status).toBe(200);

    // Paying twice posts only 1 GL entry
    const pay1 = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ status: "PAID" }),
    });
    expect(pay1.status).toBe(200);
    const pay2 = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens["Finance Manager"]}` },
      body: JSON.stringify({ status: "PAID" }),
    });
    expect(pay2.status).toBe(200);

    const payrollJvs = await prisma.journalEntry.findMany({
      where: { referenceType: "PAYROLL_BATCH", referenceId: batch.id },
    });
    expect(payrollJvs.length).toBe(1);

    // Project Amendment duplicate approval blocked
    const prj = await prisma.project.create({
      data: { code: `PRJ-AMD-${suffix}`, title: "Amendment Guard", status: "ACTIVE", contractValue: 50000 },
    });
    cleanup.projectIds.push(prj.id);
    const amd = await prisma.projectAmendment.create({
      data: { projectId: prj.id, code: `PAMD-WF-${suffix}`, type: "VARIATION", description: "Extra Scope", valueChange: 15000, status: "PENDING" },
    });
    cleanup.amendmentIds.push(amd.id);

    const amd1 = await fetch(`${baseUrl}/projects/${prj.id}/amendments/${amd.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Admin"]}` },
    });
    expect(amd1.status).toBe(200);

    const amd2 = await fetch(`${baseUrl}/projects/${prj.id}/amendments/${amd.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens["Admin"]}` },
    });
    expect(amd2.status).toBe(409);

    const updatedPrj = await prisma.project.findUnique({ where: { id: prj.id } });
    expect(updatedPrj.contractValue).toBe(65000);

    // Audit log RBAC: Viewer blocked (403), Sales Manager allowed (200)
    const viewerAudit = await fetch(`${baseUrl}/audit`, {
      headers: { Authorization: `Bearer ${tokens["Viewer"]}` },
    });
    expect(viewerAudit.status).toBe(403);

    const smAudit = await fetch(`${baseUrl}/audit`, {
      headers: { Authorization: `Bearer ${tokens["Sales Manager"]}` },
    });
    expect(smAudit.status).toBe(200);
  });
});
