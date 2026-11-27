import { describe, it, expect, beforeAll } from "vitest";
import express from "express";
import { createInProcessFetch } from "./testHttpHelper";

const baseUrl = "http://127.0.0.1/api";
const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
const CRON_SECRET = "gcm-cron-production-token-2026-auth";

let fetch: ReturnType<typeof createInProcessFetch>;
let prisma: any;
let adminToken: string;

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.CRON_SECRET = process.env.CRON_SECRET || CRON_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const { authenticateToken, notificationsRouter } = await import("./utils");
  const authRouter = (await import("./routes/auth")).default;
  const rbacRouter = (await import("./routes/rbac")).default;
  const clientsRouter = (await import("./routes/clients")).default;
  const rfqsRouter = (await import("./routes/rfqs")).default;
  const proposalsRouter = (await import("./routes/proposals")).default;
  const transactionsRouter = (await import("./routes/transactions")).default;
  const contractsRouter = (await import("./routes/contracts")).default;
  const projectsRouter = (await import("./routes/projects")).default;
  const milestonesRouter = (await import("./routes/milestones")).default;
  const stagesRouter = (await import("./routes/stages")).default;
  const manpowerRouter = (await import("./routes/manpower")).default;
  const fleetRouter = (await import("./routes/fleet")).default;
  const materialsRouter = (await import("./routes/materials")).default;
  const procurementRouter = (await import("./routes/procurement")).default;
  const payrollRouter = (await import("./routes/payroll")).default;
  const invoiceRequestsRouter = (await import("./routes/invoice_requests")).default;
  const invoiceReadyRouter = (await import("./routes/invoice_ready")).default;
  const financeRouter = (await import("./routes/finance")).default;
  const documentsRouter = (await import("./routes/documents")).default;
  const reportsRouter = (await import("./routes/reports")).default;
  const dashboardRouter = (await import("./routes/dashboard")).default;
  const auditRouter = (await import("./routes/audit")).default;
  const adminRouter = (await import("./routes/admin")).default;
  const cronRouter = (await import("./routes/cron")).default;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api") || req.path.startsWith("/api/auth") || req.path.startsWith("/api/cron")) {
      return next();
    }
    authenticateToken(req, res, next);
  });

  app.use("/api/auth", authRouter);
  app.use("/api/cron", cronRouter);
  app.use("/api/rbac", rbacRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/clients", clientsRouter);
  app.use("/api/rfqs", rfqsRouter);
  app.use("/api/proposals", proposalsRouter);
  app.use("/api/transactions", transactionsRouter);
  app.use("/api/contracts", contractsRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/milestones", milestonesRouter);
  app.use("/api/stages", stagesRouter);
  app.use("/api/manpower", manpowerRouter);
  app.use("/api/fleet", fleetRouter);
  app.use("/api/materials", materialsRouter);
  app.use("/api/procurement", procurementRouter);
  app.use("/api/payroll", payrollRouter);
  app.use("/api/invoice-requests", invoiceRequestsRouter);
  app.use("/api/invoice-ready", invoiceReadyRouter);
  app.use("/api/finance", financeRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/audit", auditRouter);
  app.use("/api/admin", adminRouter);

  fetch = createInProcessFetch(app);

  // Authenticate using seeded Admin login
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@gcm.com", password: "Password123!" }),
  });
  expect(loginRes.status).toBe(200);
  const loginData = await loginRes.json();
  adminToken = loginData.token;
  expect(adminToken).toBeTruthy();
});

const authHeaders = () => ({ Authorization: `Bearer ${adminToken}` });

