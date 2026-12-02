-- Rollback of supabase/migrations/20261139_issue_report_outbox.sql (Business OS issue reporting slice 1.3a)
-- Run ONLY after supabase/SQL Scripts/20261140_operator_test_account_cleanup_issue_report_outbox_rollback.sql, which restores
-- the 20261138 cleanup function. That function does not name this table, so dropping it then breaks nothing
-- If the 1.3b build is deployed, revert it first: its submit route calls public.issue_report_submit
-- The full restore is the 1.3b revert if deployed, then the 20261140 rollback, then this file, then the 1.3a revert
-- Refuses while the live cleanup function still names the table, because the 20261140 rollback must run first
-- Refuses when the table holds any row, sent rows included. Before the first send a row is a report still waiting
-- for its support email. Nothing prunes sent rows, so after the first send this rollback is no longer available
-- It is for a pre-send emergency only. After the first send, roll forward instead: revert the 1.3c PR so nothing
-- drains, and the rows wait (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md, Rollback and retention)
-- The table is locked before the count, so no write can slip between the count and the DROP
-- Drops the three functions and the table with its indexes. No CASCADE, so an unexpected dependant fails loudly
-- Restores the 20261047 comment on public.rate_limit_counters byte for byte. Its semicolon is written as chr(59)
-- The whole file is one transaction. A refusal changes nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $rollback_guard$
DECLARE
  v_rows bigint;
BEGIN
  IF pg_catalog.to_regclass('public.issue_report_outbox') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox rollback refused: the table does not exist. Nothing was changed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
              WHERE p.oid = pg_catalog.to_regprocedure('public.operator_test_account_cleanup(text, text, text, text, uuid, text, uuid, jsonb)')
                AND position('issue_report_outbox' in p.prosrc) > 0) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox rollback refused: the live cleanup function still names the table. Run the 20261140 rollback first. Nothing was changed';
  END IF;
  LOCK TABLE public.issue_report_outbox IN ACCESS EXCLUSIVE MODE;
  v_rows := (SELECT count(*) FROM public.issue_report_outbox);
  IF v_rows > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox rollback refused: the table holds ' || v_rows || ' row(s). Nothing was changed';
  END IF;
END
$rollback_guard$;

DROP FUNCTION public.reap_stale_issue_report_outbox(integer, integer);

DROP FUNCTION public.claim_due_issue_report_outbox(uuid, integer, text[]);

DROP FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text);

DROP TABLE public.issue_report_outbox;

DO $restore_comment$
BEGIN
  EXECUTE pg_catalog.format('COMMENT ON TABLE public.rate_limit_counters IS %L',
    'Fixed-window request counters for the unauthenticated public endpoints. One row per (key, window). Written only by public.rate_limit_hit()'
    || pg_catalog.chr(59)
    || ' pruned by the queue cron. Holds no personal data: a key is a route name plus a hashed caller address.');
  IF pg_catalog.md5(coalesce(pg_catalog.obj_description(pg_catalog.to_regclass('public.rate_limit_counters'), 'pg_class'), '')) <> 'f78640736624d21c02f3739188e1d332' THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox rollback: the restored rate_limit_counters comment is not the 20261047 text. Nothing was changed';
  END IF;
END
$restore_comment$;

NOTIFY pgrst, 'reload schema';

COMMIT;
