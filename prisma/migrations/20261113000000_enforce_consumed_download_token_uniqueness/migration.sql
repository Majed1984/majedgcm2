-- Migration: 20261113000000_enforce_consumed_download_token_uniqueness
-- Forward Migration: Enforce ConsumedDownloadToken Catalog Uniqueness & Repair Pre-Existing Non-Unique M9 Installations (N04 / R11 / R21 / R17 / R20)
-- Gulf Contracting & Manpower Co. (AMOAGC) — GCM Smart ERP3
--
-- Why this separately numbered migration exists:
-- Databases that already recorded an earlier variant of Migration 9 (20261112000000_consumed_download_token_forward_fix)
-- in "_prisma_migrations" skip in-place edits to Migration 9 during `prisma migrate deploy`, which could leave a
-- pre-existing non-unique "ConsumedDownloadToken_jti_key" index un-repaired. This forward migration runs on all
-- installations (fresh, upgraded from M8, or upgraded from any recorded M9 variant) to verify and repair the actual
-- PostgreSQL catalog index definitions, preserve unexpired token records, and fail clearly if the schema cannot be repaired safely.

-- 1. Verify that if a relation named "ConsumedDownloadToken" already exists in current_schema(), it is a regular base table (relkind = 'r').
DO $$
DECLARE
  v_schema TEXT := current_schema();
  v_relkind "char";
BEGIN
  IF v_schema IS NULL OR v_schema = '' THEN
    RAISE EXCEPTION 'ConsumedDownloadToken migration failed: No active schema in search_path (current_schema() is NULL).';
  END IF;

  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE ns.nspname = v_schema
    AND c.relname = 'ConsumedDownloadToken';

  IF v_relkind IS NOT NULL AND v_relkind <> 'r' THEN
    RAISE EXCEPTION 'ConsumedDownloadToken migration failed in schema "%": relation "ConsumedDownloadToken" has unsupported relkind "%" (expected regular table "r"). Cannot repair safely.', v_schema, v_relkind;
  END IF;
END $$;

-- 2. Create table in active schema according to prisma/schema.prisma contract if it does not exist
CREATE TABLE IF NOT EXISTS "ConsumedDownloadToken" (
    "id" TEXT NOT NULL,
    "jti" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumedDownloadToken_pkey" PRIMARY KEY ("id")
);

-- 3. Validate active schema (current_schema()), required columns, types, nullability, defaults, and primary key.
--    Preserve existing unexpired token records and legacy token blocks through expiry; fail clearly if unrepairable.
DO $$
DECLARE
  v_schema TEXT := current_schema();
  v_id_type TEXT;
  v_id_nullable TEXT;
  v_jti_type TEXT;
  v_jti_nullable TEXT;
  v_scope_type TEXT;
  v_scope_nullable TEXT;
  v_user_type TEXT;
  v_user_nullable TEXT;
  v_exp_type TEXT;
  v_exp_nullable TEXT;
  v_consumed_type TEXT;
  v_consumed_nullable TEXT;
  v_consumed_default TEXT;
  v_pk_name TEXT;
  v_pk_col TEXT;
  v_pk_attnum INT;
  v_incompatible BOOLEAN := FALSE;
  v_incompatibility_reason TEXT := '';
  v_unidentifiable_rows INT := 0;
  v_backup_table TEXT := 'ConsumedDownloadToken_legacy_backup';
  v_suffix TEXT;
