-- Checker for 20261144_chaser_switches_abandoned_and_intake (Learning Loop Phase A, slice 2, OQ-15)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 6 rows. Rows 1 to 5 are gates and must say ok after the apply. Any FAIL: re-read that catalog
-- fact once, then stop and roll 20261144 back in the same sitting (supabase-ops section 4).
-- Row 6 is information only, never a gate.
--
-- Run it once BEFORE the paste too. Rows 1 to 5 must read FAIL then (the columns do not exist yet), which
-- proves this checker can fail (supabase-ops section 4, step 2b).
--
-- Row 6, right after the apply, should read ok: every existing business kept today's behaviour (both
-- switches on). A later run may read FAIL once owners use the switches; that is expected, not a fault.
--
-- Catalog evidence only. The table is found with to_regclass, and the one data read (row 6) runs through
-- query_to_xml only when both columns exist, so nothing here raises on the pre-apply state.
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.business_profiles') AS oid
),
cols AS (
  SELECT a.attname,
         pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name,
         a.attnotnull,
         pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS def,
         pg_catalog.col_description(a.attrelid, a.attnum) AS note
  FROM pg_catalog.pg_attribute AS a
  LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = (SELECT rel.oid FROM rel)
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname IN ('abandoned_recovery_enabled', 'intake_reminder_enabled')
),
checks AS (
  SELECT 1 AS ord, 'abandoned_recovery_enabled exists, boolean, NOT NULL' AS check_name,
    EXISTS (SELECT 1 FROM cols
      WHERE cols.attname = 'abandoned_recovery_enabled' AND cols.type_name = 'boolean' AND cols.attnotnull) AS passed
  UNION ALL
  SELECT 2, 'abandoned_recovery_enabled defaults to false (a business created from now on starts off)',
    EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'abandoned_recovery_enabled' AND cols.def = 'false')
  UNION ALL
  SELECT 3, 'intake_reminder_enabled exists, boolean, NOT NULL',
    EXISTS (SELECT 1 FROM cols
      WHERE cols.attname = 'intake_reminder_enabled' AND cols.type_name = 'boolean' AND cols.attnotnull)
  UNION ALL
  SELECT 4, 'intake_reminder_enabled defaults to false (a business created from now on starts off)',
    EXISTS (SELECT 1 FROM cols WHERE cols.attname = 'intake_reminder_enabled' AND cols.def = 'false')
  UNION ALL
  SELECT 5, 'both columns carry the 20261144 consent comment',
    (SELECT count(*) FROM cols WHERE cols.note LIKE '%20261144%') = 2
  UNION ALL
  SELECT 6, 'information only, never a gate. ok means no business has either switch off (expected right after the apply)',
    CASE WHEN (SELECT count(*) FROM cols) < 2 THEN false
      ELSE (pg_catalog.xpath('/row/n/text()', pg_catalog.query_to_xml(
        'SELECT count(*) AS n FROM public.business_profiles WHERE NOT abandoned_recovery_enabled OR NOT intake_reminder_enabled',
        false, true, '')))[1]::text = '0'
    END
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
