-- 20261146 pre-check (docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5, slice 5a, ENV-5). Read-only, one SELECT
-- It returns 4 rows. Every row must say ok. Any FAIL row stops the apply. Run by the main session or DO through a read-only transaction
-- It proves the live cleanup function is the 20261140 one and not the 20261146 one, that 20261145 was applied first, and that
-- nothing points at client_send_decisions yet (slice 6 adds the first link, reviewed by 20261148). If row 1 says FAIL, stop and
-- escalate to TL. Never chain 20261146 onto another predecessor
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the live 8 argument cleanup function holds the 20261140 stamp 71c74095ae26b328 and not the 20261146 stamp fa50185c72f31d79' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('71c74095ae26b328' in p.prosrc) > 0)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('fa50185c72f31d79' in p.prosrc) > 0) AS passed
  UNION ALL
  SELECT 2, 'public.client_send_decisions exists (20261145 was applied first)',
    pg_catalog.to_regclass('public.client_send_decisions') IS NOT NULL
  UNION ALL
  SELECT 3, 'its business_fk to business_profiles exists, the link this file reviews for G-18',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conname = 'client_send_decisions_business_fk'
        AND con.conrelid = pg_catalog.to_regclass('public.client_send_decisions')
        AND con.confrelid = pg_catalog.to_regclass('public.business_profiles'))
  UNION ALL
  SELECT 4, 'no foreign key points at public.client_send_decisions yet',
    pg_catalog.to_regclass('public.client_send_decisions') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.contype = 'f' AND con.confrelid = pg_catalog.to_regclass('public.client_send_decisions'))
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
