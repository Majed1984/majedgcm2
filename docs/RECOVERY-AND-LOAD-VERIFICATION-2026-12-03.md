# Recovery, load and operational verification — 3 December 2026

This continuation addresses the remaining engineering verification work. Production release remains **NO-GO** until approved business/integration/operations acceptance is recorded. Prior runtime evidence is retained in [ERP completion](ERP-COMPLETION-2026-12-03.md). No new independent review agents were executed in this continuation.

## Findings and changes

| Priority | Finding | Resulting behavior |
|---|---|---|
| P1 | Raw SQLite `.db` copies could miss committed WAL transactions; the cron path ignored checkpoint errors and could manufacture an empty missing DB file. | Backup uses `VACUUM INTO` with a dedicated connection, a private exclusive target and an fsync. A missing source fails. The test keeps a WAL writer open and verifies its committed row in the snapshot. |
| P1 | Archive creation used second-resolution names and overwrote destinations; retention ran before a required off-site transfer succeeded. | Random suffixes and private staging prevent collisions. Gzip publication is atomic and exclusive. Failed mandatory remote verification retains earlier recovery points; symlinks and partial files are excluded from retention. |
| P1 | Restore compared target URLs as strings and replaced an existing SQLite destination. | Restore requires a new absolute SQLite destination, validates integrity/FKs, and refuses existing files, aliases and WAL/SHM paths. PostgreSQL requires an empty `gcm_recovery_<name>` database, checks user objects, and restores in one fail-on-error transaction. Credentials use process environment rather than command arguments. |
| P1 | `verify-backup` counted live rows, assumed SQLite table presence, skipped cloud references and malformed metadata, and warned about missing/corrupt files without failing. | Verification opens a private restored snapshot, validates actual tables, schema, ownership and document bytes, and fails for unavailable/ambiguous evidence. PostgreSQL headers alone return `NATIVE_RESTORE_REQUIRED`. No live application DB is selected implicitly. |
| P2 | Initial performance evidence was ten requests over a small fixture. | An isolated profile creates representative read datasets, exercises pagination/search/reporting/denied access at configured concurrency, and records per-journey percentiles, throughput, RSS and event-loop delay. A budget is applied to every journey; errors always fail the profile. |
| P2 | Alerts operated per instance without a service aggregation contract; a removed scrape target could disappear silently. | Error-rate and latency rules aggregate by ERP job; missing discovery has its own alert. Promtool fixtures cover multiple instances, idle traffic, hold intervals, recovery and missing targets. Thresholds remain provisional. |

