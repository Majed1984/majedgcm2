import { liveFiscalError } from "./lib/live-fiscal-config";
import { resolveSqliteDbFilePath } from "./lib/sqlite-path";
import { resolveTrustProxyHops } from "./lib/trust-proxy";
export { resolveTrustProxyHops } from "./lib/trust-proxy";
import "dotenv/config";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess from "child_process";

import { calculateShannonEntropy, validateProductionSecret } from "./lib/production-secrets";
export { calculateShannonEntropy, validateProductionSecret } from "./lib/production-secrets";

export function validateProductionDatabaseUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) {
    return "DATABASE_URL (missing or empty)";
  }
  const value = rawUrl.trim();
  const lower = value.toLowerCase();

  if (!/^postgres(ql)?:\/\//i.test(value)) {
    return "DATABASE_URL (production requires a postgresql:// or postgres:// connection URI)";
  }

  const forbiddenTokens = [
    "placeholder",
    "changeme",
    "example.com",
    "your_password",
    "your-password",
    "sqlite",
    "file:",
  ];
  for (const token of forbiddenTokens) {
    if (lower.includes(token)) {
      return `DATABASE_URL (contains invalid or placeholder token '${token}')`;
    }
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
      return "DATABASE_URL (invalid protocol)";
    }
    const dbName = parsed.pathname.replace(/^\/+/, "").trim();
    if (!dbName) {
      return "DATABASE_URL (missing database name in URI path)";
    }
    const cloudSqlSocket = parsed.searchParams.get("host");
    const hasValidHost = Boolean(parsed.hostname) || Boolean(cloudSqlSocket && cloudSqlSocket.startsWith("/cloudsql/"));
    if (!hasValidHost) {
      return "DATABASE_URL (missing PostgreSQL hostname or /cloudsql/ socket host parameter)";
    }
    if (!parsed.username) {
      return "DATABASE_URL (missing database username)";
    }
  } catch {
    return "DATABASE_URL (malformed URI syntax)";
  }

  return null;
}

function schemaUsesSqliteProvider(): boolean {
  try {
    const schemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
    if (!fs.existsSync(schemaPath)) return false;
    const content = fs.readFileSync(schemaPath, "utf8");
    return /datasource\s+db\s*\{[\s\S]*?provider\s*=\s*"sqlite"/.test(content);
  } catch {
    return false;
  }
}

export const DEFAULT_EPHEMERAL_PREVIEW_DB_URL = "file:/tmp/gcm-erp3-preview.db";

export interface PreviewModePolicy {
  active: boolean;
  mode: "disabled" | "explicit" | "hosted-preview";
  reason: string;
}

interface HostedPreviewRuntimeState {
  dbUrl: string;
  jwtSecret: string;
  cronSecret: string;
}

const activatedHostedPreviewEnvs = new WeakMap<NodeJS.ProcessEnv, HostedPreviewRuntimeState>();

export function isExplicitEphemeralPreviewMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.GCM_ALLOW_EPHEMERAL_PREVIEW || "").trim().toLowerCase() === "true";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isConsistentHostedPreviewAppUrl(kService: string, rawAppUrl: string): boolean {
  try {
    const parsed = new URL(rawAppUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    const svc = escapeRegExp(kService.toLowerCase());
    const matchesDeterministicRunUrl = new RegExp(`^${svc}-[0-9]+\\.[a-z0-9-]+\\.run\\.app$`).test(host);
    const matchesLegacyRunUrl = new RegExp(`^${svc}-[a-z0-9]{6,12}-[a-z]{2}\\.a\\.run\\.app$`).test(host);
    const matchesDirectRunUrl = new RegExp(`^${svc}\\.[a-z0-9-]+\\.run\\.app$`).test(host);
    return matchesDeterministicRunUrl || matchesLegacyRunUrl || matchesDirectRunUrl;
  } catch {
    return false;
  }
}

/**
 * Authoritative runtime check for AI Studio's managed Cloud Run live-preview service (`ais-pre-*`).
 * - Requires `K_SERVICE` to be present and match `ais-pre-*` (`APP_URL` alone NEVER authorizes preview).
 * - Rejects contradictory `APP_URL`, `K_CONFIGURATION`, or `K_REVISION` metadata.
 * - Never matches generic Cloud Run services (`gcm-erp-production`, `gcm-smart-erp3`, etc.) or `ais-dev-*`.
 */
export function isAiStudioHostedPreviewEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const kService = (env.K_SERVICE || "").trim();
  if (!/^ais-pre-[a-z0-9-]+$/i.test(kService)) {
    return false;
  }

  const kConfig = (env.K_CONFIGURATION || "").trim();
  if (kConfig && kConfig.toLowerCase() !== kService.toLowerCase()) {
    return false;
  }

  const kRevision = (env.K_REVISION || "").trim();
  if (kRevision && !kRevision.toLowerCase().startsWith(`${kService.toLowerCase()}-`)) {
    return false;
  }

  const appUrl = (env.APP_URL || "").trim();
  if (appUrl && !isConsistentHostedPreviewAppUrl(kService, appUrl)) {
    return false;
  }

  return true;
}

/**
 * Single centralized preview-mode policy resolver shared by startup validation,
 * ephemeral SQLite initialization, /api/auth/setup-status, UI notices, and ZATCA guards.
 */
