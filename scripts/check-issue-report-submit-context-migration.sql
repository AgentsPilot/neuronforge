-- 20261159 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task B.4, SA RC-6). Read-only, one SELECT
-- Run after 20261159. It returns 5 rows. Every row must say ok. Any FAIL row: stop, paste the output back to TL and
-- roll 20261159 back in the same sitting (the rollback is valid only before the code merges, SA RC-6 d)
-- Run it once BEFORE the paste too. Rows 1, 2, 3 and 5 must read FAIL then, which proves this checker can fail
-- Row 4 is a fact the migration must keep, so it reads ok before and after
-- Row 5 is SA RC-6 c: the call the DEPLOYED code makes (seven named arguments, no p_context) resolves to exactly one
-- function, the new one, through its DEFAULT. It is proved from the catalog, without calling the function
-- Function bodies are compared by md5 of prosrc with carriage returns removed (1.4 SA RC-2)
WITH
submit AS (
  SELECT pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the eight parameter issue_report_submit exists and its body is the new one (md5 ac183b309d704468f428962ae84e1a81)' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit)
        AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'ac183b309d704468f428962ae84e1a81') AS passed
  UNION ALL
  SELECT 2, 'the seven parameter version is gone and issue_report_submit has exactly one overload',
    pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') IS NULL
    AND (SELECT count(*) FROM pg_catalog.pg_proc AS fn
      WHERE fn.pronamespace = 'public'::regnamespace AND fn.proname = 'issue_report_submit') = 1
  UNION ALL
  SELECT 3, 'issue_report_submit: invoker, volatile, that search_path, EXECUTE for service_role only (anon and authenticated revoked, SA RC-6 a) and no PUBLIC entry',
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
  SELECT 4, 'issue_reports keeps its context CHECK (object, at most 32768 bytes)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports') AND con.conname = 'issue_reports_context_shape' AND con.contype = 'c')
  UNION ALL
  SELECT 5, 'the deployed call resolves: the only issue_report_submit has the seven named parameters first, in order, and p_context last with a DEFAULT',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
      WHERE fn.oid = (SELECT submit.oid FROM submit)
        AND fn.pronargs = 8 AND fn.pronargdefaults = 1
        AND fn.proargnames = ARRAY['p_user_id', 'p_reference', 'p_message', 'p_category_hint', 'p_page', 'p_area', 'p_environment', 'p_context']::text[])
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
