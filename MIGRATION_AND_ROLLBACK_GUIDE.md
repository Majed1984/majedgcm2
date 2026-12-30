# GCM Smart ERP3 — Database Migration & Rollback Guide

**Organization:** Gulf Contracting & Manpower Co. (AMOAGC)  
**System:** GCM Smart ERP3 — Enterprise Resource Planning  
**Target Architecture:** PostgreSQL (Production) / SQLite (Local Dev & Unit Test)  
**Document Classification:** Engineering & Operations Internal  

---

## 1. Executive Summary & Migration Principles

This document provides technical instructions for executing fresh installations, legacy schema upgrades, and rollback procedures for GCM Smart ERP3.

### Core Principles
1. **Zero Data Loss & Ambiguity Preservation:** No ambiguous legacy records or unlinked purchase orders are discarded during upgrades. They are categorized with audit markers (`AMBIGUOUS_RECONCILIATION_REQUIRED`) for manual review.
2. **Accounting Ledger Invariance:** Posted journals (`JournalEntry` & `JournalEntryLine`) are immutable. Account balance reconciliations compute trial balance debits and credits from posted journal entries rather than overwriting stored totals without verification.
3. **Idempotent Migration Sequencing:** All migration steps use `IF NOT EXISTS` or check constraint existence so migrations can be safely re-run without throwing fatal exceptions on partial execution.
4. **Isolated Restore Guarantee:** Database restorations require an explicit, isolated target path/URL. Overwriting an active production database in-place without confirmation is rejected at the CLI gate.

---

## 2. Shipped PostgreSQL Migration History

The canonical migration directory is located in `prisma/migrations/` and currently contains **54 immutable PostgreSQL migrations (M01–M54)** covering **154 Prisma models**, verified end-to-end by `prisma/migrations-checksum-manifest.json` (`npx tsx scripts/verify-native-postgres-helpers.ts verify-manifest`) and `scripts/check-unindexed-fks.ts`.

| Migration Version | Name | Purpose & Impact |
|---|---|---|
| `20260811000000`–`20261113000000` (M01–M10) | Core ERP baseline & M7/M8/M9/M10 historical parity/token fixes | Initial baseline schema, SMR/3-way match, reconciliation, durable idempotency, ZATCA issuance, `ConsumedDownloadToken` uniqueness. |
| `20261114000000`–`20261227000000` (M11–M44) | Enterprise module waves (Projects, Fleet, Manpower, Payroll, Treasury, POS, ZATCA, Governance) | Full 154-model ERP schema including WBS/CPM scheduling, BOQ/IPC, Fleet/Manpower enterprise waves, Treasury/Fiscal close, POS, HR Portal, MFA, and M44 approval/audit metadata. |
| `20261228000000` (M45) | `payroll_legacy_approval_safety` | Group 1: Payroll approval reviewer history (`approverUserIds`), IBAN change dual-approval (`pendingIban`, `pendingIbanRequestedById`), and legacy backfill companion script (`scripts/backfill-payroll-legacy-identities.ts`). |
| `20261229000000` (M46) | `finance_controls_hardening` | Group 2: Control-account flag (`Account.isControl`), payment voiding/reversal columns, fiscal period unlock/FY-close dual-control, PDC invoice linkage, POS supervisor close approval. |
| `20261230000000` (M47) | `sales_procurement_contract_controls` | Group 3: Explicit `Client.creditUnlimited` flag (replacing `creditLimit <= 0` unlimited behavior), partial unique index on `Proposal(rfqId)` (guarded with `RAISE NOTICE` if legacy duplicates exist). |
| `20261231000000` (M48) | `security_auth_documents_hardening` | Group 4: DB-backed per-account login backoff/lockout columns on `User`, immutable server-assigned `Document.classification` column. |
| `20270101000000` (M49) | `fleet_manpower_payroll_policy_rules` | Group 5: `Equipment.isInternalYardUse`, `EquipmentFuelLog` approval workflow (`status`, `submittedById`, `approvedById`, `approvedAt`), `Worker` vendor OT & holiday cost rates. |
| `20270102000000` (M50) | `data_model_indexes_restrict_checks` | Group 6: Additive creation of 139 missing FK indexes (294/294 relation FKs indexed), conversion of 18 `ON DELETE CASCADE` FKs to `RESTRICT` across 14 financial/audit/project tables via live `pg_constraint` lookup, and guarded `CHECK` constraints on 8 status columns from `docs/sql/status-vocabulary-audit.sql` (skips with `RAISE NOTICE` on legacy violations). |
| `20270103000000` (M51) | `reconcile_status_and_fuel` | Corrected status checks, posted fuel history, login decay, payroll provenance, PO maker and conditional vendor bill uniqueness. |
| `20270104000000` (M52) | `payment_posting` | Unique posting link. Reconcile unmatched receipts before reversal. |
| `20270105000000` (M53) | `active_requisition_po` | Resolve duplicate active orders before deployment. |
| `20270106000000` (M54) | `native_schema_parity` | Index token expiry by user, default new estimates to zero and restrict deletion of projects with site requisitions. |
| `20270107000000`–`20270112000000` (M55–M60) | Journal balance enforcement, contract billing approval, claim retention override audit, idempotency records | Balance triggers, quarantine review, advance approval workflow, claim retention audit fields, and generic `IdempotencyRecord` table. |
| `20270113000000` (M61) | `remove_pos_tables` | Guards against non-empty data with per-table row counts, then drops `PosPayment`, `PosSaleItem`, `PosSale`, and `PosSession`. Point of Sale (POS) was removed on purpose on 2026-12-30. |

> **Module Scope Note:** Point of Sale (POS) was removed on purpose on 2026-12-30. Legacy card clearing account `1025` is retained as inactive in the Chart of Accounts; never delete accounts that have historical journal lines.

> **Pre-Migration Backup Guarantee:** `cloudbuild.yaml` runs `backup-db-pre-migrate` (`gcloud sql backups create --instance=gcm-postgres`) automatically before `migrate-db` (`npx prisma migrate deploy`). See [`docs/adr/ADR-0004-money-decimal.md`](./docs/adr/ADR-0004-money-decimal.md) for the planned zero-downtime `Float -> BigInt *Halalas` migration strategy.

### 2.1 Historical M01–M10 Baseline Checksum Reference (`_prisma_migrations`)

Shared environments that have already applied earlier migrations must retain exact SHA-256 checksums for all previously recorded migrations (`20260811000000` through `20261113000000`):

