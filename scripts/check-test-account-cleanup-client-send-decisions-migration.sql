-- 20261146 checker (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5, slice 5a, ENV-5). Read-only, one SELECT
-- Run after 20261145 and 20261146. It returns 10 rows. Every row must say ok, row 10 included. Any FAIL row: paste the output back and stop
-- Run it once BEFORE the 20261146 paste too. Rows 5, 6, 7, 8 and 10 must read FAIL then, which proves this checker can fail
-- Row 10 is an operator gate. ok proves the exact committed body. It reads CRLF line endings as LF, so a paste that stored them still passes (a lone CR still fails)
-- Paste from the Raw view of the file in the PR. A FAIL there is resolved by comparing the pasted bytes with the PR head, and is never ignored
-- SA ruling W-Q14. 20261145 is applied before the 5a merge, and this file right after the 5a deploy is Ready, in the same sitting
-- From the 20261145 paste until this paste every path that calls the shared function refuses on G-10 and G-18 (fails closed, deletes nothing)
-- and from this paste until the build pinning fa50185c72f31d79 is live it refuses on the stamp. Both windows touch only the admin Danger Zone
-- check and delete, the admin delete and anonymise path (runCleanupDelete, runAccountAnonymise) and the self-service account deletion
-- which returns unavailable with function_out_of_date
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
  SELECT 5, 'its body holds the version stamp this build pins (fa50185c72f31d79)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('fa50185c72f31d79' in p.prosrc) > 0)
  UNION ALL
  SELECT 6, 'the 20261140 stamp 71c74095ae26b328 is gone from it',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('71c74095ae26b328' in p.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body names client_send_decisions in step A of its plan',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('A') || ', ' || pg_catalog.quote_literal('client_send_decisions') in p.prosrc) > 0)
  UNION ALL
  SELECT 8, 'its body reviews the link client_send_decisions_business_fk for G-18, with owner column user_id',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('client_send_decisions') || ', ' || pg_catalog.quote_literal('client_send_decisions_business_fk')
        || ', ' || pg_catalog.quote_literal('user_id') in p.prosrc) > 0)
  UNION ALL
  SELECT 9, 'the table public.client_send_decisions exists (20261145 was applied first)',
    pg_catalog.to_regclass('public.client_send_decisions') IS NOT NULL
  UNION ALL
  SELECT 10, 'operator gate. md5 of the body is 99b8dd77d53ac961d46d7f28a2f97d3a, the committed 20261146 body',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10))) = '99b8dd77d53ac961d46d7f28a2f97d3a')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
