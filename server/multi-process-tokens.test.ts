import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  createScopedDownloadToken,
  authenticateToken,
  cleanupExpiredConsumedTokens,
  consumedDownloadTokens,
  recordLocalConsumedToken,
  MAX_LOCAL_TOKEN_CACHE_SIZE,
  startConsumedTokenCleanupScheduler,
  stopConsumedTokenCleanupScheduler,
} from "./utils";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { spawn, ChildProcess } from "child_process";
import path from "path";
import fs from "fs";
import { prisma } from "./db";
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
  seedPrismaMigrationsHistory,
} from "./lib/pglite-tcp-server";

function spawnTokenWorker(
  databaseUrl: string,
  instanceName: string
): Promise<{
  proc: ChildProcess;
  baseUrl: string;
  pid: number;
  getDiagnostics: () => string;
  stop: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-token-worker.ts");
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
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        JWT_SECRET: process.env.JWT_SECRET,
        WORKER_INSTANCE_ID: instanceName,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let resolved = false;

    const getDiagnostics = () =>
      `[Worker ${instanceName} pid=${proc.pid} exitCode=${proc.exitCode}]\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(new Error(`Worker ${instanceName} timed out starting.\n${getDiagnostics()}`));
      }
    }, 15000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
    });

    proc.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdoutBuf += text;
      const match = stdoutBuf.match(/READY:(\d+):(\d+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        const port = Number(match[1]);
        const pid = Number(match[2]);
        resolve({
          proc,
          baseUrl: `http://127.0.0.1:${port}`,
          pid,
          getDiagnostics,
          stop: () =>
            new Promise<void>((resStop) => {
              if (proc.killed || proc.exitCode !== null) {
                return resStop();
              }
              proc.once("exit", () => resStop());
              proc.kill("SIGTERM");
              setTimeout(() => {
                if (proc.exitCode === null) proc.kill("SIGKILL");
                resStop();
              }, 2000).unref();
            }),
        });
      }
    });

    proc.once("exit", (code, signal) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(
          new Error(
            `Worker ${instanceName} exited prematurely during startup (code=${code}, signal=${signal}).\n${getDiagnostics()}`
          )
        );
      }
    });

    proc.once("error", (err) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(new Error(`Worker ${instanceName} process error: ${err.message}\n${getDiagnostics()}`));
      }
    });
  });
}

