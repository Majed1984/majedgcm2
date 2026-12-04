-- Wave M7 (M37): Labor Accommodation Camps, Rooms & Bed Roster Tracking

CREATE TABLE IF NOT EXISTS "AccommodationCamp" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "campManager" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 0,
    "dailyRatePerBed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cateringDailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccommodationCamp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AccommodationCamp_code_key" ON "AccommodationCamp"("code");

CREATE TABLE IF NOT EXISTS "CampRoom" (
    "id" TEXT NOT NULL,
    "campId" TEXT NOT NULL,
    "roomNumber" TEXT NOT NULL,
    "building" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 4,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampRoom_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CampRoom_campId_roomNumber_key" ON "CampRoom"("campId", "roomNumber");
CREATE INDEX IF NOT EXISTS "CampRoom_campId_idx" ON "CampRoom"("campId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CampRoom_campId_fkey') THEN
        ALTER TABLE "CampRoom" ADD CONSTRAINT "CampRoom_campId_fkey"
            FOREIGN KEY ("campId") REFERENCES "AccommodationCamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "CampBedAssignment" (
    "id" TEXT NOT NULL,
    "campId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "bedNumber" TEXT,
    "checkInDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkOutDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampBedAssignment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CampBedAssignment_campId_idx" ON "CampBedAssignment"("campId");
CREATE INDEX IF NOT EXISTS "CampBedAssignment_roomId_status_idx" ON "CampBedAssignment"("roomId", "status");
CREATE INDEX IF NOT EXISTS "CampBedAssignment_workerId_status_idx" ON "CampBedAssignment"("workerId", "status");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CampBedAssignment_roomId_fkey') THEN
        ALTER TABLE "CampBedAssignment" ADD CONSTRAINT "CampBedAssignment_roomId_fkey"
            FOREIGN KEY ("roomId") REFERENCES "CampRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CampBedAssignment_workerId_fkey') THEN
        ALTER TABLE "CampBedAssignment" ADD CONSTRAINT "CampBedAssignment_workerId_fkey"
            FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
