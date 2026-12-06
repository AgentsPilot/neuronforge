# Business OS Test Page — Scope & Functionality

> **Last Updated**: 2026-12-06

**Location:** `app/test-business-os/page.tsx`
**Route:** `/test-business-os`
**Purpose:** Internal testing interface for the **Business OS** surface — mirrors the infrastructure of the [Test Plugins V2 page](/docs/V2_TEST_PAGE_SCOPE.md) (tab switcher + shared JSON response viewer + debug-log panel), adapted to how Business OS actually runs.

## Overview

The Business OS Test Page is a multi-tabbed harness for exercising Business OS APIs and flows in isolation, the way `/test-plugins-v2` does for the plugin/agent-creation surface. It shares the same look and shared chrome, but differs in **one fundamental way — its account model**:

| | `/test-plugins-v2` | `/test-business-os` |
|---|---|---|
| Target account | A **typed `userId`** (free-text box); routes accept `x-user-id` and can act on any user | The **logged-in session user** (`getUser()`); Business OS routes have **no `userId` override** |
| Identity control | User ID input + status summary | Read-only **Current User (session)** panel |
| Impersonation | Yes (type any userId) | No — to test a persona, log in as them |

Because every `/api/business-os/*` (and `/api/onboarding/*`) route authenticates via `getUser()`, this page acts as whoever you are currently authenticated as, and the current-user panel shows exactly which account that is. This removes the "typed userId vs. session user" mismatch that the Form Tester on `/test-plugins-v2` has to manage.

This document describes the page as it exists today: the shared chrome, the Account Setup helper, and seven tabs (**Overview**, **Modules**, **Danger Zone**, **LLM Usage**, **Billing**, **Test credits**, **Upgrade modal**). It grows **one section per feature tab** as tabs are added. The Danger Zone tab is not yet documented here (follow-up F-5).

## Table of Contents

