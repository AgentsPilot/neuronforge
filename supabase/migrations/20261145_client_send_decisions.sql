-- 20261145_client_send_decisions. Business OS Learning Loop Phase A, slice 5a (M-1)
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md J-R2, J-R3, J-R8, A3-R1, A3-R8, SA ruling R-1, R-3
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5 (M-1), section 10, SA rulings W-Q5, SR-6, SR-11, SR-12
--
-- One row per decision the pre-send gate takes, from every automatic sender and every owner press:
-- pass, hold, refuse or owner. The pass row IS the claim: it is written before the send, so it is also
-- the cross-queue dedupe record (J-R3) and the record of what the gate saw (A3-R8). A held item is the
-- same row with decision hold (slice 7 builds its lifecycle; nothing writes a hold before slice 8).
--
-- A send that fails after its claim sets send_failed_at, so the claim never blocks a retry (W-Q5 as the
-- SA ruled). Only a definite provider rejection sets it; an unknown outcome keeps the claim.
--
-- claim_client_send is the only writer of a decision. It takes a transaction advisory lock on
-- (user, job, entity), so an owner press and an automatic claim for the same thing are serialised:
--   owner          always recorded (J-R8). The caller supersedes queued rows only AFTER its send succeeds (SR-6)
--   refuse         always recorded (ownership refusals, resolver_unreadable)
--   pass or hold   recorded as asked, unless a pass or owner row with send_failed_at NULL exists inside
--                  p_min_interval (NULL interval means once per entity), or a live hold exists at all.
--                  Then a refuse row with duplicate_within:<job> is recorded instead and claimed is false.
--
-- RLS: the owner may SELECT their own rows. No insert, update or delete policy, and no write grant to
-- anon or authenticated: every write goes through the service role (the 20261004 write lockdown shape).
-- The function is SECURITY DEFINER with a fixed search_path and is revoked from PUBLIC, anon and
-- authenticated. p_user_id always comes from the row being processed, never from a payload.
--
-- Business-owned: client_send_decisions_business_fk to business_profiles(user_id) ON DELETE CASCADE, the
-- crm_client_standing pairing (the name is also added to the 20260916 array for a fresh install).
--
-- Timing (supabase-ops section 4, case 1). Additive: the deployed code never names this table or
-- function, so it keeps working after the apply. Apply BEFORE the slice 5a PR merges, after SA code
-- review and the user's diff approval. The slice 5a code calls the function; without it every automatic
-- money and quote send is deferred (fails closed, nothing is sent twice), so this apply must come first.
-- Then apply the generated 20261146 right after the 5a deploy is Ready, in the same sitting (W-Q14).
--
-- Order guard: public.business_profiles and auth.users exist (the post-condition below names both).
-- Pre-check  scripts/precheck-client-send-decisions.sql, every row ok
-- Checker    scripts/check-client-send-decisions-migration.sql, rows 1 to 19 ok after the apply
-- Rollback   supabase/SQL Scripts/20261145_client_send_decisions_rollback.sql
--
-- IDEMPOTENT: every statement is guarded or repeatable.

BEGIN;

CREATE TABLE IF NOT EXISTS public.client_send_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  contact_id uuid NULL,
  sender text NOT NULL,
  decision text NOT NULL,
  reasons text[] NOT NULL DEFAULT '{}',
  inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
  origin jsonb NOT NULL,
  message jsonb NULL,
  hold_status text NULL,
  held_at timestamptz NULL,
  expires_at timestamptz NULL,
  resolved_at timestamptz NULL,
  briefed_at timestamptz NULL,
  send_failed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_send_decisions_decision_check
    CHECK (decision IN ('pass', 'hold', 'refuse', 'owner')),
  CONSTRAINT client_send_decisions_hold_status_check
    CHECK (hold_status IS NULL OR hold_status IN ('held', 'released', 'released_edited', 'rejected', 'expired', 'superseded')),
  CONSTRAINT client_send_decisions_hold_shape_check
    CHECK ((decision = 'hold') = (held_at IS NOT NULL AND expires_at IS NOT NULL)),
  CONSTRAINT client_send_decisions_hold_status_only_on_holds_check
    CHECK (hold_status IS NULL OR decision = 'hold'),
  CONSTRAINT client_send_decisions_send_failed_only_on_sends_check
    CHECK (send_failed_at IS NULL OR decision IN ('pass', 'owner')),
  CONSTRAINT client_send_decisions_keys_not_blank_check
    CHECK (length(job_id) > 0 AND length(entity_type) > 0 AND length(entity_id) > 0 AND length(sender) > 0)
);

