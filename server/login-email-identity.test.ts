import { describe, it, expect, beforeEach, afterEach } from "vitest";
import bcrypt from "bcryptjs";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess, { spawn, ChildProcess } from "child_process";
import { PrismaClient } from "@prisma/client";
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
} from "./lib/pglite-tcp-server";
import {
  EmailIdentityError,
  normalizeEmail,
  runSerializableUserWriteTransaction,
} from "./lib/email-identity";
import axios from "axios";
import { normalizeEmail as normalizeClientEmail } from "../src/lib/emailValidation";
import {
  installAuthAxiosInterceptors,
  shouldHandleAuthLogoutEvent,
} from "../src/lib/authSessionOwnership";

const STRONG_JWT = "8e3a7c1f9b4d6e2a0c5f8b3d7e1a4c9f2b6d0e8a3c7f1b5d9e2a6c0f4b8d1e3a";
const STRONG_CRON = "2b6d0e8a4c1f7b9d3e5a8c2f6b0d4e9a1c7f3b5d8e2a6c0f9b4d1e7a3c5f8b2d";
const TEST_PW = "Legacy#Pass2026!Valid";

interface SpawnedWorker {
  proc: ChildProcess;
  baseUrl: string;
  pid: number;
  getLogs: () => { stdout: string; stderr: string };
  stop: () => Promise<void>;
}

function createEmptyDisposableSqliteDb(
  prefix: string,
  options?: { prismaBinaryOverride?: string }
): {
  dir: string;
  dbPath: string;
  dbUrl: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  try {
    const dbPath = path.join(dir, "test.db");
    const tempSchemaPath = path.join(dir, "schema.prisma");
    const baseSchema = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const rewritten = baseSchema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, `url = "file:${dbPath}"`);
    fs.writeFileSync(tempSchemaPath, rewritten, "utf8");

    const localPrismaBin =
      options?.prismaBinaryOverride ??
      path.join(
        process.cwd(),
        "node_modules",
        ".bin",
        process.platform === "win32" ? "prisma.cmd" : "prisma"
      );
    const useDirectBin = options?.prismaBinaryOverride ? true : fs.existsSync(localPrismaBin);
    childProcess.execFileSync(
      useDirectBin ? localPrismaBin : "npx",
      useDirectBin
        ? ["db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath]
        : ["prisma", "db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
        stdio: "pipe",
      }
    );

    return {
      dir,
      dbPath,
      dbUrl: `file:${dbPath}`,
      cleanup: () => {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      },
    };
  } catch (setupError) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Preserve original setup failure without masking it
    }
    throw setupError;
  }
}

function spawnLoginWorker(
  envOverrides: Record<string, string | undefined>,
  instanceName: string
): Promise<SpawnedWorker> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-bootstrap-worker.ts");
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanEnv.JWT_SECRET;
    delete cleanEnv.CRON_SECRET;
    delete cleanEnv.INITIAL_ADMIN_BOOTSTRAP_ENABLED;
    delete cleanEnv.INITIAL_ADMIN_SETUP_TOKEN;
    delete cleanEnv.GCM_ALLOW_EPHEMERAL_PREVIEW;
    delete cleanEnv.K_SERVICE;

    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete cleanEnv[k];
      else cleanEnv[k] = v;
    }
    cleanEnv.WORKER_INSTANCE_ID = instanceName;

    const localTsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );
    const proc = spawn(
      fs.existsSync(localTsxBin) ? localTsxBin : "npx",
      fs.existsSync(localTsxBin) ? [workerScript] : ["tsx", workerScript],
      {
        cwd: process.cwd(),
        env: cleanEnv,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    let stdoutBuf = "";
    let stderrBuf = "";
    let resolved = false;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(new Error(`Login worker ${instanceName} timed out.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`));
      }
    }, 25000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
    });

    proc.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString();
      const match = stdoutBuf.match(/READY:(\d+):(\d+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({
          proc,
          baseUrl: `http://127.0.0.1:${Number(match[1])}`,
          pid: Number(match[2]),
          getLogs: () => ({ stdout: stdoutBuf, stderr: stderrBuf }),
          stop: () =>
            new Promise<void>((resStop) => {
              if (proc.killed || proc.exitCode !== null) return resStop();
              proc.once("exit", () => resStop());
              proc.kill("SIGTERM");
              setTimeout(() => {
                if (proc.exitCode === null) proc.kill("SIGKILL");
                resStop();
              }, 2500).unref();
            }),
        });
      }
    });

    proc.once("exit", (code, signal) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(
          new Error(
            `Login worker ${instanceName} exited prematurely (code=${code}, signal=${signal}).\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`
          )
        );
      }
    });
  });
}

