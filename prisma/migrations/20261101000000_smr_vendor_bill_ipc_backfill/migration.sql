-- ==============================================================================
-- GCM Smart ERP3 - Database Migration & Safe Data Backfill
-- Target: PostgreSQL 15+ Cluster (Production)
-- Purpose: Introduce SiteMaterialRequisition, VendorBill, IPC fields, and backfill
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. EXTEND EXISTING TABLES
-- ------------------------------------------------------------------------------

-- 1.1 Add requisition reference to PurchaseOrder if not already present
ALTER TABLE "PurchaseOrder" 
ADD COLUMN IF NOT EXISTS "requisitionId" TEXT;

-- 1.2 Add requisition item reference to PoItem
ALTER TABLE "PoItem" 
ADD COLUMN IF NOT EXISTS "requisitionItemId" TEXT;

-- 1.3 Add Cumulative IPC Progress Claim fields to InvoiceRequest
ALTER TABLE "InvoiceRequest"
ADD COLUMN IF NOT EXISTS "cumulativeWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "previousWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "currentWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "retentionRate" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
ADD COLUMN IF NOT EXISTS "retentionDeducted" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "advanceDeducted" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "netPayable" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- ------------------------------------------------------------------------------
-- 2. CREATE NEW RELATIONAL TABLES
-- ------------------------------------------------------------------------------

-- 2.1 Site Material Requisition (SMR Header)
CREATE TABLE IF NOT EXISTS "SiteMaterialRequisition" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "stageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "requestedBy" TEXT NOT NULL,
    "requiredDate" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteMaterialRequisition_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SiteMaterialRequisition_code_key" 
ON "SiteMaterialRequisition"("code");

-- 2.2 Site Material Requisition Items (SMR Lines)
CREATE TABLE IF NOT EXISTS "SiteMaterialRequisitionItem" (
    "id" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "materialId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    CONSTRAINT "SiteMaterialRequisitionItem_pkey" PRIMARY KEY ("id")
);

-- 2.3 Vendor Bill (Supplier Invoice Header for 3-Way Matching)
CREATE TABLE IF NOT EXISTS "VendorBill" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "vendorBillNo" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "projectId" TEXT,
    "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING_MATCH',
    "matchingStatus" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "matchNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VendorBill_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "VendorBill_code_key" 
ON "VendorBill"("code");

-- 2.4 Vendor Bill Items (Supplier Invoice Lines)
CREATE TABLE IF NOT EXISTS "VendorBillItem" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "poItemId" TEXT NOT NULL,
    "quantityBilled" DOUBLE PRECISION NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "totalExVat" DOUBLE PRECISION NOT NULL,
    CONSTRAINT "VendorBillItem_pkey" PRIMARY KEY ("id")
);

-- ------------------------------------------------------------------------------
-- 3. ESTABLISH FOREIGN KEY CONSTRAINTS
-- ------------------------------------------------------------------------------

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteMaterialRequisition_projectId_fkey') THEN
        ALTER TABLE "SiteMaterialRequisition"
        ADD CONSTRAINT "SiteMaterialRequisition_projectId_fkey"
        FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteMaterialRequisition_stageId_fkey') THEN
        ALTER TABLE "SiteMaterialRequisition"
        ADD CONSTRAINT "SiteMaterialRequisition_stageId_fkey"
        FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteMaterialRequisitionItem_requisitionId_fkey') THEN
        ALTER TABLE "SiteMaterialRequisitionItem"
        ADD CONSTRAINT "SiteMaterialRequisitionItem_requisitionId_fkey"
        FOREIGN KEY ("requisitionId") REFERENCES "SiteMaterialRequisition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteMaterialRequisitionItem_materialId_fkey') THEN
        ALTER TABLE "SiteMaterialRequisitionItem"
        ADD CONSTRAINT "SiteMaterialRequisitionItem_materialId_fkey"
        FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrder_requisitionId_fkey') THEN
        ALTER TABLE "PurchaseOrder"
        ADD CONSTRAINT "PurchaseOrder_requisitionId_fkey"
        FOREIGN KEY ("requisitionId") REFERENCES "SiteMaterialRequisition"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PoItem_requisitionItemId_fkey') THEN
        ALTER TABLE "PoItem"
        ADD CONSTRAINT "PoItem_requisitionItemId_fkey"
        FOREIGN KEY ("requisitionItemId") REFERENCES "SiteMaterialRequisitionItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VendorBill_poId_fkey') THEN
        ALTER TABLE "VendorBill"
        ADD CONSTRAINT "VendorBill_poId_fkey"
        FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VendorBillItem_billId_fkey') THEN
        ALTER TABLE "VendorBillItem"
        ADD CONSTRAINT "VendorBillItem_billId_fkey"
        FOREIGN KEY ("billId") REFERENCES "VendorBill"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VendorBillItem_poItemId_fkey') THEN
        ALTER TABLE "VendorBillItem"
        ADD CONSTRAINT "VendorBillItem_poItemId_fkey"
        FOREIGN KEY ("poItemId") REFERENCES "PoItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. IDEMPOTENT DATA BACKFILLS
