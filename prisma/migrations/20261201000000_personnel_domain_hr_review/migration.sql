-- Historical records intentionally remain NULL until an authorized HR review.
-- Preserve identity, payroll, ledger and document references.
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "personnelDomain" TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"Worker"'::regclass AND conname = 'Worker_personnelDomain_check') THEN
    ALTER TABLE "Worker" ADD CONSTRAINT "Worker_personnelDomain_check"
      CHECK ("personnelDomain" IS NULL OR "personnelDomain" IN ('COMPANY_EMPLOYEE', 'MANPOWER_WORKER'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "Worker_personnelDomain_idx" ON "Worker"("personnelDomain");
