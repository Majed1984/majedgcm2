import express, { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { prisma } from "../db";
import { zatcaProvider } from "../lib/zatcaProvider";
import { pruneOldBackups, gzipFile, uploadToCloudStorage } from "../../scripts/backup-db";

const router = express.Router();

export const CRON_SECRET = process.env.CRON_SECRET || (process.env.NODE_ENV === "production" ? "" : "gcm-cron-production-token-2026-auth");

/**
 * Middleware enforcing CRON_SECRET header validation using constant-time comparison
 */
export function verifyCronAuth(req: Request, res: Response, next: NextFunction) {
  const configuredSecret = process.env.CRON_SECRET || CRON_SECRET;
  if (!configuredSecret) {
    return res.status(503).json({
      error: "Cron authentication secret is not configured.",
      code: "CRON_SECRET_MISSING",
    });
  }

  const authHeader = req.headers["authorization"] || "";
  const tokenFromBearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const tokenFromHeader = (req.headers["x-cron-secret"] as string) || "";
  const token = tokenFromBearer || tokenFromHeader;

  const expectedBuf = Buffer.from(configuredSecret);
  const actualBuf = Buffer.from(token);
  const isValid = token.length > 0 && expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!isValid) {
    return res.status(401).json({
      error: "Unauthorized cron trigger. Missing or invalid secret token.",
      code: "CRON_AUTH_REQUIRED",
    });
  }
  next();
}

/**
 * Helper to get formatted timestamp
 */
function getTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

// Apply authentication to all cron trigger routes
router.use(verifyCronAuth);

/**
 * POST /api/cron/daily-backup
 * Triggers an automated database snapshot, compresses with Gzip, applies 30-day retention pruning,
 * and streams to Google Cloud Storage (GCS).
 */
