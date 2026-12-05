# System audit evidence — 5 December 2026

Audit root: `majedgcm2`, branch `codex/manpower-timesheet-integrity`, base commit `f73a8e839904e6dfcdab48868bb55345015e1a36`.

The target is the **current working tree**, including unfinished Manpower code. `working-tree-manpower.patch.txt` and `working-tree-manpower-timesheets.ts.txt` preserve that distinction. `source-fingerprints.json` records authored source hashes and local failure classification. The audit did not finish, revert or publish the pending implementation.

## Evidence files

- `entry-point-inventory.json`: TypeScript AST inventory of 458 backend registrations, 117 UI route declarations and 115 models; 405 direct-mount expansions and one overlapping normalized method/path. Nested mounts are separately listed. Static inventory is not a guarantee that every route branch was exercised.
- `inventory-script.cjs.txt`: non-executable copy of the inventory script; it reads authored source and writes a temporary JSON inventory. It does not connect to an application database.
- `build.txt`, `typescript.txt`, `migration-manifest.txt`: successful production build, current TypeScript check and 27/27 checksum verification.
- `full-suite.txt`: complete existing suite: **582 passed / 19 failed, 601 tests, 92 files**. Sixteen failures involve blocked Chromium/PDF process launch. Two primary Manpower same-submitter review expectations fail with 403 and one dependent invoice test fails from its unapproved source. These are not silently skipped or called a green suite.
- `diagnostic-tests.txt`: final **12 diagnostic cases reproduced unsafe behavior**. They are not release acceptance tests.
- `diagnostic-probe.ts.txt`: exact final probe source, retained outside test discovery. Copy temporarily to `server/system-workflow-audit-diagnostic.test.ts` to reproduce through the supported disposable runner, then remove it. It writes synthetic observations to `/private/tmp/system-workflow-audit-observations.json`.
- `observations.json`: captured response and database facts. Financial-gateway responses are explicit mocks; no external submission was made. All people, bank details, identifiers and values are disposable synthetic fixtures.

## Commands and environment

Commands ran from the repository root on local Node 24.11.1 with `env -u RUST_LOG`, `PRISMA_QUERY_ENGINE_LIBRARY="$PWD/../work/engines/libquery_engine-darwin-arm64.dylib.node"` and `PRISMA_SCHEMA_ENGINE_BINARY="$PWD/../work/engines/schema-engine"` where needed:

```sh
npm run build
npm test
npm test -- server/system-workflow-audit-diagnostic.test.ts
npm run lint
npx tsx scripts/verify-native-postgres-helpers.ts verify-manifest
```

The full suite began before the temporary diagnostic file was created and therefore remains the original 92-file suite. The diagnostics were run separately. Later diagnostic iterations added production-mount, direct-allocation, receipt and UI-style cron checks; the retained source/log/observations are the final 12-case run.

The supported test runner prepared disposable databases. New audit probes used isolated SQLite. Some existing suites include embedded PostgreSQL. No new native PostgreSQL/Docker run or successful local browser run was performed. Production readiness cannot be inferred from these logs. Generated platform Prisma artifacts were restored after testing. The temporary executable probe was removed from `server/`.

## Interpreting fault injection

A01 deliberately fails RFQ audit insertion: the helper suppresses that nontransactional failure, so the observed response is 200 with missing audit, not 500. A02 instead fails the quotation header update after its version write, demonstrating a 500 response with partial aggregate state. A06–A08 synchronize/mock an accepted tax gateway to test local posting, persistence and allocation; they do not test an external authority's behavior. A11 mocks GL posting failure and follows the real goods-receipt/stock handlers. Passing assertions reproduce defects and must be replaced with desired-behavior negative regressions when fixes are implemented.
