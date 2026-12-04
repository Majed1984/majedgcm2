-- Wave F4 (Migration M19): Fleet Consolidated Plant Timesheets, Configurable PM Plans,
-- Inventory-Linked Workshop Spare Parts, Yard Fuel Inventory & Monthly Depreciation Runs

-- 1. EquipmentFuelLog Wave F4 additive columns
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "materialId" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "journalEntryId" TEXT;

-- 2. EquipmentMaintenance Wave F4 additive columns
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "purchaseOrderId" TEXT;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "vendorBillId" TEXT;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "journalEntryId" TEXT;
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "downFrom" TIMESTAMP(3);
ALTER TABLE "EquipmentMaintenance" ADD COLUMN IF NOT EXISTS "downUntil" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "EquipmentMaintenance_vendorId_idx" ON "EquipmentMaintenance"("vendorId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentMaintenance_vendorId_fkey') THEN
    ALTER TABLE "EquipmentMaintenance"
      ADD CONSTRAINT "EquipmentMaintenance_vendorId_fkey"
      FOREIGN KEY ("vendorId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. EquipmentTimesheet (Consolidated Period Plant Timesheet with SoD)
CREATE TABLE IF NOT EXISTS "EquipmentTimesheet" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "projectId" TEXT,
  "clientId" TEXT,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "totalWorkingHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalOvertimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalStandbyHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalBreakdownHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "mobFeeAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "demobFeeAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "internalCostTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "billableTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "clientSignedRef" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "createdBy" TEXT NOT NULL,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "projectCostId" TEXT,
  "invoiceReadyRecordId" TEXT,
  "journalEntryId" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EquipmentTimesheet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentTimesheet_code_key" ON "EquipmentTimesheet"("code");
CREATE INDEX IF NOT EXISTS "EquipmentTimesheet_assignmentId_idx" ON "EquipmentTimesheet"("assignmentId");
CREATE INDEX IF NOT EXISTS "EquipmentTimesheet_equipmentId_periodStart_periodEnd_idx" ON "EquipmentTimesheet"("equipmentId", "periodStart", "periodEnd");
CREATE INDEX IF NOT EXISTS "EquipmentTimesheet_status_idx" ON "EquipmentTimesheet"("status");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTimesheet_assignmentId_fkey') THEN
    ALTER TABLE "EquipmentTimesheet"
      ADD CONSTRAINT "EquipmentTimesheet_assignmentId_fkey"
      FOREIGN KEY ("assignmentId") REFERENCES "EquipmentAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTimesheet_equipmentId_fkey') THEN
    ALTER TABLE "EquipmentTimesheet"
      ADD CONSTRAINT "EquipmentTimesheet_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTimesheet_projectId_fkey') THEN
    ALTER TABLE "EquipmentTimesheet"
      ADD CONSTRAINT "EquipmentTimesheet_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTimesheet_clientId_fkey') THEN
    ALTER TABLE "EquipmentTimesheet"
      ADD CONSTRAINT "EquipmentTimesheet_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. EquipmentUsage.timesheetId FK
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "timesheetId" TEXT;
CREATE INDEX IF NOT EXISTS "EquipmentUsage_timesheetId_idx" ON "EquipmentUsage"("timesheetId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentUsage_timesheetId_fkey') THEN
    ALTER TABLE "EquipmentUsage"
      ADD CONSTRAINT "EquipmentUsage_timesheetId_fkey"
      FOREIGN KEY ("timesheetId") REFERENCES "EquipmentTimesheet"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 5. EquipmentPmPlan (Configurable Multi-Tier Preventive Maintenance Plans)
CREATE TABLE IF NOT EXISTS "EquipmentPmPlan" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "equipmentId" TEXT,
  "equipmentCategory" TEXT,
  "intervalHours" DOUBLE PRECISION,
  "intervalDays" INTEGER,
  "serviceType" TEXT NOT NULL DEFAULT 'PREVENTATIVE',
  "estimatedPartsCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EquipmentPmPlan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentPmPlan_code_key" ON "EquipmentPmPlan"("code");
CREATE INDEX IF NOT EXISTS "EquipmentPmPlan_equipmentId_idx" ON "EquipmentPmPlan"("equipmentId");
CREATE INDEX IF NOT EXISTS "EquipmentPmPlan_equipmentCategory_idx" ON "EquipmentPmPlan"("equipmentCategory");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentPmPlan_equipmentId_fkey') THEN
    ALTER TABLE "EquipmentPmPlan"
      ADD CONSTRAINT "EquipmentPmPlan_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 6. MaintenancePartIssue (Workshop Spare Parts Issued from WarehouseStock)
CREATE TABLE IF NOT EXISTS "MaintenancePartIssue" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "maintenanceId" TEXT NOT NULL,
  "materialId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "quantity" DOUBLE PRECISION NOT NULL,
  "wacUnitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "materialMovementId" TEXT,
  "journalEntryId" TEXT,
  "issuedBy" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MaintenancePartIssue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "MaintenancePartIssue_code_key" ON "MaintenancePartIssue"("code");
CREATE INDEX IF NOT EXISTS "MaintenancePartIssue_maintenanceId_idx" ON "MaintenancePartIssue"("maintenanceId");
CREATE INDEX IF NOT EXISTS "MaintenancePartIssue_materialId_idx" ON "MaintenancePartIssue"("materialId");
CREATE INDEX IF NOT EXISTS "MaintenancePartIssue_warehouseId_idx" ON "MaintenancePartIssue"("warehouseId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenancePartIssue_maintenanceId_fkey') THEN
    ALTER TABLE "MaintenancePartIssue"
      ADD CONSTRAINT "MaintenancePartIssue_maintenanceId_fkey"
      FOREIGN KEY ("maintenanceId") REFERENCES "EquipmentMaintenance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenancePartIssue_materialId_fkey') THEN
    ALTER TABLE "MaintenancePartIssue"
      ADD CONSTRAINT "MaintenancePartIssue_materialId_fkey"
      FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenancePartIssue_warehouseId_fkey') THEN
    ALTER TABLE "MaintenancePartIssue"
      ADD CONSTRAINT "MaintenancePartIssue_warehouseId_fkey"
      FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- 7. EquipmentDepreciationRun (Monthly Idempotent CapEx Depreciation Ledger)
CREATE TABLE IF NOT EXISTS "EquipmentDepreciationRun" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "periodMonth" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "accumulatedAfter" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "bookValueAfter" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "journalEntryId" TEXT,
  "postedBy" TEXT NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EquipmentDepreciationRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentDepreciationRun_code_key" ON "EquipmentDepreciationRun"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentDepreciationRun_equipmentId_periodMonth_key" ON "EquipmentDepreciationRun"("equipmentId", "periodMonth");
CREATE INDEX IF NOT EXISTS "EquipmentDepreciationRun_periodMonth_idx" ON "EquipmentDepreciationRun"("periodMonth");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentDepreciationRun_equipmentId_fkey') THEN
    ALTER TABLE "EquipmentDepreciationRun"
      ADD CONSTRAINT "EquipmentDepreciationRun_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
