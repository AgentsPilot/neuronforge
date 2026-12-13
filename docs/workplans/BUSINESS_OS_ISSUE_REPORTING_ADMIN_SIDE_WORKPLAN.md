# Workplan: Business OS Issue Reporting — Admin side: slices 2.4a, 3.1, 3.2

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md): slices **2.4a, 3.1, 3.2** (§8), §5.2, §7, CR-5, CR-8, CR-19, CR-20, §15.4 to §15.6, the SA re-review of 2026-12-11 (RC-R1 to RC-R11, especially RC-R7, RC-R8, RC-R9), and §16 (AI triage removed: **no AI is built here**)
**Mockups:** Offir's approved `Admin.dc.html` and `MyReports.dc.html` (scratchpad copy). The coloured annotation tags are not built. Offir's later decisions win over the mockup ("Start review", "Reopen", the delete-screenshot confirm)
**User side (built, uncommitted):** [BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md). Reused, not duplicated: `IssueReportRepository`, `IssueReportScreenshotStorageRepository`, `deleteIssueReportScreenshot` (F.8), the private bucket `issue-report-screenshots`, the allow-list parser in `issueReportAccess.ts`, `readIssueReportingAccess`, migrations 20261159 and 20261160 (applied to the live database) and 20261161 (pending the deploy)
**Branch:** Offir's go-ahead: the main workspace on the **current branch** (`fix/chat-coverage-batch`), no new branch, no stash, no commit. Offir commits when the support feature is finished. Shared files are marked in §6 for partial staging
**Date:** 2026-12-11
**Status:** Code Complete (2026-12-13): Phases A to E built; migrations 20261162 and 20261163 applied 2026-12-13; new and touched Jest suites run by path and green (Jest cache cleared); no tsc, no build, nothing committed. Open: B.7 (access doc rows), F.2 (BA), SA code review, QA. Earlier status: In Progress (2026-12-13). SA approved with conditions RC-1 to RC-11 (folded in below, each marked "SA RC-n"); Offir answered every open question (§1a). Migration text A (20261162) and B (20261163) written with pre-checks, checkers, rollbacks and text tests: **not applied**, awaiting DO's `## Environment changes` and SA's review of it. No code names `category`, `status_changed_at` or `issue_report_admin` until Offir confirms both are applied (SA RC-2). Tests written, not run

## Overview

Offir asked for the admin side as one whole side, in phases. It gives the person on duty one page, **Admin › Monitor › Issue reports** (`/admin/issue-reports`), listing every report across accounts and opening each one in a drawer with everything the user side captured: the words, the chip, where and on what, recent errors and failed requests, the emails sent, and the screenshot through a 5-minute signed link. From the same drawer the person sets the category and status by hand ("Start review", Bug / Question / Idea, "Mark resolved", "Close" with a reason, "Reopen"), every change refused if the page is stale and recorded in the audit trail, and deletes the screenshot at any time or when resolving or closing. The customer then sees the status, with the category words, in **"My reports"** in Settings. The support email gains one line: a link to the report on this page. No AI, no automatic action, no email to the customer on a status change.

---

## Table of Contents