router.post("/daily-backup", async (req: Request, res: Response) => {
  const startTime = Date.now();
  const timestamp = getTimestamp();
  const databaseUrl = process.env.DATABASE_URL || "";

  try {
    const backupsDir = path.join(process.cwd(), "backups");
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true });
    }

    const isPostgres = databaseUrl.startsWith("postgresql://") || databaseUrl.startsWith("postgres://");
    let finalArchive: string;

    if (isPostgres) {
      const rawDumpPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql`);
      finalArchive = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql.gz`);

      execFileSync("pg_dump", [
        databaseUrl,
        "--clean",
        "--if-exists",
        "--no-owner",
        "--no-privileges",
        "--format=plain",
        "-f",
        rawDumpPath,
      ]);

      await gzipFile(rawDumpPath, finalArchive, true);
    } else {
      // Development SQLite backup
      let sqlitePath = databaseUrl.replace(/^file:/, "").replace(/^sqlite:\/\//, "").trim();
      const candidatePaths = [
        path.join(process.cwd(), "prisma", "dev.db"),
        path.join(process.cwd(), "dev.db"),
        sqlitePath ? (path.isAbsolute(sqlitePath) ? sqlitePath : path.join(process.cwd(), sqlitePath)) : "",
        sqlitePath ? path.join(process.cwd(), "prisma", sqlitePath) : ""
      ].filter(p => p && fs.existsSync(p) && !fs.statSync(p).isDirectory());

      sqlitePath = candidatePaths[0] || path.join(process.cwd(), "prisma", "dev.db");
      if (!fs.existsSync(sqlitePath)) {
        fs.writeFileSync(sqlitePath, "");
      }

      const tempCopyPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db`);
      finalArchive = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db.gz`);

      fs.copyFileSync(sqlitePath, tempCopyPath);
      await gzipFile(tempCopyPath, finalArchive, true);
    }

    const stats = fs.statSync(finalArchive);
    const sizeMb = stats.size > 0 ? Math.max(0.001, Number((stats.size / (1024 * 1024)).toFixed(3))) : 0;

    // Prune backups older than 30 days
    const { pruned, retained } = pruneOldBackups(backupsDir, 30);

    // Off-site Cloud Storage Sync
    const cloudSyncResult = await uploadToCloudStorage(finalArchive, path.basename(finalArchive));

    // Audit Log Entry
    const auditCode = `AUD-CRON-BAK-${Date.now().toString().slice(-6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        action: "CRON_DAILY_BACKUP",
        entity: "DatabaseBackup",
        entityId: path.basename(finalArchive),
        details: `Automated daily backup completed. Archive: ${path.basename(finalArchive)} (${sizeMb} MB). Retained: ${retained.length}. Cloud Sync: ${cloudSyncResult.success ? cloudSyncResult.provider : "Local"}`,
      },
    });

    const durationMs = Date.now() - startTime;
    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "daily-backup",
      durationMs,
      details: {
        archive: path.basename(finalArchive),
        sizeMb,
        retentionPrunedCount: pruned.length,
        activeRetainedCount: retained.length,
        cloudSync: cloudSyncResult,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] Daily backup failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "daily-backup",
      error: err.message || "Failed to execute daily database backup",
    });
  }
});

/**
 * POST /api/cron/zatca-queue-sync
 * Scans invoices pending ZATCA clearance or reporting and retries transmission
 */
router.post("/zatca-queue-sync", async (req: Request, res: Response) => {
  const startTime = Date.now();

  try {
    const pendingInvoices = await prisma.financeInvoice.findMany({
      where: {
        isIssued: true,
        status: { not: "CANCELLED" },
        OR: [
          { zatcaClearanceStatus: null },
          { zatcaClearanceStatus: "PENDING" },
          { zatcaClearanceStatus: "REJECTED" },
        ],
      },
      include: {
        client: true,
      },
      take: 25,
      orderBy: { createdAt: "asc" },
    });

    // Preserve cryptographic PIH chain across queued ZATCA submissions
    const latestCleared = await prisma.financeInvoice.findFirst({
      where: {
        isIssued: true,
        zatcaInvoiceHash: { not: null },
        zatcaClearanceStatus: "CLEARED",
      },
      orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
    });
    let rollingPih: string | null = latestCleared?.zatcaInvoiceHash || null;

    let clearedCount = 0;
    let failedCount = 0;
    const processedCodes: string[] = [];

    for (const inv of pendingInvoices) {
      try {
        const vatRate = 0.15;
        const baseAmount = Number((inv.amount / (1 + vatRate)).toFixed(2));
        const vatAmount = Number((inv.amount - baseAmount).toFixed(2));

        const result = await zatcaProvider.submitInvoiceForClearance({
          id: inv.id,
          code: inv.code,
          clientId: inv.clientId,
          amount: baseAmount,
          vatAmount,
          previousInvoiceHash: rollingPih,
          sellerName: process.env.COMPANY_NAME || "Gulf Contracting & Manpower Co.",
          vatRegistrationNumber: process.env.COMPANY_VAT_NUMBER || "310123456700003",
          clientName: inv.client?.name || "Corporate Client",
          clientVatNumber: inv.client?.vatNumber || "300098765400003",
        });

        if (result.status === "CLEARED") {
          await prisma.financeInvoice.update({
            where: { id: inv.id },
            data: {
              zatcaClearanceStatus: "CLEARED",
              zatcaQrCode: result.qrCode,
              zatcaUuid: result.uuid,
              zatcaInvoiceHash: result.invoiceHash,
              zatcaPreviousInvoiceHash: result.previousInvoiceHash,
              zatcaSubmittedAt: new Date(),
              zatcaXmlUrl: result.xmlUrl,
            },
          });
          rollingPih = result.invoiceHash || rollingPih;
          clearedCount++;
        } else {
          failedCount++;
        }
        processedCodes.push(inv.code);
      } catch (invoiceErr) {
        failedCount++;
        console.warn(`[CRON ZATCA] Failed clearance for ${inv.code}:`, invoiceErr);
      }
    }

    const auditCode = `AUD-CRON-ZATCA-${Date.now().toString().slice(-6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        action: "CRON_ZATCA_SYNC",
        entity: "FinanceInvoice",
        entityId: `${pendingInvoices.length}_invoices`,
        details: `ZATCA queue sync executed. Scanned: ${pendingInvoices.length}, Cleared: ${clearedCount}, Failed: ${failedCount}. Codes: ${processedCodes.join(", ") || "None"}`,
      },
    });

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "zatca-queue-sync",
      durationMs: Date.now() - startTime,
      details: {
        scannedCount: pendingInvoices.length,
        clearedCount,
        failedCount,
        processedInvoices: processedCodes,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] ZATCA queue sync failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "zatca-queue-sync",
      error: err.message || "Failed to synchronize ZATCA invoice queue",
    });
  }
});

