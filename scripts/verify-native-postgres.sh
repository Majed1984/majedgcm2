#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# GCM Smart ERP3 — Native PostgreSQL + Production Container Verification Harness
# ==============================================================================
# Single coherent verification path used both locally and in GitHub Actions CI.
#
# Modes:
#   --full        (default) Run Gate 1, then Gate 2 if HISTORICAL_M7_SQL_PATH is
#                 provided; exits 2 when Gate 1 passes and Gate 2 is BLOCKED.
#   --gate1-only  Run Gate 1 independently without requiring historical M7 SQL.
#                 Records Gate 2 explicitly as BLOCKED (never PASS) and exits 0
#                 iff Gate 1 passes.
#   --help, -h    Show usage information and exit 0.
#
# Gates evaluated:
#   - Gate 1: Native PostgreSQL fresh install, Dockerfile.prod build, non-root
#             USER node check, runtime PostgreSQL schema & Prisma clients check,
#             pending-migration /ready 503->200 recovery, idempotent repeat
#             prisma migrate deploy (0 additional migrations), real admin
#             provisioning + authenticated login + authorized API request,
#             invalid migration inventory /ready 503->200 check, database outage
#             /ready 503->200 recovery, and graceful SIGTERM shutdown.
#   - Gate 2: Authentic Revision 8 Migration 7 historical upgrade rehearsal
#             (M1-M6 -> legacy M6 fixture -> authentic M7 -> current release
#             M8-M10, plus M8 -> M9-M10) on disposable native PostgreSQL.
#   - Gate 3: Financial Controller policy approval (tracked as OPEN unless
#             documented approval is recorded in ACCOUNTING_POLICY_DECISION_RECORD.md).
#
# Environment variables:
#   VERIFY_MODE             "full" (default) or "gate1-only"
#   HISTORICAL_M7_SQL_PATH  Optional path to authentic Revision 8 M7 SQL whose
#                           SHA-256 MUST equal:
#                           f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637
#   PG_IMAGE                PostgreSQL Docker image (default: postgres:16-alpine)
#   APP_IMAGE_TAG           Docker image tag (default: gcm-smart-erp3:verify-<run_id>)
#   ARTIFACTS_DIR           Output directory for logs & gate-results.json
#                           (default: ./verification-artifacts)
#   READINESS_TIMEOUT_SECS  Bounded timeout per readiness wait (default: 45)
#
# Exit codes:
#   0 = Full mode: Gate 1 PASS and Gate 2 PASS
#       Gate 1-only mode: Gate 1 PASS (Gate 2 recorded as BLOCKED / not executed)
#   2 = Full mode: Gate 1 PASS, Gate 2 BLOCKED (authentic historical M7 SQL not supplied)
#   1 = Verification error, invalid CLI option, or gate failure
# ==============================================================================

print_usage() {
  cat <<'USAGE'
Usage: ./scripts/verify-native-postgres.sh [--full | --gate1-only | --help]

Options:
  --full         Run Gate 1 (fresh native PostgreSQL + production container)
                 and Gate 2 (authentic Revision 8 M7 historical upgrade).
                 Exits 2 if HISTORICAL_M7_SQL_PATH is omitted (Gate 2 BLOCKED).
  --gate1-only   Run Gate 1 independently without requiring historical M7 SQL.
                 Leaves Gate 2 explicitly BLOCKED in gate-results.json.
                 Exits 0 iff Gate 1 passes; exits 1 on any failure.
  --help, -h     Print this help message and exit 0.

Environment variables:
  VERIFY_MODE             full (default) | gate1-only
  HISTORICAL_M7_SQL_PATH  Path to authentic Revision 8 M7 SQL (required for Gate 2)
  PG_IMAGE                PostgreSQL Docker image (default: postgres:16-alpine)
  APP_IMAGE_TAG           Built image tag (default: gcm-smart-erp3:verify-<run_id>)
  ARTIFACTS_DIR           Output directory (default: ./verification-artifacts)
  READINESS_TIMEOUT_SECS  Bounded readiness wait in seconds (default: 45)
USAGE
}

VERIFY_MODE="${VERIFY_MODE:-full}"
while [ $# -gt 0 ]; do
  case "$1" in
    --gate1-only)
      VERIFY_MODE="gate1-only"
      ;;
    --full)
      VERIFY_MODE="full"
      ;;
    --help|-h)
      print_usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option '$1'. Use --full, --gate1-only, or --help." >&2
      exit 1
      ;;
  esac
  shift
done

if [ "${VERIFY_MODE}" != "full" ] && [ "${VERIFY_MODE}" != "gate1-only" ]; then
  echo "ERROR: Invalid VERIFY_MODE='${VERIFY_MODE}'. Expected 'full' or 'gate1-only'." >&2
  exit 1
fi

PG_IMAGE="${PG_IMAGE:-postgres:16-alpine}"
RUN_ID="$(date -u +%Y%m%d%H%M%S)-$$-$(node -e "process.stdout.write(require('crypto').randomBytes(4).toString('hex'))" 2>/dev/null || echo "rand")"
APP_IMAGE_TAG="${APP_IMAGE_TAG:-gcm-smart-erp3:verify-${RUN_ID}}"
ARTIFACTS_DIR="${ARTIFACTS_DIR:-$(pwd)/verification-artifacts}"
READINESS_TIMEOUT_SECS="${READINESS_TIMEOUT_SECS:-45}"

EXPECTED_HIST_M7_SHA=""
EXPECTED_REPO_M7_SHA=""
M7_NAME=""
RESOLVED_HISTORICAL_M7_PATH=""
RESOLVED_HISTORICAL_M7_SOURCE="none"

mkdir -p "${ARTIFACTS_DIR}"
TEMP_WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gcm-native-pg-verify-${RUN_ID}-XXXXXX")"

NET_NAME="gcm-verify-net-${RUN_ID}"
PG_CONTAINER="gcm-verify-pg-${RUN_ID}"
APP_FRESH_CONTAINER="gcm-verify-app-fresh-${RUN_ID}"
APP_INVALID_INV_CONTAINER="gcm-verify-app-invalid-inv-${RUN_ID}"
APP_HIST_M7_CONTAINER="gcm-verify-app-hist-m7-${RUN_ID}"
APP_HIST_M8_CONTAINER="gcm-verify-app-hist-m8-${RUN_ID}"

APP_IMAGE_ID="unbuilt"
PG_VERSION="unavailable"
GATE1_STATUS="FAIL"
GATE1_DETAIL="Not completed"
GATE2_STATUS="UNVERIFIED"
GATE2_DETAIL="Not executed"
GATE2_M7_TO_M10_STATUS="UNVERIFIED"
GATE2_M8_TO_M10_STATUS="UNVERIFIED"
GATE3_STATUS="OPEN"
GATE3_DETAIL="Financial Controller sign-off required in ACCOUNTING_POLICY_DECISION_RECORD.md (SAR 100 vs SAR 350)."

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    if [ "$1" = "docker" ]; then
      GATE1_STATUS="BLOCKED"
      GATE1_DETAIL="Required command 'docker' is not available on this host."
      if [ "${GATE2_STATUS}" = "UNVERIFIED" ]; then
        GATE2_STATUS="BLOCKED"
        GATE2_DETAIL="Blocked: Docker CLI is not available on this host."
      fi
    else
      GATE1_DETAIL="Required command '$1' is not available on this host."
    fi
    echo "ERROR: ${GATE1_DETAIL}" >&2
    exit 1
  fi
}

