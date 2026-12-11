-- Pre-check for 20261157_invoice_reminder_schedule_defaults (Invoice reminders never early)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 4 gate rows and 7 info rows (rows 5 to 11, never a gate). Every gate row must say ok, or stop
-- and apply nothing.
--
-- Row 1 proves the table exists. Row 2 proves both columns exist as integer[]. Rows 3 and 4 prove the
-- defaults are still the ones 20261157 replaces ({3,1} and {1,3,7}), so the apply lands on the shape it was
-- written for, and the checker's rows 1 and 2 can fail before it.
-- Rows 5 to 7 count profiles in total and those holding exactly each old default (expected: all of them).
-- Rows 8 and 9 count profiles ALREADY holding the new lists (expected 0): the rollback moves those too.
-- Row 10 counts queued "due soon" reminders written for day -1 (pending upcoming_due, metadata.daysBefore 1):
-- they are not touched by the migration; once BOTH the migration and the new code are live, the send-time
-- check cancels them (the list no longer holds 1).
-- Row 11 counts profiles holding an EMPTY list in either column (SA C2). STOP RULE: if it is not 0, ask the
-- owner before the apply. The new code reads an empty list as "the default", so those businesses would go
-- from never reminded to the full schedule.
-- Catalog evidence and plain counts; nothing here raises on the pre-apply state.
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
  SELECT 1 AS ord, 'public.business_profiles exists' AS check_name,
    (SELECT profiles.oid FROM profiles) IS NOT NULL AS passed, true AS gate
  UNION ALL
  SELECT 2, 'payment_reminder_days_before and payment_overdue_reminder_days exist as integer[]',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT profiles.oid FROM profiles) AND NOT a.attisdropped
        AND a.attname IN ('payment_reminder_days_before', 'payment_overdue_reminder_days')
        AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'integer[]') = 2, true
  UNION ALL
  SELECT 3, 'payment_reminder_days_before default is still {3,1}',
    EXISTS (SELECT 1 FROM defaults WHERE defaults.attname = 'payment_reminder_days_before'
      AND defaults.def = '''{3,1}''::integer[]'), true
  UNION ALL
  SELECT 4, 'payment_overdue_reminder_days default is still {1,3,7}',
    EXISTS (SELECT 1 FROM defaults WHERE defaults.attname = 'payment_overdue_reminder_days'
      AND defaults.def = '''{1,3,7}''::integer[]'), true
  UNION ALL
  SELECT 5, 'info, never a gate. profiles in total: '
      || (SELECT count(*) FROM public.business_profiles)::text, true, false
  UNION ALL
  SELECT 6, 'info, never a gate. profiles holding exactly {3,1} before due: '
      || (SELECT count(*) FROM public.business_profiles
          WHERE payment_reminder_days_before = '{3,1}'::integer[])::text, true, false
  UNION ALL
  SELECT 7, 'info, never a gate. profiles holding exactly {1,3,7} overdue: '
      || (SELECT count(*) FROM public.business_profiles
          WHERE payment_overdue_reminder_days = '{1,3,7}'::integer[])::text, true, false
  UNION ALL
  SELECT 8, 'info, never a gate. profiles already holding {3} before due (the rollback would move them): '
      || (SELECT count(*) FROM public.business_profiles
          WHERE payment_reminder_days_before = '{3}'::integer[])::text, true, false
  UNION ALL
  SELECT 9, 'info, never a gate. profiles already holding {3,7} overdue (the rollback would move them): '
      || (SELECT count(*) FROM public.business_profiles
          WHERE payment_overdue_reminder_days = '{3,7}'::integer[])::text, true, false
  UNION ALL
  SELECT 10, 'info, never a gate. pending day -1 "due soon" reminders the code will cancel at send time: '
      || (SELECT count(*) FROM public.payment_reminders
          WHERE status = 'pending' AND reminder_type = 'upcoming_due'
            AND metadata ->> 'daysBefore' = '1')::text, true, false
  UNION ALL
  SELECT 11, 'info, never a gate (stop and ask the owner if not 0). profiles holding an empty list in either column: '
      || (SELECT count(*) FROM public.business_profiles
          WHERE cardinality(payment_reminder_days_before) = 0
             OR cardinality(payment_overdue_reminder_days) = 0)::text, true, false
)
SELECT checks.ord, checks.check_name,
  CASE WHEN NOT checks.gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
