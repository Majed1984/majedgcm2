import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import fs from "fs";
import jwt from "jsonwebtoken";
import { prisma, JWT_SECRET, roundHalala } from "./utils";
import manpowerRouter from "./routes/manpower";
import payrollRouter from "./routes/payroll";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { calculateSaudiEosb } from "./services/saudi-payroll-engine";
import {
  computeKsaWorkerRates,
  computeTimesheetWorkerBurdenedCost,
} from "./modules/manpower/manpower-economics.service";

function makeAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(user, JWT_SECRET, { expiresIn: "1h" })}`;
}

describe("Tenth Review Group 4: Single Canonical EOSB Accrual Across Economics, Timesheets, and Payroll", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `G4-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let mpMgr1: any;
  let mpMgr2: any;
  let adminAuth = "";
  let mpMgr2Auth = "";

  let client: any;
  let contract: any;
  let project: any;
  let milestone: any;
  let stage: any;
  let reqRec: any;
  let reqLine: any;
  let groupRec: any;
  let seniorWorker: any;
  let assignment: any;
  let dgw: any;
  let timesheet: any;
  const createdBatchIds: string[] = [];

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    // Ensure approved LEGACY PayrollPolicy exists for 2026-06
    const existingPolicy = await prisma.payrollPolicy.findFirst({
      where: {
        cohort: "LEGACY",
        status: "APPROVED",
        effectiveFrom: { lte: new Date("2026-06-01T00:00:00Z") },
        effectiveTo: { gte: new Date("2026-06-30T23:59:59Z") },
      },
    });
    if (!existingPolicy) {
      await prisma.payrollPolicy.create({
        data: {
          code: `POL-SA-${suffix}`,
          cohort: "LEGACY",
          effectiveFrom: new Date("2025-01-01T00:00:00Z"),
          effectiveTo: new Date("2030-12-31T23:59:59Z"),
          employeeRate: 0.0975,
          employerRate: 0.1175,
          wageBasis: "BASIC_PLUS_HOUSING",
          monthlyCap: 45000,
          sourceUrl: "https://gosi.gov.sa/legacy-saudi",
          status: "APPROVED",
          createdBy: "SYSTEM-G4",
          approvedBy: "FINANCE-G4",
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

    [adminUser, mpMgr1, mpMgr2] = await Promise.all([
      mkUser("Admin", "Admin"),
      mkUser("MpMgr1", "Manpower Manager"),
      mkUser("MpMgr2", "Manpower Manager"),
    ]);

    adminAuth = makeAuth(adminUser);
    mpMgr2Auth = makeAuth(mpMgr2);

    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith("Bearer ")) {
        try {
          req.user = jwt.verify(auth.slice(7), JWT_SECRET);
        } catch {
          // ignore
        }
      }
      next();
    });
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/payroll", payrollRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    client = await prisma.client.create({
      data: { code: `CLI-${suffix}`, name: `EOSB Client ${suffix}` },
    });
    contract = await prisma.contract.create({
      data: {
        code: `CTR-${suffix}`,
        clientId: client.id,
        title: `EOSB Contract ${suffix}`,
        value: 1000000,
        status: "ACTIVE",
      },
    });
    project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `EOSB Project ${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        status: "ACTIVE",
        billingModel: "TIME_AND_MATERIAL",
      },
    });
    milestone = await prisma.milestone.create({
      data: { code: `MS-${suffix}`, projectId: project.id, name: "Structural", estimatedValue: 200000 },
    });
    stage = await prisma.stage.create({
      data: { code: `STG-${suffix}`, milestoneId: milestone.id, name: "Senior Crew", estManpower: 100000 },
    });

    // Salaried EMPLOYEE with 6.5 years of service as of 2026-06-30 -> EOSB must be wage / 12 (NOT / 24!)
    seniorWorker = await prisma.worker.create({
      data: {
        code: `W-SEN-${suffix}`,
        first_name: "Fahad",
        last_name: "Al-Harbi",
        full_name: `Fahad Al-Harbi ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "EMPLOYEE",
        sponsorshipType: "OWN_SPONSORSHIP",
        nationality: "Saudi Arabia",
        isSaudiNational: true,
        gosiCohort: "LEGACY",
        gosiReviewReference: `REF-${suffix}`,
        gosiReviewedBy: "HR",
        gosiReviewedAt: new Date(),
        hireDate: new Date("2020-01-01T00:00:00Z"),
        allowanceEligible: true,
        trade: "Lead Engineer",
        base_salary: 8000,
        housing_allowance: 2000,
        transportation_allowance: 500,
        other_allowances: 300,
        hourly_rate: 0,
        overtime_rate: 0,
        iqama_number: `1${Date.now().toString().slice(-9)}`,
        iqama_expiry: new Date("2035-01-01T00:00:00Z"),
        iban: "SA4420000001234567891234",
        bank_name: "Al Rajhi Bank",
        status: "ACTIVE",
        deploymentStatus: "MOBILIZED",
      },
    });

    reqRec = await prisma.manpowerRequirement.create({
      data: {
        code: `MPR-${suffix}`,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        request_title: `EOSB Requirement ${suffix}`,
        request_date: new Date("2026-06-01T00:00:00Z"),
        required_start_date: new Date("2026-06-01T00:00:00Z"),
        requested_by: mpMgr1.id,
        status: "ACTIVE",
      },
    });
    reqLine = await prisma.manpowerRequirementLine.create({
      data: {
        code: `MPL-${suffix}`,
        manpower_requirement_id: reqRec.id,
        stageId: stage.id,
        trade: "Lead Engineer",
        required_quantity: 1,
        start_date: new Date("2026-06-01T00:00:00Z"),
        client_regular_rate: 120,
        client_overtime_rate: 180,
      },
    });
    groupRec = await prisma.deploymentGroup.create({
      data: {
        code: `DG-${suffix}`,
        name: `EOSB Crew ${suffix}`,
        manpower_requirement_id: reqRec.id,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        start_date: new Date("2026-06-01T00:00:00Z"),
        status: "ACTIVE",
        created_by: mpMgr1.id,
      },
    });
    assignment = await prisma.workerAssignment.create({
      data: {
        code: `ASN-${suffix}`,
        worker_id: seniorWorker.id,
        manpower_requirement_id: reqRec.id,
        manpower_requirement_line_id: reqLine.id,
        deployment_group_id: groupRec.id,
        client_id: client.id,
        clientId: client.id,
        contract_id: contract.id,
        contractId: contract.id,
        project_id: project.id,
        projectId: project.id,
        start_date: new Date("2026-06-01T00:00:00Z"),
        status: "ACTIVE",
      },
    });
    dgw = await prisma.deploymentGroupWorker.create({
      data: {
        code: `DGW-${suffix}`,
        deployment_group_id: groupRec.id,
        worker_id: seniorWorker.id,
        worker_assignment_id: assignment.id,
        manpower_requirement_id: reqRec.id,
        manpower_requirement_line_id: reqLine.id,
        trade: "Lead Engineer",
        client_regular_rate: 120,
        client_overtime_rate: 180,
        start_date: new Date("2026-06-01T00:00:00Z"),
        status: "ACTIVE",
        added_by: mpMgr1.name,
      },
    });

    timesheet = await prisma.groupTimesheet.create({
      data: {
        code: `GTS-${suffix}`,
        deployment_group_id: groupRec.id,
        manpower_requirement_id: reqRec.id,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        period_start: new Date("2026-06-01T00:00:00Z"),
        period_end: new Date("2026-06-30T00:00:00Z"),
        status: "SUBMITTED",
        submitted_by: mpMgr1.name,
        submittedByUserId: mpMgr1.id,
        total_regular_hours: 176,
        total_overtime_hours: 0,
        workers: {
          create: {
            worker_id: seniorWorker.id,
            deployment_group_worker_id: dgw.id,
            regular_hours: 176,
            overtime_hours: 0,
            approved_regular_hours: 176,
            approved_overtime_hours: 0,
          },
        },
      },
      include: { workers: true },
    });
  });

  afterAll(async () => {
    if (server) server.close();
    try {
      for (const bid of createdBatchIds) {
        await prisma.payrollLoanRecovery.deleteMany({ where: { payrollBatchId: bid } });
        await prisma.payslip.deleteMany({ where: { batchId: bid } });
        await prisma.payrollBatchSource.deleteMany({ where: { payrollBatchId: bid } });
        await prisma.payrollReadyRecord.updateMany({ where: { payroll_batch_id: bid }, data: { payroll_batch_id: null } });
        await prisma.payrollBatch.deleteMany({ where: { id: bid } });
      }
      if (timesheet?.id) {
        await prisma.payrollReadyRecord.deleteMany({ where: { group_timesheet_id: timesheet.id } });
        await prisma.invoiceReadyRecord.deleteMany({ where: { group_timesheet_id: timesheet.id } });
        if (project?.id) await prisma.projectCost.deleteMany({ where: { projectId: project.id } });
        await prisma.groupTimesheetWorker.deleteMany({ where: { group_timesheet_id: timesheet.id } });
        await prisma.groupTimesheet.deleteMany({ where: { id: timesheet.id } });
      }
      if (dgw?.id) await prisma.deploymentGroupWorker.deleteMany({ where: { id: dgw.id } });
      if (assignment?.id) await prisma.workerAssignment.deleteMany({ where: { id: assignment.id } });
      if (groupRec?.id) await prisma.deploymentGroup.deleteMany({ where: { id: groupRec.id } });
      if (reqLine?.id) await prisma.manpowerRequirementLine.deleteMany({ where: { id: reqLine.id } });
      if (reqRec?.id) await prisma.manpowerRequirement.deleteMany({ where: { id: reqRec.id } });
      if (seniorWorker?.id) await prisma.worker.deleteMany({ where: { id: seniorWorker.id } });
      if (stage?.id) await prisma.stage.deleteMany({ where: { id: stage.id } });
      if (milestone?.id) await prisma.milestone.deleteMany({ where: { id: milestone.id } });
      if (project?.id) await prisma.project.deleteMany({ where: { id: project.id } });
      if (contract?.id) await prisma.contract.deleteMany({ where: { id: contract.id } });
      if (client?.id) await prisma.client.deleteMany({ where: { id: client.id } });
      await prisma.payrollPolicy.deleteMany({ where: { code: `POL-SA-${suffix}` } });
      const userIds = [adminUser?.id, mpMgr1?.id, mpMgr2?.id].filter(Boolean);
      if (userIds.length) {
        await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } catch {
      // ignore cleanup errors
    }
  });

  it("1. Matches calculateSaudiEosb across <5yr, >=5yr, 5yr rollover, allowanceEligible=false, and FREELANCER", () => {
    const asOf = new Date("2026-06-30T00:00:00Z");

    // < 5 years tenure (4 years): 0.5 month/yr = wage / 24
    const junior = {
      employmentType: "EMPLOYEE",
      isSaudiNational: true,
      nationality: "Saudi Arabia",
      allowanceEligible: true,
      hireDate: new Date("2022-06-30T00:00:00Z"),
      base_salary: 6000,
      housing_allowance: 1500,
      transportation_allowance: 500,
      other_allowances: 400,
      hourly_rate: 0,
    };
    const juniorRates = computeKsaWorkerRates(junior, undefined, asOf);
    const juniorEosb = calculateSaudiEosb({
      employmentType: "EMPLOYEE",
      hireDate: junior.hireDate,
      asOfDate: asOf,
      monthlyWageBase: 8400,
    });
    expect(juniorEosb.monthlyAccrualProvision).toBe(350); // 8400 / 24
    expect(juniorRates.monthlyEosb).toBe(juniorEosb.monthlyAccrualProvision);

    // >= 5 years tenure (6 years): 1.0 month/yr = wage / 12 (FAILS on old / 24 formula which returned 350!)
    const senior = { ...junior, hireDate: new Date("2020-06-30T00:00:00Z") };
    const seniorRates = computeKsaWorkerRates(senior, undefined, asOf);
    const seniorEosb = calculateSaudiEosb({
      employmentType: "EMPLOYEE",
      hireDate: senior.hireDate,
      asOfDate: asOf,
      monthlyWageBase: 8400,
    });
    expect(seniorEosb.monthlyAccrualProvision).toBe(700); // 8400 / 12
    expect(seniorRates.monthlyEosb).toBe(700);
    expect(seniorRates.monthlyEosb).toBe(seniorEosb.monthlyAccrualProvision);
    expect(seniorRates.burdenedHourlyCost).toBeGreaterThan(juniorRates.burdenedHourlyCost);
    expect(roundHalala((seniorRates.burdenedHourlyCost - juniorRates.burdenedHourlyCost) * 176)).toBeCloseTo(350, 0);

    // Rollover right across the 5-year threshold using asOfDate
    const rolloverWorker = { ...junior, hireDate: new Date("2021-06-15T00:00:00Z") };
    const beforeFive = computeKsaWorkerRates(rolloverWorker, undefined, new Date("2026-06-01T00:00:00Z"));
    const afterFive = computeKsaWorkerRates(rolloverWorker, undefined, new Date("2026-06-30T00:00:00Z"));
    expect(beforeFive.monthlyEosb).toBe(350);
    expect(afterFive.monthlyEosb).toBe(700);

    // allowanceEligible: false excludes allowances from BOTH monthlyAllowances and EOSB wage base
    const noAllowancesSenior = { ...senior, allowanceEligible: false };
    const noAllowRates = computeKsaWorkerRates(noAllowancesSenior, undefined, asOf);
    expect(noAllowRates.monthlyAllowances).toBe(0);
    expect(noAllowRates.monthlyEosb).toBe(500); // 6000 / 12

    // FREELANCER gets 0 EOSB
    const freelancer = { ...senior, employmentType: "FREELANCER", hourly_rate: 65 };
    const flRates = computeKsaWorkerRates(freelancer, undefined, asOf);
    expect(flRates.monthlyEosb).toBe(0);
  });

  it("2. Timesheet approval burdened cost and compiled payroll batch use the exact same >=5yr EOSB accrual", async () => {
    const periodEnd = new Date("2026-06-30T00:00:00Z");
    const expectedEosb = calculateSaudiEosb({
      employmentType: "EMPLOYEE",
      hireDate: seniorWorker.hireDate,
      asOfDate: periodEnd,
      monthlyWageBase: 10800, // 8000 + 2000 + 500 + 300
    });
    expect(expectedEosb.monthlyAccrualProvision).toBe(900); // 10800 / 12 (old code produced 450!)

    const expectedBreakdown = computeTimesheetWorkerBurdenedCost(seniorWorker, 176, 0, 0, periodEnd);
    expect(expectedBreakdown.rates.monthlyEosb).toBe(900);

    // Approve timesheet as mpMgr2 (SoD compliant)
    const appRes = await fetch(`${baseUrl}/manpower/group-timesheets/${timesheet.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);

    const updatedWorkerTs = await prisma.groupTimesheetWorker.findFirst({
      where: { group_timesheet_id: timesheet.id, worker_id: seniorWorker.id },
    });
    expect(Number(updatedWorkerTs!.burdened_cost_total)).toBe(expectedBreakdown.totalBurdenedCost);

    // Verify Stage.actManpower received the exact >=5yr burdened labor cost (includes 900 SAR EOSB, not 450 SAR)
    const stageAfter = await prisma.stage.findUnique({ where: { id: stage.id } });
    expect(Number(stageAfter!.actManpower)).toBe(expectedBreakdown.totalBurdenedCost);

    // Compile payroll batch from the approved timesheet -> payslip.eosbAccrual MUST match rates.monthlyEosb!
    const batchRes = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `G4 EOSB Parity Batch ${suffix}`, timesheetIds: [timesheet.id] }),
    });
    expect(batchRes.status).toBe(200);
    const batch = await batchRes.json();
    createdBatchIds.push(batch.id);

    const slip = batch.payslips.find((p: any) => p.workerId === seniorWorker.id);
    expect(slip).toBeTruthy();
    expect(Number(slip.eosbAccrual)).toBe(900);
    expect(Number(slip.eosbAccrual)).toBe(expectedBreakdown.rates.monthlyEosb);
  });

  it("3. Keeps calculateSaudiEosb as the single EOSB /24 formula site in server code", () => {
    const economicsSrc = fs.readFileSync("server/modules/manpower/manpower-economics.service.ts", "utf8");
    expect(economicsSrc).toContain("calculateSaudiEosb");
    expect(economicsSrc).not.toMatch(/\/\s*24\b/);
  });
});
