-- 20261163 checker (docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md task A.2, SA RC-9). Read-only, one SELECT
-- Run after 20261163. It returns 5 rows. Every row must say ok. Any FAIL row: stop, paste the output back to TL and
-- roll 20261163 back in the same sitting
-- Run it once BEFORE the paste too. Row 3 must read FAIL then, which proves this checker can fail (supabase-ops 2b).
-- Rows 1, 2, 4 and 5 read ok before and after. They are facts the migration must keep
-- No row depends on 20261161 or 20261162 (SA RC-2)
WITH
owner_policy AS (
  SELECT COALESCE(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), 'none') AS using_text,
         pol.polcmd::text AS policy_cmd,
         pol.polroles AS policy_roles,
         pol.polpermissive AS policy_permissive,
         pol.polwithcheck AS policy_check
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
  SELECT 1 AS ord, 'public.audit_trail has row level security on' AS check_name,
    EXISTS (SELECT 1 FROM pg_catalog.pg_class AS cls
      WHERE cls.oid = pg_catalog.to_regclass('public.audit_trail') AND cls.relrowsecurity) AS passed
  UNION ALL
  SELECT 2, 'the owner policy is one permissive select for PUBLIC with no with check',
    (SELECT count(*) FROM owner_policy) = 1
      AND EXISTS (SELECT 1 FROM owner_policy
        WHERE owner_policy.policy_cmd = 'r' AND owner_policy.policy_roles = ARRAY[0]::oid[]
          AND owner_policy.policy_permissive AND owner_policy.policy_check IS NULL)
  UNION ALL
  SELECT 3, 'the owner policy hides exactly the six types incl issue_report_admin',
    (SELECT listed.names FROM listed) = ARRAY['ai_action', 'bos_queue_item', 'business_os_account_plan',
                                              'business_os_credit_lot', 'business_os_credit_period',
                                              'issue_report_admin']::text[]
  UNION ALL
  SELECT 4, 'the owner policy keeps the owner scope and the null arm',
    EXISTS (SELECT 1 FROM owner_policy
      WHERE position('auth' || chr(46) || 'uid' || chr(40) || chr(41) || ' ' || chr(61) || ' user_id' IN owner_policy.using_text) > 0
        AND position('entity_type IS NULL' IN owner_policy.using_text) > 0)
  UNION ALL
  SELECT 5, 'exactly two policies on audit_trail (owner and service_role_bypass_rls)',
    (SELECT count(*) FROM pg_catalog.pg_policy AS pol
      WHERE pol.polrelid = pg_catalog.to_regclass('public.audit_trail')) = 2
)
SELECT checks.ord, checks.check_name, CASE WHEN checks.passed THEN 'ok' ELSE 'FAIL' END AS status
FROM checks
ORDER BY checks.ord;
