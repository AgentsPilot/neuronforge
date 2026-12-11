-- Rollback for 20261151_retired_claude_model_rows (retired Claude models, slice 3)
-- Workplan docs/workplans/RETIRED_CLAUDE_MODELS_WORKPLAN.md, Slice 3 (S3-2)
--
-- Restores the exact values the pre-check read before the apply:
--   1. public.model_routing_config, tier medium, provider anthropic: model_name claude-3-5-haiku-20241022
--   2. public.system_settings_config, key orchestrator_fallback_model: the jsonb string "claude-sonnet-4"
-- Known undo: both are scalar values, so nothing is lost. Each UPDATE touches only a row that holds the
-- value 20261151 wrote, so a row changed by hand since the apply is left alone. updated_at is set to
-- now(); its value from before the apply is not restored.
--
-- Restoring puts the retired ids back. Nothing deployed reads either row, so that breaks nothing, but the
-- rows are then wrong again, which is the reason 20261151 exists.
--
-- Paste only if the checker fails after the apply and SA agrees (supabase-ops section 4). Then run the
-- checker again: rows 1, 2 and 3 should read FAIL, as they did before the apply.

BEGIN;

UPDATE public.model_routing_config
SET model_name = 'claude-3-5-haiku-20241022',
    updated_at = now()
WHERE complexity_tier = 'medium'
  AND provider = 'anthropic'
  AND model_name = 'claude-haiku-4-5-20251001';

UPDATE public.system_settings_config
SET value = '"claude-sonnet-4"'::jsonb,
    updated_at = now()
WHERE key = 'orchestrator_fallback_model'
  AND value = '"claude-sonnet-4-6"'::jsonb;

-- Post-condition: neither value 20261151 wrote is left. A row that still holds one aborts the rollback.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.model_routing_config
    WHERE complexity_tier = 'medium'
      AND model_name = 'claude-haiku-4-5-20251001'
  ) THEN
    RAISE EXCEPTION '20261151 rollback: the medium routing row still names claude-haiku-4-5-20251001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.system_settings_config
    WHERE key = 'orchestrator_fallback_model'
      AND value = '"claude-sonnet-4-6"'::jsonb
  ) THEN
    RAISE EXCEPTION '20261151 rollback: orchestrator_fallback_model still names claude-sonnet-4-6';
  END IF;
END $$;

COMMIT;
