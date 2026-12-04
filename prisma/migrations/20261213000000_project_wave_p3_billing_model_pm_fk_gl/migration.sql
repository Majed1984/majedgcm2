-- Wave P3 (M30): Project Commercial Billing Model, Project Manager User FK, and PurchaseOrder Delivery Mode

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "billingModel" TEXT NOT NULL DEFAULT 'TIME_AND_MATERIAL';
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "projectManagerId" TEXT;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Project_projectManagerId_fkey'
  ) THEN
    ALTER TABLE "Project"
      ADD CONSTRAINT "Project_projectManagerId_fkey"
      FOREIGN KEY ("projectManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Project_projectManagerId_idx" ON "Project"("projectManagerId");

ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "deliveryMode" TEXT NOT NULL DEFAULT 'WAREHOUSE_STOCK';
