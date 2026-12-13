# Provisioning Checklist: What a Schema Dump Does Not Carry

> **Last Updated**: 2026-12-13

## Overview

The schema baseline ([README.md](/supabase/baseline/README.md)) copies the `public` and `operator_private` schemas and the reference-data seed. A Supabase project holds much more than that: project settings, Auth, Storage, the Data API, extensions, event triggers and bootstrap rows. None of it travels in a `pg_dump --schema=public`. This checklist lists each of those items, so an environment can be rebuilt and then checked. For each item it gives what it is, how to check it **read-only**, and how it was done for production (by role).

It holds setting names and rules only. Per-environment values live in the private record. Where the PROD-2 workplan does not record how production was done, the item says so and is marked ⬜. Source: workplan sections 10, 19 and Environment changes ([prod-2-schema-baseline-workplan.md](/docs/workplans/prod-2-schema-baseline-workplan.md)).

**How to read the checks.** SQL checks are read-only catalog reads. Run them through `execute_sql` under the `supabase-ops` skill section 1 wrapper (`begin read only; ... commit;`), on both environments, and compare. Never print a secret, a hash or a grant list into a chat. Dashboard checks mean opening the same page on both projects side by side and changing nothing.

**Order for a new environment.** Create the project (section 1). Then set or remove the creation-time items before the baseline apply (items 6, 8 and 9). Apply the baseline and prove it. Then do the items that need a running app or a login (2, 10, 11 and 12).

---

## Table of Contents

