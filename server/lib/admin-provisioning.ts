import crypto from "crypto";
import bcrypt from "bcryptjs";
import { validateProductionSecret } from "../init-env";
import { validateCanonicalEmail } from "./email-identity";

export const INITIAL_ADMIN_CLAIM_KEY = "INITIAL_ADMIN_BOOTSTRAP_CLAIM";

export const PROHIBITED_PRODUCTION_ADMIN_DOMAINS = ["@gcm-demo.com", "@example.com"];

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

export class AdminProvisioningError extends Error {
  public readonly httpStatus: number;
  public readonly code: string;
  public readonly details?: string[];

  constructor(httpStatus: number, code: string, message: string, details?: string[]) {
    super(message);
    this.name = "AdminProvisioningError";
    this.httpStatus = httpStatus;
    this.code = code;
    this.details = details;
  }
}

export function validatePasswordComplexity(password: string): PasswordValidationResult {
  const errors: string[] = [];

  if (!password || password.length < 12) {
    errors.push("Password must be at least 12 characters in length.");
  }
  if (password && password.length > 128) {
    errors.push("Password must not exceed 128 characters.");
  }
  if (!/[A-Z]/.test(password || "")) {
    errors.push("Password must contain at least one uppercase letter (A-Z).");
  }
  if (!/[a-z]/.test(password || "")) {
    errors.push("Password must contain at least one lowercase letter (a-z).");
  }
  if (!/[0-9]/.test(password || "")) {
    errors.push("Password must contain at least one numeric digit (0-9).");
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password || "")) {
    errors.push("Password must contain at least one special character symbol (e.g. !@#$%^&*).");
  }

  const commonWeakTerms = ["password", "admin", "secret", "gcm123", "changeme", "default"];
  if (commonWeakTerms.some((term) => (password || "").toLowerCase().includes(term))) {
    errors.push("Password must not contain common dictionary words or predictable patterns.");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validateAdminEmail(rawEmail: unknown): { valid: boolean; email: string; error?: string } {
  const baseCheck = validateCanonicalEmail(rawEmail);
  if (!baseCheck.valid) {
    return { valid: false, email: baseCheck.normalizedEmail, error: "A valid administrator email address is required." };
  }
  const email = baseCheck.normalizedEmail;
  if (PROHIBITED_PRODUCTION_ADMIN_DOMAINS.some((domain) => email.endsWith(domain))) {
    return {
      valid: false,
      email,
      error: "Demo email domains (@gcm-demo.com, @example.com) are not permitted for initial administrator provisioning.",
    };
  }
  return { valid: true, email };
}

export function validateAdminName(rawName: unknown): { valid: boolean; name: string; error?: string } {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name || name.length < 2 || name.length > 120) {
    return { valid: false, name, error: "A valid full name (2 to 120 characters) is required." };
  }
  return { valid: true, name };
}

export interface BrowserBootstrapPolicy {
  enabled: boolean;
  reason?: string;
}

/**
 * Evaluates whether browser-based initial administrator provisioning is explicitly enabled
 * and backed by a strong, operator-supplied setup credential.
 *
 * Disabled by default in ALL deployment modes.
 */
export function getBrowserBootstrapPolicy(env: NodeJS.ProcessEnv = process.env): BrowserBootstrapPolicy {
  const enabledFlag = (env.INITIAL_ADMIN_BOOTSTRAP_ENABLED || "").trim().toLowerCase();
  if (enabledFlag !== "true") {
    return {
      enabled: false,
      reason: "INITIAL_ADMIN_BOOTSTRAP_ENABLED is not set to 'true'.",
    };
  }

  const setupToken = env.INITIAL_ADMIN_SETUP_TOKEN;
  const tokenErr = validateProductionSecret("INITIAL_ADMIN_SETUP_TOKEN", setupToken);
  if (tokenErr) {
    return {
      enabled: false,
      reason: tokenErr,
    };
  }

  const trimmedToken = setupToken!.trim();
  if (env.JWT_SECRET && trimmedToken === env.JWT_SECRET.trim()) {
    return {
      enabled: false,
      reason: "INITIAL_ADMIN_SETUP_TOKEN must be distinct from JWT_SECRET.",
    };
  }
  if (env.CRON_SECRET && trimmedToken === env.CRON_SECRET.trim()) {
    return {
      enabled: false,
      reason: "INITIAL_ADMIN_SETUP_TOKEN must be distinct from CRON_SECRET.",
    };
  }

  return { enabled: true };
}

/**
 * Constant-time setup credential check using SHA-256 digests so length differences
 * never leak timing information.
 */
export function verifyBootstrapSetupCredential(
  providedCredential: unknown,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (typeof providedCredential !== "string") return false;
  const provided = providedCredential.trim();
  const expected = (env.INITIAL_ADMIN_SETUP_TOKEN || "").trim();
  if (!provided || !expected) return false;

  const providedHash = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedHash = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

export async function isInitialAdminProvisioned(dbClient: any): Promise<{
  provisioned: boolean;
  userCount: number;
  hasClaimRecord: boolean;
}> {
  const [userCount, claimRecord] = await Promise.all([
    dbClient.user.count(),
    dbClient.systemSetting.findUnique({
      where: { key: INITIAL_ADMIN_CLAIM_KEY },
      select: { key: true },
    }),
  ]);
  const hasClaimRecord = Boolean(claimRecord);
  return {
    provisioned: userCount > 0 || hasClaimRecord,
    userCount,
    hasClaimRecord,
  };
}

function isUniqueConstraintError(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "P2002" ||
    code === "23505" ||
    msg.includes("unique constraint") ||
    msg.includes("duplicate key value violates unique constraint")
  );
}

