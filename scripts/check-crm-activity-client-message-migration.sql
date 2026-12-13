-- Checker for 20261158_crm_activity_client_message (ClickUp 1gaepaw148e)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 4 rows. Rows 1 to 3 are gates and must say ok after the apply. Any FAIL: re-read that
-- catalog fact once, then stop and roll 20261158 back in the same sitting (supabase-ops section 4).
-- Row 4 is information only, never a gate.
--
-- Run it once BEFORE the paste too. Rows 1 to 3 must read FAIL then (the column does not exist yet),
-- which proves this checker can fail (supabase-ops section 4, step 2b).
--
-- Catalog evidence only. The one data read (row 4) runs through query_to_xml only when the column
-- exists, so nothing here raises on the pre-apply state.
WITH
col AS (
  SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name, a.attnotnull, a.atthasdef,
    pg_catalog.col_description(a.attrelid, a.attnum) AS comment
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = pg_catalog.to_regclass('public.crm_activities')
    AND a.attname = 'client_message' AND a.attnum > 0 AND NOT a.attisdropped
),
checks AS (
  SELECT 1 AS ord, 'crm_activities.client_message exists and is text' AS check_name,
    EXISTS (SELECT 1 FROM col WHERE col.type_name = 'text') AS passed
  UNION ALL
  SELECT 2, 'it is nullable and has no default (nothing backfilled, old rows read NULL)',
    EXISTS (SELECT 1 FROM col WHERE NOT col.attnotnull AND NOT col.atthasdef)
  UNION ALL
  SELECT 3, 'it carries the reviewed column comment',
    EXISTS (SELECT 1 FROM col WHERE col.comment LIKE 'The client''s own message this activity is about%')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
UNION ALL
SELECT 4, 'info: rows already carrying a client_message (0 right after the apply)',
  CASE WHEN EXISTS (SELECT 1 FROM col)
    THEN (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml(
      'SELECT count(*) AS n FROM public.crm_activities WHERE client_message IS NOT NULL', false, true, '')))[1]::text
    ELSE 'column absent'
  END
ORDER BY 1;
