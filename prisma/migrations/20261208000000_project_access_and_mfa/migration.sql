CREATE TABLE "ProjectMembership" (id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE, "projectId" TEXT NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "assignedBy" TEXT NOT NULL);
CREATE UNIQUE INDEX "ProjectMembership_userId_projectId_key" ON "ProjectMembership"("userId","projectId");
CREATE INDEX "ProjectMembership_projectId_idx" ON "ProjectMembership"("projectId");
ALTER TABLE "Document" ADD COLUMN "projectId" TEXT REFERENCES "Project"(id);
UPDATE "Document" d SET "projectId"=p.id FROM "Project" p WHERE LOWER(d."entityType")='project' AND (d."entityId"=p.id OR d."entityId"=p.code);
CREATE TABLE "MfaCredential" ("userId" TEXT PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE, "encryptedSecret" TEXT NOT NULL, "enabledAt" TIMESTAMP(3), "enrollmentExpiresAt" TIMESTAMP(3), version INTEGER NOT NULL DEFAULT 0, "lastCounter" BIGINT NOT NULL DEFAULT -1, "recoveryHashes" TEXT NOT NULL DEFAULT '[]', "updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "MfaChallenge" (id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, "usedAt" TIMESTAMP(3));
CREATE INDEX "MfaChallenge_expiresAt_idx" ON "MfaChallenge"("expiresAt");
-- No grants are inferred from display names or historical projectManager strings.

ALTER TABLE "Notification" ADD COLUMN "projectId" TEXT REFERENCES "Project"(id);
UPDATE "WorkerAssignment" a SET "projectId"=p.id FROM "Project" p WHERE a."projectId" IS NULL AND a.project_id=p.id;
UPDATE "Document" d SET "projectId"=m."projectId" FROM "Milestone" m WHERE LOWER(d."entityType")='milestone' AND (d."entityId"=m.id OR d."entityId"=m.code);
UPDATE "Document" d SET "projectId"=m."projectId" FROM "Stage" s JOIN "Milestone" m ON m.id=s."milestoneId" WHERE LOWER(d."entityType")='stage' AND (d."entityId"=s.id OR d."entityId"=s.code);

CREATE INDEX "MfaChallenge_userId_expiresAt_idx" ON "MfaChallenge"("userId","expiresAt");

ALTER TABLE "MaterialMovement" ADD COLUMN "projectId" TEXT REFERENCES "Project"(id);
