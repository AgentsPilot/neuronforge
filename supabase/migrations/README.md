# Database Migrations

> **Last Updated**: 2026-12-13

## Overview

This directory holds the numbered SQL migrations for the AgentPilot database schema. Read the two sections below first. The **baseline marker** says what the existing files are: history, never replayed. The **forward rule** says how every schema change is made from now on. The older notes further down are kept as they were.

## Baseline marker: history, never replayed

> **These files are history, kept for provenance. They are never replayed.** Production was built from the **schema baseline**: one schema dump of staging's live schema at `T_dump`, applied once to the empty production project and proven equal by the parity checker. It was not built from these files, and no environment is ever built by replaying them. Files here numbered at or below the high-water mark **H** are the historical record. They do not state what is applied: held, skipped and never-applied files exist, and the baseline carries staging objects that have no tracked SQL. Files stay where they are; nothing is moved. The provenance manifest is [supabase/baseline/README.md](/supabase/baseline/README.md).

High-water mark **H**: `20261141`

## Forward rule

In force since `T_dump` (the time of the baseline dump; the exact UTC time is in the manifest). The source is the PROD-2 workplan, section 9, with the SA rulings in section 19 ([prod-2-schema-baseline-workplan.md](/docs/workplans/prod-2-schema-baseline-workplan.md)).

1. **Every schema change is one numbered migration** in this directory, in the existing 8-digit convention (`<8 digits>_<slug>.sql`; `migrationNumberUnique.guard.test.ts` enforces one file per number). It comes with its rollback, named `<same stem>_rollback.sql`, in `supabase/SQL Scripts/`, plus a read-only pre-check and a checker. This covers tables, columns, indexes, functions, triggers, policies, grants, default privileges, extensions, bucket configuration and publication membership. It also covers data migrations: rows the code needs, such as a new settings key.
2. **It is applied to both environments, staging first and then production**, each through the [`supabase-ops` skill](/.claude/skills/supabase-ops/SKILL.md) section 4 flow: the read-only pre-check, then the user pastes the reviewed file, then the checker. The skill is the procedure; it is not repeated here. A change is not done until both environments have it, and its change record names both by role. Until then it stays an open item in the coordination file's open-pair register.
3. **After an apply to either environment, run `scripts/check-schema-parity.sql` on both.** The PARITY KEYs must match. A mismatch stops the next apply until SA rules.
   - **Until FU-V lands (SA ruling 2026-12-05, X-2 and X-4):** staging has vector 0.8.0 and production 0.8.2, a recorded known difference. Until then "must match" means: P01 to P15 and P17 to P26 byte-equal (line counts included), P16 reads `2 lines, md5 F16'`, and PARITY KEY = K', with VERDICT PASS, 39 rows, G1 none and CONTEXT KEY equal. Anything else is a FAIL, and SA rules. Never `ALTER EXTENSION vector UPDATE` on either environment alone, and ignore dashboard update prompts. Any new migration that uses vector must work on 0.8.0. FU-V (a staging image upgrade, then one `ALTER EXTENSION vector UPDATE TO '0.8.2'` migration on both) retires the known difference, and this clause is then dropped. FU-V and FU-C each move the expected PARITY KEY; whichever lands first, its change record states the new expected key, and SA confirms it.
   - **Also until FU-C lands (SA ruling X-6):** 22 CHECK constraints deparse differently after the restore, with the same meaning. P03 reads P03'' and the expected PARITY KEY is K'' (which already includes F16'). **X-7:** production's I7 is empty; staging's is exactly its migration-ledger line. F16', K' and K'' are in the private record.
4. **Never ad-hoc SQL**: not in the SQL editor, the Table editor, the Storage settings, the Extensions toggle, the Realtime toggle or the Database roles page. Pasting a *reviewed migration file* through step 2 is the transport, not the forbidden habit. Bootstrap data rows that no screen can write (the first `admin_users` row, the operator secret's hash) follow their own reviewed runbooks; see [PROVISIONING_CHECKLIST.md](/supabase/baseline/PROVISIONING_CHECKLIST.md).
5. **`supabase/SQL Scripts/` takes rollbacks only.** No new hand-run scripts. `supabase/__tests__/forwardRule.guard.test.ts` freezes the files that break this rule, so a new one fails CI. The four files numbered 20261211 to 20261213 landed after `T_dump`. They are one-off repairs of named rows in one environment, with no schema change, and are frozen as history. A one-off data repair is not a schema change and cannot be a migration, because it names rows that exist in one environment only. Its home and its rule are follow-up FU-D. Until FU-D lands, a new one needs an SA ruling before it is committed.
6. **Edits to reference data** (prices, settings) through the admin screens are admin operations, not migrations, and may differ between environments. The parity check covers the schema only. Data the code needs to run is a migration under rule 1.
7. **`supabase db push`, `db execute`, `migration up` and `psql` against a hosted project stay forbidden.** Production has **no migration ledger** (FU-L): the `supabase_migrations` schema does not exist there, so any CLI migration tool would treat every file in this directory as unapplied and try to apply all of them. FU-L baselines that history before any migration tool is ever run against production. The one-time `psql` exception for the baseline apply and its proof (workplan D7) ends when the PR that adds the baseline manifest merges. It is not a precedent.

## Running Migrations

Migrations are applied **one at a time, by pasting the single migration file into the Supabase SQL Editor**, with a read-only pre-check before and a checker after. The full procedure — including when to apply relative to merge and deploy — is the [`supabase-ops` skill](/.claude/skills/supabase-ops/SKILL.md) §4.

> ⚠️ **Do not run `supabase db push`, `supabase db execute`, `supabase migration up` or `psql` against a hosted project.** A bulk push applies every file in this directory, and the migration ledger does not record SQL-editor applies, so the CLI cannot tell what is already applied. Reviewed migrations that must not be applied yet live in `supabase/held/`, not here.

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
| 2026-12-13 | Baseline marker and forward rule added at the top (PROD-2, B1d and B1f) | The files here are history and never replayed; production was built from the schema baseline. Every schema change from `T_dump` on is one numbered migration applied to staging then production through `supabase-ops` section 4, with the parity check after it. Carries the vector clause until FU-V and the P03 clause until FU-C. The older notes above are unchanged |
