import { sendRouteError, sendServerError } from "../lib/http-runtime";
import { mfaRouter } from "./mfa";
import { loginStep, validateMfaSession } from "../services/mfa";
import express from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { authenticateToken, prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, JWT_SECRET, sendNotification, ai, Type, createScopedDownloadToken, normalizeRole, cookieCsrf, parseCookieHeader, setAuthCookies, clearAuthCookies } from "../utils";
import { isEphemeralPreviewMode } from "../init-env";
import {
  AdminProvisioningError,
  claimInitialAdminAtomically,
  getBrowserBootstrapPolicy,
  isInitialAdminProvisioned,
  validateAdminEmail,
  validateAdminName,
  validatePasswordComplexity,
  verifyBootstrapSetupCredential,
} from "../lib/admin-provisioning";
import {
  findUsersByNormalizedEmail,
  normalizeEmail,
  resolveLoginUserIdentity,
  validateCanonicalEmail,
} from "../lib/email-identity";

const router = express.Router();
router.use("/mfa", mfaRouter);

function isTransientDbLockError(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "P1008" ||
    code === "P2028" ||
    msg.includes("database is locked") ||
    msg.includes("sqlite_busy") ||
    msg.includes("timed out fetching a new connection")
  );
}

async function withTransientDbRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (!isTransientDbLockError(err) || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
  throw lastError;
}
router.post("/unlock/:id",authenticateToken,async(req,res)=>{
  const actor=(req as any).user;
  if (!actor?.id || !["Admin","System Admin"].includes(actor.role)) return res.sendStatus(403);
  try {
    await prisma.$transaction(async tx=>{
      await tx.user.update({where:{id:req.params.id},data:{lockedUntil:null,lastFailedLoginAt:null,failedLoginAttempts:0}});
      await logAudit("UNLOCK","User",req.params.id,"Login cooldown cleared",actor,tx);
    });
    res.sendStatus(204);
  } catch {res.status(409).json({error:"Unable to unlock account."});}
});
router.post("/logout", authenticateToken, async (req,res) => {
  const actor = (req as any).user;
  try {
    await prisma.user.updateMany({where:{id:actor.id,sessionVersion:actor.sessionVersion ?? 0},data:{sessionVersion:{increment:1}}});
    clearAuthCookies(req, res);
    return res.sendStatus(204);
  } catch { return res.status(503).json({error:"Session revocation unavailable."}); }
});

const DEFAULT_SEED_USERS = [
  { email: "director@gcm.com", name: "Tariq Al-Mansoor", role: "MD / Executive Director" },
  { email: "admin@gcm.com", name: "System Administrator", role: "Admin" },
  { email: "sales.manager@gcm.com", name: "Faisal Al-Otaibi", role: "Sales Manager" },
  { email: "salesperson@gcm.com", name: "Omar Farooq", role: "Salesperson" },
  { email: "teamlead@gcm.com", name: "Zaid Al-Harbi", role: "Team Lead" },
  { email: "pm@gcm.com", name: "Eng. Khalid Al-Ghamdi", role: "Project Manager" },
  { email: "supervisor@gcm.com", name: "Hassan Al-Zahrani", role: "Supervisor" },
  { email: "manpower@gcm.com", name: "Saad Al-Qarni", role: "Manpower Manager" },
  { email: "hr@gcm.com", name: "Noura Al-Shehri", role: "HR / Payroll" },
  { email: "fleet@gcm.com", name: "Majed Al-Dossary", role: "Fleet Manager" },
  { email: "procurement@gcm.com", name: "Yousef Al-Mutairi", role: "Procurement Manager" },
  { email: "finance@gcm.com", name: "Ibrahim Al-Najjar", role: "Finance Manager" },
  { email: "collector@gcm.com", name: "Bandar Al-Sulaiman", role: "Collector" },
  { email: "doccontroller@gcm.com", name: "Reem Al-Enazi", role: "Document Controller" },
  { email: "reports@gcm.com", name: "Mona Al-Khatib", role: "Reports User" },
  { email: "sysadmin@gcm.com", name: "Abdullah Al-Rasheed", role: "System Admin" },
  { email: "viewer@gcm.com", name: "Auditor / Guest Viewer", role: "Viewer" },
  { email: "pm.yanbu@gcm.com", name: "Eng. Tariq Mansoor", role: "Project Manager" },
  { email: "fleet.yanbu@gcm.com", name: "Sultan Al-Ghamdi", role: "Fleet Manager" },
  { email: "procurement.yanbu@gcm.com", name: "Fahad Al-Harbi", role: "Procurement Manager" },
  { email: "warehouse.yanbu@gcm.com", name: "Walid Al-Johani", role: "Supervisor" },
  { email: "manpower.yanbu@gcm.com", name: "Khalid Al-Zahrani", role: "Manpower Manager" },
  { email: "finance.yanbu@gcm.com", name: "Adel Al-Qarni", role: "Finance Manager" },
  { email: "hr.yanbu@gcm.com", name: "Nadia Al-Bishi", role: "HR / Payroll" },
  { email: "viewer.yanbu@gcm.com", name: "Statutory Auditor", role: "Viewer" },
];

