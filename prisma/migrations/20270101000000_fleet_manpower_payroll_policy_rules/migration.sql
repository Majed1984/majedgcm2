-- Group 5: Fleet Fuel Approval Workflow (5a), Internal/Yard Equipment Flag (5c), and Vendor Contract OT/Holiday Rates (5b)
ALTER TABLE "Equipment" ADD COLUMN IF NOT EXISTS "isInternalYardUse" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "submittedById" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
ALTER TABLE "EquipmentFuelLog" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "vendorOvertimeCostRate" DOUBLE PRECISION;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "vendorHolidayCostRate" DOUBLE PRECISION;
