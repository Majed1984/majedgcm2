# Enterprise workflow completion

Date: 2 December 2026 (Asia/Riyadh).

## Implemented workflow

| Area | Behaviour |
|---|---|
| Materials | Approval reserves estimated budget with zero actual expense. Matched bills create actual costs; only their billed quantities release the original estimated commitment. Price variance remains visible. |
| Stage budget | Budget exposure equals incurred material costs plus outstanding commitments. Both server approval and the project/Procurement view use the same calculation. Stage locks serialize competing approvals. |
| Existing material records | Forward migration M23 corrects generated SMR commitment costs, keeps audit preimages, restores billed stage provenance, and rebuilds operational cost caches. It does not alter journal entries, account balances, historical migration SQL or approved budget allocations. A preflight stops before writes if nonzero legacy stage actuals cannot be explained by ledger entries or known SMR commitments. Cache/correction preimages are retained in administrator-only migration audit records. |
| Company compensation | An effective HR employment contract governs the reviewed rate. Profile/contract mismatches and overlapping contracts block salary compilation. HR explicitly reconciles current contract compensation to the employee profile using an approval reference and note. Existing payroll snapshots stay intact. |
| Contract lifecycle | HR can close an active contract with a final date and approval evidence before registering its replacement. Overlapping contract creation is rejected transactionally. Sequential changes within a month require HR review of proration through adjustments. |
| Legacy company profiles | When no contract covers the salary month, the preview explicitly identifies the HR profile source and requires the existing HR review acknowledgement. No fabricated contract or attendance is introduced. |
| Leave salary | Normal paid leave continues monthly salary. Authorized HR can cancel a pending duplicate leave-salary adjustment or classify a documented approved encashment. Applied/claimed adjustments cannot be reclassified, and decisions are audited. |
| Proposals | Target margin, deliverables and notes persist on create/edit. Margin accepts 0–100. Commercial content changes invalidate prior approvals; submitted/awarded commercial terms remain protected. Loaded form versions and transactional revision claims prevent stale edits from overwriting reviewed commercial content. |
| Supervisor | May submit assigned-personnel project time. Cannot assign personnel, edit projects, approve time or manage independent requisitions. |

## Verification

Local TypeScript and production build passed. The initial seven focused suites passed 68 tests. PostgreSQL migration/reconciliation and material separation checks passed after extending the expected inventory to M23. HR resolution and CI evidence regression suites passed 16 tests.

Use the latest successful review-branch CI run and its retained logs/artifacts for complete browser/regression and native PostgreSQL results. Native checks include the production container, historical M7 upgrade, concurrent salary claims/material approvals, and a separate-database pg_dump/pg_restore rehearsal comparing every public table's row count and logical content digest. Embedded PostgreSQL results are not labeled as native results.

## Native verification findings repaired

- A production Docker layer could not rename a previously copied Prisma directory (EXDEV). The build now excludes stale generated source and generates a fresh production client after explicitly removing the old output.
- Number generation swallowed PostgreSQL serialization failures, leaving an aborted transaction that surfaced as HTTP 500. It now preserves the original error so the owning transaction can retry and return the correct conflict.
- The shared numbering/audit engine now binds the server database explicitly, avoiding source-relative dynamic import fallback in compiled production bundles. The native container harness verifies a real authenticated client write persists both numbering and audit records.
- An additional browser journey exercises HR contract compensation, paid-leave resolution and the reviewed monthly salary preview.

The native concurrency job passed on real PostgreSQL after the serialization fix. The container build passed after the Prisma generation fix. Native rehearsal also exposed a stale fresh-install migration-count assertion and an initialization readiness race; the harness now uses the manifest count and TCP readiness (not the temporary initialization socket).

## External release gates

Production remains NO-GO until required approval and external acceptance evidence exists:

- Financial Controller's documented decision for the conflicting posted journals (100 SAR versus 350 SAR). No option has been selected by engineering.
- WPS/bank acceptance, live ZATCA validation and cloud-storage recovery against explicitly approved targets. No endpoints or credential configuration locations have been supplied. Simulated issuance is not live clearance; isolated database recovery is not proof of cloud attachment recovery.
- Business-owner acceptance of the workflows and required financial policy decisions.

The local development database was backed up, extended with the nullable proposal fields, and its operational cost caches reconciled without reseeding. The synthetic seed’s operational totals were recomputed from its recorded cost ledger (before/after evidence is retained locally). All 109 table record counts were preserved (apart from any required audit entries), journal/account fingerprints were unchanged, integrity passed and foreign-key violations were zero. No legacy generated SMR cost needed reclassification in this local fixture. No shared/production database, real payment or statutory submission was touched.
