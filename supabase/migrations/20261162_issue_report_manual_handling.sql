-- 20261162_issue_report_manual_handling. Business OS issue reporting, admin side, manual status and category (3.1)
-- Requirement docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md slice 3.1, section 5.2, RC-R7 c, RC-R8 a, RC-R10, CR-5, CR-19
-- Workplan docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.1, with SA RC-2 and RC-4
-- Adds two nullable columns to public.issue_reports
--   category, the category a person on duty set (bug, support or feature, the values of ISSUE_REPORT_CATEGORY_HINTS)
--   status_changed_at, when a person last changed the status or the category. NULL means no person has changed it
-- CHECK issue_reports_category_check. category is NULL or one of the three values
-- CHECK issue_reports_category_required. a classified or resolved report has a category
-- COMMENT ON COLUMN for issue_reports.problem_id and issue_report_outbox.external_ref, both unused since the AI triage was removed
-- No admin identity column. The owner can read every column of their own rows, so who changed it is read from the audit trail
-- No grant, policy, index, function or trigger change. The issue_reports grants of 20261137 are unchanged
-- Order. Numbered after 20261161 but applied BEFORE it (SA RC-2). It does not depend on 20261161, and 20261161 does not
-- depend on it. 20261161 replaces the test account cleanup function, which deletes issue_reports rows whole
-- Timing. Apply once SA has approved this text and the DO Environment changes section, before the code that names these
-- columns reaches the folder, because localhost runs on the live database. The deployed code never names these columns
-- Pre-check scripts/precheck-issue-report-manual-handling.sql. Checker scripts/check-issue-report-manual-handling-migration.sql
-- Rollback supabase/SQL Scripts/20261162_issue_report_manual_handling_rollback.sql, usable only while no row holds a category
-- or a status change time. After the code merges, roll forward instead
-- The whole file is one transaction. A failed pre-guard or post-condition applies nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;

DO $pre_guard$
BEGIN
  IF pg_catalog.to_regclass('public.issue_report_outbox') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling migration refused: public.issue_report_outbox is missing. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
              WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND NOT att.attisdropped
                AND att.attname IN ('category', 'status_changed_at')) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling migration refused: a new column already exists. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
              WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports')
                AND con.conname IN ('issue_reports_category_check', 'issue_reports_category_required')) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling migration refused: a new CHECK already exists. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports')
                    AND con.conname = 'issue_reports_status_check' AND con.contype = 'c') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling migration refused: the 20261137 status CHECK is missing. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM public.issue_reports AS report
              WHERE report.status IN ('classified', 'resolved', 'actioned')) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling migration refused: a report is already classified, resolved or actioned, so the new CHECK would fail. Nothing was applied';
  END IF;
END
$pre_guard$;

ALTER TABLE public.issue_reports
  ADD COLUMN category          text        NULL,
  ADD COLUMN status_changed_at timestamptz NULL,
  ADD CONSTRAINT issue_reports_category_check
    CHECK (category IS NULL OR category IN ('bug', 'support', 'feature')),
  ADD CONSTRAINT issue_reports_category_required
    CHECK (status NOT IN ('classified', 'resolved') OR category IS NOT NULL);

COMMENT ON COLUMN public.issue_reports.problem_id IS 'unused since 2026-12-11, see requirement section 16';
COMMENT ON COLUMN public.issue_report_outbox.external_ref IS 'unused since 2026-12-11, see requirement section 16';

DO $post_condition$
DECLARE
  v_table regclass;
BEGIN
  v_table := pg_catalog.to_regclass('public.issue_reports');

  IF (SELECT count(*) FROM pg_catalog.pg_attribute AS att
       WHERE att.attrelid = v_table AND NOT att.attisdropped AND NOT att.attnotnull
         AND ((att.attname = 'category' AND att.atttypid = 'text'::regtype)
           OR (att.attname = 'status_changed_at' AND att.atttypid = 'timestamptz'::regtype))) <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling post-condition 1: the two nullable columns are not both there so nothing was applied';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_constraint AS con
       WHERE con.conrelid = v_table AND con.contype = 'c'
         AND con.conname IN ('issue_reports_category_check', 'issue_reports_category_required')) <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling post-condition 2: the two CHECK constraints are not both there so nothing was applied';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', v_table, 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', v_table, 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', v_table, 'DELETE')
     OR pg_catalog.has_table_privilege('anon', v_table, 'SELECT')
     OR NOT pg_catalog.has_table_privilege('authenticated', v_table, 'SELECT') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling post-condition 3: the client grants are not SELECT for authenticated only so nothing was applied';
  END IF;
  IF pg_catalog.col_description(v_table, (SELECT att.attnum FROM pg_catalog.pg_attribute AS att
                                           WHERE att.attrelid = v_table AND att.attname = 'problem_id' AND NOT att.attisdropped))
       IS DISTINCT FROM 'unused since 2026-12-11, see requirement section 16' THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling post-condition 4: the problem_id comment is missing so nothing was applied';
  END IF;
END
$post_condition$;

NOTIFY pgrst, 'reload schema';

COMMIT;
