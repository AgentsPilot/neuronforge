# Workplan: Business OS Issue Reporting — Slice 1.4 Customer Acknowledgement ("We got it" email)

> **Last Updated**: 2026-12-04

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md), slice **1.4**, with CR-2, CR-5, CR-6, CR-7, CR-8, CR-13, CR-17, CR-18, SR-4, SR-5, SR-9, SR-10, OQ-S10, OQ-B11
**Template (approved by Barak 2026-12-04):** [BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md): W-1 (a) no name, W-2 (a) no submission time, W-3 (a) keep the "write to us at {supportEmail}" line. The wording is fixed; this workplan does not restate or change it
**Previous slices:** [1.3 workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md) (1.3a #718, 1.3b #721, 1.3c #723), [1.3d workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md) (#727; SA ruling A′; Staging sign-off 2026-12-04)
**Branch:** 1.4a: `feature/bos-issue-reporting-1-4a` (cut by RM from `origin/main` `0f585b30`, renamed from `feature/bos-issue-reporting-1-4` after Barak's split decision). 1.4b: cut after 1.4a merges
**Date:** 2026-12-04
**Status:** 1.4b Code Complete (2026-12-04) on `feature/bos-issue-reporting-1-4b`, awaiting SA code review; see [Dev implementation notes (1.4b)](#dev-implementation-notes-14b). Earlier: 1.4a Code Complete (2026-12-04), awaiting SA code review; nothing applied, nothing committed. SA approved the workplan with changes RC-1 to RC-12, all folded in (see the RC table under [SA Review Notes](#sa-review-notes)). Barak decided Q-B1 (split) and Q-B2 (Spanish gets English). The apply (task 10) waits for DO's Environment changes section and SA's review of it (RC-10)

## Overview

Slice 1.4 sends the customer one "We got it" email per problem report, in the account's language, through the outbox and drain built in 1.3. It adds a second outbox `kind`, `acknowledgement`. The report, its support-email row and its acknowledgement row are written in **one transaction** by the existing store-first function `public.issue_report_submit`, which a small migration replaces in place (same signature, same lockdown) and whose two CHECK constraints it widens. The drain gains a per-kind readiness check and a second delivery branch: the recipient is the claimed row's own account email, read live; the Reply-To and the "write to us" line are the support address from the `support_email` setting, read once per run as in 1.3d. A phone-only account, a closed account and (off production) an address not on the recipient allow-list close the row as `skipped` with no send. The send is keyed `issue-report:{outboxId}` like every row. Because the slice mixes a migration with code, §3 proposes splitting it into **1.4a** (storage) and **1.4b** (the send); Barak decides.

---

## Table of Contents

1. [Approved Scope](#1-approved-scope)
2. [Analysis Summary](#2-analysis-summary)
3. [Proposed Split: 1.4a and 1.4b](#3-proposed-split-14a-and-14b)
4. [Design Choices](#4-design-choices)
5. [Migration: Second Kind and the Submit Function](#5-migration-second-kind-and-the-submit-function)
6. [The Drain: Per-kind Readiness and the Acknowledgement Branch](#6-the-drain-per-kind-readiness-and-the-acknowledgement-branch)
7. [The Acknowledgement Email](#7-the-acknowledgement-email)
8. [Open Question for SA: an Unreadable Support Setting](#8-open-question-for-sa-an-unreadable-support-setting)
9. [Tenant Isolation](#9-tenant-isolation)
10. [Logging](#10-logging)
11. [Audit Events](#11-audit-events)
12. [Admin Jobs and Queues](#12-admin-jobs-and-queues)
13. [Environment, DevOps and Staging Verification](#13-environment-devops-and-staging-verification)
14. [Files to Create / Modify](#14-files-to-create--modify)
15. [Tests](#15-tests)
16. [Risks](#16-risks)
17. [Out of Scope](#17-out-of-scope)
18. [Open Questions](#18-open-questions)
19. [Task List](#19-task-list)
20. [SA Review Notes](#sa-review-notes)
21. [QA Testing Report](#qa-testing-report)
22. [Commit Info](#commit-info)
23. [Change History](#change-history)

---

## 1. Approved Scope

Requirement §8, slice 1.4 row, verbatim:

> ⬜ A second outbox `kind`; sent only to the signed-in account's own email, in their language; skipped for a phone-only account · ⬜ `replyTo` = the support address; platform branding; `redactRecipientInLogs: true` (OQ-S10, SR-9) · ⬜ Fixed template, approved by Barak; no promises (CR-13, OQ-B11) · ⬜ Sent once through the 1.3 outbox with its idempotency key · ⬜ Test covers both languages

Decisions that bind this slice:

| # | Decision | Source |
|---|---|---|
| B-1 | Acknowledgement Reply-To = the support address; phone-only accounts skip the acknowledgement (the support email already says so) | OQ-S10 (SA) |
| B-2 | The support address is the `support_email` setting read through `resolveSupportEmail`, once per drain run. `config`, `missing`, `empty`, `invalid` → the resolver's address; `read_error` → support-email rows wait, `issue_report_support_address_unreadable`, attempts unspent | 1.3d, SA ruling A′ |
| B-3 | Store first: a report and its outbox rows are written in one transaction by a `SECURITY INVOKER` function locked down per SR-4; "every outbound effect is one row with a `kind`" | CR-6, SR-4, OQ-S5 |
| B-4 | Key `issue-report:{outboxId}`; extend the existing §8.1 drain per kind, never a second drain | CR-6, SR-5, OQ-S1 |
| B-5 | The text is the approved template; no name, no time, keep the write-to-us line; placeholders `{reference}` and `{supportEmail}`, each isolated left-to-right (`<bdi>` in HTML, U+2068 / U+2069 in plain text, the `exportRequestedEmail.ts` precedent) | OQ-B11, Barak 2026-12-04 |
| B-6 | New `issue_report.*` events registered in `lib/audit/events.ts` and `lib/audit/eventAudience.ts`; details hold no delivery code (1.3 RC-9) | SR-6, RC-9 |
| B-7 | One slice at a time; split only if more than a few days or a migration is mixed with code | Barak |

---

## 2. Analysis Summary

Facts checked on this branch (`0f585b30`):

| # | Fact | Where |
|---|---|---|
| F-1 | The kind CHECK is `kind IN ('support_email')` and the unique key `(report_id, kind)` already exists, so one acknowledgement row per report is enforced by the table once the kind is allowed | `supabase/migrations/20261139_issue_report_outbox.sql` |
| F-2 | `issue_report_submit(uuid, text × 6)` inserts the report and one outbox row (`'support_email'`), INVOKER, fixed `search_path`, EXECUTE for `service_role` only. The route calls it through `IssueReportRepository.createWithSupportEmail`; neither the route nor the repository names the kind | 20261139; `lib/repositories/IssueReportRepository.ts` |
| F-3 | The claim function takes `p_kinds text[]` and the reaper is kind-agnostic: neither changes | 20261139 |
| F-4 | The skip-reason CHECK allows `cancelled_by_admin`, `report_missing`, `account_missing` only | 20261139 |
| F-5 | The model's header already says "1.4 adds the acknowledgement with its own migration"; the drain's says "1.4 adds the acknowledgement with its own readiness check". `DRAIN_KINDS` is an explicit list, separate from the model's kinds | `issueReportOutboxModel.ts`, `issueReportOutboxDrain.ts` |
| F-6 | The repository's row Zod and `isKindList` / `markSkipped` read the model constants, so they follow the model with no code of their own | `lib/repositories/IssueReportOutboxRepository.ts` |
| F-7 | `issueReportAccountEmailState(email)` already classifies the live login email as `usable` / `none` / `closed` (`.invalid` placeholder); the drain reads it with `authAccountRepository.findUserIdentity(row.user_id)` | `lib/email/templates/issue-report-support.ts`, the drain |
| F-8 | The account's language: `resolveUserLanguage({ profileLanguage, preferredLanguage })` prefers `business_profiles.language`, then `user_preferences.preferred_language`, default `en`; values `en`, `es`, `he`. The header explains why the profile wins (a defaulted preference row once outranked a chosen language). Readers: `businessProfileRepository.findLanguage(userId)` and `userPreferencesRepository.findPreferredLanguage(userId)`, both `user_id`-scoped; precedent caller `planCancelEmailDeps.ts` | `lib/business-os/userLanguage.ts` |
| F-9 | `platformEmailBranding(locale)` and `wrapInBrandedTemplate` set `lang` and `dir` from the locale; the base template has **no preheader slot**. Importers of `platformBranding` are pinned by `lib/email/__tests__/platformBranding.test.ts` | `lib/email/` |
| F-10 | `checkOutboundRecipients` is pure; the guard is on off production, or wherever `EMAIL_RECIPIENT_ALLOWLIST` is present, and then fails closed | `lib/email/recipientAllowList.ts` |
| F-11 | The 20261140 cleanup function reviews foreign keys; 1.4 adds no foreign key, table or bucket, so it needs no regeneration and no purge / export change | `20261140_…sql`, `lib/business-os/purge/descriptors.ts` |
| F-12 | The 20261139 migration text test pins the model's kinds and skip reasons to the 20261139 CHECK text (M-1); it will fail once the model gains a kind unless it pins the 1.3a values as a fixed list | `supabase/migrations/__tests__/issue-report-outbox.migration.test.ts` |
| F-13 | `DangerZonePanel.test.ts` lists every use of the support address (U-1 to U-9) and forbids naming the code default outside three files, comments included | `components/business-os/purge/__tests__/DangerZonePanel.test.ts` |
| F-14 | The queue is labelled "Problem report emails" in `lib/cron/bosCronJobs.ts` (job and queue); the kind label map, the Drain now / Retry / Cancel copy all speak of "the support mailbox" only | `lib/admin/jobs/buildQueueItemsView.ts`, `app/admin/components/jobs/*Dialog.tsx` |
| F-15 | Next free migration number on `origin/main`: **20261141** (reserve at implementation; the number guard enforces uniqueness) | `supabase/migrations/` |

Columns named in this plan that are not already in the outbox migration: `business_profiles.language` and `user_preferences.preferred_language`. Both are read today by the repository methods in F-8, in production use. Task 2 re-verifies them on the live development schema with `business-os-schema-check` before code is written.

---

## 3. Proposed Split: 1.4a and 1.4b

The slice mixes a migration with code, so under Barak's rule a split is proposed. Total effort is about 3.5 to 4 days.

| Sub-slice | Contents | Size |
|---|---|---|
| **1.4a — storage** | Migration 20261141 (both CHECKs widened, the submit function replaced), pre-check, checker, rollback; model constants; the 20261139 test re-pinned to fixed 1.3a values (F-12); new migration text test; the Jobs and queues kind label. **Applied once, to the shared development / Staging-role database, before 1.4a merges** (RC-1), after SA code review, Barak's diff approval and SA's review of DO's Environment changes section | ~1 day |
| **1.4b — the send** | Template, per-kind readiness, the drain's acknowledgement branch, language, audit events, admin copy, docs; then the Staging sign-off. **No apply in 1.4b** (RC-1) | ~2.5 to 3 days |

**Decided by Barak 2026-12-04: split** (Q-B1).

Why this split is clean:

- **The 1.4a code is inert.** It adds a kind to the model, which only widens what the repository's Zod accepts; `DRAIN_KINDS` (F-5) stays `['support_email']`, so nothing is claimed for the new kind.
- **The deployed 1.3 code keeps working against the new schema** (SA verified: the drain claims and `hasDue`s `support_email` only; the admin readers label an unknown kind "Other"; Cancel writes `cancelled_by_admin`, which both CHECKs allow). So the apply is supabase-ops §4 case 1: before the merge.
- **The gap is on the live Staging-role deployment** (RC-1; *corrected, the first draft said "development only"*). The development and Staging-role databases are **one database**, and its cron drains every five minutes. Between the apply and the 1.4b deploy, every report filed there gets an acknowledgement row that the deployed drain never claims: it counts as due and waiting on Jobs and queues, and is sent late once 1.4b is live (allow-listed addresses only). **Hold: no Staging test report between the apply and the 1.4b deploy.** A report filed in the gap is accepted as getting a late "we got it".

The alternative was **one PR**, which would remove that gap and save a PR. SA had no safety objection to either.

---

## 4. Design Choices

| # | Choice | Why |
|---|---|---|
| D-1 | **The acknowledgement row is written in the same transaction as the report and the support row**, by replacing `issue_report_submit` in place (same signature) | B-3: every outbound effect is a row with a kind, stored first. An insert after the call would let a crash between the two lose the acknowledgement; a drain-side "make the row when the support email is sent" would tie the customer's email to the support email's fate. Same signature means no route, repository or grant change (F-2) |
| D-2 | **The row is written for every report**, phone-only included; the drain decides at send time and closes it `skipped` | The submit route would need a second identity read to decide, and the answer can change before the send (an email added, an account closed). One decision point, at send time, with the same `issueReportAccountEmailState` the support email uses (F-7), so the support email's "no email on record" line and the skip always agree. A skipped row is also the audit trail that the customer was not emailed and why |
| D-3 | **New skip reasons:** `no_account_email` (state `none`), `account_closed` (state `closed`), `recipient_not_allowlisted` (the per-row allow-list check, off production) | Distinguishable on Jobs and queues and in the database; each fits the skip-reason CHECK, which the migration widens |
| D-4 | **Recipient = the live login email of the claimed row's `user_id`**, never stored on the row and never from the request | CR-2 ("only to the signed-in account's own email address on record"); the outbox row stays address-free (1.3 design) |
| D-5 | **Per-row allow-list pre-check** (`checkOutboundRecipients([address])`, pure) before the send; refused → `skipped`, `recipient_not_allowlisted` | The recipient differs per row, so it cannot be checked once per run like the support address. The transport asks callers to close a blocked send as skipped (a retry gets the same answer). Pre-checking avoids a provider call and keeps such rows out of `failed`, where they would read as an incident on Staging. The transport's own `blocked` stays a backstop and keeps the 1.3 mapping (`failed`) |
| D-6 | **Language read at send time**, `resolveUserLanguage` (F-8); `he` → Hebrew; `en` → English; **`es` → English** (no approved Spanish text, Q-B2); nothing stored → English | The requirement's "account's chosen language"; the established server-side resolver. A failed read of either column → **retryable `read_failed`**, not a silent fallback, because the language is part of the payload under the key: an English attempt that the provider accepted followed by a Hebrew retry would end the row `idempotency_conflict` (this deliberately differs from the plan-cancel email, which sends once with no key) |
| D-7 | **Readiness per kind, computed once per run from the one setting read.** Support email: unchanged (A′, allow-list, sender). Acknowledgement: the same source policy, the same shape check on the support address, the sender; **no allow-list check on the support address** (it is a Reply-To and a line of text, not a recipient) | One read per run stays (1.3d D-16). A kind that is not ready is not claimed; the other kind still runs |
| D-8 | **New audit events** `BOS_ISSUE_REPORT_ACKNOWLEDGED` and `BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED` rather than reusing `EMAILED` / `EMAIL_FAILED` with the kind in details | CR-8 lists "customer notified" as its own state change; the owner-facing label (1.5) differs ("we emailed you a confirmation" vs "your report was emailed to support"). Alternative for SA: reuse with `kind` (Q-S3) |
| D-9 | **No back-fill** for reports stored before the migration | A "we got it" email days late confuses more than it helps; the only such reports are test reports on development and Staging |
| D-10 | **Keep the method name `createWithSupportEmail`**, with its header updated ("the report and its outbox rows (support email and acknowledgement)") | A rename touches the route, its tests and the 1.3 guard tests for no behavioural gain. Ruled by SA (Q-S6): keep |

---

## 5. Migration: Second Kind and the Submit Function

### 5.1 Files

| File | Purpose |
|---|---|
| `supabase/migrations/20261141_issue_report_acknowledgement.sql` | The migration, one `BEGIN; … COMMIT;` |
| `scripts/precheck-issue-report-acknowledgement.sql` | Pre-check |
| `scripts/check-issue-report-acknowledgement-migration.sql` | Checker |
| `supabase/SQL Scripts/20261141_issue_report_acknowledgement_rollback.sql` | Rollback |
| `supabase/migrations/__tests__/issue-report-acknowledgement.migration.test.ts` | Migration text test |

### 5.2 Outline

1. `SET LOCAL lock_timeout = '5s'`.
2. **Pre-guard** (refuse, nothing applied): the table exists; the kind CHECK definition is exactly the 1.3a one and the skip-reason CHECK exactly the 1.3a one (`pg_get_constraintdef`); the live `issue_report_submit` body hashes to the 20261139 body, so a hand-edited function refuses; `anon` / `authenticated` cannot create in `public`. **Body hash rule (RC-2), used in every file of this migration (migration, pre-check, checker, rollback):** `md5(replace(prosrc, chr(13), ''))`, never `pg_get_functiondef` (the server renders its own header). The 1.3a apply stored the pasted bodies with CRLF on this database, so an unnormalised hash would refuse a correct database. The attributes (INVOKER, volatility, owner, `search_path`, ACL) stay separate catalog checks, as in 20261139 post-condition 9.
3. Drop and re-add `issue_report_outbox_kind_check` as `kind IN ('support_email', 'acknowledgement')`, same name.
4. Drop and re-add `issue_report_outbox_skip_reason_check` with the three D-3 values added, same name. (A brief ACCESS EXCLUSIVE lock while each CHECK validates; the table is small, and the lock timeout bounds the wait.)
5. `CREATE OR REPLACE FUNCTION public.issue_report_submit(...)`: same signature, `SECURITY INVOKER`, `VOLATILE`, the same fixed `search_path`; inserts the report, the `support_email` row and an `acknowledgement` row, each with its own `gen_random_uuid()` id and key `'issue-report:' || id`; returns the report as today. `CREATE OR REPLACE` keeps the owner and the ACL; the REVOKE / GRANT pair is repeated anyway so the file states the lockdown (SR-4).
6. **Post-conditions:** both CHECK definitions are the new ones; still nine CHECKs and two unique keys; the function is INVOKER, volatile, same owner as the table, the fixed `search_path`, no PUBLIC entry in its ACL, EXECUTE for `service_role` only (not `anon`, not `authenticated`); its body inserts exactly two outbox rows with the two kinds; table privileges unchanged (the 1.3a post-condition 2 and 3 loops reused).
7. `NOTIFY pgrst, 'reload schema'`.

The header states the timing (§5.5, with the RC-1 correction, because supabase-ops copies the header's timing into the plan), the pre-check, checker and rollback paths, and that no foreign key, table or bucket is added (F-11).

**Paste safety (RC-3)** for the two files the user pastes (migration, rollback): no `;` inside a string literal; **the word "into" never appears in a string literal or a comment** (the Supabase editor misreads it even quoted; `INSERT INTO` as SQL is fine); one `BEGIN; … COMMIT;`. The text test asserts both rules.

### 5.3 Pre-check and checker

- **Pre-check** (read-only, run by DO or the main session through `begin read only; …; commit;`): the 1.3a CHECK definitions and function hash are present; no row has a kind or skip reason outside the 1.3a sets; the number 20261141 is free.
- **Checker:** one row per fact (both CHECK definitions, the function hash of the new body, INVOKER, `search_path`, ACL, EXECUTE per role, the table privilege set, nine CHECKs). **On the pre-apply state the CHECK and function rows read `FAIL`** (supabase-ops step 2b), proven before the paste.

### 5.4 Rollback

Inside its one transaction, in this order (RC-4):

1. `LOCK TABLE public.issue_report_outbox IN SHARE ROW EXCLUSIVE MODE`, so a live submit cannot add an acknowledgement row after the count.
2. Count acknowledgement rows and rows with a new skip reason; refuse if any exist.
3. Restore the 20261139 function body (same signature, attributes and REVOKE / GRANT).
4. Narrow both CHECKs back to the 1.3a sets.
5. md5-check the restored body (RC-2 form) and both CHECK definitions.
6. `NOTIFY pgrst, 'reload schema'`.

Used in the same sitting if the checker fails after the apply. **Once any acknowledgement row exists, this rollback is unusable by design** (even a cancelled row blocks it). The undo is then a code revert of 1.4b, with the rows left in place: "No known undo for data".

### 5.5 Timing (supabase-ops §4 test)

*Corrected per SA RC-1 (Q-S4).* The development database and the Staging-role database are **one database**. So there is **one apply, before the merge of 1.4a** (case 1: the deployed 1.3 code keeps working against the new schema; SA verified it), after 1.4a's SA code review, Barak's diff approval and SA's review of DO's Environment changes section. Hold Staging test reports from the apply until 1.4b is live (§3). DO confirms, by role, whether any **other** database is drained by a deployment of this code; any such database follows the same rule. A database without 20261139 refuses at the pre-guard; any future Production apply runs 20261139 and 20261140 first.

---

## 6. The Drain: Per-kind Readiness and the Acknowledgement Branch

### 6.1 Run order (changes in bold)

1. Reap (unchanged).
2. Read the setting once: `resolved = await resolveSupportEmail(logger, { runnerId })` (unchanged). **Then two pure readiness checks from that one result:** `supportEmailConfig(resolved)` (unchanged) and **`acknowledgementConfig(resolved)`** (new, §6.2).
3. **Ready kinds** = the kinds whose config is ready. **For the kinds that are not ready**, `hasDue(notReadyKinds)`: due (or a failed due check) → `notConfigured = 1`, one alert line per not-ready kind with its `code` and `kind`; not due → one info line. **If no kind is ready, return** (as today).
4. Claim `readyKinds` only (the claim function already takes the list, F-3).
5. Per row: **dispatch on `row.kind`** to `deliverSupportEmail` (today's `deliver`, renamed, unchanged) or `deliverAcknowledgement` (§6.3). **RC-11:** a `switch (row.kind)` with a `never` check, so a third kind added to the model without a delivery branch fails the typecheck; the runtime throw (left to the reaper) stays for the impossible case.
6. One bounded audit flush (unchanged).

`configured` keeps its 1.3 meaning, the support email's readiness, which is also "every kind ready": support readiness checks everything the acknowledgement checks plus the allow-list (D-7). DevOps probes that read `configured` stay valid. No new count is added. **RC-8:** a table test over every resolver source and every sender and allow-list state pins "support ok ⇒ acknowledgement ok"; a test also forces the acknowledgement-only not-ready branch and checks its alert line names `kind: 'acknowledgement'`, with `hasDue` called per not-ready kind.

### 6.2 `acknowledgementConfig(resolved)` (new pure module)

`lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts`, beside the support config, same style (server-only, no I/O, never logs, no regex, no backslash).

| Step | Result |
|---|---|
| `source === 'read_error'` | not ready, `issue_report_support_address_unreadable` (Option W, ruled by SA, §8) |
| The resolved address fails `isSingleBareAddress` or is on the `.invalid` domain | not ready, `issue_report_support_address_invalid` |
| No platform sender | not ready, `issue_report_sender_unset` |
| Otherwise | ready: `{ supportAddress, from: 'AgentPilot <sender>' }` |

The codes are the existing ones (the log line carries `kind`, so the two kinds are told apart without new codes). It reuses `isSingleBareAddress` and `ISSUE_REPORT_SENDER_NAME` from the support config.

### 6.3 Delivering one acknowledgement row

Every read is keyed on the claimed row's own ids (CO-5). **The report read stays first** (SA tenant ruling, RC-7): `findByIdForUser` is what binds the row to its report, so a row whose `user_id` is not its report's owner reads as `report_missing` and is skipped before any identity read. The allow-list check stays before the language reads, so a refused row costs no language read (SA optimisation).

| Step | On failure |
|---|---|
| `issueReportRepository.findByIdForUser(row.report_id, row.user_id)` | error → retryable `read_failed`; none → `skipped` `report_missing` |
| `authAccountRepository.findUserIdentity(row.user_id)` | error → retryable `read_failed`; none → `skipped` `account_missing` |
| `issueReportAccountEmailState(identity.email)` | `none` → `skipped` `no_account_email`; `closed` → `skipped` `account_closed` |
| `checkOutboundRecipients([address])` | refused → `skipped` `recipient_not_allowlisted` (D-5) |
| **RC-6:** `findLanguage(row.user_id)` first; `findPreferredLanguage(row.user_id)` **only** when the profile gives no usable value; then `resolveUserLanguage`, then the D-6 mapping to `en` / `he` | an error on a read that decides the answer → retryable `read_failed`; a preference read that is never needed cannot fail the row |
| Render (§7), then `sendEmail` | per `classifyIssueReportSend`, unchanged |

The send: `kind: 'transactional'`; `to: [the account's address]`; `from: config.from`; `replyTo: config.supportAddress`; the subject, HTML and text from the template; `idempotencyKey: row.idempotency_key` (read, never rebuilt); `timeoutMs: 4_000`; `redactRecipientInLogs: true`; **no `ownerUserId`**.

Closing the row: `sent` → `markSent` + `ACKNOWLEDGED` audit; final → `markFailed` + `ACKNOWLEDGEMENT_FAILED`; retryable → backoff or dead letter at the maximum + `ACKNOWLEDGEMENT_FAILED` on the dead letter. The shared helpers (`closeRetryable`, `closeSkipped`, `recorded`, `auditEntry`) take the kind so log messages and the audit action follow it; `closeSkipped`'s reason type widens to the model's skip reasons.

### 6.4 Send once

- **Structural:** the `(report_id, kind)` unique key allows one acknowledgement row per report (F-1).
- **Concurrency:** the same `FOR UPDATE SKIP LOCKED` claim; two concurrent drains send each row once (the existing D-test extended to a mixed batch).
- **Retry:** only with the row's own key; a reaped row is retried with it; dead letter at 5 attempts; admin Retry as in 1.3.
- **Payload stability under the key** (1.3 RC-4): the render is a pure function of the reference, the language and the support address; no clock, no random value. Inputs that can change between attempts are listed in §16 (K-1).
- **Drain header (RC-12)** gains: the acknowledgement's payload inputs under the key (login email, language columns, `support_email`, sender, app URL; K-1); why a failed language read retries instead of falling back (D-6, against the unkeyed plan-cancel email); Option W for the acknowledgement.

### 6.5 Batch and lease

Each report now makes two rows, so a batch of 10 is about five reports. An acknowledgement row costs four reads and one send; the worst case (10 sends at the 4 s timeout plus the reads) stays inside the 60 s `maxDuration` and the 90 s lease. Constants unchanged.

---

## 7. The Acknowledgement Email

**File:** `lib/email/templates/issue-report-acknowledgement.ts`, modelled on `issue-report-support.ts` and `exportRequestedEmail.ts`.

- **Signature:** `renderIssueReportAcknowledgementEmail({ reference, supportEmail, language }): { subject, html, text }`, `language` in `'en' | 'he'`. Pure and deterministic; two renders of the same input are byte-equal.
- **Copy:** an exported constant holding the approved English and Hebrew text **exactly** as in the template doc (subject, body, sign-off). A test compares it to the doc's text blocks, so the code cannot drift from the approved wording.
- **Preheader:** not rendered. The doc marks it optional, and the base template has no preheader slot (F-9); adding one would change every email. If Barak wants it, it is a follow-up.
- **Subject (CR-7, SR-9):** built only from the format-checked reference (`ISSUE_REPORT_REFERENCE_PATTERN`; throws otherwise), because the transport logs the first 50 characters of subjects. In Hebrew the reference is isolated with U+2068 / U+2069.
- **Isolation (B-5):** `{reference}` and `{supportEmail}` wrapped in `<bdi>` in HTML and in U+2068 / U+2069 in the plain-text part, in Hebrew only (English needs neither), the `exportRequestedEmail.ts` rule. The isolate characters are built with `String.fromCharCode`, so no backslash escape appears in `lib/` (the Tailwind scan hazard).
- **Escaping (CR-17, SR-10):** both values HTML-escaped once with `escapeHtml`, where they enter the markup.
- **Branding:** `platformEmailBranding(language)` and `wrapInBrandedTemplate`, which set `lang` and `dir`; the new file is added to the `platformBranding` importer allow-list (F-9).
- **No promises (CR-13):** guaranteed by the fixed approved text; a test asserts that neither language's copy contains a date, a digit other than in the reference, or the words the requirement forbids (a guard against later edits, not a wording review).
- **The support address:** passed in by the drain from the one per-run read; the template never names or imports the code default (F-13).

---

## 8. Open Question for SA: an Unreadable Support Setting

**Ruled by SA 2026-12-04 (Q-S1): Option W (wait).**

The acknowledgement carries the support address twice: as the Reply-To and in the "write to us" line. Under A′ the resolver returns its default with `source: 'read_error'` when the setting cannot be read.

| | **Option W — wait (Dev recommends)** | **Option S — send with the resolver's address** |
|---|---|---|
| Behaviour | Acknowledgement rows are not claimed that run, attempts unspent; `notConfigured` and the alert line when one is due, with `kind: 'acknowledgement'` and `issue_report_support_address_unreadable` | Sent with the default inbox as Reply-To and in the text |
| Wrong-inbox risk | None | When an admin has configured another address, the customer's reply goes to the default inbox, and the default address is printed in mail the customer keeps |
| Payload under the key | Stable | The address can differ between two attempts of one row (default on one run, configured on the next) → `idempotency_conflict` |
| Cost | One run (5 minutes) of delay while the read fails | None |
| Consistency | Same rule as the support email (A′) | Differs from the support email |

`config`, `missing`, `empty` and `invalid` behave exactly as A′ for both kinds: the resolver's address is used.

---

## 9. Tenant Isolation

Per `tenant-isolation-guard`: the drain runs as the service role and acts on a claimed row, so the runner is the boundary.

- The claim is cross-account by design (`⟨unscoped-by-design⟩`, unchanged). After it, **every read is keyed on the claimed row's own `report_id` and `user_id`**: the report (`findByIdForUser`, filters both), the identity, both language reads (`.eq('user_id', …)`). Nothing from another row, a request or a setting selects an account.
- The **recipient** comes only from the identity of `row.user_id`; the row stores no address; no request field reaches it (CR-2). The submit route still writes `p_user_id` from the session (unchanged).
- The submit function's inserts take `user_id` from its `p_user_id` parameter, the same value the report row gets; the new row adds no parameter, so the function's allow-list of parameters is unchanged (1.3 step 3).
- The setting read is platform-wide (no `user_id`), keyed on a constant (1.3d §6).
- Test (§15, A-9): a batch with rows of two accounts sends each acknowledgement only to its own account's address and reads each language with its own id. **RC-7 adds:** a row whose `user_id` is not its report's owner → `skipped` `report_missing`, no identity read, no send; every repository call receives the claimed row's `user_id`, and the identity read happens only after the report read; with two accounts and crossed fixtures, an acknowledgement's `to` is never the `replyTo` of any support row in the batch.

---

## 10. Logging

- Pino via the drain's `createLogger({ module: 'IssueReportOutboxDrain' })`; every line carries `runnerId`, and per row `outboxId`, `reportId`, `userId`, `kind`, `attempts`. The cron route and Drain now already attach their correlation id to the run record; the drain logs the run's `runnerId` (as 1.3c). No change to that wiring.
- Acknowledgement lines add `language` (rendered: `en` / `he`), `languageResolved` (`en` / `es` / `he`) and `languageSource` (`business_profiles` / `user_preferences` / `default`) (RC-6), so a wrong language is traceable and the Spanish cases (Q-B2) can be counted.
- **RC-9:** `recipient_not_allowlisted` is logged at **`warn`** (on a customer-facing deployment it would be the only trace of a misconfigured allow-list); `no_account_email` and `account_closed` stay `info`.
- **Never logged:** the customer's address, the support address, the subject, the body, the message. The transport masks the recipient because of `redactRecipientInLogs: true`; the subject holds only the reference. The D-12 sentinel test extends to the customer address, the support address and the code default.
- Skip reasons and codes are logged as `errorCode`; never a value.

---

## 11. Audit Events

| Event | When | Details | Severity | Audience |
|---|---|---|---|---|
| `BOS_ISSUE_REPORT_ACKNOWLEDGED` | An acknowledgement row became `sent` | `{ reference, outbox_id, kind, attempts }` | `info` | `bos` |
| `BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED` | An acknowledgement row became `failed` (final refusal or dead letter) | same; **no delivery code** (RC-9) | `warning` | `bos` |

- Registered in `lib/audit/events.ts` (constant, comment, `EVENT_METADATA`) and tagged in `lib/audit/eventAudience.ts`; the registry count pins move by two (taken from the file at implementation).
- Written server-side by the drain with the row's own `user_id`, entity type `issue_report`, id = the report id, in the run's one `logAndFlush`.
- **Skips are not audited**, as in 1.3 (logged and visible on the row). Ruled by SA (Q-S5: no). Events ruled new, not reused (Q-S3).
- **RC-9 carry-over:** owner labels are 1.5's work. The requirement's 1.5 row should gain both new events in `OWNER_EVENT_LABELS`, with `ACKNOWLEDGEMENT_FAILED` in `OWNER_NEUTRAL_EVENTS`, before the flag is on where a customer can submit. No customer can submit through the UI before 1.5 (the form ships there). That row is a **BA edit** (targeted, not a rewrite); this workplan does not touch the requirement.

---

## 12. Admin Jobs and Queues

The queue stays one queue, "Problem report emails"; rows show their kind.

| Place | Change |
|---|---|
| `lib/admin/jobs/buildQueueItemsView.ts` kind labels | `acknowledgement: 'Acknowledgement to the customer'` (1.4a) |
| `lib/cron/bosCronJobs.ts` job | Description: "Sends each stored problem report to the support mailbox, and a confirmation to the customer who sent it". `skipped` label: "skipped (report or account gone, no customer email, or not on the allow-list)". `notConfigured` label: "reports waiting for the support setting or the sender (1 = yes)". Label "Problem report emails" unchanged |
| `lib/admin/jobs/drainCounts.ts` | The same two label changes (kept equal to the cron registry) |
| `app/admin/components/jobs/DrainNowDialog.tsx` | `does`: adds "and each customer who reported gets one confirmation at their own account email, in their language". `doesNot`: adds that a confirmation is not sent to an account with no email or, off production, to an address not on the allow-list |
| `app/admin/components/jobs/RetryQueueItemDialog.tsx` | Who could receive it twice: "the support mailbox, or for a confirmation, the customer who sent the report"; next-step text names both |
| `app/admin/components/jobs/CancelQueueItemDialog.tsx` | Next step: the report is kept; its email (to support, or the confirmation to the customer) is not queued again |

No per-kind plumbing in the dialogs: the copy names both kinds. No new screen.

---

## 13. Environment, DevOps and Staging Verification

**No new environment variable, no new flag, no new cron.** The 1.3c Staging flag already on is the gate (the submit route is behind it; the drain sends what the route stored).

### 13.1 Environment changes

**Status:** plan written by DO on 2026-12-04. **SA approved with changes SE-1..SE-7 (applied 2026-12-04)**; see [SA Review — Environment Changes (1.4)](#sa-review--environment-changes-14). Nothing here has run except the reads in EA-0 and the pre-check (EA-1). EA-1 to EA-7 are cleared once Barak has answered questions 1 and 4 and the 1.4a code gates have passed (CR-1, QA, Barak's diff, green checks). EB-1 to EB-8 are cleared once Barak has answered questions 2 and 3, 1.4b has passed its own SA code review, QA and merge, and EA-6 and EA-7 have passed. SA's frame is kept: **E-1** is EA-1 to EA-6 below; **E-2 is no step** (the recipient allow-list cannot be read back, so EB-2's outcome is the probe; any list change is a separate production-target change, planned by DO and reviewed by SA, not cleared here); **E-3 is removed** (one database, RC-1).

Rules carried from the 1.3d re-plan (R-0 / R-1): every environment is named by role; every write is Barak's (user-executes tier); evidence is counts, yes / no answers and times only, never an address, domain, list entry, key, project ref, deployment ID or account ID, and never a reference number together with account details. DO's SQL is `begin read only; …; commit;`, counts and catalog facts only.

#### EA-0. Before-state (Read, DO, 2026-12-04 about 16:13 UTC)

| Fact | Read | How |
|---|---|---|
| Development / Staging-role database (one database) | Outbox **1** row (`support_email`, `sent`), 0 rows `pending` or `processing`, **0** rows of any other kind; `issue_reports` **1** row (the R-1.2 test report); audit rows for the four issue-report email events (`BOS_ISSUE_REPORT_EMAILED`, `_EMAIL_FAILED`, `_ACKNOWLEDGED`, `_ACKNOWLEDGEMENT_FAILED`): **1** in total (the R-1.2 `EMAILED`). The kind CHECK is still the 1.3a one | Read-only SQL, counts |
| Crons on the Staging role | `issue-reports` runs every five minutes on the production target of the web app project, which serves the Staging role. Its run records are written to **this** database: 12 runs in the last hour, all source `vercel_cron`, all `configured 1`, `notConfigured 0`; last at 16:10 UTC | Run records (counts) |
| Deployment serving the Staging role | The newest READY production-target deployment is built from `bd9372b` (#728), READY at 14:05 UTC. A newer one for `0f585b30` (#732, docs only) is CANCELED, presumed the docs-only skip (its build events were not read; no code was in it) | Deployment records |
| `EMAIL_RECIPIENT_ALLOWLIST` | Present, production target only, no Git-branch scope, sensitive type. **Last updated 2026-12-04 14:41 UTC**, which is **after** the serving `bd9372b` build was made (14:04 UTC). So the serving build does not carry that save, and the **next** production-target build, the 1.4a merge, will. EA-6 re-reads `configured` for that reason | Env names, targets and times; no values |
| `BUSINESS_OS_ISSUE_REPORTING_ENABLED` | Present, production target only, last updated 2026-12-01 (unchanged; S-8 of 1.3 confirmed it is not on Preview or Development) | Env names |
| Production-role database | **0 tables in schema `public`**: no outbox table, no `issue_reports`, no `issue_report_submit`, no settings table | Read-only SQL, booleans and a count |
| Which database the Preview and Development targets point at | **Not read.** The env listing returns 21 of 72 entries with the name and targets cut short, and the database variables are among them | — |

**Other databases drained by this code (RC-1, §5.5).** Crons run only on the production target of the web app project, and its run records and the 1.3 test report are on the development / Staging-role database, so **that is the only database a scheduled drain reaches today**. The **production-role database cannot be drained**: it has no tables in `public` at all, so neither the cron nor Drain now has anything to claim there, and the 20261141 pre-guard would refuse on it ("apply 20261139 and 20261140 first"). Any future production apply runs 20261139, 20261140 and 20261141 in order, in the production release plan, not here. A third Supabase project with no known role is paused and was not read. **The open half:** a Preview deployment or a local dev server never runs the cron, but an admin pressing Drain now there, or a report submitted there, acts on whatever database that target points at, which was not read. The hold below therefore covers **every** surface, not only the Staging domain.

**The hold (from EA-4 until EB-8; SA SE-6).** No issue report is submitted on this database by anyone, from the Staging domain, a Preview deployment (**including a Preview of the 1.4b branch**) or a local dev server, and nobody presses Drain now or makes a bearer call against the problem-report queue, other than the listed steps EB-2 to EB-6. From EA-4 to EB-1 the reason is the gap; from EB-1 to EB-8 it is that EB-2 to EB-6 pass on exact counts, so another report or another Drain now breaks them. If the hold is broken mid-sitting, the step in progress is **"not passed"**, not "failed": stop, and re-run that step after a new baseline (SE-5). Why: every report filed after the apply gets an acknowledgement row the deployed 1.3 drain never claims; it counts as due on Jobs and queues and is sent late by the first 1.4b run (allow-listed addresses only). Barak tells everyone else with admin or developer access (the hold's reach is the shared database, as in 1.3d). The existing 1.3 report gets no acknowledgement row (D-9).

#### Step EA-1: Pre-check (done)

| Field | Value |
|---|---|
| What | `scripts/precheck-issue-report-acknowledgement.sql`, no change |
| Where (by role) | Development / Staging-role database |
| Tier | Read |
| When | Before merge, before EA-3 |
| Before-state | EA-0 |
| Exact action | Main session, through the read-only wrapper |
| How to undo | Nothing to undo |
| Probe | **10 rows**; rows 1 to 8 (gates) `ok`; rows 9 and 10 information only. Any gate `FAIL`, or fewer than 10 rows: stop, apply nothing |
| Evidence | Main session, 2026-12-04: **10 rows, all `ok`**. Gates 1 to 8 pass (the 1.3a CHECKs and submit body by the RC-2 hash, the lockdown, the rights). Information rows 9 and 10 `ok`: `user_id` is unique alone in both language tables (RC-6, task 2's remaining half) |
| Executed by | Main session |
| Date | 2026-12-04 |

**Re-run rule (SE-1):** if the apply sitting is not on 2026-12-04, or the 1.4a PR's head commit changed any of the four SQL files (migration, pre-check, checker, rollback) after this run, the main session runs it again first, same probe.

#### Step EA-2: Advisors before

| Field | Value |
|---|---|
| What | Capture security and performance advisors, no change |
| Where (by role) | Development / Staging-role database |
| Tier | Read |
| When | Same sitting, before EA-4 |
| Exact action | Main session or DO: `get_advisors` for `security` and `performance`. Full lists go to the untracked private docs only |
| How to undo | Nothing to undo |
| Probe | Both lists returned (an error is "not captured", and EA-5's advisor comparison then cannot run: stop) |
| Evidence | *(to record: "captured, private record" and the time; no lint names, objects or counts here)* |
| Executed by | Main session / DO |
| Date | — |

#### Step EA-3: Prove the checker can fail

| Field | Value |
|---|---|
| What | Run `scripts/check-issue-report-acknowledgement-migration.sql` on the pre-apply state, no change |
| Where (by role) | Development / Staging-role database |
| Tier | Read |
| When | Same sitting, immediately before EA-4 |
| Exact action | Main session, through the read-only wrapper |
| How to undo | Nothing to undo |
| Probe | **8 rows.** Rows **1, 2 and 3 read `FAIL`** (the new kind CHECK, skip-reason CHECK and submit body are not there yet). Rows 4 to 7 read `ok` (facts the migration keeps). Row 8 (information) reads `ok` (no acknowledgement row). **Stop and return the checker to Dev** if row 1, 2 or 3 reads `ok`: then it cannot detect the apply. Stop on fewer than 8 rows, or on row 4 to 7 `FAIL` (the live state differs from what the pre-check saw) |
| Evidence | *(to record: time; row-by-row status; row count)* |
| Executed by | Main session |
| Date | — |

#### Step EA-4: Barak pastes the migration (the one apply, RC-1)

| Field | Value |
|---|---|
| What | Apply 20261141: both CHECKs widened, `issue_report_submit` replaced in place |
| Where (by role) | Development / Staging-role database, SQL editor |
| Tier | Production or irreversible (user executes): this database serves the live Staging role |
| When | **Before merge** of the 1.4a PR (supabase-ops §4 case 1; SA verified the deployed 1.3 code keeps working). Only after: SA code review of 1.4a with CR-1 landed, QA, Barak's diff approval, the PR's required checks green on its head commit, SA's review of this section, EA-1 to EA-3 passed in this sitting |
| Before-state | EA-0, EA-1, EA-3 (rows 1 to 3 `FAIL`) |
| Exact action | **SE-1, a frozen file:** Barak opens `supabase/migrations/20261141_issue_report_acknowledgement.sql` in the **Raw** view of the 1.4a PR's **head commit** on GitHub (the commit whose required checks are green and which contains CR-1), copies the **whole** file, pastes it in the SQL editor of the development / Staging-role project and runs it **once**. Raw view, not the diff view or a local copy: a Windows checkout may turn line ends into CRLF. The gates ignore carriage returns (RC-2), but Raw is the known-good source. Paste nothing else (not the pre-check, not the checker). He reports "Success" or the error text |
| How to undo | While **no** acknowledgement row exists: Barak pastes `supabase/SQL Scripts/20261141_issue_report_acknowledgement_rollback.sql` (Raw view) in the same editor, then the main session re-runs the checker, which must show rows 1 to 3 `FAIL` again. Once any acknowledgement row exists, even a cancelled one, the rollback refuses by design: **"No known undo for data"**; the undo is then a code revert of 1.4b with the rows left in place (§5.4). If the 1.4a PR is abandoned after the apply, the rollback is pasted while the hold still guarantees zero acknowledgement rows |
| Probe | EA-5 |
| Evidence | *(to record: the head commit pasted from; paste time UTC; Barak's "Success" or the error text)* |
| Executed by | Barak |
| Date | — |

**The hold starts at the paste.**

**Frozen after the paste (SE-1).** From EA-4 on, no push to the 1.4a branch may change any of the four SQL files. The database holds the pasted body and the checker hashes it. A change needed after the apply is a **new migration number**, never an edit of 20261141.

**A lock timeout is not a failed migration (SE-2).** The file sets `lock_timeout = '5s'`, and the `ALTER TABLE` needs an exclusive lock that can meet a running drain. On `55P03` / "canceling statement due to lock timeout": nothing was applied; the main session confirms checker rows 1 to 3 still read `FAIL`; Barak pastes **once more**, about a minute after the next five-minute mark; **the hold stays on**.

**Any other error** from the paste means the single `BEGIN; … COMMIT;` applied nothing: the main session runs the checker to confirm rows 1 to 3 still `FAIL`, **no rollback is pasted**, and the error text goes to Dev and SA. The hold is then lifted, since no row can be created.

#### Step EA-5: Checker after, advisors after, rollback condition

| Field | Value |
|---|---|
| What | Prove the apply landed, no change |
| Where (by role) | Development / Staging-role database |
| Tier | Read |
| When | Immediately after Barak reports "Success", same sitting |
| Before-state | EA-3 output |
| Exact action | Main session: the checker through the wrapper; then `get_advisors` for `security` and `performance`, compared with EA-2 by lint name and object (details to the private docs only). DO or main session: count of acknowledgement rows (expect 0) |
| How to undo | See EA-4 |
| Probe | **Pass:** 8 rows; rows 1 to 7 `ok`; row 8 `ok` (no acknowledgement row); no new advisor finding on the outbox table or `issue_report_submit`. This fails if the paste was partial, a different file was pasted, or the body was edited (row 3 hashes the exact body). **Rollback condition:** any of rows 1 to 7 `FAIL` → re-read that row's catalog fact once (the checker can be the faulty part); still `FAIL` → Barak pastes the rollback **in this sitting**, while row 8 is `ok`, and the checker must then show EA-3's pre-apply pattern. If row 8 is not `ok` by then (someone submitted a report), the rollback refuses: stop, apply nothing more, escalate to SA and Barak. **If the rollback paste itself errors (SE-3):** a lock timeout is retried once, as in SE-2; any other error, or a second timeout → apply nothing more, run the checker, record which pattern it shows (applied, pre-apply, or mixed), escalate to SA and Barak, and **keep the hold** until SA rules. A new advisor finding on a touched object also stops: SA rules whether to roll back or accept |
| Evidence | *(to record: time; row-by-row status and row count; "no new advisor finding on objects this migration touched" or "new finding: stopped, see private record"; acknowledgement row count)* |
| Executed by | Main session / DO; Barak only if the rollback is needed |
| Date | — |

#### Step EA-6: After the 1.4a merge deploys — the hold holds, the drain is still ready

| Field | Value |
|---|---|
| What | Read state after the 1.4a merge build is serving, no change |
| Where (by role) | Production target of the web app project (Staging role); the development / Staging-role database |
| Tier | Read |
| When | After merge, once the production-target deployment built from the 1.4a merge commit is READY and serving (1.4a carries code, so it builds) |
| Before-state | EA-5 passed; `EMAIL_RECIPIENT_ALLOWLIST` saved at 14:41 UTC, so this build is the **first** to carry that save (EA-0) |
| Exact action | DO: the production-target deployment for the merge commit is READY; the first two scheduled `issue-reports` runs after READY; outbox counts by kind and status; the acknowledgement row count. Main session or Barak: `GET /api/version` on the Staging-role domain (role `staging`, the 1.4a merge commit or newer) |
| How to undo | Nothing to undo here. If the allow-list save broke the support address (below), restoring it is a separate production-target change Barak executes |
| Probe | **Pass:** runs after READY show `configured 1`, `notConfigured 0`; acknowledgement rows **0**; no `pending` row. **Fails** on `configured 0`: the code on the info line names the cause. `issue_report_support_address_not_allowlisted` means the 14:41 UTC list save no longer covers the support address; Barak checks in the dashboard and answers "covered: yes / no" only. Any acknowledgement row above 0 means the hold was broken: see EA-7 |
| Evidence | *(to record: READY time and commit; `/api/version` role and commit; the two runs' `configured` / `notConfigured`; acknowledgement row count)* |
| Executed by | DO; main session or Barak (the HTTP call) |
| Date | — |

#### Step EA-7: Hold check before 1.4b merges

| Field | Value |
|---|---|
| What | Confirm the hold held before the 1.4b build can send anything, no change unless a row is found |
| Where (by role) | Development / Staging-role database |
| Tier | Read (Cancel, if needed, is an admin write by Barak) |
| When | Before the 1.4b PR merges, as close to the merge as practical |
| Exact action | DO: count acknowledgement rows by status |
| How to undo | A Cancel cannot be undone, and it is not needed unless a row exists |
| Probe | **Pass:** 0 acknowledgement rows. **If any exists** (a report was filed in the gap), Barak decides before 1.4b merges. **SA recommends Cancel (SE-4)** on Jobs and queues (the 1.3 code lists the row as kind "Other"; it becomes `skipped`, `cancelled_by_admin`). The cost is one test report with no "we got it". The alternative, accepting a late "we got it" (RC-1, allow-listed addresses only), means the **first scheduled 1.4b run after READY** sends it before EB-1, unwatched. If accepted, EB-1's baseline expects that row's outcome (`sent` with `ACKNOWLEDGED` 1, or `skipped` with a reason), and its stop rule "`ACKNOWLEDGED` 0" becomes "`ACKNOWLEDGED` = accepted gap rows that read `sent`". A row that appears **after** EA-7 is not covered by this choice: it shows at EB-1 as an unexpected count, so stop and return to SA |
| Evidence | *(to record: time; acknowledgement row count; Barak's choice if any)* |
| Executed by | DO; Barak if a row exists |
| Date | — |

#### 1.4b steps (after the 1.4b deploy; no apply, no allow-list step)

The order is EB-1 → EB-2 → EB-3 → EB-4 → EB-5 → (EB-6 if eligible) → EB-7 → EB-8, in one sitting where possible, well inside log retention. Report budget: two reports (three with EB-6), each account under its limit of 5 per hour. **Hold still (RC-5d)** from EB-1 until the last test row is `sent` or `skipped`: nobody changes `support_email`, `RESEND_FROM_EMAIL`, `NEXT_PUBLIC_APP_URL`, `EMAIL_RECIPIENT_ALLOWLIST`, either test account's login email, or its language. Each test report uses the EC-0 console recipe with a non-personal marker in the message (`r14-he-probe`, `r14-en-probe`, `r14-na-probe`), submitted about 30 seconds after a five-minute mark, then Drain now; whichever run acts, its run record counts (EC-0, D-4).

**Counts are deltas (SE-5).** EB-1 records the baseline numbers: acknowledgement rows by status, `ACKNOWLEDGED`, `ACKNOWLEDGEMENT_FAILED`, `EMAILED`. EB-2 passes on `ACKNOWLEDGED` +1 / `ACKNOWLEDGEMENT_FAILED` +0 / `EMAILED` +1; EB-5 on +1 / +0 / +1 again; EB-6 on `ACKNOWLEDGED` +0 and `EMAILED` +1. The absolute figures written in EB-2 and EB-5 (1, 2, 3) hold **only** when EB-1's baseline equals EA-0's. "The acting run" is identified by its time; if the two rows of one report are claimed by two runs (a scheduled run and Drain now racing), the run counts are **summed** over those runs.

**Accounts (Barak's answer needed before EB-1).** Two existing test accounts Barak can sign in to and whose login inbox he can read: account H with language Hebrew, account E with language English, both set **before** EB-1. If only one account exists, it is set to Hebrew for EB-2 and switched to English only **after** EB-2's acknowledgement row reads `sent` (K-1).

#### Step EB-1: Pre-send gate (RC-5a); records the baseline

| Field | Value |
|---|---|
| What | Re-confirm state on the 1.4b build, no change |
| Where (by role) | Production target of the web app project (Staging role); the development / Staging-role database |
| Tier | Read |
| When | After the 1.4b merge build is READY and serving; immediately before EB-2 |
| Before-state | EA-6, EA-7 |
| Exact action | DO: the deployment for the 1.4b merge commit (or a newer merge containing it) is READY; the latest scheduled `issue-reports` run after READY; acknowledgement rows; audit counts for `BOS_ISSUE_REPORT_ACKNOWLEDGED`, `_ACKNOWLEDGEMENT_FAILED` and `_EMAILED`; `pending` / `processing` rows. Main session or Barak: `GET /api/version` on the Staging-role domain; unauthenticated `GET /api/cron/issue-reports` (expect 401). Barak: yes / no that account H's language is Hebrew and account E's is English |
| How to undo | Nothing to undo |
| Probe | **Pass when all hold:** `/api/version` role `staging` and a commit containing 1.4b (by ancestry); latest run `configured 1`, `notConfigured 0`; acknowledgement rows 0 (or only the EA-7 row, by status); `ACKNOWLEDGED` 0 (or, if Barak accepted an EA-7 gap row, the number of such rows that read `sent`, SE-4), `ACKNOWLEDGEMENT_FAILED` 0; `EMAILED` = 1 (the 1.3 row) plus any EA-7 gap report's support row; no `pending` / `processing` row; cron call 401. **Stop and return to SA** on any other count, another role or commit, or `configured 0`. A 401/403 from a protection page on `/api/version` is "not probed" |
| Evidence | *(to record: time; commit and role; run counts; **the baseline numbers** for acknowledgement rows by status, `ACKNOWLEDGED`, `ACKNOWLEDGEMENT_FAILED`, `EMAILED` (SE-5); the 401; Barak's two answers)* |
| Executed by | DO; main session or Barak; Barak |
| Date | — |

**EB-1 releases nothing (SE-6).** The report hold stays on for everyone but the listed steps until EB-8. Hold still starts here.

#### Step EB-2: Hebrew acknowledgement (S-1)

| Field | Value |
|---|---|
| What | One report from account H, then drain |
| Where (by role) | Staging role, signed in as account H |
| Tier | Production or irreversible (user executes): one real email to the support inbox and one to account H |
| When | After EB-1 |
| Before-state | EB-1 counts |
| Exact action | Barak: the EC-0 `fetch` with message marker `r14-he-probe`; expect `201`; then Drain now |
| How to undo | None once sent. Before the drain, Cancel on Jobs and queues stops a row |
| Probe | **Pass when all hold.** (1) The acting run (summed over the runs that acted, SE-5): `claimed 2`, `sent 2`, `failed 0`, `notConfigured 0`. (2) DO: one new report; its two outbox rows tied to it (join count 2); the acknowledgement row `sent`, `attempts 1`; the support row `sent`, `attempts 1`. (3) Audit, as deltas from EB-1's baseline (SE-5): `ACKNOWLEDGED` **+1**, `ACKNOWLEDGEMENT_FAILED` **+0**, `EMAILED` **+1** (absolute 1 / 0 / 2 only on the EA-0 baseline). (4) DO, runtime logs on that deployment: one acknowledgement-sent line carrying `language: he`. (5) Barak, yes / no, no content: exactly one support email; exactly one acknowledgement in account H's inbox; it is Hebrew and right to left; **in the inbox list, the subject shows the reference intact** (no visible stray marks, RC-5c); the reference in the body matches; Reply-To is the support address; platform branding present. **Fails** on a row `skipped` (the skip reason names why; `recipient_not_allowlisted` means account H's address is not on the list: S-1 is then "not passed", and a list change is a separate production-target change, not done here), `failed`, `retried`, an English email, a second email, or `language: en` in the log |
| Evidence | *(to record: submit time, 201; acting run's counts; row states and attempts; join count; three audit counts; log line count and language; Barak's yes / no ×7)* |
| Executed by | Barak; DO |
| Date | — |

#### Step EB-3: Duplicate drain sends nothing (S-2)

| Field | Value |
|---|---|
| What | Drain again, let a scheduled run pass, count again |
| Where (by role) | Staging role |
| Tier | Read (Drain now on an empty queue sends nothing) |
| When | After EB-2 passed |
| Exact action | Barak: Drain now once; wait for one scheduled run; check account H's inbox and the support inbox **ten minutes** after EB-2. Barak: Jobs and queues lists both rows with their kind labels |
| How to undo | Nothing to undo |
| Probe | **Pass:** both runs `claimed 0`, `sent 0`; both rows still `sent`, `attempts 1`; `ACKNOWLEDGED` and `EMAILED` **unchanged** from EB-2 (delta +0, SE-5); still **one** acknowledgement and one support email (Barak); both kind labels shown. **Fails** if any count moves |
| Evidence | *(to record: both runs' counts; row states; audit counts; Barak's yes / no ×3)* |
| Executed by | Barak; DO |
| Date | — |

#### Step EB-4: Reply-To reaches support (S-3)

| Field | Value |
|---|---|
| What | Reply to the acknowledgement |
| Where (by role) | Account H's mailbox → the support inbox |
| Tier | Production or irreversible (user executes): one real email to the support inbox |
| When | After EB-3 |
| Exact action | Barak replies from account H's mailbox to the EB-2 acknowledgement with a non-personal line |
| How to undo | None |
| Probe | **Pass:** the reply arrives in the support inbox (Barak yes / no). **Fails** if it arrives elsewhere or bounces. This is the one probe of the Reply-To a unit test cannot make |
| Evidence | *(to record: yes / no and the time)* |
| Executed by | Barak |
| Date | — |

#### Step EB-5: English acknowledgement (S-4)

| Field | Value |
|---|---|
| What | One report from account E (or account H switched to English only now, K-1), then drain |
| Where (by role) | Staging role |
| Tier | Production or irreversible (user executes) |
| When | After EB-2's acknowledgement row reads `sent` |
| Exact action | As EB-2, with marker `r14-en-probe` |
| How to undo | As EB-2 |
| Probe | **Pass:** the EB-2 probe with the counts moved by one: acting run(s) `sent 2` (summed); deltas from EB-1's baseline `ACKNOWLEDGED` **+2**, `ACKNOWLEDGEMENT_FAILED` **+0**, `EMAILED` **+2** (absolute 2 / 0 / 3 only on the EA-0 baseline, SE-5); the new acknowledgement row `sent`, `attempts 1`; one new log line with `language: en`; Barak: exactly one English acknowledgement, left to right, Reply-To the support address. After one more scheduled run, no count moves. **Fails** as EB-2, or on `language: he` |
| Evidence | *(as EB-2)* |
| Executed by | Barak; DO |
| Date | — |

#### Step EB-6: Not on the allow-list (S-5), only if eligible

| Field | Value |
|---|---|
| What | One report from an **existing** account whose login address the list refuses |
| Where (by role) | Staging role |
| Tier | Production or irreversible (user executes): one real email to the support inbox |
| When | After EB-5, **only** if Barak confirms such an account already exists, he can sign in to it and read its inbox. **Never** create an account or edit list entries to make this possible (RC-5e) |
| Exact action | As EB-2, with marker `r14-na-probe` |
| How to undo | As EB-2 |
| Probe | **Pass:** support row `sent`; acknowledgement row `skipped`, `recipient_not_allowlisted`, `attempts 1`; `ACKNOWLEDGED` delta +0 from EB-5 and `EMAILED` +1 (SE-5); one `warn` line naming the skip (RC-9); nothing in that account's inbox (Barak). **Fails** if an acknowledgement is sent or the row ends `failed`. *SA correction (1.4b code review, 2026-12-04): `attempts 1`, not `attempts 0`. The claim function adds one to `attempts` when it claims the row (`20261139`, `attempts = outbox.attempts + 1`), and the skip is decided after the claim. `attempts 0` would mean the row was never claimed, which is itself a failure of this step* |
| Evidence | *(to record, or: **"not probed live; A-4 in Jest"** if no eligible account exists)* |
| Executed by | Barak; DO |
| Date | — |

#### Step EB-7: Logs for the window (S-6, RC-5f)

| Field | Value |
|---|---|
| What | No log line carries an address, the subject, the body or the message |
| Where (by role) | The deployment that served EB-2 to EB-6 |
| Tier | Read |
| When | Right after the last test step, inside log retention |
| Exact action | DO: runtime log counts on that deployment for the window: the markers `r14-he-probe`, `r14-en-probe`, `r14-na-probe` (expect 0 each; they are in the request body only). **Positive control** in the same query shape and window: the acknowledgement-sent line (its message text taken from the merged 1.4b drain), expect **2**; and acknowledgement lines carrying `language`, `languageResolved` and `languageSource` (expect 2, one `he`, one `en`). **Subject marker (SE-7, corrected by SA in the 1.4b code review):** DO also counts the fixed phrase of the approved **English subject**, `We got your report` (public template text), expect **exactly 1**, and that one hit is on the email transport's `Attempting to send email` line of EB-5's send. *Why not 0: the transport logs the first 50 characters of every subject on that line (`lib/notifications/emailTransport.ts`, accepted in §7 because the subject holds only the fixed words and the reference). The drain itself never logs the subject. So a hit on any other line, or a count other than 1 (EB-5 passes on `attempts 1`, and EB-2's subject is Hebrew), fails this step.* **If EB-6 ran,** its `warn` skip line is a second control, expect 1. **Barak's searches (SE-7):** in the dashboard log search, for the same deployment and window, Barak himself types the support address, then each test account's login address, one search each, and answers "hits: yes / no" per search. No value is recorded or said |
| How to undo | Nothing to undo |
| Probe | **Pass:** 0 for every marker, the subject phrase at exactly 1 and only on the transport's attempt line (SA correction above), the control at 2 (and the `warn` control at 1 if EB-6 ran), both language values seen, Barak "hits: no" for every search. **Fails** on any address search hit. **Fails** on any marker hit. **A control of 0 means "not probed"**, not a pass |
| Evidence | *(to record: marker counts, subject-word count, control count(s), language counts, Barak's "hits: yes / no" per search)* |
| Executed by | DO; Barak |
| Date | — |

#### Step EB-8: Release and sign-off

| Field | Value |
|---|---|
| What | End hold still; record the sign-off |
| Tier | Read |
| When | After EB-7 |
| Exact action | DO: no `pending` / `processing` row; final counts. Record the outcome per §13.2 |
| Probe | **Pass:** queue empty and every count as EB-5 / EB-6 left it. **Both holds are released here** (the report hold, SE-6, and hold still) |
| Evidence | *(to record)* |
| Executed by | DO |
| Date | — |

**Sign-off map (§13.2):** S-1 = EB-2; S-2 = EB-3; S-3 = EB-4; S-4 = EB-5; S-5 = EB-6 or "not probed live; A-4 in Jest"; S-6 = EB-7. Phone-only and closed accounts rest on Jest (§13.2). **End state:** the flag and the allow-list stay as they are; the test rows stay `sent` / `skipped`; nothing is undone.

#### Questions for Barak (before EA-4 / EB-1)

1. `EMAIL_RECIPIENT_ALLOWLIST` on the production target shows a save at **2026-12-04 14:41 UTC**, after the 1.3 sign-off. Was that you, deliberately? It is not in the serving build yet; the 1.4a merge build carries it (EA-6 re-proves the support address). If it was a standalone change, record it in the private docs per `env-change-protocol`.
2. Do two test accounts exist (one Hebrew, one English), each with a login address you can read and that you expect the list to cover? Or one account, switched only after EB-2?
3. Does an existing account whose address the list refuses exist, that you can sign in to (EB-6)? If not, S-5 is "not probed live".
4. Can you reach everyone else with access (admin or developer, including local dev against the shared database) to keep the hold from EA-4 until the sign-off ends at EB-8 (SE-6), including any Preview of the 1.4b branch?

### SA Review — Environment Changes (1.4)

**Reviewed by SA — 2026-12-04** (RC-10, against `env-change-protocol` and supabase-ops §4)
**Status:** ✅ Approved with changes **SE-1 to SE-7**. They tighten steps that already exist; none adds a write. DO folds them in with targeted edits, and SA does not need another pass unless a step's tier or order changes.

#### Per-step ruling

| Step | Tier / owner | Probe can fail? | Undo | Ruling |
|---|---|---|---|---|
| EA-0 | Read, DO | n/a (before-state) | n/a | ✅ Sufficient. Two facts carry it: the production-role database has no tables in `public`, so the pre-guard refuses there; and the Preview / Development targets are unknown, which is why the hold covers every surface. That reasoning is right |
| EA-1 | Read, main session (done) | ✅ 10 rows, gates on exact catalog values | none needed | ✅ Accepted as run. The re-run rule stands, and **SE-1** extends it |
| EA-2 | Read, main / DO | ✅ "not captured" stops | none needed | ✅ |
| EA-3 | Read, main | ✅ rows 1–3 must read `FAIL`; stop if `ok` | none needed | ✅ This is the step that proves the checker can fail (verified in the 1.4a code review) |
| EA-4 | User executes, Barak | EA-5 | rollback while 0 acknowledgement rows; after that, "No known undo for data" | ✅ Tier is right: the database serves the live Staging role. Raw view, one paste, nothing else pasted. **SE-1** and **SE-2** apply |
| EA-5 | Read, main / DO; Barak for a rollback | ✅ row 3 hashes the exact body, so a partial or edited paste fails | the rollback | ✅ The rollback condition is right: one re-read, then roll back in the same sitting while row 8 is `ok`; if the rollback refuses, stop and escalate. **SE-3** applies |
| EA-6 | Read, DO + HTTP | ✅ `configured 0` fails, and the info-line code names the cause; acknowledgement rows > 0 fails | n/a | ✅ Re-reading `configured` on the first build that carries the 14:41 UTC list save is the right catch. A `configured 0` here is **not** caused by 20261141. It blocks EB-1, not the 1.4a merge, which has already happened. Fixing it is a separate production-target change (see Barak's question 1) |
| EA-7 | Read, DO; Cancel by Barak | ✅ count of acknowledgement rows | Cancel cannot be undone | ✅ with **SE-4** |
| EB-1 | Read, DO / main / Barak | ✅ exact counts, role, commit by ancestry, 401 | n/a | ✅ with **SE-5** (baseline as recorded numbers) |
| EB-2, EB-5 | User executes, Barak; DO counts | ✅ | none once sent; Cancel before the drain | ✅ Exactly-once is proven three ways: the row state with `attempts 1`, the audit delta, and Barak's inbox count. With **SE-5** and **SE-6** |
| EB-3 | Read | ✅ any count that moves fails it | n/a | ✅ The ten-minute inbox check is the one that catches a provider-side duplicate |
| EB-4 | User executes, Barak | ✅ bounce or wrong inbox fails it | none | ✅ |
| EB-6 | User executes, only if eligible | ✅ a send or a `failed` row fails it | none | ✅ The fallback "not probed live; A-4 in Jest" is accepted, as in 1.3 R-1.5. Never create an account or edit list entries to make this probe possible |
| EB-7 | Read, DO + Barak | ✅ only with a non-zero control | n/a | ✅ with **SE-7** |
| EB-8 | Read, DO | ✅ | n/a | ✅ with SE-6 (the hold ends here, not at EB-1) |

#### Required changes

1. **SE-1 — Paste from a frozen file (EA-1, EA-4).** Priority: **High**
   - Barak pastes from the Raw view of the 1.4a PR's **head commit**, after the PR's required checks are green and CR-1 has landed.
   - The evidence records that commit.
   - **After EA-4, no push may change any of the four SQL files.** A change to them after the apply needs a new migration number, never an edit, because the database already holds the pasted body and the checker hashes it.
   - Re-run EA-1 if the head commit changed a SQL file after the pre-check ran, as well as on a different day.
2. **SE-2 — A lock-timeout error is not a failure of the migration (EA-4).** Priority: Medium
   - The file sets `lock_timeout = '5s'`, and `ALTER TABLE` needs an exclusive lock, which can meet a running drain transaction.
   - If the error is a lock timeout (`55P03` / "canceling statement due to lock timeout"):
     - nothing was applied;
     - the main session confirms that checker rows 1–3 still read `FAIL`;
     - Barak pastes **once more**, about a minute after the next five-minute mark;
     - the hold stays on.
   - Any other error follows the plan as written: hold lifted, error to Dev and SA.
3. **SE-3 — The rollback can also fail (EA-5).** Priority: Medium
   - If the rollback paste itself errors, apply nothing more and run the checker.
   - Record which pattern it shows, and escalate to SA and Barak.
   - Keep the hold until SA rules.
   - A lock timeout on the rollback is retried once, as in SE-2.
4. **SE-4 — EA-7 gap rows: SA recommends Cancel.** Priority: Medium. **Barak decides** if a row exists.
   - **Why.** An accepted gap row is sent by the **first scheduled 1.4b run after READY**, which comes before EB-1. That makes it the first live acknowledgement, and nobody is watching it: no gate has passed, there is no hold still, and no inbox check.
   - **Cost of Cancel.** One tester's report gets no "we got it". It is a test report on Staging.
   - **If Barak accepts instead:** EB-1 expects that row's outcome in the baseline:
     - `sent`, `ACKNOWLEDGED` 1;
     - or `skipped` with a reason;
     - and the stop rule "`ACKNOWLEDGED` 0" becomes "`ACKNOWLEDGED` = accepted gap rows that read `sent`".
   - **A row that appears between EA-7 and the 1.4b deploy is not covered by Barak's choice.** It shows up at EB-1 as an unexpected count: stop and return to SA, as the plan already says.
5. **SE-5 — EB-2, EB-5 and EB-6 counts are deltas from EB-1's recorded baseline.** Priority: Medium
   - EB-1 records the baseline numbers: acknowledgement rows by status, `ACKNOWLEDGED`, `ACKNOWLEDGEMENT_FAILED`, `EMAILED`.
   - EB-2 passes on +1 / +0 / +1, EB-5 on +1 / +0 / +1 again, and EB-6 on `ACKNOWLEDGED` +0 and `EMAILED` +1.
   - The absolute figures in the plan (1, 2, 3) stay as the expected values **only** when the baseline is the EA-0 one.
   - For "the acting run": the run that acted is identified by its time. If the two rows are claimed by two runs (cron and Drain now racing), the counts are summed over those runs.
6. **SE-6 — The report hold for everyone else lasts until EB-8, not EB-1.** Priority: **High**
   - The gap reason for the hold ends at EB-1. But EB-2 to EB-6 pass on exact counts, so any report filed by someone else during the sitting breaks them, and Drain now pressed by someone else can claim the rows (on any surface, **including a Preview deployment of the 1.4b branch** pointed at this database).
   - So EB-1 releases nothing. The only reports and drains from EB-1 to EB-8 are the listed steps, and EB-8 releases both holds.
   - If the hold is broken mid-sitting, the step is "not passed", not "failed": stop, and re-run that step after a new baseline.
7. **SE-7 — Make the address question in EB-7 a probe that can fail.** Priority: Low
   - In place of Barak scanning the log view, Barak types into the dashboard log search, himself, for the same deployment and window:
     - the support address;
     - each test account's login address.
   - He answers "hits: yes / no" per search, and no value is recorded.
   - DO adds one more marker count, expected 0: a fixed word of the **English subject**. The fixed subject words are public template text, not a secret. *Corrected in the SA code review (1.4b): expected **exactly 1**, on the transport's `Attempting to send email` line only, because the transport logs the first 50 characters of every subject. See EB-7.*
   - The positive control stays at 2 acknowledgement-sent lines. If EB-6 ran, the `warn` skip line is a second control, expected 1.

#### Other checks

- **One change per step:** ✅ EA-4 is the only write in 1.4a. EB-2, EB-4, EB-5 and EB-6 each send real email, one action each. No variable is written, and no list entry or setting is changed.
- **Order against the deploy:** ✅ Apply before the 1.4a merge, which is case 1: the deployed 1.3 code tolerates the schema (verified in the 1.4a code review). 1.4b has no apply. The send steps run after the 1.4b deploy, behind EB-1.
- **The hold:** ✅ It covers every surface, because the Preview and Development database targets could not be read. That is the right answer to an unprovable fact. With SE-6 it runs from EA-4 to EB-8 for everyone but the listed steps.
- **Before-state:** ✅ EA-0 for the database, the run records, the serving build and the variable timestamps, all counts and times.
- **Public-repo hygiene:** ✅ Environments are named by role. No project ref, deployment or account ID, domain, address, list entry or key prefix appears. Commit hashes, PR numbers, variable **names**, counts and UTC times are fine. Evidence placeholders ask for counts and yes / no only. Keep the advisor details in the private docs, as EA-2 says.
- **Dependencies outside this section:** EB-1 assumes that 1.4b has passed SA code review and QA and that Barak has approved its diff and merge. EA-4 assumes that 1.4a's CR-1 has landed, QA has passed, and Barak has approved the diff and the PR. This review clears the steps, not those gates.

#### For Barak

DO's four questions stand. Answer them before EA-4 (questions 1 and 4) or EB-1 (questions 2 and 3). SA adds:

- **Question 1 (the 14:41 UTC list save)** is a production-target change made outside the protocol. Whatever the answer, record it in the private docs. If EA-6 then reads `configured 0`, the fix is its own DO-planned change.
- **EA-7, if a gap row exists:** Cancel (SA's recommendation, SE-4) or accept a late, unwatched first send.
- **SE-6:** the people Barak tells about the hold (question 4) are told it lasts until the sign-off ends (EB-8), not until 1.4b is live.

#### Approval

- **Cleared to run (1.4a, EA-1 to EA-7): Yes**, with SE-1 to SE-4 folded in. Barak must have answered questions 1 and 4 first, and the code gates (CR-1, QA, Barak's diff, the PR's green checks) must have passed.
- **Cleared to run (1.4b, EB-1 to EB-8): Yes**, with SE-5 to SE-7 folded in. Barak must have answered questions 2 and 3 first, and 1.4b must have passed its own SA code review, QA and merge, with EA-6 and EA-7 passed.

### 13.2 Staging sign-off

**Staging sign-off (CR-18: drained by hand, Drain now or a `CRON_SECRET` call; RC-5: pass on counts, the 1.3d R-1 way):**

- **Gate (RC-5a).** Before S-1: `/api/version` reports the Staging role and a commit containing 1.4b. Baseline counts 0 for acknowledgement rows, `BOS_ISSUE_REPORT_ACKNOWLEDGED` and `..._ACKNOWLEDGEMENT_FAILED`. The latest scheduled run shows `configured 1`, `notConfigured 0`.
- **Counts, not the page (RC-5b).** Crons run on the Staging role, so read the run record of whichever run acted. S-1 / S-2 pass when: one acknowledgement row `sent`, `attempts 1`; exactly one `ACKNOWLEDGED`; zero `ACKNOWLEDGEMENT_FAILED`; one support email; still **one** acknowledgement in the customer inbox ten minutes later.
- **Hold still (RC-5d)** from the gate until the last test row is `sent`: nobody changes `support_email`, `RESEND_FROM_EMAIL`, `NEXT_PUBLIC_APP_URL`, `EMAIL_RECIPIENT_ALLOWLIST`, the test account's login email or its language columns. S-4 uses a second account, or changes the language only after S-1's row reads `sent` (K-1).

| # | Check | Expected |
|---|---|---|
| S-1 | Test account with language Hebrew submits one report; Drain now | Support mailbox: one support email. Customer inbox: one acknowledgement, Hebrew, right-to-left, reference isolated, Reply-To = the support address, platform branding. **RC-5c:** the Hebrew subject shows the reference intact in the inbox list (the isolate characters render invisibly) |
| S-2 | Drain now again | Nothing sent; both rows `sent`; Jobs and queues shows the two kinds labelled |
| S-3 | Reply to the acknowledgement | The reply arrives in the support mailbox |
| S-4 | Test account with language English, same flow | One English acknowledgement |
| S-5 | Negative probe that can fail: a test account whose address is **not** on the allow-list submits; Drain now. **RC-5e:** only if such an existing account is available; otherwise recorded "not probed live; A-4 in Jest". Never create or edit list entries to make the probe possible | Support email sent; acknowledgement row `skipped`, `recipient_not_allowlisted`; nothing in that inbox |
| S-6 | Logs for the window, by the R-1.4 method (RC-5f): marker counts plus a positive control; Barak answers yes or no for the addresses; a zero control means "not probed" | No address, subject body or message text; acknowledgement lines carry `kind`, `language`, `languageResolved`, `languageSource` |

Phone-only and closed accounts are covered by unit tests (§15); creating a phone-only account on Staging is not required. Evidence is recorded by role only (no addresses, ids or project refs).

---

## 14. Files to Create / Modify

| File | Action | Sub-slice | Reason |
|---|---|---|---|
| `supabase/migrations/20261141_issue_report_acknowledgement.sql` | create | 1.4a | §5 |
| `scripts/precheck-issue-report-acknowledgement.sql` | create | 1.4a | §5.3 |
| `scripts/check-issue-report-acknowledgement-migration.sql` | create | 1.4a | §5.3 |
| `supabase/SQL Scripts/20261141_issue_report_acknowledgement_rollback.sql` | create | 1.4a | §5.4 |
| `supabase/migrations/__tests__/issue-report-acknowledgement.migration.test.ts` | create | 1.4a | §15.1 |
| `supabase/migrations/__tests__/issue-report-outbox.migration.test.ts` | modify | 1.4a | Pin 20261139 to fixed 1.3a values, not the model (F-12) |
| `lib/business-os/issue-reports/issueReportOutboxModel.ts` | modify | 1.4a | Second kind; three skip reasons; header |
| `lib/admin/jobs/buildQueueItemsView.ts` | modify | 1.4a | Kind label |
| `lib/admin/jobs/__tests__/buildQueueItemsView.test.ts` | modify | 1.4a | Both labels; the map equals the model's kinds |
| `.gitattributes` | modify | 1.4a | The four SQL files stay LF (paste safety) |
| `lib/repositories/IssueReportRepository.ts` | modify (comments) | 1.4a | "the report and its two outbox rows" (D-10) |
| `lib/email/templates/issue-report-acknowledgement.ts` | create | 1.4b | §7 |
| `lib/email/templates/__tests__/issue-report-acknowledgement.test.ts` | create | 1.4b | §15.2 |
| `lib/email/__tests__/platformBranding.test.ts` | modify | 1.4b | Importer allow-list |
| `lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts` | create | 1.4b | §6.2 |
| `lib/business-os/issue-reports/__tests__/issueReportAcknowledgementConfig.test.ts` | create | 1.4b | §15.3 |
| `lib/business-os/issue-reports/issueReportOutboxDrain.ts` | modify | 1.4b | §6.1, §6.3; header |
| `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts` | modify | 1.4b | §15.4 |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts`, `lib/audit/__tests__/eventAudience.test.ts` (count pins if any) | modify | 1.4b | §11 |
| `lib/cron/bosCronJobs.ts`, `lib/admin/jobs/drainCounts.ts` | modify | 1.4b | §12 labels |
| `app/admin/components/jobs/DrainNowDialog.tsx`, `RetryQueueItemDialog.tsx`, `CancelQueueItemDialog.tsx` | modify | 1.4b | §12 copy |
| `components/business-os/purge/__tests__/DangerZonePanel.test.ts` | modify | 1.4b | U-10: the acknowledgement config (`resolved: ResolvedSupportEmail`) and template take the address as an argument; the drain's one read stays the wiring |
| `docs/requirements/SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` | modify | 1.4b | Add U-10 (acknowledgement Reply-To and write-to-us line) |
| `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | modify (BA, targeted) | both | Status line per stage; 1.5 row RC-9 events (§11); never overwrite the OQ-B11 edit |

Not changed: the submit route and its schema; `IssueReportOutboxRepository.ts` code (follows the model, F-6); the claim and reaper functions; `runQueueDrain.ts` and the cron route (they call the drain once); `lib/business-os/supportEmail.ts`; purge descriptors, export classification, the 20261140 cleanup function (F-11); `.env.example`.

---

## 15. Tests

All Jest, co-located; no network (`jest-no-network`); Supabase seams mocked.

### 15.1 Migration text (1.4a)

| # | Asserts |
|---|---|
| M-1 | One transaction, lock timeout, pre-guard first, post-condition after the function, NOTIFY last |
| M-2 | The kind and skip-reason CHECKs equal the model's constants (the new pin moves here); names unchanged |
| M-3 | The function keeps its signature, INVOKER, volatile, fixed `search_path`; REVOKE from PUBLIC, anon, authenticated, service_role then GRANT to service_role |
| M-4 | The function inserts exactly one `support_email` and one `acknowledgement` row, each keyed `'issue-report:' || its own id`, `user_id` from `p_user_id` only |
| M-5 | The pre-guard checks both 1.3a CHECK definitions and the 20261139 function hash; the post-condition checks the new ones, the ACL and nine CHECKs. **RC-2:** every hash uses the one `prosrc` form with carriage returns removed; the test **recomputes** both constants (the 20261139 body between its `$submit$` tags, and the new body) from the committed files, and a CRLF control hashes equal |
| M-6 | The rollback follows the RC-4 order (lock, count and refuse, restore the body, narrow the CHECKs, md5-check, NOTIFY) and restores the 1.3a text byte for byte |
| M-7 | The checker has a row for each new fact; header names pre-check, checker, rollback and timing (RC-1 wording) |
| M-8 | 20261139's test pins its own 1.3a values as a fixed list (F-12) and still passes |
| M-9 | **RC-3** paste safety in the migration and the rollback: no `;` inside a string literal; no word "into" in any string literal or comment |

### 15.2 Template (both languages)

| # | Asserts |
|---|---|
| T-1 | English: subject, body and sign-off equal the approved English text with the reference and address filled in |
| T-2 | Hebrew: same for the Hebrew text; `lang="he"` and `dir="rtl"`; reference and address in `<bdi>` in HTML and between U+2068 and U+2069 in text |
| T-3 | The copy constant equals the text blocks of the template doc (drift guard) |
| T-4 | Escaping: an address with `<`, `&` or a quote is escaped once |
| T-5 | Subject contains only the fixed words and the reference; a malformed reference throws |
| T-6 | Deterministic: two renders byte-equal; no clock read |
| T-7 | No promise words or dates in either language's copy |
| T-8 | Source: no backslash, no code-default name, no `supportContact` import, no `ownerUserId` |

### 15.3 Acknowledgement config

One table test over the five sources (`read_error` waits per the ruling; the other four ready); a `.invalid` / display-name / list address → `..._invalid`; sender unset → `..._sender_unset`; **an address the allow-list refuses is still ready** (D-7); no failure result contains the address; source pin (pure, type-only import, no I/O).

### 15.4 Drain

| # | Asserts |
|---|---|
| A-1 | Happy path, English and Hebrew: `sendEmail` called once per acknowledgement row with `to` = the account address, `replyTo` = the support address, `kind: 'transactional'`, the row's key, `redactRecipientInLogs: true`, no `ownerUserId`; row `sent`; `ACKNOWLEDGED` audit with exactly the four details |
| A-2 | Language resolution (RC-6): profile `he` beats preference `en` and the preference is **not read**; preference used when profile empty; `es` → English with `languageResolved: 'es'`; nothing → English; an error on a deciding read → retryable `read_failed`, no send; a preference read error when the profile decides → no effect |
| A-3 | Phone-only (`email` null) → `skipped` `no_account_email`, no send, no audit; closed account → `account_closed` |
| A-4 | Allow-list refuses the customer → `skipped` `recipient_not_allowlisted`, no send, logged at `warn` (RC-9), no language read |
| A-5 | Readiness per kind: support address not allow-listed → acknowledgements claimed and sent, support rows wait, `notConfigured 1` when one is due; `read_error` → neither kind claimed (Option W), one alert per kind when due; sender unset → nothing claimed |
| A-6 | One setting read per run for a mixed batch (1.3d D-16 kept) |
| A-7 | Send once: two concurrent drains over a mixed batch send each row once; a reaped acknowledgement row is retried with its own key; dead letter at the maximum with `ACKNOWLEDGEMENT_FAILED` |
| A-8 | Final refusal and `idempotency_conflict` → `failed`, `ACKNOWLEDGEMENT_FAILED` with no code in details |
| A-9 | Tenant isolation: rows of two accounts each go to their own address; every read receives the claimed row's ids only; plus the three RC-7 cases (§9) |
| A-10 | Log sentinels: no customer address, support address, code default, subject or message in any line; acknowledgement lines carry `kind`, `language`, `languageResolved`, `languageSource` |
| A-12 | RC-8: "support ok ⇒ acknowledgement ok" over every source, sender and allow-list state; the forced acknowledgement-only not-ready branch names `kind: 'acknowledgement'` |
| A-13 | RC-11: the dispatch `switch` has a `never` check (a source pin; the compile-time half is the typecheck) |
| A-11 | Support-email behaviour unchanged (the existing D-tests pass unchanged apart from the per-kind wiring) |

### 15.5 Elsewhere

`eventAudience.test.ts` (both events tagged, counts), `platformBranding.test.ts`, `DangerZonePanel.test.ts`, the cron registry and drain-count label tests, `catalogueDrift.guard.test.ts` (unchanged: no new variable). The submit route's integration tests (happy path, 401, 400, 429) are unchanged because the route and its repository call do not change; they are re-run.

Run: `npm test -- lib/business-os/issue-reports lib/email lib/audit lib/admin/jobs lib/cron app/admin/components/jobs app/api/business-os/issue-reports app/api/cron components/business-os/purge supabase/migrations/__tests__`, then the typecheck filtered to touched files (checking the command did not die). No entitlements import, so `test:bos-entitlements` is not needed.

---

## 16. Risks

| # | Risk | Handling |
|---|---|---|
| K-1 | The payload under one key changes between attempts: the customer changes their login email or language, an admin changes `support_email`, or `NEXT_PUBLIC_APP_URL` / `RESEND_FROM_EMAIL` change. The provider answers `invalid_idempotent_request` → `failed` (the customer may already have the email) | Same class as 1.3 K-3 and 1.3d RC-6; documented in the drain header; admin Retry after the key window. Freezing language and address on the row would remove it, at the cost of storing an address in the outbox (rejected in 1.3) |
| K-2 | Acknowledgements for reports filed on the live Staging-role deployment between the apply (before 1.4a merges) and the 1.4b deploy wait, then are sent late (RC-1; *corrected: the first draft said "development only"*) | Hold: no Staging test report in that window (§3); a report filed anyway gets a late "we got it", allow-listed addresses only |
| K-3 | A Staging tester is not on the allow-list and sees no acknowledgement | Skip reason `recipient_not_allowlisted` names it, logged at `warn`; S-1's outcome is the probe (RC-10) |
| K-4 | Twice the rows per report halves the reports per batch | 5 reports per 5-minute run per runner is far above expected volume; Drain now on demand |
| K-5 | A Spanish-language account gets English | Q-B2 (decided: yes); counted from the logs by `languageResolved: 'es'` |

---

## 17. Out of Scope

The form and header button, owner labels for audit events, the export switch (all 1.5); any other customer notice (M4); a preheader; Spanish text; back-filling acknowledgements; storing the recipient or language on the row.

---

## 18. Open Questions

| # | For | Question | Dev's proposal |
|---|---|---|---|
| Q-B1 | Barak | Split into 1.4a (storage) and 1.4b (send), or one PR? | Split (§3) **Decided (Barak, 2026-12-04): split.** |
| Q-B2 | Barak | Accounts set to Spanish get the English acknowledgement until a Spanish text is approved. Acceptable? | Yes; Spanish as a later text approval **Decided (Barak, 2026-12-04): yes, Spanish gets English.** |
| Q-S1 | SA | Acknowledgement on an unreadable support setting: wait (W) or send with the default (S)? | W (§8) **Ruled (SA): W.** |
| Q-S2 | SA | Per-row allow-list pre-check closes as `skipped` `recipient_not_allowlisted` (D-5), while a transport `blocked` stays `failed` | Yes **Ruled (SA): yes, plus RC-9.** |
| Q-S3 | SA | New events `ACKNOWLEDGED` / `ACKNOWLEDGEMENT_FAILED`, or reuse `EMAILED` / `EMAIL_FAILED` with `kind`? | New events (D-8) **Ruled (SA): new events.** |
| Q-S4 | SA | Migration timing: development before merge; the Staging-role database after the 1.4b build is live (§5.5) | As stated **Ruled (SA, RC-1): one database, one apply before 1.4a merges; hold Staging test reports until 1.4b is live.** |
| Q-S5 | SA | Audit skipped acknowledgements? | No, as 1.3 **Ruled (SA): no.** |
| Q-S6 | SA | Keep `createWithSupportEmail` as the method name (D-10)? | Keep **Ruled (SA): keep.** |

---

## 19. Task List

**1.4a — storage**
- ✅ 1. Confirm branch `feature/bos-issue-reporting-1-4a`
- ⬜ 2. `business-os-schema-check`: verify `business_profiles.language`, `user_preferences.preferred_language`, that `user_id` is unique in both tables (RC-6), and the outbox CHECK definitions on the live development schema (read-only; counts and booleans, never values). **Part done (2026-12-04):** `npm run schema:check` (zero-row selects against development, ref `feature/bos-issue-reporting-1-4a` @ `0f585b30`, working tree dirty) scanned 799 selects; it reported 25 findings, none on `business_profiles.language`, `user_preferences.preferred_language` or any issue report table (all 25 are older and unrelated). **Not done by Dev:** the `user_id` uniqueness and the live CHECK definitions are catalog facts the script cannot see, and Dev has no read-only SQL tool here. They are pre-check rows 2, 3 (gates) and 9, 10 (information), run by DO or the main session through `execute_sql` before the apply
- ✅ 3. Reserve migration number 20261141 (re-checked `origin/main` and every remote branch: no 2026114x file but 20261140)
- ✅ 4. Migration 20261141 per §5.2 (RC-1 timing in the header, RC-2 hash form, RC-3 paste safety)
- ✅ 5. Pre-check (10 rows: 8 gates, 2 information), checker (8 rows: 1 to 3 must FAIL before the paste), rollback (RC-4 order)
- ✅ 6. Model constants: second kind, three skip reasons, header
- ✅ 7. Re-pin the 20261139 text test to fixed 1.3a values; new migration text test (§15.1, M-1 to M-9 with negative controls and the CRLF control)
- ✅ 8. Kind label on Jobs and queues (with a test that the map equals the model's kinds); repository header comments (Q-S6 keep the name). RC-11: no 1.4a code branches on kind, so no switch was added
- ⬜ 9. Tests and the filtered typecheck; hand to SA code review, then Barak's diff. **Tests and typecheck done (2026-12-04):** 127 suites, 5,818 tests across `supabase/migrations/__tests__`, `lib/admin/jobs`, the issue report repositories, `lib/business-os/issue-reports`, the issue report and cron routes, `scripts/__tests__`, purge and export classification. One 1.3 test that used `acknowledgement` as its "unknown kind" example now uses another name. Full `tsc` (8 GB heap) ran to completion: no heap failure, 1,834 older errors, **none in a touched file**. Awaiting SA code review
- [ ] 10. E-1: the one apply to the shared development / Staging-role database, before 1.4a merges (RC-1). Waits for DO's §13.1 Environment changes section, SA's review of it, and Barak (DO / main session runs the checks; Barak pastes). Hold Staging test reports from here until 1.4b is live

**1.4b — the send**
- ✅ 11. Template module and its tests, both languages (§7, §15.2); branding importer allow-list
- ✅ 12. `acknowledgementConfig` and its tests (§6.2, §15.3), with SA's §8 ruling
- ✅ 13. Drain: per-kind readiness, `DRAIN_KINDS` gains the kind, dispatch, `deliverAcknowledgement`, helpers per kind, header (§6)
- ✅ 14. Drain tests A-1 to A-13 (with RC-7, RC-8, RC-11; the 1.4a CR-1 test flipped on purpose)
- ✅ 15. Audit events registered and tagged (§11)
- ✅ 16. Jobs and queues labels and dialog copy (§12)
- ✅ 17. `DangerZonePanel` U-10; `SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` U-10; QA 1.4a E-2 purge descriptor wording
- [ ] 18. Full listed test run and the filtered typecheck; SA code review, QA, Barak's diff. **Tests and typecheck done (2026-12-04):** 466 suites, 16,738 tests green (the §15.5 list plus `app/admin/__tests__`, `app/api/admin/jobs-queues`, `lib/business-os/purge`, `lib/business-os/data-export`, `lib/repositories/__tests__`, `scripts/__tests__`, `lib/business-os/billing`). Full `tsc --noEmit` (8 GB heap) ran to completion: no heap failure, the semantic pass ran, 1,834 older errors (the 1.4a baseline), **none in a touched file**. Awaiting SA code review
- [ ] 19. After merge and deploy: Staging sign-off per §13.2 (gate, S-1 to S-6 on counts, hold still), recorded by role. No apply (RC-1) and no allow-list step (RC-10)
- [ ] 20. BA: requirement status per stage and the 1.5 row RC-9 events (targeted edit)

### Dev implementation notes (1.4b)

**Branch:** `feature/bos-issue-reporting-1-4b`, cut from the 1.4a head `369999c3`. Nothing committed, no SQL file touched, nothing applied (RC-1).

| Item | What was built | Note |
|---|---|---|
| Template (§7) | `lib/email/templates/issue-report-acknowledgement.ts`: `ISSUE_REPORT_ACKNOWLEDGEMENT_COPY` (the approved text), `renderIssueReportAcknowledgementEmail`, `issueReportAcknowledgementLanguageFor` (`he` → Hebrew, anything else → English, Q-B2) | Isolation in Hebrew only: `<bdi>` (no `dir`, the `exportRequestedEmail.ts` precedent) in HTML, U+2068 / U+2069 from `String.fromCharCode` in the text part and the subject. No preheader, no link (the address is text, as in the support email). The reference sits on its own bold line |
| Drift guard (T-3) | The test reads the template document's `text` blocks (carriage returns stripped) and compares subject, body and sign-off for both languages | Passes, so the constant is the approved text word for word |
| Config (§6.2) | `lib/business-os/issue-reports/issueReportAcknowledgementConfig.ts`, function `acknowledgementConfig(resolved)` (the §6.1 name) | Reuses the support config's codes, `isSingleBareAddress` and `ISSUE_REPORT_SENDER_NAME`; no allow-list check on the support address (D-7) |
| Drain (§6) | `DRAIN_KINDS = ['support_email', 'acknowledgement']`; one setting read, two pure readiness checks; per not-ready kind its own `hasDue([kind])` and its own alert or info line with `kind` (RC-8); claim of the ready kinds only; `configured` = the support email's readiness | The dispatcher keeps the name `deliver` (the 1.3d D-14 source pin finds it) and is a `switch (row.kind)` with a `never` check (RC-11); branches `deliverSupportEmail` (the 1.3 body, unchanged) and `deliverAcknowledgement`; the post-send closing is shared in `closeSend`. The log messages of the support email are byte-for-byte the 1.3 ones; its alert and info lines now also carry `kind` |
| Acknowledgement order | Report (RC-7, first) → identity → `none` / `closed` skips → per-row allow-list (warn on refusal, RC-9) → profile language → preference only if the profile gives no usable value (RC-6) → render → send | Lines after the language reads carry `language`, `languageResolved`, `languageSource` |
| Audit (§11) | `BOS_ISSUE_REPORT_ACKNOWLEDGED` (info), `BOS_ISSUE_REPORT_ACKNOWLEDGEMENT_FAILED` (warning), tagged `bos`; count pins 242 → 244, bos 76 → 78 | Same four details, no code. Skips not audited (Q-S5) |
| Admin copy (§12) | Cron registry and `drainCounts.ts` labels (kept equal); Drain now `does` / `doesNot`; Retry recipient and next step; Cancel next step | The existing Drain now `doesNot` line was reworded too: the allow-list now holds back only the reports to support |
| U-10 | `DangerZonePanel.test.ts` lists the acknowledgement config (`resolved: ResolvedSupportEmail`) and template (`supportEmail: string`); the drain line is "U-9 and U-10, its wiring". `SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` gains the U-10 row and a change-history row | |
| E-2 (QA 1.4a) | `lib/business-os/purge/descriptors.ts`: the `issue_report_outbox` reason and note now name the acknowledgement. Text only; still `never` | Older copies of the same wording were left alone, outside E-2's scope: `lib/business-os/businessOwnedTables.ts`, `scripts/generate-test-account-cleanup-sql.ts` (it feeds the generated cleanup SQL, which is pinned to a committed migration) and `classification-baseline.json` |

**Tests changed on purpose.** The 1.4a CR-1 test is flipped (both kinds claimed, each to its own recipient). In D-5 and D-5b, an allow-list refusal of the support address now still claims the acknowledgement kind (an empty batch there), the "nothing due" case has one info line and one due check per waiting kind, and EC-1 (a) has two alerts (one per kind). The rest of the 1.3 drain tests pass unchanged (A-11).

**A-9 crossed fixtures, as read here.** Account A has only an acknowledgement row and account B only a support row; the test asserts that A's acknowledgement goes to A's address and is never B's support `replyTo`. (Within one account the two are the same address by design: the support email's Reply-To and the acknowledgement's recipient are both that account's login.)

**For SA / DO: EB-6's probe expects `attempts 0` on the skipped row.** The claim bumps `attempts` before the drain decides, so a row skipped `recipient_not_allowlisted` reads `attempts 1` (the Jest fake models this). EB-6's pass condition needs that correction before the sign-off.

---

## SA Review Notes

### SA Review — Workplan (1.4)

**Reviewed by SA — 2026-12-04**
**Status:** ✅ Approved with changes (RC-1 to RC-12). Code may start after the RCs are folded in. Q-B1 and Q-B2 go to Barak with the recommendations below.

#### Claims checked in the code (branch `0f585b30`)

| Claim | Result |
|---|---|
| F-1, F-4: kind CHECK `('support_email')`, skip-reason CHECK three values, unique `(report_id, kind)` | ✅ `20261139_issue_report_outbox.sql:86-99` |
| F-2: submit function INVOKER, fixed `search_path`, `service_role` only, one `support_email` row; the route and repository never name a kind | ✅ `20261139:120-151`; `IssueReportRepository.ts` |
| F-3, F-5: claim takes `p_kinds`; `DRAIN_KINDS` is a separate explicit list | ✅ `issueReportOutboxDrain.ts:129`; `IssueReportOutboxRepository.ts:146, 194` |
| F-7: `issueReportAccountEmailState` classifies `none` / `closed` / `usable`; identity read by `row.user_id` | ✅ `issue-report-support.ts:124`; `AuthAccountRepository.findUserIdentity` (404 → `null`, other errors → error) |
| F-8: both language readers are `user_id`-scoped, return an error rather than swallow it, and default to the **service-role** client (so the cron, which has no session, does not read `null` and silently fall back to English) | ✅ `BusinessProfileRepository.ts:436, 1351`; `UserPreferencesRepository.ts:56, 83`. Precedent for a durable worker reading language by the job's `user_id`: `moduleExportWorkerDeps.ts` |
| "The deployed 1.3 code keeps working against the new schema" (needed for §5.5) | ✅ The 1.3 drain claims and `hasDue`s `support_email` only; its row Zod (`kind: z.enum(...)`) parses claimed rows only, so it never meets an acknowledgement row. The admin readers (`AdminJobsQueuesRepository`, `buildQueueItemsView.kindLabel`) take `kind` as a string and label an unknown one "Other". Cancel writes `cancelled_by_admin`, which both CHECKs allow. The route is unchanged |
| F-15: 20261141 is free | ✅ `origin/main` ends at 20261140 |

#### Design rulings

| Item | Ruling |
|---|---|
| D-1: acknowledgement row in the same transaction, `issue_report_submit` replaced in place | ✅ **Approved.** This is the store-first design CR-6 and OQ-S1 call for ("every outbound effect is one row with a `kind`"). The alternatives Dev lists (insert after the call, or create the row when the support email sends) either lose the row in a crash or tie the customer's email to the support email. Same signature, so no route, repository or grant change |
| D-2: a row for **every** report, phone-only included | ✅ **Approved. This is the right choice, not "no row for phone-only".** (1) There is one decision point, at send time, using the classifier the support email already uses, so "no email on record" in the support email and the skip cannot disagree. (2) Deciding at submit would put an auth-admin identity read in the request path: one more failure mode and more latency in the user's submit, for nothing in return. (3) The account's email can change between submit and send. (4) The `skipped` row records that the customer was not emailed and why, which 1.5's "My reports" and any support question can rely on. Cost: one skipped row per phone-only report, shown in the 7-day skipped count. That is acceptable |
| D-3: skip reasons `no_account_email`, `account_closed`, `recipient_not_allowlisted` | ✅ Approved |
| D-4: recipient = the live login email of `row.user_id`, never stored | ✅ Approved. Storing it would put an address in the outbox, which 1.3 rejected, and it would also need a column, a CHECK and a cleanup decision |
| D-5 / **Q-S2**: per-row pre-check → `skipped` `recipient_not_allowlisted`; transport `blocked` stays `failed` | ✅ **Approved**, plus RC-9. Pre-checking avoids a provider call and keeps a Staging-only condition out of `failed`. The transport's `blocked` is now a backstop for something the pre-check missed, and `failed` lets an admin Retry it, the same reasoning as 1.3 RC-2. A skipped row cannot be Retried (eligibility is `['failed']`). On Staging that is acceptable, because the skip reason names the cause |
| D-6: language at send time; `es` → English; **a failed read retries, never falls back** | ✅ **Approved**, as narrowed by RC-6. The reasoning is right. Language is part of the payload under the key. If an attempt the provider accepted (for example, a timeout after acceptance) were followed by a fallback-language retry, the row would end `idempotency_conflict` and the customer would already have the email. Retrying until the read succeeds, or until the dead letter, is the only safe option. It deliberately differs from the unkeyed plan-cancel email, and the drain header must say so |
| D-7: readiness per kind from one setting read; no allow-list check on the support address for the acknowledgement | ✅ **Approved.** For the acknowledgement, the support address is a Reply-To and a line of text, not a recipient, so the recipient guard does not apply to it. That kind's real recipient is checked per row (D-5). One read per run stays (1.3d D-16). The consequence that the customer can be told "we got it" while the support email waits (support address refused) is acceptable: the report is stored, so the sentence is true |
| `configured` keeps its 1.3 meaning | ✅ Approved: DevOps probes and the R-0 evidence read it. It holds only while support readiness ⊇ acknowledgement readiness, so RC-8 pins that |
| D-8 / **Q-S3**: new events `BOS_ISSUE_REPORT_ACKNOWLEDGED` / `..._ACKNOWLEDGEMENT_FAILED` | ✅ **New events.** CR-8 lists "customer notified" as its own state change. 1.5's owner labels differ ("we emailed you a confirmation" against "your report was emailed to support"). Reusing `EMAILED` with `kind` in the details would make every audit reader and every 1.5 label branch on a details field. Severities `info` / `warning` match the 1.3 pair and are valid values (an invalid one kills the whole batch). The RC-9 carry-over to the 1.5 row (owner labels, `ACKNOWLEDGEMENT_FAILED` neutral) is right, and it is a BA edit |
| D-9: no back-fill | ✅ Approved. The only earlier reports are the 1.3 Staging test reports |
| D-10 / **Q-S6**: keep `createWithSupportEmail` | ✅ **Keep**, with the header saying "the report and its outbox rows (support email and acknowledgement)". A rename is churn across the route, its tests and the 1.3 guards, with no behaviour gained |
| **Q-S1**: acknowledgement when the setting is unreadable | ✅ **Option W (wait)**, as Dev recommends. It is A′ applied to a second use of the same address. `read_error` is the one source that changes the address with nobody changing anything. Under S, the Reply-To and the printed address could differ between two attempts of one row (→ `idempotency_conflict`), and the customer would keep mail naming the wrong inbox. The cost is one 5-minute run. `config` / `missing` / `empty` / `invalid` use the resolver's address for both kinds |
| **Q-S5**: audit skipped acknowledgements | ✅ **No**, as in 1.3. A skip notifies nobody, so CR-8's "customer notified" does not happen. The row keeps the skip reason and the log line carries it. RC-9 makes the one skip that could hide a production misconfiguration visible at `warn` |
| §7: preheader not rendered | ✅ Approved. The approved doc marks it optional, and the base template has no slot. Adding one changes every platform email. If Barak wants it, it is a follow-up |
| Send once under live reads (§6.4, K-1) | ✅ Sound. Structural: the unique key. Concurrency: `SKIP LOCKED` plus compare-and-set. Retry: own key, and the backoff ceiling keeps all five attempts inside the provider's key window. A live input that changes between attempts can only cause a **refusal** (`idempotency_conflict` → `failed`), never a second email. The one way to get a second copy is an admin Retry after the key window, which 1.3 already accepted and the Retry dialog names. K-1 is the same class as 1.3 K-3 / 1.3d RC-6 and is accepted |

#### Tenant isolation (tenant-isolation-guard)

✅ Sound. The claim is cross-account by design. After it, every read is keyed on the claimed row's own ids: the report through `findByIdForUser(report_id, user_id)`, the identity through the auth admin API by `row.user_id`, and both language readers through `.eq('user_id', row.user_id)`. **`findByIdForUser` is also what binds the row to its report.** An outbox row whose `user_id` differs from its report's owner reads as `report_missing` and is skipped, so no mismatched row can send one account's reference to another account's address. Keep that read **first** in `deliverAcknowledgement`, before the identity read (RC-7 pins it). The recipient comes only from `row.user_id`'s identity, and `row.user_id` is written only by the submit function from the session's `p_user_id`. The table has no client grants (CR-5, SR-2), so nothing a request supplies reaches it. The setting read is platform-wide and keyed on a constant. A-9 is the right test. Add the mismatch case to it (RC-7).

#### Required changes

1. **RC-1 — The development database and the Staging-role database are one database. Correct §3, §5.5, §13 and K-2.** (Priority: **High**)
   - **The fact.** 1.3d K-2 and R-1.5 ("That database also serves the development role and other sessions") and the 1.3 S-1 apply record show that the database serving the Staging role is the development database. The Staging role is the production target, the flag is on there, and its cron drains every five minutes (R-0).
   - **What it breaks.** E-1 and E-3 are the same apply. The statements "the only gap is on development" (§3) and "Staging-role database after the 1.4b build is Ready" (§5.5, E-3) do not describe a real second step.
   - **Ruling (Q-S4).** **One apply, to that shared database, before the merge of the PR that carries the migration** (supabase-ops §4 test, case 1). The case-1 premise is verified above: the deployed 1.3 code keeps working against the new schema. With the split, that means after 1.4a's SA code review and Barak's diff approval, and before 1.4a merges.
   - **The gap is then on the live Staging-role deployment, not "development only".** Until 1.4b deploys, every report filed there gets an acknowledgement row that the deployed drain never claims. Those rows count as due and waiting on Jobs & queues, and they are sent late once 1.4b is live, to allow-listed addresses only. Plan a **hold**: no Staging test report between the apply and the 1.4b deploy. Any report filed in the gap is accepted as getting a late "we got it".
   - Remove E-3 as a separate apply. DO confirms, by role, whether any **other** database is drained by a deployment of this code (the Preview database was not provable in R-0). Any such database follows the same rule. A database without 20261139 refuses at the pre-guard. Any future Production apply runs 20261139 and 20261140 first.

2. **RC-2 — Hash `prosrc`, not `pg_get_functiondef`, with carriage returns handled.** (Priority: **High**)
   - **Why it matters here.** The 1.3a apply stored the pasted bodies with CRLF on this very database (1.3 task 11a). So a plain md5 of the live `issue_report_submit` very likely **does not** equal the committed LF body, and an unnormalised pre-guard would refuse a correct database. `pg_get_functiondef` adds a header the server renders, so its hash does not depend on the file alone.
   - **Rule.** Every hash of a function body (the migration pre-guard and post-condition, pre-check, checker, rollback) uses `md5(replace(prosrc, chr(13) || chr(10), chr(10)))`, the 1.3 S-1 form, or `md5(replace(prosrc, chr(13), ''))`, the checker B row 10 form. Choose one and use it everywhere. The attributes (INVOKER, volatility, owner, `search_path`, ACL) stay as separate catalog checks, the way the 20261139 post-condition 9 does it.
   - **Test.** The migration text test **recomputes** both constants (the 20261139 body between its `$submit$` tags, and the new body) from the committed files, and includes a CRLF control that hashes equal.

3. **RC-3 — Paste safety for every file the user pastes** (migration and rollback). No `;` inside a string literal. **No word "into" in any string literal or comment.** The Supabase editor misreads it, even quoted. `INSERT INTO` as SQL is fine, as in 20261139. One `BEGIN; … COMMIT;`. The text test asserts the "into" rule on literals and comments. (Priority: Medium)

4. **RC-4 — Rollback order and lock** (§5.4). Inside its transaction, in this order:
   1. `LOCK TABLE public.issue_report_outbox IN SHARE ROW EXCLUSIVE MODE`, so a live submit cannot add an acknowledgement row after the count.
   2. Count acknowledgement rows and new skip reasons, and refuse if any exist.
   3. Restore the 20261139 function body.
   4. Narrow both CHECKs.
   5. md5-check the restored body (RC-2 form).
   6. `NOTIFY`.

   State in the plan that once any acknowledgement row exists, the rollback is unusable by design (even cancelled rows block it). The undo is then a code revert of 1.4b, with the rows left in place. (Priority: Medium)

5. **RC-5 — Staging sign-off: prove exactly-once by counts and hold still, the 1.3d R-1 way** (§13). (Priority: **High**)
   - **(a) Gate.** Before S-1: `/api/version` reports the Staging role and a commit containing 1.4b. Baseline counts are 0 for: acknowledgement rows, `BOS_ISSUE_REPORT_ACKNOWLEDGED`, and `..._ACKNOWLEDGEMENT_FAILED`. The latest scheduled run shows `configured 1`, `notConfigured 0`.
   - **(b) S-1 / S-2 pass on counts, not on the page.** Crons run on the Staging role, so read the run record of whichever run acted. Pass means: one acknowledgement row `sent`, `attempts 1`; exactly one `ACKNOWLEDGED` audit row; zero `ACKNOWLEDGEMENT_FAILED`; one support email; and still **one** acknowledgement in the customer inbox ten minutes later.
   - **(c) S-1 also checks** that the Hebrew **subject** shows the reference intact in the inbox list. The isolate characters must render invisibly. That is the one rendering a unit test cannot see.
   - **(d) Hold still** from the gate until the last test row is `sent`. Nobody changes `support_email`, `RESEND_FROM_EMAIL`, `NEXT_PUBLIC_APP_URL`, `EMAIL_RECIPIENT_ALLOWLIST`, **the test account's login email, or its language columns**. In particular, S-4 (English) uses a second account, or changes the language only **after** S-1's row reads `sent` (K-1).
   - **(e) S-5** runs only if an existing account whose login address the list refuses is available. Otherwise it is recorded "not probed live; A-4 in Jest", as 1.3 R-1.5 was. Never create or edit list entries to make the probe possible.
   - **(f) S-6** uses the R-1.4 method: marker counts plus a positive control, Barak answers yes or no for the addresses. A zero control means "not probed".

6. **RC-6 — Read only the language column that decides the answer** (§6.3, A-2). Read `business_profiles.language` first. Read `user_preferences.preferred_language` **only** when the profile gives no usable value.
   - A read error on a column that decides the answer → retryable `read_failed`.
   - A preference read that is never needed cannot fail the row.
   - Log `language` (rendered, `en` / `he`), `languageResolved` (`en` / `es` / `he`) and `languageSource`. The Spanish cases (Q-B2) can then be counted from the logs.
   - Task 2 (`business-os-schema-check`) also confirms that `user_id` is unique in both tables. Both reads use `.maybeSingle()`, so a duplicate would turn every acknowledgement for that account into a read error and then a dead letter.

   (Priority: Medium)

7. **RC-7 — Tenant-isolation tests** (A-9). Add three things:
   - An outbox row whose `user_id` is not its report's owner → `skipped` `report_missing`, no identity read, no send.
   - Every repository call receives the claimed row's `user_id`. The identity read is reached only after the report read.
   - The acknowledgement's `to` is never `replyTo` of any support row in the batch: two accounts, crossed fixtures.

   (Priority: Medium)

8. **RC-8 — Pin the `configured` invariant** (§15.3 / A-5). This is a table test over every resolver source and every sender and allow-list state: whenever `supportEmailConfig` is ok, `acknowledgementConfig` is ok. If a later edit breaks that, `configured 1` would no longer mean "every kind ready", and the DevOps probes would read wrong. Also, when **only** the acknowledgement is not ready (it cannot happen today, but a test makes the branch real), the alert line names `kind: 'acknowledgement'`. `hasDue` is called per not-ready kind, so each alert line is accurate. (Priority: Low)

9. **RC-9 — Log `recipient_not_allowlisted` at `warn`, not `info`** (§10). On Staging it is expected. If `EMAIL_RECIPIENT_ALLOWLIST` were ever set on a real customer-facing deployment, every acknowledgement would be skipped, and with no audit event (Q-S5) and no `failed` row, an `info` line is the only trace. `no_account_email` and `account_closed` stay `info`. (Priority: Low)

10. **RC-10 — Environment steps go through DO and `env-change-protocol`** (§13). E-1 is the apply under supabase-ops §4: pre-check, checker shown to `FAIL`, the user pastes only the migration, then the checker and the advisors. It is written as a DO `## Environment changes` section with before-state, probe, timing against the deploy (RC-1) and rollback, and SA reviews it before it runs.
    - **E-2 as written cannot be done.** `EMAIL_RECIPIENT_ALLOWLIST` is the sensitive type and cannot be read back (R-0), and an entry count does not show whether an address is covered.
    - **Replace E-2** with: "no step; S-1's outcome is the probe (`sent`, or `skipped` `recipient_not_allowlisted`)". If an address must be added, that is a change on the production target (user-executes, redeploy, undo). It is planned by DO and reviewed by SA separately, and this review does not clear it.

    (Priority: Medium)

11. **RC-11 — Dispatch must be exhaustive at compile time** (§6.1 step 5). Use a `switch (row.kind)` with a `never` check, so that adding a third kind to the model without a delivery branch fails the typecheck. The runtime throw (left to the reaper) stays for the impossible case. (Priority: Low)

12. **RC-12 — Drain header and docs** (§6, §14). The drain header gains three things:
    - The acknowledgement's payload inputs under the key: login email, language columns, `support_email`, sender, app URL (K-1).
    - Why a failed language read retries instead of falling back (D-6, against the unkeyed plan-cancel email).
    - Option W for the acknowledgement.

    The RC-1 correction goes into the migration header's timing line as well, because supabase-ops copies the header's timing into the plan. (Priority: Low)

#### Other checks

- **Migration shape (§5.2):** ✅
  - Pre-guard first, with nothing applied on refusal.
  - Same constraint names; a brief exclusive lock on a tiny table, bounded by `lock_timeout`.
  - `CREATE OR REPLACE` keeps owner and ACL, and the REVOKE / GRANT is restated (SR-4).
  - Post-conditions reuse the 1.3a loops. Nine CHECKs and two unique keys are unchanged in count.
  - Checker shown to `FAIL` before the apply.
  - No FK, table or bucket is added, so 20261140, purge and export are untouched (F-11 confirmed: the cleanup and purge paths are kind-agnostic).
- **F-12:** ✅ Re-pinning the 20261139 text test to fixed 1.3a values, with the model pin moving to the 20261141 test, is right. The old migration's text never changes, so its test must not follow the model.
- **Template (§7):** ✅
  - The copy constant compared with the approved doc (T-3) is the right drift guard.
  - Hebrew-only isolation with `String.fromCharCode` follows the `exportRequestedEmail.ts` precedent, and no backslash appears.
  - The subject is built only from the pattern-checked reference.
  - Escaping happens once, at the point of insertion.
  - No `ownerUserId`, and no import of the code default (F-13, U-10).
- **Batch and lease (§6.5):** ✅ Each acknowledgement row adds two indexed single-row reads (one with RC-6) to the 1.3 budget. Ten sends at 4 s still fit inside 60 s. A row cut off by the time limit is reaped and retried with its own key.
- **Bounded audit flush, Pino, no `console.*`:** ✅ Unchanged wiring. The files touched already comply.
- **Public-repo hygiene:** ✅ The plan names environments by role and holds no project ids, key prefixes, addresses or secret locations. Commit hashes and variable **names** are fine. Keep the sign-off evidence by role (RC-5).
- **Skills not engaged:** `bos-llm-call-standards` (no AI call); `business-os-entitlements` (no import from that module).

#### Optimisation suggestions (not blocking)

- Run the per-row allow-list check (D-5) **before** the language reads, as §6.3's order already does. Keep it, so a refused row costs no language read.
- Jobs & queues: the `skipped` label could name the kind ("confirmation not sent: no email / not on the allow-list"). That is only if it stays one string per job, so do not add per-kind plumbing.

#### For Barak (SA recommendations; the main session puts these to him)

| # | Question | SA recommendation |
|---|---|---|
| **Q-B1** | Split 1.4a (storage, ~1 day) / 1.4b (send, ~2.5–3 days), or one PR? | **Split**, as Dev proposes. It follows Barak's own rule (B-7: a migration mixed with code) and the 1.3a precedent, and 1.4a's code is inert. The one cost, corrected by RC-1, is that the gap is on the **live Staging-role deployment**, not on a development-only database. Reports filed there between the apply and the 1.4b deploy get their "we got it" late. Holding Staging test reports until 1.4b is live avoids it entirely. One PR would remove that gap and save a PR (relevant to pacing PR volume). SA has **no safety objection to either** |
| **Q-B2** | Accounts set to Spanish get the English acknowledgement until a Spanish text is approved? | **Yes.** CR-13 requires Hebrew and English "at minimum". The approved template covers exactly those two. Sending Spanish would need a text Barak has not approved (OQ-B11). With RC-6, these cases are counted in the logs (`languageResolved: es`), so Barak can decide later whether a Spanish text is worth approving |

#### Approval

- [x] Workplan approved with changes. Proceed to implementation once RC-1 to RC-12 are folded into the plan, and Barak has answered Q-B1 (it decides the branch and the PR count) and Q-B2.
- The apply (E-1) and the Staging sign-off are **not cleared** by this review. They are cleared by SA's review of DO's Environment changes section (RC-10).

**Approved: Yes with changes**

#### Dev: RCs folded in (2026-12-04)

| RC | Status | Where |
|---|---|---|
| RC-1 | ✅ | §3, §5.5, §13.1, K-2, tasks 10 and 19, the migration header's timing line |
| RC-2 | ✅ | §5.2 (one hash form, `md5(replace(prosrc, chr(13), ''))`), M-5 |
| RC-3 | ✅ | §5.2 paste safety, M-9 |
| RC-4 | ✅ | §5.4, M-6 |
| RC-5 | ✅ | §13.2 (gate, counts, Hebrew subject, hold still, S-5 rule, S-6 method) |
| RC-6 | ✅ | §6.3, §10, A-2, task 2 (`user_id` unique in both tables) |
| RC-7 | ✅ | §6.3, §9, A-9 |
| RC-8 | ✅ | §6.1, A-12 |
| RC-9 | ✅ | §10, A-4 |
| RC-10 | ✅ | §13.1 is a placeholder for DO; E-2 is no step; E-3 removed |
| RC-11 | ✅ | §6.1 step 5, A-13 (1.4b; 1.4a code does not branch on kind) |
| RC-12 | ✅ | §6.4 (drain header, 1.4b); migration header timing (1.4a) |

### SA Code Review (1.4a)

**Code Review by SA — 2026-12-04** (worktree `feature/bos-issue-reporting-1-4a`, uncommitted, on `0f585b30`)
**Status:** ✅ Code Approved, with one required test (CR-1) that Dev adds before QA runs. QA confirms it; SA does not need another pass.

#### Checked against the RCs

| Item | Result |
|---|---|
| **RC-1** timing in headers | ✅ Migration header lines 11–15: one database, apply once before 1.4a merges, after SA code review, the diff approval and SA's review of the DO section; deployed 1.3 keeps working; the hold on Staging test reports; any other drained database needs 20261139 and 20261140 first. Pinned by M-7 |
| **RC-2** one hash form everywhere | ✅ `md5(replace(prosrc, chr(13), ''))` in the pre-guard, post-condition 5, pre-check row 4, checker row 3, rollback guard and restore check; no `pg_get_functiondef` anywhere. **Recomputed by SA** from the committed files (LF, no CR on disk): the 20261139 body = `51534580…`, the 20261141 body = `b2023940…`, the rollback body is byte-equal to 20261139's. Matches the live pre-check row 4. The test recomputes both and has the CRLF control (equal after the strip, different before) and a negative control for an unstripped hash |
| **RC-3** paste safety | ✅ SA scan: in the migration and the rollback, "into" occurs only on the `INSERT INTO` lines (3 and 2); no CR, no non-ASCII; one `BEGIN; … COMMIT;` each; no `;` inside a literal (`'issue-report:'` uses a colon). `.gitattributes` pins all four files `eol=lf` (`git check-attr` confirms, including the `SQL[[:space:]]Scripts` path). The paste rule has negative controls |
| **RC-4** rollback order and refusal | ✅ Body guard (refuses unless the live body is the 20261141 one), then `LOCK … SHARE ROW EXCLUSIVE` **before** the count, refuse on any acknowledgement row or new skip reason, restore the 20261139 body, then narrow both CHECKs, then md5-check the body, both CHECK definitions and EXECUTE scope, then `NOTIFY`. The lock and the count are separate statements in a volatile DO block, so under read committed the count takes a fresh snapshot after the lock is granted and sees any submit that committed while it waited. Header states "unusable once any acknowledgement row exists … No known undo for data" |
| **SR-4** lockdown restated | ✅ `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role` then `GRANT EXECUTE … TO service_role`; post-condition 4 checks INVOKER, volatile, table owner, `proacl IS NOT NULL` (a NULL ACL would mean the PUBLIC default), no PUBLIC entry, the fixed `search_path`, EXECUTE for `service_role` only; post-condition 3 re-runs the 1.3a table-privilege loops; post-condition 6 the rights the invoker function needs |

#### Guards and post-conditions can fail

- **Pre-guard:** each of its five refusals compares to an exact value (schema CREATE, table present, both `pg_get_constraintdef` strings, body md5). The two CHECK strings and the md5 are the ones the live pre-check read `ok` on 2026-12-04 (rows 2–4), so the guard passes on the real database and refuses anything else. A `NOT VALID` constraint renders with a suffix and would refuse, so rows outside the 1.3a sets cannot exist on a database that passes (see O-1).
- **Post-conditions:** the new CHECK strings are the Postgres rendering of a two-value and a six-value `IN` list, the same form as the confirmed three-value one; the body md5 is stronger than the "two inserts" check §5.2 planned. All raise inside the one transaction, so nothing is applied on failure.
- **Checker rows 1–3 FAIL before the apply:** row 1 expects the two-kind string (live: the one-kind string), row 2 the six-reason string (live: three), row 3 the `b2023940…` body (live: `51534580…`, per pre-check row 4). Rows 4–7 are kept facts and read `ok` before and after. Row 8 is information only and cannot raise if the table is missing (the `CASE` guards the `query_to_xml` call).

#### 1.4a sends nothing; nothing else touches acknowledgement rows wrongly

| Path | Result |
|---|---|
| **Deployed 1.3 drain**, between the apply and the 1.4b deploy | ✅ Ignores the rows; it neither errors nor dead-letters them. `claim_due_issue_report_outbox` filters `due.kind = ANY (p_kinds)` with `p_kinds = ['support_email']`; `hasDue` filters `.in('kind', kinds)`; the deployed row Zod (one-kind enum) parses claimed rows only, so it never sees one |
| **Reaper** (`reap_stale_issue_report_outbox`) | ✅ Touches `status = 'processing'` rows only. An unclaimed acknowledgement row is `pending` and stays that way |
| **This branch's drain** | ✅ `DRAIN_KINDS` is still `['support_email']`. **But not pinned by any test, see CR-1** |
| **Jobs & queues** | ✅ Readers take `kind` as a string (`KIND_COLUMN`); the deployed 1.3 build labels the kind "Other", this branch labels it, and a test pins the label map to `ISSUE_REPORT_OUTBOX_KINDS`. Rows in the K-2 window show as pending and waiting, as accepted. The drain counts are per run and kind-agnostic. Cancel writes `skipped` + `cancelled_by_admin` (allowed by both CHECKs; it also makes the rollback unusable, as stated). Retry is `failed`-only, and an acknowledgement row never reaches `failed` in 1.4a |
| **Purge, export, test-account cleanup** | ✅ Kind-agnostic: the outbox is `never` in the purge descriptors, kept by Reset and Purge, deleted by `user_id` in cleanup step B. No FK, table or bucket is added (F-11 holds) |

#### Code Review Comments

1. **CR-1 — `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts` — pin "1.4a sends nothing".** Priority: **Medium** (required before QA).
   - **Why.** The 1.4a drain does not branch on kind: every claimed row goes through the support-email path. The model now admits `acknowledgement`, so if `DRAIN_KINDS` is widened (or the drain is changed to pass `ISSUE_REPORT_OUTBOX_KINDS`) before 1.4b's dispatch exists, an acknowledgement row is sent **to the support mailbox as a second support email**. It is not sent to the customer. No test catches that. The fake queue's `claimCalls` and `hasDue` record the kinds, but no assertion reads them. Today the "inert" claim in §3 rests on one unpinned constant.
   - **Fix (test only).** Seed one pending `support_email` row and one pending `acknowledgement` row for the same report, and run the drain. Assert that every `claimDue` and `hasDue` call received exactly `['support_email']`, that the acknowledgement row is still `pending` with `attempts 0` and no write, and that exactly one send happened, to the support address. 1.4b then changes this test on purpose, which is the point.
2. **O-1 — `scripts/precheck-issue-report-acknowledgement.sql`.** Priority: Low, no change needed. §5.3 lists "no row outside the 1.3a sets" and "20261141 is free" as pre-check facts. Neither is a row. The first is implied by rows 2–3, because an exact match on a validated CHECK guarantees every row satisfies it. The second is a repository fact (task 3). Record that in §5.3 when it is next edited. A rewrite is not needed.
3. **O-2 — pre-check row 5** does not compare the function owner to the table owner. Checker row 4 and post-condition 4 do. Priority: Low. A mismatch refuses at the post-condition with nothing applied, so the safety does not depend on it.

#### Other checks

- **Model and tests:** the widened constants equal the 20261141 CHECKs (M-2). The 20261139 test is re-pinned to the fixed 1.3a lists, plus a check that the model still starts with those lists (F-12). The repository test's "unknown kind" example is now `customer_notice`, a correct consequence of the kind becoming real. RC-11 being N/A in 1.4a is right: no 1.4a code dispatches on kind, and CR-1 covers the gap until the 1.4b `switch` exists.
- **Standards:** no `console.*` in the touched `lib/` files; no backslash in the Tailwind-scanned model file; comment-only change in `IssueReportRepository.ts` (D-10 keeps the name); no entitlements import; no AI call.
- **Tests run by SA:** 24 suites, 915 tests pass (both migration text tests, `lib/admin/jobs`, the issue-report repositories, `lib/business-os/issue-reports`, the issue-report and cron routes). A wider run also passes: 245 suites, 7,721 tests (`supabase/migrations/__tests__`, `app/admin/components/jobs`, `components/business-os/purge`, `lib/cron`, `scripts/__tests__`, `lib/repositories/__tests__`). The typecheck is Dev's report: full `tsc`, no error in a touched file. Not re-run here.
- **Public-repo hygiene:** ✅ No project refs, key prefixes, addresses or secret locations in the new SQL, the test or this file. The md5 values are hashes of public source text. Environments are named by role.
- **Not reviewed here:** §13.1 (DO's environment section) is a separate SA review under RC-10. The apply is not cleared by this code review.

#### Optimisation Suggestions

- None blocking. O-1 and O-2 above.

#### Code Approved for QA: Yes (conditional on CR-1, a test-only addition that QA verifies)

**CR-1 applied (Dev, 2026-12-04):** `issueReportOutboxDrain.test.ts`, describe "CR-1 (1.4a): an acknowledgement row is never claimed or sent by the 1.3 drain" (2 tests; the fake queue now records `hasDue` kinds). Drain suite 67/67 green. Proven able to fail: with a mutated scratch copy outside the worktree (`DRAIN_KINDS` widened to include `acknowledgement`, swapped in by a scratch Jest `moduleNameMapper`), both tests went red, each receiving `acknowledgement` in the kinds; the copy was deleted, and the real drain is unchanged.

### SA Code Review (1.4b)

**Code Review by SA — 2026-12-04** (worktree `feature/bos-issue-reporting-1-4b`, uncommitted, on `369999c3`)
**Status:** ✅ **Approved with changes** (CR-B1 to CR-B3). One Medium change to a test and two Low text changes. No production logic change is required. QA confirms them; SA does not need another pass.

#### Checked against the plan and the RCs

| Item | Result |
|---|---|
| §6.1 run order, D-7, `configured` | ✅ One `resolveSupportEmail` per run, then two pure checks from that one result. Each not-ready kind gets its own `hasDue([kind])` and its own alert or info line carrying `kind`. Only ready kinds are claimed. `configured` = support readiness. When nothing is ready, the run returns before the claim |
| Q-S1 Option W | ✅ `acknowledgementConfig` returns `..._unreadable` on `read_error` before the shape and sender checks. A-5 shows that neither kind is claimed and attempts stay unspent |
| RC-6 language | ✅ The profile is read first. The preference is read only when `normalizeLanguage(profile)` is null, which is exactly the condition under which `resolveUserLanguage` would look at it, so the reads and the resolver cannot disagree. A failed read that decides the answer is a retryable `read_failed`. `es` → English, logged with `languageResolved: es` |
| RC-7 order and binding | ✅ The report is read first with both ids, then the identity by `row.user_id`, then the `none` / `closed` skips, then the per-row allow-list, and only then the language reads. The mismatch case and the order are pinned (A-9) |
| RC-8 | ✅ Table test over 5 sources × 5 address shapes × 3 sender states × 7 allow-list states. It checks that support ready ⇒ acknowledgement ready, with the same address and From. It is not vacuous: both counters are asserted to be above 0, and the only gap allowed is `..._not_allowlisted`. A-12 forces the acknowledgement-only branch |
| RC-9 | ✅ `recipient_not_allowlisted` is logged at `warn`. The other skips are logged at `info`. Skips are not audited (Q-S5) |
| RC-11 | ✅ `switch (row.kind)` with `const unhandled: never`. A-13 pins the source and checks at runtime that an unknown kind throws and is left `processing` |
| RC-12 header | ✅ The header covers the payload inputs under the key (K-1), why a failed read retries rather than falling back (D-6), and Option W. See O-1 for one paragraph that is now out of place |
| D-5 / transport | ✅ The transport's guard checks `p.to` only (`emailTransport.ts`, `checkOutboundRecipients(p.to)`). So the support address as Reply-To is never refused, and the per-row pre-check uses the same pure function the transport uses. The transport's `blocked` stays a backstop and maps to `failed` (A-8) |
| Send options | ✅ `transactional`, `to` = the account address alone, `replyTo` = the support address, the row's own key (read, never rebuilt), 4 s timeout, `redactRecipientInLogs: true`, no `ownerUserId`. A-1 asserts the exact key set |
| Payload stability under the key | ✅ The render is pure. T-6 moves the clock and `Math.random` and still gets byte-equal output. The language comes from stored columns through a fixed mapping. The address comes from the one read per run. The K-1 inputs are documented. A changed input can only cause a refusal, never a second email |
| Template | ✅ T-3 compares the constant with the document's `text` blocks (CR stripped) and has a negative control. Hebrew isolation is in the HTML, the text part and the subject. Both values are escaped once. The subject is built from the pattern-checked reference only. No backslash, no default address, no `ownerUserId`. The file is on the branding importer list |
| Audit | ✅ Two events in `events.ts` with valid severities (`info` / `warning`), tagged `bos`. The pins moved 242 → 244 and bos 76 → 78. Details are `{ reference, outbox_id, kind, attempts }`, with no code (A-8 asserts no `blocked`, no `idempotency`, no `@`). One bounded flush, never awaited per row |
| Tenant isolation (tenant-isolation-guard) | ✅ The claim is cross-account by design. Everything after it is keyed on the claimed row's `report_id` / `user_id`. The recipient comes only from the identity of `row.user_id`. Both language readers are `user_id`-scoped repository calls. No direct Supabase call in the drain (rule 1) |
| Logging | ✅ Pino only, with no `console.*` in any touched file. The drain never logs an address, the subject or the body. The A-10 sentinels add the second login, the support address and the subject and body words in both languages. Not covered by Jest: the transport's own subject line (see the EB-7 correction below) |
| Skills | `bos-llm-call-standards`: not engaged (no AI call). `business-os-entitlements`: not engaged (no import from that module). `durable-queue-drain` §8.1: ✅ same claim, compare-and-set, reaper, dead letter and key |

#### 1.3 tests changed: real reasons, not weakened

- **CR-1 flip:** intended (1.4a review). Its replacement asserts both kinds in one claim, two sends, and each send's `to` / `replyTo`.
- **D-5 `NOT_READY`, the new fifth column:** correct. Only the allow-list refusal leaves the acknowledgement ready (D-7), so only that row expects an `['acknowledgement']` claim. Every row still asserts no support claim, no send, attempts unspent, `notConfigured 1`, exactly one alert with `kind: 'support_email'`, and no audit. The one loosened line ("flush not called") is conditional, because a run that claims the ready kind ends with the empty flush by contract. `auditEntries()` stays `[]` on every row.
- **D-5 "nothing due":** strengthened. It now pins the kinds of each due check and one info line per waiting kind.
- **EC-1 (a):** two alerts, one per kind, each named. This is the correct Option W consequence.
- **D-5b:** the fallback is a usable Reply-To, so only the acknowledgement kind is claimed. The support row stays pending and unspent.
- **A-11:** the other 1.3 drain tests run unchanged.

**Tests run by SA:** 110 suites, 2,606 tests, all passing (`lib/business-os/issue-reports`, `lib/email`, `lib/audit`, `lib/admin/jobs`, `lib/cron`, `app/admin/components/jobs`, `components/business-os/purge`, `lib/business-os/purge`, the issue-report migration text tests). The typecheck is Dev's report (full `tsc`, no error in a touched file); SA did not re-run it.

#### Code Review Comments

1. **CR-B1 — `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts`, A-9 "RC-7 crossed fixtures".** Priority: **Medium** (required before QA).
   - **The test cannot fail for the regression it exists for.** `ackOfA` is created before `supportOfB`. The fake claims in `created_at` order, which follows `newRow`'s counter, not the order rows are added. So A's acknowledgement is always delivered **before** B's support row. A leak of the support row's identity into a later acknowledgement in the same run is therefore never exercised.
   - **Proven on a scratch copy** (outside the worktree, swapped in by a scratch Jest `moduleNameMapper`). The mutated drain stores the support row's login email in a run-scoped variable, and `deliverAcknowledgement` sends to it when it is set. Result: the real suite stays **100/100 green**, crossed test included.
   - A scratch version of the test, built as below, goes **red** against that mutation and **green** against the real drain. The copies were deleted; no worktree file was touched.
   - **Change (test only):**
     1. Build two accounts with both kinds, created in this order: B support, A acknowledgement, A support, B acknowledgement. Then each acknowledgement follows a support row of the other account in one direction and of its own account in the other.
     2. Assert the processing order (the `idempotencyKey` order of the sends), so the test cannot silently become order-vacuous again.
     3. Assert, for each acknowledgement, that `to` is exactly its own account's address and does not contain the `replyTo` of the other account's support row.
   - Keep the existing first A-9 test: it covers an acknowledgement following an acknowledgement.
2. **CR-B2 — `lib/business-os/businessOwnedTables.ts`, the `issue_report_outbox` reason.** Priority: Low (text only).
   - It still says "the delivery state of the support email of each report … an email still owed to support". That is the same stale sentence QA's E-2 fixed in `descriptors.ts`, and it is live source text that people read when they classify tables.
   - Change it to match the new descriptor wording (the emails of each report: to support, and the acknowledgement to the customer; an email still owed to support or to the customer). No test pins the old string.
3. **CR-B3 — `lib/cron/bosCronJobs.ts` and `lib/admin/jobs/drainCounts.ts`, the `notConfigured` label.** Priority: Low (text, both files kept equal).
   - "reports waiting for the support setting or the sender" leaves out the allow-list. Yet the allow-list case is the one most likely on Staging, and it does set `notConfigured 1` (support address refused, A-5).
   - Suggested: "items waiting for the support setting, the allow-list or the sender (1 = yes)". The old label ("waiting for a support address") covered it loosely.
   - Update whatever test pins the two labels as equal.

#### Optimisation suggestions (not blocking)

- **O-1 — drain header.** The paragraph "The recipient is in that payload too, and since slice 1.3d it comes from the admin-editable `support_email` setting…" now sits after the three acknowledgement paragraphs. There, "the recipient" reads as the customer. Move it back directly under "THE PAYLOAD UNDER ONE KEY MUST NOT CHANGE BETWEEN ATTEMPTS", where it belongs to the support email. Optionally retitle "THE SEND" as "THE SUPPORT EMAIL'S SEND".

#### Rulings on Dev's questions

| # | Question | Ruling |
|---|---|---|
| 1 | EB-6 expects `attempts 0` on the skipped row | **Dev is right.** `claim_due_issue_report_outbox` sets `attempts = outbox.attempts + 1` when it claims a row, and the skip is decided after the claim, so the row reads `attempts 1`. **EB-6 corrected in §13.1 with an SA note.** `attempts 0` would mean the row was never claimed, which fails the step. **SA also corrects its own SE-7 in EB-7.** The email transport logs the first 50 characters of every subject on its `Attempting to send email` line, so the English subject phrase cannot count 0. It now expects exactly 1 hit, on that line only (EB-5's send). Jest could not show this because the transport is mocked. Both edits change expected values only: no step's tier, order or action changes, so the environment approval stands |
| 2 | A-9 crossed fixtures as read (A acknowledgement only, B support only) | **Not sufficient as built**, because of creation order (CR-B1, proven). The reading is right in intent. Within one account the two addresses are equal by design, so the cross-account assertion is the meaningful one. It needs both directions and a pinned processing order |
| 3 | `<bdi>` without `dir` | **Confirmed, keep it.** `<bdi>` defaults to `dir="auto"`, so each value takes the direction of its first strong character. The reference is ASCII by pattern, so it always renders left to right, and an ASCII address does too. This follows the `exportRequestedEmail.ts` precedent and B-5 as approved. `dir="ltr"` would add nothing in a client that honours `<bdi>`, and it would not help a client that strips it. Where `<bdi>` is unsupported, the RTL paragraph's bidi algorithm still keeps a run of Latin characters together. EB-2 (5) and RC-5c are the live check |
| 4 | Stale "support email only" wording elsewhere | **`businessOwnedTables.ts`: change it in 1.4b** (CR-B2, one string). **`scripts/generate-test-account-cleanup-sql.ts`: do not change it.** Its text is emitted into SQL that is pinned to the committed migration 20261140. An edit would break that pin or need a new migration for a comment-level gain, and the function is kind-agnostic (it deletes by `user_id`). **`classification-baseline.json`: do not change it.** The entry is a dated record of the 1.3a classification ("2026-11-29 issue reporting 1.3a: new table…"), not a live description. The classification is unchanged (`never`) |
| 5 | Reworded Drain now `doesNot` line | **Approved.** The new text is accurate. An unreadable setting or a missing sender holds everything back. The allow-list now holds back only the reports to support (D-7). Acknowledgements refused per row are closed as skipped, which the second line says. The Retry and Cancel copy is also accurate for both kinds |

#### Public-repo hygiene

✅ No address, domain, allow-list entry, project ref or ID in the diff or in this section. The test fixtures use `example.test` / `customer.example`. The pre-existing default-address mention in `SUPPORT_EMAIL_CONFIG_REQUIREMENT.md` is not part of this diff.

#### Code Approved for QA: Yes, conditional on CR-B1 (test only; QA re-runs SA's mutation, which must turn the strengthened test red), CR-B2 and CR-B3 (text)

#### Dev response (1.4b, 2026-12-04)

| Item | Status | Where, and how it was checked |
|---|---|---|
| CR-B1 | ✅ | A-9 "RC-7 crossed fixtures" rebuilt: four rows **created** in the order B support, A acknowledgement, A support, B acknowledgement (and added in reverse, so only creation order decides). The send order is pinned by `idempotencyKey`. For each acknowledgement, `to` is exactly its own account's address and does not contain the other account's support `replyTo`; both acknowledgements have `replyTo` = the support address. The first A-9 test is kept. **Red against the mutation, green against the real drain:** on a scratch copy outside the worktree, the drain was mutated to remember the last support row's login email and send the acknowledgement there. It was swapped in by a scratch Jest `moduleNameMapper` for `../issueReportOutboxDrain`. Result: 2 failed, 98 passed. The rebuilt crossed test went red, and so did the first A-9 test, because the mutated module variable carries over from earlier tests. The real drain: 100/100. The scratch copy and config were deleted; no worktree file was mutated |
| CR-B2 | ✅ | `lib/business-os/businessOwnedTables.ts`: the `issue_report_outbox` reason now names both emails and "an email still owed to support or to the customer". The generator script and `classification-baseline.json` are untouched (SA ruling 4) |
| CR-B3 | ✅ | `notConfigured` label → "items waiting for the support setting, the allow-list or the sender (1 = yes)" in `lib/cron/bosCronJobs.ts` and `lib/admin/jobs/drainCounts.ts`. The two are equal, and no test pins the literal |
| O-1 | ✅ | Drain header: the "The recipient is in that payload too…" paragraph moved back under "THE PAYLOAD UNDER ONE KEY…", and "THE SEND" is retitled "THE SUPPORT EMAIL'S SEND" |

**Re-run:**
- 158 suites, 4,414 tests, all green: `lib/business-os/issue-reports`, `lib/business-os/purge`, `lib/business-os/data-export`, `lib/cron`, `lib/admin/jobs`, `app/admin/__tests__/jobsQueues*`, `app/api/cron`, `app/api/admin/jobs-queues`, `components/business-os/purge`, `lib/email`, `lib/audit`.
- 301 tests green in the three other `businessOwnedTables` suites: `businessOwnedTables.test.ts`, `accountDeletionPolicy.test.ts` and `testAccountCleanupSql.test.ts`.
- Typecheck: full `tsc --noEmit` (8 GB heap) ran to completion with no heap failure. 1,834 older errors, unchanged; **none in a touched file**.

---

## QA Testing Report

### QA Testing Report (1.4a)

**QA — 2026-12-04** (worktree `feature/bos-issue-reporting-1-4a`, uncommitted, on `0f585b30`; `origin/main` re-fetched, still `0f585b30`, no `2026114x` file but 20261140)
**Test mode:** full
**Strategy used:** A (Jest: migration text tests, drain, model pins) plus scratch mutation probes (C). No database was touched: §13.1 is context only. A throwaway local Postgres was tried for a rendering check, but the machine has the client tools only (no server files), so it was removed unused.
**Focus:** schema, pipeline (drain), security (lockdown text, paste safety), admin Jobs & queues
**Skipped:** live catalog checks (EA-1 to EA-7 belong to the main session, DO and Barak); browser check (1.4a has no UI flow)
**Input source:** prompt keywords (TL brief)

**Nothing changed under the run:** content hashes and mtimes of all 16 changed or new files were recorded before the run and compared after the run. They were the same. The drain source `issueReportOutboxDrain.ts` is unchanged (not in `git diff`, mtime older than the slice). Mutation probes ran on copies in the session scratch directory, through scratch Jest configs (`moduleNameMapper` or a scratch `cwd`). No worktree file was edited. No `git stash`. `node_modules` was not touched.

#### Test Coverage

| Acceptance criterion / claim | Tested? | Result | Notes |
|---|---|---|---|
| Touched and neighbouring suites green | ✅ | Pass | **380 suites, 11,945 tests, 0 failed** (266 s). Covered: `supabase/migrations/__tests__` (including `migrationNumberUnique.guard`, both issue-report migration tests), `lib/admin/jobs`, `lib/business-os/issue-reports`, `lib/business-os/purge`, `lib/business-os/data-export`, `lib/repositories/__tests__`, `app/api/business-os/issue-reports`, `app/api/cron`, `app/api/admin/jobs-queues`, `app/admin/components/jobs`, `components/business-os/purge`, `lib/cron`, `lib/email`, `lib/audit`, `scripts/__tests__` (including `testAccountCleanupSql`), `adminGate.writes`, `lib/admin/environment`, `rateLimit`, `featureFlags` |
| **1.4a sends nothing** (CR-1) | ✅ | Pass | `DRAIN_KINDS` is still `['support_email']`. Probe: a scratch copy of the drain with `DRAIN_KINDS = ['support_email', 'acknowledgement']`, mapped in for the test's `../issueReportOutboxDrain`, turned **exactly the 2 CR-1 tests red** (65 others passed), each receiving `acknowledgement` in the kinds. Dev's claim reproduced |
| RC-2 hashes recomputed independently | ✅ | Pass | QA's own script, without the test's helpers: 20261139 body `51534580aed2b6c9771ed25613e5f9d4`; 20261141 body `b20239402f17982e4965ed3d44db68bf`; the rollback body is byte-equal to 20261139 (same hash). **CRLF control:** the CRLF form hashes differently before the strip (`d2f884ba…` / `e726db64…`) and equal after it. No CR on disk in any of the four SQL files. `md5(replace(prosrc, chr(13), ''))` is the only form used; no `pg_get_functiondef` |
| Pre-guard, post-conditions and checker rows 1–3 can fail | ✅ | Pass | 17 mutated copies of the four SQL files and `.gitattributes`, each run against the real migration test from a scratch root. **Control: 32/32 green. All 17 mutations killed** (1 to 9 tests red each): checker row 1 set to the 1-kind string, row 2 to the 3-reason string, row 3 to the old md5 (each would let the checker read `ok` before the paste); pre-check row 4 set to the new md5; pre-guard set to the new md5; post-condition kind string reverted; post-condition hash without the CR strip; post-condition count `9`→`8`; the acknowledgement INSERT dropped; the whole migration converted to CRLF. By catalog logic, checker rows 1–3 expect the new strings and hash, and pre-check rows 2–4 (live `ok` on 2026-12-04) read the old ones, so rows 1–3 must read `FAIL` before the apply. EA-3 is still the live proof |
| Rollback refuses with acknowledgement rows | ✅ | Pass | The text has: a body guard (live body must be the 20261141 one), then `LOCK … SHARE ROW EXCLUSIVE`, then a count of `kind = 'acknowledgement' OR skip_reason IN (three new)`, then `IF v_rows > 0 THEN RAISE`, all before the restore. Mutations killed: refuse at `> 1`, the acknowledgement clause dropped from the count, the LOCK removed, the restore check set to the new md5 |
| Paste safety (RC-3) | ✅ | Pass | QA's own tokeniser over all four SQL files: 0 literals with `;`, 0 literals or comments with "into". "into" occurs only on the `INSERT INTO` lines (3 in the migration, 2 in the rollback). One `BEGIN;`/`COMMIT;` in each pasted file; ASCII only; no backslash. The "into" comment and `;`-in-literal mutations were killed |
| LF via `.gitattributes` | ✅ | Pass | `git check-attr eol text`: all four files report `eol: lf`, `text: set`, including `supabase/SQL Scripts/…` through the `[[:space:]]` pattern. Dropping the rollback line was killed by the test. (The four touched `.ts` files print git's usual autocrlf warning; they carry no eol pin and need none) |
| Every model kind has a Jobs & queues label | ✅ | Pass | `acknowledgement: 'Acknowledgement to the customer'`; a test pins the label map's keys to `ISSUE_REPORT_OUTBOX_KINDS`. Probe: a scratch model with a third kind `customer_notice` turned the label pin red, plus 6 tests in the 20261141 text test (M-2 and others) |
| 20261139 test re-pinned (F-12) | ✅ | Pass | Fixed 1.3a lists, plus "the model starts with the 1.3a values"; the 20261139 file is unchanged against HEAD |
| Nothing else mishandles an acknowledgement row | ✅ | Pass | Read in code. **Reaper:** acts on `status = 'processing'` only. **Claim and `hasDue`:** filter on the passed kinds. **Purge:** `never('issue_report_outbox')`. **Export:** no classification entry outside the descriptor. **Test-account cleanup (20261140):** deletes by `user_id`, kind-agnostic. **Cancel:** writes `skipped` + `cancelled_by_admin` (allowed by both CHECKs). **Retry:** `failed`-only, and a 1.4a acknowledgement row never reaches `failed`. **Drain counts:** per run. **Item readers:** take `kind` as a string. One display nuance is in E-1 |
| Typecheck, touched files | ✅ | Pass | Full `tsc --noEmit` with an 8 GB heap ran to completion: exit 2, **1,834 older errors, none in a touched file**. It did not crash: no heap or FATAL line. The semantic pass ran (628 TS2339, 176 TS2322 …); the only TS1xxx are two older TS1501 in unrelated test files |
| Entitlements | — | N/A | No import from `lib/business-os/entitlements/`, so `test:bos-entitlements` was not needed |

#### Issues Found

##### Bugs (must fix before commit)

None.

##### Performance Issues (should fix)

None.

##### Edge Cases (nice to fix)

1. **E-1: a gap row turns the queue status, not only the count.** Low, no code change. If the hold is broken, an unclaimed acknowledgement row stays `pending` and due. Its `created_at` drives `oldestDueAt` in `lib/admin/jobs/buildJobsQueuesView.ts` `queueStatus`. So the problem-report queue moves from "waiting" to **"behind"** and then **"stopped draining"**, even though the drain is healthy (runs still `configured 1`). §3, SA's code review and EA-6/EA-7 describe this only as "due and waiting". Suggest one clause in the EA-6/EA-7 probes, so DO reads a "stopped draining" queue status alongside the acknowledgement row count, not as a drain outage. With the hold kept, there are no such rows.
2. **E-2: stale purge descriptor wording.** Low, text only. `lib/business-os/purge/descriptors.ts` (the `issue_report_outbox` entry) still says "the delivery state of the support email of each report" and "an email still owed to support". The behaviour is right (`never`, kind-agnostic). The wording can follow in 1.4b's docs task. If the descriptor text is pinned or shown, it is not wrong, only incomplete.
3. **Not verifiable here:** that `pg_get_constraintdef` renders the 2-kind and 6-reason CHECKs exactly as the post-conditions and checker rows 1–2 expect. QA's reasoning: the format is the same as the 3-reason string the live pre-check confirmed, and a mismatch would only refuse (nothing applied), not mis-apply. EA-5 is the live probe. SA's O-2 (pre-check row 5 has no owner comparison) is unchanged and still Low.

#### Test Outputs / Logs

```text
Main run:   Test Suites: 380 passed, 380 total | Tests: 11945 passed, 11945 total | 266.15 s
CR-1 probe (DRAIN_KINDS widened, scratch copy): Tests: 2 failed, 65 passed, 67 total  (both CR-1 tests)
SQL probes (20261141 text test, scratch roots): control 32/32 pass; 17/17 mutations red
Model probe (third kind): 7 failed, 84 passed (label pin + 6 in the 20261141 text test)
tsc --noEmit (8 GB): exit 2, 1834 errors, 0 in touched files, no heap failure
```

#### Final Status

- [x] All acceptance criteria for 1.4a pass. **Verdict: Pass with notes** (E-1, E-2 Low; no bug). Ready for Barak's diff review, then the EA steps per §13.1 (the apply is not cleared by QA)
- [ ] Issues found — Dev must address before commit

### QA Testing Report (1.4b)

**QA — 2026-12-05** (worktree `feature/bos-issue-reporting-1-4b`, uncommitted, on `369999c3`; Dev's CR-B1 to CR-B3 and O-1 responses in place)
**Test mode:** full
**Strategy used:** A (Jest: drain, template, config, admin copy, audit, cron, purge, export, repositories, routes, scripts) plus scratch mutation testing (C) and a scratch render of both languages. No database touched (1.4b has no migration).
**Focus:** pipeline (drain), schema (template, config), security (recipient, tenant isolation, logs), admin Jobs & queues
**Skipped:** browser check (no new UI flow; the dialog copy was read in code); live sends (EB steps belong to §13.1)
**Input source:** prompt keywords (TL brief)

**Nothing changed under the run:** md5 hashes of all 20 changed or new files were recorded before the run and matched after it. Mutants and renders ran on copies in the session scratch directory through scratch Jest configs (`moduleNameMapper` to the copy); the copies were deleted afterwards. No `git stash`; `node_modules` not touched.

#### Test Coverage

| Acceptance criterion / claim | Tested? | Result | Notes |
|---|---|---|---|
| Touched and neighbouring suites green | ✅ | Pass | **468 suites, 16,765 tests, 0 failed** (390 s): `lib/business-os/issue-reports`, `lib/email`, `lib/audit`, `lib/cron`, `lib/admin/jobs`, `app/admin/__tests__`, `app/admin/components/jobs`, `app/api/admin/jobs-queues`, `lib/business-os/purge`, `lib/business-os/data-export`, `businessOwnedTables.test.ts`, `accountDeletionPolicy.test.ts`, `lib/repositories/__tests__`, `app/api/business-os/issue-reports`, `app/api/cron`, `components/business-os/purge`, `scripts/__tests__` (incl. `testAccountCleanupSql`), `supabase/migrations/__tests__`, `lib/business-os/billing` |
| `DRAIN_KINDS` includes `acknowledgement` | ✅ | Pass | `['support_email', 'acknowledgement']`; dropping it (W8) kills 1.4b tests |
| Recipient = the claimed row's own login email (D-4, RC-7, CR-B1) | ✅ | Pass | Mutants killed: identity read keyed on `report_id` (R1); first identity of the run reused for a later acknowledgement (R2, the CR-B1 class, killed by both A-9 tests); `to` / `replyTo` swapped (R3); identity read before the report read (R4); report read not bound to the user (R5); `replyTo` dropped (R6); `ownerUserId` added (R7); `redactRecipientInLogs: false` (R8) |
| Language (D-6, RC-6, Q-B2) | ✅ | Pass | Killed: `es` → Hebrew (L1); always English (L2); resolver ignored (L3); preference outranks profile (L4); preference always read (L5); profile read error falls back silently (L6); preference read error falls back silently (L7); profile read error closed as skipped (L8); language read keyed on `report_id` (L9); `languageResolved` dropped from logs (L10) |
| Option W and per-kind readiness (§6.1, §8, D-7, RC-8) | ✅ | Pass | Killed: `read_error` claimed (W1); allow-list applied to the support address (W2); sender check removed (W3); shape check removed (W4); `hasDue` over all kinds (W5); `configured` from the acknowledgement (W6); not-ready kind claimed (W7); alert line without `kind` (W9) |
| Skips (D-2, D-3, D-5, RC-9, Q-S5) | ✅ | Partial | Killed: per-row allow-list removed (S1); wrong reason (S2); logged at `info` (S3); allow-list after the language reads (S4); `no_account_email` / `account_closed` swapped or mis-named (S5, S6); closed account sent to (S7); audit on a `no_account_email`, allow-list or `account_closed` skip (S8, S9, S10). **Survived: S11, S12** (QA-1 below) |
| Send once under the key; payload stable | ✅ | Partial | Killed: key varies per attempt (K2); key dropped (K3); clock in visible HTML (K4b) and in the subject (K4c); random in the text part (K5); wrong audit events for the kind (K7, K8). Equivalent, not findings: K1 (key rebuilt as `'issue-report:' + id`, the same format production writes, so no test can tell); K4 (a clock inside an HTML comment, which `wrapInBrandedTemplate` strips). **Survived: K6** (QA-2) |
| Logs carry no address, subject or body (§10) | ✅ | Pass | Killed: customer address (G1), support address (G2), subject (G3), address on the allow-list skip (G4), body text (G5) |
| Exhaustive dispatch (RC-11) | ✅ | Pass | Killed: `default` returns silently (D1); acknowledgement routed to the support branch (D2). D3 (the not-ready guard returns instead of throwing) survives but is unreachable: only ready kinds are claimed (QA-4). Compile-time half: the typecheck |
| Support email path unchanged; 1.3 tests still meaningful | ✅ | Pass | Killed: support email sent to the customer (P1); support audit as `ACKNOWLEDGED` (P2). P3 (a support log message reworded) survives: no test pins those messages, nor did any 1.3 test. Read in code: the support messages rebuilt from `KIND_WORDS` equal the 1.3 strings byte for byte (QA-5) |
| Template text equals the approved doc (T-3) | ✅ | Pass | Killed: English greeting (T1), Hebrew sign-off (T2), subject en dash → hyphen (T3). Read the doc side by side as well: subject, body and sign-off match in both languages; no preheader (as §7) |
| Rendering: RTL, isolation, escaping, text part, subject | ✅ | Pass | Scratch render, both languages: `<html lang="he" dir="rtl">` / `lang="en" dir="ltr"`; Hebrew reference and support address in `<bdi>` in HTML and between U+2068 / U+2069 in the text part (3 isolate pairs: subject, reference line, address); English has none; an address `a<b>&"c'@…` is escaped once (`&lt;b&gt;&amp;&quot;c&#39;`); plain-text part present with the sign-off; subject = fixed words + reference only; a lower-case or suffixed reference throws. Killed: no `<bdi>` (T4), no isolates (T5), values unescaped (T6) or double-escaped (T7), address in the subject (T9), reference not pattern-checked (T10), text part = HTML (T11), wrapper branding fixed to `en` (T13), isolates in English too (T14), raw address in the Hebrew text (T15), sign-off dropped from the text part (T16). T8 (fixed words not escaped) is equivalent today: the approved copy has no `<`, `&` or quote. **T12 / T12b survived** (QA-3) |
| Admin copy (§12) | ✅ | Pass | Read: Drain now `does` / `doesNot`, Retry recipient and next step, Cancel next step name both kinds and are accurate (allow-list holds back only the support kind; refused confirmations are skipped). Cron and `drainCounts.ts` labels equal (also pinned by `drainCounts.test.ts` "use the cron page labels for the same keys"); CR-B3 wording in both |
| Audit (§11) | ✅ | Pass | Two events, `info` / `warning`, tagged `bos`; pins 244 / 78 green |
| Typecheck, touched files | ✅ | Pass | Full `tsc --noEmit`, 8 GB heap, ran to completion: no heap or FATAL line, **1,834 older errors (the 1.4a baseline), none in a touched file** (filtered by path over all 16 changed and new `.ts` / `.tsx` files) |
| No `console.*`; no backslash; public-repo hygiene | ✅ | Pass | No `console.` in a changed source file (the one hit is a banned-word list in a test). **No backslash at all** in added lines of `lib/`, `app/`, `components/`, `docs/` or in the new files. Addresses in added text are all `example.test`, `.invalid`, `team.example`, `c.example`: no real address, domain, project ref or UUID |
| Line endings | ✅ | Pass | `drainCounts.ts` and `bosCronJobs.ts` are now pure LF on disk (0 CR, not mixed); git normalises them (`core.autocrlf=true`), and `git diff --numstat` shows only the intended lines (3/2 and 9/3) |
| Entitlements | — | N/A | No import from `lib/business-os/entitlements/` |

**Mutation total:** 79 mutants. **69 killed**, 3 equivalent (K1, K4, T8), 1 unreachable (D3), **6 real survivors** (S11, S12, K6, T12, T12b, P3), all in tests. No production logic defect found.

#### Issues Found

##### Bugs (must fix before commit)

None in the code.

##### Test gaps (Dev should fix before commit; test only)

1. **QA-1: the acknowledgement's report-read and identity-read errors are untested.** Medium. In `deliverAcknowledgement` both errors are correctly a retryable `read_failed`. But mutants that close them as `skipped` (S11: report read error → `report_missing`; S12: identity read error → `account_missing`) leave all 100 drain tests green. The existing read-error tests (around lines 486 and 708 of `issueReportOutboxDrain.test.ts`) only use support rows. A regression would quietly drop a customer's acknowledgement on a passing database blip. **Fix:** add two acknowledgement-row cases that assert `retried 1`, `pending`, `read_failed`, no send, no audit, and, for the report error, no identity read.

##### Edge Cases (nice to fix)

2. **QA-2: nothing compares an acknowledgement's payload across attempts.** Low. A drain mutant that changes the text part only on a retry (K6) survives. A-7 checks the retry reuses the key, not that the payload is the same. T-6 covers the template, so the remaining risk is drain-side wiring. **Fix:** in the reaped-row retry test, assert that the second `sendEmail` call equals the first.
3. **QA-3: the Hebrew body's own `dir` and alignment are not pinned.** Low. The inner `<div dir="rtl" style="text-align: right;">` can become `ltr` (T12) or `left` (T12b) with T-2 still green, because T-2 finds `dir="rtl"` on the wrapper's `<html>`. Clients that honour the inner `dir` would then lay the Hebrew paragraphs out left to right. **Fix:** assert the content `div`'s `dir` and `text-align` for each language.
4. **QA-4: the dispatch's not-ready guard is unreachable in tests (D3).** Low, informational. Only ready kinds are claimed, so `throw` → `return` cannot be observed. No change needed.
5. **QA-5: the support email's log messages are not pinned (P3).** Low, older than this slice: no 1.3 test pins them either. QA read them in code, and they equal the 1.3 strings byte for byte. Worth one pin if DevOps log searches (§13.1) key on them.

#### Test Outputs / Logs

```text
Main run:  Test Suites: 468 passed, 468 total | Tests: 16765 passed, 16765 total | 389.53 s
Mutation control (unmodified copies, drain + template + config tests): 148 passed, 148 total
Mutants: 79 run; 69 killed; equivalent K1, K4, T8; unreachable D3; survived S11, S12, K6, T12, T12b, P3
tsc --noEmit (8 GB): 1834 errors, 0 in touched files, no heap failure
Worktree: md5 of all 20 changed/new files identical before and after
```

#### Final Status

- [x] All 1.4b acceptance criteria pass. **Verdict: Pass with notes.** No code bug. QA-1 (Medium, test only) should be added before commit; QA-2 to QA-5 are Low. CR-B1 was confirmed independently: the R2 leak mutant is killed by both A-9 tests. Ready for Barak's diff review once QA-1 is in (no QA re-run needed beyond the drain suite)
- [ ] Issues found — Dev must address before commit

#### Dev response (QA 1.4b, 2026-12-05)

Tests only. No production file changed: the drain's diff is the same as at SA approval.

| Item | Status | Fixed by Dev |
|---|---|---|
| QA-1 | ✅ | `issueReportOutboxDrain.test.ts`, describe "QA-1: read errors on an acknowledgement row are retryable".<br>(a) Report read error: `retried 1`, the row stays `pending` with `read_failed` and no skip reason, no identity read, no language read, no send, no audit.<br>(b) Identity read error: the same, with the identity read made with the row's own `user_id`, and no language read.<br>**Red/green:** two scratch copies of the drain, outside the worktree, swapped in by scratch Jest `moduleNameMapper` configs. S11 changes `deliverAcknowledgement`'s report-read error to `closeSkipped(..., 'report_missing', ...)`; S12 changes its identity-read error to `account_missing`. Each turned exactly its own new test red (1 failed, 102 passed). The real drain is green (103/103). The scratch files were deleted |
| QA-2 | ✅ | A-7 "a reaped acknowledgement row is retried only with its own key": the second `sendEmail` call's `to`, `from`, `replyTo`, `subject`, `html`, `text` and `idempotencyKey` equal the first call's |
| QA-3 | ✅ | Template T-2: the content `div` is `<div dir="rtl" style="text-align: right;">`, and the left-to-right `div` is absent. T-1: English has `<div dir="ltr" style="text-align: left;">`, and the right-to-left `div` is absent |
| QA-4 | — | Informational; no change (the not-ready guard is unreachable by design) |
| QA-5 | ✅ | `issueReportOutboxDrain.test.ts`, "QA-5: the support email log messages are pinned". The exact 1.3 strings for sent, refused, will be retried, dead-lettered, skipped, not configured (due) and not configured (nothing waits), plus the acknowledgement's "nothing waits" line |

**Re-run:** the drain suite (103 tests) and the template suite (28 tests) pass, 131/131.

---

## Commit Info

*(RM populates.)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-04 | Created | Dev workplan for slice 1.4: acknowledgement row written in the store-first transaction (migration 20261141 replaces `issue_report_submit` in place and widens the kind and skip-reason CHECKs); per-kind readiness and an acknowledgement branch in the existing drain; template per Barak's approval of 2026-12-04; proposed split 1.4a / 1.4b; open questions Q-B1, Q-B2, Q-S1 to Q-S6 |
| 2026-12-04 | SA workplan review (1.4) | Approved with changes RC-1 to RC-12. Q-S1 Option W; Q-S2 yes; Q-S3 new events; Q-S4 corrected: the development and Staging-role databases are one, so one apply before the merge of the migration PR, with a hold on Staging test reports until 1.4b is live (RC-1); Q-S5 no; Q-S6 keep. Main RCs: hash `prosrc` with carriage returns handled (RC-2), paste safety (RC-3), rollback lock order (RC-4), exactly-once Staging sign-off by counts with a hold-still window (RC-5), read only the deciding language column (RC-6). Recommendations for Barak: Q-B1 split (no safety objection to one PR); Q-B2 yes |
| 2026-12-04 | Barak's decisions | Q-B1: split into 1.4a (storage) and 1.4b (send). Q-B2: Spanish-language accounts get the English acknowledgement until a Spanish text is approved. |
| 2026-12-04 | SA RCs folded in | Dev folded RC-1 to RC-12 in with targeted edits (table under SA Review Notes). The main correction is RC-1: one shared database, one apply before 1.4a merges, and a hold on Staging test reports. §13.1 is left for DO (RC-10). Branch renamed to `feature/bos-issue-reporting-1-4a` |
| 2026-12-04 | 1.4a code complete | Tasks 1 and 3 to 8 done, task 2 in part (the catalog facts are pre-check rows for DO), task 9 tests and typecheck done. Migration 20261141, pre-check, checker, rollback, model constants, both migration text tests, kind label, repository comments. Nothing applied to any database and nothing committed. Awaiting SA code review |
| 2026-12-04 | SA code review (1.4a) | Code Approved for QA, conditional on CR-1 (Medium, test only): pin in the drain test that only `support_email` is claimed or checked for due rows, and that an acknowledgement row stays untouched, because the 1.4a drain would otherwise send a claimed acknowledgement row to the support mailbox. RC-1 to RC-4 and SR-4 verified; body hashes recomputed by SA; checker rows 1–3 shown able to fail; deployed 1.3 drain, reaper, Jobs & queues, purge and cleanup ignore or tolerate acknowledgement rows. O-1, O-2 Low. §13.1 not reviewed here |
| 2026-12-04 | SA review: Environment Changes (1.4) | §13.1 approved with changes SE-1 to SE-7: paste from the frozen PR head with no later SQL edit (SE-1); a lock-timeout error is retried once (SE-2); a failed rollback stops (SE-3); gap rows: SA recommends Cancel, Barak decides (SE-4); sign-off counts are deltas from EB-1's baseline (SE-5); the report hold for others runs until EB-8, not EB-1 (SE-6); EB-7's address check becomes Barak's own log search (SE-7). Cleared to run: 1.4a EA steps yes, 1.4b EB steps yes, each after its own code gates and Barak's answers |
| 2026-12-04 | Environment changes (DO) | §13.1 written; awaits SA review (RC-10). EA-0 before-state by role: the scheduled drain reaches only the development / Staging-role database; the production-role database has no tables in `public`, so nothing drains it; the Preview and Development database targets were not read (env listing cut short). 1.4a: EA-1 pre-check done (10 rows ok), advisors before, checker shown to `FAIL` on rows 1 to 3, Barak's paste from the Raw view, checker and advisors after with the same-sitting rollback condition, the report hold on every surface, a post-deploy re-read of `configured` (the allow-list variable was saved after the serving build), and a hold check before 1.4b merges. 1.4b: EB-1 gate to EB-8, Hebrew then English on counts, Reply-To, duplicate drain, the S-5 probe only with an existing account, logs with a positive control. Four questions for Barak |
| 2026-12-04 | CR-1 applied (Dev) | Two drain tests pin that the 1.4a drain claims and due-checks `support_email` only and leaves an acknowledgement row pending, at 0 attempts, with no write; one send, to the support address. Shown red against a scratch mutation (`DRAIN_KINDS` widened), copy discarded. Test-only; no production code changed |
| 2026-12-04 | SA environment changes applied (DO) | SE-1 to SE-7 folded into §13.1 with targeted edits. SE-1: paste from the Raw view of the PR head commit (checks green, CR-1 in), SQL files frozen after EA-4 (new migration number instead), EA-1 re-run if a SQL file changed. SE-2: a lock timeout applied nothing, paste once more, hold stays. SE-3: a failed rollback paste stops, keeps the hold, escalates. SE-4: EA-7 gap rows, Cancel recommended; an accepted row enters EB-1's baseline. SE-5: EB counts are deltas from EB-1's recorded baseline, summed across acting runs. SE-6: the hold runs from EA-4 to EB-8 on every surface, the 1.4b Preview included. SE-7: Barak's own log searches per address, an English subject-word marker at 0, the positive control kept. Status: SA approved with changes |
| 2026-12-04 | QA Testing Report (1.4a) | Pass with notes. 380 suites / 11,945 tests green. CR-1 shown red against a widened `DRAIN_KINDS` (scratch copy). Hashes recomputed independently, with a CRLF control. 17/17 scratch SQL mutations killed: checker rows 1–3, pre-check, pre-guard, post-conditions, rollback refusal/lock/count, paste rules, LF pin. A third model kind fails the Jobs & queues label pin. Filtered `tsc`: 0 errors in touched files. No bug. E-1 (a gap row turns the queue status to "behind" / "stopped draining", not only "waiting") and E-2 (stale purge descriptor wording) Low. No worktree file changed by the run |
| 2026-12-04 | 1.4b code complete (Dev) | Tasks 11 to 17 done, task 18's tests and typecheck done. Template with the approved text and a drift test against the template document; `acknowledgementConfig` (Option W, no allow-list on the Reply-To) with the RC-8 implication table; drain with per-kind readiness, an exhaustive dispatch (RC-11), the acknowledgement branch (RC-6 language reads, RC-7 order, RC-9 warn); two new audit events; Jobs & queues labels and dialog copy; U-10; QA 1.4a E-2 wording. 466 suites / 16,738 tests green; full `tsc` no error in a touched file. One item for SA / DO: EB-6 expects `attempts 0` on a skipped row, but the claim makes it 1. Nothing committed, no SQL touched |
| 2026-12-04 | SA code review (1.4b) | Approved with changes. CR-B1 (Medium, test only): the A-9 crossed-fixtures test is order-vacuous, because the acknowledgement row is created, and so claimed, before the other account's support row. SA proved it on a scratch mutation (the support row's identity leaked into a later acknowledgement; suite still 100/100 green). Rebuild it with both kinds for both accounts, interleaved, with the processing order pinned. CR-B2 (Low): `businessOwnedTables.ts` wording, as E-2. CR-B3 (Low): the `notConfigured` label leaves out the allow-list. O-1: move one header paragraph back. Rulings: EB-6 `attempts 1` (corrected in §13.1); SA's own SE-7 corrected in EB-7, because the transport logs the subject, so the English subject phrase now expects exactly 1 hit on its attempt line; `<bdi>` without `dir` kept; the generator and the classification baseline are left unchanged; the Drain now wording is approved. 110 suites / 2,606 tests run by SA, all passing |
| 2026-12-05 | QA Testing Report (1.4b) | Pass with notes. 468 suites / 16,765 tests green. 79 scratch mutants: 69 killed, 3 equivalent, 1 unreachable, 6 test-only survivors. The CR-B1 leak class is killed by both A-9 tests. QA-1 (Medium, test only): the acknowledgement's report-read and identity-read errors are untested (S11, S12 survive). QA-2 to QA-5 Low: payload equality across attempts, the Hebrew content `div`'s `dir` / alignment, the unreachable not-ready guard, unpinned support log messages (older than this slice). Both languages rendered (RTL, `bdi`, isolates, escaping, text part, subject). Full `tsc`: 0 errors in touched files. No backslash, no `console.*`, no real address. LF rewrite confined to the intended lines. Worktree unchanged by the run |
