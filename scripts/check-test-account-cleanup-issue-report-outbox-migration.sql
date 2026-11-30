-- 20261140 checker, ship drill step 6 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md section 7.2). Read-only, one SELECT
-- Run after 20261139 and 20261140. It returns 10 rows. Every row must say ok, row 10 included. Any FAIL row: paste the output back before the merge
-- Run it once BEFORE the 20261140 paste too. Rows 5, 6, 7, 8 and 10 must read FAIL then, which proves this checker can fail
-- Row 10 is an operator gate. ok proves the exact committed body. It reads CRLF line endings as LF, so a paste that stored them still passes (a lone CR still fails)
-- Paste from the Raw view of the file in the PR. A FAIL there is resolved before the merge by comparing the pasted bytes with the PR head, and is never ignored
-- The function is shared, so from the 20261139 paste until the build pinning 71c74095ae26b328 is live every path that calls it refuses
-- (fails closed, deletes nothing). Before the 20261140 paste it refuses on G-10 and G-18, after it every caller refuses on the stamp
-- The paths are the admin Danger Zone check and delete, the admin delete and anonymise path (runCleanupDelete, runAccountAnonymise)
-- and the self-service account deletion, which returns unavailable with function_out_of_date. Merge and deploy at once
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the 8 argument cleanup function exists' AS check_name, (SELECT fn.oid FROM fn) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'the 6 argument cleanup function is gone',
    pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text)') IS NULL
  UNION ALL
  SELECT 3, 'it runs with its owner rights (prosecdef), is owned by postgres and has search_path pg_catalog, public, pg_temp',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.oid = (SELECT fn.oid FROM fn) AND p.prosecdef
        AND p.proowner = (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'postgres')
        AND p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[])
  UNION ALL
  SELECT 4, 'EXECUTE is service_role only',
    (SELECT fn.oid FROM fn) IS NOT NULL
    AND pg_catalog.has_function_privilege('service_role', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS acl
      WHERE p.oid = (SELECT fn.oid FROM fn) AND acl.grantee = 0)
  UNION ALL
  SELECT 5, 'its body holds the version stamp this build pins (71c74095ae26b328)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('71c74095ae26b328' in p.prosrc) > 0)
  UNION ALL
  SELECT 6, 'the 20261138 stamp e3796cce5c2b37a7 is gone from it',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('e3796cce5c2b37a7' in p.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body names issue_report_outbox in step B of its plan',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('B') || ', ' || pg_catalog.quote_literal('issue_report_outbox') in p.prosrc) > 0)
  UNION ALL
  SELECT 8, 'its body reviews the link issue_report_outbox_report_id_fkey for G-18, with owner column user_id',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('issue_report_outbox') || ', ' || pg_catalog.quote_literal('issue_report_outbox_report_id_fkey')
        || ', ' || pg_catalog.quote_literal('user_id') in p.prosrc) > 0)
  UNION ALL
  SELECT 9, 'the table public.issue_report_outbox exists (20261139 was applied first)',
    pg_catalog.to_regclass('public.issue_report_outbox') IS NOT NULL
  UNION ALL
  SELECT 10, 'operator gate. md5 of the body is 79331c2428909afa2acd9927d5c7f1f3, the committed 20261140 body',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10))) = '79331c2428909afa2acd9927d5c7f1f3')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
