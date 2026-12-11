-- Checker for 20261147_owner_reactions_widen_history (Learning Loop Phase A, slice 6, M-2, ENV-7)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 16 rows. Every row must say ok after the apply. Any FAIL row: re-read that catalog fact once,
-- then stop and paste the output back (supabase-ops section 4, step 6). Never a blind rollback: once a
-- reaction row exists the rollback refuses (no known undo for data).
-- Run it once BEFORE the paste too. Rows 1 to 15 must read FAIL then, which proves this checker can fail.
-- Row 16 is the unchanged 20260801 action check and reads ok before and after.
-- Catalog evidence only (to_regclass, pg_attribute, pg_constraint, pg_index), nothing raises before the apply.
WITH
history AS (
  SELECT pg_catalog.to_regclass('public.owner_insight_history') AS oid
),
cons AS (
  SELECT c.conname, c.contype, c.confrelid, c.confdeltype, pg_catalog.pg_get_constraintdef(c.oid) AS def
  FROM pg_catalog.pg_constraint AS c
  WHERE c.conrelid = (SELECT history.oid FROM history)
),
idx AS (
  SELECT ic.relname, i.indisunique, i.indnatts, pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS pred
  FROM pg_catalog.pg_index AS i
  JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
  WHERE i.indrelid = (SELECT history.oid FROM history)
),
checks AS (
  SELECT 1 AS ord, 'insight_id, action, detector_id, category and severity are nullable' AS check_name,
    (SELECT history.oid FROM history) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND a.attnotnull AND NOT a.attisdropped
        AND a.attname IN ('insight_id', 'action', 'detector_id', 'category', 'severity')) AS passed
  UNION ALL
  SELECT 2, 'all 15 new columns exist, send_decision_id uuid, hidden_until timestamptz, exposure_day date',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND NOT a.attisdropped AND NOT a.attnotnull
        AND a.attname IN ('recommendation_type', 'reaction', 'sub_reason', 'job_id', 'gap_id', 'action_id',
                          'entity_type', 'entity_id', 'contact_id', 'created_by_sender', 'draft_outcome',
                          'surface', 'send_decision_id', 'hidden_until', 'exposure_day')) = 15
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = (SELECT history.oid FROM history)
      AND a.attname = 'send_decision_id' AND a.atttypid = 'uuid'::regtype)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = (SELECT history.oid FROM history)
      AND a.attname = 'hidden_until' AND a.atttypid = 'timestamptz'::regtype)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = (SELECT history.oid FROM history)
      AND a.attname = 'exposure_day' AND a.atttypid = 'date'::regtype)
  UNION ALL
  SELECT 3, 'the reaction check allows exactly approved, edited, dismissed, ignored, expired',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_reaction_check'
      AND cons.def LIKE '%approved%' AND cons.def LIKE '%edited%' AND cons.def LIKE '%dismissed%'
      AND cons.def LIKE '%ignored%' AND cons.def LIKE '%expired%' AND cons.def NOT LIKE '%viewed%')
  UNION ALL
  SELECT 4, 'a row names an item: num_nonnulls of insight_id, gap_id, send_decision_id is at least 1',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_names_an_item_check'
      AND cons.def LIKE '%num_nonnulls(insight_id, gap_id, send_decision_id) >= 1%')
  UNION ALL
  SELECT 5, 'a row has an action or a reaction',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_action_or_reaction_check'
      AND cons.def LIKE '%action IS NOT NULL%' AND cons.def LIKE '%reaction IS NOT NULL%')
  UNION ALL
  SELECT 6, 'a reaction to a held send carries its gap id (SR-2)',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_held_reaction_has_gap_check'
      AND cons.def LIKE '%send_decision_id IS NULL%' AND cons.def LIKE '%gap_id IS NOT NULL%')
  UNION ALL
  SELECT 7, 'hidden_until only on a dismissal',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_hidden_until_check'
      AND cons.def LIKE '%hidden_until IS NULL%' AND cons.def LIKE '%dismissed%')
  UNION ALL
  SELECT 8, 'exposure_day only on a viewed Needs-you row with a gap and an entity',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_exposure_check'
      AND cons.def LIKE '%exposure_day IS NULL%' AND cons.def LIKE '%viewed%' AND cons.def LIKE '%entity_id IS NOT NULL%')
  UNION ALL
  SELECT 9, 'the surface check allows advisor, needs_you, briefing, system',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_surface_check'
      AND cons.def LIKE '%advisor%' AND cons.def LIKE '%needs_you%' AND cons.def LIKE '%briefing%' AND cons.def LIKE '%system%')
  UNION ALL
  SELECT 10, 'the draft_outcome check allows the draftOutcome.ts vocabulary',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_draft_outcome_check'
      AND cons.def LIKE '%sent_as_drafted%' AND cons.def LIKE '%no_draft%' AND cons.def LIKE '%unknown%')
  UNION ALL
  SELECT 11, 'send_decision_id references client_send_decisions ON DELETE SET NULL',
    EXISTS (SELECT 1 FROM cons WHERE cons.conname = 'owner_insight_history_send_decision_id_fkey'
      AND cons.contype = 'f' AND cons.confrelid = pg_catalog.to_regclass('public.client_send_decisions')
      AND cons.confdeltype = 'n')
  UNION ALL
  SELECT 12, 'one reaction per held decision: partial UNIQUE on send_decision_id',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'owner_insight_history_one_reaction_per_decision'
      AND idx.indisunique AND idx.indnatts = 1
      AND idx.pred LIKE '%send_decision_id IS NOT NULL%' AND idx.pred LIKE '%reaction IS NOT NULL%')
  UNION ALL
  SELECT 13, 'one aged_out record per user, gap and entity: partial UNIQUE',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'owner_insight_history_one_aged_out'
      AND idx.indisunique AND idx.indnatts = 3 AND idx.pred LIKE '%aged_out%')
  UNION ALL
  SELECT 14, 'the active hides index on (user_id, hidden_until) exists',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_owner_insight_history_hidden_until'
      AND idx.indnatts = 2 AND idx.pred LIKE '%hidden_until IS NOT NULL%')
  UNION ALL
  SELECT 15, 'one exposure row per user, gap, entity and day: a PLAIN UNIQUE index on 4 columns',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'owner_insight_history_one_exposure_per_day'
      AND idx.indisunique AND idx.indnatts = 4 AND idx.pred IS NULL)
  UNION ALL
  SELECT 16, 'the 20260801 action check is still there, unchanged (it never allowed a NULL-only row to fail)',
    EXISTS (SELECT 1 FROM cons WHERE cons.contype = 'c'
      AND cons.def LIKE '%viewed%acted%dismissed%snoozed%automated%')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
