// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import {gosiFixture,seedPayrollPolicyFixtures} from "./lib/test-payroll-policy";
import "./test-env-setup";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess, { spawn, ChildProcess } from "child_process";
import { createRequire } from "module";
import jwt from "jsonwebtoken";
import { PrismaClient } from "@prisma/client";
import { hasPermission, shouldMask } from "../src/lib/erp-engines";
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
  DisposablePostgresServer,
} from "./lib/pglite-tcp-server";
import { ensurePlatformNativePostgresClient } from "../scripts/generate-postgres-client";

const TEST_JWT_SECRET = "task3-manpower-output-security-jwt-secret-key-2026-32bytes";

const REQUIRED_ROLES = [
  "Supervisor",
  "Manpower Manager",
  "HR / Payroll",
  "Finance Manager",
  "Viewer",
  "Admin",
  "System Admin",
] as const;

type RequiredRole = (typeof REQUIRED_ROLES)[number];

interface SpawnedWorker {
  proc: ChildProcess;
  apiBaseUrl: string;
  pid: number;
  getLogs: () => string;
  stop: () => Promise<void>;
}

interface RoleUser {
  id: string;
  email: string;
  name: string;
  role: RequiredRole;
  authHeader: string;
}

interface DbHarness {
  engine: "SQLITE" | "EMBEDDED_POSTGRES_PGLITE";
  client: any;
  dbUrl: string;
  worker1: SpawnedWorker;
  worker2: SpawnedWorker;
  users: Record<RequiredRole, RoleUser>;
  cleanup: () => Promise<void>;
}

interface SeededGroupFixture {
  clientId: string;
  contractId: string;
  mprId: string;
  mprLineId: string;
  dgId: string;
  workers: Array<{
    id: string;
    code: string;
    waId: string;
    dgwId: string;
    baseSalary: number;
    hourlyRate: number;
    overtimeRate: number;
    housingAllowance: number;
    transportAllowance: number;
    clientRegRate: number;
    clientOtRate: number;
    regHours: number;
    otHours: number;
  }>;
}

function signAuthHeader(user: { id: string; email: string; name: string; role: string }) {
  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    TEST_JWT_SECRET,
    { expiresIn: "1h" }
  );
  return `Bearer ${token}`;
}

function createDisposableSqliteDb(prefix: string): {
  dir: string;
  dbPath: string;
  dbUrl: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  try {
    const dbPath = path.join(dir, "manpower-security-test.db");
    const tempSchemaPath = path.join(dir, "schema.prisma");
    const baseSchema = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const rewritten = baseSchema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, `url = "file:${dbPath}"`);
    fs.writeFileSync(tempSchemaPath, rewritten, "utf8");

    const localPrismaBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "prisma.cmd" : "prisma"
    );
    const useDirectBin = fs.existsSync(localPrismaBin);
    childProcess.execFileSync(
      useDirectBin ? localPrismaBin : "npx",
      useDirectBin
        ? ["db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath]
        : ["prisma", "db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
        stdio: "pipe",
      }
    );

    return {
      dir,
      dbPath,
      dbUrl: `file:${dbPath}`,
      cleanup: () => {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    throw err;
  }
}

function spawnManpowerWorker(databaseUrl: string, instanceName: string): Promise<SpawnedWorker> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-manpower-worker.ts");
    const localTsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );
    const cmd = fs.existsSync(localTsxBin) ? localTsxBin : "npx";
    const args = fs.existsSync(localTsxBin) ? [workerScript] : ["tsx", workerScript];

    const proc = spawn(cmd, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        JWT_SECRET: TEST_JWT_SECRET,
        CRON_SECRET: "task3-manpower-output-cron-secret-2026-32bytes",
        WORKER_INSTANCE_ID: instanceName,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let resolved = false;

    const getLogs = () => `[${instanceName} pid=${proc.pid}]\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(new Error(`Worker ${instanceName} startup timed out.\n${getLogs()}`));
      }
    }, 20000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
    });

    proc.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString();
      const match = stdoutBuf.match(/READY:(\d+):(\d+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({
          proc,
          apiBaseUrl: `http://127.0.0.1:${Number(match[1])}/api`,
          pid: Number(match[2]),
          getLogs,
          stop: () =>
            new Promise<void>((resStop) => {
              if (proc.killed || proc.exitCode !== null) return resStop();
              proc.once("exit", () => resStop());
              proc.kill("SIGTERM");
              setTimeout(() => {
                if (proc.exitCode === null) proc.kill("SIGKILL");
                resStop();
              }, 2500).unref();
            }),
        });
      }
    });

    proc.once("exit", (code, signal) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(new Error(`Worker ${instanceName} exited early (code=${code}, signal=${signal}).\n${getLogs()}`));
      }
    });
  });
}

async function seedRoleUsers(client: any): Promise<Record<RequiredRole, RoleUser>> {
  const entries: Array<{ role: RequiredRole; email: string; name: string }> = [
    { role: "Supervisor", email: "supervisor.t3@gcm.test", name: "Hassan Site Supervisor" },
    { role: "Manpower Manager", email: "manpower.t3@gcm.test", name: "Saad Manpower Manager" },
    { role: "HR / Payroll", email: "hr.t3@gcm.test", name: "Noura HR Payroll" },
    { role: "Finance Manager", email: "finance.t3@gcm.test", name: "Ibrahim Finance Manager" },
    { role: "Viewer", email: "viewer.t3@gcm.test", name: "Audit Guest Viewer" },
    { role: "Admin", email: "admin.t3@gcm.test", name: "Tariq ERP Admin" },
    { role: "System Admin", email: "sysadmin.t3@gcm.test", name: "Abdullah System Admin" },
  ];

  const out = {} as Record<RequiredRole, RoleUser>;
  for (const e of entries) {
    const u = await client.user.create({
      data: {
        email: e.email,
        name: e.name,
        role: e.role,
        passwordHash: "hashed-password",
        isActive: true,
      },
    });
    out[e.role] = {
      id: u.id,
      email: u.email,
      name: u.name,
      role: e.role,
      authHeader: signAuthHeader({ id: u.id, email: u.email, name: u.name, role: u.role }),
    };
  }
  return out;
}

