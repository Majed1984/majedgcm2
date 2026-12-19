import { fileURLToPath } from "node:url";
import { prisma } from "../server/utils";
import { paymentIdentity } from "../server/services/payroll-identity";

export interface PayrollLegacyBackfillResult {
  batchesInspected: number;
  batchesUpdated: number;
  payslipsUpdated: number;
}

// Report only by default. Never infer approval from an ordinary edit.
export async function backfillPayrollLegacyIdentities(
  db: any = prisma, acceptCurrent = false, report = (line: string) => console.log(line)
): Promise<PayrollLegacyBackfillResult> {
  return db.$transaction(async (tx: any) => {
  report("batch_id,payslip_id,identity_review");
  const batches = await tx.payrollBatch.findMany({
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
        const audit = await tx.auditLog.findFirst({
          where: { entity: "Worker", entityId: slip.worker.id, action: { in: ["APPROVE", "UPDATE"] },
            details: { contains: 'iban: "' } }, orderBy: { createdAt: "desc" }, select: { details: true }
        });
        const last = audit?.details?.match(/iban: ".*?" -> "([^"]*)"/i)?.[1];
        const state = last === undefined ? "UNVERIFIED" : last === (slip.worker.iban ?? "") ? "MATCH" : "CHANGED";
        report([batch.id, slip.id, state].map(v => JSON.stringify(v)).join(","));
      }
    }
    if (!acceptCurrent) continue;
    const batchPatch: Record<string, any> = {};

    let resolvedApproverId = batch.approvedByUserId || null;
    if (!resolvedApproverId) {
      const approveAudit = await tx.auditLog.findFirst({
        where: {
          entity: "PayrollBatch",
          entityId: batch.id,
          actorId: { not: null },
          action: { in: ["APPROVE", "approve", "REOPEN", "REJECT"] },
        },
        orderBy: { createdAt: "desc" },
        select: { actorId: true, action: true },
      });
      if (approveAudit?.action?.toUpperCase() !== "APPROVE") continue;
      resolvedApproverId = approveAudit.actorId;
      batchPatch.approvedByUserId = resolvedApproverId;
    }
    if (!resolvedApproverId || !(await tx.user.findUnique({where:{id:resolvedApproverId}}))) continue;
    for (const slip of batch.payslips) {
      if (slip.paymentIdentityHash || !slip.worker) continue;
      await tx.payslip.update({ where: { id: slip.id }, data: { paymentIdentityHash: paymentIdentity(slip.worker) } });
      batchPatch.legacyBackfilled = true;
      payslipsUpdated++;
    }

    if (!batch.approverUserIds && resolvedApproverId) {
      batchPatch.approverUserIds = JSON.stringify([resolvedApproverId]);
    }

    if (batch.status === "PAID" && !batch.paidByUserId) {
      const payAudit = await tx.auditLog.findFirst({
        where: {
          entity: "PayrollBatch",
          entityId: batch.id,
          actorId: { not: null },
          action: { in: ["PAY", "pay"] },
        },
        orderBy: { createdAt: "desc" },
        select: { actorId: true },
      });
      if (payAudit?.actorId && payAudit.actorId !== resolvedApproverId && await tx.user.findUnique({where:{id:payAudit.actorId}})) batchPatch.paidByUserId = payAudit.actorId;
    }

    if (Object.keys(batchPatch).length > 0) {
      await tx.payrollBatch.update({
        where: { id: batch.id },
        data: { ...batchPatch, legacyBackfilled: true },
      });
      await tx.auditLog.create({data:{
        actorId:"SYSTEM_PAYROLL_BACKFILL",code:"LEGACY-"+crypto.randomUUID(),
        entity:"PayrollBatch",entityId:batch.id,action:"ACCEPT_CURRENT_IDENTITIES",
        details:JSON.stringify({mode:"--accept-current",historicalApproverId:resolvedApproverId})
      }});
      batchesUpdated++;
    }
  }

  return {
    batchesInspected: batches.length,
    batchesUpdated,
    payslipsUpdated,
  };
  }, { isolationLevel: "Serializable", timeout: 120000 });
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  backfillPayrollLegacyIdentities(prisma, process.argv.includes("--accept-current"))
    .then((result) => {
      console.error(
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