1. [Scope and Binding Decisions](#1-scope-and-binding-decisions)
2. [Analysis Summary (facts checked)](#2-analysis-summary-facts-checked)
3. [Design Choices](#3-design-choices)
4. [Phases and Task List](#4-phases-and-task-list)
5. [On-screen Copy](#5-on-screen-copy)
   - [5a. Mockup Parity](#5a-mockup-parity) · [5b. Deviations from the mockup](#5b-deviations-from-the-mockup-for-offir-to-accept-or-reject)
6. [Files to Create / Modify](#6-files-to-create--modify)
7. [Migrations](#7-migrations)
8. [Test Plan](#8-test-plan)
9. [QA Manual Check](#9-qa-manual-check)
10. [New Patterns (CLAUDE.md rule 7)](#10-new-patterns-claudemd-rule-7)
11. [Release Prerequisites](#11-release-prerequisites)
12. [Risks](#12-risks)
13. [Open Questions](#13-open-questions)
14. [Follow-ups from the user side](#14-follow-ups-from-the-user-side)
15. [Environment changes (DO)](#environment-changes-do)
16. [SA Review Notes](#sa-review-notes)
17. [QA Testing Report](#qa-testing-report)
18. [Commit Info](#commit-info)
19. [Change History](#change-history)

---

## 1. Scope and Binding Decisions

**In scope:** 2.4a (admin list, detail drawer, screenshot view, delete any time, "holds a picture" mark and filter, the support email link), 3.1 (manual status and category, audited, stale-page refusal, "Start review", "Reopen", the close reason, the delete prompt on Resolve and Close, the waiting count), 3.2 ("My reports" for the owner, with the category words, behind its own flag).
**Out of scope:** any AI (§16); GitHub or ClickUp; any customer email on a status change; restoring a deleted screenshot; a background screenshot purge (D-3); the "Circle the problem" larger dialog (§14, user side); "Reply by email" unless Offir approves G-17 (Q-O2).

| # | Decision | Source |
|---|---|---|
| B-1 | The page is **`/admin/issue-reports`**, listed in the **Monitor** section of `AdminSidebar.tsx`, after Scheduled jobs & queues | Offir, 2026-12-11 (coordinator message) |
| B-2 | Every admin route starts with `requireAdmin` as its first statement; the page sits under `app/admin/layout.tsx`, whose `requireAdminPage` gates it. **(SA RC-1)** That layout gate can be skipped with a crafted router-state header, so `app/admin/issue-reports/page.tsx` is `'use client'`, takes no server props and makes no server fetch (it reads `?report=` in the browser); a source guard in its page test pins this. If it ever becomes a server component it must call `requireAdminPage()` first. No other admin check anywhere | ADMIN_IDENTIFICATION_AND_ACCESS.md; `new-api-route` skill |
| B-3 | Cross-account reads and writes go through `…AllAccounts` repository methods taking `AdminReadContext` first and required, service role, explicit columns, logging `adminUserId` and counts only | `AdminJobsQueuesRepository` / `AdminQueueActionsRepository` template |
| B-4 | The report id, its owner id and the stored path always come from a server read by reference; no request field names an account, a user id or a path. `user_id` is never written | CR-5, `tenant-isolation-guard` Steps 2, 3, 6 |
| B-5 | Status moves per §5.2 only: `submitted→in_review` (Start review); `submitted\|in_review\|classified → classified` (set category); `classified→resolved`; any open status → `closed` with a reason; `resolved\|closed → in_review` (Reopen, reason cleared in the same update, category kept). `in_review→resolved` refused. **(SA RC-11)** `set_category` is allowed from `submitted`, `in_review` and `classified` (to a different category only, SA RC-3) and refused from `resolved` and `closed`. `actioned` is never written and not in any Zod enum | §5.2, OQ-B19, RC-R7 b, c, e |
| B-6 | Each move is **one conditional update** on the expected current state; zero rows matched means 409 (or 404 if the report is gone). A stale page never overwrites | RC-R7 a |
| B-7 | Status change and screenshot deletion are **two requests, status first**. A failed storage delete never blocks or rolls back the status | RC-R7 d, D-3 |
| B-8 | **No admin-identity column** on `issue_reports`: the owner can read every column. "by {name}" is read from the audit trail; no audit row → "by the team" | CR-5, RC-R8 a, e |
| B-9 | The screenshot is shown only through a signed URL minted on the server after `requireAdmin`, living **300 s**; never logged, never in the email | §4.5, SG-12, SG-14 |
| B-10 | One pure, exhaustive mapping from status (and category) to the customer label, in `issueReportModel.ts`, unit-tested over every status; `actioned` → "In review" | RC-R9, OQ-B13 |
| B-11 | "My reports" behind `isIssueReportMyReportsEnabled`, evaluated on the server, effective only with M1 on, its allow-list through the one parser in `issueReportAccess.ts`; it reads only its listed columns | RC-R8 d |
| B-12 | The support email keeps its subject and every word it has now; it gains only one link line to the admin report. No captured context, no screenshot, no signed URL | Coordinator brief; OQ-B20, CR-20, SG-12 |
| B-13 | Admin pages follow the Admin Layout Standard (dark surface, `AdminPageHeader`, filter bar, table, `AdminDrawer`, `ADMIN_DIALOG_CLASS` confirms, UTC times, §5.10 states) | ADMIN_LAYOUT_STANDARD_REQUIREMENT.md §5, §6 |
| B-14 | No em dash in any user-facing string. Owner text is shown as escaped plain text (React text nodes only, never `dangerouslySetInnerHTML`) | §9, CR-12 display half |

---

### 1a. Offir's decisions (2026-12-11, recorded 2026-12-13)

| # | Decision |
|---|---|
| O-1 | Migrations A and B are applied early, per SA RC-2 (§11 P-1) |
| O-2 | X-1: a table plus a drawer, not the mockup's two panes |
| O-3 | X-8: "My reports" as a row in a new Help group on the settings page |
| O-4 | G-17 / Q-O2: build "Reply by email", a `mailto:` with the reference as the subject (D-24) |
| O-5 | X-4, X-5, X-6, X-10 and X-11 accepted |
| O-6 | The page sits in the Monitor section at `/admin/issue-reports` (B-1) |

---

## 2. Analysis Summary (facts checked)

Checked on the working tree, 2026-12-11.

| # | Fact | Where |
|---|---|---|
| F-1 | `issue_reports` has `status` CHECK over six values incl. `actioned`, `closed_reason` CHECK, and `(status = 'closed') = (closed_reason IS NOT NULL)`. No `updated_at` trigger: the repository sets it. `authenticated` has a table-level `SELECT` on own rows | `supabase/migrations/20261137_issue_reports.sql:51-100` |
| F-2 | 20261160 added `screenshot_hidden`, `screenshot_drawn`, `screenshot_uploaded_at`, `screenshot_deleted_at` and the bucket (no policy). Applied live | `20261160_issue_report_screenshots.sql` |
| F-3 | `deleteIssueReportScreenshot({ reportId, ownerUserId, actorUserId })` exists, server-only, never throws, outcomes `deleted / not_attached / not_found / invalid_input / read_failed / storage_failed / update_failed`. It audits `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` with **`userId` = the admin**, entity `issue_report`, details `{ reference }`. No caller yet | `lib/business-os/issue-reports/issueReportScreenshotService.ts` |
| F-4 | `IssueReportScreenshotStorageRepository` has `upload` and `remove`; no `createSignedUrl` (left to 2.4a on purpose) | `lib/repositories/IssueReportScreenshotStorageRepository.ts` |
| F-5 | `IssueReportRepository` is user-scoped (`…ForUser`) plus one `clearExpiredContextAllAccounts`. `ISSUE_REPORT_COLUMNS` does not name the 20261160 columns or any new 3.1 column | `lib/repositories/IssueReportRepository.ts:72` |
| F-6 | **Entity type `issue_report` is owner-visible.** The registry says operator data (reviewer decisions) must use its own `'operator'` entity type plus an owner-policy migration. Owner-hidden types are listed in the owner RLS policy's `NOT IN`; the latest such migration is 20261035 (`bos_queue_item`) | `lib/audit/ownerVisibility.ts:120-128`, `20261035_audit_trail_owner_policy_hides_queue_items.sql` |
| F-7 | Audit audiences are `'bos' \| 'shared' \| 'agentspilot'`; "operator audience" in RC-R7 f therefore means **`'bos'` audience + an owner-hidden entity type + no `OWNER_EVENT_LABELS` entry** | `lib/audit/eventAudience.ts:39` |
| F-8 | Compare-and-set precedent: `AdminQueueActionsRepository.cancelQueueItemAllAccounts` (`update(…, { count: 'exact' })` on `id` + `user_id` + `status` + `attempts`; exactly one row wins, else 409); Zod body carries `expected` | `lib/repositories/AdminQueueActionsRepository.ts:205-245`; access doc row 95 |
| F-9 | Admin table + drawer precedent with an `[id]` route: Messages (`app/admin/messages`, `app/api/admin/messages/[id]`) | — |
| F-10 | The standard forbids a new page to open a row (OR-6) and keeps the open row out of the URL, with one recorded exception that reads an inbound key once and removes it (U-10, Money M-1) | Layout standard §5.6, §5.8 |
| F-11 | `AdminSidebar` Monitor section: Health, Scheduled jobs & queues, Audit trail, Archiving; pinned by `AdminSidebar.nav.test.ts` | `app/admin/components/AdminSidebar.tsx:92-121` |
| F-12 | The support email has a "NO LINK" note; its render is deterministic and the payload under one idempotency key must not change between attempts (`NEXT_PUBLIC_APP_URL` already feeds the logo). `platformUrl(path)` builds app links | `lib/email/templates/issue-report-support.ts:46`, `issueReportOutboxDrain.ts:64-81`, `lib/utils/origins.ts:359` |
| F-13 | Outbox: `kind` (`support_email`, `acknowledgement`), `status` (`pending, processing, sent, skipped, failed`), `attempts`, `skip_reason`, `sent_at`, `error_message` (free text, never shown). The acknowledgement language is decided at send time and not stored | `20261139_issue_report_outbox.sql:64-105` |
| F-14 | The test-account cleanup deletes `issue_reports` rows whole, so new columns need **no** cleanup regeneration | `20261161_…sql:262` |
| F-15 | Export `ISSUE_REPORTS_EXPORT` lists its columns explicitly; `closed_reason` and `problem_id` are excluded as operator data. A new column must be classified in the same PR (`exportClassification.test.ts`) | `lib/business-os/purge/descriptors.ts:1041-1054` |
| F-16 | **Settings has no "Help" tab.** `/business-os/settings` is one client page of rows, some opening a `SettingsDrawer`; `HelpPrioritiesSection` sits inside `BusinessProfileSection`. The mockup's tab bar does not exist | `app/business-os/settings/page.tsx:1067`, `BusinessProfileSection.tsx:1756` |
| F-17 | The layout already evaluates `readIssueReportingAccess()` on the server and passes it to the header only; the settings page cannot see it today | `app/business-os/layout.tsx:125-246` |
| F-18 | Latest migration in the tree: 20261161. New numbers are reserved at implementation and re-checked against every remote branch | `supabase/migrations/` |
| F-19 | `console.*` in files this plan modifies: to be counted at task 0.3 (none expected; the user side counted 0 in every shared file) | — |

Columns named here that do not exist yet: `issue_reports.category`, `issue_reports.status_changed_at` (migration A). Task 0.2 re-verifies the 20261160 columns live with `business-os-schema-check`.

---

## 3. Design Choices

| # | Choice | Why |
|---|---|---|
| D-1 | **One page, table + drawer**: `/admin/issue-reports` renders the standard header, a KPI-less filter bar, a table of reports and an `AdminDrawer` for the open report. The mockup's two-pane list/detail becomes table + drawer | Layout standard OR-1, OR-6 (no new page per record). Offir to accept (X-1). Q-S1 |
| D-2 | **Deep link from the email**: `/admin/issue-reports?report=R-XXXXXXXX`. The page reads `report` once on load, opens that report's drawer (fetching it even if it is not on the loaded page), then removes the key from the URL. **(SA RC-7)** The key must match `ISSUE_REPORT_REFERENCE_PATTERN` before any fetch; a bad or unknown key is removed and shows the standard not-found notice; the open row is never written back to the URL. This **extends** U-10 (which covers `/admin/users` only, and only rows already loaded): F.2 has BA add a second recorded exception to ADMIN_LAYOUT_STANDARD_REQUIREMENT.md §5.6 U-10 citing this workplan | U-10 recorded exception (Money M-1) is the precedent; SA approved Q-S1 with RC-7 |
| D-3 | **Routes** (all `requireAdmin` first, Zod strict, Pino with `correlationId`, CLAUDE.md error format): `GET /api/admin/issue-reports` (list), `GET /api/admin/issue-reports/[reference]` (detail), `GET /api/admin/issue-reports/[reference]/screenshot` (signed URL), `DELETE /api/admin/issue-reports/[reference]/screenshot` (delete any time), `POST /api/admin/issue-reports/[reference]/status` (the five actions) | One purpose per handler; the signed URL is minted only when the drawer shows the picture, not on every detail read |
| D-4 | **One new repository** `AdminIssueReportsRepository` (admin-only, cross-account, the AdminJobsQueuesRepository header and source guard): `listReportsAllAccounts`, `countWaitingAllAccounts`, `readReportByReferenceAllAccounts`, `listOutboxForReportAllAccounts`, `setStatusAllAccounts`, `latestHandlingEventsAllAccounts`. The signed URL is a new method `createSignedUrl(userId, reportId, ttl)` on the existing `IssueReportScreenshotStorageRepository` | Keeps the user-scoped repository free of service-role cross-account methods; storage stays in one place |
| D-5 | **List**: 50 per page, newest first, columns Reference, Received (UTC), What they wrote (first 120 code points, one line), Category, Status, a picture mark; filters Status (All, Waiting for a person, each status except `actioned`), Category (All, Bug, Question, Idea, Not set), Picture (All, Holds a picture). Filters in the URL per §5.6 (`status`, `category`, `picture`, `page`). `actioned` rows still list under All (never written) | 2.4a, 3.1, RC-R2 mark and filter |
| D-6 | **Header count**: "{n} waiting for a person" = head count of `submitted` + `in_review`, read with the list; a link to Scheduled jobs & queues | 3.1 |
| D-7 | **Detail read** returns: reference, status, category, category hint, closed reason, message, page, area, environment, created_at, status_changed_at, context, the screenshot facts (`has_picture`, `hidden`, `drawn`, `uploaded_at`, `deleted_at`), the account id, the account email (live, as the drain reads it, `findUserIdentity`), the outbox rows as fixed labels, and the two "last change" lines. Never `screenshot_path`, never `error_message`, never `skip_reason` text (mapped to fixed labels) | §15.5; CR-7 |
| D-8 | **Context shown** through one Zod parse of `context` (the user side's `issueReportContext` schema). A value that fails the parse shows "Could not read this detail" for that row, never the raw JSON. Removed items → "The user removed: Plan, …" or "The user kept every detail." `timezone: null` → "not set"; an absent key → "Unknown" | 2.4a; D-7 / RC-8 of the user side (absent ≠ not set) |
| D-9 | **Status write** (`POST …/status`): body is a Zod discriminated union on `action` — `start_review`, `set_category { category }`, `resolve`, `close { reason }`, `reopen` — each with `expected: { status, category }` (category nullable). Order: gate → Zod → read by reference (404) → pure `issueReportTransition(current, action)` (400 `issue_report_move_not_allowed`) → one `update(…, { count: 'exact' })` on `id` + owner `user_id` + `status = expected.status` + the category match **(SA RC-3: `.is('category', null)` when `expected.category` is null, else `.eq('category', value)`; both tested)** setting `status`, `category`, `closed_reason`, `status_changed_at = now()`, `updated_at = now()` → 1 row: audit and 200 with the new state; 0 rows: re-read, 404 if gone, else 409 `issue_report_stale`. `set_category` to the stored category is refused by the transition (400, no write, no audit) and its button is disabled (SA RC-3). **(SA RC-4)** The Zod enum, migration A's CHECK and every label table derive from `ISSUE_REPORT_CATEGORY_HINTS`, with one map `bug → Bug`, `support → Question`, `feature → Idea`, pinned by a test | RC-R7 a, b, c, e. Matching on category too catches two people re-categorising at once (classified → classified). Q-S3 |
| D-10 | **Transition function** `issueReportTransition` (pure, in `lib/business-os/issue-reports/issueReportHandling.ts`): returns the next `{ status, category, closedReason }` or a refusal code. Exhaustive over five actions × six statuses, unit-tested as a full table. The UI enables only allowed buttons from the same function, so the server and the screen cannot disagree | "refused by the server, not only hidden" |
| D-11 | **Status audit**: `BOS_ISSUE_REPORT_STATUS_CHANGED` (info), entity type **`issue_report_admin`** (new, `'operator'` in `ownerVisibility.ts`, added to `AUDIT_ENTITY_TYPES`), entity id = report id, `userId` = the owner (from the read), `actorId` = the admin, details `{ reference, from, to, category, reason }`, audience `'bos'`, no owner label. Logged with `.catch`, then an awaited `flush()` before the 200 so the drawer's re-read shows "by {name}"; **(SA RC-10)** the flush is wrapped in try/catch, a rejected flush is logged and the route still returns 200 (status route and screenshot DELETE route, both tested). **(SA RC-5, Q-S2 option a)** `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` moves to the same shape in `deleteIssueReportScreenshot`: entity `issue_report_admin`, `userId: ownerUserId`, `actorId: actorUserId`; its tests updated. Both rows then go with the owner's account | RC-R7 f; F-6, F-7; migration B |
| D-12 | **"by {name}"**: `latestHandlingEventsAllAccounts(context, reportId)` reads the newest `BOS_ISSUE_REPORT_STATUS_CHANGED` and `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` rows for the report (`entity_id` = report id, both entity types), selecting `actor_id, created_at, details` only. **(SA RC-6)** The actor's name: one batched profile read through a repository, keyed only on the `actor_id`s taken from those audit rows (never from the request), through `pickAdminDisplayName`; never `resolveAdminDisplayName` (its RLS-bypass reason covers only the signed-in admin's own id). Fallback "the team". **(SA Q-S6)** The read lives in `AdminIssueReportsRepository`, filters `entity_type` + `entity_id` + the two `action`s, selects only `actor_id, created_at, action, details`, newest row per action. No row (audit lost, or archived) → "by the team" with the time from `status_changed_at` / `screenshot_deleted_at` | RC-R8 a, e |
| D-13 | **Screenshot view**: the drawer asks `GET …/screenshot` only when the report holds a picture; the route re-reads the row, rebuilds the path from owner id and report id, mints a 300 s signed URL and returns `{ url, expiresAt }`. The `<img>` uses it directly; when it expires the drawer shows "The private link expired. Show again." No log carries the URL. Not audited (Q-S5) | B-9, SG-12, SG-14 |
| D-14 | **Delete any time** (`DELETE …/screenshot`): gate → reference read (owner id, report id) → `deleteIssueReportScreenshot` → `deleted` 200, `not_attached` 200 `{ alreadyGone: true }` (a no-op, per 2.4a), `not_found` 404, `storage_failed` / `update_failed` / `read_failed` 502 with "Could not delete the screenshot. Try again." The path stays set on a storage failure, so a retry works. Confirm dialog per OR-3 | 2.4a; F.8 |
| D-15 | **Resolve / Close prompt**: after a 200 from the status route for `resolve` or `close` on a report that holds a picture, the drawer opens "Delete the screenshot?" (Delete / Keep it). Delete sends the D-14 request. Its failure shows an error in the prompt and never touches the status. **As built (SA CR-2, CR-12):** the prompt stores the report's reference when it opens and deletes that reference, so it works while the drawer re-reads; on a failure the dialog stays open with the error | RC-R7 d |
| D-16 | **Close** opens a confirm dialog with the three reasons as a radio group (Duplicate, Spam, No response), one request with the chosen reason. Start review, the category buttons, Mark resolved and Reopen are single clicks (reversible) | OR-3 (a confirm that asks for one reason) |
| D-17 | **Customer label function** `issueReportCustomerStatus(status, category)` in `issueReportModel.ts` returns a label id: `submitted` → `submitted`; `in_review`, `actioned` → `inReview`; `classified` → `inReviewBug` / `inReviewQuestion` / `inReviewIdea` (a `classified` row with no category, impossible after migration A, maps to `inReview`); `resolved` → `resolved`; `closed` → `closed`. The words live in the three dictionaries. A `satisfies Record<IssueReportStatus, …>` makes a new status a compile error | RC-R9 |
| D-18 | **"My reports" placement**: a "Help" group at the end of the settings page with one row, "My reports", opening a `SettingsDrawer` (the plan row's pattern) that holds the table. The mockup's tab bar does not exist in the product (F-16) | Offir to accept (X-8). Q-S4 |
| D-19 | **"My reports" access**: `IssueReportingAccess` gains `myReportsEnabled` (forced false when M1 is off); the layout passes the whole access object to a tiny client provider `IssueReportingAccessProvider`, read by the settings page through `useIssueReportingAccess()`. The route checks the flag itself too (404) | RC-2 / RC-R8 d: server-evaluated, never `NEXT_PUBLIC_`. A layout-to-page context is new here: Q-S4 |
| D-20 | **"My reports" read**: `GET /api/business-os/issue-reports` (added beside the existing `POST`): flag off or off-list → 404 (before the session, then the list after it, as D-3 of the user side), no session → 401, query Zod strict and empty. Repository `listForUser(userId, limit 50)` selecting exactly `reference, created_at, message, status, category`; the route returns `message` cut to 120 code points and the account's time zone (`findTimezone`; null → the browser's zone, display only) | RC-R8 d, §15.6 |
| D-21 | **Email link**: the drain passes `adminReportUrl = platformUrl('/admin/issue-reports?report=' + reference)` into the render; the template adds one row "Open this report" with an escaped `href`. Computed from the reference only, so the payload is stable across attempts of one row | B-12; F-12 |
| D-23 | **(SA RC-8)** The detail and screenshot `GET` responses carry `Cache-Control: no-store`. The signed URL and the storage path never appear in logs or in an error response's `details`; `expiresAt` comes from the server. **(SA Q-S5)** Viewing a screenshot is not audited; one info log line with `adminUserId`, `reportId` and the outcome, no URL | SA RC-8, Q-S5 |
| D-24 | **(Offir G-17, yes)** "Reply by email" in the drawer header: a `mailto:` link to the account's live login email with the subject set to the reference only (URL-encoded), shown only when the email state is `usable` (the support email's own classifier). Nothing is sent or logged by us | Offir 2026-12-11 |
| D-25 | **Reporter name and email (Offir, 2026-12-13).** The list shows "Reported by" (profile name, then the live login email) and the drawer opens with the same two lines. Read on the server after `requireAdmin`: names in ONE batched `profiles` read (`findAdminNamesByIds`, the Users page's name source), emails in ONE batched auth read (`AdminAccountEmailsRepository.findEmailsByIdsAllAccounts`, the auth admin user list the Users page uses, 1,000 accounts per request, stopping when every id is found: one request today). No name → "No name"; no email or a closed account → "No email on record" (the support email's classifier). Never logged; `no-store`. Kept out of the invite path's auth repository, which pins "never pages through users" (L-3). Name and email search is **not** built: it would need a server-side search across auth users (not cheap); a SECURITY DEFINER email lookup by id would avoid paging the auth list but needs a migration (for SA) | Offir |
| D-22 | **No KPI strip** (fewer than three meaningful headline numbers, K-1); the waiting count sits in the header line | Layout standard K-1 |

---

## 4. Phases and Task List

Seven phases (Setup, A to F), 37 tasks, one PR when Offir commits (§11). Each phase ends with its own tests and a note under "Dev implementation notes" so SA can review it alone. Mark each ✅ as completed.

**Order:** Setup → A (data) → B (admin read: 2.4a list and detail) → C (screenshot: 2.4a view and delete) → D (status: 3.1) → E ("My reports": 3.2) → F (email link, docs, verification). B, C and D share the page; E is independent of B to D after A.

### Phase 0 — Setup and checks
- ✅ 0.1 Confirm the branch is `fix/chat-coverage-batch` (Offir's go-ahead); no new branch
- ⬜ 0.2 `business-os-schema-check` (read-only): `issue_reports` columns incl. the four 20261160 ones; `issue_report_outbox` columns; `audit_trail.actor_id`, `entity_id`; the current owner policy text on `audit_trail`
- ✅ 0.3 Count `console.*` in every file this plan modifies (§6); flag any hit to the user per CLAUDE.md § Logging
- ✅ 0.4 Read the skills: `new-api-route`, `new-repository`, `tenant-isolation-guard`, `supabase-ops` (+ `checker-pattern.md`, `paste-safety.md`), `business-os-schema-check`; reserve the two migration numbers against every remote branch

### Phase A — Data: migrations, model, audit registration
- ✅ A.1 Migration A `20261162_issue_report_manual_handling.sql` (§7.1) with pre-check, checker, rollback, migration text test, LF lines in `.gitattributes`
- ✅ A.2 Migration B `20261163_audit_trail_owner_policy_hides_issue_report_admin.sql` (§7.2), the 20261035 precedent, its own pre-check and checker (the shared `check-audit-owner-policy-migration.sql` is left untouched), rollback, text test
- ✅ A.2a **STOP (SA RC-2):** DO writes `## Environment changes`; SA reviews it; Offir pastes A then B (both before 20261161, §7.0); the main session or DO runs each checker. A.3, A.5, A.6 and every task that names the new columns or entity type start only after Offir confirms both are applied
- ✅ A.3 `issueReportModel.ts`: `ISSUE_REPORT_HANDLING_ACTIONS` (five), `issueReportCustomerStatus` (D-17); `IssueReportRow` schema and `ISSUE_REPORT_COLUMNS` gain `category`, `status_changed_at` (A.1 must be live before any deploy, §11 P-2)
- ✅ A.4 `issueReportHandling.ts`: `issueReportTransition` (D-10)
- ✅ A.5 Audit: `BOS_ISSUE_REPORT_STATUS_CHANGED` in `lib/audit/events.ts` (+ metadata), `'bos'` in `eventAudience.ts`, entity type `issue_report_admin` in `lib/audit/types.ts` and `'operator'` in `ownerVisibility.ts`; `ownerVisibility.test.ts` treats 20261163 as the latest owner-policy migration (SA RC-9); the 20261035 guard's registry assertion becomes its literal five types; the 20261163 guard gains the registry assertion; `deleteIssueReportScreenshot` audit moves to the RC-5 shape; count pins updated. **Until A.5 lands, `ownerVisibility.test.ts` reads 20261163 as the latest policy and fails (six types vs a registry of five): expected, closed by A.5**
- ✅ A.6 Export: `category` and `status_changed_at` **included** in `ISSUE_REPORTS_EXPORT`; labels in `columnLabels.ts` (en/he/es: "Category" / "קטגוריה" / "Categoría"; "Status changed" / "הסטטוס שונה" / "Estado cambiado"); export tests

### Phase B — 2.4a: list and detail (read only)
- ✅ B.1 `AdminIssueReportsRepository` (D-4) read methods, header comment per the template, source guard test (only `app/api/admin/**` may import it), unit test per method
- ✅ B.2 `GET /api/admin/issue-reports` (D-5, D-6): Zod strict query `{ status?, category?, picture?, page? }`
- ✅ B.3 `GET /api/admin/issue-reports/[reference]` (D-7, D-8, D-12): reference must match `ISSUE_REPORT_REFERENCE_PATTERN` (else 400); unknown → 404 with fixed copy
- ✅ B.4 Page `app/admin/issue-reports/page.tsx` + `components/IssueReportsTable.tsx`, `IssueReportDrawer.tsx` (Admin drawer, sections per §5a), `issueReportsFilters.ts` (the `useAdminFilters` spec), `issueReportsFormat.ts`; register in the C-14 migrated-pages registry; `readJsonBody` only; §5.10 states
- ✅ B.5 Inbound `?report=` read once (D-2), drawer opens, key removed by `replaceState(null, …)` inside the hook's sanctioned path (or the page-level exception, as Money M-1); test
- ✅ B.6 (entry added by the coordinator at Offir's request, description "Problems users reported"; Dev updated `AdminSidebar.nav.test.ts`) Sidebar: "Issue reports" in **Monitor** after "Scheduled jobs & queues" (`href: '/admin/issue-reports'`, `Flag` icon, description "Problems customers reported, and their status"); update `AdminSidebar.nav.test.ts`
- ✅ B.7 `ADMIN_IDENTIFICATION_AND_ACCESS.md`: one row per new handler (§6), coverage counts updated (done 2026-12-13, SA CR-3: rows 129 to 133; the two writes added to `adminGate.writes`, 67 → 69)

### Phase C — 2.4a: screenshot view and delete
- ✅ C.1 `IssueReportScreenshotStorageRepository.createSignedUrl(userId, reportId, ttlSeconds)`; path from the two ids only; unit test (path, TTL 300, error)
- ✅ C.2 `GET /api/admin/issue-reports/[reference]/screenshot` (D-13): 404 when no picture or a deleted one
- ✅ C.3 `DELETE /api/admin/issue-reports/[reference]/screenshot` (D-14) calling `deleteIssueReportScreenshot`
- ✅ C.4 Drawer screenshot card: picture with the §5 caption from the stored flags; "No screenshot attached."; "Screenshot deleted by {name}, {when}."; "Delete screenshot" with the OR-3 confirm; error with retry; picture mark in the table row

### Phase D — 3.1: manual status and category
- ✅ D.1 `AdminIssueReportsRepository.setStatusAllAccounts(context, { reportId, ownerUserId, expected, next })` (D-9), `count: 'exact'`, never writes `user_id`; unit tests
- ✅ D.2 `POST /api/admin/issue-reports/[reference]/status` (D-9, D-11)
- ✅ D.3 "Handle it" card: category buttons (`aria-pressed`), Start review, Mark resolved, Close (D-16 dialog), Reopen; buttons enabled from `issueReportTransition`; last-change line; 409 banner "Someone else changed this report. Reload to see the latest." with Reload; after a 200 the drawer and the list row update from the response
- ✅ D.4 Resolve / Close → "Delete the screenshot?" (D-15) when the report holds a picture
- ✅ D.5 Waiting count in the header (D-6), refreshed after each change

### Phase E — 3.2: "My reports"
- ✅ E.1 Flag `isIssueReportMyReportsEnabled` (`BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED`) + allow-list `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS` through the existing parser, intersected with M1; catalogue, `.env.example`, `docs/FEATURE_FLAGS.md`
- ✅ E.2 `readIssueReportingAccess` and `IssueReportingAccess` gain `myReportsEnabled`; `IssueReportingAccessProvider` + `useIssueReportingAccess` (D-19); the layout wraps the body
- ✅ E.3 `IssueReportRepository.listMyReportsForUser` (D-20), its own five-column list + surface pin
- ✅ E.4 `GET /api/business-os/issue-reports/mine` (D-20), its own route file, so the submit route is untouched
- ✅ E.5 `components/business-os/settings/MyReportsSection.tsx`: the Help group and row (rendered only when `myReportsEnabled`), the `SettingsDrawer` with the table (§5), reads only on open, loading / error / empty states, references isolated left to right in Hebrew, dates in the account's zone
- ✅ E.6 Translations `issueReport.myReports.*` and `issueReport.status.*` in en / he / es (Hebrew drafted by BA, OQ-B14; Spanish marked for native review)

### Phase F — Email link, docs, verification
- ✅ F.1 (code and tests; F.2 docs still owed) Support email link (D-21): template row and its copy, drain passes the URL; replace the "NO LINK" note; tests prove the link holds only the reference and that the rest of the render is byte-identical to today's for the same input
- ⬜ F.2 (listed for the coordinator, 2026-12-13; the requirement file is shared and BA's) BA: targeted requirement edits (status line, 2.4a / 3.1 / 3.2 boxes, §15.8) — never overwrite in-flight edits
- ⬜ F.3 Listed Jest runs (§8), then the typecheck filtered to touched files (checking the command did not die); clear the Jest cache and scratch output. Only when the user asks (standing preference)
- ⬜ F.4 Hand to SA code review, then QA (§9), then the user sees the diff
- ⬜ F.5 DevOps list (not Dev's to run): §11

---

## 5. On-screen Copy

Admin copy is English only (admin is English-only). Customer copy in en / he / es. No em dash.

| Where | English |
|---|---|
| Sidebar | Issue reports · Problems customers reported, and their status |
| Page header | Issue reports · "Problems Business OS customers reported, and where each one stands. Times are UTC." · "{n} waiting for a person" · link "Scheduled jobs & queues" |
| Filters | Status (All · Waiting for a person · New · In review · Sorted · Resolved · Closed) · Category (All · Bug · Question · Idea · Not set) · Picture (All · Holds a picture) · Clear · Read at · Refresh |
| Table | Reference · Received (UTC) · What they wrote · Category · Status · picture mark (accessible name "Holds a picture") · Open details for {reference} |
| Empty | "No reports match these filters." / "No reports yet." |
| Status chips (admin) | New · In review · Sorted · Resolved · Closed (`actioned`: "In review") |
| Drawer header | {reference} · status chip · Account {short id} (full id in `title`) · {account email or "No email on record"} · {YYYY-MM-DD HH:mm} UTC |
| They picked | They picked: Something's broken / I need help / I have an idea / no chip |
| Handle it | "Every change is saved to the audit log. The customer sees the status in My reports." · It is a: Bug · Question · Idea · Status: Start review · Mark resolved · Close · Reopen · last change "Set to {status} by {name}, {when}." / "Marked {category} by {name}, {when}." / "Closed as {reason} by {name}, {when}." / "by the team" fallback / "Nobody has handled this report yet." |
| Close dialog | "Close this report?" · Why: Duplicate · Spam · No response · Close report · Cancel |
| Stale | Someone else changed this report. Reload to see the latest. · Reload |
| Move refused | "That change is not allowed from this status." |
| Delete prompt (3.1) | Delete the screenshot? · "The report is {Resolved / Closed}. The screenshot is no longer needed." · Delete · Keep it |
| Delete any time (2.4a) | Delete screenshot · "Delete this screenshot? It can't be brought back." · Delete · Cancel |
| After delete | Screenshot deleted by {name}, {when}. |
| Delete failed | Could not delete the screenshot. Try again. |
| Screenshot caption | "Taken by the app when the report opened." + "The user chose to hide their details before sending." (hidden) or "The user chose to show the page as they saw it." (not hidden) + "The user circled the problem." (drawn) + "Shown through a private link that expires in 5 minutes." |
| Link expired | The private link expired. · Show again |
| No picture | No screenshot attached. |
| Where and on what | Page · Area ("none (no map entry)") · Environment · App version · Browser · Language · Time zone ("not set" / "Unknown") · Plan · "The user kept every detail." / "The user removed: {items}." |
| Errors | Recent errors and failed requests · Request or error · Result · When (UTC) · Correlation ID · "None in the 15 minutes before the report." · "Not collected for this report." (context empty or purged after 90 days) |
| Emails sent | Report to the support inbox / "We got it" to the customer: "Sent once, {time} UTC" · "Waiting to send" · "Sending" · "Failed after {n} tries" · "Not sent: no email on record" · "Not sent: account closed" · "Not sent" (other skip reasons) · "reply goes to the customer" on a sent support email |
| Support email row (new) | Open this report · {link} |
| My reports row | Help (group heading) · My reports · "See the issues you reported and where each one stands." |
| My reports drawer | My reports · "Issues you've reported and where each one stands. To add details, reply to the email we sent you." · Reference · Date · What you wrote · Status · "We don't promise dates here." · empty "You haven't reported anything yet." · error "We couldn't load your reports. Try again." · Try again |
| Customer status labels | Submitted · In review · In review: handled as a bug · In review: handled as a question · In review: handled as an idea · Resolved · Closed |

## 5a. Mockup Parity

`Admin.dc.html` and `MyReports.dc.html` are the spec for content, copy and interactions; the Admin Layout Standard decides the frame (§5b X-1).

| # | Mockup element | Built by |
|---|---|---|
| M-1 | "Admin / Issue reports" title, waiting count, Jobs & queues link | B.4, D.5 |
| M-2 | "Newest first" list: reference (mono), age, short message, category pill, status pill | B.4 (table; relative age as secondary hint beside UTC time, §5.11) |
| M-3 | Selected report header: reference, status pill, account, email, time | B.4 |
| M-4 | "Reply by email" | Only if G-17 approved (Q-O2) |
| M-5 | "They picked: {chip}" and the message | B.4 |
| M-6 | "Handle it" card: "It is a" Bug / Question / Idea; Status buttons; "Why closed" reasons; last-change line; audit-log sentence | D.3 (plus Start review and Reopen, Offir) |
| M-7 | Picking a category moves New / In review to Sorted | D-10 (`set_category`) |
| M-8 | "Where and on what" definition list | B.4 |
| M-9 | Screenshot with caption, or "No screenshot attached." | C.4 |
| M-10 | Recent errors and failed requests table, or "None in the 15 minutes before the report." | B.4 |
| M-11 | Emails sent: support inbox and "We got it" lines | B.4 |
| M-12 | My reports: intro, four columns, one-line message with ellipsis, status words incl. "In review: handled as a bug", footer line | E.5 |

## 5b. Deviations from the mockup (for Offir to accept or reject)

| # | Visible difference | Why | Offir |
|---|---|---|---|
| X-1 | A **table with a drawer** instead of a side-by-side list and detail; the mockup's light theme becomes the admin dark surface | Admin Layout Standard OR-1, OR-6, T-1 (enforced by the shared-folder guard) |✅ Offir |
| X-2 | **"Start review"** and **"Reopen"** buttons; Close asks for the reason in a dialog in one step | Offir OQ-B19; RC-R7 b; OR-3 | ✅ Offir |
| X-3 | **"Delete the screenshot?"** after Resolve or Close, and "Delete screenshot" any time | Offir D-3 | ✅ Offir |
| X-4 | Header says "{n} waiting for a person" (mockup: "not handled yet") | Requirement 3.1 / §15.4 copy |✅ Offir |
| X-5 | Close reason "No response" (mockup: "No reply") | Requirement §15.4 copy |✅ Offir |
| X-6 | "We got it" line has **no language** ("in English") | The language is decided at send time and not stored (F-13); adding it needs a column |✅ Offir |
| X-7 | Caption words follow the stored flags ("The user chose to hide their details…"), not "Names and amounts hidden" | OQ-B17 copy | ✅ Offir |
| X-8 | "My reports" is a **row in a new "Help" group** on the settings page opening a drawer, not a "Help" tab | No settings tab bar exists (F-16) |✅ Offir |
| X-9 | My reports footer drops "When something changes, we email you." | No status emails (G-15, §15.6) | ✅ Offir |
| X-10 | Filters (status, category, picture) and paging above the table | 3.1, RC-R2; layout standard §5.5 |✅ Offir |
| X-12 | The list and the drawer show the **reporting user's name and email**; the mockup showed the business name | Offir, 2026-12-13 (D-25) | ✅ Offir |
| X-11 | A link-expired state and a delete-failed state | B-9; RC-R7 d |✅ Offir |

---

## 6. Files to Create / Modify

**Shared** = the file already has other uncommitted changes in this folder (mostly the user side): **shared: needs partial staging** at commit. Untracked user-side files (`??`) count as shared too.

| File | Action | Phase | Shared |
|---|---|---|---|
| `supabase/migrations/2026xxxx_issue_report_manual_handling.sql`, `supabase/SQL Scripts/…_rollback.sql`, `scripts/precheck-issue-report-manual-handling.sql`, `scripts/check-issue-report-manual-handling-migration.sql`, `supabase/migrations/__tests__/issue-report-manual-handling.migration.test.ts` | create | A | no |
| `supabase/migrations/2026xxxx_audit_trail_owner_policy_hides_issue_report_admin.sql` + rollback, pre-check, checker, text test | create | A | no |
| `.gitattributes` | modify (LF lines) | A | **shared: needs partial staging** |
| `lib/business-os/issue-reports/issueReportModel.ts` (+ test) | modify (actions, customer label function) | A | no |
| `lib/business-os/issue-reports/issueReportHandling.ts` (+ test) | create | A | no |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts` (+ tests) | modify | A | **shared: needs partial staging** |
| `lib/audit/types.ts`, `lib/audit/ownerVisibility.ts` (+ `ownerVisibility.test.ts`) | modify | A | no |
| `lib/business-os/purge/descriptors.ts`, `lib/business-os/data-export/columnLabels.ts` (+ `exportClassification.test.ts`) | modify | A | **shared: needs partial staging** |
| `lib/repositories/IssueReportRepository.ts` (+ test), `lib/repositories/types.ts` | modify (columns, `listForUser`) | A, E | **shared: needs partial staging** |
| `lib/repositories/AdminIssueReportsRepository.ts` (+ test incl. source guard) | create | B, D | no |
| `lib/repositories/IssueReportScreenshotStorageRepository.ts` (+ test) | modify (`createSignedUrl`) | C | **shared: needs partial staging** (untracked, user side) |
| `lib/repositories/AuditTrailRepository.ts` | read only, unless SA prefers the audit read there (Q-S6) | B | no |
| `app/api/admin/issue-reports/route.ts` (+ `__tests__/route.test.ts`) | create | B | no |
| `app/api/admin/issue-reports/[reference]/route.ts` (+ test) | create | B | no |
| `app/api/admin/issue-reports/[reference]/screenshot/route.ts` (+ test) | create (GET, DELETE) | C | no |
| `app/api/admin/issue-reports/[reference]/status/route.ts` (+ test) | create | D | no |
| `app/admin/issue-reports/page.tsx`, `components/IssueReportsTable.tsx`, `components/IssueReportDrawer.tsx`, `components/IssueReportHandling.tsx`, `components/IssueReportScreenshotCard.tsx`, `issueReportsFilters.ts`, `issueReportsFormat.ts`, `__tests__/*` | create | B, C, D | no |
| `app/admin/components/layout/__tests__/` C-14 registry | modify (register the page) | B | no |
| `app/admin/components/AdminSidebar.tsx` (+ `AdminSidebar.nav.test.ts`) | modify (Monitor entry) | B | no |
| `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` | modify (five handler rows) | B | no |
| `lib/utils/featureFlags.ts` (+ test), `lib/admin/environment/catalogue.ts`, `.env.example`, `docs/FEATURE_FLAGS.md` | modify (My reports flag and list) | E | **shared: needs partial staging** |
| `lib/business-os/issue-reports/issueReportAccess.ts`, `issueReportAccessView.ts`, `readIssueReportingAccess.ts` (+ tests) | modify (`myReportsEnabled`) | E | **shared: needs partial staging** (untracked, user side) |
| `components/business-os/issue-report/IssueReportingAccessProvider.tsx` | create | E | no |
| `app/business-os/layout.tsx` | modify (wrap the body in the provider) | E | **shared: needs partial staging** |
| `app/api/business-os/issue-reports/route.ts` (+ `__tests__/route.test.ts`) | modify (add `GET`) | E | **shared: needs partial staging** |
| `components/business-os/settings/MyReportsSection.tsx` (+ test) | create | E | no |
| `app/business-os/settings/page.tsx` | modify (render the Help group) | E | no |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | modify (`issueReport.myReports.*`, `issueReport.status.*`) | E | **shared: needs partial staging** |
| `lib/email/templates/issue-report-support.ts` (+ `__tests__/issueReportSupport.test.ts`) | modify (link row) | F | **shared: needs partial staging** |
| `lib/business-os/issue-reports/issueReportOutboxDrain.ts` (+ `issueReportOutboxDrain.test.ts`) | modify (pass the URL) | F | test file **shared: needs partial staging**; drain itself no |
| `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | modify (BA, targeted) | F | **shared: needs partial staging** |

Not changed: `components/ui/sheet.tsx`, `deleteIssueReportScreenshot` (unless Q-S2 moves its audit), the cleanup generator and its SQL (F-14), the bucket, the outbox schema, `app/api/contact`.

---

## 7. Migrations

None is applied by Dev. Each has a pre-check, a checker that is proved to read `FAIL` on the pre-apply state (supabase-ops 2b), a rollback, and a migration text test (one transaction, `lock_timeout`, pre-guards, post-conditions, paste safety). DO writes `## Environment changes` under `env-change-protocol`; SA reviews it; the user pastes only the migration.

### 7.0 Order against 20261161 (SA RC-2)

Apply **20261162, then 20261163, both before 20261161**. They are numbered after it, but neither reads, names or needs anything from it (their pre-checks and checkers name no cleanup object; a text test pins that for A), and 20261161 (the regenerated test-account cleanup function) deletes `issue_reports` and `audit_trail` rows whole, so it is indifferent to the new columns and the new entity type. 20261161 keeps its own timing: with the deploy that pins its stamp.

### 7.1 Migration A — `20261162_issue_report_manual_handling` (RC-R8 a, RC-R7 c, RC-R10)

| Part | Content |
|---|---|
| Columns | `category text NULL` with CHECK `issue_reports_category_check`: `category IS NULL OR category IN ('bug','support','feature')` (pinned to `ISSUE_REPORT_CATEGORY_HINTS` by the text test); `status_changed_at timestamptz NULL` (NULL = never changed by a person) |
| CHECK | `issue_reports_category_required`: `status NOT IN ('classified','resolved') OR category IS NOT NULL` |
| Comments | `COMMENT ON COLUMN public.issue_reports.problem_id` and `public.issue_report_outbox.external_ref`: "unused since 2026-12-11, see requirement §16" |
| Not changed | No admin-identity column. Grants unchanged (owner `SELECT` on own rows; no new client grant). No index (pilot volume; the list reads newest 50) |
| Pre-guards (in file) | `issue_report_outbox` exists; neither new column exists; neither new CHECK exists; the 20261137 status CHECK exists; no row has `status IN ('classified','resolved','actioned')` (the new CHECK would fail; none can exist, nothing writes them). **(SA-M2)** The file does **not** check that the 20261160 columns exist; the live snapshot S-A (`column_count` 19 before the apply) proved them. 20261162 is applied and is not edited |
| Pre-check script | the same facts as rows, plus the current CHECK count and grants |
| Checker | both columns with type and nullability; both CHECKs with their definitions; both comments; grants on `issue_reports` unchanged (authenticated `SELECT` only); exact row count |
| Rollback | drops the two CHECKs and two columns, resets the two comments. **(SA-M1, DO's window)** Valid only in the apply sitting, before any code that names `category` or `status_changed_at` is in the folder (A.3); that code is in the folder since 2026-12-13, so the rollback is **no longer valid: roll forward**. Dropping `category` would also lose what a person set |
| Timing (supabase-ops §4 test 1) | The deployed code never names the new columns (explicit column lists), so it keeps working: **apply before merge**, after SA code review and the user's diff approval. Must be live before any deploy of this tree (the user-side `ISSUE_REPORT_COLUMNS` and the export will select `category`) |

### 7.2 Migration B — `20261163_audit_trail_owner_policy_hides_issue_report_admin` (RC-R7 f; F-6)

| Part | Content |
|---|---|
| Change | `ALTER POLICY "Users can view their own audit logs" ON public.audit_trail` with the current `NOT IN (…)` list plus `'issue_report_admin'` (sorted), copying 20261035's shape |
| Pre-check | (the policy migration family carries no DO block, so the guard is the pre-check) row 3: the live policy hides exactly the five 20261035 types, 20261035 being the latest owner-policy migration in the tree (SA RC-9; a text test proves none sits between); row 5: no `issue_report_admin` row exists yet |
| Checker | the policy's list equals `OWNER_HIDDEN_ENTITY_TYPES` incl. `issue_report_admin`; `FAIL` before apply |
| Rollback | **(SA RC-9)** restores exactly the 20261035 list. Rolling back **shows** any `issue_report_admin` rows to their owners again, so it is safe only before merge |
| Timing | Deployed code writes no `issue_report_admin` row: **apply before merge** |

Not needed if SA picks Q-S2 option (b).

---

## 8. Test Plan

All Jest, co-located; no network (`jest-no-network`); Supabase, storage and audit seams mocked. Pixel and layout claims go to QA (§9).

| Area | Tests |
|---|---|
| Transition (D-10) | Full table: five actions × six statuses, each allowed result and each refusal; `in_review → resolved` refused; reopen from `closed` clears the reason and keeps the category; `actioned` never produced |
| Customer label (D-17, RC-R9) | Every `ISSUE_REPORT_STATUSES` value × every category (incl. null) maps to a label id; `actioned → inReview`; each label id exists in en / he / es; no em dash in any label |
| `AdminIssueReportsRepository` | Per method: context required (missing → error, no query); explicit columns (never `screenshot_path` to the client, never `error_message`); filters and paging; waiting count; `setStatusAllAccounts` matches `id` + `user_id` + `status` + category, `count: 'exact'`, 1 → won, 0 → lost, never writes `user_id`; audit read selects only `actor_id, created_at, details`; source guard (only `app/api/admin/**` imports it) |
| Storage `createSignedUrl` | Path from the two ids; TTL 300; error mapped |
| `IssueReportRepository.listForUser` | `.eq('user_id')`, exact five columns, limit, newest first |
| `GET /api/admin/issue-reports` | 200 happy; 401 signed out; 403 non-admin; nothing read before the gate; 400 bad query (unknown key, bad status, `status=actioned`); logs carry counts only |
| `GET …/[reference]` | 200 with every §5a section; 401 / 403; 400 malformed reference; 404 unknown; context parse failure shows per-row "could not read"; `timezone: null` vs absent; outbox labels incl. skip reasons; "by the team" when no audit row; no message text, email or context value in logs |
| `GET …/[reference]/screenshot` | 200 `{ url, expiresAt }`; 401 / 403; 404 no picture; 404 deleted; URL never in logs (log assertion) |
| `DELETE …/[reference]/screenshot` | 200 deleted (service called with owner from the read, actor = admin); 200 `alreadyGone`; 404; 502 on `storage_failed` with path untouched; 401 / 403; nothing deleted before the gate; no body field can name an owner |
| `POST …/[reference]/status` | Happy path per action (five); 401 / 403; 400 invalid body (unknown action, `actioned`, missing reason, extra key, a `userId` field); 400 move not allowed; 409 stale (zero rows); 404 unknown report; audit row: entity `issue_report_admin`, `userId` owner, `actorId` admin, details exactly `{ reference, from, to, category, reason }`; audit failure never fails the request; flush awaited |
| `GET /api/business-os/issue-reports` | 404 flag off (before session); 401; 404 off-list; 200 with only the five fields, message cut to 120 code points, time zone; another account's rows never returned (`user_id` filter); 400 on any query key; existing POST tests stay green |
| Access / provider | `myReportsEnabled` false when M1 off, flag off or off-list; provider default closed |
| Admin page (RTL) | Table renders rows and empty state; filters write the URL; `?report=` opens the drawer and is removed; buttons enabled from the transition; 409 banner; Close dialog sends one request with the reason; Resolve on a picture report opens the delete prompt, Keep it sends nothing, a failed delete leaves the status; delete-any-time confirm; link expired state; focus returns to the opener; C-14 registry assertions |
| Sidebar | "Issue reports" is in Monitor after Scheduled jobs & queues |
| My reports (RTL) | Row hidden when closed; no read until opened; four columns, ellipsis, label words, empty and error states; reference isolated LTR in Hebrew; dates in the given zone |
| Support email | Link row present with `/admin/issue-reports?report={reference}` escaped; subject and every other line byte-identical to today's render; no context, screenshot or signed URL; deterministic (two renders equal) |
| Migrations | Text tests per §7; owner-visibility registry equals migration B's list |
| Audit / export | Event registered, `'bos'`, no owner label; entity type `'operator'`; `category` and `status_changed_at` classified and labelled |

---

## 9. QA Manual Check

On localhost against a test account, or Staging (crons do not run there: drain with Drain now, CR-18). Recorded in the QA report.

1. Non-admin and signed-out visitors to `/admin/issue-reports` get the standard redirect; the API routes answer 401 / 403.
2. Sidebar: Monitor shows "Issue reports"; the page header, filter bar, table and drawer follow the admin standard, dark.
3. Submit three reports from a test account (one with a picture, hiding on; one with hiding off and a circle; one with removed details). Each appears newest first; the picture mark and filter work.
4. Open each: words, chip, where and on what, removed items, errors and failed requests with correlation IDs, emails sent; the picture shows with the right caption; wait 5 minutes: the link-expired state, "Show again" works.
5. Move one report through every status: Start review, Bug, Question (correction), Mark resolved → Keep it; Reopen; Idea; Close as Duplicate → Delete. Each "by {name}" line is right; the audit trail page lists each `BOS_ISSUE_REPORT_STATUS_CHANGED` row; the owner account's own audit view does **not** show them.
6. Two browsers on one report: the second change gets the "Someone else changed this report" banner; nothing overwritten.
7. Delete screenshot any time: gone from storage (storage console), "Screenshot deleted by {name}, {when}."; a second delete is a no-op.
8. The support email for a new report has "Open this report"; the link opens the page with that report's drawer; the subject and the rest are as before.
9. "My reports" (flag on for the test account): the Help group and row appear; the statuses match step 5 with the category words, in English and Hebrew (right to left, reference left to right); the empty state on a fresh account; flag off → no row, route 404.
10. Keyboard only: every control in the drawer and both dialogs; Escape closes; focus returns.

---

## 10. New Patterns (CLAUDE.md rule 7)

| # | Pattern | Status |
|---|---|---|
| N-1 | A layout-to-page client context carrying a server-evaluated access object (`IssueReportingAccessProvider`) | **Approved (SA Q-S4):** extends the layout's existing provider pattern (`LanguageProvider initial`, `V2ThemeProvider customTokens`). Only the access booleans; defaults all false; no setter; the GET route re-checks the flag |
| N-2 | An inbound deep-link key that opens an admin drawer (`?report=`) | Precedent: U-10 recorded exception (Money M-1); SA to confirm it extends to this page (Q-S1) |
| N-3 | An owner-hidden audit entity type for an admin action on a customer's record | Precedent: `bos_queue_item` (20261035) |
| N-4 | Admin cross-account compare-and-set write with `expected` state | Precedent: `AdminQueueActionsRepository` |

---

## 11. Release Prerequisites

| # | Prerequisite | Owner |
|---|---|---|
| P-1 | **(SA RC-2)** Migrations A and B applied **early**, once SA has approved their text and DO's `## Environment changes`, before any code naming the new columns or entity type enters the folder (localhost runs on the live database); no wait for code review. Order: **20261162, then 20261163, both before 20261161** (which applies with its own deploy, user side). Neither depends on 20261161 or on the other | DevOps, Offir pastes |
| P-2 | **Migration A live before any deploy of this tree**: the repository's column list and the export select `category` and `status_changed_at` | DevOps |
| P-3 | Deploy the email link only while the issue-report queue has no row between attempts (Jobs & queues shows none `processing` or `pending` with attempts > 0), else that row ends `idempotency_conflict` (F-12) | DevOps |
| P-4 | `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED` and its allow-list per environment under `env-change-protocol` | DevOps |
| P-5 | Hebrew copy drafted by BA (OQ-B14), approved with the side by Offir (OQ-B22) | BA, Offir |
| P-6 | One commit for the whole support feature when Offir says so (user side + this side), with partial staging of the shared files | Offir, RM |

---

## 12. Risks

| # | Risk | Handling |
|---|---|---|
| K-1 | An audit row lost (non-blocking) leaves "by the team" | Accepted by RC-R8 a; awaited flush on the status route makes it rare |
| K-2 | Old audit rows archived out of `audit_trail` | Same fallback; the time still comes from the report's columns |
| K-3 | The email link changes the payload of a row mid-retry | P-3; a conflicted row is recovered by Retry after the key window (drain notes) |
| K-4 | A signed URL leaks through a screenshot of the admin screen or browser history | 300 s life; never logged; never emailed |
| K-5 | Two admins re-categorise at once | Category is part of the compare-and-set (D-9) |
| K-6 | The layout context (N-1) widens what pages can read | It carries only four booleans already passed to the header; nothing secret |
| K-7 | Admin opens a report whose owner was deleted | The row is gone with the account (cascade); 404 with fixed copy |
| K-8 | **(SA CR-5, follow-up)** The reporter email lookup pages the auth user list: a reporter outside the first 1,000 accounts, or an id that no longer exists, makes each list load read up to 50 pages of 1,000 users, and past 50,000 accounts it returns no email | Fine at today's size. Before growth: a `service_role`-only SECURITY DEFINER RPC `(ids uuid[]) -> (id, email)` (a migration and a DO step), or a bounded parallel `getUserById` for the at most 50 distinct owners on a page |

---

## 13. Open Questions

| # | For | Question / Dev's suggestion |
|---|---|---|
| Q-S1 | SA | Table + drawer (layout standard) instead of the mockup's two-pane page, and the email deep link `?report=` read once (U-10 exception). **Suggested: yes to both.** Alternative: a detail page `/admin/issue-reports/[reference]`, which breaks OR-6 |
| Q-S2 | SA | Status audit: (a) new owner-hidden entity type `issue_report_admin`, `userId` = owner, plus migration B (RC-R7 f as written; **suggested**), or (b) entity `issue_report`, `userId` = the admin (as the built screenshot-delete event and Messages do), no migration. Also: move `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` to the same shape for consistency (it is unapplied, uncommitted code)? Suggested: yes under (a) |
| Q-S3 | SA | Compare-and-set on status **and** category (D-9), beyond RC-R7 a's "expected status". Suggested: yes |
| Q-S4 | SA | "My reports" access through a layout context provider (N-1) vs the row asking the route on open and hiding on 404. Suggested: the provider (RC-2: server-evaluated, no request before open). Placement as a "Help" group row on the settings page (F-16) |
| Q-S5 | SA | Should viewing a screenshot (minting the signed URL) be audited? Suggested: no (not required; logs record outcome only) |
| Q-S6 | SA | The "by {name}" audit read: in `AdminIssueReportsRepository` (suggested, one admin repo for the page) or a new method on `AuditTrailRepository` |
| Q-S7 | SA | Export `status_changed_at` as well as `category`? Suggested: yes (the customer's own status history) |
| Q-O1 | Offir | **Answered: yes**, all of X-1, X-4 to X-6, X-8, X-10, X-11 accepted |
| Q-O2 | Offir | **Answered: yes**, build "Reply by email" (D-24) |
| Q-S1 to Q-S7 | SA | Answered in SA Review Notes; folded into B-2, B-5, D-2, D-9, D-11, D-12, D-23, N-1 |

---

## 14. Follow-ups from the user side

To be reviewed later; **not in this workplan's scope** unless SA says it fits.

| # | Date | Request | Where it belongs |
|---|---|---|---|
| U-1 | 2026-12-11 (Offir) | When the user marks the problem on the screenshot ("Circle the problem"), open the picture in a **larger dialog** so they can mark it accurately | User side, slice 2.4c (`IssueReportScreenshot.tsx`, drawing on the composed canvas). Needs its own small workplan entry: the dialog inside the drawer (focus, Escape returning to the drawer), strokes kept in picture coordinates so the drawer preview and the upload stay one picture (SG-4, SG-10), touch scroll lock, and RTL. No server change |

---

## Dev implementation notes

**2026-12-13, Phase A migration text (stop point, SA RC-2).** Files: `supabase/migrations/20261162_issue_report_manual_handling.sql`, `supabase/SQL Scripts/20261162_issue_report_manual_handling_rollback.sql`, `scripts/precheck-issue-report-manual-handling.sql` (6 rows), `scripts/check-issue-report-manual-handling-migration.sql` (8 rows; rows 1 to 6 FAIL before the apply), `supabase/migrations/__tests__/issue-report-manual-handling.migration.test.ts`; `supabase/migrations/20261163_audit_trail_owner_policy_hides_issue_report_admin.sql`, its rollback, `scripts/precheck-audit-owner-policy-issue-report-admin.sql` (5 rows), `scripts/check-audit-owner-policy-issue-report-admin-migration.sql` (5 rows; row 3 FAILs before), `supabase/migrations/__tests__/audit-owner-policy-hides-issue-report-admin.migration.test.ts`; eight LF lines in `.gitattributes`. Paste safety checked by hand (ASCII, no "into", no semicolon in a literal, B has no comments). Numbers 20261162 and 20261163 unused on every fetched branch. Nothing applied, no test run. **Known until A.5:** `lib/audit/__tests__/ownerVisibility.test.ts` now finds 20261163 as the latest owner-policy migration and fails against the five-type registry.

**Built meanwhile (2026-12-13; names no new column or entity type):**
- C.1 `IssueReportScreenshotStorageRepository.createSignedUrl(userId, reportId, ttl)`: path from the two ids only, capped at `ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS` (300), the URL never logged (SA RC-8); five unit tests (path and TTL, cap, bad input never reaches storage, error and empty answer, no URL or token in logs).
- F.1 code: the support email's one link (D-21). `issueReportAdminPath(reference)` and an optional `adminReportUrl` on the render input; the row "Open this report" is added only for an http(s) URL ending in this report's own path, otherwise the render is byte-identical to today's; the subject and every other line are unchanged. The drain passes `platformUrl(issueReportAdminPath(reference))`. The "NO LINK" header note is replaced. Tests: template E-9 (one link, escaped, subject and other lines unchanged, bad links ignored, no token or context, deterministic); drain D-9. The link answers 404 until the page (B.4) ships; deploy rule P-3 applies.
- Not built yet, by choice: the transition and label functions, the admin repository, routes and page, and "My reports" all name `category` or the new entity type, or need the page; they wait for the apply confirmation.

## Environment changes (DO)

> **Applied 2026-12-13 (Offir pasted, SA cleared).** E-2: `20261162` applied, checker `scripts/check-issue-report-manual-handling-migration.sql` **8 of 8 `ok`**; `issue_reports` now has 21 columns; report count unchanged at 3. E-3: `20261163` applied, checker `scripts/check-audit-owner-policy-issue-report-admin-migration.sql` **5 of 5 `ok`**. Order kept: A, then B, both before `20261161` (still pending its own deploy). From here both rollbacks are invalid: the after-apply code (A.3, A.5, A.6) is in the folder, so the only direction is roll forward.

> Written by DO on 2026-12-13 under `env-change-protocol` and `supabase-ops` §4. Environments are named by role. **SA reviews this section before anything is pasted.**
>
> **Not run yet:** the DO invocation that wrote this had no SQL tool, so the snapshots S-A and S-B, both pre-checks and the checkers' FAIL-before runs (supabase-ops 2b) are still to run. The main session (or DO with its Supabase tools) runs each one through `begin read only; …; commit;` and records the output here before Offir pastes anything. Advisors (security and performance) go before E-2 and after E-3, in the private record only.

### Order and gates

| # | Step | When | Gate to start |
|---|---|---|---|
| E-1 | Snapshots S-A and S-B, advisors before | Now | SA approved this section |
| E-2 | Migration A, `20261162` | Early (SA RC-2): before A.3's column change enters the folder. No wait for code review | S-A as expected; pre-check 6 of 6 `ok`; checker rows 1 to 6 `FAIL`, rows 7 and 8 `ok` |
| E-3 | Migration B, `20261163` | Same sitting, after E-2's checker is all `ok`. Before any code that writes `issue_report_admin` runs anywhere, localhost included | S-B as expected; pre-check 5 of 5 `ok`; checker row 3 `FAIL`, the other four `ok` |
| E-4 | Probes P-A1, P-A2, P-B1; advisors after | After E-3 | Both checkers all `ok` |
| — | `20261161` | **Unchanged: not now.** With the deploy that pins stamp `3e042cb23ab2206b` (slice 1.5 P-6). Applied early, account deletion and the Danger Zone on production refuse with `function_out_of_date` | — |
| — | P-3 (email link deploy) and P-4 (My reports flag) | At the deploy of this tree; a later DO pass plans them | — |

Neither A nor B reads or names anything of 20261161, and neither depends on the other (checked: no cleanup object in either pre-check, checker or file).

### Between the apply and the deploy

Production runs the code on `main`; localhost runs the folder code against the **same** production database.

| Surface | What it does with the new schema | Result |
|---|---|---|
| Production: submit a report | Calls `issue_report_submit` (named arguments). The function inserts without the new columns and returns `report.*`, which now carries two more fields. The deployed row schema is a plain `z.object`, so it drops them | Works. Inserts are `submitted` with `category` NULL, which both new CHECKs allow. The same path already survived 20261160's four new columns (R-FEZQ9CNV, 2026-12-11) |
| Production: reads and export | Explicit column lists (`ISSUE_REPORT_COLUMNS`, the export's column list); nothing on `main` names `category`, `status_changed_at` or `issue_report_admin` (grep of `main`, 2026-12-13) | Works. The export module is off anyway |
| Production: admin delete preview | The schema reconciler lists `category` and `status_changed_at` as export column drift | Report-only: it does not change `status` and cannot block a delete |
| Production: owner audit reads | Served by `/api/audit/query` with its own hidden-type filter; the policy only hides one more type, which no row uses yet | No visible change |
| Production: writers of `status` | Nothing deployed writes `classified`, `resolved` or `actioned` | `issue_reports_category_required` cannot refuse a deployed write |
| Localhost before A.3 | Same code paths as production | Same as above |
| Localhost after A.3 | Names the new columns and writes `issue_report_admin` audit rows into the live database | Works only because A and B are live. From the first such write, neither rollback is valid any more: roll forward |
| Deploy of this tree | Its column list and export select the new columns (P-2) | Requires A live first; B live before the status route ships |

### Step 1: Migration A, `20261162_issue_report_manual_handling`

| Field | Value |
|---|---|
| What | Add nullable `category` and `status_changed_at` to `public.issue_reports`, two CHECKs, two column comments; `NOTIFY pgrst` |
| Where (by role) | The production Supabase project (also localhost's database) |
| Tier | Production or irreversible |
| When | Before merge, early (SA RC-2): before A.3 names the columns in the folder. Timing test 1 (supabase-ops §4): the deployed code keeps working |
| Before-state | S-A below; to be filled in |
| Exact action | Offir pastes the full contents of `supabase/migrations/20261162_issue_report_manual_handling.sql` into the SQL editor of the production Supabase project and runs it once. One transaction with its own pre-guard and post-conditions: an error means nothing was applied (run the checker to confirm, and do not paste the rollback) |
| How to undo | Paste `supabase/SQL Scripts/20261162_issue_report_manual_handling_rollback.sql`, then re-run the checker (rows 1 to 6 `FAIL` again). **Valid only while** no row holds a `category` or `status_changed_at` (its guard refuses otherwise) **and** no code in the folder or on production names the columns (after A.3, localhost submit and export would fail with 42703). After that: roll forward |
| Probe | P-A1 and P-A2 below |
| Evidence | *(to fill in: pre-check rows, checker rows and count, probe output with times, "no new advisor finding on objects this migration touched")* |
| Executed by | User (paste); main session or DO (snapshot, pre-check, checker, probes) |
| Date | *(to fill in)* |

**S-A snapshot** (catalog facts and counts only):

```sql
begin read only;
select
  (select count(*) from pg_catalog.pg_attribute a
    where a.attrelid = 'public.issue_reports'::regclass and a.attnum > 0 and not a.attisdropped) as column_count,
  (select count(*) from pg_catalog.pg_attribute a
    where a.attrelid = 'public.issue_reports'::regclass and not a.attisdropped
      and a.attname in ('category', 'status_changed_at')) as new_columns_present,
  (select count(*) from pg_catalog.pg_constraint c
    where c.conrelid = 'public.issue_reports'::regclass and c.contype = 'c') as check_count,
  (select count(*) from public.issue_reports) as report_count,
  (select count(*) from public.issue_reports
    where status in ('classified', 'resolved', 'actioned')) as reports_the_new_check_would_refuse,
  (select count(*) from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.issue_report_submit(uuid, text, text, text, text, text, text, jsonb)')
      and pg_catalog.pg_get_function_result(p.oid) = 'SETOF issue_reports') as submit_returns_the_row_type;
commit;
```

Expected: `column_count` 19 (15 of 20261137 plus 4 of 20261160), `new_columns_present` 0, `report_count` recorded as is, `reports_the_new_check_would_refuse` 0, `submit_returns_the_row_type` 1. After the apply: 21, 2, `check_count` + 2, the same report count.

**Pre-check** `scripts/precheck-issue-report-manual-handling.sql`: exactly **6 rows, all `ok`**. Any `FAIL`, or fewer rows: stop, apply nothing.

**Checker** `scripts/check-issue-report-manual-handling-migration.sql`: exactly **8 rows**. Before the paste: rows 1 to 6 `FAIL`, rows 7 and 8 `ok` (proves it can fail). After: **all 8 `ok`**. A `FAIL` after: re-read that catalog fact once, then roll back in the same sitting.

**P-A1, the deployed column list still resolves** (no write; fails with 42703 if any column `main` selects is gone):

```sql
begin read only;
select count(*) as deployed_shape_resolves
from (select id, user_id, reference, message, category_hint, page, area, environment, status,
             closed_reason, context, screenshot_path, problem_id, created_at, updated_at
      from public.issue_reports where false) as deployed_shape;
commit;
```

Expected: one row, `0`.

**P-A2, a real submit after the apply** (the decisive probe). Offir sends one report after the apply, with the message "DO probe after 20261162, ignore": from production if the report entry is visible there, otherwise from localhost **before A.3** (the same `issue_report_submit` call). The form must show a reference. Then, with the apply time in UTC:

```sql
begin read only;
select
  count(*) as reports_since_apply,
  count(*) filter (where status = 'submitted' and category is null and status_changed_at is null) as shaped_as_deployed_code_writes,
  (select count(*) from public.issue_report_outbox o
     join public.issue_reports r on r.id = o.report_id
    where r.created_at > '<apply time UTC>'::timestamptz) as outbox_rows
from public.issue_reports
where created_at > '<apply time UTC>'::timestamptz;
commit;
```

Expected: `1`, `1`, `2` (if nobody else reported meanwhile). It fails when a CHECK refuses the deployed insert, when the function's returned row no longer fits (submit answers 500, count 0), or when the schema cache is stale. It writes one report and sends the two usual emails to Offir's own account; that is the cost of a probe that can fail.

### Step 2: Migration B, `20261163_audit_trail_owner_policy_hides_issue_report_admin`

| Field | Value |
|---|---|
| What | `ALTER POLICY "Users can view their own audit logs"` on `public.audit_trail`: the hidden list gains `issue_report_admin` (six types) |
| Where (by role) | The production Supabase project |
| Tier | Production or irreversible |
| When | Before merge, same sitting as Step 1, after Step 1's checker is all `ok`. Must be live before any code that writes `issue_report_admin` runs, localhost included, or owners could read admin entries about their reports |
| Before-state | S-B below; to be filled in |
| Exact action | Offir pastes the full contents of `supabase/migrations/20261163_audit_trail_owner_policy_hides_issue_report_admin.sql` into the SQL editor of the production Supabase project and runs it once. The file has no in-file guard (the owner-policy family never has); the pre-check is the guard, so it must be run first |
| How to undo | Paste `supabase/SQL Scripts/20261163_audit_trail_owner_policy_hides_issue_report_admin_rollback.sql` (restores exactly the 20261035 list), then re-run the checker (row 3 `FAIL` again). **Valid only while** no `audit_trail` row has `entity_type = 'issue_report_admin'` and before merge (SA RC-9): rolling back shows such rows to their owners. After that: roll forward |
| Probe | P-B1 below |
| Evidence | *(to fill in)* |
| Executed by | User (paste); main session or DO (the rest) |
| Date | *(to fill in)* |

**S-B snapshot** (the policy definition is a catalog fact; no rows read):

```sql
begin read only;
select
  pol.polname,
  pol.polcmd::text as cmd,
  pol.polroles = array[0]::oid[] as for_public,
  pol.polpermissive as permissive,
  pol.polwithcheck is null as no_with_check,
  pg_catalog.pg_get_expr(pol.polqual, pol.polrelid) as using_text,
  (select count(*) from pg_catalog.pg_policy p2 where p2.polrelid = pol.polrelid) as policies_on_table,
  (select count(*) from public.audit_trail a where a.entity_type = 'issue_report_admin') as issue_report_admin_rows
from pg_catalog.pg_policy pol
where pol.polrelid = 'public.audit_trail'::regclass
  and pol.polname = 'Users can view their own audit logs';
commit;
```

Expected: one row; `cmd` `r`, `for_public` true, `permissive` true, `no_with_check` true, `using_text` the 20261035 expression (owner scope, the NULL arm, the five types), `policies_on_table` 2, `issue_report_admin_rows` 0. If `for_public`, `permissive`, `no_with_check` or `policies_on_table` differ, the checker's row 2 or 5 fails before **and** after: stop and send it back to Dev before the paste.

**Pre-check** `scripts/precheck-audit-owner-policy-issue-report-admin.sql`: exactly **5 rows, all `ok`**. Row 3 `FAIL` means another migration changed the policy since 20261035: back to Dev.

**Checker** `scripts/check-audit-owner-policy-issue-report-admin-migration.sql`: exactly **5 rows**. Before the paste: row 3 `FAIL`, rows 1, 2, 4 and 5 `ok`. After: **all 5 `ok`**.

**P-B1, no existing row becomes hidden** (fails if any row already carries the new type, meaning an owner just lost sight of it):

```sql
begin read only;
select count(*) as rows_newly_hidden_from_owners
from public.audit_trail
where entity_type = 'issue_report_admin';
commit;
```

Expected: `0`, read after the paste and before any localhost code writes the type. The deployed owner read (`/api/audit/query`) filters hidden types itself, so the policy change cannot alter what it returns; checker rows 2 and 4 prove the owner scope and the NULL arm survived.

**2026-12-13, after the apply (A.3, A.5, A.6) and Phases B to E.**
- After-apply edits: `ISSUE_REPORT_COLUMNS` and the row schema (`category`, `status_changed_at`, optional), `IssueReport` type, `ISSUE_REPORTS_EXPORT` and its labels and pins, the audit registry (`BOS_ISSUE_REPORT_STATUS_CHANGED`, `issue_report_admin` as `'operator'`; the 20261035 guard pinned to its five literals; the 20261163 guard and `ownerVisibility.test.ts` compare with the registry), and `deleteIssueReportScreenshot` moved to the RC-5 audit shape (entity `issue_report_admin`, `userId` = owner). The submit route needed no change.
- New: `lib/business-os/issue-reports/issueReportHandling.ts`, `issueReportCustomerStatus` in `issueReportModel.ts`, `lib/repositories/AdminIssueReportsRepository.ts`, `lib/repositories/AdminAccountEmailsRepository.ts`, `lib/admin/issueReports/issueReportDetailView.ts` and `issueReportAdminRoute.ts`, the four admin handlers, `app/admin/issue-reports/*`, `app/api/business-os/issue-reports/mine/route.ts`, `IssueReportingAccessProvider`, `MyReportsSection`, the My reports flag and list, and their tests.
- **Bug fixed on the way (user side):** `readIssueReportingAccess` compared the email classifier's `{ kind }` object with the string `'usable'`, so `canEmailCopy` was always false and the form never promised the email copy; its test mock returned strings and hid it. Now `.kind === 'usable'`, mock corrected.
- Guards touched deliberately: `ownerAuditReads.guard` (the admin repository's audit read, with its reason), `layoutFolder.guard` registry, `AdminSidebar.nav`, `catalogue.test` readers, `eventAudience` count (263 / 96 bos), `AuditTrailRepository.test` owner NOT IN list, `IssueReportRepository` surface, `authAccountRepository.callers.guard` (the detail route and its test).
- SA-M1 and SA-M2 applied (§7.1, rollback A header). Migration files 20261162 and 20261163 are applied and unedited.

**2026-12-13, SA code review fixes.** CR-1: `set_category` refuses the same category only from `classified`; a reopened report can be re-sorted and resolved (new transition rows). CR-2: the delete prompt stores the reference, sends the DELETE with it, and keeps the dialog open with the error on failure (page render test). CR-3: access doc rows 129 to 133, the two writes in `adminGate.writes`. CR-4: the route passes an awaited `logAndFlush` as the service's audit, and the service now awaits its audit (service test). CR-5: risk K-8. CR-6: a malformed `?report=` shows the notice. CR-7: the list says "Could not read the email" when the lookup failed (`emailsRead`). CR-8: the category filter is built from the one list and map. CR-9: the My reports query is `z.object({}).strict()`. CR-10: the list query keeps its Zod types (no casts). CR-11: a page render test (deep link found, unknown and malformed; the delete after Resolve while re-reading; a failed delete; the 409 banner), a copy test over en, he and es (labels present, no em dash), the status route's audit-failure log asserted, `readIssueReportingAccess.test.ts` uses the real classifier. CR-12: E.1 and D-15 corrected. Suggestion taken: `Object.hasOwn` in `lastChangeSentence`. Not taken: keeping the last data on screen during a re-read.

**F.2, the requirement edits (for BA; the file is shared, not edited by Dev):**
1. Status and header lines: 2.4a, 3.1, 3.2 code complete 2026-12-13; migrations 20261162 and 20261163 applied 2026-12-13; awaiting QA.
2. 2.4a row: tick the built boxes; add the reporter name and email (Offir, D-25) and the deep link `/admin/issue-reports?report=R-…` (the U-10 second exception).
3. 3.1 row: tick; note `set_category` from submitted or in_review may keep the stored category (SA CR-1).
4. 3.2 row: tick; My reports is a row in a new Help group on the settings page (Offir X-8), behind `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED` with its pilot list.
5. §8 data model row for 3.1: applied 2026-12-13.
6. §13: the support email's "Open this report" link is in (D-21); `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` rows 129 to 133.
7. R-17 and R-19: closed once the admin side is deployed.
8. ADMIN_LAYOUT_STANDARD_REQUIREMENT.md §5.6 U-10: the second recorded exception (SA RC-7), citing this workplan.
9. Change History row for the above.

## SA Review Notes

**Reviewed by SA — 2026-12-11**
**Status:** ✅ Approved with conditions. Apply RC-1 to RC-11 in the workplan or during implementation. RC-1 and RC-2 must be settled before Phase A code lands in the working tree. No re-review of the workplan is needed. Code review checks each RC.

### Checked and confirmed

| Area | Result |
|---|---|
| Authz | Every handler in D-3 uses `requireAdmin` first; the page sits under `app/admin/layout.tsx`. Approved, subject to RC-1 |
| Tenant isolation | B-4 is right: report id, owner id and path come from a server read by reference, and `user_id` is never written. The compare-and-set matches `id` + owner `user_id` (`tenant-isolation-guard` Steps 2, 3, 6) |
| Migrations | Both have a pre-check, a checker that must read FAIL before apply, a rollback, a text test (one transaction, `lock_timeout`, pre-guards) and an LF line. Timing: RC-2. Rollback wording: RC-9 |
| Customer status mapping | D-17 is one pure function with `satisfies Record<IssueReportStatus, …>`, tested over every status and category. Meets RC-R9 |
| Deletion order | Verified in `issueReportScreenshotService.ts` lines 81-119: storage removed first, then the path is cleared (the flags reset and `screenshot_deleted_at` set), then the audit. A storage failure leaves the row untouched, so a retry works |
| Status and deletion are separate | D-15 and B-7: two requests, status first, and a failed delete never touches the status. Meets RC-R7 d |
| Signed URL | 300 s, minted only on `GET …/screenshot` after the gate, never logged or emailed (B-9, D-13). See RC-8 |
| Tests | §8 covers what CLAUDE.md asks for each route: happy path, 401/403, invalid input, plus 404/409. Every repository method has a unit test, with a source guard. QA does the manual check (§9) |
| AI | None. §16 is respected; no provider or LLM import anywhere in §6 |

### Required changes (RC)

1. **RC-1 (High): B-2, B-4, the page gate.** `requireAdminPage` in the layout can be skipped with a crafted `Next-Router-State-Tree` header (see ADMIN_IDENTIFICATION_AND_ACCESS.md, the "page guard can be bypassed" row). This is harmless only because every admin page is `'use client'` and gets no data from the server. `app/admin/issue-reports/page.tsx` must also be `'use client'`, with no server props and no server fetch (it reads `?report=` in the browser), and its page test must assert this as a source guard. Change B-2's "No other admin check anywhere" to say this. If it ever becomes a server component, it must call `requireAdminPage()` first.
2. **RC-2 (High): §7.1 timing against localhost.** Localhost runs against the live database. Once A.3 adds `category` and `status_changed_at` to `ISSUE_REPORT_COLUMNS` and the export, report submission (the insert's `.select`) and the export on localhost fail until migration A is live. A is additive: nullable columns, CHECKs that no current row can break, and nothing deployed names the new columns. So apply A (and B) **once SA has approved the migration text and DO's `## Environment changes`**, before A.3's column change goes into the folder; do not wait for code review. The alternative is to keep the constant unchanged until A is applied. DO must also state the order against 20261161: A is numbered after it but applied first. Confirm that neither A's checker nor its pre-guards depend on 20261161.
3. **RC-3 (Medium): D-9, a null category in the compare-and-set.** The supabase-js builder used here has no `IS NOT DISTINCT FROM`. Branch: `.is('category', null)` when `expected.category` is null, else `.eq('category', value)`. Test both. `set_category` to the category already stored is refused by `issueReportTransition` (no write, no audit, the same 400), and the pressed button is disabled.
4. **RC-4 (Medium): category values.** The stored values are `ISSUE_REPORT_CATEGORY_HINTS` (`bug`, `support`, `feature`); the words are Bug / Question / Idea. The Zod enum for `set_category`, migration A's CHECK and the label tables (admin chips, customer labels) must all derive from that one constant, with one `support → Question`, `feature → Idea` map. Pin it with a test.
5. **RC-5 (Medium): audit shape (Q-S2).** Option (a) for both events: entity `issue_report_admin`, `userId` = the owner, `actorId` = the admin, details as D-11. This is the same shape as `bos_queue_item` (jobs-queues action route, migration 20261035), and the test-account cleanup and account deletion then remove these rows with the account. Move `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` in `deleteIssueReportScreenshot` to this shape: `userId: ownerUserId`, `actorId: actorUserId`, and update its tests. Today it writes `userId` = the admin on the owner-visible `issue_report` type, which leaves the row behind after the owner's account is deleted and does not match CR-8's "entity the report".
6. **RC-6 (Medium): D-12, the actor's name.** Do not call `resolveAdminDisplayName` for other admins' ids. Its RLS-bypass justification covers only the signed-in admin's own id. Use `pickAdminDisplayName` with one batched profile read through a repository, keyed only on `actor_id`s taken from the audit rows (never from the request). Fallback: "the team".
7. **RC-7 (Medium): D-2, the deep link (Q-S1).** Approved, but it **extends** U-10. The recorded exception covers only `/admin/users`, and only when the row is on the loaded list; here the page fetches the report when it is not on the loaded list. F.2 must have BA add a second recorded exception to ADMIN_LAYOUT_STANDARD_REQUIREMENT.md §5.6 U-10, citing this workplan. The key must match `ISSUE_REPORT_REFERENCE_PATTERN` before any fetch; a bad or unknown key is removed and shows the standard not-found notice. The open row is never written back to the URL.
8. **RC-8 (Low): caching.** The detail and screenshot `GET` responses carry `Cache-Control: no-store`. The signed URL and the storage path never appear in logs or in the `details` of an error response. `expiresAt` comes from the server.
9. **RC-9 (Low): §7.2.** Rewrite the rollback line: rolling back **shows** `issue_report_admin` rows to owners again, so it is safe only before merge. The pre-guard compares with the latest owner-policy migration found at 0.2 (20261035 today). `ownerVisibility.test.ts` must treat migration B as the latest.
10. **RC-10 (Low): the awaited flush (D-11, D-14).** Wrap `flush()` on the status route and the screenshot DELETE route (added so "Screenshot deleted by {name}" shows at once) in try/catch, and log a failure. A flush that rejects still returns 200. Test both routes.
11. **RC-11 (Low): §1 wording.** B-5 and D-10 should list `set_category` from `submitted` as allowed and from `resolved` and `closed` as refused, so the transition table test and the requirement read the same way.

### Answers to Dev's questions

| # | Answer |
|---|---|
| Q-S1 | **Yes to both.** Table + `AdminDrawer` (OR-1, OR-6); a detail page is refused. `?report=` is read once, with the conditions in RC-7 |
| Q-S2 | **(a)**, with migration B. Move the screenshot-delete audit to the same shape (RC-5) |
| Q-S3 | **Yes**, compare on status **and** category, with RC-3's null handling. 0 rows → re-read → 404 if gone, else 409 |
| Q-S4 | **Provider approved.** Not really a new pattern: the layout already passes server-read values to client providers (`LanguageProvider initial`, `V2ThemeProvider customTokens`). Conditions: it carries only the access booleans; it defaults to all false; it has no setter; the GET route re-checks the flag (404). Record it under N-1 as "extends the layout's existing provider pattern". Placement as a Help row is fine, pending Offir's X-8 |
| Q-S5 | **No audit** for viewing. Log one info line with `adminUserId`, `reportId` and the outcome, without the URL |
| Q-S6 | **In `AdminIssueReportsRepository`** (one admin repository for the page). It filters by `entity_type` and `entity_id` and the two `action`s, selects only `actor_id, created_at, action, details`, and is limited to the newest row per action |
| Q-S7 | **Yes**, export `status_changed_at` with `category`; both describe the customer's own report. `closed_reason` stays excluded |

### Environment change plan
Not reviewed yet: there is no `## Environment changes` section. DO writes it under `env-change-protocol`, covering A, B, the 20261161 order (RC-2) and P-3/P-4, and SA reviews it before anything is pasted.

### Approval
[x] Workplan approved with conditions RC-1 to RC-11: proceed to implementation after RC-2's apply order is agreed with Offir

### SA Review — migrations A and B and DO plan — 2026-12-13

**Status:** ✅ Approved. Cleared to paste A (`20261162`) and then B (`20261163`), in one sitting, both before `20261161`. No change is required first. Two Low wording fixes may follow the paste (SA-M1, SA-M2).

**Evidence (read-only, run by the main session on the live database, 2026-12-13).** All results match DO's expected values:

| Check | Result |
|---|---|
| S-A | `column_count` 19, `new_columns_present` 0, `check_count` 13, `report_count` 3, `reports_the_new_check_would_refuse` 0, `submit_returns_the_row_type` 1 |
| S-B | One owner policy: `cmd` r, `for_public` true, `permissive` true, `no_with_check` true, USING = owner scope AND (NULL arm OR not one of the five 20261035 types), `policies_on_table` 2, `issue_report_admin_rows` 0. DO's risk that checker B rows 2 and 5 fail before and after does not occur |
| Pre-checks | A: 6 of 6 `ok`. B: 5 of 5 `ok` |
| Checkers before the paste | A: rows 1 to 6 `FAIL`, rows 7 and 8 `ok`. B: row 3 `FAIL`, the other four `ok`. Both checkers can fail |

**What SA checked**

| Area | Result |
|---|---|
| A paste safety | One `BEGIN`/`COMMIT`; `SET LOCAL lock_timeout = '5s'`; the table is locked before the pre-guard, so the "no classified, resolved or actioned row" fact cannot change before the CHECK is added; five pre-guards and four post-conditions, each `RAISE`, so a failure applies nothing; `NOTIFY pgrst` before `COMMIT`. ASCII only, LF, no `into` and no semicolon in a comment or literal; `.gitattributes` pins LF for both files and both rollbacks. The CHECKs are valid on the 3 live rows (`status` is NOT NULL, all `submitted`) |
| A against deployed code (`origin/main`) | Reads use the explicit 15-column `ISSUE_REPORT_COLUMNS` (P-A1 selects the same list). Submit calls `issue_report_submit` (plpgsql, `RETURNS SETOF public.issue_reports`, `RETURN QUERY SELECT report.*`). The result row type is looked up at call time and the query is re-planned after the ALTER, so the row gains two fields. The deployed `issueReportRowSchema` is a plain `z.object`, which drops them. Nothing on `main` names `category`, `status_changed_at` or `issue_report_admin`. Nothing deployed writes `classified` or `resolved`, so `issue_reports_category_required` cannot refuse a deployed insert. The same path already survived 20261160's four columns |
| B paste safety | One transaction, `lock_timeout`, a single `ALTER POLICY` by name, so it fails if the policy was renamed or dropped and cannot create a second policy. It has no in-file guard, which matches the owner-policy family (20261018, 20261035). Pre-check B row 3 is the guard, and it read `ok` today. No `NOTIFY pgrst` is needed: PostgREST does not cache policies, and Postgres evaluates RLS per query. If anything else is applied to `audit_trail` between the pre-check and the paste, re-run pre-check B first |
| B owner isolation | Not weakened. The new USING is the 20261035 expression plus one more literal inside the `NOT IN` list. It is strictly narrower: owner scope `auth.uid() = user_id` and the NULL arm are kept, the list has no NULL, and command, roles (PUBLIC), permissive and the absent WITH CHECK are unchanged. `service_role_bypass_rls` is not touched (checker row 5 keeps 2 policies). The text test pins a one-literal difference from 20261035 and no owner-policy migration in between |
| Order | A, then B, both before 20261161. Neither file, pre-check nor checker names anything from 20261161. 20261161 checks only that the key column `user_id` exists, and it deletes `issue_reports` and `audit_trail` rows whole, so it does not care about the new columns or the new entity type. A and B do not depend on each other. 20261161 keeps its own timing, with the deploy that pins its stamp (applied early, deletion refuses with `function_out_of_date`) |
| Rollback A | Valid. Same lock and lock timeout. A guard refuses if any row holds a `category` or `status_changed_at`. It drops both CHECKs and both columns, clears both comments (neither column had a comment before, so this is the exact before-state) and sends `NOTIFY pgrst`. The window in DO's Step 1 is the right one: no row holds the values, **and** no code in the folder or on production names the columns, because once A.3 is in the folder, rolling back breaks localhost submit and export with 42703 |
| Rollback B | Valid. It restores exactly the live S-B / 20261035 expression. DO's window is right: valid only while no `issue_report_admin` row exists, because rolling back shows those admin entries to their owners. After the first such write, roll forward |
| Probes | Checker A rows 1 to 6 and checker B row 3 can fail: they read `FAIL` today. P-A2 (a real submit after the apply) can fail on a refused insert, a row type that does not fit, or a stale schema cache. It is the decisive probe for A. P-A1 and P-B1 are "nothing broke" facts that this migration cannot make fail, so they are not proof of the change. That is acceptable because the checkers and P-A2 provide the proof |
| Lock behaviour | A upgrades its lock (SHARE ROW EXCLUSIVE, then ACCESS EXCLUSIVE). B's `ALTER POLICY` takes ACCESS EXCLUSIVE on the busy `audit_trail`. If either waits more than 5 s, it aborts with nothing applied. Then re-run the paste: do not run the rollback |

**Follow-ups (Low, do not block the paste)**

1. **SA-M1**: the rollback A header and §7.1 say "only before the admin side code merges". DO's Step 1 window is stricter and correct: also before A.3 names the columns in the folder. Align both texts to DO's wording.
2. **SA-M2**: §7.1 "Pre-guards (in file)" lists "the 20261160 columns exist", but the file does not check that. Today's S-A `column_count` 19 confirms they exist. Either correct the doc row or add the guard in a later file; **do not edit 20261162 after it is applied**.
3. Expected until A.5: `lib/audit/__tests__/ownerVisibility.test.ts` fails against the five-type registry once 20261163 is in the tree (already noted by Dev).
4. Optional, at A.5: a behavioural owner-visibility probe for `issue_report_admin` (the pattern of `scripts/probe-audit-owner-policy-migration.sql`: write as the owner, read, roll back) would turn P-B1 into a probe that can fail.

**Environment change plan:** ✅ Approved. Tiers are right (both steps are production, executed by the user), there is one change per step, the before-state is S-A and S-B, the order against the deploy is before merge and before A.3, each rollback window is stated, and the tracked text names environments by role only, with no ids or key prefixes. Record the paste time (UTC), the checkers' all-`ok` output and P-A2 / P-B1 in each step's Evidence row.

### SA Code Review — 2026-12-13

**Code Review by SA — 2026-12-13**
**Status:** 🔄 Fix Required. Two code bugs (CR-1, CR-2) and the access doc rows (CR-3) must be fixed before QA. Everything else is approved or can follow. Reviewed by reading only: no tsc, Jest or build was run.

**Scope.** Only the §6 files, and only the admin-side hunks of shared files: the four admin handlers and `issueReportAdminRoute.ts` / `issueReportDetailView.ts`, `AdminIssueReportsRepository`, `AdminAccountEmailsRepository`, `issueReportHandling.ts`, `issueReportCustomerStatus`, the page and its components, the sidebar and layout-guard hunks, the My reports flag / provider / route / section, the `canEmailCopy` fix, the email link, the audit registry and `deleteIssueReportScreenshot`, and the tests for all of these.

#### Checked and confirmed

| Check | Result |
|---|---|
| RC-1 | ✅ `page.tsx` is `'use client'`, takes no props and does no server fetch. The source guard pins this, checks that every `fetch` goes to `/api/admin/issue-reports`, and finds no server-only import in the page's files |
| `requireAdmin` first | ✅ In all five handlers, `requireAdmin` is the first statement after the correlation-id lines (the house pattern, as in `jobs-queues`). Nothing is read before it, and the tests show 401 and 403 with nothing read or written |
| Cross-account reads | ✅ Every method has `…AllAccounts` in its name and takes `AdminReadContext` first, and refuses without it. Columns are explicit; `screenshot_path` is turned into a yes or no and never leaves the repository. Source guards limit both repositories to `app/api/admin/**` |
| Tenant isolation | ✅ The report id and owner id always come from the read by reference. The update matches `id` + owner `user_id` + status + category and never writes `user_id`. The outbox read is scoped by report and owner |
| RC-3 | ✅ `.is('category', null)` when the expected category is null, otherwise `.eq`, using `count: 'exact'`. Both branches are tested. 0 rows means a re-read, then 404 or 409 |
| RC-4 | ✅ The Zod enums, the word map and the label tables come from `ISSUE_REPORT_CATEGORY_HINTS`, except the filter list (CR-8) |
| RC-5 | ✅ Both events use entity `issue_report_admin`, `userId` = the owner and `actorId` = the admin. `'operator'` is set in `ownerVisibility.ts`; audience is `'bos'` |
| RC-6 | ✅ One batched `findAdminNamesByIds`, keyed only on the owner id and `actor_id`s from the audit rows, through `pickAdminDisplayName`. `resolveAdminDisplayName` is not used. Fallback is "the team" |
| RC-7 | ✅ The key is checked against the pattern before any fetch, is page-only, and is removed by the hook. An unknown key closes the drawer and shows the notice. The open row is never written back. The U-10 second exception is recorded. A malformed key shows no notice: see CR-6 |
| RC-8 | ✅ `no-store` on the detail, screenshot, status, list and error responses. The signed URL is never logged and never put in an error body. `expiresAt` comes from the server |
| RC-10 | ✅ The status route uses `logAndFlush` inside try/catch, and the DELETE route uses a try/catch flush. Both are tested. See CR-4 for how fragile the DELETE flush is |
| Deletion order | ✅ The order is storage, then the path, then the audit, in `issueReportScreenshotService.ts` lines 84-121. The status change and the deletion are separate requests, and the delete prompt opens only after a 200 |
| Signed URL | ✅ Capped at 300 s in the repository. Viewing is logged with ids and the outcome only, and is not audited (Q-S5) |
| Logs | ✅ No names, emails, messages, URLs or paths are logged. The list route test checks this. No `console.*` in any touched file |
| Customer status | ✅ `issueReportCustomerStatus` is one function, `satisfies Record<IssueReportStatus, …>`, tested over every status and category. The keys exist in en, he and es |
| `canEmailCopy` fix | ✅ Correct: `.kind === 'usable'` |
| Error format, Zod | ✅ The CLAUDE.md shape, with `details` only in development. Strict Zod on the list query and on the status body (a discriminated union; `actioned` is in no action enum) |
| Admin layout standard | ✅ Header, filter bar, states, table and page-level drawer. Registered in the C-14 registry and the sidebar (Monitor) |

#### Code Review Comments

1. **CR-1 — `lib/business-os/issue-reports/issueReportHandling.ts:70` — High (must fix). A reopened report with a category can never be resolved directly.** Reopen moves the report to `in_review` and keeps its category (for example `bug`). From there, Resolve is refused (`in_review → resolved`). Pressing **Bug** is refused as `same_category`, and the page disables that button. The only ways out are to set a different category and then switch back (two audited changes), or to close it. RC-3's "different category only" was meant for `classified → classified`. **Fix:** return `same_category` only when `current.status === 'classified'`. From `submitted` or `in_review`, setting the stored category is a real move (to `classified`) and must be allowed. Add rows to the transition test for `in_review` + the same category → `classified`, and keep `classified` + the same category → `same_category`. The test table only uses `category: null` for `in_review`, which is why this was missed.
2. **CR-2 — `app/admin/issue-reports/page.tsx:228-238` — Medium (must fix). "Delete the screenshot?" after Resolve or Close can silently do nothing.** After a 200, `sendMove` bumps `detailVersion`. `useDrawerResource` returns `LOADING`, so `report` becomes `null` while the re-read runs, and the delete prompt opens at that same moment. If the admin clicks Delete before the re-read lands (or if the re-read fails), `deleteScreenshot` returns at `if (!report) return true`. The dialog closes, nothing is deleted, and no error is shown. **Fix:** store the reference in `DeleteAsk` when the prompt opens, and send the DELETE with that stored value instead of reading `report` at confirm time. Add a test of the flow: resolve, then confirm Delete while the detail is loading, and the DELETE must still be sent.
3. **CR-3 — `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` — Medium (must fix before commit). B.7 is not done.** The doc has no rows for the five new handlers (list, detail, screenshot GET and DELETE, status) and the coverage counts are unchanged. CLAUDE.md names this doc as the source of truth for admin coverage.
4. **CR-4 — `app/api/admin/issue-reports/[reference]/screenshot/route.ts:117` with `issueReportScreenshotService.ts:108` — Medium (should fix).** The service calls `audit(...)` without awaiting it, and `AuditTrailService.log` queues the entry only after `await buildLogEntry`. So the route's `flush()` works only if that microtask happens to run before the route resumes. It also gets no protection from `isFlushing` (the early return `boundedAuditFlush.ts` describes). If it loses the race, the queue is empty when the flush runs, the drawer shows "deleted by the team", and on a serverless instance that freezes the row can be lost. The RC-10 test mocks `flush`, so it cannot catch this. **Fix:** pass `deps.audit` from the route as an awaited `logAndFlush` (the same call the status route uses), or have the service return the audit promise for the route to await.
5. **CR-5 — `lib/repositories/AdminAccountEmailsRepository.ts:57-73` — Medium (follow-up, not blocking).** It is admin-only (guarded), and it returns and logs only the ids asked for. It does not scale, though: any reporter outside the first 1,000 auth users, or an id that no longer exists, makes it page through every account on every list load. That is up to 50 requests of 1,000 full user objects each. Past 50,000 accounts it quietly returns no email ("No email on record"). Fine at today's size. **Follow-up before growth:** a `service_role`-only SECURITY DEFINER RPC `(ids uuid[]) → (id, email)` (needs a migration and DO), or a bounded parallel `getUserById` for the at most 50 distinct owners on a page. Record this under §12 Risks.
6. **CR-6 — `app/admin/issue-reports/issueReportsFilters.ts:38` / `page.tsx:145` — Low.** A malformed `?report=` is stripped by the hook and never fetched, which is correct, but no notice is shown. RC-7 and the U-10 text both say "a bad or unknown key is removed and the standard not-found notice shows". Either show `DEEP_LINK_NOT_FOUND` when the raw key was present but invalid, or change the U-10 wording.
7. **CR-7 — `app/api/admin/issue-reports/route.ts:112-118` — Low.** When the email lookup fails, the list shows "No email on record" for every row, which states something that is not known. The drawer already says "Could not read the email" in this case. Do the same in the list (for example, return an `emailsRead: false` flag).
8. **CR-8 — `app/admin/issue-reports/issueReportsFilters.ts:19,54` — Low (RC-4).** `ISSUE_REPORT_CATEGORY_FILTERS` and `CATEGORY_FILTER_WORDS` list `bug`, `support` and `feature` by hand. Build them from `ISSUE_REPORT_CATEGORY_HINTS` and `ISSUE_REPORT_CATEGORY_WORDS`, so a new category cannot be missed in the filter.
9. **CR-9 — `app/api/business-os/issue-reports/mine/route.ts:65` — Low (rule 2).** The "takes no query" check is written by hand. Use `z.object({}).strict()` over the search params, like the admin list route.
10. **CR-10 — `app/api/admin/issue-reports/route.ts:48,85-90` — Low (TypeScript).** `as [string, ...string[]]` followed by `parsed.data as {…}` throws away the Zod types. Use `z.enum(['all', 'none', ...ISSUE_REPORT_CATEGORY_HINTS] as const)` or `z.union` so the casts go.
11. **CR-11 — Tests — Low.** (a) No behavioural test of the page itself: the deep-link 404 notice, the D-15 prompt (see CR-2) and the 409 banner. The B.5 task asked for a deep-link test. (b) The §8 row "each label id exists in en / he / es; no em dash" has no test; the keys are present today. (c) The RC-10 status test does not check that the failure is logged. (d) `readIssueReportingAccess.test.ts` still mocks `issueReportAccountEmailState`, which is a pure function. Mocking it is how the `{ kind }` bug was hidden, so use the real one.
12. **CR-12 — Docs — Low.** E.1 names `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_TEST_ACCOUNTS`, but the code, `.env.example`, the catalogue and FEATURE_FLAGS.md use `…_PILOT_ACCOUNTS`. Correct E.1. D-15 says a failed delete "shows an error in the prompt", but the dialog closes and the error shows on the screenshot card. That is acceptable: record it as built.

#### Optimisation Suggestions
- Every move or delete swaps the whole drawer for "Loading" and remounts the screenshot card, which mints a new signed URL. Showing the last good data while the re-read runs, or applying the status response straight away as D.3 describes, would remove the flicker and the extra signing.
- `lastChangeSentence` checks `in` against plain objects (`'constructor' in …` is true). Use `Object.hasOwn`. The value comes from the server, so this is cosmetic.

#### Code Approved for QA: No
Fix CR-1 and CR-2 (with their tests) and CR-3, then QA can start without another SA pass. CR-4 should be fixed in the same pass. CR-5 to CR-12 can follow.

### SA Code Re-review — 2026-12-13

**Status:** ✅ Code Approved. Cleared for QA. Reviewed by reading only: no tsc, Jest or build was run. Dev reports the changed suites pass when run by path.

| Item | Result |
|---|---|
| CR-1 | ✅ `issueReportHandling.ts`: the same-category refusal now applies only when the report is `classified`. New tests: reopen, then set the same category, then resolve; `in_review` and `submitted` with the same category move to `classified`; `classified` with the same category is still refused. The page's buttons come from the same function, so the pressed category button is enabled again on a reopened report |
| CR-2 | ✅ `page.tsx`: `DeleteAsk` stores the reference when the prompt opens, and the DELETE is sent with that stored value. A failed delete returns `false`, so the dialog stays open with `delete-dialog-error`. The new render test answers the re-read with a promise that never resolves and still expects the DELETE to be sent, so it would have failed on the old code. A second test covers the failed delete |
| CR-3 | ✅ `ADMIN_IDENTIFICATION_AND_ACCESS.md` has rows 129 to 133 for the five handlers, plus a Change History row. `adminGate.writes.test.ts` adds status POST and screenshot DELETE, and its count goes from 67 to 69 with the arithmetic written out |
| CR-4 | ✅ The service now awaits its audit call, with catch and a sync guard, so it still never throws. The DELETE route passes an awaited, bounded `logAndFlush` as `deps.audit` and no longer calls a separate flush. Callers that use the default audit only queue, as before |
| CR-5 | ✅ Recorded as risk K-8 (§12) |
| CR-6 to CR-12 | ✅ A malformed key shows the notice, read once and never fetched (tested). The list sends `emailsRead`, and the table shows "Could not read the email" when it is false. The category filter list and words are built from `ISSUE_REPORT_CATEGORY_HINTS` and `ISSUE_REPORT_CATEGORY_WORDS`. My reports uses `z.object({}).strict()`. The list query has no casts. Tests and docs are as Dev lists them |

**Regressions checked:** none found in the touched files. The page's new `useSearchParams` reads only the one-shot key, once, and does not write the URL, so the source guard and hook ownership hold. `issueReportsFilters.ts` now imports `issueReportHandling`, which is pure and safe on the client. The page passes `emailsRead` to the table, and treating a missing flag as "read" keeps older responses working.

**Still open (not SA's):** F.2 (BA requirement edits), QA (§9), then the user sees the diff. The optimisation of keeping the last data on screen during a re-read was declined; that is acceptable.

#### Code Approved for QA: Yes

---

## QA Testing Report

### QA Report — 2026-12-13

**QA — 2026-12-13**
**Test mode:** full (Jest), plus the manual list below for Offir
**Strategy used:** A and B for code: Jest unit, route and render tests with mocked seams, guards and migration text tests. D for the browser and the live data: a manual check on localhost.
**Focus:** all. Admin side, plus a regression run of the user side, because shared user-side files were edited.
**Skipped:**
- Build and tsc: Offir's rule.
- The full suite: Offir's rule.
- `test:bos-entitlements`: no admin-side file imports `lib/business-os/entitlements`.
- Database writes: Offir's rule.

**Input source:** the coordinator's brief and the SA Code Re-review list.

#### What ran (Jest, by explicit path, no network)

| Run | Paths | Suites | Tests | Failed |
|---|---|---|---|---|
| Admin side | Code and route tests: `app/admin/issue-reports`, `app/api/admin/issue-reports`, `app/api/business-os/issue-reports` (incl. `mine`), `lib/admin/issueReports` | 54 passed | 2,209 | **0** |
| | Repositories: `AdminIssueReportsRepository`, `AdminAccountEmailsRepository`, `AuditTrailRepository`, `authAccountRepository.callers.guard` | | | |
| | Admin gates and layout: `AdminSidebar.nav`, `layoutFolder.guard` (C-14), `adminGate.writes`, `admin-authz-surface.guard` | | | |
| | `lib/audit/__tests__` (incl. `ownerVisibility`, `ownerAuditReads.guard`, `eventAudience`) and `lib/business-os/data-export/__tests__` | | | |
| | Flags and catalogue: `featureFlags`, `catalogue`, `catalogueDrift.guard` | | | |
| | Migration text tests: 20261162 (`issue-report-manual-handling`) and 20261163 (`audit-owner-policy-hides-issue-report-admin`) | | | |
| User side, re-run | The same set as the user-side QA run 1, plus `mine` and the new `issueReportHandling` and `issueReportMyReportsCopy` | 47 passed | 1,336 | **0** |

The Jest cache was cleared afterwards.

#### Test Coverage

| Area (§8) | Result |
|---|---|
| Transition table incl. CR-1 (reopen, same category, resolve) | ✅ Pass |
| Customer label, every status × category; keys in en / he / es; no em dash | ✅ Pass |
| Admin repository (context required, explicit columns, conditional update, source guard), signed URL ≤ 300 s | ✅ Pass |
| List, detail, screenshot GET / DELETE, status POST: 200, 401, 403, 400, 404, 409, no URL or PII in logs, audit flush (CR-4) | ✅ Pass |
| `GET /api/business-os/issue-reports/mine`: flag, 401, off-list, five fields, `user_id` scope, strict query | ✅ Pass |
| Admin page render: CR-2 delete while the detail is loading, failed delete, deep-link notice (CR-6), 409 banner | ✅ Pass |
| Sidebar, C-14 registry, write-gate count 69, authz surface | ✅ Pass |
| Owner visibility registry equals the 20261163 list | ✅ Pass |
| Support email link row, drain passes the URL | ✅ Pass |
| My reports drawer render (§8 row: no read until opened, ellipsis, empty and error states, reference LTR in Hebrew) | ⚠️ **No render test exists** for `MyReportsSection.tsx`. Only the copy keys are tested. Covered by manual steps 20 to 22 |
| `IssueReportingAccessProvider` defaults closed (§8 "Access / provider") | ⚠️ No direct test. The access flags are tested in `readIssueReportingAccess` |

#### Issues Found

**Bugs:** none.

**Edge cases (nice to fix):**
1. Test gap (Low): there is no render test for `components/business-os/settings/MyReportsSection.tsx` or `IssueReportingAccessProvider.tsx`, although both are §8 rows. Manual steps 20 to 22 cover them for now.

#### Manual check list for Offir (localhost, live database)

Before you start:
- Use your admin account and a test owner account in a second browser.
- Set `BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED=true`. The test owner must be on any `…_PILOT_ACCOUNTS` list that is set.
- Submit two reports from the test owner first: one with a picture and a chip, one without a picture.

| # | Do | Expect |
|---|---|---|
| 1 | Admin sidebar, Monitor group | "Issue reports" sits after "Scheduled jobs & queues" and opens `/admin/issue-reports` |
| 2 | As the owner (not admin), go to `/admin/issue-reports` | The standard admin redirect, with nothing shown |
| 3 | Look at the list | Newest first. Each row shows the reference, Received (UTC), the reporting user's **name and email**, "What they wrote", Category, Status and the picture mark. The header shows "{n} waiting for a person" |
| 4 | Filters: Status (Waiting for a person, New …), Category (Bug, Question, Idea, Not set), Picture (Holds a picture), then Clear and Refresh | The rows narrow correctly and the URL updates. Clear resets. "No reports match these filters." shows when nothing matches |
| 5 | Open a report | Drawer header: reference, status chip, account short id (full id on hover), email, time in UTC. "They picked: …", the message, "Where and on what" (Page, Area, Environment, App version, Browser, Language, Time zone, Plan, removed items), errors and failed requests with correlation IDs, "Emails sent" lines |
| 6 | The screenshot card | The picture loads. The caption matches what was chosen (hide on or off, circled) and ends "Shown through a private link that expires in 5 minutes." DevTools: the image URL is a signed Supabase URL |
| 7 | Wait more than 5 minutes with the drawer open, or reload the image | "The private link expired." and "Show again". Show again loads a fresh link |
| 8 | Report without a picture | "No screenshot attached." |
| 9 | Handle it: **Start review** | Status becomes In review. Last-change line reads "Set to In review by {your name}, {when}." |
| 10 | Press **Bug** | Status becomes Sorted. Line reads "Marked Bug by {name}, …". Pressing Question corrects it |
| 11 | **Mark resolved** on the picture report, then press **Delete** in the prompt | Resolved. The prompt says "Delete the screenshot?" and "The report is Resolved…". After Delete, the picture card shows "Screenshot deleted by {name}, {when}." |
| 12 | **Reopen**, then **Mark resolved** (CR-1) | Reopen goes to In review and keeps the category. Resolve now works straight away. If you press the same category button first, it is enabled and moves to Sorted |
| 13 | On the second report: **Close**, choose "Duplicate", then Close report | Closed. Line reads "Closed as Duplicate by {name}, …". No delete prompt when there is no picture |
| 14 | Open the same report in two admin tabs and change it in one, then the other | The second tab shows "Someone else changed this report. Reload to see the latest." and nothing is overwritten |
| 15 | Delete screenshot at any time, on a new picture report still New | "Delete this screenshot? It can't be brought back." Delete gives "Screenshot deleted by {name}, {when}." A second attempt is a no-op |
| 16 | **Reply by email** | Your mail app opens to the reporter's email, with the subject exactly the reference `R-XXXXXXXX` |
| 17 | `/admin/issue-reports?report=R-XXXXXXXX` (real), then `?report=bad` | The real one opens that drawer and the key leaves the URL. A bad one shows the not-found notice |
| 18 | Drain a new report's support email (Drain now on `/admin/jobs-queues` after a 5-minute mark) | The email has "Open this report". The link opens this page with that report's drawer |
| 19 | Admin Audit trail page | `BOS_ISSUE_REPORT_STATUS_CHANGED` and `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` rows for each step above |
| 20 | As the owner: Settings › Help › **My reports** | The drawer lists both reports: reference, date, one-line message, Status. Status words: "In review: handled as a bug", "Resolved", "Closed". Footer: "We don't promise dates here." |
| 21 | Switch the owner to Hebrew and open My reports | Right to left. The reference reads left to right. Hebrew status words |
| 22 | Owner with no reports (or a fresh account) | "You haven't reported anything yet." With the flag off, there is no Help row |
| 23 | As the owner, open the activity log | **No** status-change or screenshot-deleted entries from the admin |
| 24 | Read-only SQL for the two references: `select reference, status, category, closed_reason, status_changed_at, screenshot_path, screenshot_deleted_at from issue_reports where reference in ('R-…','R-…');` | Status and category match what you did. `status_changed_at` is set to your last change. `closed_reason = 'duplicate'` only on the closed one. On a deleted picture: `screenshot_path` is null and `screenshot_deleted_at` is set |
| 25 | `select action, entity_type, user_id, actor_id, details, created_at from audit_trail where entity_type = 'issue_report_admin' order by created_at desc limit 20;` | One row per change. `user_id` is the **owner** and `actor_id` is **you**. `details` holds only reference, from, to, category and reason (plus the reference on deletes). No message text, email or URL |

#### Final Status
- [x] All automated checks pass (3,545 tests, 0 failed). **Ready for Offir's manual check.** Commit can follow once the 25 steps pass and Offir has seen the diff.
- [ ] Issues found: none blocking. One low test gap (My reports and provider render tests).

---

## Commit Info

*(RM populates this section. Offir commits the whole support feature at once; shared files in §6 need partial staging.)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Dev workplan for the admin side (2.4a, 3.1, 3.2) as one side in seven phases (Setup, A to F), 37 tasks. Page placed in the Monitor section at `/admin/issue-reports` (Offir). Two migrations planned, none applied; awaiting SA review |
| 2026-12-11 | SA workplan review | Approved with conditions RC-1 to RC-11; Q-S1 to Q-S7 answered (Q-S2: option a, screenshot-delete audit moves to the same shape) |
| 2026-12-13 | RC-1 to RC-11 folded; Offir's answers recorded; Phase A migration text written | §1a O-1 to O-6; B-2, B-5, D-2, D-9, D-11, D-12, D-23, D-24, N-1, §7.0 to §7.2, P-1, A.1, A.2, A.2a, A.5 amended. Migrations 20261162 and 20261163 written, not applied. Stopped for DO and SA (RC-2) |
| 2026-12-13 | DO: Environment changes | Plan for 20261162 then 20261163, both before 20261161: snapshots, pre-checks, checkers, rollbacks with their validity, probes P-A1, P-A2, P-B1, and the state between apply and deploy. Snapshot and checks not run yet (no SQL tool in that DO run); awaiting SA review |
| 2026-12-13 | SA review: migrations A and B and DO plan | Approved: cleared to paste 20261162, then 20261163, both before 20261161. Live read-only evidence (S-A, S-B, pre-checks, checkers' FAIL-before) recorded. Low follow-ups SA-M1 (rollback A window wording) and SA-M2 (§7.1 pre-guard row) |
| 2026-12-13 | Applied; after-apply edits; Phases B to E built | DO section records the apply (checker A 8 of 8, checker B 5 of 5). SA-M1, SA-M2 applied. Reporter name and email added at Offir's request (D-25, X-12). `canEmailCopy` bug fixed. Tests run by path, green |
| 2026-12-13 | SA code review | Fix Required: CR-1 (a reopened report with a category cannot be resolved), CR-2 (the delete-after-status prompt can do nothing while the drawer re-reads), CR-3 (B.7 access doc rows) must be fixed before QA; CR-4 (DELETE audit flush race) should be fixed too; CR-5 to CR-12 are follow-ups or Low |
| 2026-12-13 | SA code re-review | Code Approved, cleared for QA: CR-1 to CR-4 fixed and tested, CR-5 recorded as K-8, CR-6 to CR-12 done; no regressions found |
| 2026-12-13 | QA report | Jest by explicit path: admin side 2,209 tests, user-side re-run 1,336 tests, 0 failed. No defects; one low test gap (no render test for My reports or the access provider). 25-step manual list for Offir on localhost. Ready for the manual check |
