-- 20261139_issue_report_outbox. Business OS issue reporting slice 1.3a, the outbox storage
-- Requirement docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md slice 1.3, OQ-S5, CR-5, CR-6, CR-19, SR-2, SR-4, SR-5
-- Workplan docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md sections 4 to 6 with SA Workplan Review 1.3 and Barak decisions 2026-11-29
-- Creates the table public.issue_report_outbox, one row per email owed for a report. Its first kind is the support email
-- The row holds ids, a kind, a status and fixed codes only. The message, the page and every address stay in their own tables
-- Each row carries its idempotency key, issue-report: plus its own id, enforced by a CHECK, so a reaped row is retried only with its key
-- RLS is on with no policy. anon, authenticated and PUBLIC hold nothing. service_role holds SELECT, INSERT, UPDATE and DELETE
-- Two foreign keys, both ON DELETE CASCADE and named: report_id to public.issue_reports and user_id to auth.users
-- Creates three functions, each SECURITY INVOKER with a fixed search_path, EXECUTE for service_role only (Barak 2026-11-29, SA 1.3 Q1)
-- public.issue_report_submit stores a report and its support email row in one transaction (store first, CR-6)
-- public.claim_due_issue_report_outbox claims due rows of the given kinds with FOR UPDATE SKIP LOCKED
-- public.reap_stale_issue_report_outbox returns rows whose lease ran out, or dead-letters them at the maximum attempts
-- Also rewrites the comment on public.rate_limit_counters, whose keys now also carry a per-account pseudonym
-- Apply BEFORE 20261140_operator_test_account_cleanup_issue_report_outbox, in the same sitting. From this apply until the
-- 20261140 build is live, every test account check and delete refuses on G-10 and G-18, because the live 20261138 function has
-- not reviewed the two new links. That fails closed
-- Pre-check scripts/precheck-issue-report-outbox.sql. Checker scripts/check-issue-report-outbox-migration.sql
-- Rollback supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql, run only after the 20261140 rollback
-- The whole file is one transaction. A failed pre-guard or post-condition applies nothing

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre_guard$
BEGIN
  IF pg_catalog.has_schema_privilege('anon', 'public', 'CREATE') OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: anon or authenticated may create objects in schema public. Nothing was applied';
  END IF;
  IF pg_catalog.to_regclass('public.issue_report_outbox') IS NOT NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: table public.issue_report_outbox already exists. Nothing was applied';
  END IF;
  IF pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.claim_due_issue_report_outbox(uuid, integer, text[])') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.reap_stale_issue_report_outbox(integer, integer)') IS NOT NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: a function of this migration already exists. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
                  WHERE att.attrelid = pg_catalog.to_regclass('public.issue_reports') AND att.attname = 'id'
                    AND NOT att.attisdropped AND att.atttypid = 'uuid'::regtype)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS con
                     WHERE con.conrelid = pg_catalog.to_regclass('public.issue_reports')
                       AND con.conname = 'issue_reports_reference_key' AND con.contype = 'u') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: public.issue_reports or its reference key is missing. Apply 20261137 first. Nothing was applied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS att
                  WHERE att.attrelid = pg_catalog.to_regclass('auth.users') AND att.attname = 'id'
                    AND NOT att.attisdropped AND att.atttypid = 'uuid'::regtype) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: auth.users.id is missing or not uuid. Nothing was applied';
  END IF;
  IF pg_catalog.to_regprocedure('gen_random_uuid()') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: gen_random_uuid() does not resolve. Nothing was applied';
  END IF;
  IF pg_catalog.to_regclass('public.rate_limit_counters') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: public.rate_limit_counters is missing. Nothing was applied';
  END IF;
  IF pg_catalog.md5(coalesce(pg_catalog.obj_description(pg_catalog.to_regclass('public.rate_limit_counters'), 'pg_class'), '')) <> 'f78640736624d21c02f3739188e1d332' THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox migration refused: the rate_limit_counters comment is not the 20261047 text, so it was changed by hand. Nothing was applied';
  END IF;