portable_sha256() {
  local file_path="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file_path}" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file_path}" | awk '{print $1}'
  else
    node -e "const fs=require('fs'),c=require('crypto');process.stdout.write(c.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'));" "${file_path}"
  fi
}

capture_container_logs() {
  local name="$1"
  if command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "${name}"; then
    docker logs "${name}" >"${ARTIFACTS_DIR}/${name}.log" 2>&1 || true
  fi
}

write_gate_results() {
  local final_exit_code="$1"
  node -e '
    const fs = require("fs");
    const payload = {
      runId: process.argv[1],
      timestamp: new Date().toISOString(),
      mode: process.argv[2],
      evidenceType: "native-docker-postgres",
      exitCode: Number(process.argv[3]),
      pgImage: process.argv[4],
      pgVersion: process.argv[16],
      appImageTag: process.argv[5],
      appImageId: process.argv[17],
      historicalM7Source: process.argv[12],
      gates: {
        gate1_native_postgres_and_container: {
          status: process.argv[6],
          detail: process.argv[7],
        },
        gate2_authentic_historical_m7_upgrade: {
          status: process.argv[8],
          detail: process.argv[9],
          rehearsals: {
            m7_to_m10: process.argv[13],
            m8_to_m10: process.argv[14],
          },
        },
        gate3_financial_controller_policy_approval: {
          status: process.argv[10],
          detail: process.argv[11],
        },
      },
    };
    fs.writeFileSync(process.argv[15], JSON.stringify(payload, null, 2) + "\n", "utf8");
  ' \
    "${RUN_ID}" \
    "${VERIFY_MODE}" \
    "${final_exit_code}" \
    "${PG_IMAGE}" \
    "${APP_IMAGE_TAG}" \
    "${GATE1_STATUS}" \
    "${GATE1_DETAIL}" \
    "${GATE2_STATUS}" \
    "${GATE2_DETAIL}" \
    "${GATE3_STATUS}" \
    "${GATE3_DETAIL}" \
    "${RESOLVED_HISTORICAL_M7_SOURCE}" \
    "${GATE2_M7_TO_M10_STATUS}" \
    "${GATE2_M8_TO_M10_STATUS}" \
    "${ARTIFACTS_DIR}/gate-results.json" \
    "${PG_VERSION}" \
    "${APP_IMAGE_ID}" || true
}

cleanup() {
  local exit_code=$?
  # Capture container logs BEFORE removing containers (especially critical on failure)
  capture_container_logs "${APP_FRESH_CONTAINER}"
  capture_container_logs "${APP_INVALID_INV_CONTAINER}"
  capture_container_logs "${APP_HIST_M7_CONTAINER}"
  capture_container_logs "${APP_HIST_M8_CONTAINER}"
  capture_container_logs "${PG_CONTAINER}"

  write_gate_results "${exit_code}"

  if command -v docker >/dev/null 2>&1; then
    docker rm -f \
      "${APP_FRESH_CONTAINER}" \
      "${APP_INVALID_INV_CONTAINER}" \
      "${APP_HIST_M7_CONTAINER}" \
      "${APP_HIST_M8_CONTAINER}" \
      "${PG_CONTAINER}" >/dev/null 2>&1 || true
    docker network rm "${NET_NAME}" >/dev/null 2>&1 || true
  fi
  rm -rf "${TEMP_WORK_DIR}" >/dev/null 2>&1 || true

  exit "${exit_code}"
}
trap cleanup EXIT

wait_for_http_status() {
  local url="$1"
  local expected_status="$2"
  local timeout_secs="$3"
  local body_file="$4"
  local elapsed=0
  local actual="000"

  while [ "${elapsed}" -lt "${timeout_secs}" ]; do
    actual="$(curl -sS --max-time 5 -o "${body_file}" -w '%{http_code}' "${url}" 2>/dev/null || echo "000")"
    if [ "${actual}" = "${expected_status}" ]; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done

  echo "ERROR: Timed out after ${timeout_secs}s waiting for ${url} to return HTTP ${expected_status} (last HTTP status: ${actual})." >&2
  if [ -f "${body_file}" ]; then
    echo "Last response body:" >&2
    cat "${body_file}" >&2
    echo "" >&2
  fi
  return 1
}

wait_for_pg_ready() {
  local timeout_secs="$1"
  local elapsed=0
  while [ "${elapsed}" -lt "${timeout_secs}" ]; do
    if docker exec "${PG_CONTAINER}" pg_isready -h 127.0.0.1 -U gcm -d postgres >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  return 1
}

run_helper() {
  if [ -x "./node_modules/.bin/tsx" ]; then
    ./node_modules/.bin/tsx scripts/verify-native-postgres-helpers.ts "$@"
  else
    npx tsx scripts/verify-native-postgres-helpers.ts "$@"
  fi
}

# ==============================================================================
# Step 1: Manifest check, pre-DB historical M7 SHA-256 validation, & tool checks
# ==============================================================================
require_cmd node
require_cmd npm
require_cmd curl

echo "[1/9] Verifying approved migration checksum manifest and validating historical M7 input before connecting to any database (mode=${VERIFY_MODE})..."
run_helper verify-manifest
EXPECTED_MIGRATION_COUNT="$(node -e 'process.stdout.write(String(require("./prisma/migrations-checksum-manifest.json").migrations.length))')"

# Load authoritative M7 metadata directly from prisma/migrations-checksum-manifest.json
MANIFEST_COMPAT_JSON="$(run_helper manifest-compatibility-info)"
M7_NAME="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.migrationName);" "${MANIFEST_COMPAT_JSON}")"
EXPECTED_HIST_M7_SHA="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.authenticRevision8Sha256);" "${MANIFEST_COMPAT_JSON}")"
EXPECTED_REPO_M7_SHA="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.currentRepositorySha256);" "${MANIFEST_COMPAT_JSON}")"
unset MANIFEST_COMPAT_JSON

# Cross-check current repository M7 with portable shell checksum
ACTUAL_M7_SHA="$(portable_sha256 "prisma/migrations/${M7_NAME}/migration.sql")"
if [ "${ACTUAL_M7_SHA}" != "${EXPECTED_REPO_M7_SHA}" ]; then
  GATE1_DETAIL="Repository M7 checksum mismatch: expected ${EXPECTED_REPO_M7_SHA}, got ${ACTUAL_M7_SHA}"
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
LEGACY_M6_FIXTURE_SQL="$(run_helper legacy-fixture-path)"

