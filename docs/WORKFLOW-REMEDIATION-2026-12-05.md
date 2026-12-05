# Workflow remediation — 5 December 2026

## Scope and release disposition

This change addresses audit F01 and the interrupted Manpower canonical-timesheet work identified under F16. The [system audit](SYSTEM-WORKFLOW-AUDIT-2026-12-05.md) and [Manpower study](MANPOWER-MODULE-STUDY-2026-12-04.md) remain historical reports of their recorded source snapshots. Their diagnostic passes reproduce defects; they are not release acceptance tests.

**Overall release remains NO-GO.** Fixing this slice does not resolve the other audited financial and operational integrity findings. No live banking or ZATCA acceptance, production database changes, deployment, historical journal reconciliation, or controller approval is represented here. This work uses disposable test databases. The merge incorporates main's existing M28–M37 migrations without editing applied SQL; the remediation itself adds no corrective migration.

## Implemented mechanisms

| Area | Final path and behavior | Acceptance coverage |
|---|---|---|
| F01: production IPC bypass | `server/routes/api/index.ts` has no IPC registration; it passes through to `server/routes/projects.ts` → `server/routes/project-claim-handlers.ts` → `createProjectClaim` → serializable claim/audit writes. Preserves newer main's canonical claim response and project-financial clearance and shared calculation, ceiling, scope, terminal-project, attribution, submission fingerprint and replay checks. | `production-route-integrity.test.ts` mounts the API root before the project router, matching production. Checks production and directly mounted paths, denied roles, assigned-project scope, invalid/zero-net/over-ceiling claims, concurrency and audit rollback. |
| Canonical Manpower creation | General timesheets, requirement timesheets and deployment output generation → `createManpowerTimesheet` → project/requirement/group/worker locks → attendance/roster validation → one unapproved source and mandatory audit. No financial records before approval. | Mixed-alias races in SQLite and embedded PostgreSQL; two-process mixed-alias races in `manpower-output-security.test.ts`. |
| Worker work-coverage invariant | Project-native time and Manpower creation/approval use `assertUnclaimedManpowerWork`. Sorted worker locks protect the global period check. `manpowerWorkConflict` performs two parameterized existence-only queries outside assigned-project filtering; it cannot return foreign project identities. Ordinary request raw SQL stays forbidden. | Assigned-project security regressions and hidden-project overlap test: reject conflicting work without revealing the foreign source. |
| Independent approval | Real authenticated submitter recorded by label and typed user ID on new canonical sheets. Same submitter cannot approve or reject. A separate authorized reviewer promotes recorded attendance or explicitly reviews hours. Approved/consumed/invoiced sources retain their existing mutation protections. | Self-review 403, independent approval, repeat approval, explicit-zero preservation, and rejection/resubmission regressions. Browser coverage checks the blocker and reviewer action. |
| Financial outputs and project projection | Authorized approval → payroll/billing eligibility, vendor-subcontractor exclusion and project billing-model checks → source-keyed ready records → burdened operational ProjectCost with stage attribution → recalculated project actual → mandatory audit, in one transaction. Budget stays intact. A nonbillable/nonpayroll worker may still have operational project cost. | Trigger-injected audit/output/projection failures roll back the source and derived records. PostgreSQL variants cover mixed creation and projection failure. |
| Review UI | Detail API returns `canApprove` and `reviewBlocker`. `TimesheetDetail.tsx` suppresses submitter review actions, displays an English/Arabic explanation, and surfaces backend approval errors. Holiday hours are displayed and independently adjustable, including an explicit zero review. | Production-bundle browser test signs in as submitter and independent reviewer; checks English/Arabic blocker and one resulting financial source. |

Rejection without hour adjustments records its decision in the mandatory audit but does not certify the initial zero approved hours. A previously explicit zero-hour review remains intact after rejection/resubmission. This avoids both accidental zero wages and replacement of intentional zero adjustments.

## Merge reconciliation

The user authorized merge after the initial checkpoint. Reconciliation with main `303b28c` preserves its Fleet F3–F4, Project P3–P6 and Manpower M4–M7 mechanisms. Three content conflicts were resolved in the API, project and Manpower routers. The removed shadow IPC handler stays removed. Canonical timesheets now retain holiday attendance, stage links and typed submitter IDs; approval retains burdened costing, subcontractor payroll exclusion and lump-sum/BOQ billing suppression alongside eligibility controls and atomic projection.

The newer main dependency declarations match the verified review branch, but its pruned lockfile crashes a fresh CI installation (`edgesOut` on null). The prior tested lockfile is retained; no dependency declarations or resolved package versions are upgraded.

A pre-existing type error in final-settlement leave encashment was corrected by explicitly selecting annual leave when calling the existing calculation. Integration regressions check holiday pay and stage costing, vendor exclusion, lump-sum suppression, and preservation of a reviewer's explicit zero holiday adjustment after return/resubmission.

