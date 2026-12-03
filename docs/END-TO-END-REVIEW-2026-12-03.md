> This report preserves the earlier tested baseline. Continued engineering and current rollout requirements are tracked in [ERP completion record](ERP-COMPLETION-2026-12-03.md).

# End-to-end ERP review — 3 December 2026

## Scope and release decision

Reviewed both `main` at `6d9734dc3ddd1fef4761a1b6846c5f83466434d8` and `fix/full-audit-remediation` at `3f4b7d552a3242781da9a68d91326327eb1a6421`. Corrective runtime changes are on `codex/end-to-end-review-2026-12-03`, runtime commit `0cb777cbe1f109a3c8f081b9fe213c33eaa25ac5`. Main was not merged or deployed during this review.

**Production release remains NO-GO.** Automated verification cannot supply the outstanding accounting-policy decision, statutory/bank acceptance, live document recovery evidence or business-owner acceptance. This review used actual source inspection, HTTP/API tests, browser tests and CI. No independent agents were launched in this pass. Role testing uses automated fixture accounts.

## Main: defects reproduced and corrected

| Priority | Finding and reproduction | Correction and acceptance evidence |
|---|---|---|
| P1 | An authenticated Viewer could approve an unsupported legacy approval slot if a Pending record existed. Negative probe returned HTTP 200 instead of 403. | Require proposal approval permission and allow only canonical Admin/Team Lead slots; reject legacy slot sets. `server/proposal-approval-review.test.ts`. |
| P1 | Approval ignored the version loaded by the reviewer. After commercial terms changed, a stale decision returned 200 instead of 409. Distinct-actor checks also occurred outside the transaction. | Approval UI sends its loaded version. Parent-row compare/update, slot decision, actor separation and audit run in one serializable transaction. Concurrent conflicts require a fresh review. Native and embedded PostgreSQL races cover distinct approvers and a single administrator attempting both slots. |
| P1 | A Salesperson received another salesperson's `totalSalesNet` and `totalCommission` through `/api/sales/commissions` despite financial masking. The HTTP regression failed before the fix. Derived financial/statutory fields also escaped the masking inventory. | Extend masking to report aggregates and statutory payroll bases; verify restricted responses and unchanged Finance Manager visibility in `server/report-aggregate-clearance.test.ts`. |
| P1 | WPS export returned 200 when the computed payment differed from stored `Payslip.netSalary` or approved `PayrollBatch.totalAmount`. Employee names could introduce extra pipe-delimited fields or lines. | Reject non-finite/negative or inconsistent payroll amounts with 422; reconcile each row and the entire batch before exporting/auditing. Sanitize record delimiters in employee names. Tests also prove rejected attempts do not create successful EXPORT audit entries. |
| P2 | Approval screen claimed one sign-off moved a proposal to APPROVED and enabled transmission, although readiness requires two distinct approvers. Stale-review recovery lacked an explicit action. | Explain two-approver readiness, use READY_FOR_SUBMISSION consistently and offer “Refresh for review”. Production-bundle browser regression exercises stale rejection and fresh review. |

The authorization, stale-decision, masking and WPS probes were run before implementation and failed. They were then rerun against the changes; this was not a change to expected results to accommodate a defect.

## Remediation branch: comparison and findings

The branch is **25 main commits behind and one commit ahead** of the common ancestor `7a1d5cab2a54d5f822770f299e093de20af0a629`. Its patch touches 133 files. A read-only three-way merge analysis found **26 conflicting files**, including the checksum manifest, server entrypoint, HR, payroll UI, project/fleet/finance/document routes, dashboard, permissions and navigation.

| Inventory | Main baseline | Remediation standalone snapshot |
|---|---:|---:|
| Migrations | 23 | 17 |
| Prisma models | 109 | 105 |
| Existing test files | 76 | 43 |
| Company monthly payroll source model | Present | Absent |
| Explicit personnel-domain classification | Present | Absent |
| Unified project requisition model | Present | Absent |
| Durable document storage service | Present | Absent |
| Disposable regression runner | Present | Absent |

These absences describe the older standalone snapshot. They do **not** imply that a correct three-way merge would delete every newer feature. The conflicts and overlapping workflow changes require deliberate integration.

Confirmed branch findings:

