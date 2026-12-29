-- M58: Contract billing advance approval, bank account linkage, and SoD metadata.
-- Adds nullable columns to ContractBillingLedger for two-person approval and bank GL routing.
-- Never modifies M1..M57.

BEGIN;

ALTER TABLE "ContractBillingLedger"
  ADD COLUMN IF NOT EXISTS "bankAccountId" TEXT,
  ADD COLUMN IF NOT EXISTS "createdById" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ContractBillingLedger_contractId_idx"
  ON "ContractBillingLedger"("contractId");

COMMIT;
