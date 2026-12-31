import { sendRouteError, sendServerError } from "./lib/http-runtime";
import { applyNumericAccess } from "./services/money-field-access";
import { validateMfaSession } from "./services/mfa";
import { withProjectAccess } from "./services/project-access";
import { roundHalala } from "../src/lib/money";
import { enquiryCategorySchema, projectDisciplineSchema } from "../src/lib/enquiryClassification";
import express from "express";
export const notificationsRouter = express.Router();

if (!process.env.JWT_SECRET) {
  throw new Error("FATAL: JWT_SECRET environment variable is missing or empty. Server cannot start securely without a configured JWT_SECRET.");
}
export const JWT_SECRET = process.env.JWT_SECRET;

import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { prisma } from "./db";
import { normalizeEmail, resolveLoginUserIdentity } from "./lib/email-identity";
import { accountingDayRange, accountingYear, isPureDateString } from "./lib/accounting-date";
import { GoogleGenAI, Type } from "@google/genai";
import { format } from "date-fns";
import { 
  bindServerDatabase,
  generateCode, 
  hasPermission, 
  validateApprover, 
  shouldMask, 
  maskValue, 
  logAudit, 
  getDocumentDownloadUrl, 
  createInvoiceReadyRecord,
  ROLES,
  Role,
  PERMISSIONS,
  normalizeRole,
  formatAuditUser,
  AuditUserActor,
  EXECUTIVE_DASHBOARD_ROLES,
  canAccessExecutiveDashboard
} from "../src/lib/erp-engines";

bindServerDatabase(prisma);

/**
 * Exact 2-decimal Saudi Halala rounding (0.01 SAR) per ZATCA Fatoora BR-KSA-DEC-01 & SOCPA GL rules.
 */
export { roundHalala } from "../src/lib/money";

// In-memory revocation set for instant session invalidation upon user deactivation
const revokedUserIds = new Set<string>();
const revokedUserEmails = new Set<string>();

export function revokeUserSession(userId?: string | null, email?: string | null) {
  if (userId) revokedUserIds.add(String(userId));
  if (email) {
    const normalized = normalizeEmail(email);
    if (normalized) revokedUserEmails.add(normalized);
  }
}

export function restoreUserSession(userId?: string | null, email?: string | null) {
  if (userId) revokedUserIds.delete(String(userId));
  if (email) {
    const normalized = normalizeEmail(email);
    if (normalized) revokedUserEmails.delete(normalized);
  }
}

export function escapeHtml(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isSameActor(
  auditDetailsOrCreator: string | null | undefined,
  user: any,
  role: string
): boolean {
  if (!auditDetailsOrCreator) return false;
  const match = auditDetailsOrCreator.match(/\[User: (.*?)\]/);
  const creatorStr = match ? match[1].trim() : auditDetailsOrCreator.trim();
  if (!creatorStr) return false;

  const creatorIdMatch = creatorStr.match(/\[id:(.*?)\]/);
  const creatorEmailMatch = creatorStr.match(/<(.*?)>/);
  const creatorId = creatorIdMatch ? creatorIdMatch[1].trim() : null;
  const creatorEmail = creatorEmailMatch ? creatorEmailMatch[1].trim().toLowerCase() : null;

  const currentId = user?.id ? String(user.id).trim() : null;
  const currentEmail = user?.email ? String(user.email).trim().toLowerCase() : null;
  const currentName = user?.name ? String(user.name).trim() : null;

  if (creatorId && currentId) {
    return creatorId === currentId;
  }
  if (creatorEmail && currentEmail) {
    return creatorEmail === currentEmail;
  }
  if (currentId && creatorStr === currentId) return true;
  if (currentEmail && creatorStr.toLowerCase() === currentEmail) return true;
  if (currentName && creatorStr === currentName) return true;
  if (creatorStr === formatAuditUser(user || role)) return true;

  if (!creatorId && !creatorEmail && creatorStr === role) {
    return true;
  }
  return false;
}

export const MAX_LOCAL_TOKEN_CACHE_SIZE = 500;
export const consumedDownloadTokens = new Set<string>();
const consumedTokenExpiryMap = new Map<string, number>();

export function recordLocalConsumedToken(jti: string, expiresAtMs: number): void {
  const now = Date.now();
  // Prune expired entries first
  for (const [k, exp] of consumedTokenExpiryMap.entries()) {
    if (exp <= now) {
      consumedTokenExpiryMap.delete(k);
      consumedDownloadTokens.delete(k);
    }
  }
  // Bound cache size using FIFO eviction
  while (consumedDownloadTokens.size >= MAX_LOCAL_TOKEN_CACHE_SIZE) {
    const oldestKey = consumedDownloadTokens.values().next().value;
    if (!oldestKey) break;
    consumedDownloadTokens.delete(oldestKey);
    consumedTokenExpiryMap.delete(oldestKey);
  }
  consumedDownloadTokens.add(jti);
  consumedTokenExpiryMap.set(jti, expiresAtMs);
}

/**
 * Structured detection for unique constraint violations on ConsumedDownloadToken.jti
 * across Prisma (P2002), PostgreSQL (SQLSTATE 23505), and SQLite (SQLITE_CONSTRAINT_UNIQUE).
 */
export function isUniqueConstraintViolation(err: any): boolean {
  if (!err || typeof err !== "object") return false;
  if (err.code === "P2002") return true;
  if (err.code === "23505" || err?.cause?.code === "23505" || err?.meta?.code === "23505") return true;
  if (err.code === "SQLITE_CONSTRAINT_UNIQUE" || err.code === "SQLITE_CONSTRAINT") return true;
  if (Array.isArray(err?.meta?.target) && err.meta.target.includes("jti")) return true;
  const msg = String(err.message || "");
  if (
    msg.includes("Unique constraint failed") ||
    msg.includes("duplicate key value violates unique constraint") ||
    msg.includes("ConsumedDownloadToken_jti_key") ||
    msg.includes("SQLITE_CONSTRAINT_UNIQUE")
  ) {
    return true;
  }
  return false;
}

export function createScopedDownloadToken(
  user: { id: string; email?: string; name?: string; role: string; sessionVersion?: number; mfaVersion?: number; amr?: string[] },
  resourcePath: string,
  expiresInSeconds: number = 60
): string {
  const normalizedResourcePath = String(resourcePath || "").split("?")[0].trim();
  const jti = `dt-${crypto.randomUUID()}-${crypto.randomBytes(12).toString("hex")}`;
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sessionVersion: user.sessionVersion ?? 0, mfaVersion: user.mfaVersion, amr: user.amr,
      purpose: "download",
      jti,
      resourcePath: normalizedResourcePath,
    },
    JWT_SECRET,
    { expiresIn: `${Math.max(5, Math.min(300, expiresInSeconds))}s` }
  );
}

export async function cleanupExpiredConsumedTokens(customPrisma: any = prisma): Promise<number> {
  const now = new Date();
  const nowMs = now.getTime();
  for (const [k, exp] of consumedTokenExpiryMap.entries()) {
    if (exp <= nowMs) {
      consumedTokenExpiryMap.delete(k);
      consumedDownloadTokens.delete(k);
    }
  }
  const result = await customPrisma.consumedDownloadToken.deleteMany({
    where: {
      expiresAt: {
        lt: now,
      },
    },
  });
  return result.count;
}

let cleanupIntervalHandle: ReturnType<typeof setInterval> | null = null;

export function startConsumedTokenCleanupScheduler(
  intervalMs: number = 5 * 60 * 1000,
  customPrisma: any = prisma
): ReturnType<typeof setInterval> {
  if (cleanupIntervalHandle) {
    clearInterval(cleanupIntervalHandle);
  }
  cleanupIntervalHandle = setInterval(async () => {
    const runId = crypto.randomUUID(), startedAt = new Date().toISOString();
    const record = async (state: string) => {
      // Lightweight injected clients remain usable in deterministic scheduler tests.
      if (customPrisma !== prisma) return;
      await customPrisma.auditLog.create({data:{code:`CRON-CLEANUP-${runId}-${state}`,actorId:"SYSTEM_CRON",action:"CRON_JOB_STATE",entity:"CronJob",entityId:"cleanup-consumed-tokens",details:JSON.stringify({runId,state,startedAt,...(state !== "RUNNING" ? {finishedAt:new Date().toISOString()} : {})})}});
    };
    try {
      await record("RUNNING");
      await cleanupExpiredConsumedTokens(customPrisma);
      await record("SUCCEEDED");
    } catch (_err) {
      await record("FAILED").catch(()=>{});
    }
  }, intervalMs);
  if (typeof cleanupIntervalHandle.unref === "function") {
    cleanupIntervalHandle.unref();
  }
  return cleanupIntervalHandle;
}

