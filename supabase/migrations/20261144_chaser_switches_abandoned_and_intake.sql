-- 20261144_chaser_switches_abandoned_and_intake. Business OS Learning Loop Phase A, slice 2 (OQ-15)
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md OQ-15 (owner decision), F-4 superseded
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 7, SA rulings W-Q1, W-Q2, SR-7, SR-14
--
-- Two automatic client senders ran with no owner switch at all: the abandoned-checkout recovery email
-- (sendAbandonedRecoveries, the abandoned-bookings cron) and the day-before intake reminder
-- (IntakeReminderService, the intake-reminders cron). The owner decided each gets a visible switch.
-- This adds one consent column per sender on public.business_profiles, read by the senders and shown
-- on the team card through the OPERATIONAL_AUTOMATIONS registry.
--
-- Existing businesses keep today's behaviour: ADD COLUMN ... NOT NULL DEFAULT true gives every existing
-- row the value true without a table rewrite. New businesses start off: SET DEFAULT false right after,
-- in the same transaction, so a row created later reads false. Both steps land together or not at all.
-- A business with no profile row has no value, and the senders read that as off (SA SR-7).
--
-- Nothing else changes: no other table, function, index, policy, trigger or grant.
--
-- Timing (supabase-ops section 4, case 1). The deployed code never names these columns, so it keeps
-- working after the apply. Apply BEFORE the slice 2 PR merges, after SA code review and the user's diff
-- approval. The slice 2 code DOES name them and fails closed without them: both senders would send
-- nothing, which takes away a send businesses get today. So this apply must come first.
--
-- Order guard: none beyond public.business_profiles existing.
-- Pre-check  scripts/precheck-chaser-switches-abandoned-intake.sql, every row ok (rows 5 and 6 are the
--            SR-7 count of businesses with recent activity and no profile row; it must be 0)
-- Checker    scripts/check-chaser-switches-abandoned-intake-migration.sql, rows 1 to 5 ok after the apply
-- Rollback   supabase/SQL Scripts/20261144_chaser_switches_abandoned_and_intake_rollback.sql
--
-- IDEMPOTENT: every statement is guarded or repeatable, and the post-condition below checks the shape
-- (not the values, which owners change), so a second run is harmless.

BEGIN;

ALTER TABLE public.business_profiles
  ADD COLUMN IF NOT EXISTS abandoned_recovery_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS intake_reminder_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.business_profiles
  ALTER COLUMN abandoned_recovery_enabled SET DEFAULT false,
  ALTER COLUMN intake_reminder_enabled SET DEFAULT false;

COMMENT ON COLUMN public.business_profiles.abandoned_recovery_enabled IS
  'Owner consent for the abandoned-checkout recovery email (sendAbandonedRecoveries, the abandoned-bookings cron): one email with a link back, at most one per address per week. Existing businesses were set true when this column was added by 20261144, because they had been receiving it with no switch; new businesses start false. A business with no profile row is treated as off. Learning Loop Phase A, OQ-15.';

COMMENT ON COLUMN public.business_profiles.intake_reminder_enabled IS
  'Owner consent for the day-before intake reminder (IntakeReminderService, the intake-reminders cron): one reminder to a client whose intake form was sent and not yet filled in. Existing businesses were set true when this column was added by 20261144, because they had been receiving it with no switch; new businesses start false. A business with no profile row is treated as off. Learning Loop Phase A, OQ-15.';

-- Post-condition: both columns are boolean, NOT NULL and default false. A wrong shape aborts the apply.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'business_profiles'
      AND column_name = 'abandoned_recovery_enabled'
      AND data_type = 'boolean'
      AND is_nullable = 'NO'
      AND column_default = 'false'
  ) THEN
    RAISE EXCEPTION '20261144: abandoned_recovery_enabled is not boolean NOT NULL DEFAULT false';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'business_profiles'
      AND column_name = 'intake_reminder_enabled'
      AND data_type = 'boolean'
      AND is_nullable = 'NO'
      AND column_default = 'false'
  ) THEN
    RAISE EXCEPTION '20261144: intake_reminder_enabled is not boolean NOT NULL DEFAULT false';
  END IF;
END $$;

COMMIT;
