# Project study evidence

These artifacts support the [3 December 2026 study](../PROJECT-MODULE-STUDY-2026-12-03.md), source commit `11e990ebce2fa84d83d3dd0cf6a2d8062456d775`.

- `diagnostic-probe.ts.txt` is archived diagnostic source, intentionally excluded from test discovery. Its passing assertions demonstrate **defects still present**, not correct application behavior. Replace these assertions with desired invariants when implementing fixes.
- `focused-tests.txt`: seven existing suites plus the original six diagnostic cases. 39/40 tests passed; the one failing existing test could not launch the local browser for its IPC PDF assertion. This is not a full local browser pass.
- `diagnostic-tests.txt`: the six original diagnostic cases repeated to capture structured observations.
- `schema-field-test.txt`: the additional unsupported-schema-fields case only. Six other cases were filtered out, not executed.
- `../PROJECT-MODULE-STUDY-2026-12-03.json`: structured observations and provenance. Repeated cases are not counted as distinct discoveries.

To reproduce on the recorded source with installed dependencies, temporarily copy `diagnostic-probe.ts.txt` to `server/project-study-probe.test.ts` and run `env -u RUST_LOG npm test -- server/project-study-probe.test.ts --reporter=verbose`. The supported test runner creates a disposable seeded database, and this diagnostic additionally creates its own isolated fixture. Do not bypass the runner or point it at an existing application database. Engine overrides may be necessary in restricted environments. Remove the temporary test afterward; its assertions intentionally describe undesirable behavior. Structured observations append to `/private/tmp/project-study-evidence.jsonl` on macOS; adapt that evidence path on another platform.

No production target, existing development database, real email recipient, bank endpoint or tax integration was used. Repository paths in saved logs have been replaced by `<repository>`. Log timestamps are execution-host output; the study date uses Asia/Riyadh client context.
