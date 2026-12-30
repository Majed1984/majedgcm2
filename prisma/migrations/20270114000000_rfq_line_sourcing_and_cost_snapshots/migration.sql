-- M62: RFQ line sourcing decisions & cost snapshots on quote/sales order lines (Trading Workflow Group 1)

CREATE TABLE IF NOT EXISTS "RfqLineSourcing" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "rfqLineKey" TEXT NOT NULL,
    "transactionLineItemId" TEXT,
    "materialId" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "requestedQty" DOUBLE PRECISION NOT NULL,
    "mode" TEXT NOT NULL,
    "stockQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stockWarehouseId" TEXT,
    "transferQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "transferFromWarehouseId" TEXT,
    "buyQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "decidedById" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RfqLineSourcing_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RfqLineSourcing_rfqId_rfqLineKey_key"
    ON "RfqLineSourcing"("rfqId", "rfqLineKey");
CREATE INDEX IF NOT EXISTS "RfqLineSourcing_rfqId_idx"
    ON "RfqLineSourcing"("rfqId");
CREATE INDEX IF NOT EXISTS "RfqLineSourcing_materialId_idx"
    ON "RfqLineSourcing"("materialId");
CREATE INDEX IF NOT EXISTS "RfqLineSourcing_stockWarehouseId_idx"
    ON "RfqLineSourcing"("stockWarehouseId");
CREATE INDEX IF NOT EXISTS "RfqLineSourcing_transferFromWarehouseId_idx"
    ON "RfqLineSourcing"("transferFromWarehouseId");
CREATE INDEX IF NOT EXISTS "RfqLineSourcing_transactionLineItemId_idx"
    ON "RfqLineSourcing"("transactionLineItemId");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RfqLineSourcing_rfqId_fkey') THEN
        ALTER TABLE "RfqLineSourcing"
            ADD CONSTRAINT "RfqLineSourcing_rfqId_fkey"
            FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RfqLineSourcing_materialId_fkey') THEN
        ALTER TABLE "RfqLineSourcing"
            ADD CONSTRAINT "RfqLineSourcing_materialId_fkey"
            FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RfqLineSourcing_stockWarehouseId_fkey') THEN
        ALTER TABLE "RfqLineSourcing"
            ADD CONSTRAINT "RfqLineSourcing_stockWarehouseId_fkey"
            FOREIGN KEY ("stockWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RfqLineSourcing_transferFromWarehouseId_fkey') THEN
        ALTER TABLE "RfqLineSourcing"
            ADD CONSTRAINT "RfqLineSourcing_transferFromWarehouseId_fkey"
            FOREIGN KEY ("transferFromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

ALTER TABLE "TransactionLineItem"
    ADD COLUMN IF NOT EXISTS "costBasis" TEXT,
    ADD COLUMN IF NOT EXISTS "unitCostSnapshot" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "costSnapshotAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "sourcingWarehouseId" TEXT;

ALTER TABLE "SalesOrderItem"
    ADD COLUMN IF NOT EXISTS "costBasis" TEXT,
    ADD COLUMN IF NOT EXISTS "unitCostSnapshot" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "costSnapshotAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "sourcingWarehouseId" TEXT;
