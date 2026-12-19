> Current work and verification: **Second-Review Remediation (Groups 1–6, 2026-12-19)** — **50 PostgreSQL migrations (M01–M50)** and **154 Prisma models** verified on branch `fix/second-review` (see [ERP Review Remediation](ERP-REVIEW-REMEDIATION.md) and [ADR-0004](adr/ADR-0004-money-decimal.md)). Earlier baseline evidence from 3 December 2026 is retained below for audit history.

# Enterprise review verification

**Current review: 3 December 2026.** See [the main/remediation comparison and end-to-end review](END-TO-END-REVIEW-2026-12-03.md) for runtime `0cb777cbe1f109a3c8f081b9fe213c33eaa25ac5` and exact CI evidence. The entries below are historical checkpoints; their old open native/browser labels are superseded where the current report records an executed result. Overall release remains NO-GO pending the listed external gates.

Review date: 2026-12-01 (Asia/Riyadh). Baseline commit: `07833d1cb6ca177bf4aebd8e3efb8fe903854718`. Local checks ran on Node.js 24.11.1 / npm 11.6.2; CI targets Node.js 22, which still requires remote execution. The original hardening review was pushed as `60b2ca9`. The follow-on document-storage work below is local and has not been pushed or deployed. No production migration or Financial Controller approval is claimed.

## Implemented and checked

- Manual project cost create/delete, category rollups, project/milestone totals and audit now share one serializable transaction. Dependent update failures propagate and roll back the operation.
- Existing nonzero project and stage budgets survive operational estimate/actual posting. Zero/uninitialized budgets retain the legacy estimate initialization behavior; formal versioned baseline approval remains future work.
- Server assigns manual provenance and rejects forged system provenance, zero/negative quantity, malformed/non-finite/negative/out-of-range amounts. Source-generated costs still require reversal in the source module.
- Production-readiness checking no longer implicitly enables development because NODE_ENV is absent. The deployment script rejects SQLite without explicit development opt-in before database commands, verifies the checksum manifest and avoids an enterprise-certification claim.
- `npm test` and `npm run test:contracts` create disposable seeded SQLite fixture databases and override inherited DATABASE_URL for their subprocesses. Selected suites may create their own additional fixtures. Full testing is repeatable without relying on the developer database's accumulated fixtures.
- Automatic PR/main CI adds migration checks, types, build, production advisory audit and complete regression with retained logs. YAML parses locally; remote execution and required branch protection remain unverified.

## Check results

| Check | Result | Evidence |
|---|---|---|
| TypeScript | PASS | `npm run lint`; `enterprise-lint.log` |
| Production build | PASS, existing chunk-size warning | `npm run build`; `enterprise-build.log` |
| Focused workflow and cost controls | PASS: 4 files, 16 tests | `npm test -- server/project-cost-controls.test.ts server/project-requisitions.test.ts server/project-request-progress.test.ts server/project-requisitions-postgres.test.ts`; `enterprise-focused-tests.log` |
| Readiness mode | PASS: 1 file, 2 tests | `npm test -- server/deployment-readiness-mode.test.ts`; `enterprise-readiness-mode-tests.log` |
| SQLite deployment guard | PASS | Executed deployment with a disposable SQLite URL and no development opt-in: exit 1, expected rejection, database file not created. Shell syntax check passed. |
| Isolation with invalid inherited URL | PASS: 15 contract tests | `npm run test:contracts` with an unusable PostgreSQL URL inherited; runner supplied its own temporary database. `enterprise-test-isolation.log`. |
| Migration inventory | PASS | All 20 file hashes match manifest and baseline; no migrations changed. |
| Historical M7 input | PASS: source checksum only | Bundled `tests/fixtures/historical/revision-8-m7.sql` hashes to `f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637`. Native historical execution still required. |
| Production dependency audit | PASS: zero known advisories returned | `npm audit --omit=dev --json`; 0 critical/high/moderate/low reported on review date. This is not a penetration test. |
| Earlier broad baseline run | 53 files: 44 passed, 9 failed. 424 tests: 413 passed, 11 failed | Legacy command started before the new runner/cost test was added; `enterprise-full-tests.log`. All observed failures involved Chromium/PDF launch. This does not certify the final working tree. |
| Final disposable full run | 54 files: 45 passed, 9 failed. 427 tests: 416 passed, 11 failed, zero skipped | `npm test`; `enterprise-isolated-full-tests.log`; exit 1, 443.14 seconds. All 11 failures involved Chromium UI/PDF launch. The two readiness-mode tests were added after this run discovered its files and passed separately. |
| Browser/PDF | OPEN | Local Chromium launch failure; do not convert unavailable checks to pass or silently skip them. |
| Native PostgreSQL/Docker | UNAVAILABLE locally | No docker/postgres/psql executable found. Embedded PostgreSQL tests passed; no native production evidence claimed. |
| Financial Controller policy | OPEN | `ACCOUNTING_POLICY_DECISION_RECORD.md` remains unsigned/open. |