async function seedDeploymentGroupFixture(
  client: any,
  tag: string,
  creatorId: string,
  options?: {
    workDate?: Date;
    workers?: Array<{
      baseSalary: number;
      hourlyRate: number;
      overtimeRate: number;
      housingAllowance: number;
      transportAllowance: number;
      clientRegRate: number;
      clientOtRate: number;
      regHours: number;
      otHours: number;
    }>;
  }
): Promise<SeededGroupFixture> {
  const workDate = options?.workDate ?? new Date("2026-11-10T00:00:00.000Z");
  const workerSpecs = options?.workers ?? [
    {
      baseSalary: 74319,
      hourlyRate: 47.25,
      overtimeRate: 71.5,
      housingAllowance: 13579,
      transportAllowance: 64321,
      clientRegRate: 133.75,
      clientOtRate: 199.5,
      regHours: 16,
      otHours: 4,
    },
    {
      baseSalary: 58937,
      hourlyRate: 38.75,
      overtimeRate: 59.25,
      housingAllowance: 11239,
      transportAllowance: 51743,
      clientRegRate: 118.25,
      clientOtRate: 174.5,
      regHours: 12,
      otHours: 2,
    },
  ];

  const cl = await client.client.create({
    data: {
      code: `CL-T3-${tag}`,
      name: `Client ${tag}`,
      type: "CLIENT",
      status: "ACTIVE",
    },
  });

  const con = await client.contract.create({
    data: {
      code: `CON-T3-${tag}`,
      clientId: cl.id,
      title: `Contract ${tag}`,
      value: 950000,
      type: "Manpower",
      status: "ACTIVE",
    },
  });

  await seedPayrollPolicyFixtures(client);
  const project = await client.project.create({data:{code:`PRJ-T3-${tag}`,title:`Assigned output fixture ${tag}`,clientId:cl.id,contractId:con.id}});
  for(const u of await client.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await client.projectMembership.create({data:{userId:u.id,projectId:project.id,assignedBy:creatorId}});
  const mpr = await client.manpowerRequirement.create({
    data: {
      code: `MPR-T3-${tag}`,
      project_id: project.id,
      client_id: cl.id,
      contract_id: con.id,
      site_location: `Site ${tag}`,
      request_title: `Manpower Requirement ${tag}`,
      request_date: workDate,
      required_start_date: workDate,
      requested_by: creatorId,
      status: "ACTIVE",
    },
  });

  const mprLine = await client.manpowerRequirementLine.create({
    data: {
      code: `MPRL-T3-${tag}`,
      manpower_requirement_id: mpr.id,
      trade: "Industrial Welder",
      required_quantity: workerSpecs.length,
      client_regular_rate: workerSpecs[0].clientRegRate,
      client_overtime_rate: workerSpecs[0].clientOtRate,
      default_worker_cost_rate: workerSpecs[0].hourlyRate,
      start_date: workDate,
    },
  });

  const dg = await client.deploymentGroup.create({
    data: {
      code: `DG-T3-${tag}`,
      manpower_requirement_id: mpr.id,
      name: `Deployment Squad ${tag}`,
      client_id: cl.id,
      contract_id: con.id,
      site_location: `Site ${tag}`,
      start_date: workDate,
      created_by: creatorId,
      status: "ACTIVE",
    },
  });

  const seededWorkers: SeededGroupFixture["workers"] = [];

  for (let i = 0; i < workerSpecs.length; i++) {
    const spec = workerSpecs[i];
    const w = await client.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER",
        ...gosiFixture(), code: `WRK-T3-${tag}-${i + 1}`,
        first_name: `Worker${i + 1}`,
        last_name: tag,
        full_name: `Worker${i + 1} ${tag}`,
        trade: "Industrial Welder",
        status: "ACTIVE",
        base_salary: spec.baseSalary,
        hourly_rate: spec.hourlyRate,
        overtime_rate: spec.overtimeRate,
        housing_allowance: spec.housingAllowance,
        transportation_allowance: spec.transportAllowance,
      },
    });

    const wa = await client.workerAssignment.create({
      data: {
        code: `WA-T3-${tag}-${i + 1}`,
        worker_id: w.id,
        manpower_requirement_id: mpr.id,
        manpower_requirement_line_id: mprLine.id,
        deployment_group_id: dg.id,
        client_id: cl.id,
        contract_id: con.id,
        start_date: workDate,
        status: "ACTIVE",
      },
    });

    const dgw = await client.deploymentGroupWorker.create({
      data: {
        code: `DGW-T3-${tag}-${i + 1}`,
        manpower_requirement_id: mpr.id,
        manpower_requirement_line_id: mprLine.id,
        deployment_group_id: dg.id,
        worker_id: w.id,
        worker_assignment_id: wa.id,
        trade: "Industrial Welder",
        client_regular_rate: spec.clientRegRate,
        client_overtime_rate: spec.clientOtRate,
        worker_regular_cost_rate: spec.hourlyRate,
        worker_overtime_cost_rate: spec.overtimeRate,
        start_date: workDate,
        added_by: creatorId,
        status: "ACTIVE",
      },
    });

    await client.attendance.create({
      data: {
        code: `ATT-T3-${tag}-${i + 1}`,
        manpower_requirement_id: mpr.id,
        deployment_group_id: dg.id,
        worker_assignment_id: wa.id,
        worker_id: w.id,
        work_date: workDate,
        attendance_status: "PRESENT",
        regular_hours: spec.regHours,
        overtime_hours: spec.otHours,
        site_location: `Site ${tag}`,
        created_by: creatorId,
      },
    });

    seededWorkers.push({
      id: w.id,
      code: w.code,
      waId: wa.id,
      dgwId: dgw.id,
      ...spec,
    });
  }

  return {
    clientId: cl.id,
    contractId: con.id,
    mprId: mpr.id,
    mprLineId: mprLine.id,
    dgId: dg.id,
    workers: seededWorkers,
  };
}

const SALARY_KEYS = new Set([
  "hourly_rate",
  "overtime_rate",
  "base_salary",
  "housing_allowance",
  "transportation_allowance",
  "other_allowances",
  "worker_regular_cost_rate",
  "worker_overtime_cost_rate",
  "hourly_cost_rate",
  "overtime_cost_rate",
  "total_cost",
  "payroll_amount",
  "gross_pay_amount",
  "calculated_cost_amount",
  "regular_cost_amount",
  "overtime_cost_amount",
  "allowances_amount",
  "deductions_amount",
]);

const BILLING_KEYS = new Set([
  "client_regular_rate",
  "client_overtime_rate",
  "billing_rate",
  "billing_amount",
  "total_billable_amount",
  "total_billing",
  "amount",
  "vatAmount",
  "totalAmount",
  "calculated_billing_amount",
]);

function collectFieldValues(obj: any, keySet: Set<string>, pathPrefix = ""): Array<{ path: string; key: string; value: any }> {
  const hits: Array<{ path: string; key: string; value: any }> = [];
  if (!obj || typeof obj !== "object") return hits;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      hits.push(...collectFieldValues(item, keySet, `${pathPrefix}[${idx}]`));
    });
    return hits;
  }
  for (const [k, v] of Object.entries(obj)) {
    const curPath = pathPrefix ? `${pathPrefix}.${k}` : k;
    if (keySet.has(k)) {
      hits.push({ path: curPath, key: k, value: v });
    }
    if (v && typeof v === "object") {
      hits.push(...collectFieldValues(v, keySet, curPath));
    }
  }
  return hits;
}

function containsNumericSentinel(serialized: string, num: number): boolean {
  const escaped = String(num).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tokenRegex = new RegExp(`(?:^|[^a-zA-Z0-9_.-])${escaped}(?=$|[^a-zA-Z0-9_.-])`);
  return tokenRegex.test(serialized);
}

