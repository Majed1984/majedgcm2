// Trusted operator shell only. No credential changes, MFA reset or session creation.
import { prisma, logAudit } from "../server/utils";

async function main() {
  const [operatorId, userId, reason, mode] = process.argv.slice(2);
  if (!process.env.DATABASE_URL || !operatorId || !userId || !reason?.trim())
    throw new Error("Specify DATABASE_URL and operator ID, target ID, ticket reference, and optionally --execute");
  await prisma.$transaction(async tx => {
    const actor = await tx.user.findFirstOrThrow({
      where: { id: operatorId, isActive: true, role: { in: ["Admin", "System Admin"] } }
    });
    await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true } });
    if (mode !== "--execute") return console.log("Dry run. No change.");
    await tx.user.update({ where: { id: userId },
      data: { failedLoginAttempts: 0, lastFailedLoginAt: null, lockedUntil: null } });
    await logAudit("UNLOCK", "User", userId, "Operator unlock: " + reason, actor, tx);
  });
}
main().catch(() => { console.error("Unlock failed. Check operator, target and ticket."); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