export function resolvePreviewModePolicy(env: NodeJS.ProcessEnv = process.env): PreviewModePolicy {
  const rawPreviewFlag = (env.GCM_ALLOW_EPHEMERAL_PREVIEW || "").trim().toLowerCase();

  if (rawPreviewFlag === "false") {
    return {
      active: false,
      mode: "disabled",
      reason: "Explicitly disabled via GCM_ALLOW_EPHEMERAL_PREVIEW=false.",
    };
  }

  if (rawPreviewFlag === "true") {
    return {
      active: true,
      mode: "explicit",
      reason: "Explicitly enabled via GCM_ALLOW_EPHEMERAL_PREVIEW=true.",
    };
  }

  if (rawPreviewFlag !== "") {
    return {
      active: false,
      mode: "disabled",
      reason: "Invalid GCM_ALLOW_EPHEMERAL_PREVIEW value.",
    };
  }

  if (env.NODE_ENV !== "production") {
    return {
      active: false,
      mode: "disabled",
      reason: "Non-production NODE_ENV does not use production ephemeral preview mode.",
    };
  }

  if (!isAiStudioHostedPreviewEnv(env)) {
    return {
      active: false,
      mode: "disabled",
      reason: "Missing or contradictory authoritative AI Studio hosted-preview runtime metadata.",
    };
  }

  if (!schemaUsesSqliteProvider()) {
    return {
      active: false,
      mode: "disabled",
      reason: "PostgreSQL Prisma schema prohibits automatic ephemeral preview mode.",
    };
  }

  const recorded = activatedHostedPreviewEnvs.get(env);
  const rawDb = (env.DATABASE_URL || "").trim();
  const rawJwt = (env.JWT_SECRET || "").trim();
  const rawCron = (env.CRON_SECRET || "").trim();

  const hasExternalDb = Boolean(rawDb) && (!recorded || rawDb !== recorded.dbUrl);
  const hasExternalJwt = Boolean(rawJwt) && (!recorded || rawJwt !== recorded.jwtSecret);
  const hasExternalCron = Boolean(rawCron) && (!recorded || rawCron !== recorded.cronSecret);

  if (hasExternalDb || hasExternalJwt || hasExternalCron) {
    return {
      active: false,
      mode: "disabled",
      reason: "Partial or explicit production DB/secret configuration prohibits automatic hosted-preview mode.",
    };
  }

  return {
    active: true,
    mode: "hosted-preview",
    reason: "Authoritative AI Studio hosted preview runtime (ais-pre-*) with SQLite schema and no production DB/secret configuration.",
  };
}

export function isEphemeralPreviewMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolvePreviewModePolicy(env).active;
}

function validateOptionalBootstrapConfig(env: NodeJS.ProcessEnv, failures: string[]): void {
  const rawBootstrapFlag = (env.INITIAL_ADMIN_BOOTSTRAP_ENABLED || "").trim().toLowerCase();
  if (rawBootstrapFlag && rawBootstrapFlag !== "true" && rawBootstrapFlag !== "false") {
    failures.push("INITIAL_ADMIN_BOOTSTRAP_ENABLED (must be 'true' or 'false' when set)");
    return;
  }
  if (rawBootstrapFlag === "true") {
    const tokenErr = validateProductionSecret("INITIAL_ADMIN_SETUP_TOKEN", env.INITIAL_ADMIN_SETUP_TOKEN);
    if (tokenErr) {
      failures.push(tokenErr);
    } else if (env.INITIAL_ADMIN_SETUP_TOKEN) {
      const trimmedToken = env.INITIAL_ADMIN_SETUP_TOKEN.trim();
      if (env.JWT_SECRET && trimmedToken === env.JWT_SECRET.trim()) {
        failures.push("INITIAL_ADMIN_SETUP_TOKEN (must be distinct from JWT_SECRET)");
      }
      if (env.CRON_SECRET && trimmedToken === env.CRON_SECRET.trim()) {
        failures.push("INITIAL_ADMIN_SETUP_TOKEN (must be distinct from CRON_SECRET)");
      }
    }
  }
}

