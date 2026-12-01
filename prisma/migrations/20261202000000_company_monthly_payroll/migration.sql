-- Company salary runs retain immutable provenance independently of manpower hours.
CREATE TABLE IF NOT EXISTS "CompanyPayrollSource" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "payrollBatchId" TEXT NOT NULL REFERENCES "PayrollBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "workerId" TEXT NOT NULL REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "period" TEXT NOT NULL,
  "activePeriod" TEXT,
  "reviewNote" TEXT NOT NULL,
  "snapshot" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "CompanyPayrollSource_workerId_activePeriod_key" ON "CompanyPayrollSource"("workerId", "activePeriod");
CREATE INDEX IF NOT EXISTS "CompanyPayrollSource_payrollBatchId_idx" ON "CompanyPayrollSource"("payrollBatchId");