- **P1:** The same unauthorized legacy-slot and stale-approval probes fail against the branch's original approval runtime in Linux comparison CI; they also failed against the main baseline before correction.
- **P1:** The WPS amount-integrity probe also returns 200 instead of 422 against the original branch runtime. Its export-time deduction clamping should not be used to conceal inconsistent stored payroll records.
- **P1:** Locked production dependency audit reports four high-severity package entries (`ws`, `puppeteer-core`, `puppeteer`, `@google/genai`) arising from one underlying advisory: [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), unbounded automatic pong responses in affected `ws` versions. This is not four independent vulnerabilities. Refresh the dependency graph and audit the resulting lockfile; main's audited dependency graph reports zero findings.
- **P2:** The original native-harness test for missing Docker fails in Linux: subprocess status is null rather than the expected exit 1. Local execution additionally showed non-JSON Prisma output reaching a JSON parser. Do not call the native production gate verified because embedded PostgreSQL migrations pass.
- **P1 deployment blocker:** An actual Linux production Docker build fails in `prepare-prod-schema.ts` with `EXDEV: cross-device link not permitted` when the PostgreSQL-client generator renames the existing generated directory. The rehearsal supplied authentic M7 SQL with the required SHA-256; missing historical input was not the reason for failure. The build stops before native runtime/upgrade verification can complete. Main already contains the generation/container corrections and passes those native jobs.
- **P1 integration hold:** Do not replace main with this snapshot or accept all conflict hunks from one side. Preserve current HR/manpower separation, company monthly payroll, project requisitions, document storage, test isolation and migration history.

Some changes are useful candidates for selective integration, including broader response masking, CSV/output sanitization and pagination. The masking inventory informed the focused main fix. ZATCA encoding/cryptographic changes require comparison with the applicable official specifications and approved acceptance environment before adoption; build and simulated tests alone do not establish regulatory acceptance.

## End-to-end verification

Final verification passed for runtime commit `0cb777cbe1f109a3c8f081b9fe213c33eaa25ac5`. The subsequent report/checklist commit changes documentation only; these results identify the tested code explicitly.

| Main-derived check | Final result |
|---|---|
| Node.js 22 TypeScript and production build | PASS |
| Immutable migration manifest | PASS; 23 migrations, no migration SQL changed by this review |
| Production dependency audit (`npm audit --omit=dev`) | PASS; zero findings |
| Complete Linux regression/browser/PDF suite | PASS; 79 files, 541 tests, zero failures; confirmed independently by both workflow jobs |
| New approval browser regression | PASS; stale decision rejected, explicit refresh/review, one authorized slot approved |
| 17-role sidebar/dashboard/direct-route and EN/AR matrix | PASS within full suite |
| Native PostgreSQL concurrency | PASS; four tests covering salary, material approvals and proposal approval races |
| Production Docker image/native fresh installation and recovery | PASS |
| Authentic historical M7 upgrade paths and idempotent redeployment | PASS; authentic checksum preserved |
| Native database backup/restore | PASS; all public tables compared by row counts and logical content digests |

The all-dependency audit additionally reports two **moderate development-tool package entries**, `vitest` and `@vitest/mocker`, involving [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) and [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8). These are separate from the zero-finding production-only audit. The audit reports no automatic fix; track a compatible patched release and rerun verification after upgrading. This review did not demonstrate exploitation of the test tooling.

Check links retain the executable evidence and logs:

