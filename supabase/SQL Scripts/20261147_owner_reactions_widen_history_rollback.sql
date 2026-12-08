-- Rollback for 20261147_owner_reactions_widen_history (Learning Loop Phase A, slice 6, M-2)
-- Drops the indexes, constraints and columns the migration added and restores the five NOT NULLs.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-owner-reactions-widen-history-migration.sql: rows 1 to 15 must read FAIL again (row 16 is the unchanged action CHECK and reads ok throughout).
--
-- IT REFUSES, AND ROLLS BACK NOTHING, WHILE ANY ROW NEEDS THE WIDENED SHAPE.
-- A Needs-you reaction or exposure row has no insight_id, detector_id, category or severity, and may have no
-- action. NOT NULL cannot come back over such a row without deleting it, and deleting the owner reactions is
-- not a rollback. No known undo for data (workplan risk R-9): on a refusal, stop and escalate to SA and the
-- user. Never delete the rows to make this file pass.
--
-- LATER THAN THE APPLY SITTING, TWO WARNINGS.
-- 1. Roll the CODE back first. The slice 6 code selects the new columns, and with them gone the owner
--    history read fails (the advisor then ranks neutral, logged at error) and every reaction write fails.
-- 2. Roll back the generated 20261148 first (its own rollback file), so the cleanup function stops
--    reviewing a link that is gone. Its G-18 review of a missing constraint is harmless, so the order is
--    a tidiness rule, not a fault.

BEGIN;

DO $refuse$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.owner_insight_history AS h
    WHERE h.insight_id IS NULL OR h.action IS NULL OR h.detector_id IS NULL OR h.category IS NULL OR h.severity IS NULL
  ) THEN
    RAISE EXCEPTION '20261147 rollback refused: reaction or exposure rows exist that NOT NULL cannot hold. No known undo for data; escalate to SA and the user';
  END IF;
END
$refuse$;

DROP INDEX IF EXISTS public.owner_insight_history_one_exposure_per_day;
DROP INDEX IF EXISTS public.idx_owner_insight_history_hidden_until;
DROP INDEX IF EXISTS public.owner_insight_history_one_aged_out;
DROP INDEX IF EXISTS public.idx_owner_insight_history_send_decision;
DROP INDEX IF EXISTS public.owner_insight_history_one_reaction_per_decision;

ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_send_decision_id_fkey;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_exposure_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_hidden_until_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_held_reaction_has_gap_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_action_or_reaction_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_names_an_item_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_draft_outcome_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_surface_check;
ALTER TABLE public.owner_insight_history DROP CONSTRAINT IF EXISTS owner_insight_history_reaction_check;

ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS exposure_day;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS hidden_until;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS send_decision_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS surface;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS draft_outcome;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS created_by_sender;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS contact_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS entity_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS entity_type;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS action_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS gap_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS job_id;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS sub_reason;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS reaction;
ALTER TABLE public.owner_insight_history DROP COLUMN IF EXISTS recommendation_type;

ALTER TABLE public.owner_insight_history ALTER COLUMN insight_id SET NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN action SET NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN detector_id SET NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN category SET NOT NULL;
ALTER TABLE public.owner_insight_history ALTER COLUMN severity SET NOT NULL;

COMMENT ON TABLE public.owner_insight_history IS 'Tracks user interactions with insights for preference learning';

COMMIT;
