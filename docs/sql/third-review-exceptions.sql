-- Operator report for the release candidate. Run after M51 on a protected PostgreSQL copy.
BEGIN READ ONLY;
-- Finance must decide each account individually. A zero limit is not unlimited.
SELECT id, code, name, "creditLimit", "creditUnlimited"
FROM "Client" WHERE "creditLimit" = 0 AND "creditUnlimited" IS NOT TRUE ORDER BY code;

-- Verify both conditional indexes exist before allowing writes.
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema()
AND indexname IN ('Proposal_rfqId_unique_nonnull_idx','supplier_bill_number_unique');
SELECT "rfqId", count(*) FROM "Proposal" WHERE "rfqId" IS NOT NULL GROUP BY "rfqId" HAVING count(*)>1;
SELECT lower(trim("supplierName")), lower(trim("vendorBillNo")), count(*)
FROM "VendorBill" GROUP BY 1,2 HAVING count(*)>1;
SELECT code, status FROM "VendorBill" WHERE "submittedById" IS NULL AND status = 'DISCREPANCY';
SELECT code, status FROM "PurchaseOrder" WHERE "createdById" IS NULL AND "totalAmount" >= 50000;
SELECT code, status FROM "PayrollBatch"
WHERE status IN ('APPROVED','PAID') AND ("approvedByUserId" IS NULL OR "approvedByUserId" = 'LEGACY_BACKFILL'
  OR (status = 'PAID' AND ("paidByUserId" IS NULL OR "paidByUserId" = 'LEGACY_BACKFILL')));
SELECT conrelid::regclass, conname FROM pg_constraint WHERE contype = 'c'
AND connamespace = current_schema()::regnamespace AND NOT convalidated;
COMMIT;
