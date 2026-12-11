-- Pre-check for 20261144_chaser_switches_abandoned_and_intake (Learning Loop Phase A, slice 2, OQ-15)
-- Read-only, one SELECT. Run through the wrapper: begin read only; <this>; commit;
-- It returns 6 rows. Every row must say ok, or stop and apply nothing.
--
-- Rows 1 to 4 prove the shape the migration expects: the table and its user_id are there, and neither new
-- column exists yet, so a surprise production shape refuses here instead of half-applying.
--
-- Rows 5 and 6 are SA SR-7. The senders read a business with NO profile row as off. A business that has
-- had an abandoned checkout, or a booking whose intake form was sent, in the last 90 days, and has no
-- profile row, would therefore lose a send it gets today. The count must be 0. If it is not, stop and
-- return the slice to SA: the migration is not applied. The detail column shows the count only, never
-- an id or a name.
WITH
rel AS (
  SELECT pg_catalog.to_regclass('public.business_profiles') AS oid
),
orphan_abandoned AS (
  SELECT count(DISTINCT ab.user_id) AS n
  FROM public.abandoned_bookings AS ab
  WHERE ab.created_at >= now() - interval '90 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.business_profiles AS bp WHERE bp.user_id = ab.user_id
    )
),
orphan_intake AS (
  SELECT count(DISTINCT sb.user_id) AS n
  FROM public.scheduling_bookings AS sb
  WHERE sb.intake_sent_at IS NOT NULL
    AND sb.start_time >= now() - interval '90 days'
    AND NOT EXISTS (
      SELECT 1 FROM public.business_profiles AS bp WHERE bp.user_id = sb.user_id
    )
),
checks AS (
  SELECT 1 AS ord, 'public.business_profiles exists' AS check_name,
    (SELECT rel.oid FROM rel) IS NOT NULL AS passed, NULL::text AS detail
  UNION ALL
  SELECT 2, 'business_profiles.user_id exists (the senders list consent by user id)',
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT rel.oid FROM rel) AND a.attname = 'user_id' AND NOT a.attisdropped),
    NULL::text
  UNION ALL
  SELECT 3, 'abandoned_recovery_enabled does not exist yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT rel.oid FROM rel) AND a.attname = 'abandoned_recovery_enabled' AND NOT a.attisdropped),
    NULL::text
  UNION ALL
  SELECT 4, 'intake_reminder_enabled does not exist yet',
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS a
      WHERE a.attrelid = (SELECT rel.oid FROM rel) AND a.attname = 'intake_reminder_enabled' AND NOT a.attisdropped),
    NULL::text
  UNION ALL
  SELECT 5, 'SR-7: no business with an abandoned checkout in the last 90 days lacks a profile row',
    (SELECT orphan_abandoned.n FROM orphan_abandoned) = 0,
    'businesses: ' || (SELECT orphan_abandoned.n FROM orphan_abandoned)::text
  UNION ALL
  SELECT 6, 'SR-7: no business with an intake form sent for a booking in the last 90 days lacks a profile row',
    (SELECT orphan_intake.n FROM orphan_intake) = 0,
    'businesses: ' || (SELECT orphan_intake.n FROM orphan_intake)::text
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status, checks.detail
FROM checks
ORDER BY checks.ord;
