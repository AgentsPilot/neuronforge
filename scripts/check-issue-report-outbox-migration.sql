-- 20261139 checker, ship drill step 6 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md section 6.4). Read-only, one SELECT
-- Run after 20261139 and before 20261140. It returns 19 rows. Rows 1 to 18 must say ok. Any FAIL row: stop, paste the
-- output back to TL and roll 20261139 back in the same sitting
-- Row 19 is information only, never a gate. ok means the outbox holds no row yet
-- Run it once BEFORE the paste too. Every row must read FAIL then, which proves this checker can fail
-- Catalog evidence only. Every lookup uses to_regclass or to_regprocedure, so nothing raises on the pre-apply state
-- Rows 14 to 16 assert SECURITY INVOKER (Barak 2026-11-29, SA 1.3 Q1), the fixed search_path and EXECUTE for service_role only
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_report_outbox') AS oid
),
fns AS (
  SELECT 'submit' AS name, pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') AS oid
  UNION ALL
  SELECT 'claim', pg_catalog.to_regprocedure('public.claim_due_issue_report_outbox(uuid, integer, text[])')
  UNION ALL
  SELECT 'reap', pg_catalog.to_regprocedure('public.reap_stale_issue_report_outbox(integer, integer)')
),
fn_ok AS (
  SELECT fns.name,
    fns.oid IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.oid = fns.oid AND NOT p.prosecdef AND p.provolatile = 'v'
        AND p.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[])
    AND pg_catalog.has_function_privilege('service_role', fns.oid, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', fns.oid, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', fns.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS acl
      WHERE p.oid = fns.oid AND acl.grantee = 0) AS passed
  FROM fns
),
expected_columns (name, type_name, not_null) AS (
  VALUES
    ('id', 'uuid', true),
    ('report_id', 'uuid', true),
    ('user_id', 'uuid', true),
    ('kind', 'text', true),
    ('status', 'text', true),
    ('idempotency_key', 'text', true),
    ('attempts', 'integer', true),
    ('claimed_by', 'uuid', false),
    ('claimed_at', 'timestamp with time zone', false),
    ('next_attempt_at', 'timestamp with time zone', false),
    ('error_message', 'text', false),
    ('skip_reason', 'text', false),
    ('external_ref', 'text', false),
    ('sent_at', 'timestamp with time zone', false),
    ('created_at', 'timestamp with time zone', true)
),
live_columns AS (
  SELECT att.attname::text AS name, pg_catalog.format_type(att.atttypid, att.atttypmod) AS type_name, att.attnotnull AS not_null
  FROM pg_catalog.pg_attribute AS att
  WHERE att.attrelid = (SELECT rel.oid FROM rel) AND att.attnum > 0 AND NOT att.attisdropped
),
live_defaults AS (
  SELECT att.attname::text AS name, pg_catalog.pg_get_expr(def.adbin, def.adrelid) AS expr
  FROM pg_catalog.pg_attrdef AS def
  JOIN pg_catalog.pg_attribute AS att ON att.attrelid = def.adrelid AND att.attnum = def.adnum
  WHERE def.adrelid = (SELECT rel.oid FROM rel)
),
checks AS (
  SELECT 1 AS ord, 'public.issue_report_outbox exists' AS check_name, (SELECT rel.oid FROM rel) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'exactly the 15 columns of the workplan, each with its type and nullability',
    (SELECT count(*) FROM live_columns) = 15
    AND (SELECT count(*) FROM live_columns AS lc JOIN expected_columns AS ec
          ON ec.name = lc.name AND ec.type_name = lc.type_name AND ec.not_null = lc.not_null) = 15
  UNION ALL
  SELECT 3, 'defaults: id gen_random_uuid(), status pending, attempts 0, created_at now(), and no other default',
    (SELECT count(*) FROM live_defaults) = 4
    AND EXISTS (SELECT 1 FROM live_defaults AS d WHERE d.name = 'id' AND d.expr = 'gen_random_uuid()')
    AND EXISTS (SELECT 1 FROM live_defaults AS d WHERE d.name = 'status' AND d.expr = '''pending''::text')
    AND EXISTS (SELECT 1 FROM live_defaults AS d WHERE d.name = 'attempts' AND d.expr = '0')
    AND EXISTS (SELECT 1 FROM live_defaults AS d WHERE d.name = 'created_at' AND d.expr = 'now()')
  UNION ALL
  SELECT 4, 'row level security is on and the table has no policy',
    coalesce((SELECT cls.relrowsecurity FROM pg_catalog.pg_class AS cls WHERE cls.oid = (SELECT rel.oid FROM rel)), false)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy AS pol WHERE pol.polrelid = (SELECT rel.oid FROM rel))
  UNION ALL
  SELECT 5, 'PUBLIC holds no privilege on the table',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class AS cls CROSS JOIN LATERAL pg_catalog.aclexplode(cls.relacl) AS acl
      WHERE cls.oid = (SELECT rel.oid FROM rel) AND acl.grantee = 0)
  UNION ALL
  SELECT 6, 'anon holds no privilege on the table',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'SELECT')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'DELETE')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'REFERENCES')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'TRIGGER')
    AND NOT pg_catalog.has_any_column_privilege('anon', (SELECT rel.oid FROM rel), 'SELECT')
    AND NOT pg_catalog.has_any_column_privilege('anon', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_any_column_privilege('anon', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_any_column_privilege('anon', (SELECT rel.oid FROM rel), 'REFERENCES')
  UNION ALL
  SELECT 7, 'authenticated holds no privilege on the table',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'SELECT')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'DELETE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'REFERENCES')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'TRIGGER')
    AND NOT pg_catalog.has_any_column_privilege('authenticated', (SELECT rel.oid FROM rel), 'SELECT')
    AND NOT pg_catalog.has_any_column_privilege('authenticated', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_any_column_privilege('authenticated', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_any_column_privilege('authenticated', (SELECT rel.oid FROM rel), 'REFERENCES')
  UNION ALL
  SELECT 8, 'service_role holds SELECT, INSERT, UPDATE and DELETE, and not TRUNCATE, REFERENCES or TRIGGER',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'INSERT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'UPDATE')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'DELETE')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'REFERENCES')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'TRIGGER')
  UNION ALL
  SELECT 9, 'exactly two foreign keys, both on delete cascade: issue_report_outbox_report_id_fkey on report_id to issue_reports and issue_report_outbox_user_id_fkey on user_id to auth.users, and none pointing at the table',
    (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'f' AND con.conrelid = (SELECT rel.oid FROM rel)) = 2
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      JOIN pg_catalog.pg_attribute AS att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
      WHERE con.contype = 'f' AND con.conrelid = (SELECT rel.oid FROM rel)
        AND con.conname = 'issue_report_outbox_report_id_fkey'
        AND con.confrelid = pg_catalog.to_regclass('public.issue_reports') AND con.confdeltype = 'c'
        AND pg_catalog.array_length(con.conkey, 1) = 1 AND att.attname = 'report_id')
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      JOIN pg_catalog.pg_attribute AS att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
      WHERE con.contype = 'f' AND con.conrelid = (SELECT rel.oid FROM rel)
        AND con.conname = 'issue_report_outbox_user_id_fkey'
        AND con.confrelid = pg_catalog.to_regclass('auth.users') AND con.confdeltype = 'c'
        AND pg_catalog.array_length(con.conkey, 1) = 1 AND att.attname = 'user_id')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'f' AND con.confrelid = (SELECT rel.oid FROM rel))
  UNION ALL
  SELECT 10, 'the two unique keys: issue_report_outbox_idempotency_key_key on idempotency_key and issue_report_outbox_report_kind_key on (report_id, kind)',
    (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'u' AND con.conrelid = (SELECT rel.oid FROM rel)) = 2
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'u' AND con.conrelid = (SELECT rel.oid FROM rel)
        AND con.conname = 'issue_report_outbox_idempotency_key_key'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'UNIQUE (idempotency_key)')
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'u' AND con.conrelid = (SELECT rel.oid FROM rel)
        AND con.conname = 'issue_report_outbox_report_kind_key'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'UNIQUE (report_id, kind)')
  UNION ALL
  SELECT 11, 'exactly the nine named CHECK constraints and no other',
    (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'c') = 9
    AND (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'c'
        AND con.conname IN (
          'issue_report_outbox_kind_check', 'issue_report_outbox_status_check',
          'issue_report_outbox_idempotency_key_shape', 'issue_report_outbox_attempts_check',
          'issue_report_outbox_error_message_shape', 'issue_report_outbox_skip_reason_check',
          'issue_report_outbox_external_ref_length', 'issue_report_outbox_sent_shape',
          'issue_report_outbox_skipped_shape')) = 9
  UNION ALL
  SELECT 12, 'the index issue_report_outbox_due is on (created_at) for pending rows only, and issue_report_outbox_user is on (user_id)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_indexes AS idx
      WHERE idx.schemaname = 'public' AND idx.tablename = 'issue_report_outbox'
        AND idx.indexname = 'issue_report_outbox_due'
        AND idx.indexdef LIKE '%(created_at) WHERE (status = %pending%')
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_indexes AS idx
      WHERE idx.schemaname = 'public' AND idx.tablename = 'issue_report_outbox'
        AND idx.indexname = 'issue_report_outbox_user'
        AND idx.indexdef LIKE '%(user_id)')
  UNION ALL
  SELECT 13, 'the table has no trigger',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS trg WHERE trg.tgrelid = (SELECT rel.oid FROM rel) AND NOT trg.tgisinternal)
  UNION ALL
  SELECT 14, 'issue_report_submit: invoker, volatile, that search_path, EXECUTE for service_role only and no PUBLIC entry',
    coalesce((SELECT fn_ok.passed FROM fn_ok WHERE fn_ok.name = 'submit'), false)
  UNION ALL
  SELECT 15, 'claim_due_issue_report_outbox: invoker, volatile, that search_path, EXECUTE for service_role only and no PUBLIC entry',
    coalesce((SELECT fn_ok.passed FROM fn_ok WHERE fn_ok.name = 'claim'), false)
  UNION ALL
  SELECT 16, 'reap_stale_issue_report_outbox: invoker, volatile, that search_path, EXECUTE for service_role only and no PUBLIC entry',
    coalesce((SELECT fn_ok.passed FROM fn_ok WHERE fn_ok.name = 'reap'), false)
  UNION ALL
  SELECT 17, 'the claim body takes pending rows of the given kinds with FOR UPDATE SKIP LOCKED',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.oid = (SELECT fns.oid FROM fns WHERE fns.name = 'claim')
        AND position('FOR UPDATE SKIP LOCKED' in p.prosrc) > 0
        AND position('due.status = ' || pg_catalog.quote_literal('pending') in p.prosrc) > 0
        AND position('due.kind = ANY (p_kinds)' in p.prosrc) > 0)
  UNION ALL
  SELECT 18, 'the rate_limit_counters comment is the new text (md5 1a42ae65ff4de70e9bd0dea553665363)',
    pg_catalog.md5(coalesce(pg_catalog.obj_description(pg_catalog.to_regclass('public.rate_limit_counters'), 'pg_class'), '')) = '1a42ae65ff4de70e9bd0dea553665363'
  UNION ALL
  SELECT 19, 'information only, never a gate. ok means the outbox holds no row yet (expected right after the apply)',
    CASE WHEN (SELECT rel.oid FROM rel) IS NULL THEN false
      ELSE (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml('SELECT count(*) AS n FROM public.issue_report_outbox', false, true, '')))[1]::text = '0'
    END
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
