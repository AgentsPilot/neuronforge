-- 20261141_issue_report_acknowledgement. Business OS issue reporting slice 1.4a, the acknowledgement row
-- Requirement docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md slice 1.4, OQ-S5, OQ-S10, CR-5, CR-6, SR-4, SR-5
-- Workplan docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md section 5 with SA Review 1.4 RC-1 to RC-4
-- Widens two CHECK constraints of public.issue_report_outbox, names unchanged. The kind CHECK gains acknowledgement
-- The skip_reason CHECK gains no_account_email, account_closed and recipient_not_allowlisted
-- Replaces public.issue_report_submit in place, same signature, so the route, the repository and the grants do not change
-- It now stores the report, its support email row and its acknowledgement row in one transaction (store first, CR-6)
-- Each outbox row carries its own key, issue-report: plus its own id. The (report_id, kind) unique key allows one of each
-- The function stays SECURITY INVOKER with the fixed search_path, and EXECUTE for service_role only (SR-4)
-- No table, column, foreign key, index, policy, trigger or bucket is added. 20261140, purge and export are unchanged
-- Timing (SA RC-1). The development database and the Staging role database are ONE database. Apply once, there,
-- BEFORE the 1.4a PR merges, after SA code review, the diff approval and SA review of the DO environment section
-- The deployed 1.3 code keeps working: its drain claims support_email rows only, so acknowledgement rows wait unsent
-- until the 1.4b build is live. Hold Staging test reports from this apply until then, or they get a late acknowledgement
-- Any other database a deployment of this code drains follows the same rule. It needs 20261139 and 20261140 first
-- Function bodies are compared by md5 of prosrc with every carriage return removed (SA RC-2), because a paste may
-- store the body with CRLF line ends. The 20261139 body is 51534580aed2b6c9771ed25613e5f9d4, the new body b20239402f17982e4965ed3d44db68bf
-- Pre-check scripts/precheck-issue-report-acknowledgement.sql. Checker scripts/check-issue-report-acknowledgement-migration.sql
-- Rollback supabase/SQL Scripts/20261141_issue_report_acknowledgement_rollback.sql, usable only while no acknowledgement row exists
-- The whole file is one transaction. A failed pre-guard or post-condition applies nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre_guard$
BEGIN
  IF pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement migration refused: anon or authenticated may create objects in schema public. Nothing was applied';
  END IF;
  IF pg_catalog.to_regclass('public.issue_report_outbox') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement migration refused: public.issue_report_outbox is missing. Apply 20261139 and 20261140 first. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_report_outbox')
                    AND con.conname = 'issue_report_outbox_kind_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK ((kind = ''support_email''::text))') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement migration refused: the kind CHECK is not the 20261139 one. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = pg_catalog.to_regclass('public.issue_report_outbox')
                    AND con.conname = 'issue_report_outbox_skip_reason_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[''cancelled_by_admin''::text, ''report_missing''::text, ''account_missing''::text]))))') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement migration refused: the skip_reason CHECK is not the 20261139 one. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)')
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = '51534580aed2b6c9771ed25613e5f9d4') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement migration refused: issue_report_submit is missing or its body is not the 20261139 one. Nothing was applied';
  END IF;
END
$pre_guard$;

ALTER TABLE public.issue_report_outbox
  DROP CONSTRAINT issue_report_outbox_kind_check,
  ADD CONSTRAINT issue_report_outbox_kind_check
    CHECK (kind IN ('support_email', 'acknowledgement')),
  DROP CONSTRAINT issue_report_outbox_skip_reason_check,
  ADD CONSTRAINT issue_report_outbox_skip_reason_check
    CHECK (skip_reason IS NULL OR skip_reason IN ('cancelled_by_admin', 'report_missing', 'account_missing', 'no_account_email', 'account_closed', 'recipient_not_allowlisted'));

CREATE OR REPLACE FUNCTION public.issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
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

