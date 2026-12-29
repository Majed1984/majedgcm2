-- M56: Close the AFTER INSERT gap for POSTED JournalEntry rows with zero lines
-- and add nullable quarantine review/resolution columns to JournalBalanceException.
-- Never modifies M1..M55 and never deletes existing quarantine rows.

BEGIN;

ALTER TABLE "JournalBalanceException"
  ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "resolvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "resolutionNote" TEXT;

-- Quarantine any pre-existing POSTED entries that currently have zero lines or remain unbalanced
-- before activating the AFTER INSERT constraint trigger (idempotent; never deletes rows).
INSERT INTO "JournalBalanceException" ("journalEntryId", "code", "totalDebit", "totalCredit", "lineCount")
SELECT
  je."id",
  je."code",
  COALESCE(SUM(jl."debit"), 0)::DOUBLE PRECISION AS "totalDebit",
  COALESCE(SUM(jl."credit"), 0)::DOUBLE PRECISION AS "totalCredit",
  COUNT(jl."id")::INTEGER AS "lineCount"
FROM "JournalEntry" je
LEFT JOIN "JournalEntryLine" jl ON jl."journalEntryId" = je."id"
WHERE je."status" = 'POSTED'
GROUP BY je."id", je."code"
HAVING COUNT(jl."id") = 0
    OR ABS(COALESCE(SUM(jl."debit"), 0) - COALESCE(SUM(jl."credit"), 0)) > 0.005
ON CONFLICT ("journalEntryId") DO NOTHING;

-- Enforce double-entry balance (and >= 1 line) on commit for newly inserted POSTED JournalEntry rows.
-- Calls the existing M55 trigger function enforce_posted_journal_balance() -> check_posted_journal_entry_balance(NEW."id"),
-- which keeps the exemption for IDs recorded in "JournalBalanceException".
DROP TRIGGER IF EXISTS trg_enforce_posted_journal_insert_balance ON "JournalEntry";
CREATE CONSTRAINT TRIGGER trg_enforce_posted_journal_insert_balance
AFTER INSERT ON "JournalEntry"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (NEW."status" = 'POSTED')
EXECUTE FUNCTION enforce_posted_journal_balance();

COMMIT;
