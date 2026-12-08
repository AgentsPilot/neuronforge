-- 20261147_owner_reactions_widen_history. Business OS Learning Loop Phase A, slice 6 (M-2)
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md A1-R1 to A1-R14, SA ruling R-1, R-5, R-6
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5 (M-2), section 11, SA rulings W-Q6, W-Q10, SR-2
--
-- owner_insight_history becomes the ONE reaction store (SA ruling R-1): advisor card actions, as today,
-- and from slice 6 every owner reaction to a Needs-you item or a held send, in the D-1 vocabulary.
-- No second reaction table. OwnerReactionRepository stays its only reader and writer.
--
-- What changes
--   1. insight_id, action, detector_id, category and severity lose NOT NULL (W-Q6 adds action).
--      A Needs-you row has no insight, and a reaction row may have no action. The action CHECK of
--      20260801 is unchanged.
--   2. New nullable columns: recommendation_type, reaction, sub_reason, job_id, gap_id, action_id,
--      entity_type, entity_id, contact_id, created_by_sender, draft_outcome, surface,
--      send_decision_id (FK to client_send_decisions, ON DELETE SET NULL), hidden_until, exposure_day.
--   3. CHECKs: the reaction vocabulary; a row names an item (insight, gap or held decision); a row has
--      an action or a reaction; a reaction to a held send also carries its gap id (SR-2, so a deleted
--      decision row can never leave a row that names nothing); hidden_until only on a dismissal; an
--      exposure day only on a viewed Needs-you row.
--   4. Indexes: one reaction per held decision (partial UNIQUE); one aged_out record per gap and
--      entity (partial UNIQUE, A1-R11, written in slice 7); the active hides lookup; one exposure row
--      per user, gap, entity and business-local day (W-Q10).
--
-- The exposure UNIQUE is a PLAIN unique index, not the partial one the workplan sketched. PostgREST
-- can only name a conflict target by columns, and Postgres infers a partial index only when the
-- statement repeats its predicate, so the gaps route could not skip a duplicate against a partial one.
-- It is equivalent: NULLs never conflict, exposure_day is NULL on every non-exposure row, and the
-- exposure CHECK keeps exposure_day off every other kind of row. Recorded as S6-D1 for the SA.
--
-- Timing (supabase-ops section 4, case 1). Relaxing NOT NULL and adding nullable columns, checks that
-- every existing row already meets, and indexes keep the deployed code working: the old advisor write
-- still sets every column it set before. Apply BEFORE the slice 6 PR merges, after SA code review and
-- the user's diff approval. The slice 6 code selects the new columns, so without this apply the owner
-- history read fails and the advisor ranks neutral (logged once at error, never wrong).
-- Then apply the generated 20261148 right after the slice 6 deploy is Ready, in the same sitting.
--
-- Order guard: public.owner_insight_history and public.client_send_decisions (20261145) exist; the
-- post-condition below refuses otherwise and nothing is applied.
-- Pre-check  scripts/precheck-owner-reactions-widen-history.sql, every row ok
-- Checker    scripts/check-owner-reactions-widen-history-migration.sql, rows 1 to 16 ok after the apply
-- Rollback   supabase/SQL Scripts/20261147_owner_reactions_widen_history_rollback.sql (refuses once
--            reaction rows exist: no known undo for that data)
--
-- IDEMPOTENT: every statement is guarded or repeatable.

BEGIN;

ALTER TABLE public.owner_insight_history ALTER COLUMN insight_id DROP NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN action DROP NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN detector_id DROP NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN category DROP NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN severity DROP NOT NULL;

ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS recommendation_type text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS reaction text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS sub_reason text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS job_id text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS gap_id text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS action_id text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS entity_type text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS entity_id text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS contact_id uuid NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS created_by_sender text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS draft_outcome text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS surface text NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS send_decision_id uuid NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS hidden_until timestamptz NULL;
ALTER TABLE public.owner_insight_history ADD COLUMN IF NOT EXISTS exposure_day date NULL;

