/**
 * Read-Only Operator Utility: User Email Identity Conflict Inspector
 *
 * Scans the User table for legacy case-variant duplicate accounts that normalize
 * to the same canonical email (`email.trim().toLowerCase()`).
 *
 * Guarantees:
 * - Strictly read-only: performs ZERO database mutations.
 * - Never prints passwords or password hashes.
 * - Exits with code 0 when 0 conflicts exist, or code 2 when unresolved conflicts are found.
 *
 * Usage:
 *   npm run check-email-conflicts
 *   npx tsx scripts/check-email-conflicts.ts --json
 */

import "dotenv/config";
import { prisma } from "../server/db";
import { findEmailIdentityConflicts } from "../server/lib/email-identity";

async function main() {
  const jsonOutput = process.argv.includes("--json");
  const report = await findEmailIdentityConflicts(prisma);

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("================================================================================");
    console.log("GCM SMART ERP3 — READ-ONLY EMAIL IDENTITY CONFLICT AUDIT");
    console.log("================================================================================");
    if (report.totalConflictGroups === 0) {
      console.log("Status: CLEAN — 0 case-variant duplicate user email groups detected.");
    } else {
      console.log(
        `Status: ACTION REQUIRED — ${report.totalConflictGroups} conflict group(s) affecting ${report.totalAffectedUsers} user record(s).`
      );
      console.log(
        "Affected accounts are blocked from signing in until deliberately resolved by an administrator.\n"
      );
      for (const group of report.conflicts) {
        console.log(`Normalized Email: ${group.normalizedEmail} (${group.count} records)`);
        for (const u of group.users) {
          console.log(
            `  - ID=${u.id} | storedEmail="${u.email}" | role="${u.role}" | isActive=${u.isActive} | createdAt=${u.createdAt.toISOString()}`
          );
        }
        console.log("");
      }
      console.log("Recommended Operator Resolution:");
      console.log("  1. Review each conflicting group's role, activity state, and linked audit history.");
      console.log("  2. Assign a distinct canonical email to the non-primary record via PUT /api/admin/users/:id");
      console.log("     (preserving user IDs, roles, password hashes, and audit logs without deleting records).");
      console.log("  3. Re-run `npm run check-email-conflicts` to confirm 0 conflicts remain.");
    }
    console.log("================================================================================");
  }

  await prisma.$disconnect();
  process.exit(report.totalConflictGroups > 0 ? 2 : 0);
}

main().catch(async (err) => {
  console.error("Failed to inspect user email identity conflicts:", err instanceof Error ? err.message : String(err));
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
