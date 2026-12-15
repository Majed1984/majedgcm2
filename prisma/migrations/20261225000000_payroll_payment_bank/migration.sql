-- Legacy disbursements have no verified bank identity. Leave them unassigned.
ALTER TABLE "PayrollBatch" ADD COLUMN "paymentBankAccountId" TEXT;
ALTER TABLE "PayrollBatch" ADD CONSTRAINT "PayrollBatch_paymentBankAccountId_fkey"
  FOREIGN KEY ("paymentBankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "PayrollBatch_paymentBankAccountId_idx" ON "PayrollBatch"("paymentBankAccountId");
