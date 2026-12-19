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

-- Report-only run on disposable SQLite seed, no --accept-current. 6 batches, 120 unverified, 0 writes.
-- batch_id,payslip_id,identity_review
-- "c50ca945-ebf8-430f-803f-b2c4aad942fb","2af75d6c-3993-4171-84a9-2aebb27fe613","UNVERIFIED"
-- "c50ca945-ebf8-430f-803f-b2c4aad942fb","7ef2a8cb-6f2e-4650-b31a-21d51b870885","UNVERIFIED"
-- "c50ca945-ebf8-430f-803f-b2c4aad942fb","08183b1f-7ef4-4a70-aa3c-69c5421c8f13","UNVERIFIED"
