-- M40: Contract Metadata & End-to-End Workflow Recorrection
-- Persists contract start/end validity dates, scope description, and structured rejection reason.

ALTER TABLE "Contract"
    ADD COLUMN "description" TEXT,
    ADD COLUMN "startDate" TIMESTAMP(3),
    ADD COLUMN "endDate" TIMESTAMP(3),
    ADD COLUMN "rejectReason" TEXT;
