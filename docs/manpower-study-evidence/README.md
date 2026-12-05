# Manpower study evidence — 4 December 2026

Source reviewed: `f73a8e839904e6dfcdab48868bb55345015e1a36`, on `main`.

- `focused-tests.txt`: 67 existing tests passed across seven files. The runner used disposable seeded databases; application databases were excluded. Coverage includes output authorization/masking/concurrency, payroll source compilation/provenance, personnel/domain and dossier isolation, project personnel, resource governance and company monthly payroll. Some existing suites exercise embedded PostgreSQL; this is not a new native PostgreSQL/Docker rehearsal.
- `diagnostic-tests.txt`: 12 diagnostic cases passed because their assertions reproduce the observed defects. They are **not passing acceptance tests** and must not be added unchanged to a release gate.
- `diagnostic-probe.ts.txt`: exact probe source, retained as non-executable evidence outside test discovery. To reproduce, copy it temporarily to `server/manpower-study-diagnostic.test.ts`, run through the supported disposable runner, then remove it. It writes a synthetic observation summary to `/private/tmp/manpower-study-observations.json`.
- `observations.json`: captured API statuses and database facts. Names, identifiers and monetary values are synthetic fixtures. UUIDs differ on reproduction.

Commands ran from the repository root with `env -u RUST_LOG`, `PRISMA_QUERY_ENGINE_LIBRARY="$PWD/../work/engines/libquery_engine-darwin-arm64.dylib.node"` and `PRISMA_SCHEMA_ENGINE_BINARY="$PWD/../work/engines/schema-engine"`:

```sh
npm test -- server/manpower-output-security.test.ts server/payroll-compilation-sources.test.ts server/personnel-manpower-isolation.test.ts server/personnel-documents-isolation.test.ts server/project-personnel-workspace.test.ts server/resource-governance.test.ts server/company-monthly-payroll.test.ts
npm test -- server/manpower-study-diagnostic.test.ts
```

The initial test-launch attempt was blocked by local IPC socket permissions; the completed runs above followed a granted local-network permission request. No development/production database was reset or reused, and no live payment, bank submission or tax-gateway operation was executed. Generated platform clients were restored after the checks. No runtime code or permanent test changes are included in this study.
