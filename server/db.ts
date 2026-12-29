import { resolveSqliteDbFilePath } from "./lib/sqlite-path";
export { resolveSqliteDbFilePath };
import { resolveTrustProxyHops } from "./lib/trust-proxy";
export { resolveTrustProxyHops };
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

export function resolveDatasourceUrl(inputUrl?: string): string | undefined {
  const raw = (inputUrl ?? process.env.DATABASE_URL ?? "file:./dev.db").trim();
  if (raw.startsWith("postgres://") || raw.startsWith("postgresql://")) {
    let pgUrl = raw;
    for (const [param,name,fallback] of [["connection_limit","DB_CONNECTION_LIMIT","10"],["pool_timeout","DB_POOL_TIMEOUT","15"]]) {
      const supplied = new URL(pgUrl).searchParams.get(param);
      const value = supplied ?? process.env[name] ?? fallback;
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(name+" must be a positive integer");
      if (supplied===null) pgUrl += (pgUrl.includes("?")?"&":"?")+param+"="+value;
    }
    return pgUrl;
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
resolveTrustProxyHops(process.env);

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
    throw new Error("PostgreSQL requested but its generated client is unavailable.");
  }
  return new PrismaClient({
    log: ["error"],
    ...(resolvedUrl ? { datasources: { db: { url: resolvedUrl } } } : {}),
  });
}

export const prisma = globalThis.__prismaClient ?? createPrismaInstance();
installProjectAccess(prisma);
prisma.$use(async (params, next) => {
  if (params.model === "User" && ["update", "updateMany", "upsert"].includes(params.action)) {
    const data = params.action === "upsert" ? params.args.update : params.args.data;
    if (data?.passwordHash || data?.isActive === false) data.sessionVersion = { increment: 1 };
  }
  return next(params);
});

if (process.env.NODE_ENV !== "production") {
  globalThis.__prismaClient = prisma;
}

let pragmaInitPromise: Promise<void> | null = null;
export function initializeDatabasePragmas(): Promise<void> {
  if (pragmaInitPromise) return pragmaInitPromise;
  pragmaInitPromise = (async () => {
    const dbUrl = process.env.DATABASE_URL || "";
    if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
      return;
    }
    if (getPreviewDbRecoveryState().failed) {
      return;
    }
    try {
      await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 30000;");
    } catch {
      // Non-fatal
    }
    try {
      await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
      await prisma.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
    } catch {
      // Non-fatal if PRAGMA fails
    }
  })();
  return pragmaInitPromise;
}

initializeDatabasePragmas().catch(() => {});
