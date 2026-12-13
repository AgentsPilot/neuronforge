-- 20261160_issue_report_screenshots. Business OS issue reporting, user side, the screenshot server half (2.4b-1)
-- Requirement docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md slice 2.4b, SG-11, OQ-S15, OQ-S19 b, RC-R8 e, CR-5, CR-19
-- Workplan docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.1, with SA RC-7 and RC-9
-- Adds four nullable columns to public.issue_reports
--   screenshot_hidden and screenshot_drawn, the two yes or no claims the user made about the picture (OQ-S19 b)
--   screenshot_uploaded_at, when the picture was stored
--   screenshot_deleted_at, when an admin deleted it, so a NULL path tells never attached from deleted (RC-R8 e)
-- CHECK issue_reports_screenshot_meta_shape. hidden, drawn and uploaded_at are NULL exactly when screenshot_path is NULL
-- CHECK issue_reports_screenshot_deleted_shape. a deletion time is only allowed while there is no path
-- No admin identity column. The owner can read every column of their own rows, so who deleted it is read from the audit trail
-- Creates the private bucket issue-report-screenshots. public false, 1 MB per object, image/jpeg only, and NO storage policy
-- for anon or authenticated. Only server repositories reach it with the service role (SA RC-9)
-- No table, index, function or grant change beyond this. The issue_reports grants of 20261137 are unchanged
-- Deletion and export land with the bucket (CR-19). Purge descriptor level never, export exclude (files are not exported)
-- Account deletion reaches the bucket through the regenerated cleanup function of 20261161 (SA RC-2)
-- Timing. Apply once, BEFORE the PR that writes these columns merges, after SA code review and SA review of the DO
-- Environment changes section. The deployed code never names these columns, so it keeps working
-- Pre-check scripts/precheck-issue-report-screenshots.sql. Checker scripts/check-issue-report-screenshots-migration.sql
-- Rollback supabase/SQL Scripts/20261160_issue_report_screenshots_rollback.sql, usable only while no row holds a picture
-- The whole file is one transaction. A failed pre-guard or post-condition applies nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre_guard$
BEGIN
  IF pg_catalog.to_regclass('public.issue_reports') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots migration refused: public.issue_reports is missing. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
              WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND NOT att.attisdropped
                AND att.attname IN ('screenshot_hidden', 'screenshot_drawn', 'screenshot_uploaded_at', 'screenshot_deleted_at')) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots migration refused: a screenshot column already exists. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports')
                    AND con.conname = 'issue_reports_screenshot_path_shape' AND con.contype = 'c') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots migration refused: the 20261137 screenshot_path CHECK is missing. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM public.issue_reports AS report WHERE report.screenshot_path IS NOT NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots migration refused: a report already holds a screenshot_path, so the new CHECK would fail. Nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets AS bucket WHERE bucket.id = 'issue-report-screenshots') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots migration refused: the bucket issue-report-screenshots already exists. Nothing was applied';
  END IF;
END
$pre_guard$;

ALTER TABLE public.issue_reports
  ADD COLUMN screenshot_hidden      boolean     NULL,
  ADD COLUMN screenshot_drawn       boolean     NULL,
  ADD COLUMN screenshot_uploaded_at timestamptz NULL,
  ADD COLUMN screenshot_deleted_at  timestamptz NULL,
  ADD CONSTRAINT issue_reports_screenshot_meta_shape
    CHECK ((screenshot_path IS NULL) = (screenshot_hidden IS NULL)
       AND (screenshot_path IS NULL) = (screenshot_drawn IS NULL)
       AND (screenshot_path IS NULL) = (screenshot_uploaded_at IS NULL)),
  ADD CONSTRAINT issue_reports_screenshot_deleted_shape
    CHECK (screenshot_deleted_at IS NULL OR screenshot_path IS NULL);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('issue-report-screenshots', 'issue-report-screenshots', false, 1048576, ARRAY['image/jpeg']::text[]);

DO $post_condition$
DECLARE
  v_table regclass;
BEGIN
  v_table := pg_catalog.to_regclass('public.issue_reports');

  IF (SELECT count(*) FROM pg_catalog.pg_attribute AS att
       WHERE att.attrelid = v_table AND NOT att.attisdropped AND NOT att.attnotnull
         AND ((att.attname IN ('screenshot_hidden', 'screenshot_drawn') AND att.atttypid = 'boolean'::regtype)
           OR (att.attname IN ('screenshot_uploaded_at', 'screenshot_deleted_at') AND att.atttypid = 'timestamptz'::regtype))) <> 4 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots post-condition 1: the four nullable columns are not all there so nothing was applied';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_constraint AS con
       WHERE con.conrelid = v_table AND con.contype = 'c'
         AND con.conname IN ('issue_reports_screenshot_meta_shape', 'issue_reports_screenshot_deleted_shape')) <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots post-condition 2: the two CHECK constraints are not both there so nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets AS bucket
                  WHERE bucket.id = 'issue-report-screenshots' AND bucket.public = false
                    AND bucket.file_size_limit = 1048576 AND bucket.allowed_mime_types = ARRAY['image/jpeg']::text[]) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots post-condition 3: the bucket is missing, public, or has another size or type so nothing was applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies AS pol
              WHERE pol.schemaname = 'storage' AND pol.tablename = 'objects'
                AND (coalesce(pol.qual, '') || coalesce(pol.with_check, '')) LIKE '%issue-report-screenshots%') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots post-condition 4: a storage policy names the bucket, which must be service role only, so nothing was applied';
  END IF;
END
$post_condition$;

NOTIFY pgrst, 'reload schema';

COMMIT;