# Resolve and strictly validate historical Revision 8 M7 SQL BEFORE launching Docker or any database
if [ "${VERIFY_MODE}" = "full" ]; then
  HIST_RESOLVE_JSON="$(run_helper resolve-historical-m7 "${HISTORICAL_M7_SQL_PATH:-}")"
  HIST_SOURCE="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.source || 'none');" "${HIST_RESOLVE_JSON}")"
  HIST_VALID="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(String(Boolean(d.valid)));" "${HIST_RESOLVE_JSON}")"
  HIST_PATH="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.path || '');" "${HIST_RESOLVE_JSON}")"
  HIST_ERR="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.error || '');" "${HIST_RESOLVE_JSON}")"
  unset HIST_RESOLVE_JSON

  RESOLVED_HISTORICAL_M7_SOURCE="${HIST_SOURCE}"
  if [ "${HIST_SOURCE}" != "none" ]; then
    if [ "${HIST_VALID}" != "true" ]; then
      GATE1_STATUS="UNVERIFIED"
      GATE1_DETAIL="Not executed: aborted before Docker/database startup due to invalid historical M7 SQL."
      GATE2_STATUS="FAIL"
      GATE2_DETAIL="Pre-DB historical M7 validation failed (${HIST_SOURCE}): ${HIST_ERR}"
      echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
      exit 1
    fi
    # Cross-check with portable shell SHA-256 as well
    PORTABLE_HIST_SHA="$(portable_sha256 "${HIST_PATH}")"
    if [ "${PORTABLE_HIST_SHA}" != "${EXPECTED_HIST_M7_SHA}" ]; then
      GATE1_STATUS="UNVERIFIED"
      GATE1_DETAIL="Not executed: aborted before Docker/database startup due to historical M7 checksum mismatch."
      GATE2_STATUS="FAIL"
      GATE2_DETAIL="Portable SHA-256 (${PORTABLE_HIST_SHA}) != manifest authentic Revision 8 (${EXPECTED_HIST_M7_SHA})."
      echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
      exit 1
    fi
    RESOLVED_HISTORICAL_M7_PATH="${HIST_PATH}"
    echo "OK: Authentic Revision 8 M7 SQL validated before DB connection (source=${HIST_SOURCE}, sha256=${PORTABLE_HIST_SHA})."
  else
    echo "NOTE: No historical M7 SQL found in HISTORICAL_M7_SQL_PATH or tests/fixtures/historical/revision-8-m7.sql; Gate 1 will execute and Gate 2 will remain BLOCKED."
  fi
fi

require_cmd docker
if ! docker info >/dev/null 2>&1; then
  GATE1_STATUS="BLOCKED"
  GATE1_DETAIL="Docker CLI is present, but the Docker daemon is not reachable or running."
  if [ "${GATE2_STATUS}" = "UNVERIFIED" ]; then
    GATE2_STATUS="BLOCKED"
    GATE2_DETAIL="Blocked: Docker daemon is not reachable or running on this host."
  fi
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
echo "OK: Approved migration manifest verified (repo M7 = ${ACTUAL_M7_SHA}); legacy fixture = ${LEGACY_M6_FIXTURE_SQL}."

# Generate distinct runtime secrets validated against server/init-env.ts validateProductionSecret()
echo "[2/9] Generating cryptographically random JWT_SECRET, CRON_SECRET, and INITIAL_ADMIN_SETUP_TOKEN..."
SECRETS_JSON="$(run_helper generate-secrets)"
MFA_KEY_RUNTIME="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
JWT_SECRET_RUNTIME="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.jwtSecret);" "${SECRETS_JSON}")"
CRON_SECRET_RUNTIME="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.cronSecret);" "${SECRETS_JSON}")"
BOOTSTRAP_TOKEN_RUNTIME="$(node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.bootstrapSetupToken);" "${SECRETS_JSON}")"
PG_PASS_RUNTIME="$(node -e "process.stdout.write(require('crypto').randomBytes(18).toString('hex'))")"
ADMIN_PASSWORD_RUNTIME="Gcm#Verify$(node -e "process.stdout.write(require('crypto').randomBytes(6).toString('hex'))")2026!"
ADMIN_EMAIL_RUNTIME="verify.admin@gcm-native.sa"
unset SECRETS_JSON

# ==============================================================================
# Step 2: Build Dockerfile.prod & verify non-root user + PostgreSQL schema/clients
# ==============================================================================
echo "[3/9] Building production container image from Dockerfile.prod (--no-cache)..."
docker build --no-cache -f Dockerfile.prod -t "${APP_IMAGE_TAG}" . 2>&1 | tee "${ARTIFACTS_DIR}/docker-build.log"
APP_IMAGE_ID="$(docker image inspect --format '{{.Id}}' "${APP_IMAGE_TAG}")"
echo "Built production container image: tag=${APP_IMAGE_TAG} id=${APP_IMAGE_ID}"

echo "[4/9] Verifying non-root runtime user (USER node), PostgreSQL schema, and both platform-native PostgreSQL Prisma clients inside container..."
CONTAINER_USER="$(docker run --rm --entrypoint id "${APP_IMAGE_TAG}" -un)"
CONTAINER_UID="$(docker run --rm --entrypoint id "${APP_IMAGE_TAG}" -u)"
if [ "${CONTAINER_USER}" != "node" ] || [ "${CONTAINER_UID}" = "0" ]; then
  GATE1_DETAIL="Container runtime user check failed: user=${CONTAINER_USER} uid=${CONTAINER_UID}"
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

docker run --rm --entrypoint sh "${APP_IMAGE_TAG}" -c '
  set -eu
  test -x /app/node_modules/.bin/prisma
  grep -Eq "provider[[:space:]]*=[[:space:]]*\"postgresql\"" /app/prisma/schema.prisma
  test -f /app/node_modules/@prisma/client/index.js
  grep -Eq "provider[[:space:]]*=[[:space:]]*\"postgresql\"" /app/node_modules/.prisma/client/schema.prisma
  test -f /app/server/generated/prisma-postgres/index.js
  test -f /app/server/generated/prisma-postgres/.generation-meta.json
  grep -Eq "provider[[:space:]]*=[[:space:]]*\"postgresql\"" /app/server/generated/prisma-postgres/schema.prisma
  ls /app/server/generated/prisma-postgres/libquery_engine-*.so.node >/dev/null 2>&1
  node -e "const m=require(\"/app/server/generated/prisma-postgres/.generation-meta.json\"); if(m.platform!==process.platform||m.arch!==process.arch){console.error(\"Platform mismatch\",m,process.platform,process.arch);process.exit(1);}"
'
echo "OK: Container runs as non-root '${CONTAINER_USER}' (UID ${CONTAINER_UID}) with PostgreSQL schema, locked Prisma CLI, and platform-native PostgreSQL Prisma clients."

# ==============================================================================
# Step 3: Start disposable native PostgreSQL server with bounded readiness wait
# ==============================================================================
echo "[5/9] Starting disposable native PostgreSQL container (${PG_IMAGE})..."
docker network create "${NET_NAME}" >/dev/null
docker run -d --name "${PG_CONTAINER}" --network "${NET_NAME}" \
  -e POSTGRES_USER=gcm \
  -e "POSTGRES_PASSWORD=${PG_PASS_RUNTIME}" \
  -e POSTGRES_DB=postgres \
  "${PG_IMAGE}" >/dev/null

