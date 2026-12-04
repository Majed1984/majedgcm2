# Manpower module: workflow, logic and development study

**Study date:** 4 December 2026, Asia/Riyadh. **Source:** `f73a8e839904e6dfcdab48868bb55345015e1a36` on `main`. This is a source-backed engineering study, not implementation or production acceptance. No new independent agents were executed.

## 1. Assessment and decision

The module has a useful operational foundation: worker registration, trade requirements, crew formation, mobilization, daily attendance, timesheet review, payroll/billing source generation, project costs and planning analytics. Company HR separation, output authorization and source-consumption controls already have substantial regression coverage.

The next development should consolidate the rules across the module's alternate entry points. Adding more screens before doing this would extend inconsistencies in approval, allocation and financial sourcing. The 4,912-line Manpower router and 36 Manpower component files expose overlapping creation and update paths with different safeguards.

This study identifies **seven High and five Medium findings**. Eleven findings have direct diagnostic support; the workspace/scale finding is based on code inspection. These are engineering priorities, not claims that production records have been corrupted. The financial and operational gaps should block acceptance of the affected Manpower pathways until corrected and verified. This does not assert that every existing application feature fails.

| Area | Assessment | Evidence and practical meaning |
|---|---|---|
| Company HR separation | Strong tested foundation | Reviewed personnel domain is enforced; company dossiers and unclassified personnel are protected. Keep this boundary. |
| Output authorization and consumption | Strong controls within the tested path | Generation does not itself approve; generated-source concurrency, restricted-value masking and payroll consumption have dedicated tests. Other timesheet creation paths can bypass work-period deduplication. |
| Demand and approval | Needs consolidation | Generic updates do not match dedicated approval rules or preserve full decision attribution. |
| Worker allocation | Needs integrity work | Direct assignment and duplicate selections can create concurrent active allocations. Reservations lack a durable worker-to-demand claim. |
| Mobilization and attendance | Acceptance blocked on gaps | Lifecycle/readiness checks and exact assignment/date validation are inconsistent. |
| Financial reconciliation | Acceptance blocked on gaps | Duplicate approved work and stale project cost totals were reproduced. |
| Analytics and workspace | Needs development | Planning estimates are disclosed, but current rates and zero fallback affect historical figures; selectors and detail payloads need scalable, role-aware behavior. |

### What was actually run

- **67/67 existing tests passed across seven files**, covering output security, payroll compilation/provenance, personnel and document isolation, project personnel, resource governance and company monthly payroll.
- **12/12 diagnostic probes reproduced the asserted current behavior.** Passing diagnostic assertions mean the defect was reproduced, not that the behavior is acceptable.
- Tests used disposable fixtures. Existing output/compilation suites include SQLite and embedded PostgreSQL branches. The new diagnostic probes ran on SQLite; native-provider reproduction of these new cases remains a follow-up.
- No new browser, bank, tax-gateway or production acceptance was performed in this study. The previously verified source commit's CI results remain separate baseline evidence.

See [evidence and reproduction instructions](manpower-study-evidence/README.md), [observed API/database facts](manpower-study-evidence/observations.json), and the retained [probe source](manpower-study-evidence/diagnostic-probe.ts.txt). Runtime code and permanent tests remain unchanged.

## 2. Current module and ownership boundaries

