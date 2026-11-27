-- Wave 4: Advanced Payroll (Saudi GOSI, EOSB, Employee/Freelancer, Leave Salary,
-- Loans/Advances/Penalties, 2-Stage Payroll Accrual GL) & Employee Self-Service Portal

-- 1. Extend PayrollBatch
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "totalGosiEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "totalGosiEmployer" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "totalEosbAccrual" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "accrualJournalEntryId" TEXT;
ALTER TABLE "PayrollBatch" ADD COLUMN IF NOT EXISTS "paymentJournalEntryId" TEXT;

-- 2. Extend Payslip
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "employmentType" TEXT NOT NULL DEFAULT 'EMPLOYEE';
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "leaveSalary" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "gosiBase" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "gosiEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "gosiEmployer" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "eosbAccrual" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "loanDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "penaltyDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- 3. Extend Worker
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "employmentType" TEXT NOT NULL DEFAULT 'EMPLOYEE';
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "isSaudiNational" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "allowanceEligible" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "userId" TEXT;
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "hireDate" TIMESTAMP(3);
ALTER TABLE "Worker" ADD COLUMN IF NOT EXISTS "annualLeaveBalance" DOUBLE PRECISION NOT NULL DEFAULT 21;
CREATE UNIQUE INDEX IF NOT EXISTS "Worker_userId_key" ON "Worker"("userId");

-- 4. Create HR & Payroll Tables
CREATE TABLE IF NOT EXISTS "LeaveRequest" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "leaveType" TEXT NOT NULL DEFAULT 'ANNUAL',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "days" DOUBLE PRECISION NOT NULL,
    "paidSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeaveRequest_code_key" ON "LeaveRequest"("code");

CREATE TABLE IF NOT EXISTS "WorkerLoan" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "loanType" TEXT NOT NULL DEFAULT 'ADVANCE',
    "principalAmount" DOUBLE PRECISION NOT NULL,
    "monthlyInstallment" DOUBLE PRECISION NOT NULL,
    "recoveredAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remainingBalance" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT,
    "issuedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkerLoan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WorkerLoan_code_key" ON "WorkerLoan"("code");

CREATE TABLE IF NOT EXISTS "PayrollAdjustment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "adjustmentType" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "payrollBatchId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "effectiveDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollAdjustment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayrollAdjustment_code_key" ON "PayrollAdjustment"("code");

CREATE TABLE IF NOT EXISTS "EmployeeContract" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "contractType" TEXT NOT NULL DEFAULT 'FIXED_TERM',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "basicSalary" DOUBLE PRECISION NOT NULL,
    "housingAllowance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "transportAllowance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "documentUrl" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmployeeContract_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "EmployeeContract_code_key" ON "EmployeeContract"("code");

-- 5. Foreign Keys
DO $$ BEGIN
  ALTER TABLE "Worker" ADD CONSTRAINT "Worker_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "WorkerLoan" ADD CONSTRAINT "WorkerLoan_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "EmployeeContract" ADD CONSTRAINT "EmployeeContract_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
