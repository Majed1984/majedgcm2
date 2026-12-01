-- Add classification without guessing the category of historical enquiries.
ALTER TABLE "Rfq" ADD COLUMN "enquiryCategory" TEXT;
ALTER TABLE "Rfq" ADD COLUMN "projectDiscipline" TEXT;
