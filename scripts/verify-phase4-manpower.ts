import axios from "axios";
import { prisma } from "../server/db";

const BASE_URL = "http://localhost:3000/api";

interface TraceStep {
  module: string;
  step: string;
  endpoint: string;
  method: string;
  status: number;
  expectedStatus: number;
  result: "PASS" | "FAIL";
  details?: any;
}

const traceLogs: TraceStep[] = [];

function recordStep(
  module: string,
  step: string,
  endpoint: string,
  method: string,
  res: any,
  expectedStatus: number,
  details?: any
) {
  const status = res?.status || 0;
  const passed = status === expectedStatus || (expectedStatus === 200 && status === 201) || (expectedStatus === 201 && status === 200);
  traceLogs.push({
    module,
    step,
    endpoint,
    method,
    status,
    expectedStatus,
    result: passed ? "PASS" : "FAIL",
    details
  });
  console.log(`[${passed ? "✓ PASS" : "✗ FAIL"}] [${module}] ${step} -> ${method} ${endpoint} (Status: ${status}, Expected: ${expectedStatus})`);
  if (!passed && res?.data) {
    console.error("  Error response:", res.data);
  }
}

async function run() {
  console.log("================================================================================");
  console.log(" OPERATIONAL TRACE & VERIFICATION: PHASE 4 INDUSTRIAL MANPOWER & SPLIT-PAYROLL");
  console.log(" Module 6 (GCM Smart ERP) - Yanbu Industrial City, KSA");
  console.log(" Target Project:  PRJ-YNB-015 (Yanbu Refinery Expansion Execution Phase)");
  console.log(" Target Contract: CNT-2026-015 (4802b64b-1c36-400d-b38f-4c486366c0e3)");
  console.log(" Target Client:   YICC CLI-YNB-004 (5dc4b89b-5615-4e40-9212-db4025e52a79)");
  console.log(" Currency: SAR (Saudi Riyal) | Compliance: WPS & Saudi Labor Law");
  console.log("================================================================================\n");

  const targetProject = await prisma.project.findFirst({
    where: { code: "PRJ-YNB-015" },
    include: { contract: true }
  }) || await prisma.project.findFirst({
    include: { contract: true }
  });

  const TARGET_PROJECT_ID = targetProject?.id || "";
  const TARGET_CONTRACT_ID = targetProject?.contractId || "";
  const TARGET_CLIENT_ID = targetProject?.clientId || "";

  // Pre-test Idempotent Cleanup
  try {
    const existingReq = await prisma.manpowerRequirement.findFirst({
      where: { code: "REQ-2026-YNB-089" }
    });
    if (existingReq) {
      const dgIds = (await prisma.deploymentGroup.findMany({ where: { manpower_requirement_id: existingReq.id } })).map(d => d.id);
      await prisma.invoiceReadyRecord.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.payrollReadyRecord.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.attendance.deleteMany({ where: { deployment_group_id: { in: dgIds } } });
      await prisma.groupTimesheetWorker.deleteMany({ where: { group_timesheet: { manpower_requirement_id: existingReq.id } } });
      await prisma.groupTimesheet.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.mobilizationRecord.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.deploymentGroupWorker.deleteMany({ where: { deployment_group_id: { in: dgIds } } });
      await prisma.workerAssignment.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.deploymentGroup.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.manpowerRequirementLine.deleteMany({ where: { manpower_requirement_id: existingReq.id } });
      await prisma.manpowerRequirement.deleteMany({ where: { id: existingReq.id } });
    }
  } catch (cleanErr) {
    // Ignore cleanup errors
  }

  // ---------------------------------------------------------------------------
  // 0. AUTHENTICATION SETUP
  // ---------------------------------------------------------------------------
  console.log("--- Step 0: User Authentication & Role Token Setup ---");
  let pmToken = "";
  let mpToken = "";
  let supToken = "";

  try {
    const pmLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "pm.yanbu@gcm.com",
      password: "Password123!"
    });
    pmToken = pmLogin.data.token;
    recordStep("Auth", "Project Manager Login (Eng. Tariq Mansoor)", "/auth/login", "POST", pmLogin, 200, {
      role: pmLogin.data.user.role,
      name: pmLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Project Manager Login", "/auth/login", "POST", err.response, 200);
  }

  try {
    const mpLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "manpower.yanbu@gcm.com",
      password: "Password123!"
    });
    mpToken = mpLogin.data.token;
    recordStep("Auth", "Manpower Manager Login (Khalid Al-Zahrani)", "/auth/login", "POST", mpLogin, 200, {
      role: mpLogin.data.user.role,
      name: mpLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Manpower Manager Login", "/auth/login", "POST", err.response, 200);
  }

  try {
    const supLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "warehouse.yanbu@gcm.com",
      password: "Password123!"
    });
    supToken = supLogin.data.token;
    recordStep("Auth", "Site Supervisor Login (Walid Al-Johani)", "/auth/login", "POST", supLogin, 200, {
      role: supLogin.data.user.role,
      name: supLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Site Supervisor Login", "/auth/login", "POST", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 1. MODULE 6: MANPOWER REQUISITION & WORKER PROFILES
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 1: Module 6 - Manpower Requisition & Certified Worker Matching ---");
  let requirementId = "";
  const requirementCode = "REQ-2026-YNB-089";

  try {
    // 1a. Project Manager creates Manpower Requirement REQ-2026-YNB-089
    const reqPayload = {
      code: requirementCode,
      contract_id: TARGET_CONTRACT_ID,
      project_id: TARGET_PROJECT_ID,
      client_id: TARGET_CLIENT_ID,
      request_title: "Yanbu Refinery Expansion - Certified Welders & Riggers Crew",
      request_description: "Certified ASME IX 6G structural welders and Aramco certified Level II riggers for foundation steel and main frames",
      site_location: "Yanbu Industrial City, KSA",
      priority: "HIGH",
      status: "DRAFT",
      standard_hours_per_day: 8.0,
      standard_days_per_week: 6,
      lines: [
        {
          trade: "6G Structural Welder (ASME IX)",
          job_title: "6G Structural Welder",
          required_quantity: 2,
          client_regular_rate: 85.00,
          client_overtime_rate: 127.50, // 85.00 * 1.5
          start_date: "2026-11-16"
        },
        {
          trade: "Aramco Certified Rigger Level II",
          job_title: "Certified Rigger Level II",
          required_quantity: 1,
          client_regular_rate: 75.00,
          client_overtime_rate: 112.50, // 75.00 * 1.5
          start_date: "2026-11-16"
        }
      ]
    };

    const reqRes = await axios.post(`${BASE_URL}/manpower/requirements`, reqPayload, {
      headers: { Authorization: `Bearer ${pmToken}` }
    });
    requirementId = reqRes.data.id;
    recordStep("Module 6: Requisition", "Create Manpower Requisition REQ-2026-YNB-089", "/manpower/requirements", "POST", reqRes, 201, {
      requirementId,
      code: reqRes.data.code,
      status: reqRes.data.status
    });

    // 1b. Verify requirement preserved required_quantity
    const getReqRes = await axios.get(`${BASE_URL}/manpower/requirements/${requirementId}`, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    const lines = getReqRes.data.lines || [];
    const totalRequiredQuantity = lines.reduce((sum: number, l: any) => sum + (Number(l.required_quantity) || 0), 0);
    const headcountValid = totalRequiredQuantity === 3;
    recordStep("Module 6: Requisition", "Verify Total Required Quantity (Headcount = 3)", `/manpower/requirements/${requirementId}`, "GET", {
      status: headcountValid ? 200 : 500,
      data: { totalRequiredQuantity, expected: 3, linesCount: lines.length }
    }, 200, {
      totalRequiredQuantity,
      headcountValid
    });

    // 1c. Manpower Manager Approves Requirement
    const approveReqRes = await axios.put(`${BASE_URL}/manpower/requirements/${requirementId}`, { status: "APPROVED" }, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    recordStep("Module 6: Requisition", "Manpower Manager Approves Requisition", `/manpower/requirements/${requirementId}`, "PUT", approveReqRes, 200, {
      status: approveReqRes.data.status
    });

  } catch (err: any) {
    recordStep("Module 6: Requisition", "Manpower Requisition Creation & Approval", "/manpower/requirements", "POST/PUT/GET", err.response, 200);
  }

  // 1d. Ensure 3 Certified Worker Profiles Exist
  let worker1Id = "";
  let worker2Id = "";
  let worker3Id = "";

  try {
    const w1 = await prisma.worker.upsert({
      where: { code: "WRK-YNB-101" },
      update: {
        first_name: "Rashid",
        last_name: "Al-Subhi",
        full_name: "Rashid Al-Subhi",
        trade: "6G Structural Welder (ASME IX)",
        iqama_number: "2489102341",
        iban: "SA8080000123456789012345",
        bank_name: "Al Rajhi Bank",
        base_salary: 4500.00,
        housing_allowance: 1125.00,
        transportation_allowance: 450.00,
        hourly_rate: 45.00,
        overtime_rate: 67.50,
        status: "AVAILABLE"
      },
      create: {
        code: "WRK-YNB-101",
        first_name: "Rashid",
        last_name: "Al-Subhi",
        full_name: "Rashid Al-Subhi",
        trade: "6G Structural Welder (ASME IX)",
        iqama_number: "2489102341",
        iban: "SA8080000123456789012345",
        bank_name: "Al Rajhi Bank",
        base_salary: 4500.00,
        housing_allowance: 1125.00,
        transportation_allowance: 450.00,
        hourly_rate: 45.00,
        overtime_rate: 67.50,
        status: "AVAILABLE"
      }
    });
    worker1Id = w1.id;

    const w2 = await prisma.worker.upsert({
      where: { code: "WRK-YNB-102" },
      update: {
        first_name: "Imran",
        last_name: "Siddiqui",
        full_name: "Imran Siddiqui",
        trade: "6G Structural Welder (ASME IX)",
        iqama_number: "2489102342",
        iban: "SA1515000123456789012346",
        bank_name: "Bank Albilad",
        base_salary: 4500.00,
        housing_allowance: 1125.00,
        transportation_allowance: 450.00,
        hourly_rate: 45.00,
        overtime_rate: 67.50,
        status: "AVAILABLE"
      },
      create: {
        code: "WRK-YNB-102",
        first_name: "Imran",
        last_name: "Siddiqui",
        full_name: "Imran Siddiqui",
        trade: "6G Structural Welder (ASME IX)",
        iqama_number: "2489102342",
        iban: "SA1515000123456789012346",
        bank_name: "Bank Albilad",
        base_salary: 4500.00,
        housing_allowance: 1125.00,
        transportation_allowance: 450.00,
        hourly_rate: 45.00,
        overtime_rate: 67.50,
        status: "AVAILABLE"
      }
    });
    worker2Id = w2.id;

    const w3 = await prisma.worker.upsert({
      where: { code: "WRK-YNB-103" },
      update: {
        first_name: "Nasser",
        last_name: "Al-Harbi",
        full_name: "Nasser Al-Harbi",
        trade: "Aramco Certified Rigger Level II",
        iqama_number: "1092837465",
        iban: "SA6060000123456789012347",
        bank_name: "Bank AlJazira",
        base_salary: 4200.00,
        housing_allowance: 1050.00,
        transportation_allowance: 400.00,
        hourly_rate: 40.00,
        overtime_rate: 60.00,
        status: "AVAILABLE"
      },
      create: {
        code: "WRK-YNB-103",
        first_name: "Nasser",
        last_name: "Al-Harbi",
        full_name: "Nasser Al-Harbi",
        trade: "Aramco Certified Rigger Level II",
        iqama_number: "1092837465",
        iban: "SA6060000123456789012347",
        bank_name: "Bank AlJazira",
        base_salary: 4200.00,
        housing_allowance: 1050.00,
        transportation_allowance: 400.00,
        hourly_rate: 40.00,
        overtime_rate: 60.00,
        status: "AVAILABLE"
      }
    });
    worker3Id = w3.id;

    recordStep("Module 6: Workers", "Ensure Certified Workers (WRK-YNB-101, 102, 103)", "/manpower/workers", "GET/UPSERT", {
      status: 200,
      data: { count: 3, w1: w1.code, w2: w2.code, w3: w3.code }
    }, 200, {
      worker1Id,
      worker2Id,
      worker3Id
    });

  } catch (err: any) {
    recordStep("Module 6: Workers", "Worker Profile Setup", "/manpower/workers", "UPSERT", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 2. MODULE 6: CREW DEPLOYMENT GROUP & SITE MOBILIZATION
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 2: Module 6 - Crew Deployment Group & Site Mobilization ---");
  let deploymentGroupId = "";
  const deploymentGroupCode = "DEP-2026-YNB-01";

  try {
    // 2a. Create Deployment Group DEP-2026-YNB-01
    const dgPayload = {
      code: deploymentGroupCode,
      name: "Yanbu Refinery Welder & Rigger Crew Alpha",
      manpower_requirement_id: requirementId,
      site_location: "Yanbu Industrial City, KSA",
      status: "MOBILIZING"
    };

    const dgRes = await axios.post(`${BASE_URL}/manpower/deployment-groups`, dgPayload, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    deploymentGroupId = dgRes.data.id;
    recordStep("Module 6: Deployment", "Create Deployment Group DEP-2026-YNB-01", "/manpower/deployment-groups", "POST", dgRes, 201, {
      deploymentGroupId,
      code: dgRes.data.code,
      status: dgRes.data.status
    });

    // 2b. Bulk Add all 3 Workers to Deployment Group
    const bulkAddRes = await axios.post(`${BASE_URL}/manpower/deployment-groups/${deploymentGroupId}/workers/bulk-add`, {
      workerIds: [worker1Id, worker2Id, worker3Id],
      startDate: "2026-11-16"
    }, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    recordStep("Module 6: Deployment", "Assign 3 Workers to Deployment Group Alpha", `/manpower/deployment-groups/${deploymentGroupId}/workers/bulk-add`, "POST", bulkAddRes, 200, {
      assignedCount: bulkAddRes.data.length || 3
    });

    // 2c. Update Gate Clearance & Safety Induction status on Mobilization Records
    await prisma.mobilizationRecord.updateMany({
      where: { deployment_group_id: deploymentGroupId },
      data: {
        site_access_status: "APPROVED",
        gate_pass_status: "APPROVED",
        safety_induction_status: "COMPLETED",
        medical_clearance_status: "PASSED",
        status: "READY"
      }
    });

    // 2d. Dispatch & Activate Crew on Site
    const dispatchRes = await axios.post(`${BASE_URL}/manpower/deployment-groups/${deploymentGroupId}/dispatch`, {}, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    recordStep("Module 6: Deployment", "Dispatch & Activate Crew on Site (Status -> ACTIVE)", `/manpower/deployment-groups/${deploymentGroupId}/dispatch`, "POST", dispatchRes, 200, {
      status: dispatchRes.data.status
    });

  } catch (err: any) {
    recordStep("Module 6: Deployment", "Deployment Group & Dispatch Workflow", "/manpower/deployment-groups", "POST", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 3. MODULE 6: DAILY BIOMETRIC TIMESHEETS & ZERO-HOUR ABSENCE HANDLING
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 3: Module 6 - Daily Attendance & Zero-Hour Absence Verification ---");
  const workDate = "2026-11-16";

  try {
    // 3a. Site Supervisor submits daily attendance using attendance_records format
    // Worker 1: PRESENT, 8 reg, 2 OT
    // Worker 2: PRESENT, 8 reg, 4 OT
    // Worker 3: ABSENT, 0 reg, 0 OT (Must NOT be overwritten with default 8.0)
    const attendancePayload = {
      deployment_group_id: deploymentGroupId,
      work_date: workDate,
      attendance_records: [
        {
          worker_id: worker1Id,
          status: "PRESENT",
          regular_hours: 8,
          overtime_hours: 2,
          remarks: "Yanbu refinery foundation structural welding pass #1"
        },
        {
          worker_id: worker2Id,
          status: "PRESENT",
          regular_hours: 8,
          overtime_hours: 4,
          remarks: "Extended overtime on foundation beam tie-in"
        },
        {
          worker_id: worker3Id,
          status: "ABSENT",
          regular_hours: 0,
          overtime_hours: 0,
          remarks: "Authorized sick leave with medical notification"
        }
      ]
    };

    const attRes = await axios.post(`${BASE_URL}/manpower/deployment-groups/${deploymentGroupId}/attendance`, attendancePayload, {
      headers: { Authorization: `Bearer ${supToken}` }
    });
    recordStep("Module 6: Attendance", "Supervisor Submits Daily Attendance (attendance_records)", `/manpower/deployment-groups/${deploymentGroupId}/attendance`, "POST", attRes, 200, {
      recordedCount: attRes.data.length || 3
    });

    // 3b. Verify Worker 3 Zero-Hours Preservation in Database
    const worker3Att = await prisma.attendance.findFirst({
      where: {
        deployment_group_id: deploymentGroupId,
        worker_id: worker3Id,
        work_date: new Date(workDate)
      }
    });

    const isZeroPreserved = worker3Att &&
      worker3Att.attendance_status === "ABSENT" &&
      worker3Att.regular_hours === 0 &&
      worker3Att.overtime_hours === 0;

    recordStep("Module 6: Attendance", "Verify Worker 3 Zero-Hour Absence Preserved (0.0 hrs, Not Overwritten)", `/manpower/attendance/${worker3Id}`, "GET", {
      status: isZeroPreserved ? 200 : 500,
      data: {
        status: worker3Att?.attendance_status,
        regular_hours: worker3Att?.regular_hours,
        overtime_hours: worker3Att?.overtime_hours
      }
    }, 200, {
      isZeroPreserved,
      regular_hours: worker3Att?.regular_hours
    });

  } catch (err: any) {
    recordStep("Module 6: Attendance", "Biometric Attendance & Zero-Hour Verification", `/manpower/deployment-groups/${deploymentGroupId}/attendance`, "POST", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 4. MODULE 6: DUAL ENGINE SYNCHRONIZATION (SPLIT-PAYROLL & CLIENT BILLING)
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 4: Module 6 - Dual Engine Output Generation & Verification ---");
  try {
    // 4a. Trigger output generation from site attendance
    const genRes = await axios.post(`${BASE_URL}/manpower/deployment-groups/${deploymentGroupId}/generate-outputs`, {}, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    recordStep("Module 6: Outputs", "Trigger Dual Engine Synchronization (Split-Payroll & Client Billing)", `/manpower/deployment-groups/${deploymentGroupId}/generate-outputs`, "POST", genRes, 201, {
      timesheetId: genRes.data.timesheet?.id,
      timesheetCode: genRes.data.timesheet?.code,
      payrollRecordsCount: genRes.data.payrollRecords?.length,
      invoiceRecordsCount: genRes.data.invoiceRecords?.length
    });

    // 4b. GET /api/manpower/outputs/payroll-ready: Verify PayrollReadyRecords
    const prRes = await axios.get(`${BASE_URL}/manpower/outputs/payroll-ready`, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    const prItems = prRes.data.items || [];
    const w1PR = prItems.find((p: any) => p.worker_id === worker1Id);
    const w2PR = prItems.find((p: any) => p.worker_id === worker2Id);
    const w3PR = prItems.find((p: any) => p.worker_id === worker3Id);

    const prValid = w1PR && w2PR &&
      Number(w1PR.normal_hours) === 8 && Number(w1PR.overtime_hours) === 2 &&
      Number(w2PR.normal_hours) === 8 && Number(w2PR.overtime_hours) === 4 &&
      (!w3PR || (Number(w3PR.normal_hours) === 0 && Number(w3PR.overtime_hours) === 0));

    recordStep("Module 6: Outputs", "Verify PayrollReadyRecords (WPS Wage File Compliance)", "/manpower/outputs/payroll-ready", "GET", {
      status: prValid ? 200 : 500,
      data: {
        w1: { hours: w1PR?.normal_hours, ot: w1PR?.overtime_hours, totalCost: w1PR?.total_cost },
        w2: { hours: w2PR?.normal_hours, ot: w2PR?.overtime_hours, totalCost: w2PR?.total_cost },
        w3: { hours: w3PR?.normal_hours, ot: w3PR?.overtime_hours }
      }
    }, 200, {
      prValid,
      w1Cost: w1PR?.total_cost,
      w2Cost: w2PR?.total_cost
    });

    // 4c. GET /api/manpower/outputs/invoice-ready: Verify InvoiceReadyRecords & Client Safe Access
    const irRes = await axios.get(`${BASE_URL}/manpower/outputs/invoice-ready`, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    const irItems = irRes.data.items || [];
    const targetIR = irItems.find((ir: any) => ir.deployment_group_id === deploymentGroupId || ir.worker_id === worker1Id);
    const clientName = targetIR?.client?.name;
    const clientSafeAccessOk = clientName && clientName.includes("Yanbu Industrial Contracting");

    recordStep("Module 6: Outputs", "Verify InvoiceReadyRecords with Nested Client Name Safe-Access", "/manpower/outputs/invoice-ready", "GET", {
      status: clientSafeAccessOk ? 200 : 500,
      data: {
        irCode: targetIR?.code,
        clientName,
        totalBilling: targetIR?.total_billing,
        vatAmount: targetIR?.vatAmount,
        totalAmount: targetIR?.totalAmount
      }
    }, 200, {
      clientSafeAccessOk,
      clientName,
      billingAmount: targetIR?.billing_amount
    });

  } catch (err: any) {
    recordStep("Module 6: Outputs", "Dual Engine Output Verification Workflow", "/manpower/outputs", "POST/GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 5. SUMMARY SCORECARD
  // ---------------------------------------------------------------------------
  console.log("\n================================================================================");
  console.log(" OPERATIONAL TRACE & VERIFICATION SCORECARD: PHASE 4 INDUSTRIAL MANPOWER");
  console.log("================================================================================");
  const total = traceLogs.length;
  const passed = traceLogs.filter(t => t.result === "PASS").length;
  const failed = traceLogs.filter(t => t.result === "FAIL").length;
  const successRate = ((passed / total) * 100).toFixed(1);

  console.table(traceLogs.map((t, idx) => ({
    "#": idx + 1,
    Module: t.module,
    Step: t.step,
    Method: t.method,
    Endpoint: t.endpoint,
    Status: t.status,
    Result: t.result
  })));

  console.log(`\nTOTAL STEPS: ${total} | PASSED: ${passed} | FAILED: ${failed} | SUCCESS RATE: ${successRate}%\n`);

  if (failed > 0) {
    console.error("FAILURES DETECTED:");
    traceLogs.filter(t => t.result === "FAIL").forEach(f => {
      console.error(`- [${f.module}] ${f.step} failed at ${f.method} ${f.endpoint} (Status: ${f.status}, Expected: ${f.expectedStatus})`);
    });
    process.exit(1);
  } else {
    console.log("✓ PHASE 4 INDUSTRIAL MANPOWER, TIMESHEETS & SPLIT-PAYROLL VERIFIED WITH 100% SUCCESS.");
    process.exit(0);
  }
}

run().catch((e) => {
  console.error("Execution failed:", e);
  process.exit(1);
});
