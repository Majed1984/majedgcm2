import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("cron-workflows");
});
import express from "express";
import http from "http";

let server: http.Server;
let baseUrl: string;
let prisma: any;
let clientId: string;
let pendingInvoiceId: string;
const CRON_SECRET = "gcm-cron-production-token-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "gcm-erp3-jwt-production-grade-secret-key-2026-saudi-yanbu";
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const { AccountingAutomationService } = await import("./services/accounting-automation.service");
  await AccountingAutomationService.ensureChartOfAccounts();
  const client = await prisma.client.create({data:{code:"CRON-OWNED-CLI",name:"Cron reporting fixture"}});
  clientId = client.id;
  const pending = await prisma.financeInvoice.create({data:{code:"CRON-OWNED-INV",clientId,amount:100,vatAmount:15,grossAmount:115,invoiceSubtype:"0200000",issuanceStatus:"FAILED_RETRYABLE"}});
  pendingInvoiceId = pending.id;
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
  vi.restoreAllMocks();
  if (prisma) await prisma.$disconnect();
  isolatedFixture.cleanup();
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
    expect(body.details.scannedCount).toBe(1);
    expect(body.details.clearedCount).toBe(1);
    expect(body.details.failedCount).toBe(0);
    expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:pendingInvoiceId}})).isIssued).toBe(true);

    // Verify AuditLog entry was recorded
    const auditRecord = await prisma.auditLog.findFirst({
      where: { action: "CRON_ZATCA_SYNC" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRecord).toBeDefined();
    expect(auditRecord?.entity).toBe("FinanceInvoice");
  });

  it("returns an explicit partial-failure result when one owned invoice cannot be submitted", async () => {
    const { zatcaProvider } = await import("./lib/zatcaProvider");
    const failed = await prisma.financeInvoice.create({data:{code:"CRON-OWNED-FAILED",clientId,amount:100,vatAmount:15,grossAmount:115,invoiceSubtype:"0200000",issuanceStatus:"FAILED_RETRYABLE"}});
    const provider = vi.spyOn(zatcaProvider,"submitInvoiceForReporting").mockRejectedValue(new Error("Injected pre-transmission provider failure"));
    try {
      const response = await fetch(`${baseUrl}/zatca-queue-sync`,{method:"POST",headers:{"x-cron-secret":CRON_SECRET}});
      const body = await response.json();
      expect(response.status).toBe(207);expect(body.details.scannedCount).toBe(1);expect(body.details.failedCount).toBe(1);expect(body.details.clearedCount).toBe(0);
      expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:failed.id}})).isIssued).toBe(false);
    } finally { provider.mockRestore(); }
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