export function validateStartupEnv(env: NodeJS.ProcessEnv = process.env): void {
  resolveTrustProxyHops(env);
  const isProd = env.NODE_ENV === "production";
  const rawPreviewFlag = (env.GCM_ALLOW_EPHEMERAL_PREVIEW || "").trim().toLowerCase();

  if (rawPreviewFlag && rawPreviewFlag !== "true" && rawPreviewFlag !== "false") {
    throw new Error(
      "FATAL: Invalid GCM_ALLOW_EPHEMERAL_PREVIEW value. Set to 'true' only for intentional ephemeral preview deployments, or omit/'false' for production."
    );
  }

  if (isProd) {
    const previewPolicy = resolvePreviewModePolicy(env);

    if (previewPolicy.active) {
      // Operator-controlled (GCM_ALLOW_EPHEMERAL_PREVIEW=true) or authoritative AI Studio
      // managed hosted-preview mode (ais-pre-* with consistent metadata and zero production config):
      // Requires SQLite schema, forbids live ZATCA or conflicting PostgreSQL config,
      // validates any explicitly supplied secrets, and generates strong per-instance
      // in-memory secrets when omitted without ever logging secret values.
      const previewFailures: string[] = [];

      if (!schemaUsesSqliteProvider()) {
        previewFailures.push(
          "GCM_ALLOW_EPHEMERAL_PREVIEW=true is incompatible with a PostgreSQL Prisma schema. Configure PostgreSQL DATABASE_URL, JWT_SECRET, and CRON_SECRET for production."
        );
      }

      const rawDb = (env.DATABASE_URL || "").trim();
      if (rawDb) {
        if (/^postgres(ql)?:\/\//i.test(rawDb)) {
          previewFailures.push(
            "DATABASE_URL points to PostgreSQL while GCM_ALLOW_EPHEMERAL_PREVIEW=true. Disable GCM_ALLOW_EPHEMERAL_PREVIEW for persistent PostgreSQL deployments."
          );
        } else if (!rawDb.startsWith("file:")) {
          previewFailures.push(
            "DATABASE_URL (in ephemeral preview mode, omit DATABASE_URL or provide a disposable file: SQLite path)"
          );
        }
      }

      if ((env.ZATCA_SIMULATION_MODE || "").trim().toLowerCase() === "false") {
        previewFailures.push(
          "ZATCA_SIMULATION_MODE=false is prohibited in ephemeral preview mode; live ZATCA submissions are blocked."
        );
      }
      if ((env.ZATCA_ENVIRONMENT || "").trim().toLowerCase() === "production") {
        previewFailures.push(
          "ZATCA_ENVIRONMENT=production is prohibited in ephemeral preview mode; live financial compliance gateways are blocked."
        );
      }

      if (env.JWT_SECRET !== undefined && env.JWT_SECRET.trim() !== "") {
        const jwtErr = validateProductionSecret("JWT_SECRET", env.JWT_SECRET);
        if (jwtErr) previewFailures.push(jwtErr);
      }
      if (env.CRON_SECRET !== undefined && env.CRON_SECRET.trim() !== "") {
        const cronErr = validateProductionSecret("CRON_SECRET", env.CRON_SECRET);
        if (cronErr) previewFailures.push(cronErr);
      }
      if (
        env.JWT_SECRET?.trim() &&
        env.CRON_SECRET?.trim() &&
        env.JWT_SECRET.trim() === env.CRON_SECRET.trim()
      ) {
        previewFailures.push("CRON_SECRET (must be distinct from JWT_SECRET)");
      }

      validateOptionalBootstrapConfig(env, previewFailures);

      if (previewFailures.length > 0) {
        throw new Error(
          `FATAL: Invalid ephemeral preview configuration: ${previewFailures.join("; ")}. Server cannot start.`
        );
      }

      if (!env.JWT_SECRET || !env.JWT_SECRET.trim()) {
        env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
      }
      if (!env.CRON_SECRET || !env.CRON_SECRET.trim()) {
        env.CRON_SECRET = crypto.randomBytes(32).toString("hex");
      }
      if (!rawDb) {
        env.DATABASE_URL = env.TMPDIR && path.isAbsolute(env.TMPDIR)
          ? "file:" + path.join(env.TMPDIR, "gcm-erp3-preview.db")
          : DEFAULT_EPHEMERAL_PREVIEW_DB_URL;
      }
      env.ZATCA_SIMULATION_MODE = "true";
      env.ZATCA_ENVIRONMENT = "sandbox";

      if (previewPolicy.mode === "hosted-preview") {
        activatedHostedPreviewEnvs.set(env, {
          dbUrl: env.DATABASE_URL,
          jwtSecret: env.JWT_SECRET,
          cronSecret: env.CRON_SECRET,
        });
      }

      const activationReason =
        previewPolicy.mode === "explicit"
          ? "Enabled explicitly via GCM_ALLOW_EPHEMERAL_PREVIEW=true."
          : "Enabled automatically for authoritative AI Studio managed preview runtime (ais-pre-*).";
      console.warn(
        `[EPHEMERAL PREVIEW MODE] ${activationReason} ` +
          "Data is stored in temporary SQLite storage (not persistent across container restarts), " +
          "sessions are instance-local with ephemeral signing keys, and live ZATCA submissions are disabled (simulation only). " +
          "Unset GCM_ALLOW_EPHEMERAL_PREVIEW and supply PostgreSQL DATABASE_URL, JWT_SECRET, and CRON_SECRET for production."
      );
      return;
    }

    const failures: string[] = [];

    const jwtErr = validateProductionSecret("JWT_SECRET", env.JWT_SECRET);
    if (jwtErr) failures.push(jwtErr);

    const cronErr = validateProductionSecret("CRON_SECRET", env.CRON_SECRET);
    if (cronErr) failures.push(cronErr);

    if (
      env.JWT_SECRET &&
      env.CRON_SECRET &&
      env.JWT_SECRET.trim() === env.CRON_SECRET.trim()
    ) {
      failures.push("CRON_SECRET (must be distinct from JWT_SECRET)");
    }

    const dbErr = validateProductionDatabaseUrl(env.DATABASE_URL);
    if (dbErr) failures.push(dbErr);

    if (env.ZATCA_SIMULATION_MODE === "false" || env.ZATCA_ENVIRONMENT?.toLowerCase() === "production") {
      const error = liveFiscalError(env);
      if (error) failures.push(error);
    }
    validateOptionalBootstrapConfig(env, failures);

    if (failures.length > 0) {
      throw new Error(
        `FATAL: Invalid or missing production configuration: ${failures.join("; ")}. Server cannot start.`
      );
    }
  } else {
    // Ephemeral random secrets for local non-production development only (never in test mode)
    if (env.NODE_ENV !== "test") {
      if (!env.JWT_SECRET || !env.JWT_SECRET.trim()) {
        env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
      }
      if (!env.CRON_SECRET || !env.CRON_SECRET.trim()) {
        env.CRON_SECRET = crypto.randomBytes(32).toString("hex");
      }
    }
    if (!env.DATABASE_URL) {
      env.DATABASE_URL = "file:./dev.db";
    }
    const isDevNginxProxy =
      env.DEFAULT_APP_PORT === "3000" || /^ais-dev-/i.test((env.K_SERVICE || "").trim());
    if (!env.PORT || (isDevNginxProxy && env.PORT === "8080")) {
      env.PORT = "3000";
    }
    if (rawPreviewFlag === "true") {
      env.ZATCA_SIMULATION_MODE = "true";
      env.ZATCA_ENVIRONMENT = "sandbox";
    } else if (!env.ZATCA_SIMULATION_MODE) {
      env.ZATCA_SIMULATION_MODE = "true";
    }

    const devFailures: string[] = [];
    validateOptionalBootstrapConfig(env, devFailures);
    if (devFailures.length > 0 && env.NODE_ENV !== "test") {
      throw new Error(
        `FATAL: Invalid initial-admin bootstrap configuration: ${devFailures.join("; ")}. Server cannot start.`
      );
    }
  }
}

