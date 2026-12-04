-- Wave M6 (M36): Outsourced/Ajeer Vendor Labor AP Accruals, GOSI Monthly Remittance & KSA Final Settlement Engine

ALTER TABLE "GroupTimesheet" ADD COLUMN IF NOT EXISTS "vendorBillStatus" TEXT NOT NULL DEFAULT 'NOT_APPLICABLE';

CREATE TABLE IF NOT EXISTS "ManpowerVendorAccrual" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "groupTimesheetId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "projectId" TEXT,
    "stageId" TEXT,
    "workerCount" INTEGER NOT NULL DEFAULT 0,
    "totalRegularHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalOvertimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "subtotalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "grossAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACCRUED',
    "vendorBillId" TEXT,
    "journalEntryId" TEXT,
    "createdBy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManpowerVendorAccrual_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ManpowerVendorAccrual_code_key" ON "ManpowerVendorAccrual"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "ManpowerVendorAccrual_groupTimesheetId_vendorId_key" ON "ManpowerVendorAccrual"("groupTimesheetId", "vendorId");
CREATE INDEX IF NOT EXISTS "ManpowerVendorAccrual_vendorId_idx" ON "ManpowerVendorAccrual"("vendorId");
CREATE INDEX IF NOT EXISTS "ManpowerVendorAccrual_projectId_idx" ON "ManpowerVendorAccrual"("projectId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ManpowerVendorAccrual_groupTimesheetId_fkey') THEN
        ALTER TABLE "ManpowerVendorAccrual" ADD CONSTRAINT "ManpowerVendorAccrual_groupTimesheetId_fkey"
            FOREIGN KEY ("groupTimesheetId") REFERENCES "GroupTimesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ManpowerVendorAccrual_vendorId_fkey') THEN
        ALTER TABLE "ManpowerVendorAccrual" ADD CONSTRAINT "ManpowerVendorAccrual_vendorId_fkey"
            FOREIGN KEY ("vendorId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "GosiRemittance" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'ALL',
    "employeeCount" INTEGER NOT NULL DEFAULT 0,
    "employeeShare" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "employerShare" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sadadReference" TEXT,
    "bankAccountId" TEXT,
    "journalEntryId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PAID',
    "paidBy" TEXT,
    "paidAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GosiRemittance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GosiRemittance_code_key" ON "GosiRemittance"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "GosiRemittance_periodMonth_key" ON "GosiRemittance"("periodMonth");

CREATE TABLE IF NOT EXISTS "FinalSettlement" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "terminationType" TEXT NOT NULL DEFAULT 'TERMINATION',
    "lastWorkingDate" TIMESTAMP(3) NOT NULL,
    "yearsOfService" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "monthlyWageBase" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "eosbAward" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unusedLeaveDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "leaveEncashment" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "pendingWages" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "loanOffset" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otherDeductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "netSettlement" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bankAccountId" TEXT,
    "journalEntryId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "preparedByUserId" TEXT,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinalSettlement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FinalSettlement_code_key" ON "FinalSettlement"("code");
CREATE INDEX IF NOT EXISTS "FinalSettlement_workerId_idx" ON "FinalSettlement"("workerId");
CREATE INDEX IF NOT EXISTS "FinalSettlement_status_idx" ON "FinalSettlement"("status");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FinalSettlement_workerId_fkey') THEN
        ALTER TABLE "FinalSettlement" ADD CONSTRAINT "FinalSettlement_workerId_fkey"
            FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
