-- 20261154_client_send_decisions_admin_read_indexes. Business OS Learning Loop Phase B, finalize round
-- Requirement docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md B2-R3 (the Double contact tile)
-- Workplan docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_B_WORKPLAN.md section 16 (risk: the tile's reads scan),
-- SA Code Review B-3 (index follow-up)
--
-- Two indexes on client_send_decisions for the two all-accounts reads of the admin Health tile
-- "Double contact" (B-3). Nothing else: no function, no grant, no policy, no table change, no data.
-- THIS CHANGES NO BEHAVIOUR. The same rows come back in the same order; only the plan can change.
--
--   1. idx_client_send_decisions_admin_window (created_at, id), NOT partial
--      serves ClientSendDecisionRepository.listAdminMessagesAllAccountsInWindow:
--        decision IN ('pass', 'owner', 'refuse') AND created_at >= since AND created_at < until
--        ORDER BY created_at, id   (paged by 1,000 rows)
--      The range and the order are served by the index under any plan; decision is filtered on the heap.
--      The Phase A claim index leads with user_id, so this read by created_at alone scanned the table
--      and re-sorted every page.
--   2. idx_client_send_decisions_admin_lookback (job_id, entity_id, created_at) WHERE send_failed_at IS NULL
--      serves listAdminEarlierMessagesForEntities with accountId null (every account, the Health tile):
--        job_id = j AND entity_id IN (chunk) AND decision IN ('pass', 'owner') AND send_failed_at IS NULL
--        AND created_at < before
--      decision is filtered on the heap. With one account it is already served by
--      idx_client_send_decisions_claim (20261145), which leads with user_id; with no account it scanned.
--
-- WHY NO INDEX PREDICATE NAMES decision (SA Code Review: Finalize, ruling 1, after SA-B1-1). PostgREST sends
-- these reads as prepared statements, so Postgres may switch to a cached generic plan, and a generic plan
-- cannot prove decision = ANY($1) implies a partial predicate on decision: the index would go unused and
-- the scan would come back. A predicate of send_failed_at IS NULL is a literal in the query and is proven
-- under any plan. An index led by decision is not used either: decision is an IN over three values, so
-- the window read would get three created_at runs and sort every page again.
--
-- Plain CREATE INDEX, deliberately not CONCURRENTLY: CONCURRENTLY cannot run in a transaction block, and at
-- this size it is not needed. The table was created by 20261145 in Learning Loop Phase A and holds one row
-- per automatic client message decision plus each owner press, for a small number of businesses: the SA B-3
-- review recorded it as "a day old and small", in the low thousands of rows at most. A b-tree build over that
-- takes milliseconds. The pre-check refuses (row 6) at 100,000 rows or more, so this reasoning is checked
-- against the live table before the paste; at that size the plan goes back to the SA (a CONCURRENTLY file of
-- its own, applied outside a transaction).
--
-- lock_timeout 1s: CREATE INDEX takes a SHARE lock, which holds every claim_client_send INSERT behind it while
-- it waits. A timed-out apply rolls back whole and is simply run again.
--
-- Timing (supabase-ops section 4, case 1). The deployed code keeps working against the new schema: the
-- readers already exist on main and read the same rows with or without the indexes. So BEFORE OR AFTER the
-- merge, independent of any deploy, once the SA has reviewed it and the user has approved the diff.
--
-- Order guard: public.client_send_decisions (20261145) exists with the columns both indexes name; the
-- post-condition below refuses otherwise and nothing is applied.
-- Pre-check  scripts/precheck-client-send-decisions-admin-read-indexes.sql, rows 1 to 6 ok (rows 7 and 8 are info)
-- Checker    scripts/check-client-send-decisions-admin-read-indexes-migration.sql, rows 1 to 4 FAIL before the
--            apply and ok after it (rows 5 to 7 read ok throughout, rows 8 and 9 are info)
-- Rollback   supabase/SQL Scripts/20261154_client_send_decisions_admin_read_indexes_rollback.sql (drops both
--            indexes; no data, so it can run at any time)
--
-- IDEMPOTENT: both indexes are IF NOT EXISTS.

BEGIN;

SET LOCAL lock_timeout = '1s';

DO $order_guard$
BEGIN
  IF pg_catalog.to_regclass('public.client_send_decisions') IS NULL THEN
    RAISE EXCEPTION '20261154: public.client_send_decisions is missing (apply 20261145 first)';
  END IF;
END
$order_guard$;

-- The all-accounts window read of the Double contact tile. Not partial: see the header.
CREATE INDEX IF NOT EXISTS idx_client_send_decisions_admin_window
  ON public.client_send_decisions (created_at, id);

-- The all-accounts once-per-entity lookback of the Double contact tile.
CREATE INDEX IF NOT EXISTS idx_client_send_decisions_admin_lookback
  ON public.client_send_decisions (job_id, entity_id, created_at)
  WHERE send_failed_at IS NULL;

-- Post-condition: both indexes exist on the table, valid, with the reviewed shape and no decision predicate.
DO $post$
DECLARE
  decisions regclass := pg_catalog.to_regclass('public.client_send_decisions');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index AS i
    JOIN pg_catalog.pg_class AS c ON c.oid = i.indexrelid
    WHERE i.indrelid = decisions AND c.relname = 'idx_client_send_decisions_admin_window'
      AND i.indisvalid AND i.indnatts = 2
      AND i.indpred IS NULL
  ) THEN
    RAISE EXCEPTION '20261154: idx_client_send_decisions_admin_window is missing or has the wrong shape';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index AS i
    JOIN pg_catalog.pg_class AS c ON c.oid = i.indexrelid
    WHERE i.indrelid = decisions AND c.relname = 'idx_client_send_decisions_admin_lookback'
      AND i.indisvalid AND i.indnatts = 3
      AND pg_catalog.replace(pg_catalog.replace(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '(', ''), ')', '')
          = 'send_failed_at IS NULL'
  ) THEN
    RAISE EXCEPTION '20261154: idx_client_send_decisions_admin_lookback is missing or has the wrong shape';
  END IF;
END
$post$;

COMMIT;
