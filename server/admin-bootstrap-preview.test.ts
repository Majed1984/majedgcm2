import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess, { spawn, ChildProcess } from "child_process";
import { PrismaClient } from "@prisma/client";
import {
  validateStartupEnv,
  isExplicitEphemeralPreviewMode,
  isEphemeralPreviewMode,
  resolvePreviewModePolicy,
} from "./init-env";
import {
  INITIAL_ADMIN_CLAIM_KEY,
  AdminProvisioningError,
  claimInitialAdminAtomically,
  getBrowserBootstrapPolicy,
  verifyBootstrapSetupCredential,
  validatePasswordComplexity,
  isInitialAdminProvisioned,
} from "./lib/admin-provisioning";
import { ConfigurableZatcaProvider } from "./lib/zatcaProvider";
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
} from "./lib/pglite-tcp-server";

const STRONG_JWT = "9f4b8c2a7e1d6f03b5a9e2c4d8f1a3b7c6e0d2f4a8b1c9e3d5f7a0b2c4e6d8f1";
const STRONG_CRON = "3c7e1a9d5b2f8e4a6c0d9b3f7e1a5c8d2b6f0a4e8c1d5b9f3a7e2c6d0b4f8a1c";
const STRONG_SETUP_TOKEN = "7a2e9c4f1b8d6a3e5c0f9b2d7e4a1c8f6b3d0e9a5c2f7b4d8e1a6c3f0b9d2e5a";
const STRONG_ADMIN_PW = "Gcm#Release2026!Secure";

interface SpawnedWorker {
  proc: ChildProcess;
  baseUrl: string;
  pid: number;
  getLogs: () => { stdout: string; stderr: string };
  stop: () => Promise<void>;
}

function createEmptyDisposableSqliteDb(prefix: string): { dbPath: string; dbUrl: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  const dbPath = path.join(dir, "test.db");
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
  childProcess.execFileSync(
    fs.existsSync(localPrismaBin) ? localPrismaBin : "npx",
    fs.existsSync(localPrismaBin)
      ? ["db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath]
      : ["prisma", "db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
      stdio: "pipe",
    }
  );

  return {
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
}

function spawnBootstrapWorker(
  envOverrides: Record<string, string | undefined>,
  instanceName: string
): Promise<SpawnedWorker> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-bootstrap-worker.ts");
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanEnv.JWT_SECRET;
    delete cleanEnv.CRON_SECRET;
    delete cleanEnv.INITIAL_ADMIN_BOOTSTRAP_ENABLED;
    delete cleanEnv.INITIAL_ADMIN_SETUP_TOKEN;
    delete cleanEnv.GCM_ALLOW_EPHEMERAL_PREVIEW;
    delete cleanEnv.K_SERVICE;
    delete cleanEnv.ZATCA_SIMULATION_MODE;
    delete cleanEnv.ZATCA_ENVIRONMENT;

    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) {
        delete cleanEnv[k];
      } else {
        cleanEnv[k] = v;
      }
    }
    cleanEnv.WORKER_INSTANCE_ID = instanceName;

    const localTsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );
    const proc = spawn(
      fs.existsSync(localTsxBin) ? localTsxBin : "npx",
      fs.existsSync(localTsxBin) ? [workerScript] : ["tsx", workerScript],
      {
        cwd: process.cwd(),
        env: cleanEnv,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    let stdoutBuf = "";
    let stderrBuf = "";
    let resolved = false;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(
          new Error(
            `Bootstrap worker ${instanceName} timed out.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`
          )
        );
      }
    }, 25000);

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
          baseUrl: `http://127.0.0.1:${Number(match[1])}`,
          pid: Number(match[2]),
          getLogs: () => ({ stdout: stdoutBuf, stderr: stderrBuf }),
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
        reject(
          new Error(
            `Bootstrap worker ${instanceName} exited prematurely (code=${code}, signal=${signal}).\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`
          )
        );
      }
    });
  });
}

