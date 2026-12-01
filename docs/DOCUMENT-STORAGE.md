# Durable document storage and operational handover

Implementation baseline: `60b2ca9`. This pass implements E05's storage code and closes the entity-list personnel authorization gap. **E05 remains a release gate until live GCS access, multi-instance operation, migration and recovery are verified in the authorized environment.** Local tests use disposable databases/files and a mocked GCS client; no live bucket or production data was used.

## Upload and retrieval workflow

1. Authenticate the caller and check document/module/personnel-domain authority. A manpower specialist cannot list or download company employee dossiers through direct IDs or entity-specific routes.
2. Validate file bytes, canonical Base64, name, owner, optional access expiry and the 10 MiB limit. Project codes resolve to actual project IDs. Ownerless uploads and nonexistent project references are rejected.
3. Store bytes through the configured provider. Production writes require private Google Cloud Storage; cloud failure never falls back to local disk. Development and explicitly enabled ephemeral previews may use local files.
4. Register the Document, optional ProjectDocument mirror and upload audit in one database transaction. Registration failure attempts compensation of the staged object. If compensation fails, the unreferenced object requires operator review; no download record is published.
5. Return authenticated ERP endpoints. File paths, bucket names, object keys and generations are not exposed in API document metadata. The old placeholder cloud download URL is no longer returned by the document endpoint.
6. On raw download, recheck live role, actual personnel domain and access expiry; retrieve the stored version and verify byte count/SHA-256 when recorded. GCS transport validation uses CRC32C. Missing or corrupt bytes fail explicitly. Responses use attachment disposition, private/no-store and nosniff.

An omitted expiry now means no automatic access expiry. Previously, a new upload expired after 24 hours. Existing expiry values are preserved; updating only a name does not clear an expiry. Explicit YYYY-MM-DD expiry ends at 23:59:59.999 UTC on that date. Expiry controls access, not physical deletion or the organization's legal retention policy.

GCS object keys contain random UUIDs rather than employee names or project titles. Uploads use create-only generation preconditions; persisted references identify an exact object generation. Another app instance uses the same DB reference and bucket rather than an instance-local file. This follows Google's [request-precondition model](https://docs.cloud.google.com/storage/docs/request-preconditions) and the official [Node.js storage client](https://github.com/googleapis/nodejs-storage/blob/main/src/file.ts).

## Configuration and identity

- `GCS_BUCKET_NAME`: existing private bucket dedicated to the application's document records. The template placeholder is rejected.
- `DOCUMENT_STORAGE_PROVIDER=gcs`: required production behavior, also the default when NODE_ENV=production without explicit ephemeral preview. Setting filesystem in ordinary production fails writes/readiness configuration checks.
- `DOCUMENT_STORAGE_PROVIDER=filesystem`: optional development override; default outside production. Never use an ephemeral instance disk as a durability claim.
- `DOCUMENT_LOCAL_ROOT`: optional development/legacy migration root; defaults to `uploads/documents` below the app directory. Local reads/deletes reject out-of-root paths and file symlinks.
- Authentication: the official Google client uses the runtime's Application Default Credentials. Attach the intended service identity to the runtime; do not paste keys into source, the frontend or API requests. Limit object permissions to the intended bucket. Upload, read and cleanup need the corresponding object permissions.
- Keep the bucket private with public access blocked and the approved IAM configuration. No public signed bucket URL is needed for the implemented download path; requests go through ERP authorization.
- File size: 1 byte–10 MiB. The document JSON parser permits Base64 overhead after authentication; other API routes keep their existing parser limits. Invalid JSON yields 400, oversized requests 413.

The production-check command validates provider configuration, not live IAM, bucket residency, retention, lifecycle, encryption-key administration, disaster recovery or malware scanning. Those require deployment evidence and approved organizational policies. The current implementation does not scan file contents for malware or apply a legal hold workflow.

## Deletion and failed cleanup

Deletion uses existing document metadata as a durable pending marker; no migration is required.

1. Check deletion authority and actual record access. Atomically mark deletion pending, remove source-linked project mirrors and write DELETE_REQUESTED audit before touching bytes.
2. Pending records disappear from ordinary lists, direct detail and download endpoints. Bytes may still exist privately while cleanup is pending.
3. Delete the exact stored object generation (or local file). If storage rejects cleanup, return HTTP 202 with deletionPending=true. The row retains its private reference and audit for retry. No claim of permanent erasure is made.
4. After cleanup, delete the document row and audit in one transaction. If this final transaction fails, the pending row stays hidden and retry can complete safely even if bytes are already gone.

Authorized document-deletion operators can open Documents → **Pending storage cleanup** and retry. API equivalent: `GET /api/documents?deletionState=PENDING`, then `DELETE /api/documents/:id`. Every retry checks current permissions. There is no automatic background deletion worker in this pass. Storage retention holds can intentionally keep cleanup pending; do not bypass approved retention settings to clear the queue.

Project mirrors are removed only when their URL is the canonical download endpoint of this document. Arbitrary external links cannot be proven to belong to the same document and are not deleted automatically.

## Existing local files: migration

Back up the database and source files first. Run the tool on a trusted operator host/job that can access the original files under the configured root and, for apply, the intended bucket with its approved identity.

```bash
# Read-only inventory: validates source bytes and reports missing/corrupt files.
npx tsx scripts/migrate-document-storage.ts

# After reviewing the inventory, configure durable storage and copy.
DOCUMENT_STORAGE_PROVIDER=gcs GCS_BUCKET_NAME=<approved-private-bucket> \
  npx tsx scripts/migrate-document-storage.ts --apply
```

The default is dry-run. Apply reads source bytes, writes a generation-bound object, and atomically replaces only the unchanged source metadata with a STORAGE_MIGRATED audit record. A concurrent migration or deletion marker prevents overwriting the newer state. Database/audit failure attempts to remove the staged object while retaining the original row and source file. Already-durable records are skipped, making repeat execution safe for completed records.

**Original local files are never deleted by this tool.** Verify downloads from a second app instance and complete recovery/retention review before any separate source-file cleanup. Missing legacy bytes are reported; metadata or a mock URL cannot recreate a lost file. Legacy metadata outside the allowed root requires a reviewed mount/mapping, not arbitrary filesystem access. Exit 1 indicates missing/failed records or configuration failure; retain the summary and operator evidence.

A cloud write that succeeds without a verifiable generation response may leave an unreferenced object. The service logs its random key for operator review. Do not bulk-delete bucket objects by age without reconciling references, generations, pending cleanups, retention and backups.

## Verification and remaining gate

Local coverage includes:

- Provider policy, local round-trip, SHA/size corruption, path/symlink rejection, missing legacy bytes and no local fallback on cloud failure.
- Mocked GCS cross-instance retrieval, generation-bound reads/deletes and replacement-generation protection.
- Real HTTP owner/domain restrictions, Base64/size/date checks, project binding, immutable ownership, pending deletion/retry, transactional audit failures and upload compensation.
- Legacy migration dry-run, copy/audit, retained originals, repeat execution, rollback and concurrent deletion.
- Built server: unauthorized/malformed JSON behavior and an upload/download above the old 100KB body limit through actual authentication/parser middleware.
- Broader role, report masking, token, HR isolation and security regressions; exact counts in the current verification report.

Required live acceptance: configure the real private bucket and service identity; upload through one instance and download through another/replacement instance; verify denied access and integrity; simulate storage denial and retry; migrate a backed-up sample; rehearse database plus object recovery and retention. Record bucket configuration and results against the release SHA. Browser UI/PDF, native PostgreSQL and Financial Controller gates remain separate and open.
