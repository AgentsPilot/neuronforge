-- Pre-check for 20261149_expire_held_sends (Learning Loop Phase A, slice 7, M-3, ENV-8)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 9 rows. Every row must say ok, or stop and apply nothing.
--
-- Row 1 proves the function is not there yet, so a surprise production shape refuses here instead of
-- being replaced silently. Rows 2 to 9 prove what the function body names: the 20261145 decision store
-- with its hold lifecycle columns and expiry index, and the 20261147 reaction columns, their checks and
-- the one reaction per decision index the ON CONFLICT clause infers.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
decisions AS (
  SELECT pg_catalog.to_regclass('public.client_send_decisions') AS oid
),
history AS (
  SELECT pg_catalog.to_regclass('public.owner_insight_history') AS oid
),
history_cons AS (
  SELECT c.conname, pg_catalog.pg_get_constraintdef(c.oid) AS def
  FROM pg_catalog.pg_constraint AS c
  WHERE c.conrelid = (SELECT history.oid FROM history)
),
checks AS (
  SELECT 1 AS ord, 'public.expire_held_sends(integer) does not exist yet' AS check_name,
    pg_catalog.to_regprocedure('public.expire_held_sends(integer)') IS NULL AS passed
  UNION ALL
  SELECT 2, 'public.client_send_decisions exists (20261145)',
    (SELECT decisions.oid FROM decisions) IS NOT NULL
  UNION ALL
  SELECT 3, 'client_send_decisions has hold_status, expires_at, resolved_at, sender, contact_id',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT decisions.oid FROM decisions) AND NOT a.attisdropped
        AND a.attname IN ('hold_status', 'expires_at', 'resolved_at', 'sender', 'contact_id')) = 5
  UNION ALL
  SELECT 4, 'the expiry index idx_client_send_decisions_expiry exists',
    pg_catalog.to_regclass('public.idx_client_send_decisions_expiry') IS NOT NULL
  UNION ALL
  SELECT 5, 'owner_insight_history has the eight reaction columns the function writes (20261147)',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND NOT a.attisdropped AND NOT a.attnotnull
        AND a.attname IN ('reaction', 'sub_reason', 'recommendation_type', 'gap_id', 'surface',
                          'job_id', 'created_by_sender', 'send_decision_id')) = 8
  UNION ALL
  SELECT 6, 'insight_id, action, detector_id, category and severity are nullable (20261147)',
    (SELECT history.oid FROM history) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT history.oid FROM history) AND a.attnotnull AND NOT a.attisdropped
        AND a.attname IN ('insight_id', 'action', 'detector_id', 'category', 'severity'))
  UNION ALL
  SELECT 7, 'the reaction check allows ignored and the surface check allows system',
    EXISTS (SELECT 1 FROM history_cons WHERE history_cons.conname = 'owner_insight_history_reaction_check'
      AND history_cons.def LIKE '%ignored%')
    AND EXISTS (SELECT 1 FROM history_cons WHERE history_cons.conname = 'owner_insight_history_surface_check'
      AND history_cons.def LIKE '%system%')
  UNION ALL
  SELECT 8, 'the one reaction per decision index is unique and partial on send_decision_id',
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
      WHERE i.indrelid = (SELECT history.oid FROM history)
        AND ic.relname = 'owner_insight_history_one_reaction_per_decision'
        AND i.indisunique
        AND i.indpred IS NOT NULL
    )
  UNION ALL
  SELECT 9, 'service_role exists (the one role granted EXECUTE)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'service_role')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
