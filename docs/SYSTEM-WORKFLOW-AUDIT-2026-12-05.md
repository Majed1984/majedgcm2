# System workflow and mechanism audit — 5 December 2026

## Scope, source and disposition

**Disposition: the current working tree is not release-ready.** High-severity workflow defects were reproduced, including a production router bypass, invoice/ledger recovery gaps and receipt/reconciliation integrity failures. Passing existing tests does not establish that the actual server-mounted path is safe.

The audit source is checkout `codex/manpower-timesheet-integrity`, based on commit `f73a8e839904e6dfcdab48868bb55345015e1a36`. The checkout contains unfinished changes in `server/routes/manpower.ts` and the new `server/services/manpower-timesheets.ts`. Those changes were preserved and evaluated as working-tree code; they are not represented as merged, fully verified implementation. The preceding Manpower study is historical evidence of the base commit, not a substitute for this audit's current execution results.

The inventory covers **39 route files, 458 backend route registrations, 117 UI route declarations and 115 Prisma models**. It expands 405 directly mounted endpoints and identifies one overlapping method/path pattern. These are static AST counts, not proof that every branch of every route executed. Nested mounts are retained separately in the inventory. Critical paths were traced from UI or system entry to service/database/external side effect; selected failure boundaries were exercised with disposable fixtures.

No independent agents, live bank payments, live tax submissions, production database changes, merges or deployment were performed. ZATCA fault/concurrency probes used explicit mocked accepted responses; they establish local orchestration behavior, not a claim that an external authority accepted duplicate invoices. The new diagnostic probes used SQLite. Native PostgreSQL execution of these new probes and fresh browser acceptance remain unverified.

### Executed checks

| Check | Actual result | Interpretation |
|---|---|---|
| TypeScript | Passed | Current source type-checks; this does not prove workflow correctness. |
| Production build | Passed | Built before the full suite; warnings retained in the build log. |
| Complete existing suite | **582 passed, 19 failed; 92 files / 601 tests** | Current source is not green. Sixteen failures are blocked Chromium/PDF launches. Two primary native Manpower self-review expectations fail with 403; one dependent invoice test fails because its source sheet was not approved. |
| New audit diagnostics | **12/12 reproduced the asserted unsafe behavior** | Diagnostic success is defect reproduction, not an acceptance pass. |
| Migration checksums | **27/27 passed** | Applied SQL files match their manifest. No migration was changed. |
| Fresh current browser/native Docker audit | Not executed | Local Chromium is blocked. Earlier CI on `f73a8e8` is baseline evidence only; it does not cover the current uncommitted source or all production routing. |

Evidence, commands, inventory, source fingerprints and full logs are in [system-audit-evidence-2026-12-05](system-audit-evidence-2026-12-05/README.md). The diagnostic source is retained outside test discovery. No production source was modified by the audit itself.

## 1. System architecture and entry points

### Runtime mechanism

