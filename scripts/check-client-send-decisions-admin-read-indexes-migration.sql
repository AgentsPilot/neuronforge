-- Checker for 20261154_client_send_decisions_admin_read_indexes (Learning Loop Phase B, finalize round)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 7 gate rows and 2 info rows (rows 8 and 9, never a gate). Every gate row must say ok after the apply.
-- Run it once BEFORE the paste too: rows 1 to 4 must read FAIL then, which proves this checker can fail.
-- Rows 5 to 7 (the table and the three Phase A indexes) read ok before and after.
-- Any FAIL row after the apply: re-read that catalog fact once (rows 8 and 9 print the live definitions),
-- then stop and paste the output back (supabase-ops section 4, step 6). The rollback holds no data and can
-- be pasted in the same sitting.
--
-- Rows 1 and 3 compare the EXACT definition pg_get_indexdef writes for each new index, so a missing column,
-- a different order or a different predicate fails. No predicate names decision (SA Code Review: Finalize,
-- ruling 1): the window index has none, the lookback's is send_failed_at IS NULL only.
-- Catalog evidence only (to_regclass, pg_index, pg_class); nothing raises before the apply.
WITH
decisions AS (
  SELECT pg_catalog.to_regclass('public.client_send_decisions') AS oid
),
idx AS (
  SELECT ic.relname, i.indisvalid, i.indisready, pg_catalog.pg_get_indexdef(i.indexrelid) AS def
  FROM pg_catalog.pg_index AS i
  JOIN pg_catalog.pg_class AS ic ON ic.oid = i.indexrelid
  WHERE i.indrelid = (SELECT decisions.oid FROM decisions)
),
expected AS (
  SELECT 'idx_client_send_decisions_admin_window' AS relname,
    'CREATE INDEX idx_client_send_decisions_admin_window ON public.client_send_decisions USING btree (created_at, id)' AS expected_def
  UNION ALL
  SELECT 'idx_client_send_decisions_admin_lookback',
    'CREATE INDEX idx_client_send_decisions_admin_lookback ON public.client_send_decisions USING btree (job_id, entity_id, created_at) WHERE (send_failed_at IS NULL)'
),
checks AS (
  SELECT 1 AS ord, 'idx_client_send_decisions_admin_window is (created_at, id), not partial, exactly' AS check_name,
    EXISTS (SELECT 1 FROM idx JOIN expected ON expected.relname = idx.relname
      WHERE idx.relname = 'idx_client_send_decisions_admin_window' AND idx.def = expected.expected_def) AS passed, true AS gate
  UNION ALL
  SELECT 2, 'idx_client_send_decisions_admin_window is valid and ready',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_admin_window' AND idx.indisvalid AND idx.indisready), true
  UNION ALL
  SELECT 3, 'idx_client_send_decisions_admin_lookback is (job_id, entity_id, created_at) WHERE send_failed_at IS NULL, exactly',
    EXISTS (SELECT 1 FROM idx JOIN expected ON expected.relname = idx.relname
      WHERE idx.relname = 'idx_client_send_decisions_admin_lookback' AND idx.def = expected.expected_def), true
  UNION ALL
  SELECT 4, 'idx_client_send_decisions_admin_lookback is valid and ready',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_admin_lookback' AND idx.indisvalid AND idx.indisready), true
  UNION ALL
  SELECT 5, 'public.client_send_decisions exists (20261145)',
    (SELECT decisions.oid FROM decisions) IS NOT NULL, true
  UNION ALL
  SELECT 6, 'the Phase A claim index is unchanged: (user_id, job_id, entity_id, created_at DESC) WHERE decision IN (pass, owner)',
    EXISTS (SELECT 1 FROM idx WHERE idx.relname = 'idx_client_send_decisions_claim'
      AND idx.def LIKE '%(user_id, job_id, entity_id, created_at DESC)%' AND idx.def LIKE '%pass%owner%'), true
  UNION ALL
  SELECT 7, 'the Phase A expiry and holds indexes are still there',
    (SELECT count(*) FROM idx WHERE idx.relname IN ('idx_client_send_decisions_expiry', 'idx_client_send_decisions_holds')) = 2, true
  UNION ALL
  SELECT 8, 'info, never a gate. live admin_window definition: '
      || coalesce((SELECT idx.def FROM idx WHERE idx.relname = 'idx_client_send_decisions_admin_window'), 'absent'),
    true, false
  UNION ALL
  SELECT 9, 'info, never a gate. live admin_lookback definition: '
      || coalesce((SELECT idx.def FROM idx WHERE idx.relname = 'idx_client_send_decisions_admin_lookback'), 'absent'),
    true, false
)
SELECT checks.ord, checks.check_name,
  CASE WHEN NOT checks.gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
