import net from "net";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { PGlite } from "@electric-sql/pglite";

const execFileAsync = promisify(execFile);

function resolveLocalPrismaBinary(): { command: string; prefixArgs: string[] } {
  const localBin = path.join(
    process.cwd(),
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prisma.cmd" : "prisma"
  );
  if (fs.existsSync(localBin)) {
    return { command: localBin, prefixArgs: [] };
  }
  return { command: "npx", prefixArgs: ["prisma"] };
}

/**
 * Rewrites non-empty statement names in PostgreSQL v3 Extended Query Protocol packets
 * (Parse 'P', Bind 'B', Describe 'D' for 'S', Close 'C' for 'S') so that multiple
 * concurrent TCP sockets sharing a single PGlite backend session never collide on
 * prepared statement names (e.g., "s0", "s1").
 */
function namespacePgPacket(buf: Buffer, prefix: string): Buffer {
  let offset = 0;
  const outChunks: Buffer[] = [];

  while (offset < buf.length) {
    if (offset === 0 && buf.length >= 8) {
      const code = buf.readInt32BE(4);
      if (code === 80877103 || code === 196608) {
        return buf;
      }
    }
    if (offset + 5 > buf.length) {
      outChunks.push(buf.subarray(offset));
      break;
    }
    const type = buf[offset];
    const len = buf.readInt32BE(offset + 1);
    const msgEnd = offset + 1 + len;
    if (msgEnd > buf.length || len < 4) {
      outChunks.push(buf.subarray(offset));
      break;
    }

    const payload = buf.subarray(offset + 5, msgEnd);
    const typeChar = String.fromCharCode(type);

    if (typeChar === "P") {
      const nullIdx = payload.indexOf(0);
      if (nullIdx > 0) {
        const stmtName = payload.subarray(0, nullIdx).toString("utf8");
        const newName = Buffer.from(prefix + stmtName, "utf8");
        const rest = payload.subarray(nullIdx);
        const newLen = 4 + newName.length + rest.length;
        const header = Buffer.alloc(5);
        header[0] = type;
        header.writeInt32BE(newLen, 1);
        outChunks.push(header, newName, rest);
        offset = msgEnd;
        continue;
      }
    } else if (typeChar === "B") {
      const portalNull = payload.indexOf(0);
      if (portalNull >= 0) {
        const stmtNull = payload.indexOf(0, portalNull + 1);
        if (stmtNull > portalNull + 1) {
          const portalPart = payload.subarray(0, portalNull + 1);
          const stmtName = payload.subarray(portalNull + 1, stmtNull).toString("utf8");
          const newName = Buffer.from(prefix + stmtName, "utf8");
          const rest = payload.subarray(stmtNull);
          const newLen = 4 + portalPart.length + newName.length + rest.length;
          const header = Buffer.alloc(5);
          header[0] = type;
          header.writeInt32BE(newLen, 1);
          outChunks.push(header, portalPart, newName, rest);
          offset = msgEnd;
          continue;
        }
      }
    } else if ((typeChar === "D" || typeChar === "C") && payload.length >= 2 && payload[0] === 0x53) {
      const nullIdx = payload.indexOf(0, 1);
      if (nullIdx > 1) {
        const stmtName = payload.subarray(1, nullIdx).toString("utf8");
        const newName = Buffer.from(prefix + stmtName, "utf8");
        const rest = payload.subarray(nullIdx);
        const newLen = 4 + 1 + newName.length + rest.length;
        const header = Buffer.alloc(6);
        header[0] = type;
        header.writeInt32BE(newLen, 1);
        header[5] = 0x53;
        outChunks.push(header, newName, rest);
        offset = msgEnd;
        continue;
      }
    }

    outChunks.push(buf.subarray(offset, msgEnd));
    offset = msgEnd;
  }

  return Buffer.concat(outChunks);
}

import { generatePostgresPrismaClient } from "../../scripts/generate-postgres-client";

export interface DisposablePostgresServer {
  pg: PGlite;
  server: net.Server;
  port: number;
  databaseUrl: string;
  version: string;
  protocolErrors: string[];
  close: () => Promise<void>;
}

export type ParsedPgFrontendMessage =
  | { kind: "ssl_request"; raw: Buffer }
  | { kind: "gss_request"; raw: Buffer }
  | { kind: "cancel_request"; raw: Buffer }
  | { kind: "startup"; raw: Buffer }
  | { kind: "terminate"; raw: Buffer }
  | { kind: "regular"; raw: Buffer };

