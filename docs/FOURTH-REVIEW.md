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

## Payroll and workforce operations

**Requires HR/legal sign-off.** No defaults changed. Review sick-pay factors (days 1–30 at 100%, 31–90 at 75%, thereafter 0% including day 120) and explicitly set the applicable sick-pay period. Confirm Ramadan start/end dates and the six-hour day. Confirm overtime divisor 240, the 1.5 × basic / 176 floor, deduction cap 50% and the active non-control penalty revenue account 4095 with HR and Finance. No calendar dates were inferred.

In Admin settings, enter the reference and proposed values. A 202 means the change is pending. Save unrelated changes separately. A second person with admin edit and payroll approve privileges reviews the stored patch and approves it by ID. The request is consumed once. New proposals supersede earlier pending requests. Resubmit after intervening settings changes. The existing extra Admin restriction above 50% still applies. A software approval is separate from legal review.

Run `npx tsx scripts/backfill-payroll-legacy-identities.ts` without flags to report. The sample in docs/sql/third-review-exceptions.sql is from an isolated fixture. No live account or identity changes were authorized. Review each exception against historical records before considering the explicit bulk acceptance option.

## Verification map

| Item | Implementation | Regression evidence |
|---|---|---|
| 1.1–1.4 | src/App.tsx, server/routes/auth.ts, .github/workflows/enterprise-ci.yml | admin-bootstrap-preview, login-email-identity, database-config, resource-governance, rbac-role-matrix and PDF workflows |
| 2.1–2.2 | M52, prisma/seed.ts, server/routes/finance.ts and treasury.ts | native-pg-harness M52 links unique payment and clearing postings, group2-finance-controls recorded posting cases and 2e |
| 2.3–2.4 | Finance control accounts and restricted-deletes.ts | group2-finance-controls 2b and five M50 conflict cases |
| 3.1–3.2 | Both report scripts, quotation-catalogue.ts, RFQ, sales and transaction routes, RfqTransaction.tsx | group3-sales-contracts 3b, material-supply-trading-chain, erp-workflow-recorrection-e2e |
| 3.3 | M53 and three-way-matching.service.ts | native-pg-harness duplicate index test and group3-sales-contracts MD approval and recovery |
| 4.1, 4.3 | server.ts, server/lib/api-boundary.ts | group4-security enumerates mutating routes and exercises the shared middleware with cookie requests and synthetic exception responses. The protection applies to mounted JSON and send responses, not standalone routers. |
| 4.2 | server/services/money-field-access.ts | group6-data-model schema coverage, role matrix, details and uploadMetadata, reports-masking |
| 5.1, 5.5 | backfill-payroll-legacy-identities.ts and migrate-document-storage.ts | group1-payroll-safety 1a, document-storage-migration and group5 maintenance audit scan |
| 5.2–5.3 | payroll-calendar.ts, server/utils.ts, routes/admin.ts and AdminModule.tsx | group5 sick-pay splits, Ramadan dates, basic-only overtime and independent payroll approval |
| 5.4 | dispatch-eligibility.ts, manpower-compliance.service.ts, manpower-enterprise.service.ts and fleet, manpower and project-requisitions routes | group5 dispatch service matrix, manpower-wave-m4-m5, fleet-wave-f3, project-requisitions and workflow-remediation-dec05 |

The four dispatch service cases exercise the shared gate. Enterprise worker profiles display compliance and are not themselves dispatch commands. Browser tests run in Linux CI. Embedded PGlite tests are not native PostgreSQL acceptance.
