-- Wave P5 (M32): Subcontractor Management (Subcontract, SubcontractIpc, SubcontractBackcharge) & IFRS 15 / PoC WIP Recognition (ProjectWipRun)

CREATE TABLE IF NOT EXISTS "Subcontract" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "stageId" TEXT,
  "vendorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "trade" TEXT NOT NULL DEFAULT 'Civil',
  "contractValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "retentionPct" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
  "advanceAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "advanceRecoveryPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "startDate" TEXT,
  "endDate" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "Subcontract_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Subcontract_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Subcontract_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "Subcontract_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "Subcontract_code_key" ON "Subcontract"("code");
CREATE INDEX IF NOT EXISTS "Subcontract_projectId_idx" ON "Subcontract"("projectId");
CREATE INDEX IF NOT EXISTS "Subcontract_vendorId_idx" ON "Subcontract"("vendorId");
CREATE INDEX IF NOT EXISTS "Subcontract_stageId_idx" ON "Subcontract"("stageId");

CREATE TABLE IF NOT EXISTS "SubcontractIpc" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "subcontractId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "periodLabel" TEXT NOT NULL,
  "cumulativeWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "previousWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "currentWorkVal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "retentionDeducted" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "advanceDeducted" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "backchargesDeducted" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "netPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "grossPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "submittedById" TEXT,
  "approvedBy" TEXT,
  "journalEntryId" TEXT,
  "projectCostId" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SubcontractIpc_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubcontractIpc_subcontractId_fkey" FOREIGN KEY ("subcontractId") REFERENCES "Subcontract"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SubcontractIpc_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SubcontractIpc_code_key" ON "SubcontractIpc"("code");
CREATE INDEX IF NOT EXISTS "SubcontractIpc_subcontractId_idx" ON "SubcontractIpc"("subcontractId");
CREATE INDEX IF NOT EXISTS "SubcontractIpc_projectId_idx" ON "SubcontractIpc"("projectId");

CREATE TABLE IF NOT EXISTS "SubcontractBackcharge" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "subcontractId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "deductedInIpcId" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SubcontractBackcharge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubcontractBackcharge_subcontractId_fkey" FOREIGN KEY ("subcontractId") REFERENCES "Subcontract"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SubcontractBackcharge_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SubcontractBackcharge_code_key" ON "SubcontractBackcharge"("code");
CREATE INDEX IF NOT EXISTS "SubcontractBackcharge_subcontractId_idx" ON "SubcontractBackcharge"("subcontractId");
CREATE INDEX IF NOT EXISTS "SubcontractBackcharge_projectId_idx" ON "SubcontractBackcharge"("projectId");

CREATE TABLE IF NOT EXISTS "ProjectWipRun" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "periodMonth" TEXT NOT NULL,
  "contractValue" DOUBLE PRECISION NOT NULL,
  "certifiedProgressPct" DOUBLE PRECISION NOT NULL,
  "earnedRevenueToDate" DOUBLE PRECISION NOT NULL,
  "billedRevenueToDate" DOUBLE PRECISION NOT NULL,
  "wipPositionType" TEXT NOT NULL,
  "wipAmount" DOUBLE PRECISION NOT NULL,
  "journalEntryId" TEXT,
  "postedBy" TEXT NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ProjectWipRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectWipRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectWipRun_code_key" ON "ProjectWipRun"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectWipRun_projectId_periodMonth_key" ON "ProjectWipRun"("projectId", "periodMonth");
CREATE INDEX IF NOT EXISTS "ProjectWipRun_periodMonth_idx" ON "ProjectWipRun"("periodMonth");