COMMENT ON TABLE public.client_send_decisions IS
  'One row per pre-send gate decision (pass, hold, refuse, owner) from every automatic client sender and every owner press. The pass row is the claim: written before the send, it is the cross-queue dedupe record (J-R3). Written only through claim_client_send and the service role. Learning Loop Phase A, 20261145.';

COMMENT ON COLUMN public.client_send_decisions.send_failed_at IS
  'Set only when the provider definitely rejected the send after this row claimed it, so the claim does not block a retry. An unknown outcome leaves it NULL (a missed message is better than a double one). SA ruling W-Q5.';

-- The claim lookup: the newest live pass or owner row for one job and entity.
CREATE INDEX IF NOT EXISTS idx_client_send_decisions_claim
  ON public.client_send_decisions (user_id, job_id, entity_id, created_at DESC)
  WHERE decision IN ('pass', 'owner');

-- The expiry claim (slice 7).
CREATE INDEX IF NOT EXISTS idx_client_send_decisions_expiry
  ON public.client_send_decisions (expires_at)
  WHERE hold_status = 'held';

-- Needs-you reads the owner's holds (slice 7).
CREATE INDEX IF NOT EXISTS idx_client_send_decisions_holds
  ON public.client_send_decisions (user_id, hold_status)
  WHERE hold_status IS NOT NULL;

DO $business_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname = 'client_send_decisions_business_fk'
      AND conrelid = 'public.client_send_decisions'::regclass
  ) THEN
    ALTER TABLE public.client_send_decisions
      ADD CONSTRAINT client_send_decisions_business_fk
      FOREIGN KEY (user_id) REFERENCES public.business_profiles(user_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
END
$business_fk$;

ALTER TABLE public.client_send_decisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their own send decisions" ON public.client_send_decisions;
CREATE POLICY "Owners read their own send decisions"
  ON public.client_send_decisions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Writes only through the service role. anon gets nothing at all.
REVOKE ALL ON public.client_send_decisions FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.client_send_decisions FROM authenticated;
GRANT ALL ON public.client_send_decisions TO service_role;

CREATE OR REPLACE FUNCTION public.claim_client_send(
  p_user_id uuid,
  p_job_id text,
  p_entity_type text,
  p_entity_id text,
  p_contact_id uuid,
  p_sender text,
  p_decision text,
  p_reasons text[],
  p_inputs jsonb,
  p_origin jsonb,
  p_message jsonb,
  p_min_interval interval,
  p_hold_days integer
)
RETURNS TABLE (
  result_id uuid,
  result_decision text,
  claimed boolean,
  conflict_id uuid,
  conflict_sender text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $claim$
DECLARE
  v_decision text := p_decision;
  v_reasons text[] := coalesce(p_reasons, '{}'::text[]);
  v_conflict_id uuid := NULL;
  v_conflict_sender text := NULL;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'claim_client_send: p_user_id is required';
  END IF;
  IF coalesce(p_job_id, '') = '' OR coalesce(p_entity_id, '') = '' OR coalesce(p_sender, '') = '' THEN
    RAISE EXCEPTION 'claim_client_send: job, entity and sender are required';
  END IF;
  IF p_decision NOT IN ('pass', 'hold', 'refuse', 'owner') THEN
    RAISE EXCEPTION 'claim_client_send: unknown decision %', p_decision;
  END IF;

  -- One lock per (user, job, entity) for the rest of this transaction: an owner press and an
  -- automatic claim for the same thing cannot interleave.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || '|' || p_job_id || '|' || p_entity_id, 0)
  );

  IF p_decision IN ('pass', 'hold') THEN
    v_conflict_id := (
      SELECT d.id
      FROM public.client_send_decisions AS d
      WHERE d.user_id = p_user_id
        AND d.job_id = p_job_id
        AND d.entity_id = p_entity_id
        AND (
          (d.decision IN ('pass', 'owner')
            AND d.send_failed_at IS NULL
            AND (p_min_interval IS NULL OR d.created_at > now() - p_min_interval))
          OR d.hold_status = 'held'
        )
      ORDER BY d.created_at DESC
      LIMIT 1
    );

    IF v_conflict_id IS NOT NULL THEN
      v_conflict_sender := (SELECT d.sender FROM public.client_send_decisions AS d WHERE d.id = v_conflict_id);
      v_decision := 'refuse';
      v_reasons := ARRAY['duplicate_within:' || p_job_id];
    END IF;
  END IF;

  RETURN QUERY
  WITH written AS (
    INSERT INTO public.client_send_decisions (
      user_id, job_id, entity_type, entity_id, contact_id, sender, decision, reasons,
      inputs, origin, message, hold_status, held_at, expires_at
    )
    VALUES (
      p_user_id,
      p_job_id,
      p_entity_type,
      p_entity_id,
      p_contact_id,
      p_sender,
      v_decision,
      v_reasons,
      coalesce(p_inputs, '{}'::jsonb)
        || CASE WHEN v_conflict_id IS NULL THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('conflict_id', v_conflict_id, 'conflict_sender', v_conflict_sender) END,
      coalesce(p_origin, '{}'::jsonb),
      p_message,
      CASE WHEN v_decision = 'hold' THEN 'held' END,
      CASE WHEN v_decision = 'hold' THEN now() END,
      CASE WHEN v_decision = 'hold' THEN now() + pg_catalog.make_interval(days => greatest(coalesce(p_hold_days, 1), 1)) END
    )
    RETURNING id AS written_id, decision AS written_decision
  )
  SELECT written.written_id, written.written_decision, (v_conflict_id IS NULL), v_conflict_id, v_conflict_sender
  FROM written;
