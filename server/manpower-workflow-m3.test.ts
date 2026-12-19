import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import manpowerRouter from "./routes/manpower";
import financeRouter from "./routes/finance";

describe("Manpower Phase M3 (Migration M16) — deploymentStatus, WorkerCertification, ProjectCost & 1-Click Consolidated ZATCA Invoice", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let manpowerMgrAuth = "";
  let financeMgrAuth = "";

  const suffix = `MPM3-${Date.now().toString().slice(-6)}`;
  const ids = {
    clientId: "",
    contractId: "",
    projectId: "",
    worker1Id: "",
    worker2Id: "",
    reqId: "",
    line1Id: "",
    line2Id: "",
    dgId: "",
    tsId: "",
    invoiceId: "",
    certAjeerId: "",
    certGatePassId: "",
    certMedicalId: "",
  };
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const createUniqueUser = async (email: string, name: string, role: string) => {
      const u = await prisma.user.create({
        data: { email, name, role, passwordHash: "test-hash", isActive: true },
      });
      createdUserIds.push(u.id);
      return `Bearer ${jwt.sign(
        { id: u.id, email: u.email, name: u.name, role: u.role },
        secret,
        { expiresIn: "1h" }
      )}`;
    };

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin M3", "Admin");
    manpowerMgrAuth = await createUniqueUser(
      `mp.${suffix}@gcm.test`,
      "Manpower Mgr M3",
      "Manpower Manager"
    );
    financeMgrAuth = await createUniqueUser(
      `fin.${suffix}@gcm.test`,
      "Finance Mgr M3",
      "Finance Manager"
    );

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/finance", financeRouter);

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
        name: `SABIC Jubail Manpower Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    ids.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `Turnaround Manpower Contract ${suffix}`,
        clientId: client.id,
        value: 3000000,
        status: "ACTIVE",
      },
    });
    ids.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Yanbu Cracker Shutdown ${suffix}`,
        contractId: contract.id,
        status: "IN_PROGRESS",
      },
    });
    ids.projectId = project.id;

    const w1 = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER", iqama_expiry: new Date("2035-01-01"),
        code: `WRK1-${suffix}`,
        first_name: "Rashid",
        last_name: "Khan",
        full_name: `Rashid Khan ${suffix}`,
        nationality: "Pakistan",
        trade: "6G Pipe Welder",
        job_title: "6G Pipe Welder",
        status: "ACTIVE",
        deploymentStatus: "BENCH",
        hourly_rate: 40,
        overtime_rate: 60,
        base_salary: 5000,
      },
    });
    ids.worker1Id = w1.id;

    const w2 = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER", iqama_expiry: new Date("2035-01-01"),
        code: `WRK2-${suffix}`,
        first_name: "Jose",
        last_name: "Reyes",
        full_name: `Jose Reyes ${suffix}`,
        nationality: "Philippines",
        trade: "Certified Rigger",
        job_title: "Certified Rigger",
        status: "ACTIVE",
        deploymentStatus: "BENCH",
        hourly_rate: 30,
        overtime_rate: 45,
        base_salary: 3800,
      },
    });
    ids.worker2Id = w2.id;

    const req = await prisma.manpowerRequirement.create({
      data: {
        code: `MPR-${suffix}`,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        request_title: `Shutdown Crew ${suffix}`,
        request_date: new Date("2026-10-01"),
        required_start_date: new Date("2026-10-01"),
        requested_by: createdUserIds[0],
        status: "APPROVED",
      },
    });
    ids.reqId = req.id;

    const l1 = await prisma.manpowerRequirementLine.create({
      data: {
        code: `MPRL1-${suffix}`,
        manpower_requirement_id: req.id,
        trade: "6G Pipe Welder",
        job_title: "6G Pipe Welder",
        required_quantity: 2,
        remaining_quantity: 2,
        client_regular_rate: 90,
        client_overtime_rate: 135,
        start_date: new Date("2026-10-01"),
      },
    });
    ids.line1Id = l1.id;

    const l2 = await prisma.manpowerRequirementLine.create({
      data: {
        code: `MPRL2-${suffix}`,
        manpower_requirement_id: req.id,
        trade: "Certified Rigger",
        job_title: "Certified Rigger",
        required_quantity: 2,
        remaining_quantity: 2,
        client_regular_rate: 65,
        client_overtime_rate: 97.5,
        start_date: new Date("2026-10-01"),
      },
    });
    ids.line2Id = l2.id;

    const dg = await prisma.deploymentGroup.create({
      data: {
        code: `DG-${suffix}`,
        name: `Shutdown Welding & Rigging Crew ${suffix}`,
        manpower_requirement_id: req.id,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        start_date: new Date("2026-10-01"),
        status: "DRAFT",
        created_by: createdUserIds[0],
      },
    });
    ids.dgId = dg.id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (ids.invoiceId) {
      await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: ids.invoiceId } });
      await prisma.financeInvoice.deleteMany({ where: { id: ids.invoiceId } });
    }
    if (ids.tsId) {
      await prisma.projectCost.deleteMany({ where: { sourceKey: `MP-TS-${ids.tsId}` } });
      await prisma.invoiceReadyRecord.deleteMany({ where: { group_timesheet_id: ids.tsId } });
      await prisma.payrollReadyRecord.deleteMany({ where: { group_timesheet_id: ids.tsId } });
      await prisma.groupTimesheetWorker.deleteMany({ where: { group_timesheet_id: ids.tsId } });
      await prisma.groupTimesheet.deleteMany({ where: { id: ids.tsId } });
    }
    if (ids.dgId) {
      await prisma.attendance.deleteMany({ where: { deployment_group_id: ids.dgId } });
      await prisma.mobilizationRecord.deleteMany({ where: { deployment_group_id: ids.dgId } });
      await prisma.deploymentGroupWorker.deleteMany({ where: { deployment_group_id: ids.dgId } });
      await prisma.workerAssignment.deleteMany({ where: { deployment_group_id: ids.dgId } });
      await prisma.deploymentGroup.deleteMany({ where: { id: ids.dgId } });
    }
    if (ids.reqId) {
      await prisma.manpowerRequirementLine.deleteMany({ where: { manpower_requirement_id: ids.reqId } });
      await prisma.manpowerRequirement.deleteMany({ where: { id: ids.reqId } });
    }
    const wIds = [ids.worker1Id, ids.worker2Id].filter(Boolean);
    if (wIds.length > 0) {
      await prisma.workerCertification.deleteMany({ where: { workerId: { in: wIds } } });
      await prisma.worker.deleteMany({ where: { id: { in: wIds } } });
    }
    if (ids.projectId) {
      // Approval notifications reference this fixture project with ON DELETE NO ACTION.
      await prisma.$transaction([
        prisma.notification.deleteMany({ where: { projectId: ids.projectId } }),
        prisma.project.delete({ where: { id: ids.projectId } }),
      ]);
    }
    if (ids.contractId) await prisma.contract.deleteMany({ where: { id: ids.contractId } });
    if (ids.clientId) await prisma.client.deleteMany({ where: { id: ids.clientId } });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("M3.1 Decouples Worker.deploymentStatus (BENCH -> ALLOCATED -> MOBILIZED -> BENCH) while keeping HR status ACTIVE", async () => {
    // 1. Add workers to DRAFT crew -> deploymentStatus becomes ALLOCATED, HR status stays ACTIVE
    const addRes = await fetch(`${baseUrl}/manpower/deployment-groups/${ids.dgId}/workers/bulk-add`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ worker_ids: [ids.worker1Id, ids.worker2Id] }),
    });
    expect(addRes.status).toBe(200);

    // Fixture records October work, independent of the system clock.
    await prisma.workerAssignment.updateMany({where:{deployment_group_id:ids.dgId},data:{start_date:new Date("2026-10-01")}});
    await prisma.deploymentGroupWorker.updateMany({where:{deployment_group_id:ids.dgId},data:{start_date:new Date("2026-10-01")}});
    const w1Allocated = await prisma.worker.findUnique({ where: { id: ids.worker1Id } });
    expect(w1Allocated?.status).toBe("ACTIVE");
    expect(w1Allocated?.deploymentStatus).toBe("ALLOCATED");

    // 2. Activate / dispatch crew -> deploymentStatus becomes MOBILIZED, HR status stays ACTIVE
    const actRes = await fetch(`${baseUrl}/manpower/deployment-groups/${ids.dgId}/activate`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
    });
    expect(actRes.status).toBe(200);

    const w1Mob = await prisma.worker.findUnique({ where: { id: ids.worker1Id } });
    expect(w1Mob?.status).toBe("ACTIVE");
    expect(w1Mob?.deploymentStatus).toBe("MOBILIZED");
  });

  it("M3.2 Tracks KSA WorkerCertifications (Ajeer, Gate Pass, Medical) with live expiry status & Compliance Radar", async () => {
    const in10Days = new Date(Date.now() + 10 * 86400000).toISOString().split("T")[0];
    const expired5DaysAgo = new Date(Date.now() - 5 * 86400000).toISOString().split("T")[0];
    const in200Days = new Date(Date.now() + 200 * 86400000).toISOString().split("T")[0];

    const c1 = await fetch(`${baseUrl}/manpower/workers/${ids.worker1Id}/certifications`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        certType: "AJEER",
        certNumber: `AJR-${suffix}`,
        issuingAuthority: "Qiwa / Ajeer",
        expiryDate: in10Days,
      }),
    });
    expect(c1.status).toBe(201);
    const ajeer = await c1.json();
    ids.certAjeerId = ajeer.id;
    expect(ajeer.status).toBe("EXPIRING_SOON");

    const c2 = await fetch(`${baseUrl}/manpower/workers/${ids.worker1Id}/certifications`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        certType: "GATE_PASS",
        certNumber: `GP-${suffix}`,
        issuingAuthority: "Saudi Aramco",
        expiryDate: expired5DaysAgo,
      }),
    });
    expect(c2.status).toBe(201);
    const gp = await c2.json();
    ids.certGatePassId = gp.id;
    expect(gp.status).toBe("EXPIRED");

    const c3 = await fetch(`${baseUrl}/manpower/workers/${ids.worker1Id}/certifications`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        certType: "MEDICAL",
        certNumber: `MED-${suffix}`,
        issuingAuthority: "Al-Mana Clinic",
        expiryDate: in200Days,
      }),
    });
    expect(c3.status).toBe(201);
    const med = await c3.json();
    ids.certMedicalId = med.id;
    expect(med.status).toBe("VALID");

    // Worker detail reports NON_COMPLIANT due to expired Gate Pass
    const detailRes = await fetch(`${baseUrl}/manpower/workers/${ids.worker1Id}`, {
      headers: { Authorization: manpowerMgrAuth },
    });
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.complianceStatus).toBe("NON_COMPLIANT");
    expect(detail.expiredCertCount).toBe(1);
    expect(detail.expiringSoonCertCount).toBe(1);

    // Compliance Radar surfaces both alerts
    const radarRes = await fetch(`${baseUrl}/manpower/compliance/expiring?days=30`, {
      headers: { Authorization: manpowerMgrAuth },
    });
    expect(radarRes.status).toBe(200);
    const radar = await radarRes.json();
    expect(radar.alerts.some((a: any) => a.id === ids.certGatePassId && a.status === "EXPIRED")).toBe(true);
    expect(radar.alerts.some((a: any) => a.id === ids.certAjeerId && a.status === "EXPIRING_SOON")).toBe(true);

    // Renew Gate Pass -> becomes VALID
    const renewRes = await fetch(`${baseUrl}/manpower/certifications/${ids.certGatePassId}`, {
      method: "PUT",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ expiryDate: in200Days }),
    });
    expect(renewRes.status).toBe(200);
    const renewed = await renewRes.json();
    expect(renewed.status).toBe("VALID");
  });

  it("M3.3 Automatically posts Manpower -> ProjectCost on Group Timesheet approval and exposes linkedProjectCost", async () => {
    // Log 1 day attendance for both workers (w1: 8h reg + 2h OT; w2: 8h reg + 0h OT)
    const attRes = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        deployment_group_id: ids.dgId,
        work_date: "2026-10-15",
        records: [
          { worker_id: ids.worker1Id, attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 2 },
          { worker_id: ids.worker2Id, attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 0 },
        ],
      }),
    });
    expect([200, 201]).toContain(attRes.status);

    // Compile GroupTimesheet
    const tsRes = await fetch(`${baseUrl}/manpower/group-timesheets`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        deployment_group_id: ids.dgId,
        start_date: "2026-10-01",
        end_date: "2026-10-31",
      }),
    });
    expect(tsRes.status).toBe(201);
    const ts = await tsRes.json();
    ids.tsId = ts.id;

    // Approve GroupTimesheet (distinct authorized approver per Wave M4 SoD)
    const appRes = await fetch(`${baseUrl}/manpower/group-timesheets/${ts.id}`, {
      method: "PUT",
      headers: { Authorization: adminAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);

    // Verify automatic Manpower -> ProjectCost posting
    // w1 payroll: 8*40 + 2*60 = 440; w2 payroll: 8*30 = 240; Total = 680 SAR (18 hrs)
    const pcRows = await prisma.projectCost.findMany({ where: { sourceKey: `MP-TS-${ts.id}` } });
    expect(pcRows.length).toBe(1);
    expect(pcRows[0].category).toBe("Manpower");
    expect(pcRows[0].sourceModule).toBe("MANPOWER");
    expect(pcRows[0].actualCost).toBe(680);
    expect(pcRows[0].quantity).toBe(18);
  });

  it("M3.4 Generates 1-Click Consolidated ZATCA Invoice from Approved Group Timesheet with trade-grouped HUR lines & idempotency", async () => {
    // Manpower Manager without finance.create -> 403
    const forbidden = await fetch(`${baseUrl}/finance/invoices/from-timesheet/${ids.tsId}`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
    });
    expect(forbidden.status).toBe(403);

    // Finance Manager generates Consolidated ZATCA Invoice
    // w1 billing: 8*90 (720) + 2*135 (270) = 990; w2 billing: 8*65 (520) -> Subtotal = 1510, VAT 15% = 226.50, Gross = 1736.50
    const invRes = await fetch(`${baseUrl}/finance/invoices/from-timesheet/${ids.tsId}`, {
      method: "POST",
      headers: { Authorization: financeMgrAuth, "Content-Type": "application/json" },
    });
    expect(invRes.status).toBe(201);
    const inv = await invRes.json();
    ids.invoiceId = inv.id;

    expect(inv.invoiceTypeCode).toBe("388");
    expect(inv.groupTimesheetId).toBe(ids.tsId);
    expect(inv.linkedReadyRecordCount).toBe(2);
    expect(inv.lines.length).toBe(3); // Welder Reg, Welder OT, Rigger Reg
    expect(inv.lines.every((l: any) => l.unitCode === "HUR")).toBe(true);
    expect(inv.amount).toBe(1510);
    expect(inv.vatAmount).toBe(226.5);
    expect(inv.grossAmount).toBe(1736.5);

    // All linked InvoiceReadyRecords marked INVOICED with financeInvoiceId
    const irrs = await prisma.invoiceReadyRecord.findMany({ where: { group_timesheet_id: ids.tsId } });
    expect(irrs.length).toBe(2);
    expect(irrs.every((r) => r.status === "INVOICED" && r.financeInvoiceId === inv.id)).toBe(true);

    // Second invocation blocked idempotently with 400 DUPLICATE_TIMESHEET_INVOICE
    const dupRes = await fetch(`${baseUrl}/finance/invoices/from-timesheet/${ids.tsId}`, {
      method: "POST",
      headers: { Authorization: adminAuth, "Content-Type": "application/json" },
    });
    expect(dupRes.status).toBe(400);
    const dupBody = await dupRes.json();
    expect(dupBody.code).toBe("DUPLICATE_TIMESHEET_INVOICE");

    // Demobilize crew -> restores Worker.deploymentStatus back to BENCH while HR status stays ACTIVE
    const demobRes = await fetch(`${baseUrl}/manpower/deployment-groups/${ids.dgId}/complete`, {
      method: "POST",
      headers: { Authorization: manpowerMgrAuth, "Content-Type": "application/json" },
    });
    expect(demobRes.status).toBe(200);
    const w1Bench = await prisma.worker.findUnique({ where: { id: ids.worker1Id } });
    expect(w1Bench?.status).toBe("ACTIVE");
    expect(w1Bench?.deploymentStatus).toBe("BENCH");
  });
});
