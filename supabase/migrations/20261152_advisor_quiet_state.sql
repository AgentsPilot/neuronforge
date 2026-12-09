-- 20261152_advisor_quiet_state. Business OS Learning Loop Phase B, slice B-4
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md SB-1, SB-3, B1-R3, B1-R8, OB-6, OB-9
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md section 2.1, section 5, section 10, SA rulings W-Q1, W-Q2, WR-1, WR-8
--
-- One row per owner and advisor recommendation type: whether cards of that type are quiet, until when,
-- and from when the next run of dismissals counts (SA ruling SB-1: state on its own row, the event in the
-- reaction store). History of spells lives in the audit trail, not here.
--
--   state         quiet_unanswered  the spell started on the press that made 3 dismissals in a row; 30 days
--                 quiet_not_now     the owner answered Not now; keeps the 30 day date
--                 quiet_not_relevant the owner answered Not relevant; until the owner brings it back
--                 shown             the owner brought it back (Show again)
--   hidden_until  set for quiet_unanswered and quiet_not_now; NULL for quiet_not_relevant (until undone,
--                 no sentinel date) and for shown. Two CHECKs make this a database fact.
--   run_from      reactions at or before it never count toward the next run (B1-R3). Written from the
--                 database time of the triggering press (WR-2), never the app clock.
--   insight_id    the card that started the spell, for the hidden list title. ON DELETE SET NULL.
--
-- UNIQUE (user_id, recommendation_type): one row per type, so a spell is asked once (the repository
-- inserts first and only on a unique violation updates a row that is not quiet now, WR-1).
--
-- RLS: the owner may SELECT their own rows. No insert, update or delete policy, and no write grant to
-- anon or authenticated: every write goes through the service role in AdvisorQuietStateRepository.
-- No function and no trigger: updated_at is set by the repository, so this file adds nothing to the
-- definer function surface.
--
-- Business-owned: advisor_quiet_state_business_fk to business_profiles(user_id) ON DELETE CASCADE NOT VALID,
-- the 20261145 pairing (the name is also added to the 20260916 array for a fresh install).
--
-- Timing (supabase-ops section 4, case 1). Additive: the deployed code never names this table, so it keeps
-- working after the apply. Apply BEFORE the B-4 PR merges, after SA code review and the user's diff
-- approval (ENV-B1), and ONLY when the merge is next: apply this file, merge, wait for the deploy to be
-- Ready, then apply the generated 20261153 and run its checker, all in ONE sitting (SA CR-B4-1).
-- The window: from this paste until the 20261153 paste, every path that calls the cleanup function refuses
-- on G-10 and G-18 (fails closed, deletes nothing): the admin Danger Zone check and delete, the admin delete
-- and anonymise, and self-service account deletion. Keep it to that one sitting.
-- Step 0 (read-only, before this paste): run scripts/precheck-test-account-cleanup-advisor-quiet-state.sql.
-- Row 1 must say ok (the 20261148 stamp is live); rows 2 to 5 read FAIL now (this table does not exist yet).
-- If row 1 fails, STOP and apply nothing: ENV-5 and ENV-7 of Phase A are owed first, or this file would open
-- a window that 20261153 cannot close.
-- The B-4 code reads the table only when a caller passes the quiet reader, and no caller does until B-5,
-- behind ADVISOR_QUIETING_ENABLED (off).
--
-- Order guard: public.insights, public.business_profiles and auth.users exist (the first DO block below
-- refuses otherwise and nothing is applied).
-- Pre-check  scripts/precheck-advisor-quiet-state.sql, every row ok
-- Checker    scripts/check-advisor-quiet-state-migration.sql, rows 1 to 16 ok after the apply
-- Rollback   supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql
--
-- IDEMPOTENT: every statement is guarded or repeatable.

BEGIN;

DO $order_guard$
BEGIN
  IF pg_catalog.to_regclass('public.insights') IS NULL
     OR pg_catalog.to_regclass('public.business_profiles') IS NULL
     OR pg_catalog.to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION '20261152: public.insights, public.business_profiles and auth.users must exist first. Nothing was applied';
  END IF;
END
$order_guard$;

