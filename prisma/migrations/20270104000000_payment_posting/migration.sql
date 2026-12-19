BEGIN;
ALTER TABLE "Payment" ADD COLUMN "journalEntryId" TEXT REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Payment_journalEntryId_key" ON "Payment"("journalEntryId");
WITH candidates AS (
 SELECT p.id, j.id AS journal FROM "Payment" p
 JOIN "JournalEntry" j ON j."referenceType"='PAYMENT' AND j."referenceId"=p.id
 WHERE j.status IN ('POSTED','REVERSED')
 UNION
 SELECT p.id, j.id FROM "Payment" p
 JOIN "PostDatedCheque" c ON c."paymentId"=p.id
 JOIN "JournalEntry" j ON j."referenceType"='PDC_CLEAR' AND j."referenceId"=c.id
 WHERE (c."clearedJvId" IS NULL OR c."clearedJvId"=j.id) AND j.status IN ('POSTED','REVERSED')
), matched AS (SELECT id,min(journal) AS journal FROM candidates GROUP BY id HAVING count(*)=1)
UPDATE "Payment" p SET "journalEntryId"=m.journal FROM matched m WHERE p.id=m.id;
COMMIT;
