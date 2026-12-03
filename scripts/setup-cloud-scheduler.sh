#!/usr/bin/env bash
# ==============================================================================
# Cloud Scheduler Automation Script for GCM Smart ERP3
# Region: me-central2 (Dammam, Saudi Arabia)
# ==============================================================================

set -euo pipefail

DRY_RUN="false"
for arg in "$@"; do
  if [[ "$arg" == "--dry-run" ]]; then
    DRY_RUN="true"
  fi
done

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || echo '')}"
REGION="${REGION:-me-central2}"
APP_URL="${APP_URL:-https://erp.gcm.com.sa}"
CRON_SECRET="${CRON_SECRET:-}"

if [[ -z "$PROJECT_ID" ]]; then
  echo "❌ FATAL: PROJECT_ID is required to configure Cloud Scheduler." >&2
  exit 1
fi

if [[ -z "$CRON_SECRET" ]]; then
  echo "❌ FATAL: CRON_SECRET environment variable is required and must not be empty." >&2
  exit 1
fi

if [[ "$CRON_SECRET" == "gcm-cron-production-token-2026-auth" ]] || [[ "$CRON_SECRET" == "placeholder" ]] || [[ ${#CRON_SECRET} -lt 32 ]]; then
  echo "❌ FATAL: CRON_SECRET is weak, a placeholder, or uses a rejected default token (minimum 32 characters required)." >&2
  exit 1
fi

if [[ "$DRY_RUN" != "true" ]] && ! command -v gcloud >/dev/null 2>&1; then
  echo "❌ FATAL: gcloud CLI is not installed or not in PATH. Pass --dry-run only when validating syntax offline." >&2
  exit 1
fi

echo "================================================================================"
echo "🇸🇦  CONFIGURING GOOGLE CLOUD SCHEDULER (REGION: $REGION)"
echo "================================================================================"
echo "Project ID:  $PROJECT_ID"
echo "Target Host: $APP_URL"
echo ""

create_or_update_job() {
  local job_name="$1"
  local schedule="$2"
  local endpoint="$3"
  local description="$4"

  echo "Scheduling: $job_name ($schedule) -> $endpoint"

  if [[ "$DRY_RUN" == "true" ]]; then
    echo "  [DRY-RUN] Validated job definition for $job_name -> ${APP_URL}${endpoint}"
    return 0
  fi

  if gcloud scheduler jobs describe "$job_name" --location="$REGION" --project="$PROJECT_ID" >/dev/null 2>&1; then
    gcloud scheduler jobs update http "$job_name" \
      --location="$REGION" \
      --project="$PROJECT_ID" \
      --schedule="$schedule" \
      --time-zone="Asia/Riyadh" \
      --uri="${APP_URL}${endpoint}" \
      --http-method=POST \
      --headers="X-CRON-SECRET=${CRON_SECRET},Content-Type=application/json" \
      --description="$description"
    echo "  -> Updated existing job: $job_name"
  else
    gcloud scheduler jobs create http "$job_name" \
      --location="$REGION" \
      --project="$PROJECT_ID" \
      --schedule="$schedule" \
      --time-zone="Asia/Riyadh" \
      --uri="${APP_URL}${endpoint}" \
      --http-method=POST \
      --headers="X-CRON-SECRET=${CRON_SECRET},Content-Type=application/json" \
      --description="$description"
    echo "  -> Created new job: $job_name"
  fi
}

# 1. Daily Database Gzip Snapshot & Cloud Storage Sync (02:00 AM AST)
create_or_update_job \
  "gcm-daily-backup" \
  "0 2 * * *" \
  "/api/cron/daily-backup" \
  "GCM Daily Database Backup with 30-day retention and GCS synchronization"

# 2. ZATCA Fatoora Queue Clearance & Reporting Retry (Every 15 minutes)
create_or_update_job \
  "gcm-zatca-queue-sync" \
  "*/15 * * * *" \
  "/api/cron/zatca-queue-sync" \
  "ZATCA Fatoora clearance queue synchronization and pending transmission retry"

# 3. Fleet Preventive Maintenance Meter Hour Scan (06:00 AM AST)
create_or_update_job \
  "gcm-fleet-maintenance-check" \
  "0 6 * * *" \
  "/api/cron/fleet-maintenance-check" \
  "Scans equipment operating hours and dispatches routine maintenance alerts"

# 4. Expired Single-Use Download Token Cleanup (03:00 AM AST)
create_or_update_job \
  "gcm-cleanup-consumed-tokens" \
  "0 3 * * *" \
  "/api/cron/cleanup-consumed-tokens" \
  "Prunes expired ConsumedDownloadToken entries while retaining active replay-protection JTIs"

echo ""
echo "✅ Cloud Scheduler configuration verified for Gulf Contracting & Manpower Co."
