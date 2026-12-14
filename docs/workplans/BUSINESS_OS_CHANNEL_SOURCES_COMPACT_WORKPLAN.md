# Workplan: Business OS "Where your clients come from", compact layout

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Branch:** `feature/bos-pipeline-diagram-redesign` (shared with the pipeline diagram work; this change touches none of its files)
**Design:** `SourcesB.dc.html` (desktop) and `SourcesBMobile.dc.html` (mobile), pipeline-canvas project
**Status:** Code Complete

## Overview

A re-layout of the dashboard's channels card, not new code. The sources section becomes one header line, one row of small source tags and one detail line under them; the connections panel ("Your channels") is always visible below instead of behind a show/hide toggle. Same data, same handlers, same props. No route, repository or service is added.

The headline also stops contradicting the tags: it counted only visit-attributed leads (`visitLeads`), so it read "0 leads in this period" beside tags showing 1 and 1. It now counts `totals.leads`, which the service sums over every bucket, untracked (`direct`) included.

## Files

| File | Action | Reason |
|------|--------|--------|
| `components/business-os/insight/ChannelSourcesSection.tsx` | modify | Header line, tag row, one detail line. New optional props `owned`, `inboxChannel`, `onAction` (existing callers unaffected) |
| `components/business-os/insight/ChannelsOverviewCard.tsx` | modify | Remove the toggle; sources on top, channels always below. Props unchanged (`offerConnections` still accepted) |
| `components/business-os/insight/ChannelsCard.tsx` | modify | JSX only: label "Your channels · N active", one line per channel, one "+" row. `PROVIDERS`, `liveRows`, `addable` untouched. Em dashes taken out of five existing copy strings |
| `components/business-os/insight/__tests__/offSiteDemandIsItsOwnNumber.guard.test.ts` | modify | Tag number is now `0` for a real zero; dash kept only where no number can exist |

`LiveDashboard.tsx` is not touched: it already passes everything the card needs.

## Decisions

- **Tag names** come from a new `TAG_LABELS` ("From email", "From your sheet"…). `CHANNEL_LABELS` stays as it is, because the verdict sentence and the reports table use it inside sentences where "From email" would not read.
- **Warning (orange, ⚠)** only where existing data proves a problem: website not published while it has a draft or was the channel people came through; a mailbox channel whose mailbox is disconnected. "No visit data" is not flagged: a missing visits figure cannot be told apart from zero visits.
- **Dash rule:** a row from the service always has a real lead count, so it shows `0`. The dash stays for a source with no number possible (the unpublished website tag synthesised from `owned`).
- **Detail button** uses only actions the dashboard already handles: `publish_website`, `open_website`, `create_booking_link`, `connect_inbox_channel`, `view_funnel` (opens the CRM).
- **Not built:** a trend chip. No previous-period figure exists in `ChannelPerformance`; it would need a second fetch or a service change.
- The connections fetch now runs on every dashboard load, because the panel is always on screen (the old comment said it should not fetch while hidden; it is no longer hidden).

## Task List

- ✅ Read requirement (mockups), CLAUDE.md, the three components, callers and guard tests
- ✅ Sources: header line counts `totals.leads`; visits and conversion chip kept on the same line, explanation in a tooltip
- ✅ Sources: tag row (5 across desktop, 2 on mobile, same height), plain names, status line, count, warning state
- ✅ Sources: one detail line under the row, toggled per tag, `aria-expanded`, at most one existing action
- ✅ Overview card: toggle removed, channels always below the tags
- ✅ Channels panel: one label line, one line per channel with existing actions, one "+" row
- ✅ Copy in he / en / es, no em dash in new or touched copy
- ✅ Guard tests read against the change; one expectation updated (see Files)

## SA Review Notes

**Code Review by SA, 2026-12-13**
**Status:** 🔄 Fix Required (two copy fixes, nothing structural)