| # | Migration Directory | SHA-256 Checksum (`migration.sql`) | Shared Environment Status |
|---|---|---|---|
| 1 | `20260811000000_init_postgres` | `27e046cf03d98cb19f5063f270f619bbc1807508b4e5c5b770747f75150a8883` | Immutable (Applied) |
| 2 | `20261021000000_add_stage_cost_line_item` | `682e49d105d47cbf821eec50de94449b93599ded120dc66cbe2244ad066d0bc3` | Immutable (Applied) |
| 3 | `20261101000000_smr_vendor_bill_ipc_backfill` | `70a5751bf79f5c1cbb34f480ebf7702feb6bae52ec927645395327131f860f3f` | Immutable (Applied / Verified) |
| 4 | `20261101010000_automated_data_repair_and_reconciliation` | `e709b91cc7e739acf2eb9587f625397dd3c81146483caeae01c9ddb93a0ddc1f` | Immutable (Applied) |
| 5 | `20261108000000_unify_ready_record_columns` | `b20e70cc8c63ed2211b21b980ab8b95c8550691511494afdf1d380518d6fee2c` | Immutable (Applied) |
| 6 | `20261109000000_durable_idempotency_issuance_settings` | `4461135303f3574eca0d6cf274df068a099e6e1ff68fc78b08d1f03da764ef31` | Immutable (Applied / Verified) |
| 7 | `20261110000000_schema_parity_and_accounting_reconciliation` | `b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80` | Workspace Baseline (`f1967b1f...` Revision 8 recorded checksum paired with `b12a8178...` on-disk checksum and required forward migrations `M8`, `M9`, `M10` in `APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY`) |
| 8 | `20261111000000_safe_journal_discrepancy_forward_fix` | `4a5367f80162b95162f1e4d27cff8a5b40b898beddaed9b6b74a398da7c5c4c4` | Immutable (Applied / Verified) |
| 9 | `20261112000000_consumed_download_token_forward_fix` | `02b7678037e45e300d4dbc7cb2072679c588a2b4abe091e21d3c21c6f7e017d7` | Immutable (Applied / Verified; exact checksum match required in `server.ts`) |
| 10 | `20261113000000_enforce_consumed_download_token_uniqueness` | `0bb16804e327a757926754f747b6ba253d4df34655d6a01e8c1c164097667d6c` | Forward Remediation Migration (Enforces unique `jti` on upgrades from M8 or any recorded M9 variant) |

### 2.2 Forward Upgrade Procedure & Strict Historical Checksum Compatibility (`APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY`)

1. **Do NOT overwrite recorded checksums in `_prisma_migrations`**:
   - Operators must never mutate `checksum` rows in `"_prisma_migrations"` to mask a modified historical migration file. Instead, preserve the exact historical migration files (`1–8` or `1–9`) that were applied to the target environment and deliver all schema/index repairs via separately numbered forward migrations (`20261111000000`, `20261112000000`, and `20261113000000`).
   - In `server.ts`, `APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY` enforces an explicit 4-tuple check whenever a recorded database checksum differs from the on-disk `migration.sql` SHA-256:
     - `migrationName`: `"20261110000000_schema_parity_and_accounting_reconciliation"`
     - `historicalRecordedChecksum`: `"f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637"`
     - `approvedCurrentFileChecksum`: `"b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80"`
     - `requiredForwardMigrations`: `["20261111000000_safe_journal_discrepancy_forward_fix", "20261112000000_consumed_download_token_forward_fix", "20261113000000_enforce_consumed_download_token_uniqueness"]`
   - If the on-disk `migration.sql` for `M7` is modified to any hash other than `b12a8178...`, or if any prerequisite forward migration (`M8`, `M9`, `M10`) is missing or unapplied, `/ready` fails closed with HTTP `503`.
   - Run the forward upgrade with:
     ```bash
     npm run prepare-prod-schema
     npx prisma migrate deploy
     npx tsx scripts/verify-db-sync.ts
     ```
   - `npx prisma migrate deploy` skips all migrations already recorded in `"_prisma_migrations"` (preserving their recorded checksums) and executes only the unapplied forward migrations (such as `20261113000000_enforce_consumed_download_token_uniqueness`).

2. **Environments that already recorded an earlier variant of Migration 9 (`20261112000000_consumed_download_token_forward_fix`)**:
   - Because Prisma skips `20261112000000_consumed_download_token_forward_fix` once recorded, `20261113000000_enforce_consumed_download_token_uniqueness` executes as a new forward step, inspects `pg_index` and `pg_attribute` in `current_schema()`, repairs any non-unique `"ConsumedDownloadToken_jti_key"` index (`indisunique = false`), preserves all existing unexpired token records, and fails clearly if the relation cannot be repaired safely.
   - Note: The synthetic placeholder checksum `a400000000000000000000000000000000000000000000000000000000000004` used in `server/postgresql-migration-reconciliation.test.ts` (Test 9 Scenario D2) to exercise `prisma migrate deploy` skipping an already-recorded M9 is strictly a test fixture and is rejected (`503`) by production `server.ts`.

3. **Environments where Migrations 6, 7, or 8 are still pending (e.g., starting after Migration 3)**:
   - Because Migrations 6, 7, and 8 in this repository already incorporate the multiset line-equivalence checks (`JournalEntryLine` multiset comparison in both directions) and Migrations 9–10 (`20261112000000` and `20261113000000`) create and verify `ConsumedDownloadToken`, running `npx prisma migrate deploy` from Migration 3 applies Migrations 4–10 cleanly in sequence and ends at the verified schema contract.

4. **Environments with a defective same-named non-unique index (`ConsumedDownloadToken_jti_key`), legacy token rows, or non-public schema**:
   - Migration 10 (`20261113000000_enforce_consumed_download_token_uniqueness`) inspects `current_schema()` (supporting both `public` and custom tenant schemas via `?schema=<name>` or `SET search_path`), verifies `"ConsumedDownloadToken"` is a base table (`relkind = 'r'`), validates column types, nullability, defaults, and `ConsumedDownloadToken_pkey` on `id`, inspects `pg_index` and `pg_attribute` to drop and rebuild `"ConsumedDownloadToken_jti_key"` if `indisunique = false` or if indexed on the wrong column, deduplicates colliding `jti` values while preserving the maximum `expiresAt` on the canonical row, and migrates identifiable legacy token rows while failing clearly if an incompatible table contains rows without any usable token identifier.

---

## 2.3 Open Release Gate: Accounting Policy Decision on Conflicting POSTED Journals (SAR 100 / SAR 250 Fixture)

**Release Gate Status:** **OPEN (Held at `NO-GO` Until Signed Off by Financial Controller — Full Decision Record in [`ACCOUNTING_POLICY_DECISION_RECORD.md`](./ACCOUNTING_POLICY_DECISION_RECORD.md))**

When two `POSTED` journal entries share the same `(referenceType, referenceId)` with conflicting amounts — specifically the **SAR 100.00** (`jv-posted-100`) and **SAR 250.00** (`jv-posted-250`) fixture where pre-migration stored `Account.balance` is **350.00 SAR** and pre-migration `POSTED` line total is **350.00 SAR**:

- **Source Evidence:**
  - `prisma/migrations/20261110000000_schema_parity_and_accounting_reconciliation/migration.sql` (lines 307–337, 354–391)
  - `prisma/migrations/20261111000000_safe_journal_discrepancy_forward_fix/migration.sql` (lines 103–189)
  - `scripts/auto-heal-and-reconcile.ts` (lines 589–875)
  - *(Note: Neither `R12_DISCREPANCY_HOLD` nor `REVERSED_DUPLICATE` exists in the codebase; the actual statuses and markers used by both SQL migrations and the TypeScript reconciler are `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_<original>'`, and `AuditLog.action = 'DISCREPANCY_FLAGGED'`.)*

