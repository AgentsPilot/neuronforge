-- Issue reporting user side pre-check for 20261159 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task B.4). Read-only, one SELECT
-- It returns 5 rows. Every row must say ok. Any FAIL row stops the apply
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- It proves the live submit function is the 20261141 one the migration expects, by md5 of prosrc with carriage returns
-- removed, that no eight parameter version or other overload exists, and that the context column the new body writes exists
WITH
submit AS (
  SELECT pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the issue_report_submit body is the 20261141 one (md5 b20239402f17982e4965ed3d44db68bf, carriage returns removed)' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit)
        AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf') AS passed
  UNION ALL
  SELECT 2, 'exactly one issue_report_submit in schema public, and no eight parameter version yet',
    (SELECT count(*) FROM pg_catalog.pg_proc AS fn
      WHERE fn.pronamespace = 'public'::regnamespace AND fn.proname = 'issue_report_submit') = 1
    AND pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)') IS NULL
  UNION ALL
  SELECT 3, 'issue_reports.context exists as a nullable jsonb column',
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND att.attname = 'context'
        AND att.atttypid = 'jsonb'::regtype AND NOT att.attnotnull AND NOT att.attisdropped)
  UNION ALL
  SELECT 4, 'anon and authenticated may not create objects in schema public',
    NOT pg_catalog.has_schema_privilege('anon', 'public', 'CREATE')
    AND NOT pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE')
  UNION ALL
  SELECT 5, 'service_role holds INSERT and SELECT on issue_reports and INSERT on issue_report_outbox (the invoker function needs them)',
    pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT')
    AND pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_report_outbox'), 'INSERT')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