/**
 * Extracts all complete PostgreSQL v3 frontend wire messages from an accumulated
 * TCP byte stream buffer, leaving any partial trailing bytes in `remainder`.
 * Handles both arbitrarily fragmented chunks and coalesced multi-message writes
 * (e.g., SSLRequest + StartupMessage + Extended Query pipeline + Terminate).
 */
export function extractCompletePgMessages(
  buffer: Buffer,
  startupCompleted: boolean
): {
  messages: ParsedPgFrontendMessage[];
  remainder: Buffer;
  startupCompleted: boolean;
  error?: string;
} {
  const messages: ParsedPgFrontendMessage[] = [];
  let offset = 0;
  let isStarted = startupCompleted;

  while (offset < buffer.length) {
    if (!isStarted) {
      // Pre-startup packets are length-prefixed (int32be length + int32be code/version)
      if (offset + 4 > buffer.length) break;
      const len = buffer.readInt32BE(offset);
      if (len < 8 || len > 64 * 1024 * 1024) {
        return {
          messages,
          remainder: Buffer.alloc(0),
          startupCompleted: isStarted,
          error: `Invalid PostgreSQL startup packet length: ${len}`,
        };
      }
      if (offset + len > buffer.length) break;

      const raw = Buffer.from(buffer.subarray(offset, offset + len));
      const code = raw.readInt32BE(4);
      offset += len;

      if (len === 8 && code === 80877103) {
        messages.push({ kind: "ssl_request", raw });
      } else if (len === 8 && code === 80877104) {
        messages.push({ kind: "gss_request", raw });
      } else if (len === 16 && code === 80877102) {
        messages.push({ kind: "cancel_request", raw });
      } else if (code === 196608) {
        isStarted = true;
        messages.push({ kind: "startup", raw });
      } else {
        return {
          messages,
          remainder: Buffer.alloc(0),
          startupCompleted: isStarted,
          error: `Unsupported PostgreSQL startup protocol code: ${code}`,
        };
      }
      continue;
    }

    // Post-startup messages: 1-byte type tag + int32be length (length includes itself, excludes tag)
    if (offset + 5 > buffer.length) break;
    const type = buffer[offset];
    const len = buffer.readInt32BE(offset + 1);
    if (len < 4 || len > 256 * 1024 * 1024) {
      return {
        messages,
        remainder: Buffer.alloc(0),
        startupCompleted: isStarted,
        error: `Invalid PostgreSQL message length ${len} for type 0x${type.toString(16)}`,
      };
    }
    const frameEnd = offset + 1 + len;
    if (frameEnd > buffer.length) break;

    const raw = Buffer.from(buffer.subarray(offset, frameEnd));
    offset = frameEnd;

    if (type === 0x58 && len === 4) {
      messages.push({ kind: "terminate", raw });
    } else {
      messages.push({ kind: "regular", raw });
    }
  }

  const remainder = offset < buffer.length ? Buffer.from(buffer.subarray(offset)) : Buffer.alloc(0);
  return { messages, remainder, startupCompleted: isStarted };
}

