import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import projectsRouter from "./routes/projects";
import milestonesRouter from "./routes/milestones";
import stagesRouter from "./routes/stages";
import invoiceRequestsRouter from "./routes/invoice_requests";

describe("Projects Phase P1 & P2 — FIDIC IPC, Single Cost Ledger, Variation Orders, EVM, Audit & PDF", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let pmAuth = "";
  let financeMgrAuth = "";
  let supervisorAuth = "";

  const suffix = `PRJP12-${Date.now().toString().slice(-6)}`;
  const ids = {
    clientId: "",
    contractId: "",
    projectId: "",
    milestoneId: "",
    stageId: "",
    ipc1Id: "",
    ipc2Id: "",
  };

  beforeAll(async () => {
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const createUniqueUser = async (email: string, name: string, role: string) => {
      const u = await prisma.user.create({
        data: { email, name, role, passwordHash: "test-hash", isActive: true },
      });
      return `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    };

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin P12", "Admin");
    pmAuth = await createUniqueUser(`pm.${suffix}@gcm.test`, "PM P12", "Project Manager");
    financeMgrAuth = await createUniqueUser(`fin.${suffix}@gcm.test`, "Finance Mgr P12", "Finance Manager");
    supervisorAuth = await createUniqueUser(`sup.${suffix}@gcm.test`, "Supervisor P12", "Supervisor");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/projects", projectsRouter);
    app.use("/api/milestones", milestonesRouter);
    app.use("/api/stages", stagesRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `SABIC EPC Client ${suffix}`,
        type: "CLIENT",
        city: "Yanbu",
        country: "SA",
      },
    });
    ids.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CNT-${suffix}`,
        title: `Yanbu Substation Civil Works ${suffix}`,
        clientId: client.id,
        status: "ACTIVE",
        value: 500000,
      },
    });
    ids.contractId = contract.id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("P1-1: Normalizes PLANNING -> PLANNED on create and supports full BOQ ProjectScope CRUD", async () => {
    const createRes = await fetch(`${baseUrl}/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        title: `Yanbu Substation Foundation ${suffix}`,
        contractId: ids.contractId,
        clientId: ids.clientId,
        status: "PLANNING",
        startDate: "2026-01-01",
        targetEndDate: "2026-12-31",
        contractValue: 500000,
        estimatedCost: 350000,
        projectManager: "Eng. Khalid",
      }),
    });
    expect(createRes.status).toBe(201);
    const proj = await createRes.json();
    expect(proj.status).toBe("PLANNED");
    ids.projectId = proj.id;
    for(const u of await prisma.user.findMany({where:{role:"Supervisor"}}))await prisma.projectMembership.create({data:{projectId:proj.id,userId:u.id,assignedBy:"TEST-ASSIGNMENT"}});

    // Transition PLANNED -> ACTIVE
    const actRes = await fetch(`${baseUrl}/projects/${ids.projectId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ status: "ACTIVE" }),
    });
    expect(actRes.status).toBe(409);
    // Independent legacy-active fixture; baseline activation is exercised by project-development-controls.
    await prisma.project.update({where:{id:ids.projectId},data:{status:"ACTIVE"}});

    // Scope CRUD
    const scCreate = await fetch(`${baseUrl}/projects/${ids.projectId}/scopes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ title: "Excavation & Dewatering", quantity: 100, unit: "m3", contractValue: 80000 }),
    });
    expect(scCreate.status).toBe(201);
    const sc = await scCreate.json();

    const scUpdate = await fetch(`${baseUrl}/projects/${ids.projectId}/scopes/${sc.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ contractValue: 95000 }),
    });
    expect(scUpdate.status).toBe(200);

    const scDel = await fetch(`${baseUrl}/projects/${ids.projectId}/scopes/${sc.id}`, {
      method: "DELETE",
      headers: { Authorization: pmAuth },
    });
    expect(scDel.status).toBe(200);
  });

  it("P1-2: Single-ledger ProjectCost prevents 2x stage double-counting, preserves estimatedCost baseline, and supports delete rollup", async () => {
    const msRes = await fetch(`${baseUrl}/milestones`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ projectId: ids.projectId, name: "Civil Substructure", weight: 50, estimatedValue: 250000 }),
    });
    expect(msRes.status).toBe(201);
    const ms = await msRes.json();
    ids.milestoneId = ms.id;

    const stgRes = await fetch(`${baseUrl}/stages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ milestoneId: ids.milestoneId, name: "Concrete Pouring", weight: 100, estimatedValue: 250000 }),
    });
    expect(stgRes.status).toBe(201);
    const stg = await stgRes.json();
    ids.stageId = stg.id;

    // Update stage progress to 60% and approve progress as Admin
    const progRes = await fetch(`${baseUrl}/stages/${ids.stageId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ progress: 60, approvedProgress: 60 }),
    });
    expect(progRes.status).toBe(200);

    // Log a single SAR 25,000 actual Materials cost linked to the stage
    const costRes = await fetch(`${baseUrl}/projects/${ids.projectId}/costs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        stageId: ids.stageId,
        category: "MATERIALS",
        description: "Ready-Mix Concrete 50m3",
        quantity: 50,
        unit: "m3",
        unitCost: 500,
        isActual: true,
        estimatedCost: 0,
        actualCost: 25000,
      }),
    });
    expect(costRes.status).toBe(201);
    const costRec = await costRes.json();

    const [stageAfter, msAfter, projAfter] = await Promise.all([
      prisma.stage.findUnique({ where: { id: ids.stageId } }),
      prisma.milestone.findUnique({ where: { id: ids.milestoneId } }),
      prisma.project.findUnique({ where: { id: ids.projectId } }),
    ]);

    expect(Number(stageAfter?.actualCost)).toBe(25000);
    expect(Number(stageAfter?.actMaterials)).toBe(25000);
    expect(Number(msAfter?.actualCost)).toBe(25000);
    expect(Number(projAfter?.actualCost)).toBe(25000);
    // Initial project estimatedCost baseline (350,000) MUST NOT be wiped to 0!
    expect(Number(projAfter?.estimatedCost)).toBe(350000);

    // Deleting manual cost cleanly rolls actualCost back to 0
    const delCost = await fetch(`${baseUrl}/projects/${ids.projectId}/costs/${costRec.id}`, {
      method: "DELETE",
      headers: { Authorization: pmAuth },
    });
    expect(delCost.status).toBe(200);

    // Re-add SAR 80,000 actual cost for EVM verification later
    await fetch(`${baseUrl}/projects/${ids.projectId}/costs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        stageId: ids.stageId,
        category: "MANPOWER",
        description: "Site Civil Crew Month 1",
        quantity: 1,
        unit: "month",
        unitCost: 80000,
        isActual: true,
        estimatedCost: 0,
        actualCost: 80000,
      }),
    });
  });

  it("P1-3: FIDIC Cumulative IPC engine computes deductions, enforces ceiling, supports reject & SoD approval, and renders PDF", async () => {
    // An approved advance source is required before recovery can be deducted.
    await prisma.invoiceRequest.create({data:{code:`ADV-${suffix}`,projectId:ids.projectId,requestType:"ADVANCE_PAYMENT",amount:10000,status:"APPROVED"}});
    // 1. Submit IPC exceeding contract value (600,000 > 500,000) -> 400
    const overRes = await fetch(`${baseUrl}/projects/${ids.projectId}/ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ cumulativeWorkVal: 600000, retentionRate: 10, advanceDeducted: 0 }),
    });
    expect(overRes.status).toBe(400);
    const overBody = await overRes.json();
    expect(overBody.code).toBe("IPC_EXCEEDS_CONTRACT_VALUE");

    // 2. Submit valid IPC #1 (cumulative 200,000; 10% retention = 20,000; advance = 10,000 -> net = 170,000)
    const ipc1Res = await fetch(`${baseUrl}/projects/${ids.projectId}/ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        cumulativeWorkVal: 200000,
        retentionRate: 10,
        advanceDeducted: 10000,
        milestoneId: ids.milestoneId,
        stageId: ids.stageId,
        description: "IPC #1 Substructure Valuation",
      }),
    });
    expect(ipc1Res.status).toBe(201);
    const ipc1 = await ipc1Res.json();
    ids.ipc1Id = ipc1.id;
    const ipc1Db = await prisma.invoiceRequest.findUnique({ where: { id: ipc1.id } });
    expect(Number(ipc1Db?.currentWorkVal)).toBe(200000);
    expect(Number(ipc1Db?.retentionDeducted)).toBe(20000);
    expect(Number(ipc1Db?.netPayable)).toBe(170000);
    expect(Number(ipc1Db?.amount)).toBe(170000);

    // 3. Reject IPC #1 cleanly
    const rejRes = await fetch(`${baseUrl}/projects/${ids.projectId}/billing/${ids.ipc1Id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeMgrAuth },
      body: JSON.stringify({ reason: "Missing surveyor backup sheet" }),
    });
    expect(rejRes.status).toBe(200);
    const rejBody = await rejRes.json();
    expect(rejBody.status).toBe("REJECTED");

    // 4. Re-submit IPC #2 at 200,000 (allowed because IPC #1 was REJECTED!)
    const ipc2Res = await fetch(`${baseUrl}/projects/${ids.projectId}/ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        cumulativeWorkVal: 200000,
        retentionRate: 10,
        advanceDeducted: 5000,
        milestoneId: ids.milestoneId,
        stageId: ids.stageId,
        description: "IPC #1 Revised with Survey Backup",
      }),
    });
    expect(ipc2Res.status).toBe(201);
    const ipc2 = await ipc2Res.json();
    ids.ipc2Id = ipc2.id;
    const ipc2Db = await prisma.invoiceRequest.findUnique({ where: { id: ipc2.id } });
    expect(Number(ipc2Db?.previousWorkVal)).toBe(0);
    expect(Number(ipc2Db?.netPayable)).toBe(175000);

    // 6. Approve IPC #2 as Finance Manager (different actor -> SoD passes)
    const appRes = await fetch(`${baseUrl}/invoice-requests/${ids.ipc2Id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeMgrAuth },
    });
    expect(appRes.status).toBe(200);
    const msAfterApprove = await prisma.milestone.findUnique({ where: { id: ids.milestoneId } });
    expect(msAfterApprove?.invoiceStatus).toBe("INVOICE_READY");

    // 5. Lower/equal cumulative IPC blocked (400 IPC_CUMULATIVE_BELOW_PREVIOUS)
    const lowerRes = await fetch(`${baseUrl}/projects/${ids.projectId}/ipc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ cumulativeWorkVal: 180000, retentionRate: 10 }),
    });
    expect(lowerRes.status).toBe(400);
    expect((await lowerRes.json()).code).toBe("IPC_CUMULATIVE_BELOW_PREVIOUS");

    // 7. Printable Bilingual FIDIC IPC PDF returns valid %PDF-
    const pdfRes = await fetch(`${baseUrl}/projects/${ids.projectId}/ipc/${ids.ipc2Id}/print-pdf`, {
      headers: { Authorization: financeMgrAuth },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
  });

  it("P1-4 & P2-1: Variation Orders SoD + Reject + Contract sync, live EVM Analytics (masked for Supervisor), and enriched Project detail", async () => {
    // Create Variation Order (+100,000) as PM
    const vo1Res = await fetch(`${baseUrl}/projects/${ids.projectId}/amendments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({
        type: "VARIATION_ORDER",
        description: "VO-01 Extra Stormwater Culvert",
        valueChange: 100000,
        reason: "Client SI-09",
      }),
    });
    expect(vo1Res.status).toBe(201);
    const vo1 = await vo1Res.json();

    // PM cannot self-approve own VO (403 SoD)
    const selfApp = await fetch(`${baseUrl}/projects/${ids.projectId}/amendments/${vo1.id}/approve`, {
      method: "POST",
      headers: { Authorization: pmAuth },
    });
    expect(selfApp.status).toBe(403);

    // Finance Manager approves VO -> updates Project.contractValue (500k -> 600k) and Contract.value (500k -> 600k)
    const voApp = await fetch(`${baseUrl}/projects/${ids.projectId}/amendments/${vo1.id}/approve`, {
      method: "POST",
      headers: { Authorization: financeMgrAuth },
    });
    expect(voApp.status).toBe(200);
    const [projSync, cntSync] = await Promise.all([
      prisma.project.findUnique({ where: { id: ids.projectId } }),
      prisma.contract.findUnique({ where: { id: ids.contractId } }),
    ]);
    expect(Number(projSync?.contractValue)).toBe(600000);
    expect(Number(cntSync?.value)).toBe(600000);

    // Create VO #2 and Reject it
    const vo2Res = await fetch(`${baseUrl}/projects/${ids.projectId}/amendments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmAuth },
      body: JSON.stringify({ type: "VARIATION_ORDER", description: "VO-02 Unapproved Claim", valueChange: 50000 }),
    });
    const vo2 = await vo2Res.json();
    const voRej = await fetch(`${baseUrl}/projects/${ids.projectId}/amendments/${vo2.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeMgrAuth },
      body: JSON.stringify({ reason: "Out of contract scope" }),
    });
    expect(voRej.status).toBe(200);
    expect((await voRej.json()).status).toBe("REJECTED");

    // EVM Analytics: numeric for Admin, masked for Supervisor
    const adminEvmRes = await fetch(`${baseUrl}/projects/${ids.projectId}/analytics`, {
      headers: { Authorization: adminAuth },
    });
    expect(adminEvmRes.status).toBe(200);
    const adminEvm = await adminEvmRes.json();
    expect(adminEvm.evm.contractValue).toBe(600000);
    expect(adminEvm.evm.approvedVoDelta).toBe(100000);
    expect(adminEvm.evm.originalContractValue).toBe(500000);
    expect(adminEvm.evm.ac).toBe(80000);
    expect(adminEvm.evm.totalRetentionHeld).toBe(20000);
    expect(typeof adminEvm.progress.cpi).toBe("number");

    const supEvmRes = await fetch(`${baseUrl}/projects/${ids.projectId}/analytics`, {
      headers: { Authorization: supervisorAuth },
    });
    expect(supEvmRes.status).toBe(200);
    const supEvm = await supEvmRes.json();
    expect(supEvm.evm.contractValue).toBe("Restricted");
    expect(supEvm.evm.ac).toBe("Restricted");
    expect(supEvm.progress.cpi).toBe("Restricted");
    expect(typeof supEvm.progress.physicalProgress).toBe("number");

    // Enriched GET /projects/:id includes real merged AuditLog history & enriched milestone labels on invoiceRequests
    const detailRes = await fetch(`${baseUrl}/projects/${ids.projectId}`, {
      headers: { Authorization: adminAuth },
    });
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(Array.isArray(detail.audits)).toBe(true);
    expect(detail.audits.length).toBeGreaterThan(0);
    const approvedClaim = detail.invoiceRequests.find((r: any) => r.id === ids.ipc2Id);
    expect(approvedClaim?.milestone?.name).toBe("Civil Substructure");
    expect(approvedClaim?.stage?.name).toBe("Concrete Pouring");
  });
});
