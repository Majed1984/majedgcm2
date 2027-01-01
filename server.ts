import {apiBoundary} from "./server/lib/api-boundary";
import { createHttpRuntime, authorizeOperationsMetrics } from "./server/lib/http-runtime";
import { getPreviewDbRecoveryState, resolvePreviewModePolicy } from "./server/init-env";
import { resolveServerListenConfig, ServerCliConfigError } from "./server/lib/server-cli";
import "dotenv/config";
import "express-async-errors";
import express from "express";
import { documentJson } from "./server/lib/document-json";
import path from "path";
import fs from "fs";
import { spawn, ChildProcess } from "child_process";
import rateLimit from "express-rate-limit";
import { prisma, notificationsRouter, authenticateToken, startConsumedTokenCleanupScheduler, stopConsumedTokenCleanupScheduler } from "./server/utils";
import { initializeDatabasePragmas, resolveTrustProxyHops } from "./server/db";
import { rateLimitClientKey } from "./server/lib/trust-proxy";
import rbacRouter from "./server/routes/rbac";
import invoice_readyRouter from "./server/routes/invoice_ready";
import documentsRouter from "./server/routes/documents";
import authRouter, { ensureDefaultUsers } from "./server/routes/auth";
import coreRouter from "./server/routes/core";
import clientsRouter from "./server/routes/clients";
import rfqsRouter from "./server/routes/rfqs";
import proposalsRouter from "./server/routes/proposals";
import contractsRouter from "./server/routes/contracts";
import projectsRouter from "./server/routes/projects";
import milestonesRouter from "./server/routes/milestones";
import stagesRouter from "./server/routes/stages";
import invoice_requestsRouter from "./server/routes/invoice_requests";
import financeRouter from "./server/routes/finance";
import dashboardRouter from "./server/routes/dashboard";
import geminiRouter from "./server/routes/gemini";
import reportsRouter from "./server/routes/reports";
import adminRouter from "./server/routes/admin";
import auditRouter from "./server/routes/audit";
import manpowerRouter from "./server/routes/manpower";
import fleetRouter from "./server/routes/fleet";
import procurementRouter from "./server/routes/procurement";
import payrollRouter from "./server/routes/payroll";
import materialsRouter from "./server/routes/materials";
import transactionsRouter from "./server/routes/transactions";
import salesRouter from "./server/routes/sales";
import inventoryRouter from "./server/routes/inventory";
import hrPortalRouter from "./server/routes/hr-portal";
import treasuryRouter from "./server/routes/treasury";
import cronRouter from "./server/routes/cron";
import apiRouter from "./server/routes/api/index";
import { AccountingAutomationService } from "./server/services/accounting-automation.service";

import crypto from "crypto";

let isServerInitialized = false;
let startupInitError: string | null = null;

interface HistoricalMigrationChecksumCompatibility {
  migrationName: string;
  historicalRecordedChecksum: string;
  approvedCurrentFileChecksum: string;
  requiredForwardMigrations: string[];
}

// Explicit compatibility tuples for databases upgraded from authentic historical revisions:
// 1. Both the database's recorded checksum AND the current on-disk migration.sql checksum must match the approved pair.
// 2. All prerequisite forward-fix migrations must be applied in _prisma_migrations before the upgraded database is treated as ready.
// Note: Test-only simulated history values remain strictly inside test fixtures and are never allowlisted in production code.
export const APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY: readonly HistoricalMigrationChecksumCompatibility[] = [
  {
    migrationName: "20261110000000_schema_parity_and_accounting_reconciliation",
    historicalRecordedChecksum: "f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637",
    approvedCurrentFileChecksum: "b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80",
    requiredForwardMigrations: [
      "20261111000000_safe_journal_discrepancy_forward_fix",
      "20261112000000_consumed_download_token_forward_fix",
      "20261113000000_enforce_consumed_download_token_uniqueness",
    ],
  },
];