export async function createDisposablePostgresServer(): Promise<DisposablePostgresServer> {
  generatePostgresPrismaClient({ force: false, quiet: true });

  const pg = await PGlite.create();
  const verRes = await pg.query<{ version: string }>("SELECT version();");
  const version = verRes.rows[0]?.version || "PostgreSQL (PGlite)";

  let queue = Promise.resolve();
  let connCounter = 0;
  let cachedStartupRes: Buffer | null = null;
  const activeSockets = new Set<net.Socket>();
  const protocolErrors: string[] = [];

  // Track which TCP socket currently holds an open BEGIN...COMMIT/ROLLBACK block
  // on PGlite's single backend session so concurrent interactive transactions from
  // separate OS processes never bleed into each other.
  let txOwnerSocket: net.Socket | null = null;
  const deferredTasks: Array<{ socket: net.Socket; run: () => Promise<void> }> = [];

  const getLastReadyForQueryStatus = (buf: Buffer): string | null => {
    let offset = 0;
    let lastStatus: string | null = null;
    while (offset + 5 <= buf.length) {
      const type = buf[offset];
      const len = buf.readInt32BE(offset + 1);
      const end = offset + 1 + len;
      if (len < 4 || end > buf.length) break;
      if (type === 0x5a && len === 5) {
        lastStatus = String.fromCharCode(buf[offset + 5]);
      }
      offset = end;
    }
    return lastStatus;
  };

  const drainDeferredTasks = () => {
    while (deferredTasks.length > 0 && txOwnerSocket === null) {
      const next = deferredTasks.shift()!;
      if (next.socket.destroyed) continue;
      scheduleSocketTask(next.socket, next.run);
      break;
    }
  };

  const scheduleSocketTask = (socket: net.Socket, run: () => Promise<void>) => {
    queue = queue.then(async () => {
      if (txOwnerSocket !== null && txOwnerSocket !== socket) {
        deferredTasks.push({ socket, run });
        return;
      }
      await run();
      if (txOwnerSocket === null && deferredTasks.length > 0) {
        drainDeferredTasks();
      }
    });
  };

  const releaseIfTxOwner = (socket: net.Socket) => {
    activeSockets.delete(socket);
    if (txOwnerSocket === socket) {
      queue = queue.then(async () => {
        if (txOwnerSocket === socket) {
          try {
            await pg.query("ROLLBACK");
          } catch {
            // ignore if already idle
          }
          txOwnerSocket = null;
          drainDeferredTasks();
        }
      });
    }
  };

  const server = net.createServer((socket) => {
    activeSockets.add(socket);
    socket.on("close", () => releaseIfTxOwner(socket));
    socket.on("error", () => releaseIfTxOwner(socket));

    const prefix = `c${++connCounter}_`;
    let incomingBuffer: Buffer = Buffer.alloc(0);
    let startupCompleted = false;

    const dispatchRegularBatch = (frames: Buffer[]) => {
      if (frames.length === 0) return;
      const combined = frames.length === 1 ? frames[0] : Buffer.concat(frames);
      const rewritten = namespacePgPacket(combined, prefix);
      scheduleSocketTask(socket, async () => {
        try {
          const res = await pg.execProtocolRaw(new Uint8Array(rewritten));
          const resBuf = res ? Buffer.from(res) : Buffer.alloc(0);
          const rfqStatus = getLastReadyForQueryStatus(resBuf);
          if (rfqStatus === "T" || rfqStatus === "E") {
            txOwnerSocket = socket;
          } else if (rfqStatus === "I" && txOwnerSocket === socket) {
            txOwnerSocket = null;
          }
          if (!socket.destroyed && resBuf.byteLength > 0) {
            socket.write(resBuf);
          }
        } catch (err: any) {
          protocolErrors.push(`Query protocol error: ${err?.message || String(err)}`);
        }
      });
    };

    socket.on("data", (chunk: Buffer) => {
      incomingBuffer = incomingBuffer.length === 0 ? chunk : Buffer.concat([incomingBuffer, chunk]);
      const parsed = extractCompletePgMessages(incomingBuffer, startupCompleted);
      incomingBuffer = parsed.remainder;
      startupCompleted = parsed.startupCompleted;

      if (parsed.error) {
        protocolErrors.push(parsed.error);
        socket.destroy();
        return;
      }

      let pendingRegularFrames: Buffer[] = [];
      const flushRegularFrames = () => {
        if (pendingRegularFrames.length > 0) {
          dispatchRegularBatch(pendingRegularFrames);
          pendingRegularFrames = [];
        }
      };

      for (const msg of parsed.messages) {
        if (msg.kind === "ssl_request" || msg.kind === "gss_request") {
          flushRegularFrames();
          scheduleSocketTask(socket, async () => {
            if (!socket.destroyed) {
              socket.write(Buffer.from("N"));
            }
          });
        } else if (msg.kind === "cancel_request") {
          flushRegularFrames();
          socket.end();
        } else if (msg.kind === "startup") {
          flushRegularFrames();
          const startupRaw = msg.raw;
          scheduleSocketTask(socket, async () => {
            try {
              if (!cachedStartupRes) {
                const res = await pg.execProtocolRaw(new Uint8Array(startupRaw));
                cachedStartupRes = Buffer.from(res);
              }
              if (!socket.destroyed && cachedStartupRes) {
                socket.write(cachedStartupRes);
              }
            } catch (err: any) {
              protocolErrors.push(`Startup protocol error: ${err?.message || String(err)}`);
            }
          });
        } else if (msg.kind === "terminate") {
          flushRegularFrames();
          scheduleSocketTask(socket, async () => {
            if (!socket.destroyed) {
              socket.end();
            }
          });
        } else {
          pendingRegularFrames.push(msg.raw);
        }
      }

      flushRegularFrames();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as net.AddressInfo;
  const port = address.port;
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1`;

  return {
    pg,
    server,
    port,
    databaseUrl,
    version,
    protocolErrors,
    close: async () => {
      for (const s of activeSockets) {
        s.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pg.close();
    },
  };
}

export async function runPrismaMigrateDeploy(
  databaseUrl: string,
  options?: { migrationSubset?: string[]; schemaName?: string }
): Promise<{ stdout: string; stderr: string }> {
  const rootSchemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
  const rootMigrationsDir = path.join(process.cwd(), "prisma", "migrations");
  const baseSchema = fs
    .readFileSync(rootSchemaPath, "utf8")
    .replace('provider = "sqlite"', 'provider = "postgresql"')
    .replace('url      = "file:./dev.db"', 'url      = env("DATABASE_URL")');

  const targetUrl = options?.schemaName
    ? `${databaseUrl}&schema=${encodeURIComponent(options.schemaName)}`
    : databaseUrl;

  if (!options?.migrationSubset) {
    const tempSchemaPath = path.join(
      process.cwd(),
      "prisma",
      `schema.pg-deploy-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.prisma`
    );
    fs.writeFileSync(tempSchemaPath, baseSchema);
    try {
      const prismaBin = resolveLocalPrismaBinary();
      return await execFileAsync(
        prismaBin.command,
        [...prismaBin.prefixArgs, "migrate", "deploy", "--schema", tempSchemaPath],
        {
          env: { ...process.env, DATABASE_URL: targetUrl },
        }
      );
    } finally {
      if (fs.existsSync(tempSchemaPath)) fs.unlinkSync(tempSchemaPath);
    }
  }

  // Create an isolated temp directory containing the subset of migrations
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-pg-migrate-"));
  const tempPrismaDir = path.join(tempDir, "prisma");
  const tempMigrationsDir = path.join(tempPrismaDir, "migrations");
  fs.mkdirSync(tempMigrationsDir, { recursive: true });

  const tempSchemaPath = path.join(tempPrismaDir, "schema.prisma");
  fs.writeFileSync(tempSchemaPath, baseSchema);

  for (const migName of options.migrationSubset) {
    const srcMigDir = path.join(rootMigrationsDir, migName);
    const dstMigDir = path.join(tempMigrationsDir, migName);
    fs.mkdirSync(dstMigDir, { recursive: true });
    fs.copyFileSync(path.join(srcMigDir, "migration.sql"), path.join(dstMigDir, "migration.sql"));
  }

  try {
    const prismaBin = resolveLocalPrismaBinary();
    return await execFileAsync(
      prismaBin.command,
      [...prismaBin.prefixArgs, "migrate", "deploy", "--schema", tempSchemaPath],
      {
        env: { ...process.env, DATABASE_URL: targetUrl },
      }
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function computeMigrationChecksum(migrationDirName: string): string {
  const sqlPath = path.join(process.cwd(), "prisma", "migrations", migrationDirName, "migration.sql");
  const content = fs.readFileSync(sqlPath);
  return crypto.createHash("sha256").update(content).digest("hex");
}

export async function seedPrismaMigrationsHistory(pg: PGlite, appliedMigrationDirs: string[]): Promise<void> {
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" VARCHAR(36) PRIMARY KEY NOT NULL,
      "checksum" VARCHAR(64) NOT NULL,
      "finished_at" TIMESTAMPTZ,
      "migration_name" VARCHAR(255) NOT NULL,
      "logs" TEXT,
      "rolled_back_at" TIMESTAMPTZ,
      "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0
    );
  `);

  for (const migName of appliedMigrationDirs) {
    const sqlPath = path.join(process.cwd(), "prisma", "migrations", migName, "migration.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    const checksum = computeMigrationChecksum(migName);
    await pg.exec(sql);
    await pg.query(
      `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
       VALUES ($1, $2, NOW(), $3, NOW(), 1)`,
      [crypto.randomUUID(), checksum, migName]
    );
  }
}

