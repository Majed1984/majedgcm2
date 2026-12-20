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
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
  seedPrismaMigrationsHistory,
  computeMigrationChecksum,
  DisposablePostgresServer,
} from "./lib/pglite-tcp-server";
import { ensurePlatformNativePostgresClient } from "../scripts/generate-postgres-client";

const TEST_JWT_SECRET = "task2-payroll-compilation-test-jwt-secret-key-2026-32bytes";

interface SpawnedPayrollWorker {
  proc: ChildProcess;
  baseUrl: string;
  pid: number;
  getLogs: () => string;
  stop: () => Promise<void>;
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
    const dbPath = path.join(dir, "payroll-compile-test.db");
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

function spawnPayrollWorker(databaseUrl: string, instanceName: string): Promise<SpawnedPayrollWorker> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-payroll-worker.ts");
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
        CRON_SECRET: "task2-payroll-compilation-cron-secret-2026-32bytes",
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
          baseUrl: `http://127.0.0.1:${Number(match[1])}/api/payroll`,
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

interface DbHarness {
  engine: "SQLITE" | "EMBEDDED_POSTGRES_PGLITE";
  client: any;
  workerA: SpawnedPayrollWorker;
  workerB: SpawnedPayrollWorker;
  execRaw: (sql: string) => Promise<void>;
  users: {
    hr: { id: string; email: string; name: string; role: string };
    admin: { id: string; email: string; name: string; role: string };
    finance: { id: string; email: string; name: string; role: string };
    viewer: { id: string; email: string; name: string; role: string };
  };
  seedContext: {
    clientId: string;
    contractId: string;
    reqId: string;
    workerA: any;
    workerB: any;
    ineligibleWorker: any;
  };
  teardown: () => Promise<void>;
}

interface SeedTimesheetOptions {
  tag: string;
  status?: string;
  approvedBy?: string | null;
  withReadyRecords?: boolean;
  readyRecordStatus?: string;
  lines: Array<{
    workerId: string;
    regularHours: number;
    overtimeHours: number;
    approvedRegularHours: number;
    approvedOvertimeHours: number;
  }>;
}

async function seedBaseEntities(client: any, tag: string) {
  await seedPayrollPolicyFixtures(client);
  const hr = await client.user.create({
    data: {
      email: `hr.${tag}@gcm.sa`,
      name: "Noura Al-Qahtani (HR Payroll)",
      passwordHash: "hashed-test-only",
      role: "HR / Payroll",
      isActive: true,
    },
  });
  const admin = await client.user.create({
    data: {
      email: `admin.${tag}@gcm.sa`,
      name: "Tariq Al-Otaibi (Admin)",
      passwordHash: "hashed-test-only",
      role: "Admin",
      isActive: true,
    },
  });
  const finance = await client.user.create({
    data: {
      email: `finance.${tag}@gcm.sa`,
      name: "Khalid Al-Harbi (Finance Manager)",
      passwordHash: "hashed-test-only",
      role: "Finance Manager",
      isActive: true,
    },
  });
  const viewer = await client.user.create({
    data: {
      email: `viewer.${tag}@gcm.sa`,
      name: "Omar Al-Dosari (Viewer)",
      passwordHash: "hashed-test-only",
      role: "Viewer",
      isActive: true,
    },
  });

  // Deliberately include legacy fallback worker codes WRK-YNB-101 and WRK-YNB-102 to prove fallback is dead
  const workerA = await client.worker.create({
    data: {
      ...gosiFixture(), code: "WRK-YNB-101",
      first_name: "Saeed",
      last_name: "Al-Ghamdi",
      full_name: "Saeed Al-Ghamdi",
      hourly_rate: 25,
      overtime_rate: 37.5,
      housing_allowance: 500,
      transportation_allowance: 250,
      payroll_eligibility: true,
      status: "ACTIVE",
    },
  });
  const workerB = await client.worker.create({
    data: {
      ...gosiFixture(), code: "WRK-YNB-102",
      first_name: "Rashed",
      last_name: "Al-Mutairi",
      full_name: "Rashed Al-Mutairi",
      hourly_rate: 30,
      overtime_rate: 45,
      housing_allowance: 600,
      transportation_allowance: 300,
      payroll_eligibility: true,
      status: "ACTIVE",
    },
  });
  const ineligibleWorker = await client.worker.create({
    data: {
      code: `WRK-INELIG-${tag}`,
      first_name: "Mazen",
      last_name: "Al-Shahrani",
      full_name: "Mazen Al-Shahrani",
      hourly_rate: 40,
      overtime_rate: 60,
      housing_allowance: 800,
      transportation_allowance: 400,
      payroll_eligibility: false,
      status: "ACTIVE",
    },
  });

  const clientRec = await client.client.create({
    data: {
      code: `CL-T2-${tag}`,
      name: `Task2 Client ${tag}`,
      type: "CLIENT",
      status: "ACTIVE",
    },
  });

  const contractRec = await client.contract.create({
    data: {
      code: `CNT-T2-${tag}`,
      clientId: clientRec.id,
      title: `Task2 Manpower Contract ${tag}`,
      value: 500000,
      type: "Manpower",
      status: "ACTIVE",
    },
  });

  const reqRec = await client.manpowerRequirement.create({
    data: {
      code: `MR-T2-${tag}`,
      client_id: clientRec.id,
      contract_id: contractRec.id,
      request_title: `Task2 Manpower Req ${tag}`,
      request_date: new Date("2026-10-01T00:00:00Z"),
      required_start_date: new Date("2026-10-01T00:00:00Z"),
      requested_by: "Operations",
      status: "APPROVED",
    },
  });

  return {
    users: { hr, admin, finance, viewer },
    seedContext: {
      clientId: clientRec.id,
      contractId: contractRec.id,
      reqId: reqRec.id,
      workerA,
      workerB,
      ineligibleWorker,
    },
  };
}

let tsSeq = 0;

async function seedTimesheet(harness: DbHarness, opts: SeedTimesheetOptions) {
  tsSeq += 1;
  const code = `GT-T2-${opts.tag}-${tsSeq}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const totalReg = opts.lines.reduce((s, l) => s + l.regularHours, 0);
  const totalOt = opts.lines.reduce((s, l) => s + l.overtimeHours, 0);
  const totalAppReg = opts.lines.reduce((s, l) => s + l.approvedRegularHours, 0);
  const totalAppOt = opts.lines.reduce((s, l) => s + l.approvedOvertimeHours, 0);
  const status = opts.status ?? "APPROVED";

  const ts = await harness.client.groupTimesheet.create({
    data: {
      code,
      manpower_requirement_id: harness.seedContext.reqId,
      client_id: harness.seedContext.clientId,
      contract_id: harness.seedContext.contractId,
      period_start: new Date("2026-10-01T00:00:00Z"),
      period_end: new Date("2026-10-31T00:00:00Z"),
      worker_count: opts.lines.length,
      total_regular_hours: totalReg,
      total_overtime_hours: totalOt,
      total_approved_regular_hours: totalAppReg,
      total_approved_overtime_hours: totalAppOt,
      status,
      approved_by: opts.approvedBy !== undefined ? opts.approvedBy : status === "APPROVED" ? "Operations Manager" : null,
      approved_at: status === "APPROVED" ? new Date() : null,
      workers: {
        create: opts.lines.map((l) => ({
          worker_id: l.workerId,
          regular_hours: l.regularHours,
          overtime_hours: l.overtimeHours,
          approved_regular_hours: l.approvedRegularHours,
          approved_overtime_hours: l.approvedOvertimeHours,
        })),
      },
    },
    include: { workers: true },
  });

  const readyRecords: any[] = [];
  if (opts.withReadyRecords !== false) {
    const rrStatus = opts.readyRecordStatus ?? (status === "PROCESSED" ? "PROCESSED" : "PENDING");
    for (let i = 0; i < ts.workers.length; i++) {
      const line = ts.workers[i];
      const rr = await harness.client.payrollReadyRecord.create({
        data: {
          code: `PRR-T2-${opts.tag}-${tsSeq}-${i}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
          manpower_requirement_id: harness.seedContext.reqId,
          group_timesheet_id: ts.id,
          group_timesheet_worker_id: line.id,
          worker_id: line.worker_id,
          payroll_period: "2026-10",
          normal_hours: line.approved_regular_hours,
          overtime_hours: line.approved_overtime_hours,
          status: rrStatus,
          processing_status: rrStatus,
        },
      });
      readyRecords.push(rr);
    }
  }

  return { timesheet: ts, readyRecords };
}

