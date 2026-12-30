-- M63: Landed cost charges on PO/GRN and GRN item landed-cost ledger (Trading Workflow Group 2)

ALTER TABLE "Material"
    ADD COLUMN IF NOT EXISTS "weightKg" DOUBLE PRECISION;

ALTER TABLE "PoItem"
    ADD COLUMN IF NOT EXISTS "weightKg" DOUBLE PRECISION;

ALTER TABLE "Grn"
    ADD COLUMN IF NOT EXISTS "warehouseId" TEXT,
    ADD COLUMN IF NOT EXISTS "totalGoodsValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "totalChargesValue" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "Grn_warehouseId_idx" ON "Grn"("warehouseId");

CREATE TABLE IF NOT EXISTS "GrnItem" (
    "id" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,
    "poItemId" TEXT NOT NULL,
    "materialId" TEXT,
    "warehouseId" TEXT,
    "receivedQuantity" DOUBLE PRECISION NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "allocatedCharges" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "landedUnitCost" DOUBLE PRECISION NOT NULL,
    "totalLandedValue" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrnItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "GrnItem_grnId_idx" ON "GrnItem"("grnId");
CREATE INDEX IF NOT EXISTS "GrnItem_poItemId_idx" ON "GrnItem"("poItemId");
CREATE INDEX IF NOT EXISTS "GrnItem_materialId_idx" ON "GrnItem"("materialId");
CREATE INDEX IF NOT EXISTS "GrnItem_warehouseId_idx" ON "GrnItem"("warehouseId");

CREATE TABLE IF NOT EXISTS "PurchaseOrderCharge" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "chargeType" TEXT NOT NULL,
    "description" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "allocationBasis" TEXT NOT NULL DEFAULT 'VALUE',
    "supplierId" TEXT,
    "invoiceRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "allocatedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "allocatedVatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PurchaseOrderCharge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PurchaseOrderCharge_purchaseOrderId_idx" ON "PurchaseOrderCharge"("purchaseOrderId");
CREATE INDEX IF NOT EXISTS "PurchaseOrderCharge_supplierId_idx" ON "PurchaseOrderCharge"("supplierId");
CREATE INDEX IF NOT EXISTS "PurchaseOrderCharge_status_idx" ON "PurchaseOrderCharge"("status");

CREATE TABLE IF NOT EXISTS "GrnCharge" (
    "id" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "chargeType" TEXT NOT NULL,
    "description" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "allocationBasis" TEXT NOT NULL DEFAULT 'VALUE',
    "supplierId" TEXT,
    "invoiceRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "isLateAdjustment" BOOLEAN NOT NULL DEFAULT FALSE,
    "capitalizedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "expensedCogsAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrnCharge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "GrnCharge_grnId_idx" ON "GrnCharge"("grnId");
CREATE INDEX IF NOT EXISTS "GrnCharge_purchaseOrderId_idx" ON "GrnCharge"("purchaseOrderId");
CREATE INDEX IF NOT EXISTS "GrnCharge_supplierId_idx" ON "GrnCharge"("supplierId");
CREATE INDEX IF NOT EXISTS "GrnCharge_status_idx" ON "GrnCharge"("status");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Grn_warehouseId_fkey') THEN
        ALTER TABLE "Grn"
            ADD CONSTRAINT "Grn_warehouseId_fkey"
            FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnItem_grnId_fkey') THEN
        ALTER TABLE "GrnItem"
            ADD CONSTRAINT "GrnItem_grnId_fkey"
            FOREIGN KEY ("grnId") REFERENCES "Grn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnItem_poItemId_fkey') THEN
        ALTER TABLE "GrnItem"
            ADD CONSTRAINT "GrnItem_poItemId_fkey"
            FOREIGN KEY ("poItemId") REFERENCES "PoItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnItem_materialId_fkey') THEN
        ALTER TABLE "GrnItem"
            ADD CONSTRAINT "GrnItem_materialId_fkey"
            FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnItem_warehouseId_fkey') THEN
        ALTER TABLE "GrnItem"
            ADD CONSTRAINT "GrnItem_warehouseId_fkey"
            FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrderCharge_purchaseOrderId_fkey') THEN
        ALTER TABLE "PurchaseOrderCharge"
            ADD CONSTRAINT "PurchaseOrderCharge_purchaseOrderId_fkey"
            FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrderCharge_supplierId_fkey') THEN
        ALTER TABLE "PurchaseOrderCharge"
            ADD CONSTRAINT "PurchaseOrderCharge_supplierId_fkey"
            FOREIGN KEY ("supplierId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnCharge_grnId_fkey') THEN
        ALTER TABLE "GrnCharge"
            ADD CONSTRAINT "GrnCharge_grnId_fkey"
            FOREIGN KEY ("grnId") REFERENCES "Grn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnCharge_purchaseOrderId_fkey') THEN
        ALTER TABLE "GrnCharge"
            ADD CONSTRAINT "GrnCharge_purchaseOrderId_fkey"
            FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnCharge_supplierId_fkey') THEN
        ALTER TABLE "GrnCharge"
            ADD CONSTRAINT "GrnCharge_supplierId_fkey"
            FOREIGN KEY ("supplierId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