describe("Secure Initial Admin Provisioning & Explicit Preview Mode Regressions", () => {
  describe("1–6 & 8–9 & 13: Bootstrap Policy, Auth Guards, Validation, Rollback & Restart Durability (Disposable SQLite)", () => {
    let sqliteFixture: { dbPath: string; dbUrl: string; cleanup: () => void };
    let db: PrismaClient;
    let activeWorkers: SpawnedWorker[] = [];

    beforeEach(() => {
      sqliteFixture = createEmptyDisposableSqliteDb("gcm-bootstrap-test");
      db = new PrismaClient({ datasources: { db: { url: sqliteFixture.dbUrl } } });
      activeWorkers = [];
    });

    afterEach(async () => {
      for (const w of activeWorkers) {
        await w.stop();
      }
      await db.$disconnect();
      sqliteFixture.cleanup();
    });

    it("Scenario 1 & 2: rejects anonymous bootstrap when disabled by default, rejects missing/wrong/query setup credentials without DB mutations, and enforces rate limiting", async () => {
      // A. Disabled by default (even with 0 users in DB)
      const disabledWorker = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
        },
        "disabled-default"
      );
      activeWorkers.push(disabledWorker);

      const statusDisabled = await fetch(`${disabledWorker.baseUrl}/api/auth/setup-status`).then((r) => r.json());
      expect(statusDisabled).toEqual({
        needsInitialAdmin: true,
        browserBootstrapEnabled: false,
        requiresSetupCredential: true,
        previewMode: false,
        demoAccountsEnabled: true,
        previewNotice: null,
      });

      const anonRes = await fetch(`${disabledWorker.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Attacker Admin",
          email: "attacker@company.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(anonRes.status).toBe(403);
      const anonBody = await anonRes.json();
      expect(anonBody.code).toBe("BOOTSTRAP_DISABLED");
      expect(anonBody.token).toBeUndefined();
      expect(await db.user.count()).toBe(0);
      expect(await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } })).toBeNull();
      expect(await db.auditLog.count()).toBe(0);

      await disabledWorker.stop();

      // B. Explicitly enabled with strong setup credential
      const enabledWorker = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        },
        "enabled-wrong-cred"
      );
      activeWorkers.push(enabledWorker);

      const statusEnabled = await fetch(`${enabledWorker.baseUrl}/api/auth/setup-status`).then((r) => r.json());
      expect(statusEnabled.needsInitialAdmin).toBe(true);
      expect(statusEnabled.browserBootstrapEnabled).toBe(true);
      expect(JSON.stringify(statusEnabled)).not.toContain(STRONG_SETUP_TOKEN);

      // Missing credential
      const missingCredRes = await fetch(`${enabledWorker.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "No Token User",
          email: "notoken@company.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(missingCredRes.status).toBe(403);
      expect((await missingCredRes.json()).code).toBe("INVALID_SETUP_CREDENTIAL");

      // Wrong credential
      const wrongCredRes = await fetch(`${enabledWorker.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: "wrong-token-value-1234567890abcdef1234567890abcdef",
          name: "Wrong Token User",
          email: "wrongtoken@company.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(wrongCredRes.status).toBe(403);
      const wrongBody = await wrongCredRes.json();
      expect(wrongBody.code).toBe("INVALID_SETUP_CREDENTIAL");
      expect(wrongBody.token).toBeUndefined();

      // Credential passed in URL query string must be rejected
      const queryCredRes = await fetch(
        `${enabledWorker.baseUrl}/api/auth/bootstrap-admin?setupToken=${encodeURIComponent(STRONG_SETUP_TOKEN)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Query Token User",
            email: "querytoken@company.sa",
            password: STRONG_ADMIN_PW,
          }),
        }
      );
      expect(queryCredRes.status).toBe(400);
      expect((await queryCredRes.json()).code).toBe("SETUP_CREDENTIAL_IN_QUERY_FORBIDDEN");

      // Zero users, zero claim records, zero audit logs created across all rejected attempts
      expect(await db.user.count()).toBe(0);
      expect(await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } })).toBeNull();
      expect(await db.auditLog.count()).toBe(0);

      // Rate limiting kicks in after max 10 requests per IP window (already sent 3 above; send 8 more)
      let saw429 = false;
      for (let i = 0; i < 8; i++) {
        const res = await fetch(`${enabledWorker.baseUrl}/api/auth/bootstrap-admin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setupToken: "invalid-attempt",
            name: "Brute",
            email: "brute@company.sa",
            password: STRONG_ADMIN_PW,
          }),
        });
        if (res.status === 429) {
          const body = await res.json();
          expect(body.code).toBe("BOOTSTRAP_RATE_LIMITED");
          saw429 = true;
          break;
        }
      }
      expect(saw429).toBe(true);
      expect(await db.user.count()).toBe(0);
      expect(await db.auditLog.count()).toBe(0);

      const logs = enabledWorker.getLogs();
      expect(logs.stdout + logs.stderr).not.toContain(STRONG_SETUP_TOKEN);
    }, 40000);

    it("Scenario 3, 4, 6, 9 & 13: rejects invalid input without partial writes, provisions with valid credential, blocks repeat claims & survives restart, and authenticates protected APIs", async () => {
      const worker1 = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        },
        "authorized-provision-1"
      );
      activeWorkers.push(worker1);

      // Scenario 6: Invalid input (weak password + prohibited demo domain) produces 400 with ZERO partial writes
      const badInputRes = await fetch(`${worker1.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: STRONG_SETUP_TOKEN,
          name: "Bad Input Admin",
          email: "demo@gcm-demo.com",
          password: "short",
        }),
      });
      expect(badInputRes.status).toBe(400);
      const badInputBody = await badInputRes.json();
      expect(badInputBody.code).toBe("INVALID_BOOTSTRAP_INPUT");
      expect(Array.isArray(badInputBody.errors)).toBe(true);
      expect(badInputBody.errors.length).toBeGreaterThanOrEqual(2);
      expect(await db.user.count()).toBe(0);
      expect(await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } })).toBeNull();
      expect(await db.auditLog.count()).toBe(0);

      // Scenario 3: Valid authorized bootstrap succeeds with 201
      const okRes = await fetch(`${worker1.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: STRONG_SETUP_TOKEN,
          name: "Eng. Tariq Al-Mansoor",
          email: "director@gcm.com.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(okRes.status).toBe(201);
      expect(okRes.headers.get("set-cookie")).toMatch(/gcm_session=[^;]+; HttpOnly/);
      expect(okRes.headers.get("set-cookie")).toContain("gcm_csrf=");
      const okBody = await okRes.json();
      expect(typeof okBody.token).toBe("string");
      expect(okBody.user.email).toBe("director@gcm.com.sa");
      expect(okBody.user.role).toBe("System Admin");

      // Verify atomic DB state and zero secret storage
      expect(await db.user.count()).toBe(1);
      const claimRow = await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } });
      expect(claimRow).not.toBeNull();
      expect(claimRow!.value).not.toContain(STRONG_SETUP_TOKEN);
      expect(claimRow!.value).not.toContain(STRONG_ADMIN_PW);

      const audits = await db.auditLog.findMany();
      expect(audits).toHaveLength(1);
      expect(audits[0].action).toBe("INITIAL_ADMIN_BOOTSTRAPPED");
      expect(audits[0].details).not.toContain(STRONG_SETUP_TOKEN);
      expect(audits[0].details).not.toContain(STRONG_ADMIN_PW);

      // Scenario 4: Repeat claim is consistently rejected with 409
      const repeatRes = await fetch(`${worker1.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: STRONG_SETUP_TOKEN,
          name: "Second Claimant",
          email: "second@gcm.com.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(repeatRes.status).toBe(409);
      expect((await repeatRes.json()).code).toBe("ADMIN_ALREADY_PROVISIONED");
      expect(await db.user.count()).toBe(1);
      expect(await db.auditLog.count()).toBe(1);

      // Scenario 13: Provisioned admin token works against /api/auth/me and protected APIs
      const meRes = await fetch(`${worker1.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${okBody.token}` },
      });
      expect(meRes.status).toBe(200);
      const meBody = await meRes.json();
      expect(meBody.user.email).toBe("director@gcm.com.sa");
      expect(meBody.user.role).toBe("System Admin");

      const protectedRes = await fetch(`${worker1.baseUrl}/api/protected-check`, {
        headers: { Authorization: `Bearer ${okBody.token}` },
      });
      expect(protectedRes.status).toBe(200);
      expect((await protectedRes.json()).user.role).toBe("System Admin");

      // Also verify standard login with the newly provisioned password
      const loginRes = await fetch(`${worker1.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "director@gcm.com.sa", password: STRONG_ADMIN_PW }),
      });
      expect(loginRes.status).toBe(200);
      expect((await loginRes.json()).user.role).toBe("System Admin");

      const logs1 = worker1.getLogs();
      expect(logs1.stdout + logs1.stderr).not.toContain(STRONG_SETUP_TOKEN);
      await worker1.stop();

      // Scenario 9: Restart durability — fresh process against same DB keeps bootstrap permanently closed
      const worker2 = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        },
        "restart-durability-2"
      );
      activeWorkers.push(worker2);

      const postRestartStatus = await fetch(`${worker2.baseUrl}/api/auth/setup-status`).then((r) => r.json());
      expect(postRestartStatus.needsInitialAdmin).toBe(false);
      expect(postRestartStatus.browserBootstrapEnabled).toBe(false);

      const postRestartBootstrap = await fetch(`${worker2.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: STRONG_SETUP_TOKEN,
          name: "Post-Restart Attempt",
          email: "postrestart@gcm.com.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(postRestartBootstrap.status).toBe(409);
      expect((await postRestartBootstrap.json()).code).toBe("ADMIN_ALREADY_PROVISIONED");
      expect(await db.user.count()).toBe(1);
    }, 45000);

    it("Scenario 5: keeps bootstrap closed when users already exist (including CLI-provisioned admins)", async () => {
      // Seed an existing user without a claim row (simulating pre-existing deployment)
      await db.user.create({
        data: {
          email: "existing.owner@gcm.com.sa",
          name: "Existing Owner",
          role: "MD / Executive Director",
          passwordHash: "$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234",
          isActive: true,
        },
      });

      const worker = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        },
        "existing-users-closed"
      );
      activeWorkers.push(worker);

      const status = await fetch(`${worker.baseUrl}/api/auth/setup-status`).then((r) => r.json());
      expect(status.needsInitialAdmin).toBe(false);
      expect(status.browserBootstrapEnabled).toBe(false);

      const res = await fetch(`${worker.baseUrl}/api/auth/bootstrap-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupToken: STRONG_SETUP_TOKEN,
          name: "Late Claimant",
          email: "late@gcm.com.sa",
          password: STRONG_ADMIN_PW,
        }),
      });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("ADMIN_ALREADY_PROVISIONED");
      expect(await db.user.count()).toBe(1);
    }, 30000);

    it("Scenario 5b: CLI init-production-admin.ts provisions atomically and durably closes browser bootstrap", async () => {
      const localTsxBin = path.join(
        process.cwd(),
        "node_modules",
        ".bin",
        process.platform === "win32" ? "tsx.cmd" : "tsx"
      );
      const scriptArgs = [
        path.join(process.cwd(), "scripts", "init-production-admin.ts"),
        "--email",
        "cli.director@gcm.com.sa",
        "--name",
        "CLI Executive Director",
        "--role",
        "System Admin",
      ];
      const cliOut = childProcess.execFileSync(
        fs.existsSync(localTsxBin) ? localTsxBin : "npx",
        fs.existsSync(localTsxBin) ? scriptArgs : ["tsx", ...scriptArgs],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            NODE_ENV: "test",
            DATABASE_URL: sqliteFixture.dbUrl,
            JWT_SECRET: STRONG_JWT,
            CRON_SECRET: STRONG_CRON,
            INITIAL_ADMIN_PASSWORD: STRONG_ADMIN_PW,
          },
          encoding: "utf8",
        }
      );

      expect(cliOut).toContain("PRODUCTION ADMINISTRATOR INITIALIZED SUCCESSFULLY");
      expect(cliOut).not.toContain(STRONG_ADMIN_PW);

      const status = await isInitialAdminProvisioned(db);
      expect(status.provisioned).toBe(true);
      expect(status.userCount).toBe(1);
      expect(status.hasClaimRecord).toBe(true);

      const worker = await spawnBootstrapWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: sqliteFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        },
        "post-cli-closed"
      );
      activeWorkers.push(worker);

      const setupStatus = await fetch(`${worker.baseUrl}/api/auth/setup-status`).then((r) => r.json());
      expect(setupStatus.needsInitialAdmin).toBe(false);
      expect(setupStatus.browserBootstrapEnabled).toBe(false);
    }, 35000);

    it("Scenario 8: rolls back user + singleton claim atomically on transaction failure and permits a subsequent authorized retry", async () => {
      // Simulate failure right before AuditLog write inside the transaction
      await expect(
        claimInitialAdminAtomically({
          dbClient: db,
          name: "Rollback Test Admin",
          email: "rollback@gcm.com.sa",
          password: STRONG_ADMIN_PW,
          role: "System Admin",
          method: "BROWSER_BOOTSTRAP",
          onBeforeAuditWrite: async () => {
            throw new Error("SIMULATED_AUDIT_STORAGE_FAILURE");
          },
        })
      ).rejects.toThrow("SIMULATED_AUDIT_STORAGE_FAILURE");

      // Zero partial writes remain: no user, no claim record, no audit log
      expect(await db.user.count()).toBe(0);
      expect(await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } })).toBeNull();
      expect(await db.auditLog.count()).toBe(0);

      // Subsequent authorized retry succeeds cleanly
      const retryResult = await claimInitialAdminAtomically({
        dbClient: db,
        name: "Recovered Admin",
        email: "recovered@gcm.com.sa",
        password: STRONG_ADMIN_PW,
        role: "System Admin",
        method: "BROWSER_BOOTSTRAP",
      });
      expect(retryResult.user.email).toBe("recovered@gcm.com.sa");
      expect(await db.user.count()).toBe(1);
      expect(await db.systemSetting.findUnique({ where: { key: INITIAL_ADMIN_CLAIM_KEY } })).not.toBeNull();
      expect(await db.auditLog.count()).toBe(1);

      // A further claim immediately throws 409 AdminProvisioningError
      await expect(
        claimInitialAdminAtomically({
          dbClient: db,
          name: "Duplicate Admin",
          email: "duplicate@gcm.com.sa",
          password: STRONG_ADMIN_PW,
          role: "System Admin",
          method: "BROWSER_BOOTSTRAP",
        })
      ).rejects.toMatchObject({
        httpStatus: 409,
        code: "ADMIN_ALREADY_PROVISIONED",
      });
    }, 30000);
  });

  describe("7: Multi-Process Concurrent Authorized Claims (Simulated PostgreSQL via Disposable PGlite 18.6 TCP)", () => {
    it("allows exactly ONE claim across two independent OS processes submitting distinct emails concurrently, and preserves closure across restart", async () => {
      // NOTE: Uses embedded PGlite 18.6 wire-protocol server (simulated PostgreSQL evidence).
      const pgServer = await createDisposablePostgresServer();
      let workerA: SpawnedWorker | null = null;
      let workerB: SpawnedWorker | null = null;
      let workerAfterRestart: SpawnedWorker | null = null;

      try {
        await runPrismaMigrateDeploy(pgServer.databaseUrl);

        const sharedEnv = {
          MFA_ENCRYPTION_KEY: (await import("node:crypto")).randomBytes(32).toString("hex"),
          NODE_ENV: "production",
          DATABASE_URL: pgServer.databaseUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
        };

        [workerA, workerB] = await Promise.all([
          spawnBootstrapWorker(sharedEnv, "pg-race-worker-A"),
          spawnBootstrapWorker(sharedEnv, "pg-race-worker-B"),
        ]);

        // Fire simultaneous authorized bootstrap requests with DISTINCT emails against the two separate OS processes
        const [resA, resB] = await Promise.all([
          fetch(`${workerA.baseUrl}/api/auth/bootstrap-admin`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              setupToken: STRONG_SETUP_TOKEN,
              name: "Director Alpha",
              email: "alpha.director@gcm.com.sa",
              password: STRONG_ADMIN_PW,
            }),
          }),
          fetch(`${workerB.baseUrl}/api/auth/bootstrap-admin`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              setupToken: STRONG_SETUP_TOKEN,
              name: "Director Beta",
              email: "beta.director@gcm.com.sa",
              password: STRONG_ADMIN_PW,
            }),
          }),
        ]);

        const bodyA = await resA.json();
        const bodyB = await resB.json();
        const statuses = [resA.status, resB.status].sort((a, b) => a - b);

        // Exactly ONE 201 Created and ONE 409 Conflict
        expect(statuses).toEqual([201, 409]);

        const winner = resA.status === 201 ? bodyA : bodyB;
        const loser = resA.status === 409 ? bodyA : bodyB;

        expect(winner.token).toBeUndefined();
        expect(winner).toMatchObject({mfaRequired:true, enrollmentRequired:true, mfaToken:expect.any(String)});
        expect(["ADMIN_ALREADY_PROVISIONED", "ADMIN_BOOTSTRAP_CONFLICT"]).toContain(loser.code);
        expect(loser.token).toBeUndefined();

        // Verify exact database state directly via PostgreSQL queries
        const usersRes = await pgServer.pg.query<{ id: string; email: string; role: string }>(
          `SELECT id, email, role FROM "User"`
        );
        expect(usersRes.rows).toHaveLength(1);
        expect(usersRes.rows[0].role).toBe("System Admin");
        expect(usersRes.rows[0].email).toBe(resA.status === 201 ? "alpha.director@gcm.com.sa" : "beta.director@gcm.com.sa");

        const claimRes = await pgServer.pg.query<{ key: string; value: string }>(
          `SELECT key, value FROM "SystemSetting" WHERE key = $1`,
          [INITIAL_ADMIN_CLAIM_KEY]
        );
        expect(claimRes.rows).toHaveLength(1);
        expect(claimRes.rows[0].value).not.toContain(STRONG_SETUP_TOKEN);

        const auditRes = await pgServer.pg.query<{ action: string; details: string }>(
          `SELECT action, details FROM "AuditLog" WHERE action = 'INITIAL_ADMIN_BOOTSTRAPPED'`
        );
        expect(auditRes.rows).toHaveLength(1);
        expect(auditRes.rows[0].details).not.toContain(STRONG_SETUP_TOKEN);

        await workerA.stop();
        await workerB.stop();
        workerA = null;
        workerB = null;

        // Restart durability on PostgreSQL
        workerAfterRestart = await spawnBootstrapWorker(sharedEnv, "pg-restart-check");
        const restartStatus = await fetch(`${workerAfterRestart.baseUrl}/api/auth/setup-status`).then((r) => r.json());
        expect(restartStatus.needsInitialAdmin).toBe(false);
        expect(restartStatus.browserBootstrapEnabled).toBe(false);

        const restartBootstrap = await fetch(`${workerAfterRestart.baseUrl}/api/auth/bootstrap-admin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setupToken: STRONG_SETUP_TOKEN,
            name: "Late PG Claimant",
            email: "late.pg@gcm.com.sa",
            password: STRONG_ADMIN_PW,
          }),
        });
        expect(restartBootstrap.status).toBe(409);
      } finally {
        if (workerA) await workerA.stop();
        if (workerB) await workerB.stop();
        if (workerAfterRestart) await workerAfterRestart.stop();
        await pgServer.close();
      }
    }, 90000);
  });

  describe("10–12: Explicit Preview Mode Policy, Fail-Closed Production Config & Simulation-Only ZATCA", () => {
    it("Scenario 10: K_SERVICE alone in production NEVER enables ephemeral preview mode (fails closed both in validator and compiled dist/server.cjs)", () => {
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "gcm-smart-erp3",
        K_REVISION: "gcm-smart-erp3-00001",
      };
      expect(isExplicitEphemeralPreviewMode(env)).toBe(false);
      expect(() => validateStartupEnv(env)).toThrow(/Invalid or missing production configuration/i);

      const serverBundlePath = path.join(process.cwd(), "dist", "server.cjs");
      if (fs.existsSync(serverBundlePath)) {
        const result = childProcess.spawnSync(process.execPath, [serverBundlePath], {
          cwd: process.cwd(),
          env: {
            PATH: process.env.PATH,
            NODE_ENV: "production",
            K_SERVICE: "gcm-smart-erp3",
            K_REVISION: "gcm-smart-erp3-00001",
          },
          encoding: "utf8",
          timeout: 15000,
        });
        expect(result.status).not.toBe(0);
        expect(`${result.stdout}\n${result.stderr}`).toMatch(/Invalid or missing production configuration/i);
      }

      // AI Studio dev container K_SERVICE=ais-dev-* in production also fails closed
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          K_SERVICE: "ais-dev-test123",
        })
      ).toThrow(/Invalid or missing production configuration/i);

      // AI Studio hosted preview K_SERVICE=ais-pre-* with explicit opt-out fails closed
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          K_SERVICE: "ais-pre-test123",
          GCM_ALLOW_EPHEMERAL_PREVIEW: "false",
        })
      ).toThrow(/Invalid or missing production configuration/i);

      // AI Studio hosted preview K_SERVICE=ais-pre-* with PostgreSQL DATABASE_URL still requires strong secrets
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          K_SERVICE: "ais-pre-test123",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod",
        })
      ).toThrow(/Invalid or missing production configuration/i);

      // AI Studio managed preview K_SERVICE=ais-pre-* with SQLite schema and no DB/secrets enters safe ephemeral preview mode
      const aisPreEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-test123",
        APP_URL: "https://ais-pre-test123-123456.europe-west2.run.app",
      };
      expect(resolvePreviewModePolicy(aisPreEnv).mode).toBe("hosted-preview");
      expect(() => validateStartupEnv(aisPreEnv)).not.toThrow();
      expect(isEphemeralPreviewMode(aisPreEnv)).toBe(true);
      expect(aisPreEnv.DATABASE_URL).toBe("file:/tmp/gcm-erp3-preview.db");
      expect(aisPreEnv.ZATCA_SIMULATION_MODE).toBe("true");
      expect(aisPreEnv.ZATCA_ENVIRONMENT).toBe("sandbox");
      expect(aisPreEnv.JWT_SECRET!.length).toBeGreaterThanOrEqual(64);
      expect(aisPreEnv.CRON_SECRET!.length).toBeGreaterThanOrEqual(64);
      expect(aisPreEnv.JWT_SECRET).not.toBe(aisPreEnv.CRON_SECRET);
    });

    it("Scenario 10b: preview-mode policy matrix rejects conflicting K_SERVICE/APP_URL, APP_URL-only, and partial production config across both validator and compiled dist/server.cjs", async () => {
      // 1. Explicit GCM_ALLOW_EPHEMERAL_PREVIEW=true
      const explicitTrueEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
      };
      expect(resolvePreviewModePolicy(explicitTrueEnv)).toMatchObject({ active: true, mode: "explicit" });
      expect(() => validateStartupEnv(explicitTrueEnv)).not.toThrow();
      expect(isEphemeralPreviewMode(explicitTrueEnv)).toBe(true);

      // 2. Explicit GCM_ALLOW_EPHEMERAL_PREVIEW=false always disables preview (even on ais-pre-*)
      const explicitFalseEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        GCM_ALLOW_EPHEMERAL_PREVIEW: "false",
        K_SERVICE: "ais-pre-explicit-false",
        APP_URL: "https://ais-pre-explicit-false-931396904390.europe-west2.run.app",
      };
      expect(resolvePreviewModePolicy(explicitFalseEnv)).toMatchObject({ active: false, mode: "disabled" });
      expect(() => validateStartupEnv(explicitFalseEnv)).toThrow(/Invalid or missing production configuration/i);

      // 3. Exact Finding 1 repro: generic K_SERVICE + preview-looking APP_URL + valid JWT/CRON + no DATABASE_URL
      const finding1ReproEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "gcm-erp-production",
        APP_URL: "https://ais-pre-example.europe-west2.run.app",
        JWT_SECRET: STRONG_JWT,
        CRON_SECRET: STRONG_CRON,
      };
      expect(resolvePreviewModePolicy(finding1ReproEnv)).toMatchObject({ active: false, mode: "disabled" });
      expect(() => validateStartupEnv(finding1ReproEnv)).toThrow(/DATABASE_URL \(missing or empty\)/);

      // 4. Preview K_SERVICE with conflicting APP_URL / K_CONFIGURATION / K_REVISION
      const conflictingCustomDomainEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-service-a",
        APP_URL: "https://erp.gcm.com.sa",
      };
      expect(resolvePreviewModePolicy(conflictingCustomDomainEnv).active).toBe(false);
      expect(() => validateStartupEnv(conflictingCustomDomainEnv)).toThrow(/Invalid or missing production configuration/i);

      const conflictingPreviewUrlEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-service-a",
        APP_URL: "https://ais-pre-service-b-931396904390.europe-west2.run.app",
      };
      expect(resolvePreviewModePolicy(conflictingPreviewUrlEnv).active).toBe(false);
      expect(() => validateStartupEnv(conflictingPreviewUrlEnv)).toThrow(/Invalid or missing production configuration/i);

      const conflictingConfigEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-service-a",
        K_CONFIGURATION: "gcm-erp-production",
      };
      expect(resolvePreviewModePolicy(conflictingConfigEnv).active).toBe(false);
      expect(() => validateStartupEnv(conflictingConfigEnv)).toThrow(/Invalid or missing production configuration/i);

      const conflictingRevisionEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-service-a",
        K_REVISION: "gcm-erp-production-00001",
      };
      expect(resolvePreviewModePolicy(conflictingRevisionEnv).active).toBe(false);
      expect(() => validateStartupEnv(conflictingRevisionEnv)).toThrow(/Invalid or missing production configuration/i);

      // 5. Preview-looking APP_URL with K_SERVICE absent
      const appUrlOnlyEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        APP_URL: "https://ais-pre-orphan-931396904390.europe-west2.run.app",
      };
      expect(resolvePreviewModePolicy(appUrlOnlyEnv).active).toBe(false);
      expect(() => validateStartupEnv(appUrlOnlyEnv)).toThrow(/Invalid or missing production configuration/i);

      // 6. Partial database/secret configuration on ais-pre-* cannot silently become ephemeral preview
      const partialSecretOnlyEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-partial",
        APP_URL: "https://ais-pre-partial-931396904390.europe-west2.run.app",
        JWT_SECRET: STRONG_JWT,
        CRON_SECRET: STRONG_CRON,
      };
      expect(resolvePreviewModePolicy(partialSecretOnlyEnv).active).toBe(false);
      expect(() => validateStartupEnv(partialSecretOnlyEnv)).toThrow(/DATABASE_URL \(missing or empty\)/);

      const partialSingleSecretEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-partial",
        JWT_SECRET: STRONG_JWT,
      };
      expect(resolvePreviewModePolicy(partialSingleSecretEnv).active).toBe(false);
      expect(() => validateStartupEnv(partialSingleSecretEnv)).toThrow(/CRON_SECRET \(missing or empty\)/);

      const partialSqliteDbEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "ais-pre-partial",
        DATABASE_URL: "file:./dev.db",
      };
      expect(resolvePreviewModePolicy(partialSqliteDbEnv).active).toBe(false);
      expect(() => validateStartupEnv(partialSqliteDbEnv)).toThrow(/postgresql:\/\/ or postgres:\/\//);

      // 7. Persistent PostgreSQL configuration (never enters preview mode)
      const persistentPgEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        K_SERVICE: "gcm-erp-production",
        DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
        JWT_SECRET: STRONG_JWT,
        CRON_SECRET: STRONG_CRON,
      };
      expect(resolvePreviewModePolicy(persistentPgEnv)).toMatchObject({ active: false, mode: "disabled" });
      expect(() => validateStartupEnv(persistentPgEnv)).not.toThrow();
      expect(isEphemeralPreviewMode(persistentPgEnv)).toBe(false);

      // 8. Compiled dist/server.cjs enforcement: conflicting metadata & partial config fail closed; valid hosted preview boots cleanly
      const serverBundlePath = path.join(process.cwd(), "dist", "server.cjs");
      if (fs.existsSync(serverBundlePath)) {
        const failClosedCases: Array<{ label: string; env: Record<string, string> }> = [
          {
            label: "Finding 1 repro (generic K_SERVICE + preview APP_URL + valid secrets, no DB)",
            env: {
              NODE_ENV: "production",
              K_SERVICE: "gcm-erp-production",
              APP_URL: "https://ais-pre-example.europe-west2.run.app",
              JWT_SECRET: STRONG_JWT,
              CRON_SECRET: STRONG_CRON,
            },
          },
          {
            label: "APP_URL-only without K_SERVICE",
            env: {
              NODE_ENV: "production",
              APP_URL: "https://ais-pre-orphan-931396904390.europe-west2.run.app",
            },
          },
          {
            label: "Preview K_SERVICE with conflicting APP_URL",
            env: {
              NODE_ENV: "production",
              K_SERVICE: "ais-pre-service-a",
              APP_URL: "https://erp.gcm.com.sa",
            },
          },
          {
            label: "Partial production secrets on ais-pre-* without explicit preview opt-in",
            env: {
              NODE_ENV: "production",
              K_SERVICE: "ais-pre-partial",
              JWT_SECRET: STRONG_JWT,
              CRON_SECRET: STRONG_CRON,
            },
          },
        ];

        for (const testCase of failClosedCases) {
          const res = childProcess.spawnSync(process.execPath, [serverBundlePath], {
            cwd: process.cwd(),
            env: { PATH: process.env.PATH, HOME: process.env.HOME, ...testCase.env },
            encoding: "utf8",
            timeout: 15000,
          });
          expect(res.status, testCase.label).not.toBe(0);
          expect(`${res.stdout}\n${res.stderr}`, testCase.label).toMatch(/Invalid or missing production configuration/i);
        }

        // Valid intended AI Studio hosted-preview startup via compiled dist/server.cjs
        const isolatedPreview = fs.mkdtempSync(path.join(os.tmpdir(), "hosted-test-"));
        const port = 18194;
        const proc = spawn(process.execPath, [serverBundlePath], {
          cwd: process.cwd(),
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            NODE_ENV: "production",
            PORT: String(port),
            PRISMA_QUERY_ENGINE_LIBRARY: process.env.PRISMA_QUERY_ENGINE_LIBRARY,
            PRISMA_SCHEMA_ENGINE_BINARY: process.env.PRISMA_SCHEMA_ENGINE_BINARY,
            TMPDIR: isolatedPreview,
            K_SERVICE: "ais-pre-matrix123",
            K_CONFIGURATION: "ais-pre-matrix123",
            K_REVISION: "ais-pre-matrix123-00001-abc",
            APP_URL: "https://ais-pre-matrix123-931396904390.europe-west2.run.app",
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stderrBuf = "";
        proc.stderr.on("data", (d) => (stderrBuf += d.toString()));

        try {
          let healthy = false;
          for (let i = 0; i < 40; i++) {
            try {
              const r = await fetch(`http://127.0.0.1:${port}/health`);
              if (r.ok) {
                healthy = true;
                break;
              }
            } catch {
              // retry
            }
            await new Promise((r) => setTimeout(r, 200));
          }
          expect(healthy).toBe(true);

          const readyRes = await fetch(`http://127.0.0.1:${port}/ready`);
          expect(readyRes.status, stderrBuf).toBe(200);
          const setupStatusRes = await fetch(`http://127.0.0.1:${port}/api/auth/setup-status`);
          expect(setupStatusRes.status).toBe(200);
          const setupStatus = await setupStatusRes.json();
          expect(setupStatus.previewMode).toBe(true);
          expect(setupStatus.browserBootstrapEnabled).toBe(false);
          expect(setupStatus.previewNotice).toEqual({
            storage: "ephemeral-sqlite",
            sessions: "instance-local",
            zatca: "simulation-only",
          });
          expect(stderrBuf).toContain("[EPHEMERAL PREVIEW MODE]");
        } finally {
          await new Promise<void>((resolveStop) => {
            if (proc.exitCode !== null) return resolveStop();
            proc.once("exit", () => resolveStop());
            proc.kill("SIGTERM");
            setTimeout(() => {
              if (proc.exitCode === null) proc.kill("SIGKILL");
              resolveStop();
            }, 3000).unref();
          });
          fs.rmSync(isolatedPreview, {recursive:true, force:true});
        }
      }
    }, 45000);

    it("Scenario 11: explicit GCM_ALLOW_EPHEMERAL_PREVIEW=true starts cleanly with simulation-only ZATCA, rejects live ZATCA / PostgreSQL conflicts, and never logs generated secrets", () => {
      const previewDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-explicit-preview-"));
      const previewDbPath = path.join(previewDbDir, "preview.db");
      const capturedWarnings: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: any[]) => {
        capturedWarnings.push(args.map(String).join(" "));
      };

      const prevEnvFlag = process.env.GCM_ALLOW_EPHEMERAL_PREVIEW;
      const prevZatcaSim = process.env.ZATCA_SIMULATION_MODE;
      const prevZatcaEnv = process.env.ZATCA_ENVIRONMENT;

      try {
        // Valid explicit preview config
        const previewEnv: NodeJS.ProcessEnv = {
          NODE_ENV: "production",
          GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
          DATABASE_URL: `file:${previewDbPath}`,
        };
        expect(() => validateStartupEnv(previewEnv)).not.toThrow();
        expect(previewEnv.JWT_SECRET).toBeDefined();
        expect(previewEnv.JWT_SECRET!.length).toBeGreaterThanOrEqual(64);
        expect(previewEnv.CRON_SECRET).toBeDefined();
        expect(previewEnv.CRON_SECRET!.length).toBeGreaterThanOrEqual(64);
        expect(previewEnv.JWT_SECRET).not.toBe(previewEnv.CRON_SECRET);
        expect(previewEnv.ZATCA_SIMULATION_MODE).toBe("true");
        expect(previewEnv.ZATCA_ENVIRONMENT).toBe("sandbox");

        const warningText = capturedWarnings.join("\n");
        expect(warningText).toContain("[EPHEMERAL PREVIEW MODE]");
        expect(warningText).not.toContain(previewEnv.JWT_SECRET!);
        expect(warningText).not.toContain(previewEnv.CRON_SECRET!);

        // Runtime ZATCA provider enforces simulation even if ZATCA_SIMULATION_MODE=false is forced
        process.env.GCM_ALLOW_EPHEMERAL_PREVIEW = "true";
        process.env.ZATCA_SIMULATION_MODE = "false";
        process.env.ZATCA_ENVIRONMENT = "production";
        const zatcaProvider = new ConfigurableZatcaProvider();
        expect(zatcaProvider.isSimulationMode()).toBe(true);

        // Live ZATCA flags are rejected at startup in preview mode
        expect(() =>
          validateStartupEnv({
            NODE_ENV: "production",
            GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
            ZATCA_SIMULATION_MODE: "false",
          })
        ).toThrow(/ZATCA_SIMULATION_MODE=false is prohibited/i);

        expect(() =>
          validateStartupEnv({
            NODE_ENV: "production",
            GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
            ZATCA_ENVIRONMENT: "production",
          })
        ).toThrow(/ZATCA_ENVIRONMENT=production is prohibited/i);

        // Conflicting PostgreSQL DATABASE_URL in preview mode is rejected
        expect(() =>
          validateStartupEnv({
            NODE_ENV: "production",
            GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
            DATABASE_URL: "postgresql://gcm:secret@db.internal:5432/prod",
          })
        ).toThrow(/DATABASE_URL points to PostgreSQL/i);
      } finally {
        console.warn = origWarn;
        if (prevEnvFlag === undefined) delete process.env.GCM_ALLOW_EPHEMERAL_PREVIEW;
        else process.env.GCM_ALLOW_EPHEMERAL_PREVIEW = prevEnvFlag;
        if (prevZatcaSim === undefined) delete process.env.ZATCA_SIMULATION_MODE;
        else process.env.ZATCA_SIMULATION_MODE = prevZatcaSim;
        if (prevZatcaEnv === undefined) delete process.env.ZATCA_ENVIRONMENT;
        else process.env.ZATCA_ENVIRONMENT = prevZatcaEnv;
        fs.rmSync(previewDbDir, { recursive: true, force: true });
      }
    });

    it("Scenario 12: fails closed on partial, weak, placeholder, or conflicting production configurations", () => {
      // Partial config (missing CRON_SECRET)
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
          JWT_SECRET: STRONG_JWT,
        })
      ).toThrow(/CRON_SECRET \(missing or empty\)/);

      // Identical JWT_SECRET and CRON_SECRET
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_JWT,
        })
      ).toThrow(/must be distinct from JWT_SECRET/);

      // Weak/placeholder secret
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
          JWT_SECRET: "your-secure-random-jwt-secret-here-123456",
          CRON_SECRET: STRONG_CRON,
        })
      ).toThrow(/known default, placeholder, or weak pattern/);

      // SQLite DATABASE_URL in production without explicit preview opt-in
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "file:./dev.db",
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
        })
      ).toThrow(/postgresql:\/\/ or postgres:\/\//);

      // Bootstrap enabled without strong setup token
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: "short-weak",
        })
      ).toThrow(/INITIAL_ADMIN_SETUP_TOKEN/);

      // Setup token reusing JWT_SECRET
      expect(() =>
        validateStartupEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://gcm_admin:S3curePass!@db.internal:5432/gcm_prod?sslmode=require",
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
          INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
          INITIAL_ADMIN_SETUP_TOKEN: STRONG_JWT,
        })
      ).toThrow(/INITIAL_ADMIN_SETUP_TOKEN \(must be distinct from JWT_SECRET\)/);

      // Helper policy checks
      expect(getBrowserBootstrapPolicy({ INITIAL_ADMIN_BOOTSTRAP_ENABLED: "false" }).enabled).toBe(false);
      expect(verifyBootstrapSetupCredential(STRONG_SETUP_TOKEN, { INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN })).toBe(true);
      expect(verifyBootstrapSetupCredential("wrong", { INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN })).toBe(false);
      expect(validatePasswordComplexity("Weak1!").valid).toBe(false);
      expect(validatePasswordComplexity(STRONG_ADMIN_PW).valid).toBe(true);
    });
  });

  describe("14: Headless Chromium Browser Setup & Preview Mode Verification (English LTR & Arabic RTL)", () => {
    it("verifies disabled-by-default notice, authorized bootstrap with wrong/valid credentials, EN/AR RTL UI, ephemeral preview banner, and absence of setup credential in built dist/ assets and server logs", async () => {
      const distIndexPath = path.join(process.cwd(), "dist", "public", "index.html");
      if (!fs.existsSync(distIndexPath)) {
        childProcess.execFileSync("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
      }

      // Verify built frontend bundle does NOT leak the setup credential or any token constant
      const assetsDir = path.join(process.cwd(), "dist", "public", "assets");
      if (fs.existsSync(assetsDir)) {
        const assetFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
        for (const file of assetFiles) {
          const content = fs.readFileSync(path.join(assetsDir, file), "utf8");
          expect(content).not.toContain(STRONG_SETUP_TOKEN);
        }
      }

      const puppeteer = await import("puppeteer");
      const sqliteFixture = createEmptyDisposableSqliteDb("gcm-browser-bootstrap");
      const db = new PrismaClient({ datasources: { db: { url: sqliteFixture.dbUrl } } });
      let browser: any = null;
      let disabledWorker: SpawnedWorker | null = null;
      let enabledWorker: SpawnedWorker | null = null;

      try {
        browser = await puppeteer.default.launch({
          headless: true,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 900 });
        const pageErrors: string[] = [];
        page.on("pageerror", (err: any) => pageErrors.push(err?.message || String(err)));

        const setInput = async (selector: string, val: string) => {
          await page.waitForSelector(selector, { timeout: 10000 });
          await page.evaluate(
            (sel: string, value: string) => {
              const el = document.querySelector(sel) as HTMLInputElement | null;
              if (!el) throw new Error(`Missing input ${sel}`);
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, value);
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            },
            selector,
            val
          );
        };

        // --- Part A: Explicit Preview Mode with Bootstrap DISABLED by default ---
        disabledWorker = await spawnBootstrapWorker(
          {
            NODE_ENV: "production",
            GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
            DATABASE_URL: sqliteFixture.dbUrl,
            SERVE_DIST: "true",
          },
          "browser-preview-disabled"
        );

        await page.goto(disabledWorker.baseUrl, { waitUntil: "networkidle0" });
        await page.waitForSelector('[data-testid="login-preview-banner"]', { timeout: 15000 });
        await page.waitForSelector('[data-testid="bootstrap-disabled-notice"]', { timeout: 15000 });

        const disabledEnText = await page.evaluate(() => document.body.innerText);
        expect(disabledEnText).toContain("Ephemeral Preview Mode");
        expect(disabledEnText).toContain("Browser Initial Setup Is Disabled by Default");
        expect(disabledEnText).toContain("npm run init-admin");
        expect(await page.$('[data-testid="authorized-bootstrap-form"]')).toBeNull();

        // Toggle to Arabic RTL and verify localized disabled notice & preview banner
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="rtl"]') !== null, { timeout: 5000 });
        const disabledArText = await page.evaluate(() => document.body.innerText);
        expect(disabledArText).toContain("وضع المعاينة المؤقتة");
        expect(disabledArText).toContain("الإعداد الأولي عبر المتصفح معطّل افتراضياً");

        // Switch back to English before Part B
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="ltr"]') !== null, { timeout: 5000 });

        await disabledWorker.stop();
        disabledWorker = null;

        // --- Part B: Explicit Preview Mode with Authorized Bootstrap ENABLED ---
        enabledWorker = await spawnBootstrapWorker(
          {
            NODE_ENV: "production",
            GCM_ALLOW_EPHEMERAL_PREVIEW: "true",
            DATABASE_URL: sqliteFixture.dbUrl,
            INITIAL_ADMIN_BOOTSTRAP_ENABLED: "true",
            INITIAL_ADMIN_SETUP_TOKEN: STRONG_SETUP_TOKEN,
            SERVE_DIST: "true",
          },
          "browser-preview-enabled"
        );

        await page.goto(enabledWorker.baseUrl, { waitUntil: "networkidle0" });
        await page.waitForSelector('[data-testid="authorized-bootstrap-form"]', { timeout: 15000 });
        await page.waitForSelector('[data-testid="login-preview-banner"]', { timeout: 15000 });

        // Verify Arabic RTL rendering on the authorized bootstrap form
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="rtl"]') !== null, { timeout: 5000 });
        const formArText = await page.evaluate(() => document.body.innerText);
        expect(formArText).toContain("رمز الإعداد المصرح به");

        // Submit wrong setup credential in Arabic -> displays clear Arabic error, 0 users created
        await setInput('[data-testid="bootstrap-setup-token"]', "wrong-browser-token-0000000000000000000000000");
        await setInput('[data-testid="bootstrap-name"]', "Eng. Browser Admin");
        await setInput('[data-testid="bootstrap-email"]', "browser.admin@gcm.com.sa");
        await setInput('[data-testid="bootstrap-password"]', STRONG_ADMIN_PW);
        await setInput('[data-testid="bootstrap-confirm-password"]', STRONG_ADMIN_PW);
        await page.click('[data-testid="bootstrap-submit-btn"]');

        await page.waitForSelector('[data-testid="login-error-alert"]', { timeout: 10000 });
        const arErrorText = await page.$eval('[data-testid="login-error-alert"]', (el) => el.textContent || "");
        expect(arErrorText).toContain("رمز الإعداد غير صالح");
        expect(await db.user.count()).toBe(0);

        // Switch to English and submit valid setup credential -> creates System Admin and signs in
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="ltr"]') !== null, { timeout: 5000 });
        await setInput('[data-testid="bootstrap-setup-token"]', STRONG_SETUP_TOKEN);
        await page.click('[data-testid="bootstrap-submit-btn"]');

        // Authenticated shell opens with System Admin badge and visible ephemeral preview banner
        await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
        await page.waitForSelector('[data-testid="ephemeral-preview-banner"]', { timeout: 15000 });

        const roleText = await page.$eval('[data-testid="authenticated-role-badge"]', (el) => el.textContent || "");
        expect(roleText.trim()).toBe("System Admin");

        const shellPreviewText = await page.$eval('[data-testid="ephemeral-preview-banner"]', (el) => el.textContent || "");
        expect(shellPreviewText).toContain("Ephemeral Preview Mode");
        expect(shellPreviewText).toContain("ZATCA simulation-only");
        expect(shellPreviewText).not.toContain(STRONG_SETUP_TOKEN);

        // Verify zero uncaught page errors and zero secret leakage in worker logs
        expect(pageErrors).toEqual([]);
        const logs = enabledWorker.getLogs();
        expect(logs.stdout + logs.stderr).toContain("[EPHEMERAL PREVIEW MODE]");
        expect(logs.stdout + logs.stderr).not.toContain(STRONG_SETUP_TOKEN);
      } finally {
        if (disabledWorker) await disabledWorker.stop();
        if (enabledWorker) await enabledWorker.stop();
        if (browser) await browser.close().catch(() => {});
        await db.$disconnect();
        sqliteFixture.cleanup();
      }
    }, 90000);
  });

  describe("15: Safe Preview SQLite Inspection & Additive Recovery (SQLite Connection, WAL, Preservation, No --accept-data-loss)", () => {
    const allocateFreePort = async (): Promise<number> => {
      const net = await import("net");
      return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
          const addr = srv.address();
          const port = typeof addr === "object" && addr ? addr.port : 0;
          srv.close((err) => (err ? reject(err) : resolve(port)));
        });
      });
    };

    const spawnRealPreviewServer = async (dbPath: string): Promise<{
      baseUrl: string;
      getLogs: () => { stdout: string; stderr: string };
      stop: () => Promise<void>;
    }> => {
      const port = await allocateFreePort();
      const serverEntry = path.join(process.cwd(), "server.ts");
      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanEnv.JWT_SECRET;
      delete cleanEnv.CRON_SECRET;
      delete cleanEnv.INITIAL_ADMIN_BOOTSTRAP_ENABLED;
      delete cleanEnv.INITIAL_ADMIN_SETUP_TOKEN;
      delete cleanEnv.K_SERVICE;
      delete cleanEnv.ZATCA_SIMULATION_MODE;
      delete cleanEnv.ZATCA_ENVIRONMENT;
      cleanEnv.NODE_ENV = "production";
      cleanEnv.GCM_ALLOW_EPHEMERAL_PREVIEW = "true";
      cleanEnv.DATABASE_URL = `file:${dbPath}`;
      cleanEnv.PORT = String(port);
      cleanEnv.HOST = "127.0.0.1";

      const localTsxBin = path.join(
        process.cwd(),
        "node_modules",
        ".bin",
        process.platform === "win32" ? "tsx.cmd" : "tsx"
      );
      const proc = spawn(
        fs.existsSync(localTsxBin) ? localTsxBin : "npx",
        fs.existsSync(localTsxBin) ? [serverEntry] : ["tsx", serverEntry],
        {
          cwd: process.cwd(),
          env: cleanEnv,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );

      let stdoutBuf = "";
      let stderrBuf = "";
      proc.stdout.on("data", (c) => (stdoutBuf += c.toString()));
      proc.stderr.on("data", (c) => (stderrBuf += c.toString()));

      const baseUrl = `http://127.0.0.1:${port}`;
      const deadline = Date.now() + 30000;
      let alive = false;
      while (Date.now() < deadline) {
        if (proc.exitCode !== null) {
          throw new Error(
            `Preview server exited early (${proc.exitCode}).\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`
          );
        }
        try {
          const res = await fetch(`${baseUrl}/health`);
          if (res.status === 200) {
            alive = true;
            break;
          }
        } catch {
          // Wait for listener
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!alive) {
        proc.kill("SIGKILL");
        throw new Error(`Preview server /health timed out.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`);
      }

      return {
        baseUrl,
        getLogs: () => ({ stdout: stdoutBuf, stderr: stderrBuf }),
        stop: () =>
          new Promise<void>((resStop) => {
            if (proc.killed || proc.exitCode !== null) return resStop();
            proc.once("exit", () => resStop());
            proc.kill("SIGTERM");
            setTimeout(() => {
              if (proc.exitCode === null) proc.kill("SIGKILL");
              resStop();
            }, 3000).unref();
          }),
      };
    };

    const getBuiltinSqlite = () => {
      const builtin = (process as unknown as { getBuiltinModule?: (id: string) => any }).getBuiltinModule;
      return builtin!("node:sqlite") as {
        DatabaseSync: new (location: string, options?: { readOnly?: boolean }) => {
          exec(sql: string): void;
          prepare(sql: string): {
            all(...params: unknown[]): any[];
            get(...params: unknown[]): any;
            run(...params: unknown[]): any;
          };
          close(): void;
        };
      };
    };

    it("15a. Recovers a non-empty valid SQLite file without application tables via additive push (no --accept-data-loss)", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-preview-empty-schema-"));
      const dbPath = path.join(tmpDir, "non-empty-no-tables.db");
      let srv: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;

      try {
        // Create a real non-empty SQLite database with zero application tables
        const { DatabaseSync } = getBuiltinSqlite();
        const seedDb = new DatabaseSync(dbPath);
        try {
          seedDb.exec("PRAGMA user_version = 1; CREATE TABLE _tmp_init (id INTEGER); DROP TABLE _tmp_init;");
        } finally {
          seedDb.close();
        }
        expect(fs.statSync(dbPath).size).toBeGreaterThanOrEqual(4096);

        const { inspectSqliteApplicationSchema } = await import("./init-env");
        const before = inspectSqliteApplicationSchema(dbPath);
        expect(before.ready).toBe(false);
        expect(before.corrupt).toBe(false);
        expect(before.reason).toBe("empty_schema");
        expect(before.existingTables).toEqual([]);

        srv = await spawnRealPreviewServer(dbPath);

        const readyRes = await fetch(`${srv.baseUrl}/ready`);
        expect(readyRes.status).toBe(200);
        const readyBody = await readyRes.json();
        expect(readyBody.status).toBe("ready");

        const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup-status`);
        expect(setupRes.status).toBe(200);
        const setupBody = await setupRes.json();
        expect(setupBody.previewMode).toBe(true);
        expect(setupBody.needsInitialAdmin).toBe(true);

        const after = inspectSqliteApplicationSchema(dbPath);
        expect(after.ready).toBe(true);
        expect(after.missingTables).toEqual([]);
      } finally {
        if (srv) await srv.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 60000);

    it("15b. Preserves existing application records across additive schema recovery and server restart", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-preview-records-survive-"));
      const dbPath = path.join(tmpDir, "existing-records.db");
      let srv1: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;
      let srv2: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;

      try {
        // Initialize full schema, insert real application records, then drop one required table (NumberingSequence)
        const { inspectSqliteApplicationSchema, recoverPreviewSqliteDatabase } = await import("./init-env");
        const initState = recoverPreviewSqliteDatabase(dbPath);
        expect(initState.failed).toBe(false);

        const prismaClient = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
        try {
          await prismaClient.client.create({
            data: {
              id: "cli-survive-1",
              code: "CL-SURV-001",
              name: "Yanbu Survival Co.",
              email: "survival@yanbu.test",
              status: "ACTIVE",
            },
          });
          await prismaClient.user.create({
            data: {
              id: "usr-survive-1",
              name: "Survival Admin",
              email: "survival.admin@gcm.test",
              passwordHash: "$2a$10$dummyhashvalueforpersistencetest123456789012345678901",
              role: "System Admin",
              isActive: true,
            },
          });
        } finally {
          await prismaClient.$disconnect();
        }

        // Simulate missing required table so additive recovery runs on startup
        const { DatabaseSync } = getBuiltinSqlite();
        const rawDb = new DatabaseSync(dbPath);
        try {
          rawDb.exec('DROP TABLE "NumberingSequence";');
        } finally {
          rawDb.close();
        }

        const before = inspectSqliteApplicationSchema(dbPath);
        expect(before.ready).toBe(false);
        expect(before.corrupt).toBe(false);
        expect(before.reason).toBe("missing_application_tables");
        expect(before.missingTables).toEqual(["NumberingSequence"]);

        // First server startup runs additive recovery
        srv1 = await spawnRealPreviewServer(dbPath);
        expect((await fetch(`${srv1.baseUrl}/ready`)).status).toBe(200);
        await srv1.stop();
        srv1 = null;

        // Second server startup (restart) must keep all records intact
        srv2 = await spawnRealPreviewServer(dbPath);
        expect((await fetch(`${srv2.baseUrl}/ready`)).status).toBe(200);
        const setupBody = await (await fetch(`${srv2.baseUrl}/api/auth/setup-status`)).json();
        expect(setupBody.needsInitialAdmin).toBe(false);

        const verifyClient = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
        try {
          const client = await verifyClient.client.findUnique({ where: { id: "cli-survive-1" } });
          const user = await verifyClient.user.findUnique({ where: { id: "usr-survive-1" } });
          expect(client?.name).toBe("Yanbu Survival Co.");
          expect(user?.email).toBe("survival.admin@gcm.test");
        } finally {
          await verifyClient.$disconnect();
        }
      } finally {
        if (srv1) await srv1.stop();
        if (srv2) await srv2.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 90000);

    it("15c. Handles WAL-backed SQLite databases accurately and preserves uncommitted WAL tables and records", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-preview-wal-"));
      const sourceDbPath = path.join(tmpDir, "source-wal.db");
      const walSnapshotPath = path.join(tmpDir, "snapshot-wal.db");
      let srv1: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;
      let srv2: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;

      try {
        const { inspectSqliteApplicationSchema, recoverPreviewSqliteDatabase } = await import("./init-env");
        const { DatabaseSync } = getBuiltinSqlite();

        // 1. Capture the exact Prisma SQLite DDL from a clean seed DB so we can replay it
        //    strictly into a WAL-mode database without prisma db push resetting journal_mode.
        const schemaSeedPath = path.join(tmpDir, "schema-seed.db");
        const seedRec = recoverPreviewSqliteDatabase(schemaSeedPath);
        expect(seedRec.failed).toBe(false);
        const seedReader = new DatabaseSync(schemaSeedPath, { readOnly: true });
        let ddlStatements: string[] = [];
        try {
          const ddlRows = seedReader
            .prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END")
            .all() as Array<{ sql: string }>;
          ddlStatements = ddlRows.map((r) => r.sql);
        } finally {
          seedReader.close();
        }
        expect(ddlStatements.length).toBeGreaterThan(10);

        // 2. Initialize a 1-page WAL-mode DB first (PRAGMA user_version materializes page 1 on disk
        //    in WAL mode while keeping schemaCookie=0 and zero tables in the main DB file).
        const preWalDb = new DatabaseSync(sourceDbPath);
        preWalDb.exec("PRAGMA journal_mode = WAL; PRAGMA user_version = 1; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint = 0;");
        // Hold an active read snapshot on page 1 so SQLite cannot checkpoint subsequent schema & row writes out of -wal
        const walPinReader = new DatabaseSync(sourceDbPath);
        walPinReader.exec("BEGIN; SELECT count(*) FROM sqlite_schema;");

        try {
          // Apply full real ERP schema and seed records into the WAL-pinned database via walWriter
          // (using the same SQLite library as walPinReader avoids cross-library POSIX fcntl lock drop).
          const walWriter = new DatabaseSync(sourceDbPath);
          try {
            walWriter.exec("PRAGMA wal_autocheckpoint = 0;");
            walWriter.exec("BEGIN;");
            for (const stmt of ddlStatements) {
              walWriter.exec(`${stmt};`);
            }
            walWriter
              .prepare(
                `INSERT INTO "Client" ("id", "code", "name", "email", "status", "createdAt", "updatedAt")
                 VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
              )
              .run("cli-wal-1", "CL-WAL-001", "WAL Preserved Corp", "wal@yanbu.test", "ACTIVE");
            walWriter
              .prepare(
                `INSERT INTO "User" ("id", "name", "email", "passwordHash", "role", "isActive", "createdAt")
                 VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)`
              )
              .run(
                "usr-wal-1",
                "WAL Admin",
                "wal.admin@gcm.test",
                "$2a$10$dummyhashvalueforwalpersistencetest1234567890123456789",
                "System Admin"
              );
            walWriter.exec("COMMIT;");
          } finally {
            walWriter.close();
          }

          // Verify -wal sidecar exists and is non-empty, then snapshot main + -wal while uncheckpointed
          expect(fs.existsSync(`${sourceDbPath}-wal`)).toBe(true);
          expect(fs.statSync(`${sourceDbPath}-wal`).size).toBeGreaterThan(0);
          fs.copyFileSync(sourceDbPath, walSnapshotPath);
          fs.copyFileSync(`${sourceDbPath}-wal`, `${walSnapshotPath}-wal`);
        } finally {
          try {
            walPinReader.exec("COMMIT;");
          } catch {
            // ignore
          }
          walPinReader.close();
          preWalDb.close();
        }

        // Main file header alone has schemaCookie=0 (old header check would have failed!),
        // and main file raw bytes contain zero application table definitions (they live strictly in -wal).
        const mainBytes = fs.readFileSync(walSnapshotPath);
        expect(mainBytes.length).toBeGreaterThanOrEqual(100);
        expect(mainBytes.readUInt32BE(40)).toBe(0);
        expect(mainBytes.toString("latin1")).not.toContain('CREATE TABLE "User"');

        // Real SQLite connection inspects sqlite_schema across main + WAL cleanly without touching files
        const walInspection = inspectSqliteApplicationSchema(walSnapshotPath);
        expect(walInspection.ready).toBe(true);
        expect(walInspection.corrupt).toBe(false);
        expect(walInspection.missingTables).toEqual([]);

        // Start real preview server against WAL snapshot and confirm records survive initial startup
        srv1 = await spawnRealPreviewServer(walSnapshotPath);
        expect((await fetch(`${srv1.baseUrl}/ready`)).status).toBe(200);
        const setupBody1 = await (await fetch(`${srv1.baseUrl}/api/auth/setup-status`)).json();
        expect(setupBody1.needsInitialAdmin).toBe(false);
        await srv1.stop();
        srv1 = null;

        // Restart preview server and confirm WAL-backed records survive restart
        srv2 = await spawnRealPreviewServer(walSnapshotPath);
        expect((await fetch(`${srv2.baseUrl}/ready`)).status).toBe(200);
        const setupBody2 = await (await fetch(`${srv2.baseUrl}/api/auth/setup-status`)).json();
        expect(setupBody2.needsInitialAdmin).toBe(false);

        const verifyWalClient = new PrismaClient({ datasources: { db: { url: `file:${walSnapshotPath}` } } });
        try {
          const client = await verifyWalClient.client.findUnique({ where: { id: "cli-wal-1" } });
          const user = await verifyWalClient.user.findUnique({ where: { id: "usr-wal-1" } });
          expect(client?.name).toBe("WAL Preserved Corp");
          expect(user?.email).toBe("wal.admin@gcm.test");
        } finally {
          await verifyWalClient.$disconnect();
        }
      } finally {
        if (srv1) await srv1.stop();
        if (srv2) await srv2.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 90000);

    it("15d. Preserves corrupt SQLite files and sidecars untouched, fails /ready with 503, and provides actionable recovery guidance", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-preview-corrupt-"));
      const corruptDbPath = path.join(tmpDir, "corrupt-preview.db");
      const walSidecar = `${corruptDbPath}-wal`;
      const shmSidecar = `${corruptDbPath}-shm`;
      const journalSidecar = `${corruptDbPath}-journal`;
      let srv: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;

      try {
        const corruptPayload = "CORRUPT_NON_SQLITE_PREVIEW_BYTES_MUST_BE_PRESERVED_1234567890";
        fs.writeFileSync(corruptDbPath, corruptPayload, "utf8");
        fs.writeFileSync(walSidecar, "WAL_SIDECAR_EVIDENCE", "utf8");
        fs.writeFileSync(shmSidecar, "SHM_SIDECAR_EVIDENCE", "utf8");
        fs.writeFileSync(journalSidecar, "JOURNAL_SIDECAR_EVIDENCE", "utf8");

        const { inspectSqliteApplicationSchema, recoverPreviewSqliteDatabase } = await import("./init-env");
        const inspection = inspectSqliteApplicationSchema(corruptDbPath);
        expect(inspection.ready).toBe(false);
        expect(inspection.corrupt).toBe(true);
        expect(inspection.reason).toBe("corrupt_sqlite_database");

        const recovery = recoverPreviewSqliteDatabase(corruptDbPath);
        expect(recovery.failed).toBe(true);
        expect(recovery.reason).toBe("corrupt_database");
        expect(recovery.actionableRecovery).toContain("preserved untouched");

        // All files must still exist byte-for-byte
        expect(fs.readFileSync(corruptDbPath, "utf8")).toBe(corruptPayload);
        expect(fs.readFileSync(walSidecar, "utf8")).toBe("WAL_SIDECAR_EVIDENCE");
        expect(fs.readFileSync(shmSidecar, "utf8")).toBe("SHM_SIDECAR_EVIDENCE");
        expect(fs.readFileSync(journalSidecar, "utf8")).toBe("JOURNAL_SIDECAR_EVIDENCE");

        // Spawn real preview server against corrupt DB: /health is 200, /ready MUST be 503 with actionable guidance, files preserved
        srv = await spawnRealPreviewServer(corruptDbPath);
        const healthRes = await fetch(`${srv.baseUrl}/health`);
        expect(healthRes.status).toBe(200);

        const readyRes = await fetch(`${srv.baseUrl}/ready`);
        expect(readyRes.status).toBe(503);
        const readyBody = await readyRes.json();
        expect(readyBody.status).toBe("unhealthy");
        expect(String(readyBody.error)).toMatch(/corrupt|unreadable/i);
        expect(String(readyBody.error)).toMatch(/preserved untouched/i);

        expect(fs.readFileSync(corruptDbPath, "utf8")).toBe(corruptPayload);
        expect(fs.readFileSync(walSidecar, "utf8")).toBe("WAL_SIDECAR_EVIDENCE");
        expect(fs.readFileSync(shmSidecar, "utf8")).toBe("SHM_SIDECAR_EVIDENCE");
        expect(fs.readFileSync(journalSidecar, "utf8")).toBe("JOURNAL_SIDECAR_EVIDENCE");
      } finally {
        if (srv) await srv.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 60000);

    it("15e. Rejects destructive schema conflicts without data loss, preserves existing rows/files, and fails /ready with 503", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-preview-conflict-"));
      const conflictDbPath = path.join(tmpDir, "schema-conflict.db");
      let srv: Awaited<ReturnType<typeof spawnRealPreviewServer>> | null = null;

      try {
        // Create a valid SQLite DB with an incompatible User table containing a live row
        // (extra populated column that Prisma would drop, PLUS missing required non-nullable columns,
        // AND missing other application tables so additive recovery is invoked)
        const { DatabaseSync } = getBuiltinSqlite();
        const db = new DatabaseSync(conflictDbPath);
        try {
          db.exec(`
            CREATE TABLE "User" (
              "id" TEXT NOT NULL PRIMARY KEY,
              "legacy_irreplaceable_payload" TEXT NOT NULL
            );
            INSERT INTO "User" ("id", "legacy_irreplaceable_payload")
            VALUES ('legacy-row-1', 'DO_NOT_LOSE_THIS_RECORD');
          `);
        } finally {
          db.close();
        }

        const { inspectSqliteApplicationSchema, recoverPreviewSqliteDatabase } = await import("./init-env");
        const before = inspectSqliteApplicationSchema(conflictDbPath);
        expect(before.ready).toBe(false);
        expect(before.corrupt).toBe(false);
        expect(before.reason).toBe("missing_application_tables");

        // Direct additive recovery must reject destructive schema changes without data loss
        const rec = recoverPreviewSqliteDatabase(conflictDbPath);
        expect(rec.failed).toBe(true);
        expect(rec.reason).toBe("incompatible_schema");
        expect(rec.actionableRecovery).toContain("preserved without destructive changes");

        // Verify the live row in User was NOT dropped or wiped
        const checkDb1 = new DatabaseSync(conflictDbPath);
        try {
          const rows = checkDb1.prepare('SELECT id, legacy_irreplaceable_payload FROM "User"').all();
          expect(rows).toEqual([{ id: "legacy-row-1", legacy_irreplaceable_payload: "DO_NOT_LOSE_THIS_RECORD" }]);
        } finally {
          checkDb1.close();
        }

        // Spawn real preview server against this conflicting DB: /ready MUST fail closed (503) and keep row intact
        srv = await spawnRealPreviewServer(conflictDbPath);
        const readyRes = await fetch(`${srv.baseUrl}/ready`);
        expect(readyRes.status).toBe(503);
        const readyBody = await readyRes.json();
        expect(readyBody.status).toBe("unhealthy");
        expect(String(readyBody.error)).toMatch(/incompatible schema|destructive changes/i);
        expect(String(readyBody.error)).toMatch(/preserved without destructive changes/i);

        const checkDb2 = new DatabaseSync(conflictDbPath);
        try {
          const rows = checkDb2.prepare('SELECT id, legacy_irreplaceable_payload FROM "User"').all();
          expect(rows).toEqual([{ id: "legacy-row-1", legacy_irreplaceable_payload: "DO_NOT_LOSE_THIS_RECORD" }]);
        } finally {
          checkDb2.close();
        }
      } finally {
        if (srv) await srv.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 60000);
  });
});
