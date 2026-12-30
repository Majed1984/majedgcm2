# ADR-0004: Zero-Downtime Migration from IEEE-754 Float to Exact Halala Integer / Decimal Money Storage

- **Status:** Proposed (Planning Only — Not Yet Executed)
- **Date:** 2026-12-19
- **Owners:** Finance Engineering, Database Architecture, Financial Controller
- **Scope:** All monetary columns across the ERP Prisma models (General Ledger, AR/AP, ZATCA Invoicing, Payroll/WPS, Treasury, Sales, Procurement, Projects/BOQ/IPC, Fleet & Manpower Billing). Note: Point of Sale (POS) was removed on purpose on 2026-12-30.

---

## 1. Context & Problem Statement

GCM Smart ERP3 currently stores monetary amounts (SAR) in `Float` (`DOUBLE PRECISION` in PostgreSQL / `REAL` in SQLite), guarded at the application boundary by `roundHalala()` (`Math.round(n * 100) / 100`). While `roundHalala()` eliminates display drift for single arithmetic operations, IEEE-754 binary floating-point storage introduces two enterprise-scale risks:

1. **Cumulative aggregation drift:** `SUM()` across thousands of `JournalEntryLine`, `Payslip`, or `FinanceInvoiceLine` rows in SQL can accumulate sub-halala rounding errors that require tolerance bands instead of exact zero-delta trial balance assertions (`SUM(debitHalalas) = SUM(creditHalalas)`).
2. **Audit & SOCPA compliance:** Exact integer minor-unit storage (`BIGINT` halalas, where `1 SAR = 100 halalas`) or `DECIMAL(18, 2)` guarantees bit-exact equality between database aggregates, ZATCA XML UBL 2.1 payloads, and SAMA WPS bank files.

Because live production databases cannot tolerate an in-place `ALTER COLUMN TYPE` table rewrite (which acquires `ACCESS EXCLUSIVE` locks and breaks rolling Cloud Run deployments), conversion must follow an **expand-and-contract shadow-column strategy**.

---

## 2. Target Representation: Shadow `*Halalas` Columns (`BigInt`)

- Every monetary column `<field>` (e.g., `debit`, `credit`, `totalAmount`, `netSalary`, `balance`, `unitPrice`) receives a paired shadow column `<field>Halalas` of type `BIGINT` (`BigInt?` during expansion, `BigInt @default(0)` after backfill and verification).
- **Why `BIGINT` halalas over `NUMERIC(18,2)`?**
  - Fixed-width 8-byte integer storage, fastest `SUM()` / `GROUP BY` / index performance in PostgreSQL.
  - Exact integer arithmetic in Node.js (`BigInt`) with zero floating-point conversion loss.
  - Supports up to `±92,233,720,368,547,758.07 SAR` (`±9.2 × 10^16 SAR`).
  - Clean conversion helper at JSON/API boundaries: `halalasToSarString(h: bigint): string` and `sarToHalalas(v: string | number): bigint`.

---

## 3. Phased Execution Plan

### Phase 1 — Expand (Additive Schema Migration)
1. Add nullable `<field>Halalas BIGINT` columns for the target module's tables in a new forward migration (`M51+`) without modifying existing `Float` columns.
2. Deploy application code that **dual-writes** both `<field>` (rounded `Float`) and `<field>Halalas` (`Math.round(val * 100)`) inside every write path and Prisma middleware/service helper.
3. Add a database `CHECK` guard (optional per table) asserting `ABS(<field> * 100 - <field>Halalas) <= 0.5` for new rows.

### Phase 2 — Batched Backfill & Parity Reconciliation
1. Run an idempotent, cursor-paginated backfill script (`scripts/backfill-money-halalas.ts --module <name> --batch-size 2000`) during low-traffic windows:
   ```sql
   UPDATE "JournalEntryLine"
   SET "debitHalalas" = ROUND("debit" * 100)::bigint,
       "creditHalalas" = ROUND("credit" * 100)::bigint
   WHERE id IN (...batch...)
     AND ("debitHalalas" IS NULL OR "creditHalalas" IS NULL);
   ```