function inspectMigrationInventory(): {
  valid: boolean;
  migrations: string[];
  checksums: Record<string, string>;
  error?: string;
} {
  const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
  try {
    if (!fs.existsSync(migrationsRoot)) {
      return {
        valid: false,
        migrations: [],
        checksums: {},
        error: "Migration inventory missing: prisma/migrations directory not found",
      };
    }
    const rootStat = fs.statSync(migrationsRoot);
    if (!rootStat.isDirectory()) {
      return {
        valid: false,
        migrations: [],
        checksums: {},
        error: "Migration inventory invalid: prisma/migrations is not a directory",
      };
    }

    const entries = fs.readdirSync(migrationsRoot, { withFileTypes: true });
    const dirEntries = entries
      .filter((d) => d.isDirectory() || d.isSymbolicLink())
      .map((d) => d.name)
      .sort();

    if (dirEntries.length === 0) {
      return {
        valid: false,
        migrations: [],
        checksums: {},
        error: "Migration inventory empty: no migration directories found in prisma/migrations",
      };
    }

    const checksums: Record<string, string> = {};

    for (const dirName of dirEntries) {
      const dirPath = path.join(migrationsRoot, dirName);
      const dirStat = fs.statSync(dirPath);
      if (!dirStat.isDirectory()) {
        return {
          valid: false,
          migrations: [],
          checksums: {},
          error: `Migration inventory invalid: ${dirName} is not a directory`,
        };
      }
      const sqlPath = path.join(dirPath, "migration.sql");
      if (!fs.existsSync(sqlPath)) {
        return {
          valid: false,
          migrations: [],
          checksums: {},
          error: `Migration inventory incomplete: missing migration.sql in ${dirName}`,
        };
      }
      const sqlStat = fs.statSync(sqlPath);
      if (!sqlStat.isFile()) {
        return {
          valid: false,
          migrations: [],
          checksums: {},
          error: `Migration inventory invalid: migration.sql in ${dirName} is not a regular file`,
        };
      }
      const rawBytes = fs.readFileSync(sqlPath);
      const sqlContent = rawBytes.toString("utf-8");
      if (rawBytes.length === 0 || sqlContent.trim().length === 0) {
        return {
          valid: false,
          migrations: [],
          checksums: {},
          error: `Migration inventory invalid: migration.sql in ${dirName} is empty or whitespace-only`,
        };
      }
      checksums[dirName] = crypto.createHash("sha256").update(rawBytes).digest("hex");
    }

    return {
      valid: true,
      migrations: dirEntries,
      checksums,
    };
  } catch (err: any) {
    return {
      valid: false,
      migrations: [],
      checksums: {},
      error: "Migration inventory unreadable",
    };
  }
}

