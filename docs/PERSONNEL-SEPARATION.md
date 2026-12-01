# Company HR and manpower personnel separation

Company administrative employees and engineers are registered at `/hr/employees`. Freelance/hourly operational workers are registered at `/manpower/workers/new`. New manpower registrations default to FREELANCER; their statutory employment type remains a separate explicit field.

## Existing records: HR review required

Migration M18 adds nullable `Worker.personnelDomain` and an index. It does not infer a department from employment type, hourly pay, salary, or existing deployment records. M1–M17 remain unchanged.

All existing records start in `/hr/personnel-review`. HR selects COMPANY_EMPLOYEE or MANPOWER_WORKER and supplies a review reason. Classification is audited and cannot be changed through profile editing or repeated classification. Active manpower deployments block company classification. Active company contracts, pending leave/adjustments, outstanding loans, or portal links block manpower classification. Resolve conflicting obligations before classification; retain historical records.

Unclassified records cannot be selected for new manpower operations or company HR actions. Statutory totals disclose unclassified records, and company statutory CSV export stays blocked until review is complete. Domain classification does not change historical salary, employment type, payroll, or journals.

## Separate records and files

HR has company employee registration, editing, archiving, contracts, leave, employee accounts and dossier uploads. Manpower worker lists, matching, reservation, direct worker profiles, certifications and new operational selections require MANPOWER_WORKER. Company employee dossiers cannot be opened by a manpower specialist, including direct document IDs/downloads. Document ownership cannot be changed by relabeling metadata.

HR dossier files use Document.entityType HREmployee and the employee's ID; legacy Worker attachments are checked against their owner's actual domain. Unclassified legacy attachments are HR-review-only and cannot accept new uploads. Archived company dossiers are read-only for uploads. Historical operational links retain limited worker identity without exposing company employee profile details.

Separate registries and access checks share the stable Worker identity table so payroll/ledger foreign keys and historical references remain intact. This is logical separation within the ERP database, not separate physical databases or duplicated people. Finance retains its authorized historical payroll records.

## Removing an employee

Archive an employee from the company registry. Archiving retains employment, financial and payroll history, disables payroll/billing eligibility, and disables/unlinks a linked low-privilege portal account. Existing sessions are revoked. Linked privileged accounts must be unlinked through Administration first. Active manpower assignments/deployments must be released before archival. No hard delete is performed.

## Company monthly salary workflow

Company administrative employees and engineers use `/payroll/company-monthly`: select month/employees, review a salary preview, confirm HR adjustments and loan installments, then create a draft for a different authorized approver. Post the approved company accrual before recording payment. M19 preserves company employee/month claims separately from manpower timesheets. Duplicate month claims and stale previews are rejected. Rejection before accrual releases the month and restores the exact reserved loan installments while retaining history.

HR no longer has manpower operational permissions. Approved hourly-work source metadata is available to payroll through `/api/payroll/sources`. Normal paid leave continues monthly salary; unpaid leave deductions are allocated to the correct salary month. Explicit legacy LEAVE_SALARY adjustments require accounting review in a monthly run; they are not silently added to full salary. HR reviews proration rather than relying on invented attendance hours.

See [the complete workflow review](WORKFLOW-REVIEW-AND-IMPROVEMENTS.md) for module owners, handoffs, gates and remaining release requirements.

## Deployment and verification

Generate database clients after installing dependencies. Apply the new PostgreSQL forward migration through the existing deployment process; do not alter applied migrations. For SQLite preview, synchronize a disposable development database using the current schema. Back up production before deployment.

Required checks: TypeScript, build, personnel migration, HR isolation, manpower isolation, document isolation, HR deep links, migration checksum manifest, fresh/upgrade PostgreSQL rehearsal and the complete regression suite. Embedded PostgreSQL results do not substitute for native PostgreSQL/Docker production verification. Browser checks require a working Chromium process. Financial Controller accounting-policy approval remains an external release gate.
