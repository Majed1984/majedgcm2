import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";

let server: http.Server;
let baseUrl: string;
let prisma: any;
const CRON_SECRET = "gcm-cron-production-token-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "gcm-erp3-jwt-production-grade-secret-key-2026-saudi-yanbu";
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const cronRouter = (await import("./routes/cron")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/cron", cronRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address() as any;
      baseUrl = `http://127.0.0.1:${address.port}/api/cron`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("Scheduled Cloud Background Workers & Cron Endpoints", () => {
  it("rejects unauthenticated requests to cron endpoints with 401", async () => {
    const res = await fetch(`${baseUrl}/daily-backup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const body = await res.json();
    expect(res.status).toBe(401);
    expect(body.code).toBe("CRON_AUTH_REQUIRED");
  });

  it("rejects invalid secret tokens with 401", async () => {
    const res = await fetch(`${baseUrl}/fleet-maintenance-check`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid-secret-token",
      },
    });
    const body = await res.json();
    expect(res.status).toBe(401);
    expect(body.code).toBe("CRON_AUTH_REQUIRED");
  });

  it("authenticates via x-cron-secret header", async () => {
    const res = await fetch(`${baseUrl}/status`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "x-cron-secret": CRON_SECRET,
      },
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.status).toBe("ATTENTION_REQUIRED");
    expect(body.activeTasks.every((task: any) => task.schedulerStatus === "UNVERIFIED")).toBe(true);
    expect(body.activeTasks.length).toBeGreaterThanOrEqual(3);
  });

  it("authenticates via Authorization Bearer token header", async () => {
    const res = await fetch(`${baseUrl}/status`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CRON_SECRET}`,
      },
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.status).toBe("ATTENTION_REQUIRED");
    expect(body.activeTasks.every((task: any) => task.schedulerStatus === "UNVERIFIED")).toBe(true);
  });

  it("executes /api/cron/fleet-maintenance-check and records audit log", async () => {
    const res = await fetch(`${baseUrl}/fleet-maintenance-check`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CRON_SECRET}`,
      },
    });

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.task).toBe("fleet-maintenance-check");
    expect(body.details).toBeDefined();
    expect(typeof body.durationMs).toBe("number");

    // Verify AuditLog entry was recorded
    const auditRecord = await prisma.auditLog.findFirst({
      where: { action: "CRON_FLEET_MAINTENANCE" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRecord).toBeDefined();
    expect(auditRecord?.entity).toBe("Equipment");
  });

  it("executes /api/cron/zatca-queue-sync and processes pending invoices", async () => {
    const res = await fetch(`${baseUrl}/zatca-queue-sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CRON_SECRET}`,
      },
    });

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.task).toBe("zatca-queue-sync");
    expect(body.details).toBeDefined();

    // Verify AuditLog entry was recorded
    const auditRecord = await prisma.auditLog.findFirst({
      where: { action: "CRON_ZATCA_SYNC" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRecord).toBeDefined();
    expect(auditRecord?.entity).toBe("FinanceInvoice");
  });

  it("executes /api/cron/daily-backup with retention pruning", async () => {
    const res = await fetch(`${baseUrl}/daily-backup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CRON_SECRET}`,
      },
    });

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.task).toBe("daily-backup");
    expect(body.details.archive).toMatch(/\.gz$/);
    expect(body.details.sizeMb).toBeGreaterThanOrEqual(0.001);

    // Verify AuditLog entry was recorded
    const auditRecord = await prisma.auditLog.findFirst({
      where: { action: "CRON_DAILY_BACKUP" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRecord).toBeDefined();
    expect(auditRecord?.entity).toBe("DatabaseBackup");
  });
});
