-- Group 3: Sales, Procurement, and Contracts Controls (3a-3f)
-- 3a: Material floorPrice for sales order price validation
ALTER TABLE "Material" ADD COLUMN IF NOT EXISTS "floorPrice" DOUBLE PRECISION;

-- 3b: Explicit creditUnlimited flag (creditLimit <= 0 no longer means unlimited)
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "creditUnlimited" BOOLEAN NOT NULL DEFAULT false;

-- 3e: StockAdjustment maker-checker approval tracking
ALTER TABLE "StockAdjustment" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "StockAdjustment" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
ALTER TABLE "StockAdjustment" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

-- 3c: One proposal per RFQ (partial unique index; skips with NOTICE if duplicates already exist)
DO $$
BEGIN
  IF EXISTS (
    SELECT "rfqId"
    FROM "Proposal"
    WHERE "rfqId" IS NOT NULL
    GROUP BY "rfqId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'Skipping Proposal_rfqId_unique_nonnull_idx: duplicate non-null Proposal.rfqId rows already exist';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "Proposal_rfqId_unique_nonnull_idx"
      ON "Proposal"("rfqId")
      WHERE "rfqId" IS NOT NULL;
  END IF;
END $$;
