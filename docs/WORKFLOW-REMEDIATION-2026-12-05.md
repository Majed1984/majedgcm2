# Workflow remediation completion pass — 5 December 2026

## Current change set

This pass starts from merged main `c89657cfc4998c17c150283896b4df8ecfebe363` on `codex/complete-workflow-remediation-dec05`. The original [system audit](SYSTEM-WORKFLOW-AUDIT-2026-12-05.md) remains historical defect evidence. The following matrix tracks remediation of its F01–F18 findings against the combined application. Source implementation is complete; final commit-bound Linux browser/PDF/native verification is pending at this checkpoint. Production release remains **NO-GO** until the external acceptance and accounting-policy gates below are satisfied.

No independent review agents were executed in this pass. Provider fault tests use synthetic responses or explicit simulation; they do not contact a live tax gateway or bank.

## Finding closure matrix

| Finding | Implemented mechanism | Regression evidence |
|---|---|---|
| F01 — production IPC bypass | Production and direct project routes share the canonical claim handler, ceiling, stage, attribution, independent-review and retry controls. Preserved from merged main. | `server/production-route-integrity.test.ts`; project PostgreSQL controls. |
| F02 — fiscal period bypass | Check an open period before submission and again within final GL transaction. Posting uses the durable document's issue date. A period closing after acceptance leaves accepted evidence recoverable without resubmission. | Locked-before-transmission and locked-after-acceptance cases in `server/workflow-remediation-dec05.test.ts`. |
| F03 — lost acceptance / changed identity | Private `FiscalDocument` outbox stores UUID, counter reservation, timestamp, request and fingerprint before generation. Provider preparation hook commits signed XML/hash/QR before any HTTP. Acceptance is stored separately from invoice projection/GL, so projection failure recovers from the same document. Unknown transmission is held. | Accepted-projection fault, prepared-write fault, real simulated-provider preparation, uncertain-outcome and recorded-attestation tests. |
| F04 — duplicate counters / broken chain | `FiscalSequence` row serializes generation across processes. Advance counter/hash only with committed generation; failed local preparation releases its reservation. Rejected generated documents remain in the hash chain; corrected attempts receive a new UUID/counter. Finance, POS sale/refund/retry and cron share this boundary. Diagnostic clearance previews are nonpersistent; the legacy synthetic demo pipeline refuses a live provider and is not fiscal acceptance evidence. | Different-invoice concurrency, rejected-document chain and two-OS-process PostgreSQL tests. |
| F05 — partial goods receipt | PO lock; normalized, finite positive receipt validation; cumulative tolerance; stock, movements, status, GL and mandatory audit in one transaction. Stable receipt identity replays one result and rejects changed contents. | SQLite failure injection/replay and PostgreSQL two-process replay plus journal-trigger rollback. |
| F06 — wrong SKU/unit | Preserve `PoItem.materialId`; accept explicit SKU mapping for unmapped legacy lines; only an unambiguous exact match can fill a missing ID. No fabricated BAGS SKU. Warehouse WAC/global stock valuation update atomically; both input formats suppress central stock for direct-site receipts. | Explicit-ID/different-description receipt; dictionary tolerance/direct-site cases; intake screen offers existing SKU IDs. |
| F07 — quotation split state | Version, header, summary, linked proposal update, mandatory audit and app notification share a serializable transition. State guards prevent rejecting a completed workflow or revising a converted/pending quote. | Trigger-induced header failure leaves no version/summary changes; successful resubmission follows. |
| F08 — unexplained reconciliation | Each statement line needs real posted bank evidence. Finalization requires Finance approval, all matches and zero current difference. Separately approved, referenced bank-fee/interest adjustments post their own balanced GL; finalization invents no balancing journal. | Unmatched/difference rejection, genuine journal match, explicit fee approval and complete Treasury regression. |
| F09 — extended/unit cost mix-up | Replenishment stores the material's unit cost; extended commitment remains quantity × unit cost. | Quantity 3 × SAR 10 remains SAR 30, not SAR 90. |
| F10 — duplicate placements | Sorted worker locks and atomic batch assignment; check direct assignments, crews, Fleet and approved leave; enforce reviewed Manpower domain and open project. Synchronize deployment projection in the transaction. | Concurrent direct-assignment test creates one active placement and returns one conflict. |
| F11 — foreign reconciliation line | Resolve the line under its URL parent; require an open header; validate posted journal, signed bank movement, statement date, bank identity and duplicate matching. | Cross-parent and nonexistent-journal tests leave foreign lines untouched. |
| F12 — closed-project replenishment | Use the canonical project lock/terminal-state guard before writing requisition. | Closed-project request rejected with no requisition creation. |
| F13 — missing RFQ audit | RFQ, code generation and mandatory audit commit or roll back together. | Audit-trigger failure leaves no RFQ. |
| F14 — Admin queue 401 | JWT-authorized Admin/Finance queue endpoint invokes the shared service. Secret-only cron boundary remains; UI reads actual scanned/completed/failed counts. | Authorized admin request succeeds; the same JWT cannot call secret-only cron. |
| F15 — assignment edit creates new record | Edit URL loads its assignment and updates notes through a real PUT handler. Placement identity, destination and dates stay read-only; operational moves use release/transfer. | Updating notes preserves one placement; attempted identity edits fail. |
| F16 — unfinished independent time review | Canonical timesheet creation, independent approval, explicit zero review, alias/global overlap protections and EN/AR submitter blocker remain intact. | Existing Manpower invariants, assigned-project scope and production-bundle review tests. |
| F17 — declared cron health | Persist start/end outcomes; status distinguishes never observed/running/failed/stale/successful. Scheduler provisioning stays UNVERIFIED. Include fiscal queue age; expose durable-health gauges with alert rules and rule tests. In-process token cleanup also records outcomes. | Cron auth/status, HTTP metrics and multi-instance Prometheus rule tests. Live scheduler installation is a separate operational check. |
| F18 — truncated choices / query budgets | Walk server pages for worker/crew/SKU options; stable bounded list pages; bounded requirement previews with full headcount; crew roster continuation. Reports reject oversized datasets instead of returning partial totals and support record-date filters. Planning margin remains explicitly labeled as a 150-timesheet estimate. | 2,001-worker API fixture, >100-record option continuation, 150-member roster pages/full headcount, 2,000-row report refusal and date filtering. |

