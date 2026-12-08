-- 20261150_claim_declined_holds. Business OS Learning Loop Phase A, slice 8 (SA carry C7-1)
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md J-R3, A2-R6, A3-R1, D-4
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 13 (slice 8), SA code review
-- of slice 7, carried item C7-1
--
-- From slice 8 the gate HOLDS unusual money chasers for the owner's OK. A hold the owner answered
-- Don't send (hold_status rejected), or that ran out its three days (hold_status expired), did not claim
-- the entity: claim_client_send (20261145) only counted pass and owner rows and LIVE holds. So the next
-- automatic run for the same invoice or quote met no claim, ran the checks again and held it again: an
-- owner who said no was asked again the next day. Nothing was sent, but it nags and inflates the
-- dismissed and ignored counts.
--
-- This replaces the function body with ONE change (SA leaning in C7-1: one dedupe, in the claim). A
-- pass or hold now also conflicts with a hold that was rejected or expired INSIDE the job's interval,
-- counted from when it was answered (resolved_at; created_at if that is missing). NULL interval means
-- once per entity, as for every other claim. The conflict is the same duplicate_within:<job> refusal,
-- recorded as a refuse row with conflict_id pointing at the declined hold. Nothing else changes: the
-- signature, the return shape, the advisory lock, the owner rule (an owner press is always recorded, a
-- declined hold never stops the owner), the send_failed_at rule and the live-hold rule are as in
-- 20261145. Released, released_edited and superseded holds are not counted: each of those ends in an
-- owner row (the release sends as the owner) or in the thing no longer being open.
--
-- The function runs with its owner's rights (prosecdef), keeps its fixed search_path, and the revoke
-- from PUBLIC, anon and authenticated is repeated after the replace. p_user_id still comes from the row
-- being processed, never from a payload (tenant-isolation-guard).
--
-- Timing (supabase-ops section 4, case 1). The deployed code keeps working: same signature and return
-- shape, and the new rule refuses only sends that would repeat a declined hold. Before slice 8 nothing
-- is held, so there is no rejected or expired hold for it to match and it changes nothing in
-- production until slice 8 runs. Apply BEFORE the slice 8 PR merges, after SA code review and the
-- user's diff approval. Without it, slice 8 still sends nothing it should not; an owner who said
-- Don't send is simply asked again after the job's interval.
-- No new table or FK, so the operator test-account cleanup function is not regenerated.
--
-- The 20261145 checker stays valid after this apply (it tests positions in the body that are kept).
--
-- Order guard: 20261145 (the function and client_send_decisions with resolved_at and the hold
-- lifecycle CHECK) is applied. The pre-check pins the 20261145 body by md5, so a surprise production
-- body refuses before anything is replaced; the post-condition below refuses a missing table or an
-- unlocked function and nothing is applied.
-- Pre-check  scripts/precheck-claim-declined-holds.sql, every row ok
-- Checker    scripts/check-claim-declined-holds-migration.sql, rows 1 to 8 ok after the apply
-- Rollback   supabase/SQL Scripts/20261150_claim_declined_holds_rollback.sql (restores the 20261145 body)
--
-- IDEMPOTENT: CREATE OR REPLACE, then the revoke and grant, which repeat safely.

BEGIN;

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
          -- C7-1: the owner said no (rejected), or silence said no (expired). Inside the job's interval,
          -- counted from that answer, the next automatic send for the same entity is not held again.
          OR (d.decision = 'hold'
            AND d.hold_status IN ('rejected', 'expired')
            AND (p_min_interval IS NULL OR coalesce(d.resolved_at, d.created_at) > now() - p_min_interval))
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
  'The one writer of a pre-send gate decision. Locks (user, job, entity), records owner and refuse rows as asked, and turns a pass or hold that would repeat a live claim, meet a live hold, or repeat a hold the owner declined or let expire inside the interval (C7-1) in a refuse row with duplicate_within:<job>. Service role only. Learning Loop Phase A, 20261145, 20261150.';

REVOKE ALL ON FUNCTION public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)
  TO service_role;

-- Post-condition: the store exists, the function is locked down and carries the new rule. A wrong shape aborts the apply.
DO $post$
DECLARE
  fn regprocedure := pg_catalog.to_regprocedure('public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer)');
BEGIN
  IF pg_catalog.to_regclass('public.client_send_decisions') IS NULL THEN
    RAISE EXCEPTION '20261150: public.client_send_decisions is missing (apply 20261145 first)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.client_send_decisions'::regclass
      AND a.attname = 'resolved_at' AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '20261150: client_send_decisions.resolved_at is missing (apply 20261145 first)';
  END IF;
  IF fn IS NULL THEN
    RAISE EXCEPTION '20261150: public.claim_client_send is missing';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc AS p WHERE p.oid = fn) THEN
    RAISE EXCEPTION '20261150: public.claim_client_send does not run with its owner''s rights (prosecdef)';
  END IF;
  IF position('rejected' in (SELECT p.prosrc FROM pg_catalog.pg_proc AS p WHERE p.oid = fn)) = 0 THEN
    RAISE EXCEPTION '20261150: public.claim_client_send does not carry the declined-hold rule';
  END IF;
  IF pg_catalog.has_function_privilege('anon', fn, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION '20261150: a client role can still execute public.claim_client_send';
  END IF;
END
$post$;

COMMIT;