The main records are `Worker`, `WorkerCertification`, `ManpowerRequirement`, `ManpowerRequirementLine`, `DeploymentGroup`, `DeploymentGroupWorker`, `WorkerAssignment`, `MobilizationRecord`, `Attendance`, `GroupTimesheet`, `GroupTimesheetWorker`, `PayrollReadyRecord` and `InvoiceReadyRecord`. Shared Finance records, payroll batches and project cost sources complete the chain. Schema references begin at [Worker](../prisma/schema.prisma#L1014), [requirements](../prisma/schema.prisma#L1110), [assignments](../prisma/schema.prisma#L1264) and [timesheets](../prisma/schema.prisma#L1355).

**Manpower owns freelance/hourly operational workers, demand, availability, deployment and work evidence.** Company administrators and engineers remain in company HR, with monthly salary runs and HR adjustments. Personnel domain is an organizational classification; it must not automatically determine statutory employment type. A Manpower worker may have a separately reviewed employment arrangement. Do not reclassify historical records from hourly pay or salary fields.

Projects own the need, project access, site coordination and acceptance. A PM can submit a departmental request inside the project without acquiring Manpower administration rights. The native requirement is linked to that request. Independently fulfilled project requests remain PM-managed under the confirmed policy; do not convert them silently to departmental requests.

Payroll owns compilation, policy application and payroll-source consumption. Finance owns authorized accrual/payment and customer invoicing/collection. A payroll-ready record is not paid wages; an invoice-ready record is not an issued invoice or collected cash. Operational approval must not imply approval of every downstream financial action.

## 3. Prioritized findings

Each finding below distinguishes reproduced behavior from recommended design. Probe IDs refer to `observations.json`.

### MW01 — High: legacy timesheet creation bypasses work-period deduplication

**Evidence:** `MP07`. An eight-hour worker day at SAR 20/hour was generated and approved through the controlled output path. A second timesheet for the same crew/day was accepted through `POST /group-timesheets` and approved. Two payroll-ready records totalled **SAR 320 for the same SAR 160 of source work**. No payment was made in this diagnostic.

`generate-outputs` checks deterministic period identity and overlapping sheets at [manpower.ts:4437–4481](../server/routes/manpower.ts#L4437). The general creator at [2120](../server/routes/manpower.ts#L2120) and requirement creator at [3302](../server/routes/manpower.ts#L3302) do not share those protections. Per-timesheet source keys cannot recognize duplicated underlying work stored under different sheet IDs.

**Development:** one timesheet creation service for every alias and project/native entry point. Claim worker/date/shift or exact attendance-source identities transactionally. Repeated submission should return the original draft or a clear conflict. Overlapping aggregate periods need explicit reconciliation, not automatic second sources. Do not delete historical duplicates or journals automatically.

### MW02 — High: approval rules differ between generic and dedicated routes

**Evidence:** `MP01` and `MP07`. A Manpower Manager was denied self-approval by the dedicated requirement action (**403**), then approved the same requirement through generic PUT (**200**) with `approved_by` still null. The manager who generated a native timesheet could also approve it.

Compare [requirement PUT](../server/routes/manpower.ts#L1252), [dedicated approval](../server/routes/manpower.ts#L2989), [timesheet review](../server/routes/manpower.ts#L2227) and [project time review](../server/routes/project-personnel.ts#L155). The latter requires a different reviewer. Dedicated requirement approval currently has explicit System Admin/MD exceptions; that is existing behavior to document and decide, not silently replace.

**Development:** general edits cannot perform lifecycle decisions. Route all approve/reject/return actions through a shared transition service with live role checks, requester IDs, independent-review rules, optimistic versioning, state claims and transactional audit. Align native timesheet review with the confirmed prohibition on reviewing one's own project time; have business owners explicitly confirm any break-glass exception. Existing tests that expect same-user native approval will need deliberate policy-aligned replacement.

### MW03 — High: allocation does not enforce one coherent worker commitment

**Evidence:** `MP03`. Two sequential direct project-assignment requests both returned **201** for the same worker, leaving two ACTIVE assignments. A single crew bulk-add request containing the same worker ID twice created two ACTIVE memberships against a requirement quantity of one.

[Direct assignment](../server/routes/manpower.ts#L1565) checks active crew memberships, not every active/reserved assignment. [Bulk-add](../server/routes/manpower.ts#L3813) checks once before looping and does not deduplicate the submitted IDs or enforce remaining trade-line capacity. It also falls back to the first trade line if the worker's trade does not match. Matching at [3443](../server/routes/manpower.ts#L3443) filters identity status rather than complete allocation availability.

**Development:** a canonical availability service must consider reservations, direct assignments, crew assignments, effective dates, worker status and reviewed domain. Deduplicate input; reject incompatible trade lines and over-capacity allocation unless an explicit authorized exception exists. Create the assignment, membership, mobilization record and counters in one transaction, locking workers and demand lines in a stable order. Native concurrency tests are needed; this study reproduced sequential/batch defects, not a native booking race.

### MW04 — High: mobilization and crew lifecycle can bypass readiness or partially succeed

**Evidence:** `MP05` and `MP12`. Activation returned **200**, changing a COMPLETED crew to ACTIVE on a COMPLETED project with a TERMINATED worker and an expired identity date. A separate mobilization update returned **200/COMPLETED** while site access remained PENDING; its assignment stayed ACTIVE because the blocked assignment update was swallowed.

See [mobilization PUT](../server/routes/manpower.ts#L1748), [crew lifecycle](../server/routes/manpower.ts#L4222), [activation](../server/routes/manpower.ts#L4243), and the general [crew update](../server/routes/manpower.ts#L1461). Several actions write deployment/mobilization directly rather than using the project lifecycle guard. The mobilization route explicitly catches and ignores assignment-update failure.

**Development:** expose a readiness endpoint with named blockers. Check approved demand, valid active worker, project state, assignment dates and business-required clearances before dispatch. Define which clearances are mandatory for which site/trade; the existence of a field alone is not a legal policy. Commit crew, assignments, mobilization, counters and audit together. Return failure with no mutation when any required operation fails. A controlled correction can differ from new dispatch; generic PUT cannot reopen a completed crew.

### MW05 — High: attendance can attach to the wrong assignment and alter approved work evidence

**Evidence:** `MP06` and `MP08`. Attendance for crew B reused a worker's assignment from crew A and accepted **−2 regular hours** with **201**. After an eight-hour timesheet was approved, the same day's attendance was overwritten to 12 hours while the approved sheet remained eight hours.

[Attendance creation/update](../server/routes/manpower.ts#L1857) falls back from the selected crew to any assignment, then creates a new assignment if none exists. It lacks strict non-negative hour validation, assignment/date coverage and consumed-period correction rules. Its row loop can partially save a batch.

**Development:** attendance must reference the exact valid assignment covering the date and shift. It must not create assignments. Validate finite hours, status/hour consistency, dates, time zones and duplicates before mutation. Configure daily/shift limits and overtime exceptions through approved policy rather than inventing a universal number. Freeze the source once approved/consumed; corrections need a new version, reason, reviewer and downstream delta/reversal handling. Preserve the original work and decision evidence.

### MW06 — High: approved manpower costs do not refresh the project cost projection

**Evidence:** `MP08`. Approval created a `ProjectCost` of **SAR 160**, but `Project.actualCost` remained **SAR 0**. The generated record and stored parent total disagree even before statutory payroll or cash settlement is considered.

The approval path creates a source-owned cost at [manpower.ts:2624](../server/routes/manpower.ts#L2624) without invoking the shared cost projection service in [project-controls.ts](../server/services/project-controls.ts). The existing M3 test asserts the child cost record, not the parent reconciliation.

**Development:** create the source cost, refresh the project/stage projection and record approval audit in one transaction. Reuse the shared service and preserve approved budgets. Decide separately whether a project measure represents approved direct labor cost, loaded payroll allocation or posted accounting expense; do not count all three as the same actual cost. Reconcile legacy discrepancies through a previewed, auditable procedure.

### MW07 — High: output generation ignores worker payroll/billing eligibility

**Evidence:** `MP10`. A worker explicitly marked both payroll-ineligible and billing-ineligible still received one payroll-ready and one invoice-ready record when the sheet was approved.

The output loop at [manpower.ts:2504](../server/routes/manpower.ts#L2504) creates both sources without applying the worker flags. Payroll compilation separately excludes payroll-ineligible workers at [payroll.ts:593](../server/routes/payroll.ts#L593), leaving inconsistent pipeline expectations. This probe did not execute a payment or issue an invoice.

**Development:** define eligibility at source approval and revalidate at downstream consumption. Record explicit exclusion/hold reasons. Keep worker compensation eligibility, customer billability and recognition of operational cost as separate concepts. Do not automatically remove worked hours, erase existing sources or reverse posted transactions because a current flag changes.

### MW08 — Medium: requirement header and lines are not atomic

**Evidence:** `MP02`. A two-line request with an invalid second line returned **500** but retained the header and first line.

[Requirement creation](../server/routes/manpower.ts#L1174) commits the header before creating lines one by one. Generic editing also changes the parent and lines outside one shared transaction. Count-based code generation and loose numeric/date parsing add avoidable validation and concurrency risks.

**Development:** validate the entire command, then create/update the aggregate and audit atomically. Use collision-safe numbering, typed payloads and client errors for invalid input. Preserve immutable versions of approved demand; commercial rate/quantity changes require controlled revisions rather than silent mutation.

### MW09 — Medium: reservations are counters rather than durable commitments

**Evidence:** `MP04`. Reserving the same worker twice produced reserved quantity **2** against demand **1**, with no reservation assignment. Reserving against a nonexistent requirement still returned **200** and changed the worker's deployment indicator.

[Reservation](../server/routes/manpower.ts#L3676) updates worker state first, then increments counters if a requirement exists. There is no persistent worker/line/date reservation claim or stable replay rule.

**Development:** use a durable reservation tied to worker, requirement line, dates, expiry, owner and reason. Either evolve the assignment model with an explicit reserved state or add a dedicated forward-migrated model after sizing. Derive counters from claims. Release/expire reservations explicitly and make retries stable. Matching and direct assignment must honor the same claims.

### MW10 — Medium: historical analytics mix current planning assumptions with approved work

**Evidence:** `MP09`. Changing the worker's hourly rate from SAR 20 to SAR 40 changed the old crew's analytics cost from **SAR 160 to SAR 320**, while its approved payroll-ready amount stayed **SAR 160**. Explicit approved zero hours were displayed as eight because `approved_regular_hours || regular_hours` falls back from zero.

[Analytics](../server/routes/manpower.ts#L4753) uses current worker rates and allowances, the latest 150 reviewed sheets, and active crew memberships for deployment utilization. It already returns and displays a planning-estimate notice; this is not an undisclosed ledger report. Nevertheless, fields such as `totalBilledExVat` and “Gross Margin (Net)” can still be confused with invoiced revenue or realized profit. Direct project assignments are not represented by crew membership alone. Payroll compilation also reads current worker rates at [payroll.ts:598](../server/routes/payroll.ts#L598) and [771](../server/routes/payroll.ts#L771); alignment with approved source-rate snapshots needs a specific regression and policy review.

**Development:** separate planning estimates, approved operational value, compiled payroll, issued invoices and cash. Use explicit null checks so zero remains zero. Offer period filters and full-population server aggregation for authoritative reports; display sample/window limits clearly for planning views. Version effective-dated rates and show source/policy/basis with each amount. Do not retrofit estimated statutory provisions into posted accounts.

### MW11 — Medium: related commercial references are not validated as one chain

**Evidence:** `MP11`. Creating a requirement with client A, contract B and project A returned **201**, even though contract B belonged to another client/project chain.

[Requirement create/update](../server/routes/manpower.ts#L1174) accepts individually valid IDs without proving their relationship. Independent string aliases such as `project_id`/`projectId` and `client_id`/`clientId` also require consistent canonical mapping across assignments and outputs.

**Development:** resolve the contract, client, project and scope through a single validated command. Fail closed on mismatches and retain the commercial source/version. Keep legacy aliases at API boundaries during migration; do not drop historical fields or rewrite applied migration SQL. Distinguish customer Manpower service billing from internal labor charged to a project.

### MW12 — Medium, code-confirmed: workspace cues and selectors need an operational redesign

- [Requirement workflow steps](../src/components/SharedComponents.tsx#L1302) mix the selected tab with gate status; “Documents & Audit” becomes completed from ACTIVE/FULFILLED status without document evidence.
- [Crew steps](../src/components/manpower/DeploymentGroupDetail.tsx#L240) infer logistics completion from dispatched/demobilized status; their `vehiclePlate`/`transportMode` cues are not fields on the current `DeploymentGroup` model.
- [Matching](../src/components/manpower/MatchWorkers.tsx#L41) loads at most 500 workers then searches locally; [transfer choices](../src/components/manpower/DeploymentGroupDetail.tsx#L63) load 100 groups. Older records can be absent from these selectors even though the main worker list is paginated.
- [Processing Hub](../src/components/manpower/ProcessingHub.tsx) defaults to payroll and presents WPS/export language. Its payroll source endpoint requires Payroll/Finance view; an operational Manpower Manager does not acquire those rights merely by opening this hub. Queueing READY at [4660](../server/routes/manpower.ts#L4660) is not an actual payroll export or payment.
- [Requirement detail](../server/routes/manpower.ts#L1136) returns unbounded assignments/crews while attendance is capped at 100 without a continuation contract. Paged crew lists still include every worker on each row. Many deep screens use literal English strings.

**Development:** separate navigation from lifecycle evidence, expose blockers/owners, use server-backed searchable selectors and bounded detail workspaces, and make handoffs role-aware. Retain EN/AR parity, RTL, keyboard labels and usable narrow layouts. This study performed static UX analysis; it does not claim fresh visual/browser acceptance.

## 4. Recommended workflow concept

Maintain three distinct dimensions: **worker identity/status**, **allocation availability**, and **commercial/financial progress**. A worker becoming deployed must not change company HR employment status. A crew being demobilized must not imply all time is approved or all money is settled.

```mermaid
flowchart TD
  P[Project request or commercial Manpower demand] --> M{Fulfilment owner}
  M -->|Department| D[Manpower demand review]
  M -->|Independent project| I[PM-managed fulfilment]
  D --> R[Approved demand and rate basis]
  R --> A[Search eligible workers and reserve dated capacity]
  A --> C[Assign crew and validate mobilization readiness]
  C --> S[Dispatch and named site acceptance]
  S --> T[Daily attendance against exact assignments]
  T --> V[Submit period snapshot]
  V --> Q[Different authorized reviewer certifies work]
  Q --> W[Eligible payroll source]
  Q --> B[Billable customer source if contract permits]
  Q --> K[Source-owned project cost and reconciled totals]
  W --> H[Payroll compilation and separate Finance approval/payment]
  B --> F[Finance invoice and collection]
  I --> X[Project time and acceptance under independent-request rules]
  X --> Q
  S --> E[Return, replace, transfer or demobilize with effective dates]
  E --> Z[Resolve final time and source obligations]
  H --> Z
  F --> Z
  Z --> O[Operational close and financial close or approved settlement follow-up]
```

The independent branch must retain its own authority and source routing. The diagram proposes a common work-certification invariant, not forced creation of departmental crews for independently fulfilled requests. Company employee project attendance still routes to HR monthly salary, never automatically to the hourly-worker payroll source.

### Commercial purpose must be explicit

Before further billing development, distinguish:

1. **External Manpower service:** the company sells agreed hourly labor to a client. Approved billable work feeds the appropriate contract's invoice process.
2. **Internal project resourcing:** freelance/hourly workers support a project. Approved labor creates project cost; customer recovery follows that project's contract/IPC arrangement. It must not automatically become an additional customer labor invoice.
3. **Independently fulfilled project labor:** PM-managed procurement/fulfilment remains under the existing independent request policy; payee, cost evidence and time must still be traceable.

Do not use fulfilment mode alone to infer billing purpose. Rate agreements should identify approved regular/overtime rates, effective dates, currency, cost payer, billing method, scope and exceptions. The legal employer/payee and statutory classification need explicit ownership; do not infer them from `MANPOWER_WORKER` or a bank account field. Agency/supplier settlement, if needed, is a separate payable workflow to size and approve.

## 5. Organized operational workflow and handoffs

| Stage | Responsible owner | Entry and required work | Exit and authoritative evidence |
|---|---|---|---|
| Worker registration | Manpower specialist | Reviewed domain; identity and trade details; duplicate-identity review; proposed effective rates | Active selectable worker with auditable profile/compliance history; no company dossier access |
| Demand capture | Assigned PM or commercial/operations requester | Source project/contract/scope, trade, quantity, dates, shift, location and purpose | Submitted demand; project keeps its linked tracking view |
| Demand decision | Authorized Manpower approver | Validate capacity, commercial lineage and proposed rate basis; return with reason if incomplete | Versioned decision with requester/reviewer IDs; department notification/queue |
| Matching/reservation | Manpower coordinator | Search all eligible resources for the required period; show conflicts and reasons | Dated, expiring reservation tied to worker and trade line; derived counters |
| Crew formation | Coordinator | Commit valid workers to exact demand lines; assign actual supervisor/coordinator users | Atomic assignments/memberships; capacity reconciled; transport/accommodation tasks created as needed |
| Mobilization/dispatch | Coordinator and site receiver | Required site-specific clearances, active worker/project, dates and evidence | Dispatch record, named site acceptance and effective arrival; unresolved blockers stay visible |
| Daily work | Assigned site supervisor/PM | Exact active assignment/date/shift; submit attendance and exceptions | Validated attendance revision; no fabricated default monthly hours or new assignment |
| Period certification | Different authorized reviewer | Source attendance snapshot, signed-client evidence when contract requires it, overtime/absence exceptions | Approved immutable work snapshot and reasons for adjustments |
| Payroll handoff | Payroll operator then Finance approver | Eligible unconsumed source; explicit policy/rate version; reviewed deductions/adjustments | Compiled batch with durable provenance; approved accrual/payment and source consumption |
| Billing handoff | Commercial/Finance | Billable purpose and source; contract rates; no duplicate recovery through project IPC | Issued invoice, collection allocations and remaining balance; not merely READY |
| Project cost | System projection with Finance oversight | Source approval event and documented cost basis | Idempotent source cost, refreshed totals and budget preserved; ledger/cash remain separate measures |
| Change/exit | Coordinator, site owner and financial owners | Effective-dated release/transfer/replacement; final time; outstanding equipment/PPE where relevant | Worker capacity released; historical assignment retained; final financial items settled or explicitly transferred |

**Corrections:** before certification, edit a versioned draft. After certification, submit a correction with old/new source references and a reviewer. After payroll/invoicing consumption, the source module must coordinate an approved adjustment/reversal/credit workflow. Do not reset status, delete the source, regenerate pay or overwrite history.

## 6. Authority, tasks and professional workspace

Keep PM/Supervisor access to assigned projects. Preserve global authorized resource-pool access where existing policy permits it; extending assignment-only restrictions to Manpower Managers/Team Leads requires a business decision. Broad module permissions must not substitute for action-specific authority.

| Actor | Primary actions | Boundary |
|---|---|---|
| Assigned PM | Submit/track department requests; manage independent requests; site acceptance/time submission | No Manpower departmental approval gained through submission; no own-time approval |
| Assigned Supervisor | Daily work and site exceptions | Exact assigned project/crew/date; no wage, billing or payroll authority from attendance access |
| Manpower coordinator/manager | Worker operations, reservation, formation, dispatch and authorized demand review | Sensitive rates and approval exceptions must follow the confirmed policy; no Finance payment authority |
| HR/company employee owner | Company registry, contracts, administrative payroll adjustments | No merger of company monthly salary into Manpower time or disclosure of company dossiers |
| Payroll operator | Compile valid approved hourly sources and company salary through their separate processes | No fabricated hours, duplicate consumption or own final Finance decision |
| Finance approver | Financial decisions, source reconciliation, accrual/payment, invoice/collection and settlement | No physical-work certification merely from payment permission |
| Executive/System Admin | Authorized administration and explicitly defined exception process | Audit exception reason, scope and actor; do not silently bypass controls |

Organize the UI into six workspaces: **Overview & My Actions**, **Workers & Compliance**, **Demand & Reservations**, **Crews & Mobilization**, **Attendance & Certification**, and **Financial Handoffs & Analytics**. Existing URLs can remain aliases while navigation is consolidated.

Every record header should answer: what is requested, which project/client, current state, responsible person, next required action, due date and blocker. Put separate status chips beside demand approval, worker allocation, site readiness, timesheet review, payroll consumption and billing. Show estimated commitments, approved direct labor, policy-based payroll, invoiced value and cash in separate cards with source/basis labels.

Use an exceptions queue for expiring documents, underfilled trades, expiring reservations, blocked mobilizations, missing days, unreviewed time, rejected corrections, unconsumed approved sources and unsettled obligations. Department SLAs and escalation recipients need agreed policy; until then display actual required/due dates without inventing response guarantees.

## 7. Technical development structure

Extract domain services behind existing routes, rather than building a second Manpower module:

- `manpower-demand`: aggregate validation, relationship resolution, versions, decisions and revisions.
- `manpower-availability`: dated commitments, reservations, capacity checks and derived deployment indicators.
- `manpower-mobilization`: transition/readiness rules, site evidence and atomic roster changes.
- `manpower-attendance`: strict work-day commands, exact assignment membership, versions and consumed-period locks.
- `manpower-timesheets`: one creation/certification service for every alias, canonical work identity and correction lineage.
- `manpower-output`: eligible payroll/billing handoffs, source snapshots and transactional project projections.
- `manpower-reporting`: bounded queries, source-based aggregates, explicit planning estimates and authorization-aware summaries.

Use typed DTOs and explicit states at service boundaries. Do not simply add a blanket generic CRUD validator: the domains have different correction and financial-consumption rules. Reuse existing serializable transaction/retry helpers, project scope/lifecycle controls, monetary rounding and audit conventions.

Freeze rate/policy versions on approval and persist source identities. Add database constraints only after a read-only duplicate scan and a reviewed migration plan. The existing database contains legacy camelCase/snake_case fields; canonicalize new writes through adapters and add forward migrations as needed. Do not edit M1–M27, silently merge people, remove historical foreign keys or auto-heal financially ambiguous records. Existing approved payroll and invoice provenance must remain intact.

For scale, project/crew/worker selectors need server search and continuation with stable ordering. List rows should contain summaries/counts, not every related record. Detail tabs need independent pagination and exact aggregate totals. Measure query count, response size and latency using realistic disposable fixtures; choose production SLOs with operations owners rather than inferring them from this study.

## 8. Ordered development backlog

| Order | Deliverable | Findings | Completion criteria |
|---|---|---|---|
| 1 | Canonical work identity and timesheet source claims | MW01, MW02, MW05 | Every creation/review alias shares deduplication and reviewer rules; duplicate periods cannot create additional approved sources; native concurrent tests pass |
| 2 | Atomic allocation and reservation lifecycle | MW03, MW09 | One dated commitment rule covers direct/crew/reserved work; duplicate IDs/capacity/trade errors cause zero changes; expiry/release retains history |
| 3 | Mobilization readiness and guarded lifecycle | MW04 | Required blockers shown; completed projects/crews cannot dispatch through alternate routes; injected failure rolls back all state |
| 4 | Attendance validation and correction workflow | MW05 | Correct assignment/date/shift; finite hours; no implicit assignment; immutable consumed evidence and approved corrections |
| 5 | Source eligibility, rate snapshots and project-cost reconciliation | MW06, MW07, MW10 | Held/excluded outputs explained; budgets preserved; parent totals reconcile; rate changes cannot silently rewrite certified source values |
| 6 | Atomic demand, commercial lineage and controlled revisions | MW08, MW11 | Full command validation; correct client/contract/project/scope; no partial header/line creation; approved changes have versions and audit |
| 7 | Role-aware workspace, complete selectors and reporting | MW10, MW12 | Older records searchable; bounded detail payloads; actual blockers/owners; correct planning/actual/cash labels; EN/AR mobile/keyboard acceptance |
| 8 | Operational expansion after invariant fixes | Proposed capability | Approved SLA/escalation rules, agency/payee arrangements, exception governance and advanced capacity forecasting sized separately |

Orders 1–6 address reproduced integrity problems. Complete one verified vertical slice at a time; avoid a broad visual rewrite while financial invariants remain inconsistent.

## 9. Acceptance matrix for implementation

| Scenario | Required result |
|---|---|
| Same worker/day generated through every timesheet alias and project/native routes | One authoritative work claim; stable replay or conflict; no extra payroll or billing source |
| Requester invokes dedicated approval, generic PUT and aliases | Same decision authority, attribution and self-review policy; no bypass |
| Same worker submitted twice or booked concurrently to direct/crew/reserved work | Deduplicated or rejected; capacity/date rule enforced atomically on SQLite and native PostgreSQL |
| Worker trade/capacity, inactive identity, unreviewed domain or wrong project | Clear denial; no counters, memberships, mobilization or financial side effects |
| Completed/cancelled project or completed crew receives activation/write | No new operational work; authorized closeout/correction remains distinguishable |
| Assignment belongs to another crew, worker or date | Attendance denied; no automatic assignment fallback |
| Negative/non-finite hours, reversed dates, duplicates and partial bad batch | Client error and zero mutation; approved policy handles unusual valid shifts |
| Approval/consumption followed by attendance correction | Original evidence preserved; versioned correction with reason and reviewer; downstream financial changes explicit |
| Worker eligibility changes or rates change after work | Captured approval/rate basis preserved; revalidation/hold explicit; no silent retrospective wage/billing change |
| Timesheet approval fails during cost projection, source or audit writes | Entire transaction rolls back; retry creates one consistent result |
| Source cost versus project/stage totals | Exact agreed projection reconciles; budgets unchanged; payroll/ledger/cash not conflated |
| Internal project labor also has project IPC | Contract-approved recovery basis; no implicit duplicate customer billing |
| More than 500 workers/100 crews and large histories | Server search finds older eligible records; totals and continuation complete; payloads bounded |
| Manpower Manager opens processing workspace; Payroll/Finance follows handoff | Permitted summaries/actions shown; restricted wages remain protected; READY never presented as payment/export completion |
| Arabic/English, narrow layout, keyboard and PDF | Clear actions, blocker messages and evidence; browser and PDF checks actually executed in a supported environment |
| Upgrade/recovery | Applied migration checksums unchanged, fresh/historical/native rehearsals pass, recoverable schema/source changes and rollback proof retained |

## 10. Business decisions to confirm before new authority or accounting behavior

The confirmed HR/Manpower separation, assigned-project scope, independent-project fulfilment and company monthly salary rules remain fixed. The project study's two financial-close policies—settle first or independently approved settlement transfer—also remain available; Manpower exit must expose its remaining source obligations into that governance.

Business owners should decide the following without delaying basic invariant fixes:

- Which worker/site/trade clearances are mandatory, who can approve exceptions and how long an exception is valid.
- Whether any native time/demand approval exception exists for executives/admins; the default proposal is independent review of finance-eligible work, with explicit audited break-glass rules if authorized.
- Allowed overlapping part-day/shift allocations, reservation expiry and capacity overrun authority.
- External service versus internal project billing purpose, approved rate/contract allocation policy, overtime/holiday/night work treatment and effective dates.
- Legal employer/payee and agency arrangements, if applicable; statutory rules remain in the approved payroll-policy domain.
- Compensation-rate approval ownership for Manpower workers and how genuine retroactive rate changes produce reviewed adjustments.
- Department SLAs, escalation recipients, financial thresholds, production performance targets and document retention rules.

This study does not prescribe legal payroll formulas, assert a controller signature or certify a bank/tax integration. Those approvals and external acceptance remain separate.

## 11. Recommended first development task

Start with **MW01: one canonical timesheet/work-source service**. Reproduce the eight-hour/SAR-160 duplicate through both legacy creation paths, convert the diagnostic into a desired-behavior regression, then enforce a stable work-source claim under concurrency. Include reviewer attribution, eligibility and parent-cost projection in the same verified vertical slice where they share the approval transaction. Preserve approved historical sources and produce a read-only duplicate inventory for Finance review rather than deleting them.

After this slice passes SQLite, embedded/native PostgreSQL and browser/PDF acceptance, address allocation/reservations and mobilization before expanding the user interface. The result should be one coherent operation from demand through settled work, with HR, Projects and Finance each retaining their own authority.
