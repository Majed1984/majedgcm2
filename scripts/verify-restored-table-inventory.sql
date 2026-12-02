-- Used only against disposable CI databases after the application has stopped.
-- Compare logical content, not physical PostgreSQL page layouts.
CREATE TEMP TABLE recovery_inventory (table_name TEXT, row_count BIGINT, content_digest TEXT);
DO $$
DECLARE r RECORD; total BIGINT; digest TEXT;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename LOOP
    EXECUTE format('SELECT count(*), md5(COALESCE(string_agg(to_jsonb(t)::text, chr(10) ORDER BY to_jsonb(t)::text), '''')) FROM %I.%I t', 'public', r.tablename) INTO total, digest;
    INSERT INTO recovery_inventory VALUES (r.tablename, total, digest);
  END LOOP;
END $$;
COPY (SELECT * FROM recovery_inventory ORDER BY table_name) TO STDOUT WITH CSV HEADER;
