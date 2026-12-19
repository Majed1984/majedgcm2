/**
 * Production Admin Initialization Script
 *
 * Safely provisions the initial system administrator or executive owner
 * for a clean production deployment without seeding any dummy, demo, or test records.
 *
 * Password Complexity Requirements:
 * - Minimum 12 characters
 * - At least one uppercase letter (A-Z)
 * - At least one lowercase letter (a-z)
 * - At least one numerical digit (0-9)
 * - At least one special symbol (!@#$%^&*...)
 * - Salt rounds: 12 (bcryptjs)
 *
 * Environment Variables (Optional, will prompt or use arguments if omitted):
 * - INITIAL_ADMIN_EMAIL
 * - INITIAL_ADMIN_PASSWORD
 * - INITIAL_ADMIN_NAME
 * - INITIAL_ADMIN_ROLE ("MD / Executive Director" | "System Admin")
 *
 * Usage:
 *   npm run init-admin
 *   npx tsx scripts/init-production-admin.ts --email admin@company.sa --name "Executive Director" --role "MD / Executive Director"
 */

import 'dotenv/config';
import crypto from 'crypto';
import readline from 'readline';
import bcrypt from 'bcryptjs';
import { prisma } from '../server/db';
import {
  INITIAL_ADMIN_CLAIM_KEY,
  validatePasswordComplexity,
  validateAdminEmail,
  validateAdminName,
} from '../server/lib/admin-provisioning';
import {
  EmailIdentityError,
  findUsersByNormalizedEmail,
  runSerializableUserWriteTransaction,
} from '../server/lib/email-identity';

export { validatePasswordComplexity };

async function promptUser(question: string, _hidden: boolean = false): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function parseCliArgs(): Record<string, string> {
  const args = process.argv.slice(2);
  const parsed: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.replace(/^--/, '');
      const nextVal = args[i + 1];
      if (nextVal && !nextVal.startsWith('--')) {
        parsed[key] = nextVal;
        i++;
      } else {
        parsed[key] = 'true';
      }
    }
  }
  return parsed;
}