if ! wait_for_pg_ready "${READINESS_TIMEOUT_SECS}"; then
  GATE1_DETAIL="Native PostgreSQL container did not become ready within ${READINESS_TIMEOUT_SECS}s."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
docker exec "${PG_CONTAINER}" psql -U gcm -d postgres -c "SELECT version();" | tee "${ARTIFACTS_DIR}/postgres-version.txt"
PG_VERSION="$(docker exec "${PG_CONTAINER}" psql -U gcm -d postgres -tA -c "SELECT version();" | head -n 1)"

# ==============================================================================
# Step 4 (Gate 1): Fresh install, pending-migration 503->200, repeat 0-op deploy,
#                  real auth login + authorized API, invalid inventory 503->200,
#                  DB outage 503->200 recovery, and graceful SIGTERM shutdown
# ==============================================================================
echo "[6/9] Gate 1 — Exercising fresh native PostgreSQL DB, pending-migration readiness, idempotent migrate deploy, and /health + /ready..."
FRESH_DB_NAME="gcm_fresh_${RUN_ID//-/_}"
docker exec "${PG_CONTAINER}" createdb -U gcm "${FRESH_DB_NAME}"
FRESH_DB_URL="postgresql://gcm:${PG_PASS_RUNTIME}@${PG_CONTAINER}:5432/${FRESH_DB_NAME}?schema=public"
FRESH_HOST_PORT="$(run_helper allocate-port)"

# Start production container BEFORE running migrations to verify /ready fails closed (503)
docker run -d --name "${APP_FRESH_CONTAINER}" --network "${NET_NAME}" \
  -p "127.0.0.1:${FRESH_HOST_PORT}:8080" \
  -e NODE_ENV=production \
  -e PORT=8080 \
  -e "DATABASE_URL=${FRESH_DB_URL}" \
  -e "MFA_ENCRYPTION_KEY=${MFA_KEY_RUNTIME}" -e "JWT_SECRET=${JWT_SECRET_RUNTIME}" \
  -e "CRON_SECRET=${CRON_SECRET_RUNTIME}" \
  -e INITIAL_ADMIN_BOOTSTRAP_ENABLED=true \
  -e "INITIAL_ADMIN_SETUP_TOKEN=${BOOTSTRAP_TOKEN_RUNTIME}" \
  -e ZATCA_SIMULATION_MODE=true \
  "${APP_IMAGE_TAG}" >/dev/null

wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/health" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-health.json"
grep -q '"alive"' "${ARTIFACTS_DIR}/fresh-health.json"

wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/ready" "503" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-ready-pending.json"
grep -q '"migrationsPending":true' "${ARTIFACTS_DIR}/fresh-ready-pending.json"
echo "OK: /ready returned HTTP 503 with migrationsPending=true on unmigrated native PostgreSQL."

# Apply migrations (Run 1) using the container's locked local Prisma CLI & prepared PostgreSQL schema
docker run --rm --network "${NET_NAME}" \
  -e "DATABASE_URL=${FRESH_DB_URL}" \
  --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema prisma/schema.prisma \
  2>&1 | tee "${ARTIFACTS_DIR}/fresh-migrate-run1.log"

# Verify running container recovers to /ready = 200
wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-ready-after.json"
grep -q '"ready"' "${ARTIFACTS_DIR}/fresh-ready-after.json"
grep -q '"migrationsPending":false' "${ARTIFACTS_DIR}/fresh-ready-after.json"
grep -q '"inventoryValid":true' "${ARTIFACTS_DIR}/fresh-ready-after.json"
echo "OK: /ready recovered to HTTP 200 after prisma migrate deploy."

# Verify that the runner's own backup client works with the database server.
docker run --rm --network "${NET_NAME}" -e "PGPASSWORD=${PG_PASS_RUNTIME}" \
  "${APP_IMAGE_TAG}" pg_dump -h "${PG_CONTAINER}" -U gcm --schema-only -f /dev/null "${FRESH_DB_NAME}"

# Run the exact production command after pruning, without a development TypeScript runtime.
docker run --rm --network "${NET_NAME}" -e "DATABASE_URL=${FRESH_DB_URL}" \
  "${APP_IMAGE_TAG}" node scripts/verify-cutover.cjs | tee "${ARTIFACTS_DIR}/cutover.log"

# Repeat prisma migrate deploy (Run 2) and assert ZERO migrations applied
docker run --rm --network "${NET_NAME}" \
  -e "DATABASE_URL=${FRESH_DB_URL}" \
  --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema prisma/schema.prisma \
  2>&1 | tee "${ARTIFACTS_DIR}/fresh-migrate-run2.log"

if ! grep -qi "No pending migrations to apply" "${ARTIFACTS_DIR}/fresh-migrate-run2.log"; then
  GATE1_DETAIL="Second prisma migrate deploy did not report 'No pending migrations to apply'."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

FRESH_MIG_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${FRESH_DB_NAME}" -tA <<'SQL'
SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
SQL
)"
if [ "${FRESH_MIG_COUNT}" != "${EXPECTED_MIGRATION_COUNT}" ]; then
  GATE1_DETAIL="Expected ${EXPECTED_MIGRATION_COUNT} applied migrations in fresh DB, got ${FRESH_MIG_COUNT}."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
echo "OK: Repeat prisma migrate deploy applied zero additional migrations (total applied = ${EXPECTED_MIGRATION_COUNT})."

# Step 4b: Real admin provisioning, authenticated login, and authorized API request
echo "[7/9] Gate 1 — Verifying auth enforcement, initial admin provisioning, real login, and authorized API request..."
UNAUTH_STATUS="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-unauth-clients.json" -w '%{http_code}' "http://127.0.0.1:${FRESH_HOST_PORT}/api/clients")"
if [ "${UNAUTH_STATUS}" != "401" ]; then
  GATE1_DETAIL="Expected HTTP 401 for unauthenticated GET /api/clients, got ${UNAUTH_STATUS}."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

SETUP_STATUS_CODE="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-setup-status.json" -w '%{http_code}' "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/setup-status")"
if [ "${SETUP_STATUS_CODE}" != "200" ] || ! grep -q '"needsInitialAdmin":true' "${ARTIFACTS_DIR}/fresh-setup-status.json"; then
  GATE1_DETAIL="Unexpected GET /api/auth/setup-status response (HTTP ${SETUP_STATUS_CODE})."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

BOOTSTRAP_PAYLOAD="$(node -e 'process.stdout.write(JSON.stringify({ name: "Native Gate1 Admin", email: process.argv[1], password: process.argv[2] }))' "${ADMIN_EMAIL_RUNTIME}" "${ADMIN_PASSWORD_RUNTIME}")"
BOOTSTRAP_CODE="$(curl -sS --max-time 15 -o "${TEMP_WORK_DIR}/fresh-bootstrap-admin.json" -w '%{http_code}' \
  -X POST "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/bootstrap-admin" \
  -H "Content-Type: application/json" \
  -H "X-Setup-Token: ${BOOTSTRAP_TOKEN_RUNTIME}" \
  -d "${BOOTSTRAP_PAYLOAD}")"
