-- 20261151_retired_claude_model_rows. Retired Claude models, slice 3 (two configuration rows)
-- Requirement docs/requirements/RETIRED_CLAUDE_MODELS_REQUIREMENT.md section 3, SA Review (slice 3)
-- Workplan docs/workplans/RETIRED_CLAUDE_MODELS_WORKPLAN.md, Slice 3, SA ruling R-4
--
-- Anthropic has retired the Claude models these two rows name, and the API answers 404 for a retired
-- id. No deployed code reads either row today, but a future reader (or a revived script) would pick up
-- the retired id and fail. This corrects the two values and nothing else:
--   1. public.model_routing_config, tier medium, provider anthropic:
--      model_name claude-3-5-haiku-20241022 -> claude-haiku-4-5-20251001
--   2. public.system_settings_config, key orchestrator_fallback_model (value is jsonb):
--      the jsonb string "claude-sonnet-4" -> the jsonb string "claude-sonnet-4-6"
-- Each UPDATE is scoped by its tier or key AND by the old value, so a re-run, or a row already fixed by
-- hand, updates nothing. updated_at is set to now() on both rows; updated_by is left as it is.
-- History is kept: ai_model_pricing and the session reviewer_ai_model values are not touched.
--
-- Timing (supabase-ops section 4, case 1). No deployed code reads either row, so the deployed code keeps
-- working against the new values. Apply BEFORE the slice 3 PR merges, after SA review of this SQL and
-- the user's diff approval: the staging project first, then the production project.
--
-- Pre-check  scripts/precheck-retired-claude-model-rows.sql, gate rows 1 to 8 ok (stop on any FAIL)
-- Checker    scripts/check-retired-claude-model-rows-migration.sql, gate rows 1 to 5 ok after the apply.
--            Run it once before the paste too: rows 1, 2 and 3 must read FAIL then (step 2b).
-- Rollback   supabase/SQL Scripts/20261151_retired_claude_model_rows_rollback.sql
--
-- IDEMPOTENT: both UPDATEs match only the old value, and the post-condition checks that neither old
-- value is left, so a second run changes nothing and passes.

BEGIN;

UPDATE public.model_routing_config
SET model_name = 'claude-haiku-4-5-20251001',
    updated_at = now()
WHERE complexity_tier = 'medium'
  AND provider = 'anthropic'
  AND model_name = 'claude-3-5-haiku-20241022';

UPDATE public.system_settings_config
SET value = '"claude-sonnet-4-6"'::jsonb,
    updated_at = now()
WHERE key = 'orchestrator_fallback_model'
  AND value = '"claude-sonnet-4"'::jsonb;

-- Post-condition: neither old value is left. A row that still holds one aborts the whole apply.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.model_routing_config
    WHERE complexity_tier = 'medium'
      AND model_name = 'claude-3-5-haiku-20241022'
  ) THEN
    RAISE EXCEPTION '20261151: the medium routing row still names claude-3-5-haiku-20241022';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.system_settings_config
    WHERE key = 'orchestrator_fallback_model'
      AND value = '"claude-sonnet-4"'::jsonb
  ) THEN
    RAISE EXCEPTION '20261151: orchestrator_fallback_model still names claude-sonnet-4';
  END IF;
END $$;

COMMIT;