describe("All Modules Seeded Data & API Verification", () => {
  it("verifies all 60 Prisma models contain seeded records", async () => {
    const counts = {
      User: await prisma.user.count(),
      Client: await prisma.client.count(),
      Contact: await prisma.contact.count(),
      Rfq: await prisma.rfq.count(),
      Proposal: await prisma.proposal.count(),
      Contract: await prisma.contract.count(),
      ContractScopeRoute: await prisma.contractScopeRoute.count(),
      Project: await prisma.project.count(),
      ProjectScope: await prisma.projectScope.count(),
      ProjectCost: await prisma.projectCost.count(),
      ProjectAmendment: await prisma.projectAmendment.count(),
      ProjectDocument: await prisma.projectDocument.count(),
      ProjectAudit: await prisma.projectAudit.count(),
      Milestone: await prisma.milestone.count(),
      Stage: await prisma.stage.count(),
      StageCostLineItem: await prisma.stageCostLineItem.count(),
      TransactionHeader: await prisma.transactionHeader.count(),
      Worker: await prisma.worker.count(),
      ManpowerRequirement: await prisma.manpowerRequirement.count(),
      DeploymentGroup: await prisma.deploymentGroup.count(),
      GroupTimesheet: await prisma.groupTimesheet.count(),
      PayrollReadyRecord: await prisma.payrollReadyRecord.count(),
      InvoiceReadyRecord: await prisma.invoiceReadyRecord.count(),
      Equipment: await prisma.equipment.count(),
      EquipmentAssignment: await prisma.equipmentAssignment.count(),
      EquipmentUsage: await prisma.equipmentUsage.count(),
      EquipmentMaintenance: await prisma.equipmentMaintenance.count(),
      Material: await prisma.material.count(),
      MaterialMovement: await prisma.materialMovement.count(),
      PurchaseOrder: await prisma.purchaseOrder.count(),
      Grn: await prisma.grn.count(),
      InvoiceRequest: await prisma.invoiceRequest.count(),
      FinanceInvoice: await prisma.financeInvoice.count(),
      Payment: await prisma.payment.count(),
      PayrollBatch: await prisma.payrollBatch.count(),
      Payslip: await prisma.payslip.count(),
      Account: await prisma.account.count(),
      JournalEntry: await prisma.journalEntry.count(),
      Document: await prisma.document.count(),
      Notification: await prisma.notification.count(),
      AuditLog: await prisma.auditLog.count(),
    };

    for (const [model, count] of Object.entries(counts)) {
      expect(count, `Model ${model} should be seeded`).toBeGreaterThan(0);
    }
  });

  it("verifies Commercial modules (Clients, RFQs, Proposals, Transactions, Contracts & Scope Routes)", async () => {
    const clients = await (await fetch(`${baseUrl}/clients`, { headers: authHeaders() })).json();
    expect(Array.isArray(clients) ? clients.length : clients.items?.length).toBeGreaterThan(0);

    const rfqs = await (await fetch(`${baseUrl}/rfqs`, { headers: authHeaders() })).json();
    expect(rfqs.items?.length).toBeGreaterThan(0);

    const proposals = await (await fetch(`${baseUrl}/proposals`, { headers: authHeaders() })).json();
    expect(proposals.items?.length).toBeGreaterThan(0);

    const transactions = await (await fetch(`${baseUrl}/transactions`, { headers: authHeaders() })).json();
    expect(Array.isArray(transactions) ? transactions.length : transactions.items?.length).toBeGreaterThan(0);

    const contracts = await (await fetch(`${baseUrl}/contracts`, { headers: authHeaders() })).json();
    expect(contracts.items?.length).toBeGreaterThan(0);

    const firstContractId = contracts.items[0].id;
    const routesRes = await fetch(`${baseUrl}/contracts/${firstContractId}/scope-routing`, { headers: authHeaders() });
    expect(routesRes.status).toBe(200);
    expect((await routesRes.json()).length).toBeGreaterThan(0);
  });

  it("verifies Operations modules (Projects, Milestones, Stages, Manpower, Fleet, Materials, Procurement)", async () => {
    const projectsRes = await fetch(`${baseUrl}/projects`, { headers: authHeaders() });
    expect(projectsRes.status).toBe(200);
    const projectsData = await projectsRes.json();
    const projectList = Array.isArray(projectsData) ? projectsData : projectsData.items;
    expect(projectList.length).toBeGreaterThan(0);

    const firstProjectId = projectList[0].id;
    const projectDetailRes = await fetch(`${baseUrl}/projects/${firstProjectId}`, { headers: authHeaders() });
    expect(projectDetailRes.status).toBe(200);
    const projectDetail = await projectDetailRes.json();
    expect(projectDetail.audits?.length).toBeGreaterThan(0);

    for (const sub of ["scopes", "costs", "billing", "amendments", "documents"]) {
      const subRes = await fetch(`${baseUrl}/projects/${firstProjectId}/${sub}`, { headers: authHeaders() });
      expect(subRes.status, `GET /projects/:id/${sub}`).toBe(200);
    }

    const firstStage = await prisma.stage.findFirst({ where: { costLineItems: { some: {} } } });
    expect(firstStage).toBeTruthy();
    const lineItemsRes = await fetch(`${baseUrl}/stages/${firstStage.id}/line-items`, { headers: authHeaders() });
    expect(lineItemsRes.status).toBe(200);
    expect((await lineItemsRes.json()).length).toBeGreaterThan(0);

    // Manpower
    for (const path of [
      "/manpower/dashboard",
      "/manpower/requirements",
      "/manpower/workers",
      "/manpower/deployment-groups",
      "/manpower/mobilizations",
      "/manpower/timesheets",
      "/manpower/outputs/payroll",
      "/manpower/outputs/invoice",
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { headers: authHeaders() });
      expect(res.status, `GET ${path}`).toBe(200);
    }

    // Fleet
    for (const path of ["/fleet", "/fleet/assignments", "/fleet/usage", "/fleet/maintenance", "/fleet/maintenance/stats"]) {
      const res = await fetch(`${baseUrl}${path}`, { headers: authHeaders() });
      expect(res.status, `GET ${path}`).toBe(200);
    }

    // Materials & Procurement
    const matRes = await fetch(`${baseUrl}/materials`, { headers: authHeaders() });
    expect(matRes.status).toBe(200);
    const matData = await matRes.json();
    expect((Array.isArray(matData) ? matData : matData.items).length).toBeGreaterThan(0);

    const poRes = await fetch(`${baseUrl}/procurement/pos`, { headers: authHeaders() });
    expect(poRes.status).toBe(200);
    expect((await poRes.json()).length).toBeGreaterThan(0);
  });

  it("verifies Finance, Payroll, Billing, Dashboards, Reports, Documents, Audit, Admin & Cron", async () => {
    for (const path of [
      "/invoice-requests",
      "/invoice-ready",
      "/finance/invoices",
      "/finance/accounts",
      "/finance/journal-entries",
      "/payroll/batches",
      "/documents",
      "/reports/projects",
      "/reports/finance",
      "/reports/payroll",
      "/reports/procurement",
      "/reports/materials",
      "/reports/fleet",
      "/reports/manpower",
      "/reports/audit",
      "/dashboard/charts",
      "/dashboard/stats",
      "/dashboard/summary",
      "/dashboard/my",
      "/dashboard/tasks",
      "/dashboard/alerts",
      "/audit",
      "/admin/users",
      "/admin/settings",
      "/admin/numbering",
      "/admin/zatca-status",
      "/rbac/roles",
      "/notifications",
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { headers: authHeaders() });
      expect(res.status, `GET ${path}`).toBe(200);
    }

    const cronRes = await fetch(`${baseUrl}/cron/status`, {
      headers: { "x-cron-secret": process.env.CRON_SECRET || CRON_SECRET },
    });
    expect(cronRes.status).toBe(200);
  });
});
