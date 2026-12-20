import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import express from "express";
import bcrypt from "bcryptjs";
import {
  ROLES,
  hasPermission,
  shouldMask,
  canAccessExecutiveDashboard,
  type Role,
} from "../src/lib/erp-engines";

const EXPECTED_SIDEBAR_ITEMS: Array<{ path: string; module: string; modules?: string[]; executiveOnly?: boolean }> = [
  { path: "/dashboard/executive", module: "dashboard", executiveOnly: true },
  { path: "/dashboard/my", module: "dashboard" },
  { path: "/clients?type=CLIENT", module: "crm" },
  { path: "/clients?type=VENDOR", module: "crm" },
  { path: "/rfqs", module: "rfqs" },
  { path: "/transactions", module: "transactions" },
  { path: "/proposals", module: "proposals" },
  { path: "/contracts", module: "contracts" },
  { path: "/sales", module: "rfqs", modules: ["rfqs", "finance"] },
  { path: "/pos", module: "finance", modules: ["finance", "rfqs"] },
  { path: "/projects", module: "projects" },
  { path: "/manpower", module: "manpower" },
  { path: "/fleet", module: "fleet" },
  { path: "/procurement", module: "procurement" },
  { path: "/materials", module: "materials" },
  { path: "/inventory", module: "materials", modules: ["materials", "finance", "rfqs"] },
  { path: "/hr", module: "hr" },
  { path: "/payroll", module: "payroll" },
  { path: "/invoice-requests", module: "finance" },
  { path: "/finance", module: "finance" },
  { path: "/treasury", module: "finance" },
  { path: "/admin/zatca", module: "admin" },
  { path: "/documents", module: "documents" },
  { path: "/reports", module: "reports" },
  { path: "/admin", module: "admin" },
  { path: "/audit", module: "admin" },
  { path: "/ai-copilot", module: "ai" },
];

function expectedSidebarPathsForRole(role: Role): string[] {
  const isExec = canAccessExecutiveDashboard(role);
  return EXPECTED_SIDEBAR_ITEMS.filter((item) => {
    if (item.executiveOnly && !isExec) return false;
    return item.modules ? item.modules.some(module => hasPermission(role, module, "read")) : hasPermission(role, item.module, "read");
  }).map((i) => i.path);
}

