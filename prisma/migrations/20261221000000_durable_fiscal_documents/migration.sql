-- Append-only fiscal outbox. No applied migration or historical invoice is rewritten.
CREATE TABLE "FiscalSequence" (
  "id" TEXT NOT NULL,
  "lastCounter" INTEGER NOT NULL DEFAULT 0,
  "lastHash" TEXT,
  "preparingDocumentId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalSequence_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "FiscalDocument" (
  "id" TEXT NOT NULL,
  "sequenceId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "counter" INTEGER,
  "previousHash" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'PREPARING',
  "requestJson" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "invoiceHash" TEXT,
  "signedXml" TEXT,
  "qrCode" TEXT,
  "responseJson" TEXT,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FiscalDocument_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "FiscalSequence"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FiscalDocument_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "FinanceInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FiscalDocument_sequenceId_counter_key" ON "FiscalDocument"("sequenceId", "counter");
CREATE INDEX "FiscalDocument_invoiceId_createdAt_idx" ON "FiscalDocument"("invoiceId", "createdAt");

-- New receipts can safely replay their request identity without re-incrementing stock.
ALTER TABLE "Grn" ADD COLUMN "receiptHash" TEXT;