if [ "${BOOTSTRAP_CODE}" != "201" ]; then
  GATE1_DETAIL="Initial admin provisioning failed with HTTP ${BOOTSTRAP_CODE}."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

# Verify singleton bootstrap claim blocks any second bootstrap attempt
BOOTSTRAP_DUP_CODE="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-bootstrap-duplicate.json" -w '%{http_code}' \
  -X POST "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/bootstrap-admin" \
  -H "Content-Type: application/json" \
  -H "X-Setup-Token: ${BOOTSTRAP_TOKEN_RUNTIME}" \
  -d "${BOOTSTRAP_PAYLOAD}")"
if [ "${BOOTSTRAP_DUP_CODE}" != "409" ]; then
  GATE1_DETAIL="Expected HTTP 409 on duplicate bootstrap-admin attempt, got ${BOOTSTRAP_DUP_CODE}."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

LOGIN_PAYLOAD="$(node -e 'process.stdout.write(JSON.stringify({ email: process.argv[1], password: process.argv[2] }))' "${ADMIN_EMAIL_RUNTIME}" "${ADMIN_PASSWORD_RUNTIME}")"
LOGIN_CODE="$(curl -sS --max-time 15 -o "${TEMP_WORK_DIR}/fresh-login.json" -w '%{http_code}' \
  -X POST "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "${LOGIN_PAYLOAD}")"
if [ "${LOGIN_CODE}" != "200" ]; then
  GATE1_DETAIL="Authenticated login POST /api/auth/login failed with HTTP ${LOGIN_CODE}."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

AUTH_TOKEN="$(node --import tsx scripts/verify-fresh-mfa.ts "${FRESH_HOST_PORT}" "${TEMP_WORK_DIR}/fresh-login.json")"

ME_CODE="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-auth-me.json" -w '%{http_code}' \
  -H "Authorization: Bearer ${AUTH_TOKEN}" \
  "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/me")"
if [ "${ME_CODE}" != "200" ] || ! grep -q "${ADMIN_EMAIL_RUNTIME}" "${ARTIFACTS_DIR}/fresh-auth-me.json"; then
  GATE1_DETAIL="Authorized GET /api/auth/me failed (HTTP ${ME_CODE})."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi

CLIENTS_CODE="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-auth-clients.json" -w '%{http_code}' \
  -H "Authorization: Bearer ${AUTH_TOKEN}" \
  "http://127.0.0.1:${FRESH_HOST_PORT}/api/clients")"
if [ "${CLIENTS_CODE}" != "200" ]; then
  GATE1_DETAIL="Authorized GET /api/clients failed (HTTP ${CLIENTS_CODE})."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
echo "OK: Unauthenticated /api/clients rejected (401), initial admin provisioned (201, singleton 409), real login succeeded (200), and authorized /api/auth/me + /api/clients returned 200."

# Verify writes in the compiled production container use the real numbering/audit DB.
CLIENT_CREATE_CODE="$(curl -sS --max-time 15 -o "${ARTIFACTS_DIR}/fresh-created-client.json" -w '%{http_code}' \
  -H "Authorization: Bearer ${AUTH_TOKEN}" -H 'Content-Type: application/json' \
  -X POST "http://127.0.0.1:${FRESH_HOST_PORT}/api/clients" \
  -d '{"name":"Native production smoke client","type":"CLIENT"}')"
if [ "${CLIENT_CREATE_CODE}" != "200" ] && [ "${CLIENT_CREATE_CODE}" != "201" ]; then
  GATE1_DETAIL="Authenticated production client creation failed (HTTP ${CLIENT_CREATE_CODE})."
  exit 1
fi
NATIVE_CLIENT_ID="$(node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(typeof d.id!=="string" || !/^[a-f0-9-]+$/i.test(d.id)) process.exit(1); process.stdout.write(d.id);' "${ARTIFACTS_DIR}/fresh-created-client.json")"
NATIVE_CLIENT_AUDITS="$(docker exec -i "${PG_CONTAINER}" psql -q -v ON_ERROR_STOP=1 -v "client_id=${NATIVE_CLIENT_ID}" -U gcm -d "${FRESH_DB_NAME}" -tA <<'SQL'
SELECT COUNT(*) FROM "AuditLog" WHERE entity='Client' AND "entityId"=:'client_id';
SQL
)"
NATIVE_CLIENT_SEQUENCES="$(docker exec -i "${PG_CONTAINER}" psql -q -v ON_ERROR_STOP=1 -U gcm -d "${FRESH_DB_NAME}" -tA <<'SQL'
SELECT COUNT(*) FROM "NumberingSequence" WHERE "recordType"='Client';
SQL
)"
if [ "${NATIVE_CLIENT_AUDITS}" -lt 1 ] || [ "${NATIVE_CLIENT_SEQUENCES}" -lt 1 ]; then
  GATE1_DETAIL="Compiled production write did not persist its audit and numbering sequence."
  exit 1
fi
echo "OK: Compiled production client creation persisted its numbering sequence and audit record."

# Step 4c: Invalid migration inventory -> /ready 503 (checksum mismatch), live recovery on same container -> /ready 200
echo "[8/9] Gate 1 — Verifying invalid migration inventory readiness failure (503) & live recovery (200), DB outage & recovery (503->200), and graceful shutdown..."
INVALID_MIG_DIR="${TEMP_WORK_DIR}/invalid-migrations"
run_helper build-invalid-inventory "${INVALID_MIG_DIR}" >/dev/null
# Ensure non-root USER node (UID 1000) can read the host bind-mounted directory regardless of host UID/umask
chmod -R a+rX "${INVALID_MIG_DIR}"
INVALID_HOST_PORT="$(run_helper allocate-port)"

docker run -d --name "${APP_INVALID_INV_CONTAINER}" --network "${NET_NAME}" \
  -p "127.0.0.1:${INVALID_HOST_PORT}:8080" \
  -v "${INVALID_MIG_DIR}:/app/prisma/migrations:ro" \
  -e NODE_ENV=production \
  -e PORT=8080 \
  -e "DATABASE_URL=${FRESH_DB_URL}" \
  -e "MFA_ENCRYPTION_KEY=${MFA_KEY_RUNTIME}" -e "JWT_SECRET=${JWT_SECRET_RUNTIME}" \
  -e "CRON_SECRET=${CRON_SECRET_RUNTIME}" \
  -e ZATCA_SIMULATION_MODE=true \
  "${APP_IMAGE_TAG}" >/dev/null

wait_for_http_status "http://127.0.0.1:${INVALID_HOST_PORT}/health" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-invalid-inv-health.json"
wait_for_http_status "http://127.0.0.1:${INVALID_HOST_PORT}/ready" "503" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-invalid-inv-ready.json"
grep -q '"inventoryValid":false' "${ARTIFACTS_DIR}/fresh-invalid-inv-ready.json"
grep -qi 'checksum mismatch' "${ARTIFACTS_DIR}/fresh-invalid-inv-ready.json"

