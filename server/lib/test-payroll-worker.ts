import express from "express";
import { authenticateToken } from "../utils";
import payrollRouter from "../routes/payroll";
import { prisma } from "../db";

const instanceId = process.env.WORKER_INSTANCE_ID || `payroll-pid-${process.pid}`;
const app = express();
app.use(express.json());

app.use("/api", (req, res, next) => authenticateToken(req, res, next));
app.use("/api/payroll", payrollRouter);

app.use((err: any, _req: any, res: any, _next: any) => {
  process.stderr.write(`[${instanceId}] Express route error: ${err?.stack || err?.message || String(err)}\n`);
  if (!res.headersSent) {
    res.status(500).json({ error: err?.message || "Internal worker error" });
  }
});

let server: ReturnType<typeof app.listen> | null = null;

async function startWorker() {
  try {
    await prisma.$queryRawUnsafe("SELECT 1");
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server!.address() as any;
      process.stdout.write(`READY:${addr.port}:${process.pid}\n`);
    });
  } catch (err: any) {
    process.stderr.write(
      `[${instanceId}] Prisma startup failure: ${err?.stack || err?.message || String(err)}\n`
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
      } catch {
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
