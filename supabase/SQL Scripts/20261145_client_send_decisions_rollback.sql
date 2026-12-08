-- Rollback for 20261145_client_send_decisions (Learning Loop Phase A, slice 5a, M-1)
-- Drops the claim function and the decision table the migration created. Nothing else.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule).
-- Then re-run scripts/check-client-send-decisions-migration.sql: rows 1 to 19 must read FAIL again.
--
-- LATER THAN THAT, THREE WARNINGS.
-- 1. Roll the CODE back first. The slice 5a code calls claim_client_send before every automatic money
--    and quote send; with the function gone those sends are deferred, never sent, until it returns.
-- 2. Roll back the generated 20261146 first (its own rollback file), so the cleanup function does not
--    name a table that is gone. Step A skips an absent table, so the order is a tidiness rule, not a fault.
-- 3. No known undo for data: every recorded decision (pass, refuse, owner) is lost, and with it the
--    record of what the gate saw. Ask SA and the user before rolling back once rows exist.

BEGIN;

DROP FUNCTION IF EXISTS public.claim_client_send(uuid, text, text, text, uuid, text, text, text[], jsonb, jsonb, jsonb, interval, integer);

DROP TABLE IF EXISTS public.client_send_decisions;

COMMIT;