async function runCoreIdentitySuite(
  baseUrl: string,
  opts: {
    getLogs: () => { stdout: string; stderr: string };
    seedUser: (u: { id: string; email: string; name: string; role: string; passwordHash: string; isActive: boolean }) => Promise<void>;
    getAuditLogs: (action: string) => Promise<Array<{ action: string; entityId: string; details: string }>>;
    countUsersByNormalizedEmail: (normEmail: string) => Promise<number>;
  }
) {
  const passwordHash = await bcrypt.hash(TEST_PW, 10);

  const recovery = new Map<string, string[]>();
  async function completeLogin(response: Response, account: string) {
    const step = await response.json();
    if (!step.mfaRequired) return step;
    expect(step.token).toBeUndefined();
    const post = async (route: string, data: object) => {
      const result = await fetch(`${baseUrl}/api/auth/mfa/${route}`, {
        method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer "+step.mfaToken},
        body:JSON.stringify(data),
      });
      expect(result.status).toBe(200);
      return result.json();
    };
    if (step.enrollmentRequired) {
      const setup = await post("enroll", {});
      const { totp } = await import("./services/mfa");
      const verified = await post("confirm", {code:totp(setup.secret)});
      recovery.set(account,verified.recoveryCodes);
      return verified;
    }
    return post("verify",{code:recovery.get(account)?.pop()});
  }

  // Seed existing mixed-case account + inactive mixed-case account + operator admin
  await opts.seedUser({
    id: "usr-legacy-mixed-001",
    email: "Legacy.Admin@Acme.test",
    name: "Legacy Mixed Admin",
    role: "System Admin",
    passwordHash,
    isActive: true,
  });

  await opts.seedUser({
    id: "usr-legacy-inactive-002",
    email: "Disabled.User@Acme.test",
    name: "Disabled Mixed User",
    role: "Finance Manager",
    passwordHash,
    isActive: false,
  });

  await opts.seedUser({
    id: "usr-operator-admin-003",
    email: "operator.admin@acme.test",
    name: "Operator Admin",
    role: "Admin",
    passwordHash,
    isActive: true,
  });

  // 1. Existing mixed-case stored email with exact stored casing & correct credentials -> 200
  const exactRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.1" },
    body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: TEST_PW }),
  });
  expect(exactRes.status).toBe(200);
  const exactBody = await completeLogin(exactRes, "legacy");
  expect(exactBody.user.id).toBe("usr-legacy-mixed-001");
  expect(exactBody.user.email).toBe("Legacy.Admin@Acme.test");
  expect(exactBody.user.role).toBe("System Admin");
  expect(typeof exactBody.token).toBe("string");

  // Session token resolves authoritative user via /api/auth/me
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${exactBody.token}` },
  });
  expect(meRes.status).toBe(200);
  const meBody = await meRes.json();
  expect(meBody.user.id).toBe("usr-legacy-mixed-001");
  expect(meBody.user.role).toBe("System Admin");

  // 2. Lowercase and uppercase input for that uniquely identified mixed-case account -> 200
  for (const variant of ["legacy.admin@acme.test", "LEGACY.ADMIN@ACME.TEST"]) {
    const varRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.2" },
      body: JSON.stringify({ email: variant, password: TEST_PW }),
    });
    expect(varRes.status).toBe(200);
    const varBody = await completeLogin(varRes, "legacy");
    expect(varBody.user.id).toBe("usr-legacy-mixed-001");
    expect(varBody.user.role).toBe("System Admin");
  }

  // 3. Input with leading/trailing whitespace -> 200
  const wsRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.3" },
    body: JSON.stringify({ email: "   Legacy.Admin@Acme.test \t ", password: TEST_PW }),
  });
  expect(wsRes.status).toBe(200);
  expect((await completeLogin(wsRes, "legacy")).user.id).toBe("usr-legacy-mixed-001");

  // 4. Incorrect password -> 401 (non-disclosing)
  const wrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.4" },
    body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: "WrongPassword#999!" }),
  });
  expect(wrongPwRes.status).toBe(401);
  const wrongPwBody = await wrongPwRes.json();
  expect(wrongPwBody.error).toBe("Invalid credentials");
  expect(wrongPwBody.token).toBeUndefined();

  // 5. Inactive mixed-case account -> 401 (same non-disclosing error as wrong password / missing user)
  const inactiveRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.5" },
    body: JSON.stringify({ email: "disabled.user@acme.test", password: TEST_PW }),
  });
  expect(inactiveRes.status).toBe(401);
  expect((await inactiveRes.json()).error).toBe("Invalid credentials");

  // Non-existent user -> identical 401 message (no enumeration)
  const missingUserRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.5" },
    body: JSON.stringify({ email: "nobody.exists@acme.test", password: TEST_PW }),
  });
  expect(missingUserRes.status).toBe(401);
  expect((await missingUserRes.json()).error).toBe("Invalid credentials");

  // 6. Missing or malformed request fields -> 400 controlled error
  const badPayloads = [
    {},
    { email: "", password: TEST_PW },
    { email: "Legacy.Admin@Acme.test", password: "" },
    { email: { $gt: "" }, password: TEST_PW },
    { email: "not-an-email", password: TEST_PW },
    { email: "Legacy.Admin@Acme.test", password: 12345 },
  ];
  for (let idx = 0; idx < badPayloads.length; idx++) {
    const badRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.10.6.${idx + 1}` },
      body: JSON.stringify(badPayloads[idx]),
    });
    expect(badRes.status).toBe(400);
    const badBody = await badRes.json();
    expect(badBody.token).toBeUndefined();
    expect(typeof badBody.error).toBe("string");
  }

  // Verify existing brute-force rate limit remains active (6th failed login from one IP -> 429)
  for (let attempt = 1; attempt <= 5; attempt++) {
    const rlRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.99.99" },
      body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: "WrongPassword#999!" }),
    });
    expect(rlRes.status).toBe(401);
  }
  const rateLimitedRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.99.99" },
    body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: "WrongPassword#999!" }),
  });
  expect(rateLimitedRes.status).toBe(429);
  expect((await rateLimitedRes.json()).code).toBe("AUTH_RATE_LIMITED");

  // 7. Multiple existing records sharing one normalized address (case-variant duplicates)
  await opts.seedUser({
    id: "usr-dup-upper-004",
    email: "Conflict.User@Acme.test",
    name: "Conflict Upper",
    role: "Finance Manager",
    passwordHash,
    isActive: true,
  });
  await opts.seedUser({
    id: "usr-dup-lower-005",
    email: "conflict.user@acme.test",
    name: "Conflict Lower",
    role: "Viewer",
    passwordHash,
    isActive: true,
  });

  for (const dupInput of ["Conflict.User@Acme.test", "conflict.user@acme.test", "CONFLICT.USER@ACME.TEST"]) {
    const dupRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.7" },
      body: JSON.stringify({ email: dupInput, password: TEST_PW }),
    });
    expect(dupRes.status).toBe(401);
    const dupBody = await dupRes.json();
    expect(dupBody.error).toBe("Invalid credentials");
    expect(dupBody.token).toBeUndefined();
  }

  // Actionable internal diagnostics recorded without passwords/credentials
  const conflictAudits = await opts.getAuditLogs("LOGIN_IDENTITY_CONFLICT");
  expect(conflictAudits.length).toBeGreaterThanOrEqual(1);
  expect(conflictAudits[0].details).toContain("usr-dup-upper-004");
  expect(conflictAudits[0].details).toContain("usr-dup-lower-005");
  expect(conflictAudits[0].details).not.toContain(TEST_PW);
  expect(conflictAudits[0].details).not.toContain(passwordHash);

  const workerLogs = opts.getLogs();
  expect(workerLogs.stdout + workerLogs.stderr).toContain("AUTH_IDENTITY_CONFLICT");
  expect(workerLogs.stdout + workerLogs.stderr).not.toContain(TEST_PW);

  // Operator authenticates and inspects conflicts via read-only GET /api/admin/users/email-conflicts
  const opLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.8" },
    body: JSON.stringify({ email: "operator.admin@acme.test", password: TEST_PW }),
  });
  expect(opLoginRes.status).toBe(200);
  const { token: opToken } = await completeLogin(opLoginRes, "op");

  const conflictsRes = await fetch(`${baseUrl}/api/admin/users/email-conflicts`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  expect(conflictsRes.status).toBe(200);
  const conflictsBody = await conflictsRes.json();
  expect(conflictsBody.totalConflictGroups).toBe(1);
  expect(conflictsBody.totalAffectedUsers).toBe(2);
  expect(conflictsBody.conflicts[0].normalizedEmail).toBe("conflict.user@acme.test");
  expect(conflictsBody.conflicts[0].users.map((u: any) => u.id).sort()).toEqual([
    "usr-dup-lower-005",
    "usr-dup-upper-004",
  ]);
  expect(JSON.stringify(conflictsBody)).not.toContain("passwordHash");

  // Deliberate operator resolution via PUT /api/admin/users/:id resolves conflict & preserves IDs/roles/hashes
  // First verify trying to change another user's email to an existing normalized email is rejected (409)
  const collideUpdateRes = await fetch(`${baseUrl}/api/admin/users/usr-dup-lower-005`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({ email: "LEGACY.ADMIN@ACME.TEST" }),
  });
  expect(collideUpdateRes.status).toBe(409);

  // Now deliberately resolve usr-dup-lower-005 to a unique canonical email
  const resolveUpdateRes = await fetch(`${baseUrl}/api/admin/users/usr-dup-lower-005`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({ email: "  Conflict.Resolved@Acme.test  " }),
  });
  expect(resolveUpdateRes.status).toBe(200);
  const resolvedUser = await resolveUpdateRes.json();
  expect(resolvedUser.id).toBe("usr-dup-lower-005");
  expect(resolvedUser.email).toBe("conflict.resolved@acme.test");
  expect(resolvedUser.role).toBe("Viewer");

  // After deliberate resolution, 0 conflicts remain and BOTH accounts log in cleanly with preserved roles
  const postConflictsRes = await fetch(`${baseUrl}/api/admin/users/email-conflicts`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  expect((await postConflictsRes.json()).totalConflictGroups).toBe(0);

  const loginUpperAfterRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.9" },
    body: JSON.stringify({ email: "conflict.user@acme.test", password: TEST_PW }),
  });
  expect(loginUpperAfterRes.status).toBe(200);
  expect((await completeLogin(loginUpperAfterRes, "upper")).user.id).toBe("usr-dup-upper-004");

  const loginResolvedAfterRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.1.9" },
    body: JSON.stringify({ email: "CONFLICT.RESOLVED@ACME.TEST", password: TEST_PW }),
  });
  expect(loginResolvedAfterRes.status).toBe(200);
  expect((await completeLogin(loginResolvedAfterRes, "lower")).user.id).toBe("usr-dup-lower-005");

  // 8. New-account creation stores canonical lowercase & blocks case-variant collisions (including against legacy mixed-case)
  const createAgainstLegacyRes = await fetch(`${baseUrl}/api/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({
      email: "legacy.admin@acme.test",
      name: "Duplicate Legacy Attempt",
      role: "Viewer",
      password: TEST_PW,
    }),
  });
  expect(createAgainstLegacyRes.status).toBe(409);

  const createCanonicalRes = await fetch(`${baseUrl}/api/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({
      email: "  New.Finance@Acme.test ",
      name: "New Finance User",
      role: "Finance Manager",
      password: TEST_PW,
    }),
  });
  expect(createCanonicalRes.status).toBe(201);
  const createdCanonical = await createCanonicalRes.json();
  expect(createdCanonical.email).toBe("new.finance@acme.test");

  // Second create with uppercase variant fails with 409
  const createDupVariantRes = await fetch(`${baseUrl}/api/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({
      email: "NEW.FINANCE@ACME.TEST",
      name: "Dup Finance User",
      role: "Viewer",
      password: TEST_PW,
    }),
  });
  expect(createDupVariantRes.status).toBe(409);

  // Concurrent creation of case-variant emails produces exactly one 201 and one 409
  const [race1, race2] = await Promise.all([
    fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${opToken}`,
      },
      body: JSON.stringify({
        email: "Race.Account@Acme.test",
        name: "Race Account A",
        role: "Viewer",
        password: TEST_PW,
      }),
    }),
    fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${opToken}`,
      },
      body: JSON.stringify({
        email: "race.account@acme.test",
        name: "Race Account B",
        role: "Viewer",
        password: TEST_PW,
      }),
    }),
  ]);
  expect([race1.status, race2.status].sort((a, b) => a - b)).toEqual([201, 409]);
  expect(await opts.countUsersByNormalizedEmail("race.account@acme.test")).toBe(1);

  // =========================================================================
  // UNICODE / NON-ASCII EMAIL IDENTITY SCENARIOS (1–10)
  // =========================================================================
  await opts.seedUser({
    id: "usr-unicode-legacy-006",
    email: "Üser@Acme.test",
    name: "Legacy Unicode User",
    role: "Finance Manager",
    passwordHash,
    isActive: true,
  });

  await opts.seedUser({
    id: "usr-unicode-inactive-007",
    email: "Înaçtive@Acme.test",
    name: "Inactive Unicode User",
    role: "Viewer",
    passwordHash,
    isActive: false,
  });

  // U1. Existing Üser@Acme.test with exact stored casing & correct credentials -> 200
  const uniExactRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.1" },
    body: JSON.stringify({ email: "Üser@Acme.test", password: TEST_PW }),
  });
  expect(uniExactRes.status).toBe(200);
  const uniExactBody = await completeLogin(uniExactRes, "uni");
  expect(uniExactBody.user.id).toBe("usr-unicode-legacy-006");
  // Stored legacy email remains unchanged during login
  expect(uniExactBody.user.email).toBe("Üser@Acme.test");
  expect(uniExactBody.user.role).toBe("Finance Manager");
  expect(typeof uniExactBody.token).toBe("string");

  // Session token resolves authoritative user via /api/auth/me
  const uniMeRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${uniExactBody.token}` },
  });
  expect(uniMeRes.status).toBe(200);
  const uniMeBody = await uniMeRes.json();
  expect(uniMeBody.user.id).toBe("usr-unicode-legacy-006");
  expect(uniMeBody.user.email).toBe("Üser@Acme.test");
  expect(uniMeBody.user.role).toBe("Finance Manager");

  // U2. Documented casing variants & Unicode NFC equivalence -> 200
  for (const variant of ["üser@acme.test", "ÜSER@ACME.TEST", "U\u0308ser@Acme.test"]) {
    const uniVarRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.2" },
      body: JSON.stringify({ email: variant, password: TEST_PW }),
    });
    expect(uniVarRes.status).toBe(200);
    const uniVarBody = await completeLogin(uniVarRes, "uni");
    expect(uniVarBody.user.id).toBe("usr-unicode-legacy-006");
    expect(uniVarBody.user.email).toBe("Üser@Acme.test");
    expect(uniVarBody.user.role).toBe("Finance Manager");
  }

  // U3. Supported surrounding whitespace (spaces + tab) -> 200
  const uniWsRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.3" },
    body: JSON.stringify({ email: "   Üser@Acme.test \t ", password: TEST_PW }),
  });
  expect(uniWsRes.status).toBe(200);
  expect((await completeLogin(uniWsRes, "uni")).user.id).toBe("usr-unicode-legacy-006");

  // U4. Incorrect password against Üser@Acme.test -> 401 (non-disclosing)
  const uniWrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.4" },
    body: JSON.stringify({ email: "Üser@Acme.test", password: "WrongPassword#999!" }),
  });
  expect(uniWrongPwRes.status).toBe(401);
  const uniWrongPwBody = await uniWrongPwRes.json();
  expect(uniWrongPwBody.error).toBe("Invalid credentials");
  expect(uniWrongPwBody.token).toBeUndefined();

  // U5. Inactive Unicode account -> 401 (identical non-disclosing error)
  const uniInactiveRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.5" },
    body: JSON.stringify({ email: "înaçtive@acme.test", password: TEST_PW }),
  });
  expect(uniInactiveRes.status).toBe(401);
  expect((await uniInactiveRes.json()).error).toBe("Invalid credentials");

  // U6. Two existing records sharing the normalized Unicode identity -> fail closed 401 + diagnostics
  await opts.seedUser({
    id: "usr-unicode-dup-upper-008",
    email: "Öwner@Acme.test",
    name: "Unicode Owner Upper",
    role: "Project Manager",
    passwordHash,
    isActive: true,
  });
  await opts.seedUser({
    id: "usr-unicode-dup-lower-009",
    email: "öwner@acme.test",
    name: "Unicode Owner Lower",
    role: "Viewer",
    passwordHash,
    isActive: true,
  });

  for (const dupInput of ["Öwner@Acme.test", "öwner@acme.test", "ÖWNER@ACME.TEST"]) {
    const uniDupRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.6" },
      body: JSON.stringify({ email: dupInput, password: TEST_PW }),
    });
    expect(uniDupRes.status).toBe(401);
    const uniDupBody = await uniDupRes.json();
    expect(uniDupBody.error).toBe("Invalid credentials");
    expect(uniDupBody.token).toBeUndefined();
  }

  const uniConflictAudits = await opts.getAuditLogs("LOGIN_IDENTITY_CONFLICT");
  const matchedUniAudit = uniConflictAudits.find(
    (a) => a.details.includes("usr-unicode-dup-upper-008") && a.details.includes("usr-unicode-dup-lower-009")
  );
  expect(matchedUniAudit).toBeTruthy();
  expect(matchedUniAudit!.details).not.toContain(TEST_PW);
  expect(matchedUniAudit!.details).not.toContain(passwordHash);

  // U7. Read-only conflict inspection returns those exact Unicode records without password hashes
  const uniConflictsRes = await fetch(`${baseUrl}/api/admin/users/email-conflicts`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  expect(uniConflictsRes.status).toBe(200);
  const uniConflictsBody = await uniConflictsRes.json();
  expect(uniConflictsBody.totalConflictGroups).toBe(1);
  expect(uniConflictsBody.totalAffectedUsers).toBe(2);
  expect(uniConflictsBody.conflicts[0].normalizedEmail).toBe("öwner@acme.test");
  expect(uniConflictsBody.conflicts[0].users.map((u: any) => u.id).sort()).toEqual([
    "usr-unicode-dup-lower-009",
    "usr-unicode-dup-upper-008",
  ]);
  expect(JSON.stringify(uniConflictsBody)).not.toContain("passwordHash");

  // U8. New-account creation colliding with legacy Unicode mixed-case record -> 409
  for (const collidingEmail of ["üser@acme.test", "ÜSER@ACME.TEST", "  U\u0308ser@Acme.test  "]) {
    const uniCreateCollide = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${opToken}`,
      },
      body: JSON.stringify({
        email: collidingEmail,
        name: "Unicode Collision Attempt",
        role: "Viewer",
        password: TEST_PW,
      }),
    });
    expect(uniCreateCollide.status).toBe(409);
  }

  // U9. Email-update collision, self-exclusion, and deliberate operator resolution of Unicode duplicate
  const uniUpdateCollide = await fetch(`${baseUrl}/api/admin/users/usr-unicode-dup-lower-009`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({ email: "üser@acme.test" }),
  });
  expect(uniUpdateCollide.status).toBe(409);

  // Target account can update its own name/email casing without self-colliding
  const selfUpdateRes = await fetch(`${baseUrl}/api/admin/users/usr-unicode-legacy-006`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({ name: "Legacy Unicode User Verified", email: "  Üser@Acme.test  " }),
  });
  expect(selfUpdateRes.status).toBe(200);
  const selfUpdated = await selfUpdateRes.json();
  expect(selfUpdated.id).toBe("usr-unicode-legacy-006");
  expect(selfUpdated.email).toBe("üser@acme.test");

  // Deliberately resolve usr-unicode-dup-lower-009 to a unique canonical Unicode email
  const uniResolveRes = await fetch(`${baseUrl}/api/admin/users/usr-unicode-dup-lower-009`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opToken}`,
    },
    body: JSON.stringify({ email: "  Öwner.Resolved@Acme.test  " }),
  });
  expect(uniResolveRes.status).toBe(200);
  const uniResolvedUser = await uniResolveRes.json();
  expect(uniResolvedUser.id).toBe("usr-unicode-dup-lower-009");
  expect(uniResolvedUser.email).toBe("öwner.resolved@acme.test");
  expect(uniResolvedUser.role).toBe("Viewer");

  // Conflict report is now clean (0 conflicts) and BOTH resolved Unicode accounts authenticate cleanly
  const postUniConflictsRes = await fetch(`${baseUrl}/api/admin/users/email-conflicts`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  expect((await postUniConflictsRes.json()).totalConflictGroups).toBe(0);

  const loginUniUpperAfter = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.7" },
    body: JSON.stringify({ email: "öwner@acme.test", password: TEST_PW }),
  });
  expect(loginUniUpperAfter.status).toBe(200);
  const loginUniUpperBody = await loginUniUpperAfter.json();
  expect(loginUniUpperBody.user.id).toBe("usr-unicode-dup-upper-008");
  expect(loginUniUpperBody.user.role).toBe("Project Manager");

  const loginUniResolvedAfter = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.20.1.7" },
    body: JSON.stringify({ email: "ÖWNER.RESOLVED@ACME.TEST", password: TEST_PW }),
  });
  expect(loginUniResolvedAfter.status).toBe(200);
  const loginUniResolvedBody = await loginUniResolvedAfter.json();
  expect(loginUniResolvedBody.user.id).toBe("usr-unicode-dup-lower-009");
  expect(loginUniResolvedBody.user.role).toBe("Viewer");

  // U10. Concurrent normalized-identity writes (all 3 race patterns)
  // Race A: Concurrent account creation using Unicode casing variants -> [201, 409]
  const [uniCreateA, uniCreateB] = await Promise.all([
    fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        email: "Üser.Race@Acme.test",
        name: "Unicode Race A",
        role: "Viewer",
        password: TEST_PW,
      }),
    }),
    fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        email: "üser.race@acme.test",
        name: "Unicode Race B",
        role: "Viewer",
        password: TEST_PW,
      }),
    }),
  ]);
  expect([uniCreateA.status, uniCreateB.status].sort((a, b) => a - b)).toEqual([201, 409]);
  expect(await opts.countUsersByNormalizedEmail("üser.race@acme.test")).toBe(1);

  // Race B: An email update racing with another account creation toward the same normalized identity
  await opts.seedUser({
    id: "usr-race-updater-010",
    email: "updater.initial@acme.test",
    name: "Race Updater",
    role: "Viewer",
    passwordHash,
    isActive: true,
  });

  const [updateVsCreateUpdate, updateVsCreateCreate] = await Promise.all([
    fetch(`${baseUrl}/api/admin/users/usr-race-updater-010`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ email: "Édit.Create@Acme.test" }),
    }),
    fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({
        email: "édit.create@acme.test",
        name: "Concurrent Creator",
        role: "Viewer",
        password: TEST_PW,
      }),
    }),
  ]);
  const raceBStatuses = [updateVsCreateUpdate.status, updateVsCreateCreate.status];
  expect(raceBStatuses.includes(409)).toBe(true);
  expect(raceBStatuses.some((s) => s === 200 || s === 201)).toBe(true);
  expect(await opts.countUsersByNormalizedEmail("édit.create@acme.test")).toBe(1);

  // Race C: Two users being updated concurrently toward the same normalized identity -> [200, 409]
  await opts.seedUser({
    id: "usr-dual-upd-a-011",
    email: "dual.alpha@acme.test",
    name: "Dual Update A",
    role: "Viewer",
    passwordHash,
    isActive: true,
  });
  await opts.seedUser({
    id: "usr-dual-upd-b-012",
    email: "dual.beta@acme.test",
    name: "Dual Update B",
    role: "Viewer",
    passwordHash,
    isActive: true,
  });

  const [dualUpdA, dualUpdB] = await Promise.all([
    fetch(`${baseUrl}/api/admin/users/usr-dual-upd-a-011`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ email: "Älpha.Dual@Acme.test" }),
    }),
    fetch(`${baseUrl}/api/admin/users/usr-dual-upd-b-012`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ email: "älpha.dual@acme.test" }),
    }),
  ]);
  expect([dualUpdA.status, dualUpdB.status].sort((a, b) => a - b)).toEqual([200, 409]);
  expect(await opts.countUsersByNormalizedEmail("älpha.dual@acme.test")).toBe(1);
}

