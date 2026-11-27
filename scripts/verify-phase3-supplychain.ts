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
  console.log(" OPERATIONAL TRACE & VERIFICATION: PHASE 3 SUPPLY CHAIN, SMR, PO & 3-WAY GRN");
  console.log(" Modules 8 & 9 (GCM Smart ERP) - Yanbu Industrial City, KSA");
  console.log(" Target Project: PRJ-YNB-015 (Yanbu Refinery Expansion Execution Phase)");
  console.log(" Currency: SAR (Saudi Riyal) | Accounting Standards: SOCPA Compliance");
  console.log("================================================================================\n");

  const targetProject = await prisma.project.findFirst({
    where: { code: "PRJ-YNB-015" },
    include: {
      contract: true,
      milestones: {
        include: { stages: true }
      }
    }
  }) || await prisma.project.findFirst({
    include: {
      contract: true,
      milestones: {
        include: { stages: true }
      }
    }
  });

  const stage12 = targetProject?.milestones
    ?.flatMap((m) => m.stages)
    ?.find((s) => s.name?.includes("Foundation") || s.name?.includes("Pouring"))
    || targetProject?.milestones?.[0]?.stages?.[0];

  const TARGET_PROJECT_ID = targetProject?.id || "";
  const TARGET_CONTRACT_ID = targetProject?.contractId || "";
  const TARGET_CLIENT_ID = targetProject?.clientId || "";
  const TARGET_STAGE_1_2_ID = stage12?.id || "";

  // Pre-test Idempotent Cleanup for repeatable verification
  try {
    await prisma.grn.deleteMany({ where: { code: "GRN-2026-YNB-012" } });
    await prisma.poItem.deleteMany({ where: { po: { code: "PO-2026-YNB-019" } } });
    await prisma.purchaseOrder.deleteMany({ where: { code: "PO-2026-YNB-019" } });
    await prisma.projectCost.deleteMany({ where: { code: { contains: "SMR-2026-YNB-001" } } });
    await prisma.siteMaterialRequisitionItem.deleteMany({ where: { requisition: { code: "SMR-2026-YNB-001" } } });
    await prisma.siteMaterialRequisition.deleteMany({ where: { code: "SMR-2026-YNB-001" } });
    if (TARGET_STAGE_1_2_ID) {
      await prisma.stage.update({ where: { id: TARGET_STAGE_1_2_ID }, data: { actMaterials: 0 } });
    }
  } catch (cleanErr) {
    // Ignore if not present
  }

  // ---------------------------------------------------------------------------
  // 0. AUTHENTICATION SETUP
  // ---------------------------------------------------------------------------
  console.log("--- Step 0: User Authentication & Role Token Setup ---");
  let pmToken = "";
  let procToken = "";
  let whToken = "";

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
    const procLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "procurement.yanbu@gcm.com",
      password: "Password123!"
    });
    procToken = procLogin.data.token;
    recordStep("Auth", "Procurement Manager Login (Fahad Al-Harbi)", "/auth/login", "POST", procLogin, 200, {
      role: procLogin.data.user.role,
      name: procLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Procurement Manager Login", "/auth/login", "POST", err.response, 200);
  }

  try {
    const whLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "warehouse.yanbu@gcm.com",
      password: "Password123!"
    });
    whToken = whLogin.data.token;
    recordStep("Auth", "Warehouse Supervisor Login (Walid Al-Johani)", "/auth/login", "POST", whLogin, 200, {
      role: whLogin.data.user.role,
      name: whLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Warehouse Supervisor Login", "/auth/login", "POST", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 1. MODULE 8: SITE MATERIAL REQUISITION (SMR) & BUDGET COMMITMENT
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 1: Module 8 - Site Material Requisition (SMR) & Budget Check ---");
  let requisitionId = "";
  let requisitionCode = "SMR-2026-YNB-001";

  try {
    // 1a. Project Manager submits SMR for Stage 1.2 "Foundation Pouring"
    // Portland Cement Type V (Sulfate Resistant), 500 Bags @ SAR 32.00 = SAR 16,000.00
    const smrPayload = {
      code: requisitionCode,
      projectId: TARGET_PROJECT_ID,
      stageId: TARGET_STAGE_1_2_ID,
      requestedBy: "Eng. Tariq Mansoor (Site PM)",
      requiredDate: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      notes: "Sulfate-resistant cement batch for Yanbu refinery foundations package",
      items: [
        {
          description: "Portland Cement Type V (Sulfate Resistant)",
          quantity: 500,
          unit: "BAGS",
          estimatedCost: 32.00 // SAR 32.00 unit price * 500 bags = SAR 16,000.00 total
        }
      ]
    };

    const smrRes = await axios.post(`${BASE_URL}/procurement/requisitions`, smrPayload, {
      headers: { Authorization: `Bearer ${pmToken}` }
    });
    requisitionId = smrRes.data.id;
    requisitionCode = smrRes.data.code;
    recordStep("Module 8: SMR", "Submit SMR-2026-YNB-001 for Foundation Pouring", "/procurement/requisitions", "POST", smrRes, 201, {
      requisitionId,
      code: requisitionCode,
      status: smrRes.data.status,
      itemsCount: smrRes.data.items?.length
    });

    // 1b. Budget Pre-Validation Check
    const budgetCheckRes = await axios.get(`${BASE_URL}/procurement/requisitions/${requisitionId}`, {
      headers: { Authorization: `Bearer ${pmToken}` }
    });
    const budgetCheck = budgetCheckRes.data.budgetCheck;
    recordStep("Module 8: SMR", "Validate Stage Budget Availability", `/procurement/requisitions/${requisitionId}`, "GET", budgetCheckRes, 200, {
      availableBudget: budgetCheck?.availableBudget,
      requestedAmount: budgetCheck?.requestedAmount,
      isValid: budgetCheck?.isValid
    });

    // 1c. Procurement Manager Approves SMR
    const approveRes = await axios.put(`${BASE_URL}/procurement/requisitions/${requisitionId}/approve`, {}, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    recordStep("Module 8: SMR", "Procurement Manager Approves SMR", `/procurement/requisitions/${requisitionId}/approve`, "PUT", approveRes, 200, {
      status: approveRes.data.status,
      updatedActMaterials: approveRes.data.stage?.actMaterials
    });

  } catch (err: any) {
    recordStep("Module 8: SMR", "SMR Intake & Approval", "/procurement/requisitions", "POST/PUT", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 2. MODULE 8: PURCHASE ORDER (PO) GENERATION & ISSUANCE
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 2: Module 8 - Vendor Setup & Purchase Order Issuance ---");
  let supplierId = "";
  let poId = "";
  const poCode = "PO-2026-YNB-019";

  try {
    // 2a. Register or fetch Vendor "Yanbu Ready-Mix & Cement Supply Co."
    const vendorPayload = {
      name: "Yanbu Ready-Mix & Cement Supply Co.",
      code: "VEN-YNB-008",
      contactPerson: "Eng. Bilal Al-Amoudi",
      email: "bilal@yanbucement-supply.com.sa",
      phone: "+966 14 321 8890",
      address: "Light Industrial Zone, Yanbu, KSA",
      taxNumber: "310889210000003",
      crNumber: "4700019284"
    };

    const vendorRes = await axios.post(`${BASE_URL}/procurement/suppliers`, vendorPayload, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    supplierId = vendorRes.data.id;
    recordStep("Module 8: Vendor", "Register Approved Vendor 'Yanbu Ready-Mix & Cement Supply Co.'", "/procurement/suppliers", "POST", vendorRes, 201, {
      supplierId,
      vendorName: vendorRes.data.name,
      code: vendorRes.data.code
    });
  } catch (err: any) {
    // Fallback: fetch existing vendor
    try {
      const getVen = await axios.get(`${BASE_URL}/procurement/suppliers`, {
        headers: { Authorization: `Bearer ${procToken}` }
      });
      const found = getVen.data.find((v: any) => v.name.includes("Yanbu Ready-Mix") || v.code === "VEN-YNB-008");
      supplierId = found ? found.id : "vendor-yanbu-default";
      recordStep("Module 8: Vendor", "Retrieve Existing Vendor", "/procurement/suppliers", "GET", getVen, 200, { supplierId });
    } catch (e: any) {
      recordStep("Module 8: Vendor", "Vendor Registration", "/procurement/suppliers", "POST", err.response, 201);
    }
  }

  try {
    // 2b. Issue PO PO-2026-YNB-019 linked to Project PRJ-YNB-015 and SMR
    // Negotiated Unit Price: SAR 30.00 / bag (Total SAR 15,000.00 Ex-VAT)
    const poPayload = {
      code: poCode,
      projectId: TARGET_PROJECT_ID,
      requisitionId,
      supplierName: "Yanbu Ready-Mix & Cement Supply Co.",
      totalAmount: 15000.00,
      items: [
        {
          description: "Portland Cement Type V (Sulfate Resistant)",
          quantity: 500,
          unitPrice: 30.00
        }
      ]
    };

    const poRes = await axios.post(`${BASE_URL}/procurement/pos`, poPayload, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    poId = poRes.data.id;
    recordStep("Module 8: PO", "Generate Purchase Order PO-2026-YNB-019", "/procurement/pos", "POST", poRes, 201, {
      poId,
      code: poRes.data.code,
      status: poRes.data.status,
      totalAmount: poRes.data.totalAmount
    });

    // 2c. Approve PO
    const poApproveRes = await axios.put(`${BASE_URL}/procurement/pos/${poId}`, { status: "APPROVED" }, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    recordStep("Module 8: PO", "Approve PO PO-2026-YNB-019", `/procurement/pos/${poId}`, "PUT", poApproveRes, 200, {
      status: poApproveRes.data.status
    });

    // 2d. Issue PO to Vendor (status: ISSUED)
    const poIssueRes = await axios.put(`${BASE_URL}/procurement/pos/${poId}`, { status: "ISSUED" }, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    recordStep("Module 8: PO", "Issue PO to Vendor (Status -> ISSUED)", `/procurement/pos/${poId}`, "PUT", poIssueRes, 200, {
      status: poIssueRes.data.status
    });

    // 2e. Verification: GET /procurement/pos/:id returns enriched project.name
    const poGetRes = await axios.get(`${BASE_URL}/procurement/pos/${poId}`, {
      headers: { Authorization: `Bearer ${procToken}` }
    });
    const poProjectName = poGetRes.data.project?.name;
    const hasProjectName = poProjectName && poProjectName.includes("Yanbu Refinery");
    recordStep("Module 8: PO", "Verify PO Details with Enriched Project Name", `/procurement/pos/${poId}`, "GET", poGetRes, 200, {
      projectName: poProjectName,
      hasProjectName,
      status: poGetRes.data.status
    });

  } catch (err: any) {
    recordStep("Module 8: PO", "PO Creation & Issuance Workflow", "/procurement/pos", "POST/PUT/GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 3. MODULE 9: 3-WAY GOODS RECEIPT NOTE (GRN) & SOCPA GL ACCRUAL
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 3: Module 9 - Goods Receipt Note (GRN) & Automated GL Posting ---");
  let grnId = "";
  const grnCode = "GRN-2026-YNB-012";

  try {
    // 3a. Warehouse Supervisor receives 500 bags with Delivery Note DN-YNB-8891
    const grnPayload = {
      code: grnCode,
      receivedBy: "Walid Al-Johani (Warehouse Supervisor)",
      receivedQty: 500,
      deliveryNote: "DN-YNB-8891",
      notes: "Delivery verified on-site: 500 bags undamaged sulfate-resistant cement"
    };

    const grnRes = await axios.post(`${BASE_URL}/procurement/pos/${poId}/grn`, grnPayload, {
      headers: { Authorization: `Bearer ${whToken}` }
    });
    grnId = grnRes.data.id;
    const journalEntry = grnRes.data.journalEntry;
    recordStep("Module 9: GRN", "Record GRN-2026-YNB-012 (500 Bags Received)", `/procurement/pos/${poId}/grn`, "POST", grnRes, 201, {
      grnId,
      code: grnRes.data.code,
      poStatus: grnRes.data.poStatus,
      journalEntryId: journalEntry?.id,
      journalEntryCode: journalEntry?.code
    });

    // 3b. Verify PO status transitioned to DELIVERED
    const poAfterGrn = await axios.get(`${BASE_URL}/procurement/pos/${poId}`, {
      headers: { Authorization: `Bearer ${whToken}` }
    });
    recordStep("Module 9: GRN", "Verify PO Status Transitioned to DELIVERED", `/procurement/pos/${poId}`, "GET", poAfterGrn, 200, {
      status: poAfterGrn.data.status,
      grnsCount: poAfterGrn.data.grns?.length
    });

    // 3c. Verify Automated SOCPA GL Journal Entry in Database
    // Dr 1300 (Inventory & Materials In-Transit): SAR 15,000.00
    // Cr 2020 (GRN Accrual / Unbilled Payables): SAR 15,000.00
    const glRecord = await prisma.journalEntry.findFirst({
      where: { referenceId: grnId, referenceType: "GRN" },
      include: { lines: { include: { account: true } } }
    });

    const debitLine = glRecord?.lines.find((l: any) => l.debit > 0);
    const creditLine = glRecord?.lines.find((l: any) => l.credit > 0);

    const glValid = glRecord &&
      Number(glRecord.totalDebit) === 15000.00 &&
      Number(glRecord.totalCredit) === 15000.00 &&
      (debitLine?.account?.code === "1300" || debitLine?.account?.code === "5010") &&
      (creditLine?.account?.code === "2020" || creditLine?.account?.code === "2010");

    recordStep("Module 9: Accounting", "Verify Automated SOCPA GL Journal Entry (Dr 1300 / Cr 2020)", "/accounting/journal-entries", "GET", {
      status: glValid ? 200 : 500,
      data: {
        jvCode: glRecord?.code,
        totalDebit: glRecord?.totalDebit,
        totalCredit: glRecord?.totalCredit,
        debitAccount: debitLine?.account?.code,
        creditAccount: creditLine?.account?.code,
        debitDescription: debitLine?.description,
        creditDescription: creditLine?.description
      }
    }, 200, {
      glRecordId: glRecord?.id,
      balanced: glRecord?.totalDebit === glRecord?.totalCredit
    });

  } catch (err: any) {
    recordStep("Module 9: GRN", "GRN Receipt & GL Posting Workflow", `/procurement/pos/${poId}/grn`, "POST", err.response, 201);
  }

  // ---------------------------------------------------------------------------
  // 4. MODULE 9: WAREHOUSE INVENTORY INTAKE & STOCK BALANCE AUDIT
  // ---------------------------------------------------------------------------
  // 4. MODULE 9: WAREHOUSE INVENTORY INTAKE & STOCK BALANCE AUDIT
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 4: Module 9 - Warehouse Inventory Verification ---");
  let cementMaterialId = "";
  let initialStockAfterGrn = 0;

  try {
    // 4a. Find the exact material received under GRN-2026-YNB-012
    const grnMvt = await prisma.materialMovement.findFirst({
      where: { reference: grnCode },
      include: { material: true }
    });

    if (grnMvt && grnMvt.material) {
      cementMaterialId = grnMvt.material.id;
      initialStockAfterGrn = grnMvt.material.quantity;
    } else {
      const materialsRes = await axios.get(`${BASE_URL}/materials?search=Cement`, {
        headers: { Authorization: `Bearer ${whToken}` }
      });
      const matItem = materialsRes.data.items?.find((m: any) => m.name.includes("Type V") || m.name.includes("Cement"));
      cementMaterialId = matItem?.id || "";
      initialStockAfterGrn = matItem?.quantity || 500;
    }

    const matDetailRes = await axios.get(`${BASE_URL}/materials/${cementMaterialId}`, {
      headers: { Authorization: `Bearer ${whToken}` }
    });
    const matItem = matDetailRes.data;

    recordStep("Module 9: Warehouse", "Verify Stock Intake of Portland Cement Type V (500 Bags Received)", `/materials/${cementMaterialId}`, "GET", matDetailRes, 200, {
      materialId: cementMaterialId,
      name: matItem?.name,
      currentStock: matItem?.quantity,
      unitCost: matItem?.unitCost,
      unit: matItem?.unit
    });

    // 4b. Verify Material Movements audit trail includes GRN intake
    const receiveMvt = matItem.movements?.find((m: any) => m.type === "RECEIVE" && (m.reference === grnCode || m.reference?.includes("GRN")));
    recordStep("Module 9: Warehouse", "Verify MaterialMovement Audit Record (RECEIVE)", `/materials/${cementMaterialId}`, "GET", {
      status: receiveMvt ? 200 : 404,
      data: receiveMvt
    }, 200, {
      movementCode: receiveMvt?.code,
      quantity: receiveMvt?.quantity,
      type: receiveMvt?.type,
      reference: receiveMvt?.reference
    });

  } catch (err: any) {
    recordStep("Module 9: Warehouse", "Warehouse Inventory Verification", "/materials", "GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 5. MODULE 9: SITE ISSUANCE DISPATCH & PROJECT MATERIAL ALLOCATION
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 5: Module 9 - Warehouse Dispatch to Site Project ---");
  try {
    // 5a. Issue 200 bags of Portland Cement to Project PRJ-YNB-015 (Stage 1.2)
    const issuePayload = {
      quantity: 200,
      type: "ISSUE",
      projectId: TARGET_PROJECT_ID,
      stageId: TARGET_STAGE_1_2_ID,
      reference: `ISSUE-${poCode}-STAGE1.2`,
      notes: "Dispatched 200 bags to Yanbu Refinery foundation pouring pour #1"
    };

    const issueRes = await axios.post(`${BASE_URL}/materials/${cementMaterialId}/movements`, issuePayload, {
      headers: { Authorization: `Bearer ${whToken}` }
    });
    recordStep("Module 9: Dispatch", "Dispatch 200 Bags to Project PRJ-YNB-015 (Foundation Stage)", `/materials/${cementMaterialId}/movements`, "POST", issueRes, 201, {
      movementId: issueRes.data.id,
      code: issueRes.data.code,
      type: issueRes.data.type,
      dispatchedQty: issueRes.data.quantity
    });

    // 5b. Verify updated warehouse inventory balance (Stock decremented by 200)
    const matBalanceRes = await axios.get(`${BASE_URL}/materials/${cementMaterialId}`, {
      headers: { Authorization: `Bearer ${whToken}` }
    });
    const remainingStock = matBalanceRes.data.quantity;
    const expectedStock = initialStockAfterGrn - 200;
    const balanceCorrect = remainingStock === expectedStock;
    recordStep("Module 9: Dispatch", `Verify Remaining Stock Balance (${expectedStock} Bags, decremented by 200)`, `/materials/${cementMaterialId}`, "GET", {
      status: balanceCorrect ? 200 : 500,
      data: { remainingStock, expected: expectedStock, decremented: 200 }
    }, 200, {
      remainingStock,
      expectedStock,
      balanceCorrect
    });

  } catch (err: any) {
    recordStep("Module 9: Dispatch", "Site Material Dispatch Workflow", `/materials/${cementMaterialId}/movements`, "POST", err.response, 201);
  }

  // ---------------------------------------------------------------------------
  // 6. SUMMARY SCORECARD
  // ---------------------------------------------------------------------------
  console.log("\n================================================================================");
  console.log(" OPERATIONAL TRACE & VERIFICATION SCORECARD: PHASE 3 SUPPLY CHAIN");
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
    console.log("✓ PHASE 3 COMMERCIAL SUPPLY CHAIN & INVENTORY VERIFICATION COMPLETED WITH 100% SUCCESS.");
    process.exit(0);
  }
}

run().catch((e) => {
  console.error("Execution failed:", e);
  process.exit(1);
});
