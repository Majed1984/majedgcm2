-- No legal cohorts or approvals are inferred for existing personnel.
ALTER TABLE "Worker" ADD COLUMN "gosiCohort" TEXT;
ALTER TABLE "Worker" ADD COLUMN "gosiReviewReference" TEXT;
ALTER TABLE "Worker" ADD COLUMN "gosiReviewedBy" TEXT;
ALTER TABLE "Worker" ADD COLUMN "gosiReviewedAt" TIMESTAMP(3);
ALTER TABLE "Worker" ADD COLUMN "gosiRegisteredWage" DOUBLE PRECISION;
ALTER TABLE "Payslip" ADD COLUMN "statutorySnapshot" TEXT;
CREATE TABLE "PayrollPolicy" ("updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,cohort TEXT NOT NULL,"effectiveFrom" TIMESTAMP(3) NOT NULL,"effectiveTo" TIMESTAMP(3) NOT NULL,"employeeRate" DOUBLE PRECISION NOT NULL,"employerRate" DOUBLE PRECISION NOT NULL,"monthlyCap" DOUBLE PRECISION NOT NULL,"wageBasis" TEXT NOT NULL,"sourceUrl" TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'DRAFT',"createdBy" TEXT NOT NULL,"approvedBy" TEXT,"approvalReference" TEXT,"approvedAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "PayrollPolicy_cohort_effectiveFrom_key" ON "PayrollPolicy"(cohort,"effectiveFrom");
CREATE TABLE "StatutoryPayrollClaim" (id TEXT PRIMARY KEY,"workerId" TEXT NOT NULL REFERENCES "Worker"(id),"payrollBatchId" TEXT NOT NULL REFERENCES "PayrollBatch"(id) ON DELETE CASCADE,"policyId" TEXT NOT NULL REFERENCES "PayrollPolicy"(id),period TEXT NOT NULL,"wageBase" DOUBLE PRECISION NOT NULL,"employeeAmount" DOUBLE PRECISION NOT NULL,"employerAmount" DOUBLE PRECISION NOT NULL,active BOOLEAN NOT NULL DEFAULT true,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "StatutoryPayrollClaim_workerId_payrollBatchId_period_key" ON "StatutoryPayrollClaim"("workerId","payrollBatchId",period);
CREATE INDEX "StatutoryPayrollClaim_workerId_period_active_idx" ON "StatutoryPayrollClaim"("workerId",period,active);

CREATE INDEX "Worker_personnelDomain_code_id_idx" ON "Worker"("personnelDomain",code,id);
CREATE INDEX "Worker_personnelDomain_createdAt_id_idx" ON "Worker"("personnelDomain","createdAt",id);
CREATE INDEX "Document_projectId_createdAt_idx" ON "Document"("projectId","createdAt");
CREATE INDEX "Notification_projectId_createdAt_idx" ON "Notification"("projectId","createdAt");
CREATE INDEX "MaterialMovement_projectId_createdAt_idx" ON "MaterialMovement"("projectId","createdAt");
CREATE INDEX "PayrollPolicy_cohort_status_effectiveFrom_idx" ON "PayrollPolicy"(cohort,status,"effectiveFrom");
