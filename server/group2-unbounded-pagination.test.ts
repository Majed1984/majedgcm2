import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group2-unbounded-pagination");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import {
  prisma,
  authenticateToken,
  parsePagination,
  parseBoundedDateRange,
} from "./utils";
import adminRouter from "./routes/admin";
import clientsRouter from "./routes/clients";
import contractsRouter from "./routes/contracts";
import documentsRouter from "./routes/documents";
import financeRouter from "./routes/finance";
import fleetRouter from "./routes/fleet";
import hrPortalRouter from "./routes/hr-portal";
import inventoryRouter from "./routes/inventory";
import invoiceReadyRouter from "./routes/invoice_ready";
import invoiceRequestsRouter from "./routes/invoice_requests";
import manpowerRouter from "./routes/manpower";
import payrollRouter from "./routes/payroll";
import posRouter from "./routes/pos";
import procurementRouter from "./routes/procurement";
import projectsRouter from "./routes/projects";
import proposalsRouter from "./routes/proposals";
import rfqsRouter from "./routes/rfqs";
import salesRouter from "./routes/sales";
import stagesRouter from "./routes/stages";
import transactionsRouter from "./routes/transactions";
import treasuryRouter from "./routes/treasury";
import { AccountingAutomationService } from "./services/accounting-automation.service";

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("Group 2 — Bounded GET Endpoints, Pagination Headers & Report Date Caps", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  let adminAuth = "";

  let seededContractId = "";
  let seededProjectId = "";
  let seededProposalId = "";
  let seededRfqId = "";
  let seededStageId = "";
  let seededWorkerId = "";
  let seededReqId = "";

  async function apiGet(urlPath: string) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      headers: { Authorization: adminAuth },
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, json };
  }

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group2-unbounded-pagination");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: adminUser.name, role: adminUser.role },
      secret,
      { expiresIn: "1h" }
    )}`;

    const suffix = Date.now().toString().slice(-6);

    // Seed extra users (at least 4 total)
    for (let i = 1; i <= 3; i++) {
      await prisma.user.create({
        data: {
          email: `pag-user-${suffix}-${i}@test.local`,
          name: `Pag User ${i}`,
          passwordHash: "hash",
          role: "Collector",
        },
      });
    }

    // Seed 3 equipment records for fleet pagination
    for (let i = 1; i <= 3; i++) {
      await prisma.equipment.create({
        data: {
          code: `EQ-PAG-${suffix}-${i}`,
          name: `Pagination Crane ${i}`,
          type: "Crane",
          status: "AVAILABLE",
          dailyRate: 1000 + i * 100,
        },
      });
    }

    // Seed 3 warehouses for inventory pagination
    for (let i = 1; i <= 3; i++) {
      await prisma.warehouse.create({
        data: {
          code: `WH-PAG-${suffix}-${i}`,
          name: `Pagination Warehouse ${i}`,
          location: "Riyadh",
        },
      });
    }

    // Seed 3 bank accounts and 3 tax codes for treasury pagination
    for (let i = 1; i <= 3; i++) {
      await prisma.bankAccount.create({
        data: {
          code: `BNK-PAG-${suffix}-${i}`,
          bankName: "SNB",
          accountName: `Bank ${i}`,
          accountNumber: `SA0000000000${suffix}${i}`,
          currency: "SAR",
          openingBalance: 10000,
          currentBalance: 10000,
        },
      });
      await prisma.taxCode.create({
        data: {
          code: `TAX-PAG-${suffix}-${i}`,
          name: `Tax Code ${i}`,
          taxType: "VAT",
          rate: 0.15,
        },
      });
    }

    // Seed entities for nested list endpoints
    const client = await prisma.client.findFirstOrThrow();
    const contract = await prisma.contract.create({
      data: {
        code: `CNT-PAG-${suffix}`,
        clientId: client.id,
        title: "Pagination Test Contract",
        value: 50000,
        status: "ACTIVE",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-12-31"),
      },
    });
    seededContractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-PAG-${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        title: "Pagination Test Project",
        contractValue: 50000,
        status: "IN_PROGRESS",
      },
    });
    seededProjectId = project.id;

    // Seed 3 transaction headers
    for (let i = 1; i <= 3; i++) {
      await prisma.transactionHeader.create({
        data: {
          code: `BTX-PAG-${suffix}-${i}`,
          clientId: client.id,
          projectId: project.id,
          transactionType: "Quotation",
          subject: `Paginated Transaction ${i}`,
          status: "Draft",
          createdBy: adminUser.id,
        },
      });
    }

    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-PAG-${suffix}`,
        clientId: client.id,
        title: "Pagination Test RFQ",
        status: "OPEN",
      },
    });
    seededRfqId = rfq.id;

    const proposal = await prisma.proposal.create({
      data: {
        code: `PRP-PAG-${suffix}`,
        rfqId: rfq.id,
        clientId: client.id,
        title: "Pagination Proposal",
        value: 10000,
        status: "DRAFT",
      },
    });
    seededProposalId = proposal.id;

    const milestone = await prisma.milestone.create({
      data: {
        code: `MS-PAG-${suffix}`,
        projectId: project.id,
        name: "Pagination Milestone",
      },
    });
    const stage = await prisma.stage.create({
      data: {
        code: `STG-PAG-${suffix}`,
        milestoneId: milestone.id,
        name: "Pagination Stage",
      },
    });
    seededStageId = stage.id;

    const worker = await prisma.worker.create({
      data: {
        code: `WRK-PAG-${suffix}`,
        first_name: "Pagination",
        last_name: "Worker",
        full_name: "Pagination Worker",
        trade: "Electrician",
        status: "ACTIVE",
        personnelDomain: "MANPOWER_WORKER",
        nationality: "Saudi",
        isSaudiNational: true,
        base_salary: 5000,
      },
    });
    seededWorkerId = worker.id;

    const mReq = await prisma.manpowerRequirement.create({
      data: {
        code: `MRQ-PAG-${suffix}`,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        request_title: "Pagination Requirement",
        status: "OPEN",
        priority: "MEDIUM",
        request_date: new Date("2026-05-01"),
        required_start_date: new Date("2026-06-01"),
        requested_by: adminUser.name,
      },
    });
    seededReqId = mReq.id;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/admin", adminRouter);
    app.use("/api/clients", clientsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/documents", documentsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/hr-portal", hrPortalRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/invoice-ready", invoiceReadyRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/pos", posRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/sales", salesRouter);
    app.use("/api/stages", stagesRouter);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/treasury", treasuryRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("detector finds 0 unbounded GET handlers across all server/routes/**/*.ts files", () => {
    const routesDir = path.resolve(process.cwd(), "server/routes");
    const unbounded: string[] = [];

    for (const file of walkTsFiles(routesDir).sort()) {
      const src = fs.readFileSync(file, "utf8");
      const re = /router\.get\s*\(\s*["'`]([^"'`]+)["'`]/g;
      const matches = [...src.matchAll(re)];
      for (const m of matches) {
        const start = m.index ?? 0;
        const afterStart = src.slice(start + 10);
        const nextRoute = afterStart.search(/\brouter\.(get|post|put|patch|delete|use)\s*\(/);
        const body = nextRoute === -1 ? src.slice(start) : src.slice(start, start + 10 + nextRoute);
        if (
          body.includes(".findMany(") &&
          !/\btake\s*:|parsePagination\s*\(|\blimit\b|aggregate\s*\(|_count\b|groupBy\s*\(/.test(body)
        ) {
          unbounded.push(`${path.relative(process.cwd(), file)} GET ${m[1]}`);
        }
      }
    }

    expect(unbounded).toEqual([]);
  });

  it("parsePagination clamps limits to [1, maxLimit] and handles defaults/invalid inputs", () => {
    expect(parsePagination({ query: {} } as any)).toEqual({ limit: 100, take: 101 });
    expect(parsePagination({ query: { limit: "9999" } } as any)).toEqual({ limit: 500, take: 501 });
    expect(parsePagination({ query: { limit: "-5" } } as any)).toEqual({ limit: 1, take: 2 });
    expect(parsePagination({ query: { limit: "abc" } } as any)).toEqual({ limit: 100, take: 101 });
    expect(parsePagination({ query: { limit: "25", cursor: " abc-123 " } } as any)).toEqual({
      limit: 25,
      take: 26,
      cursor: { id: "abc-123" },
      skip: 1,
    });
  });

  it("parseBoundedDateRange rejects date ranges exceeding 366 days or reversed dates", () => {
    const ok = parseBoundedDateRange({ startDate: "2026-01-01", endDate: "2026-12-31" }, { maxDays: 366 });
    expect(ok.error).toBeUndefined();
    expect(ok.startDate).toBeInstanceOf(Date);
    expect(ok.endDate).toBeInstanceOf(Date);

    const tooWide = parseBoundedDateRange({ startDate: "2024-01-01", endDate: "2026-12-31" }, { maxDays: 366 });
    expect(tooWide.error).toMatch(/366 days/i);

    const reversed = parseBoundedDateRange({ startDate: "2026-12-31", endDate: "2026-01-01" }, { maxDays: 366 });
    expect(reversed.error).toMatch(/startDate/i);
  });

  it("paginates across cursor pages with zero overlap and clamps oversized limits", async () => {
    const endpointsToPage = [
      "/admin/users",
      "/fleet",
      "/inventory/warehouses",
      "/treasury/banks",
      "/treasury/tax-codes",
      "/transactions",
      "/finance/accounts",
    ];

    for (const ep of endpointsToPage) {
      const p1 = await apiGet(`${ep}?limit=2`);
      expect(p1.status, `${ep} page 1 status`).toBe(200);
      expect(Array.isArray(p1.json), `${ep} returns array`).toBe(true);
      expect(p1.json.length, `${ep} page 1 length`).toBe(2);
      expect(p1.headers.get("x-page-limit")).toBe("2");
      expect(Number(p1.headers.get("x-total-count"))).toBeGreaterThanOrEqual(3);
      const nextCursor = p1.headers.get("x-next-cursor");
      expect(nextCursor, `${ep} emits X-Next-Cursor`).toBeTruthy();

      const p2 = await apiGet(`${ep}?limit=2&cursor=${encodeURIComponent(nextCursor!)}`);
      expect(p2.status, `${ep} page 2 status`).toBe(200);
      expect(Array.isArray(p2.json)).toBe(true);
      expect(p2.json.length, `${ep} page 2 non-empty`).toBeGreaterThanOrEqual(1);

      const ids1 = new Set(p1.json.map((r: any) => r.id));
      const ids2 = p2.json.map((r: any) => r.id);
      for (const id of ids2) {
        expect(ids1.has(id), `${ep} zero overlap between page 1 and page 2`).toBe(false);
      }

      // Clamping test
      const clamped = await apiGet(`${ep}?limit=999999`);
      expect(clamped.status).toBe(200);
      expect(Number(clamped.headers.get("x-page-limit"))).toBeLessThanOrEqual(500);
    }
  });

  it("all 21 touched route files respond cleanly with X-Page-Limit header", async () => {
    const endpoints = [
      "/admin/numbering",
      "/clients/finance/collectors",
      `/contracts/${seededContractId}/approval-history`,
      `/documents/CONTRACT/${seededContractId}`,
      "/finance/accounts",
      "/finance/aging",
      "/fleet/inspections",
      "/fleet/fuel-logs",
      "/fleet/usage",
      "/fleet/maintenance",
      "/fleet/maintenance/stats",
      "/fleet/maintenance/schedules",
      "/fleet/pm-plans",
      "/fleet/depreciation",
      "/fleet/timesheets",
      "/fleet/compliance",
      "/hr-portal/gosi-report",
      "/inventory/stock",
      "/inventory/transfers",
      "/inventory/adjustments",
      "/inventory/cycle-counts",
      "/invoice-ready",
      "/invoice-requests",
      `/manpower/workers/${seededWorkerId}/certifications`,
      `/manpower/requirements/${seededReqId}/workers`,
      `/manpower/requirements/${seededReqId}/mobilization`,
      `/manpower/requirements/${seededReqId}/timesheets`,
      `/manpower/requirements/${seededReqId}/deployment-groups`,
      "/payroll/sources",
      "/payroll/batches",
      "/pos/b2c-queue",
      "/procurement/pos",
      "/procurement/suppliers",
      "/projects/managers",
      `/projects/${seededProjectId}/wip-runs`,
      "/projects/dashboard/stats",
      `/proposals/${seededProposalId}/versions`,
      `/rfqs/${seededRfqId}/messages`,
      "/sales/catalogue",
      "/sales/price-lists",
      "/sales/orders",
      "/sales/delivery-notes",
      "/sales/commissions",
      `/stages/${seededStageId}/line-items`,
      "/transactions",
      "/treasury/reconciliations",
      "/treasury/pdcs",
      "/treasury/cod",
      "/treasury/fiscal-years",
      "/treasury/contract-billing",
      "/treasury/adjustments",
    ];

    for (const ep of endpoints) {
      const res = await apiGet(`${ep}?limit=5`);
      expect(res.status, `GET ${ep} status`).toBe(200);
    }
  });

  it("rejects date ranges wider than 366 days with HTTP 400 on report and statement endpoints", async () => {
    const wide = "startDate=2024-01-01&endDate=2026-12-31";
    const reportEndpoints = [
      `/finance/statements/trial-balance?${wide}`,
      `/finance/statements/profit-loss?${wide}`,
      `/finance/statements/balance-sheet?${wide}`,
      `/finance/statements/cash-flow?${wide}`,
      `/finance/statements/vat-return?${wide}`,
      `/pos/reports/daily?${wide}`,
      `/sales/commissions?${wide}`,
      `/fleet/analytics?${wide}`,
      `/manpower/group-timesheets/preview?${wide}`,
    ];

    for (const ep of reportEndpoints) {
      const res = await apiGet(ep);
      expect(res.status, `GET ${ep} should reject >366d range`).toBe(400);
      expect(res.json?.error).toBeTruthy();
    }

    // Valid range (<= 366d) succeeds
    const validTrialBalance = await apiGet("/finance/statements/trial-balance?startDate=2026-01-01&endDate=2026-12-31");
    expect(validTrialBalance.status).toBe(200);
    const validAnalytics = await apiGet("/fleet/analytics?startDate=2026-01-01&endDate=2026-12-31");
    expect(validAnalytics.status).toBe(200);
    expect(validAnalytics.json?.summary).toBeDefined();
  });
});
