-- Pre-check for 20261158_crm_activity_client_message (ClickUp 1gaepaw148e)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 3 rows. Every row must say ok, or stop and apply nothing.
--
-- Row 1 proves the table the migration alters exists. Row 2 proves the column is not there yet, so a
-- surprise production shape (a column of that name with another type) refuses here instead of being
-- silently skipped by ADD COLUMN IF NOT EXISTS. Row 3 proves the columns the read path selects beside it
-- exist, so the card's select cannot be rejected for another reason after the apply.
--
-- Catalog evidence only, nothing here raises on the pre-apply state.
WITH
cols AS (
  SELECT a.attname
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = pg_catalog.to_regclass('public.crm_activities') AND a.attnum > 0 AND NOT a.attisdropped
),
checks AS (
  SELECT 1 AS ord, 'public.crm_activities exists' AS check_name,
    pg_catalog.to_regclass('public.crm_activities') IS NOT NULL AS passed
  UNION ALL
  SELECT 2, 'crm_activities.client_message does not exist yet',
    NOT EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'client_message')
  UNION ALL
  SELECT 3, 'crm_activities has source_thread_id, draft_body and source_draft_id (selected beside it)',
    (SELECT count(*) FROM cols WHERE cols.attname IN ('source_thread_id', 'draft_body', 'source_draft_id')) = 3
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
