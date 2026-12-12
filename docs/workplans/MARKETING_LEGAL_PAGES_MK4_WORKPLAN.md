# Workplan: Marketing Legal Pages, slice MK-4

> **Last Updated**: 2026-12-12

## Overview

Slice MK-4 (absorbing MK-5) of [MARKETING_LEGAL_PAGES_REQUIREMENT.md](/docs/requirements/MARKETING_LEGAL_PAGES_REQUIREMENT.md): `/privacy` and `/terms` holding pages in the marketing app, a legal-document registry, and the Q-L2 link clean-up. UI-only, short path (Dev, then SA + QA, then Barak sees the diff, then RM).

**Developer:** Dev
**Requirement:** [MARKETING_LEGAL_PAGES_REQUIREMENT.md](/docs/requirements/MARKETING_LEGAL_PAGES_REQUIREMENT.md), SA Review (SA.1 to SA.5)
**Repo:** `AgentsPilot/agentspilot-marketing` (public)
**Worktree:** `C:/Users/Barak/My Projects/AgentsPilot/agentspilot-marketing-legal-pages`
**Branch:** `feature/legal-pages` (cut from marketing `origin/main` at `520416c`)
**Date:** 2026-12-12
**Status:** Code Complete (uncommitted, awaiting SA + QA)

---

## Approved scope (SA.4, verbatim)

> **MK-4** (absorbs MK-5) | marketing | `app/(marketing)/privacy/page.tsx` and `terms/page.tsx` as **Server Components**, each with its own `metadata` (title, description, `robots: { index: false }`), rendering the SA.3 holding copy inside a small shared legal shell. A registry (`lib/marketing/legal.ts`) with `status: 'pending'` per document, which drives `noindex`. Q-L2 clean-up: drop `links.privacy` / `links.terms` and their comment, the two `.env.local.example` lines and the plain-text sentence, set the `content.json` footer `href`s to `/privacy` and `/terms`, and update `gate.legal`'s note to "pages exist, text pending" (status stays `BLOCKED`). **Does not touch `login`, `signup` or `layout.tsx`.**

Rulings applied: SA.1 #8 (no `'use client'` on the pages), SA.3 (holding copy rules), Q-L8 (no contact address confirmed, so no contact line; the registry carries a `contactEmail: null` slot), Q-L2 (the six JSX literals stay), Q-L3 (no env var; no `metadataBase` or canonical added), MK-6 shape anticipated (`status`, `lastUpdated`, `effectiveDate`), nothing built for MK-6.

---

## Analysis Summary