The first combined full suite reached **641/647 passed**. Six failures identified stale inventory expectations (115 models / 27 migrations) and an incorrect assumption that the output-generation alias must win a mixed-route race. Recovery/reseed checks now cover all 137 models, migration rehearsals cover all 37 pinned SQL files, and exactly one mandatory creation audit is required regardless of which alias wins.

The demo seed now covers the 22 added models with linked synthetic Fleet, BOQ, subcontract, field-operations, camp, outsourced-labor and statutory records. Pending actions remain draft; posted demo examples have balanced linked journals. New records are seeded atomically and cleared before their parents on reseed. A second complete reseed checks all models, 17 roles and foreign keys, while also checking unposted drafts, inventory quantities and demo journal balance. No configured application database was reseeded by this merge verification.

Local reconciled checks: **31/31 integrity/access/personnel tests pass**. After the inventory corrections, **39/39 recovery/reseed/multi-process/migration tests pass**, followed by **10/10 final reseed/recovery checks** with explicit draft, stock and journal assertions. The seven-file cross-module selection has **56 passed and one sandbox-blocked PDF case**; the case reaches Chromium PDF rendering after its camp/roster/Worker 360 checks. TypeScript and production build are checked again after final integration edits. Combined-source CI must pass before the merge into main; prior branch results below are historical evidence only.

## Verification before reconciliation

- Initial focused verification: **49/49 passed across six files** (SQLite and embedded PostgreSQL). Subsequent tests add rejection/resubmission and broaden the two-process creation race.
- Broader local API/unit selection: **552 passed, 2 failed / 79 files** before correcting two IPC fixtures that assumed unapproved advance recovery and an unreviewed predecessor. The corrected procurement/IPC suite then passes **13/13**, including denied self-review and independent approval. This is a targeted rerun, not a fresh all-green full suite.
- Subsequent Manpower selection: **33 passed, 1 blocked PDF case / four files**. The case reaches the PDF launch after verifying pay/billing and the repaired rejection/resubmission sequence.
- TypeScript and production build pass locally; existing bundle-size warnings remain.
- **27/27 migration checksums** pass; historical applied SQL is unchanged.
- Local Chromium/PDF execution is blocked by the sandbox. Browser assertions require Linux CI on the feature commit; a local launch failure is not an application acceptance pass.
- Initial feature commit `39e55b4` passes native production-container Gate 1 and authentic historical-M7 Gate 2 in [native run 47444834265](https://github.com/Majed1984/majedgcm2/actions/runs/47444834265). Both historical starting states preserve the authentic M7 checksum and show zero duplication on repeat deploy. Its five project-control tests pass on native PostgreSQL 16.16. The salary-suite setup then fails because it assumes migrations must be newly applied; the corrected harness accepts both successful Prisma deployment states and passes 10/10 locally.
- Initial Linux full suite on `39e55b4`: **620/621 passed, 94/95 files**. The new browser fixture appended credentials to prefilled login fields, preventing a login request; its input helper now replaces those values. The original browser journeys, all-role matrix, PDF cases and all API/unit suites pass in that run. Final feature-commit browser/full-suite results remain required.
- Full-suite, browser and final native Docker/PostgreSQL results must be read from the feature commit's CI runs before merge. Earlier green CI on the base commit does not verify these changes.

Local command results are retained in [workflow-remediation-evidence-2026-12-05](workflow-remediation-evidence-2026-12-05/).

## Remaining work and operational limits

The following audit backlog refers to the original source snapshot. Newer main includes overlapping changes; reassess each finding against the combined source before closing it. This merge is not a fresh full-system audit.

1. **F02–F04 require re-audit:** locked-period invoice finalization, accepted-response persistence recovery, and concurrent fiscal counter/hash allocation.
2. **F05–F09 require re-audit:** atomic GRN ledger posting, SKU/unit identity, quotation revision atomicity, evidence-based bank reconciliation and material unit-cost semantics.
3. **F10–F15 and F17–F18 require re-audit:** assignment duplication, reconciliation parent validation, closed-project replenishment, RFQ audit rollback, cron authorization/UI, assignment edit behavior, scheduler truth and complete record selection.
4. F16's interrupted timesheet slice is implemented here; this does not certify every Manpower workflow or close the entire module roadmap.
5. Aggregate worker-period overlap prevention is deliberately conservative. Approved split-shift or multi-project same-day allocation needs a separately defined work-evidence model; this change does not invent that policy.
6. Ambiguous/repeated crew membership fails closed. Effective-dated deployment, rate snapshots, attendance correction/reversal and allocation capacity remain follow-up development.
7. Historical sheets without reliable submitter identity are preserved. New source attribution does not retrospectively prove historical independent review.
8. Real WPS/bank and ZATCA acceptance, operational backup/restore evidence and controller accounting-policy sign-off remain separate release evidence. The successful historical migration rehearsal above does not substitute for those checks.

The user authorized merging the reconciled code into `main`. Production deployment and business acceptance remain separate actions.