| Metric | Pre-Migration State | Post-Migration State (`20261110` / `20261111`) | Post-Migration Rerun | Post-Reconciler State (`scripts/auto-heal-and-reconcile.ts`) | Post-Reconciler Rerun |
|---|---|---|---|---|---|
| `jv-posted-100` (100.00 SAR) | `status = 'POSTED'`, `referenceType = 'INVOICE'`, 2 lines | `status = 'POSTED'`, `referenceType = 'INVOICE'`, 2 lines retained | `status = 'POSTED'`, `referenceType = 'INVOICE'`, 2 lines retained | `status = 'POSTED'`, `referenceType = 'TEST_EQ_ORDER'`, 2 lines retained | `status = 'POSTED'`, `referenceType = 'TEST_EQ_ORDER'`, 2 lines retained |
| `jv-posted-250` (250.00 SAR) | `status = 'POSTED'`, `referenceType = 'INVOICE'`, 2 lines | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_INVOICE'`, 2 lines retained | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_INVOICE'`, 2 lines retained | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_TEST_EQ_ORDER'`, 2 lines retained | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_TEST_EQ_ORDER'`, 2 lines retained |
| Total Retained Lines | 4 lines (350.00 SAR Dr / 350.00 SAR Cr) | 4 lines (350.00 SAR Dr / 350.00 SAR Cr) | 4 lines (350.00 SAR Dr / 350.00 SAR Cr) | 4 lines (350.00 SAR Dr / 350.00 SAR Cr) | 4 lines (350.00 SAR Dr / 350.00 SAR Cr) |
| Active `POSTED` Journal Total | **350.00 SAR** | **100.00 SAR** (250.00 SAR moved to `DISCREPANCY_REVIEW`) | **100.00 SAR** (250.00 SAR in `DISCREPANCY_REVIEW`) | **100.00 SAR** (250.00 SAR moved to `DISCREPANCY_REVIEW`) | **100.00 SAR** (250.00 SAR in `DISCREPANCY_REVIEW`) |
| Stored `Account.balance` (`1200` & `4010` / `EQ-ACC-101` & `EQ-ACC-201`) | **350.00 SAR** | **100.00 SAR** (rebuilt from `WHERE je.status = 'POSTED'`) | **100.00 SAR** (idempotent rebuild from `WHERE je.status = 'POSTED'`) | **350.00 SAR** (frozen via `accountsWithDiscrepancies` guard at lines 834–846) | **350.00 SAR** (re-detected via `je.status === 'DISCREPANCY_REVIEW'` at lines 607–612) |

**Required Accounting Decision Before Closing This Gate:**
1. **Option A (`SAR 350.00` — Preserve Stored Balances Pending Adjudication):** Keep conflicting `POSTED` entries reflected in stored `Account.balance` (`350.00 SAR`) via a new forward migration (`M11`, preserving `M1–M10` immutable) and retaining `accountsWithDiscrepancies` in `scripts/auto-heal-and-reconcile.ts` until manual controller disposition.
2. **Option B (`SAR 100.00` — Rebuild Stored Balances Strictly From Surviving `POSTED` Entries):** Keep `M1–M10` unchanged and update `scripts/auto-heal-and-reconcile.ts` (lines 834–846) to recompute `Account.balance` (`100.00 SAR`) strictly from `status = 'POSTED'` entries to match the SQL migrations.

See [`ACCOUNTING_POLICY_DECISION_RECORD.md`](./ACCOUNTING_POLICY_DECISION_RECORD.md) for the exact implementation change list and Financial Controller sign-off block. Until documented approval is recorded, **this accounting gate remains OPEN and the overall release disposition remains `NO-GO`**.

---

## 3. Fresh Production Installation

For greenfield deployments onto a newly provisioned PostgreSQL instance:

```bash
# 1. Ensure production environment variables are configured
export NODE_ENV="production"
export DATABASE_URL="postgresql://gcm_erp_admin:<SECURE_PASSWORD>@<DB_HOST>:5432/gcm_erp_prod?sslmode=require"
export JWT_SECRET="<HIGH_ENTROPY_MIN_32_CHAR_SECRET>"

# 2. Switch Prisma schema provider to PostgreSQL
npm run prepare-prod-schema

# 3. Apply all migrations in chronological order
npx prisma migrate deploy

# 4. Verify schema parity across all 68 models and scalar fields
npx tsx scripts/verify-db-sync.ts

# 5. Initialize the immutable System Admin credential (if bootstrapping)
npx tsx scripts/init-production-admin.ts

# 6. Execute read-only production verification (0 database writes permitted)
npx tsx scripts/verify-production-smoke.ts
```

---

## 4. Safe Legacy Upgrade Path

When upgrading an existing production database from GCM ERP v2.x / early v3:

### Step 4.1: Pre-Migration Backup & Checksum Verification
```bash
# Create an immutable snapshot before any migration commands
npx tsx scripts/backup-db.ts

# Verify backup integrity, row counts, and trial balance checksums
npx tsx scripts/verify-backup.ts /tmp/gcm-erp-pre-upgrade.db
```

### Step 4.2: Pre-Migration Accounting Reconciliation & Data Sanitation
Execute the automated healing and reconciliation script in dry-run mode:
```bash
# Dry run: audit discrepancies without modifying database
npx tsx scripts/auto-heal-and-reconcile.ts --dry-run
```
Review the output for:
- Unreceived purchase orders (`ORDERED`) with prematurely generated vendor bills. The reconciler de-links these from automatic Accounts Payable liabilities until Goods Receipt Notes (GRN) are registered. Manual vendor bills with audit trails are quarantined as `BLOCKED_PENDING_GRN` and never deleted.
- Unlinked purchase orders. These are assigned status `AMBIGUOUS_REVIEW` and flagged in the audit log for procurement management clearance.
- Duplicate or conflicting journal entries:
  - If identical amounts, identical individual lines, line multiplicity, account allocations, and matching accounting period (economic equivalence) between an authoritative POSTED entry and an unposted DRAFT duplicate: the unposted DRAFT is safely archived with an audit log. E.g., two 35,000 SAR lines remain distinct from one 70,000 SAR line.
  - If conflicting amounts, different account allocations, split lines, or multiple POSTED entries: **both entries are preserved with full lines intact**. Conflicting records are safely isolated under status `DISCREPANCY_REVIEW` and `referenceType = 'DISCREPANCY_<type>'` with an audit log, allowing the unique constraint to succeed without data loss. Account balances are strictly held unchanged until manual accountant review.

Execute live reconciliation:
```bash
npx tsx scripts/auto-heal-and-reconcile.ts --execute
```

### Step 4.2b: Forward Correction & Backup Recovery for Pre-Existing Environments
For environments where migrations 6 (`20261109000000_durable_idempotency_issuance_settings`) or 7 (`20261110000000_schema_parity_and_accounting_reconciliation`) were applied prior to the line multiplicity and account allocation equivalence fix:

1. **Apply the Executable Forward Migration**:
   ```bash
   # Executes safe forward correction on previously upgraded databases
   npx prisma migrate deploy
   # Or manually apply migration 8:
   # psql -d "$DATABASE_URL" -f prisma/migrations/20261111000000_safe_journal_discrepancy_forward_fix/migration.sql
   ```

