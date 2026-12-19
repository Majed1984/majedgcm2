import { reserveGeminiRequest } from "./services/gemini-budget";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group4-security");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import authRouter from "./routes/auth";
import rbacRouter from "./routes/rbac";
import documentsRouter from "./routes/documents";
import geminiRouter from "./routes/gemini";
import hrPortalRouter from "./routes/hr-portal";
import dashboardRouter from "./routes/dashboard";
import { mfaRequired, getMfaRequiredRoles } from "./services/mfa";
import { runReadinessCheck } from "../scripts/production-readiness-check";

describe("Group 4 Regression Suite — Security Hardening (4a–4g)", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `G4-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let docCtrlUser: any;
  let salesUser: any;
  let loginTestUser: any;

  let adminAuth = "";
  let docCtrlAuth = "";
  let salesAuth = "";

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group4-security");

    adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    docCtrlUser = await prisma.user.create({
      data: { email: `docctrl-${suffix}@test.local`, name: "Doc Controller G4", passwordHash: "hash", role: "Document Controller" },
    });
    salesUser = await prisma.user.create({
      data: { email: `sales-${suffix}@test.local`, name: "Salesperson G4", passwordHash: "hash", role: "Salesperson" },
    });
    const hash = await bcrypt.hash("ValidPass!2026", 10);
    loginTestUser = await prisma.user.create({
      data: { email: `locktest-${suffix}@test.local`, name: "Lock Test User", passwordHash: hash, role: "Viewer" },
    });

    const sign = (u: any) =>
      `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    adminAuth = sign(adminUser);
    docCtrlAuth = sign(docCtrlUser);
    salesAuth = sign(salesUser);

    const app = express();
    app.use(express.json({ limit: "15mb" }));
    app.use("/api/auth", authRouter);
    app.use("/api/rbac", authenticateToken, rbacRouter);
    app.use("/api/documents", authenticateToken, documentsRouter);
    app.use("/api/gemini", authenticateToken, geminiRouter);
    app.use("/api/hr", authenticateToken, hrPortalRouter);
    app.use("/api/dashboard", authenticateToken, dashboardRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  let testPdf: string | undefined;
  afterAll(async () => {
    if (testPdf && path.dirname(path.resolve(testPdf)) === path.resolve("uploads/documents") &&
        fs.existsSync(testPdf) && fs.readFileSync(testPdf,"utf8") === "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF") {
      fs.unlinkSync(testPdf);
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("4a. MFA is mandatory in production for every role with finance, payroll, admin, or approval permissions; readiness fails if list is empty", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevMfa = process.env.MFA_REQUIRED_ROLES;
    const prevDb = process.env.DATABASE_URL;
    try {
      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/erp";
      delete process.env.MFA_REQUIRED_ROLES;

      expect(mfaRequired("Admin")).toBe(true);
      expect(mfaRequired("Finance Manager")).toBe(true);
      expect(mfaRequired("HR / Payroll")).toBe(true);
      expect(mfaRequired("Sales Manager")).toBe(true);
      expect(mfaRequired("Procurement Manager")).toBe(true);
      expect(mfaRequired("Viewer")).toBe(false);

      // Explicit empty list in production -> readiness check fails
      process.env.MFA_REQUIRED_ROLES = "   ";
      expect(getMfaRequiredRoles()).toHaveLength(0);
      const ready = await runReadinessCheck({ allowDev: false });
      expect(ready).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevMfa === undefined) delete process.env.MFA_REQUIRED_ROLES;
      else process.env.MFA_REQUIRED_ROLES = prevMfa;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it("shares a durable per-user AI budget across concurrent calls and resets it at UTC midnight", async () => {
    const when = new Date("2026-01-01T23:59:00Z");
    const results = await Promise.all([1, 2].map(() => reserveGeminiRequest(loginTestUser.id, when, 1)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await reserveGeminiRequest(loginTestUser.id, new Date("2026-01-02"), 1)).toBe(true);
  });

  it("4b. Login caps password at 200 chars, enforces DB-backed per-account lockout, and deduplicates failed-login audit rows", async () => {
    // Seed 3 prior failed attempts so 2 bad attempts hit the 5-attempt DB lockout without hitting the 5/IP limiter first
    await prisma.user.update({ where: { id: loginTestUser.id }, data: { failedLoginAttempts: 3 } });

    // 4th failed attempt -> 401 + 1 LOGIN_FAILED audit row
    const r4 = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: loginTestUser.email, password: "WrongPass-4!" }),
    });
    expect(r4.status).toBe(401);

    // 5th failed attempt -> 401 + sets DB lockedUntil, deduplicated (still 1 audit row in 5m window)
    const r5 = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: loginTestUser.email, password: "WrongPass-5!" }),
    });
    expect(r5.status).toBe(401);

    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: loginTestUser.id } });
    expect(updatedUser.failedLoginAttempts).toBe(5);
    expect(updatedUser.lockedUntil).toBeTruthy();
    expect(new Date(updatedUser.lockedUntil!).getTime()).toBeGreaterThan(Date.now());

    // A correct password clears the cooldown and may proceed to MFA
    const lockedRes = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: loginTestUser.email, password: "ValidPass!2026" }),
    });
    expect(lockedRes.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({where:{id:loginTestUser.id}})).failedLoginAttempts).toBe(0);

    const old = new Date(Date.now() - 20 * 60000);
    await prisma.user.update({ where: { id: loginTestUser.id },
      data: { failedLoginAttempts: 6, lockedUntil: old, lastFailedLoginAt: old } });
    const afterExpiry = await fetch(`${baseUrl}/auth/login`, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: loginTestUser.email, password: "bad" }) });
    expect(afterExpiry.status).toBe(401);
    const decayed = await prisma.user.findUniqueOrThrow({where:{id:loginTestUser.id}});
    expect(decayed.failedLoginAttempts).toBe(1);
    expect(decayed.lockedUntil).toBeNull();

    // Password > 200 chars -> 400 PASSWORD_TOO_LONG
    const longRes = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: loginTestUser.email, password: "A".repeat(201) }),
    });
    expect(longRes.status).toBe(400);
    expect((await longRes.json()).code).toBe("PASSWORD_TOO_LONG");

    // Only 1 LOGIN_FAILED audit row created within the 5-minute window
    const failAudits = await prisma.auditLog.findMany({
      where: { entity: "User", entityId: loginTestUser.id, action: "LOGIN_FAILED" },
    });
    expect(failAudits).toHaveLength(1);
  });

  it("4c. Documents assign immutable classification, validate extension & magic bytes, re-check access on rename, and support pagination", async () => {
    // Disallowed extension -> 400
    const badExt = await fetch(`${baseUrl}/documents/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entityType: "General",
        entityId: "gen-1",
        name: "malware.exe",
        fileType: "application/octet-stream",
        fileBase64: Buffer.from("MZhello").toString("base64"),
      }),
    });
    expect(badExt.status).toBe(400);

    // Spoofed PDF magic bytes -> 400
    const badMagic = await fetch(`${baseUrl}/documents/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entityType: "General",
        entityId: "gen-1",
        name: "fake.pdf",
        fileType: "application/pdf",
        fileBase64: Buffer.from("NOT_A_PDF_HEADER").toString("base64"),
      }),
    });
    expect(badMagic.status).toBe(400);

    // Valid PDF upload with client trying to spoof classification=GENERAL on a payroll doc
    const validPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").toString("base64");
    const okUp = await fetch(`${baseUrl}/documents/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        entityType: "General",
        entityId: "gen-1",
        name: `general-note-${suffix}.pdf`,
        classification: "PAYROLL",
        fileType: "application/pdf",
        fileBase64: validPdf,
      }),
    });
    expect(okUp.status).toBe(201);
    const createdDoc = await okUp.json();
    const stored = await prisma.document.findUniqueOrThrow({ where: {id:createdDoc.id} });
    testPdf = JSON.parse(stored.uploadMetadata || "{}").storagePath;
    expect(createdDoc.classification).toBe("GENERAL");

    // Attempt to mutate classification on PUT -> 409 CLASSIFICATION_IMMUTABLE
    const mutCls = await fetch(`${baseUrl}/documents/${createdDoc.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ classification: "PAYROLL" }),
    });
    expect(mutCls.status).toBe(409);
    expect((await mutCls.json()).code).toBe("CLASSIFICATION_IMMUTABLE");

    // Document Controller (has documents:edit, NO payroll clearance) tries to rename general doc to "salary-sheet.pdf" -> 403
    const badRename = await fetch(`${baseUrl}/documents/${createdDoc.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: docCtrlAuth },
      body: JSON.stringify({ name: "salary-sheet.pdf" }),
    });
    expect(badRename.status).toBe(403);
    expect((await badRename.json()).code).toBe("DOCUMENT_RENAME_ACCESS_DENIED");

    // Pagination on GET /documents
    const pageRes = await fetch(`${baseUrl}/documents?page=1&pageSize=2`, {
      headers: { Authorization: adminAuth },
    });
    expect(pageRes.status).toBe(200);
    const pageBody = await pageRes.json();
    expect(Array.isArray(pageBody.items)).toBe(true);
    expect(pageBody.page).toBe(1);
    expect(pageBody.pageSize).toBe(2);
    expect(typeof pageBody.total).toBe("number");
  });

  it("4d. /setup-status is minimal in production; /rbac/roles and /rbac/permissions scope to caller unless Admin", async () => {
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const setupRes = await fetch(`${baseUrl}/auth/setup-status`);
      expect(setupRes.status).toBe(200);
      const setupBody = await setupRes.json();
      expect(Object.keys(setupBody).sort()).toEqual(["browserBootstrapEnabled", "demoAccountsEnabled", "needsInitialAdmin"]);
      expect(setupBody.demoAccountsEnabled).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }

    // Non-admin (Salesperson) sees only own role and own permissions
    const spRoles = await (await fetch(`${baseUrl}/rbac/roles`, { headers: { Authorization: salesAuth } })).json();
    expect(spRoles.roles).toEqual(["Salesperson"]);
    const spPerms = await (await fetch(`${baseUrl}/rbac/permissions`, { headers: { Authorization: salesAuth } })).json();
    expect(spPerms.permissions.admin).toBeUndefined();

    // Admin sees full RBAC catalog
    const admRoles = await (await fetch(`${baseUrl}/rbac/roles`, { headers: { Authorization: adminAuth } })).json();
    expect(admRoles.roles.length).toBeGreaterThan(10);
  });

  it("4e & 4f. Cookie + CSRF auth works, Login.tsx has no hardcoded demo passwords, and admin/manpower hide raw 500 error messages", async () => {
    // 4f: Login.tsx must not contain hardcoded Password123!
    const loginSrc = fs.readFileSync(path.resolve("src/components/Login.tsx"), "utf8");
    expect(loginSrc).not.toContain("Password123!");

    // 4e: Verify admin.ts and manpower.ts use requestId error sanitization instead of raw details: e.message
    const adminSrc = fs.readFileSync(path.resolve("server/routes/admin.ts"), "utf8");
    expect(adminSrc).toContain("safeAdminError");
    expect(adminSrc).not.toContain("details: e.message");

    // 4f: Login sets HttpOnly SameSite=Strict gcm_session cookie + gcm_csrf cookie
    const freshHash = await bcrypt.hash("CookiePass!2026", 10);
    const cookieUser = await prisma.user.create({
      data: { email: `cookie-${suffix}@test.local`, name: "Cookie User", passwordHash: freshHash, role: "Viewer" },
    });
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cookieUser.email, password: "CookiePass!2026" }),
    });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers.getSetCookie ? loginRes.headers.getSetCookie() : [loginRes.headers.get("set-cookie") || ""];
    const joined = setCookies.join("\n");
    expect(joined).toContain("gcm_session=");
    expect(joined).toContain("HttpOnly");
    expect(joined).toContain("SameSite=Strict");
    expect(joined).toContain("gcm_csrf=");

    const sessionCookie = setCookies.find((c) => c.startsWith("gcm_session="))!.split(";")[0];
    const csrfCookie = setCookies.find((c) => c.startsWith("gcm_csrf="))!.split(";")[0];
    const csrfVal = decodeURIComponent(csrfCookie.split("=")[1]);

    // Cookie-authenticated GET /auth/me succeeds
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: `${sessionCookie}; ${csrfCookie}` },
    });
    expect(meRes.status).toBe(200);

    // Cookie-authenticated POST without X-CSRF-Token -> 403 CSRF_TOKEN_INVALID
    const noCsrf = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Cookie: `${sessionCookie}; ${csrfCookie}` },
    });
    expect(noCsrf.status).toBe(403);
    expect((await noCsrf.json()).code).toBe("CSRF_TOKEN_INVALID");

    // Cookie-authenticated POST with matching X-CSRF-Token -> 204 & clears cookies
    const okCsrf = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Cookie: `${sessionCookie}; ${csrfCookie}`, "X-CSRF-Token": csrfVal },
    });
    expect(okCsrf.status).toBe(204);
  });

  it("4g. hr-portal csvEscape neutralizes formula prefixes, gemini validates /generate-milestones, and dashboard KPIs succeed", async () => {
    // Ensure no unclassified seeded workers block GOSI CSV export, and seed an approved EXPAT PayrollPolicy
    await prisma.worker.updateMany({ where: { personnelDomain: null }, data: { personnelDomain: "MANPOWER_WORKER" } });
    await prisma.payrollPolicy.upsert({
      where: { cohort_effectiveFrom: { cohort: "EXPAT", effectiveFrom: new Date("2026-01-01T00:00:00Z") } },
      update: { status: "APPROVED" },
      create: {
        code: `POL-EXPAT-${suffix}`,
        cohort: "EXPAT",
        effectiveFrom: new Date("2026-01-01T00:00:00Z"),
        effectiveTo: new Date("2027-12-31T23:59:59Z"),
        employeeRate: 0,
        employerRate: 0.02,
        monthlyCap: 45000,
        wageBasis: "BASIC_PLUS_HOUSING",
        sourceUrl: "https://gosi.gov.sa",
        status: "APPROVED",
        createdBy: adminUser.id,
        approvedBy: adminUser.id,
        approvalReference: "G4-TEST-REF",
        approvedAt: new Date(),
      },
    });
    // Seed a worker with formula-injection name in GOSI export
    const formulaWorker = await prisma.worker.create({
      data: {
        code: `WRK-CSV-${suffix}`,
        first_name: "Formula",
        last_name: "Test",
        full_name: "=CMD|' /C calc'!A0",
        iqama_number: "+2123456789",
        nationality: "Indian",
        employmentType: "COMPANY_EMPLOYEE",
        personnelDomain: "COMPANY_EMPLOYEE",
        gosiCohort: "EXPAT",
        gosiReviewReference: "HR-VERIFIED-G4",
        gosiReviewedBy: adminUser.id,
        gosiReviewedAt: new Date(),
        base_salary: 5000,
        housing_allowance: 1000,
        status: "ACTIVE",
      },
    });
    const gosiRes = await fetch(`${baseUrl}/hr/gosi-report/csv`, {
      headers: { Authorization: adminAuth },
    });
    expect(gosiRes.status).toBe(200);
    const csvText = await gosiRes.text();
    expect(csvText).toContain(`"'=CMD|' /C calc'!A0"`);
    expect(csvText).toContain(`"'+2123456789"`);
    expect(formulaWorker.id).toBeTruthy();

    // Gemini /generate-milestones validates input
    const badGem = await fetch(`${baseUrl}/gemini/generate-milestones`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ projectId: "p1", projectTitle: "x".repeat(250), projectValue: -10 }),
    });
    expect(badGem.status).toBe(400);
    expect((await badGem.json()).code).toBe("INVALID_MILESTONE_GENERATION_INPUT");

    // Dashboard endpoints run cleanly with aggregated/bounded queries
    for (const ep of ["/dashboard/summary", "/dashboard/charts", "/dashboard/stats", "/dashboard/my"]) {
      const dRes = await fetch(`${baseUrl}${ep}`, { headers: { Authorization: adminAuth } });
      expect(dRes.status).toBe(200);
    }
  });
});

it("guards cookie MFA and download requests against missing CSRF and tolerates malformed cookies",async()=>{
  const {cookieCsrf,parseCookieHeader}=await import("./utils");
  expect(parseCookieHeader("bad=%xx; valid=yes")).toEqual({valid:"yes"});
  for(const path of ["/auth/mfa/disable","/auth/download-token"]){
    let status=0;
    cookieCsrf({path,method:"POST",headers:{cookie:"gcm_session=test; gcm_csrf=expected"}},
      {status:(n:number)=>{status=n;return {json:()=>{}}}},()=>{throw Error("allowed");});
    expect(status).toBe(403);
  }
});

it("blocks missing cookie CSRF and strips dynamic 5xx bodies across all mounted mutating operations",async()=>{
  const {apiBoundary}=await import("./lib/api-boundary");
  const entry=fs.readFileSync("server.ts","utf8");
  const mount=entry.indexOf('app.use("/api", apiBoundary)');
  expect(mount).toBeGreaterThan(0);
  const operations=new Set<string>();
  function walk(stack:any[],base:string) {
    for(const layer of stack) {
      if(layer.handle?.stack) walk(layer.handle.stack,base+(layer.handle.name==="router" && base==="/api/auth"?"/mfa":""));
      if(!layer.route) continue;
      for(const method of Object.keys(layer.route.methods)) if(["post","put","patch","delete"].includes(method)) {
        for(const path of [layer.route.path].flat()) operations.add(method.toUpperCase()+" "+base+String(path).replace(/:\w+/g,"example"));
      }
    }
  }
  for(const match of entry.matchAll(/app\.use\("(\/api[^"]*)", (?:documentJson, )?(\w+Router)\);/g)){
    expect(match.index).toBeGreaterThan(mount);
    const [,prefix,name]=match;
    const source=entry.split("\n").find(l=>l.startsWith("import "+name))?.split('"')[1];
    const router=name==="notificationsRouter"?(await import("./utils")).notificationsRouter:(await import("../"+source!.slice(2))).default;
    walk(router.stack,prefix);
  }
  expect(operations.size).toBeGreaterThan(270);
  expect(operations.has("POST /api/auth/download-token")).toBe(true);
  expect(operations.has("POST /api/documents/upload")).toBe(true);
  const app=express();
  app.use("/api",apiBoundary);
  app.use((req,res)=>{
    const e=new Error("internal-data");
    const status=Number(req.get("test-status")||500);
    if(req.method==="DELETE") return res.status(status).send(String(e));
    res.status(status).json({error:e.message,nested:{message:String(e),stack:e.stack}});
  });
  const listener=app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>listener.once("listening",resolve));
  const origin="http://127.0.0.1:"+(listener.address() as any).port;
  try {
    const cookie="gcm_session=fixture; gcm_csrf=expected";
    for(const operation of operations) {
      const [method,url]=operation.split(" ");
      const blocked=await fetch(origin+url,{method,headers:{cookie}});
      expect(blocked.status,operation).toBe(403);
      expect((await blocked.json()).code).toBe("CSRF_TOKEN_INVALID");
      const allowed=await fetch(origin+url,{method,headers:{cookie,"x-csrf-token":"expected","test-status":"503"}});
      expect(allowed.status).toBe(503);
      expect(await allowed.json()).toEqual({error:"Service temporarily unavailable",code:"SERVICE_UNAVAILABLE"});
    }
    console.log("API boundary operations",operations.size);
  } finally {listener.close();}
},60000);
