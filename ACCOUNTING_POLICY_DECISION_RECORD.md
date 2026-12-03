> **Current engineering update — 3 December 2026:** The requester authorized engineering to choose and implement the best option. Option B is implemented: POSTED-only balances in SQL and TypeScript; M24 records balance adjustments and preserves every quarantined journal/line. Formal Financial Controller acceptance remains open because no approver/reference was supplied. The comparison below describes the historical baseline, not current reconciler behavior. See [current completion record](docs/ERP-COMPLETION-2026-12-03.md).

# Financial Controller Decision Record — Conflicting `POSTED` Journal Balance Policy (`R12` / `N06`)

**Organization:** Gulf Contracting & Manpower Co. (AMOAGC)  
**System:** GCM Smart ERP3  
**Baseline:** `remix-aali-erp-20-reviewed.zip` (active verified workspace)  
**Decision Gate Status:** **OPEN (No Documented Approval Supplied — Release Held at `NO-GO`)**  
**Prepared For:** Financial Controller / Chief Accounting Officer  

---

## 1. Executive Summary

When legacy data contains **two conflicting `POSTED` journal entries** sharing the same business reference `(referenceType, referenceId)` with different monetary amounts (the canonical **SAR 100.00 vs SAR 250.00** fixture), both the PostgreSQL SQL migrations (`M7`/`M8`) and the TypeScript reconciliation tool (`scripts/auto-heal-and-reconcile.ts`) preserve **all journal headers and all 4 line rows** and quarantine the later entry under `status = 'DISCREPANCY_REVIEW'` with an immutable `AuditLog` record (`action = 'DISCREPANCY_FLAGGED'`).

Historically, the two paths diverged on **stored `Account.balance`**:
- **SQL migrations (`M7` / `M8`)** rebuild stored `Account.balance` strictly from surviving `status = 'POSTED'` lines (**`100.00 SAR`**), and maintain `100.00 SAR` on rerun.
- **TypeScript reconciler (`scripts/auto-heal-and-reconcile.ts`)** freezes stored `Account.balance` at the pre-reconciliation total (**`350.00 SAR`**) via the `accountsWithDiscrepancies` guard, and maintains `350.00 SAR` on rerun.

The original review required the Financial Controller to select **Option A (`SAR 350.00`)** or **Option B (`SAR 100.00`)** and provide written sign-off before the `R12` gate can be closed.

---

## 2. Source-Verified Fixture & Observed Behavior

### 2.1 Exact Regression Fixtures & Affected Accounts

1. **PostgreSQL SQL Migration Path (`server/postgresql-migration-reconciliation.test.ts`, Test 10, lines 1146–1289):**
   - **Affected Accounts:**
     - `1200` (`id = 'acc-gate-1200'`, Accounts Receivable, `type = 'ASSET'`) — pre-migration stored balance: **`350.00 SAR`**
     - `4010` (`id = 'acc-gate-4010'`, Contracting Revenue, `type = 'REVENUE'`) — pre-migration stored balance: **`350.00 SAR`**
   - **Conflicting `POSTED` Journals sharing `(referenceType = 'INVOICE', referenceId = 'inv-conflict-100-250')`:**
     - Earlier entry: `jv-posted-100` (`JV-GATE-100`, `createdAt = 2026-05-01 10:00:00`, `status = 'POSTED'`) — Dr `1200` `100.00 SAR` / Cr `4010` `100.00 SAR` (2 lines).
     - Later entry: `jv-posted-250` (`JV-GATE-250`, `createdAt = 2026-05-01 11:00:00`, `status = 'POSTED'`) — Dr `1200` `250.00 SAR` / Cr `4010` `250.00 SAR` (2 lines).
   - **SQL Source Citations:**
     - `prisma/migrations/20261110000000_schema_parity_and_accounting_reconciliation/migration.sql` (lines 307–337 quarantine, lines 354–368 audit log, lines 373–391 balance rebuild `WHERE je."status" = 'POSTED'`)
     - `prisma/migrations/20261111000000_safe_journal_discrepancy_forward_fix/migration.sql` (lines 103–133 quarantine, lines 151–164 audit log, lines 171–189 balance rebuild `WHERE je."status" = 'POSTED'`)

2. **TypeScript Reconciler Path (`server/accounting-equivalence.test.ts`, Test 8, lines 726–869; see also `server/auto-heal-dry-run.test.ts`, Test 2, lines 73–173):**
   - **Affected Accounts:**
     - `EQ-ACC-101` (Accounts Receivable, `type = 'ASSET'`) — pre-reconciliation stored balance: **`350.00 SAR`**
     - `EQ-ACC-201` (Contracting Revenue, `type = 'REVENUE'`) — pre-reconciliation stored balance: **`350.00 SAR`**
   - **Conflicting `POSTED` Journals sharing `(referenceType = 'TEST_EQ_ORDER', referenceId = 'REF-CONFLICT-100-250')`:**
     - Earlier entry: `JV-CONF-POSTED-100` (`status = 'POSTED'`) — Dr `EQ-ACC-101` `100.00 SAR` / Cr `EQ-ACC-201` `100.00 SAR` (2 lines).
     - Later entry: `JV-CONF-POSTED-250` (`status = 'POSTED'`) — Dr `EQ-ACC-101` `250.00 SAR` / Cr `EQ-ACC-201` `250.00 SAR` (2 lines).
   - **TypeScript Source Citations:**
     - `scripts/auto-heal-and-reconcile.ts` (lines 606–613 rerun re-detection of existing `DISCREPANCY_REVIEW` / `DISCREPANCY_*` accounts; lines 768–800 quarantine to `DISCREPANCY_REVIEW` + `DISCREPANCY_FLAGGED` audit log; lines 834–846 `accountsWithDiscrepancies` guard skipping stored `Account.balance` overwrite).

