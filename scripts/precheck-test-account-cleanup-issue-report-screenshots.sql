-- 20261161 pre-check (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.1a, SA RC-2). Read-only, one SELECT
-- It returns 3 rows. Every row must say ok. Any FAIL row stops the apply
-- Row 1 proves 20261153 is live, the function this file replaces and its rollback restores
-- Row 3 proves 20261160 created the bucket first
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the live cleanup function holds the 20261153 stamp 49ea0b3534cde1b2' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('49ea0b3534cde1b2' in p.prosrc) > 0) AS passed
  UNION ALL
  SELECT 2, 'the 20261161 stamp 3e042cb23ab2206b is not live yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('3e042cb23ab2206b' in p.prosrc) > 0)
  UNION ALL
  SELECT 3, 'the bucket issue-report-screenshots exists (20261160 applied)',
    EXISTS (SELECT 1 FROM storage.buckets AS bucket WHERE bucket.id = 'issue-report-screenshots')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
