# Project workflow development — 4 December 2026

This implements the engineering work identified in the [project study](PROJECT-MODULE-STUDY-2026-12-03.md). The study remains a historical assessment of `11e990e`; its original findings and diagnostic evidence have not been rewritten as successful acceptance tests.

## Delivered behavior

| Study area | Implementation |
|---|---|
| P01: lifecycle and closeout | New projects start in planning. Activation requires a current approved baseline. Completion requires reported/certified work, independently approved handover and cleared physical blockers. Finance settlement remains separate. Archive requires approved financial closure. Authorized reopening retains and supersedes prior handover/closeout evidence. New operational writes are blocked on terminal projects, including legacy departmental entry points. Source closeout and settlement can continue after physical completion; archived operational records remain read-only. |
| P02: budget preservation | One shared cost projection service preserves project and stage budgets. Operational estimates do not replace baselines. Baseline/revision proposals capture the plan and support proposed stage allocations and commercial scope; a different authorized reviewer applies the version atomically. Historical versions remain available. |
| P03: actual cost integrity | Direct stage/milestone actual-total edits are rejected. Manual project costs and retained legacy stage cost lines feed shared projections and transactional audit. Source-owned costs still require corrections in their originating modules. Fleet usage and fuel creation/reversal also use the shared projection service. No general-ledger journals are rewritten by this change. |
| P04–P05: progress | Direct and nested stage/milestone routes use the same strict numeric/date validation, weight checks and deterministic rollups. Zero-weight draft plans use the same mean fallback. Weighted plans retain unallocated weight rather than silently normalizing it. Baseline approval requires 100% allocations. |
| P06: claims | Project billing and shared invoice-request creation use one calculation service. Generic callers cannot supply derived IPC values. Cumulative work, retention and advance recovery are calculated server-side; one pending cumulative claim must be reviewed before its successor. Approvals revalidate calculations and current authority. Stable submission keys prevent duplicate UI submissions. Requester/approver IDs supplement historical audit identity checks. |
| P07: schema/API parity | Additive M27 supplies actual completion date, project notes, claim actor/fingerprint fields and project control records. Invalid calendar dates and unsupported derived-total writes produce client errors. |
| P08: portfolio | Search, grouped status filtering and pagination operate on the full server-scoped portfolio. The first-100 client-side search restriction is removed. Existing list and dashboard URLs remain compatible. |
| P09: workspace organization | Navigation no longer claims that visiting a section completes a lifecycle gate. Actions & Governance shows actual readiness, responsible owners, reviewable records and blockers. The portfolio has a scoped project-action queue. |
| P10: history and interpretation | Project detail loads the selected workspace rather than every historical relation. Cost, claim, variation, document and audit histories have pages; time history has a continuation cursor. Full WBS/scope data remains available for planning and selection. Billing summaries use whole-project aggregates. EVM uses certified progress and labels the linear-date model as indicative. Explicit manager forecasts remain separate from budgets and actuals. |
| Further development | Risk and quality registers, evidence-based resolution, progress certification records, finish-to-start dependency recording/cycle checks, predecessor progress checks, handover and financial-close records are available. Direct assignments can be ended with a reason while retaining history; transfer uses audited end and assignment actions. |

## Workflow and authority

