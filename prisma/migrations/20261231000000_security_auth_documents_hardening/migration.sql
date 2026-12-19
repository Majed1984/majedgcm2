-- Group 4: Security Hardening — DB-backed login lockout (4b) and immutable Document classification (4c)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lockedUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastFailedLoginAuditAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastFailedLoginIp" TEXT;

ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "classification" TEXT NOT NULL DEFAULT 'GENERAL';
