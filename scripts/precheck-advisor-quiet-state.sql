-- Pre-check for 20261152_advisor_quiet_state (Learning Loop Phase B, slice B-4, ENV-B1)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 7 rows. Every row must say ok, or stop and apply nothing.
--
-- Row 1 proves the table is not there yet, so a surprise production shape refuses here instead of
-- half-applying. Rows 2 to 5 prove what the migration depends on: public.insights with its id key (the
-- insight link target), auth.users, and business_profiles with a unique user_id (the business_fk target).
-- Rows 6 and 7 prove the checker can fail: no constraint and no policy of the reviewed names exist yet.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
checks AS (
  SELECT 1 AS ord, 'public.advisor_quiet_state does not exist yet' AS check_name,
    pg_catalog.to_regclass('public.advisor_quiet_state') IS NULL AS passed
  UNION ALL
  SELECT 2, 'public.insights exists (the insight link target)',
    pg_catalog.to_regclass('public.insights') IS NOT NULL
  UNION ALL
  SELECT 3, 'public.insights.id is its primary key (the insight link references it)',
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = pg_catalog.to_regclass('public.insights')
        AND i.indisprimary
        AND i.indnatts = 1
        AND a.attname = 'id'
    )
  UNION ALL
  SELECT 4, 'auth.users exists (the user_id reference)',
    pg_catalog.to_regclass('auth.users') IS NOT NULL
  UNION ALL
  SELECT 5, 'business_profiles.user_id is unique (the business_fk target)',
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = pg_catalog.to_regclass('public.business_profiles')
        AND i.indisunique
        AND i.indnatts = 1
        AND a.attname = 'user_id'
    )
  UNION ALL
  SELECT 6, 'no constraint named advisor_quiet_state_business_fk or advisor_quiet_state_insight_id_fkey exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conname IN ('advisor_quiet_state_business_fk', 'advisor_quiet_state_insight_id_fkey'))
  UNION ALL
  SELECT 7, 'no policy on a table named advisor_quiet_state exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies AS p
      WHERE p.schemaname = 'public' AND p.tablename = 'advisor_quiet_state')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
