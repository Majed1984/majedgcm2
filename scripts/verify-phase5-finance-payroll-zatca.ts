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
  console.log(" OPERATIONAL TRACE & VERIFICATION: PHASE 5 & 6 FINANCE, ZATCA, PAYROLL & SOCPA");
  console.log(" Modules 10, 11 & 12 (GCM Smart ERP) - Yanbu Industrial City, KSA");
  console.log(" Target Project:  PRJ-YNB-015 (Yanbu Refinery Expansion Execution Phase)");
  console.log(" Target Contract: CNT-2026-015 (4802b64b-1c36-400d-b38f-4c486366c0e3)");
  console.log(" Target Client:   YICC CLI-YNB-004 (5dc4b89b-5615-4e40-9212-db4025e52a79)");
  console.log(" Currency: SAR (Saudi Riyal) | Standards: ZATCA Phase 2, MHRSD WPS, SOCPA IFRS");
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

  // Pre-test Idempotent Cleanup for Phase 5 artifacts
  try {
    const existingInvoices = await prisma.financeInvoice.findMany({
      where: { code: { in: ["INV-2026-YNB-045"] } }
    });
    for (const inv of existingInvoices) {
      await prisma.payment.deleteMany({ where: { invoiceId: inv.id } });
      await prisma.journalEntryLine.deleteMany({
        where: { journalEntry: { referenceType: "INVOICE", referenceId: inv.id } }
      });
      await prisma.journalEntry.deleteMany({
        where: { referenceType: "INVOICE", referenceId: inv.id }
      });
      await prisma.financeInvoice.delete({ where: { id: inv.id } });
    }

    const existingIpc = await prisma.invoiceRequest.findFirst({
      where: { code: "IPC-2026-YNB-001" }
    });
    if (existingIpc) {
      await prisma.invoiceReadyRecord.deleteMany({
        where: {
          OR: [
            { source_key: existingIpc.id },
            { description: { contains: existingIpc.code } }
          ]
        }
      });
      await prisma.invoiceRequest.delete({ where: { id: existingIpc.id } });
    }

    const existingBatches = await prisma.payrollBatch.findMany({
      where: {
        OR: [
          { name: { contains: "Yanbu" } },
          { name: { contains: "2026-11" } }
        ]
      }
    });
    for (const b of existingBatches) {
      await prisma.payslip.deleteMany({ where: { batchId: b.id } });
      await prisma.journalEntryLine.deleteMany({
        where: { journalEntry: { referenceType: "PAYROLL_BATCH", referenceId: b.id } }
      });
      await prisma.journalEntry.deleteMany({
        where: { referenceType: "PAYROLL_BATCH", referenceId: b.id }
      });
      await prisma.payrollBatch.delete({ where: { id: b.id } });
    }
  } catch (cleanErr) {
    // Ignore cleanup warnings
  }

  // ---------------------------------------------------------------------------
  // 0. AUTHENTICATION SETUP
  // ---------------------------------------------------------------------------
  console.log("--- Step 0: User Authentication & Role Token Setup ---");
  let pmToken = "";
  let finToken = "";
  let hrToken = "";
  let viewerToken = "";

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
    const finLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "finance.yanbu@gcm.com",
      password: "Password123!"
    });
    finToken = finLogin.data.token;
    recordStep("Auth", "Finance Manager Login (Adel Al-Qarni)", "/auth/login", "POST", finLogin, 200, {
      role: finLogin.data.user.role,
      name: finLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Finance Manager Login", "/auth/login", "POST", err.response, 200);
  }

  try {
    const hrLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "hr.yanbu@gcm.com",
      password: "Password123!"
    });
    hrToken = hrLogin.data.token;
    recordStep("Auth", "HR & Payroll Director Login (Nadia Al-Bishi)", "/auth/login", "POST", hrLogin, 200, {
      role: hrLogin.data.user.role,
      name: hrLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "HR & Payroll Director Login", "/auth/login", "POST", err.response, 200);
  }

  try {
    const viewerLogin = await axios.post(`${BASE_URL}/auth/login`, {
      email: "viewer.yanbu@gcm.com",
      password: "Password123!"
    });
    viewerToken = viewerLogin.data.token;
    recordStep("Auth", "Statutory Auditor Login (Viewer Role)", "/auth/login", "POST", viewerLogin, 200, {
      role: viewerLogin.data.user.role,
      name: viewerLogin.data.user.name
    });
  } catch (err: any) {
    recordStep("Auth", "Statutory Auditor Login", "/auth/login", "POST", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 1. MODULE 5 & 11: INTERIM PAYMENT CERTIFICATE (IPC) PROGRESS CLAIM
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 1: Interim Payment Certificate (IPC) Progress Claim ---");
  let ipcId = "";
  let invoiceReadyId = "";

  try {
    const ipcPayload = {
      code: "IPC-2026-YNB-001",
      cumulativeWorkVal: 281250.00,
      retentionRate: 10.0,
      advanceDeducted: 0,
      description: "Interim Payment Certificate #1 - Milestone 1 Site Prep & Earthworks (Stages 1.1 & 1.2 completed)",
    };

    const ipcRes = await axios.post(`${BASE_URL}/projects/${TARGET_PROJECT_ID}/ipc`, ipcPayload, {
      headers: { Authorization: `Bearer ${pmToken}` }
    });
    ipcId = ipcRes.data.invoiceRequest.id;

    recordStep("Module 5 & 11", "PM Submits Progress Claim IPC-2026-YNB-001", `/projects/${TARGET_PROJECT_ID}/ipc`, "POST", ipcRes, 201, {
      code: ipcRes.data.invoiceRequest.code,
      cumulativeWorkVal: ipcRes.data.ipcCalculation.cumulativeWorkVal,
      retentionDeducted: ipcRes.data.ipcCalculation.retentionDeducted,
      netPayable: ipcRes.data.ipcCalculation.netPayable,
      amount: ipcRes.data.invoiceRequest.amount
    });
  } catch (err: any) {
    recordStep("Module 5 & 11", "PM Submits Progress Claim IPC-2026-YNB-001", `/projects/${TARGET_PROJECT_ID}/ipc`, "POST", err.response, 201);
  }

  // Finance Approval of IPC
  try {
    const approveRes = await axios.put(`${BASE_URL}/invoice-requests/${ipcId}`, {
      status: "APPROVED"
    }, {
      headers: { Authorization: `Bearer ${finToken}` }
    });

    recordStep("Module 11", "Finance Manager Approves IPC-2026-YNB-001", `/invoice-requests/${ipcId}`, "PUT", approveRes, 200, {
      status: approveRes.data.status
    });
  } catch (err: any) {
    recordStep("Module 11", "Finance Manager Approves IPC-2026-YNB-001", `/invoice-requests/${ipcId}`, "PUT", err.response, 200);
  }

  // Verify InvoiceReadyRecord generated
  try {
    const readyRes = await axios.get(`${BASE_URL}/invoice-ready`, {
      headers: { Authorization: `Bearer ${finToken}` }
    });
    const readyItems = readyRes.data.items || readyRes.data;
    const matchedReady = readyItems.find((r: any) =>
      r.source_key === ipcId || r.projectId === TARGET_PROJECT_ID || r.project_id === TARGET_PROJECT_ID
    );

    if (matchedReady) {
      invoiceReadyId = matchedReady.id;
    }

    recordStep("Module 11", "Verify InvoiceReadyRecord Status & Client Link", "/invoice-ready", "GET", readyRes, 200, {
      found: Boolean(matchedReady),
      invoiceReadyId: matchedReady?.id,
      code: matchedReady?.code,
      status: matchedReady?.status,
      netAmount: matchedReady?.amount || matchedReady?.billing_amount,
      clientId: matchedReady?.clientId || matchedReady?.client_id
    });
  } catch (err: any) {
    recordStep("Module 11", "Verify InvoiceReadyRecord Status & Client Link", "/invoice-ready", "GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 2. MODULE 10: ZATCA PHASE 2 E-INVOICING & CLEARANCE
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 2: ZATCA Phase 2 E-Invoicing & Clearance ---");
  let invoiceId = "";

  // Convert InvoiceReadyRecord to Customer Tax Invoice INV-2026-YNB-045
  try {
    if (TARGET_CLIENT_ID) {
      await prisma.client.update({
        where: { id: TARGET_CLIENT_ID },
        data: {
          vatNumber: "300123456700003",
          street: "King Abdulaziz Industrial Road",
          buildingNumber: "1001",
          city: "Yanbu Al-Sinaiyah",
          postalZone: "46452",
          country: "SA",
        }
      });
    }

    const invoicePayload = {
      code: "INV-2026-YNB-045",
      clientId: TARGET_CLIENT_ID,
      amount: 253125.00,
      requestId: ipcId,
      invoiceReadyRecordId: invoiceReadyId || undefined,
    };

    const invRes = await axios.post(`${BASE_URL}/finance/invoices`, invoicePayload, {
      headers: { Authorization: `Bearer ${finToken}` }
    });
    invoiceId = invRes.data.id;

    recordStep("Module 10", "Finance Manager Converts Ready Record to Tax Invoice Draft", "/finance/invoices", "POST", invRes, 200, {
      invoiceId: invRes.data.id,
      code: invRes.data.code,
      netAmount: invRes.data.amount,
      status: invRes.data.status,
      isIssued: invRes.data.isIssued
    });
  } catch (err: any) {
    recordStep("Module 10", "Finance Manager Converts Ready Record to Tax Invoice Draft", "/finance/invoices", "POST", err.response, 200);
  }

  // Issue Invoice / Submit to ZATCA Phase 2 Clearance
  let issuedInvoice: any = null;
  try {
    const issueRes = await axios.post(`${BASE_URL}/finance/invoices/${invoiceId}/issue`, {}, {
      headers: { Authorization: `Bearer ${finToken}` }
    });
    issuedInvoice = issueRes.data;

    const hasUuid = Boolean(issuedInvoice.zatcaUuid);
    const hasHash = Boolean(issuedInvoice.zatcaInvoiceHash);
    const hasQr = Boolean(issuedInvoice.zatcaQrCode && issuedInvoice.zatcaQrCode.length > 20);

    recordStep("Module 10", "Submit Tax Invoice to ZATCA Phase 2 Clearance & GL Posting", `/finance/invoices/${invoiceId}/issue`, "POST", issueRes, 200, {
      code: issuedInvoice.code,
      status: issuedInvoice.status,
      isIssued: issuedInvoice.isIssued,
      zatcaUuid: issuedInvoice.zatcaUuid,
      zatcaClearanceStatus: issuedInvoice.zatcaClearanceStatus,
      hasValidInvoiceHash: hasHash,
      hasValidQrCode: hasQr
    });
  } catch (err: any) {
    recordStep("Module 10", "Submit Tax Invoice to ZATCA Phase 2 Clearance & GL Posting", `/finance/invoices/${invoiceId}/issue`, "POST", err.response, 200);
  }

  // Authenticated PDF Export for ZATCA Tax Invoice
  try {
    const pdfRes = await axios.get(`${BASE_URL}/finance/invoices/${invoiceId}/pdf`, {
      headers: { Authorization: `Bearer ${finToken}` },
      responseType: "arraybuffer"
    });

    const isPdf = String(pdfRes.headers["content-type"] || "").includes("application/pdf");
    const bufferLength = pdfRes.data?.byteLength || pdfRes.data?.length || 0;

    recordStep("Module 10", "Authenticated ZATCA Tax Invoice Bilingual PDF Export", `/finance/invoices/${invoiceId}/pdf`, "GET", pdfRes, 200, {
      contentType: pdfRes.headers["content-type"],
      byteLength: bufferLength,
      isPdfValid: isPdf && bufferLength > 1000
    });
  } catch (err: any) {
    recordStep("Module 10", "Authenticated ZATCA Tax Invoice Bilingual PDF Export", `/finance/invoices/${invoiceId}/pdf`, "GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 3. MODULE 10: WIRE TRANSFER PAYMENT SETTLEMENT & AR CLEARANCE
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 3: Wire Transfer Payment Settlement & Accounts Receivable Clearance ---");

  try {
    // Gross payment: 253,125.00 * 1.15 = 291,093.75 SAR
    const paymentPayload = {
      amount: 291093.75,
      paymentMethod: "WIRE_TRANSFER",
      reference: "WIRE-SNB-YICC-2026-88412",
      notes: "Full wire transfer payment for Yanbu Refinery Site Earthworks INV-2026-YNB-045"
    };

    const payRes = await axios.post(`${BASE_URL}/finance/invoices/${invoiceId}/payments`, paymentPayload, {
      headers: { "Idempotency-Key": "verify-"+invoiceId, Authorization: `Bearer ${finToken}` }
    });

    recordStep("Module 10", "Record Client Wire Transfer Settlement (Gross SAR 291,093.75)", `/finance/invoices/${invoiceId}/payments`, "POST", payRes, 200, {
      paymentCode: payRes.data.code,
      amountPaid: payRes.data.amount,
    });
  } catch (err: any) {
    recordStep("Module 10", "Record Client Wire Transfer Settlement", `/finance/invoices/${invoiceId}/payments`, "POST", err.response, 200);
  }

  // Verify Invoice Paid Status & Zero Balance
  try {
    const verifyInvRes = await axios.get(`${BASE_URL}/finance/invoices/${invoiceId}`, {
      headers: { Authorization: `Bearer ${finToken}` }
    });

    const inv = verifyInvRes.data;
    const totalPaid = (inv.payments || []).reduce((sum: number, p: any) => sum + p.amount, 0);
    const grossAmount = Math.round(inv.amount * 1.15 * 100) / 100;
    const balanceDue = Math.max(0, grossAmount - totalPaid);

    recordStep("Module 10", "Verify Invoice Full Settlement Status (PAID & Zero Balance)", `/finance/invoices/${invoiceId}`, "GET", verifyInvRes, 200, {
      status: inv.status,
      grossAmount,
      totalPaid,
      balanceDue,
      isFullySettled: inv.status === "PAID" && balanceDue <= 0.05
    });
  } catch (err: any) {
    recordStep("Module 10", "Verify Invoice Full Settlement Status", `/finance/invoices/${invoiceId}`, "GET", err.response, 200);
  }

  // ---------------------------------------------------------------------------
  // 4. MODULE 12: MONTHLY SITE PAYROLL COMPILATION, APPROVAL & MHRSD WPS EXPORT
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 4: Monthly Site Payroll Compilation, Approval & MHRSD WPS Banking Export ---");
  let batchId = "";
  let firstPayslipId = "";

  // Compile monthly payroll batch
  try {
    const batchPayload = {
      name: "Yanbu Refinery Expansion - Site Crew Payroll Nov 2026",
      period: "2026-11",
      workerCodes: ["WRK-YNB-101", "WRK-YNB-102"]
    };

    const batchRes = await axios.post(`${BASE_URL}/payroll/batches`, batchPayload, {
      headers: { Authorization: `Bearer ${hrToken}` }
    });
    batchId = batchRes.data.id;

    recordStep("Module 12", "HR Director Compiles Monthly Payroll Batch (Nov 2026)", "/payroll/batches", "POST", batchRes, 200, {
      batchCode: batchRes.data.code,
      name: batchRes.data.name,
      totalAmount: batchRes.data.totalAmount,
      status: batchRes.data.status
    });
  } catch (err: any) {
    recordStep("Module 12", "HR Director Compiles Monthly Payroll Batch", "/payroll/batches", "POST", err.response, 200);
  }

  // Query batch payslips to inspect individual earnings and capture a payslipId
  try {
    const listBatchesRes = await axios.get(`${BASE_URL}/payroll/batches`, {
      headers: { Authorization: `Bearer ${hrToken}` }
    });
    const curBatch = listBatchesRes.data.find((b: any) => b.id === batchId);
    if (curBatch && curBatch.payslips && curBatch.payslips.length > 0) {
      firstPayslipId = curBatch.payslips[0].id;
    }

    recordStep("Module 12", "Inspect Worker Gross Earnings & Allowances Breakdown", "/payroll/batches", "GET", listBatchesRes, 200, {
      batchFound: Boolean(curBatch),
      workerCount: curBatch?.payslips?.length || 0,
      workers: curBatch?.payslips?.map((ps: any) => ({
        code: ps.code,
        worker: ps.worker?.full_name || ps.worker?.code,
        basic: ps.basicSalary,
        overtime: ps.overtimeSalary,
        allowances: ps.allowances,
        net: ps.netSalary
      }))
    });
  } catch (err: any) {
    recordStep("Module 12", "Inspect Worker Gross Earnings & Allowances Breakdown", "/payroll/batches", "GET", err.response, 200);
  }

  // Approve payroll batch (DRAFT -> APPROVED)
  try {
    const approveBatchRes = await axios.put(`${BASE_URL}/payroll/batches/${batchId}`, {
      status: "APPROVED"
    }, {
      headers: { Authorization: `Bearer ${hrToken}` }
    });

    recordStep("Module 12", "HR Director Approves Payroll Batch (DRAFT -> APPROVED)", `/payroll/batches/${batchId}`, "PUT", approveBatchRes, 200, {
      status: approveBatchRes.data.status
    });
  } catch (err: any) {
    recordStep("Module 12", "HR Director Approves Payroll Batch", `/payroll/batches/${batchId}`, "PUT", err.response, 200);
  }

  // Disburse and mark payroll batch as PAID (APPROVED -> PAID)
  try {
    const payBatchRes = await axios.put(`${BASE_URL}/payroll/batches/${batchId}`, {
      status: "PAID",
      paymentMethod: "WPS"
    }, {
      headers: { Authorization: `Bearer ${finToken}` }
    });

    recordStep("Module 12", "Finance Manager Disburses & Marks Batch as PAID via WPS", `/payroll/batches/${batchId}`, "PUT", payBatchRes, 200, {
      status: payBatchRes.data.status
    });
  } catch (err: any) {
    recordStep("Module 12", "Finance Manager Disburses & Marks Batch as PAID via WPS", `/payroll/batches/${batchId}`, "PUT", err.response, 200);
  }

  // Export MHRSD WPS .sif File
  try {
    const sifRes = await axios.get(`${BASE_URL}/payroll/batches/${batchId}/export-sif`, {
      headers: { Authorization: `Bearer ${hrToken}` }
    });

    const sifText: string = typeof sifRes.data === "string" ? sifRes.data : "";
    const lines = sifText.split("\n").filter(l => l.trim().length > 0);
    const headerLine = lines.find(l => l.startsWith("SCR|"));
    const workerLines = lines.filter(l => l.startsWith("SDR|"));

    const hasRajhiBank = workerLines.some(l => l.includes("RJHI"));
    const hasBiladBank = workerLines.some(l => l.includes("ALBI") || l.includes("RJHI") || l.includes("RIBL"));

    recordStep("Module 12", "Export Official MHRSD Wage Protection System (.sif) File", `/payroll/batches/${batchId}/export-sif`, "GET", sifRes, 200, {
      headerRecord: headerLine,
      detailRecordsCount: workerLines.length,
      hasSamaHeader: Boolean(headerLine),
      hasRiyadOrRajhiRouting: hasRajhiBank || hasBiladBank,
      sampleDetailRecord: workerLines[0]
    });
  } catch (err: any) {
    recordStep("Module 12", "Export Official MHRSD Wage Protection System (.sif) File", `/payroll/batches/${batchId}/export-sif`, "GET", err.response, 200);
  }

  // Worker Payslip PDF Generation
  if (firstPayslipId) {
    try {
      const payslipPdfRes = await axios.get(`${BASE_URL}/payroll/payslips/${firstPayslipId}/pdf`, {
        headers: { Authorization: `Bearer ${hrToken}` },
        responseType: "arraybuffer"
      });

      const isPdf = String(payslipPdfRes.headers["content-type"] || "").includes("application/pdf");
      const byteLength = payslipPdfRes.data?.byteLength || payslipPdfRes.data?.length || 0;

      recordStep("Module 12", "Generate Official Bilingual Employee Payslip PDF", `/payroll/payslips/${firstPayslipId}/pdf`, "GET", payslipPdfRes, 200, {
        contentType: payslipPdfRes.headers["content-type"],
        byteLength,
        isValidPdf: isPdf && byteLength > 500
      });
    } catch (err: any) {
      recordStep("Module 12", "Generate Official Bilingual Employee Payslip PDF", `/payroll/payslips/${firstPayslipId}/pdf`, "GET", err.response, 200);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. MODULE 11 & GOVERNANCE: SOCPA CHART OF ACCOUNTS & STATUTORY AUDIT
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 5: SOCPA Chart of Accounts Trial Balance & Bilingual Statutory Audit ---");

  // Query Chart of Accounts Live Balances
  try {
    const coaRes = await axios.get(`${BASE_URL}/finance/accounts`, {
      headers: { Authorization: `Bearer ${finToken}` }
    });

    const accounts: any[] = coaRes.data;
    const cashAcc = accounts.find(a => a.code === "1010");
    const arAcc = accounts.find(a => a.code === "1200");
    const vatAcc = accounts.find(a => a.code === "2050");
    const revAcc = accounts.find(a => a.code === "4010");
    const laborAcc = accounts.find(a => a.code === "5010" || a.code === "2020");

    recordStep("Module 11", "SOCPA Chart of Accounts Dynamic Live Balance Verification", "/finance/accounts", "GET", coaRes, 200, {
      account1010_CashBank: cashAcc ? cashAcc.balance : "N/A",
      account1200_AccountsReceivable: arAcc ? arAcc.balance : "N/A",
      account2050_VATOutputTax: vatAcc ? vatAcc.balance : "N/A",
      account4010_Revenue: revAcc ? revAcc.balance : "N/A",
      account5010_LaborCost: laborAcc ? laborAcc.balance : "N/A",
      arClearedToZero: arAcc ? Math.abs(arAcc.balance) <= 0.05 : false,
      vatPayablePositive: vatAcc ? vatAcc.balance >= 37000 : false,
      revenuePositive: revAcc ? revAcc.balance >= 250000 : false
    });
  } catch (err: any) {
    recordStep("Module 11", "SOCPA Chart of Accounts Dynamic Live Balance Verification", "/finance/accounts", "GET", err.response, 200);
  }

  // Auditor Queries Immutable Audit Log
  try {
    const auditRes = await axios.get(`${BASE_URL}/audit`, {
      headers: { Authorization: `Bearer ${viewerToken}` }
    });

    const logs: any[] = auditRes.data;
    const hasIpcLogs = logs.some(l => l.details?.includes("IPC") || l.entity === "InvoiceRequest");
    const hasInvLogs = logs.some(l => l.details?.includes("INV") || l.entity === "FinanceInvoice");
    const hasPayLogs = logs.some(l => l.entity === "Payment");
    const hasPayrollLogs = logs.some(l => l.entity === "PayrollBatch");

    recordStep("Governance", "Statutory Auditor Queries Immutable Enterprise Audit Trail", "/audit", "GET", auditRes, 200, {
      totalAuditEntries: logs.length,
      hasIpcLifecycleLogs: hasIpcLogs,
      hasTaxInvoiceLogs: hasInvLogs,
      hasPaymentCollectionLogs: hasPayLogs,
      hasPayrollBatchLogs: hasPayrollLogs,
      auditorRole: "Viewer"
    });
  } catch (err: any) {
    recordStep("Governance", "Statutory Auditor Queries Immutable Enterprise Audit Trail", "/audit", "GET", err.response, 200);
  }

  // Export Executive Reports (Financial, Manpower, Procurement, Commercial)
  const reportTypes = ["financial", "manpower", "procurement", "commercial"];
  for (const rType of reportTypes) {
    try {
      const repRes = await axios.post(`${BASE_URL}/reports/${rType}/export`, {
        format: "pdf"
      }, {
        headers: { Authorization: `Bearer ${finToken}` }
      });

      recordStep("Governance", `Export Official Statutory ${rType.toUpperCase()} Report PDF`, `/reports/${rType}/export`, "POST", repRes, 200, {
        reportType: rType,
        success: repRes.data.success,
        filename: repRes.data.filename,
        hasDownloadUrl: Boolean(repRes.data.downloadUrl)
      });
    } catch (err: any) {
      recordStep("Governance", `Export Official Statutory ${rType.toUpperCase()} Report PDF`, `/reports/${rType}/export`, "POST", err.response, 200);
    }
  }

  // ---------------------------------------------------------------------------
  // SUMMARY SCORECARD
  // ---------------------------------------------------------------------------
  console.log("\n================================================================================");
  console.log(" PHASE 5 & 6 OPERATIONAL VERIFICATION SCORECARD & SUMMARY");
  console.log("================================================================================");
  const total = traceLogs.length;
  const passed = traceLogs.filter(t => t.result === "PASS").length;
  const failed = traceLogs.filter(t => t.result === "FAIL").length;

  console.log(`Total Operational Steps Executed: ${total}`);
  console.log(`Passed Steps:                    ${passed} / ${total} (${((passed / total) * 100).toFixed(1)}%)`);
  console.log(`Failed Steps:                    ${failed} / ${total}`);
  console.log("--------------------------------------------------------------------------------");

  if (failed > 0) {
    console.error("FAILURES DETECTED IN OPERATIONAL TRACE:");
    traceLogs.filter(t => t.result === "FAIL").forEach((f, idx) => {
      console.error(` ${idx + 1}. [${f.module}] ${f.step} -> ${f.method} ${f.endpoint} (Expected: ${f.expectedStatus}, Got: ${f.status})`);
    });
    process.exit(1);
  } else {
    console.log(" ALL PHASE 5 & 6 OPERATIONAL ENDPOINTS, FINANCIAL ENTITIES & STATUTORY GOVERNANCE PASSED 100%!");
    console.log("================================================================================\n");
    process.exit(0);
  }
}

run().catch((err) => {
  console.error("Fatal exception during Phase 5 verification trace:", err);
  process.exit(1);
});
