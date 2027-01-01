import { sendServerError } from "../lib/http-runtime";
import { getCronHealth } from "../services/cron-health";
import { handleZatcaQueueSync } from "../services/zatca-queue";
import {postgresConnection} from "../lib/postgres-connection";
import {randomUUID, createHash, timingSafeEqual} from "node:crypto";
import {createSqliteSnapshot} from "../lib/sqlite-snapshot";
import express, { Request, Response, NextFunction } from "express";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
const execFileAsync = promisify(execFile);
import { prisma, getActiveSqliteFilePath } from "../db";
import { getSystemSettings, roundHalala, cleanupExpiredConsumedTokens } from "../utils";
import { runAutoHealAndReconcile } from "../../scripts/auto-heal-and-reconcile";
import { zatcaProvider } from "../lib/zatcaProvider";
import { executeDurableInvoiceIssuance } from "./finance";
import { pruneOldBackups, gzipFile, uploadToCloudStorage } from "../../scripts/backup-db";
import { computeInventoryReconciliation } from "../modules/inventory/inventory-reconciliation.service";

const router = express.Router();

export function getCronSecret(): string {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error("FATAL: CRON_SECRET environment variable is missing or empty.");
  }
  return secret;
}

/**
 * Middleware enforcing CRON_SECRET header validation (no hardcoded fallback)
 */