## Workflow traces

- **Receipt:** `ProcurementModule.LogGrnView` → `POST /api/procurement/pos/:id/grn` → serializable PO/SKU locks → `Grn` + `PoItem` + `WarehouseStock`/`MaterialMovement` → `AccountingAutomationService.postGrnAccepted(txClient)` → balanced `JournalEntry`/account projection + mandatory audit → one commit. Direct-site receipt debits direct costs without warehouse stock intake. Receipt replay returns the existing GRN/journal.
- **Fiscal issue:** Finance/POS/cron entry → `submitFiscalDocument` → stream reservation + private request snapshot → provider generation → awaited `onPrepared` transaction saves statutory artifacts and advances generation chain → external transmission → durable accepted/rejected outcome → local invoice projection and period-guarded GL. Unknown outcomes stop at recovery; they never silently receive another identity.
- **Fiscal recovery:** authorized Admin/Finance recovery screen → verify UUID/hash against gateway records outside this app → record an evidence-referenced Finance attestation → existing document state update + audit → accepted Finance invoices finalize through the queue without another submission. This is explicitly labeled **manual attestation**, not automatic gateway verification or live acceptance evidence. Incomplete preparation can be abandoned only when no generated artifacts exist and its active window has elapsed.
- **Reconciliation:** enter statement lines → match a posted journal (parent/bank/date/amount validated) or separately approve a supported evidenced bank fee/interest → update bank projection and line match atomically → Finance finalizes only fully matched, zero-difference statements. Other unexplained differences remain open.
- **Placement:** assignment form → reviewed Manpower workers → worker locks + availability checks → assignment/crew/mobilization/counters/deployment projection + audit in one transaction. Edit form updates notes; it cannot submit another placement.
- **Commercial submit:** quotation action → header lock → financial summary + version/header state + linked proposal synchronization + mandatory audit/notification → commit → refreshed dossier.

