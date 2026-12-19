BEGIN;
-- Preserve historical estimates. Only new rows with omitted estimates default to zero.
ALTER TABLE "Milestone" ALTER COLUMN "estimatedValue" SET DEFAULT 0,
  ALTER COLUMN "estimatedCost" SET DEFAULT 0;
ALTER TABLE "Stage" ALTER COLUMN "estimatedValue" SET DEFAULT 0;
CREATE INDEX IF NOT EXISTS "ConsumedDownloadToken_userId_expiresAt_idx"
  ON "ConsumedDownloadToken" ("userId", "expiresAt");
-- Requisitions must be retained when a parent project is referenced.
ALTER TABLE "SiteMaterialRequisition" DROP CONSTRAINT "SiteMaterialRequisition_projectId_fkey",
  ADD CONSTRAINT "SiteMaterialRequisition_projectId_fkey" FOREIGN KEY ("projectId")
  REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;
