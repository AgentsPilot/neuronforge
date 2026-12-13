# SQL Scripts

> **Last Updated**: 2026-12-13

## Overview

This directory holds hand-run SQL scripts from before the schema baseline, and the rollbacks of numbered migrations. The older text from "Database Migrations" down is kept as it was.

## Baseline marker: history, never replayed

> **The scripts here are history, kept for provenance. They are never replayed.** Production was built from the **schema baseline**: one schema dump of staging's live schema at `T_dump`, applied once to the empty production project. It was not built from these files, and no environment is ever built by replaying them. A script here does not state what is applied. Files stay where they are; nothing is moved. The provenance manifest is [supabase/baseline/README.md](/supabase/baseline/README.md).

**The forward rule applies: [supabase/migrations/README.md](/supabase/migrations/README.md#forward-rule).** From `T_dump` on, every schema change is one numbered migration in `supabase/migrations/`, applied to staging then production. This directory takes **rollbacks only**, each named after its migration exactly: `<migration stem>_rollback.sql`. There are no new hand-run scripts. `supabase/__tests__/forwardRule.guard.test.ts` freezes the files that break this rule, so a new one fails CI with a message to write a numbered migration instead.

**`20261139_support_email_config.sql` and its `_rollback.sql`** are the last hand-run pair added before the baseline. That was allowed only because `T_dump` had not happened yet; staging had the row at `T_dump`, so the seed carried it to production. After `T_dump` the same change would be a migration with a checker, applied to both environments (SA C-1 review, ruling 2 (e), 2026-11-29). Both files are on the guard's frozen list.

**The four files numbered 20261211 to 20261213** landed after `T_dump`. They are one-off repairs of named rows in one environment, not schema changes, and they are on the frozen list as history. Where one-off data repairs live, and under what rule, is follow-up FU-D (SA close-out review, 2026-12-13). Until it lands, a new one needs an SA ruling before it is committed.

---

# Database Migrations

This directory contains SQL migration files for the AgentsPilot database schema.

> **User / business deletion is not done from this directory.** It is handled by the Business OS
> Reset & Purge feature — see
> [BUSINESS_OS_BUSINESS_DATA_PURGE_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_BUSINESS_DATA_PURGE_REQUIREMENT.md).
> Do not add ad-hoc deletion scripts here.

## Running Migrations

Migrations are applied **one at a time, by pasting the single file into the Supabase SQL Editor**, with a read-only pre-check before and a checker after. The full procedure — including when to apply relative to merge and deploy — is the [`supabase-ops` skill](/.claude/skills/supabase-ops/SKILL.md) §4.

> ⚠️ **Do not run `supabase db push`, `supabase db execute`, `supabase migration up` or `psql` against a hosted project.** A bulk push applies every file in `supabase/migrations/`, and the migration ledger does not record SQL-editor applies, so the CLI cannot tell what is already applied. Reviewed migrations that must not be applied yet live in `supabase/held/`.

## Migration Files

### `create_audit_trail.sql`
Creates the `audit_trail` table for enterprise-grade audit logging with SOC2, GDPR, HIPAA compliance support.

### `add_last_refreshed_at_to_plugin_connections.sql`
Adds `last_refreshed_at` timestamp column to the `plugin_connections` table.

### `create_agent_prompt_threads.sql`
Creates the `agent_prompt_threads` table for OpenAI thread-based agent creation flow:
- Stores thread state for phases 1-3 (analyze, clarify, enhance)
- Enables resume capability on page refresh
- Includes TTL-based expiration (24-hour default)
- Row-level security policies
- Automatic cleanup functions

## Cleanup Tasks

### Expire Old Threads
Run this periodically (or set up a cron job):

```sql
SELECT expire_agent_prompt_threads();
```

This will mark all threads past their `expires_at` timestamp as 'expired'.

### Delete Expired Threads (Optional)
To clean up expired threads after a retention period:

```sql
DELETE FROM public.agent_prompt_threads
WHERE status = 'expired'
  AND expires_at < now() - INTERVAL '7 days';
```

## Notes

- All migrations use `IF NOT EXISTS` to prevent errors on re-runs
- Row Level Security (RLS) is enabled on all tables
- Users can only access their own data
- Service role has full access for backend operations

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Baseline marker and forward-rule pointer added at the top (PROD-2, B1d and B1f) | The scripts are history and never replayed; this directory takes migration rollbacks only, enforced by `forwardRule.guard.test.ts`. Records why the 20261139 support-email pair was allowed. The older text is unchanged |
