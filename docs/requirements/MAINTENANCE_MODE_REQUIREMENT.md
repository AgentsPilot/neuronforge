# Requirement: Maintenance Mode

> **Last Updated**: 2026-12-13

**Created by:** BA
**Date:** 2026-12-02
**Status:** MM-0 ruled; MM-1 merged and set up on staging (rehearsal and probe runs off and on all PASS, 2026-12-13); MM-2 merged (PR #800); production configured but not yet deployed (§9, §11). Workplan: [MAINTENANCE_MODE_MM1_WORKPLAN.md](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md)

> **Direction from Barak (2026-12-02):** "since we agree this is rare, i want this to be as simple as possible, do not want to over engineer this process." Barak approved the minimal scope below on 2026-12-02 ("Yes, trim it"). Do not add back anything listed in §8 without his explicit yes.

## Overview

AgentPilot has no way to take production down on purpose: no maintenance page and no switch. This document defines the smallest version that works. It is one on/off switch, flipped on Vercel, that shows owners a branded maintenance page while customers' public pages, webhooks and background jobs keep running. It also covers a two-template owner email and a half-page runbook. SA picks the switch mechanism (§4).

---

## 1. The two answers, in plain language

**Q1. What is the suggested solution, and is it benchmarked?** We need it, but only for rare cases that rollback cannot fix: a database change that cannot run with live traffic, a security incident, or data corruption. The solution is one switch. When it is on, the owners' app shows a "We'll be back soon" page in English and Hebrew, while customers can still book, pay and open their links. This matches the core of what GitHub, GitLab, Heroku and Vercel's own template do (§2). We leave out the extras they add (read-only mode, status pages, banners) because we will use this rarely.

**Q2. How do we turn it on?** Barak or Offir flips one setting on Vercel. There is no admin screen. They check from outside that the page is showing, do the work, flip it back and check again (§6). If anything goes wrong, Vercel Instant Rollback or Offir is the fallback.

---

## 2. Benchmark (condensed)

- **503 is the standard.** GitHub Enterprise Server returns 503 for web and API during maintenance ([docs](https://docs.github.com/en/enterprise-server@3.19/admin/administering-your-instance/configuring-maintenance-mode/enabling-and-scheduling-maintenance-mode)). Heroku's `maintenance:on` returns 503 with an optional custom page ([docs](https://devcenter.heroku.com/articles/maintenance-mode)).
- **Send `Retry-After` with the 503.** Google asks for 503 plus `Retry-After` during short planned downtime, and warns that long 503 periods hurt crawling ([Google](https://developers.google.com/search/blog/2011/01/how-to-deal-with-planned-site-downtime); [SEJ 2026](https://www.searchenginejournal.com/google-reminds-sites-to-serve-503s-during-server-downtime/593873/)). This is one reason our businesses' public sites stay up.
- **Admins keep a way in.** GitHub Enterprise uses an IP exception list and GitLab lets admins sign in ([docs](https://docs.gitlab.com/administration/maintenance_mode)).
- **Notice ahead, with a reminder.** Atlassian Statuspage sends a reminder 60 minutes before a window ([docs](https://support.atlassian.com/statuspage/docs/schedule-maintenance)). We do the same by email.
- **Vercel's own pattern.** Vercel's official "Maintenance Page" template reads an `isInMaintenanceMode` value from Global Config in middleware ([template](https://vercel.com/templates/edge-middleware/maintenance-page)). Changes reach every region within about 10 seconds ([limits](https://vercel.com/docs/edge-config/edge-config-limits)).
- **Stripe retries for days.** Stripe retries failed webhooks with backoff for up to about 3 days in live mode (secondary source, [Hookdeck](https://hookdeck.com/webhooks/stripe/guide-duplicates-ordering-retries-timeouts)). We do not need that, because webhooks stay up.

---

## 3. What the switch does

There is one switch: **on or off**. There are no levels and no per-area scopes.

| When it is on | Behaviour |
|---|---|
| **Owners' app** (`/business-os`, `/v2`, the signed-in app pages) | A branded, static maintenance page in English and Hebrew (RTL), returned with **HTTP 503** and a `Retry-After` header. It does not depend on the database, so it still renders if Supabase is down. Owner API routes answer 503 in the standard error shape (CLAUDE.md, Error Response Format). |
| **Admins** | Admins can still get in to check the fix. The bypass design is for SA. It must use `admin_users` and must **never** use `profiles.role` (CLAUDE.md, Security Rules). |
| **Sign-in from the marketing site** | `/api/auth/handoff` lands on the maintenance page. It must not redirect in a loop and must not show a failure. |
| **Stays up** | Customers' public surfaces: booking, subdomain sites, `/go/`, invoices, proposals, invite and payment pages. Inbound webhooks (Stripe, Resend and the rest). |
| **Keeps running** | Background crons and queue drains are **not** paused. Claim-pattern drains catch up on their own. |

Turning maintenance on or off never signs anyone out or clears an auth cookie. An owner who has a page open when the switch goes on gets an error on their next save, which is why the notice email asks owners to save their work before the window starts.

---

## 4. The switch mechanism: SA ruling (MM-0)

SA picks the mechanism (CLAUDE.md rule 7). The criteria are: **the simplest thing that works, no redeploy preferred, and it must not depend on Supabase being up.**

| Option | Takes effect | Needs Supabase? | Note |
|---|---|---|---|
| **Vercel env var** | After a redeploy: minutes, and impossible if the build is broken | No | The simplest option, but it needs a redeploy |
| **Vercel Global Config** | About 10 s, no redeploy | No | Vercel's documented pattern, with reads under a millisecond. Adds one small Vercel dependency. |

A database setting is not listed, because it fails the "must not depend on Supabase" criterion.

> **SA ruling — MM-0, 2026-12-02.** Status: ✅ Ruled. MM-1 may go to Dev for a workplan. Rulings R-1 to R-6 below are binding on the MM-1 workplan; a departure needs SA sign-off.

### R-1. Switch: Vercel Global Config, one boolean item, fail open

- **Chosen:** Vercel Global Config (formerly Edge Config), read in `middleware.ts` with `@vercel/global-config`. One item, `maintenance`. Only the literal value `true` means on; any other value, or a missing item, means off. SA signs off the new package and the new pattern here (CLAUDE.md rule 7). The repo has no Global Config or Edge Config use today, so nothing existing could be reused.
- **Why not the env var:** it is the simpler mechanism, but flipping it needs a redeploy, which means a full build. Builds here take minutes and have a known random failure (the next/font download flake). A switch that cannot be flipped while a build is red fails exactly the case it exists for: a security incident or data corruption. Instant Rollback does not help, because a promoted or rolled-back deployment keeps the env values it was built with. Vercel Firewall custom rules were considered and rejected: they cannot return our page with 503 and `Retry-After`.
- **Time to effect:** up to 10 s for the write to reach every region (Vercel's Global Config limits page). The runbook waits 30 s and then probes until it sees 503 (§6).
- **One store per environment.** Staging and production each get their own Global Config store, so the staging rehearsal can never flip production. The connection string goes in the `GLOBAL_CONFIG` env var (the SDK's default name), scoped per environment. Local dev and any environment with no `GLOBAL_CONFIG` read as off.
- **If the store cannot be read: fail OPEN.** The request is served normally and the middleware logs an error. Failing closed would turn a Global Config blip into a full owner-app outage on an ordinary day, for a feature used a few times a year. The cost is that an outage of Vercel's flag store during a window lets owners back in, and the runbook probes catch that.
- **Cost:** the flag is read only for requests that could be gated (R-3), so customer traffic, webhooks and crons never cause a read. Reads are billed at $3 per million after the included amount. At current volume this is negligible, so there is no in-memory cache.
- **Retry-After** is a fixed constant of 1800 s. There is no second item for it.

### R-2. Admin bypass: a signed cookie issued by one `requireAdmin` route

- **Issue:** a new route, `GET /api/admin/maintenance/bypass`. Its first statement is `requireAdmin` (the `admin_users` source of truth; never `profiles.role` or `app_metadata.role`). It sets the bypass cookie, records a non-blocking audit event, and redirects 303 to `/admin`. It works whether maintenance is on or off, so the admin takes the cookie *before* switching on. This is the only database read, and it happens once, at issuance.
- **Cookie:** `ap_maintenance_bypass`, value `v1.<expiresAtEpochSeconds>.<HMAC-SHA256 signature, base64url>`, signed with a new server-only env var, `MAINTENANCE_BYPASS_SECRET` (one per environment). Flags: `HttpOnly`, `Secure` outside local dev, `SameSite=Lax`, `Path=/`, no `Domain`, so it never reaches a business subdomain. Lifetime 12 h.
- **Check:** the middleware verifies the signature with Web Crypto (`crypto.subtle.verify`; Edge-safe and constant-time) and checks the expiry. There is no database read per request. It runs only when maintenance is on and the path is gated. A missing, expired or invalid cookie, or a missing secret, means no bypass (fail closed).
- **Not bound to a user, on purpose.** The cookie only lifts the maintenance gate. Every page and route behind it still runs its own auth and admin checks, so a leaked cookie grants no data access, only reach during a window for someone already authorised. Rotating `MAINTENANCE_BYPASS_SECRET` revokes every cookie.
- **Signing in during a window still works** (R-3 keeps the sign-in surfaces up), so an admin without the cookie can sign in and then visit the bypass route.

### R-3. Placement and what is gated

**Placement in `middleware.ts`:** the gate goes **immediately after the subdomain rewrite block** and before everything else. The `/onboarding-chat` early return moves **below** the gate, so it can no longer skip maintenance. Side effect: a business subdomain's own `/onboarding-chat` path is then served as that business's site, the same way `/invite` already is. That is correct, and Dev confirms no test pins the old order. Business subdomains return at the rewrite and are never gated.

**Pages: deny by default.** Every page path is gated unless it is on a short exempt list:

| Exempt | Why |
|---|---|
| Static and tool fetches: `/_next/*`, the file-extension regex the skip list already uses, `/.well-known/*` | Assets the page needs. The matcher already excludes `_next/static`, `_next/image` and `favicon.ico` |
| Customer surfaces: `/site`, `/c/`, `/go/`, `/book`, `/book/`, `/invoice/`, `/proposal/`, `/consent/`, `/invite`, `/payments/success`, `/payments/cancelled`, `/account-deleted` | Stay up (§3) |
| Sign-in surfaces: `/auth/*` (this includes `/auth/handoff` and `/auth/callback`), `/reset-password` | So sign-in keeps working, the handoff can finish, and an admin can sign in during a window |

Dev extracts the customer-surface entries into **one predicate** used by both the existing `skipOnboardingCheck` and the maintenance gate, so the two lists cannot drift. Not exempt, and therefore gated: `/`, `/business-os`, `/v2`, `/admin`, `/onboarding*`, `/oauth/*`, `/website-preview`, `/landing-preview`, `/test-business-os`, `/test-plugins-v2`, and anything new. A page someone forgets to classify shows the maintenance page; it never leaks through.

**API routes: gated by session, not by path.** During a window an `/api/*` request gets 503 JSON **only if it carries an app session cookie**, matched generically as `sb-<anything>-auth-token` with or without a `.N` chunk suffix. It must not reuse the project-specific cookie name hardcoded in the onboarding check. Requests with no session pass through.

Why this instead of a path list: public API endpoints are spread across about 20 top-level folders, mixed in with owner routes. `/api/website/*`, `/api/payments/invoices/*`, `/api/scheduling/*` and `/api/book/*` each serve both kinds. A deny-by-default path list would take down a customer surface for each endpoint it missed, and an allow-by-default list would leave an owner write open for each owner route it missed. Every owner route already requires a session, so "has a session" picks out exactly the owner traffic. Crons (Bearer `CRON_SECRET`, no cookie), signed webhooks (Stripe, Resend, QStash) and anonymous customer calls carry no app session, so they are never gated. Neither failure mode leaks: adding a cookie only blocks yourself, and removing it gets the owner route's own 401.

API exemptions, exact paths only: `/api/auth/handoff`, `/api/auth/handoff/redeem` and `/api/admin/maintenance/bypass`. No other exemption is added without SA.

Accepted edge case: someone who is signed in as an owner *and* uses a public page on the app host (for example, an owner previewing their own `/invoice/…` link) gets 503 from that page's API calls while the window is open.

Dev confirms that `/auth/callback` still finishes when its `await fetch('/api/audit/log')` gets a 503 (it carries a session). If it does not, the callback is fixed to tolerate it. The audit route is not exempted.

**Handoff (`/api/auth/handoff`):** nothing special is needed. The mint and redeem routes and the `/auth/handoff` page all stay up, the page then sends the browser to `/onboarding-chat`, and that path is gated. The owner sees the maintenance page at that URL. It is served in place (no redirect) and the page has no script or auto-refresh, so a loop is impossible.

**Order of work per request:** run the cheap path and cookie predicates first, and read the flag only when the request could be gated. Then check the bypass cookie, then answer 503.

### R-4. The 503 contract

- **Pages:** status 503, served **in place** with no redirect and no rewrite to a Next page. It is a static HTML string built in the middleware, so it never runs the root layout, its providers, client fetches or Supabase. Headers: `Content-Type: text/html; charset=utf-8`, `Retry-After: 1800`, `Cache-Control: no-store`. Content (Q8, 2026-12-13): English only for now, product name AgentsPilot; inline CSS only, and the only asset is the same-origin wordmark at `MAINTENANCE_LOGO_PATH` (a static file in `/public`, which the gate exempts); no script, no meta-refresh, `<meta name="robots" content="noindex">`. One plain "Try again" link to the same URL. (Until Q8 the page was English and Hebrew, with the Hebrew block `dir="rtl" lang="he"`, and had no asset at all.)
- **API:** status 503, `{ success: false, error: 'AgentsPilot is down for scheduled maintenance. Please try again shortly.' }` (CLAUDE.md Error Response Format, no extra fields), with `Retry-After: 1800` and `Cache-Control: no-store`.
- Prefetch and RSC requests to a gated page get the same HTML 503. Next falls back to a full navigation, which then shows the page.
- The gate never sets, clears or refreshes an auth cookie.

### R-5. Audit of flips: Vercel's Activity Log is enough

- Vercel's Activity Log (all plans) records `global-config-items-updated` with the user and the time (Vercel docs, Activity Log events table). This is enough to answer "who flipped it, when", since only Barak and Offir have access. Vercel's full Audit Logs are Enterprise-only and are not needed.
- **Unverified:** whether the Activity Log entry includes the new *value* or only that an update happened. The runbook therefore records each flip (who, on/off, time) in the window's notes.
- Issuing a bypass cookie is recorded in our own `audit_trail` (R-2), so admin entry during a window is attributable.

### R-6. Missed crons: moot

Nothing pauses, so no cron is skipped. For the record, Vercel does **not** retry a cron invocation that fails (Vercel docs, Manage Cron Jobs). If a migration makes a cron fail during the window, that run is lost, and the claim-pattern drains catch up on their next scheduled tick. No action needed.

### MM-1 setup (environment changes)

These follow the `env-change-protocol` skill. DO writes them into the MM-1 workplan's `## Environment changes` section, and SA reviews them with the workplan.

- Create a Global Config store for staging and one for production, each with `maintenance: false`, and connect each to the project for its own environment (this creates `GLOBAL_CONFIG`).
- Set `MAINTENANCE_BYPASS_SECRET` (random, at least 32 bytes) per environment.
- Register both env vars in `lib/admin/environment/catalogue.ts`, and document the `maintenance` item in [feature_flags.md](/docs/feature_flags.md) as a Global Config flag, in the same PR as the code.

---

## 5. Owner notice

- **Two pre-written email templates**, one in English and one in Hebrew, with fill-in fields for date, time and duration.
- **Planned windows over 15 minutes:** send at least 3 days before, plus a reminder 1 hour before.
- **Emergencies:** no notice.
- **Barak approves each send.**
- **Windows run at night, US Eastern.**
- There is **no** in-app banner and **no** status page.

The templates and how to send them: [MAINTENANCE_NOTICE_EMAILS.md](/docs/runbooks/MAINTENANCE_NOTICE_EMAILS.md) (MM-2).

---

## 6. Runbook

1. **Before:** probe from outside, with no cookie, on an owner-app path and on one public business page. Both return **200**. The admin who will check the fix opens `/api/admin/maintenance/bypass` while signed in, to take the bypass cookie (§4 R-2).
2. **Switch on** (Barak or Offir: set the `maintenance` item to `true` in that environment's Global Config store). Note who flipped it and when. Wait 30 s, then probe until you see 503 (propagation takes up to 10 s). A probe that races the change proves nothing.
3. **Probe again:** the owner-app path returns **503** with `Retry-After`. The public business page still returns **200**. An admin still gets in. A 200 or a redirect on the owner path means the switch did not work.
4. **Do the work.** Use the admin bypass to check the fix.
5. **Switch off.**
6. **Re-probe:** the owner-app path returns **200**.

**Fallback:** if the switch itself fails, use Vercel Instant Rollback, or ask Offir to change Vercel settings.

The full procedure is [MAINTENANCE_WINDOW_RUNBOOK.md](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md) (MM-2). It adds what this outline leaves out: the probe script for steps 1, 3 and 6, the R10 smoke after switching off, and, for production, a check that a production deploy has happened since the switch was set up.

---

## 7. Acceptance criteria

- [ ] With the switch on, a signed-out outside request to an owner-app path returns 503 with `Retry-After`. With it off, the same request returns 200.
- [ ] With the switch on, a public booking page, a `/go/` link and an invoice page return 200.
- [ ] With the switch on, a Stripe test webhook is processed normally.
- [ ] With the switch on, an admin gets in through the bypass. A non-admin with an otherwise identical session gets 503.
- [ ] With the switch on, `/api/auth/handoff` lands on the maintenance page with no redirect loop.
- [ ] The maintenance page renders in English and Hebrew (RTL) and makes no database call. *(English only from 2026-12-13, Q8.)*
- [ ] Switching on or off signs nobody out.
- [x] The runbook (§6) has been rehearsed once on staging before its first production use. *(Staging on/off rehearsal PASS, 2026-12-13, [workplan §8.4](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#84-record-staging-neuronforge). It ran before the probe script existed.)*
- [ ] *(Added by SA, MM-0)* With the switch on, an owner API call made with a signed-in session returns 503 JSON with `Retry-After`. A cron call and a public API call without a session are served normally.
- [ ] *(Added by SA, MM-0)* If the switch cannot be read (no `GLOBAL_CONFIG`, or the read throws), the app serves normally and logs an error (fail open).

---

## 8. Out of scope

Each of these was dropped on 2026-12-02 with the same reason: **rare event, kept simple.**

- **Read-only mode:** rare event, kept simple.
- **Separate scope controls** (per surface or per module): rare event, kept simple.
- **Background-jobs pause switch:** rare event, kept simple.
- **Emergency pause of booking and payment actions:** rare event, kept simple.
- **Status page:** rare event, kept simple.
- **In-app banner:** rare event, kept simple.
- **Admin UI toggle:** rare event, kept simple.
- **Former slices MM-7 (read-only) and MM-8 (public-surface controls):** rare event, kept simple.

---

## 9. Slice plan

| Slice | Scope | Depends on |
|---|---|---|
| **MM-0** ✅ | SA ruling on §4: the mechanism, fail behaviour, admin bypass and middleware placement. Done 2026-12-02 (§4 R-1 to R-6). | — |
| **MM-1** 🟡 | Per §4: the Global Config read in middleware (fail open), the in-place static EN/HE 503 page, 503 JSON for session-carrying API calls, the signed bypass cookie and its `requireAdmin` route, and the shared customer-surface predicate. The workplan carries a DO `## Environment changes` section (store per environment, `MAINTENANCE_BYPASS_SECRET`). Default off. Jest: unit tests for the predicates, the cookie verify (valid, expired, tampered, no secret), fail-open, and the route (admin, non-admin, signed out). **Stage:** merged (PR #734, 2026-12-06). MM-1b, the page restyle (Q8), is PR #799. Environments set up 2026-12-13: staging done and rehearsed (PASS); production configured, not yet deployed ([workplan §8](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#8-environment-changes)). | MM-0 |
| **MM-2** ✅ | The EN and HE email templates, the runbook (§6) and a probe script, plus one staging rehearsal. **Stage (2026-12-13):** ✅ merged (PR #800): [notice emails](/docs/runbooks/MAINTENANCE_NOTICE_EMAILS.md), [window runbook](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md) and `scripts/maintenance-probe/`. The staging rehearsal passed, and the probe passed on staging with the switch off and on ([workplan §8.4](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#84-record-staging-neuronforge)). Parked: the production test (after users are onboarded) and the cross-secret probe (first production window). | MM-1 |

---

## 10. Decisions

All seven questions were answered by Barak on 2026-12-02. Q2, Q5 and Q7 were revised when the scope was trimmed the same day.

- [x] **Q1. Notice period.** **Decided (Barak, 2026-12-02):** at least 3 days' notice by email for any window over 15 minutes, a reminder 1 hour before, and no notice for emergencies. The banner originally named here was dropped in the trim (§8).
- [x] **Q2. May customers' public pages go down?** **Decided (Barak, 2026-12-02):** public pages never go down. The emergency pause of booking and payment actions is dropped. In an emergency, use Vercel rollback or the full switch.
- [x] **Q3. Who may switch maintenance on?** **Decided (Barak, 2026-12-02):** Barak and Offir only. This is met by Vercel access, which only they hold.
- [x] **Q4. Maintenance window.** **Decided (Barak, 2026-12-02):** night time, US Eastern.
- [x] **Q5. Status page.** **Decided (Barak, 2026-12-02):** no status page. The maintenance page and the emails cover it.
- [x] **Q6. Customer messaging.** **Decided (Barak, 2026-12-02):** pre-written EN and HE templates with fill-in time and duration. Barak approves each send.
- [x] **Q7. Missed background work.** **Decided (Barak, 2026-12-02):** moot. Nothing is paused, and the drains catch up on their own.

- [x] **Q8. Maintenance page language, name and look (MM-1b).** **Decided (Barak, 2026-12-13):** Page English-only for now; product name AgentsPilot; styled with the app palette. The Hebrew block and RTL are removed from the page, kept simple so Hebrew can be added back as its own section. The page title, body and the API 503 message say "AgentsPilot". Colours, radii and shadows are the light-theme V2 tokens, inlined; the logo is the app's wordmark from `/public`. The EN and HE owner notice emails (§5, MM-2) are unchanged. Details: [workplan MM-1b](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#mm-1b-page-branding-2026-12-13)

The §4 items were ruled by SA in MM-0 (2026-12-02). Nothing is open.

---

## 11. Integration points

| Area | Point |
|---|---|
| `middleware.ts` | Where the check goes. It sits immediately after the public-site (subdomain) rewrite and before the `/invite` branch (R-3, SA D-1); customer surfaces are exempted by the shared predicate, not by sitting after the skip list. The `/onboarding-chat` early return (lines 121 to 125 on `origin/main` at `0f585b30`) moves below the gate, so it cannot skip maintenance. |
| `/api/auth/handoff` | The marketing site's sign-in entry into the app ([strategy §1.9](/docs/ENVIRONMENTS_AND_DEPLOYMENT_STRATEGY.md)) |
| Feature flags | SA picked Global Config (§4 R-1). Add `GLOBAL_CONFIG` and `MAINTENANCE_BYPASS_SECRET` to `lib/admin/environment/catalogue.ts`, and document the `maintenance` item in [feature_flags.md](/docs/feature_flags.md), in the same PR |
| Docs | [SYSTEM_CONFIG_IMPLEMENTATION.md](/docs/SYSTEM_CONFIG_IMPLEMENTATION.md) "Future Enhancements" (`maintenance_mode`) should point here |
| Environments | Two Vercel projects: staging is `neuronforge`, production is `agentspilot-prod`, each with its own store and its own secret ([workplan §8](/docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md#8-environment-changes)). SA (2026-12-13): production is never switched on before MM-2 has passed (which includes one probe run on staging with the switch off and one with it on, both PASS), and its store and secret sit on its Production environment only |
| Follow-up (SA D-10, not in MM-1) | `components/PlatformChrome.tsx` keeps a third public-surface list (`isPublicSurfacePath`) for the client shell. Folding it into `lib/routing/customerSurfacePaths.ts` is a separate change |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-02 | Created | BA scoping draft: need assessment, peer benchmark, levels and scopes, runbook, toggle options for SA, slices MM-0 to MM-8, open questions Q1–Q7 |
| 2026-12-02 | Q1–Q7 answered | Barak decided all seven open questions (§14). Q4 window set to night time US Eastern. Mechanism still pending SA (§7) |
| 2026-12-02 | Simplicity directive | Barak: rare event, keep it as simple as possible, no over-engineering. The doc is to be trimmed to a minimal version once Barak confirms the cut |
| 2026-12-02 | Trimmed to minimal scope | Barak approved the cut; read-only, scopes, jobs pause, status page, banner, admin UI dropped |
| 2026-12-02 | SA MM-0 ruling | §4 R-1 to R-6: Global Config boolean `maintenance` (fail open, one store per environment); signed bypass cookie from a `requireAdmin` route; gate placed after the subdomain rewrite; pages deny-by-default, API gated by session cookie; in-place static 503 contract; Activity Log covers flips; missed crons moot. §6, §7, §9, §10 and §11 updated to match |
| 2026-12-04 | MM-1 workplan + code | SA approved the MM-1 workplan with changes (D-1 to D-5, D-7 accepted; D-6 rejected). §11 corrected: the line reference and the stale "and skip list" phrase (D-1); the `PlatformChrome` list recorded as a follow-up (D-10). MM-1 code complete on `feature/maintenance-mode`, awaiting SA code review |
| 2026-12-13 | Q8: page branding (MM-1b) | Page English-only for now; product name AgentsPilot; styled with the app palette — Barak, 2026-12-13. §4 R-4 page and API strings and the §7 page criterion annotated. The EN and HE notice emails (§5) are unchanged |
| 2026-12-13 | MM-2 and environment record | Notice emails, window runbook and probe script written (§5, §6, §9). Staging rehearsal PASS recorded (§7). SA rulings recorded (§11): production never on before MM-2 passes; production store and secret on Production only. §4 R-4: the Q8 note folded into the rule (SA MM-1b Low L-1). §9 and §11 brought up to date |
| 2026-12-13 | MM-2 closed | MM-2 merged (PR #800). The probe passed on staging with the switch off and on, recorded in workplan §8.4, so the SA condition in §11 is met. Production still needs its redeploy before it can be switched on. Status line and §9 updated |
