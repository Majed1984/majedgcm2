# End-to-end ERP workflow review and development

## Scope and disposition

Reviewed the checked-out application source, route permissions, lifecycle handlers, relationships, and existing regression suites. Implemented the fixes below. This is an engineering review with executable checks, not certification that every deployment or integration works. Browser/PDF execution and native PostgreSQL production verification remain release gates. The accounting discrepancy policy remains subject to the Financial Controller's existing decision.

The accepted business decision is: company administrative employees and engineers use a reviewed monthly salary run with HR adjustments. Freelance/hourly manpower workers use approved operational timesheets. Historical personnel still require explicit HR classification; no inference from salary, hourly rates or employment type was added.

## Prioritized findings and implemented changes

| Priority | Finding and evidence | Result |
|---|---|---|
| P1 | `server/routes/payroll.ts` compiled only GroupTimesheet sources; company salaries consequently depended on manpower operations. | Added `/payroll/company-monthly`, dedicated company salary endpoints, and M19 CompanyPayrollSource provenance. No synthetic hours or manpower assignments are generated. |
| P1 | A new monthly entry path could pay the same employee twice, reuse changed salary inputs, or bypass the reviewer. | Employee/month unique claims, signed fresh previews, serializable transactions, HR review acknowledgement/note, separate-user approval, and mandatory company accrual before payment. Rejection releases the month but retains the snapshot and prevents reopening the old run. |
| P1 | Generic rejected-batch loan restoration searches loans by recency, without the exact original loan allocation. | New company salary snapshots record each loan installment. Company rejection restores those exact loans; it does not restore another loan's historical recovery. Existing hourly rollback behavior was not rewritten in this change. |
| P1 | HR still held manpower operational permissions despite the separate registries (`src/lib/erp-engines.ts`). | Removed HR's manpower view/create/edit/approve permissions. HR retains payroll preparation; authorized manpower managers review hours, and Finance reviews/approves payroll. |
| P1 | Unpaid leave adjustments used the approval timestamp, so future leave could affect the wrong month's salary (`server/routes/hr-portal.ts`). | Allocate deductions to actual leave dates, splitting at calendar-month boundaries. Manual adjustments expose an effective-date field. Due pending adjustments only are included in company runs. |
| P2 | Payroll used `/api/manpower/timesheets`; Finance had an empty source queue because it lacked manpower permission (`src/lib/dashboardLoaders.ts`). | Added `/api/payroll/sources` with payroll clearance. It returns only approved, unconsumed source metadata, without worker dossiers or rates. |
| P2 | Dashboard manpower worker counts included company employees and unclassified records (`server/routes/dashboard.ts`). HR's action list omitted onboarding and classification. | Domain-scoped manpower counts; HR employee/review KPIs and direct registration, review and salary actions. HR classification tasks and separate Finance salary approvals now enter the action queue. Corrected timesheet-approval and employee-adjustment destinations. |
| P2 | Manpower dashboard failures could leave a permanent loading screen or successful-looking empty action queues (`src/components/manpower/Dashboard.tsx`). | Required responses fail visibly, clear stale main stats, and provide retry. Cancelled requests do not update an unmounted component. |

Normal annual paid leave already continued monthly salary without creating an extra adjustment by default; that behavior is preserved. The legacy explicit leave-salary advance/encashment flag creates LEAVE_SALARY and is ambiguous for a full-month salary. New company runs block that legacy adjustment for policy review instead of silently paying it twice. Explicit LEAVE_ENCASHMENT adjustments remain reviewable additions.

## Operational workflow concept

Each lifecycle needs an owner, input record, approval gate, output record and reversal path. An upstream approval is not a payment, and a ready record is not an issued invoice or a paid salary.

