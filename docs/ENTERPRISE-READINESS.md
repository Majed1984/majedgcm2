> Current work and verification: [ERP completion record, 3 December 2026](ERP-COMPLETION-2026-12-03.md). This document retains the earlier baseline and its historical evidence.

# Enterprise readiness and delivery plan

Reviewed: 2026-12-01 (Asia/Riyadh). Original review baseline: commit `07833d1`; document-storage follow-on baseline: `60b2ca9`. This document preserves its original review baseline; current engineering work and rollout requirements are in ERP-COMPLETION-2026-12-03.md. **Release disposition: NO-GO** until the evidence gates below close. “Implemented” means code exists; “verified” names the executed check, and neither means production certification.

## Product and operating model

The product serves a contracting business through linked commercial, operational, HR and financial records. A professional workflow must have a named owner, required inputs, an authorized decision, a durable output/source reference, a visible next action and a controlled exception/reversal path. Request submission, approval, delivery, expense, invoice and payment are different events.

Company administrative staff and engineers belong to Company HR. Freelance/hourly workers belong to Manpower. Legacy personnel need explicit HR classification. Company salary uses an approved monthly run with HR adjustments; manpower hours use approved timesheets. These decisions remain unchanged.

Project managers initiate manpower, equipment and material requisitions inside a project. Receiving departments own review and fulfilment. Equipment dispatch creates an estimated commitment; only approved usage creates actual expense. The project tracker shows owner, next action, partial quantities and overdue supply without granting departmental permissions.

### Target business journeys and acceptance evidence

| Journey | Workflow and accountable handoff | Evidence needed for acceptance |
|---|---|---|
| Lead to cash | Sales qualifies enquiry/RFQ → costs proposal → authorized commercial approval → accepted award → active contract → operational scope routing → approved service/delivery → Finance invoice → collection/reconciliation | Source identity preserved; denied premature conversion; revision/approval history; no duplicate invoice/payment; GL reconciles to collections |
| Project execution | PM baselines scope/WBS/budget → requests resources → departments fulfil → PM records progress → independent approval → IPC/variation → Finance billing → closeout | Cross-project references rejected; accepted changes retained; progress/IPC ceilings; budget distinct from estimates and actuals; outstanding obligations resolved at closure |
| Manpower supply | Classified worker → demand approval → matching/reservation → deployment/mobilization/compliance → timesheet → independent approval → payroll-ready and invoice-ready | Company records excluded; workers cannot be double allocated; rejected hours cannot be consumed; wages and client billing retain separate rates/source identity |
| Equipment | Fleet accepts project request → available asset dispatched with accepted rate → project records usage → authorized approval → actual cost/billing → physical return/maintenance | No competing allocation; rate/project immutable through generic edits; usage approval atomic with cost; partial dispatch tracked; return and final usage reconciled |
| Procure to pay | Procurement prices request → authorized approval → supplier PO → accepted receipt → vendor bill → three-way match → Finance approval/payment | PO is not delivery; receipt quantity per source line; no duplicate estimate/bill expense; shortage/discrepancy visible; supplier settlement and GL reconcile |
| Inventory and sales fulfilment | Receipt/available stock → reservation → issue/transfer → delivery → invoicing; count discrepancies need approval | Warehouse/source traceability; no negative stock; cancellation releases reservations; returns/refunds preserve movement and financial history |
| Company HR to payroll | HR registers/classifies employee → contract/dossier/portal → leave/adjustment/loan review → monthly preview → HR preparation → different approver → accrual → payment → payslip/WPS → offboarding | One employee/month claim; stale preview rejected; exact deductions restored on rejection; employee-only portal; archived employee sessions revoked; HR/Finance approve policy-specific proration/final settlement |
| Hourly payroll | Approved unconsumed operational hours → explicit compilation → approval → accrual/payment → payslip/WPS | No duplicate source consumption, unauthorized salary exposure or double disbursement; payment and ledger atomic; bank acceptance evidenced separately |
| Finance and treasury | Approved source → issuance/posting → AR/AP settlement → bank reconciliation → period close | Balanced source-linked journals; authorized reversal rather than deleting posted records; period controls; receivables/payables and bank balances reconcile |
| Documents and reporting | Attach to owner → controlled download → operational/financial reporting → retention/disposal | Direct-ID authorization, personnel separation, durable storage/recovery, authorized exports, role masking, reproducible totals and retention evidence |
| Identity and administration | Authorized provisioning → live canonical role checks → role-specific home/sidebar → audited operations → revoke/offboard | Direct API denials as well as hidden navigation; maker/checker; session revocation; access review; privileged identity recovery and enterprise authentication policy |

