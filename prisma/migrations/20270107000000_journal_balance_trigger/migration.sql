-- M55: Deferred PostgreSQL constraint trigger enforcing double-entry balance
-- (ABS(SUM(debit) - SUM(credit)) <= 0.005) on commit for POSTED JournalEntry records.
-- Non-POSTED entries are skipped, and any pre-existing unbalanced POSTED rows are
-- quarantined in "JournalBalanceException" so upgrades never fail on historical data.

BEGIN;

CREATE TABLE IF NOT EXISTS "JournalBalanceException" (
  "journalEntryId" TEXT PRIMARY KEY,
  "code" TEXT,
  "totalDebit" DOUBLE PRECISION NOT NULL,
  "totalCredit" DOUBLE PRECISION NOT NULL,
  "lineCount" INTEGER NOT NULL DEFAULT 0,
  "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Quarantine any pre-existing unbalanced POSTED journal entries before activating the trigger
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

CREATE OR REPLACE FUNCTION check_posted_journal_entry_balance(p_entry_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_status TEXT;
  v_code TEXT;
  v_debit DOUBLE PRECISION;
  v_credit DOUBLE PRECISION;
  v_count INTEGER;
BEGIN
  IF p_entry_id IS NULL THEN
    RETURN;
  END IF;

  SELECT "status", "code"
  INTO v_status, v_code
  FROM "JournalEntry"
  WHERE "id" = p_entry_id;

  -- Parent row removed (e.g. ON DELETE CASCADE) or non-POSTED entry: skip check
  IF NOT FOUND OR v_status <> 'POSTED' THEN
    RETURN;
  END IF;

  -- Skip historical entries explicitly recorded in the exception table at migration time
  IF EXISTS (
    SELECT 1
    FROM "JournalBalanceException"
    WHERE "journalEntryId" = p_entry_id
  ) THEN
    RETURN;
  END IF;

  SELECT
    COALESCE(SUM("debit"), 0)::DOUBLE PRECISION,
    COALESCE(SUM("credit"), 0)::DOUBLE PRECISION,
    COUNT(*)::INTEGER
  INTO v_debit, v_credit, v_count
  FROM "JournalEntryLine"
  WHERE "journalEntryId" = p_entry_id;

  IF v_count = 0 OR ABS(v_debit - v_credit) > 0.005 THEN
    RAISE EXCEPTION
      'Unbalanced POSTED JournalEntry % (%): SUM(debit)=% differs from SUM(credit)=% (lines=%)',
      COALESCE(v_code, p_entry_id), p_entry_id, v_debit, v_credit, v_count
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION enforce_posted_journal_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    PERFORM check_posted_journal_entry_balance(NEW."id");
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM check_posted_journal_entry_balance(OLD."journalEntryId");
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."journalEntryId" IS DISTINCT FROM NEW."journalEntryId" THEN
    PERFORM check_posted_journal_entry_balance(OLD."journalEntryId");
  END IF;

  PERFORM check_posted_journal_entry_balance(NEW."journalEntryId");
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_posted_journal_balance ON "JournalEntryLine";
CREATE CONSTRAINT TRIGGER trg_enforce_posted_journal_balance
AFTER INSERT OR UPDATE OR DELETE ON "JournalEntryLine"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_posted_journal_balance();

DROP TRIGGER IF EXISTS trg_enforce_posted_journal_status_balance ON "JournalEntry";
CREATE CONSTRAINT TRIGGER trg_enforce_posted_journal_status_balance
AFTER UPDATE OF "status" ON "JournalEntry"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status" AND NEW."status" = 'POSTED')
EXECUTE FUNCTION enforce_posted_journal_balance();

COMMIT;
