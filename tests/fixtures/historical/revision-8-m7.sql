-- ==============================================================================
-- GCM Smart ERP3 — Schema Parity, Ambiguous Record Preservation, & GL Reconciliation
-- Migration: 20261110000000_schema_parity_and_accounting_reconciliation
-- Purpose:
--   1. Reconcile all missing columns, nullability, defaults, and FK cascade rules
--      between prisma/schema.prisma and shipped PostgreSQL migrations.
--   2. Remediate any legacy unreceived ('ORDERED') synthetic VendorBills that were
--      created by prior backfill scripts without goods receipt (GRN) evidence.
--   3. Preserve ambiguous/unlinked PurchaseOrders for review rather than arbitrary
--      project assignment.
--   4. Reconcile posted JournalEntry headers and Account.balance with authoritative
--      POSTED JournalEntryLine totals.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. SCHEMA PARITY RECONCILIATION WITH prisma/schema.prisma
-- ------------------------------------------------------------------------------

-- 1.1 Milestone columns & CASCADE FK
ALTER TABLE "Milestone" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "Milestone" ADD COLUMN IF NOT EXISTS "actualCost" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Milestone" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE "Milestone" ADD COLUMN IF NOT EXISTS "approvalStatus" TEXT NOT NULL DEFAULT 'PENDING';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Milestone_projectId_fkey') THEN
        ALTER TABLE "Milestone" DROP CONSTRAINT "Milestone_projectId_fkey";
    END IF;
    ALTER TABLE "Milestone"
        ADD CONSTRAINT "Milestone_projectId_fkey"
        FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
END $$;

-- 1.2 Stage columns & CASCADE FK
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "billingEligibility" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "approvalRequirement" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "plannedStartDate" TEXT;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "plannedEndDate" TEXT;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "actualStartDate" TEXT;
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "actualEndDate" TEXT;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Stage_milestoneId_fkey') THEN
        ALTER TABLE "Stage" DROP CONSTRAINT "Stage_milestoneId_fkey";
    END IF;
    ALTER TABLE "Stage"
        ADD CONSTRAINT "Stage_milestoneId_fkey"
        FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;
END $$;

-- 1.3 FinanceInvoice ZATCA Phase 2 columns
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaUuid" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaInvoiceHash" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaPreviousInvoiceHash" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaQrCode" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaClearanceStatus" TEXT;
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaSubmittedAt" TIMESTAMP(3);
ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "zatcaXmlUrl" TEXT;

-- 1.4 EquipmentUsage operatorName column
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "operatorName" TEXT;

-- 1.5 GroupTimesheet & GroupTimesheetWorker nullable deployment group references
ALTER TABLE "GroupTimesheet" ALTER COLUMN "deployment_group_id" DROP NOT NULL;
ALTER TABLE "GroupTimesheetWorker" ALTER COLUMN "deployment_group_worker_id" DROP NOT NULL;

-- 1.6 PayrollReadyRecord nullable references matching schema.prisma
ALTER TABLE "PayrollReadyRecord" ALTER COLUMN "group_timesheet_id" DROP NOT NULL;
ALTER TABLE "PayrollReadyRecord" ALTER COLUMN "deployment_group_id" DROP NOT NULL;

-- 1.7 InvoiceReadyRecord defaults & nullability matching schema.prisma
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "source_module" SET DEFAULT 'PROJECTS';
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "source_type" SET DEFAULT 'MILESTONE';
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "client_id" DROP NOT NULL;
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "contract_id" DROP NOT NULL;
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "billing_amount" SET DEFAULT 0;
ALTER TABLE "InvoiceReadyRecord" ALTER COLUMN "total_billable_amount" SET DEFAULT 0;

-- 1.8 ConsumedDownloadToken for atomic multi-process single-use tokens (N04)
CREATE TABLE IF NOT EXISTS "ConsumedDownloadToken" (
    "id" TEXT NOT NULL,
    "jti" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumedDownloadToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ConsumedDownloadToken_jti_key" ON "ConsumedDownloadToken"("jti");
CREATE INDEX IF NOT EXISTS "ConsumedDownloadToken_expiresAt_idx" ON "ConsumedDownloadToken"("expiresAt");

-- ------------------------------------------------------------------------------
-- 2. REMOVE PROVEN SYNTHETIC PAYABLES FOR UNRECEIVED ('ORDERED') PURCHASE ORDERS
--    & QUARANTINE GENUINE SUPPLIER BILLS & AMBIGUOUS UNLINKED POS FOR AUDIT REVIEW
-- ------------------------------------------------------------------------------

-- 2.1 First, quarantine genuine/manual supplier bills lacking GRN evidence (never delete them!)
UPDATE "VendorBill"
SET "matchingStatus" = 'UNMATCHED',
    "status" = 'BLOCKED_PENDING_GRN'
WHERE "poId" IN (
    SELECT po."id" FROM "PurchaseOrder" po
    WHERE po."status" = 'ORDERED'
      AND NOT EXISTS (SELECT 1 FROM "Grn" g WHERE g."poId" = po."id")
)
AND "status" != 'BLOCKED_PENDING_GRN'
AND (
    EXISTS (SELECT 1 FROM "AuditLog" al WHERE al."entity" = 'VendorBill' AND al."entityId" = "VendorBill"."id")
    OR ("id" NOT LIKE 'vb-unreceived%' AND "id" NOT LIKE 'bill-legacy-%' AND "code" NOT LIKE 'BILL-HIST-%' AND "code" NOT LIKE 'VB-HIST-%')
);

INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
SELECT 
  'audit-quar-vb-' || vb."id",
  'AUD-QVB-' || SUBSTRING(vb."id" FROM 1 FOR 8),
  'QUARANTINE_REVIEW',
  'VendorBill',
  vb."id",
  'Quarantined supplier bill ' || vb."code" || ' on unreceived PO pending goods receipt (GRN) evidence [User: SYSTEM_MIGRATION]',
  NOW()
FROM "VendorBill" vb
WHERE vb."status" = 'BLOCKED_PENDING_GRN'
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" al WHERE al."entity" = 'VendorBill' AND al."entityId" = vb."id" AND al."action" = 'QUARANTINE_REVIEW'
  );

