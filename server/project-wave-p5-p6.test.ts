import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { JWT_SECRET } from "./utils";
import { withProjectAccess } from "./services/project-access";
import projectsRouter from "./routes/projects";
import { AccountingAutomationService } from "./services/accounting-automation.service";

const makeToken = (user: { id: string; email: string; role: string; name: string }) =>
  `Bearer ${jwt.sign(user, JWT_SECRET, { expiresIn: "1h" })}`;

describe("Projects Waves P5 & P6 (Migrations M32-M33): Subcontracts, Backcharges, IFRS 15 WIP, Daily Reports, RFIs, Snag Gates & PAC/FAC PDFs", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `P56-${Date.now().toString().slice(-6)}`;

  let pmUser: any;
  let financeUser: any;
  let adminUser: any;
  let pmToken = "";
  let financeToken = "";
  let adminToken = "";

  let client: any;
  let subVendor: any;
  let project: any;
  let milestone: any;
  let stage: any;
  let fiscalYear: any;
  let lockedPeriod: any;

  const createdJvIds: string[] = [];

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.create({
      data: { email: `admin-${suffix}@test.local`, passwordHash: "x", name: "Admin P56", role: "Admin", isActive: true },
    });
    pmUser = await prisma.user.create({
      data: { email: `pm-${suffix}@test.local`, passwordHash: "x", name: "PM P56", role: "Project Manager", isActive: true },
    });
    financeUser = await prisma.user.create({
      data: { email: `fin-${suffix}@test.local`, passwordHash: "x", name: "Finance P56", role: "Finance Manager", isActive: true },
    });

    adminToken = makeToken(adminUser);
    pmToken = makeToken(pmUser);
    financeToken = makeToken(financeUser);

    client = await prisma.client.create({
      data: { code: `CLI-${suffix}`, name: `SABIC Client ${suffix}`, type: "CLIENT", status: "ACTIVE" },
    });
    subVendor = await prisma.client.create({
      data: { code: `SUBV-${suffix}`, name: `Al-Futtaim MEP Subcontractor ${suffix}`, type: "SUBCONTRACTOR", status: "ACTIVE" },
    });

    project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Wave P5/P6 EPC Package ${suffix}`,
        clientId: client.id,
        billingModel: "LUMP_SUM_IPC",
        status: "ACTIVE",
        startDate: "2026-01-01",
        targetEndDate: "2026-12-31",
        contractValue: 1000000,
        estimatedCost: 750000,
      },
    });
    await prisma.projectMembership.create({
      data: { userId: pmUser.id, projectId: project.id, assignedBy: adminUser.id },
    });

    milestone = await prisma.milestone.create({
      data: { code: `MS-${suffix}`, projectId: project.id, name: "MEP Execution", weight: 100, estimatedValue: 1000000, estimatedCost: 750000 },
    });
    stage = await prisma.stage.create({
      data: { code: `STG-${suffix}`, milestoneId: milestone.id, name: "HVAC & Firefighting", weight: 100, estSubcontractor: 350000 },
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith("Bearer ")) {
        const decoded: any = jwt.verify(auth.slice(7), JWT_SECRET);
        (req as any).user = decoded;
        return withProjectAccess(decoded, next);
      }
      next();
    });
    app.use("/api/projects", projectsRouter);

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
      if (createdJvIds.length) {
        await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: createdJvIds } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: createdJvIds } } });
      }
      if (lockedPeriod) await prisma.accountingPeriod.deleteMany({ where: { id: lockedPeriod.id } });
      if (fiscalYear) await prisma.fiscalYear.deleteMany({ where: { id: fiscalYear.id } });
      if (project) {
        await prisma.projectDlpRecord.deleteMany({ where: { projectId: project.id } });
        await prisma.projectSnagItem.deleteMany({ where: { projectId: project.id } });
        await prisma.projectRfi.deleteMany({ where: { projectId: project.id } });
        await prisma.dailySiteReport.deleteMany({ where: { projectId: project.id } });
        await prisma.projectWipRun.deleteMany({ where: { projectId: project.id } });
        await prisma.subcontractBackcharge.deleteMany({ where: { projectId: project.id } });
        await prisma.subcontractIpc.deleteMany({ where: { projectId: project.id } });
        await prisma.subcontract.deleteMany({ where: { projectId: project.id } });
        await prisma.projectCost.deleteMany({ where: { projectId: project.id } });
        await prisma.projectMembership.deleteMany({ where: { projectId: project.id } });
        await prisma.project.deleteMany({ where: { id: project.id } });
      }
      if (subVendor) await prisma.client.deleteMany({ where: { id: subVendor.id } });
      if (client) await prisma.client.deleteMany({ where: { id: client.id } });
      await prisma.user.deleteMany({ where: { id: { in: [adminUser.id, pmUser.id, financeUser.id] } } });
    } catch {
      // ignore teardown issues
    }
  });

  it("1. Awards Subcontract, commits in 4-Col Ledger, deducts Backcharge on Sub-IPC, enforces SoD, and posts balanced SOCPA GL (5010/1050/2010/2160)", async () => {
    const subRes = await fetch(`${baseUrl}/projects/${project.id}/subcontracts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({
        vendorId: subVendor.id,
        stageId: stage.id,
        title: "Chilled Water & Ducting Package",
        trade: "MEP",
        contractValue: 300000,
        retentionPct: 10,
      }),
    });
    expect(subRes.status).toBe(201);
    const sub = await subRes.json();

    // Verify 4-Column Cost Control reflects full 300,000 open subcontract commitment
    const an1Res = await fetch(`${baseUrl}/projects/${project.id}/analytics`, { headers: { Authorization: adminToken } });
    const an1 = await an1Res.json();
    expect(an1.costControl.commitmentsBreakdown.subcontractOpenCommitment).toBe(300000);

    // Log SAR 5,000 Backcharge
    const bcRes = await fetch(`${baseUrl}/projects/${project.id}/subcontracts/${sub.id}/backcharges`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ description: "Tower crane hoist assistance to MEP crew", amount: 5000 }),
    });
    expect(bcRes.status).toBe(201);
    const bc = await bcRes.json();

    // Submit Sub-IPC #1: Cumulative 100,000 | Retention 10% = 10,000 | Backcharge = 5,000 | Net = 85,000 | VAT 15% = 12,750 | Gross = 97,750
    const ipcRes = await fetch(`${baseUrl}/projects/${project.id}/subcontracts/${sub.id}/ipcs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ periodLabel: "2026-03", cumulativeWorkVal: 100000 }),
    });
    expect(ipcRes.status).toBe(201);
    const ipc = await ipcRes.json();
    // PM does not hold financial visibility, so monetary fields are masked on the PM response
    expect(ipc.retentionDeducted).toBe("Restricted");
    // Verify exact unmasked halala-rounded Sub-IPC numbers in DB / Finance view
    const ipcDb = await prisma.subcontractIpc.findUnique({ where: { id: ipc.id } });
    expect(ipcDb!.retentionDeducted).toBe(10000);
    expect(ipcDb!.backchargesDeducted).toBe(5000);
    expect(ipcDb!.netPayable).toBe(85000);
    expect(ipcDb!.vatAmount).toBe(12750);
    expect(ipcDb!.grossPayable).toBe(97750);

    // SoD: PM cannot self-approve
    const selfApp = await fetch(`${baseUrl}/projects/${project.id}/subcontract-ipcs/${ipc.id}/approve`, {
      method: "POST",
      headers: { Authorization: pmToken },
    });
    expect(selfApp.status).toBe(403);

    // Finance Manager approves -> posts ProjectCost (95,000) & balanced GL (107,750 Dr === 107,750 Cr)
    const appRes = await fetch(`${baseUrl}/projects/${project.id}/subcontract-ipcs/${ipc.id}/approve`, {
      method: "POST",
      headers: { Authorization: financeToken },
    });
    expect(appRes.status).toBe(200);
    const appData = await appRes.json();
    createdJvIds.push(appData.journalEntry.id);

    expect(appData.journalEntry.totalDebit).toBe(107750);
    expect(appData.journalEntry.totalCredit).toBe(107750);
    const lines = appData.journalEntry.lines;
    expect(lines.find((l: any) => l.account.code === "5010")?.debit).toBe(95000);
    expect(lines.find((l: any) => l.account.code === "1050")?.debit).toBe(12750);
    expect(lines.find((l: any) => l.account.code === "2010")?.credit).toBe(97750);
    expect(lines.find((l: any) => l.account.code === "2160")?.credit).toBe(10000);

    // Backcharge marked DEDUCTED & Stage.actSubcontractor updated & commitment reduced to 200,000
    const bcAfter = await prisma.subcontractBackcharge.findUnique({ where: { id: bc.id } });
    expect(bcAfter!.status).toBe("DEDUCTED");
    const stgAfter = await prisma.stage.findUnique({ where: { id: stage.id } });
    expect(stgAfter!.actSubcontractor).toBe(95000);

    const an2Res = await fetch(`${baseUrl}/projects/${project.id}/analytics`, { headers: { Authorization: adminToken } });
    const an2 = await an2Res.json();
    expect(an2.costControl.commitmentsBreakdown.subcontractOpenCommitment).toBe(200000);
  });

  it("2. Posts IFRS 15 PoC WIP Unbilled Revenue (Dr 1270 / Cr 4010), prevents duplicate run (409), and blocks Locked Periods (423)", async () => {
    const wipRes = await fetch(`${baseUrl}/projects/${project.id}/wip-runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({ periodMonth: "2026-03", overrideProgressPct: 50, overrideReason: "Test override per engineer certificate" }),
    });
    expect(wipRes.status).toBe(201);
    const wip = await wipRes.json();
    createdJvIds.push(wip.journalEntry.id);

    expect(wip.run.wipPositionType).toBe("UNBILLED_ASSET");
    expect(wip.run.wipAmount).toBe(500000);
    expect(wip.journalEntry.totalDebit).toBe(500000);
    expect(wip.journalEntry.lines.find((l: any) => l.account.code === "1270")?.debit).toBe(500000);
    expect(wip.journalEntry.lines.find((l: any) => l.account.code === "4010")?.credit).toBe(500000);

    // Duplicate run for 2026-03 -> 409
    const dupWip = await fetch(`${baseUrl}/projects/${project.id}/wip-runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({ periodMonth: "2026-03", overrideProgressPct: 50, overrideReason: "Test override per engineer certificate" }),
    });
    expect(dupWip.status).toBe(409);

    // Create a LOCKED accounting period for 2026-04 and assert WIP run returns HTTP 423
    fiscalYear = await prisma.fiscalYear.create({
      data: {
        code: `FY-${suffix}`,
        name: `FY-${suffix}`,
        startDate: new Date("2026-01-01T00:00:00Z"),
        endDate: new Date("2026-12-31T23:59:59Z"),
        status: "OPEN",
      },
    });
    lockedPeriod = await prisma.accountingPeriod.create({
      data: {
        fiscalYearId: fiscalYear.id,
        name: "2026-04",
        periodNumber: 4,
        startDate: new Date("2026-04-01T00:00:00Z"),
        endDate: new Date("2026-04-30T23:59:59Z"),
        isLocked: true,
      },
    });
    const lockedRes = await fetch(`${baseUrl}/projects/${project.id}/wip-runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeToken },
      body: JSON.stringify({ periodMonth: "2026-04", overrideProgressPct: 60, overrideReason: "Test override per engineer certificate" }),
    });
    expect(lockedRes.status).toBe(423);
  });

  it("3. Logs Daily Site Reports, RFIs, gates PAC/FAC Handover on QA Snag closure, and renders bilingual PAC & FAC PDFs", async () => {
    // Daily Site Report + duplicate date guard
    const dsr1 = await fetch(`${baseUrl}/projects/${project.id}/daily-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ reportDate: "2026-03-15", weather: "Sunny 34C", manpowerCount: 42, equipmentCount: 6, workSummary: "Completed chilled water riser pressure test." }),
    });
    expect(dsr1.status).toBe(201);
    const dsrDup = await fetch(`${baseUrl}/projects/${project.id}/daily-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ reportDate: "2026-03-15", workSummary: "Duplicate day" }),
    });
    expect(dsrDup.status).toBe(409);

    // Raise & Answer RFI
    const rfiRes = await fetch(`${baseUrl}/projects/${project.id}/rfis`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ subject: "Duct Insulation Spec", question: "Confirm 50mm fiberglass density per SBC 601.", discipline: "MEP", stageId: stage.id }),
    });
    expect(rfiRes.status).toBe(201);
    const rfi = await rfiRes.json();

    const rfiAns = await fetch(`${baseUrl}/projects/${project.id}/rfis/${rfi.id}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ response: "Approved 48 kg/m3 with aluminum foil vapor barrier.", status: "ANSWERED" }),
    });
    expect(rfiAns.status).toBe(200);
    expect((await rfiAns.json()).status).toBe("ANSWERED");

    // Log CRITICAL snag -> blocks PAC with 409 OPEN_SNAGS_BLOCKING_PAC!
    const snagRes = await fetch(`${baseUrl}/projects/${project.id}/snags`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: pmToken },
      body: JSON.stringify({ title: "Fire damper actuator wiring loose", location: "Mechanical Room B2", severity: "CRITICAL", stageId: stage.id }),
    });
    expect(snagRes.status).toBe(201);
    const snag = await snagRes.json();

    const pacBlocked = await fetch(`${baseUrl}/projects/${project.id}/dlp/pac`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ pacDate: "2025-10-01", dlpMonths: 12 }),
    });
    expect(pacBlocked.status).toBe(409);

    // Verify & close snag -> PAC succeeds -> FAC succeeds -> Both PDFs valid %PDF-
    const snagRectify = await fetch(`${baseUrl}/projects/${project.id}/snags/${snag.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ status: "RECTIFIED" }),
    });
    expect(snagRectify.status).toBe(200);
    const snagClose = await fetch(`${baseUrl}/projects/${project.id}/snags/${snag.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ status: "VERIFIED_CLOSED", rectificationNotes: "Rewired & tested under Civil Defense witness." }),
    });
    expect(snagClose.status).toBe(200);

    const pacOk = await fetch(`${baseUrl}/projects/${project.id}/dlp/pac`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ pacDate: "2025-10-01", dlpMonths: 12, pacRetentionPct: 50 }),
    });
    expect(pacOk.status).toBe(201);
    const dlp = await pacOk.json();
    expect(dlp.status).toBe("IN_DLP");
    expect(dlp.dlpEndDate).toBe("2026-10-01");

    const pacPdf = await fetch(`${baseUrl}/projects/${project.id}/dlp/print-pdf?type=PAC`, { headers: { Authorization: adminToken } });
    expect(pacPdf.status).toBe(200);
    expect(Buffer.from(await pacPdf.arrayBuffer()).subarray(0, 5).toString("utf8")).toBe("%PDF-");

    const facOk = await fetch(`${baseUrl}/projects/${project.id}/dlp/fac`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminToken },
      body: JSON.stringify({ facDate: "2026-10-05" }),
    });
    expect(facOk.status).toBe(201);
    expect((await facOk.json()).status).toBe("FAC_ISSUED");

    const facPdf = await fetch(`${baseUrl}/projects/${project.id}/dlp/print-pdf?type=FAC`, { headers: { Authorization: adminToken } });
    expect(facPdf.status).toBe(200);
    expect(Buffer.from(await facPdf.arrayBuffer()).subarray(0, 5).toString("utf8")).toBe("%PDF-");
  });
});
