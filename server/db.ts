import { installProjectAccess } from "./services/project-access";
import { getPreviewDbRecoveryState } from "./init-env";
import path from "path";
import fs from "fs";
import { createRequire } from "module";
import { PrismaClient } from "@prisma/client";
import { ensurePlatformNativePostgresClient } from "../scripts/generate-postgres-client";

declare global {
  // eslint-disable-next-line no-var
  var __prismaClient: PrismaClient | undefined;
}

export function resolveSqliteDbFilePath(rawUrl?: string): string {
  const raw = (rawUrl || process.env.DATABASE_URL || "file:./dev.db").trim();
  const withoutScheme = raw.replace(/^file:/i, "").replace(/^sqlite:\/\//i, "");
  const cleanPath = withoutScheme.split("?")[0].trim();

  const prismaDevDb = path.resolve(process.cwd(), "prisma", "dev.db");
  const rootDevDb = path.resolve(process.cwd(), "dev.db");

  if (
    !cleanPath ||
    cleanPath === "./dev.db" ||
    cleanPath === "dev.db" ||
    cleanPath === "./prisma/dev.db" ||
    cleanPath === "prisma/dev.db"
  ) {
    if (!fs.existsSync(prismaDevDb) && fs.existsSync(rootDevDb)) {
      return rootDevDb;
    }
    return prismaDevDb;
  }

  if (path.isAbsolute(cleanPath)) {
    return cleanPath;
  }

  const cwdCandidate = path.resolve(process.cwd(), cleanPath);
  const prismaCandidate = path.resolve(process.cwd(), "prisma", cleanPath);
  if (!fs.existsSync(cwdCandidate) && fs.existsSync(prismaCandidate)) {
    return prismaCandidate;
  }
  return cwdCandidate;
}

export async function getActiveSqliteFilePath(dbClient: any = prisma): Promise<string> {
  try {
    const rows = (await dbClient.$queryRawUnsafe("PRAGMA database_list;")) as Array<{
      seq: number;
      name: string;
      file: string;
    }>;
    const mainDb = Array.isArray(rows) ? rows.find((r) => r.name === "main" && r.file) : undefined;
    if (mainDb?.file && fs.existsSync(mainDb.file)) {
      return mainDb.file;
    }
  } catch {
    // Fallback to deterministic URL resolution
  }
  return resolveSqliteDbFilePath(process.env.DATABASE_URL);
}

function resolveDatasourceUrl(): string | undefined {
  const raw = (process.env.DATABASE_URL || "file:./dev.db").trim();
  if (raw.startsWith("postgres://") || raw.startsWith("postgresql://")) {
    return raw;
  }
  const absSqlitePath = resolveSqliteDbFilePath(raw);
  const queryPart = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : "";
  let normalized = `file:${absSqlitePath}${queryPart ? `?${queryPart}` : ""}`;
  if (!normalized.includes("connection_limit=")) {
    const sep = normalized.includes("?") ? "&" : "?";
    normalized = `${normalized}${sep}connection_limit=1`;
  }
  return normalized;
}

const resolvedUrl = resolveDatasourceUrl();

function createPrismaInstance(): PrismaClient {
  const isPostgres =
    resolvedUrl?.startsWith("postgres://") || resolvedUrl?.startsWith("postgresql://");
  if (isPostgres) {
    const pgClientPath = path.resolve(process.cwd(), "server", "generated", "prisma-postgres");
    if (ensurePlatformNativePostgresClient(process.cwd())) {
      const req = createRequire(path.resolve(process.cwd(), "package.json"));
      const { PrismaClient: PgPrismaClient } = req(pgClientPath);
      return new PgPrismaClient({
        log: ["error"],
        datasources: { db: { url: resolvedUrl } },
      });
    }
  }
  return new PrismaClient({
    log: ["error"],
    ...(resolvedUrl ? { datasources: { db: { url: resolvedUrl } } } : {}),
  });
}

export const prisma = globalThis.__prismaClient ?? createPrismaInstance();
installProjectAccess(prisma);

if (process.env.NODE_ENV !== "production") {
  globalThis.__prismaClient = prisma;
}

let initialized = false;
export async function initializeDatabasePragmas() {
  if (initialized) return;
  initialized = true;
  const dbUrl = process.env.DATABASE_URL || "";
  if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
    return;
  }
  if (getPreviewDbRecoveryState().failed) {
    return;
  }
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000;");
  } catch {
    // Non-fatal
  }
  try {
    await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await prisma.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
  } catch {
    // Non-fatal if PRAGMA fails
  }
}

initializeDatabasePragmas().catch(() => {});
