-- Support email: add the `support_email` system setting
-- Date: 2026-11-29
-- Requirement: docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md
--
-- Adds the one setting that every support-address use reads (the contact form
-- inbox, the support lines in customer emails, and the support links in the
-- app). The value is the same address the code falls back to, so running this
-- changes nothing a customer sees; it makes the setting visible and editable
-- in the admin settings.
--
-- Safe to run more than once: if the row already exists, its value is kept
-- (ON CONFLICT DO NOTHING), so this never overwrites an address someone set.
-- To change the address later, edit the value in the admin settings, or run
-- the UPDATE at the bottom.
--
-- Needs the system_settings_config table. If the table is missing, the
-- INSERT fails with "relation does not exist" and nothing changes; the app
-- keeps using the code default.
--
-- Rollback: 20261139_support_email_config_rollback.sql

INSERT INTO system_settings_config (key, value, category, description)
VALUES (
  'support_email',
  '"support@agentspilot.ai"'::jsonb,
  'support',
  'The support address shown to customers and used as the contact form inbox. One plain address. Empty or invalid means the code default is used.'
)
ON CONFLICT (key) DO NOTHING;

-- Check: expect exactly one row, value "support@agentspilot.ai" (or the
-- address someone set earlier, which this script keeps).
SELECT key, value, category, updated_at
FROM system_settings_config
WHERE key = 'support_email';

-- To change the address later (optional; one plain address, in double quotes):
-- UPDATE system_settings_config
--    SET value = '"new-address@agentspilot.ai"'::jsonb, updated_at = NOW()
--  WHERE key = 'support_email';
