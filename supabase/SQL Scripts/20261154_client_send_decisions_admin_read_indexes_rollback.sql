-- Rollback for 20261154_client_send_decisions_admin_read_indexes (Learning Loop Phase B, finalize round)
-- Drops the two admin read indexes and nothing else.
--
-- WHEN: in the same sitting as the apply, if the checker fails (supabase-ops section 4, rollback rule), or at
-- any later time. The indexes hold no data of their own and no code depends on them: the Double contact
-- tile's reads return the same rows without them (they scan the table again, as before 20261154).
-- Then re-run scripts/check-client-send-decisions-admin-read-indexes-migration.sql: rows 1 to 4 must read
-- FAIL again (rows 5 to 7 are the Phase A indexes and the table, and read ok throughout).
--
-- lock_timeout 1s: DROP INDEX takes an ACCESS EXCLUSIVE lock on the table, which holds every
-- claim_client_send INSERT behind it while it waits. A timed-out rollback undoes nothing and is run again.

BEGIN;

SET LOCAL lock_timeout = '1s';

DROP INDEX IF EXISTS public.idx_client_send_decisions_admin_window;
DROP INDEX IF EXISTS public.idx_client_send_decisions_admin_lookback;

COMMIT;
