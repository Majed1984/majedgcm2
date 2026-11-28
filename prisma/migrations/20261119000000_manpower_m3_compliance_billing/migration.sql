-- Manpower Phase M3 (M16): Decoupled Worker.deploymentStatus, WorkerCertification (Iqama/Ajeer/Gate Pass/Medical),
-- Consolidated Group Timesheet ZATCA Invoicing (InvoiceReadyRecord.financeInvoiceId & FinanceInvoice.groupTimesheetId)

-- 1. Decouple operational deployment status from HR employment status on Worker
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "deploymentStatus" TEXT NOT NULL DEFAULT 'BENCH';

-- Backfill operational deploymentStatus safely from active crew memberships and legacy status values
UPDATE "Worker" w
SET "deploymentStatus" = 'MOBILIZED'
WHERE w."deploymentStatus" = 'BENCH'
  AND (
    w."status" IN ('MOBILIZED', 'DEPLOYED')
    OR EXISTS (
      SELECT 1
      FROM "DeploymentGroupWorker" dgw
      JOIN "DeploymentGroup" dg ON dg."id" = dgw."deployment_group_id"
      WHERE dgw."worker_id" = w."id"
        AND dgw."status" = 'ACTIVE'
        AND dg."status" IN ('MOBILIZED', 'ACTIVE')
    )
  );

UPDATE "Worker" w
SET "deploymentStatus" = 'ALLOCATED'
WHERE w."deploymentStatus" = 'BENCH'
  AND EXISTS (
    SELECT 1
    FROM "DeploymentGroupWorker" dgw
    WHERE dgw."worker_id" = w."id"
      AND dgw."status" = 'ACTIVE'
  );

-- Normalize legacy operational status leaked into HR status back to ACTIVE where applicable
UPDATE "Worker"
SET "status" = 'ACTIVE'
WHERE "status" IN ('MOBILIZED', 'DEPLOYED', 'AVAILABLE');

-- 2. KSA Statutory & Industrial Worker Certifications (Iqama, Ajeer, Qiwa, Gate Pass, Medical, H2S, TUV)
CREATE TABLE IF NOT EXISTS "WorkerCertification" (
    "id" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "certType" TEXT NOT NULL,
    "certNumber" TEXT,
    "issuingAuthority" TEXT,
    "issueDate" TIMESTAMP(3),
    "expiryDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'VALID',
    "documentUrl" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkerCertification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "WorkerCertification_workerId_idx" ON "WorkerCertification"("workerId");
CREATE INDEX IF NOT EXISTS "WorkerCertification_expiryDate_idx" ON "WorkerCertification"("expiryDate");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'WorkerCertification_workerId_fkey'
  ) THEN
    ALTER TABLE "WorkerCertification"
      ADD CONSTRAINT "WorkerCertification_workerId_fkey"
      FOREIGN KEY ("workerId") REFERENCES "Worker"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Multi-Record Consolidated Group Timesheet ZATCA Invoicing Links
ALTER TABLE "InvoiceReadyRecord" ADD COLUMN IF NOT EXISTS "financeInvoiceId" TEXT;
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_financeInvoiceId_idx" ON "InvoiceReadyRecord"("financeInvoiceId");

ALTER TABLE "FinanceInvoice" ADD COLUMN IF NOT EXISTS "groupTimesheetId" TEXT;
CREATE INDEX IF NOT EXISTS "FinanceInvoice_groupTimesheetId_idx" ON "FinanceInvoice"("groupTimesheetId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InvoiceReadyRecord_financeInvoiceId_fkey'
  ) THEN
    ALTER TABLE "InvoiceReadyRecord"
      ADD CONSTRAINT "InvoiceReadyRecord_financeInvoiceId_fkey"
      FOREIGN KEY ("financeInvoiceId") REFERENCES "FinanceInvoice"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'FinanceInvoice_groupTimesheetId_fkey'
  ) THEN
    ALTER TABLE "FinanceInvoice"
      ADD CONSTRAINT "FinanceInvoice_groupTimesheetId_fkey"
      FOREIGN KEY ("groupTimesheetId") REFERENCES "GroupTimesheet"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
