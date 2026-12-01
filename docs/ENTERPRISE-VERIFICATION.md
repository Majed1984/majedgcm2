# Enterprise review verification

Review date: 2026-12-01 (Asia/Riyadh). Baseline commit: `07833d1cb6ca177bf4aebd8e3efb8fe903854718`. Local checks ran on Node.js 24.11.1 / npm 11.6.2; CI targets Node.js 22, which still requires remote execution. Changes in this pass are local. No GitHub push, deployment, production migration or Financial Controller approval is claimed.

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
