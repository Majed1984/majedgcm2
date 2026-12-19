import fs from "node:fs";
import adminRouter from "./routes/admin";
import {dispatchEligibility} from "./services/dispatch-eligibility";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group5-fleet-manpower-payroll");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, DEFAULT_SYSTEM_SETTINGS } from "./utils";
import fleetRouter from "./routes/fleet";
import manpowerRouter from "./routes/manpower";
import hrPortalRouter from "./routes/hr-portal";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { computeShiftFinancials } from "./modules/fleet/fleet-pricing.service";
import { evaluateDispatchComplianceGate } from "./modules/fleet/fleet-compliance.service";
import { evaluateWorkerComplianceGate } from "./modules/manpower/manpower-compliance.service";
import { accrueSubcontractedTimesheet } from "./modules/manpower/manpower-enterprise.service";
import {
  computeKsaWorkerRates,
  computeTieredSickLeavePayFactor,
  computeJoinerProrationFactor,
} from "./modules/manpower/manpower-economics.service";

describe("Group 5 Regression Suite — Fleet, Manpower & Payroll Rules (5a–5d)", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `G5-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let fmUser: any;
  let fleetMgrUser: any;

  let adminAuth = "";
  let fmAuth = "";
  let fleetMgrAuth = "";
  let testProject: any;

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group5-fleet-manpower-payroll");
    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    fmUser = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    fleetMgrUser = await prisma.user.create({
      data: { email: `fleetmgr-${suffix}@test.local`, name: "Fleet Manager G5", passwordHash: "hash", role: "Fleet Manager" },
    });

    const sign = (u: any) =>
      `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    adminAuth = sign(adminUser);
    fmAuth = sign(fmUser);
    fleetMgrAuth = sign(fleetMgrUser);

    const baseClient = await prisma.client.findFirstOrThrow();
    testProject = await prisma.project.create({
      data: {
        code: `PRJ-G5-${suffix}`,
        title: `Group 5 Test Project ${suffix}`,
        clientId: baseClient.id,
        status: "ACTIVE",
        contractValue: 500000,
      },
    });

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/admin",adminRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/hr", hrPortalRouter);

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
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("holds reference-only payroll changes until independent approval, logs both actors and prevents replay",async()=>{
    const reviewer=await prisma.user.create({data:{email:suffix+"@review.test",role:"System Admin",passwordHash:"x",name:"Reviewer"}});
    const auth="Bearer "+jwt.sign({id:reviewer.id,email:reviewer.email,role:reviewer.role},secret,{expiresIn:"1h"});
    const put=(Authorization:string,data:any)=>fetch(baseUrl+"/admin/settings",{method:"PUT",headers:{Authorization,"Content-Type":"application/json"},body:JSON.stringify(data)});
    const {getSystemSettings}=await import("./utils");
    const before=await getSystemSettings();
    const proposal=await put(adminAuth,{payrollOvertimeDivisorHours:176,payrollDeductionCapPct:42,payrollRamadanStart:"2027-02-08",payrollRamadanEnd:"2027-03-08",payrollApprovalReference:"HR-review-17"});
    expect(proposal.status,await proposal.clone().text()).toBe(202);
    expect((await getSystemSettings()).payrollOvertimeDivisorHours).toBe(before.payrollOvertimeDivisorHours);
    const payrollApprovalId=(await proposal.json()).settings.pendingPayrollPolicy.id;
    expect((await put(adminAuth,{payrollApprovalId})).status).toBe(403);
    expect((await put(auth,{payrollApprovalId,payrollDeductionCapPct:99})).status).toBe(200);
    expect((await getSystemSettings()).payrollDeductionCapPct).toBe(42);
    expect((await put(auth,{payrollApprovalId})).status).toBe(409);
    const audit=await prisma.auditLog.findFirstOrThrow({where:{entity:"SystemSettings",action:"APPROVE",details:{contains:payrollApprovalId}}});
    expect(audit.details).toContain(adminUser.id);
    expect(audit.details).toContain(reviewer.id);
  });

  it.each(["fleet","project","manpower","enterprise"] as const)("requires expiry and audits %s dispatch override",async entry=>{
    const worker=await prisma.worker.create({data:{code:entry+suffix,first_name:"Test",last_name:"Worker",full_name:"Test Worker",isSaudiNational:false,personnelDomain:"MANPOWER_WORKER"}});
    const target=entry==="project"?{equipment:{id:"eq-"+suffix,type:"Crane"}}:{workerId:worker.id};
    const check=(reason:string)=>dispatchEligibility(prisma,entry,target,new Date(),{actor:adminUser,reason,code:"BLOCKED"});
    await expect(check("")).rejects.toMatchObject({httpStatus:409});
    expect((await check("Approved renewal evidence")).overridden).toBe(true);
    const row=await prisma.auditLog.findFirstOrThrow({where:{action:"OVERRIDE",entityId:target.equipment?.id??worker.id}});
    expect(row.actorId).toBe(adminUser.id);
    expect(row.details).toContain("Approved renewal evidence");
  });

  it("5a. Fuel logs create as PENDING and post GL/ProjectCost only on independent approval; no 50 SAR/h fallback; compliance gates fail closed on empty expiry & check end date", async () => {
    const project = testProject;
    const eq = await prisma.equipment.create({
      data: {
        code: `EQ-5A-${suffix}`,
        name: `Crane 5A ${suffix}`,
        type: "Crane",
        dailyRate: 1600,
        status: "AVAILABLE",
      },
    });

    // Create fuel log -> PENDING, no GL, no ProjectCost yet
    const fuelRes = await fetch(`${baseUrl}/fleet/fuel-logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fleetMgrAuth },
      body: JSON.stringify({
        equipmentId: eq.id,
        projectId: project.id,
        liters: 100,
        unitPrice: 2.5,
        sourceType: "EXTERNAL_STATION",
        stationRef: "SASCO Yanbu",
      }),
    });
    expect(fuelRes.status).toBe(201);
    const fuelLog = await fuelRes.json();
    expect(fuelLog.status).toBe("PENDING");
    expect(fuelLog.journalEntryId).toBeNull();
    const pcBefore = await prisma.projectCost.findFirst({ where: { sourceKey: `FLEET-FUEL-${fuelLog.id}` } });
    expect(pcBefore).toBeNull();

    // Same user (Fleet Manager, HAS fleet:approve) cannot self-approve -> 403
    const selfApp = await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLog.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fleetMgrAuth },
    });
    expect(selfApp.status).toBe(403);
    expect((await selfApp.json()).code).toBe("FUEL_LOG_SELF_APPROVAL_DENIED");

    // Different user (Finance Manager) approves -> APPROVED + GL + ProjectCost
    const okApp = await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLog.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
    });
    expect(okApp.status).toBe(200);
    const approved = await okApp.json();
    expect(approved.status).toBe("APPROVED");
    expect(approved.journalEntryId).toBeTruthy();
    expect(approved.projectCostPosted).toBe(true);

    // No 50 SAR/h fallback when no rate resolves
    expect(() =>
      computeShiftFinancials(
        { workingHours: 8, billingDailyRate: 0, internalCostDailyRate: 0, explicitHourlyRate: null },
        false
      )
    ).toThrow(/No equipment rate resolved/i);

    // Equipment compliance gate fails closed when expiry dates are empty for dispatchable asset
    const emptyGate = evaluateDispatchComplianceGate(
      { code: "EQ-X", name: "Truck", type: "Truck", istimaraExpiry: null, insuranceExpiry: null },
      new Date(),
      { requireExpiryDates: true }
    );
    expect(emptyGate.allowed).toBe(false);
    expect(emptyGate.blockingReasons.length).toBeGreaterThanOrEqual(2);

    // Evaluated against assignment end date (valid today, expires before assignment end date)
    const expMid = new Date(Date.now() + 10 * 86400_000);
    const assignEnd = new Date(Date.now() + 30 * 86400_000);
    const endDateGate = evaluateDispatchComplianceGate(
      { code: "EQ-Y", name: "Generator", type: "Generator", istimaraExpiry: expMid, insuranceExpiry: expMid },
      assignEnd,
      { requireExpiryDates: true }
    );
    expect(endDateGate.allowed).toBe(false);

    // Worker compliance gate fails closed when non-Saudi iqama_expiry is empty
    const noIqamaWorker = await prisma.worker.create({
      data: {
        code: `WRK-5A-${suffix}`,
        first_name: "Expat",
        last_name: "NoExpiry",
        full_name: "Expat NoExpiry",
        isSaudiNational: false,
        iqama_expiry: null,
        status: "ACTIVE",
      },
    });
    const wGate = await evaluateWorkerComplianceGate(prisma, noIqamaWorker.id, assignEnd, { requireExpiryDates: true });
    expect(wGate.status).toBe("BLOCKED");
  });

  it("5b. Attendance locks on non-rejected timesheets, audits updates, and vendor accrual uses contract OT/holiday rates & period end date", async () => {
    const vendor = await prisma.client.create({
      data: { code: `VN-5B-${suffix}`, name: `Manpower Vendor ${suffix}`, type: "VENDOR" },
    });
    const client = await prisma.client.findFirstOrThrow();
    const project = testProject;

    const worker = await prisma.worker.create({
      data: {
        code: `WRK-5B-${suffix}`,
        first_name: "Vendor",
        last_name: "Tech",
        full_name: "Vendor Tech",
        personnelDomain: "MANPOWER_WORKER",
        sponsorshipType: "VENDOR_SUBCONTRACTED",
        vendorId: vendor.id,
        vendorHourlyCostRate: 20,
        vendorOvertimeCostRate: 35,
        vendorHolidayCostRate: 45,
        status: "ACTIVE",
      },
    });

    const baseContract = await prisma.contract.findFirstOrThrow();
    const reqRec = await prisma.manpowerRequirement.create({
      data: {
        code: `REQ-5B-${suffix}`,
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        request_title: "Civil Helpers",
        request_date: new Date("2026-06-01T00:00:00Z"),
        required_start_date: new Date("2026-06-01T00:00:00Z"),
        requested_by: adminUser.email,
        status: "ACTIVE",
      },
    });
    const reqLine = await prisma.manpowerRequirementLine.create({
      data: {
        code: `MRL-5B-${suffix}`,
        manpower_requirement_id: reqRec.id,
        trade: "Civil Helper",
        required_quantity: 2,
        start_date: new Date("2026-06-01T00:00:00Z"),
      },
    });
    const dg = await prisma.deploymentGroup.create({
      data: {
        code: `DG-5B-${suffix}`,
        name: `Crew 5B ${suffix}`,
        manpower_requirement_id: reqRec.id,
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        status: "ACTIVE",
        start_date: new Date("2026-06-01T00:00:00Z"),
        site_location: "Yanbu",
        created_by: adminUser.email,
      },
    });
    const wa = await prisma.workerAssignment.create({
      data: {
        code: `WA-5B-${suffix}`,
        worker_id: worker.id,
        manpower_requirement_id: reqRec.id,
        deployment_group_id: dg.id,
        client_id: client.id,
        project_id: project.id,
        status: "ACTIVE",
        start_date: new Date("2026-06-01T00:00:00Z"),
      },
    });
    await prisma.deploymentGroupWorker.create({
      data: {
        code: `DGW-5B-${suffix}`,
        manpower_requirement_id: reqRec.id,
        manpower_requirement_line_id: reqLine.id,
        deployment_group_id: dg.id,
        worker_id: worker.id,
        worker_assignment_id: wa.id,
        trade: "Civil Helper",
        start_date: new Date("2026-06-01T00:00:00Z"),
        added_by: adminUser.email,
        status: "ACTIVE",
        client_regular_rate: 0,
        client_overtime_rate: 0,
      },
    });

    // Record attendance on 2026-06-10 then update it -> UPDATE must be audited even without correction flag
    const att1 = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: dg.id,
        work_date: "2026-06-10",
        attendance_rows: [{ worker_id: worker.id, attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 0 }],
      }),
    });
    expect(att1.status).toBe(201);

    const att2 = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: dg.id,
        work_date: "2026-06-10",
        attendance_rows: [{ worker_id: worker.id, attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 2 }],
      }),
    });
    expect(att2.status).toBe(201);
    const attAudits = await prisma.auditLog.findMany({ where: { entity: "Attendance", action: "UPDATE" } });
    expect(attAudits.length).toBeGreaterThanOrEqual(1);

    // Create a DRAFT (non-rejected) timesheet covering 2026-06-01..2026-06-30 -> attendance on 2026-06-10 is now LOCKED
    const periodEnd = new Date("2026-06-30T00:00:00Z");
    const ts = await prisma.groupTimesheet.create({
      data: {
        code: `GTS-5B-${suffix}`,
        deployment_group_id: dg.id,
        manpower_requirement_id: reqRec.id,
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        period_start: new Date("2026-06-01T00:00:00Z"),
        period_end: periodEnd,
        status: "DRAFT",
        workers: {
          create: [
            {
              worker_id: worker.id,
              regular_hours: 10,
              overtime_hours: 2,
              holiday_hours: 4,
              approved_regular_hours: 10,
              approved_overtime_hours: 2,
              approved_holiday_hours: 4,
            },
          ],
        },
      },
    });

    const lockedAtt = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: dg.id,
        work_date: "2026-06-10",
        attendance_rows: [{ worker_id: worker.id, attendance_status: "PRESENT", regular_hours: 6, overtime_hours: 0 }],
      }),
    });
    expect(lockedAtt.status).toBe(409);
    expect((await lockedAtt.json()).code).toBe("ATTENDANCE_PERIOD_LOCKED");

    // Approve timesheet & accrue vendor AP -> subtotal = 10*20 + 2*35 + 4*45 = 200 + 70 + 180 = 450, entryDate = period_end (2026-06-30)
    await prisma.groupTimesheet.update({ where: { id: ts.id }, data: { status: "APPROVED" } });
    const accrualRes = await accrueSubcontractedTimesheet(ts.id, adminUser);
    const accrualsList = Array.isArray(accrualRes) ? accrualRes : (accrualRes as any).accruals;
    expect(accrualsList).toHaveLength(1);
    const createdAccrual = accrualsList[0].accrual ?? accrualsList[0];
    expect(createdAccrual.subtotalAmount).toBe(450);
    const jv = await prisma.journalEntry.findUniqueOrThrow({ where: { id: createdAccrual.journalEntryId! } });
    expect(new Date(jv.entryDate).toISOString().slice(0, 10)).toBe("2026-06-30");
  });

  it("5c. Allows approving usage with no project for internal/yard equipment and skips compliance gate on ACTIVE-to-ACTIVE non-compliance edits", async () => {
    const yardEq = await prisma.equipment.create({
      data: {
        code: `EQ-YARD-${suffix}`,
        name: `Yard Forklift ${suffix}`,
        type: "Forklift",
        dailyRate: 400,
        isInternalYardUse: true,
        status: "AVAILABLE",
      },
    });

    const usage = await prisma.equipmentUsage.create({
      data: {
        code: `EQU-YARD-${suffix}`,
        equipmentId: yardEq.id,
        projectId: null,
        date: new Date(),
        hoursUsed: 4,
        cost: 200,
        status: "SUBMITTED",
        submittedById: fleetMgrUser.id,
      },
    });

    // Approve usage with no project for isInternalYardUse=true -> 200 (not 409)
    const appRes = await fetch(`${baseUrl}/fleet/usage/${usage.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);
    expect((await appRes.json()).status).toBe("APPROVED");

    // ACTIVE-to-ACTIVE edit of non-compliance field (dailyRate) skips compliance gate even when expiry dates are missing
    const nonCompEq = await prisma.equipment.create({
      data: {
        code: `EQ-ACT-${suffix}`,
        name: `Active Crane ${suffix}`,
        type: "Crane",
        dailyRate: 1000,
        istimaraExpiry: null,
        insuranceExpiry: null,
        status: "ASSIGNED",
      },
    });
    const project = testProject;
    const activeAsg = await prisma.equipmentAssignment.create({
      data: {
        code: `EASG-ACT-${suffix}`,
        equipmentId: nonCompEq.id,
        projectId: project.id,
        assignmentType: "PROJECT",
        startDate: new Date("2026-01-01T00:00:00Z"),
        dailyRate: 1000,
        status: "ACTIVE",
      },
    });
    const editRes = await fetch(`${baseUrl}/fleet/assignments/${activeAsg.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ dailyRate: 1200 }),
    });
    expect(editRes.status).toBe(200);
    expect((await editRes.json()).dailyRate).toBe(1200);
  });

  it("5d. Payroll policy settings defaults, single overtime divisor, gross expense + penalty income accrual journal, and /hr/employees DTO & salary clearance", async () => {
    // Policy defaults exist and are configurable
    expect(DEFAULT_SYSTEM_SETTINGS.payrollDeductionCapPct).toBe(50);
    expect(DEFAULT_SYSTEM_SETTINGS.payrollProrateAllowancesWithHours).toBe(true);
    expect(DEFAULT_SYSTEM_SETTINGS.payrollProrateJoinersByDays).toBe(true);
    expect(DEFAULT_SYSTEM_SETTINGS.payrollTieredSickLeaveEnabled).toBe(true);
    expect(DEFAULT_SYSTEM_SETTINGS.payrollRamadanReducedHoursPerDay).toBe(6);
    expect(DEFAULT_SYSTEM_SETTINGS.payrollOvertimeDivisorHours).toBe(240);

    // Tiered sick leave & joiner proration helpers
    expect(computeTieredSickLeavePayFactor(15, true)).toBe(1.0);
    expect([30,31,90,91].map(day => computeTieredSickLeavePayFactor(day, true))).toEqual([1,0.75,0.75,0]);
    expect(computeTieredSickLeavePayFactor(45, true)).toBe(0.75);
    expect(computeTieredSickLeavePayFactor(100, true)).toBe(0.0);
    const midMonthJoin = computeJoinerProrationFactor(
      new Date("2026-06-16T00:00:00Z"),
      new Date("2026-06-01T00:00:00Z"),
      new Date("2026-06-30T00:00:00Z"),
      true
    );
    expect(midMonthJoin).toBeCloseTo(0.5, 2);

    // Single overtime divisor: base 4800 + allowances 1200 = 6000; 6000/240 + 0.5*(4800/240) = 25 + 10 = 35
    const rates = computeKsaWorkerRates(
      { base_salary: 4800, housing_allowance: 1200, hourly_rate: 0, overtime_rate: 0, employmentType: "EMPLOYEE" },
      { payrollOvertimeDivisorHours: 240 }
    );
    expect(rates.overtimeRate).toBe(40.91); // higher 1.5 × basic / 176 floor

    // Accrual journal debits GROSS expense (5010) and credits penalty income (4095)
    const batch = await prisma.payrollBatch.create({
      data: {
        code: `PRB-5D-${suffix}`,
        name: `Penalty Accrual Batch ${suffix}`,
        status: "APPROVED",
        totalAmount: 4500,
        totalGosiEmployee: 0,
        totalGosiEmployer: 0,
        totalEosbAccrual: 0,
      },
    });
    const jv = await prisma.$transaction(async (tx) =>
      AccountingAutomationService.postPayrollAccrual({
        batch,
        payslips: [{ netSalary: 4500, gosiEmployee: 0, gosiEmployer: 0, eosbAccrual: 0, loanDeduction: 0, penaltyDeduction: 500 }],
        performedBy: adminUser,
        txClient: tx,
      })
    );
    expect(jv.totalDebit).toBe(5000); // Gross 4500 net + 500 penalty
    expect(jv.lines.some((l: any) => l.account.code === "5010" && l.debit === 5000)).toBe(true);
    expect(jv.lines.some((l: any) => l.account.code === "2060" && l.credit === 4500)).toBe(true);
    expect(jv.lines.some((l: any) => l.account.code === "4095" && l.credit === 500)).toBe(true);

    // GET /hr/employees returns allow-list DTO
    const emp = await prisma.worker.create({
      data: {
        code: `EMP-5D-${suffix}`,
        first_name: "Ali",
        last_name: "Hassan",
        full_name: "Ali Hassan",
        personnelDomain: "COMPANY_EMPLOYEE",
        employmentType: "EMPLOYEE",
        base_salary: 8000,
        status: "ACTIVE",
      },
    });
    const listRes = await fetch(`${baseUrl}/hr/employees?search=${emp.code}`, {
      headers: { Authorization: adminAuth },
    });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    const row = (Array.isArray(listBody) ? listBody : listBody.items).find((r: any) => r.id === emp.id);
    expect(row).toBeTruthy();
    expect(Number(row.base_salary)).toBe(8000);
    expect(row.vendorHourlyCostRate).toBeUndefined(); // not in allow-list DTO
  });
});

it("moves only excess hours to overtime inside the configured inclusive Ramadan dates", async () => {
  const {attendanceHours} = await import("./services/payroll-calendar");
  const policy = { payrollRamadanStart:"2027-02-10", payrollRamadanEnd:"2027-03-08", payrollRamadanReducedHoursPerDay:6 };
  for (const day of ["2027-02-10","2027-03-08"]) {
    expect(attendanceHours(new Date(day),8,1,policy)).toEqual({regular:6,overtime:3});
  }
  expect(attendanceHours(new Date("2027-03-09"),8,1,policy)).toEqual({regular:8,overtime:1});
});

it("splits sick days 30 to 31 and 90 to 91, checks day 120 and basic-only overtime floor",async()=>{
  const {sickPay}=await import("./services/payroll-calendar");
  const first=new Date("2027-01-01");
  const day=(n:number)=>new Date(first.getTime()+(n-1)*86400000);
  for(const [n,paid] of [[30,175],[90,75],[120,0]]) {
    const tx={leaveRequest:{findMany:async()=>[{startDate:first,endDate:day(n-1)}]}};
    const result=await sickPay(tx,"worker",day(n),n===120?1:2,3000,
      {payrollTieredSickLeaveEnabled:true,payrollSickPeriodStart:"2027-01-01",payrollSickPeriodEnd:"2027-12-31"},true);
    expect(result?.paid).toBe(paid);
    expect(result?.deductions.reduce((sum,d)=>sum+d.amount,0)).toBe((n===120?100:200)-paid);
  }
  expect(computeKsaWorkerRates({base_salary:4800,employmentType:"EMPLOYEE"},{payrollOvertimeDivisorHours:240}).overtimeRate).toBe(40.91);
});

it("requires an actor on every maintenance audit create",()=>{
  let count=0;
  for(const file of fs.readdirSync("scripts",{recursive:true}).map(String).filter(f=>/\.[cm]?[jt]s$/.test(f))) {
    const source=fs.readFileSync("scripts/"+file,"utf8");
    for(const match of source.matchAll(/auditLog\s*\.\s*create\s*\(/g)) {
      count++;
      expect(source.slice(match.index!+match[0].length).split("});")[0],file).toMatch(/\bactorId\s*[:,}]/);
    }
  }
  expect(count).toBeGreaterThan(0);
});
