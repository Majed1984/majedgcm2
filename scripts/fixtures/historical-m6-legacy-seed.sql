-- ==============================================================================
-- GCM Smart ERP3 — Disposable M6 Legacy State Reconstruction Fixture
-- ==============================================================================
-- SAFETY: Execute ONLY inside disposable native or simulated PostgreSQL test
-- databases after M1-M6 prerequisite migrations have been applied.
-- NEVER execute against any live, staging, or production database.
--
-- Schema alignment:
--   - "Account":   M1 columns ("id", "code", "name", "nameAr", "type",
--                  "category", "currency", "balance", "isActive", "createdAt").
--                  ("Account" has no "updatedAt" column.)
--   - "Client":    M1 + M6 columns ("id", "code", "name", "type", "email",
--                  "status", "createdAt", "updatedAt").
--   - "JournalEntry": M1 columns ("id", "code", "entryDate", "description",
--                  "referenceType", "referenceId", "status", "totalDebit",
--                  "totalCredit", "createdAt").
--                  ("JournalEntry" has no "entryNumber", "date", or "updatedAt".)
--   - "JournalEntryLine": M1 columns ("id", "journalEntryId", "accountId",
--                  "debit", "credit", "description").
--
-- Legacy state reconstruction:
--   M6 creates unique index "JournalEntry_referenceType_referenceId_key".
--   To reconstruct defective pre-M7 legacy data with conflicting POSTED
--   journals sharing ("referenceType", "referenceId") inside this disposable
--   test database, the unique index is deliberately dropped here prior to
--   inserting the conflicting legacy rows so the subsequent M7 migration can
--   be tested against real duplicate-reference conflict reconciliation and
--   re-creation of "JournalEntry_referenceType_referenceId_key".
-- ==============================================================================

BEGIN;

-- 1. Representative baseline Chart of Accounts rows (M1 schema)
INSERT INTO "Account" (
    "id",
    "code",
    "name",
    "nameAr",
    "type",
    "category",
    "currency",
    "balance",
    "isActive",
    "createdAt"
)
VALUES
    ('acc-hist-1200', '1200', 'Accounts Receivable', 'حسابات المدينين', 'ASSET', 'CURRENT_ASSETS', 'SAR', 350.00, true, TIMESTAMP '2026-05-01 09:00:00'),
    ('acc-hist-4010', '4010', 'Contracting Revenue', 'إيرادات المقاولات', 'REVENUE', 'REVENUE', 'SAR', 350.00, true, TIMESTAMP '2026-05-01 09:00:00')
ON CONFLICT ("id") DO NOTHING;

-- 2. Representative client record (M1 + M6 schema)
INSERT INTO "Client" (
    "id",
    "code",
    "name",
    "type",
    "email",
    "status",
    "createdAt",
    "updatedAt"
)
VALUES (
    'cli-hist-001',
    'CL-HIST-001',
    'Historical Upgrade Client',
    'CLIENT',
    'hist@yanbu.test',
    'ACTIVE',
    TIMESTAMP '2026-05-01 09:00:00',
    TIMESTAMP '2026-05-01 09:00:00'
)
ON CONFLICT ("id") DO NOTHING;

-- 3. Deliberately drop the M6 unique reference index ONLY in this disposable
--    test database to reconstruct unindexed pre-M7 duplicate-reference legacy data
DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";

-- 4. Seed two conflicting POSTED JournalEntry rows sharing ('INVOICE', 'inv-hist-conflict-1')
--    with disparate totals (SAR 100.00 vs SAR 250.00)
INSERT INTO "JournalEntry" (
    "id",
    "code",
    "entryDate",
    "description",
    "referenceType",
    "referenceId",
    "status",
    "totalDebit",
    "totalCredit",
    "createdAt"
)
VALUES
    ('jv-hist-100', 'JV-HIST-100', TIMESTAMP '2026-05-01 10:00:00', 'Legacy Posted Entry 100', 'INVOICE', 'inv-hist-conflict-1', 'POSTED', 100.00, 100.00, TIMESTAMP '2026-05-01 10:00:00'),
    ('jv-hist-250', 'JV-HIST-250', TIMESTAMP '2026-05-01 11:00:00', 'Legacy Conflicting Posted Entry 250', 'INVOICE', 'inv-hist-conflict-1', 'POSTED', 250.00, 250.00, TIMESTAMP '2026-05-01 11:00:00')
ON CONFLICT ("id") DO NOTHING;

-- 5. Seed balanced double-entry lines for both conflicting legacy journals
INSERT INTO "JournalEntryLine" (
    "id",
    "journalEntryId",
    "accountId",
    "debit",
    "credit",
    "description"
)
VALUES
    ('jel-hist-100-dr', 'jv-hist-100', 'acc-hist-1200', 100.00, 0.00, 'AR 100'),
    ('jel-hist-100-cr', 'jv-hist-100', 'acc-hist-4010', 0.00, 100.00, 'Rev 100'),
    ('jel-hist-250-dr', 'jv-hist-250', 'acc-hist-1200', 250.00, 0.00, 'AR 250'),
    ('jel-hist-250-cr', 'jv-hist-250', 'acc-hist-4010', 0.00, 250.00, 'Rev 250')
ON CONFLICT ("id") DO NOTHING;

COMMIT;