-- 2.2 Delete only PROVEN synthetic GL entries linked to unreceived ORDERED POs without manual audit logs
DELETE FROM "JournalEntryLine" jel
WHERE jel."journalEntryId" IN (
    SELECT je."id" FROM "JournalEntry" je
    WHERE je."referenceType" = 'VENDOR_BILL'
      AND je."referenceId" IN (
          SELECT vb."id"
          FROM "VendorBill" vb
          JOIN "PurchaseOrder" po ON po."id" = vb."poId"
          WHERE po."status" = 'ORDERED'
            AND NOT EXISTS (SELECT 1 FROM "Grn" g WHERE g."poId" = po."id")
            AND (vb."id" LIKE 'vb-unreceived%' OR vb."id" LIKE 'bill-legacy-%' OR vb."code" LIKE 'BILL-HIST-%' OR vb."code" LIKE 'VB-HIST-%')
            AND NOT EXISTS (
                SELECT 1 FROM "AuditLog" al 
                WHERE al."entity" = 'VendorBill' 
                  AND al."entityId" = vb."id" 
                  AND al."action" IN ('create', 'CREATE', 'MANUAL_CREATE')
            )
      )
);

DELETE FROM "JournalEntry" je
WHERE je."referenceType" = 'VENDOR_BILL'
  AND je."referenceId" IN (
      SELECT vb."id"
      FROM "VendorBill" vb
      JOIN "PurchaseOrder" po ON po."id" = vb."poId"
      WHERE po."status" = 'ORDERED'
        AND NOT EXISTS (SELECT 1 FROM "Grn" g WHERE g."poId" = po."id")
        AND (vb."id" LIKE 'vb-unreceived%' OR vb."id" LIKE 'bill-legacy-%' OR vb."code" LIKE 'BILL-HIST-%' OR vb."code" LIKE 'VB-HIST-%')
        AND NOT EXISTS (
            SELECT 1 FROM "AuditLog" al 
            WHERE al."entity" = 'VendorBill' 
              AND al."entityId" = vb."id" 
              AND al."action" IN ('create', 'CREATE', 'MANUAL_CREATE')
        )
  );

-- 2.3 Delete only PROVEN synthetic VendorBills created for unreceived ORDERED POs
DELETE FROM "VendorBill" vb
USING "PurchaseOrder" po
WHERE vb."poId" = po."id"
  AND po."status" = 'ORDERED'
  AND NOT EXISTS (SELECT 1 FROM "Grn" g WHERE g."poId" = po."id")
  AND (vb."id" LIKE 'vb-unreceived%' OR vb."id" LIKE 'bill-legacy-%' OR vb."code" LIKE 'BILL-HIST-%' OR vb."code" LIKE 'VB-HIST-%')
  AND NOT EXISTS (
      SELECT 1 FROM "AuditLog" al 
      WHERE al."entity" = 'VendorBill' 
        AND al."entityId" = vb."id" 
        AND al."action" IN ('create', 'CREATE', 'MANUAL_CREATE')
  );

-- Preserve ambiguous unlinked POs for review rather than arbitrary assignment
UPDATE "PurchaseOrder"
SET "status" = 'AMBIGUOUS_REVIEW'
WHERE "projectId" IS NULL
  AND ("status" = 'DRAFT' OR "status" = 'PENDING');

INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
SELECT 
  'audit-ambig-' || po."id",
  'AUD-AMBIG-' || SUBSTRING(po."id" FROM 1 FOR 8),
  'RECONCILE',
  'PurchaseOrder',
  po."id",
  'Preserved ambiguous unlinked PO for manual procurement review during upgrade [User: SYSTEM_MIGRATION]',
  NOW()
FROM "PurchaseOrder" po
WHERE po."status" = 'AMBIGUOUS_REVIEW'
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" al WHERE al."entity" = 'PurchaseOrder' AND al."entityId" = po."id" AND al."action" = 'RECONCILE'
  );

-- ------------------------------------------------------------------------------
-- 3. JOURNAL ENTRY DEDUPLICATION & ACCOUNT BALANCE RECONCILIATION
-- ------------------------------------------------------------------------------

-- 3.1 Reconcile JournalEntry header totals against JournalEntryLine sums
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

-- 3.2 Safe deduplication: remove redundant unposted DRAFT entries ONLY IF economically equivalent to authoritative POSTED entry
--     Requires matching total debits, total credits, identical individual lines, account allocations, line multiplicity, and accounting period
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

-- Quarantine duplicate POSTED entries with economic equivalence to preserve immutable line evidence and satisfy unique index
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

-- Quarantine any conflicting or non-equivalent entries (different amounts, different lines, or draft discrepancies)
-- NEVER DELETE THEM: preserve both records with full line evidence for review under DISCREPANCY_REVIEW
-- Prioritize retaining authoritative POSTED entries over unposted DRAFT entries.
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

-- 3.3 Reconcile stored Account.balance with authoritative POSTED JournalEntryLine totals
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