DO $constraints$
DECLARE
  history regclass := 'public.owner_insight_history'::regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_reaction_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_reaction_check
      CHECK (reaction IS NULL OR reaction IN ('approved', 'edited', 'dismissed', 'ignored', 'expired'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_surface_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_surface_check
      CHECK (surface IS NULL OR surface IN ('advisor', 'needs_you', 'briefing', 'system'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_draft_outcome_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_draft_outcome_check
      CHECK (draft_outcome IS NULL OR draft_outcome IN ('sent_as_drafted', 'edited', 'no_draft', 'unknown'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_names_an_item_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_names_an_item_check
      CHECK (num_nonnulls(insight_id, gap_id, send_decision_id) >= 1);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_action_or_reaction_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_action_or_reaction_check
      CHECK (action IS NOT NULL OR reaction IS NOT NULL);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_held_reaction_has_gap_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_held_reaction_has_gap_check
      CHECK (send_decision_id IS NULL OR gap_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_hidden_until_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_hidden_until_check
      CHECK (hidden_until IS NULL OR reaction = 'dismissed');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_exposure_check') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_exposure_check
      CHECK (exposure_day IS NULL OR (action = 'viewed' AND reaction IS NULL AND gap_id IS NOT NULL AND entity_id IS NOT NULL));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = history AND conname = 'owner_insight_history_send_decision_id_fkey') THEN
    ALTER TABLE public.owner_insight_history ADD CONSTRAINT owner_insight_history_send_decision_id_fkey
      FOREIGN KEY (send_decision_id) REFERENCES public.client_send_decisions(id) ON DELETE SET NULL;
  END IF;
END
$constraints$;

-- One reaction per held decision (R-1). The slice 7 expiry inserts with ON CONFLICT DO NOTHING against it.
CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_reaction_per_decision
  ON public.owner_insight_history (send_decision_id)
  WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL;

-- The ON DELETE SET NULL lookup when a decision row is deleted.
CREATE INDEX IF NOT EXISTS idx_owner_insight_history_send_decision
  ON public.owner_insight_history (send_decision_id)
  WHERE send_decision_id IS NOT NULL;

-- One aged_out record per gap and entity (A1-R11, written by the slice 7 cron step).
CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_aged_out
  ON public.owner_insight_history (user_id, gap_id, entity_id)
  WHERE sub_reason = 'aged_out';

-- The active hides read of the gaps route (Not now, A1-R7).
CREATE INDEX IF NOT EXISTS idx_owner_insight_history_hidden_until
  ON public.owner_insight_history (user_id, hidden_until)
  WHERE hidden_until IS NOT NULL;

-- One exposure row per user, gap, entity and business-local day (W-Q10). Plain on purpose, see the header.
CREATE UNIQUE INDEX IF NOT EXISTS owner_insight_history_one_exposure_per_day
  ON public.owner_insight_history (user_id, gap_id, entity_id, exposure_day);

COMMENT ON TABLE public.owner_insight_history IS
  'The one owner reaction store (Learning Loop Phase A, 20261147). Advisor card actions (action, insight_id) and every owner reaction to a Needs-you item or a held send in the D-1 vocabulary (reaction, gap_id, send_decision_id), plus one viewed row per Needs-you item per business-local day (exposure_day). Read and written only through OwnerReactionRepository; interpreted only by learnAttention.';

COMMENT ON COLUMN public.owner_insight_history.reaction IS
  'approved, edited, dismissed, ignored or expired (D-1). NULL on a legacy advisor row and on an exposure row; those are read through the A1-R1 mapping, never backfilled (OQ-4).';

COMMENT ON COLUMN public.owner_insight_history.send_decision_id IS
  'The held send this reaction answers. ON DELETE SET NULL, so every such row also carries gap_id (SR-2) and still names an item after the decision is gone.';

COMMENT ON COLUMN public.owner_insight_history.hidden_until IS
  'Not now: the Needs-you row stays off the list until this instant, the start of the next business-local day or 24 hours (R-6). Only on a dismissal.';

COMMENT ON COLUMN public.owner_insight_history.exposure_day IS
  'The business-local day a Needs-you row was shown (W-Q10), the denominator of every Needs-you rate. Only on a viewed row with a gap and an entity.';

-- Post-condition: a wrong shape aborts the apply.
DO $post$
DECLARE
  history regclass := pg_catalog.to_regclass('public.owner_insight_history');
BEGIN
  IF history IS NULL THEN
    RAISE EXCEPTION '20261147: public.owner_insight_history is missing';
  END IF;
  IF pg_catalog.to_regclass('public.client_send_decisions') IS NULL THEN
    RAISE EXCEPTION '20261147: public.client_send_decisions is missing (apply 20261145 first)';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = history AND a.attnotnull AND NOT a.attisdropped
      AND a.attname IN ('insight_id', 'action', 'detector_id', 'category', 'severity')
  ) THEN
    RAISE EXCEPTION '20261147: a relaxed column is still NOT NULL';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = history AND NOT a.attisdropped
        AND a.attname IN ('recommendation_type', 'reaction', 'sub_reason', 'job_id', 'gap_id', 'action_id',
                          'entity_type', 'entity_id', 'contact_id', 'created_by_sender', 'draft_outcome',
                          'surface', 'send_decision_id', 'hidden_until', 'exposure_day')) <> 15 THEN
    RAISE EXCEPTION '20261147: not every new column is present';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid = history
        AND c.conname IN ('owner_insight_history_reaction_check', 'owner_insight_history_surface_check',
                          'owner_insight_history_draft_outcome_check', 'owner_insight_history_names_an_item_check',
                          'owner_insight_history_action_or_reaction_check',
                          'owner_insight_history_held_reaction_has_gap_check',
                          'owner_insight_history_hidden_until_check', 'owner_insight_history_exposure_check',
                          'owner_insight_history_send_decision_id_fkey')) <> 9 THEN
    RAISE EXCEPTION '20261147: not every new constraint is present';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid = history AND c.conname = 'owner_insight_history_send_decision_id_fkey'
        AND c.confrelid = pg_catalog.to_regclass('public.client_send_decisions') AND c.confdeltype = 'n') THEN
    RAISE EXCEPTION '20261147: send_decision_id must reference client_send_decisions ON DELETE SET NULL';
  END IF;
END
$post$;

COMMIT;