/**
 * POST /api/cron/fleet-maintenance-check
 * Scans equipment usage and schedule to trigger servicing alerts
 */
router.post("/fleet-maintenance-check", async (req: Request, res: Response) => {
  const startTime = Date.now();

  try {
    const equipmentList = await prisma.equipment.findMany({
      where: {
        status: { not: "DECOMMISSIONED" },
      },
      include: {
        usages: {
          take: 10,
          orderBy: { date: "desc" },
        },
      },
    });

    let flaggedCount = 0;
    let notificationsDispatched = 0;
    const flaggedUnits: string[] = [];

    for (const eq of equipmentList) {
      // Calculate total cumulative hours from usages
      const totalHours = eq.usages.reduce((sum, u) => sum + (u.hoursUsed || 0), 0);
      const isHighUsage = totalHours >= 200 || eq.status === "MAINTENANCE";

      if (isHighUsage) {
        flaggedCount++;
        flaggedUnits.push(`${eq.name} (${eq.code})`);

        // Check if an unread notification already exists
        const existingNotification = await prisma.notification.findFirst({
          where: {
            title: { contains: eq.code },
            isRead: false,
          },
        });

        if (!existingNotification) {
          const notifCode = `NOTIF-MAINT-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
          await prisma.notification.create({
            data: {
              code: notifCode,
              role: "Fleet Manager",
              title: `Maintenance Required: ${eq.name} [${eq.code}]`,
              message: `Equipment ${eq.name} (${eq.code}) has reached ${totalHours} operating hours or is flagged for servicing. Please schedule routine inspection.`,
              isRead: false,
            },
          });
          notificationsDispatched++;
        }
      }
    }

    const auditCode = `AUD-CRON-FLEET-${Date.now().toString().slice(-6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        action: "CRON_FLEET_MAINTENANCE",
        entity: "Equipment",
        entityId: `${equipmentList.length}_units`,
        details: `Fleet maintenance check completed. Scanned: ${equipmentList.length}, Flagged: ${flaggedCount}, Notifications Dispatched: ${notificationsDispatched}.`,
      },
    });

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "fleet-maintenance-check",
      durationMs: Date.now() - startTime,
      details: {
        scannedEquipmentCount: equipmentList.length,
        flaggedMaintenanceCount: flaggedCount,
        notificationsDispatched,
        flaggedUnits,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] Fleet maintenance check failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "fleet-maintenance-check",
      error: err.message || "Failed to execute fleet maintenance check",
    });
  }
});

/**
 * GET /api/cron/status
 * Telemetry endpoint providing status of background cron workers
 */
router.get("/status", async (req: Request, res: Response) => {
  try {
    const recentCronLogs = await prisma.auditLog.findMany({
      where: {
        action: {
          in: ["CRON_DAILY_BACKUP", "CRON_ZATCA_SYNC", "CRON_FLEET_MAINTENANCE"],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    return res.status(200).json({
      status: "HEALTHY",
      timestamp: new Date().toISOString(),
      activeTasks: [
        { name: "daily-backup", schedule: "0 2 * * * (02:00 Asia/Riyadh)", status: "SCHEDULED" },
        { name: "zatca-queue-sync", schedule: "*/15 * * * * (Every 15 mins)", status: "SCHEDULED" },
        { name: "fleet-maintenance-check", schedule: "0 6 * * * (06:00 Asia/Riyadh)", status: "SCHEDULED" },
      ],
      recentExecutions: recentCronLogs,
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Failed to retrieve cron status" });
  }
});

export default router;
