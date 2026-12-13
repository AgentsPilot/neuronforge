-- Rollback of supabase/migrations/20261162_issue_report_manual_handling.sql (Business OS issue reporting, admin side)
-- For the same sitting as the apply, when the checker fails, and only before any code that names category or status_changed_at
-- is in the folder (task A.3, SA-M1). After that, roll forward
-- All in one transaction
-- 1 Lock public.issue_reports in SHARE ROW EXCLUSIVE mode, so no person can set a category after the count
-- 2 Refuse when any row holds a category or a status change time, because dropping them would lose what a person set
-- 3 Drop the two CHECK constraints and the two columns, and clear the two column comments
-- 4 NOTIFY pgrst
-- A refusal changes nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.issue_reports IN SHARE ROW EXCLUSIVE MODE;

DO $rollback_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.issue_reports AS report
              WHERE report.category IS NOT NULL OR report.status_changed_at IS NOT NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report manual handling rollback refused: a report holds a category or a status change time. Nothing was changed';
  END IF;
END
$rollback_guard$;

ALTER TABLE public.issue_reports
  DROP CONSTRAINT issue_reports_category_required,
  DROP CONSTRAINT issue_reports_category_check,
  DROP COLUMN status_changed_at,
  DROP COLUMN category;

COMMENT ON COLUMN public.issue_reports.problem_id IS NULL;
COMMENT ON COLUMN public.issue_report_outbox.external_ref IS NULL;

NOTIFY pgrst, 'reload schema';

COMMIT;
