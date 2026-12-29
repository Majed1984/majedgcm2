-- M57: Enforce double-entry balance on resolved JournalBalanceException entries.
-- Replaces check_posted_journal_entry_balance so the quarantine exemption applies
-- ONLY while "resolvedAt" IS NULL. Existing deferred constraint triggers remain intact.
-- Never modifies M1..M56 and never drops triggers.

BEGIN;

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

  -- Skip quarantined entries ONLY while unresolved ("resolvedAt" IS NULL)
  IF EXISTS (
    SELECT 1
    FROM "JournalBalanceException"
    WHERE "journalEntryId" = p_entry_id
      AND "resolvedAt" IS NULL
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

COMMIT;
