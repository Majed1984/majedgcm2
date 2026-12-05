# Workflow remediation completion pass — 5 December 2026

## Current change set

Reviewed source: **`5357806367d7070731f6e5ff33379cd1e030b4c1`**, branch `codex/complete-workflow-remediation-dec05`, based on merged main `c89657c`. All 18 findings from the [original system audit](SYSTEM-WORKFLOW-AUDIT-2026-12-05.md) have implementation and regression coverage. **Engineering remediation is complete and verified:** both full CI runs pass 672/672 tests. This report publishes evidence for that exact source commit; only documentation changes follow it. Production release remains **NO-GO** until the business and external acceptance gates below are satisfied.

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

- **Receipt:** `ProcurementModule.LogGrnView` → [`POST /api/procurement/pos/:id/grn`](../server/routes/procurement.ts#L331) → serializable PO/SKU locks → `Grn` + `PoItem` + `WarehouseStock`/`MaterialMovement` → [`AccountingAutomationService.postGrnAccepted(txClient)`](../server/services/accounting-automation.service.ts#L358) → balanced `JournalEntry`/account projection + mandatory audit → one commit. Direct-site receipt debits direct costs without warehouse stock intake. Receipt replay returns the existing GRN/journal.
- **Fiscal issue:** Finance/POS/cron entry → [`submitFiscalDocument`](../server/services/fiscal-documents.ts#L14) → stream reservation + private request snapshot → provider generation → awaited `onPrepared` transaction saves statutory artifacts and advances generation chain → external transmission → durable accepted/rejected outcome → local invoice projection and period-guarded GL. Unknown outcomes stop at recovery; they never silently receive another identity.
- **Fiscal recovery:** authorized Admin/Finance recovery screen → verify UUID/hash against gateway records outside this app → record an evidence-referenced Finance attestation → existing document state update + audit → accepted Finance invoices finalize through the queue without another submission. This is explicitly labeled **manual attestation**, not automatic gateway verification or live acceptance evidence. Incomplete preparation can be abandoned only when no generated artifacts exist and its active window has elapsed.
- **Reconciliation:** [statement creation](../server/routes/treasury.ts#L176) → match a posted journal (parent/bank/date/amount validated) or separately approve a supported evidenced bank fee/interest → update bank projection and line match atomically → Finance finalizes only fully matched, zero-difference statements. Other unexplained differences remain open.
- **Placement:** assignment form → [`POST /assignments`](../server/routes/manpower.ts#L1725) → reviewed Manpower workers → worker locks + availability checks → assignment/crew/mobilization/counters/deployment projection + audit in one transaction. Edit form updates notes; it cannot submit another placement.
- **Commercial submit:** quotation action → [`POST /:id/workflow`](../server/routes/transactions.ts#L912) → header lock → financial summary + version/header state + linked proposal synchronization + mandatory audit/notification → commit → refreshed dossier.

Generated-document chaining, including rejected documents and new identities for corrected definitive rejections, follows the [official ZATCA detailed technical guideline](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-invoicing-Detailed-Technical-Guideline.pdf) (generated-document chain and rejection/resubmission sections, pages 71 and 77–78). An unknown network outcome is held for reconciliation rather than treated as a definitive rejection.

## Data and operational boundaries

M38 adds the private fiscal outbox/sequence and nullable GRN replay fingerprint. The preceding **37 migration SQL files are unchanged**. There are now **139 Prisma models**; fiscal outbox models are intentionally empty in demo reseeds, alongside transient security/payment retry state. Demo data never pretends to be a real statutory submission. Reseed/recovery inventories and PostgreSQL migration checks include the new models/migration. All test data is disposable; configured application databases were not reset.

The current configuration has one issuing system (`PRIMARY_EGS`). Establish and review its authentic legacy chain head before a production cutover; historical duplicate counters are not rewritten. A multi-EGS rollout requires an explicit issuing-system identity and per-device routing. Preparation reservations that never generate a document are released; generated counters/hashes remain immutable.

Selector walks fail visibly above 10,000 matches; reports have a 2,000-root-record budget per dataset and explicit record-date filtering. Detail previews are 100 records, with full-population counts and dedicated registers/roster continuation. These are application bounds, not measured enterprise production SLOs.

## Verification record

Both source-commit CI workflows completed successfully: [Enterprise verification](https://github.com/Majed1984/majedgcm2/actions/runs/47530614842) and [native PostgreSQL verification](https://github.com/Majed1984/majedgcm2/actions/runs/47530614882).

- Final-commit targeted browser receipt journey and isolated cron success/partial-failure tests: **PASS**.
- PostgreSQL 16.16 concurrency: **12/12 tests, three files, PASS**, including two independent OS processes allocating fiscal documents and replaying receipts.
- Production container, fresh database/readiness failure recovery and authentic historical-M7 upgrade: **PASS**.
- Native database restore: **140 tables**, data/balances match, existing targets protected, failed restore rolls back. This fixture does **not** evaluate object-store recovery or production acceptance.
- Manifest: **38/38**, with the original 37 migration SQL files unchanged.
- Complete Linux Vitest suite: **672/672 tests, 104/104 files, zero failed or skipped**, in each of the two workflows. Browser/PDF journeys and all 17 canonical roles' sidebars, landing dashboards, denied direct routes and EN/AR layouts pass.
- TypeScript, production build, production dependency advisory check and Prometheus rule validation: **PASS**. Existing bundle-size warnings remain.
- Synthetic read profiles at concurrency 1/8/16: **PASS with zero errors**, on disposable SQLite and native PostgreSQL fixtures. These results are not a production capacity/SLO certification.

The full suite uses isolated SQLite and embedded PostgreSQL fixtures; the separate 12-test concurrency job and container/historical gates use actual PostgreSQL 16.16. Counts are not represented as 672 native-only tests.

Final workflow/job IDs and retained evidence excerpts: [final-ci-results.json](workflow-completion-evidence-2026-12-05/final-ci-results.json). Summary and local fault-test logs: [verification.json](workflow-completion-evidence-2026-12-05/verification.json). Earlier candidate failures and their fixture corrections are retained there; they do not substitute for a passing final commit. No configured development or production database was reset.

## Release gates that source changes cannot fabricate

1. Actual WPS/bank acceptance and live ZATCA acceptance in approved environments.
2. Production scheduler installation, monitored backup restore/object-store recovery and deployment acceptance. New status/alerts deliberately report unavailable provisioning evidence honestly.
3. Formal Financial Controller acceptance of **R12**, with approver/reference. Engineering has already implemented Option B (POSTED-only balances) and preserved quarantined journal evidence; the [decision record](../ACCOUNTING_POLICY_DECISION_RECORD.md) remains unsigned. No controller signature is inferred.
4. Review the authentic legacy fiscal-stream counter/hash head before production cutover. Historical duplicates and uncertain external outcomes are preserved, not silently rewritten. Multiple issuing systems require explicit per-device routing beyond the current single-EGS configuration.

## Integration status

The verified source and this closure record are published to `codex/complete-workflow-remediation-dec05`. Main remains at `c89657c`; this completion pass does not claim a merge or production deployment. Documentation publication after `5357806` changes no application, migration or test source. The evidence above belongs to the explicitly named verified source commit.