export async function ensureDefaultUsers() {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SECURITY_VIOLATION: Demo user seeding (ensureDefaultUsers) is strictly prohibited in production. Use scripts/init-production-admin.ts for one-time administrator provisioning."
    );
  }

  if (process.env.ALLOW_DEMO_USERS !== "true") return;
  const password = process.env.DEMO_USER_PASSWORD || "";
  if (!validatePasswordComplexity(password).valid) throw new Error("Configure a strong DEMO_USER_PASSWORD before provisioning demo users.");
  const defaultPasswordHash = await bcrypt.hash(password, 10);
  for (const u of DEFAULT_SEED_USERS) {
    const canonicalEmail = normalizeEmail(u.email);
    const matches = await findUsersByNormalizedEmail(prisma, canonicalEmail);
    if (matches.length === 0) {
      await prisma.user.create({
        data: { email: canonicalEmail, name: u.name, role: u.role, passwordHash: defaultPasswordHash, isActive: true }
      });
    }
  }
}


export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes sliding window
  max: 5, // Maximum 5 failed attempts per IP
  skipSuccessfulRequests: true, // Only failed login attempts count against quota
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    xForwardedForHeader: false,
    trustProxy: false,
    forwardedHeader: false,
  },
  handler: async (req, res, _next, options) => {
    const retryAfterSeconds = Math.ceil(options.windowMs / 1000);
    const retryAfterMinutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const email =
      typeof req.body?.email === "string" && req.body.email.trim()
        ? req.body.email.trim().slice(0, 120)
        : "unknown";

    try {
      const code = `AUD-BRUTE-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      await prisma.auditLog.create({
        data: {
          code,
          actorId: "ANONYMOUS",
          action: "AUTH_RATE_LIMIT_EXCEEDED",
          entity: "UserAuth",
          entityId: email,
          details: `Brute force protection triggered: 5 failed login attempts exceeded from IP ${ip} targeting account ${email}. Temporarily locked for ${retryAfterMinutes} minutes.`
        }
      });
    } catch (auditErr) {
      console.warn("Could not log rate limit audit event:", auditErr);
    }

    res.status(429).json({
      error: `Too many login attempts. Please try again in ${retryAfterMinutes} minutes.`,
      code: "AUTH_RATE_LIMITED"
    });
  }
});

export const bootstrapLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes sliding window
  max: 10, // Maximum 10 bootstrap attempts per IP per window
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    xForwardedForHeader: false,
    trustProxy: false,
    forwardedHeader: false,
  },
  handler: (_req, res, _next, options) => {
    const retryAfterMinutes = Math.max(1, Math.ceil(options.windowMs / 60000));
    res.status(429).json({
      error: `Too many initial administrator setup attempts. Please try again in ${retryAfterMinutes} minutes.`,
      code: "BOOTSTRAP_RATE_LIMITED",
    });
  },
});

router.get("/setup-status", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const status = await withTransientDbRetry(() => isInitialAdminProvisioned(prisma));
    const policy = getBrowserBootstrapPolicy();
    const previewMode = isEphemeralPreviewMode();
    const demoAccountsEnabled = process.env.NODE_ENV !== "production";
    const needsInitialAdmin = !status.provisioned;
    const browserBootstrapEnabled = needsInitialAdmin && policy.enabled;

    // 4d: In production, return only the minimal flags the login page needs
    if (process.env.NODE_ENV === "production" && !previewMode) {
      return res.json({
        needsInitialAdmin,
        browserBootstrapEnabled,
        demoAccountsEnabled: false,
      });
    }

    return res.json({
      needsInitialAdmin,
      browserBootstrapEnabled,
      requiresSetupCredential: true,
      previewMode,
      demoAccountsEnabled,
      previewNotice: previewMode
        ? {
            storage: "ephemeral-sqlite",
            sessions: "instance-local",
            zatca: "simulation-only",
          }
        : null,
    });
  } catch {
    return res.status(503).json({ error: "Service temporarily unavailable", code: "SERVICE_UNAVAILABLE" });
  }
});

router.post("/bootstrap-admin", bootstrapLimiter, async (req, res) => {
  try {
    // 1. Never accept setup credentials in URL query parameters
    if (
      req.query &&
      (req.query.setupToken !== undefined ||
        req.query.setup_token !== undefined ||
        req.query.token !== undefined)
    ) {
      return res.status(400).json({
        error: "Setup credentials must not be passed in URL query parameters. Supply setupToken in the request body or X-Setup-Token header.",
        code: "SETUP_CREDENTIAL_IN_QUERY_FORBIDDEN",
      });
    }

    // 2. Browser bootstrap is disabled by default unless explicitly enabled with a strong operator token
    const policy = getBrowserBootstrapPolicy();
    if (!policy.enabled) {
      return res.status(403).json({
        error:
          "Browser-based initial administrator setup is disabled on this deployment. Provision the initial administrator via CLI (`npm run init-admin`) or explicitly configure INITIAL_ADMIN_BOOTSTRAP_ENABLED=true with a strong INITIAL_ADMIN_SETUP_TOKEN.",
        code: "BOOTSTRAP_DISABLED",
      });
    }

    // 3. Verify operator-configured setup credential in constant time BEFORE password hashing or DB mutation
    const headerToken = req.headers["x-setup-token"];
    const providedCredential =
      typeof req.body?.setupToken === "string"
        ? req.body.setupToken
        : typeof headerToken === "string"
          ? headerToken
          : "";

    if (!verifyBootstrapSetupCredential(providedCredential)) {
      return res.status(403).json({
        error: "Invalid or missing administrator setup credential.",
        code: "INVALID_SETUP_CREDENTIAL",
      });
    }

    // 4. Reject if already provisioned (existing users or durable singleton claim)
    const status = await isInitialAdminProvisioned(prisma);
    if (status.provisioned) {
      return res.status(409).json({
        error: "Initial administrator has already been provisioned.",
        code: "ADMIN_ALREADY_PROVISIONED",
      });
    }

    // 5. Validate name, email, and production-grade password complexity before DB writes
    const nameCheck = validateAdminName(req.body?.name);
    const emailCheck = validateAdminEmail(req.body?.email);
    const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
    const passwordCheck = validatePasswordComplexity(rawPassword);

    const validationErrors: string[] = [];
    if (!nameCheck.valid && nameCheck.error) validationErrors.push(nameCheck.error);
    if (!emailCheck.valid && emailCheck.error) validationErrors.push(emailCheck.error);
    if (!passwordCheck.valid) validationErrors.push(...passwordCheck.errors);

    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: validationErrors[0],
        errors: validationErrors,
        code: "INVALID_BOOTSTRAP_INPUT",
      });
    }

    // 6. Atomically acquire singleton claim, create System Admin user, and record AuditLog
    const { user: createdUser } = await claimInitialAdminAtomically({
      dbClient: prisma,
      name: nameCheck.name,
      email: emailCheck.email,
      password: rawPassword,
      role: "System Admin",
      method: "BROWSER_BOOTSTRAP",
    });

    const result = await loginStep(createdUser);
    if ("token" in result && result.token) {
      const csrfToken=setAuthCookies(req,res,result.token);
      return res.status(201).json({...result,csrfToken});
    }
    return res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof AdminProvisioningError) {
      return sendRouteError(res, req, err, err?.httpStatus, "Unable to complete the request.", () => ({
        error: err.message,
        code: err.code,
        ...(err.details ? { errors: err.details } : {}),
      }));
    }
    console.error("Bootstrap admin failed:", err instanceof Error ? err.message : "Unexpected error");
    return res.status(500).json({ error: "Failed to provision initial administrator.", code: "BOOTSTRAP_FAILED" });
  }
});

router.post("/login", loginLimiter, async (req, res) => {
    try {
      const emailCheck = validateCanonicalEmail(req.body?.email);
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      if (!emailCheck.valid || !password) {
        return res.status(400).json({
          error: "Valid email and password are required.",
          code: "INVALID_LOGIN_INPUT",
        });
      }

      const normalizedEmail = emailCheck.normalizedEmail;
      const resolution = await withTransientDbRetry(() => resolveLoginUserIdentity(prisma, normalizedEmail));

      if (resolution.status === "AMBIGUOUS") {
        const conflictingUserIds = resolution.candidates.map((c) => c.id);
        console.warn(
          "[AUTH_IDENTITY_CONFLICT]",
          JSON.stringify({
            normalizedEmail,
            conflictingCount: resolution.candidates.length,
            conflictingUserIds,
            actionRequired: "Inspect via GET /api/admin/users/email-conflicts or `npm run check-email-conflicts` and resolve deliberately.",
          })
        );
        try {
          await prisma.auditLog.create({
            data: {
              code: `AUD-CONFLICT-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
              actorId: "ANONYMOUS",
              action: "LOGIN_IDENTITY_CONFLICT",
              entity: "User",
              entityId: normalizedEmail,
              details: JSON.stringify({
                normalizedEmail,
                reason: "AMBIGUOUS_EMAIL_IDENTITY",
                conflictingCount: resolution.candidates.length,
                conflictingUserIds,
                ip: req.ip,
              }),
            },
          });
        } catch (auditErr) {
          console.warn("Could not log identity conflict audit event:", auditErr);
        }
        // Return controlled non-disclosing auth failure so external callers cannot enumerate duplicates
        return res.status(401).json({ error: "Invalid credentials" });
      }

      const user = resolution.status === "RESOLVED" ? resolution.user : null;
      const clientIp = String(req.ip || req.socket?.remoteAddress || "unknown");
      const AUDIT_DEDUP_WINDOW_MS = 5 * 60 * 1000;

      // 4b: Cap password length at 200 characters before bcrypt to prevent CPU DoS
      if (typeof password !== "string" || password.length > 200) {
        return res.status(400).json({ error: "Password exceeds maximum allowed length (200 characters).", code: "PASSWORD_TOO_LONG" });
      }

      if (!user || !user.isActive) {
        await bcrypt.compare(password, "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy");
        try {
          const entityKey = user ? user.id : normalizedEmail || "unknown";
          const recentAudit = await prisma.auditLog.findFirst({
            where: {
              action: "LOGIN_FAILED",
              entity: "User",
              entityId: entityKey,
              createdAt: { gte: new Date(Date.now() - AUDIT_DEDUP_WINDOW_MS) },
              details: { contains: `"ip":"${clientIp}"` },
            },
            select: { id: true },
          });
          if (!recentAudit) {
            await prisma.auditLog.create({
              data: {
                code: `AUD-FAIL-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
                action: "LOGIN_FAILED",
                entity: "User",
                entityId: entityKey,
                actorId: user ? user.id : "ANONYMOUS",
                details: JSON.stringify({
                  email: normalizedEmail,
                  reason: !user ? "USER_NOT_FOUND" : "USER_INACTIVE",
                  ip: clientIp,
                }),
              },
            });
          }
        } catch (auditErr) {
          console.warn("Could not log failed login audit event:", auditErr);
        }
        return res.status(401).json({ error: "Invalid credentials" });
      }

      const now = new Date();
      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        // Never extend a live cooldown. A valid password still proceeds to MFA.
        if (user.lockedUntil && user.lockedUntil > now) return res.status(401).json({error:"Invalid credentials"});
        const shouldAudit =
          !user.lastFailedLoginAuditAt ||
          user.lastFailedLoginIp !== clientIp ||
          now.getTime() - new Date(user.lastFailedLoginAuditAt).getTime() >= AUDIT_DEDUP_WINDOW_MS;

        try {
          const {nextAttempts,nextLockedUntil} = await prisma.$transaction(async tx => {
            const available = {id:user.id, OR:[{lockedUntil:null},{lockedUntil:{lte:now}}]};
            await tx.user.updateMany({where:{...available,lastFailedLoginAt:{lt:new Date(now.getTime()-900000)}},data:{failedLoginAttempts:0}});
            const applied = await tx.user.updateMany({where:available,data:{
              failedLoginAttempts:{increment:1},lastFailedLoginAt:now,
              ...(shouldAudit ? {lastFailedLoginAuditAt:now,lastFailedLoginIp:clientIp}:{})
            }});
            const row=await tx.user.findUniqueOrThrow({where:{id:user.id}});
            const nextAttempts=row.failedLoginAttempts;
            const nextLockedUntil=nextAttempts>=5 ? new Date(now.getTime()+Math.min(1800000,60000*2**(nextAttempts-5))):null;
            if (applied.count) await tx.user.update({where:{id:user.id},data:{lockedUntil:nextLockedUntil}});
            return {nextAttempts,nextLockedUntil};
          });
          if (shouldAudit) {
            await prisma.auditLog.create({
              data: {
                code: `AUD-FAIL-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
                action: "LOGIN_FAILED",
                entity: "User",
                entityId: user.id,
                actorId: user.id,
                details: JSON.stringify({
                  email: normalizedEmail,
                  reason: "BAD_PASSWORD",
                  attempts: nextAttempts,
                  locked: Boolean(nextLockedUntil),
                  ip: clientIp,
                }),
              },
            });
          }
        } catch (auditErr) {
          console.warn("Could not record failed login state:", auditErr);
        }
        return res.status(401).json({ error: "Invalid credentials" });
      }

      // Reset lockout counters on successful authentication
      if ((user.failedLoginAttempts || 0) > 0 || user.lockedUntil) {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginAttempts: 0, lockedUntil: null,lastFailedLoginAt:null },
        }).catch(() => {});
      }

      const loginResult: any = await withTransientDbRetry(() => loginStep(user));
      if (loginResult?.token) {
        const csrfToken = setAuthCookies(req, res, loginResult.token);
        return res.json({ ...loginResult, csrfToken });
      }
      res.json(loginResult);
    } catch (e: any) {
      console.error(e);
      sendServerError(res, req, e, "Login failed");
    }
  });

