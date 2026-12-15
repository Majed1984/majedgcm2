-- AMOAGC Projects Module (M41): Locations/Sectors, Planning & CPM, Execution & Progress, Delays, Claims Reservation & Closeout

ALTER TABLE "BoqItem" ADD COLUMN IF NOT EXISTS "approvedWeightPct" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "ProjectLocation" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "locationType" TEXT NOT NULL DEFAULT 'SUBSTATION',
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectLocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectLocation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectLocation_projectId_code_key" ON "ProjectLocation"("projectId", "code");
CREATE INDEX IF NOT EXISTS "ProjectLocation_projectId_idx" ON "ProjectLocation"("projectId");

CREATE TABLE IF NOT EXISTS "ProjectSector" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "locationId" TEXT,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "isSharedScope" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectSector_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectSector_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectSector_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectSector_projectId_code_key" ON "ProjectSector"("projectId", "code");
CREATE INDEX IF NOT EXISTS "ProjectSector_projectId_idx" ON "ProjectSector"("projectId");
CREATE INDEX IF NOT EXISTS "ProjectSector_locationId_idx" ON "ProjectSector"("locationId");

CREATE TABLE IF NOT EXISTS "ProjectCalendar" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "durationBasis" TEXT NOT NULL DEFAULT 'WORKING_DAYS',
  "workingDays" TEXT NOT NULL DEFAULT '["SUN","MON","TUE","WED","THU"]',
  "holidays" TEXT NOT NULL DEFAULT '[]',
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectCalendar_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectCalendar_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ProjectCalendar_projectId_idx" ON "ProjectCalendar"("projectId");

CREATE TABLE IF NOT EXISTS "ScheduleBaseline" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "statusDate" TEXT,
  "calendarId" TEXT,
  "durationBasis" TEXT NOT NULL DEFAULT 'CALENDAR_DAYS',
  "plannedStartDate" TEXT,
  "plannedFinishDate" TEXT,
  "forecastFinishDate" TEXT,
  "reason" TEXT,
  "snapshotJson" TEXT,
  "createdBy" TEXT,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ScheduleBaseline_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ScheduleBaseline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ScheduleBaseline_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "ProjectCalendar"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleBaseline_projectId_versionNo_key" ON "ScheduleBaseline"("projectId", "versionNo");
CREATE INDEX IF NOT EXISTS "ScheduleBaseline_projectId_status_idx" ON "ScheduleBaseline"("projectId", "status");

CREATE TABLE IF NOT EXISTS "ScheduleImportBatch" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "sourceFileName" TEXT NOT NULL,
  "format" TEXT NOT NULL DEFAULT 'CSV',
  "status" TEXT NOT NULL DEFAULT 'PREVIEW',
  "durationBasis" TEXT NOT NULL DEFAULT 'CALENDAR_DAYS',
  "summaryJson" TEXT NOT NULL DEFAULT '{}',
  "rawRowsJson" TEXT NOT NULL DEFAULT '[]',
  "warningsJson" TEXT NOT NULL DEFAULT '[]',
  "importedBy" TEXT,
  "appliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ScheduleImportBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ScheduleImportBatch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ScheduleImportBatch_projectId_createdAt_idx" ON "ScheduleImportBatch"("projectId", "createdAt");

CREATE TABLE IF NOT EXISTS "ProjectActivity" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "sourceActivityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "wbsCode" TEXT NOT NULL DEFAULT '1',
  "wbsGroup" TEXT NOT NULL DEFAULT 'General',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "locationId" TEXT,
  "sectorId" TEXT,
  "stageId" TEXT,
  "milestoneId" TEXT,
  "calendarId" TEXT,
  "name" TEXT NOT NULL,
  "activityType" TEXT NOT NULL DEFAULT 'ACTIVITY',
  "owner" TEXT,
  "durationDays" INTEGER NOT NULL DEFAULT 0,
  "remainingDurationDays" INTEGER NOT NULL DEFAULT 0,
  "constraintType" TEXT,
  "constraintDate" TEXT,
  "baselineStartDate" TEXT,
  "baselineFinishDate" TEXT,
  "plannedStartDate" TEXT,
  "plannedFinishDate" TEXT,
  "forecastStartDate" TEXT,
  "forecastFinishDate" TEXT,
  "actualStartDate" TEXT,
  "actualFinishDate" TEXT,
  "earlyStartDay" INTEGER,
  "earlyFinishDay" INTEGER,
  "lateStartDay" INTEGER,
  "lateFinishDay" INTEGER,
  "totalFloatDays" INTEGER,
  "freeFloatDays" INTEGER,
  "sourceCriticalFlag" BOOLEAN NOT NULL DEFAULT false,
  "calculatedCritical" BOOLEAN NOT NULL DEFAULT false,
  "criticalityNote" TEXT,
  "sourceQtyText" TEXT,
  "sourceUnit" TEXT,
  "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  "progressPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "approvedProgressPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectActivity_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectActivity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectActivity_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProjectActivity_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProjectActivity_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "ProjectCalendar"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectActivity_projectId_sourceActivityId_key" ON "ProjectActivity"("projectId", "sourceActivityId");