export function stopConsumedTokenCleanupScheduler(): void {
  if (cleanupIntervalHandle) {
    clearInterval(cleanupIntervalHandle);
    cleanupIntervalHandle = null;
  }
}

export function cookieCsrf(req:any,res:any,next:()=>void) {
  const cookies=parseCookieHeader(req.headers.cookie);
  if (!["GET","HEAD","OPTIONS"].includes(req.method) && cookies.gcm_session &&
      !/^Bearer [^\s]+$/i.test(req.headers.authorization || "") &&
      (!cookies.gcm_csrf || cookies.gcm_csrf !== req.headers["x-csrf-token"]))
    return res.status(403).json({error:"Invalid or missing CSRF token.",code:"CSRF_TOKEN_INVALID"});
  next();
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch { delete out[k]; } }
  }
  return out;
}

export function setAuthCookies(req: any, res: any, token: string): string {
  const csrfToken = crypto.randomBytes(32).toString("hex");
  const isSecure = process.env.NODE_ENV === "production" || req?.secure === true || req?.headers?.["x-forwarded-proto"] === "https";
  const secureFlag = isSecure ? "; Secure" : "";
  const maxAge = 8 * 60 * 60; // 8 hours matching JWT expiry
  res.setHeader("Set-Cookie", [
    `gcm_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureFlag}`,
    `gcm_csrf=${encodeURIComponent(csrfToken)}; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureFlag}`,
  ]);
  return csrfToken;
}

export function clearAuthCookies(req: any, res: any): void {
  const isSecure = process.env.NODE_ENV === "production" || req?.secure === true || req?.headers?.["x-forwarded-proto"] === "https";
  const secureFlag = isSecure ? "; Secure" : "";
  res.setHeader("Set-Cookie", [
    `gcm_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureFlag}`,
    `gcm_csrf=; SameSite=Strict; Path=/; Max-Age=0${secureFlag}`,
  ]);
}

export const authenticateToken = (req: any, res: any, next: any) => {
  const authHeader = req.headers["authorization"];
  const bearerToken = authHeader && authHeader.split(" ")[1];
  const cookies = parseCookieHeader(req.headers["cookie"]);
  const cookieToken = !bearerToken ? cookies["gcm_session"] : undefined;
  const queryToken = (req.query?.downloadToken || req.query?.token) as string | undefined;
  const isFromQuery = !bearerToken && !cookieToken && Boolean(queryToken);
  const token = bearerToken || cookieToken || queryToken;

  if (!token) {
    return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" });
  }

  // 4f: Enforce double-submit CSRF protection when authenticating via session cookie on mutating requests
  if (cookieToken && !bearerToken && !["GET", "HEAD", "OPTIONS"].includes(String(req.method || "GET").toUpperCase())) {
    const csrfCookie = cookies["gcm_csrf"] || "";
    const csrfHeader = String(req.headers["x-csrf-token"] || "");
    if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
      return res.status(403).json({ error: "Invalid or missing CSRF token.", code: "CSRF_TOKEN_INVALID" });
    }
  }

  jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] }, async (err: any, decoded: any) => {
    if (err || !decoded) {
      return res.status(401).json({
        error: "Unauthorized",
        message: err?.name === "TokenExpiredError" ? "Session expired. Please log in again." : "Invalid authentication token",
        code: err?.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN"
      });
    }

    if (decoded.purpose && decoded.purpose !== "download") return res.status(401).json({ error: "Complete MFA authentication first", code: "MFA_REQUIRED" });
    // Reject reusable session tokens passed in URL query parameters (?token=...)
    if (isFromQuery && decoded.purpose !== "download") {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Reusable session tokens are forbidden in URL query strings. Use Authorization header or a short-lived scoped download token.",
        code: "QUERY_SESSION_TOKEN_FORBIDDEN"
      });
    }

    // Pre-validate method and resource path for scoped download tokens before any DB calls
    let downloadScope: string | null = null;
    if (decoded.purpose === "download") {
      if (req.method !== "GET") {
        return res.status(403).json({
          error: "Access denied",
          message: "Scoped download tokens are only valid for GET requests.",
          code: "SCOPED_TOKEN_METHOD_FORBIDDEN"
        });
      }
      const reqFullPath = (req.originalUrl || `${req.baseUrl || ""}${req.path || ""}`).split("?")[0];
      const reqSubPath = `${req.baseUrl || ""}${req.path || ""}`.split("?")[0];
      const allowedPath = String(decoded.resourcePath || "").split("?")[0];
      const allowedWithoutApi = allowedPath.replace(/^\/api/, "");
      if (
        !allowedPath ||
        (reqFullPath !== allowedPath &&
          reqSubPath !== allowedPath &&
          reqFullPath !== `/api${allowedWithoutApi}` &&
          reqSubPath !== allowedWithoutApi)
      ) {
        return res.status(403).json({
          error: "Access denied",
          message: `Scoped download token is not valid for resource path '${reqFullPath}'.`,
          code: "SCOPED_TOKEN_PATH_MISMATCH"
        });
      }
      downloadScope = allowedPath || reqFullPath;
    }

    // 1. Complete live session validation against database BEFORE inserting consumption record
    // (Never short-circuit on process-local memory so multi-instance reactivations take effect immediately)
    let dbUser: any = null;
    try {
      if (decoded.id) {
        dbUser = await prisma.user.findUnique({
          where: { id: String(decoded.id) },
          select: { id: true, email: true, name: true, role: true, isActive: true, sessionVersion:true }
        });
      }
      if (!decoded.id && !dbUser && decoded.email) {
        const resolution = await resolveLoginUserIdentity(prisma, String(decoded.email));
        if (resolution.status === "RESOLVED") {
          dbUser = {
            id: resolution.user.id,
            email: resolution.user.email,
            name: resolution.user.name,
            role: resolution.user.role,
            isActive: resolution.user.isActive, sessionVersion:resolution.user.sessionVersion,
          };
        }
      }
    } catch (_dbErr) {
      // Temporary database failure during user lookup: return retryable 503 with Retry-After and DO NOT consume token
      res.setHeader("Retry-After", "1");
      return res.status(503).json({
        error: "Service Unavailable",
        message: "Unable to verify session status against database. Please retry.",
        code: "AUTH_DB_UNAVAILABLE",
        retryable: true
      });
    }

    if (!dbUser) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "Authenticated user record does not exist.",
        code: "USER_NOT_FOUND"
      });
    }

    if (!dbUser.isActive) {
      revokeUserSession(dbUser.id, dbUser.email);
      return res.status(401).json({
        error: "Account deactivated",
        message: "Your user account has been deactivated. Access is revoked.",
        code: "USER_DEACTIVATED"
      });
    }

    const normalizedLiveRole = normalizeRole(dbUser.role);
    if (!normalizedLiveRole) {
      return res.status(403).json({
        error: "Access denied",
        message: "Authenticated user has an unrecognized or invalid role assignment.",
        code: "INVALID_USER_ROLE"
      });
    }

    try { await validateMfaSession(dbUser, decoded); } catch (e: any) { return sendRouteError(res, res.req, e, e?.httpStatus, "Authentication temporarily unavailable", () => ({ error: e.httpStatus ? e.message : "Authentication temporarily unavailable", code: "MFA_REQUIRED" })); }

    // 3. Enforce atomic single-use consumption via database uniqueness constraint AFTER live user validation succeeds
    if (decoded.purpose === "download") {
      const tokenId = String(decoded.jti || token);
      const expiresAtDate = new Date((decoded.exp || Math.floor(Date.now() / 1000) + 60) * 1000);

      // The database unique index on ConsumedDownloadToken.jti is the sole authority for one-time consumption
      try {
        await prisma.consumedDownloadToken.create({
          data: {
            jti: tokenId,
            scope: downloadScope || "/",
            userId: dbUser.id ? String(dbUser.id) : null,
            expiresAt: expiresAtDate,
          }
        });
        recordLocalConsumedToken(tokenId, expiresAtDate.getTime());
      } catch (tokenErr: any) {
        if (isUniqueConstraintViolation(tokenErr)) {
          recordLocalConsumedToken(tokenId, expiresAtDate.getTime());
          return res.status(401).json({
            error: "Unauthorized",
            message: "Scoped download token has already been consumed. Download tokens are strictly single-use to prevent replay across all server instances.",
            code: "TOKEN_ALREADY_USED"
          });
        }

        // Temporary database failure: return a retryable 503 with Retry-After and DO NOT mark the token as consumed
        res.setHeader("Retry-After", "1");
        return res.status(503).json({
          error: "Service Unavailable",
          message: "Database temporarily unavailable to verify download token. Please retry.",
          code: "DATABASE_TEMPORARILY_UNAVAILABLE",
          retryable: true
        });
      }
    }

    // Always use live DB role, name, email, and id — never honor x-user-role or stale JWT role claims
    req.user = {
      ...decoded,
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: normalizeRole(dbUser.role) || dbUser.role
    };
    return withProjectAccess(req.user, next);
  });
};