router.get("/me", async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const cookies = parseCookieHeader(req.headers['cookie']);
    const token = (authHeader && authHeader.split(' ')[1]) || cookies['gcm_session'];
    if (!token) return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" });

    jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] }, async (err: any, decoded: any) => {
      if (err || !decoded || decoded.purpose) {
        return res.status(401).json({
          error: "Unauthorized",
          message: err?.name === "TokenExpiredError" ? "Session expired. Please log in again." : "Invalid token",
          code: err?.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN"
        });
      }

      try {
        const user = await prisma.user.findUnique({
          where: { id: decoded.id },
          select: { id: true, email: true, role: true, name: true, isActive: true, sessionVersion:true }
        });
        if (!user || !user.isActive) {
          return res.status(401).json({ error: "User inactive or not found", code: "USER_INACTIVE" });
        }
        try { await validateMfaSession(user,decoded); } catch (e: any) { return res.status(e.httpStatus || 503).json({ error: "MFA verification required", code: "MFA_REQUIRED" }); }
        res.json({ user });
      } catch (dbErr: any) {
        console.error("Database query error in /me:", dbErr);
        return res.status(503).json({ error: "Service temporarily unavailable", code: "SERVICE_UNAVAILABLE" });
      }
    });
  } catch (e: any) {
    res.status(503).json({ error: "Service temporarily unavailable", code: "SERVICE_UNAVAILABLE" });
  }
});

