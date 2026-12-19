BEGIN;
ALTER TABLE "Project" DROP CONSTRAINT IF EXISTS "Project_status_check";
ALTER TABLE "Project" ADD CONSTRAINT "Project_status_check" CHECK ("status" IN ('DRAFT', 'PLANNING', 'ACTIVE', 'IN_PROGRESS', 'ON_HOLD', 'SUSPENDED', 'COMPLETED', 'CLOSED', 'CANCELLED', 'PLANNED', 'NOT_STARTED', 'CLOSING', 'ARCHIVED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "Project" VALIDATE CONSTRAINT "Project_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing Project rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "InvoiceRequest" DROP CONSTRAINT IF EXISTS "InvoiceRequest_status_check";
ALTER TABLE "InvoiceRequest" ADD CONSTRAINT "InvoiceRequest_status_check" CHECK ("status" IN ('DRAFT', 'PENDING', 'SUBMITTED', 'APPROVED', 'CERTIFIED', 'REJECTED', 'INVOICED', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "InvoiceRequest" VALIDATE CONSTRAINT "InvoiceRequest_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing InvoiceRequest rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "Milestone" DROP CONSTRAINT IF EXISTS "Milestone_status_check";
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_status_check" CHECK ("status" IN ('NOT_STARTED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'APPROVED', 'ON_HOLD', 'REJECTED', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "Milestone" VALIDATE CONSTRAINT "Milestone_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing Milestone rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "ProjectAmendment" DROP CONSTRAINT IF EXISTS "ProjectAmendment_status_check";
ALTER TABLE "ProjectAmendment" ADD CONSTRAINT "ProjectAmendment_status_check" CHECK ("status" IN ('DRAFT', 'PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "ProjectAmendment" VALIDATE CONSTRAINT "ProjectAmendment_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing ProjectAmendment rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "Subcontract" DROP CONSTRAINT IF EXISTS "Subcontract_status_check";
ALTER TABLE "Subcontract" ADD CONSTRAINT "Subcontract_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'TERMINATED', 'CLOSED', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "Subcontract" VALIDATE CONSTRAINT "Subcontract_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing Subcontract rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "SubcontractIpc" DROP CONSTRAINT IF EXISTS "SubcontractIpc_status_check";
ALTER TABLE "SubcontractIpc" ADD CONSTRAINT "SubcontractIpc_status_check" CHECK ("status" IN ('DRAFT', 'PENDING', 'SUBMITTED', 'APPROVED', 'CERTIFIED', 'REJECTED', 'PAID', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "SubcontractIpc" VALIDATE CONSTRAINT "SubcontractIpc_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing SubcontractIpc rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "SubcontractBackcharge" DROP CONSTRAINT IF EXISTS "SubcontractBackcharge_status_check";
ALTER TABLE "SubcontractBackcharge" ADD CONSTRAINT "SubcontractBackcharge_status_check" CHECK ("status" IN ('OPEN', 'PENDING', 'APPROVED', 'DEDUCTED', 'WAIVED', 'CANCELLED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "SubcontractBackcharge" VALIDATE CONSTRAINT "SubcontractBackcharge_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing SubcontractBackcharge rows with docs/sql/status-vocabulary-audit.sql';
END $$;
ALTER TABLE "ProjectRequisition" DROP CONSTRAINT IF EXISTS "ProjectRequisition_status_check";
ALTER TABLE "ProjectRequisition" ADD CONSTRAINT "ProjectRequisition_status_check" CHECK ("status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PARTIALLY_DISPATCHED', 'DISPATCHED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'CLOSED', 'CANCELLED', 'ACCEPTED')) NOT VALID;
DO $$ BEGIN
  ALTER TABLE "ProjectRequisition" VALIDATE CONSTRAINT "ProjectRequisition_status_check";
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Review existing ProjectRequisition rows with docs/sql/status-vocabulary-audit.sql';
END $$;
UPDATE "EquipmentFuelLog" SET status = CASE WHEN notes LIKE '%[REVERSED%' THEN 'REVERSED' ELSE 'APPROVED' END
WHERE status = 'PENDING' AND "journalEntryId" IS NOT NULL;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastFailedLoginAt" TIMESTAMP(3);


ALTER TABLE "PayrollBatch" ADD COLUMN "legacyBackfilled" BOOLEAN;
ALTER TABLE "PurchaseOrder" ADD COLUMN "createdById" TEXT;

-- Only structured audit events tied to a real user can establish authorship.
UPDATE "PayrollBatch" b SET "approvedByUserId" = a."actorId", "legacyBackfilled" = TRUE
FROM (SELECT DISTINCT ON ("entityId") "entityId", "actorId", action FROM "AuditLog"
      WHERE entity = 'PayrollBatch' AND upper(action) IN ('APPROVE','REJECT','REOPEN')
      ORDER BY "entityId", "createdAt" DESC, id DESC) a
WHERE upper(a.action) = 'APPROVE' AND b.id = a."entityId" AND b.status IN ('APPROVED','PAID') AND b."approvedByUserId" IS NULL
AND EXISTS (SELECT 1 FROM "User" u WHERE u.id = a."actorId");

UPDATE "PurchaseOrder" p SET "createdById" = a."actorId"
FROM (SELECT DISTINCT ON ("entityId") "entityId", "actorId" FROM "AuditLog"
      WHERE entity = 'PurchaseOrder' AND upper(action) = 'CREATE'
      ORDER BY "entityId", "createdAt", id) a
WHERE p.id = a."entityId" AND p."createdById" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "VendorBill" GROUP BY lower(trim("supplierName")), lower(trim("vendorBillNo")) HAVING count(*) > 1) THEN
    RAISE NOTICE 'Duplicate supplier bill numbers found; resolve before creating supplier_bill_number_unique';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS supplier_bill_number_unique ON "VendorBill" (lower(trim("supplierName")), lower(trim("vendorBillNo")));
  END IF;
END $$;
COMMIT;
