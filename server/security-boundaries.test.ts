import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import net from "net";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import childProcess from "child_process";
import jwt from "jsonwebtoken";
import {
  ROLES,
  ROLE_ALIASES,
  normalizeRole,
  hasPermission,
  shouldMask,
  canAccessExecutiveDashboard,
} from "../src/lib/erp-engines";
import {
  ERROR_RECOVERY_STORAGE_KEY,
  MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB,
  consumeAutoRecoveryBudget,
  type ErrorRecoveryStorageLike,
} from "../src/components/ErrorBoundary";
import {
  resolveServerListenConfig,
  parseValidPort,
  ServerCliConfigError,
} from "./lib/server-cli";
import { prisma, authenticateToken, maskEntity } from "./utils";
import authRouter from "./routes/auth";
import payrollRouter from "./routes/payroll";
import manpowerRouter from "./routes/manpower";
import adminRouter from "./routes/admin";
import clientsRouter from "./routes/clients";

const JWT_SECRET = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

function sha256File(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function buildPreviewChildEnv(dbPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.JWT_SECRET;
  delete env.CRON_SECRET;
  delete env.K_SERVICE;
  delete env.K_CONFIGURATION;
  delete env.K_REVISION;
  delete env.APP_URL;
  delete env.PORT;
  env.NODE_ENV = "production";
  env.GCM_ALLOW_EPHEMERAL_PREVIEW = "true";
  env.DATABASE_URL = `file:${dbPath}`;
  return env;
}

function getFreePort(host = "127.0.0.1"): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttpStatus(
  url: string,
  expectedStatus: number,
  timeoutMs = 25000
): Promise<{ status: number; body: string }> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      const body = await res.text();
      if (res.status === expectedStatus) {
        return { status: res.status, body };
      }
      lastErr = new Error(`Got status ${res.status}: ${body.slice(0, 200)}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url} -> HTTP ${expectedStatus}: ${String(lastErr)}`);
}