const ALLOWED_DOWNLOAD_PATH_PATTERNS: RegExp[] = [
  /^\/api\/documents\/[^/]+\/download$/i,
  /^\/api\/finance\/export$/i,
  /^\/api\/finance\/invoices\/[^/]+\/(?:pdf|ubl-xml)$/i,
  /^\/api\/proposals\/[^/]+\/pdf$/i,
  /^\/api\/contracts\/[^/]+\/pdf$/i,
  /^\/api\/procurement\/pos\/[^/]+\/pdf$/i,
  /^\/api\/sales\/(?:orders|delivery-notes)\/[^/]+\/pdf$/i,
  /^\/api\/payroll\/payslips\/[^/]+\/pdf$/i,
  /^\/api\/payroll\/batches\/[^/]+\/(?:export-sif|sif)$/i,
  /^\/api\/manpower\/group-timesheets\/[^/]+\/print-pdf$/i,
  /^\/api\/manpower\/workers\/[^/]+\/(?:gate-pass-pdf|deployment-letter-pdf)$/i,
  /^\/api\/fleet\/assignments\/[^/]+\/gate-pass-pdf$/i,
  /^\/api\/projects\/[^/]+\/(?:ipc\/[^/]+\/print-pdf|amendments\/[^/]+\/print-pdf|dlp\/print-pdf)$/i,
  /^\/api\/reports\/[^/]+\/export$/i,
  /^\/api\/hr\/gosi-report$/i,
];

