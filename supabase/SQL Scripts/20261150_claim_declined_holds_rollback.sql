-- Rollback for 20261150_claim_declined_holds (Learning Loop Phase A, slice 8, C7-1)
-- Restores claim_client_send to its 20261145 body, character for character: a pass or hold conflicts
-- again only with a live claim (pass or owner, send_failed_at NULL, inside the interval) or a live hold.
-- No table, column or row is touched.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-claim-declined-holds-migration.sql: rows 5 and 8 must read FAIL again, and
-- scripts/check-client-send-decisions-migration.sql must still be all ok.
--
-- LATER THAN THAT: the slice 8 code keeps working against the old body. The only effect is C7-1 again:
-- a hold the owner declined, or that expired, no longer claims, so the next automatic run for the same
-- invoice or quote may hold it again (nothing is sent either way). Decisions already recorded stay.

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

COMMIT;