2. **Identify Deleted Draft Records from Pre-Upgrade Backup Snapshots**:
   If an earlier deployment applied legacy migrations that compared total amounts (`ABS(totalDebit) < 0.001`) or lumped lines by account without preserving line multiplicity, inspect the pre-upgrade database backup snapshot:
   ```sql
   -- Run on pre-upgrade backup snapshot to find candidate records that had different account allocations or split lines:
   SELECT 
     draft.id AS draft_id,
     draft.code AS draft_code,
     draft."referenceType",
     draft."referenceId",
     draft."totalDebit",
     posted.id AS posted_id,
     posted.code AS posted_code
   FROM "JournalEntry" draft
   JOIN "JournalEntry" posted 
     ON draft."referenceType" = posted."referenceType" 
    AND draft."referenceId" = posted."referenceId" 
    AND draft.id != posted.id
   WHERE draft.status != 'POSTED'
     AND posted.status = 'POSTED'
     -- Line multiplicity or account allocation difference:
     AND (
       (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = draft.id) !=
       (SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" = posted.id)
       OR
       EXISTS (
         SELECT jel_d."accountId", ROUND(jel_d."debit"::numeric, 2), ROUND(jel_d."credit"::numeric, 2), COALESCE(TRIM(jel_d."description"), ''), COUNT(*)
         FROM "JournalEntryLine" jel_d WHERE jel_d."journalEntryId" = draft.id 
         GROUP BY jel_d."accountId", ROUND(jel_d."debit"::numeric, 2), ROUND(jel_d."credit"::numeric, 2), COALESCE(TRIM(jel_d."description"), '')
         EXCEPT
         SELECT jel_p."accountId", ROUND(jel_p."debit"::numeric, 2), ROUND(jel_p."credit"::numeric, 2), COALESCE(TRIM(jel_p."description"), ''), COUNT(*)
         FROM "JournalEntryLine" jel_p WHERE jel_p."journalEntryId" = posted.id 
         GROUP BY jel_p."accountId", ROUND(jel_p."debit"::numeric, 2), ROUND(jel_p."credit"::numeric, 2), COALESCE(TRIM(jel_p."description"), '')
       )
     );
   ```

3. **Restore Preserved Discrepant Records with Full Line Evidence**:
   For any identified records, export their headers and lines from the pre-upgrade snapshot and restore them into the active production database under quarantine:
   ```sql
   -- Restore header with DISCREPANCY_ prefix to avoid unique index violation and isolate for review:
   INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
   VALUES (
     '<RESTORED_DRAFT_ID>',
     '<RESTORED_DRAFT_CODE>',
     '<ENTRY_DATE>',
     '[RESTORED FROM BACKUP] ' || '<DESCRIPTION>',
     'DISCREPANCY_' || '<ORIGINAL_REF_TYPE>',
     '<ORIGINAL_REF_ID>',
     'DISCREPANCY_REVIEW',
     <TOTAL_DEBIT>,
     <TOTAL_CREDIT>,
     NOW()
   ) ON CONFLICT DO NOTHING;

   -- Restore full journal lines verbatim:
   INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
   VALUES 
     ('<LINE_ID_1>', '<RESTORED_DRAFT_ID>', '<ACCOUNT_ID_1>', <DEBIT_1>, <CREDIT_1>, '<DESC_1>'),
     ('<LINE_ID_2>', '<RESTORED_DRAFT_ID>', '<ACCOUNT_ID_2>', <DEBIT_2>, <CREDIT_2>, '<DESC_2>')
   ON CONFLICT DO NOTHING;

   -- Insert audit log documenting restoration:
   INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
   VALUES (
     'audit-res-' || '<RESTORED_DRAFT_ID>',
     'AUD-RES-' || SUBSTRING('<RESTORED_DRAFT_ID>' FROM 1 FOR 8),
     'DISCREPANCY_FLAGGED',
     'JournalEntry',
     '<RESTORED_DRAFT_ID>',
     'Restored previously dropped draft journal entry from backup snapshot; account allocation discrepancy preserved under DISCREPANCY_REVIEW [User: DBA_RECOVERY]',
     NOW()
   ) ON CONFLICT DO NOTHING;
   ```

4. **Verify Ledger Parity with Auto-Heal**:
   ```bash
   npx tsx scripts/auto-heal-and-reconcile.ts --dry-run
   ```

### Step 4.3: Execute Schema Migrations
```bash
# Switch schema provider if targeting PostgreSQL
npm run prepare-prod-schema

# Apply pending migrations
npx prisma migrate deploy
```

### Step 4.4: Post-Migration Parity & Workflow Audit
```bash
# Verify schema parity
npx tsx scripts/verify-db-sync.ts

# Run post-migration integrity suite
npx tsx scripts/verify-post-migration-audit.ts

# Run read-only production verification (0 writes permitted)
npx tsx scripts/verify-production-smoke.ts
```

---

## 5. Rollback Procedures & Disaster Recovery

### Scenario A: Migration Script Failure During Deployment
If `npx prisma migrate deploy` fails due to a locked table or transient constraint:
1. Identify the failed statement from Prisma migration logs.
2. Check `_prisma_migrations` table in PostgreSQL:
   ```sql
   SELECT migration_name, finished_at, rolled_back_at, logs 
   FROM "_prisma_migrations" 
   ORDER BY started_at DESC LIMIT 5;
   ```
3. If marked as failed, mark it rolled back:
   ```bash
   npx prisma migrate resolve --rolled-back "<FAILED_MIGRATION_NAME>"
   ```
4. Address the root cause (e.g., terminate blocking transaction with `pg_terminate_backend`) and re-run:
   ```bash
   npx prisma migrate deploy
   ```

### Scenario B: Full Disaster Recovery & Database Restoration
If database corruption or irreversible data loss occurs:
1. **Never restore directly over active production in place.**
2. Provision an isolated target database or target SQLite path:
   ```bash
   # Target isolated verification database
   RESTORE_TARGET="postgresql://gcm_erp_admin:<PASSWORD>@<DB_HOST>:5432/gcm_erp_restore_test?sslmode=require"
   ```
3. Verify the backup archive integrity first:
   ```bash
   npx tsx scripts/verify-backup.ts --archive=/var/backups/gcm-erp/gcm-erp-backup-snapshot.sql.gz
   ```
4. Execute the hardened restore script into the isolated target:
   ```bash
   npx tsx scripts/backup-db.ts --restore=/var/backups/gcm-erp/gcm-erp-backup-snapshot.sql.gz --target="$RESTORE_TARGET"
   ```
5. Verify financial totals and record integrity on the restored target:
   ```bash
   DATABASE_URL="$RESTORE_TARGET" npx tsx scripts/verify-production-smoke.ts
   ```
6. Once trial balance parity (`totalDebit === totalCredit`) and row counts are confirmed, update the application connection pool (`DATABASE_URL`) to point to the restored instance and restart services.

---

## 6. Verification Checklist Before Go-Live

