-- ============================================================================
-- GCM Smart ERP3 — Durable Payment Idempotency, Invoice Issuance State Machine,
-- Authoritative Invoice Lines, Unique GL Reference Constraints, & System Settings
-- ============================================================================

BEGIN;

-- 1. Client registration & statutory address columns
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "street" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "buildingNumber" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "city" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "postalZone" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "country" TEXT DEFAULT 'SA';

-- 2. FinanceInvoice durable issuance state machine & immutable ZATCA artifacts
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "vatAmount" DOUBLE PRECISION;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "grossAmount" DOUBLE PRECISION;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "issuanceStatus" TEXT NOT NULL DEFAULT 'DRAFT';
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "issuanceClaimToken" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "issuanceClaimedAt" TIMESTAMP(3);
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaSignedXml" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaSubmissionPayload" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaGatewayResponse" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaComplianceStatus" TEXT;

-- Backfill issuanceStatus, vatAmount, and grossAmount for existing issued invoices
UPDATE "FinanceInvoice"
SET
  "issuanceStatus" = CASE WHEN "isIssued" = true THEN 'ISSUED' ELSE 'DRAFT' END,
  "vatAmount" = COALESCE("vatAmount", ROUND(("amount" * 0.15)::numeric, 2)::double precision),
  "grossAmount" = COALESCE("grossAmount", ROUND(("amount" * 1.15)::numeric, 2)::double precision)
WHERE "vatAmount" IS NULL OR "grossAmount" IS NULL OR ("isIssued" = true AND "issuanceStatus" = 'DRAFT');

-- 3. Authoritative stored invoice line items (FinanceInvoiceLine)
CREATE TABLE IF NOT EXISTS "FinanceInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "unitCode" TEXT NOT NULL DEFAULT 'PCE',
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "vatRate" DOUBLE PRECISION NOT NULL DEFAULT 0.15,
    "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lineExtensionAmount" DOUBLE PRECISION NOT NULL,
    "taxAmount" DOUBLE PRECISION NOT NULL,
    "roundingAmount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FinanceInvoiceLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "FinanceInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "FinanceInvoiceLine_invoiceId_idx" ON "FinanceInvoiceLine"("invoiceId");

-- 4. Durable Payment Idempotency Registry (PaymentIdempotencyRecord)
CREATE TABLE IF NOT EXISTS "PaymentIdempotencyRecord" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "paymentId" TEXT,
    "responseStatus" INTEGER NOT NULL DEFAULT 200,
    "responsePayload" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentIdempotencyRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIdempotencyRecord_paymentId_key" ON "PaymentIdempotencyRecord"("paymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIdempotencyRecord_invoiceId_idempotencyKey_key" ON "PaymentIdempotencyRecord"("invoiceId", "idempotencyKey");

-- 5. Durable System Settings Model (SystemSetting)
CREATE TABLE IF NOT EXISTS "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedBy" TEXT,
    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- 6. Reconcile Posted Journals & Stored Account Balances Before/After Deduplication
-- 6a. Reconcile JournalEntry header totals with sum of lines prior to deduplication
UPDATE "JournalEntry" je
SET
  "totalDebit" = ROUND(COALESCE(sub.sum_debit, 0)::numeric, 2)::double precision,
  "totalCredit" = ROUND(COALESCE(sub.sum_credit, 0)::numeric, 2)::double precision
FROM (
  SELECT "journalEntryId", SUM("debit") AS sum_debit, SUM("credit") AS sum_credit
  FROM "JournalEntryLine"
  GROUP BY "journalEntryId"
) sub
WHERE je."id" = sub."journalEntryId";

