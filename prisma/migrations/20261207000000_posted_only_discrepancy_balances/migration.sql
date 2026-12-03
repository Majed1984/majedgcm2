-- Forward-only Option B: do not delete, rewrite, or post quarantined journal evidence.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE "JournalEntry", "JournalEntryLine", "Account" IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE posted_balance_alignment ON COMMIT DROP AS
SELECT a.id, a.balance AS before_balance,
  ROUND(COALESCE(SUM(CASE WHEN j.status='POSTED' THEN
    CASE WHEN a.type IN ('ASSET','EXPENSE') THEN l.debit-l.credit ELSE l.credit-l.debit END ELSE 0 END),0)::numeric,2)::double precision AS after_balance
FROM "Account" a LEFT JOIN "JournalEntryLine" l ON l."accountId"=a.id
LEFT JOIN "JournalEntry" j ON j.id=l."journalEntryId"
WHERE EXISTS (SELECT 1 FROM "JournalEntryLine" ql JOIN "JournalEntry" qj ON qj.id=ql."journalEntryId"
  WHERE ql."accountId"=a.id AND (qj.status='DISCREPANCY_REVIEW' OR qj."referenceType" LIKE 'DISCREPANCY\_%' ESCAPE '\'))
GROUP BY a.id, a.balance, a.type;
INSERT INTO "AuditLog" (id,code,action,entity,"entityId",details,"createdAt")
SELECT 'posted-balance-'||id, 'AUD-POSTED-BALANCE-'||id, 'ACCOUNT_BALANCE_RECONCILED','Account',id,
  json_build_object('policy','POSTED_ONLY','before',before_balance,'after',after_balance,'journalEvidenceRetained',true,'source','M24')::text,NOW()
FROM posted_balance_alignment WHERE ABS(before_balance-after_balance)>0.001;
UPDATE "Account" a SET balance=p.after_balance FROM posted_balance_alignment p
WHERE a.id=p.id AND ABS(p.before_balance-p.after_balance)>0.001;
COMMIT;
