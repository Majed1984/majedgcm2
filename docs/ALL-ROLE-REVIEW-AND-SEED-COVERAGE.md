> **3 December continuation:** A fresh disposable seed checked 114 models, all 17 canonical active roles and their demo credential hashes, 110 populated models and zero foreign-key violations. MFA credentials/challenges and consumed-token/payment-retry state are intentionally empty. See [current coverage](ROLE-SEED-COVERAGE.json) and [completion record](ERP-COMPLETION-2026-12-03.md). The earlier agent-review account below is historical; this continuation was performed by the primary agent and does not claim new independent agents were executed.

# All-role review and complete module reseeding

Baseline: `7bd810a370d196611943ae823f9f3b169ab0f656`. Review continued on 2 December 2026 (Asia/Riyadh). The user explicitly selected disposable databases. No configured development or production database was reseeded.

## Team and role coverage

Three actual role-review subagents covered the 17 canonical roles, with three follow-up verification agents. This was a virtual expert review; it was not 17 independent human users. Child-agent test starts were socket-blocked; the parent executed the consolidated tests. Source findings and runtime results are distinguished below.

| Roles | Review scenarios |
|---|---|
| MD / Executive Director, Admin, System Admin | Executive views, approval authority, administration, role boundaries, seed lifecycle and migration inventory |
| Sales Manager, Salesperson | CRM, enquiry classification, proposals, source/client consistency and approval preservation |
| Team Lead, Project Manager, Supervisor | Project roster/time, resource requests, independent fulfilment, different-approver controls and field-work access |
| Manpower Manager, HR / Payroll | Hourly versus company salary, native timesheet decisions, employee self-service and personnel isolation |
| Fleet Manager, Procurement Manager | Asset usage/capacity, dispatch, procurement request approval/fulfilment and project costs |
| Finance Manager, Collector | Salary/financial clearance, collections, treasury, reports and overdue-account monitoring |
| Document Controller, Reports User, Viewer | Document/report access, audit visibility, masking, read-only boundaries and own-profile identity |

The new all-role workspace suite executes eight boundary scenarios per role: three project reads, candidate lookup, time submission, independent request approval, HR contracts and own-profile access. The existing RBAC suite additionally authenticates every role and checks broader API boundaries. Browser failures prevent claiming that every role's complete UI journey passed.

## Disposable database coverage

`node --import tsx scripts/reseed-role-sandbox.ts` creates a fresh owned temporary directory, builds its SQLite schema and seeds it. It never accepts or reuses a configured database URL. The retained database location is recorded in `../outputs/Role-Test-Database.json`; counts and module coverage are in `../outputs/Role-Seed-Coverage.json`.

All **109 Prisma models** are audited. **107 are populated**. `ConsumedDownloadToken` and `PaymentIdempotencyRecord` intentionally start empty because they record actual security/payment-retry activity. Foreign-key checks return zero violations. All **17 canonical roles** have active synthetic accounts.

The module catalog covers administration/governance, CRM/commercial, quotation transactions, projects/resources, manpower/attendance, company HR/self-service, payroll sources, fleet, procurement, materials/warehouses, sales/delivery, finance/invoicing, treasury/fiscal controls and documents. Point of Sale (POS) was removed on purpose on 2026-12-30. Reports and dashboards derive from these records rather than separate report tables.

New examples fill the previously empty workflow areas: company employee/contract/portal link, company and hourly draft salary sources, company leave/bonus/advance, project time, department dispatch with estimate-only commitment, independent project requisition, fuel, draft stock transfer/adjustment/count, customer pricing, open bank reconciliation, refund and FX records. New treasury examples have balanced synthetic journals; no real bank payment or statutory submission occurs. Seeded enquiries cover all four types and three project disciplines.

The repeated-reseed regression inserts a project time record with restricted foreign keys, reseeds again, checks removal of the old record, checks rebuilt role/module coverage, and verifies company/manpower separation and balanced new treasury examples. Counts alone do not certify business correctness or production financial reconciliation.

## Feedback implemented

| Priority | Finding | Development and proof |
|---|---|---|
| P1 | Reseeding a used project workspace failed because ProjectTimeEntry was not deleted before its restricted parents. | Correct cleanup order; populated repeated-reseed regression. |
| P1 | Proposal source/client could be changed without invalidating approved commercial provenance. | Validate IDs/client consistency; block source changes after approval, version/quotation activity or submitted/awarded stages; API regression cases. |
| P1 | Multiple equipment logs could exceed 24 hours for one asset/day and duplicate project cost. Partial numeric strings were accepted. | Strict decimal parsing, asset locking and day-capacity checks at submit/edit/approval; rejection releases capacity; legacy overlap cannot post cost; concurrency tests. |
| P2 | Rejected native manpower time still occupied project daily capacity, and a replay could look successful despite rejection. | Use authoritative native rejection state in capacity/duplicate checks; reject misleading replays; regression scenario. |
| P2 | Project time/requisition audit events disappeared for authorized nonadmins. | Map those entities to project clearance while preserving monetary redaction; regression tests. |
| P2 | Collector dashboard counted invoices as clients; report dashboard claimed nine available reports and personal export counts without evidence. | Distinct overdue-client count; honest permission-qualified report/history links; regression tests. |
| P2 | Migration harness still expected M20 after M21/M22 were added. | Update immutable inventory/checksums and readiness/recovery assertions; no historical migration SQL edits. |

Payroll arithmetic now imports the unchanged rounding implementation from a pure money utility. This allows seed fixtures to use the actual salary calculations without importing database-startup side effects.

## Remaining feedback and release gates

- Browser and PDF automation cannot currently launch the local Chromium runtime; these failed checks remain unverified, not passed.
- Native PostgreSQL/Docker deployment and concurrent production behavior require their dedicated gate. Embedded PostgreSQL tests are not native verification.
- Contract/profile compensation source policy, unsupported leave-salary adjustment resolution, and commitment-versus-actual stage accounting remain open decisions/development work.
- Proposal form margin/deliverable/notes fields are not fully persisted by the current data model; this source finding remains open.
- Supervisor can submit in the Manpower module but has read-only project access. Expanding project submission authority is a policy decision; this pass does not widen permissions.
- External WPS/ZATCA, live storage recovery, financial owner sign-off and complete browser/business-owner acceptance remain required. Overall release remains NO-GO.

## Execution results

- Retained sandbox: 109 models checked, 107 populated, 17 active role accounts with verified demo password hashes, zero foreign-key violations. Full module/model counts are in [ROLE-SEED-COVERAGE.json](ROLE-SEED-COVERAGE.json).
- Focused feedback/reseed suite: **9 files / 91 tests passed**, zero failures/skips. Includes the populated repeated-reseed regression, 17-role workspace matrix, Fleet capacity, proposal provenance, project time, dashboard and masking checks.
- Full suite: **72 files / 516 tests** attempted: **503 passed, 13 failed**. Eleven failures are browser/PDF runtime launch checks. Two migration-harness failures were subsequently corrected (remaining M20 text and replaying one-time schema additions).
- Targeted migration rerun: **4 passed / 9 filtered**, confirming the corrected migration deployment, accounting probe, bundle readiness and recovery scenarios on embedded PostgreSQL. This does not make the full-suite run green or constitute native PostgreSQL verification.
- TypeScript and production build exited 0. Existing Vite chunk-size warnings remain. No production migration SQL or accounting policy was changed.

The full failing log and targeted reruns are retained in the evidence archive. Browser/PDF acceptance and the listed release gates remain open. This report accompanies the role-review and reseeding improvements committed after the baseline above.
