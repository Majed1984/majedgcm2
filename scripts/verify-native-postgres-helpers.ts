#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 — Native PostgreSQL Verification Helper Utilities
// Shared by scripts/verify-native-postgres.sh and automated regression tests.
// Provides portable SHA-256 manifest verification, validated runtime secret
// generation (against server/init-env.ts validateProductionSecret), dynamic
// port allocation, and isolated historical Revision 8 M7 migration tree assembly.
// ==============================================================================

import crypto from "crypto";
import fs from "fs";
import net from "net";
import path from "path";
import childProcess from "child_process";
import { validateProductionSecret } from "../server/lib/production-secrets";

export interface MigrationManifestEntry {
  id: string;
  name: string;
  sha256: string;
}

export interface MigrationChecksumManifest {
  manifestVersion: number;
  description: string;
  migrations: MigrationManifestEntry[];
  historicalMigrationCompatibility: {
    migrationName: string;
    authenticRevision8Sha256: string;
    currentRepositorySha256: string;
    prerequisiteMigrations: string[];
    requiredForwardMigrations: string[];
  };
}

export function sha256File(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function loadMigrationManifest(rootDir: string = process.cwd()): MigrationChecksumManifest {
  const manifestPath = path.resolve(rootDir, "prisma", "migrations-checksum-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Migration checksum manifest not found at ${manifestPath}`);
  }
  return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as MigrationChecksumManifest;
}

export function verifyMigrationManifest(rootDir: string = process.cwd()): {
  ok: boolean;
  checkedCount: number;
  errors: string[];
  checksums: Record<string, string>;
} {
  const manifest = loadMigrationManifest(rootDir);
  const migrationsRoot = path.resolve(rootDir, "prisma", "migrations");
  const errors: string[] = [];
  const checksums: Record<string, string> = {};

  if (!fs.existsSync(migrationsRoot)) {
    return {
      ok: false,
      checkedCount: 0,
      errors: [`Migrations directory not found: ${migrationsRoot}`],
      checksums,
    };
  }

  const diskDirs = fs
    .readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const manifestNames = manifest.migrations.map((m) => m.name).sort();

  for (const diskName of diskDirs) {
    if (!manifestNames.includes(diskName)) {
      errors.push(`Unexpected unmanifested migration directory on disk: ${diskName}`);
    }
  }

  for (const entry of manifest.migrations) {
    const sqlPath = path.join(migrationsRoot, entry.name, "migration.sql");
    if (!fs.existsSync(sqlPath)) {
      errors.push(`Missing migration SQL for ${entry.id} (${entry.name}): ${sqlPath}`);
      continue;
    }
    const actualSha = sha256File(sqlPath);
    checksums[entry.name] = actualSha;
    if (actualSha !== entry.sha256) {
      errors.push(
        `Checksum mismatch for ${entry.id} (${entry.name}): expected ${entry.sha256}, got ${actualSha}`
      );
    }
  }

  return {
    ok: errors.length === 0,
    checkedCount: Object.keys(checksums).length,
    errors,
    checksums,
  };
}

export const LEGACY_M6_FIXTURE_RELATIVE_PATH = path.join(
  "scripts",
  "fixtures",
  "historical-m6-legacy-seed.sql"
);

export const BUNDLED_HISTORICAL_M7_RELATIVE_PATH = path.join(
  "tests",
  "fixtures",
  "historical",
  "revision-8-m7.sql"
);

export function getLegacyM6FixturePath(rootDir: string = process.cwd()): string {
  const fixturePath = path.resolve(rootDir, LEGACY_M6_FIXTURE_RELATIVE_PATH);
  if (!fs.existsSync(fixturePath)) {
    throw new Error(`Legacy M6 fixture SQL not found at ${fixturePath}`);
  }
  return fixturePath;
}

export function readLegacyM6FixtureSql(rootDir: string = process.cwd()): string {
  return fs.readFileSync(getLegacyM6FixturePath(rootDir), "utf8");
}

export function getBundledHistoricalM7Path(rootDir: string = process.cwd()): string {
  return path.resolve(rootDir, BUNDLED_HISTORICAL_M7_RELATIVE_PATH);
}

export interface HistoricalM7Resolution {
  found: boolean;
  path: string | null;
  source: "explicit" | "bundled-fixture" | "none";
  valid: boolean;
  actualSha256: string;
  expectedSha256: string;
  currentRepoSha256: string;
  migrationName: string;
  error?: string;
}

/**
 * Resolves the historical Revision 8 M7 SQL path from an explicit caller path
 * (HISTORICAL_M7_SQL_PATH) or the bundled fixture location
 * (tests/fixtures/historical/revision-8-m7.sql), and validates its SHA-256
 * strictly against prisma/migrations-checksum-manifest.json before any DB use.
 */
export function resolveAndVerifyHistoricalM7(
  explicitPath?: string,
  rootDir: string = process.cwd()
): HistoricalM7Resolution {
  const manifest = loadMigrationManifest(rootDir);
  const {
    migrationName,
    authenticRevision8Sha256: expectedSha256,
    currentRepositorySha256: currentRepoSha256,
  } = manifest.historicalMigrationCompatibility;

  const trimmedExplicit = (explicitPath || "").trim();
  if (trimmedExplicit) {
    const resolvedExplicit = path.resolve(rootDir, trimmedExplicit);
    const check = verifyAuthenticHistoricalM7File(resolvedExplicit, rootDir);
    return {
      found: fs.existsSync(resolvedExplicit),
      path: resolvedExplicit,
      source: "explicit",
      valid: check.valid,
      actualSha256: check.actualSha256,
      expectedSha256,
      currentRepoSha256,
      migrationName,
      ...(check.error ? { error: check.error } : {}),
    };
  }

  const bundledPath = getBundledHistoricalM7Path(rootDir);
  if (fs.existsSync(bundledPath)) {
    const check = verifyAuthenticHistoricalM7File(bundledPath, rootDir);
    return {
      found: true,
      path: bundledPath,
      source: "bundled-fixture",
      valid: check.valid,
      actualSha256: check.actualSha256,
      expectedSha256,
      currentRepoSha256,
      migrationName,
      ...(check.error ? { error: check.error } : {}),
    };
  }

  return {
    found: false,
    path: null,
    source: "none",
    valid: false,
    actualSha256: "",
    expectedSha256,
    currentRepoSha256,
    migrationName,
    error: `Authentic Revision 8 M7 SQL not supplied via HISTORICAL_M7_SQL_PATH and not present at ${BUNDLED_HISTORICAL_M7_RELATIVE_PATH}.`,
  };
}

export function generateValidatedRuntimeSecrets(): {
  jwtSecret: string;
  cronSecret: string;
  bootstrapSetupToken: string;
} {
  const mintOne = (name: string): string => {
    for (let attempt = 0; attempt < 32; attempt++) {
      // 48 random bytes -> 64 high-entropy base64url chars with strong diversity
      const candidate = crypto.randomBytes(48).toString("base64url");
      if (validateProductionSecret(name, candidate) === null) {
        return candidate;
      }
    }
    throw new Error(`Failed to generate a validated ${name} after 32 attempts`);
  };

  const mintDistinct = (name: string, forbidden: Set<string>): string => {
    for (let attempt = 0; attempt < 16; attempt++) {
      const value = mintOne(name);
      if (!forbidden.has(value)) {
        forbidden.add(value);
        return value;
      }
    }
    throw new Error(`Generated ${name} collided with existing runtime secret`);
  };

  const used = new Set<string>();
  const jwtSecret = mintDistinct("JWT_SECRET", used);
  const cronSecret = mintDistinct("CRON_SECRET", used);
  const bootstrapSetupToken = mintDistinct("INITIAL_ADMIN_SETUP_TOKEN", used);
  return { jwtSecret, cronSecret, bootstrapSetupToken };
}

export function allocateEphemeralPort(host: string = "127.0.0.1"): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate ephemeral TCP port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export function verifyAuthenticHistoricalM7File(
  historicalM7Path: string,
  rootDir: string = process.cwd()
): { valid: boolean; actualSha256: string; expectedSha256: string; error?: string } {
  const manifest = loadMigrationManifest(rootDir);
  const expectedSha256 = manifest.historicalMigrationCompatibility.authenticRevision8Sha256;

  if (!historicalM7Path || !fs.existsSync(historicalM7Path)) {
    return {
      valid: false,
      actualSha256: "",
      expectedSha256,
      error: `Historical M7 SQL file does not exist: ${historicalM7Path || "(empty)"}`,
    };
  }

  const stat = fs.statSync(historicalM7Path);
  if (!stat.isFile() || stat.size === 0) {
    return {
      valid: false,
      actualSha256: "",
      expectedSha256,
      error: `Historical M7 SQL path is not a non-empty regular file: ${historicalM7Path}`,
    };
  }

  const actualSha256 = sha256File(historicalM7Path);
  if (actualSha256 !== expectedSha256) {
    return {
      valid: false,
      actualSha256,
      expectedSha256,
      error: `Historical M7 SHA-256 mismatch: expected authentic Revision 8 ${expectedSha256}, got ${actualSha256}. Refusing to proceed.`,
    };
  }

  return { valid: true, actualSha256, expectedSha256 };
}

/**
 * Builds an isolated Prisma workspace directory containing:
 * - A PostgreSQL schema generated via scripts/prepare-prod-schema.ts --output ... --no-generate
 * - prisma/migrations/migration_lock.toml
 * - Prerequisite migrations M1-M6 (copied verbatim from repository)
 * - Optional authentic Revision 8 M7 (ONLY after strict SHA-256 verification)
 * - Optional M8 (for rehearsing the M8 -> M10 starting state)
 */
export function buildIsolatedHistoricalPrismaTree(options: {
  destDir: string;
  stage: "m1_to_m6" | "m1_to_m7_historical" | "m1_to_m8_historical";
  historicalM7Path?: string;
  rootDir?: string;
}): {
  schemaPath: string;
  migrationsDir: string;
  includedMigrations: string[];
} {
  const rootDir = options.rootDir || process.cwd();
  const manifest = loadMigrationManifest(rootDir);
  if (!["m1_to_m6", "m1_to_m7_historical", "m1_to_m8_historical"].includes(options.stage)) {
    throw new Error(`Unsupported historical migration stage: ${options.stage}`);
  }
  // Reject invalid input before removing destination evidence or invoking generators.
  if (options.stage !== "m1_to_m6") {
    const check = verifyAuthenticHistoricalM7File(options.historicalM7Path || "", rootDir);
    if (!check.valid) throw new Error(check.error || "Invalid historical M7 SQL file");
  }
  const repoMigrationsRoot = path.resolve(rootDir, "prisma", "migrations");
  const destPrismaDir = path.resolve(options.destDir, "prisma");
  const destMigrationsDir = path.join(destPrismaDir, "migrations");
  const destSchemaPath = path.join(destPrismaDir, "schema.prisma");

  fs.rmSync(destPrismaDir, { recursive: true, force: true });
  fs.mkdirSync(destMigrationsDir, { recursive: true });

  // Copy migration_lock.toml
  const lockSrc = path.join(repoMigrationsRoot, "migration_lock.toml");
  if (fs.existsSync(lockSrc)) {
    fs.copyFileSync(lockSrc, path.join(destMigrationsDir, "migration_lock.toml"));
  } else {
    fs.writeFileSync(
      path.join(destMigrationsDir, "migration_lock.toml"),
      'provider = "postgresql"\n',
      "utf8"
    );
  }

  // Generate PostgreSQL schema via repository's supported prepare-prod-schema.ts
  const prepareScript = path.resolve(rootDir, "scripts", "prepare-prod-schema.ts");
  childProcess.execFileSync(
    process.execPath,
    ["--import", "tsx", prepareScript, "--output", destSchemaPath, "--no-generate"],
    { cwd: rootDir, stdio: "pipe" }
  );

  const includedMigrations: string[] = [];

  // 1. Copy M1-M6 verbatim
  for (const prereq of manifest.historicalMigrationCompatibility.prerequisiteMigrations) {
    const srcSql = path.join(repoMigrationsRoot, prereq, "migration.sql");
    const dstDir = path.join(destMigrationsDir, prereq);
    fs.mkdirSync(dstDir, { recursive: true });
    fs.copyFileSync(srcSql, path.join(dstDir, "migration.sql"));
    includedMigrations.push(prereq);
  }

  // 2. Include authentic Revision 8 M7 if requested (strict hash check required)
  if (options.stage === "m1_to_m7_historical" || options.stage === "m1_to_m8_historical") {
    const check = verifyAuthenticHistoricalM7File(options.historicalM7Path || "", rootDir);
    if (!check.valid) {
      throw new Error(check.error || "Invalid historical M7 SQL file");
    }
    const m7Name = manifest.historicalMigrationCompatibility.migrationName;
    const m7Dir = path.join(destMigrationsDir, m7Name);
    fs.mkdirSync(m7Dir, { recursive: true });
    fs.copyFileSync(options.historicalM7Path!, path.join(m7Dir, "migration.sql"));
    includedMigrations.push(m7Name);
  }

  // 3. Optionally include M8 for M8 -> M10 upgrade rehearsal
  if (options.stage === "m1_to_m8_historical") {
    const m8Name = manifest.historicalMigrationCompatibility.requiredForwardMigrations[0];
    const srcM8 = path.join(repoMigrationsRoot, m8Name, "migration.sql");
    const m8Dir = path.join(destMigrationsDir, m8Name);
    fs.mkdirSync(m8Dir, { recursive: true });
    fs.copyFileSync(srcM8, path.join(m8Dir, "migration.sql"));
    includedMigrations.push(m8Name);
  }

  return {
    schemaPath: destSchemaPath,
    migrationsDir: destMigrationsDir,
    includedMigrations,
  };
}

/**
 * Builds a disposable tampered copy of prisma/migrations (appending a harmless SQL
 * comment to M7 inside the disposable directory only) so Gate 1 can mount it read-only
 * into an ephemeral production container and prove /ready fails closed with 503
 * (inventoryValid=false) on checksum drift without ever touching the repository files.
 */
export function buildInvalidMigrationInventoryDir(
  destDir: string,
  rootDir: string = process.cwd()
): { migrationsDir: string; tamperedMigration: string } {
  const manifest = loadMigrationManifest(rootDir);
  const repoMigrationsRoot = path.resolve(rootDir, "prisma", "migrations");
  const destMigrationsDir = path.resolve(destDir);

  fs.rmSync(destMigrationsDir, { recursive: true, force: true });
  fs.mkdirSync(destMigrationsDir, { recursive: true });

  const lockSrc = path.join(repoMigrationsRoot, "migration_lock.toml");
  if (fs.existsSync(lockSrc)) {
    fs.copyFileSync(lockSrc, path.join(destMigrationsDir, "migration_lock.toml"));
  }

  for (const entry of manifest.migrations) {
    const srcSql = path.join(repoMigrationsRoot, entry.name, "migration.sql");
    const dstDir = path.join(destMigrationsDir, entry.name);
    fs.mkdirSync(dstDir, { recursive: true });
    fs.copyFileSync(srcSql, path.join(dstDir, "migration.sql"));
  }

  const targetMigration = manifest.historicalMigrationCompatibility.migrationName;
  const tamperedSqlPath = path.join(destMigrationsDir, targetMigration, "migration.sql");
  fs.appendFileSync(
    tamperedSqlPath,
    "\n-- intentional disposable checksum drift for Gate 1 invalid-inventory check\n",
    "utf8"
  );

  return {
    migrationsDir: destMigrationsDir,
    tamperedMigration: targetMigration,
  };
}

async function runCli() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd) return;

  switch (cmd) {
    case "verify-manifest": {
      const res = verifyMigrationManifest();
      if (!res.ok) {
        console.error("ERROR: Migration checksum manifest verification FAILED:");
        for (const e of res.errors) console.error(`  - ${e}`);
        process.exit(1);
      }
      console.log(`OK: Verified all ${res.checkedCount} migration SQL files against prisma/migrations-checksum-manifest.json.`);
      break;
    }
    case "generate-secrets": {
      const { jwtSecret, cronSecret, bootstrapSetupToken } = generateValidatedRuntimeSecrets();
      // Print as JSON so caller parses without shell-escaping surprises
      process.stdout.write(JSON.stringify({ jwtSecret, cronSecret, bootstrapSetupToken }) + "\n");
      break;
    }
    case "allocate-port": {
      const port = await allocateEphemeralPort();
      process.stdout.write(String(port) + "\n");
      break;
    }
    case "legacy-fixture-path": {
      process.stdout.write(getLegacyM6FixturePath() + "\n");
      break;
    }
    case "manifest-compatibility-info": {
      const manifest = loadMigrationManifest();
      process.stdout.write(JSON.stringify(manifest.historicalMigrationCompatibility) + "\n");
      break;
    }
    case "resolve-historical-m7": {
      const explicitPath = rest[0] || "";
      const resolved = resolveAndVerifyHistoricalM7(explicitPath);
      process.stdout.write(JSON.stringify(resolved) + "\n");
      break;
    }
    case "build-invalid-inventory": {
      const [destDir] = rest;
      if (!destDir) {
        console.error("Usage: build-invalid-inventory <destDir>");
        process.exit(1);
      }
      const built = buildInvalidMigrationInventoryDir(destDir);
      process.stdout.write(JSON.stringify(built) + "\n");
      break;
    }
    case "verify-historical-m7": {
      const target = rest[0] || "";
      const res = verifyAuthenticHistoricalM7File(target);
      if (!res.valid) {
        console.error(`ERROR: ${res.error}`);
        process.exit(1);
      }
      console.log(`OK: Authentic Revision 8 M7 SQL verified (${res.actualSha256}).`);
      break;
    }
    case "build-historical-tree": {
      const [destDir, stage, historicalM7Path] = rest;
      if (!destDir || !stage) {
        console.error("Usage: build-historical-tree <destDir> <m1_to_m6|m1_to_m7_historical|m1_to_m8_historical> [historicalM7Path]");
        process.exit(1);
      }
      const built = buildIsolatedHistoricalPrismaTree({
        destDir,
        stage: stage as "m1_to_m6" | "m1_to_m7_historical" | "m1_to_m8_historical",
        historicalM7Path,
      });
      process.stdout.write(JSON.stringify(built) + "\n");
      break;
    }
    default:
      console.error(`Unknown helper command: ${cmd}`);
      process.exit(1);
  }
}

if (process.argv[1] && process.argv[1].includes("verify-native-postgres-helpers")) {
  runCli().catch((err) => {
    console.error("Helper error:", err?.message || err);
    process.exit(1);
  });
}
