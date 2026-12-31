-- M67: Two-step Stock Transfers with In-Transit State (Group 4)
-- Adds StockInTransit table and additive lifecycle/accounting columns on StockTransfer.
-- Existing COMPLETED StockTransfer rows are preserved untouched.

ALTER TABLE "StockTransfer"
  ADD COLUMN IF NOT EXISTS "salesOrderItemId" TEXT,
  ADD COLUMN IF NOT EXISTS "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "receivedQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "discrepancyQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "dispatchedById" TEXT,
  ADD COLUMN IF NOT EXISTS "dispatchedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "receivedById" TEXT,
  ADD COLUMN IF NOT EXISTS "receivedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "receivedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelledById" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledBy" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelReason" TEXT,
  ADD COLUMN IF NOT EXISTS "dispatchJournalEntryId" TEXT,
  ADD COLUMN IF NOT EXISTS "receiveJournalEntryId" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelJournalEntryId" TEXT,
  ADD COLUMN IF NOT EXISTS "discrepancyJournalEntryId" TEXT,
  ADD COLUMN IF NOT EXISTS "discrepancyResolution" TEXT,
  ADD COLUMN IF NOT EXISTS "discrepancyResolvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "discrepancyResolvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "discrepancyNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS "StockTransfer_salesOrderItemId_idx"
  ON "StockTransfer"("salesOrderItemId");

CREATE INDEX IF NOT EXISTS "StockTransfer_status_idx"
  ON "StockTransfer"("status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StockTransfer_salesOrderItemId_fkey'
  ) THEN
    ALTER TABLE "StockTransfer"
      ADD CONSTRAINT "StockTransfer_salesOrderItemId_fkey"
      FOREIGN KEY ("salesOrderItemId") REFERENCES "SalesOrderItem"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "StockInTransit" (
  "id" TEXT NOT NULL,
  "transferId" TEXT NOT NULL,
  "materialId" TEXT NOT NULL,
  "fromWarehouseId" TEXT NOT NULL,
  "toWarehouseId" TEXT NOT NULL,
  "dispatchedQuantity" DOUBLE PRECISION NOT NULL,
  "inTransitQuantity" DOUBLE PRECISION NOT NULL,
  "receivedQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "unitCost" DOUBLE PRECISION NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'IN_TRANSIT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "StockInTransit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockInTransit_transferId_materialId_key"
  ON "StockInTransit"("transferId", "materialId");

CREATE INDEX IF NOT EXISTS "StockInTransit_transferId_idx"
  ON "StockInTransit"("transferId");

CREATE INDEX IF NOT EXISTS "StockInTransit_materialId_idx"
  ON "StockInTransit"("materialId");

CREATE INDEX IF NOT EXISTS "StockInTransit_fromWarehouseId_idx"
  ON "StockInTransit"("fromWarehouseId");

CREATE INDEX IF NOT EXISTS "StockInTransit_toWarehouseId_idx"
  ON "StockInTransit"("toWarehouseId");

CREATE INDEX IF NOT EXISTS "StockInTransit_status_idx"
  ON "StockInTransit"("status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StockInTransit_transferId_fkey'
  ) THEN
    ALTER TABLE "StockInTransit"
      ADD CONSTRAINT "StockInTransit_transferId_fkey"
      FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StockInTransit_materialId_fkey'
  ) THEN
    ALTER TABLE "StockInTransit"
      ADD CONSTRAINT "StockInTransit_materialId_fkey"
      FOREIGN KEY ("materialId") REFERENCES "Material"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StockInTransit_fromWarehouseId_fkey'
  ) THEN
    ALTER TABLE "StockInTransit"
      ADD CONSTRAINT "StockInTransit_fromWarehouseId_fkey"
      FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'StockInTransit_toWarehouseId_fkey'
  ) THEN
    ALTER TABLE "StockInTransit"
      ADD CONSTRAINT "StockInTransit_toWarehouseId_fkey"
      FOREIGN KEY ("toWarehouseId") REFERENCES "Warehouse"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
