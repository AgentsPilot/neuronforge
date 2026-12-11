-- 20261153 checker (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md section 5, slice B-4, ENV-B2). Read-only, one SELECT
-- Run after 20261152 and 20261153. It returns 11 rows. Every row must say ok, row 11 included. Any FAIL row: paste the output back and stop
-- Run it once BEFORE the 20261153 paste too. Rows 5, 6, 7, 8, 9 and 11 must read FAIL then, which proves this checker can fail
-- Row 11 is an operator gate. ok proves the exact committed body. It reads CRLF line endings as LF, so a paste that stored them still passes (a lone CR still fails)
-- Paste from the Raw view of the file in the PR. A FAIL there is resolved by comparing the pasted bytes with the PR head, and is never ignored
-- 20261152 is applied before the B-4 merge, and this file right after the B-4 deploy is Ready, in the same sitting
-- From the 20261152 paste until this paste every path that calls the shared function refuses on G-10 and G-18 (fails closed, deletes nothing)
-- and from this paste until the build pinning 49ea0b3534cde1b2 is live it refuses on the stamp. Both windows touch only the admin Danger Zone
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
  SELECT 5, 'its body holds the version stamp this build pins (49ea0b3534cde1b2)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('49ea0b3534cde1b2' in p.prosrc) > 0)
  UNION ALL
  SELECT 6, 'the 20261148 stamp b539a94df6677165 is gone from it',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('b539a94df6677165' in p.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body names advisor_quiet_state in step A of its plan',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('A') || ', ' || pg_catalog.quote_literal('advisor_quiet_state') in p.prosrc) > 0)
  UNION ALL
  SELECT 8, 'its body reviews the link advisor_quiet_state_business_fk for G-18, with owner column user_id',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('advisor_quiet_state') || ', ' || pg_catalog.quote_literal('advisor_quiet_state_business_fk')
        || ', ' || pg_catalog.quote_literal('user_id') in p.prosrc) > 0)
  UNION ALL
  SELECT 9, 'its body reviews the link advisor_quiet_state_insight_id_fkey for G-18, with owner column user_id',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('advisor_quiet_state') || ', ' || pg_catalog.quote_literal('advisor_quiet_state_insight_id_fkey')
        || ', ' || pg_catalog.quote_literal('user_id') in p.prosrc) > 0)
  UNION ALL
  SELECT 10, 'the table public.advisor_quiet_state exists (20261152 was applied first)',
    pg_catalog.to_regclass('public.advisor_quiet_state') IS NOT NULL
  UNION ALL
  SELECT 11, 'operator gate. md5 of the body is c11e6a8c1da104525f55cd60ce0aca26, the committed 20261153 body',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10))) = 'c11e6a8c1da104525f55cd60ce0aca26')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
