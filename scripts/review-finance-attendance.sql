-- PostgreSQL M42+. Read-only exception candidates, never automatic adjustments.
WITH sources(kind, id, bank, amount, journal) AS (
  SELECT 'PAYMENT', id, "bankAccountId", amount, NULL::text FROM "Payment"
  UNION ALL SELECT 'VENDOR_BILL_PAYMENT', id, "bankAccountId", -"totalAmount", NULL
    FROM "VendorBill" WHERE status='PAID'
  UNION ALL SELECT 'PAYROLL_BATCH', id, "paymentBankAccountId", -"totalAmount", "paymentJournalEntryId"
    FROM "PayrollBatch" WHERE status='PAID' AND "totalAmount">0
), receipts AS (
  SELECT id, count(*) OVER (PARTITION BY "invoiceId", round(amount::numeric,2),
    "paymentDate"::date, coalesce(trim(reference),'')) AS copies FROM "Payment"
)
SELECT 'REVIEW_SIMILAR_RECEIPTS' AS reason, 'PAYMENT' AS source, id FROM receipts WHERE copies>1
UNION ALL
SELECT 'VERIFY_PAYMENT_CHANNEL', kind, id FROM sources WHERE bank IS NULL
UNION ALL
SELECT 'VERIFY_BANK_POSTING', s.kind, s.id FROM sources s
LEFT JOIN "BankAccount" b ON b.id=s.bank
LEFT JOIN "JournalEntry" j ON j.status='POSTED' AND
  (CASE WHEN s.kind='PAYROLL_BATCH' THEN j.id=s.journal
    ELSE j."referenceType"=s.kind AND j."referenceId"=s.id END)
LEFT JOIN "JournalEntryLine" l ON l."journalEntryId"=j.id AND l."accountId"=b."glAccountId"
WHERE s.bank IS NOT NULL GROUP BY s.kind,s.id,s.amount
HAVING count(DISTINCT j.id)<>1 OR round(sum(l.debit-l.credit)::numeric,2) IS DISTINCT FROM round(s.amount::numeric,2)
UNION ALL
SELECT 'VERIFY_PLACEMENT','ATTENDANCE',a.id FROM "Attendance" a
WHERE a.deployment_group_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "DeploymentGroup" g
  JOIN "DeploymentGroupWorker" m ON m.deployment_group_id=g.id
  JOIN "WorkerAssignment" w ON w.id=m.worker_assignment_id AND w.deployment_group_id=g.id
  WHERE g.id=a.deployment_group_id AND m.worker_id=a.worker_id AND w.worker_id=a.worker_id
    AND w.id=a.worker_assignment_id AND w.manpower_requirement_id=g.manpower_requirement_id
    AND a.work_date::date>=greatest(g.start_date,m.start_date,w.start_date)::date
    AND a.work_date::date<=coalesce(least(g.actual_end_date,m.end_date,m.released_at,w.end_date)::date,'infinity'::date)
)
UNION ALL
SELECT 'VERIFY_ACTIVE_ROSTER','CREW',g.id FROM "DeploymentGroup" g
WHERE g.status='ACTIVE' AND (g.actual_end_date IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM "DeploymentGroupWorker" m WHERE m.deployment_group_id=g.id AND m.status='ACTIVE'
))
ORDER BY 1,2,3;
