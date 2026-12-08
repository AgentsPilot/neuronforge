-- Rollback for 20261144_chaser_switches_abandoned_and_intake (Learning Loop Phase A, slice 2, OQ-15)
-- Drops the two consent columns the migration added to public.business_profiles. Nothing else.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-chaser-switches-abandoned-intake-migration.sql: rows 1 to 5 must read FAIL again.
--
-- LATER THAN THAT, TWO WARNINGS.
-- 1. No known undo for data: once an owner has turned either switch off, dropping the column loses that
--    choice, and re-applying 20261144 would set it back to true. Ask SA and the user before rolling back.
-- 2. Roll the CODE back first. The slice 2 code names these columns and fails closed without them: with
--    the columns gone, both senders send nothing at all.

BEGIN;

ALTER TABLE public.business_profiles
  DROP COLUMN IF EXISTS abandoned_recovery_enabled,
  DROP COLUMN IF EXISTS intake_reminder_enabled;

COMMIT;