async function checkPendingPostgresMigrations(): Promise<{
  migrationsPending: boolean;
  inventoryValid: boolean;
  pendingMigrations: string[];
  error?: string;
}> {
  const dbUrl = (process.env.DATABASE_URL || "").trim();
  const isPostgres = dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://");
  if (!isPostgres) {
    return { migrationsPending: false, inventoryValid: true, pendingMigrations: [] };
  }

  const inventory = inspectMigrationInventory();
  if (!inventory.valid) {
    return {
      migrationsPending: true,
      inventoryValid: false,
      pendingMigrations: [],
      error: inventory.error || "Migration inventory missing, empty, or unreadable",
    };
  }

  const expected = inventory.migrations;

  try {
    const tableCheck = (await prisma.$queryRawUnsafe(
      `SELECT EXISTS (
         SELECT 1
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = current_schema()
           AND c.relname = '_prisma_migrations'
       ) AS "exists";`
    )) as Array<{ exists: boolean }>;

    if (!tableCheck?.[0]?.exists) {
      return {
        migrationsPending: true,
        inventoryValid: true,
        pendingMigrations: expected,
        error: `Pending database migrations (${expected.length} unapplied; _prisma_migrations table not found)`,
      };
    }

    const rows = (await prisma.$queryRawUnsafe(
      `SELECT "migration_name", "checksum", "finished_at", "rolled_back_at" FROM "_prisma_migrations";`
    )) as Array<{
      migration_name: string;
      checksum: string | null;
      finished_at: Date | string | null;
      rolled_back_at: Date | string | null;
    }>;

    const appliedSet = new Set<string>();
    const appliedChecksums = new Map<string, string>();
    const incompleteList: string[] = [];

    for (const r of rows) {
      if (r.finished_at && !r.rolled_back_at) {
        appliedSet.add(r.migration_name);
        appliedChecksums.set(r.migration_name, r.checksum || "");
      } else if (!r.finished_at && !r.rolled_back_at) {
        incompleteList.push(r.migration_name);
      }
    }

    const expectedSet = new Set(expected);
    const missingFromDisk = Array.from(appliedSet).filter((name) => !expectedSet.has(name));
    if (missingFromDisk.length > 0) {
      return {
        migrationsPending: true,
        inventoryValid: false,
        pendingMigrations: missingFromDisk,
        error: `Migration inventory incomplete: applied database migrations missing from prisma/migrations (${missingFromDisk.join(", ")})`,
      };
    }

    const checksumMismatches: string[] = [];
    const missingForwardPrerequisites: string[] = [];

    for (const [migName, recordedChecksum] of appliedChecksums.entries()) {
      const diskChecksum = inventory.checksums[migName];
      if (!recordedChecksum) {
        checksumMismatches.push(migName);
        continue;
      }
      if (recordedChecksum === diskChecksum) {
        continue;
      }

      const compatRule = APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY.find(
        (rule) =>
          rule.migrationName === migName &&
          rule.historicalRecordedChecksum === recordedChecksum &&
          rule.approvedCurrentFileChecksum === diskChecksum
      );

      if (!compatRule) {
        checksumMismatches.push(migName);
        continue;
      }

      for (const reqForward of compatRule.requiredForwardMigrations) {
        const reqDiskChecksum = inventory.checksums[reqForward];
        const reqRecordedChecksum = appliedChecksums.get(reqForward);
        if (!appliedSet.has(reqForward) || !reqDiskChecksum || reqRecordedChecksum !== reqDiskChecksum) {
          missingForwardPrerequisites.push(reqForward);
        }
      }
    }

    if (checksumMismatches.length > 0) {
      return {
        migrationsPending: true,
        inventoryValid: false,
        pendingMigrations: checksumMismatches,
        error: `Migration inventory checksum mismatch against _prisma_migrations (${checksumMismatches.join(", ")})`,
      };
    }

    const unapplied = expected.filter((name) => !appliedSet.has(name));
    const pending = Array.from(new Set([...incompleteList, ...unapplied, ...missingForwardPrerequisites]));

    if (pending.length > 0) {
      return {
        migrationsPending: true,
        inventoryValid: true,
        pendingMigrations: pending,
        error: `Database migrations pending or incomplete: ${pending.join(", ")}`,
      };
    }

    return { migrationsPending: false, inventoryValid: true, pendingMigrations: [] };
  } catch (err: any) {
    return {
      migrationsPending: true,
      inventoryValid: true,
      pendingMigrations: expected,
      error: "Failed to verify migration status",
    };
  }
}

let demoSeedDispatched = false;
let activeDemoSeedChild: ChildProcess | null = null;

