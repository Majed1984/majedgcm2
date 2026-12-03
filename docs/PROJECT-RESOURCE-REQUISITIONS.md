# Project resource requisitions

> Historical implementation notes: later work added named-project membership controls and resource site-acceptance/financial-closure governance. For the current source assessment, known gaps and proposed lifecycle, read [Project module study — 3 December 2026](PROJECT-MODULE-STUDY-2026-12-03.md). Verification counts and environment limitations below describe their original checkpoint.

## Business workflow

A project manager submits and tracks resource requests inside the project. They do not need to open, sign into, or obtain approval rights in the receiving module. The responsible department reviews and fulfils the request using its own permissions.

Open **Projects → project → Resource Requisitions**. The Charter & Resources buttons now point to this project workspace rather than to a new form in another department. Project/client/contract identity is derived by the server; stage selection must belong to this project.

| Project application | Receiving queue | Department action | Project tracking |
|---|---|---|---|
| Manpower requisition | Native Manpower requirements, PENDING_APPROVAL | Manpower reviews/approves, matches workers, deploys, and approves work using its existing operational flow | Native demand code/status and original request specification |
| Heavy equipment requisition | Fleet → Project Requisitions | Different authorized Fleet approver accepts/rejects; Fleet dispatches available units at an accepted daily project rate | Review note, partial/full dispatch, equipment identity/status, project rate, commitment and approved actual expense |
| Site material requisition | Procurement → Site Material Requisitions | Procurement reviews unit estimates, approves the budget, creates PO; receiving and matched vendor-bill approval continue in the native workflow | Native SMR status, Procurement estimate and linked PO receipt/status |

Requests and department decisions create internal notifications. Fleet's personal dashboard includes a project-request KPI and shortcut. The project request list remains usable without departmental access.

```mermaid
flowchart LR
  P[Project: resource application] --> M[Manpower queue]
  P --> F[Fleet request queue]
  P --> S[Procurement SMR queue]
  F --> A[Accept or reject with note]
  A --> D[Dispatch available equipment and accepted rate]
  D --> C[Estimated project commitment only]
  D --> U[Record and approve usage]
  U --> E[Actual project expense]
  S --> Q[Review quotes and approve budget]
  Q --> PO[Purchase order and goods receipt]
  PO --> B[Matched bill approval and actual material cost]
```

## Equipment costs: accepted policy

The accepted policy is **actual expense after approved usage/timesheets, with an estimated commitment at dispatch**.

For example, one unit at SAR 800/day requested for three inclusive calendar days records SAR 2,400 as an estimate and SAR 0 as actual expense at dispatch. An approved eight-hour usage record charges SAR 800 using the existing eight-hour daily-to-hourly conversion. The estimate is not added to actual expense.

- Fleet sets the accepted project rate, independently of the project manager's request.
- An available asset is claimed transactionally. Maintenance/unavailable/already-assigned units cannot be dispatched.
- Multiple units/lines support partial fulfilment. A fulfilled line cannot be over-dispatched, and repeated identical dispatch does not create duplicate assignments or commitments.
- Usage retains its assignment reference and therefore the rate and project context. For requisition dispatches, usage cannot be charged to a different project or override the accepted rate.
- Usage must start as DRAFT/SUBMITTED and pass approval. Approval, actual ProjectCost, billing-ready record, audit and project/stage/milestone actual-cost totals participate in one transaction. Failed cost posting rolls approval back.
- Repeating approval does not duplicate cost. Approved hours/cost cannot be silently rewritten. Accepted requisition rate/project identity cannot be reassigned through the generic assignment edit API.
- Calendar-day charging was not enabled. Return uses the existing Fleet assignment return workflow; changes to accepted scope/rates require an authorized amendment/new request rather than overwriting history.

## Material prices and expenses

A project manager can request material quantities/specifications without knowing supplier prices. Procurement has a **Review unit estimates** action before approval. It changes only the original line estimates and records a review reference; it does not change the requested quantities or specifications. Price edits and approval serialize on the request header. Approved/processed line estimates are immutable through this action.

For newly project-originated SMRs, approval records an estimated commitment with zero actual ProjectCost. Matched vendor-bill approval records the actual material expense and updates project/stage/milestone actual totals. This avoids counting the new request estimate and its eventual supplier bill twice. Historical SMRs keep their previous accounting behaviour; no historical financial rows were rewritten. Existing stage material commitment/budget validation remains in place.

## Controls and implementation