# Correct the disposable bind-mounted inventory and verify the SAME container recovers to /ready HTTP 200
cp "prisma/migrations/${M7_NAME}/migration.sql" "${INVALID_MIG_DIR}/${M7_NAME}/migration.sql"
chmod a+r "${INVALID_MIG_DIR}/${M7_NAME}/migration.sql"
wait_for_http_status "http://127.0.0.1:${INVALID_HOST_PORT}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-invalid-inv-recovered-ready.json"
grep -q '"inventoryValid":true' "${ARTIFACTS_DIR}/fresh-invalid-inv-recovered-ready.json"
capture_container_logs "${APP_INVALID_INV_CONTAINER}"
docker rm -f "${APP_INVALID_INV_CONTAINER}" >/dev/null 2>&1 || true

# Confirm intact valid-inventory container continues serving /ready = 200
wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-valid-inv-ready.json"
grep -q '"inventoryValid":true' "${ARTIFACTS_DIR}/fresh-valid-inv-ready.json"
echo "OK: Invalid migration inventory caused /ready HTTP 503 (inventoryValid=false, checksum mismatch) and recovered live to HTTP 200 (inventoryValid=true) after correcting inventory."

# Step 4d: Database outage -> /ready 503 (dbConnected=false), DB recovery -> /ready 200
docker stop --time 10 "${PG_CONTAINER}" >/dev/null
wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/health" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-outage-health.json"
wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/ready" "503" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-outage-ready.json"
grep -q '"dbConnected":false' "${ARTIFACTS_DIR}/fresh-outage-ready.json"
echo "OK: Database outage caused /ready HTTP 503 (dbConnected=false) while /health remained 200."

docker start "${PG_CONTAINER}" >/dev/null
if ! wait_for_pg_ready "${READINESS_TIMEOUT_SECS}"; then
  GATE1_DETAIL="Native PostgreSQL container did not recover after restart within ${READINESS_TIMEOUT_SECS}s."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
wait_for_http_status "http://127.0.0.1:${FRESH_HOST_PORT}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/fresh-recovered-ready.json"
grep -q '"ready"' "${ARTIFACTS_DIR}/fresh-recovered-ready.json"
grep -q '"dbConnected":true' "${ARTIFACTS_DIR}/fresh-recovered-ready.json"

ME_AFTER_RECOVERY_CODE="$(curl -sS --max-time 10 -o "${ARTIFACTS_DIR}/fresh-auth-me-after-recovery.json" -w '%{http_code}' \
  -H "Authorization: Bearer ${AUTH_TOKEN}" \
  "http://127.0.0.1:${FRESH_HOST_PORT}/api/auth/me")"
if [ "${ME_AFTER_RECOVERY_CODE}" != "200" ]; then
  GATE1_DETAIL="Authorized GET /api/auth/me failed after PostgreSQL recovery (HTTP ${ME_AFTER_RECOVERY_CODE})."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
echo "OK: PostgreSQL recovery restored /ready HTTP 200 (dbConnected=true) and authorized API queries."

# Step 4e: Graceful shutdown (SIGTERM) exits cleanly (0) and releases listener
docker stop --time 15 "${APP_FRESH_CONTAINER}" >/dev/null
FRESH_EXIT_CODE="$(docker inspect --format '{{.State.ExitCode}}' "${APP_FRESH_CONTAINER}")"
if [ "${FRESH_EXIT_CODE}" != "0" ]; then
  GATE1_DETAIL="Production container did not exit cleanly on graceful SIGTERM shutdown (ExitCode=${FRESH_EXIT_CODE})."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
if curl -sS --max-time 3 "http://127.0.0.1:${FRESH_HOST_PORT}/health" >/dev/null 2>&1; then
  GATE1_DETAIL="Host port ${FRESH_HOST_PORT} still responded after graceful container shutdown."
  echo "ERROR: ${GATE1_DETAIL}" >&2
  exit 1
fi
echo "OK: Graceful SIGTERM shutdown exited cleanly (ExitCode=0) and released port ${FRESH_HOST_PORT}."

echo "Verifying native pg_dump/pg_restore recovery into a separate disposable database..."
RESTORE_DB_NAME="gcm_restore_${RUN_ID//-/_}"
docker exec "${PG_CONTAINER}" pg_dump -U gcm -d "${FRESH_DB_NAME}" -Fc > "${TEMP_WORK_DIR}/recovery.dump"
docker exec "${PG_CONTAINER}" createdb -U gcm "${RESTORE_DB_NAME}"
docker exec -i "${PG_CONTAINER}" pg_restore -U gcm -d "${RESTORE_DB_NAME}" --clean --if-exists --no-owner --exit-on-error < "${TEMP_WORK_DIR}/recovery.dump"
docker exec -i "${PG_CONTAINER}" psql -q -v ON_ERROR_STOP=1 -U gcm -d "${FRESH_DB_NAME}" < scripts/verify-restored-table-inventory.sql > "${ARTIFACTS_DIR}/backup-source-inventory.csv"
docker exec -i "${PG_CONTAINER}" psql -q -v ON_ERROR_STOP=1 -U gcm -d "${RESTORE_DB_NAME}" < scripts/verify-restored-table-inventory.sql > "${ARTIFACTS_DIR}/backup-restored-inventory.csv"
cmp "${ARTIFACTS_DIR}/backup-source-inventory.csv" "${ARTIFACTS_DIR}/backup-restored-inventory.csv"
portable_sha256 "${TEMP_WORK_DIR}/recovery.dump" > "${ARTIFACTS_DIR}/recovery-backup-sha256.txt"
echo "OK: Restored every public table with identical row counts and logical content digests."

GATE1_STATUS="PASS"
GATE1_DETAIL="Fresh native PostgreSQL install (${EXPECTED_MIGRATION_COUNT} migrations), Dockerfile.prod build, non-root USER node, PostgreSQL schema & both Prisma clients, pending/invalid migration 503->200, repeat 0-migration deploy, real admin login + authorized API, DB outage 503->200 recovery, graceful SIGTERM shutdown, and isolated pg_dump/pg_restore content parity verified."
echo "OK: Gate 1 PASSED."

# ==============================================================================
# Step 5 (Gate 2): Authentic Historical Revision 8 M7 Upgrade Rehearsal
# ==============================================================================
echo "[9/9] Gate 2 — Authentic Revision 8 Migration 7 historical upgrade rehearsal..."

if [ "${VERIFY_MODE}" = "gate1-only" ]; then
  GATE2_STATUS="BLOCKED"
  GATE2_DETAIL="Gate 2 was not executed (--gate1-only mode). Authentic Revision 8 M7 SQL (${EXPECTED_HIST_M7_SHA}) is still required to execute Gate 2."
  echo "BLOCKED (Gate 2): ${GATE2_DETAIL}"
  echo "OK: Gate 1 PASSED independently (--gate1-only). Gate 2 remains BLOCKED."
  exit 0
fi

if [ -z "${RESOLVED_HISTORICAL_M7_PATH:-}" ]; then
  GATE2_STATUS="BLOCKED"
  GATE2_M7_TO_M10_STATUS="BLOCKED"
  GATE2_M8_TO_M10_STATUS="BLOCKED"
  GATE2_DETAIL="Authentic Revision 8 M7 SQL (${EXPECTED_HIST_M7_SHA}) not supplied via HISTORICAL_M7_SQL_PATH and not present at tests/fixtures/historical/revision-8-m7.sql."
  echo "BLOCKED (Gate 2): ${GATE2_DETAIL}" >&2
  exit 2
