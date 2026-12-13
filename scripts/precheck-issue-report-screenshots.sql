-- Issue reporting user side pre-check for 20261160 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.1, SA RC-7). Read-only, one SELECT
-- It returns 5 rows. Every row must say ok. Any FAIL row stops the apply
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- Row 2 is SA RC-7: no report may hold a screenshot_path yet, or the new CHECK would fail in the middle of the apply
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_reports') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.issue_reports exists with its 20261137 screenshot_path CHECK' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_screenshot_path_shape' AND con.contype = 'c') AS passed
  UNION ALL
  SELECT 2, 'no report holds a screenshot_path',
    (SELECT rel.oid FROM rel) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.issue_reports AS report WHERE report.screenshot_path IS NOT NULL)
  UNION ALL
  SELECT 3, 'none of the four new columns exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = (SELECT rel.oid FROM rel) AND NOT att.attisdropped
        AND att.attname IN ('screenshot_hidden', 'screenshot_drawn', 'screenshot_uploaded_at', 'screenshot_deleted_at'))
  UNION ALL
  SELECT 4, 'the bucket issue-report-screenshots does not exist yet',
    NOT EXISTS (SELECT 1 FROM storage.buckets AS bucket WHERE bucket.id = 'issue-report-screenshots')
  UNION ALL
  SELECT 5, 'no storage policy names the bucket',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies AS pol
      WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
        AND (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) LIKE '%issue-report-screenshots%')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