CREATE TABLE IF NOT EXISTS public.advisor_quiet_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recommendation_type text NOT NULL,
  state text NOT NULL,
  hidden_until timestamptz NULL,
  run_from timestamptz NOT NULL,
  insight_id uuid NULL REFERENCES public.insights(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advisor_quiet_state_user_type_key
    UNIQUE (user_id, recommendation_type),
  CONSTRAINT advisor_quiet_state_type_length_check
    CHECK (length(recommendation_type) BETWEEN 1 AND 200),
  CONSTRAINT advisor_quiet_state_state_check
    CHECK (state IN ('quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered', 'shown')),
  CONSTRAINT advisor_quiet_state_hidden_until_set_check
    CHECK (state NOT IN ('quiet_not_now', 'quiet_unanswered') OR hidden_until IS NOT NULL),
  CONSTRAINT advisor_quiet_state_hidden_until_null_check
    CHECK (state NOT IN ('quiet_not_relevant', 'shown') OR hidden_until IS NULL)
);

COMMENT ON TABLE public.advisor_quiet_state IS
  'One row per owner and advisor recommendation type: quiet or shown, until when, and from when the next run of dismissals counts. Written only by AdvisorQuietStateRepository through the service role. Learning Loop Phase B, 20261152.';

COMMENT ON COLUMN public.advisor_quiet_state.hidden_until IS
  'Set for quiet_unanswered and quiet_not_now (30 days, OB-6). NULL for quiet_not_relevant, which means until the owner brings the type back, and for shown.';

COMMENT ON COLUMN public.advisor_quiet_state.run_from IS
  'Reactions at or before this time never count toward the next run (B1-R3). Set from the database time of the triggering press (WR-2).';

-- A per-insight delete (SET NULL) finds its rows without a scan.
CREATE INDEX IF NOT EXISTS idx_advisor_quiet_state_insight
  ON public.advisor_quiet_state (insight_id)
  WHERE insight_id IS NOT NULL;

DO $business_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname = 'advisor_quiet_state_business_fk'
      AND conrelid = 'public.advisor_quiet_state'::regclass
  ) THEN
    ALTER TABLE public.advisor_quiet_state
      ADD CONSTRAINT advisor_quiet_state_business_fk
      FOREIGN KEY (user_id) REFERENCES public.business_profiles(user_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
END
$business_fk$;

ALTER TABLE public.advisor_quiet_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their own advisor quiet state" ON public.advisor_quiet_state;
CREATE POLICY "Owners read their own advisor quiet state"
  ON public.advisor_quiet_state FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- Writes only through the service role. anon gets nothing at all.
REVOKE ALL ON public.advisor_quiet_state FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.advisor_quiet_state FROM authenticated;
GRANT ALL ON public.advisor_quiet_state TO service_role;

-- Post-condition: the table, RLS, the one read policy and no client write. A wrong shape aborts the apply.
DO $post$
BEGIN
  IF pg_catalog.to_regclass('public.advisor_quiet_state') IS NULL THEN
    RAISE EXCEPTION '20261152: public.advisor_quiet_state is missing';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = 'public.advisor_quiet_state'::regclass) THEN
    RAISE EXCEPTION '20261152: RLS is not enabled on public.advisor_quiet_state';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_policies AS p
      WHERE p.schemaname = 'public' AND p.tablename = 'advisor_quiet_state') <> 1 THEN
    RAISE EXCEPTION '20261152: public.advisor_quiet_state must carry exactly one policy';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.advisor_quiet_state', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.advisor_quiet_state', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.advisor_quiet_state', 'DELETE')
     OR pg_catalog.has_table_privilege('anon', 'public.advisor_quiet_state', 'SELECT') THEN
    RAISE EXCEPTION '20261152: a client role can still read or write public.advisor_quiet_state';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname = 'advisor_quiet_state_insight_id_fkey'
      AND conrelid = 'public.advisor_quiet_state'::regclass
  ) THEN
    RAISE EXCEPTION '20261152: the insight link must be named advisor_quiet_state_insight_id_fkey (the cleanup review names it)';
  END IF;
END
$post$;

COMMIT;
