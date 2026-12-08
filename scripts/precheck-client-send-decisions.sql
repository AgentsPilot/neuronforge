-- Pre-check for 20261145_client_send_decisions (Learning Loop Phase A, slice 5a, M-1)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 9 rows. Every row must say ok, or stop and apply nothing.
--
-- Rows 1 and 2 prove the objects are not there yet, so a surprise production shape refuses here
-- instead of half-applying. Rows 3 to 5 prove what the migration depends on: auth.users,
-- business_profiles with a unique user_id (the business_fk target) and hashtextextended (the lock key).
--
-- Rows 6 to 8 prove what the slice 5a code depends on when the gate refuses a queued row. It closes the
-- row in its own queue as skipped. payment_reminders.status must carry NO check constraint, so the new
-- documented value skipped needs no DDL. lead_responses and insight_actions must already allow skipped.
-- Row 9 proves the checker can fail: the business_fk name is free.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
status_checks AS (
  SELECT c.conrelid, pg_catalog.pg_get_constraintdef(c.oid) AS def
  FROM pg_catalog.pg_constraint AS c
  WHERE c.contype = 'c'
    AND c.conrelid IN (
      pg_catalog.to_regclass('public.payment_reminders'),
      pg_catalog.to_regclass('public.lead_responses'),
      pg_catalog.to_regclass('public.insight_actions')
    )
    AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%status%'
),
checks AS (
  SELECT 1 AS ord, 'public.client_send_decisions does not exist yet' AS check_name,
    pg_catalog.to_regclass('public.client_send_decisions') IS NULL AS passed
  UNION ALL
  SELECT 2, 'public.claim_client_send does not exist yet',
    pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)') IS NULL
  UNION ALL
  SELECT 3, 'auth.users exists (the user_id reference)',
    pg_catalog.to_regclass('auth.users') IS NOT NULL
  UNION ALL
  SELECT 4, 'business_profiles.user_id is unique (the business_fk target)',
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = pg_catalog.to_regclass('public.business_profiles')
        AND i.indisunique
        AND i.indnatts = 1
        AND a.attname = 'user_id'
    )
  UNION ALL
  SELECT 5, 'hashtextextended(text, bigint) exists (the advisory lock key)',
    pg_catalog.to_regprocedure('pg_catalog.hashtextextended(text, bigint)') IS NOT NULL
  UNION ALL
  SELECT 6, 'payment_reminders.status carries no check constraint (skipped needs no DDL)',
    pg_catalog.to_regclass('public.payment_reminders') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM status_checks AS s WHERE s.conrelid = pg_catalog.to_regclass('public.payment_reminders'))
  UNION ALL
  SELECT 7, 'lead_responses.status check allows skipped',
    EXISTS (SELECT 1 FROM status_checks AS s
      WHERE s.conrelid = pg_catalog.to_regclass('public.lead_responses') AND s.def LIKE '%skipped%')
  UNION ALL
  SELECT 8, 'insight_actions.status check allows skipped',
    EXISTS (SELECT 1 FROM status_checks AS s
      WHERE s.conrelid = pg_catalog.to_regclass('public.insight_actions') AND s.def LIKE '%skipped%')
  UNION ALL
  SELECT 9, 'no constraint named client_send_decisions_business_fk exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c WHERE c.conname = 'client_send_decisions_business_fk')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
