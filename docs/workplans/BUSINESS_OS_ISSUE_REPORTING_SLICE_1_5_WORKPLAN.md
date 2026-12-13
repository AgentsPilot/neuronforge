# Workplan: Business OS Issue Reporting — User side: slices 1.5, 2.1–2.3, 2.4b, 2.4c

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md): slices **1.5, 2.1, 2.2, 2.3, 2.4b, 2.4c** (§8), §1.2, §4, §6, §9, §15, and the "SA Requirement Review — 2026-12-11" (RC-1 to RC-13, OQ-S13 to OQ-S19, G-1 to G-17)
**Mockup:** Offir's approved design of 2026-12-11 (`Main.dc.html`, scratchpad copy). Its coloured status tags are annotations and are not built
**Previous slices:** [1.1](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md), [1.2](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md), [1.3](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md), [1.3d](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3D_WORKPLAN.md), [1.4](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_4_WORKPLAN.md) (all merged)
**Branch:** Offir's go-ahead (2026-12-11): build in the main workspace on the **current branch** (`fix/chat-coverage-batch`), no new branch, no stash, no commit; Offir commits once the support feature is finalised. The folder holds other uncommitted work: edits here are additive only, and shared files are listed in "Files touched" for partial staging
**Date:** 2026-12-11
**Status:** User side code complete (2026-12-11): Setup, A to I. SA approved modern-screenshot 4.7.0 (Phase E ruling). Nothing run (no tsc, jest or build), nothing applied, nothing committed. Awaiting SA code review, then QA on localhost
**Delivery:** three PRs merged in order, same day (SA Q-S11; requirement RC-R1): PR-1 = Setup, A, B, C, D, I + migration 1; PR-2 = F + migration 2 + the cleanup regeneration (RC-2); PR-3 = the Phase E result, G, H. Offir bundled the user side into these three PRs against the one-slice delivery rule; **Offir: no Barak sign-off per PR** (2026-12-11). One commit per PR (ship drill)

## Overview

Offir asked for the whole business-owner side in one go. This workplan covers everything the owner sees and everything needed to make it work end to end: the "Report an issue" button and drawer (1.5), the technical context the app attaches (2.1, 2.2), the "Details we'll attach" list with Remove / Add back (2.3), the automatic screenshot with fail-closed hiding, remove and retake (2.4b), and "Circle the problem" (2.4c). The admin page (2.4a) and "My reports" (3.6) are out of scope; they are the admin side, next.

Tasks are grouped into ten phases, shipped as three PRs (§4.0). One combined test plan and one QA check close it. **SA's RC-1 to RC-14 and its answers to Q-S1 to Q-S15 are folded in** (see [RC fold-in](#rc-fold-in-sa-workplan-review-2026-12-11)); the support email stays slim (Offir: no captured context in it, B-21). The screenshot stays behind its own flag, off by default, and off on Production until the privacy policy is confirmed (D-4); that is the only release prerequisite (Offir 2026-12-11 dropped the RC-R2 wait for the admin page). **Retention (Offir, 2026-12-11):** no background job deletes screenshots; they are kept until an admin deletes one. This workplan builds the clean delete-by-report-id the admin side will call (task F.8).

---

## Table of Contents

