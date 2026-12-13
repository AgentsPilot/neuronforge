-- Rollback of supabase/migrations/20261160_issue_report_screenshots.sql (Business OS issue reporting, user side)
-- For the same sitting as the apply, when the checker fails. All in one transaction
-- 1 Lock public.issue_reports in SHARE ROW EXCLUSIVE mode, so no picture can be attached after the count
-- 2 Refuse when any row holds a picture or a deletion time, or any object sits in the bucket
-- 3 Drop the two CHECK constraints and the four columns
-- 4 NOTIFY pgrst
-- The empty private bucket is LEFT in place. It holds nothing and grants nothing. Delete it in the Supabase Storage
-- dashboard if it must go, because the storage schema refuses direct deletes from the SQL editor
-- Once a picture exists this rollback is unusable by design. The undo is then a code revert, with the rows left in place
-- A refusal changes nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;

DO $rollback_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.issue_reports AS report
              WHERE report.screenshot_path IS NOT NULL OR report.screenshot_deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots rollback refused: a report holds a picture or a deletion time. Nothing was changed';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects AS object WHERE object.bucket_id = 'issue-report-screenshots') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report screenshots rollback refused: the bucket holds an object. Nothing was changed';
  END IF;
END
$rollback_guard$;

ALTER TABLE public.issue_reports
  DROP CONSTRAINT issue_reports_screenshot_deleted_shape,
  DROP CONSTRAINT issue_reports_screenshot_meta_shape,
  DROP COLUMN screenshot_deleted_at,
  DROP COLUMN screenshot_uploaded_at,
  DROP COLUMN screenshot_drawn,
  DROP COLUMN screenshot_hidden;

NOTIFY pgrst, 'reload schema';

COMMIT;
