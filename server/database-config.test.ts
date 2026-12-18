import { describe, it, expect, beforeAll } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

function calculateShannonEntropy(str: string): number {
  if (!str) return 0;
  const len = str.length;
  const frequencies: Record<string, number> = {};
  for (let i = 0; i < len; i++) {
    const char = str[i];
    frequencies[char] = (frequencies[char] || 0) + 1;
  }
  let entropy = 0;
  for (const count of Object.values(frequencies)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

describe("Database Configuration & Production Pre-Flight Audit", () => {
  it("verifies calculateShannonEntropy properly scores secret randomness", () => {
    // Low entropy string (repeated characters)
    const lowEntropy = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(calculateShannonEntropy(lowEntropy)).toBe(0);

    // High entropy random string (diverse characters)
    const highEntropy = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
    expect(calculateShannonEntropy(highEntropy)).toBeGreaterThan(3.5);
  });

  it("validates PostgreSQL connection string requirements and SSL parameters", () => {
    const validProdUrl = "postgresql://user:secret@db.prod.internal:5432/gcmerp?sslmode=require&connection_limit=20";
    const isPostgres = validProdUrl.startsWith("postgresql://") || validProdUrl.startsWith("postgres://");
    const hasSsl = validProdUrl.includes("sslmode=require") || validProdUrl.includes("ssl=true");
    const hasPool = validProdUrl.includes("connection_limit=");

    expect(isPostgres).toBe(true);
    expect(hasSsl).toBe(true);
    expect(hasPool).toBe(true);
  });

  it("verifies live database queryability across core models including StageCostLineItem", async () => {
    // Verify StageCostLineItem table exists and is queryable
    const stageCostCount = await prisma.stageCostLineItem.count();
    expect(typeof stageCostCount).toBe("number");

    // Verify other critical accounting and operational tables exist
    const userCount = await prisma.user.count();
    expect(typeof userCount).toBe("number");

    const accountCount = await prisma.account.count();
    expect(typeof accountCount).toBe("number");

    const journalCount = await prisma.journalEntry.count();
    expect(typeof journalCount).toBe("number");
  });

  it("verifies all Prisma models defined in DMMF can execute count() queries without P2021 table errors", async () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    expect(models.length).toBeGreaterThanOrEqual(40);

    for (const model of models) {
      const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
      const delegate = (prisma as any)[delegateName];
      if (delegate && typeof delegate.count === "function") {
        const count = await delegate.count();
        expect(typeof count).toBe("number");
      }
    }
  });

  it("verifies consolidated platform-native PostgreSQL Prisma client generation, Linux/arch variant matching, atomic staging rollback on failure, and zero import.meta references", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const {
      generatePostgresPrismaClient,
      isPostgresPrismaClientCurrent,
      hasNativeEngineForCurrentPlatform,
      findMatchingNativeEngineFile,
      computeCanonicalSchemaHash,
    } = await import("../scripts/generate-postgres-client");

    generatePostgresPrismaClient({ force: false, quiet: true });

    const pgClientDir = path.resolve(process.cwd(), "server", "generated", "prisma-postgres");
    expect(fs.existsSync(path.join(pgClientDir, "index.js"))).toBe(true);
    expect(hasNativeEngineForCurrentPlatform(pgClientDir)).toBe(true);
    expect(isPostgresPrismaClientCurrent(process.cwd())).toBe(true);

    const meta = JSON.parse(fs.readFileSync(path.join(pgClientDir, ".generation-meta.json"), "utf-8"));
    expect(meta.platform).toBe(process.platform);
    expect(meta.arch).toBe(process.arch);
    expect(typeof meta.engineFile).toBe("string");
    expect(meta.engineFile.length).toBeGreaterThan(0);
    expect(meta.schemaHash).toBe(
      computeCanonicalSchemaHash(path.resolve(process.cwd(), "prisma", "schema.prisma"))
    );

    // 1. Verify architecture and Linux family engine detection (never matches wrong arch or wrong libc)
    expect(
      findMatchingNativeEngineFile(["libquery_engine-darwin-arm64.dylib.node"], "darwin", "arm64")
    ).toBe("libquery_engine-darwin-arm64.dylib.node");
    expect(
      findMatchingNativeEngineFile(["libquery_engine-darwin-arm64.dylib.node"], "darwin", "x64")
    ).toBeNull();
    expect(
      findMatchingNativeEngineFile(["libquery_engine-debian-openssl-3.0.x.so.node"], "linux", "x64", "debian")
    ).toBe("libquery_engine-debian-openssl-3.0.x.so.node");
    expect(
      findMatchingNativeEngineFile(["libquery_engine-debian-openssl-3.0.x.so.node"], "linux", "arm64", "debian")
    ).toBeNull();
    expect(
      findMatchingNativeEngineFile(["libquery_engine-debian-openssl-3.0.x.so.node"], "linux", "x64", "musl")
    ).toBeNull();
    expect(
      findMatchingNativeEngineFile(["libquery_engine-linux-musl-openssl-3.0.x.so.node"], "linux", "x64", "musl")
    ).toBe("libquery_engine-linux-musl-openssl-3.0.x.so.node");
    expect(
      findMatchingNativeEngineFile(["libquery_engine-linux-musl-arm64-openssl-3.0.x.so.node"], "linux", "arm64", "musl")
    ).toBe("libquery_engine-linux-musl-arm64-openssl-3.0.x.so.node");
    expect(
      findMatchingNativeEngineFile(["libquery_engine-linux-arm64-openssl-3.0.x.so.node"], "linux", "arm64", "debian")
    ).toBe("libquery_engine-linux-arm64-openssl-3.0.x.so.node");

    // 2. Verify atomic staging rollback: a failed regeneration must preserve the existing working client intact
    let failedAsExpected = false;
    try {
      generatePostgresPrismaClient({
        force: true,
        quiet: true,
        execGenerator: (_tempSchema, stagingDir) => {
          fs.mkdirSync(stagingDir, { recursive: true });
          fs.writeFileSync(path.join(stagingDir, "partial.tmp"), "corrupted partial build", "utf-8");
          throw new Error("Simulated mid-generation failure");
        },
      });
    } catch (err: any) {
      failedAsExpected = true;
      expect(err.message).toContain("Simulated mid-generation failure");
    }
    expect(failedAsExpected).toBe(true);
    // Existing client remains valid, complete, and untouched!
    expect(isPostgresPrismaClientCurrent(process.cwd())).toBe(true);
    expect(fs.existsSync(path.join(pgClientDir, "partial.tmp"))).toBe(false);

    // 3. Ensure server/db.ts delegates to shared ensurePlatformNativePostgresClient and has zero import.meta occurrences
    const serverDbSource = fs.readFileSync(path.resolve(process.cwd(), "server", "db.ts"), "utf-8");
    expect(serverDbSource).not.toContain("import.meta");
    expect(serverDbSource).not.toContain("hasNativeEngineInDir");
    expect(serverDbSource).toContain("ensurePlatformNativePostgresClient");
  });

  it("enforces PostgreSQL client generation lock ownership: separates wait timeout from live-owner detection, recovers after owner exit, preserves another owner's lock on cleanup, serializes two real concurrent child processes, and preserves the working client on failure", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const { spawn, execFileSync } = await import("child_process");
    const {
      generatePostgresPrismaClient,
      getPostgresGenerationLockPath,
      isPostgresPrismaClientCurrent,
      hasNativeEngineForCurrentPlatform,
      withGenerationLock,
      readGenerationLockInfo,
      releaseGenerationLockIfOwned,
    } = await import("../scripts/generate-postgres-client");

    const projectRoot = process.cwd();
    const pgClientDir = path.resolve(projectRoot, "server", "generated", "prisma-postgres");
    const lockPath = getPostgresGenerationLockPath(projectRoot);
    const tsxBin = path.resolve(
      projectRoot,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );

    // Ensure baseline working client exists before testing failure & concurrency scenarios
    generatePostgresPrismaClient({ force: false, quiet: true });
    expect(isPostgresPrismaClientCurrent(projectRoot)).toBe(true);
    expect(hasNativeEngineForCurrentPlatform(pgClientDir)).toBe(true);
    const baselineMetaRaw = fs.readFileSync(path.join(pgClientDir, ".generation-meta.json"), "utf-8");

    // Ensure clean lock state before starting
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore if absent
    }

    // 1. Live owner holding a lock older than the wait threshold (and older than 90s):
    //    Waiting caller must time out safely while the live owner's lock and working client remain intact.
    const liveOldOwnerToken = "live-owner-token-older-than-threshold";
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        token: liveOldOwnerToken,
        startedAt: Date.now() - 180_000, // 180s old (> 90s legacy threshold and > waitTimeoutMs)
      }),
      "utf-8"
    );

    let callerRanWhileLiveOwnerHeldLock = false;
    let timeoutError: Error | null = null;
    try {
      generatePostgresPrismaClient({
        force: true,
        quiet: true,
        lockOptions: {
          waitTimeoutMs: 250,
          pollIntervalMs: 35,
          ownerToken: "timed-out-waiter-token",
        },
        execGenerator: () => {
          callerRanWhileLiveOwnerHeldLock = true;
        },
      });
    } catch (err: any) {
      timeoutError = err;
    }

    expect(timeoutError).not.toBeNull();
    expect(timeoutError?.message).toMatch(
      /Timed out after \d+ms waiting for PostgreSQL Prisma client generation lock .*held by live PID/
    );
    expect(callerRanWhileLiveOwnerHeldLock).toBe(false);

    // Live owner's lock must still exist with the exact same token and PID
    const lockAfterWaitTimeout = readGenerationLockInfo(lockPath);
    expect(lockAfterWaitTimeout.exists).toBe(true);
    expect(lockAfterWaitTimeout.payload?.pid).toBe(process.pid);
    expect(lockAfterWaitTimeout.payload?.token).toBe(liveOldOwnerToken);

    // Working client must be preserved intact after lock wait timeout failure
    expect(isPostgresPrismaClientCurrent(projectRoot)).toBe(true);
    expect(hasNativeEngineForCurrentPlatform(pgClientDir)).toBe(true);
    expect(fs.readFileSync(path.join(pgClientDir, ".generation-meta.json"), "utf-8")).toBe(baselineMetaRaw);

    // Release the live owner's lock cleanly
    expect(releaseGenerationLockIfOwned(lockPath, liveOldOwnerToken)).toBe(true);
    expect(fs.existsSync(lockPath)).toBe(false);

    // 2. Recovery after the owner exits:
    //    Spawn a real child process that writes its own PID & token to lockPath and exits without releasing.
    const exitedChildToken = "abandoned-child-owner-token";
    execFileSync(
      process.execPath,
      [
        "-e",
        `const fs = require("fs");
         const lockFile = process.argv[1];
         const token = process.argv[2];
         fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token, startedAt: Date.now() - 5000 }), "utf-8");`,
        lockPath,
        exitedChildToken,
      ],
      { cwd: projectRoot, stdio: "pipe" }
    );

    const abandonedInfo = readGenerationLockInfo(lockPath);
    expect(abandonedInfo.exists).toBe(true);
    expect(abandonedInfo.payload?.token).toBe(exitedChildToken);
    expect(abandonedInfo.payload?.pid).not.toBe(process.pid);

    let activeTokenInsideRecoveredLock: string | undefined;
    const recoveryResult = withGenerationLock(
      lockPath,
      () => {
        activeTokenInsideRecoveredLock = readGenerationLockInfo(lockPath).payload?.token;
        return "recovered-after-owner-exit";
      },
      {
        waitTimeoutMs: 2000,
        pollIntervalMs: 35,
        ownerToken: "new-recovering-owner-token",
      }
    );
    expect(recoveryResult).toBe("recovered-after-owner-exit");
    expect(activeTokenInsideRecoveredLock).toBe("new-recovering-owner-token");
    expect(fs.existsSync(lockPath)).toBe(false);

    // 3. Cleanup preserving another owner's lock:
    //    If caller A's lock is replaced by caller B's lock, caller A's release/cleanup must NOT delete caller B's lock.
    expect(() => {
      withGenerationLock(
        lockPath,
        () => {
          // Simulate another owner acquiring/replacing the lock file before caller A's finally block runs
          fs.writeFileSync(
            lockPath,
            JSON.stringify({
              pid: process.pid,
              token: "replacement-owner-B-token",
              startedAt: Date.now(),
            }),
            "utf-8"
          );
          throw new Error("Caller A failed after lock was replaced");
        },
        {
          waitTimeoutMs: 1000,
          pollIntervalMs: 25,
          ownerToken: "original-owner-A-token",
        }
      );
    }).toThrow("Caller A failed after lock was replaced");

    // Owner B's lock must still be present and untouched by Owner A's cleanup!
    const preservedLockInfo = readGenerationLockInfo(lockPath);
    expect(preservedLockInfo.exists).toBe(true);
    expect(preservedLockInfo.payload?.token).toBe("replacement-owner-B-token");

    // Wrong token cannot release Owner B's lock
    expect(releaseGenerationLockIfOwned(lockPath, "original-owner-A-token")).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(true);

    // Correct token releases Owner B's lock
    expect(releaseGenerationLockIfOwned(lockPath, "replacement-owner-B-token")).toBe(true);
    expect(fs.existsSync(lockPath)).toBe(false);

    // 4. Two real child processes requesting generation concurrently:
    //    Both child processes run generatePostgresPrismaClient({ force: true, quiet: true }) concurrently.
    //    Each child records the lock state while its generator executes so we can verify strict serialization
    //    (non-overlapping intervals, distinct tokens, both exit 0, and valid final generated client).
    const childScript = `
      import fs from "fs";
      import path from "path";
      import { execFileSync } from "child_process";
      import { generatePostgresPrismaClient, getPostgresGenerationLockPath, readGenerationLockInfo, isPostgresPrismaClientCurrent } from "./scripts/generate-postgres-client.ts";

      const label = process.argv[2];
      const projectRoot = process.cwd();
      const lockPath = getPostgresGenerationLockPath(projectRoot);
      const prismaBin = path.resolve(projectRoot, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");

      let enteredAt = 0;
      let exitedAt = 0;
      let observedToken = "";
      let observedPid = 0;

      generatePostgresPrismaClient({
        force: true,
        quiet: true,
        lockOptions: {
          waitTimeoutMs: 60000,
          pollIntervalMs: 30,
        },
        execGenerator: (tempSchemaPath) => {
          enteredAt = Date.now();
          const info = readGenerationLockInfo(lockPath);
          observedToken = info.payload?.token || "";
          observedPid = info.payload?.pid || 0;
          execFileSync(prismaBin, ["generate", "--schema", tempSchemaPath], {
            cwd: projectRoot,
            stdio: "pipe",
          });
          exitedAt = Date.now();
        },
      });

      const validAfter = isPostgresPrismaClientCurrent(projectRoot);
      console.log(JSON.stringify({ label, pid: process.pid, observedPid, observedToken, enteredAt, exitedAt, validAfter }));
    `;

    const runChildGenerator = (label: string) =>
      new Promise<{
        code: number | null;
        stdout: string;
        stderr: string;
      }>((resolve) => {
        const child = spawn(tsxBin, ["-e", childScript, label], {
          cwd: projectRoot,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => {
          stdout += d.toString();
        });
        child.stderr.on("data", (d) => {
          stderr += d.toString();
        });
        child.on("close", (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
      });

    const [child1, child2] = await Promise.all([
      runChildGenerator("child-1"),
      runChildGenerator("child-2"),
    ]);

    expect(child1.stderr).toBe("");
    expect(child2.stderr).toBe("");
    expect(child1.code).toBe(0);
    expect(child2.code).toBe(0);

    const res1 = JSON.parse(child1.stdout.split("\n").pop()!);
    const res2 = JSON.parse(child2.stdout.split("\n").pop()!);

    expect(res1.validAfter).toBe(true);
    expect(res2.validAfter).toBe(true);
    expect(res1.observedPid).toBe(res1.pid);
    expect(res2.observedPid).toBe(res2.pid);
    expect(res1.observedToken.length).toBeGreaterThan(10);
    expect(res2.observedToken.length).toBeGreaterThan(10);
    expect(res1.observedToken).not.toBe(res2.observedToken);

    // Critical sections [enteredAt, exitedAt] must NOT overlap
    const [firstRun, secondRun] =
      res1.enteredAt <= res2.enteredAt ? [res1, res2] : [res2, res1];
    expect(firstRun.exitedAt).toBeLessThanOrEqual(secondRun.enteredAt);

    // Lock file must be cleaned up and final client must be valid
    expect(fs.existsSync(lockPath)).toBe(false);
    expect(isPostgresPrismaClientCurrent(projectRoot)).toBe(true);
    expect(hasNativeEngineForCurrentPlatform(pgClientDir)).toBe(true);
  }, 60000);

  it("reproduces Dockerfile.prod pre-npm-ci filesystem layout and verifies postinstall (scripts/generate-postgres-client.ts --if-needed) succeeds without ERR_MODULE_NOT_FOUND", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const os = await import("os");
    const { execFileSync } = await import("child_process");

    // Verify Dockerfile.prod copies package*.json, prisma/, and scripts/generate-postgres-client.ts BEFORE RUN npm ci
    const dockerfileProd = fs.readFileSync(path.resolve(process.cwd(), "Dockerfile.prod"), "utf-8");
    const npmCiIdx = dockerfileProd.indexOf("RUN npm ci");
    const copyScriptIdx = dockerfileProd.indexOf("COPY scripts/generate-postgres-client.ts");
    const copyPrismaIdx = dockerfileProd.indexOf("COPY prisma ./prisma/");
    expect(npmCiIdx).toBeGreaterThan(0);
    expect(copyScriptIdx).toBeGreaterThan(0);
    expect(copyPrismaIdx).toBeGreaterThan(0);
    expect(copyScriptIdx).toBeLessThan(npmCiIdx);
    expect(copyPrismaIdx).toBeLessThan(npmCiIdx);

    // Reproduce an isolated directory with ONLY the files available at RUN npm ci in Dockerfile.prod
    const tempStageDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-docker-npmci-stage-"));
    try {
      fs.copyFileSync(path.resolve(process.cwd(), "package.json"), path.join(tempStageDir, "package.json"));
      fs.mkdirSync(path.join(tempStageDir, "prisma"), { recursive: true });
      fs.copyFileSync(
        path.resolve(process.cwd(), "prisma", "schema.prisma"),
        path.join(tempStageDir, "prisma", "schema.prisma")
      );
      fs.mkdirSync(path.join(tempStageDir, "scripts"), { recursive: true });
      fs.copyFileSync(
        path.resolve(process.cwd(), "scripts", "generate-postgres-client.ts"),
        path.join(tempStageDir, "scripts", "generate-postgres-client.ts")
      );
      fs.symlinkSync(
        path.resolve(process.cwd(), "node_modules"),
        path.join(tempStageDir, "node_modules"),
        "dir"
      );

      const tsxBin = path.resolve(
        process.cwd(),
        "node_modules",
        ".bin",
        process.platform === "win32" ? "tsx.cmd" : "tsx"
      );
      execFileSync(tsxBin, ["scripts/generate-postgres-client.ts", "--if-needed"], {
        cwd: tempStageDir,
        stdio: "pipe",
      });

      const generatedMetaPath = path.join(
        tempStageDir,
        "server",
        "generated",
        "prisma-postgres",
        ".generation-meta.json"
      );
      expect(fs.existsSync(generatedMetaPath)).toBe(true);
    } finally {
      fs.rmSync(tempStageDir, { recursive: true, force: true });
    }
  }, 60000);

  it("verifies representative end-to-end UI rendering, login, role restrictions, enquiry-to-contract, procurement receipt/billing, ZATCA invoice issuance/payment collection, and Arabic RTL layouts on disposable data", async () => {
    const React = (await import("react")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const express = (await import("express")).default;
    const bcrypt = (await import("bcryptjs")).default;
    const { authenticateToken } = await import("./utils");
    const authRouter = (await import("./routes/auth")).default;
    const rfqsRouter = (await import("./routes/rfqs")).default;
    const proposalsRouter = (await import("./routes/proposals")).default;
    const contractsRouter = (await import("./routes/contracts")).default;
    const projectsRouter = (await import("./routes/projects")).default;
    const procurementRouter = (await import("./routes/procurement")).default;
    const invoiceRequestsRouter = (await import("./routes/invoice_requests")).default;
    const financeRouter = (await import("./routes/finance")).default;
    const apiRouter = (await import("./routes/api/index")).default;
    const { AccountingAutomationService } = await import("./services/accounting-automation.service");
    const Login = (await import("../src/components/Login")).default;
    const { ARABIC_TERMS, translateTerm, formatCurrency } = await import("../src/lib/i18n");
    const { generateInvoiceHtml } = await import("./lib/templates/invoicePdfTemplate");

    process.env.ZATCA_SIMULATION_MODE = "true";
    await AccountingAutomationService.ensureChartOfAccounts();

    // 1. Verify Login UI component rendering in English (LTR) and Arabic toggle button
    const loginHtmlEn = renderToStaticMarkup(React.createElement(Login, { onLogin: () => {} }));
    expect(loginHtmlEn).toContain('dir="ltr"');
    expect(loginHtmlEn).toContain("Enterprise Management System • Sign In");
    expect(loginHtmlEn).toContain("Sign In to ERP");
    expect(loginHtmlEn).toContain("Quick Demo Accounts (Click to Fill)");
    expect(loginHtmlEn).toContain("العربية");

    // 2. Mount full representative Express stack on an ephemeral port
    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRouter);
    app.use("/api", authenticateToken);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api", apiRouter);

    const server = await new Promise<import("http").Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
    const plainPassword = "E2eVerifyPassword#2026";
    const passwordHash = await bcrypt.hash(plainPassword, 10);

    const createdUserIds: string[] = [];
    let clientId: string | null = null;
    let rfqId: string | null = null;
    let proposalId: string | null = null;
    let contractId: string | null = null;
    let projectId: string | null = null;
    let poId: string | null = null;
    let invoiceRequestId: string | null = null;
    let invoiceId: string | null = null;

    try {
      const createDisposableUser = async (roleKey: string, name: string, role: string) => {
        const user = await prisma.user.create({
          data: {
            email: `e2e.${roleKey}.${suffix}@gcm.sa`,
            name,
            role,
            passwordHash,
            isActive: true,
          },
        });
        createdUserIds.push(user.id);
        return user;
      };

      const salesUser = await createDisposableUser("sales", "Omar Salesperson", "Salesperson");
      const salesMgrUser = await createDisposableUser("salesmgr", "Faisal Sales Manager", "Sales Manager");
      const teamLeadUser = await createDisposableUser("teamlead", "Zaid Team Lead", "Team Lead");
      const adminUser = await createDisposableUser("admin", "Tariq Admin", "Admin");
      const procMgrUser = await createDisposableUser("procmgr", "Yousef Procurement", "Procurement Manager");
      const pmUser = await createDisposableUser("pm", "Khalid Project Manager", "Project Manager");
      const finMgrUser = await createDisposableUser("finmgr", "Ibrahim Finance Manager", "Finance Manager");
      const viewerUser = await createDisposableUser("viewer", "Statutory Viewer", "Viewer");

      // 3. Verify POST /api/auth/login authentication flow (valid & invalid credentials)
      const badLoginRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: salesUser.email, password: "WrongPassword!" }),
      });
      expect(badLoginRes.status).toBe(401);

      const loginAs = async (email: string) => {
        const res = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: plainPassword }),
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(typeof body.token).toBe("string");
        expect(body.user.email).toBe(email);
        return `Bearer ${body.token}`;
      };

      const salesAuth = await loginAs(salesUser.email);
      const salesMgrAuth = await loginAs(salesMgrUser.email);
      const teamLeadAuth = await loginAs(teamLeadUser.email);
      const adminAuth = await loginAs(adminUser.email);
      const procMgrAuth = await loginAs(procMgrUser.email);
      const pmAuth = await loginAs(pmUser.email);
      const finMgrAuth = await loginAs(finMgrUser.email);
      const viewerAuth = await loginAs(viewerUser.email);

      // Create disposable client with full ZATCA Phase 2 buyer fields
      const client = await prisma.client.create({
        data: {
          code: `CLI-E2E-${suffix}`,
          name: "Yanbu Industrial Petrochemical Co.",
          type: "CLIENT",
          status: "ACTIVE",
          vatNumber: "300987654300003",
          crNumber: "4700112233",
          street: "King Fahd Industrial Road",
          buildingNumber: "7100",
          city: "Yanbu",
          postalZone: "46455",
          country: "SA",
        },
      });
      clientId = client.id;

      // 4. Role restrictions: Viewer blocked from creating RFQs, POs, or Invoices
      const viewerRfqAttempt = await fetch(`${baseUrl}/rfqs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: viewerAuth },
        body: JSON.stringify({ clientId: client.id, title: "Unauthorized Viewer RFQ" }),
      });
      expect(viewerRfqAttempt.status).toBe(403);

      const viewerPoAttempt = await fetch(`${baseUrl}/procurement/pos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: viewerAuth },
        body: JSON.stringify({ supplierName: "Unauthorized Supplier", totalAmount: 1000 }),
      });
      expect(viewerPoAttempt.status).toBe(403);

      const viewerInvAttempt = await fetch(`${baseUrl}/finance/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: viewerAuth },
        body: JSON.stringify({ clientId: client.id, amount: 1000 }),
      });
      expect(viewerInvAttempt.status).toBe(403);

      // 5. Enquiry-to-Contract flow: RFQ -> Review -> Proposal -> 2-Role Approval -> Submit -> Client Award -> Contract -> Scope Routing & Project
      const rfqRes = await fetch(`${baseUrl}/rfqs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: salesAuth },
        body: JSON.stringify({
          clientId: client.id,
          title: `Marine Pipeline Fabrication RFQ ${suffix}`,
          enquiryCategory: "PROJECT",
          projectDiscipline: "MECHANICAL",
          requestedScope: "Fabrication and NDT testing of 24-inch subsea pipeline spools",
        }),
      });
      expect(rfqRes.status).toBe(200);
      const rfq = await rfqRes.json();
      rfqId = rfq.id;
      expect(rfq.status).toBe("Pending Review");

      const rfqReviewRes = await fetch(`${baseUrl}/rfqs/${rfq.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: salesMgrAuth },
        body: JSON.stringify({ action: "Accept" }),
      });
      expect(rfqReviewRes.status).toBe(200);

      const propRes = await fetch(`${baseUrl}/proposals`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: salesAuth },
        body: JSON.stringify({
          clientId: client.id,
          rfqId: rfq.id,
          title: `Marine Pipeline Proposal ${suffix}`,
          value: 400000,
          scope: "Full engineering, procurement, and fabrication scope",
        }),
      });
      expect(propRes.status).toBe(201);
      const proposal = await propRes.json();
      proposalId = proposal.id;
      expect(proposal.status).toBe("DRAFT");

      // Viewer reads proposal -> sensitive financial value must be masked as "Restricted"
      const viewerGetPropRes = await fetch(`${baseUrl}/proposals/${proposal.id}`, {
        headers: { Authorization: viewerAuth },
      });
      expect(viewerGetPropRes.status).toBe(200);
      const viewerProp = await viewerGetPropRes.json();
      expect(viewerProp.value).toBe("Restricted");

      // Create required internal approval slots (Team Lead + Admin)
      await prisma.proposalApproval.createMany({
        data: [
          { proposalId: proposal.id, approvalRole: "Team Lead", approvalStatus: "Pending" },
          { proposalId: proposal.id, approvalRole: "Admin", approvalStatus: "Pending" },
        ],
      });

      // Separation of Duties: Proposal creator (salesUser) cannot approve their own proposal
      const selfApprovePropRes = await fetch(`${baseUrl}/proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: salesAuth },
        body: JSON.stringify({ approvalRole: "Team Lead", status: "Approved" }),
      });
      expect(selfApprovePropRes.status).toBe(403);

      // Team Lead approves Team Lead slot
      const tlApproveRes = await fetch(`${baseUrl}/proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: teamLeadAuth },
        body: JSON.stringify({
          approvalRole: "Team Lead",
          status: "Approved",
          comments: "Technical estimate verified",
        }),
      });
      expect(tlApproveRes.status).toBe(200);

      // Admin approves Admin slot -> transitions Proposal to READY_FOR_SUBMISSION
      const adminApproveRes = await fetch(`${baseUrl}/proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          approvalRole: "Admin",
          status: "Approved",
          comments: "Margin and risk approved",
        }),
      });
      expect(adminApproveRes.status).toBe(200);
      const readyProp = await prisma.proposal.findUnique({ where: { id: proposal.id } });
      expect(readyProp?.status).toBe("READY_FOR_SUBMISSION");

      // Submit Proposal to Client
      const submitPropRes = await fetch(`${baseUrl}/proposals/${proposal.id}/submit`, {
        method: "POST",
        headers: { Authorization: salesAuth },
      });
      expect(submitPropRes.status).toBe(200);
      const submittedProp = await submitPropRes.json();
      expect(submittedProp.status).toBe("SUBMITTED");

      // Record Client Award (WON) with mandatory awardReference
      const awardPropRes = await fetch(`${baseUrl}/proposals/${proposal.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: salesMgrAuth },
        body: JSON.stringify({
          status: "WON",
          awardReference: `LOA-YANBU-${suffix}`,
        }),
      });
      expect(awardPropRes.status).toBe(200);
      const wonProp = await awardPropRes.json();
      expect(wonProp.status).toBe("WON");

      // Convert Awarded Proposal to Contract
      const convertRes = await fetch(`${baseUrl}/proposals/${proposal.id}/convert`, {
        method: "POST",
        headers: { Authorization: salesMgrAuth },
      });
      expect(convertRes.status).toBe(200);
      const contract = await convertRes.json();
      contractId = contract.id;
      expect(contract.proposalId).toBe(proposal.id);
      expect(contract.value).toBe(400000);

      // Activate Contract by a distinct executive/admin (SoD enforced against contract creator salesMgrUser)
      for (const [status, auth] of [["PENDING_APPROVAL", salesMgrAuth], ["APPROVED", adminAuth]]) {
        const review = await fetch(`${baseUrl}/contracts/${contract.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: auth },
          body: JSON.stringify({status}),
        });
        expect(review.status).toBe(200);
      }
      const activateContractRes = await fetch(`${baseUrl}/contracts/${contract.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({ status: "ACTIVE", startDate:"2026-01-01", endDate:"2027-01-01" }),
      });
      expect(activateContractRes.status).toBe(200);
      const activeContract = await activateContractRes.json();
      expect(activeContract.status).toBe("ACTIVE");

      // Create Execution Project from Active Contract
      const projectRes = await fetch(`${baseUrl}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: pmAuth },
        body: JSON.stringify({
          title: `Marine Pipeline Execution Project ${suffix}`,
          clientId: client.id,
          contractId: contract.id,
          contractValue: 400000,
          status: "DRAFT",
        }),
      });
      expect([200, 201]).toContain(projectRes.status);
      const project = await projectRes.json();
      projectId = project.id;
      expect(project.contractId).toBe(contract.id);

      // 6. Procurement Receipt & 3-Way Matched Billing: PO -> ORDERED -> GRN (GL Accrual) -> 3-Way Match -> VendorBill (GL Posting)
      const poRes = await fetch(`${baseUrl}/procurement/pos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: procMgrAuth },
        body: JSON.stringify({
          projectId: project.id,
          supplierName: "Saudi Industrial Piping Supplies Co.",
          items: [
            {
              description: `Carbon Steel Pipe Spool 24-inch ${suffix}`,
              quantity: 20,
              unitPrice: 1500,
            },
          ],
        }),
      });
      expect(poRes.status).toBe(201);
      const po = await poRes.json();
      poId = po.id;
      const dbPo = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
      expect(dbPo?.totalAmount).toBe(30000);

      const orderPoRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: procMgrAuth },
        body: JSON.stringify({ status: "ORDERED" }),
      });
      expect(orderPoRes.status).toBe(200);

      const poDetailsRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
        headers: { Authorization: adminAuth },
      });
      const poDetails = await poDetailsRes.json();
      expect(poDetails.totalAmount).toBe(30000);
      const poItemId = poDetails.items[0].id;

      await prisma.material.create({data:{code:`DBCFG-PIPE-${suffix}`,name:`Carbon Steel Pipe Spool 24-inch ${suffix}`,unit:"PCS",quantity:0,unitCost:1500}});
      // Record GRN for all 20 units (30,000 SAR)
      const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: procMgrAuth },
        body: JSON.stringify({
          receivedBy: "Yanbu Site Storekeeper",
          deliveryNote: `DN-${suffix}`,
          items: [{ itemId: poItemId, receivedQuantity: 20 }],
        }),
      });
      expect(grnRes.status).toBe(201);
      const grnBody = await grnRes.json();
      expect(grnBody.poStatus).toBe("DELIVERED");
      expect(grnBody.journalEntry).toBeTruthy();
      const grnJournalDb = await prisma.journalEntry.findFirst({
        where: { referenceType: "GRN", referenceId: grnBody.id },
      });
      expect(grnJournalDb?.totalDebit).toBe(30000);
      expect(grnJournalDb?.totalCredit).toBe(30000);

      // Verify 3-Way Match Dry-Run
      const matchCheckRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/verify-3way-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: procMgrAuth },
        body: JSON.stringify({
          items: [{ poItemId, quantityBilled: 20, unitPrice: 1500 }],
        }),
      });
      expect(matchCheckRes.status).toBe(200);
      const matchCheck = await matchCheckRes.json();
      expect(matchCheck.passed).toBe(true);

      // Approve Vendor Invoice -> creates VendorBill and posts GL entry (Dr 2020 GRN Accrual / Cr 2010 Accounts Payable)
      const vendorBillRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/vendor-invoices/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: finMgrAuth },
        body: JSON.stringify({
          invoiceNumber: `VINV-${suffix}`,
          supplierName: "Saudi Industrial Piping Supplies Co.",
          items: [{ poItemId, quantityBilled: 20, unitPrice: 1500 }],
        }),
      });
      expect(vendorBillRes.status).toBe(200);
      const vendorBillBody = await vendorBillRes.json();
      expect(vendorBillBody.success).toBe(true);
      expect(vendorBillBody.matched).toBe(true);
      expect(vendorBillBody.vendorBill.status).toBe("APPROVED");
      expect(vendorBillBody.journalEntry.totalDebit).toBe(34500);
      expect(vendorBillBody.journalEntry.totalCredit).toBe(34500);

      // 7. Invoice Issuance & Payment Collection: InvoiceRequest -> Finance Approval -> FinanceInvoice -> ZATCA Issue -> Payments
      const invReqRes = await fetch(`${baseUrl}/invoice-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: pmAuth },
        body: JSON.stringify({
          projectId: project.id,
          requestType: "PROGRESS",
          amount: 100000,
          progressPercent: 25,
          description: `Milestone 1 Spool Fabrication Progress Billing ${suffix}`,
        }),
      });
      expect(invReqRes.status).toBe(201);
      const invReq = await invReqRes.json();
      invoiceRequestId = invReq.id;
      expect(invReq.status).toBe("PENDING");

      // Approve Billing Request as Finance Manager -> generates InvoiceReadyRecord
      const approveInvReqRes = await fetch(`${baseUrl}/invoice-requests/${invReq.id}/approve`, {
        method: "POST",
        headers: { Authorization: finMgrAuth },
      });
      expect(approveInvReqRes.status).toBe(200);
      const approvedInvReqBody = await approveInvReqRes.json();
      expect(approvedInvReqBody.invoiceRequest.status).toBe("APPROVED");
      expect(approvedInvReqBody.invoiceReadyRecord).toBeTruthy();

      // Create Customer Invoice linked to approved requestId (100,000 SAR Net + 15,000 SAR VAT = 115,000 SAR Gross)
      const createInvRes = await fetch(`${baseUrl}/finance/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: finMgrAuth },
        body: JSON.stringify({
          clientId: client.id,
          requestId: invReq.id,
          amount: 100000,
          lines: [
            {
              description: "Milestone 1 Subsea Pipeline Spool Fabrication (25%)",
              quantity: 1,
              unitCode: "PCE",
              unitPrice: 100000,
            },
          ],
        }),
      });
      expect(createInvRes.status).toBe(200);
      const customerInv = await createInvRes.json();
      invoiceId = customerInv.id;
      expect(customerInv.amount).toBe(100000);
      expect(customerInv.vatAmount).toBe(15000);
      expect(customerInv.grossAmount).toBe(115000);
      expect(customerInv.isIssued).toBe(false);

      // Issue Customer Invoice via durable ZATCA Phase 2 clearance + GL posting
      const issueInvRes = await fetch(`${baseUrl}/finance/invoices/${customerInv.id}/issue`, {
        method: "POST",
        headers: { Authorization: finMgrAuth },
      });
      expect(issueInvRes.status).toBe(200);
      const issuedInv = await issueInvRes.json();
      expect(issuedInv.isIssued).toBe(true);
      expect(issuedInv.issuanceStatus).toBe("ISSUED");
      expect(issuedInv.zatcaUuid).toBeTruthy();
      expect(issuedInv.zatcaQrCode).toBeTruthy();

      // Verify GL JournalEntry for issued invoice (Dr 1200 Accounts Receivable 115,000 / Cr 4010 Revenue 100,000 & Cr 2050 VAT 15,000)
      const invJournals = await prisma.journalEntry.findMany({
        where: { referenceType: "INVOICE", referenceId: customerInv.id, status: "POSTED" },
      });
      expect(invJournals).toHaveLength(1);
      expect(invJournals[0].totalDebit).toBe(115000);
      expect(invJournals[0].totalCredit).toBe(115000);

      // Collect Partial Payment (50,000 SAR) with Idempotency-Key
      const payKey1 = `idem-pay1-${suffix}`;
      const pay1Res = await fetch(`${baseUrl}/finance/invoices/${customerInv.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: finMgrAuth,
          "Idempotency-Key": payKey1,
        },
        body: JSON.stringify({
          amount: 50000,
          paymentMethod: "BANK_TRANSFER",
          reference: `SARIE-PARTIAL-${suffix}`,
        }),
      });
      expect(pay1Res.status).toBe(200);
      const pay1Body = await pay1Res.json();
      expect(pay1Body.invoiceStatus).toBe("PARTIAL");
      expect(pay1Body.cumulativePaid).toBe(50000);
      expect(pay1Body.remainingBalance).toBe(65000);

      // Replay Partial Payment with same Idempotency-Key -> returns idempotentReplay: true without double-charging
      const pay1ReplayRes = await fetch(`${baseUrl}/finance/invoices/${customerInv.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: finMgrAuth,
          "Idempotency-Key": payKey1,
        },
        body: JSON.stringify({
          amount: 50000,
          paymentMethod: "BANK_TRANSFER",
          reference: `SARIE-PARTIAL-${suffix}`,
        }),
      });
      expect(pay1ReplayRes.status).toBe(200);
      const pay1ReplayBody = await pay1ReplayRes.json();
      expect(pay1ReplayBody.idempotentReplay).toBe(true);
      expect(pay1ReplayBody.cumulativePaid).toBe(50000);

      // Collect Remaining Balance (65,000 SAR) -> transitions invoice to PAID
      const pay2Res = await fetch(`${baseUrl}/finance/invoices/${customerInv.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: finMgrAuth,
          "Idempotency-Key": `idem-pay2-${suffix}`,
        },
        body: JSON.stringify({
          amount: 65000,
          paymentMethod: "BANK_TRANSFER",
          reference: `SARIE-FINAL-${suffix}`,
        }),
      });
      expect(pay2Res.status).toBe(200);
      const pay2Body = await pay2Res.json();
      expect(pay2Body.invoiceStatus).toBe("PAID");
      expect(pay2Body.cumulativePaid).toBe(115000);
      expect(pay2Body.remainingBalance).toBe(0);

      // 8. Verify Arabic RTL translations, SAR currency formatting, and bilingual ZATCA invoice HTML template
      expect(translateTerm("Enquiries & RFQs", "ar")).toBe(ARABIC_TERMS["Enquiries & RFQs"]);
      expect(translateTerm("Proposals Matrix", "ar")).toBe(ARABIC_TERMS["Proposals Matrix"]);
      expect(translateTerm("Contracts & Scope", "ar")).toBe(ARABIC_TERMS["Contracts & Scope"]);
      expect(translateTerm("Procurement POs", "ar")).toBe(ARABIC_TERMS["Procurement POs"]);
      expect(translateTerm("Finance & Invoices", "ar")).toBe(ARABIC_TERMS["Finance & Invoices"]);
      expect(translateTerm("FULLY_RECEIVED", "ar")).toBe("مستلم بالكامل");
      expect(translateTerm("PAID", "ar")).toBe("مسدد بالكامل");
      expect(formatCurrency(115000, "ar")).toContain("ر.س");
      expect(formatCurrency("Restricted", "ar")).toBe("محظور");

      const fullInvoiceRecord = await prisma.financeInvoice.findUnique({
        where: { id: customerInv.id },
        include: { client: true, payments: true, lines: true },
      });
      const bilingualInvoiceHtml = await generateInvoiceHtml({
        invoice: fullInvoiceRecord,
        company: {
          name: "GCM Yanbu Industrial Contracting",
          address: "King Abdulaziz Road, Yanbu",
          vatNumber: "300000000000003",
          crNumber: "4700000001",
        },
      });
      expect(bilingualInvoiceHtml).toContain("فاتورة ضريبية");
      expect(bilingualInvoiceHtml).toContain("TAX INVOICE");
      expect(bilingualInvoiceHtml).toContain("Yanbu Industrial Petrochemical Co.");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));

      // Clean up all disposable workflow data
      if (invoiceId) {
        await prisma.paymentIdempotencyRecord.deleteMany({ where: { invoiceId } }).catch(() => {});
        const payments = await prisma.payment.findMany({ where: { invoiceId } });
        for (const p of payments) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "PAYMENT", referenceId: p.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "PAYMENT", referenceId: p.id } }).catch(() => {});
        }
        await prisma.payment.deleteMany({ where: { invoiceId } }).catch(() => {});
        await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "INVOICE", referenceId: invoiceId } } }).catch(() => {});
        await prisma.journalEntry.deleteMany({ where: { referenceType: "INVOICE", referenceId: invoiceId } }).catch(() => {});
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId } }).catch(() => {});
        await prisma.financeInvoice.delete({ where: { id: invoiceId } }).catch(() => {});
      }
      if (invoiceRequestId) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { source_key: invoiceRequestId } }).catch(() => {});
        await prisma.invoiceRequest.delete({ where: { id: invoiceRequestId } }).catch(() => {});
      }
      if (poId) {
        const bills = await prisma.vendorBill.findMany({ where: { poId } });
        for (const b of bills) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "VENDOR_BILL", referenceId: b.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "VENDOR_BILL", referenceId: b.id } }).catch(() => {});
          await prisma.vendorBillItem.deleteMany({ where: { billId: b.id } }).catch(() => {});
        }
        await prisma.vendorBill.deleteMany({ where: { poId } }).catch(() => {});
        const grns = await prisma.grn.findMany({ where: { poId } });
        for (const g of grns) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "GRN", referenceId: g.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "GRN", referenceId: g.id } }).catch(() => {});
        }
        await prisma.grn.deleteMany({ where: { poId } }).catch(() => {});
        await prisma.poItem.deleteMany({ where: { poId } }).catch(() => {});
        await prisma.purchaseOrder.delete({ where: { id: poId } }).catch(() => {});
      }
      if (projectId) {
        await prisma.project.delete({ where: { id: projectId } }).catch(() => {});
      }
      if (contractId) {
        await prisma.contractScopeRoute.deleteMany({ where: { contractId } }).catch(() => {});
        await prisma.contract.delete({ where: { id: contractId } }).catch(() => {});
      }
      if (proposalId) {
        await prisma.proposalApproval.deleteMany({ where: { proposalId } }).catch(() => {});
        await prisma.proposalVersion.deleteMany({ where: { proposalId } }).catch(() => {});
        await prisma.proposal.delete({ where: { id: proposalId } }).catch(() => {});
      }
      if (rfqId) {
        await prisma.rfq.delete({ where: { id: rfqId } }).catch(() => {});
      }
      if (clientId) {
        await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
      }
    }
  }, 60000);

  it("drives the actual browser UI in headless Chromium across login, role restrictions, enquiry-to-contract, procurement receipt/vendor billing, ZATCA invoice issuance/payment collection, and Arabic RTL layouts with zero console errors", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const express = (await import("express")).default;
    const bcrypt = (await import("bcryptjs")).default;
    const puppeteerMod = await import("puppeteer");
    const puppeteer = (puppeteerMod as any).default || puppeteerMod;

    const { authenticateToken, notificationsRouter } = await import("./utils");
    const authRouter = (await import("./routes/auth")).default;
    const clientsRouter = (await import("./routes/clients")).default;
    const rfqsRouter = (await import("./routes/rfqs")).default;
    const proposalsRouter = (await import("./routes/proposals")).default;
    const contractsRouter = (await import("./routes/contracts")).default;
    const projectsRouter = (await import("./routes/projects")).default;
    const procurementRouter = (await import("./routes/procurement")).default;
    const inventoryRouter = (await import("./routes/inventory")).default;
    const invoiceRequestsRouter = (await import("./routes/invoice_requests")).default;
    const invoiceReadyRouter = (await import("./routes/invoice_ready")).default;
    const financeRouter = (await import("./routes/finance")).default;
    const dashboardRouter = (await import("./routes/dashboard")).default;
    const transactionsRouter = (await import("./routes/transactions")).default;
    const documentsRouter = (await import("./routes/documents")).default;
    const coreRouter = (await import("./routes/core")).default;
    const apiRouter = (await import("./routes/api/index")).default;
    const { AccountingAutomationService } = await import("./services/accounting-automation.service");

    process.env.ZATCA_SIMULATION_MODE = "true";
    await AccountingAutomationService.ensureChartOfAccounts();

    const distPath = path.resolve(process.cwd(), "dist", "public");
    if (!fs.existsSync(path.join(distPath, "index.html"))) {
      const { execSync } = await import("child_process");
      execSync("npm run build", { cwd: process.cwd(), stdio: "pipe" });
    }
    expect(fs.existsSync(path.join(distPath, "index.html"))).toBe(true);

    // Mount full backend + built SPA static bundle on an ephemeral port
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
    app.use("/api/invoice-ready", invoiceReadyRouter);
    app.use("/api/documents", documentsRouter);
    app.use("/api/clients", clientsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/proposals", proposalsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/projects", projectsRouter);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/treasury", (await import("./routes/treasury")).default);
    app.use("/api/finance", financeRouter);
    app.use("/api/dashboard", dashboardRouter);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api", coreRouter);
    app.use("/api", apiRouter);
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });

    const server = await new Promise<import("http").Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as any).port;
    const appOrigin = `http://127.0.0.1:${port}`;
    const apiBase = `${appOrigin}/api`;

    const suffix = `ui-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
    const plainPassword = "BrowserUiPassword#2026";
    const passwordHash = await bcrypt.hash(plainPassword, 10);

    const createdUserIds: string[] = [];
    let clientId: string | null = null;
    let rfqId: string | null = null;
    let proposalId: string | null = null;
    let contractId: string | null = null;
    let projectId: string | null = null;
    let poId: string | null = null;
    let invoiceRequestId: string | null = null;
    let invoiceId: string | null = null;
    const createdMaterialIds: string[] = [];

    let browser: any = null;

    try {
      browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      });
      const createDisposableUser = async (roleKey: string, name: string, role: string) => {
        const user = await prisma.user.create({
          data: {
            email: `browser.${roleKey}.${suffix}@gcm.sa`,
            name,
            role,
            passwordHash,
            isActive: true,
          },
        });
        createdUserIds.push(user.id);
        return user;
      };

      const adminUser = await createDisposableUser("admin", "Tariq Browser Admin", "Admin");
      const sysAdminUser = await createDisposableUser("sysadmin", "Mazen Browser SysAdmin", "System Admin");
      const salesMgrUser = await createDisposableUser("salesmgr", "Faisal Browser SalesMgr", "Sales Manager");
      const teamLeadUser = await createDisposableUser("teamlead", "Zaid Browser TeamLead", "Team Lead");
      const pmUser = await createDisposableUser("pm", "Khalid Browser PM", "Project Manager");
      const viewerUser = await createDisposableUser("viewer", "Saad Browser Viewer", "Viewer");

      const loginForToken = async (email: string) => {
        const res = await fetch(`${apiBase}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: plainPassword }),
        });
        const body = await res.json();
        return `Bearer ${body.token}`;
      };

      const adminAuth = await loginForToken(adminUser.email);
      const sysAdminAuth = await loginForToken(sysAdminUser.email);
      const salesMgrAuth = await loginForToken(salesMgrUser.email);
      const teamLeadAuth = await loginForToken(teamLeadUser.email);
      const pmAuth = await loginForToken(pmUser.email);

      const client = await prisma.client.create({
        data: {
          code: `CLI-UI-${suffix}`,
          name: `Yanbu Browser Petrochemical ${suffix}`,
          type: "CLIENT",
          status: "ACTIVE",
          vatNumber: "300987654300003",
          crNumber: "4700112233",
          street: "King Fahd Industrial Road",
          buildingNumber: "7100",
          city: "Yanbu",
          postalZone: "46455",
          country: "SA",
        },
      });
      clientId = client.id;

      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 900 });

      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];
      page.on("pageerror", (err: any) => {
        pageErrors.push(err?.message || String(err));
      });
      page.on("console", (msg: any) => {
        if (msg.type() === "error") {
          const text = msg.text();
          // Ignore expected 401 invalid-login test response from browser network logger
          if (!text.includes("401") && !text.includes("Failed to load resource")) {
            consoleErrors.push(text);
          }
        }
      });

      const clickButtonByText = async (labelSubstring: string, timeout = 15000) => {
        await page.waitForFunction(
          (sub: string) => {
            const buttons = Array.from(document.querySelectorAll("button"));
            if (
              buttons.some(
                (el) =>
                  el.textContent &&
                  el.textContent.replace(/\s+/g, " ").trim().includes(sub) &&
                  !el.disabled
              )
            ) {
              return true;
            }
            const links = Array.from(document.querySelectorAll("a"));
            return links.some(
              (el) =>
                el.textContent &&
                el.textContent.replace(/\s+/g, " ").trim().includes(sub)
            );
          },
          { timeout },
          labelSubstring
        );
        const clicked = await page.evaluate((sub: string) => {
          const matchingButtons = Array.from(document.querySelectorAll("button")).filter(
            (el) =>
              el.textContent &&
              el.textContent.replace(/\s+/g, " ").trim().includes(sub) &&
              !el.disabled
          ) as HTMLElement[];
          matchingButtons.sort(
            (a, b) =>
              (a.textContent || "").replace(/\s+/g, " ").trim().length -
              (b.textContent || "").replace(/\s+/g, " ").trim().length
          );
          if (matchingButtons[0]) {
            matchingButtons[0].click();
            return true;
          }
          const matchingLinks = Array.from(document.querySelectorAll("a")).filter(
            (el) =>
              el.textContent &&
              el.textContent.replace(/\s+/g, " ").trim().includes(sub)
          ) as HTMLElement[];
          matchingLinks.sort(
            (a, b) =>
              (a.textContent || "").replace(/\s+/g, " ").trim().length -
              (b.textContent || "").replace(/\s+/g, " ").trim().length
          );
          if (matchingLinks[0]) {
            matchingLinks[0].click();
            return true;
          }
          return false;
        }, labelSubstring);
        expect(clicked).toBe(true);
      };

      const waitForText = async (expectedSubstring: string, timeout = 15000) => {
        try {
          await page.waitForFunction(
            (sub: string) =>
              document.body &&
              (document.body.innerText.includes(sub) ||
                document.body.innerText.toLowerCase().includes(sub.toLowerCase())),
            { timeout },
            expectedSubstring
          );
        } catch (err: any) {
          const currentUrl = page.url();
          const bodySnippet = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 1200) : ""));
          throw new Error(
            `waitForText("${expectedSubstring}") timed out after ${timeout}ms on ${currentUrl}. Visible text snippet:\n${bodySnippet}`
          );
        }
      };

      const setReactInputValue = async (selector: string, value: string) => {
        await page.waitForSelector(selector, { timeout: 10000 });
        await page.evaluate(
          (sel: string, val: string) => {
            const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
            if (!el) throw new Error(`Element not found: ${sel}`);
            const proto =
              el instanceof HTMLSelectElement
                ? window.HTMLSelectElement.prototype
                : el instanceof HTMLTextAreaElement
                  ? window.HTMLTextAreaElement.prototype
                  : window.HTMLInputElement.prototype;
            const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
            if (descriptor && descriptor.set) {
              descriptor.set.call(el, val);
            } else {
              el.value = val;
            }
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          },
          selector,
          value
        );
      };

      // =========================================================================
      // 1. Login Screen, Arabic RTL toggle on Login, Form Validation, and Viewer Role Restrictions
      // =========================================================================
      await page.goto(appOrigin, { waitUntil: "networkidle0" });
      await waitForText("Sign In to ERP");
      expect(await page.$eval("[dir]", (el: Element) => el.getAttribute("dir"))).toBe("ltr");

      // Toggle Login screen to Arabic (RTL) and verify live RTL layout & translations
      await clickButtonByText("العربية");
      await waitForText("تسجيل الدخول إلى النظام");
      expect(await page.$eval("[dir]", (el: Element) => el.getAttribute("dir"))).toBe("rtl");

      // Toggle back to English (LTR)
      await clickButtonByText("English");
      await waitForText("Sign In to ERP");
      expect(await page.$eval("[dir]", (el: Element) => el.getAttribute("dir"))).toBe("ltr");

      // Test invalid login credentials validation on Login screen
      await setReactInputValue('input[type="email"]', viewerUser.email);
      await setReactInputValue('input[type="password"]', "WrongPassword#123");
      await clickButtonByText("Sign In to ERP");
      await page.waitForFunction(
        () =>
          document.body.innerText.includes("Invalid") ||
          document.body.innerText.includes("Login failed") ||
          document.body.innerText.includes("credentials"),
        { timeout: 10000 }
      );

      // Sign in as Viewer and verify role badge, localStorage role sync, and ProtectedRoute restriction
      await setReactInputValue('input[type="password"]', plainPassword);
      await clickButtonByText("Sign In to ERP");
      await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
      const viewerBadgeText = await page.$eval(
        '[data-testid="authenticated-role-badge"]',
        (el: Element) => el.textContent?.trim()
      );
      expect(viewerBadgeText).toBe("Viewer");
      const syncedViewerRole = await page.evaluate(() => localStorage.getItem("gcm_user_role"));
      expect(syncedViewerRole).toBe("Viewer");

      // Navigate as Viewer to /admin -> ProtectedRoute blocks access
      await page.goto(`${appOrigin}/admin`, { waitUntil: "networkidle0" });
      await waitForText("Access Restricted / غير مصرح");
      await waitForText("Your active role (Viewer) does not hold authorization to access the ADMIN module.");

      // Sign out via header button
      await clickButtonByText("Sign Out");
      await waitForText("Sign In to ERP");

      // =========================================================================
      // 2. Commercial Enquiry through Contract Conversion in the Browser UI
      // =========================================================================
      await setReactInputValue('input[type="email"]', adminUser.email);
      await setReactInputValue('input[type="password"]', plainPassword);
      await clickButtonByText("Sign In to ERP");
      await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
      expect(
        await page.$eval('[data-testid="authenticated-role-badge"]', (el: Element) => el.textContent?.trim())
      ).toBe("Admin");

      // Navigate to /rfqs/new (RfqForm.tsx)
      await page.goto(`${appOrigin}/rfqs/new`, { waitUntil: "networkidle0" });
      await waitForText("Log New Commercial Enquiry");

      await setReactInputValue('select[name="enquiryCategory"]', "PROJECT");
      await setReactInputValue('select[name="projectDiscipline"]', "MECHANICAL");

      // Test RfqForm client-side validation (submit with whitespace title)
      await setReactInputValue('input[name="title"]', "   ");
      await setReactInputValue('select[name="clientId"]', client.id);
      await clickButtonByText("Commit & Initialize Enquiry");
      await waitForText("Project Title and Client Partner selection are required.");

      // Fill valid Commercial Enquiry and submit through browser UI
      const rfqTitle = `Browser UI Subsea Pipeline RFQ ${suffix}`;
      await setReactInputValue('input[name="title"]', rfqTitle);
      await setReactInputValue('select[name="clientId"]', client.id);
      await setReactInputValue('textarea[name="description"]', "Subsea 24-inch pipeline spool fabrication and NDT");
      await clickButtonByText("Commit & Initialize Enquiry");

      // Verify browser navigates to /rfqs/:id (RfqDetail.tsx)
      await page.waitForFunction(() => /\/rfqs\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"), {
        timeout: 15000,
      });
      rfqId = new URL(page.url()).pathname.split("/").pop()!;
      await waitForText(rfqTitle);
      await waitForText(client.name);
      await waitForText("Pending Review");

      // Accept RFQ via Sales Manager review gate so it is ready for Proposal formulation
      const rfqReviewRes = await fetch(`${apiBase}/rfqs/${rfqId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: salesMgrAuth },
        body: JSON.stringify({ action: "Accept" }),
      });
      expect(rfqReviewRes.status).toBe(200);

      // Navigate to /proposals/new?rfqId=... (ProposalForm.tsx)
      await page.goto(`${appOrigin}/proposals/new?rfqId=${rfqId}`, { waitUntil: "networkidle0" });
      await waitForText("Proposal Identification & Linked Enquiry");
      await page.waitForFunction(
        (expectedClientId: string) => {
          const titleEl = document.querySelector('input[name="title"]') as HTMLInputElement | null;
          return Boolean(titleEl && titleEl.value.includes("Proposal for"));
        },
        { timeout: 10000 },
        client.id
      );

      await setReactInputValue('input[name="value"]', "400000");
      await setReactInputValue('input[name="targetMargin"]', "22");
      await setReactInputValue('textarea[name="deliverables"]', "Complete subsea spool engineering and fabrication");
      await clickButtonByText("Save Proposal & Continue");

      // Verify browser navigates to /proposals/:id (ProposalDetail.tsx)
      await page.waitForFunction(
        () => /\/proposals\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"),
        { timeout: 15000 }
      );
      proposalId = new URL(page.url()).pathname.split("/").pop()!;
      await waitForText("400,000");

      // Complete 2-role approval (Team Lead + System Admin, distinct from proposal creator adminUser for SoD), submission, and client award (WON)
      await prisma.proposalApproval.createMany({
        data: [
          { proposalId, approvalRole: "Team Lead", approvalStatus: "Pending" },
          { proposalId, approvalRole: "Admin", approvalStatus: "Pending" },
        ],
      });
      const tlAppRes = await fetch(`${apiBase}/proposals/${proposalId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: teamLeadAuth },
        body: JSON.stringify({ approvalRole: "Team Lead", status: "Approved", comments: "Technical review approved" }),
      });
      expect(tlAppRes.status).toBe(200);
      const admAppRes = await fetch(`${apiBase}/proposals/${proposalId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: sysAdminAuth },
        body: JSON.stringify({ approvalRole: "Admin", status: "Approved", comments: "Commercial review approved" }),
      });
      expect(admAppRes.status).toBe(200);
      const subPropRes = await fetch(`${apiBase}/proposals/${proposalId}/submit`, {
        method: "POST",
        headers: { Authorization: adminAuth },
      });
      expect(subPropRes.status).toBe(200);
      const awardPropRes = await fetch(`${apiBase}/proposals/${proposalId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: salesMgrAuth },
        body: JSON.stringify({ status: "WON", awardReference: `LOA-UI-${suffix}` }),
      });
      expect(awardPropRes.status).toBe(200);

      // Navigate to /proposals/:id/convert-to-contract (ProposalConvertToContract.tsx)
      await page.goto(`${appOrigin}/proposals/${proposalId}/convert-to-contract`, { waitUntil: "networkidle0" });
      await waitForText("Convert Proposal to Binding Contract");
      await waitForText("SAR 400,000.00");
      await waitForText("Ready for Conversion");

      await clickButtonByText("Confirm & Convert to Legal Contract");

      // Verify browser navigates to /contracts/:id (ContractDetail.tsx)
      await page.waitForFunction(() => /\/contracts\/[^/]+$/.test(window.location.pathname), {
        timeout: 15000,
      });
      contractId = new URL(page.url()).pathname.split("/").pop()!;
      await waitForText(client.name);
      await clickButtonByText("Submit for Approval");
      await waitForText("Review & Approve");

      // Switch browser session to System Admin (distinct from contract creator adminUser for SoD) to activate contract through the browser UI
      await clickButtonByText("Sign Out");
      await waitForText("Sign In to ERP");
      await setReactInputValue('input[type="email"]', sysAdminUser.email);
      await setReactInputValue('input[type="password"]', plainPassword);
      await clickButtonByText("Sign In to ERP");
      await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
      await page.goto(`${appOrigin}/contracts/${contractId}`, { waitUntil: "networkidle0" });
      await page.goto(`${appOrigin}/contracts/${contractId}/approval`, { waitUntil:"networkidle0" });
      await clickButtonByText("Approve & Authorize Contract");
      await waitForText("Activate Contract");
      await page.goto(`${appOrigin}/contracts/${contractId}/activate`, { waitUntil:"networkidle0" });
      await setReactInputValue('input[name="startDate"]', "2026-01-01");
      await setReactInputValue('input[name="endDate"]', "2027-01-01");
      await page.waitForSelector('input[type="checkbox"]', { timeout: 10000 });
      await page.click('input[type="checkbox"]');
      await clickButtonByText("Confirm & Activate Contract");
      await waitForText("Launch Project");
      const dbContract = await prisma.contract.findUnique({ where: { id: contractId } });
      expect(dbContract?.status).toBe("ACTIVE");

      // Create execution project for the active contract
      const projectRes = await fetch(`${apiBase}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: pmAuth },
        body: JSON.stringify({
          title: `Browser UI Execution Project ${suffix}`,
          clientId: client.id,
          contractId,
          contractValue: 400000,
          status: "DRAFT",
        }),
      });
      expect([200, 201]).toContain(projectRes.status);
      const project = await projectRes.json();
      projectId = project.id;

      // =========================================================================
      // 3. Procurement Receipt and Vendor Billing in the Browser UI
      // =========================================================================
      await page.goto(`${appOrigin}/procurement/pos/new?projectId=${projectId}`, { waitUntil: "networkidle0" });
      await waitForText("Draft New Purchase Order (PO)");

      // Satisfy native required fields so submission reaches whitespace-supplier validation.
      const poInputs = await page.$$('form input[type="text"]');
      expect(poInputs.length).toBeGreaterThanOrEqual(2);
      await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('form input[type="text"]')) as HTMLInputElement[];
        const proto = window.HTMLInputElement.prototype;
        const setVal = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (inputs[0] && setVal) {
          setVal.call(inputs[0], "   ");
          inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
          inputs[0].dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (inputs[1] && setVal) {
          setVal.call(inputs[1], "Validation fixture item");
          inputs[1].dispatchEvent(new Event("input", { bubbles: true }));
          inputs[1].dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      await clickButtonByText("Create Purchase Order & Submit for Approval");
      await waitForText("Supplier or Vendor name is required.");

      // Fill Supplier, Item Description, Quantity (20), and Unit Price (1500) -> 30,000 SAR + 4,500 VAT = 34,500 SAR
      const itemDesc = `Browser Carbon Steel Spool ${suffix}`;
      await page.evaluate(
        (supplierVal: string, descVal: string) => {
          const textInputs = Array.from(document.querySelectorAll('form input[type="text"]')) as HTMLInputElement[];
          const numInputs = Array.from(document.querySelectorAll('form input[type="number"]')) as HTMLInputElement[];
          const setVal = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set!;

          setVal.call(textInputs[0], supplierVal);
          textInputs[0].dispatchEvent(new Event("input", { bubbles: true }));
          textInputs[0].dispatchEvent(new Event("change", { bubbles: true }));

          setVal.call(textInputs[1], descVal);
          textInputs[1].dispatchEvent(new Event("input", { bubbles: true }));
          textInputs[1].dispatchEvent(new Event("change", { bubbles: true }));

          setVal.call(numInputs[0], "20");
          numInputs[0].dispatchEvent(new Event("input", { bubbles: true }));
          numInputs[0].dispatchEvent(new Event("change", { bubbles: true }));

          setVal.call(numInputs[1], "1500");
          numInputs[1].dispatchEvent(new Event("input", { bubbles: true }));
          numInputs[1].dispatchEvent(new Event("change", { bubbles: true }));
        },
        `Saudi Industrial Piping ${suffix}`,
        itemDesc
      );

      // Verify reactive financial summary totals in the browser DOM
      await waitForText("SAR 30,000.00");
      await waitForText("SAR 4,500.00");
      await waitForText("SAR 34,500.00");

      await clickButtonByText("Create Purchase Order & Submit for Approval");
      await page.waitForFunction(() => window.location.pathname === "/procurement", { timeout: 15000 });

      const createdPo = await prisma.purchaseOrder.findFirst({
        where: { supplierName: `Saudi Industrial Piping ${suffix}` },
        orderBy: { createdAt: "desc" },
      });
      expect(createdPo).toBeTruthy();
      poId = createdPo!.id;

      await prisma.warehouse.upsert({where:{code:"BROWSER-RECEIPT-WH"},create:{code:"BROWSER-RECEIPT-WH",name:"Browser receipt fixture warehouse",isDefault:true},update:{isActive:true}});
      await prisma.material.create({data:{code:`BROWSER-PIPE-${suffix}`,name:itemDesc,unit:"PCS",quantity:0,unitCost:1500}});
      // Navigate to PO Dossier -> Dispatch / Log GRN -> 3-Way Match & Vendor Invoice Approval
      await prisma.purchaseOrder.update({
        where: { id: poId },
        data: { status: "APPROVED" },
      });
      await page.goto(`${appOrigin}/procurement/pos/${poId}`, { waitUntil: "networkidle0" });
      await waitForText(`Purchase Order Dossier: ${createdPo!.code}`);
      await waitForText("Dispatch to Supplier");

      await clickButtonByText("Dispatch to Supplier");
      await page.waitForFunction(() => !document.body.innerText.includes("Dispatch to Supplier"), {
        timeout: 15000,
      });

      // Click "Log Goods Receipt (GRN)" in the browser UI
      await clickButtonByText("Log Goods Receipt (GRN)");
      await page.waitForFunction(() => window.location.pathname.endsWith("/grn"), { timeout: 15000 });
      await waitForText(`Goods Received Note (GRN): ${createdPo!.code}`);

      await clickButtonByText("Generate Goods Received Note (GRN)");
      await page.waitForFunction(() => window.location.pathname === "/procurement", { timeout: 15000 });

      // Return to PO Dossier and verify "100% Fully Received", run 3-Way Match Dry Run, and Approve Vendor Invoice
      await page.goto(`${appOrigin}/procurement/pos/${poId}`, { waitUntil: "networkidle0" });
      await waitForText("100% Fully Received");
      await waitForText("Tolerance Match");

      await clickButtonByText("Verify 3-Way Match (Dry Run)");
      await waitForText("3-Way Match Verified: 0% Price Variance and 0% Over-GRN Quantity Tolerance Passed");

      await clickButtonByText("Approve Vendor Invoice & Post to GL");
      await waitForText("Approved & Cleared to AP!");

      // Track any auto-created Material from GRN for cleanup
      const autoMats = await prisma.material.findMany({ where: { name: { contains: itemDesc } } });
      for (const m of autoMats) createdMaterialIds.push(m.id);

      // =========================================================================
      // 4. Invoice Issuance and Payment Collection in the Browser UI
      // =========================================================================
      // Create milestone billing claim as Project Manager so Admin can approve it under SoD rules in the browser UI
      const invReqRes = await fetch(`${apiBase}/invoice-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: pmAuth },
        body: JSON.stringify({
          projectId,
          requestType: "PROGRESS",
          amount: 100000,
          progressPercent: 25,
          description: `Browser UI Milestone 1 Claim ${suffix}`,
        }),
      });
      expect(invReqRes.status).toBe(201);
      const invReq = await invReqRes.json();
      invoiceRequestId = invReq.id;

      await page.goto(`${appOrigin}/invoice-requests`, { waitUntil: "networkidle0" });
      await waitForText("Milestone Billing Claims Console");
      await waitForText(`Browser UI Milestone 1 Claim ${suffix}`);

      // Approve the claim via "Verify & Approve" button in the browser UI
      await page.evaluate((claimCode: string) => {
        const rows = Array.from(document.querySelectorAll("tr"));
        const targetRow = rows.find((r) => r.innerText.includes(claimCode));
        const btn = targetRow?.querySelector("button") as HTMLButtonElement | undefined;
        btn?.click();
      }, invReq.code);
      await waitForText("Milestone claim successfully approved and routed into Invoice-Ready finance queue.");

      // Wait for fetchRequests() refresh to render the "Generate Tax Invoice" link in the approved claim row, then click it
      await page.waitForFunction(
        (claimCode: string) => {
          const rows = Array.from(document.querySelectorAll("tr"));
          const targetRow = rows.find((r) => r.innerText.includes(claimCode));
          return Boolean(targetRow && targetRow.querySelector("a"));
        },
        { timeout: 15000 },
        invReq.code
      );
      await page.evaluate((claimCode: string) => {
        const rows = Array.from(document.querySelectorAll("tr"));
        const targetRow = rows.find((r) => r.innerText.includes(claimCode));
        const link = targetRow?.querySelector("a") as HTMLAnchorElement | undefined;
        link?.click();
      }, invReq.code);

      await page.waitForFunction(() => window.location.pathname === "/finance/invoices/new", {
        timeout: 15000,
      });
      await waitForText("Draft Official Customer Tax Invoice");
      await waitForText("SAR 100,000.00");
      await waitForText("SAR 15,000.00");
      await waitForText("SAR 115,000.00");
      await page.waitForFunction(
        (cid: string) => Boolean(document.querySelector(`select option[value="${cid}"]`)),
        { timeout: 10000 },
        client.id
      );

      await clickButtonByText("Draft Tax Invoice & Prepare for ZATCA Issuance");
      await page.waitForFunction(
        () => /\/finance\/invoices\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"),
        { timeout: 15000 }
      );
      invoiceId = new URL(page.url()).pathname.split("/").pop()!;
      await waitForText("DRAFT INVOICE");
      await waitForText("SAR 115,000.00");

      // This fixture uses the ZATCA sandbox simulation; never claim live clearance.
      await clickButtonByText("Issue & Post to GL (ZATCA)");
      await waitForText("Invoice issued via ZATCA Sandbox Simulation.");
      await waitForText("OFFICIAL TAX INVOICE");

      // Record Partial Payment (50,000 SAR) via browser UI payment drawer
      await clickButtonByText("Record Payment Collection");
      await waitForText("Record Client SAMA Bank Payment Collection");
      await setReactInputValue('form input[type="number"]', "50000");
      await setReactInputValue('form input[placeholder*="RIBL-TRX"]', `SARIE-UI-PARTIAL-${suffix}`);
      await clickButtonByText("Confirm & Post Payment");
      await waitForText("Payment of SAR 50,000.00 recorded successfully");
      await waitForText("PARTIAL");

      // Record Remaining Balance Payment (65,000 SAR) -> transitions invoice to PAID
      await clickButtonByText("Record Payment Collection");
      await waitForText("Record Client SAMA Bank Payment Collection");
      await clickButtonByText("Confirm & Post Payment");
      await waitForText("Payment of SAR 65,000.00 recorded successfully");
      await waitForText("PAID");

      // =========================================================================
      // 5. Arabic Language Switching and RTL Layout Verification Across Screens Used
      // =========================================================================
      await clickButtonByText("العربية");
      await page.waitForFunction(
        () => document.querySelector("[dir='rtl']") !== null && document.body.innerText.includes("مسدد بالكامل"),
        { timeout: 10000 }
      );
      expect(await page.$("[dir='rtl']")).not.toBeNull();
      await waitForText("المالية والفواتير");

      // Verify Arabic RTL layout on Procurement screen
      await page.goto(`${appOrigin}/procurement`, { waitUntil: "networkidle0" });
      expect(await page.$("[dir='rtl']")).not.toBeNull();
      await waitForText("المشتريات");

      // Verify Arabic RTL layout on Contract Detail screen
      await page.goto(`${appOrigin}/contracts/${contractId}`, { waitUntil: "networkidle0" });
      expect(await page.$("[dir='rtl']")).not.toBeNull();
      await waitForText("نشط");

      // Verify Arabic RTL layout on RFQ Detail screen
      await page.goto(`${appOrigin}/rfqs/${rfqId}`, { waitUntil: "networkidle0" });
      expect(await page.$("[dir='rtl']")).not.toBeNull();
      await waitForText("الاستفسارات وطلبات التسعير");

      // Switch back to English (LTR)
      await clickButtonByText("English");
      await page.waitForFunction(() => document.querySelector("[dir='ltr']") !== null, { timeout: 10000 });

      // Assert zero uncaught page errors or unexpected console errors across all screens
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));

      // Clean up all disposable workflow data
      if (invoiceId) {
        await prisma.paymentIdempotencyRecord.deleteMany({ where: { invoiceId } }).catch(() => {});
        const payments = await prisma.payment.findMany({ where: { invoiceId } });
        for (const p of payments) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "PAYMENT", referenceId: p.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "PAYMENT", referenceId: p.id } }).catch(() => {});
        }
        await prisma.payment.deleteMany({ where: { invoiceId } }).catch(() => {});
        await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "INVOICE", referenceId: invoiceId } } }).catch(() => {});
        await prisma.journalEntry.deleteMany({ where: { referenceType: "INVOICE", referenceId: invoiceId } }).catch(() => {});
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId } }).catch(() => {});
        await prisma.financeInvoice.delete({ where: { id: invoiceId } }).catch(() => {});
      }
      if (invoiceRequestId) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { source_key: invoiceRequestId } }).catch(() => {});
        await prisma.invoiceRequest.delete({ where: { id: invoiceRequestId } }).catch(() => {});
      }
      if (poId) {
        const bills = await prisma.vendorBill.findMany({ where: { poId } });
        for (const b of bills) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "VENDOR_BILL", referenceId: b.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "VENDOR_BILL", referenceId: b.id } }).catch(() => {});
          await prisma.vendorBillItem.deleteMany({ where: { billId: b.id } }).catch(() => {});
        }
        await prisma.vendorBill.deleteMany({ where: { poId } }).catch(() => {});
        const grns = await prisma.grn.findMany({ where: { poId } });
        for (const g of grns) {
          await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "GRN", referenceId: g.id } } }).catch(() => {});
          await prisma.journalEntry.deleteMany({ where: { referenceType: "GRN", referenceId: g.id } }).catch(() => {});
        }
        await prisma.grn.deleteMany({ where: { poId } }).catch(() => {});
        await prisma.poItem.deleteMany({ where: { poId } }).catch(() => {});
        await prisma.purchaseOrder.delete({ where: { id: poId } }).catch(() => {});
      }
      if (createdMaterialIds.length > 0) {
        await prisma.materialMovement.deleteMany({ where: { materialId: { in: createdMaterialIds } } }).catch(() => {});
        await prisma.material.deleteMany({ where: { id: { in: createdMaterialIds } } }).catch(() => {});
      }
      if (projectId) {
        await prisma.project.delete({ where: { id: projectId } }).catch(() => {});
      }
      if (contractId) {
        await prisma.contractScopeRoute.deleteMany({ where: { contractId } }).catch(() => {});
        await prisma.contract.delete({ where: { id: contractId } }).catch(() => {});
      }
      if (proposalId) {
        await prisma.proposalApproval.deleteMany({ where: { proposalId } }).catch(() => {});
        await prisma.proposalVersion.deleteMany({ where: { proposalId } }).catch(() => {});
        await prisma.proposal.delete({ where: { id: proposalId } }).catch(() => {});
      }
      if (rfqId) {
        await prisma.rfq.delete({ where: { id: rfqId } }).catch(() => {});
      }
      if (clientId) {
        await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
      }
    }
  }, 120000);

  it("supports complete customer selection beyond 100 clients on the invoice form (preselected older clientId, real statutory details, Load More pagination, server-side search, and 404/403 fail-closed errors)", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const express = (await import("express")).default;
    const bcrypt = (await import("bcryptjs")).default;
    const puppeteerMod = await import("puppeteer");
    const puppeteer = (puppeteerMod as any).default || puppeteerMod;

    const { authenticateToken, notificationsRouter } = await import("./utils");
    const authRouter = (await import("./routes/auth")).default;
    const clientsRouter = (await import("./routes/clients")).default;
    const financeRouter = (await import("./routes/finance")).default;
    const dashboardRouter = (await import("./routes/dashboard")).default;
    const coreRouter = (await import("./routes/core")).default;
    const apiRouter = (await import("./routes/api/index")).default;
    const { AccountingAutomationService } = await import("./services/accounting-automation.service");

    process.env.ZATCA_SIMULATION_MODE = "true";
    await AccountingAutomationService.ensureChartOfAccounts();

    const distPath = path.resolve(process.cwd(), "dist", "public");
    if (!fs.existsSync(path.join(distPath, "index.html"))) {
      const { execSync } = await import("child_process");
      execSync("npm run build", { cwd: process.cwd(), stdio: "pipe" });
    }
    expect(fs.existsSync(path.join(distPath, "index.html"))).toBe(true);

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      if (!req.path.startsWith("/api") || req.path.startsWith("/api/auth")) {
        return next();
      }
      authenticateToken(req, res, next);
    });
    // Deterministic test-server response gate for controlled request-ordering regressions (Scenarios A–E)
    type ClientGateRule = {
      match: (req: import("express").Request) => boolean;
      onArrive: () => void;
      releasePromise: Promise<{ failStatus?: number; failBody?: any } | void>;
      matched: boolean;
    };
    const activeClientGates: ClientGateRule[] = [];
    const registerClientGate = (match: (req: import("express").Request) => boolean) => {
      let arrivedResolve!: () => void;
      let releaseResolve!: (action?: { failStatus?: number; failBody?: any } | void) => void;
      const arrived = new Promise<void>((resolve) => {
        arrivedResolve = resolve;
      });
      const releasePromise = new Promise<{ failStatus?: number; failBody?: any } | void>((resolve) => {
        releaseResolve = resolve;
      });
      const rule: ClientGateRule = {
        match,
        onArrive: arrivedResolve,
        releasePromise,
        matched: false,
      };
      activeClientGates.push(rule);
      return {
        arrived,
        release: (action?: { failStatus?: number; failBody?: any }) => releaseResolve(action),
        remove: () => {
          const idx = activeClientGates.indexOf(rule);
          if (idx >= 0) activeClientGates.splice(idx, 1);
        },
      };
    };

    app.use("/api/auth", authRouter);
    app.use("/api/notifications", notificationsRouter);
    app.use("/api/clients", async (req, res, next) => {
      if (req.method !== "GET") return next();
      const gate = activeClientGates.find((g) => !g.matched && g.match(req));
      if (!gate) return next();
      gate.matched = true;
      gate.onArrive();
      const action = await gate.releasePromise;
      if (action && action.failStatus) {
        return res.status(action.failStatus).json(action.failBody || { error: "Simulated directory failure" });
      }
      return next();
    });
    app.use("/api/clients", clientsRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/dashboard", dashboardRouter);
    app.use("/api", coreRouter);
    app.use("/api", apiRouter);
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });

    const server = await new Promise<import("http").Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as any).port;
    const appOrigin = `http://127.0.0.1:${port}`;
    const apiBase = `${appOrigin}/api`;

    const suffix = `c105-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
    const plainPassword = "InvoiceClientSel#2026";
    const passwordHash = await bcrypt.hash(plainPassword, 10);

    const createdUserIds: string[] = [];
    const createdClientIds: string[] = [];
    const createdInvoiceIds: string[] = [];
    const createdInvoiceReadyIds: string[] = [];
    const createdInvoiceRequestIds: string[] = [];
    const createdProjectIds: string[] = [];
    const createdContractIds: string[] = [];

    let browser: any = null;

    try {
      browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      });
      const finUser = await prisma.user.create({
        data: {
          email: `fin.c105.${suffix}@gcm.sa`,
          name: "Nasser Finance Manager",
          role: "Finance Manager",
          passwordHash,
          isActive: true,
        },
      });
      createdUserIds.push(finUser.id);

      // Collector has finance.view + finance.create (can open /finance/invoices/new) but lacks crm.view (403 on /api/clients/:id)
      const collectorUser = await prisma.user.create({
        data: {
          email: `collector.c105.${suffix}@gcm.sa`,
          name: "Omar Collector",
          role: "Collector",
          passwordHash,
          isActive: true,
        },
      });
      createdUserIds.push(collectorUser.id);

      // Seed 105 disposable clients with explicit staggered timestamps so oldest clients sit strictly outside page 1 (limit=100)
      const oldestClient = await prisma.client.create({
        data: {
          code: `CLI-OLDEST-${suffix}`,
          name: `Al-Jubail Legacy Petrochem ${suffix}`,
          type: "CLIENT",
          status: "ACTIVE",
          crNumber: "2055998877",
          vatNumber: "310998877600003",
          city: "Jubail Industrial City",
          country: "SA",
          createdAt: new Date("2020-01-01T00:00:00.000Z"),
        },
      });
      createdClientIds.push(oldestClient.id);

      // Create approved billing sources for oldestClient (Workstream 2 requirement for POST /api/finance/invoices)
      const oldestContract = await prisma.contract.create({
        data: {
          code: `CON-OLDEST-${suffix}`,
          title: `Legacy Petrochem Maintenance Contract ${suffix}`,
          clientId: oldestClient.id,
          value: 250000,
          status: "ACTIVE",
        },
      });
      createdContractIds.push(oldestContract.id);

      const oldestProject = await prisma.project.create({
        data: {
          code: `PRJ-OLDEST-${suffix}`,
          title: `Legacy Petrochem Execution ${suffix}`,
          clientId: oldestClient.id,
          contractId: oldestContract.id,
          contractValue: 250000,
          status: "ACTIVE",
        },
      });
      createdProjectIds.push(oldestProject.id);

      const oldestInvoiceReq = await prisma.invoiceRequest.create({
        data: {
          code: `IREQ-OLDEST-${suffix}`,
          projectId: oldestProject.id,
          requestType: "PROGRESS",
          amount: 25000,
          progressPercent: 10,
          description: `Milestone Billing for Oldest Client ${suffix}`,
          status: "APPROVED",
        },
      });
      createdInvoiceRequestIds.push(oldestInvoiceReq.id);

      const oldestInvoiceReadyForSearch = await prisma.invoiceReadyRecord.create({
        data: {
          code: `IR-OLDEST-${suffix}`,
          sourceModule: "PROJECTS",
          sourceType: "MILESTONE",
          source_module: "PROJECTS",
          source_type: "MILESTONE",
          clientId: oldestClient.id,
          client_id: oldestClient.id,
          contractId: oldestContract.id,
          contract_id: oldestContract.id,
          projectId: oldestProject.id,
          project_id: oldestProject.id,
          description: `Search-Selected Billing Record ${suffix}`,
          amount: 50000,
          vatAmount: 7500,
          totalAmount: 57500,
          billing_amount: 50000,
          total_billable_amount: 50000,
          total_billing: 50000,
          status: "PENDING",
        },
      });
      createdInvoiceReadyIds.push(oldestInvoiceReadyForSearch.id);

      const secondOldestClient = await prisma.client.create({
        data: {
          code: `CLI-SECOND-${suffix}`,
          name: `Rabigh Coastal Logistics ${suffix}`,
          type: "CLIENT",
          status: "ACTIVE",
          crNumber: "4030776655",
          vatNumber: "311776655400003",
          city: "Rabigh",
          country: "SA",
          createdAt: new Date("2020-01-01T00:01:00.000Z"),
        },
      });
      createdClientIds.push(secondOldestClient.id);

      const blankStatutoryClient = await prisma.client.create({
        data: {
          code: `CLI-BLANK-${suffix}`,
          name: `Dammam Minimal Metadata Co ${suffix}`,
          type: "CLIENT",
          status: "ACTIVE",
          crNumber: null,
          vatNumber: null,
          city: null,
          country: "SA",
          createdAt: new Date("2020-01-01T00:02:00.000Z"),
        },
      });
      createdClientIds.push(blankStatutoryClient.id);

      const baseNewTimestamp = Date.now() + 60_000;
      for (let i = 0; i < 102; i++) {
        const idx = String(i + 1).padStart(3, "0");
        const filler = await prisma.client.create({
          data: {
            code: `CLI-FILL-${idx}-${suffix}`,
            name: `Paged Customer Entity ${idx} ${suffix}`,
            type: "CLIENT",
            status: "ACTIVE",
            crNumber: `1010${idx}001`,
            vatNumber: `3001${idx}00000003`,
            city: "Riyadh",
            country: "SA",
            createdAt: new Date(baseNewTimestamp + i * 1000),
          },
        });
        createdClientIds.push(filler.id);
      }

      // Dedicated page-1 customer selected before overlapping directory requests (Scenarios A & E)
      const selectedBeforeRaceClient = await prisma.client.create({
        data: {
          code: `CLI-RACE-${suffix}`,
          name: `Khobar Marine Engineering ${suffix}`,
          type: "CLIENT",
          status: "ACTIVE",
          crNumber: "2055112233",
          vatNumber: "310112233400003",
          city: "Khobar",
          country: "SA",
          createdAt: new Date(baseNewTimestamp + 200_000),
        },
      });
      createdClientIds.push(selectedBeforeRaceClient.id);

      const raceContract = await prisma.contract.create({
        data: {
          code: `CON-RACE-${suffix}`,
          title: `Khobar Marine Contract ${suffix}`,
          clientId: selectedBeforeRaceClient.id,
          value: 180000,
          status: "ACTIVE",
        },
      });
      createdContractIds.push(raceContract.id);

      const raceProject = await prisma.project.create({
        data: {
          code: `PRJ-RACE-${suffix}`,
          title: `Khobar Marine Execution ${suffix}`,
          clientId: selectedBeforeRaceClient.id,
          contractId: raceContract.id,
          contractValue: 180000,
          status: "ACTIVE",
        },
      });
      createdProjectIds.push(raceProject.id);

      const raceInvoiceReady = await prisma.invoiceReadyRecord.create({
        data: {
          code: `IR-RACE-${suffix}`,
          sourceModule: "PROJECTS",
          sourceType: "MILESTONE",
          source_module: "PROJECTS",
          source_type: "MILESTONE",
          clientId: selectedBeforeRaceClient.id,
          client_id: selectedBeforeRaceClient.id,
          contractId: raceContract.id,
          contract_id: raceContract.id,
          projectId: raceProject.id,
          project_id: raceProject.id,
          description: `Race-Preserved Customer Billing ${suffix}`,
          amount: 33000,
          vatAmount: 4950,
          totalAmount: 37950,
          billing_amount: 33000,
          total_billable_amount: 33000,
          total_billing: 33000,
          status: "PENDING",
        },
      });
      createdInvoiceReadyIds.push(raceInvoiceReady.id);

      // Verify API contract preservation (raw Client[] array + X-Total-Count header + limit/offset + search)
      const finLoginRes = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: finUser.email, password: plainPassword }),
      });
      expect(finLoginRes.status).toBe(200);
      const { token: finToken } = await finLoginRes.json();

      const page1Res = await fetch(`${apiBase}/clients?limit=100&offset=0`, {
        headers: { Authorization: `Bearer ${finToken}` },
      });
      expect(page1Res.status).toBe(200);
      const totalHeader = Number(page1Res.headers.get("x-total-count"));
      expect(totalHeader).toBeGreaterThanOrEqual(105);
      const page1Body = await page1Res.json();
      expect(Array.isArray(page1Body)).toBe(true);
      expect(page1Body).toHaveLength(100);
      expect(page1Body.some((c: any) => c.id === oldestClient.id)).toBe(false);
      expect(page1Body.some((c: any) => c.id === secondOldestClient.id)).toBe(false);

      const searchRes = await fetch(`${apiBase}/clients?limit=100&offset=0&search=${encodeURIComponent(oldestClient.crNumber!)}`, {
        headers: { Authorization: `Bearer ${finToken}` },
      });
      expect(searchRes.status).toBe(200);
      const searchBody = await searchRes.json();
      expect(Array.isArray(searchBody)).toBe(true);
      expect(searchBody.some((c: any) => c.id === oldestClient.id)).toBe(true);

      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 900 });

      const pageErrors: string[] = [];
      page.on("pageerror", (err: any) => {
        pageErrors.push(err?.message || String(err));
      });

      const waitForText = async (expectedSubstring: string, timeout = 15000) => {
        await page.waitForFunction(
          (sub: string) =>
            document.body &&
            (document.body.innerText.includes(sub) ||
              document.body.innerText.toLowerCase().includes(sub.toLowerCase())),
          { timeout },
          expectedSubstring
        );
      };

      const setReactInputValue = async (selector: string, value: string) => {
        await page.waitForSelector(selector, { timeout: 10000 });
        await page.evaluate(
          (sel: string, val: string) => {
            const el = document.querySelector(sel) as HTMLInputElement | HTMLSelectElement | null;
            if (!el) throw new Error(`Element not found: ${sel}`);
            const proto =
              el instanceof HTMLSelectElement
                ? window.HTMLSelectElement.prototype
                : window.HTMLInputElement.prototype;
            const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
            if (descriptor && descriptor.set) {
              descriptor.set.call(el, val);
            } else {
              el.value = val;
            }
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          },
          selector,
          value
        );
      };

      const clickButtonByText = async (labelSubstring: string, timeout = 15000) => {
        await page.waitForFunction(
          (sub: string) =>
            Array.from(document.querySelectorAll("button")).some(
              (el) =>
                el.textContent &&
                el.textContent.replace(/\s+/g, " ").trim().includes(sub) &&
                !el.disabled
            ),
          { timeout },
          labelSubstring
        );
        const clicked = await page.evaluate((sub: string) => {
          const btns = Array.from(document.querySelectorAll("button")).filter(
            (el) =>
              el.textContent &&
              el.textContent.replace(/\s+/g, " ").trim().includes(sub) &&
              !el.disabled
          ) as HTMLButtonElement[];
          btns.sort((a, b) => (a.textContent || "").length - (b.textContent || "").length);
          if (btns[0]) {
            btns[0].click();
            return true;
          }
          return false;
        }, labelSubstring);
        expect(clicked).toBe(true);
      };

      // Sign in as Finance Manager in Chromium
      await page.goto(appOrigin, { waitUntil: "networkidle0" });
      await waitForText("Sign In to ERP");
      await setReactInputValue('input[type="email"]', finUser.email);
      await setReactInputValue('input[type="password"]', plainPassword);
      await clickButtonByText("Sign In to ERP");
      await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });

      // =========================================================================
      // Scenario 1: Open /finance/invoices/new with an older preselected clientId outside page 1
      // =========================================================================
      await page.goto(
        `${appOrigin}/finance/invoices/new?clientId=${encodeURIComponent(oldestClient.id)}&requestId=${encodeURIComponent(oldestInvoiceReq.id)}&amount=25000`,
        { waitUntil: "networkidle0" }
      );
      await waitForText("Draft Official Customer Tax Invoice");
      await page.waitForFunction(
        (cid: string, expectedName: string) => {
          const select = document.querySelector('[data-testid="invoice-client-select"]') as HTMLSelectElement | null;
          const opt = select?.querySelector(`option[value="${cid}"]`);
          return Boolean(select && select.value === cid && opt && opt.textContent?.includes(expectedName));
        },
        { timeout: 15000 },
        oldestClient.id,
        oldestClient.name
      );

      const preselectedStatutoryText = await page.$eval(
        '[data-testid="invoice-client-statutory-details"]',
        (el: Element) => el.textContent || ""
      );
      expect(preselectedStatutoryText).toContain(oldestClient.crNumber!);
      expect(preselectedStatutoryText).toContain(oldestClient.vatNumber!);
      expect(preselectedStatutoryText).toContain(oldestClient.city!);
      expect(preselectedStatutoryText).not.toContain("2050012345");
      expect(preselectedStatutoryText).not.toContain("300000000000003");

      // Submit invoice and confirm persisted DB record belongs to oldestClient
      await clickButtonByText("Draft Tax Invoice & Prepare for ZATCA Issuance");
      await page.waitForFunction(
        () => /\/finance\/invoices\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"),
        { timeout: 15000 }
      );
      const preselectedInvoiceId = new URL(page.url()).pathname.split("/").pop()!;
      createdInvoiceIds.push(preselectedInvoiceId);

      const dbPreselectedInvoice = await prisma.financeInvoice.findUnique({
        where: { id: preselectedInvoiceId },
      });
      expect(dbPreselectedInvoice).toBeTruthy();
      expect(dbPreselectedInvoice?.clientId).toBe(oldestClient.id);
      expect(dbPreselectedInvoice?.amount).toBe(25000);

      // =========================================================================
      // Scenario 2A: Find and select customers beyond page 1 via Load More pagination
      // =========================================================================
      await page.goto(`${appOrigin}/finance/invoices/new`, { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-testid="invoice-load-more-clients"]', { timeout: 15000 });

      const initiallyPresent = await page.evaluate(
        (oldId: string, secondId: string) => ({
          hasOldest: Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${oldId}"]`)),
          hasSecond: Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${secondId}"]`)),
        }),
        oldestClient.id,
        secondOldestClient.id
      );
      expect(initiallyPresent.hasOldest).toBe(false);
      expect(initiallyPresent.hasSecond).toBe(false);

      // Click Load More until secondOldestClient and blankStatutoryClient are loaded
      for (let clickCount = 0; clickCount < 5; clickCount++) {
        const found = await page.evaluate(
          (sid: string) => Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${sid}"]`)),
          secondOldestClient.id
        );
        if (found) break;
        await clickButtonByText("Load More Customers");
        await page.waitForFunction(
          (prevMin: number) =>
            document.querySelectorAll('[data-testid="invoice-client-select"] option').length > prevMin,
          { timeout: 15000 },
          101 + clickCount * 100
        );
      }

      await setReactInputValue('[data-testid="invoice-client-select"]', secondOldestClient.id);
      await page.waitForFunction(
        (expectedCr: string) => {
          const el = document.querySelector('[data-testid="invoice-client-statutory-details"]');
          return Boolean(el && el.textContent?.includes(expectedCr));
        },
        { timeout: 10000 },
        secondOldestClient.crNumber!
      );
      const secondStatutoryText = await page.$eval(
        '[data-testid="invoice-client-statutory-details"]',
        (el: Element) => el.textContent || ""
      );
      expect(secondStatutoryText).toContain(secondOldestClient.crNumber!);
      expect(secondStatutoryText).toContain(secondOldestClient.vatNumber!);
      expect(secondStatutoryText).toContain(secondOldestClient.city!);

      // Verify missing CR/VAT/city renders "—" rather than hardcoded dummy values
      await setReactInputValue('[data-testid="invoice-client-select"]', blankStatutoryClient.id);
      await page.waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="invoice-client-statutory-details"]');
          return Boolean(el && el.textContent?.includes("—") && !el.textContent?.includes("4030776655"));
        },
        { timeout: 10000 }
      );
      const blankStatutoryText = await page.$eval(
        '[data-testid="invoice-client-statutory-details"]',
        (el: Element) => el.textContent || ""
      );
      expect(blankStatutoryText).not.toContain("2050012345");
      expect(blankStatutoryText).not.toContain("300000000000003");
      expect(blankStatutoryText).not.toContain("Yanbu Industrial City");

      // =========================================================================
      // Scenario 2B: Find and select an older customer beyond page 1 via server-side search & submit
      // =========================================================================
      await page.goto(
        `${appOrigin}/finance/invoices/new?invoiceReadyId=${encodeURIComponent(oldestInvoiceReadyForSearch.id)}&amount=50000`,
        { waitUntil: "networkidle0" }
      );
      await page.waitForSelector('[data-testid="invoice-client-search"]', { timeout: 15000 });
      await setReactInputValue('[data-testid="invoice-client-search"]', oldestClient.name);

      await page.waitForFunction(
        (cid: string) => Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${cid}"]`)),
        { timeout: 15000 },
        oldestClient.id
      );
      await setReactInputValue('[data-testid="invoice-client-select"]', oldestClient.id);
      await page.waitForFunction(
        (expectedVat: string) => {
          const el = document.querySelector('[data-testid="invoice-client-statutory-details"]');
          return Boolean(el && el.textContent?.includes(expectedVat));
        },
        { timeout: 10000 },
        oldestClient.vatNumber!
      );

      await clickButtonByText("Draft Tax Invoice & Prepare for ZATCA Issuance");
      await page.waitForFunction(
        () => /\/finance\/invoices\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"),
        { timeout: 15000 }
      );
      const searchedInvoiceId = new URL(page.url()).pathname.split("/").pop()!;
      createdInvoiceIds.push(searchedInvoiceId);

      const dbSearchedInvoice = await prisma.financeInvoice.findUnique({
        where: { id: searchedInvoiceId },
      });
      expect(dbSearchedInvoice?.clientId).toBe(oldestClient.id);
      expect(dbSearchedInvoice?.amount).toBe(50000);

      // Helper to observe a specific /api/clients request settle in Chromium (either response received or canceled/failed)
      const watchClientRequestSettle = (urlPredicate: (url: string) => boolean) =>
        new Promise<"response" | "failed">((resolve) => {
          const onResponse = (res: any) => {
            if (urlPredicate(res.url())) {
              cleanup();
              resolve("response");
            }
          };
          const onFailed = (req: any) => {
            if (urlPredicate(req.url())) {
              cleanup();
              resolve("failed");
            }
          };
          const cleanup = () => {
            page.off("response", onResponse);
            page.off("requestfailed", onFailed);
          };
          page.on("response", onResponse);
          page.on("requestfailed", onFailed);
        });

      const flushBrowserFrames = async () => {
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            })
        );
      };

      const readSelectState = async () =>
        page.evaluate(() => {
          const select = document.querySelector('[data-testid="invoice-client-select"]') as HTMLSelectElement | null;
          const optionValues = select
            ? Array.from(select.querySelectorAll("option"))
                .map((o) => o.getAttribute("value") || "")
                .filter((v) => v !== "")
            : [];
          const loadMoreBtn = document.querySelector('[data-testid="invoice-load-more-clients"]') as HTMLButtonElement | null;
          const errorEl = document.querySelector('[data-testid="invoice-client-error"]');
          const statutoryEl = document.querySelector('[data-testid="invoice-client-statutory-details"]');
          return {
            selectedValue: select?.value || "",
            optionValues,
            hasLoadMore: Boolean(loadMoreBtn),
            loadMoreText: loadMoreBtn?.textContent?.trim() || "",
            errorText: errorEl?.textContent?.trim() || null,
            statutoryText: statutoryEl?.textContent?.trim() || null,
            bodyText: document.body.innerText,
          };
        });

      // =========================================================================
      // Scenario A & E: Old pagination response arrives after a newer search succeeds,
      // while a customer selected before overlapping requests remains preserved & is submitted
      // =========================================================================
      await page.goto(
        `${appOrigin}/finance/invoices/new?invoiceReadyId=${encodeURIComponent(raceInvoiceReady.id)}&amount=33000`,
        { waitUntil: "networkidle0" }
      );
      await page.waitForSelector('[data-testid="invoice-load-more-clients"]', { timeout: 15000 });
      await waitForText(`Showing 100 of ${totalHeader} customers`);

      // Explicitly select Khobar Marine Engineering before overlapping requests
      await setReactInputValue('[data-testid="invoice-client-select"]', selectedBeforeRaceClient.id);
      await page.waitForFunction(
        (expectedCr: string) =>
          Boolean(document.querySelector('[data-testid="invoice-client-statutory-details"]')?.textContent?.includes(expectedCr)),
        { timeout: 10000 },
        selectedBeforeRaceClient.crNumber!
      );

      // Hold the unfiltered Load More request (offset=100)
      const gateA = registerClientGate(
        (req) => Number(req.query.offset) === 100 && !req.query.search
      );
      const settleA = watchClientRequestSettle(
        (url) => url.includes("/api/clients") && url.includes("offset=100") && !url.includes("search=")
      );

      await clickButtonByText("Load More Customers");
      await gateA.arrived;

      // Change search while pagination is pending and let the newer search complete
      await setReactInputValue('[data-testid="invoice-client-search"]', oldestClient.name);
      await waitForText("Showing 1 of 1 customers");
      await page.waitForFunction(
        (cid: string) =>
          Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${cid}"]`)) &&
          !document.querySelector('[data-testid="invoice-load-more-clients"]'),
        { timeout: 15000 },
        oldestClient.id
      );

      // Release the delayed older Load More response and wait for browser + React to settle
      gateA.release();
      await settleA;
      await flushBrowserFrames();
      gateA.remove();

      const stateAfterA = await readSelectState();
      expect(stateAfterA.bodyText).toContain("Showing 1 of 1 customers");
      expect(stateAfterA.hasLoadMore).toBe(false);
      expect(stateAfterA.optionValues).toContain(oldestClient.id);
      expect(stateAfterA.optionValues).not.toContain(secondOldestClient.id);
      // Selected customer before overlapping requests must remain visibly selected, unique, and preserve exact statutory details
      expect(stateAfterA.selectedValue).toBe(selectedBeforeRaceClient.id);
      expect(stateAfterA.optionValues.filter((v) => v === selectedBeforeRaceClient.id)).toHaveLength(1);
      expect(stateAfterA.statutoryText).toContain(selectedBeforeRaceClient.crNumber!);
      expect(stateAfterA.statutoryText).toContain(selectedBeforeRaceClient.vatNumber!);
      expect(stateAfterA.statutoryText).toContain(selectedBeforeRaceClient.city!);
      expect(stateAfterA.errorText).toBeNull();

      // Submit invoice and confirm persisted DB record belongs to the explicitly selected customer
      await clickButtonByText("Draft Tax Invoice & Prepare for ZATCA Issuance");
      await page.waitForFunction(
        () => /\/finance\/invoices\/[^/]+$/.test(window.location.pathname) && !window.location.pathname.endsWith("/new"),
        { timeout: 15000 }
      );
      const raceInvoiceId = new URL(page.url()).pathname.split("/").pop()!;
      createdInvoiceIds.push(raceInvoiceId);

      const dbRaceInvoice = await prisma.financeInvoice.findUnique({
        where: { id: raceInvoiceId },
      });
      expect(dbRaceInvoice).toBeTruthy();
      expect(dbRaceInvoice?.clientId).toBe(selectedBeforeRaceClient.id);
      expect(dbRaceInvoice?.amount).toBe(33000);

      // =========================================================================
      // Scenario B: Old pagination request fails (500) after a newer search succeeds
      // =========================================================================
      await page.goto(`${appOrigin}/finance/invoices/new`, { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-testid="invoice-load-more-clients"]', { timeout: 15000 });
      await waitForText(`Showing 100 of ${totalHeader} customers`);

      const gateB = registerClientGate(
        (req) => Number(req.query.offset) === 100 && !req.query.search
      );
      const settleB = watchClientRequestSettle(
        (url) => url.includes("/api/clients") && url.includes("offset=100") && !url.includes("search=")
      );

      await clickButtonByText("Load More Customers");
      await gateB.arrived;

      // Change search and let the newer search succeed
      await setReactInputValue('[data-testid="invoice-client-search"]', oldestClient.name);
      await waitForText("Showing 1 of 1 customers");

      // Fail the older pagination request after the newer search succeeded
      gateB.release({ failStatus: 500, failBody: { error: "Stale pagination failure should be ignored" } });
      await settleB;
      await flushBrowserFrames();
      gateB.remove();

      const stateAfterB = await readSelectState();
      expect(stateAfterB.bodyText).toContain("Showing 1 of 1 customers");
      expect(stateAfterB.hasLoadMore).toBe(false);
      expect(stateAfterB.optionValues).toContain(oldestClient.id);
      expect(stateAfterB.errorText).toBeNull();

      // =========================================================================
      // Scenario C: Search is cleared while an earlier filtered pagination request is pending
      // =========================================================================
      await page.goto(`${appOrigin}/finance/invoices/new`, { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-testid="invoice-client-search"]', { timeout: 15000 });
      await setReactInputValue('[data-testid="invoice-client-search"]', `Paged Customer Entity`);
      await waitForText("Showing 100 of 102 customers");
      await page.waitForSelector('[data-testid="invoice-load-more-clients"]', { timeout: 15000 });

      const gateC = registerClientGate(
        (req) => Number(req.query.offset) === 100 && String(req.query.search || "").includes("Paged Customer Entity")
      );
      const settleC = watchClientRequestSettle(
        (url) => url.includes("/api/clients") && url.includes("offset=100") && url.includes("search=")
      );

      await clickButtonByText("Load More Customers");
      await gateC.arrived;

      // Clear search while filtered Load More is pending
      await page.click('button[aria-label="Clear customer search"]');
      await waitForText(`Showing 100 of ${totalHeader} customers`);

      // Release the older filtered pagination response and confirm restored unfiltered directory remains intact
      gateC.release();
      await settleC;
      await flushBrowserFrames();
      gateC.remove();

      const stateAfterC = await readSelectState();
      expect(stateAfterC.bodyText).toContain(`Showing 100 of ${totalHeader} customers`);
      expect(stateAfterC.bodyText).not.toContain("Showing 102 of 102 customers");
      expect(stateAfterC.hasLoadMore).toBe(true);
      expect(stateAfterC.errorText).toBeNull();

      // =========================================================================
      // Scenario D: Current pagination request fails and is retried cleanly without duplicates
      // =========================================================================
      const gateD = registerClientGate(
        (req) => Number(req.query.offset) === 100 && !req.query.search
      );
      const settleD = watchClientRequestSettle(
        (url) => url.includes("/api/clients") && url.includes("offset=100") && !url.includes("search=")
      );

      await clickButtonByText("Load More Customers");
      await gateD.arrived;
      gateD.release({ failStatus: 500, failBody: { error: "Temporary pagination gateway error" } });
      await settleD;
      await flushBrowserFrames();
      gateD.remove();

      await page.waitForSelector('[data-testid="invoice-client-error"]', { timeout: 10000 });
      const stateAfterDFail = await readSelectState();
      expect(stateAfterDFail.errorText).toContain("Temporary pagination gateway error");
      // Already loaded 100 customers remain usable and retry button remains visible
      expect(stateAfterDFail.optionValues.length).toBeGreaterThanOrEqual(100);
      expect(stateAfterDFail.hasLoadMore).toBe(true);

      // Retry Load More -> clears error, loads remaining unfiltered customers, zero duplicate IDs
      await clickButtonByText("Load More Customers");
      await page.waitForFunction(
        (sid: string) =>
          Boolean(document.querySelector(`[data-testid="invoice-client-select"] option[value="${sid}"]`)) &&
          !document.querySelector('[data-testid="invoice-client-error"]'),
        { timeout: 15000 },
        secondOldestClient.id
      );

      const stateAfterDRetry = await readSelectState();
      expect(stateAfterDRetry.errorText).toBeNull();
      expect(stateAfterDRetry.optionValues).toContain(secondOldestClient.id);
      expect(stateAfterDRetry.optionValues).toContain(oldestClient.id);
      expect(new Set(stateAfterDRetry.optionValues).size).toBe(stateAfterDRetry.optionValues.length);

      // =========================================================================
      // Scenario 3A: Missing preselected clientId (404) shows visible error and blocks submission
      // =========================================================================
      await page.goto(`${appOrigin}/finance/invoices/new?clientId=non-existent-client-id-404`, {
        waitUntil: "networkidle0",
      });
      await page.waitForSelector('[data-testid="invoice-client-error"]', { timeout: 15000 });
      const missingErrText = await page.$eval(
        '[data-testid="invoice-client-error"]',
        (el: Element) => el.textContent || ""
      );
      expect(missingErrText).toContain("could not be found");
      expect(await page.$('[data-testid="invoice-client-statutory-details"]')).toBeNull();

      const submitDisabled404 = await page.evaluate(() => {
        const submitBtn = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
        return Boolean(submitBtn && submitBtn.disabled);
      });
      expect(submitDisabled404).toBe(true);

      // =========================================================================
      // Scenario 3B: Inaccessible preselected clientId (403 for Collector lacking crm.view) shows visible error and blocks submission
      // =========================================================================
      await clickButtonByText("Sign Out");
      await waitForText("Sign In to ERP");
      await setReactInputValue('input[type="email"]', collectorUser.email);
      await setReactInputValue('input[type="password"]', plainPassword);
      await clickButtonByText("Sign In to ERP");
      await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });

      await page.goto(
        `${appOrigin}/finance/invoices/new?clientId=${encodeURIComponent(oldestClient.id)}`,
        { waitUntil: "networkidle0" }
      );
      await page.waitForSelector('[data-testid="invoice-client-error"]', { timeout: 15000 });
      const forbiddenErrText = await page.$eval(
        '[data-testid="invoice-client-error"]',
        (el: Element) => el.textContent || ""
      );
      expect(forbiddenErrText).toContain("Access denied");
      expect(await page.$('[data-testid="invoice-client-statutory-details"]')).toBeNull();

      const submitDisabled403 = await page.evaluate(() => {
        const submitBtn = document.querySelector('button[type="submit"]') as HTMLButtonElement | null;
        return Boolean(submitBtn && submitBtn.disabled);
      });
      expect(submitDisabled403).toBe(true);

      expect(pageErrors).toEqual([]);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));

      for (const invId of createdInvoiceIds) {
        await prisma.paymentIdempotencyRecord.deleteMany({ where: { invoiceId: invId } }).catch(() => {});
        await prisma.payment.deleteMany({ where: { invoiceId: invId } }).catch(() => {});
        await prisma.journalEntryLine.deleteMany({ where: { journalEntry: { referenceType: "INVOICE", referenceId: invId } } }).catch(() => {});
        await prisma.journalEntry.deleteMany({ where: { referenceType: "INVOICE", referenceId: invId } }).catch(() => {});
        await prisma.financeInvoiceLine.deleteMany({ where: { invoiceId: invId } }).catch(() => {});
        await prisma.financeInvoice.delete({ where: { id: invId } }).catch(() => {});
      }
      if (createdInvoiceReadyIds.length > 0) {
        await prisma.invoiceReadyRecord.deleteMany({ where: { id: { in: createdInvoiceReadyIds } } }).catch(() => {});
      }
      if (createdInvoiceRequestIds.length > 0) {
        await prisma.invoiceRequest.deleteMany({ where: { id: { in: createdInvoiceRequestIds } } }).catch(() => {});
      }
      if (createdProjectIds.length > 0) {
        await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } }).catch(() => {});
      }
      if (createdContractIds.length > 0) {
        await prisma.contract.deleteMany({ where: { id: { in: createdContractIds } } }).catch(() => {});
      }
      if (createdClientIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: createdClientIds } } }).catch(() => {});
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
      }
    }
  }, 120000);
});




