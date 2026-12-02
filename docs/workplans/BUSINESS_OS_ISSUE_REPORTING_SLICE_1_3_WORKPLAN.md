# Workplan: Business OS Issue Reporting — Slice 1.3 Support Email Through the Durable Outbox

> **Last Updated**: 2026-12-02

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md), slice **1.3**, with CR-2, CR-5, CR-6, CR-7, CR-8, CR-9, CR-15, CR-17, CR-18, CR-19, SR-4, SR-5, SR-9, SR-10, SR-11, OQ-S1, OQ-S5, OQ-S10
**Previous slices:** [1.1 workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md) (1.1a #700, 1.1b #702), [1.2 workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md) (1.2a #713; 1.2b #715, in the merge queue)
**Date:** 2026-11-29
**Status:** 1.3c code complete, awaiting SA code review (tasks 12 to 16 and 16a to 16c; tasks 17 to 19 follow the deploy). 1.3b merged (PR #721). 1.3a merged (PR #718, merge commit `0798243e`) and migrations 20261139 / 20261140 applied to the development database. SA workplan review: Approved with changes, RC-1 to RC-13 applied (see the table under SA Review Notes). Barak decided the split (three PRs) and Q1, Q8 and Q10 on 2026-11-29 (see [Barak's Decisions](#baraks-decisions-2026-11-29)). 1.3c not started.
**Planned against:** `feature/bos-issue-reporting-1-2b` (PR #715), which holds the full 1.2b code. SA re-checked every file against `origin/main` `9ba7a890` (#715 merged), so the planned-against tree equals `main`.
**Branch:** 1.3a: `feature/bos-issue-reporting-1-3a`, cut by RM from `origin/main` `9ba7a890`. 1.3b: `feature/bos-issue-reporting-1-3b`, cut from `origin/main` `0798243e` (1.3a merged). 1.3c: `feature/bos-issue-reporting-1-3c`, cut from `origin/main` `06478e23` (1.3b merged).

## Overview

Slice 1.3 makes every stored report reach the support mailbox, exactly once in the normal case and never lost. It adds the outbox table `issue_report_outbox`, whose first `kind` is the support email. The submit route stops writing the report alone and calls one locked-down `SECURITY INVOKER` function that stores the report and its support-email row in a single transaction (store first, CR-6). A new feature cron, `/api/cron/issue-reports`, runs every 5 minutes. It drains the outbox on the §8.1 claim pattern (claim with `FOR UPDATE SKIP LOCKED`, a reaper with a proven-dead lease, a dead letter at the maximum attempts, an idempotency key per row). It sends through `emailTransport` as a `transactional` platform email, to the support address configured for that environment and to nowhere else. The queue is registered on the admin Jobs & queues page with Drain now, which is both how a failed send is visible to admins and how Staging is verified, because crons do not run there (CR-18).

The slice also carries three items over from 1.2: the `rate_limit_counters` table comment (task 8a), the `page` characters QA found in 1.2b (EC-1), and the route tests R-3 and R-24, which move with the new write.

The flag stays off in Production until 1.5. 1.3c turns it on in **Staging only**, as its own DevOps step (Barak, Q8), so 1.3 can be signed off end to end. Nothing in this slice reaches a customer.

It ships as three PRs (Barak, 2026-11-29): **1.3a** storage, **1.3b** the store-first write plus the email content and config, **1.3c** the drain, the cron, Jobs & queues, the DevOps steps and the Staging sign-off (§3).

---

## Table of Contents

0. [Barak's Decisions (2026-11-29)](#baraks-decisions-2026-11-29)
1. [Approved Scope](#1-approved-scope)
2. [Analysis Summary](#2-analysis-summary)
3. [Proposed Split into Sub-slices](#3-proposed-split-into-sub-slices)
4. [Table Design: issue_report_outbox](#4-table-design-issue_report_outbox)
5. [The Three SQL Functions](#5-the-three-sql-functions)
6. [Migration A: SQL Outline, Pre-check, Checker, Rollback](#6-migration-a-sql-outline-pre-check-checker-rollback)
7. [Migration B: the Regenerated Cleanup Function](#7-migration-b-the-regenerated-cleanup-function)
8. [Deletion and Export Registration](#8-deletion-and-export-registration)
9. [Repositories](#9-repositories)
10. [Store-first: the Route Change](#10-store-first-the-route-change)
11. [The Drain Runner](#11-the-drain-runner)
12. [Cron Route and Schedule](#12-cron-route-and-schedule)
13. [Jobs and Queues Registration](#13-jobs-and-queues-registration)
14. [The Support Email](#14-the-support-email)
15. [Environment and the DevOps Steps](#15-environment-and-the-devops-steps)
16. [Logging](#16-logging)
17. [Audit Events](#17-audit-events)
18. [Test List](#18-test-list)
19. [Staging Verification (CR-18)](#19-staging-verification-cr-18)
20. [Files to Create / Modify](#20-files-to-create--modify)
21. [Risks](#21-risks)
22. [Out of Scope](#22-out-of-scope)
23. [Open Questions for SA](#23-open-questions-for-sa)
24. [Database Queries for the Main Session](#24-database-queries-for-the-main-session)
25. [Task List](#25-task-list)
26. [Environment Changes](#environment-changes)
27. [SA Review Notes](#sa-review-notes)
28. [QA Testing Report](#qa-testing-report)
29. [Commit Info](#commit-info)
30. [Change History](#change-history)

---

## Barak's Decisions (2026-11-29)

Barak ruled on the SA workplan review the same day. His words are quoted; what each means for this plan follows.

| # | Barak said | What it means here |
|---|---|---|
| Split | "3 PRs" | Per SA: **1.3a** storage (both migrations, the pre-check, both checkers, both rollbacks, the deletion, export and cleanup registrations, applied before merge). **1.3b** the old b + c: the store-first write in the route, plus the email content and config. **1.3c** the old d + e: the drain, the cron, Jobs & queues, the DevOps environment steps and the Staging sign-off. §3, §20 and §25 use these three numbers |
| Q1 | "Switch to INVOKER" | All three functions are `SECURITY INVOKER`, on the 20261095 precedent, with a fixed `search_path` and EXECUTE revoked from PUBLIC, anon and authenticated and granted to `service_role` only. The post-condition, checker rows 14 to 16 and the text test assert INVOKER. The requirement's CR-5, SR-4 and 1.3 row now say so (requirement Change History, "SA 1.3 Q1") |
| Q10 | "let's try to keep it simple, as fewer limits as possible, this is still an MVP, we can improve as we see this function being used." | **No per-account email cap.** The 5 per hour + 20 per day submit limit is the only limit for the MVP; a cap may be revisited once usage is seen. This supersedes the 1.2 SA note (Q3 (a) and the fail-open row) that named "the outbound caps (1.3 on)" as the backstop of a fail-open limiter. "Fewer limits" applies to Q10 only: the allow-list check, the retry and lease rules and the escaping all stay |
| Q8 | "Yes, Staging only" | 1.3c turns the flag on in **Staging only**, as its own user-executed DevOps step with a probe that can fail and an undo (§15.3). Production stays off. The requirement's 1.5 row no longer owns the Staging flag; Production and the pilot allow-list stay with 1.5 |

---

## 1. Approved Scope

The requirement's 1.3 row, verbatim as approved. Barak's Q1 decision (2026-11-29) changed its wording: "claim RPC `SECURITY DEFINER`" now reads `SECURITY INVOKER` (the 20261095 precedent), with EXECUTE for `service_role` only.

> Migration adds `issue_report_outbox` (OQ-S5) with grants per CR-5; claim RPC `SECURITY DEFINER`, fixed `search_path`, `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` (SR-4) · Store-first: the submit route's write becomes one transaction that stores the report and its support-email outbox row together, through a claim-style locked-down RPC (SR-4) (CR-6) · Feature cron `/api/cron/issue-reports` (every 5 minutes) drains it per §8.1; checks `CRON_SECRET` fail-closed; registered in `lib/cron/bosCronJobs.ts` and wrapped in `withCronRunRecord` (CR-18) · Queue registered on admin Jobs & queues with Drain now — this is how a failed send is "visible to admins", with no new screen · Delivery guarantee per CR-6 / SR-5: two concurrent drains send once (tested); idempotency key `issue-report:{outboxId}`; a reaped row is retried only with its key; after max attempts it is dead-lettered and shown on Jobs & queues · Sent via `emailTransport` (`transactional`), platform branding, no `ownerUserId`, to the configured support address only; no code default — unset means the row stays queued and is reported (CR-2, SR-11) · Contains: reference, account ID, account email (support mailbox only — CR-9 allows it there), page, area, environment, time, message — all owner text HTML-escaped (CR-17, SR-10) · Subject carries only reference and category hint (CR-7, SR-9) · `replyTo` = the reporter's login email; a phone-only account is flagged in the email (OQ-S10) · Recipient config added via DevOps / `env-change-protocol` (CR-15)

### 1.1 Carry-overs, all mandatory

| # | From | Item | Where in this plan |
|---|---|---|---|
| CO-1 | 1.2 task 8a | Correct `COMMENT ON TABLE public.rate_limit_counters` (migration 20261047): keys now also carry a per-account pseudonym, so "holds no personal data" is no longer true. Public text says "pseudonym" and nothing more | §6.2 |
| CO-2 | 1.2b QA EC-1 | `page` may hold C1 controls (0x80 to 0x9F), U+2028 / U+2029 and bidi controls. Encode them safely in the email, and test it | §14.4 |
| CO-3 | 1.2b QA carried forward | The store-first write replaces `IssueReportRepository.create` in the route, so R-3 and R-24 move with it. Every other 1.2b guarantee still holds: session-only userId, nothing stored over the limit, no details outside development, no message text in logs, the 23505 reference retry (now around the RPC, SA Q5) | §10 |
| CO-4 | brief | Owner text goes only to the support mailbox, escaped. Logs never carry the message, the page or an email address. The support address is never logged in full | §14, §16 |
| CO-5 | 1.1b SA comment 3 | The drain passes the claimed row's `user_id` to `findByIdForUser` (tenant-isolation-guard Step 6) | §11.3 |
| CO-6 | brief, OQ-S10 | Say how "phone-only" is detected from the auth record, with column names checked per `business-os-schema-check` | §14.6, §24 |

---

## 2. Analysis Summary

| Area | What this slice touches | Why |
|---|---|---|
| Database | New table `issue_report_outbox`; three functions (store-first submit, claim, reaper); the `rate_limit_counters` comment; a regenerated cleanup function | OQ-S5, SR-4, CR-6, CO-1, CR-19 |
| Repository | `IssueReportRepository` gains the store-first method (1.3b); new `IssueReportOutboxRepository` (1.3c). None in 1.3a: no 1.3a test needs one, the migration tests read SQL text | CLAUDE.md rule 1 |
| API route | `app/api/business-os/issue-reports/route.ts`: the write call only | CR-6, CO-3 |
| Drain | New service `lib/business-os/issue-reports/issueReportOutboxDrain.ts` | §8.1 |
| Cron | New `app/api/cron/issue-reports/route.ts`, `vercel.json`, `lib/cron/bosCronJobs.ts` | CR-18 |
| Admin | Jobs & queues registration (about 12 files with exhaustive per-queue records) and Drain now | Row item 4 |
| Email | New platform template `lib/email/templates/issue-report-support.ts`; the platform branding importer guard | CR-17, OQ-S10 |
| Environment | One new server-only variable for the support address, catalogued; set by DevOps | CR-2, CR-15, SR-11 |
| Audit | Two new events | CR-8 |
| Deletion and export | Purge descriptor, export classification (exclude: operator data), ownership registry, cleanup plan | CR-19 |

### 2.1 Facts checked in the code

| Claim | Evidence |
|---|---|
| Crons are declared in **`vercel.json`** (24 entries; there is no `vercel.ts`). `lib/cron/bosCronJobs.ts` is the registry that describes them, and `lib/cron/__tests__/bosCronJobs.test.ts` pins the two together and to each route's `maxDuration` | `vercel.json`, `bosCronJobs.ts` header |
| The closest template is the **lead replies** queue: every 5 minutes, `maxDuration` 60, lease 90 s, statuses `pending / processing / sent / skipped / failed`, dead letter = `failed` plus the fixed marker `dead-letter: max attempts`, a `kind` column, `skip_reason` for an admin cancel | `app/api/cron/lead-response/route.ts`, `lib/services/LeadResponseDispatchService.ts`, `ADMIN_QUEUE_SPECS.lead_responses` |
| Jobs & queues assumes a 90 s lease: `STUCK_AFTER_SECONDS = 90 + 10 * 60` | `lib/repositories/AdminJobsQueuesRepository.ts` |
| The cron auth check is `isAuthorizedCronRequest` (fail closed; the G-6 guard fails a cron route that does not call it) | `lib/cron/cronAuth.ts` |
| `emailTransport.sendEmail` takes `kind: 'transactional'`, `replyTo`, `idempotencyKey` (Resend only, never falls back once keyed, refused in production without Resend), `timeoutMs` (abort means "outcome unknown, re-send with the same key"), `redactRecipientInLogs` (masks `to` and email-shaped error text). It logs `to` and the first 50 characters of the subject. It does not log `replyTo` | `lib/notifications/emailTransport.ts` |
| Resend answers a repeated key with the first result for its window; callers must not rely on more than one hour (MX-3a SA Q-6) | transport header |
| `platformEmailBranding(locale)` exists; a guard test pins which templates import it | `lib/email/platformBranding.ts`, `lib/email/__tests__/platformBranding.test.ts` |
| `escapeHtml` escapes `& < > " '` only; it leaves C1, U+2028 / U+2029 and bidi controls untouched | `lib/email/escapeHtml.ts` |
| The live login email is read through `AuthAccountRepository.findUserIdentity(id)`, which returns `email: null` when the auth record has none. Its callers are pinned by `authAccountRepository.callers.guard.test.ts` | `lib/repositories/AuthAccountRepository.ts` |
| The store-first precedent is `business_os_export_request_start` (20261095): one function, two inserts, `service_role`-only EXECUTE. It is `SECURITY INVOKER`, a ruled deviation from the skill (SA MX1A-6). This slice follows it (Barak, Q1) | `supabase/migrations/20261095_business_os_export_requests.sql` |
| The cleanup precedent for a child queue table with a link to its parent is `business_os_export_module_jobs`: in `FULL_REMOVAL_EXTRAS` before its parent, and its link reviewed in `INBOUND_FOREIGN_KEYS` with owner column `user_id` | `scripts/generate-test-account-cleanup-sql.ts` |
| Migration numbers: `origin/main` and every remote branch end at **20261138** (checked 2026-11-29). So A = **20261139**, B = **20261140**. Re-checked at the 1.3a build (2026-11-29, after a fetch): no remote branch holds a `supabase/migrations/` file numbered 20261139 or higher | `git ls-tree` over `origin/*` |
| `supabase/SQL Scripts/20261139_support_email_config.sql` (and its rollback) already exist: a seed script for the `support_email` system setting, not a migration. The file names differ, so nothing collides. That setting is the **customer-facing** support address and has a code default, so 1.3b's config reader must not read it as the destination (CR-2: no default) | `git log` of that file |
| `rate_limit_counters` comment (20261047) reads: "...for the unauthenticated public endpoints ... Holds no personal data: a key is a route name plus a hashed caller address." Both halves are now out of date. It also holds a semicolon inside the literal, which the paste rules forbid in new text, so the rollback rebuilds it with `chr(59)` | `supabase/migrations/20261047_rate_limit_counters.sql:56-57` |
| **Live auth facts** (main session, 2026-11-29, read-only, the development database): `auth.users.email` is `varchar`, nullable; `phone` is `text`, nullable; `email_confirmed_at` and `phone_confirmed_at` are present. 16 accounts, 0 without an email, 0 with a phone and no email (SA RC-13) | §24 queries Q-1 and Q-2 |

**Live schema:** the auth columns are measured (row above). Dev has no database tool; the pre-check (§6.3) is the live evidence for everything else at apply time.

---

## 3. The Split into Sub-slices (decided)

The row is large: about 45 files, two migrations, a new admin queue and a new cron. Dev proposed five sub-slices; SA recommended three PRs; **Barak decided "3 PRs" on 2026-11-29.** Everything in the row stays in scope; the split only orders it. The old letters are kept in brackets so the SA review below still reads.

| # | Sub-slice | Contains | Interim state after it merges | Safe? |
|---|---|---|---|---|
| **1.3a** | **Outbox storage** (old a) | Migration A 20261139 (table, the three INVOKER functions, the 20261047 comment fix) and its pre-check, checker, rollback and text test; migration B 20261140 (regenerated cleanup function) with its checker; the model constants; purge descriptor, export classification, ownership registry and every count pin. Ends with the apply, before the merge | The table and functions exist; nothing calls them. Deletion and export know the table from the moment it exists | ✅ Yes. Additive; no deployed code reads it. Same G-10 window as 1.1a (A then B in one sitting), plus G-18 on the new link |
| **1.3b** | **Store-first write + email content and config** (old b + c) | `IssueReportRepository.createWithSupportEmail` (calls the submit function, keeps the 23505 retry), `create` removed, the route switched to it, R-3 / R-24 moved, the EC-1 refusal in `page` (RC-10); the template, the subject, the EC-1 encoding, the support-address and sender readers with the allow-list check (RC-2), the env catalogue entry, the platform branding guard | Every new report is stored with a `pending` support-email row. No drain yet, so rows wait. The template and config are code nothing calls yet | ✅ Yes. The flag is off everywhere, so no rows exist. If it were on somewhere, reports are still stored and simply wait for 1.3c |
| **1.3c** | **Drain, cron, Jobs & queues, DevOps, Staging sign-off** (old d + e) | `IssueReportOutboxRepository` (with `hasDue`, RC-1), the drain service, the cron route, `vercel.json`, the `bosCronJobs.ts` job entry with `drainsQueue` set, the two audit events, the sixth queue on Jobs & queues (`BosQueueId`, `AdminQueueId`, specs, item columns, Drain now, retry and cancel records, dialog copy); then, after the deploy, the DevOps steps of §15.3 (the Staging flag among them, Q8) and the §19 Staging verification, recorded under [Environment Changes](#environment-changes) | The row's full acceptance is met | ✅ Yes. The claim is in place before the cron is scheduled (durable-queue-drain Step 8), and the cron and its admin view ship together, so no deployed window shows a failed send only in logs. With RC-1 an unset address on an empty queue is quiet |

**Why this order.** a before b: the function must be live before the route calls it (a deploy of b before the apply of a turns every submit into a 500; the flag hides it, but the order removes the risk). b before c: the drain cannot ship without something to send. Inside c, the Jobs & queues records are exhaustive over `BosQueueId`, so the queue id and the drain it maps to land together. The environment change sits in c because the probe that proves it (§15.3) needs Drain now. The DevOps steps and the Staging sign-off are not PR content: they follow the 1.3c deploy and end with a docs-only record.

---

## 4. Table Design: issue_report_outbox

### 4.1 Columns

| # | Column | Type | Null | Default | Constraint / note |
|---|---|---|---|---|---|
| 1 | `id` | `uuid` | NOT NULL | `gen_random_uuid()` | Primary key. The idempotency key is built from it |
| 2 | `report_id` | `uuid` | NOT NULL | — | `CONSTRAINT issue_report_outbox_report_id_fkey REFERENCES public.issue_reports (id) ON DELETE CASCADE` (named explicitly, RC-7) |
| 3 | `user_id` | `uuid` | NOT NULL | — | `CONSTRAINT issue_report_outbox_user_id_fkey REFERENCES auth.users (id) ON DELETE CASCADE` (CR-19, named explicitly, RC-7). Always the report's `user_id`, written by the submit function from the same parameter (SR-2) |
| 4 | `kind` | `text` | NOT NULL | — | CHECK `IN ('support_email')`. 1.4 widens it for the acknowledgement |
| 5 | `status` | `text` | NOT NULL | `'pending'` | CHECK `IN ('pending', 'processing', 'sent', 'skipped', 'failed')` — the lead replies set, so Jobs & queues reads it with the existing logic |
| 6 | `idempotency_key` | `text` | NOT NULL | — | `UNIQUE`. CHECK `idempotency_key = 'issue-report:' || id::text`. The row itself enforces the key: it can never be regenerated or differ from the id |
| 7 | `attempts` | `integer` | NOT NULL | `0` | CHECK `attempts >= 0`. Bumped by the claim only |
| 8 | `claimed_by` | `uuid` | NULL | — | Runner id holding the lease |
| 9 | `claimed_at` | `timestamptz` | NULL | — | Lease clock |
| 10 | `next_attempt_at` | `timestamptz` | NULL | — | Backoff gate; NULL = due now |
| 11 | `error_message` | `text` | NULL | — | **Codes only, never text from a provider.** CHECK shape `^[a-z0-9 _:.-]{1,120}$`, a bracket expression with no backslash (SA): 1 to 120 characters from `a-z`, `0-9`, space, `_`, `:`, `.`, `-`. Both markers fit (`dead-letter: max attempts`, `reaped: lease expired`). So no address, subject or owner text can ever be stored here |
| 12 | `skip_reason` | `text` | NULL | — | CHECK `IN ('cancelled_by_admin', 'report_missing', 'account_missing')` |
| 13 | `external_ref` | `text` | NULL | — | The provider's message id after a send (OQ-S5). CHECK `char_length <= 200` |
| 14 | `sent_at` | `timestamptz` | NULL | — | Set with `sent` |
| 15 | `created_at` | `timestamptz` | NOT NULL | `now()` | Jobs & queues windows this queue by it (`windowBasis: 'queued'`) |

Row-level CHECKs: `(status = 'sent') = (sent_at IS NOT NULL)`, and `status <> 'skipped' OR skip_reason IS NOT NULL`. No `updated_at`: no queue table has one, the admin retry and cancel patches would not set it, and the timestamps that matter (`claimed_at`, `sent_at`, `next_attempt_at`) are explicit.

The table holds **ids, a kind, a status and codes only**. The message, the page and every email address stay in `issue_reports` and `auth.users`, and are read by the drain at send time. The outbox adds no copy of owner text.

### 4.2 Constraints and indexes

| Object | Columns | Serves |
|---|---|---|
| PK | `id` | Compare-and-set updates |
| `issue_report_outbox_report_id_fkey` | `report_id` → `issue_reports (id)`, CASCADE | Named explicitly: G-18 and `INBOUND_FOREIGN_KEYS` match by constraint name (RC-7) |
| `issue_report_outbox_user_id_fkey` | `user_id` → `auth.users (id)`, CASCADE | Named explicitly (RC-7); G-10 keys it by (table, column) |
| `issue_report_outbox_idempotency_key_key` | `idempotency_key` (UNIQUE) | One key per row. Redundant beside the PK and the CHECK, kept because OQ-S5 names it (SA) |
| `issue_report_outbox_report_kind_key` | `(report_id, kind)` (UNIQUE) | One support email per report, ever. Also covers the `report_id` foreign key and the cascade |
| `issue_report_outbox_due` | `(created_at) WHERE status = 'pending'` | The claim, the hot path (skill Step 1) |
| `issue_report_outbox_user` | `(user_id)` | The cascade from `auth.users` and the cleanup's step B |

### 4.3 RLS and grants (CR-5, SR-2)

- `ENABLE ROW LEVEL SECURITY`, **no policy at all**. No client role can read or write a row, even if a grant were added by mistake.
- `REVOKE ALL ON TABLE ... FROM PUBLIC, anon, authenticated, service_role;` then `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ... TO service_role;`. Supabase's default privileges grant the browser roles everything on a new `public` table, so the revoke is required. `TRUNCATE`, `REFERENCES` and `TRIGGER` are not granted to anyone.
- No trigger.

---

## 5. The Three SQL Functions

All three: `LANGUAGE plpgsql`, `VOLATILE`, **`SECURITY INVOKER`** (Barak, Q1, the 20261095 precedent), `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;` then `GRANT EXECUTE ... TO service_role;`. Every table name inside is schema-qualified. The post-condition (§6.1) refuses the whole migration unless each one is INVOKER, volatile, owned by the table owner, has exactly that `search_path`, has no PUBLIC entry, and is executable by `service_role` alone.

**Why INVOKER (SA Q1).** The only caller is `service_role`, which already holds every table grant the three functions use, so DEFINER would add owner rights and no capability. Under INVOKER a mistaken EXECUTE grant still meets tables with no client grant and no policy: two locks instead of one. This matters most for `issue_report_submit`, which takes a caller-supplied `p_user_id`. The functions work for `service_role` because it bypasses RLS; pre-check row 9 proves that per environment.

### 5.1 Store-first submit: `public.issue_report_submit`

```sql
issue_report_submit(p_user_id uuid, p_reference text, p_message text, p_category_hint text,
                    p_page text, p_area text, p_environment text)
RETURNS SETOF public.issue_reports
```

- Refuses (raises 22023) when `p_user_id` is NULL.
- Picks both ids first (`v_report_id`, `v_outbox_id := gen_random_uuid()`). As built, the report id is picked too, not left to the column default: reading a generated id back would need `RETURNING ... INTO`, and the paste rules keep "into" to the two `INSERT INTO` keywords.
- Inserts the report: `id = v_report_id`, `user_id`, `reference`, `message`, `category_hint`, `page`, `area`, `environment`, in that order. `status` and the timestamps take their defaults. The table's CHECKs stay the backstop.
- Then inserts the outbox row: `id = v_outbox_id`, `report_id = v_report_id`, `user_id = p_user_id`, `kind = 'support_email'`, `idempotency_key = 'issue-report:' || v_outbox_id::text`.
- Returns the report row (`RETURN QUERY SELECT report.* ... WHERE report.id = v_report_id`). It catches no exception, so a 23505 reaches the repository.
- One function call is one transaction: both rows or neither (CR-6). A collision on `issue_reports_reference_key` raises 23505 with the constraint named in the message, so the repository's existing retry (§9.1) works unchanged around it (SA Q5 of 1.1).
- The signature is the allow-list: no status, id, context, screenshot path, problem id or recipient can be passed (tenant-isolation-guard Step 3).

### 5.2 Claim: `public.claim_due_issue_report_outbox`

```sql
claim_due_issue_report_outbox(p_runner uuid, p_batch integer, p_kinds text[])
RETURNS SETOF public.issue_report_outbox
```

The skill's Step 2 shape: one `UPDATE ... SET status = 'processing', claimed_by = p_runner, claimed_at = now(), attempts = attempts + 1 WHERE id IN (SELECT id ... WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= now()) AND kind = ANY (p_kinds) ORDER BY created_at LIMIT p_batch FOR UPDATE SKIP LOCKED) RETURNING *`. Claim and read in one round trip. Raises (22023) when `p_runner` is NULL, `p_batch` is NULL or outside 1 to 50, or `p_kinds` is NULL, not one-dimensional, empty, or holds a NULL.

**Why `p_kinds` now:** an unset destination must leave its rows queued without spending their attempts (CR-2). The drain therefore never claims a kind it cannot send, rather than claiming and releasing (the skill warns that a claim always spends an attempt). With one kind in 1.3 the drain either passes `{support_email}` or does not claim at all; when 1.4 adds the acknowledgement, a missing support address must not hold acknowledgements back. Adding the parameter later would mean a second function and a second lockdown. SA Q2.

### 5.3 Reaper: `public.reap_stale_issue_report_outbox`

```sql
reap_stale_issue_report_outbox(p_lease_seconds integer, p_max_attempts integer) RETURNS integer
```

A row still `processing` with `claimed_at < now() - p_lease_seconds` is provably dead (the platform kills the function at `maxDuration`, and the lease is above it):

- `attempts >= p_max_attempts`: `status = 'failed'`, `error_message = 'dead-letter: max attempts'` (the existing `DEAD_LETTER_MARKER`, so Jobs & queues counts it as dead-lettered), claim cleared.
- otherwise: `status = 'pending'`, `error_message = 'reaped: lease expired'`, claim cleared, `next_attempt_at = now() + least(900, 30 * 2^least(attempts, 10))` seconds (the inner cap only keeps the power small).

The dead-letter update runs first, then the return-to-pending one; each counts its rows with `GET DIAGNOSTICS`. It never writes `idempotency_key` (and the CHECK in §4.1 would refuse a change). So a reaped row is retried **only with its key** (SR-5). Returns the number of rows touched. Raises (22023) when the lease is NULL or under 90, or the maximum is NULL or outside 1 to 10.

### 5.4 The dead letter

There is no separate dead-letter function. A row is dead-lettered in exactly two places, both writing the same marker: the reaper's max-attempts branch (§5.3) and the runner's failure path when a retryable send fails on the last attempt (§11.4). Both are a compare-and-set on the claimed row. Adding a third SQL function would be one more locked-down object for no new guarantee. SA Q3 (approved).

---

## 6. Migration A: SQL Outline, Pre-check, Checker, Rollback

### 6.1 Files and outline

| File | Purpose |
|---|---|
| `supabase/migrations/20261139_issue_report_outbox.sql` | The migration |
| `supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql` | Rollback |
| `scripts/precheck-issue-report-outbox.sql` | Pre-check |
| `scripts/check-issue-report-outbox-migration.sql` | Checker |
| `.gitattributes` | One `text eol=lf` line per file above |

Paste-safe, as 20261137: ASCII only, LF, one `BEGIN; ... COMMIT;`, no psql meta-commands, no backslash, comments in the header only and free of `;` and `'`, and no `;` or `--` inside any string literal. The word "into" appears **only** as the keyword of the two `INSERT INTO` statements inside `issue_report_submit` (paste-safety rule 1: the keyword has pasted cleanly before, in 20261095), never in a comment, a string or the `COMMENT ON` text, and never as `SELECT` or `RETURNING ... INTO`. The text test bans every other occurrence. Header comment lines name the requirement, this workplan, the apply order (A then B in one sitting), the G-10 and G-18 window, the pre-check, the checker and the rollback.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre_guard$ BEGIN
  -- refuse, applying nothing, when: anon or authenticated may CREATE in schema public;
  -- the outbox table or any of the three functions already exists;
  -- public.issue_reports or its reference key is missing; auth.users.id is not uuid;
  -- gen_random_uuid() does not resolve; public.rate_limit_counters is missing;
  -- its comment is not the 20261047 text (md5)
END $pre_guard$;

CREATE TABLE public.issue_report_outbox ( ...15 columns of 4.1, both FKs and both unique keys named, nine named CHECKs... );
CREATE INDEX issue_report_outbox_due ON public.issue_report_outbox (created_at) WHERE status = 'pending';
CREATE INDEX issue_report_outbox_user ON public.issue_report_outbox (user_id);

ALTER TABLE public.issue_report_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.issue_report_outbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.issue_report_outbox TO service_role;

CREATE FUNCTION public.issue_report_submit(...)            ... VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp ...;
CREATE FUNCTION public.claim_due_issue_report_outbox(...)  ... same ...;
CREATE FUNCTION public.reap_stale_issue_report_outbox(...) ... same ...;
-- per function: REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ... TO service_role;

COMMENT ON TABLE public.rate_limit_counters IS '...section 6.2...';

DO $post_condition$ BEGIN
  -- raise (rolling everything back) unless: RLS on and zero policies; PUBLIC, anon and authenticated hold
  -- nothing (table and column privileges); service_role holds S/I/U/D and not TRUNCATE/REFERENCES/TRIGGER;
  -- exactly two FKs, both CASCADE, by name and column; none pointing at the outbox; both unique keys by
  -- name; exactly the nine CHECKs; both indexes; no trigger; each function INVOKER, volatile, owned by
  -- the table owner, exactly that search_path, no PUBLIC entry, EXECUTE for service_role only;
  -- service_role holds INSERT and SELECT on public.issue_reports (the invoker submit body uses them, SA F-1);
  -- the rate_limit_counters comment equals the new text (md5)
END $post_condition$;

NOTIFY pgrst, 'reload schema';
COMMIT;
```

Named CHECK constraints (the checker lists them by name): `issue_report_outbox_kind_check`, `issue_report_outbox_status_check`, `issue_report_outbox_idempotency_key_shape`, `issue_report_outbox_attempts_check`, `issue_report_outbox_error_message_shape`, `issue_report_outbox_skip_reason_check`, `issue_report_outbox_external_ref_length`, `issue_report_outbox_sent_shape`, `issue_report_outbox_skipped_shape`.

**Timing (supabase-ops §4 test):** additive, and no deployed code reads the table or calls the functions, so the deployed code keeps working, **except** that the live cleanup function starts refusing on G-10 and G-18 (§7.3). So: apply after SA code review and Barak's diff approval, with migration B in the same sitting, right before the merge, with the deploy following. Staging first if a Staging database exists at the time; DO / SA confirm which environments exist.

### 6.2 The `rate_limit_counters` comment (CO-1)

New text as built (no "into", no apostrophe, **no semicolon**, ASCII):

> `Fixed-window request counters for rate-limited endpoints. One row per (key, window). Written only by public.rate_limit_hit() and pruned by the queue cron. A key is a route name plus either a hashed caller address or a per-account pseudonym.`

It says "pseudonym" and nothing more about it, as the brief requires. The planned text had `rate_limit_hit(); pruned`; the semicolon became "and" because the paste rules forbid a `;` inside a string literal. P-8 and the migration's pre-guard prove the old text is the one being replaced (md5 `f78640736624d21c02f3739188e1d332`), so the migration never overwrites a comment someone changed by hand; the post-condition and checker row 18 prove the new one (md5 `1a42ae65ff4de70e9bd0dea553665363`). The rollback restores the 20261047 text byte for byte, writing its semicolon as `chr(59)` inside a `DO` block, and checks the md5 after.

### 6.3 Pre-check (`scripts/precheck-issue-report-outbox.sql`)

One `WITH ... SELECT`, numbered `ok` / `FAIL` rows, run through `begin read only; ...; commit;` by the main session or DO, never pasted by Barak.

| # | Row | `ok` when |
|---|---|---|
| P-1 | outbox table absent | `to_regclass('public.issue_report_outbox') IS NULL` |
| P-2 | the three functions absent | each `to_regprocedure(...)` IS NULL |
| P-3 | `issue_reports` has the expected shape | the table exists; `id` and `user_id` are `uuid`; the constraint `issue_reports_reference_key` exists |
| P-4 | nothing points at `issue_reports` yet | zero `pg_constraint` rows with `confrelid = 'public.issue_reports'::regclass` (read through `to_regclass`) |
| P-5 | roles exist | `anon`, `authenticated`, `service_role` |
| P-6 | browser roles cannot create in `public` | both `has_schema_privilege(..., 'CREATE')` false |
| P-7 | the live cleanup function is the expected predecessor | the 20261138 stamp (`e3796cce5c2b37a7`) is in the function body and the 20261140 stamp (`71c74095ae26b328`) is not. The per-environment proof that 20261138 is live (1.1 RC-2) |
| P-8 | the comment being replaced is the 20261047 one | md5 of `obj_description(to_regclass('public.rate_limit_counters'), 'pg_class')` equals `f78640736624d21c02f3739188e1d332`, the md5 of the 20261047 text |
| P-9 | `service_role` bypasses RLS **and** holds INSERT and SELECT on `public.issue_reports` | `pg_roles.rolbypassrls` for `service_role`, and `has_table_privilege('service_role', ..., 'INSERT' / 'SELECT')` on `issue_reports` (read through `to_regclass`). Added at the build: the three functions are INVOKER on tables with RLS on and no policy, so they work only because the caller bypasses RLS; and they use the caller's own table rights, so the submit body needs both grants on `issue_reports` (SA F-1). The outbox grants are proved by the post-condition and checker A row 8; the `issue_reports` grants by this row and by the post-condition. Fails when the bypass or either grant is missing |

Gate rows: 9. Fewer rows returned is a failed check. P-3 also checks `issue_reports.user_id` and `auth.users.id` are `uuid`.

### 6.4 Checker (`scripts/check-issue-report-outbox-migration.sql`)

Catalog evidence only, through `to_regclass` / `to_regprocedure` (no raising casts), so every row for a new object reads `FAIL` on the pre-apply state (supabase-ops step 2b). The header states the gate row count.

| # | Row | Evidence |
|---|---|---|
| C-1 | table exists | `to_regclass` |
| C-2 | exact column set | 15 columns: name, type, `attnotnull` (§4.1) |
| C-3 | defaults | `id` `gen_random_uuid()`, `status` `'pending'`, `attempts` `0`, `created_at` `now()`; no other default |
| C-4 | RLS on, zero policies | `relrowsecurity` true; `pg_policy` count 0 |
| C-5 | PUBLIC holds nothing | no `aclexplode(relacl)` entry with grantee 0 |
| C-6 | anon holds nothing | `has_table_privilege` false for all seven privileges |
| C-7 | authenticated holds nothing | same |
| C-8 | service_role grants | S/I/U/D true; TRUNCATE, REFERENCES, TRIGGER false |
| C-9 | the two foreign keys | exactly two `contype = 'f'`: `issue_report_outbox_report_id_fkey` on `report_id` to `issue_reports(id)` and `issue_report_outbox_user_id_fkey` on `user_id` to `auth.users(id)`, both `confdeltype = 'c'`, by name (RC-7); none pointing at the outbox |
| C-10 | the two unique keys | `idempotency_key`; `(report_id, kind)` |
| C-11 | the nine CHECK constraints | each name of §6.1 present, and no other CHECK |
| C-12 | the two indexes | `issue_report_outbox_due` (partial, `status = 'pending'`) and `issue_report_outbox_user` |
| C-13 | no trigger | no non-internal `pg_trigger` row |
| C-14 | submit function | exists; **`NOT prosecdef`** (INVOKER, Q1); volatile; `proconfig` is exactly that `search_path`; EXECUTE true for `service_role`, false for `anon` and `authenticated`, no PUBLIC entry in `proacl` |
| C-15 | claim function | same as C-14 |
| C-16 | reaper function | same as C-14 |
| C-17 | claim body | `prosrc` contains `FOR UPDATE SKIP LOCKED`, `due.status = 'pending'` and `due.kind = ANY (p_kinds)` |
| C-18 | the `rate_limit_counters` comment | md5 equals the §6.2 text |
| I-1 | info, never a gate | row count of the outbox (0 right after the apply). Row 19 of the script |

Gate rows: 18, plus 1 info row: the script returns 19 rows.

### 6.5 Rollback (`supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql`)

One transaction that refuses, changing nothing, when:

- the outbox table does not exist;
- the live cleanup function still names `issue_report_outbox` (migration B must be rolled back first);
- the outbox holds any row (`LOCK TABLE ... IN ACCESS EXCLUSIVE MODE`, then count): a row means a real report is waiting for its email.

Then drops the three functions, `DROP TABLE public.issue_report_outbox;` (no `CASCADE`, so an unexpected dependant fails loudly), restores the 20261047 comment (§6.2, `chr(59)` for its semicolon, checked by md5) and `NOTIFY pgrst`. **Undo order:** revert 1.3b's PR first if it is deployed (the route calls the submit function), then rollback B, then rollback A, then 1.3a's revert. DDL-only and additive, so the supabase-ops rollback rule applies.

### 6.6 Rollback and retention (1.3c, task 16c, QA 1.3a EC-3)

**The 20261139 rollback is for a pre-send emergency only.** It refuses while the outbox holds any row, sent rows included, and nothing prunes `sent` rows. So from the first support email sent in an environment, the rollback refuses there for good. That is the intended behaviour, not a defect: a sent row is the record that a report reached support, and dropping the table would lose it.

**After the first send, roll forward instead.** Revert the 1.3c PR: nothing drains, the cron is no longer scheduled, and every report stays stored with its `pending` row until a fix ships. No data is touched. If the submit path itself must stop, the issue-reporting flag is the switch (requirement 1.2), and reverting 1.3b as well stops new rows.

The rollback file's header says the same (a comment-only edit in 1.3c; the SQL statements are unchanged and the text test still passes).

**Retention of `sent` and `skipped` rows is an open question for SA and Barak** (§23, Q12). This slice adds no pruning code.

---

## 7. Migration B: the Regenerated Cleanup Function

### 7.1 Why it is required

The same three reasons as 1.1 §5.1, and one more:

| Without it | Effect |
|---|---|
| G-10 | `issue_report_outbox.user_id -> auth.users` is a link the live function has not reviewed. Every test-account check, delete and anonymise refuses (fails closed) |
| **G-18** | `issue_report_outbox.report_id -> issue_reports` is a link **into** a table the plan empties. Unreviewed, it blocks by name. 1.1 §5.2 flagged this for 1.3 |
| Anonymise | The login is kept, so `ON DELETE CASCADE` from `auth.users` never fires; the outbox rows go only because their report goes (CASCADE on `report_id`), and step B removes them explicitly first so the count is reported |
| CI | `testAccountCleanupInboundFk.guard.test.ts` fails on any FK to `auth.users` not keyed in `tenancyForeignKeys()`, and the drift test fails on an un-regenerated descriptor |

### 7.2 What changes (generated, never hand-edited)

In `scripts/generate-test-account-cleanup-sql.ts`, then `npx tsx scripts/generate-test-account-cleanup-sql.ts`:

- `FULL_REMOVAL_EXTRAS` gains `{ table: 'issue_report_outbox', reason: '...' }` **immediately before** `issue_reports` (a child before its parent, the export jobs precedent).
- `INBOUND_FOREIGN_KEYS` gains `['issue_report_outbox', 'issue_report_outbox_report_id_fkey', 'user_id']`, so a row of another account pointing at the target's report blocks (G-18). The constraint name is the one migration A writes explicitly; the 20261140 describe block asserts the two are equal (RC-7).
- Not in `KEEP_SET`, not in `FUNCTION_REQUIRED_TABLES` (step B skips the table while it is absent).
- `FUNCTION_MIGRATION` = `20261140_operator_test_account_cleanup_issue_report_outbox`; `PREVIOUS_FUNCTION_MIGRATION` = `20261138_operator_test_account_cleanup_issue_reports`. P-7 is the liveness proof of 20261138 per environment.
- `FUNCTION_MIGRATION_PURPOSE`, `ROLLBACK_CONSEQUENCE` and a dated paragraph in the version history comment.
- Regenerated: the two operator SQL scripts, the migration, its rollback, `cleanupFunctionVersion.generated.ts`.
- **Checker B** `scripts/check-test-account-cleanup-issue-report-outbox-migration.sql`, on the 1.1 RC-1 precedent, 10 rows: the 8-argument function, the 6-argument one gone, `prosecdef` (the cleanup function stays DEFINER; Q1 is about the three new functions only), owner, `search_path`, EXECUTE for `service_role` only, the new stamp `71c74095ae26b328` present, the 20261138 stamp gone, the body naming `issue_report_outbox` in step B (row 7) and the reviewed link `issue_report_outbox_report_id_fkey` with owner column `user_id` (row 8), the table present, and the exact-body md5 `79331c2428909afa2acd9927d5c7f1f3` (row 10, CR stripped). Rows 5, 6, 7, 8 and 10 read `FAIL` before the B paste; its own `.gitattributes` line and text test.
- As generated: the plan rows of `issue_report_outbox` sit at position 120 (hard) and 104 (anonymise), immediately before `issue_reports`; nothing else in the body changes but the renumbering and the stamp (pinned).

Pins that move, per the 1.1 RC-4 to RC-6 precedent (the numbers advance by one generation):

| File | Change |
|---|---|
| `scripts/__tests__/testAccountCleanupSql.test.ts` | Freeze the `describe('20261138: ...')` block as applied history; move the 20261138 pair from `APPLIED_TARGET` to `APPLIED` (bytes unchanged) and pin the 20261140 pair as the new target; move the `PREVIOUS_FUNCTION_MIGRATION` literal to 20261138; the 20261134 block no longer expects to be the previous slot; new `describe('20261140: issue_report_outbox joins step B')` pinning the chain, a new stamp, step B order (outbox immediately before `issue_reports`) in both plans, the G-18 row and its name against the migration (RC-7), `tenancyForeignKeys()`, the never descriptor, the skip-while-absent text, "nothing else changes", the rollback header, checker B and pre-check row 7 |
| `lib/business-os/purge/__tests__/no-deletion-paths.guard.test.ts` | 20261138 becomes `PREVIOUS_MIGRATION_FILE`; the displaced file **20261134** is named on its own in both allow-lists, with its "displaced" block |
| `supabase/migrations/__tests__/business-os-credit-lots.migration.test.ts` | The L8 allow-list names the 20261138 pair, with the standard reason |

### 7.3 Apply order and the refusal window

A, then B, in the same sitting, then the deploy (1.1 SA Q2). The cleanup function is shared, so the whole window, from the paste of A until the build pinning stamp `71c74095ae26b328` is live, affects **every path that calls it** (SA F-3):

- the admin Danger Zone check and delete;
- the admin delete and anonymise path (`runCleanupDelete`, `runAccountAnonymise`);
- the self-service account deletion, which returns `unavailable` / `function_out_of_date`.

Between the two pastes, G-10 and G-18 refuse on every check, delete and anonymise (they read the catalog, so they refuse even while the outbox is empty). Between B and the deploy, the function works but every caller compares the stamp and refuses. Both fail closed and delete nothing. The checker B header says the same.

---

## 8. Deletion and Export Registration

| File | Change |
|---|---|
| `lib/business-os/purge/descriptors.ts` | `never('issue_report_outbox', U, exclude('operator data: the delivery state of the support email of each report', 'ids, a kind, a status, attempts and fixed codes, never the message or an email address'), '...')`, right after `issue_reports`. The note: `never` for the same reason as its report (a business Reset or Purge must not drop an email still owed to support), keyed to `auth.users` and to `issue_reports` (both CASCADE), no trigger, removed by step B in both modes. The `issue_reports` note changes "no inbound foreign key in 1.1" to name the outbox link |
| `lib/business-os/purge/__tests__/classification-baseline.json` | `count` 168 to 169, `levels.issue_report_outbox = "never"`, dated `reviewNotes` |
| `lib/business-os/purge/__tests__/descriptors.invariant.test.ts` | Baseline count 168 to 169, dated history line |
| `lib/business-os/data-export/__tests__/exportClassification.test.ts` | Totals 169 = 39 include + 0 planned + 130 exclude (two places), dated comments |
| `lib/business-os/businessOwnedTables.ts` | `USER_OWNED_TABLES.issue_report_outbox` |
| `lib/business-os/purge/__tests__/SchemaReconciler.test.ts` | **No change** (confirmed at the build): 1.1a added `issue_reports` to the list of *included* tables whose export column drift is computed; the outbox is excluded, so it does not belong there, and the suite passes unchanged |

**Export: exclude, operator data** (CR-19). The outbox describes how we delivered a report to ourselves, not what the person sent; the report itself is already exported through `issue_reports`. No export section, module or label changes.

After the apply, `npm run schema:reconcile` (read-only) must report no unclassified column.

---

## 9. Repositories

**None in 1.3a.** `createWithSupportEmail` ships in 1.3b with the route that calls it, and `IssueReportOutboxRepository` in 1.3c with the drain. No 1.3a test needs either: the migration tests read SQL text, and a repository with no caller would only add an unreviewed write path to a table the route does not use yet.

Both per the `new-repository` skill: class plus singleton, constructor `(supabaseClient?: SupabaseClient)` defaulting to `supabaseServer`, `createLogger({ service })`, `{ data, error }` results that never throw, explicit column lists, a Zod row schema, server-only, exported from `lib/repositories/index.ts` with types in `lib/repositories/types.ts`. Service role by design, documented in each header (no client grant exists, SR-2).

### 9.1 `IssueReportRepository` (modified)

| Method | Change |
|---|---|
| `createWithSupportEmail(input: CreateIssueReportInput): Promise<RepositoryResult<IssueReport>>` | **New.** Same Zod allow-list as `create` (`userId`, `message`, `categoryHint`, `page`, `area`, `environment`). Calls `.rpc('issue_report_submit', { p_user_id, p_reference, p_message, p_category_hint, p_page, p_area, p_environment })`, the object built field by field in that order with `p_user_id` from `input.userId` (RC-8 of 1.1). `.single()`, then `issueReportRowSchema`. The 23505 retry is unchanged: only a 23505 naming `issue_reports_reference_key`, at most 3 attempts, a fresh reference each time. A 23505 on any outbox constraint is not retried. Logs ids, reference, attempt and duration only |
| `create` | **Removed** (SA Q4, approved). Keeping a write path that stores a report without its email would let a later caller skip the outbox. Its tests move to the new method. Its only caller is the route (SA verified); the `CreateIssueReportInput` doc comment in `types.ts` is updated |
| `findByIdForUser(id, userId)` | Unchanged. The drain calls it with the claimed row's ids |

### 9.2 `IssueReportOutboxRepository` (new)

`lib/repositories/IssueReportOutboxRepository.ts`. Every update is a **compare-and-set on the claimed row**: `.eq('id', id).eq('claimed_by', runnerId).eq('status', 'processing')`, with `{ count: 'exact' }` and **no** `.select()` and no `.or()` (the update-plus-or-plus-select trap in supabase-ops §7). A count of 0 means the lease was lost (reaped and maybe re-claimed); the method returns `{ data: false }` and the runner logs it.

| Method | Scope | Behaviour |
|---|---|---|
| `claimDue(runnerId, batch, kinds)` | ⟨unscoped-by-design⟩, cross-tenant by design (the `PluginConnectionRepository` precedent, skill Step 9) | `.rpc('claim_due_issue_report_outbox', ...)`; rows parsed by the row schema; a row that fails the schema is logged by id and left to the reaper |
| `hasDue(kinds)` | ⟨unscoped-by-design⟩ (RC-1) | `select('id')` on `status = 'pending'` and `kind` in `kinds`, `limit 1`, explicit column, no `.or()` (SA): "due now" is two such reads, one with `next_attempt_at` NULL and one with it not after now, stopping at the first hit. Used only when the configuration is not ready, to decide whether the run is amber |
| `reapStale(leaseSeconds, maxAttempts)` | ⟨unscoped-by-design⟩ | `.rpc('reap_stale_issue_report_outbox', ...)`, returns the count |
| `markSent(id, runnerId, externalRef)` | CAS on the claimed row | `status 'sent'`, `sent_at now`, `external_ref` (length-capped), claim kept as the record |
| `markRetry(id, runnerId, errorCode, nextAttemptAt)` | CAS | `status 'pending'`, claim cleared, `next_attempt_at`, `error_message` (code only) |
| `markFailed(id, runnerId, errorCode)` | CAS | `status 'failed'`, claim cleared, `error_message` (a code, or `DEAD_LETTER_MARKER`) |
| `markSkipped(id, runnerId, skipReason)` | CAS | `status 'skipped'`, `skip_reason`, claim **kept** as the record, as `markSent` does (RC-13) |

**A bad code never blocks a terminal write (RC-8).** Every `errorCode` is checked against the column's shape (`isIssueReportOutboxErrorCode`, from `issueReportOutboxModel.ts`, 1.3a) before any query. A code that fails it (for example an unexpected provider name) is **replaced** by the fixed fallback `send_failed: other` and the refusal is logged; the write still happens. Refusing the write would leave the row `processing` until the reaper returns it, which means one more send. Only the module's constants and `DEAD_LETTER_MARKER` are written verbatim. No method takes owner text.

**Not added:** a per-user list (first needed by a later slice), an enqueue (the submit function enqueues), any admin read (Jobs & queues has its own repositories).

---

## 10. Store-first: the Route Change

`app/api/business-os/issue-reports/route.ts`, step 7 only:

```ts
const created = await issueReportRepository.createWithSupportEmail({ userId, message, categoryHint, page, area, environment });
```

Nothing else in the route's flow changes: the flag, the session, the size cap, the two windows, the area and environment, the audit and the 201. The header comment's step 7 is updated to say the report and its support-email row are stored together.

**The EC-1 code points are also refused in `page` (RC-10, SA Q6 "both").** A page-only predicate covering the §14.4 ranges joins `hasControlCharacter` in the schema's page refinement, so such a page is a 400 before anything is counted or stored. The message is untouched (an RLM is ordinary in Hebrew text). **One shared range table** (a pure module beside `issueReportModel.ts`, numeric ranges, no regex, no backslash) feeds both this predicate and the email encoder of §14.4, so they cannot drift. Route tests: each range refused as a 400, and a Hebrew message holding an RLM still accepted.

### 10.1 Tests that move (CO-3)

| Test | Change |
|---|---|
| R-3 (both) | Asserts `createWithSupportEmail` is called once with exactly `{ userId: <session id>, message, categoryHint, page, area, environment }`, and `create` is not referenced |
| R-4, R-9, R-25 | The same rename |
| R-24 (all three) | Unchanged assertions on the audit entry, with `entityId` taken from the row the new method returned |
| R-20 | The new method returns an error: still 500 `issue_report_not_stored`, no audit |

### 10.2 Guarantees re-asserted against the new call

| 1.2b guarantee | Test |
|---|---|
| Session-only userId; a body `userId` / `user_id` is a 400 | R-5, R-6 (unchanged), plus R-3's exact payload |
| Nothing stored over the limit | R-18, R-19, R-23: `createWithSupportEmail` never called |
| No details outside development | R-20, R-21 (unchanged) |
| No message text in logs | R-22 (unchanged sentinels) |
| The 23505 reference retry around the RPC | Repository tests I-4 to I-7 (§18); the route sees one successful call |

---

## 11. The Drain Runner

`lib/business-os/issue-reports/issueReportOutboxDrain.ts`, exporting `drainIssueReportOutbox(): Promise<IssueReportDrainResult>`. The cron route and Drain now both call this one function with no arguments, as every other queue does.

### 11.1 Constants (beside the route's `maxDuration`)

| Constant | Value | Why |
|---|---|---|
| `maxDuration` | 60 s | The lead replies precedent |
| `LEASE_SECONDS` | 90 | Above `maxDuration` plus margin; also the lease Jobs & queues assumes (`STUCK_AFTER_SECONDS`) |
| `MAX_ATTEMPTS` | 5 | Skill default |
| `BATCH` | 10 | Worst case 10 sends at 4 s each is 40 s, inside 60 s with room for the reads. Volume is tiny (5 per hour per account) |
| `SEND_TIMEOUT_MS` | 4,000 | Passed as `timeoutMs`; an abort is "outcome unknown", retried with the same key |
| Backoff | `min(900, 30 * 2^attempts)` s | See the arithmetic below. `retryAfterSeconds` from the provider may lengthen a wait, but its contribution is **capped at 900 s**, the backoff ceiling (RC-5) |

**The retry span, restated (RC-5, SA Q11 approved).** On the normal failure path (a send that fails and is set back to `pending` by the runner) the attempts run at about 0, 5, 10, 15 and 25 minutes on the 5-minute cadence. If every attempt crashes instead (lease 90 s, the reap on the next run, the backoff, the claim on the run after), the last attempt starts about 55 minutes after the first. Both are inside the one hour the key may be relied on, so a retry of a send that actually landed is answered by Resend with the first result, not sent twice. Beyond the hour is only reachable through an admin Retry, the internal duplicate SA Q5 accepted.

### 11.2 Order of one run

```
runnerId = randomUUID()
reaped = reapStale(LEASE_SECONDS, MAX_ATTEMPTS)          // reaper first
config = supportEmailConfig()                            // address + sender + allow-list; never logged
if (!config.ok) {                                        // no claim, attempts untouched (RC-1)
  if (hasDue(['support_email'])) { log error alert:true { code }; return { reaped, configured: 0, notConfigured: 1, ... } }
  log info { code }; return { reaped, configured: 0, notConfigured: 0, ... }   // nothing waits: quiet, green
}
rows = claimDue(runnerId, BATCH, ['support_email'])      // configured: 1 on every run that gets here
for each row: deliver(row)                               // terminal write on the same claimed row
logAndFlush(auditEntries, ...)                           // one bounded flush at the end
return counts
```

The drain runs whether or not the flag is on: a report already stored must still reach support (CR-6). With the flag off there are no rows and the run does one reap and one claim.

### 11.3 Delivering one row (tenant isolation, CO-5)

1. `issueReportRepository.findByIdForUser(row.report_id, row.user_id)` — **the claimed row's `user_id`**, never anything else (tenant-isolation-guard Step 6). Error: retry (§11.4). `null`: `markSkipped('report_missing')`, no send.
2. `authAccountRepository.findUserIdentity(row.user_id)`, the same claimed `user_id`. Error: retry. `null` (no such login): `markSkipped('account_missing')`. `email: null`, **or an email on the reserved `.invalid` domain** (the placeholder of a closed account, `isInvalidDomainRecipient`, RC-3): send with no `replyTo`, flagged (§14.6).
3. Build the email (§14) from the report and the identity.
4. `sendEmail({ kind: 'transactional', to: [config.address], from: config.from, replyTo: <the login email, or omitted per step 2>, subject, html, text, idempotencyKey: row.idempotency_key, timeoutMs: SEND_TIMEOUT_MS, redactRecipientInLogs: true })`. No `ownerUserId`. The key is read from the row, never rebuilt.
5. Map the result (§11.4) and write the terminal state with a compare-and-set.

A throw inside one row is caught, logged by ids, and the row is left `processing` for the reaper (the lead replies precedent); the run goes on to the next row.

**Who may run the drain (RC-6).** The reaper and Retry are safe only while every runner is provably dead when the 90 s lease ends. So `drainIssueReportOutbox` is imported only by the cron route and `lib/admin/jobs/runQueueDrain.ts` (Drain now), both routes export `maxDuration = 60`, and the submit route and every fire-and-forget path never call it. A source guard (D-15) pins this, as the export worker pins its single caller.

### 11.4 Result mapping

| Transport result | Row becomes | `error_message` | Counted as |
|---|---|---|---|
| `sent: true` | `sent`, `external_ref` = provider message id | — | `sent` |
| `blocked` (`recipient_not_allowlisted`, `invalid_recipient`, any other) | `failed` (final for the drain; an admin may Retry it after fixing the configuration). A backstop only: RC-2 checks the allow-list before any claim, so in practice rows wait instead. The code comment cites why this departs from the transport header's "close it as skipped": a failed row can be retried | `blocked: <reason>` | `failed` |
| `error` `idempotency_unsupported`, `invalid_idempotency_key`, `invalid_timeout_ms` | `failed` (final) | the code | `failed` |
| `providerErrorCode` `invalid_idempotent_request` (same key, different payload) | `failed` (final; a retry would be refused the same way) | `idempotency_conflict` | `failed` |
| any other `sent: false` (timeout, 409 concurrent request, 429, 5xx, network) with `attempts < MAX_ATTEMPTS` | `pending`, `next_attempt_at` = the larger of the backoff and `min(retryAfterSeconds, 900)` (RC-5) | `send_failed: <status or timeout>` | `retried` |
| the same on the last attempt | `failed` | `dead-letter: max attempts` | `deadLettered` |
| a report or identity read error | as the previous two rows (retry, or dead letter at the max) | `read_failed` | `retried` / `deadLettered` |

A lost compare-and-set (count 0) is logged at warn with the ids ("lease lost or row removed") and counted as `leaseLost`; the row belongs to whoever holds it now, or was removed with its report. `report_missing` and `account_missing` rows become `skipped` with the claim kept as the record (RC-13).

### 11.5 The unset destination (CR-2, SR-11)

`supportEmailConfig()` (§15.1) returns `{ ok: false, code }` when the support address is unset, empty or not exactly one bare address (no display name, no separator, no whitespace inside, not on the reserved `.invalid` domain), when the platform sender (`platformSenderAddress()`) is unset, or when the address is **refused by the recipient allow-list**: it runs `checkOutboundRecipients([address])`, the same pure check the transport runs, and a refusal is `issue_report_support_address_not_allowlisted` (RC-2). The guard is on for every non-production deployment, and on the production target whenever the allow-list variable is present, so it can apply to the Staging role. Then the drain **claims nothing**: rows stay `pending` with their attempts untouched, and the run (RC-1):

- **when a row is due** (`hasDue`): logs one error line `{ code: 'issue_report_support_address_unset' | '..._invalid' | '..._not_allowlisted' | 'issue_report_sender_unset', alert: true }`, never the value, and returns `notConfigured: 1`, which the job's `partlyDoneWhen` turns amber on Jobs & queues (§12); the queue's "due now" count and oldest due time grow on Jobs & queues;
- **when nothing is due**: logs one info line with the code and returns `notConfigured: 0`, a green run. 1.3c schedules the cron while the variable may stay unset until the DevOps steps, and an alert every 5 minutes on an empty queue would be an alarm everyone learns to ignore;
- either way returns `configured: 0`; a ready configuration returns `configured: 1`. `configured` never colours the job; it lets §15.3 probe the configuration while the queue is empty.

That is "stays queued and is reported". There is no fallback address anywhere in code: `lib/business-os/supportContact.ts` is the customer-facing text only, and a source test pins that the config reader does not import it. The same holds for the `support_email` system setting (§2.1): it is the customer-facing address with a code default, and the reader never reads it.

> **Superseded by slice 1.3d (2026-12-02).** The destination is now the `support_email` system setting, read once per drain run through `resolveSupportEmail`, and passed to `supportEmailConfig(resolved)`. Under SA ruling A′ the setting's resolved address is used for `config`, `missing`, `empty` and `invalid`; `read_error` waits with the new code `issue_report_support_address_unreadable`. The code `issue_report_support_address_unset` is **removed**, so every mention of it in this workplan (§11.5, Environment Changes step 3 and step 4's probe) is history. The last paragraph above no longer holds. See [slice 1.3d workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md) §4 and SA Review Notes.

### 11.6 Two concurrent drains

Two overlapping runs (the cron and Drain now, or two crons) each get a disjoint batch from the claim (`FOR UPDATE SKIP LOCKED`), so a row is sent by exactly one of them. A row is never re-claimed once terminal, because the claim selects `pending` only. Duplicates are bounded to crash-then-reap, and those carry the same key.

---

## 12. Cron Route and Schedule

**Declared in `vercel.json`** (this repo has no `vercel.ts`), described in `lib/cron/bosCronJobs.ts`.

`app/api/cron/issue-reports/route.ts`, on the lead replies route:

- `export const runtime = 'nodejs'`, `export const maxDuration = 60`.
- `isAuthorizedCronRequest(request, logger)` first; a refusal is `401 { success: false, error: 'Unauthorized' }` (fail closed: an unset `CRON_SECRET` refuses).
- Calls `drainIssueReportOutbox()`, logs the counts at info even when all are zero, returns `{ success: true, ...counts }`; a throw is a 500 with a fixed message and no details.
- `export const GET = withCronRunRecord('issue-reports', runJob);`

`vercel.json`: `{ "path": "/api/cron/issue-reports", "schedule": "*/5 * * * *" }`. Added only in 1.3c, after the claim and its tests exist (skill Step 8); the claim itself is live since 1.3a.

`lib/cron/bosCronJobs.ts`:

- `BosCronJobId` gains `'issue-reports'`.
- A `BOS_CRON_JOBS` entry: `...EVERY_5`, `...MAX_60`, label "Problem report emails", description "Sends each stored problem report to the support mailbox", `scheduleWords` "Every 5 minutes", `addedOn` = the real deploy day (QA4b-B1), `drainsQueue: 'issue_report_outbox'` (the queue lands in the same PR, 1.3c).
- `counts`: `reaped`, `claimed`, `sent`, `retried`, `failed`, `deadLettered`, `skipped`, `leaseLost`, `configured`, `notConfigured` (all match `^[a-zA-Z][a-zA-Z0-9]{0,39}$`, none names money). `configured` is RC-1's.
- `partlyDoneWhen`: `atLeast` 1 on `failed`, `deadLettered` and `notConfigured`. Never on `configured`.

The hourly and daily branches of this cron (4.5 and 2.5) are not built here.

---

## 13. Jobs and Queues Registration

Queue id `issue_report_outbox`, label "Problem report emails" (renamed when a second kind arrives in 1.4), `drainedBy: 'issue-reports'`, `windowBasis: 'queued'`.

| File | Change |
|---|---|
| `lib/cron/bosCronJobs.ts` | `BosQueueId` and `BOS_QUEUES` gain the queue; the job's `drainsQueue` set |
| `lib/repositories/AdminJobsQueuesRepository.ts` | `AdminQueueId`; `ADMIN_QUEUE_SPECS` entry (`table: 'issue_report_outbox'`, `inProgress: 'processing'`, the five statuses, `hasScheduledAt: false`, `deadLetterStatus: 'failed'`, `deadLetterByMarker: true`, `skippedStatus: 'skipped'`, no guardrail markers, `windowColumn: 'created_at'`, `claimCitation` naming the 20261139 lines); `ADMIN_QUEUE_ITEM_COLUMNS` (`id, user_id, status, attempts, claimed_at, created_at, next_attempt_at, kind`); `KIND_COLUMN` `'kind'` |
| `lib/admin/jobs/drainCounts.ts` | `DRAIN_QUEUE_IDS` and `DRAIN_COUNT_KEYS` (the §12 counts with plain labels) |
| `lib/admin/jobs/runQueueDrain.ts` | `DRAINS.issue_report_outbox: () => drainIssueReportOutbox()` |
| `lib/admin/jobs/queueItemEligibility.ts` | Retry from `failed`; cancel from `pending`, `failed`, `processing` (claim null); anchor `created_at`; `IN_PROGRESS_STATUS`; the `retryWriteBound` case (72 h, as insights) |
| `lib/admin/jobs/buildQueueItemsView.ts` | The queue in its list and per-queue entry |
| `lib/repositories/AdminQueueActionsRepository.ts` | Cancel patch `{ status: 'skipped', skip_reason: 'cancelled_by_admin' }`; retry patch `{ status: 'pending', claimed_by: null, claimed_at: null, next_attempt_at: null }`; action table |
| `app/admin/components/jobs/DrainNowDialog.tsx`, `CancelQueueItemDialog.tsx`, `RetryQueueItemDialog.tsx`, `QueueItemsPanel.tsx` | Copy for the queue. The Retry copy states both directions (SA Q5): within an hour of a send that landed, the key stops a second copy; later, a second copy may arrive in the support mailbox. A row failed with `idempotency_conflict` meets the same conflict again while the provider still holds the key, and the dialog (or the runbook) says so. The existing retry patch keeps `attempts`, so a retried dead letter gets exactly one more try |
| Tests | Every pinned list: `drain.source.guard.test.ts` (one more allowed import), the drain route's Zod enum test, `runQueueDrain`, `drainCounts`, `queueItemEligibility*`, `buildQueueItemsView`, `readJobsQueues`, `AdminJobsQueuesRepository*`, `AdminQueueActionsRepository*`, the `jobsQueues.*.render` tests and `qa-slice5-pr2.*` where they count queues. **Plus the four admin route tests that name queue ids (RC-13):** `drain/__tests__/route.test.ts`, `items/action/__tests__/route.test.ts`, `route.retry.test.ts` and `app/api/admin/__tests__/adminGate.writes.test.ts`. The two admin routes take their Zod enums from `DRAIN_QUEUE_IDS` / `QUEUE_ITEM_QUEUE_IDS`, so their source needs no edit. 13 source files and 18 test files in all (SA count) |

A failed or dead-lettered support email is then visible on the existing page, with Retry and Cancel, and no new screen. A "not configured" run is visible as the job's amber run and the queue's growing "due now".

---

## 14. The Support Email

`lib/email/templates/issue-report-support.ts`, a pure function `renderIssueReportSupportEmail(data): { subject, html, text }`, using `wrapInBrandedTemplate` and `platformEmailBranding('en')` from `base-template.ts`, inline styles only (`emailIsInlineStyled.guard.test.ts`). Added to the allowed importers in `lib/email/__tests__/platformBranding.test.ts`.

### 14.1 Language

**English**, fixed text. The email goes to our own team, not the customer; the team's working language for support tooling, GitHub and the lifecycle docs is English, and fixed English keeps the template a single reviewed text. The customer's own message is shown as they wrote it, in whatever language, inside a `dir="auto"` isolate so Hebrew reads right to left. The account's UI language is not known until M2 (2.1) and is not shown.

### 14.2 Subject (CR-7, SR-9)

`Problem report R-XXXXXXXX` or, with a hint, `Problem report R-XXXXXXXX (bug)` / `(support)` / `(feature)`. Built only from the reference (format-checked) and the enum hint. A test pins it against a fixed pattern and asserts that no other field can reach it. The transport logs the first 50 characters, which therefore hold nothing but the reference and the hint.

### 14.3 Body

| Row | Value | Escaping |
|---|---|---|
| Reference | `R-XXXXXXXX` | `escapeHtml` |
| Account ID | the `user_id` | `escapeHtml` |
| Account email | the live login email; or the phone-only flag (§14.6) | `escapeHtml` |
| Page | the stored path | §14.4 encoding, then `escapeHtml`, in a `dir="ltr"` isolate |
| Area | the stored area, or "Not mapped" | `escapeHtml` |
| Environment | the stored environment | `escapeHtml` |
| Category hint | the chip, or "None" | `escapeHtml` |
| Time | `created_at` as `YYYY-MM-DD HH:MM UTC` | formatted from the parsed timestamp |
| Message | the stored message, line breaks kept as `<br>` after escaping | `escapeHtml`, inside `<bdi dir="auto">` |

A closing line: "Replying to this email answers the customer at the address above." Present only when a usable email exists (not null, not on the `.invalid` domain, RC-3). No link of any kind (no admin page exists until 2.4; never a signed URL, OQ-S2).

The plain-text part is built by the template too (not auto-derived), so the same encoding applies there.

**Deterministic payload per row (RC-4).** The provider compares the payload under a repeated key, so any byte that varies between attempts turns a safe retry into `invalid_idempotent_request`. The render is a pure function of the stored report, the identity email and the configuration: no clock (the time row is the report's `created_at`), no random value, no attempt number, and `text` is passed explicitly. E-8 pins that two renders of the same input are byte-equal.

### 14.4 The page encoding (CO-2, EC-1)

The route already refuses 0 to 31 and 127 in `page`. Before escaping, the template replaces every remaining invisible or direction-changing code point with a visible marker `[U+XXXX]`:

- C1 controls U+0080 to U+009F;
- U+2028 and U+2029;
- bidi controls U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069;
- zero-width and joiner characters U+200B to U+200D, U+2060, U+FEFF.

Written as a code point loop over numeric ranges, with **no regex and no backslash escape** (Tailwind scans `lib/`). A real `location.pathname` never holds any of these (the browser percent-encodes), so a marker only ever appears on a hand-built request, which is exactly when the reader should see it. The message keeps its characters (an RLM is ordinary in Hebrew text), and its `<bdi dir="auto">` isolate stops an override from leaking past it into the rest of the email. SA Q6 ruled **both**: the route also refuses these in `page` (RC-10, §10), and the two read **one shared range table**, so the encoder stays as defence in depth for any page stored another way.

### 14.5 `replyTo` and the sender (OQ-S10)

- `from`: `AgentPilot <platformSenderAddress()>`. When the platform sender is unset, the config is "not configured" (§11.5), never the transport's built-in default.
- `replyTo`: the reporter's live login email, so a teammate's reply reaches the customer. Omitted for an account with no email, and for a closed account whose email is the `.invalid` placeholder (RC-3), where Reply would go to a dead address.
- `ownerUserId`: never set (it would present the mail as sent by the business).

### 14.6 Phone-only detection (CO-6)

From the auth record, read through `findUserIdentity(row.user_id)` at send time:

- **Flagged** when `auth.users.email` is NULL or empty (the method returns `email: null`). The email row reads (SA Q7 wording): "No email address on record. Reply by email is not possible; reach the customer in the app."
- **Closed account (RC-3):** when the email is on the reserved `.invalid` domain (`isInvalidDomainRecipient`), the row reads "Account closed, or no email address on record", and no `replyTo` is set.
- The phone number itself is **not** read or shown (SA Q7 ruled `email IS NULL` only): the requirement asks only for the flag, and the support mailbox does not need a second personal identifier.
- Columns relied on: `auth.users.email` only. Confirmed live (§2.1): `varchar`, nullable; 16 accounts, none without an email today.

---

## 15. Environment and the DevOps Steps

### 15.1 Configuration readers

`lib/business-os/issue-reports/issueReportSupportConfig.ts` (server-only):

- `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`: one address, trimmed; shape-checked by a character loop (no regex backslashes): exactly one bare address, no display name, no separator, no whitespace inside, not on the `.invalid` domain. Unset, empty, or anything else gives `{ ok: false, code }`. **No code default.**
- The address must pass `checkOutboundRecipients([address])`, the transport's own pure allow-list check, or the result is `{ ok: false, code: 'issue_report_support_address_not_allowlisted' }` (RC-2). Rows then wait with their attempts untouched.
- The sender comes from `platformSenderAddress()` (`RESEND_FROM_EMAIL`), already catalogued.
- Read at call time, never at import. The value is never logged, never returned to a client, never written to a row.

`lib/admin/environment/catalogue.ts`: `personal('BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL', 'email', 'Where Business OS problem reports are emailed; unset, reports wait in their queue and nothing is sent.', 'single')`, expected optional until M1 reaches On. The drift guard requires the entry in the same PR as the read. `docs/feature_flags.md`'s environment section gains one row.

> **Superseded by slice 1.3d (2026-12-02).** The destination is the `support_email` system setting (category `support`), not a variable. `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`, its read, its catalogue entry and its `docs/FEATURE_FLAGS.md` row are removed and the variable is set nowhere. The allow-list and sender checks stay. See [slice 1.3d workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md).

### 15.2 Unset behaviour

Reports are stored; their support-email rows stay `pending`; a cron run with a due row logs the alert line and records `notConfigured: 1`, and Jobs & queues shows the run amber and the due count growing. With nothing due the run is green and records `configured: 0` (RC-1). Nothing is ever sent to a fallback.

### 15.3 DevOps step list (`env-change-protocol`, RC-12)

**DO writes the executable plan under [Environment Changes](#environment-changes); SA reviews it before 1.3c executes anything.** Executed by DevOps or the user after the 1.3c deploy is Ready. Dev sets nothing. Each step is recorded by role, with no values. The plan must keep these rules (RC-12):

- **(a) Roles by what serves them today.** Until a separate Production exists, the Staging role is served by the deployment of `main` on the Vercel production target (DEVELOPMENT_LIFECYCLE; 1.2 SA staging-detection note). Crons run there, and its recipient guard depends on whether the allow-list variable is present. So **every write step there is user-executes tier.** CR-18's "crons do not run on Staging" is the target state, and §19 must not depend on it.
- **(b) One change per step**, each with its before-state and its undo.
- **(c) The Staging flag (Barak, Q8: "Yes, Staging only")** is its own step, before the negative probe, with the 1.2 RC-6 probe and its undo. Production stays off.
- **(d) Step "Production address", stated honestly:** the `configured` count (RC-1) proves the variable and the sender parse and pass the allow-list in the deployed build. It does not prove delivery; the first real report in 1.5 does.
- **(e)** That step waits for a separate Production environment or for 1.5's release, whichever comes first, and is re-planned then.

The outline DO starts from:

| # | What | Where (by role) | Tier | When | Probe that can fail | Undo |
|---|---|---|---|---|---|---|
| 1 | Snapshot: which environments have `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`, `RESEND_FROM_EMAIL`, `EMAIL_RECIPIENT_ALLOWLIST`, `CRON_SECRET`, `BUSINESS_OS_ISSUE_REPORTING_ENABLED` (names and targets only) | Every environment of the web project | Read | After the 1.3c deploy | — | — |
| 2 | **Turn the flag on, Staging only** (Q8) | The deployment serving the Staging role (a) | User executes | After step 1 | The 1.2 RC-6 probe: without a session, `POST /api/business-os/issue-reports` changes from 404 to 401. Fails if the flag did not reach the deployment | Remove the flag; the probe reads 404 again |
| 3 | **Negative probe:** with the address still unset, create one report and press Drain now | Staging role | Read (plus one test report) | After step 2 | The run record (not the live page, the scheduled run may drain first, (a); the Drain now dialog or a cron run row, whichever acted first, SA EC review) shows `configured 0` and `notConfigured 1`; the row stays `pending` with `attempts 0`; nothing reaches any mailbox. If anything was sent, stop | — |
| 4 | Add the **Staging test mailbox** to the recipient allow-list | Staging role | User executes | After step 3 | — | Remove the address from the list |
| 5 | Set the support variable to the Staging test mailbox (never the production support mailbox, CR-15) | Staging role | User executes | After step 4 | — | Remove the variable |
| 6 | Redeploy; wait for Ready | Staging role | User executes | After step 5 | — | — |
| 7 | Drain now, then check the test mailbox and the row | Staging role | Read | After step 6 | The row is `sent` with a provider id and `attempts 1`, exactly one email arrived, the subject is the reference (and hint) only, and the run shows `configured 1`. Fails if the variable did not reach the deployment | — |
| 8 | Set the variable to the support mailbox on Production | Production | User executes; SA reviews the plan first | Re-planned per (e) | `configured 1` with the queue empty, per (d) | Remove the variable and redeploy; rows wait again |
| 9 | Record each step (template in the skill) | This workplan | — | — | — | — |

No data is touched by any undo.

> **Superseded by slice 1.3d (2026-12-02).** Rows 1, 3, 5, 7 and 8 name the support variable or its unset state; the variable no longer exists, so those rows are history. The destination is the `support_email` setting, a database value with no redeploy, and an unset address no longer exists as a state (missing or empty sends to the setting's fallback). DevOps re-plans these steps after 1.3d merges, under `env-change-protocol`, with SA review. See the note at the top of [Environment Changes](#environment-changes).

**Two variables shape the payload under one idempotency key (task 16b, QA 1.3b EC-B).** The logo URL in the email comes from `NEXT_PUBLIC_APP_URL` and the From header from `RESEND_FROM_EMAIL`; if either changes between two attempts of one row, the provider refuses the repeat with `invalid_idempotent_request` and the row ends `failed` (`idempotency_conflict`), so change those two only while this queue is empty, or Retry the failed rows on Jobs & queues afterwards (a Retry after the key window sends a fresh copy).

---

## 16. Logging

Pino through `createLogger`; the cron route binds a `correlationId` child.

| Line | Fields | Never |
|---|---|---|
| Run summary (info, always) | all §12 counts, `durationMs` | — |
| Not configured (error with `alert: true` when a row is due; info when nothing is due, RC-1) | `code` | the value of any variable |
| Row outcome (info / warn) | `outboxId`, `reportId`, `userId`, `kind`, `attempts`, `outcome`, `errorCode`, `providerStatus` | message, page, account email, support address, subject |
| Lease lost (warn) | `outboxId`, `runnerId` | — |
| Row threw (error) | `err` (reduced to code and message), `outboxId`, `userId` | — |

**The support address** is never logged by our code, and the transport logs it masked because every send sets `redactRecipientInLogs: true`; the same option replaces email-shaped text in a provider's error before it is logged or returned. The transport does not log `replyTo`. The subject it logs holds only the reference and the hint. The reference is logged, as the 1.2b route already does.

---

## 17. Audit Events

Registered in `lib/audit/events.ts` (with a `BOS_ISSUE_REPORT_*` comment block extending 1.2b's) and tagged `'bos'` in `lib/audit/eventAudience.ts`. Written non-blocking during the run and flushed once at the end with `logAndFlush(entries, ...)` (bounded, never rejects). Tests use sinks with a real `log` method (the hand-rolled-mock hazard).

| Event | When | Entity | Details | Severity |
|---|---|---|---|---|
| `BOS_ISSUE_REPORT_EMAILED` | The support email was sent | `issue_report`, report id, `userId` = the row's `user_id` | `{ reference, outbox_id, kind, attempts }` | `info` |
| `BOS_ISSUE_REPORT_EMAIL_FAILED` | A row became `failed`: dead letter, or a final refusal | same | `{ reference, outbox_id, kind, attempts }`, **no `error_code`** (RC-9): the owner read path returns unlabelled rows with their details as stored, so a delivery code would reach the owner. The code stays on the outbox row, which admins read on Jobs & queues | `warning` |

Not audited: a retry (logs only), a skipped row (Jobs & queues shows it), a not-configured run (alert log and the run record). Never in details: the message, the page, an email address, a subject, a delivery code.

**Count pins** (`lib/audit/__tests__/eventAudience.test.ts`): registered 240 to **242**, `bos` 74 to **76**, `shared` 82 and `agentspilot` 84 unchanged, with a dated comment line. If another PR lands events first, the numbers move by the same two.

Owner visibility: both events carry the owner's `userId`, so an owner activity view could list them. SA Q9 ruled: drop the code now (above), and leave the labels to 1.5. The requirement's 1.5 row now says: both events added to `OWNER_EVENT_LABELS`, with `EMAIL_FAILED` in `OWNER_NEUTRAL_EVENTS`, before the flag is on where a customer can submit.

---

## 18. Test List

All Jest, none reaches the network: RPCs and the transport are mocked at their seams; `jest.mock('@/lib/supabaseServer', ...)` neutralises the singleton. SQL is tested as text.

### 18.1 Migration text (`supabase/migrations/__tests__/issue-report-outbox.migration.test.ts`)

| # | Asserts |
|---|---|
| M-1 | The status, kind and skip-reason CHECKs equal the TS constants of `issueReportOutboxModel.ts`; the idempotency CHECK is exactly `'issue-report:' || id::text`; the error-message shape admits `DEAD_LETTER_MARKER`, `reaped: lease expired` and every code the drain writes, and refuses an `@`, upper case, a quote and 121 characters; the marker equals `AdminJobsQueuesRepository`'s `DEAD_LETTER_MARKER` |
| M-2 | Exactly two `REFERENCES`, both `ON DELETE CASCADE`, **by name** (RC-7); both unique keys by name; the two indexes; RLS enabled; no `CREATE POLICY`; revoke from all four roles then exactly the service-role grant; no `CREATE TRIGGER` |
| M-3 | Each function: `plpgsql`, `VOLATILE`, **`SECURITY INVOKER`** (Q1) and nowhere `SECURITY DEFINER`, the exact `search_path`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, `GRANT EXECUTE ... TO service_role`, and no other grant; no `CREATE OR REPLACE` |
| M-4 | Claim: the argument refusal, `FOR UPDATE SKIP LOCKED` once, `status = 'pending'`, due now, `kind = ANY (p_kinds)`, `attempts = attempts + 1`, `RETURNING`, never names the key. Reaper: the argument refusal; never names `idempotency_key`; the dead-letter branch with the marker before the return-to-pending branch with the backoff literal built from the constants |
| M-5 | Submit: the exact seven-parameter allow-list; both inserts in one function, the report first; outbox `user_id` from `p_user_id`; key built from the pre-picked id; returns the stored report; no `EXCEPTION WHEN` (a 23505 must reach the repository) |
| M-6 | The new `rate_limit_counters` comment says "pseudonym" and no longer says "personal data" or "unauthenticated"; the pre-guard, P-8, the post-condition and C-18 compare md5s computed from the real texts; the rollback rebuilds the 20261047 text byte for byte (read from 20261047 itself) |
| M-7 | Paste safety over all five files: ASCII, LF, no block comment, no backslash, comments in the header only and free of `;` and `'`, no `;` or `--` in a literal, no "into" in any literal or comment, "into" only as the two `INSERT INTO` keywords, never `SELECT` / `RETURNING ... INTO`, no meta-commands |
| M-8 | Pre-check: 9 rows, read-only, one `WITH ... SELECT`. Checker: 18 gate rows + 1 info (19), every column, every CHECK name and both FK names, INVOKER asserted. Rollback: the three refusals, the lock before the count, the four exact drops, no `CASCADE`, the comment restored after the drop |
| M-9 | Checker B: one read-only `SELECT` of 10 rows (here); its content pinned in `testAccountCleanupSql.test.ts` |
| M-10 | Negative controls: a planted unknown status or kind, a widened error shape, a nullable `user_id`, an extra column, an unnamed or `SET NULL` FK, `SECURITY DEFINER`, a missing `search_path`, a wider grant, a policy, a claim without `SKIP LOCKED`, a reaper that rewrites the key, a submit taking a status, "into" in a comment or literal, a backslash, a CR, a `CASCADE`, a missing drop and a skipped row number each fail their detector |

### 18.2 Repositories

| # | Asserts |
|---|---|
| I-1 | `createWithSupportEmail` calls `rpc('issue_report_submit')` once with exactly the seven keys in order; `p_user_id` is `input.userId` |
| I-2 | An injected `id`, `status`, `user_id`, `context` in the input never reaches the RPC payload |
| I-3 | Invalid input (bad uuid, NUL, over-long, bad page) returns `invalid_input` with zero RPC calls |
| I-4 to I-7 | 23505 on `issue_reports_reference_key`: retried with a fresh reference, up to 3 in total; a 23505 on an outbox constraint is not retried; any other error returns once; `reference_collision_exhausted` logged with ids only |
| I-8 | No log line holds the message or the page (sentinels) |
| O-1 | `claimDue` calls the claim RPC with runner, batch and kinds; a schema-failing row is dropped and logged by id |
| O-2 | Every `mark*` filters `id`, `claimed_by` and `status = 'processing'`, uses `{ count: 'exact' }`, no `.select()`, no `.or()`; count 0 gives `{ data: false }`; `markFailed` and `markRetry` clear the claim, `markSent` and `markSkipped` keep it |
| O-3 | An error code outside the column shape is **replaced** by `send_failed: other` and logged, and the write still happens (RC-8); the constants and `DEAD_LETTER_MARKER` are written verbatim |
| O-4 | `hasDue(kinds)` reads one explicit column, `limit 1`, no `.or()`, scoped to `pending` and the kinds (RC-1) |

### 18.3 Drain (`lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts`)

A small in-memory queue fake models the SQL: an atomic claim that takes only `pending`, due rows of the given kinds, marks them claimed and returns them (so a second concurrent claim gets a disjoint or empty batch, as `SKIP LOCKED` does), and the reaper's two branches.

| # | Asserts |
|---|---|
| **D-1** | **Two concurrent drains send once.** Three pending rows; `Promise.all([drain(), drain()])` with a transport mock that yields between calls. `sendEmail` is called exactly three times, once per row, each with `idempotencyKey` equal to that row's `issue-report:{id}`; every row ends `sent`; the two runs' `claimed` counts sum to 3 |
| **D-2** | **A reaped row is retried only with its key.** A row is claimed and its send never answers (the run is abandoned). After the lease, the reaper returns it to `pending`; the next drain sends it with the **same** `idempotencyKey` as the first attempt, and the key column never changed |
| D-3 | A `sent`, `failed` or `skipped` row is never claimed again |
| D-4 | At `MAX_ATTEMPTS`, the reaper dead-letters (`failed` + marker); a retryable send failure on the last attempt does the same; one `EMAIL_FAILED` audit entry |
| D-5 | Unset address with a due row: no claim call, `sendEmail` never called, the row stays `pending` with `attempts` 0, `configured 0`, `notConfigured 1`, one alert line with the code and not the value. The same for an invalid address, an address the allow-list refuses (RC-2) and an unset sender. **Empty queue (RC-1):** the same unset address with nothing due gives one info line, `notConfigured 0`, `configured 0`, no alert. A ready configuration gives `configured 1` |
| D-6 | `findByIdForUser` and `findUserIdentity` receive the claimed row's `report_id` / `user_id`; a report not found for that user is `skipped: report_missing` with no send (CO-5) |
| D-7 | Transport options exactly: `kind: 'transactional'`, `to` = the configured address alone, `replyTo` = the login email, `redactRecipientInLogs: true`, `timeoutMs`, the key, and no `ownerUserId` key at all |
| D-8 | No email: `email: null` sends, without `replyTo`, with the flag row. A `.invalid` placeholder email does the same, with the closed-account wording (RC-3) |
| D-9 | Each §11.4 mapping row, including `retryAfterSeconds` over the backoff, `retryAfterSeconds` above 900 capped at 900 (RC-5), and `invalid_idempotent_request` as final |
| D-10 | A lost compare-and-set is logged and counted `leaseLost`, and nothing else is written for that row |
| D-11 | A throw in one row leaves it `processing` and the next row is still sent |
| D-12 | Logs: no line holds the message, page, account email or support address (sentinels across D-1 to D-11) |
| D-13 | Audit: one `logAndFlush` call at the end with the `EMAILED` and `EMAIL_FAILED` entries in order and exactly the §17 details, `EMAIL_FAILED` with no `error_code` (RC-9); it never rejects the run |
| D-14 | The config reader does not import `supportContact.ts`, never reads the `support_email` setting, and has no default (source test). **Superseded by 1.3d (2026-12-02):** see that workplan §9.1 C-8 (the config reader is a pure function of the resolved setting, with a type-only import) and §9.2 D-14 (the drain calls `resolveSupportEmail` exactly once, before the due check and the claim) |
| D-15 | **Runtime callers (RC-6):** `drainIssueReportOutbox` is imported only by the cron route and `lib/admin/jobs/runQueueDrain.ts`; both routes export `maxDuration = 60`; the submit route and every fire-and-forget path never call it (source guard) |

### 18.4 Email template (`lib/email/templates/__tests__/issueReportSupport.test.ts`)

| # | Asserts |
|---|---|
| E-1 | Subject matches the fixed pattern with and without a hint; a message, page or email never reaches it |
| E-2 | Every row of §14.3 is present; `<script>`, `"`, `'`, `&` in the message, page and email come out escaped |
| E-3 | **EC-1:** a page holding U+0085, U+009B, U+2028, U+2029, U+202E, U+2066 and U+FEFF renders each as its `[U+XXXX]` marker, in the HTML and the text part, and the raw code point appears nowhere |
| E-4 | The message keeps its line breaks, sits in a `dir="auto"` isolate, and an U+202E inside it does not escape the isolate (the closing tag follows it) |
| E-5 | Platform branding: `businessName` is the platform name; no business name or logo is ever passed |
| E-6 | No link (`href`) anywhere in the email |
| E-7 | The no-email wording present only when the email is null, the closed-account wording only for a `.invalid` email (RC-3); the reply sentence present only when a usable email exists |
| E-8 | **Deterministic (RC-4):** two renders of the same input are byte-equal, HTML and text; no clock, random value or attempt number reaches the output |

### 18.5 Cron route, Jobs & queues, audit, guards

| # | Asserts |
|---|---|
| C-1 | No or wrong bearer: 401 and the drain never called; `CRON_SECRET` unset: 401 (fail closed), run with `VERCEL_ENV` set to `production` and to `preview` (RC-11), because the check allows local development when `VERCEL_ENV` is empty. That development case is an explicit expectation of its own |
| C-2 | Authorised: 200 with the counts; a drain throw is a 500 with no details |
| C-3 | Exports `runtime 'nodejs'`, `maxDuration 60`, and `GET` is wrapped by `withCronRunRecord('issue-reports', ...)` |
| C-4 | `bosCronJobs.test.ts` and `vercelCrons.test.ts` pass with the new job (schedule byte-equal, `maxDuration` equal, count keys legal, `addedOn` set) |
| J-1 | Drain now on `issue_report_outbox` calls `drainIssueReportOutbox` and returns the allow-listed counts |
| J-2 | The queue's figures: due, in progress, stuck, failed and dead-lettered by the marker, skipped, unrecognised statuses, all through the existing logic |
| J-3 | Retry and cancel patches, eligibility and the write bound for the new queue |
| A-1 | `eventAudience.test.ts`: 242 / 76 / 82 / 84 |
| G-1 | `authAccountRepository.callers.guard.test.ts` lists the drain as a caller; `platformBranding.test.ts` lists the template; `drain.source.guard.test.ts` allows the new import |
| G-2 | `catalogueDrift.guard.test.ts` passes with the new variable |

### 18.6 Route

The moved and re-asserted tests of §10.1 and §10.2, plus RC-10: each EC-1 range in `page` refused as a 400, and a Hebrew message holding an RLM still accepted; the route predicate and the email encoder read the same range table (source test).

Before handing over each sub-slice: the touched suites, `npm run lint:hooks`, and the typecheck for the touched files (checking the process did not die).

---

## 19. Staging Verification (CR-18)

Every step drains by hand: **Drain now** on Jobs & queues, or a `GET /api/cron/issue-reports` carrying the `CRON_SECRET` bearer, made by DevOps or the user. CR-18's "crons do not run on Staging" is the target state, not today's (RC-12 (a)): the deployment serving the Staging role today runs crons, so the scheduled run may drain a row first. **S-3 and S-5 therefore read the run records**, never only the live page. A "run record" is the counts of whichever run acted: the Drain now dialog and its "Drain now finished" log line (Drain now writes no cron run row), or the cron run row of a scheduled run or a bearer call (SA EC review, D-4).

| # | Check | Passes when |
|---|---|---|
| S-1 | Migrations A and B applied to the database serving the Staging role through the paste-and-check flow | Pre-check 9/9, checker A 18/18 + 1 info, checker B 10/10 |
| S-2 | The cron route on the Staging deployment | Without the bearer: 401. With it: 200 and zero counts. The bearer half is made by the user only, while the queue is empty (after step 2 and before step 3's report, or after every test row is `sent`) (SA EC review) |
| S-3 | The negative probe (§15.3 step 3) | From the run records: `configured 0`, `notConfigured 1`; the row `pending`, `attempts 0`; nothing sent. **Superseded by 1.3d:** it relies on the support variable being unset, a state that no longer exists; DevOps re-plans the negative probe (a refused address, or an unreadable setting) |
| S-4 | One report end to end after the variable is set | Exactly one email in the Staging test mailbox; subject is the reference (and hint); body rows as §14.3; Reply goes to the reporter's address. **Superseded by 1.3d:** there is no variable to set, and the address Staging sends to is the `support_email` setting on the Staging-role database, not a test mailbox, unless Barak decides otherwise (1.3d K-2) |
| S-5 | Two drains at once: Drain now and a bearer call started together, with two fresh reports queued | From the run records: two emails, not four; each row `attempts 1`. Submit the two reports just after a scheduled run and start the pair at once; if the scheduled run claimed both first (neither manual drain claimed a row), S-5 is "not probed", not passed: retry once, then rest on the Jest proof D-1 (§11.6) and record it so (SA EC review) |
| S-6 | The allow-list stops the send before any claim (RC-2) | Met by Environment Changes steps 4 and 5 in Branch A: the row waits `pending` with its attempts untouched and the run is amber (`notConfigured 1`, code `..._not_allowlisted`); the entry is added, Drain now, one email. No remove-and-restore cycle. In Branch B S-6 is not run live and rests on Jest: D-5 (a refused address claims nothing and leaves attempts untouched) and the `not_allowlisted` cases of the config tests (SA EC review). The failed-then-Retry path is proven in Jest (D-9, J-3). **Superseded by 1.3d:** it depends on steps 4 and 5 (the support variable and the Staging test mailbox), which are superseded; DevOps re-plans it |
| S-7 | Logs for the window | No line holds a message, a page, a login email or the full support address |

> **1.3d (2026-12-02): S-2 to S-7 are not cleared.** SA withdrew their clearance with that of Environment Changes steps 2 to 5 (1.3d SA RC-7). They return in DevOps' re-plan after 1.3d merges, with SA review. S-1 is unaffected.

S-3 to S-6 need a report on Staging, so the flag must be on there: **Barak approved this for 1.3c, Staging only (Q8)**, as §15.3 step 2.

Do not change `NEXT_PUBLIC_APP_URL` or `RESEND_FROM_EMAIL` on the Staging deployment while S-3 to S-6 have rows waiting or retrying: both are part of the payload under each row's key, and a change ends a retried row `failed` with `idempotency_conflict` (§15.3, task 16b); change them only with the queue empty, or Retry the failed rows afterwards.

---

## 20. Files to Create / Modify

| Sub-slice | File | Action | Reason |
|---|---|---|---|
| a | `supabase/migrations/20261139_issue_report_outbox.sql` | create | Migration A |
| a | `supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql` | create | Rollback A |
| a | `scripts/precheck-issue-report-outbox.sql` | create | Pre-check |
| a | `scripts/check-issue-report-outbox-migration.sql` | create | Checker A |
| a | `scripts/check-test-account-cleanup-issue-report-outbox-migration.sql` | create | Checker B |
| a | `supabase/migrations/__tests__/issue-report-outbox.migration.test.ts` | create | Text tests A + the shape of checker B |
| a | `lib/business-os/issue-reports/issueReportOutboxModel.ts` | create | Constants the text test pins (statuses, kinds, skip reasons, key prefix, both markers, error-code shape, the function bounds, the backoff) |
| a | `scripts/generate-test-account-cleanup-sql.ts` | modify | Step B extra, inbound link, migration constants |
| a | `supabase/migrations/20261140_operator_test_account_cleanup_issue_report_outbox.sql` | create (generated) | Migration B |
| a | `supabase/SQL Scripts/20261140_operator_test_account_cleanup_issue_report_outbox_rollback.sql` | create (generated) | Rollback B |
| a | `scripts/test-account-cleanup-check.sql`, `scripts/test-account-cleanup-delete.sql`, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts` | modify (generated) | Follow the plan |
| a | `scripts/__tests__/testAccountCleanupSql.test.ts`, `lib/business-os/purge/__tests__/no-deletion-paths.guard.test.ts`, `supabase/migrations/__tests__/business-os-credit-lots.migration.test.ts` | modify | Generation pins (§7.2) |
| a | `lib/business-os/purge/descriptors.ts`, `classification-baseline.json`, `descriptors.invariant.test.ts`, `exportClassification.test.ts`, `lib/business-os/businessOwnedTables.ts` | modify | Deletion and export (§8). `SchemaReconciler.test.ts` needs no change (§8) |
| a | `.gitattributes` | modify | LF lines for the five hand-written SQL files |
| b | `lib/repositories/IssueReportRepository.ts` (+ test), `lib/repositories/types.ts` (doc comment) | modify | `createWithSupportEmail`; `create` removed |
| b | `app/api/business-os/issue-reports/route.ts` (+ test), the shared EC-1 range module (+ test) | modify / create | Step 7; R-3 / R-24 moved; RC-10 |
| b | `lib/email/templates/issue-report-support.ts` (+ test) | create | The email |
| b | `lib/business-os/issue-reports/issueReportSupportConfig.ts` (+ test) | create | Address and sender readers, allow-list check (RC-2) |
| b | `lib/email/__tests__/platformBranding.test.ts` | modify | Allowed importer |
| b | `lib/admin/environment/catalogue.ts` (+ its tests if they count entries), `docs/feature_flags.md` | modify | The new variable |
| b | `scripts/check-test-account-cleanup-issue-report-outbox-migration.sql`, `scripts/__tests__/testAccountCleanupSql.test.ts` | modify | Task 11a: checker B row 10 ignores carriage returns |
| c | `lib/repositories/IssueReportOutboxRepository.ts` (+ test), `lib/repositories/index.ts`, `lib/repositories/types.ts` | create / modify | Outbox repository |
| c | `lib/business-os/issue-reports/issueReportOutboxDrain.ts` (+ test, + the D-15 source guard) | create | The runner |
| c | `lib/repositories/__tests__/authAccountRepository.callers.guard.test.ts`, `lib/repositories/AuthAccountRepository.ts` (header comment only) | modify | New caller of `findUserIdentity` |
| c | `app/api/cron/issue-reports/route.ts` (+ test) | create | The cron |
| c | `vercel.json`, `lib/cron/bosCronJobs.ts` (+ its tests) | modify | Schedule and registry |
| c | `lib/audit/events.ts`, `lib/audit/eventAudience.ts`, `lib/audit/__tests__/eventAudience.test.ts` | modify | Two events |
| c | `lib/cron/bosCronJobs.ts`, `lib/repositories/AdminJobsQueuesRepository.ts`, `lib/repositories/AdminQueueActionsRepository.ts`, `lib/admin/jobs/drainCounts.ts`, `runQueueDrain.ts`, `queueItemEligibility.ts`, `buildQueueItemsView.ts`, `app/admin/components/jobs/DrainNowDialog.tsx`, `CancelQueueItemDialog.tsx`, `RetryQueueItemDialog.tsx`, `QueueItemsPanel.tsx`, and their tests, with the four admin route tests (§13) | modify | Jobs & queues |
| c | this workplan ([Environment Changes](#environment-changes)), the requirement's slice row and Change History | modify | Records |

About 45 hand-written files plus 5 generated. No `console.*` is added; any touched file found with `console.*` calls is flagged to Barak with its count before it is converted (CLAUDE.md § Logging).

---

## 21. Risks

| # | Risk | Mitigation |
|---|---|---|
| K-1 | Another stream takes 20261139 / 20261140 or regenerates the cleanup function first | Re-checked at implementation; P-7 refuses a wrong predecessor; the later one rebases and re-chains |
| K-2 | An admin Retry of a dead-lettered row more than an hour after a send that actually landed sends a second copy | The copy goes to our own mailbox only; the Retry dialog says so; SA Q5 |
| K-3 | The login email changes between two attempts, so the same key carries a different payload | Resend refuses with `invalid_idempotent_request`; mapped to a final `failed` with a code, visible and retryable (§11.4) |
| K-4 | The support address is set on Staging to the production mailbox | §15.3 step 3 forbids it; the email shows the environment row |
| K-5 | Jobs & queues pins that count "five queues" in prose or copy | Dev greps every `five` / `5 queues` mention in the admin jobs files and their tests in 1.3c |
| K-7 | No per-account cap on support emails (Barak, Q10), so the submit limit is the only limit | Accepted for the MVP. The only limit is the 5 per hour + 20 per day submit limit; the email goes only to our own mailbox; a cap may be revisited once usage is seen |
| K-6 | The 1.4 acknowledgement needs the CHECK on `kind` widened and the submit function to enqueue a second row | Expected: 1.4 ships its own migration; the claim's `p_kinds` already lets the two kinds drain independently |

---

## 22. Out of Scope

| Item | Where |
|---|---|
| The customer acknowledgement (second `kind`) | 1.4 |
| The form, the entry point, the export module switch, the flag on Production, the pilot allow-list, the owner labels of the two events | 1.5 (the Staging flag moved to 1.3c, Q8) |
| The hourly and daily branches of the cron | 4.5, 2.5 |
| Any admin report page or link in the email | 2.4 |
| A per-account cap on support emails at dispatch | **Not built** (Barak, Q10: "as fewer limits as possible, this is still an MVP"); revisited once usage is seen |
| Team cc on the support email | 4.2 |

---

## 23. Open Questions for SA

**All answered.** SA ruled on every question in the [SA Workplan Review (1.3)](#sa-workplan-review-13); Barak decided the three left to him (Q1, Q8, Q10) in [Barak's Decisions](#baraks-decisions-2026-11-29). The questions stay below as asked.

| # | Question | Dev's recommendation |
|---|---|---|
| SA Q1 | The row asks for `SECURITY DEFINER` on the claim and the store-first function. The newest store-first and claim functions here (20261095) are `SECURITY INVOKER` with `service_role`-only EXECUTE, a ruled deviation (SA MX1A-6): the caller already holds the table grants, so DEFINER adds an elevated object without adding a capability. Keep DEFINER as written, or take INVOKER (a requirement wording change for BA, approved by Barak)? | Keep **DEFINER** as the approved row says, with all three lockdown parts and the post-condition. Switch only if SA prefers the INVOKER precedent and Barak approves the wording change |
| SA Q2 | `p_kinds` on the claim now, with one kind, so an unset destination never spends attempts and 1.4's acknowledgement is not held back by a missing support address? | Yes |
| SA Q3 | No separate dead-letter SQL function: the reaper's max branch and the runner's last-attempt failure both write the existing marker by compare-and-set | Yes |
| SA Q4 | Remove `IssueReportRepository.create`, so the only write path stores the report with its email row? | Yes, remove it in 1.3b |
| SA Q5 | Offer Retry on this queue's failed and dead-lettered rows (72 h window, as insights), knowing a retry past the one-hour key window can send a second copy to the support mailbox? | Yes: the copy is internal, and a stuck report is worse than a duplicate |
| SA Q6 | EC-1: encode in the email only (mandatory, planned), or also refuse C1, U+2028 / U+2029 and bidi controls in `page` at the route (`hasControlCharacter`)? | Encode in the email now; widening the route check is a one-line change Dev can add in 1.3b if SA wants defence in depth |
| SA Q7 | Phone-only flag on `email IS NULL` only, or also require `phone` set (adds `hasPhone` to `findUserIdentity`)? | `email IS NULL` only: the email says "may sign in by phone", which is true either way, and no phone data is read |
| SA Q8 | Staging verification needs reports on Staging, so the flag must be on there. 1.2b gave setting the flag on Staging to 1.5. May 1.3e set it on **Staging only** (DevOps, with a probe), so 1.3 can be signed off end to end? | Yes, Staging only; Production stays off until 1.5. Otherwise 1.3's S-3 to S-6 move to 1.5's sign-off |
| SA Q9 | `BOS_ISSUE_REPORT_EMAIL_FAILED` carries the owner's `userId`. Operator-only now, or leave owner visibility to the 1.5 labels item? | Leave it to 1.5 with `EMAILED`; both details hold only ids, the reference and codes |
| SA Q10 | 1.2 named "the outbound caps (1.3 on)" as the backstop for a fail-open limiter, but the 1.3 row has no cap. Add a per-account daily cap at dispatch (for example 20 sent support emails per account per UTC day, counted from terminal rows excluding the current one, over the cap left `pending` until the next day)? | Raise it to Barak as a scope question: it is not in the approved row, so it needs his yes. Dev would add it to 1.3d as one guardrail with two tests |
| SA Q11 | Batch 10, send timeout 4 s, backoff `min(900, 30 * 2^attempts)`: acceptable so the whole retry span stays inside the one-hour key window? | Yes |

**Open (1.3c), for SA and Barak:**

| # | Question | Dev's recommendation |
|---|---|---|
| Q12 (open) | **Retention of terminal outbox rows** (task 16c, QA 1.3a EC-3). Nothing prunes `sent` or `skipped` rows, so the table grows by one row per report forever and the 20261139 rollback is unavailable after the first send (§6.6). Keep every row, or prune terminal rows after a period? | Prune `sent` and `skipped` rows 90 days after `created_at`, in a later slice, as one bounded delete inside the existing `issue-reports` cron (no new job). Keep `failed` rows until an admin retries or cancels them. The record that a report reached support stays in `issue_reports` and the `BOS_ISSUE_REPORT_EMAILED` audit row, so the outbox row adds nothing after the key window. A delete path needs the no-deletion-paths guard entry and SA review, so it is not added here. Until decided, nothing is pruned |

---

## 24. Database Queries for the Main Session

**Answered** by the main session on 2026-11-29 (read-only, the development database); the results are recorded in §2.1 (RC-13): four columns as expected, 16 accounts, 0 without an email, 0 with a phone and no email. The queries stay below for re-use.

Read-only, counts and catalog facts only (env-change-protocol §4), each run through `begin read only; ...; commit;`.

**Q-1: the auth columns the phone-only check relies on.**

```sql
begin read only;
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'auth' and table_name = 'users'
  and column_name in ('email', 'phone', 'email_confirmed_at', 'phone_confirmed_at')
order by column_name;
commit;
```

Expected: four rows; `email` and `phone` nullable text-like types.

**Q-2: whether accounts without an email exist at all (counts only, no rows).**

```sql
begin read only;
select count(*) as total_accounts,
       count(*) filter (where email is null or email = '') as without_email,
       count(*) filter (where (email is null or email = '') and phone is not null and phone <> '') as without_email_with_phone
from auth.users;
commit;
```

This tells SA how real the phone-only path is today (SA Q7), with no personal data returned.

The pre-check (§6.3) and both checkers are run later, at apply time, by the main session or DO.

---

## 25. Task List

Ordered by Barak's three sub-slices; each ends at SA code review, QA, Barak's diff approval and RM.

**1.3a — Outbox storage** (branch `feature/bos-issue-reporting-1-3a`)
- ✅ 1. Re-checked migration numbers on `origin/main` and every remote branch after a fetch: nothing at 20261139 or above in `supabase/migrations/`. The `SQL Scripts/20261139_support_email_config.sql` seed script shares the number only (§2.1)
- ✅ 2. `issueReportOutboxModel.ts` constants
- ✅ 3. Migration A (INVOKER, Q1; FK names, RC-7), rollback, pre-check (9 rows), checker A (18 + 1), `.gitattributes`, text test
- ✅ 4. Generator change; regenerated (stamp `71c74095ae26b328`); checker B (10 rows); pins of §7.2
- ✅ 5. Descriptor, baseline, invariant, export totals, ownership registry (the reconciler needs no change)
- ✅ 6. Targeted tests; typecheck of touched files; hand over
- ✅ 7. Apply (main session / DO): pre-check, prove the checkers fail, Barak pastes A then B, checkers, advisors, record. 1.3a merged in PR #718 (`0798243e`); 20261139 and 20261140 applied to the development database. Checker B row 10 failed on that apply only because the paste stored CRLF in `prosrc`; task 11a makes the gate ignore carriage returns

**1.3b — Store-first write + email content and config** (old b + c; branch `feature/bos-issue-reporting-1-3b`)
- ✅ 8. `createWithSupportEmail`; `create` removed (SA Q4); repository tests I-1 to I-8. Calls `issue_report_submit` with the seven keys in parameter order, `.single()`, the row schema; the 23505 retry is unchanged and only for `issue_reports_reference_key` (a 23505 on any outbox key is not retried). The input schema also refuses NUL in the message and the page, so I-3's NUL case never reaches the RPC. `CreateIssueReportInput` doc comment updated
- ✅ 9. Route step 7; R-3, R-4, R-9, R-20, R-24, R-25 moved; §10.2 re-asserted; the EC-1 refusal in `page` with the shared range table (RC-10). The table is `lib/business-os/issue-reports/issueReportInvisibleCodePoints.ts` (pure, numeric ranges, no regex, no backslash); `issueReportSubmitBodySchema` refuses its code points in `page` only. The 1.2b unit test that accepted 128 in `page` now accepts 160 instead (128 to 159 are C1, refused by RC-10). Route tests: every range (ends and middle) a 400 with nothing counted or stored, each neighbour still a 201, a Hebrew message with an RLM a 201, and a source test that the route predicate and the email encoder import the same table
- ✅ 10. Config reader with the allow-list check (RC-2) and its tests; catalogue entry; feature flags doc row. `lib/business-os/issue-reports/issueReportSupportConfig.ts` (`supportEmailConfig()`): address unset, then shape (character loop, exactly one bare printable-ASCII address, not on `.invalid`), then `checkOutboundRecipients`, then `platformSenderAddress()`; `from` is `AgentPilot <sender>`. D-14 source test included (no import of `supportContact.ts` / `supportEmail.ts`, never names the `support_email` setting, no address literal, one literal `process.env` read inside the function)
- ✅ 11. Template with the §14.4 encoding, the RC-3 wording and the deterministic render (RC-4); E-1 to E-8; platform branding guard. `lib/email/templates/issue-report-support.ts` exports `renderIssueReportSupportEmail`, `buildIssueReportSupportSubject`, `formatIssueReportTime` and `issueReportAccountEmailState` (the drain in 1.3c sets `replyTo` only for `usable`). A malformed reference, hint or time throws a fixed error that carries no report value
- ✅ 11a. (carry-over from the 1.3a apply) Checker B row 10 compares `md5(replace(prosrc, chr(13), ''))` against the same `79331c2428909afa2acd9927d5c7f1f3` (the committed body is LF, so the hash is unchanged, recomputed by the pin), and its header says the gate ignores carriage returns and to paste from the PR's Raw view. The checker is hand-written, not generated, so only the pin in `scripts/__tests__/testAccountCleanupSql.test.ts` moved (with a non-vacuous CRLF control). Six older hand-written cleanup checkers still use the plain `md5(p.prosrc)` gate and were left alone: `check-test-account-cleanup-{account-closures, drop-data-exports, export-requests, issue-reports, meeting-links, meeting-replaces}-migration.sql`

**1.3c — Drain, cron, Jobs & queues, environment, sign-off** (old d + e; branch `feature/bos-issue-reporting-1-3c`)
- ✅ 12. `lib/repositories/IssueReportOutboxRepository.ts`: `claimDue`, `hasDue` (RC-1, two reads of `id` with `limit 1`, no `.or()`), `reapStale`, and `markSent` / `markRetry` / `markFailed` / `markSkipped`, each a compare-and-set on `id` + `claimed_by` + `status = 'processing'` with `{ count: 'exact' }` and no `.select()` (count 0 = `false`, lease lost; any other count = `count_unconfirmed` error). RC-8: a code that fails the column shape is replaced by `send_failed: other` and logged by length only; the write still happens. `markSent` and `markSkipped` keep the claim (RC-13). Zod row schema; constants from `issueReportOutboxModel.ts`, none redefined. Barrel export and `IssueReportOutboxRow` in `types.ts`. Tests O-1 to O-4 (38)
- ✅ 13. `lib/business-os/issue-reports/issueReportOutboxDrain.ts` (`drainIssueReportOutbox()`, no arguments): reap, config (no claim when not ready; alert only when `hasDue`), claim, per-row delivery keyed on the claimed row's `report_id` / `user_id` (CO-5), the §11.4 mapping (`classifyIssueReportSend`), the RC-5 cap (`issueReportRetryDelaySeconds`), one bounded `logAndFlush` at the end. Constants: lease 90, attempts 5, batch 10, timeout 4,000 ms. The drain and its test join the `authAccountRepository.callers.guard` allow-list; the repository header names the new caller. Tests D-1 to D-15 (49), with an in-memory queue modelling the claim, reaper and compare-and-set; D-15 also in `app/api/cron/__tests__/drainLeaseInvariant.guard.test.ts` (the sixth drain and cron route). **Deviation:** a failed claim rejects (`Issue report outbox claim failed`), so the run is recorded as failed instead of an empty success; the lead replies precedent returns zero. A failed due check while not configured is treated as "something may wait" (alert, `notConfigured 1`). D-14 for the drain checks the module names and that no address literal or `process.env` read exists; the `'support_email'` literal check stays with the config reader's own D-14 test, because in the drain that string is the outbox kind
- ✅ 14. `BOS_ISSUE_REPORT_EMAILED` (`info`) and `BOS_ISSUE_REPORT_EMAIL_FAILED` (`warning`) in `lib/audit/events.ts` with metadata, tagged `'bos'`; details `{ reference, outbox_id, kind, attempts }` only, no `error_code` (RC-9). Count pins taken from the current file: **240 → 242 registered, `bos` 74 → 76**, `shared` 82 and `agentspilot` 84 unchanged (the §17 numbers held; no other PR had moved them)
- ✅ 15. `app/api/cron/issue-reports/route.ts` (`runtime 'nodejs'`, `maxDuration 60`, `isAuthorizedCronRequest` first, `correlationId` child logger, counts at info with `durationMs`, fixed 500, `withCronRunRecord('issue-reports', runJob)`); `vercel.json` entry appended last; `bosCronJobs.ts`: `BosCronJobId` and `BosQueueId` gain the ids, the job entry (`EVERY_5`, `MAX_60`, ten counts including `configured`, `partlyDoneWhen` on `failed`, `deadLettered`, `notConfigured`, `addedOn: '2026-11-30'` with the file's "RM: set to the real merge day if it is later" note), and the sixth `BOS_QUEUES` row. Tests C-1 to C-3 (12, with `VERCEL_ENV` `production` and `preview` and the local-development expectation, RC-11); C-4: `bosCronJobs.test.ts` 23 → 24 jobs and 5 → 6 queues, `vercelCrons.test.ts` 24 → 25 entries with the new row
- ✅ 16. §13 registrations: `AdminJobsQueuesRepository` (`AdminQueueId`, spec with `claimCitation` `20261139_issue_report_outbox.sql:176-177`, item columns, `KIND_COLUMN`), `AdminQueueActionsRepository` (cancel and retry patches, table map), `drainCounts.ts`, `runQueueDrain.ts`, `queueItemEligibility.ts` (retry from `failed`, cancel from `pending` / `failed` / `processing` with no claim, `created_at` anchor, 72 h write bound), `buildQueueItemsView.ts` (ids and the kind label), the four dialogs and the panel (Retry copy states both directions of the key window and the conflict case, SA Q5), and the `jobs-queues` route header. Tests: every pinned list, J-1 (`runQueueDrain.test.ts`), J-2 (the figures suites iterate the new spec), J-3 (eligibility, both patches, the write bound, and the route S / N cells), plus the four admin route tests (RC-13): `drain/__tests__/route.test.ts`, `items/action/__tests__/route.test.ts`, `route.retry.test.ts`, `adminGate.writes.test.ts` (each now factory-mocks the sixth drain or seeds its rows). **K-5:** every "five" / "5 queues" / "four retryable" mention in the admin jobs files, their tests and the page copy pins was updated to six / five; mentions that count something else (the five service modules, the five routes with no `maxDuration`) were left. **Deviation:** the claim-citation test in `AdminJobsQueuesRepository.test.ts` now reads the predicate with the `due.` alias removed, because 20261139 qualifies its columns
- ✅ 16a. (QA 1.3a EC-2) The claim does not filter on attempts, so a `pending` row at or past the maximum (only reachable through an admin Retry of a dead letter, which keeps `attempts`) is claimed again. **Resolved on the failure path, not on claim:** the runner treats any try at or past `MAX_ATTEMPTS` as the last one, so a retryable failure (or a read error) writes the dead-letter marker and never goes back to `pending`. Dead-lettering on claim without sending was not chosen because it would break SA Q5 (a retried dead letter gets exactly one more try) and the Retry dialog's "If it fails again, it is closed as failed". Pinned in D-4: the reaper at the maximum, a retryable failure on the last attempt, a retried dead letter (attempts 5 → 6) failing again and never re-claimed, and the same row succeeding
- ✅ 16b. (QA 1.3b EC-B) Documented, no code change: the drain's header comment, §15.3 (after the step table) and §19 say that `NEXT_PUBLIC_APP_URL` (logo URL) and `RESEND_FROM_EMAIL` (From) are part of the payload under one key, so change them only while the queue is empty, or Retry the failed rows afterwards (a Retry past the key window sends a fresh copy). The `invalid_idempotent_request` mapping to `idempotency_conflict` is pinned in D-9
- ✅ 16c. (QA 1.3a EC-3) §6.6 "Rollback and retention": the 20261139 rollback is for a pre-send emergency only; after the first send, roll forward (revert the 1.3c PR so nothing drains; rows wait). The rollback file's header claimed a row always means a report still waiting, so its header comment now says the same as §6.6 (comment lines only, paste-safe; no SQL statement changed; the 20261139 text test passes 44 / 44). Retention is **open question Q12** in §23 for SA and Barak, with Dev's recommendation. No pruning code
- [ ] 17. DO writes [Environment Changes](#environment-changes) (RC-12); SA reviews it; then the DevOps steps of §15.3, the Staging flag among them (Q8), recorded there
- [ ] 18. Staging verification §19, recorded below
- [ ] 19. Requirement 1.3 row boxes ticked; Change History in the requirement and here

---

## Environment Changes

> **Superseded in part by slice 1.3d (2026-12-02); SA clearance withdrawn ([1.3d workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md), SA RC-7).** Barak reversed D-14: problem reports go to the `support_email` system setting, and `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` is removed from code and the catalogue and set nowhere. So **steps 3, 4 and 5**, the EC-1 gate's "support variable absent" clause, **EC-3 D-3**, the SA rulings that rely on the `..._unset` code, the further changes **E-1** and **E-7** where they name the support variable, and §19 **S-3, S-4 and S-6** are superseded; the text below is kept as the record. **SA has withdrawn the clearance of steps 2 to 5 and §19 S-2 to S-7** (see the note under "Cleared:" at the end of the SA review below). Step 1 (snapshot) may be redone by DO as part of the re-plan. DevOps re-plans the Staging window after 1.3d merges, under `env-change-protocol`, and the re-plan comes back to SA.
>
> **Fact, recorded by role:** step 2 (the flag) had **already been executed** on the production target (the Staging role) on 2026-12-01, before 1.3d; its 404 → 401 probe passed on build `2dd1186`. Until the re-plan is reviewed, do not take any further step of this window. Once 1.3d is deployed there, the flag being on means a stored report is sent to whatever the Staging-role database's `support_email` setting holds (subject to the recipient allow-list and the sender), which is open question K-2 for Barak.
>
> **What the re-plan must carry (1.3d SA RC-2, RC-6, K-2):**
> - Confirm, by role and without recording the value, that the settings table and the `support_email` row exist and are readable on **every database whose deployment runs this cron**, including the database the production role will use, **before** the release carrying 1.3d reaches it. If that cannot be done first, the resolver's error line on every run (every five minutes) is a known, recorded state, not a surprise.
> - State which address Staging sends to (Barak's choice under 1.3d K-2) and record his OK before any send.
> - The negative probe can no longer be "address unset": it becomes a refused address (`..._not_allowlisted`) or an unreadable setting (`..._unreadable`).
> - **Changing `support_email` (1.3d K-3):** change it only while this queue has no row between attempts. A row that ends `failed` with `idempotency_conflict` is recovered by restoring the previous value and Retrying, or by Retrying after the provider's key window; a Retry inside the window with the new value conflicts again.

**Status:** plan written by DO on 2026-12-01. **SA reviewed it on 2026-12-01: Approved with changes** (see [SA Review — Environment Changes (1.3c)](#sa-review--environment-changes-13c)); the changes are made in the text below and marked "(SA EC review)". The steps are cleared to run in order once the step 1 dashboard answers meet the gate in EC-1. 1.3a and 1.3b made no environment change. Written under `env-change-protocol`, following §15.3 and RC-12 (a) to (e), and the `vercel-ops` and `third-party-ops` (email) skills. Every environment is named by role; no value, address, ID or domain is recorded here, and none is to be added when the steps are executed.

### EC-0. Topology, tier and the rules every step keeps

- **Where (RC-12 (a)).** "The Staging role" in this section means **the production target of the web app project**, the deployment of `main` that serves the Staging role until a separate Production exists. It runs the crons (the `issue-reports` job every five minutes) and it is the deployment signed-in users reach. Its database is the one that serves the Staging role. The Preview and Development targets are **not** changed by any step here, and nothing here touches the separate Production environment.
- **Tier.** Every write step is **user-executes** (a variable on the production target is production tier in `env-change-protocol` §1, whatever role the target serves). DO plans, and reads the evidence it can reach (runtime logs of the exact deployment, read-only counts on the Staging-role database). The user, or the main session with the user, makes the dashboard changes, the redeploys, the test reports and the HTTP probes.
- **One change per step, each with its own redeploy and its own probe.** A saved variable reaches only deployments built after the save (`vercel-ops` §4), so every write step below ends with a dashboard **Redeploy** of the deployment that currently serves the target, and its probe runs only against the new deployment once it is READY. §15.3's outline had one redeploy (its step 6) behind two variable changes; this plan gives each change its own redeploy, so a failed probe names one change (see "Departures from the §15.3 outline" below).
- **Wait rule for every redeploy (`vercel-ops` §4 and §5).** The new deployment must be (1) created after the save time the user reports, (2) READY, (3) built from the same commit as the deployment it replaced, unless a newer merge to `main` has landed, in which case the newest one is the one that must be READY, and (4) aliased to the Staging-role domain. A deployment created before the save is never evidence. DO confirms (1) to (4) from the deployment record before any probe runs.
- **The scheduled run may act first (RC-12 (a)).** The cron runs on the same deployment every five minutes, so after any redeploy the scheduled run may drain a row before Drain now is pressed. Every probe therefore reads **both** places a run is recorded, and accepts the first run after the READY time, whichever it is:
  - a **scheduled** run writes a row in the Staging-role database's cron run table (job `issue-reports`) with its counts; so does a **bearer call** to the cron route (S-2, S-5), because the recorder records any production-runtime call carrying the right bearer, with a source other than the cron's own (SA EC review);
  - **Drain now** does **not** write a run row (the drain route never records a run of the scheduled job); its counts are in the Drain now dialog's result (`configured`, `notConfigured`, `sent`, ...) and in that route's "finished" log line.
- **Hold still during the window (§15.3 note, task 16b).** No one changes `NEXT_PUBLIC_APP_URL` or `RESEND_FROM_EMAIL` on the production target from step 1 until the last test row of this window, §19 S-5's included, is `sent` (SA EC review): both are part of each row's payload under its key, and a change ends a retried row `failed` (`idempotency_conflict`).
- **Test reports.** No screen submits a report until 1.5. A test report is made by the user, signed in on the Staging-role domain as the team's own test owner account (never a customer's), with one same-origin request from the browser's developer console:

  **File:** browser console on the Staging-role domain, signed in as the test owner account

  ```javascript
  fetch('/api/business-os/issue-reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Staging test report for 1.3c, step N', page: '/v2/business-os', categoryHint: 'bug' }),
  }).then((r) => r.status);
  ```

  `201` means stored. The account may submit **5 per hour and 20 per day**. With the SA rulings this window needs **three**: one at step 3 (it becomes the S-4 email at step 4 or 5) and two for §19 S-5; S-6 needs none (SA EC review). One account is enough; a `429` is not a failure, wait for the hour to pass. The user reports the status code only, never the reference with the account's details.
- **Evidence DO reads (rules (a) to (d) of `devops.md`).** Read-only counts on the Staging-role database: outbox rows by `status` and `attempts`, rows with a provider reference present (a count, never the reference), cron run rows for `issue-reports` and their `counts` keys. Runtime logs of the exact new deployment, as counts of these message classes in a window after its READY time: "Issue report support email is not configured; due reports wait in the outbox" with its `code` field, "Issue report support email sent", and the transport failure classes of `third-party-ops` email §4. Log lines are never copied: the send lines carry ids.

### EC-1. Snapshot (Read)

Taken by DO on 2026-12-01, about two minutes after the 1.3c deploy reported READY.

| Fact | Read |
|---|---|
| Deployment serving the Staging role | The production target's newest deployment is READY on `37af8df` (merge of #723, slice 1.3c), created by the merge, aliased to the Staging-role domain; READY at 20:51 UTC. The one before it was `06478e2` (#721). Read from the deployment record, not from `/api/version`: DO holds no HTTP client, so the main session confirms `/api/version` reports `37af8df` before step 2 |
| `issue-reports` cron runs recorded on the Staging-role database | 0 (none yet since the deploy) |
| `issue_report_outbox` on the Staging-role database | Table present; 0 rows |
| `issue_reports` on the Staging-role database | 0 rows |
| `RESEND_FROM_EMAIL` | Present on the production target only |
| `BUSINESS_OS_ISSUE_REPORTING_ENABLED`, `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL`, `EMAIL_RECIPIENT_ALLOWLIST`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL` | **Not read conclusively.** The env-list response for the web app project was cut to bound its size: 20 of its 70 entries came back with the name and the targets shortened, so absence from the readable 50 proves nothing. `CRON_SECRET` is known from an earlier names inventory to be on all three targets, and it was not among the readable entries, which confirms the cut |

**Owed before step 2 (the user, in the dashboard, names and targets only):** for each of the five names in the last row, on the **production target**: present yes / no, Git-branch scope, type, last-updated time. For `EMAIL_RECIPIENT_ALLOWLIST` also: (i) does the list already cover the Staging test mailbox, by an exact entry or by an `@domain` entry, yes / no; and (ii) its entry count as the admin Environment page shows it. The user never reads out a value. These answers choose the branch at step 4 and step 5.

**Gate before step 2 (SA EC review).** On the production target the answers must show: `BUSINESS_OS_ISSUE_REPORTING_ENABLED` absent; `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` absent; `RESEND_FROM_EMAIL`, `CRON_SECRET` and `NEXT_PUBLIC_APP_URL` present. If any answer differs, stop and return the plan to SA; do not adapt it in flight.

> **Superseded by 1.3d:** the "support variable absent" clause of this gate no longer applies; the variable is not read by any code.

### EC-2. Steps

#### Step 1: Snapshot

| Field | Value |
|---|---|
| What | Record the before-state (EC-1) and the owed dashboard answers |
| Where (by role) | Every target of the web app project; the Staging-role database |
| Tier | Read |
| When | After the 1.3c deploy is READY (it is: `37af8df`) |
| Before-state | EC-1 |
| Exact action | DO: deployment record and database counts (done). User: the five names on the production target, plus the two allow-list answers (owed) |
| How to undo | Nothing to undo |
| Probe | None needed; a read |
| Evidence | EC-1 |
| Executed by | DO (part read); user (owed answers) |
| Date | 2026-12-01 (DO part) |

#### Step 2: Turn the flag on, Staging role only (Q8)

| Field | Value |
|---|---|
| What | Add `BUSINESS_OS_ISSUE_REPORTING_ENABLED` with the value `true` to the **production target only** (no Git-branch scope), then redeploy |
| Where (by role) | Production target of the web app project, which serves the Staging role (EC-0). Preview and Development stay off; the separate Production stays off until 1.5 |
| Tier | Production or irreversible (user executes), per RC-12 (a) |
| When | After deploy (1.3c is live), after step 1 |
| Before-state | From step 1: whether the name exists on the production target (expected: absent). Probe before the change: without a session, `POST /api/business-os/issue-reports` answers **404** on the Staging-role domain. If it already answers 401, stop: the flag is on already, and step 1 is wrong |
| Exact action | Vercel dashboard, the web app project, Settings, Environment Variables: add the name, value `true`, environment Production only, save; note the save time. Then Deployments, the current production deployment, Redeploy. Wait per EC-0 |
| How to undo | Delete the variable from the production target, redeploy, wait per EC-0; the probe answers 404 again. This stops new reports only: the drain does not read the flag, so a row already stored is still sent once the support variable is set and allowed. To stop sending, undo step 4 (SA EC review) |
| Probe | The 1.2 RC-6 probe, by the main session or the user, against the Staging-role domain once the new deployment is READY and aliased: an unauthenticated `POST /api/business-os/issue-reports` with an empty JSON body. **Pass: 401.** It fails if the flag did not reach the deployment (404, because the route answers 404 before it reads the session), and it needs no secret. A 401 or 403 from a deployment-protection page is "not probed", not a pass |
| Evidence | *(to record: save time; new deployment's commit and READY time from DO; before 404, after 401)* |
| Executed by | User |
| Date | — |

> **Recorded 2026-12-02 (1.3d), by role:** this step was executed on the production target (Staging role) on 2026-12-01 and its 404 → 401 probe passed on build `2dd1186`. Its clearance is withdrawn by SA 1.3d RC-7 for anything further: no later step runs before DevOps' re-plan is reviewed. The Evidence row above is left for DO to complete from the deployment record.

#### Step 3: Negative probe, with the support address still unset

> **Superseded by 1.3d (2026-12-02):** the support variable no longer exists, so "unset" is not a state and the code `..._unset` is removed. Not to be run as written; DevOps re-plans the negative probe.

| Field | Value |
|---|---|
| What | No configuration change. One test report, then Drain now, to prove nothing is sent while the support variable is unset (§19 S-3) |
| Where (by role) | Staging role |
| Tier | Read (plus one test report) |
| When | After step 2's probe passed |
| Before-state | From step 1: `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` absent on the production target. Outbox rows: 0 (DO reads again just before) |
| Exact action | User: one test report (EC-0), status `201`. Then, signed in as an admin on the Staging-role domain, Jobs & queues, the issue report queue, Drain now; note the dialog's counts |
| How to undo | Nothing to undo. The row waits and is sent at step 5 (or by the scheduled run once the address is set and allowed); that is the S-4 email |
| Probe | Pass when **all** hold for the first run after the report (Drain now dialog or the scheduled run row, EC-0): `configured 0`, `notConfigured 1`; DO reads the row `pending` with `attempts 0`; the not-configured log line on that deployment carries the code `issue_report_support_address_unset`; 0 "Issue report support email sent" lines; nothing arrives in the test mailbox. It fails, and the steps stop, if any email was sent, if the row was claimed (`attempts` above 0), or if the code is anything else. With the address unset the code is always `..._unset`: the configuration checks the address, then the allow-list, then the sender, so this step says nothing about the sender. Any other code means the support variable is already on this deployment, contrary to step 1 (SA EC review) |
| Evidence | *(to record: report time; run counts and which run recorded them; row status and attempts; log class counts)* |
| Executed by | User (report, Drain now); DO (row, logs, run row) |
| Date | — |

#### Step 4: Set the support variable to the Staging test mailbox

> **Superseded by 1.3d (2026-12-02):** there is no support variable to set; the destination is the `support_email` setting on the Staging-role database. Not to be run as written.

| Field | Value |
|---|---|
| What | Add `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` with the Staging test mailbox (never the production support mailbox, CR-15) to the **production target only**, then redeploy |
| Where (by role) | Production target of the web app project (Staging role) |
| Tier | Production or irreversible (user executes) |
| When | After step 3 passed. The step 3 row is still `pending` |
| Before-state | Name absent on the production target (step 1); one row `pending`, `attempts 0`; the step 1 allow-list answers |
| Exact action | Dashboard, Environment Variables: add the name with one bare address (no display name, no separator, no spaces), environment Production only, save; note the save time. Redeploy the current production deployment; wait per EC-0. Then Drain now |
| How to undo | Delete the variable from the production target, redeploy, wait. Any `pending` row waits again (`notConfigured 1`); no data is touched |
| Probe | **Branch A, the usual case: the list variable is present on the target and does not yet cover the test mailbox.** Pass: the first run after READY shows `configured 0`, `notConfigured 1`, the row still `pending` with `attempts 0`, nothing sent, **and the not-configured log line's code has changed from `issue_report_support_address_unset` to `issue_report_support_address_not_allowlisted`**. That change is what proves the variable reached the deployment and parsed: it fails if the code stays `..._unset` (did not reach) or reads `..._address_invalid` (wrong shape). This is also the refusal half of §19 S-6 (RC-2), with the attempts untouched. **Branch B: the list already covers the test mailbox, or the list variable is absent on the production target.** The address passes at once, so the probe is step 5's probe, run now; step 5 is then skipped and recorded as "not needed". §19 S-6 is not run live in Branch B and rests on the Jest proofs (D-5 and the config tests; SA EC review, ruling on open point 1); no allow-list entry is added, removed or edited |
| Evidence | *(to record: save time; new deployment's commit and READY time; run counts; row state; log code counts)* |
| Executed by | User (dashboard, redeploy, Drain now); DO (deployment, row, logs) |
| Date | — |

#### Step 5: Add the Staging test mailbox to the recipient allow-list (Branch A only)

> **Superseded by 1.3d (2026-12-02):** it follows step 4 and its probe reads the step 4 code change. Which address the allow-list must admit now depends on Barak's K-2 choice. Not to be run as written; DevOps re-plans it.

| Field | Value |
|---|---|
| What | Append **one exact-address entry**, the Staging test mailbox, to `EMAIL_RECIPIENT_ALLOWLIST` on the production target, keeping every existing entry, then redeploy |
| Where (by role) | Production target of the web app project (Staging role) |
| Tier | Production or irreversible (user executes) |
| When | After step 4's Branch A probe passed |
| Before-state | The list variable present on the target, not covering the test mailbox (step 1); its entry count on the admin Environment page; the step 3 row `pending`, `attempts 0`, code `..._not_allowlisted` |
| Exact action | Dashboard, Environment Variables, edit `EMAIL_RECIPIENT_ALLOWLIST` on the production target: add the address as one more entry (comma separated), change nothing else, save; note the save time. Redeploy; wait per EC-0. Then Drain now |
| How to undo | Edit the list back to its prior entries (remove only the added entry), redeploy, wait. Rows wait again with the code `..._not_allowlisted` |
| Probe | This is §15.3 step 7 and §19 S-4. Pass when **all** hold: the first run after READY shows `configured 1` and `sent 1`; DO reads the row `sent`, `attempts 1`, a provider reference present (count only); 1 "Issue report support email sent" line and 0 transport failure classes on that deployment; the user reports **exactly one** email in the Staging test mailbox, subject the reference and hint only, body rows as §14.3, Reply going to the test owner account's address; and the admin Environment page's entry count for the list is **the before count plus one** (a count lower than that means an existing entry was lost in the edit: restore it at once). It fails if the address did not reach the deployment (the code stays `..._not_allowlisted`, nothing sent), and it fails if the code becomes `issue_report_sender_unset` (the sender variable is not on this deployment: this is the first step at which the sender is checked; the same failure applies to step 4 in Branch B) (SA EC review). With step 4's refusal, this step is §19 S-6 in full: refusal with attempts untouched, then the list restored and one email; no remove-and-restore cycle is run (SA EC review) |
| Evidence | *(to record: save time; deployment; run counts; row state; one email yes / no; entry count before and after)* |
| Executed by | User (dashboard, redeploy, Drain now, mailbox); DO (deployment, row, logs) |
| Date | — |

#### Step 6: Production support address (not planned now)

Per RC-12 (e), this step waits for a separate Production environment or for 1.5's release, whichever comes first, and is planned then, with SA review. Per RC-12 (d), its probe will be stated honestly: `configured 1` with the queue empty proves the variable and the sender parse and pass the recipient check in the deployed build; it does **not** prove delivery, which the first real report in 1.5 does.

#### Step 7: Record

Each executed step's Evidence, Executed by and Date are filled in above, by role, with no values; §19 S-1 to S-7 are recorded under task 18.

**End state (SA EC review).** After the window the flag, the support variable (the Staging test mailbox) and any allow-list entry added at step 5 **stay** on the production target, per Q8 ("Yes, Staging only"): the Staging role keeps a working report path until 1.5. They are revisited when a separate Production exists or at 1.5's release, with step 6.

### EC-3. Departures from the §15.3 outline (for SA)

| # | Outline | This plan | Why |
|---|---|---|---|
| D-1 | Step 2 (flag) had no redeploy | Step 2 ends with a redeploy | The flag is read from the environment of the running deployment; saving it changes nothing until a new deployment is built (`vercel-ops` §4), and the 404 to 401 probe would fail for that reason alone |
| D-2 | Steps 4 and 5 had no probe and shared one redeploy (step 6), checked once at step 7 | Each has its own redeploy and probe | `env-change-protocol` §3.2: never two changes behind one check. A failed send after a shared redeploy could not say which variable did not land |
| D-3 | Allow-list (4) before the support variable (5) | Support variable first (step 4), then the allow-list (step 5) | In this order each step has a probe that can fail: the not-configured code moves from `..._unset` to `..._not_allowlisted` when the variable lands, and the send happens only when the list lands. In the outline's order, adding the list first has no effect anything in this slice can observe, so that step's only probe would be the entry count. Nothing is sent in the interim either way |
| *(D-3 superseded by 1.3d: there is no support variable step, so the order and its `..._unset` → `..._not_allowlisted` probe no longer apply)* | | | |
| D-4 | "The run record" shows the Drain now counts | Read the Drain now dialog **or** the scheduled run row, whichever ran first | Drain now never writes a run row of the scheduled job (by design, so a dead cron still shows dead); only the scheduled run (or a bearer call) does |

### EC-4. Open points for SA

1. **Branch B at step 4.** If step 1 shows the list variable absent on the production target, adding it at step 5 would not be "one more entry": it would switch the recipient check on for every email that deployment sends (with only the test mailbox listed, nobody else would be mailed). That is a different, wider change and is **not** in this plan. In Branch B step 5 is skipped, and §19 S-6 (remove the test mailbox from the list) cannot run as written; it needs a ruling (for example, S-6 rests on the Jest proofs D-9 and J-3 plus step 4's Branch A refusal, or it is moved to a target where the check is always on). Likewise, if the list covers the test mailbox through an `@domain` entry, removing that entry for S-6 would stop all mail to that domain from the Staging role during the check.
2. **S-2 and S-5 need the cron bearer**, a secret: the user makes those calls, never DO, and the main session never holds the secret either.
3. **Report budget.** Steps 3 to 5 plus S-5 and S-6 need about six test reports against a limit of 5 per hour per account (EC-0).

### SA Review — Environment Changes (1.3c)

**Reviewed by SA — 2026-12-01**, against `origin/main` `37af8df` (the deployed commit), §15.3 with RC-12 (a) to (e), §19, Q8 and `env-change-protocol`.
**Status:** ✅ Approved with changes. The changes are small and SA made them in the text above, each marked "(SA EC review)". No second review is needed unless the EC-1 gate fails or a step's probe fails.

#### Claims checked in the code

| Claim | Verdict |
|---|---|
| Drain now writes no cron run row | ✅ The admin drain route calls the drain in process and logs "Drain now finished" with the counts; it never goes through the run recorder. The dialog lists `configured` and `notConfigured` for this queue |
| Only a scheduled run writes a run row | ⚠️ Corrected: the recorder records any production-runtime call carrying the right bearer, so the S-2 and S-5 bearer calls write a run row too (marked under the source "other"). EC-0 and §19 amended |
| The not-configured codes | ✅ `..._unset`, `..._invalid`, `..._not_allowlisted`, `issue_report_sender_unset`, checked in that order: address, shape, allow-list, sender. The alert line fires only when a row is due (RC-1) |
| Step 3's "`..._sender_unset` means the sender did not reach" | ❌ Corrected: with the address unset the code is always `..._unset`, so step 3 cannot see the sender. The first step that can is step 5 (Branch A) or step 4 (Branch B); the failure case moved there |
| The allow-list on the production target | ✅ The guard is on off-production, or on production only when the variable is **present** (even empty, which then allows nobody). Absent on production: the guard is off and any address passes. So open point 1 is real |
| 5 per hour, 20 per day per account; the hourly window is counted first | ✅ |
| Flag off gives 404 before the session is read; flag on and no session gives 401 before the body is read | ✅ So the step 2 probe with an empty body can fail and needs no secret. Middleware does not intercept API routes |
| The console test body | ✅ `message` (10 to 5,000 after trim), `page` starting with `/`, `categoryHint` one of the three hints; strict, no other key |

#### Rulings on the departures

- **D-1 (redeploy after the flag save): approved.** A saved variable reaches only deployments built after the save; without the redeploy the 404 to 401 probe would fail for the wrong reason.
- **D-2 (each change its own redeploy and probe): approved.** This is RC-12 (b) and `env-change-protocol` §3 step 2.
- **D-3 (support variable first, allow-list entry second): approved.** In this order both steps have a probe that can fail (the code moves `..._unset` → `..._not_allowlisted`, then one email). In the outline's order the allow-list step had no observable effect. Nothing is sent in the interim either way, and step 4's refusal is the live half of S-6.
- **D-4 (the run record): approved, widened.** A "run record" is whichever run acted first: the Drain now dialog and its log line, or a cron run row (scheduled **or** bearer call). §19's lead, S-3 and §15.3 step 3 amended to say so.

#### Rulings on the open points

1. **Branch B: approved as written, with S-6 resolved.** Adding `EMAIL_RECIPIENT_ALLOWLIST` where it is absent is out of scope for 1.3c: it switches the recipient guard on for all mail from that deployment, which is a separate change needing its own plan and Barak's decision. Likewise no `@domain` entry is ever removed, and an existing exact entry is not removed for S-6. **S-6 in Branch A is met by steps 4 and 5** (refusal with attempts untouched, then the entry added and one email), so no remove-and-restore cycle runs in either branch. **In Branch B S-6 is not run live** and rests on Jest D-5 and the config tests' `not_allowlisted` cases; it is recorded as "Jest only (Branch B)". §19 S-6 amended.
2. **CRON_SECRET: agreed.** Only the user makes the bearer half of S-2 and the bearer call of S-5, from their own machine; neither DO nor the main session holds the secret, and the user reports status and counts only. The unauthenticated half of S-2 (expect 401) needs no secret and any party may make it. S-2's bearer half runs while the queue is empty (§19 S-2 amended).
3. **Report budget: one account, paced.** With the S-6 ruling the window needs three reports (step 3, then two for S-5), under the hourly limit of five. No second test account. A `429` means wait, not fail (EC-0 amended).

#### Further changes SA made

| # | Where | Change |
|---|---|---|
| E-1 | EC-1 | A gate before step 2: flag and support variable absent, sender, cron secret and app URL present on the production target; anything else stops the plan and returns it to SA |
| E-2 | Step 2 undo | States that removing the flag stops new reports only; the drain does not read the flag, so undoing step 4 is what stops sends |
| E-3 | Step 3 probe | The sender claim corrected (see above) |
| E-4 | Steps 4 and 5 | `issue_report_sender_unset` is a failure at the first step that checks the sender |
| E-5 | EC-0 | The hold-still rule on the two payload variables runs until the S-5 rows are `sent` too |
| E-6 | §19 S-5 | Submit the two reports just after a scheduled run; if the scheduled run claimed both, S-5 is "not probed": retry once, then rest on Jest D-1 |
| E-7 | Step 7 | The end state, per Q8: the flag, the support variable (test mailbox) and any added entry stay on the production target until a separate Production exists or 1.5, with step 6 |

*1.3d (2026-12-02): E-1's "support variable absent" clause and E-7's "support variable (test mailbox)" are superseded; the variable no longer exists. The ruling on D-3 and the step 3 sender ruling rely on the removed `..._unset` code and are history.*

Other checks, no change needed: every write step is user-executes (RC-12 (a)); one change per step with before-state, undo and a probe that names the deployment by the EC-0 wait rule; order is after deploy; every step has an undo and no undo touches data; step 6 is deferred and stated per RC-12 (d) and (e); no value, address, ID or domain is in the text. Expect the not-configured alert line every five minutes between step 3 and the send at step 4 or 5, and the queue amber on Jobs & queues: keep that gap short.

**Cleared:** steps 1 to 5 and §19 S-2 to S-7, for the user to execute in order once the EC-1 gate is met. Step 6 is not cleared.

> **Clearance withdrawn, 2026-12-02 (SA, 1.3d RC-7).** SA withdraws the clearance of **steps 2 to 5 and §19 S-2 to S-7**. Step 2 is not changed by 1.3d, but must not be relied on or extended before the re-plan: once 1.3d is deployed, the flag turns on sending to whatever the Staging-role database's setting holds (1.3d K-2). Step 2 had already been executed on 2026-12-01 (see the note under step 2). Step 1 may be redone by DO as part of the re-plan. The re-plan comes back to SA under `env-change-protocol`.

---

## SA Review Notes

### SA Workplan Review (1.3)

**Reviewed by SA — 2026-11-29**
**Status:** ✅ Approved with changes (RC-1 to RC-13 below). Reviewed against `origin/main` `9ba7a890` (#715 merged), so the planned-against tree equals `main` for every file this plan touches. The design is sound and the changes do not alter it: they close an alert-noise gap, two delivery-correctness gaps and the environment plan. Dev makes them in this plan; SA checks them at code review and does not need a second plan review, **except** the `## Environment changes` section (RC-12), which SA reviews before 1.3e executes anything.

#### Claims checked in code

| Claim | Result |
|---|---|
| Migration numbers 20261139 / 20261140 free | ✅ `origin/main` ends at 20261138; no remote branch (562 scanned) holds 20261139 or higher. Task 1 still re-checks |
| Lead replies is the precedent | ✅ 20260914: the five statuses, `kind`, DEFINER claim and reaper, the marker, lease 90, `maxDuration` 60, every 5 minutes. Differences the plan takes on purpose: 5 attempts (lead: 3), batch 10 (lead: 25), backoff `least(900, 30 * 2^n)` (lead: `least(3600, 60 * 2^n)`), and a `kinds` filter the lead claim does not have |
| Jobs & queues registration points | ✅ 13 source files carry per-queue records: the 9 under `lib/` the plan lists plus the 4 dialogs. The two admin routes take their Zod enums from `DRAIN_QUEUE_IDS` / `QUEUE_ITEM_QUEUE_IDS`, so their source needs no edit, but their tests name queue ids: add `drain/__tests__/route.test.ts`, `items/action/__tests__/route.test.ts`, `route.retry.test.ts` and `app/api/admin/__tests__/adminGate.writes.test.ts` to §13. 18 test files name a queue id in all. `STUCK_AFTER_SECONDS = 90 + 10 * 60` ✅ |
| Crons declared in `vercel.json` + `bosCronJobs.ts` | ✅ 24 entries, no `vercel.ts`; `BosCronJobId`, `EVERY_5`, `MAX_60`, `drainsQueue`, `partlyDoneWhen`, `addedOn` as described |
| `isAuthorizedCronRequest`, `withCronRunRecord` | ✅ Fail closed, constant-time compare. It has a local-development bypass (no `VERCEL_ENV`), which C-1 must account for (RC-11). `withCronRunRecord(id, runJob)` ✅ |
| emailTransport | ✅ `kind: 'transactional'`, `replyTo`, `redactRecipientInLogs`, `idempotencyKey` (Resend only, no fallback once keyed, refused on a production deployment without Resend), `timeoutMs` (1 to 300,000), `providerErrorCode`, `retryAfterSeconds`, `providerMessageId`, `blocked`. The recipient guard runs before any transport; `platformSenderAddress()` returns `undefined` when unset or malformed |
| `findUserIdentity` | ✅ `email: null` for a missing or empty email; `data: null` on 404 |
| Generator G-10 / G-18 | ✅ `issue_reports` is in `FULL_REMOVAL_EXTRAS` with the export-jobs child-before-parent precedent beside it; `INBOUND_FOREIGN_KEYS` is keyed by **constraint name** (RC-7); live stamp `e3796cce5c2b37a7` |
| Purge / export totals | ✅ Today 168 = 39 + 0 + 129; after the new exclude, 169 = 39 + 0 + 130. Baseline `count` 168 |
| Audit pins | ✅ 240 / 74 / 82 / 84 today |
| 20261095 is INVOKER | ✅ The header records it as a ruled deviation from the skill |

**Live auth facts** (main session, 2026-11-29, read-only, the development database): `auth.users.email` varchar nullable, `phone` text nullable, `email_confirmed_at` and `phone_confirmed_at` present; 16 accounts, 0 without an email, 0 with a phone and no email. §24 is answered: record this in §2.1 and drop "before 1.3c starts".

#### Rulings on the open questions

| # | Ruling | Why |
|---|---|---|
| Q1 | **INVOKER is better. SA recommends it**, which needs a requirement wording change (BA drafts, Barak approves) to CR-5, SR-4 and the 1.3 row: "fixed `search_path`; EXECUTE revoked from PUBLIC, anon and authenticated and granted to `service_role` only; `SECURITY INVOKER` (the 20261095 precedent)". If Barak keeps DEFINER, the plan as written is acceptable | The only caller is `service_role`, which already holds every table grant the three functions use, so DEFINER adds owner rights and no capability. It matters most for `issue_report_submit`, which takes a caller-supplied `p_user_id`: under DEFINER the EXECUTE lockdown is the only lock, under INVOKER a mistaken EXECUTE grant still meets a table with no client grant and no policy, so there are two locks. Either way the post-condition, C-14 to C-16 and M-3 assert the mode actually chosen, and the fixed `search_path` and the REVOKE stay. **Decide before 1.3a** |
| Q2 | ✅ Yes, `p_kinds` now | One lockdown instead of two, and 1.4's acknowledgement is not held back by a missing support address. Refuse a NULL or empty array (planned) |
| Q3 | ✅ No separate dead-letter function | Both dead-letter writes use the existing marker by compare-and-set; a third elevated object adds no guarantee |
| Q4 | ✅ Remove `IssueReportRepository.create` in 1.3b | Verified: its only caller is the route. Update the `CreateIssueReportInput` doc comment in `types.ts` |
| Q5 | ✅ Offer Retry (72 h, as insight actions), with RC-6 and honest dialog copy | The duplicate lands only in our own mailbox, and a stuck report is worse. The existing retry patch keeps `attempts`, so a retried dead letter gets exactly one more try. Copy states both directions: within an hour of a send that landed, the key stops a second copy; later, a second copy may arrive. A row failed with `idempotency_conflict` gets the same conflict again while Resend still holds the key, so the dialog or the runbook says so |
| Q6 | **Both**: encode in the email (as planned) **and** refuse those code points in `page` at the route (RC-10) | A real `location.pathname` never holds them, so refusing costs no real user. The page also travels later (2.4 admin screen, M4 technical context), so it should be stopped at the door, not only at one exit |
| Q7 | ✅ `email IS NULL` only; no phone read | The live data has no such account, and the email needs the flag, not the phone number. Wording: "No email address on record. Reply by email is not possible; reach the customer in the app." (drop the guess "may sign in by phone"). Extended by RC-3 for closed accounts |
| Q8 | **Barak's scope.** Architectural opinion: yes, Staging only, as a separate DevOps step (RC-12 c) | It is the only way to meet CR-18 end to end inside 1.3. Risk is low: no UI reaches the route until 1.5 and the email goes to the test mailbox. But read RC-12 (a): the deployment that serves the Staging role today is the one signed-in users reach, so this is a user-executes step. If declined, S-3 to S-6 move to 1.5's sign-off and 1.3 closes on the Jest proofs plus S-1, S-2 and S-7 |
| Q9 | **Drop `error_code` from `BOS_ISSUE_REPORT_EMAIL_FAILED` details now** (RC-9); owner labels stay with 1.5 | The owner read path returns unlabelled rows with their details as stored, so a delivery code would reach the owner. The code stays on the outbox row, which admins read on Jobs & queues. 1.5 must add both events to `OWNER_EVENT_LABELS`, with `EMAIL_FAILED` in `OWNER_NEUTRAL_EVENTS`, before the flag is on where a customer can submit |
| Q10 | **Barak's scope.** Architectural opinion: add it | SA's own 1.2 rulings (Q3 (a) and the fail-open row) named "the outbound caps (1.3 on)" as the backstop, so without a cap that ruling rests on nothing. Shape, if taken: enforced at the choke point (skill Step 6), counting the account's prior `sent` rows in the UTC day and excluding the current row, and it must neither spend attempts nor lose the report. SA prefers putting it **in the claim SQL** (over-cap rows are simply not claimed until the next UTC day), which keeps it atomic and spends nothing. That changes migration A, so **decide before 1.3a** |
| Q11 | ✅ Batch 10, timeout 4 s, 5 attempts, lease 90 s, `maxDuration` 60, backoff `least(900, 30 * 2^attempts)`, with RC-5 | 10 × 4 s = 40 s plus per-row reads stays inside 60 s; the lease is above both 60 s runners (RC-6) |

#### The specific points asked

| Point | Ruling |
|---|---|
| No owner text in the outbox; report deleted or account purged between enqueue and send | ✅ Approved. A report deleted before the claim takes its outbox row with it (CASCADE), so nothing is claimed. Deleted after the claim: the terminal compare-and-set counts 0, logged as lease lost ("lease lost or row removed"), and at most one email about a just-deleted report reaches our own mailbox, with no customer effect. Login hard-deleted: both rows cascade. Test-account delete or anonymise: step B removes the outbox, then the report. Business Reset or Purge: `never`, so the email still goes (intended: support is still owed it). Account closed but not yet removed: RC-3. Reading at send time also means the payload must not drift between attempts: RC-4 |
| `error_message` shape CHECK | ✅ Approved, as a bracket expression with no backslash (`^[a-z0-9 _:.-]{1,120}$`). M-1 also pins the reaper's `reaped: lease expired`. RC-8: a code that fails the shape is replaced, never refused |
| Idempotency-key CHECK | ✅ Approved. The UNIQUE is redundant beside the PK and the CHECK, but OQ-S5 names it, so it stays. Verified: the admin retry and cancel patches write only status, claim and `next_attempt_at` (cancel: status and `skip_reason`), never the key |
| Compare-and-set with `{ count: 'exact' }`, no `.select()` / `.or()` | ✅ Approved. It matches supabase-ops §7 and the entitlements precedent. Filter `id`, `claimed_by` and `status = 'processing'`; `markFailed` and `markRetry` clear the claim |
| No send while the address is unset, blank or invalid; the allow-list | ✅ Unset or blank: claim nothing (planned), quieter per RC-1. Invalid: exactly one bare address (no display name, no separator, no whitespace inside, not on the reserved `.invalid` domain). **Allow-list:** the recipient guard is on for every non-production deployment, and on the production target whenever the allow-list variable is present, so it can apply to Staging. RC-2 checks it before any claim, so rows wait instead of failing |

#### Required changes

1. **RC-1 — Report "not configured" only when something waits** (§11.2, §11.5, §12, D-5). Add an ⟨unscoped-by-design⟩ `hasDue(kinds)` to the outbox repository (`limit 1`, explicit column, no `.or()`). Not configured with nothing due: one info line, `notConfigured: 0`, green run. Not configured with a due row: the error line with `alert: true`, `notConfigured: 1`, amber. Add a count `configured` (1 or 0) on every run, which never colours the job, so §15.3 can probe the configuration while the queue is empty. Why: 1.3d schedules the cron while the variable stays unset until 1.3e or 1.5. As planned that is an alert every 5 minutes and a permanently amber job, an alarm everyone learns to ignore. D-5 gains the empty-queue case — Priority: High
2. **RC-2 — Allow-list in the configuration check** (§11.5, §15.1, §19 S-6). `supportEmailConfig()` also runs `checkOutboundRecipients([address])` (pure, the same function the transport calls). Refused: `{ ok: false, code: 'issue_report_support_address_not_allowlisted' }`, so rows wait with their attempts untouched. Keep `blocked` → `failed` (§11.4) as the backstop, with a comment citing why it departs from the transport header's "close it as skipped" (a failed row can be retried). S-6 becomes: remove the test mailbox from the list, see the rows wait and the run amber, restore it, Drain now, one email. The failed-then-Retry path is proven by D-9 and J-3 in Jest — Priority: High
3. **RC-3 — A closed account's placeholder email counts as no email** (§11.3, §14.6, D-8, E-7). When the identity email is on the `.invalid` domain (`isInvalidDomainRecipient`), set no `replyTo` and show "Account closed, or no email address on record". Otherwise Reply would go to a dead placeholder — Priority: Medium
4. **RC-4 — Deterministic payload per row** (§14, E-8 new). Resend compares the payload under a repeated key, so any byte that varies between attempts turns a safe retry into `invalid_idempotent_request`. The render is a pure function of the stored report, the identity email and the configuration: no clock, no random, no attempt number, `text` passed explicitly (planned). E-8: two renders of the same input are byte-equal, HTML and text — Priority: High
5. **RC-5 — Keep the retry span honest** (§11.1, §11.4). Cap the `retryAfterSeconds` contribution at 900 s, the backoff ceiling. Restate the arithmetic in §11.1. On the normal failure path the attempts run at about 0, 5, 10, 15 and 25 minutes on the 5-minute cadence. If every attempt crashes (lease 90 s, reap on the next run, backoff, claim on the run after), the last starts about 55 minutes after the first. Both are inside the hour; beyond it is Q5's internal duplicate — Priority: Medium
6. **RC-6 — Pin the drain's runtime callers** (§11, §18.3 D-15 new). A source guard: `drainIssueReportOutbox` is imported only by the cron route and `lib/admin/jobs/runQueueDrain.ts`; both routes export `maxDuration = 60`; the submit route and every fire-and-forget path never call it. The reaper and Retry are safe only while every runner is provably dead when the 90 s lease ends. The lead-replies retry hold exists for exactly that, and the export worker pins its single caller the same way — Priority: High
7. **RC-7 — Name and pin both foreign keys** (§4.2, §6.1, C-9, M-2, §7.2). G-18 and `INBOUND_FOREIGN_KEYS` match by constraint name. Name them explicitly in the migration (`issue_report_outbox_report_id_fkey`, `issue_report_outbox_user_id_fkey`), assert the names in C-9 and M-2, and in the 20261140 describe block assert that the generator's entry equals the migration's name — Priority: Medium
8. **RC-8 — A bad error code never blocks a terminal write** (§9.2, O-3). When a code fails the shape (for example an unexpected provider name), the repository writes a fixed fallback such as `send_failed: other` and logs the refusal. It does not refuse the write: a refused write leaves the row `processing` until the reaper returns it, which means one more send. Only the module's constants and `DEAD_LETTER_MARKER` are written verbatim — Priority: Medium
9. **RC-9 — `EMAIL_FAILED` details hold no code** (§17, D-13). Details become `{ reference, outbox_id, kind, attempts }`. BA adds to the requirement's 1.5 row: both events labelled for the owner, `EMAIL_FAILED` operator-neutral, before the flag is on where a customer can submit — Priority: Medium
10. **RC-10 — Refuse the EC-1 code points in `page` at the route** (1.3b, §10, §14.4). A page-only predicate covering the §14.4 ranges, joining `hasControlCharacter` in the page refinement. The message is untouched (an RLM is ordinary in Hebrew text). One shared range table feeds both the route check and the email encoder, so they cannot drift. Route tests: each range refused as a 400, and a Hebrew message holding an RLM still accepted — Priority: Medium
11. **RC-11 — Cron auth tests cannot pass by accident** (C-1). The "`CRON_SECRET` unset gives 401" case runs with `VERCEL_ENV` set (`production` and `preview`), because the function allows local development when `VERCEL_ENV` is empty. Add that development case as an explicit expectation — Priority: Low
12. **RC-12 — Environment plan for today's topology** (§15.3, §19). DO writes `## Environment changes` under `env-change-protocol`; SA reviews it before 1.3e executes anything. It must:
    - (a) Name roles by what serves them today. Until a separate Production exists, the Staging role is served by the deployment of `main` on the Vercel production target (DEVELOPMENT_LIFECYCLE; 1.2 SA staging-detection note). Crons run there, and its recipient guard depends on whether the allow-list variable is present. So every write step there is **user-executes tier**. CR-18's "crons do not run on Staging" is the target state; §19 must not depend on it. S-3 and S-5 read the run records, because the scheduled run may drain the row first
    - (b) One change per step: step 3 splits into "set the support variable" and "add the test mailbox to the allow-list", each with its before-state and undo
    - (c) If Barak approves Q8: the flag on Staging is its own step, before the negative probe, with the 1.2 RC-6 probe (404 becomes 401 without a session) and its undo
    - (d) Step 6's probe, stated honestly: the `configured` count (RC-1) proves the variable and the sender parse and pass the guard in the deployed build. It does not prove delivery, which the first real report in 1.5 does
    - (e) Step 6 waits for a separate Production environment or for 1.5's release, whichever comes first, and is re-planned then
    - Priority: High
13. **RC-13 — Record corrections** (§2.1, §13, §24). Record the live auth facts in §2.1 and mark §24 answered. Add the four admin route test files to §13. In §11.4, `markSkipped` keeps the claim as the record, as `markSent` does, and the plan says so — Priority: Low

#### Split

- **Order a → b → c → d → e is right.** Every interim state is safe. With RC-1 it is also quiet; without it, 1.3d's interim is noisy, not unsafe.
- **SA recommends three PRs:**
  - **1.3a alone.** It is the migration PR, with apply-before-merge timing and a clean revert, and it must not wait on code review of the drain.
  - **1.3b + c.** The route switch plus pure modules: small and low risk.
  - **1.3d + e.** The drain, the cron and the Jobs & queues view together, so no deployed window shows a failed send only in logs, and the cron and its admin view are reviewed as one. About 30 files, most of them mechanical per-queue records.
- The DevOps steps and the Staging sign-off are not PR content. They follow the 1.3d + e deploy and end with the docs-only record.
- Five PRs is only worth it if the d + e review size is a problem. Three suits the PR pacing rule.
- **Decide before 1.3a starts:** Q1 (the security mode lands in migration A) and Q10 (if the cap goes in the claim SQL).
- **Decide before 1.3e:** Q8.

#### Approval

[x] Workplan approved with changes. Make RC-1 to RC-13 in this plan, then implement once Barak approves the split and rules on Q1 and Q10 (before 1.3a) and Q8 (before 1.3e). Migrations A then B are cleared for the user to paste at ship drill step 6: after code review, diff approval and a green, up-to-date 1.3a PR, and only after the pre-check passes and both checkers are proven to fail. No environment step is cleared until SA has reviewed the DO section (RC-12).

#### Required changes: where each was applied (Dev, 2026-11-29)

The SA's letters d and e above are now **1.3c**, and c is part of **1.3b** (Barak's split).

| RC | Applied | Where in this plan |
|---|---|---|
| RC-1 | ✅ | `hasDue` in §9.2 and O-4; the run order in §11.2; quiet empty queue and `configured` in §11.5, §12, §15.2; D-5 |
| RC-2 | ✅ | The allow-list check in §11.5 and §15.1; the `blocked` backstop comment in §11.4; S-6 rewritten in §19 |
| RC-3 | ✅ | §11.3 step 2; §14.3 closing line; §14.5 `replyTo`; §14.6 wording; D-8, E-7 |
| RC-4 | ✅ | §14.3 "Deterministic payload per row"; E-8 |
| RC-5 | ✅ | §11.1 backoff row and the restated retry span; §11.4 `min(retryAfterSeconds, 900)`; D-9 |
| RC-6 | ✅ | §11.3 "Who may run the drain"; D-15 |
| RC-7 | ✅ **Built in 1.3a** | §4.1 rows 2 and 3, §4.2, §6.1, C-9, M-2, §7.2; migration 20261139 names both FKs; the 20261140 describe block asserts the generator's name equals the migration's |
| RC-8 | ✅ | §9.2 "A bad code never blocks a terminal write"; O-3. 1.3a ships the shape check `isIssueReportOutboxErrorCode` |
| RC-9 | ✅ | §17 details and owner visibility; D-13; the requirement's 1.5 row |
| RC-10 | ✅ | §10, §14.4, §18.6; task 9 |
| RC-11 | ✅ | C-1 in §18.5 |
| RC-12 | ✅ | §15.3 rewritten with rules (a) to (e) and an outline for DO; §19; the [Environment Changes](#environment-changes) placeholder |
| RC-13 | ✅ | §2.1 live auth facts; §24 marked answered; the four admin route tests in §13; `markSkipped` keeps the claim in §9.2 and §11.4 |

Rulings carried in as well: Q1 INVOKER (§5, §6.1, C-14 to C-16, M-3), Q2 `p_kinds`, Q3 no dead-letter function, Q4 `create` removed, Q5 Retry copy (§13), Q6 both (RC-10), Q7 `email IS NULL` only with the SA wording, Q8 Staging flag in 1.3c, Q9 (RC-9), Q10 no cap (§22, K-7), Q11 the constants.

### SA Code Review (1.3a)

**Code Review by SA — 2026-11-29**
**Status:** ✅ Code Approved with conditions. Make F-1 to F-3 below, then proceed to QA. SA does not need a second full review; F-1 gets a spot-check at QA hand-off.

Reviewed the uncommitted tree on `feature/bos-issue-reporting-1-3a`, cut from `origin/main` `9ba7a890`: 14 modified files and 10 new ones. Nothing was applied and nothing was committed.

#### Code Review Comments

1. **F-1: `scripts/precheck-issue-report-outbox.sql` row 9 is correct but not enough on its own.** Priority: Medium. **Required.**
   - Under INVOKER the three functions need two things from the caller. The first is the RLS bypass, which row 9 proves. The second is the table privileges the bodies use.
   - For the outbox, the post-condition and checker A row 8 prove those privileges.
   - For `public.issue_reports` nothing does. `issue_report_submit` needs INSERT and SELECT there, and plpgsql does not check the body at create time. A missing grant would only show as a failed submit in 1.3b.
   - Fix: fold it into row 9 so the count stays 9. Row 9 should prove that `service_role` bypasses RLS **and** holds INSERT and SELECT on `public.issue_reports`. Update the M-8 pre-check assertion to match.
   - It can fail: as written, it fails when the bypass is missing or when either grant is missing.
2. **F-2: CR-4 in the requirement still says "The daily triage budget and the outbound caps are the backstop".** Priority: Low. **Required.**
   - OQ-S6 and the 1.3 row now say Q10 superseded this, but CR-4 does not, and code reviews check CRs by number.
   - Fix: add one clause to CR-4, as was done for OQ-S6. Something like: "No per-account email cap in the MVP (Barak 2026-11-29, SA 1.3 Q10). The GitHub and ClickUp dispatch caps (OQ-S7) stay."
   - Q10 removed only the email cap. The OQ-S7 dispatch caps, the allow-list check, the lease and retry rules, and the escaping are all intact. The edits drop no other ruled safety.
3. **F-3: the refusal window is under-stated.** Priority: Low. **Required.**
   - The checker B header (line 6) and §7.3 say only "the Danger Zone check and delete". The applied function is shared, so the window covers every path that calls it. See the apply-order ruling below.
   - Fix: name the paths in §7.3 and in the checker B header. Update the text test if it pins that line.
4. `20261139` table, CHECKs, FKs, RLS and grants. ✅
   - The two named FKs are ON DELETE CASCADE (RC-7).
   - RLS is on with no policy. REVOKE ALL is made from PUBLIC, anon, authenticated and service_role, then service_role gets SELECT, INSERT, UPDATE and DELETE only. The post-condition also refuses service_role TRUNCATE, REFERENCES and TRIGGER.
   - The idempotency-key CHECK ties the key to the row's own id. The `error_message` CHECK is a bracket expression with the hyphen last and no backslash. Both markers fit it.
   - `sent_shape` and `skipped_shape` match the 1.3c state machine.
5. The three functions. ✅
   - Each is INVOKER, VOLATILE, with `search_path = pg_catalog, public, pg_temp`. REVOKE is made from PUBLIC, anon, authenticated and service_role, then EXECUTE is granted to service_role.
   - Post-condition 9 asserts the same per function, including the owner and that there is no PUBLIC ACL entry.
   - The claim honours `p_kinds`: it refuses NULL, empty, multi-dimensional, or NULL-holding arrays. It uses FOR UPDATE SKIP LOCKED in the `IN` subselect (the lead replies shape) and bumps `attempts`.
   - The reaper runs dead-letter first with the shared `DEAD_LETTER_MARKER` (pinned against `AdminJobsQueuesRepository.ts`), then returns rows with the backoff. It never names `idempotency_key`.
6. **The report id picked inside `issue_report_submit` is correct and collision-safe.** ✅
   - It uses `gen_random_uuid()`, the same generator as the column default, so the collision odds do not change.
   - A primary-key collision would raise 23505 on the pkey, not on `issue_reports_reference_key`, so the repository would not retry it. Both inserts run in the one function call, which is one transaction, so no orphan outbox row can exist.
   - The reference collision still raises 23505 naming `issue_reports_reference_key`, so the 1.2b retry works around the RPC unchanged.
   - Avoiding `RETURNING ... INTO` keeps "into" to the two `INSERT INTO` keywords. This is a sound departure.
7. **Paste safety, scanned byte-level across all seven SQL files.** ✅ I found no CR, no backslash, no non-ASCII character, no `;` inside a single-quoted literal, and no "into" outside `INSERT INTO`.
8. **The `rate_limit_counters` comment (task 8a).** ✅
   - The new text has no semicolon and says "per-account pseudonym" and nothing more.
   - I recomputed both md5 values from source: `f78640736624d21c02f3739188e1d332` for the 20261047 text and `1a42ae65ff4de70e9bd0dea553665363` for the new text. Both match the pre-guard, post-condition 10, checker A row 18, pre-check row 8 and the rollback.
   - The rollback rebuilds the semicolon with `chr(59)` and checks the md5.
9. **The pre-guard and post-condition.** ✅ All refusals sit inside the one transaction. The pre-guard refuses a hand-changed comment, so the comment swap cannot overwrite an unreviewed edit.
10. **Migration B, 20261140, and the generator.** ✅
    - I diffed 20261140 against 20261138. The only changes are:
      - the header lines
      - `issue_report_outbox` inserted at step B, immediately before `issue_reports`, in every plan copy, with the ord values shifted by one
      - one tenancy-key row for `issue_report_outbox.user_id` (G-10), in each copy
      - one `INBOUND_FOREIGN_KEYS` row keyed by the constraint name `issue_report_outbox_report_id_fkey` with owner column `user_id` (G-18), in each copy
      - the stamp
    - The generator change (+29/−9) moves `FUNCTION_MIGRATION` to 20261140 and `PREVIOUS_FUNCTION_MIGRATION` to 20261138. The rollback consequence lines name G-10 and G-18.
    - `CLEANUP_FUNCTION_VERSION` is `71c74095ae26b328`. The drift and rollback-byte tests pass.
11. **The scripts.**
    - Checker A has 19 rows. Before the apply, all 19 read FAIL. I confirmed this by reading each predicate:
      - rows 2, 3, 10 and 11 compare counts that are 0
      - rows 12 and 17 find no index or function
      - row 18 sees the old md5
      - row 19's CASE returns false while the table is absent
    - Checker B has 10 rows. Before B, rows 5, 6, 7, 8 and 10 read FAIL, because the live body is the 20261138 one. Rows 1 to 4 and 9 read ok after A. Rows 1 to 4 are invariants that still fail on a wrong or missing function.
    - Dev's claims hold.
    - Both rollbacks are correct:
      - The 20261139 rollback refuses while the live cleanup function still names the table. It locks the table before the row count, uses no CASCADE, and restores the comment by md5.
      - The 20261140 rollback restores the 20261138 body byte for byte (test-pinned).
12. **Registrations.** ✅
    - The purge descriptor is `never` (U). The export exclude reason is operator data.
    - Totals are 169 = 39 + 0 + 130, and the baseline count is 169.
    - `USER_OWNED_TABLES` has the new entry.
    - In the no-deletion-paths guard, 20261134 now has its own entry in both allow-lists, built from the generator constant as R-7 requires. The previous slot is 20261138. The credit-lots L8 list gains 20261138 and its rollback.
13. **`issueReportOutboxModel.ts` is in scope and pure.** ✅ It has no imports and no runtime side effects. Its constants are what M-1 pins the SQL against. The constants 1.3c needs, such as `isIssueReportOutboxErrorCode`, are already exercised by the text test, so none of them is dead code.

#### Rulings on the questions asked

| # | Question | Ruling |
|---|---|---|
| R-1 | Docs (decisions, RC table, CR-5, SR-4, 1.3 row, 1.5 row, OQ-S6) | ✅ Minimal and correct. INVOKER wording matches the built functions. The 1.5 row gains the RC-9 labels and loses the Staging flag (Q8) and keeps Production plus the pilot allow-list. Only gap: CR-4 (F-2) |
| R-2 | P-9 correct and sufficient under INVOKER? | Correct: `rolbypassrls` is what lets an INVOKER body act on an RLS table with no policy. Not sufficient alone: add the `issue_reports` grants (F-1) |
| R-3 | Can every gate row fail? | Yes. A: all 19 FAIL before the apply. B: rows 5–8 and 10 FAIL before B. The pre-check rows each test a fact the apply depends on |
| R-4 | `.gitattributes` +9 | **Keep.** See below |
| R-5 | Apply order | **Right.** See below |
| R-6 | `supabase/SQL Scripts/20261139_support_email_config.sql` | **Unaffected.** `migrationNumberUnique.guard` reads only `supabase/migrations` and `supabase/held` (6/6 pass). The SQL Scripts folder is not a migration folder, and no test or workflow keys on that number. No remote branch holds a `supabase/migrations` file numbered 20261139 or higher (re-checked over every `origin/*` ref) |

**`.gitattributes` ruling: keep.**
- The +9 lines follow the precedent of 20261100, 20261135 and 20261137: each slice adds its own pasted SQL files. Paste-safety rule 3 needs them, and the text test pins them, so they are in the plan by convention even if §20 does not list them.
- The five paths are new, untracked files. `git check-attr` resolves each to `eol: lf`.
- No pattern is a glob, so no existing file matches. No existing file changes its line endings on checkout or on commit.
- 20261140 and its rollback were already covered by the `*_operator_test_account_cleanup*` globs.
- The LF-to-CRLF warning git prints for `cleanupFunctionVersion.generated.ts` comes from `core.autocrlf=true` on this machine. That file already behaves this way, the warning is not caused by this change, and it is harmless: the blob is stored LF.

**Apply-order ruling: A → checker A → B → checker B → merge → deploy is right.**

What is unavailable, and when:
- **From the A paste to the B paste.** The live 20261138 function sees two links it has not reviewed:
  - `issue_report_outbox.user_id` to the login, which trips G-10
  - the inbound link to `issue_reports`, which trips G-18
- These checks read the catalog, not rows, so they refuse even while the table is empty. Every check, delete and anonymise refuses, whether started from the admin Danger Zone, the admin delete or anonymise path, or the self-service account deletion.
- **From the B paste until the build pinning `71c74095ae26b328` is live.** The function works, but every caller compares the stamp, so the same paths refuse:
  - the check route reports the function out of date
  - `runCleanupDelete` and `runAccountAnonymise` refuse
  - the self-service deletion returns `unavailable` / `function_out_of_date`
- Everything fails closed and nothing is deleted.
- Nothing else is affected. No deployed code reads the outbox, and the 1.2b submit path inserts only into `issue_reports`.

Why this order:
- Applying first lets the checkers be proven against the live database before the code reaches `main`, and it is the established cleanup-migration pattern.
- Merging first would open the same stamp window in the other direction, and would ship registrations for a table that does not exist yet.

Conditions:
1. Paste only when the PR is green and up to date with `main` (strict up-to-date rule), so the window is one merge plus one deploy.
2. Do both pastes in the same sitting, on every database a deployed build reads.
3. Confirm the issue-reporting flag is off on that deployment at apply time. Until 1.3b, a report stored through the 1.2b path gets no outbox row.
4. After the deploy, probe that the check route reports the function up to date.

#### Optimisation Suggestions

- **O-1 (Low, optional).** Checker A could add one row that reads the reaper and submit bodies: the marker, and `'support_email'` in the submit. The text test covers both already, so this is defence in depth only.
- **O-2 (Low, accepted as is).** The 20261139 rollback restores the 20261047 comment byte for byte, including its outdated second sentence. That is the convention, a rollback restores what was there, so leave it. Re-apply the fix if 20261139 is ever re-applied.

#### Tests (run by SA, Windows worktree)

| Set | Result |
|---|---|
| `issue-report-outbox.migration.test.ts` | 42 / 42 |
| `scripts/__tests__/testAccountCleanupSql.test.ts` | 274 / 274 |
| Migration test + cleanup SQL + `lib/business-os/purge` + `lib/business-os/data-export` + credit-lots + `businessOwnedTables` (no-deletion-paths guard included) | 38 suites, 1,587 / 1,587 |
| `migrationNumberUnique.guard.test.ts` | 6 / 6 |

`publicEndpointsAreThrottled.guard` was not run; its 3 Windows failures are known. A wider run of `lib/business-os/__tests__` showed failures in `bookingNextStep.test.ts` (2) and `LanguageContext.initialLanguage.render.test.tsx` (1). Neither file is touched by this diff, so they are outside 1.3a. They match the known Windows source-scan and flake classes, and CI is the arbiter.

#### Code Approved for QA: Yes, once F-1 to F-3 are made

### SA Code Review (1.3b)

**Code Review by SA — 2026-11-30**
**Status:** ✅ Code Approved (no conditions; three Low suggestions, none blocking)

Reviewed the uncommitted diff on `feature/bos-issue-reporting-1-3b` against `origin/main` `0798243e`: 14 modified files and 6 new ones (§25 tasks 8 to 11 and 11a). Checked against §9.1, §10, §14, §15.1, §16, §18.2, §18.4, §18.6, RC-2, RC-3, RC-4, RC-10, Q4, Q6, Q7 and D-14.

#### What was verified

| Area | Result |
|---|---|
| Task 8, repository (`new-repository`, `tenant-isolation-guard`) | `createWithSupportEmail` calls `issue_report_submit` with the seven keys built field by field in parameter order, and `p_user_id` comes from the parsed `userId` only. `.single()` is followed by the row schema. The retry is unchanged and fires only when the message or details name `issue_reports_reference_key`. None of the three outbox constraint names contains that string, so a 23505 on any of them is not retried (I-6 pins all three). `create` is gone and no caller of it remains in `app/`, `lib/` or `scripts/`. Logs carry `method`, ids, the reference, the attempt and the duration only (I-8 uses sentinels). Results are `{ data, error }` and the method never throws. |
| Task 9, route | Only step 7 and the header comment changed: flag, session, size cap, both windows, area, environment, audit and 201 are untouched. The RC-10 refusal sits in the existing `page` refinement, so the page is refused as a 400 before anything is counted or stored. The message is not checked against the table. |
| Shared table | `issueReportInvisibleCodePoints.ts` is pure: it has no imports, uses numeric ranges, and has no regex or backslash. Its ranges match §14.4 exactly. Both readers import it, and a source test pins that. |
| Task 10, config (D-14, RC-2) | Reads `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` at call time and has no default. It never imports `supportContact.ts` or `supportEmail.ts`, never names the `support_email` setting, and a source test pins all of that. The shape check is a character loop. The pure `checkOutboundRecipients` runs before the sender check. `platformSenderAddress()` fails closed and is never the transport's default sender. A refusal returns a code and never the value, and the module does no logging. |
| Task 11, template (RC-3, RC-4, Q7) | The subject is built from the format-checked reference and the enum hint only, and is at most 50 characters. Every value is escaped once where it enters the markup. Markers are applied to the page in both the HTML and the text part. The message sits in `<bdi dir="auto">`. The `.invalid` and none states are worded per RC-3 and Q7, and the reply line appears only for a usable address. No `href`. It reads no clock and no random value, and its errors are fixed strings with no report value. Uses platform branding and is registered in the branding guard. |
| Catalogue, FEATURE_FLAGS | The entry matches §15.1 word for word. The doc row has no value and no default. |
| CLAUDE.md | No `console.*` in any touched source file. Zod at both boundaries (route body and repository input). No hardcoded address or model. No backslash in any new `lib/` source file (counted: 0 in each). |
| Public-repo rule | The tracked text describes designs and guarantees. It describes no existing weakness and names no ID, key or secret location. |
| Tests (run by SA) | 14 touched suites, 734 / 734. All of `lib/email`: 37 suites, 651 / 651. |
| Typecheck (run by SA) | `tsc --noEmit` ran to completion (diagnostics printed, no OOM) and reported **0 errors in the touched files**. All of its errors are pre-existing ones in other files. |

#### Rulings on the Dev's deviations

| # | Deviation | Ruling |
|---|---|---|
| D1 | NUL refused for `message` and `page` in the repository input schema | **Approved.** I-3 asks for it, and it keeps a NUL away from a `text` parameter even if a caller other than the route ever arrives. |
| D2 | The template imports the email transport for `isInvalidDomainRecipient` | **Approved for 1.3b.** Its behaviour is pure: it is a function of its input with no I/O. The import costs nothing at runtime because the only caller (the 1.3c drain) loads the transport anyway, and four other modules already import the predicate from there. The cost is in the tests (they must mock `@/lib/supabaseServer`), and that is acceptable. Extracting the predicate is optional; see S-2. |
| D3 | Config check order: address shape, then allow-list, then sender | **Approved.** This is the §15.1 order. Checking the address first means the most specific operator fault is reported first, and D-5 treats every code the same way. |
| D4 | `.env.example` not updated | **Approved.** §15.1 did not ask for it, the variable has no default to document, and `.env.example` does not list its neighbours either (`RESEND_FROM_EMAIL`, `EMAIL_RECIPIENT_ALLOWLIST`). The catalogue and FEATURE_FLAGS are the record. |
| D5 | `issueReportSubmit.test.ts`: "accepts 128" became 160 | **Approved.** This follows directly from RC-10: 128 to 159 are C1 and are now refused. The new test refuses both ends of every range, so the boundary is still pinned from both sides. |
| — | Six older hand-written cleanup checkers still use plain `md5(p.prosrc)` | **Fine. Leave them.** They are outside 1.3b. Their gate is stricter, not weaker, and their header instruction ("compare the pasted bytes ... never ignored") already covers a CRLF-only FAIL. If one is reused for a Staging or Production apply, align it then, in that apply's PR (S-3). |

#### Task 11a: does ignoring carriage returns weaken the operator gate?

**Not in any meaningful way.** The gate is there to catch a pasted body that differs from the committed one by accident. A CRLF paste only puts a CR before an LF. SA scanned the whole 20261140 file and found **no quoted literal that spans a line**, so every CR a paste adds is whitespace between tokens, and the stored function behaves exactly as the committed body does. Hashing the CR-stripped text therefore proves the same thing the strict hash proved, without failing on Windows. The committed body is LF (pinned), the hash is unchanged (pinned), and the test proves that a CRLF copy would fail without the strip, so the change is not vacuous. The gate can still fail before the paste, because the 20261138 body hashes differently.

The one theoretical loss is a **lone** CR. The Postgres scanner treats a lone CR as a line end (it ends a `--` comment, for example), and `replace(prosrc, chr(13), '')` would hide one. A clipboard does not produce a lone CR, so this is outside what the gate guards against. S-1 closes it at no cost.

#### Code Review Comments

None at High or Medium.

#### Optimisation Suggestions (Low, none blocking)

1. **S-1** `scripts/check-test-account-cleanup-issue-report-outbox-migration.sql:53`: normalise rather than strip, with `pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10)))`. This passes the CRLF paste exactly as the current form does, and still fails on a lone CR. If adopted, the pin and the header line in `scripts/__tests__/testAccountCleanupSql.test.ts:398`/`:403` move with it. Dev's choice. Approved as written too.
2. **S-2** `lib/email/templates/issue-report-support.ts:64`: when the transport is next touched for another reason, move `isInvalidDomainRecipient` into a small pure module (for example under `lib/email/`) and re-export it from `emailTransport.ts`, so the existing importers stay unchanged. The template and the config reader could then import it without pulling in the repositories, and the template tests could drop their `supabaseServer` mock. Not for 1.3b. Making that change here would edit a security-relevant file the slice does not otherwise need.
3. **S-3** The six older checkers (Dev's list under task 11a): when any of them is next reused for an apply, give it the same carriage-return handling in that apply's PR, so a Windows paste does not raise a false FAIL there.

#### Code Approved for QA: Yes

### SA Code Review (1.3c)

**Code Review by SA — 2026-11-30**
**Status:** ✅ Approved with changes (two Low comment/doc edits, below; no re-review needed)

Reviewed the uncommitted diff on `feature/bos-issue-reporting-1-3c` (base `origin/main` `06478e23`): 46 modified files and 5 new (`IssueReportOutboxRepository.ts`, `issueReportOutboxDrain.ts`, the cron route, and their tests). Checked against §9.2, §11, §12, §13, §14.5, §16, §17, §18.2, §18.3, §18.5, RC-1, RC-5, RC-6, RC-8, RC-9, RC-11, RC-13, Q2, Q3, Q5, Q11, and the `durable-queue-drain`, `tenant-isolation-guard` and `new-repository` skills.

**Verified by SA:**

- **Targeted Jest:** 66 suites, 2,838 tests, all pass. That covers the drain, the outbox repository, every cron route test, `lib/cron`, `lib/admin/jobs`, the jobs-queues admin routes, `adminGate.writes`, the `jobsQueues` renders, the two admin queue repositories, the auth-account callers guard, the audit pins and the 20261139 migration text test.
- **Typecheck:** a full `tsc --noEmit` (8 GB heap; it completed, no OOM). It reports **zero errors in any changed or new file**. The errors it does report are all in files this diff does not touch.
- **Claim / reap SQL** (`supabase/migrations/20261139_issue_report_outbox.sql:153-230`) was read against the drain:
  - The claim selects `pending` only, with `FOR UPDATE SKIP LOCKED`, and bumps `attempts`.
  - The reaper dead-letters stale `processing` rows at `attempts >= p_max_attempts` and returns the others with the same backoff formula as `issueReportRetryDelaySeconds`.
  - `claimCitation` `:176-177` points at exactly the `status = 'pending'` and `next_attempt_at` predicate lines.
- **Repository writes:** every write is one compare-and-set (`id` + `claimed_by` + `status = 'processing'`) using `.update(patch, { count: 'exact' })`. There is no `.select()` and no `.or()`, so the PostgREST trap cannot arise. Count 0 is `false`. Any count other than 0 or 1 is `count_unconfirmed`. `hasDue` is two reads of `id` with `limit 1`, also without `.or()`.
- **Tenant isolation (CO-5):** everything after the claim is keyed on the claimed row's own ids, `findByIdForUser(row.report_id, row.user_id)` and `findUserIdentity(row.user_id)`. Nothing from a request reaches the drain. The cross-account methods are marked ⟨unscoped-by-design⟩, and the service-role bypass is documented in the header.
- **Cron route:**
  - `isAuthorizedCronRequest` is the first thing it does, and it fails closed.
  - `runtime 'nodejs'`, `maxDuration 60`, wrapped in `withCronRunRecord`.
  - It uses a `correlationId` child logger, and a throw returns a 500 with a fixed message and no details.
  - `vercel.json` (`*/5 * * * *`) and the `BOS_CRON_JOBS` entry agree, and the vercelCrons / bosCronJobs pins moved 24→25 and 23→24 / 5→6.
- **Audit (RC-9):**
  - Details are `{ reference, outbox_id, kind, attempts }` only. No code, address, subject, message or page.
  - Entries go through one bounded `logAndFlush` at the end of the run.
  - Pins are 242 / 76 / 82 / 84, with the dated comment line.
- **Logs:** they carry ids, the reference, codes, counts and `providerStatus`. The support address is never logged, and every send sets `redactRecipientInLogs: true`. No `console.*` in any changed or new source file.
- **Admin routes:** the diff makes no source change to an admin route besides a header comment. The Zod enums come from `DRAIN_QUEUE_IDS` / `QUEUE_ITEM_QUEUE_IDS`, and `requireAdmin`-first is unchanged.
- **No hardcoded model or address defaults.** D-14 pins that the drain has no `process.env` read and no address literal.
- **PUBLIC-repo rule:** the new tracked text (§6.6, the rollback header, the code comments, the dialog copy) describes intended behaviour and operating procedure only. It contains no identifiers, key prefixes, secret locations, and no description of an existing weakness.

#### Rulings on Dev's deviations

1. **Claim failure rejects; a failed `hasDue` while not configured counts as due: APPROVED.**
   - A failed claim is a real outage of the queue. Recording it as a failed run, with the job red on Jobs & queues, is more honest than an empty green success, and the drain lease invariant is unaffected.
   - The only cost is that a run that reaped rows and then failed its claim drops `reaped` from the run record. The reaper's own effect stands, and the error line carries `runnerId`. That is acceptable.
   - Treating a failed due check as "something may wait" is the right fail-loud direction for RC-1: an amber run that is a false positive is cheap, and a silent queue is not.
   - The lead-replies precedent is not changed by this. The divergence is local and commented.
2. **16a, dead letter on the failure path rather than on claim: APPROVED. It is sound.**
   - A `pending` row with `attempts >= MAX_ATTEMPTS` can only arise from an admin Retry, because neither `markRetry` (guarded by `attempts < MAX`) nor the reaper (`attempts < p_max_attempts`) ever returns such a row to `pending`.
   - Without a Retry, a row is therefore claimed at most 5 times, so at most 5 send attempts are made, all under the row's single idempotency key.
   - Each admin Retry of a dead letter adds exactly one claim, because the claim bumps attempts to 6 or more and then:
     - a retryable failure or read error goes to `markFailed(marker)`;
     - a crash or lost write leaves the row `processing`, and the reaper dead-letters it at `>= max`;
     - a final refusal goes to `failed`;
     - a success goes to `sent`.
   - **No path takes a row at or past the maximum back to `pending`, so a row at max is never sent more than once per Retry.** The worst case is a send that lands while its `markSent` write is lost. The row is then dead-lettered although the email arrived, which is the safe direction (a missing record, never an extra send).
   - Dead-lettering on claim would have broken SA Q5. The choice is correct.
3. **Claim-citation test strips `due.`: APPROVED.** The predicate text is identical once the alias is removed, and the stripped string occurs nowhere else in the cited two lines.
4. **Drain D-14 does not ban the `'support_email'` literal: APPROVED.**
   - In the drain that string is the outbox `kind`. Banning it would force the kind into an indirection for no safety gain.
   - The setting-name ban stays where it matters, in the config reader's D-14, and the drain's D-14 additionally bans `getSystemSetting`, `supportContact`, `business-os/supportEmail` and `process.env`.
5. **Kind label as a one-entry record: APPROVED.** It matches the per-queue record pattern of lead replies and insights, and the existing `Other` fallback covers 1.4's acknowledgement kind until it is labelled.

#### Rulings on 16b, 16c and Q12

- **16b: APPROVED as doc-only.**
  - The drain header, §15.3 and §19 now state that `NEXT_PUBLIC_APP_URL` and `RESEND_FROM_EMAIL` are part of the payload under one key, and say what to do about it.
  - The conflict maps to a final `idempotency_conflict`, pinned in D-9. It is recoverable with Retry once the provider's key window has passed, and the Retry dialog says to wait.
  - A code-level guard, such as a payload hash on the row, would be over-engineering for a support-mailbox queue.
  - DO: §15.3's step order should keep any change to those two variables away from a window with rows in flight.
- **16c: APPROVED.**
  - `git diff` of `supabase/SQL Scripts/20261139_issue_report_outbox_rollback.sql` shows one `--` comment line replaced by four. No SQL statement changed.
  - The added lines contain no semicolon, no backslash and not the word that breaks the Supabase SQL editor, so the file is still paste-safe.
  - The 20261139 text test passes.
- **Q12 retention: SA recommends Dev's proposal, with one addition. For Barak:**
  - **(a)** Prune `sent` and `skipped` rows 90 days after `created_at`, in a later slice. Do it as one bounded delete inside the existing `issue-reports` run, after the claim loop, so it adds no new job. It needs its no-deletion-paths guard entry and SA review.
  - **(b)** Also prune `failed` rows, at a longer horizon such as 180 days. A failed row older than the 72-hour Retry window can never be retried or acted on from Jobs & queues, so keeping it forever only grows the table. The report itself stays in `issue_reports`, and the outcome stays in the audit trail.
  - The outbox holds no owner text, only ids and codes, so nothing here is urgent. Leaving it unpruned until that slice is acceptable.

#### Code Review Comments

1. `lib/admin/health/evaluateHealth.ts:97`: K-5. The comment says the `queues` tile is green "only when all five queue reads succeeded". There are six queues now. Change it to "six", or better to "every queue read". Priority: Low. A comment only, to be done before RM.
2. `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md:174`: K-5. The `jobs-queues` row says "the five queue tables". Change it to "six" in the same PR. Priority: Low. Doc only.

No High or Medium findings.

#### Optimisation Suggestions (Low, none blocking)

1. `lib/business-os/issue-reports/issueReportOutboxDrain.ts:201-221`: any non-idempotency 4xx (for example a 422 validation refusal) is classed as retryable, so it burns all five attempts over about 25 minutes before it is dead-lettered. This is bounded and harmless at this volume. If a later slice touches the classifier, it could treat 4xx other than 408, 409 and 429 as final.
2. `issueReportSupportConfig.ts` / drain step 2: the readiness check does not include "a keyed send is possible". A deployment where the transport answers `idempotency_unsupported` would close each due row as a final `failed` in one run, instead of letting the rows wait as RC-1 does for the address. They are recoverable with Retry within 72 hours. Consider folding that condition into `supportEmailConfig()` when 1.4 adds its own readiness check.
3. `app/admin/components/jobs/RetryQueueItemDialog.tsx:321-322`: the shared copy "one more try … If it fails again, it is closed as failed" is exact for a retried dead letter (16a). For a row that failed finally on an early attempt, a retryable failure on the retry goes back to `pending` for its remaining attempts. This copy predates the slice and is shared by every queue, so it can be refined when the dialog is next edited.

#### Code Approved for QA: Yes

---

## QA Testing Report

### QA Report — 2026-11-29 (1.3a)

**QA — 2026-11-29**
**Test mode:** full
**Strategy used:** A (Jest text and guard suites), plus a static read of every SQL file as a database engineer and mutation probes on byte copies. B and C do not apply: the slice must be tested before anything is applied, and QA had no database access by rule.
**Focus:** schema, security, the scripts, the rollbacks, the registrations
**Skipped:** live pre-check and checkers (the main session runs them); D (no UI)
**Input source:** prompt keywords (TL brief) and QA judgment

Tree under test: `feature/bos-issue-reporting-1-3a`, uncommitted, cut from `origin/main` `9ba7a890`. 14 modified and 10 new files. sha256 of all 24 files and of `git diff` were taken before the work and were identical afterwards: 24 of 24 OK, diff hash unchanged.

#### Test Coverage

| Acceptance criterion / check | Tested? | Result | Notes |
|---|---|---|---|
| Migration text test | ✅ | Pass | `issue-report-outbox.migration.test.ts` 44 / 44 |
| `scripts/__tests__` + `lib/business-os/purge` + `lib/business-os/data-export` | ✅ | Pass | 46 suites, 2,063 / 2,063 (cleanup SQL 274) |
| credit-lots, 20261137, number guard, Tailwind escape guard, `businessOwnedTables` | ✅ | Pass | 92, 30, 6, 6, 14: 192 / 192 |
| Account deletion and cleanup (`lib/business-os/account-deletion`, `account`, the account routes, `app/account-deleted`, the deletion components and hook, `lib/business-os/test-account-cleanup`) | ✅ | Pass | 45 suites, 1,386 / 1,386 |
| Known Windows failures | ✅ | As expected | `publicEndpointsAreThrottled.guard` 3 (`path.relative` gives backslash paths against a forward-slash allow-list), `bookingNextStep` 2 (source scan of a CRLF working copy), `LanguageContext.initialLanguage.render` 1 (timezone render timing). None of the three test files nor the files they read differ from `origin/main`, so by construction they fail the same way on clean main on Windows |
| Valid Postgres, columns exist | ✅ | Pass | Every column in the submit insert exists in 20261137. Every outbox column matches the DDL. `RETURN QUERY UPDATE ... RETURNING` follows the applied 20260914 precedent. `has_table_privilege('public', ...)` is the documented PUBLIC pseudo-role. `make_interval(secs =>)` takes the double from `power()` |
| CHECKs accept what the functions write | ✅ | Pass | The claim writes `processing`; the reaper writes `failed` + `dead-letter: max attempts` and `pending` + `reaped: lease expired`. Both codes fit `^[a-z0-9 _:.-]{1,120}$`. `sent_at` stays NULL on every path. The submit key `'issue-report:' \|\| v_outbox_id::text` uses the same id as the row, so the shape CHECK holds |
| Claim honours `p_kinds`, batch and due time, with SKIP LOCKED | ✅ | Pass | Refuses a NULL, empty or multi-dimensional array, a NULL element, and a batch outside 1 to 50. `next_attempt_at IS NULL OR <= now()`, `kind = ANY`, `LIMIT p_batch FOR UPDATE SKIP LOCKED` in the `IN` subselect |
| Reaper dead-letters at max and never changes the key | ✅ | Pass | Dead-letter update first, then return-to-pending, both scoped to `processing` with an expired lease. `idempotency_key` is never named. Backoff is 60, 120, 240, 480 s for attempts 1 to 4 |
| Submit: one transaction, 23505 unchanged | ✅ | Pass | Two `INSERT INTO`s in one function, with no `EXCEPTION` block. A reference collision raises 23505 naming `issue_reports_reference_key` |
| Every pre-check and checker gate row can fail | ✅ | Pass | Pre-check: all 9 read FAIL when their fact is false; NULL reads FAIL through the CASE. After the apply, rows 1 and 2 read FAIL by design. Checker A: all 19 read FAIL before the apply. Checker B: rows 5 to 8 and 10 read FAIL on the 20261138 body (row 7 quotes `'issue_report_outbox'` closed, so `'issue_reports'` cannot prefix-match it) |
| Scripts read-only | ✅ | Pass | Each is one `WITH ... SELECT`. No DML, DDL, SET, LOCK or sequence call. Checker A row 19 counts through `query_to_xml`, which is a SELECT |
| Paste safety (all 7 SQL files) | ✅ | Pass | Byte scan: 0 non-ASCII, 0 CR, 0 backslash, no `;` or `--` inside a literal, no `'` or `;` in a comment. "into" appears only in `INSERT INTO` (2 in A; 3 in B and its rollback, inherited). All 7 files resolve to `eol: lf` |
| Rollbacks | ✅ | Pass | The 20261140 rollback body equals the 20261138 body byte for byte. The 20261139 rollback refuses while the cleanup function names the table, locks before it counts, drops the functions and then the table without CASCADE, and restores the comment. md5 recomputed: old text `f78640736624d21c02f3739188e1d332`, equal to the 20261047 source and to the `chr(59)` rebuild; new text `1a42ae65ff4de70e9bd0dea553665363` |
| 20261140 against 20261138 | ✅ | Pass | With the ordinals normalised, the diff is: header lines 1, 4, 6–7 and 11; one step B row for `issue_report_outbox` immediately before `issue_reports` in each of the 8 plan copies; 4 G-10 tenancy rows; 4 G-18 rows keyed `issue_report_outbox_report_id_fkey` / `user_id`; the stamp. Body md5 (CR stripped) recomputed: `79331c2428909afa2acd9927d5c7f1f3`, equal to checker B row 10 |
| Registrations | ✅ | Pass | Purge `never` (U) + export exclude, 169 = 39 + 0 + 130, baseline 169, `USER_OWNED_TABLES`, generator `FULL_REMOVAL_EXTRAS` and `INBOUND_FOREIGN_KEYS` |
| Hygiene | ✅ | Pass | No `console.*` added. No backslash in the model file and none added under `lib/`. No secret. No new tracked text describes an existing platform weakness |

#### Mutation probes (byte copies, each restored and verified by sha256: 12 of 12 IDENTICAL)

| Probe | Caught by | Failing tests |
|---|---|---|
| Drop the table REVOKE | outbox text test (M-2, M-3) | 1 |
| Drop the claim function REVOKE | outbox text test (M-2, M-3) | 1 |
| Submit switched to SECURITY DEFINER | outbox text test (M-2, M-3) | 1 |
| Drop SKIP LOCKED | outbox text test (M-4 + negative control) | 2 |
| Remove the idempotency-key CHECK | outbox text test (M-1 nine CHECKs + control) | 2 |
| GRANT SELECT to anon | outbox text test (M-2, M-3) | 1 |
| Remove the F-1 post-condition | outbox text test (F-1 assertion) | 1 |
| Change the stamp in 20261140 | cleanup SQL test (drift, R-6, byte identity) | 6 |
| Change the stamp in `cleanupFunctionVersion.generated.ts` | cleanup SQL test (R-1, R-6) | 3 |
| Drop the outbox from step B in 20261140 | cleanup SQL test (drift, builders) | 7 |
| Drop the outbox from the generator's `FULL_REMOVAL_EXTRAS` | cleanup SQL test (drift on all generated files) | 12 |
| Drop the purge descriptor | purge and export suites (169 count, totals, snapshot) | 3 |

#### Issues Found

##### Bugs (must fix before commit)

None.

##### Performance Issues (should fix)

None.

##### Edge Cases (nice to fix, none blocks the apply)

1. **EC-1, Low: a missing role raises instead of returning FAIL.** In the pre-check (rows 6 and 9) and the pre-guard, `has_schema_privilege` and `has_table_privilege` raise when the role does not exist, so the operator sees an error rather than a FAIL row. The apply still stops, so this is safe. Row 5 states the role fact in words.
2. **EC-2, Low (1.3c): the claim does not filter on attempts.** A `pending` row whose `attempts` has already reached the maximum is claimed again. The reaper only dead-letters it after a lease expires. §5.4 relies on the runner dead-lettering on its last attempt, and the lead replies precedent works the same way. 1.3c's drain tests should pin "a retryable failure on the last attempt writes the dead-letter marker", and should also cover the admin Retry of a dead letter (Q5).
3. **EC-3, Low (1.3c / runbook): the rollback's row check counts every row.** The 20261139 rollback refuses on any row, sent rows included, and nothing prunes `sent` rows. So once 1.3b is live the rollback is unavailable for good. Its header says "a row is a real report still waiting for its support email", which stops being the only case after the first send. Say so in the 1.3c runbook, and decide on retention when the drain lands.
4. **EC-4, Info: lock timing on `auth.users`.** `lock_timeout = '5s'` plus the FK to `auth.users` takes a SHARE ROW EXCLUSIVE lock on `auth.users`. Under sign-in traffic the apply can time out. That fails whole, so retry it. This is the same exposure as 20261137.
5. **EC-5, Info: the idempotency CHECK has no dedicated assertion.** The CHECK-removal probe was caught by the nine-name count and its control. The key-shape assertion itself still passed, because it reads the model rather than the DDL. Coverage is adequate. A dedicated expression assertion would only make the failure clearer.

#### Test Outputs / Logs

```text
Batch 1 (outbox, 20261137, credit-lots, number guard, tailwind, businessOwnedTables): 6 suites, 192 / 192
Batch 2 (scripts/__tests__, lib/business-os/purge, lib/business-os/data-export): 46 suites, 2063 / 2063
Batch 3 (account deletion + cleanup + the 3 known suites): 48 suites, 1386 / 1392; the 6 failures are only in
  publicEndpointsAreThrottled.guard (3), bookingNextStep (2), LanguageContext.initialLanguage.render (1)
Tree check after the probes: sha256 24 / 24 OK; git diff sha256 146c9510...4e05 before and after
```

#### Final Status

- [x] All acceptance criteria for 1.3a pass. Ready for the ship drill: the user applies A, then checker A, then B, then checker B, with the pre-check run first and both checkers proven to FAIL first
- [ ] Issues found — Dev must address before commit

### QA Report — 2026-11-30 (1.3b)

**QA — 2026-11-30**
**Test mode:** full
**Strategy used:** A (Jest unit and source tests; the route through mocked seams). Added a scratch edge-case suite and a mutation harness, both kept outside the repo. Each mutant was a scratch copy wired in through a scratch Jest config `moduleNameMapper`, so no repo file was edited.
**Focus:** api, schema, security (§10, §14, §15.1, §18.2, §18.4, §18.6, task 11a)
**Skipped:** Running checker B against the development database (not available to QA). DB-level behaviour belongs to 1.3a and its apply.
**Input source:** prompt keywords from the main session

Worktree: `feature/bos-issue-reporting-1-3b` on base `0798243e`. QA edited nothing except this section. The `git status` and `git diff` fingerprints matched before and after the probes.

#### Results

| Item | Tested? | Result | Notes |
|---|---|---|---|
| Touched suites | ✅ | Pass | 18 suites, 891 / 891: route 82, IssueReportRepository 39, issue-reports `__tests__` 159 (Submit 58, SupportConfig 39, InvisibleCodePoints 7, Model 24, Area 31), template 27, platformBranding 15, environment 138 (catalogue 33, drift guard 26, classify 67, serialisation 12), migration text 44 + 30, cleanup SQL 274, eventAudience 21, Tailwind escape guard 6. Wider run (all of `lib/email`, `lib/audit`, `lib/admin/environment` and the above): 68 suites, 1,617 / 1,617 |
| I-1 seven keys in order, `p_user_id` from input | ✅ | Pass | Mutants REP-3 (key order swapped) and REP-6 (user id read from a second field) were caught by I-1 and I-2 |
| I-2 injected fields dropped | ✅ | Pass | REP-6 caught |
| I-3 invalid input, no RPC call | ✅ | Pass | REP-4 (NUL let through in the message) caught |
| I-4 to I-7 retry on 23505 only for the reference key, at most 3 attempts | ✅ | Pass | REP-1 (retry on any 23505) caught by all three I-6 outbox-key tests. REP-2 (one extra attempt) caught by I-5 |
| I-8 no message or page in logs | ✅ | Pass | REP-5 (message added to the success log) caught |
| §10.1 moved R-3, R-4, R-9, R-20, R-24, R-25 | ✅ | Pass | All six moved to `createWithSupportEmail`. The mock exposes only that method, so a leftover `create(` would throw. A source test pins that `.create(` is absent from the route |
| §10.2 re-asserted guarantees | ✅ | Pass | R-5 and R-6 unchanged. R-18, R-19 and R-23 never reach the store. R-20 and R-21 give no details outside development. R-22 sentinels unchanged |
| §18.6 / RC-10: page refused for every range, Hebrew RLM message accepted, one shared table | ✅ | Pass | Route: both ends and the middle of every range return 400 with nothing counted, and each neighbour returns 201. Mutant SUB-1 (predicate removed) failed 20 tests. INV-1 (one range dropped) and INV-2 (end made exclusive) were each caught |
| E-1 subject | ✅ | Pass | Pattern is pinned. The builder takes only two arguments. A reference with a newline or in lower case throws (scratch) |
| E-2 escaping | ✅ | Pass | TPL-1 (page not escaped) and TPL-4 (message not escaped) caught. Scratch: area and environment are escaped too, and a literal `&amp;` becomes `&amp;amp;` (escaped once, correct) |
| E-3 EC-1 encoding | ✅ | Pass | TPL-2 caught. Scratch: all **51** code points of the table are refused by the schema and rendered as `[U+XXXX]` in both parts, and no raw one survives |
| E-4 message isolate | ✅ | Pass | TPL-5 (`bdi dir="auto"` replaced by a span) caught. Scratch: a Hebrew message with RLM, RLE, PDF, RLO and PDI is accepted, and every one of those characters in the HTML lies inside the isolate |
| E-5 platform branding | ✅ | Pass | Template is listed in the branding guard |
| E-6 no link | ✅ | Pass | No `href` in the usable, none or closed variants |
| E-7 none / closed / usable wording | ✅ | Pass | TPL-3 (reply line shown for a closed account) and TPL-6 (`.invalid` shown as an address) caught. Scratch: `a@deleted.invalid.` (trailing dot) and `A@X.INVALID` read as closed |
| E-8 deterministic | ✅ | Pass | Two renders from distinct input objects are byte-equal (Buffer compare). The clock, `Math.random` and the attempt number cannot reach the output. See EC-B below |
| §15.1 config, RC-2, D-14 | ✅ | Pass | Mutants CFG-1 (`.invalid` accepted), CFG-2 (allow-list skipped), CFG-4 (empty label accepted) and CFG-5 (sender check skipped) were all caught. CFG-3 survived (see EC-A). Scratch results: display name, comma list, space list, semicolon, tab, quoted local part, trailing dot, `..`, missing local part, dotless domain, `.invalid` / `.INVALID`, empty or unset, and an address the allow-list does not list are all refused with the correct code. Surrounding whitespace is trimmed and accepted. Upper case is accepted (the allow-list compares case-insensitively) |
| Task 11a | ✅ | Pass | Row 10 is `md5(replace(prosrc, chr(13), ''))`. Recomputed independently from both the worktree and `origin/main` (body between the `$operator_cleanup$` tags): `79331c2428909afa2acd9927d5c7f1f3`, with no CR in the body, and a CRLF copy hashes the same after the strip. The file is LF on disk and the `.gitattributes` line is present. The pin has a non-vacuous CRLF control |
| No `console.*`; no message, page or email in logs | ✅ | Pass | 0 `console.*` in the 7 touched source files. The repository logs `method`, ids, reference, attempt and duration. `toError` keeps `message` and `code` only, never `details`, which carries row values. The submit function's own RAISE text is fixed. The config and the template do not log |
| `lib/__tests__/supabaseFetch.test.ts` 1 failure | ✅ | **Pre-existing, unrelated** | Failing test: "more generous in development". Expected 60000, received 20000. The test file, `lib/supabaseFetch.ts`, `jest.config.js`, `tests/` and `package.json` are byte-identical to `origin/main`, and the test imports nothing this slice touches. The cause is local: the test sets `NODE_ENV` with `Object.defineProperty(process.env, …)` without `writable` or `enumerable`, which local Node v22.19.0 rejects outside Jest (`ERR_INVALID_OBJECT_DEFINE_PROPERTY`). It fails the same way on clean main on this machine |

#### Mutation probes (scratch copies; no repo file edited)

| Probe | Caught? | By |
|---|---|---|
| INV-1 drop the U+2066..2069 range | ✅ | table pins (2 suites), encoder test, 4 failures |
| INV-2 range end exclusive | ✅ | 12 failures |
| SUB-1 page predicate removed | ✅ | 20 failures (schema + route) |
| TPL-1 page not escaped / TPL-4 message not escaped | ✅ | E-2 |
| TPL-2 page markers skipped | ✅ | E-3 |
| TPL-3 reply line for closed / TPL-6 `.invalid` treated as usable | ✅ | E-7 (2 and 3 failures) |
| TPL-5 isolate removed | ✅ | E-4 |
| CFG-1 / CFG-2 / CFG-4 / CFG-5 | ✅ | config suite |
| **CFG-3 comma removed from the refused set** | ❌ survived | see EC-A |
| REP-1 … REP-6 | ✅ | I-1, I-2, I-3, I-5, I-6, I-8 |

#### Issues Found

##### Bugs (must fix before commit)

None.

##### Performance Issues (should fix)

None.

##### Edge Cases (nice to fix, none blocks)

1. **EC-A (Low, test gap): the comma and semicolon refusals are not pinned on their own.** File: `lib/business-os/issue-reports/__tests__/issueReportSupportConfig.test.ts:95-96`. The cases "two addresses with a comma" and "with a semicolon" also contain two `@`, so the double-`@` rule refuses them first. Deleting `,` from `REFUSED_CODES` (`issueReportSupportConfig.ts`) leaves all 39 tests green. Today the behaviour is correct: `a,b@team.example` is refused. Add a single-`@` case such as `a,b@team.example` and `a;b@team.example`.
2. **EC-B (Low, a note for 1.3c, not 1.3b): the rendered HTML depends on `NEXT_PUBLIC_APP_URL`** (the wordmark URL comes from `platformEmailBranding`). The render is deterministic within one deployment, but if that variable, or `RESEND_FROM_EMAIL` in the `from` header, changes between two attempts of one row, the payload under the same idempotency key differs. That gives `invalid_idempotent_request`, which §11.4 treats as final. The 1.3c drain or the §15.3 steps should say that a change to either variable while rows are `processing` or retrying can turn one row `failed`, and the D-9 mapping should log it clearly.
3. **EC-C (Info):** the repository input schema refuses NUL in `page` but not the RC-10 code points. This is by design: the route is the only caller and refuses them, and the template marks them as defence in depth. If a second caller ever arrives, it should go through `issueReportSubmitBodySchema` or the shared predicate.

#### Test Outputs / Logs

```text
Touched suites: Test Suites: 18 passed / Tests: 891 passed
Wider run:      Test Suites: 68 passed, 68 total / Tests: 1617 passed, 1617 total
Scratch edge suite: 31 / 31 passed ("code points checked 51")
Task 11a md5 (worktree and origin/main body): 79331c2428909afa2acd9927d5c7f1f3, CR: false, CR-stripped CRLF copy: same
supabaseFetch.test.ts: 1 failed, 7 passed (unchanged from origin/main; local Node v22.19.0 defineProperty on process.env)
Mutants: 20 killed, 1 survived (CFG-3)
```

#### Final Status

- [x] All 1.3b acceptance criteria pass. **Verdict: Pass with notes.** No bug. EC-A is a Low test gap that Dev may close before commit, EC-B is a note carried into 1.3c, and EC-C is informational
- [ ] Issues found — Dev must address before commit

---

### QA Report — 2026-11-30 (1.3c)

**QA — 2026-11-30**
**Test mode:** full
**Strategy used:** A and B (Jest unit, source guards, and the cron and admin routes through mocked seams). QA also ran a scratch edge-case suite and a mutation harness, both outside the repo. As in 1.3b, each mutant was a scratch copy wired in through a scratch Jest config `moduleNameMapper`. No repo file was edited except this section.
**Focus:** api, pipeline (drain), security (tenant isolation, logs, audit, cron auth), schema (§9.2, §11, §12, §13, §16, §17, §18.2, §18.3, §18.5, tasks 12 to 16c)
**Skipped:** DB-level behaviour: the real `FOR UPDATE SKIP LOCKED` claim and the reaper SQL (no DB access; they belong to the 1.3a apply), and a live send (task 18, staging). The typecheck and `lint:hooks` were not run by QA.
**Input source:** prompt keywords from the main session

Worktree: `feature/bos-issue-reporting-1-3c` on base `06478e23`, uncommitted. The worktree changed while QA was working. Dev's K-5 copy edits to `lib/admin/health/evaluateHealth.ts`, `app/api/admin/health-summary/__tests__/route.test.ts` and `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` appeared mid-run. They are comment and copy only and were not re-run.

#### Results

| Item | Tested? | Result | Notes |
|---|---|---|---|
| Touched suites | ✅ | Pass | One run: **125 suites, 4,120 / 4,120**. It covered `lib/admin/jobs`, both `AdminJobsQueuesRepository*` and both `AdminQueueActionsRepository*` suites, `app/api/admin/jobs-queues` (all), `adminGate.writes`, `app/api/cron` (all, incl. `drainLeaseInvariant.guard`), `app/admin/__tests__/jobsQueues*` (12 render and guard suites), `lib/business-os/issue-reports` (all), `lib/cron`, `lib/audit`, `IssueReportOutboxRepository` and `IssueReportRepository`, the `authAccountRepository.callers` guard, `lib/admin/environment` (incl. `catalogueDrift.guard`, G-2), `lib/email` (incl. `platformBranding`, the 1.3b template), the 20261139 migration text test, `testAccountCleanupSql` and the Tailwind escape guard. `supabaseFetch.test.ts` was not in scope, so the known local failure did not appear |
| New suites | ✅ | Pass | Drain 49 / 49, `IssueReportOutboxRepository` 38 / 38, cron route 12 / 12, matching the counts in tasks 12, 13 and 15 |
| O-1 to O-4 (§18.2) | ✅ | Pass | Mutants RP-1 to RP-15 all killed (below) |
| D-1 two drains send once | ✅ | Pass | DR-1 (each row delivered twice), DR-2 (one runner id shared by every run), DR-3 / DR-4 (key rebuilt or varied) killed. Caveat: the atomic claim is the test's in-memory fake. The real `SKIP LOCKED` is pinned as text by the 1.3a migration test only |
| D-2 reaped row retried with the same key | ✅ | Pass | DR-4 and DR-5 (reap skipped) killed |
| D-3, D-4, 16a dead letter at MAX_ATTEMPTS | ✅ | Pass | DR-6 (`===` instead of `>=`), DR-7 (`>`), DR-8 (code instead of marker) killed. Scratch: claimed at attempts 5 and 6 with a 503, both dead-letter with the marker and `markRetry` is never called. Attempts 5 with a send gives `sent`. Attempts 4 with a 503 gives pending at +480 s (30 × 2^4) |
| D-5 / RC-1 unset or refused config, no claim; amber vs green | ✅ | Pass | DR-9 (claims anyway), DR-10 (always amber), DR-11 (never amber), DR-13 (`configured` stuck at 0), DR-14b / DR-14c (address value in the alert or quiet line) killed. **DR-12 survived** (EC-1). Scratch: production target with an allow-list that omits the address gives `not_allowlisted`, `notConfigured 1`, no claim |
| D-6 / CO-5 claimed row's own ids | ✅ | Pass | DR-15 (`findByIdForUser(row.report_id, row.id)`) killed. DR-16 (identity read with `report.data.user_id`) survived but is **equivalent**: the report was read filtered by `row.user_id`, so the two ids are always equal |
| D-7 transport options, no `ownerUserId` | ✅ | Pass | DR-17 (`ownerUserId` added), DR-18 (redaction off), DR-19 (no `timeoutMs`) killed |
| D-8 `replyTo` omitted for null / `.invalid` | ✅ | Pass | DR-20 (any non-null email), DR-21 (`.invalid` used) killed |
| D-9 mapping; RC-5 cap; `invalid_idempotent_request` final | ✅ | Pass | DR-22 (cap removed), DR-23 (`retryAfter` ignored), DR-24 (conflict retried), DR-25 (blocked retried), DR-26 (`idempotency_unsupported` retried), DR-27 (backoff off by one) killed. Scratch through the drain: `retryAfterSeconds` 5000 gives exactly +900 s. 0, −5, NaN and Infinity fall back to the backoff. A 409 with `invalid_idempotent_request` is `failed` / `idempotency_conflict` with one `EMAIL_FAILED` entry holding no code. A 409 `concurrent_idempotent_requests` is retried |
| D-10 lease lost | ✅ | Pass | DR-28 / DR-29 killed. Scratch: count 0 on `markSent`, `markRetry` and the dead-letter `markFailed` gives `leaseLost 3`, nothing counted done and nothing audited. A write *error* is neither `leaseLost` nor done (left to the reaper, as documented) |
| D-11 a throw in one row | ✅ | Pass | DR-30 (break) and DR-31 (throw marks the row failed) killed. Scratch: a rejecting report read on row 1, and separately a rejecting `sendEmail`, both leave row 1 with no write while row 2 is sent |
| D-12 logs never hold message / page / email / support address | ✅ | Pass | DR-32 (message), DR-33 (address), DR-34 (login email), DR-35 (page) killed by the `afterEach` sentinels. **DR-35b (subject logged) survived** (EC-3) |
| D-13 / RC-9 audit, no `error_code`, one flush | ✅ | Pass | DR-36 (`error_code` in details), DR-37 (`userId` dropped), DR-38 (no audit on dead letter), DR-43 (flush per row) killed |
| D-14, D-15 sources | ✅ | Pass | Read and checked: the only runtime importers of `drainIssueReportOutbox` are the cron route and `runQueueDrain.ts`, and both routes export `maxDuration = 60`. The guard is pinned in the drain test and in `drainLeaseInvariant.guard` |
| Claim failure rejects (task 13 deviation) | ✅ | Pass | DR-39 (returns an empty success instead) killed |
| C-1 cron auth fail-closed, production and preview | ✅ | Pass | CR-1 (check removed) killed. `cronAuth.ts` mutants were all killed: AU-1 (dev bypass on any deployment), AU-2 (unset secret allowed), AU-3 (unset secret allowed on preview only) |
| C-2, C-3 | ✅ | Pass | CR-2 (500 leaks the error), CR-3 (`maxDuration` 300), CR-4 (wrong run-record id) killed |
| C-4 `vercel.json` ↔ `bosCronJobs.ts` | ✅ | Pass | `vercel.json` has `/api/cron/issue-reports` at `*/5 * * * *`, last entry. The registry has the same path and schedule, `EVERY_5`, `MAX_60` (60 s, `maxDuration`) and the ten counts. BC-1 (schedule drift) and BC-4 (time limit 300) killed. **BC-2 and BC-3 (`partlyDoneWhen`) survived** (EC-2) |
| J-1 Drain now and the counts allow-list | ✅ | Pass | RQ-1 (wrong drain wired), DC-1 (count key dropped), DC-2 (extra key allowed) killed. Scratch: `pickDrainCounts('issue_report_outbox', …)` keeps exactly the ten numeric keys in order and drops an address, a message, an unknown key and a numeric string |
| J-2 figures | ✅ | Pass | AJ-1 (dead letter not by marker) and AJ-2 (item columns widened) killed. AJ-3 (`known` without `processing`) survives the repository suites alone but is killed by the wider jobs suites ("the hand-written matrix names every known status") |
| J-3 Retry / Cancel / 72 h bound | ✅ | Pass | EL-1 to EL-5 and AC-1 to AC-4 killed (retry from skipped or sent, cancel from sent, bound removed, wrong anchor, wrong cancel reason, attempts reset, key rewritten, wrong table). Scratch: retry is allowed from `failed` at 71 h and at exactly 72 h, refused 1 ms past, and refused from pending, processing, sent and skipped. Cancel is allowed from pending, failed and orphaned processing, and refused when leased, sent or skipped. The write bound is `created_at >= now − 72 h`. The retry patch is frozen and never names `attempts` or the key |
| A-1 audit pins | ✅ | Pass | `eventAudience.test.ts`: 242 / 76 / 82 / 84. Both events tagged `'bos'`, severities `info` and `warning` |
| G-1, G-2 guards | ✅ | Pass | `authAccountRepository.callers.guard`, `platformBranding`, `drain.source.guard`, `catalogueDrift.guard` green |
| "Five queues" copy | ✅ | Pass with note | Every queue-counting mention in the jobs files, dialogs, route header, lease guard and registry now says six. Two left-overs are only comments: EC-4. The two "five" in `queueItemEligibility.ts` (lines 72, 93) are correct, because they count the retryable queues, which are still five |
| 16c rollback file | ✅ | Pass | `git diff` shows exactly one removed and four added lines, all `--` header comments. No SQL line changed. The file is ASCII with 0 CR (LF). The added lines contain no `;`, no `'` and no "into". The 20261139 text test is green |
| No `console.*` | ✅ | Pass | 0 in all 21 touched non-test source files (incl. Dev's mid-run `evaluateHealth.ts`) |

#### Mutation probes (scratch copies; no repo file edited)

87 valid mutants: drain 45, repository 16, cron route and auth 7, admin jobs 15, registry 4. **80 killed, 5 survived, 2 equivalent.** DR-14 was first written with the wrong variable name, so it was invalid; it was replaced by DR-14b and DR-14c, which were both killed.

| Survived | What was changed | Why it matters |
|---|---|---|
| DR-12 | `if (due.error \|\| due.data)` → `if (due.data)`: a failed due check while not configured stays quiet and green | Task 13's documented deviation ("a failed due check is treated as something may wait") is not pinned. EC-1 |
| DR-35b | `subject: email.subject` added to the sent log line | §16 says the row log never carries the subject. The subject holds only the reference and the hint, so nothing leaks today. EC-3 |
| DR-40 | a reap error throws instead of logging and continuing | "The reaper is a safety net: a failure is logged and the claim still runs" is not pinned. EC-1 |
| BC-2 | `partlyDoneWhen` gains `configured >= 1` | §12 says "Never on `configured`". Every healthy run would turn amber. Survives all 3,145 tests of `lib/cron`, `lib/admin`, the jobs routes and the render suites. EC-2 |
| BC-3 | `partlyDoneWhen` loses `notConfigured >= 1` | RC-1's amber signal on Jobs & queues would vanish. Survives the same 3,145. EC-2 |
| DR-16, RP-16 | equivalent | DR-16: see D-6 above. RP-16: the dead-letter marker fits the column shape anyway |

#### Issues Found

##### Bugs (must fix before commit)

None.

##### Performance Issues (should fix)

None.

##### Edge Cases (nice to fix, none blocks)

1. **EC-1 (Low, test gap): two deliberate branches of the drain are unpinned.** File: `lib/business-os/issue-reports/issueReportOutboxDrain.ts:250` (a failed `hasDue` alerts with `notConfigured 1`) and `:239-244` (a reap error is logged and the claim still runs). Behaviour today is correct: QA's scratch test of the first passes. Add one D-5 case with `hasDue` returning an error, and one case with `reapStale` returning an error that still claims and sends.
2. **EC-2 (Low-Medium, test gap): the `issue-reports` job's `partlyDoneWhen` is not pinned.** File: `lib/cron/bosCronJobs.ts:939-943`. Adding `configured` (every healthy run goes amber) or removing `notConfigured` (RC-1's alert never shows amber) leaves every suite green. Add to `bosCronJobs.test.ts` an exact `toEqual` of the three conditions, or a test that `configured` never appears in any `partlyDoneWhen`.
3. **EC-3 (Info): the D-12 sentinels do not include the subject.** File: `issueReportOutboxDrain.test.ts` (the `afterEach` sentinel list). Optional: add the subject string (or its fixed prefix) to the sentinels so §16's "never the subject" is enforced.
4. **EC-4 (Info, copy left-overs): two comments still count five queues.** `app/admin/components/AdminSidebar.tsx:105` ("the five send queues"; this describes slice 5, so it may stay) and the example in `app/admin/components/layout/KpiStrip.tsx:359` ("1 of 5 queues"). Neither is user-visible: `JobsQueuesView.tsx:145` computes the count from `queues.length`.
5. **EC-5 (Info): the drain logs some values before they are sanitised.** The row-threw line logs `err.message` verbatim (`:279`), and the retry and dead-letter lines log the raw `errorCode` before the repository's RC-8 replacement (`:391`, `:400`). Both are safe today. Every thrower on the row path uses fixed messages: the repositories never throw, and the template throws a fixed error. The transport keeps only a code-shaped provider `name` (`providerErrorCodeOf`), so an address cannot reach `errorCode`. Keep it that way if a new thrower or provider is added.

#### Test Outputs / Logs

```text
Touched suites: Test Suites: 125 passed, 125 total / Tests: 4120 passed, 4120 total (163.8 s)
New suites:     drain 49/49, IssueReportOutboxRepository 38/38, cron route 12/12
Scratch edge suite: 21/21 passed (drain 14, repository RC-8 1, Jobs & queues 6)
Mutants: 87 valid; 80 killed, 5 survived (DR-12, DR-35b, DR-40, BC-2, BC-3), 2 equivalent (DR-16, RP-16)
Rollback diff: 1 line removed, 4 added, all "--" comments; ASCII, 0 CR; no ";" "'" or "into" in the added lines
console.* in touched source files: 0
```

#### Final Status

- [x] All 1.3c acceptance criteria tested (§18.2 O-1 to O-4, §18.3 D-1 to D-15, §18.5 C-1 to C-4, J-1 to J-3, A-1, G-1, G-2, tasks 16a to 16c) pass. **Verdict: Pass with notes.** No bug. EC-1 and EC-2 are test gaps that Dev may close before commit; EC-2 is the one most worth closing. EC-3 to EC-5 are informational. Tasks 17 to 19 (DevOps steps, staging verification, sign-off) are still open and are not part of this verdict
- [ ] Issues found — Dev must address before commit

---

## Commit Info

*(RM populates this section.)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-29 | Created | Dev workplan for slice 1.3 (support email through the durable outbox), planned against `feature/bos-issue-reporting-1-2b` (PR #715). Outbox table, store-first submit function, claim and reaper; migrations 20261139 and 20261140 (regenerated cleanup, with the G-18 link); drain, cron and Jobs & queues registration; English platform email with the EC-1 page encoding and the phone-only flag; one new server-only variable via DevOps; two audit events (pins 242 / 76). Carry-overs CO-1 to CO-6. Proposed split 1.3a to 1.3e, not applied. Eleven questions for SA; two read-only queries for the main session |
| 2026-11-29 | SA workplan review | Approved with changes against `origin/main` `9ba7a890`. Claims checked in code: migration numbers free, lead replies precedent, Jobs & queues points (13 source files; 4 admin route tests added), cron declaration, cron auth and run record, emailTransport options, `findUserIdentity`, generator name-keyed links, totals 169 = 39 + 0 + 130, audit pins. Live auth facts recorded (0 accounts without email). RC-1 to RC-13: not-configured alert only when a row waits, plus a `configured` count; allow-list checked before the claim; closed-account placeholder treated as no email; deterministic payload; `retryAfterSeconds` capped, retry span restated; drain callers pinned; FK names pinned; bad codes replaced, never refused; no code in `EMAIL_FAILED` details; EC-1 also refused in `page` at the route; cron auth test under `VERCEL_ENV`; environment plan rewritten by DO for today's topology; record corrections. Q1: INVOKER recommended (Barak, wording). Q8 and Q10: Barak's scope, SA opinion yes to both. Split: three PRs, a / b + c / d + e |
| 2026-11-29 | Barak's decisions | Split: "3 PRs", renumbered 1.3a (storage), 1.3b (old b + c), 1.3c (old d + e, with the DevOps steps and the Staging sign-off). Q1: "Switch to INVOKER", all three functions `SECURITY INVOKER` with a fixed `search_path` and `service_role`-only EXECUTE; requirement CR-5, SR-4 and the 1.3 row reworded. Q10: no per-account email cap ("as fewer limits as possible, this is still an MVP"); the 1.2 SA note naming the outbound caps as a backstop is superseded, and the submit limit is the only limit for the MVP. Q8: "Yes, Staging only", the flag on in Staging in 1.3c as its own DevOps step; Production stays with 1.5 |
| 2026-11-29 | SA required changes applied | RC-1 to RC-13 made in the plan body, each marked in the table under the SA review. §3 rewritten for the three sub-slices; §15.3 rewritten for today's topology (RC-12) as an outline for DO; §23 and §24 marked answered; an Environment Changes placeholder added |
| 2026-11-29 | Slice 1.3a built | On `feature/bos-issue-reporting-1-3a` from `origin/main` `9ba7a890`. Migration 20261139 (`issue_report_outbox`, named FKs, nine CHECKs, RLS with no policy, the three INVOKER functions, the `rate_limit_counters` comment) with its pre-check (9 rows, P-9 added: `service_role` bypasses RLS), checker A (19 rows) and rollback; migration 20261140 generated (stamp `71c74095ae26b328`, chained on 20261138) with checker B (10 rows); the model constants; purge `never`, export exclude, `USER_OWNED_TABLES`; count pins 169 = 39 + 0 + 130. Departures: the report id is pre-picked in the submit function, the new comment has no semicolon, P-9 added. No repository, route, drain or cron. Not applied yet |
| 2026-11-29 | SA code review (1.3a) | Approved with conditions F-1 to F-3: P-9 also proves `service_role` INSERT and SELECT on `issue_reports` (INVOKER needs them); CR-4 gains the Q10 clause; §7.3 and the checker B header name every path the refusal window covers. Every gate row confirmed able to fail; both md5 values recomputed; 20261140 diff against 20261138 is the outbox rows, the G-10 key, the G-18 link and the stamp only. `.gitattributes` +9 kept (new files only). Apply order A → B → merge → deploy ruled right, with its conditions. Tests: 38 suites, 1,587 / 1,587; number guard 6 / 6 |
| 2026-11-29 | SA code review fixes F-1 to F-3 made (Dev) | F-1: pre-check row 9 now also proves `service_role` holds INSERT and SELECT on `public.issue_reports` (still 9 rows), and the migration post-condition raises if either grant is missing (in-transaction, no row-count change); checker A is unchanged, since its scope is the objects 20261139 creates and its 19-row count is pinned. F-2: requirement CR-4 gains the Q10 clause (no per-account email cap in the MVP; the OQ-S7 dispatch caps stay). F-3: §7.3 and the checker B header name every path the window covers: the admin Danger Zone check and delete, `runCleanupDelete` / `runAccountAnonymise`, and the self-service deletion (`unavailable` / `function_out_of_date`). Text test gains three assertions |
| 2026-11-29 | QA (1.3a) | Pass with notes. Suites: 44 / 44 text test; 2,063 / 2,063 scripts + purge + export; 192 / 192 migration and guard tests; 1,386 / 1,386 account deletion and cleanup; only the known Windows failures (3 suites, 6 tests, files unchanged from `main`). Static SQL read: columns, CHECKs, claim, reaper and submit sound. Every gate row can fail. Scripts are read-only and paste-safe. Rollbacks exact, with md5 values recomputed. The 20261140 diff is as expected and its body md5 is recomputed. 12 of 12 mutation probes caught, tree restored by sha256. No bugs. Edge cases EC-1 to EC-5, two of them for 1.3c |
| 2026-11-30 | Slice 1.3b built | On `feature/bos-issue-reporting-1-3b` from `origin/main` `0798243e` (1.3a merged in #718, both migrations applied to the development database). Tasks 8 to 11 and 11a: `IssueReportRepository.createWithSupportEmail` calls `issue_report_submit` (the report and its support-email outbox row in one transaction) and `create` is removed (SA Q4); the route's step 7 uses it, with R-3, R-4, R-9, R-20, R-24 and R-25 moved; the shared invisible code point table (`issueReportInvisibleCodePoints.ts`) refuses those code points in `page` at the route and marks them in the email (RC-10); `supportEmailConfig()` reads `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` with no default and checks the allow-list before anything is claimed (RC-2), with the D-14 source test; the catalogue entry and the FEATURE_FLAGS row; the platform template `issue-report-support.ts` with the §14.4 encoding, the RC-3 wording and a deterministic render (RC-4), E-1 to E-8, and the platform branding guard; checker B row 10 now ignores carriage returns (task 11a). Nothing calls the template or the config reader yet (1.3c). No migration, no environment change |
| 2026-11-30 | 1.3b review fixes | SA code review Approved (S-1 to S-3 Low); QA Pass with notes, no bugs. Applied SA S-1: checker B row 10 now reads CRLF as LF before it hashes (`replace(prosrc, chr(13) \|\| chr(10), chr(10))`), so a lone CR still fails; pin updated with a CRLF and a lone-CR control. Main session ran the new row 10 expression read-only on the development database: the old form false, the new form true, no lone CR. Applied QA EC-A: comma and semicolon cases with a single at sign added to the config test. Carried to 1.3c (QA EC-B): the logo URL (`NEXT_PUBLIC_APP_URL`) and the sender (`RESEND_FROM_EMAIL`) are part of the payload under one idempotency key, so changing either between two attempts of a row ends it `failed` with `invalid_idempotent_request`; the 1.3c drain or its §15.3 steps say so. SA S-2 and S-3 deferred as ruled |
| 2026-11-30 | Slice 1.3c code built (tasks 12 to 16, 16a to 16c) | On `feature/bos-issue-reporting-1-3c` from `origin/main` `06478e23` (1.3b merged in #721). `IssueReportOutboxRepository` (claim, `hasDue`, reaper, four compare-and-set writes, RC-8 fallback); the drain `drainIssueReportOutbox` (reap, config gate with RC-1, claim, per-row delivery on the claimed row's ids, §11.4 mapping, RC-5 cap, one bounded audit flush); audit events `BOS_ISSUE_REPORT_EMAILED` / `_EMAIL_FAILED` (pins 242 / 76); cron route `/api/cron/issue-reports`, `vercel.json` and the job and queue rows in `bosCronJobs.ts`; the sixth queue on Jobs & queues across the two admin repositories, four `lib/admin/jobs` modules, four dialogs / panel and their tests, the four admin route tests included. 16a: a try at or past the maximum dead-letters on a retryable failure (an admin-retried dead letter gets its one more try, SA Q5). 16b: the two payload variables documented in the drain header, §15.3 and §19. 16c: §6.6 Rollback and retention, the rollback header comment corrected, retention raised as open Q12. Deviations recorded under task 13 and task 16. Tasks 17 to 19 follow the deploy; no environment change made |
| 2026-11-30 | 1.3c review fixes | SA code review approved; its two Low K-5 comment fixes were applied by the main session (`evaluateHealth.ts`, `ADMIN_IDENTIFICATION_AND_ACCESS.md`, the health-summary route test). QA passed with notes; Dev closed QA EC-1 to EC-4, tests and comments only: EC-1, two drain tests (a failed due check while not configured alerts with `notConfigured 1` and claims nothing; a failed reap is logged and the claim still runs and sends); EC-2, `bosCronJobs.test.ts` pins the `issue-reports` amber rule exactly (`failed`, `deadLettered`, `notConfigured` at least 1; `configured` alone is never amber), evaluated with the recorder's own `isPartlyDone`, with negative controls for adding `configured` and dropping `notConfigured`; EC-3, the subject joins the D-12 log sentinels; EC-4, the queue count in the comments of `AdminSidebar.tsx` and `KpiStrip.tsx` reads six. No product code changed and no bug found |
| 2026-12-01 | DO environment plan (task 17, RC-12) | [Environment Changes](#environment-changes) written for 1.3c, awaiting SA review; nothing executed. Snapshot by role: the 1.3c deploy READY on `37af8df` on the production target that serves the Staging role; outbox and reports empty, no `issue-reports` run yet; the env-list read was cut, so the presence of five of the six names on the production target is owed by the user from the dashboard. Steps: snapshot; flag on (production target only) with its own redeploy and the 404 to 401 probe; negative probe; support variable before the allow-list entry, each with its own redeploy and a probe that can fail (the not-configured code moves from unset to not allow-listed, then one email); the production address left for re-planning per RC-12 (d) and (e). Departures D-1 to D-4 and open points 1 to 3 for SA |
| 2026-12-01 | SA review of the environment plan (RC-12) | Approved with changes against `37af8df`. D-1 to D-4 approved (D-4 widened: a bearer call writes a cron run row too). Open point 1: no allow-list is created where absent and no entry removed; S-6 met by steps 4 and 5 in Branch A, Jest only (D-5, config tests) in Branch B. Open point 2: bearer calls by the user only. Open point 3: three reports, one account. SA corrected step 3's sender claim (the sender is checked last, so step 3 cannot see it) and added: the EC-1 gate before step 2, the step 2 undo scope, the sender failure at steps 4 and 5, the hold-still window through S-5, S-5's "not probed" rule, and the end state per Q8. §15.3 step 3 and §19 lead, S-2, S-5, S-6 amended. Steps 1 to 5 cleared for the user once the gate is met; step 6 not cleared |
| 2026-12-02 | Superseded by slice 1.3d (SA 1.3d RC-1, RC-7) | Barak reversed D-14: problem reports go to the `support_email` setting and `BUSINESS_OS_ISSUE_REPORT_SUPPORT_EMAIL` is removed. Notes added, text kept: §11.5 (the `..._unset` code removed, `..._unreadable` added under SA ruling A′), §15.1, §15.3 outline rows 1, 3, 5, 7, 8, §18.3 D-14, §19 S-3, S-4, S-6 and the S-2 to S-7 clearance, and in Environment Changes the top status, the EC-1 gate clause, steps 3 to 5, EC-3 D-3, E-1 / E-7 and the "Cleared:" line (SA withdrew the clearance of steps 2 to 5 and S-2 to S-7). Recorded by role: step 2 (the flag) was already executed on the production target on 2026-12-01 and its 404 → 401 probe passed on build `2dd1186`. DevOps re-plans the window after 1.3d merges, with SA review. [Slice 1.3d workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md) |