1. [Project creation](#1-project-creation)
2. [The checklist](#2-the-checklist)
3. [Change History](#change-history)

---

## 1. Project creation

| Setting | Rule | Production |
|---|---|---|
| Region | Fixed at creation. Production sits next to the Vercel function region (D1); staging stays where it is and pays the cross-region hop | Done, U2a, user, 2026-11-24: us-east-1 |
| Postgres version | The newest 17.x offered, never 18 | Done, U2a: 17.12 |
| Plan tier, compute, backups, PITR, spend cap | As the production requirements set them | U2a recorded that the move to a paid plan (for backups) blocks go-live, not PROD-2. ⬜ Done-state not recorded in the PROD-2 workplan |
| Database password | Generated, kept in the password manager only. Never in a URL, an env var, a pgpass file or a chat | Done, U2a, user |
| SSL, network restrictions, pooler | SSL enforced. Connections use the session pooler on port 5432, never the transaction pooler | User, at creation. ⬜ Not recorded separately |

---

## 2. The checklist

### 1. ⬜ Auth settings and the redirect allow-list

- **What it is:** the Auth configuration that lives in the platform, not in the database. Site URL and redirect allow-list; email provider, confirm-email and sign-up (invite-only); the Google sign-in client and its callback; anonymous sign-ins and manual linking; email templates, custom SMTP and rate limits; OTP expiry; leaked-password protection; password rules, CAPTCHA, MFA, sessions and Auth hooks; JWT expiry, signing key type and API key family.
- **Rule:** the site URL and redirect allow-list are **environment-specific**: production domains only, never copied from staging. Everything else equals staging's intent, or is stricter. OTP expiry is 1 hour or less. Leaked-password protection is on. The API key family matches staging's, so the env var names the code reads do not change. Auth hooks: the function and its grants come with the dump, but the switch is a dashboard setting.
- **Check (read-only):** the dashboard's Authentication pages (URL configuration, providers, sign-in settings, email, rate limits, hooks), on both projects side by side.
- **Production:** set by the user in the dashboard under PROD-3, not in PROD-2. ⬜ Not recorded in the PROD-2 workplan.

### 2. Storage buckets and their policies

- **What it is:** the bucket rows in `storage.buckets` and the policies on `storage.objects`. The dump of `public` carries neither. Also the global Storage settings: size limit, image transformations, S3 protocol.
- **Rule:** the four buckets (`avatars`, `website-images`, `contact-documents`, `business-purge-snapshots`) with the same public flag, size limit and MIME types as staging. Zero policies on `storage.objects`, as on staging. Objects are never copied. The global size limit is never below a bucket's own limit (uploads would fail while the parity check passes). A bucket is removed in the dashboard or through the Storage API, never by SQL (a delete trigger blocks it).
- **Check (read-only):** `select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id;` and `select tablename, count(*) from pg_policies where schemaname = 'storage' group by 1;` on both. The parity checker's P20 and P21 compare the same facts. The global settings are on the dashboard's Storage settings page.
- **Production:** bucket rows inserted by `after-schema.sql` at U5 (2026-12-05), and P20 and P21 equal at U5. U5 probe (3), read-only on 2026-12-13: 4 bucket rows, all four ours, with the same public flag, size limit and MIME-type count as staging. Staging has a fifth bucket, `issue-report-screenshots`, from post-dump migration 20261160: it reaches production with that migration (an open pair until then). Global settings, read in the dashboard on 2026-12-13, equal on both: image transformation on, S3 protocol on with no access keys, global file size limit 50 MB. **Finding, both environments:** the 50 MB global limit is below `business-purge-snapshots`' own 500 MB limit, which breaks this item's rule: a snapshot over 50 MB would fail to upload. No live impact today, because the purge feature is not active. Fixing it is a dashboard change on both projects, tracked outside PROD-2.

### 3. Role grants, default privileges and per-role settings

- **What it is:** who may do what. Object ACLs, `postgres`'s per-schema default privileges, **global** (no-schema) default ACLs, and per-role or database-level settings (`pg_db_role_setting`).
- **Rule:** object ACLs and per-schema default ACLs come with the dump. During the apply, `before-schema.sql` empties `postgres`'s default privileges so the restore runs under the built-in defaults, and the dump then restores staging's. `pg_dump --schema` never carries **global** default ACLs. Staging has none for `postgres`, and `after-schema.sql` asserts that production has none either. A non-secret per-role setting that differs is fixed by a migration. A setting that can carry a secret (database-level `app.settings.*`) is never carried; it is provisioned privately.
- **Check (read-only):** `select defaclrole::regrole, defaclobjtype from pg_default_acl where defaclnamespace = 0;` (global rows: none expected for `postgres`). The parity checker's P08 to P15 compare every ACL as grantor-free sets without printing a grant; P23 and I6 compare the role settings. Never run the checker's lines mode through `execute_sql`: it prints the grant posture.
- **Production:** done by the U5 apply (2026-12-05). The global default-ACL assertion in `after-schema.sql` passed inside the apply, and P08 to P15 and P23 were equal at the U5r of record and at U5.

### 4. Realtime publication

- **What it is:** which tables are in the `supabase_realtime` publication, plus the project's Realtime settings. The dump is taken with `--no-publications`.
- **Rule:** equal to staging, which has 0 tables in the publication. Adding one is a migration applied to both.
- **Check (read-only):** `select count(*) from pg_publication_tables where pubname = 'supabase_realtime';` on both. The parity checker's P22 anchor line shows the publication flags. The Realtime settings are on the dashboard.
- **Production:** nothing to add. P22 was equal at U5.

### 5. Edge functions

- **What it is:** Deno functions deployed to the project. `supabase/functions/run-scheduled-agents` is in the repository.
- **Rule:** not deployed, because it is not deployed on staging either. Scheduled work runs on Vercel crons.
- **Check (read-only):** the dashboard's Edge Functions page, or the platform tools' function list, on both: empty.
- **Production:** none deployed (nothing to do).

### 6. Extensions and their versions

- **What it is:** installed extensions and their versions. `pg_dump --schema=public` writes no `CREATE EXTENSION`.
- **Rule:** exactly staging's set. `vector` and `btree_gist` are created in `public` by `before-schema.sql`, without a VERSION clause: the applying role cannot give one on this platform, so the platform installs its default. The file then asserts vector **0.8.2** and btree_gist **1.7** exactly, so a moved default refuses. `pg_graphql` is off (item 8). `pg_cron` and `pg_net` stay off. **Known difference until FU-V:** staging has vector 0.8.0. Never `ALTER EXTENSION vector UPDATE` on one environment alone, and ignore dashboard update prompts. `supabase_vault` differs by a patch version outside our schemas (info only, R-9).
- **Check (read-only):** `select extname, extversion, extnamespace::regnamespace from pg_extension order by 1;` and `select name, default_version from pg_available_extensions where name in ('vector', 'btree_gist');` on both. The parity checker's P16 compares our extensions, read by the restated rule until FU-V.
- **Production:** installed by `before-schema.sql` at U5 (2026-12-05), asserted at 0.8.2 and 1.7. Defaults re-read and unchanged before U5.

### 7. Cron jobs, database webhooks and vault secrets

- **What it is:** jobs scheduled inside the database (`pg_cron`), database webhooks (`pg_net`), and secrets in `vault`.
- **Rule:** none on staging, so none on production. Background jobs are Vercel crons, which deploy with the app.
- **Check (read-only):** `select count(*) from pg_extension where extname in ('pg_cron', 'pg_net');` (0 expected) and `select count(*) from vault.secrets;` (a count, never the contents) on both. The dashboard's Database Webhooks page: empty.
- **Production:** nothing to do. The parity checker's I2 lists the installed extensions on each side.

### 8. Data API exposed schemas and `pg_graphql`

- **What it is:** which schemas PostgREST exposes, the extra search path, max rows, automatic exposure of new tables, and whether `pg_graphql` is installed. Grants can match while what is reachable differs, so this is checked on its own.
- **Rule:** equal to staging. Exposed schemas `graphql_public` and `public`; extra search path `public, extensions`; max rows 1000. **`operator_private` is never exposed.** Automatic exposure of new tables is on in both; turning it off is a later hardening change, made on both together. `pg_graphql` is **off** (D2): no code calls `/graphql/v1`. Turning it on later is a migration applied to both.
- **Check (read-only):** the dashboard's Data API settings page on both, side by side. `select count(*) from pg_extension where extname = 'pg_graphql';` (0 expected). The parity checker's I3 reads `absent`. `before-schema.sql`'s guard refuses an apply when `pg_graphql` is installed.
- **Production:** U2b, user (dashboard read) with the main session and DevOps probing, 2026-11-24 and 2026-11-25. Both already matched, so no change was needed. U5 probe (6), after the apply: the user's dashboard check on 2026-12-13 found `operator_private` not ticked on production and the exposed list equal to staging's. Passed.

### 9. The automatic-RLS event trigger (U2c)

- **What it is:** a project-creation option that adds an event trigger (`ensure_rls`) and a function in `public` (`rls_auto_enable()`). They fire during a restore and can change RLS, and staging does not have them.
- **Rule:** the project's event triggers equal staging's six platform triggers exactly: `issue_graphql_placeholder`, `issue_pg_cron_access`, `issue_pg_graphql_access`, `issue_pg_net_access`, `pgrst_ddl_watch`, `pgrst_drop_watch`. Do not choose the option at creation. If it is there, remove it before the apply.
- **Check (read-only):** `select evtname from pg_event_trigger order by 1;` returns exactly those six names, and `select to_regprocedure('public.rls_auto_enable()');` returns null. The empty-target guard in `before-schema.sql` re-checks the six names and refuses otherwise. The parity checker's P26 lists event triggers owned by `postgres`.
- **Production:** U2c, user, 2026-11-24. The event trigger was dropped, then the function, as `postgres`, from a script with an opening guard that refused a project holding tables. Verified by DevOps: six event triggers, none owned by `postgres`, the function absent. The rollback script is in the private record.

### 10. The first `admin_users` row, after the first login

- **What it is:** admin authority is the `admin_users` table, never `profiles.role` or `app_metadata.role`. The table is not seeded, because each row points at a login that exists only in its own environment.
- **Rule:** after the first production login, add the row with the bootstrap SQL in [ADMIN_IDENTIFICATION_AND_ACCESS.md](/docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md#bootstrapping-admins), run by the user. Sign-up is invite-only, so the first login is made through the dashboard's add-user path. That path also tests the signup trigger on `auth.users`: the new user's settings row must exist. The parity proof (U6) refuses a project with any user, so it runs before this step.
- **Check (read-only):** `select count(*) from public.admin_users where is_active;` (a count, no emails in a chat). Then open `/admin` as that user.
- **Production:** at go-live the platform admin account signed in and got its row (1 row, linked to its login; read 2026-12-13). Rows for the team are added after each person's first production sign-in, under PROD-3, not PROD-2.

### 11. ⬜ The operator secret

- **What it is:** the one row in `operator_private.secrets`, the hash that arms `public.operator_test_account_cleanup`. The same function is the account **anonymise** path for self-service and admin account deletion. The dump is schema-only and the seed never names the table, so the staging row is never copied.
- **Rule:** production gets its own secret and hash, as a go-live gate (D3). Until then, account deletion fails closed with 42501. Follow [TEST_ACCOUNT_CLEANUP_RUNBOOK.md](/docs/runbooks/TEST_ACCOUNT_CLEANUP_RUNBOOK.md) sections 6.2 to 6.4: the secret and its hash are made on your own computer, only the hash goes into the SQL editor, and the secret goes into the deployment's environment variables. Staging and production are now separate databases, so that runbook's environment scoping for the variable needs revisiting (D3).
- **Check (read-only):** `select count(*) from operator_private.secrets;` gives 0 right after the apply (L7) and 1 once armed. Read the count only, never the hash.
- **Production:** U5 probe (3), read-only on 2026-12-13: 0 rows, so L7 holds and the secret is not provisioned yet. ⬜ Its setup belongs to PROD-3 and is not recorded here.

### 12. Environment-specific `system_settings_config` keys

- **What it is:** database flags and settings in `system_settings_config`, one of the 19 seed tables. The seed copies staging's rows, and staging's values reflect testing, not launch intent.
- **Rule:** the user or BA reviews the key list for production intent (D-4). Keys that must differ are set through the admin settings screen after the apply, never in the seed. Known keys:
  - `memory_global_debug_mode`: set **off** on production.
  - `orchestration_budget_overage_allowed`: set **off** on production.
  - `admin_users`: exported empty (SA R-3), a legacy key with no reader. Left empty and not re-populated.
  - `support_email`: seeded as is. It holds the code's own default address, the same on both environments.

  Edits to reference data are admin operations, not migrations (forward rule 6), and may differ between environments.
- **Check (read-only):** `select key, value from public.system_settings_config where key in ('memory_global_debug_mode', 'orchestration_budget_overage_allowed');` on production. These two are flags, not secrets.
- **Production:** set by the user on 2026-12-12, after go-live. Read 2026-12-13: `memory_global_debug_mode` is `"false"` and `orchestration_budget_overage_allowed` is `false`.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Checklist created (PROD-2, B1g / S6.7) | From workplan section 10 and the Environment changes records. Project creation (D1 region, version, plan, password, pooler), then 12 items, each with what it is, the rule, a read-only check and how production was done by role. Items not recorded in the workplan are marked ⬜ |
