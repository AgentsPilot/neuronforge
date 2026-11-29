-- Issue reporting 1.3a pre-check, ship drill step 6 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md section 6.3). Read-only, one SELECT
-- One pre-check for both files, 20261139 and 20261140. It returns 9 rows. Every row must say ok. Any FAIL row stops the apply
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- It proves the outbox and its functions do not exist yet, the facts the table and its functions rely on, that the
-- rate_limit_counters comment being replaced is the 20261047 one, and that the live cleanup function is the 20261138 one
-- and not the 20261140 one. If row 7 says FAIL, stop and escalate to TL. Never chain 20261140 onto another predecessor
-- Row 9 matters because the three functions run with the rights of their caller (SECURITY INVOKER) on tables with RLS on
-- and no policy, so they work for service_role only because it bypasses RLS. They also use the table rights of the caller,
-- and issue_report_submit writes and reads public.issue_reports, so row 9 also proves service_role holds INSERT and SELECT there
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.issue_report_outbox does not exist yet' AS check_name,
    pg_catalog.to_regclass('public.issue_report_outbox') IS NULL AS passed
  UNION ALL
  SELECT 2, 'the functions issue_report_submit, claim_due_issue_report_outbox and reap_stale_issue_report_outbox do not exist yet',
    pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') IS NULL
    AND pg_catalog.to_regprocedure('public.claim_due_issue_report_outbox(uuid, integer, text[])') IS NULL
    AND pg_catalog.to_regprocedure('public.reap_stale_issue_report_outbox(integer, integer)') IS NULL
  UNION ALL
  SELECT 3, 'public.issue_reports exists with uuid id and user_id and its unique key issue_reports_reference_key, and auth.users.id is uuid',
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND att.attname = 'id'
        AND NOT att.attisdropped AND att.atttypid = 'uuid'::regtype)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND att.attname = 'user_id'
        AND NOT att.attisdropped AND att.atttypid = 'uuid'::regtype)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports')
        AND con.conname = 'issue_reports_reference_key' AND con.contype = 'u')
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = pg_catalog.to_regclass('auth.users') AND att.attname = 'id'
        AND NOT att.attisdropped AND att.atttypid = 'uuid'::regtype)
  UNION ALL
  SELECT 4, 'no foreign key points at public.issue_reports yet',
    pg_catalog.to_regclass('public.issue_reports') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'f' AND con.confrelid = pg_catalog.to_regclass('public.issue_reports'))
  UNION ALL
  SELECT 5, 'the roles anon, authenticated and service_role exist',
    (SELECT count(*) FROM pg_catalog.pg_roles AS r WHERE r.rolname IN ('anon', 'authenticated', 'service_role')) = 3
  UNION ALL
  SELECT 6, 'anon and authenticated may not create objects in schema public',
    NOT pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') AND NOT pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE')
  UNION ALL
  SELECT 7, 'the live 8 argument cleanup function holds the 20261138 stamp e3796cce5c2b37a7 and not the 20261140 stamp 71c74095ae26b328',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('e3796cce5c2b37a7' in p.prosrc) > 0)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('71c74095ae26b328' in p.prosrc) > 0)
  UNION ALL
  SELECT 8, 'the rate_limit_counters comment is the 20261047 text (md5 f78640736624d21c02f3739188e1d332)',
    pg_catalog.to_regclass('public.rate_limit_counters') IS NOT NULL
    AND pg_catalog.md5(coalesce(pg_catalog.obj_description(pg_catalog.to_regclass('public.rate_limit_counters'), 'pg_class'), '')) = 'f78640736624d21c02f3739188e1d332'
  UNION ALL
  SELECT 9, 'service_role bypasses row level security and holds INSERT and SELECT on public.issue_reports, so the three invoker functions can work',
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'service_role' AND r.rolbypassrls)
    AND pg_catalog.to_regclass('public.issue_reports') IS NOT NULL
    AND coalesce(pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT'), false)
    AND coalesce(pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT'), false)
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
