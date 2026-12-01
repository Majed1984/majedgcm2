ALTER TABLE "ProjectRequisition" ADD COLUMN "fulfilmentMode" TEXT NOT NULL DEFAULT 'DEPARTMENT';
CREATE TABLE "ProjectTimeEntry" (
 "id" TEXT NOT NULL PRIMARY KEY, "code" TEXT NOT NULL, "projectId" TEXT NOT NULL, "assignmentId" TEXT NOT NULL,
 "workerId" TEXT NOT NULL, "workDate" TIMESTAMP NOT NULL, "regularHours" DOUBLE PRECISION NOT NULL,
 "overtimeHours" DOUBLE PRECISION NOT NULL DEFAULT 0, "notes" TEXT, "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
 "submittedById" TEXT NOT NULL, "submittedBy" TEXT NOT NULL, "reviewedBy" TEXT, "reviewedAt" TIMESTAMP,
 "reviewNote" TEXT, "nativeTimesheetId" TEXT, "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ProjectTimeEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "ProjectTimeEntry_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "WorkerAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "ProjectTimeEntry_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "ProjectTimeEntry_nativeTimesheetId_fkey" FOREIGN KEY ("nativeTimesheetId") REFERENCES "GroupTimesheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ProjectTimeEntry_code_key" ON "ProjectTimeEntry"("code");
CREATE UNIQUE INDEX "ProjectTimeEntry_projectId_workerId_workDate_key" ON "ProjectTimeEntry"("projectId", "workerId", "workDate");
CREATE INDEX "ProjectTimeEntry_workerId_workDate_idx" ON "ProjectTimeEntry"("workerId", "workDate");
