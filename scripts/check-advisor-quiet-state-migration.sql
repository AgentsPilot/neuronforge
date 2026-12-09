-- Checker for 20261152_advisor_quiet_state (Learning Loop Phase B, slice B-4, ENV-B1)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 17 rows. Rows 1 to 16 are gates and must say ok after the apply. Any FAIL: re-read that
-- catalog fact once, then stop and roll 20261152 back in the same sitting (supabase-ops section 4).
-- Row 17 is information only, never a gate.
--
-- Run it once BEFORE the paste too. Rows 1 to 16 must read FAIL then (nothing exists yet), which proves
-- this checker can fail (supabase-ops section 4, step 2b).
--
-- Catalog evidence only. The table is found with to_regclass, and the one data read (row 17) runs
-- through query_to_xml only when the table exists, so nothing here raises on the pre-apply state.
-- Row 16 leaves out the generated cleanup function (20261153 names this table in its plan by design),
-- so this checker stays valid after that file is applied too.
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.advisor_quiet_state') AS oid
),
cols AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name, a.attnotnull
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = (SELECT rel.oid FROM rel) AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.conname, c.contype, pg_catalog.pg_get_constraintdef(c.oid) AS def, c.confrelid, c.confdeltype
  FROM pg_catalog.pg_constraint AS c
  WHERE c.conrelid = (SELECT rel.oid FROM rel)
),
pol AS (
  SELECT p.policyname, p.cmd, p.roles, p.qual, p.with_check
  FROM pg_catalog.pg_policies AS p
  WHERE p.schemaname = 'public' AND p.tablename = 'advisor_quiet_state'
),
checks AS (
  SELECT 1 AS ord, 'public.advisor_quiet_state exists' AS check_name,
    (SELECT rel.oid FROM rel) IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'it has exactly the 9 reviewed columns',
    (SELECT count(*) FROM cols) = 9
    AND (SELECT count(*) FROM cols WHERE cols.attname IN (
      'id', 'user_id', 'recommendation_type', 'state', 'hidden_until', 'run_from', 'insight_id',
      'created_at', 'updated_at')) = 9
  UNION ALL
  SELECT 3, 'id, user_id, recommendation_type, state, run_from, created_at, updated_at are NOT NULL; hidden_until and insight_id are nullable',
    (SELECT count(*) FROM cols WHERE cols.attnotnull AND cols.attname IN (
      'id', 'user_id', 'recommendation_type', 'state', 'run_from', 'created_at', 'updated_at')) = 7
    AND (SELECT count(*) FROM cols WHERE NOT cols.attnotnull AND cols.attname IN ('hidden_until', 'insight_id')) = 2
  UNION ALL
  SELECT 4, 'hidden_until and run_from are timestamptz, recommendation_type and state are text, insight_id is uuid',
    (SELECT count(*) FROM cols WHERE cols.attname IN ('hidden_until', 'run_from') AND cols.type_name = 'timestamp with time zone') = 2
    AND (SELECT count(*) FROM cols WHERE cols.attname IN ('recommendation_type', 'state') AND cols.type_name = 'text') = 2
    AND EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'insight_id' AND cols.type_name = 'uuid')
  UNION ALL
  SELECT 5, 'state check allows exactly quiet_not_now, quiet_not_relevant, quiet_unanswered, shown',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_state_check'
      AND cons.def LIKE '%quiet_not_now%' AND cons.def LIKE '%quiet_not_relevant%'
      AND cons.def LIKE '%quiet_unanswered%' AND cons.def LIKE '%shown%')
  UNION ALL
  SELECT 6, 'recommendation_type length is checked between 1 and 200',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_type_length_check'
      AND cons.def LIKE '%length(recommendation_type)%' AND cons.def LIKE '%200%')
  UNION ALL
  SELECT 7, 'quiet_not_now and quiet_unanswered need hidden_until set',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_hidden_until_set_check'
      AND cons.def LIKE '%hidden_until IS NOT NULL%')
  UNION ALL
  SELECT 8, 'quiet_not_relevant and shown need hidden_until NULL (NULL means until undone, no sentinel date)',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_hidden_until_null_check'
      AND cons.def LIKE '%hidden_until IS NULL%')
  UNION ALL
  SELECT 9, 'one row per owner and type: UNIQUE (user_id, recommendation_type)',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_user_type_key'
      AND cons.contype = 'u' AND cons.def = 'UNIQUE (user_id, recommendation_type)')
  UNION ALL
  SELECT 10, 'user_id references auth.users ON DELETE CASCADE and business_profiles ON DELETE CASCADE (the business_fk)',
    EXISTS (SELECT 1 FROM cons WHERE cons.contype = 'f' AND cons.confrelid = pg_catalog.to_regclass('auth.users')
      AND cons.confdeltype = 'c')
    AND EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_business_fk'
      AND cons.confrelid = pg_catalog.to_regclass('public.business_profiles') AND cons.confdeltype = 'c')
  UNION ALL
  SELECT 11, 'advisor_quiet_state_insight_id_fkey references public.insights ON DELETE SET NULL',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'advisor_quiet_state_insight_id_fkey'
      AND cons.confrelid = pg_catalog.to_regclass('public.insights') AND cons.confdeltype = 'n')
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
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_table_privilege('anon', (SELECT rel.oid FROM rel), 'DELETE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'INSERT')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'UPDATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', (SELECT rel.oid FROM rel), 'DELETE')
  UNION ALL
  SELECT 15, 'service_role can select, insert, update and delete (the repository writes through it)',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'INSERT')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'UPDATE')
    AND pg_catalog.has_table_privilege('service_role', (SELECT rel.oid FROM rel), 'DELETE')
  UNION ALL
  SELECT 16, 'no trigger on the table, and no prosecdef function other than the cleanup function names it',
    (SELECT rel.oid FROM rel) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t
      WHERE t.tgrelid = (SELECT rel.oid FROM rel) AND NOT t.tgisinternal)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.prosecdef
        AND p.proname <> 'operator_test_account_cleanup'
        AND position('advisor_quiet_state' in p.prosrc) > 0)
  UNION ALL
  SELECT 17, 'information only, never a gate. ok means the table holds no rows yet (expected right after the apply)',
    CASE WHEN (SELECT rel.oid FROM rel) IS NULL THEN false
      ELSE (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml(
        'SELECT count(*) AS n FROM public.advisor_quiet_state', false, true, '')))[1]::text = '0'
    END
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
