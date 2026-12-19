import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, JWT_SECRET } from "./utils";
import manpowerRouter from "./routes/manpower";
import payrollRouter from "./routes/payroll";
import financeRouter from "./routes/finance";
import hrPortalRouter from "./routes/hr-portal";
import fleetRouter from "./routes/fleet";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { computeKsaWorkerRates } from "./modules/manpower/manpower-economics.service";

function makeAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(user, JWT_SECRET, { expiresIn: "1h" })}`;
}

describe("Manpower Waves M4 & M5 (Migrations M34-M35): P0 Security, Payroll GL Integrity, Art. 107, Compliance Gates, Cross-Module Availability & Burdened Costing", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `M45-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let financeUser: any;
  let mpMgr1: any;
  let mpMgr2: any;
  let supervisorUser: any;

  let adminAuth = "";
  let financeAuth = "";
  let mpMgr1Auth = "";
  let mpMgr2Auth = "";
  let supervisorAuth = "";

  let client: any;
  let contract: any;
  let project: any;
  let milestone: any;
  let stage: any;
  let equipment: any;
  let reqRec: any;
  let groupRec: any;
  let salariedWorker: any;
  let expiredWorker: any;
  let fleetOpWorker: any;
  let loan1: any;
  let loan2: any;
  const createdJvIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdInvoiceIds: string[] = [];

  beforeAll(async () => {
    const value = JSON.stringify({ payrollProrateAllowancesWithHours: false });
    await prisma.systemSetting.upsert({ where: { key: "global_settings" }, create: { key: "global_settings", value }, update: { value } });
    await AccountingAutomationService.ensureChartOfAccounts();

    // Ensure an approved active PayrollPolicy exists for EXPAT cohort covering 2027-01
    const existingPolicy = await prisma.payrollPolicy.findFirst({
      where: {
        cohort: "EXPAT",
        status: "APPROVED",
        effectiveFrom: { lte: new Date("2027-01-01T00:00:00Z") },
        effectiveTo: { gte: new Date("2027-01-31T23:59:59Z") },
      },
    });
    if (!existingPolicy) {
      await prisma.payrollPolicy.create({
        data: {
          code: `POL-EXPAT-${suffix}`,
          cohort: "EXPAT",
          effectiveFrom: new Date("2026-01-01T00:00:00Z"),
          effectiveTo: new Date("2030-12-31T23:59:59Z"),
          employeeRate: 0,
          employerRate: 0.02,
          wageBasis: "EARNED_WAGES",
          monthlyCap: 45000,
          sourceUrl: "https://gosi.gov.sa/expat-hazard-2pct",
          status: "APPROVED",
          createdBy: "SYSTEM-M45",
          approvedBy: "FINANCE-M45",
          approvedAt: new Date(),
        },
      });
    }

    const mkUser = (tag: string, role: string) =>
      prisma.user.create({
        data: {
          email: `${tag.toLowerCase()}-${suffix}@gcm-test.local`,
          name: `${tag} ${suffix}`,
          passwordHash: "hash",
          role,
        },
      });

    [adminUser, financeUser, mpMgr1, mpMgr2, supervisorUser] = await Promise.all([
      mkUser("Admin", "Admin"),
      mkUser("Finance", "Finance Manager"),
      mkUser("MpMgr1", "Manpower Manager"),
      mkUser("MpMgr2", "Manpower Manager"),
      mkUser("Sup", "Supervisor"),
    ]);

    adminAuth = makeAuth(adminUser);
    financeAuth = makeAuth(financeUser);
    mpMgr1Auth = makeAuth(mpMgr1);
    mpMgr2Auth = makeAuth(mpMgr2);
    supervisorAuth = makeAuth(supervisorUser);

    client = await prisma.client.create({
      data: { code: `CLI-${suffix}`, name: `Yanbu Petrochem ${suffix}` },
    });
    contract = await prisma.contract.create({
      data: {
        code: `CTR-${suffix}`,
        clientId: client.id,
        title: `Turnaround Manpower Supply ${suffix}`,
        value: 2000000,
        status: "ACTIVE",
      },
    });
    project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Jubail Piping Package ${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        status: "ACTIVE",
        billingModel: "TIME_AND_MATERIAL",
      },
    });
    milestone = await prisma.milestone.create({
      data: { code: `MS-${suffix}`, projectId: project.id, name: "Mechanical Erection", estimatedValue: 500000 },
    });
    stage = await prisma.stage.create({
      data: { code: `STG-${suffix}`, milestoneId: milestone.id, name: "Pipe Welding", estManpower: 200000 },
    });

    salariedWorker = await prisma.worker.create({
      data: {
        code: `W-SAL-${suffix}`,
        first_name: "Tariq",
        last_name: "Mansour",
        full_name: `Tariq Mansour ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "EMPLOYEE",
        sponsorshipType: "OWN_SPONSORSHIP",
        nationality: "Egyptian",
        isSaudiNational: false,
        gosiCohort: "EXPAT",
        gosiReviewReference: `REF-${suffix}`,
        gosiReviewedBy: "HR",
        gosiReviewedAt: new Date(),
        trade: "Welder",
        base_salary: 4800,
        housing_allowance: 1200,
        transportation_allowance: 400,
        hourly_rate: 0,
        overtime_rate: 0,
        iqama_number: `2${Date.now().toString().slice(-9)}`,
        iqama_expiry: new Date("2028-12-31T00:00:00Z"),
        iban: "SA0380000000608010167519",
        bank_name: "Al Rajhi Bank",
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    expiredWorker = await prisma.worker.create({
      data: {
        code: `W-EXP-${suffix}`,
        first_name: "Rami",
        last_name: "Expired",
        full_name: `Rami Expired ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "FREELANCER",
        sponsorshipType: "OWN_SPONSORSHIP",
        nationality: "Pakistani",
        isSaudiNational: false,
        trade: "Rigger",
        hourly_rate: 35,
        overtime_rate: 52.5,
        iqama_number: `2${(Date.now() + 1).toString().slice(-9)}`,
        iqama_expiry: new Date("2020-01-01T00:00:00Z"),
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    fleetOpWorker = await prisma.worker.create({
      data: {
        code: `W-FLT-${suffix}`,
        first_name: "Khalid",
        last_name: "CraneOp",
        full_name: `Khalid CraneOp ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "FREELANCER",
        sponsorshipType: "OWN_SPONSORSHIP",
        nationality: "Indian",
        isSaudiNational: false,
        trade: "Crane Operator",
        hourly_rate: 50,
        overtime_rate: 75,
        iqama_number: `2${(Date.now() + 2).toString().slice(-9)}`,
        iqama_expiry: new Date("2028-12-31T00:00:00Z"),
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    equipment = await prisma.equipment.create({
      data: {
        istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), fahasExpiry: new Date("2035-01-01"), code: `EQ-${suffix}`,
        name: `50T Mobile Crane ${suffix}`,
        type: "Crane",
        status: "AVAILABLE",
        ownershipType: "OWNED",
        dailyRate: 2500,
        internalCostRate: 1400,
      },
    });

    // Two distinct active loans on salariedWorker to verify exact PayrollLoanRecovery rollback
    loan1 = await prisma.workerLoan.create({
      data: {
        code: `LN1-${suffix}`,
        workerId: salariedWorker.id,
        loanType: "LOAN",
        principalAmount: 1000,
        monthlyInstallment: 250,
        recoveredAmount: 0,
        remainingBalance: 1000,
        status: "ACTIVE",
      },
    });
    loan2 = await prisma.workerLoan.create({
      data: {
        code: `LN2-${suffix}`,
        workerId: salariedWorker.id,
        loanType: "ADVANCE",
        principalAmount: 600,
        monthlyInstallment: 150,
        recoveredAmount: 0,
        remainingBalance: 600,
        status: "ACTIVE",
      },
    });

    // Build Express test app with JWT middleware
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith("Bearer ")) {
        (req as any).user = jwt.verify(auth.slice(7), JWT_SECRET);
      }
      next();
    });
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/fleet", fleetRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    for (const invId of createdInvoiceIds) {
      await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: invId } }).catch(() => {});
      await prisma.financeInvoice.delete({ where: { id: invId } }).catch(() => {});
    }
    for (const bId of createdBatchIds) {
      await prisma.payrollLoanRecovery.deleteMany({ where: { payrollBatchId: bId } }).catch(() => {});
      await prisma.statutoryPayrollClaim.deleteMany({ where: { payrollBatchId: bId } }).catch(() => {});
      await prisma.payrollBatchSource.deleteMany({ where: { payrollBatchId: bId } }).catch(() => {});
      await prisma.payslip.deleteMany({ where: { batchId: bId } }).catch(() => {});
      await prisma.payrollBatch.delete({ where: { id: bId } }).catch(() => {});
    }
    for (const jvId of createdJvIds) {
      await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: jvId } }).catch(() => {});
      await prisma.journalEntry.delete({ where: { id: jvId } }).catch(() => {});
    }
    if (reqRec) {
      await prisma.invoiceReadyRecord.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.payrollReadyRecord.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      const tss = await prisma.groupTimesheet.findMany({ where: { manpower_requirement_id: reqRec.id } });
      for (const t of tss) {
        await prisma.groupTimesheetWorker.deleteMany({ where: { group_timesheet_id: t.id } }).catch(() => {});
        await prisma.projectCost.deleteMany({ where: { sourceKey: `MP-TS-${t.id}` } }).catch(() => {});
      }
      await prisma.groupTimesheet.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.attendance.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.mobilizationRecord.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.deploymentGroupWorker.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.workerAssignment.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.deploymentGroup.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.manpowerRequirementLine.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.manpowerRequirement.delete({ where: { id: reqRec.id } }).catch(() => {});
    }
    if (equipment) {
      await prisma.equipmentAssignment.deleteMany({ where: { equipmentId: equipment.id } }).catch(() => {});
      await prisma.equipment.delete({ where: { id: equipment.id } }).catch(() => {});
    }
    for (const w of [salariedWorker, expiredWorker, fleetOpWorker]) {
      if (!w) continue;
      await prisma.workerLoan.deleteMany({ where: { workerId: w.id } }).catch(() => {});
      await prisma.workerCertification.deleteMany({ where: { workerId: w.id } }).catch(() => {});
      await prisma.worker.delete({ where: { id: w.id } }).catch(() => {});
    }
    if (stage) await prisma.stage.delete({ where: { id: stage.id } }).catch(() => {});
    if (milestone) await prisma.milestone.delete({ where: { id: milestone.id } }).catch(() => {});
    if (project) await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    if (contract) await prisma.contract.delete({ where: { id: contract.id } }).catch(() => {});
    if (client) await prisma.client.delete({ where: { id: client.id } }).catch(() => {});
    for (const u of [adminUser, financeUser, mpMgr1, mpMgr2, supervisorUser]) {
      if (u) await prisma.user.delete({ where: { id: u.id } }).catch(() => {});
    }
  });

  it("1. Blocks Supervisor/Manpower Manager IBAN & salary hijack (403), closes statutory masking leaks, and enforces Requirement PUT SoD", async () => {
    // Supervisor tries to hijack worker IBAN & base_salary -> MUST be blocked with 403 COMPENSATION_EDIT_FORBIDDEN
    const hijackRes = await fetch(`${baseUrl}/manpower/workers/${salariedWorker.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({ iban: "SA9900000000000000000000", base_salary: 99000 }),
    });
    expect(hijackRes.status).toBe(403);
    const hijackBody = await hijackRes.json();
    expect(hijackBody.code).toBe("COMPENSATION_EDIT_FORBIDDEN");

    // Operational update by Manpower Manager with masked "Restricted" fields passes cleanly without altering IBAN/salary
    const opsRes = await fetch(`${baseUrl}/manpower/workers/${salariedWorker.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ accommodation_location: "Camp B - Room 104", iban: "Restricted", base_salary: "Restricted" }),
    });
    expect(opsRes.status).toBe(200);
    const opsBody = await opsRes.json();
    expect(opsBody.iban).toBe("Restricted");
    expect(opsBody.gosiRegisteredWage).toBe("Restricted");

    const dbWorker = await prisma.worker.findUnique({ where: { id: salariedWorker.id } });
    expect(dbWorker!.iban).toBe("SA0380000000608010167519");
    expect(Number(dbWorker!.base_salary)).toBe(4800);

    // Requirement creation by mpMgr1, self-approval via PUT /requirements/:id -> blocked by SoD (403)
    const createReqRes = await fetch(`${baseUrl}/manpower/requirements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        request_title: `Wave M45 Crew ${suffix}`,
        site_location: "Jubail Zone 2",
        required_start_date: "2027-01-01",
        status: "PENDING_APPROVAL",
        lines: [
          { trade: "Welder", required_quantity: 2, client_regular_rate: 110, client_overtime_rate: 165 },
          { trade: "Rigger", required_quantity: 1, client_regular_rate: 80, client_overtime_rate: 120 },
        ],
      }),
    });
    expect(createReqRes.status).toBe(201);
    reqRec = await createReqRes.json();

    const selfApprovePut = await fetch(`${baseUrl}/manpower/requirements/${reqRec.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(selfApprovePut.status).toBe(403);

    // Second Manpower Manager approves cleanly
    const approvePut = await fetch(`${baseUrl}/manpower/requirements/${reqRec.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(approvePut.status).toBe(200);
  });

  it("2. Enforces Hard KSA Compliance Gate on Mobilization, Bidirectional Fleet <-> Manpower Availability Guard, and WBS Stage Burdened Costing", async () => {
    // Create DeploymentGroup linked to WBS stage
    const dgRes = await fetch(`${baseUrl}/manpower/deployment-groups`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        manpower_requirement_id: reqRec.id,
        name: `Pipe Crew Alpha ${suffix}`,
        stageId: stage.id,
        start_date: "2027-01-01",
      }),
    });
    expect(dgRes.status).toBe(201);
    groupRec = await dgRes.json();

    // Assign fleetOpWorker as active Fleet Operator first -> Manpower bulk-add MUST block with 409 WORKER_ALREADY_COMMITTED
    await prisma.equipmentAssignment.create({
      data: {
        code: `FA-${suffix}`,
        equipmentId: equipment.id,
        projectId: project.id,
        assignmentType: "PROJECT",
        dailyRate: 2500,
        operatorWorkerId: fleetOpWorker.id,
        status: "ACTIVE",
        startDate: new Date("2027-01-01T00:00:00Z"),
      },
    });

    const conflictAdd = await fetch(`${baseUrl}/manpower/deployment-groups/${groupRec.id}/workers/bulk-add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ worker_ids: [fleetOpWorker.id] }),
    });
    expect(conflictAdd.status).toBe(409);
    const conflictBody = await conflictAdd.json();
    expect(conflictBody.code).toBe("WORKER_ALREADY_COMMITTED");
    expect(conflictBody.conflictSource).toBe("FLEET_OPERATOR");

    // Add salariedWorker & expiredWorker to the Manpower crew
    const deniedAdd = await fetch(`${baseUrl}/manpower/deployment-groups/${groupRec.id}/workers/bulk-add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ worker_ids: [salariedWorker.id, expiredWorker.id] }),
    });
    expect(deniedAdd.status).toBe(409);
    await prisma.worker.update({where:{id:expiredWorker.id},data:{iqama_expiry:new Date("2035-01-01")}});
    const addRes = await fetch(`${baseUrl}/manpower/deployment-groups/${groupRec.id}/workers/bulk-add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ worker_ids: [salariedWorker.id, expiredWorker.id] }),
    });
    expect(addRes.status).toBe(200);

    // Verify burdened cost snapshot was stored on DeploymentGroupWorker for salariedWorker
    const dgwSal = await prisma.deploymentGroupWorker.findFirst({
      where: { deployment_group_id: groupRec.id, worker_id: salariedWorker.id },
    });
    expect(Number(dgwSal!.burdenMultiplier)).toBeGreaterThan(1.2);
    expect(Number(dgwSal!.burdenedHourlyCost)).toBeGreaterThan(Number(dgwSal!.worker_regular_cost_rate));

    // Bidirectional check: Fleet dispatch MUST block salariedWorker who is active in Manpower Crew!
    const eq2 = await prisma.equipment.create({
      data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), fahasExpiry: new Date("2035-01-01"), code: `EQ2-${suffix}`, name: "Forklift 5T", type: "Forklift", dailyRate: 800, status: "AVAILABLE", ownershipType: "OWNED" },
    });
    try {
      const fleetAssignRes = await fetch(`${baseUrl}/fleet/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          equipmentId: eq2.id,
          projectId: project.id,
          operatorWorkerId: salariedWorker.id,
          startDate: "2027-01-05",
        }),
      });
      expect(fleetAssignRes.status).toBe(409);
      const fleetAssignBody = await fleetAssignRes.json();
      expect(fleetAssignBody.code).toBe("OPERATOR_DEPLOYED_IN_MANPOWER");
    } finally {
      await prisma.equipment.delete({ where: { id: eq2.id } }).catch(() => {});
    }

    await prisma.worker.update({where:{id:expiredWorker.id},data:{iqama_expiry:new Date("2020-01-01")}});
    // Hard KSA Compliance Gate: expiredWorker mobilization MUST be blocked (409 WORKER_COMPLIANCE_BLOCKED)
    const expMob = await prisma.mobilizationRecord.findFirst({
      where: { deployment_group_id: groupRec.id, worker_id: expiredWorker.id },
    });
    const blockedMobRes = await fetch(`${baseUrl}/manpower/mobilizations/${expMob!.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ status: "COMPLETED", medical_clearance_status: "PASSED" }),
    });
    expect(blockedMobRes.status).toBe(409);
    expect((await blockedMobRes.json()).code).toBe("WORKER_COMPLIANCE_BLOCKED");

    // Renew IQAMA certification -> syncs Worker.iqama_expiry -> Compliance Gate now passes!
    const certRes = await fetch(`${baseUrl}/manpower/workers/${expiredWorker.id}/certifications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ certType: "IQAMA", certNumber: expiredWorker.iqama_number, expiryDate: "2029-06-30" }),
    });
    expect(certRes.status).toBe(201);
    const cert = await certRes.json();

    // Also test PUT /certifications/:certId syncs iqama_expiry
    const putCertRes = await fetch(`${baseUrl}/manpower/certifications/${cert.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ expiryDate: "2030-01-15" }),
    });
    expect(putCertRes.status).toBe(200);
    const syncedW = await prisma.worker.findUnique({ where: { id: expiredWorker.id } });
    expect(new Date(syncedW!.iqama_expiry!).toISOString().slice(0, 10)).toBe("2030-01-15");

    const passMobRes = await fetch(`${baseUrl}/manpower/mobilizations/${expMob!.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        status: "COMPLETED",
        transport_status: "ARRIVED",
        accommodation_status: "CHECKED_IN",
        site_access_status: "APPROVED",
        gate_pass_status: "ISSUED",
        safety_induction_status: "PASSED",
        medical_clearance_status: "PASSED",
        ppe_issue_status: "ISSUED",
      }),
    });
    expect(passMobRes.status).toBe(200);
    const passMob = await passMobRes.json();
    expect(passMob.complianceGateStatus).toBe("PASSED");
    expect(passMob.readinessPct).toBe(100);
  });

  it("3. Enforces Attendance Lock, Overlap & SoD, KSA Art. 107 OT + Holiday Pay, Exact Loan Rollback, Mandatory Accrual GL, Payroll-Before-Invoicing Non-Deadlock & Unified GOSI", async () => {
    // 1. Validate 24h attendance cap
    const badHours = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        work_date: "2027-01-10",
        records: [{ worker_id: salariedWorker.id, attendance_status: "PRESENT", regular_hours: 16, overtime_hours: 10 }],
      }),
    });
    expect(badHours.status).toBe(400);

    // 2. Log valid attendance with Regular (8h) + Overtime (2h) + Official Holiday (4h)
    const okAtt = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        work_date: "2027-01-10",
        records: [
          {
            worker_id: salariedWorker.id,
            attendance_status: "PRESENT",
            regular_hours: 8,
            overtime_hours: 2,
            holiday_hours: 4,
          },
        ],
      }),
    });
    expect(okAtt.status).toBe(201);

    // 3. Create GroupTimesheet as mpMgr1 -> duplicate overlapping period MUST return 409
    const ts1Res = await fetch(`${baseUrl}/manpower/group-timesheets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        start_date: "2027-01-01",
        end_date: "2027-01-31",
      }),
    });
    expect(ts1Res.status).toBe(201);
    const ts1 = await ts1Res.json();

    const dupTsRes = await fetch(`${baseUrl}/manpower/group-timesheets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        start_date: "2027-01-05",
        end_date: "2027-01-20",
      }),
    });
    expect(dupTsRes.status).toBe(409);

    // 4. Timesheet SoD: mpMgr1 cannot self-approve -> 403; mpMgr2 approves -> 200
    const selfTsApp = await fetch(`${baseUrl}/manpower/group-timesheets/${ts1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(selfTsApp.status).toBe(403);

    const tsApp = await fetch(`${baseUrl}/manpower/group-timesheets/${ts1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(tsApp.status).toBe(200);

    // 5. Verify Burdened ProjectCost posted to WBS stage (Stage.actManpower > raw wage!)
    const stageAfter = await prisma.stage.findUnique({ where: { id: stage.id } });
    const rates = computeKsaWorkerRates(salariedWorker);
    expect(rates.overtimeRate).toBeGreaterThanOrEqual(Number(((4800 / 176) * 1.5).toFixed(2))); // Art. 107 >= 1.5x (not legacy 1.10x!)
    expect(stageAfter!.actManpower).toBeGreaterThan(0);

    // 6. Post-approval retroactive attendance tamper MUST return 409 ATTENDANCE_PERIOD_LOCKED
    const lockedAtt = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: supervisorAuth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        work_date: "2027-01-10",
        records: [{ worker_id: salariedWorker.id, attendance_status: "PRESENT", regular_hours: 12, overtime_hours: 0 }],
      }),
    });
    expect(lockedAtt.status).toBe(409);
    expect((await lockedAtt.json()).code).toBe("ATTENDANCE_PERIOD_LOCKED");

    // 7. Compile Payroll Batch #1 -> verifies Art. 107 OT + Holiday Pay + 2 exact PayrollLoanRecovery rows -> REJECT -> exact rollback!
    const batch1Res = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `M45 Reject Rollback ${suffix}`, timesheetIds: [ts1.id] }),
    });
    expect(batch1Res.status).toBe(200);
    const batch1 = await batch1Res.json();
    createdBatchIds.push(batch1.id);

    const slip1 = batch1.payslips.find((p: any) => p.workerId === salariedWorker.id);
    expect(slip1.overtimeSalary).toBeCloseTo(2 * rates.overtimeRate, 2);
    expect(slip1.holidayHours).toBe(4);
    expect(slip1.holidaySalary).toBeCloseTo(4 * rates.holidayRate, 2);
    expect(slip1.loanDeduction).toBe(400); // 250 from loan1 + 150 from loan2

    const recRows = await prisma.payrollLoanRecovery.findMany({ where: { payrollBatchId: batch1.id } });
    expect(recRows).toHaveLength(2);

    // Reject batch1 as Finance Manager -> BOTH loan1 & loan2 must restore EXACTLY to 1000 and 600!
    const rejRes = await fetch(`${baseUrl}/payroll/batches/${batch1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ status: "REJECTED" }),
    });
    expect(rejRes.status).toBe(200);
    const ln1AfterRej = await prisma.workerLoan.findUnique({ where: { id: loan1.id } });
    const ln2AfterRej = await prisma.workerLoan.findUnique({ where: { id: loan2.id } });
    expect(ln1AfterRej!.remainingBalance).toBe(1000);
    expect(ln2AfterRej!.remainingBalance).toBe(600);

    // 8. Re-compile Payroll Batch #2 (sets GroupTimesheet status = PROCESSED, payrollStatus = COMPILED)
    const batch2Res = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `M45 Final Cycle ${suffix}`, timesheetIds: [ts1.id] }),
    });
    expect(batch2Res.status).toBe(200);
    const batch2 = await batch2Res.json();
    createdBatchIds.push(batch2.id);

    // 9. P0-4 NON-DEADLOCK: Payroll ran FIRST (status = PROCESSED), yet Finance 1-Click Consolidated ZATCA Invoice MUST SUCCEED!
    const finQueueRes = await fetch(`${baseUrl}/finance/invoicing/approved-timesheets`, {
      headers: { Authorization: financeAuth },
    });
    expect(finQueueRes.status).toBe(200);
    const finQueue = await finQueueRes.json();
    expect(finQueue.some((t: any) => t.id === ts1.id)).toBe(true);

    const invRes = await fetch(`${baseUrl}/finance/invoices/from-timesheet/${ts1.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
    });
    expect(invRes.status).toBe(201);
    const inv = await invRes.json();
    createdInvoiceIds.push(inv.id);

    const tsAfterInv = await prisma.groupTimesheet.findUnique({ where: { id: ts1.id } });
    expect(tsAfterInv!.billingStatus).toBe("INVOICED");
    expect(tsAfterInv!.payrollStatus).toBe("COMPILED");

    // 10. P0-3 Payroll SoD + Mandatory Stage 1 Accrual GL before Payment
    const selfPayApp = await fetch(`${baseUrl}/payroll/batches/${batch2.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(selfPayApp.status).toBe(403);

    const finPayApp = await fetch(`${baseUrl}/payroll/batches/${batch2.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(finPayApp.status).toBe(200);

    // Attempt payment BEFORE /accrue -> MUST be blocked with 409 PAYROLL_ACCRUAL_REQUIRED
    const payWithoutAccrue = await fetch(`${baseUrl}/payroll/batches/${batch2.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(payWithoutAccrue.status).toBe(409);
    expect((await payWithoutAccrue.json()).code).toBe("PAYROLL_ACCRUAL_REQUIRED");

    // Stage 1 Accrual -> Stage 2 Payment clears 2060 & updates GroupTimesheet.payrollStatus = PAID
    const accrueRes = await fetch(`${baseUrl}/payroll/batches/${batch2.id}/accrue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
    });
    expect(accrueRes.status).toBe(201);
    const accData = await accrueRes.json();
    if (accData.journalEntry?.id) createdJvIds.push(accData.journalEntry.id);

    const payer = await prisma.user.create({data:{name:"Separate payer",role:"Finance Manager",email:"payer-"+suffix+"@fixture.invalid",passwordHash:"test"}});
    const payerToken = `Bearer ${jwt.sign({id:payer.id,role:payer.role,email:payer.email},JWT_SECRET)}`;
    const payOk = await fetch(`${baseUrl}/payroll/batches/${batch2.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: payerToken },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(payOk.status).toBe(200);
    const payData = await payOk.json();
    if (payData.journalEntryId) createdJvIds.push(payData.journalEntryId);

    const tsAfterPay = await prisma.groupTimesheet.findUnique({ where: { id: ts1.id } });
    expect(tsAfterPay!.payrollStatus).toBe("PAID");

    // 11. P0-5 Unified GOSI Report (?scope=all includes GCM-sponsored MANPOWER_WORKER EMPLOYEE!)
    const gosiDefault = await fetch(`${baseUrl}/hr/gosi-report`, { headers: { Authorization: adminAuth } });
    expect(gosiDefault.status).toBe(200);
    const gosiDefBody = await gosiDefault.json();
    expect(gosiDefBody.rows.some((r: any) => r.workerId === salariedWorker.id)).toBe(false);
    expect(gosiDefBody.summary.manpowerGosiEmployeeCount).toBeGreaterThanOrEqual(1);

    const gosiAll = await fetch(`${baseUrl}/hr/gosi-report?scope=all`, { headers: { Authorization: adminAuth } });
    expect(gosiAll.status).toBe(200);
    const gosiAllBody = await gosiAll.json();
    expect(gosiAllBody.rows.some((r: any) => r.workerId === salariedWorker.id)).toBe(true);
  });
});
