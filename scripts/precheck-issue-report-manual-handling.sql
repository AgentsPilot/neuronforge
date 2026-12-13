-- Issue reporting admin side pre-check for 20261162 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.1). Read-only, one SELECT
-- It returns 6 rows. Every row must say ok. Any FAIL row stops the apply
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- Row 4 is the data fact the new CHECK needs: no report is classified, resolved or actioned yet
-- No row depends on 20261161 (SA RC-2)
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_reports') AS oid
),
checks AS (
  SELECT 1 AS ord, 'public.issue_reports exists with its 20261137 status CHECK' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_status_check' AND con.contype = 'c') AS passed
  UNION ALL
  SELECT 2, 'public.issue_report_outbox exists',
    pg_catalog.to_regclass('public.issue_report_outbox') IS NOT NULL
  UNION ALL
  SELECT 3, 'neither new column exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = (SELECT rel.oid FROM rel) AND NOT att.attisdropped
        AND att.attname IN ('category', 'status_changed_at'))
  UNION ALL
  SELECT 4, 'no report is classified, resolved or actioned',
    (SELECT rel.oid FROM rel) IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.issue_reports AS report WHERE report.status IN ('classified', 'resolved', 'actioned'))
  UNION ALL
  SELECT 5, 'neither new CHECK exists yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel)
        AND con.conname IN ('issue_reports_category_check', 'issue_reports_category_required'))
  UNION ALL
  SELECT 6, 'authenticated holds SELECT only on issue_reports and anon holds nothing',
    (SELECT rel.oid FROM rel) IS NOT NULL
      AND pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'SELECT')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'INSERT')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'UPDATE')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'DELETE')
      AND NOT pg_catalog.has_table_privilege('anon', 'public.issue_reports', 'SELECT')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
