import { fileURLToPath } from "node:url";
import { prisma } from "../server/utils";
import { paymentIdentity } from "../server/services/payroll-identity";

export interface PayrollLegacyBackfillResult {
  batchesInspected: number;
  batchesUpdated: number;
  payslipsUpdated: number;
}

/**
 * Idempotently backfills Payslip.paymentIdentityHash, PayrollBatch.approvedByUserId,
 * PayrollBatch.approverUserIds, and PayrollBatch.paidByUserId for legacy batches
 * already in APPROVED or PAID status so existing batches are not blocked at
 * disbursement or WPS SIF export.
 */
export async function backfillPayrollLegacyIdentities(
  db: any = prisma
): Promise<PayrollLegacyBackfillResult> {
  const batches = await db.payrollBatch.findMany({
    where: { status: { in: ["APPROVED", "PAID"] } },
    include: {
      payslips: {
        include: {
          worker: {
            select: {
              id: true,
              iban: true,
              iqama_number: true,
              full_name: true,
              first_name: true,
              last_name: true,
            },
          },
        },
      },
    },
  });

  let batchesUpdated = 0;
  let payslipsUpdated = 0;

  for (const batch of batches) {
    for (const slip of batch.payslips || []) {
      if (!slip.paymentIdentityHash && slip.worker) {
        await db.payslip.update({
          where: { id: slip.id },
          data: { paymentIdentityHash: paymentIdentity(slip.worker) },
        });
        payslipsUpdated++;
      }
    }

    const batchPatch: Record<string, any> = {};

    let resolvedApproverId = batch.approvedByUserId || null;
    if (!resolvedApproverId) {
      const approveAudit = await db.auditLog.findFirst({
        where: {
          entity: "PayrollBatch",
          entityId: batch.id,
          actorId: { not: null },
          action: { in: ["APPROVE", "UPDATE", "approve", "update"] },
        },
        orderBy: { createdAt: "desc" },
        select: { actorId: true },
      });
      resolvedApproverId = approveAudit?.actorId || "LEGACY_BACKFILL";
      batchPatch.approvedByUserId = resolvedApproverId;
    }

    if (!batch.approverUserIds && resolvedApproverId) {
      batchPatch.approverUserIds = JSON.stringify([resolvedApproverId]);
    }

    if (batch.status === "PAID" && !batch.paidByUserId) {
      const payAudit = await db.auditLog.findFirst({
        where: {
          entity: "PayrollBatch",
          entityId: batch.id,
          actorId: { not: null },
          details: { contains: "PAID" },
        },
        orderBy: { createdAt: "desc" },
        select: { actorId: true },
      });
      batchPatch.paidByUserId = payAudit?.actorId || "LEGACY_BACKFILL";
    }

    if (Object.keys(batchPatch).length > 0) {
      await db.payrollBatch.update({
        where: { id: batch.id },
        data: batchPatch,
      });
      batchesUpdated++;
    }
  }

  return {
    batchesInspected: batches.length,
    batchesUpdated,
    payslipsUpdated,
  };
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  backfillPayrollLegacyIdentities()
    .then((result) => {
      console.log(
        `✅ Payroll legacy backfill complete: inspected ${result.batchesInspected} batches, updated ${result.batchesUpdated} batches and ${result.payslipsUpdated} payslips.`
      );
    })
    .catch((err) => {
      console.error("❌ Payroll legacy backfill failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
