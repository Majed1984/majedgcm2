-- M65: Quote Margin Guard (Group 3)
-- Adds nullable per-material minimum margin percentage (`Material.minMarginPct`)
-- and `QuoteMarginApproval` audit/governance table for below-margin quote overrides.

ALTER TABLE "Material"
  ADD COLUMN IF NOT EXISTS "minMarginPct" DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS "QuoteMarginApproval" (
  "id" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "approverId" TEXT,
  "approverEmail" TEXT NOT NULL,
  "approverName" TEXT,
  "reason" TEXT NOT NULL,
  "overallMarginPct" DOUBLE PRECISION NOT NULL,
  "requiredMinMarginPct" DOUBLE PRECISION NOT NULL,
  "lineMarginsJson" TEXT NOT NULL,
  "snapshotFingerprint" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "QuoteMarginApproval_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "QuoteMarginApproval_transactionId_idx"
  ON "QuoteMarginApproval"("transactionId");

CREATE INDEX IF NOT EXISTS "QuoteMarginApproval_transactionId_status_idx"
  ON "QuoteMarginApproval"("transactionId", "status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'QuoteMarginApproval_transactionId_fkey'
  ) THEN
    ALTER TABLE "QuoteMarginApproval"
      ADD CONSTRAINT "QuoteMarginApproval_transactionId_fkey"
      FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