describe("17-Role Sidebar, Dashboard, Route, and Server Authorization Matrix", () => {
  let prisma: any;
  let server: http.Server;
  let appOrigin: string;
  let apiBase: string;
  const suffix = `rbac17-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
  const plainPassword = "RbacMatrixPassword#2026";
  const createdUserIds: string[] = [];
  const roleCredentials = new Map<Role, { email: string; token: string; user: any }>();

  beforeAll(async () => {
    process.env.JWT_SECRET =
      process.env.JWT_SECRET || "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
    process.env.ZATCA_SIMULATION_MODE = "true";

    const dbMod = await import("./db");
    prisma = dbMod.prisma;

    const { authenticateToken, notificationsRouter } = await import("./utils");
    const authRouter = (await import("./routes/auth")).default;
    const dashboardRouter = (await import("./routes/dashboard")).default;
    const clientsRouter = (await import("./routes/clients")).default;
    const rfqsRouter = (await import("./routes/rfqs")).default;
    const proposalsRouter = (await import("./routes/proposals")).default;
    const transactionsRouter = (await import("./routes/transactions")).default;
    const contractsRouter = (await import("./routes/contracts")).default;
    const projectsRouter = (await import("./routes/projects")).default;
    const manpowerRouter = (await import("./routes/manpower")).default;
    const payrollRouter = (await import("./routes/payroll")).default;
    const fleetRouter = (await import("./routes/fleet")).default;
    const procurementRouter = (await import("./routes/procurement")).default;
    const materialsRouter = (await import("./routes/materials")).default;
    const financeRouter = (await import("./routes/finance")).default;
    const invoiceRequestsRouter = (await import("./routes/invoice_requests")).default;
    const documentsRouter = (await import("./routes/documents")).default;
    const reportsRouter = (await import("./routes/reports")).default;
    const adminRouter = (await import("./routes/admin")).default;
    const auditRouter = (await import("./routes/audit")).default;
    const geminiRouter = (await import("./routes/gemini")).default;

    const distPath = path.resolve(process.cwd(), "dist", "public");
    if (!fs.existsSync(path.join(distPath, "index.html"))) {
      const { execFileSync } = await import("child_process");
      execFileSync("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
    }

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      if (!req.path.startsWith("/api") || req.path.startsWith("/api/auth")) {
        return next();
      }
      authenticateToken(req, res, next);
    });

    app.use("/api/auth", authRouter);
    app.use("/api/notifications", notificationsRouter);
    app.use("/api/dashboard", dashboardRouter);
    app.use("/api/clients", clientsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/hr", (await import("./routes/hr-portal")).default);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/payroll", payrollRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/materials", materialsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/documents", documentsRouter);
    app.use("/api/reports", reportsRouter);
    app.use("/api/admin", adminRouter);
    app.use("/api/audit", auditRouter);
    app.use("/api/gemini", geminiRouter);

    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as any).port;
    appOrigin = `http://127.0.0.1:${port}`;
    apiBase = `${appOrigin}/api`;

    const passwordHash = await bcrypt.hash(plainPassword, 10);
    for (let idx = 0; idx < ROLES.length; idx++) {
      const role = ROLES[idx];
      const slug = role.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const email = `rbac.${idx}.${slug}.${suffix}@gcm.sa`;
      const user = await prisma.user.create({
        data: {
          email,
          name: `RBAC ${role}`,
          role,
          passwordHash,
          isActive: true,
        },
      });
      createdUserIds.push(user.id);

      const loginRes = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: plainPassword }),
      });
      expect(loginRes.status).toBe(200);
      const loginBody = await loginRes.json();
      expect(loginBody.token).toBeTruthy();
      expect(loginBody.user.role).toBe(role);
      roleCredentials.set(role, { email, token: loginBody.token, user: loginBody.user });
    }
  }, 120000);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (prisma && createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
  });

  it("enforces server-side API authorization and prevents restricted dashboard data leakage across all 17 roles", async () => {
    expect(ROLES).toHaveLength(17);

    const moduleEndpoints: Array<{
      name: string;
      path: string;
      method?: "GET" | "POST";
      body?: Record<string, any>;
      allowed: (role: Role) => boolean;
      allowedStatuses?: number[];
    }> = [
      { name: "crm", path: "/clients", allowed: (r) => hasPermission(r, "crm", "view") },
      { name: "rfqs", path: "/rfqs", allowed: (r) => hasPermission(r, "rfqs", "view") },
      { name: "proposals", path: "/proposals", allowed: (r) => hasPermission(r, "proposals", "view") },
      { name: "transactions", path: "/transactions", allowed: (r) => hasPermission(r, "transactions", "view") },
      { name: "contracts", path: "/contracts", allowed: (r) => hasPermission(r, "contracts", "view") },
      { name: "projects", path: "/projects", allowed: (r) => hasPermission(r, "projects", "view") },
      { name: "manpower.dashboard", path: "/manpower/dashboard", allowed: (r) => hasPermission(r, "manpower", "view") },
      {
        name: "manpower.mobilization.bulk",
        path: "/manpower/requirements/non-existent-req/mobilization/bulk",
        method: "POST",
        body: { action: "MARK_PPE" },
        allowed: (r) => hasPermission(r, "manpower", "edit"),
        allowedStatuses: [200, 400, 404],
      },
      {
        name: "manpower.timesheets.create",
        path: "/manpower/requirements/non-existent-req/timesheets",
        method: "POST",
        body: {},
        allowed: (r) => hasPermission(r, "manpower", "create") || hasPermission(r, "manpower", "edit"),
        allowedStatuses: [201, 400, 404],
      },
      {
        name: "manpower.workers.register",
        path: "/manpower/requirements/non-existent-req/workers/register",
        method: "POST",
        body: {},
        allowed: (r) => hasPermission(r, "manpower", "create") || hasPermission(r, "manpower", "edit"),
        allowedStatuses: [200, 201, 400, 404],
      },
      { name: "hr.employees", path: "/hr/employees", allowed: r => hasPermission(r, "hr", "manage") },
      { name: "hr.personnel-review", path: "/hr/personnel-review", allowed: r => hasPermission(r, "hr", "manage") },
      { name: "payroll.sources", path: "/payroll/sources", allowed: r => hasPermission(r, "payroll", "view") && !shouldMask(r, "payroll_salaries") },
      { name: "payroll.company-monthly", path: "/payroll/company-monthly/employees", allowed: r => hasPermission(r, "payroll", "view") && !shouldMask(r, "payroll_salaries") && (hasPermission(r, "payroll", "create") || hasPermission(r, "payroll", "approve")) },
      { name: "payroll.batches", path: "/payroll/batches", allowed: (r) => hasPermission(r, "payroll", "view") },
      {
        name: "payroll.wps-export",
        path: "/payroll/batches/non-existent-batch/export-sif",
        allowed: (r) => hasPermission(r, "payroll", "view") && !shouldMask(r, "payroll_salaries"),
        allowedStatuses: [200, 404],
      },
      {
        name: "payroll.payslip-pdf",
        path: "/payroll/payslips/non-existent-payslip/pdf",
        allowed: (r) => hasPermission(r, "payroll", "view") && !shouldMask(r, "payroll_salaries"),
        allowedStatuses: [200, 404],
      },
      { name: "fleet", path: "/fleet", allowed: (r) => hasPermission(r, "fleet", "view") },
      { name: "procurement", path: "/procurement/pos", allowed: (r) => hasPermission(r, "procurement", "view") },
      { name: "materials", path: "/materials", allowed: (r) => hasPermission(r, "materials", "view") },
      { name: "finance", path: "/finance/invoices", allowed: (r) => hasPermission(r, "finance", "view") },
      {
        name: "documents",
        path: "/documents",
        allowed: (r) =>
          hasPermission(r, "hr", "manage") ||
          hasPermission(r, "documents", "view") ||
          hasPermission(r, "projects", "view") ||
          hasPermission(r, "manpower", "view"),
      },
      { name: "reports", path: "/reports/export-history", allowed: (r) => hasPermission(r, "reports", "view") },
      { name: "admin", path: "/admin/users", allowed: (r) => hasPermission(r, "admin", "view") },
    ];

    for (const role of ROLES) {
      const creds = roleCredentials.get(role)!;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
      };

      // 1. Module endpoints matrix
      for (const ep of moduleEndpoints) {
        const res = await fetch(`${apiBase}${ep.path}`, {
          method: ep.method || "GET",
          headers,
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        const permitted = ep.allowed(role);
        if (permitted) {
          const validCodes = ep.allowedStatuses || [200];
          expect(validCodes, `Role '${role}' should be permitted on ${ep.name} (got ${res.status})`).toContain(
            res.status
          );
        } else {
          expect(res.status, `Role '${role}' MUST be denied (403) on ${ep.name}`).toBe(403);
        }
      }

      // 2. Executive dashboard endpoints (/summary and /charts)
      const isExec = canAccessExecutiveDashboard(role);
      const [summaryRes, chartsRes, statsRes, myRes] = await Promise.all([
        fetch(`${apiBase}/dashboard/summary`, { headers }),
        fetch(`${apiBase}/dashboard/charts`, { headers }),
        fetch(`${apiBase}/dashboard/stats`, { headers }),
        fetch(`${apiBase}/dashboard/my`, { headers }),
      ]);

      if (isExec) {
        expect(summaryRes.status, `Executive role '${role}' should access /dashboard/summary`).toBe(200);
        expect(chartsRes.status, `Executive role '${role}' should access /dashboard/charts`).toBe(200);

        const summaryBody = await summaryRes.json();
        const chartsBody = await chartsRes.json();

        // Finance Manager is executive-eligible but lacks rfqs, manpower, fleet, admin view
        if (!hasPermission(role, "rfqs", "view")) {
          expect(summaryBody.permissions.rfqs).toBe(false);
          expect(summaryBody.kpis.activeRfqs).toBeNull();
          expect(summaryBody.kpis.pendingReview).toBeNull();
          expect(summaryBody.kpis.sourcing).toBeNull();
          expect(chartsBody.rfqPipeline).toEqual([]);
        }
        if (!hasPermission(role, "manpower", "view")) {
          expect(summaryBody.permissions.manpower).toBe(false);
          expect(summaryBody.kpis.manpowerHoursThisWeek).toBeNull();
          expect(chartsBody.manpowerHours).toEqual([]);
          expect(chartsBody.utilization.some((u: any) => u.name === "MANPOWER")).toBe(false);
        }
        if (!hasPermission(role, "fleet", "view")) {
          expect(summaryBody.permissions.fleet).toBe(false);
          expect(summaryBody.kpis.fleetUtilization).toBeNull();
          expect(chartsBody.fleetStatus).toEqual([]);
          expect(chartsBody.utilization.some((u: any) => u.name === "FLEET")).toBe(false);
        }
        if (!hasPermission(role, "transactions", "view")) {
          expect(summaryBody.transactions).toBeNull();
        }
      } else {
        expect(summaryRes.status, `Non-executive role '${role}' MUST get 403 on /dashboard/summary`).toBe(403);
        expect(chartsRes.status, `Non-executive role '${role}' MUST get 403 on /dashboard/charts`).toBe(403);
      }

      // 3. /dashboard/stats module leakage checks
      expect(statsRes.status).toBe(200);
      const statsBody = await statsRes.json();
      expect(statsBody.clients !== null).toBe(hasPermission(role, "crm", "view"));
      expect(statsBody.rfqs !== null).toBe(hasPermission(role, "rfqs", "view"));
      expect(statsBody.proposals !== null).toBe(hasPermission(role, "proposals", "view"));
      expect(statsBody.contracts !== null).toBe(hasPermission(role, "contracts", "view"));
      expect(statsBody.projects !== null).toBe(hasPermission(role, "projects", "view"));
      if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
        expect(statsBody.finance.totalReceivables).toBe("Restricted");
        expect(statsBody.finance.totalPaid).toBe("Restricted");
        expect(statsBody.finance.totalOutstanding).toBe("Restricted");
      }

      // 4. /dashboard/my role-scoped workspace verification
      expect(myRes.status).toBe(200);
      const myBody = await myRes.json();
      expect(myBody.user.role).toBe(role);
      expect(Array.isArray(myBody.indicators)).toBe(true);
      for (const indicator of myBody.indicators) {
        const module = indicator.route.split("/")[1];
        expect(hasPermission(role, module, "view"), role + " must be able to open " + module).toBe(true);
        expect(Number.isInteger(indicator.value) && indicator.value >= 0).toBe(true);
      }
      for (const kpi of myBody.kpis || []) {
        if (kpi.permissionRequired && kpi.permissionRequired !== "dashboard") {
          expect(
            hasPermission(role, kpi.permissionRequired, "view"),
            `KPI '${kpi.title}' leaked module '${kpi.permissionRequired}' to role '${role}'`
          ).toBe(true);
        }
      }
      for (const action of myBody.quickActions || []) {
        if (action.permissionRequired && action.permissionRequired !== "dashboard") {
          const reqAction = String(action.route || "").endsWith("/new") ? "create" : "view";
          expect(
            hasPermission(role, action.permissionRequired, reqAction),
            `Quick action '${action.title}' (${action.route}) leaked to role '${role}'`
          ).toBe(true);
        }
      }
      for (const task of myBody.tasks || []) {
        expect(hasPermission(role, task.sourceModule, "view")).toBe(true);
      }
      for (const appr of myBody.approvals || []) {
        expect(hasPermission(role, appr.sourceModule, "approve")).toBe(true);
      }
      for (const alert of myBody.alerts || []) {
        expect(hasPermission(role, alert.category, "view")).toBe(true);
      }
    }
  }, 120000);

  it("verifies sidebars, dashboards, direct URL denial, and EN LTR / AR RTL layouts in Chromium across all 17 roles", async () => {
    const puppeteerMod = await import("puppeteer");
    const puppeteer = (puppeteerMod as any).default || puppeteerMod;
    let browser: any = null;

    try {
      browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      });

      const pageErrors: string[] = [];
      const consoleRuntimeErrors: string[] = [];
      for (let i = 0; i < ROLES.length; i++) {
        const role = ROLES[i];
        const creds = roleCredentials.get(role)!;

        // Give each identity its own cookie jar and storage before the first app request.
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        await page.setViewport({ width: 1366, height: 900 });
        page.on("pageerror", (err: any) => pageErrors.push(err?.message || String(err)));
        page.on("console", (msg: any) => {
          if (msg.type() === "error") {
            const txt = msg.text() || "";
            if (txt.includes("TypeError") || txt.includes("ReferenceError") || txt.includes("[ErrorBoundary]")) {
              consoleRuntimeErrors.push(txt);
            }
          }
        });

        await context.setCookie({url:appOrigin,name:"gcm_session",value:creds.token,httpOnly:true},
          {url:appOrigin,name:"gcm_csrf",value:"matrix-test"});
        const [session] = await Promise.all([
          page.waitForResponse((response:any) => response.url() === apiBase + "/auth/me"),
          page.goto(appOrigin, { waitUntil: "networkidle0" }),
        ]);
        expect(session.status(), "Session hydration for " + role).toBe(200);
        expect((await session.json()).user.role).toBe(role);
        await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });

        const displayedRole = await page.$eval(
          '[data-testid="authenticated-role-badge"]',
          (el: Element) => (el.textContent || "").trim()
        );
        expect(displayedRole).toBe(role);

        // 1. Verify exact sidebar links match canonical permissions for this role
        const actualSidebarPaths: string[] = await page.$$eval(
          '[data-testid="sidebar-nav"] a',
          (anchors: Element[]) =>
            anchors.map((a) => {
              const href = a.getAttribute("href") || "";
              return href;
            })
        );
        const expectedPaths = expectedSidebarPathsForRole(role);
        expect(
          actualSidebarPaths,
          `Sidebar items mismatch for role '${role}'`
        ).toEqual(expectedPaths);

        // 2. Verify landing dashboard matches executive vs personal command center
        const isExec = canAccessExecutiveDashboard(role);
        if (isExec) {
          await page.waitForFunction(
            () => (document.body.innerText || "").includes("Executive Command Dashboard"),
            { timeout: 15000 }
          );
        } else {
          await page.waitForFunction(
            () =>
              (document.body.innerText || "").includes("Personal Command Center") ||
              Boolean(document.querySelector("#user-dashboard-root")),
            { timeout: 15000 }
          );
          const hasSwitchExecBtn = await page.evaluate(() =>
            (document.body.innerText || "").includes("Switch to Executive Dashboard")
          );
          expect(hasSwitchExecBtn, `Role '${role}' must NOT see Executive Dashboard switch button`).toBe(false);
        }

        // 3. Direct URL navigation to denied features MUST be blocked with Access Restricted
        const deniedDirectUrls: string[] = [];
        if (!isExec) deniedDirectUrls.push("/dashboard/executive");
        if (!hasPermission(role, "admin", "view")) deniedDirectUrls.push("/admin", "/audit");
        if (!hasPermission(role, "finance", "view")) deniedDirectUrls.push("/finance");
        if (!hasPermission(role, "payroll", "view")) deniedDirectUrls.push("/payroll");
        if (!hasPermission(role, "reports", "view")) deniedDirectUrls.push("/ai-copilot");

        // Test up to 3 representative denied URLs per role (always including /dashboard/executive & /admin when denied)
        for (const deniedPath of deniedDirectUrls.slice(0, 3)) {
          await page.goto(`${appOrigin}${deniedPath}`, { waitUntil: "networkidle0" });
          await page.waitForSelector('[data-testid="access-restricted-panel"]', { timeout: 10000 });
          const restrictedText = await page.$eval(
            '[data-testid="access-restricted-panel"]',
            (el: Element) => el.textContent || ""
          );
          expect(restrictedText).toContain("Access Restricted");
        }

        // 4. Verify EN LTR and AR RTL layout toggles on representative executive (including partial-permission Finance Manager) & non-executive roles
        if (
          role === "MD / Executive Director" ||
          role === "Finance Manager" ||
          role === "Collector" ||
          role === "Salesperson" ||
          role === "Viewer"
        ) {
          await page.goto(appOrigin, { waitUntil: "networkidle0" });
          const dirBefore = await page.$eval("[dir]", (el: Element) => el.getAttribute("dir"));
          expect(dirBefore).toBe("ltr");

          // Click Arabic toggle button
          await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll("button"));
            const langBtn = buttons.find((b) => (b.textContent || "").includes("العربية"));
            if (!langBtn) throw new Error("Arabic language toggle button not found");
            langBtn.click();
          });
          await page.waitForFunction(
            () => document.querySelector('[dir="rtl"]') !== null,
            { timeout: 10000 }
          );
          const rtlText = await page.evaluate(() => document.body.innerText || "");
          if (isExec) {
            expect(rtlText).toContain("لوحة القيادة التنفيذية");
          } else {
            expect(rtlText).toContain("مساحة أعمالي");
            expect(rtlText).toContain("مساحة عمل حسب الصلاحيات");
          }

          // Toggle back to English LTR cleanly
          await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll("button"));
            const langBtn = buttons.find((b) => (b.textContent || "").includes("English"));
            if (!langBtn) throw new Error("English language toggle button not found");
            langBtn.click();
          });
          await page.waitForFunction(
            () => document.querySelector('[dir="ltr"]') !== null,
            { timeout: 10000 }
          );
        }
        await context.close();
      }

      expect(pageErrors).toEqual([]);
      expect(consoleRuntimeErrors).toEqual([]);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }, 180000);
});
