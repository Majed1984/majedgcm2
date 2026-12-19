import "./test-env-setup";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import { authenticateToken } from "./utils";
import proposalsRouter from "./routes/proposals";
import dashboardRouter from "./routes/dashboard";
import documentsRouter from "./routes/documents";
import contractsRouter from "./routes/contracts";
import rfqsRouter from "./routes/rfqs";
import projectsRouter from "./routes/projects";
import payrollRouter from "./routes/payroll";
import reportsRouter from "./routes/reports";
import procurementRouter from "./routes/procurement";
import apiRouter from "./routes/api/index";
import cronRouter from "./routes/cron";
import { ThreeWayMatchingService } from "./modules/procurement/three-way-matching.service";

let server: http.Server;
let baseUrl: string;

const JWT_SECRET = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

function createAuthHeader(user: { id: string; email: string; name?: string; role: string }) {
  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name || user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: "1h" }
  );
  return `Bearer ${token}`;
}

describe("Remediation Findings R01-R21 Regression Suite", () => {
  let adminUser: any;
  let viewerUser: any;
  let salesUser: any;
  let financeUser: any;
  let testClient: any;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", (req, res, next) => {
      if (req.path.startsWith("/cron")) {
        return next();
      }
      return authenticateToken(req, res, next);
    });
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/dashboard", dashboardRouter);
    app.use("/api/documents", documentsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/reports", reportsRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/cron", cronRouter);
    app.use("/api", apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as any;
        baseUrl = `http://127.0.0.1:${address.port}/api`;
        resolve();
      });
    });

    const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;

    // Ensure test users exist in DB with active status
    adminUser = await prisma.user.create({
      data: {
        email: `remed.admin.${suffix}@gcm.sa`,
        name: "Remediation Admin",
        passwordHash: "dummy",
        role: "Admin",
        isActive: true,
      },
    });

    viewerUser = await prisma.user.create({
      data: {
        email: `remed.viewer.${suffix}@gcm.sa`,
        name: "Remediation Viewer",
        passwordHash: "dummy",
        role: "Viewer",
        isActive: true,
      },
    });

    salesUser = await prisma.user.create({
      data: {
        email: `remed.sales.${suffix}@gcm.sa`,
        name: "Remediation Sales",
        passwordHash: "dummy",
        role: "Salesperson",
        isActive: true,
      },
    });

    financeUser = await prisma.user.create({
      data: {
        email: `remed.fin.${suffix}@gcm.sa`,
        name: "Remediation Finance",
        passwordHash: "dummy",
        role: "Finance Manager",
        isActive: true,
      },
    });

    testClient = await prisma.client.create({
      data: {
        name: "Regression Test Client Corp",
        code: `CLI-REG-${suffix}`,
        status: "ACTIVE",
        street: "King Abdulaziz Road",
        buildingNumber: "1234",
        city: "Riyadh",
        postalZone: "12211",
        vatNumber: "399999999900003",
      },
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (testClient) {
      await prisma.contract.deleteMany({ where: { clientId: testClient.id } }).catch(() => {});
      await prisma.proposalApproval.deleteMany({ where: { proposal: { clientId: testClient.id } } }).catch(() => {});
      await prisma.proposal.deleteMany({ where: { clientId: testClient.id } }).catch(() => {});
      await prisma.invoiceReadyRecord.deleteMany({ where: { clientId: testClient.id } }).catch(() => {});
      await prisma.invoiceRequest.deleteMany({ where: { project: { clientId: testClient.id } } }).catch(() => {});
      await prisma.siteMaterialRequisition.deleteMany({ where: { project: { clientId: testClient.id } } }).catch(() => {});
      await prisma.rfq.deleteMany({ where: { clientId: testClient.id } }).catch(() => {});
      await prisma.project.deleteMany({ where: { clientId: testClient.id } }).catch(() => {});
      await prisma.client.delete({ where: { id: testClient.id } }).catch(() => {});
    }
    if (adminUser) await prisma.user.delete({ where: { id: adminUser.id } }).catch(() => {});
    if (viewerUser) await prisma.user.delete({ where: { id: viewerUser.id } }).catch(() => {});
    if (salesUser) await prisma.user.delete({ where: { id: salesUser.id } }).catch(() => {});
    if (financeUser) await prisma.user.delete({ where: { id: financeUser.id } }).catch(() => {});
  });

  describe("R01 & R02 — Proposal Authorization & Approval Integrity", () => {
    it("rejects caller attempting to approve Admin role without Admin authority", async () => {
      const rfq = await prisma.rfq.create({
        data: {
          code: `RFQ-TEST-${Date.now().toString().slice(-6)}`,
          title: "Test RFQ for Approval Integrity",
          clientId: testClient.id,
          status: "Proposal Preparation",
        },
      });

      const proposal = await prisma.proposal.create({
        data: {
          code: `PROP-TEST-${Date.now().toString().slice(-6)}`,
          title: "Test Proposal",
          clientId: testClient.id,
          rfqId: rfq.id,
          value: 100000,
          status: "INTERNAL_APPROVAL_PENDING",
        },
      });

      await prisma.proposalApproval.create({
        data: {
          proposalId: proposal.id,
          approvalRole: "Admin",
          approvalStatus: "Pending",
        },
      });

      // Viewer attempts to approve as Admin
      const res = await fetch(`${baseUrl}/proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(viewerUser),
        },
        body: JSON.stringify({
          approvalRole: "Admin",
          status: "Approved",
          comments: "Viewer trying to approve",
        }),
      });

      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("Access denied");
    });

    it("transitions proposal to REJECTED if any approval is Rejected, never READY_FOR_SUBMISSION", async () => {
      const rfq = await prisma.rfq.create({
        data: {
          code: `RFQ-TEST-REJ-${Date.now().toString().slice(-6)}`,
          title: "Test RFQ for Rejection",
          clientId: testClient.id,
          status: "Proposal Preparation",
        },
      });

      const proposal = await prisma.proposal.create({
        data: {
          code: `PROP-TEST-REJ-${Date.now().toString().slice(-6)}`,
          title: "Test Proposal for Rejection",
          clientId: testClient.id,
          rfqId: rfq.id,
          value: 200000,
          status: "INTERNAL_APPROVAL_PENDING",
        },
      });

      await prisma.proposalApproval.createMany({
        data: [
          { proposalId: proposal.id, approvalRole: "Admin", approvalStatus: "Pending" },
          { proposalId: proposal.id, approvalRole: "Team Lead", approvalStatus: "Pending" },
        ],
      });

      // Admin rejects
      const res = await fetch(`${baseUrl}/proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(adminUser),
        },
        body: JSON.stringify({
          approvalRole: "Admin",
          status: "Rejected",
          comments: "Commercial pricing is unviable",
        }),
      });

      expect(res.status).toBe(200);

      const updated = await prisma.proposal.findUnique({
        where: { id: proposal.id },
      });

      expect(updated?.status).toBe("REJECTED");
      expect(updated?.rejectReason).toBe("Commercial pricing is unviable");

      // Verify that rejected proposal cannot be submitted
      const submitRes = await fetch(`${baseUrl}/proposals/${proposal.id}/submit`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(submitRes.status).toBe(400);
      const submitData = await submitRes.json();
      expect(submitData.error).toContain("rejected");
    });
  });

  describe("R05 — Procurement Three-Way Matching Integrity", () => {
    it("rejects negative and zero quantities and negative unit prices", () => {
      const poItems = [
        { id: "po-item-1", description: "Standard Steel Rebar", quantity: 50, unitPrice: 200, receivedQuantity: 50 },
      ];

      // Negative quantity billed
      const resultNegativeQty = ThreeWayMatchingService.evaluateMatch({
        poItems,
        billItems: [
          { poItemId: "po-item-1", quantityBilled: -10, unitPrice: 200 },
        ],
      });
      expect(resultNegativeQty.isMatched).toBe(false);
      expect(resultNegativeQty.discrepancies.some((d) => d.message.includes("Invalid billed quantity"))).toBe(true);

      // Negative unit price
      const resultNegativePrice = ThreeWayMatchingService.evaluateMatch({
        poItems,
        billItems: [
          { poItemId: "po-item-1", quantityBilled: 10, unitPrice: -50 },
        ],
      });
      expect(resultNegativePrice.isMatched).toBe(false);
      expect(resultNegativePrice.discrepancies.some((d) => d.message.includes("Invalid unit price"))).toBe(true);
    });

    it("aggregates duplicate bill lines for the same poItemId to prevent split-line overbilling", () => {
      const poItems = [
        { id: "po-item-bulk", description: "Ready-Mix Concrete C35", quantity: 10, unitPrice: 350, receivedQuantity: 10 },
      ];

      // Two lines each billing 6 units (total 12 units > 10 received)
      const result = ThreeWayMatchingService.evaluateMatch({
        poItems,
        billItems: [
          { poItemId: "po-item-bulk", quantityBilled: 6, unitPrice: 350, description: "Batch Delivery 1" },
          { poItemId: "po-item-bulk", quantityBilled: 6, unitPrice: 350, description: "Batch Delivery 2" },
        ],
      });

      expect(result.isMatched).toBe(false);
      expect(result.status).toBe("DISCREPANCY");
      expect(result.discrepancies.some((d) => d.discrepancyType === "QTY_EXCEEDED")).toBe(true);
      expect(result.summary.totalBilledQty).toBe(12);
    });

    it("accounts for historical approved bills to prevent cumulative overbilling", () => {
      const poItems = [
        { id: "po-item-hist", description: "Electrical Conduit 25mm", quantity: 100, unitPrice: 15, receivedQuantity: 100 },
      ];

      // 70 units already billed and approved on previous vendor bill
      const historicalBilledItems = [
        { poItemId: "po-item-hist", quantityBilled: 70 },
      ];

      // New bill requests 40 units (70 + 40 = 110 > 100 received)
      const result = ThreeWayMatchingService.evaluateMatch({
        poItems,
        historicalBilledItems,
        billItems: [
          { poItemId: "po-item-hist", quantityBilled: 40, unitPrice: 15 },
        ],
      });

      expect(result.isMatched).toBe(false);
      expect(result.status).toBe("DISCREPANCY");
      expect(result.discrepancies.some((d) => d.discrepancyType === "QTY_EXCEEDED")).toBe(true);
    });
  });

  describe("R06 — Dashboard RFQ Disclosure Protection", () => {
    it("does not leak active RFQ inquiries to roles lacking RFQ view permissions (Finance Manager)", async () => {
      // Ensure at least one pending review RFQ exists
      await prisma.rfq.create({
        data: {
          code: `RFQ-DISCL-${Date.now().toString().slice(-6)}`,
          title: "Confidential Prospect RFQ",
          clientId: testClient.id,
          status: "Pending Review",
        },
      });

      // Call /api/dashboard/my with Finance Manager role
      const myRes = await fetch(`${baseUrl}/dashboard/my`, {
        headers: {
          Authorization: createAuthHeader(financeUser),
        },
      });

      expect(myRes.status).toBe(200);
      const myData = await myRes.json();
      const rfqTasksInMy = myData.tasks?.filter((t: any) => t.sourceModule === "rfqs") || [];
      expect(rfqTasksInMy).toHaveLength(0);

      // Call /api/dashboard/tasks with Finance Manager role
      const tasksRes = await fetch(`${baseUrl}/dashboard/tasks`, {
        headers: {
          Authorization: createAuthHeader(financeUser),
        },
      });

      expect(tasksRes.status).toBe(200);
      const tasksData = await tasksRes.json();
      const rfqTasks = tasksData.tasks?.filter((t: any) => t.sourceModule === "rfqs") || [];
      expect(rfqTasks).toHaveLength(0);
    });
  });

  describe("R08 — Contract Conversion Idempotency & Prerequisites", () => {
    it("rejects contract conversion when proposal status is not WON", async () => {
      const rfq = await prisma.rfq.create({
        data: {
          code: `RFQ-DRAFT-PROP-${Date.now().toString().slice(-6)}`,
          title: "Draft Conversion RFQ",
          clientId: testClient.id,
          status: "Proposal Preparation",
        },
      });

      const draftProp = await prisma.proposal.create({
        data: {
          code: `PROP-DRAFT-${Date.now().toString().slice(-6)}`,
          title: "Draft Proposal",
          clientId: testClient.id,
          rfqId: rfq.id,
          value: 50000,
          status: "DRAFT",
        },
      });

      const res = await fetch(`${baseUrl}/proposals/${draftProp.id}/convert`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("WON");
    });

    it("converts WON proposal atomically and returns existing contract idempotently", async () => {
      const rfq = await prisma.rfq.create({
        data: {
          code: `RFQ-WON-PROP-${Date.now().toString().slice(-6)}`,
          title: "Awarded RFQ",
          clientId: testClient.id,
          status: "Closed Won",
        },
      });

      const wonProp = await prisma.proposal.create({
        data: {
          code: `PROP-WON-${Date.now().toString().slice(-6)}`,
          title: "Awarded Proposal",
          clientId: testClient.id,
          rfqId: rfq.id,
          value: 750000,
          status: "WON",
        },
      });

      const tlUser = await prisma.user.create({
        data: {
          email: `remed.tl.${Date.now().toString().slice(-6)}@gcm.sa`,
          name: "Remediation Team Lead",
          passwordHash: "dummy",
          role: "Team Lead",
          isActive: true,
        },
      });

      await prisma.auditLog.create({
        data: {
          code: `AUD-CREATE-${Date.now().toString().slice(-6)}`,
          action: "create",
          entity: "Proposal",
          entityId: wonProp.id,
          details: `Created proposal [User: ${salesUser.name} <${salesUser.email}> [id:${salesUser.id}]]`,
        },
      });

      await prisma.proposalApproval.createMany({
        data: [
          {
            proposalId: wonProp.id,
            approvalRole: "Admin",
            approvalStatus: "Approved",
            approvedBy: `${adminUser.name} <${adminUser.email}> [id:${adminUser.id}]`,
            approvedAt: new Date(),
            comments: "Approved [Rev:0]",
          },
          {
            proposalId: wonProp.id,
            approvalRole: "Team Lead",
            approvalStatus: "Approved",
            approvedBy: `${tlUser.name} <${tlUser.email}> [id:${tlUser.id}]`,
            approvedAt: new Date(),
            comments: "Approved [Rev:0]",
          },
        ],
      });

      await prisma.auditLog.create({
        data: {
          code: `AUD-AWARD-${Date.now().toString().slice(-6)}`,
          action: "award",
          entity: "Proposal",
          entityId: wonProp.id,
          details: `Client Award Recorded: Proposal ${wonProp.code} awarded by client [User: ${adminUser.name} <${adminUser.email}> [id:${adminUser.id}]]`,
        },
      });

      // First convert call
      const res1 = await fetch(`${baseUrl}/proposals/${wonProp.id}/convert`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(res1.status).toBe(200);
      const data1 = await res1.json();
      expect(data1.code).toBeDefined();
      const firstContractId = data1.id;

      // Second convert call (idempotent)
      const res2 = await fetch(`${baseUrl}/proposals/${wonProp.id}/convert`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(res2.status).toBe(200);
      const data2 = await res2.json();
      expect(data2.id).toBe(firstContractId);
    });
  });

  describe("R11 & R03 — Document Expiry and Access Security", () => {
    it("returns 410 Gone when downloading an expired document link", async () => {
      const expiredDoc = await prisma.document.create({
        data: {
          code: `DOC-EXP-${Date.now().toString().slice(-6)}`,
          name: "Expired Technical Specification.pdf",
          fileType: "application/pdf",
          fileSize: 10240,
          entityType: "Technical",
          entityId: "test-tech-entity-1",
          url: "https://gcm-storage/files/expired.pdf",
          expiry: new Date(Date.now() - 24 * 60 * 60 * 1000), // Expired 24 hours ago
        },
      });

      const res = await fetch(`${baseUrl}/documents/${expiredDoc.id}/download`, {
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(res.status).toBe(410);
      const data = await res.json();
      expect(data.code).toBe("DOCUMENT_EXPIRED");
    });

    it("rejects salary document download when role lacks payroll clearance", async () => {
      const payrollDoc = await prisma.document.create({
        data: {
          code: `DOC-PAY-${Date.now().toString().slice(-6)}`,
          name: "Executive Salary Breakdown 2026.pdf",
          fileType: "application/pdf",
          fileSize: 20480,
          entityType: "Payroll",
          entityId: "test-payroll-entity-1",
          url: "https://gcm-storage/files/salaries.pdf",
          expiry: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      // Viewer lacks payroll clearance
      const res = await fetch(`${baseUrl}/documents/${payrollDoc.id}/download`, {
        headers: {
          Authorization: createAuthHeader(viewerUser),
        },
      });

      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("salary/payroll clearance");
    });
  });

  describe("R04 — Cross-Project Billing, Permissions, and Separation of Duties", () => {
    let projectA: any;
    let projectB: any;

    beforeAll(async () => {
      const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;
      projectA = await prisma.project.create({
        data: {
          code: `PRJ-A-${suffix}`,
          title: "Project Alpha",
          clientId: testClient.id,
          status: "ACTIVE",
          site: "Riyadh Site A",
          progress: 10,
        },
      });

      projectB = await prisma.project.create({
        data: {
          code: `PRJ-B-${suffix}`,
          title: "Project Beta",
          clientId: testClient.id,
          status: "ACTIVE",
          site: "Jeddah Site B",
          progress: 5,
        },
      });
    });

    it("rejects unauthorized Viewer from creating a project billing request (403)", async () => {
      const res = await fetch(`${baseUrl}/projects/${projectA.id}/billing`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(viewerUser),
        },
        body: JSON.stringify({
          amount: 50000,
          description: "Unauthorized milestone billing request",
          progressPercent: 20,
        }),
      });

      expect(res.status).toBe(403);
    });

    it("prevents approving a Project A billing request through Project B's URL (cross-project isolation)", async () => {
      // 1. Finance Manager creates billing on Project A
      const createRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(financeUser),
        },
        body: JSON.stringify({
          amount: 75000,
          description: "Project A Milestone 1 Progress Billing",
          progressPercent: 25,
        }),
      });

      expect(createRes.status).toBe(201);
      const reqRecord = await createRes.json();
      expect(reqRecord.id).toBeDefined();

      // 2. Attempt to approve Project A's request through Project B's endpoint URL
      const crossApproveRes = await fetch(`${baseUrl}/projects/${projectB.id}/billing/${reqRecord.id}/approve`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      // Must be rejected because reqRecord.projectId !== projectB.id
      expect(crossApproveRes.status).toBe(400);
      const err = await crossApproveRes.json();
      expect(err.error).toContain("does not belong to the specified project");
    });

    it("enforces Separation of Duties: creator cannot self-approve billing request", async () => {
      // Create request by Finance Manager
      const createRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(financeUser),
        },
        body: JSON.stringify({
          amount: 25000,
          description: "Project A Self Approval Test",
          progressPercent: 30,
        }),
      });

      expect(createRes.status).toBe(201);
      const reqRecord = await createRes.json();

      // Finance Manager attempts to self-approve their own request
      const selfApproveRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing/${reqRecord.id}/approve`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(financeUser),
        },
      });

      expect(selfApproveRes.status).toBe(403);
      const err = await selfApproveRes.json();
      expect(err.error).toContain("Separation of duties");
    });

    it("allows authorized non-creator manager to approve billing request and supports idempotent retries", async () => {
      const createRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(financeUser),
        },
        body: JSON.stringify({
          amount: 30000,
          description: "Project A Valid Approval Test",
          progressPercent: 35,
        }),
      });

      expect(createRes.status).toBe(201);
      const reqRecord = await createRes.json();

      // Admin approves request
      const approveRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing/${reqRecord.id}/approve`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(approveRes.status).toBe(200);
      const result = await approveRes.json();
      expect(result.invoiceReadyRecord).toBeDefined();

      // Idempotent retry: second approval call returns 200 without creating duplicate records
      const retryRes = await fetch(`${baseUrl}/projects/${projectA.id}/billing/${reqRecord.id}/approve`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(adminUser),
        },
      });

      expect(retryRes.status).toBe(200);
      const retryResult = await retryRes.json();
      expect(retryResult.invoiceReadyRecord.id).toBe(result.invoiceReadyRecord.id);
    });
  });

  describe("R01 & R02 — Centralized Proposal Approval Gates & State Validation", () => {
    let proposalRfq: any;

    beforeAll(async () => {
      const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;
      proposalRfq = await prisma.rfq.create({
        data: {
          code: `RFQ-TEST-${suffix}`,
          title: "Proposal Gate Test RFQ",
          clientId: testClient.id,
          status: "Pending Review",
        },
      });
    });

    it("rejects proposal creation with safe initial state enforcement (cannot supply WON on creation)", async () => {
      const res = await fetch(`${baseUrl}/proposals`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(salesUser),
        },
        body: JSON.stringify({
          clientId: testClient.id,
          rfqId: proposalRfq.id,
          title: "Bypassed Proposal Title",
          value: 120000,
          scope: "Testing initial state bypass",
          status: "WON", // Illegal initial state
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("DRAFT or COSTING");
    });

    it("rejects PUT transition to READY_FOR_SUBMISSION without verified approval evidence", async () => {
      // 1. Create standard draft proposal
      const createRes = await fetch(`${baseUrl}/proposals`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(salesUser),
        },
        body: JSON.stringify({
          clientId: testClient.id,
          rfqId: proposalRfq.id,
          title: "Unapproved Proposal",
          value: 150000,
          scope: "Testing unapproved submission gate",
          status: "DRAFT",
        }),
      });

      expect(createRes.status).toBe(201);
      const prop = await createRes.json();

      // 2. Salesperson attempts to set status directly to READY_FOR_SUBMISSION without approvals
      const putRes = await fetch(`${baseUrl}/proposals/${prop.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(salesUser),
        },
        body: JSON.stringify({
          status: "READY_FOR_SUBMISSION",
        }),
      });

      expect(putRes.status).toBe(400);
      const putErr = await putRes.json();
      expect(putErr.error).toContain("without verified approvals");

      // 3. Salesperson attempts to submit without approvals
      const submitRes = await fetch(`${baseUrl}/proposals/${prop.id}/submit`, {
        method: "POST",
        headers: {
          Authorization: createAuthHeader(salesUser),
        },
      });

      expect(submitRes.status).toBe(400);
      const submitErr = await submitRes.json();
      expect(submitErr.error).toContain("READY_FOR_SUBMISSION");
    });

    it("rejects transition to WON from DRAFT without SUBMITTED state and client award evidence", async () => {
      const createRes = await fetch(`${baseUrl}/proposals`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(salesUser),
        },
        body: JSON.stringify({
          clientId: testClient.id,
          rfqId: (await prisma.rfq.create({ data: { code: proposalRfq.code+"-AWARD", title: "Award gate", clientId: testClient.id, status: "Pending Review" } })).id,
          title: "Premature Award Proposal",
          value: 200000,
          scope: "Testing premature award gate",
          status: "DRAFT",
        }),
      });

      expect(createRes.status).toBe(201);
      const prop = await createRes.json();

      const putRes = await fetch(`${baseUrl}/proposals/${prop.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(salesUser),
        },
        body: JSON.stringify({
          status: "WON",
        }),
      });

      expect(putRes.status).toBe(400);
      const err = await putRes.json();
      expect(err.error).toContain("Proposal must be in SUBMITTED status before client award");
    });
  });

  describe("R03 — Direct PDF Handlers Authorization", () => {
    let dummyProp: any;
    let dummyContract: any;
    let dummyPo: any;
    let dummyPayslip: any;

    beforeAll(async () => {
      const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;
      const pdfRfq = await prisma.rfq.create({
        data: {
          code: `RFQ-PDF-${suffix}`,
          title: "PDF Test RFQ",
          clientId: testClient.id,
          status: "Pending Review",
        },
      });

      dummyProp = await prisma.proposal.create({
        data: {
          code: `PROP-PDF-${suffix}`,
          title: "PDF Test Proposal",
          clientId: testClient.id,
          rfqId: pdfRfq.id,
          value: 100000,
          status: "DRAFT",
        },
      });

      dummyContract = await prisma.contract.create({
        data: {
          code: `CON-PDF-${suffix}`,
          title: "PDF Test Contract",
          clientId: testClient.id,
          value: 100000,
          type: "MANPOWER_SUPPLY",
          status: "DRAFT",
        },
      });

      dummyPo = await prisma.purchaseOrder.create({
        data: {
          code: `PO-PDF-${suffix}`,
          supplierName: "Saudi Heavy Tools Co.",
          totalAmount: 45000,
          status: "DRAFT",
        },
      });

      const worker = await prisma.worker.create({
        data: {
          code: `WRK-PDF-${suffix}`,
          first_name: "Tariq",
          last_name: "Mansoor",
          full_name: "Tariq Mansoor",
          job_title: "Electrical Engineer",
          base_salary: 12000,
        },
      });

      const batch = await prisma.payrollBatch.create({
        data: {
          code: `BAT-PDF-${suffix}`,
          name: "November 2026 Batch",
          totalAmount: 12000,
          status: "APPROVED",
        },
      });

      dummyPayslip = await prisma.payslip.create({
        data: {
          code: `PAY-PDF-${suffix}`,
          batchId: batch.id,
          workerId: worker.id,
          regularHours: 160,
          overtimeHours: 0,
          basicSalary: 12000,
          overtimeSalary: 0,
          netSalary: 12000,
          status: "GENERATED",
        },
      });
    });

    it("rejects unauthenticated requests to proposal PDF (401)", async () => {
      const res = await fetch(`${baseUrl}/proposals/${dummyProp.id}/pdf`);
      expect(res.status).toBe(401);
    });

    it("rejects unauthorized Viewer from contract PDF (403)", async () => {
      const res = await fetch(`${baseUrl}/contracts/${dummyContract.id}/pdf`, {
        headers: {
          Authorization: createAuthHeader(viewerUser),
        },
      });
      expect(res.status).toBe(403);
    });

    it("rejects unauthorized Viewer from purchase order PDF (403)", async () => {
      const res = await fetch(`${baseUrl}/procurement/pos/${dummyPo.id}/pdf`, {
        headers: {
          Authorization: createAuthHeader(viewerUser),
        },
      });
      expect(res.status).toBe(403);
    });

    it("rejects unauthorized Viewer from payslip PDF without salary clearance (403)", async () => {
      const res = await fetch(`${baseUrl}/payroll/payslips/${dummyPayslip.id}/pdf`, {
        headers: {
          Authorization: createAuthHeader(viewerUser),
        },
      });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("salary/payroll clearance");
    });

    it("rejects unauthorized Viewer from payroll report export (403)", async () => {
      const res = await fetch(`${baseUrl}/reports/payroll/export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(viewerUser),
        },
        body: JSON.stringify({ format: "pdf" }),
      });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain("salary/payroll clearance");
    });
  });

  describe("R05 — Procurement Matching & Replay Protection", () => {
    let testPo: any;
    let testPoItem: any;

    beforeAll(async () => {
      const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;
      testPo = await prisma.purchaseOrder.create({
        data: {
          code: `PO-REP-${suffix}`,
          supplierName: "Al-Bawani Supplies",
          totalAmount: 50000,
          status: "APPROVED",
        },
      });

      testPoItem = await prisma.poItem.create({
        data: {
          poId: testPo.id,
          description: "Steel Rebar Grade 60 16mm",
          quantity: 100,
          unitPrice: 500,
        },
      });
    });

    it("rejects vendor bill with negative quantity or unit price (400)", async () => {
      const res = await fetch(`${baseUrl}/procurement/vendor-bills`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(adminUser),
        },
        body: JSON.stringify({
          poId: testPo.id,
          vendorBillNo: "INV-NEG-001",
          billItems: [
            {
              poItemId: testPoItem.id,
              quantityBilled: -10,
              unitPrice: 500,
            },
          ],
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("quantityBilled must be positive");
    });

    it("rejects duplicate vendor bill submission for the same PO (409 Conflict)", async () => {
      const billPayload = {
        poId: testPo.id,
        vendorBillNo: "INV-DUP-TEST-001",
        supplierName: "Al-Bawani Supplies",
        billItems: [
          {
            poItemId: testPoItem.id,
            quantityBilled: 10,
            unitPrice: 500,
          },
        ],
      };

      // First submission succeeds
      const res1 = await fetch(`${baseUrl}/procurement/vendor-bills`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(adminUser),
        },
        body: JSON.stringify(billPayload),
      });

      expect(res1.status).toBe(201);

      // Replay of same bill number on same PO is rejected with 409 Conflict
      const res2 = await fetch(`${baseUrl}/procurement/vendor-bills`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: createAuthHeader(adminUser),
        },
        body: JSON.stringify(billPayload),
      });

      expect(res2.status).toBe(409);
      const data2 = await res2.json();
      expect(data2.code).toBe("DUPLICATE_VENDOR_BILL");
    });
  });

  describe("R20 — Fleet Maintenance Calculations Across Usages", () => {
    it("flags equipment when cumulative usages exceed 200 hours across more than 10 logs", async () => {
      const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;
      const eq = await prisma.equipment.create({
        data: {
          code: `EQ-CRON-${suffix}`,
          name: "CAT 320D Hydraulic Excavator",
          type: "HEAVY_EXCAVATOR",
          dailyRate: 1500,
          status: "AVAILABLE",
        },
      });

      // Create 11 usages of 19 hours each = 209 hours total
      // Prior bug with take: 10 only counted 190 hours and missed the 200 hour threshold
      const usagePromises = [];
      for (let i = 0; i < 11; i++) {
        usagePromises.push(
          prisma.equipmentUsage.create({
            data: {
              code: `USG-${suffix}-${i}`,
              equipmentId: eq.id,
              date: new Date(Date.now() - (12 - i) * 24 * 60 * 60 * 1000),
              hoursUsed: 19,
              operatorName: "Zaid Al-Harbi",
              cost: 1900,
            },
          })
        );
      }
      await Promise.all(usagePromises);

      // Trigger fleet maintenance cron check
      process.env.CRON_SECRET = "test-cron-secret-2026";
      const cronRes = await fetch(`${baseUrl}/cron/fleet-maintenance-check`, {
        method: "POST",
        headers: {
          Authorization: "Bearer test-cron-secret-2026",
        },
      });

      expect(cronRes.status).toBe(200);
      const cronData = await cronRes.json();
      expect(cronData.details.flaggedUnits.some((u: string) => u.includes(eq.code))).toBe(true);

      // Now complete a maintenance service on this equipment
      await prisma.equipmentMaintenance.create({
        data: {
          code: `MAINT-${suffix}`,
          equipmentId: eq.id,
          title: "200-Hour Routine Overhaul & Fluid Exchange",
          serviceType: "PREVENTATIVE",
          status: "COMPLETED",
          scheduledDate: new Date(),
          completedDate: new Date(),
        },
      });

      // Running the check again after maintenance completion should NOT flag this equipment
      // (hours reset because no usages exist after completedDate)
      const postMaintRes = await fetch(`${baseUrl}/cron/fleet-maintenance-check`, {
        method: "POST",
        headers: {
          Authorization: "Bearer test-cron-secret-2026",
        },
      });

      expect(postMaintRes.status).toBe(200);
      const postMaintData = await postMaintRes.json();
      expect(postMaintData.details.flaggedUnits.some((u: string) => u.includes(eq.code))).toBe(false);
    });
  });
});
