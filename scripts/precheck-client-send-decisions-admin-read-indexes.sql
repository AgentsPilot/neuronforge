-- Pre-check for 20261154_client_send_decisions_admin_read_indexes (Learning Loop Phase B, finalize round)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 6 gate rows and 2 info rows (rows 7 and 8, never a gate). Every gate row must say ok, or stop and
-- apply nothing.
--
-- Row 1 proves the table exists (20261145). Row 2 proves the six columns the indexes name or the readers
-- filter on are there. Rows 3 and 4 prove the checker can fail: both index names are free. Row 5 proves the
-- Phase A claim index is there (the one-account lookback keeps using it; 20261154 does not touch it).
-- Row 6 is the size gate the header's "plain CREATE INDEX, not CONCURRENTLY" rests on: fewer than 100,000 rows.
-- It counts at most 100,000 rows, so it stays cheap even if the table is larger than expected.
-- A FAIL on row 6: stop, and the plan goes back to the SA.
-- Row 7 reports whether the decision CHECK still names pass, hold, refuse and owner: info only, because no
-- 20261154 index names decision (SA Code Review: Finalize, ruling 1). Row 8 reports the bounded count.
--
-- Catalog evidence and one bounded count only; nothing here raises on the pre-apply state. The bounded count
-- names the table, so on a database where 20261145 was never applied the whole query errors instead of
-- returning rows: that error is itself a stop.
WITH
decisions AS (
  SELECT pg_catalog.to_regclass('public.client_send_decisions') AS oid
),
bounded AS (
  SELECT CASE WHEN (SELECT decisions.oid FROM decisions) IS NULL THEN NULL
    ELSE (SELECT count(*) FROM (SELECT 1 FROM public.client_send_decisions LIMIT 100000) AS capped) END AS n
),
checks AS (
  SELECT 1 AS ord, 'public.client_send_decisions exists (20261145)' AS check_name,
    (SELECT decisions.oid FROM decisions) IS NOT NULL AS passed, true AS gate
  UNION ALL
  SELECT 2, 'decision, created_at, id, job_id, entity_id and send_failed_at exist',
    (SELECT count(*) FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT decisions.oid FROM decisions) AND NOT a.attisdropped
        AND a.attname IN ('decision', 'created_at', 'id', 'job_id', 'entity_id', 'send_failed_at')) = 6, true
  UNION ALL
  SELECT 3, 'no relation named idx_client_send_decisions_admin_window exists yet',
    pg_catalog.to_regclass('public.idx_client_send_decisions_admin_window') IS NULL, true
  UNION ALL
  SELECT 4, 'no relation named idx_client_send_decisions_admin_lookback exists yet',
    pg_catalog.to_regclass('public.idx_client_send_decisions_admin_lookback') IS NULL, true
  UNION ALL
  SELECT 5, 'the Phase A claim index idx_client_send_decisions_claim is present (left unchanged)',
    pg_catalog.to_regclass('public.idx_client_send_decisions_claim') IS NOT NULL, true
  UNION ALL
  SELECT 6, 'fewer than 100,000 rows: a plain CREATE INDEX in one transaction is fine at this size',
    coalesce((SELECT bounded.n FROM bounded) < 100000, false), true
  UNION ALL
  SELECT 7, 'info, never a gate. the decision CHECK names pass, hold, refuse and owner: '
      || CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS c
          WHERE c.conrelid = (SELECT decisions.oid FROM decisions)
            AND c.conname = 'client_send_decisions_decision_check'
            AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%pass%hold%refuse%owner%') THEN 'yes' ELSE 'no' END,
    true, false
  UNION ALL
  SELECT 8, 'info, never a gate. row count (counted up to 100,000) is '
      || coalesce((SELECT bounded.n FROM bounded)::text, 'unknown, the table is missing'),
    true, false
)
SELECT checks.ord, checks.check_name,
  CASE WHEN NOT checks.gate THEN 'info' WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