END
$pre_guard$;

CREATE TABLE public.issue_report_outbox (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id        uuid        NOT NULL,
  user_id          uuid        NOT NULL,
  kind             text        NOT NULL,
  status           text        NOT NULL DEFAULT 'pending',
  idempotency_key  text        NOT NULL,
  attempts         integer     NOT NULL DEFAULT 0,
  claimed_by       uuid        NULL,
  claimed_at       timestamptz NULL,
  next_attempt_at  timestamptz NULL,
  error_message    text        NULL,
  skip_reason      text        NULL,
  external_ref     text        NULL,
  sent_at          timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT issue_report_outbox_report_id_fkey
    FOREIGN KEY (report_id) REFERENCES public.issue_reports (id) ON DELETE CASCADE,
  CONSTRAINT issue_report_outbox_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE,
  CONSTRAINT issue_report_outbox_idempotency_key_key
    UNIQUE (idempotency_key),
  CONSTRAINT issue_report_outbox_report_kind_key
    UNIQUE (report_id, kind),
  CONSTRAINT issue_report_outbox_kind_check
    CHECK (kind IN ('support_email')),
  CONSTRAINT issue_report_outbox_status_check
    CHECK (status IN ('pending', 'processing', 'sent', 'skipped', 'failed')),
  CONSTRAINT issue_report_outbox_idempotency_key_shape
    CHECK (idempotency_key = ('issue-report:' || id::text)),
  CONSTRAINT issue_report_outbox_attempts_check
    CHECK (attempts >= 0),
  CONSTRAINT issue_report_outbox_error_message_shape
    CHECK (error_message IS NULL OR error_message ~ '^[a-z0-9 _:.-]{1,120}$'),
  CONSTRAINT issue_report_outbox_skip_reason_check
    CHECK (skip_reason IS NULL OR skip_reason IN ('cancelled_by_admin', 'report_missing', 'account_missing')),
  CONSTRAINT issue_report_outbox_external_ref_length
    CHECK (external_ref IS NULL OR char_length(external_ref) <= 200),
  CONSTRAINT issue_report_outbox_sent_shape
    CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT issue_report_outbox_skipped_shape
    CHECK (status <> 'skipped' OR skip_reason IS NOT NULL)
);

CREATE INDEX issue_report_outbox_due
  ON public.issue_report_outbox (created_at) WHERE status = 'pending';

CREATE INDEX issue_report_outbox_user
  ON public.issue_report_outbox (user_id);

ALTER TABLE public.issue_report_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.issue_report_outbox FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.issue_report_outbox TO service_role;

CREATE FUNCTION public.issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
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

CREATE FUNCTION public.claim_due_issue_report_outbox(p_runner uuid, p_batch integer, p_kinds text[])
RETURNS SETOF public.issue_report_outbox
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $claim$
BEGIN
  IF p_runner IS NULL OR p_batch IS NULL OR p_batch < 1 OR p_batch > 50
     OR p_kinds IS NULL OR array_ndims(p_kinds) IS DISTINCT FROM 1 OR cardinality(p_kinds) < 1
     OR array_position(p_kinds, NULL) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'issue report outbox claim: invalid arguments';
  END IF;

  RETURN QUERY
  UPDATE public.issue_report_outbox AS outbox
     SET status     = 'processing',
         claimed_by = p_runner,
         claimed_at = now(),
         attempts   = outbox.attempts + 1
   WHERE outbox.id IN (
     SELECT due.id
       FROM public.issue_report_outbox AS due
      WHERE due.status = 'pending'
        AND (due.next_attempt_at IS NULL OR due.next_attempt_at <= now())
        AND due.kind = ANY (p_kinds)
      ORDER BY due.created_at
      LIMIT p_batch
      FOR UPDATE SKIP LOCKED
   )
  RETURNING outbox.*;
END;
$claim$;

REVOKE ALL ON FUNCTION public.claim_due_issue_report_outbox(uuid, integer, text[]) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.claim_due_issue_report_outbox(uuid, integer, text[]) TO service_role;

