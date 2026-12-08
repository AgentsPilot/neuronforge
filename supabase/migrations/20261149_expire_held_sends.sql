-- 20261149_expire_held_sends. Business OS Learning Loop Phase A, slice 7 (M-3)
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md A2-R2, A2-R6, D-4, OQ-8, SA ruling R-4
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md section 5 (M-3), section 12, SA rulings SR-2, SR-5
--
-- Silence never means yes (D-4). A send the gate HELD for the owner (a client_send_decisions row with
-- decision hold and hold_status held) that nobody answered by expires_at becomes expired: nothing is
-- sent, and one ignored reaction is recorded for it in the one reaction store (owner_insight_history).
--
-- expire_held_sends(p_batch) is the one expiry path for every sender (A2-R2). It claims due holds with
-- FOR UPDATE SKIP LOCKED (durable-queue-drain), so two overlapping cron runs never take the same row,
-- and a release racing it resolves to one: the release is a conditional update on hold_status held,
-- and this update re-tests hold_status held on the row it locked.
--
-- The reaction (SR-2): gap_id held_for_approval, send_decision_id set, the entity ids and the row's own
-- user_id, never one from a caller. The partial UNIQUE of 20261147 (one reaction per decision) makes a
-- second run a no-op (ON CONFLICT DO NOTHING against that index, its predicate repeated so Postgres
-- infers it). Reaction ignored, sub_reason expired (D-4 counts it as ignored), recommendation_type
-- job_id:sender (A1-R2 for a held send), surface system.
--
-- It does NOT age out client_reply_waiting rows (A1-R11). That is a TypeScript step in the same cron
-- run, reusing the gap's own exported 14-day constant, so the rule has one definition (SA SR-5).
--
-- It returns the rows it expired (id, user_id, job_id, entity_type, entity_id, sender) rather than a bare
-- count, so the cron can audit each expiry (requirement section on audit: expire is logged) without a
-- second read. The count is the number of rows returned.
--
-- The function runs with its owner's rights (prosecdef), a fixed search_path, and is revoked from
-- PUBLIC, anon and authenticated; only service_role may execute it. Called only from the lead-response
-- cron through ClientSendDecisionRepository.expireDue, which is unscoped by design (a cron claim).
--
-- Timing (supabase-ops section 4, case 1). Additive: a new function nobody deployed calls. The deployed
-- code keeps working after the apply. Apply BEFORE the slice 7 PR merges, after SA code review and the
-- user's diff approval. Without it the slice 7 cron step logs one error per run and expires nothing
-- (holds stay held, nothing is sent), so the apply must come first.
-- No new FK or table, so the operator test-account cleanup function is not regenerated.
--
-- Order guard: 20261145 (client_send_decisions) and 20261147 (the reaction columns and the one reaction
-- per decision index) are applied. The post-condition below refuses otherwise and nothing is applied.
-- Pre-check  scripts/precheck-expire-held-sends.sql, every row ok
-- Checker    scripts/check-expire-held-sends-migration.sql, rows 1 to 8 ok after the apply
-- Rollback   supabase/SQL Scripts/20261149_expire_held_sends_rollback.sql
--
-- IDEMPOTENT: CREATE OR REPLACE, then the revoke and grant, which repeat safely.

BEGIN;

CREATE OR REPLACE FUNCTION public.expire_held_sends(p_batch integer)
RETURNS TABLE (
  expired_id uuid,
  expired_user_id uuid,
  expired_job_id text,
  expired_entity_type text,
  expired_entity_id text,
  expired_sender text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $expire$
DECLARE
  v_batch integer := least(greatest(coalesce(p_batch, 50), 1), 500);
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id
    FROM public.client_send_decisions AS d
    WHERE d.hold_status = 'held'
      AND d.decision = 'hold'
      AND d.expires_at <= now()
    ORDER BY d.expires_at
    LIMIT v_batch
    FOR UPDATE SKIP LOCKED
  ),
  expired AS (
    UPDATE public.client_send_decisions AS d
    SET hold_status = 'expired',
        resolved_at = now()
    FROM due
    WHERE d.id = due.id
      AND d.hold_status = 'held'
    RETURNING d.id, d.user_id, d.job_id, d.entity_type, d.entity_id, d.contact_id, d.sender
  ),
  reacted AS (
    INSERT INTO public.owner_insight_history (
      user_id, reaction, sub_reason, recommendation_type, gap_id, surface, job_id, action_id,
      entity_type, entity_id, contact_id, created_by_sender, send_decision_id
    )
    SELECT
      e.user_id,
      'ignored',
      'expired',
      e.job_id || ':' || e.sender,
      'held_for_approval',
      'system',
      e.job_id,
      'expire_held',
      e.entity_type,
      e.entity_id,
      e.contact_id,
      e.sender,
      e.id
    FROM expired AS e
    ON CONFLICT (send_decision_id) WHERE send_decision_id IS NOT NULL AND reaction IS NOT NULL
    DO NOTHING
    RETURNING send_decision_id
  )
  SELECT e.id, e.user_id, e.job_id, e.entity_type, e.entity_id, e.sender
  FROM expired AS e;
END;
$expire$;

COMMENT ON FUNCTION public.expire_held_sends(integer) IS
  'Expires held client sends past expires_at (nothing is sent) and records one ignored reaction per decision in owner_insight_history, gap held_for_approval. Claims with FOR UPDATE SKIP LOCKED; a second run adds nothing. Service role only, called by the lead-response cron. Learning Loop Phase A, 20261149.';

REVOKE ALL ON FUNCTION public.expire_held_sends(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_held_sends(integer) TO service_role;

-- Post-condition: the dependencies exist and the function is locked down. A wrong shape aborts the apply.
DO $post$
DECLARE
  fn regprocedure := pg_catalog.to_regprocedure('public.expire_held_sends(integer)');
BEGIN
  IF pg_catalog.to_regclass('public.client_send_decisions') IS NULL THEN
    RAISE EXCEPTION '20261149: public.client_send_decisions is missing (apply 20261145 first)';
  END IF;
  IF pg_catalog.to_regclass('public.owner_insight_history_one_reaction_per_decision') IS NULL THEN
    RAISE EXCEPTION '20261149: the one reaction per decision index is missing (apply 20261147 first)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.owner_insight_history'::regclass
      AND a.attname = 'send_decision_id' AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '20261149: owner_insight_history.send_decision_id is missing (apply 20261147 first)';
  END IF;
  IF fn IS NULL THEN
    RAISE EXCEPTION '20261149: public.expire_held_sends is missing';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc AS p WHERE p.oid = fn) THEN
    RAISE EXCEPTION '20261149: public.expire_held_sends does not run with its owner''s rights (prosecdef)';
  END IF;
  IF pg_catalog.has_function_privilege('anon', fn, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION '20261149: a client role can still execute public.expire_held_sends';
  END IF;
END
$post$;

COMMIT;
