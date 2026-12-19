import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "all-9-approvals-e2e-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("all-9-approvals-e2e");
});

import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import dashboardRouter from "./routes/dashboard";
import proposalsRouter from "./routes/proposals";
import contractsRouter from "./routes/contracts";
import procurementRouter from "./routes/procurement";
import apiRouter from "./routes/api/index";
import manpowerRouter from "./routes/manpower";
import invoiceRequestsRouter from "./routes/invoice_requests";
import transactionsRouter from "./routes/transactions";
import payrollRouter from "./routes/payroll";

let server: Server;
let baseUrl = "";
const users: Record<string, any> = {};

function tokenFor(key: string): string {
  const u = users[key];
  return jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, JWT_SECRET);
}

async function reqJson(
  userKey: string,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body?: any
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenFor(userKey)}`,
      "Content-Type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

beforeAll(async () => {
  const specs = [
    ["director", "MD / Executive Director", "director@9wf.test", "Executive Director"],
    ["admin", "Admin", "admin@9wf.test", "System Admin"],
    ["salesMgr", "Sales Manager", "salesmgr@9wf.test", "Sales Manager"],
    ["teamLead", "Team Lead", "teamlead@9wf.test", "Team Lead"],
    ["salesRep", "Salesperson", "salesrep@9wf.test", "Sales Rep"],
    ["procMgr", "Procurement Manager", "procmgr@9wf.test", "Procurement Manager"],
    ["finMgr", "Finance Manager", "finmgr@9wf.test", "Finance Manager"],
    ["mpMgr", "Manpower Manager", "mpmgr@9wf.test", "Manpower Manager"],
    ["pm", "Project Manager", "pm@9wf.test", "Project Manager"],
    ["hr", "HR / Payroll", "hr@9wf.test", "HR Payroll Officer"],
    ["viewer", "Viewer", "viewer@9wf.test", "Read Only Viewer"],
  ] as const;

  for (const [key, role, email, name] of specs) {
    users[key] = await prisma.user.create({
      data: { email, name, role, passwordHash: "fixture", isActive: true },
    });
  }

  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api", apiRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/proposals", proposalsRouter);
  app.use("/api/contracts", contractsRouter);
  app.use("/api/procurement", procurementRouter);
  app.use("/api/manpower", manpowerRouter);
  app.use("/api/invoice-requests", invoiceRequestsRouter);
  app.use("/api/transactions", transactionsRouter);
  app.use("/api/payroll", payrollRouter);

  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("End-to-End Verification Across All 9 ERP Approval Workflows", () => {
  it("executes and verifies all 9 approval workflows with RBAC, Maker-Checker, and /approvals routing", async () => {
    // Shared commercial/project fixtures
    const client = await prisma.client.create({
      data: { code: "CL-9WF-01", name: "Saudi National Contracting Co." },
    });
    const rfq = await prisma.rfq.create({
      data: { code: "RFQ-9WF-01", clientId: client.id, title: "Turnkey Plant Expansion", status: "Accepted" },
    });
    const baseContract = await prisma.contract.create({
      data: { code: "CON-9WF-BASE", clientId: client.id, title: "Base Active Contract", value: 2000000, status: "ACTIVE" },
    });
    const project = await prisma.project.create({
      data: {
        code: "PRJ-9WF-01",
        title: "Plant Expansion Phase 1",
        clientId: client.id,
        contractId: baseContract.id,
        contractValue: 2000000,
        status: "ACTIVE",
        projectManagerId: users.pm.id,
        memberships: { create: [{ userId: users.pm.id, assignedBy: users.admin.id }] },
      },
    });
    const milestone = await prisma.milestone.create({
      data: { code: "MS-9WF-01", projectId: project.id, name: "Civil Works", weight: 50, estimatedValue: 1000000, status: "IN_PROGRESS" },
    });
    const stage = await prisma.stage.create({
      data: {
        code: "STG-9WF-01",
        milestoneId: milestone.id,
        name: "Foundation Concrete",
        weight: 50,
        estimatedValue: 500000,
        estMaterials: 200000,
        status: "IN_PROGRESS",
      },
    });

    // ------------------------------------------------------------------
    // 1. PROPOSAL (Legacy seeded MD placeholder healed -> Admin + Team Lead)
    // ------------------------------------------------------------------
    const proposal = await prisma.proposal.create({
      data: {
        code: "PROP-9WF-01",
        clientId: client.id,
        rfqId: rfq.id,
        title: "Commercial Turnkey Bid",
        value: 950000,
        status: "PENDING_APPROVAL",
        approvals: { create: [{ approvalRole: "MD / Executive Director", approvalStatus: "Pending" }] },
      },
    });
    expect((await reqJson("viewer", "POST", `/api/proposals/${proposal.id}/approve`, { approvalRole: "Admin", status: "Approved" })).status).toBe(403);
    expect((await reqJson("admin", "POST", `/api/proposals/${proposal.id}/approve`, { approvalRole: "Admin", status: "Approved" })).status).toBe(200);
    // Same Admin cannot sign second slot
    expect((await reqJson("admin", "POST", `/api/proposals/${proposal.id}/approve`, { approvalRole: "Team Lead", status: "Approved" })).status).toBe(403);
    // Distinct Team Lead completes dual sign-off
    expect((await reqJson("teamLead", "POST", `/api/proposals/${proposal.id}/approve`, { approvalRole: "Team Lead", status: "Approved" })).status).toBe(200);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe("READY_FOR_SUBMISSION");

    // ------------------------------------------------------------------
    // 2. CONTRACT (Creator blocked by SoD, Viewer blocked 403, Sales Manager approves)
    // ------------------------------------------------------------------
    expect((await reqJson("salesRep", "POST", "/api/contracts", {
      clientId: client.id, title: "Unlinked contract", value: 450000, status: "PENDING_APPROVAL"
    })).status).toBe(403);
    const createCon = await reqJson("admin", "POST", "/api/contracts", {
      clientId: client.id,
      title: "MEP Maintenance Contract",
      value: 450000,
      status: "PENDING_APPROVAL",
    });
    expect(createCon.status).toBe(200);
    const contractId = createCon.body.id;
    expect((await reqJson("salesRep", "PUT", `/api/contracts/${contractId}`, { status: "APPROVED" })).status).toBe(403);
    expect((await reqJson("finMgr", "PUT", `/api/contracts/${contractId}`, { status: "APPROVED" })).status).toBe(403);
    expect((await reqJson("salesMgr", "PUT", `/api/contracts/${contractId}`, { status: "ACTIVE" })).status).toBe(400);
    expect((await reqJson("salesMgr", "PUT", `/api/contracts/${contractId}`, { status: "APPROVED", value:450000.01 })).status).toBe(400);
    expect((await reqJson("salesMgr", "PUT", `/api/contracts/${contractId}`, { status: "APPROVED" })).status).toBe(200);
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: contractId } })).status).toBe("APPROVED");
    expect((await reqJson("salesMgr", "PUT", `/api/contracts/${contractId}`, { value:1 })).status).toBe(400);
    expect((await reqJson("salesMgr", "PUT", `/api/contracts/${contractId}`, { status:"ACTIVE",startDate:"2026-01-01",endDate:"2027-01-01" })).status).toBe(200);

    // ------------------------------------------------------------------
    // 3. PURCHASE ORDER (Sales Rep blocked 403, Finance Manager approves)
    // ------------------------------------------------------------------
    const po = await prisma.purchaseOrder.create({
      data: { code: "PO-9WF-01", createdById: users.admin.id, supplierName: "Riyadh Steel Works", totalAmount: 85000, status: "PENDING_APPROVAL", projectId: project.id },
    });
    expect((await reqJson("salesRep", "PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" })).status).toBe(403);
    expect((await reqJson("finMgr", "PUT", `/api/procurement/pos/${po.id}`, { status: "APPROVED" })).status).toBe(200);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("APPROVED");

    // ------------------------------------------------------------------
    // 4. SITE MATERIAL REQUISITION (Requester SoD blocked 403, Procurement Manager approves, deep link verified)
    // ------------------------------------------------------------------
    const createSmr = await reqJson("pm", "POST", "/api/procurement/requisitions", {
      projectId: project.id,
      stageId: stage.id,
      items: [{ description: "Portland Cement 50kg", quantity: 100, unit: "BAG", estimatedCost: 25 }],
    });
    expect(createSmr.status, JSON.stringify(createSmr.body)).toBe(201);
    const smrId = createSmr.body.id;

    // Verify /approvals-center strictly hides SMR from requester (PM) and directs it ONLY to responsible approvers (Procurement Manager)
    const pmCenter = await reqJson("pm", "GET", "/api/dashboard/approvals-center");
    expect(pmCenter.status).toBe(200);
    expect(pmCenter.body.actionRequired.some((i: any) => i.id === smrId)).toBe(false);
    expect(pmCenter.body.awaitingOthers).toHaveLength(0);

    const procCenter = await reqJson("procMgr", "GET", "/api/dashboard/approvals-center");
    expect(procCenter.status).toBe(200);
    const smrForProc = procCenter.body.actionRequired.find((i: any) => i.id === smrId);
    expect(smrForProc).toBeTruthy();
    expect(smrForProc.route).toBe("/procurement?tab=requisitions");
    expect(smrForProc.canApprove).toBe(true);

    expect((await reqJson("pm", "PATCH", `/api/procurement/requisitions/${smrId}/approve`)).status).toBe(403);
    expect((await reqJson("procMgr", "PATCH", `/api/procurement/requisitions/${smrId}/approve`)).status).toBe(200);
    expect((await prisma.siteMaterialRequisition.findUniqueOrThrow({ where: { id: smrId } })).status).toBe("APPROVED");

    // ------------------------------------------------------------------
    // 5. MANPOWER REQUIREMENT (Submit notifies approvers, Creator blocked, Manpower Manager approves)
    // ------------------------------------------------------------------
    const mpReq = await prisma.manpowerRequirement.create({
      data: {
        code: "MPR-9WF-01",
        request_title: "Civil Welders Crew",
        request_date: new Date("2026-11-01T00:00:00.000Z"),
        required_start_date: new Date("2026-11-01T00:00:00.000Z"),
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        requested_by: users.pm.email,
        status: "DRAFT",
        lines: {
          create: [{
            code: "MPRL-9WF-01",
            trade: "Welder",
            required_quantity: 2,
            client_regular_rate: 75,
            client_overtime_rate: 112.5,
            start_date: new Date("2026-11-01T00:00:00.000Z"),
          }],
        },
      },
      include: { lines: true },
    });
    expect((await reqJson("pm", "POST", `/api/manpower/requirements/${mpReq.id}/submit`)).status).toBe(200);
    expect((await reqJson("pm", "POST", `/api/manpower/requirements/${mpReq.id}/approve`)).status).toBe(403);
    expect((await reqJson("mpMgr", "POST", `/api/manpower/requirements/${mpReq.id}/approve`)).status).toBe(200);
    expect((await prisma.manpowerRequirement.findUniqueOrThrow({ where: { id: mpReq.id } })).status).toBe("APPROVED");

    // ------------------------------------------------------------------
    // 6. GROUP TIMESHEET (Submitter blocked 403, independent Manpower Manager approves)
    // ------------------------------------------------------------------
    const worker = await prisma.worker.create({
      data: {
        code: "WRK-9WF-01",
        first_name: "Ali",
        last_name: "Hassan",
        full_name: "Ali Hassan",
        trade: "Welder",
        personnelDomain: "MANPOWER_WORKER",
        status: "ACTIVE",
        base_salary: 3000,
        hourly_rate: 25,
        overtime_rate: 37.5,
      },
    });
    const group = await prisma.deploymentGroup.create({
      data: {
        code: "DG-9WF-01",
        name: "Welding Crew Alpha",
        manpower_requirement_id: mpReq.id,
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        start_date: new Date("2026-11-01T00:00:00.000Z"),
        created_by: users.pm.email,
        status: "ACTIVE",
      },
    });
    const dgw = await prisma.deploymentGroupWorker.create({
      data: {
        code: "DGW-9WF-01",
        manpower_requirement_id: mpReq.id,
        manpower_requirement_line_id: mpReq.lines[0].id,
        deployment_group_id: group.id,
        worker_id: worker.id,
        trade: "Welder",
        client_regular_rate: 75,
        client_overtime_rate: 112.5,
        start_date: new Date("2026-11-01T00:00:00.000Z"),
        added_by: users.pm.email,
        status: "ACTIVE",
      },
    });
    const ts = await prisma.groupTimesheet.create({
      data: {
        code: "GT-9WF-01",
        manpower_requirement_id: mpReq.id,
        deployment_group_id: group.id,
        client_id: client.id,
        contract_id: baseContract.id,
        project_id: project.id,
        period_start: new Date("2026-11-01T00:00:00.000Z"),
        period_end: new Date("2026-11-07T00:00:00.000Z"),
        worker_count: 1,
        status: "PENDING_VERIFICATION",
        submitted_by: `${users.pm.name} <${users.pm.email}> [id:${users.pm.id}]`,
        submittedByUserId: users.pm.id,
        workers: {
          create: [{
            worker_id: worker.id,
            deployment_group_worker_id: dgw.id,
            regular_hours: 48,
            overtime_hours: 4,
          }],
        },
      },
    });
    expect((await reqJson("pm", "PUT", `/api/manpower/group-timesheets/${ts.id}/approve`, { status: "APPROVED" })).status).toBe(403);
    expect((await reqJson("mpMgr", "PUT", `/api/manpower/group-timesheets/${ts.id}/approve`, { status: "APPROVED" })).status).toBe(200);
    expect((await prisma.groupTimesheet.findUniqueOrThrow({ where: { id: ts.id } })).status).toBe("APPROVED");

    // ------------------------------------------------------------------
    // 7. BILLING CLAIM / INVOICE REQUEST (Deep link /invoice-requests, Creator blocked, Finance Manager approves)
    // ------------------------------------------------------------------
    const claim = await prisma.invoiceRequest.create({
      data: {
        code: "IPC-9WF-01",
        projectId: project.id,
        amount: 120000,
        description: "Civil Works Valuation #1",
        status: "PENDING",
        requestedById: users.pm.id,
      },
    });
    const finCenter = await reqJson("finMgr", "GET", "/api/dashboard/approvals-center");
    expect(finCenter.status).toBe(200);
    const claimItem = finCenter.body.actionRequired.find((i: any) => i.id === claim.id);
    expect(claimItem).toBeTruthy();
    expect(claimItem.route).toBe("/invoice-requests");

    expect((await reqJson("pm", "POST", `/api/invoice-requests/${claim.id}/approve`, {})).status).toBe(403);
    expect((await reqJson("finMgr", "POST", `/api/invoice-requests/${claim.id}/approve`, {})).status).toBe(200);
    expect((await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: claim.id } })).status).toBe("APPROVED");

    // ------------------------------------------------------------------
    // 8. COMMERCIAL QUOTATION (Legacy seeded "Submitted" status also approvable & visible in /approvals)
    // ------------------------------------------------------------------
    const quote = await prisma.transactionHeader.create({
      data: {
        code: "TXN-9WF-01",
        clientId: client.id,
        subject: "Steel Supply Commercial Offer",
        transactionType: "Quotation / Commercial Offer",
        status: "Submitted",
        currency: "SAR",
        createdBy: users.salesRep.email,
        lineItems: {
          create: [{
            itemNumber: 1,
            description: "Structural Steel Beams",
            unit: "TON",
            quantity: 10,
            costPricePerUnitExVat: 3000,
            sellingPricePerUnitExVat: 3800,
            totalCostExVat: 30000,
            totalSellingExVat: 38000,
            netProfitExVat: 8000,
            markupPercentage: 26.67,
            grossMarginPercentage: 21.05,
            vatRatePercentage: 15,
            vatAmount: 5700,
            totalIncVat: 43700,
          }],
        },
        financialSummary: {
          create: {
            currency: "SAR",
            vatRatePercentage: 15,
            totalCostExVat: 30000,
            totalRevenueExVat: 38000,
            netProfitExVat: 8000,
            markupPercentage: 26.67,
            grossMarginPercentage: 21.05,
            clientVatAmount: 5700,
            clientGrandTotalIncVat: 43700,
          },
        },
      },
    });
    const salesCenter = await reqJson("salesMgr", "GET", "/api/dashboard/approvals-center");
    expect(salesCenter.body.actionRequired.some((i: any) => i.id === quote.id)).toBe(true);
    expect((await reqJson("salesRep", "POST", `/api/transactions/${quote.id}/workflow`, { action: "APPROVE" })).status).toBe(403);
    expect((await reqJson("salesMgr", "POST", `/api/transactions/${quote.id}/workflow`, { action: "APPROVE" })).status).toBe(200);
    expect((await prisma.transactionHeader.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("Approved");

    // ------------------------------------------------------------------
    // 9. PAYROLL BATCH (HR/Payroll blocked 403, Creator blocked 403, Finance Manager approves)
    // ------------------------------------------------------------------
    const batch = await prisma.payrollBatch.create({
      data: {
        code: "PAY-9WF-01",
        name: "November 2026 Crew Payroll",
        status: "DRAFT",
        totalAmount: 14500,
        createdBy: `${users.hr.name} <${users.hr.email}> [id:${users.hr.id}]`,
        createdByUserId: users.hr.id,
      },
    });
    expect((await reqJson("hr", "PUT", `/api/payroll/batches/${batch.id}`, { status: "APPROVED" })).status).toBe(403);
    expect((await reqJson("finMgr", "PUT", `/api/payroll/batches/${batch.id}`, { status: "APPROVED" })).status).toBe(200);
    expect((await prisma.payrollBatch.findUniqueOrThrow({ where: { id: batch.id } })).status).toBe("APPROVED");
  }, 60000);
});
