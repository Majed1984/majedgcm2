import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { JWT_SECRET } from "./utils";
import { withProjectAccess } from "./services/project-access";
import apiRouter from "./routes/api/index";
import projectsRouter from "./routes/projects";
import financeRouter from "./routes/finance";
import fleetRouter from "./routes/fleet";
import materialsRouter from "./routes/materials";
import procurementRouter from "./routes/procurement";
import { AccountingAutomationService } from "./services/accounting-automation.service";

const makeToken = (user: { id: string; email: string; role: string; name: string }) =>
  `Bearer ${jwt.sign(user, JWT_SECRET, { expiresIn: "1h" })}`;

describe("Projects Waves P3 & P4 (Migrations M30-M31): Stabilizer, SOCPA IPC GL, BOQ, 3D VOs & 4-Column Cost Control", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `P34-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let pmUser: any;
  let financeUser: any;
  let teamLeadUser: any;

  let adminToken = "";
  let pmToken = "";
  let financeToken = "";
  let teamLeadToken = "";

  let client: any;
  let contract: any;
  let project: any;
  let milestone: any;
  let stage: any;

  const createdIds = {
    projectIds: [] as string[],
    contractIds: [] as string[],
    clientIds: [] as string[],
    userIds: [] as string[],
    equipmentIds: [] as string[],
    materialIds: [] as string[],
    poIds: [] as string[],
  };

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.create({
      data: { email: `admin-${suffix}@test.local`, passwordHash: "x", name: "Admin P34", role: "Admin", isActive: true },
    });
    pmUser = await prisma.user.create({
      data: { email: `pm-${suffix}@test.local`, passwordHash: "x", name: "PM P34", role: "Project Manager", isActive: true },
    });
    financeUser = await prisma.user.create({
      data: { email: `fin-${suffix}@test.local`, passwordHash: "x", name: "Finance P34", role: "Finance Manager", isActive: true },
    });
    teamLeadUser = await prisma.user.create({
      data: { email: `tl-${suffix}@test.local`, passwordHash: "x", name: "Team Lead P34", role: "Team Lead", isActive: true },
    });
    createdIds.userIds.push(adminUser.id, pmUser.id, financeUser.id, teamLeadUser.id);

    adminToken = makeToken(adminUser);
    pmToken = makeToken(pmUser);
    financeToken = makeToken(financeUser);
    teamLeadToken = makeToken(teamLeadUser);

    client = await prisma.client.create({
      data: { code: `CLI-${suffix}`, name: `Aramco P34 Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    createdIds.clientIds.push(client.id);

    contract = await prisma.contract.create({
      data: {
        code: `CTR-${suffix}`,
        title: `Lump Sum Contract ${suffix}`,
        clientId: client.id,
        value: 1000000,
        status: "ACTIVE",
      },
    });
    createdIds.contractIds.push(contract.id);

    // Mount apiRouter BEFORE projectsRouter — exact production mount order to prove P0-1 shadow is fixed!
    const app = express();
    app.use(express.json({ limit: "15mb" }));
    app.use((req, _res, next) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith("Bearer ")) {
        const decoded: any = jwt.verify(auth.slice(7), JWT_SECRET);
        (req as any).user = decoded;
        return withProjectAccess(decoded, next);
      }
      next();
    });
    app.use("/api", apiRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/materials", materialsRouter);
    app.use("/api/procurement", procurementRouter);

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
    try {
      for (const pid of createdIds.projectIds) {
        const invoices = await prisma.financeInvoice.findMany({ where: { request: { projectId: pid } }, select: { id: true } });
        const invIds = invoices.map((i) => i.id);
        if (invIds.length) {
          await prisma.contractBillingLedger.deleteMany({ where: { invoiceId: { in: invIds } } });
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "INVOICE", referenceId: { in: invIds } } } });
          await prisma.journalEntry.deleteMany({ where: { referenceType: "INVOICE", referenceId: { in: invIds } } });
          await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
          await prisma.financeInvoice.deleteMany({ where: { id: { in: invIds } } });
        }
        await prisma.invoiceReadyRecord.deleteMany({ where: { projectId: pid } });
        await prisma.boqMeasurement.deleteMany({ where: { projectId: pid } });
        await prisma.boqItem.deleteMany({ where: { projectId: pid } });
        await prisma.invoiceRequest.deleteMany({ where: { projectId: pid } });
        await prisma.equipmentUsage.deleteMany({ where: { projectId: pid } });
        await prisma.equipmentAssignment.deleteMany({ where: { projectId: pid } });
        await prisma.materialMovement.deleteMany({ where: { projectId: pid } });
        await prisma.projectCost.deleteMany({ where: { projectId: pid } });
        await prisma.projectAmendment.deleteMany({ where: { projectId: pid } });
        await prisma.projectControlRecord.deleteMany({ where: { projectId: pid } });
        await prisma.projectMembership.deleteMany({ where: { projectId: pid } });
        const pos = await prisma.purchaseOrder.findMany({ where: { projectId: pid }, select: { id: true } });
        const poIdList = pos.map((p) => p.id);
        if (poIdList.length) {
          await prisma.grn.deleteMany({ where: { poId: { in: poIdList } } });
          await prisma.poItem.deleteMany({ where: { poId: { in: poIdList } } });
          await prisma.purchaseOrder.deleteMany({ where: { id: { in: poIdList } } });
        }
        await prisma.project.deleteMany({ where: { id: pid } });
      }
      if (createdIds.equipmentIds.length) {
        await prisma.equipment.deleteMany({ where: { id: { in: createdIds.equipmentIds } } });
      }
      if (createdIds.materialIds.length) {
        await prisma.warehouseStock.deleteMany({ where: { materialId: { in: createdIds.materialIds } } });
        await prisma.material.deleteMany({ where: { id: { in: createdIds.materialIds } } });
      }
      if (createdIds.contractIds.length) {
        await prisma.contractBillingLedger.deleteMany({ where: { contractId: { in: createdIds.contractIds } } });
        await prisma.contract.deleteMany({ where: { id: { in: createdIds.contractIds } } });
      }
      if (createdIds.clientIds.length) {
        await prisma.client.deleteMany({ where: { id: { in: createdIds.clientIds } } });
      }
      if (createdIds.userIds.length) {
        await prisma.user.deleteMany({ where: { id: { in: createdIds.userIds } } });
      }
    } catch {
      // ignore teardown errors
    }
  });

  it("1. Creates LUMP_SUM_IPC project with PM FK, fixes P0-1 IPC shadowing, P0-4/P0-5 workspaces, P0-6 PM masking, and blocks Team Lead financial mutations", async () => {
    const createRes = await fetch(`${baseUrl}/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({
        code: `PRJ-${suffix}`,
        title: `Wave P3/P4 Industrial Plant ${suffix}`,
        contractId: contract.id,
        clientId: client.id,
        projectManagerId: pmUser.id,
        billingModel: "LUMP_SUM_IPC",
        status: "PLANNED",
        startDate: "2026-01-01",
        targetEndDate: "2026-10-01",
        contractValue: 1000000,
        estimatedCost: 700000,
      }),
    });
    expect(createRes.status).toBe(201);
    project = await createRes.json();
    createdIds.projectIds.push(project.id);
    expect(project.billingModel).toBe("LUMP_SUM_IPC");
    expect(project.projectManagerId).toBe(pmUser.id);
    expect(project.projectManager).toBe(pmUser.name);

    const assigned=await prisma.projectMembership.findUniqueOrThrow({
      where:{userId_projectId:{userId:pmUser.id,projectId:project.id}}
    });
    expect(assigned.assignedBy).toBe(adminUser.id);

    // Create Milestone + Stage
    milestone = await prisma.milestone.create({
      data: { code: `MS-${suffix}`, projectId: project.id, name: "Civil & Structural", weight: 100, estimatedValue: 1000000, estimatedCost: 700000 },
    });
    stage = await prisma.stage.create({
      data: { code: `STG-${suffix}`, milestoneId: milestone.id, name: "Foundations", weight: 100, estMaterials: 400000, estEquipment: 200000, estManpower: 100000 },
    });

    // Team Lead (masked 'projects') MUST be blocked (403) from creating costs, IPCs, or amendments
    const tlCostRes = await fetch(`${baseUrl}/projects/${project.id}/costs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: teamLeadToken },
      body: JSON.stringify({ category: "MATERIALS", description: "Unauthorized cost", quantity: 1, unitCost: 500, isActual: true }),
    });
    expect(tlCostRes.status).toBe(403);

    const tlVoRes = await fetch(`${baseUrl}/projects/${project.id}/amendments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: teamLeadToken },
      body: JSON.stringify({ type: "VARIATION_ORDER", description: "Unauthorized VO", valueChange: 1000 }),
    });
    expect(tlVoRes.status).toBe(403);

    // P0-4 & P0-5 & P0-6: Overview returns siteMaterialRequisitions, Requisitions returns costs, and PM sees claimSummary
    const ovRes = await fetch(`${baseUrl}/projects/${project.id}?workspace=overview`, {
      headers: { Authorization: pmToken },
    });
    expect(ovRes.status).toBe(200);
    const ovData = await ovRes.json();
    expect(Array.isArray(ovData.siteMaterialRequisitions)).toBe(true);
    expect(ovData.claimSummary).not.toBeNull();

    const reqWsRes = await fetch(`${baseUrl}/projects/${project.id}?workspace=requisitions`, {
      headers: { Authorization: adminToken },
    });
    expect(reqWsRes.status).toBe(200);
    const reqWsData = await reqWsRes.json();
    expect(Array.isArray(reqWsData.costs)).toBe(true);
  });

  it("2. Posts exact SOCPA GL for Advance Payment (2150), Progress IPC Retention (1260) & Advance Recovery (2150), and Retention Release (0 double revenue)", async () => {
    // A. Advance Payment Claim: SAR 100,000 + 15% VAT = 115,000 -> Cr 2150 Customer Advances (NOT 4010!)
    const advClaimRes = await fetch(`${baseUrl}/projects/${project.id}/billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken, "Idempotency-Key": `adv-${suffix}` },
      body: JSON.stringify({
        requestType: "ADVANCE_PAYMENT",
        amount: 100000,
        description: "10% Mobilization Advance Payment",
      }),
    });
    expect(advClaimRes.status).toBe(201);
    const advClaim = await advClaimRes.json();

    const advApproveRes = await fetch(`${baseUrl}/projects/${project.id}/billing/${advClaim.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
    });
    expect(advApproveRes.status).toBe(200);

    const advInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({
        requestId: advClaim.id,
        clientId: client.id,
        contractId: contract.id,
        amount: 100000,
        vatAmount: 15000,
        grossAmount: 115000,
      }),
    });
    expect([200, 201]).toContain(advInvRes.status);
    const advInv = await advInvRes.json();

    const advJv = await AccountingAutomationService.postInvoiceClearedAndIssued({ invoiceId: advInv.id, performedByRole: "Finance Manager" });
    expect(advJv).toBeTruthy();
    expect(advJv!.totalDebit).toBe(115000);
    expect(advJv!.totalCredit).toBe(115000);
    const advLines = await prisma.journalEntryLine.findMany({
      where: { journalEntryId: advJv!.id },
      include: { account: true },
    });
    expect(advLines.find((l) => l.account.code === "1200")?.debit).toBe(115000);
    expect(advLines.find((l) => l.account.code === "2150")?.credit).toBe(100000);
    expect(advLines.find((l) => l.account.code === "2050")?.credit).toBe(15000);
    expect(advLines.find((l) => l.account.code === "4010")).toBeUndefined();

    // B. Progress IPC via POST /api/projects/:id/ipc (proves P0-1 shadow is GONE and creates PROGRESS_BILLING!)
    // Cumulative = 200,000 | Retention 10% = 20,000 | Advance Deducted = 20,000 | Net Payable = 160,000
    const ipcRes = await fetch(`${baseUrl}/projects/${project.id}/ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken, "Idempotency-Key": `ipc1-${suffix}` },
      body: JSON.stringify({
        cumulativeWorkVal: 200000,
        retentionRate: 10,
        advanceDeducted: 20000,
        description: "IPC #1 Progress Valuation",
      }),
    });
    expect(ipcRes.status).toBe(201);
    const ipcClaimRes = await ipcRes.json();
    expect(ipcClaimRes.requestType).toBe("PROGRESS_BILLING");
    const ipcClaim = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: ipcClaimRes.id } });
    expect(ipcClaim.netPayable).toBe(160000);
    expect(ipcClaim.retentionDeducted).toBe(20000);
    expect(ipcClaim.advanceDeducted).toBe(20000);

    // Approve IPC #1 via Finance (previously failed 409 when shadowed!)
    const ipcApproveRes = await fetch(`${baseUrl}/projects/${project.id}/billing/${ipcClaim.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
    });
    expect(ipcApproveRes.status).toBe(200);

    const ipcInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({
        requestId: ipcClaim.id,
        clientId: client.id,
        contractId: contract.id,
        amount: 160000,
        vatAmount: 24000,
        grossAmount: 184000,
      }),
    });
    expect([200, 201]).toContain(ipcInvRes.status);
    const ipcInv = await ipcInvRes.json();

    const ipcJv = await AccountingAutomationService.postInvoiceClearedAndIssued({ invoiceId: ipcInv.id, performedByRole: "Finance Manager" });
    expect(ipcJv!.totalDebit).toBe(224000); // 184k AR + 20k Ret + 20k Adv
    expect(ipcJv!.totalCredit).toBe(224000); // 200k Rev + 24k VAT
    const ipcLines = await prisma.journalEntryLine.findMany({
      where: { journalEntryId: ipcJv!.id },
      include: { account: true },
    });
    expect(ipcLines.find((l) => l.account.code === "1200")?.debit).toBe(184000);
    expect(ipcLines.find((l) => l.account.code === "1260")?.debit).toBe(20000);
    expect(ipcLines.find((l) => l.account.code === "2150")?.debit).toBe(20000);
    expect(ipcLines.find((l) => l.account.code === "4010")?.credit).toBe(200000);
    expect(ipcLines.find((l) => l.account.code === "2050")?.credit).toBe(24000);

    // Auto-synced ContractBillingLedger entry verified
    const ledgerRow = await prisma.contractBillingLedger.findFirst({ where: { invoiceId: ipcInv.id } });
    expect(ledgerRow).toBeTruthy();
    expect(ledgerRow!.journalEntryId).toBe(ipcJv!.id);
    expect(ledgerRow!.retentionHeld).toBe(20000);

    // FAC must be approved (close-out gate) before retention can be claimed.
    await prisma.projectCloseoutChecklist.upsert({where:{projectId:project.id},update:{},create:{projectId:project.id,finalAcceptanceStatus:'APPROVED',contractVerified:true,punchListClosed:true,asBuiltDocsApproved:true}});
    // C. Retention Release: SAR 10,000 -> Dr 1200 AR / Cr 1260 Retention (zero 4010 double revenue!)
    const retRelRes = await fetch(`${baseUrl}/projects/${project.id}/billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken, "Idempotency-Key": `ret1-${suffix}` },
      body: JSON.stringify({
        requestType: "RETENTION_RELEASE",
        amount: 10000,
        description: "PAC 50% Retention Release",
      }),
    });
    expect(retRelRes.status).toBe(201);
    const retRelClaim = await retRelRes.json();

    const retApproveRes = await fetch(`${baseUrl}/projects/${project.id}/billing/${retRelClaim.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
    });
    expect(retApproveRes.status).toBe(200);

    const retInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({
        requestId: retRelClaim.id,
        clientId: client.id,
        contractId: contract.id,
        amount: 10000,
        vatAmount: 0,
        grossAmount: 10000,
      }),
    });
    expect([200, 201]).toContain(retInvRes.status);
    const retInv = await retInvRes.json();

    const retJv = await AccountingAutomationService.postInvoiceClearedAndIssued({ invoiceId: retInv.id, performedByRole: "Finance Manager" });
    const retLines = await prisma.journalEntryLine.findMany({
      where: { journalEntryId: retJv!.id },
      include: { account: true },
    });
    expect(retLines.find((l) => l.account.code === "1200")?.debit).toBe(11500);
    expect(retLines.find((l) => l.account.code === "1260")?.credit).toBe(10000);
    expect(retLines.find((l) => l.account.code === "2050")?.credit).toBe(1500);
    expect(retLines.find((l) => l.account.code === "4010")).toBeUndefined();

    // Verify analytics totalRetentionHeld nets out the 10,000 release (20,000 - 10,000 = 10,000)
    const anRes = await fetch(`${baseUrl}/projects/${project.id}/analytics`, {
      headers: { Authorization: adminToken },
    });
    const anData = await anRes.json();
    expect(anData.evm.totalRetentionHeld).toBe(10000);
    expect(anData.billingPosition.netAdvanceBalance).toBe(80000); // 100k - 20k
  });

  it("3. Suppresses T&M InvoiceReadyRecord on LUMP_SUM_IPC fleet approval, posts Material Issue GL (Dr 5010 / Cr 1300), and guards DIRECT_SITE PO GRN", async () => {
    // A. Fleet usage approval on LUMP_SUM_IPC project posts ProjectCost but NO InvoiceReadyRecord
    const eq = await prisma.equipment.create({
      data: { code: `EQ-${suffix}`, name: "Crawler Crane", type: "Crane", dailyRate: 1600, internalCostRate: 800, status: "AVAILABLE" },
    });
    createdIds.equipmentIds.push(eq.id);
    const asg = await prisma.equipmentAssignment.create({
      data: { code: `EQA-${suffix}`, equipmentId: eq.id, projectId: project.id, assignmentType: "PROJECT", startDate: new Date("2026-02-01"), dailyRate: 1600, internalCostRate: 800, status: "ACTIVE" },
    });
    const usageCreate = await fetch(`${baseUrl}/fleet/usage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ equipmentId: eq.id, assignmentId: asg.id, projectId: project.id, date: "2026-02-05", hoursUsed: 8 }),
    });
    expect(usageCreate.status).toBe(201);
    const usage = await usageCreate.json();

    const usageApprove = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(usageApprove.status).toBe(200);
    const approvedUsage = await usageApprove.json();
    expect(approvedUsage.projectCostPosted).toBe(true);
    expect(approvedUsage.invoiceReadyCreated).toBe(false); // Suppressed for LUMP_SUM_IPC!

    // B. Central Warehouse Material Issue posts stage-linked ProjectCost + GL Dr 5010 / Cr 1300
    const mat = await prisma.material.create({
      data: { code: `MAT-${suffix}`, name: `Portland Cement ${suffix}`, unit: "BAGS", quantity: 100, minStock: 10, unitCost: 25, status: "ACTIVE" },
    });
    createdIds.materialIds.push(mat.id);

    const issueRes = await fetch(`${baseUrl}/materials/${mat.id}/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ quantity: 20, projectId: project.id, stageId: stage.id, notes: "Foundation pour" }),
    });
    expect(issueRes.status).toBe(201);
    const mvt = await issueRes.json();

    const matJv = await prisma.journalEntry.findFirst({
      where: { referenceType: "MATERIAL_ISSUE", referenceId: mvt.id },
      include: { lines: { include: { account: true } } },
    });
    expect(matJv).toBeTruthy();
    expect(matJv!.totalDebit).toBe(500);
    expect(matJv!.lines.find((l) => l.account.code === "5010")?.debit).toBe(500);
    expect(matJv!.lines.find((l) => l.account.code === "1300")?.credit).toBe(500);

    const updatedStage = await prisma.stage.findUnique({ where: { id: stage.id } });
    expect(updatedStage!.actMaterials).toBe(500);

    // C. Direct-to-Site PO skips central warehouse stock increment on GRN
    const poRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({
        projectId: project.id,
        supplierName: "Site Direct Concrete Co",
        deliveryMode: "DIRECT_SITE",
        items: [{ description: mat.name, quantity: 50, unitPrice: 25 }],
      }),
    });
    expect(poRes.status).toBe(201);
    const po = await poRes.json();
    createdIds.poIds.push(po.id);
    expect(po.deliveryMode).toBe("DIRECT_SITE");
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: "ORDERED" } });
    const poItems = await prisma.poItem.findMany({ where: { poId: po.id } });

    const matBeforeGrn = await prisma.material.findUnique({ where: { id: mat.id } });
    const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({
        receivedBy: "Site Engineer",
        items: [{ poItemId: poItems[0].id, receivedQuantity: 50 }],
      }),
    });
    expect([200, 201]).toContain(grnRes.status);
    const matAfterGrn = await prisma.material.findUnique({ where: { id: mat.id } });
    expect(matAfterGrn!.quantity).toBe(matBeforeGrn!.quantity); // Central stock NOT incremented!
  });

  it("4. Manages Itemized BOQ, enforces monotonic quantity measurements, and values IPC directly from Certified BOQ", async () => {
    const boq1Res = await fetch(`${baseUrl}/projects/${project.id}/boq`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({
        section: "03 Concrete",
        itemNo: "03.01.01",
        description: "Structural Concrete Grade C40",
        unit: "m3",
        contractQty: 500,
        unitRate: 600,
        costCode: "MATERIALS",
        stageId: stage.id,
      }),
    });
    expect(boq1Res.status).toBe(201);
    const boq1 = await boq1Res.json();
    expect(boq1.contractAmount).toBe(300000);

    // Certify 450 m3 = SAR 270,000 (> previous IPC cumulative 200,000)
    const measureUrl = `${baseUrl}/projects/${project.id}/boq/${boq1.id}/measure`;
    const measure = (authorization:string,body:object) => fetch(measureUrl,{
      method:"POST",headers:{"Content-Type":"application/json",Authorization:authorization},body:JSON.stringify(body)
    });
    expect((await measure(pmToken,{currentQty:450,status:"CERTIFIED"})).status).toBe(403);
    const draftResponse = await measure(pmToken,{currentQty:450,status:"DRAFT",notes:"Joint Sheet #1"});
    expect(draftResponse.status).toBe(201);
    const draft = await draftResponse.json();
    expect(draft.boqItem.certifiedQty).toBe(0);
    const mRes = await measure(adminToken,{certifyMeasurementId:draft.measurement.id});
    expect(mRes.status).toBe(201);
    const measured = await mRes.json();
    expect(measured.boqItem.certifiedQty).toBe(450);

    // Reject monotonic rollback (cumulative 400 < 450)
    const rollbackRes = await fetch(`${baseUrl}/projects/${project.id}/boq/${boq1.id}/measure`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ cumulativeQty: 400 }),
    });
    expect(rollbackRes.status).toBe(400);

    // Generate IPC #2 directly from Certified BOQ (cumulative = 270,000, prev = 200,000, current = 70,000, ret 10% = 7,000, net = 63,000)
    const genIpcRes = await fetch(`${baseUrl}/projects/${project.id}/boq/generate-ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken, "Idempotency-Key": `boq-ipc-${suffix}` },
      body: JSON.stringify({ retentionRate: 10, advanceDeducted: 0 }),
    });
    expect(genIpcRes.status).toBe(201);
    const genIpc = await genIpcRes.json();
    expect(genIpc.certifiedCumulative).toBe(270000);
    const genClaimDb = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: genIpc.claim.id } });
    expect(genClaimDb.cumulativeWorkVal).toBe(270000);
    expect(genClaimDb.currentWorkVal).toBe(70000);
    expect(genClaimDb.netPayable).toBe(63000);
    const linked = await prisma.boqMeasurement.findMany({where:{invoiceRequestId:genClaimDb.id}});
    expect(linked.length).toBeGreaterThan(0);
    const rejected = await fetch(`${baseUrl}/projects/${project.id}/billing/${genClaimDb.id}/reject`, {
      method:"POST", headers:{"Content-Type":"application/json",Authorization:financeToken},
      body:JSON.stringify({reason:"Correct agreed retention rate"})
    });
    expect(rejected.status).toBe(200);
    const ids=linked.map(row=>row.id);
    expect(await prisma.boqMeasurement.count({where:{id:{in:ids},status:"CERTIFIED",invoiceRequestId:null}})).toBe(ids.length);
    const unauthorizedRate = await fetch(`${baseUrl}/projects/${project.id}/boq/generate-ipc`,{
      method:"POST",headers:{"Content-Type":"application/json",Authorization:pmToken,"Idempotency-Key":`corrected-${suffix}`},
      body:JSON.stringify({retentionRate:0})
    });
    expect(unauthorizedRate.status).toBe(403);
    const corrected = await fetch(`${baseUrl}/projects/${project.id}/boq/generate-ipc`,{
      method:"POST",headers:{"Content-Type":"application/json",Authorization:adminToken,"Idempotency-Key":`authorized-${suffix}`},
      body:JSON.stringify({retentionRate:0})
    });
    expect(corrected.status).toBe(201);
    const replacement=await corrected.json();
    expect(replacement.claim.netPayable).toBe(70000);
    expect(genIpc.claim.netPayable).toBe("Restricted");
    const rebilled = await prisma.invoiceRequest.findUniqueOrThrow({where:{id:replacement.claim.id}});
    expect(rebilled.retentionRate).toBe(0);
    expect(rebilled.netPayable).toBe(70000);
    expect(await prisma.boqMeasurement.count({where:{id:{in:ids},invoiceRequestId:replacement.claim.id}})).toBe(ids.length);
  });

  it("5. Approves 3-Dimensional Variation Order (Contract + Budget + EOT), generates VO PDF, and returns 4-Column Cost Control Analytics", async () => {
    // PM submits 3D VO: +150k contract value, +90k budget to Foundations stage MATERIALS, +30 days EOT
    const voCreateRes = await fetch(`${baseUrl}/projects/${project.id}/amendments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({
        type: "VARIATION_ORDER",
        description: "VO-01 Additional Deep Piling & Dewatering",
        valueChange: 150000,
        budgetChange: 90000,
        timeExtensionDays: 30,
        targetStageId: stage.id,
        budgetCategory: "MATERIALS",
        effectiveDate: "2026-03-01",
        reason: "Client SI-2026-09",
      }),
    });
    expect(voCreateRes.status).toBe(201);
    const vo = await voCreateRes.json();

    // SoD: PM cannot self-approve
    const selfAppRes = await fetch(`${baseUrl}/projects/${project.id}/amendments/${vo.id}/approve`, {
      method: "POST",
      headers: { Authorization: pmToken },
    });
    expect(selfAppRes.status).toBe(403);

    // Finance approves 3D VO
    const appRes = await fetch(`${baseUrl}/projects/${project.id}/amendments/${vo.id}/approve`, {
      method: "POST",
      headers: { Authorization: financeToken },
    });
    expect(appRes.status).toBe(200);
    const appData = await appRes.json();
    expect(appData.appliedImpacts.newContractValue).toBe(1150000);
    expect(appData.appliedImpacts.newEstimatedCost).toBe(790000);
    expect(appData.appliedImpacts.newTargetEndDate).toBe("2026-10-31");

    // Verify Master Contract + Stage estMaterials updated atomically
    const updatedContract = await prisma.contract.findUnique({ where: { id: contract.id } });
    expect(updatedContract!.value).toBe(1150000);
    const updatedStage = await prisma.stage.findUnique({ where: { id: stage.id } });
    expect(updatedStage!.estMaterials).toBe(490000); // 400k + 90k

    // Print Bilingual VO PDF
    const pdfRes = await fetch(`${baseUrl}/projects/${project.id}/amendments/${vo.id}/print-pdf`, {
      headers: { Authorization: adminToken },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // Verify 4-Column Cost Control Analytics includes direct open PO commitment (50 * 25 = 1,250) + actuals (800 Fleet + 500 Mat = 1,300)
    const analyticsRes = await fetch(`${baseUrl}/projects/${project.id}/analytics`, {
      headers: { Authorization: adminToken },
    });
    expect(analyticsRes.status).toBe(200);
    const analytics = await analyticsRes.json();
    expect(analytics.costControl.budget).toBe(790000);
    expect(analytics.costControl.actual).toBe(1300);
    expect(analytics.costControl.commitmentsBreakdown.directPoOpenCommitment).toBe(1250);
    expect(analytics.costControl.committed).toBe(1250);
    expect(analytics.billingPosition.boqTotalContract).toBe(300000);
    expect(analytics.billingPosition.boqCertifiedValue).toBe(270000);
  });
});