- [Account Model](#account-model)
- [Shared Chrome](#shared-chrome)
  - [Current User (session) panel](#current-user-session-panel)
  - [Account Setup (seed profile)](#account-setup-seed-profile)
  - [Last API Response viewer](#last-api-response-viewer)
  - [Debug Logs panel](#debug-logs-panel)
- [Tabs](#tabs)
  - [Tab: Overview](#tab-overview)
  - [Tab: Modules](#tab-modules)
  - [Tab: LLM Usage](#tab-llm-usage)
  - [Tab: Billing](#tab-billing)
  - [Tab: Test credits](#tab-test-credits)
  - [Tab: Upgrade modal](#tab-upgrade-modal)
  - [Tab: Danger Zone, Remove a test account](#tab-danger-zone-remove-a-test-account)
- [Adding a New Tab](#adding-a-new-tab)
- [Technical Architecture](#technical-architecture)
- [Related Documentation](#related-documentation)
- [Change History](#change-history)

---

## Account Model

**Session-based, no impersonation, and rendered for admins only, on every deployment.**

> **Rendered for admins only, everywhere (PROD-1c A-1 and F-2).** The harness is rendered for admins only on production, Vercel previews, `next dev` and a local `next start` alike; the API routes are the boundary (`lib/security/testSurfaceGate.ts`, see [Admin Identification & Access](/docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md) § The test and debug surface). Anyone else, signed out included, gets the not-found screen. So:
> - **Sign in through the app first** (`/login`), as an admin, then open this page. The page's own sign-in panel is never reachable.
> - **You must be an admin in the database your deployment uses**: an active `admin_users` row there (no environment setting grants admin). That includes your own `next dev`.
> - **Every session-scoped tab acts on the signed-in admin's own account**: Account setup, Modules, Billing (which changes the account's plan), and the Danger Zone's reset and purge preview. Running them changes your own data.
> - **A flow that needs a separate test account** (a trial, a Founding Partner, a fresh account for a first grant or a first checkout) **runs through the product itself** while signed in as that account: Settings → Plan for plans and checkout, onboarding for a new account. It cannot run through this harness.
> - **A test account is never added to `admin_users`** to get past this. An admin can see across tenants, and a test account's password is shared.

- The page reads the current user from the `useAuth()` hook (`@/components/UserProvider`), which is mounted app-wide in the root layout.
- All requests are same-origin `fetch` calls; the Supabase auth cookie is sent automatically, so server-side `getUser()` resolves the logged-in user. **No `userId` is passed** by the client, and the Business OS routes do not accept one.
- There is no user-switching control on this page by design. Since F-2 the only account the session-scoped tabs can act on is the signed-in admin's own (see the note above).

> **Routing note:** `/test-business-os` is in the middleware `skipOnboardingCheck` allowlist (alongside `/test-plugins-v2`). Without it, the V2 UI-routing rule rewrites the path to `/v2/test-business-os` (404). See `middleware.ts`.

> **Payment hold (invite-only signup Slice 5b):** a server `app/test-business-os/layout.tsx` runs the payment-hold gate first, so an account created from a champion's friend invite that has not paid is sent to `/invite/awaiting-payment` instead of this page. Since PROD-1c the admin-only gate runs before it, so only an admin's account reaches the hold. See `lib/business-os/invites/paymentHoldGate.ts`.

---

## Shared Chrome

The **Last API Response viewer** and **Debug Logs** panel are always visible (on every tab). The **Current User** panel and **Account Setup** helper render on the **Overview tab only** — they are account-level setup you do once, not something repeated on each feature tab. Seed a profile from Overview, then switch to a feature tab (e.g. Modules) to use it.

### Current User (session) panel — *Overview tab*

Read-only display of the authenticated session user:
- **User ID** and **Email**, or a "Loading session…" state, or a "Not signed in" warning.
- Serves as the single source of truth for *which account* every request on the page runs as.

### Account Setup (seed profile) — *Overview tab*

A convenience helper to bootstrap the prerequisites most Business OS features need — a business profile and default CRM pipeline stages — in one call.

- **Endpoint:** `POST /api/onboarding/build`
- **Controls:**
  - **Vertical** selector — `coach` / `consultant` / `therapist` / `sales` / `generic`. The vertical decides which default CRM pipeline stages get seeded. `generic` omits the vertical and seeds the default stage set.
  - **Company name** (optional) text input.
  - **Seed Profile** button (disabled until signed in).
- **What it does server-side:** upserts `business_profiles` for the session user and seeds `crm_pipeline_stages` for the chosen vertical (used by CRM stage operations such as `move_stage` / `list_pipeline_stages`).
- **Request shape:**
  ```json
  { "profile": { "vertical": "consultant", "company_name": "Test Co" } }
  ```
  (`generic` sends `{ "profile": { "company_name": "..." } }` with no `vertical`.)

> **Why it lives on Overview:** a profile + seeded pipeline stages is a precondition for basically every Business OS capability (CRM, scheduling, insights, stats), so it is one-time account-level setup — done from Overview — rather than a control repeated on every feature tab.

### Last API Response viewer

- Shows the full JSON of the most recent API response (from any tab or the Account Setup helper), populated by the shared `callApi()` helper.
- **Copy to Clipboard** button; scrollable, height-capped container.

### Debug Logs panel

- Real-time, timestamped, color-coded log of every request the page makes: 🟢 success · 🔴 error · ⚪ info.
- Bounded to the most-recent **50** entries; **Clear Debug Logs** button.
- Client-side only — this panel is independent of the server's `dev.log` (which captures the API routes' Pino output when the dev server is run with a redirecting script such as `npm run dev:pretty`).

---

## Tabs

Feature tabs are added over time; each will be documented here as its own subsection following the same structure as the Test Plugins V2 doc (**Purpose / Features / API Endpoints Used / Use Cases**).

The tabs today are **Overview**, **Modules**, **Danger Zone**, **LLM Usage**, **Billing**, **Test credits** and **Upgrade modal**. Danger Zone (business data reset and purge preview) is not yet documented in this file (follow-up F-5).

### Tab: Overview

The default tab. It explains the shared shell and hosts the Current User panel and the Account Setup helper.

### Tab: Modules

**Purpose:** exercise the internal **Business OS modules** — the repository-backed plugins with `visibility: 'business_os'` — with a schema-driven form, running as the logged-in session user. The module list is **data-driven** (no hardcoded module names): every `business_os`-visibility plugin appears automatically. As of 2026-08-10 that is **CRM**, **Scheduling**, **Payments**, **Intake**, and **Website**; any future internal module surfaces here with no page changes.

> **Registry caching:** the plugin registry is loaded at server cold-start, so a newly added internal plugin appears in the module list only after a **dev-server restart**.

**Why it's a distinct surface from `/test-plugins-v2`'s Form Tester:** internal modules have **no OAuth/connection gate** (they use the `db_active` access strategy, enforced server-side), and this page is **session-based** — so operations run as *you*, not a typed userId. That pairs with **Account Setup** above: seed a profile, then run modules as the same account.

**Features:**
- **Module selector** — lists only `business_os`-visibility plugins (so the general plugin catalog is not shown here).
- **Operation selector** — the selected module's operations, from its schema.
- **Schema-driven form** — auto-generated from the operation's parameters (reuses the same generic form builders as the Form Tester: `buildFormFields` / `SchemaForm` / `assembleParameters`), with required-field validation, a destructive-action confirm gate, and an **Advanced (raw JSON)** toggle.
- **Run** — executes as the session user; the result flows into the shared **Last API Response** viewer + **Debug Logs**.

**Reuses existing endpoints (no new APIs):**
- `GET /api/plugins/available?includeBusinessOs=true` — the module list, filtered client-side to `visibility === 'business_os'` (the route now returns `visibility` on each plugin).
- `GET /api/plugins/action-schema?plugin=<key>` — the operation schema (read-only, metadata-only).
- `POST /api/plugins/execute` — runs the operation; the page passes the **session user's id** in the body.

> **Security note (by design, tracked):** `/api/plugins/execute` reads `userId` from the request **body** with no server-side `getUser()` — it is an impersonation-style endpoint (the same one `/test-plugins-v2` uses). This tab upholds the page's "session user, no impersonation" model *by convention* (it sends `user.id`), not because the endpoint enforces it. Internal modules gate on `db_active`, so a non-tenant id returns `access_denied`, but a different **active-tenant** id would execute as them. Hardening `execute` to derive identity from `getUser()` is a tracked follow-up (execute-route hardening).

**Component:** `components/test-business-os/BosModuleTester.tsx` (session-model sibling of the Form Tester — no connection gate).

**Use cases:**
- Seed a profile via Account Setup, then in Modules → **CRM** → `create_contact` / `list_contacts` / `add_task` / `move_stage` / `log_activity`.
- **Scheduling** → `create_service` → `create_booking` → `reschedule_booking` / `cancel_booking`; `check_availability`.
- **Payments** → `create_invoice` → `record_manual_payment` (referencing that invoice) → confirm it flips to `paid`; `get_revenue`.
- Confirm the guard: run any module op as an account with **no** profile → `access_denied`.
- Confirm no double-logging: after `create_contact`, inspect the contact's `crm_activities` — exactly one `contact_created` (the trigger's), none added by the executor. The same delegate-only rule holds for Scheduling (booking → CRM activity via T1/T2) and Payments (succeeded payment → CRM activity via T3, invoice paid via T4).

**Per-module user docs:** [crm-plugin.md](/docs/plugins/crm-plugin.md) · [scheduling-plugin.md](/docs/plugins/scheduling-plugin.md) · [payments-plugin.md](/docs/plugins/payments-plugin.md) · [intake-plugin.md](/docs/plugins/intake-plugin.md) · [website-plugin.md](/docs/plugins/website-plugin.md).

### Tab: LLM Usage

**Purpose:** lets a **platform admin** confirm, without SQL, that Business OS AI calls are recorded against the right business with the right area (`feature`), call name (`component`) and grouping id (`session_id`). It is the first UI of the admin LLM usage report (Layer 1.1, [requirement](/docs/requirements/BUSINESS_OS_LLM_USAGE_VERIFICATION_LAYER1_1_REQUIREMENT.md)).

The tab is read-only:
- it writes nothing, other than `AdminAccessService`'s own admin binding;
- it makes no LLM call;
- it emits no audit event.

> **Admins only.** Both APIs check admin rights on the server through `AdminAccessService` (the `admin_users` table), never the user-writable profile role. The page being internal is not the protection. A non-admin sees "Admins only" and no data.

> **Exception to the session model.** Every other tab acts as the logged-in session user. This tab **reads another business's** usage-ledger metadata. That's allowed for three reasons:
> - it is read-only;
> - it returns no prompts, payloads, error messages or emails;
> - the server checks admin rights on every request.

**Features:**
- **Business selector:**
  - Search business profiles by company name. At most 50 results are shown. `%`, `_` and `\` in the search match literally; a `*` acts as a wildcard.
  - **My account** selects your own account.
  - **Paste an account id** for an account with no business profile.
  - A platform account (the all-zero id, or `SYSTEM_ADMIN_USER_ID`) can't be the selected business: the tab warns, and the API answers 400.
- **Start time:**
  - A date-time in your local zone; the default is 1 hour ago.
  - **Start now** sets it to the current moment.
  - At most 7 days back, with 60 s of clock skew allowed.
  - The server fixes the window end at the moment it receives the request, and shows it.
- **Refresh** and **auto-refresh** (off by default; every 10, 30 or 60 s):
  - Requests never overlap.
  - Auto-refresh pauses while the browser tab is hidden.
  - It stops when you change the business or start time; the next manual Refresh resumes it.
  - It turns off on any failed request, and stops when you leave the tab.
- **Status summary:**
  - Shows the business, the window, and the **platform account ids checked**, so an environment mismatch is visible.
  - Shows a status per check, always with a text label:
    - **Pass**;
    - **Fail**;
    - **Incomplete**: the check couldn't read all rows; never shown as Pass;
    - **Info**: informational, or no data;
    - **Not checked**: no refresh yet.
  - A warning appears if `SYSTEM_ADMIN_USER_ID` is set but isn't a UUID; only the all-zero id is then checked.
- **Debug Logs:** manual refreshes and every error are logged. Successful automatic refreshes are not.

**The checks:**

| Check | What it shows | Pass rule |
|---|---|---|
| 1. Calls | The business's Business OS calls in the window (`feature` starting `business-os`, or a legacy value): time, area, call name, grouping id, tokens, estimated cost, success | Fail if any row has a legacy label, an unknown area (e.g. `business-os-webiste`), a call name not in the catalog for its area, or no grouping id. Two exemptions: the chat cache-hit row (`BizQLPlanCache`) is exempt from the call-name flag only; the excluded chat v1 intent parser is exempt from both. Info when there are no calls |
| 2. Nothing on the platform account | Business OS rows on the platform account ids, **platform-wide** (a mis-attributed call has lost its account), with a feature × call-name breakdown | Pass only when the exact count is 0 |
| 3. No legacy labels | (a) legacy feature values on the business and on the platform account; (b) the shared helper's default label `onboarding` / `simple-complete` on the business (a mislabelled call); (c) that label on the platform account, with up to 50 timestamps | Fail for (a) or (b). (c) is **Info only**. Since Layer 1.5 the onboarding conversation records against the owner, so **no live caller should write this label**: any row is worth investigating (a website, intake or onboarding call that lost its context). It stays Info until an observation period has passed (follow-up F-7). A `generate-prompt-ideas` row (feature `onboarding`, a different call name, a real user) never matches: the check looks for the label pair |
| 4. Grouped by action | One row per grouping id: area (or "mixed"), call names in order with repeat counts, tokens, cost, first and last time. Ungrouped calls are listed separately | Fail if an ungrouped call isn't exempt. Insight runs share one grouping id across businesses, and only this business's calls are counted. A missing plan-cache store embedding (Layer 1 KI-2) is not a failure |
| 5. Usage card view | The owner usage card's own computation (the `business_os_usage_summary` function, falling back to rows): categories, calls, tokens, credits, and the feature values that fall into `other` | Fail if an observed Business OS value maps to `other`. Info with no usage |
| Area totals | Calls, tokens and estimated cost per area — including separate **`onboarding`** and **`images`** lines (Layer 1.5) — plus a "legacy" line and, when present, an "unknown area" line. A note under the table explains image rows | Informational |

**Caps and completeness:**
- **Pass/Fail comes from all rows read:** one paged read of up to **5,000** Business OS calls, plus exact counts.
- **Only the display is capped:** 500 calls, 500 groups, 500 platform breakdown rows and 50 timestamps. Each capped list shows a warning.
- **Over 5,000 calls:** if the business has more than 5,000 Business OS calls in the window, Checks 1, 3 and 4 and the area totals show **Incomplete**, with "more than 5,000 Business OS calls in this window; narrow the start time".
- **Read failures:** a read that fails shows its check as **Fail** with a safe message. The other checks still show.

**Onboarding and AI image rows (Layer 1.5):**

Layer 1.5 ([requirement](/docs/requirements/BUSINESS_OS_LLM_LAYER1_5_REQUIREMENT.md)) adds two areas. Both appear in every check and in the area totals with no change to any check's rules.

| Area (`feature`) | Call names (`component`) | Grouping id | Notes |
|---|---|---|---|
| `onboarding` (`business-os-onboarding`) | `business_story_extraction`, `client_workflow_extraction`, `adjustment_intent_extraction`; `client_tracking_extraction` exists in the catalog but **can't fire** (KI-D) | One per onboarding conversation; a restart starts a new one | Recorded on the **new owner's** account. At most three call types appear in a session; `client_workflow_extraction` can appear **twice** in one group (Check 4 shows `×2`), which is expected, not a duplicate |
| `images` (`business-os-images`) | `image_generation` | The website editor request that asked for the image | One row per image **generated**. **0 tokens is expected**: an image is priced per image, not per token, so its dollar cost shows on the `images` line and it adds **no credits** anywhere. A repeated identical request is served from the image library and writes **no** row (KI-B): the ledger counts generations, not requests. A failed generation writes a row with 0 tokens, `$0.0000` and `Success: no` |

How a zero-token image row reads:
- **Check 1:** `0` tokens and its cost, e.g. `$0.2500 (estimated)`; no flags.
- **Check 5:** the `images` category shows `no (no tokens)` for "shown on card": the owner's card hides a category with no tokens. Its calls are still counted.
- **Area totals:** `images · N calls · 0 tokens · $X`.
- The owner's usage card: no credit, allowance, ring or `remaining` figure moves because of an image. Only the call count rises, and the card doesn't show it.

> **Mid-rollout:** because the area totals list every catalog area, the `onboarding` and `images` lines appear (with zeros) as soon as the catalog ships, before any row is written. That is expected.

**Check 5 window caveat:**
- Check 5 uses the start time you chose but has an **open end**, because the card's database function has no end bound.
- The owner's card itself uses fixed ranges (24 hours to 90 days), so its figures match Check 5 only when the windows match.
- Estimated costs inherit Layer 1's known pricing gaps.

**API endpoints used (new, admin-only):**
- `GET /api/admin/business-os/llm-usage/businesses?search=<text>`: business ids and company names (no emails), plus the platform account ids.
- `GET /api/admin/business-os/llm-usage?accountId=<uuid>&since=<ISO 8601>&trigger=manual|auto`: the report.
- **Both routes:**
  - Order of checks: 401 signed out → 403 not an admin → 400 invalid input.
  - Server logs are `info` for manual requests and `debug` for automatic ones, and never contain business names.

**Components:**
- `components/test-business-os/llm-usage/LlmUsageVerification.tsx`, with `BusinessPicker`, `WindowControls`, `StatusSummary` and `CheckPanels`;
- `hooks/useLlmUsageAutoRefresh.ts` and `hooks/llmUsageRefreshMachine.ts`.

The tab imports only types from server modules. All labels and statuses are computed on the server.

**Use case: verify a test session (NON-PRODUCTION ENVIRONMENT ONLY)**

> **Before you start:**
> - The insight run step spends LLM tokens for **every active business** in the environment and permanently adds usage rows.
> - Check 2 is platform-wide, so other activity in the same project during the window can show up there.
> - The dev server's `SYSTEM_ADMIN_USER_ID` and `CRON_SECRET` must match the project being tested.

1. As an admin, open **LLM Usage**, select the test business and click **Start now**. Optionally turn on auto-refresh.
2. As the test business, in another browser, run these flows:
   - a chat question twice (a cache miss, then a hit);
   - the daily briefing;
   - a full website generation;
   - a landing page;
   - a testimonial enhance;
   - an intake form generation and a question inference;
   - a public enquiry (lead);
   - an insight run;
   - *(Layer 1.5)* an onboarding conversation as a **new** owner, and an AI image generated from the website editor, then the same image request again.
3. Click **Refresh**. Expect:
   - Check 1 lists the calls with correct areas and call names, and no flags.
   - Check 2 is Pass.
   - Check 3 is Pass, and (c) shows zero helper-label rows for the window.
   - Check 4 shows one group per action.
   - Check 5 is Pass.
   - The area totals match Check 1, with the onboarding calls on the `onboarding` line and the image cost on the `images` line (the repeated image adds no row).
4. Optionally compare with the Layer 1 ledger queries ([workplan §6.4](/docs/workplans/BUSINESS_OS_LLM_CALL_ATTRIBUTION_LAYER1_WORKPLAN.md)), using the **same start and end** shown in the status summary.

**Other use cases:**
- Confirm a non-admin gets "Admins only".
- Paste the all-zero id and confirm the platform-account message.
- Hide the browser tab and confirm auto-refresh pauses.

### Tab: Billing

**Purpose:** the trigger for the Business OS plan checkout demo (plan payments P-3a, P-3b). It opens a real Stripe **test-mode** checkout for the signed-in account and mounts Stripe's embedded checkout. From P-3b.2, paying **changes the plan**: the webhook's plan handler links the subscription, clears the checkout lock, applies the paid invoice (tier, paid-through date, credit-period anchor) and records the money history and an audit entry. The tab's description says so: paying switches the account's plan, test mode only, the database is shared so use test accounts only, and cancel the sandbox subscription afterwards (copy corrected 2026-10-11). What P-3b adds is visible on the admin Tiers page and in the data.

**Features:**
- A tier select built from `TIER_ORDER` (the component holds no tier name) and a **Start checkout** button.
- Calls `POST /api/business-os/billing/plan/checkout` with `returnTo: 'test_harness'`. The response goes to the shared **Last API Response** viewer with the client secret **redacted**; the secret is used only to mount the checkout.
- Completion arrives through `onComplete` (card only, so Stripe does not redirect). A refusal shows its HTTP status, code and, for `checkout_open`, the open lock's expiry.

**Prerequisites (developer's `.env.local` only, never Vercel):** `BUSINESS_OS_PLAN_CHECKOUT_ENABLED=true`, `BUSINESS_OS_PLAN_PRICES_ENABLED=true`, the sandbox `STRIPE_SECRET_KEY` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. With the checkout switch off the route answers 404.

**API Endpoints Used:** `POST /api/business-os/billing/plan/checkout`.

**Use cases:**
- Pay with `4242 4242 4242 4242` with the Stripe CLI forwarding to the local webhook (`stripe listen --events invoice.paid,invoice.payment_failed,invoice.finalized,invoice.marked_uncollectible,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,checkout.session.completed,checkout.session.expired,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,payment_intent.succeeded,charge.refunded,charge.dispute.created,charge.dispute.closed,charge.dispute.funds_reinstated --forward-to localhost:3000/api/stripe/webhook`): `checkout.session.completed` links the subscription and clears the lock (log `bos_billing_checkout_linked`), `invoice.paid` applies the plan (log `bos_billing_invoice_applied`). The admin Tiers page then shows the bought tier, paid-through = Stripe's period end, and the credit period starting on the billing date. Full runbook: the P-3b workplan §9.
- Press Start again after paying: `409 subscription_live` (the billing record now holds the subscription). Before paying, with a session still open: `409 checkout_open`.
- Cancel the test subscription in the Stripe sandbox dashboard the same day: `customer.subscription.deleted` mirrors `canceled` and `ended_at` (log `bos_billing_subscription_mirrored`); the plan keeps its tier until the paid-through date.
- Writes go to the shared database (PF-15); every row is `livemode = false`. **Since PROD-1c F-2 this tab runs only as the signed-in admin, so paying changes the admin's own plan.** The tab's own description still says "use test accounts only": a checkout for a separate test account now runs through the product (Settings → Plan) while signed in as that account, not through this tab. Never add a test account to `admin_users` to use the tab (see § Account Model).
- A held friend cannot open this page (the payment-hold gate redirects them); their path is tested from `/invite/awaiting-payment`.

### Tab: Test credits

**Purpose (TEST ONLY):** take **plan** credits from any Business OS account, so a tester can put it into low, zero or over-plan credits and see how the product behaves (slice TC-1, [requirement](/docs/requirements/BUSINESS_OS_TEST_TAKE_CREDITS_REQUIREMENT.md)). Admins only, enforced by the server (`requireAdmin`); like LLM Usage it targets the account you pick, not the session user. **There is no undo.** Remove the tab and its route together.

**Features:**
- The LLM Usage `BusinessPicker`, reused: search by company name, or paste an account id. The business list doubles as the admin probe (403: "Admins only").
- An empty `POST` doubles as the switch probe: with `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED` off the tab shows only "Not enabled on this deployment".
- The account's position before and after (allowance, used, plan left, over plan, extra credits) from the existing read-only credit view.
- Amount (a whole number up to the grant ceiling) and reason (the lot reason bounds), both sent by the server. **Take credits** opens a confirm step naming the company and the full account id ("This cannot be undone"). A request id is minted per opening, so a double click records once; a replay says "Already recorded".
- Refusals as one sentence: platform account (409), your own account (403), not a Business OS account (404 `not_a_tenant`), invalid input (400).

**What a take really does:** one test charge on the **live** credit ledger (`service: 'test_harness'`, `action_type: 'test_take_credits'`, trigger `external`, $0). So it:
- shows in the admin **credit report** under its own service line, `test_harness`;
- adds to **Finance health** credits and charged actions (the external bucket), **not** to USD;
- shows in the **owner's credit history** as "Other activity" (automatic), never as `test_take_credits` (that action type is visible in admin views only);
- shows in the admin **AI Activity** list as "Not an AI action", never as a lost audit entry;
- lowers the owner card's plan credits left by N and leaves extra credits alone (use Take back on `/admin/users` for those). The low-line event does not fire.

One `BOS_TEST_CREDITS_TAKEN` audit entry (warning, entity `business_os_credit_period`) per recorded take: visible in the admin audit trail, hidden from the owner.

**Prerequisite (developer's `.env.local` only, never Vercel):** `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED=true`.

**API Endpoints Used:** `GET /api/admin/business-os/llm-usage/businesses`, `GET /api/admin/business-os/credits/accounts/[accountId]`, `POST /api/admin/business-os/test/take-credits`.

**Use cases:**
- Take 50 credits from a test account: plan left falls by exactly 50, extra credits unchanged.
- Take more than is left: the account shows over plan.
- Pick your own account: refused; test from a separate test account.

### Tab: Upgrade modal

**Purpose (TEST ONLY):** open the real plan comparison window from a Business OS page other than Settings, as a future locked action would (upgrade modal UM-2, [workplan](/docs/workplans/BUSINESS_OS_UPGRADE_MODAL_UM2_WORKPLAN.md)). This harness sits **outside** the Business OS layout (it has no language, theme or capabilities provider), so the tab is only instructions and a plain link to the demo page **inside** the layout, `/business-os/upgrade-modal-demo`. That page uses the real `UpgradeModalProvider`, the real lazy loader, the real stacking and the real payment hold: the evidence go-live row 20 (c) needs. Remove the page, its switch and this tab at the latest when UM-F2 wires a real caller.

**Features (on the demo page):**
- One line of what the server offers the signed-in account (choose, upgrade, ends free access), from one `my-plan` read on mount.
- **Open: settings**, **Open: founding_partner**, and **Open: locked_feature** with a plan picked from a list filled from this account's own `plans` (no plan id is typed anywhere).
- Every button calls `useUpgradeModal().openUpgradeModal(...)`; the window reads the plan itself.

**Not admin-gated, deliberately:** the trial and Founding Partner test accounts the run needs are not admins, and the page can do nothing Settings → Plan cannot already do for the same signed-in account. Sign-in and the payment hold apply as on every Business OS page.

**Prerequisite (developer's `.env.local` only, never Vercel):** `BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED=true`. Off (the default), the page answers **404**.

**API Endpoints Used:** `GET /api/business-os/entitlements/my-plan` (the page's read, and the window's one read per open); inside the window, the existing plan checkout and upgrade routes, unchanged.

**Use cases:**
- Each context on a trial account: `settings` and `founding_partner` read "Choose the plan that fits your business"; `locked_feature` reads "This needs {plan}" with a lock and that column marked "Needed for this".
- A Founding Partner **without** an end date: `founding_partner` reads "Compare our plans" with no button anywhere; `locked_feature` on the top plan adds "{plan} can't be bought from your account right now."
- A Founding Partner **with** an end date: `founding_partner` reads "Keep everything you have" with Choose buttons.
- An Essentials owner: upgrade from the window; it stays open and says "Upgrading…", then "You're on {plan}" (row 20 (c)).
- A checkout from the window closes it and returns to Settings → Your plan on "Payment processing".

### Tab: Danger Zone, Remove a test account

**Purpose:** removes one **test** account completely, login included, so the email can sign up again, without pasting SQL (test-account cleanup slice 2, [requirement](/docs/requirements/TEST_ACCOUNT_CLEANUP_DANGER_ZONE_REQUIREMENT.md)). Platform admins only: the section renders inside the Danger Zone only after the `admin_users` access check, and renders nothing if its own probe answers 401 / 403. Unlike the rest of the page it targets the account named by the email, not the session user. **There is no undo.**

**Features:**
- On mount, `GET /api/admin/test-account-cleanup/check` says whether the deployment is configured. Not configured: a "Not set up on this deployment" note pointing at [runbook §6](/docs/runbooks/TEST_ACCOUNT_CLEANUP_RUNBOOK.md), and the inputs and buttons are disabled.
- Email and tag (free text, default `+test`, only empty is refused). **Check** shows OK or BLOCKED, every blocker with its guard id and how to clear it, the rows per table (`unknown`, never 0, when a count could not be read), the storage files that will be removed, the triggers on the login and what is kept. Editing the email or the tag discards the check.
- After an OK check, or a BLOCKED one whose only blocker is G-12 (files, which the delete removes first): type the email again; **Delete** is enabled only on an exact match (trimmed, case-insensitive). One request per click, with a "Deleting…" state. No delete is offered when the database function is out of date.
- Result: one row per table, then TOTAL with the result (CLEAN), rows, tables, files removed and the removed login id. A refusal or error is one plain sentence chosen from the error code (including "Files removed, account kept"); the server's message and details are never shown, and nothing goes to the shared Last API Response viewer.

**API Endpoints Used:** `GET` and `POST /api/admin/test-account-cleanup/check`, `POST /api/admin/test-account-cleanup/delete`.

**Use cases:**
- Check a `+test` account: OK, with its rows; run the delete and read the report.
- Check a non-test or admin email: BLOCKED with the guard and how to clear it; no delete offered.
- On a deployment without `TEST_CLEANUP_SECRET`: the "not set up" note, actions disabled.

---

## Adding a New Tab

Tabs are intentionally cheap to add (see the `HOW TO ADD A TAB` comment at the top of `app/test-business-os/page.tsx`):

1. Add an entry to the `TABS` array: `{ id: 'my-tab', label: 'My Tab' }`. The `TabId` union widens automatically from `typeof TABS`.
2. Add a `{activeTab === 'my-tab' && ( ...content... )}` block in the tab content region.
3. Use the shared **`callApi(path, { method, body, label })`** helper for requests — it logs to the Debug Logs panel and populates the Last API Response viewer for you, and attaches an `x-correlation-id` that the Business OS routes thread into their structured logs.

After building a tab, add a matching subsection under [Tabs](#tabs) describing its Purpose, Features, API endpoints, and Use Cases.

---

## Technical Architecture

**Component:** single client component (`'use client'`), self-contained (no shared test-framework module), mirroring `/test-plugins-v2`'s inline styling.

**Shared state:**
```typescript
activeTab: TabId            // which tab is active
isLoading: boolean          // request in flight (disables actions)
lastResponse: unknown       // most recent API response (Last API Response viewer)
debugLogs: DebugLog[]       // capped at 50 entries
copySuccess: boolean        // clipboard feedback
// Account Setup
seedVertical: string        // coach | consultant | therapist | sales | generic
seedCompanyName: string
```

**Key helpers:**
- `callApi(path, { method?, body?, label? })` — shared request helper. Sends cookies (session), attaches `x-correlation-id`, parses JSON (falls back to text), logs the outcome, sets `lastResponse`, and returns the parsed body. All tabs should route requests through this.
- `seedProfile()` — Account Setup handler; calls `POST /api/onboarding/build` via `callApi`.
- `addDebugLog(type, message)` / `clearLogs()` — debug panel.
- `copyToClipboard()` — copy `lastResponse`.

**Auth source:** `useAuth()` from `@/components/UserProvider` (root-layout provider) supplies `user` and `loading`.

**Logging:** the client emits no `console.*`; everything is surfaced through the in-page Debug Logs panel. Server-side, the API routes it calls use the standard `createLogger` (Pino → stdout) path.

---

## Related Documentation

- [Test Plugins V2 Page — Scope](/docs/V2_TEST_PAGE_SCOPE.md) — the sibling test page whose infrastructure this mirrors
- [Repository Strategy](/docs/REPOSITORY_STRATEGY.md) — data-access pattern the Business OS routes follow
- [System Logging Guidelines](/docs/SYSTEM_LOGGING_GUIDELINES.md) — Pino logging standard for the routes under test

---

## QA

> **QA — 2026-08-09** · Mode: regression + smoke · Strategy: A (Jest) + B (static/integration review) + E (log/manual gaps) · Focus: api regression + ui correctness · Input source: prompt keywords

### Coverage

| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| Reused tester helpers still pass | ✅ | Pass | `npx jest lib/plugins/tester` → 4 suites, **72/72** green (connection-gate, form-values, schema-to-form, redaction). No regression. |
| `/available` `visibility` field is backward-compatible for `/test-plugins-v2` | ✅ | Pass | Consumer path `plugin-api-client.getAvailablePlugins()` returns `result.plugins` (untyped `any`) → `setAvailablePlugins(PluginInfo[])`. Added field is ignored at runtime; excess-property checks don't apply (not an object literal). No compile or runtime break. |
| Default list (no `?includeBusinessOs`) still hides `business_os`/CRM | ✅ | Pass | `isPluginDiscoverable` unchanged; default `includeBusinessOs=false` filters out `visibility==='business_os'`. Only the new field was added to the response map — the filter predicate is untouched. |
| Module filter is data-driven (no hardcoded `['crm']`) | ✅ | Pass | Page filters `p.visibility === 'business_os'`; grep for `console.`/`'crm'` in both new files → no matches. |
| Session-userId threading | ✅ | Pass | `executeModuleAction` posts `{ userId: user.id }`; tester receives `sessionUserId={user?.id ?? null}` and short-circuits when null (sign-in gate UI). |
| Required-field + destructive gating | ✅ | Pass | `canRun`/`computeMissingRequired` disable Run + show "Required: …"; `confirmation.requiresConfirm` routes through `DestructiveConfirm` before `doRun`. |
| Effect cancel / seed guards | ✅ | Pass | Schema-load effect uses a `cancelled` flag; seed effect keyed on `${module}/${action}` via `lastSeededKey` ref, so a background re-fetch of the same action never wipes typed input. |
| No `console.*` in new files | ✅ | Pass | Grep clean. |

### Findings

- **No bugs found.** SA-approved implementation holds up under static + unit review.
- **Acknowledged (pre-existing, out of scope — not bugs in this work):** `POST /api/plugins/execute` trusts the body `userId` and uses `console.log`. SA already logged these as tracked follow-ups; unchanged here.
- **Minor note (non-blocking):** `PluginInfo` (`lib/types/plugin-types.ts:366`) does not declare the new optional `visibility?` field. Harmless today (extra runtime field, consumers cast through `any`), but adding `visibility?: PluginVisibility` there would keep the type honest with the API contract. Nice-to-have, not required.
- **Minor note (non-blocking):** the auto-load effect sets `modulesLoaded=true` even when `loadModules` returns empty (e.g. a failed `/available` call), so it won't auto-retry — the manual "Reload modules" button covers this. Acceptable for an internal harness.

### Not verifiable in this session (requires the user's logged-in test-page run + DB)

Could not run a live session/DB. The following need a manual pass on `/test-business-os`:

1. **Modules list** — open **Modules** tab → **Load modules** → **CRM** appears in the module dropdown (and nothing else, since CRM is the only `business_os` plugin today).
2. **Happy path** — **Account Setup → Seed Profile** (e.g. vertical *Coach*), then Modules → CRM → `create_contact` with required fields → succeeds.
3. **Access gate** — with **no** seeded profile, run any CRM op → server returns `access_denied` (db_active strategy), surfaced in ResultView.
4. **No double-logging spot check** — after one successful `create_contact`, confirm exactly **one** `contact_created` activity is recorded (not two).

### Verdict

**PASS-WITH-NOTES** — all runnable checks green (72/72 unit tests, `/available` regression backward-compatible, default CRM-hidden preserved, component wiring correct, no `console.*`). No High/Medium bugs. Two non-blocking minor notes above. Live happy-path / access-gate / no-double-log items require the user's authenticated run before final sign-off.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-08-09 | Initial version | Created `/test-business-os` shell: session-based account model, Current User panel, Account Setup (seed profile) helper, shared Last API Response viewer + Debug Logs, and a placeholder Overview tab. Added the route to the middleware `skipOnboardingCheck` allowlist. Also fixed `POST /api/onboarding/build` (which Account Setup depends on): it wrote a non-existent `tools` column to `business_profiles`, causing PostgREST `PGRST204` → 500; the write was removed (the request still accepts `tools` for backward-compat but no longer persists it). No feature tabs yet. |
| 2026-08-09 | Modules tab | Added the **Modules** tab: a schema-driven tester for internal Business OS modules (`visibility: 'business_os'` plugins; CRM first), running as the session user. Reuses existing endpoints only (Option A — no new APIs): `available?includeBusinessOs=true` (now returns `visibility`), `action-schema`, `execute`. New component `components/test-business-os/BosModuleTester.tsx`. |
| 2026-08-09 | Chrome layout | Moved the **Current User** panel and **Account Setup** helper to render on the **Overview tab only** (previously always-visible chrome) — they are one-time account setup, not repeated per feature tab. The **Last API Response** viewer and **Debug Logs** remain always-visible. |
| 2026-08-10 | Scheduling + Payments modules | The Modules tab now also lists **Scheduling** and **Payments** (both `visibility: business_os`) — no page changes required; the module list is data-driven. Updated the Modules section, use cases (Scheduling/Payments flows + delegate-only trigger notes), and linked the per-module user docs. |
| 2026-09-17 | LLM Usage tab (Layer 1.1) | Added the **Tab: LLM Usage** section: admin-only, read-only attribution checks for one business (five checks, statuses including Incomplete, display caps and the 5,000-row ceiling, Check 5 open-end caveat, the business-selection exception to the session model, and a non-production "verify a test session" use case). Corrected the stale "only tab" statements to list Overview, Modules, Danger Zone and LLM Usage; documenting Danger Zone is follow-up F-5. |
| 2026-09-18 | LLM Usage tab: Layer 1.5 areas | Documented the two new areas, `onboarding` and `images`: their call names (at most three onboarding call types fire, KI-D; `client_workflow_extraction` can appear ×2 in one group), how a zero-token image row reads in Check 1, Check 5 and the area totals, the images note under the area totals, the reuse cache writing no row (KI-B), and the mid-rollout zero lines. Check 3(c) text updated: no live caller should write the helper label any more; still Info (F-7). The verify-a-session use case gains an onboarding run and an image generation. |
| 2026-10-01 | Payment hold on the harness (invite-only signup Slice 5b, SA R-2) | New server `app/test-business-os/layout.tsx` calls the payment-hold gate first: a friend who signed up from a champion's invite and has not paid is sent to `/invite/awaiting-payment`, because middleware skips this page and its Account Setup and module testers drive the full Business OS API. One note under Account Model. No other behaviour changes; signed out, the page renders as before. |
| 2026-10-07 | Billing tab (plan payments P-3a) | Added the **Tab: Billing** section: a test-mode plan checkout for the session account through `POST /api/business-os/billing/plan/checkout`, Stripe's embedded checkout mounted on the returned client secret (redacted from the shared viewer), the two server switches it needs in `.env.local` only, and that paying changes no plan until P-3b. New component `components/test-business-os/PlanCheckoutPanel.tsx`. |
| 2026-10-07 | Danger Zone: Remove a test account (test-account cleanup slice 2) | Added the **Tab: Danger Zone, Remove a test account** section: admin-only, the configured probe and its "not set up" state, check then typed confirmation then delete, the G-12-only exception, the per-table report with TOTAL, refusals as one plain sentence. New component `components/business-os/purge/TestAccountCleanupPanel.tsx`, mounted at the end of `PurgeDangerZone`. |
| 2026-10-07 | Billing tab: paying now changes the plan (plan payments P-3b.2) | Purpose and use cases updated: the webhook's plan handler links the subscription, clears the lock and applies the paid invoice (tier, paid-through, anchor, money history, audit); a second Start after paying answers `409 subscription_live`; cancelling the sandbox subscription mirrors `canceled` and `ended_at`; writes go to the shared database, test accounts only. No change to the tab's code. |
| 2026-10-11 | Billing tab copy corrected (plan payments P-3b.2) | `PlanCheckoutPanel.tsx` no longer says paying changes no plan until P-3b: its description and completion message now say paying switches the account's plan (test mode, shared database, test accounts only; cancel the sandbox subscription after). Text only. Purpose paragraph updated to match. |
| 2026-10-11 | Test credits tab (slice TC-1, TEST ONLY) | Added the **Tab: Test credits** section: admin-only take-plan-credits on any account behind `BUSINESS_OS_TEST_CREDIT_TOOLS_ENABLED`, the reused business picker, position before/after, the confirm step with company name and account id, and where a test charge shows (credit report `test_harness`, Finance health credits not USD, owner history "Other activity", AI Activity "Not an AI action"). New component `components/test-business-os/TestCreditsPanel.tsx`. |
| 2026-10-11 | Harness buttons styled (TC-1 follow-up) | Every action button on the harness (Overview, Modules, Billing, LLM Usage, Test credits, Session panel, shared viewer and logs) now takes one shared look from `components/test-business-os/harnessButton.ts`: border, background, rounded corners, pointer, hover shade, dimmed disabled state; destructive actions (Yes, take credits, Clear Debug Logs, Sign out) are red. Tabs and the Danger Zone panel keep their own styling. No behaviour change. |
| 2026-10-12 | `stripe listen` command updated for Stripe CLI 1.53 | Stripe CLI 1.53 refuses a bare `stripe listen --forward-to …`. Every command now passes an explicit `--events` list (the events the webhook route and its Business OS plan and boost handlers handle), with `--all-snapshot` noted as the alternative and the `whsec_` → `STRIPE_WEBHOOK_SECRET` step spelled out. |
| 2026-10-20 | Upgrade modal tab (UM-2, TEST ONLY) | Added the **Tab: Upgrade modal** section: instructions and a plain link to `/business-os/upgrade-modal-demo`, a test page inside the Business OS layout (this harness is outside it) that opens the real plan comparison window with each context through `useUpgradeModal()`. Behind the server switch `BUSINESS_OS_UPGRADE_MODAL_DEMO_ENABLED` (404 when off, developer `.env.local` only). Not admin-gated, reason recorded. Use cases per account state. |
| 2026-11-27 | Admins only on every deployment (PROD-1c F-2) | § Account Model rewritten: the harness is rendered for admins only on production, previews, `next dev` and a local `next start`, with the API routes as the boundary. Sign in through the app first; you must be an admin in the database your deployment uses; every session-scoped tab acts on the signed-in admin's own account; a flow that needs a separate test account runs through the product (Settings → Plan, onboarding); a test account is never added to `admin_users`. The payment-hold note and the Billing tab's test-account line corrected to match. No code change in the harness itself ([F-2 workplan](/docs/workplans/prod-1c-f2-admin-only-test-surfaces-workplan.md)) |
| 2026-12-06 | `ADMIN_EMAILS` no longer grants admin | § Account Model: being an admin now means an active `admin_users` row in the database your deployment uses; the `ADMIN_EMAILS` alternative is removed ([requirement](/docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md)) |