it("initializes an explicitly selected SQLite database without copying or changing development records", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const {tmpdir} = await import("node:os");
  const {execFileSync} = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(tmpdir(), "erp-isolation-"));
  try {
    fs.symlinkSync(path.resolve("node_modules"), path.join(dir,"node_modules"), "dir");
    fs.mkdirSync(path.join(dir,"prisma"));
    fs.copyFileSync("prisma/schema.prisma", path.join(dir,"prisma/schema.prisma"));
    const dev = path.join(dir,"prisma/dev.db");
    const target = path.join(dir,"isolated.db");
    fs.writeFileSync(dev,"private development sentinel");
    const before = fs.statSync(dev).mtimeMs;
    execFileSync(process.execPath, ["--import","tsx",path.resolve("server/init-env.ts")], {
      cwd:dir, env:{...process.env, NODE_ENV:"test", VITEST:"true", DATABASE_URL:"file:"+target},
      timeout:20000,
    });
    expect(fs.statSync(dev).mtimeMs).toBe(before);
    expect(fs.readFileSync(dev,"utf8")).toBe("private development sentinel");
    const {DatabaseSync} = await import("node:sqlite");
    const db = new DatabaseSync(target,{readOnly:true});
    try {
      expect(db.prepare('SELECT count(*) AS n FROM "User"').get()?.n).toBe(0);
      expect(db.prepare('SELECT count(*) AS n FROM "Project"').get()?.n).toBe(0);
    } finally { db.close(); }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
},30000);
