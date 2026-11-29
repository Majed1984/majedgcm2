-- Wave C5 (M17): Structural FKs (PurchaseOrder.vendorId, Payment.bankAccountId, VendorBill.bankAccountId)
-- and Fleet KSA Industrial Compliance (Equipment plate/VIN/Istimara/Fahas/TUV/Insurance/meterHours) + EquipmentFuelLog

-- 1. PurchaseOrder -> Client (Vendor) structural FK
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
CREATE INDEX IF NOT EXISTS "PurchaseOrder_vendorId_idx" ON "PurchaseOrder"("vendorId");

-- Backfill PurchaseOrder.vendorId where supplierName matches an existing Vendor/Supplier in Client
UPDATE "PurchaseOrder" po
SET "vendorId" = c."id"
FROM "Client" c
WHERE po."vendorId" IS NULL
  AND LOWER(TRIM(po."supplierName")) = LOWER(TRIM(c."name"));

-- 2. Payment -> BankAccount structural FK + payment metadata
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "bankAccountId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reference" TEXT;
CREATE INDEX IF NOT EXISTS "Payment_bankAccountId_idx" ON "Payment"("bankAccountId");

-- 3. VendorBill -> BankAccount structural FK + paidAt timestamp
ALTER TABLE "VendorBill" ADD COLUMN IF NOT EXISTS "bankAccountId" TEXT;
ALTER TABLE "VendorBill" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "VendorBill_bankAccountId_idx" ON "VendorBill"("bankAccountId");

-- 4. Fleet KSA Industrial Compliance fields on Equipment
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "plateNumber" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "chassisVin" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "ownershipType" TEXT NOT NULL DEFAULT 'OWNED';
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "meterHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "istimaraExpiry" TIMESTAMP(3);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "fahasExpiry" TIMESTAMP(3);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "tuvCertExpiry" TIMESTAMP(3);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "insuranceExpiry" TIMESTAMP(3);

-- 5. EquipmentFuelLog table for fuel consumption, meter tracking & ProjectCost auto-posting
CREATE TABLE IF NOT EXISTS "EquipmentFuelLog" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "projectId" TEXT,
    "logDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liters" DOUBLE PRECISION NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "meterReading" DOUBLE PRECISION,
    "operatorName" TEXT,
    "stationRef" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentFuelLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentFuelLog_code_key" ON "EquipmentFuelLog"("code");
CREATE INDEX IF NOT EXISTS "EquipmentFuelLog_equipmentId_idx" ON "EquipmentFuelLog"("equipmentId");
CREATE INDEX IF NOT EXISTS "EquipmentFuelLog_projectId_idx" ON "EquipmentFuelLog"("projectId");
CREATE INDEX IF NOT EXISTS "EquipmentFuelLog_logDate_idx" ON "EquipmentFuelLog"("logDate");

-- 6. Idempotent Foreign Key Constraints
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PurchaseOrder_vendorId_fkey'
  ) THEN
    ALTER TABLE "PurchaseOrder"
      ADD CONSTRAINT "PurchaseOrder_vendorId_fkey"
      FOREIGN KEY ("vendorId") REFERENCES "Client"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Payment_bankAccountId_fkey'
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_bankAccountId_fkey"
      FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'VendorBill_bankAccountId_fkey'
  ) THEN
    ALTER TABLE "VendorBill"
      ADD CONSTRAINT "VendorBill_bankAccountId_fkey"
      FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentFuelLog_equipmentId_fkey'
  ) THEN
    ALTER TABLE "EquipmentFuelLog"
      ADD CONSTRAINT "EquipmentFuelLog_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentFuelLog_projectId_fkey'
  ) THEN
    ALTER TABLE "EquipmentFuelLog"
      ADD CONSTRAINT "EquipmentFuelLog_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES "Project"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