## Professional product experience standard

This is the implementation standard for the next product iteration, not a claim that every current screen meets it.

- **Role home:** show the user's pending decisions, overdue work, exceptions and quick-create actions. Each count links to the same filtered authoritative queue. Empty success and unavailable data must look different; retry clears stale results.
- **Navigation:** group Commercial (clients/RFQs/proposals/contracts), Operations (projects/manpower/fleet/procurement/inventory), People (company HR/portal/payroll), Finance (AR/AP/treasury/GL) and Governance (documents/reports/admin/audit). Preserve module authorization and deep links; HR remains independent from Manpower.
- **Record layout:** consistent breadcrumb, code/title/status, accountable owner, required dates, next authorized action, original specification, related source/output links, approval evidence, attachments and audit timeline. Keep financial fields masked at the server.
- **Lists:** searchable, server-paginated, sortable, filterable by status/owner/due date; saved views must respect live permissions. Bulk actions need per-record authorization, an explicit scope and a result summary. Never load all records to search in the browser.
- **Forms:** typed server validation, clear required fields, preserved input after failure, actionable error messages and duplicate-submission protection. A requester enters operational need; the receiving department enters its accepted commercial terms.
- **Decisions:** label submit, approve, reject, dispatch, receive, post and pay distinctly. Show the amount/source/recipient before a financial action. Maker/checker and immutable posted values remain server controls.
- **Localization/accessibility:** all newly added labels, statuses, notifications and validation messages need EN/AR coverage; verify RTL ordering, keyboard navigation, focus, readable contrast, screen-reader labels and responsive layouts with real-length names. Hard-coded English in existing request forms still needs translation work.
- **Documents/exports:** approved templates with company identity, code/date, original/duplicate markings where required, pagination and readable Arabic fonts; authorize exports independently of button visibility and verify totals against the source.
- **Exceptions:** visible shortage, unavailable asset, stale preview, failed posting, rejected request, unmatched bill, expired compliance and integration retry states. Never present a partially completed multi-module transaction as success.

## Evidence-backed review findings

P1 blocks a production operating claim where the affected feature is used. P2 is a required hardening item before the agreed pilot or scale threshold. Open recommendations are not claims that an exploit or failure was observed.

