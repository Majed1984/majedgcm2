-- Additive project workflow controls; historical migration SQL is unchanged.
ALTER TABLE "Project" ADD COLUMN "actualEndDate" TEXT;
ALTER TABLE "Project" ADD COLUMN "notes" TEXT;
CREATE TABLE "ProjectControlRecord" (
 "id" TEXT NOT NULL PRIMARY KEY, "projectId" TEXT NOT NULL, "kind" TEXT NOT NULL,
 "title" TEXT NOT NULL, "description" TEXT NOT NULL DEFAULT '', "status" TEXT NOT NULL DEFAULT 'OPEN',
 "amount" DOUBLE PRECISION, "targetDate" TEXT, "reference" TEXT, "ownerId" TEXT, "stageId" TEXT,
 "payload" TEXT NOT NULL DEFAULT '{}', "createdById" TEXT NOT NULL, "reviewedById" TEXT,
 "version" INTEGER NOT NULL DEFAULT 0, "idempotencyKey" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "ProjectControlRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ProjectControlRecord_idempotencyKey_key" ON "ProjectControlRecord"("idempotencyKey");
CREATE INDEX "ProjectControlRecord_projectId_kind_status_idx" ON "ProjectControlRecord"("projectId","kind","status");
ALTER TABLE "InvoiceRequest" ADD COLUMN "requestedById" TEXT;
ALTER TABLE "InvoiceRequest" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "InvoiceRequest" ADD COLUMN "requestFingerprint" TEXT;