async function snapshotDbCounts(client: any, timesheetIds: string[] = []) {
  const [batches, payslips, sources, audits, timesheets, readyRecords] = await Promise.all([
    client.payrollBatch.count(),
    client.payslip.count(),
    client.payrollBatchSource.count(),
    client.auditLog.count({ where: { entity: "PayrollBatch" } }),
    timesheetIds.length > 0
      ? client.groupTimesheet.findMany({
          where: { id: { in: timesheetIds } },
          select: { id: true, status: true },
          orderBy: { id: "asc" },
        })
      : Promise.resolve([]),
    timesheetIds.length > 0
      ? client.payrollReadyRecord.findMany({
          where: { group_timesheet_id: { in: timesheetIds } },
          select: { id: true, status: true, processing_status: true, payroll_batch_id: true },
          orderBy: { id: "asc" },
        })
      : Promise.resolve([]),
  ]);
  return { batches, payslips, sources, audits, timesheets, readyRecords };
}

async function createSqliteHarness(): Promise<DbHarness> {
  const sqlite = createDisposableSqliteDb("gcm-task2-sqlite");
  const client = new PrismaClient({ datasources: { db: { url: sqlite.dbUrl } } });
  await client.$connect();
  const { users, seedContext } = await seedBaseEntities(client, "sq");
  const [workerA, workerB] = await Promise.all([
    spawnPayrollWorker(sqlite.dbUrl, "task2-sqlite-A"),
    spawnPayrollWorker(sqlite.dbUrl, "task2-sqlite-B"),
  ]);

  return {
    engine: "SQLITE",
    client,
    workerA,
    workerB,
    execRaw: async (sql: string) => {
      await client.$executeRawUnsafe(sql);
    },
    users,
    seedContext,
    teardown: async () => {
      await Promise.all([workerA.stop(), workerB.stop()]);
      await client.$disconnect();
      sqlite.cleanup();
    },
  };
}

async function createEmbeddedPostgresHarness(): Promise<DbHarness> {
  ensurePlatformNativePostgresClient();
  const pgServer: DisposablePostgresServer = await createDisposablePostgresServer();
  await runPrismaMigrateDeploy(pgServer.databaseUrl);

  const req = createRequire(import.meta.url);
  const pgClientPath = path.join(process.cwd(), "server", "generated", "prisma-postgres");
  const { PrismaClient: PgPrismaClient } = req(pgClientPath);
  const client = new PgPrismaClient({ datasources: { db: { url: pgServer.databaseUrl } } });
  await client.$connect();

  const { users, seedContext } = await seedBaseEntities(client, "pg");
  const [workerA, workerB] = await Promise.all([
    spawnPayrollWorker(pgServer.databaseUrl, "task2-pg-A"),
    spawnPayrollWorker(pgServer.databaseUrl, "task2-pg-B"),
  ]);

  return {
    engine: "EMBEDDED_POSTGRES_PGLITE",
    client,
    workerA,
    workerB,
    execRaw: async (sql: string) => {
      await pgServer.pg.exec(sql);
    },
    users,
    seedContext,
    teardown: async () => {
      await Promise.all([workerA.stop(), workerB.stop()]);
      await client.$disconnect();
      await pgServer.close();
    },
  };
}

async function installFailTrigger(
  harness: DbHarness,
  tableName: "Payslip" | "PayrollBatchSource" | "AuditLog",
  triggerName: string
) {
  if (harness.engine === "SQLITE") {
    await harness.execRaw(`
      CREATE TRIGGER "${triggerName}"
      BEFORE INSERT ON "${tableName}"
      BEGIN
        SELECT abs(-9223372036854775808) /* INJECTED_TASK2_${tableName.toUpperCase()}_FAILURE */;
      END;
    `);
  } else {
    const fnName = `${triggerName}_fn`;
    await harness.execRaw(`
      CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'INJECTED_TASK2_${tableName.toUpperCase()}_FAILURE';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER "${triggerName}"
      BEFORE INSERT ON "${tableName}"
      FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
    `);
  }
}

