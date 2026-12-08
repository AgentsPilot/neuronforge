-- Pre-check for 20261147_owner_reactions_widen_history (Learning Loop Phase A, slice 6, M-2)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 9 gate rows and 1 info row (row 10, never a gate). Every gate row must say ok, or stop and apply nothing.
--
-- Rows 1 and 2 prove the table is the 20260801 shape the migration relaxes: it exists and its five relaxed
-- columns are still NOT NULL. Row 3 proves none of the 15 new columns exists yet. Rows 4 and 5 prove what the
-- new link needs: client_send_decisions (20261145) with a primary key on id. Row 6 proves the 20260801 action
-- check is there, which the migration leaves unchanged. Rows 7 to 9 prove the checker can fail: the new
-- constraint and index names are free. Row 10 reports the column count (10 in the repository: id, user_id,
-- insight_id, action, detector_id, category, severity, time_to_action_seconds, was_helpful, created_at).
-- A different count is not a gate, but read it before the paste and say why.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
history AS (
  SELECT pg_catalog.to_regclass('public.owner_insight_history') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.owner_insight_history exists' AS check_name,
    (SELECT history.oid FROM history) IS NOT NULL AS passed, true AS gate
  UNION ALL
  SELECT 2, 'insight_id, action, detector_id, category and severity are still NOT NULL (the 20260801 shape)',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND a.attnotnull AND NOT a.attisdropped
        AND a.attname IN ('insight_id', 'action', 'detector_id', 'category', 'severity')) = 5, true
  UNION ALL
  SELECT 3, 'none of the 15 new columns exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND NOT a.attisdropped
        AND a.attname IN ('recommendation_type', 'reaction', 'sub_reason', 'job_id', 'gap_id', 'action_id',
                          'entity_type', 'entity_id', 'contact_id', 'created_by_sender', 'draft_outcome',
                          'surface', 'send_decision_id', 'hidden_until', 'exposure_day')), true
  UNION ALL
  SELECT 4, 'public.client_send_decisions exists (20261145 was applied first)',
    pg_catalog.to_regclass('public.client_send_decisions') IS NOT NULL, true
  UNION ALL
  SELECT 5, 'client_send_decisions has a primary key on id (the send_decision_id target)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE i.indrelid = pg_catalog.to_regclass('public.client_send_decisions')
        AND i.indisprimary AND i.indnatts = 1 AND a.attname = 'id'), true
  UNION ALL
  SELECT 6, 'the 20260801 action check is present (left unchanged)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid = (SELECT history.oid FROM history) AND c.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%viewed%acted%dismissed%snoozed%automated%'), true
  UNION ALL
  SELECT 7, 'no constraint named owner_insight_history_send_decision_id_fkey exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c WHERE c.conname = 'owner_insight_history_send_decision_id_fkey'), true
  UNION ALL
  SELECT 8, 'no constraint named owner_insight_history_names_an_item_check exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c WHERE c.conname = 'owner_insight_history_names_an_item_check'), true
  UNION ALL
  SELECT 9, 'no index named owner_insight_history_one_exposure_per_day exists yet',
    pg_catalog.to_regclass('public.owner_insight_history_one_exposure_per_day') IS NULL, true
  UNION ALL
  SELECT 10, 'info, never a gate. live column count is ' || (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND a.attnum > 0 AND NOT a.attisdropped)::text || ', the repository says 10',
    true, false
)
SELECT checks.ord, checks.check_name,
  CASE WHEN NOT checks.gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
