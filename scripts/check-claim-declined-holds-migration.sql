-- Checker for 20261150_claim_declined_holds (Learning Loop Phase A, slice 8, C7-1, ENV-9)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 8 rows. Every row must say ok after the apply. Any FAIL: re-read that catalog fact once,
-- then stop and roll 20261150 back in the same sitting (supabase-ops section 4; a function body
-- change, so the rollback is safe).
--
-- Run it once BEFORE the paste too. The function already exists (20261145), so rows 1 to 4, 6 and 7
-- read ok then, and rows 5 and 8 must read FAIL (the declined-hold rule is not there yet). That proves
-- this checker can fail (supabase-ops section 4, step 2b).
--
-- Row 8 pins the function body: md5 of pg_proc.prosrc with carriage returns stripped must equal the
-- body of the reviewed file (d598fdd1e1c7d19407ce36d4a08df457). A different body means a different
-- function was pasted. After a rollback it reads FAIL again, and the 20261145 checker stays all ok.
--
-- Catalog evidence only. The function is found with to_regprocedure, so nothing raises.
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)') AS oid
),
body AS (
  SELECT p.prosrc, p.prosecdef, p.proconfig, p.proretset
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = (SELECT fn.oid FROM fn)
),
checks AS (
  SELECT 1 AS ord, 'public.claim_client_send exists and returns a set of rows' AS check_name,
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
  SELECT 5, 'its body counts a rejected or expired hold inside the interval from its answer (C7-1)',
    EXISTS (SELECT 1 FROM body WHERE position('hold_status IN (''rejected'', ''expired'')' in body.prosrc) > 0
      AND position('coalesce(d.resolved_at, d.created_at)' in body.prosrc) > 0)
  UNION ALL
  SELECT 6, 'its body still locks (user, job, entity) and ignores a claim whose send failed',
    EXISTS (SELECT 1 FROM body WHERE position('pg_advisory_xact_lock' in body.prosrc) > 0
      AND position('send_failed_at IS NULL' in body.prosrc) > 0)
  UNION ALL
  SELECT 7, 'its body still refuses on a live hold with duplicate_within',
    EXISTS (SELECT 1 FROM body WHERE position('duplicate_within:' in body.prosrc) > 0
      AND position('OR d.hold_status = ''held''' in body.prosrc) > 0)
  UNION ALL
  SELECT 8, 'the body is the reviewed one (md5 of prosrc, carriage returns stripped)',
    coalesce((SELECT pg_catalog.md5(pg_catalog.replace(body.prosrc, chr(13), '')) FROM body), '')
      = 'd598fdd1e1c7d19407ce36d4a08df457'
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