export interface SqliteSchemaInspection {
  ready: boolean;
  corrupt: boolean;
  reason:
    | "ready"
    | "missing"
    | "empty"
    | "empty_schema"
    | "missing_application_tables"
    | "corrupt_sqlite_database"
    | "inspection_unavailable";
  missingTables: string[];
  existingTables: string[];
  detail?: string;
}

export interface PreviewDbRecoveryState {
  failed: boolean;
  reason:
    | "ok"
    | "corrupt_database"
    | "incompatible_schema"
    | "inspection_unavailable"
    | "recovery_failed";
  dbPath?: string;
  message?: string;
  actionableRecovery?: string;
}

export interface SqliteSnapshotInspectionOptions {
  maxSnapshotAttempts?: number;
  retryDelayMs?: number;
  getSqliteModule?: () => NodeSqliteModule;
  onAfterMainCopy?: (attempt: number, dbPath: string, snapshotDbPath: string) => void;
}

type NodeSqliteModule = {
  DatabaseSync: new (
    location: string,
    options?: { open?: boolean; readOnly?: boolean }
  ) => {
    prepare(sql: string): { all(...params: unknown[]): Array<Record<string, unknown>> };
    close(): void;
  };
};

const REQUIRED_PREVIEW_SQLITE_TABLES = ["User", "SystemSetting", "Client", "NumberingSequence"];
const SQLITE_FAMILY_SUFFIXES = ["", "-wal", "-shm", "-journal"] as const;
const DEFAULT_SQLITE_SNAPSHOT_MAX_ATTEMPTS = 5;
const DEFAULT_SQLITE_SNAPSHOT_RETRY_DELAY_MS = 15;

let previewDbRecoveryState: PreviewDbRecoveryState = {
  failed: false,
  reason: "ok",
};

export function getPreviewDbRecoveryState(): PreviewDbRecoveryState {
  return { ...previewDbRecoveryState };
}

function getNodeSqliteModule(): NodeSqliteModule {
  const builtin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  const mod = typeof builtin === "function" ? builtin("node:sqlite") : null;
  if (!mod || typeof (mod as { DatabaseSync?: unknown }).DatabaseSync !== "function") {
    throw new Error("Node built-in 'node:sqlite' module is unavailable in this runtime");
  }
  return mod as NodeSqliteModule;
}

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    const sab = new SharedArrayBuffer(4);
    const view = new Int32Array(sab);
    Atomics.wait(view, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback bounded spin when SharedArrayBuffer is unavailable
    }
  }
}