| Module | Day-to-day workflow | Owner and handoff | Completion / exception gate |
|---|---|---|---|
| Clients / vendors | Register statutory and contact details → validate → reuse the master record in transactions | Sales / procurement; Finance validates billing details | Avoid duplicate masters; required details must exist before financial issuance. |
| Enquiries / RFQs | Enquiry → review → assignment → sourcing → proposal preparation | Salesperson / sales manager | Reject or return incomplete enquiries with a reason; preserve the source reference. |
| Proposals | Scope and costing → internal approval → final submission → revisions → award/loss | Sales with authorized approver | Approval evidence and version history before conversion; no invented award state. |
| Contracts / routing | Awarded scope → contract → approval/activation → scoped routing to projects, manpower, fleet or supply | Sales / management, then operational module owner | Active contract and matching scope before downstream execution; preserve contract/client identity. |
| Projects | Approved project baseline → work stages → site resources/material requests → progress/IPC → billing → closeout | Project manager; Finance controls issuance/payment | Progress and approved cost/billing sources support claims; variations and reversals retain evidence. |
| Manpower | Register classified worker → requirement → match/reserve → deployment/mobilization/compliance → attendance → timesheet review → payroll-ready / invoice-ready | Manpower manager and supervisor; Finance/payroll consumes approved sources | Company employees and unclassified records cannot enter new operations. Output generation is not approval. Reject/review hours before consumption. |
| Company HR | Register employee/engineer → contract and dossier → portal identity → leave/adjustments/loans → monthly salary preparation → offboarding | HR; Finance approves payroll | Explicit classification for legacy records; personal ownership for self-service; archive preserves history and revokes linked portal access. |
| Company monthly salary | Select month/employees → preview contractual base/allowances and due adjustments → HR note/confirmation → DRAFT → different approver → APPROVED → accrual → payment → payslip/WPS | HR prepares; Finance or another authorized approver approves | One active employee/month claim; stale inputs require a fresh preview. Reject before accrual to release exact deductions; posted accruals require accounting reversal first. |
| Hourly workforce payroll | Approved unconsumed timesheets → explicit source selection → compilation → approval → existing accrual/payment flow → payslip/WPS | Manpower owns hours; HR/payroll prepares the batch; Finance approves | Source provenance and valid approved hours; company monthly claims prevent overlapping hourly consumption. |
| Fleet | Asset register → availability/compliance → assignment/dispatch → usage → review → costs/billing → maintenance/release | Fleet manager / supervisor | Approved usage supports costs and invoices; maintenance/unavailable assets require resolution. |
| Procurement | Approved material request → supplier/PO → receipt/warehouse → vendor bill → three-way match → approval → payment | Procurement / storekeeper; Finance approves financial posting | Quantity/price/receipt evidence; source-linked cost posting and reversal rather than deletion. |
| Stock / warehouses | Receipt → available/reserved stock → issue/transfer → count → reconcile | Storekeeper / inventory owner | Non-negative availability, movement provenance, authorized count reconciliation. |
| Sales orders / deliveries | Quotation or order → confirmation/reservation → delivery note → dispatch → invoice | Sales / warehouse / Finance | Delivery and source quantities reconcile; cancellation releases reservations and duplicate issuance is blocked. |
| POS | Open cashier session → sale/payment → stock movement and invoice → refund where authorized → session close/reconciliation | Authorized cashier / Finance | Session ownership, refund authority, inventory and ledger consistency; external reporting success is separate from local issuance. |
| Finance / invoices | Approved operational source → invoice request/ready → issuance → collection → statements / aging / GL | Finance / collector | Correct client/source/amount, one-time consumption, transactional posting, authorized reversal and masking. |
| Treasury / fiscal | Bank ledger → statement matching → reconciliation; receivables/payables/cheques → settlement; period review → close | Finance / authorized approver | Reconciled and closed states require controlled reversal; cash movements and GL must agree. |
| Documents / reports | Attach to owner/source → controlled viewing/download → expiry/retention; generate reports from authorized data | Record owner / document control; module permissions still apply | Personnel domain, salary/finance clearance and identity ownership are checked at the server, including direct IDs. |
| Administration / audit | Provision role → authenticate → perform authorized actions → retain audit → disable/revoke when access ends | System administrator | Canonical live roles, limited bootstrap, no self-service role escalation; security events retained. |

## Company salary review rules and limitations

- Payroll uses the recorded monthly basic salary and allowances, not hourly multiplication. Regular/overtime hours are zero for this salary basis, not fabricated attendance.
- The preview itemizes due bonuses, deductions, encashment, loan installments and the existing statutory-engine provisions. Monetary fields sent by the client do not override payroll calculation.
- HR must explicitly review joiners, absences and any needed proration; the app does not invent a new proration rule. Add an effective-dated HR adjustment and refresh the preview where needed.
- Pending leave overlapping the salary month blocks compilation. Active or already processed historical manpower timesheets overlapping the employee/month require reconciliation before monthly salary compilation.
- The existing statutory calculation engine is reused. Its hard-coded eligibility/rates require Financial Controller validation for the actual workforce and effective dates; this work does not certify statutory compliance.
- Archived/inactive/terminated records do not enter a new ordinary salary run. Final settlement after termination needs a separately approved settlement policy and workflow; do not treat ordinary monthly salary as final settlement.
- Loan balances and adjustments are reserved at compilation and restored on rejection. Rejection after posted accrual remains blocked by the existing accounting reversal gate.

## Remaining release blockers and next development priorities

1. Complete the full role/sidebar/dashboard journeys and PDF exports on a host that can launch the automated Chromium suite. A desktop Chrome fallback visibly verified HR sign-in, the HR sidebar without manpower, the personal dashboard, eligible company selection and salary preview. That is partial browser evidence; draft submission and all-role browser regression remain unverified.
2. Run the native PostgreSQL/Docker production gate and authentic historical upgrade rehearsal. Embedded PostgreSQL is useful evidence, not a substitute for the deployment gate.
3. Obtain the Financial Controller's outstanding historical reconciliation decision and review statutory configuration, legacy LEAVE_SALARY adjustments and final-settlement rules.
4. Add effective-dated statutory settings and a controlled final-settlement flow once the approved policies are supplied; do not silently replace financial formulas.
5. Profile dashboards and list pagination with production-sized data. No production load/latency claim is made from unit/integration suites.
6. Verify external bank/WPS acceptance and ZATCA integration in the authorized environment. Local generation/queue success does not prove external acceptance.

## Verification evidence

Executable evidence is captured in the companion verification report and logs. Key suites: company-monthly-payroll, company-monthly-postgres, hr-module-isolation, personnel domain/file/manpower isolation, payroll compilation/payment atomicity, manpower output security, procurement/ZATCA, inventory, POS, projects/fleet, RBAC and PostgreSQL reconciliation. M19 is a forward addition; M1–M18 are unchanged. No production database was modified, and this development pass has not been pushed.


## Project-originated department requests

Project managers can now raise and track manpower, heavy equipment and site material requests from the project's Resource Requisitions workspace. Fleet accepts and dispatches equipment with a project rate and estimated commitment; approved usage posts actual cost. Procurement can review unknown material prices before approval and PO creation. See [the project requisition workflow](PROJECT-RESOURCE-REQUISITIONS.md) for controls and verification scope.
