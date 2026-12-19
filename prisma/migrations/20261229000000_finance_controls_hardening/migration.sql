-- Group 2: Finance controls, payment voiding, PDC invoice linkage, POS variance/clearing, and collector scoping
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "collectorUserId" TEXT;
CREATE INDEX IF NOT EXISTS "Client_collectorUserId_idx" ON "Client" ("collectorUserId");

ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "isControl" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Account"
SET "isControl" = true
WHERE "code" IN ('1010', '1200', '2010', '2050', '1300');

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'POSTED';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "recordedById" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reversedById" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reversalJournalEntryId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reversalReason" TEXT;

ALTER TABLE "PostDatedCheque" ADD COLUMN IF NOT EXISTS "invoiceId" TEXT;
ALTER TABLE "PostDatedCheque" ADD COLUMN IF NOT EXISTS "paymentId" TEXT;
CREATE INDEX IF NOT EXISTS "PostDatedCheque_invoiceId_idx" ON "PostDatedCheque" ("invoiceId");

ALTER TABLE "AccountingPeriod" ADD COLUMN IF NOT EXISTS "unlockRequestedById" TEXT;
ALTER TABLE "AccountingPeriod" ADD COLUMN IF NOT EXISTS "unlockReason" TEXT;

ALTER TABLE "FiscalYear" ADD COLUMN IF NOT EXISTS "closeRequestedById" TEXT;
ALTER TABLE "FiscalYear" ADD COLUMN IF NOT EXISTS "closeReason" TEXT;

ALTER TABLE "PosSession" ADD COLUMN IF NOT EXISTS "closedByUserId" TEXT;
ALTER TABLE "PosSession" ADD COLUMN IF NOT EXISTS "varianceJournalEntryId" TEXT;