export async function withSerializableTransaction<T>(
  fn: (tx: any) => Promise<T>,
  options: { maxRetries?: number; timeoutMs?: number; dbClient?: any } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 10;
  const timeoutMs = options.timeoutMs ?? 15000;
  const db = options.dbClient || prisma;
  const isPostgres =
    (process.env.DATABASE_URL || "").startsWith("postgres://") ||
    (process.env.DATABASE_URL || "").startsWith("postgresql://");

  let lastErr: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      if (isPostgres) {
        return await db.$transaction(fn, {
          isolationLevel: "Serializable" as any,
          maxWait: 10000,
          timeout: timeoutMs,
        });
      } else {
        return await db.$transaction(fn, {
          maxWait: 10000,
          timeout: timeoutMs,
        });
      }
    } catch (err: any) {
      lastErr = err;
      if (err?.httpStatus && err.httpStatus < 500) {
        throw err;
      }
      if (
        err?.code === "GL_ACCOUNT_MISSING" ||
        err?.code === "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH" ||
        err?.code === "OVERPAYMENT_REJECTED" ||
        err?.code === "INVOICE_ALREADY_ISSUED" ||
        err?.code === "INVOICE_ISSUANCE_IN_PROGRESS" ||
        err?.code === "PAYROLL_BATCH_ALREADY_PAID" ||
        err?.code === "PAYROLL_BATCH_CONCURRENT_MODIFICATION" ||
        err?.code === "TIMESHEET_ALREADY_CONSUMED" ||
        err?.code === "INVALID_TIMESHEET_SELECTION" ||
        err?.code === "INVALID_APPROVED_HOURS" ||
        err?.code === "NO_ELIGIBLE_APPROVED_WORK"
      ) {
        throw err;
      }
      const msg = String(err?.message || "");
      const code = String(err?.code || "");
      const metaCode = String(err?.meta?.code || err?.cause?.code || "");
      const isTransientConcurrencyError =
        code === "P2034" ||
        code === "P2028" ||
        code === "40001" ||
        code === "40P01" ||
        metaCode === "40001" ||
        metaCode === "40P01" ||
        msg.includes("database is locked") ||
        msg.includes("SQLITE_BUSY") ||
        msg.includes("Unable to start a transaction") ||
        msg.includes("Transaction already closed") ||
        msg.includes("could not serialize access") ||
        msg.includes("deadlock detected") ||
        msg.includes("Transaction failed due to a write conflict");
      if (!isTransientConcurrencyError || attempt === maxRetries) {
        throw err;
      }
      const delayMs = Math.min(500, 25 * attempt + Math.floor(Math.random() * 50));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}


export async function sendNotification(
  role: string,
  title: string,
  message: string,
  options?: { userId?: string | null; projectId?: string | null }
): Promise<boolean> {
  try {
    const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const code = `NOTIF-${accountingYear()}-${Date.now().toString().slice(-4)}-${uniqueSuffix}`;
    await prisma.notification.create({
      data: {
        code,
        role,
        userId: options?.userId ?? null,
        projectId: options?.projectId ?? null,
        title,
        message
      }
    });
    console.log(JSON.stringify({event:"notification_created",role,targeted:Boolean(options?.userId)}));
    return true;
  } catch (err) {
    console.error("Failed to send notification:", err);
    return false;
  }
}

/**
 * Directs an approval request notification to every active user holding one of the
 * responsible approver roles (excluding the requester when Maker-Checker applies).
 * Falls back to role-addressed notifications if no active users exist yet for a role.
 */