END;
$claim$;

COMMENT ON FUNCTION public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer) IS
  'The one writer of a pre-send gate decision. Locks (user, job, entity), records owner and refuse rows as asked, and turns a pass or hold that would repeat a live claim (or meet a live hold) in a refuse row with duplicate_within:<job>. Service role only. Learning Loop Phase A, 20261145.';

REVOKE ALL ON FUNCTION public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)
  TO service_role;

-- Post-condition: the table, RLS, the one read policy and a locked-down definer function. A wrong shape aborts the apply.
DO $post$
DECLARE
  fn regprocedure := pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)');
BEGIN
  IF pg_catalog.to_regclass('public.client_send_decisions') IS NULL THEN
    RAISE EXCEPTION '20261145: public.client_send_decisions is missing';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = 'public.client_send_decisions'::regclass) THEN
    RAISE EXCEPTION '20261145: RLS is not enabled on public.client_send_decisions';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_policies AS p
      WHERE p.schemaname = 'public' AND p.tablename = 'client_send_decisions') <> 1 THEN
    RAISE EXCEPTION '20261145: public.client_send_decisions must carry exactly one policy';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.client_send_decisions', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.client_send_decisions', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.client_send_decisions', 'DELETE')
     OR pg_catalog.has_table_privilege('anon', 'public.client_send_decisions', 'SELECT') THEN
    RAISE EXCEPTION '20261145: a client role can still write public.client_send_decisions';
  END IF;
  IF fn IS NULL THEN
    RAISE EXCEPTION '20261145: public.claim_client_send is missing';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc AS p WHERE p.oid = fn) THEN
    RAISE EXCEPTION '20261145: public.claim_client_send does not run with its owner''s rights (prosecdef)';
  END IF;
  IF pg_catalog.has_function_privilege('anon', fn, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION '20261145: a client role can still execute public.claim_client_send';
  END IF;
END
$post$;

COMMIT;
