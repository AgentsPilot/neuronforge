# Requirement: Marketing Site Privacy Policy and Terms of Service Pages

> **Last Updated**: 2026-12-12

**Created by:** BA
**Date:** 2026-12-12
**Status:** SA reviewed 2026-12-12: approved with conditions (see [SA Review](#sa-review)). Q-L6 is still pending Barak.

## Overview

`https://agentspilot.ai/privacy` and `https://agentspilot.ai/terms` return 404 today. They are the marketing app's own Next.js 404 pages, since the DNS switch on 2026-12-11. No archived copy exists, and neither repo has ever had these pages in git history. Six hardcoded links point at these two pages, including the consent line on sign-up. This document scopes building the two pages in the marketing project (`AgentsPilot/agentspilot-marketing`, a **public** repo). **The legal text is out of scope.** Barak or a lawyer will supply it, and it blocks *publishing* the policies, not *building* the pages. This document contains no legal wording.

**Why it matters for launch:** the production Google OAuth consent screen (a new Google Cloud project, published but unverified) needs a privacy policy URL and a terms URL on a verified domain, and Google verification checks that the pages are live. Stripe account setup asks for the same URLs. Google/Microsoft sign-in is OFF at soft launch (Q-M2, follow-up 2027-01-15), so these pages gate turning OAuth back on. The dead consent links on sign-up are a problem **now**.

**Not this:** the main app's per-business client privacy notices (`/site/[subdomain]/privacy`, `/c/[userCode]/privacy`, `lib/consent/privacyPolicy.ts`) are a **business's** notice to **its** clients. They are unrelated and unchanged. The pages in this document are **AgentsPilot's** own notice and terms, addressed to the businesses that use the platform and to site visitors.

**Scope of the read:** the facts about the six links and the env override were verified on marketing `origin/main` (2026-12-12). This BA's own reads (analytics, sitemap, middleware, dependencies) came from the local marketing checkout on `fix/service-role-optional`; the main session then confirmed each of them on marketing `origin/main` (2026-12-12): no `middleware.ts`, no `app/sitemap.*` / `app/robots.*` / `public/robots.txt`, no analytics, tracking or Markdown dependency, no third-party `<Script>`, fonts self-hosted via `next/font`.

## Table of Contents

1. [User Stories](#1-user-stories)
2. [Functional Requirements](#2-functional-requirements)
3. [Placeholder behaviour before the text arrives](#3-placeholder-behaviour-before-the-text-arrives)
4. [Non-Functional Requirements](#4-non-functional-requirements)
5. [Content checklist for the text owner](#5-content-checklist-for-the-text-owner)
6. [Acceptance Criteria](#6-acceptance-criteria)
7. [Slices](#7-slices)
8. [Out of Scope](#8-out-of-scope)
9. [Open Questions for SA](#9-open-questions-for-sa)
10. [Notes on Integration Points](#10-notes-on-integration-points)
11. [SA Review](#sa-review)

---

## 1. User Stories

- As a **visitor**, I want the footer's Privacy Policy and Terms of Service links to open a readable page, so that I can find out how AgentsPilot handles my data before I engage.
- As a **person signing up**, I want the "By creating an account, you agree to our Terms of Service and Privacy Policy" links to open the documents I am agreeing to, so that my agreement is informed rather than blind.
- As a **person signing in**, I want the same links on the login page to work, so that I can re-read what I agreed to.
- As a **Google OAuth verification reviewer**, I want live privacy and terms URLs on the verified domain that describe how Google user data is used, so that I can approve the consent screen.
- As a **Stripe onboarding reviewer**, I want public privacy and terms URLs, so that the account can be activated.
- As **Barak / the lawyer** (text owner), I want to update the text and its date without a code change to page layout, so that a wording change is a small, reviewable edit.

---

## 2. Functional Requirements

| # | Requirement |
|---|---|
| FR-1 | Two public routes in the marketing app: `/privacy` and `/terms`, served at `https://agentspilot.ai/privacy` and `https://agentspilot.ai/terms`. These are the canonical addresses. |
| FR-2 | Both routes are reachable **without sign-in**, return HTTP 200, and render inside the marketing layout (header and footer). *(No `middleware.ts` exists today, so all marketing routes are public. Confirmed on origin/main.)* |
| FR-3 | **Text storage (recommendation, SA decides, Q-L1):** one Markdown file per document in the marketing repo (e.g. `content/legal/privacy.md`, `content/legal/terms.md`), rendered at build time into static HTML. Front matter carries `lastUpdated` and `effectiveDate`. Reasons: the text owner's change is a plain-text diff with no TSX; git history is the version record; the page is static and has no runtime dependency. Rendering Markdown needs a dependency that `package.json` does not have today *(local)*, which makes it a new pattern (Rule 7). Alternatives for SA: TSX/JSX text (no dependency, but every wording change needs a developer), or MDX. |
| FR-4 | Each page shows a visible **"Last updated: <date>"** line at the top, taken from the stored date and not from the build date. |
| FR-5 | **Effective date and versioning:** each page shows its effective date when it differs from the last-updated date. Previous versions do not need to be public at launch: the git history of the public repo is the record. Whether past versions need a public archive is Q-L5. |
| FR-6 | **One source of truth for the links (Q-L2).** Today the six links hardcode `/privacy` and `/terms` (`app/(marketing)/layout.tsx:492, :495`; `login/page.tsx:431, :435`; `signup/page.tsx:620, :624`). A separate override, `lib/marketing/config.ts:40-41` (`NEXT_PUBLIC_PRIVACY_URL` / `NEXT_PUBLIC_TERMS_URL`, empty by default, so the link renders as plain text), is not used by those links. `content.json:586, :590` holds `{{PRIVACY_URL}}` / `{{TERMS_URL}}` placeholders. The requirement: **one** definition of the two destinations, used by all six links and by any footer rendered from `content.json`. BA does not pick between "remove the override" and "keep it as an explicit external-host override"; SA rules. Production marketing may hold only the three C-1 variables, so any option that needs `NEXT_PUBLIC_PRIVACY_URL` set in production needs a C-1 exception (Q-L3). |
| FR-7 | **Layout:** one shared legal-page layout for both documents. Readable line length, headings in the marketing type scale (Manrope/Inter), a table of contents with in-page anchors on long documents, and design tokens consistent with the marketing site. |
| FR-8 | **Print-friendly:** printing hides the site header, footer, navigation and newsletter form, keeps the title and dates, and prints black on white. |
| FR-9 | **Sitemap and robots:** once the final text is published, both pages are indexable and listed in the sitemap. **No sitemap or robots file exists today** (no `app/sitemap.*`, `app/robots.*` or `public/robots.txt`; local). Creating them is Q-L4. While the holding page is live (§3), it is `noindex`. |
| FR-10 | Each page has its own `<title>` and meta description ("Privacy Policy, AgentsPilot" and "Terms of Service, AgentsPilot"), replacing the site-wide default from `app/layout.tsx:30-39`. |
| FR-11 | Placeholder behaviour before the text arrives: see §3. |

---

## 3. Placeholder behaviour before the text arrives

The links exist and are live today. The worst outcome is a 404 behind the sign-up consent line, which is the situation now.

| Option | What a visitor sees | Effect on sign-up consent | Rework when the text arrives | Satisfies Google/Stripe? |
|---|---|---|---|---|
| **A. Holding page (recommended)** | `/privacy` and `/terms` return 200 with a short holding notice: the document is being finalised, plus a contact route. `noindex`, not in the sitemap. | The link works. The consent refers to a document that is visibly pending. | None to the links. Drop in the text file; the page switches automatically (FR-3). | No. Nothing does until the text exists, and that is not a regression. |
| B. Plain-text links | The six links become unlinked text (the `config.ts` mechanism). | No link at all. The consent refers to documents that cannot be reached. | Re-link six places, in three files. | No |
| C. Block or redirect the route | A 404/410, or a redirect to the home page. | A dead or misleading link. **This is the worst outcome.** | Remove the block. | No |

**Recommendation: A.** It removes the 404 with one change that stays permanently correct, the links never change, and publishing becomes a content drop. The **business** gap remains: the sign-up consent asks people to agree to terms that do not yet exist. A holding page does not fix that, and no page can. That is a decision for Barak (Q-L6), and it is escalated rather than settled here. The holding notice's wording is UI copy, not legal text. It must not claim any policy content (no "we never sell your data" and similar).

---

## 4. Non-Functional Requirements

- **Performance:** static at build time; no client-side fetch, no runtime dependency on the main app or Supabase.
- **Accessibility:** WCAG 2.1 AA. One `h1`, then an ordered heading structure, a skip-to-content link that works, visible focus, AA contrast in both themes, readable at 200% zoom, and descriptive link text.
- **Security:** no new environment variable in production (C-1). Commit and PR text in the public repo stays neutral (SA.6 convention).
- **SEO:** canonical URLs as in FR-1. `noindex` only while the holding page is live.

---

## 5. Content checklist for the text owner

Topics only, with no wording. For Barak or the lawyer. Evidence is given in `neuronforge` unless marked "mkt" (the marketing repo). **Unverified** means the BA could not confirm the topic from code or docs; the owner should confirm with Dev/DO before relying on it.

### 5.1 Privacy Policy

| # | Topic | Evidence |
|---|---|---|
| P-1 | Who the controller is (legal entity, contact address, any representative) | **Unverified**: the legal entity is not in the code |
| P-2 | Account and sign-in data: email, password (held by the auth provider), name; Google/Microsoft sign-in when enabled | Supabase Auth; mkt `login/page.tsx:33, :69` (OAuth), `signup/page.tsx:205`; `MARKETING_APP_DB_ACCESS_SCOPING.md` §1 |
| P-3 | Hosting and storage: database, auth and file storage provider; hosting provider; region(s) | Supabase (CLAUDE.md Tech Stack), Vercel. Region: **unverified** |
| P-4 | AI processing: user content and connected-account data are sent to third-party LLM providers to run agents and Business OS features; which providers; whether providers may retain or train on the data | `lib/ai/providers/` (OpenAI, Anthropic, Groq, Mistral, Kimi). Which are enabled in production: **unverified**. Provider retention terms: **unverified** |
| P-5 | Connected third-party accounts (plugins): what is accessed through OAuth, and why. Includes Google (Gmail, Drive, Docs, Sheets, Calendar, Analytics, Business Profile), Microsoft (Outlook, OneDrive), and others (Slack, Notion, HubSpot, Salesforce, Airtable, Dropbox, LinkedIn, Meta, WhatsApp, Discord) | `lib/plugins/definitions/*-plugin-v2.json`. Which ones are loaded in production: **unverified** (some messaging plugins are unloaded) |
| P-6 | **Google API Services User Data Policy / Limited Use disclosure**: how Google user data is used, that it is not transferred or used for ads, and so on. Google reviewers look for this topic | The Google plugins in P-5. Requirement source: Google's verification process (BA understanding; DO to confirm at submission) |
| P-7 | Web search / research: user queries sent to an external search or AI service | `chatgpt-research-plugin-v2.json` |
| P-8 | Payments: Stripe processes subscription, credit top-up and client payments; Stripe keeps its own records | `stripe-plugin-v2.json`, `payments-plugin-v2.json`; `docs/legal/ACCOUNT_DELETION_PRIVACY_PARAGRAPH.md` ("Payment providers") |
| P-9 | Email: transactional email providers (Resend, SMTP or Gmail); email the platform sends on a business's behalf to its clients | `lib/notifications/emailTransport.ts:4-8`; `lib/email/templates/*` |
| P-10 | Marketing email and consent: newsletter, unsubscribe, consent records | `newsletter_subscribers` (mkt `app/api/newsletter/subscribe`); `lib/consent/`, `MarketingConsentRepository` |
| P-11 | Contact-form messages | mkt `app/api/contact/route.ts` (OFF in prod by Q-M2; moving to the main app per MK-3) |
| P-12 | **AgentsPilot as processor:** businesses store their clients' data (CRM contacts, bookings, invoices, websites, files); the business is the controller for it; that data is processed on the business's instructions; the business publishes its own notice to its clients | `crm-plugin-v2.json`, `scheduling-plugin-v2.json`, `website-plugin-v2.json`; `lib/consent/privacyPolicy.ts` (the business's own notice). Whether a DPA is offered: **unverified** (Q for Barak, via TL) |
| P-13 | **Account deletion:** what is erased, what is kept, why, and for how long | `docs/legal/ACCOUNT_DELETION_PRIVACY_PARAGRAPH.md`: a drafted paragraph with wording rules that must not change without SA; retention `{N}` is open (BQ-13, placeholder 7 years); publication place is open (X-4, answered by this page) |
| P-14 | **Data export / portability:** the user can download their business data | `docs/requirements/BUSINESS_OS_DATA_EXPORT_REQUIREMENT.md` |
| P-15 | Logs and audit records: what is logged (security, audit trail), retention, archiving | `lib/services/AuditTrailService.ts`; admin archiving module. Retention periods: **unverified** |
| P-16 | **Cookies and local storage, marketing site:** no analytics or tracking package and no third-party script found (`package.json`, `app/layout.tsx`); fonts are self-hosted, so there is no request to Google Fonts (`app/layout.tsx:10-12`); the sign-in session is kept in browser storage by the auth client (`lib/supabaseClient.ts:3`, library default). `content.ts:29` mentions "analytics events", but no implementation was found | mkt (confirmed on origin/main). **Unverified:** Vercel-level analytics enabled in the project dashboard |
| P-17 | Cookies, main app (`app.agentspilot.ai`): auth session cookies; any analytics | `lib/supabaseServerAuth` (cookies). Analytics in the main app: **unverified** |
| P-18 | International transfers (providers outside the user's country) | Follows from P-3, P-4, P-8, P-9. Mechanism: **unverified** |
| P-19 | Users' rights (access, correction, deletion, export, objection), how to exercise them, and complaints to a regulator; which jurisdictions apply | Product paths: P-13, P-14. Jurisdiction: **for the lawyer** |
| P-20 | Security measures (summary level) | RLS and the repository pattern (CLAUDE.md Security Rules) |
| P-21 | Children / minimum age | **Unverified**: no age gate found |
| P-22 | Changes to the policy and how users are told | FR-4, FR-5 |

### 5.2 Terms of Service

| # | Topic | Evidence |
|---|---|---|
| T-1 | The service: a no-code AI automation and Business OS platform; who may use it (businesses, age, invite-only or open sign-up) | CLAUDE.md Overview. Sign-up policy is open (S5 in `MARKETING_APP_DB_ACCESS_SCOPING.md` SA.5) |
| T-2 | Account responsibilities: credentials, accuracy, one account per business | **Unverified** whether "one per business" is a rule |
| T-3 | Plans, subscriptions, credits, top-ups, usage charging; price changes; taxes | Plan payments (P-series), credits boost, credit deduction (memory index; requirement docs under `docs/requirements/`). Prices Essentials $79 / Autopilot $129 (mkt `config.ts:59-73`) |
| T-4 | Cancellation, refunds, chargebacks | `lib/email/templates/plan-cancel.ts`, `refund-confirmation.ts` |
| T-5 | Acceptable use, including what agents may be told to do on connected accounts; prohibited content; email-sending rules (anti-spam) | Agents act through the plugins in P-5; outbound email in P-9 |
| T-6 | AI output: accuracy not guaranteed; the user stays responsible for reviewing what is sent or acted on | The draft-and-review behaviour (mkt `config.ts:77-84`) |
| T-7 | Third-party services: the user's use of Google, Microsoft, Stripe and others is also governed by those services' terms | P-5, P-8 |
| T-8 | The business's obligations to its own clients (its notice, consent, lawful basis) when it uses the platform for client data | P-12 |
| T-9 | Data ownership; licence to process user content to provide the service | P-4, P-12 |
| T-10 | Suspension and termination; what happens to data after termination | P-13 |
| T-11 | Availability; no SLA (or an SLA); changes to the service | **Unverified** |
| T-12 | Liability limits, warranties, indemnity, governing law, disputes | **For the lawyer** |
| T-13 | Changes to the terms and notice; how acceptance is recorded | Q-L7 |

---

## 6. Acceptance Criteria

- [ ] From the release of MK-4 onwards, **none of the six links 404s at any point**: `layout.tsx:492, :495`, `login/page.tsx:431, :435`, `signup/page.tsx:620, :624`. Checked by clicking each on production and by an HTTP status probe on `https://agentspilot.ai/privacy` and `/terms` (200).
- [ ] Both pages load in a private window with no session (no sign-in, no redirect to `/login`).
- [ ] All six links, and any footer rendered from `content.json`, resolve from one definition (FR-6). A search finds no second, divergent definition.
- [ ] While the holding page is live, both pages send `noindex` and are absent from any sitemap. Once the text is published, both are indexable and listed (subject to Q-L4).
- [ ] Each published page shows "Last updated" from the stored date, and the effective date where it differs.
- [ ] Print preview shows only the title, dates and document body.
- [ ] Keyboard-only navigation reaches every in-page anchor. An automated accessibility check (e.g. axe) reports no serious or critical issues.
- [ ] No new environment variable is set on `agentspilot-marketing-prod`, unless Q-L3 approves one.
- [ ] After MK-7, the Google OAuth consent screen and the Stripe account settings point at the two canonical URLs, and a probe of each URL returns 200 with the final text (D-4).

---

## 7. Slices

These continue the MK series in `MARKETING_APP_DB_ACCESS_SCOPING.md` §SA.6. Commit and PR text in the marketing repo stays neutral.

| # | Repo / owner | Slice | Ships before the text? | Depends on |
|---|---|---|---|---|
| **MK-4** | marketing | `/privacy` and `/terms` routes with the shared legal layout (FR-7, FR-8, FR-10) and the **holding page** (§3 option A, `noindex`). All six links return 200. **This fixes the live 404.** | **Yes, ship first** | Q-L6 does not block it |
| **MK-5** | marketing | One source of truth for the legal links (FR-6), as SA rules on Q-L2: remove or redefine the `config.ts` override, the `content.json` placeholders and the `.env.local.example:89-96` comment | **Yes** | MK-4, Q-L2 |
| **MK-6** | marketing | Content pipeline (FR-3, FR-4, FR-5): load `content/legal/*.md` and render it with "Last updated" and "Effective"; when the file is absent, show the MK-4 holding page | **Yes** | MK-4, Q-L1 |
| **L-1** | **Barak / lawyer** (external dependency) | **Legal text supplied** for both documents, using the §5 checklist and `docs/legal/ACCOUNT_DELETION_PRIVACY_PARAGRAPH.md`, with the dates and the effective date | n/a | Answers to the unverified items in §5 (Dev/DO help on request) |
| **MK-7** | marketing | Publish: add the two text files; remove `noindex`; add to sitemap and robots (if Q-L4 creates them) | No | L-1, MK-6 |
| **MK-8** *(optional)* | marketing | Create `app/sitemap.ts` and `app/robots.ts` for the whole site | Yes | Q-L4 |
| **D-4** | DO | Enter both URLs in the production Google OAuth consent screen and in Stripe; confirm each with a probe (`env-change-protocol`). Feeds Google verification and D-3 (OAuth back on) | No | MK-7 |

---

## 8. Out of Scope

- Writing any legal text (L-1 is external).
- The per-business client privacy notices in the main app (`/site/[subdomain]/privacy`, `/c/[userCode]/privacy`, `lib/consent/privacyPolicy.ts`).
- Cookie consent banner: no non-essential cookies were found on the marketing site (P-16). This is revisited if analytics are added.
- Hebrew/Spanish versions (the marketing site is `lang="en"`, `app/layout.tsx:47`). A future item after the English text is approved.
- Recording which version of the terms a user accepted (Q-L7 decides whether this becomes its own requirement).
- Turning OAuth back on (D-3, Q-M2 track) and the Google verification submission itself.

---

## 9. Open Questions for SA

Each has a suggested answer.

- [ ] **Q-L1. Text storage format (FR-3).** Suggested: Markdown plus front matter, rendered at build time with one small, well-maintained Markdown dependency. This is a new pattern in marketing (Rule 7). (raised by: BA | status: open)
- [ ] **Q-L2. Link source of truth (FR-6).** Suggested: in-site routes are the source of truth. Remove `NEXT_PUBLIC_PRIVACY_URL`/`NEXT_PUBLIC_TERMS_URL` and resolve the `content.json` placeholders to `/privacy` and `/terms`. Its "plain text when unset" safety net is replaced by the MK-4 holding page. (raised by: BA | status: open)
- [ ] **Q-L3. Any production env var?** Suggested: none. The Q-L2 suggestion needs none, and C-1 stands. If SA keeps the override, it must be optional, and production must work with it unset. (raised by: BA | status: open)
- [ ] **Q-L4. Sitemap and robots (none exist today).** Suggested: add a minimal `app/sitemap.ts` and `app/robots.ts` (MK-8) in Next.js's built-in form, with no dependency. Otherwise defer, and MK-7 only removes `noindex`. (raised by: BA | status: open)
- [ ] **Q-L5. Public archive of past versions?** Suggested: not at launch. The repo history is the record; revisit if the lawyer requires it. (raised by: BA | status: pending lawyer input)
- [ ] **Q-L6. Sign-up consent while the terms do not exist (business decision, for TL to escalate to Barak).** Suggested: keep sign-up open with the MK-4 holding page and prioritise L-1, rather than changing the consent line. The alternative is to soften the consent line until L-1 lands. (raised by: BA | status: pending user input)
- [ ] **Q-L7. Recording acceptance.** Should sign-up store which terms and privacy version (by effective date) the user accepted? Suggested: yes, as a separate main-app requirement after L-1. It needs a column or an audit event, so it belongs to the main app. (raised by: BA | status: open)
- [ ] **Q-L8. Contact route on the holding page.** The contact form is OFF in production (Q-M2), and the main app's support-email setting cannot be read from marketing. Suggested: a plain `mailto:` with a fixed support address in the copy. It is not a secret, so no env var. (raised by: BA | status: open)
- [ ] **Q-L9. Should the main app link to these pages?** For example its invite sign-up, settings or footer. Suggested: yes, by absolute URL to `agentspilot.ai`, as a small follow-up item. BA has not inventoried the main app's links. (raised by: BA | status: open)

---

## 10. Notes on Integration Points

| System | Effect |
|---|---|
| Marketing `app/(marketing)/layout.tsx`, `login/page.tsx`, `signup/page.tsx` | Links unchanged in MK-4. They may move to a shared definition in MK-5 |
| Marketing `lib/marketing/config.ts`, `content.json`, `.env.local.example` | Changed by MK-5, per Q-L2 |
| Vercel `agentspilot-marketing-prod` | No new variables (C-1, Q-L3) |
| Google Cloud (production OAuth project), Stripe | URLs entered by DO in D-4 |
| `docs/legal/ACCOUNT_DELETION_PRIVACY_PARAGRAPH.md` | Input to L-1. This page answers its X-4 "where is it published" |
| Main app | No change in this scope (Q-L7 and Q-L9 are follow-ups) |

---

## SA Review

**Reviewed by SA, 2026-12-12**
**Status:** ✅ Approved with conditions. The conditions are the corrections in SA.1 and the amended slices in SA.4. Q-L6 stays open for Barak and does not block MK-4.

**What was read:** marketing `origin/main` at `520416c` (fetched today; K1 #3 merged), via `git show origin/main:<path>` and `git grep ... origin/main`, never the working tree. Main app at `origin/main` for Q-L9 only. No live HTTP probe: the 404s are taken from the main session's check today.

### SA.1 Verification of the BA's facts

**Confirmed on `origin/main`:** the six links (`app/(marketing)/layout.tsx:492, :495`; `login/page.tsx:431, :435`; `signup/page.tsx:620, :624`); `lib/marketing/config.ts:40-41`; `content.json:586, :590`; `.env.local.example:89-96`; `app/layout.tsx:30-39` (site-wide `metadata`), `:47` (`lang="en"`), `:10-12` (self-hosting comment); no `middleware.ts`, no `app/sitemap.*` / `app/robots.*` / `public/robots.txt`; no Markdown, analytics or tracking dependency in `package.json` (Next `14.2.33`). The "(local)" marks in FR-3 and FR-9 can be read as confirmed on `origin/main`.

**Corrections:**

| # | BA statement | Correction |
|---|---|---|
| 1 | FR-6 / §6: "any footer rendered from `content.json`" | **No footer is rendered from `content.json`.** `content.ts:267` exports `footer`, but nothing imports it. The live footer is hand-written in `layout.tsx:450-501`. The `{{PRIVACY_URL}}`/`{{TERMS_URL}}` placeholders are approved-copy records, not live links. The AC "a search finds no second, divergent definition" still applies to them |
| 2 | FR-6: the override "is not used by those links" | True, and stronger: `links.privacy` and `links.terms` are read **nowhere**. `links` itself is live (`Pricing.tsx:3`, `primitives.tsx:15` use `onboarding`, `scheduling`, `contact`), so only those two keys and the matching `.env.local.example` lines go |
| 3 | Not mentioned | `content.json` also has a **`gate.legal`** entry (around `:770`, `status: "BLOCKED"`, "Real approved destinations") and a footer `rule` (`:594`). Both must be updated when the pages exist and when the text is published, or the approved-copy record contradicts the site |
| 4 | "six hardcoded links ... including the consent line on sign-up" | Six links, but **three consent statements**: sign-up (`:618-626`), **log-in** ("By signing in, you agree to ...", `:429-437`, a consent statement too, not only a re-read link), and a **seventh, unlinked** one: `signup/page.tsx:597` "By signing up with Google or Microsoft, you agree to our terms." Any Q-L6 copy change covers all three |
| 5 | §4: "AA contrast in **both themes**" | The marketing site has **one theme**. `globals.css:103` deliberately has no `prefers-color-scheme` inversion. Read as "AA contrast" |
| 6 | §4: "a skip-to-content link **that works**" | **No skip link exists** anywhere on the site (`layout.tsx`, `app/layout.tsx`). It has to be added to the shared `(marketing)` layout, which changes every marketing page. Scoped into MK-6 (SA.4) |
| 7 | FR-8 print | **No print styles exist** (`@media print` / `print:` appear nowhere). New work, and fine with Tailwind's built-in `print:` variant, so no dependency |
| 8 | Implementation constraint, not stated | `app/(marketing)/layout.tsx:1` is `'use client'`. The legal **pages** must be Server Components (no `'use client'`) so that they can export `metadata` (FR-10, `robots: { index: false }`) and render statically. A client page cannot export `metadata` |
| 9 | P-16 | Add for the text owner: `content.json:713` holds a **planned** analytics event spec (with a "consent rules" note). It is not implemented today, but when it ships the privacy text and the cookie-banner decision (§8) must be revisited |
| 10 | Q-L8 context | The marketing repo has no usable support address to copy. The two hard-coded addresses in it are on other domains than `agentspilot.ai`. The holding-page address must come from Barak (see Q-L8) |

### SA.2 Rulings on Q-L1 to Q-L9

| Q | Ruling | Differs from BA? |
|---|---|---|
| Q-L1 | **Markdown, rendered at build time with one pinned, zero-transitive-dependency renderer (`marked`, exact version, no `^`).** This is a new pattern (CLAUDE.md rule 7), and this ruling is its SA approval, limited to legal documents. TSX content was weighed and rejected: the text arrives as a long document from a lawyer, and hand-converting thousands of words into JSX is where the errors creep in (apostrophes, braces, dropped clauses), and every later wording diff becomes a JSX diff that nobody but a developer can check against the lawyer's version. MDX and `react-markdown` (unified/remark chain) are rejected as heavier than needed. **Conditions:** (a) the renderer runs only in a Server Component during the static build; nothing ships to the browser; (b) input comes only from files in the repo, never from a request, env var or database, because `marked` does not sanitise and must not need to; (c) **no front-matter library**: dates and status live in one typed registry, e.g. `lib/marketing/legal.ts` (`{ privacy: { status, lastUpdated, effectiveDate }, terms: {...} }`); (d) heading anchors for the table of contents come from a small renderer override using `marked`'s own API, with no plugin package; (e) the build fails loudly if a document's status is `published` and its file is missing | Agrees on Markdown; adds the conditions and drops front matter |
| Q-L2 | **The in-site route is the single definition.** Delete `links.privacy` / `links.terms` and their comment in `config.ts`, delete the two lines and the "PRIVACY/TERMS renders as plain text" sentence in `.env.local.example:89-96`, and set the `content.json` footer `href`s to `/privacy` and `/terms`. The six JSX `href="/privacy"` / `"/terms"` literals **stay as they are**: a route literal is how every other internal link on the site is written (`/signup`, `/login`, `/#pricing`), and a shared constant for two paths adds a pattern without removing a risk. This also keeps MK-4 out of `login` and `signup`, which MK-1 is editing | Agrees, and rules the six literals stay |
| Q-L3 | **None.** C-1 stands; nothing in this scope needs an env var. If a canonical tag is added (FR-1), `metadataBase` is a hard-coded `https://agentspilot.ai` constant in code, not an env var. It is not a secret | Agrees |
| Q-L4 | **Defer; MK-8 is off the critical path.** With no `robots.txt` everything is crawlable by default, and neither Google OAuth verification nor Stripe needs a sitemap. Publishing only removes `noindex`. If Barak later wants a sitemap, `app/sitemap.ts` and `app/robots.ts` in Next's built-in form are approved (no dependency, hard-coded production host, no env var) as their own small PR | Defers what BA proposed adding |
| Q-L5 | **Not at launch.** The public repo's git history is the version record, and each page shows its effective date. Revisit only if the lawyer requires an archive | Agrees |
| Q-L6 | **Not ruled: business decision for Barak.** Technical view only: either choice is a copy change of a few lines; no technical reason prefers one. The holding page makes the link work but does not make the consent meaningful, and no page can. A copy change touches all three statements in SA.1 #4, which sit in `login` and `signup`, the files MK-1 is editing. So if Barak softens the consent, it ships **inside MK-1 or right after it**, never in parallel. The S5-decision (open versus invite-only sign-up at launch) changes how many people see the consent line, and Barak may want to decide the two together | n/a |
| Q-L7 | **Yes, as a separate main-app requirement after L-1. Not in this scope.** Constraint for that requirement: marketing may not write tables (Option B, parent doc SA.2), and `user_metadata` set at `signUp` is user-writable, so it is not a record. The acceptance record must be written server-side by the main app (for example at handoff redeem or on first load), keyed to the effective date in the registry from Q-L1 | Agrees, adds the constraint |
| Q-L8 | **A plain `mailto:` with a fixed address in the copy; no env var.** Barak supplies the address, and it must be a monitored mailbox on `agentspilot.ai` (see SA.1 #10). Do not copy an address from either repo. If no address is confirmed when MK-4 is built, the holding page ships **without** a contact line rather than with a guessed one | Agrees, with the sourcing rule |
| Q-L9 | **Yes, follow-up item for TL, not in this scope.** Verified on main-app `origin/main`: no page links to AgentsPilot's own privacy or terms (the only hits are Stripe's links in `StripeConnectWizard.tsx`), and the main app's invite sign-up shows **no consent statement at all**. That second point goes to Barak with Q-L6, because the invite path is a sign-up path. Links are absolute (`https://agentspilot.ai/privacy`), hard-coded, no env var | Agrees, adds the invite sign-up finding |

### SA.3 Ruling on the placeholder (§3)

**Option A is approved.** B and C are rejected for the reasons in §3.

The holding page **may** say only:

- the document's title ("Privacy Policy" / "Terms of Service");
- that the document is being finalised and will be published at this address;
- a contact line with the Q-L8 address, if one is confirmed;
- a link back to the home page.

It **must not**:

- state, summarise or imply any policy content, practice or commitment (what is collected, shared, sold, kept, deleted, or for how long; security claims; "we respect your privacy");
- give a date or deadline for publication;
- show "Last updated" or "Effective" (there is no document to date);
- say anything about the consent the visitor is giving or what applies in the meantime. That is legal content and belongs to Q-L6/L-1;
- mention the 404, the gap or any reason the text is missing.

It returns 200, sets `robots: { index: false }` through page `metadata`, and has its own `<title>`. The copy is UI copy: Dev writes it, SA approves it at code review, and Barak sees it in the diff. It needs no lawyer.

### SA.4 Amended slices

MK-5 merges into MK-4, and MK-6 merges into MK-7. That leaves **two marketing PRs**, one now and one when the text arrives. MK-8 is deferred.

| # | Repo / owner | Slice | Ships before the text? | Depends on |
|---|---|---|---|---|
| **MK-4** (absorbs MK-5) | marketing | `app/(marketing)/privacy/page.tsx` and `terms/page.tsx` as **Server Components**, each with its own `metadata` (title, description, `robots: { index: false }`), rendering the SA.3 holding copy inside a small shared legal shell. A registry (`lib/marketing/legal.ts`) with `status: 'pending'` per document, which drives `noindex`. Q-L2 clean-up: drop `links.privacy` / `links.terms` and their comment, the two `.env.local.example` lines and the plain-text sentence, set the `content.json` footer `href`s to `/privacy` and `/terms`, and update `gate.legal`'s note to "pages exist, text pending" (status stays `BLOCKED`). **Does not touch `login`, `signup` or `layout.tsx`.** Fixes the live 404 | **Yes, first** | Nothing. K1 is merged. The Q-L8 address is wanted but not blocking |
| **L-1** | Barak / lawyer | Legal text for both documents, with last-updated and effective dates, using §5 and `docs/legal/ACCOUNT_DELETION_PRIVACY_PARAGRAPH.md` | n/a | Answers to the §5 unverified items |
| **MK-6** (absorbs MK-7) | marketing | Publish: add `marked` (pinned) and the Q-L1 build-time renderer with the conditions there; `content/legal/privacy.md` and `terms.md`; "Last updated" / "Effective" from the registry (FR-4, FR-5); table of contents with anchors; print styles via Tailwind `print:` (FR-8); a skip-to-content link in the `(marketing)` layout (SA.1 #6); registry status to `published`, which removes `noindex`; `gate.legal` to resolved and the footer `rule` updated | No | L-1 |
| **D-4** | DO | Enter both URLs in the production Google OAuth consent screen and in Stripe; probe each for 200 with the final text (`env-change-protocol`) | No | MK-6 deployed to production |
| MK-8 | marketing | Deferred (Q-L4). Only if Barak asks for a sitemap | n/a | — |
| Follow-ups (not slices here) | main app / Barak | Q-L7 acceptance-record requirement; Q-L9 main-app links plus the invite sign-up consent statement | After L-1 | Q-L6 |

**Collision check against MK-1 / MK-2** (parent doc SA.6):

- MK-4 shares exactly **one file** with MK-1: `.env.local.example`. The hunks differ (MK-1 strips the server variables; MK-4 edits the comment at lines 89-90 and removes lines 95-96 in the optional-overrides block). Whichever merges second rebases; no ordering is imposed, and MK-4 should not wait for MK-1.
- MK-4 does not touch `login`, `signup` or `auth/callback` (Q-L2 keeps the literals), so it does not collide with MK-1's caller removals or MK-2.
- MK-6 edits `app/(marketing)/layout.tsx` for the skip link. MK-1 and MK-2 do not touch that file.
- A Q-L6 consent-copy change edits `login` and `signup`, so it goes in MK-1 or after it (Q-L6 above).
- Marketing has no CI and builds with `ignoreBuildErrors`. Each PR's Dev runs `npm run build` locally and checks that `/privacy` and `/terms` are prerendered as static (`○`) in the route table.

**Neutral text in the public repo:** suitable titles are "feat: add privacy and terms pages" (MK-4) and "feat: publish privacy policy and terms of service" (MK-6). They must not mention the 404s, the consent gap or Google verification.

### SA.5 Amendments to the acceptance criteria (§6)

- AC 1: the probe also runs once MK-4 is deployed to production, against `https://agentspilot.ai/privacy` and `/terms` (200), and checks for `noindex` in the response (`<meta name="robots" content="noindex">`).
- AC 3: read as "the two `content.json` placeholders resolve to `/privacy` and `/terms`, and `config.ts` no longer defines `privacy` / `terms`". No footer is rendered from `content.json` (SA.1 #1).
- AC 7: add "the skip link moves focus to the main content" (MK-6 only).
- AC 9: "after MK-7" reads "after MK-6".
- New AC (MK-4): the holding copy contains none of the content that SA.3 forbids. SA checks this at code review.
- New AC (MK-6): `npm run build` lists both routes as static, and the page HTML contains the rendered text without client-side JavaScript.

### Approval

[x] Requirement approved with conditions: proceed to the MK-4 workplan now, per SA.4. MK-6 waits for L-1. Q-L6 goes to Barak through TL, together with the invite sign-up finding in Q-L9.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | BA scoping of `/privacy` and `/terms` on the marketing site with no legal text; placeholder options (recommend a holding page); content checklist P-1..P-22, T-1..T-13; slices MK-4..MK-8, L-1, D-4; Q-L1..Q-L9 for SA |
| 2026-12-12 | SA review | Approved with conditions. Facts checked on marketing `origin/main` `520416c`; 10 corrections (no footer rendered from `content.json`, `gate.legal` entry, three consent statements incl. an unlinked OAuth one, one theme, no skip link or print styles, pages must be Server Components). Q-L1 Markdown via pinned `marked` at build time, no front matter (rule 7 approval); Q-L2 route literals are the source, override removed; Q-L3 none; Q-L4 deferred; Q-L6 left to Barak. Slices merged: MK-5 into MK-4, MK-7 into MK-6; MK-8 deferred. Holding-page copy rules in SA.3 |
| 2026-12-12 | MK-4 merged + live | AgentsPilot/agentspilot-marketing#4 merged as `d58080d`. Production probe: `https://agentspilot.ai/privacy` and `/terms` both 200 with `noindex` and their own titles (AC 1 met for MK-4). Next: L-1 (text, Barak/lawyer), then MK-6 |
