-- Issue reporting admin side pre-check for 20261163 (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.2, SA RC-9). Read-only, one SELECT
-- It returns 5 rows. Every row must say ok. Any FAIL row stops the apply
-- Run by the main session or DO through a read-only transaction. Paste the output back to TL and apply nothing
-- Row 3 proves the live owner policy is still the 20261035 one, the latest owner policy migration in the tree. If another
-- migration changed it since, 20261163 would drop that change, so a FAIL here means back to Dev
-- No row depends on 20261161 or 20261162 (SA RC-2)
WITH
owner_policy AS (
  SELECT COALESCE(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), 'none') AS using_text
  FROM pg_catalog.pg_policy AS pol
  WHERE pol.polrelid = pg_catalog.to_regclass('public.audit_trail')
    AND pol.polname = 'Users can view their own audit logs'
),
listed AS (
  SELECT ARRAY(
    SELECT match_row[1]
    FROM owner_policy
    CROSS JOIN LATERAL regexp_matches(owner_policy.using_text, chr(39) || '([a-z_]+)' || chr(39), 'g') AS match_row
    ORDER BY 1
  ) AS names
),
checks AS (
  SELECT 1 AS ord, 'public.audit_trail exists with row level security on' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_class AS cls
      WHERE cls.oid = pg_catalog.to_regclass('public.audit_trail') AND cls.relrowsecurity) AS passed
  UNION ALL
  SELECT 2, 'exactly one owner policy by that name',
    (SELECT count(*) FROM owner_policy) = 1
  UNION ALL
  SELECT 3, 'the owner policy hides exactly the five 20261035 types',
    (SELECT listed.names FROM listed) = ARRAY['ai_action', 'bos_queue_item', 'business_os_account_plan',
                                              'business_os_credit_lot', 'business_os_credit_period']::text[]
  UNION ALL
  SELECT 4, 'the owner policy keeps the owner scope and the null arm',
    EXISTS (SELECT 1 FROM owner_policy
      WHERE position('auth' || chr(46) || 'uid' || chr(40) || chr(41) || ' ' || chr(61) || ' user_id' IN owner_policy.using_text) > 0
        AND position('entity_type IS NULL' IN owner_policy.using_text) > 0)
  UNION ALL
  SELECT 5, 'no audit row uses the entity type issue_report_admin yet',
    NOT EXISTS (SELECT 1 FROM public.audit_trail AS audit_row WHERE audit_row.entity_type = 'issue_report_admin')
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