2. Run a read-only parity audit comparing `ROUND(SUM("debit") * 100)::bigint` vs `SUM("debitHalalas")` per account, per fiscal period, per payroll batch, and per invoice.
3. Require **zero unexplained halala discrepancies** and Financial Controller sign-off before Phase 3. Any legacy sub-halala rounding residuals are logged into an explicit reconciliation report (never silently dropped).

### Phase 3 — Per-Module Read Cutover
Cut over one bounded domain at a time behind a per-module feature flag (`MONEY_HALALAS_READ_<MODULE>=true`), in order of accounting criticality:
1. **Wave A (General Ledger & Treasury):** `Account`, `JournalEntry`, `JournalEntryLine`, `BankAccount`, `BankReconciliation`, `PostDatedCheque`.
2. **Wave B (AR/AP & ZATCA):** `FinanceInvoice`, `FinanceInvoiceLine`, `Payment`, `VendorBill`, `VendorBillItem`.
3. **Wave C (Payroll & Statutory):** `PayrollBatch`, `Payslip`, `WorkerLoan`, `PayrollLoanRecovery`, `FinalSettlement`, `GosiRemittance`.
4. **Wave D (Commercial, Inventory & Projects):** `Proposal`, `Contract`, `SalesOrder`, `PurchaseOrder`, `Material`, `MaterialMovement`, `Project`, `ProjectCost`, `BoqItem`, `InvoiceRequest`, `Subcontract`, `SubcontractIpc`, `SubcontractBackcharge`.
5. **Wave E (Fleet & Manpower Billing):** `Equipment`, `EquipmentUsage`, `EquipmentFuelLog`, `ManpowerVendorAccrual`, `InvoiceReadyRecord`, `PayrollReadyRecord`.

During each wave:
- Reads switch to `*Halalas` columns.
- Dual-write to legacy `Float` columns continues for at least one full monthly close cycle so rollback remains instantaneous.
- Run `NOT VALID` -> `VALIDATE CONSTRAINT` to enforce `NOT NULL` on `*Halalas` columns without long table locks.

### Phase 4 — Contract (Post-Stabilization Cleanup)
Only after all waves have completed at least two clean monthly financial closes and one quarterly VAT/ZATCA filing:
1. Remove dual-write to legacy `Float` columns.
2. Drop legacy `Float` columns in a dedicated forward migration after a verified Cloud SQL snapshot backup.

---

## 4. Rollback Plan

| Stage | Rollback Procedure | Downtime | Data Loss |
|---|---|---|---|
| **Phase 1 (Expand / Dual-Write)** | Roll back Cloud Run revision to previous image. Leave nullable `*Halalas` columns in place (additive schema is backward-compatible). | Zero | None |
| **Phase 2 (Backfill)** | Stop backfill script. Existing application reads only legacy `Float` columns. | Zero | None |
| **Phase 3 (Read Cutover)** | Toggle `MONEY_HALALAS_READ_<MODULE>=false` (or roll back Cloud Run revision). Because dual-write kept legacy `Float` columns synchronized, prior code resumes reading exact values immediately. | Zero | None |
| **Phase 4 (Post-Drop)** | Restore the on-demand pre-migration Cloud SQL backup created by `cloudbuild.yaml` Step `backup-db-pre-migrate`. | Maintenance window | Changes after the backup require reconciliation |

---

## 5. Open Decisions Required Before Execution
1. Confirm whether multi-currency expansion (beyond SAR 2-decimal minor units, e.g., BHD/KWD 3-decimal fils) is needed in the next 24 months; if yes, store `currencyCode` + `minorUnitScale` alongside `BIGINT` minor units.
2. Confirm Financial Controller disposition on legacy sub-halala residuals discovered during Phase 2 parity reconciliation.