async function dropFailTrigger(
  harness: DbHarness,
  tableName: "Payslip" | "PayrollBatchSource" | "AuditLog",
  triggerName: string
) {
  if (harness.engine === "SQLITE") {
    await harness.execRaw(`DROP TRIGGER IF EXISTS "${triggerName}";`);
  } else {
    const fnName = `${triggerName}_fn`;
    await harness.execRaw(`DROP TRIGGER IF EXISTS "${triggerName}" ON "${tableName}";`);
    await harness.execRaw(`DROP FUNCTION IF EXISTS "${fnName}"();`);
  }
}

// =============================================================================
// 1. FORWARD MIGRATION M11 VERIFICATION ON DISPOSABLE EMBEDDED POSTGRESQL
// =============================================================================
describe("Task 2 — Forward Migration M11 Verification (Disposable Embedded PostgreSQL / PGlite 18.6)", () => {
  const m1ToM10 = [
    "20260811000000_init_postgres",
    "20261021000000_add_stage_cost_line_item",
    "20261101000000_smr_vendor_bill_ipc_backfill",
    "20261101010000_automated_data_repair_and_reconciliation",
    "20261108000000_unify_ready_record_columns",
    "20261109000000_durable_idempotency_issuance_settings",
    "20261110000000_schema_parity_and_accounting_reconciliation",
    "20261111000000_safe_journal_discrepancy_forward_fix",
    "20261112000000_consumed_download_token_forward_fix",
    "20261113000000_enforce_consumed_download_token_uniqueness",
  ];
  const m11 = "20261114000000_payroll_batch_source_provenance";

  it("M11 Fresh Install (M1..M11) & Upgrade (M10 -> M11) with untouched M1..M10 checksums and 0-migration repeat deploy", async () => {
    const totalRepoMigrations = fs
      .readdirSync(path.join(process.cwd(), "prisma", "migrations"), { withFileTypes: true })
      .filter((d) => d.isDirectory()).length;

    // Part 1: Fresh install
    const fresh = await createDisposablePostgresServer();
    try {
      const deploy1 = await runPrismaMigrateDeploy(fresh.databaseUrl);
      expect(deploy1.stdout).toContain(`${totalRepoMigrations} migrations found in prisma/migrations`);
      expect(deploy1.stdout).toContain(`Applying migration \`${m11}\``);
      expect(deploy1.stdout).toContain("All migrations have been successfully applied");

      const idxRes = await fresh.pg.query<{ relname: string; indisunique: boolean; indisvalid: boolean }>(
        `SELECT idx.relname, ix.indisunique, ix.indisvalid
         FROM pg_class idx
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         WHERE idx.relname IN (
           'PayrollBatchSource_groupTimesheetId_key',
           'PayrollBatchSource_payrollBatchId_idx',
           'PayrollReadyRecord_payroll_batch_id_idx'
         )
         ORDER BY idx.relname;`
      );
      expect(idxRes.rows).toEqual([
        { relname: "PayrollBatchSource_groupTimesheetId_key", indisunique: true, indisvalid: true },
        { relname: "PayrollBatchSource_payrollBatchId_idx", indisunique: false, indisvalid: true },
        { relname: "PayrollReadyRecord_payroll_batch_id_idx", indisunique: false, indisvalid: true },
      ]);

      const deploy2 = await runPrismaMigrateDeploy(fresh.databaseUrl);
      expect(deploy2.stdout).toContain("No pending migrations to apply.");
      expect(deploy2.stdout).not.toContain("Applying migration");
    } finally {
      await fresh.close();
    }

    // Part 2: Upgrade from M10 -> M11 with pre-existing PayrollBatch, GroupTimesheet & PayrollReadyRecord rows
    const upgrade = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgrade.pg, m1ToM10);

      // Seed existing M10 rows before applying M11
      await upgrade.pg.exec(`
        INSERT INTO "Client" ("id", "code", "name", "type", "status", "createdAt", "updatedAt")
        VALUES ('cl-m10', 'CL-M10', 'M10 Client', 'CLIENT', 'ACTIVE', NOW(), NOW());
        INSERT INTO "Contract" ("id", "code", "clientId", "title", "value", "type", "status", "createdAt", "updatedAt")
        VALUES ('cnt-m10', 'CNT-M10', 'cl-m10', 'M10 Contract', 100000, 'Manpower', 'ACTIVE', NOW(), NOW());
        INSERT INTO "ManpowerRequirement" ("id", "code", "client_id", "contract_id", "request_title", "request_date", "required_start_date", "requested_by", "status", "created_at", "updated_at")
        VALUES ('mr-m10', 'MR-M10', 'cl-m10', 'cnt-m10', 'M10 Req', NOW(), NOW(), 'Ops', 'APPROVED', NOW(), NOW());
        INSERT INTO "Worker" ("id", "code", "first_name", "last_name", "full_name", "status", "createdAt", "updatedAt")
        VALUES ('wrk-m10', 'WRK-M10', 'Ali', 'Hassan', 'Ali Hassan', 'ACTIVE', NOW(), NOW());
        INSERT INTO "GroupTimesheet" ("id", "code", "manpower_requirement_id", "client_id", "contract_id", "period_start", "period_end", "status", "created_at", "updated_at")
        VALUES ('gt-m10', 'GT-M10', 'mr-m10', 'cl-m10', 'cnt-m10', NOW(), NOW(), 'APPROVED', NOW(), NOW());
        INSERT INTO "PayrollBatch" ("id", "code", "name", "status", "totalAmount", "createdBy", "createdAt", "updatedAt")
        VALUES ('pb-m10', 'PAY-M10', 'Pre-M11 Batch', 'DRAFT', 1000, 'HR', NOW(), NOW());
        INSERT INTO "PayrollReadyRecord" ("id", "code", "worker_id", "group_timesheet_id", "status", "processing_status", "createdAt", "updatedAt")
        VALUES ('prr-m10', 'PRR-M10', 'wrk-m10', 'gt-m10', 'PENDING', 'PENDING', NOW(), NOW());
      `);

      const preChecksums = await upgrade.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(preChecksums.rows).toHaveLength(10);

      const deployUpg = await runPrismaMigrateDeploy(upgrade.databaseUrl);
      expect(deployUpg.stdout).toContain(`${totalRepoMigrations} migrations found in prisma/migrations`);
      expect(deployUpg.stdout).toContain(`Applying migration \`${m11}\``);
      expect(deployUpg.stdout).not.toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployUpg.stdout).toContain("All migrations have been successfully applied");

      const postChecksums = await upgrade.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(postChecksums.rows).toHaveLength(totalRepoMigrations);
      for (const pre of preChecksums.rows) {
        const post = postChecksums.rows.find((r) => r.migration_name === pre.migration_name);
        expect(post?.checksum).toBe(pre.checksum);
      }
      const m11Row = postChecksums.rows.find((r) => r.migration_name === m11);
      expect(m11Row?.checksum).toBe(computeMigrationChecksum(m11));

      // Verify existing M10 rows survived intact and payroll_batch_id column is nullable
      const prrRow = await upgrade.pg.query<{ id: string; payroll_batch_id: string | null }>(
        `SELECT id, payroll_batch_id FROM "PayrollReadyRecord" WHERE id = 'prr-m10';`
      );
      expect(prrRow.rows).toEqual([{ id: "prr-m10", payroll_batch_id: null }]);

      // Verify repeat deploy is a clean 0-migration no-op
      const deployRepeat = await runPrismaMigrateDeploy(upgrade.databaseUrl);
      expect(deployRepeat.stdout).toContain("No pending migrations to apply.");
      expect(deployRepeat.stdout).not.toContain("Applying migration");
    } finally {
      await upgrade.close();
    }
  }, 60000);
});

