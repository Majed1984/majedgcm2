import "./server/init-env";
import "dotenv/config";
import "express-async-errors";
import express from "express";
import path from "path";
import fs from "fs";
import { execFileSync } from "child_process";
import { createServer as createViteServer } from "vite";
import rateLimit from "express-rate-limit";
import { prisma, notificationsRouter, authenticateToken } from "./server/utils";
import rbacRouter from "./server/routes/rbac";
import invoice_readyRouter from "./server/routes/invoice_ready";
import documentsRouter from "./server/routes/documents";
import authRouter from "./server/routes/auth";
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
import cronRouter from "./server/routes/cron";

async function ensureDatabaseBootstrapped() {
  if (process.env.VITEST || process.env.AUTO_SEED === "false") return;
  try {
    let clientCount = 0;
    let accountCount = 0;
    let projectCostCount = 0;
    let maintenanceCount = 0;

    try {
      [clientCount, accountCount, projectCostCount, maintenanceCount] = await Promise.all([
        prisma.client.count(),
        prisma.account.count(),
        prisma.projectCost.count(),
        prisma.equipmentMaintenance.count(),
      ]);
    } catch (dbErr: any) {
      if (dbErr?.code === "P2021" || dbErr?.message?.includes("does not exist")) {
        console.log("[DB BOOTSTRAP] Database tables missing. Pushing Prisma schema...");
        const prismaBin = path.join(process.cwd(), "node_modules", ".bin", "prisma");
        if (fs.existsSync(prismaBin)) {
          execFileSync(prismaBin, ["db", "push", "--skip-generate"], { stdio: "inherit" });
        } else {
          execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], { stdio: "inherit" });
        }
        [clientCount, accountCount, projectCostCount, maintenanceCount] = await Promise.all([
          prisma.client.count(),
          prisma.account.count(),
          prisma.projectCost.count(),
          prisma.equipmentMaintenance.count(),
        ]);
      } else {
        throw dbErr;
      }
    }

    const isFreshEmptyDb = clientCount === 0 && accountCount === 0;
    const isPartialLegacySeed =
      process.env.NODE_ENV !== "production" &&
      clientCount > 0 &&
      projectCostCount === 0 &&
      maintenanceCount === 0;

    if (isFreshEmptyDb || isPartialLegacySeed || process.env.FORCE_RESEED === "true") {
      console.log("[DB BOOTSTRAP] Empty or unseeded database detected. Seeding all 60 ERP models...");
      const tsxBin = path.join(process.cwd(), "node_modules", ".bin", "tsx");
      const seedScript = path.join(process.cwd(), "prisma", "seed.ts");
      if (fs.existsSync(seedScript)) {
        if (fs.existsSync(tsxBin)) {
          execFileSync(tsxBin, [seedScript], { stdio: "inherit" });
        } else {
          execFileSync("npx", ["tsx", seedScript], { stdio: "inherit" });
        }
        console.log("[DB BOOTSTRAP] Full ERP seed completed.");
      }
    }
  } catch (err) {
    console.warn("[DB BOOTSTRAP] Auto-seed check skipped or failed:", err);
  }
}

async function startServer() {
  await ensureDatabaseBootstrapped();
  const app = express();
  app.set("trust proxy", 1);
  const PORT = process.env.PORT || 3000;
  app.use(express.json());
  
  // High-capacity general API rate limiter (300 requests / minute)
  const apiLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "API rate limit exceeded. Please throttle requests.",
      code: "API_RATE_LIMITED"
    }
  });
  app.use("/api", apiLimiter);

  app.get("/health", (req, res) => {
    res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
  });
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api") || req.path.startsWith("/api/auth") || req.path.startsWith("/api/cron") || req.path === "/health") return next();
    authenticateToken(req, res, next);
  });
  app.use("/api/cron", cronRouter);
  app.use("/api/rbac", rbacRouter);
  app.use("/api/invoice-ready", invoice_readyRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api", coreRouter);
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

  // 404 handler for unmatched /api routes to prevent Vite SPA fallback HTML
  app.all("/api/*", (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.path}`,
      code: "API_ROUTE_NOT_FOUND"
    });
  });

  // Global Error Handler
  app.use((err: any, req: any, res: any, next: any) => {
    if (err.name === 'PrismaClientInitializationError' || err.message?.includes('Prisma')) {
      /* wait for db */
    } else {
      console.error("Global Error Handler caught:", err.message);
    }
    res.status(500).json({
      error: "Internal Server Error",
      message: err.message,
      errorCode: err.code
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(Number(PORT), "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });

  // Graceful termination handling for containerized lifecycle (SIGTERM, SIGINT)
  let isShuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[SHUTDOWN] Received ${signal}. Initiating graceful termination...`);

    // Stop accepting new connections
    server.close(async () => {
      console.log("[SHUTDOWN] HTTP listener closed. Draining database connections and active jobs...");
      try {
        await prisma.$disconnect();
        console.log("[SHUTDOWN] Prisma connection pool closed cleanly.");
        process.exit(0);
      } catch (err) {
        console.error("[SHUTDOWN ERROR] Failure closing database connections:", err);
        process.exit(1);
      }
    });

    // Forced termination watchdog timeout (15s)
    setTimeout(() => {
      console.error("[SHUTDOWN TIMEOUT] Forced shutdown deadline reached. Terminating process.");
      process.exit(1);
    }, 15000).unref();
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

startServer();
