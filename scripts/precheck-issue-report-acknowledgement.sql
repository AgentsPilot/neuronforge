-- Issue reporting 1.4a pre-check for 20261141 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md section 5.3). Read-only, one SELECT
-- It returns 10 rows. Rows 1 to 8 must say ok. Any FAIL row in 1 to 8 stops the apply
-- Rows 9 and 10 are information only, never a gate (SA RC-6, for slice 1.4b). They report whether user_id is unique
-- in business_profiles and in user_preferences, which the acknowledgement language reads rely on. Report them to SA
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- It proves the live outbox is the 20261139 shape the migration expects: both CHECK definitions, the submit body by
-- md5 of prosrc with carriage returns removed (SA RC-2), its lockdown, and the rights the invoker function relies on
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_report_outbox') AS oid
),
submit AS (
  SELECT pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.issue_report_outbox exists' AS check_name,
    (SELECT rel.oid FROM rel) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'the kind CHECK is the 20261139 one, support_email only',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_report_outbox_kind_check' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK ((kind = ''support_email''::text))')
  UNION ALL
  SELECT 3, 'the skip_reason CHECK is the 20261139 one, three reasons',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_report_outbox_skip_reason_check' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[''cancelled_by_admin''::text, ''report_missing''::text, ''account_missing''::text]))))')
  UNION ALL
  SELECT 4, 'the issue_report_submit body is the 20261139 one (md5 51534580aed2b6c9771ed25613e5f9d4, carriage returns removed)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit)
        AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = '51534580aed2b6c9771ed25613e5f9d4')
  UNION ALL
  SELECT 5, 'issue_report_submit: invoker, volatile, that search_path, EXECUTE for service_role only and no PUBLIC entry',
    (SELECT submit.oid FROM submit) IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit) AND NOT fn.prosecdef AND fn.provolatile = 'v'
        AND fn.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[])
    AND pg_catalog.has_function_privilege('service_role', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn CROSS JOIN LATERAL pg_catalog.aclexplode(fn.proacl) AS acl
      WHERE fn.oid = (SELECT submit.oid FROM submit) AND acl.grantee = 0)
  UNION ALL
  SELECT 6, 'the outbox has exactly its nine named CHECK constraints and its two named unique keys',
    (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'c') = 9
    AND (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'u'
        AND con.conname IN ('issue_report_outbox_idempotency_key_key', 'issue_report_outbox_report_kind_key')) = 2
  UNION ALL
  SELECT 7, 'anon and authenticated may not create objects in schema public',
    NOT pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') AND NOT pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE')
  UNION ALL
  SELECT 8, 'service_role bypasses row level security, holds INSERT on the outbox and INSERT and SELECT on public.issue_reports',
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'service_role' AND r.rolbypassrls)
    AND (SELECT rel.oid FROM rel) IS NOT NULL
    AND pg_catalog.to_regclass('public.issue_reports') IS NOT NULL
    AND coalesce(pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'INSERT'), false)
    AND coalesce(pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT'), false)
    AND coalesce(pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT'), false)
  UNION ALL
  SELECT 9, 'information only, never a gate. ok means business_profiles has a unique key on user_id alone',
    EXISTS (SELECT 1 FROM pg_catalog.pg_index AS idx
      JOIN pg_catalog.pg_attribute AS att ON att.attrelid = idx.indrelid AND att.attnum = idx.indkey[0]
      WHERE idx.indrelid = pg_catalog.to_regclass('public.business_profiles') AND idx.indisunique
        AND idx.indnkeyatts = 1 AND idx.indpred IS NULL AND att.attname = 'user_id')
  UNION ALL
  SELECT 10, 'information only, never a gate. ok means user_preferences has a unique key on user_id alone',
    EXISTS (SELECT 1 FROM pg_catalog.pg_index AS idx
      JOIN pg_catalog.pg_attribute AS att ON att.attrelid = idx.indrelid AND att.attnum = idx.indkey[0]
      WHERE idx.indrelid = pg_catalog.to_regclass('public.user_preferences') AND idx.indisunique
        AND idx.indnkeyatts = 1 AND idx.indpred IS NULL AND att.attname = 'user_id')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
