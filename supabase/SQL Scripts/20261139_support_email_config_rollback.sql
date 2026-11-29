-- Rollback for 20261139_support_email_config.sql
-- Date: 2026-11-29
--
-- Removes the `support_email` setting. The app then uses the code default
-- (support@agentspilot.ai) everywhere, which is safe: a missing row is a
-- normal state, not an error.

DELETE FROM system_settings_config
WHERE key = 'support_email';

-- Check: expect zero rows.
SELECT key FROM system_settings_config WHERE key = 'support_email';
