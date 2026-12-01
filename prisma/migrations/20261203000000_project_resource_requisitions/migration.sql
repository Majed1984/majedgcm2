-- Project-originated requests retain native departmental processing and immutable dispatch provenance.
CREATE TABLE IF NOT EXISTS "ProjectRequisition" (
 "id" TEXT PRIMARY KEY, "code" TEXT NOT NULL UNIQUE,
 "projectId" TEXT NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "stageId" TEXT REFERENCES "Stage"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "kind" TEXT NOT NULL CHECK ("kind" IN ('MANPOWER','EQUIPMENT','MATERIAL')),
 "title" TEXT NOT NULL, "details" TEXT NOT NULL,
 "startDate" TIMESTAMP(3) NOT NULL, "endDate" TIMESTAMP(3),
 "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
 "requesterId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "requestedBy" TEXT NOT NULL, "reviewedBy" TEXT, "reviewedAt" TIMESTAMP(3), "reviewNote" TEXT,
 "idempotencyKey" TEXT NOT NULL UNIQUE, "payloadHash" TEXT NOT NULL,
 "manpowerId" TEXT UNIQUE REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "materialId" TEXT UNIQUE REFERENCES "SiteMaterialRequisition"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "ProjectRequisition_projectId_createdAt_idx" ON "ProjectRequisition"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ProjectRequisition_kind_status_idx" ON "ProjectRequisition"("kind", "status");
CREATE TABLE IF NOT EXISTS "ProjectEquipmentDispatch" (
 "id" TEXT PRIMARY KEY,
 "requisitionId" TEXT NOT NULL REFERENCES "ProjectRequisition"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "itemIndex" INTEGER NOT NULL CHECK ("itemIndex" >= 0),
 "assignmentId" TEXT NOT NULL UNIQUE REFERENCES "EquipmentAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "commitmentCostId" TEXT NOT NULL UNIQUE REFERENCES "ProjectCost"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ProjectEquipmentDispatch_requisitionId_idx" ON "ProjectEquipmentDispatch"("requisitionId");
ALTER TABLE "EquipmentUsage" ADD COLUMN IF NOT EXISTS "assignmentId" TEXT REFERENCES "EquipmentAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
