-- Migration M11: Durable Payroll Batch Source Provenance & Consumption Uniqueness
-- Preserves all M1-M10 migrations byte-for-byte. Additive, forward-only, and idempotent.

-- 1. Create PayrollBatchSource table enforcing 1-to-1 durable consumption of each GroupTimesheet
CREATE TABLE IF NOT EXISTS "PayrollBatchSource" (
    "id" TEXT NOT NULL,
    "payrollBatchId" TEXT NOT NULL,
    "groupTimesheetId" TEXT NOT NULL,
    "totalRegularHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalOvertimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "workerCount" INTEGER NOT NULL DEFAULT 0,
    "consumedBy" TEXT NOT NULL DEFAULT 'SYSTEM',
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollBatchSource_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PayrollBatchSource_groupTimesheetId_key"
    ON "PayrollBatchSource"("groupTimesheetId");

CREATE INDEX IF NOT EXISTS "PayrollBatchSource_payrollBatchId_idx"
    ON "PayrollBatchSource"("payrollBatchId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PayrollBatchSource_payrollBatchId_fkey'
    ) THEN
        ALTER TABLE "PayrollBatchSource"
            ADD CONSTRAINT "PayrollBatchSource_payrollBatchId_fkey"
            FOREIGN KEY ("payrollBatchId") REFERENCES "PayrollBatch"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PayrollBatchSource_groupTimesheetId_fkey'
    ) THEN
        ALTER TABLE "PayrollBatchSource"
            ADD CONSTRAINT "PayrollBatchSource_groupTimesheetId_fkey"
            FOREIGN KEY ("groupTimesheetId") REFERENCES "GroupTimesheet"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Add nullable payroll_batch_id provenance column to PayrollReadyRecord
ALTER TABLE "PayrollReadyRecord"
    ADD COLUMN IF NOT EXISTS "payroll_batch_id" TEXT;

CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_payroll_batch_id_idx"
    ON "PayrollReadyRecord"("payroll_batch_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PayrollReadyRecord_payroll_batch_id_fkey'
    ) THEN
        ALTER TABLE "PayrollReadyRecord"
            ADD CONSTRAINT "PayrollReadyRecord_payroll_batch_id_fkey"
            FOREIGN KEY ("payroll_batch_id") REFERENCES "PayrollBatch"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