// =============================================================================
// 2. SCENARIOS A-J ON BOTH DISPOSABLE SQLITE AND DISPOSABLE EMBEDDED POSTGRESQL
// =============================================================================
function registerTask2Suite(label: string, createHarness: () => Promise<DbHarness>) {
  describe(`Task 2 — Payroll Source Eligibility, Strict Approved Hours & Atomic Consumption [${label}]`, () => {
    let harness: DbHarness;

    beforeAll(async () => {
      harness = await createHarness();
      const value = JSON.stringify({ payrollProrateAllowancesWithHours: false });
      await harness.client.systemSetting.upsert({ where: { key: "global_settings" }, create: { key: "global_settings", value }, update: { value } });
    }, 60000);

    afterAll(async () => {
      if (harness) {
        await harness.teardown();
      }
    });

    it("F. Rejects compilation when no eligible approved work exists (no fabricated 160h/12h or WRK-YNB-101/102 fallback)", async () => {
      // Seed only DRAFT and PROCESSED timesheets while WRK-YNB-101 & WRK-YNB-102 exist in Worker table
      const { timesheet: draftTs } = await seedTimesheet(harness, {
        tag: "F-DRAFT",
        status: "DRAFT",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 160,
            overtimeHours: 12,
            approvedRegularHours: 160,
            approvedOvertimeHours: 12,
          },
        ],
      });
      const { timesheet: procTs } = await seedTimesheet(harness, {
        tag: "F-PROC",
        status: "PROCESSED",
        lines: [
          {
            workerId: harness.seedContext.workerB.id,
            regularHours: 160,
            overtimeHours: 12,
            approvedRegularHours: 160,
            approvedOvertimeHours: 12,
          },
        ],
      });

      const before = await snapshotDbCounts(harness.client, [draftTs.id, procTs.id]);

      // Automatic selection with legacy workerCodes payload MUST NOT fabricate attendance
      const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({
          name: "Attempted Fabricated Fallback Batch",
          workerCodes: ["WRK-YNB-101", "WRK-YNB-102"],
        }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe("NO_ELIGIBLE_APPROVED_WORK");

      const after = await snapshotDbCounts(harness.client, [draftTs.id, procTs.id]);
      expect(after).toEqual(before);
    });

    it("A. Compiles eligible APPROVED unconsumed work with exact amounts, durable provenance, ready-record links, and actor audit; automatic mode ignores DRAFT/REJECTED/PROCESSED", async () => {
      const { timesheet: tsDraft } = await seedTimesheet(harness, {
        tag: "A-DRAFT",
        status: "DRAFT",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 100,
            overtimeHours: 5,
            approvedRegularHours: 100,
            approvedOvertimeHours: 5,
          },
        ],
      });
      const { timesheet: tsRejected } = await seedTimesheet(harness, {
        tag: "A-REJ",
        status: "REJECTED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 80,
            overtimeHours: 0,
            approvedRegularHours: 80,
            approvedOvertimeHours: 0,
          },
        ],
      });
      const { timesheet: tsApproved, readyRecords } = await seedTimesheet(harness, {
        tag: "A-OK",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id, // hourly=25, ot=37.5, allowances=500+250=750
            regularHours: 170,
            overtimeHours: 15,
            approvedRegularHours: 120, // 120 * 25 = 3000
            approvedOvertimeHours: 10, // 10 * 37.5 = 375 -> net = 3000 + 375 + 750 = 4125
          },
          {
            workerId: harness.seedContext.workerB.id, // hourly=30, ot=45, allowances=600+300=900
            regularHours: 160,
            overtimeHours: 8,
            approvedRegularHours: 100, // 100 * 30 = 3000
            approvedOvertimeHours: 4, // 4 * 45 = 180 -> net = 3000 + 180 + 900 = 4080
          },
        ],
      });

      const beforeAudits = await harness.client.auditLog.count({ where: { entity: "PayrollBatch" } });

      // Automatic selection (no timesheetIds) must pick ONLY tsApproved
      const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "October Approved Payroll Batch" }),
      });
      expect(res.status).toBe(200);
      const batch = await res.json();

      expect(batch.status).toBe("DRAFT");
      expect(batch.totalAmount).toBe(8205); // 4125 + 4080
      expect(batch.createdBy).toContain(harness.users.hr.email);
      expect(batch.payslips).toHaveLength(2);
      expect(batch.sources).toHaveLength(1);
      expect(batch.sources[0].groupTimesheetId).toBe(tsApproved.id);
      expect(batch.sources[0].totalRegularHours).toBe(220);
      expect(batch.sources[0].totalOvertimeHours).toBe(14);
      expect(batch.sources[0].workerCount).toBe(2);

      const slipA = batch.payslips.find((p: any) => p.workerId === harness.seedContext.workerA.id);
      const slipB = batch.payslips.find((p: any) => p.workerId === harness.seedContext.workerB.id);
      expect(slipA.regularHours).toBe(120);
      expect(slipA.overtimeHours).toBe(10);
      expect(slipA.basicSalary).toBe(3000);
      expect(slipA.overtimeSalary).toBe(375);
      expect(slipA.allowances).toBe(750);
      expect(slipA.netSalary).toBe(4125);

      expect(slipB.regularHours).toBe(100);
      expect(slipB.overtimeHours).toBe(4);
      expect(slipB.basicSalary).toBe(3000);
      expect(slipB.overtimeSalary).toBe(180);
      expect(slipB.allowances).toBe(900);
      expect(slipB.netSalary).toBe(4080);

      // Verify DB persistence: tsApproved -> PROCESSED; draft & rejected untouched
      const [dbApproved, dbDraft, dbRejected, dbReady, dbSources, dbAudits] = await Promise.all([
        harness.client.groupTimesheet.findUnique({ where: { id: tsApproved.id } }),
        harness.client.groupTimesheet.findUnique({ where: { id: tsDraft.id } }),
        harness.client.groupTimesheet.findUnique({ where: { id: tsRejected.id } }),
        harness.client.payrollReadyRecord.findMany({ where: { group_timesheet_id: tsApproved.id } }),
        harness.client.payrollBatchSource.findMany({ where: { payrollBatchId: batch.id } }),
        harness.client.auditLog.findMany({
          where: { entity: "PayrollBatch", entityId: batch.id },
        }),
      ]);
      expect(dbApproved.status).toBe("PROCESSED");
      expect(dbDraft.status).toBe("DRAFT");
      expect(dbRejected.status).toBe("REJECTED");
      expect(dbReady).toHaveLength(readyRecords.length);
      for (const rr of dbReady) {
        expect(rr.status).toBe("PROCESSED");
        expect(rr.processing_status).toBe("PROCESSED");
        expect(rr.payroll_batch_id).toBe(batch.id);
      }
      expect(dbSources).toHaveLength(1);
      expect(dbSources[0].groupTimesheetId).toBe(tsApproved.id);
      expect(dbAudits).toHaveLength(1);
      expect(dbAudits[0].action).toBe("CREATE");
      expect(dbAudits[0].details).toContain(harness.users.hr.email);
      expect(dbAudits[0].details).toContain(tsApproved.code);
      expect(await harness.client.auditLog.count({ where: { entity: "PayrollBatch" } })).toBe(beforeAudits + 1);
    });

    it("B. Rejects explicit DRAFT, REJECTED, PENDING_VERIFICATION, missing, and PROCESSED timesheet IDs without any DB mutation", async () => {
      const { timesheet: tsDraft } = await seedTimesheet(harness, {
        tag: "B-DRAFT",
        status: "DRAFT",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 80, overtimeHours: 4, approvedRegularHours: 80, approvedOvertimeHours: 4 }],
      });
      const { timesheet: tsRejected } = await seedTimesheet(harness, {
        tag: "B-REJ",
        status: "REJECTED",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 80, overtimeHours: 4, approvedRegularHours: 80, approvedOvertimeHours: 4 }],
      });
      const { timesheet: tsPending } = await seedTimesheet(harness, {
        tag: "B-PEND",
        status: "PENDING_VERIFICATION",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 80, overtimeHours: 4, approvedRegularHours: 80, approvedOvertimeHours: 4 }],
      });
      const { timesheet: tsProcessed } = await seedTimesheet(harness, {
        tag: "B-PROC",
        status: "PROCESSED",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 80, overtimeHours: 4, approvedRegularHours: 80, approvedOvertimeHours: 4 }],
      });

      const trackedIds = [tsDraft.id, tsRejected.id, tsPending.id, tsProcessed.id];
      const before = await snapshotDbCounts(harness.client, trackedIds);

      const cases = [
        { id: tsDraft.id, expectedStatus: 400, expectedReason: "NOT_APPROVED" },
        { id: tsRejected.id, expectedStatus: 400, expectedReason: "NOT_APPROVED" },
        { id: tsPending.id, expectedStatus: 400, expectedReason: "NOT_APPROVED" },
        { id: "non-existent-timesheet-id-999", expectedStatus: 400, expectedReason: "NOT_FOUND" },
        { id: tsProcessed.id, expectedStatus: 409, expectedReason: "ALREADY_PROCESSED" },
      ];

      for (const c of cases) {
        const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.hr),
          },
          body: JSON.stringify({ name: `Reject ${c.expectedReason}`, timesheetIds: [c.id] }),
        });
        expect(res.status).toBe(c.expectedStatus);
        const body = await res.json();
        expect(body.invalidTimesheets?.some((r: any) => r.id === c.id && r.reason === c.expectedReason)).toBe(true);
      }

      const after = await snapshotDbCounts(harness.client, trackedIds);
      expect(after).toEqual(before);
    });

    it("C. Rejects mixed valid + invalid explicit selections atomically without compiling a partial batch", async () => {
      const { timesheet: tsValid } = await seedTimesheet(harness, {
        tag: "C-VALID",
        status: "APPROVED",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 100, overtimeHours: 5, approvedRegularHours: 100, approvedOvertimeHours: 5 }],
      });
      const { timesheet: tsDraft } = await seedTimesheet(harness, {
        tag: "C-DRAFT",
        status: "DRAFT",
        lines: [{ workerId: harness.seedContext.workerB.id, regularHours: 100, overtimeHours: 5, approvedRegularHours: 100, approvedOvertimeHours: 5 }],
      });
      const { timesheet: tsProcessed } = await seedTimesheet(harness, {
        tag: "C-PROC",
        status: "PROCESSED",
        lines: [{ workerId: harness.seedContext.workerB.id, regularHours: 100, overtimeHours: 5, approvedRegularHours: 100, approvedOvertimeHours: 5 }],
      });

      const trackedIds = [tsValid.id, tsDraft.id, tsProcessed.id];
      const before = await snapshotDbCounts(harness.client, trackedIds);

      for (const badId of [tsDraft.id, "missing-ts-id-C", tsProcessed.id]) {
        const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.admin),
          },
          body: JSON.stringify({
            name: `Mixed Batch ${badId}`,
            timesheetIds: [tsValid.id, badId],
          }),
        });
        expect([400, 409]).toContain(res.status);
      }

      const after = await snapshotDbCounts(harness.client, trackedIds);
      expect(after).toEqual(before);

      // Cleanly consume tsValid so it doesn't linger in automatic selection tests later
      const okRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.admin),
        },
        body: JSON.stringify({ name: "Valid After Mixed Reject", timesheetIds: [tsValid.id] }),
      });
      expect(okRes.status).toBe(200);
    });

    it("D. Strictly preserves explicit approved zero regular hours and approved zero overtime hours (never falls back to raw hours)", async () => {
      const { timesheet: tsZeroReg } = await seedTimesheet(harness, {
        tag: "D-ZREG",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id, // hourly=25, ot=37.5, allowances=750
            regularHours: 160,
            overtimeHours: 12,
            approvedRegularHours: 0, // MUST stay 0, NOT 160
            approvedOvertimeHours: 8, // 8 * 37.5 = 300
          },
        ],
      });
      const { timesheet: tsZeroOt } = await seedTimesheet(harness, {
        tag: "D-ZOT",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerB.id, // hourly=30, ot=45, allowances=900
            regularHours: 160,
            overtimeHours: 20,
            approvedRegularHours: 100, // 100 * 30 = 3000
            approvedOvertimeHours: 0, // MUST stay 0, NOT 20
          },
        ],
      });
      const { timesheet: tsBothZero } = await seedTimesheet(harness, {
        tag: "D-ZBOTH",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id, // hourly=25, ot=37.5, allowances=750
            regularHours: 160,
            overtimeHours: 16,
            approvedRegularHours: 0, // MUST stay 0
            approvedOvertimeHours: 0, // MUST stay 0
          },
        ],
      });

      const res1 = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "Zero Approved Reg & Zero Approved OT", timesheetIds: [tsZeroReg.id, tsZeroOt.id] }),
      });
      expect(res1.status).toBe(200);
      const b1 = await res1.json();
      const sA = b1.payslips.find((p: any) => p.workerId === harness.seedContext.workerA.id);
      const sB = b1.payslips.find((p: any) => p.workerId === harness.seedContext.workerB.id);

      expect(sA.regularHours).toBe(0);
      expect(sA.basicSalary).toBe(0);
      expect(sA.overtimeHours).toBe(8);
      expect(sA.overtimeSalary).toBe(300);
      expect(sA.allowances).toBe(750);
      expect(sA.netSalary).toBe(1050);

      expect(sB.regularHours).toBe(100);
      expect(sB.basicSalary).toBe(3000);
      expect(sB.overtimeHours).toBe(0);
      expect(sB.overtimeSalary).toBe(0);
      expect(sB.allowances).toBe(900);
      expect(sB.netSalary).toBe(3900);
      expect(b1.totalAmount).toBe(4950);

      const res2 = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "Both Zero Approved Hours", timesheetIds: [tsBothZero.id] }),
      });
      expect(res2.status).toBe(200);
      const b2 = await res2.json();
      expect(b2.payslips).toHaveLength(1);
      expect(b2.payslips[0].regularHours).toBe(0);
      expect(b2.payslips[0].overtimeHours).toBe(0);
      expect(b2.payslips[0].basicSalary).toBe(0);
      expect(b2.payslips[0].overtimeSalary).toBe(0);
      expect(b2.payslips[0].netSalary).toBe(750);
    });

    it("E. Rejects negative/non-finite approved hours and excludes ineligible workers without mutation", async () => {
      const { timesheet: tsNegReg } = await seedTimesheet(harness, {
        tag: "E-NEGR",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 160,
            overtimeHours: 10,
            approvedRegularHours: -5,
            approvedOvertimeHours: 4,
          },
        ],
      });
      const { timesheet: tsNegOt } = await seedTimesheet(harness, {
        tag: "E-NEGO",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 160,
            overtimeHours: 10,
            approvedRegularHours: 100,
            approvedOvertimeHours: -2,
          },
        ],
      });
      const { timesheet: tsIneligibleOnly } = await seedTimesheet(harness, {
        tag: "E-INELIG",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.ineligibleWorker.id,
            regularHours: 160,
            overtimeHours: 10,
            approvedRegularHours: 160,
            approvedOvertimeHours: 10,
          },
        ],
      });
      const { timesheet: tsEmptyLines } = await seedTimesheet(harness, {
        tag: "E-EMPTY",
        status: "APPROVED",
        withReadyRecords: false,
        lines: [],
      });

      const trackedIds = [tsNegReg.id, tsNegOt.id, tsIneligibleOnly.id, tsEmptyLines.id];
      const before = await snapshotDbCounts(harness.client, trackedIds);

      try {
        for (const badTs of [tsNegReg, tsNegOt]) {
          const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: signAuthHeader(harness.users.hr),
            },
            body: JSON.stringify({ name: `Reject Negative ${badTs.code}`, timesheetIds: [badTs.id] }),
          });
          expect(res.status).toBe(400);
          const body = await res.json();
          expect(body.code).toBe("INVALID_APPROVED_HOURS");
        }

        // PostgreSQL supports NaN and Infinity in DOUBLE PRECISION columns — verify strict rejection on PG
        if (harness.engine === "EMBEDDED_POSTGRES_PGLITE") {
          const { timesheet: tsNan } = await seedTimesheet(harness, {
            tag: "E-NAN",
            status: "APPROVED",
            lines: [
              {
                workerId: harness.seedContext.workerA.id,
                regularHours: 160,
                overtimeHours: 10,
                approvedRegularHours: 10,
                approvedOvertimeHours: 2,
              },
            ],
          });
          try {
            await harness.execRaw(
              `UPDATE "GroupTimesheetWorker" SET approved_regular_hours = 'NaN'::double precision WHERE group_timesheet_id = '${tsNan.id}';`
            );
            const beforeNan = await snapshotDbCounts(harness.client, [tsNan.id]);
            const nanRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: signAuthHeader(harness.users.hr),
              },
              body: JSON.stringify({ name: "Reject NaN Hours", timesheetIds: [tsNan.id] }),
            });
            expect(nanRes.status).toBe(400);
            expect((await nanRes.json()).code).toBe("INVALID_APPROVED_HOURS");
            expect(await snapshotDbCounts(harness.client, [tsNan.id])).toEqual(beforeNan);

            await harness.execRaw(
              `UPDATE "GroupTimesheetWorker" SET approved_regular_hours = 10, approved_overtime_hours = 'Infinity'::double precision WHERE group_timesheet_id = '${tsNan.id}';`
            );
            const infRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: signAuthHeader(harness.users.hr),
              },
              body: JSON.stringify({ name: "Reject Infinity Hours", timesheetIds: [tsNan.id] }),
            });
            expect(infRes.status).toBe(400);
            expect((await infRes.json()).code).toBe("INVALID_APPROVED_HOURS");
            expect(await snapshotDbCounts(harness.client, [tsNan.id])).toEqual(beforeNan);
          } finally {
            await harness.execRaw(
              `UPDATE "GroupTimesheetWorker" SET approved_regular_hours = 0, approved_overtime_hours = 0 WHERE group_timesheet_id = '${tsNan.id}';`
            );
            await harness.client.groupTimesheet.update({ where: { id: tsNan.id }, data: { status: "REJECTED" } });
          }
        }

        // Ineligible-only and empty-lines timesheets rejected cleanly
        const ineligRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.hr),
          },
          body: JSON.stringify({ name: "Ineligible Only", timesheetIds: [tsIneligibleOnly.id] }),
        });
        expect(ineligRes.status).toBe(400);
        expect((await ineligRes.json()).invalidTimesheets?.[0]?.reason).toBe("NO_ELIGIBLE_WORKER_LINES");

        const emptyRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.hr),
          },
          body: JSON.stringify({ name: "Empty Lines", timesheetIds: [tsEmptyLines.id] }),
        });
        expect(emptyRes.status).toBe(400);
        expect((await emptyRes.json()).invalidTimesheets?.[0]?.reason).toBe("NO_WORKER_LINES");

        const after = await snapshotDbCounts(harness.client, trackedIds);
        expect(after).toEqual(before);
      } finally {
        // Mark negative/empty fixtures REJECTED so later automatic tests stay clean
        await harness.client.groupTimesheet.updateMany({
          where: { id: { in: trackedIds } },
          data: { status: "REJECTED" },
        });
      }

      // Verify a mixed eligible + ineligible worker timesheet compiles ONLY the eligible worker
      const { timesheet: tsMixedEligibility } = await seedTimesheet(harness, {
        tag: "E-MIXELIG",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 100,
            overtimeHours: 0,
            approvedRegularHours: 80, // 80 * 25 + 750 = 2750
            approvedOvertimeHours: 0,
          },
          {
            workerId: harness.seedContext.ineligibleWorker.id,
            regularHours: 100,
            overtimeHours: 10,
            approvedRegularHours: 100,
            approvedOvertimeHours: 10,
          },
        ],
      });
      const mixRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "Mixed Worker Eligibility", timesheetIds: [tsMixedEligibility.id] }),
      });
      expect(mixRes.status).toBe(200);
      const mixBatch = await mixRes.json();
      expect(mixBatch.payslips).toHaveLength(1);
      expect(mixBatch.payslips[0].workerId).toBe(harness.seedContext.workerA.id);
      expect(mixBatch.totalAmount).toBe(2750);
    });

    it("G. Blocks repeated compilation of already-consumed work via both explicit selection (409) and automatic selection (400)", async () => {
      const { timesheet: tsOnce } = await seedTimesheet(harness, {
        tag: "G-ONCE",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 120,
            overtimeHours: 6,
            approvedRegularHours: 120,
            approvedOvertimeHours: 6,
          },
        ],
      });

      const firstRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "First Consume", timesheetIds: [tsOnce.id] }),
      });
      expect(firstRes.status).toBe(200);

      const afterFirst = await snapshotDbCounts(harness.client, [tsOnce.id]);

      // Repeat with explicit timesheetId -> 409 TIMESHEET_ALREADY_CONSUMED
      const repeatExplicit = await fetch(`${harness.workerB.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.admin),
        },
        body: JSON.stringify({ name: "Duplicate Explicit", timesheetIds: [tsOnce.id] }),
      });
      expect(repeatExplicit.status).toBe(409);
      const repeatBody = await repeatExplicit.json();
      expect(repeatBody.code).toBe("TIMESHEET_ALREADY_CONSUMED");

      // Repeat with automatic selection -> 400 NO_ELIGIBLE_APPROVED_WORK
      const repeatAuto = await fetch(`${harness.workerB.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.admin),
        },
        body: JSON.stringify({ name: "Duplicate Auto" }),
      });
      expect(repeatAuto.status).toBe(400);
      expect((await repeatAuto.json()).code).toBe("NO_ELIGIBLE_APPROVED_WORK");

      // Zero duplicate batches, payslips, sources, or audits created
      const afterRepeats = await snapshotDbCounts(harness.client, [tsOnce.id]);
      expect(afterRepeats).toEqual(afterFirst);
    });

    it("H. Concurrent identical requests and concurrent overlapping requests consume each source at most once across worker processes", async () => {
      // H1: 6 identical concurrent requests targeting the same APPROVED timesheet across workerA & workerB
      const { timesheet: tsIdentical } = await seedTimesheet(harness, {
        tag: "H1-IDENT",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 140,
            overtimeHours: 5,
            approvedRegularHours: 140,
            approvedOvertimeHours: 5,
          },
        ],
      });

      const beforeH1 = await snapshotDbCounts(harness.client, [tsIdentical.id]);

      const identicalResponses = await Promise.all(
        Array.from({ length: 6 }, (_, idx) => {
          const targetUrl = idx % 2 === 0 ? harness.workerA.baseUrl : harness.workerB.baseUrl;
          const caller = idx % 2 === 0 ? harness.users.hr : harness.users.admin;
          return fetch(`${targetUrl}/batches`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: signAuthHeader(caller),
            },
            body: JSON.stringify({
              name: `Concurrent Identical #${idx + 1}`,
              timesheetIds: [tsIdentical.id],
            }),
          }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
        })
      );

      const h1Successes = identicalResponses.filter((r) => r.status === 200);
      const h1Conflicts = identicalResponses.filter((r) => r.status === 409);
      expect(h1Successes).toHaveLength(1);
      expect(h1Conflicts).toHaveLength(5);

      const afterH1 = await snapshotDbCounts(harness.client, [tsIdentical.id]);
      expect(afterH1.batches).toBe(beforeH1.batches + 1);
      expect(afterH1.payslips).toBe(beforeH1.payslips + 1);
      expect(afterH1.sources).toBe(beforeH1.sources + 1);
      expect(afterH1.audits).toBe(beforeH1.audits + 1);
      expect(
        await harness.client.payrollBatchSource.count({ where: { groupTimesheetId: tsIdentical.id } })
      ).toBe(1);

      // H2: Concurrent OVERLAPPING requests: [ts1, ts2] on workerA vs [ts2, ts3] on workerB (and reverse order [ts3, ts2])
      const { timesheet: ts1 } = await seedTimesheet(harness, {
        tag: "H2-OV1",
        status: "APPROVED",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 80, overtimeHours: 0, approvedRegularHours: 80, approvedOvertimeHours: 0 }],
      });
      const { timesheet: ts2 } = await seedTimesheet(harness, {
        tag: "H2-OV2",
        status: "APPROVED",
        lines: [{ workerId: harness.seedContext.workerB.id, regularHours: 90, overtimeHours: 0, approvedRegularHours: 90, approvedOvertimeHours: 0 }],
      });
      const { timesheet: ts3 } = await seedTimesheet(harness, {
        tag: "H2-OV3",
        status: "APPROVED",
        lines: [{ workerId: harness.seedContext.workerA.id, regularHours: 70, overtimeHours: 0, approvedRegularHours: 70, approvedOvertimeHours: 0 }],
      });

      const beforeH2 = await snapshotDbCounts(harness.client, [ts1.id, ts2.id, ts3.id]);

      const [ovA, ovB] = await Promise.all([
        fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.hr),
          },
          body: JSON.stringify({ name: "Overlap A [1,2]", timesheetIds: [ts1.id, ts2.id] }),
        }).then(async (r) => ({ side: "A", status: r.status, body: await r.json().catch(() => ({})) })),
        fetch(`${harness.workerB.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(harness.users.admin),
          },
          body: JSON.stringify({ name: "Overlap B [3,2]", timesheetIds: [ts3.id, ts2.id] }),
        }).then(async (r) => ({ side: "B", status: r.status, body: await r.json().catch(() => ({})) })),
      ]);

      const ovResults = [ovA, ovB];
      const ovWinners = ovResults.filter((r) => r.status === 200);
      const ovLosers = ovResults.filter((r) => r.status === 409);
      expect(ovWinners).toHaveLength(1);
      expect(ovLosers).toHaveLength(1);

      const afterH2 = await snapshotDbCounts(harness.client, [ts1.id, ts2.id, ts3.id]);
      expect(afterH2.batches).toBe(beforeH2.batches + 1);
      expect(afterH2.sources).toBe(beforeH2.sources + 2);
      expect(afterH2.audits).toBe(beforeH2.audits + 1);

      // Shared ts2 is consumed exactly once; the losing non-overlapping timesheet remains APPROVED and unconsumed
      expect(await harness.client.payrollBatchSource.count({ where: { groupTimesheetId: ts2.id } })).toBe(1);
      const remainingTsId = ovWinners[0].side === "A" ? ts3.id : ts1.id;
      const remainingTs = await harness.client.groupTimesheet.findUnique({ where: { id: remainingTsId } });
      expect(remainingTs.status).toBe("APPROVED");
      expect(await harness.client.payrollBatchSource.count({ where: { groupTimesheetId: remainingTsId } })).toBe(0);

      // Cleanly compile the remaining unconsumed timesheet to confirm it was never stuck
      const followUpRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({ name: "Compile Remaining Unconsumed", timesheetIds: [remainingTsId] }),
      });
      expect(followUpRes.status).toBe(200);
    }, 30000);

    it("I. Real DB trigger failures during Payslip, PayrollBatchSource, or AuditLog writes roll back all mutations atomically", async () => {
      const { timesheet: tsRollback } = await seedTimesheet(harness, {
        tag: "I-RB",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 150,
            overtimeHours: 10,
            approvedRegularHours: 150,
            approvedOvertimeHours: 10,
          },
        ],
      });

      const beforeAllTriggers = await snapshotDbCounts(harness.client, [tsRollback.id]);

      const triggerStages: Array<{ table: "Payslip" | "PayrollBatchSource" | "AuditLog"; name: string }> = [
        { table: "PayrollBatchSource", name: "trg_t2_fail_source" },
        { table: "Payslip", name: "trg_t2_fail_payslip" },
        { table: "AuditLog", name: "trg_t2_fail_audit" },
      ];

      for (const stage of triggerStages) {
        await installFailTrigger(harness, stage.table, stage.name);
        try {
          const failRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: signAuthHeader(harness.users.hr),
            },
            body: JSON.stringify({
              name: `Should Rollback On ${stage.table}`,
              timesheetIds: [tsRollback.id],
            }),
          });
          expect(failRes.status).toBe(500);

          const afterFail = await snapshotDbCounts(harness.client, [tsRollback.id]);
          expect(afterFail).toEqual(beforeAllTriggers);
        } finally {
          await dropFailTrigger(harness, stage.table, stage.name);
        }
      }

      // After removing all injected failure triggers, the exact same timesheet compiles cleanly
      const recoveryRes = await fetch(`${harness.workerA.baseUrl}/batches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(harness.users.hr),
        },
        body: JSON.stringify({
          name: "Clean Recovery After Rollbacks",
          timesheetIds: [tsRollback.id],
        }),
      });
      expect(recoveryRes.status).toBe(200);
      const recovered = await recoveryRes.json();
      expect(recovered.sources).toHaveLength(1);
      expect(recovered.sources[0].groupTimesheetId).toBe(tsRollback.id);
    });

    it("J. Unauthorized roles (Finance Manager and Viewer) receive HTTP 403 without any DB mutation", async () => {
      const { timesheet: tsAuth } = await seedTimesheet(harness, {
        tag: "J-AUTH",
        status: "APPROVED",
        lines: [
          {
            workerId: harness.seedContext.workerA.id,
            regularHours: 100,
            overtimeHours: 5,
            approvedRegularHours: 100,
            approvedOvertimeHours: 5,
          },
        ],
      });

      const before = await snapshotDbCounts(harness.client, [tsAuth.id]);

      for (const unauthorized of [harness.users.finance, harness.users.viewer]) {
        const res = await fetch(`${harness.workerA.baseUrl}/batches`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(unauthorized),
          },
          body: JSON.stringify({
            name: `Unauthorized by ${unauthorized.role}`,
            timesheetIds: [tsAuth.id],
          }),
        });
        expect(res.status).toBe(403);
      }

      const after = await snapshotDbCounts(harness.client, [tsAuth.id]);
      expect(after).toEqual(before);
    });
  });
}

registerTask2Suite("Disposable SQLite", createSqliteHarness);
registerTask2Suite("Disposable Embedded PostgreSQL (PGlite 18.6)", createEmbeddedPostgresHarness);