describe("Backward-Compatible Email Identity & Login Compatibility Regressions", () => {
  describe("Normalization Idempotence, Exhausted Write Retries & Fixture Cleanup", () => {
    it("stabilizes Unicode normalization idempotently, maps exhausted lock/serialization retries to HTTP 409 EMAIL_WRITE_CONFLICT, and cleans temporary directories on failed fixture setup", async () => {
      // 1. Stable Unicode NFC normalization contract (including U+0130 'İ' -> lowercased decomposed sequence -> final NFC)
      const unicodeSamples = [
        "  İnfo@Acme.test  ",
        "Üser@Acme.test",
        "U\u0308ser@Acme.test",
        "  Legacy.Admin@Acme.test\t",
      ];
      for (const sample of unicodeSamples) {
        const serverOnce = normalizeEmail(sample);
        const serverTwice = normalizeEmail(serverOnce);
        const clientOnce = normalizeClientEmail(sample);
        expect(serverOnce).toBe(serverTwice);
        expect(serverOnce).toBe(serverOnce.normalize("NFC"));
        expect(clientOnce).toBe(serverOnce);
      }
      expect(normalizeEmail("Üser@Acme.test")).toBe(normalizeEmail("U\u0308ser@Acme.test"));

      // 2. Exhausted bounded retries return controlled HTTP 409 EMAIL_WRITE_CONFLICT
      let attempts = 0;
      const alwaysContendedDb = {
        $transaction: async () => {
          attempts += 1;
          const err: any = new Error("could not serialize access due to read/write dependencies among transactions");
          err.code = "40001";
          throw err;
        },
      };
      let caught: unknown = null;
      try {
        await runSerializableUserWriteTransaction(alwaysContendedDb, async () => "unreachable");
      } catch (e) {
        caught = e;
      }
      expect(attempts).toBe(8);
      expect(caught).toBeInstanceOf(EmailIdentityError);
      expect((caught as EmailIdentityError).httpStatus).toBe(409);
      expect((caught as EmailIdentityError).code).toBe("EMAIL_WRITE_CONFLICT");

      // 3. Failed temporary SQLite fixture setup removes temp dir and preserves the original setup error
      const failurePrefix = `gcm-failed-fixture-cleanup-${Date.now()}`;
      let setupFailure: any = null;
      try {
        createEmptyDisposableSqliteDb(failurePrefix, {
          prismaBinaryOverride: "/nonexistent/path/to/prisma-binary-missing",
        });
      } catch (err) {
        setupFailure = err;
      }
      expect(setupFailure).toBeTruthy();
      expect(String(setupFailure?.code || setupFailure?.message || "")).toMatch(/ENOENT|nonexistent/i);
      const leakedDirs = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(`${failurePrefix}-`));
      expect(leakedDirs).toEqual([]);
    });
  });

  describe("SQLite Identity Policy, Duplicate Ambiguity & User Write Enforcement", () => {
    let sqliteFixture: ReturnType<typeof createEmptyDisposableSqliteDb> | null = null;
    let db: PrismaClient | null = null;
    let worker: SpawnedWorker | null = null;

    beforeEach(() => {
      sqliteFixture = null;
      db = null;
      worker = null;
      sqliteFixture = createEmptyDisposableSqliteDb("gcm-email-identity-sqlite");
      db = new PrismaClient({ datasources: { db: { url: sqliteFixture.dbUrl } } });
    });

    afterEach(async () => {
      if (worker) {
        await worker.stop();
        worker = null;
      }
      if (db) {
        await db.$disconnect();
        db = null;
      }
      if (sqliteFixture) {
        sqliteFixture.cleanup();
        sqliteFixture = null;
      }
    });

    it("covers scenarios 1–8 on disposable SQLite (mixed-case login, casing/whitespace, bad pw, inactive, malformed, duplicates, operator resolution, and concurrent user writes)", async () => {
      const activeFixture = sqliteFixture!;
      const activeDb = db!;
      worker = await spawnLoginWorker(
        {
          NODE_ENV: "test",
          DATABASE_URL: activeFixture.dbUrl,
          JWT_SECRET: STRONG_JWT,
          CRON_SECRET: STRONG_CRON,
        },
        "email-identity-sqlite"
      );

      await runCoreIdentitySuite(worker.baseUrl, {
        getLogs: worker.getLogs,
        seedUser: async (u) => {
          await activeDb.user.create({ data: u });
        },
        getAuditLogs: async (action) => {
          return await activeDb.auditLog.findMany({
            where: { action },
            select: { action: true, entityId: true, details: true },
          });
        },
        countUsersByNormalizedEmail: async (normEmail) => {
          const rows = await activeDb.user.findMany({ select: { email: true } });
          return rows.filter((r) => normalizeEmail(r.email) === normalizeEmail(normEmail)).length;
        },
      });
    }, 60000);
  });

  describe("Disposable PostgreSQL (Simulated PGlite 18.6 TCP) Equivalence", () => {
    it("covers scenarios 1–11 identically on disposable PostgreSQL (PGlite 18.6 TCP)", async () => {
      const pgServer = await createDisposablePostgresServer();
      let worker: SpawnedWorker | null = null;

      try {
        await runPrismaMigrateDeploy(pgServer.databaseUrl);
        worker = await spawnLoginWorker(
          {
            NODE_ENV: "production",
            DATABASE_URL: pgServer.databaseUrl,
            MFA_ENCRYPTION_KEY: (await import("node:crypto")).randomBytes(32).toString("hex"),
            JWT_SECRET: STRONG_JWT,
            CRON_SECRET: STRONG_CRON,
          },
          "email-identity-pg"
        );

        await runCoreIdentitySuite(worker.baseUrl, {
          getLogs: worker.getLogs,
          seedUser: async (u) => {
            await pgServer.pg.query(
              `INSERT INTO "User" ("id", "email", "name", "role", "passwordHash", "isActive")
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [u.id, u.email, u.name, u.role, u.passwordHash, u.isActive]
            );
          },
          getAuditLogs: async (action) => {
            const res = await pgServer.pg.query<{ action: string; entityId: string; details: string }>(
              `SELECT "action", "entityId", "details" FROM "AuditLog" WHERE "action" = $1`,
              [action]
            );
            return res.rows;
          },
          countUsersByNormalizedEmail: async (normEmail) => {
            const res = await pgServer.pg.query<{ email: string }>(`SELECT "email" FROM "User"`);
            return res.rows.filter((r) => normalizeEmail(r.email) === normalizeEmail(normEmail)).length;
          },
        });
      } finally {
        if (worker) await worker.stop();
        await pgServer.close();
      }
    }, 75000);
  });

  describe("Headless Chromium Browser Login Compatibility & Stale-Token Recovery (EN/AR)", () => {
    it("verifies mixed-case account browser login, expired & malformed gcm_token recovery, public request reachability, session replacement, and clear EN/AR error messages", async () => {
      const distIndexPath = path.join(process.cwd(), "dist", "public", "index.html");
      if (!fs.existsSync(distIndexPath)) {
        childProcess.execFileSync("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
      }

      let sqliteFixture: ReturnType<typeof createEmptyDisposableSqliteDb> | null = null;
      let db: PrismaClient | null = null;
      let worker: SpawnedWorker | null = null;
      let browser: any = null;

      try {
        sqliteFixture = createEmptyDisposableSqliteDb("gcm-browser-login-compat");
        db = new PrismaClient({ datasources: { db: { url: sqliteFixture.dbUrl } } });
        const passwordHash = await bcrypt.hash(TEST_PW, 10);

        await db.user.create({
          data: {
            id: "usr-browser-legacy-001",
            email: "Legacy.Admin@Acme.test",
            name: "Eng. Legacy Director",
            role: "System Admin",
            passwordHash,
            isActive: true,
          },
        });
        await db.user.create({
          data: {
            id: "usr-browser-dup-a",
            email: "Ambiguous.User@Acme.test",
            name: "Ambiguous A",
            role: "Viewer",
            passwordHash,
            isActive: true,
          },
        });
        await db.user.create({
          data: {
            id: "usr-browser-dup-b",
            email: "ambiguous.user@acme.test",
            name: "Ambiguous B",
            role: "Finance Manager",
            passwordHash,
            isActive: true,
          },
        });
        await db.user.create({
          data: {
            id: "usr-browser-unicode-002",
            email: "Üser@Acme.test",
            name: "Eng. Unicode Finance",
            role: "Finance Manager",
            passwordHash,
            isActive: true,
          },
        });

        worker = await spawnLoginWorker(
          {
            NODE_ENV: "test",
            DATABASE_URL: sqliteFixture.dbUrl,
            JWT_SECRET: STRONG_JWT,
            CRON_SECRET: STRONG_CRON,
            SERVE_DIST: "true",
          },
          "browser-login-compat"
        );

        const puppeteer = await import("puppeteer");
        browser = await puppeteer.default.launch({
          headless: true,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        });

        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        page.setDefaultNavigationTimeout(15000);
        await page.setViewport({ width: 1280, height: 900 });
        const pageErrors: string[] = [];
        page.on("pageerror", (err: any) => pageErrors.push(err?.message || String(err)));

        const seenAuthResponses: Array<{ url: string; status: number }> = [];
        page.on("response", (res: any) => {
          const url = res.url();
          if (url.includes("/api/auth/setup-status") || url.includes("/api/auth/login")) {
            seenAuthResponses.push({ url, status: res.status() });
          }
        });

        const setInput = async (selector: string, val: string) => {
          await page.waitForSelector(selector, { timeout: 10000 });
          await page.evaluate(
            (sel: string, value: string) => {
              const el = document.querySelector(sel) as HTMLInputElement | null;
              if (!el) throw new Error(`Missing input ${sel}`);
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, value);
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            },
            selector,
            val
          );
        };

        // 1. Open app and plant an EXPIRED gcm_token + stale role in localStorage
        const expiredJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6InN0YWxlLXVzZXIiLCJleHAiOjF9.invalid";
        await page.goto(worker.baseUrl, { waitUntil: "networkidle0" });
        await page.evaluate((tok: string) => {
          localStorage.setItem("gcm_token", tok);
          localStorage.setItem("gcm_user", JSON.stringify({ id: "stale-user", role: "Viewer" }));
          localStorage.setItem("gcm_user_role", "Viewer");
          localStorage.setItem("activeRole", "Viewer");
        }, expiredJwt);

        seenAuthResponses.length = 0;
        await page.reload({ waitUntil: "networkidle0" });
        await page.waitForSelector('[data-testid="standard-login-form"]', { timeout: 10000 });

        // Verify /api/auth/setup-status genuinely reached the server despite stale token
        expect(seenAuthResponses.some((r) => r.url.includes("/api/auth/setup-status") && r.status === 200)).toBe(true);

        // 2. Test English invalid-credential / ambiguous duplicate error message
        await setInput('input[type="email"]', "Ambiguous.User@Acme.test");
        await setInput('input[type="password"]', TEST_PW);
        await page.click('button[type="submit"]');
        await page.waitForSelector('[data-testid="login-error-alert"]', { timeout: 10000 });
        const enErr = await page.$eval('[data-testid="login-error-alert"]', (el: Element) => el.textContent?.trim() || "");
        expect(enErr).toBe("Invalid credentials");

        // 3. Switch to Arabic RTL and verify localized Arabic invalid-credentials error message
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="rtl"]') !== null, { timeout: 5000 });
        await setInput('input[type="email"]', "Legacy.Admin@Acme.test");
        await setInput('input[type="password"]', "WrongPass#999!");
        await page.click('button[type="submit"]');
        await page.waitForSelector('[data-testid="login-error-alert"]', { timeout: 10000 });
        const arErr = await page.$eval('[data-testid="login-error-alert"]', (el: Element) => el.textContent?.trim() || "");
        expect(arErr).toContain("بيانات الدخول غير صحيحة");

        // Switch back to English and plant a MALFORMED gcm_token in localStorage right before valid login
        await page.click('[data-testid="login-language-toggle"]');
        await page.waitForFunction(() => document.querySelector('[dir="ltr"]') !== null, { timeout: 5000 });
        await page.evaluate(() => {
          localStorage.setItem("gcm_token", "malformed-not-a-jwt-token");
          localStorage.setItem("gcm_user_role", "Viewer");
        });

        seenAuthResponses.length = 0;
        // Login to existing mixed-case account using mixed-case input with surrounding whitespace
        await setInput('input[type="email"]', "  Legacy.Admin@Acme.test  ");
        await setInput('input[type="password"]', TEST_PW);
        await page.click('button[type="submit"]');

        // Verify /api/auth/login reached server with 200, cleared stale token, and stored new session
        await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
        expect(seenAuthResponses.some((r) => r.url.includes("/api/auth/login") && r.status === 200)).toBe(true);

        const roleBadge = await page.$eval('[data-testid="authenticated-role-badge"]', (el: Element) => el.textContent?.trim());
        expect(roleBadge).toBe("System Admin");

        const storedSession = await page.evaluate(() => ({
          token: localStorage.getItem("gcm_token"),
          user: JSON.parse(localStorage.getItem("gcm_user") || "null"),
          role: localStorage.getItem("gcm_user_role"),
        }));
          expect([storedSession.token, storedSession.user, storedSession.role]).toEqual([null,null,null]);
          const storedSessionCookie = (await page.cookies()).find((c:any)=>c.name==="gcm_session");
          expect(storedSessionCookie?.httpOnly).toBe(true);
          const storedSessionIdentity = await page.evaluate(async()=> (await (await fetch("/api/auth/me")).json()).user);
          expect(storedSessionIdentity?.id).toBe("usr-browser-legacy-001");
        expect(storedSessionIdentity?.email).toBe("Legacy.Admin@Acme.test");
        expect(storedSessionIdentity.role).toBe("System Admin");

        expect(storedSessionCookie?.value).not.toBe(expiredJwt);
        expect(storedSessionCookie?.value).not.toBe("malformed-not-a-jwt-token");
        await page.deleteCookie({name:"gcm_session"});
        // 4. Clear session and sign into the accepted non-ASCII account (Üser@Acme.test) through the normal login form
        await page.evaluate(() => {
          localStorage.clear();
        });
        await page.reload({ waitUntil: "networkidle0" });
        await page.waitForSelector('[data-testid="standard-login-form"]', { timeout: 10000 });

        // Verify client-side validation catches genuinely malformed email without relying on ASCII-only native constraint
        await setInput('input[type="email"]', "not-a-valid-email");
        await setInput('input[type="password"]', TEST_PW);
        await page.click('button[type="submit"]');
        await page.waitForSelector('[data-testid="login-error-alert"]', { timeout: 5000 });

        // Now submit the accepted non-ASCII email Üser@Acme.test through the normal form button
        seenAuthResponses.length = 0;
        await setInput('input[type="email"]', "  Üser@Acme.test  ");
        await setInput('input[type="password"]', TEST_PW);
        await page.click('button[type="submit"]');

        await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
        expect(seenAuthResponses.some((r) => r.url.includes("/api/auth/login") && r.status === 200)).toBe(true);

        const uniRoleBadge = await page.$eval('[data-testid="authenticated-role-badge"]', (el: Element) => el.textContent?.trim());
        expect(uniRoleBadge).toBe("Finance Manager");

        const uniStoredSession = await page.evaluate(() => ({
          token: localStorage.getItem("gcm_token"),
          user: JSON.parse(localStorage.getItem("gcm_user") || "null"),
          role: localStorage.getItem("gcm_user_role"),
        }));
          expect([uniStoredSession.token, uniStoredSession.user, uniStoredSession.role]).toEqual([null,null,null]);
          const uniStoredSessionCookie = (await page.cookies()).find((c:any)=>c.name==="gcm_session");
          expect(uniStoredSessionCookie?.httpOnly).toBe(true);
          const uniStoredSessionIdentity = await page.evaluate(async()=> (await (await fetch("/api/auth/me")).json()).user);
          expect(uniStoredSessionIdentity?.id).toBe("usr-browser-unicode-002");
        expect(uniStoredSessionIdentity?.email).toBe("Üser@Acme.test");
        expect(uniStoredSessionIdentity.role).toBe("Finance Manager");

        expect(pageErrors).toEqual([]);
      } finally {
        if (browser) await browser.close();
        if (worker) await worker.stop();
        if (db) await db.$disconnect();
        if (sqliteFixture) sqliteFixture.cleanup();
      }
    }, 60000);

    it("enforces strict session-ownership rules in authSessionOwnership helpers and Axios interceptors", async () => {
      // Create valid unexpired JWT-shaped tokens for interceptor tests
      const makeJwt = (sub: string, expOffsetSec = 3600) => {
        const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64");
        const payload = Buffer.from(
          JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + expOffsetSec })
        ).toString("base64");
        return `${header}.${payload}.sig_${sub}`;
      };
      const tokenA = makeJwt("userA");
      const tokenB = makeJwt("userB");

      // 1. Logout event ownership filter
      expect(shouldHandleAuthLogoutEvent({ source: "explicit" }, tokenB, tokenB)).toBe(true);
      expect(shouldHandleAuthLogoutEvent({ source: "response", token: tokenB }, tokenB, tokenB)).toBe(true);
      expect(shouldHandleAuthLogoutEvent({ source: "response", token: tokenA }, tokenB, tokenB)).toBe(false);
      expect(shouldHandleAuthLogoutEvent({ source: "response", token: null }, tokenB, tokenB)).toBe(false);
      expect(shouldHandleAuthLogoutEvent({ token: null }, tokenB, tokenB)).toBe(false);
      expect(shouldHandleAuthLogoutEvent({ token: "" }, tokenB, tokenB)).toBe(false);
      expect(shouldHandleAuthLogoutEvent(undefined, tokenB, tokenB)).toBe(false);
      expect(shouldHandleAuthLogoutEvent({ source: "response", token: tokenB }, tokenB, tokenA)).toBe(false);

      // 2. Axios interceptor behavior with synthetic storage/window/adapter
      const store = new Map<string, string>();
      const dispatched: Array<{ type: string; detail: any }> = [];
      const prevWindow = (globalThis as any).window;
      const prevLocalStorage = (globalThis as any).localStorage;
      const prevCustomEvent = (globalThis as any).CustomEvent;

      class MockCustomEvent {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }

      (globalThis as any).CustomEvent = MockCustomEvent;
      (globalThis as any).localStorage = {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      (globalThis as any).window = {
        location: new URL("https://app.example.test/"),
        dispatchEvent: (evt: any) => {
          dispatched.push({ type: evt.type, detail: evt.detail });
          return true;
        },
      };

      const instance = axios.create();
      const { eject } = installAuthAxiosInterceptors(instance);

      try {
        const {bindUser,sessionEpoch}=await import("../src/lib/authUtils");
        // Case A: Tokenless protected request returning 401 after a newer login MUST NOT dispatch logout
        store.clear();
        bindUser(null);
        dispatched.length = 0;
        let releaseTokenless!: () => void;
        const tokenlessGate = new Promise<void>((resolve) => {
          releaseTokenless = resolve;
        });
        const tokenlessPromise = instance
          .get("/api/clients", {
            adapter: async (cfg) => {
              expect((cfg as any).__authToken).toBeUndefined();
              await tokenlessGate;
              throw { config: cfg, response: { status: 401, data: { error: "Unauthorized" } } };
            },
          })
          .catch((e) => e);

        // Newer session logs in while tokenless request is still pending
        bindUser({id:"userB",role:"Viewer"});
        releaseTokenless();
        await tokenlessPromise;
        expect(dispatched).toEqual([]);

        // Case B: Old-token request returning 401 or 403 SESSION_REVOKED after another login MUST NOT dispatch logout
        bindUser({id:"userA",role:"Viewer"});
        dispatched.length = 0;
        let releaseOld401!: () => void;
        let releaseOldRevoked!: () => void;
        const gateOld401 = new Promise<void>((r) => (releaseOld401 = r));
        const gateOldRevoked = new Promise<void>((r) => (releaseOldRevoked = r));

        const old401Promise = instance
          .get("/api/notifications", {
            adapter: async (cfg) => {
              expect((cfg as any).__sessionEpoch).toBe(sessionEpoch());
              expect(cfg.headers.Authorization).toBeUndefined();
              await gateOld401;
              throw { config: cfg, response: { status: 401, data: { error: "Invalid token" } } };
            },
          })
          .catch((e) => e);

        const oldRevokedPromise = instance
          .get("/api/clients", {
            adapter: async (cfg) => {
              expect((cfg as any).__sessionEpoch).toBe(sessionEpoch());
              expect(cfg.headers.Authorization).toBeUndefined();
              await gateOldRevoked;
              throw { config: cfg, response: { status: 403, data: { code: "SESSION_REVOKED" } } };
            },
          })
          .catch((e) => e);

        // Switch active session to tokenB before responses arrive
        bindUser({id:"userB",role:"Viewer"});
        releaseOld401();
        releaseOldRevoked();
        await Promise.all([old401Promise, oldRevokedPromise]);
        expect(dispatched).toEqual([]);

        // Case C: Public login failure returning 401 while tokenB is active MUST NOT attach bearer or dispatch logout
        bindUser({id:"userB",role:"Viewer"});
        dispatched.length = 0;
        await instance
          .post(
            "/api/auth/login",
            { email: "bad@example.com", password: "wrong" },
            {
              adapter: async (cfg) => {
                expect((cfg as any).__isPublicAuthRoute).toBe(true);
                expect((cfg as any).__authToken).toBeUndefined();
                const authHdr =
                  typeof (cfg.headers as any)?.get === "function"
                    ? (cfg.headers as any).get("Authorization")
                    : (cfg.headers as any)?.Authorization;
                expect(authHdr).toBeUndefined();
                throw { config: cfg, response: { status: 401, data: { error: "Invalid credentials" } } };
              },
            }
          )
          .catch((e) => e);
        expect(dispatched).toEqual([]);

        // Case D: Genuine current-token 401 and 403 SESSION_REVOKED DO dispatch session-owned logout
        bindUser({id:"userB",role:"Viewer"});
        dispatched.length = 0;
        await instance
          .get("/api/clients", {
            adapter: async (cfg) => {
              expect((cfg as any).__sessionEpoch).toBe(sessionEpoch());
              expect(cfg.headers.Authorization).toBeUndefined();
              throw { config: cfg, response: { status: 401, data: { error: "Expired" } } };
            },
          })
          .catch((e) => e);
        expect(dispatched).toEqual([{ type: "gcm:auth_logout", detail: { source: "response", token: String(sessionEpoch()) } }]);

        dispatched.length = 0;
        await instance
          .get("/api/clients", {
            adapter: async (cfg) => {
              throw { config: cfg, response: { status: 403, data: { code: "SESSION_REVOKED" } } };
            },
          })
          .catch((e) => e);
        expect(dispatched).toEqual([{ type: "gcm:auth_logout", detail: { source: "response", token: String(sessionEpoch()) } }]);
      } finally {
        eject();
        (globalThis as any).window = prevWindow;
        (globalThis as any).localStorage = prevLocalStorage;
        (globalThis as any).CustomEvent = prevCustomEvent;
      }
    });

    it("protects newer authenticated sessions across all five controlled browser regression scenarios", async () => {
      const distIndexPath = path.join(process.cwd(), "dist", "public", "index.html");
      if (!fs.existsSync(distIndexPath)) {
        childProcess.execFileSync("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
      }

      let sqliteFixture: ReturnType<typeof createEmptyDisposableSqliteDb> | null = null;
      let db: PrismaClient | null = null;
      let worker: SpawnedWorker | null = null;
      let browser: any = null;

      try {
        sqliteFixture = createEmptyDisposableSqliteDb("gcm-browser-auth-ownership");
        db = new PrismaClient({ datasources: { db: { url: sqliteFixture.dbUrl } } });
        const passwordHash = await bcrypt.hash(TEST_PW, 10);

        await db.user.create({
          data: {
            id: "usr-own-admin-001",
            email: "Legacy.Admin@Acme.test",
            name: "Old Session Admin",
            role: "System Admin",
            passwordHash,
            isActive: true,
          },
        });
        await db.user.create({
          data: {
            id: "usr-own-finance-002",
            email: "Üser@Acme.test",
            name: "New Session Finance",
            role: "Finance Manager",
            passwordHash,
            isActive: true,
          },
        });

        worker = await spawnLoginWorker(
          {
            NODE_ENV: "test",
            DATABASE_URL: sqliteFixture.dbUrl,
            JWT_SECRET: STRONG_JWT,
            CRON_SECRET: STRONG_CRON,
            SERVE_DIST: "true",
          },
          "browser-auth-ownership"
        );

        // Obtain genuine JWTs for Session A (Admin) and Session B (Finance Manager)
        const loginA = await fetch(`${worker.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: TEST_PW }),
        });
        expect(loginA.status).toBe(200);
        let sessionA = await loginA.json();

        const loginB = await fetch(`${worker.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "Üser@Acme.test", password: TEST_PW }),
        });
        expect(loginB.status).toBe(200);
        const sessionB = await loginB.json();

        const puppeteer = await import("puppeteer");
        browser = await puppeteer.default.launch({
          headless: true,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        });

        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        page.setDefaultNavigationTimeout(15000);
        await page.setViewport({ width: 1280, height: 900 });
        const pageErrors: string[] = [];
        page.on("pageerror", (err: any) => pageErrors.push(err?.message || String(err)));

        const setInput = async (targetPage: any, selector: string, val: string) => {
          await targetPage.waitForSelector(selector, { timeout: 10000 });
          await targetPage.evaluate(
            (sel: string, value: string) => {
              const el = document.querySelector(sel) as HTMLInputElement | null;
              if (!el) throw new Error(`Missing input ${sel}`);
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, value);
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            },
            selector,
            val
          );
        };

        const signOutViaUi = async (targetPage: any) => {
          const logoutBtn = await targetPage.$('button[title="Sign Out of GCM Smart ERP"]');
          expect(logoutBtn).toBeTruthy();
          const requests:string[]=[];
          const observe=(r:any)=>{if(new URL(r.url()).pathname==="/api/auth/logout") requests.push(r.method());};
          targetPage.on("request",observe);
          try {
            await logoutBtn.click();
            await targetPage.waitForSelector('[data-testid="standard-login-form"]', { timeout: 10000 });
            expect(requests).toEqual(["POST"]);
            expect((await targetPage.cookies()).some((c:any)=>c.name==="gcm_session")).toBe(false);
          } finally {targetPage.off("request",observe);}
        };

        const signInAsSessionB = async (targetPage: any): Promise<string> => {
          await targetPage.waitForSelector('[data-testid="standard-login-form"]', { timeout: 10000 });
          await setInput(targetPage, 'input[type="email"]', "Üser@Acme.test");
          await setInput(targetPage, 'input[type="password"]', TEST_PW);
          await targetPage.click('button[type="submit"]');
          await targetPage.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
          const badge = await targetPage.$eval(
            '[data-testid="authenticated-role-badge"]',
            (el: Element) => el.textContent?.trim()
          );
          expect(badge).toBe("Finance Manager");
          const currentTok = (await targetPage.cookies()).find((c:any)=>c.name==="gcm_session")?.value;
          expect(currentTok).toBeTruthy();
          expect(currentTok).not.toBe(sessionA.token);
          return currentTok;
        };

        const assertSessionBIntact = async (targetPage: any, expectedToken: string) => {
          const state = await targetPage.evaluate(() => ({
            roleBadge: document.querySelector('[data-testid="authenticated-role-badge"]')?.textContent?.trim() || null,
            hasLoginForm: Boolean(document.querySelector('[data-testid="standard-login-form"]')),
            user: JSON.parse(localStorage.getItem("gcm_user") || "null"),
            role: localStorage.getItem("gcm_user_role"),
            activeRole: localStorage.getItem("activeRole"),
            token: localStorage.getItem("gcm_token"),
            bodyText: document.body.innerText || "",
          }));
          expect(state.hasLoginForm).toBe(false);
          expect(state.roleBadge).toBe("Finance Manager");
          expect([state.token, state.user, state.role]).toEqual([null,null,null]);
          const stateCookie = (await targetPage.cookies()).find((c:any)=>c.name==="gcm_session");
          expect(stateCookie?.httpOnly).toBe(true);
          const stateIdentity = await targetPage.evaluate(async()=> (await (await fetch("/api/auth/me")).json()).user);
          expect(stateIdentity?.id).toBe("usr-own-finance-002");
          expect(stateIdentity?.email).toBe("Üser@Acme.test");
          expect(stateIdentity.role).toBe("Finance Manager");
          expect(state.activeRole).toBeNull();
          expect(stateCookie?.value).toBe(expectedToken);
          expect(state.bodyText).toContain("New Session Finance");
        };

        // Controlled Puppeteer response gates for main workspace tab
        await page.setRequestInterception(true);
        let heldOldMeReq: any = null;
        let heldOldNotifReq: any = null;
        let heldOldSummaryReq: any = null;
        let heldTokenlessClientsReq: any = null;
        let holdConfig: {
          holdOldMe: boolean;
          holdOldProtected: boolean;
          holdTokenlessClients: boolean;
          failCurrentClients401ForToken: string | null;
        } = {
          holdOldMe: false,
          holdOldProtected: false,
          holdTokenlessClients: false,
          failCurrentClients401ForToken: null,
        };

        let meRequests = 0;
        page.on("request", (req: any) => {
          const url = req.url();
          const authHeader = req.headers()["authorization"] || "";

          if (
            holdConfig.holdOldMe &&
            url.includes("/api/auth/me") && ++meRequests === 1 && !authHeader &&
            !heldOldMeReq
          ) {
            heldOldMeReq = req;
            return;
          }

          if (
            holdConfig.holdOldProtected &&
            url.includes("/api/notifications") &&
            !authHeader &&
            !heldOldNotifReq
          ) {
            heldOldNotifReq = req;
            return;
          }

          if (
            holdConfig.holdOldProtected &&
            url.includes("/api/dashboard/summary") &&
            !authHeader &&
            !heldOldSummaryReq
          ) {
            heldOldSummaryReq = req;
            return;
          }

          if (
            holdConfig.holdTokenlessClients &&
            url.includes("/api/clients") &&
            !authHeader &&
            !heldTokenlessClientsReq
          ) {
            heldTokenlessClientsReq = req;
            return;
          }

          if (
            holdConfig.failCurrentClients401ForToken &&
            url.includes("/api/clients") &&
            !authHeader
          ) {
            req.respond({
              status: 401,
              contentType: "application/json",
              body: JSON.stringify({ error: "Invalid or expired token", code: "TOKEN_EXPIRED" }),
            });
            return;
          }

          // Fulfill unmounted dashboard/workspace auxiliary endpoints cleanly with 200
          if (url.includes("/api/notifications")) {
            req.respond({ status: 200, contentType: "application/json", body: "[]" });
            return;
          }
          if (url.includes("/api/dashboard/summary")) {
            req.respond({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                kpis: { totalRevenue: 0, netProfit: 0, activeProjects: 0, activeClients: 0 },
              }),
            });
            return;
          }
          if (url.includes("/api/dashboard/charts")) {
            req.respond({ status: 200, contentType: "application/json", body: "{}" });
            return;
          }
          if (url.includes("/api/clients")) {
            req.respond({ status: 200, contentType: "application/json", body: "[]" });
            return;
          }

          req.continue();
        });

        const seedSessionAAndReload = async () => {
          const freshLoginA = await fetch(`${worker!.baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: TEST_PW }),
          });
          expect(freshLoginA.status).toBe(200);
          sessionA = await freshLoginA.json();
          await page.setCookie({url:worker!.baseUrl,name:"gcm_session",value:sessionA.token,httpOnly:true},
            {url:worker!.baseUrl,name:"gcm_csrf",value:"ownership-test"});
          await page.goto(worker!.baseUrl, { waitUntil:"domcontentloaded" });
          await page.waitForSelector('[data-testid="authenticated-role-badge"]', { timeout: 15000 });
        };

        // ------------------------------------------------------------------
        // REGRESSION 1: Delayed tokenless protected request returning 401
        //               after a new login MUST NOT log out the newer session
        // ------------------------------------------------------------------
        holdConfig = {
          holdOldMe: false,
          holdOldProtected: false,
          holdTokenlessClients: true,
          failCurrentClients401ForToken: null,
        };
        heldTokenlessClientsReq = null;
        await seedSessionAAndReload();

        await page.deleteCookie({name:"gcm_session"});
        await page.waitForSelector('a[href^="/clients"]', { timeout: 10000 });
        await page.click('a[href^="/clients"]');
        for (let i = 0; i < 60 && !heldTokenlessClientsReq; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(heldTokenlessClientsReq).toBeTruthy();
        expect(heldTokenlessClientsReq.headers()["authorization"]).toBeUndefined();

        await page.setCookie({url:worker!.baseUrl,name:"gcm_session",value:sessionA.token,httpOnly:true});
        // Sign out and sign in as Session B while tokenless request is still pending
        await signOutViaUi(page);
        const sessionBToken1 = await signInAsSessionB(page);

        // Release held tokenless request with 401 AND dispatch legacy token:null logout events
        await heldTokenlessClientsReq.respond({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Authorization token required" }),
        });
        await page.evaluate(() => {
          window.dispatchEvent(new CustomEvent("gcm:auth_logout", { detail: { token: null } }));
          window.dispatchEvent(
            new CustomEvent("gcm:auth_logout", { detail: { source: "response", token: null } })
          );
          window.dispatchEvent(new CustomEvent("gcm:auth_logout"));
        });
        await new Promise((r) => setTimeout(r, 400));
        await assertSessionBIntact(page, sessionBToken1);

        // ------------------------------------------------------------------
        // REGRESSION 2: Old-token protected requests returning 401 and
        //               403 SESSION_REVOKED after another login MUST NOT log out Session B
        // ------------------------------------------------------------------
        holdConfig = {
          holdOldMe: false,
          holdOldProtected: true,
          holdTokenlessClients: false,
          failCurrentClients401ForToken: null,
        };
        heldOldNotifReq = null;
        heldOldSummaryReq = null;
        await seedSessionAAndReload();
        for (let i = 0; i < 60 && (!heldOldNotifReq || !heldOldSummaryReq); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(heldOldNotifReq).toBeTruthy();
        expect(heldOldSummaryReq).toBeTruthy();
        await signOutViaUi(page);
        const sessionBToken2 = await signInAsSessionB(page);

        // Release Session A's pending /api/notifications with 401 and /api/dashboard/summary with 403 SESSION_REVOKED
        await heldOldNotifReq.respond({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Invalid or expired token" }),
        });
        await heldOldSummaryReq.respond({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: "Session revoked", code: "SESSION_REVOKED" }),
        });
        await page.evaluate((oldTok: string) => {
          window.dispatchEvent(
            new CustomEvent("gcm:auth_logout", { detail: { source: "response", token: oldTok } })
          );
        }, sessionA.token);
        await new Promise((r) => setTimeout(r, 400));
        await assertSessionBIntact(page, sessionBToken2);

        // ------------------------------------------------------------------
        // REGRESSION 3: Delayed old /api/auth/me 200 success MUST NOT overwrite Session B
        // ------------------------------------------------------------------
        holdConfig = {
          holdOldMe: true,
          holdOldProtected: false,
          holdTokenlessClients: false,
          failCurrentClients401ForToken: null,
        };
        heldOldMeReq = null;
        meRequests = 0;
        const freshLoginA3 = await fetch(`${worker!.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "Legacy.Admin@Acme.test", password: TEST_PW }),
        });
        expect(freshLoginA3.status).toBe(200);
        sessionA = await freshLoginA3.json();
        await page.setCookie(
          { url: worker!.baseUrl, name: "gcm_session", value: sessionA.token, httpOnly: true },
          { url: worker!.baseUrl, name: "gcm_csrf", value: "ownership-test" }
        );
        await page.goto(worker!.baseUrl, { waitUntil: "domcontentloaded" });
        for (let i = 0; i < 60 && !heldOldMeReq; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(heldOldMeReq).toBeTruthy();
        holdConfig.holdOldMe = false;
        await page.deleteCookie({ name: "gcm_session" }, { name: "gcm_csrf" });
        await page.goto(worker!.baseUrl, { waitUntil: "domcontentloaded" });
        const sessionBToken3 = await signInAsSessionB(page);
        try {
          await heldOldMeReq.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ user: sessionA.user }),
          });
        } catch {
          // Request may already be canceled by AbortController on unmount/logout
        }
        await new Promise((r) => setTimeout(r, 400));
        await assertSessionBIntact(page, sessionBToken3);

        // ------------------------------------------------------------------
        // REGRESSION 5: Public login failure (POST /api/auth/login 401) in another tab
        //               while Session B is active MUST NOT log out Session B
        // ------------------------------------------------------------------
        const loginTab = await browser.newPage();
        loginTab.setDefaultTimeout(15000);
        loginTab.setDefaultNavigationTimeout(15000);
        await loginTab.setViewport({ width: 1280, height: 900 });
        let observedPublicLoginAuthHeader: string | undefined = "UNSET";
        let observedPublicLoginStatus = 0;

        loginTab.on("request", (req: any) => {
          if (req.url().includes("/api/auth/login") && req.method() === "POST") {
            observedPublicLoginAuthHeader = req.headers()["authorization"];
          }
        });
        loginTab.on("response", (res: any) => {
          if (res.url().includes("/api/auth/login") && res.request().method() === "POST") {
            observedPublicLoginStatus = res.status();
          }
        });

        // Open loginTab on the login screen while storage is cleared, then sign in on main tab
        await page.bringToFront();
        await signOutViaUi(page);
        await page.waitForFunction(() => localStorage.getItem("gcm_token") === null, { timeout: 10000 });
        await loginTab.bringToFront();
        await loginTab.goto(worker.baseUrl, { waitUntil: "networkidle0" });
        await loginTab.waitForSelector('[data-testid="standard-login-form"]', { timeout: 20000 });

        // Now establish active Session B in main tab (writes sessionB token into shared browser cookies)
        await page.bringToFront();
        const sessionBToken5 = await signInAsSessionB(page);

        // Submit invalid credentials in loginTab while Session B is active in shared browser cookies
        await loginTab.bringToFront();
        await setInput(loginTab, 'input[type="email"]', "Üser@Acme.test");
        await setInput(loginTab, 'input[type="password"]', "Wrong#Password999!");
        await loginTab.click('button[type="submit"]');
        await loginTab.waitForFunction(
          () => (document.body.innerText || "").includes("Invalid credentials"),
          { timeout: 10000 }
        );
        expect(observedPublicLoginStatus).toBe(401);
        expect(observedPublicLoginAuthHeader).toBeUndefined();

        // Main tab Session B must remain completely intact
        await page.bringToFront();
        await new Promise((r) => setTimeout(r, 300));
        await assertSessionBIntact(page, sessionBToken5);
        await loginTab.close();

        // ------------------------------------------------------------------
        // REGRESSION 4: Genuine current-token 401 DOES log out Session B cleanly
        //               and explicit user Sign Out continues to work
        // ------------------------------------------------------------------
        holdConfig = {
          holdOldMe: false,
          holdOldProtected: false,
          holdTokenlessClients: false,
          failCurrentClients401ForToken: sessionBToken5,
        };
        await page.waitForSelector('a[href^="/clients"]', { timeout: 10000 });
        await page.click('a[href^="/clients"]');
        await page.waitForSelector('[data-testid="standard-login-form"]', { timeout: 10000 });

        const afterGenuine401 = await page.evaluate(() => ({
          hasLoginForm: Boolean(document.querySelector('[data-testid="standard-login-form"]')),
          token: localStorage.getItem("gcm_token"),
          user: localStorage.getItem("gcm_user"),
        }));
        expect(afterGenuine401.hasLoginForm).toBe(true);
        expect(afterGenuine401.token).toBeNull();
        expect(afterGenuine401.user).toBeNull();

        // Finally verify re-login + explicit Sign Out button continues to work cleanly
        holdConfig.failCurrentClients401ForToken = null;
        await signInAsSessionB(page);
        await signOutViaUi(page);
        const afterExplicitLogout = await page.evaluate(() => ({
          hasLoginForm: Boolean(document.querySelector('[data-testid="standard-login-form"]')),
          token: localStorage.getItem("gcm_token"),
          user: localStorage.getItem("gcm_user"),
        }));
        expect(afterExplicitLogout.hasLoginForm).toBe(true);
        expect(afterExplicitLogout.token).toBeNull();
        expect(afterExplicitLogout.user).toBeNull();

        expect(pageErrors).toEqual([]);
      } finally {
        if (browser) await browser.close();
        if (worker) await worker.stop();
        if (db) await db.$disconnect();
        if (sqliteFixture) sqliteFixture.cleanup();
      }
    }, 60000);
  });
});
