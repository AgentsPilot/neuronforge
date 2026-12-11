-- Checker for 20261149_expire_held_sends (Learning Loop Phase A, slice 7, M-3, ENV-8)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 8 rows. Every row must say ok after the apply. Any FAIL: re-read that catalog fact once,
-- then stop and roll 20261149 back in the same sitting (supabase-ops section 4; additive, so the
-- rollback is safe).
--
-- Run it once BEFORE the paste too. Rows 1 to 8 must read FAIL then (the function does not exist yet),
-- which proves this checker can fail (supabase-ops section 4, step 2b).
--
-- Row 8 pins the function body: md5 of pg_proc.prosrc with carriage returns stripped must equal the
-- body of the reviewed file (5759c9c8a8e500617c195ef947c2856e). A different body means a different
-- function was pasted.
--
-- Catalog evidence only. The function is found with to_regprocedure, so nothing raises before the apply.
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.expire_held_sends(integer)') AS oid
),
body AS (
  SELECT p.prosrc, p.prosecdef, p.proconfig, p.proretset
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = (SELECT fn.oid FROM fn)
),
checks AS (
  SELECT 1 AS ord, 'public.expire_held_sends(integer) exists and returns a set of rows' AS check_name,
    (SELECT fn.oid FROM fn) IS NOT NULL AND coalesce((SELECT body.proretset FROM body), false) AS passed
  UNION ALL
  SELECT 2, 'it runs with its owner''s rights (prosecdef)',
    coalesce((SELECT body.prosecdef FROM body), false)
  UNION ALL
  SELECT 3, 'it has a fixed search_path starting with public',
    coalesce((SELECT pg_catalog.array_to_string(body.proconfig, ',') FROM body), '') LIKE '%search_path=public%'
  UNION ALL
  SELECT 4, 'PUBLIC, anon and authenticated cannot execute it; service_role can',
    (SELECT fn.oid FROM fn) IS NOT NULL
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND pg_catalog.has_function_privilege('service_role', (SELECT fn.oid FROM fn), 'EXECUTE')
  UNION ALL
  SELECT 5, 'its body claims with FOR UPDATE SKIP LOCKED and re-tests hold_status held',
    EXISTS (SELECT 1 FROM body WHERE position('FOR UPDATE SKIP LOCKED' in body.prosrc) > 0
      AND position('AND d.hold_status = ' in body.prosrc) > 0)
  UNION ALL
  SELECT 6, 'its body records the reaction with gap held_for_approval and the decision id (SR-2)',
    EXISTS (SELECT 1 FROM body WHERE position('held_for_approval' in body.prosrc) > 0
      AND position('send_decision_id' in body.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body skips a second reaction for the same decision (ON CONFLICT on the partial index)',
    EXISTS (SELECT 1 FROM body WHERE position('ON CONFLICT (send_decision_id)' in body.prosrc) > 0
      AND position('DO NOTHING' in body.prosrc) > 0)
  UNION ALL
  SELECT 8, 'the body is the reviewed one (md5 of prosrc, carriage returns stripped)',
    coalesce((SELECT pg_catalog.md5(pg_catalog.replace(body.prosrc, chr(13), '')) FROM body), '')
      = '5759c9c8a8e500617c195ef947c2856e'
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
