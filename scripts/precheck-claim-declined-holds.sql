-- Pre-check for 20261150_claim_declined_holds (Learning Loop Phase A, slice 8, C7-1, ENV-9)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 6 rows. Every row must say ok, or stop and apply nothing.
--
-- Row 2 pins the body being replaced: md5 of pg_proc.prosrc with carriage returns stripped must equal
-- the body of 20261145 as reviewed (a9b2acdf150bc03d75c8f0d74ac1fb38). A different body means
-- production holds a function this migration was not written against, so it refuses here instead of
-- replacing it silently. Rows 3 and 4 prove the columns and the hold lifecycle values the new rule
-- names. Row 5 proves the lockdown 20261145 left, which the migration repeats.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)') AS oid
),
body AS (
  SELECT p.prosrc, p.prosecdef
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = (SELECT fn.oid FROM fn)
),
decisions AS (
  SELECT pg_catalog.to_regclass('public.client_send_decisions') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.claim_client_send exists (20261145)' AS check_name,
    (SELECT fn.oid FROM fn) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'its body is the reviewed 20261145 body (md5 of prosrc, carriage returns stripped)',
    coalesce((SELECT pg_catalog.md5(pg_catalog.replace(body.prosrc, chr(13), '')) FROM body), '')
      = 'a9b2acdf150bc03d75c8f0d74ac1fb38'
  UNION ALL
  SELECT 3, 'client_send_decisions has decision, hold_status, resolved_at, created_at, send_failed_at',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT decisions.oid FROM decisions) AND NOT a.attisdropped
        AND a.attname IN ('decision', 'hold_status', 'resolved_at', 'created_at', 'send_failed_at')) = 5
  UNION ALL
  SELECT 4, 'the hold_status check allows rejected and expired',
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid = (SELECT decisions.oid FROM decisions)
        AND c.conname = 'client_send_decisions_hold_status_check'
        AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%rejected%'
        AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%expired%'
    )
  UNION ALL
  SELECT 5, 'it runs with its owner''s rights (prosecdef) and anon and authenticated cannot execute it',
    coalesce((SELECT body.prosecdef FROM body), false)
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT fn.oid FROM fn), 'EXECUTE')
  UNION ALL
  SELECT 6, 'service_role exists (the one role granted EXECUTE)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'service_role')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
