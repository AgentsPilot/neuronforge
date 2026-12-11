-- Rollback for 20261149_expire_held_sends (Learning Loop Phase A, slice 7, M-3)
-- Drops the expiry function the migration created. Nothing else: no table, column or row is touched.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-expire-held-sends-migration.sql: rows 1 to 8 must read FAIL again.
--
-- LATER THAN THAT, TWO NOTES.
-- 1. Roll the CODE back first. The slice 7 lead-response cron step calls this function on every run;
--    without it each run logs one error and expires nothing. Holds then stay held past their three days
--    (nothing is sent either way: a held row is never dispatched), and their card keeps showing.
-- 2. Rows the function already expired stay expired, and their ignored reactions stay recorded. That is
--    the record of what happened; this rollback does not and should not undo it.

BEGIN;

DROP FUNCTION IF EXISTS public.expire_held_sends(integer);

COMMIT;