- [x] All 68 Prisma models match migration SQL (`npx tsx scripts/verify-db-sync.ts --static-only` pre-migration and `npx tsx scripts/verify-db-sync.ts` post-migration).
- [x] Platform-native PostgreSQL Prisma client (`server/generated/prisma-postgres`) is reproducibly and atomically generated from `prisma/schema.prisma` via consolidated `scripts/generate-postgres-client.ts` (with token-verified cross-process lock ownership separating caller wait timeout from dead-owner eviction, atomic staging swap, backup rollback on failure, and `x64`/`arm64` + `debian`/`musl` Linux engine variant verification), imported directly by `server/db.ts` and `scripts/prepare-prod-schema.ts`.
- [x] `Dockerfile.prod` copies `package*.json`, `prisma/`, and `scripts/generate-postgres-client.ts` before `RUN npm ci` so `postinstall` executes with all lifecycle inputs intact.
- [x] Zero unreceived POs converted to AP liabilities (`scripts/auto-heal-and-reconcile.ts`).
- [x] Two distinct authorized approvers enforced on proposal submissions without self-approval.
- [x] Project ownership enforced across nested milestones, stages, costs, and amendments.
- [x] Scoped, single-use download tokens enforced on all PDF/report endpoints with catalog-verified `UNIQUE` index (`ConsumedDownloadToken_jti_key`, Migration 10).
- [x] Fail-closed production readiness probe (`GET /ready` and `GET /api/health/ready`) returns HTTP `503` and prevents accounting/token service initialization (`ensureChartOfAccounts()`) if `prisma/migrations` is missing, empty, unreadable, has missing/0-byte/whitespace-only `migration.sql` files, has a SHA-256 checksum mismatch against `_prisma_migrations.checksum` (requiring full tuple match + applied prerequisite forward migrations in `APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY`), or has any pending/incomplete migration (`M1–M10`), while `GET /health` remains available (`200`) for process liveness.
- [x] `Dockerfile.prod` includes `/app/prisma` (`prisma/migrations`) and `/app/server/generated` in the runner stage with `HEALTHCHECK` polling `/ready`, and Google Cloud Run deployment (`cloudbuild.yaml` and `cloudrun-service.yaml`) configures `--startup-probe` on `/ready` (port 3000) to gate traffic admission and `--liveness-probe` on `/health` (port 3000).
- [x] Explicit `TRUST_PROXY_HOPS` (`0..5`, required in production by `scripts/production-readiness-check.ts`): Set this to the number of proxies in front of the app (Cloud Run behind a load balancer is usually 1 or 2); too low makes every user share one limit, too high lets clients spoof their address.
- [x] Authoritative `ACCOUNTING_TIMEZONE` (IANA timezone, default `Asia/Riyadh`): Fiscal years, accounting period locks, financial statements, dashboard monthly/YTD series, and ZATCA issue dates resolve in `ACCOUNTING_TIMEZONE` (`server/lib/accounting-date.ts`), independent of container `TZ` (UTC). Invalid values fail closed.
- [x] Headless PDF renderer concurrency bounded, JavaScript disabled, and outbound network traffic aborted.
- [x] Representative end-to-end browser UI workflows verified in headless Chromium (Puppeteer) across 15 screens (login, role restrictions, enquiry-to-contract conversion, procurement GRN receipt & 3-way matched vendor billing, ZATCA Phase 2 tax invoice issuance & payment collection, Arabic RTL layout switching, and >100-client invoice customer selection via direct `GET /api/clients/:id` lookup, server-side search, `Load More` pagination with `AbortController`/request-generation concurrency guards across overlapping search/clear/error/retry scenarios, real statutory CR/VAT/city display, and fail-closed `404`/`403` error handling) with zero console errors.
- [x] Full smoke test pipeline passing (`npm run smoke-test`).
- [x] 220 automated unit, integration, and browser UI tests passing across 21 test files on disposable SQLite and **simulated** embedded PostgreSQL 18.6 (`@electric-sql/pglite` `0.5.16`) (`npm test`, with `RUST_LOG` unset).
- [ ] **OPEN EXTERNAL GATE 1:** Clean, uncached `Dockerfile.prod` build and `USER node` container verification against disposable **native PostgreSQL** (see §7 below; blocked in current workspace by missing `docker`/`podman` and native `postgres`).
- [ ] **OPEN EXTERNAL GATE 2 (`R17`):** Authentic historical Migration 7 (`f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637`) upgrade rehearsal on **native PostgreSQL** (see §8 below; blocked in current workspace by missing authentic M7 SQL/snapshot and native `postgres`).
- [ ] **OPEN EXTERNAL GATE 3 (`R12`):** Signed Financial Controller approval on Option A (`SAR 350.00`) vs Option B (`SAR 100.00`) in `ACCOUNTING_POLICY_DECISION_RECORD.md`.

---

## 7. Reproducible External Runbook — Gate 1: Production Image (`Dockerfile.prod`) Against Native PostgreSQL

Execute on a release verification host with **Docker** (or Podman) and **native PostgreSQL 16/17** (`postgres:16-bookworm` or `postgres:17-bookworm`). Do not execute against any production database.

> **Packaged Tooling Note:** `prisma` (`^5.22.0`) is listed in `package.json` `dependencies` and survives `npm prune --omit=dev`, so `npx prisma migrate deploy` runs directly inside the production image as `USER node`. `tsx` is a `devDependency` and is intentionally omitted from the runner image.