function assertRoleMaskingCompliance(
  payload: any,
  role: RequiredRole,
  sentinelSalaryNumbers: number[],
  sentinelBillingNumbers: number[],
  contextLabel: string
) {
  const salaryHits = collectFieldValues(payload, SALARY_KEYS);
  const billingHits = collectFieldValues(payload, BILLING_KEYS);
  const serialized = JSON.stringify(payload);

  if (shouldMask(role, "payroll_salaries")) {
    for (const h of salaryHits) {
      expect(
        h.value,
        `[${contextLabel}] role=${role} leaked salary field ${h.path}=${JSON.stringify(h.value)}`
      ).toBe("Restricted");
    }
    for (const num of sentinelSalaryNumbers) {
      expect(
        containsNumericSentinel(serialized, num),
        `[${contextLabel}] role=${role} leaked raw salary sentinel ${num} in JSON`
      ).toBe(false);
    }
  } else {
    for (const h of salaryHits) {
      expect(
        h.value,
        `[${contextLabel}] authorized role=${role} should retain numeric salary field ${h.path}`
      ).not.toBe("Restricted");
    }
  }

  if (shouldMask(role, "finance_totals")) {
    for (const h of billingHits) {
      expect(
        h.value,
        `[${contextLabel}] role=${role} leaked billing field ${h.path}=${JSON.stringify(h.value)}`
      ).toBe("Restricted");
    }
    for (const num of sentinelBillingNumbers) {
      expect(
        containsNumericSentinel(serialized, num),
        `[${contextLabel}] role=${role} leaked raw billing sentinel ${num} in JSON`
      ).toBe(false);
    }
  } else {
    for (const h of billingHits) {
      expect(
        h.value,
        `[${contextLabel}] authorized role=${role} should retain numeric billing field ${h.path}`
      ).not.toBe("Restricted");
    }
  }
}

async function installAbortTrigger(
  harness: DbHarness,
  triggerName: string,
  tableName: string
) {
  if (harness.engine === "SQLITE") {
    await harness.client.$executeRawUnsafe(
      `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "${tableName}" BEGIN SELECT abs(-9223372036854775808) /* SIMULATED_DB_FAILURE_${tableName} */; END;`
    );
  } else {
    const fnName = `${triggerName}_fn`;
    await harness.client.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'SIMULATED_DB_FAILURE_${tableName}'; END; $$ LANGUAGE plpgsql;`
    );
    await harness.client.$executeRawUnsafe(
      `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "${tableName}" FOR EACH ROW EXECUTE FUNCTION "${fnName}"();`
    );
  }
}

async function dropAbortTrigger(
  harness: DbHarness,
  triggerName: string,
  tableName: string
) {
  if (harness.engine === "SQLITE") {
    await harness.client.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${triggerName}";`);
  } else {
    const fnName = `${triggerName}_fn`;
    await harness.client.$executeRawUnsafe(
      `DROP TRIGGER IF EXISTS "${triggerName}" ON "${tableName}";`
    );
    await harness.client.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fnName}"();`);
  }
}

async function createSqliteHarness(): Promise<DbHarness> {
  const sqlite = createDisposableSqliteDb("task3-manpower-sqlite");
  const client = new PrismaClient({
    datasources: { db: { url: sqlite.dbUrl } },
    log: ["error"],
  });
  await client.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
  await client.$queryRawUnsafe("PRAGMA busy_timeout = 15000;");
  const users = await seedRoleUsers(client);
  const worker1 = await spawnManpowerWorker(sqlite.dbUrl, "sqlite-manpower-w1");
  const worker2 = await spawnManpowerWorker(sqlite.dbUrl, "sqlite-manpower-w2");
  return {
    engine: "SQLITE",
    client,
    dbUrl: sqlite.dbUrl,
    worker1,
    worker2,
    users,
    cleanup: async () => {
      await Promise.all([worker1.stop(), worker2.stop()]);
      await client.$disconnect().catch(() => {});
      sqlite.cleanup();
    },
  };
}

async function createEmbeddedPostgresHarness(): Promise<DbHarness> {
  const pgServer: DisposablePostgresServer = await createDisposablePostgresServer();
  try {
    await runPrismaMigrateDeploy(pgServer.databaseUrl);
  } catch (err) {
    await pgServer.close();
    throw err;
  }

  ensurePlatformNativePostgresClient(process.cwd());
  const req = createRequire(path.resolve(process.cwd(), "package.json"));
  const { PrismaClient: PgPrismaClient } = req(
    path.resolve(process.cwd(), "server", "generated", "prisma-postgres")
  );
  const client = new PgPrismaClient({
    datasources: { db: { url: pgServer.databaseUrl } },
    log: ["error"],
  });

  const users = await seedRoleUsers(client);
  const worker1 = await spawnManpowerWorker(pgServer.databaseUrl, "pglite-manpower-w1");
  const worker2 = await spawnManpowerWorker(pgServer.databaseUrl, "pglite-manpower-w2");

  return {
    engine: "EMBEDDED_POSTGRES_PGLITE",
    client,
    dbUrl: pgServer.databaseUrl,
    worker1,
    worker2,
    users,
    cleanup: async () => {
      await Promise.all([worker1.stop(), worker2.stop()]);
      await client.$disconnect().catch(() => {});
      await pgServer.close();
    },
  };
}

