import express from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , JWT_SECRET , sendNotification, ai, Type } from "../utils";

const router = express.Router();

const DEFAULT_SEED_USERS = [
  { email: "admin@gcm.com", name: "System Administrator", role: "Admin", password: "Password123!" },
  { email: "director@gcm.com", name: "Managing Director", role: "MD / Executive Director", password: "Password123!" },
  { email: "finance@gcm.com", name: "Finance Director", role: "Finance Manager", password: "Password123!" },
  { email: "hr@gcm.com", name: "HR & Payroll Lead", role: "HR / Payroll", password: "Password123!" },
  { email: "procurement@gcm.com", name: "Procurement Manager", role: "Procurement Manager", password: "Password123!" },
  { email: "fleet@gcm.com", name: "Fleet Supervisor", role: "Fleet Manager", password: "Password123!" },
  { email: "manpower@gcm.com", name: "Manpower Operations Lead", role: "Manpower Manager", password: "Password123!" },
];

async function ensureDefaultUsers() {
  if (process.env.NODE_ENV === "production") {
    return;
  }
  try {
    let count = 0;
    try {
      count = await prisma.user.count();
    } catch (dbErr: any) {
      if (dbErr?.code === "P2021" || dbErr?.message?.includes("does not exist")) {
        console.warn("[DB Auto-Sync] User table not found in development database. Synchronizing schema...");
        const { execSync } = await import("child_process");
        execSync("npx prisma db push --skip-generate", { stdio: "ignore" });
        count = await prisma.user.count();
      } else {
        throw dbErr;
      }
    }

    if (count === 0) {
      for (const u of DEFAULT_SEED_USERS) {
        const passwordHash = await bcrypt.hash(u.password, 10);
        await prisma.user.upsert({
          where: { email: u.email },
          update: { name: u.name, role: u.role, passwordHash, isActive: true },
          create: { email: u.email, name: u.name, role: u.role, passwordHash, isActive: true },
        });
      }
    }
  } catch (err) {
    console.error("User seed check failed:", err);
  }
}

// Run initial check only in development/test
if (process.env.NODE_ENV !== "production") {
  ensureDefaultUsers();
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
    const email = req.body?.email || "unknown";

    try {
      const code = `AUD-BRUTE-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      await prisma.auditLog.create({
        data: {
          code,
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

router.post("/login", loginLimiter, async (req, res) => {
    try {
      const { email, password } = req.body;
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !user.isActive) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      
      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return res.status(401).json({ error: "Invalid credentials" });
      }

      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role, name: user.name },
        JWT_SECRET,
        { expiresIn: "7d" }
      );

      res.json({
        token,
        user: { id: user.id, email: user.email, role: user.role, name: user.name }
      });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: "Login failed" });
    }
  });

router.get("/me", async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" });

    jwt.verify(token, JWT_SECRET, async (err: any, decoded: any) => {
      if (err) {
        return res.status(401).json({
          error: "Unauthorized",
          message: err.name === "TokenExpiredError" ? "Session expired. Please log in again." : "Invalid token",
          code: err.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN"
        });
      }

      try {
        const user = await prisma.user.findUnique({
          where: { id: decoded.id },
          select: { id: true, email: true, role: true, name: true, isActive: true }
        });
        if (!user || !user.isActive) {
          return res.status(401).json({ error: "User inactive or not found", code: "USER_INACTIVE" });
        }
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

export default router;
