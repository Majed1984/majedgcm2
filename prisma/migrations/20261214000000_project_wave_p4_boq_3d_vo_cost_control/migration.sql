-- Wave P4 (M31): Bill of Quantities (BoqItem & BoqMeasurement) and 3-Dimensional Variation Orders (ProjectAmendment)

ALTER TABLE "ProjectAmendment" ADD COLUMN IF NOT EXISTS "budgetChange" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "ProjectAmendment" ADD COLUMN IF NOT EXISTS "timeExtensionDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProjectAmendment" ADD COLUMN IF NOT EXISTS "targetStageId" TEXT;
ALTER TABLE "ProjectAmendment" ADD COLUMN IF NOT EXISTS "budgetCategory" TEXT;

CREATE TABLE IF NOT EXISTS "BoqItem" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "stageId" TEXT,
  "section" TEXT NOT NULL DEFAULT 'General',
  "itemNo" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "unit" TEXT NOT NULL DEFAULT 'LS',
  "contractQty" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "unitRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "contractAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "costCode" TEXT NOT NULL DEFAULT 'MATERIALS',
  "estimatedUnitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "measuredQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "certifiedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BoqItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoqItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoqItem_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "BoqItem_code_key" ON "BoqItem"("code");
CREATE INDEX IF NOT EXISTS "BoqItem_projectId_idx" ON "BoqItem"("projectId");
CREATE INDEX IF NOT EXISTS "BoqItem_stageId_idx" ON "BoqItem"("stageId");

CREATE TABLE IF NOT EXISTS "BoqMeasurement" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "boqItemId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "invoiceRequestId" TEXT,
  "measurementDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "previousQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "currentQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "cumulativeQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "measuredAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'CERTIFIED',
  "measuredBy" TEXT NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "BoqMeasurement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoqMeasurement_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoqMeasurement_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoqMeasurement_invoiceRequestId_fkey" FOREIGN KEY ("invoiceRequestId") REFERENCES "InvoiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "BoqMeasurement_code_key" ON "BoqMeasurement"("code");
CREATE INDEX IF NOT EXISTS "BoqMeasurement_projectId_idx" ON "BoqMeasurement"("projectId");
CREATE INDEX IF NOT EXISTS "BoqMeasurement_boqItemId_idx" ON "BoqMeasurement"("boqItemId");
CREATE INDEX IF NOT EXISTS "BoqMeasurement_invoiceRequestId_idx" ON "BoqMeasurement"("invoiceRequestId");
