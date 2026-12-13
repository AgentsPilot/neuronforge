-- Rollback for 20261158_crm_activity_client_message (ClickUp 1gaepaw148e)
-- Drops the one column the migration added. Nothing else.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-crm-activity-client-message-migration.sql: rows 1 to 3 must read FAIL again.
--
-- LATER THAN THAT.
-- Dropping the column discards every client message the receptionist stored since the apply. The card
-- falls back to the old quote (often empty), which is the state before this change. No other data is lost.
-- The code tolerates the column being absent (the gap read and the activity insert both retry without it),
-- so the code does not have to be rolled back first. Expect one warning log per receptionist write until
-- either the column returns or the code is rolled back.

BEGIN;

ALTER TABLE public.crm_activities
  DROP COLUMN IF EXISTS client_message;

COMMIT;