async function waitForPortClosed(port: number, host = "127.0.0.1", timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const canBind = await new Promise<boolean>((resolve) => {
      const srv = net.createServer();
      srv.once("error", () => resolve(false));
      srv.listen(port, host, () => {
        srv.close(() => resolve(true));
      });
    });
    if (canBind) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Port ${host}:${port} remained occupied after ${timeoutMs}ms`);
}

async function stopChildProcess(child: childProcess.ChildProcess | null, timeoutMs = 10000): Promise<number | null> {
  if (!child) return null;
  if (child.exitCode !== null || child.signalCode !== null) {
    return child.exitCode;
  }
  return await new Promise<number | null>((resolve) => {
    let settled = false;
    const finish = (code: number | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(killTimer);
        resolve(code);
      }
    };
    child.once("exit", (code) => finish(code));
    try {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
      }
    } catch {
      // ignore
    }
    const killTimer = setTimeout(() => {
      try {
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            child.kill("SIGKILL");
          }
        }
      } catch {
        // ignore
      }
      finish(child.exitCode);
    }, timeoutMs);
  });
}

function createMemoryStorage(initial: Record<string, string> = {}): ErrorRecoveryStorageLike {
  const store: Record<string, string> = { ...initial };
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string) {
      store[key] = String(value);
    },
  };
}

// An opaque identifier can randomly contain the same digits as a payroll fixture.
// Exclude only complete UUIDs in ID fields. Retain nested amounts, notes and numeric IDs.
function payrollLeakSurface(payload: unknown) {
  return JSON.stringify(payload, (key, value) => {
    const identifier = key === "id" || key.endsWith("_id") || key.endsWith("Id");
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return identifier && typeof value === "string" && uuid.test(value) ? "[uuid]" : value;
  });
}

it("distinguishes UUID digits from real payroll values, including nested and textual amounts", () => {
  const id = "8cf8f137-d940-4849-9944-899193e061a3";
  expect(payrollLeakSurface({contract_id:id, rows:[{workerId:id}]})).not.toContain("9919");
  for (const row of [{netSalary:9919}, {notes:"SAR 9919.00"}, {id:"9919"}, {amount:id}]) {
    expect(payrollLeakSurface({contract_id:id, rows:[row]})).toContain("9919");
  }
});

describe("Security Boundaries — Reconciled Revision 19/20 Safeguards", () => {
  describe("1. Exact Role Aliases & Fail-Closed Normalization", () => {
    it("1a. Maps canonical roles and documented exact aliases only; rejects MD/EXECUTIVE substring traps and malformed inputs", () => {
      // All 17 canonical roles normalize to themselves
      for (const role of ROLES) {
        expect(normalizeRole(role)).toBe(role);
        expect(normalizeRole(`  ${role.toLowerCase()}  `)).toBe(role);
      }

      // Documented exact aliases
      expect(ROLE_ALIASES["MD"]).toBe("MD / Executive Director");
      expect(normalizeRole("MD")).toBe("MD / Executive Director");
      expect(normalizeRole("md/executive director")).toBe("MD / Executive Director");
      expect(normalizeRole("Executive   Director")).toBe("MD / Executive Director");
      expect(normalizeRole("Managing Director")).toBe("MD / Executive Director");
      expect(normalizeRole("HR/Payroll")).toBe("HR / Payroll");
      expect(normalizeRole("hr")).toBe("HR / Payroll");
      expect(normalizeRole("PAYROLL")).toBe("HR / Payroll");

      // Substring traps, unknown roles, malformed inputs, prototype keys MUST return null and zero privileges
      const rejectedInputs: unknown[] = [
        "Executive Assistant",
        "Account Executive",
        "Sales Executive",
        "MD Trainee",
        "md-intern",
        "CMD Operator",
        "NotExecutive",
        "Admin Assistant",
        "Super Admin",
        "Contractor",
        "",
        "   ",
        null,
        undefined,
        42,
        {},
        "__proto__",
        "constructor",
        "toString",
      ];

      for (const badRole of rejectedInputs) {
        expect(normalizeRole(badRole), `Expected null for ${String(badRole)}`).toBeNull();
        expect(hasPermission(badRole as any, "admin", "view")).toBe(false);
        expect(hasPermission(badRole as any, "payroll", "view")).toBe(false);
        expect(hasPermission(badRole as any, "dashboard", "view")).toBe(false);
        expect(canAccessExecutiveDashboard(badRole as any)).toBe(false);
        expect(shouldMask(badRole as any, "payroll_salaries")).toBe(true);
        expect(shouldMask(badRole as any, "finance_totals")).toBe(true);
        expect(shouldMask(badRole as any, "procurement_costs")).toBe(true);
      }
    });
  });

  describe("2. Live API Enforcement: Unknown DB Roles & Recursive Compensation Masking", () => {
    let server: http.Server;
    let baseUrl = "";
    const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
    const createdUserIds: string[] = [];
    const tokens: Record<string, string> = {};
    let createdClientId = "";
    let createdContractId = "";
    let createdRequirementId = "";
    let createdRequirementLineId = "";
    let createdWorkerId = "";
    let createdBatchId = "";
    let createdGroupId = "";
    let createdGroupWorkerId = "";
    let createdAssignmentId = "";

    beforeAll(async () => {
      const app = express();
      app.use(express.json());
      app.use("/api/auth", authRouter);
      app.use((req, res, next) => {
        if (!req.path.startsWith("/api") || req.path.startsWith("/api/auth")) return next();
        return authenticateToken(req, res, next);
      });
      app.use("/api/payroll", payrollRouter);
      app.use("/api/manpower", manpowerRouter);
      app.use("/api/admin", adminRouter);
      app.use("/api/clients", clientsRouter);

      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          const port = typeof addr === "object" && addr ? addr.port : 0;
          baseUrl = `http://127.0.0.1:${port}`;
          resolve();
        });
      });

      const userSpecs = [
        { key: "unknownExec", dbRole: "Executive Assistant", jwtRole: "Admin" },
        { key: "unknownMd", dbRole: "MD Trainee", jwtRole: "MD / Executive Director" },
        { key: "viewer", dbRole: "Viewer", jwtRole: "Viewer" },
        { key: "reportsUser", dbRole: "Reports User", jwtRole: "Reports User" },
        { key: "manpowerMgr", dbRole: "Manpower Manager", jwtRole: "Manpower Manager" },
        { key: "hrPayroll", dbRole: "HR / Payroll", jwtRole: "HR / Payroll" },
        { key: "financeMgr", dbRole: "Finance Manager", jwtRole: "Finance Manager" },
        { key: "admin", dbRole: "Admin", jwtRole: "Admin" },
      ];

      for (const spec of userSpecs) {
        const u = await prisma.user.create({
          data: {
            email: `secbound-${spec.key}-${suffix}@gcm.local`,
            name: `SecBound ${spec.key}`,
            passwordHash: "not-used-jwt-test",
            role: spec.dbRole,
            isActive: true,
          },
        });
        createdUserIds.push(u.id);
        tokens[spec.key] = jwt.sign(
          { id: u.id, email: u.email, name: u.name, role: spec.jwtRole },
          JWT_SECRET,
          { expiresIn: "1h" }
        );
      }

      // Seed worker with distinctive non-trivial compensation sentinels
      const worker = await prisma.worker.create({
        data: {
          personnelDomain: "MANPOWER_WORKER",
          code: `WRK-${suffix}`,
          first_name: "Tariq",
          last_name: "Sentinel",
          full_name: `Tariq Sentinel ${suffix}`,
          trade: "Electrician",
          status: "ACTIVE",
          base_salary: 7432.5,
          hourly_rate: 41.25,
          overtime_rate: 61.88,
          housing_allowance: 1475.5,
          transportation_allowance: 625.25,
          other_allowances: 385.75,
        },
      });
      createdWorkerId = worker.id;

      const batch = await prisma.payrollBatch.create({
        data: {
          code: `PAY-SB-${suffix}`,
          name: `Security Boundary Batch ${suffix}`,
          status: "APPROVED",
          totalAmount: 9919.0,
          payslips: {
            create: [
              {
                code: `SLP-SB-${suffix}`,
                workerId: worker.id,
                regularHours: 160,
                overtimeHours: 10,
                basicSalary: 7432.5,
                overtimeSalary: 618.8,
                allowances: 2486.5,
                deductions: 118.8,
                netSalary: 9919.0,
                status: "APPROVED",
              },
            ],
          },
        },
      });
      createdBatchId = batch.id;

      const client = await prisma.client.create({
        data: {
          code: `CL-SB-${suffix}`,
          name: `SecBound Client ${suffix}`,
          status: "ACTIVE",
        },
      });
      createdClientId = client.id;

      const contract = await prisma.contract.create({
        data: {
          code: `CON-SB-${suffix}`,
          title: `SecBound Contract ${suffix}`,
          clientId: client.id,
          value: 250000,
          status: "ACTIVE",
        },
      });
      createdContractId = contract.id;

      const now = new Date();
      const reqRec = await prisma.manpowerRequirement.create({
        data: {
          code: `REQ-SB-${suffix}`,
          client_id: client.id,
          contract_id: contract.id,
          request_title: `SecBound Requirement ${suffix}`,
          request_date: now,
          required_start_date: now,
          requested_by: "test-admin",
          status: "ACTIVE",
        },
      });
      createdRequirementId = reqRec.id;

      const reqLine = await prisma.manpowerRequirementLine.create({
        data: {
          code: `REQL-SB-${suffix}`,
          manpower_requirement_id: reqRec.id,
          trade: "Electrician",
          required_quantity: 1,
          remaining_quantity: 0,
          start_date: now,
        },
      });
      createdRequirementLineId = reqLine.id;

      const group = await prisma.deploymentGroup.create({
        data: {
          code: `DG-SB-${suffix}`,
          name: `SecBound Group ${suffix}`,
          client_id: client.id,
          contract_id: contract.id,
          manpower_requirement_id: reqRec.id,
          start_date: now,
          created_by: "test-admin",
          status: "ACTIVE",
        },
      });
      createdGroupId = group.id;

      const groupWorker = await prisma.deploymentGroupWorker.create({
        data: {
          code: `DGW-SB-${suffix}`,
          manpower_requirement_id: reqRec.id,
          deployment_group_id: group.id,
          worker_id: worker.id,
          manpower_requirement_line_id: reqLine.id,
          trade: "Electrician",
          client_regular_rate: 95.5,
          client_overtime_rate: 143.25,
          worker_regular_cost_rate: 41.25,
          worker_overtime_cost_rate: 61.88,
          start_date: now,
          added_by: "test-admin",
        },
      });
      createdGroupWorkerId = groupWorker.id;

      const assignment = await prisma.workerAssignment.create({
        data: {
          code: `WA-SB-${suffix}`,
          worker_id: worker.id,
          manpower_requirement_id: reqRec.id,
          manpower_requirement_line_id: reqLine.id,
          deployment_group_id: group.id,
          start_date: now,
          status: "ACTIVE",
        },
      });
      createdAssignmentId = assignment.id;
    });

    afterAll(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      try {
        if (createdAssignmentId) await prisma.workerAssignment.deleteMany({ where: { id: createdAssignmentId } });
        if (createdGroupWorkerId) await prisma.deploymentGroupWorker.deleteMany({ where: { id: createdGroupWorkerId } });
        if (createdGroupId) await prisma.deploymentGroup.deleteMany({ where: { id: createdGroupId } });
        if (createdRequirementLineId) await prisma.manpowerRequirementLine.deleteMany({ where: { id: createdRequirementLineId } });
        if (createdRequirementId) await prisma.manpowerRequirement.deleteMany({ where: { id: createdRequirementId } });
        if (createdContractId) await prisma.contract.deleteMany({ where: { id: createdContractId } });
        if (createdClientId) await prisma.client.deleteMany({ where: { id: createdClientId } });
        if (createdBatchId) {
          await prisma.payslip.deleteMany({ where: { batchId: createdBatchId } });
          await prisma.payrollBatch.deleteMany({ where: { id: createdBatchId } });
        }
        if (createdWorkerId) await prisma.worker.deleteMany({ where: { id: createdWorkerId } });
        if (createdUserIds.length > 0) {
          await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        }
      } catch {
        // best-effort cleanup
      }
    });

    it("2a. Unknown live DB roles ('Executive Assistant', 'MD Trainee') are denied with 403 INVALID_USER_ROLE even with stale Admin JWT claims", async () => {
      const protectedEndpoints = [
        "/api/admin/users",
        "/api/payroll/batches",
        "/api/manpower/workers",
        "/api/clients",
      ];

      for (const userKey of ["unknownExec", "unknownMd"]) {
        for (const ep of protectedEndpoints) {
          const res = await fetch(`${baseUrl}${ep}`, {
            headers: { Authorization: `Bearer ${tokens[userKey]}` },
          });
          expect(res.status, `${userKey} -> ${ep}`).toBe(403);
          const body = await res.json();
          expect(body.code).toBe("INVALID_USER_ROLE");
        }

        // Also denied when requesting a scoped download token
        const dlRes = await fetch(`${baseUrl}/api/auth/download-token`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokens[userKey]}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ resourcePath: "/api/payroll/payslips/test/pdf" }),
        });
        expect(dlRes.status).toBe(403);
        const dlBody = await dlRes.json();
        expect(dlBody.code).toBe("INVALID_USER_ROLE");
      }
    });

    it("2b. Recursive maskEntity masks deeply nested worker compensation including overtime_rate and handles cyclic object graphs safely", () => {
      const workerObj: any = {
        id: "w-1",
        full_name: "Tariq",
        base_salary: 7432.5,
        hourly_rate: 41.25,
        overtime_rate: 61.88,
        housing_allowance: 1475.5,
        transportation_allowance: 625.25,
        other_allowances: 385.75,
        worker_regular_cost_rate: 41.25,
        worker_overtime_cost_rate: 61.88,
      };
      const cyclicContainer: any = {
        batch: {
          totalAmount: 9919,
          payslips: [
            {
              basicSalary: 7432.5,
              overtimeSalary: 618.8,
              allowances: 2486.5,
              deductions: 118.8,
              netSalary: 9919,
              worker: workerObj,
            },
          ],
        },
      };
      cyclicContainer.self = cyclicContainer;

      const masked = maskEntity(cyclicContainer, "Viewer");
      expect(masked.batch.totalAmount).toBe("Restricted");
      expect(masked.batch.payslips[0].basicSalary).toBe("Restricted");
      expect(masked.batch.payslips[0].overtimeSalary).toBe("Restricted");
      expect(masked.batch.payslips[0].allowances).toBe("Restricted");
      expect(masked.batch.payslips[0].deductions).toBe("Restricted");
      expect(masked.batch.payslips[0].netSalary).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.base_salary).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.hourly_rate).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.overtime_rate).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.housing_allowance).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.transportation_allowance).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.other_allowances).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.worker_regular_cost_rate).toBe("Restricted");
      expect(masked.batch.payslips[0].worker.worker_overtime_cost_rate).toBe("Restricted");

      // Authorized role preserves exact numbers
      const unmasked = maskEntity(cyclicContainer, "HR / Payroll");
      expect(unmasked.batch.payslips[0].worker.overtime_rate).toBe(61.88);
      expect(unmasked.batch.payslips[0].worker.base_salary).toBe(7432.5);
    });

    it("2c. Restricted payroll and manpower API responses contain zero raw compensation values while authorized roles retain exact values", async () => {
      const sentinelValues = [
        "7432.5",
        "41.25",
        "61.88",
        "1475.5",
        "625.25",
        "385.75",
        "618.8",
        "2486.5",
        "9919",
      ];

      // Restricted roles on /api/payroll/batches (Viewer, Reports User)
      for (const restrictedKey of ["viewer", "reportsUser"]) {
        const res = await fetch(`${baseUrl}/api/payroll/batches`, {
          headers: { Authorization: `Bearer ${tokens[restrictedKey]}` },
        });
        expect(res.status).toBe(200);
        const batches = await res.json();
        const target = batches.find((b: any) => b.id === createdBatchId);
        expect(target).toBeTruthy();
        expect(target.totalAmount).toBe("Restricted");
        expect(target.payslips[0].worker.base_salary).toBe("Restricted");
        expect(target.payslips[0].worker.hourly_rate).toBe("Restricted");
        expect(target.payslips[0].worker.overtime_rate).toBe("Restricted");
        expect(target.payslips[0].worker.housing_allowance).toBe("Restricted");
        expect(target.payslips[0].worker.transportation_allowance).toBe("Restricted");
        expect(target.payslips[0].worker.other_allowances).toBe("Restricted");
        const serialized = payrollLeakSurface(target);
        for (const sentinel of sentinelValues) {
          expect(serialized, `${restrictedKey} /api/payroll/batches leaked ${sentinel}`).not.toContain(sentinel);
        }
      }

      // Restricted roles on manpower endpoints (Viewer, Reports User, Manpower Manager)
      const manpowerPaths = [
        "/api/manpower/dashboard",
        `/api/manpower/workers?search=${encodeURIComponent(`WRK-${suffix}`)}`,
        `/api/manpower/workers/${createdWorkerId}`,
        `/api/manpower/deployment-groups/${createdGroupId}`,
      ];
      for (const restrictedKey of ["viewer", "reportsUser", "manpowerMgr"]) {
        for (const epPath of manpowerPaths) {
          const res = await fetch(`${baseUrl}${epPath}`, {
            headers: { Authorization: `Bearer ${tokens[restrictedKey]}` },
          });
          expect(res.status, `${restrictedKey} -> ${epPath}`).toBe(200);
          const bodyText = payrollLeakSurface(await res.json());
          for (const sentinel of sentinelValues) {
            expect(bodyText, `${restrictedKey} ${epPath} leaked ${sentinel}`).not.toContain(sentinel);
          }
          expect(bodyText).toContain("Restricted");
        }
      }

      // Authorized payroll roles (HR / Payroll, Finance Manager, Admin) still receive exact compensation values
      for (const authKey of ["hrPayroll", "financeMgr", "admin"]) {
        const payrollRes = await fetch(`${baseUrl}/api/payroll/batches`, {
          headers: { Authorization: `Bearer ${tokens[authKey]}` },
        });
        expect(payrollRes.status).toBe(200);
        const batches = await payrollRes.json();
        const target = batches.find((b: any) => b.id === createdBatchId);
        expect(Number(target.totalAmount)).toBe(9919);
        expect(Number(target.payslips[0].worker.base_salary)).toBe(7432.5);
        expect(Number(target.payslips[0].worker.overtime_rate)).toBe(61.88);
        expect(Number(target.payslips[0].worker.housing_allowance)).toBe(1475.5);

        const workerRes = await fetch(`${baseUrl}/api/manpower/workers/${createdWorkerId}`, {
          headers: { Authorization: `Bearer ${tokens[authKey]}` },
        });
        if (authKey === "financeMgr" || authKey === "hrPayroll") {
          // Finance and HR use payroll-purpose APIs, not the manpower workspace.
          expect(workerRes.status).toBe(403);
        } else {
          expect(workerRes.status).toBe(200);
          const workerBody = await workerRes.json();
          expect(Number(workerBody.overtime_rate)).toBe(61.88);
          expect(Number(workerBody.base_salary)).toBe(7432.5);
        }
      }
    });
  });

  describe("3. SQLite Snapshot Inspection & Failed-Preview API / --verify-only Quarantine", () => {
    it("3a. Snapshot inspection preserves original DB/WAL/SHM/journal evidence without creating or modifying sidecars", async () => {
      const { inspectSqliteApplicationSchema } = await import("./init-env");
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-snapshot-evidence-"));
      try {
        const dbPath = path.join(tmpDir, "evidence.db");
        const walPath = `${dbPath}-wal`;
        const shmPath = `${dbPath}-shm`;
        const journalPath = `${dbPath}-journal`;

        fs.writeFileSync(dbPath, "NOT_A_VALID_SQLITE_FILE_EVIDENCE_001", "utf8");
        fs.writeFileSync(walPath, "WAL_EVIDENCE_BYTES_001", "utf8");
        fs.writeFileSync(shmPath, "SHM_EVIDENCE_BYTES_001", "utf8");
        fs.writeFileSync(journalPath, "JOURNAL_EVIDENCE_BYTES_001", "utf8");

        const beforeHashes = {
          db: sha256File(dbPath),
          wal: sha256File(walPath),
          shm: sha256File(shmPath),
          journal: sha256File(journalPath),
        };
        const beforeEntries = fs.readdirSync(tmpDir).sort();

        const inspection = inspectSqliteApplicationSchema(dbPath);
        expect(inspection.ready).toBe(false);
        expect(inspection.corrupt).toBe(true);
        expect(inspection.reason).toBe("corrupt_sqlite_database");

        // All 4 original evidence files remain byte-for-byte identical, and no extra files were created
        expect(fs.readdirSync(tmpDir).sort()).toEqual(beforeEntries);
        expect(sha256File(dbPath)).toBe(beforeHashes.db);
        expect(sha256File(walPath)).toBe(beforeHashes.wal);
        expect(sha256File(shmPath)).toBe(beforeHashes.shm);
        expect(sha256File(journalPath)).toBe(beforeHashes.journal);

        // Also test a valid WAL-backed SQLite DB without an existing -shm sidecar:
        // inspecting via snapshot must NOT create a -shm file next to the original DB.
        const walOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-snapshot-wal-only-"));
        try {
          const walDbPath = path.join(walOnlyDir, "wal-only.db");
          const builtin = (process as any).getBuiltinModule("node:sqlite");
          const db = new builtin.DatabaseSync(walDbPath);
          db.exec("PRAGMA journal_mode = WAL;");
          db.exec("CREATE TABLE User (id TEXT PRIMARY KEY, lastFailedLoginAt DATETIME);");
          db.exec("CREATE TABLE Account (id TEXT PRIMARY KEY, isControl BOOLEAN);");
          db.exec("CREATE TABLE PayrollBatch (id TEXT PRIMARY KEY, legacyBackfilled BOOLEAN);");
          db.exec("CREATE TABLE PurchaseOrder (id TEXT PRIMARY KEY, createdById TEXT);");
          db.exec("CREATE TABLE SystemSetting (key TEXT PRIMARY KEY);");
          db.exec("CREATE TABLE Client (id TEXT PRIMARY KEY);");
          db.exec("CREATE TABLE NumberingSequence (id TEXT PRIMARY KEY);");
          db.exec("INSERT INTO User (id) VALUES ('u-1');");
          db.close();

          // Ensure no -shm exists before inspection
          if (fs.existsSync(`${walDbPath}-shm`)) {
            fs.unlinkSync(`${walDbPath}-shm`);
          }
          const filesBefore = fs.readdirSync(walOnlyDir).sort();
          const hashBefore = sha256File(walDbPath);

          const walInspection = inspectSqliteApplicationSchema(walDbPath);
          expect(walInspection.ready).toBe(true);
          expect(walInspection.corrupt).toBe(false);
          expect(fs.readdirSync(walOnlyDir).sort()).toEqual(filesBefore);
          expect(sha256File(walDbPath)).toBe(hashBefore);
        } finally {
          fs.rmSync(walOnlyDir, { recursive: true, force: true });
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it("3b. Failed preview DB quarantines /api/* routes (503 PREVIEW_DB_QUARANTINED) and aborts --verify-only without touching original corrupt evidence", async () => {
      const distServerPath = path.join(process.cwd(), "dist", "server.cjs");
      expect(fs.existsSync(distServerPath)).toBe(true);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-quarantine-e2e-"));
      let child: childProcess.ChildProcess | null = null;
      try {
        const corruptDbPath = path.join(tmpDir, "corrupt.db");
        const corruptWalPath = `${corruptDbPath}-wal`;
        fs.writeFileSync(corruptDbPath, "CORRUPT_PREVIEW_EVIDENCE_DO_NOT_TOUCH", "utf8");
        fs.writeFileSync(corruptWalPath, "CORRUPT_WAL_EVIDENCE_DO_NOT_TOUCH", "utf8");

        const beforeDbHash = sha256File(corruptDbPath);
        const beforeWalHash = sha256File(corruptWalPath);
        const beforeFiles = fs.readdirSync(tmpDir).sort();

        const previewEnv = buildPreviewChildEnv(corruptDbPath);

        // 1. --verify-only must abort cleanly with non-zero exit and never open/mutate the corrupt DB
        const verifyRun = childProcess.spawnSync(process.execPath, [distServerPath, "--verify-only"], {
          cwd: process.cwd(),
          env: previewEnv,
          encoding: "utf8",
          timeout: 15000,
        });
        expect(verifyRun.status).not.toBe(0);
        expect(`${verifyRun.stderr}\n${verifyRun.stdout}`).toContain("PREVIEW DB QUARANTINE");
        expect(fs.readdirSync(tmpDir).sort()).toEqual(beforeFiles);
        expect(sha256File(corruptDbPath)).toBe(beforeDbHash);
        expect(sha256File(corruptWalPath)).toBe(beforeWalHash);

        // 2. Live server starts in quarantined state: /health=200, /ready=503, /api/health/ready=503,
        //    and DB-backed /api/* endpoints return 503 PREVIEW_DB_QUARANTINED before auth/Prisma queries
        const port = await getFreePort("127.0.0.1");
        child = childProcess.spawn(
          process.execPath,
          [distServerPath, "--host", "127.0.0.1", "--port", String(port)],
          {
            cwd: process.cwd(),
            detached: true,
            env: previewEnv,
            stdio: ["ignore", "pipe", "pipe"],
          }
        );

        await waitForHttpStatus(`http://127.0.0.1:${port}/health`, 200, 20000);

        const readyRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyRes.status).toBe(503);

        const apiReadyRes = await fetch(`http://127.0.0.1:${port}/api/health/ready`);
        expect(apiReadyRes.status).toBe(503);

        const setupRes = await fetch(`http://127.0.0.1:${port}/api/auth/setup-status`);
        expect(setupRes.status).toBe(503);
        const setupBody = await setupRes.json();
        expect(setupBody.code).toBe("PREVIEW_DB_QUARANTINED");

        const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "admin@gcm.local", password: "test" }),
        });
        expect(loginRes.status).toBe(503);
        const loginBody = await loginRes.json();
        expect(loginBody.code).toBe("PREVIEW_DB_QUARANTINED");

        const clientsRes = await fetch(`http://127.0.0.1:${port}/api/clients`);
        expect(clientsRes.status).toBe(503);
        const clientsBody = await clientsRes.json();
        expect(clientsBody.code).toBe("PREVIEW_DB_QUARANTINED");

        await stopChildProcess(child);
        child = null;
        await waitForPortClosed(port, "127.0.0.1");

        // Evidence files remain untouched byte-for-byte with zero created sidecars
        expect(fs.readdirSync(tmpDir).sort()).toEqual(beforeFiles);
        expect(sha256File(corruptDbPath)).toBe(beforeDbHash);
        expect(sha256File(corruptWalPath)).toBe(beforeWalHash);
      } finally {
        await stopChildProcess(child);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 35000);
  });

  describe("4. Persisted Tab-Wide ErrorBoundary Recovery Cap Across Alternating Builds", () => {
    it("4a. Enforces tab-wide cap across alternating builds (A -> B -> A -> B), migrates legacy payloads, and fails closed on corrupt storage", () => {
      const storage = createMemoryStorage();
      const sigA = "chunk:/assets/Dashboard-A.js";
      const sigB = "chunk:/assets/Dashboard-B.js";

      // Build A attempt 1 -> allowed (tabTotal=1)
      expect(consumeAutoRecoveryBudget(sigA, "build-A", storage)).toBe(true);
      // Build B attempt 1 -> allowed (tabTotal=2)
      expect(consumeAutoRecoveryBudget(sigB, "build-B", storage)).toBe(true);
      // Alternating back to Build A with same sigA -> blocked by per-signature cap even before tab cap
      expect(consumeAutoRecoveryBudget(sigA, "build-A", storage)).toBe(false);
      // Alternating back to Build A with distinct sigB -> allowed (tabTotal=3 == MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB)
      expect(consumeAutoRecoveryBudget(sigB, "build-A", storage)).toBe(true);

      const stored = JSON.parse(storage.getItem(ERROR_RECOVERY_STORAGE_KEY) || "{}");
      expect(stored.tabTotalAttempts).toBe(MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB);
      expect(Object.keys(stored.builds).sort()).toEqual(["build-A", "build-B"]);

      // Alternating back to Build B or rotating to Build C -> blocked by persisted tab-wide cap
      expect(consumeAutoRecoveryBudget(sigA, "build-B", storage)).toBe(false);
      expect(consumeAutoRecoveryBudget("chunk:/assets/Fresh-C.js", "build-C", storage)).toBe(false);

      // Legacy single-build record migration retains prior attempts toward tab-wide cap
      const legacyStorage = createMemoryStorage({
        [ERROR_RECOVERY_STORAGE_KEY]: JSON.stringify({
          buildId: "legacy-build",
          totalAttempts: 2,
          signatures: { "chunk:/assets/Old1.js": 1, "chunk:/assets/Old2.js": 1 },
        }),
      });
      expect(consumeAutoRecoveryBudget("chunk:/assets/New.js", "new-build", legacyStorage)).toBe(true);
      expect(consumeAutoRecoveryBudget("chunk:/assets/New2.js", "new-build", legacyStorage)).toBe(false);

      // Corrupt or tampered storage payloads fail closed (return false)
      for (const badPayload of ["{not-json", JSON.stringify({ builds: { a: { totalAttempts: -1, signatures: {} } }, tabTotalAttempts: 0 })]) {
        const badStorage = createMemoryStorage({ [ERROR_RECOVERY_STORAGE_KEY]: badPayload });
        expect(consumeAutoRecoveryBudget(sigA, "build-A", badStorage)).toBe(false);
      }
    });
  });

  describe("5. Server CLI / Listen Validation, Occupied Port, and Dev/Built Startup & Shutdown", () => {
    it("5a. Validates --port, --port=, -p, --host, --host=, repeated flag precedence, env/default selection, and rejects invalid/missing/fractional/negative/out-of-range inputs", () => {
      // --port VALUE
      expect(resolveServerListenConfig(["node", "server.ts", "--port", "4100"], {})).toEqual({
        port: 4100,
        host: "0.0.0.0",
        portSource: "cli",
        hostSource: "default",
      });

      // --port=VALUE
      expect(resolveServerListenConfig(["node", "server.ts", "--port=4101"], {})).toEqual({
        port: 4101,
        host: "0.0.0.0",
        portSource: "cli",
        hostSource: "default",
      });

      // -p VALUE and -p=VALUE
      expect(resolveServerListenConfig(["node", "server.ts", "-p", "4102"], {})).toEqual({
        port: 4102,
        host: "0.0.0.0",
        portSource: "cli",
        hostSource: "default",
      });
      expect(resolveServerListenConfig(["node", "server.ts", "-p=4103"], {})).toEqual({
        port: 4103,
        host: "0.0.0.0",
        portSource: "cli",
        hostSource: "default",
      });

      // --host VALUE and --host=VALUE
      expect(resolveServerListenConfig(["node", "server.ts", "--host", "127.0.0.1"], {})).toEqual({
        port: 3000,
        host: "127.0.0.1",
        portSource: "default",
        hostSource: "cli",
      });
      expect(resolveServerListenConfig(["node", "server.ts", "--host=localhost", "--port=4104"], {})).toEqual({
        port: 4104,
        host: "localhost",
        portSource: "cli",
        hostSource: "cli",
      });

      // Repeated flags: last valid flag wins; CLI overrides env.PORT
      expect(
        resolveServerListenConfig(
          ["node", "server.ts", "--port", "4100", "-p", "4105", "--port=4106", "--host", "127.0.0.1", "--host=0.0.0.0"],
          { PORT: "9999" }
        )
      ).toEqual({
        port: 4106,
        host: "0.0.0.0",
        portSource: "cli",
        hostSource: "cli",
      });

      // Environment PORT selection and default 3000 fallback
      expect(resolveServerListenConfig(["node", "server.ts"], { PORT: "4200" })).toEqual({
        port: 4200,
        host: "0.0.0.0",
        portSource: "env",
        hostSource: "default",
      });
      expect(resolveServerListenConfig(["node", "server.ts"], {})).toEqual({
        port: 3000,
        host: "0.0.0.0",
        portSource: "default",
        hostSource: "default",
      });

      // Dev nginx proxy PORT=8080 defaults to internal 3000, while production honors PORT=8080
      expect(
        resolveServerListenConfig(["node", "server.ts"], {
          NODE_ENV: "development",
          DEFAULT_APP_PORT: "3000",
          PORT: "8080",
        })
      ).toEqual({
        port: 3000,
        host: "0.0.0.0",
        portSource: "default",
        hostSource: "default",
      });
      expect(
        resolveServerListenConfig(["node", "server.ts"], {
          NODE_ENV: "production",
          DEFAULT_APP_PORT: "3000",
          PORT: "8080",
        })
      ).toEqual({
        port: 8080,
        host: "0.0.0.0",
        portSource: "env",
        hostSource: "default",
      });

      // Invalid, fractional, missing, negative, zero, and out-of-range port values MUST fail explicitly
      const invalidArgvs: string[][] = [
        ["node", "server.ts", "--port"],
        ["node", "server.ts", "-p"],
        ["node", "server.ts", "--port", "--host", "127.0.0.1"],
        ["node", "server.ts", "--port="],
        ["node", "server.ts", "-p="],
        ["node", "server.ts", "--port", "abc"],
        ["node", "server.ts", "--port=3000.5"],
        ["node", "server.ts", "--port", "-1"],
        ["node", "server.ts", "--port=0"],
        ["node", "server.ts", "--port", "65536"],
        ["node", "server.ts", "--port", "999999"],
        ["node", "server.ts", "--port", "3000abc"],
        ["node", "server.ts", "--port", "bad", "--port", "3000"], // earlier invalid flag is NOT silently ignored
        ["node", "server.ts", "--host"],
        ["node", "server.ts", "--host="],
        ["node", "server.ts", "--host", "--port", "3000"],
      ];

      for (const badArgv of invalidArgvs) {
        expect(() => resolveServerListenConfig(badArgv, {}), `Expected throw for ${badArgv.join(" ")}`).toThrow(
          ServerCliConfigError
        );
      }

      // Invalid env PORT also throws explicitly
      expect(() => resolveServerListenConfig(["node", "server.ts"], { PORT: "3000.5" })).toThrow(ServerCliConfigError);
      expect(() => parseValidPort("0", "test")).toThrow(ServerCliConfigError);
      expect(() => parseValidPort("65536", "test")).toThrow(ServerCliConfigError);
    });

    it("5b. Built dist/server.cjs fails fast on invalid CLI port and occupied port, starts cleanly on explicit port/host, and releases listener on SIGTERM", async () => {
      const distServerPath = path.join(process.cwd(), "dist", "server.cjs");
      expect(fs.existsSync(distServerPath)).toBe(true);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-cli-built-"));
      let child: childProcess.ChildProcess | null = null;
      let blocker: net.Server | null = null;

      try {
        const dbPath = path.join(tmpDir, "disposable-built.db");
        const baseEnv = buildPreviewChildEnv(dbPath);

        // 1. Invalid explicit CLI port fails immediately with actionable error (no silent fallback)
        const invalidRun = childProcess.spawnSync(process.execPath, [distServerPath, "--port=3000.5"], {
          cwd: process.cwd(),
          env: baseEnv,
          encoding: "utf8",
          timeout: 15000,
        });
        expect(invalidRun.status).not.toBe(0);
        expect(`${invalidRun.stderr}\n${invalidRun.stdout}`).toContain("[SERVER CONFIG ERROR]");

        // 2. Occupied port produces clear startup failure with non-zero exit
        const occupiedPort = await getFreePort("127.0.0.1");
        blocker = net.createServer();
        await new Promise<void>((resolve, reject) => {
          blocker!.once("error", reject);
          blocker!.listen(occupiedPort, "127.0.0.1", () => resolve());
        });

        const conflictRun = childProcess.spawnSync(
          process.execPath,
          [distServerPath, "--host=127.0.0.1", `--port=${occupiedPort}`],
          {
            cwd: process.cwd(),
            env: baseEnv,
            encoding: "utf8",
            timeout: 20000,
          }
        );
        expect(conflictRun.status).not.toBe(0);
        expect(`${conflictRun.stderr}\n${conflictRun.stdout}`).toContain("[SERVER PORT CONFLICT]");

        await new Promise<void>((resolve) => blocker!.close(() => resolve()));
        blocker = null;

        // 3. Normal startup with repeated flags (-p overridden by --port=), health check, and graceful SIGTERM release
        const freePort = await getFreePort("127.0.0.1");
        const unusedPort = await getFreePort("127.0.0.1");
        child = childProcess.spawn(
          process.execPath,
          [distServerPath, "-p", String(unusedPort), `--port=${freePort}`, "--host=127.0.0.1"],
          {
            cwd: process.cwd(),
            detached: true,
            env: baseEnv,
            stdio: ["ignore", "pipe", "pipe"],
          }
        );

        const health = await waitForHttpStatus(`http://127.0.0.1:${freePort}/health`, 200, 25000);
        expect(health.body).toContain('"status":"alive"');

        const exitCode = await stopChildProcess(child, 10000);
        child = null;
        expect(exitCode).toBe(0);
        await waitForPortClosed(freePort, "127.0.0.1");
      } finally {
        await stopChildProcess(child);
        if (blocker) {
          await new Promise<void>((resolve) => blocker!.close(() => resolve()));
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 45000);

    it("5c. npm run dev starts on explicit CLI port/host with disposable DB, serves /health, and releases listener cleanly on SIGTERM", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-cli-dev-"));
      let child: childProcess.ChildProcess | null = null;
      try {
        const dbPath = path.join(tmpDir, "disposable-dev.db");
        const freePort = await getFreePort("127.0.0.1");

        child = childProcess.spawn(
          "npm",
          ["run", "dev", "--", "--host", "127.0.0.1", "--port", String(freePort)],
          {
            cwd: process.cwd(),
            detached: true,
            env: {
              ...process.env,
              NODE_ENV: "development",
              DISABLE_HMR: "true",
              DATABASE_URL: `file:${dbPath}`,
              JWT_SECRET: "dev-cli-verification-ephemeral-secret-32chars!",
            },
            stdio: ["ignore", "pipe", "pipe"],
          }
        );

        const health = await waitForHttpStatus(`http://127.0.0.1:${freePort}/health`, 200, 30000);
        expect(health.body).toContain('"status":"alive"');

        await stopChildProcess(child, 12000);
        child = null;
        await waitForPortClosed(freePort, "127.0.0.1");
      } finally {
        await stopChildProcess(child);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 50000);
  });
});
