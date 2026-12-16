# Project management workflow review · 16 December 2026

## Operating the portfolio

Project managers and supervisors see their assigned projects. The portfolio totals always describe the full accessible portfolio. Search, phase, deadline and sorting controls refine the register and schedule. Select a deadline total to start a new portfolio-wide search. Returning through All Projects restores the previous view and filters.

The schedule uses a common time scale across the visible page. The vertical line marks today in Saudi Arabia. A dark segment represents physical completion, not earned revenue. Missing dates remain blank. Past target means the target date has passed on an open project. Due within 14 days includes today and the fourteenth day. Undated work has no target finish. Completed, closed, archived and cancelled records are excluded from these deadline queues.

The export contains the current page. It respects financial visibility. Individual project schedules and dependencies remain in Plan & WBS.

## From initiation to settlement

| Step | Owner and action | Control |
| --- | --- | --- |
| Initiate | An authorized creator records the contract or direct work, manager, site and dates. | A selected scoped manager receives membership when an administrator creates the project. A display name grants no access. Later grants and removals use Project access. |
| Plan | The manager defines the work breakdown, bill of quantities, dependencies and schedule. | Submit a baseline from Actions & Governance. A different authorized reviewer approves before activation. |
| Deliver | Site staff record assigned personnel time, daily reports, inspections and issues. | Company time and hourly manpower retain their separate processing rules. |
| Request | The manager requests equipment, manpower or materials from Resource Requisitions. | Department-linked requests route to the responsible module. Independent requests stay with the project manager. Equipment dispatch is a commitment until usage is approved. |
| Monitor | Review target dates, progress, cost and open issues. | Preview sizes do not define resource totals. Financial values are restricted by role. |
| Certify | Review reported stage progress, variations and claims. | Pending counts include unapproved stage progress even away from the billing workspace. |
| Close | Resolve physical blockers and obtain handover approval. Finance then reviews residual balances. | Keep financial close open or use an approved transfer to the settlement register. Archive only after approved financial closure. |

## Findings and changes

- The previous demo placed every project in active execution. The full development seed now includes planning, holds, handover, near-term targets, overdue work, missing dates and assigned follow-ups.
- The register previously loaded milestone and stage details for every list row. The portfolio projection now selects only register fields. Other API callers retain their existing response format.
- The previous project setup silently ignored a failed membership write. Project creation, administrator assignment and audit logging now share a transaction. Regression coverage forces an assignment failure and verifies rollback.
- The previous overview showed a specific city and site for unspecified locations and used preview lengths as totals. The revised overview displays missing data explicitly and uses filtered database counts.
- The project workspace groups planning, site delivery, commercial work and governance. The detailed lifecycle view is on the overview, leaving other workspaces directly accessible.

## Local verification

The development reseed contains 69 projects, 196 milestones, 391 stages and 17 roles. A separate browser copy was used to create a test draft. The database integrity check passed with no foreign-key violations. The mobile Arabic portfolio was inspected at 390 pixels.

The focused run passed 75 of 78 cases. The three failures occurred at PDF generation for the payment certificate, variation order and handover certificates. The local Mac sandbox prevented Chromium from launching. These checks remain open. No production database or remote branch was changed.