async function triggerDemoSeedIfEmpty(): Promise<void> {
  if (demoSeedDispatched || process.env.VITEST || process.env.AUTO_SEED === "false") {
    return;
  }
  const previewPolicy = resolvePreviewModePolicy(process.env);
  const isDev = process.env.NODE_ENV !== "production";
  const isAiStudioHostedPreview = previewPolicy.active && previewPolicy.mode === "hosted-preview";
  if (!isDev && !isAiStudioHostedPreview) {
    return;
  }

  try {
    const [clientCount, projectCount] = await Promise.all([
      prisma.client.count(),
      prisma.project.count().catch(() => 0),
    ]);
    const needsSeed = clientCount === 0 && projectCount === 0;
    if (!needsSeed) {
      return;
    }

    demoSeedDispatched = true;
    const bundledSeedPath = path.join(process.cwd(), "dist", "seed.cjs");
    const tsSeedPath = path.join(process.cwd(), "prisma", "seed.ts");
    const tsxBin = path.join(process.cwd(), "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

    let cmd: string | null = null;
    let args: string[] = [];
    if (fs.existsSync(bundledSeedPath)) {
      cmd = process.execPath;
      args = [bundledSeedPath];
    } else if (fs.existsSync(tsxBin) && fs.existsSync(tsSeedPath)) {
      cmd = tsxBin;
      args = [tsSeedPath];
    } else if (fs.existsSync(tsSeedPath)) {
      cmd = "npx";
      args = ["tsx", tsSeedPath];
    }

    if (!cmd) {
      console.warn("[AUTO-SEED] No runnable seed entrypoint found (dist/seed.cjs or prisma/seed.ts).");
      return;
    }

    console.log(`[AUTO-SEED] Unseeded database detected (${isAiStudioHostedPreview ? "AI Studio Hosted Preview" : "Development"}, clients=${clientCount}, projects=${projectCount}). Seeding all ERP modules...`);
    const child = spawn(cmd, args, {
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeDemoSeedChild = child;
    child.stdout?.on("data", (d) => process.stdout.write(`[AUTO-SEED] ${d}`));
    child.stderr?.on("data", (d) => process.stderr.write(`[AUTO-SEED ERR] ${d}`));

    const completion = new Promise<void>((resolve) => {
      child.on("exit", (code) => {
        activeDemoSeedChild = null;
        if (code === 0) {
          console.log("[AUTO-SEED] All ERP modules seeded successfully.");
        } else if (code !== null) {
          console.warn(`[AUTO-SEED] Demo seed exited with code ${code}.`);
        }
        resolve();
      });
      child.on("error", (err) => {
        activeDemoSeedChild = null;
        console.warn("[AUTO-SEED] Failed to spawn seed process:", err?.message || err);
        resolve();
      });
    });

    // Keep demo seeding non-blocking in both local dev and hosted preview so
    // app.listen(PORT) and /health bind immediately without hitting startup timeouts.
    void completion;
  } catch (err: any) {
    console.warn("[AUTO-SEED] Auto-seed check skipped:", err?.message || err);
  }
}

async function initializeServerServices(): Promise<void> {
  await initializeDatabasePragmas();
  await AccountingAutomationService.ensureChartOfAccounts();
  if (process.env.NODE_ENV !== "production") {
    await ensureDefaultUsers();
  }
  startConsumedTokenCleanupScheduler();
  isServerInitialized = true;
  startupInitError = null;
  void triggerDemoSeedIfEmpty();
}

export async function checkReadiness(): Promise<{
  ready: boolean;
  dbConnected: boolean;
  initialized: boolean;
  migrationsPending?: boolean;
  inventoryValid?: boolean;
  pendingMigrations?: string[];
  error?: string;
}> {
  const previewRecovery = getPreviewDbRecoveryState();
  if (previewRecovery.failed) {
    return {
      ready: false,
      dbConnected: false,
      initialized: false,
      migrationsPending: false,
      inventoryValid: false,
      pendingMigrations: [],
      error: `${previewRecovery.message || "Preview SQLite recovery failed."} ${previewRecovery.actionableRecovery || ""}`.trim(),
    };
  }

  try {
    await prisma.$queryRawUnsafe("SELECT 1");

    if (process.env.NODE_ENV==="production" && process.env.MFA_REQUIRED_ROLES !== undefined && !resolvePreviewModePolicy(process.env).active) {
      const {computeDefaultMfaRequiredRoles,getMfaRequiredRoles}=await import("./server/services/mfa");
      const configured=getMfaRequiredRoles();
      if (computeDefaultMfaRequiredRoles().some(r=>!configured.includes(r))) throw new Error("Incomplete production MFA role coverage");
    }
    const migStatus = await checkPendingPostgresMigrations();
    if (!migStatus.inventoryValid || migStatus.migrationsPending) {
      return {
        ready: false,
        dbConnected: true,
        initialized: isServerInitialized,
        migrationsPending: migStatus.migrationsPending,
        inventoryValid: migStatus.inventoryValid,
        pendingMigrations: migStatus.pendingMigrations,
        error: migStatus.error,
      };
    }

    if (!isServerInitialized) {
      try {
        await initializeServerServices();
      } catch (initErr: any) {
        startupInitError = "Database initialization failed";
        return {
          ready: false,
          dbConnected: true,
          initialized: false,
          migrationsPending: false,
          inventoryValid: true,
          pendingMigrations: [],
          error: startupInitError,
        };
      }
    }

    return {
      ready: true,
      dbConnected: true,
      initialized: isServerInitialized,
      migrationsPending: false,
      inventoryValid: true,
      pendingMigrations: [],
    };
  } catch (err: any) {
    return {
      ready: false,
      dbConnected: false,
      initialized: isServerInitialized,
      migrationsPending: false,
      error: "Database connectivity check failed",
    };
  }
}

async function startServer() {
  if (process.argv.includes("--verify-only")) {
    console.log("================================================================================");
    console.log("🔍 GCM SMART ERP3 — STANDALONE VERIFICATION RUNNER (--verify-only)");
    console.log("================================================================================");
    const previewRecovery = getPreviewDbRecoveryState();
    if (previewRecovery.failed) {
      console.error(
        `[PREVIEW DB QUARANTINE] Verification aborted because the preview SQLite database failed safety inspection (${previewRecovery.reason}).`
      );
      if (previewRecovery.message) {
        console.error(previewRecovery.message);
      }
      if (previewRecovery.actionableRecovery) {
        console.error(previewRecovery.actionableRecovery);
      }
      process.exit(1);
    }
    try {
      const users = await prisma.user.count();
      const clients = await prisma.client.count();
      const projects = await prisma.project.count();
      const contracts = await prisma.contract.count();
      const invoices = await prisma.financeInvoice.count();
      const pos = await prisma.purchaseOrder.count();
      const materials = await prisma.material.count();
      console.log(`Database Inventory Counts:`);
      console.log(`  • Users: ${users}`);
      console.log(`  • Clients: ${clients}`);
      console.log(`  • Projects: ${projects}`);
      console.log(`  • Contracts: ${contracts}`);
      console.log(`  • Invoices: ${invoices}`);
      console.log(`  • Purchase Orders: ${pos}`);
      console.log(`  • Materials: ${materials}`);
      console.log("--------------------------------------------------------------------------------");
      console.log("Database inventory verified.");
      console.log("================================================================================");
      process.exit(0);
    } catch (err: any) {
      console.error("Verification error:", err);
      process.exit(1);
    }
  }

  let listenConfig;
  let trustProxyHops: number;
  try {
    listenConfig = resolveServerListenConfig(process.argv, process.env);
    trustProxyHops = resolveTrustProxyHops(process.env);
  } catch (err: any) {
    if (err instanceof ServerCliConfigError) {
      console.error(`[SERVER CONFIG ERROR] (${err.code}) ${err.message}`);
    } else {
      console.error("[SERVER CONFIG ERROR]", err?.message || err);
    }
    process.exit(1);
  }
  const PORT = listenConfig.port;
  const HOST = listenConfig.host;

  const app = express();
  app.use((_req, res, next) => {
    res.setHeader("X-Request-Id", crypto.randomUUID());
    next();
  });
  app.set("trust proxy", trustProxyHops);
  app.disable("x-powered-by");
  const httpRuntime = createHttpRuntime({preview:resolvePreviewModePolicy(process.env).active});
  app.use(httpRuntime.middleware);

  const parseJson = express.json();
  app.use((req, res, next) => /^\/api\/documents(?:\/|$)/i.test(req.path) ? next() : parseJson(req, res, next));
  
  // High-capacity general API rate limiter (300 requests / minute)
  const apiLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitClientKey,
    skip: (req) => req.path === "/health/ready",
    message: {
      error: "API rate limit exceeded. Please throttle requests.",
      code: "API_RATE_LIMITED"
    }
  });
  app.use("/api", apiLimiter);

  // Liveness endpoint (process is running)
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "alive", timestamp: new Date().toISOString() });
  });

  // Readiness endpoints (verifies live DB connectivity, migration inventory & status, and required initialization)
  const readinessHandler = async (_req: express.Request, res: express.Response) => {
    const status = await checkReadiness();
    if (!status.ready) {
      return res.status(503).json({
        status: "unhealthy",
        dbConnected: status.dbConnected,
        initialized: status.initialized,
        migrationsPending: Boolean(status.migrationsPending),
        ...(status.inventoryValid !== undefined ? { inventoryValid: status.inventoryValid } : {}),
        ...(status.pendingMigrations && status.pendingMigrations.length > 0
          ? { pendingMigrations: status.pendingMigrations }
          : {}),
        error: status.error,
        timestamp: new Date().toISOString()
      });
    }
    return res.status(200).json({
      status: "ready",
      dbConnected: true,
      initialized: status.initialized,
      migrationsPending: false,
      inventoryValid: true,
      timestamp: new Date().toISOString()
    });
  };

  app.get("/ready", readinessHandler);
  app.get("/api/health/ready", readinessHandler);

  // Failed-preview quarantine: block all database-backed /api/* routes before auth or routers run
  // so corrupt or incompatible preview SQLite files are never opened or touched by Prisma.
  app.use("/api", (req, res, next) => {
    const fullPath = `${req.baseUrl}${req.path}`;
    if (fullPath === "/api/health/ready") {
      return next();
    }
    const previewRecovery = getPreviewDbRecoveryState();
    if (previewRecovery.failed) {
      return res.status(503).json({
        error: "Preview database quarantined",
        code: "PREVIEW_DB_QUARANTINED",
        reason: previewRecovery.reason,
        message:
          previewRecovery.message ||
          "Preview SQLite database failed safety inspection and has been quarantined to protect existing evidence.",
        actionableRecovery: previewRecovery.actionableRecovery,
        timestamp: new Date().toISOString(),
      });
    }
    return next();
  });

  app.use("/api", apiBoundary);
  app.use((req, res, next) => {
    const normalizedPath = req.path.toLowerCase();
    if (
      !(normalizedPath === "/api" || normalizedPath.startsWith("/api/")) ||
      normalizedPath === "/api/auth" ||
      normalizedPath.startsWith("/api/auth/") ||
      normalizedPath === "/api/operations/metrics" ||
      normalizedPath === "/api/cron" ||
      normalizedPath.startsWith("/api/cron/") ||
      normalizedPath === "/health" ||
      normalizedPath === "/ready" ||
      normalizedPath === "/api/health/ready"
    ) {
      return next();
    }
    authenticateToken(req, res, next);
  });
  app.get("/api/operations/metrics", authorizeOperationsMetrics(authenticateToken), httpRuntime.metrics);
  app.use("/api/cron", cronRouter);
  app.use("/api/rbac", rbacRouter);
  app.use("/api/invoice-ready", invoice_readyRouter);
  app.use("/api/documents", documentJson, documentsRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api", coreRouter);
  app.use("/api", apiRouter);
  app.use("/api/clients", clientsRouter);
  app.use("/api/rfqs", rfqsRouter);
  app.use("/api/proposals", proposalsRouter);
  app.use("/api/contracts", contractsRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/milestones", milestonesRouter);
  app.use("/api/stages", stagesRouter);
  app.use("/api/invoice-requests", invoice_requestsRouter);
  app.use("/api/finance", financeRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/gemini", geminiRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/audit", auditRouter);
  app.use("/api/manpower", manpowerRouter);
  app.use("/api/fleet", fleetRouter);
  app.use("/api/procurement", procurementRouter);
  app.use("/api/payroll", payrollRouter);
  app.use("/api/materials", materialsRouter);
  app.use("/api/transactions", transactionsRouter);
  app.use("/api/sales", salesRouter);
  app.use("/api/inventory", inventoryRouter);
  app.use("/api/hr", hrPortalRouter);
  app.use("/api/treasury", treasuryRouter);

  // 404 handler for unmatched /api routes to prevent Vite SPA fallback HTML
  app.all("/api/*", (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.path}`,
      code: "API_ROUTE_NOT_FOUND"
    });
  });

  app.use(httpRuntime.errorHandler);

  const distPath = path.join(process.cwd(), "dist");
  const publicDistPath = path.join(distPath, "public");
  const hasPublicDist = fs.existsSync(path.join(publicDistPath, "index.html"));
  const staticRoot = hasPublicDist ? publicDistPath : distPath;
  const isCompiledBundle = Boolean(process.argv[1] && process.argv[1].endsWith("server.cjs"));
  const isAiStudioPreviewContainer = /^ais-(?:dev|pre)-/i.test(process.env.K_SERVICE || "");
  const isStaticPreviewMode =
    (process.env.DISABLE_HMR === "true" || isAiStudioPreviewContainer) &&
    fs.existsSync(path.join(staticRoot, "index.html"));
  const shouldServeStaticDist =
    process.env.NODE_ENV === "production" ||
    isStaticPreviewMode ||
    (isCompiledBundle && fs.existsSync(path.join(staticRoot, "index.html")));

  let viteServer: { close: () => Promise<void> } | null = null;
  if (!shouldServeStaticDist) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
      },
      appType: "spa",
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    // Defense-in-depth: never expose compiled server bundles, source maps, or seed scripts over HTTP
    app.use((req, res, next) => {
      if (/\.(?:cjs|map)$/i.test(req.path) || /^\/(?:server|seed)\.cjs/i.test(req.path)) {
        return res.status(404).end();
      }
      return next();
    });
    app.use(
      "/assets",
      express.static(path.join(staticRoot, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(staticRoot, {
        index: false,
        maxAge: "1h",
      })
    );
    app.get("*", (req, res) => {
      if (
        /^\/(?:src|assets|@vite|@fs|@id)\//i.test(req.path) ||
        /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|wasm|woff2?|ttf|eot|png|jpe?g|gif|webp|ico|json)$/i.test(req.path)
      ) {
        return res.status(404).end();
      }
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(path.join(staticRoot, "index.html"));
    });
  }

  // Verify database connectivity, migration completeness & chart of accounts (NO automatic demo seeding or schema push in production)
  const initialReadiness = await checkReadiness();
  if (!initialReadiness.ready) {
    startupInitError = initialReadiness.error || "Database initialization or migrations pending";
    console.warn("[DB Startup] Server starting in not-ready state (/ready will return 503 until DB is available and all migrations are applied):", startupInitError);
  }

  const server = app.listen(Number(PORT), HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[SERVER PORT CONFLICT] Port ${PORT} on host ${HOST} is already in use. Please terminate the conflicting process or choose an alternate port.`);
      process.exit(1);
    }
    console.error("[SERVER FATAL ERROR]", err);
    process.exit(1);
  });

  // Graceful termination handling for containerized lifecycle (SIGTERM, SIGINT)
  let isShuttingDown = false;
  const gracefulShutdown = async (signal: string, exitCode = 0) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[SHUTDOWN] Received ${signal}. Initiating graceful termination...`);
    stopConsumedTokenCleanupScheduler();
    if (activeDemoSeedChild && activeDemoSeedChild.exitCode === null) {
      activeDemoSeedChild.kill("SIGTERM");
    }

    // Stop accepting new connections
    server.close(async () => {
      console.log("[SHUTDOWN] HTTP listener closed. Draining database connections and active jobs...");
      try {
        if (viteServer) {
          await viteServer.close();
        }
        await prisma.$disconnect();
        console.log("[SHUTDOWN] Prisma connection pool closed cleanly.");
        process.exit(exitCode);
      } catch (err) {
        console.error("[SHUTDOWN ERROR] Failure closing database connections:", err);
        process.exit(1);
      }
    });

    // Forced termination watchdog timeout (8s, strictly below Cloud Run's 10s SIGTERM grace period)
    setTimeout(() => {
      console.error("[SHUTDOWN TIMEOUT] Forced shutdown deadline reached (8s). Terminating process.");
      process.exit(1);
    }, 8000).unref();
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  process.on("uncaughtException", (err) => {
    console.error("[FATAL] uncaughtException:", err);
    void gracefulShutdown("uncaughtException",1);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("[FATAL] unhandledRejection:", reason);
    void gracefulShutdown("unhandledRejection",1);
  });
}

startServer();
