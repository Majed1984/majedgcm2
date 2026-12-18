# ADR-0003 — Project module integrity backstops and deferred structural work

Date: 2026-12-18 · Status: Accepted (backstops shipped) / Proposed (deferred items)

## Shipped: migration `20261226000000_project_integrity_backstops` (M43)
- Composite indexes for project-scoped list and aggregate queries (InvoiceRequest, Milestone, ProjectAmendment, Subcontract, SubcontractIpc, SubcontractBackcharge, ProjectRequisition). Mirrored as `@@index` in `schema.prisma`.
- Partial UNIQUE indexes (not expressible in Prisma, so they live only in SQL):
  - `InvoiceRequest_one_pending_progress_claim_key`: one PENDING `PROGRESS_BILLING` claim per project.
  - `InvoiceRequest_one_live_milestone_claim_key`: one non-rejected `MILESTONE_COMPLETION` claim per milestone.
- Each unique index is created only if no existing row violates it; otherwise the migration raises a NOTICE and skips it (no data is deleted, no failure). Re-run the statements after cleaning the duplicates.
- Verified by applying all 43 migrations to an in-process Postgres (PGlite), including the duplicate-skip, cleanup and enforcement paths.
- Operational note: `prisma migrate dev` may report the partial indexes as drift. Do not drop them; use `migrate deploy` in production.

## Deferred (need a decision or a real Postgres test bed)
| Item | Why deferred | Proposed approach |
|---|---|---|
| Money as `Float` → integer halalas or `Decimal(18,2)` | Touches every financial table and ~all services; needs data migration and a dual-write window | Add `*Halalas` shadow columns, backfill, switch reads per module, drop floats |
| `prisma.$use` scoping → `$extends` client extension; fail-closed default | `$use` is removed in Prisma 6; fail-open for roles outside PM/Supervisor | Port to `$extends` query hooks; deny when no scope is resolvable |
| CHECK constraints on status columns | Free-text values in production are unknown | Run `docs/sql/status-vocabulary-audit.sql`, then add CHECKs per table |
| Cascade deletes → Restrict on financial children | FK constraint names must be read from the live DB | Generate from `information_schema` in a staging copy |
| Real FKs for journal and actor references | Legacy rows may reference missing ids | Audit orphans first, then add `NOT VALID` FKs and validate |
| `ActivityDependency.source` column | Import ownership currently uses the last applied batch’s link fingerprints. Unknown and edited links are preserved | Add column (`MANUAL`/`IMPORT`), delete only `IMPORT` on apply |
| `ProjectMembership` role column | Revocation audit cannot record the previous role | Add nullable `role`, backfill from audit log |

## Business rules described in the handoff
- **VAT base on claims: net.** VAT is computed on the net payable of the claim (after retention and advance recovery), in claim approval and in the printed IPC. Already implemented; no change.
- **Working week:** Friday and Saturday are non-working by default (Sun–Thu). A Project Manager (anyone with `projects:edit`) can add them through a project calendar. Already implemented; no change.
- **FAC gates retention release: yes.** Retention release (creation and approval) now requires an approved close-out checklist (final acceptance, contract verified, punch list closed, as-builts approved). A missing checklist now blocks release (previously it skipped the check).
- **Project Manager may approve their own project-fulfilled requisition: yes.** Other roles still cannot review their own request. Self-review is written to the audit log. Fulfilment separation of duties is unchanged.
