-- Wave F3 (M18): Fleet Dual Rates (Internal Cost / Commercial / OT / Standby),
-- Owned CapEx & Rented-In Vendor Economics, Certified Operator FK, Assignment-Bound Usage,
-- Meter Telemetry, Shift Hour Classification (Work/OT/Standby/Breakdown), and Digital Handover Inspections

-- 1. Equipment additive columns
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "internalCostRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "overtimeHourlyRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "standbyDailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "standardShiftHours" DOUBLE PRECISION NOT NULL DEFAULT 8;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "vendorDailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "acquisitionDate" TIMESTAMP(3);
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "purchaseCost" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "salvageValue" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "usefulLifeMonths" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "currentLocation" TEXT;
CREATE INDEX IF NOT EXISTS "Equipment_vendorId_idx" ON "Equipment"("vendorId");

-- 2. EquipmentAssignment additive columns
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "contractId" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "operatorWorkerId" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "hireMode" TEXT NOT NULL DEFAULT 'WITH_OPERATOR';
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "billingBasis" TEXT NOT NULL DEFAULT 'DAILY';
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "internalCostRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "overtimeHourlyRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "standbyDailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "mobFee" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "demobFee" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "previousAssignmentId" TEXT;
ALTER TABLE "EquipmentAssignment" ADD COLUMN IF NOT EXISTS "complianceOverrideReason" TEXT;
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_equipmentId_status_idx" ON "EquipmentAssignment"("equipmentId", "status");
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_operatorWorkerId_status_idx" ON "EquipmentAssignment"("operatorWorkerId", "status");

-- 3. EquipmentUsage additive columns
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "assignmentId" TEXT;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "operatorWorkerId" TEXT;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "overtimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "standbyHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "breakdownHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "meterStart" DOUBLE PRECISION;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "meterEnd" DOUBLE PRECISION;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "internalCostAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "billableAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "EquipmentUsage_assignmentId_idx" ON "EquipmentUsage"("assignmentId");
CREATE INDEX IF NOT EXISTS "EquipmentUsage_equipmentId_date_idx" ON "EquipmentUsage"("equipmentId", "date");

-- 4. EquipmentFuelLog additive columns
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "assignmentId" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "operatorWorkerId" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "sourceType" TEXT NOT NULL DEFAULT 'EXTERNAL_STATION';
CREATE INDEX IF NOT EXISTS "EquipmentFuelLog_assignmentId_idx" ON "EquipmentFuelLog"("assignmentId");

-- 5. EquipmentInspection table for Digital Pre-Dispatch / Transfer / Demobilization Inspections
CREATE TABLE IF NOT EXISTS "EquipmentInspection" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "assignmentId" TEXT,
    "inspectionType" TEXT NOT NULL DEFAULT 'PRE_DISPATCH',
    "inspectionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "meterHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fuelLevelPct" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "hydraulicsOk" BOOLEAN NOT NULL DEFAULT true,
    "safetyCertsOk" BOOLEAN NOT NULL DEFAULT true,
    "fireExtinguisherOk" BOOLEAN NOT NULL DEFAULT true,
    "lightsAlarmOk" BOOLEAN NOT NULL DEFAULT true,
    "passed" BOOLEAN NOT NULL DEFAULT true,
    "damagesNoted" TEXT,
    "inspectedBy" TEXT,
    "clientSignedBy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentInspection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentInspection_code_key" ON "EquipmentInspection"("code");
CREATE INDEX IF NOT EXISTS "EquipmentInspection_equipmentId_idx" ON "EquipmentInspection"("equipmentId");
CREATE INDEX IF NOT EXISTS "EquipmentInspection_assignmentId_idx" ON "EquipmentInspection"("assignmentId");

-- 6. Idempotent Foreign Key Constraints
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Equipment_vendorId_fkey') THEN
    ALTER TABLE "Equipment"
      ADD CONSTRAINT "Equipment_vendorId_fkey"
      FOREIGN KEY ("vendorId") REFERENCES "Client"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentAssignment_contractId_fkey') THEN
    ALTER TABLE "EquipmentAssignment"
      ADD CONSTRAINT "EquipmentAssignment_contractId_fkey"
      FOREIGN KEY ("contractId") REFERENCES "Contract"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentAssignment_operatorWorkerId_fkey') THEN
    ALTER TABLE "EquipmentAssignment"
      ADD CONSTRAINT "EquipmentAssignment_operatorWorkerId_fkey"
      FOREIGN KEY ("operatorWorkerId") REFERENCES "Worker"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentUsage_assignmentId_fkey') THEN
    ALTER TABLE "EquipmentUsage"
      ADD CONSTRAINT "EquipmentUsage_assignmentId_fkey"
      FOREIGN KEY ("assignmentId") REFERENCES "EquipmentAssignment"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentUsage_operatorWorkerId_fkey') THEN
    ALTER TABLE "EquipmentUsage"
      ADD CONSTRAINT "EquipmentUsage_operatorWorkerId_fkey"
      FOREIGN KEY ("operatorWorkerId") REFERENCES "Worker"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentFuelLog_assignmentId_fkey') THEN
    ALTER TABLE "EquipmentFuelLog"
      ADD CONSTRAINT "EquipmentFuelLog_assignmentId_fkey"
      FOREIGN KEY ("assignmentId") REFERENCES "EquipmentAssignment"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentFuelLog_operatorWorkerId_fkey') THEN
    ALTER TABLE "EquipmentFuelLog"
      ADD CONSTRAINT "EquipmentFuelLog_operatorWorkerId_fkey"
      FOREIGN KEY ("operatorWorkerId") REFERENCES "Worker"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentInspection_equipmentId_fkey') THEN
    ALTER TABLE "EquipmentInspection"
      ADD CONSTRAINT "EquipmentInspection_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentInspection_assignmentId_fkey') THEN
    ALTER TABLE "EquipmentInspection"
      ADD CONSTRAINT "EquipmentInspection_assignmentId_fkey"
      FOREIGN KEY ("assignmentId") REFERENCES "EquipmentAssignment"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
