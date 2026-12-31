-- M66: Set DEFAULT CURRENT_TIMESTAMP on QuoteMarginApproval.updatedAt
-- Additive fix for M65 without modifying existing migration M65.

ALTER TABLE "QuoteMarginApproval"
  ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