| ID | Priority / status | Evidence and practical impact | Required outcome / owner |
|---|---|---|---|
| E01 | P1 / implemented, focused tests passed | `server/routes/projects.ts` manual cost creation/deletion wrote outside rollup/audit transactions; stage/milestone update errors were swallowed. A cost could survive with stale summaries. | One serializable transaction for cost + stage/milestone/project actuals + audit; failure rolls back creation/deletion. Engineering |
| E02 | P1 / implemented, focused tests passed | The same rollup replaced project/stage budget values with itemized estimates, including operational equipment commitments. A new cost could change budget variance. | Preserve nonzero recorded baselines during cost posting; formal baseline revisions remain a separate future control. PMO / Engineering |
| E03 | P1 / implemented, focused tests passed | Manual project cost POST accepted `sourceModule` and `sourceKey`, used permissive number parsing, and converted zero quantity to one. | Server owns MANUAL provenance; reject forged system source, malformed/non-finite/negative values and nonpositive quantities. Engineering |
| E04 | P1 / implemented, locally verified | `scripts/production-readiness-check.ts` implicitly permitted development when NODE_ENV was absent; deploy script synchronized SQLite before requiring a development opt-in. Success text claimed certification. | Explicit development opt-in; verify checksums before migration; SQLite mutation blocked without opt-in; automated checks do not certify business readiness. DevOps |
| E05 | P1 / implemented; live verification open | Added `server/services/document-storage.ts`, private GCS production writes, generation-bound retrieval/cleanup, checksum validation, transactional registration, pending deletion and a non-destructive legacy migration tool. Fixed personnel entity-list authorization. Local and mocked-provider evidence does not prove real bucket access or recovery. | Complete actual IAM/multi-instance/replacement-instance tests, backed-up legacy migration, retention review and database-plus-object recovery. See `docs/DOCUMENT-STORAGE.md`. Platform / document control |
| E06 | P1 / open external gate | `ACCOUNTING_POLICY_DECISION_RECORD.md` remains OPEN: SQL and reconciliation paths retain different stored balances for conflicting historical journals. | Financial Controller selects/signs policy; approved implementation and both-path accounting-equivalence tests. Never infer sign-off. Finance |
| E07 | P1 / open external gate | Native PG/Docker and authentic historical M7 rehearsal are separate jobs in `.github/workflows/native-postgres-verification.yml`; local embedded PG does not prove native image or historical rollout. The bundled historical SQL exists and its expected SHA-256 f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637 was verified in this pass; missing source is not the current blocker. | Evidence for the exact release SHA on native PostgreSQL, fresh/upgrade/rollback rehearsal, preserved historical checksums. DevOps / DBA |
| E08 | P1 / open verification gate | Browser/PDF launch has failed locally. `server/rbac-role-matrix.test.ts` defines all 17 roles but executable success must be demonstrated on a capable host. | All-role login/sidebar/landing/direct-route denials; EN/AR/RTL and PDF journeys against built bundles. QA |
| E09 | P1 / policy review open | `server/services/saudi-payroll-engine.ts` uses fixed statutory constants; existing monthly payroll docs identify legacy leave/final-settlement decisions. | Qualified HR/Finance review, effective-dated configuration with approval and tests; final settlement and bank/WPS/ZATCA acceptance evidence. This report does not certify legal compliance. HR / Finance |
| E10 | P2 / implemented, locally verified | The previous npm test command used inherited DATABASE_URL/default development DB; several suites rely on shared seeded records. | Runner owns a disposable seeded SQLite DB, overrides inherited URL, passes it to subprocesses and cleans up. Dedicated PostgreSQL suites remain distinct. QA / Engineering |
| E11 | P2 / implemented, remote execution open | Only manual-dispatch verification existed. | CI on PR/main: immutable migrations, types, build, production audit, complete disposable regression and retained logs. Configure required branch check in GitHub separately. Engineering |
| E12 | P2 / open | `server/routes/project-requisitions.ts`, `hr-portal.ts`, `reports.ts` and multiple list routes query unbounded sets; `ProjectDetail` includes nested data. No representative load results supplied. | Server pagination/bounded includes, query plans/indexes, report jobs and target-volume performance tests; define SLOs before scoring latency. Engineering / operations |
| E13 | P2 / partially addressed (2026-12-18: project membership model and scoping middleware exist in `server/services/project-access.ts`; scope is fail-open for roles other than Project Manager/Supervisor, see ADR-0003) | Project access in `server/routes/projects.ts` and project-requisitions checks module permissions, not a user-to-project membership relation. Schema inspection did not identify a tenant/legal-entity boundary. | Agree company-wide versus assigned-project access; enforce chosen row scope server-side, including files/exports. Multi-company operation needs explicit legal-entity design and isolation tests. Product / security |
| E14 | P2 / open | Request progress derives dispatch/mobilization/receipts; site acceptance, controlled request amendments/cancellation and financial request closure are not unified. | Named receiver, short/rejected delivery, approved change record, reconciliation of final usage/returns/bills and released commitments. Operations / PMO |
| E15 | P2 / open verification | `scripts/verify-backup.ts` analyzes backup bytes/schema; this is not a timed native restore rehearsal. Backups alone omit document recovery requirements. | Restore DB and files into isolated environment, validate balances/record ownership, measure RPO/RTO, encrypt and test retention and recovery access. DBA / operations |
| E16 | P2 / partially addressed (2026-12-18: MFA exists in the codebase; SSO/IdP integration and access review remain open) | Canonical roles/live user/session checks exist in auth/utils; no MFA/SSO implementation was identified in reviewed auth handlers/schema. | Set enterprise authentication requirements; integrate approved identity provider/MFA, privileged recovery and periodic access review. Security / IT |
| E17 | P2 / open | Main HTTP setup has rate limiting/readiness; a complete security-header/request-ID/metrics/tracing standard is not evident from reviewed entrypoint. | Production security-header policy compatible with PDFs/RTL, correlation IDs, redacted structured logs, latency/error/queue metrics and tested alerts. Platform / security |
| E18 | P2 / open | Large route files, scattered rollup logic and historical reports with contradictory release claims increase maintenance and review cost. | Extract tested domain services incrementally, standardize errors/validation/status vocabulary, and use this plan as the current work index. Engineering |

## Delivery sequence and work ownership

