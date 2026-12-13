-- 20261160 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.1, SA RC-7). Read-only, one SELECT
-- Run after 20261160. It returns 7 rows. Every row must say ok. Any FAIL row: stop, paste the output back to TL and
-- roll 20261160 back in the same sitting
-- Run it once BEFORE the paste too. Rows 1, 2, 3, 4 and 5 must read FAIL then, which proves this checker can fail
-- (supabase-ops 2b). Rows 6 and 7 read ok before and after. They are facts the migration must keep
-- Row 7 (SA code review 7, added after the apply, nothing re-applied) catches a blanket storage.objects policy with no
-- bucket filter, which would open this bucket too even though it never names it
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_reports') AS oid
),
checks AS (
  SELECT 1 AS ord, 'the four nullable columns exist with their types' AS check_name,
    (SELECT count(*) FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = (SELECT rel.oid FROM rel) AND NOT att.attisdropped AND NOT att.attnotnull
        AND ((att.attname IN ('screenshot_hidden', 'screenshot_drawn') AND att.atttypid = 'boolean'::regtype)
          OR (att.attname IN ('screenshot_uploaded_at', 'screenshot_deleted_at') AND att.atttypid = 'timestamptz'::regtype))) = 4 AS passed
  UNION ALL
  SELECT 2, 'CHECK issue_reports_screenshot_meta_shape exists',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_screenshot_meta_shape' AND con.contype = 'c')
  UNION ALL
  SELECT 3, 'CHECK issue_reports_screenshot_deleted_shape exists',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_screenshot_deleted_shape' AND con.contype = 'c')
  UNION ALL
  SELECT 4, 'the bucket is private (public = false)',
    EXISTS (SELECT 1 FROM storage.buckets AS bucket WHERE bucket.id = 'issue-report-screenshots' AND bucket.public = false)
  UNION ALL
  SELECT 5, 'the bucket allows 1 MB per object and image/jpeg only',
    EXISTS (SELECT 1 FROM storage.buckets AS bucket
      WHERE bucket.id = 'issue-report-screenshots' AND bucket.file_size_limit = 1048576
        AND bucket.allowed_mime_types = ARRAY['image/jpeg']::text[])
  UNION ALL
  SELECT 6, 'zero storage policies name the bucket (service role only, SA RC-9)',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies AS pol
      WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
        AND (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) LIKE '%issue-report-screenshots%')
  UNION ALL
  SELECT 7, 'every storage.objects policy for anon, authenticated or public filters on bucket_id (none is blanket)',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies AS pol
      WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
        AND pol.roles && ARRAY['anon', 'authenticated', 'public']::name[]
        AND (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) NOT LIKE '%bucket_id%')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
