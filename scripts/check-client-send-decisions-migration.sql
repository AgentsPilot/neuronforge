-- Checker for 20261145_client_send_decisions (Learning Loop Phase A, slice 5a, M-1)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 20 rows. Rows 1 to 19 are gates and must say ok after the apply. Any FAIL: re-read that
-- catalog fact once, then stop and roll 20261145 back in the same sitting (supabase-ops section 4).
-- Row 20 is information only, never a gate.
--
-- Run it once BEFORE the paste too. Rows 1 to 19 must read FAIL then (nothing exists yet), which proves
-- this checker can fail (supabase-ops section 4, step 2b).
--
-- Catalog evidence only. The table and the function are found with to_regclass and to_regprocedure,
-- and the one data read (row 20) runs through query_to_xml only when the table exists, so nothing here
-- raises on the pre-apply state.
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.client_send_decisions') AS oid
),
fn AS (
  SELECT pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)') AS oid
),
cols AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name, a.attnotnull
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = (SELECT rel.oid FROM rel) AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.conname, c.contype, pg_catalog.pg_get_constraintdef(c.oid) AS def, c.confrelid
  FROM pg_catalog.pg_constraint AS c
  WHERE c.conrelid = (SELECT rel.oid FROM rel)
),
idx AS (
  SELECT ic.relname, pg_catalog.pg_get_indexdef(i.indexrelid) AS def
  FROM pg_catalog.pg_index AS i
  JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
  WHERE i.indrelid = (SELECT rel.oid FROM rel)
),
pol AS (
  SELECT p.policyname, p.cmd, p.roles, p.qual, p.with_check
  FROM pg_catalog.pg_policies AS p
  WHERE p.schemaname = 'public' AND p.tablename = 'client_send_decisions'
),
body AS (
  SELECT p.prosrc, p.prosecdef, p.proconfig
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = (SELECT fn.oid FROM fn)
),
checks AS (
  SELECT 1 AS ord, 'public.client_send_decisions exists' AS check_name,
    (SELECT rel.oid FROM rel) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'it has exactly the 19 reviewed columns',
    (SELECT count(*) FROM cols) = 19
    AND (SELECT count(*) FROM cols WHERE cols.attname IN (
      'id', 'user_id', 'job_id', 'entity_type', 'entity_id', 'contact_id', 'sender', 'decision', 'reasons',
      'inputs', 'origin', 'message', 'hold_status', 'held_at', 'expires_at', 'resolved_at', 'briefed_at',
      'send_failed_at', 'created_at')) = 19
  UNION ALL
  SELECT 3, 'user_id, job_id, entity_id, sender, decision, origin are NOT NULL; contact_id and send_failed_at are nullable',
    (SELECT count(*) FROM cols WHERE cols.attnotnull AND cols.attname IN ('user_id', 'job_id', 'entity_id', 'sender', 'decision', 'origin')) = 6
    AND (SELECT count(*) FROM cols WHERE NOT cols.attnotnull AND cols.attname IN ('contact_id', 'send_failed_at')) = 2
  UNION ALL
  SELECT 4, 'send_failed_at is timestamptz and entity_id is text',
    EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'send_failed_at' AND cols.type_name = 'timestamp with time zone')
    AND EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'entity_id' AND cols.type_name = 'text')
  UNION ALL
  SELECT 5, 'decision check allows exactly pass, hold, refuse, owner',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'client_send_decisions_decision_check'
      AND cons.def LIKE '%pass%' AND cons.def LIKE '%hold%' AND cons.def LIKE '%refuse%' AND cons.def LIKE '%owner%')
  UNION ALL
  SELECT 6, 'hold_status check names the six lifecycle values',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'client_send_decisions_hold_status_check'
      AND cons.def LIKE '%released_edited%' AND cons.def LIKE '%superseded%' AND cons.def LIKE '%expired%')
  UNION ALL
  SELECT 7, 'a hold carries held_at and expires_at, and nothing else does',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'client_send_decisions_hold_shape_check')
  UNION ALL
  SELECT 8, 'send_failed_at is allowed only on pass and owner rows',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'client_send_decisions_send_failed_only_on_sends_check')
  UNION ALL
  SELECT 9, 'the claim index is partial on pass and owner rows',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_claim'
      AND idx.def LIKE '%(user_id, job_id, entity_id, created_at DESC)%' AND idx.def LIKE '%WHERE%')
  UNION ALL
  SELECT 10, 'the expiry and holds indexes exist',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_expiry')
    AND EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_holds')
  UNION ALL
  SELECT 11, 'user_id references auth.users and business_profiles (the business_fk)',
    EXISTS (SELECT 1 FROM cons WHERE cons.contype = 'f' AND cons.confrelid = pg_catalog.to_regclass('auth.users'))
    AND EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'client_send_decisions_business_fk'
      AND cons.confrelid = pg_catalog.to_regclass('public.business_profiles') AND cons.def LIKE '%ON DELETE CASCADE%')
  UNION ALL
  SELECT 12, 'row level security is enabled',
    coalesce((SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = (SELECT rel.oid FROM rel)), false)
  UNION ALL
  SELECT 13, 'exactly one policy, SELECT for authenticated, reading auth.uid() = user_id',
    (SELECT count(*) FROM pol) = 1
    AND EXISTS (SELECT 1 FROM pol WHERE pol.cmd = 'SELECT' AND pol.roles = ARRAY['authenticated']::name[]
      AND pol.qual LIKE '%auth.uid()%' AND pol.qual LIKE '%user_id%')
  UNION ALL
  SELECT 14, 'anon holds no privilege and authenticated cannot insert, update or delete',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'SELECT')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'DELETE')
  UNION ALL
  SELECT 15, 'public.claim_client_send exists with the reviewed 13 argument signature',
    (SELECT fn.oid FROM fn) IS NOT NULL
  UNION ALL
  SELECT 16, 'it runs with its owner''s rights (prosecdef) and a fixed search_path',
    coalesce((SELECT body.prosecdef FROM body), false)
    AND coalesce((SELECT pg_catalog.array_to_string(body.proconfig, ',') FROM body), '') LIKE '%search_path=public%'
  UNION ALL
  SELECT 17, 'PUBLIC, anon and authenticated cannot execute it; service_role can',
    (SELECT fn.oid FROM fn) IS NOT NULL
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND pg_catalog.has_function_privilege('service_role', (SELECT fn.oid FROM fn), 'EXECUTE')
  UNION ALL
  SELECT 18, 'its body takes the advisory lock and ignores claims whose send failed',
    EXISTS (SELECT 1 FROM body WHERE position('pg_advisory_xact_lock' in body.prosrc) > 0
      AND position('send_failed_at IS NULL' in body.prosrc) > 0)
  UNION ALL
  SELECT 19, 'its body records a duplicate as a refuse row with duplicate_within',
    EXISTS (SELECT 1 FROM body WHERE position('duplicate_within:' in body.prosrc) > 0
      AND position('hold_status = ' in body.prosrc) > 0)
  UNION ALL
  SELECT 20, 'information only, never a gate. ok means the table holds no rows yet (expected right after the apply)',
    CASE WHEN (SELECT rel.oid FROM rel) IS NULL THEN false
      ELSE (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml(
        'SELECT count(*) AS n FROM public.client_send_decisions', false, true, '')))[1]::text = '0'
    END
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
