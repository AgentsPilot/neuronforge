-- Rollback for 20261152_advisor_quiet_state (Learning Loop Phase B, slice B-4)
-- Drops the read policy and the quiet-state table the migration created. Nothing else.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-advisor-quiet-state-migration.sql: rows 1 to 16 must read FAIL again.
--
-- LATER THAN THAT (SA WR-8).
-- Before ENV-B4 the table is empty. After ENV-B4: no known undo for data. Dropping the table discards
-- owners Not relevant answers (their cards return, which is the fail-open direction).
-- Switch the flag off (ENV-B4 rollback: remove ADVISOR_QUIETING_ENABLED and redeploy) before any table rollback.
-- Roll back the generated 20261153 first (its own rollback file), so the cleanup function does not name a
-- table that is gone. Step A skips an absent table, so the order is a tidiness rule, not a fault.
-- Roll the CODE back too, or keep the flag off: the B-5 press and dashboard read this table while the flag
-- is on, and fail open (nothing hidden, nothing asked) while it is missing.

BEGIN;

DROP POLICY IF EXISTS "Owners read their own advisor quiet state" ON public.advisor_quiet_state;

DROP TABLE IF EXISTS public.advisor_quiet_state;

COMMIT;