CREATE INDEX IF NOT EXISTS "ProjectActivity_projectId_sortOrder_idx" ON "ProjectActivity"("projectId", "sortOrder");

CREATE TABLE IF NOT EXISTS "ActivityDependency" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "predecessorId" TEXT NOT NULL,
  "successorId" TEXT NOT NULL,
  "dependencyType" TEXT NOT NULL DEFAULT 'FS',
  "lagDays" INTEGER NOT NULL DEFAULT 0,
  "lagCalendarBasis" TEXT NOT NULL DEFAULT 'CALENDAR_DAYS',
  "reviewFlag" BOOLEAN NOT NULL DEFAULT false,
  "reviewReason" TEXT,
  "reviewResolved" BOOLEAN NOT NULL DEFAULT false,
  "sectorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ActivityDependency_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ActivityDependency_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivityDependency_predecessorId_fkey" FOREIGN KEY ("predecessorId") REFERENCES "ProjectActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivityDependency_successorId_fkey" FOREIGN KEY ("successorId") REFERENCES "ProjectActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ActivityDependency_projectId_predecessorId_successorId_key" ON "ActivityDependency"("projectId", "predecessorId", "successorId");
CREATE INDEX IF NOT EXISTS "ActivityDependency_projectId_idx" ON "ActivityDependency"("projectId");

CREATE TABLE IF NOT EXISTS "ActivityBoqLink" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "boqItemId" TEXT NOT NULL,
  "locationId" TEXT,
  "sectorId" TEXT,
  "weightPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "plannedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "stageSpanNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ActivityBoqLink_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ActivityBoqLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivityBoqLink_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ProjectActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivityBoqLink_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ActivityBoqLink_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ActivityBoqLink_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ActivityBoqLink_projectId_idx" ON "ActivityBoqLink"("projectId");
CREATE INDEX IF NOT EXISTS "ActivityBoqLink_activityId_idx" ON "ActivityBoqLink"("activityId");
CREATE INDEX IF NOT EXISTS "ActivityBoqLink_boqItemId_idx" ON "ActivityBoqLink"("boqItemId");

CREATE TABLE IF NOT EXISTS "BoqLocationAllocation" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "boqItemId" TEXT NOT NULL,
  "locationId" TEXT,
  "sectorId" TEXT,
  "allocatedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "approvedWeightPct" DOUBLE PRECISION,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoqLocationAllocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoqLocationAllocation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoqLocationAllocation_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoqLocationAllocation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "BoqLocationAllocation_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "BoqLocationAllocation_projectId_boqItemId_idx" ON "BoqLocationAllocation"("projectId", "boqItemId");

CREATE TABLE IF NOT EXISTS "ProjectReadinessGate" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "activityId" TEXT,
  "locationId" TEXT,
  "sectorId" TEXT,
  "gateType" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "workType" TEXT,
  "materialCode" TEXT,
  "requiredQty" DOUBLE PRECISION,
  "requiredUnit" TEXT,
  "receivedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "acceptedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requestedDate" TEXT,
  "requiredDate" TEXT,
  "receivedDate" TEXT,
  "responsibleParty" TEXT,
  "purchaseOrderId" TEXT,
  "requisitionId" TEXT,
  "documentId" TEXT,
  "blockingReason" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectReadinessGate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectReadinessGate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectReadinessGate_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ProjectActivity"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProjectReadinessGate_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProjectReadinessGate_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ProjectReadinessGate_projectId_activityId_idx" ON "ProjectReadinessGate"("projectId", "activityId");
CREATE INDEX IF NOT EXISTS "ProjectReadinessGate_projectId_sectorId_idx" ON "ProjectReadinessGate"("projectId", "sectorId");

