-- Wave M4 (M34): Manpower Security, Payroll GL Integrity, Orthogonal Financial Track Statuses,
-- KSA Labor Law Art. 107 Holiday Hours, Attendance/Timesheet Uniqueness & Loan Recovery Provenance

-- 1. PayrollBatch SoD & audit attribution columns
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "approvedByUserId" TEXT;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

-- 2. Payslip holiday hours/salary & lookup indexes
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "holidayHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "holidaySalary" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "Payslip_batchId_idx" ON "Payslip"("batchId");
CREATE INDEX IF NOT EXISTS "Payslip_workerId_idx" ON "Payslip"("workerId");

-- 3. PayrollLoanRecovery provenance table (exact per-loan reversal on batch rejection)
CREATE TABLE IF NOT EXISTS "PayrollLoanRecovery" (
    "id" TEXT NOT NULL,
    "payrollBatchId" TEXT NOT NULL,
    "payslipId" TEXT,
    "workerLoanId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPLIED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),

    CONSTRAINT "PayrollLoanRecovery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PayrollLoanRecovery_payrollBatchId_idx" ON "PayrollLoanRecovery"("payrollBatchId");
CREATE INDEX IF NOT EXISTS "PayrollLoanRecovery_workerLoanId_idx" ON "PayrollLoanRecovery"("workerLoanId");
CREATE INDEX IF NOT EXISTS "PayrollLoanRecovery_workerId_idx" ON "PayrollLoanRecovery"("workerId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayrollLoanRecovery_payrollBatchId_fkey') THEN
        ALTER TABLE "PayrollLoanRecovery" ADD CONSTRAINT "PayrollLoanRecovery_payrollBatchId_fkey"
            FOREIGN KEY ("payrollBatchId") REFERENCES "PayrollBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayrollLoanRecovery_workerLoanId_fkey') THEN
        ALTER TABLE "PayrollLoanRecovery" ADD CONSTRAINT "PayrollLoanRecovery_workerLoanId_fkey"
            FOREIGN KEY ("workerLoanId") REFERENCES "WorkerLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayrollLoanRecovery_workerId_fkey') THEN
        ALTER TABLE "PayrollLoanRecovery" ADD CONSTRAINT "PayrollLoanRecovery_workerId_fkey"
            FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 4. GroupTimesheet orthogonal payrollStatus / billingStatus & SoD actor columns
ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "stageId" TEXT;
ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "payrollStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "billingStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "submittedByUserId" TEXT;
ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "approvedByUserId" TEXT;
CREATE INDEX IF NOT EXISTS "GroupTimesheet_deployment_group_id_status_idx" ON "GroupTimesheet"("deployment_group_id", "status");
CREATE INDEX IF NOT EXISTS "GroupTimesheet_manpower_requirement_id_idx" ON "GroupTimesheet"("manpower_requirement_id");

-- Backfill orthogonal statuses on existing processed/invoiced timesheets safely
UPDATE "GroupTimesheet" SET "payrollStatus" = 'COMPILED' WHERE "status" = 'PROCESSED' AND "payrollStatus" = 'PENDING';

-- 5. GroupTimesheetWorker holiday hours, burdened cost snapshot & per-timesheet worker uniqueness
ALTER TABLE "GroupTimesheetWorker" ADD COLUMN IF NOT EXISTS "approved_holiday_hours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "GroupTimesheetWorker" ADD COLUMN IF NOT EXISTS "burdened_cost_total" DOUBLE PRECISION NOT NULL DEFAULT 0;

DELETE FROM "GroupTimesheetWorker" a
USING "GroupTimesheetWorker" b
WHERE a."ctid" < b."ctid"
  AND a."group_timesheet_id" = b."group_timesheet_id"
  AND a."worker_id" = b."worker_id";

CREATE UNIQUE INDEX IF NOT EXISTS "GroupTimesheetWorker_group_timesheet_id_worker_id_key"
    ON "GroupTimesheetWorker"("group_timesheet_id", "worker_id");

-- 6. Attendance daily uniqueness & lookup indexes
DELETE FROM "Attendance" a
USING "Attendance" b
WHERE a."ctid" < b."ctid"
  AND a."deployment_group_id" = b."deployment_group_id"
  AND a."worker_id" = b."worker_id"
  AND a."work_date" = b."work_date";

CREATE UNIQUE INDEX IF NOT EXISTS "Attendance_deployment_group_id_worker_id_work_date_key"
    ON "Attendance"("deployment_group_id", "worker_id", "work_date");
CREATE INDEX IF NOT EXISTS "Attendance_deployment_group_id_work_date_idx" ON "Attendance"("deployment_group_id", "work_date");
CREATE INDEX IF NOT EXISTS "Attendance_worker_id_work_date_idx" ON "Attendance"("worker_id", "work_date");

-- 7. HR/Payroll worker subledger lookup indexes
CREATE INDEX IF NOT EXISTS "LeaveRequest_workerId_status_idx" ON "LeaveRequest"("workerId", "status");
CREATE INDEX IF NOT EXISTS "WorkerLoan_workerId_status_idx" ON "WorkerLoan"("workerId", "status");
CREATE INDEX IF NOT EXISTS "PayrollAdjustment_workerId_status_idx" ON "PayrollAdjustment"("workerId", "status");
CREATE INDEX IF NOT EXISTS "EmployeeContract_workerId_status_idx" ON "EmployeeContract"("workerId", "status");
