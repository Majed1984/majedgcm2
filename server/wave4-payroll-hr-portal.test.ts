import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("wave4-payroll-hr-portal");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import payrollRouter from "./routes/payroll";
import hrPortalRouter from "./routes/hr-portal";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import {
  calculateSaudiGosi,
  calculateSaudiEosb,
  calculateLeaveSalary,
} from "./services/saudi-payroll-engine";

describe("Phase 1 Wave 4: Saudi Payroll (GOSI, EOSB, Freelancers, Loans, Penalties, 2-Stage Accrual->Payment GL) & Employee Self-Service Portal", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let financeApproverAuth = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `W4-${Date.now().toString().slice(-6)}`;

  let saudiWorkerId = "";
  let expatWorkerId = "";
  let freelancerWorkerId = "";
  let timesheetId = "";

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "wave4-payroll-hr-portal");
    const value = JSON.stringify({ payrollProrateAllowancesWithHours: false });
    await prisma.systemSetting.upsert({ where: { key: "global_settings" }, create: { key: "global_settings", value }, update: { value } });
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: "HR Admin", role: "Admin" },
      secret,
      { expiresIn: "1h" }
    )}`;
    const financeApprover = await prisma.user.findFirst({ where: { role: "Finance Manager" } });
    financeApproverAuth = `Bearer ${jwt.sign(
      {
        id: financeApprover?.id || `fin-approver-${suffix}`,
        email: financeApprover?.email || `fin-${suffix}@gcm.local`,
        name: "Finance Approver",
        role: "Finance Manager",
      },
      secret,
      { expiresIn: "1h" }
    )}`;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/hr", hrPortalRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const sixYearsAgo = new Date();
    sixYearsAgo.setFullYear(sixYearsAgo.getFullYear() - 6);
    const threeYearsAgo = new Date();
    threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);

    // 1. Saudi National Employee (Basic 8,000 for 160h @ 50/hr + Housing 2,000 -> GOSI base 10,000)
    const saudiWorker = await prisma.worker.create({
      data: {
        personnelDomain: "COMPANY_EMPLOYEE",
        code: `WRK-SA-${suffix}`,
        first_name: "Salman",
        last_name: `Al-Qahtani ${suffix}`,
        full_name: `Salman Al-Qahtani ${suffix}`,
        trade: "Site Engineer",
        nationality: "Saudi Arabia",
        ...gosiFixture("LEGACY"), isSaudiNational: true,
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        hireDate: sixYearsAgo,
        annualLeaveBalance: 25,
        iqama_number: `10${Date.now().toString().slice(-8)}`,
        iqama_expiry: new Date(Date.now() + 90 * 86400000),
        iban: "SA4420000001234567891234",
        hourly_rate: 50,
        overtime_rate: 75,
        base_salary: 8000,
        housing_allowance: 2000,
        transportation_allowance: 0,
        other_allowances: 0,
        status: "ACTIVE",
      },
    });
    saudiWorkerId = saudiWorker.id;

    // 2. Expatriate Employee (Basic 4,000 for 160h @ 25/hr + Housing 1,000 -> Expat 2% employer hazard = 100)
    const expatWorker = await prisma.worker.create({
      data: {
        personnelDomain: "COMPANY_EMPLOYEE",
        code: `WRK-EX-${suffix}`,
        first_name: "Imran",
        last_name: `Khan ${suffix}`,
        full_name: `Imran Khan ${suffix}`,
        trade: "Heavy Equipment Operator",
        nationality: "Pakistan",
        ...gosiFixture(), isSaudiNational: false,
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        hireDate: threeYearsAgo,
        annualLeaveBalance: 21,
        iqama_number: `20${Date.now().toString().slice(-8)}`,
        iqama_expiry: new Date(Date.now() + 45 * 86400000),
        iban: "SA4480000001234567895678",
        hourly_rate: 25,
        overtime_rate: 37.5,
        base_salary: 4000,
        housing_allowance: 1000,
        transportation_allowance: 0,
        other_allowances: 0,
        status: "ACTIVE",
      },
    });
    expatWorkerId = expatWorker.id;

    // 3. Freelancer (Basic 16,000 for 160h @ 100/hr; allowances excluded, GOSI=0, EOSB=0)
    const freelancer = await prisma.worker.create({
      data: {
        personnelDomain: "COMPANY_EMPLOYEE",
        code: `WRK-FL-${suffix}`,
        first_name: "Tariq",
        last_name: `Consultant ${suffix}`,
        full_name: `Tariq Consultant ${suffix}`,
        trade: "QA/QC Inspector",
        nationality: "Jordan",
        ...gosiFixture(), isSaudiNational: false,
        employmentType: "FREELANCER",
        allowanceEligible: false,
        hireDate: threeYearsAgo,
        iqama_number: `21${Date.now().toString().slice(-8)}`,
        iban: "SA4410000001234567899012",
        hourly_rate: 100,
        overtime_rate: 100,
        base_salary: 16000,
        housing_allowance: 1500,
        transportation_allowance: 500,
        other_allowances: 0,
        status: "ACTIVE",
      },
    });
    freelancerWorkerId = freelancer.id;

    // Create an APPROVED GroupTimesheet covering all 3 workers
    let reqRec = await prisma.manpowerRequirement.findFirst();
    if (!reqRec) {
      const client = await prisma.client.create({
        data: { code: `CLI-${suffix}`, name: `Wave4 Client ${suffix}`, status: "ACTIVE" },
      });
      const contract = await prisma.contract.create({
        data: { code: `CON-${suffix}`, title: `Wave4 Contract ${suffix}`, clientId: client.id, value: 100000, status: "ACTIVE" },
      });
      reqRec = await prisma.manpowerRequirement.create({
        data: {
          code: `MPR-${suffix}`,
          client_id: client.id,
          contract_id: contract.id,
          request_title: `Wave 4 Crew Request ${suffix}`,
          request_date: new Date(),
          required_start_date: new Date(),
          requested_by: "Admin",
          status: "ACTIVE",
        },
      });
    }

    const ts = await prisma.groupTimesheet.create({
      data: {
        code: `GTS-${suffix}`,
        manpower_requirement_id: reqRec.id,
        client_id: reqRec.client_id,
        contract_id: reqRec.contract_id,
        period_start: new Date("2026-11-01"),
        period_end: new Date("2026-11-30"),
        worker_count: 3,
        total_regular_hours: 480,
        total_approved_regular_hours: 480,
        status: "APPROVED",
        workers: {
          create: [
            { worker_id: saudiWorkerId, regular_hours: 160, approved_regular_hours: 160, overtime_hours: 0, approved_overtime_hours: 0 },
            { worker_id: expatWorkerId, regular_hours: 160, approved_regular_hours: 160, overtime_hours: 0, approved_overtime_hours: 0 },
            { worker_id: freelancerWorkerId, regular_hours: 160, approved_regular_hours: 160, overtime_hours: 0, approved_overtime_hours: 0 },
          ],
        },
      },
    });
    timesheetId = ts.id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. Pure statutory engine calculates Saudi GOSI (9.75%/11.75%, 45k cap), Expat 2% hazard, Freelancer exemption, and EOSB Art. 84/85 accurately", () => {
    const saudiGosi = calculateSaudiGosi({ employmentType: "EMPLOYEE", ...gosiFixture("LEGACY"), isSaudiNational: true, basicSalary: 8000, housingAllowance: 2000 });
    expect(saudiGosi.scheme).toBe("SAUDI_FULL_GOSI");
    expect(saudiGosi.gosiBase).toBe(10000);
    expect(saudiGosi.gosiEmployee).toBe(975);
    expect(saudiGosi.gosiEmployer).toBe(1175);

    const cappedSaudiGosi = calculateSaudiGosi({ employmentType: "EMPLOYEE", ...gosiFixture("LEGACY"), isSaudiNational: true, basicSalary: 50000, housingAllowance: 10000 });
    expect(cappedSaudiGosi.gosiBase).toBe(45000);
    expect(cappedSaudiGosi.gosiEmployee).toBe(4387.5);

    const expatGosi = calculateSaudiGosi({ employmentType: "EMPLOYEE", ...gosiFixture(), isSaudiNational: false, nationality: "India", basicSalary: 4000, housingAllowance: 1000 });
    expect(expatGosi.scheme).toBe("EXPAT_HAZARD_2PCT");
    expect(expatGosi.gosiEmployee).toBe(0);
    expect(expatGosi.gosiEmployer).toBe(100);

    const flGosi = calculateSaudiGosi({ employmentType: "FREELANCER", ...gosiFixture("LEGACY"), isSaudiNational: true, basicSalary: 15000, housingAllowance: 2000 });
    expect(flGosi.scheme).toBe("EXEMPT_FREELANCER");
    expect(flGosi.totalGosi).toBe(0);

    const sixYearsAgo = new Date(Date.now() - 6 * 365.25 * 86400000);
    const eosb6 = calculateSaudiEosb({ employmentType: "EMPLOYEE", hireDate: sixYearsAgo, monthlyWageBase: 10000 });
    expect(eosb6.eligible).toBe(true);
    expect(eosb6.fullTerminationAward).toBe(35000); // 5*5000 + 1*10000
    expect(eosb6.resignationAward).toBeCloseTo(23333.33, 1); // 2/3 for 5-10 yrs
    expect(eosb6.monthlyAccrualProvision).toBeCloseTo(833.33, 1);

    expect(calculateLeaveSalary(6000, 15, "ANNUAL")).toBe(3000);
    expect(calculateLeaveSalary(6000, 15, "UNPAID")).toBe(0);
  });

  it("2. Runs full Wave 4 HR & Payroll lifecycle: Loan GL -> Penalty/Bonus -> Leave Approval -> Portal Provisioning -> Payroll Compilation (GOSI/EOSB/Freelancer/Loan Recovery) -> Stage 1 Accrual GL -> Stage 2 Payment Clearing 2060 -> Self-Service Payslip PDF", async () => {
    // A. Issue Worker Loan (SAR 2,000 principal, SAR 500/mo installment) -> verifies Dr 1250 / Cr 1010
    const loanRes = await fetch(`${baseUrl}/hr/loans`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: saudiWorkerId,
        loanType: "ADVANCE",
        principalAmount: 2000,
        monthlyInstallment: 500,
        reason: "Housing Deposit Advance",
      }),
    });
    expect(loanRes.status).toBe(201);
    const loan = await loanRes.json();
    expect(loan.remainingBalance).toBe(2000);
    expect(loan.journalEntry).toBeTruthy();
    expect(loan.journalEntry.totalDebit).toBe(2000);
    expect(loan.journalEntry.lines.some((l: any) => l.account.code === "1250" && l.debit === 2000)).toBe(true);
    expect(loan.journalEntry.lines.some((l: any) => l.account.code === "1010" && l.credit === 2000)).toBe(true);

    // B. Log Penalty (SAR 200 for Expat) & Bonus (SAR 300 for Saudi)
    const penRes = await fetch(`${baseUrl}/hr/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ workerId: expatWorkerId, adjustmentType: "PENALTY", amount: 200, reason: "PPE Non-Compliance Fine" }),
    });
    expect(penRes.status).toBe(201);
    const penaltyAdj = await penRes.json();

    const bonRes = await fetch(`${baseUrl}/hr/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ workerId: saudiWorkerId, adjustmentType: "BONUS", amount: 300, reason: "Site Safety Excellence" }),
    });
    expect(bonRes.status).toBe(201);

    // C. Submit & Approve 4-day Annual Leave for Saudi Employee
    const leaveRes = await fetch(`${baseUrl}/hr/leaves`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: saudiWorkerId,
        leaveType: "ANNUAL",
        startDate: "2026-12-01",
        endDate: "2026-12-04",
        reason: "Winter Vacation",
      }),
    });
    expect(leaveRes.status).toBe(201);
    const leave = await leaveRes.json();
    expect(leave.days).toBe(4);
    expect(leave.paidSalary).toBeGreaterThan(0);

    const approveLeaveRes = await fetch(`${baseUrl}/hr/leaves/${leave.id}/review`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED", reviewNotes: "Approved by HR" }),
    });
    expect(approveLeaveRes.status).toBe(200);
    const approvedLeave = await approveLeaveRes.json();
    expect(approvedLeave.status).toBe("APPROVED");
    expect(approvedLeave.worker.annualLeaveBalance).toBe(21); // 25 - 4

    // D. Register Employment Contract & Provision Employee Portal Login Account
    const contractRes = await fetch(`${baseUrl}/hr/contracts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: saudiWorkerId,
        contractType: "FIXED_TERM",
        startDate: "2020-11-01",
        endDate: "2027-11-01",
        basicSalary: 8000,
        housingAllowance: 2000,
        transportAllowance: 0,
      }),
    });
    expect(contractRes.status).toBe(201);

    const portalEmail = `salman.${suffix.toLowerCase()}@gcm.sa`;
    const provRes = await fetch(`${baseUrl}/hr/portal/provision-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: saudiWorkerId,
        email: portalEmail,
        password: "PortalUser@2026!",
        portalRole: "Viewer",
      }),
    });
    expect(provRes.status).toBe(201);
    const provisioned = await provRes.json();
    expect(provisioned.user.email).toBe(portalEmail);
    expect(provisioned.worker.userId).toBe(provisioned.user.id);
    expect(provisioned.notification.channels.length).toBeGreaterThanOrEqual(1);

    // Duplicate portal provisioning on same email/worker must be blocked
    const dupProvRes = await fetch(`${baseUrl}/hr/portal/provision-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ workerId: expatWorkerId, email: portalEmail.toUpperCase(), password: "PortalUser@2026!" }),
    });
    expect([400, 409]).toContain(dupProvRes.status);

    // E. Compile Payroll Batch from the APPROVED GroupTimesheet (Saudi + Expat + Freelancer)
    const compileRes = await fetch(`${baseUrl}/payroll/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ name: `Wave 4 Statutory Cycle ${suffix}`, timesheetIds: [timesheetId] }),
    });
    expect(compileRes.status).toBe(200);
    const batch = await compileRes.json();
    expect(batch.payslips).toHaveLength(3);

    const saudiSlip = batch.payslips.find((p: any) => p.workerId === saudiWorkerId);
    const expatSlip = batch.payslips.find((p: any) => p.workerId === expatWorkerId);
    const freelancerSlip = batch.payslips.find((p: any) => p.workerId === freelancerWorkerId);

    // Verify Saudi Employee Payslip: Basic 8000 + Allow 2000 + Bonus 300 = 10300; Ded = 975 GOSI + 500 Loan = 1475 -> Net 8825
    expect(saudiSlip.basicSalary).toBe(8000);
    expect(saudiSlip.allowances).toBe(2300);
    expect(saudiSlip.gosiEmployee).toBe(975);
    expect(saudiSlip.gosiEmployer).toBe(1175);
    expect(saudiSlip.loanDeduction).toBe(500);
    expect(saudiSlip.deductions).toBe(1475);
    expect(saudiSlip.netSalary).toBe(8825);
    expect(saudiSlip.eosbAccrual).toBeGreaterThan(0);

    // Verify WorkerLoan balance dropped atomically from 2000 -> 1500
    const updatedLoan = await prisma.workerLoan.findUnique({ where: { id: loan.id } });
    expect(updatedLoan?.recoveredAmount).toBe(500);
    expect(updatedLoan?.remainingBalance).toBe(1500);

    // Verify Expat Employee Payslip: Basic 4000 + Allow 1000 = 5000; GOSI Emp = 0, Empr Hazard 2% = 100; Penalty = 200 -> Net 4800
    expect(expatSlip.basicSalary).toBe(4000);
    expect(expatSlip.allowances).toBe(1000);
    expect(expatSlip.gosiEmployee).toBe(0);
    expect(expatSlip.gosiEmployer).toBe(100);
    expect(expatSlip.penaltyDeduction).toBe(200);
    expect(expatSlip.netSalary).toBe(4800);

    const updatedPenalty = await prisma.payrollAdjustment.findUnique({ where: { id: penaltyAdj.id } });
    expect(updatedPenalty?.status).toBe("APPLIED");
    expect(updatedPenalty?.payrollBatchId).toBe(batch.id);

    // Verify Freelancer Payslip: Basic 16000, Allowances EXCLUDED (0), GOSI = 0, EOSB = 0 -> Net 16000
    expect(freelancerSlip.employmentType).toBe("FREELANCER");
    expect(freelancerSlip.basicSalary).toBe(16000);
    expect(freelancerSlip.allowances).toBe(0);
    expect(freelancerSlip.gosiEmployee).toBe(0);
    expect(freelancerSlip.gosiEmployer).toBe(0);
    expect(freelancerSlip.eosbAccrual).toBe(0);
    expect(freelancerSlip.netSalary).toBe(16000);

    // Batch aggregate check: Net = 8825 + 4800 + 16000 = 29625; GOSI Emp = 975; GOSI Empr = 1275
    expect(batch.totalAmount).toBe(29625);
    expect(batch.totalGosiEmployee).toBe(975);
    expect(batch.totalGosiEmployer).toBe(1275);

    // F. Approve Batch (distinct approver per Wave M4 SoD) -> Stage 1 Accrual GL -> Stage 2 Payment GL
    const approveBatchRes = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: financeApproverAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(approveBatchRes.status).toBe(200);

    const accrueRes = await fetch(`${baseUrl}/payroll/batches/${batch.id}/accrue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
    });
    expect(accrueRes.status).toBe(201);
    const accrualData = await accrueRes.json();
    const accrualJv = accrualData.journalEntry;
    expect(accrualJv.totalDebit).toBe(accrualJv.totalCredit);
    expect(accrualJv.lines.some((l: any) => l.account.code === "2060" && l.credit === 29625)).toBe(true);
    expect(accrualJv.lines.some((l: any) => l.account.code === "2070" && l.credit === 2250)).toBe(true); // 975 + 1275
    expect(accrualJv.lines.some((l: any) => l.account.code === "1250" && l.credit === 500)).toBe(true);
    expect(accrualJv.lines.some((l: any) => l.account.code === "2080" && l.credit > 0)).toBe(true);

    // Stage 2: Disbursement (PAID) must settle Dr 2060 Accrued Salaries / Cr 1010 Cash & Bank!
    const payer = await prisma.user.create({data:{name:"Separate payer",role:"Finance Manager",email:"payer-"+suffix+"@fixture.invalid",passwordHash:"test"}});
    const payerToken = `Bearer ${jwt.sign({id:payer.id,role:payer.role,email:payer.email},secret)}`;
    const payRes = await fetch(`${baseUrl}/payroll/batches/${batch.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: payerToken },
      body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
    });
    expect(payRes.status).toBe(200);
    const paidBatch = await payRes.json();
    expect(paidBatch.status).toBe("PAID");
    expect(paidBatch.journalEntryId).toBeTruthy();

    const payJv = await prisma.journalEntry.findUnique({
      where: { id: paidBatch.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(payJv?.lines.some((l) => l.account.code === "2060" && l.debit === 29625)).toBe(true);
    expect(payJv?.lines.some((l) => l.account.code === "1010" && l.credit === 29625)).toBe(true);

    // G. Employee Self-Service Portal Login + Own Payslip Access (200) vs Other Employee Payslip (403)
    const employeeAuth = `Bearer ${jwt.sign(
      { id: provisioned.user.id, email: provisioned.user.email, name: provisioned.user.name, role: "Viewer" },
      secret,
      { expiresIn: "1h" }
    )}`;

    const portalMeRes = await fetch(`${baseUrl}/hr/portal/me`, {
      headers: { Authorization: employeeAuth },
    });
    expect(portalMeRes.status).toBe(200);
    const portalMe = await portalMeRes.json();
    expect(portalMe.linked).toBe(true);
    expect(portalMe.worker.id).toBe(saudiWorkerId);
    expect(portalMe.worker.hrContracts.length).toBeGreaterThanOrEqual(1);
    expect(portalMe.worker.Payslip.some((p: any) => p.id === saudiSlip.id)).toBe(true);
    expect(portalMe.gosi.scheme).toBe("SAUDI_FULL_GOSI");
    expect(portalMe.eosb.fullTerminationAward).toBeGreaterThan(0);

    // Own payslip PDF -> allowed (200)
    const ownPdfRes = await fetch(`${baseUrl}/payroll/payslips/${saudiSlip.id}/pdf`, {
      headers: { Authorization: employeeAuth },
    });
    expect(ownPdfRes.status).toBe(200);
    expect(ownPdfRes.headers.get("content-type")).toContain("application/pdf");

    // Another worker's payslip PDF -> strictly forbidden (403)
    const otherPdfRes = await fetch(`${baseUrl}/payroll/payslips/${expatSlip.id}/pdf`, {
      headers: { Authorization: employeeAuth },
    });
    expect(otherPdfRes.status).toBe(403);

    // H. GOSI Statutory Report endpoint check
    const gosiReportRes = await fetch(`${baseUrl}/hr/gosi-report`, {
      headers: { Authorization: adminAuth },
    });
    expect(gosiReportRes.status).toBe(200);
    const gosiRep = await gosiReportRes.json();
    expect(gosiRep.summary.saudiCount).toBeGreaterThanOrEqual(1);
    expect(gosiRep.summary.freelancerCount).toBeGreaterThanOrEqual(1);
  });
});
