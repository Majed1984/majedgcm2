import "../init-env";
import express from "express";
import path from "path";
import fs from "fs";
import authRoutes from "../routes/auth";
import adminRoutes from "../routes/admin";
import { authenticateToken } from "../utils";
import { prisma } from "../db";

const instanceId = process.env.WORKER_INSTANCE_ID || `pid-${process.pid}`;
const app = express();
app.set("trust proxy", 1);
app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/admin", authenticateToken, adminRoutes);

app.get("/api/protected-check", authenticateToken, (req: any, res) => {
  res.status(200).json({
    ok: true,
    instance: instanceId,
    pid: process.pid,
    user: req.user,
  });
});

if (process.env.SERVE_DIST === "true") {
  const distPath = path.join(process.cwd(), "dist", "public");
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
}

app.use((err: any, _req: any, res: any, _next: any) => {
  process.stderr.write(`[${instanceId}] Route error: ${err?.message || String(err)}\n`);
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal worker error" });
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
    process.stderr.write(`[${instanceId}] Worker startup failed: ${err?.message || String(err)}\n`);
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