The complete suite was deliberately not filtered to hide browser/PDF failures. The final isolated run and focused suites have different scopes; their counts must not be added as though every test were unique. Full logs accompany the source package.

## Business and operational evidence still required

Use E05–E09 and E12–E18 in `ENTERPRISE-READINESS.md` for acceptance criteria, owners and release dependencies. Priority gaps include durable document storage, native upgrade/restore, the historical accounting decision, browser/role/Arabic/PDF UAT, external integration acceptance, scoped access policy and measured production capacity. Source review and local automated tests cannot supply those approvals.


## Follow-on E05: durable documents (baseline 60b2ca9)

Implemented private GCS production writes, development-local storage, generation-specific references, bounded integrity-checked reads, authenticated download endpoints, sanitized metadata, transactional registration/mirroring/audit, upload compensation, persistent pending deletion with authorized retry, and a dry-run-by-default migration tool retaining originals. Fixed missing personnel checks on entity-specific document lists. Document uploads are parsed after authentication with a bounded Base64-aware body limit. Explicit access expiry is preserved; new documents no longer expire automatically after 24 hours.

- TypeScript: `npm run lint` PASS (`document-storage-lint.log`).
- Production build: PASS, existing Vite chunk warnings (`document-storage-build.log`).
- Related regression run: 13 files, 118 tests PASS, 0 failed/skipped (`document-storage-regressions.log`). Includes built server upload/download, service/migration/HTTP workflows, personnel-domain isolation, readiness mode, security boundaries, audit regressions, masking, multi-process tokens, HR separation and authentication.
- Final validation after additional scalar/Base64 checks: 2 files, 7 tests PASS (`document-storage-final-validation.log`), including a canonical Base64 upload larger than 1 MiB and actual built-server parser/authentication flow. These tests overlap the broader run and must not be added as unique coverage.
- All 20 migration checksums verified; no schema or migration change in this pass.
- Locked production dependency audit: zero known advisories returned (`document-storage-audit.json`). Official @google-cloud/storage 9.0.0 added; Node.js >=22 required by that package, consistent with the current container/CI target. Local checks used Node.js 24.11.1.
- GCS tests use an injected mock client. No actual bucket IAM, remote generation behavior, two-instance production operation, retention or recovery was executed. E05 stays OPEN for live acceptance.
- The entire suite was not rerun for this storage pass. The earlier complete-suite browser/PDF failures, native PostgreSQL/Docker gate and Financial Controller decision remain open; the targeted green run does not waive them.
- No real documents migrated or deleted; tests and migration checks used disposable synthetic records/files. Source remains local and uncommitted.

Operational handover, configuration, migration commands, compensation limitations, pending cleanup and required live evidence: `docs/DOCUMENT-STORAGE.md`.

## Design and workflow review follow-up

See [the application review](APP-DESIGN-AND-WORKFLOW-REVIEW.md) and its static UI inventory for the current shared navigation, dashboard integrity, HR landing and language-switching changes, verification scope and remaining release gates.
