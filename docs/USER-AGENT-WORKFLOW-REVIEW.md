# User-agent workflow review and development

Baseline: `7a25048c2972c4d1ce6655080e2eeffedc5e5702`. Three actual subagents were assigned commercial, operations and HR/security user perspectives. The parent coordinated their feedback, reviewed changes and executed consolidated tests against disposable fixtures. These are virtual reviewer perspectives, not interviews with real users or proof of full production acceptance.

## Feedback and changes

| ID | Priority | User feedback / reproduction | Development outcome |
|---|---|---|---|
| U01 | P1 | Open an enquiry with custom scope and save a title-only edit: fabricated defaults replaced its saved technical requirements. | Raw editable scope preserves arbitrary legacy text, Arabic and spacing. Removed fabricated workforce/equipment defaults. Notes, scope and deadlines support explicit clearing; unchanged deadline timestamps survive edits. |
| U02 | P1 | Create a proposal from an older RFQ absent from the first page, or edit an enquiry with an older client: selected record is missing. | Selected records are retrieved by ID, checked for matching identity and added to available options. Denied/missing records fail visibly. Both forms block stale or unsuccessful initialization and duplicate saves. |
| U03 | P2 | Move between enquiry pages: pending/sourcing counts change with page size; ready-to-submit records appear as won. | Server summary counts all matching records before pagination. Only Closed Won counts as won. Active-filter scope is explicit. |
| U04 | P2 | One failed enquiry-list request leaves the error visible after success; slower requests can overwrite later filters. | Clear errors on load/success, cancel and ignore obsolete responses, add Retry, and hide numeric summaries while loading/unavailable. |
| U05 | P1 | Cancel a material requisition while another project cost happens to mention the requisition code. | Delete only the exact SMR provenance within its own project; manual and unrelated-project costs are preserved. |
| U06 | P1 | PO creation fails after inserting the order, or user retries issuance. | Numbering, order, lines, request status and audit are transactional. Repeated same-supplier issuance returns the original order; different-supplier retry fails. Numbering avoids historical collisions and rolls back on injected failure. |
| U07 | P1 | Duplicate or overlapping leave requests can consume leave balance or create deductions twice. | Employee-scoped transactional conflict checks at submission and approval; calendar-day normalization; rejected requests can be replaced and adjacent days remain valid. Existing conflicting requests cannot be approved. |

## Open feedback

- **P1 verification blocker, payslip PDF:** The extended Wave 4 lifecycle reached its PDF request, but the local Puppeteer browser could not launch and the route returned HTTP 500. That run failed (1 failed, 25 passed across three files); this is not a passing PDF check or proof of a document-template defect. Configure a supported browser runtime and rerun this gate.
- **P1, operations:** Material-request approval stores a commitment in `Stage.actMaterials`, even where project-origin `ProjectCost.actualCost` remains zero. Budget checks also use this field to reserve funds. A complete fix must separate outstanding commitments from actuals and update approval, budget checks, cancellation and bill reconciliation together. Removing the increment alone would permit overcommitment. This remains open.
- **P1, HR/payroll:** HR can create `LEAVE_SALARY`, but company monthly payroll intentionally rejects this unsupported type. There is no controlled pending-adjustment void/review workflow. Keep the financial guard; add an audited resolution path rather than silently paying it.
- **P2, HR/finance:** Employment-contract compensation and employee-profile payroll compensation are separate sources. A new contract does not automatically update monthly salary. Define effective-date/source policy and expose mismatches for review before automating any synchronization.
- **P2, commercial:** Non-preselected older clients/enquiries still need searchable or load-more selection. Direct preselection recovery is fixed; a complete directory picker is follow-up work.

## Scope and limits

Reviewed and tested paths include commercial enquiry classification and monitoring, commercial data loaders, project requests, procurement safety, company monthly payroll, personnel isolation, document access, reports and security boundaries. No claim is made that every module, browser role journey, external payment/statutory integration or production-scale workload was exercised in this pass.

Existing release gates remain open: native PostgreSQL historical/concurrency rehearsal, accounting owner decisions, live storage recovery and external/business-owner acceptance. No production records were modified. This report accompanies the workflow safeguards committed after the baseline above.

## Reviewer execution record

- Commercial agent performed source review, implemented the commercial fixes, ran 8 helper regression tests and TypeScript successfully.
- Operations agent performed source review and implemented contained service fixes/tests. Its local test launch was socket-blocked; the parent executed those tests successfully, including a final rerun after numbering changes.
- HR/security agent performed source review only; its test launch was socket-blocked. The parent implemented the overlap protection and exercised HR/payroll isolation suites. No independent HR test success is claimed for that child agent.

## Test evidence

Final consolidated focused run: **15 files, 113 tests passed**, zero failures/skips (`user-agents-final.log`). This includes the new procurement and leave-overlap regressions and the commercial data-preservation tests.

TypeScript (`npm run lint`) and production build (`npm run build`) both exited 0. Existing Vite bundle-size warnings remain. No migration or schema changes were made.

The separately attempted extended HR/Wave 4 run failed at the browser-backed PDF export as described above; the passing focused set does not cover that failure. Logs reside in the sibling work directory; they use disposable fixtures. No production or external statutory service was exercised.
