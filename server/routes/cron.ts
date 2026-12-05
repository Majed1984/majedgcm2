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
import { zatcaProvider } from "../lib/zatcaProvider";
import { executeDurableInvoiceIssuance } from "./finance";
import { pruneOldBackups, gzipFile, uploadToCloudStorage } from "../../scripts/backup-db";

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
  const token = tokenFromBearer || tokenFromHeader;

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
          message: `Daily database backup ${path.basename(finalArchive)} failed to upload to cloud storage: ${errorMsg}. Local copy retained.`,
          isRead: false,
        }
      });
      console.error("[CRON ALERT] Production backup cloud upload failed:", errorMsg);
      return res.status(500).json({
        success: false,
        timestamp: new Date().toISOString(),
        task: "daily-backup",
        error: `Durable cloud backup failed: ${errorMsg}`,
        details: {
          archive: path.basename(finalArchive),
          sizeMb,
          cloudSync: cloudSyncResult,
        }
      });
    }

    // Failed mandatory off-site transfer retains earlier local recovery points.
    const { pruned, retained } = pruneOldBackups(backupsDir, 30);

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
let zatcaSyncInFlight = false;

export async function runZatcaQueueSync(actor?: { id?: string; email?: string; role?: string }) {
  if (zatcaSyncInFlight) {
    return { skipped: true, reason: "ZATCA queue sync already in progress", scanned: 0, cleared: 0, failed: 0, processedCodes: [] as string[] };
  }
  zatcaSyncInFlight = true;
  try {
    const pendingInvoices = await prisma.financeInvoice.findMany({
      where: {
        OR: [
          {
            isIssued: true,
            OR: [{ zatcaClearanceStatus: null }, { zatcaClearanceStatus: "PENDING" }],
          },
          {
            isIssued: false,
            issuanceStatus: { in: ["SUBMITTED_ACCEPTED", "FAILED_RETRYABLE"] },
          },
        ],
      },
      include: {
        client: true,
        lines: { orderBy: { lineNumber: "asc" } },
      },
      take: 25,
      orderBy: { createdAt: "asc" },
    });

    const settings = await getSystemSettings();
    let clearedCount = 0;
    let failedCount = 0;
    const processedCodes: string[] = [];

    for (const inv of pendingInvoices) {
      try {
        // Delegate unissued / recovery-pending invoices to the durable issuance coordinator so
        // CLAIMED locking, SUBMITTED_ACCEPTED artifact recovery, GL posting, and UNPAID status sync stay atomic.
        if (!inv.isIssued) {
          const outcome = await executeDurableInvoiceIssuance({
            invoiceId: inv.id,
            user: actor || { id: "cron-zatca-sync", email: "cron@gcm.sa", role: "System Admin" },
            role: actor?.role || "System Admin",
            alreadyIssuedStatusCode: 200,
          });
          if (outcome.ok) {
            clearedCount++;
          } else {
            failedCount++;
          }
          processedCodes.push(inv.code);
          continue;
        }

        // Already-issued invoice (e.g. POS B2C offline-queued sale): ensure GL exists before reporting!
        const existingGl = await prisma.journalEntry.findFirst({
          where: { referenceType: { in: ["INVOICE", "POS_SALE", "POS_REFUND"] }, referenceId: inv.id },
          select: { id: true },
        });
        if (!existingGl) {
          const outcome = await executeDurableInvoiceIssuance({
            invoiceId: inv.id,
            user: actor || { id: "cron-zatca-sync", email: "cron@gcm.sa", role: "System Admin" },
            role: actor?.role || "System Admin",
            alreadyIssuedStatusCode: 200,
          });
          if (outcome.ok) clearedCount++;
          else failedCount++;
          processedCodes.push(inv.code);
          continue;
        }

        const vatRate = Number(settings.vatRate ?? 0.15);
        const baseAmount = roundHalala(inv.amount);
        const vatAmount = inv.vatAmount !== null && inv.vatAmount !== undefined ? roundHalala(inv.vatAmount) : roundHalala(baseAmount * vatRate);
        const grossAmount = inv.grossAmount !== null && inv.grossAmount !== undefined ? roundHalala(inv.grossAmount) : roundHalala(baseAmount + vatAmount);

        const isB2cSimplified = String(inv.invoiceSubtype || "0100000") === "0200000";
        const prevInv = await prisma.financeInvoice.findFirst({
          where: { isIssued: true, zatcaInvoiceHash: { not: null }, id: { not: inv.id } },
          orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
          select: { zatcaInvoiceHash: true },
        });
        const rawTypeCode = String(inv.invoiceTypeCode || "388");
        const safeTypeCode: "388" | "381" | "383" = rawTypeCode === "381" ? "381" : rawTypeCode === "383" ? "383" : "388";
        const safeSubtype: "0100000" | "0200000" = isB2cSimplified ? "0200000" : "0100000";
        const commonPayload = {
          id: inv.id,
          code: inv.code,
          uuid: inv.zatcaUuid || undefined,
          icv: inv.icv || undefined,
          previousInvoiceHash: inv.zatcaPreviousInvoiceHash || prevInv?.zatcaInvoiceHash || undefined,
          invoiceTypeCode: safeTypeCode,
          invoiceSubtype: safeSubtype,
          adjustmentReason: inv.adjustmentReason || undefined,
          clientId: inv.clientId,
          amount: baseAmount,
          vatAmount,
          sellerName: settings.companyName,
          vatRegistrationNumber: settings.vatRegistrationNumber || settings.vatNumber,
          sellerCrNumber: settings.crNumber,
          sellerStreet: settings.street || settings.address,
          sellerBuildingNumber: settings.buildingNumber,
          sellerCity: settings.city,
          sellerPostalZone: settings.postalZone || settings.postalCode,
          clientName: inv.client?.name || "",
          clientVatNumber: inv.client?.vatNumber || "",
          clientStreet: inv.client?.street || "",
          clientBuildingNumber: inv.client?.buildingNumber || "",
          clientCity: inv.client?.city || "",
          clientPostalZone: inv.client?.postalZone || "",
          lines: inv.lines.map((l) => ({
            id: String(l.lineNumber),
            name: l.name,
            quantity: l.quantity,
            unitCode: l.unitCode,
            unitPrice: l.unitPrice,
            taxCategoryCode: l.taxCategoryCode,
            vatRate: l.vatRate,
            exemptionReasonCode: l.taxExemptionReasonCode || undefined,
            exemptionReasonText: l.taxExemptionReason || undefined,
          })),
        };
        const result = isB2cSimplified
          ? await zatcaProvider.submitInvoiceForReporting({ ...commonPayload, strictValidation: false })
          : await zatcaProvider.submitInvoiceForClearance(commonPayload);

        if (result.status === "CLEARED" || result.status === "REPORTED") {
          await prisma.financeInvoice.update({
            where: { id: inv.id },
            data: {
              vatAmount,
              grossAmount,
              zatcaClearanceStatus: result.status,
              zatcaComplianceStatus: result.complianceStatus,
              zatcaQrCode: result.qrCode,
              zatcaUuid: result.uuid,
              zatcaInvoiceHash: result.invoiceHash,
              zatcaPreviousInvoiceHash: result.previousInvoiceHash,
              zatcaSignedXml: result.clearedInvoiceXml || null,
              zatcaSubmittedAt: new Date(),
              zatcaXmlUrl: result.xmlUrl,
            },
          });
          clearedCount++;
        } else {
          await prisma.financeInvoice.update({
            where: { id: inv.id },
            data: {
              zatcaClearanceStatus: "REJECTED",
              zatcaSubmittedAt: new Date(),
            },
          });
          failedCount++;
        }
        processedCodes.push(inv.code);
      } catch (invoiceErr) {
        failedCount++;
        console.warn(`[CRON ZATCA] Failed clearance for ${inv.code}:`, invoiceErr);
      }
    }

    const auditCode = `AUD-CRON-ZATCA-${Date.now().toString().slice(-6)}-${randomUUID().slice(0, 6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        action: "CRON_ZATCA_SYNC",
        entity: "FinanceInvoice",
        entityId: `${pendingInvoices.length}_invoices`,
        details: `ZATCA queue sync executed. Scanned: ${pendingInvoices.length}, Cleared: ${clearedCount}, Failed: ${failedCount}. Codes: ${processedCodes.join(", ") || "None"}`,
      },
    });

    return { skipped: false, scanned: pendingInvoices.length, cleared: clearedCount, failed: failedCount, processedCodes };
  } finally {
    zatcaSyncInFlight = false;
  }
}

router.post("/zatca-queue-sync", async (req: Request, res: Response) => {
  const startTime = Date.now();

  try {
    const syncResult = await runZatcaQueueSync();
    if (syncResult.skipped) {
      return res.status(409).json({
        success: false,
        task: "zatca-queue-sync",
        error: syncResult.reason,
      });
    }
    const pendingInvoices = { length: syncResult.scanned };
    const clearedCount = syncResult.cleared;
    const failedCount = syncResult.failed;
    const processedCodes = syncResult.processedCodes;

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
      error: err.message || "Failed to clean up expired download tokens",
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
        { name: "cleanup-consumed-tokens", schedule: "*/5 * * * * (Every 5 mins)", status: "SCHEDULED" },
      ],
      recentExecutions: recentCronLogs,
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Failed to retrieve cron status" });
  }
});

export default router;
