# Workplan: Business OS Issue Reporting — Slice 1.2 Submit Route

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md), slice **1.2**, with CR-1, CR-2, CR-4, CR-7, CR-8, CR-14, §4.1, SR-6, SR-7, SR-8, OQ-S6
**Previous slice:** [BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md) (1.1a merged in #700, 1.1b merged in #702)
**Date:** 2026-11-28
**Status:** 1.2a merged (#713, `8b75a802`). 1.2b Code Complete (route, flag, schema, area map, environment, audit), uncommitted, awaiting Barak's diff review and SA code review.
**Split (Barak's decision, 2026-11-28):** "Split, limiter first". **1.2a** = the account-keyed limiter and its tests; **1.2b** = the route and everything else. See §15.
**Branch:** `feature/bos-issue-reporting-1-2a` (renamed from `feature/bos-issue-reporting-1-2` for the split), in its own worktree, cut from `origin/main` `26ba52f4` (holds 1.1a and 1.1b). Created by RM. 1.2b gets its own branch.
**Branch (1.2b):** `feature/bos-issue-reporting-1-2b`, in the same worktree, cut from `origin/main` `8b75a802` (holds 1.1a, 1.1b and 1.2a).

## Overview

Slice 1.2 adds the one server entry point a "Report an issue" submission goes through: `POST /api/business-os/issue-reports`. The route is off by default behind a new server-only flag. When the flag is on, it takes the account from the verified session only, validates a strict body with Zod, counts the attempt against two per-account windows (5 per hour, 20 per day), works out the area from a fixed route map and the environment on the server, stores the report through the 1.1b repository, audits it, and returns the reference number. It sends no email (that is 1.3), shows no UI (that is 1.5) and needs **no migration**: the table, the counter table and its function already exist.

The slice also closes the items 1.1 deferred here: the flag reader `isIssueReportingEnabled`, the environment value set (SA Q6), the area route map, and four carry-overs from the 1.1b SA review and QA.

---

## Table of Contents

1. [Approved Scope](#1-approved-scope)
2. [Analysis Summary](#2-analysis-summary)
3. [Request Flow](#3-request-flow)
4. [Zod Body Schema](#4-zod-body-schema)
5. [Area Route Map](#5-area-route-map)
6. [Environment Value Set (SA Q6)](#6-environment-value-set-sa-q6)
7. [Per-Account Rate Limit](#7-per-account-rate-limit)
8. [Responses](#8-responses)
9. [Flag `isIssueReportingEnabled`](#9-flag-isissuereportingenabled)
10. [Audit Events and Audience](#10-audit-events-and-audience)
11. [Logging](#11-logging)
12. [Migration Check](#12-migration-check)
13. [Files to Create / Modify](#13-files-to-create--modify)
14. [Test List](#14-test-list)
15. [Optional Split: 1.2a and 1.2b](#15-optional-split-12a-and-12b)
16. [Out of Scope](#16-out-of-scope)
17. [Open Questions for SA](#17-open-questions-for-sa)
18. [Task List](#18-task-list)
19. [SA Review Notes](#sa-review-notes)
20. [QA Testing Report](#qa-testing-report)
21. [Commit Info](#commit-info)
22. [Change History](#change-history)

---

## 1. Approved Scope

The requirement's 1.2 row, verbatim:

> **Submit route** — authenticated, validated, rate-limited | ⬜ New route under `/api/business-os/…`, not `app/api/contact` · ⬜ Session-derived account; body cannot name a user or recipient (CR-1, CR-2) · ⬜ Zod schema; message 10–5,000 characters (suggested); oversize/unknown fields rejected · ⬜ Area set from the fixed route map; unmapped route → no area (SR-7) · ⬜ Per-account rate limit via the new account-keyed function, 1 h and 24 h windows, counted after Zod and before the store (CR-4, OQ-S6) · ⬜ Over-limit returns 429 with the route's own body and a stable `code` the form translates (SR-8) · ⬜ Stores the report and returns the reference number. From 1.3 on, the report and its support-email outbox row are written in one transaction (1.3) · ⬜ Audit `issue_report.submitted`; new `issue_report.*` events registered in `lib/audit/events.ts` and tagged in `lib/audit/eventAudience.ts` (SR-6) · ⬜ Pino with correlation id, no message text in logs · ⬜ Integration tests: happy path, unauthenticated (401), invalid input (400), over limit (429)

CR-4: 5 per hour and 20 per day (OQ-B6, decided by Barak). An over-limit attempt is not stored.

**Deferred to 1.2 by the 1.1 workplan (§10):**

| Item | Where in this plan |
|---|---|
| Flag reader `isIssueReportingEnabled`, default off, plus its `docs/feature_flags.md` entry; the route refuses while it is off | §9 |
| The environment value set, and how Staging is told apart from a Preview deployment (SA Q6) | §6 |
| The area route map, in code (`area` CHECK `^[a-z][a-z0-9_-]{0,39}$`; unmapped gives NULL) | §5 |
| The 10-character minimum and the route body schema | §4 |

**Carry-overs from the 1.1b SA code review and QA (all mandatory):**

| # | Carry-over | Where |
|---|---|---|
| CO-1 | `userId` comes from `getUser()` only. The route test shows a body `userId` / `user_id` is refused | §3 step 2, §4, §14 R-5 |
| CO-2 | U+0000 (NUL) in the message or the page is refused with 400, not a 500 from the database | §4, §14 R-10, R-11 |
| CO-3 | No `error.message` or other internal detail reaches the client outside development | §8, §14 R-20, R-21 |
| CO-4 | A whitespace-only message is tested, and the plan says whether it trims before the 10-character minimum | §4 (it trims), §14 R-7 |

Nothing in the row is cut. Barak split the row into two diffs, limiter first (§15).

**Approved scope for 1.2a (TL brief, 2026-11-28):**

> - `lib/security/rateLimit.ts`: add `AccountRateLimitRule`, `AccountRateLimitOutcome` and `rateLimitAccount(route, userId, rule, now?)`, per §7.2. Nothing existing in the file changes.
>   - No IP part.
>   - The key is `ok:{route}:{windowSeconds}:{sha256(userId) first 32 hex}`. SA kept the window segment, because without it the hour and day windows share a row from 00:00 to 00:59 UTC.
>   - Fixed windows: the clock hour and the UTC day.
>   - It goes through the existing `rateLimitRepository.hit` and so through `public.rate_limit_hit`.
>   - It fails open, as the existing limiter does.
>   - It returns `retryAfterSeconds`, the time until the window closes.
> - SA note: the repository already warns on a degraded verdict, so don't add a second warn in `rateLimitAccount` unless it carries information the repository warn does not.
> - In comments and docs, call the hashed key a pseudonym, never "anonymous" (SA Q3(c)).
> - `lib/security/__tests__/rateLimit.test.ts`: tests U-1 to U-10 (the key includes the window; hour and day keys differ at 00:00 UTC; `retryAfterSeconds` at the window edges; fail-open; no IP or request used; the existing `rateLimit` tests pass unchanged; the hash is never the raw userId). No backslash-hex escape in these files.
> - The `ISSUE_REPORT_RATE_LIMITS` constants (5/h, 20/day): Dev's call whether they land now.

**How 1.2a was built against that scope:**

| Point | Done |
|---|---|
| Rate constants | **Left for 1.2b.** §7.3 already places them in `issueReportSubmit.ts` (server-only), and `issueReportModel.ts` is pure on purpose (no imports, client-safe, U-14 pins that). Typing them with `satisfies Record<string, AccountRateLimitRule>` there would add its first import. 1.2b adds them with the route that uses them |
| Degraded warn | **None added.** The repository's warn already carries the key and the error, which is more than `rateLimitAccount` knows. The route's one `rate_limit_degraded` line (R-26, 1.2b) is where the route context is added |
| Blank `userId` | **Throws** instead of answering `allowed: false` (SA optimisation note): a refusal would reach the user as a 429 with the rate-limit code, the wrong message. The route's catch answers 500 in 1.2b. U-9 is adjusted to match (§14) |
| Existing code | Purely additive: 98 lines appended to `rateLimit.ts`, 0 lines changed or removed |

---

## 2. Analysis Summary

| Area | What this slice touches |
|---|---|
| API route | New `app/api/business-os/issue-reports/route.ts`, `POST` only. Not `app/api/contact` (§1.3 of the requirement) |
| Repository | `IssueReportRepository.create` from 1.1b, unchanged in behaviour. It already takes an allow-list, builds the insert field by field and sets `user_id` from `input.userId` |
| DB tables | `issue_reports` (1.1a, applied). `rate_limit_counters` through the existing `rate_limit_hit` function (migration 20261047). **No migration** (§12) |
| Rate limit | One new function `rateLimitAccount` in `lib/security/rateLimit.ts`, beside the IP-keyed `rateLimit` (approved new pattern, requirement §14 E) |
| Flags | New server-only `BUSINESS_OS_ISSUE_REPORTING_ENABLED`, reader `isIssueReportingEnabled` |
| Environment | Reuses `appVersionOf(currentAppVersionSource()).environment` (`lib/version/readAppVersion.ts`), which is built on `deploymentRoleOf` in `lib/admin/environment/classifyEnvironment.ts` |
| Audit | One new event, registered and tagged; one new entity type (SA Q2) |
| Providers / LLM / entitlements | **None.** No AI call, no import from `lib/business-os/entitlements/` (the `business-os-entitlements` skill does not apply), no email |
| Skills followed | `new-api-route` (auth, Zod, repository, Pino with correlation id, audit, error format), `tenant-isolation-guard` (service-role write with session-bound `user_id`, explicit allow-list, injected-field test) |

**Tenant isolation (tenant-isolation-guard Step 1).** The write runs as the service role (the table has no client INSERT grant, SR-2). There is no caller-supplied id: the route targets no existing row, so there is no ownership pre-check to make (Step 2 does not apply). The two defences that do apply are Step 3 (allow-list: the body schema is `.strict()`, and the repository builds its insert field by field) and the binding of `user_id` to the session. The table has no trigger and the insert has no upsert or conflict target (Step 4 is clear). Step 7's test is §14 R-5.

---

## 3. Request Flow

Order matters: each step gates the next.

| # | Step | Outcome on refusal |
|---|---|---|
| 0 | `correlationId` from `x-correlation-id` or `crypto.randomUUID()`; `requestLogger = logger.child({ correlationId })` | — |
| 1 | `if (!isIssueReportingEnabled())` | **404** `not_found`, before the session is read (§9) |
| 2 | `const user = await getUser()` from `@/lib/auth`. The account id is `user.id` and nothing else | **401** `unauthorized` |
| 3 | Read the body as text. Over `ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES` (UTF-8 bytes) is refused before parsing. Blank is `{}` (then refused by the schema). Invalid JSON is refused | **413** `payload_too_large` / **400** `invalid_input` |
| 4 | `issueReportSubmitBodySchema.safeParse(body)` (§4). Strict: any unknown key, including `userId`, `user_id`, `area`, `environment`, `email`, `to`, `recipient`, is a 400 | **400** `invalid_input` |
| 5 | Hourly window: `rateLimitAccount('issue-report-submit', user.id, ISSUE_REPORT_RATE_LIMITS.hourly)`. Only if allowed, the daily window (§7) | **429** `issue_report_rate_limited` |
| 6 | `area = issueReportAreaOf(page)` (§5); `environment = issueReportEnvironment()` (§6) | — |
| 7 | `issueReportRepository.create({ userId: user.id, message, categoryHint, page, area, environment })` | **500** `issue_report_not_stored`, no detail outside development |
| 8 | `logAndFlush(...)` of `BOS_ISSUE_REPORT_SUBMITTED` (§10). Bounded, never rejects, never fails the request | — |
| 9 | `requestLogger.info(...)` (§11), then **201** `{ success: true, data: { reference } }` | — |
| — | Any throw: `catch` logs `{ err }` and answers **500** `internal_error`, `details` only in development | — |

The rate limit is counted after Zod (step 4) and before the store (step 7), as CR-4 and OQ-S6 require, so an invalid body never uses up an allowance and a refused attempt is never stored.

`export const runtime = 'nodejs'` (the limiter hashes with Node `crypto`), `export const dynamic = 'force-dynamic'`, `export const maxDuration = 10`. Every answer carries `Cache-Control: no-store`.

---

## 4. Zod Body Schema

**File:** `lib/business-os/issue-reports/issueReportSubmit.ts` (server-only, new)

```typescript
const NUL = String.fromCharCode(0); // no backslash escape: lib/ and app/ are scanned by Tailwind
const codePoints = (value: string): number => Array.from(value).length;

export const issueReportSubmitBodySchema = z
  .object({
    message: z
      .string()
      .refine((v) => !v.includes(NUL), { message: 'nul' })
      .transform((v) => v.trim())
      .refine(
        (v) =>
          codePoints(v) >= ISSUE_REPORT_MESSAGE_MIN_LENGTH &&
          codePoints(v) <= ISSUE_REPORT_MESSAGE_MAX_LENGTH,
        { message: 'length' },
      ),
    categoryHint: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable().optional(),
    page: z
      .string()
      .refine(
        (v) =>
          v.startsWith('/') &&
          !v.includes('?') &&
          !v.includes('#') &&
          !v.includes(NUL) &&
          codePoints(v) <= ISSUE_REPORT_PAGE_MAX_LENGTH,
        { message: 'page' },
      ),
  })
  .strict();
```

| Field | Rule | Constant reused / added |
|---|---|---|
| `message` | Required string. NUL refused. **Trimmed first** (`String.prototype.trim`, which removes leading and trailing Unicode whitespace and line breaks), then 10 to 5,000 **code points** (as Postgres `char_length` counts, the same counting as the repository). The trimmed text is what is stored | `ISSUE_REPORT_MESSAGE_MAX_LENGTH` (5000, reused); **new** `ISSUE_REPORT_MESSAGE_MIN_LENGTH = 10` in `issueReportModel.ts`, so the 1.5 form reads the same number |
| `categoryHint` | Optional; `null` or absent means no chip | `ISSUE_REPORT_CATEGORY_HINTS` (reused) |
| `page` | Required. Starts with `/`, no `?`, no `#`, no NUL, at most 512 code points. Not trimmed: a leading space fails the `/` rule | `ISSUE_REPORT_PAGE_MAX_LENGTH` (512, reused) |
| anything else | `.strict()`: refused, so the body cannot name a user, an account, a recipient, an area or an environment (CR-1, CR-2) | — |

**Why trim (CO-4).** The 10-character minimum exists so a report says something. Ten spaces, or a word padded with spaces, would pass an untrimmed count and arrive empty. Trimming only the ends keeps the user's line breaks and spacing inside the text. So `'          '` (whitespace only) is a 400, `'   short   '` is a 400 (5 code points), and `'  0123456789  '` is accepted and stored as `'0123456789'`.

**Why the NUL rule is in the schema (CO-2).** Postgres `text` cannot hold U+0000, so a NUL that reached the insert would fail in the database as a 500. The repository keeps its role as a backstop; the product schema refuses it first.

**Oversize.** Two layers. The raw body is capped at `ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES = 65536` UTF-8 bytes, measured on the text before `JSON.parse`, so an oversize body is never parsed (413). 64 KiB leaves room for the largest legitimate body (5,000 four-byte characters is 20 KB, plus JSON escaping of quotes and line breaks and a 512-character page). The field bounds above then refuse an over-long message or page (400).

**Model module additions.** `issueReportModel.ts` stays pure and client-safe. It gains `ISSUE_REPORT_MESSAGE_MIN_LENGTH`, `ISSUE_REPORT_AREA_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/` and `ISSUE_REPORT_ENVIRONMENT_PATTERN = /^[a-z][a-z-]{1,31}$/`, the 20261137 CHECK patterns. The area map test and the environment test assert against them. Whether `IssueReportRepository` should import them instead of its two inline copies is SA Q9.

---

## 5. Area Route Map

**File:** `lib/business-os/issue-reports/issueReportArea.ts` (pure, new)

The lifecycle label set is DEVELOPMENT_LIFECYCLE §8.3: `crm`, `scheduling`, `payments`, `insights`, `auth`, `plugins`, `admin`, followed by "…". The map points a Business OS route at one of those labels, and only those (SR-7: never a made-up label). The value stored is the label without its `area:` prefix, as the `area` CHECK expects.

**Proposed map (option A, the listed labels only):**

| First path segment under `/business-os/` | Area | Page |
|---|---|---|
| `crm` | `crm` | Contacts |
| `money` | `payments` | The Money tab |
| `orders` | `payments` | The older orders page (still reachable, and linked from outside the app) |
| `reports` | `insights` | The business overview |
| anything else, including `/business-os` itself, `settings`, `website`, `email-automation`, `upgrade-modal-demo` | NULL | No listed label fits |
| any page not under `/business-os/` | NULL | — |

`scheduling` has no page of its own today (it is reached from the header and the home page), so nothing maps to it yet.

**Option B** would add labels for the unmapped pages (for example `website`, `automations`, `settings`) and record them in DEVELOPMENT_LIFECYCLE §8.3. That gives the on-duty person an area on more reports, but it is a lifecycle doc change and the labels must later exist in GitHub (M4). Option A is the default here because it stays inside the decided label list. SA Q4.

**Matching rule.** `issueReportAreaOf(page: string): string | null`:

- Split the path on `/`. A match needs segment 1 to equal `business-os` exactly and segment 2 to be a key of the map exactly. Case-sensitive; no prefix matching, so `/business-os/crmx` is NULL and `/business-os-crm` is NULL.
- Deeper segments do not matter: `/business-os/crm/contacts/:id` is `crm`.
- A trailing slash is tolerated (`/business-os/crm/` is `crm`).
- The map is a frozen `Readonly<Record<string, IssueReportArea>>`, where `IssueReportArea` is the union of the values, so M3's triage enum (§5.2 of the requirement) can be built from it.

---

## 6. Environment Value Set (SA Q6)

**Ruling proposed:** the stored value is the build's **deployment role**, `appVersionOf(currentAppVersionSource()).environment`, from `lib/version/readAppVersion.ts`. That is `deploymentRoleOf` in `lib/admin/environment/classifyEnvironment.ts`, the classifier the app version stamp (R19) and `/admin/environment` already use, so a report, `/api/version` and the admin page can never disagree about where a build runs.

**Value set:** `production`, `staging`, `preview`, `development`, `local`, `unknown` (the `DeploymentRole` type in `lib/admin/environment-types.ts`). All six match the 20261137 shape CHECK `^[a-z][a-z-]{1,31}$`; a test pins that (§14 U-12).

**How Staging is told apart from a Preview deployment.** `environmentLabelOf` reads only `VERCEL_ENV`, which says `preview` for every Preview deployment. `deploymentRoleOf` adds the branch, `VERCEL_GIT_COMMIT_REF`, per DEVELOPMENT_LIFECYCLE §3:

| `VERCEL_ENV` | `VERCEL_GIT_COMMIT_REF` | Stored |
|---|---|---|
| `production` | `production` | `production` |
| `production` | `main` | `staging` (while `main` is still the Vercel production branch) |
| `preview` | `main` | `staging` (once `production` is the production branch) |
| `preview` | any other branch | `preview` |
| `preview` | `production` | `unknown` |
| `production` | any other branch | `unknown` |
| `development` | — | `development` |
| unset, `NODE_ENV=development` | — | `local` |
| anything else | — | `unknown` |

So Staging is "a build of `main`", whichever Vercel environment carries it, and a feature-branch preview stays `preview`. No new environment variable is needed, and nothing in this slice reads the whole `process.env` (the version module reads its names literally, SA-V3).

**Why not `environmentLabelOf`.** It cannot produce `staging`, and it would store `production` for Staging builds today.

**Why not a DB enum.** The value set is owned by the classifier, so it is pinned in a test, not frozen in the database (1.1 SA Q6).

The commit stamp from the same function is **not** stored in 1.2: the app version is M2 (slice 2.1, OQ-S9).

`issueReportEnvironment()` lives in `issueReportSubmit.ts` and returns that value. It never throws (the version reader fails soft to `unknown`).

---

## 7. Per-Account Rate Limit

### 7.1 Storage: it exists already

The new function stores nothing new. It calls the existing atomic `public.rate_limit_hit(p_key text, p_window_seconds integer, p_limit integer)` through the existing `rateLimitRepository.hit`, which writes the existing `public.rate_limit_counters` table (migration 20261047: primary key `(key, window_start)`, fixed windows, `SECURITY INVOKER`, service role only). Over twenty routes already call it.

### 7.2 Function design

**File:** `lib/security/rateLimit.ts` (modify: one function and one interface beside the existing ones; nothing existing changes)

```typescript
/** One per-account allowance: requests per fixed window. */
export interface AccountRateLimitRule {
  limit: number;
  windowSeconds: number;
}

export interface AccountRateLimitOutcome extends RateLimitOutcome {
  /** Seconds until this window closes; the route's Retry-After. */
  retryAfterSeconds: number;
}

/**
 * Count one request against an ACCOUNT's allowance (OQ-S6). No IP part: the
 * same account on two networks shares one count, and two accounts behind one
 * gateway never share one. Call it after validation and before the effect.
 */
export async function rateLimitAccount(
  route: string,
  userId: string,
  rule: AccountRateLimitRule,
  now: () => number = Date.now,
): Promise<AccountRateLimitOutcome>;
```

| Decision | Detail | Why |
|---|---|---|
| Key | `ok:{route}:{windowSeconds}:{accountKey}`, where `accountKey` is the first 32 hex characters of `sha256(userId)` | The `ok:` bucket and the hashed id follow the ruling. The raw account id never sits in the counter table or its log line, as the IP is hashed today |
| Window in the key | Added on purpose (a small deviation from the ruling's `ok:{route}:{sha256(userId)}`, SA Q3) | `window_start` is "now" floored to the window. At 00:00 UTC the hour window and the day window start at the same instant, so with one key the two calls would land on the **same row** and count each other. The window segment keeps the two counters apart for every caller, so no caller can get this wrong |
| No request argument | The function takes no `Request`, so it cannot read a header | "No IP part" is then structural, not a convention |
| Blank id | A blank or non-string `userId` **throws**, never counted. *(1.2a: changed from "refused with `allowed: false` and logged at `error`", per the SA optimisation note.)* | Several blank ids would otherwise share one bucket, and an `allowed: false` would reach the user as a rate-limit 429, the wrong message. Unreachable behind `getUser()`; the route answers 500. **1.2b (SA D-1):** the route must call `rateLimitAccount` inside its try/catch, so a throw becomes the route's generic 500 with no `details` outside development |
| Invalid rule (SA C-1) | Throws before the repository call unless `windowSeconds` is an integer from 1 to 86400 and `limit` is a positive integer | A 0 window gives `NaN` and a fraction a fractional `Retry-After`; the database rejects a non-positive window, which would degrade and so allow every call; a window over a day outlives the counter's one-day prune, which would reset its live row. Tested for 0, 1.5, 86401 and a limit of 0, and the 1 and 86400 edges are accepted |
| Fails open | The repository's `degraded` verdict passes through as `allowed: true, degraded: true`. *(1.2a: no warn of its own; the repository already warns with the key, per the SA note.)* **On a degraded counter the repository's warn logs the full key, so the account pseudonym is in that line (SA comment 3).** | As the rest of the limiter and OQ-S6 rule. The outbound caps (1.3 on) are the backstop. The pseudonym in the repository's line is accepted: the route's own log line for the same request already carries the raw user id (§11), so it adds nothing not already linkable, and changing the shared repository's log shape is outside "nothing existing changes". **U-2 covers the limiter's own logger only**, not the repository's line |
| Key naming | The hashed id is a **pseudonym**, not anonymous: anyone holding the account list can recompute it (SA Q3(c)) | Comments and docs say so |
| Over-limit log | `logger.warn({ route, windowSeconds, hits, limit }, 'Account rate limit exceeded')`. No account key, no id | The route's own log line carries the user id (§11) |
| `retryAfterSeconds` | `windowSeconds - (floor(now() / 1000) % windowSeconds)`, at least 1 | The same flooring the database uses, so it points at the real end of the window. Server clock against the database's `now()`: a few seconds of skew at most |

### 7.3 The two windows

*(1.2b. These constants are not added in 1.2a; see §1.)* "Per day" means the **UTC calendar day**, not the user's local day (SA RC-3).

**File:** `lib/business-os/issue-reports/issueReportSubmit.ts`

```typescript
export const ISSUE_REPORT_RATE_LIMIT_ROUTE = 'issue-report-submit';
export const ISSUE_REPORT_RATE_LIMITS = {
  hourly: { limit: 5, windowSeconds: 3600 },
  daily: { limit: 20, windowSeconds: 86400 },
} as const satisfies Record<string, AccountRateLimitRule>;
```

- **Hourly first, then daily, and the daily call is made only if the hourly one allowed.** If the daily window were counted first, an account trying 20 times in its first hour (5 stored, 15 refused by the hourly window) would use up its whole day. In this order the daily counter only counts attempts that passed the hourly window.
- An attempt refused by either window is not stored (CR-4) and is answered 429.
- What "per hour" and "per day" mean with fixed windows: the hour is the clock hour, the day is the UTC calendar day. Up to 5 can land just before an hour boundary and 5 just after; likewise for the day. The SA already accepted fixed windows for this counter (an abuse brake, not a meter; 20261047). SA Q3 confirms this reading for CR-4.
- A store failure (step 7) after counting still uses one attempt. Accepted: it is rare, and a retry within the allowance still works.

---

## 8. Responses

Every body follows the CLAUDE.md error format and carries a stable `code` the 1.5 form can translate (SR-8). The English `error` text is for logs and tools only. `details` is present **only** when `process.env.NODE_ENV === 'development'` (CO-3). A repository or caught error's `message` is never placed in a body outside development.

| Status | `code` | Body (beyond `success`) | When |
|---|---|---|---|
| 201 | — | `data: { reference }` | Stored |
| 400 | `invalid_input` | `error: 'Invalid input'`, `details` (dev only: `flatten()`) | Bad JSON, schema failure, unknown key |
| 401 | `unauthorized` | `error: 'Unauthorized'` | No verified session |
| 404 | `not_found` | `error: 'Not found'` | Flag off |
| 413 | `payload_too_large` | `error: 'Request body too large'` | Over 64 KiB |
| 429 | `issue_report_rate_limited` | `error`, `retryAfterSeconds` | Either window over its limit |
| 500 | `issue_report_not_stored` | `error: 'Could not send your report. Please try again.'`, `details` (dev only) | The repository returned an error |
| 500 | `internal_error` | `error: 'Internal server error'`, `details` (dev only) | Anything thrown |

**The 429 body (SR-8):**

```json
{
  "success": false,
  "code": "issue_report_rate_limited",
  "error": "Too many reports in a short time. Please try again later.",
  "retryAfterSeconds": 1834
}
```

Headers: `Retry-After: <retryAfterSeconds>`, `Cache-Control: no-store`. The shared `tooManyRequests` (fixed English, no `code`) is not used. One code covers both windows; `retryAfterSeconds` tells the form how long, so it words the wait from that number alone ("in about N minutes / hours") in the user's language. The day window is the UTC day, not the user's day, so the form never says "tomorrow" (SA RC-3).

**Response helper.** A local `json(body, status, headers?)` like the `export-requests` route's, so every answer gets `no-store`.

---

## 9. Flag `isIssueReportingEnabled`

| Item | Value |
|---|---|
| Variable | `BUSINESS_OS_ISSUE_REPORTING_ENABLED` |
| Reader | `isIssueReportingEnabled()` in `lib/utils/featureFlags.ts`. Not `use…` (CLAUDE.md, `npm run lint:hooks`) |
| Parse | `parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORTING_ENABLED, false)`: `true` / `1` on; unset, blank or anything else off. The same lenient parse as the boost switch; this flag guards nothing irreversible |
| Scope | **Server only**, no `NEXT_PUBLIC_`. Slice 1.5 hides the button from a server read passed down by the layout, so the client bundle never decides |
| Default | Off |
| Catalogue | One `flag(...)` row in `lib/admin/environment/catalogue.ts`, group `features`, `'lenient'`, default `false`, `OPTIONAL`, `docLink: FLAGS_DOC`. Required by `catalogueDrift.guard.test.ts` |
| `.env.example` | `BUSINESS_OS_ISSUE_REPORTING_ENABLED=false` with a one-line comment |
| `getFeatureFlags()` | Not added, as for the other recent server-only Business OS flags (boost, self-delete); it is a debug helper with no consumer |
| Docs | `docs/feature_flags.md`: a row in "Available Flags", a "Business OS: issue reporting" section (what off and on do, the ladder Dark → Staging → Pilot → On, that 1.5 reads it for the button), a Change History row, and the version bump |

**Refusal status while off: 404, before the session is read.** This is the precedent of both Business OS switches that guard a route (`BUSINESS_OS_CREDITS_BOOST_ENABLED` and `BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED`): a dark feature behaves as if it did not exist. A 403 would say the route exists and the caller lacks a right, which is not true. A 503 would read as an outage and invite retries. Checking before `getUser()` costs no auth round trip on a route nobody should be calling yet, and gives the same answer to signed-in and signed-out callers.

**Pilot allow-list.** Requirement §1.2 says each milestone flag carries its own pilot allow-list (precedent `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS`). The 1.2 row does not name one, so it is not in this plan. SA Q8 asks whether it belongs here or in the slice that first needs the Pilot rung.

---

## 10. Audit Events and Audience

| Item | Value |
|---|---|
| Event | `BOS_ISSUE_REPORT_SUBMITTED: 'BOS_ISSUE_REPORT_SUBMITTED'` in `AUDIT_EVENTS` (`lib/audit/events.ts`). The requirement's `issue_report.submitted` written in the registry's convention: every value there is SCREAMING_SNAKE, and the `BOS_` prefix files it under Business OS in the admin dropdown. SA Q1 |
| Metadata | `EVENT_METADATA`: `severity: 'info'`, no compliance flags, description `'A Business OS user sent a problem report (reference and ids only, never the text)'` |
| Audience | `[AUDIT_EVENTS.BOS_ISSUE_REPORT_SUBMITTED]: 'bos'` in `lib/audit/eventAudience.ts`. The Business OS count pin in `eventAudience.test.ts` goes up by one, with a comment line in its running list |
| Dropdown group | `{ prefix: 'BOS_ISSUE_REPORT_', label: 'Business OS Issue Reports' }` in `GROUP_RULES` (`lib/audit/filterOptions.ts`). Cosmetic: without it the event falls into a group called "Bos" |
| Entity type | **New** `'issue_report'` in `AUDIT_ENTITY_TYPES` (`lib/audit/types.ts`), entity id = the report id. Classified `'owner'` in `AUDIT_ENTITY_OWNER_VISIBILITY` (`lib/audit/ownerVisibility.ts`): the owner's own act, and the row holds nothing an owner should not see. `audit_trail.entity_type` has no DB CHECK, and an `'owner'` type does not change the owner policy's list, so no migration. SA Q2 (the alternative is `'user'` with the account id, as `DATA_EXPORT_REQUESTED` does) |
| Write | `await logAndFlush(entry, requestLogger, { reason: 'issue report submitted', continues: 'the report stands' })` from `lib/audit/boundedAuditFlush.ts`, as the `export-requests` POST does. Bounded, never rejects, so an audit failure never fails the request, and the row is written before the serverless instance can freeze (SA Q11) |
| Entry | `action`, `entityType: 'issue_report'`, `entityId: report.id`, `userId: user.id`, `resourceName: report.reference`, `details: { reference, category_hint, area, environment }`, `severity: 'info'` |
| Never in the entry | The message, the page, an email address, any request header |

Later `issue_report.*` events (emailed, triaged, decided, actioned, notified; CR-8) arrive with the slices that write them. Only the one 1.2 writes is registered here, so no event is registered that nothing writes. Triage and reviewer events (M3) are operator data; whether they need an operator-only entity type, and so an owner-policy migration, is for the M3 workplan.

---

## 11. Logging

`createLogger({ module: 'BusinessOsIssueReportsAPI' })`, then `logger.child({ correlationId })` for every line of a request. Errors always as `{ err }`. No `console.*` anywhere in new or touched code.

| Line | Level | Fields |
|---|---|---|
| Refused: invalid input | `info` | `userId`, `code: 'invalid_input'` |
| Refused: body too large | `info` | `userId`, `code: 'payload_too_large'`, `bytes` |
| Refused: rate limit | `info` | `userId`, `code: 'issue_report_rate_limited'`, `window: 'hourly' \| 'daily'`, `hits`, `limit` |
| Rate limiter degraded (fail open) | `warn` | `userId`, `window`, `code: 'rate_limit_degraded'` |
| Store failed | `error` | `userId`, `code: 'issue_report_not_stored'`, `errorCode` (the repository's error code only) |
| Stored | `info` | `userId`, `reportId`, `reference`, `area`, `environment`, `categoryHint`, `durationMs` |
| Unexpected throw | `error` | `err` |

**Never logged (CR-7):** the message text, the page path, the body, the session email, any header. The page is captured context, so it stays out of logs even though it is not owner text; `area` is the safe summary of it. A route test spies on the logger and asserts that a sentinel message string and the page never appear in any call (§14 R-22).

The repository's own `create` log (`id`, `userId`, `reference`, `duration`) already follows the same rule.

---

## 12. Migration Check

**No migration is needed.** Checked against the migration files on the base commit:

| Needed | Exists | Where |
|---|---|---|
| `public.issue_reports` with the columns `create` writes and its CHECKs | ✅ | 20261137, applied to the live database with 1.1a (1.1 workplan header) |
| `public.rate_limit_counters` and `public.rate_limit_hit(text, integer, integer)` | ✅ | 20261047, called by the existing throttled routes |
| A DB constraint on `audit_trail.entity_type` | None exists (stated in `lib/audit/types.ts`), so a new entity type needs no migration | — |
| An owner-policy change for the new entity type | Not needed: it is `'owner'`, and the policy lists only `'operator'` types | `lib/audit/ownerVisibility.ts` |

Before writing code, Dev re-checks the live schema read-only with the `business-os-schema-check` skill: `issue_reports` columns and CHECK names, and `to_regprocedure('public.rate_limit_hit(text,integer,integer)') IS NOT NULL`. If anything differs, Dev stops and reports to TL; no migration is written in this slice.

**Result (task 1, with RC-5), 2026-11-28.** TL ran the read-only check against the live database (project AgentsPilot-dev):

| Check | Result |
|---|---|
| `public.rate_limit_hit(p_key text, p_window_seconds integer, p_limit integer)` exists | ✅ |
| `has_function_privilege('service_role', …rate_limit_hit…, 'EXECUTE')` (RC-5) | ✅ |
| `public.rate_limit_counters` exists, and `service_role` can INSERT into it | ✅ |
| `public.issue_reports` has all 15 expected columns | ✅ |

Nothing differs, so no migration. The live proof of the limit stays the M1 "sixth report within the hour is refused" check on Staging.

**RC-6 for 1.2a:** 1.2a makes **no environment change and no migration**. It adds one function to a shared module and nothing calls it. The flag, and the rule that it is set on no Vercel environment in 1.2, arrive with 1.2b (§9).

---

## 13. Files to Create / Modify

| # | File | Action | Reason |
|---|---|---|---|
| 1 | `app/api/business-os/issue-reports/route.ts` | create | The `POST` route (§3) |
| 2 | `app/api/business-os/issue-reports/__tests__/route.test.ts` | create | Route tests R-1 to R-27 (§14) |
| 3 | `lib/business-os/issue-reports/issueReportSubmit.ts` | create | Body schema, body byte cap, rate-limit rules and route key, response codes, `issueReportEnvironment()`. `server-only` |
| 4 | `lib/business-os/issue-reports/__tests__/issueReportSubmit.test.ts` | create | Schema and environment unit tests |
| 5 | `lib/business-os/issue-reports/issueReportArea.ts` | create | The fixed area route map and `issueReportAreaOf` (§5). Pure |
| 6 | `lib/business-os/issue-reports/__tests__/issueReportArea.test.ts` | create | Area map unit tests |
| 7 | `lib/business-os/issue-reports/issueReportModel.ts` | modify | Add `ISSUE_REPORT_MESSAGE_MIN_LENGTH`, `ISSUE_REPORT_AREA_PATTERN`, `ISSUE_REPORT_ENVIRONMENT_PATTERN` |
| 8 | `lib/business-os/issue-reports/__tests__/issueReportModel.test.ts` | modify | Pin the new constants |
| 9 | `supabase/migrations/__tests__/issue-reports.migration.test.ts` | modify | Pin the two new patterns to the 20261137 CHECK text, as the reference pattern already is |
| 10 | `lib/security/rateLimit.ts` | modify | **1.2a.** `AccountRateLimitRule`, `AccountRateLimitOutcome`, `rateLimitAccount` (§7). Existing functions untouched |
| 11 | `lib/security/__tests__/rateLimit.test.ts` | modify | **1.2a.** Account-keyed tests (§14 U-1 to U-10) |
| 12 | `lib/utils/featureFlags.ts` | modify | `isIssueReportingEnabled` |
| 13 | `lib/utils/__tests__/featureFlags.test.ts` | modify | Default off, on, garbage off |
| 14 | `lib/admin/environment/catalogue.ts` | modify | Catalogue row for the new variable |
| 15 | `.env.example` | modify | The new variable, `false` |
| 16 | `docs/feature_flags.md` | modify | Flag row, section, Change History, version |
| 17 | `lib/audit/events.ts` | modify | `BOS_ISSUE_REPORT_SUBMITTED` and its metadata |
| 18 | `lib/audit/eventAudience.ts` | modify | Tag `'bos'` |
| 19 | `lib/audit/__tests__/eventAudience.test.ts` | modify | Business OS count + 1 |
| 20 | `lib/audit/filterOptions.ts` | modify | `BOS_ISSUE_REPORT_` group rule |
| 21 | `lib/audit/types.ts` | modify | `'issue_report'` entity type (SA Q2) |
| 22 | `lib/audit/ownerVisibility.ts` | modify | `issue_report: 'owner'` (SA Q2) |
| 23 | `lib/repositories/IssueReportRepository.ts` | modify (only if SA Q9 says yes) | Import the two patterns instead of the inline copies. No behaviour change |
| 24 | `docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md` | modify | Change History row for the 1.2 stage, and the 1.2 row's boxes at QA pass |
| 25 | this workplan | modify | Task ticks, notes |

Not touched: `app/api/contact/**`, `RateLimitRepository.ts` functions (its header comment was corrected in 1.2a, SA C-2: comment only), any migration, any UI, `lib/business-os/entitlements/**`, `lib/notifications/**`.

**Split:** 1.2a is files 10 and 11, the header comment of `lib/repositories/RateLimitRepository.ts` (SA C-2, comment only), plus this workplan and the requirement's Change History row (files 24, 25). 1.2b is every other file, plus its own rows in files 24 and 25.

**Estimated size:** about 450 lines of production code and 650 lines of tests across the files above. Two to three working days.

---

## 14. Test List

All Jest, no network: the repository, the limiter's repository, `getUser`, the flag and `logAndFlush` are mocked at their seams (`tests/jest-no-network.ts` refuses anything else). No test file contains a backslash-hex escape (Tailwind scans `app/` and `lib/`); NUL is built with `String.fromCharCode(0)`. The audit is mocked at `logAndFlush`, so no hand-rolled `AuditTrail` sink without a `log` method is involved.

### Route: `app/api/business-os/issue-reports/__tests__/route.test.ts`

| # | Case | Expect |
|---|---|---|
| R-1 | Flag off | 404 `not_found`; `getUser`, limiter and repository never called |
| R-2 | No session | 401; limiter and repository never called |
| R-3 | **Happy path** | 201 `{ success: true, data: { reference } }`; `create` called once with exactly `{ userId: <session id>, message, categoryHint, page, area, environment }`; `no-store` header |
| R-4 | Happy path, no `categoryHint` | `create` gets `categoryHint: null` or absent; 201 |
| R-5 | Body carries `userId` and, separately, `user_id` (another uuid) | 400 `invalid_input`; limiter and repository never called (CO-1, tenant-isolation-guard Step 7) |
| R-6 | Body carries `area`, `environment`, `email`, `to`, `recipient`, `reference` or `status` (one test each, `it.each`) | 400; repository never called (CR-2) |
| R-7 | Message whitespace only (`'          '`) | 400 (CO-4) |
| R-8 | Message `'   short   '` (5 after trim) | 400 |
| R-9 | Message `'  0123456789  '` | 201; `create` gets `'0123456789'` (trimmed, exactly 10) |
| R-10 | NUL inside the message | 400, not 500; repository never called (CO-2) |
| R-11 | NUL inside the page | 400; repository never called (CO-2) |
| R-12 | Message of 5,001 code points | 400 |
| R-13 | Message of 5,000 astral characters (10,000 UTF-16 units) | 201 (code points are counted) |
| R-14 | Page without leading `/`, with `?`, with `#`, of 513 code points (`it.each`) | 400 |
| R-15 | `categoryHint: 'other'` | 400 |
| R-16 | Invalid JSON; a JSON array; a blank body | 400 each |
| R-17 | Body over 65,536 bytes | 413 `payload_too_large`; not parsed; limiter never called |
| R-18 | **Over the hourly limit** | 429; body `{ success: false, code: 'issue_report_rate_limited', error, retryAfterSeconds }`; `Retry-After` header equals `retryAfterSeconds`; daily window and repository never called |
| R-19 | Hourly allowed, **over the daily limit** | 429 with the daily `retryAfterSeconds`; repository never called |
| R-20 | Repository returns an error whose message is a sentinel string, `NODE_ENV=test` | 500 `issue_report_not_stored`; body has no `details`; the sentinel is nowhere in the body (CO-3) |
| R-21 | `getUser` throws, `NODE_ENV=test`; then the same with `NODE_ENV=development` | 500 `internal_error`, no `details`; in development `details` is present (CO-3) |
| R-22 | Logs | Across R-3, R-18 and R-20, no logger call contains the message sentinel or the page string (CR-7); every line comes from the correlation-id child |
| R-23 | Invalid body does not count | After R-7 and R-17, the limiter was never called (CR-4: counted after Zod) |
| R-24 | Audit | `logAndFlush` called once on R-3 with `action: 'BOS_ISSUE_REPORT_SUBMITTED'`, `entityType: 'issue_report'`, `entityId` = report id, `userId` = session id, `details` exactly `{ reference, category_hint, area, environment }`; not called on any refusal |
| R-25 | Area and environment wiring | Page `/business-os/crm/contacts/:id` stores `area: 'crm'`; page `/business-os/settings` stores `area: null`; with `VERCEL_ENV=preview` and `VERCEL_GIT_COMMIT_REF=main` the stored environment is `staging` |
| R-26 | Limiter degraded (fails open) | 201, report stored, one `warn` with `code: 'rate_limit_degraded'` |
| R-27 | Correlation id | An incoming `x-correlation-id` is the one on the child logger |

The four the row requires: happy path R-3, unauthenticated R-2, invalid input R-5 to R-16, over limit R-18 and R-19.

### Unit: `rateLimitAccount` in `lib/security/__tests__/rateLimit.test.ts`

*(1.2a. All ten built and passing; U-7 also asserts no warn of its own, U-9 asserts a throw, per §7.2. After SA's code review: C-1 adds invalid-rule cases (0, 1.5, 86401, limit 0; never counted) and the 1 / 86400 edges; the U-8 millisecond case is retitled to say it rounds up. U-2 covers the limiter's own logger only; the repository's degraded warn holds the key, see §7.2.)*

| # | Case |
|---|---|
| U-1 | Key is `ok:issue-report-submit:3600:<32 hex>`; the 32 hex equal the first 32 of `sha256(userId)` |
| U-2 | The raw user id appears nowhere in the key or in any log call |
| U-3 | Two calls with the same id give the same key; two ids give two keys |
| U-4 | The hour and day rules give different keys for the same id (the window segment, §7.2) |
| U-5 | The function signature has no request; a test calls it with no headers available and it still counts (no IP part) |
| U-6 | Over the limit: `allowed: false`, `hits` passed through, one `warn` with `route`, `windowSeconds`, `hits`, `limit` |
| U-7 | Degraded repository verdict: `allowed: true, degraded: true` |
| U-8 | `retryAfterSeconds` with an injected clock: at 10:15:00 UTC the hour window answers 2700; at 23:59:59 UTC the day window answers 1; never 0 |
| U-9 | Blank, whitespace-only or non-string `userId` throws without calling the repository *(1.2a: was "refused, with one `error` log"; see §7.2)* |
| U-10 | The existing `rateLimit` tests still pass unchanged (nothing existing was modified) |

### Unit: area map, schema, environment, model, flag, audit

| # | File | Case |
|---|---|---|
| U-11 | `issueReportArea.test.ts` | Each mapped segment gives its area; deeper paths and a trailing slash too; `/business-os`, `/business-os/settings`, `/business-os/crmx`, `/business-os-crm`, `/BUSINESS-OS/crm`, `/crm`, `/` give NULL; every map value matches `ISSUE_REPORT_AREA_PATTERN`; every map value is one of the DEVELOPMENT_LIFECYCLE §8.3 labels listed in the test |
| U-12 | `issueReportSubmit.test.ts` | Every `DeploymentRole` value matches `ISSUE_REPORT_ENVIRONMENT_PATTERN`; `issueReportEnvironment()` returns the deployment role for the table rows in §6 (env stubbed per test, restored after) |
| U-13 | `issueReportSubmit.test.ts` | Schema bounds at 9 / 10 / 5,000 / 5,001 code points after trim; NUL in each field; strict unknown key; the limits are 5 / 3600 and 20 / 86400 |
| U-14 | `issueReportModel.test.ts` | `ISSUE_REPORT_MESSAGE_MIN_LENGTH === 10`; the module still imports nothing |
| U-15 | `issue-reports.migration.test.ts` | The two new pattern sources equal the 20261137 `issue_reports_area_shape` and `issue_reports_environment_shape` CHECK patterns |
| U-16 | `featureFlags.test.ts` | Unset off; `true` and `1` on; `yes`, blank, `TRUE ` per the lenient parser's rules |
| U-17 | `eventAudience.test.ts` | Every event tagged (existing), the Business OS count pin + 1 |
| U-18 | existing guards | `catalogueDrift.guard.test.ts`, `ownerVisibility.test.ts`, `filterOptions.test.ts`, `stepZeroRegistrations.test.ts`, `mockedRepositoryMethods.guard.test.ts` and `npm run lint:hooks` pass unchanged |

**Before handover:** the targeted suites above, all of `lib/audit/__tests__`, `lib/security/__tests__` and `lib/admin/environment/__tests__`, typecheck clean for every touched file (checked for an OOM crash, per the ship drill), `npm run lint` on touched files.

---

## 15. Optional Split: 1.2a and 1.2b

> **Decided by Barak, 2026-11-28: "Split, limiter first".** This is SA's preferred reverse order, so the names are reassigned: **1.2a is the limiter, 1.2b is the route.** The table below is the decided split. The text after it is the original offer, kept as the record; where it says the route ships first, read it in the decided order. With the limiter first, the route is wired to both windows from its first commit, so there is never a merged route without its limit and the "must merge before the flag is set" rule falls away.

| Slice | Contains | Review focus |
|---|---|---|
| **1.2a** rate limit (decided first) | Files 10 and 11: `rateLimitAccount`, its interfaces, tests U-1 to U-10. Purely additive; nothing calls it. No environment change, no migration (RC-6) | The new pattern in a shared security module, on its own |
| **1.2b** route, flag, Zod, area, environment, audit, 429 body | Files 1 to 9 and 12 to 25, with step 5 in the route from its first commit. Tests R-1 to R-27 and U-11 to U-18 | The tenant binding, the schema and carry-overs CO-1 to CO-4, the environment ruling, the area map, the audit registration, the wiring of both windows |

*Original offer (record):* the whole row fits a few days and one reviewable diff of roughly 1,100 lines (about 40% production code). If Barak prefers two smaller diffs, this is the cut that keeps each one coherent.

**Why this cut.** The account-keyed limiter is the only approved new pattern in the slice, and it sits in a shared security file other routes use; on its own it gets the narrow review it deserves. The rest is one feature, reviewed against the requirement row.

**What the cut costs.** Between the two merges the route has no rate limit. That is safe only because the flag stays off until 1.5 and nothing in the app calls the route; 1.2b must merge before the flag is set on any environment, and the 1.2a flag doc says so. A second PR also adds one more review and merge round.

Without the split, the order of the task list in §18 is the same, so the work is identical either way.

---

## 16. Out of Scope

| Item | Where it lands |
|---|---|
| Support email, outbox table, the report-plus-outbox transaction | 1.3 |
| Acknowledgement email | 1.4 |
| Form, header button, reading the flag in the layout, translating the codes, export module switched on | 1.5 |
| App version (commit) stamped on the report | 2.1 |
| Captured context (`context` jsonb), server-side redaction of §4.3, screenshot | M2 |
| Refusing reports from an account on payment hold | Not planned: the payment-hold screen does not offer the button (OQ-B2), and the route takes the session account like any other owner route. SA Q10 |
| The other `issue_report.*` events | The slices that write them |

---

## 17. Open Questions for SA

| # | Question | Dev default |
|---|---|---|
| Q1 | Event name. The requirement says `issue_report.submitted`; the registry has no dotted values and uses SCREAMING_SNAKE with a `BOS_` prefix for Business OS events. Use `BOS_ISSUE_REPORT_SUBMITTED`? | Yes |
| Q2 | Audit entity: a new `'issue_report'` entity type (id = report id, owner-visible, no migration), or `'user'` with the account id and `report_id` in `details`, as `DATA_EXPORT_REQUESTED`? | New `'issue_report'`: every CR-8 event is about one report |
| Q3 | Rate-limit key `ok:{route}:{windowSeconds}:{sha256(userId) first 32 hex}`: the window segment is added to the ruled key so the hour and day counters never share a row at aligned boundaries. Also confirm (a) fixed windows mean clock hour and UTC day for CR-4, (b) hourly first and daily only if hourly allowed, (c) the 32-hex truncation, matching the IP hash | As written in §7 |
| Q4 | Area map: option A (only the decided lifecycle labels; `website`, `email-automation`, `settings` and home stay NULL) or option B (add labels and record them in DEVELOPMENT_LIFECYCLE §8.3)? | A |
| Q5 | Should the route also replace record ids in `page` (uuid or long digit segments become `:id`) in 1.2? §4.1 says the browser does it (1.5), and the server redactor of §4.3 arrives with M2 | Not in 1.2: the row does not name it, and the page shape rules already refuse query strings and fragments |
| Q6 | Flag off answers 404 before the session read (§9), following the boost and self-delete switches | 404 |
| Q7 | Raw body cap 64 KiB, answered 413 `payload_too_large` | As written |
| Q8 | Pilot allow-list for this flag: in 1.2, or in the slice that first needs the Pilot rung? | Not in 1.2: the row does not name it |
| Q9 | Move the area and environment CHECK patterns into `issueReportModel.ts` and have `IssueReportRepository` import them (a two-line change to 1.1b code, no behaviour change), or leave the repository's inline copies and only pin the new constants by test? | Move and import: one copy of each pattern |
| Q10 | The route does not refuse accounts on payment hold (OQ-B2 is handled by the UI not offering the button). Acceptable? | Yes |
| Q11 | Audit through `logAndFlush` (awaited, bounded, never rejects), as the `export-requests` POST does, rather than a fire-and-forget `log()` | `logAndFlush` |

---

## 18. Task List

Barak took the split, limiter first (§15). Each task is tagged with its slice.

- ✅ 1. **[1.2a]** Re-check the live schema read-only (`business-os-schema-check`): `issue_reports` columns and CHECKs, `rate_limit_hit` present, and the service-role EXECUTE grant (RC-5) (§12). Done by TL 2026-11-28, all as expected (§12)
- ✅ 2. **[1.2b]** Model constants (file 7) and their pins (files 8, 9); repository import per SA Q9 (file 23)
- ✅ 3. **[1.2b]** Flag reader, catalogue row, `.env.example`, flag tests, `docs/feature_flags.md` (files 12 to 16). Also the flag's K-5 reader entry in `lib/admin/environment/__tests__/catalogue.test.ts` (see the 1.2b build notes)
- ✅ 4. **[1.2b]** Area map and its tests (files 5, 6)
- ✅ 5. **[1.2b]** Submit module: schema, byte cap, rate rules (`ISSUE_REPORT_RATE_LIMITS`), codes, `issueReportEnvironment()`, and tests (files 3, 4)
- ✅ 6. **[1.2b]** Audit registration: event, metadata, audience, count pin, group rule, entity type, owner visibility (files 17 to 22)
- ✅ 7. **[1.2a]** `rateLimitAccount` and its tests (files 10, 11)
- ✅ 8. **[1.2b]** The route (file 1) in the §3 order, with step 5 (both windows) from the first commit. `rateLimitAccount` is called inside the route's try/catch, so its throw (blank id, invalid rule) becomes the generic 500 with no `details` outside development (SA D-1)
- [ ] 8a. **[moved to 1.3, the next slice that ships a migration]** Correct the `COMMENT ON TABLE public.rate_limit_counters` from 20261047, which still describes keys as route plus hashed caller address only. Account keys now hold a per-account pseudonym. Only a migration can change it, so it is not in 1.2a (RC-6) and not in 1.2b either: 1.2b stays migration-free (TL brief, 2026-11-29). The repository's header comment was corrected in 1.2a (SA C-2)
- ✅ 9. **[1.2b]** Route tests R-1 to R-27 (file 2), plus the D-1 limiter-throw test
- ✅ 10. **[1.2a part]** `lib/security/__tests__/rateLimit.test.ts` 34/34 after the SA code-review fixes (29/29 before); typecheck clean for both touched files. **[1.2b]** the rest of §14: done, results in the 1.2b build notes
- ✅ 11. **[1.2a part]** Requirement Change History row for the split; status updated; hand to SA. **[1.2b part]** Change History rows for the 1.1b and 1.2a merges and for RC-4. The 1.2 boxes are ticked when 1.2b merges

### 1.2b build notes (Dev, 2026-11-29)

**Schema check (task 1).** Dev had no database tool in this session, so 1.2b relies on TL's read-only check of 2026-11-28 (§12): `issue_reports` with its 15 columns, `rate_limit_hit` present and executable by `service_role`. 1.2b adds no migration and changes no column use, so nothing in that check moved.

**How the SA rulings and carry-overs were built:**

| Item | Done |
|---|---|
| Q1, RC-4 | `BOS_ISSUE_REPORT_SUBMITTED`; the requirement's Change History records the dotted-name mapping and the owed pilot allow-list |
| Q2, RC-2 | `'issue_report'` in `AUDIT_ENTITY_TYPES`, `'owner'` in `ownerVisibility.ts`. Both comments say M3 operator data is never written against it and needs its own `'operator'` type and an owner-policy migration |
| Q3 | Hourly first; daily only if hourly allowed (R-18 asserts the daily call never happens) |
| Q4 | Option A: `crm`, `money` and `orders` (`payments`), `reports` (`insights`). Everything else is null |
| Q5, Q8, Q10 | No id replacement in `page`, no allow-list, no payment-hold refusal |
| Q6 | Flag off answers 404 before `getUser()` (R-1) |
| Q7 | 64 KiB cap on the UTF-8 bytes of the raw text, before `JSON.parse` (413). Fast path: a declared `Content-Length` over the cap is refused before the body is read |
| Q9 | Both patterns moved to `issueReportModel.ts`; `IssueReportRepository` imports them; the migration test pins their `.source` to the CHECK text |
| Q11 | `logAndFlush`, awaited before the 201 |
| RC-1 | `hasControlCharacter`, a `charCodeAt` loop (codes 0 to 31 and 127), on `page` only. The message refuses only NUL, so its line breaks and tabs are kept |
| RC-3 | No "tomorrow" wording; "per day" is the UTC day in the constants' comment and the flag doc |
| RC-6 | No environment change: the flag is in code, `.env.example`, the catalogue and the flag doc only |
| Staging | `issueReportEnvironment()` returns `appVersionOf(currentAppVersionSource()).environment` (`deploymentRoleOf`); R-25 pins `preview` + `main` as `staging` |
| CO-1, EC-3 | `userId` is `user.id` from `getUser()`, passed on untouched. R-5 refuses a body `userId` and `user_id`; a test asserts the limiter receives the exact session string (a mutation that upper-cases it fails 7 tests) |
| CO-2, CO-4 | NUL in message or page is 400 (R-10, R-11); whitespace-only is 400 (R-7); trimmed before the 10-character minimum (R-8, R-9) |
| CO-3, D-1 | No `details` outside development on 400, 500 `issue_report_not_stored` or 500 `internal_error` (R-16, R-20, R-21). A limiter throw is the generic 500 and nothing is stored (D-1 test) |
| EC-1 | `ISSUE_REPORT_RATE_LIMIT_ROUTE` is a typed `as const` constant; the 5/h and 20/day rules live in the server-only `issueReportSubmit.ts` |
| U-16 correction | The flag test asserts `"TRUE "`, `"True"`, `" true"` and `" 1 "` read as on, and `yes`, `on`, blank as off |
| Tailwind | No backslash on any added line in `app/` or `lib/`; NUL and control characters are built with `String.fromCharCode` |

**Departures from the plan, with the reason:**

| # | Departure | Why |
|---|---|---|
| B-1 | `lib/admin/environment/__tests__/catalogue.test.ts` gains one `READERS` entry for the new flag (not in §13) | Its "every flag is covered by K-5" check fails for a catalogued flag with no reader listed. One line, the same as every other flag |
| B-2 | The 401 and 404 bodies carry `code` (`unauthorized`, `not_found`) as well as `error` | §8 lists those codes; the boost and export precedents send only `error`. Adding the code lets the 1.5 form translate every answer the same way |
| B-3 | No owner-facing label for the event in `lib/audit/ownerEventPresentation.ts` | Not in §10 or the row. An unlabelled owner row is shown as it is written, which holds only the reference, the hint, the area and the environment |
| B-4 | Task 8a moved to 1.3 | TL brief: 1.2b stays migration-free |

**Mutation probes (Dev, reverted from a byte copy, hashes checked):** daily window checked first (4 tests fail), `.strict()` removed (10), the session id upper-cased (7), the `page` control-character check removed (4), the store error's text put in `details` (2). All five caught.

---

## SA Review Notes

### SA Workplan Review (1.2)

**Reviewed by SA — 2026-11-28**, against `origin/main` `26ba52f4` in the slice worktree.
**Status:** ✅ **Approved with changes.** RC-1 to RC-6 below are small and go into the implementation; no second plan review is needed. Dev may start once Barak has decided the scope (§15).

#### Claims checked in code

| Plan claim | Finding |
|---|---|
| `rate_limit_hit(text, integer, integer)` is an atomic fixed-window upsert on `(key, window_start)`, `SECURITY INVOKER`, executable only by the service role (20261047) | ✅ Read in the migration. `window_start` is `now()` floored to `p_window_seconds` in epoch seconds, so windows are UTC-aligned |
| One key for both windows would make the hour and day counters share a row | ✅ True. From 00:00 to 00:59 UTC both calls floor to the same instant, so `(key, window_start)` is the same row and each call counts the other's hits. The window segment is needed (Q3) |
| `rateLimitRepository.hit` fails open with `degraded: true`; `rateLimit` keys `ok:{route}:{sha256(ip) first 32 hex}` | ✅ `lib/repositories/RateLimitRepository.ts`, `lib/security/rateLimit.ts` |
| `deploymentRoleOf` gives `staging` for a build of `main` under either Vercel environment, `preview` for other branches; six-value `DeploymentRole` | ✅ `lib/admin/environment/classifyEnvironment.ts` (`STAGING_BRANCH = 'main'`, `PRODUCTION_BRANCH = 'production'`), `lib/admin/environment-types.ts`. `appVersionOf(currentAppVersionSource())` reads the names literally and fails soft |
| All six roles match the `issue_reports_environment_shape` CHECK; area CHECK is `^[a-z][a-z0-9_-]{0,39}$` | ✅ 20261137 |
| `IssueReportRepository.create` takes the allow-list and holds inline copies of the two patterns | ✅ Lines 116 and 119; it already imports from the model module |
| Flag-off 404 before the session read is the precedent | ✅ `account/delete` and `credits/boost/checkout` both do it |
| `parseBooleanFlag(x, false)`: `true` / `1` on, anything else off | ✅ It trims and lower-cases, so `TRUE ` is **on** and `yes` is off. U-16 must assert exactly that |
| `audit_trail.entity_type` has no DB CHECK; owner visibility is per entity type and the owner policy lists only `'operator'` types | ✅ `lib/audit/types.ts`, `lib/audit/ownerVisibility.ts` (`satisfies Record<EntityType, …>`, so a missing classification fails the typecheck) |
| `logAndFlush` logs and flushes within a bound and never rejects | ✅ `lib/audit/boundedAuditFlush.ts`; same use in `export-requests` and `account/delete` |
| Business OS pages: `crm`, `money`, `orders`, `reports`, `settings`, `website`, `email-automation`, `upgrade-modal-demo` | ✅ `app/business-os/*` |
| Catalogue row via `flag(...)`, group, parser, default | ✅ `lib/admin/environment/catalogue.ts` |

**Not verified:** the live schema. This review had no database tool, so the `issue_reports` columns and CHECK names, and `rate_limit_hit` in the live database, rest on the migration files. Task 1 stays mandatory, with the addition in RC-5.

#### Required changes

| # | Where | Change |
|---|---|---|
| RC-1 | §4 `page` | Refuse every control character in `page` (char code below 32, and 127), not only NUL. A real `location.pathname` never holds one (the browser percent-encodes), and the page goes into the 1.3 support email. Write it as a `charCodeAt` loop or `Array.from(v).some(...)`, never a regex with a backslash escape (Tailwind scans `lib/`). Add the cases to R-14 and U-13. The message keeps its line breaks and tabs: only NUL is refused there |
| RC-2 | §10, `lib/audit/types.ts` / `ownerVisibility.ts` comments | Owner visibility is decided per entity type, not per event. Classifying `'issue_report'` as `'owner'` is right for what the owner did (submitted) and what the owner is told (emailed, notified). The comment on the new type must say that M3 operator data (triage, the recommendation, reviewer decisions) must **not** be written against `'issue_report'`, and needs its own `'operator'` entity type and owner-policy migration |
| RC-3 | §8 | Delete "so it can say … 'tomorrow'". The day window is the UTC day, which is not the user's day (an Israeli user at 01:30 local is 30 minutes from the reset). The 1.5 form words the wait from `retryAfterSeconds` alone ("in about N minutes / hours"). Say in §7.3 that "per day" means the UTC calendar day |
| RC-4 | §13 file 24, requirement | The requirement Change History row for 1.2 records: (a) the requirement's `issue_report.*` names map to `BOS_ISSUE_REPORT_*` in the registry (Q1), so later slices use that form; (b) the pilot allow-list is owed before the flag is set on Production (Q8) |
| RC-5 | §12, task 1 | The read-only check also confirms `has_function_privilege('service_role', 'public.rate_limit_hit(text,integer,integer)', 'EXECUTE')`. The limiter fails open by design, so a missing function or grant would not show as an error: every call would be allowed. The live proof stays the M1 "sixth report within the hour is refused" check on Staging |
| RC-6 | §9 | State plainly that 1.2 makes **no environment change**: the flag is added to code, `.env.example` and the catalogue only, and is set on no Vercel environment. Setting it on Staging (1.5) is a DevOps change under `env-change-protocol` with a probe that can fail (for example the 404 turning into a 401 without a session). No `## Environment changes` section is needed in this workplan |

#### Rulings on the open questions

| Q | Ruling |
|---|---|
| Q1 | ✅ `BOS_ISSUE_REPORT_SUBMITTED`. The registry is SCREAMING_SNAKE throughout and `BOS_` files it under Business OS; `issue_report.submitted` in the requirement is the description. Record the mapping (RC-4) |
| Q2 | ✅ New `'issue_report'`, entity id = report id, `'owner'`. Every CR-8 event is about one report, and `'user'` would make "everything about R-XXXX" a `details` search. Constraint in RC-2 |
| Q3 key | ✅ `ok:{route}:{windowSeconds}:{first 32 hex of sha256(userId)}`. The window segment is a correction to the OQ-S6 key, not a deviation from its intent: without it the two windows share a row for one hour a day (verified above) |
| Q3 (a) | ✅ Fixed windows: the clock hour and the UTC day. The burst at a boundary (up to 5 + 5 within minutes) is accepted. It is the counter's design (20261047), the hourly cap bounds the daily boundary too, and the outbound caps from 1.3 are the backstop. This is a mechanism reading of CR-4, not a change to Barak's numbers |
| Q3 (b) | ✅ Hourly first, daily only if hourly allowed. Otherwise one bad hour spends the day |
| Q3 (c) | ✅ 32 hex, as the IP hash. The hash keeps the raw id out of keys and log lines; it is a pseudonym, not anonymity (anyone with the user list can recompute it), so no doc may call these rows anonymous |
| Q4 | ✅ Option A. SR-7 forbids made-up labels and §8.3 is the decided list. New labels are a lifecycle decision, taken when M3 or M4 needs them |
| Q5 | ✅ Not in 1.2. The browser does it in 1.5 and the server redactor arrives in M2; the page stays out of every log (§11), which is the part that matters now |
| Q6 | ✅ 404 before the session read, as both precedents |
| Q7 | ✅ 64 KiB, measured on the raw text before `JSON.parse`, answered 413. The platform's own request-body limit bounds what `request.text()` holds in memory. Optional fast path: refuse on a `Content-Length` above the cap before reading |
| Q8 | ✅ Not in 1.2. Owed before the Pilot rung (the flag on Production for named accounts); the 1.5 workplan or the release that first pilots M1 owns it. Recorded in the requirement (RC-4) |
| Q9 | ✅ Move both patterns into `issueReportModel.ts` and import them in the repository. One copy of each; the model module stays pure and client-safe; the migration test pins them |
| Q10 | ✅ No refusal for payment hold. OQ-B2 keeps the button off that screen, and the route treats the session account like `export-requests` does |
| Q11 | ✅ `logAndFlush`. It is the skill's awaited audit with its flush, bounded and never rejecting. An issue report is not a WC-7 write, so fire-and-forget would be permitted, but CR-8 wants every state change recorded and a 201 returns before a background flush could run |

#### Staging detection (`VERCEL_GIT_COMMIT_REF == main`)

✅ **Correct for how Staging is deployed, and reused rather than re-derived.** ENVIRONMENTS_AND_DEPLOYMENT_STRATEGY §3 and DEVELOPMENT_LIFECYCLE §3 decide one Vercel project: `main` auto-deploys to Dev/Staging, and Production builds only from the `production` branch. Today `main` is still Vercel's production branch, so a Staging build reads `VERCEL_ENV=production` with ref `main`. `deploymentRoleOf` returns `staging` for both that and the target `preview` + `main`, so the stored value does not change when `production` becomes the production branch. Feature, `release/*` and `hotfix/*` previews stay `preview`, which is right: they are ephemeral, even when built from the Staging commit. A forbidden "Promote to Production" of a `main` build would read `staging`; that is what the build is, and `/api/version` would say the same. A developer machine pointed at the Staging database writes `local`, which is also right. Reading the ref at runtime relies on the same system variables the live version stamp (R19) already reads, so no new environment variable or check is needed. R-25 pins the wiring.

#### Optional split (architectural opinion; Barak decides)

The cut is sound: the account-keyed limiter is the one new pattern, in a shared security module, and it reviews well on its own. The interim is safe as planned, because the route answers 404 to everyone before the session read while the flag is unset, and nothing in the app calls it. The one way to open it early is an environment change, and RC-6 already routes that through DevOps.

**If Barak splits, SA prefers the reverse order: limiter first, route second.** A 1.2b-first diff (`rateLimitAccount`, its interface and U-1 to U-10) is purely additive with no caller. The route diff then wires both windows from its first commit, so there is never a merged route without its limit, and the "1.2b must merge before the flag is set" rule is not needed. Either order, the requirement's 1.2 boxes are ticked only when both have merged.

#### Optimisation suggestions (non-blocking)

- `rateLimitAccount` and the route both plan a `warn` for a degraded verdict, and the repository already warns with the key. One route line is enough.
- A blank `userId` refused as `allowed: false` would surface as a 429 with the rate-limit code, which is the wrong message. It is unreachable behind `getUser()`, but returning a distinct reason (or throwing, so the route answers 500) keeps the outcome honest.
- A bucket prefix of its own (for example `acct:` instead of `ok:`) would make the account keys disjoint from the IP keys by construction rather than by segment count. Optional; `ok:` is within the OQ-S6 ruling.

### Approval

[x] Workplan approved with RC-1 to RC-6 — proceed to implementation once Barak has decided the scope

### SA Code Review (1.2a)

**Code Review by SA — 2026-11-29**, uncommitted diff on `feature/bos-issue-reporting-1-2a` against `origin/main` `26ba52f4`: `lib/security/rateLimit.ts` (+98), `lib/security/__tests__/rateLimit.test.ts` (+206), requirement (+3/-2), this workplan.
**Status:** ✅ **Code Approved with conditions.** C-1 and C-2 below are small and go in before QA. SA checks only that two-file delta; no second full review.

#### Rulings checked against the diff

| Ruling | Finding |
|---|---|
| Q3 key `ok:{route}:{windowSeconds}:{first 32 hex of sha256(userId)}` | ✅ Built exactly so; U-1 and U-4 pin it, hour and day keys differ at 00:00 UTC |
| Fixed windows | ✅ No window logic of its own; the count is `public.rate_limit_hit`'s fixed-window row |
| Fails open | ✅ The repository's `degraded` verdict passes through as `allowed: true, degraded: true` (U-7) |
| `retryAfterSeconds` between 1 and `windowSeconds`, never 0 | ✅ For a positive integer window. Not guaranteed for other values; see C-1 |
| Window arithmetic against 20261047 | ✅ The function floors `extract(epoch FROM now())` divided by the window, then multiplies back, so the window closes at `floor(t / w) * w + w`. For an integer `w`, `floor(t) mod w` equals `floor(t mod w)`, so the limiter's `w - (floor(t) mod w)` is the remaining time to that same boundary, rounded up to a whole second. It never points before the database's boundary, which is the safe direction for `Retry-After`. The only gap is clock skew between server and database, already stated |
| No IP or request use | ✅ Structural: the function has no request parameter (U-5) |
| Raw id and hash out of logs | ✅ In `rateLimitAccount`: its one warn carries route, window, hits and limit only (U-2, U-6). The repository's degraded warn logs the full key, so the pseudonym reaches that line; see comment 3 |
| "Pseudonym", never "anonymous" | ✅ The new comments say pseudonym and explain why. See C-2 for an older comment the new key contradicts |
| Existing functions unchanged | ✅ Purely additive: 0 lines changed or removed in `rateLimit.ts`; the 13 existing tests pass unchanged (U-10) |
| No backslash escapes (Tailwind scans `lib/`) | ✅ No backslash on any added line in either file |
| Pino, no `console.*` | ✅ Uses the file's existing `createLogger` |

#### Rulings on Dev's three departures

| # | Departure | Ruling |
|---|---|---|
| D-1 | A blank, whitespace-only or non-string `userId` throws; the repository is not called | ✅ **Accepted.** It is what the SA optimisation note asked for: unreachable behind `getUser()`, and a throw lets the route answer 500 instead of a misleading 429. U-9 pins all three cases and that nothing is counted. 1.2b must call it inside the route's try/catch, so the throw becomes the route's generic 500 with no detail outside development |
| D-2 | No degraded warn in the limiter; a test asserts there is no second warn | ✅ **Accepted,** with comment 3 on what the repository line holds. The route's one `rate_limit_degraded` line (R-26) is where route context is added in 1.2b |
| D-3 | `ISSUE_REPORT_RATE_LIMITS` left for 1.2b in `issueReportSubmit.ts` | ✅ **Accepted.** It matches §7.3 and keeps `issueReportModel.ts` import-free and client-safe. The constants land with their only caller |

#### Code Review Comments

1. **C-1** `lib/security/rateLimit.ts`, `rateLimitAccount` — the documented "at least 1 and at most `windowSeconds`" holds only for a positive integer window. A `0` gives `NaN`, a fraction gives a fractional `Retry-After`, and the database rejects a non-positive window (the repository then degrades, so the call is allowed). A window longer than one day also conflicts with the counter's prune, which drops windows older than one day and would reset a longer window's live row. **Fix:** throw, before the repository call, unless `rule.windowSeconds` is an integer from 1 to 86400 and `rule.limit` is a positive integer, the same way D-1 throws for a bad id. Add an `it.each` for 0, a fraction, 86401 and a limit of 0. — Priority: **Medium** (condition)
2. **C-2** `lib/repositories/RateLimitRepository.ts` header comment — it says a key is "a route name plus a hashed caller address" and that the table "holds nothing that identifies a person". With account keys that is no longer true: a key can be an account pseudonym, which anyone holding the account list can link back. **Fix:** a comment-only change saying keys are a route plus either a hashed address or a hashed account id (a pseudonym), and that the rows are still read by key only, never per tenant (so the rule-4 note stands). No function changes. The table's own `COMMENT ON TABLE` in 20261047 says the same and can be corrected only by a migration: not in 1.2a (RC-6). Record it as a 1.2b item, or a later migration slice. — Priority: **Medium** (condition, comment only)
3. **Comment 3** — the repository's degraded warn logs `key`, so on a degraded counter the account pseudonym appears in that log line. Accepted as is: the route's own log line for the same request carries the raw user id (§11), so the pseudonym adds nothing that is not already linkable there, and changing the shared repository's log shape is outside "nothing existing changes". State it in §7.2 ("Fails open" row) so nobody reads U-2 as covering that line: U-2 covers the limiter's own logger only. — Priority: **Low**
4. **Comment 4** `lib/security/__tests__/rateLimit.test.ts`, the U-8 millisecond case — its title says it "ignores the milliseconds, as the database floor does". The database floors fractional epoch seconds, so at 10:15:00.999 the true remaining time is 2699.001 s; the limiter answers 2700 because it rounds up. The assertion is right; reword the title to "rounds up to a whole second, so it never points before the database's boundary". — Priority: **Low**

#### Tests run by SA

| Command | Result |
|---|---|
| `npx jest lib/security/__tests__/rateLimit.test.ts` | ✅ 29 / 29 pass (13 existing, 16 new: U-1 to U-9 plus the within-limit case) |
| `npx tsc --noEmit -p .` (completed, no crash) | ✅ No errors in either touched file; the repo-wide count is pre-existing |
| `npx jest lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts` | 23 / 26. The 3 failures are pre-existing and unrelated, see below |

**The guard's three failures.** They are exactly the three `UNGATED` entries (`calendar`, `consent-copy`, `invoice/[id]/pay`). The guard builds its list with `path.relative`, which on Windows gives backslash paths, so the lookup in the forward-slash `UNGATED` map misses and the test falls through to the `rateLimit(request,` regex, which those three deliberately do not contain. The guard file and the three routes are byte-identical to `origin/main`, and the guard reads route and migration files as text; it imports nothing from `lib/security/rateLimit.ts`. On the Linux CI runner the paths are forward-slash and the entries match. Not caused by 1.2a, and not to be fixed in it.

#### Optimisation Suggestions

- None beyond the comments. The optional `acct:` prefix from the workplan review stays optional.

#### Code Approved for QA: Yes, once C-1 and C-2 are in

#### Dev resolution (2026-11-29)

| # | Resolved |
|---|---|
| C-1 | ✅ `rateLimitAccount` throws before the repository call unless `windowSeconds` is an integer from 1 to 86400 and `limit` a positive integer. `it.each` for 0, 1.5, 86401 and a limit of 0 (repository never called), plus a test that the 1 and 86400 edges are accepted. §7.2 row added |
| C-2 | ✅ `lib/repositories/RateLimitRepository.ts` header comment only: a key is a route plus a hashed address or a hashed account id (a pseudonym), and rows are read by key only, never per tenant. No function changed. The migration's `COMMENT ON TABLE` is left alone and listed as task 8a (1.2b or a later migration slice) |
| Comment 3 | ✅ §7.2 "Fails open" row says the repository's degraded warn logs the full key with the pseudonym, why that is accepted, and that U-2 covers the limiter's own logger only |
| Comment 4 | ✅ U-8 millisecond test retitled: "rounds up to a whole second, so it never points before the database's boundary" |
| D-1 reminder | ✅ §7.2 "Blank id" row and task 8: 1.2b calls the limiter inside the route's try/catch, so a throw becomes the generic 500 with no `details` outside development |

#### SA delta check (1.2a) — 2026-11-29

**Status:** ✅ **Code Approved for QA.** Only the delta was reviewed, as agreed.

| Item | Finding |
|---|---|
| C-1 | ✅ The guard runs after the id check and before `rateLimitRepository.hit`. It uses `Number.isInteger`, so `NaN`, fractions and non-numbers are refused. `MAX_ACCOUNT_WINDOW_SECONDS = 86400` is module-private. The five new tests pass, and each asserts the repository is never called |
| C-2 | ✅ Comment-only (+5/-2), no code line in the repository changed. It now says "pseudonym, not anonymous". Task 8a carries the table comment |
| Comment 3, comment 4, D-1 | ✅ §7.2 rows, the U-8 title and task 8 say what was asked |
| Scope | ✅ `rateLimit.ts` is still purely additive (0 lines removed). There are no backslashes on any added line in the code files |
| Tests | ✅ SA re-ran `lib/security/__tests__/rateLimit.test.ts`: 34 / 34 pass |

### SA Code Review (1.2b)

**Code Review by SA — 2026-11-29**, in the slice worktree on `feature/bos-issue-reporting-1-2b` from `8b75a802`, uncommitted. The code and the tests were read directly, not taken from the build notes.
**Status:** ✅ **Code Approved for QA.** One Low fix (comment 1, one word) goes in before RM commits. No second review is needed for it.

#### Verified in the code

| Check | Finding |
|---|---|
| Order of checks | ✅ `route.ts` POST: correlation id and child logger, then flag off → 404 (before `getUser()`), then `getUser()` → 401, then the raw body (declared `Content-Length`, then the UTF-8 bytes of the text) over 65,536 → 413 before `JSON.parse`, bad JSON → 400, then strict Zod → 400, then hourly then daily `rateLimitAccount`, then area and environment, then `issueReportRepository.create`, then `logAndFlush` (awaited), then 201 `{ success: true, data: { reference } }`. Everything after the correlation id sits in one try/catch |
| Over-limit not stored | ✅ A refused window returns before `create` and before the audit. R-18 asserts the daily window, the store and the audit never run after an hourly refusal; R-19 that nothing is stored after a daily refusal |
| Tenant isolation | ✅ `userId = user.id` from `getUser()`, passed unchanged to both limiter calls, `create` and the audit. `.strict()` refuses `userId`, `user_id`, `area`, `environment`, `email`, `to`, `recipient`, `reference` and `status` (R-5, R-6). The repository builds its insert field by field with `user_id: value.userId`. No caller-supplied id is acted on. Service-role write documented in the route header |
| Input rules | ✅ NUL refused in `message` (and in `page`, through `hasControlCharacter`); `page` refuses codes 0–31 and 127 through a `charCodeAt` loop (RC-1); `message` is trimmed, then counted in code points against 10 and 5,000. R-7 to R-15 cover each, and assert the limiter is never reached |
| Errors | ✅ `details` is set only when `NODE_ENV === 'development'` (400, the not-stored 500, the generic 500). A limiter throw lands in the catch and answers `{ success: false, code: 'internal_error', error: 'Internal server error' }` with nothing stored (D-1 test) |
| Logging | ✅ Pino through `createLogger`, every line on the `correlationId` child (R-22 asserts the root logger is never used). Lines carry `userId`, codes, window, hits, limit, area, environment, hint, ids, `errorCode`. No line carries the message, the page, the body or the email (R-22 sentinels). The store-failure line logs only the error's `code` |
| 429 body | ✅ `code: 'issue_report_rate_limited'`, a time-free sentence, `retryAfterSeconds`, `Retry-After` header and `no-store`. No "tomorrow" anywhere (RC-3) |
| Area | ✅ Option A exactly: `crm` → `crm`, `money` and `orders` → `payments`, `reports` → `insights`, anything else null. Exact, case-sensitive segment match with an own-property check, so a prototype key cannot match. Pure module, no imports |
| Environment | ✅ `issueReportEnvironment()` is `appVersionOf(currentAppVersionSource()).environment`, falling back to `unknown`. All six `DeploymentRole` values match the 20261137 environment CHECK; R-25 pins `staging` for `preview` + `main` and `preview` for another branch |
| Q9 patterns | ✅ One copy each in `issueReportModel.ts`; the repository imports them; the migration test now builds the expected CHECK text from `.source`, so a drift on either side fails it |
| RC-2 | ✅ Both `lib/audit/types.ts` and `ownerVisibility.ts` say M3 operator data is never written against `'issue_report'` and needs its own `'operator'` type and an owner-policy migration |
| Flag reader | ✅ `isIssueReportingEnabled()`, `parseBooleanFlag(..., false)`, no `NEXT_PUBLIC_` variant, documented in `featureFlags.ts`, the flag doc (env table, detail section, Change History), `.env.example` and the environment catalogue |
| Event | ✅ `BOS_ISSUE_REPORT_SUBMITTED`, audience `'bos'`, metadata `info`, group rule `BOS_ISSUE_REPORT_`. Details hold `reference`, `category_hint`, `area`, `environment` only (R-24 asserts the exact entry). Audience pins 240 / 74 / 82 / 84 |
| Hygiene | ✅ No `console.*` in any new or touched code file. No backslash on any added line under `app/` or `lib/` (fixed-string search). No import from the entitlements module, so that skill's checklist does not apply. `issueReportSubmit.ts` is `server-only`; the area module and the model stay client-safe |
| `new-api-route` checklist | ✅ Zod before business logic, repository-only DB access, `user.id` passed, audit awaited through the bounded flush that never rejects, development-only `details`, happy path + 401 + 400 + 413 + 429 + 500 tested. No new table or column, so no export classification is owed in this slice |

#### Code Review Comments

1. `.env.example` (the new block, last line) — it points to `docs/feature_flags.md`; the tracked file is `docs/FEATURE_FLAGS.md`, which is what the catalogue's `FLAGS_DOC` and line 5 of the same file use. On a case-sensitive checkout the lower-case path does not exist. Use `docs/FEATURE_FLAGS.md`. — Priority: Low (fix before commit)
2. `route.ts` step 5 — when the hourly window allows and the daily one refuses, that attempt has already spent one hourly hit. Accepted as is: the account is out for the day either way, and it is the Q3 (b) order. No change. — Priority: Low (note only)
3. `lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts` — this guard only walks the unauthenticated roots (`app/api/book/manage`, `app/api/public`, `app/api/proposal`, `app/api/contact`), so it does not scan this route at all; it is not a check on it. The route's limit is covered by R-18, R-19, R-23, R-26 and the D-1 test instead, which is sufficient for a signed-in route. No change. — Priority: Low (note only)
4. `docs/workplans/BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md` — the working copy is now LF where the checkout was CRLF. Harmless: the index is LF and `core.autocrlf` normalises on add, so the committed diff is the content change only. No change. — Priority: Low (note only)

#### CRLF edits (three files)

✅ **Local edits, no ending flip, no whole-file rewrite.** `git ls-files --eol` reports `w/crlf` (not `mixed`) for `docs/FEATURE_FLAGS.md`, the requirement and `issue-reports.migration.test.ts`, so the added lines match the file. `git diff --numstat` is +28/-2, +4/-1 and +5/-2, identical with `--ignore-cr-at-eol`, and every hunk is the intended change (version header, one Change History row, one env-table row, one detail section; Last Updated and three Change History rows; two imports and two `expect` lines).

#### Rulings on the departures

| # | Ruling |
|---|---|
| B-1 | ✅ Accepted. The K-5 coverage check needs a reader for every catalogued flag; one `READERS` line, the same shape as every other flag. It belongs in this diff |
| B-2 | ✅ Accepted. §8 lists `unauthorized` and `not_found`, and SR-8 wants the 1.5 form to translate every answer from a stable `code`. Adding a field to an error body breaks no caller (there is none yet). This route is the precedent for 1.5, not for other routes |
| B-3 | ✅ Accepted for 1.2b, with a follow-up owed in 1.5. Checked what an owner sees: `GET /api/audit/query` passes an unlabelled row through `presentOwnerAuditRow` unchanged, and the only owner screen reading it (`/monitoring`) falls back to `formatActionName(action)`, so the row reads "Bos Issue Report Submitted" with its details (reference, category hint, area, environment) on expand. It is neither raw nor blank, and nothing in the details is operator-only, so no neutralising is needed. The title is mechanical, as for every other unlabelled Business OS event today. **1.5 (when the owner first sees the feature) adds an `OWNER_EVENT_LABELS` entry in en / he / es** ("Problem report sent"), and the later owner-facing events (emailed, notified) get theirs in the slice that writes them |
| B-4 | ✅ Accepted. Task 8a is a migration-only comment; keeping 1.2b migration-free and free of environment change (RC-6) is right. 1.3 carries it |

#### Tests run by SA

- Targeted run: `app/api/business-os/issue-reports`, `lib/business-os/issue-reports`, `IssueReportRepository`, `issue-reports.migration.test.ts`, `featureFlags.test.ts`, `lib/audit`, `lib/admin/environment`, `lib/security`: **35 suites, 869 / 872 pass.** The 3 failures are all in `publicEndpointsAreThrottled.guard.test.ts`, the known Windows path-separator `UNGATED` lookups (`calendar`, `consent-copy`, `invoice/[id]/pay`); none involves this route (comment 3).
- Typecheck: `tsc --noEmit -p .` completed (no OOM, diagnostics printed): **0 errors in the touched files**; the remaining errors are pre-existing elsewhere.
- Coverage: happy path (R-3, R-4, R-9, R-13), 401 (R-2), 400 (R-5 to R-16), 413 (R-17), 429 hourly and daily (R-18, R-19), 500 store and generic (R-20, R-21, D-1), fail-open (R-26). Exceeds the minimum.

#### Optimisation Suggestions

- None blocking. The 1.5 label in B-3 is the only owed item.

#### Code Approved for QA: Yes (comment 1 applied before commit)

---

## QA Testing Report

### QA Report — 2026-11-29 (1.2a)

**Test mode:** full (the limiter only; the route is 1.2b)
**Strategy used:** A (Jest unit, with the repository mocked at its seam), plus a throwaway probe test and mutation probes. No DB writes; the counter function was checked by reading migration 20261047.
**Focus:** api, security
**Skipped:** B (integration) and D (browser), because 1.2a has no caller and no UI. The entitlements check does not apply (no import from that module).
**Input source:** TL prompt
**Tree:** the uncommitted diff on `feature/bos-issue-reporting-1-2a` against `origin/main` `26ba52f4`. The probe test was deleted afterwards, and every mutation was reverted from a byte copy. After that, `git diff --stat` and a hash of `git diff` matched the state QA found (4 tracked files, +358/-4).

#### Results

| Check | Result | Notes |
|---|---|---|
| `npx jest lib/security/__tests__/rateLimit.test.ts` | ✅ 34 / 34 | 13 existing (U-10) + 21 new |
| `npx jest lib/security/__tests__` | ✅ 247 / 250, 7 / 8 suites | The 3 failures are the known Windows-only ones in `publicEndpointsAreThrottled.guard.test.ts` (the three `UNGATED` entries, path separators). Nothing else failed |
| Existing users of the limiter and the repository: `admin/users/[id]/export-sends`, `business-os/account/*` (closure, delete x3, deletion-check x3, keep), `account-profile`, `export-requests` x2, `public/invites/*` x3, `mockedRepositoryMethods.guard`, `DeleteAccountDrawer.dl2a.qa.roundtrip` | ✅ 481 / 481, 17 / 17 suites | Nothing existing changed |
| Key `ok:{route}:{windowSeconds}:{32 hex}` | ✅ | U-1, U-4; probes P1, P3 |
| Fixed windows on the same boundary as `rate_limit_hit` | ✅ | Probe P2, below |
| Fails open | ✅ | U-7; probe P7 |
| Throws on a blank or non-string id and on an invalid rule, and never counts it | ✅ | U-9, C-1; probe P8 |
| No raw id or hash in the limiter's logs | ✅ | U-2, U-6. The repository's own degraded warn holds the key, as accepted in §7.2 |
| Hygiene: `console.*` | ✅ | 0 on added `lib/` lines |
| Hygiene: backslashes on added `lib/` lines | ✅ | 0 (fixed-string grep) |
| Hygiene: "pseudonym" wording | ✅ | Both new comments say "PSEUDONYM, not anonymous". The only stale wording is the migration's `COMMENT ON TABLE` ("Holds no personal data"), which is already task 8a |
| Hygiene: secrets | ✅ | None in the diff or the workplan |
| Hygiene: public-repo wording | ✅ | The diff describes design properties (fail-open, pseudonym), not an open weakness. The SA section names the three routes the throttle guard lists as deliberately open; that list is already public in the guard file |

#### Edge cases (probe test, deleted afterwards)

| # | Probe | Result |
|---|---|---|
| P1 | Hour and day keys at 00:00:00 and 23:59:59 UTC | ✅ The key does not depend on the clock. It is the same for each window at both instants, and the hour key differs from the day key. `retryAfterSeconds` is 3600 and 86400 at 00:00:00, and 1 and 1 at 23:59:59 |
| P2 | `retryAfterSeconds` against the database boundary `floor(t / w) * w + w`: 5,600 random instants (whole and fractional ms) over 14 windows (1, 2, 7, 59, 60, 61, 300, 900, 3599, 3600, 3601, 43200, 86399, 86400), plus each exact boundary and 1 ms before it | ✅ Always an integer from 1 to w, never before the boundary, and less than 1 s after it. Exactly w on a boundary, and 1 just before it. Epoch arithmetic has no leap seconds, the same as Postgres `extract(epoch ...)` |
| P3 | The same id on two routes; two ids on one route | ✅ Three different keys |
| P4 | Hebrew, emoji, colon and empty route strings | Accepted as given (see EC-1). The key stays parseable from the right, because the hash is 32 hex and the window is digits. So `x:60` with an hour window and `x` with a 60 s window do not collide. The NFC and NFD forms of one string give different keys. An empty route gives `ok::3600:...` |
| P5 | A 5,000,000-character id; a padded id; an upper-case UUID | ✅ For route `r` the key is always 42 characters, because the id is hashed (48 ms). A padded or upper-case id is a different bucket: there is no trim and no lower-casing (see EC-3) |
| P6 | `now()` fractional, negative, and `NaN` | ✅ A fractional clock gives an integer. A negative clock (before 1970, injected clock only) gives 3601, which is above w. `NaN` gives `NaN`. Neither can happen with `Date.now` (EC-2) |
| P7 | A degraded verdict | ✅ `allowed: true, degraded: true`. A degraded `allowed: false` passes through unchanged; the real repository never returns that |
| P7 | The repository rejects instead of degrading | The promise rejects, because `rateLimitAccount` does not catch it. This cannot happen today: `rateLimitRepository.hit` catches everything and degrades. In 1.2b the route's try/catch would turn it into a 500, which fails closed for that case only. The existing `rateLimit` behaves the same way. An `undefined` verdict also throws a TypeError |
| P8 | Rule oddities | `Infinity`, `NaN`, `'60'` (a string) and `-1` all throw. A `null` rule throws a TypeError, not the friendly message. A limit of 3,000,000,000 is accepted, but it overflows the database's `integer`, so the call degrades and is allowed (EC-4) |

#### Mutation probes

For each one, QA applied the mutation to `lib/security/rateLimit.ts`, ran the suite, and restored the file from a byte copy (sha256 checked).

| # | Mutation | Caught by |
|---|---|---|
| M1 | Drop the window segment from the key | ✅ U-1, U-4, U-5 |
| M2 | Put the raw userId in the key | ✅ U-1, U-2, U-4 |
| M3 | 64 hex instead of 32 (account key only) | ✅ U-1, U-4 |
| M4 | Fail closed on degraded (account function only) | ✅ U-7 |
| M5 | `retryAfterSeconds` of 0 on a boundary | ✅ U-8 boundary |
| M6 | Remove the rule validation | ✅ C-1 x4 |
| M7 | Remove the userId check | ✅ U-9 x3 |
| M8 | Allow a window of 86401 | ✅ C-1 (86401) |
| M9 | Log the account hash in the over-limit warn | ✅ U-2, U-6 |
| M10 | `Math.ceil` instead of `Math.floor` on the clock | ✅ U-8 rounds-up case |
| M11 | Drop `.trim()` from the blank check | ✅ U-9 whitespace |

11 / 11 killed.

#### Issues Found

**Bugs:** none.

**Performance:** none. One RPC per call and no extra work. Hashing a 5 MB id takes about 48 ms, and a real id is a UUID.

**Edge cases (Low, for 1.2b; none of them blocks 1.2a):**

1. **EC-1 The route string is unrestricted.** Hebrew, emoji, a colon or an empty string are all accepted. No collision is possible, because the key parses from the right, and today the only caller passes a code constant. Suggestion for 1.2b: keep the route a typed constant (`ISSUE_REPORT_RATE_LIMIT_ROUTE`). Optionally, add an assert (for example, lower-case slug only), which would also rule out Unicode-normalisation splits and the empty route. QA's view: restricting it is cheap and worth doing, but not required.
2. **EC-2 An injected clock before 1970 gives a `retryAfterSeconds` of w + 1, and `NaN` gives `NaN`.** This needs an injected clock; `Date.now` cannot produce it. No change needed. If it is ever wanted, `((x % w) + w) % w` makes it hold for any input.
3. **EC-3 The id is not normalised.** An upper-case UUID or a padded id is a separate bucket. 1.2b must pass `user.id` from the verified session only; GoTrue always returns it lower-case. R-tests should not build the id another way.
4. **EC-4 A limit above 2,147,483,647 is accepted.** It then degrades in the database, so every call is allowed. This cannot happen with the 5 and 20 constants. Optional: cap `limit` at the Postgres integer maximum in the C-1 guard.
5. **EC-5 A rejecting repository propagates.** This cannot happen today (see P7). The 1.2b R-test for a limiter throw (D-1) covers what the user sees.

#### Final Status

- [x] All 1.2a acceptance points pass: ready for commit once Barak has seen the diff
- [ ] Issues found: Dev must address before commit

**Verdict: Pass with notes.** No bugs. EC-1 to EC-5 and task 8a (the migration's table comment) go to 1.2b.

### QA Report — 2026-11-29 (1.2b)

**Test mode:** full
**Strategy used:** A and B. Jest route tests with the session, limiter, repository, bounded audit flush and logger mocked at their seams; the schema, area map, environment reader and (in the probes) the real flag reader. Two throwaway probe files and mutation probes were used. There were no DB writes and no network calls.
**Focus:** api, security, schema
**Skipped:** D (browser), because 1.2b has no UI (the form is 1.5). The entitlements check does not apply because nothing imports that module.
**Input source:** TL prompt
**Tree:** the uncommitted diff on `feature/bos-issue-reporting-1-2b` from `8b75a802`. Both probe files were deleted. Each mutation was applied from a byte copy and restored, and the sha256 was checked for `route.ts`, `issueReportSubmit.ts` and `issueReportArea.ts`. Afterwards `git status --porcelain` and `git diff` were byte-identical to what QA found (compared against saved copies).

#### Suites

| Run | Result | Notes |
|---|---|---|
| Route, `lib/business-os/issue-reports`, `IssueReportRepository`, `issue-reports.migration`, `featureFlags`, `lib/audit`, `lib/admin/environment`, `lib/security` | ✅ 35 suites, 869 / 872 | The only 3 failures are the known Windows-only `UNGATED` lookups in `publicEndpointsAreThrottled.guard` (calendar, consent-copy, invoice pay). Nothing else failed |
| `npm run lint:hooks` | ✅ Clean | |

#### Acceptance criteria (requirement 1.2 row)

| Criterion | Tested? | Result | Evidence |
|---|---|---|---|
| Route under `/api/business-os/`, not `app/api/contact` | ✅ | Pass | `app/api/business-os/issue-reports/route.ts` |
| Account from the session; body `userId` / `user_id` / `email` / recipient refused | ✅ | Pass | R-5, R-6; mutation M3b. `user.id` is passed unchanged to both limiter calls, `create` and the audit |
| Zod: 10 to 5,000 code points after trim, unknown fields refused, 413 above 64 KiB | ✅ | Pass | R-7 to R-17; probes below |
| Area from the fixed map; unmapped page → NULL | ✅ | Pass | U-11, R-25; probes below |
| 5 / hour and 20 / UTC day, counted after Zod and before the store; an over-limit attempt is not stored or audited | ✅ | Pass | R-18, R-19, R-23, R-24; mutations M1, M2 |
| 429 with `code: issue_report_rate_limited`, `retryAfterSeconds` and `Retry-After` | ✅ | Pass | R-18, R-19; probe: daily refusal gives the daily wait in both the body and the header |
| 201 with `{ reference }` | ✅ | Pass | R-3 |
| Audit `BOS_ISSUE_REPORT_SUBMITTED` with only reference, category hint, area and environment | ✅ | Pass | R-24; mutation M9 |
| Pino with a correlationId; no message, page or email in any log | ✅ | Pass | R-22, R-27; a probe sweep in production mode covered success, 429, 400, a store error and a store throw |
| Tests cover happy path, 401, 400 and 429 | ✅ | Pass | R-3, R-2, R-5 to R-16, R-18 / R-19 (also 413, 500 and fail-open) |

#### Edge probes (142 probe tests, all passed; files deleted)

| Area | Probe | Result |
|---|---|---|
| Message | Exactly 10 after trim; 9 after trim | ✅ 201 (stored trimmed) / 400 |
| Message | 5,000 and 5,001 emoji (astral); 5,000 emoji with padding | ✅ 201 / 400 / 201 |
| Message | Hebrew | ✅ 201, stored byte-identical |
| Message | CRLF | ✅ Inner CRLF kept, outer CRLF trimmed; an inner tab is kept |
| Message | NUL at the start, middle, end, and after trailing spaces | ✅ 400 each |
| Message | 20 spaces; Unicode whitespace only (NBSP, U+3000, U+2028, BOM) | ✅ 400 / 400 |
| Message | Number, `null`, missing | ✅ 400 |
| Page | Each code 0 to 31 and 127 | ✅ 400 each (33 cases), limiter never called |
| Page | `?`, `#`, no leading `/`, leading space, empty, absolute URL | ✅ 400 |
| Page | 512 / 513 code points (ASCII and astral) | ✅ 201 / 400 in both |
| Page → area | `/business-os/crm/contacts/123` and `/business-os/crm/` → `crm`; `money`, `orders` → `payments`; `reports` → `insights` | ✅ |
| Page → area | `/business-os`, `/business-os/`, `/Business-OS/CRM`, `/business-os/CRM`, `/BUSINESS-OS/crm`, `/business-os/crmx`, `/business-os-crm`, `//business-os/crm`, `/business-os//crm`, `__proto__`, `constructor`, `hasOwnProperty`, `settings`, `/crm`, percent-encoded `%63rm` | ✅ NULL each; the page is stored as sent |
| Page → area | `/business-os/crm/../settings` | `crm` (no path normalisation). Cosmetic, see EC-4 |
| Page | C1 controls (0x85, 0x9B), U+2028, U+202E | 201: accepted. See EC-1 |
| `categoryHint` | Invalid, `''`, `'BUG'`; `null`; absent | ✅ 400 / 201 → `null` / 201 → `null` |
| Body | Array, string, `null`, number, `true`, invalid JSON, BOM + `{}` | ✅ 400 each, limiter never called |
| Body | A `__proto__` key; a duplicate `message` key | ✅ 400 (strict); the last key wins (JSON.parse), then the valid value → 201 |
| Body | `text/plain`, form-urlencoded, multipart, no content-type | 201 for each: the content-type is not checked. See EC-2 |
| Body | Content-Length small with a big body; Content-Length big with a small body | ✅ 413 (byte count) / 413 (fast path) |
| Body | Content-Length `abc`, `-1` / `1e9`, `65537`, ` 70000 `, `0x20000` / `65536` | Read as usual / 413 / 201 at exactly the cap |
| Body | Exactly 65,536 bytes with a multibyte message / one byte more | ✅ 201 / 413 |
| Body | 65,536 UTF-16 units that are 65,537 UTF-8 bytes | ✅ 413 |
| Flag | Unset, `false`, `''`, `yes`, `on`, `0`, `true1` | ✅ Off → 404 |
| Flag | `TRUE `, ` 1 `, `true`, `1` | ✅ On. **`"1"` turns the route on** (lenient parse, as designed) |
| Flag | Off with no session | ✅ 404, `getUser` never called |
| Flag | On with no session | ✅ 401, body never read |
| Limiter | Hourly allowed, daily refused | ✅ 429; `Retry-After` and `retryAfterSeconds` are the daily value; nothing stored, no audit |
| Limiter | Both degraded | ✅ 201 with two `rate_limit_degraded` warns (fail-open) |
| Limiter | Hourly or daily call throws, `NODE_ENV=production` | ✅ 500 `{ success, code: internal_error, error }`, no `details`, sentinel absent, nothing stored, no audit |
| Store | Error result in production; `{ data: null, error: null }`; a throw in production | ✅ 500 `issue_report_not_stored` without `details` and without audit; 500; 500 `internal_error` without detail or audit |
| Audit | Real `logAndFlush`: `log` rejects, `log` throws synchronously, `flush` rejects, `flush` hangs (2 s bound with fake timers), a call after a failure | ✅ Resolves every time, never rejects; the chain is not poisoned |
| Audit | Route with a `logAndFlush` mock that **rejects** (a breach of its contract) | 500 after the row was stored. Unreachable with the real helper. See EC-3 |
| Environment | Every §6 row: production, staging (×2), preview, unknown (×4), development, local; also `PRODUCTION` and ` preview ` (normalised by the classifier); a throwing source | ✅ Every value matches `^[a-z][a-z-]{1,31}$`; a throwing source gives `unknown` |

#### Mutation probes (route, submit and area suites)

| # | Mutation | Caught by |
|---|---|---|
| M1 | Store moved before the limiter | ✅ 3 (R-18, R-19, D-1) |
| M2 | Only the hourly window checked | ✅ 5 (R-3 order, R-19 x2, R-26, ...) |
| M3a | `userId` taken from the body as a fallback, `.strict()` kept | Not caught. **Equivalent mutant:** `.strict()` refuses a body `userId` first, so the fallback can never be reached |
| M3b | `userId` from the body and `.strict()` removed | ✅ 20 |
| M4 | `details` leaked outside development (500s) | ✅ 3 (D-1, R-20, R-21) |
| M4b | `details` leaked outside development (400) | ✅ 3 |
| M5 / M5b | Message / page added to the stored log line | ✅ 2 each (R-22) |
| M6 | Flag check moved after `getUser` | ✅ 1 (R-1) |
| M7 | Trim removed | ✅ 9 |
| M8 | Area map gives a value for an unmapped page | ✅ 13 |
| M8b | Root segment compared case-insensitively | ✅ 1 |
| M9 | Audit details include the message | ✅ 1 (R-24) |
| M10 | 64 KiB check removed (both layers) | ✅ 3 (R-17) |
| M10b / M10c | Only the byte check removed / bytes counted as UTF-16 units | ✅ 2 / 1 |
| M11 | Page control-character rule reduced to NUL only | ✅ 4 |
| M12 | `categoryHint` no longer nullable | ✅ 1 |

All 10 requested mutations were killed (M3 in its reachable form, M3b). Overall, 17 of 18 were killed; the one survivor, M3a, is equivalent.

#### Hygiene

| Check | Result |
|---|---|
| `console.*` in new files or on added `app/` / `lib/` lines | ✅ 0 |
| Backslash on added `app/` / `lib/` lines and in the new files | ✅ 0 (fixed-string search) |
| Secrets | ✅ None |
| Entitlements import | ✅ None |
| Flag reader is `is…`, `lint:hooks` | ✅ `isIssueReportingEnabled`; clean |
| Public-repo wording | ✅ The added text describes design rules and accepted trade-offs, not an open weakness |

#### Issues Found

**Bugs:** none.

**Performance:** none. There is one auth read, at most two counter calls, one insert and one bounded flush. The Content-Length fast path avoids reading an oversize body.

**Edge cases (Low, none blocks 1.2b):**

1. **EC-1 for 1.3: `page` accepts C1 controls (0x80 to 0x9F), U+2028 / U+2029 and bidi controls (for example U+202E).** RC-1 covers 0 to 31 and 127, as ruled. A real `location.pathname` percent-encodes these, so only a hand-built request can send them. The page goes into the 1.3 support email, so 1.3 should escape or encode it there. Optionally, extend `hasControlCharacter` to those ranges.
2. **EC-2 for 1.5: the content-type is not checked.** Any type with a JSON body is accepted. Optionally, refuse anything other than `application/json` with 415, so the route accepts only what the form sends.
3. **EC-3: a rejecting `logAndFlush` would turn a stored report into a 500**, and the user would retry and store a duplicate. The real helper never rejects (probed five ways), so this is unreachable today. Optionally, add a defensive `.catch` at the call site.
4. **EC-4: no path normalisation in the area map.** `/business-os/crm/../settings` gives `crm`. Browsers normalise `pathname`, so this is cosmetic.
5. **EC-5: M3a is an equivalent mutant.** The only guard against a body-supplied id is `.strict()`, and R-5 / R-6 pin it. No change is needed. A future change that loosens the schema must keep R-5.

#### Carried forward

- **1.3:** EC-1 (escape `page` in the email); task 8a (the table comment migration); the store-first transaction replaces the plain `create`, so R-3 / R-24 must move with it.
- **1.5:** the `OWNER_EVENT_LABELS` entry (SA B-3); EC-2; the form words the wait from `retryAfterSeconds` only (no "tomorrow"); the pilot allow-list before the Pilot rung (RC-4 b); setting the flag on Staging is a DevOps change with a probe that can fail (404 → 401 without a session).

#### Final Status

- [x] All 1.2 acceptance criteria pass for the route: ready for commit once Barak has seen the diff
- [ ] Issues found: Dev must address before commit

**Verdict: Pass with notes.** No bugs. EC-1 to EC-5 are Low and are carried to 1.3 and 1.5.

---

## Commit Info

*(RM populates this section.)*

### 1.2a

| Item | Value |
|---|---|
| Branch | `feature/bos-issue-reporting-1-2a` |
| Commit | `3301b885` feat(security): add account-keyed rate limiter (issue reporting slice 1.2a) |
| PR | #713 |
| Merged to `main` as | `8b75a802` |

### 1.2b

*(Not committed yet: Barak reviews the diff first.)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-28 | Created | Dev workplan for slice 1.2 (submit route), from the requirement's 1.2 row, the items 1.1 deferred (flag, environment value set, area map, 10-character minimum) and the 1.1b carry-overs CO-1 to CO-4. No migration. Optional 1.2a / 1.2b split offered, not applied. Eleven questions for SA |
| 2026-11-28 | SA workplan review | Approved with changes against `origin/main` `26ba52f4`. Claims checked in code (limiter, counter function, classifier, repository, audit, flag precedents); live schema not checked (no database tool, task 1 stays). RC-1 to RC-6: control characters refused in `page`; M3 operator data kept off the `'issue_report'` entity type; 429 wording from `retryAfterSeconds`, UTC day; requirement records the event-name mapping and the owed pilot allow-list; task 1 also checks the service-role grant on `rate_limit_hit`; no environment change in 1.2. Q1 to Q11 ruled as Dev's defaults. Staging detection by `deploymentRoleOf` confirmed. Split sound; if taken, limiter first |
| 2026-11-28 | Split decided; 1.2a built | Barak: "Split, limiter first". 1.2a = `rateLimitAccount` and tests U-1 to U-10 (files 10, 11), 1.2b = the route and the rest. Branch renamed `feature/bos-issue-reporting-1-2a`. Task 1 / RC-5 recorded: live check by TL, all as expected. RC-6: 1.2a makes no environment change and no migration. Dev choices: rate constants left for 1.2b (model module stays import-free); no degraded warn in the limiter (the repository already logs it); a blank `userId` throws instead of a false refusal (U-9 adjusted). §7.3 says "per day" is the UTC day (RC-3) |
| 2026-11-29 | SA code review (1.2a) | Approved with conditions. Key, fixed windows, fail-open, no request use, pseudonym wording, additive-only and no backslash escapes all confirmed; `retryAfterSeconds` checked against the `rate_limit_hit` floor in 20261047 (same boundary, rounded up). D-1 to D-3 accepted. C-1: reject a window outside 1 to 86400 whole seconds or a non-positive limit. C-2: comment-only fix to the repository header for account keys; the table comment needs a later migration. Two Low wording items. SA ran 29/29 limiter tests and a clean typecheck for the touched files; the throttle guard's 3 failures are pre-existing Windows path separators, unrelated |
| 2026-11-29 | SA conditions applied (1.2a) | Dev: C-1 invalid-rule throw with tests (0, fraction, 86401, limit 0; edges 1 and 86400 accepted); C-2 repository header comment corrected for account pseudonyms (comment only), the migration's table comment listed as task 8a for 1.2b or a later migration; comment 3 recorded in §7.2; comment 4 U-8 title reworded; D-1 try/catch reminder added for 1.2b (§7.2, task 8). Limiter tests 34/34 |
| 2026-11-29 | SA delta check (1.2a) | Code Approved for QA. The C-1 guard, the C-2 comment-only change, comment 3, comment 4 and the D-1 reminder were each verified in the delta. `rateLimit.ts` is still purely additive. SA re-ran the limiter tests: 34/34 |
| 2026-11-29 | QA report (1.2a) | Pass with notes. Limiter 34/34; `lib/security/__tests__` 247/250 (only the 3 known Windows guard failures); 17 existing limiter and repository consumer suites 481/481. Probes: window keys and `retryAfterSeconds` at both UTC edges and against the `rate_limit_hit` boundary over 5,600 instants; Unicode, colon and empty routes; long, padded and upper-case ids; fractional, negative and `NaN` clocks; degraded and rejecting repository. 11/11 mutations killed. No bugs; EC-1 to EC-5 (Low) carried to 1.2b. Tree restored and verified |
| 2026-11-29 | 1.2a merged | RM: commit `3301b885`, PR #713, merged to `main` as `8b75a802`. Commit Info filled |
| 2026-11-29 | 1.2b built | Dev, on `feature/bos-issue-reporting-1-2b` from `8b75a802`, uncommitted. Files 1 to 9 and 12 to 23 per §13, plus one K-5 reader line in `catalogue.test.ts` (B-1). The route follows §3 with both windows from the first change; Q1 to Q11, RC-1 to RC-4 and RC-6, CO-1 to CO-4, D-1 and EC-1 / EC-3 applied (1.2b build notes). §8 "tomorrow" wording removed (RC-3). Task 8a moved to 1.3: 1.2b adds no migration and makes no environment change. Schema: relied on TL's 2026-11-28 check (no database tool). Tests: route 54/54, submit 56/56, area 31/31, model 24/24, repository 31/31, migration text 30/30, flags 81/81, `lib/audit` 16 suites 194/194, `lib/admin/environment` 138/138, `lib/security` 230/233 (the 3 known Windows-only `UNGATED` path failures). Typecheck completed with no OOM: 0 errors in the 20 touched TypeScript files. `lint:hooks` clean. Five mutation probes, all caught |
| 2026-11-29 | SA code review (1.2b) | Code Approved for QA. Order of checks, over-limit-not-stored, session-only `user.id`, RC-1 control characters, NUL, trim-then-minimum, development-only `details`, generic 500 on a limiter throw, CR-7 logging, the 429 body, option A area map, deployment-role environment, RC-2 comments, the flag reader and the event all verified in code. One Low fix before commit: `.env.example` flag-doc path casing (comment 1). B-1, B-2, B-4 accepted; B-3 accepted with an `OWNER_EVENT_LABELS` entry owed in 1.5. CRLF edits local, no ending flip. SA ran 35 suites, 869/872 (3 known Windows guard failures, not this route); 0 type errors in touched files |
| 2026-11-29 | QA report (1.2b) | Pass with notes. Touched suites: 35 suites, 869/872 (only the 3 known Windows `UNGATED` guard failures); `lint:hooks` clean. All 10 requirement 1.2 criteria pass. Ran 142 edge probes on message, page, area, hint, body shape, content-type, Content-Length, the 64 KiB byte boundary, the flag values (`"1"` is on), limiter refusal / degrade / throw in production, store failure, `logAndFlush` never rejecting, and the environment per deployment role. 17/18 mutations killed; the survivor is equivalent (`.strict()` guards it). No bugs. EC-1 to EC-5 (Low) carried to 1.3 and 1.5. Probes deleted; tree restored and verified byte-identical |
