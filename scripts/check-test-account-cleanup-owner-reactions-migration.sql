-- 20261148 checker (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5, slice 6, ENV-7). Read-only, one SELECT
-- Run after 20261147 and 20261148. It returns 9 rows. Every row must say ok, row 9 included. Any FAIL row: paste the output back and stop
-- Run it once BEFORE the 20261148 paste too. Rows 5, 6, 7 and 9 must read FAIL then, which proves this checker can fail
-- Row 9 is an operator gate. ok proves the exact committed body. It reads CRLF line endings as LF, so a paste that stored them still passes (a lone CR still fails)
-- Paste from the Raw view of the file in the PR. A FAIL there is resolved by comparing the pasted bytes with the PR head, and is never ignored
-- 20261147 is applied before the slice 6 merge, and this file right after the slice 6 deploy is Ready, in the same sitting
-- From the 20261147 paste until this paste every path that calls the shared function refuses on G-18 (fails closed, deletes nothing)
-- and from this paste until the build pinning b539a94df6677165 is live it refuses on the stamp. Both windows touch only the admin Danger Zone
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
  SELECT 5, 'its body holds the version stamp this build pins (b539a94df6677165)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('b539a94df6677165' in p.prosrc) > 0)
  UNION ALL
  SELECT 6, 'the 20261146 stamp fa50185c72f31d79 is gone from it',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('fa50185c72f31d79' in p.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body reviews the link owner_insight_history_send_decision_id_fkey for G-18, with owner column user_id',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('owner_insight_history') || ', ' || pg_catalog.quote_literal('owner_insight_history_send_decision_id_fkey')
        || ', ' || pg_catalog.quote_literal('user_id') in p.prosrc) > 0)
  UNION ALL
  SELECT 8, 'the link owner_insight_history_send_decision_id_fkey exists (20261147 was applied first)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'owner_insight_history_send_decision_id_fkey'
        AND con.conrelid = pg_catalog.to_regclass('public.owner_insight_history'))
  UNION ALL
  SELECT 9, 'operator gate. md5 of the body is e3b89a205538553c5407b0d2ce7bc29c, the committed 20261148 body',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10))) = 'e3b89a205538553c5407b0d2ce7bc29c')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
