-- Pre-check for 20261151_retired_claude_model_rows (retired Claude models, slice 3)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 13 rows: rows 1 to 8 are gates, rows 9 to 13 are information only, never a gate.
-- Every gate must say ok before the migration is handed over. Any FAIL: stop and apply nothing.
-- Row 8 FAIL in particular means a routing tier other than medium names a retired id. The migration
-- fixes only medium, so the checker would then fail after the apply: stop and return to SA (R-4c).
--
-- Record rows 9 to 13 per environment. Rows 12 and 13 are history (session reviewer models, retired
-- price rows); the checker prints the same two rows, and they must match after the apply.
--
-- Every table read here exists before and after the apply (the migration creates and drops nothing).
-- Rows 1 and 2 find the two target tables with to_regclass; if the query raises instead of returning
-- rows, a table is missing: stop.
--
-- The retired-id pattern covers the families Anthropic has retired (requirement section 1): every
-- claude-3 and claude-2 id, instant, sonnet-4 and opus-4 (May 2025), opus-4-1 and sonnet-4-5.
-- It does not cover claude-opus-4-5, which is deprecated but still callable.
WITH
pat AS (
  SELECT 'claude-(3-|2[.-]|instant|sonnet-4-20250514|opus-4-20250514|opus-4-1-|sonnet-4-5|(sonnet|opus)-4($|[^-0-9.]))'::text AS retired
),
mrc_cols AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = pg_catalog.to_regclass('public.model_routing_config')
    AND a.attnum > 0
    AND NOT a.attisdropped
),
ssc_cols AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = pg_catalog.to_regclass('public.system_settings_config')
    AND a.attnum > 0
    AND NOT a.attisdropped
),
asc_cols AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = pg_catalog.to_regclass('public.ais_system_config')
    AND a.attnum > 0
    AND NOT a.attisdropped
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
    'public.model_routing_config exists' AS check_name,
    pg_catalog.to_regclass('public.model_routing_config') IS NOT NULL AS passed,
    NULL::text AS detail
  UNION ALL
  SELECT 2, true, 'public.system_settings_config exists',
    pg_catalog.to_regclass('public.system_settings_config') IS NOT NULL,
    NULL
  UNION ALL
  SELECT 3, true, 'system_settings_config: key is text and value is jsonb (the migration compares and writes jsonb)',
    EXISTS (SELECT 1 FROM ssc_cols WHERE ssc_cols.attname = 'key' AND ssc_cols.type_name = 'text')
      AND EXISTS (SELECT 1 FROM ssc_cols WHERE ssc_cols.attname = 'value' AND ssc_cols.type_name = 'jsonb'),
    (SELECT string_agg(ssc_cols.attname || ' ' || ssc_cols.type_name, ', ' ORDER BY ssc_cols.attname)
       FROM ssc_cols WHERE ssc_cols.attname IN ('key', 'value'))
  UNION ALL
  SELECT 4, true, 'model_routing_config: complexity_tier, provider and model_name are text',
    (SELECT count(*) FROM mrc_cols
       WHERE mrc_cols.attname IN ('complexity_tier', 'provider', 'model_name')
         AND mrc_cols.type_name = 'text') = 3,
    (SELECT string_agg(mrc_cols.attname || ' ' || mrc_cols.type_name, ', ' ORDER BY mrc_cols.attname)
       FROM mrc_cols WHERE mrc_cols.attname IN ('complexity_tier', 'provider', 'model_name'))
  UNION ALL
  SELECT 5, true, 'both tables have updated_at (timestamptz); the migration sets it on both rows',
    EXISTS (SELECT 1 FROM mrc_cols
      WHERE mrc_cols.attname = 'updated_at' AND mrc_cols.type_name = 'timestamp with time zone')
      AND EXISTS (SELECT 1 FROM ssc_cols
      WHERE ssc_cols.attname = 'updated_at' AND ssc_cols.type_name = 'timestamp with time zone'),
    NULL
  UNION ALL
  SELECT 6, true, 'exactly one medium routing row, and it reads anthropic / claude-3-5-haiku-20241022',
    (SELECT count(*) FROM medium) = 1
      AND EXISTS (SELECT 1 FROM medium
        WHERE medium.provider = 'anthropic' AND medium.model_name = 'claude-3-5-haiku-20241022'),
    (SELECT string_agg(medium.provider || ' / ' || medium.model_name, '; ') FROM medium)
  UNION ALL
  SELECT 7, true, 'exactly one orchestrator_fallback_model row, and its value is the jsonb string "claude-sonnet-4"',
    (SELECT count(*) FROM fallback) = 1
      AND EXISTS (SELECT 1 FROM fallback WHERE fallback.value = '"claude-sonnet-4"'::jsonb),
    (SELECT string_agg(fallback.value::text || ' (' || jsonb_typeof(fallback.value) || ')', '; ') FROM fallback)
  UNION ALL
  SELECT 8, true, 'no routing row other than medium names a retired Claude id (FAIL: stop, return to SA)',
    NOT EXISTS (SELECT 1 FROM public.model_routing_config AS m, pat
      WHERE m.complexity_tier <> 'medium' AND m.model_name ~ pat.retired),
    (SELECT string_agg(m.complexity_tier || ' / ' || m.model_name, '; ' ORDER BY m.complexity_tier)
       FROM public.model_routing_config AS m, pat
       WHERE m.complexity_tier <> 'medium' AND m.model_name ~ pat.retired)
  UNION ALL
  SELECT 9, false, 'information only, never a gate: every routing row (tier / provider / model_name)',
    NULL,
    (SELECT string_agg(m.complexity_tier || ' / ' || m.provider || ' / ' || m.model_name, '; '
       ORDER BY m.complexity_tier, m.model_name)
       FROM public.model_routing_config AS m)
  UNION ALL
  SELECT 10, false, 'information only, never a gate: orchestrator_fallback_model value and jsonb type',
    NULL,
    (SELECT string_agg(fallback.value::text || ' (' || jsonb_typeof(fallback.value) || ')', '; ') FROM fallback)
  UNION ALL
  SELECT 11, false, 'information only, never a gate: ais_system_config pilot_routing_tier2_model (absent or its value)',
    NULL,
    COALESCE((SELECT string_agg(tier2.config_value, '; ') FROM tier2), 'absent')
      || ' [config_value type: '
      || COALESCE((SELECT asc_cols.type_name FROM asc_cols WHERE asc_cols.attname = 'config_value'), 'not found')
      || ']'
  UNION ALL
  SELECT 12, false, 'information only, never a gate: history, session count per reviewer_ai_model',
    NULL,
    COALESCE((SELECT string_agg(COALESCE(reviewers.reviewer_ai_model, '(null)') || ': ' || reviewers.n, '; '
       ORDER BY reviewers.reviewer_ai_model) FROM reviewers), 'no sessions')
  UNION ALL
  SELECT 13, false, 'information only, never a gate: history, anthropic price rows naming a retired id',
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