describe("Download-Token Enforcement & Retry Reliability (N04 / R11 / R21)", () => {
  let server: http.Server;
  let port: number;
  let baseUrl: string;

  beforeEach(async () => {
    await prisma.consumedDownloadToken.deleteMany();
    consumedDownloadTokens.clear();

    const app = express();
    app.use(express.json());

    app.get("/api/documents/:id/download", authenticateToken, (req: any, res) => {
      res.json({ success: true, user: req.user });
    });

    app.post("/api/documents/:id/download", authenticateToken, (req: any, res) => {
      res.json({ success: true, user: req.user });
    });

    app.get("/api/other-endpoint", authenticateToken, (_req, res) => {
      res.json({ success: true });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as any;
        port = address.port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    stopConsumedTokenCleanupScheduler();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.consumedDownloadToken.deleteMany();
  });

  it("generates a token with jti and path binding that consumes atomically on first use", async () => {
    let user = await prisma.user.findFirst({ where: { isActive: true } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: "token-test-user@amoagc.com",
          name: "Token Test User",
          role: "System Admin",
          passwordHash: "hash-test",
          isActive: true,
        },
      });
    }

    const docId = "doc-test-uuid-001";
    const downloadPath = `/api/documents/${docId}/download`;
    const token = createScopedDownloadToken(user, downloadPath, 60);

    const res1 = await fetch(`${baseUrl}${downloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(body1.success).toBe(true);

    const consumedCount = await prisma.consumedDownloadToken.count();
    expect(consumedCount).toBe(1);

    // Clear in-memory cache to prove database uniqueness constraint is the authority on replay
    consumedDownloadTokens.clear();

    const res2 = await fetch(`${baseUrl}${downloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body2 = await res2.json();
    expect(res2.status).toBe(401);
    expect(body2.code).toBe("TOKEN_ALREADY_USED");
  });

  it("rejects token when HTTP method is not GET or path mismatches without burning the token", async () => {
    let user = await prisma.user.findFirst({ where: { isActive: true } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: "token-test-user@amoagc.com",
          name: "Token Test User",
          role: "System Admin",
          passwordHash: "hash-test",
          isActive: true,
        },
      });
    }

    const docId = "doc-test-uuid-002";
    const downloadPath = `/api/documents/${docId}/download`;
    const token = createScopedDownloadToken(user, downloadPath, 60);

    const resPost = await fetch(`${baseUrl}${downloadPath}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const bodyPost = await resPost.json();
    expect(resPost.status).toBe(403);
    expect(bodyPost.code).toBe("SCOPED_TOKEN_METHOD_FORBIDDEN");

    const resMismatch = await fetch(`${baseUrl}/api/other-endpoint`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const bodyMismatch = await resMismatch.json();
    expect(resMismatch.status).toBe(403);
    expect(bodyMismatch.code).toBe("SCOPED_TOKEN_PATH_MISMATCH");

    expect(await prisma.consumedDownloadToken.count()).toBe(0);
  });

  it("completes live session validation BEFORE inserting consumption record (deactivated or missing user does not burn token, and temporary failure during user lookup returns retryable 503 with Retry-After)", async () => {
    const tempUser = await prisma.user.create({
      data: {
        email: `deact-check-${Date.now()}@amoagc.com`,
        name: "Live Validation User",
        role: "System Admin",
        passwordHash: "hash-test",
        isActive: false,
      },
    });

    const docId = "doc-live-session-001";
    const downloadPath = `/api/documents/${docId}/download`;
    const token = createScopedDownloadToken(tempUser, downloadPath, 60);

    try {
      // 1. Deactivated user must be rejected with 401 USER_DEACTIVATED BEFORE consuming token
      const resDeactivated = await fetch(`${baseUrl}${downloadPath}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const bodyDeactivated = await resDeactivated.json();
      expect(resDeactivated.status).toBe(401);
      expect(bodyDeactivated.code).toBe("USER_DEACTIVATED");

      // Token MUST NOT be inserted into ConsumedDownloadToken
      const countAfterDeactivated = await prisma.consumedDownloadToken.count({
        where: { scope: downloadPath },
      });
      expect(countAfterDeactivated).toBe(0);

      // Re-activate user and restore session
      const { restoreUserSession } = await import("./utils");
      await prisma.user.update({
        where: { id: tempUser.id },
        data: { isActive: true },
      });
      restoreUserSession(tempUser.id, tempUser.email);

      // 2. Simulate temporary database failure during user lookup (prisma.user.findUnique)
      const originalFindUnique = prisma.user.findUnique;
      let failUserLookup = true;
      prisma.user.findUnique = (async (args: any) => {
        if (failUserLookup) {
          const err: any = new Error("Connection pool timeout during user lookup");
          err.code = "P1008";
          throw err;
        }
        return originalFindUnique.call(prisma.user, args);
      }) as any;

      try {
        const resUserDbFail = await fetch(`${baseUrl}${downloadPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const bodyUserDbFail = await resUserDbFail.json();

        expect(resUserDbFail.status).toBe(503);
        expect(bodyUserDbFail.code).toBe("AUTH_DB_UNAVAILABLE");
        expect(bodyUserDbFail.retryable).toBe(true);
        expect(resUserDbFail.headers.get("retry-after")).toBe("1");

        // Token must still have 0 consumption records
        expect(await prisma.consumedDownloadToken.count({ where: { scope: downloadPath } })).toBe(0);

        // Recover user lookup and retry with the same token
        failUserLookup = false;
        const resSuccess = await fetch(`${baseUrl}${downloadPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const bodySuccess = await resSuccess.json();
        expect(resSuccess.status).toBe(200);
        expect(bodySuccess.success).toBe(true);
        expect(await prisma.consumedDownloadToken.count({ where: { scope: downloadPath } })).toBe(1);
      } finally {
        prisma.user.findUnique = originalFindUnique;
      }
    } finally {
      await prisma.user.delete({ where: { id: tempUser.id } }).catch(() => {});
    }
  });

  it("checks that a temporary database failure during token consumption produces a retryable 503 error with Retry-After and does not mark the token as consumed", async () => {
    let user = await prisma.user.findFirst({ where: { isActive: true } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: "token-retry-user@amoagc.com",
          name: "Token Retry User",
          role: "System Admin",
          passwordHash: "hash-test",
          isActive: true,
        },
      });
    }

    const docId = "doc-retry-uuid-005";
    const downloadPath = `/api/documents/${docId}/download`;
    const token = createScopedDownloadToken(user, downloadPath, 60);

    const originalCreate = prisma.consumedDownloadToken.create;
    let failAttempt = true;

    prisma.consumedDownloadToken.create = (async (args: any) => {
      if (failAttempt) {
        const dbErr: any = new Error("Can't reach database server at postgresql-cluster:5432");
        dbErr.code = "P1001";
        throw dbErr;
      }
      return originalCreate.call(prisma.consumedDownloadToken, args);
    }) as any;

    try {
      const resFail = await fetch(`${baseUrl}${downloadPath}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const bodyFail = await resFail.json();

      expect(resFail.status).toBe(503);
      expect(bodyFail.code).toBe("DATABASE_TEMPORARILY_UNAVAILABLE");
      expect(bodyFail.retryable).toBe(true);
      expect(resFail.headers.get("retry-after")).toBe("1");

      const dbCountDuringOutage = await prisma.consumedDownloadToken.count({
        where: { scope: downloadPath },
      });
      expect(dbCountDuringOutage).toBe(0);

      failAttempt = false;

      const resRetry = await fetch(`${baseUrl}${downloadPath}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      const bodyRetry = await resRetry.json();

      expect(resRetry.status).toBe(200);
      expect(bodyRetry.success).toBe(true);

      const dbCountAfterRecovery = await prisma.consumedDownloadToken.count({
        where: { scope: downloadPath },
      });
      expect(dbCountAfterRecovery).toBe(1);
    } finally {
      prisma.consumedDownloadToken.create = originalCreate;
    }
  });

  it("verifies that expired consumption records are cleaned up, unexpired consumption records are retained, process-local cache is bounded, and expired tokens remain rejected after cleanup", async () => {
    let user = await prisma.user.findFirst({ where: { isActive: true } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: "token-cleanup-user@amoagc.com",
          name: "Token Cleanup User",
          role: "System Admin",
          passwordHash: "hash-test",
          isActive: true,
        },
      });
    }

    // Verify bounded process-local cache enforcement
    for (let i = 0; i < MAX_LOCAL_TOKEN_CACHE_SIZE + 50; i++) {
      recordLocalConsumedToken(`jti-bound-test-${i}`, Date.now() + 60000);
    }
    expect(consumedDownloadTokens.size).toBeLessThanOrEqual(MAX_LOCAL_TOKEN_CACHE_SIZE);

    const docId = "doc-cleanup-uuid-006";
    const downloadPath = `/api/documents/${docId}/download`;

    // Consume an UNEXPIRED token (60s TTL) that must be retained when cleanup runs
    const activeDownloadPath = `/api/documents/${docId}-active/download`;
    const activeToken = createScopedDownloadToken(user, activeDownloadPath, 60);
    const activeDecoded = jwt.decode(activeToken) as any;
    const activeJti = String(activeDecoded.jti);

    const resActive1 = await fetch(`${baseUrl}${activeDownloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    expect(resActive1.status).toBe(200);

    // Create and consume a 1-second TTL token so it genuinely expires before cleanup
    const shortJti = `dt-exp-test-${Date.now()}`;
    const shortToken = jwt.sign(
      {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        purpose: "download",
        jti: shortJti,
        resourcePath: downloadPath,
      },
      process.env.JWT_SECRET!,
      { expiresIn: "1s" }
    );

    const res1 = await fetch(`${baseUrl}${downloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${shortToken}` },
    });
    expect(res1.status).toBe(200);

    // Wait 1.25s so the short JWT is expired while activeToken remains unexpired
    await new Promise((r) => setTimeout(r, 1250));

    // Exercise the background scheduler start/stop lifecycle
    const handle = startConsumedTokenCleanupScheduler(100, prisma);
    expect(handle).toBeDefined();
    await new Promise((r) => setTimeout(r, 220));
    stopConsumedTokenCleanupScheduler();

    // Ensure expired rows are cleaned up
    await cleanupExpiredConsumedTokens(prisma);

    // Expired row MUST be removed
    const remainingExpired = await prisma.consumedDownloadToken.count({
      where: { jti: shortJti },
    });
    expect(remainingExpired).toBe(0);

    // Unexpired consumption record MUST be retained
    const remainingActive = await prisma.consumedDownloadToken.count({
      where: { jti: activeJti },
    });
    expect(remainingActive).toBe(1);

    // Clear process-local cache and verify unexpired consumed token is still blocked by the retained DB row
    consumedDownloadTokens.clear();
    const resActiveReplay = await fetch(`${baseUrl}${activeDownloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    const bodyActiveReplay = await resActiveReplay.json();
    expect(resActiveReplay.status).toBe(401);
    expect(bodyActiveReplay.code).toBe("TOKEN_ALREADY_USED");

    // Attempt to reuse the expired token after its DB row was purged by cleanup:
    // MUST be rejected with 401 TOKEN_EXPIRED
    const resReplay = await fetch(`${baseUrl}${downloadPath}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${shortToken}` },
    });
    const bodyReplay = await resReplay.json();
    expect(resReplay.status).toBe(401);
    expect(bodyReplay.code).toBe("TOKEN_EXPIRED");
  });

  it("verifies shared multi-process concurrency, process restart replay, retryable DB errors, and expiry cleanup retaining unexpired tokens on an upgraded disposable PostgreSQL 18.6 (PGlite TCP) database", async () => {
    const pgServer = await createDisposablePostgresServer();
    try {
      // Seed pre-M9 migration history (M1-M8 in repository where ConsumedDownloadToken is absent) and upgrade via `prisma migrate deploy`
      const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
      const migrationDirs = fs
        .readdirSync(migrationsDir)
        .filter((d) => fs.statSync(path.join(migrationsDir, d)).isDirectory())
        .sort();
      expect(migrationDirs.length).toBeGreaterThanOrEqual(9);

      await seedPrismaMigrationsHistory(pgServer.pg, migrationDirs.slice(0, 8));
      // Simulate an installation that already recorded Archive 4's Migration 9 in _prisma_migrations
      // where ConsumedDownloadToken_jti_key was left non-unique and an unexpired token row already exists
      const preExistingPath = `/api/documents/doc-pg-preexisting-000/download`;
      const preExistingUserObj = {
        id: "pg-multiprocess-user-01",
        email: "pg-multiprocess@amoagc.com",
        name: "PG Multi-Process Auditor",
        role: "System Admin",
      };
      const preExistingToken = createScopedDownloadToken(preExistingUserObj, preExistingPath, 60);
      const preExistingJti = String((jwt.decode(preExistingToken) as any).jti);

      await pgServer.pg.exec(`
        CREATE TABLE "ConsumedDownloadToken" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "jti" TEXT NOT NULL,
          "scope" TEXT NOT NULL,
          "userId" TEXT,
          "expiresAt" TIMESTAMP(3) NOT NULL,
          "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX "ConsumedDownloadToken_jti_key" ON "ConsumedDownloadToken"("jti");
        CREATE INDEX "ConsumedDownloadToken_expiresAt_idx" ON "ConsumedDownloadToken"("expiresAt");
        INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
        VALUES ('m9-recorded-pre-upg', 'a400000000000000000000000000000000000000000000000000000000000004', NOW(), '20261112000000_consumed_download_token_forward_fix', NOW(), 1);
      `);
      await pgServer.pg.query(
        `INSERT INTO "ConsumedDownloadToken" ("id", "jti", "scope", "userId", "expiresAt")
         VALUES ('pre-m9-tok-000', $1, $2, $3, NOW() + INTERVAL '1 hour')`,
        [preExistingJti, preExistingPath, preExistingUserObj.id]
      );

      const migrateRes = await runPrismaMigrateDeploy(pgServer.databaseUrl);
      expect(migrateRes.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(migrateRes.stdout).not.toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(migrateRes.stdout).toContain("All migrations have been successfully applied");

      // Verify resulting PostgreSQL catalog index is now UNIQUE and valid
      const catIdxCheck = await pgServer.pg.query<{ relname: string; indisunique: boolean; indisvalid: boolean }>(
        `SELECT idx.relname, ix.indisunique, ix.indisvalid
         FROM pg_class idx
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         WHERE idx.relname IN ('ConsumedDownloadToken_jti_key', 'ConsumedDownloadToken_expiresAt_idx')
         ORDER BY idx.relname;`
      );
      expect(catIdxCheck.rows).toEqual([
        { relname: "ConsumedDownloadToken_expiresAt_idx", indisunique: false, indisvalid: true },
        { relname: "ConsumedDownloadToken_jti_key", indisunique: true, indisvalid: true },
      ]);

      // Seed active user in the upgraded PostgreSQL database
      const userId = preExistingUserObj.id;
      const userObj = preExistingUserObj;
      await pgServer.pg.query(
        `INSERT INTO "User" ("id", "email", "name", "role", "passwordHash", "isActive")
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT ("id") DO NOTHING`,
        [userObj.id, userObj.email, userObj.name, userObj.role, "hash-123"]
      );

      // Spawn two independent OS Node processes connected to the same upgraded PostgreSQL database
      const [worker1, worker2] = await Promise.all([
        spawnTokenWorker(pgServer.databaseUrl, "node-proc-1"),
        spawnTokenWorker(pgServer.databaseUrl, "node-proc-2"),
      ]);

      expect(worker1.pid).not.toBe(worker2.pid);

      const docId = "doc-pg-multiprocess-001";
      const downloadPath = `/api/documents/${docId}/download`;
      const token = createScopedDownloadToken(userObj, downloadPath, 60);
      const tokenDecoded = jwt.decode(token) as any;
      const tokenJti = String(tokenDecoded.jti);

      try {
        // Confirm pre-existing unexpired token from before Migration 10 is still blocked by the worker!
        const preExistingReplay = await fetch(`${worker1.baseUrl}${preExistingPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${preExistingToken}` },
        });
        const preExistingReplayBody = await preExistingReplay.json();
        expect(preExistingReplay.status).toBe(401);
        expect(preExistingReplayBody.code).toBe("TOKEN_ALREADY_USED");

        // 1. Fire concurrent requests to both separate Node processes
        const [res1, res2] = await Promise.all([
          fetch(`${worker1.baseUrl}${downloadPath}`, {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(`${worker2.baseUrl}${downloadPath}`, {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);

        const statuses = [res1.status, res2.status].sort();
        const bodies = [await res1.json(), await res2.json()];

        expect(statuses).toEqual([200, 401]);

        const winner = bodies.find((b) => b.success === true);
        const loser = bodies.find((b) => b.code === "TOKEN_ALREADY_USED");
        expect(winner).toBeDefined();
        expect(loser).toBeDefined();
        expect(loser.code).toBe("TOKEN_ALREADY_USED");

        // Verify upgraded PostgreSQL database holds exactly 1 consumed row
        const countRes = await pgServer.pg.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE "scope" = $1`,
          [downloadPath]
        );
        expect(Number(countRes.rows[0].c)).toBe(1);
      } catch (err: any) {
        throw new Error(
          `Multi-process worker test failed: ${err?.message || String(err)}\n` +
            `${worker1.getDiagnostics()}\n${worker2.getDiagnostics()}\n` +
            `PG Protocol Errors: ${pgServer.protocolErrors.join(" | ")}`
        );
      } finally {
        await Promise.all([worker1.stop(), worker2.stop()]);
      }

      // 2. Spawn a brand-new OS Node process (empty in-memory state) connected to the upgraded PostgreSQL DB:
      //    Test restart replay, retryable DB error recovery, and expiry cleanup retaining unexpired rows
      const workerRestarted = await spawnTokenWorker(pgServer.databaseUrl, "node-proc-restarted");
      try {
        // 2a. Replay consumed token after full process restart
        const resReplayAfterRestart = await fetch(`${workerRestarted.baseUrl}${downloadPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
        const bodyReplayAfterRestart = await resReplayAfterRestart.json();
        expect(resReplayAfterRestart.status).toBe(401);
        expect(bodyReplayAfterRestart.code).toBe("TOKEN_ALREADY_USED");

        // 2b. Retryable temporary database error on upgraded PostgreSQL
        const retryPath = `/api/documents/doc-pg-retry-002/download`;
        const retryToken = createScopedDownloadToken(userObj, retryPath, 60);
        const retryJti = String((jwt.decode(retryToken) as any).jti);

        const faultOnRes = await fetch(`${workerRestarted.baseUrl}/__test/db-fault`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ failConsume: true }),
        });
        expect(faultOnRes.status).toBe(200);

        const resRetryFail = await fetch(`${workerRestarted.baseUrl}${retryPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${retryToken}` },
        });
        const bodyRetryFail = await resRetryFail.json();
        expect(resRetryFail.status).toBe(503);
        expect(bodyRetryFail.code).toBe("DATABASE_TEMPORARILY_UNAVAILABLE");
        expect(bodyRetryFail.retryable).toBe(true);
        expect(resRetryFail.headers.get("retry-after")).toBe("1");

        // Ensure failed DB attempt did not consume retryToken
        const retryRowDuringFault = await pgServer.pg.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE "jti" = $1`,
          [retryJti]
        );
        expect(Number(retryRowDuringFault.rows[0].c)).toBe(0);

        // Clear fault and retry successfully
        await fetch(`${workerRestarted.baseUrl}/__test/db-fault`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ failConsume: false }),
        });

        const resRetrySuccess = await fetch(`${workerRestarted.baseUrl}${retryPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${retryToken}` },
        });
        expect(resRetrySuccess.status).toBe(200);

        // 2c. Expiry cleanup on upgraded PostgreSQL: delete expired rows while retaining unexpired consumption records
        const pgShortPath = `/api/documents/doc-pg-exp-003/download`;
        const pgShortJti = `dt-pg-exp-${Date.now()}`;
        const pgShortToken = jwt.sign(
          {
            id: userObj.id,
            email: userObj.email,
            name: userObj.name,
            role: userObj.role,
            purpose: "download",
            jti: pgShortJti,
            resourcePath: pgShortPath,
          },
          process.env.JWT_SECRET!,
          { expiresIn: "1s" }
        );

        const resShortConsume = await fetch(`${workerRestarted.baseUrl}${pgShortPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${pgShortToken}` },
        });
        expect(resShortConsume.status).toBe(200);

        // Wait 1.25s so pgShortToken expires while tokenJti and retryJti remain unexpired
        await new Promise((r) => setTimeout(r, 1250));

        const cleanupRes = await fetch(`${workerRestarted.baseUrl}/__test/cleanup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clearLocalCache: true }),
        });
        expect(cleanupRes.status).toBe(200);
        const cleanupBody = await cleanupRes.json();
        expect(cleanupBody.deleted).toBeGreaterThanOrEqual(1);

        // Confirm expired token row was removed from PostgreSQL
        const expiredRowCount = await pgServer.pg.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE "jti" = $1`,
          [pgShortJti]
        );
        expect(Number(expiredRowCount.rows[0].c)).toBe(0);

        // Confirm unexpired token rows (tokenJti and retryJti) were RETAINED in PostgreSQL
        const retainedRowsCount = await pgServer.pg.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE "jti" IN ($1, $2)`,
          [tokenJti, retryJti]
        );
        expect(Number(retainedRowsCount.rows[0].c)).toBe(2);

        // Confirm replay of expired token is rejected (401 TOKEN_EXPIRED)
        const resShortReplay = await fetch(`${workerRestarted.baseUrl}${pgShortPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${pgShortToken}` },
        });
        const bodyShortReplay = await resShortReplay.json();
        expect(resShortReplay.status).toBe(401);
        expect(bodyShortReplay.code).toBe("TOKEN_EXPIRED");

        // Confirm replay of retained unexpired token is STILL blocked (401 TOKEN_ALREADY_USED)
        const resRetainedReplay = await fetch(`${workerRestarted.baseUrl}${retryPath}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${retryToken}` },
        });
        const bodyRetainedReplay = await resRetainedReplay.json();
        expect(resRetainedReplay.status).toBe(401);
        expect(bodyRetainedReplay.code).toBe("TOKEN_ALREADY_USED");
      } catch (err: any) {
        throw new Error(
          `Restarted worker test failed: ${err?.message || String(err)}\n` +
            `${workerRestarted.getDiagnostics()}\n` +
            `PG Protocol Errors: ${pgServer.protocolErrors.join(" | ")}`
        );
      } finally {
        await workerRestarted.stop();
      }
    } finally {
      await pgServer.close();
    }
  }, 90000);
});