router.post("/download-token", cookieCsrf, async (req, res) => {
  try {
    const authHeader = req.headers["authorization"];
    const cookies = parseCookieHeader(req.headers["cookie"]);
    const token = (authHeader && authHeader.split(" ")[1]) || cookies["gcm_session"];
    if (!token) {
      return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" });
    }

    const { resourcePath } = req.body || {};
    if (!resourcePath || typeof resourcePath !== "string" || !resourcePath.startsWith("/")) {
      return res.status(400).json({ error: "Valid resourcePath starting with '/' is required" });
    }
    const cleanResourcePath = resourcePath.split("?")[0];
    if (!ALLOWED_DOWNLOAD_PATH_PATTERNS.some((rx) => rx.test(cleanResourcePath))) {
      return res.status(400).json({
        error: "Requested resourcePath is not an authorized file download or export endpoint.",
        code: "DOWNLOAD_PATH_NOT_ALLOWED",
      });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
      return res.status(401).json({ error: "Unauthorized", code: "INVALID_TOKEN" });
    }
    if (!decoded || decoded.purpose) {
      return res.status(401).json({ error: "Unauthorized", code: "INVALID_TOKEN" });
    }

    const user = await prisma.user.findUnique({
      where: { id: String(decoded.id) },
      select: { id: true, email: true, role: true, name: true, isActive: true, sessionVersion:true },
    });
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "User inactive or not found", code: "USER_INACTIVE" });
    }

    const normalizedRole = normalizeRole(user.role);
    if (!normalizedRole) {
      return res.status(403).json({
        error: "Access denied",
        message: "Authenticated user has an unrecognized or invalid role assignment.",
        code: "INVALID_USER_ROLE",
      });
    }
    try {
      await validateMfaSession(user, decoded);
    } catch (e: any) {
      return res.status(e.httpStatus || 503).json({ error: "MFA verification required", code: "MFA_REQUIRED" });
    }

    const downloadToken = createScopedDownloadToken(
      { id: user.id, email: user.email, name: user.name, role: normalizedRole, sessionVersion:user.sessionVersion, mfaVersion: decoded.mfaVersion, amr: decoded.amr },
      cleanResourcePath,
      60
    );

    return res.json({
      downloadToken,
      resourcePath: cleanResourcePath,
      expiresIn: 60,
      url: `${cleanResourcePath}?downloadToken=${encodeURIComponent(downloadToken)}`,
    });
  } catch (e: any) {
    return res.status(503).json({ error: "Failed to issue scoped download token" });
  }
});

export default router;