function isSerializationOrLockError(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "P2034" ||
    code === "P2028" ||
    code === "40001" ||
    code === "40P01" ||
    msg.includes("could not serialize access") ||
    msg.includes("deadlock detected") ||
    msg.includes("database is locked") ||
    msg.includes("sqlite_busy") ||
    msg.includes("write conflict")
  );
}

export interface ClaimInitialAdminParams {
  dbClient: any;
  name: string;
  email: string;
  password: string;
  role?: "System Admin" | "MD / Executive Director" | "Admin";
  method: "BROWSER_BOOTSTRAP" | "CLI_INIT";
  /** Test-only fault injection hook (ignored in production unless explicitly passed by unit tests) */
  onBeforeAuditWrite?: (tx: any) => Promise<void>;
}

export interface ClaimInitialAdminResult {
  user: { id: string; email: string; role: string; name: string };
  auditCode: string;
  claimedAt: string;
}

/**
 * Atomically provisions the single initial administrator using a database-enforced
 * singleton claim record in SystemSetting (PRIMARY KEY on `key`) + serializable
 * transaction semantics on PostgreSQL (and serialized transaction on SQLite).
 *
 * Guarantees across concurrent requests and multiple OS processes:
 * - At most one claim succeeds.
 * - Singleton claim record, User row, and AuditLog row commit together.
 * - Any error inside the transaction rolls back all three writes cleanly.
 * - Losing concurrent claims receive a deterministic 409 ADMIN_ALREADY_PROVISIONED error.
 */
export async function claimInitialAdminAtomically(
  params: ClaimInitialAdminParams
): Promise<ClaimInitialAdminResult> {
  const { dbClient, name, email, password, method, onBeforeAuditWrite } = params;
  const role = params.role || "System Admin";

  const passwordHash = await bcrypt.hash(password, 12);
  const dbUrl = (process.env.DATABASE_URL || "").trim();
  const isPostgres = dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://");

  const maxAttempts = 6;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const userId = crypto.randomUUID();
    const claimedAt = new Date().toISOString();
    const auditCode = `AUD-BOOT-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

    try {
      const txRunner = async (tx: any) => {
        const existingClaim = await tx.systemSetting.findUnique({
          where: { key: INITIAL_ADMIN_CLAIM_KEY },
          select: { key: true },
        });
        if (existingClaim) {
          throw new AdminProvisioningError(
            409,
            "ADMIN_ALREADY_PROVISIONED",
            "Initial administrator has already been provisioned."
          );
        }

        const existingUserCount = await tx.user.count();
        if (existingUserCount > 0) {
          throw new AdminProvisioningError(
            409,
            "ADMIN_ALREADY_PROVISIONED",
            "Initial administrator setup is closed because users already exist in this deployment."
          );
        }

        // 1. Acquire database-enforced singleton claim via PRIMARY KEY ("key")
        await tx.systemSetting.create({
          data: {
            key: INITIAL_ADMIN_CLAIM_KEY,
            value: JSON.stringify({
              claimedAt,
              userId,
              role,
              method,
            }),
            updatedBy: email,
          },
        });

        // 2. Create the initial privileged user inside the same transaction
        const user = await tx.user.create({
          data: {
            id: userId,
            name,
            email,
            role,
            passwordHash,
            isActive: true,
          },
          select: { id: true, email: true, role: true, name: true },
        });

        if (onBeforeAuditWrite) {
          await onBeforeAuditWrite(tx);
        }

        // 3. Record immutable audit trail without any credentials, passwords, or setup tokens
        await tx.auditLog.create({
          data: {
            code: auditCode,
            actorId: user.id,
            action: method === "CLI_INIT" ? "INIT_PRODUCTION_ADMIN" : "INITIAL_ADMIN_BOOTSTRAPPED",
            entity: "User",
            entityId: user.id,
            details: `Initial ${user.role} provisioned for ${user.email} via ${method} (bcrypt-12; singleton claim recorded).`,
          },
        });

        return { user, auditCode, claimedAt };
      };

      if (isPostgres) {
        return await dbClient.$transaction(txRunner, {
          isolationLevel: "Serializable" as any,
          maxWait: 10000,
          timeout: 15000,
        });
      }
      return await dbClient.$transaction(txRunner, {
        maxWait: 10000,
        timeout: 15000,
      });
    } catch (err: any) {
      if (err instanceof AdminProvisioningError) {
        throw err;
      }

      if (isUniqueConstraintError(err)) {
        // Another concurrent request or process claimed the singleton PK first
        throw new AdminProvisioningError(
          409,
          "ADMIN_ALREADY_PROVISIONED",
          "Initial administrator has already been provisioned by a concurrent request."
        );
      }

      if (isSerializationOrLockError(err)) {
        // Check if another concurrent process already committed the singleton claim
        try {
          const status = await isInitialAdminProvisioned(dbClient);
          if (status.provisioned) {
            throw new AdminProvisioningError(
              409,
              "ADMIN_ALREADY_PROVISIONED",
              "Initial administrator has already been provisioned by a concurrent request."
            );
          }
        } catch (checkErr: any) {
          if (checkErr instanceof AdminProvisioningError) throw checkErr;
        }

        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
          continue;
        }
        throw new AdminProvisioningError(
          409,
          "ADMIN_BOOTSTRAP_CONFLICT",
          "Concurrent initial administrator setup conflict. Please verify setup status and retry if still needed."
        );
      }

      throw err;
    }
  }

  throw new AdminProvisioningError(
    409,
    "ADMIN_BOOTSTRAP_CONFLICT",
    "Could not acquire initial administrator setup claim after bounded retries."
  );
}