CREATE FUNCTION public.reap_stale_issue_report_outbox(p_lease_seconds integer, p_max_attempts integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $reap$
DECLARE
  v_dead      integer;
  v_returned  integer;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds < 90
     OR p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 10 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'issue report outbox reaper: invalid arguments';
  END IF;

  UPDATE public.issue_report_outbox AS outbox
     SET status          = 'failed',
         error_message   = 'dead-letter: max attempts',
         claimed_by      = NULL,
         claimed_at      = NULL,
         next_attempt_at = NULL
   WHERE outbox.status = 'processing'
     AND outbox.claimed_at < now() - make_interval(secs => p_lease_seconds)
     AND outbox.attempts >= p_max_attempts;
  GET DIAGNOSTICS v_dead = ROW_COUNT;

  UPDATE public.issue_report_outbox AS outbox
     SET status          = 'pending',
         error_message   = 'reaped: lease expired',
         claimed_by      = NULL,
         claimed_at      = NULL,
         next_attempt_at = now() + make_interval(secs => least(900, 30 * power(2, least(outbox.attempts, 10))))
   WHERE outbox.status = 'processing'
     AND outbox.claimed_at < now() - make_interval(secs => p_lease_seconds)
     AND outbox.attempts < p_max_attempts;
  GET DIAGNOSTICS v_returned = ROW_COUNT;

  RETURN v_dead + v_returned;
END;
$reap$;

REVOKE ALL ON FUNCTION public.reap_stale_issue_report_outbox(integer, integer) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.reap_stale_issue_report_outbox(integer, integer) TO service_role;

COMMENT ON TABLE public.rate_limit_counters IS
  'Fixed-window request counters for rate-limited endpoints. One row per (key, window). Written only by public.rate_limit_hit() and pruned by the queue cron. A key is a route name plus either a hashed caller address or a per-account pseudonym.';

DO $post_condition$
DECLARE
  v_table     regclass;
  v_function  regprocedure;
  v_role      text;
  v_privilege text;
  v_count     bigint;
BEGIN
  v_table := pg_catalog.to_regclass('public.issue_report_outbox');
  IF v_table IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 1: the table is missing so nothing was applied';
  END IF;
  IF NOT (SELECT cls.relrowsecurity FROM pg_catalog.pg_class AS cls WHERE cls.oid = v_table) THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 1: row level security is off so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_policy AS pol WHERE pol.polrelid = v_table);
  IF v_count <> 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 1: the table has a policy so nothing was applied';
  END IF;

  FOREACH v_role IN ARRAY ARRAY['public', 'anon', 'authenticated']
  LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
    LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, v_privilege) THEN
        RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 2: ' || v_role || ' holds table ' || v_privilege || ' so nothing was applied';
      END IF;
    END LOOP;
    FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
    LOOP
      IF pg_catalog.has_any_column_privilege(v_role, v_table, v_privilege) THEN
        RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 2: ' || v_role || ' holds column ' || v_privilege || ' so nothing was applied';
      END IF;
    END LOOP;
  END LOOP;

  FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']
  LOOP
    IF NOT pg_catalog.has_table_privilege('service_role', v_table, v_privilege) THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 3: service_role lacks ' || v_privilege || ' so nothing was applied';
    END IF;
  END LOOP;
  FOREACH v_privilege IN ARRAY ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER']
  LOOP
    IF pg_catalog.has_table_privilege('service_role', v_table, v_privilege) THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 3: service_role holds ' || v_privilege || ' so nothing was applied';
    END IF;
  END LOOP;

  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.conrelid = v_table AND con.contype = 'f');
  IF v_count <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 4: the table does not have exactly two foreign keys so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con
               JOIN pg_catalog.pg_attribute AS att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
               WHERE con.conrelid = v_table AND con.contype = 'f' AND con.confdeltype = 'c'
                 AND pg_catalog.array_length(con.conkey, 1) = 1
                 AND ((con.conname = 'issue_report_outbox_report_id_fkey' AND att.attname = 'report_id'
                       AND con.confrelid = pg_catalog.to_regclass('public.issue_reports'))
                   OR (con.conname = 'issue_report_outbox_user_id_fkey' AND att.attname = 'user_id'
                       AND con.confrelid = pg_catalog.to_regclass('auth.users'))));
  IF v_count <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 4: the foreign keys are not report_id to issue_reports and user_id to auth.users, named and on delete cascade, so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.confrelid = v_table AND con.contype = 'f');
  IF v_count <> 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 4: a foreign key points at the table so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.conrelid = v_table AND con.contype = 'u');
  IF v_count <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 5: the table does not have exactly two unique keys so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con
               WHERE con.conrelid = v_table AND con.contype = 'u'
                 AND con.conname IN ('issue_report_outbox_idempotency_key_key', 'issue_report_outbox_report_kind_key'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 5: a named unique key is missing so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con WHERE con.conrelid = v_table AND con.contype = 'c');
  IF v_count <> 9 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 6: the table does not have exactly nine CHECK constraints so nothing was applied';
  END IF;
  v_count := (SELECT count(*) FROM pg_catalog.pg_constraint AS con
               WHERE con.conrelid = v_table AND con.contype = 'c'
                 AND con.conname IN ('issue_report_outbox_kind_check', 'issue_report_outbox_status_check',
                                     'issue_report_outbox_idempotency_key_shape', 'issue_report_outbox_attempts_check',
                                     'issue_report_outbox_error_message_shape', 'issue_report_outbox_skip_reason_check',
                                     'issue_report_outbox_external_ref_length', 'issue_report_outbox_sent_shape',
                                     'issue_report_outbox_skipped_shape'));
  IF v_count <> 9 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 6: a named CHECK constraint is missing so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_indexes AS idx
               WHERE idx.schemaname = 'public' AND idx.tablename = 'issue_report_outbox'
                 AND ((idx.indexname = 'issue_report_outbox_due' AND idx.indexdef LIKE '%(created_at) WHERE (status = %pending%')
                   OR (idx.indexname = 'issue_report_outbox_user' AND idx.indexdef LIKE '%(user_id)')));
  IF v_count <> 2 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 7: an index is missing or has another shape so nothing was applied';
  END IF;

  v_count := (SELECT count(*) FROM pg_catalog.pg_trigger AS trg WHERE trg.tgrelid = v_table AND NOT trg.tgisinternal);
  IF v_count <> 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 8: the table has a trigger so nothing was applied';
  END IF;

  FOREACH v_function IN ARRAY ARRAY[
    pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text)'),
    pg_catalog.to_regprocedure('public.claim_due_issue_report_outbox(uuid, integer, text[])'),
    pg_catalog.to_regprocedure('public.reap_stale_issue_report_outbox(integer, integer)')]
  LOOP
    IF v_function IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 9: a function is missing so nothing was applied';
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
      RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 9: ' || v_function::text || ' is not invoker, not volatile, has another owner or search_path, or is open to PUBLIC so nothing was applied';
    END IF;
    IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 9: EXECUTE on ' || v_function::text || ' is not service_role only so nothing was applied';
    END IF;
  END LOOP;

  IF NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'INSERT')
     OR NOT pg_catalog.has_table_privilege('service_role', pg_catalog.to_regclass('public.issue_reports'), 'SELECT') THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 9: service_role lacks INSERT or SELECT on public.issue_reports, which the invoker submit function needs, so nothing was applied';
  END IF;

  IF pg_catalog.md5(coalesce(pg_catalog.obj_description(pg_catalog.to_regclass('public.rate_limit_counters'), 'pg_class'), '')) <> '1a42ae65ff4de70e9bd0dea553665363' THEN
    RAISE EXCEPTION USING MESSAGE = 'Issue report outbox post-condition 10: the rate_limit_counters comment is not the new text so nothing was applied';
  END IF;
END
$post_condition$;

NOTIFY pgrst, 'reload schema';

COMMIT;