1. [Scope and Binding Decisions](#1-scope-and-binding-decisions)
2. [Analysis Summary (facts checked)](#2-analysis-summary-facts-checked)
3. [Design Choices](#3-design-choices)
4. [Phases and Task List](#4-phases-and-task-list)
5. [On-screen Copy](#5-on-screen-copy)
   - [5a. Mockup Parity](#5a-mockup-parity-binding-spec-offir-2026-12-11) · [5b. Deviations from the mockup](#5b-deviations-from-the-mockup-for-offir-to-accept-or-reject)
6. [Files to Create / Modify](#6-files-to-create--modify)
7. [Test Plan](#7-test-plan)
8. [QA Manual Check](#8-qa-manual-check)
9. [New Patterns (CLAUDE.md rule 7)](#9-new-patterns-claudemd-rule-7)
10. [Release Prerequisites](#10-release-prerequisites)
11. [Risks](#11-risks)
12. [Open Questions](#12-open-questions)
13. [SA Review Notes](#sa-review-notes)
14. [QA Testing Report](#qa-testing-report)
15. [Commit Info](#commit-info)
16. [Change History](#change-history)

---

## 1. Scope and Binding Decisions

**In scope:** slices 1.5, 2.1, 2.2, 2.3, 2.4b (server half and browser half as two phases, D-2), 2.4c, and the 2.5 retention purge **for captured context only** as a separable last phase (Phase I, see Q-S10). Screenshots have no automatic retention (B-20).
**Out of scope:** the admin report page and its signed-URL viewer (2.4a), "My reports" (3.6), the optional correlation-id middleware (2.0), AI triage (M3), actions (M4), a keyboard drawing tool (OQ-S17), crop.

| # | Decision | Source |
|---|---|---|
| B-1 | Drawer = `components/ui/sheet`, side `isRTL ? 'left' : 'right'` with `dir` on the content (the `SettingsDrawer` / `CreditHistoryPanel` expression), wrapped in a `createLazyDialog` entry in `lazyDialogs.tsx`. No API request on open | RC-1, OQ-S19 (a), G-9 |
| B-2 | Every flag and its pilot allow-list is evaluated on the server (layout) and passed to the header as props. No `NEXT_PUBLIC_` reader. The screenshot works only when the M1 flag is on too | RC-2, CR-14 |
| B-3 | The 429 body gains `window: 'hourly' \| 'daily'` (same `code`); the form picks the banner from it, never from `retryAfterSeconds` | RC-3, G-7 |
| B-4 | Message rule from `issueReportModel.ts`: `ISSUE_REPORT_MESSAGE_MIN_LENGTH` (10) code points after trimming; chips from `ISSUE_REPORT_CATEGORY_HINTS` | 1.5 row |
| B-5 | App version is stamped on the server (`appVersionOf(currentAppVersionSource())`), never sent from the browser. Timezone from `user_preferences.timezone`; NULL shown as "not set". Plan read on the server | 2.1 row, OQ-S9 |
| B-6 | One read-only `fetch` observer plus `error` / `unhandledrejection` listeners, installed once by the layout behind the M2 flag; at most 10 entries per kind; never bodies, headers or query strings; returns the same `Response`; no `await` on success | 2.2 row, SR-18, OQ-S4 |
| B-7 | **Fail-closed hiding (D-1, recorded as decided by Offir 2026-12-11).** With hiding on, every text run, image, canvas and video in the hidden area is a solid box, except elements carrying the safe-to-show marking. Nothing is decided from rendered text | RC-4, OQ-S14, OQ-S18 |
| B-8 | Capture library chosen by a time-boxed trial of at most two candidates (`html2canvas` rejected, `getDisplayMedia` rejected), added as a direct pinned dependency | RC-5, OQ-S13 |
| B-9 | Capture code is its own chunk, dynamically imported on open with the flag on; never in the drawer chunk or first load. Guard test | RC-6, SG-16 |
| B-10 | No request to any other origin, and no request at all for images or frames; frames, videos and other-origin images come out blank. Our already-loaded fonts may be read from cache | RC-7, SG-7 |
| B-11 | JPEG only, longest side at most 1,600 CSS px at scale 1, at most 1 MB, one retry at lower quality, then no picture. Two requests: report first, picture second | OQ-S15 |
| B-12 | Upload route `POST /api/business-os/issue-reports/[reference]/screenshot`: own report only, created within 15 minutes, no picture yet, one per report, magic bytes `FF D8 FF`, size and dimension cap, flag off → 404 | RC-8 |
| B-13 | Private bucket, no storage policy for `authenticated` or `anon`; purge descriptor and export classification in the same change | RC-9, CR-19 |
| B-14 | 2-second wall-clock budget from the tap; past it, the drawer opens without a picture and offers "Take it again"; a late result is dropped | OQ-S16, SG-15 |
| B-15 | Capture first, then open the drawer; the clone also drops portals, overlays and the "Taking a picture" layer | OQ-S19 (a), SG-8 |
| B-16 | Drawing: pointer events (mouse, pen, touch), Undo / Clear, strokes baked into the uploaded JPEG. No keyboard drawing tool | 2.4c row, OQ-S17 |
| B-17 | Removed-item keys: a closed Zod enum of the six keys, unique, at most six, sent in `context`. Screenshot flags `hidden`, `drawn`: two booleans sent with the picture, stored with it, cleared with it | OQ-S19 (b) |
| B-18 | Spanish: the acknowledgement email is English for Spanish accounts (1.4 Q-B2). UI strings exist in all three dictionaries; Spanish strings are drafts for native review | 1.4 Q-B2 |
| B-20 | **Screenshots are kept until an admin deletes them; no background job deletes them.** The storage layer offers one clean delete by report id (object first, then path and flags nulled, audited) for the admin side to call. The admin screen that asks to delete on resolve or close is admin side | Offir, 2026-12-11; supersedes RC-13's tie to 2.5 and §4.5's screenshot row (SA to confirm, Q-S15) |
| B-21 | **Slim support email (Offir, 2026-12-11).** The captured context (browser and device, errors, failed requests, plan, time zone) is **not** added to the support email. The email keeps what it has (reference, message, category hint, page, time and the existing 1.3 fields) plus a link to the admin report page. The context lives only in `issue_reports.context`, deleted after 90 days (requirement RC-R6 resolved this way) | Offir; supersedes the 2.1 row's "Shown in the support email" |
| B-21a | **Support email fields checked (Offir, 2026-12-11):** the slim email keeps reference, message, category hint, page, time, account ID, account email, area and environment. Every one is already captured and stored: reference, message, `category_hint`, `page`, `area`, `environment` and `created_at` are columns of `issue_reports` written by the submit route since 1.2b; account ID is the row's `user_id`; account email is read live at send time from the auth record (`findUserIdentity`, 1.3c) and never stored on the report. **No capture was missing; nothing added.** No browser, error, plan or time zone context goes in the email | Offir |
| B-22 | **Toggle label (Offir, 2026-12-11):** "Hide my details". Sub-line while on: "Only the page layout shows. Turn this off to show what's on the page." While off: "The picture shows the page as you see it." | Offir; answers Q-S12 |
| B-19 | No em dash in any user-facing string; references and IDs isolated left to right inside Hebrew | §9, D-UI-8 |

---

## 2. Analysis Summary (facts checked)

Checked on the working tree against `origin/main` `d8ac81ce`, 2026-12-11.

| # | Fact | Where |
|---|---|---|
| F-1 | `isIssueReportingEnabled()` reads `BUSINESS_OS_ISSUE_REPORTING_ENABLED`; only the submit route calls it. No pilot allow-list exists yet (1.2 RC-4 left it to 1.5) | `lib/utils/featureFlags.ts:261` |
| F-2 | The route's 429 body is `{ success, code: 'issue_report_rate_limited', error, retryAfterSeconds }`; the window is in a local variable and only logged | `app/api/business-os/issue-reports/route.ts:121-187` |
| F-3 | The body schema is `.strict()` with `message`, `categoryHint`, `page` only. The browser is expected to replace record IDs in `page` (1.2 SA Q5) | `lib/business-os/issue-reports/issueReportSubmit.ts:69` |
| F-4 | The store-first RPC `issue_report_submit(uuid, text × 6)` has no `context` parameter; `issue_reports.context jsonb` (≤ 32 KiB CHECK) and `screenshot_path` (shape-checked to `{user_id}/{id}/…`) already exist and are nullable | `20261137_issue_reports.sql:53-86`, 1.4 migration 20261141 |
| F-5 | `issueReportModel.ts` is pure and client-safe; it already says the 1.5 form reads it | `lib/business-os/issue-reports/issueReportModel.ts` |
| F-6 | `BusinessOSHeader.tsx` is a client component; props `planBadge`, `ownerInitials` come from the server layout. Cluster: calendar, theme, hidden language menu, settings. **0 `console.*` calls** (the one grep hit at line 135 is a comment) | `components/business-os/BusinessOSHeader.tsx` |
| F-7 | The layout is a server component, reads five values in one `Promise.all`, and wraps the scrolling body in `#BUSINESS_OS_SCROLL_ID`. Header, tabs and `PlanPaymentBanner` sit outside it | `app/business-os/layout.tsx:122-239` |
| F-8 | `sheet.tsx` variants use logical classes (`start-0` / `end-0`); the product's drawers all pass `side={isRTL ? 'left' : 'right'}` with `dir` on the content. Following that expression exactly keeps every drawer on the same side | `components/ui/sheet.tsx:37-47`, `SettingsDrawer.tsx:192` |
| F-9 | `createLazyDialog` loads the chunk after first paint, with retry and a load-failed surface; `lazyDialogs.guard.test.ts` keeps the imports type-only | `components/business-os/lazyDialogs.tsx` |
| F-10 | `readPlanBadge()` returns a badge **only for a Founding Partner champion** (`planBadgeFor` returns null otherwise), so it cannot supply "Plan" for most accounts. `readPaymentNotice` reads `planLabel` through the snapshot and is a registered non-gate | `lib/business-os/entitlements/planBadge.ts:74-85`, `enforcementPoints.test.ts:646` |
| F-11 | `OWNER_EVENT_LABELS` and `OWNER_NEUTRAL_EVENTS` live in a pure module with en / he / es labels | `lib/audit/ownerEventPresentation.ts:31-45` |
| F-12 | Export module `issue_reports` exists with `on: false`; the set of `on` values is pinned by `exportModules.test.ts` | `lib/business-os/data-export/exportModules.ts:183-188` |
| F-13 | Bucket descriptors exist for `contact-documents` and `website-images` (`level: 'reset'`, `pathPrefix: '{user_id}/'`, export `exclude` with `FILES_NOT_EXPORTED`) and a private no-policy bucket precedent `business-purge-snapshots` (migration 20260916a) | `lib/business-os/purge/descriptors.ts:1652-1666` |
| F-14 | Magic-byte and size-cap upload precedent | `app/api/book/manage/[token]/intake/upload/route.ts` |
| F-15 | The support email renderer `renderIssueReportSupportEmail` and `issueReportAccountEmailState(email)` (`usable` / `none` / `closed`) exist; the drain already reads the report with `findByIdForUser`, and `ISSUE_REPORT_COLUMNS` already selects `context` and `screenshot_path` | `lib/email/templates/issue-report-support.ts`, `issueReportOutboxDrain.ts:475`, `IssueReportRepository.ts:65` |
| F-16 | Pilot allow-list precedent: `parseBoostTestAccounts` + `isBoostCheckoutOpenFor(accountId)` | `lib/business-os/boost/boostCheckoutAccess.ts` |
| F-17 | `VERCEL_GIT_COMMIT_SHA` is catalogued; `readAppVersion.ts` exposes `appVersionOf` / `currentAppVersionSource`, already used by the route for the environment | `lib/admin/environment/catalogue.ts:220`, `lib/version/readAppVersion.ts` |
| F-18 | No capture library is a direct dependency. `html2canvas` is only an optional dependency of `jspdf` and is rejected | `package.json`, SA review §A |
| F-19 | Latest migration on `origin/main` is 20261157. Numbers are reserved at implementation, re-checked against every remote branch | `supabase/migrations/` |
| F-20 | `console.*` count in every file this plan modifies: **0** (checked: header, layout, route, featureFlags, lazyDialogs, ownerEventPresentation, exportModules, support template, IssueReportRepository, descriptors, drain, catalogue, audit events and audience, UserPreferencesRepository, the three dictionaries, businessOwnedTables, classification, sheet). Nothing to flag | grep |

Columns named in this plan that do not exist yet: `issue_reports.screenshot_hidden`, `issue_reports.screenshot_drawn`, `issue_reports.screenshot_uploaded_at` (Phase F migration). Task 0.2 re-verifies the existing columns (`context`, `screenshot_path`, `user_preferences.timezone`) with `business-os-schema-check` before any code.

---

## 3. Design Choices

| # | Choice | Why |
|---|---|---|
| D-1 | **One server access reader**, `readIssueReportingAccess()` (new, `lib/business-os/issue-reports/readIssueReportingAccess.ts`), awaited in the layout's existing `Promise.all`. Returns `{ enabled, contextEnabled, screenshotEnabled, canEmailCopy }`; never rejects; any failure is all `false` | RC-2. One read, one prop, the `planBadge` precedent. `screenshotEnabled` and `contextEnabled` are forced false when `enabled` is false |
| D-2 | **Three flags, each with an allow-list** (`is…Enabled` readers in `featureFlags.ts`): `isIssueReportingEnabled` (exists), `isIssueReportContextEnabled` (M2, new), `isIssueReportScreenshotEnabled` (new). Three allow-lists, **one parser** in `issueReportAccess.ts` (like `parseBoostTestAccounts`: unset = everyone once the flag is on; set but all invalid = nobody, logged). The effective list for context and screenshot is the **intersection** with the M1 list | §1.2 Flags row, CR-14; SA Q-S4 |
| D-3 | **The routes enforce the allow-list too.** Order: flag off → 404 (before the session) → no session → 401 → not on the list → 404. Same on the upload route for both flags and both lists | SA Q-S3 |
| D-4 | **Phone-only accounts:** `canEmailCopy = issueReportAccountEmailState(user.email) === 'usable'`, read on the server in D-1 from the layout's **existing** user read: no extra `getUser()` and no database call added to the layout (SA Q-S2). When false, the footer has no email line and success says "Keep this reference number in case you contact us." (G-6) | The same classifier the drain uses, so the screen and the acknowledgement skip agree. No route change. Q-S2 offers the alternative (a field on the 201) |
| D-5 | **The page path is normalised in the browser** before sending: path only, any segment that is a UUID or all digits becomes `:id` (§4.3). Pure function, shared with the server as a second pass | 1.2 SA Q5 left it to 1.5; the server pass costs nothing and closes the gap if a client sends a raw id |
| D-6 | **Context is stored in the same transaction as the report.** A migration replaces `issue_report_submit` with a version that takes `p_context jsonb` (default NULL), same lockdown (INVOKER, fixed `search_path`, EXECUTE for `service_role` only); the old signature is dropped in the same migration | CR-6 store-first; a separate UPDATE could leave a report without its context. The repository method keeps its name (1.4 Q-S6). Q-S5 |
| D-7 | **Context shape:** one Zod schema in a client-safe module (`issueReportContext.ts`). Browser part: `device` (browser name and major version, OS, device class, viewport w × h), `ui` (language, direction), `errors[≤10]`, `failedRequests[≤10]`, `removed[≤6]`. Server part, stamped by the route: `appVersion`, `timezone` (string or `null` = "not set"), `plan` (label or `null`). Unknown fields inside `context` are **stripped**; the outer body stays `.strict()`. **RC-8:** a failed timezone or plan read never fails or delays the submit; the key is left **absent** (unknown), distinct from `timezone: null` ("not set"), and logged as a warning. The caps guarantee a maximal context fits the 32 KiB CHECK (test builds the largest allowed context); if it still does not fit, the report is stored without context and the event logged. No 'oversize context' refusal; the outer 413 stays | 2.1 "drops unknown fields"; CR-3 allows strip. A client-sent `appVersion`, `timezone` or `plan` is dropped by the schema, so only the server can set them |
| D-8 | **Removed items are honoured on both sides.** The browser leaves a removed item out; the server also deletes any field whose key is in `removed`, and does not stamp `timezone` or `plan` when those keys are removed | 2.3: "a removed item is not sent". The server half makes it true even for a client bug |
| D-9 | **Plan read** through a small route-side helper, `readIssueReportPlanLabel(userId)`, using the snapshot and `planLabel` as `readPaymentNotice` does, registered in `KNOWN_NON_GATE_IMPORTERS` with `symbols` matching its imports exactly and a `why` saying "display of the plan name in a support report; never refuses anything" | F-10; SA Q-S1. A failed read follows RC-8 |
| D-10 | **Redaction module** `issueReportRedact.ts` (pure, client-safe): emails, phone numbers, digit runs of 8+, UUIDs, token-like strings (long base64 / hex / JWT shapes) → placeholders; IDs in paths → `:id`; every string capped. Run in the browser before sending and again in the route before storing | §4.3 |
| D-11 | **Recorder** (`issueReportRecorder.ts`) is a module-level singleton: installed once by a tiny client component in the layout when `contextEnabled`; wraps `window.fetch` with a function that calls the original and **returns the original promise untouched**. Its own side branch is `p.then(recordOk, recordFailure).catch(noop)` and **never rethrows** (RC-3), so a failed request produces zero unhandled rejections; the caller still sees the original rejection. Records only method, path pattern, status and the `x-correlation-id` response header **only if present**. **RC-3:** `AbortError` is not recorded; a request to another origin records method, status and "other origin", **never its path**; a `Request` input contributes its `.url` only, never its body. Ring buffers of 10, entries older than 15 minutes dropped at read | B-6, SR-18. Reading one named header is allowed by §4.1 row "Recent failed requests" (correlation id only when the response carries one) |
| D-12 | **Details list** shows the browser-side items with their value (for example "Chrome 131 on Windows, desktop, 1440 × 900"; "Hebrew, right to left"; failed requests as a count) and the server-stamped items (time zone, plan) by name only with "Added by our server" (SA Q-S14: values would need a read on open). **RC-11:** "Recent app errors" expands to show the exact redacted lines that will be sent (type and message, no stack), so the user can judge and remove them | §4.4 "in plain language" |
| D-13 | **Count** n = 3 always-attached + removable items kept + 1 if a picture is kept (G-2) | G-2 approved |
| D-14 | **Fail-closed area = the whole visible viewport**, not only `#BUSINESS_OS_SCROLL_ID`. Safe-to-show at launch: **the header and tabs containers only**. No tag-based exceptions (`<th>`, `<button>`, `<label>`). Everything else is a solid box | SA Q-S6: the payment banner shows amounts outside the scroll area, and a button can carry a client's name. BA amends SG-5 (requirement RC-R4) |
| D-15 | **Safe-to-show marking** is one data attribute, `data-bos-safe-to-show`, read only by the clone transform. **RC-12:** both attribute names (`data-bos-safe-to-show`, `data-issue-report-exclude`) are constants in one client-safe module (`issueReportCaptureMarks.ts`), and a pinned-list test names every file that carries the safe mark, so each new safe mark is a reviewed diff | SA N-2 approved |
| D-16 | **Clone transform** is a pure function over a DOM subtree (testable in jsdom): blank every input, textarea, select, contenteditable (always); replace every iframe, video, canvas, other-origin image with a sized blank box (always); remove portals, overlays and elements marked `data-issue-report-exclude` (always); with hiding on, outside safe-marked subtrees: replace the characters of every text node and fill its box; box every image, **CSS `background-image` (including `data:` URIs), pseudo-element `content` (`::before` / `::after`), inline `<svg>` (boxed whole), `<picture>`, `<object>`, `<embed>`, and `<option>` text** (RC-5). Always, hiding on or off: blank `placeholder` and `value` attributes (RC-5) | OQ-S18, RC-11 (i). **Trial entry criterion (RC-5):** the library's clone hook runs **after** it copies live input values and computed styles into the clone |
| D-17 | **Two renders only when needed.** On open: render the hidden version only. The unhidden version is rendered only if the user switches hiding off, and is discarded when hiding is switched back on | OQ-S18: with hiding on, an unhidden picture is never drawn |
| D-17a | **Capturing while the drawer is open (RC-4).** "Take it again" and "hiding off" capture after the drawer is open, when Radix has scroll-locked the body and set `pointer-events: none`. Approach to prove in Phase E: hide the drawer and its overlay visually (`visibility: hidden` on the portal, state kept mounted), restore the body's scroll-lock padding and overflow on the clone's root, wait one animation frame, capture, then show the drawer again. If the trial shows a layout shift, the alternative is to cache the clone taken at first open and re-render it with hiding off (no second live capture). Phase E must show that the hidden and unhidden versions of the same page share one layout and that a retake contains no drawer or dimming (SG-8) | SA RC-4 |
| D-18 | **Compose step** (`issueReportCompose.ts`): base picture + strokes → one canvas → JPEG ≤ 1,600 px, ≤ 1 MB, one retry at lower quality. The preview shows the same composed canvas; Send uploads that canvas's blob | SG-4, SG-10, RC-11 (ii) |
| D-19 | **Upload write order:** check the report (own, within 15 minutes, no picture, never deleted) → upload the object to `{user_id}/{report_id}/screenshot.jpg` with `upsert: false` → conditional update `screenshot_path`, flags and `screenshot_uploaded_at` `WHERE id = $report AND user_id = $session AND screenshot_path IS NULL`. **RC-9:** a storage conflict (another request won) answers 409 and **never deletes the object**; the object is deleted only when **this request's own upload succeeded** and the conditional update matched no row | One picture per report under concurrent uploads. Path from session `user_id` and stored report id only (tenant-isolation-guard) |
| D-20 | **Audit:** `BOS_ISSUE_REPORT_SCREENSHOT_ATTACHED` (info) and `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` (info), details `{ reference }` only (the delete also records who deleted it, by `userId` of the actor), registered in `lib/audit/events.ts` and tagged in `eventAudience.ts`; non-blocking (`logAndFlush`) | RC-8, CR-8 |
| D-21 | ~~Support email: a screenshot line and an admin link~~ **Superseded (SA L-3):** Offir's slim email (B-21) carries no context, no screenshot line (F.7 dropped) and no admin link (Q-D1 answered "not now"; the link arrives with 2.4a). The support template is the coordinator's 2026-12-11 redesign | B-21, Q-D1 |
| D-22 | **Owner audit labels:** only `BOS_ISSUE_REPORT_EMAILED` ("Your report reached our support team") and `BOS_ISSUE_REPORT_EMAIL_FAILED` ("Problem report update", neutral). The screenshot events stay `'bos'` with no owner label until "My reports" | SA 1.3 RC-9; SA Q-S9 |
| D-23 | **Drawer close discards everything** (text, chip, picture, strokes, object URLs). Nothing is written to local or session storage | §15.2 Closing, SG-2 |
| D-24 | **Three PRs merged in order, same day** (§4.0). Every flag is off by default, so the sequence is safe at any merge point; a failed trial (K-2) holds back only PR-3 | SA Q-S11 |

---

## 4. Phases and Task List

Each phase ends with its own tests and a short note in "Dev implementation notes" so SA can review it alone. Mark each ✅ as completed.

### 4.0 Three PRs and their gates

| PR | Phases | Migration | Gate before code starts |
|---|---|---|---|
| **PR-1** — the form with context, no picture (1.5, 2.1, 2.2, 2.3, 2.5 context) | Setup, A, B, C, D, I | Migration 1 (`issue_report_submit` with `p_context`) | RC-3, RC-6, RC-8, RC-11, RC-13, RC-14 folded (done) |
| **PR-2** — screenshot server half (2.4b-1), tested with a fixture JPEG, flag off | F | Migration 2 (bucket, columns) + the RC-2 cleanup and anonymise regeneration | RC-1, RC-2, RC-7, RC-9 folded (done) |
| **PR-3** — capture, hiding, retake, drawing (2.4b-2, 2.4c) | E result, G, H | none | SA approves the Phase E pick, covering RC-4, RC-5, RC-10 |

Order inside the work: Setup → A → B, then C and D. E gates G and H. F and I may run alongside E. J last. Merged in order, same day; one commit per PR. **No migration is applied** until DO's `## Environment changes` section exists and SA has reviewed it (RC-6 e).

### Phase 0 — Setup and checks
- ✅ 0.1 ~~Confirm the branch~~ **Superseded (Offir's go-ahead, 2026-12-11):** built in the main workspace on the current branch `fix/chat-coverage-batch`, no new branch, no commit
- ⬜ 0.2 (not run: no read-only SQL tool in this session; the 20261159 pre-check rows 1 to 3 cover it before the apply) `business-os-schema-check`: `issue_reports.context`, `screenshot_path`, `user_preferences.timezone` on the live development schema (read-only)
- ✅ 0.3 Read the skills used here: `new-api-route`, `new-repository`, `tenant-isolation-guard`, `business-os-entitlements`, `durable-queue-drain` (Phase I), `env-change-protocol` (for the DevOps list only)

### Phase A — 1.5: button, drawer, form, states
- ✅ A.1 Flags and allow-lists: `isIssueReportContextEnabled`, `isIssueReportScreenshotEnabled` in `featureFlags.ts`; allow-list parsing and `isIssueReporting…OpenFor(accountId)` in `lib/business-os/issue-reports/issueReportAccess.ts` (D-2). Add the new variables to the environment catalogue (`catalogue.ts`) so `catalogueDrift.guard.test.ts` stays green
- ✅ A.2 `readIssueReportingAccess()` (D-1, D-4); awaited in the layout's existing `Promise.all`; passed to `BusinessOSHeader` as `issueReporting` prop
- ✅ A.3 Route: the 429 body gains `window` (RC-3); allow-list check after the session (D-3); tests for both windows and for an account off the list
- ✅ A.4 Header button: flag icon (`lucide-react` `Flag`) plus the label "Report an issue", label hidden below `sm` with `aria-label` kept; placed just before the Settings control; tinted per mockup; not rendered when `enabled` is false
- ✅ A.5 `LazyIssueReportDrawer` entry in `lazyDialogs.tsx` (type-only import; guard test still green)
- ✅ A.6 `components/business-os/issue-report/IssueReportDrawer.tsx`: Sheet (B-1), about 440 px (`sm:max-w-[440px]`, full width on phones), title, 44 px close button, focus into the title on open, focus back to the button on close (`onCloseAutoFocus`, the `SettingsDrawer` pattern)
- ✅ A.7 Form: chips with `aria-pressed`, tap again to clear; "What happened?" text area with live hint (code points after trim, B-4); "Details we'll attach (n)" collapsed with the always-attached rows and the G-1 line; footer with the email line only when `canEmailCopy`; "Send report" disabled until valid
- ✅ A.8 Page path normaliser (D-5), client and server pass
- ✅ A.9 Submit hook `useIssueReportSubmit` (in `hooks/` or co-located per convention): one POST, maps `201` / `429 + window` / `issue_report_not_stored` / anything else to states; keeps text and chip on failure
- ✅ A.10 States: Sending (button disabled, `aria-busy`); success (reference isolated left to right, email line or G-6 line, Done); hourly, daily and not-stored banners at the top of the form. One `aria-live="polite"` region announces success and failure; focus moves to the success heading or the banner
- ✅ A.11 Export module `issue_reports` → `on: true`; update the `exportModules.test.ts` pin
- ✅ A.12 `OWNER_EVENT_LABELS` gains `BOS_ISSUE_REPORT_EMAILED`, `BOS_ISSUE_REPORT_EMAIL_FAILED`; `OWNER_NEUTRAL_EVENTS` gains `BOS_ISSUE_REPORT_EMAIL_FAILED`
- ✅ A.13 Translations: `issueReport.*` keys in en, he, es (§5). Hebrew from BA (OQ-B14), Spanish drafts marked for native review

### Phase B — 2.1: environment context
- ✅ B.1 `issueReportContext.ts` (client-safe): Zod schema (D-7), the six removable keys as a closed enum, size caps
- ✅ B.2 `issueReportRedact.ts` (D-10)
- ✅ B.3 Browser collector: device (from `navigator.userAgentData` when present, else a small parser of `navigator.userAgent` to name, major version, OS, device class), viewport, language and direction from `LanguageContext`
- ✅ B.4 Migration 1 (number reserved at implementation): replace `issue_report_submit` with the `p_context jsonb DEFAULT NULL` version (D-6), dropping the old signature (keeping both would make the deployed call ambiguous); pre-check, checker, rollback, migration text test, LF in `.gitattributes`, per the 1.4a precedent. **RC-6:** (a) explicit `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` then `GRANT … TO service_role`, asserted by the checker; (b) ends with `NOTIFY pgrst, 'reload schema';`; (c) the checker proves the call the **deployed** code makes (named arguments, no `p_context`) resolves to the new function; (d) the rollback is valid only before the code merges, and says "after merge: roll forward"; (e) applied once before merge, by the user, only after DO's environment section is SA-reviewed
- ✅ B.5 Route: optional `context` in the body; server stamps `appVersion`, `timezone` (`UserPreferencesRepository.findTimezone`, NULL kept as `null`), `plan` (D-9); applies `removed` (D-8); runs the redactor again. **RC-8:** a failed timezone or plan read leaves the key absent and logs a warning, never failing the submit; a context that still exceeds 32 KiB is dropped and the report stored without it (logged)
- ✅ B.6 `readIssueReportPlanLabel` and its `KNOWN_NON_GATE_IMPORTERS` entry; run `npm run test:bos-entitlements` at the end (Phase J)
- ✅ B.7 Repository: `createWithSupportEmail` passes `p_context`; unit tests
- ~~B.8 Support email "Where and on what" block~~ **Removed (Offir, slim support email, B-21).** The context is not shown in the support email; a test pins that no context field appears in the rendered email
- ✅ B.9 Context is gathered only when `contextEnabled`; with it off, the body carries no `context` and the form shows only the three always-attached rows

### Phase C — 2.2: recent errors and failed requests
- ✅ C.1 `issueReportRecorder.ts` (D-11): ring buffers, 15-minute window, redaction on record
- ✅ C.2 `IssueReportRecorderMount` client component in the layout, rendered only when `contextEnabled`; installs once, idempotent across navigations and StrictMode double mounts
- ✅ C.3 Error listener: error type, redacted message, top frames from our own origin only; rejection reason the same way
- ✅ C.4 Tests: same promise and same `Response` object returned; no `await` on success; the caller sees the original rejection identity-equal; **one failed fetch, zero unhandled rejections** (RC-3); `AbortError` not recorded; other-origin request records no path; a `Request` input's body never read; no header read other than `x-correlation-id`; query strings never stored; buffer at most 10

### Phase D — 2.3: "Details we'll attach"
- ✅ D.1 Removable rows in this order: Browser and device, Language, Time zone, Plan, Recent app errors, Failed requests; each "Remove" / "Add back" (accessible names "Remove Plan" …), removed shown struck through; count updates (D-13); time zone and plan by name with "Added by our server" (Q-S14); "Recent app errors" expands to the exact redacted lines to be sent (RC-11)
- ✅ D.2 Closing line: the plain wording is built (D.1); the G-5 wording while a picture is kept lands with the screenshot section (G.6)
- ✅ D.3 Payload builder: removed items left out and their keys in `removed` (D-8). Test proves the payload for every single removal and for all six

### Phase E — 2.4b trial: pick the capture library (time-boxed, 1 day)
- ✅ E.1 Fixture page at `app/business-os/dev/capture-fixture/page.tsx` (RC-10: a `_` folder is never routed). `notFound()` unless the environment is not Production **and** its own server flag is on; invented content only, no database reads; never linked. Content: oklch and color-mix colours, Hebrew RTL, our two fonts, a filled form (with `placeholder`s), a cross-origin frame, an other-origin image, a long list, plus every RC-5 case (a `data:` background image, `::before` content, an inline SVG chart with `<text>`, `<picture>`, `<object>`, `<embed>`, a `<select>` with options). Phones test on a **Preview deployment** with the flag set, never localhost (localhost runs against the live database)
- ✅ E.2 Compare at most two DOM-to-picture libraries that draw through SVG `foreignObject` (expected candidates `modern-screenshot` and `html-to-image`; the trial confirms each against the entry criteria before use: MIT or Apache, release in the last 12 months, node filter or clone hook, fetch can be stopped, works on iOS Safari and Chrome Android)
- ✅ E.3 Report per candidate: time, memory, compressed chunk size, network requests during capture (DevTools, must be zero beyond cached fonts, RC-7), correctness on the fixture; **whether the clone hook runs after values and computed styles are copied** (RC-5 entry criterion); **the open-drawer capture of D-17a**: hidden and unhidden versions share one layout, and a retake contains no drawer or dimming (RC-4). Chrome desktop by Dev; iOS Safari and a low-end Android by QA or Offir on real devices. Trial installs are **not committed**
- ✅ E.4 Write the result into this workplan; **SA approves the pick before Phase G starts**. If neither passes, stop and report: Phase G does not start. **Desk result (2026-12-11), browser measurements still owed:**

  | Entry criterion | `modern-screenshot` 4.7.0 | `html-to-image` 1.11.13 | `@zumer/snapdom` 3.10.0 (substitute second) |
  |---|---|---|---|
  | Licence | MIT ✅ | MIT ✅ | MIT ✅ |
  | Release in last 12 months | 2026-04-16 ✅ | 2025-04-19 ❌ (fails) | 2026-12-09 ✅ |
  | Runtime dependencies / install scripts | none / none (only `prepare`, dev-only) ✅ | not checked | not checked |
  | Unpacked size | 186 KB | 315 KB | 814 KB |
  | Node filter | `filter(node)` ✅ | `filter` ✅ | `exclude` / `filter` ✅ |
  | Clone hook runs AFTER values and computed styles are copied (RC-5) | ✅ read in the source: `onCloneEachNode` runs after `copyCssStyles`, `copyPseudoClass`, `copyInputValue` and the children; `onCloneNode` runs on the finished root before fonts are embedded | not checked (fails recency) | `afterClone` plugin hook; order not yet read |
  | Fetch can be stopped (RC-7) | ✅ `fetchFn(url)` answers every image URL before any fetch (return a placeholder); `font: false` or a same-origin-only `fetchFn` keeps fonts to our own cached files | n/a | `useProxy` / `fallbackURL`; not yet confirmed |
  | Cross-origin frames | ✅ a frame whose document cannot be read is cloned empty; the transform boxes every frame anyway | n/a | not checked |

  **Proposed pick: `modern-screenshot` 4.7.0**, with `@zumer/snapdom` as the second candidate in the browser trial (html-to-image is out on recency, so the SA's expected pair cannot be used as named). **Still owed before SA approves:** time, memory, compressed chunk size and a network log (zero requests beyond cached fonts) on the fixture page in Chrome desktop, iOS Safari and a low-end Android, and the D-17a open-drawer test (RC-4). These need the libraries installed on a throwaway Preview branch with `BUSINESS_OS_ISSUE_REPORT_CAPTURE_FIXTURE_ENABLED` set; trial installs are not committed. Dev cannot run a browser or a phone in this session

### Phase F — 2.4b server half: bucket, columns, upload route
- ✅ F.1 Migration 2 (number reserved at implementation): private bucket `issue-report-screenshots` (`public false`, `file_size_limit` 1 MB, `allowed_mime_types` `image/jpeg`), no storage policy; columns `screenshot_hidden boolean`, `screenshot_drawn boolean`, `screenshot_uploaded_at timestamptz`, with a CHECK that all three are NULL exactly when `screenshot_path` is NULL; **plus `screenshot_deleted_at timestamptz`** (requirement RC-R8 e), outside that group, with its own CHECK: `screenshot_deleted_at IS NOT NULL` implies `screenshot_path IS NULL` (so a NULL path tells "never attached" from "deleted"). No admin-identity column (the owner can read every column; the deleter comes from the audit trail). **RC-7:** the pre-check asserts no row has `screenshot_path` set; the checker asserts `public = false`, `file_size_limit` 1 MB, mime list `image/jpeg`, and **zero** policies on `storage.objects` naming the bucket, each reading FAIL before the apply (supabase-ops 2b). Pre-check, checker, rollback, text test
- ✅ F.1a **RC-2: account deletion reaches the bucket.** Regenerate the test-account cleanup and account-anonymise SQL functions so their `objects.bucket_id IN (…)` lists include `issue-report-screenshots` (in migration 2 or a third migration applied with it), with the `CLEANUP_FUNCTION_VERSION` bump and its guard tests; add a test that every `STORAGE_DESCRIPTORS` bucket appears in the generated SQL list, if none exists
- ✅ F.2 `IssueReportScreenshotStorageRepository` (per `new-repository`): `upload(userId, reportId, bytes)` with `upsert: false`, `remove(userId, reportId)`; path built inside from the two ids only; unit test per method (RC-14). A `createSignedUrl` method is **not** built here (2.4a)
- ✅ F.3 `IssueReportRepository.attachScreenshot(...)`: conditional update (D-19); `findRecentByReferenceForUser(reference, userId, since)`
- ✅ F.4 Route `POST /api/business-os/issue-reports/[reference]/screenshot` per `new-api-route`: flag (both flags plus allow-lists) → 404; session → 401; reference pattern (`ISSUE_REPORT_REFERENCE_PATTERN`) → 404 if malformed; multipart body cap before parse → 413; Zod on the fields (`hidden`, `drawn` as booleans); magic bytes `FF D8 FF`, SOF dimensions ≤ 1,600 per side, bytes ≤ 1 MB → 400 / 413; report lookup (another account's or older than 15 minutes → 404, already has a picture → 409); write (D-19); audit (D-20); 201 `{ success: true }`. Logs: outcome and byte size only (SG-14)
- ✅ F.5 Purge descriptor for the bucket: **`level: 'never'`** (RC-1, as `issue_reports`: a business Reset must not erase support history or leave rows pointing at nothing), `pathPrefix: '{user_id}/'`, a `purpose` saying why; export **`exclude`** with `FILES_NOT_EXPORTED` (SA Q-S7, the export cannot carry files). The four screenshot columns (`screenshot_hidden`, `screenshot_drawn`, `screenshot_uploaded_at`, `screenshot_deleted_at`) are **included** in `ISSUE_REPORTS_EXPORT`; `screenshot_path` stays excluded. `businessOwnedTables` entry if buckets are listed there; descriptor tests
- ✅ F.6 Audit event registered and tagged; count pins updated
- ~~F.7 Support email "Screenshot: attached / none" line~~ **Dropped (Offir's slim email list has no screenshot line, B-21).** Also avoids a payload change under the support email's idempotency key when the picture lands after a first attempt (1.4 K-1)
- ✅ F.8 **Delete by report id (B-20), for the admin side to call:** `IssueReportScreenshotService.deleteForReport({ reportId, ownerUserId, actorUserId })` (server-only). `import 'server-only'`. Order (RC-9): read the row by `id` and `user_id` → **always** try to remove the fixed path (a "not found" from storage counts as removed, so an orphan from a crashed upload is still cleaned) → if the columns are set, conditional update nulling `screenshot_path`, `screenshot_hidden`, `screenshot_drawn`, `screenshot_uploaded_at` and setting `screenshot_deleted_at = now()` `WHERE id = $report AND user_id = $owner AND screenshot_path = $path` → `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` audit, non-blocking (only when a picture was recorded); a call with nothing recorded returns `not_found` after the storage attempt. A failed object delete leaves the path set and returns an error, so the row never points at nothing and never hides a live object. The path is rebuilt from the two ids, never taken from input. No route and no caller in this workplan; the admin route will wrap it with `requireAdmin` and an `…AllAccounts` read for the owner id (tenant-isolation-guard). Unit tests cover order, idempotence and the failure case

### Phase G — 2.4b browser half: capture, hide, remove, retake, upload
- ✅ G.1 Add the chosen library as a direct, pinned dependency (exact version), licence recorded, install scripts checked, `npm audit` clean for it (RC-10)
- ✅ G.2 `lib/business-os/issue-reports/capture/issueReportCloneTransform.ts` (pure, D-16) and `issueReportCapture.ts` (wraps the library: visible viewport only, scale 1, the transform as its clone hook, fetching disabled, 2-second budget, B-14)
- ✅ G.3 Capture chunk loaded by `import()` from the header click handler only when `screenshotEnabled` (B-9); guard test that no static import of the capture modules exists in the header, the drawer or `lazyDialogs.tsx`
- ✅ G.4 Open flow: tap → overlay "Taking a picture of this page…" (marked `data-issue-report-exclude`) → capture (hidden version) → drawer opens with the picture; on failure or timeout the drawer opens with "We couldn't take a picture of this page." and "Take it again"
- ✅ G.5 Safe-to-show marking on the header and tabs containers in the layout only (D-14, D-15); `issueReportCaptureMarks.ts` constants and the pinned-list test (RC-12)
- ✅ G.6 Screenshot section: "This is what you were looking at", picture with text alternative, **"Hide my details"** toggle (on every open, `aria-pressed`, SG-3) with its on / off sub-line (B-22), hint line, open-drawer capture per D-17a (RC-4), "Remove screenshot", removed state with "Take it again"; retake keeps text, chip and hiding setting, discards strokes
- ✅ G.7 Compose and upload (D-18): after the 201, POST the blob with `hidden` and `drawn`; on upload failure the report stands and success adds "Your report was sent without the picture."
- ✅ G.8 Memory hygiene: revoke object URLs and drop canvases on close, remove and send (SG-2)

### Phase H — 2.4c: Circle the problem
- ✅ H.1 "Circle the problem" toggle (`aria-pressed`); while on, the hint changes and the picture's text alternative becomes "Screenshot. Draw around the problem."
- ✅ H.2 Pointer events on the preview canvas (`setPointerCapture`, `touch-action: none` while drawing so the page does not scroll); red strokes stored in picture coordinates
- ✅ H.3 "Undo" and "Clear", shown only with a stroke; retake discards strokes
- ✅ H.4 Strokes composed into the uploaded JPEG (D-18); `drawn` true when any stroke is kept
- ✅ H.5 **Large marking dialog (Offir, 2026-12-13).** "Circle the problem", or a tap on the preview, opens `IssueReportMarkDialog` (`components/ui/dialog`): the composed picture as large as the viewport allows, aspect ratio kept, full screen on a phone, `touch-action: none` on its canvas. The same freehand strokes, Undo and Clear, and a Done button; Escape and the labelled close button also close it and keep the strokes. The preview is no longer drawn on; the toggle reads on while marks exist, and pressing it (or tapping the preview) reopens the dialog with the strokes. Strokes stay in 0-to-1 picture coordinates (`pointOnPicture`), so they line up at both sizes; the one composed picture is shown in the dialog, in the preview and sent (SG-10). Focus trapped by the primitive; drawing stays pointer-only (OQ-S17). The display canvas is freed only on a real unmount (the drawer's StrictMode-safe release). Tests: `IssueReportMarkDialog.test.tsx` (opening, drawing, mapping at both sizes, minimum step, Undo and Clear, Done / Escape / close keep strokes, StrictMode release) and the drawer's circle tests rewritten (opening from the toggle and from the preview, Done keeping strokes, the preview matching the composed picture). Run by path: 39 + 10 passed

### Phase I — 2.5: context retention (separable; Q-S10)
- ✅ I.1 A bounded, idempotent batch in the feature cron's daily branch (`/api/cron/issue-reports`, no new cron), per `durable-queue-drain`: null `context` older than 90 days (Offir decided 90 days; constant in one place). **RC-13:** bounded as select ids (limit N, oldest first, `context IS NOT NULL`) then update `.in('id', ids)` (PostgREST has no `UPDATE … LIMIT`); repository method named `…AllAccounts` with a comment on why the service role is used (cron, tenant-isolation-guard). **Screenshots are not touched** (B-20)
- ✅ I.2 Logged counts only; tests: batch bound, idempotence, screenshot columns never changed

### Phase J — Verification and handover
- ⬜ J.1 Listed Jest runs (§7) and `npm run test:bos-entitlements`, then the typecheck filtered to touched files (checking the command did not die). Clear the Jest cache and scratch output afterwards
- ⬜ J.2 Hand to SA code review; then QA (§8); then the user sees the diff
- ⬜ J.3 BA: targeted requirement edits (status line, 1.5 / 2.x rows) — never overwrite in-flight edits
- ⬜ J.4 DevOps list (not Dev's to run): §10

---

## 5. On-screen Copy

English is Offir's mockup copy (§15.4) with the BA additions. Keys live under `issueReport.*` in `lib/business-os/translations/{en,he,es}.ts`. **Hebrew is drafted by BA (OQ-B14) and approved by Barak; Spanish drafts are marked for native review.** No em dash anywhere.

| Key (short) | English |
|---|---|
| `button` / `title` | Report an issue |
| `chips.heading` | What kind of issue? (optional) |
| `chips.bug` / `.support` / `.feature` | Something's broken · I need help · I have an idea |
| `message.label` | What happened? |
| `message.placeholder` | In your own words, for example: this payment should be inside the client's order. (G-11) |
| `message.hintShort` | At least 10 characters ({n} so far). |
| `message.hintOk` | Thanks, that is enough to send. |
| `details.heading` | Details we'll attach ({n}) · Show / Hide |
| `details.always` | Always attached · Page · Time · Account ID |
| `details.alwaysNote` | These hold no business data, and we need them to find the problem. Our server also adds the app version and environment. (G-1) |
| `details.removable` | You can remove these · Browser and device · Language · Time zone · Plan · Recent app errors · Failed requests · Remove / Add back |
| `details.serverAdded` | Added by our server |
| `details.closing` / `.closingWithPicture` | We never attach what you typed into the app, your clients' details, or passwords. / Apart from the picture above, we never attach what you typed into the app, your clients' details, or passwords. (G-5) |
| `shot.*` | Taking a picture of this page… · This is what you were looking at · Hide my details · Only the page layout shows. Turn this off to show what's on the page. (on) · The picture shows the page as you see it. (off) (B-22) · Circle the problem · Only what you see here is sent. · Draw around the problem with your finger or mouse. · Undo · Clear · Remove screenshot · Screenshot removed. Nothing from the page will be sent. · Take it again · We couldn't take a picture of this page. · Screenshot of this page · Screenshot. Draw around the problem. |
| `footer.email` | We'll email you a copy. (hidden for phone-only, G-6) |
| `send` / `sending` | Send report · Sending… |
| `success.*` | Thanks, we got your report · Your reference number · We've emailed you a copy. To add details, just reply to that email. · Keep this reference number in case you contact us. (phone-only, G-6) · Your report was sent without the picture. · Done |
| `error.hourly` | You've sent several reports in the last hour. Please try again a bit later. Your text is still here. |
| `error.daily` | You've sent many reports today. Please try again tomorrow. Your text is still here. |
| `error.notStored` | We couldn't send your report. Your text is still here, so you can try again. |
| `close` | Close |

---

## 5a. Mockup Parity (binding spec, Offir 2026-12-11)

Offir: "we need the same functionality of the user side as the mockup." `Main.dc.html` is the binding spec for layout, copy, section order, states and interactions. Its coloured status tags are not built. No UI the mockup lacks is added, except where a ruling forces it (§5b).

| # | Mockup element | Built by |
|---|---|---|
| M-1 | Header button: flag icon + "Report an issue", tinted (indigo-50 fill, indigo-200 border, indigo-700 text, 40 px high, radius 10), just before the settings chip | A.4 |
| M-2 | "Taking a picture of this page…" flash on open: white flash over the page plus a dark pill with a camera icon, `role="status"` | G.4 (with the screenshot flag off, the drawer opens directly, §15.2) |
| M-3 | Drawer: right side (left in Hebrew), 440 px, full height, page dimmed (`rgba(17,24,39,.35)`), shadow, `role="dialog"` `aria-modal`, labelled by its title | A.6 |
| M-4 | Drawer header: "Report an issue" (18 px bold), 44 px close button with an X, bottom border | A.6 |
| M-5 | Banners at the top of the form, `role="alert"`: amber hourly limit, red "couldn't send", text kept | A.10 |
| M-6 | "What kind of issue? (optional)": three pill chips, `aria-pressed`, tap again clears | A.7 |
| M-7 | "What happened?" label, 4-row text area, placeholder, live hint "At least 10 characters (n so far)." / "Thanks, that is enough to send." | A.7 |
| M-8 | "This is what you were looking at" with the preview (16:10 box, border, radius), `role="img"` with "Screenshot of this page" / "Screenshot. Draw around the problem." | G.6 |
| M-9 | Two switch toggles side by side: "Hide my details" (on by default) and "Circle the problem", `aria-pressed` | G.6, H.1 |
| M-10 | Hint line: "Only what you see here is sent." / red "Draw around the problem with your finger or mouse." | G.6, H.1 |
| M-11 | Links on the right: "Undo", "Clear" (only with strokes), "Remove screenshot" | G.6, H.3 |
| M-12 | Freehand red strokes (3 px, round) with pointer capture; no scroll while drawing | H.2; **drawn in a large dialog since 2026-12-13 (H.5, X-16)** |
| M-13 | Removed state: dashed box "Screenshot removed. Nothing from the page will be sent." + "Take it again" (ghost button); retake re-runs the flash, keeps text, chip and hiding, discards strokes | G.6 |
| M-14 | "Details we'll attach (n)" bordered box, collapsed, "Show" / "Hide" on the right, `aria-expanded`; n = 3 + kept + 1 if a picture is kept | A.7, D.1 |
| M-15 | "Always attached": Page (monospace), Time, Account ID (monospace, shortened `3f9c…a12e`), then "These hold no business data, and we need them to find the problem." | A.7 |
| M-16 | "You can remove these": six rows (Browser and device, Language, Time zone, Plan, Recent app errors, Failed requests) with value and "Remove" / "Add back" (aria "Remove Plan" …), removed row struck through | D.1 |
| M-17 | Closing line "We never attach what you typed into the app, your clients' details, or passwords." | D.2 |
| M-18 | Footer: "We'll email you a copy." left, "Send report" right (indigo, pale and disabled until 10 characters) | A.7 |
| M-19 | Sending: the form is replaced by a centred "Sending…" (`role="status"`) | A.10 |
| M-20 | Success: green check circle, "Thanks, we got your report", "Your reference number", reference in a grey monospace pill, "We've emailed you a copy. To add details, just reply to that email.", "Done" (closes) | A.10 |
| M-21 | Close or Escape discards text, chip, picture and strokes; next open starts fresh | A.6, G.8 |

## 5b. Deviations from the mockup (for Offir to accept or reject)

| # | Visible difference | Why | Offir |
|---|---|---|---|
| X-1 | Hidden areas are **solid boxes**, not blur | OQ-S18: blur can be reversed; solid fill in the clone cannot | ⬜ |
| X-2 | With hiding on, **all page content** is boxed except the header and tabs, not only names and amounts | D-1 fail-closed, SA Q-S6: no reliable way to find every name and amount | ⬜ |
| X-3 | Header button is the **flag icon only, at every width**, no visible text; `aria-label` and a hover tooltip say "Report an issue" | **Decided by Offir, 2026-12-11** (a change from the mockup's labelled button) | ✅ Offir |
| X-4 | **Time zone and Plan** rows show "Added by our server" instead of the value | SA Q-S14: showing them needs a read on open (no request before submit) or an extra read on every page | ⬜ |
| X-5 | An extra **daily-limit banner**: "You've sent many reports today. Please try again tomorrow. Your text is still here." | G-7 / RC-3: the mockup only covers the hourly limit | ⬜ |
| X-6 | **Phone-only accounts**: no "We'll email you a copy." in the footer; success says "Keep this reference number in case you contact us." | G-6: the email line would be untrue (no acknowledgement is sent) | ⬜ |
| X-7 | "Always attached" note gains "Our server also adds the app version and environment." | G-1 (SA): both are attached and must be named | ⬜ |
| X-8 | While a picture is kept, the closing line starts "Apart from the picture above, …" | G-5: the plain line is untrue when hiding is off | ⬜ |
| X-9 | Placeholder example names no client: "…this payment should be inside the client's order." | G-11: the mockup's "Maya's order" reads as a real client | ⬜ |
| X-10 | Extra **capture-failed** state: "We couldn't take a picture of this page." + "Take it again" | SG-15 / OQ-S16: capture can fail or pass its 2-second budget | ⬜ |
| X-11 | Success may add "Your report was sent without the picture." | OQ-S15: the report stands if the upload fails | ⬜ |
| X-12 | "Recent app errors" shows the exact redacted lines that will be sent (type and message), not a summary | RC-11: the user must be able to judge them | ⬜ |
| X-13 | Toggle label "Hide my details" with the sub-line "Only the page layout shows. Turn this off to show what's on the page." / "The picture shows the page as you see it." | Offir's own answer (B-22); listed because the mockup says "Hide names and amounts" | ✅ Offir |
| X-16 | "Circle the problem" opens a **large dialog** (nearly full viewport, full screen on a phone) where the marks are drawn, with a Done button; the drawer's preview is no longer drawn on. Undo and Clear live in the dialog (and stay under the preview). The toggle shows on while marks exist; pressing it reopens the dialog rather than switching marking off | **Decided by Offir, 2026-12-13**: the preview is too small to mark accurately | ✅ Offir |
| X-15 | The page is dimmed darker than in the mockup (the shared drawer's own dimming) | RC-1: `components/ui/sheet` is used unchanged | ⬜ |
| X-14 | The drawer uses the app's theme tokens (dark mode follows the app) rather than the mockup's fixed light colours | The product's design system; colours otherwise match | ⬜ |

---

## 6. Files to Create / Modify

| File | Action | Phase |
|---|---|---|
| `lib/utils/featureFlags.ts` | modify (two `is…Enabled` readers) | A |
| `lib/business-os/issue-reports/issueReportAccess.ts` | create (allow-lists) | A |
| `lib/business-os/issue-reports/readIssueReportingAccess.ts` | create | A |
| `lib/admin/environment/catalogue.ts` | modify (new variables) | A |
| `app/business-os/layout.tsx` | modify (access read, prop, recorder mount, safe marking) | A, C, G |
| `components/business-os/BusinessOSHeader.tsx` | modify (button, drawer, capture trigger) | A, G |
| `components/business-os/lazyDialogs.tsx` | modify (one entry) | A |
| `components/business-os/issue-report/IssueReportDrawer.tsx`, `IssueReportForm.tsx`, `IssueReportDetails.tsx`, `IssueReportScreenshot.tsx`, `IssueReportRecorderMount.tsx` | create | A, D, G, H, C |
| `hooks/useIssueReportSubmit.ts` | create | A |
| `app/api/business-os/issue-reports/route.ts` | modify (RC-3, allow-list, context) | A, B |
| `lib/business-os/issue-reports/issueReportSubmit.ts` | modify (body `context`, 429 window type) | A, B |
| `lib/business-os/issue-reports/issueReportPath.ts`, `issueReportContext.ts`, `issueReportRedact.ts`, `issueReportRecorder.ts`, `issueReportPlanLabel.ts` | create | A, B, C |
| `lib/business-os/issue-reports/capture/issueReportCloneTransform.ts`, `issueReportCapture.ts`, `issueReportCompose.ts` | create | G, H |
| `app/api/business-os/issue-reports/[reference]/screenshot/route.ts` | create | F |
| `lib/repositories/IssueReportRepository.ts` | modify (`p_context`, `attachScreenshot`, `findRecentByReferenceForUser`) | B, F |
| `lib/repositories/IssueReportScreenshotStorageRepository.ts` | create | F |
| `lib/repositories/UserPreferencesRepository.ts` | read only (`findTimezone` exists) | B |
| `lib/email/templates/issue-report-support.ts` | modify (context block, screenshot line) | B, F |
| `lib/business-os/issue-reports/issueReportOutboxDrain.ts` | modify only if the template needs the context passed explicitly | B |
| `supabase/migrations/2026xxxx_issue_report_submit_context.sql` (+ pre-check, checker, rollback, text test) | create | B |
| `supabase/migrations/2026xxxx_issue_report_screenshots.sql` (+ pre-check, checker, rollback, text test) | create | F |
| `.gitattributes` | modify (new SQL files LF) | B, F |
| `lib/business-os/purge/descriptors.ts`, `lib/business-os/data-export/classification.ts`, `lib/business-os/businessOwnedTables.ts` | modify (bucket, columns) | F |
| `lib/business-os/data-export/exportModules.ts` (+ test pin) | modify (`on: true`) | A |
| `lib/audit/ownerEventPresentation.ts` | modify (labels) | A |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts` (+ count pins) | modify (two screenshot events) | F |
| `lib/business-os/issue-reports/issueReportScreenshotService.ts` | create (delete by report id, F.8) | F |
| `lib/business-os/entitlements/__tests__/enforcementPoints.test.ts` | modify (`KNOWN_NON_GATE_IMPORTERS` entry) | B |
| `lib/cron/…` issue-reports cron daily branch, `issueReportRetention.ts` | modify / create | I |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | modify (`issueReport.*`) | A–H |
| `package.json`, `package-lock.json` | modify (one pinned dependency) | G |
| `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | modify (BA, targeted) | J |

Not changed: `components/ui/sheet.tsx`, `lazyDialogLoader.tsx`, the outbox model and claim functions, `lib/security/rateLimit.ts`, `app/api/contact`.

---

## 7. Test Plan

All Jest, co-located; no network (`jest-no-network`); Supabase and storage seams mocked. jsdom has no layout and no canvas, so pixel claims go to QA (§8, RC-11 iii).

| Area | Tests |
|---|---|
| Flags and access | Each reader off by default; allow-list unset / valid / all invalid; screenshot and context false whenever M1 is off; `readIssueReportingAccess` never rejects; `canEmailCopy` for `usable` / `none` / `closed` |
| Submit route | Existing happy, 401, 400, 413, 429 stay green; **429 hourly and daily each carry `window`** (RC-3); off-list account → 404 after the session; `context` stripped of unknown fields; a client-sent `appVersion` / `timezone` / `plan` dropped; server stamps them; `removed` deletes and suppresses stamping; redactor second pass; **RC-8:** failed timezone or plan read → key absent, submit still 201, warning logged; the largest allowed context fits 32 KiB; an over-cap context is dropped and the report stored; off-list order flag → 401 → 404 (Q-S3); no message, page or context value in logs; Pino with `correlationId` |
| Repository | `p_context` passed field by field, `p_user_id` from input only; `attachScreenshot` conditional update; `findRecentByReferenceForUser` scoped by `user_id` and time |
| Migrations | Text tests per the 1.4a set: one transaction, lock timeout, guards, signature and lockdown, old signature dropped, CHECK for the screenshot columns, bucket private with no policy, rollback order, paste safety |
| Upload route | Happy path; 401; flag off (either flag) → 404; off either list → 404; malformed reference → 404; another account's reference → 404; older than 15 minutes → 404; second upload → 409; **RC-9:** concurrent storage conflict → 409 and the winner's object **not** deleted; own upload then zero-row update → 409 and only this request's object deleted; wrong magic bytes → 400; over 1 MB → 413; over 1,600 px → 400; audit called with `{ reference }` only; logs carry outcome and size only |
| Context and redaction | Schema strict caps; redactor with emails, phones (local and international), card-like numbers, UUIDs, JWT and hex tokens; path normaliser |
| Recorder | Same promise and `Response` object; no `await`; original rejection seen by the caller; **one failed fetch, zero unhandled rejections**; `AbortError` ignored; other origin → no path; `Request` body never read (RC-3); only `x-correlation-id` read; status < 400 ignored; buffer 10; 15-minute window; installed once |
| Form and drawer (React Testing Library) | Button hidden when off; label hidden below `sm` with `aria-label`; opening makes **no `fetch`**; chips toggle with `aria-pressed`; hint counts code points after trim; Send disabled until 10; states: sending, success with reference and email or phone-only line, hourly and daily and not-stored banners keep text and chip; live region announcement; focus moves to heading / banner; Escape closes and discards; **SG-2: local and session storage empty after close; SG-3: hiding back on after reopen**; count n; each removal leaves the item out of the payload and adds its key; "Recent app errors" expands to the redacted lines (RC-11); no `console.*` in client code |
| Clone transform | Inputs, `placeholder` and `value` blanked always; frames, videos, canvases, other-origin images become sized blank boxes; portals, overlay and drawer removed; hiding on masks every text node, image, CSS background image (incl. `data:`), pseudo-element content, inline SVG (whole), `<picture>`, `<object>`, `<embed>`, `<option>` text outside safe-marked nodes (RC-5); safe-marked nodes kept; hiding off leaves text but still blanks inputs and frames; safe-mark pinned-list test (RC-12) |
| Compose (fake canvas) | One image per request; preview and upload come from the same composed canvas; strokes included; size retry then no picture |
| Capture | No capture call without an open action; 2-second budget drops a late result; failure path shows retake; capture chunk not imported statically (guard) |
| Drawing | Strokes from pointer events; Undo removes last; Clear removes all; retake discards; `drawn` flag |
| Screenshot delete (F.8) | Object removed before the row is updated; storage "not found" treated as removed; an orphan (object, no path) is removed (RC-9); a storage failure leaves the path and returns an error; `screenshot_deleted_at` set; second call is `not_found` with no audit; path built from ids only; conditional update scoped by `user_id` and the current path; audit `{ reference }` non-blocking |
| Storage repository and cleanup | Per method: path from the two ids only, `upsert: false` (RC-14); every `STORAGE_DESCRIPTORS` bucket is in the generated cleanup and anonymise SQL list (RC-2); migration 2 CHECK on `screenshot_deleted_at` |
| Support email | No context field rendered, and the drain's field list leaves context out (B-21, SA code review 10). No screenshot line and no admin link (F.7 dropped; Q-D1 answered "not now") |
| Purge, export, audit | Bucket descriptor and classification tests; export module pin; owner labels and neutral set; event registry and audience count pins; `test:bos-entitlements` |
| Context retention (Phase I) | Batch bound via select-then-`in` (RC-13), idempotence, screenshot columns untouched |

---

## 8. QA Manual Check

Recorded in the QA report. On Staging, draining through Drain now or a `CRON_SECRET` call (CR-18).

1. Every Business OS page: the button is there before Settings; on a narrow phone, icon only, read as "Report an issue".
2. Open: drawer from the right in English and from the left in Hebrew; page dimmed; focus inside; Tab stays inside; Escape and close work; focus returns to the button; DevTools shows no API request on open.
3. Send a report in English and in Hebrew: success shows the reference; the support inbox gets it once, **with no context block, no screenshot line and no admin link** (B-21, F.7 dropped); the acknowledgement arrives once in the right language.
4. Phone-only test account: no "We'll email you a copy."; success shows the phone-only line.
5. Sixth report in the hour → hourly banner, text kept; daily banner via a seeded counter.
6. Remove each detail: the stored report's `context` (checked read-only by DO or the main session) lacks it and lists its key under `removed`.
7. Screen reader (VoiceOver): success and failure are announced.
8. Screenshot on the seeded fixture page (Chrome desktop, iPhone Safari, low-end Android): hidden content is solid boxes; filled form fields empty; the Stripe or other cross-origin frame blank; the drawer and overlay absent; no network request during capture; time recorded on both phones (OQ-S16), **before the screenshot flag leaves Staging**.
9. Switch hiding off: preview shows content, and the received picture matches the preview.
10. Remove screenshot, Take it again; capture timeout path (throttled CPU) shows the retake state; upload failure (offline after the 201) shows "sent without the picture" and the report still arrives.
11. Circle the problem with mouse and with a finger: page does not scroll; Undo and Clear; strokes appear in the stored picture (checked by an admin through the storage console until 2.4a).
12. Data export includes "Reported issues".

---

## 9. New Patterns (CLAUDE.md rule 7)

| # | Pattern | Status |
|---|---|---|
| N-1 | In-browser DOM-to-picture capture library (direct pinned dependency) | Approved in principle (OQ-S13); **the pick needs SA approval after Phase E** |
| N-2 | Safe-to-show marking attribute `data-bos-safe-to-show` (and `data-issue-report-exclude`) read by the clone transform | **Approved** with RC-12 |
| N-3 | Global read-only `fetch` observer installed by the layout | Approved, with RC-3 |
| N-4 | Client-side composition and freehand drawing on a canvas, uploaded as one JPEG | Approved |
| N-5 | A dev-only fixture page for the trial and QA (flag-gated, unlinked) | Approved, with RC-10 |
| N-6 | Per-flag pilot allow-lists evaluated in the server layout | Precedent (boost, `planBadge` prop); not new |

---

## 10. Release Prerequisites

Not tasks in this workplan; each is owned elsewhere.

| # | Prerequisite | Owner |
|---|---|---|
| P-1 | **D-4:** the privacy policy and terms cover receiving screenshots and keeping them until we delete them, for support. Prerequisite for the screenshot flag on Pilot or Production | Barak |
| P-1a | ~~RC-R2: the screenshot flag waits for the admin view and delete~~ **Dropped by Offir (2026-12-11):** the user side ships end to end, screenshot included; the flag may go on when the user side is done. D-4 is the only Production prerequisite. The storage keeps the delete by report id for the admin side (F.8) | — |
| P-2 | ~~RC-13 purge before Production~~ and ~~D-3 retention fallback~~: **dropped** by Offir's decision of 2026-12-11 (B-20); SA confirmed (Q-S15) | — |
| P-3 | Context retention: 90 days (Offir decided; constant ships with Phase I) | — |
| P-4 | **D-1:** fail-closed is Offir's decision (SA treats it as final); BA records Offir as decider in the requirement | BA |
| P-5 | Hebrew copy drafted by BA (OQ-B14); toggle label decided by Offir (B-22). No Barak sign-off per PR (Offir) | BA |
| P-6 | Both migrations and the RC-2 cleanup regeneration applied once, each before its PR merges, after DO writes `## Environment changes` under `env-change-protocol` and SA reviews it (RC-6 e). **20261160 must be live before ANY deploy of this tree** (SA code review 6): the "Reported issues" export selects its four columns and is not behind the screenshot switch. **Done: Offir applied 20261159 and 20261160 to the live database on 2026-12-11; both checked clean.** 20261161 is still to apply, with the deploy that pins stamp `3e042cb23ab2206b` | DevOps, user pastes |
| P-7 | New variables set per environment under `env-change-protocol`: `BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED`, `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED` and the allow-list variables; M1 flag on Production with its pilot allow-list (1.5 row) | DevOps |
| P-8 | Staging sign-off per §8 | QA |

---

## 11. Risks

| # | Risk | Handling |
|---|---|---|
| K-1 | Six slices in one effort, against the one-slice delivery rule | Three PRs in order (§4.0), each reviewed on its own; Offir's call |
| K-2 | No capture library passes the trial (iOS memory, fonts, speed) | Phase E gates Phase G; A–D and F still ship, screenshot flag stays off |
| K-3 | Fail-closed pictures show little beyond layout | Accepted by D-1; the user can switch hiding off; more safe marks can be added later one by one |
| K-4 | The `fetch` wrapper interferes with Next.js or a library that checks `fetch` identity | Wrapper keeps `fetch.length` and returns the original promise; installed only behind the M2 flag on pilot accounts first |
| K-5 | Orphan storage objects if the conditional update fails after upload | Object deleted on a zero-row update; a failed delete is logged with the report id so an admin can remove it. No background sweep (B-20) |
| K-10 | Screenshots accumulate with no automatic deletion | Offir's decision (B-20). A business Reset keeps them (`never`, RC-1); **account deletion** removes them only through the regenerated cleanup and anonymise functions (F.1a, RC-2); the admin side gets the delete by report id (F.8) |
| K-6 | A user takes longer than 15 minutes between submit and upload | Upload runs right after the 201; past the window it is refused and the success screen says it was sent without the picture |
| K-7 | Sheet logical classes plus the `isRTL ? 'left' : 'right'` expression put the drawer on an unexpected side | Same expression as the product's other drawers; QA step 2 checks the physical side in Hebrew |
| K-8 | jsdom cannot prove pixel claims | RC-11 split: transform and compose tests in Jest, pixels by QA on real browsers |
| K-9 | Hebrew copy not ready when code is | Keys land with English and BA drafts; flag stays off until P-5 |

---

## 12. Open Questions

All of Dev's questions are answered (SA review, Offir). One new item for SA:

| # | For | Question / answer |
|---|---|---|
| Q-S1 | SA | **Answered: yes**, snapshot + `planLabel`, registered non-gate (D-9) |
| Q-S2 | SA | **Answered: layout read**, no extra auth or DB call (D-4) |
| Q-S3 | SA | **Answered: yes**, flag → 401 → list order on both routes (D-3) |
| Q-S4 | SA | **Answered: three lists, one parser**, intersection with M1 (D-2) |
| Q-S5 | SA | **Answered: yes**, with RC-6 (B.4) |
| Q-S6 | SA | **Answered: whole viewport, header and tabs safe**, no tag exceptions (D-14) |
| Q-S7 | SA | **Answered: exclude the files**; the four screenshot columns included (F.5) |
| Q-S8 | SA | **Answered: yes**; with Offir's slim email the line sits next to the admin link (D-21) |
| Q-S9 | SA | **Answered: only the two** (D-22) |
| Q-S10 | SA | **Answered: keep Phase I**, with RC-13 |
| Q-S11 | SA | **Answered: three PRs, in order, same day** (§4.0) |
| Q-S12 | Offir | **Answered: "Hide my details"** with its two sub-lines (B-22) |
| Q-S13 | SA | **Answered: in the app, behind a flag**, with RC-10 (E.1) |
| Q-S14 | SA | **Answered: names only** (D-12) |
| Q-S15 | SA | **Answered: confirmed**; F.8 accepted ahead of its caller |
| Q-D1 | SA | The slim support email links to `/admin/issue-reports/{reference}`, which answers 404 until 2.4a ships. Add the link now or with 2.4a? **Answered: not now.** The template is unchanged; the link arrives with the admin page (2.4a) (SA code review 17) |

---

## Files touched (build, 2026-12-11)

Built in the main workspace on `fix/chat-coverage-batch`, which holds other uncommitted work. **Shared** = the file already had other uncommitted changes before this build: it needs partial staging at commit (stage only the `issueReport.*` hunks).

| File | New / changed | Shared |
|---|---|---|
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | changed (one appended `issueReport.*` block each) | **shared: needs partial staging at commit** |
| `lib/utils/featureFlags.ts`, `lib/utils/__tests__/featureFlags.test.ts` | changed | no |
| `lib/admin/environment/catalogue.ts` | changed (2 flags, 3 pilot lists, the fixture flag) | no |
| `docs/feature_flags.md` (tracked as `docs/FEATURE_FLAGS.md`), `.env.example` | changed | no |
| `lib/business-os/issue-reports/issueReportAccess.ts`, `issueReportAccessView.ts`, `readIssueReportingAccess.ts` | new | no |
| `lib/business-os/issue-reports/issueReportContext.ts`, `issueReportRedact.ts`, `issueReportServerContext.ts`, `issueReportPlanLabel.ts`, `issueReportDevice.ts`, `issueReportPayload.ts`, `issueReportRecorder.ts`, `issueReportRetention.ts`, `issueReportCaptureFixtureFlag.ts` | new | no |
| `lib/business-os/issue-reports/issueReportSubmit.ts` | changed (`context` in the body, `ISSUE_REPORT_RATE_WINDOWS`) | no |
| `lib/business-os/issue-reports/__tests__/` 10 new test files | new | no |
| `app/api/business-os/issue-reports/route.ts` and its test | changed (RC-3 `window`, pilot list, context) | no |
| `app/api/cron/issue-reports/route.ts` and its test | changed (daily retention branch) | no |
| `lib/repositories/IssueReportRepository.ts` and its test, `lib/repositories/types.ts` | changed (`p_context`, `clearExpiredContextAllAccounts`) | no |
| `supabase/migrations/20261159_issue_report_submit_context.sql`, `supabase/SQL Scripts/20261159_issue_report_submit_context_rollback.sql`, `scripts/precheck-issue-report-submit-context.sql`, `scripts/check-issue-report-submit-context-migration.sql`, `supabase/migrations/__tests__/issue-report-submit-context.migration.test.ts` | new (**not applied**) | no |
| `.gitattributes` | changed (4 LF lines) | no |
| `lib/business-os/entitlements/__tests__/enforcementPoints.test.ts` | changed (non-gate entry) | no |
| `lib/business-os/data-export/exportModules.ts` and its test | changed (`issue_reports` on) | no |
| `lib/audit/ownerEventPresentation.ts` and its test | changed (two labels, one neutral) | no |
| `components/business-os/BusinessOSHeader.tsx`, `components/business-os/lazyDialogs.tsx`, `components/business-os/__tests__/lazyDialogs.guard.test.ts`, `app/business-os/layout.tsx` | changed | no |
| `components/business-os/issue-report/IssueReportDrawer.tsx`, `IssueReportDetails.tsx`, `IssueReportRecorderMount.tsx`, `__tests__/IssueReportDrawer.render.test.tsx`; `components/business-os/__tests__/headerReportAnIssueButton.test.tsx` | new | no |
| `hooks/useIssueReportSubmit.ts`, `hooks/useIssueReportSubmit.test.ts` | new | no |
| `app/business-os/dev/capture-fixture/page.tsx` | new (TEST ONLY, flag-gated, never on Production) | no |

No touched file uses `console.*` (all were 0 before; the new client code logs through `clientLogger`).

## Dev implementation notes (build, 2026-12-11)

| Item | Note |
|---|---|
| Migration number | **20261159** (20261158 is taken on a remote branch). Body md5 `ac183b309d704468f428962ae84e1a81`, recomputed by the text test. Not applied (Offir: localhost runs against production) |
| `p_context` only when present | The repository sends the key only with a context, so a submit without context works before and after the migration; the context flag must stay off until 20261159 is applied |
| Context flow | Browser: snapshot on open (device, recorder buffers), what is listed is what is sent; payload builder drops removed items. Server: strict outer body, stripped context, M2 gate, redacted again, stamps app version (short commit), time zone (null = not set; unread = absent), plan (snapshot + `planLabel`), removals applied, byte budget backstop |
| Retention | The cron runs one bounded batch (200) of context clearing during 03:00 to 03:59 UTC on every 5-minute run; response unchanged |
| Pilot list variable kind | The three lists use the catalogue's `list-boost-accounts` kind (it counts valid account ids with the same parser); the name is the boost one, the behaviour is generic |
| Copy | Hebrew drafted by Dev from the mockup for BA review (OQ-B14); Spanish drafts. "Hide my details" strings land with G.6 |
| Deviations visible now | X-3 (icon only below `sm`), X-4, X-5, X-6, X-7, X-9, X-12, X-14; plus **X-15**: the Sheet's own dimming (`bg-black/80`) is darker than the mockup's, because `components/ui/sheet` is used as is (RC-1) |
| Not built yet | The screenshot section (2.4b/2.4c): with or without its flag, the drawer opens with no picture. G-5 closing wording waits for it |
| Not run | No tsc, jest or build (Offir). The test plan's files are written |

---

## Files touched (build, part 2: Phases F, G, H, 2026-12-11)

| File | New / changed | Shared |
|---|---|---|
| `supabase/migrations/20261160_issue_report_screenshots.sql`, its rollback in `supabase/SQL Scripts/`, `scripts/precheck-issue-report-screenshots.sql`, `scripts/check-issue-report-screenshots-migration.sql`, `supabase/migrations/__tests__/issue-report-screenshots.migration.test.ts` | new (**not applied**) | no |
| `supabase/migrations/20261161_operator_test_account_cleanup_issue_report_screenshots.sql` and its rollback (GENERATED), `scripts/precheck-test-account-cleanup-issue-report-screenshots.sql`, `scripts/check-test-account-cleanup-issue-report-screenshots-migration.sql` | new (**not applied**) | no |
| `scripts/generate-test-account-cleanup-sql.ts` (chain constants), `scripts/test-account-cleanup-check.sql`, `scripts/test-account-cleanup-delete.sql`, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts` (stamp `3e042cb23ab2206b`), `scripts/__tests__/testAccountCleanupSql.test.ts` | changed (regenerated by the generator) | no |
| `lib/business-os/purge/descriptors.ts` (bucket descriptor `never`, four export columns), `lib/business-os/data-export/columnLabels.ts`, `lib/business-os/data-export/__tests__/exportClassification.test.ts` | changed | no |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts`, `lib/audit/__tests__/eventAudience.test.ts` | changed (two screenshot events) | no |
| `lib/repositories/IssueReportRepository.ts` and its test (four screenshot methods), `lib/repositories/IssueReportScreenshotStorageRepository.ts` and its test | changed / new | no |
| `lib/business-os/issue-reports/issueReportScreenshotFile.ts`, `issueReportScreenshotService.ts`, `issueReportScreenshotUpload.ts` and tests | new | no |
| `app/api/business-os/issue-reports/[reference]/screenshot/route.ts` and its test | new | no |
| `lib/business-os/issue-reports/capture/` (`issueReportCaptureMarks.ts`, `issueReportCloneTransform.ts`, `issueReportCapture.ts`, `issueReportCaptureLoader.ts`, `issueReportCompose.ts`) and `__tests__/` (transform, capture config, compose, capture guard, marks guard) | new | no |
| `components/business-os/issue-report/IssueReportScreenshot.tsx`, `IssueReportCaptureOverlay.tsx` | new | no |
| `components/business-os/issue-report/IssueReportDrawer.tsx`, `IssueReportDetails.tsx`, `__tests__/IssueReportDrawer.render.test.tsx` | changed | no |
| `components/business-os/BusinessOSHeader.tsx`, `components/business-os/__tests__/headerReportAnIssueButton.test.tsx` | changed (capture then open; icon only, Offir) | no |
| `app/business-os/layout.tsx` | changed (safe marks on header and tabs) | no |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | changed (a second appended `issueReport.*` block) | **shared: needs partial staging at commit** |
| `package.json`, `package-lock.json` | changed (`modern-screenshot` `4.7.0` exact; `npm audit` reports nothing for it) | no (clean before) |
| `.gitattributes` | changed (8 more LF lines) | no |

**Dev notes (F, G, H).** Migrations 20261160 (columns, CHECKs, private bucket) and 20261161 (cleanup and anonymise list the new bucket; generated) are written, not applied. **20261161 changes the cleanup version stamp:** applied before the code that pins `3e042cb23ab2206b` is deployed, the production Danger Zone and account deletion refuse with `function_out_of_date` until the deploy, so it is applied with the deploy, not for local testing. The screenshot repository methods read the 20261160 columns, so the screenshot switch must stay off until 20261160 is applied. F.7 dropped (slim email). Canvases are boxed under hiding only (a canvas becomes an image during the copy and cannot be told apart from our own images); recorded as a known limit. Inner scrollers other than the main page scroller show their top in the picture (QA to note).

---

## RC fold-in (SA workplan review, 2026-12-11)

| RC | Where folded |
|---|---|
| RC-1 bucket purge level `never` | F.5, K-10 |
| RC-2 account deletion reaches the bucket | F.1a, §7, K-10, P-6 |
| RC-3 fetch observer never rethrows; AbortError, other origin, `Request` body | D-11, C.4, §7 |
| RC-4 capture while the drawer is open | D-17a, E.3, G.6 |
| RC-5 complete clone transform; hook-after-copy entry criterion | D-16, E.1, E.3, §7 |
| RC-6 migration 1 lockdown, NOTIFY, deployed-call check, roll forward, environment section | B.4, P-6, §4.0 |
| RC-7 migration 2 pre-check and checker | F.1 |
| RC-8 context never risks the report | D-7, B.5, §7 |
| RC-9 delete only what this request wrote; F.8 removes orphans | D-19, F.8, §7 |
| RC-10 fixture page route, Preview deployment, dependency hygiene | E.1, E.3, G.1 |
| RC-11 error lines visible to the user | D-12, D.1, §7 |
| RC-12 mark constants and pinned-list test | D-15, G.5, §7 |
| RC-13 Phase I batch bound, `…AllAccounts` | I.1, §7 |
| RC-14 test gaps | F.2, §7 |
| Requirement RC-R8 (e) `screenshot_deleted_at` | F.1, F.5, F.8 |
| Requirement RC-R2 flag waits for the admin view and delete | P-1a, Overview; **dropped by Offir 2026-12-11** |
| Offir: toggle label, slim support email, no Barak sign-off per PR | B-22, B-21 (B.8 removed, D-21), header |

---

## SA Review Notes

**Reviewed by SA — 2026-12-11** (workplan review; no code exists)
**Status:** 🔄 **Approved with changes.** Implementation may start on Setup, A, B, C, D and I now. F starts once RC-1, RC-2 and RC-7 are in the task list. G and H start only after SA approves the Phase E pick, which must include RC-4 and RC-5. Nothing is applied to any database until DO's `## Environment changes` section exists and SA has reviewed it (RC-6).

Offir's decisions of 2026-12-11 are treated as final: no AI triage, the whole user side in one workplan, D-1 fail-closed, D-2 split, no automatic deletion of screenshots, context deleted after 90 days, D-4 as the only Production prerequisite for the screenshot flag. **RC-13 of my requirement review is superseded** for screenshots (Q-S15 below).

The plan fits the codebase well. It reuses the `planBadge` prop route, `createLazyDialog`, `sheet`, the boost allow-list parser, the store-first RPC, the 1.4a migration set and the `contact-documents` upload precedent, and it keeps every flag server-side. The facts I re-checked (F-2, F-10, F-13, F-15, the route's flag-then-session order) are correct. The changes below are about deletion coverage, the capture details that decide whether fail-closed is really closed, and migration safety.

### Required changes

1. **RC-1 — High — F.5, K-10: the bucket's purge level must be `never`, not `reset`.** `issue_reports` is `never('issue_reports', …)` (`descriptors.ts:1591`) on purpose: a business Reset must not erase support history. If the bucket copies `contact-documents` (`level: 'reset'`), a Reset deletes the pictures while the rows keep `screenshot_path`. The rows then point at nothing, and it breaks B-20 (only an admin deletes a picture). Use `level: 'never'`, `pathPrefix: '{user_id}/'`, with a `purpose` saying why. Correct K-10: account deletion does not go through the purge level (see RC-2).
2. **RC-2 — High — F.1: account deletion would leave the screenshots behind.** The test-account cleanup and account-anonymise SQL functions list buckets by name: `objects.bucket_id IN ('contact-documents', 'website-images', 'business-purge-snapshots')` (20261140 and siblings). `runAccountAnonymise` / `TestAccountCleanupRepository` also refuse to remove anything outside `STORAGE_DESCRIPTORS`. Add `issue-report-screenshots` to the function bodies by regenerating them (with the `CLEANUP_FUNCTION_VERSION` bump and its guard tests), in F's migration or a third migration applied with it. F.1's "no new FK expected" is the wrong check. Without this, a deleted account's pictures stay in our storage, which is a privacy defect. Add a test that every `STORAGE_DESCRIPTORS` bucket is in the generated SQL list, if none exists.
3. **RC-3 — High — D-11, C.1 to C.4: the fetch observer must not create its own rejections.** Return the original promise to the caller, untouched. The observer's own branch is `p.then(recordOk, recordFailure).catch(noop)` and **never rethrows**. A rethrow on the side branch produces an unhandled rejection for every failed request, which the recorder's own `unhandledrejection` listener then records twice. The caller still sees the original rejection because it holds the original promise. Also: (a) do not record `AbortError` (the Next router aborts RSC fetches all the time); (b) for a request to another origin, record method, status and "other origin", **never its path** (third-party paths can carry ids and tokens); (c) take the URL from a `Request` input's `.url` only, never its body. Add tests for (a) to (c) and for "one failed fetch, zero unhandled rejections".
4. **RC-4 — High — D-17, G.4, G.6: define how the app captures while the drawer is open.** "Take it again" and "switch hiding off" both capture after the drawer is open. Radix has then scroll-locked the body (padding and overflow changes) and set `pointer-events: none`. The clone drops the portal, but the page under it can lay out differently from the first picture. The workplan must say how this works: for example, hide the drawer visually without losing its state, wait one frame, capture, then show it again. Or use another approach the trial proves. Phase E must test that the hidden and unhidden versions of the same page have the same layout, and that a retake from the open drawer contains no drawer or dimming (SG-8).
5. **RC-5 — High — D-16, E.1, G.2: complete the clone transform, or fail-closed leaks.** With hiding on, outside safe-marked subtrees, these are also covered: CSS `background-image` (a `data:` URI renders without any fetch, for example a contact avatar); pseudo-element `content` (`::before` / `::after`); inline `<svg>`, because charts draw amounts as SVG `<text>`, so box the whole SVG; `<picture>`, `<object>`, `<embed>`; and `<option>` text. Always blanked, hiding on or off: `placeholder` and `value` attributes. **Entry criterion for the trial:** the library's clone hook must run **after** it copies live input values and computed styles into the clone. If it runs before, the copy undoes the blanking. Add every case to the fixture and to the transform tests.
6. **RC-6 — Medium — B.4 (migration 1).** (a) The new `issue_report_submit` needs an explicit `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` and then `GRANT … TO service_role`. Supabase's default privileges grant EXECUTE on new `public` functions to `anon` and `authenticated`, so "same lockdown" is not enough unless written out. The checker asserts it. (b) End with `NOTIFY pgrst, 'reload schema';`. (c) The checker proves that the call the **deployed** code makes (named arguments, no `p_context`) still resolves to the new function. The migration is applied before merge, so production runs old code against the new function. Dropping the old signature is correct: keeping both would make that call ambiguous. (d) The rollback is valid only before the code merges. After merge it would break submit (the new code sends `p_context`), so say "after merge: roll forward". (e) There is no `## Environment changes` section yet. DO writes it under `env-change-protocol` (both migrations, the cleanup regeneration of RC-2, the new variables of P-7) and SA reviews it before anything is applied or set.
7. **RC-7 — Medium — F.1 (migration 2).** The pre-check asserts that no row has `screenshot_path` set. If one does, the new "all NULL exactly when the path is NULL" CHECK fails mid-apply. The checker asserts: `public = false`, `file_size_limit` 1 MB, mime list `image/jpeg`, and **zero** policies on `storage.objects` whose definition names the bucket. Per supabase-ops 2b, those rows must read FAIL before the apply.
8. **RC-8 — Medium — B.5: the context never puts the stored report at risk (CR-6).** A failed timezone or plan read must not fail or hold up the submit. It leaves that key **absent** (unknown), which is different from `timezone: null` ("not set"), the same NULL-versus-unknown rule CLAUDE.md sets for timezone. Logged as a warning. The schema caps (10 entries, string caps, six removed keys) must guarantee a maximal context fits under the 32 KiB CHECK, proved by a test that builds the largest allowed context. If the context still does not fit, the report is stored without it and the event is logged. Drop "oversize context refused" from §7. The outer body cap (413) stays.
9. **RC-9 — Medium — D-19, F.8: delete only what this request wrote.** With the fixed path and `upsert: false`, a second concurrent upload gets a storage conflict. Answer 409 and **never delete the object**, because it belongs to the request that won. Delete the object only when this request's own upload succeeded and the conditional update matched no row. In F.8, always try to remove the fixed path (a "not found" from storage counts as removed), then null the columns only if they are set. That way an orphan left by a crashed upload can still be removed, instead of returning `not_found` and leaving the object in storage.
10. **RC-10 — Medium — E.1, N-5, Q-S13: the fixture page as written would not route.** In the App Router, a folder whose name starts with `_` is private and is never routed, and `app/business-os/__dev__/` starts with `_`. Use a normal segment (for example `app/business-os/dev/capture-fixture/page.tsx`). Make it `notFound()` unless the environment is not Production **and** its own server flag is on. Use invented content only, with no database reads. The phones need a Preview deployment with that flag set, not localhost: localhost runs against the live database. Trial installs are not committed. Only the pick lands, in G.1: exact version, licence recorded, install scripts checked, `npm audit` clean for it.
11. **RC-11 — Medium — D-12, D.1: the user must be able to see the error lines.** The redactor catches emails, phones, ids and tokens, but not a client's name inside one of our own error messages. §4.4 promises every item "in plain language". The "Recent app errors" row expands to show the exact redacted lines that will be sent (type and message, no stack), so the user can judge and remove them. A count alone is not enough here. "Failed requests" carries only method, pattern and status, so a count is fine there.
12. **RC-12 — Low — D-14, D-15, G.5: the safe mark is reviewed every time it is used.** Put both attribute names (`data-bos-safe-to-show`, `data-issue-report-exclude`) as constants in one client-safe module. Add a pinned-list test of the files that carry the safe mark, so every new safe mark shows up as a deliberate, reviewed diff. Under fail-closed, the safe mark is the only thing that can reveal content. BA amends SG-5 to match: whole viewport, launch set = header and tabs.
13. **RC-13 — Low — Phase I.** PostgREST cannot `UPDATE … LIMIT`, so bound the batch as select ids (limit N, oldest first, `context IS NOT NULL`) and then update `.in('id', ids)`, or use a small RPC. The cross-account repository method is named `…AllAccounts`, with a comment on why the service role is used (cron, tenant-isolation-guard). The 90-day constant lives in one place and ships only after P-3.
14. **RC-14 — Low — §7 test gaps.** Add: storage repository unit tests per method (path built from the two ids only, `upsert: false`); SG-2 local and session storage empty after close; SG-3 hiding back on after reopen; the RC-3, RC-8 and RC-9 cases; the RC-2 bucket-list test. Every new route and module logs through Pino with `correlationId` (new-api-route). Client code never logs to the console.

### Answers to Dev's open questions

| # | Answer |
|---|---|
| Q-S1 | **Yes (D-9).** `readPlanBadge` is null except for Founding Partners, so it cannot be the source. `issueReportPlanLabel.ts` reads the snapshot and `planLabel` (`planPresentation.ts:204`) for display only. Register it in `KNOWN_NON_GATE_IMPORTERS` with `symbols` matching its imports exactly and a `why` that says "display of the plan name in a support report; never refuses anything". Run `npm run test:bos-entitlements`. A failed read follows RC-8 |
| Q-S2 | **The layout read (D-4).** It covers the footer before submit, which a field on the 201 cannot do, and it uses the same classifier as the drain. It reads the email from the layout's existing user and must add **no** extra `getUser()` or database call to the layout (every Business OS page pays for it). No route change |
| Q-S3 | **Yes.** Order: flag off → 404 (before the session, SA Q6) → no session → 401 → account not on the list → 404. Same rule on the upload route for both flags and both lists |
| Q-S4 | **Three lists, one parser.** The screenshot list will be narrower than the M1 list (D-4), so the lists cannot be shared. The effective list for context and screenshot is the intersection with the M1 list, matching "forced false when M1 is off". Unset = everyone once the flag is on; set but every entry invalid = nobody, logged. One helper in `issueReportAccess.ts`, tested once |
| Q-S5 | **Yes (D-6)**, with RC-6 |
| Q-S6 | **Yes, the whole viewport, header and tabs safe at launch.** The payment banner shows amounts and sits outside the scroll area. Scoping to the main area would leak it. No tag-based exceptions (`<th>`, `<button>`, `<label>`): a button can carry a client's name, and a tag rule is the "decide from content" approach D-1 rejected. More safe marks are added one at a time later under RC-12. BA amends SG-5 (it names a wider launch set and "main content area"; the stricter setting wins) |
| Q-S7 | **Exclude the files**, with `FILES_NOT_EXPORTED`, as both file buckets already do (MX-7); the export cannot carry files. This supersedes RC-10's "included" (BA to amend §4.5; Barak informed, not blocking). The three new columns are **included** in `ISSUE_REPORTS_EXPORT` (the owner can see a picture was sent, and whether hiding was on); `screenshot_path` stays excluded as it is now |
| Q-S8 | **Yes.** "Screenshot: attached" or "none", no link and no image (SG-12, SG-13). The line gains the admin-page link in 2.4a |
| Q-S9 | **Only the two the 1.5 row names.** The screenshot events stay `'bos'` (operator audience) with no owner label until "My reports" |
| Q-S10 | **Keep Phase I.** It is small and independent, and it ships the 90-day rule the privacy policy will describe. RC-13 applies |
| Q-S11 | **Three PRs, merged in order, same day if Offir wants them together.** PR-1: Setup, A, B, C, D, I and migration 1 (the form with context, no picture). PR-2: F, migration 2 and the RC-2 cleanup regeneration (server half, tested with a fixture JPEG, flag off). PR-3: the Phase E result, G and H (the dependency and the capture code). Why: each migration rides with the code that needs it; the new dependency and the capture code are the riskiest part and gated by the trial, so a failed trial (K-2) does not hold back PR-1 and PR-2; one PR across six slices is too big for a careful code review; a capture regression can be reverted without pulling the form. Every flag is off by default, so any merge order on that sequence is safe. One commit per PR (ship drill). If Offir still wants one PR, SA accepts it only with a code review per phase recorded here |
| Q-S12 | See "Toggle label" below |
| Q-S13 | **In the app, behind a flag**, with RC-10's corrections. It needs the real CSS, fonts and layout, which a page outside `app/` would not have |
| Q-S14 | **Names only, with "Added by our server" (D-12).** Showing the values would need a read on open, which SR-1 forbids |
| Q-S15 | **Confirmed.** RC-13 is superseded: no automatic screenshot deletion, no 2.5 prerequisite for the flag. F.8 is accepted ahead of its caller: `import 'server-only'`, no route in this workplan, and the 2.4a route must take `ownerUserId` from an `…AllAccounts` read behind `requireAdmin`. Two consequences: account deletion must reach the bucket (RC-2), and the policy text (D-4) must say pictures are kept until we delete them |

### Toggle label (fail-closed)

"Hide names and amounts" promises less than fail-closed does (everything except the header and tabs is covered), and it suggests the rest of the page is visible. Proposed English, no em dash, for Barak's approval; Hebrew from BA:

- Toggle: **"Hide page content"** (`aria-pressed`)
- Line under it while on: **"Only the page layout shows. Turn this off to show what's on the page."**
- Line under it while off: **"The picture shows the page as you see it."**

### Phase order and gates

The order is correct. Setup → A → B, C, D (B before C and D for the schema). E gates **G and H** (H draws on G's canvas), and the pick needs SA approval covering RC-4 and RC-5. F and I are independent of E and may run alongside. J last. A failed trial stops G and H only.

### New patterns (rule 7)

N-1: approved in principle; the pick waits for Phase E. N-2: approved: `data-bos-safe-to-show`, with RC-12. `data-issue-report-exclude` is approved under the same rule. N-3: approved, with RC-3. N-4: approved. N-5: approved, with RC-10. N-6: not new.

### For Offir

- **The support inbox keeps every report's context forever.** The 90-day deletion reaches only the database copy, not the support email. The privacy policy (D-4) should say so, or the support email should carry less (for example, counts only).
- D-1 still names Barak as the decider in the requirement (P-4); BA records Offir as decider or Barak confirms.
- RC-2 adds a regeneration of the account-deletion SQL to the server half. Without it, deleted accounts keep their screenshots.

### Approval

[x] Workplan approved with changes. Setup, A, B, C, D and I may start once RC-3, RC-6, RC-8, RC-11 and RC-13 to RC-14 are folded into the tasks. F once RC-1, RC-2, RC-7 and RC-9 are folded in. G and H after SA approves the Phase E pick (including RC-4, RC-5, RC-10). No migration is applied until DO's environment section is SA-reviewed.

### Offir's waiver — 2026-12-11

Offir: "do not worry about performance." **Waived:** the 2-second median on devices, the chunk-size record, the low-end Android run, and the Preview-only requirement. **QA tests on localhost.** **Kept (functional):** no network request during capture; the hiding is correct (inputs blanked, content boxed, safe header and tabs shown); a retake with the drawer open shows no drawer or dimming; the report still sends when capture or upload fails. The 2-second timeout stays in code as a safety net.

### SA Phase E ruling — 2026-12-11

**Status:** ✅ **`modern-screenshot` 4.7.0 approved to build G and H on, conditionally.** The device measurements and the RC-4 retake test move to QA (Offir's decision); PR-3 does not merge until QA passes them. `@zumer/snapdom` 3.10.0 is the fallback.

SA checked the registry: 4.7.0, MIT, published 2026-04-16, **no runtime dependencies**, no `preinstall` / `install` / `postinstall` (its `prepare` runs only for git installs, not from the npm tarball). Not in `node_modules` yet, so the RC-5 hook order rests on Dev's source read; QA's fixture run confirms it (below). No site-wide CSP exists today (only `app/invite/layout.tsx` sets one), so nothing currently blocks `blob:` / `data:` pictures on Business OS pages.

**Build conditions (G.1 to G.3, code review checks each):**
1. Exact pin `"modern-screenshot": "4.7.0"` (no `^` / `~`), lockfile updated, licence recorded, `npm audit` clean for it.
2. Only `issueReportCapture.ts` imports it, and only that module is reached by `import()` from the click handler (B-9 guard test). The library is never imported by the header, drawer, `lazyDialogs.tsx` or any server file.
3. Fetch blocking in one config object, not scattered: a `fetchFn` that answers **every** image URL with a placeholder (no network); fonts limited to our own same-origin cached files (same-origin-only `fetchFn` or `font: false`; never `bypassingCache`); **no worker** (no `workerUrl`, worker count 0) so no extra script request or `worker-src` need. A unit test asserts the config passed to the library (fetchFn returns without calling `fetch` for an other-origin and a same-origin image URL).
4. The D-16 transform runs as `onCloneEachNode` / `onCloneNode` only; it does not rely on any library option to blank inputs.
5. 2-second budget enforced by our own timeout around the call (B-14), failure goes to the "couldn't take a picture" path.
6. CSP: if anyone adds a CSP to Business OS later, it must allow `img-src blob: data:` for the preview. Note it in the capture module's header comment; QA confirms no CSP console errors.

**QA pass criteria (Offir's computer and phone, Preview deployment with the fixture flag, never localhost):** on Chrome desktop, iPhone Safari and one low-end Android:
- capture under 2 s on the fixture page (median of 3), no tab crash;
- network log during capture: **zero** requests except our own fonts served from cache; zero to other origins; zero image or frame requests (RC-7);
- capture chunk size recorded (compressed) and absent from first load and the drawer chunk;
- fixture correctness: filled inputs and `placeholder`s blank, every RC-5 case boxed with hiding on, frames / video / other-origin image blank, Hebrew RTL and oklch colours render;
- RC-4: hidden and unhidden captures of one page share one layout; a retake with the drawer open shows no drawer and no dimming.

**Fallback:** any device over 2 s or any leaked request → swap to `@zumer/snapdom` 3.10.0 with the same conditions, after Dev reads its `afterClone` order (RC-5) and confirms its fetch can be stopped; SA re-approves that swap before merge. If both fail, the screenshot flag stays off and PR-3 ships without capture.

### SA Code Review — 2026-12-11

**Reviewed by SA — 2026-12-11** (code review of the files in both "Files touched" tables; the three dictionaries reviewed for `issueReport.*` only; plus the coordinator's StrictMode fix to the drawer, capture and compose). Nothing run: no tsc, jest or build (owner's rule). The `modern-screenshot` 4.7.0 source in `node_modules` was read to check the hook order and what the library does on its own.
**Status:** 🔄 **Changes required.** Items 1 to 7 are fixed before QA starts. Items 8 to 12 are fixed before PR-3 merges. The rest are optimisations.

**What holds up.** Flags are read on the server, named `is…Enabled`, and the routes check them in the order flag, then 401, then pilot list. The recorder hands back the original promise, its side branch never rethrows, `AbortError` is ignored, other-origin requests carry no path, and only `x-correlation-id` is read (RC-3). The context schema strips unknown keys inside a strict body; the server redacts again, stamps its own fields, honours `removed`, and leaves a key absent (not null) when a read fails (RC-8). Context is stored in the same transaction as the report (D-6). Migration 20261159 drops the old signature, revokes and grants explicitly, and ends with `NOTIFY`. Its checker can fail, and I recomputed both function-body md5 values (`b2023940…`, `ac183b30…`): they match the files. The screenshot write is a conditional update scoped by `user_id`; the path is built from the session user and the stored id; storage uses `upsert: false`. The bucket purge level is `never` (RC-1) and 20261161 adds it to the cleanup list (RC-2), with a test that every descriptor bucket is in the list. The library hook order is confirmed: `onCloneNode` runs on the finished root after values, computed styles and pseudo-elements are copied, and before embedding (RC-5). `fetchFn` answers every image, `font: false`, and there is no worker. The retention batch selects ids first, then updates (RC-13). The plan-label non-gate entry is in place and its symbols match. No `console.*` in any touched file. The header is the flag icon only (X-3, Offir).

**StrictMode fix (coordinator): accepted.** In a StrictMode double mount, cleanup and remount run in the same commit and the refs survive, so `mountedRef` is true again before the deferred release runs. On a real unmount it stays false and the canvases are freed. The zero-size guards in capture and compose are correct belts. **Tests owed:** (a) `issueReportCapture.test.ts`: a `draw` stub returning a 0×0 canvas gives `{ ok: false, reason: 'failed' }`; (b) `issueReportCompose.test.ts`: a 0-width base never calls `drawImage` on the fake context and still returns a canvas; (c) `IssueReportDrawer.render.test.tsx`: render inside `<React.StrictMode>` with an `initialShot` canvas of 10×10, then assert it is still 10×10 after mount and after `jest.runAllTimers()`; unmount, run the timers, and assert it is 0×0.

### Code Review Comments

1. `lib/business-os/issue-reports/capture/issueReportCapture.ts:65-81` + `issueReportCloneTransform.ts:69-83`. **High.** The library's own cloners run **before** our transform, and three of them break the kept functional criteria.
   - (a) `cloneVideo` puts the source back on a copy and loads it (`crossOrigin = 'anonymous'`), which is a network request during capture (RC-7). It then waits for `seeked` with no timeout. For a `<video>` with no data, like the fixture's, that event never fires, so the library hangs and **every capture on that page times out**.
   - (b) `cloneIframe` copies a **same-origin** frame's whole document as an `<html>` element, not an `IFRAME`, so `EMPTIED_TAGS` never sees it. With hiding off, the frame's content shows (SG-7 says frames are always blank). This includes `srcdoc` previews.
   - (c) `waitUntilLoad` waits for every unloaded `<img>`/`<video>` in `<body>` for up to `timeout`, which is set to 2,000 ms, the same as our budget. One lazy or stalled image makes every capture time out.
   - **Fix:** in `filter`, return false for `VIDEO`, `AUDIO`, `IFRAME`, `OBJECT`, `EMBED`, so the library never clones them. Set the library `timeout` to about 300 ms, well under the budget. Add transform or config tests for both. QA checks that the fixture capture succeeds and its network log stays empty.
2. `components/business-os/issue-report/IssueReportDrawer.tsx:179-208` + `IssueReportScreenshot.tsx:118`. **Medium.** Path: turn "Hide my details" off, then "Take it again", then turn hiding back on. The retake set `hiddenBase` to null, so `composed` becomes null while `shotView` is still `'picture'`. The section then renders nothing: no picture, no toggles, no Remove, no retake. **Fix:** in the hide-on branch of `toggleHide`, if `hiddenBase` is null, capture a hidden picture (or set `shotView` to `'failed'`, which offers "Take it again"). Add an RTL test for this path.
3. `app/api/business-os/issue-reports/route.ts:192-236`. **Medium.** The server pass on `page` (D-5, task A.8 "client and server pass") is missing. A client that sends a raw id stores it, and it reaches the support email. **Fix:** `page = normaliseIssueReportPath(page, ISSUE_REPORT_PAGE_MAX_LENGTH)` before `issueReportAreaOf`. Add a route test: a raw-UUID page is stored as `:id`.
4. `app/api/business-os/issue-reports/[reference]/screenshot/route.ts:186-195`. **Medium (RC-9).** When `attachScreenshot` returns an **error**, nobody knows whether the update ran (for example, a timeout after the commit), yet the route deletes the object. The row could then point at nothing. **Fix:** remove the object only when the update returned `attached: false`. On an error, leave the object, log `screenshot_orphan_possible` with the report id, and answer 500 (F.8 cleans orphans). Update the route test.
5. `components/business-os/BusinessOSHeader.tsx:97-115`. **Medium (B-14, "a capture that can hang the drawer").** `await loadIssueReportCapture()` runs outside the 2-second budget. On a slow or stalled chunk download, the overlay stays up and the drawer does not open until the import settles. **Fix:** start one budget at the tap and race the import plus the capture against it. On timeout, open the drawer with the "couldn't take a picture" state. Test it with a never-resolving loader.
6. `lib/business-os/purge/descriptors.ts` (`ISSUE_REPORTS_EXPORT` columns) with PR order. **Medium.** The export now selects the four 20261160 columns, and it is not behind the screenshot switch. If this code is deployed before 20261160 is applied, the "Reported issues" export fails. **Fix:** keep these columns in PR-2 (the export `on: true` stays in PR-1 with the old column list), or state in §10 / P-6 that 20261160 is applied before **any** deploy of this tree, not just before the screenshot switch. DO's environment section must say the same.
7. `scripts/check-issue-report-screenshots-migration.sql:33-36` and migration post-condition 4. **Medium (a guard that cannot fail).** "No policy names the bucket" reads ok before and after, and it misses a blanket `storage.objects` policy with no `bucket_id` filter (for example, a dashboard-made "own folder" policy, `foldername(name)[1] = auth.uid()`). That policy would open this bucket to the owner through the API. **Fix:** add a row, and a post-condition, saying every policy on `storage.objects` for `anon`, `authenticated` or `public` mentions `bucket_id`. Keep the zero-policy row, marked as "ok before and after".
8. `IssueReportDrawer.tsx:498-501`. **Low-Medium.** "Send report" stays enabled while a retake or toggle capture is running. The overlay does not block it (body `pointer-events: none` passes clicks through to the drawer). A send then goes without the picture and does not say so. **Fix:** `disabled={!canSend || capturing}`.
9. `lib/business-os/issue-reports/issueReportScreenshotUpload.ts:19-23`. **Low-Medium.** The upload has no timeout. A hung upload keeps "Sending…" up forever although the report is already stored. **Fix:** use an `AbortController` with about 20 s; on abort, return false so the success view says "sent without the picture".
10. B.8 / B-21. **Low-Medium (privacy pin).** The promised test that no context field appears in the rendered support email does not exist. **Fix:** add it to the support template or drain test: a report with a full context renders none of its values.
11. `lib/business-os/issue-reports/__tests__/issueReportRecorder.test.ts` ("nothing is awaited on the caller path"). **Low.** It cannot fail: `order[0]` is always `'caller'`, because nothing else pushes first. **Fix:** assert that the caller's `.then` runs before the recorder's branch records, for example by checking that `readIssueReportRecorder()` is empty inside the caller's `.then`. Or delete the test and rely on the identity test.
12. `issueReportServerContext.ts:107-117`. **Low (RC-8 "never holds up").** The time zone and plan reads have no time limit. **Fix:** race each against about 1.5 s. A timeout counts as unread: the key is left out and a warning is logged.
13. `[reference]/screenshot/route.ts:109-116`. **Low.** The body cap trusts `content-length` only. A chunked body is parsed in full (Vercel's 4.5 MB limit is the only cap). Use the submit route's streaming `readBody` approach or accept this explicitly in a comment.
14. `lib/utils/featureFlags.ts` (`isIssueReportScreenshotEnabled` doc). **Low.** It still says the switch waits for RC-R2, which Offir dropped (P-1a). Correct the comment.
15. `issueReportCloneTransform.ts:77-81`. **Low.** "A direct body child containing any `role="dialog"`" would drop the whole app root if a page ever rendered an open inline dialog. The picture would come out blank (safe, but useless). Narrow it to Radix portals (`[data-radix-portal]`, or a child whose own child carries `data-state` together with `role="dialog"`).
16. `issueReportCapture.guard.test.ts` (value-import regex). **Low.** A multi-line `import {\n … } from '…/issueReportCapture'` escapes the line-by-line check. Match against the whole file with a multi-line regex.
17. §6, §7 (Support email row), §8 step 3. **Low.** These still describe the screenshot line and admin link, which F.7 / B-21 dropped (the template is unchanged). Bring the plan in line, or record Q-D1 as answered "not now".

### Optimisation Suggestions
- `IssueReportDrawer.tsx:163`: `composed` makes a new full-size canvas on every stroke point, and the old ones are never released. Compose the preview incrementally, or release the previous canvas in an effect (G.8).
- `issueReportScreenshotService.ts`: wrap the `audit(...)` call in `try` so a synchronous throw from a stubbed audit cannot break "never throws".
- `issueReportRedact.ts:104`: slugs of 16+ characters that mix letters and digits (for example `invoice-2024-reminders`) become `:id`. That is harmless, but the support team loses that page name.

### QA must run (owner's permission per run)
- Jest: every new and changed test in both "Files touched" tables, notably `lib/business-os/issue-reports/__tests__/*`, `lib/business-os/issue-reports/capture/__tests__/*`, `components/business-os/issue-report/__tests__/*`, `components/business-os/__tests__/{headerReportAnIssueButton,lazyDialogs.guard}.test.tsx`, `hooks/useIssueReportSubmit.test.ts`, both route tests, the cron test, `lib/repositories/__tests__/IssueReport*`, `supabase/migrations/__tests__/issue-report-*.migration.test.ts`, `scripts/__tests__/testAccountCleanupSql.test.ts`, `lib/audit/__tests__/*`, `lib/business-os/data-export/__tests__/*`, `lib/utils/__tests__/featureFlags.test.ts`, the catalogue drift guard. Then `npm run test:bos-entitlements`. Then the typecheck filtered to touched files, checking it did not die. Clear the Jest cache afterwards.
- Manual (Offir's waiver keeps these): on the fixture page and one real page, a capture with an empty network log, hiding correct, a retake with the drawer open showing no drawer or dimming, and a report that still sends when capture or upload fails. Include item 2's path and a page with a `<video>` (item 1).

### Code Approved for QA: **No.** Yes once items 1 to 7 are fixed and the StrictMode tests (a) to (c) are added. SA re-checks only those diffs.

---

### Dev response to SA Code Review — 2026-12-11

**Live state (coordinator's read, 2026-12-11).** Offir applied **20261159** and **20261160** to the live database tonight; both checked clean. State read: **one** `issue_report_submit`, the **8-parameter** version; **5** screenshot columns on `issue_reports` (`screenshot_path` plus the four of 20261160); the bucket `issue-report-screenshots` **private, 0 policies**. 20261161 is **not** applied (it waits for the deploy that pins `3e042cb23ab2206b`). Offir then submitted **R-FEZQ9CNV** from localhost: stored correctly with its context and a **66 KB** JPEG, hidden and drawn; its two outbox rows (support email, acknowledgement) are pending for the drain.

| # | Fix | Where | Test |
|---|---|---|---|
| 1 | `filter` returns false for VIDEO, AUDIO, IFRAME, OBJECT, EMBED (`ISSUE_REPORT_FILTERED_TAGS`), so the library never clones, reloads or waits on them; library `timeout` 300 ms (`ISSUE_REPORT_LIBRARY_TIMEOUT_MS`), under the 2 s budget | `issueReportCloneTransform.ts`, `issueReportCapture.ts` | transform test (five tags filtered), capture config test (timeout ≤ 500) |
| 2 | Hiding back on with no hidden picture takes one; if that fails, the failed state with "Take it again" | `IssueReportDrawer.tsx` `toggleHide` | two RTL tests (success and failure paths) |
| 3 | Server pass on the page: `normaliseIssueReportPath` before the area map (A.8) | submit `route.ts` | route tests: a raw UUID and an all-digit segment stored as `:id`, area kept |
| 4 | On an attach ERROR the object is left, `screenshot_orphan_possible` logged, 500; removed only when the update matched no row | screenshot `route.ts` | route test rewritten |
| 5 | One 2 s budget from the tap covers the code download and the capture (`captureWithinTapBudget`), used by the header and the drawer | `issueReportCaptureLoader.ts`, header, drawer | never-settling loader, slow capture, failed download, in-time cases |
| 6 | Recorded above and in P-6: both migrations live; 20261160 before any deploy of this tree | workplan | — |
| 7 | Checker row 7: every `storage.objects` policy for anon, authenticated or public mentions `bucket_id`. Checker file only; the applied migration is not edited and nothing is re-applied | `scripts/check-issue-report-screenshots-migration.sql` | migration text test counts 7 rows and pins the predicate |
| 8 | Send disabled while a picture is being taken | drawer | RTL test |
| 9 | Upload aborted after 20 s; reads as "sent without the picture" | `issueReportScreenshotUpload.ts` | new upload test (abort, 409, no answer) |
| 10 | No context in the support email: template render with a full context shows none of it; the drain's `emailReportOf` field list pinned | `lib/email/templates/__tests__/issueReportSupport.test.ts` | as named |
| 11 | Recorder test rewritten so it can fail: a pending fetch returns the identical promise at once; a throwing header read in the recorder branch never reaches the caller. (SA's literal suggestion would assert the opposite of the real order: the recorder's handler is attached first, so it runs first; the caller still never waits on it) | recorder test | as named |
| 12 | Time zone and plan reads raced against 1.5 s; a timeout is unread (key absent, warning) | `issueReportServerContext.ts` | never-answering reads test |
| 13 | Accepted explicitly in a comment: a chunked body is bounded by the platform limit; the 1 MB file rule still applies | screenshot `route.ts` | — |
| 14 | Flag comment no longer mentions RC-R2 | `featureFlags.ts` | — |
| 15 | Portal rule narrowed: a body child is dropped only when one of its OWN children is the dialog or has `data-state` | transform | inline-dialog test |
| 16 | Value-import guard matches the whole file, so a multi-line import is caught | capture guard test | positive and negative controls |
| 17 | §7 support email row, §8 step 3 and Q-D1 aligned with the slim email (no screenshot line, no link) | workplan | — |
| StrictMode (a), (b), (c) | The coordinator's fix kept; tests added: 0 x 0 canvas is a failed capture; 0-width base never reaches `drawImage`; inside `<StrictMode>` the picture stays 10 x 10 through mount and timers and is 0 x 0 after unmount and timers | capture, compose, drawer tests | as named |
| Optimisation | Audit call in the delete service wrapped in `try` (a synchronous throw cannot break "never throws"). Not done: releasing each superseded composed canvas (an effect cleanup would also run on the StrictMode remount and free the live preview; left for a follow-up with the same mounted guard) | `issueReportScreenshotService.ts` | — |

**Email redesign (coordinator at Offir's request, 2026-12-11; built on, not reverted).**

| # | Task | Done |
|---|---|---|
| E-R1 | `lib/email/templates/__tests__/issueReportSupport.test.ts`: subjects `[Bug] / [Question] / [Idea] Issue report R-…` and none without a hint; rows test reads the new layout (reference in the heading, type as the label and on the first text line, "What they wrote" first); "Not chosen" for no hint; escaping, isolation, determinism and no-context tests kept. `issue-report-acknowledgement.test.ts`: the drift guard now pins all ten fields (subject, eyebrow, heading, intro, reference label and note, next heading, three steps, write to us, sign-off) to the document; subjects `We got your report ({reference})` / `קיבלנו את הדיווח שלך ({reference})` with no dash; the steps numbered 1 to 3 and the reference in its panel; the promise and digit checks read every field; escaping, isolation, determinism and source scans kept | ✅ |
| E-R2 | `docs/requirements/BUSINESS_OS_ISSUE_REPORT_ACKNOWLEDGEMENT_TEMPLATE.md` §2 and §3 rewritten as ten text blocks each, marked "Changed 2026-12-11 (Offir)", the old text kept as "Was" in prose (not a text block, so the drift guard reads only the new one); Change History row added | ✅ |
| E-R3 | The 50-character log rule: the drain never logs a subject; the transport logs its first 50 characters. The longest new subjects are `[Question] Issue report R-XXXXXXXX` (34) and the Hebrew acknowledgement with its two isolates (about 36), so each is logged whole, and each holds only the type word and the reference (CR-7, SR-9). The drain test's log sentinels and the two subject assertions were updated to the new subjects | ✅ |

Nothing run (no tsc, jest or build), nothing applied, nothing committed. Files touched by these fixes are all in the two "Files touched" tables already, plus `lib/email/templates/__tests__/issue-report-acknowledgement.test.ts`, `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts` and the template document (the two templates themselves are the coordinator's change); none is newly shared (the dictionaries were not touched). New test file: `lib/business-os/issue-reports/__tests__/issueReportScreenshotUpload.test.ts`.

### SA Code Re-review — 2026-12-11

**Reviewed by SA — 2026-12-11** (only the diffs of items 1 to 17, the StrictMode tests, and the coordinator's redesign of both emails with their tests and the template document). Nothing run (owner's rule).
**Status:** ✅ **Code approved for QA.** Nothing blocks QA. The two "before the screenshot flag" conditions and the low items below do not hold QA back.

**Items 1 to 7: fixed.**
1. Media and frames never reach the library's cloners (`filter` drops VIDEO, AUDIO, IFRAME, OBJECT, EMBED); library `timeout` 300 ms. Both tested.
2. Hiding back on with no hidden picture takes one, or shows the failed state with "Take it again". The tests go through Remove first, which is correct: "Take it again" is only offered in the removed or failed view. Both paths tested.
3. The submit route normalises `page` before the area map; raw UUID and all-digit cases tested.
4. On an attach error the object is left and `screenshot_orphan_possible` is logged; removal only on "matched no row". Correct under RC-9.
5. `captureWithinTapBudget` starts one 2 s timer before the `import()` and is used by the header and the drawer; never-settling loader tested.
6. Recorded: 20261159 and 20261160 are live, so the export columns are safe in any PR order.
7. Checker row 7 added and pinned by the text test. Not editing the applied migration is correct.

**Items 8 to 17: fixed.** Send is disabled while capturing; the upload aborts after 20 s; the no-context render test and the drain field-list pin exist; the flag comment and §7, §8, Q-D1 are aligned.

**StrictMode tests (a) to (c): present and able to fail.** (a) 0×0 canvas gives `failed`. (b) a 0-width base never calls `drawImage` and still returns a canvas. (c) in `<StrictMode>` the picture stays 10×10 through mount and timers, and is 0×0 after unmount and timers. The compose stub keeps jsdom away from a real `drawImage`.

**Ruling: recorder test (item 11). Dev is right.** Promise reactions run in the order they were attached. The recorder attaches its branch before it returns the promise, so its branch runs first, and my suggested assertion would have failed on correct code. The rewritten tests (the same pending promise handed back at once; a throwing header read in the branch never reaching the caller) prove the two facts that matter, and each fails if the wrapper awaits or rethrows.

**Ruling: releasing superseded preview canvases. Deferred; does not block QA or PR-3.** Dev's reason holds: a plain effect cleanup also runs on the StrictMode remount and would zero the live preview. An unreferenced canvas is still collected by the browser, so this costs memory, not correctness or privacy (SG-2 is kept: nothing leaves memory). Offir waived performance. **Condition:** in the manual run QA draws one long circle (many points) on the phone. If the tab crashes or reloads, the follow-up becomes blocking for PR-3. Otherwise it goes on the follow-up list, with the same mounted guard as the StrictMode fix.

**Email redesign: approved.**
- **Escaping (CR-17).** Every value is escaped once where it enters the markup. `emailEyebrow`, `emailQuote`, `emailPanelLabel` and `emailHighlightPanel` insert their arguments as given, and every caller passes escaped text. In the acknowledgement the fixed words are escaped first and each value is escaped once as it is filled in. Escaping tests are kept for message, page and account email (support), and for the support address (acknowledgement, both languages).
- **Right-to-left isolation.** Support: the message in `<bdi dir="auto">`, the page in `<bdi dir="ltr">`, the reference and account ID in `dir="ltr"`, all inside an LTR content block. Acknowledgement in Hebrew: the reference (panel, steps, text part) and the address use `<bdi>` in HTML and U+2068/U+2069 in the text part and subject. The RTL content block and the steps table carry `dir="rtl"`. Tested.
- **Determinism.** No clock, random value or attempt number in either file; the byte-equal tests and the source scans are kept.
- **Subjects (CR-7).** Support: `[Bug|Question|Idea] Issue report R-XXXXXXXX`. Built only from the format-checked reference and the enum hint (the builder takes two arguments and throws on anything else), at most 34 characters. Acknowledgement: fixed words and the reference only, no dash, about 36 characters with the isolates. Both fit the 50-character transport log. The drain test's log sentinels follow the new subjects.
- **The owner's acknowledgement carries no account ID, page, area, environment or context.** This is enforced by its input type: reference, support address and language only. Its "reply to this email" step is true, because the drain sets `replyTo` to the support address.
- **Drift guard.** The ten text blocks in each language section of the template document match the constant field by field, and the no-promise word and digit checks cover every field.

**Conditions before the screenshot flag goes on for anyone beyond Offir (do not block QA):**
- C-1. Run `scripts/check-issue-report-screenshots-migration.sql` once, read-only, on the live database. Row 7 has never been run there. If it reads FAIL, a blanket `storage.objects` policy already opens the bucket: stop and fix that policy before any more uploads.
- C-2. 20261161 is not applied yet. It still needs DO's `## Environment changes` section, reviewed by SA, before it is applied with the deploy (RC-6 e). 20261159 and 20261160 were applied without that section; they were checked clean, so this is recorded rather than re-opened.

**Low, fix before PR-3 merges (not QA blockers):**
- L-1. `issueReportCloneTransform.ts` portal rule: a direct child of `<body>` is dropped if any of its own children has `data-state`. That is wider than item 15 asked for: an app root whose first child is a Radix collapsible would be dropped, giving a blank but safe picture. Require `role="dialog"`/`alertdialog` on the child (a Radix dialog portal always has one), or `[data-radix-portal]`. QA: a real Business OS page must capture with content, not blank.
- L-2. `issue-report-acknowledgement.ts` header comment still says the copy is "the wording Barak approved on 2026-12-04, word for word". It should say it was changed by Offir on 2026-12-11, with the document as the source.
- L-3. D-21 (§3) still describes the screenshot line and the admin link. Mark it superseded by B-21 / Q-D1.

**QA must run (owner's permission per run).**
- Jest: everything listed in the code review's QA list, plus `lib/email/templates/__tests__/issueReportSupport.test.ts`, `lib/email/templates/__tests__/issue-report-acknowledgement.test.ts`, `lib/business-os/issue-reports/__tests__/issueReportOutboxDrain.test.ts`, `lib/business-os/issue-reports/__tests__/issueReportScreenshotUpload.test.ts`, `lib/business-os/issue-reports/__tests__/issueReportRecorder.test.ts`, `lib/business-os/issue-reports/__tests__/issueReportServerContext*.test.ts`, everything in `lib/business-os/issue-reports/capture/__tests__/` (capture, compose, transform, both guards), `components/business-os/issue-report/__tests__/IssueReportDrawer.render.test.tsx`, both route tests, and `supabase/migrations/__tests__/issue-report-screenshots.migration.test.ts`. Then `npm run test:bos-entitlements`. Then the typecheck filtered to the touched files, confirming it did not die. Clear the Jest cache afterwards.
- Manual (localhost, Offir's waiver): the code review's manual list, plus:
  - item 2's path (hiding off, Remove, Take it again, hiding on);
  - a page with a `<video>` or a frame: the capture succeeds and the network log is empty;
  - Send stays disabled during a retake;
  - one long circle on the phone (the canvas ruling above);
  - a real Business OS page captures with content (L-1);
  - both emails of one report, read in an inbox: English, and Hebrew on an account set to Hebrew. Check the subjects, that the reference reads correctly right to left, and that the support email shows the customer's words first.
- C-1, read-only, before QA uploads more pictures.

### Code Approved for QA: **Yes.**

---

### SA Review — marking dialog — 2026-12-13

**Scope:** H.5 / M-12 / X-16. `IssueReportMarkDialog.tsx` (new), its wiring in `IssueReportDrawer.tsx` and `IssueReportScreenshot.tsx`, the three `issueReport.mark.*` keys in en / he / es, `IssueReportMarkDialog.test.tsx` and the drawer's rewritten circle tests. No tsc, Jest or build run (per instruction).
**Status:** ✅ Code Approved. No must-fix.

**Checked and holding:**
- **0-to-1 coordinates.** `pointOnPicture` divides by the canvas's own client box and clamps. The canvas keeps the composed picture's ratio (`width/height: auto` under `max-*: 100%`, no `object-fit`), so its box is the picture and nothing is letterboxed. The 1 px border is a ~0.1 % offset, not a concern. `composeIssueReportPicture` multiplies the same points by the output size, so the dialog, preview and JPEG agree. Tested at two sizes.
- **SG-10.** One `composed` (`useMemo` on base + strokes) feeds the dialog, the preview and `toSend`. The dialog only `drawImage`s it, 1:1 at its pixel size.
- **No unhidden leak.** The dialog draws only `composed`, which comes from the same `hide ? hiddenBase : unhiddenBase` as the preview. It is modal, so Hide cannot be toggled under it, and it is gated on `shotView === 'picture' && composed !== null`. It adds no new exposure.
- **StrictMode release.** It uses the same mounted-flag plus one-tick pattern as the drawer, and the canvas is captured at effect time. Tested: survives the double mount and is zeroed on a real unmount.
- **Dialog primitive.** It uses `components/ui/dialog` with `closeLabel`. `DialogTitle` and `DialogDescription` are present, so Radix has no a11y warning. `max-w-lg` is lifted inline because `cn` does not merge it (commented). The nested Radix layer means Escape closes only the dialog, and a test proves the drawer stays open. Focus is trapped by Radix. Done, Undo, Clear and close are labelled buttons.
- **Touch.** `touch-action: none` is on the canvas, with pointer capture. Cancel, leave and up all end the stroke.
- **No network.** The dialog file has no fetch or import that reaches out. The drawer test keeps "opening makes no request".
- **Pointer stand-in.** It only supplies `clientX/Y` and `pointerId`, which jsdom lacks. The handlers do not read `pointerType`, `pressure` or similar, so it masks nothing in the code under test. One limit: every `fireEvent` flushes React, so the tests cannot see S-1 below.
- **Copy.** `mark.done`, `mark.close` and `mark.open` in en, he and es have no em dash.

**X-16 ruling: acceptable as built. Turning the toggle off must NOT clear the marks.** One tap would silently destroy work with no undo. Clear is one tap away, inside the dialog and under the preview, and it is named for what it does. Reopening is the more useful action for the person who just pressed it. One condition (S-2) is about how the control presents itself, not what it does.

**Should-fix (Low, not blocking QA):**
- S-1. `IssueReportMarkDialog.tsx` `onPointerDown` / `onPointerMove`: `strokesRef` is refreshed only on re-render. `pointermove` is a continuous-priority event, so React may not re-render between two moves under load (each move also composes a full-size canvas). The second move then rebuilds from the stale list and drops the first move's point. This only makes the line rougher. It cannot corrupt a stroke, because `pointerdown` is a discrete event and is flushed. Fix: set `strokesRef.current = next` in both handlers before calling `onStrokesChange`.
- S-2. `IssueReportScreenshot.tsx` circle `Toggle`: it has `aria-pressed={marked}`, but pressing it never un-presses it, so a screen reader announces a switch that will not switch off. Keep the switch look if Offir wants it. Either drop `aria-pressed` and add `aria-haspopup="dialog"`, or keep `aria-pressed` and make the accessible name say the marks exist.
- S-3. Optional hardening: reset `markOpen` in `removeShot` and `retake`. Today that cannot be reached, because the modal covers both controls, but the stale `true` would reopen the dialog unasked on the next picture.

**QA manual (adds to the list above):**
- On a phone, full screen: a portrait screenshot fits whole, with no clipped bottom edge. The canvas's `max-height: 100%` must resolve inside the flex column. Draw one long circle there. This now carries the earlier "one long circle on the phone" canvas-memory condition, which applies unchanged: the dialog draws at full size on every move.
- Desktop: a mark drawn in the dialog lands on the same spot in the preview and in the stored JPEG.
- Hebrew: the dialog is RTL, the close button sits at the start corner, and the strokes are not mirrored.

### Code Approved for QA (marking dialog): **Yes.**

---

## QA Testing Report

### QA Report — 2026-12-11

**QA — 2026-12-11**
**Test mode:** full (Jest), plus the manual list below for Offir
**Strategy used:** A and B (Jest unit and route tests, mocked seams) for everything the SA lists; D (manual browser check on localhost) for capture, pixels, phone and email, which jsdom cannot test
**Focus:** all (user side)
**Skipped:** `npm run build` and the typecheck (Offir: they break the running dev server); the whole suite (Offir: this feature only); database writes and migrations (Offir). The C-1 checker run on live is not QA's to do (read-only SQL is Offir's or DO's)
**Input source:** prompt (Offir's limits) + SA Code Re-review "QA must run"

#### What ran (Jest, by explicit path, no network)

| Run | Paths | Suites | Tests | Failed |
|---|---|---|---|---|
| 1 | `lib/business-os/issue-reports/**`, both issue-report route tests, the cron test, `components/business-os/issue-report/**`, `headerReportAnIssueButton`, `lazyDialogs.guard`, `hooks/useIssueReportSubmit.test.ts`, both email template tests, the three `IssueReport*` repository tests, the five `issue-report*` migration text tests, `scripts/__tests__/testAccountCleanupSql.test.ts` (20261161) | 43 (9 failed) | 1,253 | **24** |
| 2 | `lib/audit/__tests__`, `lib/business-os/data-export/__tests__`, `lib/utils/__tests__/featureFlags.test.ts`, `lib/admin/environment/__tests__/catalogue.test.ts`, `catalogueDrift.guard.test.ts` | 36 (3 failed) | 1,005 | **4** |
| 3 | `npm run test:bos-entitlements` | 395 (4 failed) | 10,971 | **5** (3 repeat run 1) |

Unique failures: **30** (24 + 4 + 2 new in run 3). One is a real defect, 28 are stale or incomplete tests caused by this feature, 1 is pre-existing and unrelated.

#### Bugs (must fix before commit)

1. **"Hide my details" never paints the solid boxes** — `lib/business-os/issue-reports/capture/issueReportCloneTransform.ts:249-252` adds `ir-masked` to every non-safe element before the text pass; `maskText` (`:168`) then skips any parent that already has the class, so the grey `background-color` and `color` are never set. Text is still replaced by █ characters (nothing readable leaks), but the blocks render in the page's own text colour with no grey box, so X-1 "solid boxes" is not met. Caught correctly by `issueReportCloneTransform.test.ts:93`. — Severity: **Medium**
   - Steps: open the drawer on any page with hiding on.
   - Expected: every text run is a grey box.
   - Actual: dark (or white, on coloured buttons) block characters in the original colour.

#### Stale or incomplete tests (tests to fix, not application code; they fail CI)

| # | Test | Why it fails | Verdict |
|---|---|---|---|
| S-1 | `components/business-os/issue-report/__tests__/IssueReportDrawer.render.test.tsx` (12 tests: every screenshot test, item 2 both paths, item 8, StrictMode (c)) | The compose mock returns a plain object (`:261`, `:379`); `IssueReportScreenshot.tsx:66` draws it on a real 2D context because the repo already depends on `canvas` 3.2.0, so jsdom throws "Image or Canvas expected". The test assumed `getContext` returns null | Test defect. **These tests have never passed, so SA's item 2, item 8 and StrictMode (c) are unproven by Jest**; manual steps cover them below |
| S-2 | `lib/email/templates/__tests__/issueReportSupport.test.ts:63` | `PATTERN` uses `[]]`, which in JS is an empty class and can never match; the subject itself is right (`toBe` on `:72` passes) | Test defect |
| S-3 | `lib/email/templates/__tests__/issue-report-acknowledgement.test.ts:202-203` | Assumes the reference is appended at the end; the new subject wraps it: `We got your report (R-…)` | Stale |
| S-4 | `lib/repositories/__tests__/IssueReportRepository.test.ts:478` | Surface pin still lists 2 methods; 5 were added | Stale |
| S-5 | `supabase/migrations/__tests__/issue-report-submit-context.migration.test.ts:120-135` | Negative controls `.replace` the first match, which is in the header comment (lines 4 and 11), so the code is never broken | Test defect (the positive checks pass) |
| S-6 | `app/api/business-os/issue-reports/__tests__/route.test.ts:479` | Log-field pin lacks the new `hasContext` boolean (`route.ts:285`); a boolean carries no user content | Stale |
| S-7 | `scripts/__tests__/testAccountCleanupSql.test.ts:2598` | The 20261148 block still expects the previous slot to be 20261148; 20261161 moved it to 20261153 | Stale |
| S-8 | `lib/business-os/issue-reports/capture/__tests__/issueReportCapture.guard.test.ts:47` | The whole-file regex matches from the comment word " imports" (loader line 9) to the `import type` on line 12. The loader has type imports only | Test defect (false positive) |
| S-9 | `lib/business-os/data-export/__tests__/exportClassification.test.ts:364` | Bucket list pin lacks `issue-report-screenshots` (it is correctly `exclude`) | Stale |
| S-10 | `lib/admin/environment/__tests__/catalogue.test.ts:139` | `READERS` lacks the context, screenshot and capture-fixture flags | Incomplete registration |
| S-11 | `catalogueDrift.guard.test.ts` G3-1b and G3-1f | The three pilot-list variables are read through a computed key (`issueReportAccess.ts:54`), so the guard sees them as unread and flags a new computed site | Incomplete registration: add `consumedBy` markers or a `PINNED_SITES` entry with a reason (or make the read resolvable) |
| S-12 | `lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts` (FR-12) | `issueReportPlanLabel.test.ts` names a tier literal (`'pro'`, line 14/18) with baseline 0 | Incomplete registration (baseline or reword the test) |
| — | `supabase/migrations/__tests__/business-os-credit-lots.migration.test.ts` L8 | Flags the committed, unmodified 20261153 files | **Pre-existing, unrelated** to this feature |

#### Test Coverage (Jest)

| Area | Result |
|---|---|
| Flags, access, pilot lists, server context (incl. 1.5 s reads), redaction, recorder, payload, device, plan label, retention | Pass |
| Submit route (401, 400, 413, 429 window, page normalised, context) | Pass except S-6 |
| Screenshot upload route (RC-9 orphan path), upload 20 s abort, delete service, storage repository | Pass |
| Capture config (300 ms, filtered tags, 0×0 failed), compose (0-width), budget loader, marks guard | Pass; capture guard S-8 |
| Clone transform | Pass except Bug 1 |
| Drawer RTL | 16 pass; screenshot, item 2, item 8, StrictMode (c) not running (S-1) |
| Header button, lazy dialogs, submit hook, cron, drain | Pass |
| Emails: no context in support email, escaping, RTL isolation, drift guard | Pass except S-2, S-3 subject checks |
| Migrations 20261159, 20261160, 20261161 text | 20261160 pass; 20261159 S-5; 20261161 (cleanup chain) S-7 |
| Audit, export, catalogue, entitlements | S-9 to S-12; L8 pre-existing |

#### Manual check list for Offir (localhost, live database)

Flags on in `.env.local`: `BUSINESS_OS_ISSUE_REPORTING_ENABLED`, `BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED`, `BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED` (your account on any pilot list that is set). Keep DevTools Network open throughout.

| # | Do | Expect |
|---|---|---|
| 1 | Open any Business OS page; hover the flag icon in the header | Flag icon only, before Settings; tooltip "Report an issue"; screen reader name the same |
| 2 | Click it | White flash and a dark pill "Taking a picture of this page…" with a camera icon, then the drawer from the right; page dimmed; **no API request** during the flash |
| 3 | Look at the picture under "This is what you were looking at" | Header and tabs readable; all other content boxed. **Today the boxes are block characters in the text colour, not grey (Bug 1)** — record what you see. The drawer itself is not in the picture. A real page shows its layout, not a blank picture (L-1) |
| 4 | Turn "Hide my details" off | Flash runs again; the picture shows real content; line reads "The picture shows the page as you see it." |
| 5 | Turn it back on | Hidden picture returns; line reads "Only the page layout shows. Turn this off to show what's on the page." |
| 6 | Hiding off → Remove screenshot → Take it again → hiding on (SA item 2) | The section never goes empty: a hidden picture appears, or "We couldn't take a picture of this page." with "Take it again" |
| 7 | During any retake, try to click "Send report" | Disabled until the picture is back |
| 8 | Turn "Circle the problem" on; draw two strokes | Red line follows the pointer, page does not scroll; hint in red "Draw around the problem with your finger or mouse."; Undo removes the last stroke; Clear removes all; Undo and Clear hidden with no strokes |
| 9 | On the phone, draw one long circle (many seconds) | Tab does not crash or reload. **If it does, the canvas follow-up blocks PR-3** |
| 10 | Remove screenshot | Dashed box "Screenshot removed. Nothing from the page will be sent."; the Details count drops by 1 |
| 11 | Take it again | Flash re-runs; text, chip and hiding kept; strokes gone |
| 12 | Tap each chip, then the same chip again | Only one pressed at a time; second tap clears it |
| 13 | Type 5 characters, then 10 | "At least 10 characters (5 so far)."; at 10 "Thanks, that is enough to send."; Send enabled only then |
| 14 | Before opening, cause a failed request (DevTools > Network > block a `/api/...` URL, reload, click something that calls it); then open the drawer and Show "Details we'll attach (n)" | n = 3 + kept items + 1 with a picture. Recent app errors / Failed requests show the exact lines that will be sent (no ids, emails or numbers: `:id`); Time zone and Plan say "Added by our server" |
| 15 | Remove Plan, then Add back; remove Language and leave it | Row struck through, button "Add back" (name "Add back Plan"); count changes by 1 each time |
| 16 | Closing line with a picture kept | "Apart from the picture above, we never attach…"; with it removed, "We never attach…" |
| 17 | Send | "Sending…", then green check, "Thanks, we got your report", reference `R-XXXXXXXX` in a grey pill, "We've emailed you a copy…", Done closes |
| 18 | Rate limit (optional: it spends your quota): send 6 within an hour | Amber banner "You've sent several reports in the last hour…"; your text and chip still there |
| 19 | Failure keeps text: DevTools > Network > Offline, type a message, Send | Red "We couldn't send your report. Your text is still here, so you can try again."; text kept; go online and send works |
| 20 | Offline right after the report is stored (or block `/screenshot`) | Success adds "Your report was sent without the picture." and the report still exists |
| 21 | Switch the app to Hebrew and open the drawer | Drawer from the left, right-to-left text, the reference and page paths still read left to right |
| 22 | Escape, then reopen | Everything fresh: no text, chip, picture or strokes |
| 23 | Read-only in the database for the reference from step 17: `select context, screenshot_path, screenshot_hidden, screenshot_drawn, screenshot_uploaded_at from issue_reports where reference = 'R-…';` | `context` present, without the keys you removed and with them under `removed`; `screenshot_path` set; flags match what you did; the object in bucket `issue-report-screenshots` is a JPEG (starts `FF D8`), under 1 MB |
| 24 | Just after a 5-minute mark, open `localhost/admin/jobs-queues` and press Drain now for the issue-report queue | Two emails once each. Owner: new design, subject `We got your report (R-…)` (Hebrew account: `קיבלנו את הדיווח שלך (R-…)` with the reference reading correctly), three numbered steps, **no account ID, page or other account details**. Support: subject `[Bug] Issue report R-…` (or `[Question]` / `[Idea]`, none without a chip), the customer's words first, no context block, no picture line, no admin link |
| 25 | Optional, fixture page with a `<video>` or frame (`/business-os/dev/capture-fixture`, fixture flag on) | Capture succeeds, frames and video blank, network log empty during capture |

#### Final Status
- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Dev must address before commit: Bug 1 (Medium), and tests S-1 to S-12 (they fail CI; S-1 also leaves three SA-required checks unproven). Manual list above still to be run by Offir. Nothing here is High; privacy holds in every finding.

---

### QA re-run — 2026-12-11

QA re-ran the same three explicit-path runs after "Dev response to QA Report" below. Same limits as before: no full suite, no tsc, no build, no network. The Jest cache was cleared afterwards.

| Run | Suites | Tests | Failed |
|---|---|---|---|
| 1 Feature tests | 43 passed | 1,255 | **0** |
| 2 Audit, export, flags, catalogue | 36 passed | 1,008 | **0** |
| 3 `npm run test:bos-entitlements` | 394 of 395 passed | 10,971 | **1**: credit-lots L8, pre-existing and unrelated (committed 20261153 files) |

- **Bug 1 is fixed.** The new "QA Bug 1" test and the original `:93` solid-box test both pass.
- **S-1 is fixed.** All 28 drawer tests run, with no skips in the file, and pass. That includes SA item 2 (both paths), item 8 and StrictMode (c).
- **S-2 to S-12 are fixed.**

**Verdict:** ready for Offir's manual check (the 25 steps above). After that, it is ready for commit, unless a manual step fails. In step 3, hidden text should now show as grey boxes.

### Dev response to QA Report — 2026-12-11

| Item | Fix |
|---|---|
| Bug 1 (Medium) | `issueReportCloneTransform.ts`: `maskText` tracks the parents it has boxed in its own set instead of reading the masked class, which the element pass had already put on every element. Every hidden text run now gets its solid grey box. New test beside the one at `:93` |
| S-1 | Drawer tests use real canvases for the composed picture (the repo's `canvas` package gives jsdom a working 2D context). All 28 drawer tests pass, including SA item 2 (both paths), item 8 and StrictMode (c) |
| S-2 | Support subject check: the optional `[Bug]` / `[Question]` / `[Idea]` tag is stripped by its known words, then the rest is matched (no backslash in lib/) |
| S-3 | Acknowledgement subject check fills `{reference}` in place |
| S-4, S-6, S-7, S-9 | Pins updated: the repository's seven methods; the `hasContext` boolean on the stored log line; the 20261148 block frozen again (previous slot is now 20261153); the four buckets, `issue-report-screenshots` excluded with the BQ-35 reason |
| S-5 | 20261159 negative controls now break the code, not the header comment |
| S-8 | Capture guard: a value import must start a line, so a comment saying "imports" no longer matches; a control test added |
| S-10 | `catalogue.test.ts` READERS gains the context, screenshot and capture-fixture readers |
| S-11 | The three pilot lists are read by their literal names (`rawPilotList`), so the drift guard sees them; no pin needed |
| S-12 | `issueReportPlanLabel.test.ts` uses invented plan ids, no tier literal |
| SA L-1 | Portal rule: a body child is dropped only when it is a Radix portal (`data-radix-portal`) or one of its own children is a dialog; a page root whose first child has `data-state` keeps its content (test added) |
| SA L-2 | The acknowledgement template header now says the text was approved by Barak on 2026-12-04 and changed by Offir on 2026-12-11, with the document as the source |
| SA L-3 | D-21 marked superseded by B-21 and Q-D1 |
| Not ours | `business-os-credit-lots.migration.test.ts` L8 (flags the committed 20261153 files): left alone, pre-existing |

**Counts (Jest by explicit path, Offir's permission; no full suite, no tsc, no build).** Before (the 13 failing files plus the transform test, after the Bug 1 fix): 13 suites, 829 tests, **28 failed**. After: 15 suites (plus `issueReportAccess` and `issueReportPlanLabel`), **849 tests, 0 failed**. QA's 30 unique failures: Bug 1 and 28 tests fixed; L8 not ours. Jest cache cleared afterwards. Nothing applied, nothing committed.

---

## Commit Info

*RM populates this section.*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Dev workplan for slice 1.5, then widened the same day at Offir's request to the whole user side: 1.5, 2.1, 2.2, 2.3, 2.4b (server and browser halves), 2.4c, with the 2.5 retention purge as a separable phase. Ten phases, combined test plan and QA check, release prerequisites P-1 to P-8, open questions Q-S1 to Q-S14. Awaiting SA review |
| 2026-12-11 | Retention change (Offir) | Screenshots are kept until an admin deletes them; no background job deletes them. Added B-20, task F.8 (delete by report id: object first, then path and flags nulled, audited) and `BOS_ISSUE_REPORT_SCREENSHOT_DELETED`; Phase I narrowed to context only; RC-13 and D-3 dropped from the prerequisites, leaving D-4 as the only Production prerequisite for the screenshot flag; Q-S15 added |
| 2026-12-11 | SA workplan review | Approved with changes, RC-1 to RC-14; Q-S1 to Q-S15 answered; toggle label proposed; three-PR sequence recommended |
| 2026-12-11 | RCs folded | SA RC-1 to RC-14 and Q-S1 to Q-S15 answers folded; three PRs in order (§4.0); requirement RC-R8 (e) `screenshot_deleted_at` in migration 2; RC-R2 added as prerequisite P-1a; Offir: toggle "Hide my details" with sub-lines, slim support email (task B.8 removed), no Barak sign-off per PR. Status: SA approved with changes; RCs folded; ready to build once the branch is ready. New Q-D1 (admin link timing) |
| 2026-12-11 | Mockup parity | `Main.dc.html` made the binding spec (Offir). Added §5a Mockup Parity (M-1 to M-21) and §5b Deviations (X-1 to X-14) for Offir to accept or reject. Build moved to the main workspace on the current branch, no commit (Offir) |
| 2026-12-11 | Build: Setup, A to D, I; Phase E stop | Offir's go-ahead: built in the main workspace on the current branch, no commit. Phases A to D and I code complete with their tests (not run). Migration 20261159 written, not applied. Fixture page (E.1) built. E.4 desk result: html-to-image fails the 12-month release criterion; proposed pick modern-screenshot 4.7.0, snapdom as second; browser and phone measurements owed. Offir dropped the RC-R2 prerequisite (P-1a) and confirmed the slim email fields, all already stored (B-21a). Files touched list added, translations marked shared |
| 2026-12-11 | Build: Phases F, G, H | Screenshot server half (migrations 20261160 and generated 20261161, storage and report repositories, upload route, delete by report id, descriptors and export columns, two audit events) and browser half (modern-screenshot 4.7.0 pinned, clone transform, capture with one fetch config and a 2-second safety timeout, compose and upload, Hide my details, Remove, Take it again, Circle the problem with Undo and Clear). F.7 dropped (slim email). Offir: header button is icon only at every width (X-3); performance criteria and the Preview-only rule waived, QA on localhost. Tests written, not run |
| 2026-12-11 | SA code review fixes | All 17 findings addressed (1 to 7 before QA, 8 to 12 before PR-3, 13 to 17 low) plus the three StrictMode tests; recorder test rewritten so it can fail. Recorded Offir's apply of 20261159 and 20261160 to the live database (one 8-parameter submit function, 5 screenshot columns, private bucket with 0 policies) and the live report R-FEZQ9CNV. Checker 20261160 gains row 7 (file only, nothing re-applied). Tests written, not run |
| 2026-12-11 | Email redesign follow-up | Tests and the acknowledgement template document brought in line with the coordinator's redesign of both emails (Offir): new subjects, layout and ten-field acknowledgement copy; the 50-character subject log rule checked. Tests written, not run |
| 2026-12-11 | SA code re-review | Code approved for QA. Items 1 to 17 and StrictMode tests (a) to (c) checked; recorder-test disagreement ruled for Dev; preview-canvas release deferred (QA long-circle check on the phone decides whether it blocks PR-3); email redesign approved (escaping, isolation, determinism, CR-7 subjects, no account data in the acknowledgement). Before the screenshot flag widens: C-1 run checker row 7 on live, C-2 DO environment section for 20261161. Low L-1 to L-3 before PR-3 |
| 2026-12-11 | QA report | Jest by explicit path (3 runs, 13,229 tests): 30 unique failures. One real defect (hiding on never paints the grey boxes, Medium); 28 stale or incomplete tests (S-1 to S-12, incl. 12 drawer tests that cannot run because the compose mock is not a canvas); 1 pre-existing unrelated (credit-lots L8). 25-step manual list for Offir on localhost. Not ready for commit |
| 2026-12-11 | QA re-run | Same three runs: 1,255, 1,008 and 10,971 tests; the only failure is the pre-existing credit-lots L8. Bug 1 fixed and all 28 drawer tests run. Ready for Offir's manual check, then commit |
| 2026-12-11 | QA fixes | Bug 1 (grey boxes) fixed; S-1 to S-12 fixed (drawer tests now run on real canvases: 28/28, SA item 2, item 8 and StrictMode (c) proven); SA L-1 to L-3 done. Jest by path: 28 failed before, 0 of 849 after. L8 (credit lots) pre-existing, not ours |

| 2026-12-13 | Large marking dialog (Offir) | H.5: Circle the problem opens a large dialog (aspect ratio kept, full screen on phones) with Undo, Clear and Done; Escape and close keep the strokes; the preview reopens it; strokes in 0-to-1 picture coordinates; the same composed picture shown and sent (SG-10); StrictMode-safe canvas release. Mockup parity M-12 and deviation X-16 updated. New `IssueReportMarkDialog.tsx` and its test; the drawer's circle tests rewritten; three `issueReport.mark.*` strings in en, he and es (shared dictionaries). Tests run by path: all passed; Jest cache cleared |
| 2026-12-13 | SA marking-dialog should-fixes | (1) the pointer handlers update the strokes ref at once, so fast moves are not dropped; (2) the circle toggle opens a dialog: no aria-pressed, aria-haspopup="dialog", and its name adds "marks drawn" when marks exist (new string in en, he, es; shared dictionaries); (3) Take it again closes the marking dialog (Remove already did). Tests added for each; dialog and drawer files run by path, 41 passed; Jest cache cleared |
