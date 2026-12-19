/**
 * Canonical Email Identity Contract & Engine-Consistent Resolution Helpers
 *
 * Single Normalization Contract (shared across login, conflict detection, user creation,
 * email updates, initial-admin provisioning, seeding, and read-only conflict reporting):
 *   canonical = raw.normalize("NFC").trim().toLowerCase().normalize("NFC")
 *
 * Semantics:
 * - Surrounding whitespace (ASCII and Unicode) is trimmed via `String.prototype.trim()`.
 * - Unicode canonical equivalence is normalized via NFC before and after lowercasing so
 *   composed (`Ü`), decomposed (`U\u0308`), and lowercasing-decomposed sequences (e.g. `İ` -> `i\u0307`)
 *   all stabilize idempotently to the exact same canonical NFC identity.
 * - Unicode-aware lowercasing (`toLowerCase()`) is applied identically in JavaScript to both
 *   incoming values and stored database values so SQLite and PostgreSQL behave identically
 *   regardless of SQLite's ASCII-only `LOWER()`/`TRIM()` or database collation differences.
 * - Existing local-part and domain validator rules are preserved (`<= 180` chars,
 *   `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`), retaining access to existing accepted addresses
 *   including internationalized / accented addresses such as `Üser@Acme.test`.
 * - If exactly one stored record matches, authentication proceeds against that resolved record,
 *   preserving its stored ID, email, role, password hash, and activity state.
 * - If multiple existing records share the same normalized address (legacy case/Unicode-variant
 *   duplicates), authentication fails closed without issuing a session or disclosing duplicate
 *   existence externally, while recording actionable internal diagnostics for operator resolution.
 */

export interface UserIdentityRecord {
  id: string;
  email: string;
  name: string;
  role: string;
  passwordHash: string;
  sessionVersion?: number;
  isActive: boolean;
  failedLoginAttempts?: number;
  lockedUntil?: Date | null;
  lastFailedLoginAuditAt?: Date | null;
  lastFailedLoginIp?: string | null;
  createdAt: Date;
}

export interface SafeUserConflictSummary {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  failedLoginAttempts?: number;
  lockedUntil?: Date | null;
  lastFailedLoginAuditAt?: Date | null;
  lastFailedLoginIp?: string | null;
  createdAt: Date;
}

export interface EmailConflictGroup {
  normalizedEmail: string;
  count: number;
  users: SafeUserConflictSummary[];
}

export interface EmailConflictReport {
  totalConflictGroups: number;
  totalAffectedUsers: number;
  conflicts: EmailConflictGroup[];
}

export type LoginIdentityResolution =
  | { status: "NOT_FOUND"; normalizedEmail: string }
  | { status: "RESOLVED"; normalizedEmail: string; user: UserIdentityRecord }
  | { status: "AMBIGUOUS"; normalizedEmail: string; candidates: SafeUserConflictSummary[] };

export class EmailIdentityError extends Error {
  public readonly httpStatus: number;
  public readonly code: string;

  constructor(httpStatus: number, code: string, message: string) {
    super(message);
    this.name = "EmailIdentityError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export const CANONICAL_EMAIL_MAX_LENGTH = 180;
export const CANONICAL_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase().normalize("NFC");
}

export function validateCanonicalEmail(raw: unknown): {
  valid: boolean;
  normalizedEmail: string;
  error?: string;
} {
  if (typeof raw !== "string") {
    return {
      valid: false,
      normalizedEmail: "",
      error: "A valid email address is required.",
    };
  }
  const normalizedEmail = normalizeEmail(raw);
  if (
    !normalizedEmail ||
    normalizedEmail.length > CANONICAL_EMAIL_MAX_LENGTH ||
    !CANONICAL_EMAIL_PATTERN.test(normalizedEmail)
  ) {
    return {
      valid: false,
      normalizedEmail,
      error: "A valid email address is required.",
    };
  }
  return { valid: true, normalizedEmail };
}

/**
 * Finds all User records whose stored email matches `normalizeEmail(row.email) === normalizeEmail(rawEmail)`.
 *
 * Evaluates normalization in JavaScript over the lightweight `{ id, email }` user directory projection
 * so SQLite and PostgreSQL produce identical results for ASCII, accented/non-ASCII Unicode (`Ü` -> `ü`),
 * NFC/NFD composed variants, and surrounding whitespace, matching `findEmailIdentityConflicts()` exactly
 * without requiring schema migrations (`M1-M10` stay unchanged) or SQL engine extensions.
 */
export async function findUsersByNormalizedEmail(
  dbClient: any,
  rawEmail: string
): Promise<UserIdentityRecord[]> {
  const normalizedEmail = normalizeEmail(rawEmail);
  if (!normalizedEmail) return [];

  const directoryRows = (await dbClient.user.findMany({
    select: { id: true, email: true },
  })) as Array<{ id: string; email: string }>;

  const ids = directoryRows
    .filter((row) => typeof row.email === "string" && normalizeEmail(row.email) === normalizedEmail)
    .map((row) => String(row.id));

  if (ids.length === 0) {
    return [];
  }

  return (await dbClient.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      passwordHash: true,
      sessionVersion: true,
      isActive: true,
      failedLoginAttempts: true,
      lockedUntil: true,
      lastFailedLoginAuditAt: true,
      lastFailedLoginIp: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })) as UserIdentityRecord[];
}