BEGIN
  SELECT data_type, is_nullable INTO v_id_type, v_id_nullable
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'id';

  SELECT data_type, is_nullable INTO v_jti_type, v_jti_nullable
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'jti';

  SELECT data_type, is_nullable INTO v_scope_type, v_scope_nullable
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'scope';

  SELECT data_type, is_nullable INTO v_user_type, v_user_nullable
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'userId';

  SELECT data_type, is_nullable INTO v_exp_type, v_exp_nullable
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'expiresAt';

  SELECT data_type, is_nullable, column_default INTO v_consumed_type, v_consumed_nullable, v_consumed_default
  FROM information_schema.columns
  WHERE table_schema = v_schema AND table_name = 'ConsumedDownloadToken' AND column_name = 'consumedAt';

  IF v_id_type IS NULL THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Missing required primary key column (id)';
  ELSIF v_id_type NOT IN ('text', 'character varying') THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column id: ' || v_id_type;
  ELSIF v_jti_type IS NULL THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Missing critical cryptographic token identifier column (jti)';
  ELSIF v_jti_type NOT IN ('text', 'character varying') THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column jti: ' || v_jti_type;
  ELSIF v_scope_type IS NOT NULL AND v_scope_type NOT IN ('text', 'character varying') THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column scope: ' || v_scope_type;
  ELSIF v_user_type IS NOT NULL AND v_user_type NOT IN ('text', 'character varying') THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column userId: ' || v_user_type;
  ELSIF v_exp_type IS NOT NULL AND v_exp_type NOT LIKE 'timestamp%' THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column expiresAt: ' || v_exp_type;
  ELSIF v_consumed_type IS NOT NULL AND v_consumed_type NOT LIKE 'timestamp%' THEN
    v_incompatible := TRUE;
    v_incompatibility_reason := 'Incompatible data type for column consumedAt: ' || v_consumed_type;
  END IF;

  IF v_incompatible THEN
    -- Before attempting legacy table quarantine & migration, verify that every existing row carries an extractable token identifier.
    -- If rows exist without any usable token identifier (jti, token, tokenId, token_id, or id), fail clearly rather than losing token enforcement.
    EXECUTE format($chk$
      SELECT COUNT(*)
      FROM (
        SELECT to_jsonb(t.*) AS jb
        FROM %I."ConsumedDownloadToken" t
      ) b
      WHERE COALESCE(
        NULLIF(b.jb->>'jti', ''),
        NULLIF(b.jb->>'token', ''),
        NULLIF(b.jb->>'tokenId', ''),
        NULLIF(b.jb->>'token_id', ''),
        NULLIF(b.jb->>'id', '')
      ) IS NULL
    $chk$, v_schema) INTO v_unidentifiable_rows;

    IF v_unidentifiable_rows > 0 THEN
      RAISE EXCEPTION 'ConsumedDownloadToken migration failed in schema "%": incompatible schema (%) contains % row(s) without any usable token identifier (jti/token/tokenId/id). Cannot repair safely without losing token enforcement.', v_schema, v_incompatibility_reason, v_unidentifiable_rows;
    END IF;

    RAISE WARNING 'ConsumedDownloadToken schema mismatch detected in schema %: %. Preserving existing records and blocking legacy tokens through expiry.', v_schema, v_incompatibility_reason;

    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = v_schema AND table_name = 'AuditLog'
    ) THEN
      INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
      VALUES (
        'audit-token-mismatch-' || md5(NOW()::text || random()::text),
        'AUD-TOKEN-MISMATCH-' || SUBSTRING(md5(random()::text) FROM 1 FOR 8),
        'SCHEMA_MISMATCH_QUARANTINE',
        'ConsumedDownloadToken',
        'TABLE_ConsumedDownloadToken',
        'Existing ConsumedDownloadToken schema in ' || v_schema || ' was incompatible (' || v_incompatibility_reason || '). Preserved existing records into backup table and carried forward active token blocks [User: SYSTEM_MIGRATION]',
        NOW()
      );
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = v_schema AND table_name = v_backup_table
    ) THEN
      v_suffix := SUBSTRING(md5(clock_timestamp()::text || random()::text) FROM 1 FOR 8);
      v_backup_table := 'ConsumedDownloadToken_legacy_backup_' || v_suffix;
    END IF;

    EXECUTE format('ALTER TABLE %I.%I RENAME TO %I', v_schema, 'ConsumedDownloadToken', v_backup_table);
    EXECUTE format('ALTER INDEX IF EXISTS %I.%I RENAME TO %I', v_schema, 'ConsumedDownloadToken_pkey', v_backup_table || '_pkey');
    EXECUTE format('ALTER INDEX IF EXISTS %I.%I RENAME TO %I', v_schema, 'ConsumedDownloadToken_jti_key', v_backup_table || '_jti_key');
    EXECUTE format('ALTER INDEX IF EXISTS %I.%I RENAME TO %I', v_schema, 'ConsumedDownloadToken_expiresAt_idx', v_backup_table || '_expiresAt_idx');

    CREATE TABLE "ConsumedDownloadToken" (
        "id" TEXT NOT NULL,
        "jti" TEXT NOT NULL,
        "scope" TEXT NOT NULL,
        "userId" TEXT,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "ConsumedDownloadToken_pkey" PRIMARY KEY ("id")
    );

    EXECUTE format($dyn$
      INSERT INTO %I."ConsumedDownloadToken" ("id", "jti", "scope", "userId", "expiresAt", "consumedAt")
      SELECT
        COALESCE(
          NULLIF(b.jb->>'id', ''),
          'legacy-token-' || md5(COALESCE(b.jb->>'jti', b.jb->>'token', b.jb->>'tokenId', b.jb->>'token_id', b.jb::text) || '-' || b.rn::text)
        ) AS "id",
        COALESCE(
          NULLIF(b.jb->>'jti', ''),
          NULLIF(b.jb->>'token', ''),
          NULLIF(b.jb->>'tokenId', ''),
          NULLIF(b.jb->>'token_id', ''),
          NULLIF(b.jb->>'id', '')
        ) AS "jti",
        COALESCE(
          NULLIF(b.jb->>'scope', ''),
          NULLIF(b.jb->>'resourcePath', ''),
          NULLIF(b.jb->>'path', ''),
          'legacy_unscoped'
        ) AS "scope",
        NULLIF(COALESCE(b.jb->>'userId', b.jb->>'user_id'), '') AS "userId",
        COALESCE(
          CASE
            WHEN (b.jb->>'expiresAt') IS NOT NULL AND (b.jb->>'expiresAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            THEN (b.jb->>'expiresAt')::timestamp(3)
            WHEN (b.jb->>'expires_at') IS NOT NULL AND (b.jb->>'expires_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            THEN (b.jb->>'expires_at')::timestamp(3)
            ELSE NULL
          END,
          CURRENT_TIMESTAMP::timestamp(3) + INTERVAL '1 hour'
        ) AS "expiresAt",
        COALESCE(
          CASE
            WHEN (b.jb->>'consumedAt') IS NOT NULL AND (b.jb->>'consumedAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            THEN (b.jb->>'consumedAt')::timestamp(3)
            WHEN (b.jb->>'consumed_at') IS NOT NULL AND (b.jb->>'consumed_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
            THEN (b.jb->>'consumed_at')::timestamp(3)
            ELSE NULL
          END,
          CURRENT_TIMESTAMP::timestamp(3)
        ) AS "consumedAt"
      FROM (
        SELECT to_jsonb(t.*) AS jb, ROW_NUMBER() OVER () AS rn
        FROM %I.%I t
      ) b
    $dyn$, v_schema, v_schema, v_backup_table);
  ELSE
    -- Table has compatible id and jti columns. Ensure all columns, types, nullability, defaults, and PK match contract.
    UPDATE "ConsumedDownloadToken"
    SET "id" = 'legacy-id-' || md5(COALESCE("jti", '') || '-' || clock_timestamp()::text || '-' || random()::text)
    WHERE "id" IS NULL OR "id" = '';

    IF v_id_type = 'character varying' THEN
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "id" TYPE TEXT USING "id"::TEXT;
    END IF;
    IF v_id_nullable = 'YES' THEN
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "id" SET NOT NULL;
    END IF;

    UPDATE "ConsumedDownloadToken"
    SET "jti" = 'legacy-jti-' || "id"
    WHERE "jti" IS NULL OR "jti" = '';

    IF v_jti_type = 'character varying' THEN
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "jti" TYPE TEXT USING "jti"::TEXT;
    END IF;
    IF v_jti_nullable = 'YES' THEN
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "jti" SET NOT NULL;
    END IF;

    IF v_scope_type IS NULL THEN
      ALTER TABLE "ConsumedDownloadToken" ADD COLUMN "scope" TEXT;
      UPDATE "ConsumedDownloadToken" SET "scope" = 'legacy_unscoped' WHERE "scope" IS NULL;
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "scope" SET NOT NULL;
    ELSE
      IF v_scope_type = 'character varying' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "scope" TYPE TEXT USING "scope"::TEXT;
      END IF;
      UPDATE "ConsumedDownloadToken" SET "scope" = 'legacy_unscoped' WHERE "scope" IS NULL;
      IF v_scope_nullable = 'YES' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "scope" SET NOT NULL;
      END IF;
    END IF;

    IF v_user_type IS NULL THEN
      ALTER TABLE "ConsumedDownloadToken" ADD COLUMN "userId" TEXT;
    ELSE
      IF v_user_type = 'character varying' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "userId" TYPE TEXT USING "userId"::TEXT;
      END IF;
      IF v_user_nullable = 'NO' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "userId" DROP NOT NULL;
      END IF;
    END IF;

    IF v_exp_type IS NULL THEN
      ALTER TABLE "ConsumedDownloadToken" ADD COLUMN "expiresAt" TIMESTAMP(3);
      UPDATE "ConsumedDownloadToken" SET "expiresAt" = CURRENT_TIMESTAMP::timestamp(3) + INTERVAL '1 hour' WHERE "expiresAt" IS NULL;
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "expiresAt" SET NOT NULL;
    ELSE
      UPDATE "ConsumedDownloadToken" SET "expiresAt" = CURRENT_TIMESTAMP::timestamp(3) + INTERVAL '1 hour' WHERE "expiresAt" IS NULL;
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "expiresAt" TYPE TIMESTAMP(3) USING "expiresAt"::timestamp(3);
      IF v_exp_nullable = 'YES' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "expiresAt" SET NOT NULL;
      END IF;
    END IF;

    IF v_consumed_type IS NULL THEN
      ALTER TABLE "ConsumedDownloadToken" ADD COLUMN "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
    ELSE
      UPDATE "ConsumedDownloadToken" SET "consumedAt" = CURRENT_TIMESTAMP::timestamp(3) WHERE "consumedAt" IS NULL;
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "consumedAt" TYPE TIMESTAMP(3) USING "consumedAt"::timestamp(3);
      ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "consumedAt" SET DEFAULT CURRENT_TIMESTAMP;
      IF v_consumed_nullable = 'YES' THEN
        ALTER TABLE "ConsumedDownloadToken" ALTER COLUMN "consumedAt" SET NOT NULL;
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM "ConsumedDownloadToken" GROUP BY "id" HAVING COUNT(*) > 1
    ) THEN
      WITH ranked_ids AS (
        SELECT ctid, "id", ROW_NUMBER() OVER (PARTITION BY "id" ORDER BY "consumedAt" ASC) AS rn
        FROM "ConsumedDownloadToken"
      )
      UPDATE "ConsumedDownloadToken" t
      SET "id" = t."id" || '_pkdup_' || ranked_ids.rn::text
      FROM ranked_ids
      WHERE t.ctid = ranked_ids.ctid AND ranked_ids.rn > 1;
    END IF;

    SELECT c.conname, a.attname, array_length(c.conkey, 1)
    INTO v_pk_name, v_pk_col, v_pk_attnum
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    LEFT JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = c.conkey[1]
    WHERE ns.nspname = v_schema
      AND tbl.relname = 'ConsumedDownloadToken'
      AND c.contype = 'p';

    IF v_pk_name IS NULL THEN
      ALTER TABLE "ConsumedDownloadToken" ADD CONSTRAINT "ConsumedDownloadToken_pkey" PRIMARY KEY ("id");
    ELSIF v_pk_col <> 'id' OR v_pk_attnum <> 1 THEN
      EXECUTE format('ALTER TABLE %I."ConsumedDownloadToken" DROP CONSTRAINT %I', v_schema, v_pk_name);
      ALTER TABLE "ConsumedDownloadToken" ADD CONSTRAINT "ConsumedDownloadToken_pkey" PRIMARY KEY ("id");
    ELSIF v_pk_name <> 'ConsumedDownloadToken_pkey' THEN
      EXECUTE format('ALTER TABLE %I."ConsumedDownloadToken" RENAME CONSTRAINT %I TO "ConsumedDownloadToken_pkey"', v_schema, v_pk_name);
    END IF;
  END IF;
END $$;

-- 4. Deduplicate jti values while keeping the canonical token record blocked through the maximum expiresAt,
--    and resolving any collisions when suffixing duplicate rows.
DO $$
DECLARE
  v_dup RECORD;
  v_candidate_jti TEXT;
  v_attempt INT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ConsumedDownloadToken" GROUP BY "jti" HAVING COUNT(*) > 1
  ) THEN
    WITH jti_max_exp AS (
      SELECT "jti", MAX("expiresAt") AS max_expires_at
      FROM "ConsumedDownloadToken"
      GROUP BY "jti"
      HAVING COUNT(*) > 1
    ),
    canonical_row AS (
      SELECT "id", "jti",
             ROW_NUMBER() OVER (PARTITION BY "jti" ORDER BY "consumedAt" ASC, "id" ASC) AS rn
      FROM "ConsumedDownloadToken"
    )
    UPDATE "ConsumedDownloadToken" t
    SET "expiresAt" = jti_max_exp.max_expires_at
    FROM canonical_row cr
    JOIN jti_max_exp ON jti_max_exp."jti" = cr."jti"
    WHERE t."id" = cr."id"
      AND cr.rn = 1
      AND t."expiresAt" < jti_max_exp.max_expires_at;

    FOR v_dup IN
      SELECT "id", "jti", rn
      FROM (
        SELECT "id", "jti",
               ROW_NUMBER() OVER (PARTITION BY "jti" ORDER BY "consumedAt" ASC, "id" ASC) AS rn
        FROM "ConsumedDownloadToken"
      ) ranked
      WHERE ranked.rn > 1
      ORDER BY "jti", rn
    LOOP
      v_candidate_jti := v_dup."jti" || '_dup_' || v_dup."id";
      v_attempt := 1;
      WHILE EXISTS (
        SELECT 1 FROM "ConsumedDownloadToken" WHERE "jti" = v_candidate_jti AND "id" <> v_dup."id"
      ) LOOP
        v_attempt := v_attempt + 1;
        v_candidate_jti := v_dup."jti" || '_dup_' || v_dup."id" || '_' || v_attempt::text;
      END LOOP;

      UPDATE "ConsumedDownloadToken"
      SET "jti" = v_candidate_jti
      WHERE "id" = v_dup."id";
    END LOOP;

    RAISE NOTICE 'Preserved all duplicate jti records with collision-safe suffixing before enforcing unique index.';
  END IF;
END $$;

-- 5. Inspect and enforce actual PostgreSQL index definitions on ConsumedDownloadToken in active schema:
--    - "ConsumedDownloadToken_jti_key" MUST be a valid, non-partial UNIQUE index on ("jti").
--    - "ConsumedDownloadToken_expiresAt_idx" MUST be a valid index on ("expiresAt").
DO $$
DECLARE
  v_schema TEXT := current_schema();
  v_jti_idx_exists BOOLEAN := FALSE;
  v_jti_idx_table TEXT;
  v_jti_idx_unique BOOLEAN := FALSE;
  v_jti_idx_valid BOOLEAN := FALSE;
  v_jti_idx_natts INT := 0;
  v_jti_idx_col TEXT;
  v_jti_idx_partial BOOLEAN := FALSE;
  v_jti_idx_expr BOOLEAN := FALSE;
  v_jti_is_con BOOLEAN := FALSE;

  v_exp_idx_exists BOOLEAN := FALSE;
  v_exp_idx_table TEXT;
  v_exp_idx_valid BOOLEAN := FALSE;
  v_exp_idx_natts INT := 0;
  v_exp_idx_col TEXT;
  v_exp_idx_partial BOOLEAN := FALSE;
  v_exp_idx_expr BOOLEAN := FALSE;
  v_exp_is_con BOOLEAN := FALSE;
BEGIN
  SELECT
    TRUE,
    tbl.relname,
    ix.indisunique,
    ix.indisvalid,
    ix.indnkeyatts,
    att.attname,
    (ix.indpred IS NOT NULL),
    (ix.indexprs IS NOT NULL),
    EXISTS (
      SELECT 1 FROM pg_constraint con
      WHERE con.conindid = idx.oid
    )
  INTO
    v_jti_idx_exists,
    v_jti_idx_table,
    v_jti_idx_unique,
    v_jti_idx_valid,
    v_jti_idx_natts,
    v_jti_idx_col,
    v_jti_idx_partial,
    v_jti_idx_expr,
    v_jti_is_con
  FROM pg_class idx
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  LEFT JOIN pg_index ix ON ix.indexrelid = idx.oid
  LEFT JOIN pg_class tbl ON tbl.oid = ix.indrelid
  LEFT JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
  WHERE ns.nspname = v_schema
    AND idx.relname = 'ConsumedDownloadToken_jti_key'
    AND idx.relkind = 'i';

  IF v_jti_idx_exists THEN
    IF v_jti_idx_table IS DISTINCT FROM 'ConsumedDownloadToken' THEN
      RAISE EXCEPTION 'Migration blocked: Index "ConsumedDownloadToken_jti_key" in schema "%" is attached to table "%" instead of "ConsumedDownloadToken".', v_schema, COALESCE(v_jti_idx_table, 'UNKNOWN');
    END IF;

    IF NOT v_jti_idx_unique
       OR NOT v_jti_idx_valid
       OR v_jti_idx_natts <> 1
       OR v_jti_idx_col IS DISTINCT FROM 'jti'
       OR v_jti_idx_partial
       OR v_jti_idx_expr
    THEN
      RAISE WARNING 'Repairing defective index "ConsumedDownloadToken_jti_key" in schema "%" (unique=%, valid=%, natts=%, col=%, partial=%, expr=%).',
        v_schema, v_jti_idx_unique, v_jti_idx_valid, v_jti_idx_natts, v_jti_idx_col, v_jti_idx_partial, v_jti_idx_expr;

      IF v_jti_is_con THEN
        EXECUTE format('ALTER TABLE %I."ConsumedDownloadToken" DROP CONSTRAINT IF EXISTS "ConsumedDownloadToken_jti_key"', v_schema);
      END IF;
      EXECUTE format('DROP INDEX IF EXISTS %I."ConsumedDownloadToken_jti_key"', v_schema);
      EXECUTE format('CREATE UNIQUE INDEX "ConsumedDownloadToken_jti_key" ON %I."ConsumedDownloadToken"("jti")', v_schema);
    END IF;
  ELSE
    EXECUTE format('CREATE UNIQUE INDEX "ConsumedDownloadToken_jti_key" ON %I."ConsumedDownloadToken"("jti")', v_schema);
  END IF;

  SELECT
    TRUE,
    tbl.relname,
    ix.indisvalid,
    ix.indnkeyatts,
    att.attname,
    (ix.indpred IS NOT NULL),
    (ix.indexprs IS NOT NULL),
    EXISTS (
      SELECT 1 FROM pg_constraint con
      WHERE con.conindid = idx.oid
    )
  INTO
    v_exp_idx_exists,
    v_exp_idx_table,
    v_exp_idx_valid,
    v_exp_idx_natts,
    v_exp_idx_col,
    v_exp_idx_partial,
    v_exp_idx_expr,
    v_exp_is_con
  FROM pg_class idx
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  LEFT JOIN pg_index ix ON ix.indexrelid = idx.oid
  LEFT JOIN pg_class tbl ON tbl.oid = ix.indrelid
  LEFT JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
  WHERE ns.nspname = v_schema
    AND idx.relname = 'ConsumedDownloadToken_expiresAt_idx'
    AND idx.relkind = 'i';

  IF v_exp_idx_exists THEN
    IF v_exp_idx_table IS DISTINCT FROM 'ConsumedDownloadToken' THEN
      RAISE EXCEPTION 'Migration blocked: Index "ConsumedDownloadToken_expiresAt_idx" in schema "%" is attached to table "%" instead of "ConsumedDownloadToken".', v_schema, COALESCE(v_exp_idx_table, 'UNKNOWN');
    END IF;

    IF NOT v_exp_idx_valid
       OR v_exp_idx_natts <> 1
       OR v_exp_idx_col IS DISTINCT FROM 'expiresAt'
       OR v_exp_idx_partial
       OR v_exp_idx_expr
    THEN
      RAISE WARNING 'Repairing defective index "ConsumedDownloadToken_expiresAt_idx" in schema "%" (valid=%, natts=%, col=%, partial=%, expr=%).',
        v_schema, v_exp_idx_valid, v_exp_idx_natts, v_exp_idx_col, v_exp_idx_partial, v_exp_idx_expr;

      IF v_exp_is_con THEN
        EXECUTE format('ALTER TABLE %I."ConsumedDownloadToken" DROP CONSTRAINT IF EXISTS "ConsumedDownloadToken_expiresAt_idx"', v_schema);
      END IF;
      EXECUTE format('DROP INDEX IF EXISTS %I."ConsumedDownloadToken_expiresAt_idx"', v_schema);
      EXECUTE format('CREATE INDEX "ConsumedDownloadToken_expiresAt_idx" ON %I."ConsumedDownloadToken"("expiresAt")', v_schema);
    END IF;
  ELSE
    EXECUTE format('CREATE INDEX "ConsumedDownloadToken_expiresAt_idx" ON %I."ConsumedDownloadToken"("expiresAt")', v_schema);
  END IF;
END $$;

-- 6. Post-migration verification gate: assert full schema, column, primary key, and index contract in active schema.
DO $$
DECLARE
  v_schema TEXT := current_schema();
  v_valid_jti_unique BOOLEAN := FALSE;
  v_valid_exp_idx BOOLEAN := FALSE;
  v_valid_pk BOOLEAN := FALSE;
  v_col_count INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_col_count
  FROM information_schema.columns
  WHERE table_schema = v_schema
    AND table_name = 'ConsumedDownloadToken'
    AND (
      (column_name = 'id' AND data_type = 'text' AND is_nullable = 'NO') OR
      (column_name = 'jti' AND data_type = 'text' AND is_nullable = 'NO') OR
      (column_name = 'scope' AND data_type = 'text' AND is_nullable = 'NO') OR
      (column_name = 'userId' AND data_type = 'text' AND is_nullable = 'YES') OR
      (column_name = 'expiresAt' AND data_type LIKE 'timestamp%' AND is_nullable = 'NO') OR
      (column_name = 'consumedAt' AND data_type LIKE 'timestamp%' AND is_nullable = 'NO' AND column_default IS NOT NULL)
    );

  IF v_col_count <> 6 THEN
    RAISE EXCEPTION 'ConsumedDownloadToken post-migration verification failed in schema "%": expected 6 validated contract columns, found %.', v_schema, v_col_count;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = c.conkey[1]
    WHERE ns.nspname = v_schema
      AND tbl.relname = 'ConsumedDownloadToken'
      AND c.contype = 'p'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'id'
  ) INTO v_valid_pk;

  IF NOT v_valid_pk THEN
    RAISE EXCEPTION 'ConsumedDownloadToken post-migration verification failed in schema "%": primary key on ("id") is missing or invalid.', v_schema;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_class idx
    JOIN pg_namespace ns ON ns.oid = idx.relnamespace
    JOIN pg_index ix ON ix.indexrelid = idx.oid
    JOIN pg_class tbl ON tbl.oid = ix.indrelid
    JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
    WHERE ns.nspname = v_schema
      AND tbl.relname = 'ConsumedDownloadToken'
      AND idx.relname = 'ConsumedDownloadToken_jti_key'
      AND ix.indisunique = TRUE
      AND ix.indisvalid = TRUE
      AND ix.indnkeyatts = 1
      AND att.attname = 'jti'
      AND ix.indpred IS NULL
      AND ix.indexprs IS NULL
  ) INTO v_valid_jti_unique;

  IF NOT v_valid_jti_unique THEN
    RAISE EXCEPTION 'ConsumedDownloadToken post-migration verification failed in schema "%": "ConsumedDownloadToken_jti_key" is not a valid UNIQUE index on ("jti").', v_schema;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_class idx
    JOIN pg_namespace ns ON ns.oid = idx.relnamespace
    JOIN pg_index ix ON ix.indexrelid = idx.oid
    JOIN pg_class tbl ON tbl.oid = ix.indrelid
    JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
    WHERE ns.nspname = v_schema
      AND tbl.relname = 'ConsumedDownloadToken'
      AND idx.relname = 'ConsumedDownloadToken_expiresAt_idx'
      AND ix.indisvalid = TRUE
      AND ix.indnkeyatts = 1
      AND att.attname = 'expiresAt'
      AND ix.indpred IS NULL
      AND ix.indexprs IS NULL
  ) INTO v_valid_exp_idx;

  IF NOT v_valid_exp_idx THEN
    RAISE EXCEPTION 'ConsumedDownloadToken post-migration verification failed in schema "%": "ConsumedDownloadToken_expiresAt_idx" is not a valid index on ("expiresAt").', v_schema;
  END IF;
END $$;
