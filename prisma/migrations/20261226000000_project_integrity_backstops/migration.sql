-- Project module integrity backstops (additive, idempotent, non-destructive).
-- 1) Composite indexes for the project-scoped list/aggregate queries.
-- 2) Partial UNIQUE indexes that make two business invariants hold even if the
--    application-level checks race. Each unique index is created only when no
--    existing rows would violate it; otherwise a NOTICE is raised and the index
--    is skipped so the migration never fails or deletes data. Re-run after
--    cleaning the reported duplicates.
-- Partial indexes are not expressible in schema.prisma; they are documented in
-- docs/adr/ADR-0003-project-integrity-backstops.md.

CREATE INDEX IF NOT EXISTS "InvoiceRequest_projectId_status_idx" ON "InvoiceRequest"("projectId", "status");
CREATE INDEX IF NOT EXISTS "InvoiceRequest_projectId_createdAt_idx" ON "InvoiceRequest"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "Milestone_projectId_idx" ON "Milestone"("projectId");
CREATE INDEX IF NOT EXISTS "ProjectAmendment_projectId_status_idx" ON "ProjectAmendment"("projectId", "status");
CREATE INDEX IF NOT EXISTS "Subcontract_projectId_status_idx" ON "Subcontract"("projectId", "status");
CREATE INDEX IF NOT EXISTS "SubcontractIpc_projectId_status_idx" ON "SubcontractIpc"("projectId", "status");
CREATE INDEX IF NOT EXISTS "SubcontractBackcharge_subcontractId_status_idx" ON "SubcontractBackcharge"("subcontractId", "status");
CREATE INDEX IF NOT EXISTS "ProjectRequisition_projectId_status_idx" ON "ProjectRequisition"("projectId", "status");

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "InvoiceRequest"
    WHERE "requestType" = 'PROGRESS_BILLING' AND "status" = 'PENDING'
    GROUP BY "projectId" HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'Skipped InvoiceRequest_one_pending_progress_claim_key: projects with several PENDING PROGRESS_BILLING claims exist; resolve them and re-run.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceRequest_one_pending_progress_claim_key"
      ON "InvoiceRequest"("projectId")
      WHERE "requestType" = 'PROGRESS_BILLING' AND "status" = 'PENDING';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "InvoiceRequest"
    WHERE "requestType" = 'MILESTONE_COMPLETION' AND "milestoneId" IS NOT NULL AND "status" <> 'REJECTED'
    GROUP BY "milestoneId" HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'Skipped InvoiceRequest_one_live_milestone_claim_key: milestones with several non-rejected MILESTONE_COMPLETION claims exist; resolve them and re-run.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceRequest_one_live_milestone_claim_key"
      ON "InvoiceRequest"("milestoneId")
      WHERE "requestType" = 'MILESTONE_COMPLETION' AND "milestoneId" IS NOT NULL AND "status" <> 'REJECTED';
  END IF;
END $$;