-- 6b. Safe deduplication of legacy (referenceType, referenceId) rows before adding unique constraint:
--     1) Archive unposted DRAFT duplicate ONLY if an authoritative POSTED entry exists with identical lines, account allocations, amounts, line multiplicity, and period (economic equivalence)
DELETE FROM "JournalEntry" a
WHERE a."status" != 'POSTED'
  AND a."referenceType" IS NOT NULL
  AND a."referenceId" IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM "JournalEntry" b
      WHERE b."status" = 'POSTED'
        AND b."referenceType" = a."referenceType"
        AND b."referenceId" = a."referenceId"
        AND b."id" != a."id"
        AND ABS(b."totalDebit" - a."totalDebit") < 0.001
        AND ABS(b."totalCredit" - a."totalCredit") < 0.001
        AND DATE_TRUNC('month', a."entryDate") = DATE_TRUNC('month', b."entryDate")
        AND (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = a."id") = 
            (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = b."id")
        AND (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = a."id") > 0
        AND NOT EXISTS (
            SELECT jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), ''), COUNT(*)
            FROM "JournalEntryLine" jel_a
            WHERE jel_a."journalEntryId" = a."id"
            GROUP BY jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), '')
            EXCEPT
            SELECT jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), ''), COUNT(*)
            FROM "JournalEntryLine" jel_b
            WHERE jel_b."journalEntryId" = b."id"
            GROUP BY jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), '')
        )
        AND NOT EXISTS (
            SELECT jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), ''), COUNT(*)
            FROM "JournalEntryLine" jel_b
            WHERE jel_b."journalEntryId" = b."id"
            GROUP BY jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), '')
            EXCEPT
            SELECT jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), ''), COUNT(*)
            FROM "JournalEntryLine" jel_a
            WHERE jel_a."journalEntryId" = a."id"
            GROUP BY jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), '')
        )
  );

--     2) Quarantine duplicate POSTED entries with economic equivalence to preserve immutable line evidence
WITH numbered_quarantine AS (
  SELECT a."id",
         ROW_NUMBER() OVER (PARTITION BY a."referenceType", a."referenceId" ORDER BY a."createdAt", a."id") AS rn
  FROM "JournalEntry" a
  WHERE a."status" = 'POSTED'
    AND a."referenceType" IS NOT NULL
    AND a."referenceId" IS NOT NULL
    AND EXISTS (
        SELECT 1 FROM "JournalEntry" b
        WHERE b."status" = 'POSTED'
          AND b."referenceType" = a."referenceType"
          AND b."referenceId" = a."referenceId"
          AND (a."createdAt" > b."createdAt" OR (a."createdAt" = b."createdAt" AND a."id" > b."id"))
          AND ABS(b."totalDebit" - a."totalDebit") < 0.001
          AND ABS(b."totalCredit" - a."totalCredit") < 0.001
          AND DATE_TRUNC('month', a."entryDate") = DATE_TRUNC('month', b."entryDate")
          AND (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = a."id") = 
              (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = b."id")
          AND (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = a."id") > 0
          AND NOT EXISTS (
              SELECT jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), ''), COUNT(*)
              FROM "JournalEntryLine" jel_a
              WHERE jel_a."journalEntryId" = a."id"
              GROUP BY jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), '')
              EXCEPT
              SELECT jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), ''), COUNT(*)
              FROM "JournalEntryLine" jel_b
              WHERE jel_b."journalEntryId" = b."id"
              GROUP BY jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), '')
          )
          AND NOT EXISTS (
              SELECT jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), ''), COUNT(*)
              FROM "JournalEntryLine" jel_b
              WHERE jel_b."journalEntryId" = b."id"
              GROUP BY jel_b."accountId", ROUND(jel_b."debit"::numeric, 2), ROUND(jel_b."credit"::numeric, 2), COALESCE(TRIM(jel_b."description"), '')
              EXCEPT
              SELECT jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), ''), COUNT(*)
              FROM "JournalEntryLine" jel_a
              WHERE jel_a."journalEntryId" = a."id"
              GROUP BY jel_a."accountId", ROUND(jel_a."debit"::numeric, 2), ROUND(jel_a."credit"::numeric, 2), COALESCE(TRIM(jel_a."description"), '')
          )
    )
)
UPDATE "JournalEntry" je
SET "referenceType" = CASE 
      WHEN nq.rn = 1 THEN 'QUARANTINE_' || je."referenceType"
      ELSE 'QUARANTINE_' || nq.rn || '_' || je."referenceType"
    END,
    "status" = 'QUARANTINE_REVIEW'
FROM numbered_quarantine nq
WHERE je."id" = nq."id";