export function verifyCronAuth(req: Request, res: Response, next: NextFunction) {
  let expectedSecret: string;
  try {
    expectedSecret = getCronSecret();
  } catch (err: any) {
    return res.status(503).json({
      error: "Cron authentication is not configured on this server.",
      code: "CRON_SECRET_MISSING",
    });
  }

  const authHeader = req.headers["authorization"] || "";
  const tokenFromBearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const tokenFromHeader = (req.headers["x-cron-secret"] as string) || "";
  const token = tokenFromHeader || tokenFromBearer;

  const tokenDigest = createHash("sha256").update(token || "").digest();
  const expectedDigest = createHash("sha256").update(expectedSecret).digest();
  if (!token || !timingSafeEqual(tokenDigest, expectedDigest)) {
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
router.use(async (req, res, next) => {
  if (req.method !== "POST") return next();
  const job = req.path.slice(1), runId = randomUUID(), startedAt = new Date();
  try {
    await prisma.auditLog.create({ data: { code: `CRON-${runId}-START`, actorId: "SYSTEM_CRON", action: "CRON_JOB_STATE", entity: "CronJob", entityId: job,
      details: JSON.stringify({ runId, state: "RUNNING", startedAt: startedAt.toISOString() }) } });
    res.on("finish", () => {
      void prisma.auditLog.create({ data: { code: `CRON-${runId}-END`, actorId: "SYSTEM_CRON", action: "CRON_JOB_STATE", entity: "CronJob", entityId: job,
        details: JSON.stringify({ runId, state: res.statusCode < 400 && res.statusCode !== 207 ? "SUCCEEDED" : "FAILED", startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), httpStatus: res.statusCode }) } })
        .catch(error => console.error("Cron completion telemetry could not be persisted", error));
    });
    next();
  } catch { res.status(503).json({ error: "Cannot start job without durable execution telemetry." }); }
});


/**
 * POST /api/cron/daily-backup
 * Triggers an automated database snapshot, compresses with Gzip, applies 30-day retention pruning,
 * and streams to Google Cloud Storage (GCS).
 */
router.post("/daily-backup", async (req: Request, res: Response) => {
  const startTime = Date.now();
  const timestamp = getTimestamp()+"-"+randomUUID().slice(0,8);
  const databaseUrl = process.env.DATABASE_URL || "";

  try {
    const backupsDir = path.resolve(process.env.BACKUP_DIRECTORY || path.join(process.cwd(), "backups"));
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
    }

    const isPostgres = databaseUrl.startsWith("postgresql://") || databaseUrl.startsWith("postgres://");
    let finalArchive: string;

    if (isPostgres) {
      const rawDumpPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql`);
      finalArchive = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql.gz`);

      fs.closeSync(fs.openSync(rawDumpPath,"wx",0o600));
      // R18: Non-blocking asynchronous child process execution
      await execFileAsync("pg_dump", [
        "--clean",
        "--if-exists",
        "--no-owner",
        "--no-privileges",
        "--format=plain",
        "-f",
        rawDumpPath,
      ],{env:postgresConnection(databaseUrl).env});

      await gzipFile(rawDumpPath, finalArchive, true);
    } else {
      // Development SQLite backup: resolve exact active SQLite file from Prisma connection
      const sqlitePath = await getActiveSqliteFilePath(prisma);
      const tempCopyPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db`);
      finalArchive = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db.gz`);

      await createSqliteSnapshot(sqlitePath, tempCopyPath);
      await gzipFile(tempCopyPath, finalArchive, true);
    }

    const stats = fs.statSync(finalArchive);
    const sizeMb = stats.size > 0 ? Math.max(0.001, Number((stats.size / (1024 * 1024)).toFixed(3))) : 0;

    // Off-site Cloud Storage Sync
    const cloudSyncResult = await uploadToCloudStorage(finalArchive, path.basename(finalArchive));

    // R10: Fail and alert if durable backup fails in production or when cloud upload is strictly required
    const requireCloud = process.env.NODE_ENV === "production" || req.body?.requireCloudUpload === true;
    if (requireCloud && !cloudSyncResult.success) {
      const errorMsg = cloudSyncResult.message || "Provider error / no cloud bucket configured";
      await prisma.notification.create({
        data: {
          code: `NOTIF-BAK-FAIL-${Date.now().toString().slice(-6)}`,
          role: "System Admin",
          title: "CRITICAL: Offsite Cloud Backup Failed",
          message: `Daily database backup ${path.basename(finalArchive)} failed to upload to cloud storage. Local copy retained.`,
          isRead: false,
        }
      });
      console.error("[CRON ALERT] Production backup cloud upload failed:", errorMsg);
      return sendServerError(res, req, cloudSyncResult, "Durable cloud backup failed");
    }

    // Failed mandatory off-site transfer retains earlier local recovery points.
    const { pruned, retained } = pruneOldBackups(backupsDir, 30);

    // Audit Log Entry
    const auditCode = `AUD-CRON-BAK-${Date.now().toString().slice(-6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        actorId: "SYSTEM_CRON",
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
      error: "Failed to execute daily database backup",
    });
  }
});

/**
 * POST /api/cron/zatca-queue-sync
 * Scans invoices pending ZATCA clearance or reporting and retries transmission
 */
router.post("/zatca-queue-sync", handleZatcaQueueSync);

/**
 * POST /api/cron/fleet-maintenance-check
 * Scans equipment usage and schedule to trigger servicing alerts
 */
router.post("/fleet-maintenance-check", async (req: Request, res: Response) => {
  const startTime = Date.now();

  try {
    // R20: Remove take: 10 to calculate true cumulative operating hours across all usages, resetting on completed maintenance
    const equipmentList = await prisma.equipment.findMany({
      where: {
        status: { not: "DECOMMISSIONED" },
      },
      include: {
        usages: {
          orderBy: { date: "desc" },
        },
        maintenances: {
          where: { status: "COMPLETED" },
          orderBy: { completedDate: "desc" },
          take: 1,
        },
      },
    });

    let flaggedCount = 0;
    let notificationsDispatched = 0;
    const flaggedUnits: string[] = [];

    for (const eq of equipmentList) {
      // Calculate true operating hours since the last completed maintenance
      const lastCompletedDate = eq.maintenances[0]?.completedDate;
      const relevantUsages = lastCompletedDate
        ? eq.usages.filter(u => new Date(u.date).getTime() > new Date(lastCompletedDate).getTime())
        : eq.usages;
      const totalHours = relevantUsages.reduce((sum, u) => sum + (u.hoursUsed || 0), 0);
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
        actorId: "SYSTEM_CRON",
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
      error: "Failed to execute fleet maintenance check",
    });
  }
});

/**
 * POST /api/cron/reconcile-dry-run
 * Executes the ledger reconciliation engine in strictly read-only --dry-run mode and logs telemetry.
 */
router.post("/reconcile-dry-run", async (_req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const report = await runAutoHealAndReconcile({ dryRun: true, prisma });
    const auditCode = `AUD-CRON-REC-${Date.now()}-${randomUUID().slice(0, 6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        actorId: "SYSTEM_CRON",
        action: "CRON_RECONCILE_DRY_RUN",
        entity: "Account",
        entityId: "LEDGER_RECONCILIATION",
        details: `Scheduled read-only reconciliation dry-run completed: ${report.proposedPlan.length} proposed actions, ${report.counts.reconciledAccountsCount} accounts flagged, ${report.counts.flaggedDiscrepantJournalsCount} discrepant journals.`,
      },
    });
    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "reconcile-dry-run",
      durationMs: Date.now() - startTime,
      details: {
        isDryRun: report.isDryRun,
        proposedActionsCount: report.proposedPlan.length,
        counts: report.counts,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] Reconciliation dry-run failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "reconcile-dry-run",
      error: "Failed to execute read-only ledger reconciliation check",
    });
  }
});

/**
 * POST /api/cron/cleanup-consumed-tokens
 * Purges expired rows from ConsumedDownloadToken to bound table growth while keeping active tokens blocked through expiry.
 */
router.post("/cleanup-consumed-tokens", async (_req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const deletedCount = await cleanupExpiredConsumedTokens(prisma);
    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "cleanup-consumed-tokens",
      durationMs: Date.now() - startTime,
      details: {
        deletedExpiredCount: deletedCount,
      },
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "cleanup-consumed-tokens",
      error: "Failed to clean up expired download tokens",
    });
  }
});

/**
 * POST /api/cron/journal-exceptions-check
 * Daily check for unresolved quarantined JournalBalanceException entries.
 * Dispatches one deduplicated notification to finance approvers when unresolvedCount > 0.
 */
