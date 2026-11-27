-- ==============================================================================
-- GCM Smart ERP3 - Automated Data Repair & Mathematical Reconciliation
-- Target: PostgreSQL 15+ Cluster (Production)
-- Purpose: Auto-heal missing links, orphan records, and rounding discrepancies
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. RECONCILE MISSING SMR HEADERS & LINKAGES FOR PURCHASE ORDERS
-- ------------------------------------------------------------------------------

-- 1.1 Create synthetic SMR headers for any POs that still lack a valid requisition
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
    'smr-auto-healed-' || po."id",
    'SMR-HEALED-' || po."code",
    po."projectId",
    CASE 
        WHEN po."status" IN ('FULLY_RECEIVED', 'ORDERED') THEN 'PO_CREATED'
        WHEN po."status" = 'APPROVED' THEN 'APPROVED'
        ELSE 'DRAFT'
    END,
    'SYSTEM_REPAIR_JOB',
    po."createdAt",
    'Automated repair generated to restore missing SMR linkage for PO ' || po."code",
    po."createdAt",
    CURRENT_TIMESTAMP
FROM "PurchaseOrder" po
WHERE (po."requisitionId" IS NULL 
       OR NOT EXISTS (SELECT 1 FROM "SiteMaterialRequisition" smr WHERE smr."id" = po."requisitionId"))
  AND po."projectId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "SiteMaterialRequisition" 
      WHERE "id" = 'smr-auto-healed-' || po."id"
  );

-- Link healed SMR headers to target POs
UPDATE "PurchaseOrder" po
SET "requisitionId" = 'smr-auto-healed-' || po."id"
WHERE (po."requisitionId" IS NULL 
       OR NOT EXISTS (SELECT 1 FROM "SiteMaterialRequisition" smr WHERE smr."id" = po."requisitionId"))
  AND EXISTS (
      SELECT 1 FROM "SiteMaterialRequisition" smr 
      WHERE smr."id" = 'smr-auto-healed-' || po."id"
  );

-- ------------------------------------------------------------------------------
-- 2. RECONCILE MISSING SMR ITEMS & LINKAGES FOR PO ITEMS
-- ------------------------------------------------------------------------------

-- 2.1 Create SMR line items for any PoItem missing an SMR item reference
INSERT INTO "SiteMaterialRequisitionItem" (
    "id",
    "requisitionId",
    "description",
    "quantity",
    "unit",
    "estimatedCost"
)
SELECT 
    'smri-auto-healed-' || poi."id",
    po."requisitionId",
    poi."description",
    poi."quantity",
    'PCS',
    ROUND((poi."quantity" * poi."unitPrice")::numeric, 2)
FROM "PoItem" poi
JOIN "PurchaseOrder" po ON poi."poId" = po."id"
WHERE (poi."requisitionItemId" IS NULL 
       OR NOT EXISTS (SELECT 1 FROM "SiteMaterialRequisitionItem" smri WHERE smri."id" = poi."requisitionItemId"))
  AND po."requisitionId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "SiteMaterialRequisitionItem" smri 
      WHERE smri."id" = 'smri-auto-healed-' || poi."id"
  );

-- Link healed SMR item lines back to PoItems
UPDATE "PoItem" poi
SET "requisitionItemId" = 'smri-auto-healed-' || poi."id"
WHERE (poi."requisitionItemId" IS NULL 
       OR NOT EXISTS (SELECT 1 FROM "SiteMaterialRequisitionItem" smri WHERE smri."id" = poi."requisitionItemId"))
  AND EXISTS (
      SELECT 1 FROM "SiteMaterialRequisitionItem" smri 
      WHERE smri."id" = 'smri-auto-healed-' || poi."id"
  );

-- ------------------------------------------------------------------------------
-- 3. REPAIR VENDOR BILL MATHEMATICS & LINE TOTALS
-- ------------------------------------------------------------------------------

-- 3.1 Synchronize VendorBillItem totalExVat to standard 2-decimal precision
UPDATE "VendorBillItem"
SET "totalExVat" = ROUND(("quantityBilled" * "unitPrice")::numeric, 2)
WHERE ABS("totalExVat" - ROUND(("quantityBilled" * "unitPrice")::numeric, 2)) > 0.001;

-- 3.2 Align VendorBill headers to sum of lines and enforce SOCPA 15% VAT split
WITH line_aggregates AS (
    SELECT 
        "billId",
        ROUND(SUM("totalExVat")::numeric, 2) AS calculated_subtotal
    FROM "VendorBillItem"
    GROUP BY "billId"
)
UPDATE "VendorBill" vb
SET 
    "subtotal" = la.calculated_subtotal,
    "vatAmount" = ROUND((la.calculated_subtotal * 0.15)::numeric, 2),
    "totalAmount" = la.calculated_subtotal + ROUND((la.calculated_subtotal * 0.15)::numeric, 2),
    "updatedAt" = CURRENT_TIMESTAMP
FROM line_aggregates la
WHERE vb."id" = la."billId"
  AND (
      ABS(vb."subtotal" - la.calculated_subtotal) > 0.01
      OR ABS(vb."totalAmount" - (la.calculated_subtotal + ROUND((la.calculated_subtotal * 0.15)::numeric, 2))) > 0.01
  );

-- ------------------------------------------------------------------------------
-- 4. REPAIR INVOICE REQUEST IPC MATHEMATICS
-- ------------------------------------------------------------------------------

-- 4.1 Enforce currentWorkVal = cumulativeWorkVal - previousWorkVal
UPDATE "InvoiceRequest"
SET 
    "currentWorkVal" = ROUND(("cumulativeWorkVal" - "previousWorkVal")::numeric, 2)
WHERE "cumulativeWorkVal" > 0 
  AND ABS("currentWorkVal" - ("cumulativeWorkVal" - "previousWorkVal")) > 0.01;

-- 4.2 Enforce contractual 10% retention, deductions, and net payable calculations
UPDATE "InvoiceRequest"
SET 
    "retentionDeducted" = ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2),
    "netPayable" = ROUND(("currentWorkVal" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2) - "advanceDeducted")::numeric, 2),
    "amount" = ROUND(("currentWorkVal" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2) - "advanceDeducted")::numeric, 2),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "currentWorkVal" > 0 
  AND (
      ABS("retentionDeducted" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2)) > 0.01
      OR ABS("netPayable" - ROUND(("currentWorkVal" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2) - "advanceDeducted")::numeric, 2)) > 0.01
  );

-- ------------------------------------------------------------------------------
-- 5. FINAL REPAIR CONFIRMATION AUDIT
-- ------------------------------------------------------------------------------

SELECT 
    'Repair Complete' AS operation,
    (SELECT COUNT(*) FROM "SiteMaterialRequisition" WHERE "requestedBy" = 'SYSTEM_REPAIR_JOB')::int AS healed_smr_count,
    (SELECT COUNT(*) FROM "SiteMaterialRequisitionItem" WHERE "id" LIKE 'smri-auto-healed-%')::int AS healed_smr_items_count,
    CURRENT_TIMESTAMP AS executed_at;

COMMIT;