-- ------------------------------------------------------------------------------

-- 4.1 Backfill legacy InvoiceRequest records with baseline cumulative numbers
UPDATE "InvoiceRequest"
SET 
    "currentWorkVal" = CASE WHEN "currentWorkVal" = 0 THEN "amount" ELSE "currentWorkVal" END,
    "cumulativeWorkVal" = CASE WHEN "cumulativeWorkVal" = 0 THEN "amount" ELSE "cumulativeWorkVal" END,
    "previousWorkVal" = CASE WHEN "previousWorkVal" = 0 THEN 0 ELSE "previousWorkVal" END,
    "retentionDeducted" = CASE WHEN "retentionDeducted" = 0 THEN ROUND(("amount" * 0.10)::numeric, 2) ELSE "retentionDeducted" END,
    "netPayable" = CASE WHEN "netPayable" = 0 THEN ROUND(("amount" * 0.90)::numeric, 2) ELSE "netPayable" END
WHERE "amount" > 0 AND "currentWorkVal" = 0;

-- 4.2 Synthesize parent SMRs ONLY for pre-existing PurchaseOrders with a known projectId.
--     Ambiguous/unlinked POs (projectId IS NULL) are preserved untouched for manual review.
INSERT INTO "SiteMaterialRequisition" (
    "id", 
    "code", 
    "projectId", 
    "status", 
    "requestedBy", 
    "requiredDate", 
    "notes", 
    "createdAt", 
    "updatedAt"
)
SELECT 
    'smr-legacy-' || po."id",
    'SMR-LEGACY-' || po."code",
    po."projectId",
    'PO_CREATED',
    'SYSTEM_MIGRATION',
    po."createdAt",
    'Automated baseline backfill generated for historical PO ' || po."code",
    po."createdAt",
    po."updatedAt"
FROM "PurchaseOrder" po
WHERE po."requisitionId" IS NULL
  AND po."projectId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "SiteMaterialRequisition" 
      WHERE "id" = 'smr-legacy-' || po."id"
  );

-- Link synthesized SMRs back to PurchaseOrders (never arbitrarily overwrite null projectId)
UPDATE "PurchaseOrder" po
SET 
    "requisitionId" = 'smr-legacy-' || po."id"
WHERE po."requisitionId" IS NULL 
  AND po."projectId" IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM "SiteMaterialRequisition" 
      WHERE "id" = 'smr-legacy-' || po."id"
  );

-- 4.3 Synthesize SMR Line Items from PoItem records
INSERT INTO "SiteMaterialRequisitionItem" (
    "id",
    "requisitionId",
    "description",
    "quantity",
    "unit",
    "estimatedCost"
)
SELECT 
    'smri-legacy-' || poi."id",
    po."requisitionId",
    poi."description",
    poi."quantity",
    'PCS',
    ROUND((poi."quantity" * poi."unitPrice")::numeric, 2)
