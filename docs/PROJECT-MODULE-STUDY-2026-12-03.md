# Project module: evidence, workflow concept and development plan

> Implementation follow-up: see [4 December 2026 project workflow development](PROJECT-WORKFLOW-IMPLEMENTATION-2026-12-04.md). This study retains its original source revision and diagnostic findings.

Study date: **3 December 2026, Asia/Riyadh**. Source: local `main` at `11e990ebce2fa84d83d3dd0cf6a2d8062456d775`. This document separates observed behavior, defects, proposed design and business decisions. It does not claim that proposed controls are implemented.

## 1. Executive assessment

Projects should be the operational workspace connecting Commercial, site execution, Manpower, Fleet, Procurement and Finance. Users should initiate requests and submit project time inside the project; departments should retain authority over their own approvals and financial source records.

That foundation exists. Assigned-project access, departmental and independent requisitions, classified personnel, native manpower time, equipment commitments and approved-usage costs, named site acceptance and resource financial closure are already implemented. The main weakness is **inconsistent rules across parallel project, milestone and stage endpoints**. A successful standard journey does not establish that alternative APIs enforce the same financial and lifecycle controls.

Seven diagnostic scenarios reproduced gaps. The most urgent affect budget integrity, actual-cost consistency and billing. Unrestricted enterprise project operations should wait for the high-priority controls below. This is a project-module assessment, not a fresh certification of the whole ERP or its external acceptance gates.

No application runtime was changed in this study. No production or existing development database was reset. Diagnostic users and records lived in disposable databases. No new independent review agents were executed.

### Maturity assessment

Engineering judgment on a 1–5 scale: 1 = largely absent, 2 = partial with material gaps, 3 = usable with controls still needed, 4 = substantially implemented and regression-covered, 5 = operationally accepted at enterprise scale. These are planning scores, not measured compliance percentages.

| Dimension | Score | Reason |
|---|---:|---|
| Assigned-project access | 4 | Membership scoping and explicit grants exist; targeted security suite passed. Not multi-tenant database RLS. |
| Resource handoffs | 4 | Three departmental routes, independent fulfilment, site acceptance/issues and Finance closure exist. |
| Personnel and time | 3 | HR/manpower separation and review routing exist; long-history navigation and project assignment offboarding need work. |
| Budget, costs and claims | 2 | Parallel APIs can replace budgets, edit derived actuals and bypass IPC calculations. |
| Lifecycle and closeout | 2 | Status transitions exist; project-wide prerequisites and evidence-based closeout are incomplete. |
| Workspace clarity and scale | 2 | Useful grouped tabs, but first-100 portfolio filtering, broad detail payloads and misleading completion indicators remain. |
| Verification depth | 3 | Existing regression and Linux CI are strong; new probes expose missing invariant coverage. |

## 2. What was inspected and checked

Reviewed the Project/Scope/Milestone/Stage/Cost/Amendment/Requisition/Time/Membership schema; project, personnel, requisition, membership, milestone, stage and invoice-request APIs; project access, resource governance and progress services; portfolio, project form/detail, personnel, requisition, approval, billing, cost, document and timeline screens; relevant regression tests and older workflow documents.

Evidence:

