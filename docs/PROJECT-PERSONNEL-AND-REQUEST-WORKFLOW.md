# Project personnel, time and resource workflow

> Historical implementation notes: later work added named-project membership controls and resource site-acceptance/financial-closure governance. For the current source assessment, known gaps and proposed lifecycle, read [Project module study — 3 December 2026](PROJECT-MODULE-STUDY-2026-12-03.md). Verification counts and environment limitations below describe their original checkpoint.

This development follows the user's decision: independent project requisitions are approved and fulfilled by project managers. Department-linked requests retain their departmental controls.

## Project workspace

Open a project, then use **Personnel & Timesheets** or **Resource Requisitions**. These are project workspaces; opening another module is not required to assign existing people or submit project time.

### Personnel and time

1. Search existing, active, reviewed company employees or manpower workers by name/code. Assign a person with start/end dates. This creates a project assignment, not a new HR dossier or change of personnel classification.
2. Existing departmental assignments are also resolved from their project link or manpower requirement. Conflicting project links are excluded.
3. Select assigned people, choose a work date, enter regular/overtime hours and work notes, then submit. Assignment dates, reviewed classification and active status must cover that date. Future time, negative/nonfinite hours, duplicate people and totals over 24 hours per person/day are rejected.
4. Mobilized department-linked manpower creates a submitted native Manpower timesheet using its actual deployment group membership and rates. It remains subject to the existing departmental approval, payroll and billing controls. The project displays both original submitted hours and approved department totals.
5. Company employees and independently assigned workers create project operational time only. A different authorized project manager/approver reviews it. Company employee time does not enter hourly manpower payroll or alter the approved monthly salary/HR-adjustment process.
6. Repeating the same submitted payload confirms the existing record. It does not create another day of time. Changed hours cannot overwrite reviewed/submitted records. Rejected project-only time can be corrected and resubmitted for the same person/date; its previous decision remains in the audit history. Department-linked corrections use the existing Manpower revision workflow.

Only operational identity fields are exposed to project users: code, name, trade, classification, status and assignment dates. HR salary, bank, immigration and document fields are not returned by these endpoints. Existing project-role permissions apply; this change does not implement a separate named-project membership ACL.

### Resource requisitions

| Option | Approval and fulfilment | Records created |
|---|---|---|
| Department-linked (default) | Manpower, Fleet or Procurement accepts and fulfils through its current controls | Existing native manpower demand/material request/fleet queue plus project tracking |
| Independent project-managed | Project manager approves/rejects and records partial or complete fulfilment from the project | Project requisition, quantity/reference history and audit; no automatic department record |

Independent workflow: **Submitted → Approved → Partially Fulfilled → Fulfilled**. Rejection is available before approval; an approved request can be cancelled before any fulfilment. The confirmed business choice allows the project manager to approve their independent request. This does not permit self-approval of submitted project timesheets.

Each fulfilment needs positive quantities, a supporting delivery/allocation reference and a note. Quantities cannot exceed outstanding demand. A stable idempotency key makes retries safe. The project view shows its owner, next action, quantities outstanding and history. Independent equipment requests never appear in Fleet's queue or bypass Fleet asset dispatch controls.

Independent fulfilment does not create workers, equipment assets, inventory movements, purchase orders or actual expenses. Assign existing people through Personnel & Timesheets; use normal approved project-cost controls for actual expenses. Department equipment estimates remain commitments; approved usage remains the actual-expense trigger. Resource fulfilment and financial posting are distinct recorded actions.

## Implementation and deployment

- New migration: `20261205000000_project_time_and_independent_requests` (M22). Apply before the updated server; regenerate Prisma clients from the canonical schema.
- Existing requests default to `DEPARTMENT`; their records/history are preserved. Previous 21 migration hashes are unchanged.
- New `ProjectTimeEntry` records link project, worker and assignment, with a unique project/person/work-date key, decision/audit identity and optional native timesheet link.
- Project endpoints: `/:projectId/personnel`, `/personnel/candidates`, `/timesheets`, `/timesheets/:id/review`; requisition review/fulfilment endpoints remain project scoped.
- Writes use transactions, worker/request locking and server-owned identities. Native Manpower approval rejects a second timesheet covering project-recorded time from another source.

## Verification and limits

API tests cover mixed personnel, limited HR exposure, salary isolation, scoped assignments/dates, invalid hours, duplicate/replay safety, different approver, rejected time resubmission, native Manpower approval with adjusted hours, duplicate payroll-source rejection, all three independent request types, departmental queue isolation, partial fulfilment, over-fulfilment rejection and absence of automatic financial records.

A synthetic local Chrome preview confirmed rendering of the personnel roster, employee/worker distinctions, time controls and both fulfilment choices. Changing the fulfilment selector updated the form. Browser activation of existing navigation and submit controls did not produce a confirmed transition, so completed browser submission/approval is not claimed. The API tests are the completed workflow evidence; real-user browser acceptance remains required.

The extended project regression suite reached the existing IPC PDF export and failed because its Puppeteer browser could not launch. A selective rerun also exposed the old suite's dependence on the skipped IPC fixture, so that selective run is not used as passing evidence. Native PostgreSQL deployment/concurrency, PDF export, full Arabic/mobile acceptance and production business-owner sign-off remain open.

### Final checks

- Focused regression: **8 files / 74 tests passed**, zero failures or skips (`project-workspace-final.log`).
- TypeScript: `npm run lint` exited 0.
- Production build: `npm run build` exited 0; existing chunk-size warnings remain.
- All 22 migration checksums matched; previous 21 entries were unchanged. Additive SQL exercised on a temporary SQLite table preserved the old request and defaulted it to DEPARTMENT. Native PostgreSQL execution is not claimed.
- Extended run: 76 tests passed and one existing IPC PDF test failed due to browser launch. It remains an explicit verification gap.