/**
 * Resolves a login email input to a single authoritative user record, or flags ambiguity
 * when multiple stored accounts map to the same canonical normalized email.
 */
export async function resolveLoginUserIdentity(
  dbClient: any,
  rawEmail: string
): Promise<LoginIdentityResolution> {
  const normalizedEmail = normalizeEmail(rawEmail);
  if (!normalizedEmail) {
    return { status: "NOT_FOUND", normalizedEmail: "" };
  }

  const matches = await findUsersByNormalizedEmail(dbClient, normalizedEmail);
  if (matches.length === 0) {
    return { status: "NOT_FOUND", normalizedEmail };
  }
  if (matches.length === 1) {
    return { status: "RESOLVED", normalizedEmail, user: matches[0] };
  }
  return {
    status: "AMBIGUOUS",
    normalizedEmail,
    candidates: matches.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt,
    })),
  };
}

/**
 * Read-only diagnostic scan identifying all existing user accounts that collide
 * under canonical email normalization (`normalize("NFC").trim().toLowerCase().normalize("NFC")`).
 * Never exposes password hashes and never mutates any database records.
 */
export async function findEmailIdentityConflicts(dbClient: any): Promise<EmailConflictReport> {
  const users = (await dbClient.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
      failedLoginAttempts: true,
      lockedUntil: true,
      lastFailedLoginAuditAt: true,
      lastFailedLoginIp: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })) as SafeUserConflictSummary[];

  const grouped = new Map<string, SafeUserConflictSummary[]>();
  for (const user of users) {
    const key = normalizeEmail(user.email);
    const list = grouped.get(key) || [];
    list.push(user);
    grouped.set(key, list);
  }

  const conflicts: EmailConflictGroup[] = [];
  let totalAffectedUsers = 0;

  for (const [normalizedEmail, groupUsers] of grouped.entries()) {
    if (groupUsers.length > 1) {
      conflicts.push({
        normalizedEmail,
        count: groupUsers.length,
        users: groupUsers,
      });
      totalAffectedUsers += groupUsers.length;
    }
  }

  conflicts.sort((a, b) => a.normalizedEmail.localeCompare(b.normalizedEmail));

  return {
    totalConflictGroups: conflicts.length,
    totalAffectedUsers,
    conflicts,
  };
}

/**
 * Verifies inside an active transaction that no OTHER user record claims the same
 * canonical normalized email (checking both lowercase and legacy mixed-case rows).
 */
export async function assertNormalizedEmailAvailableInTx(
  tx: any,
  rawEmail: string,
  excludeUserId?: string
): Promise<string> {
  const check = validateCanonicalEmail(rawEmail);
  if (!check.valid) {
    throw new EmailIdentityError(400, "INVALID_EMAIL", check.error || "A valid email address is required.");
  }

  const matches = await findUsersByNormalizedEmail(tx, check.normalizedEmail);
  const collisions = excludeUserId
    ? matches.filter((u) => u.id !== excludeUserId)
    : matches;

  if (collisions.length > 0) {
    throw new EmailIdentityError(
      409,
      "EMAIL_ALREADY_EXISTS",
      "A user with this email address already exists."
    );
  }

  return check.normalizedEmail;
}

function isUniqueConstraintViolation(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "P2002" ||
    code === "23505" ||
    msg.includes("unique constraint") ||
    msg.includes("sqlite_constraint_unique") ||
    msg.includes("user_email_key") ||
    msg.includes("duplicate key value violates unique constraint")
  );
}

function isSerializationOrLockViolation(err: any): boolean {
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
    msg.includes("unable to start a transaction") ||
    msg.includes("transaction already closed") ||
    msg.includes("write conflict")
  );
}

/**
 * Runs a user creation or email-update write inside a serializable transaction on PostgreSQL
 * (or serialized transaction on SQLite) with bounded retries on serialization/lock conflicts
 * and deterministic 409 EMAIL_ALREADY_EXISTS mapping on concurrent uniqueness collisions.
 */
export async function runSerializableUserWriteTransaction<T>(
  dbClient: any,
  fn: (tx: any) => Promise<T>
): Promise<T> {
  const dbUrl = (process.env.DATABASE_URL || "").trim();
  const isPostgres = dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://");
  const maxAttempts = 8;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (isPostgres) {
        return await dbClient.$transaction(fn, {
          isolationLevel: "Serializable" as any,
          maxWait: 10000,
          timeout: 15000,
        });
      }
      return await dbClient.$transaction(fn, {
        maxWait: 10000,
        timeout: 15000,
      });
    } catch (err: any) {
      if (err instanceof EmailIdentityError) {
        throw err;
      }
      if (isUniqueConstraintViolation(err)) {
        throw new EmailIdentityError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "A user with this email address already exists."
        );
      }
      if (isSerializationOrLockViolation(err)) {
        if (attempt < maxAttempts) {
          const jitterMs = Math.floor(Math.random() * 20);
          await new Promise((resolve) => setTimeout(resolve, 25 * attempt + jitterMs));
          continue;
        }
        throw new EmailIdentityError(
          409,
          "EMAIL_WRITE_CONFLICT",
          "Concurrent user write conflict. Please retry."
        );
      }
      throw err;
    }
  }

  throw new EmailIdentityError(
    409,
    "EMAIL_WRITE_CONFLICT",
    "Concurrent user write conflict. Please retry."
  );
}