### Callers and data (checked, no break)
- `ChannelSourcesSection` is rendered only by `ChannelsOverviewCard`; reports page, `ChannelTable` and `LiveDashboard` import only `CHANNEL_LABELS` / `ChannelRow`, both unchanged. New props `owned`, `inboxChannel`, `onAction` are optional and degrade cleanly.
- `ChannelsOverviewCard` props unchanged; `offerConnections` still accepted (LiveDashboard passes it). `CHANNELS_CARD_ID` kept, so `connect_channels` / `connect_inbox_channel` still scroll to it.
- Headline `totals.leads`: the service sums every bucket, and every bucket (direct included) becomes a row, so the headline equals the sum of the tags. Correct fix of the "0 above 1 and 1" contradiction. `visitLeads` stays the rate's numerator only.
- Dash vs 0: a row's `leads` is always a counted CRM figure for the window, so 0 is a true claim; the old "unknown" meaning belongs to reach (`awaitingData`), which is not the big number. Justified.
- Actions `publish_website`, `create_booking_link`, `connect_inbox_channel`, `view_funnel` are all handled in `app/business-os/page.tsx` and go to the same places as before. ChannelsCard handlers untouched.
- Guards read by hand: `offSiteDemandIsItsOwnNumber` (all five `sources` regexes still match, and the updated one still guards "big number is leads, never off-site calls"), `metaIsNotOffered…`, `googleIsTheListing…`, `touchCanReachTheActions`: all should still pass.
- Hooks at top level, no early return; keys unique (the synthetic website tag only exists when no website row does); `aria-expanded` / `aria-controls`; logical `text-start` / `me-*`; 2 / 5 grid; he/en/es complete; no `console.*`; no em dash in copy.
- Connections fetch on every load: one GET, one indexed repository read, in parallel and non-blocking. Acceptable; no lazy-load needed.

### Code Review Comments
1. `ChannelSourcesSection.tsx:419` (used at 745) — "There were {n} visits." / "היו {n} ביקורים" prints "There were 1 visits" for a new account; the file's own `say*` comment names this exact trap. Add a one-visit form (`detailVisitsOne`). Same for `detailReach` at 429 ("1 people saw you") if cheap. — Priority: Medium
2. `ChannelSourcesSection.tsx:434` (used at 756) — `detailSiteDown` says new people "can't arrive through it", but a website row can carry leads (booking pages are on the same host, as the comment at 546 says). With a draft waiting the line reads "3 new people came this way. ... new people can't arrive through it." Reword to a fact that is always true, e.g. "Your website is written but not published yet." — Priority: Medium

### Dev Fixes
- ✅ Comment 1. Fixed by Dev: added `detailVisitsOne` and `detailReachOne` (he/en/es); the detail line picks them when the figure is 1.
- ✅ Comment 2. Fixed by Dev: `detailSiteDown` now reads "Your website is written but not published yet." (he/en/es), which holds even when a website row carries contacts.

### Optimisation Suggestions
- Basis sentence, per-surface visit breakdown and the untracked note now live in `title` tooltips or behind a tap; tooltips never show on a phone. Acceptable per the design, worth knowing.
- Spec shows the unpublished website tag with `0`; the code shows `—` only for the synthetic tag. Defensible (it cannot have a number); keep.
- The tags have no hover state and rely on the browser's default focus ring; a `focus-visible` ring would match the open-state ring.
- Now-unused copy keys (`empty`, `untrackedNote`, `visitsShort`, `visits`) and `channels.discover|showConnections|hideConnections` in the translation files are left in place; fine under the additive-edits rule.

### Code Approved for QA: Yes, once comments 1 and 2 are fixed (copy only, no re-review needed)

## QA Testing Report

**QA, 2026-12-13**
**Test mode:** full
**Strategy used:** Read the code and reasoned through it in memory. Jest, tsc, the build and the dev server were not run, by the user's standing rule. Guard tests were judged by matching each regex against the current source.
**Focus:** ui
**Skipped:** running Jest (standing rule). The browser check is left to the user, using the checklist below.
**Input source:** prompt from the TL

### Test Coverage
| Check | Tested? | Result | Notes |
|---|---|---|---|
| Happy path: header count | ✅ | Pass | `totals.leads` = 2, so the header reads "2 this month". No visitor figure or rate chip, because `visits.total` is 0 |
| Happy path: tags | ✅ | Partial | Shows "From email" 1 / Connected, "From your sheet" 1, and "From your website" with a dash and an orange "Not published". No smart-link tag, which is correct: the service only adds that row once there are clicks or leads. The 2 active links show in the channels list instead. **Bug 1:** opening "From email" prints the Facebook sentence |
| Opening tags: open, close, switch | ✅ | Pass | `setOpenKey(open ? null : tile.key)` handles all three. `aria-expanded` and `aria-controls` are set |
| Detail buttons | ✅ | Pass | `publish_website`, `connect_inbox_channel`, `create_booking_link` and `view_funnel` all only navigate or open the wizard (`page.tsx` 1868, 1899, 1909, 2018). Nothing is written |
| Channels list always visible, change/pause kept, "+" row | ✅ | Pass | No toggle left. The inbox row keeps Change and Pause/Resume. The "+" row is one wrapped line, and the website chip is orange when a draft is waiting |
| Zero leads everywhere | ✅ | Pass | A row tag shows 0 in muted grey with "Nobody has come this way yet this month."; no rows shows the one-line `emptyHint` |
| No channels connected | ✅ | Pass | "Your channels" with the subtitle line, then the "+" row |
| Mailbox connection lost | ✅ | Pass | The inbox row always exists once a channel exists (service line 457). The tag turns orange "Disconnected", the detail is orange with "Fix the connection", and the list row shows the alert |
| 1 visit | ✅ | Partial | The detail line uses `detailVisitsOne`. The tag status line and the header still say "1 visits" (**Bug 2**) |
| Very long email or account name | ✅ | Pass | `meta` keeps `ellipsis` + `nowrap` + `minWidth: 0`. Edge case 1 is about the name side |
| Phone: 2 per row | ✅ | Pass | `grid-cols-2 md:grid-cols-5`. The detail button is `w-full sm:w-auto` |
| he/en/es keys | ✅ | Pass | Every new `COPY` and `TAG_LABELS` entry has all three languages. ChannelsCard adds no new keys |
| No em dash in new copy | ✅ | Pass | The only `—` added in the diff is the number glyph for a source that has no figure, plus a comment |
| Callers | ✅ | Pass | `LiveDashboard` passes `performance`, `onChanged`, `offerConnections`, `owned`, `onAction` and `inboxChannel`; the props interface is unchanged. The reports page, `ChannelTable` and `index.ts` use only `CHANNEL_LABELS`, `ChannelRow` and the named exports. `page.tsx` uses only `CHANNELS_CARD_ID`, which is kept |
| Guard tests | ✅ | Pass (by reading) | See below |

