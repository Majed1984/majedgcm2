-- Wave M5 (M35): Manpower Sponsorship Taxonomy, KSA Compliance Gate Audit,
-- WBS Stage Cost Linkage, Burdened Cost Snapshots & Performance Indexes

-- 1. Worker KSA sponsorship & compliance metadata
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "sponsorshipType" TEXT NOT NULL DEFAULT 'OWN_SPONSORSHIP';
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "iqamaProfession" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "muqeemNumber" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "qiwaContractId" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "ajeerPermitNumber" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "vendorId" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "vendorHourlyCostRate" DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS "Worker_personnelDomain_status_idx" ON "Worker"("personnelDomain", "status");
CREATE INDEX IF NOT EXISTS "Worker_deploymentStatus_idx" ON "Worker"("deploymentStatus");
CREATE INDEX IF NOT EXISTS "Worker_iqama_expiry_idx" ON "Worker"("iqama_expiry");
CREATE INDEX IF NOT EXISTS "Worker_vendorId_idx" ON "Worker"("vendorId");

-- 2. WBS Stage linkage on ManpowerRequirementLine & DeploymentGroup
ALTER TABLE "ManpowerRequirementLine" ADD COLUMN IF NOT EXISTS "stageId" TEXT;
CREATE INDEX IF NOT EXISTS "ManpowerRequirementLine_manpower_requirement_id_idx" ON "ManpowerRequirementLine"("manpower_requirement_id");

ALTER TABLE "DeploymentGroup" ADD COLUMN IF NOT EXISTS "stageId" TEXT;
CREATE INDEX IF NOT EXISTS "DeploymentGroup_manpower_requirement_id_idx" ON "DeploymentGroup"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "DeploymentGroup_status_idx" ON "DeploymentGroup"("status");

-- 3. DeploymentGroupWorker burdened cost snapshot & lookup indexes
ALTER TABLE "DeploymentGroupWorker" ADD COLUMN IF NOT EXISTS "burdenMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.0;
ALTER TABLE "DeploymentGroupWorker" ADD COLUMN IF NOT EXISTS "burdenedHourlyCost" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "DeploymentGroupWorker_worker_id_status_idx" ON "DeploymentGroupWorker"("worker_id", "status");
CREATE INDEX IF NOT EXISTS "DeploymentGroupWorker_deployment_group_id_status_idx" ON "DeploymentGroupWorker"("deployment_group_id", "status");

-- 4. WorkerAssignment lookup indexes
CREATE INDEX IF NOT EXISTS "WorkerAssignment_worker_id_status_idx" ON "WorkerAssignment"("worker_id", "status");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_deployment_group_id_idx" ON "WorkerAssignment"("deployment_group_id");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_projectId_idx" ON "WorkerAssignment"("projectId");

-- 5. MobilizationRecord compliance gate audit & readiness progress
ALTER TABLE "MobilizationRecord" ADD COLUMN IF NOT EXISTS "complianceGateStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "MobilizationRecord" ADD COLUMN IF NOT EXISTS "complianceOverrideBy" TEXT;
ALTER TABLE "MobilizationRecord" ADD COLUMN IF NOT EXISTS "complianceOverrideReason" TEXT;
ALTER TABLE "MobilizationRecord" ADD COLUMN IF NOT EXISTS "complianceOverrideAt" TIMESTAMP(3);
ALTER TABLE "MobilizationRecord" ADD COLUMN IF NOT EXISTS "readinessPct" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "MobilizationRecord_worker_id_idx" ON "MobilizationRecord"("worker_id");
CREATE INDEX IF NOT EXISTS "MobilizationRecord_deployment_group_id_idx" ON "MobilizationRecord"("deployment_group_id");