function captureSqliteFileFamilyVersion(dbPath: string): string {
  const parts: string[] = [];
  for (const suffix of SQLITE_FAMILY_SUFFIXES) {
    const targetPath = `${dbPath}${suffix}`;
    try {
      const st = fs.statSync(targetPath, { bigint: true });
      parts.push(
        `${suffix || "main"}:1:${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
      );
    } catch (err: any) {
      if (err && err.code === "ENOENT") {
        parts.push(`${suffix || "main"}:0`);
      } else {
        throw err;
      }
    }
  }
  return parts.join("|");
}

function copyConsistentSqliteSnapshot(
  dbPath: string,
  snapshotDir: string,
  options?: SqliteSnapshotInspectionOptions
): { ok: true; snapshotDbPath: string; attempts: number } | { ok: false; attempts: number; detail: string } {
  const maxAttempts = Math.max(
    1,
    Math.min(20, Math.floor(options?.maxSnapshotAttempts ?? DEFAULT_SQLITE_SNAPSHOT_MAX_ATTEMPTS))
  );
  const retryDelayMs = Math.max(
    0,
    Math.min(250, Math.floor(options?.retryDelayMs ?? DEFAULT_SQLITE_SNAPSHOT_RETRY_DELAY_MS))
  );
  const snapshotDbPath = path.join(snapshotDir, path.basename(dbPath));

  const clearSnapshotFiles = () => {
    for (const suffix of SQLITE_FAMILY_SUFFIXES) {
      try {
        fs.rmSync(`${snapshotDbPath}${suffix}`, { force: true });
      } catch {
        // Ignore cleanup errors between retry attempts
      }
    }
  };

  let lastReason = "SQLite database or sidecar files changed during snapshot capture";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    clearSnapshotFiles();
    try {
      const beforeVersion = captureSqliteFileFamilyVersion(dbPath);
      fs.copyFileSync(dbPath, snapshotDbPath);
      if (options?.onAfterMainCopy) {
        options.onAfterMainCopy(attempt, dbPath, snapshotDbPath);
      }

      let sidecarChangedDuringCopy = false;
      for (const suffix of SQLITE_FAMILY_SUFFIXES) {
        if (!suffix) continue;
        const sidecarSrc = `${dbPath}${suffix}`;
        if (fs.existsSync(sidecarSrc)) {
          try {
            fs.copyFileSync(sidecarSrc, `${snapshotDbPath}${suffix}`);
          } catch (copyErr: any) {
            if (copyErr && copyErr.code === "ENOENT") {
              sidecarChangedDuringCopy = true;
              lastReason = `Sidecar ${suffix} changed or disappeared while copying snapshot (attempt ${attempt}/${maxAttempts})`;
              break;
            }
            throw copyErr;
          }
        }
      }

      if (!sidecarChangedDuringCopy) {
        const afterVersion = captureSqliteFileFamilyVersion(dbPath);
        if (beforeVersion === afterVersion) {
          return { ok: true, snapshotDbPath, attempts: attempt };
        }
        lastReason = `SQLite file family (DB/WAL/SHM/journal) changed during snapshot capture (attempt ${attempt}/${maxAttempts})`;
      }
    } catch (err: any) {
      lastReason = err?.message || String(err);
    }

    if (attempt < maxAttempts) {
      sleepSyncMs(retryDelayMs);
    }
  }

  clearSnapshotFiles();
  return {
    ok: false,
    attempts: maxAttempts,
    detail: `Unable to obtain a consistent SQLite snapshot after ${maxAttempts} attempts: ${lastReason}`,
  };
}

/**
 * Inspects an existing SQLite database through an actual SQLite connection
 * (`node:sqlite` DatabaseSync) using `PRAGMA quick_check(1)` and
 * `sqlite_schema` / `sqlite_master` queries. Properly handles WAL-backed
 * databases without classifying from the main-file header or raw bytes.
 */
export function inspectSqliteApplicationSchema(
  dbPath: string,
  requiredTables: string[] = REQUIRED_PREVIEW_SQLITE_TABLES,
  options?: SqliteSnapshotInspectionOptions
): SqliteSchemaInspection {
  if (!fs.existsSync(dbPath)) {
    return {
      ready: false,
      corrupt: false,
      reason: "missing",
      missingTables: [...requiredTables],
      existingTables: [],
    };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(dbPath);
    if (!stat.isFile()) {
      return {
        ready: false,
        corrupt: true,
        reason: "corrupt_sqlite_database",
        missingTables: [...requiredTables],
        existingTables: [],
        detail: `Path ${dbPath} is not a regular file.`,
      };
    }
  } catch (err: any) {
    return {
      ready: false,
      corrupt: true,
      reason: "corrupt_sqlite_database",
      missingTables: [...requiredTables],
      existingTables: [],
      detail: err?.message || "Unable to stat SQLite file.",
    };
  }

  const walPath = `${dbPath}-wal`;
  const hasNonEmptyWal =
    fs.existsSync(walPath) &&
    (() => {
      try {
        return fs.statSync(walPath).size > 0;
      } catch {
        return false;
      }
    })();

  if (stat.size === 0 && !hasNonEmptyWal) {
    return {
      ready: false,
      corrupt: false,
      reason: "empty",
      missingTables: [...requiredTables],
      existingTables: [],
    };
  }

  let DatabaseSync: NodeSqliteModule["DatabaseSync"];
  try {
    const sqliteMod = (options?.getSqliteModule ?? getNodeSqliteModule)();
    if (!sqliteMod || typeof sqliteMod.DatabaseSync !== "function") {
      throw new Error("Node built-in 'node:sqlite' module is unavailable in this runtime");
    }
    DatabaseSync = sqliteMod.DatabaseSync;
  } catch (err: any) {
    return {
      ready: false,
      corrupt: false,
      reason: "inspection_unavailable",
      missingTables: [...requiredTables],
      existingTables: [],
      detail: err?.message || "Node built-in 'node:sqlite' module is unavailable in this runtime",
    };
  }

  let db: InstanceType<NodeSqliteModule["DatabaseSync"]> | null = null;
  let snapshotDir: string | null = null;

  try {
    // Copy the DB and any -wal/-shm/-journal sidecars into an isolated disposable temp directory
    // using file-family version checks and bounded retries so we never inspect a torn snapshot
    // and never modify or add sidecars to the original evidence files.
    snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-sqlite-inspect-"));
    const snapshotResult = copyConsistentSqliteSnapshot(dbPath, snapshotDir, options);
    if (!snapshotResult.ok) {
      return {
        ready: false,
        corrupt: false,
        reason: "inspection_unavailable",
        missingTables: [...requiredTables],
        existingTables: [],
        detail: "detail" in snapshotResult ? snapshotResult.detail : "Unable to obtain a consistent SQLite snapshot.",
      };
    }

    // Open the verified consistent snapshot copy read-only
    db = new DatabaseSync(snapshotResult.snapshotDbPath, { readOnly: true });

    // 1. Validate database integrity through SQLite itself (handles WAL replay safely)
    const quickCheckRows = db.prepare("PRAGMA quick_check(1)").all();
    const checkVal =
      quickCheckRows.length > 0 ? String(Object.values(quickCheckRows[0])[0] ?? "") : "";
    if (checkVal.toLowerCase() !== "ok") {
      return {
        ready: false,
        corrupt: true,
        reason: "corrupt_sqlite_database",
        missingTables: [...requiredTables],
        existingTables: [],
        detail: `SQLite PRAGMA quick_check failed: ${checkVal || "unknown error"}`,
      };
    }

    // 2. Query authoritative catalog (sqlite_schema with sqlite_master fallback)
    let tableRows: Array<Record<string, unknown>>;
    try {
      tableRows = db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all();
    } catch {
      tableRows = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all();
    }

    const existingTables = tableRows
      .map((row) => String(row.name ?? ""))
      .filter((name) => name.length > 0)
      .sort();
    const existingSet = new Set(existingTables);

    const missingTables = requiredTables.filter((t) => !existingSet.has(t));
    // A previous preview can have all marker tables but predate new columns.
    if (requiredTables === REQUIRED_PREVIEW_SQLITE_TABLES && missingTables.length === 0) {
      for (const [table, column] of [["Account", "isControl"], ["User", "lastFailedLoginAt"],
        ["PayrollBatch", "legacyBackfilled"], ["PurchaseOrder", "createdById"]]) {
        const columns = db.prepare(`PRAGMA table_info("${table}")`).all();
        if (!columns.some(row => row.name === column)) missingTables.push(table);
      }
    }
    if (missingTables.length > 0) {
      return {
        ready: false,
        corrupt: false,
        reason: existingTables.length === 0 ? "empty_schema" : "missing_application_tables",
        missingTables,
        existingTables,
      };
    }

    return {
      ready: true,
      corrupt: false,
      reason: "ready",
      missingTables: [],
      existingTables,
    };
  } catch (err: any) {
    const errDetail = err?.errstr || err?.message || String(err);
    return {
      ready: false,
      corrupt: true,
      reason: "corrupt_sqlite_database",
      missingTables: [...requiredTables],
      existingTables: [],
      detail: errDetail,
    };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close error on already-failed connection
      }
    }
    if (snapshotDir) {
      try {
        fs.rmSync(snapshotDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp snapshot cleanup
      }
    }
  }
}

function runAdditivePrismaPush(
  tempSchemaPath: string,
  env: NodeJS.ProcessEnv = process.env
): { ok: boolean; output: string } {
  const localPrismaBin = path.join(
    process.cwd(),
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prisma.cmd" : "prisma"
  );
  // Additive-only push: NEVER pass --accept-data-loss or --force-reset
  const args = ["db", "push", "--skip-generate", "--schema", tempSchemaPath];
  const cmd = fs.existsSync(localPrismaBin) ? localPrismaBin : "npx";
  const finalArgs = fs.existsSync(localPrismaBin) ? args : ["prisma", ...args];

  const result = childProcess.spawnSync(cmd, finalArgs, {
    env,
    encoding: "utf8",
    stdio: "pipe",
  });

  const combined = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
  if (result.error) {
    return { ok: false, output: result.error.message || combined };
  }
  return { ok: result.status === 0, output: combined };
}

/**
 * Safely recovers an ephemeral preview SQLite database when tables are missing
 * using additive-only `prisma db push` (never `--accept-data-loss` or `--force-reset`).
 * NEVER deletes an existing database or its `-wal`/`-shm`/`-journal` sidecars.
 * On corruption or destructive schema conflict, preserves all files and returns
 * a structured failure state so `/ready` fails closed with actionable guidance.
 */
export function recoverPreviewSqliteDatabase(
  previewDbPath: string,
  options?: {
    requiredTables?: string[];
    env?: NodeJS.ProcessEnv;
    inspectionOptions?: SqliteSnapshotInspectionOptions;
  }
): PreviewDbRecoveryState {
  const requiredTables = options?.requiredTables ?? REQUIRED_PREVIEW_SQLITE_TABLES;
  const targetEnv = options?.env ?? process.env;
  let inspection: SqliteSchemaInspection;
  try {
    inspection = inspectSqliteApplicationSchema(
      previewDbPath,
      requiredTables,
      options?.inspectionOptions
    );
  } catch (err: any) {
    inspection = {
      ready: false,
      corrupt: false,
      reason: "inspection_unavailable",
      missingTables: [...requiredTables],
      existingTables: [],
      detail: err?.message || String(err),
    };
  }

  if (inspection.ready) {
    return { failed: false, reason: "ok", dbPath: previewDbPath };
  }

  if (inspection.reason === "inspection_unavailable") {
    const actionableRecovery =
      `Existing SQLite file at ${previewDbPath} and any -wal/-shm/-journal sidecars were preserved untouched without schema push. ` +
      `Ensure the runtime provides 'node:sqlite' and no concurrent writer is modifying the database during startup, or configure a new SQLite file / PostgreSQL DATABASE_URL before restarting.`;
    const message =
      `Preview SQLite safety inspection is unavailable for ${previewDbPath} (${inspection.detail || inspection.reason}).`;
    console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
    return {
      failed: true,
      reason: "inspection_unavailable",
      dbPath: previewDbPath,
      message,
      actionableRecovery,
    };
  }

  if (inspection.corrupt) {
    const actionableRecovery =
      `Existing SQLite file at ${previewDbPath} and any -wal/-shm/-journal sidecars were preserved untouched. ` +
      `Back up or inspect the file manually, then remove/move it or set DATABASE_URL to a new SQLite file before restarting.`;
    const message =
      `Preview SQLite database at ${previewDbPath} is corrupt or unreadable (${inspection.detail || inspection.reason}).`;
    console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
    return {
      failed: true,
      reason: "corrupt_database",
      dbPath: previewDbPath,
      message,
      actionableRecovery,
    };
  }

  fs.mkdirSync(path.dirname(previewDbPath), { recursive: true });
  if (inspection.reason !== "missing" && inspection.reason !== "empty") {
    console.warn(
      `[EPHEMERAL PREVIEW MODE] Attempting additive schema recovery for preview SQLite database at ${previewDbPath} (${inspection.reason}; missing tables: ${inspection.missingTables.join(", ")}).`
    );
  }

  const baseSchemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
  const tempSchemaPath = `${previewDbPath}.${process.pid}.${Date.now()}.schema.prisma`;

  try {
    const schemaContent = fs
      .readFileSync(baseSchemaPath, "utf8")
      .replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, `url = "file:${previewDbPath}"`);
    fs.writeFileSync(tempSchemaPath, schemaContent, "utf8");

    const pushResult = runAdditivePrismaPush(tempSchemaPath, targetEnv);
    if (!pushResult.ok) {
      const lowerOut = pushResult.output.toLowerCase();
      const isDestructiveConflict =
        lowerOut.includes("accept-data-loss") ||
        lowerOut.includes("force-reset") ||
        lowerOut.includes("data loss") ||
        lowerOut.includes("reset the sqlite database") ||
        lowerOut.includes("warnings:") ||
        lowerOut.includes("unique constraint") ||
        lowerOut.includes("cannot be executed") ||
        lowerOut.includes("added the required column") ||
        lowerOut.includes("incompatible");

      const reason = isDestructiveConflict ? "incompatible_schema" : "recovery_failed";
      const actionableRecovery =
        `Existing SQLite database at ${previewDbPath} and its sidecars were preserved without destructive changes. ` +
        `Back up or migrate the database manually, or configure DATABASE_URL to a new SQLite file before restarting.`;
      const summaryLine = pushResult.output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .slice(-6)
        .join(" | ");
      const message =
        reason === "incompatible_schema"
          ? `Preview SQLite database at ${previewDbPath} has an incompatible schema requiring destructive changes that were rejected to protect existing data. Details: ${summaryLine}`
          : `Additive schema recovery failed for preview SQLite database at ${previewDbPath}. Details: ${summaryLine}`;
      console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
      return {
        failed: true,
        reason,
        dbPath: previewDbPath,
        message,
        actionableRecovery,
      };
    }

    const postInspection = inspectSqliteApplicationSchema(
      previewDbPath,
      requiredTables,
      options?.inspectionOptions
    );
    if (!postInspection.ready) {
      const actionableRecovery =
        `Existing SQLite file at ${previewDbPath} was preserved. Inspect schema state manually or point DATABASE_URL to a fresh SQLite path before restarting.`;
      const message = `Preview SQLite database at ${previewDbPath} remained incomplete after additive recovery (${postInspection.reason}; missing tables: ${postInspection.missingTables.join(", ")}).`;
      console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
      return {
        failed: true,
        reason:
          postInspection.reason === "inspection_unavailable"
            ? "inspection_unavailable"
            : postInspection.corrupt
              ? "corrupt_database"
              : "recovery_failed",
        dbPath: previewDbPath,
        message,
        actionableRecovery,
      };
    }

    return { failed: false, reason: "ok", dbPath: previewDbPath };
  } catch (err: any) {
    const actionableRecovery =
      `Existing SQLite file at ${previewDbPath} was preserved. Inspect permissions/disk state or point DATABASE_URL to a clean SQLite path before restarting.`;
    const message = `Preview SQLite recovery encountered an unexpected error: ${err?.message || String(err)}`;
    console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
    return {
      failed: true,
      reason: "recovery_failed",
      dbPath: previewDbPath,
      message,
      actionableRecovery,
    };
  } finally {
    try {
      if (fs.existsSync(tempSchemaPath)) {
        fs.unlinkSync(tempSchemaPath);
      }
    } catch {
      // Ignore temp schema cleanup error
    }
  }
}

validateStartupEnv(process.env);
const explicitEphemeralPreview =
  process.env.NODE_ENV === "production" && isEphemeralPreviewMode(process.env);

if (process.env.NODE_ENV !== "production" || explicitEphemeralPreview) {
  try {
    const localPrismaBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "prisma.cmd" : "prisma"
    );
    const runPrismaCli = (args: string[]) => {
      if (fs.existsSync(localPrismaBin)) {
        childProcess.execFileSync(localPrismaBin, args, { stdio: "inherit", env: process.env });
      } else {
        childProcess.execFileSync("npx", ["prisma", ...args], { stdio: "inherit", env: process.env });
      }
    };

    const prismaClientPath = path.join(process.cwd(), "node_modules", ".prisma", "client", "default.js");
    const prismaClientIndexPath = path.join(process.cwd(), "node_modules", ".prisma", "client", "index.js");
    const prismaClientHashPath = path.join(process.cwd(), "node_modules", ".prisma", "client", ".schema-hash");
    const schemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
    const schemaHash = fs.existsSync(schemaPath)
      ? crypto.createHash("sha256").update(fs.readFileSync(schemaPath)).digest("hex")
      : null;
    const storedClientHash = fs.existsSync(prismaClientHashPath)
      ? fs.readFileSync(prismaClientHashPath, "utf8").trim()
      : null;
    const prismaClientNeedsGenerate =
      !fs.existsSync(prismaClientPath) ||
      !fs.existsSync(prismaClientIndexPath) ||
      fs.readFileSync(prismaClientPath, "utf8").includes("did not initialize yet") ||
      (!process.env.VITEST &&
        Boolean(schemaHash) &&
        (storedClientHash
          ? storedClientHash !== schemaHash
          : fs.statSync(schemaPath).mtimeMs > fs.statSync(prismaClientIndexPath).mtimeMs));
    if (prismaClientNeedsGenerate) {
      runPrismaCli(["generate"]);
      if (fs.existsSync(prismaClientIndexPath)) {
        const now = new Date();
        fs.utimesSync(prismaClientIndexPath, now, now);
      }
      if (schemaHash && fs.existsSync(path.dirname(prismaClientHashPath))) {
        fs.writeFileSync(prismaClientHashPath, schemaHash, "utf8");
      }
    } else if (!process.env.VITEST && schemaHash && !storedClientHash && fs.existsSync(path.dirname(prismaClientHashPath))) {
      fs.writeFileSync(prismaClientHashPath, schemaHash, "utf8");
    }
    const rawDbUrl = (process.env.DATABASE_URL || "file:./dev.db").trim();
    const isPg = rawDbUrl.startsWith("postgres://") || rawDbUrl.startsWith("postgresql://");
    if (!isPg) {
      const cleanPath = rawDbUrl.replace(/^file:/i, "").replace(/^sqlite:\/\//i, "").split("?")[0].trim();
      if (explicitEphemeralPreview) {
        const previewDbPath = path.isAbsolute(cleanPath)
          ? cleanPath
          : path.resolve(process.cwd(), cleanPath);
        previewDbRecoveryState = recoverPreviewSqliteDatabase(previewDbPath);
      } else {
        // Prisma's local schema hardcodes file:./dev.db. Never push that schema
        // or copy employee records when the caller chose a different database.
        const devDbPath = path.resolve("prisma", "dev.db");
        const target = resolveSqliteDbFilePath(rawDbUrl);
        if (target === devDbPath) {
          const schemaHashStampPath = `${target}.schema-hash`;
          const storedDbHash = fs.existsSync(schemaHashStampPath)
            ? fs.readFileSync(schemaHashStampPath, "utf8").trim()
            : null;
          const missing = !fs.existsSync(target) || fs.statSync(target).size === 0;
          const schemaChanged =
            !process.env.VITEST &&
            Boolean(schemaHash) &&
            (storedDbHash !== schemaHash ||
              (!missing && fs.statSync(schemaPath).mtimeMs > fs.statSync(target).mtimeMs));
          if (missing || schemaChanged) {
            runPrismaCli(["db", "push", "--skip-generate"]);
            if (schemaHash) {
              fs.writeFileSync(schemaHashStampPath, schemaHash, "utf8");
            }
          }
        } else if (target && (!fs.existsSync(target) || fs.statSync(target).size === 0)) {
          const result = recoverPreviewSqliteDatabase(target);
          if (result.failed) throw new Error(result.message);
        }
      }
    }
  } catch (err) {
    if (explicitEphemeralPreview && !previewDbRecoveryState.failed) {
      const detail = err instanceof Error ? err.message : String(err);
      const actionableRecovery =
        "Existing preview SQLite database and any -wal/-shm/-journal sidecars were preserved untouched. " +
        "Ensure the runtime provides 'node:sqlite' and a stable database file, or configure persistent PostgreSQL DATABASE_URL before restarting.";
      const message = `Preview SQLite safety inspection/initialization failed (${detail}).`;
      console.error(`[EPHEMERAL PREVIEW MODE] ${message} ${actionableRecovery}`);
      previewDbRecoveryState = {
        failed: true,
        reason: "inspection_unavailable",
        message,
        actionableRecovery,
      };
    } else {
      console.warn("[Dev Init] Prisma client/schema pre-check warning:", err);
    }
  }
}