Generated-document chaining, including rejected documents and new identities for corrected definitive rejections, follows the [official ZATCA detailed technical guideline](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-invoicing-Detailed-Technical-Guideline.pdf) (generated-document chain and rejection/resubmission sections, pages 71 and 77–78). An unknown network outcome is held for reconciliation rather than treated as a definitive rejection.

## Data and operational boundaries

M38 adds the private fiscal outbox/sequence and nullable GRN replay fingerprint. The preceding **37 migration SQL files are unchanged**. There are now **139 Prisma models**; fiscal outbox models are intentionally empty in demo reseeds, alongside transient security/payment retry state. Demo data never pretends to be a real statutory submission. Reseed/recovery inventories and PostgreSQL migration checks include the new models/migration. All test data is disposable; configured application databases were not reset.

The current configuration has one issuing system (`PRIMARY_EGS`). Establish and review its authentic legacy chain head before a production cutover; historical duplicate counters are not rewritten. A multi-EGS rollout requires an explicit issuing-system identity and per-device routing. Preparation reservations that never generate a document are released; generated counters/hashes remain immutable.

Selector walks fail visibly above 10,000 matches; reports have a 2,000-root-record budget per dataset and explicit record-date filtering. Detail previews are 100 records, with full-population counts and dedicated registers/roster continuation. These are application bounds, not measured enterprise production SLOs.

## Verification record

Local focused verification: **62/62 tests pass across nine files**, including the real simulated-provider preparation hook, failure injection, embedded PostgreSQL two-process fiscal/receipt tests, migration rehearsals and selector/report bounds. The representative API enquiry/contract/procurement/invoice/payment journey passes separately (**1 selected test; 9 explicitly excluded by its name filter**). TypeScript and production build pass; existing bundle-size warnings remain. **38/38 migration checksums pass**, with the original 37 SQL files untouched.

Evidence: [workflow-completion-evidence-2026-12-05](workflow-completion-evidence-2026-12-05/verification.json). Supplemental financial review passes **60/60 tests across five files**, including diagnostic preview immutability and the POS/procurement signing paths. Report screens suppress numeric cards when complete data could not be loaded.

Candidate `47bbad8` passes native production-container Gate 1, authentic historical-M7 Gate 2, and **12/12 PostgreSQL 16.16 concurrency tests**. Its guarded backup/restore checks **140 tables** with matching model data/balances, protected existing targets and demonstrated failed-restore rollback; object recovery is explicitly outside that DB-only fixture. [Native run](https://github.com/Majed1984/majedgcm2/actions/runs/47462838125). The final follow-up candidate must pass its own Linux browser/PDF, native and full-suite checks. Earlier green runs below certify their historical commits only. Local Chromium/PDF launch limitations remain; blocked cases are not counted as passes.

Final-candidate CI `6ea4d4f` passes **669/671 tests** and all native database/container/historical gates. Two acceptance-fixture failures are addressed: the browser app now mounts the production inventory router and provisions an active warehouse; the cron suite owns its own disposable database and separately verifies successful submission and honest HTTP 207 partial failure. Local verification of these cron/fiscal cases passes **27/27**. The receipt screen also filters inactive warehouses. The next commit's complete CI result is required before marking the matrix verified.

## Release gates that source changes cannot fabricate

1. Actual WPS/bank acceptance and live ZATCA acceptance in approved environments.
2. Production scheduler installation, monitored backup restore/object-store recovery and deployment acceptance. New status/alerts deliberately report unavailable provisioning evidence honestly.
3. Financial Controller approval of R12 accounting-policy alignment with approver and reference. No controller decision or signature is inferred from implementation work.
4. Final current-commit CI/native migration and browser verification before integration.

---

## Prior merged remediation and verification history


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
