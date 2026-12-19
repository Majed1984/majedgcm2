-- Group 1: Payroll legacy backfill & approval safety
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "approverUserIds" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "pendingIban" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "pendingIbanBankName" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "pendingIbanRequestedById" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "pendingIbanRequestedAt" TIMESTAMP(3);

-- Backfill approverUserIds for already-approved/paid batches that have approvedByUserId
UPDATE "PayrollBatch"
SET "approverUserIds" = '["' || "approvedByUserId" || '"]'
WHERE "approverUserIds" IS NULL
  AND "approvedByUserId" IS NOT NULL
  AND "status" IN ('APPROVED', 'PAID');

-- Backfill paidByUserId for legacy PAID batches from AuditLog or explicit legacy marker
UPDATE "PayrollBatch" AS pb
SET "paidByUserId" = COALESCE(
  (
    SELECT al."actorId"
    FROM "AuditLog" AS al
    WHERE al."entity" = 'PayrollBatch'
      AND al."entityId" = pb."id"
      AND al."actorId" IS NOT NULL
      AND (al."action" IN ('PAY', 'DISBURSE', 'UPDATE') AND al."details" LIKE '%PAID%')
    ORDER BY al."createdAt" DESC
    LIMIT 1
  ),
  'LEGACY_BACKFILL'
)
WHERE pb."status" = 'PAID'
  AND pb."paidByUserId" IS NULL;
