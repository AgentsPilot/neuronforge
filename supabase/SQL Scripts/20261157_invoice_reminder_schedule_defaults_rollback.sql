-- Rollback for 20261157_invoice_reminder_schedule_defaults (Invoice reminders never early)
-- Restores the column defaults {3,1} / {1,3,7} and moves rows holding exactly {3} / {3,7} back.
--
-- WHEN: in the same sitting as the apply if the checker fails (supabase-ops section 4, rollback rule), or
-- later if the owner reverses the schedule decision.
-- CAVEAT, data: a row that ALREADY held {3} or {3,7} before 20261157 is moved to the old list too. The
-- pre-check's info rows 8 and 9 report how many there were before the apply (expected 0); if they were not
-- 0, compare against that output before pasting this.
-- Rolling back the CODE alone needs no rollback here: the old code reads whatever list the row holds, so
-- it keeps the {3} / {3,7} schedule (its own fallback, [3] / [3,7,14], is only for a missing row).
-- The profile timestamp trigger fires here too: moved profiles get the rollback time as updated_at.
-- Then re-run scripts/check-invoice-reminder-schedule-defaults-migration.sql: rows 1 to 4 must read FAIL again.

BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.business_profiles
  ALTER COLUMN payment_reminder_days_before SET DEFAULT '{3,1}'::integer[],
  ALTER COLUMN payment_overdue_reminder_days SET DEFAULT '{1,3,7}'::integer[];

UPDATE public.business_profiles
   SET payment_reminder_days_before = '{3,1}'::integer[]
 WHERE payment_reminder_days_before = '{3}'::integer[];

UPDATE public.business_profiles
   SET payment_overdue_reminder_days = '{1,3,7}'::integer[]
 WHERE payment_overdue_reminder_days = '{3,7}'::integer[];

COMMIT;
