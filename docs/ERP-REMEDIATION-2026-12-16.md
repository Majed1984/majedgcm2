# Receipt, disbursement and attendance rollout

1. Back up the target and rehearse migration 42 on a restored copy. Deploy the additive schema before the API. Regenerate the Prisma client from the deployed schema. Existing payroll rows deliberately retain a null bank link. Never infer a historical bank from the default cash account.
2. Coordinate receipt clients with the API rollout. Generate a unique Idempotency-Key for each intentional collection. Reuse it with the original invoice, amount, method, reference, bank and date on retry. Keep omitted dates omitted. On conflict reconcile payment history before a new collection. Older stored fingerprints can conflict after upgrade. Do not retry those with fresh keys without checking the ledger. A browser session preserves its pending key through reloads, but separate tabs or devices can start separate collections.
3. Check each selected bank has an active SAR asset ledger. Reconcile the statement against the correct bank, especially where several banks share a ledger. The default cash path does not identify a specific bank.
4. Have an authorized operator run the following against a read-only PostgreSQL copy with the connection configured outside the command. Keep the output access-restricted.

    psql -X -v ON_ERROR_STOP=1 -f scripts/review-finance-attendance.sql

Finance should compare similar receipts to remittances, verify unlinked channels (including legitimate cash), and match bank-side journal amounts to statements. These are review candidates. Obtain approval for any reversing or correcting entries. HR should compare placement exceptions to signed rosters and approved periods. Correct existing released attendance only with approval permission and a documented correctionReason on the attendance endpoint. Closed payroll and approved timesheets remain protected. Do not reopen released crews.

5. If rollback is needed, pause writes, keep migration 42 and its bank evidence, and reconcile any in-flight requests before restoring service. Keep the old receipt writer disabled until its retry behavior is safe.

Production clearance still requires the Controller's R12 decision, verified fiscal cutover, WPS and ZATCA acceptance, scheduler evidence and a restored object-store backup. Test fixtures cannot supply those approvals.