```bash
set -euo pipefail

# 0. Capture host versions & isolated Docker network
docker --version
NETWORK="gcm-erp3-verify-net"
PG_CONTAINER="gcm-erp3-pg-verify"
APP_CONTAINER="gcm-erp3-app-verify"
IMAGE_TAG="gcm-smart-erp3:release-verify"
PG_PASS="VerifyOnlyPgPass_2026!"
JWT_SECRET="K9#vM2\$pQ8!xL5@zR3&wN7*tB4^yF6%hJ1_dG0+cS8"
CRON_SECRET="X4!qW9#eR2\$tY7%uI1^oP6&aS3*dF8_gH5+jK0-lZ2"
DB_URL="postgresql://postgres:${PG_PASS}@${PG_CONTAINER}:5432/gcm_erp_verify?schema=public"

docker network create "${NETWORK}"

# 1. Start disposable native PostgreSQL server
docker run -d --name "${PG_CONTAINER}" --network "${NETWORK}" \
  -e POSTGRES_PASSWORD="${PG_PASS}" \
  -e POSTGRES_DB="gcm_erp_verify" \
  postgres:16-bookworm
until docker exec "${PG_CONTAINER}" pg_isready -U postgres -d gcm_erp_verify; do sleep 1; done
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c "SELECT version();"

# 2. Build Dockerfile.prod cleanly without cache and record image digest
docker build --no-cache -f Dockerfile.prod -t "${IMAGE_TAG}" .
docker image inspect "${IMAGE_TAG}" --format '{{.Id}} {{json .RepoDigests}}'

# 3. Verify runner UID/user and packaged Prisma client inside image
docker run --rm "${IMAGE_TAG}" sh -c 'id && ls -la /app/server/generated/prisma-postgres /app/prisma/migrations'

# 4. Scenario A: Fresh (unmigrated) database -> /health=200, /ready=503, Account table absent/uninitialized
docker run -d --name "${APP_CONTAINER}" --network "${NETWORK}" -p 13000:3000 \
  -e NODE_ENV=production -e PORT=3000 -e DATABASE_URL="${DB_URL}" \
  -e JWT_SECRET="${JWT_SECRET}" -e CRON_SECRET="${CRON_SECRET}" \
  "${IMAGE_TAG}"
sleep 3
curl -fsS http://127.0.0.1:13000/health
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:13000/ready)" -eq 503
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c "SELECT to_regclass('public.\"Account\"');"

# 5. Apply all M1-M10 migrations using packaged tooling inside the production image as USER node
docker run --rm --network "${NETWORK}" \
  -e NODE_ENV=production -e DATABASE_URL="${DB_URL}" \
  "${IMAGE_TAG}" npx prisma migrate deploy
# Verify 0 pending migrations on second deploy
docker run --rm --network "${NETWORK}" \
  -e NODE_ENV=production -e DATABASE_URL="${DB_URL}" \
  "${IMAGE_TAG}" npx prisma migrate deploy

# 6. Scenario B: Recovery after M1-M10 applied -> /ready=200, Chart of Accounts initialized, authenticated API works
curl -fsS http://127.0.0.1:13000/ready
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c 'SELECT COUNT(*) AS accounts FROM "Account";'
# Verify authenticated access with a signed token matching JWT_SECRET or seeded System Admin
docker exec "${APP_CONTAINER}" node -e '
  const jwt = require("jsonwebtoken");
  const tok = jwt.sign({ id: "verify-admin", email: "admin@amoagc.sa", role: "System Admin" }, process.env.JWT_SECRET, { expiresIn: "10m" });
  fetch("http://127.0.0.1:3000/api/clients", { headers: { Authorization: "Bearer " + tok } })
    .then(async r => { console.log("GET /api/clients status:", r.status); if (r.status !== 200) process.exit(1); });
'

# 7. Scenario C: Pending migration (simulate M10 unapplied) -> /ready=503, then restore -> /ready=200
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c \
  "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261113000000_enforce_consumed_download_token_uniqueness';"
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:13000/ready)" -eq 503
docker run --rm --network "${NETWORK}" \
  -e NODE_ENV=production -e DATABASE_URL="${DB_URL}" \
  "${IMAGE_TAG}" npx prisma migrate deploy
curl -fsS http://127.0.0.1:13000/ready

# 8. Scenario D: Incomplete/failed migration row -> /ready=503, then repair -> /ready=200
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c \
  "UPDATE \"_prisma_migrations\" SET finished_at = NULL WHERE migration_name = '20261113000000_enforce_consumed_download_token_uniqueness';"
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:13000/ready)" -eq 503
docker exec "${PG_CONTAINER}" psql -U postgres -d gcm_erp_verify -c \
  "UPDATE \"_prisma_migrations\" SET finished_at = NOW() WHERE migration_name = '20261113000000_enforce_consumed_download_token_uniqueness';"
curl -fsS http://127.0.0.1:13000/ready

# 9. Scenario E: Missing / empty / modified migration inventory (mounted read-only tmp dirs) -> /ready=503
EMPTY_DIR="$(mktemp -d)"
docker run --rm --network "${NETWORK}" -p 13001:3000 -v "${EMPTY_DIR}:/app/prisma/migrations:ro" \
  -e NODE_ENV=production -e PORT=3000 -e DATABASE_URL="${DB_URL}" \
  -e JWT_SECRET="${JWT_SECRET}" -e CRON_SECRET="${CRON_SECRET}" \
  --name "${APP_CONTAINER}-empty-inv" -d "${IMAGE_TAG}"
sleep 3
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:13001/ready)" -eq 503
docker stop "${APP_CONTAINER}-empty-inv"
rmdir "${EMPTY_DIR}"

# 10. Scenario F: Database unavailable -> /health=200, /ready=503; then start DB -> /ready=200
docker stop "${PG_CONTAINER}"
curl -fsS http://127.0.0.1:13000/health
test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:13000/ready)" -eq 503
docker start "${PG_CONTAINER}"
until docker exec "${PG_CONTAINER}" pg_isready -U postgres -d gcm_erp_verify; do sleep 1; done
curl -fsS http://127.0.0.1:13000/ready

# 11. Inspect container logs and verify clean SIGTERM graceful shutdown (exit code 0)
docker logs "${APP_CONTAINER}"
docker stop -t 15 "${APP_CONTAINER}"
docker inspect "${APP_CONTAINER}" --format 'ExitCode={{.State.ExitCode}}'

# 12. Cleanup
docker rm -f "${APP_CONTAINER}" "${PG_CONTAINER}"
docker network rm "${NETWORK}"
```

---

## 8. Reproducible External Runbook — Gate 2 (`R17`): Authentic Historical M7 (`f1967b1f...`) Upgrade Rehearsal

**Required External Input (Not Present in Workspace):**
- Either the authentic Revision 8 `prisma/migrations/20261110000000_schema_parity_and_accounting_reconciliation/migration.sql` file whose exact SHA-256 is:
  `f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637`
- **OR** an authentic PostgreSQL dump/snapshot (`pg_dump` custom/SQL archive) captured from an environment that genuinely applied `M1–M7` with that recorded checksum in `"_prisma_migrations"`.

*(Note: Any PGlite 18.6 fixture that manually inserts `f1967b1f...` into `_prisma_migrations` is strictly **simulated evidence** and does not close Gate 2.)*

```bash
set -euo pipefail

# 1. Verify authentic M7 SQL SHA-256 (skip if restoring from an authentic pre-M8 pg_dump snapshot)
AUTHENTIC_M7_SQL="/path/to/authentic_rev8_m7/migration.sql"
echo "f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637  ${AUTHENTIC_M7_SQL}" | sha256sum -c -

# 2. Restore authentic M1-M7 history into a disposable native PostgreSQL database
#    (Either via pg_restore into gcm_erp_m7_rehearsal OR by executing M1..M6 + AUTHENTIC_M7_SQL with Prisma)
#    Confirm recorded M7 checksum before forward upgrade:
psql "${REHEARSAL_DB_URL}" -c \
  "SELECT migration_name, checksum, finished_at FROM \"_prisma_migrations\" ORDER BY started_at;"

# 3. Verify that before M8-M10 are applied, the production container returns /ready=503
#    (APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY requires M8, M9, and M10 to be applied)

# 4. Run real forward upgrade using the packaged production image (M1-M10 unmodified; on-disk M7 = b12a8178...)
docker run --rm --network "${NETWORK}" \
  -e NODE_ENV=production -e DATABASE_URL="${REHEARSAL_DB_URL}" \
  "${IMAGE_TAG}" npx prisma migrate deploy

# 5. Confirm M7 recorded checksum remains f1967b1f... AND M8, M9, M10 are recorded with finished_at IS NOT NULL
psql "${REHEARSAL_DB_URL}" -c \
  "SELECT migration_name, checksum, finished_at FROM \"_prisma_migrations\" ORDER BY started_at;"

# 6. Confirm ConsumedDownloadToken_jti_key exists and is UNIQUE in pg_index
psql "${REHEARSAL_DB_URL}" -c "
  SELECT c.relname AS index_name, i.indisunique
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relname = 'ConsumedDownloadToken_jti_key';
"

# 7. Confirm second npx prisma migrate deploy reports 0 pending migrations
docker run --rm --network "${NETWORK}" \
  -e NODE_ENV=production -e DATABASE_URL="${REHEARSAL_DB_URL}" \
  "${IMAGE_TAG}" npx prisma migrate deploy

# 8. Start production container against upgraded database and confirm /ready=200 + authenticated API 200
curl -fsS http://127.0.0.1:13000/ready
```

---

## 9. Initial Administrator Provisioning & Explicit Ephemeral Preview Mode

### 9.1 Operator Initial Administrator Provisioning (Production)

Browser-based initial administrator bootstrap (`POST /api/auth/bootstrap-admin`) is **disabled by default** in all deployment modes. An empty database (`0` users) never grants anonymous visitors the ability to claim `System Admin`.

#### Recommended Production Path — CLI Provisioning (`npm run init-admin`)
Provision the initial production administrator directly from a trusted operator shell after applying PostgreSQL migrations:

```bash
export NODE_ENV="production"
export DATABASE_URL="postgresql://gcm_erp_admin:<PASSWORD>@<DB_HOST>:5432/gcm_erp_prod?sslmode=require"
export JWT_SECRET="$(openssl rand -hex 32)"
export CRON_SECRET="$(openssl rand -hex 32)"

npm run init-admin -- \
  --email "director@company.sa" \
  --name "Eng. Tariq Al-Mansoor" \
  --role "System Admin"
```

