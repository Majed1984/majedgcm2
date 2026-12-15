import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("core-erp-4pillars");
});
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import procurementRouter from "./routes/procurement";
import materialsRouter from "./routes/materials";
import inventoryRouter from "./routes/inventory";
import financeRouter from "./routes/finance";
import hrPortalRouter from "./routes/hr-portal";
import payrollRouter from "./routes/payroll";
import apiRouter from "./routes/api/index";

describe("Core ERP 4-Pillar Hardening (Waves C1–C4): Procurement, Materials/Inventory, Finance/Treasury & Payroll/HR Portal", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let financeAuth = "";
  let siteSupervisorAuth = ""; // materials.view + procurement_costs masked + finance_totals masked + payroll_salaries masked
  let viewerAuth = "";

  const suffix = `C1C4-${Date.now().toString().slice(-6)}`;
  const createdUserIds: string[] = [];
  const cleanup = {
    clientId: "",
    contractId: "",
    projectId: "",
    supplierId: "",
    warehouseId: "",
    materialId: "",
    unapprovedSmrId: "",
    approvedSmrId: "",
    poId: "",
    replenishPoId: "",
    replenishSmrId: "",
    vendorBillId: "",
    invoiceId: "",
    bankAccountId: "",
    workerId: "",
    reqId: "",
    dgId: "",
    assignmentId: "",
    unpaidLeaveId: "",
    annualLeaveId: "",
    loanId: "",
  };

  beforeAll(async () => {
    await seedPayrollPolicyFixtures(prisma);
    await AccountingAutomationService.ensureChartOfAccounts();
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

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin C1C4", "Admin");
    financeAuth = await createUniqueUser(`fin.${suffix}@gcm.test`, "Finance C1C4", "Finance Manager");
    siteSupervisorAuth = await createUniqueUser(
      `sup.${suffix}@gcm.test`,
      "Supervisor C1C4",
      "Supervisor"
    );
    viewerAuth = await createUniqueUser(`viewer.${suffix}@gcm.test`, "Viewer C1C4", "Viewer");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/materials", materialsRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api", apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    // Seed baseline Client -> Contract -> Project
    const client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Aramco Industrial Partner ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    cleanup.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `EPC Supply & Manpower Contract ${suffix}`,
        clientId: client.id,
        value: 5000000,
        status: "ACTIVE",
      },
    });
    cleanup.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Yanbu Refinery Tank Farm ${suffix}`,
        client: { connect: { id: client.id } },
        contract: { connect: { id: contract.id } },
        estimatedCost: 2000000,
        contractValue: 2500000,
        status: "IN_PROGRESS",
      },
    });
    cleanup.projectId = project.id;

    // Seed secondary Warehouse for Wave C1 GRN routing test
    const wh = await prisma.warehouse.create({
      data: {
        code: `WH-${suffix}`,
        name: `Jubail Project Yard ${suffix}`,
        location: "Jubail Industrial City",
        isDefault: false,
        isActive: true,
      },
    });
    cleanup.warehouseId = wh.id;

    // Seed BankAccount for Wave C3 Treasury sync test
    const ledger = await prisma.account.create({data:{code:"BANK-"+suffix,name:"Dedicated bank",nameAr:"بنك",type:"ASSET",category:"CURRENT_ASSETS"}});
    const bank = await prisma.bankAccount.create({
      data: {
        glAccountId:ledger.id,
        code: `BNK-${suffix}`,
        bankName: "Al Rajhi Bank",
        accountName: `GCM Operating SAR ${suffix}`,
        accountNumber: `100${suffix.slice(-6)}`,
        iban: `SA0380000000608010${suffix.slice(-6)}`,
        currency: "SAR",
        currentBalance: 100000,
        isActive: true,
      },
    });
    cleanup.bankAccountId = bank.id;

    // Seed Worker + active DeploymentGroup + Assignment for Wave C4 Leave -> Attendance & Loan tests
    const worker = await prisma.worker.create({
      data: {
        ...gosiFixture("LEGACY"),
        personnelDomain: "COMPANY_EMPLOYEE",
        code: `WRK-${suffix}`,
        first_name: "Tariq",
        last_name: `Al-Otaibi ${suffix}`,
        full_name: `Tariq Al-Otaibi ${suffix}`,
        nationality: "Saudi Arabia",
        isSaudiNational: true,
        trade: "Electrical Technician",
        status: "ACTIVE",
        employmentType: "EMPLOYEE",
        base_salary: 6000,
        housing_allowance: 1500,
        transportation_allowance: 500,
        hourly_rate: 50,
        annualLeaveBalance: 21,
        payroll_eligibility: true,
        iban: `SA0380000000608020${suffix.slice(-6)}`,
      },
    });
    cleanup.workerId = worker.id;

    const req = await prisma.manpowerRequirement.create({
      data: {
        code: `MPR-${suffix}`,
        request_title: `Jubail Electrical Crew ${suffix}`,
        request_date: new Date("2026-01-01"),
        requested_by: "Admin C1C4",
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        status: "DEPLOYED",
        required_start_date: new Date("2026-01-01"),
      },
    });
    cleanup.reqId = req.id;

    const dg = await prisma.deploymentGroup.create({
      data: {
        code: `DG-${suffix}`,
        manpower_requirement_id: req.id,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        name: `Elec Squad ${suffix}`,
        start_date: new Date("2026-01-01"),
        created_by: "Admin C1C4",
        status: "ACTIVE",
      },
    });
    cleanup.dgId = dg.id;

    const assign = await prisma.workerAssignment.create({
      data: {
        code: `ASN-${suffix}`,
        manpower_requirement_id: req.id,
        deployment_group_id: dg.id,
        worker_id: worker.id,
        status: "ACTIVE",
        start_date: new Date("2026-01-01"),
      },
    });
    cleanup.assignmentId = assign.id;
  });

  afterAll(async () => {
    try {
      // Clean up Wave C4 artifacts
      if (cleanup.workerId) {
        await prisma.attendance.deleteMany({ where: { worker_id: cleanup.workerId } });
        await prisma.payrollAdjustment.deleteMany({ where: { workerId: cleanup.workerId } });
        await prisma.leaveRequest.deleteMany({ where: { workerId: cleanup.workerId } });
        const loans = await prisma.workerLoan.findMany({ where: { workerId: cleanup.workerId }, select: { id: true } });
        for (const l of loans) {
          await prisma.journalEntry.deleteMany({ where: { referenceId: l.id } });
        }
        await prisma.workerLoan.deleteMany({ where: { workerId: cleanup.workerId } });
      }
      if (cleanup.assignmentId) {
        await prisma.workerAssignment.deleteMany({ where: { id: cleanup.assignmentId } });
      }
      if (cleanup.dgId) {
        await prisma.deploymentGroup.deleteMany({ where: { id: cleanup.dgId } });
      }
      if (cleanup.reqId) {
        await prisma.manpowerRequirement.deleteMany({ where: { id: cleanup.reqId } });
      }
      if (cleanup.workerId) {
        await prisma.worker.deleteMany({ where: { id: cleanup.workerId } });
      }

      // Clean up Wave C3 artifacts
      if (cleanup.invoiceId) {
        await prisma.payment.deleteMany({ where: { invoiceId: cleanup.invoiceId } });
        await prisma.journalEntry.deleteMany({ where: { referenceId: cleanup.invoiceId } });
        await prisma.financeInvoice.deleteMany({ where: { id: cleanup.invoiceId } });
      }
      if (cleanup.vendorBillId) {
        await prisma.projectCost.deleteMany({ where: { sourceKey: `PROC-VB-${cleanup.vendorBillId}` } });
        await prisma.journalEntry.deleteMany({ where: { referenceId: cleanup.vendorBillId } });
        await prisma.vendorBill.deleteMany({ where: { id: cleanup.vendorBillId } });
      }
      if (cleanup.bankAccountId) {
        await prisma.bankAccount.deleteMany({ where: { id: cleanup.bankAccountId } });
      }

      // Clean up Wave C1 & C2 artifacts
      const poIds = [cleanup.poId, cleanup.replenishPoId].filter(Boolean);
      for (const pid of poIds) {
        await prisma.journalEntry.deleteMany({ where: { referenceId: pid } });
        await prisma.vendorBill.deleteMany({ where: { poId: pid } });
        await prisma.grn.deleteMany({ where: { poId: pid } });
        await prisma.poItem.deleteMany({ where: { poId: pid } });
        await prisma.purchaseOrder.deleteMany({ where: { id: pid } });
      }
      const smrIds = [cleanup.unapprovedSmrId, cleanup.approvedSmrId, cleanup.replenishSmrId].filter(Boolean);
      if (smrIds.length > 0) {
        await prisma.siteMaterialRequisition.deleteMany({ where: { id: { in: smrIds } } });
      }
      if (cleanup.materialId) {
        await prisma.materialMovement.deleteMany({ where: { materialId: cleanup.materialId } });
        await prisma.warehouseStock.deleteMany({ where: { materialId: cleanup.materialId } });
        await prisma.material.deleteMany({ where: { id: cleanup.materialId } });
      }
      if (cleanup.warehouseId) {
        await prisma.warehouseStock.deleteMany({ where: { warehouseId: cleanup.warehouseId } });
        await prisma.warehouse.deleteMany({ where: { id: cleanup.warehouseId } });
      }
      if (cleanup.supplierId) {
        await prisma.client.deleteMany({ where: { id: cleanup.supplierId } });
      }
      if (cleanup.projectId) {
        await prisma.projectCost.deleteMany({ where: { projectId: cleanup.projectId } });
        await prisma.project.deleteMany({ where: { id: cleanup.projectId } });
      }
      if (cleanup.contractId) {
        await prisma.contract.deleteMany({ where: { id: cleanup.contractId } });
      }
      if (cleanup.clientId) {
        await prisma.client.deleteMany({ where: { id: cleanup.clientId } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } catch {
      // best-effort cleanup
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  // ============================================================================
  // WAVE C1 — PROCUREMENT HARDENING
  // ============================================================================
  it("C1: prevents orphan PO creation on unapproved SMR, creates supplier + PO atomically on approved SMR, routes GRN to chosen warehouse, and auto-posts ProjectCost on 3-way matched VendorBill", async () => {
    // 1. Register Supplier
    const supRes = await fetch(`${baseUrl}/procurement/suppliers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `SABIC Hadeed Steel ${suffix}`,
        category: "Structural Steel",
        vatNumber: "300001112223333",
      }),
    });
    expect(supRes.status).toBe(201);
    const supplier = await supRes.json();
    cleanup.supplierId = supplier.id;
    expect(supplier.code).toBeTruthy();

    // 2. Create a material SKU for GRN matching
    const matRes = await fetch(`${baseUrl}/materials`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `Carbon Steel Flange DN100 ${suffix}`,
        unit: "PCS",
        quantity: 2,
        minStock: 10,
        unitCost: 250,
      }),
    });
    expect([200, 201]).toContain(matRes.status);
    const mat = await matRes.json();
    cleanup.materialId = mat.id;

    // 3. Create unapproved SMR (PENDING_APPROVAL) -> attempting POST /pos MUST fail 400 and create 0 orphan POs
    const unapprovedSmr = await prisma.siteMaterialRequisition.create({
      data: {
        code: `SMR-UNAPP-${suffix}`,
        projectId: cleanup.projectId,
        requestedBy: "site.eng@gcm.test",
        status: "PENDING_APPROVAL",
        items: {
          create: [{ materialId: mat.id, description: mat.name, quantity: 10, unit: "PCS", estimatedCost: 2500 }],
        },
      },
    });
    cleanup.unapprovedSmrId = unapprovedSmr.id;

    const poCountBefore = await prisma.purchaseOrder.count({ where: { projectId: cleanup.projectId } });
    const badPoRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        supplierName: supplier.name,
        projectId: cleanup.projectId,
        requisitionId: unapprovedSmr.id,
        items: [{ description: mat.name, quantity: 10, unitPrice: 250 }],
      }),
    });
    expect(badPoRes.status).toBe(400);
    const badPoBody = await badPoRes.json();
    expect(badPoBody.code).toBe("INVALID_SMR_STATE");
    const poCountAfter = await prisma.purchaseOrder.count({ where: { projectId: cleanup.projectId } });
    expect(poCountAfter).toBe(poCountBefore); // ZERO orphan POs!

    // 4. Create APPROVED SMR -> POST /pos succeeds atomically and flips SMR to PO_CREATED
    const approvedSmr = await prisma.siteMaterialRequisition.create({
      data: {
        code: `SMR-APP-${suffix}`,
        projectId: cleanup.projectId,
        requestedBy: "site.eng@gcm.test",
        status: "APPROVED",
        items: {
          create: [{ materialId: mat.id, description: mat.name, quantity: 10, unit: "PCS", estimatedCost: 2500 }],
        },
      },
    });
    cleanup.approvedSmrId = approvedSmr.id;

    const poRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        supplierName: supplier.name,
        projectId: cleanup.projectId,
        requisitionId: approvedSmr.id,
        items: [{ description: mat.name, quantity: 10, unitPrice: 250 }],
      }),
    });
    expect(poRes.status).toBe(201);
    const po = await poRes.json();
    cleanup.poId = po.id;
    expect(po.code).toMatch(/^PO-/);

    const smrCheck = await prisma.siteMaterialRequisition.findUnique({ where: { id: approvedSmr.id } });
    expect(smrCheck?.status).toBe("PO_CREATED");

    // 5. Approve PO + Dispatch -> Receive GRN into our explicit secondary warehouseId
    const appRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);

    const ordRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "ORDERED" }),
    });
    expect(ordRes.status).toBe(200);

    const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        warehouseId: cleanup.warehouseId,
        receivedBy: "Storekeeper C1",
        items: [{ itemId: po.items[0].id, receivedQuantity: 10 }],
      }),
    });
    expect([200, 201]).toContain(grnRes.status);

    // Verify stock landed in our explicit secondary Warehouse
    const ws = await prisma.warehouseStock.findUnique({
      where: {
        warehouseId_materialId: { warehouseId: cleanup.warehouseId, materialId: cleanup.materialId },
      },
    });
    expect(ws).toBeTruthy();
    expect(Number(ws?.quantity)).toBeGreaterThanOrEqual(10);

    // 6. Submit 3-way matched Vendor Bill -> verify automatic ProjectCost posting!
    const billRes = await fetch(`${baseUrl}/procurement/vendor-bills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        poId: po.id,
        vendorBillNo: `VINV-${suffix}`,
        supplierName: supplier.name,
        billItems: [{ poItemId: po.items[0].id, quantityBilled: 10, unitPrice: 250, description: mat.name }],
      }),
    });
    const billPayload = await billRes.json();
    expect(billRes.status, JSON.stringify(billPayload)).toBe(201);
    const bill = billPayload.vendorBill;
    cleanup.vendorBillId = bill.id;
    expect(bill.status).toBe("APPROVED");

    const projCost = await prisma.projectCost.findFirst({
      where: { sourceKey: `PROC-VB-${bill.id}` },
    });
    expect(projCost).toBeTruthy();
    expect(projCost?.projectId).toBe(cleanup.projectId);
    expect(projCost?.sourceModule).toBe("PROCUREMENT");
    expect(projCost?.category).toBe("Materials");
    expect(Number(projCost?.actualCost)).toBe(2500);
  });

  // ============================================================================
  // WAVE C2 — MATERIALS & INVENTORY
  // ============================================================================
  it("C2: supports PUT /materials/:id, masks unitCost as 'Restricted' (not 0), keeps GET /inventory/warehouses read-only, and supports 1-click replenishment (PO & SMR)", async () => {
    // 1. Update SKU via PUT /materials/:id as Admin
    const putRes = await fetch(`${baseUrl}/materials/${cleanup.materialId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `Carbon Steel Flange DN100 Revised ${suffix}`,
        minStock: 25,
        unitCost: 275,
        category: "PIPING",
      }),
    });
    expect(putRes.status).toBe(200);
    const updatedMat = await putRes.json();
    expect(updatedMat.minStock).toBe(25);
    expect(updatedMat.unitCost).toBe(275);
    expect(updatedMat.category).toBe("PIPING");

    // 2. Masked role (Site Supervisor has procurement_costs masked) sees "Restricted", NOT 0
    const maskedRes = await fetch(`${baseUrl}/materials/${cleanup.materialId}`, {
      headers: { Authorization: siteSupervisorAuth },
    });
    expect(maskedRes.status).toBe(200);
    const maskedMat = await maskedRes.json();
    expect(maskedMat.unitCost).toBe("Restricted");

    // 3. GET /inventory/warehouses is purely read-only (does not create rows)
    const whCountBefore = await prisma.warehouse.count();
    const whRes = await fetch(`${baseUrl}/inventory/warehouses`, {
      headers: { Authorization: adminAuth },
    });
    expect(whRes.status).toBe(200);
    const whCountAfter = await prisma.warehouse.count();
    expect(whCountAfter).toBe(whCountBefore);

    // 4. 1-Click Low-Stock Replenishment -> Draft PO (no projectId)
    const repPoRes = await fetch(`${baseUrl}/inventory/replenish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: cleanup.materialId,
        quantity: 20,
        supplierName: "SABIC Direct",
      }),
    });
    expect(repPoRes.status).toBe(201);
    const repPo = await repPoRes.json();
    expect(repPo.kind).toBe("PO");
    expect(repPo.recommendedQuantity).toBe(20);
    expect(repPo.record.status).toBe("DRAFT");
    cleanup.replenishPoId = repPo.record.id;

    // 5. 1-Click Low-Stock Replenishment -> Project SMR (with projectId)
    const repSmrRes = await fetch(`${baseUrl}/inventory/replenish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: cleanup.materialId,
        projectId: cleanup.projectId,
        quantity: 15,
      }),
    });
    expect(repSmrRes.status).toBe(201);
    const repSmr = await repSmrRes.json();
    expect(repSmr.kind).toBe("SMR");
    expect(repSmr.record.status).toBe("PENDING_APPROVAL");
    expect(repSmr.record.projectId).toBe(cleanup.projectId);
    cleanup.replenishSmrId = repSmr.record.id;
  });

  // ============================================================================
  // WAVE C3 — FINANCE, TREASURY & ZATCA
  // ============================================================================
  it("C3: computes live AR/AP aging + cash position (with RBAC masking) and syncs Treasury BankAccount on AR payment (+) and AP VendorBill settlement (-)", async () => {
    // 1. Create an unpaid AR Tax Invoice
    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-${suffix}`,
        clientId: cleanup.clientId,
        amount: 10000,
        vatAmount: 1500,
        grossAmount: 11500,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
        zatcaClearanceStatus: "CLEARED",
        createdAt: new Date(Date.now() - 45 * 86400000), // 45 days old -> 15 days overdue (days1to30 bucket)
      },
    });
    cleanup.invoiceId = inv.id;

    // 2. GET /finance/aging returns live AR, AP, and Cash Position
    const agingRes = await fetch(`${baseUrl}/finance/aging`, {
      headers: { Authorization: financeAuth },
    });
    expect(agingRes.status).toBe(200);
    const aging = await agingRes.json();
    expect(aging.ar.buckets.totalOutstanding).toBeGreaterThanOrEqual(11500);
    expect(aging.ar.buckets.days31to60).toBeGreaterThanOrEqual(11500);
    expect(aging.ap.buckets.totalPayable).toBeGreaterThanOrEqual(2875); // 2500 + 15% VAT from C1 VendorBill
    expect(aging.cashPosition.treasuryBanksTotal).toBeGreaterThanOrEqual(100000);

    // 3. Pay AR Invoice with bankAccountId -> BankAccount balance increments by +11,500
    const bankBefore = await prisma.bankAccount.findUnique({ where: { id: cleanup.bankAccountId } });
    const arPayRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: { "Idempotency-Key": "receipt-"+suffix, "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        amount: 11500,
        paymentMethod: "BANK_TRANSFER",
        reference: `AR-RCPT-${suffix}`,
        bankAccountId: cleanup.bankAccountId,
      }),
    });
    expect([200, 201]).toContain(arPayRes.status);
    const bankAfterAr = await prisma.bankAccount.findUnique({ where: { id: cleanup.bankAccountId } });
    expect(Number(bankAfterAr?.currentBalance)).toBeCloseTo(Number(bankBefore?.currentBalance) + 11500, 2);

    // 4. Pay AP Vendor Bill with bankAccountId -> BankAccount balance decrements by -2,875
    const apPayRes = await fetch(`${baseUrl}/procurement/vendor-bills/${cleanup.vendorBillId}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        paymentMethod: "BANK_TRANSFER",
        reference: `AP-PAY-${suffix}`,
        bankAccountId: cleanup.bankAccountId,
      }),
    });
    expect(apPayRes.status).toBe(200);
    const bankAfterAp = await prisma.bankAccount.findUnique({ where: { id: cleanup.bankAccountId } });
    const ledger = await prisma.account.findUniqueOrThrow({where:{id:bankAfterAp!.glAccountId!}});
    expect(ledger.balance).toBe(11500 - 2875);
    expect(Number(bankAfterAp?.currentBalance)).toBeCloseTo(Number(bankAfterAr?.currentBalance) - 2875, 2);
  });

  // ============================================================================
  // WAVE C4 — PAYROLL & HR PORTAL
  // ============================================================================
  it("C4: auto-posts PayrollAdjustment & Attendance(ON_LEAVE) on leave approval, supports loan Pause/Resume/Early-Settle GL, exports GOSI CSV (with 403 masking), and returns Payroll Readiness", async () => {
    // 1. Submit & Approve UNPAID leave -> creates PayrollAdjustment(DEDUCTION) + Attendance(ON_LEAVE)
    const unpaidRes = await fetch(`${baseUrl}/hr/leaves`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: cleanup.workerId,
        leaveType: "UNPAID",
        startDate: "2026-10-05",
        endDate: "2026-10-07",
        reason: "Personal unpaid leave",
      }),
    });
    expect(unpaidRes.status).toBe(201);
    const unpaidLeave = await unpaidRes.json();
    cleanup.unpaidLeaveId = unpaidLeave.id;

    const revUnpaidRes = await fetch(`${baseUrl}/hr/leaves/${unpaidLeave.id}/review`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(revUnpaidRes.status).toBe(200);
    const revUnpaid = await revUnpaidRes.json();
    expect(revUnpaid.payrollAdjustment).toBeTruthy();
    expect(revUnpaid.payrollAdjustment.adjustmentType).toBe("DEDUCTION");
    expect(revUnpaid.payrollAdjustment.amount).toBeGreaterThan(0);
    expect(revUnpaid.attendanceSyncedDays).toBe(3);

    const onLeaveRows = await prisma.attendance.findMany({
      where: { worker_id: cleanup.workerId, attendance_status: "ON_LEAVE" },
    });
    expect(onLeaveRows.length).toBe(3);

    // 2. Submit & Approve ANNUAL leave -> creates PayrollAdjustment(LEAVE_SALARY)
    const annualRes = await fetch(`${baseUrl}/hr/leaves`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: cleanup.workerId,
        leaveType: "ANNUAL",
        startDate: "2026-10-12",
        endDate: "2026-10-13",
        reason: "Annual vacation",
      }),
    });
    expect(annualRes.status).toBe(201);
    const annualLeave = await annualRes.json();
    cleanup.annualLeaveId = annualLeave.id;

    const revAnnualRes = await fetch(`${baseUrl}/hr/leaves/${annualLeave.id}/review`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED", encashLeaveSalary: true }),
    });
    expect(revAnnualRes.status).toBe(200);
    const revAnnual = await revAnnualRes.json();
    expect(revAnnual.payrollAdjustment).toBeTruthy();
    expect(revAnnual.payrollAdjustment.adjustmentType).toBe("LEAVE_SALARY");
    expect(revAnnual.attendanceSyncedDays).toBe(2);

    // 3. Issue Employee Loan -> Pause -> Resume -> Early Settle (GL + Bank sync)
    const loanRes = await fetch(`${baseUrl}/hr/loans`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        workerId: cleanup.workerId,
        loanType: "LOAN",
        principalAmount: 3000,
        monthlyInstallment: 500,
        reason: "Housing advance",
      }),
    });
    expect(loanRes.status).toBe(201);
    const loan = await loanRes.json();
    cleanup.loanId = loan.id;

    const pauseRes = await fetch(`${baseUrl}/hr/loans/${loan.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ action: "PAUSE" }),
    });
    expect(pauseRes.status).toBe(200);
    expect((await pauseRes.json()).status).toBe("PAUSED");

    const resumeRes = await fetch(`${baseUrl}/hr/loans/${loan.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ action: "RESUME" }),
    });
    expect(resumeRes.status).toBe(200);
    expect((await resumeRes.json()).status).toBe("ACTIVE");

    const bankPreSettle = await prisma.bankAccount.findUnique({ where: { id: cleanup.bankAccountId } });
    const settleRes = await fetch(`${baseUrl}/hr/loans/${loan.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ action: "SETTLE", bankAccountId: cleanup.bankAccountId }),
    });
    expect(settleRes.status).toBe(200);
    const settled = await settleRes.json();
    expect(settled.status).toBe("RECOVERED");
    expect(settled.remainingBalance).toBe(0);
    expect(settled.journalEntry).toBeTruthy();
    expect(settled.journalEntry.totalDebit).toBe(3000);

    const bankPostSettle = await prisma.bankAccount.findUnique({ where: { id: cleanup.bankAccountId } });
    expect(Number(bankPostSettle?.currentBalance)).toBeCloseTo(Number(bankPreSettle?.currentBalance) + 3000, 2);

    // 4. GOSI CSV Export (200 for Admin with UTF-8 BOM CSV, 403 for Viewer)
    const csvOk = await fetch(`${baseUrl}/hr/gosi-report/csv`, {
      headers: { Authorization: adminAuth },
    });
    expect(csvOk.status).toBe(200);
    const csvText = await csvOk.text();
    expect(csvText).toContain("Worker Code,Full Name");
    expect(csvText).toContain(`WRK-${suffix}`);

    const csvForbidden = await fetch(`${baseUrl}/hr/gosi-report/csv`, {
      headers: { Authorization: viewerAuth },
    });
    expect(csvForbidden.status).toBe(403);

    // 5. Payroll Pre-Run Readiness Endpoint
    const readyRes = await fetch(`${baseUrl}/payroll/readiness`, {
      headers: { Authorization: adminAuth },
    });
    expect(readyRes.status).toBe(200);
    const readiness = await readyRes.json();
    expect(typeof readiness.approvedTimesheetsPending).toBe("number");
    expect(typeof readiness.pendingLeaveRequests).toBe("number");
    expect(typeof readiness.pendingAdjustmentsCount).toBe("number");
    expect(typeof readiness.activeWorkersMissingIban).toBe("number");
    expect(typeof readiness.readyForRun).toBe("boolean");
    expect(readiness.pendingAdjustmentsCount).toBeGreaterThanOrEqual(2);
  });
});