fi

# Re-confirm authentic Revision 8 SHA-256 right before applying historical SQL
run_helper verify-historical-m7 "${RESOLVED_HISTORICAL_M7_PATH}"

seed_legacy_m6_fixture() {
  local db_name="$1"
  docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" < "${LEGACY_M6_FIXTURE_SQL}"
}

rehearse_historical_upgrade() {
  local label="$1"
  local stage="$2"
  local container_name="$3"
  local db_name="gcm_hist_${label}_${RUN_ID//-/_}"
  local db_url="postgresql://gcm:${PG_PASS_RUNTIME}@${PG_CONTAINER}:5432/${db_name}?schema=public"
  local m6_tree="${TEMP_WORK_DIR}/tree-${label}-m6"
  local hist_tree="${TEMP_WORK_DIR}/tree-${label}-hist"

  echo "--- Gate 2 Rehearsal (${label}): Starting state = ${stage} ---"
  docker exec "${PG_CONTAINER}" createdb -U gcm "${db_name}"

  # 1. Build isolated M1-M6 tree (world-readable for non-root USER node) and apply M1-M6 via locked local Prisma CLI
  run_helper build-historical-tree "${m6_tree}" "m1_to_m6" >/dev/null
  chmod -R a+rX "${m6_tree}"
  docker run --rm --network "${NET_NAME}" \
    -v "${m6_tree}/prisma:/tmp/hist-prisma:ro" \
    -e "DATABASE_URL=${db_url}" \
    --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema /tmp/hist-prisma/schema.prisma \
    2>&1 | tee "${ARTIFACTS_DIR}/hist-${label}-m1-m6.log"

  # 2. Seed representative M6 legacy records and conflicting POSTED journals using canonical SQL fixture
  seed_legacy_m6_fixture "${db_name}"

  # 3. Build isolated historical tree (M1-M6 + authentic M7 [+ M8]) and apply via locked local Prisma CLI
  run_helper build-historical-tree "${hist_tree}" "${stage}" "${RESOLVED_HISTORICAL_M7_PATH}" >/dev/null
  chmod -R a+rX "${hist_tree}"
  docker run --rm --network "${NET_NAME}" \
    -v "${hist_tree}/prisma:/tmp/hist-prisma:ro" \
    -e "DATABASE_URL=${db_url}" \
    --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema /tmp/hist-prisma/schema.prisma \
    2>&1 | tee "${ARTIFACTS_DIR}/hist-${label}-apply-historical.log"

  # 4. Capture complete pre-upgrade _prisma_migrations checksums, clients, journals, lines, balances, & discrepancy audits
  docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" <<'SQL' \
    | tee "${ARTIFACTS_DIR}/hist-${label}-pre-upgrade-migrations.txt"
SELECT migration_name, checksum, finished_at IS NOT NULL AS finished
FROM "_prisma_migrations"
ORDER BY migration_name;
SQL

  docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" <<'SQL' \
    | tee "${ARTIFACTS_DIR}/hist-${label}-pre-upgrade-data.txt"
SELECT id, code, name, status FROM "Client" ORDER BY id;
SELECT id, code, status, "referenceType", "referenceId", "totalDebit", "totalCredit", "createdAt"
FROM "JournalEntry"
ORDER BY id;
SELECT id, "journalEntryId", "accountId", debit, credit, description
FROM "JournalEntryLine"
ORDER BY id;
SELECT id, code, type, balance
FROM "Account"
WHERE id IN ('acc-hist-1200', 'acc-hist-4010')
ORDER BY id;
SELECT id, code, action, entity, "entityId", details
FROM "AuditLog"
WHERE entity = 'JournalEntry'
ORDER BY id;
SQL

  PRE_M7_CHECKSUM="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA -v m7_name="${M7_NAME}" <<'SQL'
SELECT checksum FROM "_prisma_migrations" WHERE migration_name = :'m7_name';
SQL
)"
  if [ "${PRE_M7_CHECKSUM}" != "${EXPECTED_HIST_M7_SHA}" ]; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Pre-upgrade recorded M7 checksum (${PRE_M7_CHECKSUM}) != authentic Revision 8 (${EXPECTED_HIST_M7_SHA})."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  # 5. Start current-release production container BEFORE applying forward migrations (M8-M10 / M9-M10)
  #    Must fail readiness (503) because required forward migrations are not yet applied.
  local host_port
  host_port="$(run_helper allocate-port)"
  docker run -d --name "${container_name}" --network "${NET_NAME}" \
    -p "127.0.0.1:${host_port}:8080" \
    -e NODE_ENV=production \
    -e PORT=8080 \
    -e "DATABASE_URL=${db_url}" \
    -e "MFA_ENCRYPTION_KEY=${MFA_KEY_RUNTIME}" -e "JWT_SECRET=${JWT_SECRET_RUNTIME}" \
    -e "CRON_SECRET=${CRON_SECRET_RUNTIME}" \
    -e ZATCA_SIMULATION_MODE=true \
    "${APP_IMAGE_TAG}" >/dev/null

  wait_for_http_status "http://127.0.0.1:${host_port}/health" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/hist-${label}-health.json"
  wait_for_http_status "http://127.0.0.1:${host_port}/ready" "503" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/hist-${label}-ready-before.json"
  echo "OK (${label}): Pre-upgrade /ready returned HTTP 503 as required before forward migrations."

  # 6. Transition to current release using current image's locked Prisma CLI (NO migrate resolve, NO checksum overwrite!)
  docker run --rm --network "${NET_NAME}" \
    -e "DATABASE_URL=${db_url}" \
    --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema prisma/schema.prisma \
    2>&1 | tee "${ARTIFACTS_DIR}/hist-${label}-upgrade-deploy.log"

  # 7. Verify history preservation (authentic M7 checksum NOT overwritten!), data preservation,
  #    expected statuses/references/balances/discrepancy audits, unique index, and /ready = 200
  POST_M7_CHECKSUM="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA -v m7_name="${M7_NAME}" <<'SQL'
SELECT checksum FROM "_prisma_migrations" WHERE migration_name = :'m7_name';
SQL
)"
  if [ "${POST_M7_CHECKSUM}" != "${EXPECTED_HIST_M7_SHA}" ]; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Post-upgrade recorded M7 checksum changed unexpectedly (${POST_M7_CHECKSUM}). History must be preserved untouched."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  POST_MIG_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
SQL
)"
  if [ "${POST_MIG_COUNT}" != "${EXPECTED_MIGRATION_COUNT}" ]; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Expected ${EXPECTED_MIGRATION_COUNT} applied migrations after ${label} upgrade, got ${POST_MIG_COUNT}."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  POST_JE_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "JournalEntry" WHERE id IN ('jv-hist-100', 'jv-hist-250');
SQL
)"
  POST_JEL_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-hist-100', 'jv-hist-250');
SQL
)"
  POST_CLIENT_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "Client" WHERE id = 'cli-hist-001';