FROM "PoItem" poi
JOIN "PurchaseOrder" po ON poi."poId" = po."id"
WHERE poi."requisitionItemId" IS NULL
  AND po."requisitionId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "SiteMaterialRequisitionItem" 
      WHERE "id" = 'smri-legacy-' || poi."id"
  );

-- Link synthesized SMR items back to PoItem
UPDATE "PoItem" poi
SET "requisitionItemId" = 'smri-legacy-' || poi."id"
WHERE poi."requisitionItemId" IS NULL
  AND EXISTS (
      SELECT 1 FROM "SiteMaterialRequisitionItem" 
      WHERE "id" = 'smri-legacy-' || poi."id"
  );

-- 4.4 Synthesize historical VendorBills ONLY for FULLY_RECEIVED Purchase Orders
--     Never create automatic payables for unreceived ('ORDERED') purchase orders.
INSERT INTO "VendorBill" (
    "id",
    "code",
    "vendorBillNo",
    "supplierName",
    "poId",
    "projectId",
    "subtotal",
    "vatAmount",
    "totalAmount",
    "status",
    "matchingStatus",
    "matchNotes",
    "createdAt",
    "updatedAt"
)
SELECT
    'bill-legacy-' || po."id",
    'BILL-HIST-' || po."code",
    'INV-LEGACY-' || po."code",
    po."supplierName",
    po."id",
    po."projectId",
    COALESCE(lines.subtotal, po."totalAmount"),
    ROUND((COALESCE(lines.subtotal, po."totalAmount") * 0.15)::numeric, 2),
    ROUND((COALESCE(lines.subtotal, po."totalAmount") * 1.15)::numeric, 2),
    'APPROVED',
    'MATCHED',
    'Historical backfill matching fully received orders',
    po."createdAt",
    po."updatedAt"
FROM "PurchaseOrder" po
LEFT JOIN (
    SELECT "poId", SUM(ROUND(("quantity" * "unitPrice")::numeric, 2)) as subtotal
    FROM "PoItem"
    GROUP BY "poId"
) lines ON lines."poId" = po."id"
WHERE po."status" = 'FULLY_RECEIVED'
  AND NOT EXISTS (
      SELECT 1 FROM "VendorBill" WHERE "poId" = po."id"
  );

-- Insert line items for the backfilled VendorBills (only for FULLY_RECEIVED POs)
INSERT INTO "VendorBillItem" (
    "id",
    "billId",
    "poItemId",
    "quantityBilled",
    "unitPrice",
    "totalExVat"
)
SELECT 
    'billitem-legacy-' || poi."id",
    'bill-legacy-' || poi."poId",
    poi."id",
    poi."quantity",
    poi."unitPrice",
    ROUND((poi."quantity" * poi."unitPrice")::numeric, 2)
FROM "PoItem" poi
JOIN "PurchaseOrder" po ON poi."poId" = po."id"
WHERE po."status" = 'FULLY_RECEIVED'
  AND EXISTS (
      SELECT 1 FROM "VendorBill" vb WHERE vb."id" = 'bill-legacy-' || poi."poId"
  )
  AND NOT EXISTS (
      SELECT 1 FROM "VendorBillItem" WHERE "id" = 'billitem-legacy-' || poi."id"
  );

-- Reconcile any existing VendorBills where subtotal does not match sum of line items
UPDATE "VendorBill" vb
SET 
    "subtotal" = lines.lines_subtotal,
    "vatAmount" = ROUND((lines.lines_subtotal * 0.15)::numeric, 2),
    "totalAmount" = ROUND((lines.lines_subtotal * 1.15)::numeric, 2)
FROM (
    SELECT "billId", SUM("totalExVat") AS lines_subtotal
    FROM "VendorBillItem"
    GROUP BY "billId"
) lines
WHERE vb."id" = lines."billId"
  AND (ABS(vb."subtotal" - lines.lines_subtotal) > 0.05 OR ABS(vb."subtotal" + vb."vatAmount" - vb."totalAmount") > 0.05);

COMMIT;
