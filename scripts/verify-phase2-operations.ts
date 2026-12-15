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
  console.log(" OPERATIONAL TRACE & VERIFICATION: PHASE 2 SITE OPERATIONS & HEAVY FLEET");
  console.log(" Modules 5 & 7 (GCM Smart ERP) - Yanbu Industrial City, KSA");
  console.log(" Contract: CNT-2026-015 (4802b64b-1c36-400d-b38f-4c486366c0e3)");
  console.log(" Client:   YICC CLI-YNB-004 (5dc4b89b-5615-4e40-9212-db4025e52a79)");
  console.log("================================================================================\n");

  // 0. AUTHENTICATION SETUP
  console.log("--- 0. Authentication Setup ---");
  let pmToken = "";
  let fleetToken = "";

  try {
    const pmLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "pm.yanbu@gcm.com",
      password: "Password123!"
    });
    pmToken = pmLogin.data.token;
    recordStep("AUTH", "Login as Project Manager (pm.yanbu@gcm.com)", "/api/auth/login", "POST", pmLogin, 200, {
      email: "pm.yanbu@gcm.com",
      role: "Project Manager"
    });
  } catch (err: any) {
    recordStep("AUTH", "Login as Project Manager (pm.yanbu@gcm.com)", "/api/auth/login", "POST", err.response, 200);
    process.exit(1);
  }

  try {
    const fleetLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "fleet.yanbu@gcm.com",
      password: "Password123!"
    });
    fleetToken = fleetLogin.data.token;
    recordStep("AUTH", "Login as Fleet Manager (fleet.yanbu@gcm.com)", "/api/auth/login", "POST", fleetLogin, 200, {
      email: "fleet.yanbu@gcm.com",
      role: "Fleet Manager"
    });
  } catch (err: any) {
    recordStep("AUTH", "Login as Fleet Manager (fleet.yanbu@gcm.com)", "/api/auth/login", "POST", err.response, 200);
    process.exit(1);
  }

  const pmHeaders = { Authorization: `Bearer ${pmToken}`, "Content-Type": "application/json" };
  const fleetHeaders = { Authorization: `Bearer ${fleetToken}`, "Content-Type": "application/json" };

  const existingContract = await prisma.contract.findFirst({
    where: { code: "CNT-2026-015" },
    include: { client: true }
  }) || await prisma.contract.findFirst({
    where: { status: "ACTIVE" },
    include: { client: true }
  });

  let targetContractId = existingContract?.id;
  let targetClientId = existingContract?.clientId;

  if (!targetContractId || !targetClientId) {
    const client = await prisma.client.create({
      data: {
        code: "CLI-YNB-004",
        name: "Yanbu International Construction Co. (YICC)",
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300123456700003",
        city: "Yanbu",
        street: "King Abdulaziz Road",
        buildingNumber: "1001",
        postalZone: "46452",
        country: "SA",
      }
    });
    const contract = await prisma.contract.create({
      data: {
        code: "CNT-2026-015",
        title: "Yanbu Refinery EPC Package",
        clientId: client.id,
        value: 1250000,
        status: "ACTIVE",
        type: "EPC",
      }
    });
    targetContractId = contract.id;
    targetClientId = client.id;
  }

  const projectCode = "PRJ-YNB-015";
  const craneCode = "EQ-CRN-501";
  const excavatorCode = "EQ-EXC-201";
  const maintCode = "MNT-2026-004";

  // Pre-run cleanup for idempotence
  try {
    const existingProjects = await prisma.project.findMany({ where: { code: projectCode } });
    for (const p of existingProjects) {
      const smrs = await prisma.siteMaterialRequisition.findMany({ where: { projectId: p.id } }).catch(() => []);
      for (const smr of smrs) {
        await prisma.siteMaterialRequisitionItem.deleteMany({ where: { requisitionId: smr.id } }).catch(() => {});
        await prisma.purchaseOrder.deleteMany({ where: { requisitionId: smr.id } }).catch(() => {});
        await prisma.siteMaterialRequisition.delete({ where: { id: smr.id } }).catch(() => {});
      }
      await prisma.equipmentAssignment.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.equipmentUsage.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.invoiceReadyRecord.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.invoiceRequest.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await (prisma as any).commercialInvoiceRequest?.deleteMany({ where: { project_id: p.id } }).catch(() => {});
      await (prisma as any).workerAssignment?.deleteMany({ where: { project_id: p.id } }).catch(() => {});
      await (prisma as any).manpowerRequirement?.deleteMany({ where: { project_id: p.id } }).catch(() => {});
      await (prisma as any).taskAssignment?.deleteMany({ where: { task: { projectId: p.id } } }).catch(() => {});
      await (prisma as any).task?.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      const msList = await prisma.milestone.findMany({ where: { projectId: p.id } }).catch(() => []);
      for (const m of msList) {
        await prisma.stage.deleteMany({ where: { milestoneId: m.id } }).catch(() => {});
      }
      await prisma.milestone.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {});
    }
    await prisma.equipmentMaintenance.deleteMany({ where: { code: maintCode } }).catch(() => {});
  } catch (cleanErr) {
    console.warn("Cleanup warning (non-fatal):", cleanErr);
  }

  // Ensure heavy fleet equipment units exist
  let craneEq = await prisma.equipment.findFirst({ where: { code: craneCode } });
  if (!craneEq) {
    try {
      const createCraneRes = await axios.post(`${BASE_URL}/fleet`, {
        code: craneCode,
        name: "CAT 50T Mobile Crane",
        type: "Mobile Crane",
        dailyRate: 2500,
        status: "AVAILABLE"
      }, { headers: fleetHeaders });
      craneEq = createCraneRes.data;
      recordStep("M7_FLEET", "Register CAT 50T Mobile Crane (EQ-CRN-501)", "/api/fleet", "POST", createCraneRes, 200, { code: craneCode });
    } catch (err: any) {
      recordStep("M7_FLEET", "Register CAT 50T Mobile Crane", "/api/fleet", "POST", err.response, 200);
      process.exit(1);
    }
  } else {
    await prisma.equipment.update({ where: { id: craneEq.id }, data: { status: "AVAILABLE" } });
  }

  let excavatorEq = await prisma.equipment.findFirst({ where: { code: excavatorCode } });
  if (!excavatorEq) {
    try {
      const createExcRes = await axios.post(`${BASE_URL}/fleet`, {
        code: excavatorCode,
        name: "Komatsu 20T Excavator",
        type: "Earthmoving Excavator",
        dailyRate: 1500,
        status: "AVAILABLE"
      }, { headers: fleetHeaders });
      excavatorEq = createExcRes.data;
      recordStep("M7_FLEET", "Register Komatsu 20T Excavator (EQ-EXC-201)", "/api/fleet", "POST", createExcRes, 200, { code: excavatorCode });
    } catch (err: any) {
      recordStep("M7_FLEET", "Register Komatsu 20T Excavator", "/api/fleet", "POST", err.response, 200);
      process.exit(1);
    }
  } else {
    await prisma.equipment.update({ where: { id: excavatorEq.id }, data: { status: "AVAILABLE" } });
  }

  // ==========================================================================
  // MODULE 5: PROJECT CHARTER & WBS SETUP
  // ==========================================================================
  console.log("\n--- 1. Module 5: Project Charter & WBS Setup ---");
  let createdProject: any = null;

  try {
    const createProjectRes = await axios.post(`${BASE_URL}/projects`, {
      code: projectCode,
      title: "Yanbu Refinery Expansion Execution Phase",
      contractId: targetContractId,
      clientId: targetClientId,
      contractValue: 1250000.00,
      description: "Execution package for civil, structural assembly, piping, and testing under Contract CNT-2026-015.",
      site: "Yanbu Industrial City - Site Block 4",
      location: "Yanbu Industrial City, KSA",
      projectManager: "Eng. Tariq Mansoor",
      priority: "HIGH",
      status: "PLANNED"
    }, { headers: pmHeaders });

    createdProject = createProjectRes.data;
    recordStep("M5_PROJECTS", "Create Project PRJ-YNB-015", "/api/projects", "POST", createProjectRes, 201, {
      id: createdProject.id,
      code: createdProject.code,
      contractId: createdProject.contractId,
      clientId: createdProject.clientId,
      contractValue: createdProject.contractValue,
      status: createdProject.status
    });
  } catch (err: any) {
    recordStep("M5_PROJECTS", "Create Project PRJ-YNB-015", "/api/projects", "POST", err.response, 201);
    process.exit(1);
  }

  // Create Milestone 1: Site Prep & Earthworks (Weight: 30%, Due: 2026-12-15)
  let ms1: any = null;
  try {
    const ms1Res = await axios.post(`${BASE_URL}/milestones`, {
      projectId: createdProject.id,
      name: "Site Prep & Earthworks",
      weight: 30,
      plannedEndDate: "2026-12-15",
      estimatedValue: 375000,
      billingMethod: "MILESTONE_BASED"
    }, { headers: pmHeaders });
    ms1 = ms1Res.data;
    recordStep("M5_WBS", "Create Milestone 1: Site Prep & Earthworks (Weight: 30%, Due: 2026-12-15)", "/api/milestones", "POST", ms1Res, 200, {
      id: ms1.id,
      weight: ms1.weight
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Milestone 1: Site Prep & Earthworks", "/api/milestones", "POST", err.response, 200);
    process.exit(1);
  }

  // Stage 1.1: Clearing & Bulk Excavation (Budget: SAR 150,000.00)
  let stage1_1: any = null;
  try {
    const s1Res = await axios.post(`${BASE_URL}/stages`, {
      milestoneId: ms1.id,
      name: "Clearing & Bulk Excavation",
      estimatedValue: 150000,
      estMaterials: 50000,
      estEquipment: 60000,
      estManpower: 40000
    }, { headers: pmHeaders });
    stage1_1 = s1Res.data;
    recordStep("M5_WBS", "Create Stage 1.1: Clearing & Bulk Excavation (SAR 150,000)", "/api/stages", "POST", s1Res, 200, {
      id: stage1_1.id,
      name: stage1_1.name,
      estimatedValue: stage1_1.estimatedValue
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Stage 1.1: Clearing & Bulk Excavation", "/api/stages", "POST", err.response, 200);
    process.exit(1);
  }

  // Stage 1.2: Foundation Pouring & Blinding (Budget: SAR 225,000.00)
  let stage1_2: any = null;
  try {
    const s2Res = await axios.post(`${BASE_URL}/stages`, {
      milestoneId: ms1.id,
      name: "Foundation Pouring & Blinding",
      estimatedValue: 225000,
      estMaterials: 120000,
      estEquipment: 45000,
      estManpower: 60000
    }, { headers: pmHeaders });
    stage1_2 = s2Res.data;
    recordStep("M5_WBS", "Create Stage 1.2: Foundation Pouring & Blinding (SAR 225,000)", "/api/stages", "POST", s2Res, 200, {
      id: stage1_2.id,
      name: stage1_2.name,
      estimatedValue: stage1_2.estimatedValue
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Stage 1.2: Foundation Pouring & Blinding", "/api/stages", "POST", err.response, 200);
    process.exit(1);
  }

  // Milestone 2: Structural Steel Assembly (Weight: 40%, Due: 2027-02-28)
  let ms2: any = null;
  try {
    const ms2Res = await axios.post(`${BASE_URL}/milestones`, {
      projectId: createdProject.id,
      name: "Structural Steel Assembly",
      weight: 40,
      plannedEndDate: "2027-02-28",
      estimatedValue: 500000,
      billingMethod: "MILESTONE_BASED"
    }, { headers: pmHeaders });
    ms2 = ms2Res.data;
    recordStep("M5_WBS", "Create Milestone 2: Structural Steel Assembly (Weight: 40%, Due: 2027-02-28)", "/api/milestones", "POST", ms2Res, 200, {
      id: ms2.id,
      weight: ms2.weight
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Milestone 2: Structural Steel Assembly", "/api/milestones", "POST", err.response, 200);
    process.exit(1);
  }

  // Stage 2.1: Main Frame Erection (Budget: SAR 500,000.00)
  let stage2_1: any = null;
  try {
    const s3Res = await axios.post(`${BASE_URL}/stages`, {
      milestoneId: ms2.id,
      name: "Main Frame Erection",
      estimatedValue: 500000,
      estMaterials: 280000,
      estEquipment: 120000,
      estManpower: 100000
    }, { headers: pmHeaders });
    stage2_1 = s3Res.data;
    recordStep("M5_WBS", "Create Stage 2.1: Main Frame Erection (SAR 500,000)", "/api/stages", "POST", s3Res, 200, {
      id: stage2_1.id,
      name: stage2_1.name,
      estimatedValue: stage2_1.estimatedValue
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Stage 2.1: Main Frame Erection", "/api/stages", "POST", err.response, 200);
    process.exit(1);
  }

  // Milestone 3: Piping & Commissioning (Weight: 30%, Due: 2027-05-15)
  let ms3: any = null;
  try {
    const ms3Res = await axios.post(`${BASE_URL}/milestones`, {
      projectId: createdProject.id,
      name: "Piping & Commissioning",
      weight: 30,
      plannedEndDate: "2027-05-15",
      estimatedValue: 375000,
      billingMethod: "MILESTONE_BASED"
    }, { headers: pmHeaders });
    ms3 = ms3Res.data;
    recordStep("M5_WBS", "Create Milestone 3: Piping & Commissioning (Weight: 30%, Due: 2027-05-15)", "/api/milestones", "POST", ms3Res, 200, {
      id: ms3.id,
      weight: ms3.weight
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Milestone 3: Piping & Commissioning", "/api/milestones", "POST", err.response, 200);
    process.exit(1);
  }

  // Stage 3.1: Hydro-testing & Tie-in (Budget: SAR 375,000.00)
  let stage3_1: any = null;
  try {
    const s4Res = await axios.post(`${BASE_URL}/stages`, {
      milestoneId: ms3.id,
      name: "Hydro-testing & Tie-in",
      estimatedValue: 375000,
      estMaterials: 150000,
      estEquipment: 100000,
      estManpower: 125000
    }, { headers: pmHeaders });
    stage3_1 = s4Res.data;
    recordStep("M5_WBS", "Create Stage 3.1: Hydro-testing & Tie-in (SAR 375,000)", "/api/stages", "POST", s4Res, 200, {
      id: stage3_1.id,
      name: stage3_1.name,
      estimatedValue: stage3_1.estimatedValue
    });
  } catch (err: any) {
    recordStep("M5_WBS", "Create Stage 3.1: Hydro-testing & Tie-in", "/api/stages", "POST", err.response, 200);
    process.exit(1);
  }

  // Verification: GET /api/projects includes milestones with nested stages, initial progress === 0%
  try {
    const getProjectsRes = await axios.get(`${BASE_URL}/projects?search=${projectCode}`, { headers: pmHeaders });
    const pFound = (getProjectsRes.data?.items || []).find((p: any) => p.id === createdProject.id);
    const hasMilestonesWithStages = pFound?.milestones && pFound.milestones.length === 3 && pFound.milestones.every((m: any) => Array.isArray(m.stages));
    const initialProgressZero = pFound?.progress === 0;

    const passCheck = hasMilestonesWithStages && initialProgressZero;
    recordStep(
      "M5_VERIFY",
      "Verify GET /api/projects includes milestones: { include: { stages: true } } & progress === 0%",
      `/api/projects?search=${projectCode}`,
      "GET",
      getProjectsRes,
      passCheck ? 200 : 500,
      {
        milestonesCount: pFound?.milestones?.length,
        stagesCount: pFound?.milestones?.flatMap((m: any) => m.stages)?.length,
        initialProgress: pFound?.progress
      }
    );
  } catch (err: any) {
    recordStep("M5_VERIFY", "Verify GET /api/projects", `/api/projects?search=${projectCode}`, "GET", err.response, 200);
  }

  // ==========================================================================
  // MODULE 5: RECURSIVE PROGRESS ROLLUP VERIFICATION
  // ==========================================================================
  console.log("\n--- 2. Module 5: Recursive Progress Rollup Verification ---");
  // Update Stage 1.1 progress to 100%
  try {
    const updateS1Res = await axios.put(`${BASE_URL}/stages/${stage1_1.id}`, {
      progress: 100,
      actualCost: 145000
    }, { headers: pmHeaders });
    recordStep("M5_ROLLUP", "Update Stage 1.1 progress to 100%", `/api/stages/${stage1_1.id}`, "PUT", updateS1Res, 200, {
      progress: updateS1Res.data?.progress
    });
  } catch (err: any) {
    recordStep("M5_ROLLUP", "Update Stage 1.1 progress to 100%", `/api/stages/${stage1_1.id}`, "PUT", err.response, 200);
    process.exit(1);
  }

  // Update Stage 1.2 progress to 50%
  try {
    const updateS2Res = await axios.put(`${BASE_URL}/stages/${stage1_2.id}`, {
      progress: 50,
      actualCost: 110000
    }, { headers: pmHeaders });
    recordStep("M5_ROLLUP", "Update Stage 1.2 progress to 50%", `/api/stages/${stage1_2.id}`, "PUT", updateS2Res, 200, {
      progress: updateS2Res.data?.progress
    });
  } catch (err: any) {
    recordStep("M5_ROLLUP", "Update Stage 1.2 progress to 50%", `/api/stages/${stage1_2.id}`, "PUT", err.response, 200);
    process.exit(1);
  }

  // Verify recursive rollup:
  // Milestone 1 has 2 stages: (100% + 50%) / 2 = 75%
  // Parent Project has 3 milestones: M1 (30% weight) -> 75% * 30% = 22.5%
  // Overall Project status transitions from PLANNED -> IN_PROGRESS
  try {
    const getProjDetailRes = await axios.get(`${BASE_URL}/projects/${createdProject.id}`, { headers: pmHeaders });
    const projectDetail = getProjDetailRes.data;
    const m1Updated = projectDetail.milestones?.find((m: any) => m.id === ms1.id);

    const m1Expected = 75;
    const projExpected = 22.5;
    const isM1Correct = Math.abs((m1Updated?.progress || 0) - m1Expected) < 0.1;
    const isProjCorrect = Math.abs((projectDetail.progress || 0) - projExpected) < 0.1;
    const isStatusInProgress = projectDetail.status === "IN_PROGRESS";

    const rollupPassed = isM1Correct && isProjCorrect && isStatusInProgress;

    recordStep(
      "M5_ROLLUP",
      "Verify Recursive Rollup: M1 = 75%, Project = 22.5%, Status = IN_PROGRESS",
      `/api/projects/${createdProject.id}`,
      "GET",
      getProjDetailRes,
      rollupPassed ? 200 : 500,
      {
        m1Progress: m1Updated?.progress,
        expectedM1: m1Expected,
        projectProgress: projectDetail.progress,
        expectedProject: projExpected,
        projectStatus: projectDetail.status,
        expectedStatus: "IN_PROGRESS"
      }
    );
  } catch (err: any) {
    recordStep("M5_ROLLUP", "Verify Recursive Rollup", `/api/projects/${createdProject.id}`, "GET", err.response, 200);
  }

  // ==========================================================================
  // MODULE 7: HEAVY FLEET DISPATCH & MOBILIZATION
  // ==========================================================================
  console.log("\n--- 3. Module 7: Heavy Fleet Dispatch & Mobilization ---");
  let craneAssignment: any = null;
  let excavatorAssignment: any = null;

  // Dispatch Equipment 1: CAT 50T Mobile Crane (EQ-CRN-501)
  try {
    const assignCraneRes = await axios.post(`${BASE_URL}/fleet/assignments`, {
      equipmentId: craneEq.id,
      assignmentType: "PROJECT",
      projectId: createdProject.id,
      clientId: targetClientId,
      contractId: targetContractId,
      startDate: "2026-11-15",
      dailyRate: 2500,
      status: "ACTIVE"
    }, { headers: fleetHeaders });

    craneAssignment = assignCraneRes.data;
    recordStep("M7_DISPATCH", "Dispatch CAT 50T Mobile Crane to PRJ-YNB-015", "/api/fleet/assignments", "POST", assignCraneRes, 201, {
      assignmentId: craneAssignment.id,
      code: craneAssignment.code,
      equipmentId: craneAssignment.equipmentId,
      projectId: craneAssignment.projectId,
      contractId: craneAssignment.contractId,
      status: craneAssignment.status
    });
  } catch (err: any) {
    recordStep("M7_DISPATCH", "Dispatch CAT 50T Mobile Crane to PRJ-YNB-015", "/api/fleet/assignments", "POST", err.response, 201);
    process.exit(1);
  }

  // Dispatch Equipment 2: Komatsu 20T Excavator (EQ-EXC-201)
  try {
    const assignExcRes = await axios.post(`${BASE_URL}/fleet/assignments`, {
      equipmentId: excavatorEq.id,
      assignmentType: "PROJECT",
      projectId: createdProject.id,
      clientId: targetClientId,
      contractId: targetContractId,
      startDate: "2026-11-15",
      dailyRate: 1500,
      status: "ACTIVE"
    }, { headers: fleetHeaders });

    excavatorAssignment = assignExcRes.data;
    recordStep("M7_DISPATCH", "Dispatch Komatsu 20T Excavator to PRJ-YNB-015", "/api/fleet/assignments", "POST", assignExcRes, 201, {
      assignmentId: excavatorAssignment.id,
      code: excavatorAssignment.code,
      equipmentId: excavatorAssignment.equipmentId,
      projectId: excavatorAssignment.projectId,
      contractId: excavatorAssignment.contractId,
      status: excavatorAssignment.status
    });
  } catch (err: any) {
    recordStep("M7_DISPATCH", "Dispatch Komatsu 20T Excavator to PRJ-YNB-015", "/api/fleet/assignments", "POST", err.response, 201);
    process.exit(1);
  }

  // GET /api/fleet/assignments: Verify assignment status is ACTIVE and projectId / contractId references are preserved
  try {
    const getAssignmentsRes = await axios.get(`${BASE_URL}/fleet/assignments`, { headers: fleetHeaders });
    const assignmentsList = getAssignmentsRes.data || [];
    const craneAssigned = assignmentsList.find((a: any) => a.id === craneAssignment.id);
    const excAssigned = assignmentsList.find((a: any) => a.id === excavatorAssignment.id);

    const assignmentsValid =
      craneAssigned?.status === "ACTIVE" &&
      craneAssigned?.projectId === createdProject.id &&
      craneAssigned?.contractId === targetContractId &&
      excAssigned?.status === "ACTIVE" &&
      excAssigned?.projectId === createdProject.id &&
      excAssigned?.contractId === targetContractId;

    recordStep(
      "M7_DISPATCH",
      "Verify GET /api/fleet/assignments preserves ACTIVE status & projectId/contractId references",
      "/api/fleet/assignments",
      "GET",
      getAssignmentsRes,
      assignmentsValid ? 200 : 500,
      {
        craneAssignmentStatus: craneAssigned?.status,
        craneProjectId: craneAssigned?.projectId,
        craneContractId: craneAssigned?.contractId,
        excavatorAssignmentStatus: excAssigned?.status,
        excavatorProjectId: excAssigned?.projectId,
        excavatorContractId: excAssigned?.contractId
      }
    );
  } catch (err: any) {
    recordStep("M7_DISPATCH", "Verify GET /api/fleet/assignments", "/api/fleet/assignments", "GET", err.response, 200);
  }

  // ==========================================================================
  // MODULE 7: USAGE LOGGING & FLEET MAINTENANCE TRANSITIONS
  // ==========================================================================
  console.log("\n--- 4. Module 7: Usage Logging & Fleet Maintenance Transitions ---");
  let usageLog: any = null;

  // Log 12 operating hours for EQ-CRN-501 on Project PRJ-YNB-015 with fuel consumed 45L
  try {
    const logUsageRes = await axios.post(`${BASE_URL}/fleet/usage`, {
      equipmentId: craneEq.id,
      projectId: createdProject.id,
      date: "2026-11-16",
      hoursUsed: 12,
      rate: 250, // hourly rate
      fuelConsumed: 45,
      status: "DRAFT",
      operatorName: "Saud Al-Mutawa"
    }, { headers: fleetHeaders });

    usageLog = logUsageRes.data;
    recordStep("M7_USAGE", "Log 12 Operating Hours & 45L fuel for EQ-CRN-501", "/api/fleet/usage", "POST", logUsageRes, 200, {
      id: usageLog.id,
      code: usageLog.code,
      hoursUsed: usageLog.hoursUsed,
      cost: usageLog.cost,
      status: usageLog.status
    });
  } catch (err: any) {
    recordStep("M7_USAGE", "Log 12 Operating Hours for EQ-CRN-501", "/api/fleet/usage", "POST", err.response, 200);
    process.exit(1);
  }

  // Fleet Manager approves usage log (PUT /api/fleet/usage/:id -> APPROVED)
  try {
    const approveUsageRes = await axios.put(`${BASE_URL}/fleet/usage/${usageLog.id}`, {
      status: "APPROVED"
    }, { headers: fleetHeaders });

    recordStep("M7_USAGE", "Fleet Manager Approves Usage Log (status updates to APPROVED)", `/api/fleet/usage/${usageLog.id}`, "PUT", approveUsageRes, 200, {
      id: approveUsageRes.data?.id,
      status: approveUsageRes.data?.status
    });
  } catch (err: any) {
    recordStep("M7_USAGE", "Fleet Manager Approves Usage Log", `/api/fleet/usage/${usageLog.id}`, "PUT", err.response, 200);
  }

  // Create maintenance ticket MNT-2026-004 for EQ-EXC-201 (SCHEDULED)
  let maintTicket: any = null;
  try {
    const createMaintRes = await axios.post(`${BASE_URL}/fleet/maintenance`, {
      code: maintCode,
      equipmentId: excavatorEq.id,
      serviceType: "PREVENTATIVE",
      priority: "HIGH",
      status: "SCHEDULED",
      title: "Excavator 500-Hour Hydraulic & Track Inspection",
      description: "Mandatory 500-hour preventive maintenance, hydraulic filter change, track tensioning, and lube inspection.",
      scheduledDate: "2026-11-20",
      technicianName: "Eng. Mustafa Al-Saleh",
      workshopVendor: "Yanbu Industrial Central Fleet Workshop",
      partsCost: 1500,
      laborCost: 1000,
      sparePartsUsed: "Hydraulic Return Filter (OEM), 40L ISO VG 46 Oil, Track Grease Cartridges"
    }, { headers: fleetHeaders });

    maintTicket = createMaintRes.data;
    recordStep("M7_MAINT", "Create Maintenance Ticket MNT-2026-004 (SCHEDULED)", "/api/fleet/maintenance", "POST", createMaintRes, 201, {
      id: maintTicket.id,
      code: maintTicket.code,
      status: maintTicket.status,
      totalCost: maintTicket.totalCost
    });
  } catch (err: any) {
    recordStep("M7_MAINT", "Create Maintenance Ticket MNT-2026-004", "/api/fleet/maintenance", "POST", err.response, 201);
    process.exit(1);
  }

  // Transition maintenance ticket: SCHEDULED -> IN_PROGRESS
  try {
    const progressMaintRes = await axios.put(`${BASE_URL}/fleet/maintenance/${maintTicket.id}`, {
      status: "IN_PROGRESS",
      technicianName: "Eng. Mustafa Al-Saleh (Active On-Site)",
      notes: "Excavator positioned in Yanbu workshop bay 2. Work in progress."
    }, { headers: fleetHeaders });

    recordStep("M7_MAINT", "Transition Maintenance Ticket: SCHEDULED -> IN_PROGRESS", `/api/fleet/maintenance/${maintTicket.id}`, "PUT", progressMaintRes, 200, {
      id: progressMaintRes.data?.id,
      status: progressMaintRes.data?.status
    });
  } catch (err: any) {
    recordStep("M7_MAINT", "Transition Maintenance Ticket: SCHEDULED -> IN_PROGRESS", `/api/fleet/maintenance/${maintTicket.id}`, "PUT", err.response, 200);
  }

  // Transition maintenance ticket: IN_PROGRESS -> COMPLETED with maintenance cost SAR 2,500.00
  try {
    const completeMaintRes = await axios.put(`${BASE_URL}/fleet/maintenance/${maintTicket.id}`, {
      status: "COMPLETED",
      completedDate: "2026-11-20",
      totalCost: 2500,
      notes: "Preventive maintenance completed successfully. All hydraulic pressures within OEM tolerance. Released for site work."
    }, { headers: fleetHeaders });

    recordStep("M7_MAINT", "Transition Maintenance Ticket: IN_PROGRESS -> COMPLETED (Cost: SAR 2,500)", `/api/fleet/maintenance/${maintTicket.id}`, "PUT", completeMaintRes, 200, {
      id: completeMaintRes.data?.id,
      status: completeMaintRes.data?.status,
      totalCost: completeMaintRes.data?.totalCost
    });
  } catch (err: any) {
    recordStep("M7_MAINT", "Transition Maintenance Ticket: IN_PROGRESS -> COMPLETED", `/api/fleet/maintenance/${maintTicket.id}`, "PUT", err.response, 200);
  }

  // Scorecard Summary Report
  console.log("\n================================================================================");
  console.log(" SCORECARD: PHASE 2 SITE OPERATIONS & HEAVY FLEET (MODULES 5 & 7)");
  console.log("================================================================================");

  const totalSteps = traceLogs.length;
  const passedSteps = traceLogs.filter(s => s.result === "PASS").length;
  const failedSteps = traceLogs.filter(s => s.result === "FAIL").length;

  console.log(`Total Operational Steps: ${totalSteps}`);
  console.log(`Passed: ${passedSteps} (${((passedSteps / totalSteps) * 100).toFixed(1)}%)`);
  console.log(`Failed: ${failedSteps}`);
  console.log("\n--- Verified Entity Database Records ---");
  console.log(`- Project ID:             ${createdProject?.id} (${createdProject?.code})`);
  console.log(`- Contract ID:            ${targetContractId} (CNT-2026-015)`);
  console.log(`- Client ID:              ${targetClientId} (CLI-YNB-004)`);
  console.log(`- Milestone 1 ID:         ${ms1?.id} (${ms1?.name}) [Weight: ${ms1?.weight}%, Rolled-up: 75%]`);
  console.log(`  └ Stage 1.1 ID:         ${stage1_1?.id} (${stage1_1?.name}) [Progress: 100%]`);
  console.log(`  └ Stage 1.2 ID:         ${stage1_2?.id} (${stage1_2?.name}) [Progress: 50%]`);
  console.log(`- Milestone 2 ID:         ${ms2?.id} (${ms2?.name}) [Weight: ${ms2?.weight}%]`);
  console.log(`  └ Stage 2.1 ID:         ${stage2_1?.id} (${stage2_1?.name})`);
  console.log(`- Milestone 3 ID:         ${ms3?.id} (${ms3?.name}) [Weight: ${ms3?.weight}%]`);
  console.log(`  └ Stage 3.1 ID:         ${stage3_1?.id} (${stage3_1?.name})`);
  console.log(`- Equipment 1 (Crane):     ${craneEq?.id} (${craneCode})`);
  console.log(`  └ Assignment ID:        ${craneAssignment?.id} (${craneAssignment?.code}) [Status: ACTIVE]`);
  console.log(`  └ Usage Log ID:         ${usageLog?.id} (${usageLog?.code}) [Status: APPROVED]`);
  console.log(`- Equipment 2 (Excavator): ${excavatorEq?.id} (${excavatorCode})`);
  console.log(`  └ Assignment ID:        ${excavatorAssignment?.id} (${excavatorAssignment?.code}) [Status: ACTIVE]`);
  console.log(`  └ Maintenance Work Order: ${maintTicket?.id} (${maintCode}) [Status: COMPLETED, Cost: SAR 2,500]`);

  if (failedSteps > 0) {
    console.error("\n❌ PHASE 2 OPERATIONAL TRACE FAILED");
    process.exit(1);
  } else {
    console.log("\n✅ ALL PHASE 2 OPERATIONAL TRACE STEPS COMPLETED WITH ZERO ERRORS.");
  }
}

run().catch(err => {
  console.error("Fatal error during Phase 2 trace execution:", err);
  process.exit(1);
});
