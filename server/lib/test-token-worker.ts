import express from "express";
import { authenticateToken, cleanupExpiredConsumedTokens, consumedDownloadTokens } from "../utils";
import { prisma } from "../db";

const instanceId = process.env.WORKER_INSTANCE_ID || `pid-${process.pid}`;
const app = express();
app.use(express.json());

let simulateConsumeDbFailure = false;
const originalConsumeCreate = prisma.consumedDownloadToken.create.bind(prisma.consumedDownloadToken);
(prisma.consumedDownloadToken as any).create = async (args: any) => {
  if (simulateConsumeDbFailure) {
    const dbErr: any = new Error("Can't reach database server at postgresql-cluster:5432");
    dbErr.code = "P1001";
    throw dbErr;
  }
  return originalConsumeCreate(args);
};

app.post("/__test/db-fault", (req, res) => {
  simulateConsumeDbFailure = Boolean(req.body?.failConsume);
  res.json({ failConsume: simulateConsumeDbFailure });
});

app.post("/__test/cleanup", async (req, res) => {
  try {
    const deleted = await cleanupExpiredConsumedTokens(prisma);
    if (req.body?.clearLocalCache) {
      consumedDownloadTokens.clear();
    }
    res.json({ deleted });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "cleanup failed" });
  }
});

app.get("/api/documents/:id/download", authenticateToken, (req: any, res) => {
  res.status(200).json({
    success: true,
    instance: instanceId,
    pid: process.pid,
    user: req.user,
  });
});

app.use((err: any, _req: any, res: any, _next: any) => {
  process.stderr.write(`[${instanceId}] Express route error: ${err?.stack || err?.message || String(err)}\n`);
  if (!res.headersSent) {
    res.status(500).json({ error: err?.message || "Internal worker error" });
  }
});

process.on("uncaughtException", (err) => {
  process.stderr.write(`[${instanceId}] Uncaught exception: ${err?.stack || err?.message || String(err)}\n`);
});

process.on("unhandledRejection", (reason: any) => {
  process.stderr.write(`[${instanceId}] Unhandled rejection: ${reason?.stack || reason?.message || String(reason)}\n`);
});

let server: ReturnType<typeof app.listen> | null = null;

async function startWorker() {
  try {
    // Eagerly verify Prisma query engine loads and connects before signaling READY
    await prisma.$queryRawUnsafe("SELECT 1");
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server!.address() as any;
      process.stdout.write(`READY:${addr.port}:${process.pid}\n`);
    });
  } catch (err: any) {
    process.stderr.write(
      `[${instanceId}] Prisma startup engine/connection failure: ${err?.stack || err?.message || String(err)}\n`
    );
    process.exit(1);
  }
}

startWorker();

const shutdown = async () => {
  if (server) {
    server.close(async () => {
      try {
        await prisma.$disconnect();
      } catch (_e) {
        // ignore
      }
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

