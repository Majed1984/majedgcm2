import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, JWT_SECRET } from "./utils";
import manpowerRouter from "./routes/manpower";
import projectsRouter from "./routes/projects";
import { AccountingAutomationService } from "./services/accounting-automation.service";

function makeAuth(user: { id: string; email: string; name: string; role: string }) {
  return `Bearer ${jwt.sign(user, JWT_SECRET, { expiresIn: "1h" })}`;
}

describe("Manpower Waves M6 & M7 (Migrations M36-M37): Outsourced Vendor AP, GOSI Remittance, EOSB Final Settlement, DSR Sync, Labor Camps, Worker 360 & Bilingual PDFs", () => {
  let server: http.Server;
  let baseUrl = "";
  const suffix = `M67-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let financeUser: any;
  let mpMgr1: any;
  let mpMgr2: any;

  let adminAuth = "";
  let financeAuth = "";
  let mpMgr1Auth = "";
  let mpMgr2Auth = "";

  let client: any;
  let laborVendor: any;
  let contract: any;
  let project: any;
  let bankAccount: any;
  let reqRec: any;
  let groupRec: any;
  let vendorWorker: any;
  let eosbWorker: any;
  let campWorker2: any;
  let eosbLoan: any;
  let campRec: any;

  const createdJvIds: string[] = [];
  const createdGosiIds: string[] = [];
  const createdSettlementIds: string[] = [];

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    const mkUser = (tag: string, role: string) =>
      prisma.user.create({
        data: {
          email: `${tag.toLowerCase()}-${suffix}@gcm-test.local`,
          name: `${tag} ${suffix}`,
          passwordHash: "hash",
          role,
        },
      });

    [adminUser, financeUser, mpMgr1, mpMgr2] = await Promise.all([
      mkUser("Admin", "Admin"),
      mkUser("Finance", "Finance Manager"),
      mkUser("MpMgr1", "Manpower Manager"),
      mkUser("MpMgr2", "Manpower Manager"),
    ]);
    adminAuth = makeAuth(adminUser);
    financeAuth = makeAuth(financeUser);
    mpMgr1Auth = makeAuth(mpMgr1);
    mpMgr2Auth = makeAuth(mpMgr2);

    client = await prisma.client.create({ data: { code: `CLI-${suffix}`, name: `SABIC Client ${suffix}` } });
    laborVendor = await prisma.client.create({
      data: { code: `VND-${suffix}`, name: `Al-Khobar Labor Supply ${suffix}`, type: "VENDOR" },
    });
    contract = await prisma.contract.create({
      data: { code: `CTR-${suffix}`, clientId: client.id, title: `Shutdown Labor ${suffix}`, value: 1500000, status: "ACTIVE" },
    });
    project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Yanbu Refinery Turnaround ${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        status: "ACTIVE",
        billingModel: "TIME_AND_MATERIAL",
      },
    });
    bankAccount = await prisma.bankAccount.create({
      data: {
        code: `BNK-${suffix}`,
        accountName: `Al Rajhi Operating ${suffix}`,
        bankName: "Al Rajhi Bank",
        accountNumber: `1000${Date.now().toString().slice(-6)}`,
        iban: `SA03800000006080${Date.now().toString().slice(-8)}`,
        currency: "SAR",
        currentBalance: 500000,
      },
    });

    vendorWorker = await prisma.worker.create({
      data: {
        code: `W-VND-${suffix}`,
        first_name: "Sami",
        last_name: "VendorTech",
        full_name: `Sami VendorTech ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "CONTRACTOR",
        sponsorshipType: "VENDOR_SUBCONTRACTED",
        vendorId: laborVendor.id,
        vendorHourlyCostRate: 65,
        hourly_rate: 65,
        nationality: "Indian",
        trade: "Instrument Tech",
        iqama_number: `2${Date.now().toString().slice(-9)}`,
        iqama_expiry: new Date("2029-12-31T00:00:00Z"),
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    const fourYearsAgo = new Date();
    fourYearsAgo.setFullYear(fourYearsAgo.getFullYear() - 4);
    eosbWorker = await prisma.worker.create({
      data: {
        code: `W-EOSB-${suffix}`,
        first_name: "Faisal",
        last_name: "ExitEmp",
        full_name: `Faisal ExitEmp ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "EMPLOYEE",
        sponsorshipType: "OWN_SPONSORSHIP",
        nationality: "Egyptian",
        isSaudiNational: false,
        trade: "Electrician",
        base_salary: 6000,
        housing_allowance: 1500,
        transportation_allowance: 500,
        hireDate: fourYearsAgo,
        annualLeaveBalance: 15,
        iqama_number: `2${(Date.now() + 1).toString().slice(-9)}`,
        iqama_expiry: new Date("2029-12-31T00:00:00Z"),
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    campWorker2 = await prisma.worker.create({
      data: {
        code: `W-CMP2-${suffix}`,
        first_name: "Bilal",
        last_name: "CampTwo",
        full_name: `Bilal CampTwo ${suffix}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "FREELANCER",
        trade: "Helper",
        hourly_rate: 25,
        status: "ACTIVE",
        deploymentStatus: "BENCH",
      },
    });

    eosbLoan = await prisma.workerLoan.create({
      data: {
        code: `LN-EOSB-${suffix}`,
        workerId: eosbWorker.id,
        loanType: "LOAN",
        principalAmount: 1200,
        monthlyInstallment: 400,
        recoveredAmount: 0,
        remainingBalance: 1200,
        status: "ACTIVE",
      },
    });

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
    if (server) await new Promise<void>((r) => server.close(() => r()));
    for (const sId of createdSettlementIds) {
      await prisma.finalSettlement.delete({ where: { id: sId } }).catch(() => {});
    }
    for (const gId of createdGosiIds) {
      await prisma.gosiRemittance.delete({ where: { id: gId } }).catch(() => {});
    }
    if (campRec) {
      await prisma.campBedAssignment.deleteMany({ where: { campId: campRec.id } }).catch(() => {});
      await prisma.campRoom.deleteMany({ where: { campId: campRec.id } }).catch(() => {});
      await prisma.accommodationCamp.delete({ where: { id: campRec.id } }).catch(() => {});
    }
    if (reqRec) {
      await prisma.manpowerVendorAccrual.deleteMany({ where: { vendorId: laborVendor.id } }).catch(() => {});
      await prisma.invoiceReadyRecord.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      await prisma.payrollReadyRecord.deleteMany({ where: { manpower_requirement_id: reqRec.id } }).catch(() => {});
      const tss = await prisma.groupTimesheet.findMany({ where: { manpower_requirement_id: reqRec.id } });
      for (const t of tss) {
        await prisma.groupTimesheetWorker.deleteMany({ where: { group_timesheet_id: t.id } }).catch(() => {});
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
    if (project) {
      await prisma.dailySiteReport.deleteMany({ where: { projectId: project.id } }).catch(() => {});
      await prisma.projectCost.deleteMany({ where: { projectId: project.id } }).catch(() => {});
    }
    for (const jvId of createdJvIds) {
      await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: jvId } }).catch(() => {});
      await prisma.journalEntry.delete({ where: { id: jvId } }).catch(() => {});
    }
    for (const w of [vendorWorker, eosbWorker, campWorker2]) {
      if (!w) continue;
      await prisma.workerLoan.deleteMany({ where: { workerId: w.id } }).catch(() => {});
      await prisma.worker.delete({ where: { id: w.id } }).catch(() => {});
    }
    if (bankAccount) await prisma.bankAccount.delete({ where: { id: bankAccount.id } }).catch(() => {});
    if (project) await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    if (contract) await prisma.contract.delete({ where: { id: contract.id } }).catch(() => {});
    if (laborVendor) await prisma.client.delete({ where: { id: laborVendor.id } }).catch(() => {});
    if (client) await prisma.client.delete({ where: { id: client.id } }).catch(() => {});
    for (const u of [adminUser, financeUser, mpMgr1, mpMgr2]) {
      if (u) await prisma.user.delete({ where: { id: u.id } }).catch(() => {});
    }
  });

  it("1. Accrues Outsourced/Vendor-Supplied Labor AP (Dr 5010 / Dr 1050 / Cr 2010), excludes from WPS, and reconciles DSR headcount with live Attendance", async () => {
    const workDay = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    const crRes = await fetch(`${baseUrl}/manpower/requirements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        request_title: `Vendor Crew ${suffix}`,
        site_location: "Yanbu Refinery",
        required_start_date: workDay,
        status: "PENDING_APPROVAL",
        lines: [{ trade: "Instrument Tech", required_quantity: 2, client_regular_rate: 120, client_overtime_rate: 180 }],
      }),
    });
    expect(crRes.status).toBe(201);
    reqRec = await crRes.json();

    const apprReqRes = await fetch(`${baseUrl}/manpower/requirements/${reqRec.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(apprReqRes.status).toBe(200);

    const dgRes = await fetch(`${baseUrl}/manpower/deployment-groups`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ manpower_requirement_id: reqRec.id, name: `Vendor Crew ${suffix}`, start_date: workDay }),
    });
    expect(dgRes.status).toBe(201);
    groupRec = await dgRes.json();

    const addRes = await fetch(`${baseUrl}/manpower/deployment-groups/${groupRec.id}/workers/bulk-add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ worker_ids: [vendorWorker.id] }),
    });
    expect(addRes.status).toBe(200);

    const attRes = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        deployment_group_id: groupRec.id,
        work_date: workDay,
        records: [{ worker_id: vendorWorker.id, attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 2 }],
      }),
    });
    expect(attRes.status, await attRes.clone().text()).toBe(201);

    const tsRes = await fetch(`${baseUrl}/manpower/group-timesheets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ deployment_group_id: groupRec.id, start_date: workDay, end_date: workDay }),
    });
    expect(tsRes.status).toBe(201);
    const ts = await tsRes.json();

    const appRes = await fetch(`${baseUrl}/manpower/group-timesheets/${ts.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);

    // Vendor worker MUST be excluded from GCM WPS PayrollReadyRecord!
    const prCount = await prisma.payrollReadyRecord.count({ where: { group_timesheet_id: ts.id } });
    expect(prCount).toBe(0);

    // Accrue Outsourced Vendor AP: 8*65 + 2*97.5 = 715 subtotal | 15% VAT = 107.25 | Gross AP = 822.25
    const accRes = await fetch(`${baseUrl}/manpower/group-timesheets/${ts.id}/accrue-vendor-ap`, {
      method: "POST",
      headers: { Authorization: financeAuth },
    });
    expect(accRes.status).toBe(201);
    const accList = await accRes.json();
    expect(accList).toHaveLength(1);
    const { accrual, journalEntry } = accList[0];
    createdJvIds.push(journalEntry.id);

    expect(accrual.subtotalAmount).toBe(715);
    expect(accrual.vatAmount).toBe(107.25);
    expect(accrual.grossAmount).toBe(822.25);
    expect(journalEntry.totalDebit).toBe(822.25);
    expect(journalEntry.totalCredit).toBe(822.25);
    expect(journalEntry.lines.find((l: any) => l.account.code === "5010")?.debit).toBe(715);
    expect(journalEntry.lines.find((l: any) => l.account.code === "1050")?.debit).toBe(107.25);
    expect(journalEntry.lines.find((l: any) => l.account.code === "2010")?.credit).toBe(822.25);

    // Duplicate accrual blocked (409)
    const dupAcc = await fetch(`${baseUrl}/manpower/group-timesheets/${ts.id}/accrue-vendor-ap`, {
      method: "POST",
      headers: { Authorization: financeAuth },
    });
    expect(dupAcc.status).toBe(409);

    // DSR <-> Attendance headcount reconciliation
    const futureReport = await fetch(`${baseUrl}/projects/${project.id}/daily-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ reportDate: "2099-01-12", weather: "CLEAR", manpowerCount: 3, workSummary: "Instrument calibration shift" }),
    });
    expect(futureReport.status).toBe(400);
    expect(await futureReport.text()).toContain("cannot be in the future");
    const dsrRes = await fetch(`${baseUrl}/projects/${project.id}/daily-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        reportDate: workDay,
        weather: "CLEAR",
        manpowerCount: 3,
        workSummary: "Instrument calibration shift",
      }),
    });
    expect(dsrRes.status).toBe(201);

    const fopsRes = await fetch(`${baseUrl}/projects/${project.id}/field-ops`, {
      headers: { Authorization: adminAuth },
    });
    expect(fopsRes.status).toBe(200);
    const fops = await fopsRes.json();
    const dsr = fops.dailyReports.find((r: any) => String(r.reportDate).startsWith(workDay));
    expect(dsr.systemAttendanceCount).toBe(1);
    expect(dsr.headcountVariance).toBe(2);
  });

  it("2. Posts GOSI Monthly Remittance (Dr 2070 / Cr 1010) & executes KSA EOSB Final Settlement with SoD, Loan Offset & Offboarding GL", async () => {
    const periodMonth = `20${Math.floor(31 + Math.random() * 50)}-05`;
    const gosiRes = await fetch(`${baseUrl}/manpower/gosi-remittances`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        periodMonth,
        scope: "ALL",
        employeeCount: 10,
        employeeShare: 1950,
        employerShare: 2650,
        sadadReference: `SADAD-${suffix}`,
        bankAccountId: bankAccount.id,
      }),
    });
    expect(gosiRes.status).toBe(201);
    const gosiData = await gosiRes.json();
    createdGosiIds.push(gosiData.remittance.id);
    createdJvIds.push(gosiData.journalEntry.id);

    expect(gosiData.remittance.totalAmount).toBe(4600);
    expect(gosiData.journalEntry.lines.find((l: any) => l.account.code === "2070")?.debit).toBe(4600);
    expect(gosiData.journalEntry.lines.find((l: any) => l.account.code === "1010")?.credit).toBe(4600);

    // Duplicate GOSI period blocked (409)
    const dupGosi = await fetch(`${baseUrl}/manpower/gosi-remittances`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ periodMonth, employeeShare: 100, employerShare: 100 }),
    });
    expect(dupGosi.status).toBe(409);

    // Prepare KSA Final Settlement (Art. 84/85 EOSB + Art. 111 Leave Encashment + Loan Offset)
    const setRes = await fetch(`${baseUrl}/manpower/final-settlements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: eosbWorker.id,
        terminationType: "TERMINATION",
        lastWorkingDate: new Date().toISOString().slice(0, 10),
        pendingWages: 0,
      }),
    });
    expect(setRes.status).toBe(201);
    const settlement = await setRes.json();
    createdSettlementIds.push(settlement.id);
    expect(settlement.eosbAward).toBeGreaterThan(15000); // ~4 yrs * 0.5 * 8000 = ~16,000
    expect(settlement.leaveEncashment).toBe(4000); // 15/30 * 8000 = 4,000
    expect(settlement.loanOffset).toBe(1200);

    // SoD: preparer (adminAuth) cannot self-approve -> 403
    const selfApp = await fetch(`${baseUrl}/manpower/final-settlements/${settlement.id}/approve`, {
      method: "POST",
      headers: { Authorization: adminAuth },
    });
    expect(selfApp.status).toBe(403);

    // Finance approves & pays -> balanced GL (Dr 2080 / Dr 5010 / Cr 1250 / Cr 1010), loan RECOVERED, worker TERMINATED
    const finApp = await fetch(`${baseUrl}/manpower/final-settlements/${settlement.id}/approve`, {
      method: "POST",
      headers: { Authorization: financeAuth },
    });
    expect(finApp.status).toBe(200);

    const payRes = await fetch(`${baseUrl}/manpower/final-settlements/${settlement.id}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ bankAccountId: bankAccount.id }),
    });
    expect(payRes.status).toBe(200);
    const payData = await payRes.json();
    createdJvIds.push(payData.journalEntry.id);

    expect(payData.journalEntry.totalDebit).toBe(payData.journalEntry.totalCredit);
    expect(payData.journalEntry.lines.find((l: any) => l.account.code === "2080")?.debit).toBe(settlement.eosbAward);
    expect(payData.journalEntry.lines.find((l: any) => l.account.code === "1250")?.credit).toBe(1200);

    const loanAfter = await prisma.workerLoan.findUnique({ where: { id: eosbLoan.id } });
    expect(loanAfter!.status).toBe("RECOVERED");
    expect(loanAfter!.remainingBalance).toBe(0);

    const workerAfter = await prisma.worker.findUnique({ where: { id: eosbWorker.id } });
    expect(workerAfter!.status).toBe("TERMINATED");
    expect(workerAfter!.deploymentStatus).toBe("DEMOBILIZED");

    const bankAfter = await prisma.bankAccount.findUnique({ where: { id: bankAccount.id } });
    expect(bankAfter!.currentBalance).toBeCloseTo(500000 - 4600 - settlement.netSettlement, 2);
  });

  it("3. Manages Labor Camps & Bed Roster Capacity, allocates Camp Cost to ProjectCost, aggregates Worker 360° & renders Bilingual Field PDFs", async () => {
    const campRes = await fetch(`${baseUrl}/manpower/camps`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        name: `Yanbu Camp Alpha ${suffix}`,
        location: "Yanbu Industrial Zone 4",
        dailyRatePerBed: 40,
        cateringDailyRate: 25,
      }),
    });
    expect(campRes.status).toBe(201);
    campRec = await campRes.json();

    const roomRes = await fetch(`${baseUrl}/manpower/camps/${campRec.id}/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ roomNumber: "A-101", building: "Block A", capacity: 1 }),
    });
    expect(roomRes.status).toBe(201);
    const room = await roomRes.json();

    // Check in vendorWorker (syncs accommodation_location)
    const ci1 = await fetch(`${baseUrl}/manpower/camps/rooms/${room.id}/check-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ workerId: vendorWorker.id, bedNumber: "Bed-1" }),
    });
    expect(ci1.status).toBe(201);
    const ci1Body = await ci1.json();

    const wHoused = await prisma.worker.findUnique({ where: { id: vendorWorker.id } });
    expect(wHoused!.accommodation_location).toContain("A-101");

    // Duplicate check-in for same worker blocked (409 WORKER_ALREADY_HOUSED)
    const dupCi = await fetch(`${baseUrl}/manpower/camps/rooms/${room.id}/check-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ workerId: vendorWorker.id }),
    });
    expect(dupCi.status).toBe(409);

    // Room capacity guard blocks second worker in 1-bed room (409 ROOM_AT_CAPACITY)
    const overCap = await fetch(`${baseUrl}/manpower/camps/rooms/${room.id}/check-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({ workerId: campWorker2.id }),
    });
    expect(overCap.status).toBe(409);
    expect((await overCap.json()).code).toBe("ROOM_AT_CAPACITY");

    // Allocate Camp + Catering cost to project (1 housed worker on project * 30 days * (40+25) = 1950 SAR)
    const allocRes = await fetch(`${baseUrl}/manpower/camps/allocate-cost`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ campId: campRec.id, projectId: project.id, days: 30, periodLabel: "2028-01" }),
    });
    expect(allocRes.status).toBe(201);
    const allocData = await allocRes.json();
    expect(allocData.totalCost).toBe(1950);

    // Worker 360° profile + Bilingual Gate Pass Badge PDF + Deployment Letter PDF
    const p360Res = await fetch(`${baseUrl}/manpower/workers/${vendorWorker.id}/profile-360`, {
      headers: { Authorization: adminAuth },
    });
    expect(p360Res.status).toBe(200);
    const p360 = await p360Res.json();
    expect(p360.complianceGate.status).toBe("PASSED");
    expect(p360.activeCampBed.room.roomNumber).toBe("A-101");

    const gpRes = await fetch(`${baseUrl}/manpower/workers/${vendorWorker.id}/gate-pass-pdf`, {
      headers: { Authorization: adminAuth },
    });
    expect(gpRes.status).toBe(200);
    expect(gpRes.headers.get("content-type")).toContain("application/pdf");
    const gpBuf = Buffer.from(await gpRes.arrayBuffer());
    expect(gpBuf.slice(0, 5).toString("ascii")).toBe("%PDF-");

    const dlRes = await fetch(`${baseUrl}/manpower/workers/${vendorWorker.id}/deployment-letter-pdf`, {
      headers: { Authorization: adminAuth },
    });
    expect(dlRes.status).toBe(200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(dlBuf.slice(0, 5).toString("ascii")).toBe("%PDF-");

    // Check out releases bed & clears Worker.accommodation_location
    const coRes = await fetch(`${baseUrl}/manpower/camps/assignments/${ci1Body.id}/check-out`, {
      method: "POST",
      headers: { Authorization: mpMgr1Auth },
    });
    expect(coRes.status).toBe(200);
    const wOut = await prisma.worker.findUnique({ where: { id: vendorWorker.id } });
    expect(wOut!.accommodation_location).toBeNull();
  });
});