DO $post_condition$
DECLARE
  v_table     regclass;
  v_function  regprocedure;
  v_role      text;
  v_privilege text;
  v_count     bigint;
BEGIN
  v_table := pg_catalog.to_regclass('public.issue_report_outbox');
  v_function := pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)');

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = v_table AND con.conname = 'issue_report_outbox_kind_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK ((kind = ANY (ARRAY[''support_email''::text, ''acknowledgement''::text])))') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 1: the kind CHECK is not the new one so nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                  WHERE con.conrelid = v_table AND con.conname = 'issue_report_outbox_skip_reason_check' AND con.contype = 'c'
                    AND pg_catalog.pg_get_constraintdef(con.oid) = 'CHECK (((skip_reason IS NULL) OR (skip_reason = ANY (ARRAY[''cancelled_by_admin''::text, ''report_missing''::text, ''account_missing''::text, ''no_account_email''::text, ''account_closed''::text, ''recipient_not_allowlisted''::text]))))') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 1: the skip_reason CHECK is not the new one so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con
               WHERE con.conrelid = v_table AND con.contype = 'c'
                 AND con.conname IN ('issue_report_outbox_kind_check', 'issue_report_outbox_status_check',
                                     'issue_report_outbox_idempotency_key_shape', 'issue_report_outbox_attempts_check',
                                     'issue_report_outbox_error_message_shape', 'issue_report_outbox_skip_reason_check',
                                     'issue_report_outbox_external_ref_length', 'issue_report_outbox_sent_shape',
                                     'issue_report_outbox_skipped_shape'));
  IF v_count <> 9 OR (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.conrelid = v_table AND con.contype = 'c') <> 9 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 2: the table does not have exactly the nine named CHECK constraints so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con
               WHERE con.conrelid = v_table AND con.contype = 'u'
                 AND con.conname IN ('issue_report_outbox_idempotency_key_key', 'issue_report_outbox_report_kind_key'));
  IF v_count <> 2 OR (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.conrelid = v_table AND con.contype = 'u') <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 2: the table does not have exactly its two named unique keys so nothing was applied';
  END IF;

  IF NOT (SELECT cls.relrowsecurity FROM pg_catalog.pg_class AS cls WHERE cls.oid = v_table)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy AS pol WHERE pol.polrelid = v_table) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 3: row level security is off or the table has a policy so nothing was applied';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'anon', 'authenticated']
  LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
    LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, v_privilege) THEN
        RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 3: ' || v_role || ' holds table ' || v_privilege || ' so nothing was applied';
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']
  LOOP
    IF NOT pg_catalog.has_table_privilege('service_role', v_table, v_privilege) THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 3: service_role lacks ' || v_privilege || ' so nothing was applied';
    END IF;
  END LOOP;
  FOREACH v_privilege IN ARRAY ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER']
  LOOP
    IF pg_catalog.has_table_privilege('service_role', v_table, v_privilege) THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 3: service_role holds ' || v_privilege || ' so nothing was applied';
    END IF;
  END LOOP;

  IF v_function IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 4: issue_report_submit is missing so nothing was applied';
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
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 4: issue_report_submit is not invoker, not volatile, has another owner or search_path, or is open to PUBLIC so nothing was applied';
  END IF;
  IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 4: EXECUTE on issue_report_submit is not service_role only so nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS fn
                  WHERE fn.oid = v_function
                    AND pg_catalog.md5(pg_catalog.replace(fn.prosrc, pg_catalog.chr(13), '')) = 'b20239402f17982e4965ed3d44db68bf') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 5: the issue_report_submit body is not the new one so nothing was applied';
  END IF;

  IF NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT')
     OR NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report acknowledgement post-condition 6: service_role lacks INSERT or SELECT on public.issue_reports, which the invoker submit function needs, so nothing was applied';
  END IF;
END
$post_condition$;

NOTIFY pgrst, 'reload schema';

COMMIT;