### Milestone 1 — Financial integrity and reproducible verification

E01–E04, E10–E11. Acceptance: focused rollback/provenance/baseline tests, types/build, complete regression results retained, checksum preservation, deployment fail-closed behavior, no configured business DB used by the new test runner. The workflow code is implemented in this pass; see verification report for actual outcomes. No production rollout is implied.

### Milestone 2 — Safe pilot operations

E05–E09, E13–E15. Priority order: durable documents, native migration/restore evidence, accounting decisions, browser UAT, agreed row scope, business acceptance/closure. Pilot exit: approved workflows exercised by Sales, PMO, Manpower, Fleet, Procurement, Storekeeper, HR and Finance using synthetic data; failures and rejections included. No open P1 affecting enabled features.

### Milestone 3 — Enterprise operations and scale

E12, E16–E18. Add measured performance capacity, enterprise identity, observability, data retention and maintainable domain services. Exit: agreed response-time/error/availability targets met at expected concurrency and record volume, load and recovery tests documented, access review completed and operations trained. Multi-company features must not be advertised before isolation is designed and verified.

### Roles and decisions

- Product/PMO: workflow states, ownership, assigned-project access, receipt and exception policy, UAT acceptance.
- Financial Controller: historical journal policy, accounting reversal, budget/commitment policy, statutory configuration and settlement approval.
- HR: legacy personnel classification, salary/leave/proration review, onboarding/offboarding acceptance.
- Engineering/QA: changes and automated positive/negative/concurrent/rollback tests; evidence tied to exact SHA.
- DBA/DevOps: native rehearsal, deployment configuration, durable storage, restore, monitoring and rollback.
- Security/IT: privileged identity, access review, retention and organization boundary.

## Readiness rubric

Scores describe evidence maturity, not a percentage chance of success: 0 = no reviewed evidence; 1 = design/source exists; 2 = focused executable evidence; 3 = complete staging workflow, permissions and recovery evidence; 4 = accepted production operating evidence.

| Area | Current evidence maturity | What prevents the next level |
|---|---|---|
| Core workflow and finance | 2/4 | Historical accounting decision, closeout/exception UAT and full final-suite evidence |
| HR/manpower separation and payroll | 2/4 | Approved statutory/final-settlement policy, external bank acceptance and full browser UAT |
| Access controls | 2/4 | Capable-host role journeys, agreed row/legal-entity scope and identity policy |
| UX/localization and document output | 1/4 | Full EN/AR/RTL, accessibility, responsive and PDF walkthroughs |
| Database and release | 2/4 | Native deployment/upgrade/rollback evidence for release SHA |
| Storage, recovery and production operations | 1/4 | Durable documents, timed restore, measured load, alerts and operating ownership |

Overall: **not enterprise release-ready**. The score cannot be averaged to waive a P1 gate. Do not describe local build success, advisory cleanliness or an embedded database test as enterprise certification.

## Release evidence contract

A release record must identify commit SHA, migration checksums, test commands/counts/failures/skips, browser/PDF evidence, native fresh/upgrade rehearsal, restore results, dependency advisory timestamp, business UAT signatures, Financial Controller decision reference, deployment/rollback owner and enabled-feature scope. A failed or unavailable check remains visible. Deployment and GitHub branch protection require separate operational execution; adding a workflow file is not evidence that the workflow passed.

## Current work index

- This plan: `docs/ENTERPRISE-READINESS.md`.
- Durable documents and migration: `docs/DOCUMENT-STORAGE.md`.
- Actionable backlog: `docs/ENTERPRISE-BACKLOG.json` (IDs match E01–E18).
- Current verification: `docs/ENTERPRISE-VERIFICATION.md`.
- Module workflow detail: `docs/WORKFLOW-REVIEW-AND-IMPROVEMENTS.md`.
- Resource requisitions: `docs/PROJECT-RESOURCE-REQUISITIONS.md`.
- Personnel records: `docs/PERSONNEL-SEPARATION.md`.
- Accounting decision: `ACCOUNTING_POLICY_DECISION_RECORD.md`.
- CI evidence: automatic `enterprise-ci.yml` and manual native PostgreSQL verification workflow artifacts.

## Design and workflow review follow-up

See [the application review](APP-DESIGN-AND-WORKFLOW-REVIEW.md) and its static UI inventory for the current shared navigation, dashboard integrity, HR landing and language-switching changes, verification scope and remaining release gates.
