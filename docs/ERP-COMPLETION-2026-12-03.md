> Continued engineering and current recovery/load evidence: [Recovery and load verification](RECOVERY-AND-LOAD-VERIFICATION-2026-12-03.md). This document preserves its tested runtime baseline.

# ERP engineering completion — 3 December 2026

This is the current work index. The earlier end-to-end report is retained as evidence of its tested baseline. This update does not certify regulatory compliance or approve a production launch.

## Implemented controls

- **Assigned projects:** Project Managers/Supervisors require explicit memberships. ORM reads, writes, nested counts and foreign-key targets are scoped; raw SQL under those roles fails closed. Administrators grant/revoke access with a reason in Project → Access. Existing live projects are not automatically assigned by display name. An authorized Project Manager may create the first project from an unused active contract; the creator receives an explicit membership, while other restricted users remain unassigned. Contracts already linked exclusively to unassigned projects remain unavailable. This is application authorization for the current single-company application, not multi-tenant database RLS.
- **Resource lifecycle:** Project requests retain independent/project-managed or department-managed fulfilment. Named site acceptance is separate from dispatch. Short/rejected receipts become issues for the responsible department; change/cancel proposals require the responsible approver before operational activity. Finance closes requests only after source costs, receipts, usage/payment and released commitments reconcile. No-cost unused equipment returns retain their rejection/return evidence.
- **R12:** The requester directed engineering to choose the best option. Option B makes SQL and the TypeScript reconciler agree on POSTED-only balances. M24 audits the before/after balance and retains quarantined journals and all lines. The canonical 100/250 SAR conflict therefore has a 100 SAR active balance, with all 350 SAR source evidence retained. No Financial Controller identity/reference was invented; formal business acceptance is still open.
- **MFA:** TOTP, encrypted secrets, one-time recovery codes, persistent attempt budgets, atomic challenge/counter consumption and session-version revocation. Login challenge tokens cannot access the app or mint download tokens. Account → Security provides enrollment/recovery. SSO is deferred by the requester.
- **Statutory policy:** HR explicitly reviews each employee's contribution category; hire date does not infer legal cohort. HR drafts effective whole-month policies with an official source and Finance approves as a different actor. Approved policies are immutable. Employee payroll fails closed without review/approval; payslips freeze policy evidence. Monthly contribution claims cap repeated runs and retain inactive reversal evidence. Registered monthly wages charge once per employee/month. Freelancer/contractor payroll remains exempt through its existing classification. Synthetic policy approvals exist only in disposable/demo fixtures, not migrations or live personnel backfills.
- **Operations:** Correlation IDs, redacted HTTP access/error logs, production security headers/CSP, privileged/monitor-token metrics, provisional Prometheus alerts. Alerts need deployment routing and operator-approved thresholds.
- **Bounded workspaces:** Cursor paging/search in personnel and requisition queues, membership review and monthly salary employee selection; selection can reach employees beyond the first page. Supporting indexes are included. Project reports reject >1,000 projects or >10,000 billing records with an explicit filter request, never silently truncate totals. Selected-project interactive detail exports reject >5,000 detail rows. This is a bounded interactive envelope, not production load certification.
- **Verification tooling:** Migration manifest verification imports pure secret checks and does not initialize application environment or synchronize a configured development database. Its regression explicitly checks that no database file is created.
- **Dependencies:** Vitest upgraded to 4.1.12. Verify the complete dependency tree, not only production dependencies, with `npm audit`.

## Operator rollout

1. Back up the database and documents, retain the manifest and rehearse migrations in an isolated copy. Apply forward migrations M24–M26; M1–M23 remain byte-for-byte unchanged. M24 locks accounting tables with bounded lock/statement timeouts; schedule a maintenance window and review its balance audit.
2. Have an administrator grant explicit project memberships before restricted users resume work. Review legacy unbound project documents/notifications and personnel assignments; do not guess ownership or silently reclassify records.
3. Configure `MFA_ENCRYPTION_KEY` with a random 32-byte hex secret in the secret store. Retain it with encrypted recovery backups. Enroll privileged accounts, test recovery, then configure canonical `MFA_REQUIRED_ROLES`. Key rotation requires a planned re-enrollment procedure. Do not replace a lost key blindly.
4. Privileged recovery CLI: `NODE_ENV=production DATABASE_URL=… npx tsx scripts/reset-user-mfa.ts --user-id … --operator … --reason …` previews by default; add `--execute` only after independently verifying the person's identity. It audits the reset and invalidates sessions. Never paste credentials into chat or reports.
5. HR reviews nationality, legal contribution cohort/history and registered wage. Create policy drafts at `/hr/payroll-policy` using verified official rates/limits and applicability; a separate Finance user approves with an authentic reference. No production rates/approvals are inferred from synthetic tests. Payroll spans individual calendar months for statutory employees.
6. Restrict metrics scraping to `/api/operations/metrics` with an independent `METRICS_BEARER_TOKEN` (at least 32 characters), or a privileged authenticated account. Deploy `deployment/prometheus-alerts.yml`, configure notification routing and rehearse failure/recovery. HTTP metrics are per-process; aggregate across instances. Queue/business traces and production SLO/load acceptance remain future operations work.