*(Terminology note: Neither `R12_DISCREPANCY_HOLD` nor `REVERSED_DUPLICATE` exists anywhere in the codebase. Both execution paths use `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_<original>'`, and `AuditLog.action = 'DISCREPANCY_FLAGGED'`.)*

---

### 2.2 Comparison Matrix Across Execution Paths & Reruns

| Dimension | Pre-Migration / Pre-Reconcile | After SQL Migrations (`M7` / `M8`) | After SQL Migration Rerun | After TS Reconciler (`auto-heal-and-reconcile.ts`) | After TS Reconciler Rerun |
|---|---|---|---|---|---|
| Earlier Entry (`100.00 SAR`) | `status = 'POSTED'`, `referenceType = 'INVOICE'` (2 lines) | `status = 'POSTED'`, `referenceType = 'INVOICE'` (2 lines retained) | `status = 'POSTED'`, `referenceType = 'INVOICE'` (2 lines retained) | `status = 'POSTED'`, `referenceType = 'TEST_EQ_ORDER'` (2 lines retained) | `status = 'POSTED'`, `referenceType = 'TEST_EQ_ORDER'` (2 lines retained) |
| Later Entry (`250.00 SAR`) | `status = 'POSTED'`, `referenceType = 'INVOICE'` (2 lines) | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_INVOICE'` (2 lines retained) | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_INVOICE'` (2 lines retained) | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_TEST_EQ_ORDER'` (2 lines retained) | `status = 'DISCREPANCY_REVIEW'`, `referenceType = 'DISCREPANCY_TEST_EQ_ORDER'` (2 lines retained) |
| Audit Evidence | None | `AuditLog.action = 'DISCREPANCY_FLAGGED'` | Preserved (no duplicate insert) | `AuditLog.action = 'DISCREPANCY_FLAGGED'` | Preserved |
| Retained `JournalEntryLine` Rows | 4 lines (`350.00 SAR` Dr / `350.00 SAR` Cr) | 4 lines (`350.00 SAR` Dr / `350.00 SAR` Cr) | 4 lines (`350.00 SAR` Dr / `350.00 SAR` Cr) | 4 lines (`350.00 SAR` Dr / `350.00 SAR` Cr) | 4 lines (`350.00 SAR` Dr / `350.00 SAR` Cr) |
| Active `POSTED` Line Totals | **`350.00 SAR`** | **`100.00 SAR`** (`250.00 SAR` in `DISCREPANCY_REVIEW`) | **`100.00 SAR`** (`250.00 SAR` in `DISCREPANCY_REVIEW`) | **`100.00 SAR`** (`250.00 SAR` in `DISCREPANCY_REVIEW`) | **`100.00 SAR`** (`250.00 SAR` in `DISCREPANCY_REVIEW`) |
| Stored `Account.balance` (`1200`/`4010` or `EQ-ACC-101`/`EQ-ACC-201`) | **`350.00 SAR`** | **`100.00 SAR`** (rebuilt via `WHERE je."status" = 'POSTED'`) | **`100.00 SAR`** (idempotent rebuild from `POSTED`) | **`350.00 SAR`** (frozen via `accountsWithDiscrepancies` guard) | **`350.00 SAR`** (re-detected via `je.status === 'DISCREPANCY_REVIEW'`) |

---

## 3. Policy Options & Exact Implementation Changes Required

### Option A — Preserve Stored Balances Pending Manual Adjudication (`SAR 350.00`)

- **Accounting Policy Effect:**
  - Previously reported `Account.balance` (`350.00 SAR`) is **not** reduced automatically during migration or reconciliation when conflicting `POSTED` entries exist.
  - Both entries remain preserved with all 4 lines (`jv-posted-100` as `POSTED`, `jv-posted-250` quarantined as `DISCREPANCY_REVIEW` to satisfy the unique `(referenceType, referenceId)` constraint).
  - Stored `Account.balance` (`350.00 SAR`) temporarily includes the `250.00 SAR` `DISCREPANCY_REVIEW` amount (creating a visible variance against `SUM(POSTED lines) = 100.00 SAR`) until a Financial Controller posts an explicit manual adjustment/reversal.