CREATE TABLE IF NOT EXISTS "ProgressMeasurementEntry" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "boqItemId" TEXT,
  "locationId" TEXT,
  "sectorId" TEXT,
  "dailyReportId" TEXT,
  "entryDate" TEXT NOT NULL,
  "reportedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "approvedQty" DOUBLE PRECISION,
  "unit" TEXT NOT NULL DEFAULT 'LS',
  "evidenceUrl" TEXT,
  "documentId" TEXT,
  "labourHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "equipmentHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "blockers" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "isAdjustment" BOOLEAN NOT NULL DEFAULT false,
  "parentEntryId" TEXT,
  "submittedById" TEXT,
  "submittedByName" TEXT,
  "approvedById" TEXT,
  "approvedByName" TEXT,
  "approvedAt" TIMESTAMP(3),
  "returnReason" TEXT,
  "eligibleForClaim" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProgressMeasurementEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProgressMeasurementEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProgressMeasurementEntry_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ProjectActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProgressMeasurementEntry_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProgressMeasurementEntry_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProgressMeasurementEntry_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProgressMeasurementEntry_code_key" ON "ProgressMeasurementEntry"("code");
CREATE INDEX IF NOT EXISTS "ProgressMeasurementEntry_projectId_status_idx" ON "ProgressMeasurementEntry"("projectId", "status");
CREATE INDEX IF NOT EXISTS "ProgressMeasurementEntry_activityId_idx" ON "ProgressMeasurementEntry"("activityId");
CREATE INDEX IF NOT EXISTS "ProgressMeasurementEntry_boqItemId_idx" ON "ProgressMeasurementEntry"("boqItemId");

CREATE TABLE IF NOT EXISTS "ProjectDelayEvent" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "sectorId" TEXT,
  "eventType" TEXT NOT NULL DEFAULT 'PERMIT',
  "title" TEXT NOT NULL,
  "eventDate" TEXT NOT NULL,
  "durationDays" INTEGER NOT NULL DEFAULT 0,
  "affectedActivityIds" TEXT NOT NULL DEFAULT '[]',
  "allegedResponsibleParty" TEXT,
  "evidenceUrl" TEXT,
  "documentId" TEXT,
  "forecastImpactDays" INTEGER NOT NULL DEFAULT 0,
  "reviewStatus" TEXT NOT NULL DEFAULT 'RECORDED',
  "approvedExtensionDays" INTEGER NOT NULL DEFAULT 0,
  "amendmentId" TEXT,
  "recordedBy" TEXT,
  "reviewedBy" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectDelayEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectDelayEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectDelayEvent_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDelayEvent_code_key" ON "ProjectDelayEvent"("code");
CREATE INDEX IF NOT EXISTS "ProjectDelayEvent_projectId_idx" ON "ProjectDelayEvent"("projectId");

CREATE TABLE IF NOT EXISTS "ClaimQuantityReservation" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "invoiceRequestId" TEXT NOT NULL,
  "measurementEntryId" TEXT NOT NULL,
  "boqItemId" TEXT,
  "locationId" TEXT,
  "sectorId" TEXT,
  "reservedQty" DOUBLE PRECISION NOT NULL,
  "unitRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reservedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'DRAFT_RESERVED',
  "releasedBy" TEXT,
  "releasedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClaimQuantityReservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClaimQuantityReservation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ClaimQuantityReservation_invoiceRequestId_fkey" FOREIGN KEY ("invoiceRequestId") REFERENCES "InvoiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ClaimQuantityReservation_measurementEntryId_fkey" FOREIGN KEY ("measurementEntryId") REFERENCES "ProgressMeasurementEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ClaimQuantityReservation_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ClaimQuantityReservation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ProjectLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ClaimQuantityReservation_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "ProjectSector"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_projectId_status_idx" ON "ClaimQuantityReservation"("projectId", "status");
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_measurementEntryId_status_idx" ON "ClaimQuantityReservation"("measurementEntryId", "status");
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_invoiceRequestId_idx" ON "ClaimQuantityReservation"("invoiceRequestId");

CREATE TABLE IF NOT EXISTS "ProjectCloseoutChecklist" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "milestoneCode" TEXT,
  "finalAcceptanceStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "finalAcceptanceDate" TEXT,
  "punchListClosed" BOOLEAN NOT NULL DEFAULT false,
  "asBuiltDocsApproved" BOOLEAN NOT NULL DEFAULT false,
  "retentionReleaseStatus" TEXT NOT NULL DEFAULT 'LOCKED',
  "retentionReleaseAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "retentionReleaseDate" TEXT,
  "retentionClaimId" TEXT,
  "contractVerified" BOOLEAN NOT NULL DEFAULT false,
  "advancePaymentPct" DOUBLE PRECISION,
  "retentionPct" DOUBLE PRECISION,
  "reviewNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectCloseoutChecklist_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectCloseoutChecklist_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectCloseoutChecklist_projectId_key" ON "ProjectCloseoutChecklist"("projectId");