1. Create the charter and assign access. Existing Admin/System Admin/MD membership controls remain authoritative; PM/Supervisor access stays limited to assigned projects.
2. Prepare the WBS, scope, dates and cost allocations. Submit a baseline with evidence. An existing project approver reviews the captured proposal and approves or rejects it; the requester cannot approve their own control record.
3. Activate the approved plan. Existing active projects are not silently reclassified or retroactively certified; review and adopt a baseline for them explicitly.
4. Submit departmental or independent resource requests inside the project. Manpower, Fleet and Procurement retain their native review/fulfilment authority. PM-managed independent requests retain the already authorized PM approval and fulfilment behavior.
5. Record site acceptance, time, equipment usage and operational progress. Reported and certified progress remain distinct. A progress certification proposal requires a different authorized reviewer. Existing role permissions for direct progress approval remain unchanged.
6. Reconcile commitments and actual costs. Equipment dispatch remains an estimated commitment; approved usage creates actual expense. Company employee time does not compile hourly payroll. HR monthly payroll and adjustments remain separate.
7. Submit claims consistently through the selected method. IPC successors wait for the pending predecessor's decision. Recovery cannot exceed remaining approved advances; release cannot exceed certified retention. These controls do not assert that an approved advance is cash received or prescribe new tax treatment.
8. Resolve technical/site blockers and approve handover. Physical completion does not itself assert that receivables are collected or every resource request has completed Finance settlement.
9. Complete source settlements and financial reconciliation. Open resource financial closures, approved uninvoiced claims and unsettled invoices block financial close. Finance approval then permits archive. Cancelled projects can also complete financial closure and archive without a false handover certificate.

Baseline approvals use optimistic version checks and a planning signature. Ordinary actual-cost/progress updates do not invalidate a budget proposal; changes to its captured plan do. A newly approved competing baseline requires a fresh revision. Proposal details are shown before approval, and financial payloads are masked according to the existing role policy.

## Deployment and data handling

- Apply `20261210000000_project_workflow_controls` (M27) before deploying this server. Generate both Prisma clients through the supported install/build scripts.
- M1–M26 SQL files and authentic historical M7 evidence remain unchanged. The checksum manifest adds M27; migration/fresh/historical rehearsal assertions include it.
- M27 adds one model, bringing model coverage to 115. Disposable seed coverage includes a synthetic project risk record; it does not invent real approvals or reset an existing application database.
- Existing active projects continue through their native workflows. No existing HR classifications, payroll sources or posted journals are automatically changed.
- Reopening is available to existing project approvers for physically completed projects. Archived projects remain read-only. Corrections to issued invoices, payroll or posted source costs must use those modules' existing reversal/correction paths.
- No production deployment, production reset, live bank/tax operation or real controller acceptance is included.

## Verification

Before publication, TypeScript checking and the production build exited successfully, and **85/85 focused tests across 13 files passed**. These cover the new controls, source costs, personnel, requisitions, assigned access, resource governance, backup recovery, migration integrity, fresh/historical upgrades and disposable seed coverage. All 26 prior manifest entries were compared unchanged; M27's SQL matches its added checksum. Original API paths were retained. An additional cross-module run passed 67/67 tests across 10 files; runs overlap and must not be summed as distinct tests. The 17-case project-control suite also verifies native Fleet rejection, material-stock rollback, procurement and manpower entry-point guards, scalar-set retargeting, source closeout and fuel cost reversal.

Local browser launch is restricted in this environment, so local PDF/browser failures must not be presented as a full end-to-end pass. [Branch CI results](https://github.com/Majed1984/majedgcm2/actions?query=branch%3Acodex%2Fproject-workflow-development) provide Linux verification for the built-browser journeys, including the new baseline/activation, >100-project search, Arabic RTL, narrow-layout and keyboard checks. A dedicated provider test runs claim concurrency, route parity, budget preservation and injected projection-failure rollback on embedded PostgreSQL locally and on native PostgreSQL in CI. Check the run's source commit and conclusion before treating a run as acceptance evidence.

## Business decisions and external acceptance

The implementation preserves the confirmed policies. It does not invent project approval limits, cross-project contract allocations, company-salary allocation rules, department response SLAs/escalation recipients, statutory retention/tax rules, controller signatures or new Team Lead membership restrictions. Those require their business owners' decisions. Current time warnings are required-date warnings, not an agreed response SLA.

The dependency feature is a finish-to-start control, not a complete critical-path scheduler. The risk/quality registers are the initial operational controls, not a certification of a particular quality standard. Full WBS/scope trees are still loaded for planning; very large schedule virtualization, production performance/SLO acceptance, complete legacy-screen translation/accessibility acceptance, live external integrations and operational sign-off remain distinct acceptance work.
