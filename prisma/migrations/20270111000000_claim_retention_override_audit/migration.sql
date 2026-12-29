-- Migration M59: Track retention override defaults, reasons, and approvers on project claims
ALTER TABLE "InvoiceRequest"
  ADD COLUMN IF NOT EXISTS "retentionDefaultRate" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "retentionOverrideReason" TEXT,
  ADD COLUMN IF NOT EXISTS "retentionOverriddenById" TEXT,
  ADD COLUMN IF NOT EXISTS "retentionOverrideApprovedById" TEXT;
