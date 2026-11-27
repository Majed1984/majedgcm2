-- Migration: 20261111000000_safe_journal_discrepancy_forward_fix
-- Forward Correction & Line-Level Equivalence Hardening for Previously Applied Installations
-- Gulf Contracting & Manpower Co. (AMOAGC) — GCM Smart ERP3

-- 1. Ensure any legacy or restored draft entries with line/account/multiplicity discrepancies are quarantined, not deleted.
--    Only prune redundant unposted DRAFT entries if an authoritative POSTED entry exists with identical individual lines, line multiplicity, account allocations, amounts, and period.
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

-- 2. Quarantine duplicate POSTED entries with economic equivalence to preserve immutable line evidence and satisfy unique index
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

-- 3. Quarantine any remaining conflicting or non-equivalent entries (different amounts, different lines, or draft discrepancies)
--    NEVER DELETE THEM: preserve both records with full line evidence for review under DISCREPANCY_REVIEW
--    Prioritize retaining authoritative POSTED entries over unposted DRAFT entries.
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

-- 4. Audit Log recording for any newly quarantined entries
INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
SELECT 
  'audit-quar-je-' || je."id",
  'AUD-QJE-' || je."id",
  'QUARANTINE_REVIEW',
  'JournalEntry',
  je."id",
  'Quarantined duplicate POSTED journal entry ' || je."code" || ' for review during forward migration [User: SYSTEM_MIGRATION]',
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

-- 5. Ensure unique index on JournalEntry (referenceType, referenceId)
CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_referenceType_referenceId_key"
  ON "JournalEntry"("referenceType", "referenceId");

-- 6. Reconcile stored Account.balance strictly from authoritative POSTED JournalEntryLine totals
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
    jel."accountId",
    SUM(jel."debit") AS sum_debit,
    SUM(jel."credit") AS sum_credit
  FROM "JournalEntryLine" jel
  JOIN "JournalEntry" je ON je."id" = jel."journalEntryId"
  WHERE je."status" = 'POSTED'
  GROUP BY jel."accountId"
) gl
WHERE acc."id" = gl."accountId";