### Guard tests (judged by reading)
| Test | Assertion | Satisfied by |
|---|---|---|
| offSiteDemandIsItsOwnNumber | `/\{tile\.absent \? '—' : formatCount\(tile\.leads\)\}/` | `ChannelSourcesSection.tsx:972` `{tile.absent ? '—' : formatCount(tile.leads)}` |
| ″ | `/\{\(tile\.offSiteActions \?\? 0\) > 0/` | `:951` `{(tile.offSiteActions ?? 0) > 0 && !tile.warn` |
| ″ | `` /t\('offSiteActions'\)\}: \$\{formatCount\(tile\.offSiteActions!\)\}/ `` | `:878` `` `${tile.label} · ${t('offSiteActions')}: ${formatCount(tile.offSiteActions!)}` `` |
| ″ | `/offSiteActions: \{ en: 'called you'/` | `:250` |
| ″ (other files) | page `found: channelVisits ?? …,\n offSiteActions,`; dashboard `sub:\n offSite > 0`, `awaitingSite`, `n: awaitingSite ? '—'`, the deps array; map `{station.sub && (` | `page.tsx:1150-1151`, `LiveDashboard.tsx:2333/2337/2343/2351`, `FunnelMap.tsx:321`. These files have other people's uncommitted edits, but every pattern still matches |
| metaIsNotOfferedWhileWeCaptureLeads | `provider: 'meta',`, `platforms: ['facebook_page', 'instagram'],`, 3 × `offered: false,`, `if (offered === false) continue;`, `key: 'website',`, `key: 'smart-links',` | `ChannelsCard.tsx:104-106, 128, 154, 854, 823, 846` (unchanged by the diff) |
| googleIsTheListingNotAnalytics | `/provider: 'google_analytics',\s*\n\s*offered: false,/`, `platforms: ['ga4']`, `PROVIDERS.find(p => p.platforms.includes(platform))`, `platforms: ['google_business_profile']` | `ChannelsCard.tsx:127-129, 381, 155` |
| touchCanReachTheActions | `ChannelsCard.tsx` must not match `/(?<!\)\]:)opacity-0[^"'`]*group-hover:opacity-100/` | `:1152` still uses `[@media(hover:hover)]:opacity-0 …`, which the lookbehind exempts |
| mobileSizing / darkModeTokens (scan all of `components/business-os`) | no `h-screen` / `h-[100vh]`; no `text-foreground`, `bg-background`, `text-muted-foreground` | None of these appear in the three files |

### Issues Found

#### Bugs (must fix before commit)
1. **The "From email" detail talks about Facebook.** File: `components/business-os/insight/ChannelSourcesSection.tsx:771-772`. Severity: Medium.
   - Why: the service puts `inbox` in `REACH_NOT_REPORTED` (`ChannelPerformanceService.ts:66-74`), so the inbox row has `reachUnavailable: true`, and `detailFor` then appends `unavailableTitle`.
   - Steps: open an account that has a running mailbox channel, then press "From email".
   - Expected: "1 new person came this way this month." plus "Open contacts".
   - Actual: "1 new person came this way this month. Facebook no longer reports how many people saw a Page, only what they did."
   - The tag's tooltip at `:883` has the same issue when the email tag is at 0. It is older than this change, but it can be fixed with the same condition.

2. **"1 visits".** File: `ChannelSourcesSection.tsx:588` (tag status line) and `:829` (header). Severity: Low. `visitsBeside` has no one-visit form, so a channel with 1 visit reads "1 visits" on the tag, and the header reads "· 1 visits". The detail line was fixed for this; these two places were not.

#### Dev Fixes
- ✅ Bug 1. Fixed by Dev: the Facebook reach sentence (detail line and tag tooltip) now shows only for the `facebook` channel; email and other no-reach channels say nothing about reach.
- ✅ Bug 2. Fixed by Dev: new `visitBeside` singular (he/en/es), used by the tag status line and the header when the figure is 1.
- ✅ Edge case 1. Fixed by Dev: the channel name sits in its own span with `ellipsis`, so a long name ends in "…".

#### Edge Cases (nice to fix)
1. `ChannelsCard.tsx:1037-1059`: the name span is `display: flex`, so `textOverflow: 'ellipsis'` does not apply to its text. A long name is cut off with no "…". The account name and email (the `meta` side) do get "…".
2. Tag names on a phone (`truncate`, 2 per row): "From your website" and the Spanish labels may get cut. Check this on the phone pass.
3. "this month" is the API's `period=month`, which is the last 30 days rather than the calendar month. The older `say*` copy already says "this month", so this matches. Noted only.

### Manual checklist (localhost, read-only)

Do not press Publish on the website page, Pause/Resume, the "⋯" menu (Pause/Remove), Sync now, any "+" chip that starts an OAuth, or anything past the first screen of the mailbox wizard. Localhost writes to production.

**Desktop (width 1280 or more)**
1. Open `/business-os`. The card reads "Where your clients come from", then **N this month**. N must equal the sum of the tag numbers.
2. Tags sit in one row, up to 5 across, all the same height. Real zeros show `0` in grey; only the unpublished website shows `—`.
3. The website tag (if there is a draft) is orange with ⚠ "Not published". Hover over the header count: the tooltip explains what it counts.
4. Press a tag: one line opens under the row and the tag gets a blue ring. Press it again: it closes. Press another: it switches.
5. Press "From email": the line must **not** mention Facebook (Bug 1).
6. "From your website" (draft): orange line "Your website is written but not published yet." and an orange "Publish the website" button. Pressing it only opens `/business-os/website`. Do not publish there.
7. A tag with contacts: "Open contacts" goes to `/business-os/crm`. Use Back to return.
8. Under a thin line: "Your channels · N active", one short line per channel, the Gmail row showing Change and Pause. Do not press them. A long email ends in "…".
9. A "+" row with chips. The website chip is orange when a draft is waiting. Hover over chips without clicking.
10. Switch language to Hebrew, then Spanish (top bar). Every tag, status, detail line and button is translated, the layout mirrors in Hebrew, and there is no em dash in the text.

**Phone (DevTools, 390 px wide)**
11. Tags are 2 per row, same height. Long names are cut with "…" and not wrapped (Edge case 2).
12. Open a tag: the line wraps and the button is full width.
13. Channel lines stay one line each, with Change and Pause still reachable. The "⋯" menu is visible without hover.
14. The "+" row wraps cleanly.

### Test Outputs / Logs
No commands were run (standing rule: no Jest, tsc or build). Findings come from reading the source at the line numbers above.

### QA Re-check of Dev Fixes, 2026-12-13
Checked by reading only (no Jest, tsc or build).

| Finding | Result | Evidence |
|---|---|---|
| Bug 1: Facebook sentence on the email tag | ✅ Fixed | `ChannelSourcesSection.tsx:775` (detail line) and `:891` (tooltip) are now both gated on `tag.channel === 'facebook'` / `tile.channel === 'facebook'`. An email tag adds no reach sentence |
| Bug 2: "1 visits" | ✅ Fixed | `visitBeside` (`:308`) is defined in en, es and he. It is used at `:591` (tag status) and `:837` (header) when the figure is 1 |
| Edge case 1: long name with no "…" | ✅ Fixed | `ChannelsCard.tsx`: the name is now in its own span (a flex item with `minWidth: 0`, `overflow: hidden`, `ellipsis` and `nowrap`), so the "…" now shows |
| Guard tests | ✅ Still satisfied | The `offSiteDemandIsItsOwnNumber` patterns are now at `:980` (`{tile.absent ? '—' : formatCount(tile.leads)}`), `:959`, the tooltip line, and `:250`. The `ChannelsCard` provider, `offered: false` and `key:` lines are unchanged. The hover-gated `opacity-0` is at `:1156`. No em dash was added to any text a user sees |

### Final Status
- [x] All acceptance criteria pass, ready for commit (after the user's manual click-through above)
- [ ] Issues found: Dev must address before commit

## Commit Info

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-13 | Created | Workplan and implementation |
