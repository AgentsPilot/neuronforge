-- 20261157_invoice_reminder_schedule_defaults. Invoice reminders never early
-- Workplan docs/workplans/BUSINESS_OS_INVOICE_REMINDERS_NEVER_EARLY_WORKPLAN.md (C8)
--
-- The owner's schedule for every business (final, 2026-12-09): one friendly note 3 days before the due
-- date, the due-day note, then overdue reminders on days 3 and 7, and the chaser stops. The collection agent
-- (if installed) takes over from day 8. Nothing 1 day before. The 3-day spacing between any two invoice
-- emails to one client is code (the pre-send gate), not data, and is not part of this file.
--
-- WHY A MIGRATION. PaymentReminderService reads business_profiles.payment_reminder_days_before and
-- payment_overdue_reminder_days FIRST and uses its own lists only as a fallback. Both columns were added by
-- 20260723_enhance_payments.sql with the defaults {3,1} and {1,3,7}, every profile carries them, and no UI
-- ever wrote anything else. So a change to the code fallback never reached a client: they were reminded on
-- day -3, -1, 0, +1, +3 and +7, three mornings running around the due date.
--
-- WHAT IT DOES, in one transaction:
--   1. column defaults: payment_reminder_days_before to {3}, payment_overdue_reminder_days to {3,7}
--      (the same lists as lib/payments/reminderSchedule.ts; reminderScheduleIsOneSchedule.guard.test.ts
--      fails if the newest migration and the code disagree);
--   2. rows that still hold EXACTLY the old default move to the new one. A row holding anything else was
--      set by somebody on purpose and is left as it is.
-- Nothing else: no function, no grant, no policy, no other table.
--
-- updated_at (SA S8): the UPDATE fires the business_profiles timestamp trigger, so every moved profile's
-- updated_at becomes the apply time (the admin users list shows it). That is this migration, not owner
-- activity. The currency lock trigger is UPDATE OF currency and does not fire.
--
-- QUEUED DAY -1 NOTES (SA C4). payment_reminders rows already queued for day -1 are not touched here. They
-- stop only when BOTH this migration and the new code are live: the new code's send-time check cancels a
-- "due soon" row whose day is no longer on the business's list, and the list loses day 1 only here. Before
-- the apply the list still holds 1, and the old code sends them whatever the list says. So apply in the
-- same sitting as the merge and deploy, to keep both windows short.
--
-- Timing (supabase-ops section 4, case 1). The deployed code keeps working against the new values: it reads
-- whatever list the row holds (its own fallback is [3] and [3,7,14], used only for a missing row). The new
-- code works against the old values too (it reads them). Neither order breaks anything; the same-sitting
-- rule above is about the day -1 notes. Only after SA has reviewed it and the owner has approved the diff.
--
-- Order guard: both columns exist as integer[] on public.business_profiles; otherwise nothing is applied.
-- Pre-check  scripts/precheck-invoice-reminder-schedule-defaults.sql, rows 1 to 4 ok (rows 5 to 11 are info;
--            row 11, profiles holding an EMPTY list, must be 0 or the owner is asked first)
-- Checker    scripts/check-invoice-reminder-schedule-defaults-migration.sql, rows 1 to 4 FAIL before the
--            apply and ok after it (row 5 reads ok throughout, rows 6 and 7 are info)
-- Rollback   supabase/SQL Scripts/20261157_invoice_reminder_schedule_defaults_rollback.sql
--
-- IDEMPOTENT: setting a default twice is the same default, and the updates match only the old values.
-- lock_timeout 3s: ALTER COLUMN SET DEFAULT takes a brief ACCESS EXCLUSIVE lock on business_profiles, which
-- every dashboard load reads. A timed-out apply rolls back whole and is simply run again.

BEGIN;

SET LOCAL lock_timeout = '3s';

DO $order_guard$
BEGIN
  IF (
    SELECT count(*) FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = pg_catalog.to_regclass('public.business_profiles')
      AND NOT a.attisdropped
      AND a.attname IN ('payment_reminder_days_before', 'payment_overdue_reminder_days')
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'integer[]'
  ) <> 2 THEN
    RAISE EXCEPTION '20261157: business_profiles.payment_reminder_days_before / payment_overdue_reminder_days are missing or not integer[]';
  END IF;
END
$order_guard$;

ALTER TABLE public.business_profiles
  ALTER COLUMN payment_reminder_days_before SET DEFAULT '{3}'::integer[],
  ALTER COLUMN payment_overdue_reminder_days SET DEFAULT '{3,7}'::integer[];

UPDATE public.business_profiles
   SET payment_reminder_days_before = '{3}'::integer[]
 WHERE payment_reminder_days_before = '{3,1}'::integer[];

UPDATE public.business_profiles
   SET payment_overdue_reminder_days = '{3,7}'::integer[]
 WHERE payment_overdue_reminder_days = '{1,3,7}'::integer[];

-- Post-condition: both defaults are the new lists and no row still holds an old default.
DO $post$
DECLARE
  profiles regclass := pg_catalog.to_regclass('public.business_profiles');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attrdef AS d
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = profiles AND a.attname = 'payment_reminder_days_before'
      AND pg_catalog.pg_get_expr(d.adbin, d.adrelid) = '''{3}''::integer[]'
  ) THEN
    RAISE EXCEPTION '20261157: the payment_reminder_days_before default is not {3}';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attrdef AS d
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = profiles AND a.attname = 'payment_overdue_reminder_days'
      AND pg_catalog.pg_get_expr(d.adbin, d.adrelid) = '''{3,7}''::integer[]'
  ) THEN
    RAISE EXCEPTION '20261157: the payment_overdue_reminder_days default is not {3,7}';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.business_profiles
    WHERE payment_reminder_days_before = '{3,1}'::integer[]
       OR payment_overdue_reminder_days = '{1,3,7}'::integer[]
  ) THEN
    RAISE EXCEPTION '20261157: a profile still holds an old default list';
  END IF;
END
$post$;

COMMIT;
