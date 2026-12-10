-- Checker for 20261157_invoice_reminder_schedule_defaults (Invoice reminders never early)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 5 gate rows and 2 info rows (rows 6 and 7, never a gate). Every gate row must say ok after the
-- apply.
-- Run it once BEFORE the paste too: rows 1 to 4 must read FAIL then, which proves this checker can fail
-- (the defaults are still {3,1} / {1,3,7} and the profiles still hold them). Row 5 reads ok throughout.
-- Any FAIL row after the apply: re-read that fact once (rows 6 and 7 print the live distributions), then stop
-- and paste the output back (supabase-ops section 4, step 6). The rollback is
-- supabase/SQL Scripts/20261157_invoice_reminder_schedule_defaults_rollback.sql.
--
-- Rows 1 and 2 compare the EXACT default expression Postgres stores, so a different list fails.
-- Catalog evidence and plain counts; nothing raises before the apply.
WITH
profiles AS (
  SELECT pg_catalog.to_regclass('public.business_profiles') AS oid
),
defaults AS (
  SELECT a.attname, pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS def
  FROM pg_catalog.pg_attribute AS a
  LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = (SELECT profiles.oid FROM profiles) AND NOT a.attisdropped
    AND a.attname IN ('payment_reminder_days_before', 'payment_overdue_reminder_days')
),
checks AS (
  SELECT 1 AS ord, 'payment_reminder_days_before default is {3}, exactly' AS check_name,
    EXISTS (SELECT 1 FROM defaults WHERE defaults.attname = 'payment_reminder_days_before'
      AND defaults.def = '''{3}''::integer[]') AS passed, true AS gate
  UNION ALL
  SELECT 2, 'payment_overdue_reminder_days default is {3,7}, exactly',
    EXISTS (SELECT 1 FROM defaults WHERE defaults.attname = 'payment_overdue_reminder_days'
      AND defaults.def = '''{3,7}''::integer[]'), true
  UNION ALL
  SELECT 3, 'no profile still holds the old before-due list {3,1}',
    NOT EXISTS (SELECT 1 FROM public.business_profiles
      WHERE payment_reminder_days_before = '{3,1}'::integer[]), true
  UNION ALL
  SELECT 4, 'no profile still holds the old overdue list {1,3,7}',
    NOT EXISTS (SELECT 1 FROM public.business_profiles
      WHERE payment_overdue_reminder_days = '{1,3,7}'::integer[]), true
  UNION ALL
  SELECT 5, 'both columns are still integer[]',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT profiles.oid FROM profiles) AND NOT a.attisdropped
        AND a.attname IN ('payment_reminder_days_before', 'payment_overdue_reminder_days')
        AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'integer[]') = 2, true
  UNION ALL
  SELECT 6, 'info, never a gate. before-due lists held (value: count): '
      || coalesce((SELECT string_agg(v || ': ' || n, ', ' ORDER BY v)
          FROM (SELECT coalesce(payment_reminder_days_before::text, 'null') AS v, count(*)::text AS n
                FROM public.business_profiles GROUP BY 1) AS dist), 'none'), true, false
  UNION ALL
  SELECT 7, 'info, never a gate. overdue lists held (value: count): '
      || coalesce((SELECT string_agg(v || ': ' || n, ', ' ORDER BY v)
          FROM (SELECT coalesce(payment_overdue_reminder_days::text, 'null') AS v, count(*)::text AS n
                FROM public.business_profiles GROUP BY 1) AS dist), 'none'), true, false
)
SELECT checks.ord, checks.check_name,
  CASE WHEN NOT checks.gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