1. [server.ts:535](../server.ts#L535) resolves host/port and builds Express. Request runtime metrics, JSON parsing/rate limits, readiness and preview-database quarantine run before business routers.
2. [server.ts:629](../server.ts#L629) applies `authenticateToken` to business `/api` routes. Auth routes, operations metrics and cron have their own handling. Cron authentication is a separate shared-secret boundary, not ordinary user JWT authorization.
3. [server/utils.ts:232](../server/utils.ts#L232) verifies the session, resolves the live active database user, canonical role and MFA/session state. At [401](../server/utils.ts#L401), authoritative user fields replace stale JWT/header role claims. `withProjectAccess` creates request-local assigned-project scope for PM/Supervisor; [project-access.ts](../server/services/project-access.ts) applies it to Prisma reads and writes.
4. Router order matters: [server.ts:651](../server.ts#L651) mounts `apiRouter` at `/api` **before** `projectsRouter` at `/api/projects` on [656](../server.ts#L656). Their overlapping IPC registration is an actual control bypass, not merely duplicate code. See F01.
5. [server/db.ts:63](../server/db.ts#L63) resolves the datasource URL. SQLite uses the development client with an explicit file location; PostgreSQL uses the generated provider-specific client. `installProjectAccess` binds scope enforcement to that client.
6. [server/utils.ts:413](../server/utils.ts#L413) supplies serializable PostgreSQL transactions, SQLite interactive transactions and bounded transient-conflict retry. Services have to opt into this helper and pass the transaction client through all mandatory writes. Its existence does not make all route sequences atomic.
7. [server.ts:406](../server.ts#L406) initializes the chart of accounts, permitted nonproduction defaults and consumed-token cleanup. Daily backup, fiscal queue processing and Fleet checks depend on externally triggered HTTP jobs configured by [setup-cloud-scheduler.sh](../scripts/setup-cloud-scheduler.sh); they are not all in-process timers.

The UI is a React/Vite SPA. [App.tsx:488](../src/App.tsx#L488) implements route permissions; [DashboardSelector](../src/App.tsx#L515) selects executive versus personal dashboards. Sidebar/navigation rules and server permissions derive from shared role definitions. Server authorization remains necessary even when the UI hides an action. The new audit did not execute the complete 17-role browser matrix; its browser test was blocked locally.

### Module and data-model map

| Module | Principal implementation | Main persistent records |
|---|---|---|
| Authentication, MFA, RBAC | `routes/auth.ts`, `routes/mfa.ts`, `services/mfa.ts`, `utils.ts`, `services/project-access.ts` | User, MFA credential/challenge, project memberships, consumed tokens |
| CRM and enquiries | `routes/clients.ts`, `routes/rfqs.ts` | Client, contacts, RFQ, messages, assignments/classification |
| Commercial quotations/proposals | `routes/transactions.ts`, `routes/proposals.ts` | TransactionHeader/LineItem/Summary/Version/Terms, Proposal/Version/Approval/FollowUp |
| Contracts and project governance | `routes/contracts.ts`, `routes/projects.ts`, `routes/project-controls.ts`, `services/project-claims.ts` | Contract/ScopeRoute, Project/Milestone/Stage/Scope/Cost/Amendment/ControlRecord |
| Project resource coordination | `routes/project-requisitions.ts`, `routes/project-personnel.ts`, `services/resource-governance.ts` | ProjectRequisition, dispatch/site acceptance, change records, ProjectTimeEntry, WorkerAssignment |
| Manpower | `routes/manpower.ts`, pending `services/manpower-timesheets.ts` | Worker, certification, requirement/line, crew/member, mobilization, attendance, timesheet/worker, ready records |
| Company HR and self-service | `routes/hr-portal.ts`, `services/company-compensation.ts` | Reviewed personnel domain, employee contract, leave, loan, adjustment, portal account links, employee documents |
| Payroll and statutory policy | `routes/payroll.ts`, `routes/company-payroll.ts`, `routes/payroll-policies.ts` | PayrollBatch/Payslip/Source, CompanyPayrollSource, policy versions/approvals and statutory claims |
| Fleet | `routes/fleet.ts` | Equipment, assignment, usage, fuel, maintenance, associated project costs and billing sources |
| Procurement and stock | `routes/procurement.ts`, `routes/materials.ts`, `routes/inventory.ts`, procurement services | SiteMaterialRequisition/Item, PO/Item, GRN, vendor bill/line, Material, WarehouseStock, movements/transfers/counts |
| Sales and POS | `routes/sales.ts`, `routes/pos.ts` | SalesOrder/Item, DeliveryNote/Item, price lists/overrides, PosSession/Sale/Item/Refund, invoice links |
| Finance and treasury | `routes/finance.ts`, `routes/treasury.ts`, `services/accounting-automation.service.ts` | Invoice/Line, Payment, Account/Journal/Line, BankAccount/Reconciliation/Line, PDC/COD, fiscal year/period, FX/tax/budget records |
| Documents, notifications, reporting and operations | `routes/documents.ts`, document storage/access services, `routes/cron.ts`, notification delivery, report/admin routes | Document/storage metadata, audit, notification, system settings, backup/restore artifacts |

The complete model names and schema line numbers are in the machine inventory. Logical company-HR separation shares stable Worker identity/foreign keys; it does not mean separate physical databases. Company administrative salaries remain separate monthly sources from freelance/hourly Manpower work.

## 2. Workflow Map: actual execution traces

The entries below identify the executing function or anonymous route handler, its database effects and where failure/concurrency protection ends. “Transaction” refers to inspected code and supported test coverage, not a blanket certification.

### W01 — Sign-in, MFA and authoritative session

`Login.tsx / AccountSecurity.tsx → POST /api/auth/login → auth.ts:263 → loginStep (services/mfa.ts) → User + MfaCredential/MfaChallenge → JWT/session → authenticateToken`.

Password authentication precedes an optional/required MFA challenge. MFA enrollment encrypts its secret, verification consumes a challenge/counter or recovery code, and later requests validate live credentials/session claims. Required roles are configuration-driven. Invalid live roles and inactive accounts fail closed. Business routes do not accept `x-user-role` as authority. Tests cover API identity/session and security boundaries; fresh browser interaction is not verified in this local audit.

### W02 — Enquiry capture, review, assignment and sourcing

`RfqForm/RfqReview/RfqAssignment/RfqSourcing → rfqs.ts POST /, POST /:id/review, /assign, /start-sourcing → Rfq state → logAudit → sendNotification`.

Creation validates classification/client and initializes Pending Review. Decision handlers check role/current state. Audit and role notifications occur after the business write, outside its transaction in these paths. The shared audit helper suppresses failures unless a caller transaction is supplied. A01 demonstrated HTTP 200 and an RFQ without audit evidence. Assignment notifications target role-level queues; delivery is not a durable business outbox.

### W03 — Quotation BoQ, financial summary, submission and conversion

`TransactionNew/TransactionDetail → transactions.ts:214 / line-item handlers → updateTransactionFinancialSummary:96 → workflow handler:909 → TransactionVersion + TransactionHeader + AuditLog → convert-to-proposal:1135`.

Line costs, selling values, VAT and margin feed a stored summary. Submission refreshes the summary, creates/locks a version, updates the header, audits and notifies. These are separate operations, not one aggregate transaction. A02 injected a header failure after the version write: response 500, header Draft, version Pending Approval/locked. Conversion can update/create a Proposal and link the commercial source; cross-step audit/transition ordering needs the same treatment.

### W04 — Proposal revision, dual approval, customer award and contract creation

`ProposalSubmission/ProposalApproval/ProposalRevision → proposals.ts:240 upload-final → ProposalVersion → :306 approve → getProposalCurrentRevision / verifyProposalApprovalEvidence → :445 submit / :487 revision → :980 convert → validateProposalAwardForContract → Contract`.

The approval path uses captured/current revision evidence, reviewer identity, role-slot checks and a serializable state claim. Submission and contract award validation recheck evidence. The existing stale-approval/self-slot API tests passed; the browser acceptance was blocked. Some postcommit notifications/audits remain best effort. Contract updates enforce initial-state/commercial locks and scope allocation ceilings; do not infer that those locks cover every standalone route's audit failure.

### W05 — Contract scope routing and department/project handoff

`ContractScopeRouting → contracts.ts:318 scope-routes / :400 auto-partition → contract/scope reads → transaction creating ContractScopeRoute and department/project records → postcommit audit`.

The aggregate routing work is transactional. Proposal award is validated before linking a contract. Multi-project allocation policy and exception authority remain business inputs. The audit after routing is outside the aggregate transaction; a successful route does not prove its audit persisted.

### W06 — Project planning, baseline, execution and closeout

`ProjectDetail / ProjectControlsWorkspace → project-controls.ts → lockProject → captured ProjectControlRecord baseline/progress/handover → shared project-controls service → Project/Milestone/Stage rollups + transaction audit`.

Activation checks the current approved plan; progress and baseline approvals use version/signature checks. Shared stage/milestone handlers protect derived actuals/budgets. Completion checks site/work blockers and handover. Finance closeout either requires settlement first or an independently approved transfer to an owned, dated settlement register. Archive rechecks blockers and captured financial facts. Direct project-control tests passed. Alternate operational paths still need complete guard coverage; replenishment bypasses project closure in A03.

### W07 — Project resource demand through departmental or independent fulfilment

`ProjectResourceRequests / ResourceReviewInbox → project-requisitions.ts → withSerializableTransaction → ProjectRequisition + native ManpowerRequirement / SiteMaterialRequisition / equipment dispatch, or PM-managed details → site acceptance/change/closure in resource-governance.ts`.

Department and independent fulfilment keep separate authority. Equipment dispatch is a commitment; approved usage creates actual cost. Closure rechecks source receipts, supplier settlement, time, deployment and payroll obligations. Project notifications are written in the relevant command. Tests for project scope, independent partial fulfilment, native links and resource governance passed; the current browser journey did not run.

### W08 — Project personnel time and native Manpower routing

`ProjectPersonnelTimesheets → project-personnel.ts POST timesheets → project + sorted Worker locks → exact active assignment/date checks → ProjectTimeEntry and, for departmental Manpower, GroupTimesheet → different reviewer / department approval`.

Company employee time is operational and does not create hourly salary sources. Department worker time has a linked native sheet and duplicate checks. Project time review forbids self-review. The pending native Manpower changes also lock worker identities, but need production-entry and provider-parity acceptance rather than assuming shared lock helpers alone establish complete coverage.

### W09 — Manpower allocation, attendance and certification

`ManpowerModule subroutes → manpower.ts assignments / crew / mobilization / attendance → WorkerAssignment + DeploymentGroupWorker + MobilizationRecord + Attendance → current createManpowerTimesheet → GroupTimesheet/Worker → handleUpdateTimesheet → payroll-ready / invoice-ready / source-owned project cost`.

The unfinished creation service now centralizes aliases, period normalization and overlap checks; approval adds reviewer/overlap/eligibility and cost projection checks. These changes are **in progress**. Current full-suite failures show two outdated/same-user review expectations and one dependent invoice failure. Direct allocation remains outside this new service: A10 still created two ACTIVE assignments for one worker. Existing Manpower lifecycle/reservation/attendance deficiencies from the prior study must be revalidated/fixed independently; this audit does not call them all resolved.

### W10 — Company employee administration and self-service

`HrEmployeeRegistry / HrPortalModule / HrEmployeeDocuments → hr-portal.ts employees, classification, contracts, leave, loans, adjustments and portal provisioning → reviewed Worker domain + employee records + User links → transaction audit → optional external notification`.

Classification is an explicit HR decision, not inferred from hourly fields. Company employee archival retains records, disables eligibility and revokes/unlinks permitted portal access. Provisioning uses normalized identity and controls role linkage. Company dossiers are checked by entity/domain on upload, direct access and download. Email/WhatsApp dispatch is after the business operation and returns FAILED/SKIPPED when unavailable; it is not guaranteed delivery.

### W11 — Company monthly salary and hourly payroll

`CompanyMonthlyPayroll → company-payroll.ts preview:76 → signed/fingerprinted salary proposal → create:79 → serializable employee-period/source claims + payslips + adjustments/loan reservation + audit`.

`PayrollModule → payroll.ts POST /batches:221 → approved/unconsumed Manpower sources → strict approved-hour/rate checks → PayrollBatchSource claims + ready-record links + Payslip + policy/statutory snapshots → audit`.

Both feed independent Finance approval. `payroll.ts:1459 /accrue → postPayrollAccrual(tx)` records liability; `PUT /batches/:id → postPayrollDisbursed(tx)` changes batch/payslips, ledger and audit atomically. Company salary requires accrual before payment. WPS export is a generated file, not bank acceptance or transmission. Atomicity, duplicate consumption, explicit zero and injected rollback suites passed; this is narrower than certifying every payroll policy or live bank format.

### W12 — Fleet dispatch, usage, expense and billing source

`FleetView / project dispatch → fleet.ts assignments:1382 → accepted rate/asset availability → EquipmentAssignment/ProjectEquipmentDispatch and commitment → usage:973 / approval:1084 → unique ProjectCost + billing-ready source + cost projection → return`.

Approved usage is the actual-cost event, not dispatch. Fuel creation/reversal shares source-cost reconciliation. Maintenance has its own transition checks and scheduled alerts. API tests passed except the PDF launch check. Some route-level audit calls remain postcommit; exact atomicity is command-specific.

### W13 — Material demand, PO, receipt, vendor match and settlement

`ProjectResourceRequests / ProcurementModule → api/index.ts procurement request handlers → SiteRequisitionService → requisition/item + budget commitment → PO → procurement.ts:314 GRN → received quantities and inventory intake → AccountingAutomationService.postGrnAccepted → vendor approval → ThreeWayMatchingService.processAndPostVendorBill:352 → VendorBill/Lines + journal/accounts + project costs`.

The three-way vendor-bill service has a transaction, source uniqueness and cumulative receipt/billed-quantity checks. The GRN command is a separate weaker boundary: receipt, stock intake and GL are not one atomic aggregate; material intake/GL exceptions can be swallowed. A11 reproduced receipt success with no journal and a different stock SKU. Replenishment creates SMRs directly instead of the guarded service and supplies an extended amount where the rest of the chain expects unit cost (A03).

### W14 — Warehouse movements and sales fulfilment

`InventoryHubModule / MaterialsModule → inventory.ts transfers, adjustments, cycle-count reconcile / materials.ts receive-issue → Material/WarehouseStock/Movement and source costs`.

`SalesOrdersModule → sales.ts order create/confirm → stock reservation → delivery-note create/dispatch → delivered quantities/movements + COGS journal → generate-invoice → FinanceInvoice/Lines`.

Core movement, sales and inventory test assertions passed in the full suite. The external replenishment/GRN shortcuts identified above prevent a blanket statement that all stock intake is coherent. Warehouse/PO material identity must follow IDs, not description matching.

### W15 — POS sale, refund and B2C retry

`PosModule → pos.ts sale:252 → serializable session/stock/payment/invoice/GL/audit writes → external reporting after commit → PosSale reporting state → /b2c-queue/sync:1104`.

Refund/restock and contra journals run transactionally. Reporting can remain queued after the sale commits, which is an intentional external boundary. The retry handler selects pending records and calls the provider without the durable claim coordinator used by invoice issuance; it also derives a current previous hash. Cross-consumer/retry payload identity requires a shared durable submission mechanism. No live reporting was tested.

### W16 — Project/Manpower billing, invoice issue, collection and reversal

`BillingTab.tsx:119 → /api/projects/:id/ipc → production apiRouter handler:492 (not the later shared handler)` is the actual IPC path; see F01.

`FinanceDashboard / InvoiceDetail → finance.ts invoice creation / from-timesheet → executeDurableInvoiceIssuance:52 → CLAIMED DB state → build provider payload → ZATCA provider → SUBMITTED_ACCEPTED persistence → finalizeAcceptedSubmission → JournalEntry/Account balances + issued invoice + mandatory transaction audit`.

Same-invoice claims/finalization and one local journal are protected. However, A06–A08 show a missing finalization period guard, the accepted-response persistence gap and duplicate counters across different invoices. `POST /payments:1909` separately locks the invoice, validates cumulative amount/idempotency and posts payment/account/bank changes with audit in one transaction. Reversal/credit/debit routes preserve source links. Passing payment tests does not establish external gateway replay safety.

### W17 — Bank reconciliation, PDC/COD, FX and fiscal governance

`TreasuryGovernanceModule → treasury.ts reconciliation create:175 / match:226 / finalize:247 → BankReconciliation/Lines → optional balanced adjustment journal and bank balance → final status`.

The finalizer uses a transaction, but its logical acceptance rules are unsafe: it can mark unproved lines matched and keep an unresolved difference while reporting RECONCILED (A05). Parent-child matching is not validated (A04). Other PDC/COD/FX commands use serializable transaction helpers and balanced-journal posting with period checks. Fiscal locks are checked by shared posting services and manual-journal/payment paths; invoice finalization bypasses that shared guard.

### W18 — Document bytes, metadata, authorization and deletion

`DocumentManager / HrEmployeeDocuments → documents.ts handleUpload → entity/domain authorization + strict byte validation → documentStorage.put → metadata/project-document + mandatory audit transaction → compensation remove if DB fails`.

Download rechecks entity/project/personnel access and token scope. Delete first marks deletionPending and removes access/links transactionally, then removes the external object; a storage failure returns 202 for operator retry. Final metadata deletion/audit follows successful cleanup. Upload compensation failure is logged, not a persistent automatic cleanup outbox. Local/provider fixtures passed; actual production GCS recovery was not established here.

### W19 — Background jobs, notifications, backup and recovery

`setup-cloud-scheduler.sh → authenticated HTTP POST /api/cron/daily-backup /zatca-queue-sync /fleet-maintenance-check → cron.ts verifyCronAuth → snapshot/queue/maintenance functions → stored artifact / invoice updates / notifications / audit`.

Backup uses the active SQLite snapshot or PostgreSQL dump, compression, cloud upload/checksum and retention rules. Recovery tooling uses guarded test targets and verifies model/balance preservation. This audit ran no production restore or cloud scheduler provisioning. `/cron/status` returns hardcoded HEALTHY/SCHEDULED declarations, not control-plane verification. Admin UI queue sync uses a user JWT against this secret-only router and was rejected (A12).

In-app notification writes are best effort. The multichannel service sends optional configured email/WhatsApp requests with bounded timeouts and returns channel status; it has no durable delivery/retry outbox. Optional delivery failure should not undo a completed employee operation, but critical business handoffs need persistent pending events.

### W20 — AI, reports, dashboards and operating controls

`Gemini/RFQ analysis UI → gemini.ts / rfqs.ts:506 → GoogleGenAI.generateContent → parsed suggestions / RFQ aiAnalysis`. This is an external model boundary, not evidence of business approval or factual correctness. No live model request was made during the audit.

`DashboardSelector / module dashboards / reports → permission-scoped handlers + Prisma aggregates → maskEntity → UI`. Financial masking and assigned-project API guards have regression coverage. Some selectors and report windows are capped while detail relations are unbounded; report completeness/performance needs measured acceptance. The role browser matrix and visual states were not newly verified because Chromium could not launch.

## 3. Verified Working — bounded conclusions

The 582 passing assertions include these mechanisms, within their fixtures:

- Live-user role enforcement, rejection of forged/stale authority, personnel/company-dossier isolation, assigned-project API scope and download-token boundaries.
- Payroll source-consumption provenance, explicit approved zero handling, cross-process duplicate consumption protection and atomic payroll payment/accrual rollback.
- Proposal approval revision/slot/identity guards and project baseline/progress/closeout controls when their intended handlers are reached.
- Three-way vendor-bill approval/cumulative checks and tested stock/sales/POS transaction invariants; **not** the failing GRN shortcut.
- Same-invoice local issuance finalization: rechecking under the write lock prevents repeated recovery finalization/audit/journal. This is distinct from the earlier accepted-response crash window and cross-invoice counter allocation.
- Document access/storage compensation fixtures, backup/recovery fixture verification, migration parity/checksums, monetary utility tests and tested shared-ledger balance checks.

“Edge-case safe” cannot honestly be asserted for entire modules: the audit reproduced untested paths outside those guarantees. Tests that directly mount a router can pass while the server's actual mounting order selects another handler.

## 4. Issues & Risks Found

No Critical-severity issue was established by these checks. **Eleven High and seven Medium findings** follow. High findings block release of the affected financial/operational paths. Severity describes the demonstrated mechanism and plausible impact, not an assertion of production loss.

### F01 — High: production IPC route shadows the canonical claim engine

**Paths/lines:** [server.ts:651](../server.ts#L651), [api/index.ts:492](../server/routes/api/index.ts#L492), [projects.ts:784](../server/routes/projects.ts#L784), [BillingTab.tsx:119](../src/components/projects/tabs/BillingTab.tsx#L119). **Evidence:** A09.

The same command rejected above-ceiling work with 400 when sent to the canonical router, but returned 201 through production mount order: cumulative SAR 150 against SAR 100 project value. The production handler also accepted a claim on a completed project. With 100% retention it stored amount SAR 100 and net payable zero. It writes `requestType: PROGRESS`, lacks canonical requester/fingerprint fields and bypasses the new sequence/ceiling/idempotency checks.

**Fix:** remove/replace the earlier handler with the shared claim coordinator; preserve the intended response contract. Add tests mounting routers in actual server order and exercise the UI path, zero-net, ceiling, completed project, reviewer identity, repeated submission and races. Do not merely patch the unreachable later route.

### F02 — High: invoice finalization can post to a locked accounting period

**Paths/lines:** [finance.ts:131](../server/routes/finance.ts#L131), [finance.ts:195](../server/routes/finance.ts#L195), [period guard](../server/services/accounting-automation.service.ts#L255). **Evidence:** A06.

With a locked current period, mocked-accepted issuance returned 200 and created one POSTED invoice journal. Manual-journal/payment routes use the guard, but the custom finalizer does not.

**Fix:** validate the intended immutable posting date before irreversible submission and recheck in the final journal transaction. If a period closes after external acceptance, retain the accepted payload and require authorized accounting resolution; never resubmit the invoice merely to work around a period lock.

### F03 — High: acceptance can be lost before durable persistence and retried with a new identity

**Paths/lines:** [finance.ts:460](../server/routes/finance.ts#L460), [provider call:502](../server/routes/finance.ts#L502), [accepted persistence:571](../server/routes/finance.ts#L571), [provider HTTP body](../server/lib/zatcaProvider.ts#L590). **Evidence:** A07.

A database trigger failed the SUBMITTED_ACCEPTED write after a mocked accepted response. The request returned 500; the invoice remained CLAIMED with no stored UUID. After lease expiry, retry made a second accepted provider call with a different UUID. The existing simulated post-gateway failure test injects later, after artifacts have already persisted, so it does not cover this window.

**Fix:** persist an immutable submission payload/UUID/hash/counter and durable attempt before the call. Use provider-supported replay/reconciliation keyed to that identity. Represent ambiguous timeouts/acceptance as an explicit unresolved state. Resume local finalization from accepted evidence; do not mint a new identity on retry. Coordinate POS/cron/manual consumers through the same protocol.

### F04 — High: counter/hash allocation is not serialized across different invoices

**Paths/lines:** [finance.ts:440](../server/routes/finance.ts#L440), [finance.ts:458](../server/routes/finance.ts#L458), [pos.ts:1104](../server/routes/pos.ts#L1104). **Evidence:** A08; POS retry inspection is code-only.

Two different invoice requests synchronized at the provider both returned 200 with counter **3** and the same previous hash. Same-invoice locking does not protect a shared issuance chain. POS retry additionally selects pending rows without claiming them and derives reporting inputs again.

**Fix:** allocate the issuer-scoped counter and immutable chain/payload in a durable serialized coordinator. Add different-invoice concurrency tests, same-record retry-consumer races and crash recovery. Do not substitute a count of already issued rows for a monotonic allocation.

### F05 — High: goods receipt can succeed without its accounting posting

**Paths/lines:** [procurement.ts:314](../server/routes/procurement.ts#L314), [receipt update:422](../server/routes/procurement.ts#L422), [GL catch:619](../server/routes/procurement.ts#L619), [postGrnAccepted](../server/services/accounting-automation.service.ts#L356). **Evidence:** A11.

Injecting a GL failure still returned 201; received quantity became one, the GRN persisted and no GRN journal existed. Inventory intake errors are also caught within the route. There is no command-level atomic boundary spanning receipt, stock, PO status, GL and mandatory audit.

**Fix:** pass one transaction through receipt/stock/PO/ledger/audit, or implement an explicit durable received-but-financially-pending workflow with retry and visible blockers. Do not report fully successful posting while swallowing required side-effect failure.

### F06 — High: GRN intake follows description rather than the linked material SKU

**Paths/lines:** [ProcurementModule.tsx:1406](../src/components/ProcurementModule.tsx#L1406), [procurement.ts:425](../server/routes/procurement.ts#L425), [second intake branch:510](../server/routes/procurement.ts#L510). **Evidence:** A11.

The request shape used by the UI supplies PO item IDs and received quantities. Even with `PoItem.materialId` populated, intake searches by description and creates a material if it cannot match. The probe left the linked SKU quantity zero, created a different SKU with quantity one and assigned unit BAGS.

**Fix:** resolve the PO line's materialId and unit as the authoritative stock identity. Require an explicit controlled mapping for unlinked service/free-text lines; do not invent a SKU/unit from a description. Cover warehouse valuation/movement identity and repeated receipts in tests.

### F07 — High: quotation submission partially changes version/header state on failure

**Paths/lines:** [transactions.ts:909](../server/routes/transactions.ts#L909), [version writes:950](../server/routes/transactions.ts#L950), [header update:970](../server/routes/transactions.ts#L970). **Evidence:** A02.

An injected header-update failure produced 500 while the version remained Pending Approval/locked and the header remained Draft. Summary, version, status, audit and notification do not share an atomic transition.

**Fix:** perform revision/summary validation, state claim, version/header change and mandatory audit in one transaction. Persist an outbox notification in that transaction and deliver after commit. Add failure injection at each mandatory step and competing approve/reject/submit tests.

### F08 — High: reconciliation can be “RECONCILED” without proving its lines or eliminating the difference

**Paths/lines:** [treasury.ts:247](../server/routes/treasury.ts#L247), [auto-match:304](../server/routes/treasury.ts#L304). **Evidence:** A05.

A statement difference of SAR 50 with an unmatched, unlinked line finalized as RECONCILED when adjustments were disabled. The line was automatically marked matched, journal reference stayed null and difference stayed 50. With adjustment enabled, the route classifies discrepancy by sign as charges/income rather than a reviewed line disposition.

**Fix:** require verified source matching or explicit approved adjustment/evidence; preserve unresolved items and use a distinct pending/exception state. Do not automatically mark all lines matched. Recheck current bank/book facts under a bank-level lock and apply the agreed reconciliation policy.

### F09 — High: replenishment stores total cost in a field interpreted downstream as unit cost

**Paths/lines:** [inventory.ts:105](../server/routes/inventory.ts#L105), [inventory.ts:134](../server/routes/inventory.ts#L134), [site-requisition.service.ts:150](../server/modules/procurement/site-requisition.service.ts#L150), [PO conversion:340](../server/modules/procurement/site-requisition.service.ts#L340). **Evidence:** A03.

For quantity three at unit cost SAR 10, the SMR stores `estimatedCost: 30`. Budget/PO logic multiplies this field by quantity, yielding SAR 90 instead of SAR 30. This probe establishes the stored-source error and downstream calculation, not a real supplier payment.

**Fix:** define unit estimate versus extended total explicitly, store unit cost 10 here and calculate quantity × unit cost once. Use the canonical requisition command and test replenishment → approval → PO amounts.

### F10 — High: direct Manpower assignment still permits duplicate active commitments

**Paths/lines:** [manpower.ts:1553](../server/routes/manpower.ts#L1553), [crew-only conflict lookup](../server/routes/manpower.ts#L1577). **Evidence:** A10 on the current working tree.

Two sequential direct project-assignment requests for one worker both returned 201, leaving two ACTIVE assignments. The new timesheet service does not repair allocation because that route checks active crew membership rather than all commitments.

**Fix:** one effective-dated availability/claim service must cover direct assignments, crews and reservations. Deduplicate inputs, lock workers and demand lines, validate capacity/trade, and commit assignments/memberships/counters/mobilization together. Preserve historical links and audit any reconciliations.

### F11 — Medium: reconciliation-line update ignores the URL parent and accepts a nonexistent journal

**Paths/lines:** [treasury.ts:226](../server/routes/treasury.ts#L226), [schema line reference](../prisma/schema.prisma#L2177). **Evidence:** A04.

Calling reconciliation A's match endpoint with a line from B changed B's line and accepted `not-an-existing-journal`. This is a parent/source validation defect; the probe used an already-authorized Admin, not an unauthorized cross-tenant attack.

**Fix:** scope the line update by reconciliationId, validate the referenced posted journal/account/date/amount and prevent conflicting reuse. Enforce the source relationship with a suitable constraint or controlled reference design.

### F12 — Medium: replenishment bypasses the completed-project operational guard

**Paths/lines:** [inventory.ts:109](../server/routes/inventory.ts#L109), [guarded service](../server/modules/procurement/site-requisition.service.ts#L79). **Evidence:** A03.

The direct SMR create returned 201 for a COMPLETED project. Canonical project resource/request creation uses lifecycle protection, but this shortcut does not.

**Fix:** use the same guarded service and project lock as other request entry points. Keep legitimate settlement operations separate from new operational demand. Test every alternate entry point against completed/archived projects.

### F13 — Medium: RFQ creation can report success with missing audit evidence

**Paths/lines:** [rfqs.ts:102](../server/routes/rfqs.ts#L102), [audit call:120](../server/routes/rfqs.ts#L120), [erp-engines.ts:473](../src/lib/erp-engines.ts#L473). **Evidence:** A01.

An injected AuditLog failure returned HTTP 200, retained the RFQ and left audit count zero. The helper deliberately swallows errors without a transaction client. Similar postcommit calls appear in commercial handlers; each mandatory transition needs explicit policy.

**Fix:** write mandatory actor/state audit in the same business transaction and propagate failure. Keep optional telemetry best effort under a different interface, so callers cannot accidentally treat a swallowed mandatory audit as success.

### F14 — Medium: Admin queue-sync button targets a secret-only cron endpoint

**Paths/lines:** [AdminModule.tsx:374](../src/components/AdminModule.tsx#L374), [server.ts:634](../server.ts#L634), [cron.ts:29](../server/routes/cron.ts#L29). **Evidence:** A12.

The UI sends the normal user session plus `x-user-role`; the cron router requires CRON_SECRET. The Admin-style request returned 401/CRON_AUTH_REQUIRED. Backend cron authentication is working; the frontend action is wired to the wrong authority boundary.

**Fix:** add a user-authenticated, admin-authorized manual-sync handler delegating to the internal coordinator. Keep cron's secret endpoint for scheduled jobs. Never expose the cron secret in the browser.

### F15 — Medium, code-confirmed: assignment edit route renders a create-only form

**Paths/lines:** [ManpowerModule.tsx:273](../src/components/ManpowerModule.tsx#L273), [AssignmentForm.tsx:27](../src/components/manpower/AssignmentForm.tsx#L27), [POST submit:112](../src/components/manpower/AssignmentForm.tsx#L112).

The form reads the route ID but does not load the assignment or submit an update; it always POSTs a new assignment. The edit URL therefore does not implement editing. No fresh browser journey was executed for this route.

**Fix:** remove the unsupported edit affordance/route or implement a dedicated controlled effective-date/change flow with existing-record loading and authorized update semantics. Do not disguise a new allocation as editing history.

### F16 — High release-readiness blocker: unfinished Manpower policy/UI/test integration

**Paths/lines:** [manpower.ts:2119](../server/routes/manpower.ts#L2119), [self-review guard:2205](../server/routes/manpower.ts#L2205), [review capability:2100](../server/routes/manpower.ts#L2100), [TimesheetDetail.tsx:385](../src/components/manpower/TimesheetDetail.tsx#L385), [m1-m2 test:385](../server/manpower-workflow-m1-m2.test.ts#L385), [m3 test:387](../server/manpower-workflow-m3.test.ts#L387). **Evidence:** current complete-suite log.

The pending change correctly introduces different-reviewer enforcement, but existing workflows/tests still use the submitting actor for reject/approve. Two primary tests fail with 403; the dependent invoice test then fails because the source is unapproved. The UI permission button condition does not use the new server `canApprove` decision. TypeScript/build success is not completed acceptance.

**Fix:** complete independent-review UI feedback, update fixtures to use genuinely different authorized actors while retaining negative self-review tests, add all-alias and production-mount coverage, then run supported browser/PDF and provider tests. Do not weaken authorization merely to make old expectations pass. Do not merge this unfinished source on the strength of the earlier base-commit CI.

### F17 — Medium, code-confirmed: cron health reports declared schedules as active health

**Paths/lines:** [cron.ts:500](../server/routes/cron.ts#L500), [setup-cloud-scheduler.sh:60](../scripts/setup-cloud-scheduler.sh#L60), [server.ts:406](../server.ts#L406).

The status endpoint returns HEALTHY/SCHEDULED task rows without checking scheduler installation, last successful execution, stale runs or queue age. Only token cleanup is started directly in the shown initialization path. The audit did not inspect the live cloud control plane, so it cannot confirm the declared HTTP jobs are installed or healthy.

**Fix:** distinguish declared/configured jobs from observed execution health. Persist attempt/outcome timestamps and queue lag; alert on missed backup/retry runs. Validate scheduler provisioning separately.

### F18 — Medium, code-confirmed: selector/report completeness and query budgets are inconsistent

**Paths/lines:** [MatchWorkers.tsx:51](../src/components/manpower/MatchWorkers.tsx#L51), [DeploymentGroupDetail.tsx:64](../src/components/manpower/DeploymentGroupDetail.tsx#L64), [Manpower requirement detail:1124](../server/routes/manpower.ts#L1124), [planning analytics](../src/components/manpower/ManpowerAnalyticsHub.tsx#L209).

Worker matching locally filters a 500-record fetch and transfer choices fetch 100 crews. Some detail queries include all assignments/crew members, while attendance/history or analytics use capped windows. The planning analytics limit is disclosed; it must not be presented as a complete ledger total. This is code-based completeness/performance risk, not a measured production outage.

**Fix:** server-backed searchable selectors, stable continuation, bounded tabs and exact full-population aggregates where authoritative totals are intended. Keep sampled planning estimates explicitly labeled and preserve role masking. Measure large-fixture payload/query/latency budgets before setting production SLO claims.

## 5. Remediation sequence and release gates

1. **Correct production routing first:** replace the shadowed IPC handler and test the actual server composition. Review all overlapping/alias routes; the inventory is a starting point, not automatic reachability proof.
2. **Protect external financial submission:** immutable durable attempt/payload, issuer counter allocation and recovery of ambiguous outcomes; apply the period guard before external work and inside finalization. Cover POS/cron/manual consumers.
3. **Unify goods receipt:** material-ID-based intake with explicit warehouse/unit, atomic or durable-pending accounting, no swallowed required failures, and unit-cost-correct replenishment.
4. **Repair reconciliation and commercial state transitions:** parent/source validation, real matching evidence, one version/header/audit transaction and durable handoff events.
5. **Finish Manpower work already started:** independent-review UX/fixtures, all-entry work-source tests, allocation/reservation invariants and provider parity. Preserve historical records and original policy choices.
6. **Repair operational UI and observability:** manual admin sync, assignment edit semantics, measured selectors/history and observed scheduler health.

Release acceptance must include a green current-source suite on a host that can launch Chromium, production-order UI/API tests, native PostgreSQL failure/concurrency probes for the new findings, unchanged migration inventory, and approved external integration/recovery acceptance. Existing synthetic tests are valuable evidence, but neither they nor this audit assert live bank/ZATCA acceptance, production capacity or controller sign-off.
