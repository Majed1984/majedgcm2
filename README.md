# Deployment Preparation

## Before deploying

If you have made any changes to the `prisma/schema.prisma` file, you must ensure your database is in sync before deploying.

1. **Sync the Database Schema**
   - In development: run `npx prisma db push`
   - In production: run `npx prisma migrate deploy` (if using migrations)

2. **Verify Database Sync**
   Run the verification script to ensure every Prisma model has a corresponding table in the live database:
   ```bash
   npm run verify-db
   ```
   This script will iterate over all models and confirm they exist. If any are missing, it will exit with a failure code. Do not consider a deploy complete until this script passes successfully.

3. **Run Pre-Production Readiness Check**
   Execute the full pre-flight audit script to verify environment variables, PostgreSQL connection, JWT secret strength, schema synchronization, and ensure demo seed data has been removed:
   ```bash
   npm run production-check
   ```

---

## Backup & Recovery

### Creating a Database Backup

Run the automated backup script:
```bash
npm run backup-db
```

- **Output Location**: Backups are saved in the project's `backups/` directory with a timestamped filename:
  ```
  backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql
  ```
- **Engine Behavior**:
  - **PostgreSQL (Production)**: Uses `pg_dump` with `--clean --if-exists --no-owner --no-privileges` flags to produce a self-contained SQL dump.
  - **SQLite (Dev Fallback)**: Copies the local `.db` file to `backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.db` with a warning.

### Restoring from a PostgreSQL Backup

To restore a PostgreSQL database from a generated backup file:

1. **Using `psql` with Database Name**:
   ```bash
   psql -h <db_host> -U <db_user> -d <database_name> -f backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql
   ```

2. **Using the `DATABASE_URL` connection string directly**:
   ```bash
   psql "$DATABASE_URL" -f backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql
   ```

*(Note: If restoring into a clean/empty database, the `--clean --if-exists` directives in the dump ensure safe idempotent execution).*

### Automated Backup Scheduling Recommendation

For production deployments, backups should be executed on an automated schedule (e.g., daily during off-peak hours):
- **GCP / Cloud Run Infrastructure**: Configure a **Cloud Scheduler** job triggering a Cloud Run Job or Cloud Function that executes `npm run backup-db` and uploads the resulting dump to a secure Google Cloud Storage (GCS) cold-line bucket.
- **Cloud SQL**: Enable automated daily backups and point-in-time recovery (PITR) in the Google Cloud SQL console as an additional managed infrastructure layer.

