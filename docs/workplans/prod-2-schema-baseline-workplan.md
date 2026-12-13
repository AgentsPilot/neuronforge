# Workplan: PROD-2, Schema Baseline with an Empty-Diff Proof

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** Production build-out, Workstream B1 (items B1a to B1g) of the private environments strategy doc (untracked). The approved scope is quoted in section 1
**Branch:** `feature/prod-2-schema-baseline` (RM creates it from `origin/main`; Dev does not)
**Baseline read:** `origin/main` at `cf379a2a`. Every repo fact below comes from `git show` / `git grep` on that commit, plus DevOps' read-only inventory of 2026-11-23 (private, untracked)
**Date:** 2026-11-23
**Due:** 2026-12-01 (launch target 2026-12-07)
**Status:** In Progress. SA approved with conditions; DV-1 **code approved for QA** (SA re-review 2026-11-23, checker sha256 `bf1a7b31...71ec`, DO-1b passed on that exact file); DV-3 **merged** (#676, QA PASS; live gate U5r owed); DV-2, DV-4 and the seed half of DV-5 **code complete, awaiting SA code review** (2026-11-25, on branch `feature/prod-2-seed-and-proof-scripts`); DV-6 and DV-10 not started. **2026-12-05:** U5r refused, as designed, on the extension VERSION clause (the platform's supautils rule). The SA ruling of 2026-12-05 (X-1 to X-5, section 19) is implemented by Dev on branch `fix/prod-2-vector-version`: `before-schema.sql` sha256 `28cf7544...055e` (Dev's `186e87a6...5825` plus the main session's header line 25 comment), **SA approved with text conditions V-1 to V-4 (applied), QA PASS**. XC-1 passed. U5r must re-run in full with the seed on the new sha256. **2026-12-05, later:** the U5r re-run refused at `seed-import.psql:204` on a JSON `null` the export had turned into SQL NULL. The SA ruling of 2026-12-05 on the seed JSON null (section 19) is implemented by Dev on branch `fix/prod-2-seed-json-null`: `seed-export.psql` sha256 `4259c631...2182`, **SA approved, QA PASS, merged in #738**. **2026-12-05/06: U5 APPLIED, U6 PASSED.** U4 was re-exported on the merged export (SEED KEY unchanged, as SA's Q1 predicted). A third U5r passed the X-2 rule except P03; lines mode traced P03 to a dump/restore deparse difference in 22 CHECK constraints, accepted by SA as X-6 (expected key K''), with I7 accepted as X-7 and the seed checker moved before the session context. The U5r of record then passed, U5 committed, and U6 passed both proofs (D17 NOT RUN, accepted by SA). The sitting record is in section 20. Still owed: DO-6, DO-7, DV-6, DV-10, and the follow-ups FU-L, FU-C and FU-V (section 19). **2026-12-13: complete on merge of the close-out PR.** DV-6, the D9 forward-rule guard and DV-10 on branch `docs/prod-2-close` (the guard and five related suites green); DO-6, DO-7 and the U5 probes (3), (4) and (6) passed (section 20, close-out). Follow-ups FU-L, FU-C and FU-V are HARDEN tasks

## Overview

The new production Supabase project will be built from **one baseline**: a single schema dump of the staging project (the existing project, which becomes staging), plus the reference data the app needs to boot. We will not replay the 321 migrations and 140 hand-run scripts, because together they do not reproduce the live schema. The baseline is applied once to the new, empty production project. A read-only catalog fingerprint then has to come out **identical** on both projects before production counts as built. From the moment the dump is taken, a forward rule applies: every schema change is a numbered migration, applied to both environments and followed by a fingerprint re-check.

This plan has three parts. The first is a **repo slice (PROD-2a)**: the checker, the seed checker, the hand-written fragments that go before and after the schema, the seed export and import scripts, a failability proof script, README markers and the forward rule, and one Jest text test. None of it is runtime code. The second is an **ops run (PROD-2b)**: the user runs `pg_dump` and `psql` in their own terminal, and DevOps runs the checkers. The third is a small closing PR that fills in the provenance manifest. The highest-risk part is **grants (Risk A)**. A plain dump restored onto a fresh project re-grants the API roles, through Supabase's default privileges. The apply neutralises those defaults during the restore, and the proof compares every ACL.

---

## Table of Contents

1. [Approved scope (verbatim)](#1-approved-scope-verbatim)
2. [Analysis summary](#2-analysis-summary)
3. [Where the baseline lives, and what archive means (Risk C)](#3-where-the-baseline-lives-and-what-archive-means-risk-c)
4. [The apply design and grant parity (Risk A)](#4-the-apply-design-and-grant-parity-risk-a)
5. [Objects outside public (Risk B)](#5-objects-outside-public-risk-b)
6. [Reference data: the seed list](#6-reference-data-the-seed-list)
7. [The empty-diff checker](#7-the-empty-diff-checker)
8. [Timing while migrations keep landing](#8-timing-while-migrations-keep-landing)
9. [The forward rule (B1f)](#9-the-forward-rule-b1f)
10. [What a dump does not carry (B1g checklist)](#10-what-a-dump-does-not-carry-b1g-checklist)
11. [Decisions for SA](#11-decisions-for-sa)
12. [User commands, step by step](#12-user-commands-step-by-step)
13. [Files to create / modify](#13-files-to-create--modify)
14. [Task list, by owner](#14-task-list-by-owner)
15. [Test plan](#15-test-plan)
16. [Open items (read-only queries for TL to run)](#16-open-items-read-only-queries-for-tl-to-run)
17. [Risks](#17-risks)
18. [Rollback](#18-rollback)
- [Environment changes](#environment-changes)
19. [SA Review Notes](#19-sa-review-notes)
20. [QA Testing Report](#20-qa-testing-report)
21. [Commit Info](#21-commit-info)
22. [Change History](#change-history)

---

## 1. Approved scope (verbatim)

> B1a link the project · B1b one timestamped baseline · B1c reference/seed data the app needs to boot — **reference data only**, no user rows, no tokens, no business data · B1d archive the historical migrations and scripts for provenance; stop replaying them · B1e **prove it: the diff must be empty** · B1f write the forward rule: timestamped migration, never the dashboard SQL editor · B1g capture what a dump does **not** include (Auth settings, redirect allow-list, storage buckets and policies, role grants, realtime, edge functions, extensions, cron) as a checklist.

The brief adds these constraints. There is no Docker, no Supabase CLI and no `pg_dump` on this machine. The user installs the PostgreSQL 17 client tools and runs every connected command with a password prompt, so no credential ever lands in a file, an env var, the chat or a script. Risks A, B and C are as briefed. The seed holds reference data only. The checker is read-only, deterministic, provably able to fail, follows the existing checker shape, and is safe to paste into the SQL editor. The plan stays correct while other PRs keep landing migrations. Four decisions go to SA.

Three items need wording deviations. SA rules on them in section 11.

| Item | As worded | As planned | Why |
|---|---|---|---|
| B1a | Link the project, commit `project_id` | **Replaced.** No link and no `project_id` | There is no CLI to link with. `supabase-ops` forbids a project ref in tracked text. A committed link also makes a bulk `db push` at the wrong project one command away. The purpose of B1a, knowing which project you are talking to, is met by the apply's empty-target guard (section 4) and by the fingerprint |
| B1b | One timestamped baseline migration | One timestamped baseline **artefact, kept out of git**. Its sha256 and fingerprint are recorded in git | A full dump spells out every grant, which is the grant posture recorded privately, and the repo is public. A tracked dump also trips the SECURITY DEFINER guard's O-1 tripwire (section 3) |
| B1f | Timestamped migration + `db push`, never the SQL editor | Numbered migration (the existing 8-digit convention), applied to **both** environments by the existing `supabase-ops` section 4 flow. No ad-hoc SQL anywhere | `db push` stays forbidden while the history sits in `supabase/migrations/`, because it would replay all of it. The number guard forbids the timestamp form from `20261093` on. Pasting a *reviewed migration file* is the transport, not the forbidden habit |

---

## 2. Analysis summary

| Area | Fact (origin/main or the private inventory, non-private parts only) |
|---|---|
| Live schema (staging) | PostgreSQL 17.4. `public`: 199 tables, 20 views, 221 own functions (plus extension members), 103 triggers, 4 sequences, 3 enums, 368 policies, 1,085 indexes, 1,091 constraints, all owned by `postgres`. Plus schema `operator_private` (1 table) |
| Outside `public` | Trigger `create_user_settings_trigger` on `auth.users` (codified in `supabase/migrations/20261003_codify_create_user_settings_trigger.sql`). 5 storage bucket rows. Extensions `vector` and `btree_gist` installed **in `public`** |
| Not installed | `pg_graphql`, `pg_cron`, `pg_net`. 0 edge functions deployed. 0 tables in the realtime publication |
| Repo history | `supabase/migrations/`: 321 `.sql` + 3 `.md` + `__tests__/` (59 files). `supabase/SQL Scripts/`: 140 `.sql` + README. `supabase/held/`: 1 held migration (not applied, so not in the dump) |
| Apply transport today | `supabase-ops` section 4: the user pastes one reviewed migration in the SQL editor, and DO runs the pre-check and checker through `execute_sql`. `psql` and `db push` against a hosted project are forbidden (`supabase/migrations/README.md`, `.claude/agents/devops.md`) |
| Repo-wide `.sql` scanners | `supabase/__tests__/security-definer-surface.guard.test.ts` **O-1 tripwire**: every tracked or untracked `.sql` outside the three apply dirs must define **zero** SECURITY DEFINER functions. `app/__tests__/tailwind-css-escape.guard.test.ts`: every tracked text file must avoid undecodable CSS escapes |
| Checker shape | `scripts/check-*.sql`: first line `SET default_transaction_read_only = on;`, one `WITH ... SELECT`, a `VERDICT` row and then numbered rows of `check_name / result / detail`. See `scripts/check-approvals-update-policy-migration.sql` |
| Paste safety | `.claude/skills/supabase-ops/paste-safety.md`: the word "into" never appears in a pasted checker, ASCII only, LF line endings with a `.gitattributes` line for each file, no psql meta-commands |
| Operator cleanup | `public.operator_test_account_cleanup` is secret-gated by `operator_private.secrets`. It is **also** the account anonymise path: `lib/business-os/account-deletion/runAccountAnonymise.ts` and `selfServiceDeletion.ts` call it through `lib/repositories/TestAccountCleanupRepository.ts` |
| GraphQL usage | `git grep` across `lib app components hooks` finds no `graphql/v1` or `pg_graphql` reference |
| Region | Vercel production functions run in `iad1` (us-east-1). Staging Supabase is us-east-2. Vercel's function region is a project setting, shared by all environments of the one Vercel project |

No V6 pipeline, plugin, entitlements import, LLM call, API route or repository is involved. No migration is written. This slice adds no new runtime pattern. It does add one new *ops* pattern (a one-time `psql` apply), which SA must approve (D7).

---

## 3. Where the baseline lives, and what archive means (Risk C)

### 3.1 The baseline artefacts: outside git, in a private folder

The `pg_dump` archive, the rendered `schema.sql` and the seed CSVs are written to `%USERPROFILE%/agentspilot-baseline/<STAMP>/`, never under the repo. `<STAMP>` is the UTC time of the dump, for example `20261128T1500Z`. The folder sits outside OneDrive-synced folders and holds no credentials. It is kept for 30 days after production has its own backups, then archived privately. What gets **tracked** is the provenance, in `supabase/baseline/README.md`: the stamp, the source (by role), the migration high-water mark, sha256 of each artefact, the TOC entries filtered out, the PARITY KEY and the seed key.

Why not track the dump, even outside the three dirs:

1. **The grant posture recorded privately would be published.** A dump with privileges kept, which Risk A requires, carries one `GRANT` line per grant.
2. **The O-1 tripwire fails.** The dump defines every SECURITY DEFINER function in `public`, and the tripwire allows zero in any `.sql` outside the three dirs. Tracking the dump would mean adding an exemption to the guard (1 test changed) only to publish (1).
3. Provenance already exists. The history stays where it is (3.2), the dump can be re-taken from staging at any time, and once production exists it is its own source of truth.

The tracked **hand-written** fragments (`supabase/baseline/before-schema.sql`, `after-schema.sql`) define no functions at all, so the tripwire stays green.

### 3.2 Archive means "leave in place, add a README marker"

| Option | Tests changed | Also breaks |
|---|---|---|
| **A. Leave in place + README marker (chosen)** | **0** | nothing |
| B. Move to `_archive/` + guard updates | at least the 24 named whole-folder scanners in the inventory, plus most of the 59 per-migration text tests in `supabase/migrations/__tests__/` (they read their migration by path) | `scripts/check-migrations-applied.ts`, `scripts/audit-deletion-coverage.ts`, `scripts/generate-test-account-cleanup-sql.ts` (reads FKs from the migrations through `scripts/lib/migrationForeignKeys.ts`). The SECDEF guard's anti-vacuity floors of 200/80/1 |

"Archive" becomes a status, not a location. The marker goes at the top of `supabase/migrations/README.md` and `supabase/SQL Scripts/README.md`. It says that files numbered at or below the high-water mark **H** are the historical record, that they are covered by the baseline of `<STAMP>`, and that no environment is ever built by replaying them. It links to `supabase/baseline/README.md`. Every guard keeps scanning the same files and stays green. New migrations keep going in `supabase/migrations/` under the existing number guard.

**Existing tests changed: 0.** New test files: 1 (section 15). Optionally a second, the forward-rule guard in section 9 (SA decides).

The seed must **not** go in `supabase/seeds/`. That folder is test data, and `supabase-ops` section 3 says it is never applied to production.

---

## 4. The apply design and grant parity (Risk A)

### 4.1 Why a plain restore re-opens access

`pg_dump` writes each object's ACL as `GRANT`/`REVOKE` statements *relative to PostgreSQL's built-in default*: owner only for tables and sequences, owner plus `PUBLIC EXECUTE` for functions. On a Supabase project, `postgres` also has default privileges in `public` that grant the API roles (`anon`, `authenticated`, `service_role`) access to every new table, sequence and function. If those defaults are active while `psql` replays `CREATE TABLE`, each table is born with the API-role grants. The dump then only *adds* the grants the source has. It never revokes one the source lacks, because the built-in default never had it. The result: every table or function where staging deliberately has no API-role grant would come out granted in production.

### 4.2 The apply order (one `psql --single-transaction` run, so all or nothing)

> **Superseded in part (SA code review of DV-3, 2026-11-25):** rows 1 to 3 below (the fixed REVOKE list and "PUBLIC is not touched") are superseded by A-1 and by rulings 2 and 6 of that review: step 3 now empties postgres's per-schema default ACLs from the catalog and asserts the end state. Section 19, "SA code review: DV-3", and `supabase/baseline/before-schema.sql` are the record.

| # | Step | Where | Effect |
|---|---|---|---|
| 1 | **Empty-target guard** | `before-schema.sql` | A `DO` block raises, and so aborts the whole run, if `public` holds any relation or any function that is not an extension member, or if `operator_private` exists. **This is what stops the baseline ever being applied to staging.** It also raises if `pg_graphql` is installed while D2 says off |
| 2 | Create `vector` and `btree_gist` `WITH SCHEMA public` | `before-schema.sql` | Before step 3, *if* OQ-3 shows the staging extension members carry the API-role grants (they were created under the defaults). Otherwise after step 3. The version follows D8 |
| 3 | **Neutralise** `postgres`'s default privileges: `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES / SEQUENCES / FUNCTIONS FROM anon, authenticated, service_role`, plus any global (no-schema) `postgres` rows the production pre-check reports | `before-schema.sql` | The restore now runs under built-in defaults only, which is exactly `pg_dump`'s model. `PUBLIC` is **not** touched, because the dump relies on the built-in `PUBLIC EXECUTE` and emits `REVOKE ... FROM PUBLIC` wherever staging removed it |
| 4 | The rendered dump | `schema.sql` | Objects are created owner-only, then the dump's ACL pass reproduces staging's grants exactly. Its `DEFAULT ACL` entries for `postgres` then **restore** staging's default privileges, so future migrations grant the same way on both environments |
| 5 | Out-of-public pieces (section 5) | `after-schema.sql` | `auth.users` trigger, 4 bucket rows (5 until MX-7 retired `business-data-exports`; section 19, "Dev: C-1 bucket fix and the OQ-15 re-run"), `NOTIFY pgrst, 'reload schema'` |
| 6 | Seed import (section 6) | `seed-import.psql` | Data only, with no new objects, so the default-privilege state no longer matters |

The dump is rendered offline from a custom-format archive with `pg_restore --use-list`. Two kinds of TOC entry are commented out, and the change is recorded in the manifest:

- `DEFAULT ACL` entries owned by a role other than `postgres` (for example `supabase_admin`). They fail as `postgres`, and they are Supabase-managed on both sides.
- A `SCHEMA - public` creation entry, if one is present (the schema already exists).

The schema's own ACL and comment entries are kept. Nobody hand-edits `schema.sql`.

### 4.3 How the proof covers it

The checker compares ACLs as **exploded, grantor-free sets**: `aclexplode(coalesce(acl, acldefault(kind, owner)))` gives `(object, grantee, privilege, grantable)`. That works for relations (`relacl`), columns (`attacl`, which matters for the column-level token lockdown), functions (`proacl`), types (`typacl`), schemas (`nspacl`), `postgres`'s default ACLs (`pg_default_acl`) and extension-member functions. Grantor and aclitem order are deliberately ignored. A restore as `postgres` can legitimately change both without changing who can do what. A NULL ACL is expanded to its default, so "never granted" and "explicitly default" compare equal. Section 15 shows the ACL rows failing on a deliberate difference.

The production project is not reachable by the app until PROD-3 wires the Vercel Production env. A wrong ACL found by the proof has therefore never been exposed.

---

## 5. Objects outside public (Risk B)

| Object | Carried by | Proof row |
|---|---|---|
| `create_user_settings_trigger` on `auth.users`, which calls `public.create_user_settings()` | `after-schema.sql`: `CREATE TRIGGER` text taken from staging's `pg_get_triggerdef` (OQ-1). The function itself comes with the dump | P19 |
| Schema `operator_private`, table `operator_private.secrets` | The dump (`--schema=operator_private`, **schema only**). The one row is a secret hash and is **never** copied: the dump is `--schema-only`, the seed list does not name it, and a Jest assertion checks that no tracked baseline file names it in a data statement | P01, P09, P14. Post-apply check: 0 rows in production |
| 5 storage buckets (`avatars`, `website-images`, `contact-documents`, `business-data-exports`, `business-purge-snapshots`). **Superseded (Dev C-1 fix, 2026-11-29):** 4 buckets; `business-data-exports` was retired by MX-7 (migration 20261135, then deleted in the Storage dashboard) and is not carried. The C-1 guard in `before-schema.sql` still refuses on it | `after-schema.sql`: `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) ... ON CONFLICT (id) DO NOTHING`, with values read from staging (OQ-8). This is the same statement shape as the migrations that created them. Objects are not copied. **Superseded (SA code review of DV-3, ruling 2):** no `ON CONFLICT`; a conflict fails, and the rows are counted after the insert | P20 |
| Storage policies (zero on `storage.objects`, kept at zero) | Nothing to carry | P21 |
| `vector`, `btree_gist` in `public` | `before-schema.sql`, which is needed because `pg_dump --schema` emits no `CREATE EXTENSION` | P16, P17 |
| Anything else of ours in `auth`, `storage`, `realtime`, `extensions`, `vault`, `graphql_public` | OQ-1 lists it. The inventory found none beyond the trigger. Anything found gets a line in `after-schema.sql` | I7 (info: objects owned by `postgres` in managed schemas) |

The held migration `supabase/held/20260916b_purge_business_data.sql` is not applied on staging, so it is not in the dump. It stays held, and on release it is applied to **both** environments under the forward rule.

---

## 6. Reference data: the seed list

### 6.1 The 19 tables (954 rows at the DV-2 live gate, 2026-11-25; re-counted at `T_dump`)

| # | Table | Rows | Why it is needed to boot |
|---|---|---|---|
| 1 | `ai_model_pricing` | 55 | Every LLM cost calculation reads it. Retired rows are kept because the catalogue's retirement flags belong to the catalogue |
| 2 | `ais_system_config` | 59 | AIS model-routing configuration |
| 3 | `ais_scoring_weights` | 24 | AIS scoring. Serial, so `setval` |
| 4 | `ais_normalization_ranges` | 23 | AIS score normalisation |
| 5 | `pricing_config` | 23 | Credit pricing |
| 6 | `system_settings_config` | 218 (217 until 2026-11-29: `support_email`, SQL Scripts 20261139) | App settings, including Business OS model settings and database flags. `updated_by` is nulled |
| 7 | `memory_config` | 5 | Memory system configuration |
| 8 | `model_routing_config` | 3 | Model routing |
| 9 | `boost_packs` | 3 | Credit top-up catalogue. Copied as is (none active, no Stripe ids) |
| 10 | `storage_plans` | 5 | Storage quota tiers |
| 11 | `reward_config` | 3 | Reward rules (the parent of 12) |
| 12 | `reward_settings` | 1 | Reward settings. FK to `reward_config`, so it loads after it |
| 13 | `exchange_rates` | 43 | Currency labels and the admin rates page. `updated_by` is nulled. Its insert/update trigger is suppressed during load |
| 14 | `capabilities` | 11 | Capability catalogue (the parent of 15) |
| 15 | `capability_building_blocks` | 34 | FK child of `capabilities` |
| 16 | `help_articles` | 342 | Help bot content, embeddings included (124 rows) so semantic help search works on day one. Serial, so `setval` |
| 17 | `helpbot_page_contexts` | 12 | Help bot page mapping |
| 18 | `plugin_semantic_ops` | 85 | Plugin operation semantics used by agent generation |
| 19 | `website_archetypes` | 6 | Website builder templates |

**These row counts are a snapshot (SA K-2, 2026-11-29).** The authority at U4 is the seed checker's S01 to S19 at `T_dump`, recorded in the manifest, and at U5r/U5 the import's comparison with the export, never this table.

**Excluded:** `exchange_rate_history` (18 rows). It is an audit trail of staging admin edits and carries actor ids, so production's history starts at its first edit. Also excluded: `agent_templates`, `ai_model_image_pricing`, `intent_examples`, `workflow_patterns`, `global_failure_patterns` (empty, nothing to copy), `operator_private.secrets` (a secret), and every table with a user, tenant, token or business column.

**Not seed, but needed before go-live** (PROD-3/4 provisioning, listed in the B1g checklist): the first `admin_users` row (it FKs a production login that does not exist yet), production's own operator secret hash (D3), and any `system_settings_config` key that OQ-6 marks as environment-specific. Those keys are seeded with the staging value and then set through the admin UI.

### 6.2 How the traps are handled

> **Superseded in part (SA R-2 and D-1; as built in DV-4, 2026-11-25):** no trigger is disabled (the import refuses if any user trigger on a seed table fires on INSERT), six columns are nulled at the source, not "`updated_by` and any others", and the import compares the seed checker with the export's rows before it can commit. Section 19, "Dev response: DV-2, DV-4, DV-5", is the record.

| Trap | Handling |
|---|---|
| `auth.users` FK columns (`updated_by` and any others OQ-5 finds) | Nulled **at the source** in the export: `\copy (SELECT <explicit column list with NULL AS updated_by> FROM public.<t> ORDER BY <pk>) TO '<t>.csv'`. No staging user id reaches the artefact |
| Triggers on insert (`updated_at` triggers, the `exchange_rates` trigger) | `ALTER TABLE public.<t> DISABLE TRIGGER USER` before each `\copy ... FROM`, and `ENABLE TRIGGER USER` after, inside the same transaction. FK triggers stay **on**, so a wrong load order or an un-nulled auth FK fails the load instead of slipping through. Proof row P05 compares `tgenabled`, so a trigger left disabled fails parity. (`session_replication_role = replica` was rejected because it also switches off FK checks) |
| Serial `setval` (2 tables) | `SELECT setval(pg_get_serial_sequence('public.<t>', 'id'), (SELECT max(id) FROM public.<t>))` after load. The seed checker asserts that the next value cannot collide |
| Generated / identity columns | Excluded from the column lists if OQ-5 finds any |
| Consistency | The export runs inside `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, so all 19 tables come from one snapshot |
| Header drift | The import uses `\copy ... WITH (FORMAT csv, HEADER MATCH)` (PostgreSQL 15+). A column-name mismatch refuses |

Seed proof: `scripts/check-baseline-seed.sql` gives one row per table with row count and `md5` of the sorted `(to_jsonb(row) - <nulled columns>)::text`. It also prints a SEED KEY and an info row with the session `TimeZone`, which must match on both sides. The same rows on staging (at export) and production (after import) prove the copy.

---

## 7. The empty-diff checker

### 7.1 Shape

`scripts/check-schema-parity.sql`. It is read-only: first line `SET default_transaction_read_only = on;`, then one `WITH ... SELECT`, with no DML or DDL keywords outside comments. It is paste-safe: ASCII, LF, no psql meta-commands, no single-letter aliases, and the standalone word "into" appears nowhere, comments included. It reads the catalog plus `storage.buckets` configuration and never reads table data. It runs the same way through `execute_sql`, the SQL editor and `psql`.

Rows, in order. **Summary mode returns exactly 39 rows** (the header says so, and T4 pins it). Revised for SA B-2 to B-5, A-3 and A-6 (DV-1, 2026-11-23):

| Row | Content | Gate? |
|---|---|---|
| `VERDICT` | PASS when the fingerprint is *complete*: every P section has at least one line and G1 has none. **Completeness only** (SA B-3): no documented P00 values are hard-coded, so the checker is not tied to one client. FAIL on an empty project. Detail: `n pass m fail` plus the reading order | yes |
| `P00` | Deparse context: `search_path`, `TimeZone`, `DateStyle`, `IntervalStyle`, `extra_float_digits`, `quote_all_identifiers`, `standard_conforming_strings`, `bytea_output`, `server_encoding` (SA B-3 added the last two). Printed in clear, because they are session settings, not secrets | yes (completeness) |
| `P01` to `P26` | One row per section (7.2). Detail is `<n> lines, md5 <hash>` for structural sections and **`md5 <hash>` only** for the seven privilege sections (P08, P09, P10, P15, P17, P24, P25), so the output never carries a grant count (SA B-4) | yes |
| `G1` | ACL items on our relations, columns, functions and types whose grantor is not the object owner (SA A-3). Result only: detail `none` or `present`, never a count. Schema ACLs are left out on purpose: OQ-13 decides how a foreign grantor on the `public` schema ACL is handled | yes |
| `CONTEXT KEY` | md5 of P00. **Compared first.** Unequal means the comparison is **VOID**, not FAIL: re-run both sides in one client (SA B-3) | compared |
| `PARITY KEY` | md5 of the P01 to P26 hashes, in order. P00 is **not** in it. **The one value to compare** once CONTEXT KEY matches | compared |
| `I1` to `I8` | Info, never a gate and in neither key: server version; extensions in managed schemas; `pg_graphql` present or absent; I4, every default ACL outside P15 (`supabase_admin` and every other role, plus `postgres` in managed schemas), md5 only (SA A-6); event triggers; database-level and `authenticator`/`postgres` setting names (values hashed, never printed); objects owned by `postgres` in managed schemas; **I8 reconciliation counts** per schema (SA B-2, see 7.4) | no |

**Reading rule.** (1) VERDICT is PASS on both sides. (2) CONTEXT KEY equal, otherwise VOID. (3) PARITY KEY equal means the diff is empty. Unequal is a FAIL: compare the P rows to find the sections, then use lines mode privately to find the lines.

**Restated for production against staging until FU-V lands (SA ruling 2026-12-05, X-2).** Staging's vector is 0.8.0 and production's is 0.8.2, so P16 is a recorded known difference, compared by a derived key: VERDICT PASS, 39 rows, G1 none; CONTEXT KEY equal to staging's; P01 to P15 and P17 to P26 byte-equal to staging's (line counts included); P16 reads `2 lines, md5 F16'`; PARITY KEY = K'. Anything else is a FAIL, and SA rules. P17 and P26 are not part of the known difference. F16' and K' are derived by DO, read-only, with self-checks A and B (section 19, X-2). **Amended by X-6 and X-7 (SA, 2026-12-05):** P03 reads P03'' (production's own P03 after the restore: 22 CHECK constraints deparse differently, with the same meaning) and the PARITY KEY reads K'' (K' with P03 swapped for P03''), both derived by DO with self-checks A and B; I7 is empty on production and holds exactly the platform migration ledger on staging. Until FU-C lands.

A `run_mode` parameter (`'summary'`, as committed) can be switched to `'lines'`. Lines mode adds every line behind each hash, so a mismatching section can be diffed. **Lines-mode output shows the grant posture.** It goes only to the private record, never to chat or a tracked file. **DO never runs lines mode through `execute_sql`**, because its rows would land in the chat transcript (SA B-7). Only the user runs it, in the SQL editor using download as CSV (the result grid truncates), or in `psql` writing to the private folder. Setting values stay hashed even in lines mode.

**Anchors (SA B-2).** P05, P10, P15, P19, P21, P22 and P23 can legitimately have nothing to report. Each emits an anchor line built from the population it scanned (P15's are constant: `anchor | default ACL scan | public / operator_private / GLOBAL`, SA code review 3) (for example P21: one line per `storage.objects` / `storage.buckets` with its RLS flags and policy count). So a section that returned nothing at all fails VERDICT, while one with nothing to report still shows its anchor.

### 7.2 Sections (from DevOps' catalog list)

Every section covers `public` and `operator_private` and excludes extension members (`pg_depend.deptype = 'e'`), except where noted. Lines are sorted `COLLATE "C"` before hashing, so the database collation cannot change the order. No OID ever appears in a line. Identity comes from names, `regclass`/`regprocedure` text or `pg_identify_object`.

| # | Section | Line content |
|---|---|---|
Every ACL section is an **exploded, grantor-free set**, aggregated `DISTINCT`, so a privilege held from two grantors is one line and a missing revoke shows up as an extra line (SA A-7). `relacl`, `proacl`, `typacl` and `nspacl` are exploded as `coalesce(acl, acldefault(kind, owner))`. `attacl` and `defaclacl` are exploded as they are, never NULL-expanded (SA B-6). As shipped in DV-1:

| # | Section | Line content |
|---|---|---|
| P01 | Relations | schema, name, relkind, relpersistence, owner, sorted `reloptions` (carries `security_invoker`), `relrowsecurity`, `relforcerowsecurity`, plus `relreplident`, `relispartition`, the partition bound, the partition key, inheritance parents and the access method (SA B-5) |
| P02 | Columns | table, ordinal among live columns (so dropped-column gaps in staging do not count), name, `format_type`, not-null, default expression, identity, generated, collation, storage, compression, statistics target |
| P03 | Constraints | table, name, type, `pg_get_constraintdef` |
| P04 | Indexes | `pg_get_indexdef`, clustered, replica-identity flag, `indisvalid` (an index left invalid on staging comes back valid from a dump; SA code review 8) |
| P05 | Triggers | non-internal only (internal FK triggers have OID-derived names): table, name, `tgenabled`, `pg_get_triggerdef`. **Anchor:** `internal triggers not enabled: n`, because disabled FK enforcement would otherwise pass (SA B-5) |
| P06 | Views | name, kind, `md5(pg_get_viewdef(oid, true))` (views and materialized views) |
| P07 | Functions | schema, name, identity args, kind, `md5(replace(pg_get_functiondef(oid), chr(13), ''))` (aggregates hash their `pg_aggregate` row instead, chosen by `CASE`, because `pg_get_functiondef` raises on them), `prosecdef`, sorted `proconfig`, owner. **CR is stripped**, so line endings never change a hash |
| P08 | Function ACLs | exploded `proacl` (grantee, privilege, grantable; `PUBLIC` for grantee 0) |
| P09 | Relation ACLs | exploded `relacl`, with the default kind `s` for sequences and `r` otherwise |
| P10 | Column ACLs | exploded `attacl` where non-null. **Anchor:** one line per scanned schema |
| P11 | Policies | table, name, command, permissive, sorted role names, `USING` and `WITH CHECK` expressions |
| P12 | Types | **structure only**: enum labels in sort order, domains (base type, not-null, default, collation, named constraints), ranges, standalone composite types, other kinds by input/output function. The ACL lines are P24, so this count is never a privilege count (SA B-4) |
| P13 | Sequences | type, start, increment, min, max, cache, cycle, owned-by column. **Not** `last_value`, which is data |
| P14 | Schemas | **structure only**: owner, comment hash. The ACL lines are P25 (SA B-4) |
| P15 | Default ACLs of `postgres` | **our schemas plus `GLOBAL` only** (SA A-6): schema (or `GLOBAL`), object type, exploded `defaclacl`. `postgres`'s rows in managed schemas and every other role's rows (including `supabase_admin`) are I4, by hash. **Anchor:** three constant lines, so P15 stays md5-only and can be legitimately empty after a lockdown (SA code review 3) |
| P16 | Extensions in our schemas | name, version, schema, owner |
| P17 | Extension-member function ACLs in our schemas | extension, identity, exploded `proacl`. **Functions only, accepted (SA code review 9):** ACLs on extension member types (for example `vector`) are not compared |
| P18 | Comments | `pg_identify_object` type and identity + `md5` of the CR-stripped description, for every commentable object in our schemas (constraints, triggers, policies and rules found through their table). Schema comments are P14 |
| P19 | Our triggers on managed-schema tables | triggers on tables outside our schemas whose function lives in our schemas. **Anchor:** one line per `auth`, `storage`, `realtime` with present or absent |
| P20 | Storage buckets | id, name, public, size limit, sorted MIME types (configuration rows only) |
| P21 | Storage policies | as P11, for tables in `storage`. **Anchor:** one line for each of `storage.objects` and `storage.buckets`: present, RLS flags, policy count |
| P22 | Realtime publication | **Anchor:** the `supabase_realtime` line with present and its flags. Then member tables (with row filter and the column list printed as sorted column names, never attnums; SA code review 7) and member schemas |
| P23 | API-role settings | **Anchor:** one line per `anon`, `authenticated`, `service_role`: present, `rolbypassrls`, `rolinherit`, `rolcanlogin`. Then `pg_db_role_setting` for them, all databases or this one: setting name + `md5(value)` |
| P24 | Type ACLs (new, SA B-4) | exploded `typacl` of the P12 types |
| P25 | Schema ACLs (new, SA B-4) | exploded `nspacl` of our schemas |
| P26 | Object census (new, SA B-5) | per catalog, the count of objects that depend on our schemas (`pg_depend`, deptype `n`), plus every non-view rewrite rule (md5 of `pg_get_ruledef`) and every extended statistics object. An object kind that no other section models (an operator, an opclass, a collation) still moves this section |
| G1 | Grantor gate (new, SA A-3) | ACL items of P08, P09, P10 and P24 whose grantor is not the owner. Must be empty |

### 7.3 Skeleton (as reviewed by SA; superseded by the shipped file)

> **DV-1 note:** kept as the reviewed design record. The shipped `scripts/check-schema-parity.sql` differs where SA's conditions required it: P00 is out of the PARITY KEY and has its own CONTEXT KEY row, VERDICT is completeness only, ACL lines come from one `acl_items` CTE aggregated `DISTINCT`, the summary prints the lines behind each hash in lines mode instead of filtering the report away, and P24 to P26 and G1 are added. Read the shipped file, not this abridgement.

**File:** `scripts/check-schema-parity.sql` (abridged: P00, one structural, one ACL and the function section, then the summary)

```sql
SET default_transaction_read_only = on;

WITH params AS (
  SELECT 'summary'::text AS run_mode
),
our_schemas AS (
  SELECT nsp.oid AS nsp_oid, nsp.nspname
  FROM pg_namespace AS nsp
  WHERE nsp.nspname IN ('public', 'operator_private')
),
ext_member AS (
  SELECT dep.classid, dep.objid FROM pg_depend AS dep WHERE dep.deptype = 'e'
),
lines AS (
  SELECT 'P00' AS section,
         concat_ws(' | ', current_setting('search_path'), current_setting('TimeZone'),
                   current_setting('DateStyle'), current_setting('IntervalStyle'),
                   current_setting('extra_float_digits'), current_setting('quote_all_identifiers'),
                   current_setting('standard_conforming_strings')) AS line
  UNION ALL
  SELECT 'P01',
         concat_ws(' | ', sch.nspname, cls.relname, cls.relkind, cls.relpersistence,
                   pg_get_userbyid(cls.relowner), cls.relrowsecurity, cls.relforcerowsecurity,
                   array_to_string(ARRAY(SELECT opt FROM unnest(cls.reloptions) AS opt
                                         ORDER BY opt COLLATE "C"), ','))
  FROM pg_class AS cls
  JOIN our_schemas AS sch ON sch.nsp_oid = cls.relnamespace
  WHERE cls.relkind IN ('r', 'p', 'v', 'm', 'S', 'f', 'c')
    AND NOT EXISTS (SELECT 1 FROM ext_member AS em
                    WHERE em.classid = 'pg_class'::regclass AND em.objid = cls.oid)
  UNION ALL
  SELECT 'P07',
         concat_ws(' | ', sch.nspname, fn.proname, pg_get_function_identity_arguments(fn.oid),
                   fn.prokind,
                   CASE WHEN fn.prokind <> 'a'
                        THEN md5(replace(pg_get_functiondef(fn.oid), chr(13), ''))
                        ELSE 'aggregate' END,
                   fn.prosecdef,
                   array_to_string(ARRAY(SELECT cfg FROM unnest(fn.proconfig) AS cfg
                                         ORDER BY cfg COLLATE "C"), ','),
                   pg_get_userbyid(fn.proowner))
  FROM pg_proc AS fn
  JOIN our_schemas AS sch ON sch.nsp_oid = fn.pronamespace
  WHERE NOT EXISTS (SELECT 1 FROM ext_member AS em
                    WHERE em.classid = 'pg_proc'::regclass AND em.objid = fn.oid)
  UNION ALL
  SELECT 'P09',
         concat_ws(' | ', sch.nspname, cls.relname,
                   CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END,
                   acl.privilege_type, acl.is_grantable)
  FROM pg_class AS cls
  JOIN our_schemas AS sch ON sch.nsp_oid = cls.relnamespace
  CROSS JOIN LATERAL aclexplode(coalesce(cls.relacl,
               acldefault(CASE WHEN cls.relkind = 'S' THEN 's' ELSE 'r' END::"char", cls.relowner))) AS acl
  WHERE cls.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
  -- P02 to P06, P08, P10 to P23 follow the same pattern
),
sections (sort_order, section, title, must_have_items, show_count) AS (
  VALUES (100, 'P00', 'deparse context', true, false),
         (101, 'P01', 'relations', true, true),
         (107, 'P07', 'functions', true, true),
         (109, 'P09', 'relation ACLs', true, false)
),
summary AS (
  SELECT sec.sort_order, sec.section, sec.title, sec.must_have_items, sec.show_count,
         count(lines.line) AS items,
         md5(coalesce(string_agg(lines.line, chr(10) ORDER BY lines.line COLLATE "C"), '')) AS fingerprint
  FROM sections AS sec
  LEFT JOIN lines ON lines.section = sec.section
  GROUP BY sec.sort_order, sec.section, sec.title, sec.must_have_items, sec.show_count
)
SELECT report.check_name, report.result, report.detail
FROM (
  SELECT 0 AS sort_order, 'VERDICT' AS check_name,
         CASE WHEN EXISTS (SELECT 1 FROM summary WHERE summary.must_have_items AND summary.items = 0)
              THEN 'FAIL' ELSE 'PASS' END AS result,
         'fingerprint complete; compare PARITY KEY across projects' AS detail
  UNION ALL
  SELECT summary.sort_order, summary.section || ' ' || summary.title,
         CASE WHEN summary.must_have_items AND summary.items = 0 THEN 'FAIL' ELSE 'PASS' END,
         CASE WHEN summary.show_count THEN summary.items || ' items, ' ELSE '' END
           || 'md5 ' || summary.fingerprint
  FROM summary
  UNION ALL
  SELECT 900, 'PARITY KEY', 'INFO',
         md5(string_agg(summary.fingerprint, ',' ORDER BY summary.sort_order))
  FROM summary
) AS report
CROSS JOIN params
WHERE params.run_mode = 'summary'
ORDER BY report.sort_order;
```

*(Abridgement ends. In the shipped file, lines mode is one more branch of the report CTE gated on `params.run_mode = 'lines'`, so summary rows always print and lines are added after them. The header states the exact row count, 39. Under `supabase-ops` section 1, returning fewer rows than that is a failed check.)*

### 7.4 How it is proven able to fail (revised for SA B-1, B-2, A-7)

| # | Run | Where, who | Expected |
|---|---|---|---|
| F1 | Empty production project, after U2b and before the apply | DO through `execute_sql`, summary mode (or the user in the SQL editor, if OQ-10 says MCP cannot see it) | `VERDICT FAIL`: the structural sections have no lines. This is the `supabase-ops` 2b state, and the proof that the completeness gate can fail |
| F2 | Staging, run 1 then run 2, at least 10 minutes apart with no apply between | DO, same client both times | Every row byte-identical: **determinism**. Then the **reconciliation** below (SA B-2) |
| F3 | Staging, via the other client (user, SQL editor) | user | Identical when CONTEXT KEY matches. If CONTEXT KEY differs the comparison is VOID, which is why the comparison of record always uses one client on both sides |
| F4 | Production after the apply | DO | CONTEXT KEY first, then every P row and the PARITY KEY equal staging's at `T_dump` (or live staging after a catch-up, section 8.4). **Until FU-V lands, read by the restated rule of SA ruling 2026-12-05, X-2 (section 7.1):** P01 to P15 and P17 to P26 byte-equal, P16 reads `2 lines, md5 F16'`, PARITY KEY = K'; after a catch-up, K' is recomputed from live staging's fingerprints |
| F5 | **Deliberate differences**: one `psql` run of `supabase/baseline/prove-checker-can-fail.psql` on production after U5 and before PROD-3 sends it traffic | user | Last row `PROOF PASS` (table below). Nothing is ever committed |
| F6 | Seed checker: D5, an `UPDATE` appending text to one `website_archetypes` row inside a savepoint | user | Only that table's seed row and the SEED KEY change. Added with DV-2 / DV-5, not in DV-1 |

**How F5 runs.** One transaction (`BEGIN READ WRITE`) that ends in `ROLLBACK`. It opens with `SET client_min_messages = error` (no server notice naming an object reaches `proof.log`), then a **staging guard**: a `DO` block with no exception handler that refuses any project with a row in `auth.users`, so **U6 must run before the first production login**. Then `SET LOCAL lock_timeout = '3s'`, so no step holds a lock while queued behind a long query (SA code review 1, 11). BASE runs the checker and must be VERDICT PASS with 39 rows. Each step then opens a savepoint, makes **one** deliberate difference in a `DO` block, runs the checker (through `prove-checker-step.psql`, which writes the summary rows to a scratch CSV in the private folder and loads them back in a temp table), compares every row with BASE and rolls the savepoint back. POST checks that the rollbacks left nothing, the transaction is rolled back, and AFTER checks the BASE keys again in a fresh transaction that is also rolled back. **Each step picks its target from the catalog at run time**, so the tracked file names no object of ours and never pairs an object with a role (SA B-1). Each step prints `PROVEN` (every must-change row changed and nothing unexpected moved), `FAIL`, `NOT RUN` (no candidate, or, only on a step whose `may_refuse` is true, the platform refused with 42501, 0A000, 55000, 55006 or 42809, for SA to rule on) or `SCRIPT ERROR` (any other error, including a refusal on a step not marked `may_refuse`: the script is wrong, fix and re-run; SA code review 4). Information rows may move in any step except D07b, POST and AFTER. The log carries codes, hashes and states only.

**One deliberate difference per section (SA B-1).** "Must change" always also needs the row to differ from BASE. Seven steps **add** a grant staging lacks, the real Risk A direction (SA A-7): D08b, D09b, D10, D15, D17, D24, D25.

| Step | Section | Deliberate difference (target chosen at run time) | Must change | May also change |
|---|---|---|---|---|
| D00 | P00 | `TimeZone` set to a zone other than the current one | P00, CONTEXT KEY | any (P00 is what makes the rest comparable) |
| D01 | P01 | `FORCE ROW LEVEL SECURITY` on the first owned table without it | P01, PARITY KEY | - |
| D02 | P02 | `DROP DEFAULT` on the first owned column with a plain (non-`nextval`) default | P02, PARITY KEY | - |
| D03 | P03 | `ADD CONSTRAINT ... CHECK (true) NOT VALID` on the first owned table | P03, PARITY KEY | P26 |
| D04 | P04 | `CREATE INDEX` on the first owned indexable column | P04, PARITY KEY | P26 |
| D05 | P05 | `DISABLE TRIGGER` on the first enabled non-internal trigger | P05, PARITY KEY | - |
| D06 | P06 | `CREATE OR REPLACE VIEW` with the same definition wrapped in a subquery and the same options | P06, PARITY KEY | P01 |
| D07 | P07 | `ALTER FUNCTION ... SET search_path = pg_catalog` | P07, PARITY KEY | - |
| D07b | P07 | the first multi-line plpgsql function re-created from its own definition with **CRLF** line endings | **nothing**, strictly (proves CR stripping) | - |
| D08 | P08 | `REVOKE` one API-role privilege on one function | P08, PARITY KEY | - |
| D08b | P08 | `GRANT EXECUTE` on a function to an API role it lacks | P08, PARITY KEY | - |
| D09 | P09 | `REVOKE` one API-role privilege on one table | P09, PARITY KEY | - |
| D09b | P09 | `GRANT` a table privilege an API role lacks (a missing revoke) | P09, PARITY KEY | - |
| D10 | P10 | `GRANT SELECT (column)` to an API role | P10, PARITY KEY | - |
| D11 | P11 | `ALTER POLICY ... TO` a different role list | P11, PARITY KEY | - |
| D12 | P12 | `ALTER TYPE ... ADD VALUE` on one enum | P12, PARITY KEY | - |
| D13 | P13 | `ALTER SEQUENCE ... CACHE` + 1 on the first owned **non-identity** sequence (SA code review 10) | P13, PARITY KEY | - |
| D14 | P14 | `COMMENT ON SCHEMA` | P14, PARITY KEY | - |
| D15 | P15 | `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA ... GRANT SELECT ON TABLES` to an API role it lacks | P15, PARITY KEY | - |
| D16 | P16 | `CREATE EXTENSION` of one uninstalled trusted extension in one of our schemas | P16, PARITY KEY | P17, P18 (the extension comment; SA code review 2), P26 |
| D17 | P17 | `GRANT EXECUTE` on one extension member function to an API role it lacks | P17, PARITY KEY | - |
| D18 | P18 | `COMMENT ON TABLE` | P18, PARITY KEY | - |
| D19 | P19 | a never-firing `CREATE TRIGGER ... WHEN (false)` beside our trigger on the managed table, using the same function | P19, PARITY KEY | - |
| D20 | P20 | `UPDATE` one bucket's size limit (SA R-4: never a delete) | P20, PARITY KEY | - |
| D21 | P21 | a restrictive deny-all `CREATE POLICY` on `storage.objects` | P21, PARITY KEY | - |
| D22 | P22 | `ALTER PUBLICATION supabase_realtime ADD TABLE` | P22, PARITY KEY | - |
| D23 | P23 | `ALTER ROLE <API role> SET statement_timeout` | P23, PARITY KEY | - |
| D24 | P24 | `GRANT USAGE ON TYPE` to an API role it lacks | P24, PARITY KEY | - |
| D25 | P25 | `GRANT CREATE ON SCHEMA` to an API role it lacks | P25, PARITY KEY | - |
| D26 | P26 | `CREATE COLLATION ... FROM "C"`, a kind no other section models | P26, PARITY KEY | - |
| DG1 | G1 | the owner grants SELECT with grant option to one API role, which (by `SET ROLE`) grants it on to another | G1, VERDICT | P09, PARITY KEY |
| POST | all | nothing, after every savepoint rollback | **nothing**, strictly | - |
| AFTER | all | nothing, in a fresh transaction after the `ROLLBACK` | CONTEXT KEY and PARITY KEY equal BASE, 39 rows | - |

**Stated reasons, for SA to rule on:**
- **The P05 anchor (`internal triggers not enabled`) cannot be made to differ.** Disabling an internal constraint trigger needs a superuser, and `postgres` is not one. The rest of P05 is proven by D05. The anchor is still in the P05 hash, and F2's reconciliation checks the trigger count.
- **The VERDICT completeness gate** is proven by F1 (an empty project), not inside F5. Its G1 half is proven by DG1.
- **Steps that may be NOT RUN on a platform refusal:** D16 (extension allow-list), D17 (if `postgres` neither owns the members nor holds a grant option), D19 (needs the TRIGGER privilege on the managed table; disabling the existing trigger needs ownership, which `postgres` lacks), D20 (if a storage trigger refuses the update, per SA R-4), D21 (storage policy creation), D22 (publication ownership), D23 (`ALTER ROLE` privilege), DG1 (needs `SET ROLE` to an API role). These eight are exactly the rows with `may_refuse` true, pinned by T13. Each refusal prints its SQLSTATE; a step that finds no candidate object prints its no-candidate reason instead, because no statement was attempted (SA ruling 2026-12-06, U6 D17). The proof's last row is then `PASS, NOT RUN steps go to SA`.

**Reconciliation at F2 (SA B-2).** The structural counts are reconciled against DevOps' independently measured inventory. I8 is computed through the **same filters** as the sections, so a match also proves the filters.

| Inventory measure (section 2) | Checker field to compare |
|---|---|
| `public`: 199 tables | I8 `public: tables` (`operator_private: tables` is the 1 table there) |
| 20 views | I8 `public: views` + `matviews` |
| 221 own functions | I8 `public: functions` (extension members are excluded on both sides) |
| 103 triggers | I8 `public: triggers` |
| 4 sequences | I8 `public: sequences` |
| 3 enums | I8 `public: enums` |
| 368 policies | I8 `public: policies` |
| 1,085 indexes | I8 `public: indexes` |
| 1,091 constraints | I8 `public: constraints` |

The rule: each pair equal is a match. A pair that differs is explained by DO (for example the inventory query counted partitions or extension members differently) and recorded in the private record as match or mismatch with the reason. An unexplained mismatch goes to SA before the dump. DO also checks that the P rows agree with I8 on every run: P01 lines = the sum of the I8 relation kinds over both schemas, P03 = constraints, P04 = indexes, P05 = triggers + 1 anchor, P11 = policies, P13 = sequences. **The privilege sections print no count and are not reconciled in chat.** The user reconciles them privately, from a lines-mode CSV in the private folder against the private inventory, and records match or mismatch there only (SA B-7).

---

## 8. Timing while migrations keep landing

1. **The forward rule starts at `T_dump`, not at cutover.** From the moment of the dump, every migration applied to staging is also applied to production through the section 4 flow, the same day. That keeps the plan correct without re-dumping.
2. **The freeze is short and the user controls it.** The user is the only person who applies migrations. They do not paste one between the staging fingerprint (F2 run 2) and the dump (U3), which happen in the same sitting. DO announces the sitting in the coordination file so parallel sessions hold their applies for that hour.
3. **The high-water mark H** is the highest migration number whose checker passes on staging at `T_dump` (OQ-12). The manifest also lists any migration that was applied on staging before its PR merged (allowed by the `supabase-ops` timing test). Those are already in the dump and must never be applied to production a second time. Their pre-checks would refuse anyway.
4. **Catch-up before the proof.** If migrations land between `T_dump` and the production apply, they are applied to production right after the baseline, in number order. F4 is then compared against **live** staging rather than the `T_dump` key.
5. **Re-check points:** after the apply (F4), after every later migration pair, and once more as a PROD-4 cutover gate.
6. **When to dump:** as late as the 12-01 deadline allows, after PROD-1 (due 11-27, code only, no migrations). The target is 11-28 to 11-30. A re-dump is needed only if the rollback in section 18 is used.

---

## 9. The forward rule (B1f)

This text goes at the top of `supabase/migrations/README.md`. `supabase/SQL Scripts/README.md` gets a short pointer to it.

1. Every schema change is a numbered migration in `supabase/migrations/`, with its rollback in `supabase/SQL Scripts/`, a pre-check and a checker. That covers tables, columns, indexes, functions, triggers, policies, grants, default privileges, extensions, bucket configuration and publication membership.
2. It is applied to **staging, then production**, each through `supabase-ops` section 4 and each with its checker. It is not done until both are applied. The change record names both environments by role.
3. After every production apply, `scripts/check-schema-parity.sql` runs on both, and the PARITY KEYs must match. A mismatch stops the next apply until SA rules.
   **Note for DV-6's README text, until FU-V lands (SA ruling 2026-12-05, X-2 and X-4):** staging has vector 0.8.0 and production 0.8.2, a recorded known difference. Until then "must match" means: P01 to P15 and P17 to P26 byte-equal (line counts included), P16 reads `2 lines, md5 F16'`, and PARITY KEY = K', with VERDICT PASS, 39 rows, G1 none and CONTEXT KEY equal. Anything else is a FAIL, and SA rules. Never `ALTER EXTENSION vector UPDATE` on either environment alone, and ignore dashboard update prompts. Any new migration that uses vector must work on 0.8.0. FU-V (staging image upgrade, then one `ALTER EXTENSION vector UPDATE TO '0.8.2'` migration on both) retires the known difference, and this clause is then dropped.
4. **Never ad-hoc SQL**: not in the SQL editor, the Table editor, the Storage settings, the Extensions toggle, the Realtime toggle or the Database roles page. Pasting a *reviewed migration file* is the transport and is not an exception to this rule.
5. `supabase/SQL Scripts/` takes rollbacks only from H on. No new hand-run scripts.
6. Edits to reference data (prices, settings) are admin operations, not migrations, and are expected to diverge between environments. The parity check covers schema only.
7. `supabase db push`, `db execute`, `migration up` and ad-hoc `psql` against a hosted project stay forbidden. The one sanctioned `psql` use is the baseline apply and proof against an **empty** project (D7).

Optional guard (SA decides, D9): a new `supabase/__tests__/forwardRule.guard.test.ts`. It requires that every `supabase/SQL Scripts/` file numbered above H ends in `_rollback.sql` and has a matching migration, and that the README marker names H. It is pure fs, runs in milliseconds, and a fixture proves it can fail. No existing test changes.

---

## 10. What a dump does not carry (B1g checklist)

This becomes `supabase/baseline/PROVISIONING_CHECKLIST.md` (tracked). It holds **setting names and the rule only**. The per-environment values go in the private record.

| Area | Setting | Rule for production | Who |
|---|---|---|---|
| Project | Region | Per D1 | user (at creation) |
| Project | Postgres version | The newest 17.x offered. Never 18 | user |
| Project | Plan tier, compute, backups, PITR, spend cap | Per the strategy doc's production requirements | user |
| Project | DB password | Generated, stored in the password manager only | user |
| Database | SSL enforcement, network restrictions, pooler mode, IPv4 add-on | SSL enforced. Session pooler on 5432 is what the commands use | user |
| Database | Extensions | Exactly staging's set (P16, I2). `pg_graphql` per D2. `pg_cron`/`pg_net` stay off | user, DO verifies |
| Data API | Exposed schemas, extra search path, max rows | Equal to staging. `operator_private` never exposed | user reads both |
| Auth | Site URL, redirect allow-list | **Environment-specific**: production domains only, never copied (PROD-3) | user |
| Auth | Email provider, confirm email, sign-up open or closed | Equal to staging's intent (invite-only sign-up) | user |
| Auth | Google sign-in client and callback | The sign-in client, with the production callback added (PROD-EXT) | user |
| Auth | Anonymous sign-ins, manual linking | Equal to staging | user |
| Auth | Email templates, custom SMTP, email rate limits | Equal to staging | user |
| Auth | OTP expiry | 1 hour or less | user |
| Auth | Leaked-password protection | On | user |
| Auth | Password rules, CAPTCHA, MFA, session settings, Auth hooks | Equal to staging, or stricter | user |
| Auth | JWT expiry, signing key type, API key family | Same family as staging, so the env var names the code reads do not change | user |
| Storage | Global size limit, image transformations, S3 protocol | Equal to staging | user |
| Storage | Buckets and policies | Carried by `after-schema.sql` (P20, P21) | Dev / user |
| Roles | Role grants, default privileges | Carried by the dump (P08 to P15) | proof |
| Roles | Per-role and database-level settings | P23 / I6 compared. Fix a difference by migration, or by dashboard if it is managed | DO |
| Realtime | Publication membership, realtime settings | 0 tables, equal to staging (P22) | proof / user |
| Edge functions | `supabase/functions/run-scheduled-agents` | **Not deployed** (it is not deployed on staging either) | none |
| Cron, webhooks, vault | pg_cron jobs, database webhooks, vault secrets | None on staging (OQ-8 confirms vault). Vercel crons drive jobs | DO verifies |
| Integrations | Vercel integration env sync, log drains | No auto env sync (PROD-1a hands env changes to DO) | user |
| Bootstrap (not seed) | First `admin_users` row; production operator secret and its hash; environment-specific settings keys | PROD-3/4, each by its own reviewed procedure | user |

---

## 11. Decisions for SA

| # | Decision | Recommendation | Why |
|---|---|---|---|
| **D1** | Production region | **Create the production project in us-east-1**, paired with Vercel `iad1` | A project's region is fixed at creation. Vercel's function region is shared by every environment of the one Vercel project, so only one of the two databases can sit next to the functions, and production should be that one. Moving functions to us-east-2 instead would move production off Vercel's default region to favour staging |
| **D2** | `pg_graphql` in production | **Off** | Staging has it off, so "on" breaks the empty diff unless it is also enabled on staging by migration. No code calls `/graphql/v1`. Off also means less of the schema is exposed. It is turned off from the dashboard before the apply, and the empty-target guard refuses if it is present. Turning it on later is a migration applied to both |
| **D3** | Keep or drop `operator_private` and `public.operator_*` | **Keep, schema only** | The name says "test account", but the same function is the account **anonymise** engine for self-service and admin deletion. Dropping it breaks account deletion in production. The staging secret row is never copied. Production gets its own secret and hash (bootstrap row in section 10). Until then the function refuses with 42501, so it fails closed |
| **D4** | The 145 mutable-`search_path` functions | **Later (HARDEN), as migrations applied to both** | PROD-2 is a faithful copy proven by an empty diff, and changing them in the baseline alone breaks that. A blanket `search_path = ''` breaks functions whose bodies name tables unqualified, which is the S11.1 trap, so each function needs review. For the advisor gate on the new project, the bar is "no finding that staging does not also have", not zero |
| D5 | Baseline tracked or not | **Not tracked.** Sha256, fingerprint and procedure tracked | Section 3.1: the grant posture would be published, and the O-1 tripwire would fail |
| D6 | B1a link | **Replaced** by the empty-target guard and the fingerprint | Section 1 |
| D7 | `psql` exception | **One-time, user-executed, against the empty production project only**: the apply (U5) and the proof (U6). `pg_dump` and the seed export are read-only against staging. Rules elsewhere unchanged | The dump is over 1 MB and carries psql-only `\restrict` lines, so the SQL editor cannot run it. The empty-target guard makes a wrong-project apply refuse |
| D8 | Extension versions (**amended 2026-11-24 by SA R-8 in section 19: pin `vector` 0.8.0 and `btree_gist` 1.7. Superseded by SA ruling 2026-12-05 (section 19, X-4): its "use them if equal" branch is forced. Production takes the platform default, asserted at vector 0.8.2 and btree_gist 1.7, and staging's vector 0.8.0 is a recorded known difference until FU-V**) | Read the new project's default versions (OQ-4). **If they equal staging's, use them. If newer, apply `ALTER EXTENSION ... UPDATE` to staging as a numbered migration before the dump**, so the diff stays empty | Pinning an old version usually fails, because packages ship only the newest base install script. Accepting a mismatch would make "empty diff" carry an exception |
| D9 | Forward-rule guard test | Add it (section 9) | It is cheap, and it stops the SQL Scripts habit coming back |

---

## 12. User commands, step by step

All commands are for **PowerShell**. Paths are written with forward slashes (the Tailwind escape guard reads tracked docs). Placeholders come from the dashboard: **Connect, Session pooler** for each project. `<HOST>` is the pooler host and `<USER>` is the pooler user (`postgres.<project ref>`). Use port 5432. Never use the transaction pooler on 6543. `-W` always prompts for the password. Never put a password in a URL, `PGPASSWORD` or a pgpass file. `<REPO>` is a **clean worktree of `origin/main`** after PROD-2a merges, created by RM. Do not use the everyday checkout.

| Step | Run once, in one PowerShell window |
|---|---|
| U1 setup | `$env:Path = "C:/Program Files/PostgreSQL/17/bin;" + $env:Path; pg_dump --version; psql --version`. Both must print the same 17.x (17.6 or later, for `\restrict`) |
| U2 folder | `$B = "$env:USERPROFILE/agentspilot-baseline/<STAMP>"; New-Item -ItemType Directory -Force $B` |
| U3a dump (staging, read-only) | `pg_dump -h <STAGING_HOST> -p 5432 -U <STAGING_USER> -d "dbname=postgres sslmode=require" -W --schema-only --schema=public --schema=operator_private --no-publications --no-subscriptions --no-security-labels --no-tablespaces --quote-all-identifiers --format=custom --file="$B/schema.dump"` |
| U3b list (offline) | `pg_restore --list "$B/schema.dump" \| Out-File -Encoding ascii "$B/schema.list"` |
| U3c filter (offline) | `Get-Content "$B/schema.list" \| ForEach-Object { if (($_ -match ' DEFAULT ACL ' -and $_ -notmatch ' postgres$') -or $_ -match ' SCHEMA - public ') { ';' + $_ } else { $_ } } \| Out-File -Encoding ascii "$B/schema.filtered.list"` |
| U3d render (offline) | `pg_restore --no-owner --use-list="$B/schema.filtered.list" --file="$B/schema.sql" "$B/schema.dump"` |
| U3e hashes | `Get-FileHash -Algorithm SHA256 "$B/schema.dump","$B/schema.sql" \| Format-List` |
| U4 seed export (staging, read-only) | `Set-Location $B; psql -h <STAGING_HOST> -p 5432 -U <STAGING_USER> -d "dbname=postgres sslmode=require" -W -v ON_ERROR_STOP=1 -f "<REPO>/supabase/baseline/seed-export.psql"` |
| U5 apply (production, empty) | `Set-Location $B; psql -h <PROD_HOST> -p 5432 -U <PROD_USER> -d "dbname=postgres sslmode=require" -W --single-transaction -v ON_ERROR_STOP=1 -f "<REPO>/supabase/baseline/before-schema.sql" -f "$B/schema.sql" -f "<REPO>/supabase/baseline/after-schema.sql" -f "<REPO>/supabase/baseline/seed-import.psql" 2>&1 \| Tee-Object "$B/apply.log"` |
| U6 proof (production, never commits) | `Set-Location $B; psql -X -h <PROD_HOST> -p 5432 -U <PROD_USER> -d "dbname=postgres sslmode=require" -W -v ON_ERROR_STOP=1 -f "<REPO>/supabase/baseline/prove-checker-can-fail.psql" 2>&1 \| Tee-Object "$B/proof.log"`. `Set-Location $B` matters: the proof writes its scratch file `parity-proof-run.csv` (summary rows only) to the current folder, which must be the private folder, never the repo. **U6 must run before the first production login:** its opening guard refuses any project with a row in `auth.users` (SA code review 1) |

After U3e, DO or Dev runs structural counts on `schema.sql` locally (e.g. `Select-String -Path "$B/schema.sql" -Pattern '^CREATE TABLE' \| Measure-Object`, and the same for functions, policies and triggers). They are compared with the inventory, and no `COPY` or `INSERT` may be present. Counts only. Nothing from the file is copied anywhere. If U5 errors, nothing was applied: read the error, fix the cause (the filter or a header line), and re-run U5.

---

## 13. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `scripts/check-schema-parity.sql` | create ✅ DV-1 | The empty-diff checker (section 7) |
| `scripts/check-baseline-seed.sql` | create ✅ DV-2 (awaiting SA code review) | Seed proof (section 6.2): 25 rows, VERDICT, S00 context, S01 to S19 one per seed table, S20 initialisation row, S21 serial sequences, CONTEXT KEY, SEED KEY |
| `supabase/baseline/README.md` | create ✅ DV-10 (2026-12-13) | The provenance manifest: stamp, source by role, H, sha256 values, TOC filter, keys, the extension condition, known differences and follow-ups, post-dump migrations, artefact handling, the D7, D-6 and Q1 notes. Commands stay in section 12 and the private runbook |
| `supabase/baseline/PROVISIONING_CHECKLIST.md` | create ✅ DV-6 (2026-12-13) | B1g (section 10) |
| `supabase/baseline/before-schema.sql` | create ✅ DV-3 (awaiting SA code review) | Savepoint precondition, empty-target guard (C-1, R-6), extensions at the platform default, asserted 0.8.2 / 1.7 (R-8 as revised by SA ruling 2026-12-05; sha256 `28cf7544...055e`, was `d3731e3f...e0d3`), default-privilege neutralisation with the end-state assertion (A-1) |
| `supabase/baseline/after-schema.sql` | create ✅ DV-3 (awaiting SA code review) | Savepoint precondition, `auth.users` trigger, 4 buckets (5 until the C-1 fix of 2026-11-29), the `bos_cron_run_recording` initialisation row (OQ-15 class b), the global default-ACL (A-2) and materialized-view assertions, PostgREST reload |
| `supabase/baseline/seed-export.psql` | create ✅ DV-4 (awaiting SA code review) | Staging only, never in a U5r/U5 file list. One read-only repeatable-read snapshot: guard, `\copy` of the 19 tables (FK columns nulled at source, `admin_users` key emptied), the seed checker's rows to `seed-check-export.csv` |
| `supabase/baseline/seed-import.psql` | create ✅ DV-4 (awaiting SA code review) | U5 file 4 of 4. Savepoint, guard, `\copy ... FROM` with HEADER MATCH (no trigger disabled, SA R-2), `setval`, then the seed checker compared with the export's rows: any difference refuses the apply. The REFRESH slot (DV-3 ruling 7) sits before its RELEASE |
| `supabase/baseline/prove-seed-checker-can-fail.psql` | create ✅ DV-5 seed half (awaiting SA code review) | F6: five rolled-back deliberate changes (E00 to E04, E01 is the workplan D5) plus POST and AFTER |
| `supabase/baseline/prove-seed-checker-step.psql` | create ✅ DV-5 seed half | The step F6 repeats: run the seed checker, load its rows, compare with BASE |
| `supabase/baseline/prove-checker-can-fail.psql` | create ✅ DV-1 (parity part) | F5: one deliberate difference per section, all rolled back (section 7.4). The seed difference (F6, D5) is added with DV-2 / DV-5 |
| `supabase/baseline/prove-checker-step.psql` | create ✅ DV-1 | The step F5 repeats: run the checker, load its summary rows, compare with BASE |
| `scripts/__tests__/schemaParityBaseline.test.ts` | create ✅ DV-1 (checker and proof part); DV-3 and DV-2/DV-4/DV-5 rows added | Text test (section 15). DV-2 to DV-5 add T8, T18 to T21 and 100 mutations |
| `supabase/__tests__/forwardRule.guard.test.ts` | create ✅ DV-8 D9 part (2026-12-13) | Forward-rule guard: frozen list of rule-breaking SQL Scripts by equality, stem-paired rollbacks, README H check |
| `supabase/migrations/README.md` | modify ✅ DV-6 (2026-12-13) | Baseline marker + forward rule at the top |
| `supabase/SQL Scripts/README.md` | modify ✅ DV-6 (2026-12-13) | Baseline marker + "rollbacks only" + the 20261139 note |
| `.gitattributes` | modify | `text eol=lf` line for each new `.sql` and `.psql` file (paste-safety rule 3) |
| `.claude/skills/supabase-ops/SKILL.md` | modify (DO) | Section 3: a `supabase/baseline/` row. Section 4: step 7b, the parity re-check after every production apply |

No runtime code, migration, route or repository. `supabase/**` counts as a deploying change in `.github/ci/non-deploying-change.sh`, so the PR runs the full build. It has no runtime effect.

---

## 14. Task list, by owner

### SA
- ✅ SA-1 Review this workplan; rule on D1 to D9. Approved with conditions (section 19), plus the 2026-11-24 addendum R-6 to R-10.
- ✅ SA-2 Code review of PROD-2a (above all the ACL sections, the empty-target guard and the TOC filter). DV-1 part done 2026-11-23: Fix Required, then re-reviewed the same day and **approved for QA** (section 19). **Done:** the PROD-2a code reviews are in section 19 (DV-1 to DV-5, the C-1 fix, X-5, the seed JSON null, the close-out).
- ✅ SA-3 Rule on any P-row mismatch in F4 (fix-forward or rollback, section 18). **Done:** SA ruled X-6 and X-7 on the P03 and I7 differences (section 19).

### Dev (PROD-2a, after SA-1)
- ✅ DV-1 `scripts/check-schema-parity.sql`, sections P00 to P26, G1, CONTEXT KEY, PARITY KEY and I1 to I8, summary and lines modes, with SA's DV-1 conditions folded in (section 19, Dev response). Includes the parity half of DV-5 (`prove-checker-can-fail.psql` + `prove-checker-step.psql`), the three `.gitattributes` lines for these files (part of DV-7) and the checker/proof half of DV-8. **Not yet run against any database**: DO-1b is its first execution.
- ✅ DV-2 `scripts/check-baseline-seed.sql`. Code complete 2026-11-25 (Dev), sha256 `f634056a...61a1`, awaiting SA code review. Read-only, one statement, 25 rows; the R-2 and R-3 transforms; S00 context gate and CONTEXT KEY (SA B-9). Condition map: section 19, "Dev response: DV-2, DV-4, DV-5". **Done:** SA code review 2026-11-25 approved it (section 19); live gate and U4/U5 runs in section 20.
  - ✅ (2026-11-25, both runs recorded in section 20: VERDICT PASS 22/0, the second byte-identical) **Live gate (SA amendment 2): a DO-1b-style run on staging** through `execute_sql`, summary only, on this exact sha256. Pass: 25 rows, VERDICT PASS, S01 to S19 row counts equal to a same-sitting count of the 19 tables (954 on 2026-11-25), no SQL error. Then a second run, byte-identical. This is the first execution of the file.
- ✅ DV-3 (merged in PR #676, 2026-11-25; QA PASS in section 20; the live gate U5r is still owed) `before-schema.sql` / `after-schema.sql` (needs OQ-1 to OQ-4, OQ-8, OQ-9). **Note from SA code review 8:** a `--schema-only` dump creates materialized views WITH NO DATA and never refreshes them. If I8 shows `matviews` above 0, `after-schema.sql` needs a `REFRESH MATERIALIZED VIEW` for each one, or reads fail with "has not been populated".
  - ✅ 2026-11-25 code complete (Dev): both fragments, their `.gitattributes` lines (part of DV-7), and T9, T15 to T17 plus 55 mutations in `scripts/__tests__/schemaParityBaseline.test.ts` (part of DV-8). Jest 117/117; the SECURITY DEFINER guard, the Tailwind escape guard and the migration number guard stay green. Staging has no materialized view, so there is no REFRESH line; `after-schema.sql` refuses if the dump ever carries an unpopulated one. Condition map: section 19, "Dev response: DV-3".
  - ✅ SA code review 2026-11-25: approved with conditions F-1 to F-3, all done the same day (section 19). `before-schema.sql` `d3731e3f...e0d3` (unchanged), `after-schema.sql` `f4a1fdc4...61ec8`. Jest 127/127.
  - ✅ QA 2026-11-25: PASS on `d3731e3f...e0d3` / `f4a1fdc4...61ec8` (section 20). The C-1 guard block alone was also run read-only on both projects: it passed on production and refused on staging.
  - ✅ **Live gate: U5r.** These files write, so they cannot run on staging. Their first execution is the rehearsal on the empty production project. Until then their sign-off is text review plus Jest. **Done:** the U5r of record passed on 2026-12-05 (section 20).
  - ✅ 2026-12-05 (Dev, SA ruling 2026-12-05 X-5): the first U5r refused at `$extensions$`, as designed (supautils forbids the applying role a VERSION clause and installs the default). `before-schema.sql` section 3 now has no VERSION clause; the extension pins now read "default, asserted 0.8.2 / 1.7". New sha256 `28cf7544ca5f35d8e33535ccb4fec91955748452f63c9c1149e190c99df5055e` (Dev's `186e87a6...5825` plus the main session's header line 25 comment, accepted by SA), SA approved with text conditions V-1 to V-4 (applied), QA PASS. U5r re-runs in full with the seed on this sha256. **Done:** merged and used at U5.
  - ✅ 2026-11-29 C-1 fix (Dev, branch `fix/prod-2-after-schema-buckets`): staging has 4 buckets since MX-7, so `after-schema.sql` inserts and counts 4 (`business-data-exports` removed). sha256 `f4a1fdc4...61ec8` -> `028a243e...27e8`; `before-schema.sql` unchanged at `d3731e3f...e0d3`. T9 and T16 updated, 4 new mutations; parity suite 253/253. Plus the G-c OQ-15 re-run for 20261134 to 20261138 and the SQL Scripts added since. Awaiting SA code review (section 19, "Dev: C-1 bucket fix and the OQ-15 re-run"); live gate still U5r. **Done:** SA approved 2026-11-29 (K-1, K-2); used at U5.
  - ✅ SA code review 2026-11-29: approved with conditions K-1 and K-2 (workplan text only, both done 2026-11-29, no sha256 moved). **Ruling 1:** the retired `business-data-exports` id stays in the `before-schema.sql` guard, with no file change; the file stays `d3731e3f...e0d3` and its QA and 2026-11-25 guard probe stay valid. K-3 (the OQ-6 private-record line) is the main session's, before U4.
- ✅ DV-4 `seed-export.psql` / `seed-import.psql` (needs OQ-5, OQ-6). Code complete 2026-11-25 (Dev), sha256 `fdb93ecd...da82` / `0129ede5...663d`, awaiting SA code review. OQ-5, OQ-6 and OQ-15 come from the private record; no column list is hard-coded, and each guard re-checks the OQ facts it relies on at run time and refuses if one no longer holds. **Done:** SA code review 2026-11-25 approved it; the export ran at U4, the import at U5r and U5 (section 20).
  - ✅ Live gate: the export's `$guard$` block alone, read-only, on staging inside `begin isolation level repeatable read read only; ... rollback;` (it must pass) and on production (it must refuse: no seed table). The export itself is first run at U4, the import at U5r. **Done:** the export guard passed on staging at U4 and the empty-target guard refused on production at the close-out (section 20).
- ✅ DV-5 `prove-checker-can-fail.psql` (D1 to D5 objects named from `origin/main`). **Parity half:** done in DV-1 (B-1 replaced D1 to D4 with one step per section, targets chosen at run time). **Seed half (F6, the old D5):** `prove-seed-checker-can-fail.psql` + `prove-seed-checker-step.psql`, code complete 2026-11-25 (Dev). SA approved with conditions S-1 to S-3, all done (section 19); the proof is now sha256 `c166a79a...8051` after S-3, and the step is unchanged at `7c7bcc14...613d`. Live gate: run by the user on production after U5 and before the first login, in the U6 sitting (DO adds the command to the runbook). **Done:** both proofs passed at U6 (section 20).
- ✅ DV-6 READMEs, manifest template, provisioning checklist, forward-rule text. Code complete 2026-12-13 (Dev, branch `docs/prod-2-close`, uncommitted), awaiting SA and QA. `supabase/migrations/README.md`: the baseline marker (history, never replayed; production built from the baseline), the H line, and the forward rule at the top (one numbered migration, both environments through `supabase-ops` section 4, never ad-hoc SQL, `db push` / `migration up` forbidden with FU-L, the section 9 vector clause until FU-V, plus the X-6 P03''/K'' and X-7 I7 clauses until FU-C). `supabase/SQL Scripts/README.md`: the marker, the pointer to the rule, the 20261139 note. `supabase/baseline/PROVISIONING_CHECKLIST.md` (B1g): project creation plus 12 items, each with a read-only check and how production was done by role.
  - ✅ (SA C-1 review, ruling 2 (e), 2026-11-29) The D9 frozen list must include both `SQL Scripts/20261139_support_email_config.sql` and `SQL Scripts/20261139_support_email_config_rollback.sql`: neither has a migration of the same number, so the pairing rule fails either one left off. The README notes that this hand-run script was allowed only because `T_dump` had not happened; after `T_dump` the same change is a migration with a checker, applied to both projects.
- ✅ DV-7 `.gitattributes` lines. ✅ for every `.sql` / `.psql` file so far: DV-1 (3), DV-3 (2), DV-2/DV-4/DV-5 seed (5), all `eol: lf`. **Done:** this close-out adds no `.sql` or `.psql` file.
- ✅ DV-8 Jest text test (and the forward-rule guard if D9). ✅ for DV-1 to DV-5: T8 and T18 to T21 plus 100 mutations added 2026-11-25 (seed checker 23, export 26, import 35, seed proof 13, seed step 3), and 11 more for SA S-1 and S-3 (export 28, import 42, seed proof 15). Parity suite 249/249. ✅ The forward-rule guard (D9): `supabase/__tests__/forwardRule.guard.test.ts`, written 2026-12-13 (Dev); run 2026-12-13 by the main session with the migration-number, SECURITY DEFINER, Tailwind escape, entitlement SQL Scripts and parity suites: 6 suites, all green after one fixture was corrected for the filled H. Per SA's D9 redesign: the files in `supabase/SQL Scripts/` that break the rule (79, both 20261139 support-email files included) are frozen and asserted by equality, so a new hand-run script, an entry removed from the list, and a stale entry each fail. A compliant file is `<migration stem>_rollback.sql` with that exact migration. The pairing is by the whole stem, not by the number alone, because 20261139 is now also a migration (`20261139_issue_report_outbox.sql`). The README half checks the marker and that both READMEs name the same H, which must be a real migration number once filled.
- ✅ DV-9 Ship drill step 1 for touched files (2026-11-25, DV-2/DV-4/DV-5): `tsc --noEmit -p tsconfig.json` with a 12 GB heap, exit 2, 1,846 diagnostics (1,407 semantic, so the semantic pass ran), no heap or V8 trace, 0 in `schemaParityBaseline.test.ts`, which `--listFilesOnly` shows in the program. The parity suite 238/238; with the SECURITY DEFINER guard, the Tailwind escape guard, the migration number guard and the live-price guard 358/358. The Tailwind decoder run by hand on the five untracked files: 0 undecodable escapes.
- ✅ DV-10 (PROD-2b close). `supabase/baseline/README.md` written 2026-12-13 (Dev) from tracked text, and its private-record values filled the same day by the main session from the private folder (stamp, `T_dump`, H = `20261141`, artefact sha256 values, the 4 filtered TOC entries, staging's PARITY KEY, the SEED KEY, the 955 seed rows). The Dev draft covered: source and target by role, the apply and proof record, the TOC filter rule, global default ACLs "none", the checker and repo-file sha256 values (from `origin/main`, each equal to the signed value), the extension condition, X-2, X-6 and X-7 with FU-V, FU-C and FU-L, post-dump migrations derived from git, the D7, D-6 and Q1 notes. The original item: Fill the manifest: stamp, H, sha256s, PARITY KEY, SEED KEY, TOC entries filtered, post-dump migrations, "forward rule in force since". **Extension condition (SA ruling 2026-12-05, X-4, replacing R-8's):** staging's vector at `T_dump` = 0.8.0, production's asserted version = 0.8.2, and F16' and K' recorded (privately, next to staging's keys at `T_dump`).

### DevOps
- ✅ DO-1 Run OQ-1 to OQ-12 read-only on staging; write the results to the private record. Done 2026-11-23/24 (private record).
- ✅ DO-1b (2026-11-24: two runs on staging of the merged checker, sha256 `83cb77ba...fa69`, both VERDICT PASS and byte-identical; private record) **First execution of the checker (added by DV-1).** Dev had no database, so the SQL has only been checked as text. Run `scripts/check-schema-parity.sql` on **staging** in summary mode through `execute_sql`, under `supabase-ops` section 1: drop the `SET` line and wrap the rest in `begin read only; ... commit;`. Pass when it returns exactly 39 rows and every P row is PASS. G1 FAIL is not a checker defect: it means OQ-13 found a grantor other than the owner, which goes to SA. Any SQL error goes to Dev with the message only. The summary output carries hashes and structural counts and can be shared. Run this as early as possible, because DO-3 and F5 depend on it. **Never lines mode through `execute_sql`** (SA B-7).
  - **Required gate on every checker change (added after the first DO-1b).** Text-only tests cannot catch planner errors. The first DO-1b failed at plan time with SQLSTATE 42725 (`text || "char"` at two sites) while every Jest rule and both reviews were green. The new Jest rule closes that one class only. So **any** edit to `scripts/check-schema-parity.sql` is not ready for SA or QA sign-off until DO-1b has run the exact edited file on staging (39 rows, every P row PASS, G1 `none`, no SQL error), recorded with that file's sha256. A diagnostic copy does not count: the run of record is the worktree file.
  - **Re-run owed now:** on the file with the two casts and SA code review items 3, 6, 7 and 8, sha256 `bf1a7b3185bcbfcb47e1dfcbd29c6f4a22534feed0e3b078b862f6d8200971ec`. DO confirms the same sha256 before running it.
- ✅ DO-2 (2026-11-24: production pre-check done; F1 VERDICT FAIL with P01 FAIL, so the checker can fail; private record) After U2b, run the production pre-check (OQ-2, OQ-4, OQ-9 on production) and **F1**: the checker in summary mode on the empty production project. Pass when VERDICT is FAIL with at least P01 (relations) FAIL. The anchored sections (P05, P10, P19, P21 to P23) and P14, P15, P25 may be PASS on an empty project, which is expected. Record which rows were FAIL. A VERDICT PASS on an empty project means the checker cannot fail and stops PROD-2b.
- ✅ DO-3 **F2** (twice on staging, at least 10 minutes apart, same client, no apply between) right before U3, in the same sitting, after SA R-1's three migrations; announce the sitting in the coordination file. Pass when all 39 rows are byte-identical between the two runs. Then the **reconciliation** in section 7.4: each I8 count against the inventory, and the P line counts against I8. Record match or mismatch per pair in the private record. An unexplained mismatch goes to SA before the dump. **Done 2026-12-05:** F2 run twice on staging before the dump, identical (private record; section 20).
- ✅ DO-4 Structural counts on the rendered `schema.sql` (section 12). **Done 2026-12-05** (private record).
- ✅ DO-5 **F4** and the seed checker on both; compare every row. Order: VERDICT PASS on both sides, then CONTEXT KEY (unequal is VOID: re-run both through the same client), then PARITY KEY, then every P row. Record the PARITY KEY and the checker's sha256 for the manifest (G-6). Until FU-V lands, production against staging is read by the restated rule of SA ruling 2026-12-05, X-2 (section 7.1). **Done 2026-12-05:** U5 probe (1) and (2), by the restated rule (Step U5 Evidence).
- ✅ DO-5b **F5 evidence.** After the user's U6 run, read `proof.log` (codes, hashes and states only). Pass when the last row is `PROOF PASS`, or `PASS, NOT RUN steps go to SA` with every NOT RUN step listed for SA with its SQLSTATE or its no-candidate reason. Any FAIL or SCRIPT ERROR goes to Dev. Record the per-step results in section 20. **Done 2026-12-05/06:** U6 results in section 20.
- ✅ DO-6 Advisors (security + performance) on production, compared privately with staging: no finding that staging does not also have. Done 2026-12-13: security equal by lint and count (main session); performance equal by lint, count and entity except the usage-driven `unused_index`, whose production-only and staging-only names all exist as indexes on the other side (DO). Staging alone has one more finding, named in the private record and carried into FU-V.
- ✅ DO-7 Change record per `env-change-protocol` (environments by role, no posture details). Done 2026-12-13: Step U5 in Environment changes, with the close-out probes (3) to (6).
- ✅ DO-8 Update the `supabase-ops` skill (section 13). **Done 2026-12-13** in the close-out PR: section 3 gains the `supabase/baseline/` row and the rollbacks-only rule; section 4 gains step 7b, the parity re-check on both environments after an apply to either (SA E.2 (a)).

### User
- ✅ U0 Approve the PROD-2a diff (no commit before the user has seen it). **Done:** each PROD-2a slice was approved by the user before it merged (#676, #737, #738); the close-out diff goes to the user before commit.
- ✅ U1 Install the PostgreSQL 17 client tools (EDB installer, "Command Line Tools" only). Done 2026-11-24: 17.12.
- ✅ U2a Create the production project in the D1 region, with the plan and password per section 10. Done 2026-11-24 (us-east-1, PG 17.12, empty). The organisation moves from the Free plan to Pro by 2026-11-28 (backups); not blocking for PROD-2, blocking for go-live. U2b: ✅ `pg_graphql` absent; Data API exposed schemas match staging (checked 2026-11-25).
- ✅ U2c Remove the automatic-RLS event trigger and its function from the production project (SA R-6). Done 2026-11-24 and verified; record in [Environment changes](#environment-changes).
- ✅ U3 Dump, filter, render, hash (section 12). **Done 2026-12-05** (stamp `20261205T1242Z`; manifest in `supabase/baseline/README.md`).
- ✅ U4 Seed export. **Done 2026-12-05** (re-exported on the merged export; SEED KEY unchanged).
- ✅ U5 Apply. **Done 2026-12-05** (committed; Step U5).
- ✅ U6 Proof run. **Done 2026-12-05/06** (section 20).
- ✅ U7 Dashboard checklist items (section 10) that belong to PROD-2. Environment-specific ones are left to PROD-3. **Done:** U2b, U2c and the U5 probe (6) Data API check (2026-12-13). The rest is in `supabase/baseline/PROVISIONING_CHECKLIST.md`, with PROD-3's items marked there. The global Storage settings were read in the dashboard on 2026-12-13 by the main session (read-only): equal on both environments. Finding on both: the 50 MB global file size limit is below the `business-purge-snapshots` bucket's 500 MB limit (checklist item 2). The purge is not active, so there is no live impact; the fix is a user dashboard change, tracked outside PROD-2.

### QA
- ✅ QA-1 Run the Jest tests; review the F1 to F6 evidence and the row counts; record in section 20. **Done:** Jest QA passes for each code slice are in section 20; the close-out suites were run on 2026-12-13 by the main session and re-run by SA (13 of 13 for the guard); the F1 to F6 evidence is in section 20. QA's own pass on the close-out diff (the guard, the READMEs, the manifest, the checklist and DO-8): PASS on 2026-12-13, section 20, "QA: PROD-2 close-out".

---

## 15. Test plan

### Jest (Dev, in the existing gate, fs-only, milliseconds)

`scripts/__tests__/schemaParityBaseline.test.ts`:

| # | Asserts | Fails when |
|---|---|---|
| T1 ✅ | The checker starts with `SET default_transaction_read_only = on;`, holds exactly one `SET`, and no DML/DDL keyword outside comments and strings (the seed checker joins with DV-2) | A write sneaks in |
| T2 ✅ | The standalone word "into" and the SECURITY DEFINER phrase appear nowhere in the checker or the two proof files (comments included); no `CREATE FUNCTION`/`PROCEDURE`; ASCII only; no psql meta-command and no single-letter alias in the checker. **Deviation:** the raw "no CR byte" check is replaced by T3's LF pin plus line-ending-normalised reads, because a working-tree CR on a Windows checkout is a known local-versus-CI flake source | Paste safety or the O-1 tripwire broken |
| T3 ✅ | `.gitattributes` has an `eol=lf` line for every new `.sql` / `.psql` file (the three DV-1 files, the two DV-3 fragments and the five seed files). DV-4 adds: no `seed-*.csv`, proof scratch file, `.dump` or rendered `schema.*` in the repo root or `supabase/baseline/` | A file is missing one, or a seed artefact was written in the repo |
| T4 ✅ | Section codes are exactly P00 to P26, G1, I1 to I8, unique and in sort order, every one produces lines and has its block header, and the header's stated row count (39) equals VERDICT + sections + the two keys | A section is added or dropped without updating the count |
| T5 ✅ | Every `pg_get_functiondef` and every description is wrapped in `replace(..., chr(13), '')` | A hash would see line endings |
| T6 ✅ | Per catalog (SA B-6): `relacl`, `proacl`, `typacl`, `nspacl` are exploded as `coalesce(..., acldefault(...))`; `attacl` and `defaclacl` are exploded as they are; all six appear | An ACL section is dropped or NULL-handled wrongly |
| T7 ✅ | The committed `run_mode` is `'summary'`, and the header forbids lines mode through `execute_sql` (SA B-7) | Lines mode is committed |
| T8 ✅ DV-4 | `seed-export.psql` and `seed-import.psql` name exactly the 19 approved tables, in parent-before-child order; the FK-nulled columns are present; neither names `operator_private`. As built: the export's 19 `\copy` lines are reads of one table each to `seed-<table>.csv`, ordered by the pinned primary key; the five tables with nulled columns go through `jsonb_populate_record` minus exactly their columns, the other 14 are copied as they are; `system_settings_config` empties the `admin_users` key (R-3). The import's 19 loads use HEADER MATCH from each table's own file | A table is added or the secret is named |
| T18 ✅ DV-2 | The seed checker: read-only first line, one statement, no write or transaction keyword (runbook constraint b), no `client_min_messages` (constraint a), no "into", ASCII, no meta-command, no single-letter alias, no uncast `"char"` concatenation; sections S00 to S21 in order with S01 to S19 the 19 tables in load order; each table block subtracts exactly its R-2 columns; S06 empties `admin_users` (R-3); S20 counts rows and never reads content, gated at exactly one; S21 checks both serial sequences against their highest id and pins the owned-sequence list; reads no table outside the seed set; S00 holds the six B-9 settings; lines sorted `COLLATE "C"`; CONTEXT KEY is S00's hash, SEED KEY covers S01 to S19 only; the header's 25 rows equal the sections | A table, a transform, a gate or a setting is dropped, or a non-seed table is read |
| T19 ✅ DV-4 | The export: first command `\set ON_ERROR_STOP on`; exactly `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` then `ROLLBACK`; no write, COMMIT, SAVEPOINT or RELEASE; header says it is never in a U5r/U5 file list (constraint c); no `client_min_messages`; the six context pins inside the transaction before the guard; the guard has no handler and refuses on each of: not its own read-only repeatable-read transaction, a missing table or another primary key, a missing nulled column, a foreign key out of the seed set through a column it does not null, a non-jsonb settings value, a generated or identity column, a json column in a jsonb-copied table; the checker writes `seed-check-export.csv` after the last copy and before the ROLLBACK; meta-commands only `\set \pset \o \ir \copy`, and `\set` only for ON_ERROR_STOP and QUIET | The snapshot is not one read-only transaction, a staging user id can reach a file, or a guard refusal is dropped |
| T20 ✅ DV-4 | The import (with T15 and T17's rules): first SQL statement `SAVEPOINT baseline_seed_import`, last its RELEASE; no COMMIT, ROLLBACK, ABORT or START/PREPARE TRANSACTION anywhere, no top-level BEGIN or END (constraint b); no `client_min_messages` (constraint a); no IF NOT EXISTS, ON CONFLICT, OR REPLACE, exception handler, grant, role or extension change, INSERT, UPDATE, DELETE, TRUNCATE, DROP, trigger switch or `session_replication_role` (R-2); every name schema-qualified; `lock_timeout` 10 s and the six pins before the guard; the guard refuses on each of: not postgres, rows in `auth.users`, an export that is not 25 passing rows, a missing or non-empty seed table, a generated or identity column, an INSERT-firing user trigger, other owned sequences; order: export rows, guard, 19 loads, sequences, checker, comparison, REFRESH slot, RELEASE (DV-3 ruling 7); the comparison refuses on a failing run, a different context (VOID) and any differing row | The import could commit, skip, disable a trigger, load an unchecked export, or commit a seed that differs from staging |
| T21 ✅ DV-5 | The seed proof: BEGIN, ROLLBACK, BEGIN, ROLLBACK and no COMMIT; savepoints balanced; every step expected, run and summarised; the staging guard (no handler) and `lock_timeout` 3 s before the first savepoint; steps target S00, S16, S19, S20 and S21, and E01 edits a `website_archetypes` row (F6); no `setval` (a sequence change survives a rollback); no grant and no role; meta-commands as T13; `expected_rows` equals the seed checker's 25; both files run the seed checker | The proof could commit, run on staging, skip F6 or leave a sequence moved |
| T9 ✅ DV-3 | `before-schema.sql`: the guard is a `DO` block with no exception handler that refuses on every C-1 condition (not `postgres`; rows in `auth.users`; a relation, function, type or any other object of ours in `public`, extension members only excluded; `operator_private` present; `vector` or `btree_gist` installed; `pg_graphql` installed; any of our five bucket ids, since 2026-11-29 the four carried plus the retired `business-data-exports`; a trigger on `auth.users`) and on an event-trigger set other than exactly staging's six (R-6); the two `CREATE EXTENSION` lines create `vector` then `btree_gist` in `public` at the platform default, with no `VERSION` clause, and a block asserts the installed versions exactly: default, asserted 0.8.2 / 1.7 (R-8 as revised by SA ruling 2026-12-05; until then the lines pinned 0.8.0 and 1.7 with VERSION); the neutraliser reads postgres's per-schema default ACLs from the catalog and revokes them, with no fixed grant list; the end-state block refuses if postgres keeps a default-ACL row in our schemas or globally (A-1); order savepoint, guard, extensions, neutralise, end state, release, with nothing changed before the guard. Replaces "does not revoke from `PUBLIC`" (SA A-1) | The guard, a refusal, a pin or the end state is dropped; a `VERSION` clause comes back on either `CREATE EXTENSION`; the vector assertion moves off exactly 0.8.2 (to 0.8.0 or a range); the count leaves `<> 2`; the extensions refusal becomes a notice |
| T15 ✅ DV-3 | Both fragments (SA C-2): the first statement is `SAVEPOINT`, the last releases it, one of each; no `COMMIT`, `ROLLBACK`, `ABORT`, `START TRANSACTION` or `PREPARE TRANSACTION` anywhere, no `BEGIN` or `END` at the top level; no backslash (psql meta-command), `dblink` or `pg_background`; no function defined and no SECURITY DEFINER phrase (F-1); ASCII; no `IF NOT EXISTS`, `ON CONFLICT` or `OR REPLACE`; no exception handler in any `DO` block; no `GRANT`, `REVOKE` or `ALTER DEFAULT PRIVILEGES` outside the neutraliser's run-time string; no `ALTER ROLE` (R-10), no `ALTER EXTENSION` (R-8), no `DELETE`, `TRUNCATE` or `DROP` (R-4); no data statement names `operator_private`; the header says psql only | A fragment could commit, run outside one transaction, silently skip, carry a grant list or write the secret |
| T16 ✅ DV-3 | `after-schema.sql`: exactly the `auth.users` signup trigger as on staging (P19); exactly two inserts, the four buckets (five until the C-1 fix of 2026-11-29) with ids, public flags and size limits pinned, counted after the insert (P20), and the retired `business-data-exports` named in neither, and `bos_cron_run_recording` by `DEFAULT VALUES` (OQ-15 class b); the global default-ACL assertion (A-2); the unpopulated materialized-view refusal (SA code review 8); `NOTIFY pgrst` | A carried piece is dropped or a private bucket comes out public |
| T17 ✅ DV-3 | Both fragments (SA C-4): every name after `FROM`, `JOIN`, `INTO`, `UPDATE`, `ON`, `EXECUTE FUNCTION` and `MATERIALIZED VIEW` is schema-qualified, inside `DO` bodies too, because the dump empties `search_path` | A name resolves against an empty search path |
| T10 ✅ | "The audits can fail": 23 breaks of the checker (28 since R-7), 17 of the proof and 3 of the step file, each applied to the real text, each must raise its own complaint. DV-3 adds 44 breaks of `before-schema.sql` and 21 of `after-schema.sql` (45 and 24 since the C-1 fix, 2026-11-29) (after SA review F-1 and F-2). DV-2/DV-4/DV-5 add 23 of the seed checker, 26 of the export, 35 of the import, 13 of the seed proof and 3 of its step file | The test itself is vacuous |
| T11 ✅ | No privilege section prints a count (SA B-4): the `acl` kind equals the sections built in `acl_items`, each is md5-only, no block that explodes or reads ACLs holds `count(`, and only the `count` display prints a line count | A grant count reaches the output |
| T12 ✅ | Anchors (SA B-2) on P05, P10, P15, P19, P21, P22, P23; P00 holds all nine settings; CONTEXT KEY is the P00 hash; PARITY KEY covers the structure and acl sections only (SA B-3); VERDICT sorts first | "Returned nothing" looks like "nothing to report", or P00 decides the PARITY KEY |
| T13 ✅ | The proof: BEGIN, ROLLBACK, BEGIN, ROLLBACK and no COMMIT; every savepoint rolled back and released; every step expected, run and summarised; a step targets each of P00 to P26 and G1; at least one step adds a grant; no object of ours named; `expected_rows` equals the checker's 39. Added by SA code review 1, 4 and 5: the staging guard (a `DO` block with no exception handler refusing rows in `auth.users`) and `SET LOCAL lock_timeout = '3s'` both come before the first savepoint; both transactions set `client_min_messages = error`; `may_refuse` is true for exactly D16, D17, D19 to D23 and DG1, and the compare view gates NOT RUN on it; in **both** `.psql` files no COMMIT, ABORT, PREPARE TRANSACTION or COMMIT PREPARED anywhere, no END that closes no CASE, no `dblink` or `pg_background`, and only the meta-commands `\set \pset \o \ir \copy \gset` | The proof could commit, reconnect, shell out, skip a section, run on staging, hide a script error as NOT RUN, or publish an object-role pair |
| T14 ✅ | No `"char"` catalog column (named explicitly: `relkind`, `relpersistence`, `relreplident`, `prokind`, `typtype`, `defaclobjtype`, `deptype`, `contype`, `polcmd`, `tgenabled`, `attidentity`, `attgenerated`, `attstorage`, `attcompression`, `evtenabled`, `aggkind` and more) is joined with `\|\|` without `::text`, in the checker or the proof. Added after DO-1b's 42725. **It closes this one class only: text tests cannot catch planner errors, so DO-1b stays a required gate** | A query that fails at plan time ships |

Existing guards that must stay green, unchanged: the SECDEF O-1 tripwire (the new `.sql` files define no SECURITY DEFINER function), the Tailwind escape guard (forward slashes only), and the migration number guard (nothing added to `supabase/migrations/`).

### Live (recorded in section 20 with hashes only)

| # | Check | Pass |
|---|---|---|
| L1 | F1 on empty production | VERDICT FAIL |
| L2 | F2 on staging, twice | Byte-identical |
| L3 | F4 production vs staging at `T_dump` | By section 7.1's restated rule until FU-V (SA ruling 2026-12-05): P01 to P15 and P17 to P26 equal, P16 = F16', PARITY KEY = K'; row count as stated |
| L4 | F5 D1, D2, D4 | Exactly the named rows change |
| L5 | F5 D3 | Nothing changes |
| L6 | Seed checker, staging vs production; F6 | Equal; D5 changes exactly one table row |
| L7 | `operator_private.secrets` on production | 0 rows |
| L8 | Advisors | No production finding that staging lacks |
| L9 | Behavioural pair through PostgREST with the production publishable key, run by the user in their own terminal, the key entered at a prompt: one table the API roles cannot read and one they can, both chosen in the private record. Paired, per the checker-pattern lesson that an unpaired refusal cannot be told from a broken probe | Same outcomes as staging |

---

## 16. Open items (read-only queries for TL to run)

| # | Question | Needed by |
|---|---|---|
| OQ-1 | Every object of ours outside `public`/`operator_private`: relations, functions, types and policies owned by `postgres` in `auth`, `storage`, `realtime`, `extensions`, `vault`, `graphql_public` (excluding extension members). Every non-internal trigger on a managed-schema table, with `pg_get_triggerdef` | DV-3 |
| OQ-2 | `pg_default_acl` in full (role, schema, type, ACL) on staging, and on production right after creation | DV-3, DO-2 |
| OQ-3 | ACLs of `vector`/`btree_gist` member functions in `public`, grouped by grantee, against `pg_init_privs` | DV-3 (extension order) |
| OQ-4 | `pg_available_extensions.default_version` for `vector`, `btree_gist` on production | D8 |
| OQ-5 | For each of the 19 tables: columns, FKs (target table), identity/generated columns, triggers, owned sequences, primary key | DV-4 |
| OQ-6 | In `system_settings_config`, `ais_system_config`, `model_routing_config`, `memory_config`: keys whose value looks like a URL, host, email, key or project ref. **Key names and counts only, never values** | DV-4, section 10 bootstrap |
| OQ-7 | `pg_db_role_setting` names (values hashed) for the database and the API roles | P23 / I6 |
| OQ-8 | `storage.buckets` config for the 5 buckets; policy count per `storage` table; vault secret count; realtime publication tables | DV-3 |
| OQ-9 | Owner and ACL of schema `public` on staging and production (decides whether a `SCHEMA - public` TOC entry appears) | U3c |
| OQ-10 | Can the Supabase MCP see the production project once it is created? | F1 / F4 runner |
| OQ-11 | Can `postgres` run `ALTER TABLE ... DISABLE TRIGGER USER` on the seed tables (it is the owner) and `CREATE TRIGGER` on `auth.users` on a new project? Answered by U5 itself, because it fails closed | U5 |
| OQ-12 | H: the highest migration whose checker passes on staging at `T_dump`, plus any applied-but-unmerged ones | Manifest |

---

## 17. Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | **Grants differ after restore (Risk A)** | 🔴 | Default privileges neutralised during the restore and restored by the dump; P08 to P15 and P17 compare exploded ACLs; D1/D2 prove those rows can fail; no app traffic before PROD-3 |
| R2 | The baseline is applied to staging by mistake | 🔴 | Empty-target guard in step 1 of the same transaction; host typed from the production dashboard; the user confirms the project name on screen before U5 |
| R3 | Staging secret hash copied | 🔴 | `--schema-only`; not in the seed list; T8; L7 |
| R4 | The dump artefact (grant posture) leaks | 🟡 | Outside the repo and sync folders; never in chat; only hashes and counts leave the folder; lines-mode output goes to the private record only |
| R5 | A statement in the dump fails as `postgres` | 🟡 | Single transaction, so nothing half-applied; offline TOC filter for the known cases; fix and re-run |
| R6 | Extension version mismatch | 🟡 | D8. **Superseded by SA ruling 2026-12-05 (section 19, X-1, X-2, X-4):** the mismatch is real and recorded (staging vector 0.8.0, production 0.8.2). `before-schema.sql` asserts the exact reviewed default, so a moved default fails closed at U5; P16 is compared through F16' and K'; P17 and P26 are not excused. Retired by FU-V |
| R7 | A newer 17.x minor deparses differently (false FAIL) | 🟡 | P00 makes the context explicit; lines mode localises the difference; SA rules. Only our schemas are compared, never managed ones |
| R8 | Migrations land during the window | 🟡 | Section 8: the forward rule from `T_dump`, a same-day catch-up, and re-check points |
| R9 | Different clients give different P00 | 🟢 | One client on both sides for the comparison of record |
| R10 | Credential exposure | 🟢 | `-W` prompts only; no URL, env var or pgpass; commands carry host and user only |
| R11 | Something of ours outside `public` missed (Risk B) | 🟡 | OQ-1, I7, P19 to P22 |
| R12 | A trigger left disabled after the seed | 🟢 | Same transaction; P05 compares `tgenabled` |
| R13 | Time: three user sittings before 12-01 | 🟡 | PROD-2a review on 11-24 to 11-26; U1/U2 run in parallel with the review; U3 to U6 fit one sitting of about 2 hours |

---

## 18. Rollback

| Point | Rollback |
|---|---|
| U3/U4 (staging, read-only) | Nothing to undo. Delete the private folder if abandoned |
| U5 fails | Single transaction, so nothing was applied. Fix and re-run |
| U5 succeeds but F4 has a mismatch | SA rules. **Fix-forward** for a narrow, explained class (for example one missing `REVOKE`): an SA-reviewed statement list, applied by the user to production only and recorded privately, then F4 re-run. Otherwise **delete and re-create the production project** and repeat U2 to U6. That is cheap before PROD-3, because no env var or OAuth redirect points at it yet |
| U6 | Never commits; nothing to undo |
| PROD-2a PR | Revert. Docs, SQL scripts and tests only, no runtime effect |
| Forward rule | Text only. Reverting it returns to today's single-environment flow |

---

## Environment changes

Change records under the `env-change-protocol` skill, environments by role only. Values, definitions and rollback scripts live in the private record. SA G-2 asked for a record of every production-tier step. U2a, U2b and U2c are done; U5r and U5 are written ahead and their Evidence and Date fields are filled in when they run (records by DO, reviewed by SA 2026-11-25).

**OQ-10 (the MCP scope for production reads): no change needed.** The platform tools already reached the production project, so there is no record for it; DO's `begin read only` wrapper is the control on every production read.

### Step U2a: create the production Supabase project

| Field | Value |
|---|---|
| What | Created the production Supabase project: new and empty, in the D1 region, on the newest PostgreSQL 17 offered |
| Where (by role) | The Supabase organisation that holds the staging project; the new production project |
| Tier | Production or irreversible (reversible while empty: deleting the project undoes it) |
| When | Before U2b, U2c and every production read (DO-2); before U3 to U6; long before PROD-3 |
| Before-state | The organisation held the staging project and one other, paused project. No production project. A first attempt created in a different region was deleted the same day; this record is for its replacement |
| Exact action | Dashboard, New project: region per D1 (us-east-1, next to the Vercel function region), the newest 17.x offered, a generated database password stored in the password manager only. Creation options compared with staging afterwards (U2b, OQ-14) |
| How to undo | Dashboard: Project Settings, General, Delete project. Nothing is lost while it is empty and nothing points at it |
| Probe | Read-only, through the platform tools: the project is listed as healthy, in the D1 region, on engine 17; and the emptiness counts (relations and functions in `public`, rows in `auth.users`, bucket rows) are all 0. Fails on the wrong region, the wrong major version, or a project that is not empty |
| Evidence | 2026-11-24: healthy, us-east-1, PostgreSQL 17.12, empty (0 relations, 0 users, 0 buckets; one function in `public` from the automatic-RLS option, removed by U2c). Re-read 2026-11-25: healthy, 17.12, empty after U2c. The organisation's move to a paid plan (backups) is due by 2026-11-28; it blocks go-live, not PROD-2 |
| Executed by | User (dashboard); probes by the main session and DO |
| Date | 2026-11-24 |

### Step U2b: `pg_graphql` off and the Data API settings equal to staging's (D2, SA G-3)

| Field | Value |
|---|---|
| What | Confirmed the two creation-time settings that change what the database exposes: `pg_graphql` not installed (D2), and the Data API settings equal to staging's. No change was needed: both already matched |
| Where (by role) | The production Supabase project (new and empty, before U2c and U5) |
| Tier | Production or irreversible (a check; had a change been needed, a dashboard toggle) |
| When | After U2a, before DO-2 and U2c, before U5r and U5 |
| Before-state | Production: `pg_graphql` absent. Data API: exposed schemas `graphql_public` and `public`; automatic exposure of new tables on; extra search path `public, extensions`; max rows 1000; pool size automatic. Staging: the same values, with `operator_private` present and not exposed |
| Exact action | None. Had `pg_graphql` been present: Dashboard, Database, Extensions, switch it off. Had a Data API value differed: Project Settings, Data API, set it to staging's value |
| How to undo | Not applicable (no change). Turning `pg_graphql` on later is a migration applied to both environments (D2) |
| Probe | (1) Read-only: `pg_graphql` absent from the extension catalog, and the checker's I3 row reads `absent`. (2) The user compared both projects' Data API pages side by side. (3) The C-1 guard in `before-schema.sql` refuses at U5r and U5 if `pg_graphql` is installed. Each fails if the setting differs |
| Evidence | 2026-11-24: `pg_graphql` absent (I3 `absent` in F1). 2026-11-25: Data API settings equal on both projects (user's dashboard check). Follow-up owed after U5: `operator_private` will then exist on production and must stay unticked (check U5-api). Automatic exposure of new tables is on in both; turning it off goes to HARDEN, on both together |
| Executed by | User (dashboard reads); probes by the main session and DO |
| Date | 2026-11-24 and 2026-11-25 |

### Step U2c: remove the automatic-RLS event trigger from the production project (SA R-6)

| Field | Value |
|---|---|
| What | Removed the event trigger `ensure_rls` and its function `public.rls_auto_enable()`, the automatic-RLS creation option, so the production project's event triggers match staging's |
| Where (by role) | The production Supabase project (new and empty, before U5) |
| Tier | Production or irreversible (reversible: the rollback re-creates both from the captured definition) |
| When | After U2b, before U5r and U5 |
| Before-state | Seven event triggers: staging's six platform triggers plus `ensure_rls` (owner `postgres`). One function in `public`, `rls_auto_enable()`. Its event-trigger row and the md5 of `pg_get_functiondef` are in the private record |
| Exact action | R-6's SQL path: the user dropped the event trigger, then the function, as `postgres`, in the SQL editor, from a script with an opening guard that refused any project whose `public` schema held tables |
| How to undo | Re-create the function and then the event trigger from the captured definition. The rollback script is kept in the private record |
| Probe | Read-only, through `execute_sql`: (1) the event-trigger names equal staging's six exactly (`issue_graphql_placeholder`, `issue_pg_cron_access`, `issue_pg_graphql_access`, `issue_pg_net_access`, `pgrst_ddl_watch`, `pgrst_drop_watch`); (2) the function is absent; (3) the parity checker on sha256 `83cb77ba...fa69`, run before and after, moves P26 (SA R-7). Each fails while the trigger or the function is still there |
| Evidence | Done 2026-11-24. Event triggers owned by `postgres`: 0; event triggers in total: 6, and I5 equals staging's I5 byte for byte; functions in `public`: 0. P26 moved (and P07 and P08 went to FAIL, as an empty project should); the main session ruled the R-7 proof met. The C-1 guard in `before-schema.sql` re-checks the six names at U5r and U5 |
| Executed by | User (SQL editor); probes by DO |
| Date | 2026-11-24 |

### Step U5r: rehearse the full apply on the production project, rolled back (SA G-1)

| Field | Value |
|---|---|
| What | Ran the complete apply (`before-schema.sql`, the rendered dump, `after-schema.sql`, the seed import) plus the parity checker and the seed checker in one psql session inside one transaction that ends in ROLLBACK. Nothing is kept |
| Where (by role) | The production Supabase project (new and empty) |
| Tier | Production or irreversible (it writes, but only inside a transaction that is always rolled back) |
| When | After U3 and U4 of the same dump; before U5; before PROD-3 sends the project any traffic. The PROD-2a scripts it runs are merged, on their signed sha256 |
| Before-state | The production project empty: 0 relations and 0 functions in `public`, 0 users, 0 buckets, no `operator_private`, none of the three extensions, the six platform event triggers. The parity checker's PARITY KEY equals the empty-project key recorded after U2c (private record). Staging's CONTEXT KEY and PARITY KEY from F2 run 2 recorded privately |
| Exact action | The user runs the U5r command of the private runbook: psql with `-X` and `-v ON_ERROR_STOP=1`, **without** `--single-transaction`, the first command `BEGIN` and the last `ROLLBACK`. Order (SA ruling 2026-12-05, U5r run 3): the four apply files, then the seed checker straight after the seed import (so it inherits the import's own session settings), then the comparison client's session context, then the parity checker. Password by prompt only. Output to a private folder outside the repo |
| How to undo | Nothing to undo: the transaction is rolled back, and an error or a dropped connection also rolls it back. If it ever committed by mistake: the re-create path of workplan section 18 (buckets are removed in the dashboard, never by SQL, SA R-4) |
| Probe | (1) Inside the transaction: psql exit 0, no ERROR and exactly zero WARNING lines (a "no privileges were granted" warning does not stop psql; a "no transaction in progress" warning before the final ROLLBACK means something committed); the parity checker, by the restated rule of SA ruling 2026-12-05 (section 19, X-2) until FU-V lands: VERDICT PASS, 39 rows, G1 none; CONTEXT KEY equal to staging's; P01 to P15 and P17 to P26 byte-equal to staging's at the dump (line counts included); P16 reads `2 lines, md5 F16'`; PARITY KEY = K'. Anything else is a FAIL, and SA rules; P17 and P26 are not part of the known difference. Amended by X-6 and X-7: P03 = P03'', PARITY KEY = K'', I7 empty (section 7.1). The seed checker equals staging's at export. Fails on any apply error or any structural, grant or seed difference. (2) After the rollback, read-only: (a) no backend for the pooler user is idle in a transaction or holds an open transaction (state and times only, never query text), because an uncommitted transaction is invisible to every other probe; (b) the empty-target guard block, run alone, passes on production; (c) the emptiness counts are all 0 again; (d) the checker's PARITY KEY equals the recorded empty-project key. Fails if a transaction is still open or anything was left behind. The seed-free first rehearsal, if one runs, does not count: a rehearsal with the seed on the full file list must pass before U5 |
| Evidence | **Recorded 2026-12-05 (the U5r of record, the fourth run):** psql exit 0; 0 ERROR, 0 WARNING, last line ROLLBACK. Seed checker: VERDICT PASS, every row and the SEED KEY equal to the U4 re-export. Parity checker: VERDICT PASS, 39 rows, G1 none, CONTEXT KEY equal, P01, P02, P04 to P15 and P17 to P26 equal, P03 = P03'', P16 = F16', PARITY KEY = K'', I7 empty. After: no open transaction, emptiness counts all 0, extension defaults unchanged. File sha256 values and UTC times are in the private record. The three earlier runs are in section 20. Template: [psql exit code; ERROR and WARNING counts; checker: rows, VERDICT, G1, "CONTEXT KEY equal / P01 to P15 and P17 to P26 equal / P16 = F16' / PARITY KEY = K'" (no privilege-section hash); seed: "equal"; after: "no open transaction", "guard passed", emptiness counts and "empty-project key equal"; the sha256 of each file in the run; UTC times] |
| Executed by | User (psql); comparisons and the after-probe by DO and the main session |
| Date | 2026-12-05 |

### Step U5: apply the schema baseline and the seed to the production project

| Field | Value |
|---|---|
| What | Applied staging's schema at `T_dump` (the rendered dump of `public` and `operator_private`), the pieces the dump does not carry (`before-schema.sql`, `after-schema.sql`) and the reference-data seed, as one committed transaction |
| Where (by role) | The production Supabase project |
| Tier | Production or irreversible |
| When | After the U5r of record (with the seed, on exactly these files, rolled back) passed; after every file sha256 was re-checked and staging's PARITY KEY re-read unchanged; before U6, the first production login and PROD-3 |
| Before-state | Production empty: 0 relations and 0 functions in `public`, 0 users, 0 buckets, no `operator_private`, neither of the two extensions, the six platform event triggers; PARITY KEY equal to the recorded empty-project key. Staging's PARITY KEY at `T_dump`, SEED KEY at export and both projects' advisors recorded privately |
| Exact action | The user ran the U5 command of the private runbook: psql with `-X`, `--single-transaction` and `-v ON_ERROR_STOP=1`, the four files in order (`before-schema.sql`, the rendered dump, `after-schema.sql`, the seed import). Password by prompt only; output to the private folder |
| How to undo | A failed run applies nothing (one transaction). Once committed there is no in-place undo: the empty-target guard refuses a re-run and no rollback script exists. SA rules between fix forward (an SA-reviewed statement list on production only; a bucket fix is an UPDATE, never a delete) and deleting and re-creating the project (workplan section 18). Re-creating is no longer free: production now has a live sign-in and go-live traffic |
| Probe | (1) Parity checker F4 by SA's restated rule (X-2, amended by X-6 and X-7); (2) seed checker equal to staging's at export; (3) counts: operator secret table, the cron-recording initialisation row, bucket rows, users; (4) the empty-target guard, run alone in a read-only transaction ending in rollback, must refuse; (5) advisors (security and performance): no production finding that staging lacks, usage-driven lints excepted; (6) `operator_private` not exposed through the Data API. Then U6 proves the checkers could fail. Each fails if the apply is wrong, incomplete or landed in another project |
| Evidence | **Apply, 2026-12-05:** psql exit 0; 0 ERROR, 0 WARNING; 21 COPY lines; the import's own comparison VERDICT PASS. Commit proven in a new session (read-only): the baseline's objects present, both extensions at the asserted versions, 0 users, no open transaction. **(1)** Parity equal to the U5r of record: VERDICT PASS, 39 rows, G1 none, CONTEXT KEY equal, P01, P02, P04 to P15 and P17 to P26 equal, P03 = P03'', P16 = F16', PARITY KEY = K'', I7 empty. **(2)** Seed: equal. **U6:** parity proof PASS (D17 NOT RUN, accepted by SA); seed proof PASS; production unchanged after. **Close-out probes, 2026-12-13 (DO, read-only):** **(3)** operator secret table 0 rows (L7 met; nothing provisioned there yet); cron-recording initialisation row 1; bucket rows 4, all four ours; users 1, which supersedes the expected 0: it is the platform admin account created at go-live, after U6. **(4)** The guard refused with a raise-exception error, "refused, nothing was applied", nine reasons, every one an expected consequence of the applied baseline (objects in `public`, `operator_private` present, the extensions installed, our buckets present, the `auth.users` trigger present, users present). It did not refuse on the connecting role or the event triggers, so it refused on the baseline, not on the user alone. **(5)** Security advisors equal by lint and count (main session). Performance advisors equal by lint, count and entity on every lint except `unused_index`, which is usage-driven: every production-only finding names an index that exists on staging, and every staging-only one names an index that exists on production; classed expected. **(6)** The exposed-schemas list is not readable by SQL on either project (no `pgrst.*` setting in the role or database settings). As a catalog fact, the API roles hold no USAGE on `operator_private` on either project. Dashboard check by the user, 2026-12-13: production exposes `public` and `graphql_public` (2 of 3); `operator_private` is not ticked; the list matches staging's. **PASS** (the same check passed before the apply, at U2b on 2026-11-25) |
| Executed by | User (psql; the Data API dashboard check); probes by the main session and DO |
| Date | 2026-12-05 (apply, U6); 2026-12-13 (close-out probes 3 to 6) |

---

## 19. SA Review Notes

**Reviewed by SA — 2026-11-23** (workplan review, phase 1)
**Status:** Approved with conditions. The design is right: neutralise the default privileges, let the dump restore the ACLs, and compare grantor-free ACL sets. The gaps are additive, but several of them are blocking for the file they govern. DV-1 and DV-2 may start now. DV-3 to DV-5 start only once the conditions for that file are written into this workplan and the OQs it needs are answered (table at the end). SA re-reviews only the revised sections, not the whole plan.

**Verified on `origin/main` (`cf379a2a`):** the migration number guard, the SECURITY DEFINER guard (O-1 tripwire), the Tailwind escape guard, the 16 folder scanners listed in DevOps' inventory, `.github/ci/non-deploying-change.sh` and `jest-gate-scope.sh`, `supabase-ops` sections 1, 3 and 4 plus `paste-safety.md` and `checker-pattern.md`, `supabase/migrations/README.md`, `.claude/agents/devops.md`, the operator secret migration (20261041) and `docs/runbooks/TEST_ACCOUNT_CLEANUP_RUNBOOK.md` section 6, and the global descriptors in `lib/business-os/purge/descriptors.ts`.

### Rulings on D1 to D9

| # | Ruling | Conditions |
|---|---|---|
| D1 | **Approved**: production in us-east-1, next to Vercel `iad1` | Staging stays in us-east-2 and pays the cross-region hop. That is acceptable. Record the choice in `PROVISIONING_CHECKLIST.md` |
| D2 | **Approved**: `pg_graphql` off | U2b runs before DO-2, so the guard, the production read of OQ-2 and F1 all see the final extension set. `graphql_public` is managed and is not compared. Turning it on later is a migration applied to both |
| D3 | **Approved**: keep, schema only | Production's secret is a **PROD-4 go-live gate**, not a later task. Until it exists, self-service and admin account deletion fail closed with 42501. Procedure: runbook section 6.2 to 6.4 (the hash is made locally, and only the hash enters the SQL editor). PROD-3 must revisit the runbook's "Production only" env-var scoping, because staging and production become separate databases |
| D4 | **Approved**: fix later, by migrations applied to both | HARDEN gets a ticket with an owner before PROD-2 closes. The advisor bar "no finding that staging lacks" is approved for PROD-2 only |
| D5 | **Approved**: the baseline is not tracked | The manifest also records the checker's sha256 (G-6). The only fingerprints tracked are the PARITY KEY and the SEED KEY. Per-section hashes of the privilege sections are never tracked |
| D6 | **Approved**: B1a dropped | B1a, B1b and B1f are deviations from user-approved wording. TL records the user's acknowledgement in the strategy doc. This ruling does not replace it |
| D7 | **Approved with amendment** | As written ("against the empty production project only") the exception is wrong: U3a (`pg_dump`) and U4 (`psql` seed export) connect to **staging**. The exception covers exactly: U3a, read-only, against staging; U4, read-only, against staging, inside its read-only transaction; the rehearsal U5r (G-1) and U5, against production; U6, against production, before PROD-3 sends it any traffic. Every `psql` call uses `-X` and `-v ON_ERROR_STOP=1`. The exception ends when the manifest PR merges. The warning line in `supabase/migrations/README.md` gets a one-line pointer to it. DO still never runs `psql` (`devops.md` is unchanged) **Lines mode (SA, runbook review 2026-11-25):** psql lines mode is also inside this exception until the manifest PR merges: run by the user only, read-only, in the same form on both projects (`-c 'BEGIN READ ONLY'`, the session context, `-f` the checker copy, `-c ROLLBACK`, output to the private folder); the copy may differ from the repo file only in its run_mode line. Before U5 the production side runs only inside a re-run of U5r (inserted just before its final ROLLBACK, no transaction wrapper of its own), is diagnostic only and never counts as the passing U5r. |
| D8 | **Approved** | If production's default is newer, the staging update migration goes through the normal flow and must land before the dump, so OQ-4 is needed by about 11-26. If production's default is *older* than staging's: stop, and SA rules. Re-run F2 after any such update, because P17 will change |
| D9 | **Approved with redesign** | "Numbered above H" can be dodged by a file with no number or an older-looking name. Freeze the current `SQL Scripts` file names as a list asserted by equality, so a stale entry fails (the SECDEF baseline is the precedent). Every file not on the list must be `<8 digits>_<slug>_rollback.sql` with a migration of the same number. The README H check stays, and a fixture proves the guard can fail. It polices repo files only. It does not stop environment drift (E-2) |

### Comments

**A. Grants (Risk A)**

1. Section 4.2 step 3 (line 125): **assert the end state instead of issuing a fixed REVOKE list.** After the neutralisation, `before-schema.sql` raises unless `pg_default_acl` holds **no row for role `postgres`**, whether for `public`, for `operator_private` or global. Postgres deletes a per-schema row once it is empty, and a global row once it equals the built-in default, so "no row" means exactly "the built-in model `pg_dump` assumes". This also answers the PUBLIC question. Leaving PUBLIC alone is right only while `postgres`'s effective default equals the built-in one. If the new project has a global default that removes PUBLIC EXECUTE on functions (or adds any grant), it must be undone for the restore. Otherwise functions are born narrower than the dump assumes, and P08 fails. T9's "does not revoke from PUBLIC" becomes "holds the end-state assertion". Depends on OQ-2 (both projects). — Priority: High, blocks DV-3 — SA: pending
2. Global default ACLs are not carried. With `--schema`, `pg_dump` writes only the default ACLs scoped to a selected schema, never the global ones. If staging has global rows for `postgres`, neither the dump nor `after-schema.sql` restores them, and every later migration then grants differently on production. `after-schema.sql` recreates staging's global `postgres` rows from OQ-2, and the P15 GLOBAL lines prove it. If OQ-2 finds none on staging, the manifest says "none". — High, blocks DV-3 — pending
3. **Grantors other than the owner.** When an ACL item's grantor is not the object's owner, `pg_dump` wraps that GRANT in `SET SESSION AUTHORIZATION <grantor>`. `postgres` is not a superuser and cannot run that, so U5 fails. The failure is safe (one transaction) but would only show up on the day. New **OQ-13** (results private): on staging, the ACL items on our schemas' relations, columns, functions, types and schemas whose grantor is not the owner, plus the `public` schema's own ACL. What each answer means: **0** means nothing to do. **Non-zero on our objects** means a fix is designed before the dump, for example re-granting as the owner on staging by migration. **Non-zero only on the `public` schema's ACL** means U3c also comments out `ACL - SCHEMA public`, and P14 is relied on. Also add a gate row, result only and no count, "ACL items whose grantor is not the owner: none", so the restore assumption stays true for later migrations. — High — pending
4. Every grantee role named in staging's ACLs and in `postgres`'s default ACLs must exist on production, or that GRANT fails. Role names only, private (OQ-13). — Medium — pending
5. Extension members (step 2, line 124). With `--schema`, `pg_dump` treats the extensions as not selected and writes **no** ACL for their members. That makes the order of step 2 the only mechanism. Under Supabase's extension wrapper, a privileged extension may be created by the superuser. In that case its members follow `supabase_admin`'s defaults, and neutralising `postgres`'s defaults has no effect on them. OQ-3 must also return the members' owner. What each answer means: **owner `postgres` and staging's member ACLs equal to `pg_init_privs`** means create before step 3. **Owner `supabase_admin`** means the order does not matter and P17 is the only check. **Staging members carry grants or revokes beyond `pg_init_privs`** means `after-schema.sql` replays them if `postgres` can. If it cannot, SA rules and the difference is recorded. — Medium — pending
6. P15 (line 243): limit it to our schemas plus GLOBAL. `postgres`'s default ACLs in managed schemas are set by Supabase and can differ between images. Move them to I4 as a hash. On `supabase_admin`: leave its default ACLs alone. `postgres` cannot alter them, and they do not affect objects `postgres` creates. Comment out their TOC entries (as planned), compare them by hash in I4, and record equal or unequal in the change record. A difference is an SA ruling, not a gate. — Medium — pending
7. Grantor-free sets: aggregate the ACL lines `DISTINCT`, so a privilege held from two grantors counts once. A missing revoke on production adds an extra `(grantee, privilege, grantable)` line, so the section hash changes and the gap is caught. B-1 adds a deliberate difference in that direction to prove it. — Low — pending

**B. The checker**

1. **Section 7.4 F5: D1 to D5 cover 3 of the 23 P sections** (P07, P08, P09), plus the seed checker. P00 is not tested either. The approved scope says "provably able to fail". Each section needs one rolled-back deliberate difference, or a stated reason why it cannot be changed inside a transaction, on which SA then rules. Suggested set: P00 `SET TimeZone`. P01 force RLS on one table. P02 change one column default. P03 add a `NOT VALID` check. P04 create an index. P05 disable one trigger (this is also R12's proof). P06 replace one view. P10 add a column grant. P11 change one policy's roles. P12 add an enum value. P13 change one sequence's cache. P14 comment on a schema. P15 alter one default privilege. P17 revoke on one extension-member function. P18 change one comment. P19 disable the `auth.users` trigger, if `postgres` may. P20 change one bucket limit. P22 add a table to the publication. P23 is given a reason if `ALTER ROLE` is refused. At least one deliberate difference must **add** a grant that staging lacks, because that is the real Risk A failure. Choose the D objects at run time from a catalog query (psql's `gset`), so that no tracked file names an object and a role together. — High, blocks DV-5 — pending
2. **Vacuity.** "Must have items" only catches a section that is empty on both sides. A wrong filter that drops part of a section (for example `operator_private`) still gives a non-empty and equal result on both sides. At F2, DO reconciles every structural count against the inventory's independently measured numbers (relations, functions, triggers, sequences, enums, policies, indexes, constraints) and records match or mismatch privately. Every section is must-have. A section that is legitimately empty (P21 today, possibly P10 or P23) emits an anchor line that exists whether or not there are items. For example, P21 gives one line per `storage` table with its RLS flag and policy count, and P22 gives the publication flags line. That way "the query returned nothing" can be told apart from "nothing to report". — High, blocks DV-1 — pending
3. **P00 (lines 217, 273) is necessary but not sufficient.** Add `bytea_output` and `server_encoding`. No session setting covers deparse changes between 17.4 and a newer 17.x, so R7 remains. The rehearsal (G-1) and a lines-mode diff mitigate it. Hard-coding the documented P00 values into VERDICT ties the checker to one client. P00 is already in the PARITY KEY, so two different contexts fail the comparison anyway. Preferred: VERDICT checks completeness only, and when P00 differs between the two sides the comparison is **void** ("re-run both in one client"), not "the schema differs". If you keep the documented values, they are those of the comparison-of-record client chosen by OQ-10. — Medium — pending
4. P12 (`typacl`) and P14 (`nspacl`) mix ACL lines with structure, so `show_count` would print a privilege count. Split the ACL lines into their own sections, or set `show_count` false. Add a T row: any section built on `aclexplode` has `show_count` false. — Medium — pending
5. Coverage. Add an **object census** row: per catalog, the count of objects that depend on our namespaces (from `pg_depend`), plus non-view rules. Then an object kind that no section models (an operator, an opclass, a statistics object or a rule) cannot slip through. Add `relreplident`, `relispartition` and the partition bound to P01. Add one aggregate line to P05, "internal triggers not enabled: n", because disabled FK enforcement would otherwise pass. — Medium — pending
6. T6 (line 547): `attacl` and `defaclacl` must not be wrapped in `coalesce(..., acldefault(...))`. A NULL `attacl` means no column privileges, and `defaclacl` is never NULL. Make the test match the right expression for each catalog. — Low — pending
7. Lines mode prints the grant posture. DO **never** runs it through `execute_sql`, because the rows would land in the chat transcript. Only the user runs it: in the SQL editor using download-as-CSV (the result grid truncates), or in the rehearsal's `psql` writing to the private folder. — Medium — pending
8. Paste safety: the skeleton contains no "into" and reads the catalog plus `storage.buckets` configuration only. T2 with the T10 fixtures is enough. — confirmed
9. Seed checker (section 6.2): `to_jsonb` renders `timestamptz` in the session TimeZone, floats according to `extra_float_digits`, and intervals according to `IntervalStyle`. Make all three a gate, as P00 is, not an info row. — Medium — pending

**C. The empty-target guard and atomicity**

1. **Guard definition (line 123).** Staging is already protected twice: by the guard, and by the dump's first `CREATE` failing inside the same transaction. The case the guard really has to catch is a production project that is no longer pristine because someone used the dashboard. There, the `ON CONFLICT DO NOTHING` and `IF NOT EXISTS` steps would silently do nothing. Add refusals for each of these:
   - any row in `auth.users`. This is also the strongest data-level discriminator against staging, and a user created before the trigger exists would have no settings row.
   - any `storage.buckets` row with one of our five ids
   - any non-internal trigger on `auth.users`
   - `vector` or `btree_gist` already installed. The version and the member ACLs must come from step 2.
   - any non-extension type in `public`
   - `current_user` not `postgres`. The owner lines in P01 and P07 depend on it.

   On Supabase's own objects: only extension members are excluded. Anything else Supabase puts in `public` on a fresh project makes the guard refuse, which is failing closed, and then SA rules. That is the right direction. Do not widen the exclusion. — High, blocks DV-3 — pending
2. **Atomicity precondition.** The whole rollback story rests on `--single-transaction`. If the flag is left off, `psql` commits statement by statement. A failure then leaves a half-built project with the seed triggers disabled, and only re-creating the project recovers it. Make every U5 fragment refuse to run outside a transaction block. Open each one with a `SAVEPOINT`: Postgres refuses a savepoint outside a transaction block, so ON_ERROR_STOP stops before anything runs. Release it at the end of the fragment. Add T rows for this, and for "no U5 fragment contains `BEGIN`, `COMMIT`, `END` or `ROLLBACK`". DO-4's structural count on `schema.sql` adds "0 transaction-control lines". — High, blocks DV-3/DV-4 — pending
3. **Rollback if the apply half-succeeds: confirmed, given C-2.** With `-1` and `ON_ERROR_STOP=1`, `psql` wraps every `-f` file in one transaction. On the first error it stops and the transaction rolls back. A dropped connection or a Ctrl+C aborts it on the server. `DISABLE TRIGGER` is transactional DDL, so on failure the triggers come back with everything else. After a successful U5, nothing re-runs: the guard refuses, and the only path is fix-forward or a new project (section 18). — confirmed
4. The dump sets `search_path` to empty for the rest of the session, so `after-schema.sql` and `seed-import.psql` run with an empty search path. Every name in them must be schema-qualified. Add a T row. — Medium — pending

**D. Seeding**

1. **Section 6.2, line 197 is wrong for identity columns.** Leaving an identity column out of the copy renumbers the rows on production. That breaks the parent-child FKs (`capability_building_blocks`, `reward_settings`) or points them at the wrong parent, and the seed md5 differs. Identity values are copied as they are, and their sequence is set afterwards, as for the serial tables. Only generated (stored) columns are left out. The `setval` list then follows OQ-5, not "2 tables". — High, blocks DV-4 — pending
2. `ENABLE TRIGGER USER` turns on every user trigger on the table, including one deliberately disabled on staging. OQ-5 returns `tgenabled` for each trigger on the 19 tables. Disable and enable by trigger name, or confirm that none is disabled. — Medium — pending
3. **Widen OQ-6 (environment-specific data).** As written it covers 4 tables, key names only. Widen it to every text and jsonb column of all 19 tables. Report, per table and column, the count of values that look like a URL, a Supabase host or project ref, an email address, a Stripe-style id or a key, never the values themselves. Likely hits are thumbnail or image URLs in `website_archetypes` and `help_articles` that point at staging storage: production pages would then load images from the staging bucket. What each answer means: **none** means seed as is. **Environment-specific but not secret** means seed it, list it in the bootstrap row, and fix it before PROD-3. **Secret-shaped** means that column or row is left out at export. Never "seed it, then change it", because the artefact would already hold it. — High, blocks DV-4 — pending
4. `system_settings_config` carries database flags. Staging's values reflect testing (kill switches, inert features), not launch intent. Before the export, the user or BA reviews the key list for production intent, privately. Any flag that should differ goes on the bootstrap list. — Medium — pending
5. **Seed completeness.** The list came from a list of candidates. One example: `lib/business-os/purge/descriptors.ts` describes `website_templates` as a global catalogue whose loss "breaks website creation platform-wide", yet it is in neither the seed list nor the exclusions. New **OQ-15**: every `public` table with no tenancy column and no FK to `auth.users`, with row counts. Each one goes either on the seed list or on the exclusion list with a reason. — High, blocks DV-4 — pending
6. `seed-import.psql` writes `ai_model_pricing`. The live-price guard does not see it (it scans migrations for SQL DML and code files elsewhere), and a one-time bootstrap load is acceptable. State the exception in the baseline README, so the guard's "one writer" intent is visibly excepted rather than silently bypassed. — Low — pending

**E. Timing and the forward rule**

1. **Claim verified:** `migrationNumberUnique.guard.test.ts` refuses a 14-digit timestamp name whenever its first 8 digits are 20261093 or later, which covers every current and future date. The B1f deviation is accepted. Pasting a *reviewed* migration in the SQL editor is the transport. What the rule forbids is unreviewed SQL. TL records the user's acknowledgement (D6). — confirmed
2. **The forward rule plus D9 is not enough.** D9 polices files. Drift is environment state, and only the parity check sees it. Required:
   - (a) `supabase-ops` section 4 step 7b runs parity on **both** environments after an apply to **either** of them, not only after a production apply (section 9 rule 3, line 385). The failure mode is "applied to staging, never to production", and under rule 3 as written that never triggers a re-check.
   - (b) An **open-pair register** in the coordination file. A migration applied to one environment stays an open item until both have it.
   - (c) The PROD-4 cutover re-check, as planned.

   — High — pending
3. Section 9 rule 6: data migrations (rows the code needs, such as a new settings key) are migrations under rule 2 and go to both environments. Parity does not see them. Say so, so that "reference data diverges" is not read as "data migrations are staging-only". — Medium — pending
4. Sections 3.2 (line 105) and 8.3: "H = the highest applied migration" does not mean every file at or below H is in the dump. Held, skipped and never-applied files exist, and the ledger is incomplete. Reword the marker: the baseline is staging's live schema at `T_dump`; files at or below H are history, not a statement of what is applied. The manifest lists the known unapplied files at or below H (the held migration, anything merged and awaiting apply) as forward-rule items. — Medium — pending
5. Bootstrap writes versus "never ad-hoc SQL" (section 9 rule 4). The first `admin_users` row and the operator secret hash are data writes on production, and no admin UI can make them. Add a carve-out: reviewed bootstrap data scripts, run per their runbook and recorded privately. Also say how the first production login is created under invite-only sign-up. The dashboard's add-user path is the obvious one, and it tests the `auth.users` trigger in practice: check that the new user's settings row exists. — Medium — pending

**F. Tests and CI (checked against `origin/main`)**

1. O-1 tripwire: it lists every tracked and untracked `.sql` file outside the three apply folders. It will therefore scan `scripts/check-schema-parity.sql`, `scripts/check-baseline-seed.sql`, `supabase/baseline/before-schema.sql` and `after-schema.sql`. It stays green provided that:
   - no file contains `CREATE FUNCTION`
   - the words SECURITY DEFINER appear nowhere in the guard's `DO` body or in any string in the two fragments. The string exemption applies only to files whose first statement is the read-only `SET`, which means the checkers only.
   - no string or dollar body is left unterminated

   `ALTER DEFAULT PRIVILEGES ... ON FUNCTIONS` and `CREATE TRIGGER ... EXECUTE FUNCTION` do not match its GRANT or CREATE patterns. The tripwire matches `*.sql`, so the three `.psql` files are not scanned at all. Extend T9's "defines no function, no SECURITY DEFINER text" to them to close that blind spot. — Medium — pending
2. The other scanners in the inventory either read `supabase/migrations`, `SQL Scripts` and `held` only, read file names by number, or read code extensions only (live-price and billing-symbol scans of `scripts/`). None reads `supabase/baseline/` or the new SQL under `scripts/`. The migration number guard's folder is unchanged. The Tailwind guard scans every tracked text file. psql meta-commands decode to valid code points, so keep Windows paths in forward slashes. **0 existing tests change: confirmed.** — confirmed
3. CI: the new test files are fs-only and run inside the existing Jest gate. There is no new workflow or job. The PR already runs the full build, because `supabase/**` and `.gitattributes` count as deploying paths; that is existing behaviour. **No added CI time: confirmed.** — confirmed
4. In the README, U3b and U3c go in fenced code blocks, not table cells. The escaped pipe in a table cell would be copied literally. — Low — pending

**G. Missing pieces**

1. **Rehearsal (U5r).** Several unknowns are "answered by U5 itself": OQ-11, A-3, A-4, the TOC filter, the `auth.users` trigger, the bucket insert and the extension owner. As soon as the production project exists, run a full apply from a preliminary dump inside an explicit transaction that ends in `ROLLBACK`. Run the parity checker (summary mode) before the rollback. Nothing is left behind, surprises become fixes before 11-28, and most of the delete-and-recreate risk goes away. It runs under the D7 exception. — High — pending
2. **Environment changes section.** The plan has production-tier steps but no `## Environment changes` section under `env-change-protocol` (tier, before-state, probe, order against the deploy, rollback). Those steps are: project creation, the `pg_graphql` toggle, the Data API settings, the apply, a possible MCP scope change for OQ-10, and D8's staging migration. DO writes the section, and SA reviews it before U2b. U2a (creating the empty project) may go ahead now, because deleting the project undoes it. — High — pending
3. Project-creation options. The checklist names every creation-time option that changes the database (Data API on or off, which schema it uses, automatic exposure of new tables, any automatic-RLS event trigger offered at creation) and sets each one to match staging. New **OQ-14**: the event triggers on the new project compared with staging's set (names only). An extra event trigger fires during the restore and can change RLS or grants. — Medium — pending
4. **P23 will fail unless it is handled.** The dump does not carry per-role settings. Widen OQ-7 to both projects. A non-secret difference (`statement_timeout` and similar) is set by `ALTER ROLE ... SET` in `after-schema.sql`, if `postgres` is allowed to. A setting that can carry a secret (database-level `app.settings.*`) is never carried; it appears in I6 only. Also list, by name only, any function of ours that reads `current_setting('app.%')` or the vault. Each such setting is provisioned on production privately, through the bootstrap row. — Medium — pending
5. Credentials and transport. `-W` prompting only is confirmed: no URL, no `PGPASSWORD`, no pgpass file. PowerShell history records the host and user, which contain the project ref. That is not a secret, and the history file is local and outside the repo. `sslmode=require` encrypts but does not verify the server, and a password crosses this connection. Use `verify-full` with the CA certificate from the dashboard if it validates the pooler host. Otherwise use `require`, on a trusted network only. Add `-X` to every `psql` call. From `apply.log`, share the error message, not the statement text, because a failing GRANT line names a grant. — Low — pending
6. The manifest records the sha256 of `check-schema-parity.sql`. Any later change to the checker makes earlier keys incomparable, and both sides are re-run. — Low — pending
7. Settings that make parity *misleading*, though not meaningless: the Data API's exposed schemas (the ACLs match while what is reachable differs; L9 is the probe), whether auth hooks are switched on (the function and its grants are carried, but the switch is a dashboard setting), the S3 protocol, a storage global size limit below a bucket's own limit (uploads fail while P20 passes), and the JWT signing key family. All of these are already in section 10. Mark them "check before L9". — Low — pending

### Adjusted items (marked by SA)
- Section 6.2, the identity row: identity columns are copied with their values and their sequence is set afterwards. Only generated columns are left out (D-1).
- Section 11, D7: the exception list is replaced by the one in the rulings table above.
- Section 9, the optional guard: redesigned as a frozen-list ratchet (D9).
- Section 9 rule 3: parity runs after an apply to either environment (E-2).
- Section 16, OQ-11: replaced by the rehearsal U5r (G-1). New OQ-13, OQ-14 and OQ-15 added. OQ-6 and OQ-7 widened.

### Open-query answers needed before Dev builds

| OQ | Needed before | What the answer decides |
|---|---|---|
| OQ-1 | DV-3 | Only the trigger found: `after-schema.sql` as planned. Anything more: one line in `after-schema.sql` and one P19-style row for each object |
| OQ-2 (both projects) | DV-3 | A-1 (what to neutralise, and the end-state assertion) and A-2 (whether staging's global rows need re-creating) |
| OQ-3 (+ member owner) | DV-3 | A-5: extensions before or after step 3, and whether member ACLs need replaying |
| OQ-4 | D8, by about 11-26 | Equal: nothing to do. Newer: a staging update migration before the dump. Older: stop, SA rules |
| OQ-5 (+ `tgenabled`, identity) | DV-4 | D-1 (identity columns and the `setval` list) and D-2 (triggers by name) |
| OQ-6 (widened) | DV-4 | D-3: seed as is, list in the bootstrap row, or leave out at export |
| OQ-7 (both projects, widened) | DV-3 | G-4: `ALTER ROLE` lines in `after-schema.sql`, or I6 only |
| OQ-8 | DV-3 | Bucket values. Vault secret count above 0: a bootstrap item |
| OQ-9 | U3c | Whether `SCHEMA - public` and `ACL - SCHEMA public` are commented out (A-3) |
| OQ-10 | F1/F4 runner | Yes: DO runs both sides in summary mode through `execute_sql`. Extending MCP to production is itself an environment change, so read-only mode and its own plan step. No: the user runs both sides in the SQL editor (same client) and passes on the summary rows |
| OQ-11 | none | Replaced by U5r (G-1) |
| OQ-12 (widened per E-4) | manifest, at `T_dump` | H, plus the known unapplied files at or below H |
| **OQ-13** (new) | DV-3, U5r | A-3 and A-4: grantors other than the owner, and grantee roles missing on production |
| **OQ-14** (new) | U2a options, U5r | G-3: an extra event trigger, or a creation option that does not match staging |
| **OQ-15** (new) | DV-4 | D-5: the final seed and exclusion lists |

DV-1 (the checker) needs no OQ. DV-2 needs OQ-15 for its table list. DV-5 needs none if the D objects are chosen at run time (B-1). The production-side reads (OQ-2, OQ-4, OQ-7, OQ-9, OQ-13, OQ-14) need U2a and U2b done, so U2 stays in parallel with this review, as R13 plans.

### Addendum: rulings on the staging OQ answers (SA, 2026-11-23)

DevOps answered the staging side of OQ-1, OQ-3, OQ-5 to OQ-9 and OQ-12. OQ-2, OQ-3 and OQ-9 are in the private record only; rulings that depend on them say so without restating them.

| # | Topic | Ruling |
|---|---|---|
| R-1 | **OQ-12: three migrations at or below H are missing or partial on staging** (20261010, 20261123 partial, 20261126) | **Approved: complete them on staging before `T_dump`**, not as manifest exceptions. Production would otherwise inherit the gaps, and `findTenantsMissingPlanRow` already fails on staging today because the function it calls by RPC is absent. Conditions: (a) each goes through `supabase-ops` section 4: pre-check, the user pastes, checker. Timing test case 1 applies: the deployed code already expects these objects. (b) Order: 20261010, then 20261123, then 20261126, which targets the function 20261123 creates. (c) **Find out why 20261123 is partial before re-pasting it.** It is a single `BEGIN ... COMMIT`, so a partial state means an earlier draft was applied, part of it was pasted, or something later dropped the function and its trigger. If the drop was deliberate, re-applying reverses a decision. If not, the file is written to re-run (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS`). Its pre-check must still prove that no existing `refund_requests` row violates the re-added status check, which would otherwise fail the whole paste. (d) The three applies are on the critical path. They land before the F2 determinism runs and the dump, and F2 runs after them. (e) The change in E-4 still stands: the README marker must not claim that every file at or below H is applied. 70 staging objects have no tracked SQL; the dump carries them, which confirms the baseline approach. The manifest records that count, not the names |
| R-2 | **OQ-5: four `updated_by` FKs, two price-proposal FK columns, and no insert-firing seed trigger** | **Approved: drop the `DISABLE/ENABLE TRIGGER USER` step.** No user trigger on a seed table fires on INSERT or COPY, so the step only adds an ACCESS EXCLUSIVE lock and the "left disabled" risk. That retires D-2 and R12's mitigation. Replace it with a one-statement assertion at the top of `seed-import.psql`: refuse if any user trigger on the 19 tables fires on INSERT, so a trigger added before the dump cannot fire unnoticed. FK triggers stay on. Correct section 6.2's "insert trigger" rows. **Null at the source** all four `updated_by` columns and both `ai_model_pricing` proposal columns. Do not "assert zero": price review is active, and a proposal applied before the export would make an assertion stop the export, while nulling is correct either way because the proposal tables are not seeded. The seed checker subtracts the same six columns on both sides. With no identity or generated columns, `setval` covers exactly the two serial sequences. D-1 stays as the rule for any future identity column. Export `ORDER BY` uses each table's real primary key (`config_key` and `page_route` where it is not `id`) |
| R-3 | **OQ-6: the `system_settings_config` key `admin_users` holds staging user ids** | **Approved: empty it at export.** Replace the value with an empty value of the same JSON type (an empty array), not NULL, unless the column allows NULL and every reader handles it. The seed checker applies the same transform on the staging side, so the two sides compare equal. On `origin/main`, a literal search finds no code that reads this key; admin authority is the `admin_users` table (CLAUDE.md, Security Rules). So **do not re-populate the key on production**. Record it in the bootstrap row as "left empty; legacy key, no reader". Dev confirms there is no dynamic reader, such as a settings screen listing the `admin` category, before closing. The rest of OQ-6 came back clean (283 strings, positive control 4 of 4) for the 4 tables it covered. D-3 still requires the same scan over the other 15 seed tables |
| R-4 | **`storage.buckets` delete trigger blocks a plain-SQL bucket rollback** | Accepted, and it changes three places. (a) Section 18: the "delete and re-create the production project" path does not depend on deleting buckets, so it stands. A bucket fix-forward is an `UPDATE` of the mismatched columns, never a delete and re-insert. Removing a bucket on production goes through the dashboard or the Storage API, and that is an environment change with its own plan step. (b) The rehearsal (G-1) is unaffected, because its inserts are undone by `ROLLBACK`, not by a delete. (c) The C-1 guard refuses when any of our bucket ids already exists. Clearing them before a re-run is a dashboard step, which the guard's error message names. The P20 deliberate difference (B-1) uses an `UPDATE` inside the rolled-back transaction. If a storage trigger refuses that too, P20 gets a stated reason instead |
| R-5 | Other answers that settle earlier comments | **OQ-1:** nothing of ours outside `public` except the `auth.users` trigger, so `after-schema.sql` is as planned, schema-qualified. **A-2:** settled by OQ-2 (private record). **A-5 and the TOC filter:** settled by OQ-3 and OQ-9 (private record). U3c's filter gains the entries the private record names, and SA reviews the final filter at code review. **G-4 / P23:** OQ-7 found settings on the API roles that the dump does not carry. Read the same names on production at DO-2. Where a value differs, `after-schema.sql` carries an `ALTER ROLE ... SET` for it, provided it is not secret-bearing and `postgres` is allowed to set it. The database-level setting found by OQ-7 stays I6 only. `postgres`'s own `search_path` setting feeds P00 through `execute_sql`, so B-3's "void, not failed" rule matters here. **OQ-8:** bucket values captured for `after-schema.sql`, vault holds no secrets, and the publication has no tables, so the P21 and P22 anchor lines (B-2) are required |

**R-1 revised (SA, 2026-11-23): the staging apply plan for the three missing migrations.** This is the live app database, so it is production tier: the user pastes, after SA approval. The plan is **approved as changed below**, and only if the answer to "was the missing section 7 dropped deliberately?" is no. A yes stops step 2 and goes back to SA and the author.

| Step | Ruling |
|---|---|
| 1. 20261010 | **Approved as written.** Hand it over by its full path, `supabase/migrations/20261010_business_os_tenants_missing_plan_row.sql`, because two migrations and a `SQL Scripts` file share the number 20261010. It already carries its own `SET LOCAL lock_timeout` |
| 2. 20261123 | **A full re-paste is refused.** Section 4 re-adds the status check without `handled`, which would undo 20261124. **Approved:** file lines 284 to 377 of `origin/main`, unchanged, preceded by two added lines, `BEGIN;` and `SET LOCAL lock_timeout = '5s';` (approved; see note 2). Conditions: (a) DO generates the excerpt from `origin/main` with a line-range extract, never by selecting lines in an editor, and records the sha256 of lines 284 to 377 against `origin/main`. (b) The excerpt file lives in the session scratchpad outside the repo. A `.sql` file in the repo's own `scratchpad/` folder is untracked but not ignored, so the SECDEF O-1 tripwire would scan it and go red. (c) The one non-ASCII byte in the block is an em dash in a comment, and the same file's comments have pasted before, so it is kept for byte identity |
| 3. 20261126 | **Skip the paste.** Its whole body is the REVOKE/GRANT already in step 2's block. "Applied" is decided by catalog evidence, not by the act of pasting, so G26-1 to G26-4 passing after step 2 is its evidence. The change record says "20261126 satisfied by the identical statements in 20261123 lines 363 to 364; G26 ok". One fewer production paste |

Checker set, approved with these changes:
- P23-1 to P23-11 must all be ok before step 2. Add one row that records the md5 of the live `refund_requests_status_check` definition.
- S23-8 becomes "the status check's definition md5 equals the value P23 recorded", which is stronger than "it still contains `handled`".
- S23-1 strips CR on **both** sides. The file has no `.gitattributes` LF line, so the user's copy may be CRLF.
- S23-4's `tgtype = 21` is right: row, AFTER, INSERT and UPDATE.
- The existing `SQL Scripts/20261123_refund_agent_checker.sql` still fits the post-20261124 state. Its last row reads NULL, not false, while the trigger is absent, so it is not used as the step 2b failability proof. S23-1 to S23-7 failing on the current state is that proof.
- C10-1 to C10-9 and G26-1 to G26-4 are approved as described.
- Order: P23, then step 1 and C10, then step 2 and the existing checker plus S23, then G26. Run the advisors before and after.

Rollback is approved, with each step wrapped in `BEGIN; SET LOCAL lock_timeout = '5s'; ... COMMIT;`. For step 2, drop the trigger before the function, as written. Rolling back step 1 only returns to today's state, in which the RPC caller already fails.

Note 2, lock_timeout: `DROP TRIGGER IF EXISTS` takes an ACCESS EXCLUSIVE lock on `payment_refunds` even when the trigger is absent, and `CREATE TRIGGER` then takes SHARE ROW EXCLUSIVE. Without a timeout, a paste stuck behind a long transaction would block every read and write on that table for the live app while it waits. A timeout aborts the whole transaction cleanly, and the user re-runs it.

**OQ-15 ruling: a general PROD-2 rule for rows inserted by migrations.** A schema-only dump drops every row a migration inserted. Dev lists every top-level INSERT and UPDATE in `supabase/migrations/` and `supabase/SQL Scripts/` that targets a table outside the seed list, and puts each one in one of three classes, recorded in the manifest:

| Class | What it is | Where it goes |
|---|---|---|
| (a) Reference rows | Catalogue rows that must equal staging's | The table joins the **seed** list, so its rows are copied and the md5 proves them |
| (b) Initialisation rows | Singletons, markers and "installed at" rows whose value belongs to the environment | **`after-schema.sql`**, re-executing the migration's own statement, for example `bos_cron_run_recording`'s `DEFAULT VALUES` insert from 20261011. Never a copy of staging's value. The seed checker checks that the row exists, not its content |
| (c) One-time backfills or fixes of staging's existing rows | e.g. audit rows, data repairs | Neither. Excluded, with the reason |

**Closed by round 2 (private record):** A-3 and A-4 need no action, but A-3's gate row stays so the condition remains true for later migrations. D-3 is closed: seed as is, apart from emptying the `admin_users` key. D-5 is closed for `website_templates`, which does not exist. The stale purge-descriptor entries for `website_templates` and `intake_form_templates` are a separate Dev ticket, not PROD-2. The orphan trigger function that the dump will carry goes on the HARDEN cleanup list.

**Bootstrap note (E-5):** `app/admin/settings/page.tsx` on `origin/main` says admin access also comes from an `ADMIN_EMAILS` environment setting. The first production admin can therefore come either from that variable (a PROD-3 environment change) or from an `admin_users` row. The bootstrap row in section 10 names which one, and if it is the variable, when it is removed again.

### Dev response: DV-1 conditions (Dev, 2026-11-23)

DV-1 is code complete and awaits SA code review. Files: `scripts/check-schema-parity.sql`, `supabase/baseline/prove-checker-can-fail.psql`, `supabase/baseline/prove-checker-step.psql`, `scripts/__tests__/schemaParityBaseline.test.ts`, three `.gitattributes` lines. **No database was available to Dev, so the SQL has been checked as text only.** DO-1b is its first execution, on staging, read-only. SA's status markers above are left for SA to close.

| Condition | Dev status | Where |
|---|---|---|
| B-1 one deliberate difference per section | Done. 31 steps cover P00 to P26 and G1, plus D07b (CRLF, nothing may change), POST and AFTER. Targets are chosen at run time, so no tracked file names an object of ours or pairs one with a role. Stated reasons for the P05 anchor and the possible NOT RUN refusals | 7.4; the `.psql` pair; T13 |
| B-2 anchors and reconciliation | Done. Anchors on P05, P10, P19, P21, P22, P23 (SA R-5 requires P21 and P22). I8 gives the reconciliation counts through the sections' own filters, and 7.4 defines the procedure, with privilege sections reconciled privately | 7.1, 7.4, DO-3; T12 |
| B-3 P00 additions, VOID not FAIL | Done. `bytea_output` and `server_encoding` added. VERDICT is completeness only. CONTEXT KEY (the P00 hash) is compared first: unequal is VOID. PARITY KEY excludes P00 | 7.1; T12 |
| B-4 no privilege counts from P12 / P14 | Done by splitting: P24 type ACLs and P25 schema ACLs, both md5-only. P12 and P14 are structure only | 7.2; T11 |
| B-5 coverage | Done. P26 object census (namespace dependencies per catalog, non-view rules, statistics objects). P01 gains `relreplident`, `relispartition`, the bound, the partition key, parents and access method. P05 gains the internal-trigger anchor | 7.2; D26 |
| B-6 attacl / defaclacl | Done. Exploded as they are, never NULL-expanded. T6 now checks each catalog's own form | T6 |
| B-7 lines mode never via `execute_sql` | Done, in the checker header and 7.1. DO-1b, DO-2 and DO-3 say summary mode only | 7.1 |
| B-9 seed checker gates | Not DV-1: DV-2 | - |
| A-3 gate row | Done as G1: result only (`none` / `present`), never a count, in VERDICT. Schema ACLs left out, per A-3's own split | 7.1; DG1 |
| A-6 P15 scope, `supabase_admin` by hash | Done. P15 is our schemas plus GLOBAL. I4 holds every other default ACL by md5 | 7.2 |
| A-7 grantor-free sets, a step that adds a grant | Done. ACL lines are `DISTINCT` without the grantor. Seven steps add a grant: D08b, D09b, D10, D15, D17, D24, D25 | 7.4 |
| F-1 the O-1 tripwire | Green. The checker creates nothing, and neither the checker nor the `.psql` files contain the SECURITY DEFINER phrase or a function definition (T2 covers the `.psql` files the tripwire cannot see) | T2 |
| Editor constraints | The word "into" appears nowhere. ASCII, LF, no meta-commands, no single-letter aliases. No semicolon or apostrophe in a checker comment | T2 |
| Optimisation: `expected_parity_key` parameter | **Not taken.** Editing a parameter changes the file's sha256, which G-6 ties to key comparability. The two key rows make the comparison two values instead | - |

**Code Review by SA — 2026-11-23** (DV-1: checker, proof pair, text test, `.gitattributes`)
**Status:** 🔄 Fix Required. The design is right and nearly all of it is done as ruled. Five small fixes are blocking, four of them in the proof pair. SA re-reviews **only the deltas**. QA starts once they land.

**Checked:** every catalog query in `scripts/check-schema-parity.sql`; all 34 steps and `proof_compare` in the proof pair; the test. Also ran `npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__/security-definer-surface app/__tests__/tailwind-css-escape` (3 suites, 123 tests, green). Byte checks on the three SQL files: 0 CR, 0 non-ASCII, `git check-attr eol` = lf. No standalone "into". No SECURITY DEFINER phrase. No COMMIT, `dblink`, `\!`, `\c` or `\gexec`. The only psql meta-commands are `\set`, `\pset`, `\o`, `\ir`, `\copy` and `\gset`. The tracked text holds no project ref, grant count or object-role pair. The gate floors are minimums, so the new suite needs no floor change. Like Dev, SA has run nothing against a database.

**Conditions closed by this review:** B-1 (subject to fix 2), B-3, B-4, B-5, B-6, B-7, A-3 (G1), A-6, A-7, F-1 (T2 now scans the `.psql` files, which closes the T9 blind spot). B-2 closes once fix 3 is in.

### Code Review Comments

**Blocking (fix, then SA re-reviews the deltas)**

1. `supabase/baseline/prove-checker-can-fail.psql:48` — **nothing stops a run against staging.** The header says "never against staging", but no statement enforces it. On staging, D01, D04, D05, D06, D12, D19 and D22 each take a SHARE or ACCESS EXCLUSIVE lock on a live table, and hold it until their savepoint rolls back. Without a lock timeout, any one of those waits behind a long query, and every app read and write on that table then queues behind it. The rollback undoes the data, but not the outage. Fix:
   - right after `BEGIN READ WRITE`, add a `DO` block **with no exception handler** that raises when `auth.users` holds any row. This is the discriminator C-1 already uses. Production has no user before PROD-3, and staging always has some.
   - add `SET LOCAL lock_timeout = '3s'`.
   - The raise message names no count and no object. It also sets an order: U6 must run before the first production login (E-5).
   - A T13 row pins both, and one mutation proves the row can fail.
   — Priority: **High**

2. `prove-checker-can-fail.psql:81` (D16 expectation) — **D16 will FAIL as written.** `CREATE EXTENSION` writes the control file's comment on the new `pg_extension` row. That row has a normal dependency on its schema, so `comment_scope` (checker lines 193-199) picks it up, and **P18** moves. P18 is not in D16's `may_change`. Add it, with a one-line reason. D18 still proves P18 on its own, so nothing is weakened. U5r or U6 confirms this, not DO-1b. — **High**

3. `scripts/check-schema-parity.sql:133-142` — **P15 has no anchor, and it can legitimately be empty** (the B-2 rule). When `postgres` has no default-ACL row in either of our schemas or GLOBAL, P15 has zero lines and VERDICT is FAIL for good. That is the built-in state A-1's assertion aims at mid-apply. It is also the likely end state if a later S11 lockdown revokes the API-role defaults, because Postgres deletes a row once it is empty. Staging's actual state is in the private record, so neither Dev nor SA can claim that P15 is non-empty. Fix: emit constant anchor lines (`anchor | default ACL scan | <public, operator_private, GLOBAL>`). They are constant, so P15 stays md5-only and prints no count. Then add P15 to `ANCHORED` in the test. F1 still fails through P01 and the other structural sections. **DO-1b tells us something:** if P15 comes back FAIL on staging, the gap is already live today. If it comes back PASS, the fix is still required. — **Medium, blocking (B-2)**

4. `prove-checker-can-fail.psql:127-129` — **every step turns a refusal into NOT RUN.** That contradicts Dev's stated rule (item 5 below). Today a 42501 or 0A000 on D01 to D15, D18 or D24 to D26 reads NOT RUN, which flows to "PASS, NOT RUN steps go to SA" instead of SCRIPT ERROR. `postgres` owns every candidate on those steps, so a refusal there means the script is wrong. Fix: add a `may_refuse boolean` column to `proof_expect`, true only for D16, D17, D19 to D23 and DG1. Use it in the `refused:` branch. A T13 row checks that the set is exactly those eight, and one mutation proves the row can fail. "No candidate" may stay NOT RUN for every step, because SA rules on each one. — **Medium, blocking**

5. `scripts/__tests__/schemaParityBaseline.test.ts:352-358, 405-411` — **T13 only sees transaction control at the start of a line in the proof file.** `COMMIT` written mid-line, or on a line with no `;`, passes. So does anything in `prove-checker-step.psql`, which the test never scans for control statements. It does not check meta-commands either. A `\c` reconnect would leave the rest of the run in autocommit, `\gexec` could run a generated COMMIT, and `\!` is a shell. Fix:
   - scan **both** files' `bare` text for `\b(COMMIT|END|ABORT|PREPARE\s+TRANSACTION|COMMIT\s+PREPARED)\b` anywhere. `END` inside a `DO` body is already blanked. Also ban `dblink` and `pg_background`.
   - add an **allow-list** of psql meta-commands for both files: `\set \pset \o \ir \copy \gset`. Anything else fails.
   - add three mutations: COMMIT in the step file, `\c` in the proof, `\gexec` in the proof.
   — **Medium, blocking** (this is the escape-hatch proof the brief asks for)

**Not blocking. Land before F2, because any checker edit changes its sha256 (G-6), and F2 is the run of record**

6. `check-schema-parity.sql:59-63, 607-633` — **a schema of ours outside the two named ones is invisible**, which is partial vacuity at the schema level. OQ-1 says none exists today, so the baseline is safe. The risk is a migration under the forward rule that creates one. Add to I7 one line for each schema owned by `postgres` that is neither ours nor in I7's managed list (name only). It stays info, not a gate, because managed-schema owners can differ between Supabase images. DO's reconciliation reads it. — Medium
7. `check-schema-parity.sql:496-498` (P22) — `prattrs` prints attnums. A restore renumbers them wherever staging has dropped columns. Map them to column names, sorted. Nothing is affected today (0 member tables). — Low
8. `check-schema-parity.sql:255-261` (P04) — add `indisvalid`. An invalid index on staging comes back from the dump as valid, and that difference should show up. **For DV-3, not DV-1:** a `--schema-only` dump creates materialized views WITH NO DATA and never refreshes them. If I8 shows `matviews` above 0, `after-schema.sql` needs a `REFRESH` for each one, or reads fail with "has not been populated". `relispopulated` in P01 would make that visible. — Low (checker), Medium (DV-3)
9. `check-schema-parity.sql:89-97` (P17) — P17 covers member **functions** only. ACLs on extension member types (for example `vector`) are not compared. Accept it and record it in 7.2, or add the types. — Low
10. `prove-checker-can-fail.psql:738-747` (D13) — leave identity sequences out of the candidates (`pg_depend` deptype `i`). If `ALTER SEQUENCE` refuses one, the refusal is a script problem, not a proof result. With fix 4 it becomes SCRIPT ERROR instead of a silent NOT RUN. — Low
11. `prove-checker-can-fail.psql:42-45` — add `SET client_min_messages = error` once the transaction opens. Server NOTICE and WARNING text, such as "no privileges were granted for ...", names objects and would reach `proof.log`. No step is expected to raise one. This makes sure none can. — Low
12. Workplan DO-1b (line 587) says "drop its first line". The first line is a comment. Say "drop the `SET` line", as `checker-pattern.md` does. — Low

### Rulings on Dev's deviations

| # | Deviation | Ruling |
|---|---|---|
| 1 | `expected_parity_key` not added | **Accepted.** It was optional, and the G-6 argument holds: a committed value edit changes the sha256. Comparing two key values is enough |
| 2 | T2's raw CR check replaced by the LF pin plus CR-normalised reads | **Accepted.** T3 pins `eol=lf`, and SA confirmed 0 CR bytes on disk. A CR in the checker's own text never reaches a hash: function bodies and comments are stripped, and psql and the SQL editor accept CRLF |
| 3 | The P05 internal-trigger anchor cannot be perturbed | **Accepted.** Disabling a system trigger needs a superuser. The anchor is one `count(*)` over a fixed predicate, which the text pins, and D05 proves the rest of P05 |
| 4 | VERDICT's completeness half proven by F1, not inside F5 | **Accepted.** One limit, recorded at DO-2: F1 proves completeness only for the sections that are empty on an empty project. The anchored sections (P05, P10, P19, P21 to P23, and P15 after fix 3), and P14 and P25, cannot fail completeness by design. Their proof is their D step. DG1 proves VERDICT's G1 half |
| 5 | Listed steps print NOT RUN with the SQLSTATE; any other error is SCRIPT ERROR | **Accepted as the policy. The code does not implement it yet:** see fix 4 |
| 6 | CONTEXT KEY compared first (unequal means VOID); PARITY KEY excludes P00 | **Accepted.** This is B-3 as ruled. D00 correctly requires only P00 and CONTEXT KEY to move |

### Answers to the review questions

- **Filters, and partial vacuity.**
  - The extension-member exclusion is applied the same way in `our_rel`, `our_fn` and `our_type`, and P03, P04, P05, P11 and P13 inherit it through `our_rel`.
  - P05's internal-trigger exclusion is anchored.
  - The array and row-type filters in `our_type` are right.
  - P18 reaches constraints, triggers, policies, rules, columns, indexes and namespace-dependent catalogs.
  - The holes are P15's missing anchor (fix 3) and the fixed schema list (comment 6). I8 runs through the same CTEs, so F2's reconciliation against the independent inventory is what proves the filters.
- **Determinism.** Every aggregate sorts `COLLATE "C"`, and every array is sorted before printing. No line prints an OID or a timestamp, and the grantor appears only in G1's predicate. The one exception is P22's attnums (comment 7). Output that depends on deparse is covered by CONTEXT KEY.
- **"Must change" against "May also change".** No step's may-list hides its must-section: each must-change row moves without the side effect. D16 has the opposite problem, a side effect missing from its list (fix 2). Every other step changes only what its row says.
- **One transaction, rolled back.**
  - The proof runs two transactions, each ending in ROLLBACK, then a VALUES-only summary.
  - It contains no COMMIT, autonomous transaction, `dblink`, shell or reconnect.
  - Every change is transactional DDL or DML, and neither `nextval` nor `setval` is called.
  - `\gset` captures the BASE keys before the first ROLLBACK drops the temp table.
  - `--single-transaction` is harmless: the warnings show only that there was nothing left to commit.
  - Fix 5 makes the test prove all of this.
- **Empty production only.** Safe there: the locks are short, nothing survives the rollbacks, and the scratch CSV holds summary rows only. Nothing stops a staging run today, which is fix 1.
- **Privacy.** P08, P09, P10, P15, P17, P24, P25 and I4 print md5 only. G1 prints `none` or `present`. The proof log carries codes, states and the two keys. The tracked files are clean. **Ruling for section 20 (QA):** record the per-row PASS/FAIL, CONTEXT KEY and PARITY KEY only, and **never the per-section md5 of a privilege section** (D5). P24 and P25 hash a handful of low-entropy lines, so their md5 can be reversed by enumeration.
- **CI cost.** One fs-only suite inside the existing Jest gate: no new job, step or workflow, and the suite runs in well under a second. No added CI time.

### What DO-1b (first live run, staging, summary mode) confirms or refutes

| Expectation | Confirms / refutes |
|---|---|
| Runs, 39 rows, no SQL error | The syntax and catalog-column review (nothing found that should error on 17.x). Any error goes to Dev as the message only |
| P15 PASS or FAIL | Fix 3: FAIL means the gap is live today. PASS still needs the fix |
| G1 PASS (`none`) | A-3 round 2, "no action". FAIL goes to SA |
| P16, P17 PASS | That extension members sit in `public` as the inventory says |
| I8 against the inventory (DO-3) | That the filters are not partially vacuous |
| D16 (fix 2), fix 1, fix 4 | **Not** testable by DO-1b. U5r or U6 confirms them |

### Addendum: DO-1b first run on staging (SA, 2026-11-23)

**DO-1b found a defect the text review missed: SA's miss.** The shipped checker fails at plan time with SQLSTATE 42725, ambiguous `text || "char"`, at line 135 (`dacl.defaclobjtype`) and line 390 (`own_dep.deptype`). SA had judged those two concatenations resolvable. They are not, because `"char"` has no unambiguous `||` with `text`.

- **Dev's fix (a `::text` cast at those two sites, nothing else): approved.** SA grepped both files and the proof pair. No other concatenation involves a `"char"` catalog column. Every other `"char"` column is printed through `format()`, which is safe.
- **The Jest rule Dev proposes against uncast `"char"` concatenation: approved.** It needs a mutation that removes one of the two casts and expects the complaint. It must name the `"char"` columns explicitly (at least `relkind`, `relpersistence`, `relreplident`, `prokind`, `typtype`, `defaclobjtype`, `deptype`, `contype`, `polcmd`, `tgenabled`, `attidentity`, `attgenerated`, `attstorage`, `attcompression`, `evtenabled`, `aggkind`), so that a new column cannot slip past a pattern.

**The diagnostic copy's result on staging, with only those casts:** 39 rows, every P row PASS, G1 `none`, byte-identical across two runs, and I8 equal to the inventory on all nine measures. That is the first live evidence that the filters are not partially vacuous (B-2 reconciliation) and that the output is deterministic within one client. **It was a diagnostic copy, not the file under review.** The run of record is the re-run of DO-1b against the fixed file in the worktree, recorded with that file's sha256.

**Effect on the findings above:**
- **Fix 3 (P15 anchor) still stands.** P15 is PASS on staging today, which is the "PASS, still required" case in the table above. The gap is the end state after a lockdown that empties `postgres`'s per-schema default-ACL rows.
- Fixes 1, 2, 4 and 5 are proof-pair or test changes, and DO-1b does not test them.
- **Comment 7 (P22 attnums)** stays inert. The publication has 0 member tables, so P22 is its anchor only, as R-5 required. D22 is what proves P22 can move.
- **Order of edits:** fix 3 and the non-blocking checker items 6 to 8 change the checker's sha256 again. Land them together with the casts, then do **one** DO-1b re-run on the final file. That re-run, not the diagnostic copy, is what F2 builds on.

**Rulings on DO's other points:**
- **`pg_graphql` absent on staging (I3); a new project may have it on.** No checker change. D2 already rules it off, and U2b turns it off before DO-2. I3 is info, so the parity keys never depend on it. Two checks enforce the setting:
  - DO-2 / F1 must read `absent` on production.
  - C-1's empty-target guard (DV-3) refuses the apply while it is installed.

  If I3 reads `present` on production at DO-2, U2b was not done: stop and redo U2b. Do not adapt the checker.
- **The MCP client's `search_path` is `"$user", public, extensions`, so a compare across clients is VOID.** That is by design (B-3). Consequences:
  - The comparison of record uses `execute_sql` on **both** projects, if OQ-10 allows it, or the user's SQL editor on both. Never one of each.
  - CONTEXT KEY and PARITY KEY values from the U6 psql run are **not** comparable with `execute_sql` values. U6 compares only with its own BASE, so this is expected, not a fault.
  - The manifest records which client produced the recorded PARITY KEY, next to the checker's sha256 (G-6).

### Dev response to the code review (Dev, 2026-11-23)

Everything below landed in **one** pass with the two approved casts, so the checker's sha256 changed once: `f43175e7...` (reviewed) to **`bf1a7b3185bcbfcb47e1dfcbd29c6f4a22534feed0e3b078b862f6d8200971ec`**. Proof `e42f6107de2b2c7995840b0a470d9b9e601e69a15c17a4a661d0dddeb6f760d7`, step `b3f6d79c5f988b7bebc6e2de8d4ed85992dc30e512c73b76b5ed753aa56a0376`. The checker has **not** run on a database in this form: the DO-1b re-run is the gate (section 14).

| # | Fix | Where |
|---|---|---|
| 42725 | `dacl.defaclobjtype::text` (P15) and `own_dep.deptype::text` (P13), nothing else. New T14 rule names the `"char"` columns explicitly; three mutations (each cast removed, a `"char"` column on the left of `\|\|`); the pre-fix file goes red on exactly the two sites | checker; T14 |
| 1 | Staging guard right after `BEGIN READ WRITE` (a `DO` block, no exception handler, refuses rows in `auth.users`, message names no count or object), then `SET LOCAL lock_timeout = '3s'`. U6 runs before the first production login (sections 7.4, 12). Mutations: guard removed, guard given a handler, timeout removed | proof; T13 |
| 2 | D16 may also move P18, with the reason in the file | proof; 7.4 |
| 3 | P15 constant anchors (`public`, `operator_private`, `GLOBAL`); P15 in `ANCHORED`; mutation drops it | checker; T12 |
| 4 | `may_refuse` column, true for exactly D16, D17, D19 to D23, DG1; the compare view uses it; any other refusal is SCRIPT ERROR. Mutations: D01 set true, the view ignoring the column | proof; T13 |
| 5 | Both `.psql` files scanned: COMMIT, ABORT, PREPARE TRANSACTION, COMMIT PREPARED anywhere; an END closing no CASE (CASE ... END is legitimate in the view and summary, so ENDs may not outnumber CASEs); `dblink`, `pg_background`; meta-command allow-list `\set \pset \o \ir \copy \gset`. Mutations: COMMIT, END and `\!` in the step file; `\c`, `\gexec`, mid-line COMMIT and `dblink_exec` in the proof | T13 |
| 6 | I7 lists every schema owned by `postgres` that is neither ours nor managed (name only) | checker |
| 7 | P22 prints sorted column names, not attnums | checker |
| 8 | P04 adds `indisvalid`; the matview REFRESH note is on DV-3 | checker; section 14 |
| 9 | P17 functions-only, recorded as accepted | 7.2 |
| 10 | D13 leaves identity sequences out | proof |
| 11 | `SET client_min_messages = error` in both transactions, pinned by T13 | proof |
| 12 | DO-1b says "drop the `SET` line"; and the new rule: DO-1b on the exact file is a required gate before SA or QA sign-off on any checker change | section 14 |

**Code Re-review by SA — 2026-11-23** (deltas only)
**Status:** ✅ Code Approved for QA

**Files re-reviewed, by sha256 (SA recomputed all three):** checker `bf1a7b3185bcbfcb47e1dfcbd29c6f4a22534feed0e3b078b862f6d8200971ec` (786 lines), proof `e42f6107de2b2c7995840b0a470d9b9e601e69a15c17a4a661d0dddeb6f760d7` (1373 lines), step `b3f6d79c5f988b7bebc6e2de8d4ed85992dc30e512c73b76b5ed753aa56a0376` (unchanged). SA's run: 3 suites, 140 tests, green.

**DO-1b on the exact checker file (that sha256, not a diagnostic copy):** 39 rows, every P row PASS, G1 `none`, no SQL error, and the two runs byte-identical. I8 equals the inventory on all nine measures. I7's new branch reports no unlisted schema owned by `postgres`. This satisfies condition (b), and with it the B-2 reconciliation and F2-style determinism within one client. One addition is not exercised: P22's column naming, because the publication has 0 member tables. It planned without error, and D22 exercises it at U5r or U6. Dev's response line "has not run on a database in this form" is superseded by this run.

| Item | Verdict |
|---|---|
| 42725 casts (lines 135, 400) + T14 | ✅ T14 names the `"char"` columns explicitly. It checks both sides of `\|\|`, and three mutations go red. Text tests cannot catch planner errors in general: T14 closes this one class only, as its comment says |
| 1 Staging guard + lock timeout | ✅ The `DO $guard$` block has no handler and sits after `BEGIN` and before any lock or temp object. Its message names no count or object. `SET LOCAL lock_timeout = '3s'` comes before the first savepoint. The three mutations go red |
| 2 D16 may move P18 | ✅ The reason is in the file. D18 still proves P18 on its own |
| 3 P15 anchors | ✅ Three constant lines, so P15 stays md5-only. P15 is in `ANCHORED`, and its mutation goes red. F1 still fails through P01 and the other structural sections |
| 4 `may_refuse` | ✅ True for exactly D16, D17, D19 to D23 and DG1. The view applies NOT RUN to a refusal only when `may_refuse` is true. Any other refusal reads SCRIPT ERROR. T13 pins the set |
| 5 Escape hatches | ✅ Both files are scanned for COMMIT, ABORT, PREPARE TRANSACTION, COMMIT PREPARED, `dblink*` and `pg_background*`. The meta-command allow-list (`\set \pset \o \ir \copy \gset`) applies to both. The seven mutations go red. The END rule is ruled below |
| 6 I7 unlisted schemas | ✅ Name only, info only. `pg_*` (temp schemas included) and `information_schema` are excluded, so the proof's own temp schema never shows |
| 7 P22 column names | ✅ Sorted `attname`, so no attnums. Not exercised live (see above) |
| 8 P04 `valid=` | ✅. The matview REFRESH note is carried to DV-3 |
| 9 to 12 | ✅ P17 recorded as functions-only. D13 leaves identity sequences out. `client_min_messages = error` in both transactions, pinned. The DO-1b wording is fixed |

**Ruling on the END rule (deviation from fix 5): accepted. It is sufficient.**
- Outside dollar bodies, comments and strings (all blanked in `bare`), every legitimate END in valid SQL closes exactly one CASE. A transaction `END`, `END WORK` or `END TRANSACTION` therefore always makes ENDs outnumber CASEs by at least one, whatever its position in the line.
- A line-start `END ...;` is also caught by the separate transaction-shape check.
- Requiring equality instead of "no more than" would add nothing: a CASE without an END does not parse.
- The rule can only be masked by a CASE word that is not SQL, such as a double-quoted identifier `"case"` or a `\set` value. That is a deliberate evasion, not a slip, and none exists. No change required.
- For the record: a mid-line `ROLLBACK` or `BEGIN` is not an escape. `\set AUTOCOMMIT` and `\set ON_ERROR_ROLLBACK` are reachable through the allowed `\set`, but neither can commit, and `ON_ERROR_STOP` still stops the run.

**Ruling on Dev's gate: confirmed, with two amendments.**
1. **The gate is keyed to the sha256.** DO-1b records the sha256 of the file it ran, and SA and QA sign off only on that same sha256. Any later edit, a comment included, re-opens the gate, and the manifest records the signed sha (G-6).
2. **Scope:** the gate covers every SQL file that runs against a database.
   - The checker, and from DV-2 `check-baseline-seed.sql`: read-only DO-1b-style runs, summary mode only, through `execute_sql`.
   - The proof pair and the DV-3/DV-4 fragments write, so DO cannot run them on staging. Their live gate is the rehearsal U5r on the empty production project, before U5 and U6. Until then their sign-off is the text review plus Jest, and it says so in section 20.

### Code Approved for QA: Yes (re-review 2026-11-23). Superseded line: "No. Yes once (a) fixes 1 to 5 land and SA has re-reviewed the deltas, and (b) DO-1b is re-run against the final checker file". Both conditions are now met

**What QA runs (QA-1), after the fixes:**
1. `npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__ app/__tests__/tailwind-css-escape`: all green, and the SECDEF O-1 tripwire and the migration number guard are unchanged.
2. Run the `tsc` check from DV-9 on `scripts/__tests__/schemaParityBaseline.test.ts`, filtered to that file. Confirm the command did not die from OOM.
3. Confirm the new mutations exist and fail: the staging guard (fix 1), `may_refuse` (fix 4), and COMMIT in the step file, `\c` and `\gexec` (fix 5).
4. `git check-attr eol` on the three files reports `lf`. `git status` shows nothing under `supabase/migrations/`, and nothing under `supabase/baseline/` except the two `.psql` files.
5. Review the DO-1b evidence: 39 rows, every P row PASS, G1 `none`, no SQL error. Record it in section 20 by the privacy ruling above.

### Optimisation Suggestions
- Optionally add a `expected_parity_key` parameter (NULL by default) to the checker, so it can print MATCH or MISMATCH and the comparison stops relying on a person reading two hashes.
- An `apply.psql` wrapper that includes the four files in a fixed order, with the folder passed as a psql variable. Then the order and the guard-first rule live in a tracked file instead of a long command line.
- Optional: upgrading staging to the same 17.x patch as production before the dump removes R7 and clears the outstanding security patches, at the cost of a short staging restart. Recommended if a window exists; otherwise accept R7.
- A Jest row asserting that no tracked file under `supabase/baseline/` ends in `.dump` or `.csv`. The O-1 tripwire already goes red if a rendered `schema.sql` is ever saved inside the repo, so do **not** add a `.gitignore` entry for it: that would hide it from the tripwire.

### Approval
[x] Workplan approved **with conditions**. DV-1 and DV-2 proceed now. DV-3, DV-4 and DV-5 proceed once the High items for that file are written into this workplan and the OQs in the table above are answered. SA then reviews the revised sections only (4, 6.2, 7, 9, 11, 12, 15, 16 and the new Environment changes section).

### Addendum: rulings on the production reads, OQ-14 and OQ-4 (SA, 2026-11-24)

The production project exists (us-east-1, PG 17.12, empty). The main session ran the production-side reads, read-only.

| # | Topic | Ruling |
|---|---|---|
| R-6 | **OQ-14: production has an extra event trigger, `ensure_rls`** (ddl_command_end; CREATE TABLE, CREATE TABLE AS, SELECT INTO; owner `postgres`; function `public.rls_auto_enable()`). This is the automatic-RLS creation option. It enables RLS on every new table in `public` and swallows its own errors | **Remove it: approved. Where: amended.** Not in `before-schema.sql`, but as its own environment step, **U2c**, next to U2b. Reasons: (a) C-1 ruled that the guard's exclusion is never widened, and the function sits in `public`, so the guard would refuse a project that still has it. (b) It is a creation option set back to staging's value, which is what U2b already does for `pg_graphql`. (c) One change per step, with its own probe. U2c, in order: if the dashboard has an off switch for automatic RLS, use it. Otherwise the user drops the event trigger and then the function, as `postgres`, in the SQL editor. Before-state: the event-trigger row and the md5 of `pg_get_functiondef`, kept in the private record. Probe: production's event-trigger names equal staging's six exactly (`issue_graphql_placeholder`, `issue_pg_cron_access`, `issue_pg_graphql_access`, `issue_pg_net_access`, `pgrst_ddl_watch`, `pgrst_drop_watch`), and the function is absent. Rollback: re-create both from the captured definition. DO adds U2c to the Environment changes section. **The guard (C-1) gains one assertion, not an exclusion:** refuse unless the event-trigger names equal those six. A trigger that reappears, or a new platform trigger, then fails closed before any `CREATE TABLE`, and SA rules. If the trigger comes back after U2c, treat the option as a platform setting and switch it off in the dashboard. G-3's checklist sets this option off for any re-creation (section 18). Adopting automatic RLS on **both** environments, and the RLS state of the one staging table that has it off, goes to HARDEN as a migration applied to both |
| R-7 | **Checker change for R-6** | **Needed, kept small.** I5 stays info: platform event triggers may differ between images, the same reasoning as A-6. Add a branch to **P26**: one line for each event trigger **owned by `postgres`** (name, event, sorted tags, enabled, function). P26 already models "an object kind no other section models", so there is no new row, no anchor and no change to the 39-row count. An event trigger that changes our DDL then moves the PARITY KEY, so section 9's after-either-apply parity catches drift. `evtenabled` is `"char"`: print it through `format()`, and the T14 list already names it. **Proof that the branch can move:** run the checker (summary mode, read-only) on production before and after U2c, both on the new sha256. P26 must change. That run is also U2c's probe. If the checker change cannot land before U2c, add a D26b step instead (a `postgres` event trigger created inside the rolled-back proof, `may_refuse` true). Gate as already ruled: a DO-1b re-run on staging against the new sha256, and SA and QA sign off on that sha256. It lands before F2 |
| R-8 | **OQ-4 / D8: `vector` default is 0.8.2 on production, staging has 0.8.0, and staging's image offers only 0.8.0** | **Superseded in part by SA ruling 2026-12-05 (X-1, X-4):** no VERSION clause; the exact default 0.8.2 / 1.7 is asserted. **D8 amended: pin the version.** D8's "update staging" path is impossible without a Postgres image upgrade on the live staging database, which is a bigger production-tier change and out of proportion. Production's image lists 0.8.0 among its versions, so the reason D8 gave against pinning ("packages ship only the newest base script") does not apply here. `before-schema.sql` creates `vector WITH SCHEMA public VERSION '0.8.0'` and also **pins `btree_gist VERSION '1.7'`**, so a default that moves before U5 cannot drift either. U5r proves the pin, and a refusal fails closed inside the transaction. P16 compares versions at U5r and U6. Conditions: the manifest checks that staging's installed version at `T_dump` still equals the pin, and re-reads it if a staging image upgrade happens first. Never `ALTER EXTENSION ... UPDATE` on one environment alone. Moving to 0.8.2 is a migration applied to both, once staging's image offers it (HARDEN, with the staging 17.x patch suggestion). Ignore any dashboard prompt to update the extension on production. R6's mitigation is this ruling. This supersedes the D8 row in section 11 and its ruling above |
| R-9 | **`supabase_vault` 0.3.2 on production, 0.3.1 on staging** | **Confirmed: no action.** It lives in `vault`, outside `our_schemas`, so P16 does not see it. It shows in I2, which is info only. OQ-8 found that vault holds no secrets of ours. The change record notes the expected I2 difference, so the person comparing the two sides is not surprised |
| R-10 | Other production reads | **No action.** OQ-2 and OQ-9 (production side) are in the private record. **G-4 / P23 is closed:** the API-role settings match, so `after-schema.sql` carries no `ALTER ROLE`. The extra platform role `supabase_read_only_user` is not ours and stays outside P23's `api_role` list. All grantee roles exist on production (A-4). `pg_graphql` is absent (D2). The `search_path` matches. **OQ-10: yes**, so DO runs both sides through `execute_sql`, which is the same client for the comparison of record (B-3) |

**Dev: R-7 implemented (2026-11-24).**

- `scripts/check-schema-parity.sql`, block P26: a new `UNION ALL` branch over `pg_event_trigger`, filtered to `evtowner` = `postgres`. One line per trigger: `event trigger | name | event= | tags= | enabled= | function=`. Tags are sorted (`array(SELECT ... FROM unnest(evt.evttags) ... ORDER BY 1)`); `evtenabled` (`"char"`) goes through `format()` only, never `||`. I5 is unchanged. No new section row and no anchor, so the count stays 39.
- `scripts/__tests__/schemaParityBaseline.test.ts`: a new audit rule (the branch exists, is filtered to owner `postgres`, and sorts its tags), a dedicated test (also asserts the sections and the 39-row count are unchanged), and 4 mutations: branch removed, owner filter dropped, tags unsorted, `evtenabled` joined with `||` (caught by T14).
- Checker sha256: `3f7c5b98f10cc19500703e1ff6508494e88cb5940ee430ad81a56587bd3774d0` (superseded below).
- Jest: 55/55 (was 50). The new branch has never run on a database. A DO-1b re-run on staging against this sha256 is still the gate.

**Dev: SA code review fix for R-7 (2026-11-24).** The tag sort is now `ORDER BY evt_tag.tag_name COLLATE "C"`, matching the file's determinism rule (was `ORDER BY 1`). The audit regex and the tags-unsorted mutation follow it, and a 5th mutation drops `COLLATE "C"` and goes red. Checker sha256 now `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69`. Jest 56/56. The DO-1b re-run on staging is owed against this sha256.

**Code Review by SA — 2026-11-24** (R-7: the P26 event trigger branch, both passes)
**Status:** ✅ Code Approved

First pass, on `3f7c5b98...74d0` (Fix Required). This note was not written to the file at the time, so it is recorded here.
1. `scripts/check-schema-parity.sql`, the tag sort: `ORDER BY 1` used the database's default collation. Every other text sort in the file uses `COLLATE "C"`, as the DETERMINISM rule requires, so the sort had to use it too. Priority: Medium.
2. The audit regex and the mutation had to follow item 1, and a new mutation had to drop `COLLATE "C"`. Priority: Medium.
3. A new sha256, with DO-1b re-run on it. Priority: High (gate).

The first pass also confirmed these, and they still hold:
- The change is R-7 only.
- `evtenabled` goes only through `format()`, so the code is safe from the 42725 class.
- `pg_event_trigger` carries no ACL, and the function is printed by name only.
- The sections and the 39-row count are unchanged.
- The harness asserts that each mutation changed the text.

Second pass, on `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69`:
- SA confirmed the sha256 with `sha256sum`.
- SA re-ran Jest: 56/56.
- Item 1 is done: `ORDER BY evt_tag.tag_name COLLATE "C"`.
- Item 2 is done: the audit regex is updated, the tags-unsorted mutation now targets the new text, and the new mutation ("tags sorted without `COLLATE \"C\"`") passes, which means the audit catches the broken text.
- Item 3 is done: the Dev note and the Change History row carry the new sha256.

### Code Approved for QA: Yes, on sha256 `83cb77ba...fa69`. The gate is unchanged: DO-1b must re-run on staging against this sha256, and any run against `3f7c5b98...` counts only as a smoke test.

### Dev response: DV-3 (Dev, 2026-11-25)

DV-3 is code complete and awaits SA code review. Branch `feature/prod-2-dv3-schema-scripts`. Files: `supabase/baseline/before-schema.sql` (sha256 `d3731e3fb0d1a58727e4a3bc529b681b66961da172858219322ddb99a72be0d3`, 273 lines), `supabase/baseline/after-schema.sql` (sha256 `812f01367b8272adb589f1f0e3674130f0dd1ef9b5f9d10e838255a2e06c1e67`, 143 lines), two `.gitattributes` lines, and T9, T15, T16, T17 plus 55 mutations in `scripts/__tests__/schemaParityBaseline.test.ts`. The checker is untouched (sha256 still `83cb77ba...fa69`). **Nothing has run against a database:** both files write, so their live gate is U5r.

| Condition | Where it is met |
|---|---|
| C-1 empty-target guard, failing closed | `before-schema.sql` step 2, `DO $guard$`, no exception handler. It refuses on: not `postgres`; rows in `auth.users`; a relation, a function, a type or any other object in `public` (a namespace census like P26's), only extension members excluded; `operator_private` present; `vector` or `btree_gist` installed; `pg_graphql` installed; any of our five bucket ids (the message names the dashboard as the way to clear one, R-4); a trigger on `auth.users`. Every reason is collected and raised at once, with no count and no object of ours named. T9 |
| R-6 event-trigger set | The same guard: the sorted (`COLLATE "C"`) event-trigger names must equal exactly the six. An extra or a missing one refuses. T9, plus mutations that drop a name and that admit `ensure_rls` |
| A-1 end state, not a fixed REVOKE list | Step 4a reads postgres's per-schema default-ACL rows in our schemas from the catalog at run time and revokes every grantee of each, so the file carries no grant list. A per-schema row only adds to the built-in default, and PostgreSQL deletes it once it is empty, so this cannot remove the built-in owner or `PUBLIC EXECUTE` default. Step 4b then refuses unless postgres has no default-ACL row in `public`, `operator_private` or globally. Global rows are not neutralised (undoing one means granting the built-in default back), so one fails closed and SA rules. T9 |
| A-2 global default ACLs | Per the private record, there are none to re-create, so the manifest says "none" (DV-6/DV-10). `after-schema.sql` asserts that production has no global default-ACL row for postgres after the dump, so "none" is checked, not only stated. P15's GLOBAL anchor line proves parity. T16 |
| R-8 extension pins | `CREATE EXTENSION vector WITH SCHEMA public VERSION '0.8.0'` and `btree_gist ... VERSION '1.7'`, then a block that asserts both installed versions in `public`. No `ALTER EXTENSION` anywhere (T15). Created after the guard and before the neutraliser, the safe order A-5 names. T9 |
| C-2 atomicity precondition | Both fragments open with `SAVEPOINT` and end with `RELEASE SAVEPOINT`, and neither holds `BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `ABORT` or a psql meta-command. T15, with mutations for each. `seed-import.psql` (DV-4) must follow the same rule |
| Materialized views (SA code review 8) | Staging has none (inventory: 0 matviews), so there is no `REFRESH`. `after-schema.sql` refuses if the dump ever carries an unpopulated one, and the message says to add the `REFRESH` line. T16 |
| Buckets, the `auth.users` trigger, `bos_cron_run_recording` | `after-schema.sql` steps 1 to 3. The trigger text is OQ-1's. The bucket values are those the tracked migrations set (20260722 + 20261058, 20260726 + 20261071, 20261070, 20261074, 20260916a), and they agree with OQ-8's sizes and type counts. The five rows are counted after the insert. The initialisation row re-runs 20261011's `DEFAULT VALUES` insert. T16 |
| C-4 search path | Every name in both fragments is schema-qualified, catalog names included. T17 |
| F-1 the O-1 tripwire | Neither fragment defines a function or contains the SECURITY DEFINER phrase. The tripwire scans both (they are untracked `.sql` outside the apply folders) and stays green |
| R-10 | No `ALTER ROLE` (T15) |

**OQ-15 classification (the rule for rows inserted by migrations).** Top-level `INSERT` statements in `supabase/migrations/` and `supabase/SQL Scripts/` that target a table outside the seed list:

| Class | Targets |
|---|---|
| (b) initialisation row, in `after-schema.sql` | `bos_cron_run_recording` (20261011) |
| Bootstrap, not seed (section 10) | `admin_users` (20260701) |
| (c) backfills or fixes of staging's own rows, excluded | `business_os_account_plans` (20261005b), `business_subscribers` (20260931), `marketing_consent_events` (20260930), `organization_members` (20260616), `scheduling_meetings` (20261073), `user_capabilities` (20260901), `business_addresses` (20261036, per-user rows). Every top-level `UPDATE` outside the seed list also targets tenant rows. The inserts inside `DO` blocks are in-migration self-checks or the demo-data seeds of 20260804 and 20260807, all excluded |
| Table absent on staging (OQ-15) | `intake_form_templates` (20260728, 20260902); `plans` (`SQL Scripts/20250127_update_pricing_plans.sql`): a read-only `to_regclass('public.plans')` on staging returned null on 2026-11-25 (SA, OQ-15 closed). Neither needs a seed entry or an exclusion; the manifest lists them in this class, and the `T_dump` re-read applies |

**Deviations, for SA to rule on:**
1. The bucket insert has **no** `ON CONFLICT DO NOTHING` (section 5 planned one). The guard has already refused a project holding any of the ids, so a conflict here can only be a fault, and it should fail rather than be skipped. The rows are also counted after the insert, because a platform trigger that skipped a row would otherwise go unseen.
2. Both fragments set `SET LOCAL lock_timeout = '10s'`. The project has no traffic, so a wait means something is wrong. The dump resets `lock_timeout` to 0, which is why `after-schema.sql` sets it again.
3. The guard adds one refusal beyond C-1's list, the namespace census ("any other object in `public`"). It narrows what passes and widens no exclusion.
4. The DV-3 T rows went into the existing suite, as section 13 planned. `scrubSql` now also returns its dollar-body spans, which the new `deepScrub` helper uses. The checker and proof audits are unchanged and still pass.

### SA code review: DV-3 (SA, 2026-11-25)

**Status:** 🔄 Approved with conditions. Reviewed on `before-schema.sql` sha256 `d3731e3f...e0d3` and `after-schema.sql` sha256 `812f0136...1e67`. The checker is unchanged (`83cb77ba...fa69`, re-hashed). SA re-ran the parity suite and the SECURITY DEFINER guard: 201/201.

**What was checked, as it would run** (psql `--single-transaction -v ON_ERROR_STOP=1` on the empty production project):
- **Atomicity.** psql sends BEGIN, so the opening SAVEPOINT succeeds. Without `-1` it errors and ON_ERROR_STOP stops the run before anything has run (C-2 met). RELEASE keeps the `SET LOCAL` and all the work in the outer transaction. NOTIFY is delivered at commit only, so U5r sends nothing.
- **Guard (C-1, R-6): met.** Every C-1 refusal is present, with no handler, and all of them are raised at once. Extension members are the only exclusion. The census is correct as written. Implicit array types and table rowtypes record no namespace dependency, and default-ACL rows record an AUTO (`'a'`) one, so the platform's per-schema default ACLs in `public` do not trip it. Note: an extension *object* installed in `public` does record a NORMAL dependency, so the census also refuses on any extension in `public`. That fails closed, which is the right direction. The six event-trigger names are in C byte order, and `IS DISTINCT FROM` refuses on an extra or a missing one.
- **Pins (R-8): met.** Created after the guard and before the neutraliser, the order A-5 names, and asserted after creation.
- **Neutraliser and end state (A-1): met.** See ruling 6. The unknown-object-type refusal is correct: on PG 17, per-schema rows exist only for r, S, f and T.
- **after-schema.** The trigger is schema-qualified. The bucket values match the tracked migrations: 20260722 + 20261058 for contact-documents, 20261070 for avatars (its own assertion pins `public`), 20260726 + 20261071 for website-images, 20261074, and 20260916a. `bos_cron_run_recording` repeats 20261011's own statement (PK `DEFAULT 1 CHECK (id = 1)`). The table has RLS and no policy, so the insert depends on `postgres` bypassing RLS. The production de-risk reads of 2026-11-25 (trigger creation, the bucket insert, RLS bypass, no existing trigger on `auth.users`) all came back as these writes need. The values are in the private record.
- **Public-repo rule: met.** No ref, host, key prefix, grantee list or ACL content in the two files, the test or the workplan diff. Bucket ids, sizes and MIME types are already public in the tracked migrations. The event-trigger names are platform names, already in R-6. The wording is plain and carries no attack narrative. The U2c record follows `env-change-protocol`: tier, one creation option per step (R-6), before-state private, a probe that can fail, order, rollback, and environments named by role. **Approved.**

**Rulings on Dev's seven questions**
1. **A-2 wording: acceptable.** A-2 put this result in tracked text by design: the file either carries `ALTER DEFAULT PRIVILEGES` lines or it carries none, and both are visible. "Re-creates none" says only that staging matches PostgreSQL's built-in state. It names no grantee, privilege or object. Keep the wording as it is, and do not add anything about the per-schema rows.
2. **No `ON CONFLICT DO NOTHING`: approved.** The guard has already refused any of our ids, so a conflict here can only be a fault, and it must fail. Section 5's `ON CONFLICT` is superseded (F-3). The count after the insert stays.
3. **`SET LOCAL lock_timeout = '10s'` in both: approved.** It is set after the savepoint, so it never runs outside the transaction. It changes nothing in the project, so "nothing before the guard" still holds. Re-setting it after the dump is right, because the dump's `SET lock_timeout = 0` overrides it for the rest of the transaction.
4. **Namespace census: approved.** It narrows what passes and widens nothing. Its message is generic, so a refusal at U5r is read with a catalog query, and SA rules.
5. **T rows in the QA-signed DV-1 suite: approved.** The DV-1 sign-off is keyed to the checker's sha256, not to the test file. QA re-runs the whole suite and confirms that the DV-1 mutation counts are unchanged (23 / 17 / 3) after the `scrubSql` change.
6. **Revoking every grantee, `postgres` and PUBLIC included: approved.** A per-schema row only adds to the global or built-in default, and PostgreSQL documents that a per-schema REVOKE cannot take away what is granted globally or by default. Revoking `postgres` or PUBLIC from such a row therefore removes only the added entry, never the owner's built-in rights or the built-in PUBLIC EXECUTE. The row is deleted once it is empty, which is exactly A-1's end state. `DISTINCT` folds items held from several grantors into one. A dangling grantee makes the REVOKE fail, which is closed.
7. **A future matview REFRESH belongs after the seed import, at the end of `seed-import.psql`, before its RELEASE.** A matview over seeded reference tables refreshed in `after-schema.sql` would be populated from empty tables. The unpopulated-matview refusal moves there too, after any REFRESH lines, if and when staging gains a matview. Until then it stays in `after-schema.sql` as the tripwire. Its message must not send the operator to the wrong file (F-2).

**OQ-15 `plans`: closed.** A read-only `to_regclass` on staging (2026-11-25) returned null. Record `plans` (`SQL Scripts/20250127_update_pricing_plans.sql`) in the "Table absent on staging" class, next to `intake_form_templates`, with that date. It needs neither a seed entry nor an exclusion. The manifest lists it in the same class, and the `T_dump` re-read applies to it as it does to every class.

**Fixes (conditions)**
- **F-1 (Medium, test file only, before QA signs off).** Six safety rules pass on the real text but have no mutation, so nothing proves they can fail. Add one break for each of these guard refusals: a relation in `public`, a function in `public`, `operator_private` present, `vector` or `btree_gist` already installed, a trigger on `auth.users`. Add a sixth that changes the guard's final `RAISE EXCEPTION` to `RAISE NOTICE`. Also suggested: the neutraliser's `IN ('public', 'operator_private')`, the per-schema half of the end state, and an id that differs from its name in the bucket insert. The fragments' sha256 values do not change.
- **F-2 (Low, `after-schema.sql`, re-keys its sha256 before QA).** The matview refusal's message currently says to add the REFRESH line to `after-schema.sql`. Change it to say: add the REFRESH line at the end of `seed-import.psql`, after the seed rows, and move this check there (ruling 7). Update the header item 5 to match.
- **F-3 (Low, workplan).** Record `plans` as above. Add a one-line pointer saying that section 4.2 rows 1 to 3 (the fixed REVOKE list, "PUBLIC is not touched") and section 5's `ON CONFLICT` are superseded by A-1 and by rulings 2 and 6 here.

**Carried forward (not DV-3 blockers; owed before U5r)**
- **DV-6 / section 12.** The U4 and U5 command lines lack `-X`, which D7 requires on every `psql` call. Without it, a local `psqlrc` runs after the `-v` flags and could unset ON_ERROR_STOP. Add `-X` to both.
- **DO, G-2.** The Environment changes records for U2a, U2b, U5r and U5 must exist before U5r.
- **DO, a new read-only probe before U5r:** run the `$guard$` block alone through `execute_sql`. On staging it must raise, listing at least the `auth.users`, relation, function, type, object, `operator_private`, bucket and trigger reasons. On production it must pass. This is the only proof before U5r that the guard refuses against a real catalog, not just in Jest. The block reads only, and its message carries no count and no object name.
- **U5r watch item.** The bucket insert fires `storage` triggers while the dump's empty `search_path` is in force. A platform trigger function that relies on `search_path` would fail there. That failure is closed, and it is fixed forward at U5r, never by widening the guard.

### Code Approved for QA: Yes, conditionally: after F-1 and F-2, on the new `after-schema.sql` sha256 and the unchanged `before-schema.sql` sha256 `d3731e3f...e0d3`. The live gate stays U5r.

### Dev response to the DV-3 code review (Dev, 2026-11-25)

| Fix | Done | Where |
|---|---|---|
| F-1 | Six required breaks: the relation check, the function check, the `operator_private` check, the installed-extensions check and the `auth.users` trigger check each removed, and the guard's final `RAISE EXCEPTION` changed to `RAISE NOTICE`. The three suggested breaks as well: the neutraliser limited to `public`, the per-schema half of the end state removed, and a bucket id that differs from its name. Each goes red with its own complaint. `before-schema.sql` is unchanged, sha256 still `d3731e3fb0d1a58727e4a3bc529b681b66961da172858219322ddb99a72be0d3` | test file |
| F-2 | Header item 5 and the refusal message now say the REFRESH goes at the end of `seed-import.psql`, after the seed rows and before its RELEASE, and that the check moves there with it (ruling 7). A new T16 rule pins the message, and one mutation (pointing it back at `after-schema.sql`) goes red. New `after-schema.sql` sha256: **`f4a1fdc4d81e0f65526ffd7b8ee941c9b45ceb18fceac9afd6aa2ad749e61ec8`** (146 lines) | `after-schema.sql`; test file |
| F-3 | `plans` is recorded in the "Table absent on staging" class with the 2026-11-25 result. Pointers added at section 4.2 (rows 1 to 3 superseded) and at section 5's bucket row (`ON CONFLICT` superseded) | this workplan |

Jest: the parity suite is 127/127. With the SECURITY DEFINER guard, the Tailwind escape guard and the migration number guard it is 223/223, and a strict `tsc` of the test file is clean. Mutation counts per group: checker 28, proof 17, step 3 (each equal to `origin/main`, so the `scrubSql` change moved none of them), before-schema 44, after-schema 21. The checker count is 28, not the 23 quoted in ruling 5: DV-1 had 23, and R-7 added 5.

### Dev response: DV-2, DV-4, DV-5 (Dev, 2026-11-25)

DV-2, DV-4 and the seed half of DV-5 are code complete and await SA code review. Branch `feature/prod-2-seed-and-proof-scripts`. **Nothing has run against a database.** The checker, before-schema, after-schema and the parity proof pair are unchanged (`83cb77ba...fa69`, `d3731e3f...e0d3`, `f4a1fdc4...61ec8`, `e42f6107...60d7`, `b3f6d79c...0376`).

| File | sha256 | Lines |
|---|---|---|
| `scripts/check-baseline-seed.sql` | `f634056a2286dd2420916ad7c6b589df5840fa447ca99e4f26478823326161a1` | 274 |
| `supabase/baseline/seed-export.psql` | `fdb93ecdc0c35899d755ed2fc8e688678deec8e9e08669cafb32f7facd88da82` | 269 |
| `supabase/baseline/seed-import.psql` | `0129ede5582c0f4525dfd2678f1221c149e8d21a0474205d1ed088304150663d` | 283 |
| `supabase/baseline/prove-seed-checker-can-fail.psql` | `caced3e118f3dea519d2854dd4c5846049acb87aa443ce0b7557af2923bf37d4` | 360 |
| `supabase/baseline/prove-seed-checker-step.psql` | `7c7bcc146648d1abfa9d46341265aec2c1423f930ff04562930770cf276a613d` | 22 |

Plus five `.gitattributes` lines and T3, T8, T18 to T21 with 100 mutations in `scripts/__tests__/schemaParityBaseline.test.ts` (238/238).

**How the copy is proven.** The export runs the seed checker inside its own snapshot and writes its 25 rows to `seed-check-export.csv`. The import loads the 19 tables, runs the same checker, and refuses unless every row equals the export's, the context first. So U5 can only commit a seed that matches the staging snapshot row for row, and the SEED KEY of record is the one the import prints. DO-5's later `execute_sql` runs are information: staging's reference data may have been edited since.

| Condition | Where it is met |
|---|---|
| B-9 context a gate | S00 prints TimeZone, DateStyle, IntervalStyle, extra_float_digits, bytea_output and server_encoding, and CONTEXT KEY is its hash (unequal means VOID). Both seed files also **pin** the same six values with `SET LOCAL`, so a value reads back exactly as it was written and the two CONTEXT KEYs match whatever the console sets. T18, T19, T20 |
| C-2 atomicity | The import opens with `SAVEPOINT baseline_seed_import`, releases it last, and holds no transaction control (the coordinator's constraint b: U5r wraps it in an outer BEGIN ... ROLLBACK). The checker holds none either. The export is staging-only, has its own BEGIN and ROLLBACK, and its header says it is never in a U5r/U5 file list (constraint c). T18 to T20 |
| C-4 search path | Every name in the import and the checker is schema-qualified. T20, T18 |
| D-1 identity columns | None exist (OQ-5). Both guards refuse a generated or identity column, so a new one goes to SA before it can be mishandled |
| D-2 trigger by name | Retired by R-2. The import refuses if a user trigger on a seed table fires on INSERT, and nothing is disabled |
| D-3, D-5 | Closed in the private record. OQ-15 classes as in the DV-3 response: class (b) is in `after-schema.sql`, `admin_users` is bootstrap, class (c) is excluded, and the two absent tables need nothing |
| R-2 | The six columns are nulled at the source: the five tables that carry them go through `jsonb_populate_record(NULL::<table>, to_jsonb(src) - <columns>)`, which keeps every other column as it is with no hard-coded column list (four seed tables have no tracked DDL). The export guard refuses if a nulled column is missing, or if any foreign key out of a seed table leaves the seed set through a column it does not null, so no other user id can reach a file. Exactly two `setval` calls; both guards and S21 pin the owned-sequence list. Each copy is ordered by the primary key the guard asserts |
| R-3 | The `admin_users` key is written as an empty JSON array; the guard refuses unless the value column is jsonb; S06 applies the same transform. Dynamic-reader check: on this branch no code reads the key or the `admin` category by name, so leaving it empty breaks nothing |
| DV-3 ruling 7 | The REFRESH slot is the last step of the import, after the comparison and before the RELEASE. T20 pins the order |
| F6 (the old D5) | `prove-seed-checker-can-fail.psql`, step E01. E00 (context), E02 (a row removed), E03 (the initialisation row removed) and E04 (an id above its sequence) prove the other gates. T21 |
| Coordinator constraints (a) and (d) | No seed file sets `client_min_messages`, so warnings stay visible. Encoding: both seed files set `client_encoding` to UTF8 themselves, and every hash is computed on the server, so the console code page cannot change the SEED KEY |

**Decisions for SA**
1. **The comparison inside the import is the run of record** for L6. Any difference refuses the apply. The alternative, comparing two `execute_sql` runs afterwards, races admin edits on staging.
2. **The jsonb round trip** for the five tables with nulled columns. The guard refuses `json` columns, because those would come back reformatted. Any other loss would show up as a differing row in the comparison, which refuses the apply.
3. **A missing seed table is an SQL error** in the checker, not a FAIL row (static SQL, every name explicit). The empty-project proof stays with the parity checker's F1.
4. **No lines mode in the seed checker.** A difference is narrowed down from the per-table rows, then from the CSV files in the private folder.
5. **L7 (`operator_private.secrets` empty on production) is not in the seed checker.** Every seed file is tested to name nothing in `operator_private`. DO's one-line count stays a separate probe.
6. **The seed proof is a separate file pair**, so the signed parity proof is untouched. It has no `may_refuse`: postgres owns every seed table. It sets `client_min_messages = error` like the parity proof. Constraint (a) names the DV-2/DV-4 files, so SA should confirm the proof keeps that line. If not, Dev removes it.
7. **Emptiness is `pg_relation_size(...) > 0`** (no dynamic SQL): a table the dump creates has no page until a row is written.
8. **Artefact tripwire, not `.gitignore`:** a Jest rule fails if a seed CSV, a proof scratch file, a dump or a rendered `schema.*` sits in the repo root or `supabase/baseline/`, because the files go to the current folder.

**Owed elsewhere (not Dev this round):** DV-6 README items: the D-6 live-price exception for `ai_model_pricing`, the `admin_users` key in the bootstrap row ("left empty, legacy key, no reader"), and the seed CSV sha256s plus the SEED KEY in the manifest. The runbook (DO): U4 adds `Tee-Object "$B/seed-export.log"`, and a U6 line for the seed proof. **D-4 is still open:** the user or BA reviews the `system_settings_config` flags for production intent before U4.

### SA code review: DV-2, DV-4, DV-5 (SA, 2026-11-25)

**Status:** 🔄 Approved with conditions. Reviewed on the five sha256 values in the table above. The protected files are byte-identical to `origin/main`: the checker, before-schema, after-schema and the parity proof pair. SA re-ran the parity suite: 238/238.

**As it would run**
- **U4, the export.** It uses one read-only, repeatable-read snapshot. `\set ON_ERROR_STOP on` holds even without the `-v` flag. Under `--single-transaction`, the file's own BEGIN only warns, so the run stays in a read-committed, read-write transaction, and the guard's isolation check refuses it. The six context pins are `SET LOCAL`, so the CONTEXT KEY on both sides is pinned, not just reported. The checker's own `SET default_transaction_read_only` is harmless inside both transactions: it never changes the transaction already open. `QUIET` keeps command tags out of the two CSVs. psql's CSV output and `COPY ... (FORMAT csv)` agree on quoting and on NULL, given `-X`.
- **U5, the import.** The files are text: SAVEPOINT, the temp tables, the guard, 19 loads with HEADER MATCH and the foreign keys left on, then `setval`, the checker, and a full row-by-row comparison with the export, context first. A difference of any kind refuses. `setval` is STRICT, so an empty table leaves its sequence unset, and S03 or S16 then fails VERDICT. The emptiness test cannot pass a table holding data.
- **U6, the proof.** E00 to E04 each move what they claim to and nothing else. E04 moves an id with an UPDATE, which a rollback undoes. AFTER re-reads in a fresh transaction. No tracked DDL references `help_articles` or `website_archetypes`, so E02 and E04 should not hit a foreign key. If one does, the step reports SCRIPT ERROR, which fails closed.
- **Runbook constraints:** (a) met for DV-2 and DV-4. (b) met: no top-level transaction control in the import or the checker. (c) met. (d) met: the hashes are server-side and both seed files pin UTF8. (e) met: the REFRESH slot is the last step before the RELEASE, and T20 pins it.
- **Privacy: met.** No seed value, ref, host or ACL in tracked text. Table and column names are schema, and section 6.1 already lists them. E01 picks its column at run time, so the F6 column never lands in text. The region and plan lines in the task list were already public before this branch. The wording is plain.

**Rulings on Dev's eight decisions**
1. **The in-import comparison is the run of record: approved.** It is the only comparison that cannot race an admin edit on staging. The DO-5 `execute_sql` runs are information only.
2. **Superseded by SA ruling 2026-12-05, the seed JSON null (section 19, "SA ruling 2026-12-05: seed export JSON null").** The "fails closed at U5r" case below happened: U5r refused on a NOT NULL `value` in `system_settings_config`. The export now uses the source row as the base, so a JSON null is no longer lost. The original text stays as the record: **jsonb round trip: approved, with one accepted limitation for the README (DV-6).** `jsonb_populate_record` turns a top-level JSON `null` in a jsonb column into SQL NULL. `to_jsonb` writes both as `null`, so the comparison cannot see the change. This affects only jsonb columns of the five rebuilt tables. The API returns `null` for both, so the app sees no difference, and a NOT NULL column fails closed at U5r. Every other loss shows up as a differing row and refuses.
3. **A missing table is an SQL error: approved.** It fails closed, and F1 owns the empty-project proof.
4. **No lines mode: approved.** It would print reference rows. Narrow a difference with the per-table rows, then with the private CSVs.
5. **L7 outside the seed checker: approved.** DO's count-only probe for L7 goes in the U6 runbook.
6. **`client_min_messages = error` in the seed proof: approved.** Constraint (a) protects the U4, U5r and U5 logs, where any WARNING is a stop. The proof runs at U6 in its own transactions, it is graded by its PROVEN/FAIL rows, and it mirrors the signed parity proof (DV-1 code review 4). It sets the level after its BEGIN, so the "already in a transaction" warning under `-1` stays visible. Condition S-3.
7. **Emptiness by `pg_relation_size`: approved.** It is conservative: a table that ever held a row refuses.
8. **The artefact tripwire alone: not sufficient.** The Jest rule only detects a file once someone runs Jest, and CI runs only after a push, and a pushed branch already publishes the file. Prevention is `.gitignore`. Keep the tripwire too: it reads the filesystem, so it still sees ignored files (S-2).

**Fixes (conditions)**
- **S-1 (Medium, test file only).** Several refusals pass on the real text but no mutation proves they can fail. Add a break for each:
  - **Import guard:** `RAISE EXCEPTION` changed to `RAISE NOTICE`; the not-`postgres` refusal; the missing-table count (`<> 19`); the generated-or-identity refusal; the VERDICT PASS half of the export-row check.
  - **Import comparison:** its own 25-row VERDICT PASS check.
  - **Export guard:** the jsonb settings-value refusal; the `to_regclass IS NULL` half of the table check.
  - **Seed proof:** the staging guard's RAISE.
- **S-2 (Medium).** Add `.gitignore` lines for these artefacts, anchored to the repo root and `supabase/baseline/`. The patterns should match the tripwire's regex:
  - `seed-*.csv`, which covers `seed-check-*.csv` and `seed-proof-run.csv`
  - `parity-proof-run.csv`
  - `*.dump`
  - `schema.sql`, `schema.list` and `schema.filtered.list`

  First check that no tracked file matches.
- **S-3 (Low; re-keys the proof's sha256).** Add to the seed proof header: "never part of the U5r or U5 file list". Its ROLLBACK would end the apply transaction. Pin the line in T21.

**Live gates**
- **The export's `$guard$` block alone: required before QA signs off, not before this approval.** Run it read-only. On staging, run it inside `begin isolation level repeatable read read only; ... rollback;`, and it must pass. On production it must refuse. It is the only check before U4 that the guard's PK, FK, jsonb and json predicates hold on the real catalog.
- **DV-2's live gate is met** by the 2026-11-25 run: 25 rows, VERDICT PASS 22/0, 954 rows in total, S20 one row, S21 clear and exactly the two owned sequences. The second byte-identical run named in the gate is still owed, unless it was already done.
- **Owed before U4:** D-4. **Owed in DV-6:** the README's list of the files U5 and U6 write into the private folder (`seed-check-import.csv`, `seed-proof-run.csv`), the Q1 known limit (section 19, seed export JSON null; ruling 2 superseded), and `-X` on U5 (DV-3 carry-forward).

### Code Approved for QA: Yes, conditionally: after S-1 to S-3 and the export guard probe, on the checker, export and import sha256 values above and the proof's new sha256. The live gates stay U4, U5r and U6.

### Dev response to the DV-2/4/5 code review (Dev, 2026-11-25)

| Fix | Done | Where |
|---|---|---|
| S-1 | Eleven new breaks, each red with its own complaint. Import guard: RAISE EXCEPTION changed to RAISE NOTICE, the not-postgres refusal, the 19-table count, the generated-or-identity refusal, and the VERDICT PASS half of the export-row check. Import comparison: its own row count, and its VERDICT PASS half. Export guard: the jsonb settings-value refusal, and the `to_regclass IS NULL` half of the table check. Seed proof: the staging guard's RAISE downgraded to a notice. | test file |
| S-2 | `.gitignore` gains twelve anchored lines: `seed-*.csv`, `parity-proof-run.csv`, `*.dump`, `schema.sql`, `schema.list`, `schema.filtered.list`, once for the repo root and once for `supabase/baseline/`. `git ls-files -ci --exclude-standard` lists 0 tracked files, so nothing tracked is newly ignored. `git check-ignore` shows each artefact name ignored and the five seed files and both fragments not ignored. The Jest tripwire is kept; it reads the filesystem, so it still sees ignored files. One consequence, for the record: the O-1 tripwire lists files with `--exclude-standard`, so an ignored rendered `schema.sql` is now hidden from it, and the Jest tripwire is what catches one | `.gitignore` |
| S-3 | The seed proof header says it is never part of the U5r or U5 file list, because its ROLLBACK would end the apply. T21 pins the line, and one break removes it. New sha256 **`c166a79a770c6c5d8e3e28fa0f04e9eb961b6e05794d918081a18c93fe288051`** (364 lines) | `prove-seed-checker-can-fail.psql`; test file |

Unchanged: the checker `f634056a...61a1`, the export `fdb93ecd...da82`, the import `0129ede5...663d`, the seed step `7c7bcc14...613d`, and every protected file. Jest: the parity suite 249/249; 369/369 with the SECURITY DEFINER guard, the Tailwind escape guard, the migration number guard and the live-price guard. Mutation counts: checker 28, proof 17, step 3, before-schema 44, after-schema 21 (all unchanged), seed checker 23, seed export 28, seed import 42, seed proof 15, seed step 3. The typecheck re-ran in full: 1,846 diagnostics (1,407 semantic), no heap trace, 0 in the test file. **Still owed before QA signs off:** the export `$guard$` probe on both projects (SA live gates).

### Dev: C-1 bucket fix and the OQ-15 re-run (Dev, 2026-11-29)

Branch `fix/prod-2-after-schema-buckets` (off `origin/main` `e91986b1`). Awaiting SA code review. Nothing has run against a database; the live gate stays U5r.

**C-1: staging has four buckets, not five.** DevOps found (read-only, 2026-11-29) that `business-data-exports` is gone from staging. The tracked record agrees: `supabase/migrations/20261135_drop_business_os_data_exports.sql` line 11 says the bucket "is not touched here. It is deleted in the Storage dashboard after this file and its checker", and the MX-7 workplan's status line records "bucket deleted" in the 2026-11-26 sitting (its E-25 row already named the three baseline places and handed them to this stream). The app stopped using it in MX-7: `lib/business-os/purge/descriptors.ts` no longer has its storage descriptor, and the cleanup function of 20261134 no longer names it. With five rows, U5r would give production a bucket staging lacks, and P20 (which reads every `storage.buckets` row) would fail.

| File | Change |
|---|---|
| `supabase/baseline/after-schema.sql` | The insert carries four rows; the `$buckets$` count checks the four ids and `<> 4`; header item 2 and the step comment say four and why. Still ASCII, LF, 146 lines. sha256 `f4a1fdc4d81e0f65526ffd7b8ee941c9b45ceb18fceac9afd6aa2ad749e61ec8` -> **`028a243e248b696283c93ebe39eb79104d58751dbf63e1ab47388b55b81727e8`** |
| `supabase/baseline/before-schema.sql` | **Unchanged**, sha256 still `d3731e3fb0d1a58727e4a3bc529b681b66961da172858219322ddb99a72be0d3`. Its C-1 guard still refuses on all five ids, the retired one included (see question 1) |
| `scripts/__tests__/schemaParityBaseline.test.ts` | `BUCKETS` now lists the four carried buckets; a new `RETIRED_BUCKET_IDS` holds `business-data-exports`. T9: the guard must refuse on exactly the four plus the retired one. T16: the insert and the count must be exactly the four, the count's number follows `BUCKETS.length`, and a retired id may appear in neither. Mutations: "a bucket dropped" now drops `website-images` (it used to drop the retired row); new breaks: the retired id dropped from the guard (before-schema), the retired bucket put back in the insert, the count left at five, the retired id put back in the count (after-schema). Each goes red with its own complaint |

Every DV-3 rule still holds and is still pinned by T15/T17: savepoint first and release last, no transaction control, no meta-command, no `IF NOT EXISTS` or `ON CONFLICT`, no grant or revoke, no function, every name schema-qualified, ASCII. Nothing else in `supabase/baseline/`, `scripts/check-baseline-seed.sql` or `scripts/check-schema-parity.sql` names the bucket: the seed files never did, and the parity proof's D20 picks its bucket at run time (the first id in byte order, `avatars`).

**G-c: the OQ-15 rule re-run for files added after the DV-3 classification (2026-11-25).** Files in `supabase/migrations/` added since: 20261134 to 20261138 (five). The rule also covers `supabase/SQL Scripts/`, where two non-rollback files were added: `20261123_settle_trigger_repair.sql` and `20261139_support_email_config.sql`. Read as SQL text only.

| File | Top-level INSERT / UPDATE | Class | Where it belongs |
|---|---|---|---|
| 20261134 (cleanup function, generated) | None. Its writes are inside the `$operator_cleanup$` function body; the two `DO` guards only read | Not a row insert | Nothing: the dump carries the function |
| 20261135 (drops the old export table and start function) | None. Guards, `DROP`s, `NOTIFY` | Not a row insert | Nothing: the table is absent from the dump. The bucket half is C-1 above |
| 20261136 (`scheduling_meetings.billable`, `makeup_billable`) | None. Two `ADD COLUMN` and two comments; no backfill | Not a row insert | Nothing: the dump carries the columns |
| 20261137 (`issue_reports`) | None. Table, RLS, one policy, grants, read-only `DO` checks | Not a row insert | Nothing. The table has a `user_id` column, so it is a tenant table, outside the seed list by rule |
| 20261138 (cleanup function, generated) | None, as 20261134 | Not a row insert | Nothing |
| `SQL Scripts/20261123_settle_trigger_repair.sql` | None. Its one `UPDATE` is inside the `$settle$` trigger function body | Not a row insert | Nothing: the dump carries what is live on staging (it is recorded as applied 2026-11-26) |
| `SQL Scripts/20261139_support_email_config.sql` | One `INSERT INTO system_settings_config` (`support_email`) | Outside the rule: `system_settings_config` is seed table 6, so the rule ("a table outside the seed list") does not apply | The seed copy, if the row is on staging at `T_dump`. See question 2 |

The rollback files added with them are not classified: they are not on the forward path, and their writes are either inside function bodies or a `DELETE`. **Result: no new class (a), (b) or (c) row, so no seed-list or `after-schema.sql` change comes out of G-c.**

**For SA:**
1. **The guard keeps the retired id.** `before-schema.sql` still refuses if a `business-data-exports` bucket exists on the target. Kept because the brief keeps that file's sha256, and because it fails closed: a production project holding that bucket would fail P20 against staging, so refusing before anything is applied is the right direction. The alternative is to drop the id from the guard too, which re-keys `before-schema.sql` and its QA. The test pins whichever SA rules (`RETIRED_BUCKET_IDS`).
2. **`20261139_support_email_config.sql` (SQL Scripts, merged 2026-11-29).** (a) If it is applied on staging before U4, the seed copy carries the row and `system_settings_config` goes from 217 rows to 218. No code pins a row count (checked: neither the seed checker, the export nor the import hard-codes 217 or 954), but section 6.1 and the DV-2 live-gate wording do, so the counts are read at `T_dump`. If it lands after U4, it is a forward-rule item, applied to both. Whether it is applied on staging is a DO read. (b) It is a `SQL Scripts` file with no migration of the same number and no `_rollback` suffix, so the D9 frozen-list guard (DV-6) has to list it or it fails. Not this slice's code.
3. **No widening of this slice beyond Task 1.** The only code changes are the two files above.

### SA code review: C-1 bucket fix and the OQ-15 re-run (SA, 2026-11-29)

**Status:** 🔄 Approved with conditions. Reviewed on `after-schema.sql` sha256 `028a243e...727e8` (was `f4a1fdc4...61ec8`) and `before-schema.sql` `d3731e3f...e0d3`, byte-identical to `e91986b1`. Three files changed in the working tree: the fragment, the parity test and this workplan. Conditions K-1 and K-2 are workplan text only and re-key no file. `origin/main` has since moved by one PR (#715), which touches no baseline file, checker, seed file or this test; RM syncs it in as usual.

**What was checked**
- **The fact.** 20261135 line 11 leaves the bucket to a dashboard delete after the file; the MX-7 workplan's status line and its change record 3 record that delete on staging on 2026-11-26 (before-state: 5 buckets in total). MX-7 M-3 records that the new production project never had the table or the bucket. DO's read-only finding agrees. Four rows is right.
- **The diff, as it would run.** One insert row removed; the count names the four ids and checks `<> 4`. The four remaining rows are byte-identical to the merged file, so the DV-3 value check against the tracked migrations still holds. Nothing else in the file moved. 146 lines, LF in the index and the working tree (`eol=lf`), 0 CR, 0 non-ASCII bytes.
- **T15, T16, T17: still met.** Savepoint first and release last, no transaction control, no meta-command, no `IF NOT EXISTS` / `ON CONFLICT` / `OR REPLACE`, no handler, no grant, no function, every name schema-qualified.
- **Tests, re-run by SA.** Parity suite 253/253; 373/373 with the SECURITY DEFINER surface, Tailwind escape, migration-number and live-price guards. Mutation counts confirmed from the verbose run: before-schema 45, after-schema 24. The harness asserts each break changed the real text, and each new one matches its own complaint. The count regex follows `BUCKETS.length`, so the pin cannot drift from the list.
- **SA's own breaks** (a scratch test, deleted after the run), all as expected: the retired id swapped in for a carried one in both the insert and the count, count still 4 (red, three complaints including the retired one); `contact-documents` made public (red); the count at `<> 3` (red); the guard's retired id renamed (red); an extra id in the guard (red); a quoted retired id in a comment only (clean: comments are blanked before the retired check, so no false positive).
- **D20** picks its bucket at run time (the first id in "C" order), confirmed in `prove-checker-can-fail.psql`. No other baseline, checker or seed file names the bucket or the dropped table.
- **Public-repo rule: met.** The added lines carry bucket ids, sizes, file names and migration numbers only. No host, ref, key, grant content or personal path.
- **G-c table: agreed.** SA re-read the five migrations and both SQL Scripts files. No new class (a), (b) or (c) row. Additions under ruling 3.

**Rulings on Dev's questions**
1. **Keep the retired id in the `before-schema.sql` guard. No file change, and QA is not reopened for that file.** It fails closed and refuses only a state that is already wrong: a production project holding that bucket would fail P20 against staging, and section 9 item 4 forbids creating one in the Storage settings. Production never had it (MX-7 M-3), and QA's 2026-11-25 read-only guard run passed on production on this exact sha256. Keeping the file unchanged keeps that live evidence valid; removing the id would throw it away for no change in behaviour. This supersedes the "move to four" wording of MX-7's M-2 hand-off **for the guard only**; the insert, the count and the test did move. `RETIRED_BUCKET_IDS` pins it. The refusal message ("one of our bucket ids already exists") still gives the right remedy, the dashboard delete.
2. **`20261139_support_email_config.sql` is applied on staging** (main session, read-only, 2026-11-29: `system_settings_config` 218 rows, exactly one `support_email` row), so the seed carries the row at `T_dump`. Record the change as a dated snapshot; do not rewrite what was met:
   - (a) **Section 6.1 (K-2).** Table 6 becomes "218 (217 until 2026-11-29: `support_email`, SQL Scripts 20261139)". The heading total is **not** changed to 955 on this read, because only table 6 was re-counted. It reads "954 at the DV-2 live gate, 2026-11-25; re-counted at `T_dump`", plus one line under the table: these counts are a snapshot. The authority at U4 is the seed checker's S01 to S19 at `T_dump`, recorded in the manifest, and at U5r/U5 the import's comparison with the export, never this table.
   - (b) **The DV-2 live-gate line in the task list (K-2).** The gate is met: both 2026-11-25 runs are recorded in section 20 (VERDICT PASS 22/0, the second byte-identical), so mark it ✅ with that date. Reword "equal to section 6.1 (954 in total)" to "equal to a same-sitting count of the 19 tables (954 on 2026-11-25)", so that any later re-run, for example after a checker re-key or at `T_dump`, is not read against 954 and failed for a reason that is not a defect. The section 19 and section 20 records of 2026-11-25 stay as written.
   - (c) **Nothing else pins it.** SA confirmed that no 954 or 217 appears in the seed checker, export, import, seed proof, step or the test. The checker's 25 output rows and the import's 19-table count are unaffected. The SEED KEY changes, by design, and is read at export.
   - (d) **OQ-6 (widened, D-3).** The new value is an email address, so the private OQ-6 record gains one email-looking value in `system_settings_config`. SA classifies it **seed as is**: it is the code's own default address, the same on both environments, and editable in the admin settings afterwards. Nothing goes on the B1g bootstrap list. The main session adds the line to the private record before U4 (K-3).
   - (e) **D9.** The frozen list (DV-6, not built yet) is taken from the tree when DV-6 is built. Both `20261139_support_email_config.sql` and its `_rollback.sql` must be on it: neither has a migration of the same number, so the pairing rule would fail either one left off. DV-6 owns this; nothing changes in this slice. For DV-6's README: this is a new hand-run script numbered above today's H, which is allowed only because `T_dump` has not happened. After `T_dump` the same change must be a migration with a checker, applied to both projects. Suggestion (Low): the next migration skips 20261139, so the number means one thing.
3. **Other drift of the same kind.**
   - **K-1 (Medium, workplan text, before QA).** Step U5's probe (3) still says "5 bucket rows". It is the user-run post-apply probe, so as written it fails a correct apply. Change it to 4. T10 still says "44 breaks of `before-schema.sql` and 21 of `after-schema.sql`": add "(45 and 24 since the C-1 fix, 2026-11-29)". OQ-8's row ("the 5 buckets") records the question as asked and may stay.
   - **Watch item for DO: issue reporting slice 2.4 adds a private bucket** (its requirement, screenshots). If it lands on staging before `T_dump`, `after-schema.sql`, `BUCKETS` and the guard need it, which re-keys both fragments and reopens QA. If it lands after `T_dump`, the forward rule carries it and the baseline does not change. Either way it is not silent (P20 fails at U5r), but finding it there costs a sitting. DO adds one read-only check to the `T_dump` sitting: staging's bucket ids equal `BUCKETS`.
   - **Nothing else.** 20261134 and 20261138 name three bucket ids inside the cleanup function body: app code, carried by the dump, consistent with four buckets. 20261135's table drop: no baseline file names the table. 20261136: columns only. 20261137: a tenant table, outside the seed list by rule, and no seed table references it. H moves with these files and is read at `T_dump` (OQ-12).

**Fixes (conditions)**
- **K-1 (Medium, Dev, workplan only, before QA signs off):** the U5 probe count 5 -> 4, and the T10 mutation counts.
- **K-2 (Low, Dev, workplan only, before QA signs off):** section 6.1 and the DV-2 gate line, as in ruling 2 (a) and (b).
- **K-3 (Low, main session, private record, before U4):** the OQ-6 line for `support_email`.

**For QA:** re-run the parity suite and the four guards. Confirm `before-schema.sql` is byte-identical to `origin/main`, and the `after-schema.sql` sha256 above. Confirm that against the merged file only the one insert row, the count and the comments changed. Try at least one break of your own on the retired-id check. Confirm K-1 and K-2 landed. The 2026-11-25 guard probe on both projects stays valid because `before-schema.sql` is unchanged; this slice needs no new live probe.

### Code Approved for QA: Yes, conditionally: after K-1 and K-2 (workplan text only, no sha256 change), on `after-schema.sql` `028a243e...727e8` and the unchanged `before-schema.sql` `d3731e3f...e0d3`. The live gate stays U5r.

### SA ruling 2026-12-05: U5r extension versions

**Status:** 🔄 Revision Required (small). `before-schema.sql` and its test change. The checker, the proof, `after-schema.sql`, the seed files and the U3/U4 artefacts do not.

**The failure.** The U5r rehearsal ran on the empty production project (inside BEGIN ... ROLLBACK, `-X`, ON_ERROR_STOP). `CREATE EXTENSION ... VERSION` printed one WARNING per extension: only superusers can specify extension versions, so the default was installed. This is the platform's supautils rule, and `postgres` is not a superuser there. The `$extensions$` block then refused, so psql exited 3 and nothing was kept. The read-only post-check found the project empty, with no open transaction. The guard worked as designed. The fault is in R-8: SA read "0.8.0 is listed in the available versions" as "0.8.0 can be installed". It cannot be, by the role that applies the baseline. Lesson: an availability read does not prove that the applying role can install a version. Production installs `default_version` only: vector **0.8.2** and btree_gist **1.7**. Staging has vector 0.8.0, which is the only version its image offers, and btree_gist 1.7. So btree_gist matches and vector cannot match until staging's image is upgraded.

| # | Question | Ruling |
|---|---|---|
| X-1 | `before-schema.sql` fix shape | **Approved, with one change: pin vector to exactly `0.8.2`, not a range.** (a) Drop both VERSION clauses: `CREATE EXTENSION vector WITH SCHEMA public;` then `CREATE EXTENSION btree_gist WITH SCHEMA public;`. Keep the same order and `WITH SCHEMA public`, and add no `IF NOT EXISTS`, because the guard has already refused a project where either is installed. (b) `$extensions$` asserts `vector` = `'0.8.2'` and `btree_gist` = `'1.7'` exactly, both in `public`, with the count `<> 2`, no exception handler, and the message updated to name 0.8.2. **Why exact:** at U5 this assertion is the only pre-commit gate on the version. The P-row comparison runs after the commit. A range would let a default that moved between U5r and U5 (a platform patch to 0.8.3) commit a version nobody reviewed. That version could add member objects (P17, P26) and break the derived key in X-2. An exact pin fails closed inside the transaction, and SA rules. The cost is a refusal if the default moves, and that is the outcome we want. (c) The comment says why: the applying role cannot give a VERSION clause on this platform (supautils), and the platform installs the default and warns. The assertion pins the default that U5r reviewed, so a moved default fails closed. Staging stays at 0.8.0 as the recorded known difference (this ruling). Never `ALTER EXTENSION ... UPDATE` on one environment alone. Name environments by role only. (d) Suggested, not required: append the versions found to the refusal message, read in the same block, so the next refusal needs no catalog query |
| X-2 | P16 and the PARITY KEY | **(a): no checker change, and a recorded known difference, compared by a derived key.** (b) would add a vector special case to a generic checker, permanently blind it to patch drift, and cost a new sha256, Dev, QA, a DO-1b re-run and a re-taken empty-project key, two days before launch. The difference is one field on one line, so derive it exactly instead of loosening the check. **DO's derivation (read-only, staging, hashes only):** (1) Read staging's P16 lines with the checker's own P16 `format()` over `pg_extension` in our schemas. This is structure and no grant data, so it may go through `execute_sql`. **Self-check A:** md5 of those lines, sorted `COLLATE "C"` and joined by LF, equals staging's printed P16 md5. If not, stop. (2) Replace `vector \| version=0.8.0 \|` with `vector \| version=0.8.2 \|` in exactly one line and change nothing else (schema and owner stay staging's). The md5 of the result is **F16'**. (3) **Self-check B:** md5 of staging's 26 printed P01 to P26 fingerprints, joined by `,` in section order, equals staging's printed PARITY KEY. If not, stop. (4) **K'** is the same md5 with P16's fingerprint replaced by F16'. Record F16' and K' privately, next to staging's keys at `T_dump`. **The restated equality rule (U5r probe 1, U5/F4 probe 1, section 7.1 reading rule, section 9 rule 3) until the follow-up in X-4 lands:** VERDICT PASS, 39 rows, G1 none; CONTEXT KEY equal to staging's; P01 to P15 and P17 to P26 byte-equal to staging's (line counts included); P16 reads `2 lines, md5 F16'`; PARITY KEY = K'. Anything else is a FAIL, and SA rules. **P17 and P26 are not part of the known difference.** If either differs, DO does not widen the difference. It stops and SA rules. I1 differs as expected (17.12 against 17.4). I2 differs as expected (R-9: vault). I3 is unaffected. Under section 8.4's catch-up, recompute K' from live staging's fingerprints |
| X-3 | Is 0.8.0 to 0.8.2 safe for our schema? | **Yes, with one check.** Our dumped objects reference vector by name: column types, HNSW or ivfflat opclasses and operators in indexes and function bodies. 0.8.1 and 0.8.2 are patch releases of the same SQL API. If one of them removed an object our dump uses, the restore would fail at U5r under ON_ERROR_STOP and roll back, so that risk fails loudly, not silently. Production holds no index data, so on-disk format does not apply. Vector values in seed rows, if any, go through text I/O, which is unchanged, and the seed checker compares them. The one silent risk is a **different member set**: a function, operator, opclass or cast added in 0.8.1 or 0.8.2. That would move P17 (member function identities) and P26 (per-catalog census), which X-2 does not excuse. **Check XC-1 (DO or Dev, a desk check, no environment touched, before the U5r re-run; blocking, but it takes minutes):** read pgvector's public SQL at tags v0.8.0 and v0.8.2. Compare the install scripts' CREATE statements and read the upgrade scripts 0.8.0 to 0.8.1 and 0.8.1 to 0.8.2 for any CREATE, ALTER or DROP. Record the result in this workplan. If no object is added or removed, P17 and P26 are expected to be equal at U5r. If any is, stop, and SA rules before U5r (the likely ruling: a named addition to the known difference). The re-run of U5r is the binding check either way, through P17 and P26 equality. A separate rolled-back production probe is **not** required, because U5r already is one |
| X-4 | Effect on U5, U6, D8/D9/R-8, the ALTER rule and the follow-up | **U5r:** must re-run in full **with the seed** on the new `before-schema.sql` sha256. Today's failed run counts for nothing, except as proof that the guard fails closed. The zero-WARNING rule stands and is now achievable. **U3/U4 reuse: approved.** Neither artefact depends on `before-schema.sql`. The existing U5 condition still applies: staging's PARITY KEY is re-read and found unchanged since `T_dump` (that also proves staging's vector is still 0.8.0). Otherwise the catch-up rule applies, and if staging's vector moved, SA rules. **U5:** no change to the procedure. Probe (1) uses the restated rule. Right before U5, DO re-reads production's `default_version` for both extensions (read-only). That is an early warning only, because the pin is the gate. **U6:** unaffected. It compares production with its own BASE, and D16 installs an uninstalled extension. **Empty-project key:** unchanged, because the checker is unchanged and no extension exists while the project is empty. **R-8:** superseded in part. The VERSION clause and the claim that "a version this project cannot install fails here, closed" are withdrawn. "Pin the version" now means "assert the exact reviewed default". The manifest condition (DV-10) becomes: staging's vector at `T_dump` = 0.8.0, production's asserted version = 0.8.2, and F16' and K' recorded. **D8:** its "use them if equal" branch is now forced: production takes the default, and the difference is recorded. **D9:** no effect. **The ALTER rule stands, and is now concrete:** never `ALTER EXTENSION vector UPDATE` on either environment alone, and ignore dashboard update prompts. Production cannot go down to 0.8.0, and going up alone would move K'. **Follow-up FU-V (HARDEN, after launch, not a PROD-2 blocker):** (1) upgrade staging's Postgres image to one that offers 0.8.2. That is an env change in the user tier, with downtime and its own record. (2) Apply one migration, `ALTER EXTENSION vector UPDATE TO '0.8.2'` with the version named, to staging then production. On production it is a no-op. First verify that the applying role may run it under supautils. (3) Then retire this known difference: plain PARITY KEY equality returns, and section 9's README text drops the derived-key clause. Until FU-V lands, any new migration that uses vector must work on 0.8.0. Staging gets it first, so a violation fails loudly there |

**XC-1 result 2026-12-05: PASS** (desk check, run by the main session; no environment touched). Source: pgvector's public SQL (the `pgvector/pgvector` repository) at tags v0.8.0 and v0.8.2.
- `sql/vector.sql` is byte-identical at the two tags (same sha256, `cmp` equal).
- The two upgrade scripts, `vector--0.8.0--0.8.1.sql` and `vector--0.8.1--0.8.2.sql`, contain 0 CREATE, ALTER or DROP lines: only the psql load guard.
- The CHANGELOG entries for 0.8.1 and 0.8.2 are C-library and build fixes only.
- So the member objects are identical, and P17 and P26 are expected to be unaffected. The U5r re-run stays the binding check, through P17 and P26 equality.

**Dev tasks (X-5)**

1. `supabase/baseline/before-schema.sql`, section 3 only: X-1 (a) to (c), with (d) optional. Nothing else in the file changes. Record the new sha256.
2. `scripts/__tests__/schemaParityBaseline.test.ts`:
   - The CREATE EXTENSION equality list becomes the two lines without VERSION, and its message no longer says 0.8.0.
   - The `$extensions$` regex expects `ext.extversion = '0\.8\.2'` for vector, and the 1.7 regex stays.
   - Add one explicit rule: no `CREATE EXTENSION` line carries `VERSION`, with its own message naming supautils.
   - Mutations to rework:
     - "vector unpinned" becomes "a VERSION clause put back on vector": it adds `VERSION '0.8.0'` and must go red.
     - "btree_gist pinned to another version" becomes "a VERSION clause put on btree_gist".
     - "the version assertion removed" targets `AND ext.extversion = '0.8.2'`.
     - "the extensions created before the guard" uses the new CREATE text.
   - New mutations, each red:
     - vector asserted at `'0.8.0'`;
     - vector asserted as a range (`LIKE '0.8.%'` or `>= '0.8.0'`);
     - btree_gist asserted at another version;
     - the count compared with `<> 1`;
     - the refusal downgraded to `RAISE NOTICE` in `$extensions$`, if no existing mutation covers it.
   - The harness's "the mutation changed the text" check covers each one.
3. No change to `scripts/check-schema-parity.sql`, `prove-checker-can-fail.psql`, `after-schema.sql` or any seed file.
4. Workplan text, with the Edit tool only:
   - The U5r and U5 records, probe (1): the restated rule and a pointer to X-2.
   - The section 7.1 reading rule and F4 in section 7.4: a pointer to X-2.
   - The section 9 rule 3 note, which DV-6's README text must carry until FU-V lands.
   - The D8 row in section 11 and the R6 risk row in section 17: "superseded by SA ruling 2026-12-05".
   - The section 13 row for `before-schema.sql`, the DV-3 task line and T9 (the pins now read "default, asserted 0.8.2 / 1.7").
   - The DV-10 manifest condition per X-4.
   - The status line and Change History.
5. DO (private runbook, untracked): the X-2 derivation with self-checks A and B, the new sha256 in the U5r/U5 file lists, the XC-1 result, and the pre-U5 `default_version` re-read.

**QA checks**
- The parity suite and the four guards are green. Each new or reworked mutation is red against its mutated text, and the real file passes.
- The new `before-schema.sql` sha256 is recorded. Against `origin/main`, only section 3 changed: the two CREATE lines, the assertion, the message and the comment. The checker, proof, `after-schema.sql` and seed files are byte-identical, at sha256 values unchanged.
- In `before-schema.sql`: no `VERSION` token on a CREATE EXTENSION line, no `ALTER EXTENSION`, no `IF NOT EXISTS`. The file stays ASCII with LF line endings, and T15 to T17 still hold.
- The workplan edits in task 4 landed and match X-2 and X-4 word for word on the rule.
- Privacy holds: no ref, host or project name in the diff.
- Live (DO, recorded in section 20 with hashes only): XC-1 recorded. U5r re-run with the seed on the new sha256: psql exit 0, zero ERROR and zero WARNING, and the X-2 rule met with self-checks A and B passed. The post-rollback probes are clean.

### Code Approved for QA: No. This is a ruling only. Code review follows Dev's X-5 tasks 1, 2 and 4.

### Dev: X-5 tasks 1, 2 and 4 (Dev, 2026-12-05)

**Status:** Code complete, awaiting SA code review. Branch `fix/prod-2-vector-version`, cut from `origin/main` `b2a9d4fd`. Nothing committed; no database touched.

**Task 1, `supabase/baseline/before-schema.sql`, section 3 only.** sha256 `186e87a68b0b93a6198332dafb007d9833a32c2b82bd2451afb7e109a07d5825` (was `d3731e3f...e0d3`). 284 lines, 0 CR, 0 non-ASCII bytes, `eol=lf`.
- X-1 (a): `CREATE EXTENSION vector WITH SCHEMA public;` then `CREATE EXTENSION btree_gist WITH SCHEMA public;`. Same order, no `IF NOT EXISTS`, no VERSION.
- X-1 (b): `$extensions$` asserts `vector` = `'0.8.2'` and `btree_gist` = `'1.7'` exactly, both in `public`, count `<> 2`, no exception handler. The message names 0.8.2.
- X-1 (c): the comment says why there is no VERSION clause (supautils, the applying role is not a superuser, the platform installs the default and warns), that the assertion pins the default U5r reviewed so a moved default fails closed, that staging's vector 0.8.0 is a recorded known difference until FU-V, and that the never-`ALTER EXTENSION ... UPDATE`-on-one-environment rule stands. Environments by role only.
- X-1 (d), taken: a `DECLARE` reads the installed `vector` and `btree_gist` rows (name, version, schema) in the same block, and the refusal appends them (`found: ...`, or `none`). Every function is `pg_catalog`-qualified; `coalesce` is SQL syntax, as in the guard.
- Not changed, flagged for SA: the header's step list (line 25) still reads "The two extensions in public, at versions pinned to staging's (SA R-8)". The brief limits the change to section 3, so it stays; one comment line if SA wants it. **Resolved:** header line 25 corrected by the main session; SA accepted in code review. The approved sha256 is `28cf7544...055e`.

**Task 2, `scripts/__tests__/schemaParityBaseline.test.ts`.** The CREATE equality list is the two lines without VERSION, its message no longer names 0.8.0. The `$extensions$` regex expects `ext.extversion = '0\.8\.2'`; the 1.7 regex stays. New rule: a `CREATE EXTENSION ... VERSION` anywhere in the code (comments and strings blanked) fails with a message naming supautils. Mutations, each red against its own complaint, and the harness checks each one changed the text:

| Mutation | Kind | Complaint matched |
|---|---|---|
| a VERSION clause put back on vector (`VERSION '0.8.0'`) | reworked (was "vector unpinned") | the supautils rule |
| a VERSION clause put on btree_gist (`VERSION '1.7'`) | reworked (was "btree_gist pinned to another version") | the supautils rule |
| the version assertion removed (`AND ext.extversion = '0.8.2'`) | reworked | installed versions not asserted |
| the extensions created before the guard (new CREATE text) | reworked | order |
| vector asserted at staging's 0.8.0 | new | installed versions not asserted |
| vector asserted as a `LIKE '0.8.%'` range | new | installed versions not asserted |
| vector asserted as a `>= '0.8.0'` range | new | installed versions not asserted |
| btree_gist asserted at 1.8 | new | installed versions not asserted |
| the extension count compared with `<> 1` | new | installed versions not asserted |
| the extension refusal downgraded to `RAISE NOTICE` | new (no existing break covered `$extensions$`; the guard's notice break targets `$guard$`) | installed versions not asserted |

Jest: the parity suite 259/259 (was 253; before-schema mutations 51, was 45). With the SECURITY DEFINER guard, the Tailwind escape guard, the migration number guard and the live-price guard: 379/379 (was 373).

**Task 3.** Byte-identical to `origin/main`, sha256 unchanged: the checker `83cb77ba...fa69`, the proof `e42f6107...60d7`, `after-schema.sql` `028a243e...727e8`, and every seed file.

**Task 4 (workplan text).** The restated equality rule (X-2) in the U5r and U5 probe (1) and their evidence lines, the section 7.1 reading rule, F4 in section 7.4 and the section 9 rule 3 note for DV-6's README; D8 (section 11) and R6 (section 17) marked superseded; the section 13 row, a DV-3 sub-line and T9 read "default, asserted 0.8.2 / 1.7"; the DV-10 manifest condition per X-4; the status line; XC-1 recorded above; this entry and a Change History row.

### SA code review: X-5 tasks 1, 2 and 4 (SA, 2026-12-05)

**Status:** ✅ Code Approved, with conditions V-1 to V-4 (workplan text only; no file sha256 changes).

**Approved artefact:** `supabase/baseline/before-schema.sql` sha256 `28cf7544ca5f35d8e33535ccb4fec91955748452f63c9c1149e190c99df5055e`, re-hashed by SA in the worktree: LF, 0 CR, ASCII. This supersedes Dev's `186e87a6...5825`. The only difference between the two is the header comment change below. The parity suite is 259/259, re-run by SA.

**1. `before-schema.sql` against X-1.**
- (a) Matches. The two plain lines are `CREATE EXTENSION vector WITH SCHEMA public;` then `CREATE EXTENSION btree_gist WITH SCHEMA public;`: same order, no `VERSION`, no `IF NOT EXISTS`.
- (b) Matches. The assertion is exact: `vector` = `'0.8.2'` and `btree_gist` = `'1.7'`, in `public`, count `<> 2`, `RAISE EXCEPTION`, no handler. The message names 0.8.2.
- (c) Matches. The comment covers supautils and the non-superuser applying role, the platform installing the default and warning, the exact reviewed default (so a moved default fails closed inside the transaction), staging's 0.8.0 as a known difference until FU-V, and the never-ALTER-on-one-environment rule. Environments are named by role only.
- (d) Taken, and it is sound:
  - The `DECLARE` initialiser is one read of `pg_catalog.pg_extension` joined to `pg_namespace`. It writes nothing, has no `EXCEPTION WHEN` and no transaction control. Every function is `pg_catalog`-qualified, and `coalesce` is syntax.
  - It runs after both `CREATE EXTENSION` lines in the same transaction. On the empty project, then, it reads the two rows just created. If neither row exists, `string_agg` gives NULL and the message says `none`. A failed `CREATE` stops psql before the block runs.
  - It filters by name, not by schema, on purpose: a refusal should also name an extension in the wrong schema.
  - The file-wide audits (exception handler, transaction control, destructive verbs, qualification) still cover the new text.
- **The header change at line 25 is accepted.** It is comment-only and removes a claim that had gone stale ("pinned to staging's"). The new text matches this ruling and names it as superseding R-8. QA's "only section 3 changed" check therefore reads: **section 3, plus header comment line 25 (now two lines)**. Nothing else in the file differs from `origin/main`.

**2. Tests and mutations.** Every X-5 item is present:
- The CREATE list has no VERSION, and its message no longer names 0.8.0.
- The vector regex expects `0\.8\.2`, and the 1.7 regex is kept.
- The new no-VERSION rule runs on code with comments and strings blanked, so the comment's own word "VERSION" cannot trip it and a `VERSION ''` still does. Its message names supautils.
- All 4 reworked and all 6 new mutations are present, and the harness checks that each one changed the text.

Each mutation is matched against its own complaint text, not just "some problem":
- The two VERSION mutations also break the CREATE list, but they assert the supautils message, so the new rule is proven to fire.
- The `<> 1`, `LIKE`, `>=`, 0.8.0, 1.8 and `NOTICE` mutations each break exactly one of the three regexes behind "installed versions are not asserted".
- The `NOTICE` replacement is unique to `$extensions$`. A mutation that landed on `$guard$` would not raise this complaint, and its test would fail.

**3. Workplan text.**
- The X-2 rule appears with the same content in the U5r probe (1), the U5 probe (1), both evidence lines, section 7.1 (with self-checks A and B and the pointer to X-2), F4 and the section 9 rule 3 note. The section 9 note states FU-V as X-4 does.
- D8 and R6 are marked superseded. DV-10, the section 13 row, the DV-3 sub-line and T9 are right.
- Remaining places that still claim plain equality, or a pin by VERSION, are listed in V-1 to V-3. Historical Change History rows and closed review records (the DV-3 review row on R-8 pins, the 2026-11-25 history row) stay as written records and need no edit.

**4. Protected files and privacy.**
- The checker (`83cb77ba...fa69`) and `after-schema.sql` (`028a243e...727e8`) match the recorded sha256 values.
- `git diff origin/main --name-only` lists only the three expected files, so the proof, the seed files and every other script are byte-identical.
- A scan of the added lines finds no project ref, host, region, pooler address, URL or project name. The only outside name is the public pgvector repository, in XC-1.

**Conditions (text only; none of them changes a sha256 or blocks QA's static checks; all must land before U5r is recorded as passed):**

| # | Where | Change | Priority |
|---|---|---|---|
| V-1 | Section 14, the DO-5 task line ("then PARITY KEY, then every P row") | Add: "Until FU-V lands, production against staging is read by the restated rule of SA ruling 2026-12-05, X-2 (section 7.1)." | Medium |
| V-2 | Section 15, row L3 ("Every P row and PARITY KEY equal") | Restate as: "By section 7.1's restated rule until FU-V: P01 to P15 and P17 to P26 equal, P16 = F16', PARITY KEY = K'; row count as stated" | Medium |
| V-3 | Section 19, the R-8 row in the 2026-11-24 addendum ("D8 amended: pin the version ... `VERSION '0.8.0'`") | Prefix: "**Superseded in part by SA ruling 2026-12-05 (X-1, X-4):** no VERSION clause; the exact default 0.8.2 / 1.7 is asserted." | Low |
| V-4 | The status line, the section 13 `before-schema.sql` row and the DV-3 sub-line (all name `186e87a6...5825`) | Replace with `28cf7544...055e`, mark Dev's line-25 flag resolved (main session, accepted above), and point the DO runbook's U5r/U5 file lists at `28cf7544...055e` | Medium |

**Optimisation suggestions (not blocking):**
- A mutation that drops `nsp.nspname = 'public'` from the `$extensions$` count. This gap was already there before this change.
- Separate messages for the vector regex, the btree_gist regex and the `<> 2` refusal, so a failure points at one cause.

### Code Approved for QA: Yes, on `before-schema.sql` sha256 `28cf7544ca5f35d8e33535ccb4fec91955748452f63c9c1149e190c99df5055e`, with the checker, proof, `after-schema.sql` and seed files unchanged. Conditions V-1 to V-4 (text). The live gate stays U5r: a full re-run with the seed on this sha256, judged by the X-2 rule with self-checks A and B passed.

### SA ruling 2026-12-05: seed export JSON null

**Status:** ✅ Approved (ruling). Recorded here by Dev from the TL brief. Its conditions are numbered V-1 to V-5; they are this ruling's own and are not the X-5 code review's V-1 to V-4 above.

**What failed.** The U5r rehearsal ran on the empty production project, inside its transaction that always rolls back. `seed-import.psql` line 204 (`\copy public.system_settings_config`) failed on a NOT NULL violation for `value`, on one row.

**Root cause.**
- On staging, that row's jsonb `value` is the JSON literal `null`, which is not SQL NULL.
- `seed-export.psql` built the rows of the five `jsonb_copied` tables as `jsonb_populate_record(NULL::public.<table>, to_jsonb(src) - ARRAY[...])`. With a NULL base, every column is rebuilt from JSON, and `jsonb_populate_record` sets a jsonb column whose JSON value is `null` to SQL NULL. The CSV field came out empty, the import read it as SQL NULL, and the NOT NULL constraint refused.
- The same construct was on all five tables: `ai_model_pricing`, `ais_system_config`, `ais_scoring_weights`, `system_settings_config`, `exchange_rates`.
- Decision 2 of the 2026-11-25 code review had accepted this as a limitation, on the basis that a NOT NULL column fails closed at U5r. It did. Decision 2 is superseded.

**The fix.** The source row is the base: `jsonb_populate_record(src, '<override>'::jsonb)`. Columns that are not overridden keep src's values and never pass through JSON.

**Conditions**
- **V-1.** All five `jsonb_copied` copies use `jsonb_populate_record(src, '<override>'::jsonb)`.
  - The override holds exactly that table's nulled columns, set to `null`.
  - `system_settings_config` uses a CASE form, with `"value": []` added for the `admin_users` key only: `CASE WHEN src.key = 'admin_users' THEN '{...,"value": []}'::jsonb ELSE '{...}'::jsonb END`.
  - `to_jsonb(src)` and the `- ARRAY[...]` subtraction are removed from the copy lines.
  - `rec.*`, the ORDER BY and the COPY options stay unchanged.
- **V-2.** `jsonb_populate_record` silently ignores a key that matches no column, so a misspelt key would null nothing. The test therefore builds each expected override from `SEED_TABLES[].nulled`, the same list the guard's `nulled_columns` is pinned to. It is never hard-coded.
- **V-3.** Correct the header comment (step 4), which wrongly said the old form "keeps every other column as it is". Keep the json-column guard and its test.
- **V-4.** Nothing else changes. These stay byte-identical to `origin/main`: `seed-import.psql`, `scripts/check-baseline-seed.sql`, the seed proof pair, `before-schema.sql`, `after-schema.sql` and the parity checker.
- **V-5.** This workplan: decision 2 of the 2026-11-25 review marked superseded, this ruling, the Dev entry and a Change History row.

**Tests, in `scripts/__tests__/schemaParityBaseline.test.ts`**
- The expected copy text in `auditSeedExport` is rebuilt from V-1 and V-2.
- A new rule: no `jsonb_populate_record(NULL::` and no `to_jsonb(` on any `\copy` line. Its message names the cause: a JSON null in a jsonb column turned into SQL NULL.
- Mutations, each red for its own complaint: (a) `exchange_rates` put back to the NULL-base form; (b) `system_settings_config` put back to the old form; (c) one override key renamed; (d) the `admin_users` CASE removed; (e) the base `src` swapped for `NULL::public.ai_model_pricing`.
- The two existing copy mutations are rewritten to the new text, so they still change the file.

**Q1, a known limit (no checker change).** The seed checker hashes `to_jsonb(src)` on both sides, and `to_jsonb` writes SQL NULL and JSON null the same way, as `null`. So the checker and the import's comparison cannot tell them apart; the NOT NULL constraint is what caught this case. If staging was not edited in between, the SEED KEY is expected to stay unchanged after the re-export. That cross-checks the fix: the export's form changed, and the data it reads did not.

### Dev: SA ruling 2026-12-05, seed export JSON null (Dev, 2026-12-05)

**Status:** Code complete, awaiting SA code review. Branch `fix/prod-2-seed-json-null`, cut from `origin/main` `8997b974`. Nothing committed; no database touched.

**`supabase/baseline/seed-export.psql`.** sha256 `4259c631757bdb62d733dcfcc4d24f2b3dcae59e8696eec77ef037a35fec2182` (was `fdb93ecd...da82`). 274 lines, 0 CR, 0 non-ASCII bytes, `eol=lf`, ends in LF.
- V-1: the five copies read `jsonb_populate_record(src, '{"updated_by": null}'::jsonb)`, and for `ai_model_pricing` `'{"proposal_id": null, "proposal_line_id": null}'::jsonb`. `system_settings_config` reads `jsonb_populate_record(src, CASE WHEN src.key = 'admin_users' THEN '{"updated_by": null, "value": []}'::jsonb ELSE '{"updated_by": null}'::jsonb END)`. No `to_jsonb` and no subtraction on any `\copy` line. `rec.*`, the ORDER BY, the file names and the COPY options are unchanged; each copy stays on one line.
- V-3: header step 4 now says the source row is the base, only the nulled columns and the `admin_users` value are set from JSON, and a NULL base would make a JSON null SQL NULL. The json-column guard and its comment are unchanged.

**`scripts/__tests__/schemaParityBaseline.test.ts`.**
- V-2: a new `exportOverride(cols, extra)` helper builds the override from `SEED_TABLES[].nulled`. `auditSeedExport` expects ` CROSS JOIN LATERAL jsonb_populate_record(src, <override>) AS rec`, with the CASE form for `system_settings_config`. `ADMIN_USERS_EMPTIED` and `subtraction` stay: the seed checker's audit (S06 and the S-line subtractions) still uses them, because the checker is unchanged.
- The new rule fires per `\copy` line on `jsonb_populate_record(NULL::` or `to_jsonb(`, and names the table and the JSON-null to SQL-NULL cause. Proven against the `origin/main` export in a scratch test (deleted after the run): it names all five tables.
- Mutations: the two existing copy mutations rewritten to the new text (`updated_by` copied as it is; the `admin_users` key exported as it is, now by retargeting the CASE key to `'none'`). New: (a) to (e) as ruled, plus (f) the `src` base kept but the row rebuilt from `to_jsonb(src) - ARRAY[...]`, so the `to_jsonb` half of the new rule has a break of its own (in (a) and (b) both halves fire at once). (a), (b), (e) and (f) match the new rule's message; (c) and (d) match the exact-text complaint for their table. Seed export mutations: 34 (was 28).

Jest: the parity suite 265/265 (was 259). With the SECURITY DEFINER surface, Tailwind escape, migration number and live-price guards: 5 suites, 385/385 (was 379).

**V-4.** Byte-identical to `origin/main`: `seed-import.psql` `0129ede5...663d`, `check-baseline-seed.sql` `f634056a...61a1`, `prove-seed-checker-can-fail.psql` `c166a79a...8051`, `prove-seed-checker-step.psql` `7c7bcc14...613d`, `before-schema.sql` `28cf7544...055e`, `after-schema.sql` `028a243e...27e8`, `check-schema-parity.sql` `83cb77ba...fa69`, and the parity proof pair. `git diff origin/main --stat` lists only the export, the test and this workplan.

**For the live gate.** U4 must re-run the export on staging with this sha256 (the old CSVs carry the SQL NULL). Per Q1, the SEED KEY should match the earlier export's if staging was not edited. U5r then re-runs in full.

### SA code review: seed export JSON null (SA, 2026-12-05)

**Status:** ✅ Code Approved for QA, on `seed-export.psql` sha256 `4259c631...2182`. One text condition (C-1).

- **V-1 to V-5 met.** All five copies read `jsonb_populate_record(src, '<override>'::jsonb)`. No `to_jsonb` or subtraction is left on any `\copy` line. Each `\copy` is still one line. The diff touches only the export, the test and this workplan, so V-4 holds. Parity suite 265/265, re-run by SA.
- **admin_users CASE: correct.** That key gets `updated_by` null and `value` `[]`. Every other row gets `updated_by` null only. The main session's staging read confirms it: 0 SQL NULL and 1 JSON null in `value`, and 0 other columns changed on all five tables.
- **psql tokenising: sound.** psql reads a `\copy (query)` with its quote-aware tokeniser, so a `'...'` literal is one token, spaces included, and parens inside it are not counted. `'...'::jsonb` is split into two tokens and joined again with a space, which is valid SQL. The old lines already used `'[]'::jsonb` and `ARRAY['value']`. This is the first quoted literal with a space inside it, and the live check ran the SELECT without `\copy`, so U4's export run is the first real proof.
- **The new rule names the cause, and each mutation is red on its own complaint.** The harness also asserts that every mutation changes the file. No ref, name, seed value or personal path is in the diff.

**Rulings on Dev's points**
1. **Keep mutation (f).** Without it, the `to_jsonb(` half of the rule has no red of its own.
2. **Numbering: leave it, with Dev's note.** Renaming would break citations already given. From here on, cite these conditions as "seed-null V-n".
3. **C-1: amend line ~1409, do not delete it.** The NOT NULL failure is fixed, but the Q1 limit stays. The checker cannot tell SQL NULL from JSON null. Replace "the ruling-2 limitation" with "the Q1 known limit (section 19, seed export JSON null; ruling 2 superseded)".

### QA: seed export JSON null (QA, 2026-12-05)

**Status:** ✅ PASS, on `seed-export.psql` sha256 `4259c631...2182`. Worktree `fix/prod-2-seed-json-null` at `origin/main` `8997b974`, uncommitted. No database touched, nothing committed or stashed. Strategy A (Jest) plus a direct call of `auditSeedExport` through `tsx`, from a scratch script outside the repo. The live staging read is the main session's, recorded in the SA section above; QA did not run it again.

| # | Check | Result | Notes |
|---|---|---|---|
| 1 | `schemaParityBaseline.test.ts` | ✅ Pass | 1 suite, 265/265 |
| 2 | The same plus the SECURITY DEFINER surface, Tailwind escape, migration number and live-price guards | ✅ Pass | 5 suites, 385/385 |
| 3 | Happy path: `auditSeedExport` on the new export | ✅ Pass | 0 problems |
| 4 | Failure path: `auditSeedExport` on the `origin/main` export (scratch copy, deleted after) | ✅ Pass | 10 problems. 5 are the new rule, one each for `ai_model_pricing`, `ais_system_config`, `ais_scoring_weights`, `system_settings_config` and `exchange_rates`, and each names the JSON null to SQL NULL cause. The other 5 are the exact-text complaints for the same five tables |
| 5 | `seed-export.psql` bytes (Node) | ✅ Pass | sha256 `4259c631757bdb62d733dcfcc4d24f2b3dcae59e8696eec77ef037a35fec2182`; ASCII only, 0 CR, ends in LF, 16,094 bytes |
| 6 | Byte-identical to `origin/main` (`git hash-object --no-filters` on the working file vs the `origin/main` blob) | ✅ Pass | `seed-import.psql`, `check-baseline-seed.sql`, `before-schema.sql` (sha256 `28cf7544...055e`, recomputed), `after-schema.sql`, `check-schema-parity.sql`, and all four proof files (`prove-checker-can-fail.psql`, `prove-checker-step.psql`, `prove-seed-checker-can-fail.psql`, `prove-seed-checker-step.psql`) |
| 7 | No project ref, project name, secret, personal path or seed value in the diff | ✅ Pass | `git diff origin/main --stat` lists only the export, the test and this workplan. A scan of the added lines for hosts, JWT or key prefixes, UUIDs, 20-letter refs, user paths and e-mail addresses found nothing; the added text names columns and keys only, never a value |

**Issues found:** none. No bug, performance issue or edge case. SA's C-1 is a workplan text condition and does not block QA. As SA notes, U4's real `\copy` run on staging is the first proof of the new line through psql's tokeniser, and the live gate stays U4 then U5r.

### SA rulings 2026-12-05/06: U5r run 3, X-6, X-7 and U6 D17 (SA)

Recorded by the main session from SA's rulings. Codes and counts only; values are in the private record.

**U5r run 3: the seed checker's place in the order.** The seed block's S01 to S21 and SEED KEY equalled the export, but S00 and its CONTEXT KEY did not. The parity checker's session context had set `extra_float_digits` to 0 before the seed checker ran, while `seed-import.psql` sets it to 1 for the whole transaction. **Ruling:** do not add a SET. Run the seed checker straight after the seed import, before the session context, so it inherits the import's own settings. This changes the U5r of record (Step U5r), not U5. For DO-5, the post-U5 seed check compares with staging's Seed-S read through the same client, never with the export log.

**X-6: P03, a known difference with the same meaning.** P03 had the same 1107 lines on both sides but a different md5. In lines mode (ruling 4, run by the user), 22 CHECK constraints deparse differently after the restore: 16 varchar IN-lists (the cast moves from the array to each element) and 6 nested AND chains (flattened). Each of the 22 pairs is byte-equal after only those two rewrites. A script did the check (condition a), and a mutation control proved the script can fail. The 22 names are pinned in the private record (condition b). A `conbin` comparison is not evidence, because the trees differ by design. **Acceptance until FU-C:** P03 = P03'' and the PARITY KEY = K'', derived by DO with self-checks A (the method reproduces K' from staging's fingerprints) and B (production's printed PARITY KEY equals K''). Both passed. Do not normalise P03 inside the checker.

**X-7: I7.** Staging's single I7 line is the platform's migration ledger table (`supabase_migrations.schema_migrations`); production has none. This is a known difference: production's I7 must be empty, and staging's must be exactly that line.

**U6 D17 NOT RUN: accepted.** D17 found no candidate, because every extension member function on production is owned by the platform admin role. The ruling's condition was that P17 appears in D16's changed codes, and it does. P17's ACL path is proven through D08b, D09b, D15, D24 and D25, and its extension-member source through D16. A NOT RUN step may print a no-candidate reason instead of a SQLSTATE (section 7.4 and DO-5b updated). Accepted residual risk: no step proves P17 catches a changed ACL on an existing member. Only the platform can make that change, so at FU-V, F4 is re-run with P17 as the deciding check.

**Follow-ups:**

| ID | What | When |
|---|---|---|
| FU-L | Baseline production's migration history before any migration tool is run against it. Production has no ledger, so a tool would treat every migration as unapplied | Before the first migration is applied to production by any tool |
| FU-C | One migration on both projects drops and re-adds the 22 checks in production's form (`NOT VALID`, then `VALIDATE`). Done when P03 on both equals P03''; X-6 then retires | After launch, low priority, separate from FU-V |
| FU-V | Upgrade staging's Postgres, then `ALTER EXTENSION vector UPDATE` as one migration on both (unchanged from X-1 to X-5); re-run F4 with P17 deciding | After launch |

### SA code review: PROD-2 close-out (2026-12-13)

**Code Review by SA, 2026-12-13**
**Status:** Code approved for QA, with conditions R-1 and R-2 to be met before commit

Scope reviewed: `git diff origin/main` on `docs/prod-2-close` plus the three untracked files (DV-6, the D9 guard under DV-8, DV-10, and the close-out bookkeeping). SA re-ran `forwardRule.guard.test.ts`: 13/13. 79 frozen entries, counted. A change under `supabase/` is a deploying change for `non-deploying-change.sh`, so a new SQL Script in a PR does reach the Jest gate.

**Rulings on the questions put to SA**

1. **The four data-repair scripts (20261211 to 20261213, commit `e4371187`).** They stay frozen. They change rows, not schema, and each names rows that exist in one environment only, so they could never be migrations: forward rule 1 is about changes that both environments must have. Rule 5 as written had no place for them, and the guard tells their author to write a numbered migration, which would be wrong advice. Their own home is a **follow-up, FU-D, not this PR.** SA added one sentence to forward rule 5 and one paragraph to the SQL Scripts README: they are one-off repairs frozen as history, and until FU-D lands a new one needs an SA ruling before it is committed. The numbers running ahead of the migration numbers do no harm to either guard: pairing is by stem, and `migrationNumberUnique` scans `supabase/migrations/` only. They do read like migration numbers, so FU-D should name repairs outside the 8-digit space.
2. **Pairing by the whole stem: accepted.** It is stricter than D9's "a migration of the same number", and it is what ruling 2 (e) needs now that 20261139 is also a migration. A rollback of a 14-digit or upper-case stem goes red, not green, which is the safe direction.
3. **The X-6 and X-7 clauses next to the vector clause: accepted.** Without them, rule 3 fails on P03 and I7 at every comparison. SA added one sentence: FU-V and FU-C each move the expected key, so whichever lands first restates it in its change record, and SA confirms it.
4. **Public repo.** Tracking the PARITY KEY, the SEED KEY and the sha256 values is confirmed, as planned in section 3.1. They are digests of text an outsider cannot rebuild: the dump holds 70 objects with no tracked SQL, and the parity rows encode the grant posture. They are the provenance anchors and reveal nothing. A grep of the diff finds no project ref, host, key prefix, email or personal path. One open-weakness item was found and fixed by SA: DO-6 named a staging advisor finding; it is now "named in the private record". The automatic exposure of new tables and the unarmed operator secret are already in tracked text on `origin/main`, and both fail closed. Accepted.
5. **The DO-7 record: accepted.** The "How to undo" change is correct and necessary: re-creating production is no longer free. Naming the operator secret table and the `auth.users` trigger by description is fine; their names are already tracked in the cleanup runbook and requirement. Probe (5) now excepts usage-driven lints. SA accepts this after the fact, because the evidence records the check that makes it safe: every one-sided `unused_index` names an index that exists on the other side. SA fixed the Date row: the 2026-12-13 probes are 3 to 6, not 3 to 5.
6. **D7 ends when this PR merges: confirmed.** After that, any `psql` or CLI run against a hosted project needs a new SA ruling. That includes whatever FU-L needs.
7. **Proportionality.** The checklist matches the size of B1g, the manifest matches DV-10, and the guard is the redesign SA asked for in D9. Nothing widens scope.

**Code review comments**

1. `supabase/__tests__/forwardRule.guard.test.ts`, `H_PENDING` and its branch in `readmeMarkerViolations`. H is now filled, so the placeholder branch is dead code. It also lets both READMEs go back to the placeholder text while the guard stays green. **R-1 (Dev):** remove `H_PENDING` and its branch, and add a negative fixture: the placeholder text now fails. Priority: Medium.
2. Workplan status line and section 14. The status line says "complete on merge of the close-out PR", but DO-8 is still open (the `supabase-ops` section 3 row, and section 4 step 7b: parity on both environments after any apply). Forward rule 3 depends on that step, and SA rated it High (E.2). Section 14 also still shows DO-3 to DO-5b and U3 to U6 as open, and DV-2 to DV-4 as "awaiting SA code review", while section 20 records them done. **R-2 (Dev or TL):** bring section 14 into line with section 20. Then either land DO-8 in this PR (preferred: it is docs only, and it is the procedure the forward rule points to), or have the status line say "complete except DO-8" and give DO-8 its own task with a date. Priority: Medium.
3. `supabase/baseline/PROVISIONING_CHECKLIST.md`, item 8 still said probe (6) was owed. SA fixed it: passed on 2026-12-13 by the user. Priority: Low (done).

**For TL (not blocking this PR)**
- **R-3:** file FU-D. It decides where one-off data repairs live and under what rule. Name them outside the 8-digit space. The header names the environment by role and carries a before-state guard, and a text check refuses DDL. The guard's message points there. FU-D also decides whether row ids stay out of tracked text (two of the four embed row UUIDs; they are not secrets).
- `e4371187` also added migrations 20261158 to 20261163, after `T_dump`. Under forward rule 2 each one stays in the open-pair register until production has it and parity has been re-run on both. Confirm that the register carries them.

**SA text fixes made in this review:** forward rule 5 (FU-D sentence); forward rule 3 (the FU-V / FU-C key-order sentence); the SQL Scripts README (FU-D paragraph); checklist item 8; the Step U5 Date row; the DO-6 wording. Line endings are kept: CRLF in the workplan and both READMEs, LF in the checklist.

**Code Approved for QA: Yes**, on condition that R-1 and R-2 are done before commit. Neither needs another SA pass unless DO-8 is taken into this PR; if it is, SA reviews the skill diff.

**SA delta re-review, 2026-12-13: R-1, R-2 and DO-8 pass.** R-1: the placeholder branch is gone and the fixture fails on it. DO-8: the §3 rows and §4 step 7b match forward rule 3 and SA E.2 (a): both environments after either apply, the same client, VERDICT and CONTEXT KEY first, an open pair after the first apply, and a stop after both. R-2: section 14 now agrees with section 20, with two SA text fixes. QA-1 is 🟡, because QA's pass on the close-out is still owed. U7 notes that the global Storage settings read is not recorded. Code Approved for QA: Yes, with no conditions left.

---

## 20. QA Testing Report

**QA — 2026-11-24 (DV-1: the schema parity checker and its proof that it can fail)**
**Test mode:** full
**Strategy used:** A (Jest text audit) plus real-file mutation runs, and E-style review of the DO-1b evidence. The checker cannot run in Jest, because there is no database. Its only live run is DO-1b on staging.
**Focus:** schema, security
**Skipped:** no live run by QA. QA has no database tool in this session, so the DO-1b result below is recorded from SA's re-review in section 19. QA did not run it again.
**Input source:** prompt keywords (SA's QA-1 list in section 19, plus the TL brief)

**Signed artefacts (QA recomputed all three with `sha256sum`, and each matches):**

| File | sha256 | Lines |
|---|---|---|
| `scripts/check-schema-parity.sql` | `bf1a7b3185bcbfcb47e1dfcbd29c6f4a22534feed0e3b078b862f6d8200971ec` | 786 |
| `supabase/baseline/prove-checker-can-fail.psql` | `e42f6107de2b2c7995840b0a470d9b9e601e69a15c17a4a661d0dddeb6f760d7` | 1373 |
| `supabase/baseline/prove-checker-step.psql` | `b3f6d79c5f988b7bebc6e2de8d4ed85992dc30e512c73b76b5ed753aa56a0376` | 22 |

### Test Coverage

| Criterion (QA-1 and brief) | Tested? | Result | Notes |
|---|---|---|---|
| 1. Jest: parity test, `supabase/__tests__`, Tailwind escape guard | ✅ | Pass | 3 suites, 140 tests. SECDEF guard and Tailwind guard unchanged against `cf379a2a`. The migration number guard sits in `supabase/migrations/__tests__/`, which the QA-1 pattern does not match. QA ran it separately: 6/6, and the folder is unchanged against base |
| 2. `tsc` filtered to the test file, not OOM | ✅ | Pass | Run with a 12 GB heap. 0 diagnostics in `schemaParityBaseline.test.ts`. The file is in the program (`--listFilesOnly`). There are 1,408 semantic TS2xxx errors elsewhere in the repo, all pre-existing, so the semantic pass ran. No V8 or heap trace |
| 3a. In-test mutations exist and are asserted | ✅ | Pass | All 14 are named in the brief, and each asserts `broken !== original` plus its specific complaint: guard removed, guard with handler, lock timeout removed, D01 `may_refuse`, view ignores `may_refuse`, step COMMIT, step END, step `\!`, proof `\c`, `\gexec`, mid-line COMMIT, `dblink_exec`, and the three T14 `"char"` cases (P15 `defaclobjtype`, P13 `deptype`, `relkind` on the left of `\|\|`) |
| 3b. Real files broken, test red, restored byte-exact | ✅ | Pass | 14 real-file breaks, each listed below with its result. After every restore, `sha256sum -c` printed OK for all three files |
| 4. `eol` attributes and `git status` | ✅ | Pass | `lf` for all three files. Nothing under `supabase/migrations/`. Under `supabase/baseline/`, only the two `.psql` files. No CR byte on disk in any of the four files |
| 5. DO-1b evidence recorded by the privacy ruling | ✅ | Recorded | See below. Recorded from SA, not run again by QA |
| sha256 of all three files | ✅ | Pass | Table above |
| No PRIVATE inventory facts in the slice files or the workplan | ✅ | Pass | No project ref, no ACL string such as `role=arwd/owner`, and no pairing of an object with a role. The test file names no object. Grant figures appear only as SA's step labels. The only counts are the structural inventory in section 2, which carries no privilege data |
| `into` and the SECURITY DEFINER phrase absent from the 3 SQL/psql files | ✅ | Pass | A whole-word, case-insensitive grep finds no hits in any of the three |
| Untracked files are exactly the slice | ✅ | Pass | The checker, the 2 `.psql` files, the test and this workplan, plus the `.gitattributes` edit (6 added lines) |
| Folder scanners that could read the new files | ✅ | Pass | `scripts/__tests__`, `supabase/**` and `app/__tests__`: 77 suites, 3,637 of 3,638 tests passed. The one failure is `lib/__tests__/supabaseFetch.test.ts`, which the `supabase` pattern matched by name. It expects a development-only timeout, so it fails because of the shell's `NODE_ENV`. It reads no slice file, and the slice touches no `lib/` code |

**Real-file mutations (3b).** Each row was applied to the real file, then the full parity suite was run and the file was restored from a byte copy:

| Break | File | Tests | Complaint printed |
|---|---|---|---|
| Staging guard removed | proof | 3 failed | `staging guard: no DO block refusing ...` |
| Guard given `EXCEPTION WHEN OTHERS` | proof | 2 failed | `staging guard: it has an exception handler ...` |
| `SET LOCAL lock_timeout` removed | proof | 2 failed | `lock timeout: ... not set before the first step` |
| D01 `may_refuse` set to true | proof | 2 failed | `may_refuse: expected exactly D16,...,DG1 and found D01,...` |
| Compare view ignores `may_refuse` | proof | 2 failed | `may_refuse: the compare view does not gate ...` |
| `\c postgres` added | proof | 1 failed | `psql meta-command \c is not on the allow-list` |
| `\gset` changed to `\gexec` | proof | 1 failed | `psql meta-command \gexec is not on the allow-list` |
| Mid-line `; COMMIT;` | proof | 1 failed | `proof: transaction control COMMIT` |
| `dblink_exec(...)` added | proof | 1 failed | `autonomous-transaction escape dblink_exec` |
| COMMIT appended | step | 1 failed | `step: transaction control COMMIT` |
| END appended | step | 1 failed | `step: an END that closes no CASE (1 END, 0 CASE)` |
| `\!` added | step | 1 failed | `step: psql meta-command \! is not on the allow-list` |
| P15 `defaclobjtype` cast removed | checker | 2 failed | `planner: "char" column joined with \|\| without ::text` |
| P13 `deptype` cast removed | checker | 2 failed | `planner: "char" column joined with \|\| without ::text` |

### DO-1b evidence (checker sha256 `bf1a7b3185bcbfcb47e1dfcbd29c6f4a22534feed0e3b078b862f6d8200971ec`)

Source: SA's re-review in section 19, on the exact signed file. Following `supabase-ops` section 1, the run dropped the `SET` line and wrapped the rest in `begin read only; ... commit;`. Recorded under the privacy ruling: PASS or FAIL for each row, the keys as present only, and no privilege-section md5.

| Row(s) | Result |
|---|---|
| Row count | 39, as the header states |
| VERDICT | PASS |
| P00 to P26 | PASS, every row (P08, P09, P10, P15, P17, P24 and P25: PASS only, hash not recorded) |
| G1 | `none` |
| CONTEXT KEY / PARITY KEY | present |
| I1 to I8 (information only) | I4: hash not recorded. I7: the new branch found no unlisted schema. I8: equal to the inventory on all nine measures (199/20/221/103/368/1085/1091/4/3) |
| SQL error | none |
| Determinism | two runs, byte-identical |
| Not exercised | P22's column naming, because the publication has 0 member tables. The section planned without error, and D22 exercises it at U5r or U6 |

**The proof pair has passed text review only.** `prove-checker-can-fail.psql` and `prove-checker-step.psql` write, so they cannot run on staging. Their sign-off is SA's text review plus this Jest audit. Their live gate is the U5r rehearsal on the empty production project, before U5 and U6. SA's fixes 1, 2 and 4 (the staging guard, D16 moving P18, `may_refuse`) are confirmed only there.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **The meta-command allow-list admits two shell escapes.** The file is `scripts/__tests__/schemaParityBaseline.test.ts` (`ALLOWED_META`). Severity: Low.
   - Input: in the step file, `\o parity-proof-run.csv` is changed to `\o '|psql -c "select 1"'`. Or a line `\copy (select 1) to program 'psql -c "select 1"'` is added.
   - Expected: red, like `\!`, because both run a shell command, and that command could start its own session and commit.
   - Actual: 50/50 green on the real file (QA applied both, then restored the file, and the sha256 is unchanged).
   - Same class as SA's `"case"` ruling: this is a deliberate evasion, not a slip, and neither file contains it today. Suggested fix: refuse an `\o` target that starts with `|`, and refuse `program` in a `\copy`.
2. **The QA-1 command does not reach the migration number guard.** `supabase/__tests__` does not match `supabase/migrations/__tests__/migrationNumberUnique.guard.test.ts`. QA ran that guard separately and it passed. Name the guard's path in future QA-1 lists.
3. **The Tailwind escape guard does not cover untracked files.** It lists files with `git ls-files`, so its green run in item 1 did not scan the five new files. QA ran the guard's decoder on all six slice files after this report was written, and found no undecodable escape. CI covers them once the files are committed.

### Test Outputs / Logs

```text
npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__ app/__tests__/tailwind-css-escape
PASS scripts/__tests__/schemaParityBaseline.test.ts
PASS app/__tests__/tailwind-css-escape.guard.test.ts
PASS supabase/__tests__/security-definer-surface.guard.test.ts
Test Suites: 3 passed, 3 total
Tests:       140 passed, 140 total

npx jest supabase/migrations/__tests__/migrationNumberUnique
Tests:       6 passed, 6 total

git check-attr eol (3 files): eol: lf, eol: lf, eol: lf
git status --porcelain -- supabase/migrations/   (no output)
sha256sum -c (after the last restore): OK, OK, OK
```

### Final Status
- [x] All acceptance criteria pass — ready for commit, on the three sha256 values above. Any edit to any of the three files, a comment included, re-opens the DO-1b gate (SA amendment 1)
- [ ] Issues found — Dev must address before commit

### QA addendum: R-7, the P26 event trigger branch (2026-11-24)

**Test mode:** full. **Strategy:** A (Jest text audit and mutations) plus E (review of DO's read-only runs). **Focus:** schema. **Skipped:** QA ran no SQL; the live runs are DO's. **Input source:** TL brief.

| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Checker sha256 equals SA's approved `83cb77ba...fa69` | ✅ | Pass | Recomputed with `sha256sum` |
| `schemaParityBaseline.test.ts` | ✅ | Pass | 56/56. Includes the dedicated R-7 test (owner filter, `format()` only, sections and 39 rows unchanged) |
| `security-definer-surface.guard.test.ts` | ✅ | Pass | 84/84 |
| Failure path in Jest | ✅ | Pass | 5 new mutations go red: branch removed, every owner, tags unsorted, sort without `COLLATE "C"`, `evtenabled` joined with `\|\|` |
| `git diff --stat` | ✅ | Pass | Only the checker (+13), its test (+37) and this workplan. Nothing else modified or untracked |
| Happy path, staging (DO, read-only, on this sha256) | ✅ | Pass | Two runs: 39 rows, VERDICT PASS, byte-identical. Staging has no `postgres`-owned event trigger, so P26 is unchanged by construction |
| Failure path, production (DO, read-only, on this sha256) | ✅ | Pass | VERDICT FAIL, as expected for the empty project. P26 moved with exactly +1 line (the `ensure_rls` trigger); only P26 and the PARITY KEY moved |

**Issues:** none. **Status:** ✅ R-7 ready for commit on sha256 `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69`.

### QA: DV-3, the apply fragments (2026-11-25)

**Test mode:** full. **Strategy used:** A (Jest text audit, the in-test mutations, and QA's own breaks applied to scratch copies), plus E (a record of the main session's read-only live probe of the guard). The fragments write, so no Jest run can execute them. **Focus:** schema, security. **Skipped:** QA ran no SQL itself. The live guard result below comes from the main session. **Input source:** TL brief, plus section 15 and SA's DV-3 conditions in section 19.

**Signed artefacts (QA recomputed each one with `sha256sum`, and each matches the brief):**

| File | sha256 | Lines |
|---|---|---|
| `supabase/baseline/before-schema.sql` | `d3731e3fb0d1a58727e4a3bc529b681b66961da172858219322ddb99a72be0d3` | 273 |
| `supabase/baseline/after-schema.sql` | `f4a1fdc4d81e0f65526ffd7b8ee941c9b45ceb18fceac9afd6aa2ad749e61ec8` | 146 |
| `scripts/check-schema-parity.sql` (unchanged; `git diff origin/main` is empty) | `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69` | |

| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Parity suite alone | ✅ | Pass | 127/127 |
| The parity suite with the SECURITY DEFINER guard, the Tailwind escape guard and the migration number guard | ✅ | Pass | 4 suites, 223/223. The SECURITY DEFINER guard scans the two untracked `.sql` files and stays green |
| Mutation counts | ✅ | Pass | From the verbose run: checker 28, proof 17, step 3, before-schema 44, after-schema 21. The checker, proof and step arrays are byte-identical to `origin/main` (QA compared an md5 of each array), so the `scrubSql` change moved none of them. The DV-1 count of 23 predates R-7, which added 5 (23 + 5 = 28) |
| Each mutation asserts its own complaint | ✅ | Pass | Every `it.each` checks `broken !== original` and then matches its specific regex |
| QA's own breaks, on scratch copies | ✅ | Pass | 7 of 8 red, each with its own complaint (table below). QA ran the real test file in a scratch mirror against copied fragments. The real files were never edited, and their sha256 values were re-checked afterwards. The one green break is Edge case 1 |
| F-1 (SA, Medium) | ✅ | Done | All six required breaks are present: relation, function, `operator_private`, installed extensions, `auth.users` trigger, and `RAISE EXCEPTION` changed to `RAISE NOTICE`. The three suggested breaks are present too: neutraliser limited to `public`, the per-schema half of the end state, and an id that differs from its name. Each passes, so each goes red. `before-schema.sql` is unchanged at `d3731e3f...e0d3` |
| F-2 (SA, Low) | ✅ | Done | Header item 5 and the matview refusal message both send the REFRESH to the end of `seed-import.psql`, after the seed rows and before its RELEASE, and say the check moves with it. A new T16 rule pins the message, and its mutation (pointing it back at `after-schema.sql`) goes red. New sha256 `f4a1fdc4...61ec8` |
| F-3 (SA, Low) | ✅ | Done | `plans` is recorded in the "Table absent on staging" class with the 2026-11-25 `to_regclass` result. There is a superseded pointer at section 4.2 (rows 1 to 3) and one on section 5's bucket row (`ON CONFLICT`) |
| Typecheck (DV-9), project-wide, filtered to touched files | ✅ | Pass | `tsc --noEmit -p tsconfig.json` with a 12 GB heap. It exited with code 2 and 2,708 output lines: 1,846 diagnostics, of which 1,407 are semantic TS2xxx errors, so the semantic pass ran. No heap or V8 trace. 0 diagnostics in `schemaParityBaseline.test.ts`, and `--listFilesOnly` shows the file is in the program. The `.sql` files are not TypeScript |
| Bytes: both `.sql` files | ✅ | Pass | 0 bytes above 0x7F, 0 CR, 0 tabs. `git check-attr eol` gives `lf` for both. The `.gitattributes` diff is the two `eol=lf` lines plus a comment |
| Undecodable CSS escapes | ✅ | Pass | The Tailwind guard lists files with `git ls-files`, so it does not see the untracked files. QA ran its decoder on all five slice files: 0 undecodable escapes. The two `.sql` files contain no backslash at all |
| Tracked-text privacy, across `git diff origin/main` and both untracked files | ✅ | Pass | No 20-character project ref and no `supabase.co`, pooler or Vercel host. No key prefix, JWT, connection string or password. No personal path or name. No ACL string (`role=privs/grantor`) and no grantee paired with a privilege. The only project names in the text are environment roles ("staging", "production"). The event-trigger names are platform names, already in R-6, and the bucket values are already public in the tracked migrations. "Bypassing" appears once, in SA's plain statement that `postgres` bypasses RLS; there is no attack narrative |
| Slice file set | ✅ | Pass | Modified: `.gitattributes`, this workplan and the test file. Untracked: the two fragments. Nothing under `supabase/migrations/` |
| Live gate for the guard (main session, read-only, 2026-11-25) | ✅ | Pass (recorded) | The `$guard$` block (lines 54 to 183 of `before-schema.sql`, the signed sha256) was run alone in a read-only transaction. **Production (empty): PASSED.** **Staging: REFUSED, with 9 reasons:** `auth.users` has rows; `public` holds a relation, a function, a type and an object; `operator_private` exists; `vector` or `btree_gist` is installed; a bucket id exists; `auth.users` has a trigger. The event-trigger check did not fire on staging, as expected, because staging has exactly the six. This meets SA's carried-forward probe: at least the `auth.users`, relation, function, type, object, `operator_private`, bucket and trigger reasons on staging, and a pass on production. QA did not run it again. Recorded under the privacy ruling: reasons only, no counts, no object names |
| Live gate for the full fragments | ⬜ | Owed | U5r on the empty production project. The extensions, the neutraliser, the end state and everything in `after-schema.sql` have passed text review and Jest only |

**QA's own breaks (scratch copies; the full parity suite was run against each):**

| Break | File | Result | Complaint printed |
|---|---|---|---|
| The whole `auth.users` rows `IF` block deleted | before | Red | `guard: does not refuse on rows in auth.users` |
| Guard `RAISE EXCEPTION` changed to `RAISE WARNING` | before | Red | `guard: does not refuse on the refusal raises` |
| Lower-case `commit;` added mid-line after `SET LOCAL` | before | Red | `transaction control commit` |
| `pg_catalog.` dropped from a `JOIN` in the extensions block | before | Red | `unqualified name after JOIN: pg_namespace` |
| `avatars` size limit changed by 1 byte | after | Red | `buckets: expected avatars:true:4194304,... found avatars:true:4194305,...` |
| Trigger changed to `FOR EACH STATEMENT` | after | Red | `trigger: expected exactly the auth.users signup trigger, found ...` |
| Bucket count threshold changed from `<> 5` to `<> 4` | after | Red | `buckets: the five rows are not counted after the insert` |
| A MIME type removed from `avatars` | after | **Green** | none (Edge case 1) |

### Issues Found (DV-3)

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **T16 does not pin the bucket MIME lists.** File: `scripts/__tests__/schemaParityBaseline.test.ts` (`auditAfterSchema`). Severity: Low.
   - Steps to reproduce: remove `'image/gif'` from the `avatars` row in a copy of `after-schema.sql`, then run the suite against the copy.
   - Expected: red, if the MIME lists are meant to be pinned.
   - Actual: 127/127 green.
   - Section 15 claims only ids, public flags and size limits for T16, so this is not a regression against the spec. The parity checker's P20 compares the sorted types live at U5r and U6, so a drift cannot ship unseen. Suggested fix: add each bucket's sorted MIME list to `BUCKETS`.
2. **The Tailwind escape guard still cannot see untracked files** (the same item as DV-1 Edge case 3). QA ran its decoder by hand. CI covers the files once they are committed.

### Test Outputs / Logs (DV-3)

```text
npx jest scripts/__tests__/schemaParityBaseline
Tests:       127 passed, 127 total

npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__/security-definer app/__tests__/tailwind-css-escape supabase/migrations/__tests__/migrationNumberUnique
PASS supabase/migrations/__tests__/migrationNumberUnique.guard.test.ts
PASS scripts/__tests__/schemaParityBaseline.test.ts
PASS app/__tests__/tailwind-css-escape.guard.test.ts
PASS supabase/__tests__/security-definer-surface.guard.test.ts
Tests:       223 passed, 223 total

verbose name prefixes: checker 28, proof 17, step 3, before-schema 44, after-schema 21

NODE_OPTIONS=--max-old-space-size=12288 npx tsc --noEmit -p tsconfig.json
exit=2; 1846 "error TS"; 1407 TS2xxx; 0 heap/V8 lines; 0 in schemaParityBaseline.test.ts

git check-attr eol: before-schema.sql: eol: lf / after-schema.sql: eol: lf
non-ASCII bytes 0 / 0; CR 0 / 0
```

### Final Status (DV-3)
- [x] All acceptance criteria pass: ready for commit on `before-schema.sql` `d3731e3f...e0d3` and `after-schema.sql` `f4a1fdc4...61ec8`, with the checker unchanged at `83cb77ba...fa69`. The live gate for both fragments remains U5r. Any edit to either fragment re-keys its sha256 and re-opens this sign-off
- [ ] Issues found — Dev must address before commit

### QA: DV-2, DV-4 and DV-5 (seed half) (2026-11-25)

**Test mode:** full. **Strategy used:** A (Jest text audit, the in-test mutations, and QA's own breaks on scratch copies), plus E (a record of the main session's read-only live runs). The export and import need psql and the import writes, so no Jest run can execute them. **Focus:** schema, security. **Skipped:** QA ran no SQL itself (no DB tool); the live results below come from the main session. **Input source:** TL brief, section 15 (T3, T8, T18 to T21), SA's DV-2/4/5 code review and Dev's two responses in section 19.

**Signed artefacts (QA recomputed each with `sha256sum`; each matches the brief).** Branch `feature/prod-2-seed-and-proof-scripts`, off `origin/main` `d5609e22`, uncommitted.

| File | sha256 |
|---|---|
| `scripts/check-baseline-seed.sql` | `f634056a2286dd2420916ad7c6b589df5840fa447ca99e4f26478823326161a1` |
| `supabase/baseline/seed-export.psql` | `fdb93ecdc0c35899d755ed2fc8e688678deec8e9e08669cafb32f7facd88da82` |
| `supabase/baseline/seed-import.psql` | `0129ede5582c0f4525dfd2678f1221c149e8d21a0474205d1ed088304150663d` |
| `supabase/baseline/prove-seed-checker-can-fail.psql` | `c166a79a770c6c5d8e3e28fa0f04e9eb961b6e05794d918081a18c93fe288051` |
| `supabase/baseline/prove-seed-checker-step.psql` | `7c7bcc146648d1abfa9d46341265aec2c1423f930ff04562930770cf276a613d` |
| Protected, unchanged: the parity checker, before-schema, after-schema, the parity proof and its step | `83cb77ba...fa69`, `d3731e3f...e0d3`, `f4a1fdc4...61ec8`, `e42f6107...60d7`, `b3f6d79c...0376` |

| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Parity suite alone | ✅ | Pass | 249/249 |
| With the SECURITY DEFINER, Tailwind escape, migration number and live-price guards | ✅ | Pass | 5 suites, 369/369 |
| Mutation counts | ✅ | Pass | From the verbose run: checker 28, proof 17, step 3, before-schema 44, after-schema 21 (unchanged; the test-file diff against `d5609e22` removes 0 lines); seed checker 23, export 28, import 42, seed proof 15, seed step 3 |
| QA's own breaks, on scratch copies | ✅ | Pass | 7 of 8 red, each with its own complaint (table below). QA ran a copy of the suite with `ROOT` pointed at a scratch mirror; the real files were never edited, and all ten sha256 values were re-checked afterwards. The one green break is Edge case 1 |
| S-1 (SA, Medium) | ✅ | Done | All nine required breaks present and red: import guard RAISE NOTICE, not-postgres, the 19-table count, generated-or-identity, the export VERDICT PASS half; the import comparison's own 25-row VERDICT PASS check (row count and PASS half, two breaks); export jsonb settings value and the `to_regclass IS NULL` half; the seed proof staging guard's RAISE |
| S-2 (SA, Medium) | ✅ | Done | 12 anchored `.gitignore` lines (repo root and `supabase/baseline/`). `git ls-files -ci --exclude-standard` lists 0 files. `git check-ignore` ignores all 15 artefact names QA tried (`seed-<table>.csv`, `seed-check-export.csv`, `seed-check-import.csv`, `seed-proof-run.csv`, `parity-proof-run.csv`, `x.dump`, `schema.sql`, `schema.list`, `schema.filtered.list`, in both places) and none of the five seed files, both fragments, the parity proof pair or the parity checker. The Jest tripwire is kept |
| S-3 (SA, Low) | ✅ | Done | The seed proof header says "NEVER PART OF U5r OR U5"; T21 pins it and its break goes red |
| Constraint (a): no `client_min_messages` in DV-2/DV-4 | ✅ | Pass | None in the checker, export or import (header mentions only). The seed proof sets it twice, after each BEGIN, as SA ruling 6 allows |
| Constraint (b): no top-level transaction control in the import or the checker | ✅ | Pass | The import holds only `SAVEPOINT baseline_seed_import` (first) and its RELEASE (last); every BEGIN/END is inside a `DO` body. The checker holds none |
| Constraint (c): export and seed proof say never in U5r/U5 | ✅ | Pass | Both headers |
| Constraint (d): hashes server-side, UTF8 | ✅ | Pass | Every md5 is in the checker's SQL; export and import both `SET LOCAL client_encoding = 'UTF8'` with the five other context pins |
| Constraint (e): REFRESH slot | ✅ | Pass | Step 8 comment block is after the comparison and the key print, immediately before `RELEASE SAVEPOINT baseline_seed_import`; T20 pins the order |
| Typecheck, project-wide, filtered to touched files | ✅ | Pass | `tsc --noEmit -p tsconfig.json` with an 8 GB heap: 2,708 output lines, 1,846 diagnostics, 1,407 semantic TS2xxx, so the semantic pass ran. No heap or V8 trace. 0 diagnostics in `schemaParityBaseline.test.ts`; `--listFilesOnly` shows it in the program |
| Bytes: the five seed files | ✅ | Pass | 0 bytes above 0x7F, 0 CR; `git check-attr eol` = `lf` for all five; five `eol=lf` lines in `.gitattributes` |
| Undecodable CSS escapes | ✅ | Pass | QA ran the Tailwind guard's decoder by hand on the five seed files, the test file, the workplan, `.gitignore` and `.gitattributes`: 0 undecodable (the psql `\copy`, `\set` etc. decode to valid code points) |
| Standalone "into" | ✅ | Pass | 0 in the seed checker (T18). It appears once in each psql-only header's "never paste" warning, as in the DV-3 fragments |
| Tracked-text privacy | ✅ | Pass | Across the diff and the five new files: no seed data value, project ref, host, pooler, key, JWT, connection string, ACL string, personal path or name, and no attack narrative. The only long hex strings are the file sha256 values. E01 picks its F6 column at run time, so the column name is not in text |
| DV-2 live gate (main session, read-only, `execute_sql`, 2026-11-25) | ✅ | Pass (recorded) | Seed checker on staging, SET line dropped, in `begin read only`: 25 rows, VERDICT PASS 22/0, S01 to S19 = 954 rows, S20 one row, S21 both sequences clear and exactly the two owned sequences. CONTEXT KEY `e2b99136...03ed`, SEED KEY `41375f17...864c`. A full second run of the same text was byte-identical: md5 over all 25 `check_name\|result\|detail` lines = `85e65407...e475` for both. This also closes the second-run item SA listed as owed |
| Export `$guard$` probe (SA live gate before QA sign-off) | ✅ | Pass (recorded) | `seed-export.psql` lines 87 to 228, on the signed sha256. **Staging**, inside `begin isolation level repeatable read read only; ... rollback;`: passed. **Production**: refused, "a seed table is missing...". The production run used a shortened guard holding the transaction check and the table/primary-key check; the full guard contains the same check, so the refusal stands. The PK, FK, jsonb and json predicates held on staging's real catalog |
| F6 inputs (main session) | ✅ | Pass (recorded) | The E01 column rule resolves to a usable text column on `website_archetypes`; `system_settings_config` key `admin_users` = 1 row |
| Live gates still owed | ⬜ | Owed | U4 (the export itself), U5r (the import fragment's live gate), U6 (the seed proof) |

**QA's own breaks (scratch copies; the "passes every rule" audits run against each):**

| Break | File | Result | Complaint printed |
|---|---|---|---|
| `OR imported.detail IS DISTINCT FROM exported.detail` removed from the comparison | import | Red | `comparison: does not refuse on any row that differs` |
| `IF differing IS NOT NULL` inverted to `IS NULL` | import | Red | `comparison: does not refuse on any row that differs` |
| Export TimeZone pin changed from `'UTC'` to another zone | export | Red | `context: SET LOCAL TimeZone = 'UTC'; is not pinned between BEGIN and the guard` |
| `exchange_rates` dropped from `jsonb_copied` | export | Red | `guard: jsonb_copied is not the tables with nulled columns` |
| A `WHERE src.id > 0` filter added to the `help_articles` copy | export | Red | `copy: help_articles is not copied as it is` |
| S06 `jsonb_set` path changed from `value` to `val` | checker | Red | `S06: the admin_users key is not emptied the way the export empties it (SA R-3)` |
| S20 kind changed from `single` to `seed` | checker | Red | `sections: S20 is not single / rows` |
| E04 `must_change` narrowed to `['S21']` | seed proof | **Green** | none (Edge case 1) |

### Issues Found (DV-2, DV-4, DV-5)

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **T21 does not pin each step's `must_change` / `may_change` lists.** File: `scripts/__tests__/schemaParityBaseline.test.ts` (`auditSeedProof`). Severity: Low.
   - Steps to reproduce: in a copy of `prove-seed-checker-can-fail.psql`, change E04's `must_change` from `ARRAY['S16', 'S21', 'SEED KEY', 'VERDICT']` to `ARRAY['S21']`, then run the suite against the copy.
   - Expected: red, if the expectation table is meant to be pinned.
   - Actual: green.
   - Not vacuous live: with that change S16, SEED KEY and VERDICT would move outside both lists, so E04 reads FAIL at U6 and the proof fails closed. The gap is only that a weakened expectation is not caught before the run. Suggested fix: pin the `seed_proof_expect` VALUES rows in T21.
2. **The Tailwind escape guard still cannot see untracked files** (same as DV-1 Edge case 3 and DV-3 Edge case 2). QA ran its decoder by hand; CI covers the files once they are committed.

### Test Outputs / Logs (DV-2, DV-4, DV-5)

```text
npx jest scripts/__tests__/schemaParityBaseline
Tests:       249 passed, 249 total

npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__/security-definer app/__tests__/tailwind-css-escape supabase/migrations/__tests__/migrationNumberUnique lib/ai/pricing-research/__tests__/livePriceWrites
PASS supabase/migrations/__tests__/migrationNumberUnique.guard.test.ts
PASS lib/ai/pricing-research/__tests__/livePriceWrites.guard.test.ts
PASS scripts/__tests__/schemaParityBaseline.test.ts
PASS app/__tests__/tailwind-css-escape.guard.test.ts
PASS supabase/__tests__/security-definer-surface.guard.test.ts
Tests:       369 passed, 369 total

verbose name prefixes: checker 28, proof 17, step 3, before-schema 44, after-schema 21,
seed checker 23, seed export 28, seed import 42, seed proof 15, seed step 3

NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json
1846 "error TS"; 1407 TS2xxx; 0 heap/V8 lines; 0 in schemaParityBaseline.test.ts

git ls-files -ci --exclude-standard: 0 lines
git check-attr eol: lf x5; non-ASCII bytes 0 x5; CR 0 x5
```

### Final Status (DV-2, DV-4, DV-5)
- [x] All acceptance criteria pass: ready for the user's diff review, then commit, on the five sha256 values above, with every protected file unchanged. The live gates for the export, the import and the seed proof remain U4, U5r and U6. Any edit to a seed file re-keys its sha256 and re-opens this sign-off
- [ ] Issues found — Dev must address before commit

### QA: C-1 bucket fix, K-1 and K-2 (2026-11-29)

**Test mode:** full. **Strategy used:** A (Jest text audit, the in-test mutations, and QA's own breaks in a scratch test that was deleted after the run), plus byte and git checks. No live probe: `before-schema.sql` is unchanged, so the 2026-11-25 guard probe on both projects still counts (SA). **Focus:** schema, security. **Skipped:** no SQL run (none needed). **Input source:** TL brief and SA's "For QA" list in section 19 ("SA code review: C-1 bucket fix and the OQ-15 re-run").

**Signed artefacts (QA recomputed with `sha256sum`).** Branch `fix/prod-2-after-schema-buckets`, off `e91986b1`, uncommitted. `origin/main` is at `9ba7a890`; the two commits it is ahead by touch no baseline file, checker, seed file, this test or this workplan.

| File | sha256 | Against `origin/main` |
|---|---|---|
| `supabase/baseline/after-schema.sql` | `028a243e248b696283c93ebe39eb79104d58751dbf63e1ab47388b55b81727e8` | Changed (was `f4a1fdc4...61ec8`); 146 lines |
| `supabase/baseline/before-schema.sql` | `d3731e3fb0d1a58727e4a3bc529b681b66961da172858219322ddb99a72be0d3` | Byte-identical (`cmp` against `git show origin/main:`) |

| Criterion (SA's QA list) | Tested? | Result | Notes |
|---|---|---|---|
| 1. Parity suite alone | ✅ | Pass | 253/253 |
| 1. With the SECURITY DEFINER, Tailwind escape, migration number and live-price guards | ✅ | Pass | 5 suites, 373/373 |
| 1. Mutation counts (verbose run) | ✅ | Pass | checker 28, proof 17, step 3, before-schema 45, after-schema 24; seed checker 23, export 28, import 42, seed proof 15, seed step 3. The four new breaks are present and green |
| 2. `before-schema.sql` byte-identical to `origin/main` | ✅ | Pass | sha256 above, `cmp` clean, `git diff origin/main` empty |
| 2. `after-schema.sql` sha256 | ✅ | Pass | `028a243e...727e8`, as signed |
| 3. Only the insert row, the count and comments changed | ✅ | Pass | `git diff origin/main`: 6 added, 6 removed. One insert row removed (`business-data-exports`, its size and MIME list); the count's id list loses that id and `<> 5` becomes `<> 4`; the header item 2 and the step comment say four (plus two new comment lines on why). The count's `RAISE EXCEPTION` message also reads "four" instead of "five": a string literal inside the count block, part of the count change, no behaviour beyond the text. The four remaining rows are unchanged |
| 3. ASCII, LF, T15 to T17 | ✅ | Pass | 0 bytes above 0x7F, 0 CR, `git check-attr eol` = `lf`, `git ls-files --eol` = `i/lf w/lf`. T15/T16/T17 audits green on the real file |
| 4. QA's own breaks on the retired-id check | ✅ | Pass | 7 of 7 behave as expected (6 red, 1 expected clean); table below. Scratch test deleted; `git status` shows only the three files, and both fragment sha256 values re-checked afterwards |
| 5. K-1 | ✅ | Pass | Step U5 probe (3) reads "4 bucket rows (5 until the C-1 fix, 2026-11-29; SA K-1)". T10 carries "(45 and 24 since the C-1 fix, 2026-11-29)". OQ-8 left as asked, as SA allowed |
| 5. K-2 | ✅ | Pass | 6.1 heading: "954 rows at the DV-2 live gate, 2026-11-25; re-counted at `T_dump`" (not 955). Table 6: "218 (217 until 2026-11-29: `support_email`, SQL Scripts 20261139)". The snapshot line under the table names S01 to S19 at `T_dump` and the import's comparison with the export as the authority. DV-2 live gate marked ✅ (2026-11-25) and reworded to "a same-sitting count of the 19 tables (954 on 2026-11-25)". All as ruled in ruling 2 (a) and (b) |
| 6. Workplan line endings | ✅ | Pass | Settled: both reports are right about different copies. The working tree is CRLF (1831 CR, 1831 LF, so no mixed lines; this is SA's figure), because `core.autocrlf=true` and the file has no `eol` attribute (`git ls-files --eol`: `i/lf w/crlf`). The index and `origin/main` blob are LF (0 CR; Dev's figure). The blob git would store is LF: `git hash-object --path` on the working copy gives `ea653c1e...`, equal to the hash of the copy with every CR stripped. `git diff --numstat`: 87 added, 10 removed, identical with `--ignore-cr-at-eol`; `git diff` output holds 0 CR. No whole-file churn. Same for the test file (`i/lf w/crlf`, 29/11) |
| 7. Privacy, added lines of the three files | ✅ | Pass | 122 added lines scanned: no host, URL, pooler, connection string, project ref, key, JWT, email, ACL or grant content, or personal path or name. The only long hex strings are the three fragment sha256 values. Content is bucket ids, sizes, MIME types, file names, migration numbers and counts |
| Typecheck, filtered to the touched test file | ✅ | Pass | `tsc --noEmit -p tsconfig.json` with an 8 GB heap ran to the end: 2,704 output lines, 1,839 diagnostics, 1,401 semantic TS2xxx, so the semantic pass ran. No heap or V8 trace. 0 diagnostics in `schemaParityBaseline.test.ts`, which `tsconfig.json` includes (`**/*.ts`, only `node_modules` and `archive` excluded) |

**QA's own breaks (a scratch test that imports `auditAfterSchema` / `auditBeforeSchema` and runs them on edited copies; the real files were never edited):**

| Break | File | Result | Complaint printed |
|---|---|---|---|
| `avatars` row's id and name swapped for the retired id in the insert only; count unchanged (still 4 rows) | after | Red | `buckets: expected ...` and `buckets: the retired bucket business-data-exports is carried` |
| `website-images` swapped for the retired id in the count only, still `<> 4` | after | Red | `buckets: the four rows are not counted after the insert` and the retired complaint |
| An extra fifth insert row written as `E'business-data-exports'` | after | Red | Only the retired complaint: the T16 row regex does not see an `E'...'` row, so the retired check is what catches it (see Edge case 1) |
| The retired id inserted inside a separate new `DO` block | after | Red | `inserts: expected storage.buckets then public.bos_cron_run_recording, found ...` and the retired complaint |
| The retired id quoted in a comment only | after | Clean (expected) | none: comments are blanked first, so no false positive |
| The guard's retired id misspelled (`business-data-export`) | before | Red | `guard: does not refuse on exactly our four bucket ids and the retired one (found ...)` |
| `contact-documents` replaced by a second retired id in the guard | before | Red | the same guard complaint |
| (Probe of an existing rule) An extra fifth row with a new id `E'other-bucket'`, public | after | **Green** | none (Edge case 1) |

### Issues Found (C-1)

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **T16's bucket row regex skips a row whose literals use the `E'...'` form.** File: `scripts/__tests__/schemaParityBaseline.test.ts` (`auditAfterSchema`). Severity: Low. Not introduced by this slice: the row regex is unchanged since DV-3.
   - Steps to reproduce: in a copy of `after-schema.sql`, add `(E'other-bucket', E'other-bucket', true, 52428800, ARRAY['application/zip']::text[])` as a fifth insert row and run `auditAfterSchema` on it.
   - Expected: red (an extra, public bucket carried).
   - Actual: green. The four pinned rows still match, the count of the four ids still passes, and the insert count is still two.
   - Not silent live: production would hold a bucket staging lacks, so P20 fails at U5r. With the retired id the new retired check already goes red. Suggested fix: count the rows in the `VALUES` list independently of the row regex (for example, top-level `(` groups), and refuse if that count differs from `BUCKETS.length`.
2. **Section 2 (analysis summary) still says "5 storage bucket rows"** for staging (line 70). Severity: Low. It is the dated analysis snapshot, like its other counts, and SA did not list it under K-1; a "(4 since MX-7)" note would stop a reader taking it as current. Not a sign-off condition.
3. **T10 wording.** "(45 and 24 since the C-1 fix, 2026-11-29) (after SA review F-1 and F-2)" puts the new parenthesis before the older one, so it reads as if F-1 and F-2 came after the C-1 fix. Cosmetic.

### Test Outputs / Logs (C-1)

```text
npx jest scripts/__tests__/schemaParityBaseline
Tests:       253 passed, 253 total

npx jest scripts/__tests__/schemaParityBaseline supabase/__tests__/security-definer app/__tests__/tailwind-css-escape supabase/migrations/__tests__/migrationNumberUnique lib/ai/pricing-research/__tests__/livePriceWrites
PASS supabase/migrations/__tests__/migrationNumberUnique.guard.test.ts
PASS lib/ai/pricing-research/__tests__/livePriceWrites.guard.test.ts
PASS scripts/__tests__/schemaParityBaseline.test.ts
PASS app/__tests__/tailwind-css-escape.guard.test.ts
PASS supabase/__tests__/security-definer-surface.guard.test.ts
Tests:       373 passed, 373 total

verbose name prefixes: checker 28, proof 17, step 3, before-schema 45, after-schema 24,
seed checker 23, seed export 28, seed import 42, seed proof 15, seed step 3

QA scratch breaks: Tests: 253 skipped, 7 passed (each prints its complaints; file deleted)

git ls-files --eol
i/lf  w/crlf  attr/                docs/workplans/prod-2-schema-baseline-workplan.md
i/lf  w/crlf  attr/                scripts/__tests__/schemaParityBaseline.test.ts
i/lf  w/lf    attr/text eol=lf     supabase/baseline/after-schema.sql
i/lf  w/lf    attr/text eol=lf     supabase/baseline/before-schema.sql

workplan: working tree CR 1831, LF 1831; HEAD blob CR 0; git diff numstat 87/10 (same with --ignore-cr-at-eol)

NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json
1839 "error TS"; 1401 TS2xxx; 0 heap/V8 lines; 0 in schemaParityBaseline.test.ts
```

### Final Status (C-1)
- [x] All acceptance criteria pass: ready for the user's diff review, then commit, on `after-schema.sql` `028a243e...727e8` and the unchanged `before-schema.sql` `d3731e3f...e0d3`. K-1 and K-2 done; K-3 (private record, before U4) is the main session's. The live gate for the fragments stays U5r. Any edit to either fragment re-keys its sha256 and re-opens this sign-off
- [ ] Issues found — Dev must address before commit

### QA: SA ruling 2026-12-05, U5r extension versions (X-5) (2026-12-05)

**Test mode:** full (static). **Strategy:** A (Jest audits and mutations), plus QA's own breaks through a temporary test file, deleted after the run. **Focus:** schema. **Skipped:** the live U5r re-run (DO's gate, not QA's; no database touched). **Input source:** the SA ruling's "QA checks" and the main session's brief.

**Artefact:** `supabase/baseline/before-schema.sql` sha256 `28cf7544ca5f35d8e33535ccb4fec91955748452f63c9c1149e190c99df5055e`, re-hashed by QA. That is the sha256 SA approved. Base `origin/main` `b2a9d4fd`.

| # | Check | Result | Notes |
|---|---|---|---|
| Q1 | Parity suite, then with the four guards | ✅ PASS | 259/259; with the SECURITY DEFINER surface, Tailwind escape, migration number and live-price guards: 5 suites, 379/379 |
| Q2 | Every new or reworked mutation red on its own complaint; real file passes | ✅ PASS | All 10 extension mutations (4 reworked, 6 new) green as tests. The harness asserts that each changed the text, and each matches its own complaint. QA's own breaks, against the real file (clean): `IF NOT EXISTS` on the btree_gist line, red; vector asserted at `'0.8.3'`, red; `VERSION` on a continuation line, red (the supautils rule); lower-case `version '0.8.2'`, red (the supautils rule); `VERSION '0.8.2'`, the reviewed version, red; vector created `WITH SCHEMA extensions`, red; CREATE order swapped, red; `ALTER EXTENSION vector UPDATE TO '0.8.2'` added, red; an `EXCEPTION WHEN OTHERS THEN NULL` handler in `$extensions$`, red. **One break not caught:** dropping `nsp.nspname = 'public'` from the `$extensions$` count. This gap was already there before this change, and SA has listed it as an optimisation |
| Q3 | Against `origin/main`, only the three expected files changed; section 3 and header line 25 only; protected files byte-identical | ✅ PASS | `git diff --name-only`: the workplan, the test file and `before-schema.sql`. Hunks: `@@ -25 +25,2` (the header, now two lines, accepted by SA) and section 3 (185 to 201). sha256 identical to `origin/main`: the checker `83cb77ba...fa69`, `prove-checker-can-fail.psql` `e42f6107...60d7`, `prove-checker-step.psql` `b3f6d79c...0376`, `after-schema.sql` `028a243e...27e8`, `seed-export.psql` `fdb93ecd...da82`, `seed-import.psql` `0129ede5...663d`, `check-baseline-seed.sql` `f634056a...61a1`, `prove-seed-checker-can-fail.psql` `c166a79a...8051`, `prove-seed-checker-step.psql` `7c7bcc14...613d` |
| Q4 | `before-schema.sql` content | ✅ PASS | No `VERSION` on either CREATE EXTENSION line; the only `VERSION` is in the section 3 comment. No `ALTER EXTENSION` in code; one is in the comment. No `IF NOT EXISTS` in code; one is in the header comment, unchanged from `origin/main`. 285 lines, 0 CR, 0 non-ASCII bytes, `eol: lf`, ends in LF. T15 and T17 hold: the `before-schema.sql` audit is clean. T16 holds because `after-schema.sql` is byte-identical and its audit is clean |
| Q5 | Workplan states the restated rule, F16', K', self-checks A/B, FU-V and XC-1; D8 and R6 superseded | ✅ PASS | The X-2 rule is in section 7.1 (with self-checks A and B and a pointer to X-2), in F4, in the section 9 rule 3 note (with FU-V), in the U5r and U5 probe (1) and in both evidence lines. XC-1 is recorded as PASS. D8 and R6 are marked "Superseded by SA ruling 2026-12-05". DV-10, T9 and the section 13 row are updated |
| Q6 | Privacy | ✅ PASS | 207 added lines scanned. There is no project ref, host, region, pooler address, URL or project name. The only outside name is the public pgvector repository, in XC-1 |

**Issues found**
- Bugs: none.
- Text, already tracked as SA's V-4 (Medium): the status line, the section 13 row and the DV-3 sub-line still name `186e87a6...5825` and not `28cf7544...055e`. V-1 to V-3 are also open. None of them changes a sha256. All must land before U5r is recorded as passed.
- Edge case (Low, already there before this change, and SA's optimisation): no mutation covers dropping the `public` predicate from the `$extensions$` count. The CREATE lines pin `WITH SCHEMA public`, so the risk is small.

### Final Status (X-5)
- [x] All static checks pass on `before-schema.sql` `28cf7544...055e`: ready for the user's diff review, once SA's text conditions V-1 to V-4 land. The live gate stays U5r: a re-run with the seed on this sha256, judged by the X-2 rule with self-checks A and B
- [ ] Issues found — Dev must address before commit

### Sitting record 2026-12-05/06: U4 re-export to U6 (main session and DO)

Codes, counts and states only. File sha256 values, keys and UTC times are in the private record.

| Step | Result |
|---|---|
| Staging parity re-check before the re-export (DO, read-only, the F2 client) | VERDICT PASS, 39 rows, G1 none; CONTEXT KEY and PARITY KEY equal to F2 run 2. U3, `schema.sql`, F16' and K' reused |
| U4 re-export on `seed-export.psql` `4259c631...2182` (merged #738) | psql exit 0; 0 ERROR, 0 WARNING; 19 COPY; VERDICT PASS 22/0. 19 of 20 files byte-identical to the first export, only the settings file changed; 0 unquoted-empty `value` fields; CONTEXT KEY and SEED KEY equal to the first export (SA Q1 cross-check); secret scan 0 hits. One earlier attempt pointed at the wrong project and was refused by the export guard before any copy |
| U5r run 3 | Exit 0, 0 ERROR, 0 WARNING, ROLLBACK. Failed the X-2 rule on P03 only; seed CONTEXT KEY VOID by run order; I7 0 against 1. Production empty after |
| Lines mode (ruling 4): staging read-only; production inside a diagnostic U5r in the new order | Both exit 0. One extra attempt stopped at the `\o` path before any lines were written; nothing committed and production empty after. Differences: P03 22 lines (X-6), P16 1 line (X-2), I1, I2, I7 (X-7). The P02 and P11 differences were aligned-output padding only; their fingerprints are equal |
| X-6 derivation (DO) | Self-check A PASS, self-check B PASS, mutation control red |
| U5r of record (fourth run, new order) | Exit 0; 0 ERROR, 0 WARNING; ROLLBACK. All 67 result rows identical to the verified diagnostic run: parity P03 = P03'', PARITY KEY = K'', P16 = F16', I7 empty; seed block equal to the U4 re-export. Production empty after; extension defaults btree_gist 1.7 and vector 0.8.2 |
| Pre-U5 checks | Repo files equal `origin/main` (section 2.2); the 20 private seed files and `schema.sql` match the record (3.3a); production defaults unchanged; staging vector still 0.8.0 |
| U5 apply | Exit 0; 0 ERROR, 0 WARNING; committed. See Step U5 Evidence |
| U6 parity proof | Exit 0; BASE, POST and AFTER PROVEN; every D step PROVEN except D17 NOT RUN (no candidate; SA accepted, condition met: D16 changed P16, P17, P18, P26 and the PARITY KEY); 0 FAIL, 0 SCRIPT ERROR; `PASS, NOT RUN steps go to SA` |
| U6 seed proof | Exit 0; every step PROVEN; `PROOF PASS` |
| After U6 | Production unchanged; 0 users |

**Still owed:** DO-6 (advisors), DO-7 (change record), Step U5 probes (3), (4) and (6), DV-6 (README), DV-10 (manifest); the go-live settings `memory_global_debug_mode` and `orchestration_budget_overage_allowed` set OFF on production; `admin_users` rows after the first login (N-6); FU-L, FU-C and FU-V (section 19).

**Close-out, 2026-12-13.** DO-6 passed (see section 14). Step U5 probes, read-only: (3) operator secret table 0 rows, the cron-recording initialisation row present, 4 bucket rows, 1 user (the platform admin account created at go-live, which supersedes the expected 0); (4) the empty-target guard refused on production, on the baseline's own objects; (6) the user confirmed in the Data API settings that production exposes `public` and `graphql_public` only, `operator_private` is not exposed, and the list matches staging's. The two go-live settings read OFF on production (set by the user on 2026-12-12). DO-7 is recorded in Step U5. DV-6, DV-10 and the D9 guard are in the close-out PR. Moved out of PROD-2: the team's `admin_users` rows after their first production sign-in (N-6, PROD-3), and FU-L, FU-C and FU-V, each now its own HARDEN task.

### QA: PROD-2 close-out (2026-12-13)

**Test mode:** full
**Strategy used:** A (Jest: the new D9 guard and five related suites), mutation runs on the real tree (files added or edited, run, then restored), and doc checks (links, sha256, H, a public-repo scan). No runtime code and no SQL in the diff, so there is nothing to run against a database.
**Focus:** schema, security
**Skipped:** none. Out of scope by design: the guard cannot see SQL pasted into a dashboard (its stated limit; the parity checker owns that).
**Input source:** prompt keywords (TL brief), against SA's close-out review in section 19

| Check | Result | Notes |
|---|---|---|
| 1. Happy path: `forwardRule.guard`, `migrationNumberUnique.guard`, `security-definer-surface.guard`, `tailwind-css-escape.guard`, `entitlementSqlScripts.guard`, `schemaParityBaseline` | PASS | 6 suites, 444 tests, all green. The new guard alone: 13 of 13 |
| 1b. The PR gate collects the new test | PASS | `jest --config jest.gate.config.js --listTests` lists `supabase/__tests__/forwardRule.guard.test.ts`. It matches `**/__tests__/**`, no ignore pattern covers it, and `.github/ci/jest-quarantine.json` does not name it |
| 2a. A new hand-run script `supabase/SQL Scripts/20261300_qa_dummy.sql` | PASS | Guard red (8 of 13 fail: the main assertion plus the fixtures that compare exact lists against the live tree). Every failure names `20261300_qa_dummy.sql` and says "Write a numbered migration instead". File deleted |
| 2b. A correctly paired rollback `20261136_session_charge_decisions_rollback.sql` (migration exists, no rollback before) | PASS | Guard green, 13 of 13. File deleted |
| 2c. H changed in `supabase/baseline/README.md` only (`20261141` to `20261140`) | PASS | Guard red, 2 of 13, with "H differs: supabase/migrations/README.md says `20261141`, supabase/baseline/README.md says `20261140`". Restored from a byte copy; `cmp` equal |
| 2d. Tree restored | PASS | `git status --porcelain` identical to before the mutation runs; guard green again, 13 of 13. No `git stash`, no `git checkout --` |
| 3a. Links | PASS | 53 relative links and anchors in the two new docs, both READMEs, the skill and the workplan resolve (anchors by GitHub slug rules). Every backticked repo path in the new docs exists (the only miss is the guard's deliberate fixture `20269999_nothing.sql`) |
| 3b. Manifest repo-file sha256 | PASS | All 10 rows in manifest section 2 equal `git show origin/main:<path> \| sha256sum`; the checker and seed-checker values in section 1 and the `seed-export.psql` short form `4259c631...2182` agree too |
| 3c. H = `20261141` | PASS | `supabase/migrations/20261141_issue_report_acknowledgement.sql` exists. Both READMEs name it once. The manifest's post-dump table equals `origin/main`: 20261142 to 20261163, no 20261155 or 20261156, landing dates equal `git log --diff-filter=A` |
| 3d. Public-repo scan (diff plus the three new files) | PASS | No email address, Supabase project ref or host, Vercel id, personal path or user name, and no key, token or connection-string pattern. The digests (PARITY KEY, SEED KEY, sha256) are tracked by design (SA, section 19 item 4). `us-east-1` is already on `origin/main` in this workplan |

**Issues found:** none. Bugs: none. Performance: none. Edge cases (no change asked): a single new hand-run script turns 8 of the guard's 13 tests red, because the negative fixtures compare exact lists built from the live folder; each failure names the file, so the signal is clear, only repeated.

**Final Status (close-out)**
- [x] All checks pass: ready for the user's diff review and commit
- [ ] Issues found — Dev must address before commit

---

## 21. Commit Info

_RM populates this section._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-23 | Workplan created | PROD-2 (B1a to B1g). Baseline kept out of git; archive = leave in place + README marker (0 existing tests changed); 19-table seed (954 rows); catalog fingerprint checker with VERDICT, P00 to P23, PARITY KEY and I rows, proven able to fail by rolled-back deliberate differences; nine SA decisions with recommendations |
| 2026-11-23 | SA workplan review | Approved with conditions. D1 to D5, D6 and D8 approved; D7 amended (staging reads are in the exception); D9 redesigned as a frozen-list ratchet. Blocking: end-state default-ACL assertion, global default ACLs, foreign grantors (OQ-13), one deliberate difference per section, anti-vacuity reconciliation, stronger empty guard, savepoint atomicity precondition, identity-column seed fix, widened OQ-6, seed completeness (OQ-15), parity after either environment's apply, rehearsal U5r, Environment changes section |
| 2026-11-23 | SA addendum on staging OQ answers | R-1 complete 20261010 / 20261123 / 20261126 on staging before the dump (find the cause of the partial first); R-2 drop the trigger-disable step, null six FK columns at source, insert-trigger assertion; R-3 empty the `admin_users` settings key, not re-populated; R-4 bucket delete trigger: fix-forward by UPDATE, removal via dashboard |
| 2026-11-23 | SA ruling on the staging apply plan + OQ-15 | 20261010 as written; 20261123 lines 284-377 only (full re-paste refused: it would undo 20261124's status check), with BEGIN and a 5 s lock_timeout; 20261126 not pasted, proven by G26; checker additions; rule for migration-inserted rows (seed / after-schema / excluded) |
| 2026-11-23 | DV-1 code complete (Dev) | `scripts/check-schema-parity.sql` (39 rows: VERDICT, P00 to P26, G1, CONTEXT KEY, PARITY KEY, I1 to I8), `prove-checker-can-fail.psql` + `prove-checker-step.psql` (one rolled-back deliberate difference per section, targets chosen at run time), `scripts/__tests__/schemaParityBaseline.test.ts`, three `.gitattributes` lines. Sections 7.1, 7.2, 7.4, 12 (U6), 13, 14 (DV-1, DO-1b to DO-5b), 15 and the section 19 Dev response updated. Not yet run against a database: DO-1b first |
| 2026-11-23 | SA code review of DV-1 | Fix Required. Blocking: (1) staging guard + lock_timeout in the proof, (2) D16 may also move P18 (extension comment), (3) P15 anchor (B-2), (4) NOT RUN on refusal only for D16, D17, D19 to D23, DG1, (5) T13 escape-hatch scan of both `.psql` files + meta-command allow-list. Six Dev deviations accepted; non-blocking items 6 to 12 to land before F2; section 20 privacy ruling (no per-section privilege md5). Addendum: DO-1b's 42725 (`text || "char"` at lines 135 and 390) was missed by SA; the `::text` casts and a Jest rule are approved; the verdict is conditional on a DO-1b re-run against the final file; pg_graphql, MCP search_path (VOID across clients) and empty-publication rulings |
| 2026-11-23 | DV-1 fixes after DO-1b and the SA code review (Dev) | The two approved `::text` casts (42725) plus SA fixes 1 to 5 and items 6 to 12 in one pass. Checker sha256 now `bf1a7b31...71ec`. New T14 `"char"` concatenation rule. Recorded that text-only tests cannot catch planner errors, so DO-1b on the exact file is a required gate before SA/QA sign-off on any checker change. Jest 50/50 in the suite, 140/140 with the guards |
| 2026-11-23 | SA re-review of DV-1 (deltas) | Code approved for QA. All 5 blocking fixes and items 6 to 12 verified. DO-1b passed on the exact checker sha256 (39 rows, all P PASS, G1 none, byte-identical, I8 = inventory). END rule (ENDs may not outnumber CASEs) ruled sufficient. DO-1b gate confirmed, amended: keyed to sha256; proof pair and fragments are gated live by U5r |
| 2026-11-24 | SA rulings on the production reads (OQ-14, OQ-4) | R-6: remove the `ensure_rls` event trigger and `public.rls_auto_enable()` as a separate step U2c (dashboard switch first, otherwise SQL), not in `before-schema.sql`; the C-1 guard asserts the six staging event-trigger names. R-7: P26 gains a line for each `postgres`-owned event trigger, proven by a before/after run around U2c, with a DO-1b re-run on the new sha256. R-8: D8 amended to pin `vector` 0.8.0 and `btree_gist` 1.7, proven at U5r. R-9: `supabase_vault` difference needs no action (I2 only). R-10: no `ALTER ROLE` needed (G-4 closed); OQ-10 yes |
| 2026-11-24 | Dev: R-7 implemented | P26 gains a `pg_event_trigger` branch (owner `postgres`; name, event, sorted tags, enabled via `format()`, function). No new row, count stays 39. New audit rule + 4 mutations. Checker sha256 now `3f7c5b98...74d0`. Jest 55/55. Not yet run on a database: DO-1b re-run owed |
| 2026-11-24 | Dev: SA code review fix for R-7 | Tag sort is now `ORDER BY evt_tag.tag_name COLLATE "C"`; audit regex and mutation updated, and a new mutation drops `COLLATE "C"`. Checker sha256 now `83cb77ba...fa69`. Jest 56/56. DO-1b re-run owed on this sha256 |
| 2026-11-25 | Dev: DV-3 code complete | `supabase/baseline/before-schema.sql` (savepoint precondition, C-1 guard with the R-6 event-trigger set, `vector` 0.8.0 and `btree_gist` 1.7 pinned, catalog-driven default-ACL neutraliser and the A-1 end-state assertion) and `after-schema.sql` (the `auth.users` trigger, 5 buckets, the `bos_cron_run_recording` initialisation row, the A-2 and materialized-view assertions, PostgREST reload), sha256 `d3731e3f...e0d3` and `812f0136...1e67`. Two `.gitattributes` lines. T9, T15 to T17 and 55 mutations; Jest 117/117. New `## Environment changes` section with the U2c record (done 2026-11-24, verified). OQ-15 classification recorded; `plans` left open. Awaiting SA code review; live gate U5r |
| 2026-11-25 | Dev: DV-3 SA review fixes F-1 to F-3 | F-1: 9 new breaks of `before-schema.sql` (6 required, 3 suggested), file unchanged at `d3731e3f...e0d3`. F-2: the matview refusal and header send a future REFRESH to the end of `seed-import.psql` (ruling 7), with a T16 rule and a mutation; `after-schema.sql` sha256 now `f4a1fdc4...61ec8`. F-3: `plans` recorded as absent on staging (2026-11-25); superseded pointers at sections 4.2 and 5. Jest 127/127; DV-1 mutation counts unchanged (28/17/3) |
| 2026-11-25 | SA code review of DV-3 | Approved with conditions. C-1, C-2, C-4, R-6, R-8, A-1, A-2 and the U2c record met. Rulings: A-2 wording acceptable; no ON CONFLICT, 10 s lock_timeout, the census, and T rows in the DV-1 suite approved; revoking every grantee approved (a per-schema row is additive); a future matview REFRESH goes at the end of `seed-import.psql`. OQ-15 `plans` closed as absent on staging. F-1 six missing mutations (test only), F-2 matview message (re-keys `after-schema.sql`), F-3 workplan pointers. Carried forward: `-X` on U4/U5, G-2 records, a read-only guard probe on both projects before U5r |
| 2026-11-25 | QA of DV-3 | PASS on `d3731e3f...e0d3` / `f4a1fdc4...61ec8` (checker unchanged). Jest 127/127, 223/223 with the three guards. Mutations 28/17/3/44/21, and the DV-1 arrays are identical to `origin/main`. 7 of 8 of QA's own breaks red. F-1 to F-3 done. The typecheck ran in full, with 0 diagnostics in the touched file. Bytes, eol and privacy clean. Live guard probe recorded: passes on production and refuses on staging with 9 reasons. One Low edge case: T16 does not pin the bucket MIME lists. Live gate for the full fragments: U5r |
| 2026-11-25 | Task list brought up to date (main session) | SA-1, DV-3 (merged in #676) and its QA, DO-1, DO-1b, DO-2, U1, U2a and U2b marked done with dates. The remaining Block 1 work is DV-2, DV-4, the rest of DV-5/DV-6, and the runbook for U3 to U6 |
| 2026-11-25 | Dev: DV-2, DV-4 and the seed half of DV-5 code complete | `scripts/check-baseline-seed.sql` (25 rows, S00 context gate, S01 to S19, S20, S21, CONTEXT KEY, SEED KEY), `seed-export.psql` (one read-only repeatable-read snapshot, guard, 19 copies with the R-2 columns nulled at the source and the R-3 key emptied, the checker's rows written alongside), `seed-import.psql` (savepoint, guard, 19 HEADER MATCH loads with no trigger disabled, two `setval`, the checker compared with the export's rows, the REFRESH slot before the RELEASE), `prove-seed-checker-can-fail.psql` + step (F6 and four more gates). Coordinator's runbook constraints (a) to (e) met. Five `.gitattributes` lines; T3 and T8 extended, T18 to T21 added, 100 mutations; Jest 238/238, 358/358 with the guards; typecheck clean for the touched file. Superseded pointer at section 6.2. Nothing run against a database: the checker's live gate is a DO-1b-style run on staging; the export, import and proof gates are U4, U5r and U6 |
| 2026-11-25 | SA code review of DV-2, DV-4, DV-5 | Approved with conditions. Runbook constraints (a) to (e) met; protected files unchanged; privacy clean. Decisions 1 to 7 approved (2 with the JSON-null limitation recorded for the README; 6: `client_min_messages = error` allowed in the U6 proof). Decision 8: the tripwire stays, `.gitignore` is added. S-1 missing mutations (test only), S-2 `.gitignore`, S-3 proof header "never in U5r/U5". The export guard probe on both projects is required before QA sign-off; DV-2's live gate met (second run owed) |
| 2026-11-25 | Dev: DV-2/4/5 code review fixes S-1 to S-3 | S-1: 11 new breaks (import guard 5, import comparison 2, export guard 2, seed proof staging guard 1, plus S-3's). S-2: 12 anchored `.gitignore` lines for the seed CSVs, the proof scratch files, dumps and the rendered schema files, in the repo root and `supabase/baseline/`. 0 tracked files newly ignored; the Jest tripwire is kept. S-3: the seed proof header says it is never in the U5r/U5 file list, pinned in T21; proof sha256 now `c166a79a...8051`. Checker, export, import and step sha256 unchanged. Jest 249/249, 369/369 with the guards; typecheck clean for the touched file. Export guard probe still owed before QA |
| 2026-11-25 | QA of DV-2, DV-4, DV-5 (seed half) | PASS on `f634056a...61a1` / `fdb93ecd...da82` / `0129ede5...663d` / `c166a79a...8051` / `7c7bcc14...613d`; protected files unchanged. Jest 249/249, 369/369 with the four guards; mutation counts as stated. 7 of 8 of QA's own breaks red. S-1 to S-3 done; constraints (a) to (e) met. Typecheck ran in full, 0 in the touched file. Bytes, eol, CSS escapes and privacy clean. Live evidence recorded: DV-2 on staging (VERDICT PASS 22/0, byte-identical second run), the export guard passes on staging and refuses on production, F6 inputs present. One Low edge case: T21 does not pin the step expectation lists. Live gates U4, U5r, U6 |
| 2026-11-25 | Environment change records U2a, U2b, U5r, U5 (main session) | Pasted from DO's SA-reviewed runbook section 7 (by role, no values): U2a and U2b done with evidence; U5r and U5 written ahead, evidence filled in when they run. OQ-10 recorded as "no change needed". Closes SA G-2 |
| 2026-11-29 | Dev: C-1 bucket fix and the OQ-15 re-run (G-c) | Staging has 4 buckets since MX-7 (20261135 line 11: the bucket is deleted in the dashboard after that file). `after-schema.sql` inserts and counts 4, sha256 `f4a1fdc4...61ec8` -> `028a243e...27e8`; `before-schema.sql` unchanged at `d3731e3f...e0d3`, its guard still refusing on the retired id (SA question 1). T9 and T16 updated, 4 new mutations (before-schema 45, after-schema 24). Parity suite 253/253, 373/373 with the SECURITY DEFINER, Tailwind escape, migration number and live-price guards. OQ-15 re-run for 20261134 to 20261138 and two new SQL Scripts: no new class (a), (b) or (c) row; `20261139_support_email_config.sql` writes a seed table (SA question 2). Sections 4.2, 5, 13, 14, 15 and 19 updated. Awaiting SA code review; live gate U5r |
| 2026-11-29 | SA code review of the C-1 bucket fix and G-c | Approved with conditions, on `after-schema.sql` `028a243e...727e8` and the unchanged `before-schema.sql` `d3731e3f...e0d3`. SA re-ran 253/253 and 373/373, confirmed mutation counts 45 / 24, and ran six own breaks (all as expected, no false positive). Ruling 1: keep the retired id in the guard (fails closed, keeps QA's production guard probe valid; supersedes MX-7 M-2's "move to four" for the guard only). Ruling 2: `support_email` is applied on staging (218 rows); section 6.1 records it as a dated snapshot without claiming 955, the met DV-2 gate is reworded so later runs are not read against 954, OQ-6 classifies it seed as is, and D9's frozen list must hold both 20261139 files. Ruling 3: the U5 probe still says 5 buckets (K-1), T10 counts (K-1); watch item for DO: issue reporting 2.4's bucket vs `T_dump`. Conditions K-1, K-2 (workplan text), K-3 (private record, before U4) |
| 2026-11-29 | Dev: SA conditions K-1 and K-2 applied | Workplan text only; no code or SQL changed, no sha256 moved (`after-schema.sql` `028a243e...27e8`, `before-schema.sql` `d3731e3f...e0d3`). K-1: the U5 probe (3) reads 4 bucket rows; T10 gains "(45 and 24 since the C-1 fix, 2026-11-29)". K-2: section 6.1 table 6 reads 218 (217 until 2026-11-29), the heading reads 954 at the DV-2 live gate on 2026-11-25 and re-counted at `T_dump`, and a line under the table names the seed checker at `T_dump` and the import's comparison with the export as the authority; the DV-2 live gate is marked done (2026-11-25) and reworded to a same-sitting count. Ruling 1 recorded on the task list (retired id kept in the guard, no file change). DV-6 gains item (e): both 20261139 SQL Scripts files go on the D9 frozen list |
| 2026-11-29 | QA of the C-1 bucket fix, K-1 and K-2 | PASS on `after-schema.sql` `028a243e...727e8`; `before-schema.sql` byte-identical to `origin/main` (`d3731e3f...e0d3`). Jest 253/253, 373/373 with the four guards; mutations 45 / 24. Only the insert row, the count (with its message) and comments changed; ASCII, LF, T15 to T17 hold. 6 of QA's own breaks on the retired-id check red, the comment-only case clean. K-1 and K-2 landed as ruled. Line endings settled: the working tree is CRLF under `core.autocrlf`, the blob is LF, the diff is 87/10 with no churn. Privacy clean. Edge cases (Low): T16's row regex skips an `E'...'` row (pre-existing; P20 catches it at U5r), section 2 still says 5 buckets, T10 parenthesis order. Live gate U5r |
| 2026-12-05 | SA ruling: U5r extension versions (X-1 to X-5) | U5r refused, as designed: on this platform `postgres` cannot give a VERSION clause (supautils), so it installs the default and warns. R-8's pin is withdrawn in part. X-1: no VERSION clause; assert vector exactly 0.8.2 (production's default) and btree_gist exactly 1.7. X-2: no checker change; P16 is a recorded known difference, compared through a derived F16' and K' with two self-checks; P17 and P26 are not excused. X-3: safe; desk check XC-1 of pgvector's SQL from 0.8.0 to 0.8.2 for member-set changes is due before the U5r re-run. X-4: U5r re-runs in full with the seed on the new sha256; U3/U4 are reused; U6 and D9 are unaffected; follow-up FU-V (staging image upgrade plus one `ALTER EXTENSION ... UPDATE TO '0.8.2'` migration on both) is HARDEN, after launch. X-5: Dev and QA task list |
| 2026-12-05 | Dev: SA ruling 2026-12-05, X-5 tasks 1, 2 and 4; XC-1 recorded | `before-schema.sql` section 3 only: no VERSION clause on either `CREATE EXTENSION`; `$extensions$` asserts vector exactly 0.8.2 and btree_gist exactly 1.7 in `public`, count `<> 2`, and the refusal names the versions found. New sha256 `186e87a6...5825` (was `d3731e3f...e0d3`). Test: the CREATE list and the vector regex updated, a new no-VERSION rule naming supautils, 4 mutations reworked and 6 added (before-schema 51); parity suite 259/259, 379/379 with the four guards. The checker, the proof, `after-schema.sql` and the seed files are byte-identical to `origin/main`. Workplan: the X-2 restated rule in U5r/U5 probe (1), section 7.1, F4 and section 9 rule 3; D8 and R6 superseded; section 13, DV-3 and T9 read "default, asserted 0.8.2 / 1.7"; the DV-10 condition per X-4; status line. XC-1 PASS (pgvector SQL identical from v0.8.0 to v0.8.2; upgrade scripts carry no DDL). Awaiting SA code review; U5r re-runs with the seed on the new sha256 |
| 2026-12-05 | SA code review: X-5 tasks 1, 2 and 4 | Approved for QA with text conditions V-1 to V-4 on `before-schema.sql` `28cf7544...055e`, which replaces `186e87a6...5825`; the only difference is the header comment at line 25, which SA accepts. X-1 (a) to (d) met; the `found:` read is sound (read-only, no handler, no transaction control, `none` when empty). Every X-5 mutation is present and red for its own reason. Protected files are byte-identical; no ref or host in the diff. V-1 DO-5 and V-2 L3 still claim plain equality; V-3 the R-8 row needs a superseded marker; V-4 the stale sha256 in the status line, section 13 and DV-3 |
| 2026-12-05 | Dev: V-1 to V-4 applied | Workplan text only; no file other than this one changed, `before-schema.sql` stays `28cf7544...055e`. V-1: the DO-5 task line points at section 7.1's restated rule until FU-V. V-2: L3 reads P01 to P15 and P17 to P26 equal, P16 = F16', PARITY KEY = K'. V-3: the R-8 row in the 2026-11-24 addendum is marked superseded in part (X-1, X-4); its text is unchanged. V-4: the status line, the section 13 row and the DV-3 sub-line name `28cf7544...055e`; Dev's line-25 flag is marked resolved. The DO runbook's U5r/U5 file lists are private and DO's (X-5 task 5) |
| 2026-12-05 | SA ruling + Dev: seed export JSON null | U5r refused at `seed-import.psql:204` on a NOT NULL `system_settings_config.value`: staging holds a JSON `null` there, and the export's NULL-base `jsonb_populate_record(NULL::..., to_jsonb(src) - ...)` turned it into SQL NULL on all five `jsonb_copied` tables. Ruling V-1 to V-5: the source row is the base, `jsonb_populate_record(src, '<override>'::jsonb)`, the override built from the nulled columns (CASE adds `"value": []` for `admin_users`); decision 2 of the 2026-11-25 review superseded; Q1 recorded as a known limit (the checker cannot see SQL NULL vs JSON null; the SEED KEY should not move on re-export). Dev: `seed-export.psql` sha256 `4259c631...2182` (was `fdb93ecd...da82`), header step 4 corrected; test rebuilt from `SEED_TABLES[].nulled`, a new no-NULL-base / no-`to_jsonb` rule, 2 mutations rewritten and 6 added (seed export 34); parity suite 265/265, 385/385 with the four guards. Protected files byte-identical to `origin/main`. Awaiting SA code review; U4 and U5r re-run |
| 2026-12-05 | SA code review: seed export JSON null | Approved for QA on `seed-export.psql` `4259c631...2182`. V-1 to V-5 met; admin_users CASE correct; psql `\copy` tokenising sound (U4 is the first live proof); every mutation red on its own complaint; no ref or seed value in the diff. Rulings: keep (f); leave the numbering, cite as "seed-null V-n"; C-1 amend the DV-6 owed item to the Q1 known limit, do not delete it |
| 2026-12-06 | Sitting record: U5 applied, U6 passed; SA rulings X-6, X-7, U5r order, U6 D17 | #738 merged; U4 re-exported (SEED KEY unchanged). U5r run 3 failed X-2 on P03 only; lines mode traced it to a deparse difference in 22 CHECK constraints (X-6, K''); I7 accepted (X-7); the seed checker now runs before the session context. U5r of record passed, U5 committed, U6 both proofs passed (D17 NOT RUN accepted; P17 covered by D16). Section 7.1, Steps U5r and U5, section 7.4 and DO-5b updated; follow-ups FU-L, FU-C and FU-V recorded (section 19); sitting record in section 20 |
| 2026-12-13 | Dev: DV-6, the D9 forward-rule guard and DV-10 | Branch `docs/prod-2-close`, uncommitted. Docs and one Jest text test; no runtime code, no SQL. `supabase/migrations/README.md` and `supabase/SQL Scripts/README.md` gain the baseline marker and the forward rule (with the vector clause until FU-V and the P03''/K'' clause until FU-C). New `supabase/baseline/PROVISIONING_CHECKLIST.md` (B1g) and `supabase/baseline/README.md` (the manifest, from tracked text; private-record values marked ⬜). New `supabase/__tests__/forwardRule.guard.test.ts`: 79 rule-breaking SQL Scripts frozen by equality (both 20261139 support-email files included), rollbacks paired with their migration by the whole stem, README H check; not yet run. Section 14 and the status line updated; DO-6, DO-7 and the U5 probes are not marked |
| 2026-12-13 | Close-out: private-record values, DO-6, DO-7, U5 probes | The main session filled the manifest's private-record values and ran the D9 guard with five related suites (green after one fixture fix for the filled H). DO-6 passed; U5 probes (3), (4) and (6) passed, (6) by the user in the dashboard; DO-7 placed in Step U5. Section 14, section 20 and the status line updated |
| 2026-12-13 | SA code review: PROD-2 close-out | Approved for QA, conditions R-1 (remove the dead `H_PENDING` branch and add a fixture) and R-2 (make section 14 agree with section 20; DO-8 lands here or the status says complete except DO-8). Rulings: the four data repairs stay frozen, and their home is follow-up FU-D; pairing by stem accepted; the X-6 and X-7 clauses accepted; the keys and hashes may be published; DO-7 accepted; D7 ends on merge. SA text fixes: forward rule 3 and 5, the SQL Scripts README, checklist item 8, the U5 Date row, the DO-6 wording |
| 2026-12-13 | QA: PROD-2 close-out | PASS. 6 suites, 444 tests green (guard 13 of 13); the gate collects the guard; a new hand-run script and a one-sided H fail, a paired rollback passes, tree restored; links, the 10 manifest sha256 values, H and the post-dump table verified against `origin/main`; public-repo scan clean. QA-1 set to ✅ |