function registerManpowerOutputSecuritySuite(
  suiteLabel: string,
  createHarness: () => Promise<DbHarness>
) {
  describe(suiteLabel, () => {
    let harness: DbHarness;

    beforeAll(async () => {
      harness = await createHarness();
    }, 60000);

    afterAll(async () => {
      if (harness) {
        await harness.cleanup();
      }
    }, 30000);

    it("Scenario A: Enforces action-specific generation permissions across all roles and creates unapproved PENDING_VERIFICATION outputs with real actor attribution", async () => {
      // 1. Unauthorized roles (Finance Manager, Viewer) rejected with 403 before any DB mutation
      const unauthFix = await seedDeploymentGroupFixture(
        harness.client,
        "A-UNAUTH",
        harness.users["Admin"].id
      );

      for (const role of REQUIRED_ROLES) {
        if (hasPermission(role, "manpower", "edit")) continue;
        const tsBefore = await harness.client.groupTimesheet.count({
          where: { deployment_group_id: unauthFix.dgId },
        });
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${unauthFix.dgId}/generate-outputs`,
          {
            method: "POST",
            headers: {
              Authorization: harness.users[role].authHeader,
              "Content-Type": "application/json",
            },
          }
        );
        expect(res.status, `role=${role} should be forbidden on generate-outputs`).toBe(403);
        const tsAfter = await harness.client.groupTimesheet.count({
          where: { deployment_group_id: unauthFix.dgId },
        });
        expect(tsAfter).toBe(tsBefore);
      }

      // 2. Authorized roles (Supervisor, Manpower Manager, HR / Payroll, Admin, System Admin)
      //    NEVER auto-approve via generate-outputs and NEVER create PayrollReadyRecord / InvoiceReadyRecord before approval
      let idx = 0;
      for (const role of REQUIRED_ROLES) {
        if (!hasPermission(role, "manpower", "edit")) continue;
        idx++;
        const fix = await seedDeploymentGroupFixture(
          harness.client,
          `A-AUTH-${idx}`,
          harness.users["Admin"].id
        );
        const actor = harness.users[role];
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
          {
            method: "POST",
            headers: {
              Authorization: actor.authHeader,
              "Content-Type": "application/json",
            },
          }
        );
        expect(res.status, `role=${role} generation should succeed with 201`).toBe(201);
        const body = await res.json();

        expect(body.idempotent).toBe(false);
        expect(body.timesheet.status).toBe("PENDING_VERIFICATION");
        expect(body.timesheet.approved_by).toBeNull();
        expect(body.timesheet.approved_at).toBeNull();
        expect(body.timesheet.total_approved_regular_hours).toBe(0);
        expect(body.timesheet.total_approved_overtime_hours).toBe(0);
        expect(body.timesheet.submitted_by).toContain(actor.id);
        expect(body.timesheet.submitted_by).toContain(actor.email);
        expect(body.timesheet.submitted_by).not.toBe("Manpower Manager");
        expect(body.timesheet.submitted_by).not.toBe("Supervisor");
        expect(body.payrollRecords).toEqual([]);
        expect(body.invoiceRecords).toEqual([]);

        // Verify persisted DB state
        const dbTs = await harness.client.groupTimesheet.findUnique({
          where: { id: body.timesheet.id },
          include: { workers: true, payroll_records: true, invoice_records: true },
        });
        expect(dbTs.status).toBe("PENDING_VERIFICATION");
        expect(dbTs.approved_by).toBeNull();
        expect(dbTs.approved_at).toBeNull();
        expect(dbTs.submitted_by).toContain(actor.id);
        expect(dbTs.workers.length).toBe(fix.workers.length);
        for (const wLine of dbTs.workers) {
          expect(wLine.approved_regular_hours).toBe(0);
          expect(wLine.approved_overtime_hours).toBe(0);
        }
        expect(dbTs.payroll_records.length).toBe(0);
        expect(dbTs.invoice_records.length).toBe(0);

        const audit = await harness.client.auditLog.findFirst({
          where: {
            entity: "GroupTimesheet",
            entityId: dbTs.id,
            action: "GENERATE_OUTPUTS",
          },
        });
        expect(audit).not.toBeNull();
        expect(audit.details).toContain(actor.id);
        expect(audit.details).toContain(actor.email);
      }
    }, 30000);

    it("Scenario B: Editor without manpower.approve (Supervisor) and unauthorized roles cannot auto-approve or transition generated outputs to APPROVED/REJECTED", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "B-NOAPPROVE",
        harness.users["Admin"].id
      );

      // Supervisor generates unapproved timesheet
      const genRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(genRes.status).toBe(201);
      const genBody = await genRes.json();
      const tsId = genBody.timesheet.id;

      // Every role lacking manpower.approve must be blocked 403 on both approval endpoints
      for (const role of REQUIRED_ROLES) {
        if (hasPermission(role, "manpower", "approve")) continue;

        const rPutApprove = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}`,
          {
            method: "PUT",
            headers: {
              Authorization: harness.users[role].authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ status: "APPROVED", approved_by: "Manpower Manager" }),
          }
        );
        expect(rPutApprove.status, `role=${role} PUT APPROVED must be 403`).toBe(403);

        const rPutReject = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}`,
          {
            method: "PUT",
            headers: {
              Authorization: harness.users[role].authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ status: "REJECTED", comments: "Spoofed reject" }),
          }
        );
        expect(rPutReject.status, `role=${role} PUT REJECTED must be 403`).toBe(403);

        const rApproveEndpoint = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
          {
            method: "PUT",
            headers: {
              Authorization: harness.users[role].authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          }
        );
        expect(rApproveEndpoint.status, `role=${role} PUT /approve must be 403`).toBe(403);
      }

      // Persisted state remains unapproved with zero payroll/invoice ready records
      const dbTs = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      expect(dbTs.status).toBe("PENDING_VERIFICATION");
      expect(dbTs.approved_by).toBeNull();
      expect(dbTs.approved_at).toBeNull();
      expect(dbTs.payroll_records.length).toBe(0);
      expect(dbTs.invoice_records.length).toBe(0);
    }, 30000);

    it("Scenario C: Authorized approval records real authenticated actor (ignoring spoofed approved_by), preserves explicit zero hours, and atomically creates PayrollReadyRecord & InvoiceReadyRecord", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "C-APPROVE",
        harness.users["Admin"].id
      );

      // Supervisor generates unapproved outputs
      const genRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(genRes.status).toBe(201);
      const genBody = await genRes.json();
      const tsId = genBody.timesheet.id;

      // Manpower Manager approves with spoofed approved_by & explicit zero hours on worker 2
      const approver = harness.users["Manpower Manager"];
      const tsLines = await harness.client.groupTimesheetWorker.findMany({
        where: { group_timesheet_id: tsId },
        orderBy: { worker_id: "asc" },
      });
      const line1 = tsLines.find((l: any) => l.worker_id === fix.workers[0].id);
      const line2 = tsLines.find((l: any) => l.worker_id === fix.workers[1].id);

      const appRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
        {
          method: "PUT",
          headers: {
            Authorization: approver.authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            approved_by: "Spoofed Executive Name",
            workers: [
              { id: line1.id, approved_regular_hours: 16, approved_overtime_hours: 4 },
              { id: line2.id, approved_regular_hours: 0, approved_overtime_hours: 0 },
            ],
          }),
        }
      );
      expect(appRes.status).toBe(200);
      const appBody = await appRes.json();
      expect(appBody.status).toBe("APPROVED");
      expect(appBody.approved_by).toContain(approver.id);
      expect(appBody.approved_by).toContain(approver.email);
      expect(appBody.approved_by).not.toContain("Spoofed Executive Name");

      // Persisted DB verification
      const dbTs = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { workers: true, payroll_records: true, invoice_records: true },
      });
      expect(dbTs.status).toBe("APPROVED");
      expect(dbTs.approved_by).toContain(approver.id);
      expect(dbTs.approved_at).not.toBeNull();
      expect(dbTs.total_approved_regular_hours).toBe(16);
      expect(dbTs.total_approved_overtime_hours).toBe(4);
      expect(dbTs.payroll_records.length).toBe(2);
      expect(dbTs.invoice_records.map((row: any) => row.worker_id)).toEqual([fix.workers[0].id]);

      const prW1 = dbTs.payroll_records.find((r: any) => r.worker_id === fix.workers[0].id);
      const prW2 = dbTs.payroll_records.find((r: any) => r.worker_id === fix.workers[1].id);
      expect(prW1.approved_regular_hours).toBe(16);
      expect(prW1.approved_overtime_hours).toBe(4);
      expect(prW1.payroll_amount).toBe(1042); // 16*47.25 + 4*71.5 = 756 + 286 = 1042
      expect(prW2.approved_regular_hours).toBe(0);
      expect(prW2.approved_overtime_hours).toBe(0);
      expect(prW2.payroll_amount).toBe(0);

      const irW1 = dbTs.invoice_records.find((r: any) => r.worker_id === fix.workers[0].id);
      expect(irW1.billing_amount).toBe(2938); // 16*133.75 + 4*199.5 = 2140 + 798 = 2938
      expect(irW1.vatAmount).toBe(440.7);
      expect(irW1.totalAmount).toBe(3378.7);

      const audit = await harness.client.auditLog.findFirst({
        where: { entity: "GroupTimesheet", entityId: tsId, action: "APPROVE" },
      });
      expect(audit).not.toBeNull();
      expect(audit.details).toContain(approver.id);
      expect(audit.details).toContain(approver.email);
    }, 30000);

    it("Scenarios D & E: Closes ALL salary and billing leaks for restricted roles while preserving exact numeric values for authorized roles across generate-outputs, repeat outputs, approval, timesheet detail, payroll-ready, and invoice-ready", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "DE-MASKING",
        harness.users["Admin"].id
      );

      const sentinelSalaryNumbers = [
        74319, 47.25, 71.5, 13579, 64321, 1042,
        58937, 38.75, 59.25, 11239, 51743, 583.5,
      ];
      const sentinelBillingNumbers = [
        133.75, 199.5, 2938, 440.7, 3378.7,
        118.25, 174.5, 1768, 265.2, 2033.2,
      ];

      // 1. Initial generate-outputs as Supervisor (salary & billing restricted)
      const genRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(genRes.status).toBe(201);
      const genBody = await genRes.json();
      assertRoleMaskingCompliance(
        genBody,
        "Supervisor",
        sentinelSalaryNumbers,
        sentinelBillingNumbers,
        "initial generate-outputs (Supervisor)"
      );
      const tsId = genBody.timesheet.id;

      // 2. Approve as Manpower Manager (has manpower.approve=true, YET is salary-restricted AND billing-restricted!)
      const appRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
        {
          method: "PUT",
          headers: {
            Authorization: harness.users["Manpower Manager"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );
      expect(appRes.status).toBe(200);
      const appBody = await appRes.json();
      assertRoleMaskingCompliance(
        appBody,
        "Manpower Manager",
        sentinelSalaryNumbers,
        sentinelBillingNumbers,
        "approve response (Manpower Manager)"
      );

      // 3. Repeat generate-outputs AFTER approval (returns existing timesheet + payrollRecords + invoiceRecords)
      //    Test EVERY role with manpower.edit: Supervisor, Manpower Manager, HR / Payroll, Admin, System Admin
      for (const role of REQUIRED_ROLES.filter(role => hasPermission(role, "manpower", "edit"))) {
        const repRes = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
          {
            method: "POST",
            headers: { Authorization: harness.users[role].authHeader },
          }
        );
        expect(repRes.status, `repeat generate-outputs for ${role}`).toBe(200);
        const repBody = await repRes.json();
        expect(repBody.idempotent).toBe(true);
        expect(repBody.payrollRecords.length).toBe(2);
        expect(repBody.invoiceRecords.length).toBe(2);
        assertRoleMaskingCompliance(
          repBody,
          role,
          sentinelSalaryNumbers,
          sentinelBillingNumbers,
          `repeat generate-outputs (${role})`
        );

        // Explicit positive checks for authorized roles (Scenario E)
        if (!shouldMask(role, "payroll_salaries")) {
          const prW1 = repBody.payrollRecords.find((r: any) => r.worker_id === fix.workers[0].id);
          expect(prW1.hourly_rate).toBe(47.25);
          expect(prW1.payroll_amount).toBe(1042);
          expect(prW1.gross_pay_amount).toBe(1042);
        }
        if (!shouldMask(role, "finance_totals")) {
          const irW1 = repBody.invoiceRecords.find((r: any) => r.worker_id === fix.workers[0].id);
          expect(irW1.billing_amount).toBe(2938);
          expect(irW1.totalAmount).toBe(3378.7);
        }
      }

      // 4. Related read endpoints across ALL 7 roles (group-timesheets/:id, outputs/payroll-ready, outputs/invoice-ready)
      for (const role of REQUIRED_ROLES) {
        if (hasPermission(role, "manpower", "view")) {
          const detailRes = await fetch(
            `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}`,
            { headers: { Authorization: harness.users[role].authHeader } }
          );
          expect(detailRes.status).toBe(200);
          const detailBody = await detailRes.json();
          assertRoleMaskingCompliance(
            detailBody,
            role,
            sentinelSalaryNumbers,
            sentinelBillingNumbers,
            `GET group-timesheets/:id (${role})`
          );
        }

        if (hasPermission(role, "manpower", "view") || hasPermission(role, "finance", "view")) {
          const prRes = await fetch(
            `${harness.worker1.apiBaseUrl}/manpower/outputs/payroll-ready?search=${encodeURIComponent(`DG-T3-DE-MASKING`)}`,
            { headers: { Authorization: harness.users[role].authHeader } }
          );
          if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "finance", "view")) {
            expect(prRes.status).toBe(403);
            expect((await prRes.json()).items).toBeUndefined();
          } else {
          expect(prRes.status).toBe(200);
          const prBody = await prRes.json();
          expect(prBody.items.length).toBeGreaterThanOrEqual(2);
          assertRoleMaskingCompliance(
            prBody.items,
            role,
            sentinelSalaryNumbers,
            sentinelBillingNumbers,
            `GET outputs/payroll-ready (${role})`
          );
          if (!shouldMask(role, "payroll_salaries")) {
            const prW1 = prBody.items.find((r: any) => r.worker_id === fix.workers[0].id);
            expect(prW1.gross_pay_amount).toBe(1042);
            expect(prW1.payroll_amount).toBe(1042);
          }

          }
          const irRes = await fetch(
            `${harness.worker1.apiBaseUrl}/manpower/outputs/invoice-ready?search=${encodeURIComponent(`DG-T3-DE-MASKING`)}`,
            { headers: { Authorization: harness.users[role].authHeader } }
          );
          expect(irRes.status).toBe(200);
          const irBody = await irRes.json();
          expect(irBody.items.length).toBeGreaterThanOrEqual(2);
          assertRoleMaskingCompliance(
            irBody.items,
            role,
            sentinelSalaryNumbers,
            sentinelBillingNumbers,
            `GET outputs/invoice-ready (${role})`
          );
          if (!shouldMask(role, "finance_totals")) {
            const irW1 = irBody.items.find((r: any) => r.worker_id === fix.workers[0].id);
            expect(irW1.billing_amount).toBe(2938);
            expect(irW1.totalAmount).toBe(3378.7);
          }
        }
      }
    }, 45000);

    it("Scenario F: Mixed creation aliases across 2 OS processes and concurrent approval create zero duplicates", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "F-CONCURRENT",
        harness.users["Admin"].id
      );

      // Race all creation aliases across separate API processes, not merely one handler.
      const genResponses = await Promise.all(
        Array.from({ length: 6 }, (_, i) => {
          const worker = i % 2 === 0 ? harness.worker1 : harness.worker2;
          const actor = i % 2 === 0 ? harness.users["Supervisor"] : harness.users["Manpower Manager"];
          const route = i % 3 === 0 ? `/manpower/deployment-groups/${fix.dgId}/generate-outputs`
            : i % 3 === 1 ? '/manpower/group-timesheets' : `/manpower/requirements/${fix.mprId}/timesheets`;
          return fetch(`${worker.apiBaseUrl}${route}`, {
            method: 'POST', headers: { Authorization: actor.authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ deployment_group_id: fix.dgId, period_start: '2026-11-10', period_end: '2026-11-10' }),
          }).then(async r => { const body: any = await r.json(); return { status: r.status, body: body.timesheet ? body : { timesheet: body } }; });
        })
      );

      for (const r of genResponses) {
        expect([200, 201]).toContain(r.status);
        expect(r.body.timesheet?.id).toBeTruthy();
        expect(r.body.timesheet.status).toBe("PENDING_VERIFICATION");
        expect(r.body.timesheet.approved_by).toBeNull();
      }

      const uniqueTsIds = new Set(genResponses.map((r) => r.body.timesheet.id));
      expect(uniqueTsIds.size).toBe(1);
      const winnerTsId = [...uniqueTsIds][0];

      // Persisted counts after 6 concurrent generate-outputs
      const tsCount = await harness.client.groupTimesheet.count({
        where: { deployment_group_id: fix.dgId },
      });
      const tsWorkersCount = await harness.client.groupTimesheetWorker.count({
        where: { group_timesheet_id: winnerTsId },
      });
      const prCountBefore = await harness.client.payrollReadyRecord.count({
        where: { group_timesheet_id: winnerTsId },
      });
      const irCountBefore = await harness.client.invoiceReadyRecord.count({
        where: { group_timesheet_id: winnerTsId },
      });
      const genAuditCount = await harness.client.auditLog.count({
        where: { entity: "GroupTimesheet", entityId: winnerTsId, action: { in: ["GENERATE_OUTPUTS", "CREATE"] } },
      });

      expect(tsCount).toBe(1);
      expect(tsWorkersCount).toBe(fix.workers.length);
      expect(prCountBefore).toBe(0);
      expect(irCountBefore).toBe(0);
      expect(genAuditCount).toBe(1);

      // Both reviewers must differ from either possible submitter (Supervisor/Manpower Manager).
      // Keep this race independent of which creation alias acquired the source lock first.
      const appResponses = await Promise.all(
        Array.from({ length: 6 }, (_, i) => {
          const worker = i % 2 === 0 ? harness.worker1 : harness.worker2;
          const actor = i % 2 === 0 ? harness.users["System Admin"] : harness.users["Admin"];
          return fetch(
            `${worker.apiBaseUrl}/manpower/group-timesheets/${winnerTsId}/approve`,
            {
              method: "PUT",
              headers: {
                Authorization: actor.authHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({}),
            }
          ).then(async (r) => ({ status: r.status, body: await r.json() }));
        })
      );

      for (const r of appResponses) {
        expect(r.status).toBe(200);
        expect(r.body.status).toBe("APPROVED");
      }

      const prCountAfter = await harness.client.payrollReadyRecord.count({
        where: { group_timesheet_id: winnerTsId },
      });
      const irCountAfter = await harness.client.invoiceReadyRecord.count({
        where: { group_timesheet_id: winnerTsId },
      });
      const approveAuditCount = await harness.client.auditLog.count({
        where: { entity: "GroupTimesheet", entityId: winnerTsId, action: "APPROVE" },
      });

      expect(prCountAfter).toBe(fix.workers.length);
      expect(irCountAfter).toBe(fix.workers.length);
      expect(approveAuditCount).toBe(1);
    }, 45000);

    it("preserves period filters and rejects partial attendance overlap without duplicate work", async () => {
      const fix = await seedDeploymentGroupFixture(harness.client, "PERIOD-FILTER", harness.users["Admin"].id, { workDate: new Date("2026-11-01T08:00:00Z") });
      const first = await harness.client.attendance.findFirst({ where: { deployment_group_id: fix.dgId } });
      await harness.client.attendance.create({ data: {
        code: `ATT-PERIOD-${fix.dgId}`, manpower_requirement_id: first.manpower_requirement_id,
        deployment_group_id: fix.dgId, worker_assignment_id: first.worker_assignment_id,
        worker_id: first.worker_id, work_date: new Date("2026-11-02T08:00:00Z"),
        attendance_status: "PRESENT", regular_hours: 5, overtime_hours: 0, created_by: harness.users["Admin"].id,
      } });
      const generate = (body: any) => fetch(`${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`, {
        method: "POST", headers: { Authorization: harness.users["Supervisor"].authHeader, "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      expect((await generate({ period_start: "bad-date" })).status).toBe(400);
      const original = await generate({ period_start: "2026-11-01", period_end: "2026-11-01" });
      expect(original.status).toBe(201);
      const originalBody = await original.json();
      expect(Number(originalBody.timesheet.total_regular_hours)).toBe(fix.workers.reduce((sum, row) => sum + row.regHours, 0));
      expect((await generate({ period_start: "2026-11-01", period_end: "2026-11-01" })).status).toBe(200);
      const overlapping = await generate({ period_start: "2026-11-01", period_end: "2026-11-02" });
      expect(overlapping.status).toBe(409);
      expect((await overlapping.json()).code).toBe("OVERLAPPING_TIMESHEET_OUTPUTS");
      expect(await harness.client.groupTimesheet.count({ where: { deployment_group_id: fix.dgId } })).toBe(1);
      const second = await generate({ period_start: "2026-11-02", period_end: "2026-11-02" });
      expect(second.status).toBe(201);
      expect(Number((await second.json()).timesheet.total_regular_hours)).toBe(5);
    }, 30000);

    it("Scenario G: Real database failure triggers roll back ALL partial mutations atomically on both generation and approval, and recover cleanly after trigger removal", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "G-ROLLBACK",
        harness.users["Admin"].id
      );

      // Keep the requirement, deployment and actor membership on the same project so
      // the test reaches the injected database failure rather than an access denial.
      const requirement=await harness.client.manpowerRequirement.findUniqueOrThrow({where:{id:fix.mprId}});
      const project=await harness.client.project.update({where:{id:requirement.project_id!},data:{status:'ACTIVE'}});
      await harness.client.deploymentGroup.update({ where: { id: fix.dgId }, data: { project_id: project.id } });

      // G1: Failure on GroupTimesheetWorker insert rolls back GroupTimesheet and AuditLog
      await installAbortTrigger(harness, "t3_fail_gtw_insert", "GroupTimesheetWorker");
      try {
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
          {
            method: "POST",
            headers: { Authorization: harness.users["Supervisor"].authHeader },
          }
        );
        expect(res.status).toBe(500);
      } finally {
        await dropAbortTrigger(harness, "t3_fail_gtw_insert", "GroupTimesheetWorker");
      }

      expect(
        await harness.client.groupTimesheet.count({ where: { deployment_group_id: fix.dgId } })
      ).toBe(0);

      // G2: Failure on AuditLog insert during generation rolls back GroupTimesheet & GroupTimesheetWorker
      await installAbortTrigger(harness, "t3_fail_audit_gen", "AuditLog");
      try {
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
          {
            method: "POST",
            headers: { Authorization: harness.users["Supervisor"].authHeader },
          }
        );
        expect(res.status).toBe(500);
      } finally {
        await dropAbortTrigger(harness, "t3_fail_audit_gen", "AuditLog");
      }

      expect(
        await harness.client.groupTimesheet.count({ where: { deployment_group_id: fix.dgId } })
      ).toBe(0);

      // Clean recovery after trigger removal
      const genOk = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(genOk.status).toBe(201);
      const tsId = (await genOk.json()).timesheet.id;

      // G3: Failure on InvoiceReadyRecord insert during approval rolls back GroupTimesheet status AND PayrollReadyRecord
      await installAbortTrigger(harness, "t3_fail_irr_approve", "InvoiceReadyRecord");
      try {
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
          {
            method: "PUT",
            headers: {
              Authorization: harness.users["Manpower Manager"].authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          }
        );
        expect(res.status).toBe(500);
      } finally {
        await dropAbortTrigger(harness, "t3_fail_irr_approve", "InvoiceReadyRecord");
      }

      const afterIrFail = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      expect(afterIrFail.status).toBe("PENDING_VERIFICATION");
      expect(afterIrFail.approved_by).toBeNull();
      expect(afterIrFail.payroll_records.length).toBe(0);
      expect(afterIrFail.invoice_records.length).toBe(0);

      // ProjectCost is part of approval: failure after ready records must roll everything back.
      await installAbortTrigger(harness, "t3_fail_pc_approve", "ProjectCost");
      try {
        const response = await fetch(`${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`, {
          method: "PUT", headers: { Authorization: harness.users["Manpower Manager"].authHeader, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(response.status).toBe(500);
      } finally { await dropAbortTrigger(harness, "t3_fail_pc_approve", "ProjectCost"); }
      expect((await harness.client.groupTimesheet.findUnique({ where: { id: tsId } })).status).toBe("PENDING_VERIFICATION");
      expect(await harness.client.payrollReadyRecord.count({ where: { group_timesheet_id: tsId } })).toBe(0);
      expect(await harness.client.invoiceReadyRecord.count({ where: { group_timesheet_id: tsId } })).toBe(0);
      expect(await harness.client.projectCost.count({ where: { projectId: project.id } })).toBe(0);

      // G4: Failure on AuditLog insert during approval rolls back GroupTimesheet, PayrollReadyRecord, InvoiceReadyRecord
      await installAbortTrigger(harness, "t3_fail_audit_approve", "AuditLog");
      try {
        const res = await fetch(
          `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
          {
            method: "PUT",
            headers: {
              Authorization: harness.users["Manpower Manager"].authHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          }
        );
        expect(res.status).toBe(500);
      } finally {
        await dropAbortTrigger(harness, "t3_fail_audit_approve", "AuditLog");
      }

      const afterAuditFail = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      expect(afterAuditFail.status).toBe("PENDING_VERIFICATION");
      expect(afterAuditFail.approved_by).toBeNull();
      expect(afterAuditFail.payroll_records.length).toBe(0);
      expect(afterAuditFail.invoice_records.length).toBe(0);

      // Clean recovery after trigger removal
      const appOk = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
        {
          method: "PUT",
          headers: {
            Authorization: harness.users["Manpower Manager"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );
      expect(appOk.status).toBe(200);
      const afterRecovery = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      expect(afterRecovery.status).toBe("APPROVED");
      expect(afterRecovery.payroll_records.length).toBe(fix.workers.length);
      expect(afterRecovery.invoice_records.length).toBe(fix.workers.length);
      const costs = await harness.client.projectCost.findMany({ where: { projectId: project.id } });
      expect(costs).toHaveLength(1);
      expect(Number(costs[0].actualCost)).toBeCloseTo(afterRecovery.payroll_records.reduce((sum: number, row: any) => sum + Number(row.payroll_amount), 0), 2);
      const repeat = await fetch(`${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`, {
        method: "PUT", headers: { Authorization: harness.users["Manpower Manager"].authHeader, "Content-Type": "application/json" }, body: "{}",
      });
      expect(repeat.status).toBe(200);
      expect(await harness.client.projectCost.count({ where: { projectId: project.id } })).toBe(1);
    }, 45000);

    it("Scenarios H & I: Unapproved outputs are rejected by Task 2 payroll compilation & finance billing; after authorized approval, Task 2 compiles cleanly and repeat generation/approval preserves APPROVED/PROCESSED state and PayrollBatchSource provenance", async () => {
      const fix = await seedDeploymentGroupFixture(
        harness.client,
        "HI-E2E",
        harness.users["Admin"].id,
        {
          workDate: new Date("2026-11-15T00:00:00.000Z"),
        }
      );

      // 1. Supervisor generates unapproved outputs
      const genRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(genRes.status).toBe(201);
      const tsId = (await genRes.json()).timesheet.id;

      // 2. Scenario I: Task 2 payroll compilation MUST reject unapproved generated timesheet (explicit ID)
      const explicitUnapprovedRes = await fetch(
        `${harness.worker1.apiBaseUrl}/payroll/batches`,
        {
          method: "POST",
          headers: {
            Authorization: harness.users["HR / Payroll"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ period: "2026-11", timesheetIds: [tsId] }),
        }
      );
      expect(explicitUnapprovedRes.status).toBe(400);
      const explicitUnapprovedBody = await explicitUnapprovedRes.json();
      expect(explicitUnapprovedBody.code).toBe("INVALID_TIMESHEET_SELECTION");

      // Also verify defense-in-depth on finance invoicing if a stray InvoiceReadyRecord existed on an unapproved timesheet
      const strayIr = await harness.client.invoiceReadyRecord.create({
        data: {
          code: `INV-STRAY-${fix.dgId.slice(0, 8)}`,
          manpower_requirement_id: fix.mprId,
          deployment_group_id: fix.dgId,
          group_timesheet_id: tsId,
          client_id: fix.clientId,
          clientId: fix.clientId,
          contract_id: fix.contractId,
          contractId: fix.contractId,
          worker_id: fix.workers[0].id,
          amount: 1000,
          billing_amount: 1000,
          total_billable_amount: 1000,
          total_billing: 1000,
          vatAmount: 150,
          totalAmount: 1150,
          status: "PENDING",
          source_module: "MANPOWER",
          sourceModule: "manpower",
          source_type: "TIMESHEET",
          sourceType: "timesheet",
          source_key: `STRAY-${tsId}`,
        },
      });
      const strayInvRes = await fetch(`${harness.worker1.apiBaseUrl}/finance/invoices`, {
        method: "POST",
        headers: {
          Authorization: harness.users["Finance Manager"].authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientId: fix.clientId,
          invoiceReadyRecordId: strayIr.id,
          amount: 1000,
        }),
      });
      expect(strayInvRes.status).toBe(400);
      const strayInvBody = await strayInvRes.json();
      expect(strayInvBody.code).toBe("BILLING_SOURCE_NOT_APPROVED");
      // Remove synthetic stray test record before continuing
      await harness.client.invoiceReadyRecord.delete({ where: { id: strayIr.id } });

      // 3. Authorized approver (Manpower Manager) approves with explicit zero hours for worker 2
      const tsLines = await harness.client.groupTimesheetWorker.findMany({
        where: { group_timesheet_id: tsId },
      });
      const line1 = tsLines.find((l: any) => l.worker_id === fix.workers[0].id);
      const line2 = tsLines.find((l: any) => l.worker_id === fix.workers[1].id);

      const appRes = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
        {
          method: "PUT",
          headers: {
            Authorization: harness.users["Manpower Manager"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            workers: [
              { id: line1.id, approved_regular_hours: 16, approved_overtime_hours: 4 },
              { id: line2.id, approved_regular_hours: 0, approved_overtime_hours: 0 },
            ],
          }),
        }
      );
      expect(appRes.status).toBe(200);
      const approvedTsBefore = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      const originalApprover = approvedTsBefore.approved_by;
      const originalPrIds = approvedTsBefore.payroll_records.map((r: any) => r.id).sort();
      const originalIrIds = approvedTsBefore.invoice_records.map((r: any) => r.id).sort();

      // 4. Scenario H (before consumption): Repeat generate-outputs preserves APPROVED state, approver, and ready record IDs
      const repeatAfterApprove = await fetch(
        `${harness.worker1.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Supervisor"].authHeader },
        }
      );
      expect(repeatAfterApprove.status).toBe(200);
      const repeatAfterApproveBody = await repeatAfterApprove.json();
      expect(repeatAfterApproveBody.idempotent).toBe(true);
      expect(repeatAfterApproveBody.timesheet.status).toBe("APPROVED");
      expect(repeatAfterApproveBody.timesheet.approved_by).toBe(originalApprover);

      const dbAfterRepeatApprove = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_records: true, invoice_records: true },
      });
      expect(dbAfterRepeatApprove.payroll_records.map((r: any) => r.id).sort()).toEqual(originalPrIds);
      expect(dbAfterRepeatApprove.invoice_records.map((r: any) => r.id).sort()).toEqual(originalIrIds);

      // 5. Scenario I (after approval): Task 2 payroll compilation succeeds with exact approved hours (including explicit 0!)
      const compileRes = await fetch(`${harness.worker1.apiBaseUrl}/payroll/batches`, {
        method: "POST",
        headers: {
          Authorization: harness.users["HR / Payroll"].authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ period: "2026-11", timesheetIds: [tsId] }),
      });
      expect([200, 201]).toContain(compileRes.status);
      const compiledBatch = await compileRes.json();

      const batchPayslips = await harness.client.payslip.findMany({
        where: { batchId: compiledBatch.id },
      });
      expect(batchPayslips.length).toBe(2);
      const psW1 = batchPayslips.find((p: any) => p.workerId === fix.workers[0].id);
      const psW2 = batchPayslips.find((p: any) => p.workerId === fix.workers[1].id);
      expect(psW1.basicSalary).toBe(756); // 16 * 47.25
      expect(psW1.overtimeSalary).toBe(286); // 4 * 71.5
      expect(psW2.basicSalary).toBe(0); // explicit approved 0 preserved!
      expect(psW2.overtimeSalary).toBe(0);

      // Verify Task 2 provenance persisted
      const provenance = await harness.client.payrollBatchSource.findUnique({
        where: { groupTimesheetId: tsId },
      });
      expect(provenance).not.toBeNull();
      expect(provenance.payrollBatchId).toBe(compiledBatch.id);

      // 6. Scenario H (after consumption): Repeat generate-outputs & repeat PUT/approve MUST preserve PROCESSED state and provenance
      const repeatAfterProcessed = await fetch(
        `${harness.worker2.apiBaseUrl}/manpower/deployment-groups/${fix.dgId}/generate-outputs`,
        {
          method: "POST",
          headers: { Authorization: harness.users["Admin"].authHeader },
        }
      );
      expect(repeatAfterProcessed.status).toBe(200);
      const repeatAfterProcessedBody = await repeatAfterProcessed.json();
      expect(repeatAfterProcessedBody.idempotent).toBe(true);
      expect(repeatAfterProcessedBody.timesheet.status).toBe("PROCESSED");
      expect(repeatAfterProcessedBody.timesheet.approved_by).toBe(originalApprover);

      const reApproveProcessed = await fetch(
        `${harness.worker2.apiBaseUrl}/manpower/group-timesheets/${tsId}/approve`,
        {
          method: "PUT",
          headers: {
            Authorization: harness.users["Admin"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );
      expect(reApproveProcessed.status).toBe(409);
      expect((await reApproveProcessed.json()).code).toBe("TIMESHEET_CONSUMED_BY_PAYROLL");

      const editProcessed = await fetch(
        `${harness.worker2.apiBaseUrl}/manpower/group-timesheets/${tsId}`,
        {
          method: "PUT",
          headers: {
            Authorization: harness.users["Admin"].authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: "DRAFT" }),
        }
      );
      expect(editProcessed.status).toBe(409);
      expect((await editProcessed.json()).code).toBe("TIMESHEET_CONSUMED_BY_PAYROLL");

      // Final DB provenance verification
      const finalTs = await harness.client.groupTimesheet.findUnique({
        where: { id: tsId },
        include: { payroll_batch_source: true, payroll_records: true },
      });
      expect(finalTs.status).toBe("PROCESSED");
      expect(finalTs.approved_by).toBe(originalApprover);
      expect(finalTs.payroll_batch_source.payrollBatchId).toBe(compiledBatch.id);
      expect(finalTs.payroll_records.length).toBe(2);
      for (const pr of finalTs.payroll_records) {
        expect(pr.payroll_batch_id).toBe(compiledBatch.id);
        expect(pr.status).toBe("PROCESSED");
      }
      expect(
        await harness.client.groupTimesheet.count({ where: { deployment_group_id: fix.dgId } })
      ).toBe(1);
    }, 45000);
  });
}

registerManpowerOutputSecuritySuite(
  "Task 3: Manpower Output Generation Security — Disposable SQLite",
  createSqliteHarness
);

registerManpowerOutputSecuritySuite(
  "Task 3: Manpower Output Generation Security — Disposable Embedded PostgreSQL (PGlite 18.6, M1–M11)",
  createEmbeddedPostgresHarness
);
