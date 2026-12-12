# Requirement: Marketing App Database Access, Scoping and Recommendation

> **Last Updated**: 2026-12-08

**Created by:** BA
**Date:** 2026-12-08
**Status:** Draft (needs SA review; not approved)

## Overview

The marketing site (`AgentsPilot/agentspilot-marketing`, a **public** repo) shares the main app's Supabase project. This document lists every place it touches Supabase, says which of those are real database reads and writes, and recommends how they should work in future. The options are: repositories inside the marketing repo, the main app exposing APIs, or a mix of the two. The answer also serves as the plan for turning back on the four features Q-M2 switched off at soft launch (contact form, newsletter, marketing audit rows, Google/Microsoft sign-in; follow-up due 2027-01-15).

**Scope of the read:** marketing repo on branch `fix/service-role-optional` (PR #3, K1), excluding `node_modules` and `.next`. Main-app files were read from the local `neuronforge` checkout. **That checkout may be behind `origin/main`**, so check any statement here about a main-app route against `origin/main` before relying on it. No live database was read, so nothing here asserts what an RLS policy actually allows.

**Settled and not reopened here:** production marketing never holds `SUPABASE_SERVICE_ROLE_KEY` (SA ruling C-1..C-7). Its only variables are `NEXT_PUBLIC_MAIN_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Sign-in and sign-up run on marketing and are handed to the app.

## Table of Contents

1. [Inventory: Supabase Auth calls](#1-inventory-supabase-auth-calls)
2. [Inventory: data access (tables, storage, RPC)](#2-inventory-data-access-tables-storage-rpc)
3. [Dead code and false positives](#3-dead-code-and-false-positives)
4. [Answer: does marketing read or write the DB?](#4-answer-does-marketing-read-or-write-the-db)
5. [Security findings today (need SA/DO check)](#5-security-findings-today-need-sado-check)
6. [Options compared](#6-options-compared)
7. [Recommendation](#7-recommendation)
8. [Main-app endpoints needed](#8-main-app-endpoints-needed)
9. [What moves for each Q-M2 feature](#9-what-moves-for-each-q-m2-feature)
10. [User Stories, Requirements, Acceptance Criteria](#10-user-stories-requirements-acceptance-criteria)
11. [Open Questions for SA](#11-open-questions-for-sa)
12. [Notes on Integration Points](#12-notes-on-integration-points)

---

## 1. Inventory: Supabase Auth calls

These calls go to Supabase **Auth** (GoTrue), not to tables. Each one acts on the caller's own identity or credentials. The anon key is designed to be used this way from a browser, so none of these is a "DB access" question. All of them come from `lib/supabaseClient.ts:3`, a browser client built with the anon key.

| # | File:line | Business meaning | Call | Client | Works in prod (no service key) |
|---|---|---|---|---|---|
| A1 | `app/(marketing)/login/page.tsx:33` | Sign in with Google | `signInWithOAuth('google')` | Browser anon | Yes technically, but OFF by Q-M2 |
| A2 | `app/(marketing)/login/page.tsx:69` | Sign in with Microsoft | `signInWithOAuth('azure')` | Browser anon | Yes technically, but OFF by Q-M2 |
| A3 | `app/(marketing)/login/page.tsx:94` | Email + password sign-in | `signInWithPassword` | Browser anon | Yes |
| A4 | `app/(marketing)/login/page.tsx:191` | "Forgot password" email | `resetPasswordForEmail` | Browser anon | Yes |
| A5 | `app/(marketing)/signup/page.tsx:28`, `:59` | Sign up with Google / Microsoft | `signInWithOAuth` | Browser anon | OFF by Q-M2 |
| A6 | `app/(marketing)/signup/page.tsx:205` | Email + password sign-up; writes `user_metadata.full_name` and `onboarding_completed:false` | `signUp` | Browser anon | Yes (see S5) |
| A7 | `app/(marketing)/reset-password/page.tsx:38, 61, 85, 99, 133, 144` | Finish a password reset | `onAuthStateChange`, `setSession`, `verifyOtp`, `getSession`, `updateUser({password})`, `signOut` | Browser anon + recovery session | Yes |
| A8 | `app/(marketing)/logout/page.tsx:44` | Clear this origin's session | `signOut({scope:'local'})` | Browser anon | Yes |
| A9 | `app/auth/callback/page.tsx:43` | Pick up the session after OAuth or an email-confirm link | `getSession` | Browser anon | Yes |
| A10 | `app/onboarding/page.tsx:19` | Forward a signed-in visitor to the app | `getSession` | Browser anon | Yes |
| A11 | `app/onboarding/prompt-ideas/page.tsx:82` | Identify the user before a profile read (D3) | `getUser` | Browser anon | Yes (page itself is broken, see §3) |
| A12 | `app/api/check-user-status/route.ts:42` | Find an account by email | `auth.admin.listUsers` | **Server service-role** | **No**: returns 500 (it reads `SUPABASE_URL`, not `NEXT_PUBLIC_SUPABASE_URL`, and has no K1 gate) |
| A13 | `app/api/auth/cleanup-incomplete/route.ts:47`, `:87` | Delete accounts that did not finish onboarding within 24 h | `auth.admin.listUsers`, `auth.admin.deleteUser` | **Server service-role** | **No**: throws, then 500 (no K1 gate). See S2 |

**Cross-app call (not DB):** `lib/authHandoff.ts:55` sends `POST ${NEXT_PUBLIC_MAIN_APP_URL}/api/auth/handoff` with the access token in a `Bearer` header. The main app verifies the token with Supabase and mints a 60-second single-use code (`neuronforge/app/api/auth/handoff/route.ts:79-98`), with CORS pinned to `marketingOrigin()` (`:37-48`). **This is already the "main app exposes an API" pattern, and it works in production.**

---

## 2. Inventory: data access (tables, storage, RPC)

"Scoped" means the query is limited to the signed-in user's own row. On a browser client, the RLS policy is the only thing that enforces that.

| # | File:line | Business meaning | Table / bucket | R/W | Client | Scoped to user | Works in prod | Live? |
|---|---|---|---|---|---|---|---|---|
| D1 | `app/auth/callback/page.tsx:76-80` | Check whether a profile row exists | `profiles` (`id, full_name`) | **R** | Browser anon + session | Yes, `.eq('id', user.id)`, RLS only | Yes | **Live**: runs on OAuth return **and on every email-confirmation link** (signup sets `emailRedirectTo` to `/auth/callback`, `signup/page.tsx:213`) |
| D2 | `app/auth/callback/page.tsx:84-98` | Create the profile row if missing, with `role: 'user'` | `profiles` | **W (insert)** | Browser anon + session | Row id = own id, RLS only; **`role` value is chosen by the browser** | Depends on RLS (cannot verify) | **Live**, same paths as D1. See S4 |
| D3 | `app/onboarding/prompt-ideas/page.tsx:85-89` | Read onboarding goal, mode and role | `profiles` | **R** | Browser anon + session | Yes, `.eq('id', user.id)`, RLS only | Yes | Route is reachable, but broken (§3) |
| D4 | `app/api/check-user-status/route.ts:64-68` | Read onboarding status for an email | `profiles` (`onboarding`) | **R** | **Server service-role** | **No**: any caller, any email | **No** (500) | Live elsewhere if the key exists. See S3 |
| D5 | `app/api/contact/route.ts:34-47`, `:169-172` | Store a contact-form message, then mark it emailed | `contact_messages` | **W** (insert + update) | **Server service-role** | No (anonymous form) | **No**: 503 (K1) | OFF by Q-M2 |
| D6 | `app/api/newsletter/subscribe/route.ts:41-45`, `:55-58`, `:76-85` | Subscribe or reactivate an email for the footer newsletter | `newsletter_subscribers` | **R + W** | **Server service-role** | No (anonymous form) | **No**: 503 (K1) | OFF by Q-M2 |
| D7 | `app/api/audit/log/route.ts:54` → `lib/services/AuditTrailService.ts:226-228` | Write login and onboarding audit rows | `audit_trail` | **W** (insert) | **Server service-role** | **No**: user id taken from the `x-user-id` header (`route.ts:22`) | **No**: 503 (K1); the service is a no-op without the key (`AuditTrailService.ts:88`) | OFF by Q-M2. See S1 |

No RPC calls (`.rpc(`) and no storage calls are live. The only storage use is in dead code (D11 in §3).

---

## 3. Dead code and false positives

None of these count toward the answer in §4. Each is unreachable for the reason given. "Missing import" means the file imports a module that does not exist in the repo, so any route importing it would fail the webpack build. Production builds succeed, so nothing imports it. (`next.config.mjs:26` ignores *type* errors only, not missing modules.)

| # | File:line | What it would do | Why it is dead |
|---|---|---|---|
| D8 | `lib/audit/ais-helpers.ts:203`, `:251` | Read `agent_intensity_metrics`, `ais_normalization_ranges` | Imports `../types/intensity` and `../services/AISConfigService`, neither of which exists. It is a copy from the main app |
| D9 | `components/onboarding/hooks/useOnboarding.ts:84, 93, 280, 305, 402, 380` | Read/upsert `profiles` (incl. `role`, `onboarding`), `auth.updateUser` metadata, POST `/api/onboarding/allocate-free-tier` with `userId` in the body | Only used by `components/onboarding/Onboarding.tsx`, which imports `RoleStep`, which imports the missing `@/components/UserProvider`. `app/onboarding/page.tsx` is a redirect, not this wizard |
| D10 | `components/onboarding/hooks/useOnboarding_old.ts:80, 89, 233, 253, 318` | Same as D9, older | `_old` copy, used only by `Onboarding_old.tsx` |
| D11 | `components/onboarding/hooks/useAvatarUpload.ts:46, 56, 63, 77, 84, 128, 138, 145` | `profiles` read/update `avatar_url`; **storage bucket `avatars`** remove/upload/getPublicUrl | Imports the missing `@/components/UserProvider` |
| D12 | `components/onboarding/PluginsStep.tsx:29-33` | Read `plugin_connections` by `user_id` | Imports the missing `@/components/UserProvider`, `@/lib/plugins/pluginList` and `@/components/settings/PluginCard` |
| D13 | `components/onboarding/RoleStep.tsx:85-91` | Update `profiles.role` | Imports the missing `@/components/UserProvider` |
| — | `lib/services/AuditTrailService.ts:264, 350, 395, 435` | `query`, `exportUserData`, `anonymizeUserData`, `applyRetentionPolicy` on `audit_trail` (including a **delete**) | No caller in the marketing repo. Only `log`/`flush` are reached, via D7 |
| — | `MAIN_APP_SESSION_HANDLER.tsx:28` | `setSession` from URL-fragment tokens | Snippet at the repo root for the main app. It documents the **retired** fragment handoff that `lib/authHandoff.ts:1-26` explains was removed as unsafe. Publishing it in a public repo invites someone to bring it back. Recommend deleting it |
| — | `app/onboarding/prompt-ideas/page.tsx:51`, `:106` | `fetch('/api/onboarding/get-allocation')`, `fetch('/api/onboarding/generate-prompt-ideas')` | **Broken, not dead.** The page can still be reached at `/onboarding/prompt-ideas`, but those routes exist only in the main app (`neuronforge/app/api/onboarding/*`). Relative URLs hit the marketing origin and 404. Recommend deleting the page |
| — | `components/marketing/home/DayDemoDialog.tsx:108` | — | False positive: the keyword match is `Array.from(...)`. No data access |
| — | `lib/supabaseServer.ts:3` | — | The comment says the file is "imported by client components via repositories", but marketing has no repositories. The comment is stale |

---

## 4. Answer: does marketing read or write the DB?

**Yes, both.** Most of it is already switched off in production, and most of the code is dead.

| Kind | Live in production today | Live only where a service-role key exists (staging/preview, if set) | Dead |
|---|---|---|---|
| **Browser-side reads** (RLS is the only guard) | D1 `profiles` (auth callback), D3 `profiles` (broken page) | — | D9-D13 |
| **Browser-side writes** (RLS is the only guard) | **D2 `profiles` insert with a browser-chosen `role`** | — | D9, D10, D11 (`profiles` and the `avatars` bucket), D13 |
| **Server-side reads** | — | D4 `profiles`, D6 `newsletter_subscribers`; A12 `listUsers` | D8 |
| **Server-side writes** | — | D5 `contact_messages`, D6 `newsletter_subscribers`, D7 `audit_trail`; **A13 `auth.admin.deleteUser`** | `AuditTrailService` delete/anonymize |

Taken together:

- In **production**, the only live data access is one browser-side read and one browser-side write, both on `profiles` in `/auth/callback`. Everything else in production is Supabase Auth.
- Every **server-side** touch uses the service-role key, so every one of them is already off in production. K1 gives a clean 503 for D5, D6 and D7. A12/D4 and A13 crash with a 500 instead.
- The marketing repo follows **none** of the main app's rules: there are no repositories, no Zod, no Pino (every file uses `console.*`), no rate limiting and no `correlationId`.

---

## 5. Security findings today (need SA/DO check)

None of these has been confirmed against the live database or the Vercel configuration. They are flagged for SA/DO to verify, not stated as fact.

| ID | Finding | Where | Exposure | Needs |
|---|---|---|---|---|
| S1 | **Audit forgery.** `/api/audit/log` is unauthenticated. It takes the user id from the `x-user-id` request header and accepts any `action`, `entityType`, `severity` and `details`. Anyone can write rows to the **shared** `audit_trail` attributed to any user. It also batches with `setInterval` (`AuditTrailService.ts:245-249`), so rows can be lost when the serverless instance freezes. For comparison, the main app's `/api/audit/log` takes identity from the session only and refuses anonymous writes (`neuronforge/app/api/audit/log/route.ts:3-5`). | `app/api/audit/log/route.ts:22-65` | Off in prod (503). **Live on any marketing deployment that holds the key.** | DO: which marketing Vercel projects/environments hold `SUPABASE_SERVICE_ROLE_KEY` |
| S2 | **Mass account deletion.** The cron route deletes **every** auth user older than 24 h whose `user_metadata.onboarding_completed` is not `true`. That metadata is set only by marketing sign-up (`signup/page.tsx:211`) and the dead wizard. Accounts created through the main app's invite or Google paths may never carry it, and the login page says the flag is "a copy that nothing keeps in step" (`login/page.tsx:168-172`). `user_metadata` can also be written by the user. `listUsers()` returns only the first page. The route's comment says `vercel.json` schedules it, but **the repo has no `vercel.json`**. | `app/api/auth/cleanup-incomplete/route.ts:47-97` | Off in prod (500). Dangerous wherever `CRON_SECRET` and the service key are both set. | DO: is a cron configured on any marketing project, and is `CRON_SECRET` set anywhere? SA: delete the route |
| S3 | **Email enumeration.** An unauthenticated, unthrottled endpoint answers "does this email have an account, and has it finished onboarding?". It is also wrong above the first page of `listUsers`. | `app/api/check-user-status/route.ts:7-83` | Off in prod (500). Live wherever the key and `SUPABASE_URL` are set. | SA: drop it or replace it (Q6) |
| S4 | **Browser-chosen profile role.** `/auth/callback` inserts the `profiles` row from the browser with `role: 'user'`. The repo is public and the anon key is public, so a caller can send any `role` value. Whether the profiles INSERT policy and the existing role guard block a self-chosen role **on INSERT** (not only on UPDATE) cannot be verified from code. The same question applies to every other column the insert sets. | `app/auth/callback/page.tsx:84-98` | **Live in prod** (OAuth is off, but email-confirmation links land here) | SA/DO: read the `profiles` INSERT policy and the role-guard trigger |
| S5 | **Public sign-up may bypass invite-only.** Marketing calls `supabase.auth.signUp` directly with the anon key. If the platform's sign-up is meant to be invite-only, whether that holds depends on the Supabase Auth "allow new sign-ups" setting and any auth hook, not on code. | `app/(marketing)/signup/page.tsx:205` | Live in prod if sign-up is open | SA/DO: confirm the Auth setting matches the intended sign-up policy |
| S6 | **Main-app footer routes are not up to standard in this checkout.** The main app's `/api/contact` builds a service-role client at module load and has no Zod and no rate limit. `/api/newsletter/subscribe` has no Zod, no repository and uses `console.*`. Memory says the contact route was fixed in #706, so the local checkout is probably stale. | `neuronforge/app/api/contact/route.ts:11-14`, `neuronforge/app/api/newsletter/subscribe/route.ts` | Affects the recommendation, not marketing today | SA: confirm their state on `origin/main` before marketing points at them |

---

## 6. Options compared

### A. Repositories inside the marketing repo (copy the main app pattern)

### B. Main app exposes API routes; marketing calls them (marketing keeps only Supabase Auth)

### C. Hybrid: marketing keeps browser reads of the user's own `profiles` row under RLS; writes go through main-app APIs

| Criterion | A. Repos in marketing | B. Main-app APIs | C. Hybrid (own-row reads in browser) |
|---|---|---|---|
| **Fit with "no service role in marketing prod"** | **Fails** for every anonymous feature. Contact, newsletter and audit have no user session, so a repository there needs either the service-role key (ruled out) or anon-key INSERT grants on `contact_messages`, `newsletter_subscribers` and `audit_trail`. That reverses the DB-exposure lockdown. | **Fits fully.** Marketing needs no key beyond the anon key. Every privileged write runs where the key already lives. | Fits, because reads use the session. |
| **Security: public repo** | Table names, columns, business rules and validation are published. Repositories add no security in a browser: the rules can be bypassed by calling PostgREST directly with the public anon key. | Only route URLs and request shapes are public. Rules are enforced server-side in a private repo. | Exposes only the read shape of `profiles`. |
| **Security: RLS reliance and cross-tenant risk** | Browser-side repositories mean RLS is the **only** guard. `.eq('user_id')` in a browser is a convenience, not a control. Server-side repositories need the service role, where (per CLAUDE.md) a `.eq('user_id')` alone does not stop cross-tenant writes. | Identity comes from a verified token on the server (the handoff pattern). Anonymous routes are rate-limited and Zod-validated. RLS becomes defence in depth, not the only line. | Reads still rely on RLS alone. That is acceptable only for the caller's own row, and it still needs SA/DO to verify the SELECT policy. |
| **Duplication** | High. Marketing would need its own repositories, Zod schemas, Pino logger, audit service, rate limiter and tests. **None of the main app's CI guards run in the marketing repo**, so these copies would drift: the audit service copy has already drifted (S1). | None. The main app already has `/api/contact`, `/api/newsletter/subscribe`, `/api/audit/log` and `/api/auth/handoff`, and the marketing routes are copies of them. | Small: one read helper. |
| **Operational cost** | Low runtime cost, but schema changes in the main app silently break marketing (it already has `42703` fallbacks: `useOnboarding.ts:91, 301`). Two codebases to migrate. | CORS must be pinned to `marketingOrigin()`, as `/api/auth/handoff` already does. A cold app adds latency, which `authHandoff.ts:36` already handles by retrying. **Deploy coupling:** marketing depends on the main app being up, but sign-in already does. No cookie sharing is needed: anonymous routes need none, and session routes take a Bearer token as the handoff does. | Same as B, plus the RLS question. |
| **Effort** | High | Low. Mostly deleting marketing code, plus CORS and hardening on main-app routes | Low |

---

## 7. Recommendation

**Option B, drawn as one hard line:**

> **Marketing may call Supabase Auth from the browser with the anon key, and the main app's HTTP API. It may not touch tables, storage or RPCs, and it may not hold or reference any server-side Supabase key.**

In practice B and C are the same, because the only own-row reads marketing makes (D1, D3) **are not needed**:

- D1/D2 decide whether to create a profile. That job belongs to the main app, which already decides where a user goes on arrival (`/onboarding-chat` reads `business_profiles`; see `login/page.tsx:156-173`). The main app should make sure the profile row exists server-side when the handoff is redeemed. Marketing then has no reason to read `profiles`.
- D3 sits on a broken page that should be deleted.

So there is no hybrid line left to draw. Allowing "own-row reads in the browser" would only add an RLS dependency for nothing.

**Reasons:**

1. **Only B can turn the Q-M2 features back on without breaking the ruling.** Contact, newsletter and audit have no user session, so they need a privileged writer. Under the ruling, that writer can only be the main app.
2. **Most of the work is already done.** The main app already has the four endpoints, and `/api/auth/handoff` is a working example of a cross-origin call with a verified Bearer token and pinned CORS.
3. **The rules hold where they are enforced.** Repositories, Zod, Pino, non-blocking audit, rate limits and the CI guards all live in the main repo. A copy in a public repo with `ignoreBuildErrors: true` would drift, and S1 shows it already has.
4. **It closes S1-S4 by deletion rather than by hardening.**

**Housekeeping in marketing that follows from this** (small, deletion only):

- Delete `app/api/{audit,auth/cleanup-incomplete,check-user-status,contact,newsletter}`.
- Delete `lib/services/AuditTrailService.ts`, `lib/audit/*`, `lib/supabaseServer.ts` and `MAIN_APP_SESSION_HANDLER.tsx`.
- Delete the dead `components/onboarding/*` (keep `PromptIdeaCard` only if something live uses it) and `app/onboarding/prompt-ideas`.
- Remove the `profiles` select and insert from `app/auth/callback/page.tsx`.
- Remove `SUPABASE_SERVICE_ROLE_KEY` and the Gmail variables from `.env.local.example`.
- Optionally add a cheap guard (Q8) so the line stays drawn.

---

## 8. Main-app endpoints needed

| Endpoint | Purpose | Auth model | Exists? | Work needed (subject to SA) |
|---|---|---|---|---|
| `POST /api/auth/handoff` | Exchange the marketing session for a single-use app code | Session-bearing (Bearer access token, verified with Supabase); CORS pinned to `marketingOrigin()` | Yes | None. It is the template for the others |
| `POST /api/auth/handoff/redeem` (or wherever the code is redeemed) | **New duties:** (a) make sure the `profiles` row exists, server-side through a repository and never with a client-chosen `role`; (b) record `USER_LOGIN` (method and provider from the verified token) through `AuditTrailService`, non-blocking | Session-bearing (the code) | Route exists; duties are new | Replaces D1, D2 and the login audit rows (D7). **No new endpoint for marketing to call** |
| `POST /api/contact` | Contact-form message: store it, then send email | Anonymous, **rate-limited**, Zod-validated, CORS pinned to `marketingOrigin()` | Yes (verify state on `origin/main`, S6) | CORS, plus repository for `contact_messages` if not already done |
| `POST /api/newsletter/subscribe` | AgentsPilot footer newsletter (`newsletter_subscribers`) | Anonymous, **rate-limited**, Zod-validated, CORS pinned | Yes, below standard in this checkout (S6) | Zod, rate limit, repository, Pino, CORS. Consider double opt-in, as `/api/public/newsletter/subscribe` already does for businesses |
| *(none)* for failed logins | `USER_LOGIN_FAILED` | — | — | Do **not** take anonymous audit writes from a public browser (the main app's FR-22 forbids it). Source failed logins from Supabase Auth's own logs instead (Q2) |
| *(none)* for the email-exists check | Sign-up UX hint | — | — | Recommend dropping it (Q6). `signUp` already tells an existing address apart by returning an empty `identities` array (`signup/page.tsx:277-279`), and a generic message avoids enumeration |
| *(none)* for incomplete-onboarding cleanup | Delete abandoned accounts | — | — | Delete it from marketing. If the business wants it at all, it becomes a separate main-app requirement keyed on `business_profiles.onboarding_completed`, not on `user_metadata` |

---

## 9. What moves for each Q-M2 feature

| Q-M2 feature (OFF in prod) | To turn it back on |
|---|---|
| **Contact form** | The marketing UI posts straight to `${NEXT_PUBLIC_MAIN_APP_URL}/api/contact`. The marketing route is deleted. Main app: CORS plus confirmation of rate limit, Zod and repository (S6). The Gmail secrets stay in the main app only. |
| **Newsletter** | Same shape, to the main app's `/api/newsletter/subscribe`, after it is brought up to standard (§8). |
| **Marketing audit rows** | Nothing is sent from marketing. `USER_LOGIN` (password and OAuth) is recorded by the main app when the handoff is redeemed, where the identity is verified. Onboarding events already happen in the main app. `USER_LOGIN_FAILED` comes from Supabase Auth logs (Q2). The marketing `/api/audit/log` and its service are deleted. |
| **Google / Microsoft sign-in** | This is Auth only, so the code stays in marketing. Prerequisites: (1) remove the browser `profiles` insert (D2) and let the main app create the profile at redeem; (2) DO: enable the providers and add the production marketing origin's `/auth/callback` to the Supabase Redirect URLs allow-list (`.env.local.example:26-29` warns that a missing entry fails silently); (3) SA: confirm OAuth sign-up respects the intended sign-up policy (S5). |

---

## 10. User Stories, Requirements, Acceptance Criteria

### User Stories

- As a platform owner, I want the public marketing site to hold no privileged database access, so that a leak or bug in a public repo cannot read or change customer data.
- As a visitor, I want the contact form and newsletter to work in production, so that I can reach AgentsPilot before I sign up.
- As an admin, I want sign-in events in the audit trail to be attributable and unforgeable, so that the trail can be trusted.

### Functional Requirements

1. FR-1: The marketing repo calls no Supabase table, storage bucket or RPC, from either the browser or the server.
2. FR-2: The marketing repo references no service-role key and creates no server-side Supabase client.
3. FR-3: Contact and newsletter submissions go to main-app endpoints that are anonymous, rate-limited, Zod-validated and CORS-pinned to the marketing origin.
4. FR-4: The main app makes sure the `profiles` row exists server-side when a handoff code is redeemed, never with a client-supplied `role`.
5. FR-5: The main app records `USER_LOGIN` when the handoff is redeemed, non-blocking, with identity taken from the verified token.
6. FR-6: The routes listed in §7 housekeeping, the dead code and `MAIN_APP_SESSION_HANDLER.tsx` are deleted from marketing.

### Non-Functional Requirements

- Performance: the contact and newsletter round-trip to the main app adds one cross-origin request. Reuse the retry approach in `authHandoff.ts:36` if the main app is cold.
- Security: no anonymous audit writes; rate limits on every anonymous endpoint; CORS is never `*`.
- Accessibility: unchanged.

### Acceptance Criteria

- [ ] A search of the marketing repo (excluding `node_modules`) finds no `.from(` on a Supabase client, no `.storage`, no `.rpc(`, and no `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] In production, the contact form and newsletter succeed through the main app, and a 6th rapid submission from one IP gets a 429 (or whatever limit SA sets).
- [ ] A cross-origin POST from an origin other than the marketing one is refused.
- [ ] Email + password sign-up followed by email confirmation creates exactly one `profiles` row, with `role` set by the server.
- [ ] A password sign-in produces one `USER_LOGIN` audit row whose `user_id` matches the token, and marketing makes no audit call.
- [ ] Google and Microsoft sign-in work in production once DO has completed the provider and redirect-allow-list steps.

## Out of Scope / Future Roadmap

- Rebuilding the incomplete-onboarding cleanup (a separate requirement, if wanted).
- Moving sign-in itself into the main app (decided: it stays on marketing).
- Marketing CMS or content data from the DB (none today).

---

## 11. Open Questions for SA

Each question comes with a suggested answer.

- [ ] **Q1. How do anonymous forms reach the main app?** Suggested: straight from the browser, with CORS pinned to `marketingOrigin()`, matching `/api/auth/handoff`. A marketing server-side proxy would mean trusting a forwarded client IP for rate limiting, or adding a shared secret, which is a new pattern. (raised by: BA | status: open)
- [ ] **Q2. Where should sign-in audit rows come from?** Suggested: `USER_LOGIN` at handoff *redeem* (redeem only succeeds once, so it means "arrived in the app"), and failed logins from Supabase Auth logs, with no browser-sourced anonymous rows. (raised by: BA | status: open)
- [ ] **Q3. Who owns profile creation?** Is there already a DB trigger that creates `profiles` on `auth.users` insert? If there is, D1/D2 can be deleted outright. If not, put it at redeem (FR-4). (raised by: BA | status: open)
- [ ] **Q4. Does the `profiles` INSERT policy and role guard stop a browser-chosen `role` on insert (S4)?** This matters until D2 is removed. If it does not, removing D2 becomes urgent rather than housekeeping. (raised by: BA | status: needs SA/DO check)
- [ ] **Q5. Does any marketing environment hold the service-role key or `CRON_SECRET`, and is a cron configured (S1, S2)?** Suggested: delete `cleanup-incomplete` and `audit/log` from marketing regardless, and have DO remove the key from every marketing environment, not only production. (raised by: BA | status: needs DO check)
- [ ] **Q6. What replaces the email-exists check (S3)?** Suggested: drop it and use the `identities`-based detection plus a generic "if this address has an account, check your email" message. (raised by: BA | status: open)
- [ ] **Q7. Does public `signUp` from marketing match the intended sign-up policy (S5), and does turning on OAuth sign-up change it?** (raised by: BA | status: needs SA/DO check)
- [ ] **Q8. Should marketing add a guard to keep the line?** Suggested: a lint rule or a one-line grep in the marketing repo's existing build or lint step that fails on `.from(` / `.rpc(` / `.storage` / `SUPABASE_SERVICE_ROLE_KEY` outside `node_modules`. It costs no measurable CI time. (raised by: BA | status: open)
- [ ] **Q9. Are the main-app `/api/contact` and `/api/newsletter/subscribe` up to standard on `origin/main` (S6)?** The answer sets how much main-app work §9 needs. (raised by: BA | status: open)

---

## 12. Notes on Integration Points

| System | Effect |
|---|---|
| Supabase Auth (shared project) | Unchanged for marketing. DO: provider settings and the Redirect URLs allow-list for OAuth |
| `profiles` | Marketing stops reading and writing it. The main app makes sure the row exists at redeem |
| `audit_trail` | Marketing stops writing. The main app writes `USER_LOGIN` at redeem |
| `contact_messages`, `newsletter_subscribers` | Written only by main-app routes |
| `auth_handoff_codes` | Unchanged |
| Main-app routes | `/api/auth/handoff`, `/api/auth/handoff/redeem`, `/api/contact`, `/api/newsletter/subscribe` (CORS and hardening) |
| Vercel (marketing projects) | Remove `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `SUPABASE_URL` and Gmail variables from every environment (DO) |

---

## SA Review

**Reviewed by SA — 2026-12-08**
**Status:** ✅ Approved with corrections (below). Option B is adopted. FR-4 is dropped, the acceptance criteria are amended, and the slices in §SA.6 replace §7 "Housekeeping".

**What was read:** the marketing repo on `fix/service-role-optional` at `db044bf` (K1); the main app at `origin/main` `cd1fefe0`, not the working tree. No live database or Vercel read: no tool for either was available to this review, so every live-state claim below is either cited from a migration header or listed as a DO check.

### SA.1 Inventory: verified, with corrections

The inventory is accurate. A repo-wide search (`.from('`, `.rpc(`, `.storage`, `SERVICE_ROLE`, `createClient`, `auth.admin`, excluding `node_modules`/`.next`) found nothing outside §1–§3. Corrections:

| # | BA statement | Correction |
|---|---|---|
| 1 | D2 is "Live" and S4 "cannot be verified from code" | **The insert branch is unreachable.** `create_user_settings_trigger` (`AFTER INSERT ON auth.users`) inserts `public.profiles (id)` inside the signup transaction (main app `supabase/migrations/20261003_codify_create_user_settings_trigger.sql:94`, `:115-116`). It has no `ON CONFLICT`, so a user without a profile row cannot exist. The header says this was read from production on 2026-09-20. In `callback/page.tsx:82` `existingProfile` is therefore always truthy. The main app removed its own copy of this fallback in PR #70 for exactly this reason (same header, lines 9-15). D1 (the select) is live; D2 is dead in practice |
| 2 | S4: "whether the role guard blocks a self-chosen role on INSERT" is unknown | **It does.** `profiles_role_privilege_guard` is `BEFORE INSERT OR UPDATE OF role` (`20261002_profiles_role_privilege_guard.sql:359-362`). For any caller other than `service_role`/`postgres`/`supabase_admin`/`supabase_auth_admin` it nulls privileged values (`:345`). Nothing authorizes on `profiles.role` anyway: admin is `admin_users` |
| 3 | A13: "throws, then 500 (no K1 gate)" | Without `CRON_SECRET` it returns 500 at `cleanup-incomplete/route.ts:16-21`, before any client is built. It reaches the key only if `CRON_SECRET` is set. The conclusion is the same |
| 4 | §1/§2 omit the **callers** of the dead-in-prod routes | Live client code still calls them, and each call fails in prod today: `/api/audit/log` from `login/page.tsx:104`, `:131` and `auth/callback/page.tsx:116-130`, and `/api/check-user-status` from `signup/page.tsx:90`, `:225`, `:284`. Signup degrades to generic messages on the 500. Deleting the routes means editing these callers in the same slice |
| 5 | Not mentioned | `auth/callback/page.tsx:45` logs the whole session object (access **and** refresh token) to the browser console, and `:66-71` logs `user_metadata`. This is the visitor's own console, so the severity is low, but it goes with D1/D2 |
| 6 | Not mentioned | Marketing's contact form sends `subject` (`Contact.tsx:55`). Both the marketing route (`route.ts:21`) and the main-app schema (`lib/validation/contactMessages.ts:22-26`, unknown keys stripped) drop it, although `contact_messages` has a `subject` column (`ContactMessagesRepository.ts:63`). A functional gap, picked up in NF-2 |
| 7 | S2/S3: framed as new findings | **The main app already deleted both routes for these exact reasons.** `cleanup-incomplete`: `lib/business-os/purge/__tests__/no-deletion-paths.guard.test.ts:66-76` ("a flag the current onboarding flow never writes, so every onboarded business was a deletion candidate … dormant only because CRON_SECRET is unset"). `check-user-status`: `app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts:41-45` ("a purpose-built account-existence oracle"). Marketing kept the copies. That settles the deletion without further debate |
| 8 | S6: main-app `/api/contact` "builds a service-role client at module load, no Zod, no rate limit" | **Stale checkout.** On `origin/main` it meets the standard; see SA.4 |

### SA.2 Option ruling

**Option B, as BA drew it.** Marketing may use Supabase **Auth** from the browser with the anon key, plus the main app's HTTP API. It may not touch any table, storage bucket or RPC, and it may not reference a server-side key.

- **A is rejected.** Every anonymous feature would need either the service-role key (ruled out) or anon INSERT grants on shared tables, which would undo the DB-exposure lockdown. A browser-side repository is not a control: anyone can call PostgREST directly with the public anon key. With no CI in the marketing repo (no `.github/workflows`), `ignoreBuildErrors` and `ignoreDuringBuilds` both set (`next.config.mjs:21`, `:26`), and the repo public, copies of our standards there would drift. The audit service already has.
- **C collapses into B.** With D1/D2 gone (SA.1 #1) and D3 deleted with its broken page, no own-row read remains to justify an RLS-only path.

### SA.3 Rulings on Q1–Q9

| Q | Ruling | Differs from BA? |
|---|---|---|
| Q1 | **Direct from the browser** to `${NEXT_PUBLIC_MAIN_APP_URL}`, with no marketing proxy. `rateLimit()` keys on the first `x-forwarded-for` entry (`lib/security/rateLimit.ts`, `callerKey`). Behind a proxy, every visitor would share one marketing egress bucket. **CORS is not a security control** for an anonymous form: curl ignores it. It only lets the marketing page read the response and pass the JSON preflight. The controls are Zod plus the rate limit. Add the handoff's server-side Origin check too (403 when an `Origin` header is present and is not `marketingOrigin()`, `handoff/route.ts:60-64`), which stops drive-by posting from other websites | Agree, with this framing added |
| Q2 | `USER_LOGIN` is written **server-side at redeem** (`handoff/redeem/route.ts`, after `:91`), non-blocking, with the identity taken from the claimed code. It is never browser-sourced. Record it as `method: 'handoff'` and put the account's `app_metadata.provider` into details **as the account's provider, not this sign-in's method**. Redeem never sees the access token, so it cannot know whether this sign-in used a password or OAuth, and must not claim to. `USER_LOGIN_FAILED`: GoTrue's own auth logs are the record, and nothing is written to `audit_trail`. No build work | Agree, but the method must not be inferred |
| Q3 | **Answered: the trigger exists** (SA.1 #1). Delete D1/D2 outright. **FR-4 is dropped**, so redeem gets no profile duty. DO confirms the trigger exists on the production project (SA.5 D-2) | **Yes**: no redeem profile write |
| Q4 | **Yes, the guard covers INSERT** (SA.1 #2), and D2 cannot run. Removing D2 is housekeeping plus Rule 1 parity, not urgent. DO still reads the `profiles` INSERT policy's `WITH CHECK`, for the record | Downgraded |
| Q5 | Agree. One addition: **DO can close S1–S3 on every marketing environment today, with no code**, by removing `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET`. K1 turns D5–D7 into 503s, and `check-user-status`/`cleanup-incomplete` fail closed with a 500 when the key or secret is missing. Do this before MK-1, not after | Agree, reordered |
| Q6 | Drop it. Use **one** message for every "already registered / confirmation pending" outcome. To be accurate: this is UX hygiene, not closure. GoTrue's `signUp` response itself still separates an existing address (empty `identities`), and anyone can call it with the anon key. That residual is inherent to Supabase and is accepted | Agree, with the residual stated |
| Q7 | **No, it does not match.** Invite-only is not enforced at GoTrue: invite Slice 4 ("close open signup") is parked, and its master doc says signup is "**not closed** today (AB-13)" and that closing it is "required before launch" (`BUSINESS_OS_INVITE_SIGNUP_REQUIREMENT.md:58`, `:539`). Turning on OAuth adds a second self-serve account-creation path. **Barak must decide before marketing production goes live** (SA.5 S5). Marketing code cannot fix this: the anon key can call GoTrue `/signup` directly | **Yes**: escalated |
| Q8 | **Yes, as an npm `prebuild` script** (a Node script, not ESLint: lint is skipped at build). Vercel runs it on every build, so it needs no CI and adds no measurable time. It fails on `.rpc(`, `.storage`, `SERVICE_ROLE`, `auth.admin`, and `.from(` on a Supabase client (exclude `Array.from`). Its messages must be neutral, because the repo is public | Agree, mechanism specified |
| Q9 | **Contact: fit, apart from CORS/Origin and `subject`. Newsletter: not fit**, and it is live and anonymous on the main app today (SA.4) | Newsletter promoted to a security slice |

### SA.4 Are the main-app endpoints fit for marketing to call as they are? (`origin/main`)

| Endpoint | Zod | Rate limit | CORS / Origin | Auth model | Repository | Pino | Verdict |
|---|---|---|---|---|---|---|---|
| `POST /api/contact` | ✅ `contactFormBodySchema` | ✅ `RATE_LIMITS.create` (10 per 15 min per IP), counted before the body is read | ❌ no `OPTIONS`, no Origin check, so a JSON POST from marketing fails preflight | Anonymous; notifies our own inbox only (`:91-100`), so it is not a relay | ✅ `ContactMessagesRepository` | ✅ + `correlationId` | **Fit after NF-2** (CORS/Origin, optional `subject`) |
| `POST /api/newsletter/subscribe` | ❌ regex only (`:13-28`) | ❌ none | ❌ none | Anonymous | ❌ direct `createServerSupabaseClient()` (`:30`), Rule 1 | ❌ `console.*` ×3, `error: any` (`:92`) | **Not fit.** Beyond the standards gaps: (a) **an anonymous caller can re-subscribe someone who unsubscribed** (`:45-63`), a consent problem; (b) the `409 already subscribed` answer (`:40-44`) enumerates the list; (c) the `.single()` read error is discarded (`:33-37`), so a failed read falls through to an insert. **This is live on the main app now, whatever marketing does**, so its fix (NF-1) does not wait for 2027-01-15 |
| `POST /api/audit/log` | ✅ (shared handler) | — | ❌ | **Cookie session only** (`lib/audit/clientAuditWrite.ts:69`, `getUser()`), and marketing has no main-app cookie | — | ✅ | **Not callable by marketing, correctly.** Do not add a Bearer path; use redeem (Q2) |
| `POST /api/auth/handoff` | n/a (body unread) | ❌ none (token required, so low risk) | ✅ pinned, `Vary: Origin` | Bearer, verified with GoTrue | ❌ direct `supabaseServer` (`:94`) | ✅ | Fit. The direct DB call is existing Rule 1 debt, logged rather than blocking |
| `POST /api/auth/handoff/redeem` | ✅ | ❌ (uuid codes, so low risk) | Same origin | Single-use code | ❌ direct `supabaseServer` (`:52`, `:68`, `:81`) | ✅ | NF-3 adds only a non-blocking audit call and no new DB access, so the existing debt does not block NF-3 |

**`marketingOrigin()` is one value** (`lib/utils/origins.ts:364-370`, `NEXT_PUBLIC_MARKETING_URL`). When production marketing gets a custom domain, DO must redirect apex↔www to a single canonical host. Otherwise CORS fails on the other host. Per-branch marketing preview URLs will fail CORS; that is accepted.

**Out of scope, for TL:** nine `app/api/v6/*` routes send `Access-Control-Allow-Origin: '*'` (for example `v6/compile-workflow/route.ts:215`). This is unrelated to marketing; record it as its own item.

### SA.5 Severity of S1–S6

| ID | Severity | Live where | Basis |
|---|---|---|---|
| S1 audit forgery | **Medium.** It becomes **High** on any marketing environment that holds the key | Not in prod (503). Any staging/preview marketing env with the key and its database | Unauthenticated writes of arbitrary rows to the shared `audit_trail`, attributed to any user id (`route.ts:22`, `:54-65`) |
| S2 mass account deletion | **High impact, low likelihood (latent).** Irreversible | Wherever `CRON_SECRET` and the key coexist on a marketing env. No `vercel.json`, but anyone holding the secret can call it | The flag is not maintained, so effectively every account older than 24 h qualifies, 50 per call (first page of `listUsers`). The main app deleted its copy for this reason |
| S3 email enumeration | **Medium (latent)** | Wherever the key and `SUPABASE_URL` are set | Unauthenticated, unthrottled existence oracle. Residual GoTrue enumeration is accepted (Q6) |
| S4 browser-chosen role | **Low** (downgraded) | The code is reachable, the insert is not | The trigger guarantees the row exists, and the guard covers INSERT (SA.1 #1-#2) |
| S5 open signup vs invite-only | **High. Live in prod now, and made public by the marketing go-live** | Production Supabase Auth | A known parked launch prerequisite (invite Slice 4). **Decision for Barak**, not a marketing code change |
| S6 main-app footer routes | **Contact: none** (fixed on main). **Newsletter: Medium, live** | Main app, production | See SA.4. The newsletter fix is NF-1 |

**DO checks (read-only, owed before MK-1 merges; run under `env-change-protocol`):**

- **D-1** Every marketing Vercel project and environment (staging, preview, production): is `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`, `CRON_SECRET` or `GMAIL_*` set? Is a cron configured in the project settings? Remove all of them now (Q5). The probe: `POST /api/audit/log` answers 503 on each host.
- **D-2** Production Supabase project: (a) `create_user_settings_trigger` exists on `auth.users`; (b) `profiles_role_privilege_guard` exists on `profiles`; (c) the `profiles` INSERT policy's `WITH CHECK` is `id = auth.uid()` (read `polqual`/`polwithcheck` and `polroles`, not policy names); (d) `contact_messages`, `newsletter_subscribers` and `audit_trail` have no INSERT/UPDATE policy or grant reachable by `anon`/`authenticated`; (e) the Auth "Allow new users to sign up" setting, plus any before-user-created hook (S5/Q7).

### SA.6 Slices

Marketing-repo commit messages, PR text and guard messages must stay **neutral** ("remove unused server routes", "remove unused onboarding code"). Nothing describing a weakness goes into the public repo.

| # | Repo | Slice | Security fix that does not wait for 2027-01-15? | Depends on |
|---|---|---|---|---|
| **D-1** | Vercel (DO) | Remove the service key, `CRON_SECRET`, `SUPABASE_URL` and `GMAIL_*` from **every** marketing environment; confirm no cron. No code | **Yes, first** | K1 deployed on that env (otherwise D5-D7 return 500, not 503; still safe) |
| **D-2** | Supabase prod (DO, read-only) | The checks in SA.5 | **Yes** | — |
| **S5-decision** | Barak | Un-park invite Slice 4 before marketing prod go-live, or explicitly accept open signup at soft launch | **Yes, before go-live** | D-2(e) |
| **MK-1** | marketing | Delete `app/api/{audit,auth/cleanup-incomplete,check-user-status,contact,newsletter}`, `lib/services/AuditTrailService.ts`, `lib/audit/*`, `lib/supabaseServer.ts`. Remove the `/api/audit/log` calls (`login:104`, `:131`; `callback:116-130`) and the `/api/check-user-status` calls (`signup:90`, `:225`, `:284`), using the single message from Q6. Contact and newsletter forms show a graceful "not available yet" state, not a 404 parse error. Strip the server variables from `.env.local.example` | **Yes** (removes S1-S3 from the codebase) | K1 (#3) merged |
| **MK-2** | marketing | Remove D1/D2 and the session/metadata console logs from `auth/callback/page.tsx`. Delete all of `components/onboarding/` (only the deleted page uses `PromptIdeaCard`), `app/onboarding/prompt-ideas`, `MAIN_APP_SESSION_HANDLER.tsx`, and any root `.md` describing the retired fragment handoff or service-role setup. Add the `prebuild` guard (Q8), which must be last so it passes | Yes (S4 parity; small) | MK-1 |
| **NF-1** | main app | Bring `/api/newsletter/subscribe` up to standard with the `new-api-route` and `new-repository` skills: Zod (trim, lower-case, `.email()`, max 254), `rateLimit(..., RATE_LIMITS.create)` before the body is read, a `NewsletterSubscribersRepository`, Pino + `correlationId`, the standard error format. **The same success answer for new, existing and inactive addresses. An inactive row is not reactivated by an anonymous request** (double opt-in, reusing `beginDoubleOptIn`, is a later product choice). Tests: happy path, invalid input, 429, and no reactivation | **Yes** (live on main app) | — |
| **NF-2** | main app | Extract the handoff's `corsHeaders`/Origin check into one shared helper (behaviour-identical for handoff). Apply it to `/api/contact` and `/api/newsletter/subscribe`: an `OPTIONS` handler, plus 403 on a present but mismatched `Origin`. Add optional `subject` (max 200) to the contact schema and repository insert. SA approves the shared helper here as the pattern for any marketing-callable route (Rule 7) | No, Q-M2 track | NF-1 |
| **NF-3** | main app | `USER_LOGIN` at redeem: non-blocking `AuditTrailService` call with the WC-7 flush, per the `new-api-route` skill; identity from the claimed code; details `{ method: 'handoff', accountProvider }`; only on success. The test asserts no row is written on refuse | No, Q-M2 track | — |
| **MK-3** | marketing | Point the contact and newsletter forms at `${mainAppUrl()}/api/contact` and `/api/newsletter/subscribe`; handle 429 and 403 copy | No, Q-M2 track | NF-1, NF-2 deployed; D-1 |
| **D-3** | Supabase / Vercel (DO) | OAuth providers and the production marketing `/auth/callback` in the redirect allow-list (existing Q-M2 item) | No, Q-M2 track | S5-decision, MK-2 |
| **MK-4..MK-8, L-1, D-4** | marketing / Barak / DO | Privacy Policy and Terms of Service pages at `/privacy` and `/terms`; scoped separately in [MARKETING_LEGAL_PAGES_REQUIREMENT.md](/docs/requirements/MARKETING_LEGAL_PAGES_REQUIREMENT.md) (SA approved with conditions 2026-12-12: MK-5 folded into MK-4, MK-7 into MK-6, MK-8 deferred). Not a DB-access slice; listed here so the marketing MK-series has one index. MK-4 fixes six live 404 links and ships before the legal text (L-1) exists | MK-4: fixes a live 404 now | See that doc |

### SA.7 Amendments to §10

- **FR-4: dropped** (Q3). Replacement: "Marketing makes no `profiles` call. The row comes from the `auth.users` trigger."
- **FR-5:** add "method recorded as `handoff`; the sign-in method is not inferred" (Q2).
- **New FR-7:** the main-app newsletter route does not reactivate an inactive subscription from an anonymous request, and answers identically for new and existing addresses.
- **AC "6th rapid submission gets a 429"** becomes: the **11th** submission from one IP within 15 minutes gets a 429 (`RATE_LIMITS.create`).
- **AC "exactly one `profiles` row, with `role` set by the server"** becomes: exactly one `profiles` row, created by the trigger, and marketing issues no `profiles` request (verified in the browser network tab).
- **AC "a cross-origin POST from another origin is refused"** becomes: a POST carrying a non-marketing `Origin` gets a 403. A request with no `Origin` header (a non-browser caller) is limited by rate, not refused. This is by design.

### Approval
[x] Scoping approved: proceed to workplans per SA.6. D-1, D-2, NF-1, MK-1 and the S5 decision are not deferred to 2027-01-15.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | Created | BA scoping of marketing DB access; inventory, findings S1-S6, Option B recommendation, open questions Q1-Q9 for SA |
| 2026-12-08 | SA Review | Option B approved; inventory corrections (D2 unreachable via auth.users trigger, guard covers INSERT, main-app contact on standard, newsletter not); Q1-Q9 ruled (FR-4 dropped, S5 escalated); S1-S6 severities; slices D-1..D-3, MK-1..MK-3, NF-1..NF-3 |
| 2026-12-12 | Legal pages added to scope | Pointer row in SA.6 to MARKETING_LEGAL_PAGES_REQUIREMENT.md (MK-4..MK-8, L-1, D-4) at Barak's request |