router.post("/journal-exceptions-check", async (_req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const cutoff30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [unresolvedCount, agedOver30DaysCount] = await Promise.all([
      prisma.journalBalanceException.count({ where: { resolvedAt: null } }),
      prisma.journalBalanceException.count({
        where: { resolvedAt: null, detectedAt: { lt: cutoff30d } },
      }),
    ]);

    let notificationCreated = false;
    if (unresolvedCount > 0) {
      const notifTitle = `Quarantined Journal Exceptions Pending (${unresolvedCount})`;
      const existingUnread = await prisma.notification.findFirst({
        where: {
          role: "Finance Manager",
          title: notifTitle,
          isRead: false,
        },
      });

      if (!existingUnread) {
        const notifCode = `NOTIF-JEX-${Date.now().toString().slice(-6)}-${randomUUID().slice(0, 4).toUpperCase()}`;
        await prisma.notification.create({
          data: {
            code: notifCode,
            role: "Finance Manager",
            title: notifTitle,
            message: `${unresolvedCount} unresolved quarantined journal balance exception(s) require finance approver review (${agedOver30DaysCount} older than 30 days).`,
            isRead: false,
          },
        });
        notificationCreated = true;
      }
    }

    const auditCode = `AUD-CRON-JEX-${Date.now()}-${randomUUID().slice(0, 6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        actorId: "SYSTEM_CRON",
        action: "CRON_JOURNAL_EXCEPTIONS_CHECK",
        entity: "JournalBalanceException",
        entityId: "DAILY_CHECK",
        details: `Daily journal balance exceptions check completed. Unresolved: ${unresolvedCount}, Older than 30d: ${agedOver30DaysCount}, Notification created: ${notificationCreated}.`,
      },
    });

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "journal-exceptions-check",
      durationMs: Date.now() - startTime,
      unresolvedCount,
      agedOver30DaysCount,
      notificationCreated,
      details: {
        unresolvedCount,
        agedOver30DaysCount,
        notificationCreated,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] Journal exceptions check failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "journal-exceptions-check",
      error: "Failed to check quarantined journal balance exceptions",
    });
  }
});

/**
 * POST /api/cron/inventory-reconciliation
 * Reconciles WarehouseStock (qty * WAC) + StockInTransit against GL accounts 1300 & 1310.
 * Creates a deduplicated notification for Finance Manager approvers whenever a difference > SAR 0.01 exists.
 */
router.post("/inventory-reconciliation", async (_req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const report = await computeInventoryReconciliation(prisma, {});
    let notificationCreated = false;

    if (!report.isReconciled) {
      const notifTitle = `Inventory-to-GL Reconciliation Drift (SAR ${report.totals.totalDifference.toFixed(2)})`;
      const existingUnread = await prisma.notification.findFirst({
        where: {
          role: "Finance Manager",
          title: notifTitle,
          isRead: false,
        },
      });

      if (!existingUnread) {
        const notifCode = `NOTIF-IREC-${Date.now().toString().slice(-6)}-${randomUUID().slice(0, 4).toUpperCase()}`;
        await prisma.notification.create({
          data: {
            code: notifCode,
            role: "Finance Manager",
            title: notifTitle,
            message: `Stock-to-ledger reconciliation found a variance: On-hand diff SAR ${report.totals.onHandDifference.toFixed(2)} (1300 GL ${report.totals.glInventory1300.toFixed(2)} vs subledger ${report.totals.subledgerOnHandTotal.toFixed(2)}), In-transit diff SAR ${report.totals.inTransitDifference.toFixed(2)} (1310 GL ${report.totals.glInTransit1310.toFixed(2)} vs subledger ${report.totals.subledgerInTransitTotal.toFixed(2)}), ${report.totals.discrepancyCount} material discrepancy(ies).`,
            isRead: false,
          },
        });
        notificationCreated = true;
      }
    }

    const auditCode = `AUD-CRON-IREC-${Date.now()}-${randomUUID().slice(0, 6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        actorId: "SYSTEM_CRON",
        action: "CRON_INVENTORY_RECONCILIATION",
        entity: "InventoryReconciliation",
        entityId: report.asOfAccountingDate,
        details: `Inventory reconciliation completed. Reconciled: ${report.isReconciled}, TotalDiff: SAR ${report.totals.totalDifference.toFixed(2)}, OnHandDiff: SAR ${report.totals.onHandDifference.toFixed(2)}, InTransitDiff: SAR ${report.totals.inTransitDifference.toFixed(2)}, Discrepancies: ${report.totals.discrepancyCount}, NotificationCreated: ${notificationCreated}.`,
      },
    });

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "inventory-reconciliation",
      durationMs: Date.now() - startTime,
      isReconciled: report.isReconciled,
      notificationCreated,
      totals: report.totals,
      discrepancyCount: report.totals.discrepancyCount,
    });
  } catch (err: any) {
    console.error("[CRON ERROR] Inventory reconciliation failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "inventory-reconciliation",
      error: "Failed to run inventory reconciliation check",
    });
  }
});

/**
 * GET /api/cron/status
 * Telemetry endpoint providing status of background cron workers
 */
router.get("/status", async (req: Request, res: Response) => {
  try {
    return res.status(200).json(await getCronHealth());
  } catch (err: any) {
    return sendServerError(res, req, err, "Failed to retrieve cron status");
  }
});

export default router;
