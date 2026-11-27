# Historical Revision 8 Migration 7 Fixture Slot

Place the authentic historical Revision 8 Migration 7 SQL file at:

```text
tests/fixtures/historical/revision-8-m7.sql
```

## Integrity Requirements

- **Target migration:** `20261110000000_schema_parity_and_accounting_reconciliation`
- **Required authentic Revision 8 SHA-256:** `f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637`
- **Current repository M7 SHA-256 (do NOT substitute):** `b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80`

Never reconstruct SQL from a hash, never copy current repository M7 into this path, and never replace `prisma/migrations/20261110000000_schema_parity_and_accounting_reconciliation/migration.sql`.

## Verification Commands

Once `tests/fixtures/historical/revision-8-m7.sql` is present, run on a Docker-enabled host:

```bash
HISTORICAL_M7_SQL_PATH=tests/fixtures/historical/revision-8-m7.sql \
  bash scripts/verify-native-postgres.sh --full
```

When `HISTORICAL_M7_SQL_PATH` is omitted, `scripts/verify-native-postgres.sh --full` and `.github/workflows/native-postgres-verification.yml` automatically detect `tests/fixtures/historical/revision-8-m7.sql` and validate its SHA-256 before connecting to any database or applying SQL.
