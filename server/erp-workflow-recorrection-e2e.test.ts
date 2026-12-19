import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import clientsRouter from "./routes/clients";
import rfqsRouter from "./routes/rfqs";
import transactionsRouter from "./routes/transactions";
import proposalsRouter from "./routes/proposals";
import contractsRouter from "./routes/contracts";
import salesRouter from "./routes/sales";
import projectsRouter from "./routes/projects";
import { projectRequisitionsRouter } from "./routes/project-requisitions";
import fleetRouter from "./routes/fleet";
import materialsRouter from "./routes/materials";
import financeRouter from "./routes/finance";
import invoiceRequestsRouter from "./routes/invoice_requests";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { SiteRequisitionService } from "./modules/procurement/site-requisition.service";

function signAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role, amr: ["pwd"] },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "2h" }
  )}`;
}

describe("End-to-End ERP Workflow Recorrection (Waves R1-R3 & M40)", () => {
  let server: Server;
  let baseUrl = "";
  const suffix = `REC${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let teamLeadUser: any;
  let salesUser: any;
  let financeUser: any;
  let adminAuth = "";
  let teamLeadAuth = "";
  let salesAuth = "";
  let financeAuth = "";

  const cleanup = {
    clientIds: [] as string[],
    rfqIds: [] as string[],
    txIds: [] as string[],
    proposalIds: [] as string[],
    contractIds: [] as string[],
    salesOrderIds: [] as string[],
    projectIds: [] as string[],
    reqIds: [] as string[],
    mpReqIds: [] as string[],
    smrIds: [] as string[],
    poIds: [] as string[],
    invReqIds: [] as string[],
    irrIds: [] as string[],
    invoiceIds: [] as string[],
    cblIds: [] as string[],
    jvIds: [] as string[],
    materialIds: [] as string[],
    equipmentIds: [] as string[],
    userIds: [] as string[],
  };

  async function api(method: string, path: string, body?: any, auth = adminAuth, extraHeaders?: Record<string, string>) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: auth, ...(extraHeaders || {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, data: json };
  }

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/clients", authenticateToken, clientsRouter);
    app.use("/api/rfqs", authenticateToken, rfqsRouter);
    app.use("/api/transactions", authenticateToken, transactionsRouter);
    app.use("/api/proposals", authenticateToken, proposalsRouter);
    app.use("/api/contracts", authenticateToken, contractsRouter);
    app.use("/api/sales", authenticateToken, salesRouter);
    app.use("/api/projects", authenticateToken, projectsRouter);
    app.use("/api/projects", authenticateToken, projectRequisitionsRouter);
    app.use("/api/fleet", authenticateToken, fleetRouter);
    app.use("/api/materials", authenticateToken, materialsRouter);
    app.use("/api/finance", authenticateToken, financeRouter);
    app.use("/api/invoice-requests", authenticateToken, invoiceRequestsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.create({
      data: { email: `admin-${suffix}@gcm.test`, name: "Rec Admin", role: "Admin", passwordHash: "h" },
    });
    teamLeadUser = await prisma.user.create({
      data: { email: `lead-${suffix}@gcm.test`, name: "Rec TeamLead", role: "Team Lead", passwordHash: "h" },
    });
    salesUser = await prisma.user.create({
      data: { email: `sales-${suffix}@gcm.test`, name: "Rec Sales", role: "Sales Manager", passwordHash: "h" },
    });
    financeUser = await prisma.user.create({
      data: { email: `fin-${suffix}@gcm.test`, name: "Rec Finance", role: "Finance Manager", passwordHash: "h" },
    });
    cleanup.userIds.push(adminUser.id, teamLeadUser.id, salesUser.id, financeUser.id);
    adminAuth = signAuth(adminUser);
    teamLeadAuth = signAuth(teamLeadUser);
    salesAuth = signAuth(salesUser);
    financeAuth = signAuth(financeUser);
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      if (cleanup.cblIds.length) {
        await prisma.contractBillingLedger.deleteMany({ where: { id: { in: cleanup.cblIds } } });
      }
      if (cleanup.invoiceIds.length) {
        await prisma.contractBillingLedger.deleteMany({ where: { invoiceId: { in: cleanup.invoiceIds } } });
        await prisma.fiscalDocument.deleteMany({ where: { invoiceId: { in: cleanup.invoiceIds } } });
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: { in: cleanup.invoiceIds } } });
        await prisma.payment.deleteMany({ where: { invoiceId: { in: cleanup.invoiceIds } } });
        await prisma.financeInvoice.deleteMany({ where: { id: { in: cleanup.invoiceIds } } });
      }
      if (cleanup.irrIds.length) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { id: { in: cleanup.irrIds } } });
      }
      if (cleanup.invReqIds.length) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { source_key: { in: cleanup.invReqIds } } });
        await prisma.invoiceRequest.deleteMany({ where: { id: { in: cleanup.invReqIds } } });
      }
      if (cleanup.jvIds.length) {
        const uniq = Array.from(new Set(cleanup.jvIds));
        const jvLines = await prisma.journalEntryLine.findMany({
          where: { journalEntryId: { in: uniq } },
          include: { account: true },
        });
        for (const ln of jvLines) {
          const isDebitNormal = ["ASSET", "EXPENSE"].includes(ln.account.type);
          const delta = isDebitNormal ? ln.debit - ln.credit : ln.credit - ln.debit;
          const nextBal = Math.round(((ln.account.balance - delta) + Number.EPSILON) * 100) / 100;
          await prisma.account.update({ where: { id: ln.accountId }, data: { balance: nextBal } });
        }
        await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: uniq } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: uniq } } });
      }
      if (cleanup.poIds.length) {
        await prisma.poItem.deleteMany({ where: { poId: { in: cleanup.poIds } } });
        await prisma.purchaseOrder.deleteMany({ where: { id: { in: cleanup.poIds } } });
      }
      if (cleanup.smrIds.length) {
        await prisma.siteMaterialRequisitionItem.deleteMany({ where: { requisitionId: { in: cleanup.smrIds } } });
        await prisma.siteMaterialRequisition.deleteMany({ where: { id: { in: cleanup.smrIds } } });
      }
      if (cleanup.reqIds.length) {
        await prisma.projectRequisition.deleteMany({ where: { id: { in: cleanup.reqIds } } });
      }
      if (cleanup.mpReqIds.length) {
        await prisma.manpowerRequirementLine.deleteMany({ where: { manpower_requirement_id: { in: cleanup.mpReqIds } } });
        await prisma.manpowerRequirement.deleteMany({ where: { id: { in: cleanup.mpReqIds } } });
      }
      if (cleanup.equipmentIds.length) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { source_module: "EQUIPMENT", contractId: { in: cleanup.contractIds } } });
        await prisma.equipmentUsage.deleteMany({ where: { equipmentId: { in: cleanup.equipmentIds } } });
        await prisma.equipmentAssignment.deleteMany({ where: { equipmentId: { in: cleanup.equipmentIds } } });
        await prisma.equipment.deleteMany({ where: { id: { in: cleanup.equipmentIds } } });
      }
      if (cleanup.salesOrderIds.length) {
        await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: { in: cleanup.salesOrderIds } } });
        await prisma.salesOrder.deleteMany({ where: { id: { in: cleanup.salesOrderIds } } });
      }
      if (cleanup.projectIds.length) {
        await prisma.projectCost.deleteMany({ where: { projectId: { in: cleanup.projectIds } } });
        await prisma.project.deleteMany({ where: { id: { in: cleanup.projectIds } } });
      }
      if (cleanup.contractIds.length) {
        const mprs = await prisma.manpowerRequirement.findMany({ where: { contract_id: { in: cleanup.contractIds } }, select: { id: true } });
        if (mprs.length) {
          await prisma.manpowerRequirementLine.deleteMany({ where: { manpower_requirement_id: { in: mprs.map((m) => m.id) } } });
          await prisma.manpowerRequirement.deleteMany({ where: { id: { in: mprs.map((m) => m.id) } } });
        }
        await prisma.contractBillingLedger.deleteMany({ where: { contractId: { in: cleanup.contractIds } } });
        await prisma.invoiceReadyRecord.deleteMany({ where: { contractId: { in: cleanup.contractIds } } });
        await prisma.contractScopeRoute.deleteMany({ where: { contractId: { in: cleanup.contractIds } } });
        await prisma.contract.deleteMany({ where: { id: { in: cleanup.contractIds } } });
      }
      if (cleanup.txIds.length) {
        await prisma.transactionLineItem.deleteMany({ where: { transactionId: { in: cleanup.txIds } } });
        await prisma.transactionFinancialSummary.deleteMany({ where: { transactionId: { in: cleanup.txIds } } });
        await prisma.transactionTerms.deleteMany({ where: { transactionId: { in: cleanup.txIds } } });
        await prisma.transactionParty.deleteMany({ where: { transactionId: { in: cleanup.txIds } } });
        await prisma.transactionVersion.deleteMany({ where: { transactionId: { in: cleanup.txIds } } });
        await prisma.transactionHeader.deleteMany({ where: { id: { in: cleanup.txIds } } });
      }
      if (cleanup.proposalIds.length) {
        await prisma.proposalApproval.deleteMany({ where: { proposalId: { in: cleanup.proposalIds } } });
        await prisma.proposalVersion.deleteMany({ where: { proposalId: { in: cleanup.proposalIds } } });
        await prisma.proposalFollowUp.deleteMany({ where: { proposalId: { in: cleanup.proposalIds } } });
        await prisma.proposal.deleteMany({ where: { id: { in: cleanup.proposalIds } } });
      }
      if (cleanup.rfqIds.length) {
        await prisma.rfq.deleteMany({ where: { id: { in: cleanup.rfqIds } } });
      }
      if (cleanup.materialIds.length) {
        await prisma.materialMovement.deleteMany({ where: { materialId: { in: cleanup.materialIds } } });
        await prisma.warehouseStock.deleteMany({ where: { materialId: { in: cleanup.materialIds } } });
        await prisma.material.deleteMany({ where: { id: { in: cleanup.materialIds } } });
      }
      if (cleanup.clientIds.length) {
        await prisma.client.deleteMany({ where: { id: { in: cleanup.clientIds } } });
      }
      if (cleanup.userIds.length) {
        await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
      }
    } catch (e) {
      console.warn("Cleanup warning:", e);
    }
  });

  it("1. Verifies Commercial Funnel Recorrection: SUBCONTRACTOR + comma creditLimit -> RFQ -> Quote back-link -> Dual Proposal Approval -> Submit -> WON (no 400 deadlock) -> Contract M40 metadata -> SalesOrder", async () => {
    // R1.6: Create SUBCONTRACTOR partner & CLIENT with comma-formatted creditLimit
    const subRes = await api("POST", "/api/clients", {
      name: `Subcontractor Co ${suffix}`,
      type: "SUBCONTRACTOR",
      city: "Yanbu",
    });
    expect(subRes.status).toBe(200);
    expect(subRes.data.type).toBe("SUBCONTRACTOR");
    cleanup.clientIds.push(subRes.data.id);

    const uniq6 = suffix.replace(/\D/g, "").padStart(6, "1").slice(-6);
    const cliRes = await api("POST", "/api/clients", {
      name: `Aramco Industrial ${suffix}`,
      type: "CLIENT",
      vatNumber: `3100000${uniq6}03`,
      crNumber: `1010${uniq6}`,
      street: "Industrial Blvd",
      buildingNumber: "4321",
      city: "Yanbu",
      postalZone: "46421",
      country: "SA",
      creditLimit: "250,000",
    });
    expect(cliRes.status).toBe(200);
    expect(cliRes.data.creditLimit).toBe(250000);
    cleanup.clientIds.push(cliRes.data.id);
    const client = cliRes.data;

    // Create RFQ -> Review (SoD: admin approves sales's RFQ)
    const rfqRes = await api("POST", "/api/rfqs", {
      clientId: client.id,
      enquiryCategory: "PROJECT",
      projectDiscipline: "CIVIL",
      title: `Civil Substation Expansion ${suffix}`,
      description: "Full civil EPC scope",
    }, salesAuth);
    expect(rfqRes.status).toBe(200);
    cleanup.rfqIds.push(rfqRes.data.id);

    const revRes = await api("POST", `/api/rfqs/${rfqRes.data.id}/review`, { action: "Accept" }, adminAuth);
    expect(revRes.status).toBe(200);

    // Create BoQ Quote linked to RFQ, then call POST /api/rfqs/:id/create-proposal -> verify TransactionHeader.proposalId back-linked!
    const txRes = await api("POST", `/api/rfqs/${rfqRes.data.id}/transaction`, { subject: `BoQ ${suffix}` }, salesAuth);
    expect(txRes.status).toBe(201);
    cleanup.txIds.push(txRes.data.id);

    await api("POST", `/api/transactions/${txRes.data.id}/line-items`, {
      description: "Concrete Foundation Lot",
      quantity: 1,
      unit: "LOT",
      costPricePerUnitExVat: 80000,
      sellingPricePerUnitExVat: 100000,
    }, salesAuth);

    const missing=await api("POST",`/api/rfqs/${rfqRes.data.id}/create-proposal`,{},salesAuth);
    expect(missing.status).toBe(400);
    expect(missing.data.code).toBe("INVALID_MATERIAL");
    const service=await prisma.material.create({data:{name:"Concrete Foundation Lot",code:"QUOTED-LOT-"+suffix,itemType:"SERVICE",unitCost:80000}});
    cleanup.materialIds.push(service.id);
    await prisma.transactionLineItem.updateMany({where:{transactionId:txRes.data.id},data:{materialId:service.id}});
    const propCreateRes = await api("POST", `/api/rfqs/${rfqRes.data.id}/create-proposal`, {}, salesAuth);
    expect(propCreateRes.status).toBe(200);
    const proposal = propCreateRes.data;
    cleanup.proposalIds.push(proposal.id);
    expect(proposal.value).toBe(100000);

    const linkedTx = await prisma.transactionHeader.findUnique({ where: { id: txRes.data.id } });
    expect(linkedTx?.proposalId).toBe(proposal.id);

    // Upload Final Locked ProposalVersion -> opens Dual-Role Proposal Approval slots (Team Lead + Admin)
    const upFinal = await api("POST", `/api/proposals/${proposal.id}/upload-final`, {
      fileName: `Proposal-${suffix}.pdf`,
      fileUrl: `/uploads/Proposal-${suffix}.pdf`,
      notes: "Final locked tender",
    }, salesAuth);
    expect(upFinal.status).toBe(200);

    const tlApp = await api("POST", `/api/proposals/${proposal.id}/approve`, {
      approvalRole: "Team Lead",
      status: "Approved",
      comments: "Tech OK",
    }, teamLeadAuth);
    expect(tlApp.status).toBe(200);
    const admApp = await api("POST", `/api/proposals/${proposal.id}/approve`, {
      approvalRole: "Admin",
      status: "Approved",
      comments: "Commercial OK",
    }, adminAuth);
    expect(admApp.status).toBe(200);

    // R1.2: Submit via POST /api/proposals/:id/submit with channel, recipient, notes
    const subProp = await api("POST", `/api/proposals/${proposal.id}/submit`, {
      submissionChannel: "Portal",
      submissionRecipient: "Procurement Desk",
      notes: "Uploaded via client portal",
    }, salesAuth);
    expect(subProp.status).toBe(200);
    expect(subProp.data.status).toBe("SUBMITTED");

    // R1.1: Mark WON with awardReference + clientPoNumber + notes -> MUST SUCCEED (no 400 deadlock!)
    const wonRes = await api("PUT", `/api/proposals/${proposal.id}`, {
      status: "WON",
      awardReference: `AWD-${suffix}`,
      clientPoNumber: `CPO-${suffix}`,
      awardNotes: "Client issued formal Letter of Award",
      notes: "Client issued formal Letter of Award",
    }, salesAuth);
    expect(wonRes.status).toBe(200);
    expect(wonRes.data.status).toBe("WON");

    // Convert WON Proposal -> Contract, then persist M40 Contract metadata (startDate, endDate, description, rejectReason)
    const convRes = await api("POST", `/api/proposals/${proposal.id}/convert`, { type: "Project" }, salesAuth);
    expect(convRes.status).toBe(200);
    const contract = convRes.data;
    cleanup.contractIds.push(contract.id);

    const contractPath = `/api/contracts/${contract.id}`;
    expect((await api("PUT", contractPath, {status:"ACTIVE",startDate:"2026-01-01",endDate:"2026-12-31"}, adminAuth)).status).toBe(400);
    expect((await api("PUT", contractPath, {value:contract.value+1}, adminAuth)).status).toBe(400);
    expect((await api("PUT", contractPath, {status:"PENDING_APPROVAL"}, salesAuth)).status).toBe(200);
    expect((await api("PUT", contractPath, {status:"APPROVED"}, adminAuth)).status).toBe(200);
    const updContract = await api("PUT", `/api/contracts/${contract.id}`, {
      description: "Civil Substation EPC Master Agreement",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      status: "ACTIVE",
    }, adminAuth);
    expect(updContract.status).toBe(200);
    expect(updContract.data.status).toBe("ACTIVE");
    expect(updContract.data.description).toBe("Civil Substation EPC Master Agreement");
    expect(updContract.data.startDate).toContain("2026-01-01");
    expect(updContract.data.endDate).toContain("2026-12-31");

    // R1.8: Convert WON Proposal to itemized SalesOrder & verify contractId linkage
    const soFromProp = await api("POST", `/api/sales/orders/from-proposal/${proposal.id}`, {
      clientPoNumber: `CPO-${suffix}`,
    }, salesAuth);
    expect(soFromProp.status).toBe(201);
    cleanup.salesOrderIds.push(soFromProp.data.id);
    expect(soFromProp.data.items).toHaveLength(1);
    expect(soFromProp.data.items[0].description).toBe("Concrete Foundation Lot");

    const lot = await prisma.material.create({data:{code:`LOT-${suffix}`,name:"Contract Material Supply Lot",unitCost:500}});
    cleanup.materialIds.push(lot.id);
    const soDirectContract = await api("POST", "/api/sales/orders", {
      clientId: client.id,
      contractId: contract.id,
      items: [{ materialId: lot.id, description: "Contract Material Supply Lot", quantity: 2, unitPrice: 1000 }],
    }, salesAuth);
    expect(soDirectContract.status).toBe(201);
    cleanup.salesOrderIds.push(soDirectContract.data.id);
    expect(soDirectContract.data.contractId).toBe(contract.id);
  });

  it("2. Verifies R1.4 FIDIC GL & ContractBillingLedger Execution (Retention 1260 + Advance Recovery 2150 + Balanced GL)", async () => {
    const clientId = cleanup.clientIds[1];
    const contractId = cleanup.contractIds[0];

    const projRes = await api("POST", "/api/projects", {
      title: `FIDIC Substation Project ${suffix}`,
      clientId,
      contractId,
      contractValue: 100000,
      estimatedCost: 70000,
      billingModel: "LUMP_SUM_IPC",
    }, adminAuth);
    expect(projRes.status).toBe(201);
    const project = projRes.data;
    cleanup.projectIds.push(project.id);

    // Step 2a: Create & Approve ADVANCE_PAYMENT (SAR 20,000) so advance recovery is authorized under FIDIC rules
    const advReqRes = await api("POST", `/api/projects/${project.id}/billing`, {
      requestType: "ADVANCE_PAYMENT",
      description: `Mobilization Advance ${suffix}`,
      amount: 20000,
    }, adminAuth);
    expect([200, 201]).toContain(advReqRes.status);
    cleanup.invReqIds.push(advReqRes.data.id);
    const advApp = await api("POST", `/api/invoice-requests/${advReqRes.data.id}/approve`, {}, financeAuth);
    expect(advApp.status).toBe(200);

    // Step 2b: Create FIDIC Progress IPC Claim with Retention (10,000) & Advance Recovery (5,000)
    const ipcRes = await api("POST", `/api/projects/${project.id}/ipc`, {
      description: `IPC-1 ${suffix}`,
      cumulativeWorkVal: 100000,
      retentionRate: 10,
      advanceDeducted: 5000,
    }, adminAuth);
    expect([200, 201]).toContain(ipcRes.status);
    const invReq = ipcRes.data;
    cleanup.invReqIds.push(invReq.id);

    // Approve claim (SoD: Finance Manager approves Sales Manager's claim)
    const appClaim = await api("POST", `/api/invoice-requests/${invReq.id}/approve`, {}, financeAuth);
    expect(appClaim.status).toBe(200);

    // Create Draft FinanceInvoice from approved InvoiceRequest
    const invCreate = await api("POST", "/api/finance/invoices", {
      requestId: invReq.id,
      clientId,
      projectId: project.id,
      amount: 85000,
    }, financeAuth);
    expect([200, 201]).toContain(invCreate.status);
    const inv = invCreate.data;
    cleanup.invoiceIds.push(inv.id);

    // Issue ZATCA Invoice -> MUST trigger postInvoiceClearedAndIssued (FIDIC GL + ContractBillingLedger!)
    const issueRes = await api("POST", `/api/finance/invoices/${inv.id}/issue`, {}, financeAuth);
    expect(issueRes.status).toBe(200);
    const jv = issueRes.data.journalEntry;
    expect(jv).toBeTruthy();
    cleanup.jvIds.push(jv.id);

    // Verify balanced GL + Retention 1260 + Advance Recovery 2150 + Revenue 4010!
    expect(jv.totalDebit).toBe(jv.totalCredit);
    const accCodes = jv.lines.map((l: any) => l.account.code);
    expect(accCodes).toContain("1200");
    expect(accCodes).toContain("1260"); // Contract Retention Receivable
    expect(accCodes).toContain("2150"); // Customer Advance Recovery
    expect(accCodes).toContain("4010"); // Gross Work Revenue
    expect(accCodes).toContain("2050"); // Output VAT

    const retentionLine = jv.lines.find((l: any) => l.account.code === "1260");
    const advanceLine = jv.lines.find((l: any) => l.account.code === "2150");
    expect(retentionLine.debit).toBe(10000);
    expect(advanceLine.debit).toBe(5000);

    // Verify ContractBillingLedger row was created automatically!
    const cbl = await prisma.contractBillingLedger.findFirst({ where: { invoiceId: inv.id } });
    expect(cbl).toBeTruthy();
    expect(cbl?.contractId).toBe(contractId);
    expect(cbl?.retentionHeld).toBe(10000);
    if (cbl) cleanup.cblIds.push(cbl.id);
  });

  it("3. Verifies R2.3 (SMR->PO materialId), R2.5 (Project Manpower Requisition Rates), R2.6 (Fleet Rental IRR contractId), & R2.7 (Materials sellingPrice/VAT)", async () => {
    const clientId = cleanup.clientIds[1];
    const contractId = cleanup.contractIds[0];
    const projectId = cleanup.projectIds[0];

    // R2.7: Material SKU persists sellingPrice & taxCategoryCode 'Z' (vatRate = 0)
    const matRes = await api("POST", "/api/materials", {
      code: `MAT-${suffix}`,
      name: `Zero Rated Export Cable ${suffix}`,
      unit: "MTR",
      quantity: 0,
      unitCost: 80,
      sellingPrice: 110,
      taxCategoryCode: "Z",
    });
    expect([200, 201]).toContain(matRes.status);
    cleanup.materialIds.push(matRes.data.id);
    expect(matRes.data.sellingPrice).toBe(110);
    expect(matRes.data.taxCategoryCode).toBe("Z");
    expect(matRes.data.vatRate).toBe(0);

    // R2.3: SMR -> PO preserves materialId on PoItem
    const smr = await SiteRequisitionService.createRequisition({
      projectId,
      requestedBy: "Site Engineer",
      items: [{ materialId: matRes.data.id, description: matRes.data.name, quantity: 5, unit: "MTR", estimatedCost: 80 }],
    });
    cleanup.smrIds.push(smr.id);
    await SiteRequisitionService.approveRequisition(smr.id, "Admin");
    const po = await SiteRequisitionService.createPurchaseOrderFromRequisition({
      requisitionId: smr.id,
      supplierName: `Supplier ${suffix}`,
      role: "Admin",
    });
    cleanup.poIds.push(po.id);
    const poItems = await prisma.poItem.findMany({ where: { poId: po.id } });
    expect(poItems[0].materialId).toBe(matRes.data.id);

    // R2.5: Project Manpower Requisition preserves estimatedCost / clientRate (not 0!)
    const mpReqRes = await api("POST", `/api/projects/${projectId}/requisitions`, {
      kind: "MANPOWER",
      fulfilmentMode: "DEPARTMENT",
      title: `Electrical Crew ${suffix}`,
      startDate: "2026-06-01",
      notes: "Need certified electricians",
      items: [{ description: "Electrician", quantity: 3, unit: "PERSON", estimatedCost: 45, clientRate: 75 }],
    }, adminAuth, { "Idempotency-Key": `REQ-${suffix}-01` });
    expect(mpReqRes.status).toBe(201);
    cleanup.reqIds.push(mpReqRes.data.id);
    if (mpReqRes.data.manpowerRequirementId) {
      cleanup.mpReqIds.push(mpReqRes.data.manpowerRequirementId);
      const lines = await prisma.manpowerRequirementLine.findMany({
        where: { manpower_requirement_id: mpReqRes.data.manpowerRequirementId },
      });
      expect(lines[0].default_worker_cost_rate).toBe(45);
      expect(lines[0].client_regular_rate).toBe(75);
    }

    // R2.6: Fleet RENTAL Usage approval propagates rentalAssignment.contractId onto InvoiceReadyRecord
    const eq = await prisma.equipment.create({
      data: {
        code: `EQ-${suffix}`,
        name: `Mobile Crane 50T ${suffix}`,
        type: "Lifting & Cranes",
        ownershipType: "OWNED",
        status: "AVAILABLE",
        dailyRate: 2000,
        internalCostRate: 1200,
        istimaraExpiry: new Date("2028-12-31"),
        insuranceExpiry: new Date("2028-12-31"),
        tuvCertExpiry: new Date("2028-12-31"),
      },
    });
    cleanup.equipmentIds.push(eq.id);

    const assignRes = await api("POST", "/api/fleet/assignments", {
      equipmentId: eq.id,
      assignmentType: "RENTAL",
      clientId,
      contractId,
      startDate: "2026-06-01",
      dailyRate: 2000,
    }, adminAuth);
    expect(assignRes.status).toBe(201);

    const usageRes = await api("POST", "/api/fleet/usage", {
      equipmentId: eq.id,
      assignmentId: assignRes.data.id,
      date: "2026-06-02",
      hoursUsed: 8,
      status: "SUBMITTED",
    }, adminAuth);
    expect([200, 201]).toContain(usageRes.status);

    expect(usageRes.data.pricingSnapshot).toBeUndefined();
    const revised = await api("PUT", `/api/fleet/usage/${usageRes.data.id}`, {hoursUsed:4}, adminAuth);
    expect(revised.status).toBe(200);
    const saved = await prisma.equipmentUsage.findUniqueOrThrow({where:{id:usageRes.data.id}});
    expect(saved.billableAmount).toBe(1000);
    const selfApproval = await api("PUT", `/api/fleet/usage/${usageRes.data.id}`, { status: "INVOICE_READY" }, adminAuth);
    expect(selfApproval.status).toBe(403);
    const approveUsage = await api("PUT", `/api/fleet/usage/${usageRes.data.id}`, { status: "INVOICE_READY" }, financeAuth);
    expect(approveUsage.status).toBe(200);

    const fleetIrr = await prisma.invoiceReadyRecord.findFirst({
      where: { source_module: "EQUIPMENT", contractId },
    });
    expect(fleetIrr).toBeTruthy();
    expect(fleetIrr?.contractId).toBe(contractId);
    if (fleetIrr) cleanup.irrIds.push(fleetIrr.id);
  });
});