- Main-derived runtime: [enterprise CI](https://github.com/Majed1984/majedgcm2/actions/runs/47048464268), [native PostgreSQL/container CI](https://github.com/Majed1984/majedgcm2/actions/runs/47048464333).
- Original remediation runtime with verification overlay: [Linux comparison](https://github.com/Majed1984/majedgcm2/actions/runs/47045929835).
- Original remediation production harness with authentic historical SQL supplied as a fixture: [native rehearsal](https://github.com/Majed1984/majedgcm2/actions/runs/47047192236).

The comparison overlay adds a disposable test runner, environment-based fixture datasource, isolated test helper, three approval probes and a workflow. It does not patch the runtime handlers under review. Its 374 tests consist of the original 371 plus three review probes: **371 passed, three failed** (two approval defects and one original native-harness test), **42 files passed, two failed**. Production audit fails separately. TypeScript, build and migration manifest checks pass.

Local macOS results are not substituted for successful browser evidence: the main-derived run passed 524 of 537 then-current tests, with 13 failures in browser/PDF journeys after Chromium launch failed in the sandbox. The branch snapshot passed 358 of 371, with 11 browser/PDF failures and two harness failures. These are recorded as failed executions, not skipped or green tests. Linux CI is the authoritative browser/PDF result for this pass.

Additional focused checks: 30 approval/masking tests passed, four embedded PostgreSQL lifecycle/concurrency tests passed, and 51 payroll tests passed after the WPS fix. Embedded PostgreSQL and native PostgreSQL are reported separately. No application development or production database was reset for this review; migrations and destructive seed operations ran only against disposable fixtures.

### Workflow coverage

| Area | Executed coverage and practical boundary |
|---|---|
| Identity, roles and dashboards | Login/session recovery, bootstrap defaults, live canonical roles, 17-role sidebar/landing/direct-route matrix, financial masking and EN/AR direction. Automated accounts exercise the defined policy; business owners still need to accept that policy. |
| Commercial | Enquiry classification/list visibility, enquiry-to-proposal/contract, source scope/version persistence, two-actor approvals and concurrent/stale decisions. |
| Projects | Project roster and time submission, independent versus department requisitions, partial fulfilment/progress, budget controls and approval separation. |
| Manpower | Separate worker records, deployment, approved hourly timesheet sources, payroll compilation, output access and workflow/PDF checks. |
| Company HR/payroll | Personnel separation and explicit classification, monthly salary run with HR adjustments, compensation conflicts, employment-contract controls, leave resolution, atomic accrual/payment, WPS and self-service access. |
| Fleet | Dispatch/capacity/rates, commitments at dispatch, approved usage actual costs, project posting and gate-pass output. |
| Materials/procurement | Requisition/approval, receipts, vendor billing, inventory and commitment/actual separation, concurrent stage-budget protection. |
| Finance/sales/POS | Journals, invoice/payment and posting regression, inventory/COGS, treasury/fiscal and return flows; simulated tax flows remain distinct from live clearance. |
| Documents/operations | Private storage authorization/checksum/generation controls, production build/readiness, migration inventory, native fresh/upgrade/recovery/restore harness. Live cloud object restore and production-volume performance remain separate acceptance work. |

This is coverage of the named automated journeys and assertions, not proof that every possible screen, input combination, concurrent schedule or external service works.

## Remaining work and release blockers

Readiness scores are engineering judgments over the examined scope, using 1 = blocked, 2 = major unresolved gaps, 3 = partial verification, 4 = passed automated verification, 5 = accepted in the target production context. They are not compliance certification and cannot override a release gate.

| Dimension | Main-derived review branch | Remediation standalone branch |
|---|---:|---:|
| Types and application build | 4/5 | 4/5 |
| Current business workflows and regression verification | 4/5 | 2/5 |
| Security/data integrity within tested scope | 3/5 | 2/5 |
| Native deployment and upgrade verification | 4/5 | 1/5 |
| Business/external acceptance | 1/5 | 1/5 |
| Release disposition | NO-GO | NO-GO |

1. **Finance owner — blocking:** Supply the signed R12 decision/approver/reference in `ACCOUNTING_POLICY_DECISION_RECORD.md`. SQL reconciliation and the TypeScript reconciler retain different stored balances for the conflicting 100/250 SAR journal case. Do not choose 100 or 350 SAR on the owner's behalf. Implement any approved alignment using a new forward migration and equivalence tests, preserving applied migrations and journal evidence.
2. **HR/Finance and integration owners — blocking:** Review effective-dated statutory payroll rules, obtain WPS/bank format/payment acceptance and live ZATCA acceptance using approved nonproduction targets. No real payment or regulatory submission was made here.
3. **Platform/document control — blocking:** Validate actual bucket IAM, multi-instance document availability and a combined database/object restore, including ownership/checksums, retention and measured recovery objectives. A native database restore does not close object-storage recovery.
4. **Business owners — blocking:** Sign off representative role journeys and operational approval responsibilities with realistic data, including project receipt/short delivery, returns, cancellation and final commitment closure.
5. **Engineering/operations — P2:** Define volume and latency objectives; bound remaining HR/project/report list queries and nested includes; measure query plans, bulk exports and concurrent requests. Main build reports an approximately 1 MB entry chunk before gzip; no representative load or Core Web Vitals measurement was completed.
6. **Product/security — P2:** Decide assigned-project versus company-wide visibility and any legal-entity/tenant requirements before enabling broader deployment. Existing module RBAC does not establish tenant isolation. Complete enterprise identity/MFA and observability requirements as applicable to the target deployment.
7. **Product/design/QA — P2:** Complete keyboard, focus, contrast, screen-reader and representative mobile acceptance. Desktop browser journeys and RTL checks do not constitute a full accessibility or responsive-design audit.
8. **QA/security — P2:** Resolve the moderate Vitest/mocker development-tool advisories with a compatible patched release and full-suite verification. Keep the test tooling isolated from shared/public application serving; the application regression command uses `vitest run`.

Recommended integration sequence: retain main as the baseline; review narrow remediation changes against its common ancestor; resolve one workflow area at a time; preserve immutable migration bytes; rerun the full browser/role/native matrix after each integrated group. Required GitHub branch-protection policy is an administrative acceptance item, separate from successfully executing workflows.
