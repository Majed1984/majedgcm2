#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 — Reproducible Platform-Native PostgreSQL Prisma Client Generator
// Shared module used by build scripts, postinstall, test servers, and server/db.ts.
// Ensures server/generated/prisma-postgres is always generated from the current
// prisma/schema.prisma with a query engine binary matching the active OS/arch/libc,
// using cross-process file locking and atomic directory staging so concurrent or
// failed runs can never leave a partially written client.
// ==============================================================================

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync, execSync } from "child_process";

export interface GenerationMeta {
  platform: NodeJS.Platform;
  arch: string;
  linuxFamily?: "musl" | "debian";
  engineFile: string;
  schemaHash: string;
  generatedAt: string;
}

export function computeCanonicalSchemaHash(schemaPath: string): string {
  const raw = fs.readFileSync(schemaPath, "utf-8");
  // Normalize provider/url/output differences so switching sqlite <-> postgresql produces the same model hash
  const normalized = raw
    .replace(/provider\s*=\s*"(sqlite|postgresql)"/g, 'provider = "postgresql"')
    .replace(/url\s*=\s*("file:[^"]*"|env\("DATABASE_URL"\))/g, 'url = env("DATABASE_URL")')
    .replace(/\r\n/g, "\n");
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export function detectLinuxFamily(
  envOverride?: NodeJS.Platform | string
): "musl" | "debian" {
  try {
    if (fs.existsSync("/etc/alpine-release")) {
      return "musl";
    }
    const report =
      typeof (process as any).report?.getReport === "function"
        ? (process as any).report.getReport()
        : null;
    if (report && report.header && !report.header.glibcVersionRuntime) {
      return "musl";
    }
  } catch {
    // default to debian/glibc
  }
  return "debian";
}

export function findMatchingNativeEngineFile(
  files: string[],
  targetPlatform: NodeJS.Platform = process.platform,
  targetArch: string = process.arch,
  linuxFamilyOverride?: "musl" | "debian"
): string | null {
  if (targetPlatform === "darwin") {
    if (targetArch === "arm64") {
      return files.find((f) => f === "libquery_engine-darwin-arm64.dylib.node") || null;
    }
    if (targetArch === "x64") {
      return files.find((f) => f === "libquery_engine-darwin.dylib.node") || null;
    }
    return null;
  }

  if (targetPlatform === "linux") {
    const family = linuxFamilyOverride || detectLinuxFamily();
    if (family === "musl") {
      if (targetArch === "arm64") {
        return (
          files.find(
            (f) =>
              f.startsWith("libquery_engine-linux-musl-arm64") &&
              f.endsWith(".so.node")
          ) || null
        );
      }
      if (targetArch === "x64") {
        return (
          files.find(
            (f) =>
              f.startsWith("libquery_engine-linux-musl") &&
              !f.includes("arm64") &&
              f.endsWith(".so.node")
          ) || null
        );
      }
      return null;
    }

    // Debian / glibc / RHEL
    if (targetArch === "arm64") {
      return (
        files.find(
          (f) =>
            (f.startsWith("libquery_engine-linux-arm64-") ||
              f.startsWith("libquery_engine-debian-arm64-") ||
              f.startsWith("libquery_engine-rhel-arm64-")) &&
            f.endsWith(".so.node")
        ) || null
      );
    }
    if (targetArch === "x64") {
      return (
        files.find(
          (f) =>
            (f.startsWith("libquery_engine-debian-openssl-") ||
              f.startsWith("libquery_engine-rhel-openssl-")) &&
            !f.includes("arm64") &&
            f.endsWith(".so.node")
        ) || null
      );
    }
    return null;
  }

  if (targetPlatform === "win32") {
    if (targetArch === "x64" || targetArch === "arm64") {
      return (
        files.find(
          (f) => f.startsWith("query_engine-windows") && f.endsWith(".dll.node")
        ) || null
      );
    }
    return null;
  }

  return null;
}

export function hasNativeEngineForCurrentPlatform(
  pgClientDir: string,
  targetPlatform: NodeJS.Platform = process.platform,
  targetArch: string = process.arch,
  linuxFamilyOverride?: "musl" | "debian"
): boolean {
  if (!fs.existsSync(pgClientDir)) return false;
  try {
    const files = fs.readdirSync(pgClientDir);
    return (
      findMatchingNativeEngineFile(
        files,
        targetPlatform,
        targetArch,
        linuxFamilyOverride
      ) !== null
    );
  } catch {
    return false;
  }
}

export function isPostgresPrismaClientCurrent(
  rootDir: string = process.cwd(),
  targetPlatform: NodeJS.Platform = process.platform,
  targetArch: string = process.arch,
  linuxFamilyOverride?: "musl" | "debian"
): boolean {
  const schemaPath = path.resolve(rootDir, "prisma", "schema.prisma");
  const pgClientDir = path.resolve(rootDir, "server", "generated", "prisma-postgres");
  const indexJsPath = path.join(pgClientDir, "index.js");
  const metaPath = path.join(pgClientDir, ".generation-meta.json");

  if (!fs.existsSync(indexJsPath) || !fs.existsSync(metaPath)) {
    return false;
  }

  let files: string[] = [];
  try {
    files = fs.readdirSync(pgClientDir);
  } catch {
    return false;
  }

  const matchedEngine = findMatchingNativeEngineFile(
    files,
    targetPlatform,
    targetArch,
    linuxFamilyOverride
  );
  if (!matchedEngine) {
    return false;
  }

  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8")) as GenerationMeta;
    const expectedFamily =
      targetPlatform === "linux"
        ? linuxFamilyOverride || detectLinuxFamily()
        : undefined;

    if (meta.platform !== targetPlatform || meta.arch !== targetArch) {
      return false;
    }
    if (targetPlatform === "linux" && meta.linuxFamily && meta.linuxFamily !== expectedFamily) {
      return false;
    }
    if (meta.engineFile && meta.engineFile !== matchedEngine) {
      return false;
    }
    if (fs.existsSync(schemaPath)) {
      const currentHash = computeCanonicalSchemaHash(schemaPath);
      if (meta.schemaHash !== currentHash) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const int32 = new Int32Array(sab);
  Atomics.wait(int32, 0, 0, ms);
}

export interface GenerationLockPayload {
  pid: number;
  token: string;
  startedAt: number;
}

export interface GenerationLockOptions {
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  malformedLockGraceMs?: number;
  ownerToken?: string;
  isPidAlive?: (pid: number) => boolean;
}

export function isProcessAlive(pid: number): boolean {
  if (!pid || isNaN(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

export function readGenerationLockInfo(lockPath: string): {
  exists: boolean;
  ino?: number;
  mtimeMs?: number;
  raw?: string;
  payload?: GenerationLockPayload;
  malformed?: boolean;
} {
  try {
    const stat = fs.statSync(lockPath);
    const raw = fs.readFileSync(lockPath, "utf-8");
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.pid === "number" &&
        typeof parsed.token === "string" &&
        parsed.token.length > 0 &&
        typeof parsed.startedAt === "number"
      ) {
        return {
          exists: true,
          ino: stat.ino,
          mtimeMs: stat.mtimeMs,
          raw,
          payload: parsed as GenerationLockPayload,
          malformed: false,
        };
      }
    } catch {
      // fall through to malformed
    }
    return {
      exists: true,
      ino: stat.ino,
      mtimeMs: stat.mtimeMs,
      raw,
      malformed: true,
    };
  } catch (err: any) {
    if (err?.code === "ENOENT") {
      return { exists: false };
    }
    return { exists: true, malformed: true };
  }
}

/**
 * Releases the generation lock file ONLY if it is currently owned by `expectedToken`.
 * Never deletes another process's or another caller's lock.
 */
export function releaseGenerationLockIfOwned(
  lockPath: string,
  expectedToken: string
): boolean {
  if (!expectedToken) return false;
  try {
    const info = readGenerationLockInfo(lockPath);
    if (!info.exists || !info.payload) {
      return false;
    }
    if (info.payload.token !== expectedToken) {
      return false;
    }
    // Verify inode hasn't changed right before unlinking
    const currentStat = fs.statSync(lockPath);
    if (info.ino !== undefined && currentStat.ino !== info.ino) {
      return false;
    }
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely evicts an abandoned lock (whose owner PID is no longer alive, or a malformed lock
 * older than the grace window) using atomic rename + verification so a concurrent caller
 * that just acquired a new lock can never have its live lock deleted.
 */
function tryEvictAbandonedLock(
  lockPath: string,
  observedInfo: ReturnType<typeof readGenerationLockInfo>,
  checkAlive: (pid: number) => boolean
): boolean {
  if (!observedInfo.exists) return false;
  const trashPath = `${lockPath}.evict-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  try {
    const currentInfo = readGenerationLockInfo(lockPath);
    if (!currentInfo.exists) return true;
    if (
      observedInfo.ino !== undefined &&
      currentInfo.ino !== undefined &&
      currentInfo.ino !== observedInfo.ino
    ) {
      return false;
    }
    if (
      observedInfo.payload &&
      currentInfo.payload &&
      currentInfo.payload.token !== observedInfo.payload.token
    ) {
      return false;
    }
    if (currentInfo.payload && checkAlive(currentInfo.payload.pid)) {
      // Owner is alive — never evict a live owner's lock
      return false;
    }

    fs.renameSync(lockPath, trashPath);

    // Double-check the renamed file in case a brand-new live lock was created in the microsecond before rename
    try {
      const movedInfo = readGenerationLockInfo(trashPath);
      if (movedInfo.payload && checkAlive(movedInfo.payload.pid)) {
        // Restore immediately if it belongs to a live process
        try {
          fs.linkSync(trashPath, lockPath);
        } catch {
          try {
            if (!fs.existsSync(lockPath)) {
              fs.renameSync(trashPath, lockPath);
              return false;
            }
          } catch {
            // ignore
          }
        }
        fs.rmSync(trashPath, { force: true });
        return false;
      }
    } catch {
      // ignore inspection error on trashPath
    }

    fs.rmSync(trashPath, { force: true });
    return true;
  } catch {
    try {
      if (fs.existsSync(trashPath)) {
        fs.rmSync(trashPath, { force: true });
      }
    } catch {
      // ignore cleanup error
    }
    return false;
  }
}

function tryAcquireLockAtomically(
  lockPath: string,
  payload: GenerationLockPayload
): boolean {
  const serialized = JSON.stringify(payload);
  const tempLockPath = `${lockPath}.tmp-${payload.pid}-${crypto.randomBytes(8).toString("hex")}`;
  try {
    fs.writeFileSync(tempLockPath, serialized, { encoding: "utf-8", flag: "wx" });
    try {
      fs.linkSync(tempLockPath, lockPath);
      return true;
    } catch (linkErr: any) {
      if (linkErr?.code === "EEXIST") {
        return false;
      }
      // Fallback for filesystems that do not support hardlinks
      if (
        linkErr?.code === "EPERM" ||
        linkErr?.code === "EXDEV" ||
        linkErr?.code === "ENOSYS" ||
        linkErr?.code === "EACCES"
      ) {
        const fd = fs.openSync(lockPath, "wx");
        try {
          fs.writeFileSync(fd, serialized, "utf-8");
        } finally {
          fs.closeSync(fd);
        }
        return true;
      }
      throw linkErr;
    }
  } catch (err: any) {
    if (err?.code === "EEXIST") {
      return false;
    }
    throw err;
  } finally {
    try {
      if (fs.existsSync(tempLockPath)) {
        fs.unlinkSync(tempLockPath);
      }
    } catch {
      // ignore temp file cleanup error
    }
  }
}

export function withGenerationLock<T>(
  lockPath: string,
  fn: (lockPayload: GenerationLockPayload) => T,
  options?: GenerationLockOptions
): T {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const waitStart = Date.now();
  const waitTimeoutMs = options?.waitTimeoutMs ?? 90000;
  const pollIntervalMs = options?.pollIntervalMs ?? 75;
  const malformedLockGraceMs = options?.malformedLockGraceMs ?? 2000;
  const checkAlive = options?.isPidAlive ?? isProcessAlive;
  const ownerToken =
    options?.ownerToken ||
    `${process.pid}-${Date.now()}-${crypto.randomBytes(12).toString("hex")}`;

  let acquiredPayload: GenerationLockPayload | null = null;

  while (acquiredPayload === null) {
    const candidatePayload: GenerationLockPayload = {
      pid: process.pid,
      token: ownerToken,
      startedAt: Date.now(),
    };

    if (tryAcquireLockAtomically(lockPath, candidatePayload)) {
      acquiredPayload = candidatePayload;
      break;
    }

    // Lock exists — inspect current owner without ever evicting a live owner process
    const info = readGenerationLockInfo(lockPath);
    if (!info.exists) {
      continue;
    }

    if (info.payload) {
      const ownerAlive = checkAlive(info.payload.pid);
      if (!ownerAlive) {
        // Owner process has exited — safely evict the abandoned lock if unchanged and retry immediately
        if (tryEvictAbandonedLock(lockPath, info, checkAlive)) {
          continue;
        }
      }
    } else if (info.malformed) {
      const lockFileAge =
        info.mtimeMs !== undefined ? Date.now() - info.mtimeMs : malformedLockGraceMs + 1;
      if (lockFileAge >= malformedLockGraceMs) {
        if (tryEvictAbandonedLock(lockPath, info, checkAlive)) {
          continue;
        }
      }
    }

    // Owner is still alive (or lock is being initialized within grace period).
    // Check caller's wait timeout — never delete a live owner's lock on timeout!
    const waitedMs = Date.now() - waitStart;
    if (waitedMs >= waitTimeoutMs) {
      const holderDesc = info.payload
        ? `held by live PID ${info.payload.pid} (token ${info.payload.token}, age ${Date.now() - info.payload.startedAt}ms)`
        : "held by an active or initializing lock file";
      throw new Error(
        `Timed out after ${waitedMs}ms waiting for PostgreSQL Prisma client generation lock at ${lockPath} (${holderDesc})`
      );
    }

    sleepSync(Math.min(pollIntervalMs, Math.max(1, waitTimeoutMs - waitedMs)));
  }

  try {
    return fn(acquiredPayload);
  } finally {
    releaseGenerationLockIfOwned(lockPath, ownerToken);
  }
}

export function getPostgresGenerationLockPath(rootDir: string = process.cwd()): string {
  return path.resolve(rootDir, "server", "generated", ".prisma-postgres-gen.lock");
}

export function generatePostgresPrismaClient(options?: {
  force?: boolean;
  quiet?: boolean;
  rootDir?: string;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  lockOptions?: GenerationLockOptions;
  execGenerator?: (tempSchemaPath: string, stagingDir: string) => void;
}): void {
  const rootDir = options?.rootDir || process.cwd();
  const force = Boolean(options?.force);
  const quiet = Boolean(options?.quiet);

  if (!force && isPostgresPrismaClientCurrent(rootDir)) {
    if (!quiet) {
      console.log(
        `✅ PostgreSQL Prisma client (server/generated/prisma-postgres) is already up to date for ${process.platform}/${process.arch}.`
      );
    }
    return;
  }

  const generatedParentDir = path.resolve(rootDir, "server", "generated");
  const lockPath = getPostgresGenerationLockPath(rootDir);

  withGenerationLock(
    lockPath,
    () => {
      // Re-check freshness after acquiring the lock so concurrent callers do not duplicate work
      if (!force && isPostgresPrismaClientCurrent(rootDir)) {
        if (!quiet) {
          console.log(
            `✅ PostgreSQL Prisma client (server/generated/prisma-postgres) is already up to date for ${process.platform}/${process.arch}.`
          );
        }
        return;
      }

    const schemaPath = path.resolve(rootDir, "prisma", "schema.prisma");
    if (!fs.existsSync(schemaPath)) {
      throw new Error(`Prisma schema file not found at: ${schemaPath}`);
    }

    const pgClientDir = path.join(generatedParentDir, "prisma-postgres");
    const uniqueSuffix = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const stagingDir = path.join(generatedParentDir, `.prisma-postgres-staging-${uniqueSuffix}`);
    const backupDir = path.join(generatedParentDir, `.prisma-postgres-backup-${uniqueSuffix}`);
    const tempSchemaPath = path.resolve(rootDir, "prisma", `.schema.pg-client-${uniqueSuffix}.prisma`);

    const schemaHash = computeCanonicalSchemaHash(schemaPath);
    const rawSchema = fs.readFileSync(schemaPath, "utf-8");

    // Relative output path from prisma/ directory to the staging directory
    const relativeStagingOutput = path
      .relative(path.dirname(schemaPath), stagingDir)
      .split(path.sep)
      .join("/");

    const pgSchemaContent = postgresNativeTypes(rawSchema)
      .replace(
        /generator\s+client\s*\{[\s\S]*?\}/,
        `generator client {\n  provider = "prisma-client-js"\n  output   = "${relativeStagingOutput}"\n}`
      )
      .replace(
        /datasource\s+db\s*\{[\s\S]*?\}/,
        `datasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}`
      );

    fs.mkdirSync(generatedParentDir, { recursive: true });
    fs.writeFileSync(tempSchemaPath, pgSchemaContent, "utf-8");

    try {
      if (!quiet) {
        console.log(
          `📦 Generating PostgreSQL Prisma client for ${process.platform}/${process.arch} into staging directory...`
        );
      }

      if (options?.execGenerator) {
        options.execGenerator(tempSchemaPath, stagingDir);
      } else {
        const localPrismaBin = path.resolve(
          rootDir,
          "node_modules",
          ".bin",
          process.platform === "win32" ? "prisma.cmd" : "prisma"
        );
        if (fs.existsSync(localPrismaBin)) {
          execFileSync(localPrismaBin, ["generate", `--schema=${tempSchemaPath}`], {
            cwd: rootDir,
            stdio: quiet ? "pipe" : "inherit",
          });
        } else {
          execSync(`npx prisma generate --schema="${tempSchemaPath}"`, {
            cwd: rootDir,
            stdio: quiet ? "pipe" : "inherit",
          });
        }
      }

      const stagingIndexJs = path.join(stagingDir, "index.js");
      if (!fs.existsSync(stagingIndexJs)) {
        throw new Error(`Staged Prisma generation did not produce index.js in ${stagingDir}`);
      }

      const stagedFiles = fs.readdirSync(stagingDir);
      const matchedEngine = findMatchingNativeEngineFile(stagedFiles);
      if (!matchedEngine) {
        throw new Error(
          `Staged Prisma generation did not produce a native query engine for ${process.platform}/${process.arch} in ${stagingDir}`
        );
      }

      const meta: GenerationMeta = {
        platform: process.platform,
        arch: process.arch,
        ...(process.platform === "linux" ? { linuxFamily: detectLinuxFamily() } : {}),
        engineFile: matchedEngine,
        schemaHash,
        generatedAt: new Date().toISOString(),
      };

      fs.writeFileSync(
        path.join(stagingDir, ".generation-meta.json"),
        JSON.stringify(meta, null, 2) + "\n",
        "utf-8"
      );

      // Atomic swap: move existing pgClientDir to backupDir, move stagingDir to pgClientDir, then remove backupDir
      let hadExisting = false;
      if (fs.existsSync(pgClientDir)) {
        fs.renameSync(pgClientDir, backupDir);
        hadExisting = true;
      }
      try {
        fs.renameSync(stagingDir, pgClientDir);
      } catch (swapErr) {
        if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(pgClientDir)) {
          fs.renameSync(backupDir, pgClientDir);
        }
        throw swapErr;
      }

      if (hadExisting && fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }

      if (!quiet) {
        console.log(
          `✅ PostgreSQL Prisma client generated atomically for ${process.platform}/${process.arch} (${matchedEngine}, schema SHA-256: ${schemaHash.slice(0, 12)}...).`
        );
      }
    } finally {
      if (fs.existsSync(tempSchemaPath)) {
        fs.rmSync(tempSchemaPath, { force: true });
      }
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    }
    },
    {
      ...options?.lockOptions,
      waitTimeoutMs: options?.lockOptions?.waitTimeoutMs ?? options?.waitTimeoutMs,
      pollIntervalMs: options?.lockOptions?.pollIntervalMs ?? options?.pollIntervalMs,
    }
  );
}

export function ensurePlatformNativePostgresClient(rootDir: string = process.cwd()): boolean {
  if (isPostgresPrismaClientCurrent(rootDir)) {
    return true;
  }

  const schemaPath = path.resolve(rootDir, "prisma", "schema.prisma");
  if (!fs.existsSync(schemaPath)) {
    return false;
  }

  try {
    generatePostgresPrismaClient({ force: false, quiet: true, rootDir });
  } catch {
    // If generation fails (e.g. read-only container without prisma CLI), return current validity state
  }

  return isPostgresPrismaClientCurrent(rootDir);
}

if (process.argv[1] && process.argv[1].includes("generate-postgres-client")) {
  const args = process.argv.slice(2);
  const ifNeeded = args.includes("--if-needed");
  const quiet = args.includes("--quiet");
  generatePostgresPrismaClient({ force: !ifNeeded, quiet });
}

// Preserve PostgreSQL microseconds without adding provider-only native types to SQLite.
export function postgresNativeTypes(schema: string) {
  return schema.replaceAll(" // @pgTimestamp6", " @db.Timestamp(6)");
}