- [Machine-readable observations](PROJECT-MODULE-STUDY-2026-12-03.json).
- [Diagnostic source, archived as non-executable text](project-study-evidence/diagnostic-probe.ts.txt). The assertions demonstrate **current undesirable behavior**, not desired acceptance criteria. It is intentionally outside test discovery.
- [Focused run output](project-study-evidence/focused-tests.txt), [six-probe repeat](project-study-evidence/diagnostic-tests.txt) and [schema-field probe](project-study-evidence/schema-field-test.txt).
- Seven existing focused suites: **33 of 34 tests passed**; one IPC PDF test failed when the local browser process could not launch. Its preceding API assertions ran, but the complete test did not pass. This environment failure does not by itself establish a PDF product defect.
- Seven distinct diagnostic scenarios reproduced their recorded observations. Six were run together and repeated for structured evidence; the seventh was then run using a name filter. Filtered tests are not counted as newly executed tests.
- GitHub [Enterprise Verification run 47186764991](https://github.com/Majed1984/majedgcm2/actions/runs/47186764991), exact reviewed main SHA, was independently checked through the GitHub API: **completed / success**. This is separate from the local focused result; no fresh local browser end-to-end pass is claimed.

## 3. Prioritized findings

Severity: **High** = material financial integrity or operational governance gap; **Medium** = inaccurate state, inaccessible records or workflow reliability problem. No critical exploit or production data loss was demonstrated in this study.

### P01 — High: completing a project does not enforce project closeout

**Observed:** an ACTIVE project with a PENDING billing request accepted `PUT /projects/:id {status:"COMPLETED"}` (200). Creating a new BOQ scope on that completed project then succeeded (201).

**Evidence:** [project update](../server/routes/projects.ts), lines 539–606; [status graph](../server/utils.ts), lines 950–959; scope writes at 614–684. The update checks status adjacency, not resource, time, billing or handover prerequisites. Personnel and requisition endpoints separately block completed-project writes, making the resulting lifecycle inconsistent.

**Develop:** a single project transition service with a blocker checklist. Separate physical completion, commercial/financial closeout and archive. Apply state guards to all operational write paths, including shared milestone/stage APIs. Allow controlled settlement/corrections during closeout; do not require every receivable to be paid before physical completion. Define the stricter financial-close policy explicitly.

**Acceptance:** a pending obligation produces a typed blocker and no state change; identical retries are safe; unauthorized reopening fails; completed-project writes follow a documented correction policy; audit and state change commit together.

### P02 — High: stage estimate entry can replace the existing budget

**Observed:** a project budget of **50,000 SAR** and stage material budget of **20,000 SAR** became **100 SAR** after adding one 100 SAR estimated stage line item. The fixture proves replacement of existing budget fields; the current model does not provide a separate approved-baseline version to certify those fixture values.

**Evidence:** [stage cost recomputation](../server/routes/stages.ts), lines 194–295, especially 228–235 and 272–277; line-item creation at 388–430. This conflicts with budget-preserving logic in [project cost rollups](../server/routes/projects.ts), lines 123–130. An existing budget is not necessarily a sum of today's editable operational estimates.

**Develop:** separate original approved baseline, approved revisions, current forecast, open commitments and actual costs. Operational item entry must not mutate a baseline. Stage and project allocations should reconcile through a versioned baseline or approved transfer/variation, not whichever route ran last.

**Acceptance:** adding, deleting or repricing operational estimates cannot change approved project/stage budgets; an approved revision changes the baseline exactly once and records before/after amounts and authority.

### P03 — High: actual cost can be changed outside its authoritative ledger

**Observed:** `PUT /stages/:id {actMaterials:999}` succeeded. Stage actual cost became **999 SAR**, while project actual cost remained **0**, with **zero ProjectCost rows**.

**Evidence:** [stage update](../server/routes/stages.ts), lines 31–87; [milestone update](../server/routes/milestones.ts), lines 15–70, also accepts a direct actualCost field. The diagnostic used an authenticated Admin; it proves an authorized-write consistency gap, not unauthenticated access.

**Develop:** make actual totals read-only projections of approved source costs. Route manual adjustments through explicit cost records; source corrections require reversal/adjustment with provenance. One transaction must contain the cost change, stage/milestone/project rollups and audit. Do not silently rewrite general-ledger journals to repair a project reporting discrepancy.

**Acceptance:** direct derived-total edits are rejected on every alias; source approval creates one cost; retry creates no duplicate; failed rollup rolls back the source event; a reconciliation query proves child totals equal parent projections.

### P04 — High: nested stage route accepts approved progress above 100%

**Observed:** `PUT /stages/:id {approvedProgress:150}` returned **400**. The same value through `/projects/:id/milestones/:msId/stages/:stgId` returned **200** and persisted **150**.

**Evidence:** direct validation in [stages.ts](../server/routes/stages.ts), lines 65–69; nested field parsing in [projects.ts](../server/routes/projects.ts), lines 916–940. Nested milestone approved-progress parsing has a similar static validation concern, requiring its own acceptance test.

**Develop:** one strict payload schema and progress service shared by all aliases. Enforce finite values, 0–100 bounds, scope ownership and allowed status values. Define whether approved progress may exceed submitted progress and who may approve it; independent requisition authority must not silently grant progress-certification authority.

**Acceptance:** identical invalid payloads fail consistently on direct/nested routes; rejected writes leave all projections unchanged; concurrent approvals cannot overwrite a newer report without detection.

### P05 — Medium: physical progress depends on the endpoint used

**Observed:** for the same stage at **60%** with zero stage weight, the direct stage route rolled project progress to **60%**; the nested route changed it to **0%**.

**Evidence:** average fallback in [stages.ts](../server/routes/stages.ts), lines 131–168, versus unconditional weighted sums in [projects.ts](../server/routes/projects.ts), lines 957–977. Nested updates also do not recompute milestone approved progress in the same way as the direct route.

**Develop:** use one deterministic rollup algorithm. During drafting, show unallocated weights explicitly; at baseline approval require a defined weighting policy. Never conceal incomplete allocation by silently switching between weighted and unweighted mathematics. Snapshot approved work separately from reported work.

**Acceptance:** route parity, partial/zero/100% weight cases, milestone edits and stage edits give the same defined result; server, dashboard and PDF show the same physical and certified progress.

### P06 — High: generic billing bypasses IPC financial invariants

**Observed:** on a project with a **1,000 SAR** contract ceiling, generic billing accepted a request with **10,000 SAR cumulative work**, **300 SAR amount**, and **1 SAR net payable**. The fields contradict each other. Creation returned **201**.

**Evidence:** [generic billing](../server/routes/projects.ts), lines 1064–1145, accepts caller-supplied financial fields; the dedicated IPC route at 1315–1417 computes deductions and checks the ceiling. Approval at 1210 onward derives invoice-ready value from `amount`; it does not repair inconsistent IPC fields. Creation was reproduced; downstream overpayment was **not** executed or claimed.

**Develop:** explicit claim kinds, with server-calculated values for each. Reject IPC-only fields on non-IPC requests. Use one claim service for generic and dedicated endpoints; revalidate on approval against the correct baseline and existing claims. Store requester/approver IDs directly instead of relying only on audit-text identity matching.

**Additional static risk:** the dedicated IPC route reads earlier claims and creates the next claim without a project lock/transaction covering both operations. Concurrent overlapping claims and rejection of an earlier pending claim need a native PostgreSQL race/sequence test. A concurrency failure was not reproduced here.

**Acceptance:** contradictory fields and ceiling bypass fail; two simultaneous cumulative claims cannot bill the same increment; pending, certified, rejected and superseded valuations have explicit sequence rules; advance recovery is capped by the remaining advance; Finance-approved VAT/retention treatment is tested without inventing a tax policy.

### P07 — Medium: project update advertises fields absent from the schema

**Observed:** updating `notes` or `actualEndDate` returned **500**.

**Evidence:** [project update allowlist](../server/routes/projects.ts), lines 564–571, includes both fields; [Project schema](../prisma/schema.prisma), lines 160–180, contains neither. This was verified through HTTP, not inferred from types alone.

**Develop:** decide whether actual completion date and handover notes are project fields or closeout-event data. Add an additive migration if required, otherwise reject unsupported fields with a clear 400 response. Align API contract, generated client, UI and validation.

### P08 — Medium, code-confirmed: portfolio navigation stops at the first 100 projects

**Evidence:** [portfolio UI](../src/components/projects/ProjectsDashboard.tsx), lines 59–75, requests `/api/projects?pageSize=100` once, discards `total`, then filters and slices locally at 93–142 and 478–483. The [server list](../server/routes/projects.ts), lines 149–190, caps page size at 100. Both `/projects` and `/projects/list` use this component.

**Consequence:** projects outside that first response cannot appear through its search/status/page controls, while global KPIs can count them. This is code-path evidence; a 101-project browser reproduction was not executed in this study.

**Develop:** server-side page/search/status filters with stable sorting and total metadata. Preserve ACTIVE/IN_PROGRESS and planning-status group semantics in the server filter. Add a >100-project browser test finding an older assigned project, and an inaccessible project's negative search test.

### P09 — Medium, design/communication gap: navigation is presented as lifecycle completion

**Evidence:** [project stepper](../src/components/ProjectDetail.tsx), lines 147–211, marks sections completed using tab location or existence of any row. The “Audit & PAC/FAC Closeout” pane renders [TimelineTab](../src/components/projects/tabs/TimelineTab.tsx), an audit/history view, with no acceptance-certificate workflow in that component.

**Develop:** separate navigation from an evidence-driven readiness checklist. A document row does not establish approved handover; a billing row does not establish certified work. Show “not started / action needed / awaiting reviewer / blocked / complete” from server-owned gate results.

### P10 — Medium, scale and interpretation gaps requiring follow-up

- Project detail loads full costs, WBS, billing, documents and multiple resource relations in one request: [projects.ts](../server/routes/projects.ts), lines 368–421. Split tab queries and paginate histories; local time history currently returns at most 200 entries without a continuation contract ([project-personnel.ts](../server/routes/project-personnel.ts), line 79). Measure representative large projects before choosing limits.
- Analytics uses a linear elapsed-date planned value and falls back from zero approved progress to physical progress ([projects.ts](../server/routes/projects.ts), lines 1815–1828). Label this an indicative forecast, not certified earned value or recognized revenue. Define the baseline curve and distinguish “zero certified” from “not configured.”
- Many project tab labels and messages are literal English strings. Existing EN/AR shell tests do not establish translation completeness, mobile usability or accessible keyboard operation inside every project form.
- The project personnel API exposes create/list/time/review but no project-owned end/transfer action. Design an audited end/transfer flow for direct project assignments while leaving native mobilization authority with Manpower. Verify shared assignment APIs before treating this as an app-wide missing capability.

## 4. Organize the project lifecycle

Recommended concept: **Project = execution container; Commercial = contract authority; departments = resource authority; Finance = recognition, settlement and financial closure.** A project is not a second HR registry, equipment registry or purchasing ledger.

The following is the target, not the current state graph. Preserve legacy status aliases through an explicit migration/compatibility mapping.

```mermaid
flowchart LR
  A[Draft charter] --> B[Plan and baseline]
  B --> C[Authorized activation]
  C --> D[Execute and control]
  D --> E[Physical completion and handover]
  E --> F[Commercial and financial closeout]
  F --> G[Archive]
  D --> H[On hold with reason]
  H --> D
  A --> X[Cancelled with obligations resolved]
  B --> X
```

| Gate | Required inputs / evidence | Accountable owner | Output |
|---|---|---|---|
| Charter | Client/site, contract or authorized internal-project basis, discipline/type, responsible PM user, planned dates and access roster | PM / sponsor | Draft project with clear authority |
| Baseline | BOQ/scope version, WBS and weights, approved cost baseline, schedule, resource forecast, deliverables and billing method | PM proposes; Commercial/Finance/authorized approver review their domains | Immutable baseline version |
| Activate | Baseline approved, responsible users assigned, required authorizations and mobilization prerequisites satisfied | Authorized project approver | Execution enabled, dated authorization |
| Control | Daily work, requests, receipts, time, approved usage, progress reports, variations, risk/issues and cost reconciliation | PM with responsible departments | Traceable operational and financial events |
| Physical completion | Work accepted, punch-list disposition, handover documents, site acceptance and demobilization plan | PM + nominated client/technical authority | Dated physical-completion/handover record |
| Financial close | Open claims/variations, supplier obligations, retention/advance, costs and commitments reconciled or explicitly transferred to an approved settlement/defects register | Finance + Commercial | Financial-close decision and reconciliation |
| Archive | Mandatory records complete, access/retention policy applied, unresolved long-term obligations handed over | Sponsor/records owner | Read-only dossier with controlled corrections |

Do not set “COMPLETED” merely because physical progress is 100%. Do not block necessary payroll, supplier settlement or return processing simply because site execution finished. Cancellation must resolve incurred obligations; reopening must be authorized, reasoned and audited.

## 5. End-to-end workflows and module ownership

### A. Commercial award → project planning

Enquiry type/discipline → quotation → authorized contract → project charter → scope/BOQ allocation → milestone/stage WBS → schedule and budget baseline → activation. Contract scope routes identify the responsible delivery modules. A contract can span projects, so project value allocations must not each imply ownership of the entire contract value. Define allocation and amendment reconciliation before automating cross-project totals.

Use user IDs for PM responsibility and membership; the current display-text `projectManager` field is not access authority. A newly created project and any copied milestones/baseline should be one transaction or a resumable, idempotent setup action. Dates require calendar validity and start/end ordering.

### B. Resource requisition → fulfilment → site acceptance → closure

```mermaid
flowchart TD
  P[Project request with WBS and required date] --> M{Fulfilment mode}
  M -->|Department linked| K{Resource kind}
  K --> W[Manpower review and mobilization]
  K --> E[Fleet review rate and dispatch]
  K --> S[Procurement review PO and receipt]
  M -->|Independent project managed| I[PM review and recorded fulfilment]
  W --> A[Named site acceptance or issue]
  E --> A
  S --> A
  I --> A
  A -->|Issue| R[Responsible owner corrects or returns]
  R --> A
  A --> C[Time usage cost and settlement reconciliation]
  C --> F[Finance request closure]
```

**Current implementation already supports most of this flow.** Preserve per-line quantities and units, idempotency, partial fulfilment, issue resolution and separate financial closure. Supply completed, site accepted and financially closed are different facts.

Department owners work in their module queue; PMs track the same source records within the project without receiving that department's permissions. Independent requests remain PM-managed as already authorized by the user. Independent fulfilment records do not automatically create payroll, invoices or ledger entries; Finance reconciles explicit same-project cost evidence or a justified no-cost outcome.

Manpower receives trades/quantity/dates/site; Fleet receives equipment specification, period and charging basis; Procurement receives material specification, units and destination. Scope/quantity/price changes after activity require a controlled replacement/change process. Current AMEND_TIMING support is not a complete commercial amendment engine. SLAs and escalation recipients remain a policy decision; a required-date warning is not an agreed SLA.

### C. Assigned personnel → project timesheet → correct approval domain

1. Select a reviewed, active existing person; never create or reclassify an HR record as a side effect of assignment.
2. Record project assignment and date range; validate the work date and cumulative daily hours across project entries.
3. **Department-linked manpower:** project submission creates native manpower time after valid mobilization; Manpower reviews it; existing native payroll/billing follows.
4. **Company employee or project-only manpower:** operational project time goes to a different authorized project reviewer. It does not itself compile hourly company payroll or post a cost.
5. HR runs company monthly salary with approved HR adjustments. If salary costs are allocated to projects later, design an explicit Finance/HR allocation policy with period, basis and total-allocation checks; do not infer it from an attendance entry.
6. Provide rejected-time correction, missing-time list, approval history, end/transfer assignment and paginated history. Preserve original submissions and decisions.

### D. Dispatch and usage → project financial visibility

Keep distinct measures:

| Measure | Meaning | Authoritative event |
|---|---|---|
| Approved budget | Authorized spending baseline and revisions | Approved baseline/revision |
| Current forecast | Expected total cost at completion | Controlled forecast update |
| Open commitment | Remaining expected exposure, not expenditure | Accepted dispatch/PO/approved obligation and release rules |
| Project actual cost | Approved operational cost with source lineage | Approved equipment usage, matched material bill, payroll allocation or authorized adjustment |
| General-ledger balance | Posted accounting entries only | Finance posting/reversal policy |
| Cash paid | Settled payments | Finance payment transaction |

Fleet dispatch shows a commitment using the accepted rate. Approved usage creates actual expense exactly once. Return/reconciliation releases the remaining commitment without deleting incurred costs. Procurement approval estimates cost; receipt and matched bills follow their own recognition policy. Avoid counting both a commitment and the actual expense as the same financial measure. A manual cost must not duplicate a source cost. Do not call invoice amount, revenue, cash collected and margin interchangeable figures.

### E. Reported progress → certification → claim → invoice → collection

Reported quantities and physical progress → reviewer-certified progress snapshot → server-calculated claim → different Finance approver → invoice-ready source → Finance invoice → applicable tax processing → payment allocation → retention/advance tracking and reconciliation. Existing billing/amendment self-approval controls should remain. Progress certification needs explicit authority and self-review rules before implementation.

Do not let changing live progress retroactively alter an approved claim. Distinguish pending application from certified value. Generic billing, milestone billing and IPC billing must obey the same source/baseline and duplicate-billing rules while keeping different calculation methods explicit. Contract-specific billing/tax treatment needs Finance approval; this study does not prescribe statutory treatment.

### F. Variation → revised authority → controlled execution

Request with reason, scope, cost/schedule impact and evidence → Commercial/technical review → different authorized approver → update contract allocation and project baseline atomically → preserve original version → notify resource owners → execute approved delta. Current amendments atomically claim their own approval and increment project value, but contract synchronization uses a caught error at projects.ts:1712; review failure semantics and multi-project allocations before extending it. Do not silently swallow a required contract update. Negative variations must not leave invalid contract ceilings or already-certified amounts without an explicit credit/reconciliation path.

## 6. Authority and work queues

| Actor | Workspace responsibility | Boundary to preserve |
|---|---|---|
| Assigned PM | Charter/planning, request submission, independent request review/fulfilment, site coordination, project time submission/review by a different reviewer | No target-department approval merely by submitting; no self timesheet approval |
| Assigned Supervisor | Site visibility and permitted time submission | Assigned projects only; no budget or commercial approval |
| Team Lead | Existing permitted execution/edit/time functions | Present policy is not automatically the same as assigned PM/Supervisor; confirm whether membership restrictions should expand |
| Manpower Manager | Native mobilization and worker time | No HR company salary workflow merger |
| Fleet Manager | Equipment availability, accepted rate, dispatch/usage/return | Actual expense follows approved usage |
| Procurement Manager | Sourcing, PO, receipt and vendor-bill handoff | Project request does not confer purchasing approval |
| HR / Payroll | Company personnel and approved monthly payroll | Operational project time is not salary compilation |
| Finance | Claims approval, accounting/settlement, cost reconciliation and resource financial closure | Requester cannot approve own billing; use posted-only ledger balances |
| Admin / System Admin / MD | Explicit membership grants and existing elevated approvals | Elevated role must not bypass transaction integrity or source lineage |
| Reports / Viewer | Authorized read-only views | Same server filtering/masking; hide unavailable actions |

Add **My Actions** inside the project and in each responsible module. Each task should state request code, project, current owner, required date, blocker, next action and linked evidence. Keep notification scope aligned with membership. A departmental decision updates the project view; users should not re-enter it or sign in as another role.

## 7. Workspace organization and professional presentation

Retain stable deep links and reduce conceptual mixing. Recommended project workspace:

1. **Overview & My Actions:** project identity/type/discipline, PM, site, lifecycle, health with reasons, blockers and upcoming gates.
2. **Plan & Baselines:** scope/BOQ, WBS, dates, schedule dependencies, budget versions and approved changes.
3. **Resources:** one tabbed request register for manpower/equipment/materials, linked vs independent mode, line-level progress, site receipt and issues.
4. **People & Time:** separate company/manpower identity badges, roster, date-grid entry, missing time and review queues.
5. **Progress & Quality:** daily reports, reported/certified progress, inspections, issues and evidence. New quality/risk capabilities require additive design rather than misleading placeholder labels.
6. **Cost & Forecast:** baseline, revisions, commitments, actuals, forecast, variance and drill-down to sources; label indicative EVM clearly.
7. **Claims & Changes:** claim sequence, certification, invoice/payment visibility, variations, retention and advance balances with appropriate masking.
8. **Documents & Closeout:** document revisions, approval/expiry status, handover checklist, acceptance references, financial-close reconciliation and read-only dossier.

Keep audit history available from every record and as a dedicated view. Present navigation as navigation; lifecycle gates come from real evidence. Use consistent empty/loading/error states, inline validation, accessible labels, keyboard focus, visible server permissions, responsive tables and complete English/Arabic content. LocalStorage role values may guide display only; server authorization remains authoritative. Validate real mobile layouts and keyboard journeys before declaring this work complete.

## 8. Technical organization

Introduce domain services incrementally behind existing endpoint aliases:

- `ProjectLifecycleService`: activate/hold/complete/cancel/reopen checks and blocker results.
- `ProjectBaselineService`: versions, approvals, allocations and authorized revisions.
- `ProjectProgressService`: strict validation, reported/certified snapshots and deterministic rollups.
- `ProjectCostService`: source events, adjustments, rollups and reconciliation.
- `ProjectClaimService`: claim kind, sequence, deductions, ceilings, approval and invoice-ready source.
- Existing resource-governance and project-access services remain shared boundaries; do not reimplement them in screen handlers.

Use typed schemas/DTOs, explicit authenticated actor IDs, idempotency keys, optimistic versions or row locks, serializable transactions where required, and consistent domain errors. Keep audit writes in the same transaction as the business action. Apply additive migrations; do not edit M1–M26 historical SQL. Stage rollout with provider parity and legacy-data reconciliation. No silent reclassification or destructive cleanup.

Candidate additive entities, subject to detailed schema review: ProjectBaseline/Line, ProjectProgressReport/Approval, ProjectLifecycleEvent, ProjectCloseoutChecklist/Item, typed ProjectChangeImpact, ClaimSequence/Revision and Responsibility assignments. Normalize JSON resource history only when reporting, referential integrity or concurrent updates justify the migration; existing audited history must remain accessible.

## 9. Ordered implementation backlog

Deliver one verified vertical slice at a time. Do not start a broad visual rewrite before the financial invariants are protected.

| Order | Deliverable | Findings | Owner | Exit criteria |
|---:|---|---|---|---|
| 1 | Shared stage/milestone validation, read-only actuals and budget preservation | P02–P05 | Backend + Finance | Negative parity tests pass; unchanged baseline; rollups reconcile on both DB providers; failure injection rolls back |
| 2 | Single authoritative claim engine and sequence/concurrency controls | P06 | Backend + Commercial/Finance | No contradictory amounts, over-ceiling or duplicated increments; native race tests; source-based invoice/PDF parity |
| 3 | Lifecycle blocker API, closeout model and controlled corrections | P01, P07, P09 | Backend + PM/Finance | Prerequisites shown in UI; transitions atomic; settlement remains possible; schema/API alignment; audited reopening |
| 4 | Portfolio server pagination and bounded tab data | P08, P10 | Frontend + Backend | Search/status/page finds >100th project; roles remain scoped; history has continuation; measured payload/query budgets |
| 5 | Baseline versions, cost forecast and variation allocations | P02, P10 | Commercial + Finance + Backend | Original baseline preserved; delta approval; contract/project allocations reconcile; forecast clearly separated |
| 6 | Project roster end/transfer and time review ergonomics | P10 | Operations + HR/Manpower + Frontend | Valid date coverage; historical time retained; no salary side effects; complete history and review routing |
| 7 | My Actions, evidence-driven gates and bilingual/mobile/accessibility polish | P09, P10 | Product + Frontend + QA | Each role sees permitted actions/owners; keyboard and EN/AR mobile journeys pass; no false completed states |
| 8 | Risk/quality, dependency schedule and handover improvements | Proposed capability | PM/product + Engineering | Business-approved fields/statuses, linked evidence, reporting and closeout integration |

Orders 1–3 are the first integrity release milestone. Orders 4–7 establish an organized enterprise operational workspace. Order 8 is expansion after the core rules are stable. No effort estimates or delivery dates are asserted without sizing.

## 10. Acceptance matrix for development

| Scenario | Required result |
|---|---|
| Assigned PM creates project and hands off each resource kind | One project request and correct departmental source; no additional module permission needed to submit |
| PM independent request | PM approval/fulfilment allowed per confirmed policy; site acceptance and Finance closure still explicit |
| Unassigned PM/Supervisor opens direct URL or changes foreign child ID | Denied/not found with no leaked records or side effects |
| Company engineer and hourly worker submit time from project | Correct operational/native routing; no company hourly-payroll compilation |
| Self-approval / competing review / replay | Correct domain separation; one decision; stable retry or conflict; no duplicate expense |
| Concurrent equipment dispatch/usage | Quantity and accepted rate respected; commitment separate; one actual source |
| Material request through PO/receipt/bill | Partial supply tracked; matched cost once; no approval estimate counted as actual |
| All direct and nested stage/milestone APIs | Same validation, scope, state, rollup and permission rules |
| Baseline vs operational estimates and adjustments | Baseline unchanged until approved revision; actual totals source-derived |
| Cumulative claims, rejection, correction, advance, retention and variations | No overlapping increment; coherent sequence; Finance-approved calculations and immutable approved snapshot |
| Completion with unresolved work/finance evidence | Correct gate blockers, controlled exceptions and settlement route |
| Large portfolio/project history | Server pagination and search; accurate totals; bounded queries and payloads |
| EN/AR, keyboard, small screen, PDFs | Clear actions/errors, usable layout and matching approved data; no unsupported success claims |
| Migration/recovery | Fresh and authentic historical upgrade, SQLite/native PG parity, immutable checksums, backup/restore evidence |

## 11. Decisions that need business ownership

Continue implementing invariant fixes without waiting for these optional expansions. Before enabling new authority or accounting policies, obtain a concrete decision for:

- Physical-completion vs financial-close definitions, acceptance authority, controlled reopening and long-term retention/defects obligations.
- Progress certification authority and self-review rules, separate from independent-resource management.
- Project budget tolerances, transfers, variation approval limits and multi-project contract allocations.
- Company-salary cost allocation basis, if required; monthly HR payroll remains unchanged.
- Whether Team Lead and other operational roles should also be restricted to named projects.
- Department response SLAs, escalation recipients and notification thresholds.
- Claim certification sequence, retention/advance recovery and tax treatment approved by Finance.

No approval, controller signature, production acceptance or external certification is inferred from this study. Existing external bank/ZATCA/production recovery and accounting-policy acceptance gates remain separate.

## 12. Recommended next action

Implement backlog **Order 1** first: a shared project cost/progress service behind existing stage/milestone routes, with strict validation, protected baselines and source-derived actuals. Convert the diagnostic observations into **desired-behavior negative regression tests**, then verify both database providers before moving to the claim engine. This directly addresses proven gaps while preserving the user's existing departmental, HR and project permissions model.