export async function initProductionAdmin(): Promise<boolean> {
  console.log("================================================================================");
  console.log("🛡️  GCM SMART ERP3 — PRODUCTION ADMINISTRATIVE INITIALIZATION");
  console.log("================================================================================");
  console.log("Configuring initial system owner without dummy demo datasets...\n");

  const cliArgs = parseCliArgs();

  // 1. Resolve Admin Email
  let email = cliArgs.email || process.env.INITIAL_ADMIN_EMAIL || "";
  if (!email && process.stdin.isTTY) {
    email = await promptUser("Enter Initial Production Admin Email (e.g. director@company.sa): ");
  }
  if (!email) {
    email = "executive.director@gcm.com.sa";
    console.log(`ℹ️  No email provided. Defaulting to production alias: ${email}`);
  }

  const emailCheck = validateAdminEmail(email);
  if (!emailCheck.valid) {
    console.error(`❌ ${emailCheck.error}`);
    return false;
  }
  email = emailCheck.email;

  // 2. Resolve Admin Full Name
  let name = cliArgs.name || process.env.INITIAL_ADMIN_NAME || "";
  if (!name && process.stdin.isTTY) {
    name = await promptUser("Enter Full Name (e.g. Eng. Tariq Al-Mansoor): ");
  }
  if (!name) {
    name = "Tariq Al-Mansoor (Executive Director)";
  }
  const nameCheck = validateAdminName(name);
  if (!nameCheck.valid) {
    console.error(`❌ ${nameCheck.error}`);
    return false;
  }
  name = nameCheck.name;

  // 3. Resolve Admin Role
  let role = cliArgs.role || process.env.INITIAL_ADMIN_ROLE || "MD / Executive Director";
  const validRoles = ["MD / Executive Director", "System Admin", "Admin"];
  if (!validRoles.includes(role)) {
    console.error(`❌ Invalid initial role: '${role}'. Allowed roles: ${validRoles.join(", ")}`);
    return false;
  }

  // 4. Resolve & Validate Password
  let password = cliArgs.password || process.env.INITIAL_ADMIN_PASSWORD || "";
  if (!password && process.stdin.isTTY) {
    password = await promptUser("Enter Strong Admin Password (min 12 chars, upper, lower, num, symbol): ", true);
  }
  if (!password) {
    // Generate a secure compliant random password if running non-interactively without env
    const randomHex = crypto.randomBytes(8).toString('hex');
    password = `Gcm#${randomHex}2026!`;
    console.log(`🔐 Generated strong random administrative password.`);
  }

  const validation = validatePasswordComplexity(password);
  if (!validation.valid) {
    console.error("\n❌ PASSWORD COMPLEXITY VALIDATION FAILED:");
    validation.errors.forEach(err => console.error(`   • ${err}`));
    return false;
  }

  console.log(`\nHashing password using bcryptjs with 12 salt rounds...`);
  const passwordHash = await bcrypt.hash(password, 12);

  // 5. Atomic Database Provisioning (User + Singleton Claim + AuditLog)
  console.log(`Writing administrative user record and singleton setup claim atomically...`);
  const auditCode = `AUD-INIT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const claimedAt = new Date().toISOString();

  let txResult: { userRecord: any; wasUpdate: boolean; previousEmail: string | null };
  try {
    txResult = await runSerializableUserWriteTransaction(prisma, async (tx) => {
      const matches = await findUsersByNormalizedEmail(tx, email);
      if (matches.length > 1) {
        const conflictSummary = matches.map((u) => `${u.id} (${u.email})`).join(", ");
        throw new EmailIdentityError(
          409,
          "EMAIL_IDENTITY_CONFLICT",
          `Ambiguous case-variant user accounts already exist for '${email}': ${conflictSummary}. Run 'npm run check-email-conflicts' and deliberately resolve the duplicate before provisioning.`
        );
      }

      const existingUser = matches.length === 1 ? matches[0] : null;
      let record;
      if (existingUser) {
        record = await tx.user.update({
          where: { id: existingUser.id },
          data: {
            email,
            name,
            role,
            passwordHash,
            isActive: true
          }
        });
      } else {
        record = await tx.user.create({
          data: {
            email,
            name,
            role,
            passwordHash,
            isActive: true
          }
        });
      }

      // Record durable singleton claim so browser-based bootstrap remains permanently closed
      await tx.systemSetting.upsert({
        where: { key: INITIAL_ADMIN_CLAIM_KEY },
        update: {},
        create: {
          key: INITIAL_ADMIN_CLAIM_KEY,
          value: JSON.stringify({
            claimedAt,
            userId: record.id,
            role: record.role,
            method: "CLI_INIT",
          }),
          updatedBy: record.email,
        }
      });

      await tx.auditLog.create({
        data: { actorId: record.id,
          code: auditCode,
          action: "INIT_PRODUCTION_ADMIN",
          entity: "User",
          entityId: record.id,
          details: `Initialized production system administrative owner (${record.email}, Role: ${record.role}) via CLI with 12-round bcrypt salt.`
        }
      });

      return {
        userRecord: record,
        wasUpdate: Boolean(existingUser),
        previousEmail: existingUser ? existingUser.email : null,
      };
    });
  } catch (err: any) {
    if (err instanceof EmailIdentityError) {
      console.error(`\n❌ ${err.message}`);
      return false;
    }
    throw err;
  }

  const { userRecord, wasUpdate, previousEmail } = txResult;

  if (wasUpdate) {
    const casingNote = previousEmail && previousEmail !== email ? ` (canonicalized from '${previousEmail}')` : "";
    console.log(`ℹ️  Existing user account '${email}'${casingNote} updated and elevated to '${role}'.`);
  }

  console.log("\n================================================================================");
  console.log("✅ PRODUCTION ADMINISTRATOR INITIALIZED SUCCESSFULLY");
  console.log("================================================================================");
  console.log(`  • User ID:    ${userRecord.id}`);
  console.log(`  • Email:      ${userRecord.email}`);
  console.log(`  • Full Name:  ${userRecord.name}`);
  console.log(`  • Role:       ${userRecord.role}`);
  console.log(`  • Status:     ACTIVE (isActive: true)`);
  console.log(`  • Salt:       bcryptjs 12 rounds`);
  console.log(`  • Audit Ref:  ${auditCode}`);
  console.log("================================================================================\n");

  return true;
}

// Execute if run directly
if (process.argv[1]?.includes('init-production-admin')) {
  initProductionAdmin()
    .then((success) => {
      process.exit(success ? 0 : 1);
    })
    .catch((err) => {
      console.error("Unexpected error during admin initialization:", err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