- New forward migration M20 adds ProjectRequisition, ProjectEquipmentDispatch and the usage-to-assignment reference. Applied migrations M1–M19 are unchanged.
- Project requests require projects.edit; tracking requires projects.view. Neither action requires target-module create/approve permission.
- Native manpower and material requests are created atomically with the project tracking envelope and notification. Manpower requires a linked active contract; closed projects cannot submit new requests.
- The submission key is scoped to project and authenticated requester. Identical retries return the original request; altered payload reuse is rejected.
- Client-supplied project/client/contract/status/rates cannot route a request to another project or bypass departmental review.
- Fleet queue/review/dispatch require Fleet authority. A request preparer cannot accept their own equipment request even if they also hold administrator authority.
- Project managers may see the accepted rate/cost for their project purpose without receiving access to the fleet's general rate catalog or payroll information. Other financial masking remains enforced.
- System-posted costs remain protected from manual project-cost deletion.

Main routes: `/api/projects/:projectId/requisitions`; `/api/fleet/requisitions`; Fleet review/dispatch subroutes; `/api/procurement/requisitions/:id/estimates`. Native departmental routes continue to process manpower and material fulfilment.

## Verification and remaining gates

The companion verification report contains commands/results and evidence links. New HTTP tests exercise three-way routing, permissions, project/contract binding, stage ownership, retries, price review/freeze, material PO/receipt/bill expense, rejection, partial dispatch, competing allocations, accepted-rate usage, duplicate approval and rollback on cost-posting failure. A separate embedded PostgreSQL TCP test rehearses all 20 migrations, routing, concurrent dispatch and actual cost posting.

The desktop-browser connection expired before this task's visual walkthrough could complete. The existing automated Chromium/PDF launch limitation remains. Native PostgreSQL/Docker production verification, full browser/PDF checks and existing accounting release decisions remain required; embedded PostgreSQL and a successful build are not production sign-off. No production database was changed. The initial implementation was pushed in commit efd730c; subsequent workflow visibility improvements require their own commit.

## Operational workflow review and improvements

Project managers need one place to answer **what is missing, who acts next, and what is late**. The project tracker now derives a separate fulfilment phase from live department records while retaining the native approval status. Filters expose outstanding, overdue and resource-specific requests.

| Resource | What counts as fulfilment | Next responsible action | Financial boundary |
|---|---|---|---|
| Manpower | Workers mobilized against each requested trade; reservation/assignment alone is insufficient | Manpower approves demand, then mobilizes outstanding workers | Worker timesheet approval and the established manpower costing flow; company HR monthly payroll stays separate |
| Equipment | Units dispatched against each request line | Fleet reviews, dispatches outstanding units, then processes approved usage and returns | Dispatch commitment is an estimate; approved usage is actual expense |
| Materials | Accepted quantities recorded on purchase order lines linked to each native requisition item | Procurement reviews prices, issues PO and records accepted receipt; Finance matches bills | PO creation is not delivery; receipt is not automatically a posted expense |

The tracker displays quantities per line rather than adding incompatible trades, equipment types or material units. A request is overdue when the required calendar date has passed and at least one line remains outstanding; rejected/cancelled/closed requests are excluded. This is a date warning, not an agreed departmental SLA. Fulfilled means resource supply completed, not financial closure or project manager receipt sign-off. Equipment returns do not erase the dispatch history or approved costs.

### Further development decisions

These are review recommendations, not implemented controls:

1. **Project receipt/acceptance:** add named site receiver and evidence for equipment arrival and worker mobilization, including rejected/short delivery. Keep dispatch and site acceptance distinct.
2. **Controlled amendments and cancellation:** use department-reviewed change requests; preserve original quantities, accepted rates, commitments and posted expenses. Never silently cancel dispatched assets or received materials.
3. **Budget exceptions:** compare the proposed commitment with the remaining stage budget and route exceptions to an authorized approver before dispatch/PO commitment. Define the budget owner and tolerance first.
4. **Return and financial close:** reconcile outstanding usage, returns, unbilled receipts and commitment release before closing a request. Retain approved actuals and audit history.
5. **Escalation:** agree department response/fulfilment SLAs and escalation recipients before implementing scheduled reminders. Current overdue indicators do not send escalation messages.

No migration or financial-posting behavior changes are required for the implemented visibility improvements.

### Workflow visibility verification (2026-12-01)

TypeScript check and production build passed. The focused SQLite HTTP, embedded PostgreSQL TCP and progress calculation suites passed 13/13 tests across three files. Coverage includes partial equipment supply, native manpower line ordering, accepted material receipts, cancelled purchase orders, decimal quantities, terminal requests and due-date boundaries. The HTTP material lifecycle verifies the derived fulfilled phase after receipt. No browser walkthrough was completed in this pass; native production PostgreSQL and the previously documented release gates remain outstanding.

## Project-managed option and personnel workspace

The project page now supports an independent project-manager approval/fulfilment path alongside the department-linked default. See [the workflow guide](PROJECT-PERSONNEL-AND-REQUEST-WORKFLOW.md), including project timesheets and the M22 deployment requirement.