- **Exact Implementation Changes Required (if Option A is selected):**
  1. **Immutable Migrations Preserved:** Do **not** edit applied migrations `M1–M10` (`prisma/migrations/20260811000000` through `20261113000000`).
  2. **New Forward SQL Migration (`M11`, e.g., `20261114000000_align_discrepancy_account_balance_policy`):**
     - Recalculate `Account.balance` for accounts linked to `status = 'DISCREPANCY_REVIEW'` journal entries using `WHERE je."status" IN ('POSTED', 'DISCREPANCY_REVIEW')` (restoring `350.00 SAR` on installations that already ran `M7`/`M8`), while keeping non-discrepant accounts calculated strictly from `WHERE je."status" = 'POSTED'`.
  3. **TypeScript Reconciler (`scripts/auto-heal-and-reconcile.ts`):**
     - Retain the existing `accountsWithDiscrepancies` preservation guard (lines 606–613 and 834–846) and add an explicit disclosure log showing `storedBalance = 350.00`, `postedTotal = 100.00`, and `discrepancySuspense = 250.00`.
  4. **Financial Reporting / Trial Balance Disclosure (`server/routes/finance.ts` / accounting queries):**
     - Ensure trial balance and ledger review endpoints explicitly surface `DISCREPANCY_REVIEW` totals alongside `POSTED` totals so stored balances (`350.00`) and posted-only totals (`100.00`) are reconciled transparently until adjudicated.
  5. **Automated Regressions:**
     - Update `server/postgresql-migration-reconciliation.test.ts` (Test 10) to assert `350.00 SAR` stored balance after `M8–M11` and rerun, and add a parity regression proving SQL migration path and `scripts/auto-heal-and-reconcile.ts` both converge on `350.00 SAR`.
     - Retain `server/accounting-equivalence.test.ts` (Test 8) and `server/auto-heal-dry-run.test.ts` (Test 2) asserting preserved stored balances.

---

### Option B — Rebuild Stored Balances Strictly From Surviving `POSTED` Entries (`SAR 100.00`)

- **Accounting Policy Effect:**
  - Stored `Account.balance` always equals the exact sum of active `status = 'POSTED'` journal lines (`100.00 SAR`) across all execution paths, eliminating any stored-balance vs. posted-trial-balance drift.
  - The later conflicting entry (`250.00 SAR`) is quarantined under `status = 'DISCREPANCY_REVIEW'` (`referenceType = 'DISCREPANCY_<original>'`) with all 2 lines intact and `AuditLog.action = 'DISCREPANCY_FLAGGED'`.
  - If the Financial Controller later determines the `250.00 SAR` entry (or the net difference `150.00 SAR`) is valid, an authorized manual journal adjustment re-posts the approved amount.
- **Exact Implementation Changes Required (if Option B is selected):**
  1. **Immutable Migrations Preserved:** **No new SQL migration required** (`M7` lines 373–391 and `M8` lines 171–189 already recompute `Account.balance` strictly from `WHERE je."status" = 'POSTED'`, yielding `100.00 SAR` on initial run and rerun). `M1–M10` remain unchanged.
  2. **TypeScript Reconciler (`scripts/auto-heal-and-reconcile.ts`):**
     - Remove the `accountsWithDiscrepancies` balance-skip branch (lines 834–846) so `runAutoHealAndReconcile({ execute: true })` recalculates `Account.balance` strictly from `status = 'POSTED'` lines (`100.00 SAR`) on affected accounts, while still keeping `jv-posted-250` quarantined (`DISCREPANCY_REVIEW`), preserving all 4 lines, and writing `AuditLog.action = 'DISCREPANCY_FLAGGED'` plus a console/plan warning documenting the balance adjustment (`350.00 -> 100.00 SAR`).
  3. **Automated Regressions:**
     - Update `server/accounting-equivalence.test.ts` (Test 8) to assert stored `Account.balance === 100.00` after reconciliation and rerun (matching `server/postgresql-migration-reconciliation.test.ts` Test 10).
     - Update `server/auto-heal-dry-run.test.ts` (Test 2) to assert the reconciled `POSTED`-only balance (`1000.00 SAR`) after `--execute` while preserving `--dry-run` zero-write behavior (`123.00 SAR` unchanged in Test 1).
     - Keep `server/postgresql-migration-reconciliation.test.ts` (Test 10) asserting `100.00 SAR` after SQL migrations and rerun.

---

## 4. Required Approval Evidence & Sign-Off Block

To close Gate `R12` / `N06`, the Financial Controller must return a signed/documented approval record containing all fields below (attached to the release ticket or committed to this document):

| Required Approval Field | Recorded Value |
|---|---|
| **Selected Policy Option** | `[ ] Option A (SAR 350.00 — Preserve Stored Balances)` / `[ ] Option B (SAR 100.00 — Rebuild Strictly From POSTED)` |
| **Approver Full Name & Title** | *Pending — Financial Controller / Chief Accounting Officer* |
| **Approval Date (ISO-8601)** | *Pending* |
| **Reference Ticket / Memo ID** | *Pending* |
| **Effective Scope & Historical Treatment** | *Pending (confirm whether existing quarantined accounts, if any, follow the selected policy on upgrade)* |
| **Supporting Rationale / Audit Note** | *Pending* |

**Current Disposition:** **OPEN — NO APPROVAL SUPPLIED.** Do not implement Option A or Option B code changes until documented sign-off is recorded above.
