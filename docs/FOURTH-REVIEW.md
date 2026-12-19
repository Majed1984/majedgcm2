# Fourth review verification

## Commercial controls

Run `npx tsx scripts/report-zero-credit-clients.ts` and `npx tsx scripts/report-uncatalogued-quotations.ts` with a read-only database account. The first reports open orders and the same exposure used by sales. The second lists unmapped lines for catalogue review. Neither changes a credit limit or selects a replacement SKU.

For vendor bill discrepancy overrides from SAR 50,000 inclusive, the required role is **MD / Executive Director** with finance approval permission. A different finance approver can review lower amounts. The server recovers a missing submitter only from one CREATE audit with an actor. Otherwise reconcile the original evidence or cancel and resubmit. Approval and recovery commit together.

M47 and M51 can skip index creation on dirty legacy data. Inspect pg_indexes and resolve duplicates before release. M53 blocks migration on duplicate active orders. The embedded SQL regression in server/native-pg-harness.test.ts reads the three definitions directly from migrations.

```sql
CREATE UNIQUE INDEX IF NOT EXISTS "Proposal_rfqId_unique_nonnull_idx"
  ON "Proposal"("rfqId") WHERE "rfqId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS supplier_bill_number_unique
  ON "VendorBill" (lower(trim("supplierName")), lower(trim("vendorBillNo")));
CREATE UNIQUE INDEX IF NOT EXISTS active_requisition_po ON "PurchaseOrder"("requisitionId")
  WHERE "requisitionId" IS NOT NULL AND status NOT IN ('CANCELLED','REJECTED');
```

## Receipt integrity

M52 links posted and reversed journals with unambiguous payment or cheque references. Before authorizing legacy reversals, review payments with no journalEntryId. The admin simulation and smoke script create illustrative payment records without general-ledger postings. They cannot be reversed as posted receipts.

Production M50 delete inventory in server/services/restricted-deletes.ts

| Caller | Prisma operations |
|---|---|
| server/routes/admin.ts | financeInvoiceLine.deleteMany, financeInvoice.deleteMany, project.deleteMany |
| server/routes/payroll.ts | payrollBatchSource.deleteMany |
| server/modules/projects/project-boq-wbs.service.ts | boqItem.delete |

The five fault-injection cases exercise the data access functions and their HTTP conflict mapping. They do not inject database faults through a live HTTP server.