`VACUUM INTO` is SQLite's consistent live-snapshot mechanism; [official SQLite documentation](https://sqlite.org/lang_vacuum.html) distinguishes it from a plain file copy. PostgreSQL's [psql documentation](https://www.postgresql.org/docs/16/app-psql.html) describes `--single-transaction` together with `ON_ERROR_STOP`. Recovery still requires trusted backup input and a matching major version of PostgreSQL client tools.

## Recovering and verifying SQLite plus documents

The archive and copied document bytes must come from the same reviewed recovery point. Generation-bound cloud copies/version retention and a write/deletion coordination policy are required for production; this tool does not make DB and object storage one distributed transaction.

1. Capture a database snapshot through `npm run backup-db`. `BACKUP_DIRECTORY` can select a private operator-owned directory. Production requires successful configured off-site verification before retention. The source is never switched to a default DB if an explicit path is missing.
2. Copy every referenced document version into the isolated recovery storage. Keep the DB's original references unchanged for inventory comparison. Preserve SHA-256, byte lengths, exact generations, ownership, and pending-deletion state. Do not resurrect pending-deletion records as active files.
3. Configure an independent random 32-byte hex `RECOVERY_MANIFEST_KEY` through the secret environment, distinct from JWT/MFA keys. At the approved frozen snapshot, record an authenticated inventory, then retain it alongside the recovery point. No key is written to the manifest.

```bash
npm run verify-backup -- --archive /private/snapshot.db.gz \
  --document-root /private/copied-documents \
  --write-inventory /private/snapshot-inventory.json

# Later: verify a restored copy against the retained authenticated inventory.
npm run verify-backup -- --archive /private/retrieved-snapshot.db.gz \
  --document-root /isolated/restored-documents \
  --inventory /private/snapshot-inventory.json

# Restore only to an explicit new absolute file, never the active DB.
npm run backup-db -- --restore /private/retrieved-snapshot.db.gz \
  --target /isolated/recovery.db
```

The SQLite tool remaps local filenames to the explicit restored root for **verification reads only**. It does not rewrite database storage metadata or activate an application. A replacement instance needs the approved original path mounted in its isolated environment or a separately reviewed, audited metadata migration before activation. Original files can be absent: the tests remove them and verify the independent copied bytes.

For GCS, `--object-map /private/restored-references.json` supplies an explicit map of document IDs to copied generation-bound `StorageReference` records. A map must preserve the recorded checksum and size. It needs the isolated target identity and private bucket; no live GCS call was performed in this pass. A filesystem mapping is checked against the restored root's path/symlink constraints. Unsupported owners or legacy records without checksum/size require review/migration rather than a false pass.

Inventories contain schema/index/constraint/trigger fingerprints, row counts and SHA-256 digests of every physical column in supported model tables, including legacy columns absent from the ORM. Applied migration history is included when present. Unmodeled tables need an explicit reviewed handler. Document ownership and original storage-reference digests are retained. The inventory is authenticated with HMAC; **HMAC is not archive encryption**. Archive/storage encryption, key backup, retention/legal holds and real IAM remain operator acceptance requirements.

Without `--inventory`, the tool reports `sourceParity: NOT_EVALUATED`; successful structure/byte checks are not presented as original-source data parity. A newly created inventory alone cannot prove the recovery point already contained all expected business activity.

## Native PostgreSQL rehearsal

The native recovery job pins Ubuntu 24.04 and PostgreSQL 16 client tools to match its PostgreSQL 16 fixture; a floating runner image is not a client-version contract. The CI-only runner `npm run verify:recovery-native` requires `NATIVE_TEST_POSTGRES_URL` naming the existing disposable loopback `gcm_native_concurrency_*` source. It creates only random `gcm_recovery_*` databases, dumps a stopped fixture using matching client tools, restores and compares tables/schema/digests/balances, rejects a second restore over populated data, and injects a SQL failure to prove full rollback. Created databases and private temporary files are cleaned up. Its report explicitly marks cloud/document recovery as unevaluated when the fixture contains no documents.

## Load profile

```bash
npm run verify:load -- --projects 250 --employees 2000 --costs 5000 \
  --requests 240 --duration-seconds 5 --concurrency 1,8,16 --max-p95-ms 5000

# Same workload on a generated fresh PostgreSQL DB beside the approved disposable CI source.
npm run verify:load -- --native-postgres --projects 250 --employees 2000 --costs 5000 \
  --requests 240 --duration-seconds 5 --concurrency 1,8,16 --max-p95-ms 5000
```

No external HTTP target is accepted. SQLite uses a new temporary database; native mode creates only a random `gcm_load_*` database after checking the disposable loopback source name. Neither mode reseeds a configured app database. Seeded personnel and costs are synthetic. A real authenticated middleware/router stack serves assigned-project pages, an employee beyond the first page, an exact filtered report and an unassigned-project denial. Each response checks its data/authorization invariant. Warm-up occurs before measurement; samples include authentication and ORM work.

`--duration-seconds` is a minimum per phase (0–60); `--requests` is a minimum, with a hard safety ceiling. Reports include p50/p95/p99, throughput, peak process RSS, event-loop p95 and per-journey results. The CI 5-second phases and 5-second p95 ceiling are broad regression guards, **not an approved production SLO**. Peak-hour mixes, writes/approvals, object transfers, multiple app instances, long-duration behavior and real infrastructure still require representative acceptance.

## Operational alerts

Use the private secret-file example in `deployment/prometheus.yml.example` only after approving targets and internal Alertmanager routing. The rules and fixtures are in `deployment/prometheus-alerts.yml` and `deployment/prometheus-alert-tests.yml`. CI runs Promtool from the pinned official 3.16.0 image with no container network and a read-only rules mount. No alert was sent to a real recipient.

## Verification and remaining gates

Verified application runtime: `2e2819a818cd3d2b50eedd81ba7cc37eaa23a63e`. The final evidence-only commit changes no application or verification runtime source. [Machine-readable results](RECOVERY-AND-LOAD-VERIFICATION-2026-12-03.json).

| Check | Observed result | Evidence |
|---|---|---|
| Full Linux workflow, browser, PDF and security regression | Both jobs: **90 files / 577 tests passed**, 0 failed, 0 skipped; includes the 17-role EN/AR matrix | [Enterprise](https://github.com/Majed1984/majedgcm2/actions/runs/47179909332), [independent suite](https://github.com/Majed1984/majedgcm2/actions/runs/47179909466/job/144516251657) |
| Types, production build and Node dependency audit | Passed; zero vulnerabilities reported | Same CI jobs |
| Native concurrency | 5/5 passed | [Native job](https://github.com/Majed1984/majedgcm2/actions/runs/47179909466/job/144516252248) |
| New guarded native recovery | **115 tables** (114 models plus migration history) matched; populated target refused; injected SQL failure rolled back to an empty target | Same native job; `native-recovery.json` artifact |
| Native recovery elapsed sample | 2,675 ms for restore/check/refusal/rollback sequence; excludes initial dump and source inventory, and is **not a production RTO** | Same artifact |
| SQLite load profile | 5,005 measured reads, zero unexpected failures; concurrency 1/8/16 aggregate p95 **7.64 / 31.08 / 57.60 ms** | Enterprise `enterprise-load.json` artifact |
| Native PostgreSQL load profile | 4,086 measured reads, zero unexpected failures; concurrency 1/8/16 aggregate p95 **12.29 / 38.35 / 65.06 ms** | Native `native-load.json` artifact |
| Multi-instance operational alerts | 4 rules validated and all 5 fixture groups passed with Promtool 3.16.0; no live notification sent | Enterprise Promtool step |
| Production Docker image, DB outage/recovery, backup/restore and authentic historical M7 upgrades | Passed; M1–M26 manifest unchanged | [Native container and upgrade run](https://github.com/Majed1984/majedgcm2/actions/runs/47179909466) |

Both load profiles used 250 projects, 2,000 employees, 5,000 cost rows and five-second phases. The p95 gate also checked each journey separately; the slowest measured native per-journey p95 was 75.98 ms. Providers ran in different CI jobs, so these numbers are not a controlled SQLite-versus-PostgreSQL comparison. Full phase metrics, RSS and event-loop samples are in the JSON evidence; the event-loop sampler resolution was 20 ms. Production capacity/SLO acceptance remains open.

Native evidence is from PostgreSQL 16.16 and matching PostgreSQL 16 client tools. The native recovery fixture contains no document references and reports `NOT_EVALUATED_DB_ONLY_FIXTURE`. Combined file/DB checks use real copied filesystem bytes and all model data in isolated SQLite fixtures. Neither is presented as live GCS acceptance.

The same external gates remain: real Financial Controller acceptance of posted-only reconciliation; authentic HR/Finance contribution-policy approval; approved bank/WPS and ZATCA acceptance targets; MFA enrollment/recovery/key administration; live GCS/version/retention/IAM plus combined DB/document recovery with measured RPO/RTO; representative production load and routed alert rehearsal. Snapshot age or local rehearsal elapsed time is not a certified RPO/RTO. No live payment/tax submission, production reset or main-branch merge is part of this pass.
