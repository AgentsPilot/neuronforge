-- 20261161 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.1a, SA RC-2). Read-only, one SELECT
-- Run after 20261160 and 20261161. It returns 6 rows. Every row must say ok, row 6 included. Any FAIL row: paste the output back and stop
-- Run it once BEFORE the 20261161 paste too. Rows 2, 3 and 4 must read FAIL then, which proves this checker can fail
-- Row 6 is an operator gate. ok proves the exact committed body. It reads CRLF line endings as LF, so a paste that stored them still passes
-- From this paste until the build pinning 3e042cb23ab2206b is live, every path that calls the shared function refuses on the stamp
-- (the admin Danger Zone check and delete, the admin delete and anonymise path and the self-service account deletion)
WITH
fn AS (
  SELECT pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the 8 argument cleanup function exists, EXECUTE for service_role only' AS check_name,
    (SELECT fn.oid FROM fn) IS NOT NULL
    AND pg_catalog.has_function_privilege('service_role', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', (SELECT fn.oid FROM fn), 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', (SELECT fn.oid FROM fn), 'EXECUTE') AS passed
  UNION ALL
  SELECT 2, 'its body holds the version stamp this build pins (3e042cb23ab2206b)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('3e042cb23ab2206b' in p.prosrc) > 0)
  UNION ALL
  SELECT 3, 'the 20261153 stamp 49ea0b3534cde1b2 is gone from it',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND position('49ea0b3534cde1b2' in p.prosrc) > 0)
  UNION ALL
  SELECT 4, 'its body lists the bucket issue-report-screenshots in the storage step',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn)
      AND position(pg_catalog.quote_literal('issue-report-screenshots') in p.prosrc) > 0)
  UNION ALL
  SELECT 5, 'the bucket issue-report-screenshots exists and is private (20261160 was applied first)',
    EXISTS (SELECT 1 FROM storage.buckets AS bucket WHERE bucket.id = 'issue-report-screenshots' AND bucket.public = false)
  UNION ALL
  SELECT 6, 'operator gate. md5 of the body is 476c8c6a7a2ee6a38aee118262b09b1f, the committed 20261161 body',
    EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = (SELECT fn.oid FROM fn) AND pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10))) = '476c8c6a7a2ee6a38aee118262b09b1f')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