- `scripts/init-production-admin.ts` enforces 12+ character password complexity (uppercase, lowercase, numeric digit, special character, no weak dictionary patterns), rejects demo domains (`@gcm-demo.com`, `@example.com`), hashes with `bcryptjs` (12 salt rounds), and atomically writes the `User` record, the database-enforced singleton claim (`SystemSetting.key = 'INITIAL_ADMIN_BOOTSTRAP_CLAIM'`), and an `AuditLog` entry (`INIT_PRODUCTION_ADMIN`) inside a single transaction.

#### Optional Temporary Browser Setup (Operator-Authorized Only)
If an operator intentionally wants to complete first-run setup through the browser UI:

1. Generate a high-entropy, unpredictable setup credential (distinct from `JWT_SECRET` and `CRON_SECRET`):
   ```bash
   export INITIAL_ADMIN_BOOTSTRAP_ENABLED="true"
   export INITIAL_ADMIN_SETUP_TOKEN="$(openssl rand -hex 32)"
   ```
2. Keep `INITIAL_ADMIN_SETUP_TOKEN` exclusively in server-side runtime secrets (never in frontend build variables, URLs, public status payloads, or logs).
3. Open the login page, enter the operator setup credential, full name, corporate email, and a strong 12+ character password, and submit.
4. On success, the server atomically inserts the singleton `SystemSetting` claim (`PRIMARY KEY ("key")`), creates the `System Admin` user, and records `INITIAL_ADMIN_BOOTSTRAPPED` in `AuditLog` (without storing any password or setup credential). Subsequent or concurrent attempts return `409 Conflict` (`ADMIN_ALREADY_PROVISIONED`), and the closed state persists across restarts.
5. Remove `INITIAL_ADMIN_BOOTSTRAP_ENABLED` and `INITIAL_ADMIN_SETUP_TOKEN` from the deployment environment immediately after provisioning completes.

### 9.2 Unambiguous Ephemeral Preview Mode (Non-Production Only)

Preview-mode activation is centralized in `resolvePreviewModePolicy()` (`server/init-env.ts`) so startup validation, database initialization, `/api/auth/setup-status`, UI banners, and ZATCA runtime guards always agree.

Ordinary production deployments (`NODE_ENV=production`) with missing or partial configuration **always fail closed**. A failed database connection never falls back to a temporary database.

Ephemeral preview mode activates **only** under one of two unambiguous policies on a SQLite-schema deployment:

1. **Explicit Preview Opt-In (Recommended for Preview Deployments):**
   - Set `GCM_ALLOW_EPHEMERAL_PREVIEW="true"` in the preview deployment configuration.
   - Setting `GCM_ALLOW_EPHEMERAL_PREVIEW="false"` **always** disables preview mode regardless of any cloud runtime metadata.
   - Any other non-empty value for `GCM_ALLOW_EPHEMERAL_PREVIEW` fails startup validation closed.
2. **Authoritative AI Studio Hosted Preview (Automatic Recognition When `GCM_ALLOW_EPHEMERAL_PREVIEW` Is Unset):**
   - Activates **only** when **all** of the following hold simultaneously:
     - `NODE_ENV="production"` and the compiled Prisma schema uses SQLite (`provider = "sqlite"`).
     - `K_SERVICE` is present and matches an AI Studio hosted-preview service name (`/^ais-pre-[a-z0-9-]+$/i`). `APP_URL` alone **never** authorizes ephemeral storage when `K_SERVICE` is absent or names a generic/production service.
     - Any present runtime metadata (`APP_URL`, `K_CONFIGURATION`, `K_REVISION`) is strictly consistent with `K_SERVICE` (contradictory `K_SERVICE` / `APP_URL` / `K_CONFIGURATION` / `K_REVISION` fails closed).
     - No external production persistence or signing secrets (`DATABASE_URL`, `JWT_SECRET`, `CRON_SECRET`) are configured (partial production configurations never silently degrade into ephemeral preview).

When ephemeral preview mode is active:
- **Temporary storage:** Uses disposable SQLite storage (defaults to `file:/tmp/gcm-erp3-preview.db`); data is not durable across container restarts or scaling events.
- **Instance-local sessions:** Generates 256-bit in-memory `JWT_SECRET` and `CRON_SECRET` if omitted (never printed to logs); tokens invalidate on restart or across separate instances.
- **Simulation-only ZATCA:** Startup rejects `ZATCA_SIMULATION_MODE=false` or `ZATCA_ENVIRONMENT=production`, and `ConfigurableZatcaProvider` enforces simulation mode at runtime so live ZATCA gateways cannot be contacted.
- **Same bootstrap protection:** Anonymous initial-admin takeover remains disabled by default; browser bootstrap still requires `INITIAL_ADMIN_BOOTSTRAP_ENABLED="true"` + a strong `INITIAL_ADMIN_SETUP_TOKEN`.
- **Visible UI & log notices:** Startup logs emit `[EPHEMERAL PREVIEW MODE]`, and both the login screen and authenticated workspace display bilingual (EN/AR) non-production preview banners.

### 9.3 Transitioning From Ephemeral Preview to Persistent Production

Preview data and accounts stored in `/tmp/gcm-erp3-preview.db` are **disposable and must be discarded** when promoting to production:

1. **Unset ephemeral preview mode:** Remove `GCM_ALLOW_EPHEMERAL_PREVIEW` (or set `GCM_ALLOW_EPHEMERAL_PREVIEW="false"`).
2. **Switch to managed PostgreSQL:** Configure a persistent PostgreSQL `DATABASE_URL` (`postgresql://...`) and build/run with the PostgreSQL Prisma schema (`npm run prepare-prod-schema`).
3. **Provision persistent secrets:** Set high-entropy, distinct `JWT_SECRET` and `CRON_SECRET` (minimum 32 characters each, stored in your secret manager — never reuse ephemeral preview keys).
4. **Apply canonical migrations:** Run `npx prisma migrate deploy` and `npx tsx scripts/verify-db-sync.ts`.
5. **Provision fresh production administrator(s):** Run `npm run init-admin` (do **not** migrate preview SQLite accounts or test transactions into production). Ensure `INITIAL_ADMIN_BOOTSTRAP_ENABLED` is unset or `"false"` after provisioning.
6. **Configure live compliance only after go-live sign-off:** Configure `ZATCA_SIMULATION_MODE`, `ZATCA_ENVIRONMENT`, and statutory certificates only on the persistent production deployment after all release gates pass.

---

## 10. User Email Identity Policy & Case/Unicode-Variant Duplicate Resolution

