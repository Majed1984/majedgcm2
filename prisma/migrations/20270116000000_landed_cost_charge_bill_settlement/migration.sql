-- M64: Landed-cost charge vendor bill settlement linking (Group 2 review fix A1)

ALTER TABLE "PurchaseOrderCharge"
    ADD COLUMN IF NOT EXISTS "vendorBillId" TEXT,
    ADD COLUMN IF NOT EXISTS "settledAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "settledById" TEXT,
    ADD COLUMN IF NOT EXISTS "settlementJournalEntryId" TEXT;

ALTER TABLE "GrnCharge"
    ADD COLUMN IF NOT EXISTS "vendorBillId" TEXT,
    ADD COLUMN IF NOT EXISTS "settledAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "settledById" TEXT,
    ADD COLUMN IF NOT EXISTS "settlementJournalEntryId" TEXT;

CREATE INDEX IF NOT EXISTS "PurchaseOrderCharge_vendorBillId_idx" ON "PurchaseOrderCharge"("vendorBillId");
CREATE INDEX IF NOT EXISTS "GrnCharge_vendorBillId_idx" ON "GrnCharge"("vendorBillId");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrderCharge_vendorBillId_fkey') THEN
        ALTER TABLE "PurchaseOrderCharge"
            ADD CONSTRAINT "PurchaseOrderCharge_vendorBillId_fkey"
            FOREIGN KEY ("vendorBillId") REFERENCES "VendorBill"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GrnCharge_vendorBillId_fkey') THEN
        ALTER TABLE "GrnCharge"
            ADD CONSTRAINT "GrnCharge_vendorBillId_fkey"
            FOREIGN KEY ("vendorBillId") REFERENCES "VendorBill"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