- `app/(marketing)/layout.tsx` is `'use client'` and already provides the header, `<main>` and footer. The pages render inside that `<main>`, so the shell uses `<article>` and must not add another `<main>`.
- The current marketing look lives in `components/marketing/home/primitives.tsx` (`Section`, `Shell`, `Lede`, `GhostCta`) and the Tailwind tokens (`canvas`, `ink`, `ink-2` at 5.6:1 on canvas). Those primitives have no `'use client'` and are server-safe.
- `links.privacy` / `links.terms` are read nowhere (SA.1 #2). No footer renders from `content.json` (SA.1 #1).
- Root `app/layout.tsx` sets the site-wide title in the `AgentsPilot | ...` format, with no title template, so each page sets its full title.

---

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/marketing/legal.ts` | create | Registry: per-document `status`, `lastUpdated`, `effectiveDate` (null while pending), title, description; holding copy; `contactEmail` slot; `legalMetadata()` deriving `robots` from `status` |
| `components/marketing/legal/LegalHoldingPage.tsx` | create | Shared shell (Server Component) rendering the holding copy with the existing primitives |
| `app/(marketing)/privacy/page.tsx` | create | Server Component, `metadata` from the registry |
| `app/(marketing)/terms/page.tsx` | create | Server Component, `metadata` from the registry |
| `lib/marketing/config.ts` | modify | Drop `links.privacy` / `links.terms` and the sentence about them in the module comment |
| `.env.local.example` | modify | Drop the two lines and the plain-text sentence |
| `lib/marketing/content.json` | modify | Footer `href`s to `/privacy`, `/terms`; `gate.legal` note to "Pages exist, text pending." (status stays `BLOCKED`) |

---

## Task List

- ✅ Step 1: `npm ci` in the worktree (own `node_modules`, no junction)
- ✅ Step 2: Registry `lib/marketing/legal.ts`
- ✅ Step 3: Shared shell `components/marketing/legal/LegalHoldingPage.tsx`
- ✅ Step 4: `privacy/page.tsx` and `terms/page.tsx`
- ✅ Step 5: Q-L2 clean-up in `config.ts`, `.env.local.example`, `content.json`
- ✅ Step 6: Verify: `npm run build` (both routes `○`), built HTML has `noindex` and the title, `npx tsc --noEmit` filtered to touched files, `npm run lint` filtered to touched files, grep for leftover `PRIVACY_URL` / `TERMS_URL` / `links.privacy` / `links.terms`

---

## Verification Results

### Holding copy (identical on both pages, title differs)

| Element | Privacy | Terms |
|---|---|---|
| `<h1>` | Privacy Policy | Terms of Service |
| Body | This document is being finalised and will be published at this address. | same |
| Contact line | not rendered (`holdingCopy.contactEmail` is `null`, Q-L8) | same |
| Home link | "Back to the home page" → `/` | same |
| `<title>` | Privacy Policy \| AgentsPilot | Terms of Service \| AgentsPilot |
| Meta description | The AgentsPilot Privacy Policy. | The AgentsPilot Terms of Service. |
| Robots | `noindex` (from `status: 'pending'`) | same |

To add a contact line later: set `holdingCopy.contactEmail` in `lib/marketing/legal.ts`. The shell renders "For questions about this document, write to <address>." with a `mailto:` link.

### Build (`npm run build`)

The worktree has no `.env.local`, and unrelated pages (`/login`, `/signup`, `/logout`, `/reset-password`, `/onboarding`, `/auth/callback`) fail to prerender without `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`. The build was run with placeholder values passed inline for that command only (`https://placeholder.supabase.co`, `placeholder-anon-key`); nothing was written to disk. Exit 0.

```text
├ ○ /privacy                             178 B          96.2 kB
├ ○ /terms                               178 B          96.2 kB
○  (Static)   prerendered as static content
```

Built HTML (`.next/server/app/privacy.html`, `terms.html`):

| Check | privacy.html | terms.html |
|---|---|---|
| `<title>` | `Privacy Policy \| AgentsPilot` | `Terms of Service \| AgentsPilot` |
| `<meta name="robots" content="noindex"/>` | present | present |
| `<meta name="description">` | present | present |
| Rendered `<h1>` | one, `id="privacy-title"` | one, `id="terms-title"` |
| `mailto:` | 0 | 0 |

### Typecheck (`npx tsc --noEmit`)

Exit 2, 31 `error TS` lines, no crash (no heap or stack trace). **0 errors in touched files.** All 31 are in untouched files (`app/(marketing)/page-old.tsx`, `components/onboarding/*`, `lib/audit/*`).

### Lint (`next lint --file` on the five touched TS/TSX files)

`✔ No ESLint warnings or errors`.

### Link definitions

`grep` for `PRIVACY_URL`, `TERMS_URL`, `links.privacy`, `links.terms`: no hits. The six JSX literals are unchanged (`layout.tsx:492, :495`, `login/page.tsx:431, :435`, `signup/page.tsx:620, :624`); `content.json:586, :590` are now `/privacy` and `/terms`.

### `git status --short`

```text
 M .env.local.example
 M lib/marketing/config.ts
 M lib/marketing/content.json
?? app/(marketing)/privacy/
?? app/(marketing)/terms/
?? components/marketing/legal/
?? lib/marketing/legal.ts
```

### `git diff --stat` (new files included via a temporary `git add -N`, reverted afterwards)

```text
 .env.local.example                              |  5 +-
 app/(marketing)/privacy/page.tsx                |  9 +++
 app/(marketing)/terms/page.tsx                  |  9 +++
 components/marketing/legal/LegalHoldingPage.tsx | 52 +++++++++++++
 lib/marketing/config.ts                         |  6 +-
 lib/marketing/content.json                      |  6 +-
 lib/marketing/legal.ts                          | 99 +++++++++++++++++++++++++
 7 files changed, 175 insertions(+), 11 deletions(-)
```

### Not done / notes for review

- No browser check: the pages were verified from the built HTML, not rendered visually. QA should look at both pages at mobile and desktop widths.
- No `metadataBase` or canonical was added (optional under Q-L3; a `noindex` page has no use for one). MK-6 can add it with the hard-coded `https://agentspilot.ai`.
- The footer `rule` in `content.json:594` is unchanged; SA.4 assigns it to MK-6.
- The `config.ts` gate comment ("legal destinations that exist", line 9) is unchanged; it describes `gate.legal`, which stays `BLOCKED`.

---

## SA Review Notes

### SA Code Review

**Code Review by SA, 2026-12-12**
**Status:** ✅ Code Approved. No blocking findings; items 7 to 9 are optimisation suggestions.

**What was read:** `git diff` and `git status --short` in the worktree (three modified files, four untracked), the four new files in full, `components/marketing/home/primitives.tsx`, root `app/layout.tsx` metadata, and a repo-wide grep. Checked against requirement SA.3, SA.4 (MK-4 row), Q-L2, Q-L3, Q-L8.

#### Code Review Comments

1. **Scope: matches SA.4 MK-4 exactly.** Modified: only `.env.local.example`, `lib/marketing/config.ts`, `lib/marketing/content.json`. New: the registry, the shell and the two pages. `login`, `signup` and `app/(marketing)/layout.tsx` are untouched. Nothing from MK-6: no `marked`, no `content/legal/`, no dates rendered, no print styles, no skip link, footer `rule` (`content.json:594`) left for MK-6 as SA.4 assigns. Resolved.
2. **Holding copy obeys SA.3.** `legal.ts:74` body, `legal.ts:77` home label and the title as `<h1>` (`LegalHoldingPage.tsx:23-28`) are all on the "may say" list. No policy content, no date or deadline, no "Last updated"/"Effective", nothing about consent, nothing about why the text is missing. The dormant contact line `legal.ts:75` + `LegalHoldingPage.tsx:32-43` ("For questions about this document, write to <address>.") is **approved**: it is the SA.3 "contact line with the Q-L8 address", says nothing about policy or consent, and is gated on `contactEmail` (`legal.ts:76`, `null`), so it does not render until Barak confirms an address, as Q-L8 requires. When an address is set, it must be a monitored `agentspilot.ai` mailbox supplied by Barak, never one copied from either repo (SA.1 #10). Resolved.
3. **Server Components and metadata.** No `'use client'` in any new file; both pages export `metadata` from `legalMetadata()` (`privacy/page.tsx:5`, `terms/page.tsx:5`); `robots` is derived from `status` (`legal.ts:92`), and the build shows both routes `○` with `noindex` in the HTML. Resolved.
4. **Registry fit for MK-6.** `legal.ts:25-59`: typed `id`, `title`, `path`, `description`, `status`, `lastUpdated`, `effectiveDate`, keyed by a closed `LegalDocumentId` union, with no front matter (Q-L1 (c)). MK-6 can add the Markdown source path (or derive it from `id`), the Q-L1 (e) build-time check and the status switch in the page without reshaping it. Resolved.
5. **Q-L2 clean-up complete.** Repo grep for `PRIVACY_URL`, `TERMS_URL`, `links.privacy`, `links.terms`, `NEXT_PUBLIC_PRIVACY`, `NEXT_PUBLIC_TERMS`: zero hits. `config.ts` comment and keys removed, `.env.local.example` lines and the plain-text sentence removed, `content.json:586, :590` now `/privacy` and `/terms`, `gate.legal` note updated with status still `BLOCKED` (`content.json:~775`). The six JSX literals stay, per Q-L2. Resolved.
6. **Public-repo rule: clean.** Grep of the new files for 404, consent, Google, verification, security, missing: zero hits. The replaced comments in `config.ts:22-23` and `.env.local.example:89` are neutral ("they are in-site routes"). `config.ts:9` ("legal destinations that exist") is pre-existing and describes the gate; fine to leave. Resolved.

#### Optimisation Suggestions (non-blocking)

7. `LegalHoldingPage.tsx:23-26` hand-rolls the `<h1>` with a copy of `Heading`'s level-2 size string (`primitives.tsx:121`), so the two can drift. It does this because `Heading` takes no `id` for `aria-labelledby`. Either is acceptable: `<Heading level={1} className="!text-[clamp(32px,5.2vw,64px)] !leading-[1.02] !tracking-[-0.045em]">` is the override pattern the homepage already uses (`Closing.tsx:32`, `Faq.tsx:40`), and the `<article>` does not need `aria-labelledby`. Dev's call; no change required. Priority: Low.
8. Until MK-6, the page renders the holding copy whatever the `status` is (`privacy/page.tsx:8`, `terms/page.tsx:8`). Flipping a status to `published` before MK-6 would make the holding page indexable. MK-6 owns the switch and the Q-L1 (e) build check; record it there. Priority: Low.
9. `legalMetadata()` sets its own `openGraph` (`legal.ts:93-97`), which replaces the root one rather than merging (Next shallow-merges metadata). The root `openGraph` today has only `title`, `description`, `type`, so nothing is lost; if images are added at root later, add them here too. Priority: Low.

Accessibility: one `<h1>` per page (built HTML), the shell is an `<article>` inside the layout's `<main>`, the home link is a real `Link` via `GhostCta`, body copy uses `text-ink-2` (5.6:1 on canvas). No `console.*` in any touched file. Typing: no `any`; `path` uses a template-literal type.

#### Code Approved for QA: Yes

QA to view both pages at mobile and desktop widths (no browser check was done by Dev).

---

## QA Testing Report

**QA — 2026-12-12**
**Test mode:** full (for the MK-4 scope)
**Strategy used:** C (test script). A production build (`npm run build`), `next start -p 3311`, and HTTP probes with curl. The rendered HTML was then analysed with a Python script, with `<script>`/`<style>` stripped so only the visible text was checked. Marketing has no Jest suite, and these are static pages, so an HTTP probe of the built output is the most direct test.
**Focus:** ui, schema (metadata), security (no `mailto:`, no env var)
**Skipped:** the visual browser check at mobile and desktop widths (Option D). It was not asked for in this pass, and HTML probes cannot cover it. Also not checkable here: print styles, the skip link, axe, and the production probe. All of these belong to MK-6 or to the post-deploy step.
**Input source:** prompt keywords (the five tests in the QA brief)

Worktree: `agentspilot-marketing-legal-pages`, `feature/legal-pages`, uncommitted. QA modified no code. No `.env.local` was written: the build and the server got placeholder Supabase values inline, on the command line only. `git status --short` is the same before and after QA.

### Test Coverage

| # | Test / Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|---|
| 1 | Build | ✅ | Pass | Exit 0. `○ /privacy` and `○ /terms` are both static, 178 B / 96.2 kB |
| 1 | `/privacy` returns 200 with the right title, `noindex`, one `<h1>`, the holding sentence, a link to `/` and no `mailto:` (AC 1, SA.5 AC 1) | ✅ | Pass | `<title>Privacy Policy \| AgentsPilot</title>` (only one `<title>`). `<meta name="robots" content="noindex"/>`. Description: "The AgentsPilot Privacy Policy.". One `<h1 id="privacy-title">Privacy Policy</h1>`. The holding sentence appears once. "Back to the home page" sits inside `<a href="/">`. `mailto:` count is 0. og:title and og:description match |
| 1 | `/terms`, the same checks | ✅ | Pass | Same results, with "Terms of Service \| AgentsPilot", `id="terms-title"` and "The AgentsPilot Terms of Service." |
| 1 | `/`, `/login`, `/signup` return 200 and link to both pages | ✅ | Pass | All three return 200. Count of `href="/privacy"` / `href="/terms"`: `/` 1/1 (footer), `/login` 2/2, `/signup` 2/2 (layout footer plus the consent line) |
| 1 | AC 2: no session needed | ✅ | Pass | Both pages returned 200 to curl without cookies and did not redirect to `/login` |
| 2 | `/privacy/` and `/terms/` (trailing slash) | ✅ | Pass | **308 Permanent Redirect** to `/privacy` and `/terms` (Next's default `trailingSlash: false`). After the redirect, the response is 200 |
| 2 | `/PRIVACY` and `/TERMS` (upper case) | ✅ | Pass | **404**. Next routes are case-sensitive. The 404 page is Next's own and also sends `noindex`. Query strings are fine (`/privacy?x=1` returns 200) |
| 2 | The registry drives `noindex` | ✅ | Pass | `legalMetadata` returns `robots: doc.status === 'published' ? undefined : { index: false }`. A verbatim copy of the function (types stripped), run in a scratch Node script outside the repo, gave: `pending -> robots = {"index":false}` and `published -> robots = undefined`. The root `app/layout.tsx` sets no `robots` (and `/` renders no robots meta), so `undefined` means indexable. Flipping `status` alone removes `noindex` |
| 3 | SA.5 new AC: the copy follows SA.3 | ✅ | Pass | The `<article>` text on both pages is exactly the title, "This document is being finalised and will be published at this address." and "Back to the home page". Each search found 0 hits in the article for: "last updated", "effective", years, month names, deadline words (soon / days / weeks), agree / consent / accept, policy claims (sell / share / collect / retain / delete / secur / respect / protect), and 404 / missing / not yet / unavailable / gap / meantime / "we" / "your data". The only hits on the whole page are in the shared layout footer ("© 2026 AgentsPilot" and the newsletter blurb "handling more and missing less"). These are not holding copy and are out of scope |
| 4 | AC 3 / Q-L2 clean-up | ✅ | Pass | `git grep -nE "PRIVACY_URL\|TERMS_URL\|links\.(privacy\|terms)"` exits 1 (no hits). A plain `grep -r` over `app components lib .env.local.example`, which includes the untracked files, also finds nothing. The `content.json` footer `href`s are `/privacy` and `/terms`. `gate.legal` reads "Pages exist, text pending." and the status stays `BLOCKED` |
| — | Scope fence (SA.4: no changes to `login`, `signup` or `layout.tsx`) | ✅ | Pass | `git status` shows only the seven files in the workplan |
| 5 | Server stopped | ✅ | Done | Stopped the listener PID 27436 with `taskkill /T /F`. Port 3311 is free afterwards |
| — | AC 1 production probe, AC 8 (no env var on prod) | ⚠️ | Not testable pre-merge | Run once MK-4 is deployed: `curl` `https://agentspilot.ai/privacy` and `/terms` for 200 plus `noindex` |
| — | Visual check at mobile and desktop widths | ⚠️ | Not run | Dev flagged this. Recommended before or at Barak's diff review |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. Both pages are static (`○`), 178 B page JS, and the server returns `x-nextjs-cache: HIT`.

#### Edge Cases (nice to fix)
1. **Upper-case paths 404** (`/PRIVACY`, `/Terms`). This is Next's default and matches every other route on the site. Not a defect, recorded for information.
2. **The page sets `openGraph` with no `metadataBase`.** No `og:url` or `og:image` is emitted, so there is no build warning today. If MK-6 adds an og image, it needs the hard-coded `metadataBase` (Q-L3). For information only.

### Test Outputs / Logs

```text
/ 200 | /privacy 200 | /terms 200 | /login 200 | /signup 200
/PRIVACY 404 | /TERMS 404
/privacy/ -> 308 location: /privacy -> 200
/terms/   -> 308 location: /terms   -> 200

== privacy
<title>Privacy Policy | AgentsPilot</title>
<meta name="robots" content="noindex"/>
h1 count: 1   <h1 id="privacy-title">Privacy Policy</h1>
holding: 1    mailto: 0
ARTICLE: Privacy Policy This document is being finalised and will be published at this address. Back to the home page

home   href="/privacy"=1 href="/terms"=1
login  href="/privacy"=2 href="/terms"=2
signup href="/privacy"=2 href="/terms"=2

legalMetadata (scratch copy):
pending -> robots = {"index":false}
published -> robots = undefined

git grep -nE "PRIVACY_URL|TERMS_URL|links\.(privacy|terms)"  -> exit 1 (no matches)
```

### Final Status
- [x] All acceptance criteria in MK-4 scope that can be tested before merge pass. Ready for Barak's diff review, then RM. Still owed: the visual check, and the production probe after deploy.
- [ ] Issues found — Dev must address before commit

---

## Commit Info

_(RM)_

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | MK-4 workplan and implementation, uncommitted on `feature/legal-pages` |