### 10.1 Single Canonical Email Normalization Contract
- **Canonical form (single stable contract everywhere):** `email.normalize("NFC").trim().toLowerCase().normalize("NFC")` (the trailing `.normalize("NFC")` stabilizes characters whose lowercase form decomposes, such as `İ`, guaranteeing strict idempotence across repeated normalization).
- **Validator & local-part/domain policy:** Preserves existing accepted addresses (`<= 180` characters, `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`), including internationalized / accented addresses such as `Üser@Acme.test`. Surrounding ASCII and Unicode whitespace is stripped (`trim()`), composed and decomposed Unicode forms are unified (`NFC`), and Unicode-aware case folding (`toLowerCase()`) is applied consistently across all server and browser entry points (`server/lib/email-identity.ts`, `src/lib/emailValidation.ts`, `server/routes/auth.ts`, `server/routes/admin.ts`, `server/lib/admin-provisioning.ts`, `scripts/init-production-admin.ts`, `scripts/check-email-conflicts.ts`, `ensureDefaultUsers()`, `prisma/seed.ts`, `src/components/Login.tsx`, and `src/components/AdminModule.tsx`).
- **Engine-consistent lookup (`findUsersByNormalizedEmail`):** Evaluates `normalizeEmail(row.email) === normalizeEmail(input)` in JavaScript over the lightweight `{ id, email }` directory projection rather than SQL `LOWER(TRIM("email"))`. This guarantees identical ASCII, accented/Unicode (`Ü` ↔ `ü`), NFC/NFD (`U\u0308` ↔ `Ü`), and whitespace behavior across both SQLite (whose built-in `LOWER()` is ASCII-only) and PostgreSQL (regardless of database collation), and keeps login matching, write-collision detection, and read-only conflict reporting 100% aligned.
- **Browser form alignment, session ownership & bounded error recovery:** Login, bootstrap, and admin user forms keep `<input type="email">` with `noValidate` and run the shared `validateCanonicalEmail()` contract in React submit handlers so browsers do not block valid non-ASCII addresses with HTML5's ASCII-only email regex while still displaying clear localized EN/AR validation errors for malformed input. `src/lib/authSessionOwnership.ts` and `src/App.tsx` tag authenticated Axios requests with their exact nonempty bearer token, strip authorization headers on public auth routes, and require a nonempty matching active session token before any response-originated `401` or `403` (`TOKEN_EXPIRED`/`SESSION_REVOKED`) or logout event can clear an active session (protecting newer sessions from delayed tokenless `401`s, obsolete-token `401`/`SESSION_REVOKED` responses, delayed `/api/auth/me` successes, and concurrent public login failures, while preserving explicit sign-out). `src/components/ErrorBoundary.tsx` bounds automatic stale-chunk/dispatcher recovery with a finite, build-and-signature-scoped budget in `sessionStorage` (`gcm_error_recovery_v1`, max `1` per signature / `2` per build, no time-based cooldown reset), rendering usable manual Reload / Return Home controls when exhausted or when storage is unavailable.
- **Write paths & concurrency safety:** `POST /api/admin/users`, `PUT /api/admin/users/:id`, `POST /api/auth/bootstrap-admin`, `scripts/init-production-admin.ts`, `ensureDefaultUsers()`, and `prisma/seed.ts` canonicalize all new and updated email addresses and run normalized pre-write collision checks inside serializable transactions (`runSerializableUserWriteTransaction`) backed by the database `User_email_key` unique constraint (`409 EMAIL_ALREADY_EXISTS` on collision, excluding the target user ID on updates, and controlled `409 EMAIL_WRITE_CONFLICT` when bounded serialization/lock retries are exhausted).
- **Schema compatibility:** `M1–M10` remain byte-for-byte unchanged. No destructive or failing unique-index migration is forced onto upgraded databases that might contain pre-existing case-variant or Unicode-variant rows.

### 10.2 Handling Pre-Existing Case/Unicode-Variant Duplicates (Fail-Closed & Non-Destructive)
If an upgraded database contains two or more `User` records that normalize to the same address (for example `Legacy.Admin@Acme.test` + `legacy.admin@acme.test`, or `Öwner@Acme.test` + `öwner@acme.test`):
1. **Authentication fails closed:** `POST /api/auth/login` rejects login with the generic non-disclosing error `HTTP 401 { "error": "Invalid credentials" }` without picking a winner, leaking account existence, mutating records, or logging passwords/hashes.
2. **Actionable internal diagnostics:** The server logs `[AUTH_IDENTITY_CONFLICT]` with the normalized email and conflicting user IDs, and persists a `LOGIN_IDENTITY_CONFLICT` record in `AuditLog` (zero credentials).
3. **Read-only operator inspection:** Operators can inspect conflicts via either:
   - CLI: `npm run check-email-conflicts` (exits `0` when clean, `2` when conflicts exist; outputs conflicting IDs, stored emails, roles, and active states without exposing password hashes), or
   - Admin API: `GET /api/admin/users/email-conflicts` (requires `admin:view` permission).
4. **Deliberate operator resolution:** Operators resolve each conflict intentionally using `PUT /api/admin/users/:id` (reassigning the duplicate account's email to a distinct canonical address, or deactivating and renaming it) so that user IDs, roles, password hashes, activity states, audit trails, and linked records are never silently merged or deleted.

## Third review deployment checks

1. Regenerate the Prisma client for the deployment platform. Run `npx tsx scripts/verify-native-postgres-helpers.ts verify-manifest` and `npx tsx scripts/check-unindexed-fks.ts`. Rehearse both a fresh database and an upgrade on native PostgreSQL, including the authentic historical M7 case. Validate a restore of the on-demand backup before production changes.
2. Apply the approved PostgreSQL deployment schema through the existing migration job. M51 must follow M50. A local SQLite schema push cannot establish PostgreSQL readiness. Keep new application instances out of rotation until the database, generated client and app version match.
3. Run [status inventory](docs/sql/status-vocabulary-audit.sql) and [exception queries](docs/sql/third-review-exceptions.sql). Resolve unvalidated constraints and duplicates with the record owners. Verify the two unique indexes explicitly. The conditional M47 RFQ index and normalized supplier bill expression index live in SQL. Prisma schema diff alone cannot establish that either exists. Never delete historic transactions to clear this check.
4. After migration, Cloud Build runs `npm run backfill:payroll-identities` in report mode. Operators can run `npm run --silent backfill:payroll-identities > payroll-review.csv` in a restricted shell. The report lists missing identity snapshots by batch and payslip ID, with MATCH, CHANGED or UNVERIFIED. The comparison only covers parsable Worker audit history. Confirm actual bank and identity evidence separately. Missing approver records require independent reapproval.
5. Only after documented payroll review of **all** affected records, with writes paused and a recoverable backup, may an operator run `npm run backfill:payroll-identities -- --accept-current`. This accepts current values for eligible missing snapshots across the database. It cannot prove historical approval. Re-run the report and reconcile all outstanding exceptions against the payroll and WPS registers. Do not put this flag in automatic deployment.
6. Hold supplier discrepancies without a known submitter. Finance should locate the original documented maker, obtain a director's review and follow the controlled cancellation and re-entry process with a different reviewer. Keep prior entries and evidence. This release does not grant authority to bypass the maker check. Duplicate invoice numbers can prevent re-entry, so resolve those with Finance before proceeding.
7. Populate secrets through the deployment secret store. Use separate `JWT_SECRET`, `CRON_SECRET` and `MFA_ENCRYPTION_KEY` values. The MFA key must be 64 hexadecimal characters. Preserve the existing encryption key for enrolled users. Omit `MFA_REQUIRED_ROLES` to use the derived roles, or supply a superset. Use positive integer pool limits. Review `GEMINI_DAILY_REQUESTS` (default 50 per user per UTC day, counted before provider execution). A zero limit disables requests.
8. Verify privileged login, MFA, approval separation, stock, bank balances and payroll after deployment. If rollback is required, stop writes, keep the journal and use the tested backup and reconciliation procedure. Never rewrite applied migrations. For login cooldown recovery, use `npm run unlock:user -- OPERATOR_ID USER_ID TICKET` from a restricted operator shell with the explicit database URL. Preview is the default. Append `--execute` only for a verified request.
