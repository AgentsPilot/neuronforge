-- 20261148 pre-check (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5, slice 6, ENV-7). Read-only, one SELECT
-- It returns 4 rows. Every row must say ok. Any FAIL row stops the apply. Run by the main session or DO through a read-only transaction
-- It proves the live cleanup function is the 20261146 one and not the 20261148 one, that 20261147 was applied first with its
-- link to client_send_decisions, and that the link deletes as SET NULL. If row 1 says FAIL, stop and escalate to TL. Never chain
-- 20261148 onto another predecessor
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the live 8 argument cleanup function holds the 20261146 stamp fa50185c72f31d79 and not the 20261148 stamp b539a94df6677165' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('fa50185c72f31d79' in p.prosrc) > 0)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('b539a94df6677165' in p.prosrc) > 0) AS passed
  UNION ALL
  SELECT 2, 'public.owner_insight_history.send_decision_id exists (20261147 was applied first)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = pg_catalog.to_regclass('public.owner_insight_history') AND a.attname = 'send_decision_id' AND NOT a.attisdropped)
  UNION ALL
  SELECT 3, 'its link owner_insight_history_send_decision_id_fkey points at client_send_decisions, the link this file reviews for G-18',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'owner_insight_history_send_decision_id_fkey'
        AND con.conrelid = pg_catalog.to_regclass('public.owner_insight_history')
        AND con.confrelid = pg_catalog.to_regclass('public.client_send_decisions'))
  UNION ALL
  SELECT 4, 'the link deletes as SET NULL, so removing a decision never removes or blocks a reaction',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'owner_insight_history_send_decision_id_fkey'
        AND con.conrelid = pg_catalog.to_regclass('public.owner_insight_history')
        AND con.confdeltype = 'n')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
