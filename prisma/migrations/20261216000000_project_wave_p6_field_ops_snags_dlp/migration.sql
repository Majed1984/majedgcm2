-- Wave P6 (M33): Field Operations (DailySiteReport, ProjectRfi, ProjectSnagItem) & Defects Liability Period / PAC-FAC Handover (ProjectDlpRecord)

CREATE TABLE IF NOT EXISTS "DailySiteReport" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "reportDate" TEXT NOT NULL,
  "weather" TEXT NOT NULL DEFAULT 'Clear / Sunny',
  "tempHighC" DOUBLE PRECISION,
  "manpowerCount" INTEGER NOT NULL DEFAULT 0,
  "equipmentCount" INTEGER NOT NULL DEFAULT 0,
  "workSummary" TEXT NOT NULL,
  "safetyNotes" TEXT,
  "delaysNotes" TEXT,
  "preparedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DailySiteReport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DailySiteReport_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "DailySiteReport_code_key" ON "DailySiteReport"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "DailySiteReport_projectId_reportDate_key" ON "DailySiteReport"("projectId", "reportDate");
CREATE INDEX IF NOT EXISTS "DailySiteReport_projectId_idx" ON "DailySiteReport"("projectId");

CREATE TABLE IF NOT EXISTS "ProjectRfi" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "stageId" TEXT,
  "subject" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "discipline" TEXT NOT NULL DEFAULT 'Civil',
  "priority" TEXT NOT NULL DEFAULT 'NORMAL',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "response" TEXT,
  "dueDate" TEXT,
  "raisedBy" TEXT NOT NULL,
  "answeredBy" TEXT,
  "answeredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectRfi_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectRfi_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectRfi_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectRfi_code_key" ON "ProjectRfi"("code");
CREATE INDEX IF NOT EXISTS "ProjectRfi_projectId_status_idx" ON "ProjectRfi"("projectId", "status");

CREATE TABLE IF NOT EXISTS "ProjectSnagItem" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "stageId" TEXT,
  "title" TEXT NOT NULL,
  "location" TEXT,
  "discipline" TEXT NOT NULL DEFAULT 'Civil',
  "severity" TEXT NOT NULL DEFAULT 'MINOR',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "assignedTo" TEXT,
  "dueDate" TEXT,
  "rectificationNotes" TEXT,
  "verifiedBy" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectSnagItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectSnagItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectSnagItem_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectSnagItem_code_key" ON "ProjectSnagItem"("code");
CREATE INDEX IF NOT EXISTS "ProjectSnagItem_projectId_status_idx" ON "ProjectSnagItem"("projectId", "status");

CREATE TABLE IF NOT EXISTS "ProjectDlpRecord" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "pacDate" TEXT,
  "dlpMonths" INTEGER NOT NULL DEFAULT 12,
  "dlpEndDate" TEXT,
  "facDate" TEXT,
  "pacRetentionPct" DOUBLE PRECISION NOT NULL DEFAULT 50,
  "facRetentionPct" DOUBLE PRECISION NOT NULL DEFAULT 50,
  "status" TEXT NOT NULL DEFAULT 'PRE_PAC',
  "pacSignedBy" TEXT,
  "facSignedBy" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectDlpRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectDlpRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDlpRecord_code_key" ON "ProjectDlpRecord"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDlpRecord_projectId_key" ON "ProjectDlpRecord"("projectId");
