-- Rollback of supabase/migrations/20261141_issue_report_acknowledgement.sql (Business OS issue reporting slice 1.4a)
-- For the same sitting as the apply, when the checker fails. Order per SA RC-4, all in one transaction
-- 1 Lock public.issue_report_outbox in SHARE ROW EXCLUSIVE mode, so a live submit cannot add an acknowledgement row after the count
-- 2 Refuse when any acknowledgement row, or any row with one of the three new skip reasons, exists
-- 3 Restore the 20261139 body of public.issue_report_submit, same signature, attributes and grants
-- 4 Narrow both CHECK constraints back to the 20261139 sets
-- 5 Check the restored body by md5 of prosrc with carriage returns removed (SA RC-2) and both CHECK definitions
-- 6 NOTIFY pgrst
-- Once any acknowledgement row exists this rollback is unusable by design, even for a cancelled row. The undo is then
-- a code revert of 1.4b, with the rows left in place. No known undo for data
-- Refuses too when the live submit body is not the 20261141 one, so it never overwrites a body it did not expect
-- A refusal changes nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $rollback_guard$
DECLARE
  v_rows bigint;
BEGIN
  IF pg_catalog.to_regclass('public.issue_report_outbox') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback refused: the table does not exist. Nothing was changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)')
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback refused: issue_report_submit is missing or its body is not the 20261141 one. Nothing was changed';
  END IF;
  LOCK TABLE public.issue_report_outbox IN SHARE ROW EXCLUSIVE MODE;
  v_rows := (SELECT count(*) FROM public.issue_report_outbox AS outbox
              WHERE outbox.kind = 'acknowledgement'
                 OR outbox.skip_reason IN ('no_account_email', 'account_closed', 'recipient_not_allowlisted'));
  IF v_rows > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback refused: ' || v_rows || ' acknowledgement or new skip reason row(s) exist. Nothing was changed';
  END IF;
END
$rollback_guard$;

CREATE OR REPLACE FUNCTION public.issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
                                                      p_page text, p_area text, p_environment text)
RETURNS SETOF public.issue_reports
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $submit$
DECLARE
  v_report_id  uuid;
  v_outbox_id  uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'issue report submit: invalid arguments';
  END IF;

  v_report_id := gen_random_uuid();
  v_outbox_id := gen_random_uuid();

  INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment)
  VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment);

  INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key)
  VALUES (v_outbox_id, v_report_id, p_user_id, 'support_email', 'issue-report:' || v_outbox_id::text);

  RETURN QUERY SELECT report.* FROM public.issue_reports AS report WHERE report.id = v_report_id;
END;
$submit$;

REVOKE ALL ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text) TO service_role;

ALTER TABLE public.issue_report_outbox
  DROP CONSTRAINT issue_report_outbox_kind_check,
  ADD CONSTRAINT issue_report_outbox_kind_check
    CHECK (kind IN ('support_email')),
  DROP CONSTRAINT issue_report_outbox_skip_reason_check,
  ADD CONSTRAINT issue_report_outbox_skip_reason_check
    CHECK (skip_reason IS NULL OR skip_reason IN ('cancelled_by_admin', 'report_missing', 'account_missing'));

DO $restore_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)')
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = '51534580aed2b6c9771ed25613e5f9d4') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback: the restored issue_report_submit body is not the 20261139 one. Nothing was changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_report_outbox')
                    AND con.conname = 'issue_report_outbox_kind_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK ((kind = ''support_email''::text))')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_report_outbox')
                    AND con.conname = 'issue_report_outbox_skip_reason_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[''cancelled_by_admin''::text, ''report_missing''::text, ''account_missing''::text]))))') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback: a restored CHECK is not the 20261139 one. Nothing was changed';
  END IF;
  IF pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)'), 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)'), 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)'), 'EXECUTE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement rollback: EXECUTE on issue_report_submit is not service_role only. Nothing was changed';
  END IF;
END
$restore_check$;

NOTIFY pgrst, 'reload schema';

COMMIT;
