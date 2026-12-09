-- 20261153 pre-check (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md section 5, slice B-4, ENV-B2). Read-only, one SELECT
-- It returns 5 rows. Every row must say ok. Any FAIL row stops the apply. Run by the main session or DO through a read-only transaction
-- It proves the live cleanup function is the 20261148 one and not the 20261153 one, that 20261152 was applied first with its
-- two outbound links, and that nothing points at advisor_quiet_state. If row 1 says FAIL, stop and escalate to TL. Never chain
-- 20261153 onto another predecessor
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the live 8 argument cleanup function holds the 20261148 stamp b539a94df6677165 and not the 20261153 stamp 49ea0b3534cde1b2' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('b539a94df6677165' in p.prosrc) > 0)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('49ea0b3534cde1b2' in p.prosrc) > 0) AS passed
  UNION ALL
  SELECT 2, 'public.advisor_quiet_state exists (20261152 was applied first)',
    pg_catalog.to_regclass('public.advisor_quiet_state') IS NOT NULL
  UNION ALL
  SELECT 3, 'its business_fk to business_profiles exists, a link this file reviews for G-18',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'advisor_quiet_state_business_fk'
        AND con.conrelid = pg_catalog.to_regclass('public.advisor_quiet_state')
        AND con.confrelid = pg_catalog.to_regclass('public.business_profiles'))
  UNION ALL
  SELECT 4, 'its insight link advisor_quiet_state_insight_id_fkey points at insights and deletes as SET NULL, the other link this file reviews',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'advisor_quiet_state_insight_id_fkey'
        AND con.conrelid = pg_catalog.to_regclass('public.advisor_quiet_state')
        AND con.confrelid = pg_catalog.to_regclass('public.insights')
        AND con.confdeltype = 'n')
  UNION ALL
  SELECT 5, 'no foreign key points at public.advisor_quiet_state',
    pg_catalog.to_regclass('public.advisor_quiet_state') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'f' AND con.confrelid = pg_catalog.to_regclass('public.advisor_quiet_state'))
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
