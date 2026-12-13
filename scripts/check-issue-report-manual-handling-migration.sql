-- 20261162 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.1). Read-only, one SELECT
-- Run after 20261162. It returns 8 rows. Every row must say ok. Any FAIL row: stop, paste the output back to TL and
-- roll 20261162 back in the same sitting
-- Run it once BEFORE the paste too. Rows 1 to 6 must read FAIL then, which proves this checker can fail
-- (supabase-ops 2b). Rows 7 and 8 read ok before and after. They are facts the migration must keep
-- No row depends on 20261161 (SA RC-2)
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.issue_reports') AS oid
),
checks AS (
  SELECT 1 AS ord, 'column category exists, text, nullable' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = (SELECT rel.oid FROM rel) AND NOT att.attisdropped AND NOT att.attnotnull
        AND att.attname = 'category' AND att.atttypid = 'text'::regtype) AS passed
  UNION ALL
  SELECT 2, 'column status_changed_at exists, timestamptz, nullable',
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
      WHERE att.attrelid = (SELECT rel.oid FROM rel) AND NOT att.attisdropped AND NOT att.attnotnull
        AND att.attname = 'status_changed_at' AND att.atttypid = 'timestamptz'::regtype)
  UNION ALL
  SELECT 3, 'CHECK issue_reports_category_check allows only bug, support and feature',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_category_check' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%bug%'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%support%'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%feature%')
  UNION ALL
  SELECT 4, 'CHECK issue_reports_category_required names classified and resolved',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.conname = 'issue_reports_category_required' AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%classified%'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%resolved%'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%category IS NOT NULL%')
  UNION ALL
  SELECT 5, 'issue_reports.problem_id carries the unused comment',
    pg_catalog.col_description((SELECT rel.oid FROM rel),
      (SELECT att.attnum FROM pg_catalog.pg_attribute AS att
        WHERE att.attrelid = (SELECT rel.oid FROM rel) AND att.attname = 'problem_id' AND NOT att.attisdropped))
      IS NOT DISTINCT FROM 'unused since 2026-12-11, see requirement section 16'
  UNION ALL
  SELECT 6, 'issue_report_outbox.external_ref carries the unused comment',
    pg_catalog.col_description(pg_catalog.to_regclass('public.issue_report_outbox'),
      (SELECT att.attnum FROM pg_catalog.pg_attribute AS att
        WHERE att.attrelid = pg_catalog.to_regclass('public.issue_report_outbox') AND att.attname = 'external_ref' AND NOT att.attisdropped))
      IS NOT DISTINCT FROM 'unused since 2026-12-11, see requirement section 16'
  UNION ALL
  SELECT 7, 'authenticated holds SELECT only on issue_reports and anon holds nothing',
    (SELECT rel.oid FROM rel) IS NOT NULL
      AND pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'SELECT')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'INSERT')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'UPDATE')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.issue_reports', 'DELETE')
      AND NOT pg_catalog.has_table_privilege('anon', 'public.issue_reports', 'SELECT')
  UNION ALL
  SELECT 8, 'the 20261137 closed reason rule still holds',
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
      WHERE con.conrelid = (SELECT rel.oid FROM rel) AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%closed_reason IS NOT NULL%'
        AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%closed%')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