export async function notifyApproverRoles(
  roles: readonly string[],
  title: string,
  message: string,
  options?: { excludeUserId?: string | null; projectId?: string | null }
): Promise<void> {
  const uniqueRoles = Array.from(new Set(roles.filter(Boolean)));
  if (uniqueRoles.length === 0) return;
  try {
    const activeUsers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: uniqueRoles },
      },
      select: { id: true, role: true },
    });

    const eligibleUsers = activeUsers.filter(
      (u) => !options?.excludeUserId || u.id !== options.excludeUserId
    );
    const notifiedRoles = new Set<string>();

    for (const u of eligibleUsers) {
      notifiedRoles.add(u.role);
      await sendNotification(u.role, title, message, {
        userId: u.id,
        projectId: options?.projectId ?? null,
      });
    }

    // Ensure roles without a distinct active user still have a role-scoped alert
    // unless that role was only skipped because the sole user was the excluded requester
    for (const role of uniqueRoles) {
      const hasAnyUserInRole = activeUsers.some((u) => u.role === role);
      if (!notifiedRoles.has(role) && !hasAnyUserInRole) {
        await sendNotification(role, title, message, {
          projectId: options?.projectId ?? null,
        });
      }
    }
  } catch (err) {
    console.error("Failed to notify approver roles:", err);
  }
}
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

    const PORT = 3000;


  notificationsRouter.get("/", async (req: any, res: any) => {
    try {
      const role = (req as any).user?.role as string | undefined;
      const userId = (req as any).user?.id as string | undefined;
      if (!userId || !role) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const where: any = { OR: [{ userId }, { userId: null, role }] };
      const notifs = await prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 20
      });
      res.json(notifs);
    } catch (err) {
      sendServerError(res, req, err, "Failed to load notifications");
    }
  });

  notificationsRouter.post("/read-all", async (req: any, res: any) => {
    try {
      const role = (req as any).user?.role as string | undefined;
      const userId = (req as any).user?.id as string | undefined;
      if (!userId || !role) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const where: any = { isRead: false, OR: [{ userId }, { userId: null, role }] };
      const result = await prisma.notification.updateMany({
        where,
        data: { isRead: true }
      });
      res.json({ success: true, updatedCount: result.count });
    } catch (err) {
      sendServerError(res, req, err, "Failed to mark all notifications as read");
    }
  });

  notificationsRouter.post("/:id/read", async (req: any, res: any) => {
    try {
      const role = (req as any).user?.role as string | undefined;
      const userId = (req as any).user?.id as string | undefined;
      if (!userId || !role) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const existing = await prisma.notification.findUnique({
        where: { id: req.params.id }
      });
      if (!existing) {
        return res.status(404).json({ error: "Notification not found" });
      }
      const isOwner = existing.userId ? existing.userId === userId : existing.role === role;
      if (!isOwner && !hasPermission(role, "admin", "edit")) {
        return res.status(403).json({ error: "Access denied: cannot dismiss notifications belonging to another user or role." });
      }
      await prisma.notification.update({
        where: { id: existing.id },
        data: { isRead: true }
      });
      res.json({ success: true });
    } catch (err) {
      sendServerError(res, req, err, "Failed to mark as read");
    }
  });

  // --- Helper: Secure Masking & RBAC Enforcer ---
  function maskEntity(entity: any, role: string, seen: WeakMap<object, any> = new WeakMap()): any {
    if (!entity || typeof entity !== "object") return entity;
    if (entity instanceof Date) return entity;
    if (seen.has(entity)) return seen.get(entity);
    
    // If it's an array, map over it
    if (Array.isArray(entity)) {
      const result: any[] = [];
      seen.set(entity, result);
      for (const item of entity) result.push(maskEntity(item, role, seen));
      return result;
    }

    const copy = { ...entity };
    applyNumericAccess(copy,role);
    delete copy.pricingSnapshot;
    delete copy.paymentIdentityHash;
    seen.set(entity, copy);
    
    // finance gross totals
    if (shouldMask(role, "finance_totals")) {
      const financeFields = [
        "value", "amount", "estimatedValue", "totalAmount", "vatAmount", "grossAmount",
        "lineExtensionAmount", "taxAmount", "roundingAmount", "discountAmount",
        "balance", "totalDebit", "totalCredit", "debit", "credit",
        "cumulativeWorkVal", "previousWorkVal", "currentWorkVal",
        "retentionDeducted", "advanceDeducted", "netPayable",
        "totalCostExVat", "totalSellingExVat", "totalRevenueExVat", "netProfitExVat",
        "markupPercentage", "grossMarginPercentage", "clientVatAmount", "clientGrandTotalIncVat",
        "totalVatAmount", "grandTotalInclVat", "costPricePerUnitExVat", "sellingPricePerUnitExVat",
        "totalIncVat", "allocatedValue",
        "totalReceivables", "totalPaid", "totalOutstanding",
        "client_regular_rate", "client_overtime_rate", "billing_amount", "total_billable_amount", "total_billing",
        "calculated_billing_amount", "estimated_billing", "billing_rate", "regular_billing_amount", "overtime_billing_amount",
        // Wave 1-5 financial statement, sales & treasury fields
        "netIncome", "totalRevenue", "totalExpenses", "totalAssets", "totalLiabilities", "totalEquity",
        "outputVat", "inputVat", "netVatPayable", "grossTotal", "vatTotal", "discountTotal",
        "invoicedAmount", "commissionAmount", "changeDue", "refundedAmount",
        "openingCash", "expectedCash", "countedCash", "cashVariance",
        "totalCashSales", "totalCardSales", "totalTransferSales", "totalRefunds",
        "currentBalance", "openingBalance", "statementBalance", "bookBalance", "difference",
        "advanceAmount", "advanceRecovered", "certifiedAmount", "retentionHeld", "retentionReleased",
        "netPayableAmount", "budgetAmount", "actualAmount", "fxGainLoss", "baseAmount", "foreignAmount",
        "codAmount", "courierFee", "netRemittance", "netSales", "grossSales", "vatCollected", "grossProfit",
        // Derived report values require the same clearance as source amounts.
        "periodDebit", "periodCredit", "debitBalance", "creditBalance",
        "totalCogs", "totalOperatingExpenses", "grossMarginPct", "netMarginPct",
        "currentPeriodNetIncome", "totalLiabilitiesAndEquity",
        "inflows", "outflows", "net", "netChangeInCash", "closingCashBalance",
        "standardRatedSales", "standardRatedPurchases", "zakatableBase", "estimatedProvision",
        "bookedSar", "settledSar", "fxGainLossSar", "collectedAmount", "netSettlementAmount",
        "annualAmount", "budgeted", "actual", "variance",
        "totalSalesNet", "totalCommission", "sellingPrice", "effectiveUnitPrice", "lineTotal"
      ];
      for (const f of financeFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // payroll salaries & worker compensation (including overtime_rate, nested payslip fields, and banking/ID PII)
    if (shouldMask(role, "payroll_salaries")) {
      const payrollFields = [
        "hourly_rate", "overtime_rate", "salary", "paymentAmount", "base_salary",
        "housing_allowance", "transportation_allowance", "other_allowances",
        "hourlyRate", "overtimeRate", "baseSalary", "housingAllowance", "transportationAllowance", "transportAllowance", "otherAllowances",
        "basicSalary", "overtimeSalary", "allowances", "deductions", "netSalary",
        "worker_regular_cost_rate", "worker_overtime_cost_rate", "hourly_cost_rate", "overtime_cost_rate",
        "calculated_cost_amount", "regular_cost_amount", "overtime_cost_amount",
        "allowances_amount", "deductions_amount", "total_cost", "payroll_amount", "gross_pay_amount",
        "gosiEmployee", "gosiEmployer", "eosbAccrual", "eosbAmount", "loanDeduction",
        "default_worker_cost_rate", "gosiBase", "totalGosi", "totalEmployeeGosi", "totalEmployerGosi", "totalPayableToGosi",
        "monthlyWageBase", "fullTerminationAward", "resignationAward", "monthlyAccrualProvision", "paidSalary",
        "principalAmount", "monthlyInstallment", "recoveredAmount", "remainingBalance",
        "totalGosiEmployee", "totalGosiEmployer", "totalEosbAccrual", "netPay", "grossPay",
        "gosiRegisteredWage", "leaveSalary", "penaltyDeduction", "statutorySnapshot",
        "vendorHourlyCostRate", "burdenedHourlyCost", "burdened_cost_total", "holidaySalary",
        "iban", "bank_name", "pendingIban", "pendingIbanBankName", "pendingIbanRequestedById", "bank_account", "passport_number"
      ];
      for (const f of payrollFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // procurement & inventory costs (avoid self-masking Sales Manager on Sales Orders/Price Lists)
    if (shouldMask(role, "procurement_costs")) {
      const procurementFields = [
        "materialActualCost", "materialCommitment", "materialBudgetExposure",
        "actualCost", "estimatedCost", "totalPrice", "estMaterials", "actMaterials",
        "totalPoAmount", "totalBilledAmount", "expectedPrice", "actualPrice", "varianceAmount",
        "unitCost", "avgUnitCost", "wacUnitCost", "totalCogs", "totalValue", "totalValuation", "valuation", "varianceValue"
      ];
      const isProcurementObject =
        "poId" in copy ||
        "poItemId" in copy ||
        "vendorBillId" in copy ||
        "supplierName" in copy ||
        "requisitionId" in copy;
      if (shouldMask(role, "finance_totals") || isProcurementObject) {
        procurementFields.push("unitPrice", "subtotal");
      }
      for (const f of procurementFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }

    // projects financial costs & contract values
    if (shouldMask(role, "projects")) {
      const projectFields = [
        "contractValue", "actualCost", "estimatedCost", "costVariance", "totalBilled",
        "estManpower", "actManpower", "estEquipment", "actEquipment", "estSubcontractor", "actSubcontractor",
        "estTransportation", "actTransportation", "estOverhead", "actOverhead", "estOtherCosts", "actOtherCosts",
        "unitRate", "contractAmount", "measuredAmount", "valueChange", "budgetChange", "reservedAmount"
      ];
      for (const f of projectFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }

    // fleet rental rates & costs
    if (shouldMask(role, "fleet_rates")) {
      const fleetFields = [
        "dailyRate", "dailyCostRate", "dailyRentalRate", "cost", "repairCost", "rentalRate",
        "partsCost", "laborCost", "totalCost", "totalMaintenanceSpend",
        "internalCostRate", "overtimeHourlyRate", "standbyDailyRate", "vendorDailyRate",
        "purchaseCost", "salvageValue", "mobFee", "demobFee",
        "internalCostAmount", "billableAmount", "depreciationCost", "hireInCost", "trueNetContribution",
        "internalCostTotal", "billableTotal", "mobFeeAmount", "demobFeeAmount",
        "wacUnitCost", "estimatedPartsCost", "accumulatedAfter", "bookValueAfter", "totalPostedAmount"
      ];
      for (const f of fleetFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // Recursively mask properties that are objects or arrays
    for (const key of Object.keys(copy)) {
      if (copy[key] && typeof copy[key] === "object" && !(copy[key] instanceof Date)) {
        const constructorName = copy[key].constructor?.name;
        if (constructorName && constructorName !== "Object" && constructorName !== "Array") {
          continue;
        }
        copy[key] = maskEntity(copy[key], role, seen);
      }
    }
    
    return copy;
  }

export interface PersistedSystemSettings {
  pendingPayrollPolicy?: {id:string; makerId:string; reason:string; patch:Record<string,unknown>};
  companyName: string;
  companyNameAr: string;
  vatNumber: string;
  vatRegistrationNumber: string;
  crNumber: string;
  address: string;
  street: string;
  buildingNumber: string;
  city: string;
  postalCode: string;
  postalZone: string;
  country: string;
  vatRate: number;
  currency: string;
  defaultCurrency?: string;
  fiscalYearStart: string;
  zatcaEnvironment: string;
  zatcaSimulationMode: boolean;
  iqamaExpiryWarningDays: number;
  contractExpiryWarningDays: number;
  insuranceExpiryWarningDays: number;
  maxCommissionRatePct: number;
  stockAdjustmentApprovalThreshold: number;
  tradingCostDriftPct: number;
  tradingMinMarginPct: number;
  payrollRamadanStart?: string;
  payrollRamadanEnd?: string;
  payrollSickPeriodStart?: string;
  payrollSickPeriodEnd?: string;
  payrollPenaltyAccountCode?: string;
  payrollDeductionCapPct: number;
  payrollProrateAllowancesWithHours: boolean;
  payrollProrateJoinersByDays: boolean;
  payrollTieredSickLeaveEnabled: boolean;
  payrollRamadanReducedHoursPerDay: number;
  payrollOvertimeDivisorHours: number;
  updatedAt?: string;
  updatedBy?: string;
  [key: string]: any;
}

export const DEFAULT_SYSTEM_SETTINGS: PersistedSystemSettings = {
  companyName: "Gulf Contracting & Manpower Co.",
  companyNameAr: "شركة الخليج للمقاولات والقوى العاملة",
  vatNumber: "300000000000003",
  vatRegistrationNumber: "300000000000003",
  crNumber: "1010123456",
  address: "King Fahd Road, Al Olaya",
  street: "King Fahd Road, Al Olaya",
  buildingNumber: "1234",
  city: "Riyadh",
  postalCode: "12214",
  postalZone: "12214",
  country: "SA",
  vatRate: 0.15,
  currency: "SAR",
  defaultCurrency: "SAR",
  fiscalYearStart: "01-01",
  zatcaEnvironment: (process.env.ZATCA_ENVIRONMENT || process.env.ZATCA_ENV || "sandbox").toUpperCase(),
  zatcaSimulationMode: process.env.ZATCA_SIMULATION_MODE !== undefined
    ? process.env.ZATCA_SIMULATION_MODE === "true"
    : process.env.NODE_ENV !== "production",
  iqamaExpiryWarningDays: 60,
  contractExpiryWarningDays: 30,
  insuranceExpiryWarningDays: 30,
  maxCommissionRatePct: 15,
  stockAdjustmentApprovalThreshold: 5000,
  tradingCostDriftPct: 5,
  tradingMinMarginPct: 5,
  // requires HR/legal sign-off before production use
  payrollPenaltyAccountCode: "4095",
  payrollDeductionCapPct: 50,
  payrollProrateAllowancesWithHours: true,
  payrollProrateJoinersByDays: true,
  payrollTieredSickLeaveEnabled: true,
  payrollRamadanReducedHoursPerDay: 6,
  payrollOvertimeDivisorHours: 240
};

import { z } from "zod";

export const SystemSettingsUpdateSchema = z
  .object({
    companyName: z.string().trim().min(1, "Company name cannot be empty").optional(),
    companyNameAr: z.string().trim().min(1).optional(),
    vatNumber: z
      .string()
      .regex(/^3\d{13}3$/, "VAT number must be 15 digits starting and ending with 3")
      .optional(),
    vatRegistrationNumber: z
      .string()
      .regex(/^3\d{13}3$/, "VAT registration number must be 15 digits starting and ending with 3")
      .optional(),
    crNumber: z.string().trim().min(5, "CR number must be at least 5 characters").optional(),
    address: z.string().trim().min(1).optional(),
    street: z.string().trim().min(1).optional(),
    buildingNumber: z.string().trim().min(1).optional(),
    city: z.string().trim().min(1).optional(),
    postalCode: z.string().trim().min(1).optional(),
    postalZone: z.string().trim().min(1).optional(),
    country: z.string().trim().length(2, "Country code must be 2-letter ISO code").optional(),
    vatRate: z.coerce.number().min(0).max(100).optional(),
    currency: z.string().trim().min(1).optional(),
    defaultCurrency: z.string().trim().min(1).optional(),
    fiscalYearStart: z.string().trim().min(1).optional(),
    zatcaEnvironment: z.string().trim().min(1).optional(),
    zatcaSimulationMode: z.boolean().optional(),
    iqamaExpiryWarningDays: z.coerce.number().int().min(1).max(365).optional(),
    contractExpiryWarningDays: z.coerce.number().int().min(1).max(365).optional(),
    insuranceExpiryWarningDays: z.coerce.number().int().min(1).max(365).optional(),
    maxCommissionRatePct: z.coerce.number().min(0).max(100).optional(),
    tradingCostDriftPct: z.coerce.number().min(0).max(100).optional(),
    tradingMinMarginPct: z.coerce.number().min(0).max(100).optional(),
    stockAdjustmentApprovalThreshold: z.coerce.number().min(0).optional(),
    payrollRamadanStart: z.string().date().optional(),
    payrollRamadanEnd: z.string().date().optional(),
    payrollSickPeriodStart: z.string().date().optional(),
    payrollSickPeriodEnd: z.string().date().optional(),
    payrollPenaltyAccountCode: z.string().regex(/^[0-9]{3,12}$/).optional(),
    payrollDeductionCapPct: z.coerce.number().min(0).max(100).optional(),
    payrollProrateAllowancesWithHours: z.boolean().optional(),
    payrollProrateJoinersByDays: z.boolean().optional(),
    payrollTieredSickLeaveEnabled: z.boolean().optional(),
    payrollRamadanReducedHoursPerDay: z.coerce.number().min(1).max(12).optional(),
    payrollOvertimeDivisorHours: z.coerce.number().int().min(176).max(240).optional(),
  })
  .passthrough();

export async function getSystemSettings(dbClient?: any): Promise<PersistedSystemSettings> {
  const db = dbClient || prisma;
  const row = await db.systemSetting.findUnique({
    where: { key: "global_settings" },
  });
  if (row && row.value) {
    const parsed = JSON.parse(row.value);
    return {
      ...DEFAULT_SYSTEM_SETTINGS,
      ...parsed,
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : parsed.updatedAt,
      updatedBy: row.updatedBy || parsed.updatedBy,
    };
  }
  return { ...DEFAULT_SYSTEM_SETTINGS };
}

export async function updateSystemSettings(
  updates: Partial<PersistedSystemSettings>,
  actor: AuditUserActor,
  dbClient?: any
): Promise<PersistedSystemSettings> {
  const parsedValidation = SystemSettingsUpdateSchema.safeParse(updates || {});
  if (!parsedValidation.success) {
    const err: any = new Error(
      `Invalid system settings payload: ${parsedValidation.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
    );
    err.httpStatus = 400;
    err.code = "INVALID_SETTINGS_PAYLOAD";
    throw err;
  }

  const db = dbClient || prisma;
  const actorStr = formatAuditUser(actor);
  const nowIso = new Date().toISOString();

  return await withSerializableTransaction(
    async (tx: any) => {
      const current = await getSystemSettings(tx);

      const requestId=(updates as any).payrollApprovalId;
      const pendingKey="payroll_policy_pending";
      const pendingRow=await tx.systemSetting.findUnique({where:{key:pendingKey}});
      const pending=pendingRow ? JSON.parse(pendingRow.value) : null;
      updates={...parsedValidation.data} as Partial<PersistedSystemSettings>;
      delete updates.pendingPayrollPolicy;
      if(requestId) {
        if(!pending || pending.id!==requestId || pending.version!==(current.updatedAt??null))
          throw Object.assign(new Error("Payroll proposal missing or stale. Request a new review."),{httpStatus:409});
        updates={...pending.patch,payrollApprovalReference:pending.reason} as Partial<PersistedSystemSettings>;
      }
      const keys = ["payrollRamadanStart", "payrollRamadanEnd", "payrollRamadanReducedHoursPerDay",
        "payrollSickPeriodStart", "payrollSickPeriodEnd", "payrollTieredSickLeaveEnabled", "payrollDeductionCapPct", "payrollOvertimeDivisorHours", "payrollPenaltyAccountCode"] as const;
      const changes = keys.filter(k => updates[k] !== undefined && String(current[k]) !== String(updates[k]));
      if (changes.length) {
        for (const [from,to] of [["payrollRamadanStart","payrollRamadanEnd"],["payrollSickPeriodStart","payrollSickPeriodEnd"]] as const) {
          const start = updates[from] ?? current[from], end = updates[to] ?? current[to];
          if ((start || end) && (!start || !end || start > end || Date.parse(end) - Date.parse(start) > 365 * 86400000))
            throw Object.assign(new Error("Provide an ordered payroll date range within a year."), {httpStatus:400});
        }
        const requester = typeof actor === "object" ? actor : null;
        const reason = String((updates as any).payrollApprovalReference || "").trim();
        if (!requester?.id || !hasPermission(requester.role,"admin","edit") || !hasPermission(requester.role, "payroll", "approve") || reason.length < 6 ||
            (changes.includes("payrollDeductionCapPct") && Number(updates.payrollDeductionCapPct) > 50 && requester.role !== "Admin")) {
          throw Object.assign(new Error("Payroll approval and a documented reference are required."), { httpStatus: 403 });
        }
        if (changes.includes("payrollPenaltyAccountCode")) {
          const account = await tx.account.findUnique({ where: { code: updates.payrollPenaltyAccountCode } });
          if (!account?.isActive || account.isControl || account.type !== "REVENUE") {
            throw Object.assign(new Error("Select an active non-control revenue account."), { httpStatus: 400 });
          }
        }
        if(!requestId) {
          const proposal={id:crypto.randomUUID(),makerId:requester.id,reason,version:current.updatedAt??null,
            patch:Object.fromEntries(changes.map(key=>[key,updates[key]]))};
          const data={value:JSON.stringify(proposal),updatedBy:actorStr};
          await tx.systemSetting.upsert({where:{key:pendingKey},create:{key:pendingKey,...data},update:data});
          await logAudit("PROPOSE","SystemSettings",proposal.id,data.value,actor,tx);
          return {...current,pendingPayrollPolicy:proposal};
        }
        if(pending.makerId===requester.id)
          throw Object.assign(new Error("A different authorized person must approve payroll policy."),{httpStatus:403});
        const claimed=await tx.systemSetting.deleteMany({where:{key:pendingKey,value:pendingRow.value}});
        if(claimed.count!==1) throw Object.assign(new Error("Proposal already processed."),{httpStatus:409});
        await logAudit("APPROVE","SystemSettings","GLOBAL",JSON.stringify({
          requestId,makerId:pending.makerId,approverId:requester.id,reason,
          changes:changes.map(key=>({key,before:current[key],after:updates[key]}))
        }),actor,tx);
      }
      delete (updates as any).payrollApprovalReference;
      delete (updates as any).payrollApprovalId;

      const rawVat = updates.vatRate !== undefined ? Number(updates.vatRate) : current.vatRate;
      const normalizedVatRate = rawVat > 1 ? rawVat / 100 : rawVat;

      const nextVatNumber =
        updates.vatRegistrationNumber ||
        updates.vatNumber ||
        current.vatRegistrationNumber ||
        current.vatNumber;
      const nextStreet = updates.street || updates.address || current.street || current.address;
      const nextPostal = updates.postalZone || updates.postalCode || current.postalZone || current.postalCode;
      const nextCurrency = updates.currency || updates.defaultCurrency || current.currency || "SAR";

      const merged: PersistedSystemSettings = {
        ...current,
        ...updates,
        vatNumber: nextVatNumber,
        vatRegistrationNumber: nextVatNumber,
        address: nextStreet,
        street: nextStreet,
        postalCode: nextPostal,
        postalZone: nextPostal,
        currency: nextCurrency,
        defaultCurrency: nextCurrency,
        vatRate: isNaN(normalizedVatRate) ? current.vatRate : normalizedVatRate,
        iqamaExpiryWarningDays:
          updates.iqamaExpiryWarningDays !== undefined
            ? Number(updates.iqamaExpiryWarningDays)
            : current.iqamaExpiryWarningDays,
        contractExpiryWarningDays:
          updates.contractExpiryWarningDays !== undefined
            ? Number(updates.contractExpiryWarningDays)
            : current.contractExpiryWarningDays,
        insuranceExpiryWarningDays:
          updates.insuranceExpiryWarningDays !== undefined
            ? Number(updates.insuranceExpiryWarningDays)
            : current.insuranceExpiryWarningDays,
        updatedAt: nowIso,
        updatedBy: actorStr,
      };

      const payloadStr = JSON.stringify(merged);

      await tx.systemSetting.upsert({
        where: { key: "global_settings" },
        update: {
          value: payloadStr,
          updatedBy: actorStr,
        },
        create: {
          key: "global_settings",
          value: payloadStr,
          updatedBy: actorStr,
        },
      });

      if (process.env.NODE_ENV !== "production" && (updates as any)?.__simulatePersistenceFailure === true) {
        throw new Error("Simulated audit storage failure after settings upsert");
      }

      await logAudit("ADMIN_SETTINGS_UPDATE", "SystemSettings", "GLOBAL", payloadStr, actor, tx);
      return merged;
    },
    { dbClient: db }
  );
}

export { Type, prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, ROLES, PERMISSIONS, normalizeRole, formatAuditUser, EXECUTIVE_DASHBOARD_ROLES, canAccessExecutiveDashboard };

export const RfqUpdateSchema = z.object({
  enquiryCategory: enquiryCategorySchema.optional(),
  projectDiscipline: projectDisciplineSchema.nullable().optional(),
  type: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional().nullable(),
  requestedScope: z.string().optional().nullable(),
  priority: z.string().optional(),
  submissionDeadline: z.string().optional().nullable(),
  status: z.string().optional(),
  notes: z.string().optional().nullable(),
  declineReason: z.string().optional().nullable(),
  revisionCount: z.number().optional(),
}).strip();

export const ProposalUpdateSchema = z.object({
  targetMargin: z.number().finite().min(0).max(100).nullable().optional(),
  deliverables: z.string().max(20000).nullable().optional(),
  notes: z.string().max(20000).nullable().optional(),
  title: z.string().optional(),
  value: z.coerce.number().optional(),
  status: z.string().optional(),
  rejectReason: z.string().optional().nullable(),
  rfqId: z.string().optional(),
  clientId: z.string().optional(),
}).passthrough();


export const InvoiceRequestUpdateSchema = z.object({
  status: z.enum(["DRAFT", "PENDING", "SUBMITTED", "APPROVED", "CERTIFIED", "REJECTED", "INVOICED", "CANCELLED"]).optional(),
  description: z.string().trim().max(4000).optional()
}).strict();

export const PurchaseOrderUpdateSchema = z.object({
  supplierName: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "ISSUED", "GRN_PENDING", "PARTIALLY_RECEIVED", "RECEIVED", "COMPLETED", "REJECTED", "CANCELLED"]).optional(),
  totalAmount: z.number().finite().min(0).max(1_000_000_000_000).optional()
}).strict();

export const ContractUpdateSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional().nullable(),
  value: z.coerce.number().optional(),
  type: z.string().optional(),
  status: z.string().optional(),
  proposalId: z.string().optional().nullable(),
  clientId: z.string().optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  rejectReason: z.string().optional().nullable(),
}).passthrough();

export const ProjectUpdateSchema = z.object({
  title: z.string().optional(),
  status: z.string().optional(),
}).passthrough();

const VALID_TRANSITIONS: Record<string, Record<string, string[]>> = {
  Project: {
    "DRAFT": ["PLANNED", "NOT_STARTED", "ACTIVE", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED", "DRAFT"],
    "PLANNED": ["NOT_STARTED", "ACTIVE", "IN_PROGRESS", "ON_HOLD", "CANCELLED", "PLANNED"],
    "NOT_STARTED": ["ACTIVE", "IN_PROGRESS", "ON_HOLD", "CANCELLED", "NOT_STARTED"],
    "ACTIVE": ["IN_PROGRESS", "CLOSING", "COMPLETED", "ON_HOLD", "CANCELLED", "ACTIVE"],
    "IN_PROGRESS": ["ACTIVE", "CLOSING", "COMPLETED", "ON_HOLD", "CANCELLED", "IN_PROGRESS"],
    "CLOSING": ["COMPLETED", "ACTIVE", "ON_HOLD", "ARCHIVED", "CLOSING"],
    "ON_HOLD": ["ACTIVE", "IN_PROGRESS", "CLOSING", "COMPLETED", "CANCELLED", "ON_HOLD"],
    "COMPLETED": ["CLOSING", "ARCHIVED", "COMPLETED"],
    "CANCELLED": ["ARCHIVED", "CANCELLED"],
    "ARCHIVED": ["ARCHIVED"]
  },
  Rfq: {
    "Pending Review": ["Accepted", "Declined", "Assigned", "On Sourcing", "Proposal Preparation", "Pending Review"],
    "Assigned": ["Accepted", "Declined", "On Sourcing", "Proposal Preparation", "Internal Approval Pending", "Assigned"],
    "Accepted": ["On Sourcing", "Proposal Preparation", "Assigned", "Internal Approval Pending", "Declined", "Accepted"],
    "Declined": ["Pending Review", "Accepted", "Assigned", "Declined"],
    "On Sourcing": ["Proposal Preparation", "Internal Approval Pending", "Ready for Submission", "Submitted", "Proposal Submitted", "On Sourcing", "Accepted", "Assigned", "Declined"],
    "Proposal Preparation": ["Internal Approval Pending", "Ready for Submission", "Submitted", "Proposal Submitted", "Revision Stage", "Closed Won", "Closed Lost", "Proposal Preparation", "On Sourcing", "Accepted"],
    "Internal Approval Pending": ["Ready for Submission", "Submitted", "Proposal Submitted", "Revision Stage", "Proposal Preparation", "On Sourcing", "Accepted", "Declined", "Closed Won", "Closed Lost", "Internal Approval Pending"],
    "Ready for Submission": ["Submitted", "Proposal Submitted", "Revision Stage", "Internal Approval Pending", "Proposal Preparation", "Closed Won", "Closed Lost", "Ready for Submission"],
    "Submitted": ["Revision Stage", "Proposal Preparation", "Closed Won", "Closed Lost", "Submitted", "Proposal Submitted"],
    "Proposal Submitted": ["Revision Stage", "Proposal Preparation", "Closed Won", "Closed Lost", "Submitted", "Proposal Submitted"],
    "Revision Stage": ["Internal Approval Pending", "Ready for Submission", "Submitted", "Proposal Submitted", "Proposal Preparation", "On Sourcing", "Closed Won", "Closed Lost", "Revision Stage"],
    "Closed Won": ["Closed Won"],
    "Closed Lost": ["Pending Review", "Proposal Preparation", "Revision Stage", "Closed Lost"]
  },
  Proposal: {
    "DRAFT": ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "COSTING", "UNDER_REVIEW", "DRAFT"],
    "COSTING": ["UNDER_REVIEW", "PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "DRAFT", "COSTING"],
    "UNDER_REVIEW": ["APPROVED", "REJECTED", "PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "COSTING", "DRAFT", "UNDER_REVIEW"],
    "INTERNAL_APPROVAL_PENDING": ["APPROVED", "REJECTED", "READY_FOR_SUBMISSION", "PENDING_APPROVAL", "UNDER_REVIEW", "COSTING", "REVISION", "REVISION_STAGE", "DRAFT", "INTERNAL_APPROVAL_PENDING"],
    "REVISION_STAGE": ["DRAFT", "PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "UNDER_REVIEW", "COSTING", "REVISION_STAGE"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "READY_FOR_SUBMISSION", "UNDER_REVIEW", "COSTING", "REVISION", "REVISION_STAGE", "INTERNAL_APPROVAL_PENDING", "DRAFT", "PENDING_APPROVAL"],
    "APPROVED": ["READY_FOR_SUBMISSION", "REVISION", "REVISION_STAGE", "SUBMITTED", "APPROVED"],
    "REJECTED": ["DRAFT", "REVISION_STAGE", "REVISION", "REJECTED"],
    "READY_FOR_SUBMISSION": ["SUBMITTED", "REVISION", "REVISION_STAGE", "DRAFT", "READY_FOR_SUBMISSION"],
    "SUBMITTED": ["WON", "LOST", "REVISION", "REVISION_STAGE", "SUBMITTED"],
    "REVISION": ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "UNDER_REVIEW", "COSTING", "REVISION_STAGE", "DRAFT", "REVISION"],
    "WON": ["WON"],
    "LOST": ["DRAFT", "REVISION", "REVISION_STAGE", "LOST"]
  },

  InvoiceRequest: {
    "PENDING": ["APPROVED", "REJECTED", "PENDING"],
    "APPROVED": ["INVOICED", "REJECTED", "PENDING", "APPROVED"],
    "REJECTED": ["PENDING", "REJECTED"],
    "INVOICED": ["INVOICED"],
    "CANCELLED": ["CANCELLED"]
  },
  InvoiceReadyRecord: {
    "PENDING": ["READY", "INVOICED", "REJECTED", "CANCELLED", "BYPASSED", "PENDING"],
    "READY": ["INVOICED", "PENDING", "REJECTED", "CANCELLED", "READY"],
    "PROCESSED": ["INVOICED", "PROCESSED"],
    "INVOICED": ["INVOICED"],
    "REJECTED": ["PENDING", "REJECTED"],
    "CANCELLED": ["CANCELLED"],
    "BYPASSED": ["BYPASSED"]
  },
  PayrollBatch: {
    "DRAFT": ["APPROVED", "REJECTED", "DRAFT"],
    "APPROVED": ["PAID", "DRAFT", "APPROVED"],
    "REJECTED": ["DRAFT", "REJECTED"],
    "PAID": ["PAID"]
  },
  PurchaseOrder: {
    "DRAFT": ["PENDING_APPROVAL", "APPROVED", "ORDERED", "REJECTED", "CANCELLED", "DRAFT"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "DRAFT", "CANCELLED", "PENDING_APPROVAL"],
    "APPROVED": ["ORDERED", "ISSUED", "REJECTED", "DRAFT", "PENDING_APPROVAL", "PARTIALLY_RECEIVED", "GRN_PENDING", "CANCELLED", "APPROVED"],
    "ISSUED": ["ORDERED", "PARTIALLY_RECEIVED", "GRN_PENDING", "FULLY_RECEIVED", "DELIVERED", "CANCELLED", "ISSUED"],
    "REJECTED": ["DRAFT", "PENDING_APPROVAL", "CANCELLED", "REJECTED"],
    "ORDERED": ["ISSUED", "GRN_PENDING", "FULLY_RECEIVED", "DELIVERED", "PARTIALLY_RECEIVED", "CANCELLED", "ORDERED"],
    "PARTIALLY_RECEIVED": ["FULLY_RECEIVED", "DELIVERED", "PARTIALLY_RECEIVED"],
    "GRN_PENDING": ["FULLY_RECEIVED", "DELIVERED", "PARTIALLY_RECEIVED", "CANCELLED", "GRN_PENDING"],
    "FULLY_RECEIVED": ["DELIVERED", "FULLY_RECEIVED"],
    "DELIVERED": ["FULLY_RECEIVED", "DELIVERED"],
    "CANCELLED": ["CANCELLED"]
  },
  Contract: {
    "DRAFT": ["PENDING_APPROVAL", "REJECTED", "CANCELLED", "DRAFT"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "DRAFT", "PENDING_APPROVAL"],
    "REJECTED": ["DRAFT", "PENDING_APPROVAL", "CANCELLED", "REJECTED"],
    "APPROVED": ["ACTIVE", "REJECTED", "DRAFT", "PENDING_APPROVAL", "CANCELLED", "APPROVED"],
    "ACTIVE": ["ACTIVE", "CLOSED", "CANCELLED", "COMPLETED"],
    "COMPLETED": ["COMPLETED"],
    "CLOSED": ["CLOSED"],
    "CANCELLED": ["CANCELLED"]
  },
  EquipmentMaintenance: {
    "SCHEDULED": ["IN_PROGRESS", "WAITING_PARTS", "COMPLETED", "CANCELLED", "SCHEDULED"],
    "IN_PROGRESS": ["WAITING_PARTS", "COMPLETED", "CANCELLED", "IN_PROGRESS"],
    "WAITING_PARTS": ["IN_PROGRESS", "COMPLETED", "CANCELLED", "WAITING_PARTS"],
    "COMPLETED": ["COMPLETED"],
    "CANCELLED": ["CANCELLED"]
  },
  EquipmentAssignment: {
    "PENDING": ["ACTIVE", "CANCELLED", "PENDING"],
    "ACTIVE": ["RETURNED", "TRANSFERRED", "ACTIVE"],
    "RETURNED": ["RETURNED"],
    "TRANSFERRED": ["TRANSFERRED"],
    "CANCELLED": ["CANCELLED"]
  },
  EquipmentUsage: {
    "DRAFT": ["SUBMITTED", "APPROVED", "INVOICE_READY", "REJECTED", "DRAFT"],
    "SUBMITTED": ["APPROVED", "INVOICE_READY", "REJECTED", "DRAFT", "SUBMITTED"],
    "REJECTED": ["DRAFT", "SUBMITTED", "APPROVED", "INVOICE_READY", "REJECTED"],
    "APPROVED": ["INVOICE_READY", "INVOICED", "APPROVED"],
    "INVOICE_READY": ["INVOICED", "INVOICE_READY"],
    "INVOICED": ["INVOICED"]
  },
  EquipmentTimesheet: {
    "DRAFT": ["SUBMITTED", "APPROVED", "REJECTED", "DRAFT"],
    "SUBMITTED": ["APPROVED", "REJECTED", "SUBMITTED"],
    "APPROVED": ["INVOICED", "APPROVED"],
    "REJECTED": ["REJECTED"],
    "INVOICED": ["INVOICED"]
  }
};

export function checkTransition(entity: string, currentStatus: string, nextStatus: string): boolean {
  if (currentStatus === nextStatus) return true;
  const allowed = VALID_TRANSITIONS[entity]?.[currentStatus];
  return allowed ? allowed.includes(nextStatus) : false;
}

export interface PaginationOptions {
  defaultLimit?: number;
  maxLimit?: number;
}

export interface ParsedPagination {
  limit: number;
  take: number;
  skip?: number;
  cursor?: { id: string };
  page?: number;
}

export function parsePagination(
  req: express.Request,
  options: PaginationOptions = {}
): ParsedPagination {
  const defaultLimit = options.defaultLimit ?? 100;
  const maxLimit = options.maxLimit ?? 500;
  const rawLimit = req.query.limit ?? req.query.take ?? req.query.pageSize;
  const parsedLimit =
    rawLimit !== undefined && rawLimit !== ""
      ? parseInt(String(rawLimit), 10)
      : defaultLimit;
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(maxLimit, Math.max(1, parsedLimit))
    : defaultLimit;

  const rawCursor = typeof req.query.cursor === "string" ? req.query.cursor.trim() : "";
  if (rawCursor) {
    return {
      limit,
      take: limit + 1,
      skip: 1,
      cursor: { id: rawCursor },
    };
  }

  const rawPage = req.query.page !== undefined ? parseInt(String(req.query.page), 10) : NaN;
  const rawOffset =
    req.query.offset !== undefined
      ? parseInt(String(req.query.offset), 10)
      : req.query.skip !== undefined
      ? parseInt(String(req.query.skip), 10)
      : NaN;

  if (Number.isFinite(rawPage) && rawPage >= 1) {
    return {
      limit,
      take: limit + 1,
      skip: (rawPage - 1) * limit,
      page: rawPage,
    };
  }
  if (Number.isFinite(rawOffset) && rawOffset >= 0) {
    return {
      limit,
      take: limit + 1,
      skip: rawOffset,
    };
  }
  return {
    limit,
    take: limit + 1,
  };
}

export function paginationPrismaArgs(p: ParsedPagination): {
  take: number;
  skip?: number;
  cursor?: { id: string };
} {
  return {
    take: p.take,
    ...(p.skip !== undefined ? { skip: p.skip } : {}),
    ...(p.cursor ? { cursor: p.cursor } : {}),
  };
}

export function applyPaginationHeaders<T extends { id?: string | null }>(
  res: express.Response,
  rows: T[],
  limit: number,
  total?: number
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const lastId = items.length > 0 ? items[items.length - 1]?.id : null;
  const nextCursor = hasMore && lastId ? String(lastId) : null;
  if (nextCursor) {
    res.setHeader("X-Next-Cursor", nextCursor);
  }
  if (typeof total === "number") {
    res.setHeader("X-Total-Count", String(total));
  }
  res.setHeader("X-Page-Limit", String(limit));
  res.setHeader(
    "Access-Control-Expose-Headers",
    "X-Next-Cursor, X-Total-Count, X-Page-Limit"
  );
  return { items, nextCursor };
}

export function parseBoundedDateRange(
  query: Record<string, any>,
  options: { maxDays?: number; requireRange?: boolean } = {}
): {
  startDate: Date | null;
  endDate: Date | null;
  error?: string;
} {
  const maxDays = options.maxDays ?? 366;
  const rawFrom = query?.startDate ?? query?.from ?? query?.dateFrom;
  const rawTo = query?.endDate ?? query?.to ?? query?.dateTo ?? query?.asOf;

  let startDate: Date | null = null;
  let endDate: Date | null = null;

  if (rawFrom !== undefined && String(rawFrom).trim() !== "") {
    const trimmedFrom = String(rawFrom).trim();
    if (isPureDateString(trimmedFrom)) {
      try {
        startDate = accountingDayRange(trimmedFrom).start;
      } catch {
        return { startDate: null, endDate: null, error: "Invalid startDate parameter." };
      }
    } else {
      const parsed = new Date(trimmedFrom);
      if (Number.isNaN(parsed.getTime())) {
        return { startDate: null, endDate: null, error: "Invalid startDate parameter." };
      }
      startDate = parsed;
    }
  }
  if (rawTo !== undefined && String(rawTo).trim() !== "") {
    const trimmedTo = String(rawTo).trim();
    if (isPureDateString(trimmedTo)) {
      try {
        endDate = accountingDayRange(trimmedTo).end;
      } catch {
        return { startDate: null, endDate: null, error: "Invalid endDate parameter." };
      }
    } else {
      const parsed = new Date(trimmedTo);
      if (Number.isNaN(parsed.getTime())) {
        return { startDate: null, endDate: null, error: "Invalid endDate parameter." };
      }
      endDate = parsed;
    }
  }

  if (options.requireRange && (!startDate || !endDate)) {
    return {
      startDate: null,
      endDate: null,
      error: "Both startDate and endDate query parameters are required.",
    };
  }

  if (startDate && endDate) {
    if (endDate.getTime() < startDate.getTime()) {
      return { startDate: null, endDate: null, error: "endDate must be on or after startDate." };
    }
    const diffDays = (endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000);
    if (diffDays > maxDays) {
      return {
        startDate: null,
        endDate: null,
        error: `Date range cannot exceed ${maxDays} days.`,
      };
    }
  }

  return { startDate, endDate };
}

export function formatZodValidationError(error: z.ZodError): {
  error: string;
  fieldErrors: Record<string, string[]>;
} {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join(".") : "_root";
    if (!fieldErrors[path]) fieldErrors[path] = [];
    fieldErrors[path].push(issue.message);
  }
  const firstEntry = Object.entries(fieldErrors)[0];
  const summary = firstEntry
    ? `Validation failed for '${firstEntry[0]}': ${firstEntry[1][0]}`
    : "Validation failed";
  return { error: summary, fieldErrors };
}

