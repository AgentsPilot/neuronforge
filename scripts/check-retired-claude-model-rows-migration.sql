-- Checker for 20261151_retired_claude_model_rows (retired Claude models, slice 3)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 8 rows. Rows 1 to 5 are gates and must say ok after the apply. Rows 6 to 8 are
-- information only, never a gate. Fewer than 8 rows is a failed check.
-- Any FAIL: re-read that row's fact once, then stop and return to SA before pasting the rollback
-- (supabase/SQL Scripts/20261151_retired_claude_model_rows_rollback.sql, supabase-ops section 4).
--
-- Run it once BEFORE the paste too (supabase-ops section 4, step 2b). Rows 1, 2 and 3 must read FAIL
-- then: the medium row still names claude-3-5-haiku-20241022 and orchestrator_fallback_model still
-- holds "claude-sonnet-4". A checker that reads all ok before the apply cannot detect it.
--
-- Rows 7 and 8 are history and must equal pre-check rows 12 and 13: the migration does not touch them.
--
-- The migration creates and drops nothing, so every table read here exists before and after the apply
-- and nothing raises on the pre-apply state. No regclass cast is used.
--
-- The retired-id pattern is the same as the pre-check's: every claude-3 and claude-2 id, instant,
-- sonnet-4 and opus-4 (May 2025), opus-4-1 and sonnet-4-5. claude-opus-4-5 is deprecated, not retired,
-- and is not matched.
WITH
pat AS (
  SELECT 'claude-(3-|2[.-]|instant|sonnet-4-20250514|opus-4-20250514|opus-4-1-|sonnet-4-5|(sonnet|opus)-4($|[^-0-9.]))'::text AS retired
),
medium AS (
  SELECT m.provider, m.model_name
  FROM public.model_routing_config AS m
  WHERE m.complexity_tier = 'medium'
),
fallback AS (
  SELECT s.value
  FROM public.system_settings_config AS s
  WHERE s.key = 'orchestrator_fallback_model'
),
tier2 AS (
  SELECT c.config_value::text AS config_value
  FROM public.ais_system_config AS c
  WHERE c.config_key = 'pilot_routing_tier2_model'
),
reviewers AS (
  SELECT r.reviewer_ai_model, count(*) AS n
  FROM public.agent_prompt_workflow_generation_sessions AS r
  GROUP BY r.reviewer_ai_model
),
checks AS (
  SELECT 1 AS ord, true AS is_gate,
    'C1 the medium routing row reads anthropic / claude-haiku-4-5-20251001' AS check_name,
    EXISTS (SELECT 1 FROM medium
      WHERE medium.provider = 'anthropic' AND medium.model_name = 'claude-haiku-4-5-20251001') AS passed,
    (SELECT string_agg(medium.provider || ' / ' || medium.model_name, '; ') FROM medium) AS detail
  UNION ALL
  SELECT 2, true, 'C2 no model_routing_config row names a retired Claude id',
    NOT EXISTS (SELECT 1 FROM public.model_routing_config AS m, pat WHERE m.model_name ~ pat.retired),
    (SELECT string_agg(m.complexity_tier || ' / ' || m.model_name, '; ' ORDER BY m.complexity_tier)
       FROM public.model_routing_config AS m, pat
       WHERE m.model_name ~ pat.retired)
  UNION ALL
  SELECT 3, true, 'C3 orchestrator_fallback_model is the jsonb string "claude-sonnet-4-6"',
    EXISTS (SELECT 1 FROM fallback WHERE fallback.value = '"claude-sonnet-4-6"'::jsonb),
    (SELECT string_agg(fallback.value::text, '; ') FROM fallback)
  UNION ALL
  SELECT 4, true, 'C4 ais_system_config pilot_routing_tier2_model is absent, or names no retired Claude id',
    NOT EXISTS (SELECT 1 FROM tier2, pat WHERE tier2.config_value ~ pat.retired),
    COALESCE((SELECT string_agg(tier2.config_value, '; ') FROM tier2), 'absent')
  UNION ALL
  SELECT 5, true, 'C5 still exactly one medium routing row and one orchestrator_fallback_model row',
    (SELECT count(*) FROM medium) = 1 AND (SELECT count(*) FROM fallback) = 1,
    'medium rows: ' || (SELECT count(*) FROM medium) || ', fallback rows: ' || (SELECT count(*) FROM fallback)
  UNION ALL
  SELECT 6, false, 'information only, never a gate: every routing row (tier / provider / model_name)',
    NULL,
    (SELECT string_agg(m.complexity_tier || ' / ' || m.provider || ' / ' || m.model_name, '; '
       ORDER BY m.complexity_tier, m.model_name)
       FROM public.model_routing_config AS m)
  UNION ALL
  SELECT 7, false, 'information only, never a gate: history, session count per reviewer_ai_model (equals pre-check row 12)',
    NULL,
    COALESCE((SELECT string_agg(COALESCE(reviewers.reviewer_ai_model, '(null)') || ': ' || reviewers.n, '; '
       ORDER BY reviewers.reviewer_ai_model) FROM reviewers), 'no sessions')
  UNION ALL
  SELECT 8, false, 'information only, never a gate: history, anthropic price rows naming a retired id (equals pre-check row 13)',
    NULL,
    (SELECT count(*)::text FROM public.ai_model_pricing AS p, pat
       WHERE p.provider = 'anthropic' AND p.model_name ~ pat.retired)
)
SELECT checks.ord,
       checks.check_name,
       CASE WHEN NOT checks.is_gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status,
       checks.detail
FROM checks
ORDER BY checks.ord;
