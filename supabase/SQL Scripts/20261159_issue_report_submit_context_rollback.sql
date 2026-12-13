-- Rollback of supabase/migrations/20261159_issue_report_submit_context.sql (Business OS issue reporting, user side)
-- For the same sitting as the apply, when the checker fails. VALID ONLY BEFORE THE CODE MERGES (SA RC-6 d): after the
-- merge the code sends p_context, which the seven parameter function would refuse, so every report with context would
-- fail. After the merge, roll forward instead
-- All in one transaction
-- 1 Refuse unless the live function is the 20261159 one (md5 ac183b309d704468f428962ae84e1a81, carriage returns removed)
-- 2 Drop the eight parameter function and restore the 20261141 body, same seven parameters, attributes and grants
-- 3 Check the restored body by md5 (b20239402f17982e4965ed3d44db68bf) and the grants
-- 4 NOTIFY pgrst
-- Context already stored in issue_reports.context stays where it is. No data is changed
-- A refusal changes nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $rollback_guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)')
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'ac183b309d704468f428962ae84e1a81') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context rollback refused: issue_report_submit is missing or its body is not the 20261159 one. Nothing was changed';
  END IF;
END
$rollback_guard$;

DROP FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb);

CREATE FUNCTION public.issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
                                           p_page text, p_area text, p_environment text)
RETURNS SETOF public.issue_reports
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $submit$
DECLARE
  v_report_id           uuid;
  v_outbox_id           uuid;
  v_acknowledgement_id  uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'issue report submit: invalid arguments';
  END IF;

  v_report_id := gen_random_uuid();
  v_outbox_id := gen_random_uuid();
  v_acknowledgement_id := gen_random_uuid();

  INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment)
  VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment);

  INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key)
  VALUES (v_outbox_id, v_report_id, p_user_id, 'support_email', 'issue-report:' || v_outbox_id::text);

  INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key)
  VALUES (v_acknowledgement_id, v_report_id, p_user_id, 'acknowledgement', 'issue-report:' || v_acknowledgement_id::text);

  RETURN QUERY SELECT report.* FROM public.issue_reports AS report WHERE report.id = v_report_id;
END;
$submit$;

REVOKE ALL ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text) TO service_role;

DO $rollback_check$
DECLARE
  v_function regprocedure;
BEGIN
  v_function := pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)');
  IF v_function IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = v_function
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context rollback check: the restored body is not the 20261141 one so nothing was changed';
  END IF;
  IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context rollback check: EXECUTE is not service_role only so nothing was changed';
  END IF;
END
$rollback_check$;

NOTIFY pgrst, 'reload schema';

COMMIT;
