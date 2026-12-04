-- 20261141 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md section 5.3). Read-only, one SELECT
-- Run after 20261141. It returns 8 rows. Rows 1 to 7 must say ok. Any FAIL row: stop, paste the output back to TL and
-- roll 20261141 back in the same sitting
-- Row 8 is information only, never a gate. ok means the outbox holds no acknowledgement row yet
-- Run it once BEFORE the paste too. Rows 1, 2 and 3 must read FAIL then, which proves this checker can fail. Rows 4 to 7
-- are facts the migration must keep, so they read ok before and after
-- Function bodies are compared by md5 of prosrc with carriage returns removed (SA RC-2)
-- Catalog evidence only. Every lookup uses to_regclass or to_regprocedure, so nothing raises
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_report_outbox') AS oid
),
submit AS (
  SELECT pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the kind CHECK allows support_email and acknowledgement' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_report_outbox_kind_check' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK ((kind = ANY (ARRAY[''support_email''::text, ''acknowledgement''::text])))') AS passed
  UNION ALL
  SELECT 2, 'the skip_reason CHECK allows the three 20261139 reasons and no_account_email, account_closed, recipient_not_allowlisted',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_report_outbox_skip_reason_check' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[''cancelled_by_admin''::text, ''report_missing''::text, ''account_missing''::text, ''no_account_email''::text, ''account_closed''::text, ''recipient_not_allowlisted''::text]))))')
  UNION ALL
  SELECT 3, 'the issue_report_submit body is the 20261141 one (md5 b20239402f17982e4965ed3d44db68bf, carriage returns removed)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit)
        AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf')
  UNION ALL
  SELECT 4, 'issue_report_submit: invoker, volatile, same owner as the outbox, that search_path, EXECUTE for service_role only and no PUBLIC entry',
    (SELECT submit.oid FROM submit) IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit) AND NOT fn.prosecdef AND fn.provolatile = 'v'
        AND fn.proowner = (SELECT cls.relowner FROM pg_catalog.pg_class AS cls WHERE cls.oid = (SELECT rel.oid FROM rel))
        AND fn.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[])
    AND pg_catalog.has_function_privilege('service_role', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT submit.oid FROM submit), 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn CROSS JOIN LATERAL pg_catalog.aclexplode(fn.proacl) AS acl
      WHERE fn.oid = (SELECT submit.oid FROM submit) AND acl.grantee = 0)
  UNION ALL
  SELECT 5, 'exactly the nine named CHECK constraints and the two named unique keys, including (report_id, kind)',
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
    AND (SELECT count(*) FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'u') = 2
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'u'
        AND con.conname = 'issue_report_outbox_report_kind_key'
        AND pg_catalog.pg_get_constraintdef(con.oid) = 'UNIQUE (report_id, kind)')
  UNION ALL
  SELECT 6, 'row level security is on, no policy, and PUBLIC, anon and authenticated hold no table privilege',
    coalesce((SELECT cls.relrowsecurity FROM pg_catalog.pg_class AS cls WHERE cls.oid = (SELECT rel.oid FROM rel)), false)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy AS pol WHERE pol.polrelid = (SELECT rel.oid FROM rel))
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class AS cls CROSS JOIN LATERAL pg_catalog.aclexplode(cls.relacl) AS acl
      WHERE cls.oid = (SELECT rel.oid FROM rel) AND acl.grantee = 0)
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  UNION ALL
  SELECT 7, 'service_role holds SELECT, INSERT, UPDATE and DELETE on the outbox, and not TRUNCATE, REFERENCES or TRIGGER',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'INSERT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'UPDATE')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'DELETE')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'REFERENCES')
    AND NOT pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'TRIGGER')
  UNION ALL
  SELECT 8, 'information only, never a gate. ok means the outbox holds no acknowledgement row yet (expected right after the apply)',
    CASE WHEN (SELECT rel.oid FROM rel) IS NULL THEN false
      ELSE (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml('SELECT count(*) AS n FROM public.issue_report_outbox WHERE kind = ''acknowledgement''', false, true, '')))[1]::text = '0'
    END
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