SQL
)"
  POST_AUDIT_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "AuditLog" WHERE entity = 'JournalEntry' AND action IN ('DISCREPANCY_FLAGGED', 'QUARANTINE_REVIEW');
SQL
)"
  POST_JE_STATES="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT id || '|' || status || '|' || COALESCE("referenceType", '') || '|' || COALESCE("referenceId", '')
FROM "JournalEntry"
WHERE id IN ('jv-hist-100', 'jv-hist-250')
ORDER BY id;
SQL
)"
  POST_BALANCES="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT id || '|' || ROUND(balance::numeric, 2)::text
FROM "Account"
WHERE id IN ('acc-hist-1200', 'acc-hist-4010')
ORDER BY id;
SQL
)"
  POST_IDX_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';
SQL
)"
  if [ "${POST_JE_COUNT}" != "2" ] || [ "${POST_JEL_COUNT}" != "4" ] || [ "${POST_CLIENT_COUNT}" != "1" ] || [ "${POST_AUDIT_COUNT}" -lt 1 ] || [ "${POST_IDX_COUNT}" != "1" ]; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Data preservation invariant failed after ${label} upgrade (journals=${POST_JE_COUNT}, lines=${POST_JEL_COUNT}, clients=${POST_CLIENT_COUNT}, audits=${POST_AUDIT_COUNT}, uniqueIdx=${POST_IDX_COUNT})."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi
  if ! printf '%s\n' "${POST_JE_STATES}" | grep -qx 'jv-hist-100|POSTED|INVOICE|inv-hist-conflict-1' || \
     ! printf '%s\n' "${POST_JE_STATES}" | grep -qx 'jv-hist-250|DISCREPANCY_REVIEW|DISCREPANCY_INVOICE|inv-hist-conflict-1'; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Unexpected post-upgrade journal statuses/references for ${label}: ${POST_JE_STATES}"
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi
  if ! printf '%s\n' "${POST_BALANCES}" | grep -qx 'acc-hist-1200|100.00' || \
     ! printf '%s\n' "${POST_BALANCES}" | grep -qx 'acc-hist-4010|100.00'; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Unexpected post-upgrade account balances for ${label}: ${POST_BALANCES}"
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" <<'SQL' \
    | tee "${ARTIFACTS_DIR}/hist-${label}-post-upgrade-migrations.txt"
SELECT migration_name, checksum, finished_at IS NOT NULL AS finished
FROM "_prisma_migrations"
ORDER BY migration_name;
SQL

  docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" <<'SQL' \
    | tee "${ARTIFACTS_DIR}/hist-${label}-post-upgrade-data.txt"
SELECT id, code, name, status FROM "Client" ORDER BY id;
SELECT id, code, status, "referenceType", "referenceId", "totalDebit", "totalCredit", "createdAt"
FROM "JournalEntry"
ORDER BY id;
SELECT id, "journalEntryId", "accountId", debit, credit, description
FROM "JournalEntryLine"
ORDER BY id;
SELECT id, code, type, balance
FROM "Account"
WHERE id IN ('acc-hist-1200', 'acc-hist-4010')
ORDER BY id;
SELECT id, code, action, entity, "entityId", details
FROM "AuditLog"
WHERE entity = 'JournalEntry'
ORDER BY id;
SQL

  # 8. Verify /ready transitions to HTTP 200
  wait_for_http_status "http://127.0.0.1:${host_port}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/hist-${label}-ready-after.json"
  grep -q '"ready"' "${ARTIFACTS_DIR}/hist-${label}-ready-after.json"
  grep -q '"inventoryValid":true' "${ARTIFACTS_DIR}/hist-${label}-ready-after.json"
  grep -q '"migrationsPending":false' "${ARTIFACTS_DIR}/hist-${label}-ready-after.json"

  # 9. Repeat prisma migrate deploy and confirm zero migrations applied AND zero duplicated journals/lines/audits
  docker run --rm --network "${NET_NAME}" \
    -e "DATABASE_URL=${db_url}" \
    --entrypoint /app/node_modules/.bin/prisma "${APP_IMAGE_TAG}" migrate deploy --schema prisma/schema.prisma \
    2>&1 | tee "${ARTIFACTS_DIR}/hist-${label}-upgrade-redeploy.log"

  if ! grep -qi "No pending migrations to apply" "${ARTIFACTS_DIR}/hist-${label}-upgrade-redeploy.log"; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Repeated prisma migrate deploy after ${label} upgrade did not report zero pending migrations."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  REDEPLOY_JE_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "JournalEntry" WHERE id IN ('jv-hist-100', 'jv-hist-250');
SQL
)"
  REDEPLOY_JEL_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-hist-100', 'jv-hist-250');
SQL
)"
  REDEPLOY_AUDIT_COUNT="$(docker exec -i "${PG_CONTAINER}" psql -v ON_ERROR_STOP=1 -U gcm -d "${db_name}" -tA <<'SQL'
SELECT COUNT(*) FROM "AuditLog" WHERE entity = 'JournalEntry' AND action IN ('DISCREPANCY_FLAGGED', 'QUARANTINE_REVIEW');
SQL
)"
  if [ "${REDEPLOY_JE_COUNT}" != "${POST_JE_COUNT}" ] || [ "${REDEPLOY_JEL_COUNT}" != "${POST_JEL_COUNT}" ] || [ "${REDEPLOY_AUDIT_COUNT}" != "${POST_AUDIT_COUNT}" ]; then
    GATE2_STATUS="FAIL"
    GATE2_DETAIL="Repeated deployment altered record counts for ${label} (journals ${POST_JE_COUNT}->${REDEPLOY_JE_COUNT}, lines ${POST_JEL_COUNT}->${REDEPLOY_JEL_COUNT}, audits ${POST_AUDIT_COUNT}->${REDEPLOY_AUDIT_COUNT})."
    echo "ERROR (Gate 2): ${GATE2_DETAIL}" >&2
    exit 1
  fi

  wait_for_http_status "http://127.0.0.1:${host_port}/ready" "200" "${READINESS_TIMEOUT_SECS}" "${ARTIFACTS_DIR}/hist-${label}-ready-after-redeploy.json"
  grep -q '"ready"' "${ARTIFACTS_DIR}/hist-${label}-ready-after-redeploy.json"

  echo "OK (${label}): Historical upgrade rehearsal PASSED with recorded M7 checksum preserved (${POST_M7_CHECKSUM}) and zero duplication on repeat deploy."
}

rehearse_historical_upgrade "m7_to_m10" "m1_to_m7_historical" "${APP_HIST_M7_CONTAINER}"
GATE2_M7_TO_M10_STATUS="PASS"
rehearse_historical_upgrade "m8_to_m10" "m1_to_m8_historical" "${APP_HIST_M8_CONTAINER}"
GATE2_M8_TO_M10_STATUS="PASS"

GATE2_STATUS="PASS"
GATE2_DETAIL="Authentic Revision 8 M7 upgrade rehearsals (m7->m10 and m8->m10) passed on native PostgreSQL with history, clients, journals, lines, balances, discrepancy audits, /ready 503->200, and zero-duplication idempotent redeploy verified."
echo "OK: Gate 1 and Gate 2 PASSED."