## Disposable seed coverage

Executed `scripts/reseed-role-sandbox.ts` against a newly created temporary SQLite database: **114 models checked, 17 canonical active role accounts and demo credential hashes verified, 110 populated models, zero foreign-key violations**. `MfaCredential`, `MfaChallenge`, `ConsumedDownloadToken` and `PaymentIdempotencyRecord` are intentionally empty until the appropriate authenticated action occurs. No existing configured database was reset. Detailed counts are in [ROLE-SEED-COVERAGE.json](ROLE-SEED-COVERAGE.json).

This continuation was executed by the primary agent. Test-role accounts and automated browser journeys are not independent human or agent reviewers.

## Verification and disposition

Verified runtime: `af3c54a5e2c7eb06224bacd99726a68c79527e5a` on `codex/end-to-end-review-2026-12-03`. The final reporting/seed-catalog update changes no application runtime source.

| Check | Observed result | Evidence |
|---|---|---|
| Linux complete workflow/browser suite | Both CI jobs: 88 files, 565 tests passed; 0 failed, 0 skipped | [Full-suite job](https://github.com/Majed1984/majedgcm2/actions/runs/47090746789/job/144198705942) |
| TypeScript / production build / production dependency audit | Passed | [Verification run](https://github.com/Majed1984/majedgcm2/actions/runs/47090746789) |
| Full dependency audit, including development tools | Zero vulnerabilities in all severities | Local `npm audit --json`; matching locked dependency install in CI |
| Native PostgreSQL 16.16 concurrent actions | 5/5 tests passed | [Concurrency job](https://github.com/Majed1984/majedgcm2/actions/runs/47090746789/job/144198705966) |
| Production Docker image, fresh install, readiness/outage recovery | Passed | [Native container job](https://github.com/Majed1984/majedgcm2/actions/runs/47090746789/job/144198706101) |
| Authentic historical M7 upgrade through M26 | Both M7 and M8 starting states passed; recorded `f1967b1f…0637` checksum preserved; repeat migration deploy has no pending work | [Historical upgrade job](https://github.com/Majed1984/majedgcm2/actions/runs/47090746789/job/144198705701) |
| Native database backup/restore | Every public table matched row counts and logical-content digests | Same native container and historical jobs |
| Migration integrity | M1–M26 match the manifest; applied M1–M23 SQL unchanged | CI manifest checks |
| Disposable all-module reseed | 114 models, 17 roles, 110 populated models, zero FK violations | [Detailed seed coverage](ROLE-SEED-COVERAGE.json) |

The second [enterprise verification run](https://github.com/Majed1984/majedgcm2/actions/runs/47090746705) also passed on the same runtime commit.

The Linux browser checks include all 17 roles' sidebars, dashboards, denied routes and EN/AR layouts, plus new MFA enrollment/recovery and distinct HR/Finance policy approval. The 1,001-project synthetic fixture rejected an oversized report and executed ten filtered requests (23 ms measured p95 in one CI job); this does not establish a production SLO. Browser/PDF launch is restricted on this Mac, so Linux results provide that evidence. Embedded PostgreSQL is not counted as native verification.

**Release remains NO-GO** until these external acceptance gates are documented: Financial Controller acceptance of R12, real HR/Finance policy review, approved WPS/bank acceptance, live ZATCA target acceptance, combined database/object-storage recovery with ownership/checksum and measured RPO/RTO, production MFA rollout/recovery, and representative capacity/alert-routing acceptance. No production database was reset and no live bank/tax submission was made in this pass.
