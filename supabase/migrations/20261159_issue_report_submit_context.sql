-- 20261159_issue_report_submit_context. Business OS issue reporting, user side, the M2 context stored first
-- Requirement docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md slices 2.1 to 2.3, CR-5, CR-6, SR-4
-- Workplan docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task B.4, D-6, with SA RC-6 (a) to (e)
-- Replaces public.issue_report_submit with a version that takes p_context jsonb DEFAULT NULL as its eighth parameter
-- and stores it in issue_reports.context in the same transaction as the report and its two outbox rows (store first)
-- The seven parameter version of 20261141 is DROPPED in the same transaction. Keeping both would make the call the
-- deployed code makes (named arguments, no p_context) ambiguous. With only the new one, that call resolves to it
-- through the DEFAULT, so the deployed code keeps working unchanged (SA RC-6 c, proved by the checker)
-- Lockdown written out (SA RC-6 a): REVOKE EXECUTE from PUBLIC, anon, authenticated and service_role, then GRANT to
-- service_role only, because Supabase default privileges grant EXECUTE on a new public function to anon and authenticated
-- SECURITY INVOKER, VOLATILE, fixed search_path, as before. No table, column, CHECK, index, policy or bucket changes
-- The context is shaped, redacted and size-checked by the route. The 20261137 CHECK issue_reports_context_shape
-- (object, at most 32768 bytes) stays the backstop
-- Timing. Apply once, BEFORE the PR that sends p_context merges, after SA code review and SA review of the DO
-- Environment changes section (SA RC-6 e). Development and the Staging role database are one database
-- The new code sends p_context only when a context is present, so a submit without context works before and after
-- Function bodies are compared by md5 of prosrc with every carriage return removed (1.4 SA RC-2)
-- The 20261141 body is b20239402f17982e4965ed3d44db68bf, the new body ac183b309d704468f428962ae84e1a81
-- Pre-check scripts/precheck-issue-report-submit-context.sql. Checker scripts/check-issue-report-submit-context-migration.sql
-- Rollback supabase/SQL Scripts/20261159_issue_report_submit_context_rollback.sql, valid ONLY before the code merges
-- (after the merge the code sends p_context and the old function would refuse it, so after merge roll forward, SA RC-6 d)
-- The whole file is one transaction. A failed pre-guard or post-condition applies nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre_guard$
BEGIN
  IF pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context migration refused: anon or authenticated may create objects in schema public. Nothing was applied';
  END IF;
  IF pg_catalog.to_regclass('public.issue_reports') IS NULL OR pg_catalog.to_regclass('public.issue_report_outbox') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context migration refused: issue_reports or issue_report_outbox is missing. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)')
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context migration refused: issue_report_submit is missing or its body is not the 20261141 one. Nothing was applied';
  END IF;
  IF pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context migration refused: the eight parameter issue_report_submit already exists. Nothing was applied';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_proc AS fn
       WHERE fn.pronamespace = 'public'::regnamespace AND fn.proname = 'issue_report_submit') <> 1 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context migration refused: issue_report_submit has an unexpected overload. Nothing was applied';
  END IF;
END
$pre_guard$;

DROP FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text);

CREATE FUNCTION public.issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
                                           p_page text, p_area text, p_environment text, p_context jsonb DEFAULT NULL)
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

  INSERT INTO public.issue_reports (id, user_id, reference, message, category_hint, page, area, environment, context)
  VALUES (v_report_id, p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment, p_context);

  INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key)
  VALUES (v_outbox_id, v_report_id, p_user_id, 'support_email', 'issue-report:' || v_outbox_id::text);

  INSERT INTO public.issue_report_outbox (id, report_id, user_id, kind, idempotency_key)
  VALUES (v_acknowledgement_id, v_report_id, p_user_id, 'acknowledgement', 'issue-report:' || v_acknowledgement_id::text);

  RETURN QUERY SELECT report.* FROM public.issue_reports AS report WHERE report.id = v_report_id;
END;
$submit$;

REVOKE ALL ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb) TO service_role;

DO $post_condition$
DECLARE
  v_table     regclass;
  v_function  regprocedure;
  v_count     bigint;
BEGIN
  v_table := pg_catalog.to_regclass('public.issue_reports');
  v_function := pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)');

  IF v_function IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 1: the eight parameter issue_report_submit is missing so nothing was applied';
  END IF;
  IF pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') IS NOT NULL
     OR (SELECT count(*) FROM pg_catalog.pg_proc AS fn
          WHERE fn.pronamespace = 'public'::regnamespace AND fn.proname = 'issue_report_submit') <> 1 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 1: the old signature or another overload remains so nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = v_function AND fn.pronargdefaults = 1) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 1: p_context has no DEFAULT so the deployed call would not resolve, so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_proc AS fn
               WHERE fn.oid = v_function
                 AND NOT fn.prosecdef
                 AND fn.provolatile = 'v'
                 AND fn.proowner = (SELECT cls.relowner FROM pg_catalog.pg_class AS cls WHERE cls.oid = v_table)
                 AND fn.proacl IS NOT NULL
                 AND fn.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
                 AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(fn.proacl) AS acl WHERE acl.grantee = 0));
  IF v_count <> 1 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 2: issue_report_submit is not invoker, not volatile, has another owner or search_path, or is open to PUBLIC so nothing was applied';
  END IF;
  IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 2: EXECUTE on issue_report_submit is not service_role only so nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = v_function
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'ac183b309d704468f428962ae84e1a81') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report submit context post-condition 3: the issue_report_submit body is not the new one so nothing was applied';
  END IF;
END
$post_condition$;

NOTIFY pgrst, 'reload schema';

COMMIT;