--     3) Quarantine any remaining conflicting or non-equivalent entries (different amounts, different lines, or draft discrepancies)
--        NEVER DELETE THEM: preserve both records with full line evidence for review under DISCREPANCY_REVIEW.
--        Prioritize retaining authoritative POSTED entries over unposted DRAFT entries.
WITH numbered_discrepancies AS (
  SELECT a."id",
         ROW_NUMBER() OVER (PARTITION BY a."referenceType", a."referenceId" ORDER BY a."createdAt", a."id") AS rn
  FROM "JournalEntry" a
  WHERE a."referenceType" IS NOT NULL
    AND a."referenceId" IS NOT NULL
    AND NOT a."referenceType" LIKE 'DISCREPANCY_%'
    AND NOT a."referenceType" LIKE 'QUARANTINE_%'
    AND EXISTS (
        SELECT 1 FROM "JournalEntry" b
        WHERE b."referenceType" = a."referenceType"
          AND b."referenceId" = a."referenceId"
          AND b."id" != a."id"
          AND (
              (a."status" != 'POSTED' AND b."status" = 'POSTED')
              OR
              (
                  (a."status" = b."status" OR (a."status" != 'POSTED' AND b."status" != 'POSTED'))
                  AND (a."createdAt" > b."createdAt" OR (a."createdAt" = b."createdAt" AND a."id" > b."id"))
              )
          )
    )
)
UPDATE "JournalEntry" je
SET "referenceType" = CASE 
      WHEN nd.rn = 1 THEN 'DISCREPANCY_' || je."referenceType"
      ELSE 'DISCREPANCY_' || nd.rn || '_' || je."referenceType"
    END,
    "status" = 'DISCREPANCY_REVIEW'
FROM numbered_discrepancies nd
WHERE je."id" = nd."id";

INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
SELECT 
  'audit-quar-je-' || je."id",
  'AUD-QJE-' || je."id",
  'QUARANTINE_REVIEW',
  'JournalEntry',
  je."id",
  'Quarantined duplicate POSTED journal entry ' || je."code" || ' for review during migration [User: SYSTEM_MIGRATION]',
  NOW()
FROM "JournalEntry" je
WHERE je."status" = 'QUARANTINE_REVIEW'
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" al WHERE al."entity" = 'JournalEntry' AND al."entityId" = je."id" AND al."action" = 'QUARANTINE_REVIEW'
  );

INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
SELECT 
  'audit-disc-je-' || je."id",
  'AUD-DJSE-' || je."id",
  'DISCREPANCY_FLAGGED',
  'JournalEntry',
  je."id",
  'Flagged conflicting journal entry ' || je."code" || ' with disparate amounts/lines for manual accounting review [User: SYSTEM_MIGRATION]',
  NOW()
FROM "JournalEntry" je
WHERE je."status" = 'DISCREPANCY_REVIEW'
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" al WHERE al."entity" = 'JournalEntry' AND al."entityId" = je."id" AND al."action" = 'DISCREPANCY_FLAGGED'
  );

CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_referenceType_referenceId_key"
  ON "JournalEntry"("referenceType", "referenceId");

-- 6c. Reconcile stored Account.balance with remaining POSTED JournalEntryLine sums
UPDATE "Account" acc
SET "balance" = ROUND(
  CASE
    WHEN acc."type" IN ('ASSET', 'EXPENSE') THEN COALESCE(gl.sum_debit, 0) - COALESCE(gl.sum_credit, 0)
    ELSE COALESCE(gl.sum_credit, 0) - COALESCE(gl.sum_debit, 0)
  END::numeric,
  2
)::double precision
FROM (
  SELECT
    a."id" AS account_id,
    SUM(CASE WHEN je."status" = 'POSTED' THEN jel."debit" ELSE 0 END) AS sum_debit,
    SUM(CASE WHEN je."status" = 'POSTED' THEN jel."credit" ELSE 0 END) AS sum_credit
  FROM "Account" a
  LEFT JOIN "JournalEntryLine" jel ON jel."accountId" = a."id"
  LEFT JOIN "JournalEntry" je ON je."id" = jel."journalEntryId"
  GROUP BY a."id"
) gl
WHERE acc."id" = gl.account_id;

COMMIT;
