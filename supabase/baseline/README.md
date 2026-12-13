# Schema Baseline: Provenance Manifest

> **Last Updated**: 2026-12-13

## Overview

The production Supabase project was built from **one schema baseline**: a schema-only dump of the staging project's `public` and `operator_private` schemas, taken at `T_dump`, plus the reference data the app needs to boot. It was applied once, in one transaction, to the new and empty production project, and a read-only catalog fingerprint then proved the two equal, apart from the recorded known differences below. The 300-plus migrations in `supabase/migrations/` and the hand-run scripts in `supabase/SQL Scripts/` were **not** replayed. They stay in place as history, and the [forward rule](/supabase/migrations/README.md#forward-rule) governs every schema change since `T_dump`.

This file is the tracked provenance record: what was dumped, from where, with which files, and how it was proven. The dump and the seed files are **not** in git: a full dump spells out every grant, and the repository is public. They live in a private folder, and only their hashes belong here. F16', K' and K'' stay in the private record. The plan, the rulings and the sitting record are in [prod-2-schema-baseline-workplan.md](/docs/workplans/prod-2-schema-baseline-workplan.md) (sections 3, 4, 19 and 20).

---

## Table of Contents

1. [The manifest](#1-the-manifest)
2. [Repo files used by the apply and the proof](#2-repo-files-used-by-the-apply-and-the-proof)
3. [Private artefacts](#3-private-artefacts)
4. [Known differences, and their follow-ups](#4-known-differences-and-their-follow-ups)
5. [Post-dump migrations](#5-post-dump-migrations)
6. [Exceptions and known limits](#6-exceptions-and-known-limits)
7. [Change History](#change-history)

---

## 1. The manifest

High-water mark **H**: `20261141`

H is the highest migration number whose checker passed on staging at `T_dump`. A file at or below H is history, not a statement that it is applied.

| Field | Value |
|---|---|
| Stamp (`<STAMP>`, the private folder's name) | `20261205T1242Z` |
| `T_dump` | 2026-12-05, about 13:06 UTC (when `schema.dump` was written). Staging's parity check was run twice before it (F2, the second at 12:55 UTC) and once after (14:09 UTC); all three were identical, so the schema did not move during the dump |
| Forward rule in force since | `T_dump` (above) |
| Source (by role) | The **staging** project (the existing project). Schemas `public` and `operator_private`, schema only (`pg_dump --schema-only`), custom format, read-only. Server PostgreSQL 17.4; client tools 17.12 |
| Target (by role) | The **production** project, new and empty, created in us-east-1 next to the Vercel function region (D1). PostgreSQL 17.12 |
| Apply | U5, 2026-12-05, `T_apply` about 22:08 UTC: `before-schema.sql`, the rendered `schema.sql`, `after-schema.sql`, `seed-import.psql`, in one `psql --single-transaction` run. Exit 0, 0 ERROR, 0 WARNING, committed. Rehearsed first by the U5r of record (the fourth run, rolled back) on the same files |
| Proof | U6, 2026-12-05/06: the parity proof `PASS, NOT RUN steps go to SA` (only D17 NOT RUN, no candidate; accepted by SA), the seed proof `PROOF PASS` |
| TOC entries filtered out of the render | Two kinds, commented out of the `pg_restore --use-list` list (workplan section 4.2): `DEFAULT ACL` entries owned by a role other than `postgres` (Supabase-managed on both sides; they fail as `postgres`), and a `SCHEMA - public` creation entry if present (the schema already exists). At this dump: **4 entries**: the `SCHEMA - public` creation entry, and the three `DEFAULT ACL` entries for sequences, functions and tables owned by `supabase_admin` |
| Global default ACLs for `postgres` | None on staging, so none carried (SA A-2). `after-schema.sql` asserts there are none on production after the dump |
| Staging objects with no tracked SQL | 70 at the 2026-11-23 read (SA R-1). The dump carries them; this is a count, not a list |
| Known unapplied files at or below H | `supabase/held/20260916b_purge_business_data.sql` (held, not applied on staging, so not in the dump; on release it goes to both environments under the forward rule). No other file at or below H is recorded as unapplied |
| Checker | `scripts/check-schema-parity.sql`, sha256 `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69` (G-6). Any later change to the checker makes earlier keys incomparable: re-run both sides |
| Staging PARITY KEY at `T_dump` | `md5 67a2404dc970a7368f526b38f488ff47` (checker `83cb77ba...affa69`). Production's is K'', by the restated rule in section 4 |
| Seed checker | `scripts/check-baseline-seed.sql`, sha256 `f634056a2286dd2420916ad7c6b589df5840fa447ca99e4f26478823326161a1` |
| SEED KEY at export | `md5 0d4111ccfcd3bf5f44d041bae45e47c4`, equal on the import side at U5. The U4 re-export on `seed-export.psql` `4259c631...2182` gave the same SEED KEY and CONTEXT KEY as the first export |
| Seed rows at `T_dump` (S01 to S19, 19 tables) | **955**: `ai_model_pricing` 55, `ais_system_config` 59, `ais_scoring_weights` 24, `ais_normalization_ranges` 23, `pricing_config` 23, `system_settings_config` 218, `memory_config` 5, `model_routing_config` 3, `boost_packs` 3, `storage_plans` 5, `reward_config` 3, `reward_settings` 1, `exchange_rates` 43, `capabilities` 11, `capability_building_blocks` 34, `help_articles` 342, `helpbot_page_contexts` 12, `plugin_semantic_ops` 85, `website_archetypes` 6. (954 at the DV-2 gate on 2026-11-25, before `system_settings_config` gained its `support_email` row) |
| Extension condition | At `T_dump` staging had **vector 0.8.0**; production installs the platform default, asserted at **vector 0.8.2** by `before-schema.sql`. `btree_gist` is 1.7 on both. F16' and K' are recorded privately, next to staging's keys at `T_dump` (SA X-4) |

---

## 2. Repo files used by the apply and the proof

Each sha256 is of the file on `origin/main` (LF line endings, `eol=lf` in `.gitattributes`). Each equals the value signed off in the workplan, and the sitting record shows the repo files equal to `origin/main` before U5.

| File | Role | sha256 |
|---|---|---|
| `supabase/baseline/before-schema.sql` | U5 file 1: savepoint, empty-target guard, extensions at the platform default (asserted 0.8.2 / 1.7), default-privilege neutraliser and end-state check | `28cf7544ca5f35d8e33535ccb4fec91955748452f63c9c1149e190c99df5055e` |
| `supabase/baseline/after-schema.sql` | U5 file 3: the `auth.users` trigger, 4 bucket rows, the `bos_cron_run_recording` initialisation row, global default-ACL and materialized-view checks, PostgREST reload | `028a243e248b696283c93ebe39eb79104d58751dbf63e1ab47388b55b81727e8` |
| `supabase/baseline/seed-export.psql` | U4, staging only, one read-only snapshot. Never in a U5r or U5 file list | `4259c631757bdb62d733dcfcc4d24f2b3dcae59e8696eec77ef037a35fec2182` |
| `supabase/baseline/seed-import.psql` | U5 file 4: the 19 seed tables, then the seed checker compared with the export | `0129ede5582c0f4525dfd2678f1221c149e8d21a0474205d1ed088304150663d` |
| `supabase/baseline/prove-checker-can-fail.psql` | U6: one rolled-back deliberate difference per parity section | `e42f6107de2b2c7995840b0a470d9b9e601e69a15c17a4a661d0dddeb6f760d7` |
| `supabase/baseline/prove-checker-step.psql` | U6: the step the parity proof repeats | `b3f6d79c5f988b7bebc6e2de8d4ed85992dc30e512c73b76b5ed753aa56a0376` |
| `supabase/baseline/prove-seed-checker-can-fail.psql` | U6: the seed proof (F6) | `c166a79a770c6c5d8e3e28fa0f04e9eb961b6e05794d918081a18c93fe288051` |
| `supabase/baseline/prove-seed-checker-step.psql` | U6: the step the seed proof repeats | `7c7bcc146648d1abfa9d46341265aec2c1423f930ff04562930770cf276a613d` |
| `scripts/check-schema-parity.sql` | The parity checker (39 rows) | `83cb77bab2081243d9e913b2fcad04e67ea440ec5e412ffdb8a99cba00affa69` |
| `scripts/check-baseline-seed.sql` | The seed checker (25 rows) | `f634056a2286dd2420916ad7c6b589df5840fa447ca99e4f26478823326161a1` |

`scripts/__tests__/schemaParityBaseline.test.ts` audits these files as text. `supabase/__tests__/forwardRule.guard.test.ts` checks that this file and `supabase/migrations/README.md` name the same H.

---

## 3. Private artefacts

They live in a private folder named by `<STAMP>`, outside the repository and outside any synced folder, with no credentials in it. It is kept for 30 days after production has its own backups, then archived privately. Only hashes, counts and states leave it. Anchored `.gitignore` lines and the parity test's T3 keep these names out of the repository root and `supabase/baseline/`.

| Artefact | Written by | sha256 |
|---|---|---|
| `schema.dump` (custom-format archive) | U3a, `pg_dump` on staging | `1519f635230e3399c2999041eb4af3c8df9ff8ea7433c7fe5f7a1c2117e9a2cd` |
| `schema.filtered.list` (the TOC list with the filtered entries commented out) | U3c | `45668722e54b62c4c00507b886d59c1baa40fd631e49db2e40c8e50d2b371c30` |
| `schema.sql` (the rendered schema, applied at U5) | U3d, `pg_restore` offline | `c227250d933fb4eab7bbc2ea583927e4a44fefa4a6d014e0cea67c846382b3bf` |
| 19 `seed-<table>.csv` files, one per seed table | U4 re-export (the set applied at U5) | Listed in the table below |
| `seed-check-export.csv` (the seed checker's 25 rows at export) | U4 re-export | `781b1d9c0880e2b6254ef105877cd5473ad62101d129bbaf9880b55f3f08e4df` |

The 19 seed files of the U4 re-export (the first export differed only in `seed-system_settings_config.csv`; SEED KEY unchanged):

| File | sha256 |
|---|---|
| `seed-ai_model_pricing.csv` | `07b41c74cda1dda7624b8603f2bf40a3288daec168a768b3a0395af55b2cdf5f` |
| `seed-ais_normalization_ranges.csv` | `e86a2c18e6cf280a33ccc7c0f4c9ad6fd8b8718fa94167d956b321257742dc31` |
| `seed-ais_scoring_weights.csv` | `6821b2a2bf847b2d8d9e34c288012c32e3dbc1e112c8cb1cdaa06c465b4ba206` |
| `seed-ais_system_config.csv` | `1df3a807641569644df21e9a08416005700de9d15992ad1ffc7cd4b5c3550aeb` |
| `seed-boost_packs.csv` | `6b80dbc8cab6ca96cf0e480f94232c57cb3d98a21a25c6e43cf32b21d96d1067` |
| `seed-capabilities.csv` | `2720195e400a01e6b18a442ca2030ab404ccd0f8a582f4a2119bbd8bd8ebb221` |
| `seed-capability_building_blocks.csv` | `b4bd3e025da60eedc5efa63736b6d1dba18703db075407bc511229ba18bca6c1` |
| `seed-exchange_rates.csv` | `67ed012df1357335f7c3d8619939dcc879e4eb4466af54fd4328b7c967a79bed` |
| `seed-help_articles.csv` | `0ae123a5697eb0bb7db509114e094d7511f8d779dfd088b999d7e4d81e42217b` |
| `seed-helpbot_page_contexts.csv` | `c09463c7d719e75b2dd38b93172217503e619f390dc9165169e912088bcad63e` |
| `seed-memory_config.csv` | `bc0d26a1c08f251268d4addde7b906fed62178e7f966cd4bd80b5622df9c472d` |
| `seed-model_routing_config.csv` | `8e3e0efc9350abe133db80a39ba37916c47cb6312891f2042790ed45105c380d` |
| `seed-plugin_semantic_ops.csv` | `b8011d570e972db07c410c7ce28356c8d315854b7d32d58e196863beab905610` |
| `seed-pricing_config.csv` | `cc887c4faa0652ae42669cc971025581a1ccb663a5733fb8be8ac930a881db34` |
| `seed-reward_config.csv` | `ca7ef9d87315c795d6bff86d52cf0381b1ede3d29fbce5810e7bb57555d4af45` |
| `seed-reward_settings.csv` | `2bfe70e7ca7143cb5412388f29578563f8977307652d93762028410d0f1a1086` |
| `seed-storage_plans.csv` | `beda3f3e66ee166a7c7fa17c044dfd755c93beade46b29ccc0ef70229e8895e0` |
| `seed-system_settings_config.csv` | `448ff7d68089fc3748ae747c4863da714dd976e905aa8d24d8dde93ec6a96936` |
| `seed-website_archetypes.csv` | `09cd96f93bea6b53375c7486b844e4eb43d75013df0ca76040263ef2c61ecec7` |

Also written to the private folder, never to the repository: `schema.list`, `seed-export.log`, `apply.log`, `seed-check-import.csv`, `proof.log`, `parity-proof-run.csv` and `seed-proof-run.csv`. The commands are in workplan section 12 and the private runbook. Every `psql` call uses `-X` and `-v ON_ERROR_STOP=1`.

---

## 4. Known differences, and their follow-ups

Until each follow-up lands, production is compared with staging by the restated rule, not by plain PARITY KEY equality. The rule is in the [forward rule](/supabase/migrations/README.md#forward-rule), item 3.

| Ruling | Difference | Accepted as | Retired by |
|---|---|---|---|
| X-2, X-4 | P16: staging's vector 0.8.0 against production's 0.8.2 (one field on one line). XC-1 found the member objects of the two versions identical, so P17 and P26 are not excused | P16 = F16', PARITY KEY = K' | **FU-V**: upgrade staging's image, then one `ALTER EXTENSION vector UPDATE TO '0.8.2'` migration on both; re-run F4 with P17 deciding. After launch |
| X-6 | P03: 22 CHECK constraints deparse differently after the restore (16 varchar IN-lists, 6 nested AND chains), with the same meaning | P03 = P03'', PARITY KEY = K'' (K'' already carries F16') | **FU-C**: one migration on both projects re-adds the 22 checks in production's form (`NOT VALID`, then `VALIDATE`). After launch, low priority |
| X-7 | I7: staging's one line is the platform's migration ledger table; production has none | Production's I7 empty, staging's exactly that line | **FU-L** (below) |
| R-9 | I2: `supabase_vault` 0.3.1 on staging, 0.3.2 on production. Outside our schemas, info only | No action | None needed |
| (expected) | I1: PostgreSQL 17.4 on staging, 17.12 on production. Info only | No action | None needed |

**FU-L: production has no migration ledger.** The `supabase_migrations` schema does not exist on production, so a CLI migration tool would treat every file in `supabase/migrations/` as unapplied. Production's migration history must be baselined before any migration tool is run against it. Until then, `db push` and `migration up` stay forbidden (they are forbidden anyway).

**U6 D17 NOT RUN, accepted.** Every extension member function on production is owned by the platform admin role, so the proof found no candidate. The accepted residual risk is that no step proves P17 catches a changed ACL on an existing member; only the platform can make that change. F4 is re-run with P17 deciding at FU-V.

---

## 5. Post-dump migrations

Every migration numbered above H is a post-dump migration. It goes to both environments under the forward rule, and it must never be applied twice: one already in the dump would be refused by its own pre-check. H is `20261141`, so the post-dump migrations are 20261142 and up. The table is derived from git. Whether each one is applied to both environments is tracked by the release records, not here. The three rows at or below H are listed for context: they were applied to staging before the dump, so production received them through the baseline.

| Number | File (`supabase/migrations/`) | Landed on `origin/main` |
|---|---|---|
| 20261139 (≤ H, in the dump) | `20261139_issue_report_outbox.sql` | 2026-11-29 |
| 20261140 (≤ H, in the dump) | `20261140_operator_test_account_cleanup_issue_report_outbox.sql` | 2026-11-29 |
| 20261141 (≤ H, in the dump) | `20261141_issue_report_acknowledgement.sql` | 2026-12-04 |
| 20261142 | `20261142_help_priorities_stated_by_the_owner.sql` | 2026-12-06 |
| 20261143 | `20261143_quote_last_call.sql` | 2026-12-06 |
| 20261144 | `20261144_chaser_switches_abandoned_and_intake.sql` | 2026-12-07 |
| 20261145 | `20261145_client_send_decisions.sql` | 2026-12-08 |
| 20261146 | `20261146_operator_test_account_cleanup_client_send_decisions.sql` | 2026-12-08 |
| 20261147 | `20261147_owner_reactions_widen_history.sql` | 2026-12-08 |
| 20261148 | `20261148_operator_test_account_cleanup_owner_reactions.sql` | 2026-12-08 |
| 20261149 | `20261149_expire_held_sends.sql` | 2026-12-08 |
| 20261150 | `20261150_claim_declined_holds.sql` | 2026-12-08 |
| 20261151 | `20261151_retired_claude_model_rows.sql` | 2026-12-08 |
| 20261152 | `20261152_advisor_quiet_state.sql` | 2026-12-09 |
| 20261153 | `20261153_operator_test_account_cleanup_advisor_quiet_state.sql` | 2026-12-09 |
| 20261154 | `20261154_client_send_decisions_admin_read_indexes.sql` | 2026-12-09 |
| 20261157 | `20261157_invoice_reminder_schedule_defaults.sql` | 2026-12-10 |
| 20261158 | `20261158_crm_activity_client_message.sql` | 2026-12-13 |
| 20261159 | `20261159_issue_report_submit_context.sql` | 2026-12-13 |
| 20261160 | `20261160_issue_report_screenshots.sql` | 2026-12-13 |
| 20261161 | `20261161_operator_test_account_cleanup_issue_report_screenshots.sql` | 2026-12-13 |
| 20261162 | `20261162_issue_report_manual_handling.sql` | 2026-12-13 |
| 20261163 | `20261163_audit_trail_owner_policy_hides_issue_report_admin.sql` | 2026-12-13 |

No migration numbered 20261155 or 20261156 exists on `origin/main`.

---

## 6. Exceptions and known limits

- **The one-time `psql` exception (D7) ends when the PR that adds this manifest merges.** It covered exactly: U3a and U4, read-only, against staging; U5r and U5 against production; U6 against production before it took traffic; and lines-mode diagnostics run by the user. It is not a precedent: the forward rule's transport is the `supabase-ops` section 4 flow.
- **The live-price guard's "one writer" rule is excepted once (SA D-6).** `seed-import.psql` wrote `ai_model_pricing` as part of the one-time bootstrap load. The live-price guard does not scan it. That exception is stated here so it is visible, not silently bypassed.
- **The seed checker cannot tell SQL NULL from a JSON `null` in a jsonb column (Q1, a known limit).** `to_jsonb` writes both as `null`. The export keeps a JSON `null` as it is (the source row is the base of `jsonb_populate_record`), and a NOT NULL constraint is what caught the earlier defect.
- **Columns nulled or emptied at export, by design.** The four `updated_by` columns and the two `ai_model_pricing` proposal columns are nulled at the source (SA R-2), so no staging user id reaches production. The `system_settings_config` key `admin_users` is exported as an empty array (SA R-3): it is a legacy key with no reader, and it is not re-populated on production. Admin authority is the `admin_users` table.
- **What the dump does not carry** is listed, with a read-only check for each item, in [PROVISIONING_CHECKLIST.md](/supabase/baseline/PROVISIONING_CHECKLIST.md).

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Manifest created (PROD-2, DV-10) | Stamp, source and target by role, apply and proof record, TOC filter rule, checker and repo-file sha256 values (from `origin/main`, matching the workplan), the extension condition, the X-2, X-6 and X-7 known differences with FU-V, FU-C and FU-L, post-dump migrations derived from git, exceptions and limits. Private-record values (stamp, `T_dump`, H, artefact hashes, PARITY and SEED KEYs, row counts, TOC entries) filled in by the main session from the private folder |
